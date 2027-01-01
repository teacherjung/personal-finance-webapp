// @ts-check
// 證券交易頁（S3，藍圖 §二/§七/§八）：集中查閱與對帳 IBKR＋台新證券的歷史成交。
// 分工（藍圖 §九）：這頁忠實呈現與搜尋歷史成交，**不改持股、不做績效分析、不計入收支**——分析在投資組合頁。
// 呈現邏輯（篩選/排序/合計/HTML 字串）都在 securities-view.js 純函式（node --test 直測）；本檔只做 DOM 接線與 API。
import { api, view, byId, esc, toast, moneyCur, todayStr, currentRouteSeq, currentNavSeq, dayRefresh, watchModalRoot, openForm, openInfo } from '../app.js';
import { openModalShell } from './modal-shell.js';
import { icon } from './icons.js';
import { thBuilder } from './tx-sort.js';
import { fileToBase64 } from './file-util.js';
import { ibSyncFeedback, syncIbThenQuotes } from './portfolio-ib-sync.js';
import {
  SECURITIES_INFO, nextSecSort, datePresetRange, filterSecTrades, sortSecTrades,
  secSummarize, secSummaryHtml, secTableHtml, previewBodyHtml, canImportPreview,
  localDateTime, missingHoldingsNotice,
} from './securities-view.js';

// 金額格式：**原幣數字**＋千分位、不掛幣別後綴（幣別自己一欄／一卡，掛了 12 欄會擠爆）。
// 小數位「來源要多少留多少」：金額上限 2 位（台新 TWD 整數、IB USD 常見 2 位）、價格 4 位、數量 6 位（IB 有碎股）。
const fmtAmt = (/** @type {any} */ n) => (Number(n) || 0).toLocaleString('en-US', { maximumFractionDigits: 2 });
const fmtQty = (/** @type {any} */ n) => (Number(n) || 0).toLocaleString('en-US', { maximumFractionDigits: 6 });
const fmtPrice = (/** @type {any} */ n) => (Number(n) || 0).toLocaleString('en-US', { maximumFractionDigits: 4 });
// ⚠️ esc 包一層箭頭延遲取用：app.js ↔ 本模組是循環 import，檔案頂層直接寫 `{ esc }` 會踩 TDZ
//（app.js 還沒初始化完就取它的 binding → 整個 app 掛在載入中；同 theme.js 註記的教訓）
const FMT = { esc: (/** @type {any} */ s) => esc(s), amt: fmtAmt, qty: fmtQty, price: fmtPrice };

// 頁面狀態（模組層物件、就地改欄位，同 transactions/cashflow 的 listSort 慣例；排序預設成交日新→舊）
const filters = { preset: 'all', from: '', to: '', source: 'all', account: 'all', side: 'all', currency: 'all', q: '' };
const listSort = { key: 'tradeDate', dir: 'desc' };

function securitiesNoticeHtml(message, warning = false) {
  if (!message) return '';
  return `<div class="securities-notice${warning ? ' warning' : ''}" role="status" aria-live="polite">
    <span>${icon(warning ? 'alert' : 'check', 17)}</span><strong>${esc(message)}</strong>
  </div>`;
}

function securitiesLoadingHtml() {
  return `<div class="securities-page">
    <div class="page-head securities-page-head">
      <div><span class="securities-eyebrow">投資交易查帳</span><h1>證券交易</h1><p>集中查閱 IBKR 與台新證券的買賣紀錄，逐筆核對成交、費稅與應收付。</p></div>
    </div>
    <section class="securities-state securities-loading" role="status" aria-live="polite" aria-busy="true">
      <span class="securities-state-icon">${icon('history', 28)}</span>
      <div><span>正在整理</span><h2>正在讀取證券交易</h2><p>只會讀取成交紀錄與設定，不會同步、匯入、刪除或修改任何資料。</p></div>
    </section>
  </div>`;
}

