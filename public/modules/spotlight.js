// @ts-check
// 使用說明書的「帶我去看」：換到那一頁，把要看的東西照亮，旁邊小森森說一句話。
// 照亮的時候整頁蓋著一層，點哪裡都只是關掉：指著「IBKR 同步」這種按鈕時，不會不小心按下去。
import { toast } from '../app.js';

const WAIT = 8000;   // 那一頁要先抓資料才畫得出來，等這麼久還找不到就算了
const GAP = 8, SIDE = 16;   // 亮框比東西大一點；說明離視窗邊至少這麼遠
/** 還在等、或還亮著的那一次，怎麼收掉。 @type {(() => void) | null} */
let closeLast = null;

/** @param {{ page: string, spot: string, say: string }} target 開哪一頁、指哪一個東西（選擇器）、說什麼 @param {string} back 「回說明書」回到哪個網址 */
export function pointAt({ page, spot, say }, back) {
  closeLast?.();
  const hash = `#${page}`, seek = () => /** @type {HTMLElement|null} */ (document.querySelector(`#view ${spot}`)), started = Date.now();
  location.hash = hash;
  const timer = setInterval(() => {
    const found = seek();
    if (!found && Date.now() - started < WAIT) return;
    stop();
    if (found) light(seek, say, back); else toast('那一頁還沒準備好，等一下再按一次「帶我去看」', true);
  }, 60);
  const left = () => { if (location.hash !== hash) stop(); };   // 等的時候自己走到別頁，就不要再跳出來
  const stop = () => { clearInterval(timer); removeEventListener('hashchange', left); closeLast = null; };
  addEventListener('hashchange', left);
  closeLast = stop;
}

/** 照亮。 @param {() => HTMLElement|null} seek @param {string} say @param {string} back */
function light(seek, say, back) {
  const cover = document.createElement('div');
  cover.className = 'mn-spot';
  cover.innerHTML = `<i></i><div class="mn-tip" role="dialog" aria-modal="true" aria-labelledby="mn-tip-say"><img src="assets/guide-return-positive.webp" alt="小森森"><p id="mn-tip-say"></p><div><button type="button" class="btn-ghost">回說明書</button><button type="button" class="btn">知道了</button></div></div>`;
  const hole = /** @type {HTMLElement} */ (cover.querySelector('i')), tip = /** @type {HTMLElement} */ (cover.querySelector('.mn-tip'));
  const [home, done] = /** @type {HTMLButtonElement[]} */ ([...cover.querySelectorAll('button')]);
  /** @type {HTMLElement} */ (cover.querySelector('p')).textContent = say;

  /** 跟著那個東西走：頁面會捲動、背景更新完會整頁重畫（舊的那個被換掉），所以每次都重新找。 */
  const place = () => {
    const box = seek()?.getBoundingClientRect();
    if (!box) return;
    const top = box.top - GAP, left = box.left - GAP, height = box.height + 2 * GAP, width = box.width + 2 * GAP;
    Object.assign(hole.style, { top: `${top}px`, left: `${left}px`, width: `${width}px`, height: `${height}px` });
    const below = top + height + SIDE, fits = below + tip.offsetHeight + SIDE <= innerHeight;
    tip.style.top = `${Math.max(SIDE, fits ? below : top - SIDE - tip.offsetHeight)}px`;
    tip.style.left = `${Math.min(Math.max(SIDE, left), innerWidth - tip.offsetWidth - SIDE)}px`;
  };
  const close = () => {
    clearInterval(timer);
    closeLast = null;
    cover.remove();
    removeEventListener('scroll', place, true);
    removeEventListener('resize', place);
    removeEventListener('hashchange', close);
    document.removeEventListener('keydown', keys, true);
  };
  const keys = (/** @type {KeyboardEvent} */ e) => {
    if (e.key === 'Escape') { e.preventDefault(); close(); }
    if (e.key === 'Tab') { e.preventDefault(); (document.activeElement === done ? home : done).focus(); }   // 只有兩顆按鈕，焦點不跑到底下那一頁
  };

  document.body.append(cover);
  seek()?.scrollIntoView({ block: 'center' });
  place();
  const timer = setInterval(place, 120);
  addEventListener('scroll', place, true);
  addEventListener('resize', place);
  addEventListener('hashchange', close);
  document.addEventListener('keydown', keys, true);
  cover.onclick = e => {
    if (tip.contains(/** @type {Node} */ (e.target)) && e.target !== home && e.target !== done) return;
    close();
    if (e.target === home) location.hash = back;
  };
  done.focus({ preventScroll: true });
  closeLast = close;
}
