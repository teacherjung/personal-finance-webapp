// @ts-check
import { api, view, byId, wan, money, pct, esc, currentRouteSeq, currentNavSeq, watchModalRoot, openInfo, toast, bootSettled } from '../app.js';
import { CHART, PALETTE, AXIS, GRID, ACCENT, ACCENT_SOFT } from './theme.js';
import { icon } from './icons.js';
import { TIER_LABELS } from './signal-tiers.js';   // 估值檔位標籤（跳檔卡顯示「常態→加碼」用）
import { MONTHLY_REVIEW_INFO, monthlyReviewCardHtml, monthlyReviewChartConfig, unmatchedRefundInfoHtml, rewardInfoHtml } from './monthly-review-card.js';
import { GOAL_TRACKING_INFO, goalTrackingHtml } from './goal-tracking.js';
import { UPCOMING_INFO, upcomingPaymentsHtml } from './upcoming-payments.js';
import { openSubForm } from './subscriptions.js';   // 時間軸點一列＝開原本那三頁的編輯窗，不另做一份
import { openCardForm } from './cards.js';
import { openInsForm } from './insurance.js';
import { etfCheckBodyHtml, etfCheckCardHtml } from './etf-weight-check.js';
import { openModalShell } from './modal-shell.js';
import { FX_INFO_TITLE, FX_INFO_HTML } from './portfolio-info.js';   // 匯率說明（丙）與投資頁共用同一份
import {
  NET_WORTH_CHANGE_INFO,
  dashboardCashflowSeries,
  dashboardGuideState,
  dashboardMonthLabel,
  dashboardNetWorthChange,
  dashboardSnapshotSeries,
  leverageNote,
  tierZoneHtml,
} from './dashboard-forest.js';
import { bootStatusHtml, createBootStatusWatcher, BOOT_REQUEST_TIMEOUT_MS } from './boot-sequence.js';   // 「開 App 自動更新檢查」那一塊（格式出處＝#653 留言 5905965930）

let chartRefs = [];
let monthlyReviewChart = null;
let monthlyReviewRequest = 0;
let renderGeneration = 0;      // 存好一筆就地重畫時頁面沒換，路由序號不會動：連改兩筆會有兩代總覽同時在路上，靠它只認最後一代
let upcomingEditRequest = 0;   // 連點兩列時只認最後點的那一列
function destroyCharts() { chartRefs.forEach(c => c.destroy()); chartRefs = []; monthlyReviewChart = null; }

// 每日洞察（D4）：**一次 app-open 只抓一次 /insights**，且**等開機序列（bootSettled：開機自動更新五步全部結束）落定後才抓**。
// - 一次只抓：讀取＝更新書籤（看過了），開機重繪若每次重抓會把剛冒出的 🆕 秒吸收掉——快取整個 Promise，書籤只更新一次。
// - 等 boot 落定（Codex r14#1/#2）：①不擋總覽首屏——總覽用 /summary 即時出畫面，洞察慢慢補（不被外部估值 API 卡住）；
//   ②反映最新資料——在報價更新＋今天日線寫入之後才算差異，才不會「舊洞察＋新總覽」混用。抓失敗＝退回舊「需要處理」。
//   ③不跟開機後面幾步搶寫入——讀洞察會寫書籤，雲端模式下跟帳戶名對齊、店名整理同時寫會撞（#651 複審後掃）。
// 重新整理頁面（真正的「再次開啟」）＝模組重載→快取重置→重抓，語意正確。
let insightsPromise = null;
function fetchInsightsOnce() {
  if (!insightsPromise) insightsPromise = bootSettled.then(() => api('/insights')).catch(() => ({ error: true }));
  return insightsPromise;
}

// 開 App 自動更新檢查（裁示者 2026-09-30，#651 留言 5903711899；格式出處＝#653 留言 5905965930）：開機那幾步不跳提示，
// 改在總覽最下面寫出這次的結果，外加一行「更新洞察」（洞察是總覽自己抓的，不在開機那一串裡）。
// 畫法與「等開機、等洞察」的邏輯都在 boot-sequence.js（有考題）；這裡只接上 bootSettled、fetchInsightsOnce 與重畫。
/** @type {ReturnType<typeof createBootStatusWatcher>|null} */
let bootWatcher = null;
/** 第一次畫總覽時才建立。⚠️ 不可在模組頂層碰 bootSettled：本模組被 app.js import、那時它還沒宣告（循環 import）。 */
function watchBoot() {
  if (!bootWatcher) {
    bootWatcher = createBootStatusWatcher({
      settled: bootSettled, fetchInsights: fetchInsightsOnce, timeoutMs: BOOT_REQUEST_TIMEOUT_MS, onChange: repaintBootStatus });
  }
  bootWatcher.start();
}
/** 那一塊只在總覽上；不在總覽時找不到就不動（內容只看 watcher 的狀態，不看是哪一次畫出來的總覽）。 */
function repaintBootStatus() {
  const block = byId('bootStatusBlock');
  if (block) block.innerHTML = bootStatusHtml(bootWatcher?.state.report ?? null, bootWatcher?.state.insights, esc);
}