function securitiesLoadErrorHtml(message) {
  return `<div class="securities-page">
    <div class="page-head securities-page-head">
      <div><span class="securities-eyebrow">投資交易查帳</span><h1>證券交易</h1><p>集中查閱 IBKR 與台新證券的買賣紀錄，逐筆核對成交、費稅與應收付。</p></div>
    </div>
    <section class="securities-state securities-error" role="alert" aria-labelledby="securitiesErrorTitle">
      <span class="securities-state-icon">${icon('alert', 28)}</span>
      <div class="securities-state-copy">
        <span>載入未完成</span>
        <h2 id="securitiesErrorTitle">證券交易暫時載入失敗</h2>
        <p>若你剛完成同步、匯入或刪除，該操作可能已經成功；請先重新載入確認，避免重複操作。</p>
      </div>
      <button class="btn-ghost" id="retrySecurities">${icon('refresh', 16)}重新載入</button>
      <details><summary>查看錯誤訊息</summary><code>${esc(message || '無法連線')}</code></details>
    </section>
  </div>`;
}

function securitiesEmptyHtml() {
  return `<section class="securities-state securities-empty" aria-labelledby="securitiesEmptyTitle">
    <span class="securities-state-icon">${icon('history', 28)}</span>
    <div class="securities-state-copy">
      <span>尚未建立交易紀錄</span>
      <h2 id="securitiesEmptyTitle">先選擇你的證券資料來源</h2>
      <p>使用 IBKR 可直接同步；台新證券則上傳電子對帳單。兩種來源會分開保留原幣與帳戶，不會混進銀行收支。</p>
    </div>
    <div class="securities-empty-actions">
      <button class="btn-ghost" id="emptySecIbSync" title="與投資組合頁同一套完整同步：會一併更新持股與各幣別現金">${icon('download', 16)}同步 IBKR 與投資組合</button>
      <button class="btn" id="emptySecUpload">${icon('upload', 16)}上傳台新證券對帳單</button>
    </div>
  </section>`;
}

function securitiesFilteredEmptyHtml() {
  return `<div class="securities-filter-empty" role="status">
    <span>${icon('file', 24)}</span>
    <div><strong>目前條件找不到成交紀錄</strong><p>原始交易仍然保留，只是沒有符合這組日期、來源、帳戶、買賣、幣別或搜尋文字。</p></div>
    <button class="btn-ghost" id="resetSecFilters">${icon('refresh', 16)}清除全部條件</button>
  </div>`;
}

let securitiesNotice = '';
const SYNC_DONE = 'IBKR 同步完成，成交紀錄與投資組合已重新讀取';
/** 同步還在跑。記在這一頁外面：跑到一半重排、篩選、換頁又回來，按鈕都換成新的一顆，要看這裡才知道還不能按。一次只跑一個，就不會有先按的比較晚回來、把後按的那一次的結果蓋掉。 */
let syncing = false;
/** 同步做完過幾次。讀資料之前記下來，要畫的時候不一樣了，手上這份可能是做完之前讀的：再讀一次，不然會拿舊的清單配上「已重新讀取」。 */
let synced = 0;
/** 上一次「同步完成」那一句不算數了：畫面上的拿掉，還沒畫出來的也不要畫（他換過頁的話，那一句要等下次重畫才出來）。別的操作的那一句留著。 */
function dropSyncDone() {
  if (securitiesNotice === SYNC_DONE) securitiesNotice = '';
  document.querySelectorAll('.securities-notice').forEach((/** @type {any} */ line) => { if (line.querySelector('strong').textContent === SYNC_DONE) line.remove(); });
}
let securitiesReadSeq = 0;
let batchRevision = 0;
const batchOperations = new Map();
const batchResults = new Map();

function coverBatchResults(domain, revision) {
  for (const [id, result] of batchResults) {
    if (result.revision <= revision) result[domain] = true;
    if (result.page && result.batches && !batchOperations.has(id)) batchResults.delete(id);
  }
}
// IBKR 部分同步代表帳上仍可能沿用舊值；篩選／排序等頁內重畫不可把警告吃掉。
// 只有下一次 IBKR 完整同步成功時才清除。
let securitiesSyncWarning = '';

