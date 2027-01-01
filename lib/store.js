// @ts-check
// 本機 SQLite 引擎；資料位置由本模組選定，對外讀寫經 repo 櫃檯。
// 引擎＝Node 內建 node:sqlite（零外部套件、免編譯）；WAL＋交易＝寫到一半斷電也不會壞檔。
// 儲存形狀：kv(key,data)——settings、learnedCategories 與每個集合各佔一列（JSON）。
// 現階段讀寫都是「整包」，一列一集合最簡單也最穩；階段 C 多人化時再正規化（加 user 欄）。
// 舊資料自動搬家：同資料夾的 store.json（見 ensure()），搬完原檔保留當備份、絕不動它。
import { readFileSync, existsSync, mkdirSync, rmSync, renameSync, statSync, lstatSync, openSync, closeSync } from 'node:fs';
import { basename, dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { DatabaseSync } from 'node:sqlite';
import { sanitizeDbForWrite, ALL_COLLECTIONS, validateImportItem } from './schema.js';
import { LEGACY_INCOME_MAP } from '../public/modules/categories.js';
import { isSupportedNodeVersion } from '../scripts/check-node-version.js';
import { realStoreFile, storeFileProblem, storeLocation } from './store-file-check.js';

const __dirname = dirname(fileURLToPath(import.meta.url));
const DATA_DIR = join(__dirname, '..', 'data');
// 資料檔路徑可用環境變數覆寫（B0：測試用隔離的暫存資料檔跑、絕不碰真實資料）。
// 檢查、開庫、備份、印出來的都是同一個位置：寫出來的 `..` 先消掉，跟開庫用的 URI 一樣（storeLocation）。
const FILE = storeLocation(process.env.STORE_FILE || join(DATA_DIR, 'store.db'));
const SEED = join(DATA_DIR, 'seed.json');
// 舊版 JSON 資料檔（自動搬家來源）＝同路徑的 .json。自訂 STORE_FILE 非 .db 時不做舊檔搬家。
const LEGACY = FILE.endsWith('.db') ? FILE.slice(0, -3) + '.json' : null;
// 樹根本機檔（FIN-053 引進，內容＝真實資料檔的絕對路徑，由啟動器讀它帶 STORE_FILE）。程式不讀它的內容、
// 也不照它開檔：它只讓這棵樹變嚴格（FIN-054，Fable 2026-12-06 裁）——沒帶 STORE_FILE、資料檔不在、
// 不是這個網頁的帳本，一律拒絕，永不建新帳本。刻意不提供關掉這道檢查的環境變數。
const BINDING = join(__dirname, '..', '.store-file.local');
const FILE_FROM_ENV = Boolean(process.env.STORE_FILE);

/** 私有終端診斷需能辨識換行與控制字元，且不能讓單個原因無界佔滿輸出。 @param {unknown} value */
function quoteDiagnostic(value) {
  const text = String(value);
  const bounded = text.length > 2048 ? text.slice(0, 2048) + '…（已截短）' : text;
  return JSON.stringify(bounded).replace(/[\u007f-\u009f\u2028\u2029\u202a-\u202e\u2066-\u2069]/g,
    char => '\\u' + char.charCodeAt(0).toString(16).padStart(4, '0'));
}

/** 只作字串定位；不能為了印指引而建立、讀取或驗證資料檔。 */
export function localStoreDiagnostic() {
  const file = resolve(FILE);
  return [
    '主檔：' + quoteDiagnostic(file),
    'WAL：' + quoteDiagnostic(file + '-wal'),
    'SHM：' + quoteDiagnostic(file + '-shm'),
    '候選備份：' + quoteDiagnostic(file + '.bak'),
  ].join('\n');
}

/** 只有真的不存在才算沒有：讀不到、是資料夾、是斷掉的連結都算有（寫壞的檔要讓程式更嚴、不是更鬆）。 */
function hasStoreBinding() {
  try { lstatSync(BINDING); return true; }
  catch (e) { return /** @type {any} */ (e)?.code !== 'ENOENT'; }
}

const NOT_DEMO = '為了不開成示範帳本，這次不開資料庫、也不建新帳本。請用桌面捷徑或專案的 start.command 啟動，並查看本機終端的定位。';

/** 樹根有本機檔時的拒絕：公開 message 不帶本機位置（會被轉送到瀏覽器），位置只印在本機終端。
 * next＝理由之後那一句（怎麼辦）；預設那句叫人用捷徑重啟，只適合「位置沒帶到」一類，換個啟動方式解決不了的要另給。
 * at＝出問題的不是主檔時，那個檔的位置，本機終端多印一行。
 * @param {string} reason @param {string=} next @param {string=} at */
function bindingRefusal(reason, next = NOT_DEMO, at = '') {
  const message = `這個資料夾的樹根有 .store-file.local（真實資料放在別處），${reason}；${next}`;
  console.error('[store] ' + message + '\n' + localStoreDiagnostic() + (at ? '\n要查看的檔：' + quoteDiagnostic(at) : ''));
  return Object.assign(new Error(message), { code: 'store_binding_refused' });
}

/** 唯讀確認撞到要回滾的 -journal（FIN-068）：不沿用 bindingRefusal 結尾的「請用桌面捷徑…啟動」——照做只會再撞一次。
 * 看到「旁邊有沒收尾的日誌」最容易做的就是把它刪掉，而日誌不見了主檔會停在寫到一半的樣子，所以訊息先說不要刪；
 * 本機終端的定位多印日誌的位置。這時分不出是不是帳本，訊息不假設它是外來檔。 */
function hotJournalRefusal() {
  const message = '這個資料夾的樹根有 .store-file.local（真實資料放在別處），但 STORE_FILE 指的資料檔旁邊有沒收尾的日誌（-journal），唯讀確認不了它是不是這個網頁的帳本；這次不開資料庫，主檔與日誌都沒有動。不要刪除、改名或只移走那個 -journal：主檔要跟它成組保留，日誌不見了，主檔會停在寫到一半的樣子。請查看本機終端的定位，交給協作者檢查。';
  // 沒有查到底的，不拿半路的位置拼一個出來：人會照著去保留一個不存在的檔。
  const { at, code } = realStoreFile(FILE);
  console.error('[store] ' + message + '\n' + localStoreDiagnostic() + '\n' + (code ? `日誌的位置查不出來（${code}），只查到：${quoteDiagnostic(at)}` : '日誌：' + quoteDiagnostic(at + '-journal')));
  return Object.assign(new Error(message), { code: 'store_binding_refused' });
}

/** 換個方式啟動解決不了的，不沿用「請用桌面捷徑…啟動」那一句。 @param {string} what */
const checkPermission = what => `這次不開資料庫，資料檔沒有動。請查看本機終端印出的位置與那個${what}的權限，交給協作者檢查。`;

/** 樹根有本機檔時，資料檔的狀況要過得了 lib/store-file-check.js 那一關（start.command 在 npm 之前問的是同一支）；
 * 沒過就回傳拒絕（原因與位置已經印在本機終端），過了回 null。 */
function bindingProblem(bound = hasStoreBinding()) {
  if (!bound) return null;
  if (!FILE_FROM_ENV) return bindingRefusal('但這次啟動沒有帶 STORE_FILE');
  const problem = storeFileProblem(FILE);
  if (!problem) return null;
  const { kind, at, side } = problem;
  if (kind === 'folder') return bindingRefusal('但資料檔所在的資料夾進不去（權限不對），看不到資料檔在不在', checkPermission('資料夾'), at);
  if (kind === 'notFile') return bindingRefusal('但 STORE_FILE 指的不是一般檔案');
  if (kind === 'empty') return bindingRefusal('但 STORE_FILE 指的資料檔是空的');
  if (kind === 'oneByte') return bindingRefusal('但 STORE_FILE 指的資料檔只有 1 個位元組，跟空檔一樣不能開');
  if (kind === 'perm') return bindingRefusal('但 STORE_FILE 指的資料檔讀寫權限不對（要能讀也要能寫）', checkPermission('檔'));
  if (kind === 'side') return bindingRefusal(`但資料檔旁邊的 ${side} 檔讀寫權限不對（要能讀也要能寫）`, checkPermission('檔'), at);
  // 說不準是沒有還是權限的（讀取出錯、旁邊那個檔是壞掉的連結這類）：說成那兩種都會叫人查錯地方。
  if (kind === 'unknown') return localOpenError('無法開啟', `${problem.why}（${problem.code}）：${at}`, false);
  return bindingRefusal('但 STORE_FILE 指的資料檔不存在或讀不到');
}

/** 開始監聽前的檢查（server.js 直接執行時）：有問題就印到本機終端並回傳 false，呼叫端不開埠。 */
export function localStoreBindingReady() {
  return !bindingProblem();
}

/** 公開 message 不承接 OS 原因；JSON 與 NDJSON 都會直接轉送它。 @param {string} stage @param {unknown} cause @param {boolean} corrupt */
function localOpenError(stage, cause, corrupt) {
  const message = corrupt
    ? '本機資料庫開啟失敗（檔案可能損毀）。請先停止使用並查看本機終端的保存與還原指引；不要先刪除資料。'
    : `本機資料庫${stage}。請保留現有資料檔與備份，查看本機終端診斷並交給協作者檢查後再重啟。`;
  const reason = cause instanceof Error ? cause.message : cause;
  console.error('[store] ' + message + '\n' + localStoreDiagnostic() + '\n原因：' + quoteDiagnostic(reason));
  if (corrupt) console.error(
    '①先停止本機服務及所有使用同一資料檔的程式實例。\n' +
    '②核對上述主檔及 WAL／SHM，確認候選備份存在且能辨識；不存在或不確定就保留原狀、停止並求助。\n' +
    '③變更有效檔名之前，將原主檔與存在的 WAL／SHM 成組另存；候選備份也另存一份。\n' +
    '④從候選備份的副本恢復主檔，保留原候選備份；原組 WAL／SHM 移至保存位置，不留在恢復副本的有效檔名旁。\n' +
    '⑤核對檔案組後才重啟並驗證；仍失敗就保留失敗狀態及診斷、停止並求助。備份存在不代表有效或最新。');
  return new Error(message, { cause });
}

/** SQLite 的延伸錯誤碼 SQLITE_READONLY_ROLLBACK（8＋3×256）：唯讀連線遇到要回滾的 -journal。比對完整的延伸碼，不只看主碼 8。 */
const SQLITE_READONLY_ROLLBACK = 776;

/** 核這條連線開到的是不是這個網頁的帳本，不是就拒絕。
 * 欄位要先核：只核「有 kv 表、有 settings 列」的話，外來檔剛好有同名表與 key 欄、卻缺 data 欄也會被放行並寫入。
 * @param {import('node:sqlite').DatabaseSync} conn */
function assertLedger(conn) {
  const cols = new Set(/** @type {any[]} */ (conn.prepare("SELECT name FROM pragma_table_info('kv')").all()).map((r) => r.name));
  if (!cols.has('key') || !cols.has('data') || !conn.prepare("SELECT 1 FROM kv WHERE key='settings'").get()) throw bindingRefusal('但 STORE_FILE 指的檔不是這個網頁的帳本（沒有設定資料）');
}

/** 有本機檔時，先用唯讀連線確認資料檔是這個網頁的帳本；不是就拒絕。確認完就關掉這條連線，正式連線另外開（FIN-068）。
 * 為什麼要唯讀：讀寫連線一開，SQLite 會替外來檔回滾旁邊沒收尾的 -journal，關檔時也會把 -wal 併回主檔，
 * 等於還沒確認是不是帳本就改了那個檔。唯讀連線遇到要回滾的日誌回 776、不動檔。
 * 以 WAL 方式讀檔時，SQLite 會重建 -shm，旁邊沒有時新建 -shm 與 0 位元組的 -wal 並留著：兩者不帶資料，這裡不自己清——
 * 唯讀連線拿不到主檔的排他鎖，確定不了沒有別的程式正在用它們（寬限的範圍寫在資料與儲存契約「測試隔離慣例 B0」）。
 * 不要為了少留檔加 immutable 或 nolock：兩者都會關掉鎖；immutable 還讀不到只在 -wal 裡的資料（FIN-068 量過）。 */
function assertLedgerReadOnly() {
  const location = pathToFileURL(FILE);
  location.searchParams.set('mode', 'ro');
  /** @type {import('node:sqlite').DatabaseSync | null} */
  let probe = null;
  try {
    probe = new DatabaseSync(location.href);
    assertLedger(probe);
  } catch (e) {
    // 唯讀確認不了就拒絕、不替它回滾；其餘錯誤交給 open() 原有的分類。
    if (/** @type {any} */ (e)?.errcode === SQLITE_READONLY_ROLLBACK) throw hotJournalRefusal();
    throw e;
  } finally {
    try { probe?.close(); } catch { /* 關閉失敗不影響判斷結果 */ }
  }
}

/** 真檔在哪裡、走過去一路經過哪些名字；走不到底的丟例外，不可以當成「沒有」。 */
function whereLedgerIs() {
  const found = realStoreFile(FILE);
  if (found.code) throw new Error(`資料檔的位置查不出來（${found.code}）`);
  return found;
}

/** 哪個資料夾裡的哪個名字。資料夾看檔案系統給的編號（同一個可以有好幾種寫法）；名字不分大小寫，因為 Mac 的磁碟預設不分。 @param {string} path */
function entryOf(path) {
  const { dev, ino } = statSync(dirname(path), { bigint: true });
  return `${dev}:${ino}/${basename(path).normalize().toLowerCase()}`;
}

/** path 是不是帳本正在用的：主檔、走到主檔一路經過的每一個名字（資料夾是連結的也算）、主檔旁邊的 -wal、-shm、-journal。
 * 改名蓋過去、刪除之前要先問：主檔是連結、剛好指到備份的檔名時，蓋掉備份就是蓋掉帳本（#869 第三輪複審）。查不出來的丟例外。 @param {string} path */
function isLedgerFile(path) {
  const { at, passed } = whereLedgerIs(), want = entryOf(path);
  return [...passed, at + '-wal', at + '-shm', at + '-journal'].some(each => entryOf(each) === want);
}

/** 建新帳本之前：主檔不在或是空的（只有 1 位元組也算），旁邊卻有內容的 -wal 或 -journal，裡面可能有只存在那裡的資料，SQLite 一開就會蓋掉或刪掉它（#869 第三輪複審）。
 * 有的話回那個檔的位置，沒有回空字串；查不出來的丟例外。主檔有內容就不是要建新的，不往下問：問不到真檔在哪裡時，帳本照樣開得了，不可以因此打不開。 */
function strandedSide() {
  if ((statSync(FILE, { throwIfNoEntry: false })?.size ?? 0) > 1) return '';
  const real = whereLedgerIs().at;
  return ['-wal', '-journal'].map(side => real + side).find(path => (lstatSync(path, { throwIfNoEntry: false })?.size ?? 0) > 0) ?? '';
}

/** 寫快照之前：確定會動到的位置都不是帳本正在用的檔——要蓋掉的（bak）、暫存檔（tmp），還有暫存檔旁邊的 -journal、-wal（SQLite 寫快照時會把這兩個當成上次留下的刪掉）。
 * 再清掉上次沒收尾的暫存檔，排他建立一個空的。快照含完整帳本；不能先用預設權限寫入內容，再收緊權限。 @param {string} tmp @param {string} bak */
function reservePrivateSnapshot(tmp, bak) {
  if (isLedgerFile(bak) || isLedgerFile(tmp) || isLedgerFile(tmp + '-journal') || isLedgerFile(tmp + '-wal')) throw new Error('備份會動到正在用的資料檔，這次不備份');
  if (existsSync(tmp)) rmSync(tmp);
  const fd = openSync(tmp, 'wx', 0o600);
  closeSync(fd);
}

/** 快照沒做成時清掉暫存檔；清不掉不算錯。那個位置是帳本正在用的檔、或查不出來的，不清。 @param {string} tmp */
function dropSnapshot(tmp) {
  try { if (!isLedgerFile(tmp)) rmSync(tmp); } catch { /* 暫存檔可能不存在 */ }
}

/** kv 的鍵＝settings、learnedCategories、learnedBank、transferSubs、insightState（每日洞察書籤 D3）、etfWeights（ETF 比重自動更新）、與所有集合名。
 * ⚠️ 頂層「map 型」新鍵（非集合）務必同時加進 KV_KEYS 與 KV_MAP_KEYS——漏了不會報錯、但那個鍵永遠寫不進 db
 * （save 只迭代 KV_KEYS），實測會靜默丟失（D3 書籤踩到）。
 * **C4b 起 export**：HOSTED 的 Postgres adapter（`lib/store-pg.js`）必須用**同一組鍵**，
 * 各抄一份就是兩份會走散的真相（新增鍵時只改一邊＝那個鍵在雲端版永遠寫不進去，且同樣不報錯）。 */
export const KV_KEYS = ['settings', 'learnedCategories', 'learnedBank', 'transferSubs', 'insightState', 'etfWeights', ...ALL_COLLECTIONS];
/** 這些 kv 鍵是「物件（map）」，缺列時預設 {}；其餘（集合）預設 []。 */
export const KV_MAP_KEYS = new Set(['settings', 'learnedCategories', 'learnedBank', 'insightState', 'etfWeights']);

/** @type {import('node:sqlite').DatabaseSync | null} */
let db = null;

function open() {
  if (db) return db;
  if (!isSupportedNodeVersion(process.versions.node)) {
    throw new Error(`無法開啟本機資料庫：不支援目前的 Node.js v${process.versions.node}。請執行 node scripts/check-node-version.js 查看版本與安裝指引，再重新啟動；保留現有資料檔與備份。`);
  }
  const dir = dirname(FILE);
  // 本機檔只判一次：判兩次的話，兩次之間本機檔出現或消失，會讓下面兩段各照不同的答案走。
  const bound = hasStoreBinding();
  const refusal = bindingProblem(bound);
  if (refusal) throw refusal;
  // 有本機檔的樹：不建資料夾、不預留空檔。資料檔在上面核過之後才不見的話，下面的唯讀確認（mode=ro）開檔就失敗，不會補建。
  if (!bound) {
    try {
      if (!existsSync(dir)) mkdirSync(dir, { recursive: true, mode: 0o700 });
      const stranded = strandedSide();
      if (stranded) throw new Error(`資料檔不在或是空的，旁邊卻還有 ${stranded}，裡面可能有只存在那裡的資料。建新的帳本會蓋掉它，這次不建。`);
      if (!existsSync(FILE)) {
        // 主檔會接收完整帳本；SQLite 前先排他預留，避免內容先以預設權限落地。
        const fd = openSync(FILE, 'wx', 0o600);
        closeSync(fd);
      }
    } catch (e) {
      throw localOpenError('安全建立失敗', e, false);
    }
  }
  // mode=rw 讓預留或確認後移走的主檔開啟失敗，不由 SQLite 補建；不固定檔案身分。
  const location = pathToFileURL(FILE);
  location.searchParams.set('mode', 'rw');
  let corrupt = false;
  try {
    // 有本機檔的樹：讀寫連線、設定 WAL、建表都可能改到資料檔，所以先用唯讀連線確認它已經是這個網頁的帳本，
    // 不是就拒絕——這也取代 migrateIfNeeded 在「沒有設定列」時搬入 store.json 或灌 seed 的兩條路。
    if (bound) assertLedgerReadOnly();
    db = new DatabaseSync(location.href);
    // 唯讀確認與這條讀寫連線是兩次開檔，中間檔案可能被換掉：在讀寫連線上再核一次，換成不是帳本的檔時，
    // 仍在切 WAL、建表、灌示範資料之前拒絕。
    if (bound) assertLedger(db);
    db.exec('PRAGMA journal_mode = WAL');           // 寫入走 WAL：斷電/強制關機不會留半截壞檔
    const check = /** @type {any} */ (db.prepare('PRAGMA quick_check').get());
    if (!check || typeof check.quick_check !== 'string' || !check.quick_check) throw new Error('quick_check 未回傳有效結果');
    if (check.quick_check !== 'ok') {
      corrupt = true;
      throw new Error(`quick_check: ${check.quick_check}`);
    }
    db.exec('CREATE TABLE IF NOT EXISTS kv (key TEXT PRIMARY KEY, data TEXT NOT NULL)');
  } catch (e) {
    try { db?.close(); } catch { /* 關閉失敗不影響重置 */ }
    db = null;
    if (/** @type {any} */ (e)?.code === 'store_binding_refused') throw e;
    const code = /** @type {any} */ (e).errcode;
    const primary = Number.isSafeInteger(code) && code >= 0 ? code & 0xff : null;
    if (!corrupt && primary !== 11 && primary !== 26) {
      // 只有 CORRUPT／NOTADB 或當次檢查的壞結果能支撐還原指引；唯讀、IO 與未知錯誤先保留。
      throw localOpenError('無法開啟', e, false);
    }
    // 備份可能不存在或不健康；僅提供保存優先的人工作業條件，不在失敗分支動檔。
    throw localOpenError('開啟失敗', e, true);
  }
  // ⚠️ 搬家/備份失敗時必須把 db 重置為 null（自審 r2，高）：否則 fail-closed 只擋「第一次」——
  // 第二次呼叫 open() 看到 db 非空直接放行，衝突未解就繼續讀寫；更糟的是舊 json 損毀＋新庫全空時，
  // 第二次會拿「空資料庫」繼續運作並寫入（設計明文禁止的結局）。重置後每次呼叫都重驗、重丟同樣的指引。
  try {
    migrateIfNeeded(db);
    backupOnce(db);              // 啟動快照先做＝多留一份「ledger 搬家前」的狀態（雙保險）
    migrateLedgerIfNeeded(db);   // 三層重構 stage 1：補 ledger 帳本標記＋舊收入分類歸新樹（一次性）
    migrateSecTradesContractIfNeeded(db);   // 證券合約收緊（Codex S3r2#4）配套：違約舊列一次性清掃
  } catch (e) {
    try { db.close(); } catch { /* 關閉失敗不影響重置 */ }
    db = null;
    throw e;   // 保留原錯誤（衝突二選一指引／損毀還原指引）
  }
  return db;
}

/**
 * 把整包資料寫進 kv（單一交易＝全有或全無）。extraMeta＝要在同一筆交易內順帶寫入的內部鍵
 *（例如 __dbUpdatedAt——與資料同交易寫入，衝突偵測才不會因半途中斷而失準）。
 * @param {import('node:sqlite').DatabaseSync} d @param {Record<string, any>} obj @param {Record<string, any>=} extraMeta
 */
function writeAll(d, obj, extraMeta = {}) {
  const up = d.prepare('INSERT INTO kv(key,data) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET data=excluded.data');
  d.exec('BEGIN IMMEDIATE');
  try {
    for (const k of KV_KEYS) up.run(k, JSON.stringify(obj[k] ?? (KV_MAP_KEYS.has(k) ? {} : [])));
    for (const [k, v] of Object.entries(extraMeta)) up.run(k, JSON.stringify(v));
    d.exec('COMMIT');
  } catch (e) {
    d.exec('ROLLBACK');
    throw e;
  }
}

/** 讀內部 meta 數字鍵（不存在回 0）。 @param {import('node:sqlite').DatabaseSync} d @param {string} key */
function metaNum(d, key) {
  const row = /** @type {any} */ (d.prepare('SELECT data FROM kv WHERE key=?').get(key));
  return row ? Number(JSON.parse(row.data)) : 0;
}

/** 舊 settings 補上預設值再進清理（與 /api/import 同口徑：缺的補預設、巢狀合併）。 @param {any} s */
function mergeSettingsDefaults(s) {
  const base = emptyDb().settings;
  const src = (s && typeof s === 'object') ? s : {};
  return {
    ...base, ...src,
    signals: { ...base.signals, ...(src.signals || {}) },
    fxTwd: { ...base.fxTwd, ...(src.fxTwd || {}) },
    ib: { ...base.ib, ...(src.ib || {}) }
  };
}

/**
 * 首次啟動／舊版搬家：store.json 還沒搬過→搬入；搬過但 json 又變新→分兩種：
 * ①資料庫在搬家後「沒被寫過」＝安全，以較新的 json 重搬（舊版程式繼續記帳的情境）。
 * ②資料庫在搬家後「也被寫過」＝兩邊都有新資料——自動選哪邊都會遺失另一邊（Codex#8-1 實測），
 *   fail closed：停下來請使用者二選一，絕不自動覆蓋。
 * @param {import('node:sqlite').DatabaseSync} d
 */
function migrateIfNeeded(d) {
  const has = d.prepare("SELECT 1 FROM kv WHERE key='settings'").get();
  const migratedAt = metaNum(d, '__migratedFromJsonAt');
  if (LEGACY && existsSync(LEGACY)) {
    const mtime = statSync(LEGACY).mtimeMs;
    if (!has || mtime > migratedAt) {
      const dbUpdatedAt = metaNum(d, '__dbUpdatedAt');
      if (has && dbUpdatedAt > migratedAt) {
        // 兩邊都動過 → 不可自動覆蓋（會靜默遺失其中一邊的新資料）。
        // 公開 message 會被轉送到瀏覽器，不寫位置（資料可能在倉庫外，寫死 data/ 會指錯）；位置只印在本機終端。
        // ②不寫「刪除」：照損毀指引同口徑先成組另存。樹根有 .store-file.local 時資料庫不在就拒絕啟動，②走不通要照實說。
        const message =
          `資料庫旁邊的舊版 store.json 與資料庫在上次搬家後「都」被更改過，無法自動判斷該以哪邊為準。` +
          `請先停止服務，二選一後重啟（兩個檔的位置印在本機終端）：①保留資料庫（建議）＝把那個 store.json 改名成 store.json.old；` +
          `②以 JSON 為準＝把資料庫主檔連同存在的 -wal／-shm 成組移到別的資料夾保存（不要刪除；只複製不移走的話，重啟會再撞到這一則），重啟時會從 store.json 重新搬入。` +
          `資料夾樹根有 .store-file.local 時，資料庫不在就拒絕啟動、不會搬入，②請交給協作者處理。`;
        console.error('[store] ' + message + '\n' + localStoreDiagnostic() + '\n舊版 JSON：' + quoteDiagnostic(resolve(LEGACY)));
        throw new Error(message);
      }
      let parsed;
      try { parsed = JSON.parse(readFileSync(LEGACY, 'utf8')); }
      catch (e) {
        if (has) { console.warn('[store] store.json 損毀、略過重新搬家（沿用現有資料庫）:', /** @type {any} */ (e).message); return; }
        throw new Error(`舊資料檔 store.json 損毀、無法搬家：${/** @type {any} */ (e).message}。請先把 store.json.bak 改名為 store.json 再重啟。`, { cause: e });
      }
      // 舊資料用剝除＋警告（不卡死）；settings 清理後再補一次預設（被剝掉的壞值由預設接手，不會缺欄）
      const clean = sanitizeDbForWrite({ ...emptyDb(), ...parsed, settings: mergeSettingsDefaults(parsed.settings) }, { mode: 'strip' });
      clean.settings = mergeSettingsDefaults(clean.settings);
      writeAll(d, clean, { '__migratedFromJsonAt': Date.now() });
      console.log(`[store] 已把 store.json 搬進 SQLite（store.db）。原 store.json 保留不動、當作備份。`);
      return;
    }
  }
  if (!has) {
    const seedRaw = existsSync(SEED) ? JSON.parse(readFileSync(SEED, 'utf8')) : {};
    const seedDb = { ...emptyDb(), ...seedRaw, settings: mergeSettingsDefaults(seedRaw.settings) };
    writeAll(d, sanitizeDbForWrite(seedDb, { mode: 'strip' }));
    // 以前這裡靜靜灌：開到示範帳本的人在終端看不出來（Fable 2026-12-06 第 5 點建議）。
    console.log('[store] 這是新的資料庫：已放入示範資料（seed.json）。要用真實資料，請把 STORE_FILE 指到原本的資料檔。');
  }
}

/**
 * 三層重構 stage 1 的一次性搬家（使用者定 2026-07-20）：替每筆交易補「帳本歸屬」ledger——
 * 信用卡帳單匯入的（source:'stmt'）→ 'card'（消費明細帳本，不進現金流）；其餘（手動、未來銀行匯入）
 * → 'cashflow'（現金流帳本）。同時把舊平面收入分類（薪資/投資/獎金/其他收入）依 LEGACY_INCOME_MAP
 * 歸進新的收入兩層樹（金流→分類→子分類）。
 * 安全設計：①meta 鍵 __ledgerMigratedAt 守衛＝只跑一次（還原「搬家後備份」不重跑；還原「搬家前備份」
 * 會再跑一次＝正確）②動手前先產 pre-ledger-migration.bak（比照 backupNow 的不可逆整批操作慣例）
 * ③與 meta 同一筆交易寫入＝全有或全無。
 * ⚠️ /api/import 還原「重構前的舊 JSON 備份」不經此路——core.js 的匯入端有同款 normalizeLedger（同步點）。
 * @param {import('node:sqlite').DatabaseSync} d
 */
function migrateLedgerIfNeeded(d) {
  if (metaNum(d, '__ledgerMigratedAt')) return;
  const row = /** @type {any} */ (d.prepare('SELECT data FROM kv WHERE key=?').get('transactions'));
  const txs = row ? JSON.parse(row.data) : [];
  const changed = normalizeLedger(txs);
  if (changed) {
    // 動手前先存一份（不可逆整批操作慣例，Codex r3#7）；best-effort：備份失敗只警告、搬家照做
    //（搬家本身是「補欄位」非破壞性，且啟動 .bak 已含搬家前狀態）
    const bak = `${FILE}.pre-ledger-migration.bak`, tmp = bak + '.tmp';
    try {
      reservePrivateSnapshot(tmp, bak);
      d.exec(`VACUUM INTO '${tmp.replace(/'/g, "''")}'`);
      renameSync(tmp, bak);
    } catch (e) {
      console.warn('[store] pre-ledger-migration 備份失敗（啟動 .bak 仍含搬家前狀態）:', /** @type {any} */ (e).message);
      dropSnapshot(tmp);
    }
  }
  const up = d.prepare('INSERT INTO kv(key,data) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET data=excluded.data');
  d.exec('BEGIN IMMEDIATE');
  try {
    if (changed) up.run('transactions', JSON.stringify(txs));
    up.run('__ledgerMigratedAt', JSON.stringify(Date.now()));
    d.exec('COMMIT');
  } catch (e) {
    d.exec('ROLLBACK');
    throw e;
  }
  if (changed) console.log(`[store] 三層重構搬家完成：${changed} 筆交易補上帳本標記（信用卡/現金流）。`);
}

/**
 * securityTrades 合約收緊一次性清掃（Codex S3r2#4 配套，2026-07-24）：r2 把三個核心金額列必填、
 * buy→out／sell→in 進櫃檯 throw——但 strip 清理只在 JSON 搬家時跑，SQLite 日常載入不會。若庫裡
 * 躺著收緊前寫入的違約列（#242→#243 之間的 IB 同步理論上可能產出缺核心金額列），每次 saveDb 都會
 * 在櫃檯炸掉＝整個 app 寫不了。照 ledger 搬家前例：啟動時一次性**大聲警告＋整筆濾除**。
 * 判準＝**逐列跑一次真櫃檯（throw 模式）**——與未來每次 saveDb 的門完全同一套、零漂移空間
 *（對抗驗證抓到的教訓：validateImportItem 對「必填數字欄存了非數字」只默默剝欄不記 errors，
 * 拿它當判準會讓這種列逃過清掃、之後在任意一次無關寫入被櫃檯整列濾除——沒備份、沒紀錄）。
 * IB 列下次同步自動補回（同步窗內）；台新列重傳同一份對帳單即可。
 * 動手前先備份 pre-sec-contract.bak（不可逆整批操作慣例）。
 * @param {import('node:sqlite').DatabaseSync} d
 */
function migrateSecTradesContractIfNeeded(d) {
  if (metaNum(d, '__secTradesContractAt')) return;
  const row = /** @type {any} */ (d.prepare('SELECT data FROM kv WHERE key=?').get('securityTrades'));
  const rows = row ? JSON.parse(row.data) : [];
  /** 這一列將來過 throw 模式櫃檯會不會活著留下？（throw＝炸出、必填數字欄格式壞＝整列濾除，都算死） */
  const survivesCounter = (/** @type {any} */ t) => {
    try { return sanitizeDbForWrite({ settings: {}, securityTrades: [t] }, { mode: 'throw' }).securityTrades.length === 1; }
    catch { return false; }
  };
  const keep = [];
  /** @type {string[]} */
  const droppedWhy = [];
  for (const t of Array.isArray(rows) ? rows : []) {
    if (survivesCounter(t)) keep.push(t);
    else {
      const why = /** @type {any} */ (validateImportItem('securityTrades', t)).errors.join('、');   // 病因盡量說人話（僅供訊息，判準在上面）
      droppedWhy.push(`${t?.symbol || '?'} ${t?.tradeDate || ''}（${why || '欄位格式不合約'}）`);
    }
  }
  if (droppedWhy.length) {
    const bak = `${FILE}.pre-sec-contract.bak`, tmp = bak + '.tmp';
    try {
      reservePrivateSnapshot(tmp, bak);
      d.exec(`VACUUM INTO '${tmp.replace(/'/g, "''")}'`);
      renameSync(tmp, bak);
    } catch (e) {
      console.warn('[store] pre-sec-contract 備份失敗（啟動 .bak 仍含清掃前狀態）:', /** @type {any} */ (e).message);
      dropSnapshot(tmp);
    }
  }
  const up = d.prepare('INSERT INTO kv(key,data) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET data=excluded.data');
  d.exec('BEGIN IMMEDIATE');
  try {
    if (droppedWhy.length) up.run('securityTrades', JSON.stringify(keep));
    up.run('__secTradesContractAt', JSON.stringify(Date.now()));
    d.exec('COMMIT');
  } catch (e) {
    d.exec('ROLLBACK');
    throw e;
  }
  if (droppedWhy.length) console.warn(`[store] 證券交易合約收緊：濾除 ${droppedWhy.length} 筆違約舊列——${droppedWhy.join('；')}。IB 列下次同步自動補回、台新列重傳對帳單即可；清掃前狀態已備份 store.db.pre-sec-contract.bak`);
}

/**
 * 補 ledger＋舊收入分類歸新樹（就地修改，回傳動到幾筆）。搬家與 /api/import 舊備份還原共用**同一個**
 * 判準（docs/project-overview.md「收支三層架構」）：已有合法 ledger 的不動；source:'stmt'→card、其餘→cashflow。
 * @param {any[]} txs @returns {number}
 */
export function normalizeLedger(txs) {
  let changed = 0;
  for (const t of Array.isArray(txs) ? txs : []) {
    if (!t || typeof t !== 'object') continue;
    let touched = false;
    if (t.ledger !== 'card' && t.ledger !== 'cashflow') {
      t.ledger = (t.source === 'stmt') ? 'card' : 'cashflow';
      touched = true;
    }
    // 舊平面收入分類 → 新收入樹（只動 cashflow 帳本、只動「還沒有子分類」的舊形狀，避免重複搬）。
    // 前提（對抗審查 nit）：本 app 舊收入表單強制 subcategory=''、category∈INCOME_CATEGORIES，故「帶子分類的
    // 舊平面收入」資料結構上產不出來；只有手改/外來 JSON 備份才可能有，屬可接受取捨（那種列 category 留舊值）。
    // hasOwn（鐵則 3.5）：category 是使用者文字，取成 toString 這類原生屬性名時裸讀會撈到原型函式。
    if (t.ledger === 'cashflow' && t.type === 'income' && !t.subcategory) {
      const cat = String(t.category || '');
      const m = Object.hasOwn(LEGACY_INCOME_MAP, cat) ? LEGACY_INCOME_MAP[cat] : null;
      if (m) { t.category = m[0]; t.subcategory = m[1]; touched = true; }
    }
    if (touched) changed++;
  }
  return changed;
}

/** 每次啟動備份一次：VACUUM INTO 產生一致的完整快照（.bak）。 @param {import('node:sqlite').DatabaseSync} d */
let backedUp = false;
// 設計決策（Codex#10-5 審閱後確認維持）：啟動備份是 best-effort、失敗「不」fail-closed——
// 因為主資料庫本身健康（quick_check 已過、WAL 保護中），只因備份失敗就拒絕開機，
// 反而讓使用者連資料都看不到；失敗會 console.warn 且保留上一顆舊 .bak（原子替換）。
function backupOnce(d) {
  if (backedUp) return;
  // 先做新快照到 .tmp、成功才原子替換舊 .bak（自審 r2，中）：原寫法「先刪舊再做新」，
  // 若 VACUUM 失敗（例如硬碟滿）會兩頭空——而損毀還原指引指的正是這顆 .bak。
  const bak = FILE + '.bak', tmp = bak + '.tmp';
  try {
    reservePrivateSnapshot(tmp, bak);
    d.exec(`VACUUM INTO '${tmp.replace(/'/g, "''")}'`);
    renameSync(tmp, bak);
    backedUp = true;
  } catch (e) {
    console.warn('[store] 啟動備份 .bak 失敗（保留上一顆舊備份，不影響使用）:', /** @type {any} */ (e).message);
    dropSnapshot(tmp);
  }
}

/**
 * 「動手之前先存一份」：產生 `store.db.<tag>.bak`。
 * **與啟動備份 `.bak` 是不同的檔**——啟動備份每個行程只寫一次，對「一天內做了好幾次整批操作」
 * 沒有保護力，所以那一顆不能當成「操作前的安全帶」拿去對使用者宣稱。
 * 每個 tag 一顆、重複執行就覆蓋（檔案數量有上限，不會愈積愈多）。
 * best-effort（同啟動備份的設計決策）：**本函式自己**不擋任何事，失敗只警告並回 false。
 * ⚠️ **把它接上任何操作路徑之前，先讀 `lib/services/backup.js` 的設計註解**：不可逆操作前的
 * 自動備份是本專案刻意不做的產品決定（`test/vault-and-backup-integrity.test.js` 的〈裁決〉那一題
 * 釘著幾條指定路徑不得呼叫），不是誰忘了接。`backupNow` 這個低階函式本身沒有錯，留著是為了真的需要時不必重寫。
 * 人工還原須先保存原檔組與候選備份，再從副本恢復；條件見 docs/contracts/data-storage.md 的「開庫定位與保存指引」。
 * @param {string} tag 用途標記（僅允許英數與 dash，避免路徑注入）
 * @returns {boolean} 是否真的存下來了
 */
export function backupNow(tag) {
  const safe = String(tag || 'manual').replace(/[^a-zA-Z0-9-]/g, '');
  const bak = `${FILE}.${safe || 'manual'}.bak`;
  try {
    snapshotTo(bak);
    return true;
  } catch (e) {
    console.warn(`[store] 操作前備份 ${bak} 失敗（不影響操作本身）:`, /** @type {any} */ (e).message);
    return false;
  }
}

/**
 * 把資料庫**呼叫當下的內容**做成一致的完整快照到任意路徑：`VACUUM INTO` 到 `.tmp` → 成功才原子改名。
 * ⚠️ **這不是本檔唯一一份 VACUUM→rename**（`backupOnce` 與搬家函式各有自己的一份，劃界見
 * test/vault-and-backup-integrity.test.js 的〈備份的原子替換與殘骸清理〉那一節）：
 * 新的備份路徑請呼叫 `snapshotTo`，但別寫「大家都共用它」——改壞其中一支，守著另一支的題不會紅。
 * ⚠️ 與 `backupNow` 的差別：**失敗會丟例外**（呼叫端要據實回報，例如每日備份要記失敗次數並在畫面警告）；
 * 失敗時一定清掉半成品 `.tmp`，不留下會被誤認成備份的殘骸。
 * @param {string} destPath 目的檔完整路徑（呼叫端負責確保資料夾存在與檔名安全）
 * @returns {string} destPath
 */
export function snapshotTo(destPath) {
  const dest = String(destPath);
  const tmp = dest + '.tmp';
  try {
    const d = open();
    reservePrivateSnapshot(tmp, dest);
    d.exec(`VACUUM INTO '${tmp.replace(/'/g, "''")}'`);
    renameSync(tmp, dest);   // 原子替換：VACUUM 中途失敗（硬碟滿）時，上一顆備份仍完好
    return dest;
  } catch (e) {
    dropSnapshot(tmp);
    throw e;
  }
}

/** 資料檔所在資料夾（每日備份服務要在它底下開 `backups/`；只有 store.js 知道 FILE 在哪）。 @returns {string} */
export function dataDir() { return dirname(FILE); }

export function emptyDb() {
  return {
    settings: {
      currency: 'TWD',
      // usdTwd 刻意不預填（丙）：沒抓到＝fx-rates.js 的預設值 31 照算並標「用了預設值」；種子塞 32 會把它冒充成「抓到的」
      emergencyFundMonths: 6,        // 緊急預備金目標月數
      allocationDriftPct: 5,         // 資產配置偏離提醒門檻 (%)
      ibConcentrationPct: 5,         // 投資原則：單一個股上限 (% 淨資產)
      equityCapPct: 90,              // 投資原則：股票總曝險上限 (% 淨資產，動態股債比天花板)
      countryCapPct: 15,             // 投資原則：單一國家上限 (% 淨資產，美國/其他不設限)
      chinaCapPct: 15,               // 投資原則：中國上限 (% 淨資產，可與國家上限不同)
      levCapPct: 1.3,                // 投資原則：融資槓桿上限 (x)，任何時期適用（訊號期加碼只用新資金、不舉新債）
      ibMaintenancePct: 25,          // IB 維持保證金率 (%)，斷頭距離計算用（IB 危機時會調高、強平無寬限期）
      ibIdleCashAlert: 5000,         // IB 閒置現金提醒 (美元 USD)
      qqqmMaxPct: 30,                // QQQM 佔美股核心的上限 (%)
      netWorthTarget: null,          // 淨資產目標（台幣元；前端以萬元輸入，null＝尚未設定）
      taishinSecPdfPassword: '',     // 台新證券對帳單 PDF 密碼（比照 pdfPassword：機密投影、絕不送瀏覽器；''＝未設定）
      rememberedStatementPasswords: '',   // 記住的帳單密碼池（P0.5）：JSON.stringify(string[]) 存單一字串（AAD 穩定）；機密投影剝除；''＝沒記住
      cashflowTextRules: { summary: {}, remark: {} }, // 銀行收支的兩行原文替換規則；兩欄各自選擇才建立
      aiAskBeforeSend: false,        // 送 AI 前先問？（William 2026-08-13：預設不問；設定頁可打開）
      aiDualRead: true,              // 新版式雙讀（裁示⑦ 2026-08-16：預設開；只有明確 false 才關＝dualReadWanted）
      aiApiKey: '',                  // AI 解析鑰匙（P1b-1，★3 拍板＝Anthropic）：比照 flexToken（LOCAL 明文／HOSTED 加密／投影剝除只回 aiApiKeySet）；''＝未設定
      capeManual: '',                // Shiller PE 手動值（抓取失敗時使用）
      // 估值訊號儀表：美股 ECY 自動（CAPE＋FRED 實質利率）；區域市場每月手動更新
      signals: { realYieldManual: '', china: '', japan: '', korea: '', taiwanPE: '', taiwanYield: '' },
      fxHigh: 32,                    // 美元/台幣：高於此為「美元→台幣」分批區
      fxLow: 28,                     // 美元/台幣：低於此為「台幣→美元」分批區
      fxTwd: {},                     // 其他幣別兌台幣：沒抓到＝用 fx-rates.js 的預設值照算並標註（丙）；開 app／「更新報價」會自動填 GBP/JPY
      ib: { flexToken: '', flexQueryId: '', lastSync: null }
    },
    accounts: [],        // 資產/負債帳戶 (現金、IB、房產、保單現金價值、房貸…)
    assetTargets: [],    // 資產配置目標 [{class, targetPct}]
    transactions: [],    // 收支記帳
    learnedCategories: {}, // 帳單分類自動學習：{ 店名(cleanStore後) → {category, subcategory} }，使用者修正時累積、匯入時優先套用
    learnedBank: {},     // 銀行對帳單分類學習：{ bankKey(摘要＋對方帳號) → {type,category,subcategory} }；舊 name 留底但不再套用；也放他說過某個對方帳號是不是他登記的帳戶（own-transfers.js）
    transferSubs: [],    // 內轉子分類清單 [{label,role?}]（使用者定 2026-07-21，可全編輯）；空＝用 categories.js 的 DEFAULT_TRANSFER_SUBS
    subscriptions: [],   // 訂閱服務
    cards: [],           // 信用卡 / 簽帳金融卡 / 會員卡
    history: [],          // 訂閱費歷史紀錄（每月凍結值）
    insurance: [],       // 保險保單
    holdings: [],        // 投資組合持股（主資料：核心/債券/衛星/個股/投機；IB 同步直接合併進來）
    watchlist: [],       // 回檔買進願望清單
    research: [],        // 個股研究筆記（論點/指標/風險/檢查點）
    philosophy: [],      // 投資哲學：一個主題一則，舊的想法留在 versions（lib/routes/philosophy.js 專寫）
    stockFundamentals: [], // SEC 官方基本面每租戶快取（服務專寫；與使用者研究內容分開）
    parseRecipes: [],    // 帳單配方快取（P2-2）：AI 讀懂一次後的版面規則卡；bank-import 服務專寫
    portfolioSnapshots: [], // 每月「投入 vs 市值」快照
    dailyValues: [],     // 每日淨值日線（D0）：一天一行，**同日覆寫、跨日累積**（與月快照的同月覆蓋不同）
    insightState: {},    // 每日洞察引擎書籤（D3）：{lastSeenAt,prevSeenAt,day,netWorth,pfValue,reminders[],tiers,usdTwd}；讀 /api/insights 即更新。空＝首次執行
    etfWeights: {},      // ETF 國家比重自動更新的結果與查詢時間（lib/services/etf-weights.js 專寫）；空＝還沒查過，全用內建表
    ibTrades: [],                  // IBKR 成交紀錄鏡像：交易摘要與 XIRR 已實現損益修正讀這份；同步的合併規則見 lib/services/ib-sync.js mergeIbTrades
    securityTrades: [],            // 證券交易共同集合（S2）：IB 同步雙寫＋台新證券對帳單匯入；服務層寫、前端唯讀
    snapshots: []        // 每月淨資產快照 (隨時間變化的主軸)
  };
}

/** 載入本機資料庫。 @returns {import('./types.js').Db} */
export function load() {
  const d = open();
  /** @type {any} */
  const out = {};
  const get = d.prepare('SELECT data FROM kv WHERE key=?');
  for (const k of KV_KEYS) {
    const row = /** @type {any} */ (get.get(k));
    out[k] = row ? JSON.parse(row.data) : (KV_MAP_KEYS.has(k) ? {} : []);
  }
  return out;
}

/**
 * 寫回整包資料。B3「驗證入櫃檯」：這裡是唯一的門——所有寫入自動過 sanitizeDbForWrite
 *（枚舉/布林非法＝寫入端程式有 bug，當場 throw 讓考試抓到；不再可能有路徑繞過牆）。
 * 整包寫入包在單一交易裡：全有或全無，不會存到一半。
 */
export function save(dbObj) {
  const d = open();
  const clean = sanitizeDbForWrite(dbObj, { mode: 'throw' });
  // __dbUpdatedAt 與資料同一筆交易寫入：搬家衝突偵測（migrateIfNeeded）靠它判斷「資料庫在搬家後被寫過」
  writeAll(d, clean, { '__dbUpdatedAt': Date.now() });
  return dbObj;
}

// 產生短唯一 ID（新資料列用）
let uidSeq = 0;
export function uid() {
  // 行程內單調計數器（自主體檢，中）：原本用 performance.now()%1e6，同毫秒多次呼叫（syncIb 一次建
  // 十幾檔持股）會碰撞產生重複 id——deleteItem 用 filter 全刪，刪「一筆」實際少兩筆。計數器保證唯一。
  uidSeq = (uidSeq + 1) % 1e6;
  return Date.now().toString(36) + '-' + uidSeq.toString(36);
}
