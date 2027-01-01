// @ts-check
// 使用說明書的「帶我去…」：換到那一頁，把要看的東西照亮，旁邊小森森說一句話。
// 照亮的時候整頁蓋著一層，底下也設成不能操作（inert），點哪裡都只是關掉：指著「IBKR 同步」這種按鈕時，不會不小心按下去。
import { monthKey, toast } from '../app.js';
import { addMonths } from './subscriptions-model.js';

const WAIT = 8000;   // 那一頁要先抓資料才畫得出來，等這麼久還找不到就算了
const DOUBLE = 400;   // 連按兩下「帶我去…」，第二下會落在剛蓋上來的這一層：這麼短的時間內不算是要關掉
const GAP = 8, SIDE = 16;   // 亮框比東西大一點；說明離視窗邊至少這麼遠
/** 還在等、或還亮著的那一次，怎麼收掉。 @type {(() => void) | null} */
let closeLast = null;

/** @param {{ page: string, lastMonth?: boolean, spot: string, say: string }} target 開哪一頁（lastMonth＝打開上個月，跟提醒的按鈕用同一種網址）、指哪一個東西（選擇器）、說什麼 @param {string} back 「回說明書」回到哪個網址 */
export function pointAt({ page, lastMonth, spot, say }, back) {
  closeLast?.();
  const seek = () => /** @type {HTMLElement|null} */ (document.querySelector(`#view ${spot}`)), started = Date.now();
  location.hash = `#${page}${lastMonth ? `?month=${addMonths(monthKey(), -1)}` : ''}`;
  const timer = setInterval(() => {
    const found = seek();
    if (!found && Date.now() - started < WAIT) return;
    stop();
    if (found) light(seek, say, back); else toast('那一頁還沒準備好，等一下再按一次', true);
  }, 60);
  const left = () => { if (location.hash.split('?')[0] !== `#${page}`) stop(); };   // 等的時候自己走到別頁，就不要再跳出來；問號後面不比，那一頁看過是哪個月就會把它拿掉
  const stop = () => { clearInterval(timer); removeEventListener('hashchange', left); closeLast = null; };
  addEventListener('hashchange', left);
  closeLast = stop;
}

/** 照亮。 @param {() => HTMLElement|null} seek @param {string} say @param {string} back */
function light(seek, say, back) {
  const cover = document.createElement('div'), under = document.querySelectorAll('.sidebar, #view'), since = Date.now();
  cover.className = 'mn-spot';
  cover.innerHTML = `<i></i><div class="mn-tip" role="dialog" aria-modal="true" aria-labelledby="mn-tip-say"><img src="assets/guide-return-positive.webp" alt="小森森"><p id="mn-tip-say"></p><div><button type="button" class="btn-ghost">回說明書</button><button type="button" class="btn">知道了</button></div></div>`;
  const hole = /** @type {HTMLElement} */ (cover.querySelector('i')), tip = /** @type {HTMLElement} */ (cover.querySelector('.mn-tip'));
  const [home, done] = /** @type {HTMLButtonElement[]} */ ([...cover.querySelectorAll('button')]);
  /** @type {HTMLElement} */ (cover.querySelector('p')).textContent = say;

  /** @type {HTMLElement|null} */ let last = null;
  /** 跟著那個東西走。背景更新完會整頁重畫：舊的那個被換掉、捲動位置也歸零，所以每次重新找，換了新的就再捲過去。 */
  const place = () => {
    const found = seek();
    if (!found) return;
    if (found !== last) { last = found; found.scrollIntoView({ block: 'center' }); }
    const box = found.getBoundingClientRect(), top = box.top - GAP, left = box.left - GAP, height = box.height + 2 * GAP, width = box.width + 2 * GAP;
    Object.assign(hole.style, { top: `${top}px`, left: `${left}px`, width: `${width}px`, height: `${height}px` });
    const below = top + height + SIDE, lowest = innerHeight - tip.offsetHeight - SIDE;
    const from = width > 2 * tip.offsetWidth ? left + width - tip.offsetWidth : left;   // 很寬的（一整張表的標題）靠右放，底下最左邊那一欄才看得到
    tip.style.top = `${Math.max(SIDE, Math.min(below <= lowest ? below : top - SIDE - tip.offsetHeight, lowest))}px`;   // 就算捲到東西看不見了，兩顆按鈕也留在畫面上
    tip.style.left = `${Math.max(SIDE, Math.min(from, innerWidth - tip.offsetWidth - SIDE))}px`;
  };
  const close = () => {
    clearInterval(timer);
    closeLast = null;
    cover.remove();
    for (const each of under) each.removeAttribute('inert');
    removeEventListener('scroll', place, true);
    removeEventListener('resize', place);
    removeEventListener('hashchange', close);
    document.removeEventListener('keydown', keys, true);
  };
  /** 關掉、留在這一頁。焦點：要改的是一格數字就放進去，直接能打；不然放頁首標題——放在那顆按鈕上的話，多按一下 Enter 就真的按下去了。 */
  const stay = () => {
    close();
    const next = /** @type {HTMLElement|null} */ (seek()?.querySelector('input') ?? document.querySelector('#view h1'));
    if (next && next.tabIndex < 0) next.tabIndex = -1;
    next?.focus({ preventScroll: true });
  };
  /** Esc 關掉；Tab 只在兩顆按鈕之間走，跟共用彈窗一樣（app.js 的 bindModalAccessibility）：底下那一頁不能操作，放它走就會跑到瀏覽器的網址列。 */
  const keys = (/** @type {KeyboardEvent} */ e) => {
    if (e.key === 'Escape') { e.preventDefault(); stay(); }
    if (e.key !== 'Tab') return;
    e.preventDefault();
    const [first, other] = e.shiftKey ? [done, home] : [home, done];
    (document.activeElement === first ? other : first).focus({ preventScroll: true });
  };

  document.body.append(cover);
  for (const each of under) each.setAttribute('inert', '');
  place();
  const timer = setInterval(place, 120);
  addEventListener('scroll', place, true);
  addEventListener('resize', place);
  addEventListener('hashchange', close);
  document.addEventListener('keydown', keys, true);
  cover.onclick = e => {
    if (Date.now() - since < DOUBLE || (tip.contains(/** @type {Node} */ (e.target)) && e.target !== home && e.target !== done)) return;
    if (e.target !== home) { stay(); return; }
    close();
    addEventListener('hashchange', () => /** @type {HTMLElement|null} */ (document.querySelector('.mn [data-go]'))?.focus(), { once: true });   // 回到剛才按的那一顆
    location.hash = back;
  };
  done.focus({ preventScroll: true });
  closeLast = close;
}
