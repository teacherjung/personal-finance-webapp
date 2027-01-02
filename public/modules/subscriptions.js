// @ts-check
// 訂閱追蹤頁（頁面協調層）：攤提數學已歸戶 subscriptions-model.js（系統優化階段二②，零依賴純函式＋
// 前後端對照考題）；A4 列印報表已歸戶 subscriptions-report.js（階段二③）。本檔留 DOM/圖表/表單。
// subStatus 留此（吃 daysUntil＝依「今天」而變）；帶 export 的常數/函式＝報表模組的接縫（呼叫時取用、TDZ 安全）。
import { api, view, byId, esc, money, daysUntil, monthKey, openForm, openInfo, toast, currentRouteSeq, currentNavSeq, watchModalRoot } from '../app.js';
import { CHART, AXIS, GRID } from './theme.js';
import { asText, nameOrBlank } from './html-escape.js';
import { icon } from './icons.js';
import { renderHistorySection } from './history.js';
import { holdLate, swap } from './hold-place.js';
import { isCardTx } from './categories.js';   // 舊記帳清單只列銀行收支看得到的那幾筆
import {
  RECORD_START, CYCLE_LABELS, isLifetimeSub, feeMonthVal, feeYearVal,
  addMonths, costForMonth, activeInMonth, amortizedForMonth, costDetailRows,
} from './subscriptions-model.js';
import { printSubscriptionReport } from './subscriptions-report.js';

export const CATEGORIES = ['工具', '學習', '生活', '娛樂', '健康'];
export const CAT_COLOR = { '工具': CHART.blue, '健康': CHART.red, '學習': CHART.green, '娛樂': CHART.orange, '生活': CHART.yellow, '未分類': CHART.gray };
const EMAIL_OPTIONS = ['Yahoo', 'Gmail', 'iCloud', 'EIEI'];

export const fmtFee = (n) => money(n);   // 明細/表格/報表金額：整數 +「元」（app.js 統一格式器；延遲取值避免循環 import TDZ）
const categoryRank = (s) => {
  const i = CATEGORIES.indexOf(s.category || '未分類');
  return i >= 0 ? i : CATEGORIES.length;
};

function serviceNameHtml(s) {
  return `<b class="service-name">${esc(s.name)}</b>`;
}
export function cardLabel(name) {
  // hasOwn（Codex r6#3）：name='toString' 時裸查表撈到原型上的函式（truthy）→ 標籤變函式原始碼、總額算成字串
  const MAP = { '台新': '台新卡', '富邦': '富邦卡', '遠銀': '遠銀卡' };
  return (Object.hasOwn(MAP, name) ? MAP[name] : '') || name || '—';
}
/** 訂閱上的續費卡，換成畫面上的字，沒有卡是空的。先換成字，再看有沒有卡：存成數字 0 的有卡，存成空清單的沒有。 @param {any} sub */
export const cardOf = (sub) => asText(sub?.card);
/** 續費可以選的信用卡，名稱都換成畫面上的字。拿訂閱上的續費卡來比，那一邊也要換：兩邊都可能存成數字，只換一邊，會說那張卡已經失效。
 * 存成物件的留空白、不列：變成字全都一樣，續費卡也存成物件的那幾筆會被當成就是這一張，看不到已經失效。 @param {any[]} cards @returns {string[]} */
export const creditCardNames = (cards) => cards.filter(c => (c.type || 'credit') === 'credit').map(c => nameOrBlank(c.name));
function normEmail(e) {
  if (!e) return '';
  if (EMAIL_OPTIONS.includes(e)) return e;
  const s = e.toLowerCase();
  if (s.includes('gmail')) return 'Gmail';
  if (s.includes('icloud') || s.includes('me.com')) return 'iCloud';
  if (s.includes('yahoo')) return 'Yahoo';
  return e;
}

// ---- 狀態：使用中 / 即將停用 / 已停用 ----
//（不在 subscriptions-model.js：daysUntil 依「今天」而變＝非固定輸入輸出，攤提純函式不收）
export function subStatus(s) {
  if (s.status === 'ended' || s.active === false) return 'ended';
  if (s.status === 'ending' || s.endsOn) return daysUntil(s.endsOn) > 0 ? 'ending' : 'ended';
  return 'active';
}

// 月份結束後，把「已完成月份」的實際攤提凍結到歷史紀錄（只補尚未紀錄的）
let freezeInFlight = null;
async function freezeCompletedMonths(subs) {
  if (freezeInFlight) return freezeInFlight;   // 防重入（自主體檢）：雙 render 併發會各讀到「還沒寫」的 history、各送一份，後到的撞上「一個月份只收一筆」（lib/routes/crud.js）就停在半路
  freezeInFlight = (async () => {
  const hist = await api('/history');
  const have = new Set(hist.map(h => h.month));
  const lastDone = addMonths(monthKey(), -1);   // 上個（已結束）月份
  const added = [];
  let mk = RECORD_START;
  while (mk <= lastDone) {
    if (!have.has(mk)) added.push({ month: mk, amount: Math.round(amortizedForMonth(subs, mk)) });
    mk = addMonths(mk, 1);
  }
  for (const rec of added) await api('/history', { method: 'POST', body: rec });
  return added.length;
  })();
  try { return await freezeInFlight; } finally { freezeInFlight = null; }
}

const VALID_SORT_KEYS = ['manual', 'feeMonth', 'feeYear', 'when', 'card', 'email', 'category'];   // 與 SORTERS 同步
function normalizeSortKey(k) {
  if (k === 'fee') return 'feeMonth';
  if (k === 'name') return 'category';
  if (k === 'status') return 'when';
  // 白名單（Codex r9#3）：localStorage 的值可被手改成 hasOwnProperty 之類的原型名，
  // 裸查 SORTERS[key] 會拿到原型函式、.sort() 直接 TypeError、整頁掛掉
  return VALID_SORT_KEYS.includes(k) ? k : 'when';
}
const legacySortKey = normalizeSortKey(localStorage.getItem('sub_sortKey') || 'when');
const legacySortDir = localStorage.getItem('sub_sortDir') || 'asc';
const listSorts = {
  active: {
    key: normalizeSortKey(localStorage.getItem('sub_activeSortKey') || legacySortKey),
    dir: localStorage.getItem('sub_activeSortDir') || legacySortDir
  },
  ending: {
    key: normalizeSortKey(localStorage.getItem('sub_endingSortKey') || legacySortKey),
    dir: localStorage.getItem('sub_endingSortDir') || legacySortDir
  },
  ended: {
    key: normalizeSortKey(localStorage.getItem('sub_endedSortKey') || legacySortKey),
    dir: localStorage.getItem('sub_endedSortDir') || legacySortDir
  }
};
function getListSort(listKey) { return listSorts[listKey] || listSorts.active; }
/** 每張表選過幾次排序：點欄名，或拖完切成手動。拖曳要等存檔，用它看等的時候有沒有又選過。 @type {Record<string, number>} */
const sortPicks = {};
function setListSort(listKey, k, d) {
  const s = getListSort(listKey);
  s.key = normalizeSortKey(k); s.dir = d; sortPicks[listKey] = (sortPicks[listKey] || 0) + 1;
  try {
    localStorage.setItem(`sub_${listKey}SortKey`, s.key);
    localStorage.setItem(`sub_${listKey}SortDir`, s.dir);
  } catch {}
}
let charts = [];
function destroyCharts() { charts.forEach(c => c.destroy()); charts = []; }
/** @type {any} */ let syncColsTimer = 0;   // setTimeout 的代號（瀏覽器是數字、Node 型別是物件，標 any 兩邊都通）
let subscriptionNotice = '';

function subscriptionsPageHeadHtml({ showPrint = true, showAdd = true } = {}) {
  return `<div class="page-head subscriptions-page-head">
    <div><span class="page-eyebrow">固定支出管理</span><h1>訂閱追蹤</h1><p>掌握每月固定支出、下一次扣款與準備停用的服務。</p></div>
    <div class="page-actions">
      ${showPrint ? `<button class="btn-ghost icon-btn" id="printSubs" title="列印 / 匯出 PDF" aria-label="列印 / 匯出 PDF">${icon('print', 16)}</button>` : ''}
      ${showAdd ? `<button class="btn" id="addSub">${icon('plus', 16)}新增訂閱</button>` : ''}
    </div>
  </div>`;
}

function subscriptionNoticeHtml(message) {
  if (!message) return '';
  return `<div class="subscriptions-notice" role="status" aria-live="polite">${icon('check', 17)}<span>${esc(message)}</span></div>`;
}

function subscriptionsLoadingHtml() {
  return `<div class="subscriptions-page">
    ${subscriptionsPageHeadHtml({ showPrint: false, showAdd: false })}
    <section class="subscriptions-state subscriptions-loading-state" aria-live="polite" aria-busy="true">
      <span class="subscriptions-state-icon subscriptions-loading-icon">${icon('refresh', 30)}</span>
      <div><h2>正在整理訂閱狀態</h2><p>讀取清單後，系統會依停用日期校正狀態，完成後再顯示固定支出與近期扣款。</p></div>
    </section>
  </div>`;
}

function subscriptionsLoadErrorHtml(message) {
  const detail = message ? `<details><summary>查看技術資訊</summary><code>${esc(String(message))}</code></details>` : '';
  return `<div class="subscriptions-page">
    ${subscriptionsPageHeadHtml({ showPrint: false, showAdd: false })}
    <section class="subscriptions-state subscriptions-error-state" role="alert">
      <img src="assets/guide-return-neutral.webp" alt="" />
      <div><span class="subscriptions-state-kicker">這次沒有完成</span><h2>訂閱狀態暫時無法載入</h2>
        <p>若你剛完成新增、修改、刪除，或系統正在更新停用狀態，部分操作可能已經成功。請先重新載入確認，避免重複操作。</p>
        <button class="btn" id="retrySubscriptions">${icon('refresh', 16)}重新載入</button>${detail}
      </div>
    </section>
  </div>`;
}

function subscriptionsEmptyHtml(notice) {
  return `<div class="subscriptions-page">
    ${subscriptionsPageHeadHtml({ showPrint: false })}
    ${subscriptionNoticeHtml(notice)}
    <section class="subscriptions-state subscriptions-empty-state">
      <img src="assets/guide-return-neutral.webp" alt="" />
      <div><span class="subscriptions-state-kicker">從第一筆固定支出開始</span><h2>尚無訂閱紀錄</h2>
        <p>加入經常使用的服務後，這裡會整理每月攤提、下一次扣款、續費卡片與停用進度。</p>
        <button class="btn" id="emptyAddSub">${icon('plus', 16)}新增第一筆訂閱</button>
      </div>
    </section>
    <div id="historySection"></div>
    <div id="legacyRecordSection"></div>
  </div>`;
}

/** @param {number} seq @param {string} message @param {FlagFocusJob|null} [focusJob] @param {any} [operation] */
function rerenderSubscriptionsAfterAction(seq, message, focusJob = null, operation = null) {
  if (seq !== currentRouteSeq()) { finishFlagFocus(focusJob); return; }
  if (operation && !flagPresentationCurrent(operation)) return;
  subscriptionNotice = message;
  return renderSubscriptionsPage({ showLoading: false }, focusJob, null, operation);
}

