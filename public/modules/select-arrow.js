// @ts-check
// 單選下拉的箭頭：每個單選下拉外面包一層 <span class="sel">，裡面放圖示庫的 chevron-down，
// 跟信用卡費頁的年、月下拉（public/modules/transactions.js 的 .cashflow-select）同一個圖示。
// 為什麼不在樣式檔畫：樣式檔不載圖（test/bank-accounts-asof-ui.test.js「畫面文字不可以住在 CSS」），
// 用漸層拼的線在 1、2 倍縮放下端點對不齊、轉角斷開。
// 為什麼在這裡統一包、不在各頁樣板裡包：下拉散在各頁樣板與通用表單（public/app.js 的 openForm），
// 整頁重畫、彈窗、局部重畫都會產生新的下拉；觀察 document 新加進來的節點，之後新增的下拉也會拿到同一個箭頭（C37）。
// 900px 以下這一層不佔位置、箭頭不顯示（public/styles.css），手機版照舊（C32）。
import { icon } from './icons.js';

const ARROW = `<span class="sel-arrow" aria-hidden="true">${icon('chevron-down', 18)}</span>`;

/** 已經有自己的箭頭的（信用卡費頁、銀行收支表單的 .cashflow-select）不再包，避免兩個箭頭。
 * 沒掛在頁面上的也不包：觀察者晚一拍才跑，加進來又馬上被拿掉的下拉還會出現在 addedNodes；
 * 瀏覽器原生的 moveBefore 對沒掛在頁面上的節點會丟錯，丟了就中斷這一批，後面真正掛上去的下拉都包不到。
 * 之後再掛上去時觀察者會再看到它一次。
 * @param {HTMLSelectElement} sel */
const needsArrow = sel => sel.isConnected && !sel.multiple && !(sel.size > 1) && !sel.parentElement?.matches('.sel, .cashflow-select');

/** 把 root 本身或裡面還沒包的單選下拉包起來。
 * @param {Node} root */
export function wrapSelects(root) {
  if (root.nodeType !== 1 && root.nodeType !== 9) return;   // 只看元素與整份文件（文字節點沒有下拉）
  const el = /** @type {Element|Document} */ (root);
  const found = 'localName' in el && el.localName === 'select' ? [el] : [...el.querySelectorAll('select')];
  for (const sel of /** @type {HTMLSelectElement[]} */ (found)) {
    if (!needsArrow(sel)) continue;
    const doc = sel.ownerDocument, box = doc.createElement('span');
    box.className = 'sel';
    sel.before(box);
    // 頁面重畫後會把焦點還給同一個下拉（public/modules/cashflow.js 換月份後還焦點），這裡在那之後才跑：
    // 一般的搬動會讓焦點掉到頁面上，用 moveBefore 搬焦點留著；瀏覽器沒有 moveBefore 就搬完再聚焦回去。
    const focused = doc.activeElement === sel;
    const mover = /** @type {{ moveBefore?: (node: Node, child: Node | null) => void }} */ (/** @type {unknown} */ (box));   // TypeScript 的 DOM 型別還沒有 moveBefore
    if (typeof mover.moveBefore === 'function') mover.moveBefore(sel, null);
    else box.append(sel);
    if (focused && doc.activeElement !== sel) sel.focus({ preventScroll: true });
    box.insertAdjacentHTML('beforeend', ARROW);
  }
}

/** 先包現有的，之後 root 底下新加進來的下拉也包。回傳觀察者（考題用來停掉）。
 * @param {Element|Document} root */
export function watchSelects(root) {
  wrapSelects(root);
  const view = (root.ownerDocument ?? /** @type {Document} */ (root)).defaultView ?? globalThis;
  const observer = new view.MutationObserver(records => {
    for (const record of records) for (const node of record.addedNodes) if (node.nodeType === 1) wrapSelects(node);
  });
  observer.observe(root, { childList: true, subtree: true });
  return observer;
}
