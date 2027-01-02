// @ts-check
// 樹根有 .store-file.local（真實資料放在別處）時，開庫之前先看資料檔的狀況；只看檔案系統、不開 SQLite。
// 雙擊入口（start.command，在 npm 之前）與網頁（lib/store.js 的 bindingProblem）都問這一支：各寫一份的話，
// 連結怎麼解、「查不到」算不算「沒有」這種細節會走散。是哪一種狀況由這裡判，話由兩邊各自說。
import { isUtf8 } from 'node:buffer';
import { accessSync, constants, lstatSync, readFileSync, readlinkSync, realpathSync, statSync } from 'node:fs';
import { isAbsolute } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { isMainModule } from './is-main.js';

/** at＝要去看的那個檔；side＝出問題的是旁邊的哪一個；說不準是沒有還是權限的（unknown），why＝哪一個檔怎麼了、code＝系統給的原因（不是一般檔的，寫它是什麼）。
 * @typedef {{ kind: 'folder'|'missing'|'notFile'|'empty'|'oneByte'|'perm'|'side', at: string, side?: string } | { kind: 'unknown', at: string, side?: string, why: string, code: string }} StoreFileProblem */

const codeOf = (/** @type {unknown} */ e) => String(/** @type {any} */ (e)?.code ?? '沒有錯誤碼');
const isDenied = (/** @type {string} */ code) => code === 'EACCES' || code === 'EPERM';
/** 主檔的這幾個碼說「找不到」：不在、中間有一段不是資料夾、名字或連結太長、連結繞圈或層數太多——系統照那個位置走不到檔，不等於檔真的不在。別的碼（例如讀取出錯）是查不出來，不可以說成找不到。 */
const isAbsent = (/** @type {string} */ code) => ['ENOENT', 'ENOTDIR', 'ENAMETOOLONG', 'ELOOP'].includes(code);
/** 能讀也能寫回空字串，不能的回系統給的原因。 */
const blockedBy = (/** @type {string | Buffer} */ path) => { try { accessSync(path, constants.R_OK | constants.W_OK); return ''; } catch (e) { return codeOf(e); } };
/** 系統沒有說是權限的，不可以叫人去查權限；說不準的就說查不出來，不猜是哪一種原因。 @param {string} code */
const whyNot = code => code === 'EROFS' ? '在唯讀的磁碟上' : '的狀況查不出來';

/**
 * 設定裡寫的位置 → 開庫真的會打開的位置。開庫用的是 file: URI（lib/store.js 的 pathToFileURL），它會先把寫出來的 `..` 消掉，
 * 檔案系統自己走則是走進去之後才退回來：寫「連到別處的資料夾/../帳本」時，兩種走法是兩個檔（#869 第二輪複審）。
 * @param {string} text
 */
export const storeLocation = (text) => fileURLToPath(pathToFileURL(text));

/**
 * 照檔案系統的走法把一個位置走到底：遇到連結就跟下去，資料夾是連結的也一樣。SQLite 開檔時會把符號連結解到底，-wal、-shm、-journal 都放在真檔旁邊（FIN-082）。
 * 自己一段一段走，是因為連結指到的位置裡也可能有 `..`：那要走進去之後才退回來，先把它消掉會走到別的資料夾去。
 * 每一段都問系統走不走得過去，`..` 和多出來的斜線也問：不問的話，會走過系統走不過去的地方，印出另一個檔。
 * at＝真檔的位置（不在的話，就是它該在的位置）。
 * code 有字＝沒有走到底（資料夾進不去、讀取出錯、層數太多、連結指到的檔名不是 UTF-8），at 是卡住的地方：可以印出來給人看，不可以當成真檔的位置。
 * @param {string} path @returns {{ at: string, code: string }}
 */