// 排序用的「續費/停用」生效日期
const effDate = (s) => isLifetimeSub(s) ? '9999-12-31' : (subStatus(s) === 'active' ? s.nextCharge : s.endsOn) || s.nextCharge || '';

// 基礎升冪比較器（降冪時整體反轉）
const SORTERS = {
  manual: (a, b) => (a.order ?? 1e9) - (b.order ?? 1e9),
  feeMonth: (a, b) => feeMonthVal(a) - feeMonthVal(b),
  feeYear: (a, b) => feeYearVal(a) - feeYearVal(b),
  when: (a, b) => effDate(a).localeCompare(effDate(b)),
  card: (a, b) => cardOf(a).localeCompare(cardOf(b), 'zh-Hant'),
  email: (a, b) => normEmail(a.email).localeCompare(normEmail(b.email), 'zh-Hant'),
  category: (a, b) => categoryRank(a) - categoryRank(b)
    || asText(a.name).localeCompare(asText(b.name), 'zh-Hant')
};
// 標題的排序三角形
function triHtml(listKey, key) {
  const s = getListSort(listKey);
  if (s.key === key) return `<span class="sort-tri active">${s.dir === 'asc' ? '▲' : '▼'}</span>`;
  return `<span class="sort-tri">▾</span>`;
}

function sortTableRows(rows, listKey) {
  const s = getListSort(listKey);
  const out = rows.slice().sort((Object.hasOwn(SORTERS, s.key) && SORTERS[s.key]) || SORTERS.when);
  if (s.dir === 'desc') out.reverse();
  if (listKey === 'active') out.sort((a, b) => Number(isLifetimeSub(a)) - Number(isLifetimeSub(b)));
  return out;
}

window.addEventListener('resize', () => {
  clearTimeout(syncColsTimer);
  syncColsTimer = setTimeout(syncSubscriptionColumnWidths, 120);
});

// 背景作業：依「訂閱停用日」自動更新狀態（停用前一個月內→即將停用、已過期→已停用）
async function autoExpire(subs) {
  const updates = [];
  for (const s of subs) {
    if (s.status === 'lifetime') {
      updates.push([s.id, { status: 'active', active: true, cycle: 'lifetime', nextCharge: '', endsOn: '', expiryDate: '' }]);
      continue;
    }
    if (!s.expiryDate) continue;
    const d = daysUntil(s.expiryDate);
    const st = subStatus(s);
    if (isLifetimeSub(s)) continue;
    if (d < 0) {
      if (st !== 'ended') updates.push([s.id, { status: 'ended', active: false, endsOn: s.expiryDate }]);
    } else if (d <= 30) {
      if (st === 'active') updates.push([s.id, { status: 'ending', active: true, endsOn: s.expiryDate }]);
    }
  }
  if (!updates.length) return false;
  await Promise.all(updates.map(([id, body]) => api('/subscriptions/' + id, { method: 'PUT', body })));
  return true;
}

/** @typedef {{id:string, operation:number, button:any, host:any, workspace:any, seq:number, nav:number, hash:string,
 * generation:number, modal:any, modalUnchanged:()=>boolean, done:boolean, replacing:boolean,
 * attempting:any, cleanups:Array<()=>void>}} FlagFocusJob */
let subscriptionsReadGeneration = 0;
let flagOperation = 0;
/** @type {any} */ let flagFocusJob = null;
let subscriptionsPresentationOwner = 0;
let flagConfirmationRevision = 0;
/** @type {any} */ let subscriptionsPresented = null;
/** @type {any} */ let subscriptionsReading = null;
const flagConfirmations = new Map();
const flagWriteTails = new Map();
/** @type {any} */ let deleteFocusJob = null;
const deleteOperations = new Set();

// 成功事實與呈現權分開，避免晚回應搶回頁面，也避免較早 GET 清掉後到的成功。
let formSuccessRevision = 0;
let formConfirmedRevision = 0;
/** @type {any} */ let formConfirmationObserver = null;
/** @type {any} */ let formReloadFocus = null;

function formConfirmationPending() { return formSuccessRevision > formConfirmedRevision; }
function stopFormConfirmationObserver() {
  if (!formConfirmationObserver) return;
  formConfirmationObserver.observer.disconnect();
  window.removeEventListener('hashchange', formConfirmationObserver.update);
  formConfirmationObserver = null;
}

function refreshFormConfirmation() {
  const p = subscriptionsPresented;
  if (!formConfirmationPending() || !subscriptionsPresentationCurrent(p)) {
    stopFormConfirmationObserver(); return;
  }
  const reading = subscriptionsReading && subscriptionsReading.generation === subscriptionsReadGeneration
    && flagPresentationCurrent(subscriptionsReading);
  const panels = p.page.querySelectorAll('[data-form-reload]');
  const panel = panels.length === 1 && panels[0].parentElement === p.page ? panels[0] : null;
  const button = panel?.querySelector('button');
  if (button) button.disabled = !!reading;
  if (byId('modal-root')?.children.length) {
    if (formConfirmationObserver?.page !== p.page) {
      stopFormConfirmationObserver();
      const update = () => refreshFormConfirmation();
      const observer = new MutationObserver(update);
      formConfirmationObserver = { page: p.page, update, observer };
      observer.observe(document, { childList: true, subtree: true });
      window.addEventListener('hashchange', update);
    }
    return;
  }
  stopFormConfirmationObserver();
  if (reading || panels.length) return;
  const hint = document.createElement('div');
  hint.className = 'subscriptions-attention';
  hint.setAttribute('data-form-reload', '');
  hint.setAttribute('role', 'status');
  hint.innerHTML = '<div><p>資料已儲存，請重新載入確認更新</p><button class="btn">重新載入</button></div>';
  const reload = hint.querySelector('button');
  if (!reload) return;
  reload.onclick = () => {
    if (!subscriptionsPresentationCurrent(p) || !formConfirmationPending() || reload.disabled
      || byId('modal-root')?.children.length || hint.parentElement !== p.page
      || p.page.querySelectorAll('[data-form-reload]').length !== 1 || !flagFocusUsable(reload)) return;
    return renderSubscriptionsPage({ showLoading: false, formReload: reload });
  };
  p.page.querySelector('.subscriptions-page-head').after(hint);
}

function registerSubscriptionsPresentation(chain, subs, creditCards) {
  subscriptionsPresented = { host: chain.host, page: view().querySelector('.subscriptions-page'),
    seq: chain.seq, nav: chain.nav, hash: chain.hash, subs, creditCards,
    validSet: new Set(creditCards), curMk: monthKey() };
}

function rejectOutdatedFormRead(chain) {
  if (!subscriptionsPresentationCurrent(subscriptionsPresented)) {
    view().innerHTML = `<div class="subscriptions-page">${subscriptionsPageHeadHtml({ showPrint: false, showAdd: false })}</div>`;
    registerSubscriptionsPresentation(chain, [], []);
  }
}

function finishFormReloadFocus(job) {
  if (!job || job.done) return;
  job.done = true;
  job.cleanups.forEach(remove => remove());
  if (formReloadFocus === job) formReloadFocus = null;
}

function formReloadFocusCurrent(job) {
  return job && !job.done && formReloadFocus === job && flagPresentationCurrent(job.chain)
    && job.chain.generation === subscriptionsReadGeneration && job.page.isConnected
    && job.page.parentElement === job.chain.host && job.modal === byId('modal-root')
    && job.modalUnchanged() && !job.modal.children.length && !document.hidden;
}

function startFormReloadFocus(button, chain) {
  const page = button?.closest('.subscriptions-page'), modal = byId('modal-root');
  if (!button || document.activeElement !== button || !flagFocusUsable(button)
    || page?.parentElement !== chain.host || !modal || modal.children.length || document.hidden) return null;
  const job = { button, page, chain, modal, modalUnchanged: watchModalRoot(), done: false,
    replacing: false, attempting: null, cleanups: /** @type {Array<()=>void>} */ ([]) };
  formReloadFocus = job;
  const cancel = () => finishFormReloadFocus(job);
  const listen = (target, event, handler) => {
    target.addEventListener(event, handler, true);
    job.cleanups.push(() => target.removeEventListener(event, handler, true));
  };
  for (const event of ['pointerdown', 'keydown', 'touchstart', 'wheel']) listen(document, event, cancel);
  listen(document, 'focusin', event => { if (event.target !== button && event.target !== job.attempting) cancel(); });
  listen(button, 'blur', () => { if (!job.replacing) cancel(); });
  listen(window, 'hashchange', cancel);
  listen(window, 'blur', event => { if (event.target === window) cancel(); });
  listen(document, 'visibilitychange', () => { if (document.hidden) cancel(); });
  return job;
}

function beginFormReloadCommit(job) {
  if (!formReloadFocusCurrent(job) || (document.activeElement !== job.button && document.activeElement !== document.body)) {
    finishFormReloadFocus(job); return;
  }
  job.replacing = true;
}

function restoreFormReloadFocus(job) {
  if (!job || job.done) return;
  job.page = view().querySelector('.subscriptions-page');
  job.replacing = false;
  if (!formReloadFocusCurrent(job) || document.activeElement !== document.body) return finishFormReloadFocus(job);
  const headings = job.page.querySelectorAll('.subscriptions-page-head h1');
  const target = headings.length === 1 ? headings[0] : null;
  if (!flagFocusUsable(target) || target.textContent !== '訂閱追蹤') return finishFormReloadFocus(job);
  const added = !target.hasAttribute('tabindex');
  if (added) target.setAttribute('tabindex', '-1');
  const restore = () => { if (added && target.getAttribute('tabindex') === '-1') target.removeAttribute('tabindex'); };
  job.attempting = target;
  try { target.focus({ preventScroll: true }); } catch { /* 聚焦失敗不另搶其他位置。 */ }
  job.attempting = null;
  if (document.activeElement !== target || !formReloadFocusCurrent(job) || !flagFocusUsable(target)) restore();
  else if (added) {
    const observer = new MutationObserver(() => { if (!target.isConnected) release(); });
    const release = () => { target.removeEventListener('blur', release); observer.disconnect(); restore(); };
    target.addEventListener('blur', release, { once: true });
    observer.observe(document, { childList: true, subtree: true });
  }
  finishFormReloadFocus(job);
}

function takeSubscriptionsPresentation() {
  const owner = ++subscriptionsPresentationOwner;
  finishFormReloadFocus(formReloadFocus);
  finishFlagFocus(flagFocusJob);
  finishDeleteFocus(deleteFocusJob);
  // 已確認但仍等讀取的刪除，也要在下一個操作失敗前交給目前模型。
  for (const operation of deleteOperations) if (operation.confirmed) syncPresentedDelete(operation.id);
  return owner;
}

function excludeConfirmedDeletes(rows, excluded) {
  for (const id of excluded) {
    if (rows.filter(row => row.id === id).length > 1) throw new Error('訂閱身分重複，請重新載入確認刪除結果。');
  }
  return rows.filter(row => !excluded.has(row.id));
}

