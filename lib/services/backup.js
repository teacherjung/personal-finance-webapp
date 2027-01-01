// @ts-check
// 每日滾動備份（系統優化階段四 A，William 2026-07-24 定稿／2026-07-27 開工）。
//
// **宣稱範圍（裁決，勿擴大）**：本機備份只防**誤刪、錯誤匯入、程式寫壞**——同一顆硬碟上的多份副本，
// **不宣稱能防硬碟／電腦損壞**。要防那個得把備份放到另一台機器，而資料庫裡的 IB token 與 PDF 密碼
// 是**明文**，所以「離開這台電腦」在有加密備份格式之前維持暫緩（見 docs/system-optimization-plan.md 階段四 A）。
//
// **與其他備份的分工**：
//   - 啟動 `.bak`（store.js backupOnce）＝每個行程一顆，會被下次啟動覆蓋 → 只保護「這次開機之前」。
//   - 操作前 `<tag>.bak`（store.js backupNow）＝本專案**刻意不做**不可逆操作前的備份，理由見下方的設計註解。
//   - **本檔＝每天備份一次、留最近 30 份**（日期調過、匯入過的那一天會多幾個檔，算同一份），能提供過去日期的復原點（回得到前幾天當時的狀態）。
//
// 節流方式＝**開 app 時、分頁開著換了一天時，檢查今天有沒有做過**；伺服器自己不用計時器。
import { existsSync, lstatSync, mkdirSync, readdirSync, rmSync } from 'node:fs';
import { join } from 'node:path';
// ⚠️ C4b：改從**櫃檯**拿 snapshotTo/dataDir（以前直接 import '../store.js'，是全 repo 唯一繞過櫃檯
// 的地方）。理由不是潔癖：HOSTED 模式下這兩支會憑空建出一顆本機 SQLite，而那顆是全新空庫、
// 會被 seed.json 種底稿——於是「今天的備份」內容是 demo 假帳本，畫面卻顯示已備份。
// 經櫃檯就有 isHosted() 的閘門（lib/repo.js 檔尾），而且**架構考題**會盯著「只有 repo.js 能 import store.js」。
import { getDb, saveDb, snapshotTo, dataDir } from '../repo.js';
import { isHosted } from '../hosted.js';

/**
 * 留最近幾份（https://github.com/teacherjung/personal-finance-webapp/pull/828#issuecomment-8244208430）。數的是有備份的日子，不是過了幾天：照天數清的話，一個月沒開網頁、或電腦的日期跳到明年，下一次備份就會把以前的一次清光。
 */
export const KEEP_COPIES = 30;
/** 備份資料夾名（在 data/ 底下）。 */
export const BACKUP_DIR = 'backups';
/** 每日備份檔名樣式——**清理只認這個樣式**，正式庫 `store.db`、`.bak`、`-wal`、`-shm` 一律不符合；正式庫是連結、指到這裡的一份時，由 inUse 擋。 */
const FILE_RE = /^store-(\d{4}-\d{2}-\d{2})(?:-\d+)?\.db$/;

/** 這一份是不是正在當帳本用（正式庫是連結、指到這裡的）：清的時候資料庫開著，用 WAL 寫的帳本旁邊會有 -wal；自己就是連結的也不清，它可能是走到帳本的其中一段（#869 第三輪複審）。查不出來的丟例外。磁碟不支援 WAL 的看不出來（沒量過）。 @param {string} path */
const inUse = path => lstatSync(path).isSymbolicLink() || Boolean(lstatSync(path + '-wal', { throwIfNoEntry: false }));

/** @param {string} date YYYY-MM-DD @param {number} [nth] 那一天的第幾份 @returns {string} */
export function backupFileName(date, nth = 1) { return `store-${date}${nth > 1 ? `-${nth}` : ''}.db`; }

/** 備份資料夾完整路徑。 @returns {string} */
export function backupDirPath() { return join(dataDir(), BACKUP_DIR); }

