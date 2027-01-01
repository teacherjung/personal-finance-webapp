// @ts-check
// 銀行收支頁（三層重構 stage 1，使用者定 2026-07-20）：**現金流真相**——只顯示現金流帳本
//（!isCardTx：手動記帳 + 未來的銀行對帳單匯入）。信用卡刷卡消費不在這裡（在「信用卡消費明細」頁）；
// 銀行帳單裡的「繳卡費」那筆才是刷卡消費的現金流出，計入這裡。
// 三層分類：金流（收入/支出/內轉）→ 分類 → 子分類。收入走 incomeTree、
// 支出沿用信用卡的 expenseTree（統計合得起來）、內轉固定 內轉出/內轉入（無分類樹）。
import { api, apiStream, view, byId, wan, money, moneyCur, esc, monthKey, todayStr, openForm, openInfo, toast, currentRouteSeq, currentNavSeq, keepNav, watchModalRoot } from '../app.js';
import { progressText } from './progress-text.js';   // 上傳進度：後端推代碼、句子住這支純模組（可行為測）
import { icon } from './icons.js';
import { isCardTx, isOneOff } from './categories.js';
import { sortRows, thBuilder, bindSortClicks } from './tx-sort.js';
import { fileToBase64 } from './file-util.js';
import { deriveMonths, followMonth, monthInHash } from './month-select.js';
import { big, signed } from './overview-cards.js';
import { openOverviewDialog } from './overview-windows.js';
import { TRACK } from './theme.js';
import { openModalShell } from './modal-shell.js';
import { cashflowDateLabel, cashflowDescriptionLines, cashflowTextKey, cashflowMonthSummary, cashflowPeriodLabel, CASHFLOW_SCOPES, cashflowCoverageText, cashflowAccountChoices, cashflowLedgerRows, cashflowSubtotal, cashflowPage, cashflowCategory, cashflowBlankChoice, cashflowAppliedText, cashflowCategoryNote, cashflowCategoryMark, filed, bankUploadGate, runBankUpload, REMEMBER_PW_LABEL, openWhenOnPage, BANK_UPLOAD_FILE_LABEL, BANK_UPLOAD_SUBMIT_LABEL, BANK_UPLOAD_BUSY_LABEL, bankPreviewFootnote, bankBlockedWarningHtml, bankApplyLabel, bankApplyDoneText, bankSimilarWarningHtml, bankSimilarTagHtml, bankSkipSimilarOptionHtml, bankCardLedgerNote, bankBatchCountText, bankBatchDeleteConfirmText, hasCardDetail } from './cashflow-model.js';
import { selectOptionsHtml, effectiveSelectValue, subcategoryOptionsHtml } from './form-options.js';
import { nameOrBlank } from './html-escape.js';
import { gateSummaryHtml } from './reconcile-summary.js';
import { accountQuestionsHtml, accountCountText, leftDepositsHtml, wireAccountQuestions } from './bank-account-questions.js';
import { snapshotUpload, previewBody, applyBody, runAiFallback, shouldOfferAi, shouldAskBeforeSend, aiErrorText, isAiTicketDeadCode, aiConsentBodyHtml, aiPreviewBadgeHtml, recipePreviewBadgeHtml, AI_CONSENT_TITLE, AI_CONSENT_SUBMIT_LABEL, AI_CONSENT_BUSY_LABEL, AI_PREVIEW_LOST_TEXT } from './ai-consent.js';   // AI 同意路線（P1b-2）：判準與文案的家
// 問模式的等待上限與計時器住在匯出模組（第一個需要問 /api/mode 的畫面）；第二個消費者直接借用、不另抄一份。
import { defaultWithTimeout, MODE_TIMEOUT_MS } from './backup-export.js';

/** @type {Record<string, string[]>} */ let expTree = {};    // 支出樹（沿用信用卡的）
/** @type {Record<string, string[]>} */ let incTree = {};    // 收入樹（獨立）
/** @type {string[]} */ let transferSubs = ['內轉出', '內轉入', '交割'];   // 內轉子分類（可全編輯，使用者定 2026-07-21）；renderCashflow 從 /transfer-subcategories 載入現行清單

let monthFilter = monthKey();   // 要看的月份：選了當下就改；讀不到、畫面退回去的時候跟著退
let picking = false;   // 要看的是剛選的，還沒畫出來
let monthPicked = '';   // 他選過（網址帶來的也算）、也畫出來了的那個月；走進來的時候看它，沒有就照今天
let renderedNav = -1;   // 上一次畫好是哪一趟走進來的（換頁序號）：同一趟就是還在這一頁上
let flowFilter = 'daily';   // 明細範圍：CASHFLOW_SCOPES 的值；換月回到日常
let ledgerAccount = '';    // 帳戶篩選：空字串＝全部，其餘是 cashflowAccountKey
let ledgerQuery = '';
let ledgerPage = 0;
/** @type {string|null} */ let openRow = null;   // 展開看完整內容、編輯、刪除的那一筆
/** 搜尋、選帳戶、翻頁、日常收支的「清除篩選」只重畫明細，不重新讀資料：記住最後一次讀到的那一份。
 * all＝銀行這一本，everything＝連刷卡明細。
 * @type {{monthRows:any[], subs:any[], all:any[], everything:any[], accounts:any[], dataRevision:number, periodLabel:string}|null} */
let ledgerData = null;
let renderGeneration = 0;
let editRevision = 0;
let unconfirmedRevision = 0;
let importRevision = 0;
let deleteRevision = 0;
let deleteSequence = 0;
let uncertainBatchDeleteRevision = 0;
let bankBatchOpenSequence = 0;
const bankBatchDeletes = new Map();
/** @type {Map<string, {revision:number, confirmed:boolean, mainPending:boolean, batchPending:boolean}>} */
const bankBatchResults = new Map();
/** @typedef {{root:HTMLElement, dialog:HTMLElement, content:HTMLElement, list:any[], revision:number, read:number,
 * contentGeneration:number, reading:boolean, error:string, current:()=>boolean, close:()=>void}} BankBatchWorkspace */
/** @type {BankBatchWorkspace|null} */ let bankBatchWorkspace = null;
const cashflowDeletes = new Map();
/** @type {Map<string, number>} */ const confirmedCashflowDeletes = new Map();
let readRevision = 0;
const listSort = { key: 'date', dir: 'desc' };
/** asked＝網址帶來的那個月（例如從提醒按過來）；畫出來以後清空。 @typedef {{hash: string, nav: number, host: HTMLElement, asked: string}} CashflowVisit */
/** @typedef {{month: string, flow: string, sort: {key: string, dir: string}, ledger: {account: string, query: string, page: number}, nav: number, revision: number, error: string, node: HTMLElement, visit: CashflowVisit, route: number, success: boolean}} CashflowWorkspace */
/** @type {CashflowVisit|null} */ let cashflowVisit = null;
/** @type {CashflowWorkspace|null} */
let renderedState = null;
/** @type {CashflowWorkspace|null} */ let failedState = null;
/** @type {{visit: CashflowVisit, generation: number, seq: number}|null} */ let cashflowRead = null;
/** @typedef {{button:HTMLButtonElement, notice:HTMLElement, workspace:HTMLElement, host:HTMLElement,
 * visit:CashflowVisit, seq:number, nav:number, hash:string, generation:number, flight:any,
 * modal:HTMLElement, modalUnchanged:()=>boolean, done:boolean, terminal:boolean, selfBlur:boolean,
 * blurScope:string, attempting:HTMLElement|null, observer:MutationObserver|null, cleanups:Array<()=>void>}} RetryFocusJob */
/** @type {RetryFocusJob|null} */ let retryFocusJob = null;

function finishRetryFocus(/** @type {RetryFocusJob|null} */ job) {
  if (!job || job.done) return;
  job.done = true;
  job.observer?.disconnect();
  job.cleanups.forEach(remove => remove());
  if (retryFocusJob === job) retryFocusJob = null;
}

function retryFocusRemoved(/** @type {RetryFocusJob} */ job, /** @type {MutationRecord[]} */ records) {
  const anchors = [job.button, job.notice, job.workspace, job.host, job.modal];
  return records.some(record => [...record.removedNodes].some(node => anchors.some(anchor => node === anchor || node.contains(anchor))));
}

function drainRetryFocus(/** @type {RetryFocusJob} */ job) {
  if (retryFocusRemoved(job, job.observer?.takeRecords() || [])) finishRetryFocus(job);
}

function retryFocusCurrent(/** @type {RetryFocusJob} */ job) {
  return !job.done && retryFocusJob === job && visitIsCurrent(job.visit)
    && job.host === view() && job.seq === currentRouteSeq() && job.nav === currentNavSeq()
    && job.hash === location.hash && job.generation === renderGeneration
    && job.modal === byId('modal-root') && job.modalUnchanged() && !job.modal.querySelector('.modal') && !document.hidden
    && (job.terminal || (currentWorkspace()?.node === job.workspace && job.notice.parentElement === job.workspace
      && job.workspace.querySelector('#cashflowReadError') === job.notice && job.notice.querySelector('#retryCashflowRead') === job.button))
    && (document.activeElement === job.button || (document.activeElement === document.body && job.selfBlur)
      || document.activeElement === job.attempting);
}

function startRetryFocus(/** @type {HTMLButtonElement} */ button, /** @type {HTMLElement} */ notice, /** @type {CashflowWorkspace} */ state) {
  finishRetryFocus(retryFocusJob);
  const modal = byId('modal-root');
  if (document.activeElement !== button || !button.isConnected || !modal || modal.querySelector('.modal') || document.hidden) return null;
  /** @type {RetryFocusJob} */
  const job = { button, notice, workspace: state.node, host: state.visit.host, visit: state.visit,
    seq: currentRouteSeq(), nav: currentNavSeq(), hash: location.hash, generation: renderGeneration, flight: null,
    modal, modalUnchanged: watchModalRoot(), done: false, terminal: false, selfBlur: false,
    blurScope: '', attempting: null, observer: null, cleanups: [] };
  retryFocusJob = job;
  const cancel = () => finishRetryFocus(job);
  const listen = (target, type, handler) => {
    target.addEventListener(type, handler, true);
    job.cleanups.push(() => target.removeEventListener(type, handler, true));
  };
  for (const type of ['pointerdown', 'keydown', 'touchstart', 'wheel']) listen(document, type, cancel);
  listen(document, 'focusin', event => { if (event.target !== button && event.target !== job.attempting) cancel(); });
  listen(button, 'blur', event => { if (event.target !== button) return; if (job.blurScope) job.selfBlur = true; else cancel(); });
  listen(window, 'blur', event => { if (event.target === window) cancel(); });
  listen(window, 'hashchange', cancel);
  listen(document, 'visibilitychange', () => { if (document.hidden) cancel(); });
  job.observer = new MutationObserver(records => { if (retryFocusRemoved(job, records)) cancel(); });
  job.observer.observe(document, { childList: true, subtree: true });
  return job;
}

function beginRetryFocusCommit(/** @type {RetryFocusJob|null} */ job, flight) {
  if (!job) return;
  drainRetryFocus(job);
  if (job.flight !== flight || !retryFocusCurrent(job)) return finishRetryFocus(job);
  job.terminal = true;
}

function retryFocusMutation(/** @type {RetryFocusJob|null} */ job, /** @type {HTMLElement} */ target, mutate) {
  if (!job || job.done || !job.terminal) { mutate(); return; }
  drainRetryFocus(job);
  const held = document.activeElement === job.button;
  job.blurScope = 'commit';
  try { mutate(); }
  finally {
    job.blurScope = '';
    const records = job.observer?.takeRecords() || [];
    // innerHTML／replaceChildren 的單次同步寫入只認指定容器；額外移除不能借它洗白。
    const own = records.filter(record => record.target === target);
    if (own.length > 1 || retryFocusRemoved(job, records.filter(record => record !== own[0]))) finishRetryFocus(job);
    if (held && !job.button.isConnected && document.activeElement === document.body) job.selfBlur = true;
  }
}

function retryFocusUsable(/** @type {HTMLElement} */ node) {
  if (!node?.isConnected || node.matches(':disabled') || node.closest('[inert],[hidden]')) return false;
  /** @type {HTMLElement|null} */ let parent = node;
  for (; parent; parent = parent.parentElement) {
    const style = getComputedStyle(parent);
    if (style.display === 'none' || style.visibility === 'hidden' || style.visibility === 'collapse') return false;
  }
  return node.getClientRects().length > 0;
}

function completeRetryFocus(/** @type {RetryFocusJob|null} */ job, flight, /** @type {CashflowWorkspace|null} */ state) {
  if (!job || job.done) return;
  try {
    drainRetryFocus(job);
    const owns = () => job.flight === flight && retryFocusCurrent(job) && state && currentWorkspace() === state
      && state.visit === job.visit && state.route === job.seq;
    if (!state || !owns()) return;
    const notices = state.node.querySelectorAll('#cashflowReadError');
    const candidates = notices.length === 1 ? notices[0].querySelectorAll('#retryCashflowRead')
      : notices.length === 0 && state.success ? state.node.querySelectorAll('.cashflow-head h1') : [];
    if (candidates.length !== 1) return;
    const target = /** @type {HTMLElement} */ (candidates[0]);
    if (!retryFocusUsable(target)) return;
    const added = target.matches('h1') && !target.hasAttribute('tabindex');
    if (added) target.setAttribute('tabindex', '-1');
    const restore = () => { if (added && target.getAttribute('tabindex') === '-1') target.removeAttribute('tabindex'); };
    job.attempting = target;
    try { target.focus({ preventScroll: true }); } catch { /* 拒焦不猜另一個操作。 */ }
    // focus 事件可同步開窗／轉焦／重讀；仍持焦的暫加屬性由離焦或移除收尾。
    if (added && target.isConnected && document.activeElement === target) {
      const observer = new MutationObserver(() => { if (!target.isConnected) release(); });
      const release = () => { target.removeEventListener('blur', release); observer.disconnect(); restore(); };
      target.addEventListener('blur', release, { once: true });
      observer.observe(document, { childList: true, subtree: true });
    } else restore();
    if (!owns() || document.activeElement !== target || !retryFocusUsable(target)) return;
  } finally { finishRetryFocus(job); }
}

