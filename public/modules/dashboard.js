// @ts-check
import { api, view, byId, wan, money, pct, esc, currentRouteSeq, watchModalRoot, openInfo, toast, todayStr, bootSettled, dayRefresh } from '../app.js';
import { icon } from './icons.js';
import { TIER_LABELS } from './signal-tiers.js';   // 估值檔位標籤（跳檔說明顯示「常態→加碼」用）
import { monthlyReviewCardHtml, mountReview, reviewTurns } from './monthly-review-card.js';
import { GOAL_TRACKING_INFO, goalTrackingHtml } from './goal-tracking.js';
import { upcomingPaymentsHtml } from './upcoming-payments.js';
import { allocationHtml, big, overviewTopHtml } from './overview-cards.js';
import { openOverviewDialog, openOverviewInfo, pairRing } from './overview-windows.js';
import { flowRows, mountTrends, trendsHtml, worthRanges } from './overview-trends.js';
import { openSubForm } from './subscriptions.js';   // 時間軸點一列＝開原本那三頁的編輯窗，不另做一份
import { openCardForm } from './cards.js';
import { openInsForm } from './insurance.js';
import { etfCheckBodyHtml } from './etf-weight-check.js';
import { MARKET_NAMES, NOTHING_TRACKED, investReminderHtml, reminderCardHtml, reminderDetailHtml } from './reminder-board.js';
import { openModalShell } from './modal-shell.js';
import { followPage, handNumbers, pageDraws, swap } from './hold-place.js';
import { FX_INFO_TITLE, FX_INFO_HTML, disciplineInfoHtml } from './portfolio-info.js';   // 匯率說明（丙）、紀律規則與投資頁共用同一份
import { portfolioCaps } from './portfolio-risk.js';
import { dashboardNetWorthChange, tierZoneHtml, withThisMonth } from './dashboard-forest.js';
import { bootStatusHtml, createBootStatusWatcher, BOOT_REQUEST_TIMEOUT_MS } from './boot-sequence.js';   // 「開 App 自動更新檢查」那一塊（格式出處＝#653 留言 5905965930）

const draws = pageDraws();     // 存好一筆就地重畫時頁面沒換，路由序號不會動：連改兩筆、或背景剛好更新完，會有兩代總覽同時在路上
let upcomingEditRequest = 0;   // 連點兩列時只認最後點的那一列
/** 目前畫面上的那一份：開視窗時才讀，重畫過的就是新的。 @type {import('./overview-cards.js').Summary|null} */
let shown = null;

