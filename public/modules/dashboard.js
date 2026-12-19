// @ts-check
import { api, view, byId, wan, money, pct, esc, currentRouteSeq, watchModalRoot, openInfo, toast, todayStr, bootSettled } from '../app.js';
import { CHART, AXIS, GRID, ACCENT, ACCENT_SOFT } from './theme.js';
import { icon } from './icons.js';
import { TIER_LABELS } from './signal-tiers.js';   // 估值檔位標籤（跳檔說明顯示「常態→加碼」用）
import { MONTHLY_REVIEW_INFO, monthlyReviewCardHtml, monthlyReviewChartConfig, unmatchedRefundInfoHtml, rewardInfoHtml } from './monthly-review-card.js';
import { GOAL_TRACKING_INFO, goalTrackingHtml } from './goal-tracking.js';
import { upcomingPaymentsHtml } from './upcoming-payments.js';
import { allocationHtml, big, overviewTopHtml } from './overview-cards.js';
import { openOverviewInfo } from './overview-windows.js';
import { openSubForm } from './subscriptions.js';   // 時間軸點一列＝開原本那三頁的編輯窗，不另做一份
import { openCardForm } from './cards.js';
import { openInsForm } from './insurance.js';
import { etfCheckBodyHtml } from './etf-weight-check.js';
import { MARKET_NAMES, investReminderHtml, reminderCardHtml, reminderDetailHtml } from './reminder-board.js';
import { openModalShell } from './modal-shell.js';
import { FX_INFO_TITLE, FX_INFO_HTML, disciplineInfoHtml } from './portfolio-info.js';   // 匯率說明（丙）、紀律規則與投資頁共用同一份
import { portfolioCaps } from './portfolio-risk.js';
import {
  dashboardCashflowSeries,
  dashboardNetWorthChange,
  dashboardSnapshotSeries,
  tierZoneHtml,
} from './dashboard-forest.js';
import { bootStatusHtml, createBootStatusWatcher, BOOT_REQUEST_TIMEOUT_MS } from './boot-sequence.js';   // 「開 App 自動更新檢查」那一塊（格式出處＝#653 留言 5905965930）

let chartRefs = [];
let monthlyReviewChart = null;
let monthlyReviewRequest = 0;
let renderGeneration = 0;      // 存好一筆就地重畫時頁面沒換，路由序號不會動：連改兩筆會有兩代總覽同時在路上，靠它只認最後一代
let upcomingEditRequest = 0;   // 連點兩列時只認最後點的那一列
/** 目前畫面上的那一份：開視窗時才讀，重畫過的就是新的。 @type {import('./overview-cards.js').Summary|null} */
let shown = null;
function destroyCharts() { chartRefs.forEach(c => c.destroy()); chartRefs = []; monthlyReviewChart = null; }

// 每日洞察（D4）：**一次 app-open 只抓一次 /insights**，且**等開機序列（bootSettled：開機自動更新五步全部結束）落定後才抓**。
// - 一次只抓：讀取＝更新書籤（看過了），開機重繪若每次重抓會把剛冒出的 🆕 秒吸收掉——快取整個 Promise，書籤只更新一次。
// - 等 boot 落定（Codex r14#1/#2）：①不擋總覽首屏——總覽用 /summary 即時出畫面，洞察慢慢補（不被外部估值 API 卡住）；
//   ②反映最新資料——在報價更新＋今天日線寫入之後才算差異，才不會「舊洞察＋新總覽」混用。抓失敗＝照樣列提醒，只是不標哪些是新的。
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
  if (!block) return;
  const open = block.querySelector('details')?.open, hadFocus = block.contains(document.activeElement);
  block.innerHTML = bootStatusBlockHtml();
  if (open) block.querySelector('details').open = true;
  if (hadFocus) block.querySelector('summary').focus({ preventScroll: true });
}
/** 平常縮成一行，按了才展開；有沒檢查成功的，那一行直接寫幾項。 */
const bootStatusBlockHtml = () => bootStatusHtml(bootWatcher?.state.report ?? null, bootWatcher?.state.insights, esc, icon);

function currentMonthKey() {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
}

// ---- 小森森提醒：畫法在 reminder-board.js；這裡把 /api/insights 的差異交給它、接上按鈕 ----
const deps = () => ({ esc, icon });   // 用到才取：本檔頂層碰 esc 會整站白屏（循環 import，鐵則 2）