/**
 * 清掉最近 `KEEP_COPIES` 份以前的每日備份；同一天的 `-2`、`-3` 跟它一起留、一起清。比今天晚的（電腦的日期調過）不清，也不算在份數裡：算進去的話，會把調回來之後的擠掉。
 * **只刪符合 `FILE_RE`、而且沒有在用（inUse）的檔**；刪不掉不是致命錯誤
 * （備份本身已經做好了），回報給呼叫端記錄即可——**清理失敗絕不可讓正式庫或今天的備份受影響**。
 * @param {string} today YYYY-MM-DD
 * @param {string} [dir]
 * @returns {{pruned: string[], failed: string[]}}
 */
export function pruneOldBackups(today, dir = backupDirPath()) {
  /** @type {{pruned: string[], failed: string[]}} */
  const out = { pruned: [], failed: [] };
  if (!existsSync(dir)) return out;
  const oldest = listBackupDates(dir).filter(day => day <= today)[KEEP_COPIES - 1];
  if (!oldest) return out;           // 還不到那麼多份
  for (const name of readdirSync(dir)) {
    const m = FILE_RE.exec(name);
    if (!m) continue;                  // 不認得的檔一律不碰（含正式庫誤放進來的情況）
    if (m[1] >= oldest) continue;
    try { if (!inUse(join(dir, name))) { rmSync(join(dir, name)); out.pruned.push(name); } }
    catch { out.failed.push(name); }
  }
  return out;
}

/** 目前留著哪幾天的備份（新到舊）。 @param {string} [dir] @returns {string[]} */
export function listBackupDates(dir = backupDirPath()) {
  if (!existsSync(dir)) return [];
  return [...new Set(readdirSync(dir).map(n => FILE_RE.exec(n)?.[1] || '').filter(Boolean))].sort().reverse();
}

/**
 * 今天還沒備份就備一份（開 app 時、分頁開著換了一天時呼叫）。**本函式不丟例外**——備份失敗時 app 仍要能開、能用
 * （裁決），只是要把失敗記下來讓畫面明顯警告，且**連續失敗次數會累積**（畫面據此提高警告強度）。
 *
 * 上一次就是這一天備份的，不再做；那一天的檔案都被手動刪掉了，會補做。上一次是別天、這一天的檔案卻已經在了，另外存一份（檔名加 -2、-3），不動原來的。
 * 蓋掉不行：電腦的日期往回調過（換了時區、日期設錯），是拿現在的帳本換掉那一天的。跳過也不行：日期跑到前面、調回來又備份過，真的到了那一天反而沒有備份（中間沒有再備份過的分不出來，照樣跳過）。
 * 匯入過別的備份也走這裡（匯入會拿掉 `lastBackupDate`）：匯入前的那一份留著，匯錯了還回得去。
 *
 * ⚠️ HOSTED 模式（C4b）整支短路＝不備份也不假裝備份，見函式內註解。
 * @param {string} today YYYY-MM-DD（呼叫端給，方便測試；正式呼叫用本地日期）
 * @returns {Promise<{ran:boolean, created:boolean, date:string, file:string|null, pruned:string[], prunedFailed:string[], failStreak:number, error:string, dir:string, hosted?:boolean}>}
 */