function resetSecuritiesFilters() {
  Object.assign(filters, { preset: 'all', from: '', to: '', source: 'all', account: 'all', side: 'all', currency: 'all', q: '' });
  return renderSecurities({ showLoading: false });
}

/** @param {{showLoading?: boolean, canCommit?: () => boolean}} [options] */
export async function renderSecurities({ showLoading = true, canCommit = () => true } = {}) {
  if (!canCommit()) return;
  const seq = currentRouteSeq();
  const reading = ++securitiesReadSeq, revision = batchRevision, before = synced;
  const hash = window.location.hash, nav = currentNavSeq();
  const onPage = () => seq === currentRouteSeq() && hash === window.location.hash && nav === currentNavSeq();
  const isCurrent = () => canCommit() && reading === securitiesReadSeq && onPage();
  if (showLoading) view().innerHTML = securitiesLoadingHtml();
  let secRes, settings;
  try {
    [secRes, settings] = await Promise.all([api('/securities'), api('/settings')]);
  } catch (error) {
    if (!isCurrent()) return;
    view().innerHTML = securitiesLoadErrorHtml(error instanceof Error ? error.message : '無法連線');
    byId('retrySecurities').onclick = () => renderSecurities();
    return;
  }
  if (!isCurrent()) return;
  if (revision !== batchRevision) {
    view().innerHTML = securitiesLoadErrorHtml('資料在讀取期間有變動，請重新載入確認。');
    byId('retrySecurities').onclick = () => renderSecurities();
    return;
  }
  if (before !== synced) return renderSecurities({ showLoading: false, canCommit });
  coverBatchResults('page', revision);
  // 要畫了才看：讀資料的時候他可能又按了同步，開頭就抄下來的話，拿掉的那一句會再畫出來。
  // 一次性的操作成功訊息要等資料真的重載成功才消費；失敗後重試仍看得到。
  const notice = securitiesNotice, syncWarning = securitiesSyncWarning;
  securitiesNotice = '';
  const all = secRes.trades || [];
  const pwSet = !!settings.taishinSecPdfPasswordSet;

  // 篩選選項來自資料本身；目前選的值就算已無資料也保留在選單（防默默改條件，同 settings catOpts 前例）
  const accounts = [...new Set(all.map((/** @type {any} */ t) => String(t.sourceAccountLabel || '')).filter(Boolean))].sort((a, b) => a.localeCompare(b, 'zh-Hant'));
  if (filters.account !== 'all' && !accounts.includes(filters.account)) accounts.unshift(filters.account);
  const curs = [...new Set(all.map((/** @type {any} */ t) => String(t.currency || '')).filter(Boolean))].sort();
  if (filters.currency !== 'all' && !curs.includes(filters.currency)) curs.unshift(filters.currency);

  const range = filters.preset === 'custom' ? { from: filters.from, to: filters.to }
    : (datePresetRange(filters.preset, todayStr()) || { from: '', to: '' });
  const rows = sortSecTrades(filterSecTrades(all, { ...filters, from: range.from, to: range.to }), listSort);
  const th = thBuilder(listSort);
  const summary = secSummaryHtml(secSummarize(rows), FMT);
  const chip = (/** @type {string} */ v, /** @type {string} */ label) => `<button class="chip${filters.preset === v ? ' active' : ''}" data-sec-preset="${v}">${label}</button>`;
  const sel = (/** @type {string} */ id, /** @type {string[][]} */ opts, /** @type {string} */ cur) =>
    `<select id="${id}">${opts.map(([v, l]) => `<option value="${esc(v)}" ${v === cur ? 'selected' : ''}>${esc(l)}</option>`).join('')}</select>`;

  view().innerHTML = `<div class="securities-page">
    <div class="page-head securities-page-head">
      <div><span class="securities-eyebrow">投資交易查帳</span><h1>證券交易</h1><p>集中查閱 IBKR 與台新證券的買賣紀錄，逐筆核對成交、費稅與應收付。</p></div>
      <div class="page-actions">
        <button class="btn-ghost" id="secBatches">${icon('history', 16)}匯入紀錄</button>
        <button class="btn-ghost" id="secIbSync" title="與投資組合頁同一套完整同步：會一併更新持股與各幣別現金">${icon('download', 16)}同步 IBKR 與投資組合</button>
        <button class="btn" id="secUpload">${icon('upload', 16)}上傳台新證券對帳單</button>
      </div>
    </div>
    ${securitiesNoticeHtml(syncWarning, true)}
    ${securitiesNoticeHtml(notice)}
    <div class="securities-boundary">
      <span class="securities-boundary-icon">${icon('file', 18)}</span>
      <div><strong>這裡是成交紀錄的查帳頁</strong><p>不在這裡修改持股，也不把成交金額重複算進銀行收支；同步 IBKR 時才會依同一套流程更新投資組合。</p></div>
    </div>
    ${!all.length ? securitiesEmptyHtml() : `${summary ? `<section class="securities-section securities-summary-section">
      <div class="securities-section-head"><div><span>分幣別對帳摘要</span><h2>先確認每種原幣的進出</h2></div><p>摘要會跟著下方篩選條件更新，不偷偷混用匯率。</p></div>
      ${summary}
    </section>` : ''}
    <section class="securities-section securities-filter-section">
      <div class="securities-section-head"><div><span>篩選成交紀錄</span><h2>縮小要核對的範圍</h2></div><p>日期、來源與幣別可交叉使用。</p></div>
      <div class="sec-toolbar">
        <div class="sec-period-filter"><label>期間</label><div class="chip-row">${chip('all', '全部')}${chip('month', '本月')}${chip('3m', '近三月')}${chip('year', '今年')}${chip('custom', '自訂')}</div></div>
        ${filters.preset === 'custom' ? `<div><label for="secFrom">從</label><input type="date" id="secFrom" value="${esc(filters.from)}" /></div>
        <div><label for="secTo">到</label><input type="date" id="secTo" value="${esc(filters.to)}" /></div>` : ''}
        <div><label for="secSource">來源</label>${sel('secSource', [['all', '全部'], ['ibkr', 'IBKR'], ['taishin', '台新證券']], filters.source)}</div>
        <div><label for="secAccount">帳戶</label>${sel('secAccount', [['all', '全部'], ...accounts.map(a => [a, a])], filters.account)}</div>
        <div><label for="secSide">買賣</label>${sel('secSide', [['all', '全部'], ['buy', '買進'], ['sell', '賣出']], filters.side)}</div>
        <div><label for="secCurrency">幣別</label>${sel('secCurrency', [['all', '全部'], ...curs.map(c => [c, c])], filters.currency)}</div>
        <div class="sec-search-filter"><label for="secSearch">搜尋</label><input id="secSearch" value="${esc(filters.q)}" placeholder="代號或名稱，按 Enter" /></div>
      </div>
      <div class="sec-info-row">
        <button type="button" class="info-link" data-sec-info="currency">ⓘ 為什麼金額分幣別？</button>
        <button type="button" class="info-link" data-sec-info="net">ⓘ 淨應收付的 ＋／−</button>
        <button type="button" class="info-link" data-sec-info="fees">ⓘ 費稅包含什麼？</button>
        <button type="button" class="info-link" data-sec-info="dedup">ⓘ 重複匯入會怎樣？</button>
        <button type="button" class="info-link" data-sec-info="boundary">ⓘ 會影響投資組合嗎？</button>
      </div>
    </section>
    <section class="securities-section securities-ledger-section">
      <div class="securities-section-head securities-ledger-head"><div><span>成交明細</span><h2>${rows.length ? `目前顯示 ${rows.length} 筆` : '逐筆核對券商紀錄'}</h2></div><p>${rows.length ? '點任一列可展開費稅與匯入批次。' : '同步或上傳後，成交紀錄會依日期排列。'}</p></div>
      ${rows.length ? secTableHtml(rows, th, FMT) : securitiesFilteredEmptyHtml()}
    </section>`}
  </div>`;

  // ---- 接線 ----
  if (syncing) setSecuritiesSyncButtonsBusy(true);
  byId('secUpload').onclick = () => openSecUpload(pwSet);
  const batchesButton = byId('secBatches');
  batchesButton.onclick = () => {
    // 只問還在不在這一頁，不問 isCurrent()：頁內重畫還在讀資料時它已經不成立，但這顆還在畫面上，按了不可以沒反應。
    if (!onPage() || !batchesButton.isConnected || byId('secBatches') !== batchesButton) return;
    return openSecBatches();
  };
  byId('secIbSync').onclick = () => syncIbFromSecurities();
  if (!all.length) {
    byId('emptySecUpload').onclick = () => openSecUpload(pwSet);
    byId('emptySecIbSync').onclick = () => syncIbFromSecurities();
    return;
  }
  view().querySelectorAll('[data-sec-preset]').forEach((/** @type {any} */ b) => b.onclick = () => {
    filters.preset = b.dataset.secPreset || 'all';
    renderSecurities({ showLoading: false });
  });
  const bindSel = (/** @type {string} */ id, /** @type {'source'|'account'|'side'|'currency'} */ key) => {
    const el = byId(id);
    if (el) el.onchange = () => { filters[key] = el.value; renderSecurities({ showLoading: false }); };
  };
  bindSel('secSource', 'source'); bindSel('secAccount', 'account'); bindSel('secSide', 'side'); bindSel('secCurrency', 'currency');
  const from = byId('secFrom'), to = byId('secTo');
  if (from) from.onchange = () => { filters.from = from.value; renderSecurities({ showLoading: false }); };
  if (to) to.onchange = () => { filters.to = to.value; renderSecurities({ showLoading: false }); };
  // 失焦（change）或按 Enter（keydown）套用搜尋——不用 oninput：整頁重繪會吃掉輸入焦點。
  // ⚠️ Enter 要自己接：#secSearch 不在 <form> 裡，純 input 按 Enter 瀏覽器不會發 change（自審 r1#1）
  const search = byId('secSearch');
  search.onchange = (/** @type {any} */ e) => { filters.q = e.target.value; renderSecurities({ showLoading: false }); };
  search.onkeydown = (/** @type {any} */ e) => { if (e.key === 'Enter') { filters.q = e.target.value; renderSecurities({ showLoading: false }); } };
  // 表頭排序：同欄再點＝反轉；換欄＝日期/數字欄預設降冪（新/大在前）、文字欄升冪（鍵集合與 tx-sort 不同，故本地綁）
  view().querySelectorAll('th.sortable').forEach((/** @type {any} */ el) => el.onclick = () => {
    nextSecSort(listSort, el.dataset.sort || 'tradeDate');   // 方向規則＝securities-view 的純函式（有考題）
    renderSecurities({ showLoading: false });
  });
  // 點列展開明細（點到列內按鈕/連結不觸發）
  view().querySelectorAll('tr.sec-row').forEach((/** @type {any} */ r) => r.onclick = (/** @type {any} */ e) => {
    if (e.target.closest('button, a, input, select')) return;
    r.nextElementSibling?.classList.toggle('open');
  });
  wireSecInfo();
  const reset = byId('resetSecFilters');
  if (reset) reset.onclick = () => resetSecuritiesFilters();
}