/** 跳檔白話解釋（openInfo 內容）。 @param {string} market @param {number} from @param {number} to */
function tierExplainHtml(market, from, to) {
  const name = MARKET_NAMES[market] || market;
  const dir = to > from ? '更便宜了（估值下降＝往後預期報酬變高）' : '更貴了（估值上升＝往後預期報酬變低）';
  const zone = tierZoneHtml(market, to);
  return `<p>${name} 的估值檔位從「${TIER_LABELS[from] ?? from}」變成「${TIER_LABELS[to] ?? to}」。</p>
    <p>規則說：這代表 ${name} ${dir}，目前落在 ${zone}。</p>
    <p class="muted small">檔位是「指標換檔」不是憑感覺——門檻與五市場詳情見投資組合頁的估值訊號儀表。</p>`;
}

/** 小森森那張卡的數字各開一個視窗；「已解除」列在持續追蹤那一個的最下面。當前提醒以 summary.reminders 為準；洞察只用來標哪些是新的、哪些解除了。 @param {any} ins @param {any[]} reminders */
function wireReminderCard(ins, reminders) {
  for (const node of view().querySelectorAll('[data-rb-open]')) {
    const el = /** @type {HTMLElement} */ (node);
    el.onclick = () => el.dataset.rbOpen === 'invest' ? openInvestReminders(ins, reminders) : openReminderDetail(ins, reminders.filter(r => !r.etfCheck));
  }
}

/** @param {any} ins @param {any[]} reminders */
function openInvestReminders(ins, reminders) {
  const { root } = openModalShell({ title: '投資提醒', size: 'lg', bodyHtml: investReminderHtml(reminders, ins, deps()) });
  for (const el of root.querySelectorAll('[data-etf-check]')) el.onclick = () => { const check = reminders.find(r => r.etfCheck?.symbol === el.dataset.etfCheck)?.etfCheck; if (check) openEtfCheck(check); };
  for (const el of root.querySelectorAll('[data-tier]')) el.onclick = () => {
    const c = ins?.tierChanges?.[Number(el.dataset.tier)];
    if (c) openInfo(`${MARKET_NAMES[c.market] || c.market} 估值跳檔`, tierExplainHtml(c.market, c.from, c.to), { size: 'sm' });
  };
}

/** 明細視窗。按了去別頁的連結要先關窗：換頁不會自己關。 @param {any} ins @param {any[]} reminders */
function openReminderDetail(ins, reminders) {
  const { root, close } = openModalShell({ title: reminders.length ? `持續追蹤 ${reminders.length} 項` : '已解除的提醒', size: 'lg', bodyHtml: reminderDetailHtml(reminders, ins, todayStr(), deps()) });
  for (const link of root.querySelectorAll('[data-rb-go]')) link.onclick = () => close();
  const rules = root.querySelector('[data-rb-rules]');
  if (rules) rules.onclick = async () => {
    const mine = watchModalRoot();   // 等設定時他可能關了窗或換了頁：晚到的就不開
    try {
      const settings = await api('/settings');
      if (mine()) openInfo('紀律檢查', disciplineInfoHtml(portfolioCaps(settings)));
    } catch (e) { if (mine()) toast(`開不了規則：${/** @type {any} */ (e).message}`, true); }
  };
}

/** @param {import('./etf-weight-check.js').EtfCheck} check */
function openEtfCheck(check) {
  const { root, close } = openModalShell({ title: `核對 ${check.symbol} 國家比重`, tag: '尚未套用', size: 'lg', bodyHtml: etfCheckBodyHtml(check, deps()) });
  const confirm = root.querySelector('[data-etf-confirm]'), later = root.querySelector('[data-etf-later]'), choices = [...root.querySelectorAll('[name="etfUse"]')];
  later.onclick = close;
  for (const choice of choices) choice.onchange = () => { confirm.disabled = false; };
  confirm.onclick = async () => {
    const use = choices.find(c => c.checked)?.value === 'true';
    for (const each of [confirm, ...choices]) each.disabled = true;   // 防連按、防送出後又改選
    try {
      await api('/etf-weights/decide', { method: 'POST', body: { symbol: check.symbol, asOf: check.asOf, use } });
      close();
      toast(use ? `${check.symbol} 已改用 ${check.asOf.replaceAll('-', '/')} 的國家比重` : `${check.symbol} 保留目前的國家比重`);
      redrawOverview();
    } catch (err) {
      for (const each of [confirm, ...choices]) each.disabled = false;
      toast('沒有存成：' + /** @type {any} */ (err).message, true);
    }
  };
}