function currentMonthKey() {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
}

/** 大數字：單位縮小，數字才好認。只收 wan()、money() 的輸出，不收使用者文字。 @param {string} text */
const bigNumber = (text) => text.replace(/ ([萬元])$/, ' <small>$1</small>');

/** @param {any} change */
function netWorthChangeHtml(change) {
  if (change.status === 'missing-current') {
    return `<div class="kpi-v words dim">尚待本月快照</div>
      <div class="kpi-d">本月有快照後，才會與上月最後一次快照比較。</div>`;
  }
  if (change.status === 'missing-previous') {
    return `<div class="kpi-v words dim">尚無上月基準</div>
      <div class="kpi-d">已記下 ${esc(snapshotLabel(change.current, change.currentMonth))}；上個月沒有可比快照。</div>`;
  }
  const amount = Number(change.amount || 0);
  const cls = amount > 0 ? 'pos' : amount < 0 ? 'neg' : 'flat';
  const amountText = `${amount > 0 ? '+' : ''}${wan(amount)}`;
  const pctText = change.pct == null ? '' : `<span>（${change.pct > 0 ? '+' : ''}${pct(change.pct)}）</span>`;
  const previousLabel = snapshotLabel(change.previous, change.previousMonth);
  const note = change.status === 'zero-base'
    ? `${previousLabel}的淨資產為 0，百分比沒有可解讀的基準，因此只顯示金額。`
    : `與 ${previousLabel}相比`;
  return `<div class="kpi-v ${cls}">${bigNumber(amountText)}${pctText}</div><div class="kpi-d">${esc(note)}</div>`;
}

/** 負債占資產的長條；沒有資產時除不出比例，整條不畫。 @param {number} assets @param {number} liabilities */
function debtShareHtml(assets, liabilities) {
  if (!(assets > 0)) return '';
  const share = liabilities / assets * 100;
  return `<div class="forest-debt"><span>負債占資產</span><i aria-hidden="true"><b style="width:${Math.min(100, Math.max(0, share)).toFixed(1)}%"></b></i><strong>${pct(share)}</strong></div>`;
}

/** @param {any} row @param {string} month */
function snapshotLabel(row, month) {
  return /^\d{4}-\d{2}-\d{2}$/.test(String(row?.date || ''))
    ? `${row.date} 快照`
    : `${dashboardMonthLabel(month)}的快照`;
}

// 資產配置長條＋圖例（取代原本的甜甜圈；類別走 byClass，顏色固定對應）
const CLASS_COLOR = { 股票: CHART.blue, 債券: CHART.yellow, 現金: CHART.gray, 黃金: CHART.green };
function allocSection(byClass) {
  const entries = Object.entries(byClass || {}).filter(([, v]) => v > 0).sort((a, b) => b[1] - a[1]);
  if (!entries.length) return '<p class="empty">尚無資產資料。</p>';
  const total = entries.reduce((s, [, v]) => s + v, 0) || 1;
  const colorOf = (k, i) => (Object.hasOwn(CLASS_COLOR, k) && CLASS_COLOR[k]) || PALETTE[i % PALETTE.length];   // hasOwn（Codex r7#4）：自由輸入的資產類別撞原生屬性名會查到原型函式
  const bar = entries.map(([k, v], i) => `<i style="width:${(v / total * 100).toFixed(2)}%;background:${colorOf(k, i)}"></i>`).join('');
  const legend = entries.map(([k, v], i) => `<div class="dalloc-lg">
    <span class="dot" style="background:${colorOf(k, i)}"></span>${esc(k)}
    <span class="pc">${pct(v / total * 100)}</span><span class="amt">${wan(v)}</span></div>`).join('');
  return `<div class="dalloc-bar">${bar}</div><div class="dalloc-legend">${legend}</div>`;
}

// 提醒 → 「需要處理」清單（依嚴重度排序：高→中→訊）
const SEV = { danger: ['高', 'hi'], warn: ['中', 'mid'], info: ['訊', 'info'] };
const SEV_RANK = { danger: 0, warn: 1, info: 2 };
function actionList(reminders) {
  if (!reminders.length) return `<div class="dact-empty">${icon('check', 16)} 目前沒有需要處理的事項，財務狀況穩定。</div>`;
  const sorted = [...reminders].sort((a, b) => (SEV_RANK[a.level] ?? 3) - (SEV_RANK[b.level] ?? 3));
  return sorted.map(r => {
    if (r.etfCheck) return etfCheckCardHtml(r.etfCheck, { esc, icon });
    const [lab, cls] = SEV[r.level] || ['訊', 'info'];
    return `<div class="dact ${cls}">
      <span class="dact-sev">${lab}</span>
      <div class="dact-body"><div class="dact-t">${esc(r.title)}</div><div class="dact-d">${esc(r.detail)}</div></div>
      <span class="dact-tag">${esc(r.module)}</span>
    </div>`;
  }).join('');
}