function markDeleteReload(p) {
  if (!subscriptionsPresentationCurrent(p) || p.page.querySelector('[data-delete-reload]')) return;
  const panel = document.createElement('div');
  panel.className = 'subscriptions-attention danger';
  panel.setAttribute('data-delete-reload', '');
  panel.setAttribute('role', 'alert');
  panel.innerHTML = '<div><strong>請重新載入確認</strong><p>刪除已完成，但這個畫面未能完整更新。請重新載入，避免重複操作。</p><button class="btn">重新載入</button></div>';
  const reloadButton = panel.querySelector('button');
  if (reloadButton) reloadButton.onclick = () => renderSubscriptions();
  p.page.querySelector('.subscriptions-page-head').after(panel);
}

function syncPresentedDelete(id) {
  const p = subscriptionsPresented;
  if (!subscriptionsPresentationCurrent(p)) return;
  const items = p.subs.filter(s => s.id === id);
  const matches = [...p.page.querySelectorAll('.subs-table tbody tr[data-id]')].filter(row => row.dataset.id === id);
  if (!items.length && !matches.length) return;
  if (items.length !== 1 || matches.length !== 1) return markDeleteReload(p);
  try {
    // 保留陣列讓列事件、列印與計算明細閉包消化同一份刪除結果。
    p.subs.splice(p.subs.indexOf(items[0]), 1);
    const body = matches[0].parentElement;
    const listKey = body.closest('[data-list-key]').dataset.listKey;
    matches[0].remove();
    if (!p.subs.length) {
      destroyCharts();
      const empty = document.createElement('div');
      empty.innerHTML = subscriptionsEmptyHtml('');
      p.page.querySelector('#printSubs')?.remove();
      p.page.querySelectorAll('.subscriptions-attention:not([data-delete-reload]):not([data-form-reload]),.subscriptions-summary,.subscriptions-section:not(.legacy-record-section)').forEach(node => node.remove());   // 頁底的舊記帳清單不屬於訂閱本身，刪到全空也要留著（Codex #790 r2#2）
      p.page.querySelector('#historySection').before(empty.querySelector('.subscriptions-empty-state'));
      p.page.querySelector('#emptyAddSub').onclick = () => openSubForm(null, p.creditCards);
      return;
    }
    if (!body.children.length) {
      const emptyText = listKey === 'active' ? '尚無使用中的訂閱' : listKey === 'ending' ? '尚無即將停用的服務' : '尚無已停用的服務';
      body.innerHTML = `<tr><td colspan="9" class="empty">${emptyText}</td></tr>`;
    }
    const totals = subscriptionTotals(p.subs, p.curMk);
    const summary = p.page.querySelectorAll('.subscriptions-summary-item');
    const amounts = [fmtFee(totals.thisMonth), fmtFee(totals.nextMonth), fmtFee(totals.thisMonth * 12), `${totals.endingCount} 項`];
    summary.forEach((item, i) => { item.querySelector('strong').textContent = amounts[i]; });
    const delta = summary[1].querySelector('small');
    delta.className = totals.delta < 0 ? 'pos' : totals.delta > 0 ? 'neg' : '';
    delta.textContent = subscriptionDeltaText(totals.delta);
    summary[3].querySelector('small').textContent = totals.endingCount ? '已排入停用流程' : '目前沒有待停用服務';
    p.page.querySelector('.subscriptions-attention:not([data-delete-reload]):not([data-form-reload])')?.remove();
    p.page.querySelector('.subscriptions-summary').insertAdjacentHTML('beforebegin', staleSubscriptionsHtml(p.subs, p.validSet));
    p.page.querySelector('.timeline-card').outerHTML = chargeTimelineHtml(p.subs);
    destroyCharts();
    // drawBreakdown 會在零類別時換掉 canvas；後續移列仍須有可重畫的座位。
    if (!p.page.querySelector('#catChart')) p.page.querySelector('.cat-chart-box').innerHTML = '<canvas id="catChart"></canvas>';
    drawBreakdown(totals.activeThis, p.curMk);
    syncSubscriptionColumnWidths();
  } catch { markDeleteReload(p); }
}

function confirmSubscriptionDelete(operation) {
  operation.confirmed = true;
  if (flagPresentationCurrent(subscriptionsReading)) subscriptionsReading.deleted.add(operation.id);
  if (!flagPresentationCurrent(operation)) syncPresentedDelete(operation.id);
}

function flagPresentationCurrent(owner) {
  return owner && owner.owner === subscriptionsPresentationOwner && owner.host === view()
    && owner.host.isConnected && owner.seq === currentRouteSeq() && owner.nav === currentNavSeq()
    && owner.hash === location.hash && (!owner.formOwns || owner.formOwns());
}

function subscriptionsPresentationCurrent(presentation) {
  return presentation && presentation === subscriptionsPresented && presentation.host === view()
    && presentation.host.isConnected && presentation.page.isConnected
    && presentation.page.parentElement === presentation.host && presentation.seq === currentRouteSeq()
    && presentation.nav === currentNavSeq() && presentation.hash === location.hash;
}

function syncPresentedFlag(id, value) {
  const p = subscriptionsPresented;
  if (!subscriptionsPresentationCurrent(p)) return;
  const items = p.subs.filter(s => s.id === id);
  const rows = [...p.page.querySelectorAll('.subs-table tbody tr[data-id]')].filter(row => row.dataset.id === id);
  if (items.length !== 1 || rows.length !== 1) return;
  const buttons = [...rows[0].querySelectorAll('[data-flag]')].filter(b => b.dataset.flag === id);
  if (buttons.length !== 1) return;
  // 列事件閉包仍讀這個物件；只改 DOM 會使下一次取反使用舊值。
  items[0].considerCancel = value;
  rows[0].querySelector('.cancel-dot')?.classList.toggle('on', value);
  buttons[0].classList.toggle('flag-on', value);
  buttons[0].title = value ? '已標記考慮停用' : '標記考慮停用';
  buttons[0].innerHTML = icon(value ? 'box-x' : 'box', 15);
}

function confirmSubscriptionFlag(operation, saved) {
  if (saved?.id !== operation.id || typeof saved.considerCancel !== 'boolean'
    || saved.considerCancel !== operation.target) return false;
  flagConfirmations.set(operation.id, { revision: ++flagConfirmationRevision, value: saved.considerCancel });
  syncPresentedFlag(operation.id, saved.considerCancel);
  // 只有仍能提交的在途讀取需要覆蓋其較早快照；後續 GET 本身已在確認之後。
  if (!flagPresentationCurrent(subscriptionsReading)) flagConfirmations.clear();
  return true;
}

function mergeConfirmedFlags(rows, confirmedAtStart) {
  const counts = new Map();
  rows.forEach(row => counts.set(row.id, (counts.get(row.id) || 0) + 1));
  for (const row of rows) {
    const confirmed = flagConfirmations.get(row.id);
    if (counts.get(row.id) === 1 && confirmed && confirmed.revision > confirmedAtStart) row.considerCancel = confirmed.value;
  }
}

function sendSubscriptionFlag(operation) {
  const previous = flagWriteTails.get(operation.id) || Promise.resolve();
  const sent = previous.catch(() => {}).then(() => api('/subscriptions/' + operation.id,
    { method: 'PUT', body: { considerCancel: operation.target } }));
  flagWriteTails.set(operation.id, sent);
  return sent;
}

function finishFlagFocus(job) {
  if (!job || job.done) return;
  job.done = true;
  job.cleanups.forEach(remove => remove());
  if (flagFocusJob === job) flagFocusJob = null;
}

function flagFocusCurrent(job) {
  return job && !job.done && flagFocusJob === job && job.operation === flagOperation
    && job.host === view() && job.host.isConnected && job.workspace.isConnected
    && job.workspace.parentElement === job.host && job.seq === currentRouteSeq()
    && job.nav === currentNavSeq() && job.hash === location.hash
    && job.generation === subscriptionsReadGeneration
    && job.modal === byId('modal-root') && job.modalUnchanged()
    && !job.modal.querySelector('.modal') && !document.hidden;
}

function startFlagFocus(id, button, operation) {
  finishFlagFocus(flagFocusJob);
  const host = view(), workspace = button?.closest('.subscriptions-page');
  if (document.activeElement !== button || !button?.isConnected || workspace?.parentElement !== host) return null;
  /** @type {FlagFocusJob} */
  const job = { id, operation, button, host, workspace, seq: currentRouteSeq(), nav: currentNavSeq(),
    hash: location.hash, generation: subscriptionsReadGeneration, modal: byId('modal-root'),
    modalUnchanged: watchModalRoot(), done: false, replacing: false, attempting: null, cleanups: [] };
  flagFocusJob = job;
  const cancel = () => finishFlagFocus(job);
  const listen = (target, event, handler) => {
    target.addEventListener(event, handler, true);
    job.cleanups.push(() => target.removeEventListener(event, handler, true));
  };
  for (const event of ['pointerdown', 'keydown', 'touchstart', 'wheel']) listen(document, event, cancel);
  listen(document, 'focusin', event => { if (event.target !== button && event.target !== job.attempting) cancel(); });
  listen(button, 'blur', () => { if (!job.replacing) cancel(); });
  listen(window, 'hashchange', cancel);
  // 元素 blur 也會經過 window 的捕獲階段；只有真正視窗失焦才撤銷。
  listen(window, 'blur', event => { if (event.target === window) cancel(); });
  listen(document, 'visibilitychange', () => { if (document.hidden) cancel(); });
  return job;
}

function flagFocusUsable(node) {
  if (!node?.isConnected || node.matches(':disabled') || node.closest('[inert],[hidden]')) return false;
  for (let p = node; p; p = p.parentElement) {
    const style = getComputedStyle(p);
    if (style.display === 'none' || style.visibility === 'hidden' || style.visibility === 'collapse') return false;
  }
  return node.getClientRects().length > 0;
}

function focusFlagCandidate(job, target) {
  if (!flagFocusCurrent(job) || !flagFocusUsable(target)) return false;
  const added = !target.hasAttribute('tabindex') && target.matches('h2');
  if (added) target.setAttribute('tabindex', '-1');
  const restore = () => { if (added && target.getAttribute('tabindex') === '-1') target.removeAttribute('tabindex'); };
  job.attempting = target;
  try { target.focus({ preventScroll: true }); } catch { /* focus can fail on a disconnected candidate */ }
  job.attempting = null;
  if (document.activeElement !== target || !flagFocusCurrent(job) || !flagFocusUsable(target)) {
    restore(); return false;
  }
  if (added) {
    // 撤銷工作不提早拆掉仍持焦標題的屬性；離焦或移除才還原自己的值。
    const observer = new MutationObserver(() => { if (!target.isConnected) release(); });
    const release = () => { target.removeEventListener('blur', release); observer.disconnect(); restore(); };
    target.addEventListener('blur', release, { once: true });
    observer.observe(document, { childList: true, subtree: true });
  }
  return true;
}

function restoreFlagFocus(job) {
  if (!flagFocusCurrent(job)) return finishFlagFocus(job);
  const matches = [...job.workspace.querySelectorAll('.subs-table tbody tr[data-id]')].filter(row => row.dataset.id === job.id);
  // 重複身分不能猜第一列；使用者文字也不拼進 selector。
  if (matches.length > 1) return finishFlagFocus(job);
  const candidates = [];
  if (matches.length === 1) {
    for (const action of ['flag', 'edit']) {
      const buttons = [...matches[0].querySelectorAll(`[data-${action}]`)].filter(b => b.dataset[action] === job.id);
      if (buttons.length === 1) candidates.push(buttons[0]);
    }
  }
  const headings = job.workspace.querySelectorAll('.subscriptions-workspace .subscriptions-section-head h2');
  if (headings.length === 1) candidates.push(headings[0]);
  for (const target of candidates) {
    if (!flagFocusCurrent(job) || (document.activeElement !== document.body && document.activeElement !== job.button)) break;
    if (focusFlagCandidate(job, target)) break;
  }
  finishFlagFocus(job);
}