/** 就地解釋接線（data-sec-info → openInfo；同 goal-tracking 的 data-goal-info 前例）。 */
function wireSecInfo() {
  view().querySelectorAll('[data-sec-info]').forEach((/** @type {any} */ b) => b.onclick = () => {
    const key = String(b.dataset.secInfo || '');
    const info = Object.hasOwn(SECURITIES_INFO, key) ? SECURITIES_INFO[/** @type {keyof typeof SECURITIES_INFO} */ (key)] : null;
    if (info) openInfo(info.title, info.html, { size: 'sm' });
  });
}

// 「同一套同步」（藍圖 §二＋A′ 裁決 2026-07-24）：呼叫與投資組合頁**相同的** POST /api/ib/sync＋共用
// 回報翻譯 ibSyncFeedback（按鈕文案已講明會一併更新持股與現金）。「可能已出清」只提醒＋指路投組頁
//（Codex S3r2#3）——刪持股的動作留在投資組合頁，查帳頁不做（A′：不自打「頁面上沒有編輯持股功能」）。
function setSecuritiesSyncButtonsBusy(busy) {
  document.querySelectorAll('#secIbSync, #emptySecIbSync').forEach((/** @type {any} */ btn) => {
    btn.disabled = busy;
    if (busy) btn.textContent = 'IBKR 同步中…（有時要等一分鐘左右）';
    else btn.innerHTML = icon('download', 16) + '同步 IBKR 與投資組合';
  });
}