// oldURL 能辨識「離開又立即返回」；當下 hash 相同並不代表仍是原次進頁。
window.addEventListener('hashchange', event => {
  if (cashflowVisit && new URL(event.oldURL).hash === cashflowVisit.hash && event.oldURL !== event.newURL) {
    cashflowVisit = null;
    renderedState = null;
    failedState = null;
  }
});

function visitIsCurrent(/** @type {CashflowVisit} */ visit) {
  return cashflowVisit === visit && visit.nav === currentNavSeq() && visit.hash === location.hash
    && visit.host === view() && visit.host.isConnected;
}

function currentWorkspace() {
  const state = renderedState || failedState;
  return state && visitIsCurrent(state.visit) && state.node.parentNode === state.visit.host
    && state.visit.host.querySelector('.cashflow-workspace') === state.node ? state : null;
}
/** 淨現金流說明視窗的註記：收入、支出、內轉、一次性各一條（放在同一個說明窗，內轉的口徑就不會散在別處）。 */
const NET_NOTES = /** @type {[string, string][]} */ ([
  ['收入', '列為「收入」的紀錄，例如薪資、股息或利息。自己的帳戶互相轉入的錢屬於內轉，不算收入。'],
  ['支出', '列為「支出」的紀錄，例如房租、生活費或繳信用卡帳單。刷卡消費另列在信用卡費頁，銀行實際扣繳卡費時才算這裡的支出，同一筆錢不會算兩次。'],
  ['內轉', '自己的帳戶之間移動資金，例如帳戶互轉、銀行與證券帳戶間的劃撥；不算收入也不算支出，也不影響淨現金流。上面「內轉」那一格的金額只計轉出：轉出 1 萬、另一個帳戶轉入 1 萬，只算 1 萬；舊紀錄或手動記帳看不出是轉出的，不計入這個金額。內轉明細則轉入、轉出都列。沒登記帳號的帳戶多半認不出來：轉過去的錢會算成支出，轉回來的會算成收入。'],
  ['一次性', '標成一次性的收入或支出（例如賣大東西、整修房子）另外列，不算在日常收支裡。'],
]);

/** 金流別（顯示/篩選用）：income/expense/transfer → 中文＋顏色 class。 @param {any} t */
function flowOf(t) {
  if (t.type === 'income') return { label: '收入', cls: 'pos', sign: '+' };
  if (t.type === 'transfer') return { label: '內轉', cls: 'muted', sign: '' };
  return { label: '支出', cls: 'neg', sign: '−' };
}

/** @param {string} message @param {CashflowWorkspace} state @param {number} generation @param {boolean} [allWidths] @param {RetryFocusJob|null} [focusJob] */
function showCashflowReadError(message, state, generation, allWidths = false, focusJob = null) {
  let notice = /** @type {HTMLElement|null} */ (state.node.querySelector('#cashflowReadError'));
  if (!notice) {
    notice = document.createElement('div');
    notice.id = 'cashflowReadError';
    notice.className = 'hint cashflow-desktop-only';
    notice.setAttribute('role', 'alert');
    state.node.insertBefore(notice, state.node.querySelector(':scope > .ov-board'));
  }
  // 這個失敗工作區若已無其他可見退路，後續重試或晚回確認不能再藏掉提示。
  if (allWidths) notice.classList.remove('cashflow-desktop-only');
  retryFocusMutation(focusJob, notice, () => {
    notice.innerHTML = `<span>${esc(message)}</span> <button type="button" class="btn-ghost" id="retryCashflowRead">重新讀取</button>`;
  });
  const button = /** @type {HTMLButtonElement} */ (notice.querySelector('#retryCashflowRead'));
  button.disabled = !!cashflowRead;
  button.onclick = () => {
    const seq = currentRouteSeq(), nav = currentNavSeq(), hash = location.hash;
    const canRead = () => currentWorkspace() === state && generation === renderGeneration && notice.isConnected
      && notice.parentNode === state.node && state.node.querySelector('#cashflowReadError') === notice
      && notice.querySelector('#retryCashflowRead') === button && !cashflowRead && !button.disabled
      && seq === currentRouteSeq() && nav === currentNavSeq() && hash === location.hash;
    if (!canRead()) return;
    const job = startRetryFocus(button, notice, state);
    if (job) {
      // 停用後的原生 blur 可能延後送達；先在自己的窄 scope 明確釋焦，不延長等待期豁免。
      job.blurScope = 'release';
      try { if (document.activeElement === button) button.blur(); }
      catch { finishRetryFocus(job); }
      finally { job.blurScope = ''; }
      if (!job.selfBlur || document.activeElement !== document.body || !retryFocusCurrent(job)) finishRetryFocus(job);
    }
    // blur 可同步開新讀取或換掉入口；焦點被接管不等於資料讀取資格也失效。
    if (!canRead()) { finishRetryFocus(job); return; }
    if (job) job.blurScope = 'disable';
    try { button.disabled = true; } finally { if (job) job.blurScope = ''; }
    // 寫入回應不代表每個欄位均成功；恢復只讀取，不保存表單送出 callback。
    renderCashflowPage(job);
  };
}

function pendingCashflowMessage(/** @type {CashflowWorkspace} */ state) {
  if (state.revision === editRevision) return '';
  return state.revision < unconfirmedRevision
    ? '部分欄位尚未確認儲存，請重新讀取後確認資料'
    : state.revision < uncertainBatchDeleteRevision
      ? '刪除結果尚未確認，請重新讀取後確認資料'
    : state.revision < deleteRevision
      ? (state.success ? '資料已刪除，畫面尚未更新' : '資料已刪除，暫時無法載入列表')
    : !state.success && state.revision < importRevision
      ? '資料已匯入，暫時無法載入列表'
    : '資料已儲存，畫面尚未更新';
}

/** 回應到達即淘汰舊快照；欄位核對失敗也可能已存入其他值。 @param {any} result @param {Record<string, any>} expected */
function registerCashflowWrite(result, expected) {
  editRevision++;
  const confirmed = !['summary', 'remark', 'oneOff'].some(key => Object.hasOwn(expected, key) && result?.[key] !== expected[key]);
  if (!confirmed) unconfirmedRevision = editRevision;
  showPendingCashflowWrite();
  return confirmed;
}

function showPendingCashflowWrite(/** @type {RetryFocusJob|null} */ focusJob = null) {
  const state = currentWorkspace();
  if (!state || state.revision === editRevision) return;
  const detail = state.error ? `。載入失敗：${state.error}` : '';
  // 非讀取終端的提示重建撤銷回焦，不把中途新鈕當成原入口。
  if (retryFocusJob !== focusJob) finishRetryFocus(retryFocusJob);
  showCashflowReadError(`${pendingCashflowMessage(state)}${detail}`, state, renderGeneration, false, focusJob);
}

/** @param {any} tx @param {HTMLElement} button @param {Element} row @param {CashflowWorkspace} state */
async function deleteCashflowRow(tx, button, row, state) {
  const id = tx.id;
  const original = () => currentWorkspace() === state && button.isConnected && row.parentElement === state.node.querySelector('tbody')
    && button.closest('tr') === row && state.node.contains(button)
    && [...state.node.querySelectorAll('[data-del]')].filter(node => /** @type {HTMLElement} */ (node).dataset.del === id).length === 1
    && button.dataset.del === id;
  if (!original() || cashflowDeletes.has(id)) return;
  if (tx.source === 'bank' && (bankBatchDeletes.has(tx.importBatch)
    || state.revision < (bankBatchResults.get(tx.importBatch)?.revision || 0))) { showPendingCashflowWrite(); return; }
  if (state.revision < (confirmedCashflowDeletes.get(id) || 0)) { showPendingCashflowWrite(); return; }
  const generation = renderGeneration, seq = currentRouteSeq(), modal = byId('modal-root');
  if (!modal) return;
  const unchanged = watchModalRoot();
  const owns = () => original() && generation === renderGeneration && seq === currentRouteSeq()
    && modal === byId('modal-root') && unchanged() && !modal.querySelector('.modal');
  if (!owns()) return;
  const operation = {};
  let accepted = 0;
  const canContinue = () => owns() && accepted === deleteSequence && !cashflowRead;
  // 原生確認可同步重入；鎖先於確認，但取消不淘汰別筆已接受的呈現作業。
  cashflowDeletes.set(id, operation);
  try {
    const name = `${flowOf(tx).label} ${money(tx.amount)}`;
    if (!window.confirm(`確定要刪除「${name}」嗎？此動作無法復原。`) || !owns()) return;
    accepted = ++deleteSequence;
    let result;
    try { result = await api('/transactions/' + id, { method: 'DELETE' }); }
    catch (e) { if (canContinue()) toast(e.message, true); return; }
    if (result?.ok !== true) { if (canContinue()) toast('更新失敗', true); return; }
    // 確認事實不依附原頁；先記修訂，才解除同 id 在途鎖。
    deleteRevision = ++editRevision;
    confirmedCashflowDeletes.set(id, deleteRevision);
    if (cashflowDeletes.get(id) === operation) cashflowDeletes.delete(id);
    showPendingCashflowWrite();
    if (!canContinue()) return;
    toast('已刪除');
    if (!canContinue()) return;
    // GET 的失敗由讀取恢復處理，不能退回 DELETE 的失敗或重送路徑。
    await renderCashflow();
  } finally {
    if (cashflowDeletes.get(id) === operation) cashflowDeletes.delete(id);
  }
}

export async function renderCashflow() {
  finishRetryFocus(retryFocusJob);
  return renderCashflowPage();
}

async function renderCashflowPage(/** @type {RetryFocusJob|null} */ focusJob = null) {
  try { return await readCashflowPage(focusJob); }
  finally { finishRetryFocus(focusJob); }
}

