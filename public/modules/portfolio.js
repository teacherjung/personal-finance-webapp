// @ts-check
// 投資組合：核心–衛星架構儀表板
// 頁面順序：投資哲學 → 紀律檢查 → 幣別曝險 → IB現金流 → 交易摘要 → 持股曝險(區域) → 投資分層 → 持股佔比(圓環) → 持股表 → 願望清單 → CAPE → 投入vs市值 → 個股研究卡
import { api, view, byId, esc, moneyCur, todayStr, parseLocalDate, openForm, openInfo, openPrintWindow, confirmDelete, toast, currentRouteSeq, dayRefresh } from '../app.js';
import { buildPortfolioModel } from './portfolio-model.js';
import { loanDay, loanNote, stockNote } from './ib-leverage.js';
import { useUpdatedWeights } from './portfolio-exposure.js';
import { paintPhilosophy, readPhilosophy } from './philosophy-actions.js';
import { buildPortfolioPageState } from './portfolio-state.js';
import { buildPortfolioReport } from './portfolio-report.js';
import { incomeActivityHtml, tradesActivityHtml, dividendActivityHtml } from './portfolio-activity.js';
import { bindDividendActions } from './portfolio-dividend-actions.js';
import {
  companiesSection,
  disciplineSection,
  fxSection,
  holdingsDonut,
  layerSection,
  LAYERS,
  LAYER_ORDER,
  regionSection
} from './portfolio-visuals.js';
import { capeInfoOf } from './portfolio-valuation.js';
import { holdingsTableHtml, watchlistSectionHtml } from './portfolio-tables.js';
import { researchSectionHtml } from './portfolio-research.js';
import {
  portfolioHeaderHtml,
  portfolioSummaryHtml,
  valuationPlaceholdersHtml,
  xirrSectionHtml
} from './portfolio-overview.js';
import { investmentChartConfig } from './portfolio-chart.js';
import { createPortfolioEditors } from './portfolio-editors.js';
import { createPortfolioRemoteActions } from './portfolio-remote-actions.js';
import { createPortfolioValuationActions } from './portfolio-valuation-actions.js';
import { createPortfolioInfoActions } from './portfolio-info-actions.js';
import { createPortfolioResearchActions } from './portfolio-research-actions.js';
import { formatPercent, formatPortfolioMoney } from './portfolio-format.js';
import { followPage, handNumbers, holdLate, pageDraws, swap, typedOut } from './hold-place.js';

// 雙計價顯示：TWD（台幣計價，單位「萬」）或 USD（美元計價，單位「K」），記在 localStorage
let viewCur = localStorage.getItem('pf_viewCur') || 'TWD';
let usdRate = 32;
// 投資原則凍結名單（每次 render 重算；供「編輯持股」加碼警告用）
let FREEZE = { symbols: new Set(), regions: new Set(), equity: false };
const MONEY = (twd) => formatPortfolioMoney(twd, { viewCurrency: viewCur, usdRate });
// app.js 與頁面模組互相 import；要到使用時才讀 esc，避免頂層循環 import 的 TDZ 白屏。
/** @type {'live'|'default'} */
let usdRateSource = 'default';   // 美元匯率是「抓到的」還是「預設值」（丙-2：台幣換算要標）
const activityOptions = () => ({ escapeHtml: esc, viewCurrency: viewCur, usdRate, usdRateSource });
const visualFormatters = () => ({ escapeHtml: esc, formatMoney: MONEY, formatPercent });
const tableFormatters = () => ({ escapeHtml: esc, formatMoney: MONEY, formatPercent });

let lineChart = null;
const draws = pageDraws();

// 持股表排序（分組內排序，市值/損益/報酬率/佔比）
let hSortKey = localStorage.getItem('pf_hSortKey') || 'value';
let hSortDir = localStorage.getItem('pf_hSortDir') || 'desc';