async function syncIbFromSecurities() {
  const seqAtStart = currentRouteSeq();
  syncing = true;
  setSecuritiesSyncButtonsBusy(true);
  dropSyncDone();   // 不拿掉的話，這一次失敗，紅字過一會兒就不見，畫面上只剩那一句，會以為這一次也做完了
  try {
    const result = await syncIbThenQuotes(api);
    dayRefresh.priced(result.quotes);
    const feedback = ibSyncFeedback(result, moneyCur);
    for (const f of feedback) toast(f.message, f.error);
    const notice = missingHoldingsNotice(result.missing);
    if (notice) toast(notice, true);
    const hasSyncWarning = feedback.some((f) => f.error) || !!notice;
    securitiesSyncWarning = hasSyncWarning
      ? 'IBKR 同步部分完成：部分資料沿用舊值或被略過，請先處理同步提醒再確認投資組合'
      : '';
    securitiesNotice = hasSyncWarning ? '' : SYNC_DONE;
    synced++;
    if (seqAtStart === currentRouteSeq()) renderSecurities();
    else dayRefresh.redraw();   // 他已經去了別頁：那一頁的總資產也要換成新的
  } catch (err) {
    toast('IBKR 同步失敗：' + /** @type {any} */ (err).message, true);
  } finally {
    syncing = false;
    setSecuritiesSyncButtonsBusy(false);
  }
}

