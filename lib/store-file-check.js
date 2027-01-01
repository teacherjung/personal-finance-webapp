// @ts-check
// 樹根有 .store-file.local（真實資料放在別處）時，開庫之前先看資料檔的狀況；只看檔案系統、不開 SQLite。
// 雙擊入口（start.command，在 npm 之前）與網頁（lib/store.js 的 bindingProblem）都問這一支：各寫一份的話，
// 連結怎麼解、「查不到」算不算「沒有」這種細節會走散。是哪一種狀況由這裡判，話由兩邊各自說。
import { accessSync, constants, lstatSync, readlinkSync, realpathSync, statSync } from 'node:fs';
import { basename, dirname, isAbsolute, join } from 'node:path';
import { isMainModule } from './is-main.js';

/** at＝要去看的那個檔；side＝出問題的是旁邊的哪一個；code＝系統給的原因。
 * @typedef {{ kind: 'folder'|'missing'|'notFile'|'empty'|'oneByte'|'perm'|'side'|'unknown', at: string, side?: string, code?: string }} StoreFileProblem */

const codeOf = (/** @type {unknown} */ e) => String(/** @type {any} */ (e)?.code ?? '沒有錯誤碼');
const isDenied = (/** @type {string} */ code) => code === 'EACCES' || code === 'EPERM';
/** 主檔的這幾個碼才是「那裡沒有這個檔」：不在、中間有一段不是資料夾、名字長到系統不收、連結繞圈。別的碼（例如讀取出錯）是查不出來，不可以說成沒有。 */
const isAbsent = (/** @type {string} */ code) => ['ENOENT', 'ENOTDIR', 'ENAMETOOLONG', 'ELOOP'].includes(code);
/** 能讀也能寫回空字串，不能的回系統給的原因。 */
const blockedBy = (/** @type {string} */ path) => { try { accessSync(path, constants.R_OK | constants.W_OK); return ''; } catch (e) { return codeOf(e); } };
/** 這幾個碼才說得準「在，但不給讀或不給寫」：沒有權限、唯讀的磁碟，以及旁邊的檔是斷掉或繞圈的連結。別的碼是查不出來，不可以說成權限。 */
const isRefused = (/** @type {string} */ code) => isDenied(code) || ['EROFS', 'ENOENT', 'ELOOP'].includes(code);

/**
 * 真檔在哪裡。SQLite 開檔時會把符號連結解到底，-wal、-shm、-journal 都放在真檔旁邊（FIN-082）。
 * 要用 .native：它跟檔案系統、SQLite 一樣，走進目錄連結之後才處理 `..`；沒帶 .native 的那一支先把路徑裡的 `..` 消掉，會走到別的資料夾去。
 * 連結一層一層跟下去；跟不到底的（例如資料夾進不去），回走得到的最後一段，讓人看得到卡在哪裡。所以只拿來印，不可以拿去判斷旁邊有沒有檔。
 * @param {string} file
 */
export function realStoreFile(file) {
  const settle = (/** @type {string} */ path) => { try { return join(realpathSync.native(dirname(path)), basename(path)); } catch { return path; } };
  let at = settle(isAbsolute(file) ? file : `${process.cwd()}/${file}`);
  for (let i = 0; i < 40; i++) {   // 連結繞圈時也要停得下來
    let to;
    try { to = readlinkSync(at); } catch { break; }
    at = settle(isAbsolute(to) ? to : `${dirname(at)}/${to}`);
  }
  return at;
}

/**
 * 資料檔要已經存在、是一般檔、不是空的（只有 1 位元組也不行）、能讀也能寫，旁邊已有的 -wal、-shm 也要能讀能寫。沒有問題回 null。
 * 資料夾能不能寫不在這裡（FIN-061）。
 * @param {string} file @returns {StoreFileProblem | null}
 */
export function storeFileProblem(file) {
  let st;
  // 資料夾少了進入權限時問不到檔在不在（FIN-083）：說成「不存在」會讓人以為資料不見了。
  try { st = statSync(file); } catch (e) {
    const code = codeOf(e);
    if (isDenied(code)) return { kind: 'folder', at: realStoreFile(file) };
    return isAbsent(code) ? { kind: 'missing', at: file } : { kind: 'unknown', at: realStoreFile(file), code };
  }
  if (!st.isFile()) return { kind: 'notFile', at: file };
  // 空檔要在任何 SQLite 開檔之前拒絕：主檔是空的而旁邊有 -wal 時，SQLite 開檔（唯讀連線也一樣）會把那個 -wal 刪掉（FIN-068 量過）。
  // 只有 1 位元組的主檔一樣會刪：SQLite 把它當成空檔（FIN-068 r1 在 macOS 量過）。
  if (st.size < 2) return { kind: st.size ? 'oneByte' : 'empty', at: file };
  // 拿掉這一道時，唯讀的檔照樣開得起來、讀得到，要到第一次存檔才失敗；讀不到的到第一次開庫才失敗（FIN-061 在拿掉這一道的複本上量過）。
  const blocked = blockedBy(file);
  if (blocked) return isRefused(blocked) ? { kind: 'perm', at: file } : { kind: 'unknown', at: realStoreFile(file), code: blocked };
  let real;
  try { real = realpathSync.native(file); } catch (e) { return { kind: 'unknown', at: realStoreFile(file), code: codeOf(e) }; }
  // 旁邊的兩個檔唯讀時也一樣，要到第一次存檔才失敗（FIN-084）。沒有它們是正常的，但要確認真的不在才略過：斷掉的連結算在；查不出來的停下。
  for (const side of ['-wal', '-shm']) {
    const at = real + side;
    let code = blockedBy(at);
    if (!code) continue;
    try { lstatSync(at); } catch (e) { code = codeOf(e); if (code === 'ENOENT') continue; }
    return isRefused(code) ? { kind: 'side', at, side } : { kind: 'unknown', at, side, code };
  }
  return null;
}

/** 雙擊入口說的話。 @param {StoreFileProblem} p */
function startMessage({ kind, at, side, code }) {
  if (kind === 'folder') return `資料檔所在的資料夾進不去（權限不對），看不到資料檔在不在：${at}\n這次不啟動。請查看那個資料夾的權限，交給協作者檢查。`;
  if (kind === 'oneByte') return `資料檔只有 1 個位元組，跟空檔一樣不能開：${at}\n為了不讓網頁開成示範帳本，這次不啟動。`;
  if (kind === 'perm') return `資料檔要能讀也要能寫，現在的權限不行：${at}\n網頁會開到一半才失敗，所以這次不啟動。請查看這個檔的權限，交給協作者檢查。`;
  if (kind === 'side') return `資料檔旁邊的 ${side} 檔要能讀也要能寫，現在的權限不行：${at}\n網頁會打不開，或第一次存檔就失敗，所以這次不啟動。請查看這個檔的權限，交給協作者檢查。`;
  if (kind === 'unknown') return `量不到資料檔${side ? `旁邊 ${side} 檔` : ''}的大小（${code}）：${at}\n這次不啟動。請把這段訊息交給協作者檢查。`;
  return `找不到 .store-file.local 指的資料檔，或它是空的：${at}\n為了不讓網頁開成示範帳本，這次不啟動。`;
}

// start.command 直接執行這一支，給它資料檔的位置。有問題就把話說完、結束碼 3；3 以外的非零是這一支自己壞掉，由 start.command 說。
if (isMainModule(import.meta.url)) {
  const problem = storeFileProblem(process.argv[2] ?? '');
  if (problem) {
    console.log('\n無法啟動：' + startMessage(problem));
    process.exitCode = 3;
  }
}