/** @param {() => void} [beforeDraw] 不是他換頁、只是數字換新的時候才給：資料到了、還沒換掉舊畫面時呼叫一次 */
export async function renderPortfolio(beforeDraw) {
  const seq = currentRouteSeq(), draw = draws(Boolean(beforeDraw));
  const isCurrentRoute = () => seq === currentRouteSeq();
  const isCurrentRender = () => isCurrentRoute() && draw.counts();
  const isShown = () => isCurrentRoute() && draw.shown();
  const rerenderIfCurrentRoute = () => { if (isCurrentRoute()) renderPortfolio().catch((e) => toast('畫面更新失敗：' + e.message, true)); };   // 人已經走了的，讀不到也不會丟出來
  let read;
  try {
    read = await Promise.all([
      api('/holdings'), api('/watchlist'), api('/research'), api('/settings'), api('/portfolioSnapshots'), api('/accounts'), api('/ibTrades'), api('/summary'), readPhilosophy()
    ]);
  } catch (e) {
    if (!isCurrentRender()) return;   // 已經被後面那次取代：丟出去的話，新畫好的這一頁會被換成「載入失敗」
    throw e;
  }
  const [holdings, watchlist, research, settings, psnaps, accounts, ibTrades, summary] = read;
  if (!isCurrentRender()) return;   // 切頁或同頁已有更新一代 render：舊請求都不可再動 DOM／圖表。
  if (beforeDraw) {
    await typedOut(view());   // 檢查點那一格可能正在打注音
    if (!isCurrentRender()) return;
    beforeDraw();
  }
  if (lineChart) { lineChart.destroy(); lineChart = null; }
  useUpdatedWeights(summary.etfWeights?.updated);   // 要在算曝險之前
  const {
    fx, rows, total, totalCost, totalPnl,
    bondV, goldV, eqV, ibValTwd, loanTwd, netEquity, leverage, ibBasis,
    goldAll, cashV, allBase, stockRows, bondRows, goldRows,
    cashAccounts, goldAccounts, regionMap, regionSources, missingFx, defaultFx, fxSources
  } = buildPortfolioModel(holdings, accounts, settings);
  const syncDay = loanDay(ibBasis);
  usdRate = fx.USD; usdRateSource = fxSources?.USD === 'live' ? 'live' : 'default';
  const {
    layerValues: layerV, qqqmShare, qqqmMax, netWorth,
    caps: CAPS, freeze, xirr: xr
  } = buildPortfolioPageState({
    rows, regionMap, equityValue: eqV, summary, settings,
    snapshots: psnaps, totalCost, totalValue: total,
    ibTrades, parseLocalDate, layers: LAYERS   // XIRR 的匯率由 settings 自己解（同一張表）
  });
  FREEZE = freeze;
  const editors = createPortfolioEditors({
    api,
    openForm,
    toast,
    rerender: rerenderIfCurrentRoute,
    confirmFreeze: message => window.confirm(message),
    getFreeze: () => FREEZE,
    getHoldings: () => holdings,
    layers: LAYERS,
    layerOrder: LAYER_ORDER
  });
  const remoteActions = createPortfolioRemoteActions({
    api,
    getElement: byId,
    toast,
    priced: dayRefresh.priced,
    redraw: dayRefresh.redraw,
    today: todayStr,
    formatOriginalMoney: moneyCur,
    confirmMissing: message => window.confirm(message)
  });
  const valuationActions = createPortfolioValuationActions({
    api,
    getElement: byId,
    openForm,
    openInfo,
    toast,
    rerender: rerenderIfCurrentRoute,
    isCurrentRender: isShown,
    swap,
    escapeHtml: esc,
    formatPercent
  });
  const infoActions = createPortfolioInfoActions({
    getElement: byId,
    getAll: selector => view().querySelectorAll(selector),
    openInfo,
    follow: (box, html) => followPage(box, next => swap(box, html(next))),
    escapeHtml: esc,
    formatMoney: MONEY
  });
  const researchActions = createPortfolioResearchActions({
    api,
    getElement: byId,
    getAll: selector => view().querySelectorAll(selector),
    openForm,
    toast,
    rerender: dayRefresh.redraw,   // 存的途中他可能走開又回來：回來那次讀到的還沒有這一筆，不重讀就看不到；別格打到一半的字也要留著
    today: todayStr
  });

  // 估值那兩塊要再問一次才有數字。他剛改好設定的那一次、和代替它畫的那一次，不先擺舊的：上面還是改之前的數字，按「手動設定」打開的也是
  const instead = draw.show(), late = beforeDraw && !instead ? holdLate(view(), '#signalsBody', '#capeBody') : () => {};
  view().innerHTML = `
    ${portfolioHeaderHtml(viewCur)}
    ${portfolioSummaryHtml({ total, totalCost, totalPnl, eqV, bondV, cashV, goldAll, allBase, leverage, netEquity, loanTwd, syncDay, levCap: CAPS.lev, missingFx, defaultFx }, { escapeHtml: esc, formatMoney: MONEY })}

    <div id="philosophyBlock"></div>
    ${disciplineSection(rows, regionSources, eqV, netWorth, leverage, CAPS, ibValTwd, loanTwd, visualFormatters(), `股票：${stockNote(ibBasis, esc)}借款：${loanNote(ibBasis)}`)}
    ${fxSection(rows, accounts, fx, visualFormatters())}
    ${incomeActivityHtml(settings, activityOptions())}
    ${dividendActivityHtml(settings, { escapeHtml: esc, formatCurrency: moneyCur })}
    ${tradesActivityHtml(ibTrades, settings, activityOptions())}
    ${regionSection(regionSources, eqV, visualFormatters())}
    ${companiesSection(rows, eqV, visualFormatters())}
    ${layerSection(layerV, total, visualFormatters())}
    ${holdingsDonut(rows, total, visualFormatters())}
    ${holdingsTableHtml(rows, total, { sortKey: hSortKey, sortDir: hSortDir, formatters: tableFormatters() })}
    ${watchlistSectionHtml(watchlist, tableFormatters())}

    ${valuationPlaceholdersHtml()}
    ${xirrSectionHtml(xr, { escapeHtml: esc })}

    ${researchSectionHtml(rows, research, { escapeHtml: esc, formatPercent })}
  `;

  remoteActions.paint();
  paintPhilosophy();
  bindDividendActions({ income: settings.ib?.income, getElement: byId, isCurrentRender: isShown });

  // ---- handlers ----
  byId('addHolding').onclick = () => editors.openHolding(null);
  byId('refreshQuotes').onclick = (e) => remoteActions.refreshQuotes(e.currentTarget, holdings, watchlist);   // currentTarget＝按鈕本身（e.target 可能是內層圖示，disabled 會設錯對象，自主體檢）
  byId('printPortfolio').onclick = () => printPortfolioReport({
    rows, accounts, fx, fxSources, settings, ibTrades, total, totalCost, totalPnl,
    layerV, regionSources, eqV, bondV, goldAll,
    loanTwd, netEquity, leverage, syncDay
  });
  byId('ibSync').onclick = (/** @type {any} */ e) => remoteActions.syncIb(e.currentTarget);
  view().querySelectorAll('.fee-tog[data-cur]').forEach(t => t.onclick = () => {
    // 只有「已經選了它、畫面也換好了」才不用動：沒換成的再按一次要再試，還沒換好就改按原來那顆的要換回來
    if (viewCur !== t.dataset.cur || !t.classList.contains('on')) { viewCur = t.dataset.cur; try { localStorage.setItem('pf_viewCur', viewCur); } catch {} rerenderIfCurrentRoute(); }
  });
  view().querySelectorAll('th[data-hsort]').forEach(th => th.onclick = () => {
    const k = th.dataset.hsort;
    if (hSortKey === k) hSortDir = hSortDir === 'asc' ? 'desc' : 'asc';
    else { hSortKey = k; hSortDir = 'desc'; }
    try { localStorage.setItem('pf_hSortKey', hSortKey); localStorage.setItem('pf_hSortDir', hSortDir); } catch {}
    rerenderIfCurrentRoute();
  });
  // ⏸ 休眠中：#fxBandEdit 只有在 fxGaugeHtml（目前停放、未插入頁面）渲染時才存在；
  //   等匯率儀表決定放回頁面時，控制器內的 openFxBands() 會一起恢復作用。
  //   註：fxHigh/fxLow 的「調整入口」現已改由設定頁「提醒門檻」管理（換匯提醒即時生效），
  //   控制器內停放的 openFxBands 若日後恢復，屬儀表上的便捷入口、非唯一調整途徑。
  const numbers = {
    ibTrades, total, equityValue: eqV, bondValue: bondV, goldValue: goldV,
    rows, totalCost, stockRows, allBase, bondRows,
    cashAccounts, cashValue: cashV, goldRows, goldAccounts, goldAll, caps: CAPS,
    etfWeightsCheckedAt: summary.etfWeights?.checkedAt || null
  };
  infoActions.bind(numbers);
  view().querySelectorAll('[data-edit-h]').forEach(b => b.onclick = () => editors.openHolding(holdings.find(h => h.id === b.dataset.editH)));
  view().querySelectorAll('[data-del-h]').forEach(b => b.onclick = () => {
    const h = holdings.find(x => x.id === b.dataset.delH);
    confirmDelete(h.symbol, () => api('/holdings/' + h.id, { method: 'DELETE' }));
  });
  const addW = byId('addWatch');
  if (addW) addW.onclick = () => editors.openWatch(null);
  view().querySelectorAll('[data-edit-w]').forEach(b => b.onclick = () => editors.openWatch(watchlist.find(w => w.id === b.dataset.editW)));
  view().querySelectorAll('[data-del-w]').forEach(b => b.onclick = () => {
    const w = watchlist.find(x => x.id === b.dataset.delW);
    confirmDelete(w.symbol, () => api('/watchlist/' + w.id, { method: 'DELETE' }));
  });
  researchActions.bind(research);

  drawInvestChart(psnaps, totalCost, total, !beforeDraw);
  late();
  valuationActions.bind(settings, qqqmShare, qqqmMax);
  handNumbers(numbers);
}