// ---- 台新對帳單上傳（藍圖 §五/§七）：選檔＋密碼 → 預覽 → 確認匯入（伺服器端重新解析，不信前端列）----
// fileToBase64 已歸戶 file-util.js（系統優化 U1）
function openSecUpload(/** @type {boolean} */ pwSet) {
  /** @type {File|null} */
  let file = null;
  openForm({
    title: '上傳台新證券對帳單',
    fields: [
      { key: 'file', label: '對帳單檔案（台新證券寄的電子對帳單 PDF）', type: 'file', full: true },
      { key: 'password', type: 'password', full: true,
        label: pwSet ? 'PDF 密碼（已存過：留空＝用已存的）' : 'PDF 密碼（通常是身分證字號；到「設定」存起來可免每次輸入）' },
    ],
    onMount: (/** @type {any} */ root) => {
      const inp = root.querySelector('#f_file');
      if (inp) { inp.accept = '.pdf,application/pdf'; inp.onchange = () => { file = inp.files?.[0] || null; }; }
    },
    onSubmit: async (d) => {
      if (!file) throw new Error('請先選擇對帳單 PDF');
      const b64 = await fileToBase64(file);
      const pw = String(d.password || '');
      const p = await api('/securities/preview', { method: 'POST', body: pw ? { file: b64, password: pw } : { file: b64 } });
      setTimeout(() => openSecPreview(p, b64, pw), 0);   // openForm 成功後清 #modal-root，預覽窗延到關閉之後再畫（同 transactions 前例）
    },
  });
}

/** 預覽彈窗：blockers 存在＝不畫確認鈕（fail-closed）；確認＝把**原始檔**再送 import（後端重解析）。
 * 外殼走 openModalShell（U3 試點）；內容按鈕與送出鎖照舊自理。 */
