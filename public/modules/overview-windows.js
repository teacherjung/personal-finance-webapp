// @ts-check
// 總覽上那些可以點的字：開哪個視窗、視窗裡怎麼拉怎麼點。內容在 overview-info.js，這裡只接事件。
import { api, esc, money, toast, wan } from '../app.js';
import { openModalShell } from './modal-shell.js';
import { icon } from './icons.js';
import { big } from './overview-cards.js';
import { overviewInfo, overviewInfoHtml } from './overview-info.js';

/** @typedef {import('./overview-cards.js').Summary} Summary */
const deps = () => ({ esc, wan, money, icon });   // 用到才取：本檔頂層碰 app.js 的東西會整站白屏（循環 import，鐵則 2）

let yearly = false;   // 付款時程底下的每月／年化：總覽重畫後照上次選的

/** 圓環與清單互相對得到：滑到哪一類，其他類變淡，圓環中間換成那一類的名字與金額；離開就換回總資產。
    名字可能是使用者自己打的類別，所以用 textContent 放，不組 HTML。 @param {HTMLElement} root */
export function pairRing(root) {
  const parts = /** @type {HTMLElement[]} */ ([...root.querySelectorAll('.ov-alloc [data-c]')]);
  const center = /** @type {HTMLElement|null} */ (root.querySelector('.ov-alloc .ov-ring > div')), base = center?.innerHTML ?? '';
  for (const part of parts) {
    part.onmouseenter = () => {
      for (const each of parts) each.classList.toggle('fade', each.dataset.c !== part.dataset.c);
      const row = parts.find(each => each.tagName === 'LI' && each.dataset.c === part.dataset.c);
      if (!center || !row) return;
      center.replaceChildren(...[['span', String(row.dataset.c)], ['b', String(row.dataset.v)], ['span', '萬元']].map(([tag, text]) => Object.assign(document.createElement(tag), { textContent: text })));
    };
    part.onmouseleave = () => { for (const each of parts) each.classList.remove('fade'); if (center) center.innerHTML = base; };
  }
  const cycle = /** @type {HTMLElement|null} */ (root.querySelector('.ov-cycle'));
  if (cycle) {
    cycle.setAttribute('aria-pressed', String(yearly));
    cycle.onclick = () => { yearly = !yearly; cycle.setAttribute('aria-pressed', String(yearly)); };
  }
}

/** 開一個說明視窗：有給圖示才放在標題前面，沒給的話裡面也不放；按鈕要去的就是這一頁時不放；點了連結先關窗，換頁不會自己關。 @param {import('./overview-info.js').Info} info */
function openShell(info) {
  const { root, close } = openModalShell({ title: info.title, bodyHtml: overviewInfoHtml(info.go?.[0] === location.hash ? { ...info, go: undefined } : info, info.icon ? icon : () => '') });
  if (info.icon) root.querySelector('.modal-head h2').insertAdjacentHTML('afterbegin', icon(info.icon, 26));
  const box = /** @type {HTMLElement} */ (root.querySelector('.oi'));
  for (const link of /** @type {HTMLElement[]} */ ([...box.querySelectorAll('a[href^="#"]')])) link.onclick = close;
  return box;
}

/** 只有說明、沒有東西可以拉或點的視窗。 @param {import('./overview-info.js').Info} info */
export function openPlainInfo(info) {
  const box = openShell(info), { value, lead, live } = info.show({}), put = (/** @type {string} */ sel, /** @type {string} */ html) => { /** @type {HTMLElement} */ (box.querySelector(sel)).innerHTML = html; };
  put('.oi-value', big(value));
  /** @type {HTMLElement} */ (box.querySelector('.oi-say')).textContent = lead;
  put('.oi-live', live);
}

/**
 * @param {string} key 哪一個說明 @param {Summary} summary 目前畫面上的那一份
 * @param {() => void} onLedgerChange 在視窗裡標了「一次性」、已經存好：請總覽重畫
 * @param {Partial<import('./overview-info.js').Info>} [own] 別頁的卡片用另一個名字、或不要圖示時
 */
export function openOverviewInfo(key, summary, onLedgerChange, own) {
  let s = summary, info = overviewInfo(key, s, deps());
  if (!info) return;
  /** @type {Record<string, any>} */
  const v = { ...info.start };
  const box = openShell({ ...info, ...own }), find = (/** @type {string} */ sel) => /** @type {any} */ (box.querySelector(sel)), saving = new Set();
  let reads = 0;

  const draw = () => {
    if (!info) return;
    const { value, lead, live } = info.show(v), at = document.activeElement?.closest?.('.oi-live') ? /** @type {HTMLElement} */ (document.activeElement).dataset : null;
    find('.oi-value').innerHTML = big(value).replace(/ (年|個月)(?= |$)/g, '<small>$1</small>');
    find('.oi-say').textContent = lead;
    find('.oi-live').innerHTML = live;
    for (const out of /** @type {HTMLElement[]} */ ([...box.querySelectorAll('.oi-out')])) { const show = find(`output[data-out="${out.dataset.for}"]`); if (show) show.textContent = out.textContent; }
    // 重畫會把按到的那顆換掉，焦點要放回同一顆，鍵盤才能接著按
    if (at) [...find('.oi-live').querySelectorAll('button')].find(b => (at.set && b.dataset.set === at.set) || (at.item && b.dataset.item === at.item))?.focus({ preventScroll: true });
  };

  /** 標或取消「一次性」：存好才重新讀數字；連點同一筆時，等上一次回來再說。 @param {string} id */
  const mark = async (id) => {
    const item = s.overview.flow.items.find(each => each.id === id);
    if (!item || saving.has(id)) return;
    saving.add(id);
    try {
      const saved = await api(`/transactions/${encodeURIComponent(id)}`, { method: 'PUT', body: { oneOff: !item.oneOff } });
      if ((saved?.oneOff === true) === item.oneOff) throw new Error('伺服器沒有存進去');
    } catch (e) {
      saving.delete(id);
      toast(`沒有存成：${/** @type {any} */ (e).message}`, true);
      return;
    }
    onLedgerChange();
    const read = ++reads;
    try {
      const fresh = await api('/summary');
      if (read === reads) { s = { ...fresh, change: s.change }; info = overviewInfo(key, s, deps()); draw(); }   // 又標了一筆：交給後面那次
    } catch { if (box.isConnected) toast('已經存好，但數字沒有更新，請重新整理頁面。', true); }   // 不說「重新打開視窗」：視窗用的是總覽手上那一份，總覽也沒讀到時，重開還是舊的
    finally { saving.delete(id); }
  };

  box.oninput = (/** @type {Event} */ e) => { const at = /** @type {HTMLInputElement} */ (e.target); if (at.type === 'range') { v[at.name] = Number(at.value); draw(); } };
  box.onclick = (/** @type {Event} */ e) => {
    const at = /** @type {HTMLElement} */ (e.target), set = /** @type {HTMLElement|null} */ (at.closest('[data-set]')), flip = /** @type {HTMLElement|null} */ (at.closest('[data-toggle]')), item = /** @type {HTMLElement|null} */ (at.closest('[data-item]'));
    if (set) { const text = String(set.dataset.set), colon = text.indexOf(':'), name = text.slice(0, colon), value = text.slice(colon + 1); v[name] = v[name] === value ? undefined : value; draw(); }
    if (flip) { const name = String(flip.dataset.toggle); v[name] = !v[name]; flip.setAttribute('aria-checked', String(v[name])); draw(); }
    if (item) mark(String(item.dataset.item));
  };
  draw();
}