async function readCashflowPage(/** @type {RetryFocusJob|null} */ focusJob) {
  if (location.hash.replace(/^#/, '').split('?')[0] !== 'cashflow') return;
  // 從別頁帶來的月份寫在網址上（例如提醒的按鈕），只用一次就改回平常的網址：留著的話，他改看別的月份、去別頁再按上一頁，又會被帶回那個月
  const asked = monthInHash(location.hash);
  if (asked) { history.replaceState(history.state, '', '#cashflow'); keepNav(); }
  const host = view(), hash = location.hash, nav = currentNavSeq();
  if (!cashflowVisit || !visitIsCurrent(cashflowVisit)) {
    cashflowVisit = { host, hash, nav, asked };
    renderedState = null;
    failedState = null;
  }
  const visit = cashflowVisit;
  const dataRevision = editRevision;
  const seq = currentRouteSeq();
  const generation = ++renderGeneration;
  const flight = { visit, generation, seq };
  cashflowRead = flight;
  if (focusJob && !focusJob.done) { focusJob.flight = flight; focusJob.generation = generation; }
  const current = () => visitIsCurrent(visit) && seq === currentRouteSeq() && generation === renderGeneration;
  const workspace = currentWorkspace();
  if (current() && cashflowRead === flight && workspace?.visit === visit) {
    const notices = workspace.node.querySelectorAll('#cashflowReadError');
    const notice = notices.length === 1 ? notices[0] : null;
    const buttons = notice?.querySelectorAll('#retryCashflowRead');
    const button = /** @type {HTMLButtonElement|null} */ (buttons?.length === 1 ? buttons[0] : null);
    if (notice?.parentElement === workspace.node && button?.tagName === 'BUTTON'
      && button.type === 'button' && !button.disabled) button.disabled = true;
  }
  const saved = renderedState;
  const loading = host.querySelector('.loading');
  const detachedByRouter = saved && saved.route !== seq && saved.node.parentNode === null
    && loading && loading.parentNode === host && host.childNodes.length === 1;
  let responses;
  try {
    responses = await Promise.all([
      api('/transactions'), api('/accounts'), api('/categories'), api('/income-categories'), api('/transfer-subcategories'),
      api('/own-transfers').catch(() => [])]);   // 只是多問一句：這一份讀不到，收支照樣要看得到
  } catch (e) {
    if (cashflowRead === flight) cashflowRead = null;
    if (current()) {
      beginRetryFocusCommit(focusJob, flight);
      const restore = saved === renderedState && saved?.visit === visit && (currentWorkspace() === saved
        || (detachedByRouter && saved.node.parentNode === null && host.childNodes.length === 1 && host.firstChild === loading));
      if (restore) {
        if (saved.node.parentNode === null) retryFocusMutation(focusJob, host, () => host.replaceChildren(saved.node));
        saved.route = seq;
        saved.error = e.message;
        // 原生選單先改值才發出請求；失敗時，控制項與狀態須回到仍在畫面上的那份資料。
        monthFilter = saved.month; picking = false;
        flowFilter = saved.flow;
        Object.assign(listSort, saved.sort);
        ({ account: ledgerAccount, query: ledgerQuery, page: ledgerPage } = saved.ledger);
        byId('monthPick').value = monthFilter;
        byId('cfScope').value = flowFilter;
        byId('cfAccount').value = ledgerAccount;
        byId('cfAccount').classList.toggle('on', !!ledgerAccount);
        byId('cfSearch').value = ledgerQuery;
        const pending = pendingCashflowMessage(saved);
        const message = `${pending || '畫面暫時無法更新，以下是上次成功載入的內容'}。載入失敗：${e.message}`;
        showCashflowReadError(message, saved, generation, !!detachedByRouter, focusJob);
        if (!detachedByRouter) toast(message, true);
      } else {
        renderedState = null;
        retryFocusMutation(focusJob, host, () => {
          host.innerHTML = '<div class="cashflow-workspace"><div class="page-head cashflow-head"><h1>銀行收支</h1></div></div>';
        });
        failedState = { month: monthFilter, flow: flowFilter, sort: { ...listSort }, ledger: { account: ledgerAccount, query: ledgerQuery, page: ledgerPage }, nav, revision: readRevision,
          error: e.message, node: host.querySelector('.cashflow-workspace'), visit, route: seq, success: false };
        const pending = pendingCashflowMessage(failedState);
        showCashflowReadError(`${pending || '暫時無法載入銀行收支'}。載入失敗：${e.message}`, failedState, generation, true, focusJob);
      }
      completeRetryFocus(focusJob, flight, currentWorkspace());
    }
    return;
  }
  if (cashflowRead === flight) cashflowRead = null;
  if (!current()) return;
  const [allRaw, accounts, expTreeRes, incTreeRes, transferRes, ownRes] = responses, asks = Array.isArray(ownRes) ? ownRes : [];
  expTree = expTreeRes && typeof expTreeRes === 'object' ? expTreeRes : {};
  incTree = incTreeRes && typeof incTreeRes === 'object' ? incTreeRes : {};
  if (Array.isArray(transferRes) && transferRes.length) transferSubs = transferRes.map(s => s.label).filter(Boolean);
  const all = allRaw.filter(t => !isCardTx(t));   // 只吃現金流帳本
  const months = deriveMonths(all);
  const here = renderedNav === currentNavSeq();   // 這一趟已經畫過；沒畫過的，還沒畫出來的那個月是上一趟選的，不算
  // 網址帶月份來的，當作他剛選了那個月
  const next = followMonth(visit.asked || (here && picking ? monthFilter : monthPicked), here ? monthFilter : '', months, monthKey());
  // 沒有人選、自己換過去的也是換月：上個月找到一半的字、選的帳戶、翻到第幾頁都不留；網址帶月份來的，同一個月也不留，不然看不到整個月
  if (visit.asked || next.month !== monthFilter) { flowFilter = 'daily'; ledgerAccount = ''; ledgerQuery = ''; ledgerPage = 0; openRow = null; }
  visit.asked = '';
  ({ month: monthFilter, picked: monthPicked } = next);
  picking = false; renderedNav = currentNavSeq();
  const th = thBuilder(listSort);
  // 所選月份摘要（內轉不進收入/支出加總，只影響帳戶間流動——與後端 derive.computeCashflow 同口徑）
  const subs = Array.isArray(transferRes) ? transferRes : [];
  const summary = cashflowMonthSummary(all, monthFilter, subs);
  const periodLabel = cashflowPeriodLabel(monthFilter);
  const accountChoices = cashflowAccountChoices(summary.monthRows);
  // 換了月份，原本選的帳戶這個月可能沒有紀錄：退回全部，免得明細無故是空的
  if (ledgerAccount && !accountChoices.some(choice => choice.value === ledgerAccount)) ledgerAccount = '';
  ledgerData = { monthRows: summary.monthRows, subs, all, everything: allRaw, accounts, dataRevision, periodLabel };
  const ledger = { account: ledgerAccount, query: ledgerQuery, page: ledgerPage };

  // 在換掉 DOM 前才取焦點，避免等待資料期間使用者已移到別處卻被拉回。
  const active = document.activeElement;
  const focusedControl = active instanceof HTMLElement && view().contains(active)
    && active.matches('#monthPick, #cfPrev, #cfNext, #cfScope, #cfAccount, #cfSearch, #cfNetInfo, #cfOwn, #cfBack, .cf-sum [data-flow]')
    ? active : null;
  // 打字中的搜尋框也算：重畫後游標放回原位（不用 HTMLInputElement：測試環境只掛了 HTMLElement）
  // 說明鈕沿用同一顆：開著的說明窗關掉時要把焦點還給它，重畫換成新的一顆就還不回去
  const infoButton = view().querySelector('#cfNetInfo');
  const caret = active instanceof HTMLElement && active.id === 'cfSearch' ? /** @type {HTMLInputElement} */ (active).selectionStart : null;

  beginRetryFocusCommit(focusJob, flight);
  retryFocusMutation(focusJob, host, () => {
  view().innerHTML = `
    <div class="cashflow-workspace ov">
      <div class="page-head cashflow-head cf-head">
        <div class="cf-title"><h1>銀行收支</h1>${monthPickerHtml(months, monthFilter)}</div>
        <div class="page-actions">
          ${all.some(t => t.source === 'bank') ? `<button type="button" class="cf-quiet" id="bankBatches">${icon('history', 16)}匯入紀錄</button>` : ''}
          <button type="button" class="btn-ghost cf-outline" id="uploadBank">${icon('upload', 16)}上傳對帳單</button>
          <button type="button" class="btn" id="addCf">${icon('plus', 16)}記一筆</button>
        </div>
      </div>
      <div class="ov-board" style="--track:${TRACK}">
        ${ownCardHtml(asks)}${summaryCardHtml(summary, periodLabel)}
        <section class="ov-card cashflow-ledger-section cf-led" aria-label="銀行收支列表">
          <div class="cf-led-head">
            <h2 id="cashflow-ledger-title">交易明細<span class="cf-count" aria-live="polite"></span></h2>
            <div class="cf-filters">
              <select id="cfScope" class="${flowFilter === 'daily' ? '' : 'on'}" aria-label="交易範圍">${CASHFLOW_SCOPES.map(([value, label]) => `<option value="${value}"${value === flowFilter ? ' selected' : ''}>${label}</option>`).join('')}</select>
              <select id="cfAccount" class="${ledgerAccount ? 'on' : ''}" aria-label="銀行帳戶"><option value="">全部帳戶</option>${accountChoices.map(choice => `<option value="${esc(choice.value)}"${choice.value === ledgerAccount ? ' selected' : ''}>${esc(choice.label)}</option>`).join('')}</select>
              <label class="cf-search">${icon('search', 16)}<input id="cfSearch" type="search" placeholder="搜尋摘要、備註" aria-label="搜尋交易" autocomplete="off" value="${esc(ledgerQuery)}"></label>
            </div>
          </div>
          <div class="cf-led-body">${ledgerBodyHtml(th, flowFilter, listSort, ledger)}</div>
        </section>
      </div>
    </div>
  `;
  });
  ledgerPage = ledger.page;   // 頁碼超出範圍時 ledgerBodyHtml 已拉回最後一頁

  if (infoButton) byId('cfNetInfo')?.replaceWith(infoButton);
  byId('addCf').onclick = () => openCashflowForm(null, accounts);
  byId('uploadBank').onclick = () => openBankUpload();
  { const bb = byId('bankBatches'); if (bb) bb.onclick = () => openBankBatchManager(bb); }
  byId('cfNetInfo').onclick = () => openNetInfo(summary, periodLabel);
  { const own = byId('cfOwn'); if (own) own.onclick = () => openOwnAsks(asks); }
  const goMonth = (/** @type {string} */ month) => {
    if (!month) return;
    monthFilter = month; picking = true;
    // 換月回到日常、全部帳戶、第 1 頁（參考包「月份選擇器」那一列）
    flowFilter = 'daily'; ledgerAccount = ''; ledgerQuery = ''; ledgerPage = 0; openRow = null;
    renderCashflow();
  };
  byId('monthPick').onchange = (e) => goMonth(/** @type {HTMLSelectElement} */ (e.target).value);
  for (const id of ['cfPrev', 'cfNext']) byId(id).onclick = () => goMonth(byId(id).dataset.month || '');
  // 摘要上的收入、支出、內轉、一次性：點了只看那一種、清掉帳戶與搜尋；再點同一個回到日常
  view().querySelectorAll('.cf-sum [data-flow]').forEach(b => /** @type {HTMLElement} */ (b).onclick = () => {
    const flow = /** @type {HTMLElement} */ (b).dataset.flow || 'daily';
    flowFilter = flowFilter === flow ? 'daily' : flow;
    ledgerAccount = ''; ledgerQuery = ''; ledgerPage = 0; openRow = null;
    renderCashflow();
  });
  // 用選單換範圍：帳戶與搜尋留著，從第 1 頁開始
  byId('cfScope').onchange = (e) => {
    flowFilter = /** @type {HTMLSelectElement} */ (e.target).value; ledgerPage = 0; openRow = null;
    renderCashflow();
  };
  bindSortClicks(view(), listSort, () => { ledgerPage = 0; openRow = null; renderCashflow(); });
  renderedState = { month: monthFilter, flow: flowFilter, sort: { ...listSort }, ledger: { ...ledger },
    nav, revision: dataRevision, error: '', node: host.querySelector('.cashflow-workspace'), visit, route: seq, success: true };
  failedState = null;
  readRevision = dataRevision;
  coverBankBatchResults('mainPending', dataRevision);
  for (const [id, revision] of confirmedCashflowDeletes) {
    if (revision <= dataRevision) confirmedCashflowDeletes.delete(id);
  }
  const state = renderedState;
  byId('cfAccount').onchange = (e) => {
    const account = /** @type {HTMLSelectElement} */ (e.target).value;
    /** @type {HTMLElement} */ (e.target).classList.toggle('on', !!account);
    localLedger(state, { account, page: 0 });
  };
  byId('cfSearch').oninput = (e) => localLedger(state, { query: /** @type {HTMLInputElement} */ (e.target).value, page: 0 });
  bindLedger(state);
  if (focusedControl) {
    const replacement = focusedControl.id ? byId(focusedControl.id)
      : [...view().querySelectorAll('.cf-sum [data-flow]')].find(el => /** @type {HTMLElement} */ (el).dataset.flow === focusedControl.dataset.flow);
    replacement?.focus({ preventScroll: true });
    if (caret !== null && replacement?.id === 'cfSearch') /** @type {HTMLInputElement} */ (replacement).setSelectionRange(caret, caret);
  }
  // 讀取開始後才確認的寫入，可能尚未包含在這份回覆裡。
  showPendingCashflowWrite(focusJob);
  completeRetryFocus(focusJob, flight, renderedState);
}

/** 前後月只在有紀錄的月份之間走，跟選單列出的月份一致。 @param {string[]} months 新→舊 @param {string} cur */
function monthPickerHtml(months, cur) {
  const list = months.length ? months : [cur], at = months.indexOf(cur);
  const older = at >= 0 && at < months.length - 1 ? months[at + 1] : '', newer = at > 0 ? months[at - 1] : '';
  const step = (/** @type {string} */ id, /** @type {string} */ to, /** @type {string} */ label, /** @type {string} */ ic) =>
    `<button type="button" class="cf-step" id="${id}" aria-label="${label}"${to ? ` data-month="${esc(to)}"` : ' disabled'}>${icon(ic, 18)}</button>`;
  return `<div class="cf-month" role="group" aria-label="收支月份">${step('cfPrev', older, '上一個有紀錄的月份', 'chevron-left')}<select id="monthPick" aria-label="月份">${list.map(month => `<option value="${esc(month)}"${month === cur ? ' selected' : ''}>${esc(cashflowPeriodLabel(month))}</option>`).join('')}</select>${step('cfNext', newer, '下一個有紀錄的月份', 'chevron-right')}</div>`;
}

/** 問「這是你登記的帳戶嗎？」（lib/own-transfers.js）；答完，這一頁重讀。沒有改成的也重讀，但是不說「資料已儲存」。 @param {any[]} asks @param {boolean} [again] 剛改的那一筆跟他之前的回答相反 */
const openOwnAsks = (asks, again) => openOverviewDialog('own', /** @type {any} */ ({}), () => { registerCashflowWrite({}, {}); renderCashflow(); }, { asks, again, reread: renderCashflow });

/** 有幾筆可能是在他登記的帳戶之間轉的：放在最上面，都答完就不見。 @param {{rows:any[]}[]} asks */
const ownCardHtml = (asks) => asks.length ? `<section class="ov-card cf-own" aria-label="可能是自己帳戶之間轉的錢">
          <p>有 <b>${asks.reduce((count, q) => count + q.rows.filter(row => !row.moved).length, 0)} 筆</b>錢，可能是在你登記的帳戶之間轉的，現在算成支出或收入。</p>
          <button type="button" class="btn-ghost cf-outline" id="cfOwn" aria-haspopup="dialog">看清單</button>
        </section>
        ` : '';

/** @param {ReturnType<typeof cashflowMonthSummary>} summary @param {string} periodLabel */
function summaryCardHtml({ income, expense, transfer, net, oneOff, dailyCount, monthRows }, periodLabel) {
  const has = dailyCount > 0, top = Math.max(income, expense);
  const pressed = (/** @type {string} */ flow) => `data-flow="${flow}" aria-pressed="${flowFilter === flow}"`;
  const bar = (/** @type {'income'|'expense'} */ flow, /** @type {string} */ label, /** @type {number} */ value, /** @type {string} */ ic) =>
    `<button type="button" class="cf-bar ${flow}" ${pressed(flow)} aria-label="${label}${has ? ` ${money(value)}` : '：沒有紀錄'}，${flowFilter === flow ? '回到日常收支' : `只看${label}明細`}">
      <span class="cf-dot">${icon(ic, 18)}</span><b>${label}</b><span class="cf-track"><i style="width:${top > 0 ? value / top * 100 : 0}%"></i></span><span class="cf-amt">${has ? big(wan(value)) : '—'}</span></button>`;
  const moved = monthRows.some(t => t.type === 'transfer');
  return `<section class="ov-card cashflow-summary cf-sum" aria-label="${esc(periodLabel)}銀行收支摘要">
        <div class="cf-sum-top">
          <div class="cf-net">
            <h2 class="ov-lab">日常淨現金流<button type="button" class="cf-info" id="cfNetInfo" aria-haspopup="dialog" aria-label="日常淨現金流的精確金額與算法">${icon('info', 18)}</button></h2>
            <p class="ov-v${has && net < 0 ? ' neg' : has && net > 0 ? ' pos' : ''}">${has ? big(signed(net, wan)) : '—'}</p>
            <p class="ov-sub">${esc(cashflowCoverageText({ dailyCount, income, expense, net }, money))}</p>
          </div>
          <div class="cf-bars">${bar('income', '收入', income, 'arrow-down-left')}${bar('expense', '支出', expense, 'arrow-up-right')}</div>
        </div>
        <div class="cf-sum-foot">
          <span>未計入日常收支</span>
          <button type="button" class="cf-cell" ${pressed('transfer')} aria-label="內轉${moved ? ` ${money(transfer)}（只計轉出）` : '：沒有紀錄'}，${flowFilter === 'transfer' ? '回到日常收支' : '只看內轉明細'}"><b>內轉</b><small>只計轉出</small><span class="cf-amt">${moved ? big(wan(transfer)) : '—'}</span>${icon('chevron-right', 16)}</button>
          <button type="button" class="cf-cell" ${pressed('once')} aria-label="一次性收支 ${oneOff.count} 筆${oneOff.count ? `，淨額 ${oneOff.net > 0 ? '+' : ''}${money(oneOff.net)}` : ''}，${flowFilter === 'once' ? '回到日常收支' : '只看一次性明細'}"><b>一次性收支</b><small>${oneOff.count} 筆</small><span class="cf-amt">${oneOff.count ? big(signed(oneOff.net, wan)) : '—'}</span>${icon('chevron-right', 16)}</button>
        </div>
      </section>`;
}

/**
 * 明細：先篩選、再算筆數與小計、最後排序與分頁（參考包「交易清單」那一列）。
 * 範圍、排序、帳戶、搜尋與頁碼由呼叫端給：本機重畫要用畫面那一份的，不是還在讀取中的新選擇（見 localLedger）。
 * 頁碼超出範圍時拉回最後一頁，寫回 ledger.page。
 * @param {ReturnType<typeof thBuilder>} th @param {string} flow @param {{key:string, dir:string}} sort
 * @param {{account:string, query:string, page:number}} ledger
 */
function ledgerBodyHtml(th, flow, sort, ledger) {
  const data = ledgerData;
  if (!data) return '';
  const rows = cashflowLedgerRows(data.monthRows, { scope: flow, account: ledger.account, query: ledger.query });
  // 排序鍵跟著顯示文字，避免另存摘要後仍按帳單原文排序；沒有分類的支出照寫出來的字排。說明換掉以前先寫好分類：很早匯入的，認得出刷金融卡靠的是說明。
  const words = (/** @type {any} */ t) => { const [category, subcategory] = cashflowCategory(t); return { ...t, note: cashflowDescriptionLines(t).summary, category, subcategory }; };
  const sorted = sortRows(rows.map(words), sort);
  const { page, pages, start, end } = cashflowPage(sorted.length, ledger.page);
  ledger.page = page;
  const narrowed = !!ledger.account || !!ledger.query.trim(), scopeName = CASHFLOW_SCOPES.find(([value]) => value === flow)?.[1] || '日常收支';
  let scope = '';
  if (flow !== 'daily' || narrowed) {
    const sub = cashflowSubtotal(rows, flow, data.subs);
    const tone = sub.signed && sub.amount < 0 ? ' class="neg"' : sub.signed && sub.amount > 0 ? ' class="pos"' : '';
    scope = `<div class="cf-scope"><span>${rows.length ? `${sub.label}<b${tone}>${sub.signed && sub.amount > 0 ? '+' : ''}${money(sub.amount)}</b>` : esc(scopeName)}</span><button type="button" class="cf-back" id="cfBack">${flow === 'daily' ? '清除篩選' : '回到日常收支'}</button></div>`;
  }
  const empty = narrowed ? ['找不到符合條件的交易', '換個關鍵字或帳戶試試。']
    : data.monthRows.length ? [`這個月沒有${scopeName}紀錄`, '']
      : [`${data.periodLabel}尚無銀行收支`, '可用右上角「記一筆」手動新增，或上傳銀行對帳單。'];
  const numbers = Array.from({ length: pages }, (_, i) => i).filter(i => pages <= 5 || Math.abs(i - page) <= 2 || (page < 2 && i < 5) || (page > pages - 3 && i >= pages - 5));
  const pager = rows.length ? `<div class="cf-pager"><span>${start + 1}–${end} 筆，共 ${rows.length} 筆</span>${pages > 1 ? `<nav aria-label="明細分頁">
      <button type="button" data-page="${page - 1}" aria-label="上一頁"${page === 0 ? ' disabled' : ''}>${icon('chevron-left', 16)}</button>${numbers.map(i => `<button type="button" data-page="${i}" aria-label="第 ${i + 1} 頁"${i === page ? ' aria-current="page"' : ''}>${i + 1}</button>`).join('')}<button type="button" data-page="${page + 1}" aria-label="下一頁"${page === pages - 1 ? ' disabled' : ''}>${icon('chevron-right', 16)}</button></nav>` : ''}</div>` : '';
  return `${scope}<div class="tbl-wrap cashflow-ledger"><table class="cf-table">
      <colgroup><col class="c-day"><col class="c-note"><col class="c-acct"><col class="c-cat"><col class="c-amt"><col class="c-act"></colgroup>
      <thead><tr>${th('date', '日期')}${th('note', '摘要與備註')}${th('account', '銀行帳戶')}${th('category', '分類')}${th('amount', '金額（元）', 'num')}<th aria-label="動作"></th></tr></thead>
      <tbody>${sorted.slice(start, end).map(t => rowHtml(t, flow)).join('') || `<tr><td colspan="6" class="empty"><div class="cashflow-empty-state"><img src="assets/guide-return-neutral.webp" alt=""><div><strong>${esc(empty[0])}</strong>${empty[1] ? `<span>${esc(empty[1])}</span>` : ''}</div></div></td></tr>`}</tbody></table></div>${pager}`;
}

/** 一筆兩列：看得到的那一列，和點「⋯」才打開的完整內容與編輯、刪除。第二行沒有備註時顯示「—」（收支記帳與匯入契約「帳單原文摘要與備註分兩欄留底」）。 @param {any} t @param {string} flow */
function rowHtml(t, flow) {
  const f = flowOf(t), { summary, note } = cashflowDescriptionLines(t), id = esc(t.id), open = openRow === t.id, mark = cashflowCategoryMark(t);
  const text = (/** @type {unknown} */ v) => (typeof v === 'string' ? v : '');
  const category = cashflowCategory(t), account = nameOrBlank(t.account);
  const detail = [text(t.date).replaceAll('-', '/'), account, category.join(' / '), note].filter(Boolean).map(esc).join('<i>·</i>');
  return `<tr class="cf-row${open ? ' open' : ''}" data-row="${id}">
    <td class="nowrap cf-day">${esc(cashflowDateLabel(t.date))}</td>
    <td class="cashflow-description-cell"><div class="cf-name"><span class="cf-mark" style="--tone:${esc(mark.tone)}" aria-hidden="true">${icon(mark.icon, 18)}</span><div class="cf-note" title="${esc([summary, note].filter(Boolean).join('｜'))}"><span class="cf-note-summary">${esc(summary || '—')}</span><span class="cf-note-remark">${esc(note || '—')}</span></div></div></td>
    <td class="cashflow-account-cell" title="${esc(account)}">${esc(account || '—')}</td>
    <td class="cf-cat">${category.map(esc).join('<i>/</i>') || '—'}</td>
    <td class="num nowrap cf-amt ${f.cls}">${f.sign}${money(t.amount).replace(/ 元$/, '')}${isOneOff(t) && flow !== 'once' ? '<span class="cf-oneoff">一次性</span>' : ''}</td>
    <td class="cf-act"><button type="button" class="cf-more" data-more="${id}" aria-expanded="${open}" aria-controls="cf-more-${id}" aria-label="${open ? '收合' : '查看或編輯'}：${esc(summary || f.label)}">${icon(open ? 'chevron-up' : 'more', 18)}</button></td>
  </tr>
  <tr class="cf-detail" id="cf-more-${id}"${open ? '' : ' hidden'}><td colspan="6"><div><span>${detail}</span><div class="row-actions"><button type="button" class="btn-link btn-sm" data-edit="${esc(t.id)}">${icon('edit', 15)}編輯</button><button type="button" class="btn-danger btn-sm" data-del="${esc(t.id)}">${icon('trash', 15)}刪除</button></div></div></td></tr>`;
}

/**
 * 搜尋、帳戶、翻頁、日常收支的「清除篩選」：先改這份畫面自己的條件（state.ledger），用同一份資料重畫明細，不重新讀取。
 * 模組變數是「下一次讀取要用的條件」：換月、主卡捷徑、回到日常收支在讀取前就把它清空，換範圍、排序在讀取前就換成新選擇，
 * 那時舊畫面還能操作。重畫只看 state，模組變數只在跟這份畫面原本一致的那幾格才跟著改；
 * 否則讀取失敗回復時，選單、明細、筆數與合計會分屬兩份條件（#813 r1 與掃描第 1 點都實測過）。
 * @param {CashflowWorkspace} state @param {Partial<CashflowWorkspace['ledger']>} change
 */
function localLedger(state, change) {
  if (currentWorkspace() !== state || !state.success) return;
  const before = state.ledger;
  state.ledger = { ...before, ...change };
  openRow = null;
  repaintLedger(state);
  if (ledgerAccount === before.account) ledgerAccount = state.ledger.account;
  if (ledgerQuery === before.query) ledgerQuery = state.ledger.query;
  if (ledgerPage === before.page) ledgerPage = state.ledger.page;
}

/** 用這份畫面載入時的範圍、排序與 state.ledger 重畫明細區；畫面已經換成別份就不動。 @param {CashflowWorkspace} state */
function repaintLedger(state) {
  if (currentWorkspace() !== state || !state.success) return;
  const body = /** @type {HTMLElement|null} */ (state.node.querySelector('.cf-led-body'));
  if (!body) return;
  body.innerHTML = ledgerBodyHtml(thBuilder(state.sort), state.flow, state.sort, state.ledger);
  bindLedger(state);
}

/** @param {CashflowWorkspace} state */
function bindLedger(state) {
  const data = ledgerData, node = state.node;
  if (!data) return;
  const count = node.querySelector('.cf-count');
  if (count) count.textContent = `${cashflowLedgerRows(data.monthRows, { scope: state.flow, account: state.ledger.account, query: state.ledger.query }).length} 筆`;
  bindSortClicks(/** @type {HTMLElement} */ (node.querySelector('.cf-led-body')), listSort, () => { ledgerPage = 0; openRow = null; renderCashflow(); });
  const back = byId('cfBack');
  if (back) back.onclick = () => {
    // 範圍本來就是日常收支：只是把帳戶與搜尋清空，手上的資料就夠畫，不必重新讀（讀取失敗時也清得掉）
    if (state.flow === 'daily') {
      const account = /** @type {HTMLSelectElement} */ (node.querySelector('#cfAccount'));
      account.value = ''; account.classList.remove('on');
      /** @type {HTMLInputElement} */ (node.querySelector('#cfSearch')).value = '';
      return localLedger(state, { account: '', query: '', page: 0 });
    }
    flowFilter = 'daily'; ledgerAccount = ''; ledgerQuery = ''; ledgerPage = 0; openRow = null; renderCashflow();
  };
  node.querySelectorAll('.cf-pager [data-page]').forEach(b => /** @type {HTMLElement} */ (b).onclick = () => {
    localLedger(state, { page: Number(/** @type {HTMLElement} */ (b).dataset.page) });
    /** @type {HTMLElement|null} */ (node.querySelector('.cf-pager [aria-current="page"]'))?.focus({ preventScroll: true });
  });
  const toggle = (/** @type {string} */ id) => {
    const row = [...node.querySelectorAll('tr.cf-row')].find(tr => /** @type {HTMLElement} */ (tr).dataset.row === id);
    const more = /** @type {HTMLElement|null} */ (row?.querySelector('.cf-more') || null), detail = row?.nextElementSibling;
    if (!row || !more || !(detail instanceof HTMLElement) || !detail.classList.contains('cf-detail')) return;
    // 開著哪一列以畫面為準：讀取前 openRow 已清空，在途或讀取失敗後舊畫面仍可能開著一列，照變數判斷會點兩次才收合、或兩列同時開著。
    const wasOpen = row.classList.contains('open');
    node.querySelectorAll('tr.cf-row.open').forEach(tr => { if (tr !== row) setOpen(/** @type {HTMLElement} */ (tr), false); });
    setOpen(/** @type {HTMLElement} */ (row), !wasOpen);
    openRow = wasOpen ? null : id;
  };
  node.querySelectorAll('tr.cf-row').forEach(tr => /** @type {HTMLElement} */ (tr).onclick = (e) => {
    // 點到同一列裡的按鈕（「⋯」）由按鈕自己處理，不重複切換。看事件走過的路，不從 e.target 往上找：
    // 按鈕自己處理時會換掉圖示，點在圖示上的那個 e.target 已經不在畫面裡，往上找不到按鈕
    if (e.composedPath().some(x => x instanceof HTMLElement && x.matches('button, a, input, select'))) return;
    toggle(/** @type {HTMLElement} */ (tr).dataset.row || '');
  });
  node.querySelectorAll('.cf-more').forEach(b => /** @type {HTMLElement} */ (b).onclick = () => toggle(/** @type {HTMLElement} */ (b).dataset.more || ''));
  node.querySelectorAll('[data-edit]').forEach(b => /** @type {HTMLElement} */ (b).onclick = () => openCashflowForm(data.all.find(t => t.id === /** @type {HTMLElement} */ (b).dataset.edit), data.accounts, data.all, data.dataRevision, data.everything));
  node.querySelectorAll('[data-del]').forEach(b => {
    const button = /** @type {HTMLElement} */ (b), row = button.closest('tr');
    const tx = data.all.find(item => item.id === button.dataset.del);
    button.onclick = () => { if (tx && row && data.all.filter(item => item.id === tx.id).length === 1) return deleteCashflowRow(tx, button, row, state); };
  });
}

/** @param {HTMLElement} row @param {boolean} open */
function setOpen(row, open) {
  const more = row.querySelector('.cf-more'), detail = row.nextElementSibling;
  row.classList.toggle('open', open);
  if (detail instanceof HTMLElement) detail.hidden = !open;
  if (more) {
    more.setAttribute('aria-expanded', String(open));
    more.setAttribute('aria-label', `${open ? '收合' : '查看或編輯'}${(more.getAttribute('aria-label') || '').replace(/^[^：]*/, '')}`);
    more.innerHTML = icon(open ? 'chevron-up' : 'more', 18);
  }
}

/** 主卡標題旁的 ⓘ：選的這段期間，日常收入、支出、淨額用元看，一次性另外列；口徑說明照這一頁自己的四條。
 * 跟總覽的說明視窗同一套（overview-dialogs.js 的 daily），只讀不寫。
 * @param {ReturnType<typeof cashflowMonthSummary>} summary @param {string} periodLabel */
function openNetInfo({ income, expense, net, dailyCount, oneOff }, periodLabel) {
  openOverviewDialog('daily', /** @type {any} */ ({}), () => {}, { daily: { income, expense, net, dailyCount, oneOff, label: periodLabel }, notes: NET_NOTES });
}

// 銀行帳戶下拉＝資產配置的現金帳戶（三層重構：收支的帳戶與帳戶明細連動）＋保留現有值。
/** @param {any[]} accounts @param {string=} current */
function accountOptions(accounts, current) {
  const names = (accounts || []).map(a => nameOrBlank(a.name)).filter(Boolean);   // 讀不出來的、存成物件的沒有字可選
  const uniq = [...new Set(names)], now = nameOrBlank(current);   // 名稱可能存成數字，交易上寫的是字：都變成字再比，才不會同一個列兩次
  if (now && !uniq.includes(now)) uniq.unshift(now);
  return [{ value: '', label: '（不指定）' }, ...uniq.map(n => ({ value: n, label: n }))];
}

/** 依金流別回傳分類選單來源。 @param {string} flow */
function parentsForFlow(flow) {
  if (flow === 'income') return Object.keys(incTree);
  if (flow === 'transfer') return ['內轉'];
  return Object.keys(expTree);
}
/** 依金流別＋分類回傳子類 <option>s（含不分子類）。 @param {string} flow @param {string} parent @param {string} cur */
function subOptionsFor(flow, parent, cur = '') {
  let subs;
  if (flow === 'transfer') subs = transferSubs;
  else if (flow === 'income') subs = (Object.hasOwn(incTree, parent) && incTree[parent]) || [];
  else subs = (Object.hasOwn(expTree, parent) && expTree[parent]) || [];
  // 內轉一般要選子分類；但「刪掉某內轉子分類後既有交易會變空白」是合法狀態（對抗審查 2026-07-21）——
  // 現值是空白或不在清單內時要放行空白，否則編輯這種交易會被 <select> 默默選成第一項而改錯。
  const allowBlank = flow !== 'transfer' || cur === '' || !subs.includes(cur);
  // 「保留清單外的現值」與拼 <option> 都交給 form-options.js（#409 自審：原本三個檔各抄一份，
  // transactions.js 那份漏了保留 ⇒ 收成一份，漏掉只可能發生在有考題的那一處）。
  return subcategoryOptionsHtml([...(allowBlank ? [''] : []), ...subs], cur);
}

// ---- 上傳銀行對帳單（三層重構 stage 2：概要區→更新/建立帳戶餘額）----
// fileToBase64 已歸戶 file-util.js（系統優化 U1）
// 上傳窗的連點鎖＝模組層級（不掛在按鈕元素上：換月份或明細範圍會同路由重繪整頁、
// 換掉 #uploadBank 元素，掛在元素上的鎖會跟著蒸發——審查 r3 實測兩顆新舊按鈕各開一窗）。
let bankUploadBusy = false;

function openBankUpload() {
  // 為什麼開窗前要先問模式、為什麼有連點鎖與切頁作廢＝runBankUpload／bankUploadGate 的註解
  // （cashflow-model.js）。這裡只把真的鎖、真的把關、真的開窗接進那個編排函式——
  // 開窗前時序的考題都打得到 model 那一份，這裡的形狀由接線題掃；表單內容仍歸本檔。
  return runBankUpload({
    busy: { get: () => bankUploadBusy, set: (v) => { bankUploadBusy = v; } },
    watchModal: watchModalRoot,   // r16：問 /mode 期間使用者關掉這窗、改開別的窗＝晚回來的上傳窗不可蓋掉它
    gate: () => bankUploadGate({
      fetchMode: () => api('/mode'), withTimeout: defaultWithTimeout,
      timeoutMs: MODE_TIMEOUT_MS, navSeq: currentNavSeq,
    }),
    openUploadForm: (label) => {
      let file = null;
      // ⚠️ preview／remember 都有 await，回來時使用者可能已換頁（r3#2/r4：把關只顧了「問 /mode」那段）。
      //   存下開窗當下的**換頁**序號，**每個後續窗（預覽窗／密碼窗）都經 openWhenOnPage 排程**——排程當下與
      //   callback 執行當下都核對序號，序號變了＝這些窗不屬於眼前畫面，一個都不開。
      // ⚠️⚠️ 這裡必須是 currentNavSeq（換頁）**不是** currentRouteSeq（重繪）——r9 抓到的真實 bug：
      //   開機的報價更新／自動快照／帳戶對齊會在**同一頁**呼叫 router()，routeSeq 就前進了。
      //   接成 routeSeq 時 onPage() 變 false，密碼窗**靜靜不開**：使用者上傳完加密帳單，畫面什麼都沒發生。
      const seq0 = currentNavSeq();
      const onPage = () => seq0 === currentNavSeq();
      // 第二窗（P0.5）：已存密碼池全敗（後端回 code:'pdf_password'）才開——密碼欄＋「記住」勾選
      //（預設不勾＝使用者拍板）。label＝把關挑出的模式分流告知句（單一住所 cashflow-model.js）。
      // 第三窗（P1b-2）：內建範本認不得這份版面（後端 code:'bank_unrecognized'）才開。
      // ⚠️ 同意窗開的時候**每一次都問、不記住同意**（2026-08-13 起窗只在 aiAskBeforeSend 打開時出現，
      //    預設不問直接送）＝這裡不寫任何持久化，也不快取答案。
      // ⚠️ `pw` 必須一路帶進來：AI 路線自己會再抽一次字，沒帶密碼＝加密帳單打不開→回 pdf_password→
      //    前端又跳密碼窗＝無限迴圈。

  /** 送 AI 之前要不要先問？判準住 ai-consent.js；⚠️ **設定讀不到就當成「要問」**——
   *  那時我們不知道使用者選了什麼，而猜錯的代價是「沒問就把帳單送出去、還花了錢」。 */
  const askBeforeSendAi = async () => {
    try { return shouldAskBeforeSend(await api('/settings')); } catch { return true; }
  };
  /** 直接送 AI 解讀（不開同意窗）。⚠️ 刻意留在**上傳表單的 onSubmit 裡** await：
   *  送出鈕的「正在上傳…請稍候」會一路顯示到預覽窗開起來，不需要另外吐 toast。 */
  /** 串流版預覽（2026-08-18）：body 帶 stream:true → 後端逐階段推代碼 → progressText 翻成句子。
   * ⚠️ 沒有 setProgress（例如呼叫端不是表單）＝照樣走串流、只是不顯示，結果與錯誤契約完全相同。
   * ⚠️ 進度句只在**收到後端 frame** 時才更新——這裡沒有任何計時器／預設清單（假進度禁令）。 */
  const previewWithProgress = (/** @type {any} */ bodyArgs, /** @type {((t:string)=>void)|undefined} */ setProgress) =>
    apiStream('/bank-statement/preview', { ...previewBody(bodyArgs), stream: true }, (f) => { const t = progressText(f); if (t && setProgress) setProgress(t); });

  const sendToAi = async (/** @type {string} */ b64, /** @type {string} */ pw,
    /** @type {() => boolean} */ onPage, /** @type {() => boolean} */ canOpenNext,
    /** @type {((t:string)=>void)|undefined} */ setProgress) => {
    // ⚠️ r1#1：呼叫端在 await「要不要先問」設定的期間，使用者可能已關窗、切頁、或彈窗被接管
    //    ——那時**連請求都不可以發**（發了就把帳單送出去、花他的錢，canOpenNext 只擋得住
    //    預覽窗、擋不住已出門的請求）。放在函式第一行＝兩條呼叫路與未來新增的都自動受保護。
    if (!canOpenNext()) return;
    try {
      const r = await previewWithProgress({ data: b64, password: pw, useAi: true }, setProgress);
      openWhenOnPage(canOpenNext, () => showBankPreview(r, b64, pw, onPage));
    } catch (e) {
      throw new Error(aiErrorText(/** @type {any} */ (e).code, /** @type {any} */ (e).message), { cause: e });
    }
  };

  const openAiConsentWindow = (/** @type {string} */ b64, /** @type {string} */ pw, /** @type {string} */ fileName) => openForm({
        title: AI_CONSENT_TITLE,
        fields: [],
        bodyHtml: aiConsentBodyHtml({ fileName }),
        submitLabel: AI_CONSENT_SUBMIT_LABEL,
        busyLabel: AI_CONSENT_BUSY_LABEL,   // 鈕上的字（AI 要跑 5–6 秒，只變灰看起來像當掉）
        onSubmit: async (/** @type {any} */ _data, /** @type {any} */ ctx) => {
          const canOpenNext = () => onPage() && ctx.owns.handoff();
          try {
            const r = await previewWithProgress({ data: b64, password: pw, useAi: true }, ctx?.setProgress);
            openWhenOnPage(canOpenNext, () => showBankPreview(r, b64, pw, onPage));
          } catch (e) {
            // 錯誤碼→白話（含「下一步」）的唯一住所在 ai-consent.js；openForm 的 catch 會 toast 並留窗重試
            throw new Error(aiErrorText(/** @type {any} */ (e).code, /** @type {any} */ (e).message), { cause: e });   // 保留原因鏈（專案 lint 規則）：除錯時追得回後端的 ai_* code
          }
        },
      });
      const openPasswordWindow = (/** @type {string} */ b64, /** @type {string} */ fileName) => openForm({
        title: '這份對帳單需要密碼',
        fields: [
          { key: 'password', label, type: 'password', full: true, placeholder: '通常是身分證字號' },
          { key: 'remember', label: REMEMBER_PW_LABEL, type: 'checkbox', full: true },
        ],
        onSubmit: async (/** @type {any} */ data, /** @type {any} */ ctx) => {
          // r18/r21：排下一窗的判準＝還在同一頁**且**（還沒關窗／或這次是送出成功的交棒）——
          //   使用者按取消也是「自己關的」，但那是撤銷、不放行。
          const canOpenNext = () => onPage() && ctx.owns.handoff();
          const pw = data.password || '';
          /** @type {any} */ let r;
          try {
            r = await previewWithProgress({ data: b64, password: pw }, ctx?.setProgress);
          } catch (e) {
            // 密碼對了、但範本認不得這個版面＝可以問要不要送 AI（加密帳單也走得到這條路）
            if (!shouldOfferAi(e)) throw e;
            if (await askBeforeSendAi()) {   // 設定頁打開了「送出前先問我」
              if (runAiFallback({ err: e, canOpenNext, openConsent: () => openAiConsentWindow(b64, pw, fileName) }) === 'rethrow') throw e;
              return;
            }
            await sendToAi(b64, pw, onPage, canOpenNext, ctx?.setProgress);   // 預設：直接送（William 2026-08-13）
            return;
          }
          // 預覽成功才記（記一個開不了檔的密碼沒有意義）；記不進去不擋匯入、只提示
          if (data.remember && pw) {
            try { await api('/statement/password/remember', { method: 'POST', body: { password: pw } }); }
            catch { if (onPage()) toast('密碼記不進去（匯入不受影響），可稍後再試', true); }
          }
          openWhenOnPage(canOpenNext, () => showBankPreview(r, b64, pw, onPage));   // 待 openForm 清空 modal-root 後再開；切頁／被接管都作廢
        },
      });
      openForm({
        title: '上傳銀行對帳單',
        submitLabel: BANK_UPLOAD_SUBMIT_LABEL,
        busyLabel: BANK_UPLOAD_BUSY_LABEL,
        fields: [
          { key: 'file', label: BANK_UPLOAD_FILE_LABEL, type: 'file', full: true },
        ],
        onMount: (/** @type {any} */ root) => {
          const inp = root.querySelector('#f_file');
          if (inp) { inp.accept = '.pdf,application/pdf'; inp.onchange = () => { file = inp.files?.[0] || null; }; }
        },
        onSubmit: async (/** @type {any} */ _data, /** @type {any} */ ctx) => {
          if (!file) throw new Error('請先選擇對帳單 PDF');
          const canOpenNext = () => onPage() && ctx.owns.handoff();   // r18：同上
          // ⚠️ 不可變快照（r1#1）：`file` 是 onchange 會改寫的外層變數——等 await 期間使用者還能改選別的檔案，
          //    之後任何 `file?.name` 讀到的就是新那份，同意窗會顯示 B 而實際送出 A（使用者沒對 A 同意過）。
          //    往下三條路（預覽／密碼窗／同意窗）一律只認這一份快照。
          const snap = snapshotUpload(file);
          if (!snap) throw new Error('請先選擇對帳單 PDF');
          const b64 = await fileToBase64(snap.file);
          try {
            // P0.5：先不帶密碼＝後端自動試統一密碼池（''→各卡→記住的）；多數情況一發就過、全程免輸入
            const r = await previewWithProgress({ data: b64 }, ctx?.setProgress);   // 串流：後端逐階段推、收到才寫（不做假動畫）
            openWhenOnPage(canOpenNext, () => showBankPreview(r, b64, '', onPage));   // 待 modal-root 清空後再開；切頁／被接管都作廢
          } catch (e) {
            if (/** @type {any} */ (e).code === 'pdf_password') { openWhenOnPage(canOpenNext, () => openPasswordWindow(b64, snap.fileName)); return; }   // 池全敗＝跳密碼窗（切頁／被接管都作廢）
            // 範本認不得＝**只排同意窗、不吐原錯誤**（William 2026-08-12：那句紅字是多餘的——同意窗第一行
            // 已經說了「範本認不得這個版面」，而且它還寫死單一銀行名。判準與競態防線都在 runAiFallback；
            // 其他錯誤照舊 toast＋留窗重試）
            if (!shouldOfferAi(e)) throw e;
            if (await askBeforeSendAi()) {
              if (runAiFallback({ err: e, canOpenNext, openConsent: () => openAiConsentWindow(b64, '', snap.fileName) }) === 'rethrow') throw e;
              return;
            }
            await sendToAi(b64, '', onPage, canOpenNext, ctx?.setProgress);
          }
        }
      });
    },
  });
}

const ACTION_LABEL = { update: '更新餘額', create: '新建帳戶', 'skip-stale': '跳過（帳單同期或較舊）', unsupported: '跳過（不支援幣別）', blocked: '無法更新（讀不到參考日）', 'mature-zero': '定存已到期 → 餘額歸零', ambiguous: '不動（認不出是哪一個帳戶：同末碼有多個、或登記的遮罩帳號與帳單印的完整帳號對不起來——請到「銀行帳戶」頁把帳號補完整再匯；已經補完整還是這樣，就在那一頁直接改餘額）' };
/** @param {any} r 預覽結果 @param {string} b64 @param {string} pw */
function showBankPreview(r, b64, pw, onPage = () => true) {
  const rows = r.rows || [];
  const tx = r.transactions || { rows: [], counts: {} };
  const c = tx.counts || {};
  // 交易明細預覽（**全部即將匯入的筆數**，William 2026-08-12：只給前 12 筆看不出這次會匯入什麼；
  // 表格自帶捲動，筆數多也不會把窗撐爆）。已匯入過的重複筆不列（它們不會再進帳本），只在上面計數。
  const flowCls = (/** @type {string} */ t) => t === 'income' ? 'pos' : t === 'transfer' ? 'muted' : 'neg';
  // ⚠️ **外幣也要排除**（r1#2）：正式匯入對非 TWD 直接跳過（bank-import 的 importBankTxToDb），
  //    把它算進「會匯入的全部內容」＝畫面說會進 N 筆、實際只進 N−外幣筆數，使用者會以為漏記。
  const previewTx = (tx.rows || []).filter((/** @type {any} */ x) => !x.duplicate && !x.foreign);
  const body = `
    ${r.blocked ? bankBlockedWarningHtml() : ''}
    ${accountQuestionsHtml(r.questions, { esc, money: moneyCur })}
    <div class="section-title" style="margin-top:0">帳戶餘額</div>
    <div class="tbl-wrap"><table><thead><tr><th>帳戶</th><th>幣別</th><th class="num">帳單餘額</th><th class="num">目前餘額</th><th>動作</th></tr></thead>
    <tbody>${rows.map((/** @type {any} */ x) => `<tr>
      <td>${esc(x.matchedName || x.label || '')}<span class="muted">・末${esc(x.suffix)}</span></td>
      <td class="muted">${esc(x.currency)}</td>
      <td class="num nowrap">${moneyCur(x.balance, x.currency)}</td>
      <td class="num muted nowrap" data-bk-old="${esc(x.at)}">${x.oldBalance == null ? '—' : moneyCur(x.oldBalance, x.currency)}</td>
      <td data-bk-action="${esc(x.at)}">${esc(ACTION_LABEL[x.action] || x.action)}</td>
    </tr>`).join('') || '<tr><td colspan="5" class="empty">帳單裡沒有可更新的帳戶。</td></tr>'}</tbody></table></div>
    <p class="muted" style="margin:8px 0 18px;font-size:12px" data-bk-count>${esc(accountCountText(rows, r.questions))}</p>
    ${leftDepositsHtml(r.left, r.questions, { esc, money: moneyCur })}

    <div class="section-title">交易明細</div>
    <p class="bank-preview-flow-counts"><span class="pos">收入 <b>${c.income || 0}</b> 筆</span>・<span class="neg">支出 <b>${c.expense || 0}</b> 筆</span>・<span class="bank-preview-transfer-count">內轉 <b>${c.transfer || 0}</b> 筆</span></p>
    ${c.similar ? bankSimilarWarningHtml(c.similar) : ''}
    ${previewTx.length ? `<div class="tbl-wrap" style="max-height:46vh;overflow:auto"><table><thead><tr><th>日期</th><th>銀行帳戶</th><th>摘要與備註</th><th>分類</th><th class="num">金額</th></tr></thead>
    <tbody>${previewTx.map((/** @type {any} */ x) => {
      const description = cashflowDescriptionLines(x);
      const descriptionTitle = [description.summary, description.note].filter(Boolean).join('｜');
      const learnedBadge = x.learned ? '<span class="flow-tag" title="用你之前教過的金流與分類自動套用">已學</span>' : '';
      const amountSign = x.type === 'income' ? '+' : x.type === 'transfer' ? '' : '−';
      const [category = '（不分類）', subcategory] = cashflowCategory(x);
      return `<tr>
        <td class="nowrap">${esc(cashflowDateLabel(x.date))}</td>
        <td class="muted nowrap cashflow-account-cell" data-bk-account="${esc(x.accountAt)}" title="${esc(x.account || '')}">${esc(x.account || '—')}</td>
        <td class="muted cashflow-description-cell"><div class="cf-note" title="${esc(descriptionTitle)}"><span class="cf-note-summary">${x.similar ? bankSimilarTagHtml() : ''}${x.similar ? ' ' : ''}${learnedBadge}${learnedBadge ? ' ' : ''}${esc(description.summary || '—')}</span><span class="cf-note-remark">${esc(description.note || '—')}</span></div></td>
        <td>${esc(category)}${subcategory ? '<span class="muted">・' + esc(subcategory) + '</span>' : ''}</td>
        <td class="num nowrap ${flowCls(x.type)}">${amountSign}${money(x.amount)}</td>
      </tr>`;
    }).join('')}</tbody></table></div>` : ''}
    <p id="bankPreviewFootnote" class="${previewTx.length ? 'muted' : 'empty'}"${previewTx.length ? ' style="font-size:11px;margin-top:6px"' : ''}>${esc(bankPreviewFootnote({ shown: previewTx.length, duplicate: c.duplicate, foreign: c.foreign, similar: c.similar, skipSimilarChecked: !!c.similar }))}</p>
    ${bankCardLedgerNote(/** @type {any} */ (r).cardLedger) ? `<p class="muted" style="font-size:11px;margin-top:6px">${esc(bankCardLedgerNote(/** @type {any} */ (r).cardLedger))}</p>` : ''}

    <!-- ⚠️ 說明區在**最下面**（William 2026-08-13）：窗一打開先看到帳戶餘額與交易明細，
         想知道「這是誰讀的、驗到什麼程度」再往下看。徽章裡那句「請確認…有沒有讀錯」
         因此移到核對之後——這是 William 明示的取捨，不是漏掉。 -->
    <div style="margin-top:22px;padding-top:16px;border-top:1px solid var(--line)">
    ${aiPreviewBadgeHtml(r)}${recipePreviewBadgeHtml(r)}
    <p class="muted" style="margin-bottom:10px">${r.bank ? `銀行：<b>${esc(r.bank)}</b>　` : ''}現值參考日：<b>${esc(r.referenceDate || '—')}</b>　餘額只有帳單較新時才覆蓋。</p>
    ${gateSummaryHtml(r.reconcile, 'bank')}
    </div>
`;
  // 確認鈕放**底部動作列**（與「先不匯入」同一排、在它右邊＝主要動作在最右；William 2026-08-12）——
  // 原本埋在內容最下方，捲到底才看得到，而且與關窗鈕分屬兩處。
  // ⚠️ **確認鈕一律給**（2026-08-13）：讀不到現值參考日不再是「整份擋下」——餘額不更新、
  //    交易照樣匯入，所以那顆鈕按下去真的有事情發生。r3#1 當初拿掉它是對的（那時按了必失敗），
  //    行為改了就要跟著改回來，不然使用者會以為這份帳單完全不能用。
  openInfo('銀行對帳單預覽', body, { size: 'xl',
    actionsHtml: `${bankSkipSimilarOptionHtml(c.similar)}<span class="bk-left" data-bk-left role="status"></span><button class="btn" id="bankApply">${icon('check', 16)}<span data-bk-label>${esc(bankApplyLabel(!!r.blocked, !rows.some((/** @type {any} */ x) => ['update', 'create', 'mature-zero'].includes(x.action))))}</span></button>` });

  const root = byId('modal-root');
  const dialog = root.querySelector('.modal');
  const previewVisit = cashflowVisit;
  const onPreviewPage = () => onPage() && previewVisit && visitIsCurrent(previewVisit);
  const unchanged = watchModalRoot();
  const owns = () => onPreviewPage() && unchanged() && root === byId('modal-root') && dialog.isConnected
    && root.querySelector('.modal') === dialog;
  const btn = /** @type {HTMLButtonElement|null} */ (dialog.querySelector('#bankApply'));
  const skipChk = /** @type {HTMLInputElement|null} */ (dialog.querySelector('#skipSimilarChk'));
  const fn = dialog.querySelector('#bankPreviewFootnote');
  const close = /** @type {HTMLButtonElement} */ (dialog.querySelector('[data-close]'));
  close.textContent = '先不匯入'; close.className = 'btn-ghost';   // 「了解」看不出來按了是不匯入；確認鈕還鎖著的時候，它又是最醒目的一顆
  const asked = wireAccountQuestions(dialog, { questions: r.questions, rows }, btn, { esc, money: moneyCur });
  setTimeout(() => {
    if (!owns()) return;
    // 勾選一動＝腳註跟著改口（r4：勾著時「以上 N 筆都會匯入」是假話——57 標示、實匯 9）。
    // 重算用同一支純函式，不手拼第二句。
    if (skipChk) skipChk.onchange = () => {
      if (!owns()) return;
      if (fn) fn.textContent = bankPreviewFootnote({ shown: previewTx.length, duplicate: c.duplicate,
        foreign: c.foreign, similar: c.similar, skipSimilarChecked: skipChk.checked === true });
    };
    if (btn) btn.onclick = async () => {
      // 防重入（P1b-2）：AI 路線的票是**一次性**，按第二次必得 ai_ticket_invalid——而第一次其實已經寫進去了，
      // 使用者會看到「失敗」卻以為沒匯入。模板路線一樣受惠（不會送兩次）。
      if (!owns() || btn.disabled) return;
      btn.disabled = true;
      asked.hold(true);
      // AI 路線＝憑票寫入（不重送檔案與密碼）；模板路線＝照舊送 data+password。判準住 ai-consent.js
      // 勾選＝這次跳過「疑似重複」（沒有勾選框＝similar 為 0＝照舊）。
      // ⚠️ 語意講準（r1 待辦）：跳過集合是 apply 當下用 fresh db **重算**的（判準同預覽）——
      //    預覽到按下確認之間若又匯了別批銀行交易，集合會跟著變；**手動記的帳不參與判準**
      //    （similarTxIndex 只索引 source:'bank' 的既有交易，手動帳沒有機構＋帳號可比）。
      const skipSimilar = skipChk?.checked === true;
      const payload = applyBody(r, { data: b64, password: pw, skipSimilar, accountAnswers: asked.answers() });
      if (!payload) { if (owns()) toast(AI_PREVIEW_LOST_TEXT, true); return; }   // 票不見＝不解鎖，引導重新預覽
      close.disabled = true;   // 送出去就會匯入，「先不匯入」這時按了也不算數，先鎖住
      let res;
      try {
        res = await api('/bank-statement/apply', { method: 'POST', body: payload });
      } catch (e) {
        if (!owns()) return;
        close.disabled = false;
        const code = /** @type {any} */ (e).code;
        toast(aiErrorText(code, /** @type {any} */ (e).message) || '更新失敗', true);
        if (!isAiTicketDeadCode(code)) btn.disabled = false;   // 票類錯誤＝這份沒救了，解鎖只會讓使用者再撞一次
        asked.hold(btn.disabled);
        return;
      }
      // 確認事實不隨換頁或換窗消失；讀取例外也不能變成可重送同張匯入的失敗。
      importRevision = ++editRevision;
      showPendingCashflowWrite();
      if (!onPreviewPage()) return;
      if (owns()) {
        const t = res.transactions || {};
        toast(bankApplyDoneText(res, t, /** @type {any} */ (res).recipe));
        close.disabled = false; close.click();
      }
      await renderCashflow();
    };
  }, 0);
}

// ---- 銀行對帳單匯入紀錄（比照信用卡帳單的「匯入紀錄」）：列出每次上傳匯入的批次，可整批刪除後重新上傳。----
// 刪除移除該批「現金流交易」＋（金融卡帳單）連帶記到卡片的刷卡消費明細、不動帳戶餘額（餘額是當前快照；重新上傳時，現值參考日比帳戶的 balanceAsOf 新才會更新，同一份帳單不會重設）。
function pruneBankBatchResults() {
  for (const [id, result] of bankBatchResults) {
    if (!result.mainPending && !result.batchPending && !bankBatchDeletes.has(id)) bankBatchResults.delete(id);
  }
}

function bankBatchListHasIds(/** @type {any} */ list) {
  return Array.isArray(list) && list.every(item => item && typeof item.batchId === 'string' && item.batchId);
}

/** @param {'mainPending'|'batchPending'} domain @param {number} revision */
function coverBankBatchResults(domain, revision) {
  for (const result of bankBatchResults.values()) if (result.revision <= revision) result[domain] = false;
  pruneBankBatchResults();
}

/** @param {BankBatchWorkspace} state */
function pendingBankBatchMessage(state) {
  const pending = [...bankBatchResults.values()].filter(result => result.revision > state.revision);
  return pending.some(result => !result.confirmed) ? '刪除結果尚未確認，請重新讀取後確認資料'
    : pending.length ? '資料已刪除，匯入紀錄尚未更新' : '';
}

/** @param {BankBatchWorkspace} state */
function showBankBatchNotice(state) {
  if (!state.current()) return;
  const notice = /** @type {HTMLElement} */ (state.dialog.querySelector('[data-bank-batch-notice]'));
  const pending = pendingBankBatchMessage(state);
  notice.hidden = !pending && !state.error;
  if (notice.hidden) { notice.replaceChildren(); return; }
  const message = pending || '暫時無法更新匯入紀錄，以下是上次成功載入的內容';
  notice.innerHTML = `<span>${esc(message)}${state.error ? '。載入失敗：' + esc(state.error) : ''}</span>
    <button type="button" class="btn-ghost" data-retry-bank-batches>重新讀取匯入紀錄</button>`;
  const button = /** @type {HTMLButtonElement} */ (notice.querySelector('[data-retry-bank-batches]'));
  const read = state.read;
  button.disabled = state.reading;
  button.onclick = () => {
    if (!state.current() || state.reading || state.read !== read || button.disabled || !button.isConnected
      || state.dialog.querySelector('[data-bank-batch-notice]') !== notice
      || notice.querySelector('[data-retry-bank-batches]') !== button) return;
    readBankBatchList(state);
  };
}

/** @param {BankBatchWorkspace} state */
async function readBankBatchList(state) {
  if (!state.current()) return;
  const read = ++state.read, revision = editRevision;
  state.reading = true;
  showBankBatchNotice(state);
  if (!state.current() || state.read !== read) return;
  try {
    const list = await api('/bank-statement/batches');
    if (!state.current() || state.read !== read) return;
    if (!bankBatchListHasIds(list)) throw new Error('匯入紀錄回應不完整');
    state.list = list;
    state.revision = revision;
    state.error = '';
    coverBankBatchResults('batchPending', revision);
    if (!list.length && !pendingBankBatchMessage(state)) { state.close(); return; }
    renderBankBatchList(state);
  } catch (e) {
    if (state.current() && state.read === read) state.error = e.message;
  } finally {
    if (state.read === read) state.reading = false;
    if (state.current() && state.read === read) showBankBatchNotice(state);
  }
}

/** @param {string} id @param {boolean} confirmed */
function registerBankBatchResult(id, confirmed) {
  const revision = ++editRevision;
  if (confirmed) deleteRevision = revision;
  else uncertainBatchDeleteRevision = revision;
  bankBatchResults.set(id, { revision, confirmed, mainPending: true, batchPending: true });
  showPendingCashflowWrite();
  if (bankBatchWorkspace) showBankBatchNotice(bankBatchWorkspace);
}

/** @param {BankBatchWorkspace} state @param {any} batch @param {HTMLElement} button @param {Element} row @param {number} contentGeneration */
async function deleteBankBatchRow(state, batch, button, row, contentGeneration) {
  const id = batch.batchId;
  const original = () => state.current() && contentGeneration === state.contentGeneration && button.isConnected
    && button.closest('tr') === row && row.parentElement === state.content.querySelector('tbody')
    && state.content.contains(button) && button.dataset.delbatch === id
    && [...state.content.querySelectorAll('[data-delbatch]')].filter(node => /** @type {HTMLElement} */ (node).dataset.delbatch === id).length === 1
    && state.list.filter(item => item.batchId === id).length === 1;
  if (typeof id !== 'string' || !id || !original() || bankBatchDeletes.has(id)) return;
  if (state.revision < (bankBatchResults.get(id)?.revision || 0)) { showBankBatchNotice(state); return; }
  const main = currentWorkspace(), generation = renderGeneration, route = currentRouteSeq();
  const operation = {};
  let accepted = 0;
  const owns = () => original() && accepted === deleteSequence;
  const mainCurrent = () => main && currentWorkspace() === main && generation === renderGeneration
    && route === currentRouteSeq() && !cashflowRead;
  bankBatchDeletes.set(id, operation);
  try {
    if (!window.confirm(`確定要刪除「${bankBatchDeleteConfirmText(batch)}」嗎？此動作無法復原。`) || !original()) return;
    accepted = ++deleteSequence;
    let result;
    try { result = await api('/bank-statement/batch/delete', { method: 'POST', body: { batchId: id } }); }
    catch {
      registerBankBatchResult(id, false);
      if (bankBatchDeletes.get(id) === operation) bankBatchDeletes.delete(id);
      if (owns()) toast('刪除結果尚未確認，請重新讀取後確認資料', true);
      return;
    }
    const confirmed = result?.ok === true;
    registerBankBatchResult(id, confirmed);
    if (bankBatchDeletes.get(id) === operation) bankBatchDeletes.delete(id);
    if (!owns()) return;
    if (!confirmed) { toast('刪除結果尚未確認，請重新讀取後確認資料', true); return; }
    toast(Number.isSafeInteger(result.removed) && result.removed >= 0
      ? `已刪除 ${result.removed} 筆，可重新上傳` : '資料已刪除，請重新讀取確認資料');
    if (!owns()) return;
    const jobs = [];
    if (mainCurrent()) jobs.push(renderCashflow());
    if (owns()) jobs.push(readBankBatchList(state));
    // 兩條都是唯讀；各自處理錯誤，批次清單失敗不能阻斷主列表的恢復。
    await Promise.all(jobs);
  } finally {
    if (bankBatchDeletes.get(id) === operation) bankBatchDeletes.delete(id);
    pruneBankBatchResults();
  }
}

/** @param {BankBatchWorkspace} state */
function renderBankBatchList(state) {
  if (!state.current()) return;
  const contentGeneration = ++state.contentGeneration;
  const rows = state.list.map(b => `<tr>
      <td class="nowrap" title="存提日範圍">${esc(b.minDate || '')} ~ ${esc(b.maxDate || '')}</td>
      <td class="num">${esc(bankBatchCountText(b))}</td>
      <td class="num pos">${b.income ? '+' + money(b.income) : '<span class="muted">—</span>'}</td>
      <td class="num neg">${b.expense ? '−' + money(b.expense) : '<span class="muted">—</span>'}</td>
      <td class="num muted">${b.transfer ? money(b.transfer) : '—'}</td>
      <td><button class="btn-danger btn-sm" data-delbatch="${esc(b.batchId)}" title="刪除整批">${icon('trash', 15)}</button></td>
    </tr>`).join('');
  state.content.innerHTML = `<div class="tbl-wrap"><table>
    <thead><tr><th>日期範圍</th><th class="num">筆數</th><th class="num">收入</th><th class="num">支出</th><th class="num">內轉</th><th></th></tr></thead>
    <tbody>${rows || '<tr><td colspan="6" class="empty">尚無銀行對帳單匯入批次。</td></tr>'}</tbody>
  </table></div>`;
  state.content.querySelectorAll('[data-delbatch]').forEach(node => {
    const button = /** @type {HTMLElement} */ (node), row = button.closest('tr');
    const batch = state.list.find(item => item.batchId === button.dataset.delbatch);
    button.onclick = () => { if (batch && row) return deleteBankBatchRow(state, batch, button, row, contentGeneration); };
  });
  showBankBatchNotice(state);
}

/** @param {HTMLElement} button */
async function openBankBatchManager(button) {
  const workspace = currentWorkspace(), host = view(), hash = location.hash, nav = currentNavSeq();
  const root = byId('modal-root'), unchanged = watchModalRoot(), opening = ++bankBatchOpenSequence;
  const current = () => workspace && currentWorkspace() === workspace && button.isConnected && workspace.node.contains(button)
    && host === view() && hash === location.hash && nav === currentNavSeq()
    && root === byId('modal-root') && unchanged() && opening === bankBatchOpenSequence;
  if (!current()) return;
  const revision = editRevision;
  let batches;
  try {
    batches = await api('/bank-statement/batches');
    if (!current()) return;
    if (!bankBatchListHasIds(batches)) throw new Error('匯入紀錄回應不完整');
  } catch (e) { if (current()) toast(e.message, true); return; }
  const shell = openModalShell({
      title: '銀行對帳單匯入紀錄', size: 'lg', backdrop: false,
      bodyHtml: `
        <ul class="muted batch-help" style="font-size:12.5px;margin:0 0 12px 18px;line-height:1.9;padding:0">
          <li>每一列代表<b class="hl">「一次對帳單上傳」</b>匯入的現金流交易。</li>
          <li>分箱判斷不對、或想換一份帳單重來，可整批<b class="hl">「刪除」</b>後重新上傳。</li>
          <li>匯入時<b class="hl">選錯了帳戶</b>、餘額被換掉的，刪除重傳改不回來：到「銀行帳戶」編輯那個帳戶，把<b class="hl">「清除已存的帳號」</b>選「是」、餘額改回原本的。</li>
          <li>刪除會移除這批<b class="hl">「收支交易」</b>，金融卡帳單那一批也會一起拿掉<b class="hl">連帶記到卡片的刷卡消費明細</b>（筆數格括號裡那個數字）；<b class="hl">帳戶餘額不動</b>（重新上傳時，帳單日期比帳戶餘額的日期新，才會更新餘額）。</li>
        </ul>
        <div class="hint" data-bank-batch-notice role="alert" hidden></div>
        <div data-bank-batch-content></div>
        <div class="form-actions"><button type="button" class="btn" data-close>關閉</button></div>`,
  });
  const dialog = /** @type {HTMLElement} */ (root.querySelector('.modal'));
  const content = /** @type {HTMLElement} */ (dialog.querySelector('[data-bank-batch-content]'));
  const modalUnchanged = watchModalRoot();
  let observer = /** @type {MutationObserver|null} */ (null);
  const state = { root, dialog, content, list: batches, revision, read: 0, contentGeneration: 0, reading: false,
    error: '', current: () => bankBatchWorkspace === state && root === byId('modal-root') && root.isConnected
      && dialog.isConnected && root.querySelector('.modal') === dialog && content.parentElement === dialog.querySelector('.modal-body')
      && dialog.querySelectorAll('[data-bank-batch-content]').length === 1 && dialog.querySelector('[data-bank-batch-content]') === content
      && dialog.querySelectorAll('[data-bank-batch-notice]').length === 1
      && host === view() && host.isConnected && hash === location.hash && nav === currentNavSeq() && modalUnchanged(),
    close: () => {
      if (root.querySelector('.modal') !== dialog) return;
      cleanup(); shell.close();
    } };
  const cleanup = () => {
    observer?.disconnect();
    window.removeEventListener('hashchange', check);
    if (bankBatchWorkspace === state) bankBatchWorkspace = null;
  };
  const check = () => { if (!state.current()) cleanup(); };
  observer = new MutationObserver(check);
  observer.observe(root, { childList: true, subtree: true, attributes: true });
  window.addEventListener('hashchange', check);
  bankBatchWorkspace = state;
  root.querySelector('[data-close]').onclick = state.close;
  root.querySelector('.x-close').onclick = state.close;
  coverBankBatchResults('batchPending', revision);
  renderBankBatchList(state);
}

/** 換頁後 owns 不再接收非同步錯誤，須在換頁時告知仍可見的原表單。 @param {HTMLElement} root @param {number} nav */
function guardCashflowFormPage(root, nav) {
  const form = root.querySelector('form');
  if (!form) return;
  const hash = location.hash;
  let invalid = false;
  const current = () => form.isConnected && root.querySelector('form') === form;
  const cleanup = () => { window.removeEventListener('hashchange', check); observer.disconnect(); };
  const check = () => {
    if (!current()) { cleanup(); return; }
    if (invalid || (nav === currentNavSeq() && hash === location.hash)) return;
    invalid = true;
    const notice = document.createElement('p');
    notice.id = 'cashflowFormInvalid';
    notice.className = 'hint';
    notice.setAttribute('role', 'alert');
    notice.textContent = '此表單已因換頁失效。請關閉視窗，回到銀行收支重新讀取確認，再重新開啟；已送出的資料請以重讀結果為準。';
    form.prepend(notice);
    const submit = /** @type {HTMLButtonElement} */ (form.querySelector('button[type="submit"]'));
    submit.disabled = true;
  };
  // 捕獲階段先查身分，避免舊表單事件讓共用處理器讀到新窗的欄位。
  form.addEventListener('submit', event => {
    check();
    if (!current() || invalid) { event.preventDefault(); event.stopImmediatePropagation(); }
  }, true);
  const observer = new MutationObserver(() => { if (!current()) cleanup(); });
  observer.observe(root, { childList: true });
  window.addEventListener('hashchange', check);
}

/** @param {any=} tx @param {any[]=} accounts @param {any[]=} all 全部現金流交易（算「同類還有幾筆」用） @param {number=} dataRevision @param {any[]=} everything 連刷卡明細（找刷金融卡的那一筆有沒有明細） */
function openCashflowForm(tx, accounts = [], all = [], dataRevision = editRevision, everything = []) {
  const nav = currentNavSeq();
  // 金流別由既有 type 推導（編輯）或預設收入（新增）
  const initFlow = tx ? (tx.type === 'income' ? 'income' : tx.type === 'transfer' ? 'transfer' : 'expense') : 'income';
  // 同類一起改（Q2乙）：編輯銀行交易時，若同一把學習鑰匙（摘要＋對方帳號）還有別筆，給勾選框整批一起改。
  const bankKey = tx?.source === 'bank' ? String(tx.bankKey || '') : '';
  // 只算「方向可安全套用」的同類（Codex r13#2）：收入/支出只可套用到同方向的同類（後端逐筆方向護欄會擋反向、
  // 免把出帳誤標成收入），內轉方向中性可套兩向。方向優先用不可竄改的 tx.dir（缺→從 type 推）。
  const dirOf = (/** @type {any} */ x) => (x?.dir === 'in' || x?.dir === 'out') ? x.dir : (x?.type === 'income' ? 'in' : x?.type === 'expense' ? 'out' : null);
  const txDir = dirOf(tx);
  const siblings = bankKey ? (all || []).filter(x => x.id !== tx.id && x.source === 'bank' && String(x.bankKey || '') === bankKey) : [];
  // 內轉＝全部同類可套；收入/支出＝同方向（或方向不明的舊資料，交給後端護欄判）者才算
  const applicable = tx?.type === 'transfer' ? siblings : siblings.filter(x => { const d = dirOf(x); return d == null || d === txDir; });
  const propagable = applicable.length;
  const detail = hasCardDetail(tx, everything);
  const description = tx ? cashflowDescriptionLines(tx) : { summary: '', note: '' };
  const summaryKey = tx ? cashflowTextKey(tx, 'summary') : '';
  const remarkKey = tx ? cashflowTextKey(tx, 'remark') : '';
  const sameTextCount = (part, key) => key.trim() ? (all || []).filter(x => x.id !== tx.id && !isCardTx(x)
    && cashflowTextKey(x, part) === key).length : 0;
  const sameSummaryCount = tx ? sameTextCount('summary', summaryKey) : 0;
  const sameRemarkCount = tx ? sameTextCount('remark', remarkKey) : 0;
  // 基準取選項初始化後的實際值，避免舊列後備顯示或預設選項被當成使用者修改。
  const editableKeys = ['date', 'account', 'amount', 'summary', 'remark', 'oneOff'];
  const classificationKeys = ['type', 'category', 'subcategory'];
  const payloadValues = data => ({
    type: data.flow === 'income' ? 'income' : data.flow === 'transfer' ? 'transfer' : 'expense',
    date: data.date, account: data.account || '', amount: data.amount,
    category: data.flow === 'transfer' ? '內轉' : (data.category || ''), subcategory: data.subcategory || '',
    summary: data.summary || '', remark: data.remark || '',
    oneOff: data.flow !== 'transfer' && data.oneOff === true,
  });
  /** @type {Record<string, any>|null} */ let initialValues = null;
  /** @type {HTMLFormElement|null} */ let mountedForm = null;
  openForm({
    title: tx ? '編輯收支' : '記一筆收支',
    fields: [
      { key: 'flow', label: '金流', type: 'select', options: [
        { value: 'income', label: '收入' }, { value: 'expense', label: '支出' }, { value: 'transfer', label: '內轉（帳戶互轉）' }], default: initFlow },
      { key: 'date', label: '日期', type: 'date', required: true, default: todayStr() },
      { key: 'account', label: '銀行帳戶', type: 'select', options: accountOptions(accounts, tx?.account) },
      { key: 'amount', label: '金額', type: 'number', required: true, placeholder: '0' },
      { key: 'category', label: '分類', type: 'select', options: [] },       // onMount 依金流連動
      { key: 'subcategory', label: '子分類', type: 'select', options: [] },   // onMount 依分類連動
      { key: 'summary', label: '摘要', type: 'text', full: true, required: !tx, placeholder: '例：房租、薪水、利息' },
      ...(summaryKey.trim() ? [{ key: 'applySameSummary', label: `相同摘要是否一起修改（目前 ${sameSummaryCount} 筆）`, type: 'checkbox', full: true }] : []),
      { key: 'remark', label: '備註', type: 'text', full: true, placeholder: '可留空' },
      ...(remarkKey.trim() ? [{ key: 'applySameRemark', label: `相同備註是否一起修改（目前 ${sameRemarkCount} 筆）`, type: 'checkbox', full: true }] : []),
      { key: 'oneOff', label: '一次性嗎？選「是」就不算進平常的收入、支出和平均（例如賣掉大東西、整修房子）', type: 'checkbox', full: true },
      ...(propagable ? [{ key: 'applyAll', label: `將金流與分類套用到其他 ${propagable} 筆同類（摘要、備註不包含）`, type: 'checkbox', full: true }] : []),
    ],
    values: tx ? { ...tx, account: nameOrBlank(tx.account), flow: initFlow, summary: description.summary, remark: description.note } : {},
    onMount: (/** @type {any} */ root) => {
      guardCashflowFormPage(root, nav);
      for (const key of ['summary', 'remark', 'oneOff']) {
        root.querySelector('#f_' + key)?.parentElement?.classList.add('cashflow-text-divider');
      }
      for (const select of root.querySelectorAll('#modalForm select')) {
        const wrap = document.createElement('div');
        wrap.className = 'cashflow-select';
        select.before(wrap);
        wrap.append(select);
        wrap.insertAdjacentHTML('beforeend', `<span class="cashflow-select-arrow" aria-hidden="true">${icon('chevron-down', 14)}</span>`);
      }
      const flowSel = root.querySelector('#f_flow');
      const catSel = root.querySelector('#f_category');
      const subSel = root.querySelector('#f_subcategory');
      const fillCats = (flow, curCat, curSub) => {
        const parents = [...parentsForFlow(flow), ...cashflowBlankChoice(flow, tx, detail)];
        // ⚠️ 這個下拉是 onMount **事後重建**的，走不到 openForm 那條（form-options.js）——所以直接呼叫
        // 同一支產生器，「現值不在清單裡就保留它」才在這裡也成立。舊寫法是
        // `parents.includes(curCat) ? curCat : (parents[0] || '')`：使用者事後刪過分類、或匯入資料帶著
        // 舊分類時，一打開表單就被靜靜換成第一個父分類，按儲存就寫進去（#409 自審抓到，舊病）。
        catSel.innerHTML = selectOptionsHtml(parents, curCat);
        const chosen = effectiveSelectValue(parents, curCat);   // 連動子類要用「真正選中的那個值」，判準與上一行同源
        catSel.value = chosen;
        subSel.innerHTML = subOptionsFor(flow, chosen, curSub);
      };
      // 內轉本來就不算收支，標一次性沒有意義
      const oneOff = root.querySelector('#f_oneOff'), oneOffBox = oneOff.closest('.full');
      const showOneOff = () => { oneOffBox.hidden = flowSel.value === 'transfer'; };
      showOneOff();
      const catNote = document.createElement('p');
      Object.assign(catNote, { id: 'cfCatNote', className: 'field-note' });
      catNote.setAttribute('role', 'status');
      catSel.setAttribute('aria-describedby', catNote.id);
      catSel.parentElement.after(catNote);
      const summary = root.querySelector('#f_summary'), remark = root.querySelector('#f_remark');
      const remind = () => {
        catNote.textContent = cashflowCategoryNote({ flow: flowSel.value, category: catSel.value, summary: summary.value, remark: remark.value, oneOff: oneOff.value === 'true' }, tx, detail);
        catNote.hidden = !catNote.textContent;
      };
      // 換了金流從第一項選起；換回這一筆原來的，就放回原來的分類，不然繳卡費的會變成選單第一項
      const pick = () => {
        const own = tx && flowSel.value === initFlow;
        fillCats(flowSel.value, own ? (filed(tx.category) ? tx.category : '') : parentsForFlow(flowSel.value)[0] || '', own ? tx.subcategory || '' : '');
        remind();
      };
      pick();
      flowSel.onchange = () => { pick(); showOneOff(); };
      catSel.onchange = () => { subSel.innerHTML = subOptionsFor(flowSel.value, catSel.value, ''); remind(); };
      summary.oninput = remark.oninput = oneOff.onchange = remind;
      if (tx) {
        mountedForm = root.querySelector('#modalForm');
        const keys = ['flow', 'category', 'subcategory', ...editableKeys];
        const values = {};
        for (const key of keys) {
          const element = mountedForm?.querySelector('#f_' + key);
          if (!element || !['INPUT', 'SELECT'].includes(element.tagName)) return;
          const field = /** @type {HTMLInputElement|HTMLSelectElement} */ (element);
          values[key] = key === 'amount' ? (field.value === '' ? null : Number(field.value)) : key === 'oneOff' ? field.value === 'true' : field.value;
        }
        // 一次性的基準用格子裡真正的值：payloadValues 會把內轉的算成沒標，改回支出再選「否」就變成沒改過、不會送出去
        initialValues = { ...payloadValues(values), oneOff: values.oneOff };
      }
    },
    onSubmit: async (data, ctx) => {
      // 列表重讀不會換掉已開啟表單的欄位，不能因提示消失就准它送回舊值。
      if (tx && dataRevision !== editRevision) {
        throw new Error('資料已更新；請關閉編輯視窗，重新讀取後再編輯。');
      }
      /** @type {Record<string, any>} */ const body = payloadValues(data);
      if (tx) {
        if (!initialValues || !mountedForm?.isConnected || document.querySelector('#modalForm') !== mountedForm) {
          throw new Error('無法確認編輯初值；請關閉編輯視窗，重新讀取後再編輯。');
        }
        // 分類是一個語意組，單送子分類會與另一客戶端的金流／父分類混搭。
        const baseline = initialValues;
        const classificationChanged = classificationKeys.some(key => body[key] !== baseline[key]);
        if (!classificationChanged && !(data.applyAll === true && bankKey)) {
          for (const key of classificationKeys) delete body[key];
        }
        for (const key of editableKeys) if (body[key] === baseline[key]) delete body[key];
        // 同類一起改（Q2乙）原子化（護欄 G3）：勾了就把 applyAll 併進 PUT，後端一次寫檔完成編輯（含學習）＋傳播——
        // 不再前端第二次呼叫（原本第二次失敗只能靠 try/catch 補救成「已儲存但套用失敗」的半套用狀態）
        if (data.applyAll === true && bankKey) body.applyAll = true;
        if (data.applySameSummary === true && Object.hasOwn(body, 'summary')) body.applySameSummary = true;
        if (data.applySameRemark === true && Object.hasOwn(body, 'remark')) body.applySameRemark = true;
        const r = await api('/transactions/' + tx.id, { method: 'PUT', body });   // PUT 會觸發 learnFromBankEdit（銀行交易）＋同鑰匙傳播
        // 舊版服務會靜默略過新欄位；HTTP 200 不代表摘要、備註與一次性真的存進去。
        if (!registerCashflowWrite(r, body)) {
          throw new Error('摘要、備註或一次性未儲存；目前可能仍在使用舊版預覽，請開啟新版網址。');
        }
        const changes = [];
        if (r.applied) changes.push(cashflowAppliedText(r.applied, body.category));
        const hasBankOriginal = typeof tx.bankSummary === 'string' && typeof tx.bankNote === 'string';
        if (r.appliedText && body.applySameSummary) changes.push(`摘要同步 ${r.appliedText.summary} 筆${hasBankOriginal ? '，未來相同帳單原文匯入也適用' : ''}`);
        if (r.appliedText && body.applySameRemark) changes.push(`備註同步 ${r.appliedText.remark} 筆${hasBankOriginal ? '，未來相同帳單原文匯入也適用' : ''}`);
        if (nav !== currentNavSeq()) return;
        toast(changes.length ? `已儲存；${changes.join('；')}` : '已儲存');
        if (r.ownAsk) openWhenOnPage(() => ctx?.owns.handoff(), () => openOwnAsks([r.ownAsk], true));
      } else {
        if (!body.oneOff) delete body.oneOff;   // 沒標就不送：平常的新紀錄不必多一格
        const r = await api('/transactions', { method: 'POST', body });
        // 這裡不能丟錯把視窗留著：那一筆已經新增，再按一次儲存會變成兩筆
        const saved = registerCashflowWrite(r, body.oneOff ? { oneOff: true } : {});
        if (nav !== currentNavSeq()) return;
        if (saved) toast('已儲存');
        else toast('已新增，但「一次性」沒有存進去。請把理財中心關掉、再打開一次，然後編輯這一筆補標。', true);
      }
      renderCashflow();
    }
  });
}