// ---- 每日洞察引擎（D4）：把 /api/insights 的差異渲染成「總覽新聞牆」 ----
const MARKET_NAMES = { us: '美股', china: '中股', japan: '日股', korea: '韓股', taiwan: '台股' };

/** 跳檔白話解釋（openInfo 內容）。 @param {string} market @param {number} from @param {number} to */
function tierExplainHtml(market, from, to) {
  const name = MARKET_NAMES[market] || market;
  const dir = to > from ? '更便宜了（估值下降＝往後預期報酬變高）' : '更貴了（估值上升＝往後預期報酬變低）';
  const zone = tierZoneHtml(market, to);
  return `<p>${name} 的估值檔位從「${TIER_LABELS[from] ?? from}」變成「${TIER_LABELS[to] ?? to}」。</p>
    <p>規則說：這代表 ${name} ${dir}，目前落在 ${zone}。</p>
    <p class="muted small">檔位是「指標換檔」不是憑感覺——門檻與五市場詳情見投資組合頁的估值訊號儀表。</p>`;
}

/**
 * 動態洞察區（新聞牆）：🆕 新出現 → ✓ 已解除（報喜）→ 跳檔卡 → 持續中（收合）。平靜日只剩一行。
 * 當前提醒清單以 **summary.reminders 為準**（永遠有、含 detail），用 insights 的 key 集合分「新/持續」；
 * insights 抓不到（degraded/error）就整段退回舊「需要處理」平清單（原則5，不擋畫面）。
 * @param {any} ins @param {any[]} summaryReminders @returns {string}
 */
function insightSection(ins, summaryReminders) {
  if (!ins || ins.error) {
    return `<div class="dash-h">需要處理 <span class="dash-ct">${summaryReminders.length}</span></div>
      <div class="dact-list">${actionList(summaryReminders)}</div>`;
  }
  const newKeys = new Set((ins.reminders?.new || []).map((/** @type {any} */ r) => r.key));
  const newR = summaryReminders.filter(r => newKeys.has(r.key));
  // 等他核對的 ETF 比重卡不管新舊都放在外面：收進「持續中」，第二天打開就看不到要他決定的事了。
  const checks = summaryReminders.filter(r => r.etfCheck && !newKeys.has(r.key));
  const ongoing = summaryReminders.filter(r => !r.etfCheck && !newKeys.has(r.key));
  const cleared = ins.reminders?.cleared || [];
  const tiers = ins.tierChanges || [];
  const hasNews = newR.length || cleared.length || tiers.length;
  // 「平靜」只看有沒有新變化：一件沒處理的高、中級提醒從第二次打開起就不算新（全盤評估實跑：逾期保單隔天就變一切正常）。
  // 所以還有 warn／danger 時不寫「一切正常」，那幾件也直接攤開，不收在「持續中」裡。
  const urgent = ongoing.filter(r => r.level === 'warn' || r.level === 'danger').length;
  const pending = [urgent ? `${urgent} 件要處理` : '', checks.length ? `${checks.length} 件待確認` : ''].filter(Boolean).join('、');
  const checksHtml = checks.length ? `<div class="dins-list">${checks.map(r => etfCheckCardHtml(r.etfCheck, { esc, icon })).join('')}</div>` : '';
  const ongoingBlock = checksHtml + (ongoing.length
    ? `<details class="dins-ongoing"${urgent ? ' open' : ''}><summary>持續中 ${ongoing.length} 項</summary><div class="dact-list">${actionList(ongoing)}</div></details>`
    : '');

  // 沒有新變化、洞察卻不算平靜的兩種情況：今天市場大動，或唯一那則新提醒剛處理完——兩種都不能寫「一切正常」。
  if (!hasNews && (ins.calm || !ins.firstRun)) {
    const line = pending
      ? `<div class="dcalm pending">${ins.calm ? '沒有新變化' : '沒有新的提醒'}，還有 ${pending}</div>`
      : ins.calm ? `<div class="dcalm">${icon('check', 16)} 今天市場平靜，一切正常 ✓</div>` : '<div class="dcalm quiet">沒有新的提醒</div>';
    return `<div class="dash-h">今日洞察</div>
      ${line}
      ${ongoingBlock}`;
  }
  const newHtml = newR.map(r => r.etfCheck ? etfCheckCardHtml(r.etfCheck, { esc, icon }) : `<div class="dins-item new">🆕 <div class="dins-body"><div class="dins-t">${esc(r.title)}</div>${r.detail ? `<div class="dins-d">${esc(r.detail)}</div>` : ''}</div></div>`).join('');
  const clearedHtml = cleared.map((/** @type {any} */ r) => `<div class="dins-item cleared">✓ <div class="dins-body"><div class="dins-t">已解除：${esc(r.title)} 👍</div></div></div>`).join('');
  const tierHtml = tiers.map((/** @type {any} */ c, /** @type {number} */ i) => `<div class="dins-item tier">🔀 <div class="dins-body"><div class="dins-t">${MARKET_NAMES[c.market] || c.market} 估值 ${TIER_LABELS[c.from] ?? c.from} → ${TIER_LABELS[c.to] ?? c.to}</div></div><button class="dins-info info-link" data-tier="${i}">白話</button></div>`).join('');
  return `${ins.firstRun ? '<div class="dash-h">今日洞察</div>' : `<div class="dash-h ruled">${icon('bell', 18)}上次查看後的更新</div>`}
    <div class="dins-list">${newHtml}${clearedHtml}${tierHtml}</div>
    ${ongoingBlock}`;
}