function finishDeleteFocus(job) {
  if (!job || job.done) return;
  job.done = true;
  job.cleanups.forEach(remove => remove());
  if (deleteFocusJob === job) deleteFocusJob = null;
}

function deleteFocusCurrent(job) {
  return job && !job.done && deleteFocusJob === job && flagPresentationCurrent(job.operation)
    && job.workspace.isConnected && job.workspace.parentElement === job.operation.host
    && job.generation === subscriptionsReadGeneration && job.modal === byId('modal-root')
    && job.modalUnchanged() && !job.modal.querySelector('.modal') && !document.hidden;
}

function startDeleteFocus(button, operation, before) {
  if (!before.eligible || before.generation !== subscriptionsReadGeneration || !before.modalUnchanged()
    || before.page !== button?.closest('.subscriptions-page') || document.activeElement !== button
    || !flagFocusUsable(button) || !flagPresentationCurrent(operation) || document.hidden
    || before.modal !== byId('modal-root') || before.modal.querySelector('.modal')) return null;
  const job = { button, operation, workspace: before.page, generation: subscriptionsReadGeneration,
    modal: before.modal, modalUnchanged: before.modalUnchanged, done: false, replacing: false,
    attempting: null, cleanups: /** @type {Array<()=>void>} */ ([])};
  deleteFocusJob = job;
  const cancel = () => finishDeleteFocus(job);
  const listen = (target, event, handler) => {
    target.addEventListener(event, handler, true);
    job.cleanups.push(() => target.removeEventListener(event, handler, true));
  };
  for (const event of ['pointerdown', 'keydown', 'touchstart', 'wheel']) listen(document, event, cancel);
  listen(document, 'focusin', event => { if (event.target !== button && event.target !== job.attempting) cancel(); });
  listen(button, 'blur', () => { if (!job.replacing) cancel(); });
  listen(window, 'hashchange', cancel);
  listen(window, 'blur', event => { if (event.target === window) cancel(); });
  listen(document, 'visibilitychange', () => { if (document.hidden) cancel(); });
  return job;
}

function beginDeleteCommit(job) {
  if (job && (!deleteFocusCurrent(job) || document.activeElement !== job.button)) finishDeleteFocus(job);
  if (job && !job.done) job.replacing = true;
}

function restoreDeleteFocus(job, empty) {
  if (!job || job.done) return;
  job.workspace = view().querySelector('.subscriptions-page');
  job.replacing = false;
  if (!deleteFocusCurrent(job) || (document.activeElement !== document.body && document.activeElement !== job.button)) return finishDeleteFocus(job);
  const headings = job.workspace.querySelectorAll(empty ? '.subscriptions-page-head h1' : '.subscriptions-workspace .subscriptions-section-head h2');
  const target = headings.length === 1 ? headings[0] : null;
  if (!flagFocusUsable(target) || target.textContent !== (empty ? '訂閱追蹤' : '訂閱與近期扣款')) return finishDeleteFocus(job);
  const added = !target.hasAttribute('tabindex');
  if (added) target.setAttribute('tabindex', '-1');
  const restore = () => { if (added && target.getAttribute('tabindex') === '-1') target.removeAttribute('tabindex'); };
  job.attempting = target;
  try { target.focus({ preventScroll: true }); } catch { /* Detached or disabled candidates can reject focus. */ }
  job.attempting = null;
  if (document.activeElement !== target || !deleteFocusCurrent(job) || !flagFocusUsable(target)) restore();
  else if (added) {
    const observer = new MutationObserver(() => { if (!target.isConnected) release(); });
    const release = () => { target.removeEventListener('blur', release); observer.disconnect(); restore(); };
    target.addEventListener('blur', release, { once: true });
    observer.observe(document, { childList: true, subtree: true });
  }
  finishDeleteFocus(job);
}

function subscriptionTotals(subs, curMk) {
  const nextMk = addMonths(curMk, 1);
  const thisMonth = amortizedForMonth(subs, curMk), nextMonth = amortizedForMonth(subs, nextMk);
  return { nextMk, thisMonth, nextMonth, delta: nextMonth - thisMonth,
    activeThis: subs.filter(s => activeInMonth(s, curMk)), endingCount: subs.filter(s => subStatus(s) === 'ending').length };
}

function subscriptionDeltaText(delta) {
  return `較本月 ${delta === 0 ? '持平' : (delta > 0 ? '+' : '−') + fmtFee(Math.abs(delta))}`;
}

function staleSubscriptionsHtml(subs, validSet) {
  const staleSubs = subs.filter(s => cardOf(s) && !validSet.has(cardOf(s)));
  return staleSubs.length ? `<div class="subscriptions-attention danger">
      <span class="subscriptions-attention-mark">卡片</span>
      <div><strong>續費卡已失效</strong><p>有 <b>${staleSubs.length}</b> 筆訂閱的續費卡已不在「卡片追蹤」中（${esc([...new Set(staleSubs.map(s => cardLabel(cardOf(s))))].join('、'))}），可能該卡已換發或停用。請編輯這些訂閱、改用有效的卡片。</p></div>
    </div>` : '';
}

/** @param {{ showLoading?: boolean, beforeDraw?: () => void }} [options] beforeDraw＝背景更新完的那一次才給：資料到了、還沒換掉舊畫面時呼叫一次 */
export async function renderSubscriptions({ showLoading = true, beforeDraw } = {}) {
  return renderSubscriptionsPage({ showLoading, beforeDraw });
}

/**
 * @param {{showLoading?:boolean,formReload?:HTMLButtonElement|null,beforeDraw?:()=>void}} options
 * @param {FlagFocusJob|null} [focusJob]
 * @param {{generation:number,owner:number,host:any,seq:number,nav:number,hash:string,deleted?:Set<string>,formOwns?:()=>boolean,formFocus?:ReturnType<typeof startFormReloadFocus>}|null} [chain]
 * @param {any} [operation]
 * @param {any} [deleteJob]
 */
