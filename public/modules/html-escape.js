// @ts-check
// HTML 跳脫的**單一真相**（零依賴純模組；鐵則 3 的實作本體）。
//
// 為什麼要從 `public/app.js` 搬出來（#409，2026-08-05）：
// `app.js` 模組頂層就會碰 document／localStorage，**node 裡 import 不進來**（實測；
// `test/xss-id-escaping.test.js` 原本因此只能把那一行原始碼抓出來現場 eval）。
// 於是任何「需要跟正式環境用同一份跳脫」的零 DOM 純模組（第一個是 `form-options.js`）都拿不到它，
// 只剩下自己抄一份這條路——而抄出來的第二份會漂，跳脫走散＝XSS 缺口。
//
// 搬家對呼叫端零影響：`app.js` 仍原樣 `export { esc }`，向它拿 `esc` 的 import 一行都不用改；
// AGENTS 鐵則 3 寫的「app.js 提供」也仍然成立。這裡不要把那種 import 整句寫出來：後端也引用這一支，
// `test/hosted-auth.test.js` 照字面找後端用到的檔（註解也算），寫了就會把 app.js 當成後端程式。

/**
 * 值變成文字；變不成的當成空白。手改過或壞掉的備份還原得進來，名稱可能是 `{"toString":null}` 這種物件：
 * 直接 `String()` 會拋錯，一個壞名稱就讓整頁停在「載入失敗」，要把它改好的編輯窗也打不開。
 * 拿名稱排序、查表、拼進句子的地方不經過 `esc`，也要先過這裡。
 * 後端拿帳戶名稱去比對、抄到交易上時也用這一支，跟畫面上看到的字才會一樣；`lib/derive.js` 的 `textOf` 不行，清單會變成空白。
 * @param {unknown} v @returns {string}
 */
export const asText = (v) => { try { return String(v ?? ''); } catch { return ''; } };

/**
 * 插入 innerHTML 前必過（鐵則 3）。
 * 連單引號一起跳脫（`&#39;`）：目前全站屬性都用雙引號、尚未被利用，但補上後單/雙引號屬性都安全（多人化前的預防）。
 * @param {unknown} s @returns {string}
 */
export const esc = (s) => asText(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c] || c));