export function realStoreFile(path) {
  let dir = '', left = (isAbsolute(path) ? path : `${process.cwd()}/${path}`).split('/');
  for (let links = 0; left.length;) {
    const name = left.shift(), at = `${dir}/${name}`;
    let raw;
    try { raw = readlinkSync(at, 'buffer'); } catch (e) {
      const code = codeOf(e);
      if (code === 'EINVAL') {   // 走得過去，而且不是連結：往下走
        if (name === '..') dir = dir.slice(0, dir.lastIndexOf('/')); else if (name && name !== '.') dir = at;
        continue;
      }
      return { at: [at, ...left].join('/'), code: code === 'ENOENT' && !left.length ? '' : code };   // 走到最後一個名字、那裡沒有檔：算走到底了
    }
    if (++links > 40) return { at, code: 'ELOOP' };
    if (!isUtf8(raw)) return { at, code: 'EILSEQ' };   // 轉成文字就換成另一個名字，會去看別的檔（#869 掃描）：停在這個連結，不猜
    const to = raw.toString();
    if (isAbsolute(to)) dir = '';
    left = [...to.split('/'), ...left];
  }
  return { at: dir || '/', code: '' };
}

/**
 * 資料檔要已經存在、是一般檔、不是空的（只有 1 位元組也不行）、能讀也能寫，旁邊已有的 -wal、-shm 也要是一般檔、能讀能寫。沒有問題回 null。
 * 資料夾能不能寫不在這裡（FIN-061）。
 * @param {string} text @returns {StoreFileProblem | null}
 */
export function storeFileProblem(text) {
  const file = storeLocation(text);
  // 兩種走法是兩個檔時，照寫的那一串走到的那個也要過：建檔、備份用的是它。它有問題時印它真正的位置，不印寫的那一串：人把 `..` 消掉，就查到另一個檔去了。
  const problem = text === file ? null : mainFileProblem(text);
  if (!problem) return mainFileProblem(file) ?? sideProblem(file);
  // 真正的位置要再問一次，理由對它成立才印：寫得太長、連結層數太多時系統走不到，自己一段一段走卻走得到，那裡可能是一個好好的帳本。不成立就照寫的印，系統是對它這樣說的。
  const { at } = realStoreFile(text);
  return { ...problem, at: mainFileProblem(at)?.kind === problem.kind ? at : text };
}

/** 說不準是沒有還是權限的。 @param {string} file @param {string} code */
const unsure = (file, code) => /** @type {const} */ ({ kind: 'unknown', at: realStoreFile(file).at, why: '資料檔' + whyNot(code), code });

/** 主檔：要已經存在、是一般檔、不是空的、能讀也能寫。 @param {string} file @returns {StoreFileProblem | null} */
function mainFileProblem(file) {
  let st;
  // 資料夾少了進入權限時問不到檔在不在（FIN-083）：說成「不存在」會讓人以為資料不見了。
  try { st = statSync(file); } catch (e) {
    const code = codeOf(e);
    if (isDenied(code)) return { kind: 'folder', at: realStoreFile(file).at };
    return isAbsent(code) ? { kind: 'missing', at: file } : unsure(file, code);
  }
  if (!st.isFile()) return { kind: 'notFile', at: file };
  // 空檔要在任何 SQLite 開檔之前拒絕：主檔是空的而旁邊有 -wal 時，SQLite 開檔（唯讀連線也一樣）會把那個 -wal 刪掉（FIN-068 量過）。
  // 只有 1 位元組的主檔一樣會刪：SQLite 把它當成空檔（FIN-068 r1 在 macOS 量過）。
  if (st.size < 2) return { kind: st.size ? 'oneByte' : 'empty', at: file };
  // 拿掉這一道時，唯讀的檔照樣開得起來、讀得到，要到第一次存檔才失敗；讀不到的到第一次開庫才失敗（FIN-061 在拿掉這一道的複本上量過）。
  const code = blockedBy(file);
  return !code ? null : isDenied(code) ? { kind: 'perm', at: file } : unsure(file, code);
}

/** 系統給的位元組 → 印得出來的位置。名字不是 UTF-8 的寫成 file: 網址：轉成文字就成了另一個名字，旁邊可能真的有那個檔。 @param {Buffer} path */
const textOf = path => isUtf8(path) ? path.toString() : 'file://' + path.toString('latin1').replace(/[^\w./-]/g, byte => '%' + byte.charCodeAt(0).toString(16).toUpperCase().padStart(2, '0'));

/** 旁邊已有的 -wal、-shm：要是一般檔，而且能讀也能寫，唯讀時一樣要到第一次存檔才失敗（FIN-084）。沒有它們是正常的，但要確認真的不在才略過；查不出來的停下。
 * 位置照系統給的位元組往下查：真檔的名字不是 UTF-8 時，轉成文字就是另一個檔（#869 掃描）。
 * @param {string} file @returns {StoreFileProblem | null} */