async function renderSubscriptionsPage({ showLoading = true, formReload = null, beforeDraw } = {}, focusJob = null, chain = null, operation = null, deleteJob = null) {
  if (!chain) {
    if (operation && !flagPresentationCurrent(operation)) return;
    if (flagFocusJob !== focusJob) finishFlagFocus(flagFocusJob);
    if (deleteFocusJob !== deleteJob) finishDeleteFocus(deleteFocusJob);
    chain = { generation: ++subscriptionsReadGeneration, owner: operation ? operation.owner : takeSubscriptionsPresentation(),
      host: view(), seq: currentRouteSeq(), nav: currentNavSeq(), hash: location.hash, formOwns: operation?.formOwns };
    chain.formFocus = startFormReloadFocus(formReload, chain);
    if (focusJob && !focusJob.done) focusJob.generation = chain.generation;
    if (deleteJob && !deleteJob.done) deleteJob.generation = chain.generation;
    subscriptionsReading = chain;
    if (chain.formFocus) chain.formFocus.replacing = true;
    refreshFormConfirmation();
    if (chain.formFocus) chain.formFocus.replacing = false;
    try { return await renderSubscriptionsPage({ showLoading, beforeDraw }, focusJob, chain, null, deleteJob); }
    finally {
      finishFormReloadFocus(chain.formFocus);
      if (subscriptionsReading === chain) { subscriptionsReading = null; flagConfirmations.clear(); refreshFormConfirmation(); }
    }
  }
  const activeChain = chain;
  const current = () => activeChain.generation === subscriptionsReadGeneration && flagPresentationCurrent(activeChain);
  const excluded = new Set();
  chain.deleted = excluded;
  const confirmedAtStart = flagConfirmationRevision;
  const formCovered = formSuccessRevision;
  const staleFormRead = () => formSuccessRevision > formCovered;
  flagConfirmations.clear();
  const seq = currentRouteSeq();
  const notice = subscriptionNotice;
  subscriptionNotice = '';
  if (showLoading) { destroyCharts(); view().innerHTML = subscriptionsLoadingHtml(); }

  let raw;
  let cards;
  try {
    [raw, cards] = await Promise.all([api('/subscriptions'), api('/cards')]);
    if (seq !== currentRouteSeq()) return;   // fetch 期間切走了頁（Codex r10#6）
    if (!current()) return;
    if (staleFormRead()) { rejectOutdatedFormRead(activeChain); return; }
    raw = excludeConfirmedDeletes(raw, excluded);
    const expired = await autoExpire(raw);
    if (seq !== currentRouteSeq()) return;   // autoExpire 的 PUT 往返期間切走了頁——含下面的遞迴分支都別再動
    if (!current()) return;
    if (staleFormRead()) { rejectOutdatedFormRead(activeChain); return; }
    raw = excludeConfirmedDeletes(raw, excluded);
    if (expired) {
      subscriptionNotice = notice;
      return renderSubscriptionsPage({ showLoading: false, beforeDraw }, focusJob, chain, null, deleteJob);   // 沿用目前畫面／首次載入卡，不讓內部校正造成頁面高度跳動
    }
  } catch (e) {
    if (seq !== currentRouteSeq()) return;
    if (!current()) return;
    finishFlagFocus(focusJob);
    finishDeleteFocus(deleteJob);
    if (formConfirmationPending() && subscriptionsPresentationCurrent(subscriptionsPresented)) return;
    destroyCharts();
    view().innerHTML = subscriptionsLoadErrorHtml(e?.message);
    const retry = byId('retrySubscriptions');
    if (retry) retry.onclick = () => renderSubscriptions();
    return;
  }

  if (staleFormRead()) { rejectOutdatedFormRead(activeChain); return; }
  beforeDraw?.();
  const late = holdLate(view(), '#historySection', '#legacyRecordSection');
  beginFormReloadCommit(activeChain.formFocus);
  destroyCharts();
  mergeConfirmedFlags(raw, confirmedAtStart);
  const creditCards = creditCardNames(cards);
  const validSet = new Set(creditCards);
  freezeCompletedMonths(raw).catch(() => {});   // 月份結束後自動凍結到歷史紀錄
  if (!raw.length) {
    finishFlagFocus(focusJob);
    beginDeleteCommit(deleteJob);
    view().innerHTML = subscriptionsEmptyHtml(notice);
    byId('addSub').onclick = () => openSubForm(null, creditCards);
    byId('emptyAddSub').onclick = () => openSubForm(null, creditCards);
    late();
    renderHistorySection(byId('historySection'));
    renderLegacyRecordSection(byId('legacyRecordSection'));
    registerSubscriptionsPresentation(activeChain, [], creditCards);
    formConfirmedRevision = Math.max(formConfirmedRevision, formCovered);
    restoreFormReloadFocus(activeChain.formFocus);
    restoreDeleteFocus(deleteJob, true);
    return;
  }
  const subs = raw.slice();
  const mainSubs = sortTableRows(subs.filter(s => subStatus(s) === 'active'), 'active');
  const endingSubs = sortTableRows(subs.filter(s => subStatus(s) === 'ending'), 'ending');
  const endedSubs = sortTableRows(subs.filter(s => subStatus(s) === 'ended'), 'ended');
  const curMk = monthKey();
  const { nextMk, thisMonth, nextMonth, delta, activeThis, endingCount } = subscriptionTotals(subs, curMk);

  if (focusJob && (!flagFocusCurrent(focusJob) || document.activeElement !== focusJob.button)) finishFlagFocus(focusJob);
  if (focusJob && !focusJob.done) focusJob.replacing = true;
  beginDeleteCommit(deleteJob);
  view().innerHTML = `
    <div class="subscriptions-page">
    ${subscriptionsPageHeadHtml()}
    ${subscriptionNoticeHtml(notice)}

    ${staleSubscriptionsHtml(subs, validSet)}

    <div class="subscriptions-summary">
      <div class="subscriptions-summary-item"><span>本月費用</span><strong>${fmtFee(thisMonth)}</strong><small>${curMk}</small><button class="cost-method-btn" data-cost-detail="${curMk}">查看計算方式</button></div>
      <div class="subscriptions-summary-item"><span>下月費用</span><strong>${fmtFee(nextMonth)}</strong><small class="${delta < 0 ? 'pos' : delta > 0 ? 'neg' : ''}">${subscriptionDeltaText(delta)}</small><button class="cost-method-btn" data-cost-detail="${nextMk}">查看 ${nextMk}</button></div>
      <div class="subscriptions-summary-item"><span>年化固定支出</span><strong>${fmtFee(thisMonth * 12)}</strong><small>以本月費用換算</small></div>
      <div class="subscriptions-summary-item"><span>即將停用</span><strong>${endingCount} 項</strong><small>${endingCount ? '已排入停用流程' : '目前沒有待停用服務'}</small></div>
    </div>

    <section class="subscriptions-section subscriptions-workspace">
      <div class="subscriptions-section-head"><div><span>使用中</span><h2>訂閱與近期扣款</h2></div><p>排序與停用標記都在這裡處理</p></div>
    <div class="active-subscription-group">
      ${subscriptionsTableHtml(mainSubs, validSet, { listKey: 'active', whenHeader: '續費日', emptyText: '尚無使用中的訂閱' })}
      ${chargeTimelineHtml(subs)}
    </div>
    </section>

    <section class="subscriptions-section subscriptions-lifecycle">
      <div class="subscriptions-section-head"><div><span>異動管理</span><h2>停用中的服務</h2></div><p>分開查看即將停用與已停止扣款的項目</p></div>
    ${subscriptionsTableHtml(endingSubs, validSet, { listKey: 'ending', serviceHeader: '即將停用', whenHeader: '停用日', emptyText: '尚無即將停用的服務', extraClass: 'ending-list' })}
    ${subscriptionsTableHtml(endedSubs, validSet, { listKey: 'ended', serviceHeader: '已停用', whenHeader: '停用日', emptyText: '尚無已停用的服務', extraClass: 'ended-list' })}
    </section>

    <section class="subscriptions-section subscriptions-analysis">
    <div class="subscriptions-section-head"><div><span>支出結構</span><h2>訂閱分析</h2></div><p>同時比較類別占比、金額與扣款卡片</p></div>
    <div class="two-col">
      <div class="chart-card"><h3>依類別佔比（本月）</h3>
        <div class="cat-donut-layout">
          <div class="chart-box cat-chart-box"><canvas id="catChart"></canvas></div>
          <div class="cat-legend">
            ${CATEGORIES.map(cat => `<div><span style="background:${CAT_COLOR[cat]}"></span><b>${cat}</b></div>`).join('')}
          </div>
        </div>
      </div>
      <div class="chart-card"><h3>依類別金額（本月）</h3><div class="chart-box cat-bar-chart-box"><canvas id="catBarChart"></canvas></div></div>
    </div>
    <div class="chart-card card-total-card"><h3>本月各信用卡訂閱總額</h3><div id="cardTotalsTable"></div></div>
    </section>

    <div id="historySection"></div>
    <div id="legacyRecordSection"></div>
    </div>
  `;

  byId('addSub').onclick = () => openSubForm(null, creditCards);
  if (focusJob && !focusJob.done) { focusJob.workspace = view().querySelector('.subscriptions-page'); focusJob.replacing = false; }
  byId('printSubs').onclick = () => printSubscriptionReport(subs, curMk, nextMk);
  view().querySelectorAll('[data-cost-detail]').forEach(b => b.onclick = () => openCostDetailModal(subs, b.dataset.costDetail));
  view().querySelectorAll('th.sortable').forEach(th => th.onclick = () => {
    const k = th.dataset.sort;
    const listKey = th.closest('.tbl-wrap')?.dataset.listKey || 'active';
    const s = getListSort(listKey);
    if (!k) return;
    if (s.key === k) setListSort(listKey, k, s.dir === 'asc' ? 'desc' : 'asc');
    else setListSort(listKey, k, 'asc');
    renderSubscriptions({ showLoading: false });
  });
  view().querySelectorAll('[data-edit]').forEach(b => b.onclick = () => openSubForm(subs.find(s => s.id === b.dataset.edit), creditCards));
  view().querySelectorAll('[data-del]').forEach(b => b.onclick = () => {
    const s = subs.find(x => x.id === b.dataset.del);
    deleteSubscription(s, b);
  });
  view().querySelectorAll('[data-flag]').forEach(b => b.onclick = () => toggleCancel(subs.find(s => s.id === b.dataset.flag), b));
  wireDragAndDrop(subs, { active: mainSubs, ending: endingSubs, ended: endedSubs });
  syncSubscriptionColumnWidths();

  drawBreakdown(activeThis, curMk);
  late();
  renderHistorySection(byId('historySection'));
  renderLegacyRecordSection(byId('legacyRecordSection'));
  registerSubscriptionsPresentation(activeChain, subs, creditCards);
  formConfirmedRevision = Math.max(formConfirmedRevision, formCovered);
  restoreFormReloadFocus(activeChain.formFocus);
  restoreFlagFocus(focusJob);
  restoreDeleteFocus(deleteJob, false);
}

async function deleteSubscription(s, button) {
  if (!s) return;
  const host = view(), seq = currentRouteSeq(), nav = currentNavSeq(), hash = location.hash;
  const before = { page: button?.closest('.subscriptions-page'), generation: subscriptionsReadGeneration,
    modal: byId('modal-root'), modalUnchanged: watchModalRoot(),
    eligible: document.activeElement === button && flagFocusUsable(button) && !document.hidden };
  if (!window.confirm(`確定要刪除「${asText(s.name)}」嗎？此動作無法復原。`)) return;
  const acceptedHere = host === view() && host.isConnected && seq === currentRouteSeq()
    && nav === currentNavSeq() && hash === location.hash && before.generation === subscriptionsReadGeneration;
  const operation = { id: s.id, owner: acceptedHere ? takeSubscriptionsPresentation() : -1, host, seq, nav, hash, confirmed: false };
  const focusJob = startDeleteFocus(button, operation, before);
  deleteOperations.add(operation);
  try {
    await api('/subscriptions/' + s.id, { method: 'DELETE' });
    confirmSubscriptionDelete(operation);
    if (flagPresentationCurrent(operation)) {
      subscriptionNotice = '訂閱已刪除';
      await renderSubscriptionsPage({ showLoading: false }, null, null, operation, focusJob);
    }
  } catch (e) { toast(e.message, true); }
  finally { deleteOperations.delete(operation); finishDeleteFocus(focusJob); }
}

function syncSubscriptionColumnWidths() {
  requestAnimationFrame(() => {
    const tables = [...view().querySelectorAll('.subs-table')];
    const base = tables[0];
    if (!base) return;
    tables.forEach(table => table.querySelectorAll('col').forEach(col => { col.style.width = ''; }));
    const widths = [...base.querySelectorAll('thead th')].map(th => Math.ceil(th.getBoundingClientRect().width));
    tables.forEach(table => {
      table.querySelectorAll('col').forEach((col, i) => {
        if (widths[i]) col.style.width = `${widths[i]}px`;
      });
    });
  });
}

function subscriptionsTableHtml(rows, validSet, opts = {}) {
  const listKey = opts.listKey || 'active';
  const serviceHeader = opts.serviceHeader || '訂閱服務';
  const whenHeader = opts.whenHeader || '續費日';
  const emptyText = opts.emptyText || '尚無訂閱';
  const extraClass = opts.extraClass ? ` ${opts.extraClass}` : '';
  return `<div class="tbl-wrap${extraClass}" data-list-key="${listKey}">
    <table class="subs-table">
    <colgroup><col><col><col><col><col><col><col><col><col></colgroup>
    <thead><tr>
      <th class="grip-col"></th>
      <th class="sortable" data-sort="category">${serviceHeader} ${triHtml(listKey, 'category')}</th>
      <th class="sortable" data-sort="feeMonth">費用（月）${triHtml(listKey, 'feeMonth')}</th>
      <th class="sortable" data-sort="feeYear">費用（年）${triHtml(listKey, 'feeYear')}</th>
      <th>週期</th>
      <th class="sortable" data-sort="when">${whenHeader} ${triHtml(listKey, 'when')}</th>
      <th class="sortable" data-sort="card">信用卡 ${triHtml(listKey, 'card')}</th>
      <th class="sortable" data-sort="email">信箱 ${triHtml(listKey, 'email')}</th><th></th>
    </tr></thead>
    <tbody>${rows.map(s => subRow(s, validSet)).join('') || `<tr><td colspan="9" class="empty">${emptyText}</td></tr>`}</tbody></table>
  </div>`;
}

// 拖曳排序：放開後依新順序寫回每筆的 order，並切換成手動排序
let draggedId = null;
/** 有一次拖曳還在存。存完、換好畫面以前，三張表都拖不起來：收下的話，要嘛兩次一起寫、順序混在一起，要嘛排著等，輪到它的時候帳本可能已經換過（還原了備份、那一筆改成已停用）。 */
let savingOrder = false;
/** 存成沒有，只看後端當下的回答，不重讀清單來比：重讀又多一段要等的時間，讀回來的也是另一個時間點的帳本。代價是寫完才斷線的也說「儲存失敗」，跟全站別的存檔一樣；再拖一次會把整份順序重寫。
 * @param {any[]} ids 照新順序排好的編號，型別照帳本裡的 @param {string} listKey */