function openSecPreview(/** @type {any} */ p, /** @type {string} */ b64, /** @type {string} */ password) {
  const ok = canImportPreview(p);
  const { root, close } = openModalShell({
    title: '台新證券對帳單預覽', size: 'xl',
    bodyHtml: `${previewBodyHtml(p, FMT)}
      <div class="form-actions">
        <button type="button" class="btn-ghost" data-cancel>取消</button>
        ${ok ? `<button type="button" class="btn" id="secDoImport">確認匯入 ${p.counts.importable} 筆</button>` : ''}
      </div>`,
  });
  root.querySelector('[data-cancel]').onclick = close;
  const btn = byId('secDoImport');
  if (btn) btn.onclick = async () => {
    btn.disabled = true;   // 防雙擊重複送
    const seqAtStart = currentRouteSeq();   // 守門（自審 r1#2）：等待匯入期間使用者可能切走頁（modal 擋不住上一頁/hash），回來不可蓋掉新頁面
    try {
      const out = await api('/securities/import', { method: 'POST', body: password ? { file: b64, password } : { file: b64 } });
      close();
      const message = `已匯入 ${out.imported} 筆證券交易${out.skippedDup ? `（略過已存在 ${out.skippedDup} 筆）` : ''}`;
      toast(message);
      if (seqAtStart === currentRouteSeq()) {
        securitiesNotice = message;
        renderSecurities();
      }
    } catch (err) { btn.disabled = false; toast('匯入失敗：' + /** @type {any} */ (err).message, true); }
  };
}

// ---- 匯入紀錄與後悔機制（藍圖 §八）：台新批次可整批刪除重匯；IBKR 批次不提供刪除 ----
let batchOpenSeq = 0;