// 洞察抓到後**就地補上**哪些是新的（不阻塞首屏）。已切頁、或總覽又重畫過，就不動 DOM。
function patchInsights(ins, s, isCurrent) {
  if (!isCurrent()) return;
  const block = byId('insightBlock');
  if (!block) return;
  const at = /** @type {HTMLElement} */ (document.activeElement), same = !block.contains(at) ? '' : at.dataset.rbOpen ? `[data-rb-open="${at.dataset.rbOpen}"]` : '[data-rb-go]';
  block.innerHTML = reminderCardHtml(s.reminders, ins, todayStr(), deps());
  wireReminderCard(ins, s.reminders);
  if (same) /** @type {HTMLElement|null} */ (block.querySelector(same))?.focus({ preventScroll: true });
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
  if (!s.overview) throw new Error('程式剛更新過，請把理財中心關掉、再打開一次。');   // 網頁是新的、後端還是更新前開著的那一個
  beforeDraw?.();
  destroyCharts();

  const cf = s.cashflow;
  const month = /^\d{4}-(0[1-9]|1[0-2])$/.test(String(cf?.month || '')) ? String(cf.month) : currentMonthKey();
  const snapshots = dashboardSnapshotSeries(s.snapshots, month);
  const cashflowRows = dashboardCashflowSeries(s.cashflowHistory, month);
  const goalHtml = goalTrackingHtml(s.goalTrack, { wan, pct });
  const pnl = s.ib.totalPnl, fxFacts = fxFactHtml(s.defaultFx, s.missingFx);
  const top = shown = { ...s, change: dashboardNetWorthChange(s.snapshots, month) }, cards = { esc, wan, money, icon };

  view().innerHTML = `
    <section class="forest-overview ov" aria-label="理財中心總覽">
      <h1 class="forest-overview-heading">總覽</h1>
      <div class="ov-board">${overviewTopHtml(top, cards)}
        ${fxFacts ? `<div class="forest-fx-facts">${fxFacts}</div>` : ''}
        <div class="ov-low">
          <div class="ov-left">
            <section class="ov-card ov-guide" id="insightBlock">${reminderCardHtml(s.reminders, null, todayStr(), deps())}</section>
            ${allocationHtml(top.overview.classes, top.assets, cards)}
          </div>
          <section class="ov-card ov-payments upcoming-panel" aria-label="未來付款時間軸">${upcomingPaymentsHtml(s.upcomingPayments, { esc, money })}</section>
        </div>
        <div class="ov-more">
          <section class="ov-card"><div><h2 class="ov-lab">投資組合總值</h2><p class="ov-sub"><span class="${pnl >= 0 ? 'pos' : 'neg'}">未實現 ${pnl >= 0 ? '+' : ''}${wan(pnl)}</span>・${s.ib.count} 檔</p></div><p class="ov-v">${big(wan(s.ib.totalValue))}</p></section>
          <section class="ov-card"><div><h2 class="ov-lab">每月固定訂閱</h2><p class="ov-sub">${s.subscriptions.count} 項・年化 ${money(s.subscriptions.yearly)}</p></div><p class="ov-v">${big(money(s.subscriptions.monthly))}</p></section>
        </div>
      </div>
    </section>

    ${goalHtml ? `<section class="dash-block forest-goal">${goalHtml}</section>` : ''}

    <div class="forest-trends">
      <section class="dash-block forest-chart-panel">
        <div class="forest-panel-head"><div><span>資產軌跡</span><h2>近 12 月淨資產</h2></div><p>每月快照</p></div>
        <div class="forest-chart-box"><canvas id="trendChart" role="img" aria-label="近 12 月淨資產趨勢圖">近 12 月淨資產趨勢</canvas></div>
      </section>
      <section class="dash-block forest-chart-panel">
        <div class="forest-panel-head"><div><span>收支軌跡</span><h2>近 12 月收入、支出與淨現金流</h2></div><p>銀行收支帳本${Number(s.oneOffCount) > 0 ? `，不含一次性 ${Number(s.oneOffCount)} 筆` : ''}</p></div>
        <div class="forest-chart-box"><canvas id="cashflowTrendChart" role="img" aria-label="近 12 月收入支出與淨現金流趨勢圖">近 12 月收入支出與淨現金流趨勢</canvas></div>
      </section>
    </div>

    <div id="monthlyReviewBlock">${monthlyReviewCardHtml(review, { esc, money, wan, pct })}</div>

    <section class="dash-block boot-status" id="bootStatusBlock" aria-live="polite">${bootStatusBlockHtml()}</section>
  `;

  drawTrend(snapshots);
  drawCashflowTrend(cashflowRows);
  wireGoalTrackingInfo();
  wireFxInfo();
  wireOverviewInfo();
  wireReminderCard(null, s.reminders);
  wireUpcomingRows();
  wireMonthlyReviewInfo(review);
  drawMonthlyReview(review, seq);
  // 洞察在開機序列（五步全部）落定後才抓、抓到就地補上動態三段（不阻塞首屏、反映最新資料）。
  fetchInsightsOnce().then(ins => patchInsights(ins, s, isCurrent));
  watchBoot();
}