async function applyOrder(ids, listKey) {
  const seq = currentRouteSeq(), nav = currentNavSeq(), picks = sortPicks[listKey];
  /** @type {[any, any][]} */
  const failed = [];
  savingOrder = true;
  try {
    // 編號先編碼再放進網址：含 # 或 ? 的照原樣放，後端只收到前半段，回的「找不到」就不是別處刪掉了
    await Promise.all(ids.map(async (id, order) => { try { await api('/subscriptions/' + encodeURIComponent(asText(id)), { method: 'PUT', body: { order } }); } catch (e) { failed.push([id, e]); } }));
    // 頁面開著時在別處刪掉的那一筆不用存，其他的照換。編號不是文字的（早先還原進來的）後端也說找不到，那一筆卻還在：算沒存成
    const stuck = failed.find(([id, e]) => e.code !== 'not_found' || typeof id !== 'string');
    if (stuck) {
      // 不說的話，拖了沒有換過去也不知道為什麼。已經換了頁的不說：講的不是眼前這一頁。「找不到」那句照抄是假話，只說儲存失敗
      if (nav === currentNavSeq()) toast('儲存失敗' + (stuck[1].code === 'not_found' ? '' : '：' + stuck[1].message), true);
      return;
    }
    // 等的時候點了欄名的，照點的排，不切成手動
    if (picks === sortPicks[listKey]) setListSort(listKey, 'manual', 'asc');
    if (seq !== currentRouteSeq()) return;
    await renderSubscriptions({ showLoading: false }).catch(e => console.error(e));   // 都存好了，畫到一半出錯不是沒存成：不說儲存失敗，錯誤留在瀏覽器的主控台
  } finally { savingOrder = false; }
}
/** @param {string|null} dragId @param {any} targetRow @param {boolean} placeAfter @param {any[]} subs 這一頁現有的訂閱 @param {Record<string, any[]>} lists 每張表畫出來的那幾筆，照畫面上的先後 */
function onDrop(dragId, targetRow, placeAfter, subs, lists) {
  const targetId = targetRow?.dataset.id;
  // 還在存的時候也不收：從別處拖進來的一段字、一個檔，不經過下面的 dragstart，認的會是上一次拖的那一筆
  if (!dragId || dragId === targetId || savingOrder) return;
  const listKey = targetRow.closest('.tbl-wrap')?.dataset.listKey || 'active';
  // 編號從資料拿，不從畫面上印的字拿：印出來都是文字，分不出「別處刪掉了」和「型別不對、後端找不到」。這一頁剛刪掉、原地拿掉的那一筆（syncPresentedDelete）不再送
  const ids = lists[listKey].filter(s => subs.includes(s)).map(s => s.id).filter(id => asText(id)), at = (/** @type {string} */ text) => ids.findIndex(id => asText(id) === text);
  const from = at(dragId);
  if (from < 0) return;
  const [moved] = ids.splice(from, 1), to = at(targetId);
  ids.splice(to < 0 ? ids.length : to + (placeAfter ? 1 : 0), 0, moved);
  applyOrder(ids, listKey);
}
/** @param {any[]} subs @param {Record<string, any[]>} lists */
function wireDragAndDrop(subs, lists) {
  view().querySelectorAll('.subs-table .drag-handle').forEach(h => {
    h.addEventListener('mousedown', () => h.closest('tr').setAttribute('draggable', 'true'));
    h.addEventListener('mouseup', () => h.closest('tr').removeAttribute('draggable'));
  });
  view().querySelectorAll('.subs-table tbody tr').forEach(tr => {
    tr.addEventListener('dragstart', (e) => {
      if (savingOrder) { e.preventDefault(); tr.removeAttribute('draggable'); return; }   // 沒有拖起來就沒有 dragend，按把手時加的記號在這裡拿掉
      draggedId = tr.dataset.id; tr.classList.add('dragging');
    });
    tr.addEventListener('dragend', () => {
      tr.removeAttribute('draggable'); tr.classList.remove('dragging');
      view().querySelectorAll('.drag-before,.drag-after').forEach(x => x.classList.remove('drag-before', 'drag-after'));
    });
    tr.addEventListener('dragover', (e) => {
      e.preventDefault();
      const r = tr.getBoundingClientRect();
      tr.classList.toggle('drag-after', e.clientY > r.top + r.height / 2);
      tr.classList.toggle('drag-before', e.clientY <= r.top + r.height / 2);
    });
    tr.addEventListener('dragleave', () => tr.classList.remove('drag-before', 'drag-after'));
    tr.addEventListener('drop', (e) => {
      e.preventDefault();
      const r = tr.getBoundingClientRect();
      onDrop(draggedId, tr, e.clientY > r.top + r.height / 2, subs, lists);
    });
  });
}

function openCostDetailModal(subs, mk) {
  const rows = costDetailRows(subs, mk);
  const total = rows.reduce((sum, r) => sum + r.amount, 0);
  const tbody = rows.length ? rows.map(r => `<tr>
    <td>${esc(r.service)}</td>
    <td>${esc(r.cycle)}</td>
    <td class="muted">${esc(r.formula)}</td>
    <td class="num">${fmtFee(r.amount)}</td>
  </tr>`).join('') : `<tr><td colspan="4" class="muted" style="text-align:center;padding:26px">這個月份沒有計入訂閱費用</td></tr>`;

  openInfo(`${mk} 計算方式`, `
    <div class="cost-detail-total"><span>合計</span><b>${fmtFee(total)}</b></div>
    <div class="cost-detail-table-wrap"><table class="cost-detail-table">
      <thead><tr><th>服務</th><th>週期</th><th>計算方式</th><th class="num">計入金額</th></tr></thead>
      <tbody>${tbody}</tbody>
    </table></div>`, { size: 'lg' });
}

// ---- 未來 30 天續費時間線：頁面卡片與列印報表共用的佈局演算法 ----
// 同日先合成一個節點；卡片再用實際佔位矩形分層，邊緣位移也納入碰撞判斷。
export function timelinePoints(subs, {
  pos, topLevels, bottomLevels, labelH, groupLabelH = labelH,
  labelSpan = 14, groupLabelSpan = labelSpan, edgeAware = false,
  groupBadgeSpan = 0, bottomStep = labelH + 6, minHeight = 224,
}) {
  const upcoming = subs.filter(s => subStatus(s) === 'active' && !isLifetimeSub(s))
    .map(s => ({ name: s.name, amount: Number(s.amount || 0), days: daysUntil(s.nextCharge), date: s.nextCharge, cat: s.category }))
    .filter(c => isFinite(c.days) && c.days >= 0 && c.days <= 30)
    .sort((a, b) => a.days - b.days || String(a.date).localeCompare(String(b.date)));
  const events = [];
  for (const charge of upcoming) {
    const previous = events.at(-1);
    if (previous?.date === charge.date) {
      previous.items.push(charge);
      previous.amount += charge.amount;
      previous.name = `${previous.items.length} 筆續費`;
    } else {
      events.push({ ...charge, items: [charge] });
    }
  }
  const axisY = 98, dotY = axisY - 6;
  const bases = events.map((c, index) => {
    const left = pos(c.days);
    const grouped = c.items.length > 1;
    const span = grouped ? groupLabelSpan : labelSpan;
    const anchor = grouped && edgeAware ? (left >= 80 ? .94 : left <= 20 ? .06 : .5) : .5;
    return {
      ...c, index, grouped, left,
      labelLeft: left - span * anchor,
      labelRight: left + span * (1 - anchor) + (grouped ? groupBadgeSpan : 0),
      labelHeight: grouped ? groupLabelH : labelH,
    };
  });

  /** @type {{top:any[], bottom:any[]}} */
  const placed = { top: [], bottom: [] };
  const fits = (side, point, top, { newStem = true } = {}) => {
    const bottom = top + point.labelHeight;
    const stemTop = side === 'top' ? bottom : axisY;
    const stemBottom = side === 'top' ? dotY : top;
    return !placed[side].some(rect => {
      const labelsMeet = point.labelLeft < rect.right + 1 && point.labelRight > rect.left - 1
        && top < rect.bottom + 4 && bottom > rect.top - 4;
      if (labelsMeet) return true;
      const newStemHitsLabel = point.left > rect.left && point.left < rect.right
        && stemTop < rect.bottom && stemBottom > rect.top;
      const oldStemHitsLabel = rect.stemX > point.labelLeft && rect.stemX < point.labelRight
        && rect.stemTop < bottom && rect.stemBottom > top;
      return oldStemHitsLabel || (newStem && newStemHitsLabel);
    });
  };
  const layouts = new Map();
  const put = (side, point, labelTop, hideStem = false) => {
    placed[side].push({
      left: point.labelLeft, right: point.labelRight,
      top: labelTop, bottom: labelTop + point.labelHeight,
      stemX: point.left,
      stemTop: hideStem ? 0 : (side === 'top' ? labelTop + point.labelHeight : axisY),
      stemBottom: hideStem ? 0 : (side === 'top' ? dotY : labelTop),
    });
    layouts.set(point.index, { side, labelTop, hideStem });
  };

  // 群組卡先選位，單筆再繞開；否則較晚出現的群組會把已放好的單筆蓋住。
  const layoutOrder = [...bases].sort((a, b) => Number(b.grouped) - Number(a.grouped) || a.index - b.index);
  for (const point of layoutOrder) {
    const preferTop = point.grouped || point.index % 2 === 0;
    const topCandidates = point.grouped && groupLabelH > labelH ? topLevels.slice(0, 1) : topLevels;
    const findTop = () => topCandidates.find(candidate => fits('top', point, candidate));
    const findBottom = (newStem = true) => {
      const attempts = Math.max(8, bases.length * 2);
      for (let candidateIndex = 0; candidateIndex < attempts; candidateIndex++) {
        const listed = bottomLevels[candidateIndex];
        const candidate = listed != null
          ? listed
          : (bottomLevels.at(-1) ?? axisY + 24) + (candidateIndex - bottomLevels.length + 1) * bottomStep;
        if (fits('bottom', point, candidate, { newStem })) return candidate;
      }
      return undefined;
    };
    const firstTop = preferTop ? findTop() : undefined;
    if (firstTop != null) { put('top', point, firstTop); continue; }
    const bottom = findBottom();
    if (bottom != null) { put('bottom', point, bottom); continue; }
    const alternateTop = preferTop ? undefined : findTop();
    if (alternateTop != null) { put('top', point, alternateTop); continue; }

    // 極端密集資料可能沒有直線可穿出的空隙；隱藏該線比讓它穿過金額卡更容易辨識。
    put('bottom', point, findBottom(false) ?? (bottomLevels[0] ?? axisY + 24), true);
  }

  const points = bases.map(point => {
    const { side, labelTop, hideStem } = layouts.get(point.index);
    const labelBottom = labelTop + point.labelHeight;
    return { ...point, side, labelTop, dotY,
      lineTop: side === 'top' ? labelBottom : axisY,
      lineHeight: hideStem ? 0 : (side === 'top' ? Math.max(0, dotY - labelBottom) : Math.max(0, labelTop - axisY)) };
  });
  const timelineHeight = Math.max(minHeight, ...placed.bottom.map(rect => rect.bottom + 14));
  return { upcoming, points, timelineHeight };
}