// 跳檔卡「白話」按鈕事件掛載（patch 進洞察區後重掛）。
function wireTierButtons(ins) {
  const tiers = (ins && ins.tierChanges) || [];
  view().querySelectorAll('.dins-info[data-tier]').forEach(b => {
    const el = /** @type {HTMLElement} */ (b);
    el.onclick = () => {
      const c = tiers[Number(el.dataset.tier)];
      if (c) openInfo(`${MARKET_NAMES[c.market] || c.market} 估值跳檔`, tierExplainHtml(c.market, c.from, c.to), { size: 'sm' });
    };
  });
}

/** 「核對資料」：開視窗逐國比，決定要不要改用。 @param {any[]} reminders */
function wireEtfChecks(reminders) {
  view().querySelectorAll('[data-etf-check]').forEach(button => {
    const el = /** @type {HTMLElement} */ (button);
    const check = reminders.find(r => r.etfCheck?.symbol === el.dataset.etfCheck)?.etfCheck;
    if (check) el.onclick = () => openEtfCheck(check);
  });
}

/** @param {import('./etf-weight-check.js').EtfCheck} check */
function openEtfCheck(check) {
  const { root, close } = openModalShell({ title: `${check.symbol} 的國家比重：核對資料`, size: 'md', bodyHtml: etfCheckBodyHtml(check, { esc }) });
  const buttons = [...root.querySelectorAll('[data-etf-use]')];
  for (const button of buttons) button.onclick = async () => {
    const use = button.dataset.etfUse === 'true', seq = currentRouteSeq();
    for (const each of buttons) each.disabled = true;   // 防連按：兩個決定不可以都送出去
    try {
      await api('/etf-weights/decide', { method: 'POST', body: { symbol: check.symbol, asOf: check.asOf, use } });
      close();
      toast(use ? `${check.symbol} 已改用 ${check.asOf.replaceAll('-', '/')} 的國家比重` : `${check.symbol} 維持原本的國家比重`);
      if (seq === currentRouteSeq()) renderDashboard();
    } catch (err) {
      for (const each of buttons) each.disabled = false;
      toast('沒有存成：' + /** @type {any} */ (err).message, true);
    }
  };
}

// 洞察抓到後**就地補上**動態三段（不阻塞首屏）。已切頁、或總覽又重畫過，就不動 DOM。
function patchInsights(ins, s, isCurrent) {
  if (!isCurrent()) return;
  const block = byId('insightBlock');
  if (block) { block.innerHTML = insightSection(ins, s.reminders); wireTierButtons(ins); wireEtfChecks(s.reminders); }
}

function wireMonthlyReviewInfo(review) {
  const block = byId('monthlyReviewBlock');
  if (!block) return;
  block.querySelectorAll('[data-mr-info]').forEach(button => {
    const el = /** @type {HTMLElement} */ (button);
    el.onclick = () => {
      const key = String(el.dataset.mrInfo || '');
      const info = Object.hasOwn(MONTHLY_REVIEW_INFO, key) ? MONTHLY_REVIEW_INFO[key] : null;
      if (!info) return;
      const html = key === 'refund' ? unmatchedRefundInfoHtml(review, { esc, money })
        : key === 'cashback' ? rewardInfoHtml(review, { esc, money })
        : info.html;
      openInfo(info.title, html, { size: key === 'refund' ? 'md' : 'sm' });
    };
  });
}

function drawMonthlyReview(review, seq) {
  if (monthlyReviewChart) {
    monthlyReviewChart.destroy();
    chartRefs = chartRefs.filter(c => c !== monthlyReviewChart);
    monthlyReviewChart = null;
  }
  const ctx = byId('monthlyReviewChart');
  if (!ctx || !review?.months?.length) return;
  monthlyReviewChart = new Chart(ctx, monthlyReviewChartConfig(review, {
    money,
    onSelect: (month) => selectMonthlyReview(month, seq),
  }));
  chartRefs.push(monthlyReviewChart);
}

function renderMonthlyReview(review, seq) {
  if (seq !== currentRouteSeq()) return;
  const block = byId('monthlyReviewBlock');
  if (!block) return;
  block.removeAttribute('aria-busy');
  block.innerHTML = monthlyReviewCardHtml(review, { esc, money, wan, pct });
  wireMonthlyReviewInfo(review);
  drawMonthlyReview(review, seq);
}