/** 可以點的字各開一個說明；滑過資產配置的一類，其他類變淡。 */
function wireOverviewInfo() {
  const board = view().querySelector('.ov');
  for (const node of board.querySelectorAll('[data-ov]')) {
    const el = /** @type {HTMLElement} */ (node);
    el.onclick = () => { if (shown) openOverviewInfo(String(el.dataset.ov), shown, redrawOverview); };
  }
  const parts = /** @type {HTMLElement[]} */ ([...board.querySelectorAll('.ov-alloc [data-c]')]);
  for (const part of parts) {
    part.onmouseenter = () => { for (const each of parts) each.classList.toggle('fade', each.dataset.c !== part.dataset.c); };
    part.onmouseleave = () => { for (const each of parts) each.classList.remove('fade'); };
  }
}

function wireUpcomingRows() {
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
  const onSaved = (/** @type {string} */ message) => { toast(message); redrawAfterUpcomingEdit(kind, id); };
  if (!item) { toast('這一筆已經不在了，正在重新整理總覽', true); redrawAfterUpcomingEdit(kind, id); return; }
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

/**
 * 在總覽的視窗裡存好之後整頁重畫（日期、金額、比重會牽動合計與提醒）。
 * 換頁不會關窗，所以看的是「存好的這一刻人在不在總覽」，不是開窗或按確認時在哪：在別頁就不畫，離開過又回來的要畫。
 * 回傳「畫好了，而且後面沒有又存一筆」；又存了一筆的話，失敗提示與焦點都交給那一次。
 * @param {() => void} [beforeDraw] @returns {Promise<boolean>}
 */
async function redrawOverview(beforeDraw) {
  if (!['', '#dashboard'].includes(location.hash)) return false;
  const drawing = renderDashboard(beforeDraw), generation = renderGeneration;
  try { await drawing; }
  catch (e) {   // 會丟到這裡的一定還是最後一次：被後面取代的，renderDashboard 自己就停了
    toast('總覽沒有更新成功，請重新整理頁面。', true);
    // 碰上整頁正在重載時，畫面停在「載入中」，而那一次已經被這一次取代、不會再畫
    if (!view().querySelector('.forest-overview')) view().innerHTML = `<div class="hint">載入失敗：${esc(/** @type {any} */ (e).message)}</div>`;
    return false;
  }
  return generation === renderGeneration;   // 離開過又回來的也會多畫一次，所以不用另外看換頁
}

/** 改好時間軸的一筆：重畫後焦點放回同一列，那一列不在了就不動。 @param {string} kind @param {string} id */
async function redrawAfterUpcomingEdit(kind, id) {
  const edited = () => upcomingRows().find(row => row.dataset.upcKind === kind && row.dataset.upcId === id);
  // 使用者移到別處、或又開了別的窗就不搶焦點。要在換掉舊畫面之前看：換完之後，總覽裡的按鈕都不見了、焦點掉回 body，會以為沒移過。
  let moved = false;
  const drawn = await redrawOverview(() => {
    const at = document.activeElement;
    moved = Boolean(at && at !== document.body && at !== edited() && !at.matches('#view h1'));
  });
  if (drawn && !moved) edited()?.focus({ preventScroll: true });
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