// 續費時間線卡片（頁面版）
function chargeTimelineHtml(subs) {
  const PAD = 7;
  const pos = (d) => PAD + (Math.max(0, Math.min(30, d)) / 30) * (100 - PAD * 2);
  const { upcoming, points, timelineHeight } = timelinePoints(subs, {
    pos, topLevels: [8, 46], bottomLevels: [122], labelH: 42, groupLabelH: 82,
    labelSpan: 13, groupLabelSpan: 34, edgeAware: true, groupBadgeSpan: 3, bottomStep: 46,
  });
  const total = upcoming.reduce((t, c) => t + c.amount, 0);
  const ticks = [0, 10, 20, 30].map(d => `<div class="tl-tick" style="left:${pos(d).toFixed(2)}%">${d === 0 ? '今天' : '+' + d + '天'}</div>`).join('');

  if (!upcoming.length) {
    return `<div class="chart-card timeline-card"><h3>續費時間線</h3>
      <p class="muted" style="font-size:12.5px;margin-top:6px">未來 30 天內沒有預定續費 🎉</p></div>`;
  }

  const pointsHtml = points.map(p => {
    const visibleItems = p.items.slice(0, p.items.length > 3 ? 2 : 3);
    const hiddenCount = p.items.length - visibleItems.length;
    const label = p.grouped ? `<div class="tl-label tl-group-card ${p.left >= 80 ? 'edge-right' : p.left <= 20 ? 'edge-left' : ''}">
        <div class="tl-group-head"><strong>${p.days === 0 ? '今天' : p.days + ' 天後'} · ${p.items.length} 筆</strong><b>${fmtFee(p.amount)}</b></div>
        <div class="tl-group-list">${visibleItems.map(item => `<div class="tl-group-row"><span>${esc(item.name)}</span><b>${fmtFee(item.amount)}</b></div>`).join('')}${hiddenCount ? `<div class="tl-group-more">另 ${hiddenCount} 筆</div>` : ''}</div>
      </div>` : `<div class="tl-label">
        <div class="tl-name">${esc(p.name)}</div>
        <div class="tl-amt">（${fmtFee(p.amount)}）</div>
        <div class="tl-day">${p.days === 0 ? '今天' : p.days + ' 天後'}</div>
      </div>`;
    return `<div class="tl-point ${p.side} ${p.grouped ? 'grouped' : ''}" style="left:${p.left.toFixed(2)}%;--label-top:${p.labelTop}px;--line-top:${p.lineTop}px;--line-height:${p.lineHeight}px;--dot-top:${p.dotY}px">
      ${label}
      <div class="tl-stem"></div>
      <div class="tl-dot ${p.grouped ? 'grouped' : ''}" ${p.grouped ? '' : `style="background:${(Object.hasOwn(CAT_COLOR, p.cat) && CAT_COLOR[p.cat]) || CHART.gray}"`}>${p.grouped ? `<span class="tl-dot-count">${p.items.length}</span>` : ''}</div>
    </div>`;
  }).join('');
  

  return `<div class="chart-card timeline-card">
    <h3>續費時間線 <span class="stat-sub" style="font-weight:400;margin:0">（合計 <b>${money(total)}</b>）</span></h3>
    <div class="timeline" style="--timeline-height:${timelineHeight}px">
      <div class="tl-axis"></div>
      ${pointsHtml}
      ${ticks}
    </div>
  </div>`;
}

function subRow(s, validSet) {
  const st = subStatus(s);
  const off = st === 'ended';
  const cat = s.category || '未分類';
  const email = normEmail(s.email);
  const staleCard = cardOf(s) && validSet && !validSet.has(cardOf(s));

  // 續費 / 停用 欄：主表格只顯示日期，剩餘天數留給時間線與提醒區。
  const whenDateVal = isLifetimeSub(s) ? '終身訂閱' : ((st === 'active') ? (s.nextCharge || '') : (s.endsOn || ''));
  const dateColor = st === 'ending' ? 'color:var(--accent-ink)' : (st === 'ended' || isLifetimeSub(s)) ? 'color:var(--text-dim)' : '';
  const dateSuffix = isLifetimeSub(s) ? '' : st === 'active' ? '續' : (st === 'ending' || st === 'ended') ? '止' : '';
  const dateStr = `<span style="${dateColor}">${esc(whenDateVal || '—')}${whenDateVal && dateSuffix ? ` <span class="date-suffix ${st}">${dateSuffix}</span>` : ''}</span>`;
  const whenCell = `<div class="when-date">${dateStr}</div>`;

  return `<tr data-id="${esc(s.id)}" style="${off ? 'opacity:.5' : ''}">
    <td class="grip-col"><span class="drag-handle" style="color:${((Object.hasOwn(CAT_COLOR, cat) && CAT_COLOR[cat]) || CHART.gray)}" title="拖曳調整順序">${icon('grip', 15, true)}</span></td>
    <td class="nowrap">${serviceNameHtml(s)}<span class="cancel-dot${s.considerCancel ? ' on' : ''}"></span></td>
    <td class="num">${fmtFee(feeMonthVal(s))}</td>
    <td class="num">${fmtFee(feeYearVal(s))}</td>
    <td class="nowrap">${CYCLE_LABELS[s.cycle] || '月繳'}</td>
    <td class="nowrap">${whenCell}</td>
    <td class="muted nowrap">${esc(cardLabel(cardOf(s)))}${staleCard ? ' <span class="tag amber">卡片已失效</span>' : ''}</td>
    <td class="muted nowrap">${esc(email || '—')}</td>
    <td><div class="row-actions">
      <button class="btn-link btn-sm flag-action${s.considerCancel ? ' flag-on' : ''}" data-flag="${esc(s.id)}" title="${s.considerCancel ? '已標記考慮停用' : '標記考慮停用'}">${icon(s.considerCancel ? 'box-x' : 'box', 15)}</button>
      <button class="btn-link btn-sm" data-edit="${esc(s.id)}" title="編輯">${icon('edit', 15)}</button>
      <button class="btn-danger btn-sm" data-del="${esc(s.id)}" title="刪除">${icon('trash', 15)}</button>
    </div></td>
  </tr>`;
}

// 訂閱頁原本每列有一顆「記一筆到銀行收支」，2026-12 拿掉：刷卡或從帳戶扣款的訂閱，匯入信用卡帳單或
// 銀行對帳單時會再記一次，同一筆錢算兩次（全盤評估實跑 390 元變 780 元）。以前按過留下的那幾筆，
// 本人選的是「列給你看、不自動刪」，所以這裡只讀不寫。
// 認法＝那顆鈕寫進備註的結尾（名稱＋「（訂閱月費）」這一族），而且不是匯入進來的（沒有帳單編號 stmtRef、
// 對帳單編號 bankRef）。週期字樣刻意寫死成那顆鈕當年寫的五種，不跟著 CYCLE_FEE_LABELS 走：要認的是已經寫進去的舊資料。
// 守不到：本人事後改過備註的那幾筆認不出來。
const LEGACY_RECORD_NOTE = /（訂閱(?:月費|季費|半年費|年費|終身)）$/;

/** @param {any[]} txs */
function legacyRecordRows(txs) {
  return (Array.isArray(txs) ? txs : [])
    .filter(t => t && t.type === 'expense' && !isCardTx(t) && !t.stmtRef && !t.bankRef && LEGACY_RECORD_NOTE.test(String(t.note || '')))
    .sort((x, y) => String(y.date || '').localeCompare(String(x.date || '')));
}

let legacyAsked = 0;   // 問到第幾次：背景重畫和他存好的那一次會同時在路上，先問的比較晚回來就不算數
/** @param {HTMLElement|null} root */
async function renderLegacyRecordSection(root) {
  if (!root) return;
  const seq = currentRouteSeq(), ask = ++legacyAsked;
  let txs;
  try { txs = await api('/transactions'); } catch { return; }   // 讀不到就不寫這一塊：它只是提醒，不擋訂閱頁
  if (seq !== currentRouteSeq() || ask !== legacyAsked || !root.isConnected) return;
  const rows = legacyRecordRows(txs);
  if (!rows.length) { root.innerHTML = ''; return; }
  swap(root, `<section class="subscriptions-section legacy-record-section">
    <div class="subscriptions-section-head"><div><span>以前記的</span><h2>用「記一筆」記進銀行收支的 ${rows.length} 筆</h2></div>
      <p>這顆按鈕已拿掉，因為匯入帳單時同一筆會再記一次。哪一筆跟帳單重複，請到「銀行收支」刪掉；這裡不會自動刪。</p></div>
    <div class="tbl-wrap"><table class="subs-table legacy-record-table">
      <thead><tr><th>日期</th><th>備註</th><th class="num">金額</th><th>帳戶</th></tr></thead>
      <tbody>${rows.map(t => `<tr><td class="nowrap">${esc(t.date || '')}</td><td>${esc(t.note || '')}</td><td class="num">${money(t.amount)}</td><td class="muted nowrap">${esc(t.account || '—')}</td></tr>`).join('')}</tbody>
    </table></div>
  </section>`);
}

async function toggleCancel(s, button) {
  const seq = currentRouteSeq();
  const operation = { id: s.id, target: !s.considerCancel, operation: ++flagOperation,
    owner: takeSubscriptionsPresentation(), host: view(), seq, nav: currentNavSeq(), hash: location.hash };
  const focusJob = startFlagFocus(s.id, button, operation.operation);
  const sent = sendSubscriptionFlag(operation);
  try {
    const saved = await sent;
    if (!confirmSubscriptionFlag(operation, saved)) return;
    const message = operation.target ? '已標記為考慮停用' : '已取消「考慮停用」標記';
    await rerenderSubscriptionsAfterAction(seq, message, focusJob, operation);
  } catch (e) { toast(e.message, true); }
  finally {
    finishFlagFocus(focusJob);
    if (flagWriteTails.get(operation.id) === sent) flagWriteTails.delete(operation.id);
  }
}