// 每日洞察（D4）：**一次 app-open 只抓一次 /insights**，且**等開機序列（bootSettled：開機自動更新每一步都結束）落定後才抓**。
// - 一次只抓：讀取＝更新書籤（看過了），開機重繪若每次重抓會把剛冒出的 🆕 秒吸收掉——快取整個 Promise，書籤只更新一次。
//   分頁一直開著、換了一天（dayRefresh.turn 前進）就等於又打開一次：不再抓的話，隔天才冒出來的提醒不會標「新」。
// - 等 boot 落定（Codex r14#1/#2）：①不擋總覽首屏——總覽用 /summary 即時出畫面，洞察慢慢補（不被外部估值 API 卡住）；
//   ②反映最新資料——在報價更新＋今天日線寫入之後才算差異，才不會「舊洞察＋新總覽」混用。抓失敗＝照樣列提醒，只是不標哪些是新的。
//   ③不跟開機後面幾步搶寫入——讀洞察會寫書籤，雲端模式下跟帳戶名對齊、店名整理同時寫會撞（#651 複審後掃）。
// 重新整理頁面（真正的「再次開啟」）＝模組重載→快取重置→重抓，語意正確。
/** turn、day＝送出去的時候換過幾次日、是哪一天，還在等、沒送出 turn 是 null；ins＝抓到的那一份，還沒到是 null。 @type {{ turn: number|null, day: string, job: Promise<any>, ins: any }|null} */
let insights = null;
function fetchInsightsOnce() {
  // 還在等更新跑完、沒送出的那一次也算今天的：再排一次的話，兩次會一起送出去，先回來的那一份標著「新」，卻不是畫面上用的那一份
  // 今天看過的也不再看：今天的數字晚一點才記成的話，又看一次，剛標上的「新」就不見了。讀不到的不算看過
  if (insights && (insights.turn === null || insights.turn === dayRefresh.turn || (insights.day === todayStr() && !insights.ins?.error))) return insights.job;
  /** @type {NonNullable<typeof insights>} */
  const mine = { turn: null, day: '', ins: null, job: bootSettled.then(() => dayRefresh.done).then(() => { mine.turn = dayRefresh.turn; mine.day = todayStr(); return api('/insights'); }).catch(() => ({ error: true })) };
  if (insights) bootWatcher?.follow(mine.job);
  insights = mine;
  mine.job.then(ins => { mine.ins = ins; });
  return mine.job;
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
    dayRefresh.onReport(repaintBootStatus);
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
/** 平常縮成一行，按了才展開；有沒檢查成功的，那一行直接寫幾項。寫的是最近一次更新的結果，不一定是打開 App 那一次。 */
const bootStatusBlockHtml = () => bootStatusHtml(dayRefresh.report ?? bootWatcher?.state.report ?? null, bootWatcher?.state.insights, esc, icon);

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

/** 小森森那張卡的數字各開一個視窗；「已解除」列在持續追蹤那一個的最下面。當前提醒以 summary.reminders 為準；洞察只用來標哪些是新的、哪些解除了。 */
function wireReminderCard() {
  for (const node of view().querySelectorAll('[data-rb-open]')) {
    const el = /** @type {HTMLElement} */ (node);
    el.onclick = () => el.dataset.rbOpen === 'invest' ? openInvestReminders() : openReminderDetail();
  }
}

/** 開著的那個提醒視窗：洞察比較晚到，到了再寫一次；沒開就不做事。 */
let refillReminders = () => {};
/**
 * 列提醒的視窗。後面的總覽換成新的數字時，視窗裡的也一起換：開過夜的話，「今天」跟「明天要繳」會停在昨天。
 * ins＝寫的當下最新的洞察；照開窗那時候的一直寫下去，隔天會把昨天的標成「新」。
 * @param {(now: { reminders: any[], today: string }, ins: any) => { title: string, html: string }} look @param {(box: any, close: () => void, reminders: any[], ins: any) => void} wire
 */
function openReminders(look, wire) {
  const { root, close } = openModalShell({ title: '', size: 'lg', bodyHtml: '' }), box = root.querySelector('.modal-body');
  const fill = (/** @type {any} */ now) => {
    const ins = insights?.ins ?? null, { title, html } = look(now, ins), dialog = root.querySelector('.modal');
    if (!html) return;   // 投資提醒只剩洞察講的那幾項、今天的洞察還沒到：先留著他正在看的，換掉會變成一片空白
    root.querySelector('.modal-head h2').textContent = title;
    swap(box, html);
    wire(box, close, now.reminders, ins);
    if (!dialog.contains(document.activeElement)) dialog.focus({ preventScroll: true });   // 停著的那一列不見了：焦點留在視窗上
  };
  fill(shown);
  followPage(box, fill);
  refillReminders = () => { if (box.isConnected) fill(shown); };
}

function openInvestReminders() {
  openReminders(({ reminders }, ins) => ({ title: '投資提醒', html: investReminderHtml(reminders, ins, deps()) }), (box, close, reminders, ins) => {
    for (const el of box.querySelectorAll('[data-etf-check]')) el.onclick = () => { const check = reminders.find(r => r.etfCheck?.symbol === el.dataset.etfCheck)?.etfCheck; if (check) openEtfCheck(check); };
    for (const el of box.querySelectorAll('[data-tier]')) el.onclick = () => {
      const c = ins?.tierChanges?.[Number(el.dataset.tier)];
      if (c) openInfo(`${MARKET_NAMES[c.market] || c.market} 估值跳檔`, tierExplainHtml(c.market, c.from, c.to), { size: 'sm' });
    };
  });
}

/** 明細視窗。上面寫的「今天」要跟那幾列是同一天算的。按了去別頁的連結要先關窗：換頁不會自己關。 */
function openReminderDetail() {
  openReminders(({ reminders, today }, ins) => {
    const { length } = reminders.filter(r => !r.etfCheck);
    const html = reminderDetailHtml(reminders, ins, today, deps());
    return { title: length ? `持續追蹤 ${length} 項` : html ? '已解除的提醒' : '持續追蹤', html: html || `<p class="rb-quiet">${NOTHING_TRACKED}</p>` };
  }, (box, close) => {
    for (const link of box.querySelectorAll('[data-rb-go]')) link.onclick = () => close();
    const rules = box.querySelector('[data-rb-rules]');
    if (rules) rules.onclick = async () => {
      const mine = watchModalRoot();   // 等設定時他可能關了窗或換了頁：晚到的就不開
      try {
        const settings = await api('/settings');
        if (mine()) openInfo('紀律檢查', disciplineInfoHtml(portfolioCaps(settings)));
      } catch (e) { if (mine()) toast(`開不了規則：${/** @type {any} */ (e).message}`, true); }
    };
  });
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
function patchInsights(ins, s, isShown) {
  if (!isShown()) return;
  const block = byId('insightBlock');
  if (!block) return;
  const at = /** @type {HTMLElement} */ (document.activeElement), same = !block.contains(at) ? '' : at.dataset.rbOpen ? `[data-rb-open="${at.dataset.rbOpen}"]` : '[data-rb-go]';
  block.innerHTML = reminderCardHtml(s.reminders, ins, s.today, deps());
  wireReminderCard();
  if (same) /** @type {HTMLElement|null} */ (block.querySelector(same))?.focus({ preventScroll: true });
  refillReminders();
}

/** 消費回顧：畫面上是哪一份、他是不是正在等別的月份。 */
const turns = reviewTurns();
/** 使用者在上面選了什麼（比較、分類、展開哪一塊），與那是在看哪個月的時候選的：開機更新會整頁重畫，記在畫面上會不見。 @type {Parameters<typeof mountReview>[3]} */
const reviewKept = {};
/** @param {string|undefined} month */
const readReview = month => api(`/monthly-review${month ? `?month=${encodeURIComponent(month)}` : ''}`).catch(() => null);

/** 接上卡片的操作；換了月份，比較與分類就從頭選。看的是後端真的給了哪個月：問的是「預設」或已經沒有的月份時，帳一變就會給別的月份。 */
function wireMonthlyReview() {
  const { review } = turns.shown();
  if (review && review.selectedMonth !== reviewKept.month) {
    reviewKept.month = review.selectedMonth;
    delete reviewKept.compare;
    delete reviewKept.pick;
  }
  mountReview(byId('monthlyReviewBlock'), review, { esc, wan, money, icon }, reviewKept, { onMonth: selectMonthlyReview, openInfo });
}

/** 只換這張卡；焦點本來在卡裡的，放回同一個控制項。 */
function renderMonthlyReview() {
  const block = byId('monthlyReviewBlock'), at = /** @type {HTMLElement} */ (document.activeElement), held = block.contains(at) ? at.dataset.rv : '';
  block.innerHTML = monthlyReviewCardHtml(turns.shown().review, { esc, wan, money, icon });
  block.removeAttribute('aria-busy');
  wireMonthlyReview();
  if (held) /** @type {HTMLElement|null} */ (block.querySelector(`[data-rv="${held}"]`))?.focus({ preventScroll: true });
}

/** 換報表月份。切走了頁、或已經有比較晚問的，晚到的就不用。 @param {string} month */
async function selectMonthlyReview(month) {
  const seq = currentRouteSeq(), turn = turns.pick(month);
  byId('monthlyReviewBlock').setAttribute('aria-busy', 'true');
  const review = await readReview(month);
  if (seq !== currentRouteSeq() || !turns.picked(turn, review)) return;
  renderMonthlyReview();   // 讀不到時也要重畫：選單退回畫面上的那個月
  if (!review) toast('消費回顧切換失敗，請稍後再試。', true);
}

/** 每天的淨資產；讀不到是 null，跟「還沒有紀錄」的 [] 分開。 */
const readDaily = () => api('/dailyValues').catch(() => null);
/** 走勢圖停在哪一段期間、哪個月：開機更新會整頁重畫，記在畫面上會不見。 @type {Parameters<typeof mountTrends>[3]} */
const trendsKept = {};

/** @param {() => void} [beforeDraw] 資料到了、還沒換掉舊畫面時呼叫一次 @param {boolean} [fresh] 只是數字換新的那一次 @returns {Promise<boolean>} 有沒有畫上去：等的時候離開了、或又重畫了一次，就沒有 */
export async function renderDashboard(beforeDraw, fresh = false) {
  const seq = currentRouteSeq(), draw = draws(fresh);
  const isCurrent = () => seq === currentRouteSeq() && draw.counts();
  const update = dayRefresh.wait(isCurrent, Boolean(view().querySelector('.forest-overview')));
  if (update) {
    await update;
    if (!isCurrent()) return false;   // 等的時候離開了、或又重畫了一次：不用再讀
  }
  // /summary 與本機消費回顧並行；外部資料較慢的 /insights 仍在 bootSettled 後非阻塞補上。
  const turn = turns.redraw();
  let s, got, daily;
  try { [s, got, daily] = await Promise.all([api('/summary'), readReview(turn.month), readDaily()]); }
  catch (e) {
    if (!isCurrent()) return false;   // 已經被後面那次取代：丟出去的話，router 會把新畫好的總覽換成「載入失敗」
    throw e;
  }
  if (!isCurrent()) return false;   // 期間切走了頁、或又重畫了一次，就別動 DOM/圖表（Codex r10#6：router 事後檢查太晚，寫入在 render 內部）
  if (!s.overview) throw new Error('程式剛更新過，請把理財中心關掉、再打開一次。');   // 網頁是新的、後端還是更新前開著的那一個
  turns.redrawn(turn, got);
  draw.show();
  beforeDraw?.();

  const cf = s.cashflow;
  const month = /^\d{4}-(0[1-9]|1[0-2])$/.test(String(cf?.month || '')) ? String(cf.month) : currentMonthKey();
  s.snapshots = withThisMonth(s.snapshots, { month, date: todayStr(), netWorth: s.netWorth });
  const trends = { worth: worthRanges(s, daily, month, todayStr()), flow: flowRows(s.cashflowHistory, month) };
  const goalHtml = goalTrackingHtml(s.goalTrack, { wan, pct });
  const pnl = s.ib.totalPnl, fxFacts = fxFactHtml(s.defaultFx, s.missingFx);
  const top = shown = { ...s, change: dashboardNetWorthChange(s.snapshots, month), today: todayStr(), quoted: dayRefresh.note() }, cards = { esc, wan, money, icon };

  view().innerHTML = `
    <section class="forest-overview ov" aria-label="理財中心總覽">
      <h1 class="forest-overview-heading">總覽</h1>
      <div class="ov-board">${overviewTopHtml(top, cards)}
        ${fxFacts ? `<div class="forest-fx-facts">${fxFacts}</div>` : ''}
        <div class="ov-low">
          <div class="ov-left">
            <section class="ov-card ov-guide" id="insightBlock">${reminderCardHtml(s.reminders, null, top.today, deps())}</section>
            ${allocationHtml(top.overview.classes, top.assets, cards, s.ib)}
          </div>
          <section class="ov-card ov-payments upcoming-panel" aria-label="未來付款時間軸">${upcomingPaymentsHtml(s.upcomingPayments, { esc, money }, s.subscriptions)}</section>
        </div>
        <div class="ov-more">
          <section class="ov-card"><div><h2 class="ov-lab">投資組合總值</h2><p class="ov-sub"><span class="${pnl >= 0 ? 'pos' : 'neg'}">未實現 ${pnl >= 0 ? '+' : ''}${wan(pnl)}</span>・${s.ib.count} 檔</p></div><p class="ov-v">${big(wan(s.ib.totalValue))}</p></section>
          <section class="ov-card"><div><h2 class="ov-lab">每月固定訂閱</h2><p class="ov-sub">${s.subscriptions.count} 項・年化 ${money(s.subscriptions.yearly)}</p></div><p class="ov-v">${big(money(s.subscriptions.monthly))}</p></section>
        </div>
      </div>
    </section>

    ${goalHtml ? `<section class="dash-block forest-goal">${goalHtml}</section>` : ''}

    ${trendsHtml(trends, Number(s.oneOffCount) || 0, cards)}

    <div class="ov" id="monthlyReviewBlock"${turns.waiting() ? ' aria-busy="true"' : ''}>${monthlyReviewCardHtml(turns.shown().review, cards)}</div>

    <section class="dash-block boot-status" id="bootStatusBlock" aria-live="polite">${bootStatusBlockHtml()}</section>
  `;

  mountTrends(view(), trends, cards, trendsKept, async () => worthRanges(s, await readDaily(), month, todayStr()));
  wireGoalTrackingInfo();
  wireFxInfo();
  wireOverviewInfo();
  wireReminderCard();
  wireUpcomingRows();
  wireMonthlyReview();
  // 洞察在開機序列落定後才抓、抓到就地補上動態三段（不阻塞首屏、反映最新資料）。
  fetchInsightsOnce().then(ins => patchInsights(ins, top, () => seq === currentRouteSeq() && draw.shown()));
  watchBoot();
  handNumbers(top);
  return true;
}

/** 可以點的字各開一個說明；滑過資產配置的一類，其他類變淡。 */
function wireOverviewInfo() {
  const board = view().querySelector('.ov');
  for (const node of board.querySelectorAll('[data-ov]')) {
    const el = /** @type {HTMLElement} */ (node);
    el.onclick = () => { const key = String(el.dataset.ov); if (shown && !openOverviewDialog(key, shown, redrawOverview)) openOverviewInfo(key, shown); };
  }
  pairRing(board);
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
 * 回傳有沒有畫上去；畫到一半離開、或又存了一筆都算沒有，又存一筆的話，失敗提示與焦點都交給那一次。
 * @param {() => void} [beforeDraw] @returns {Promise<boolean>}
 */
async function redrawOverview(beforeDraw) {
  if (!['', '#dashboard'].includes(location.hash)) return false;
  try { return await renderDashboard(beforeDraw); }
  catch (e) {   // 會丟到這裡的都還算數：已經被取代的，renderDashboard 自己就停了
    toast('總覽沒有更新成功，請重新整理頁面。', true);
    // 碰上整頁正在重載時，畫面停在「載入中」，而那一次已經被這一次取代、不會再畫
    if (!view().querySelector('.forest-overview')) view().innerHTML = `<div class="hint">載入失敗：${esc(/** @type {any} */ (e).message)}</div>`;
    return false;
  }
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
export function fxFactHtml(defaultFx, missingFx) {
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

export function wireFxInfo() {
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
