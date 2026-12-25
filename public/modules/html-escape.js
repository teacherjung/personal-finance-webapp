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
 * 拿名稱去認是不是同一個、抄進帳本、填進編輯窗時不用這一支，用下面的 `nameText`。`lib/derive.js` 的 `textOf` 也不行，清單會變成空白。
 * 例外照這一支：手動記帳寫著「[object Object]」的，帳戶改名時照字比（`lib/routes/crud.js` 的 `onAccountSave`）；
 * 訂閱上的續費卡（`subscriptions.js` 的 `cardOf`）存成物件的，要看得出「有寫、但已失效」，當成空白就變成沒有卡。
 * @param {unknown} v @returns {string}
 */
export const asText = (v) => { try { return String(v ?? ''); } catch { return ''; } };

/**
 * 名稱拿去認「是不是同一個」、抄進帳本時用的字。名稱可能存成數字或清單，寫在別筆上的是字，直接比會認不出是同一個。
 * 沒有名稱、或備份壞掉讀不出來的回 undefined，跟留白的（空字串）分開：缺的那一格什麼都證明不了。
 * 存成物件的也是：變成文字全都是「[object Object]」，兩個不同的看起來會一樣，抄進帳本也沒有人看得懂。
 * @param {unknown} name @returns {string|undefined}
 */
export const nameText = (name) => {
  if (typeof name === 'string') return name;
  const text = asText(name);
  return text && !text.includes('[object Object]') ? text : undefined;
};
/** 同上，沒有字的當成空白：編輯窗打字的格子、拿名稱當值的選單、篩選與搜尋走這裡，才會是同一個字。拿編號當值的選單（選卡片）只是把名稱印出來，不用。 @param {unknown} name @returns {string} */
export const nameOrBlank = (name) => nameText(name) ?? '';

/**
 * 插入 innerHTML 前必過（鐵則 3）。
 * 連單引號一起跳脫（`&#39;`）：目前全站屬性都用雙引號、尚未被利用，但補上後單/雙引號屬性都安全（多人化前的預防）。
 * @param {unknown} s @returns {string}
 */
export const esc = (s) => asText(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c] || c));