// 美元／台幣匯率儀表目前刻意停放；純 HTML 組裝已移到 portfolio-valuation.js 的 fxGaugeHtml。
// 要恢復時再 import 並插入 render；區間調整表單保留在下方，設定頁也有正式入口。

// ---- ⑥ 投入 vs 市值 ----
/** @param {any[]} psnaps @param {number} curCost @param {number} curValue @param {boolean} grow 線要不要從底下長出來：只是數字換新的時候不要 */
function drawInvestChart(psnaps, curCost, curValue, grow) {
  const ctx = byId('investChart');
  if (!ctx) return;
  const config = investmentChartConfig(psnaps, curCost, curValue, { viewCurrency: viewCur, usdRate });
  lineChart = new Chart(ctx, grow ? config : { ...config, options: { ...config.options, animation: false } });
}

// ---- 列印報表：投資組合（跟隨目前計價：台幣→元/萬、美元→USD/K，A4）----
async function printPortfolioReport(data) {
  let cape = null;
  try { cape = await api('/cape'); } catch {}
  const capeInfo = capeInfoOf(cape);
  const report = buildPortfolioReport({ ...data, capeInfo }, {
    viewCurrency: viewCur,
    generated: todayStr(),
    sortKey: hSortKey,
    sortDir: hSortDir,
    layers: LAYERS,
    layerOrder: LAYER_ORDER,
    escapeHtml: esc
  });
  openPrintWindow(report.title, report.extraCss, report.html);
}