function sideProblem(file) {
  let real;
  try { real = realpathSync.native(file, 'buffer'); } catch (e) { return unsure(file, codeOf(e)); }
  for (const side of ['-wal', '-shm']) {
    const path = Buffer.concat([real, Buffer.from(side)]), at = textOf(path);
    let code;
    try {
      const st = lstatSync(path);
      // SQLite 不跟著連結走（連到好好的檔也一樣），資料夾、具名管線也打不開（#869 掃描）。說成權限的話，改好權限還是打不開。
      if (!st.isFile()) return { kind: 'unknown', at, side, why: `資料檔旁邊的 ${side} 不是一般檔案`, code: st.isSymbolicLink() ? '是連結' : st.isDirectory() ? '是資料夾' : '是特殊檔' };
      code = blockedBy(path);
    } catch (e) { code = codeOf(e); }
    if (!code || code === 'ENOENT') continue;   // ENOENT：不在，或剛好被正在關的程式收走
    return isDenied(code) ? { kind: 'side', at, side } : { kind: 'unknown', at, side, why: `資料檔旁邊的 ${side} 檔${whyNot(code)}`, code };
  }
  return null;
}

/** 看不見的字：控制字元、一般那一格以外的空白、零寬的（DI＝Unicode 說畫面上可以不畫的那些），還有點字的空格。 */
const UNSEEN = /(?! )[\p{C}\p{Z}\p{DI}\u2800]/gu;
/**
 * 印給人看的位置。有看不見的字、最後是空白、空白連著兩格以上的，加引號、把看不見的寫成代號，印成一行；其他照原樣印。
 * 都照原樣印的話，那一行可能剛好是旁邊另一個檔的名字（只差最後一個換行），人會去查好好的那一個（#869 第五輪複審）。
 * @param {string} at
 */
const shown = (at) => at.search(UNSEEN) < 0 && !/ $| {2}/.test(at) ? at
  : JSON.stringify(at).replace(UNSEEN, char => char.split('').map(unit => '\\u' + unit.charCodeAt(0).toString(16).padStart(4, '0')).join(''));

/** 雙擊入口說的話。 @param {StoreFileProblem} p */
function startMessage(p) {
  const { kind, side } = p, at = shown(p.at);
  if (kind === 'folder') return `資料檔所在的資料夾進不去（權限不對），看不到資料檔在不在：${at}\n這次不啟動。請查看那個資料夾的權限，交給協作者檢查。`;
  if (kind === 'oneByte') return `資料檔只有 1 個位元組，跟空檔一樣不能開：${at}\n為了不讓網頁開成示範帳本，這次不啟動。`;
  if (kind === 'perm') return `資料檔要能讀也要能寫，現在的權限不行：${at}\n網頁會開到一半才失敗，所以這次不啟動。請查看這個檔的權限，交給協作者檢查。`;
  if (kind === 'side') return `資料檔旁邊的 ${side} 檔要能讀也要能寫，現在的權限不行：${at}\n網頁會打不開，或第一次存檔就失敗，所以這次不啟動。請查看這個檔的權限，交給協作者檢查。`;
  if (kind === 'unknown') return `${p.why}（${p.code}）：${at}\n這次不啟動。請把這段訊息交給協作者檢查。`;
  return `找不到 .store-file.local 指的資料檔，或它是空的：${at}\n為了不讓網頁開成示範帳本，這次不啟動。`;
}

// start.command 直接執行這一支，資料檔的位置從標準輸入原樣給它。有問題就把話說完、結束碼 3；3 以外的非零是這一支自己壞掉，由 start.command 說。
// 不是 UTF-8 的一律停下，不看換過之後那個名字有沒有檔：網頁收到的 STORE_FILE 也會把讀不懂的位元組換成 U+FFFD（�），開到的是那一個，不是設定寫的。
if (isMainModule(import.meta.url)) {
  const line = readFileSync(0), readable = isUtf8(line), problem = readable ? storeFileProblem(line.toString()) : null;
  if (!readable || problem) {
    console.log('\n無法啟動：' + (problem ? startMessage(problem) : '.store-file.local 的第一行有讀不懂的字（不是 UTF-8），不知道指的是哪一個檔。\n這次不啟動。請交給協作者把資料檔的位置重新寫一次。'));
    process.exitCode = 3;
  }
}