async function selectMonthlyReview(month, seq) {
  const request = ++monthlyReviewRequest;
  const block = byId('monthlyReviewBlock');
  if (block) block.setAttribute('aria-busy', 'true');
  try {
    const review = await api(`/monthly-review?month=${encodeURIComponent(month)}`);
    if (seq !== currentRouteSeq() || request !== monthlyReviewRequest) return;
    renderMonthlyReview(review, seq);
  } catch {
    if (seq === currentRouteSeq() && request === monthlyReviewRequest) {
      if (block) block.removeAttribute('aria-busy');
      toast('月度回顧切換失敗，請稍後再試。', true);
    }
  }
}

/** @param {() => void} [beforeDraw] 資料到了、還沒換掉舊畫面時呼叫一次 */
export async function renderDashboard(beforeDraw) {
  const seq = currentRouteSeq(), generation = ++renderGeneration;
  const isCurrent = () => seq === currentRouteSeq() && generation === renderGeneration;
  ++monthlyReviewRequest;   // 讓上一代總覽仍在路上的月份切換結果失效。
  // /summary 與本機月度回顧並行；外部資料較慢的 /insights 仍在 bootSettled 後非阻塞補上。
  let s, review;
  try { [s, review] = await Promise.all([api('/summary'), api('/monthly-review').catch(() => null)]); }
  catch (e) {
    if (!isCurrent()) return;   // 已經被後面那次取代：丟出去的話，router 會把新畫好的總覽換成「載入失敗」
    throw e;
  }
  if (!isCurrent()) return;   // 期間切走了頁、或又重畫了一次，就別動 DOM/圖表（Codex r10#6：router 事後檢查太晚，寫入在 render 內部）
  beforeDraw?.();
  destroyCharts();

  const cf = s.cashflow;
  const month = /^\d{4}-(0[1-9]|1[0-2])$/.test(String(cf?.month || '')) ? String(cf.month) : currentMonthKey();
  const snapshots = dashboardSnapshotSeries(s.snapshots, month);
  const cashflowRows = dashboardCashflowSeries(s.cashflowHistory, month);
  const netWorthChange = dashboardNetWorthChange(s.snapshots, month);
  const guide = dashboardGuideState(s.reminders);
  const goalHtml = goalTrackingHtml(s.goalTrack, { wan, pct });
  // 合計是 0 不等於沒記帳：同月一筆支出、一筆等額退回就會互抵，所以再看逐月清單有沒有這個月。
  const hasCashflow = Boolean(cf.income || cf.expense) || cashflowRows.some(row => row.month === month && row.net !== null);
  const pnl = s.ib.totalPnl;
  const attention = s.reminders.filter(r => r.level === 'warn' || r.level === 'danger');
  const fxFacts = fxFactHtml(s.defaultFx, s.missingFx);

  // 融資槓桿 KPI（後端 summary 已提供 leverage / mcDist / hasLoan）
  const lev = s.ib || {};
  const levOver = s.reminders.some(r => r.key === 'ib-leverage' && (r.level === 'warn' || r.level === 'danger'));
  let levVal, levSub, levCls = 'words';   // 沒有倍數、只有文字時字要小一點
  if (!lev.hasLoan) { levVal = '無融資'; levSub = '目前未使用槓桿'; }
  else if (lev.equityWiped || !Number.isFinite(Number(lev.leverage)) || lev.leverage == null) {
    levVal = '⚠️ 淨值為負'; levSub = '借款已超過持股市值，請立即確認 IBKR'; levCls = 'words warn';
  } else {
    levVal = `${Number(lev.leverage).toFixed(2)}x`;
    levCls = levOver ? 'warn' : '';
    levSub = leverageNote(s.reminders, lev.mcDist);
  }

  view().innerHTML = `
    <section class="forest-overview" aria-label="理財中心總覽">
      <h1 class="forest-overview-heading">總覽</h1>
      <div class="forest-scene-summary">
        <div class="kpi forest-networth">
          <div class="kpi-lab">淨資產</div>
          <div class="kpi-v">${bigNumber(wan(s.netWorth))}</div>
          <div class="kpi-d">${attention.length
    ? `<button type="button" id="attentionOpen">${icon('notice', 14)}${attention.length} 件要注意${icon('chevron-right', 13)}</button>`
    : '<em>目前沒有要注意的</em>'}</div>
        </div>
        <div class="kpi forest-month-change">
          <div class="kpi-lab">本月淨資產變動<button type="button" class="info-link kpi-help" id="netWorthChangeInfo">${icon('help', 14)}計算方式</button></div>
          ${netWorthChangeHtml(netWorthChange)}
        </div>
        <div class="kpi forest-balance"><div class="kpi-lab">資產</div><div class="kpi-v">${bigNumber(wan(s.assets))}</div></div>
        <div class="kpi forest-balance"><div class="kpi-lab">負債</div><div class="kpi-v">${bigNumber(wan(s.liabilities))}</div></div>
        ${debtShareHtml(Number(s.assets), Number(s.liabilities))}
        ${fxFacts ? `<div class="forest-fx-facts">${fxFacts}</div>` : ''}
      </div>
    </section>

    ${goalHtml ? `<section class="dash-block forest-goal">${goalHtml}</section>` : ''}

    <div class="kpi-row">
      <div class="kpi"><div class="kpi-lab">本月現金流</div>
        ${hasCashflow
    ? `<div class="kpi-v ${cf.net >= 0 ? 'pos' : 'neg'}">${cf.net >= 0 ? '+' : ''}${bigNumber(wan(cf.net))}</div><div class="kpi-d">收入 ${wan(cf.income)}・支出 ${wan(cf.expense)}</div>`
    : `<div class="kpi-v words dim">尚未記帳</div><div class="kpi-d"><a href="#cashflow">前往銀行收支${icon('arrow-right', 14)}</a></div>`}</div>
      <div class="kpi"><div class="kpi-lab">投資組合</div>
        <div class="kpi-v">${bigNumber(wan(s.ib.totalValue))}</div>
        <div class="kpi-d"><span class="${pnl >= 0 ? 'pos' : 'neg'}">未實現 ${pnl >= 0 ? '+' : ''}${wan(pnl)}</span>・${s.ib.count} 檔</div></div>
      <div class="kpi"><div class="kpi-lab">融資槓桿</div>
        <div class="kpi-v ${levCls}">${levVal}</div>
        <div class="kpi-d ${levCls}">${levSub}</div></div>
      <div class="kpi"><div class="kpi-lab">每月固定訂閱</div>
        <div class="kpi-v">${bigNumber(money(s.subscriptions.monthly))}</div>
        <div class="kpi-d">${s.subscriptions.count} 項・年化 ${money(s.subscriptions.yearly)}</div></div>
    </div>

    <section class="dash-block upcoming-panel" aria-label="未來付款時間軸">${upcomingPaymentsHtml(s.upcomingPayments, { esc, money })}</section>

    <div class="forest-trends">
      <section class="dash-block forest-chart-panel">
        <div class="forest-panel-head"><div><span>資產軌跡</span><h2>近 12 月淨資產</h2></div><p>每月快照</p></div>
        <div class="forest-chart-box"><canvas id="trendChart" role="img" aria-label="近 12 月淨資產趨勢圖">近 12 月淨資產趨勢</canvas></div>
      </section>
      <section class="dash-block forest-chart-panel">
        <div class="forest-panel-head"><div><span>收支軌跡</span><h2>近 12 月收入、支出與淨現金流</h2></div><p>銀行收支帳本</p></div>
        <div class="forest-chart-box"><canvas id="cashflowTrendChart" role="img" aria-label="近 12 月收入支出與淨現金流趨勢圖">近 12 月收入支出與淨現金流趨勢</canvas></div>
      </section>
    </div>

    <div class="dash-two forest-insight-row">
      <section class="dash-block forest-guide-panel">
        <div class="forest-guide-intro">
          <img src="assets/guide-return-${guide.mood}.webp" alt="小森森嚮導">
          <div><span>小森森提醒</span><h2>${guide.title}</h2><p>${guide.detail}</p></div>
        </div>
        <div class="forest-insight-content" id="insightBlock">${insightSection(null, s.reminders)}</div>
      </section>
      <section class="dash-block forest-allocation-panel">
        <div class="dash-h">資產配置</div>
        <div class="dalloc-card">${allocSection(s.byClass)}</div>
      </section>
    </div>

    <div id="monthlyReviewBlock">${monthlyReviewCardHtml(review, { esc, money, wan, pct })}</div>

    <section class="dash-block boot-status" id="bootStatusBlock" aria-live="polite">${bootStatusHtml(bootWatcher?.state.report ?? null, bootWatcher?.state.insights, esc)}</section>
  `;

  drawTrend(snapshots);
  drawCashflowTrend(cashflowRows);
  wireGoalTrackingInfo();
  wireFxInfo();
  wireSceneSummary(attention);
  wireEtfChecks(s.reminders);
  wireUpcomingInfo();
  wireMonthlyReviewInfo(review);
  drawMonthlyReview(review, seq);
  // 洞察在開機序列（五步全部）落定後才抓、抓到就地補上動態三段（不阻塞首屏、反映最新資料）。
  fetchInsightsOnce().then(ins => patchInsights(ins, s, isCurrent));
  watchBoot();
}