async function openSecBatches() {
  const opening = ++batchOpenSeq;
  const initialRevision = batchRevision;
  const host = byId('modal-root'), hash = window.location.hash, nav = currentNavSeq();
  const untouched = watchModalRoot();
  const canOpen = () => opening === batchOpenSeq && host === byId('modal-root')
    && hash === window.location.hash && nav === currentNavSeq() && untouched();
  let batches;
  try { batches = (await api('/securities/batches')).batches || []; }
  catch (err) {
    if (canOpen()) toast('讀取匯入紀錄失敗：' + /** @type {any} */ (err).message, true);
    return;
  }
  if (!canOpen()) return;
  if (initialRevision !== batchRevision) {
    toast('匯入紀錄在讀取期間有變動，請重新開啟確認。', true);
    return;
  }
  coverBatchResults('batches', initialRevision);
  const srcName = (/** @type {string} */ s) => s === 'ibkr' ? 'IBKR' : s === 'taishin' ? '台新證券' : (s || '—');
  const rowHtml = (/** @type {any} */ b) => `<tr>
    <td>${esc(srcName(b.source))}</td>
    <td class="muted">${esc(b.account || '—')}</td>
    <td class="nowrap">${esc(b.minDate || '')}${b.maxDate && b.maxDate !== b.minDate ? `〜${esc(b.maxDate)}` : ''}</td>
    <td class="num">${b.count} <span class="muted">（買 ${b.buyCount}／賣 ${b.sellCount}）</span></td>
    <td class="muted nowrap">${esc(localDateTime(b.importedAt))}</td>
    <td>${b.source === 'taishin'
      ? `<button class="btn-danger btn-sm" data-delbatch="${esc(b.batchId)}" title="整批刪除（刪掉後可重新上傳同一份對帳單）">${icon('trash', 15)}</button>`
      : '<span class="muted" title="IBKR 同步批次不提供整批刪除（避免誤刪長期歷史）；重新同步同一期間，IBKR 給的交易編號沒變、這裡也讀得懂的會更新">—</span>'}</td>
  </tr>`;
  const { root, close } = openModalShell({
    title: '匯入紀錄', size: 'lg',
    bodyHtml: `
      <p class="muted" style="font-size:12px;margin-bottom:10px">台新批次可整批刪除後重新上傳（後悔藥）；IBKR 同步批次不提供刪除，歷史不會消失。資料有誤時重新同步同一期間：IBKR 給的交易編號沒變、這裡也讀得懂的那幾筆會更新，其他的照舊。</p>
      <div class="tbl-wrap"><table>
        <thead><tr><th>來源</th><th>帳戶</th><th>期間</th><th class="num">筆數</th><th>匯入時間</th><th></th></tr></thead>
        <tbody>${batches.map(rowHtml).join('') || '<tr><td colspan="6" class="empty">還沒有任何匯入或同步。</td></tr>'}</tbody>
      </table></div>
      <div class="form-actions"><button type="button" class="btn" data-close>關閉</button></div>`,
  });
  root.querySelector('[data-close]').onclick = close;
  const dialog = root.querySelector('.modal'), table = dialog.querySelector('tbody');
  const owns = watchModalRoot();
  const samePage = () => hash === window.location.hash && nav === currentNavSeq();
  const active = () => samePage() && opening === batchOpenSeq && root === byId('modal-root')
    && dialog === root.querySelector('.modal') && owns();
  let readSeq = 0, snapshotRevision = initialRevision;
  const readBatches = async () => {
    if (!active()) return;
    const reading = ++readSeq, revision = batchRevision;
    try {
      const next = (await api('/securities/batches')).batches || [];
      if (!active() || reading !== readSeq) return;
      if (revision !== batchRevision) throw new Error('資料在讀取期間有變動');
      batches = next;
      snapshotRevision = revision;
      table.innerHTML = batches.map(rowHtml).join('') || '<tr><td colspan="6" class="empty">還沒有任何匯入或同步。</td></tr>';
      coverBatchResults('batches', revision);
      bindRows();
    } catch (err) {
      if (active() && reading === readSeq) toast('匯入紀錄更新失敗，請關閉後重新開啟確認：' + /** @type {any} */ (err).message, true);
    }
  };
  const bindRows = () => table.querySelectorAll('[data-delbatch]').forEach((/** @type {any} */ btn) => {
    const row = btn.closest('tr'), rowRevision = snapshotRevision;
    const id = btn.dataset.delbatch || '';
    const matches = batches.filter((/** @type {any} */ b) => b.batchId === id);
    const b = matches[0];
    const eligible = () => active() && row.parentElement === table && row.contains(btn)
      && rowRevision === snapshotRevision && id && matches.length === 1 && b.source === 'taishin'
      && !(batchResults.get(id)?.revision > rowRevision);
    btn.disabled = batchOperations.has(id) || batchResults.get(id)?.revision > rowRevision;
    btn.onclick = async () => {
      if (!eligible() || batchOperations.has(id)) return;
      const operation = {};
      batchOperations.set(id, operation);
      try {
        if (!window.confirm(`確定整批刪除這 ${b ? b.count : ''} 筆台新交易（${b ? b.minDate : ''}〜${b ? b.maxDate : ''}）嗎？\n刪除後可重新上傳同一份對帳單補回。`)) return;
        if (!eligible()) return;
        btn.disabled = true;
        let out, failure;
        try { out = await api('/securities/batch/delete', { method: 'POST', body: { batchId: id } }); }
        catch (err) { failure = err; }
        const confirmed = !failure && out?.ok === true && out.batchId === id;
        batchResults.set(id, { revision: ++batchRevision, page: false, batches: false });
        if (!active() || batchOperations.get(id) !== operation) return;
        if (!confirmed) {
          toast('刪除結果尚未確認，正在重新讀取資料確認。', true);
          await Promise.all([readBatches(), renderSecurities({ canCommit: samePage })]);
          return;
        }
        const message = Number.isSafeInteger(out.deleted) && out.deleted >= 0
          ? `已刪除 ${out.deleted} 筆證券交易` : '證券批次已刪除，請重新載入確認筆數。';
        toast(message);
        securitiesNotice = message;
        // 兩域各自收尾；批次窗更新不能撤銷已接受的主列表讀取。
        await Promise.all([readBatches(), renderSecurities({ canCommit: samePage })]);
      } finally {
        if (batchOperations.get(id) === operation) batchOperations.delete(id);
        coverBatchResults('page', -1);
        if (active()) bindRows();
      }
    };
  });
  bindRows();
}