function drawBreakdown(activeThis, curMk) {
  // 依類別彙總（每月攤提）。Object.create(null)：同 subscriptions-report.js 的 reportBreakdown（Codex r5#5）
  const byCat = Object.create(null);
  activeThis.forEach(s => { const c = s.category || '未分類'; byCat[c] = (byCat[c] || 0) + costForMonth(s, curMk); });
  const catLabels = Object.keys(byCat).sort((a, b) => byCat[b] - byCat[a]);
  const catTotal = catLabels.reduce((t, l) => t + Number(byCat[l] || 0), 0);

  // 依類別佔比（甜甜圈）
  const catCtx = byId('catChart');
  const catValues = catLabels.map(l => Math.round(byCat[l]));
  const percentLabels = {
    id: 'percentLabels',
    afterDatasetsDraw(chart) {
      const { ctx } = chart;
      const data = chart.data.datasets[0].data;
      const meta = chart.getDatasetMeta(0);
      ctx.save();
      ctx.font = '700 12px system-ui, -apple-system, BlinkMacSystemFont, sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      meta.data.forEach((arc, i) => {
        const value = Number(data[i] || 0);
        if (!value) return;
        const pct = catTotal ? Math.round(value / catTotal * 100) : 0;
        const text = `${pct}%`;
        const midRadius = (arc.innerRadius + arc.outerRadius) / 2;
        const arcLength = Math.abs(arc.endAngle - arc.startAngle) * midRadius;
        const textWidth = ctx.measureText(text).width + 10;
        const fitsInside = arcLength >= textWidth && arc.outerRadius - arc.innerRadius >= 14;
        if (fitsInside) {
          const pos = arc.tooltipPosition();
          ctx.fillStyle = '#fff';
          ctx.shadowColor = 'rgba(0,0,0,.22)';
          ctx.shadowBlur = 3;
          ctx.fillText(text, pos.x, pos.y);
          return;
        }
        const angle = (arc.startAngle + arc.endAngle) / 2;
        const radius = arc.outerRadius + 13;
        const x = arc.x + Math.cos(angle) * radius;
        const y = arc.y + Math.sin(angle) * radius;
        ctx.fillStyle = '#5d574f';
        ctx.shadowBlur = 0;
        ctx.fillText(text, Math.max(12, Math.min(chart.width - 12, x)), Math.max(12, Math.min(chart.height - 12, y)));
      });
      ctx.restore();
    }
  };
  if (catLabels.length) charts.push(new Chart(catCtx, {
    type: 'doughnut',
    data: { labels: catLabels, datasets: [{ data: catValues, backgroundColor: catLabels.map(l => ((Object.hasOwn(CAT_COLOR, l) && CAT_COLOR[l]) || CHART.gray)), borderColor: '#fff', borderWidth: 2 }] },
    options: { responsive: true, maintainAspectRatio: false, cutout: '58%',
      plugins: {
        legend: { display: false },
        tooltip: { enabled: true, callbacks: {
          title: (items) => items[0]?.label || '',
          label: (c) => fmtFee(c.parsed)
        }, displayColors: false }
      } },
    plugins: [percentLabels]
  })); else catCtx.parentElement.innerHTML = '<p class="empty">本月尚無使用中訂閱。</p>';

  // 依類別金額（水平長條）：同樣依金額由高到低，補足圓環不易比較金額差距的弱點。
  const catBarCtx = byId('catBarChart');
  const barValueLabels = {
    id: 'barValueLabels',
    afterDatasetsDraw(chart) {
      const { ctx } = chart;
      const data = chart.data.datasets[0].data;
      const meta = chart.getDatasetMeta(0);
      ctx.save();
      ctx.font = '700 11px system-ui, -apple-system, BlinkMacSystemFont, sans-serif';
      ctx.textBaseline = 'middle';
      meta.data.forEach((bar, i) => {
        const value = Number(data[i] || 0);
        if (!value) return;
        const text = fmtFee(value);
        const props = bar.getProps(['x', 'y', 'base'], true);
        const barWidth = Math.abs(props.x - props.base);
        const textWidth = ctx.measureText(text).width + 18;
        if (barWidth >= textWidth) {
          ctx.fillStyle = '#fff';
          ctx.textAlign = 'right';
          ctx.shadowColor = 'rgba(0,0,0,.22)';
          ctx.shadowBlur = 3;
          ctx.fillText(text, props.x - 9, props.y);
          return;
        }
        ctx.fillStyle = '#5d574f';
        ctx.textAlign = 'left';
        ctx.shadowBlur = 0;
        const x = Math.min(props.x + 8, chart.chartArea.right - ctx.measureText(text).width);
        ctx.fillText(text, Math.max(chart.chartArea.left, x), props.y);
      });
      ctx.restore();
    }
  };
  if (catLabels.length && catBarCtx) charts.push(new Chart(catBarCtx, {
    type: 'bar',
    data: { labels: catLabels, datasets: [{ data: catValues, backgroundColor: catLabels.map(l => ((Object.hasOwn(CAT_COLOR, l) && CAT_COLOR[l]) || CHART.gray)), borderRadius: 6, maxBarThickness: 24 }] },
    options: { indexAxis: 'y', responsive: true, maintainAspectRatio: false,
      plugins: { legend: { display: false }, tooltip: { callbacks: {
        title: (items) => items[0]?.label || '',
        label: (c) => fmtFee(c.parsed.x)
      }, displayColors: false } },
      scales: {
        x: { ticks: { color: AXIS, callback: v => Math.round(v).toLocaleString('en-US') }, grid: { color: GRID }, beginAtZero: true },
        y: { ticks: { color: AXIS }, grid: { display: false } }
      } },
    plugins: [barValueLabels]
  }));

  // 各信用卡總額。Object.create(null)：卡片名是使用者文字（Codex r6#3——r5#5 那輪漏了這一份）
  const byCard = Object.create(null);
  activeThis.forEach(s => { const c = cardLabel(cardOf(s) || '未指定'); byCard[c] = (byCard[c] || 0) + costForMonth(s, curMk); });
  const cardRows = Object.entries(byCard).sort((a, b) => b[1] - a[1]);
  const cardTable = byId('cardTotalsTable');
  if (!cardTable) return;
  cardTable.innerHTML = cardRows.length ? `<table class="summary-table">
    <thead><tr><th>信用卡</th><th class="num">本月分攤費用</th></tr></thead>
    <tbody>${cardRows.map(([card, amount]) => `<tr><td>${esc(card)}</td><td class="num">${fmtFee(amount)}</td></tr>`).join('')}</tbody>
  </table>` : '<p class="empty">本月尚無信用卡訂閱費用。</p>';
}

function openSubForm(sub, creditCards = [], { onSaved = /** @type {((message:string)=>void)|null} */ (null) } = {}) {
  const seq = currentRouteSeq();
  // 名稱空白的卡不列（變不成文字的也是空白）：沒有字可以選
  const cardOptions = [{ value: '', label: '未指定' }, ...creditCards.filter(Boolean).map(n => ({ value: n, label: cardLabel(n) }))];
  const card = cardOf(sub);
  if (card && !creditCards.includes(card)) cardOptions.unshift({ value: card, label: cardLabel(card) + '（已失效，請更新）' });
  // 顯示投影不是改寫原資料的意圖；送出比較以開窗基準為準，失敗重試也沿用。
  const optionalValues = { category: sub?.category ?? '', card, email: normEmail(sub?.email) };
  const initStatus = sub ? subStatus(sub) : 'active';
  const dateLabel = (st, cycle) => cycle === 'lifetime' ? '終身（不需續費日）' : st === 'active' ? '下次續費日' : '停用日（這天起不再續費）';
  const whenVal = sub ? (isLifetimeSub(sub) ? '' : (subStatus(sub) === 'active' ? sub.nextCharge : sub.endsOn)) : '';
  openForm({
    title: sub ? '編輯訂閱' : '新增訂閱',
    fields: [
      { key: 'name', label: '服務名稱', type: 'text', required: true, placeholder: '例：Netflix' },
      { key: 'category', label: '類別', type: 'select', options: [{ value: '', label: '未分類' }, ...CATEGORIES], default: '娛樂' },
      { key: 'card', label: '續費信用卡', type: 'select', options: cardOptions },
      { key: 'amount', label: '費用', type: 'number', required: true },
      { key: 'cycle', label: '週期', type: 'select', options: [{ value: 'monthly', label: '月繳' }, { value: 'quarterly', label: '季繳' }, { value: 'semiannual', label: '半年' }, { value: 'yearly', label: '年繳' }, { value: 'lifetime', label: '終身' }] },
      { key: 'status', label: '狀態', type: 'select', options: [{ value: 'active', label: '使用中' }, { value: 'ending', label: '即將停用' }, { value: 'ended', label: '已停用' }], default: 'active' },
      { key: 'whenDate', label: dateLabel(initStatus, sub?.cycle), type: 'date' },
      { key: 'expiryDate', label: '訂閱停用日', type: 'date', full: true },
      { key: 'email', label: '使用的信箱', type: 'select', options: [{ value: '', label: '未指定' }, ...EMAIL_OPTIONS], default: 'Gmail' }
    ],
    values: sub ? { ...sub, ...optionalValues, status: initStatus, whenDate: whenVal } : { status: 'active' },
    onMount: (/** @type {any} */ root) => {
      // 狀態切換時，把日期欄的標籤在「下次續費日 / 停用日」之間切換
      const statusSel = root.querySelector('#f_status');
      const cycleSel = root.querySelector('#f_cycle');
      const dateInput = root.querySelector('#f_whenDate');
      const dateLbl = dateInput.closest('div').querySelector('label');

      // 訂閱停用日：旁邊加「同下次續費日」小選框＋說明
      const expInput = root.querySelector('#f_expiryDate');
      const expLbl = expInput.closest('div').querySelector('label');
      expLbl.insertAdjacentHTML('beforeend', `<label class="inline-check"><input type="checkbox" id="sameExpiry"> 同下次續費日</label><div class="field-hint">不顯示於列表；停用前一個月會自動轉「即將停用」</div>`);
      const cb = root.querySelector('#sameExpiry');
      const syncLifetimeFields = () => {
        const isLifetime = cycleSel.value === 'lifetime';
        dateLbl.textContent = dateLabel(statusSel.value, cycleSel.value);
        if (isLifetime) statusSel.value = 'active';
        dateInput.readOnly = isLifetime;
        expInput.readOnly = isLifetime || cb.checked;
        cb.disabled = isLifetime;
        if (isLifetime) {
          dateInput.value = '';
          expInput.value = '';
          cb.checked = false;
        }
      };
      const sync = () => { if (cb.checked) expInput.value = dateInput.value; };
      statusSel.addEventListener('change', syncLifetimeFields);
      cycleSel.addEventListener('change', syncLifetimeFields);
      cb.addEventListener('change', () => { expInput.readOnly = cb.checked; sync(); });
      dateInput.addEventListener('change', sync);
      if (expInput.value && expInput.value === dateInput.value) { cb.checked = true; expInput.readOnly = true; }
      syncLifetimeFields();
    },
    onSubmit: async (data, ctx) => {
      const owns = ctx?.owns;
      const qualified = typeof owns === 'function' && typeof owns.handoff === 'function';
      const operation = { owner: !onSaved && qualified && seq === currentRouteSeq() && owns() ? takeSubscriptionsPresentation() : -1,
        host: view(), seq, nav: currentNavSeq(), hash: location.hash, formOwns: qualified ? owns.handoff : () => false };
      const date = data.whenDate || '';
      delete data.whenDate;
      if (data.cycle === 'lifetime') { data.status = 'active'; data.nextCharge = ''; data.endsOn = ''; data.expiryDate = ''; }
      else if (data.status === 'active') { data.nextCharge = date; data.endsOn = ''; }
      else { data.endsOn = date; data.nextCharge = date; }   // 停用日 = 不再續費的那天
      data.active = data.status !== 'ended';
      if (!data.since) data.since = (sub && sub.since) || monthKey();   // 新訂閱從「當月」起算，避免回填先前月份歷史
      if (sub) {
        for (const key of ['category', 'card', 'email']) if (data[key] === optionalValues[key]) delete data[key];
        // 續費日跟開窗時一樣就不送：開窗之後它可能已經自動往後推，送回去會改回過期的那一天。舊資料可能沒有週期，表單上就是月繳
        if (data.status === initStatus && data.cycle === (sub.cycle || 'monthly') && data.nextCharge === sub.nextCharge) delete data.nextCharge;
        await api('/subscriptions/' + sub.id, { method: 'PUT', body: data });
      }
      else await api('/subscriptions', { method: 'POST', body: data });
      if (onSaved) {   // 從別頁開的窗：由那一頁自己重畫。存檔途中已經換到訂閱頁時，那一頁要提示重新載入，免得拿舊資料再存一次
        formSuccessRevision++;
        onSaved('訂閱資料已更新');
        refreshFormConfirmation();
        return;
      }
      const message = sub ? '訂閱資料已更新' : '訂閱已新增';
      formSuccessRevision++;
      if (flagPresentationCurrent(operation)) rerenderSubscriptionsAfterAction(seq, message, null, operation);
      else refreshFormConfirmation();
    }
  });
}

export { openSubForm };   // 總覽的付款時間軸直接開這張編輯窗