/** 最上面那一排的兩個說明窗：「N 件要注意」列出是哪幾件、為什麼；「計算方式」講本月變動。 @param {any[]} attention */
function wireSceneSummary(attention) {
  const open = byId('attentionOpen');
  if (open) open.onclick = () => openInfo(`${attention.length} 件要注意`, `<div class="dact-list">${actionList(attention)}</div>`, { size: 'md' });
  const how = byId('netWorthChangeInfo');
  if (how) how.onclick = () => openInfo(NET_WORTH_CHANGE_INFO.title, NET_WORTH_CHANGE_INFO.html, { size: 'sm' });
}

function wireUpcomingInfo() {
  const el = byId('upcomingInfo');
  if (el) el.onclick = () => openInfo(UPCOMING_INFO.title, UPCOMING_INFO.html, { size: 'sm' });
  upcomingRows().forEach(row => { row.onclick = () => openUpcomingEdit(String(row.dataset.upcKind), String(row.dataset.upcId)); });
}

/** @returns {HTMLElement[]} */
function upcomingRows() { return [...view().querySelectorAll('.upcoming-panel [data-upc-kind]')].map(el => /** @type {HTMLElement} */ (el)); }

const CARD_AMOUNT_NOTE = '<p class="upc-note">卡費的金額來自帳單，這裡改不到。要看或更新，請到<a href="#transactions" id="cardBillLink">信用卡費</a>上傳那一期的帳單。</p>';