export async function dailyBackupIfDue(today) {
  const date = String(today || '');
  // HOSTED（C4b）：**這件事在雲端沒有意義，所以誠實地什麼都不做**。
  // ①Render 的檔案系統是暫時性的，備份寫完就隨下次部署消失＝假的安全帶；
  // ②真正的雲端備份屬於資料庫層（Supabase 方案），不是這支服務的責任；
  // ③`failStreak/error` 一律回 0／空——租戶資料裡若殘留從本機備份匯入的舊 streak，
  //   前端 backup-alert 會對雲端使用者顯示「請檢查電腦硬碟空間是否足夠」
  //   這種本機專用指引（看得懂才怪，而且會教會使用者忽略警告）。
  if (isHosted()) {
    return {
      ran: false, created: false, date, file: null, pruned: [], prunedFailed: [],
      failStreak: 0, error: '', dir: '', hosted: true,
    };
  }
  const dir = backupDirPath();
  const db = await getDb();
  const s = /** @type {any} */ (db.settings) || {};
  const base = {
    ran: false, created: false, date, file: null, pruned: /** @type {string[]} */ ([]),
    prunedFailed: /** @type {string[]} */ ([]), failStreak: Number(s.backupFailStreak) || 0,
    error: String(s.backupLastError || ''), dir,
  };
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return base;   // 壞日期＝不做也不記（不可拿壞日期當檔名）

  let nth = 1;
  while (existsSync(join(dir, backupFileName(date, nth)))) nth++;
  if (s.lastBackupDate === date && nth > 1) return base;
  const dest = join(dir, backupFileName(date, nth));

  try {
    if (!existsSync(dir)) mkdirSync(dir, { recursive: true, mode: 0o700 });
    snapshotTo(dest);
    const { pruned, failed } = pruneOldBackups(date, dir);   // 清理在備份成功之後才做（先確保今天這顆存在）
    await writeStatus({ lastBackupDate: date, backupFailStreak: 0, backupLastError: '', backupLastErrorAt: '' });
    return { ...base, ran: true, created: true, file: dest, pruned, prunedFailed: failed, failStreak: 0, error: '' };
  } catch (e) {
    const message = String(/** @type {any} */ (e)?.message || e);
    const failStreak = (Number(s.backupFailStreak) || 0) + 1;
    console.warn(`[backup] 每日備份失敗（連續第 ${failStreak} 次，app 仍可正常使用）:`, message);
    // ⚠️ 失敗時**不寫 lastBackupDate**——否則今天就再也不會重試了
    await writeStatus({ backupFailStreak: failStreak, backupLastError: message, backupLastErrorAt: new Date().toISOString() });
    return { ...base, ran: true, created: false, failStreak, error: message };
  }
}

/**
 * 🧑‍⚖️ **本專案刻意不做「不可逆操作前的自動備份」**——這是產品決定，不是漏接的實作。
 *
 * **為什麼**：那層網自己會失敗（硬碟滿、檔案被鎖住），而失敗的那一次畫面照樣說「儲存成功」，
 * 等於在使用者以為有安全帶的時候把安全帶抽掉——「壞掉時畫面說成功」是本專案列為最嚴重的一族。
 * 想補救就得「存不成就擋下＋問使用者」，代價是一個單純的儲存動作長出額外的確認框、旗標與說明文案，
 * 而那張網仍然會破：多出來的複雜度買不到可靠度。
 *
 * **刻意接受的代價**：救援粒度只到「今天第一次開 app、或分頁開著換了一天」的那一刻，不是「按下去的前一秒」。
 * 使用者手上的救援手段＝本檔的每日滾動備份（留最近 KEEP_COPIES 份，能提供過去日期的復原點）、
 * 他自己按的〈匯出備份〉，以及 `lib/store.js` 的 `backupOnce`（每個行程一顆，只保護「這次開機之前」）。
 *
 * ⚠️ **看到「不可逆操作居然沒有備份」想順手補的人請先讀這段**：
 * `test/vault-and-backup-integrity.test.js` 的〈裁決〉那一題釘著「這幾條路不得再長出操作前備份」，
 * 補回去會轉紅。真的要加，先問過 William。
 */

/**
 * 寫服務層擁有的備份狀態欄位（同 `storeRulesHash` 的先例：前端不寫、匯入備份時被白名單剝掉）。
 * 連狀態都寫不進去時只警告——**絕不可因此讓開 app 失敗**。
 * @param {Record<string, any>} patch
 */
async function writeStatus(patch) {
  try {
    const fresh = await getDb();
    fresh.settings = { ...fresh.settings, ...patch };
    await saveDb(fresh);
  } catch (e) {
    console.warn('[backup] 備份狀態寫入失敗（不影響 app 使用）:', /** @type {any} */ (e).message);
  }
}