/**
 * 點時間軸的一列：現抓那一筆的完整資料（時間軸只帶名稱、日期、金額），開它原本的編輯窗。
 * 等資料時使用者可能換頁、關窗、先開了別的窗，或改點另一列：晚到的就不開，也不報錯。
 * @param {string} kind @param {string} id
 */
async function openUpcomingEdit(kind, id) {
  const request = ++upcomingEditRequest, untouched = watchModalRoot();
  const wanted = () => request === upcomingEditRequest && untouched();
  const path = kind === 'card' ? '/cards' : kind === 'insurance' ? '/insurance' : '/subscriptions';
  let list, cards;
  try {
    [list, cards] = await Promise.all([api(path), kind === 'subscription' ? api('/cards') : []]);
  } catch (e) {
    if (wanted()) toast(`開不了編輯：${e.message}`, true);
    return;
  }
  if (!wanted()) return;
  const item = list.find((/** @type {any} */ x) => x.id === id);
  const nav = currentNavSeq();
  const onSaved = (/** @type {string} */ message) => { toast(message); redrawAfterUpcomingEdit(nav, kind, id); };
  if (!item) { toast('這一筆已經不在了，正在重新整理總覽', true); redrawAfterUpcomingEdit(nav, kind, id); return; }
  if (kind === 'card') {
    openCardForm(item, { bodyHtml: CARD_AMOUNT_NOTE, onSaved });
    // 換頁不會自己關窗：先按掉「取消」再走，免得編輯窗蓋在信用卡費頁上
    byId('cardBillLink').onclick = (/** @type {Event} */ e) => {
      e.preventDefault();
      byId('modal-root').querySelector('[data-cancel]').click();
      location.hash = '#transactions';
    };
  }
  else if (kind === 'insurance') openInsForm(item, { onSaved });
  else openSubForm(item, cards.filter((/** @type {any} */ c) => (c.type || 'credit') === 'credit').map((/** @type {any} */ c) => c.name), { onSaved });
}

/** 存好後留在總覽、整頁重畫（日期與金額會牽動合計、提醒、訂閱費）；焦點放回同一列，那一列不在了就不動。 @param {number} nav @param {string} kind @param {string} id */
async function redrawAfterUpcomingEdit(nav, kind, id) {
  if (nav !== currentNavSeq()) return;
  const edited = () => upcomingRows().find(row => row.dataset.upcKind === kind && row.dataset.upcId === id);
  // 使用者移到別處、或又開了別的窗就不搶焦點。要在換掉舊畫面之前看：換完之後，總覽裡的按鈕都不見了、焦點掉回 body，會以為沒移過。
  let moved = false;
  const drawing = renderDashboard(() => {
    const at = document.activeElement;
    moved = Boolean(at && at !== document.body && at !== edited() && !at.matches('#view h1'));
  }), generation = renderGeneration;
  const isLatest = () => nav === currentNavSeq() && generation === renderGeneration;   // 後面又存了一筆：失敗提示與焦點都交給那一次
  try { await drawing; }
  catch (e) {
    if (!isLatest()) return;
    toast('總覽沒有更新成功，請重新整理頁面。', true);
    // 碰上整頁正在重載時，畫面停在「載入中」，而那一次已經被這一次取代、不會再畫
    if (!view().querySelector('.forest-overview')) view().innerHTML = `<div class="hint">載入失敗：${esc(/** @type {any} */ (e).message)}</div>`;
    return;
  }
  if (isLatest() && !moved) edited()?.focus({ preventScroll: true });
}

/** 匯率就地標註（丙）：用了預設匯率＝照常計入、只提示；不支援的幣別＝無法換算、要講方向。 @param {any} defaultFx @param {any} missingFx */
function fxFactHtml(defaultFx, missingFx) {
  let html = '';
  if (Array.isArray(defaultFx) && defaultFx.length) {
    const n = defaultFx.reduce((sum, m) => sum + Number(m?.count || 0), 0);
    const list = defaultFx.map(m => `${esc(String(m?.currency || ''))} ${esc(String(m?.rate ?? ''))}`).join('、');
    html += `<span class="muted">${n} 筆外幣部位用預設匯率（${list}） <button type="button" class="info-link" id="fxInfo">為什麼？</button></span>`;
  }
  if (Array.isArray(missingFx) && missingFx.length) {
    const n = missingFx.reduce((sum, m) => sum + Number(m?.count || 0), 0);
    const liab = missingFx.reduce((sum, m) => sum + Number(m?.liabilities || 0), 0);
    const curs = missingFx.map(m => esc(String(m?.currency || ''))).join('、');
    html += `<span class="needs-attention">${n} 筆部位的幣別（${curs}）系統不支援、未計入${liab > 0 ? `（其中 ${liab} 筆是負債：負債被低估、淨值可能被高估）` : ''}</span>`;
  }
  return html;
}

function wireFxInfo() {
  const el = byId('fxInfo');
  if (el) el.onclick = () => openInfo(FX_INFO_TITLE, FX_INFO_HTML, { size: 'sm' });
}

function wireGoalTrackingInfo() {
  view().querySelectorAll('[data-goal-info]').forEach(button => {
    const el = /** @type {HTMLElement} */ (button);
    el.onclick = () => {
      const key = String(el.dataset.goalInfo || '');
      const info = Object.hasOwn(GOAL_TRACKING_INFO, key) ? GOAL_TRACKING_INFO[key] : null;
      if (info) openInfo(info.title, info.html, { size: 'sm' });
    };
  });
}

function drawTrend(snaps) {
  const ctx = byId('trendChart');
  const hasData = snaps.some(row => typeof row.netWorth === 'number' && Number.isFinite(row.netWorth));
  if (!ctx || !hasData) { if (ctx) ctx.parentElement.innerHTML = '<p class="empty">近 12 個月尚無淨資產快照；記錄後，這裡會顯示每月走勢。</p>'; return; }
  chartRefs.push(new Chart(ctx, {
    type: 'line',
    data: {
      labels: snaps.map(s => s.month),
      datasets: [{
        label: '淨資產', data: snaps.map(s => s.netWorth),
        borderColor: ACCENT, backgroundColor: ACCENT_SOFT,
        fill: true, tension: .3, pointRadius: 3, pointBackgroundColor: ACCENT, spanGaps: false
      }]
    },
    options: {
      responsive: true, maintainAspectRatio: false,
      plugins: { legend: { display: false },
        tooltip: { callbacks: { label: (c) => ` ${c.dataset.label} ${wan(c.parsed.y)}` } } },
      scales: {
        x: { ticks: { color: AXIS, maxRotation: 0, autoSkip: true, maxTicksLimit: 6 }, grid: { display: false } },
        y: { ticks: { color: AXIS, callback: (v) => (v / 10000).toFixed(0) + '萬' }, grid: { color: GRID } }
      },
      animation: { duration: matchMedia('(prefers-reduced-motion: reduce)').matches ? 0 : 280 }
    }
  }));
}

function drawCashflowTrend(rows) {
  const ctx = byId('cashflowTrendChart');
  const hasData = rows.some(row => typeof row.net === 'number' && Number.isFinite(row.net));
  if (!ctx || !hasData) {
    if (ctx) ctx.parentElement.innerHTML = '<p class="empty">近 12 個月尚無銀行收支紀錄；有資料後，這裡會顯示每月收入、支出與淨現金流。</p>';
    return;
  }
  chartRefs.push(new Chart(ctx, {
    type: 'line',
    data: {
      labels: rows.map(row => row.month),
      datasets: [
        { label: '收入', data: rows.map(row => row.income), borderColor: CHART.green, backgroundColor: CHART.green, tension: .28, pointRadius: 2, borderWidth: 2 },
        { label: '支出', data: rows.map(row => row.expense), borderColor: CHART.red, backgroundColor: CHART.red, tension: .28, pointRadius: 2, borderWidth: 2 },
        { label: '淨現金流', data: rows.map(row => row.net), borderColor: CHART.blue, backgroundColor: CHART.blue, tension: .28, pointRadius: 3, borderWidth: 2 },
      ]
    },
    options: {
      responsive: true, maintainAspectRatio: false,
      interaction: { mode: 'index', intersect: false },
      plugins: {
        legend: { position: 'bottom', labels: { color: AXIS, boxWidth: 9, boxHeight: 9, usePointStyle: true } },
        tooltip: { callbacks: { label: (c) => ` ${c.dataset.label} ${money(c.parsed.y)}` } },
      },
      scales: {
        x: { ticks: { color: AXIS, maxRotation: 0, autoSkip: true, maxTicksLimit: 6 }, grid: { display: false } },
        y: { ticks: { color: AXIS, callback: (v) => (Number(v) / 10000).toFixed(0) + '萬' }, grid: { color: GRID } },
      },
      animation: { duration: matchMedia('(prefers-reduced-motion: reduce)').matches ? 0 : 280 }
    }
  }));
}
