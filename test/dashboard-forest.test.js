import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  dashboardCashflowSeries,
  dashboardGuideState,
  dashboardMonthLabel,
  dashboardNetWorthChange,
  dashboardSnapshotSeries,
  isMonthEnd,
  leverageNote,
  tierZoneHtml,
  withThisMonth,
} from '../public/modules/dashboard-forest.js';
import { addUp, tidy } from '../public/modules/money-math.js';
import { US_RATIO } from '../public/modules/signal-tiers.js';
import { buildSummary } from '../lib/derive.js';

test('總覽融資槓桿格：只有提醒標題說超過上限時才寫「超過上限」，距離太近的警告改報剩下的距離', () => {
  const title = { over: 'IB 融資槓桿 1.50x（超過上限 1.3x，停借新錢）', under: 'IB 融資槓桿 1.89x（借款 1,000 元）' };
  const key = 'ib-leverage';
  assert.equal(leverageNote([{ key, title: title.over, level: 'warn' }], 45.2), '超過上限，停借新錢');
  assert.equal(leverageNote([{ key, title: title.over, level: 'danger' }], 20), '超過上限，停借新錢');
  assert.equal(leverageNote([{ key, title: 'IB 融資槓桿 1.30x（剛超過上限 1.3x，停借新錢）', level: 'warn' }], 69), '剛超過上限，停借新錢', '兩個數字印得一樣時，要說是剛超過');
  assert.equal(leverageNote([{ key, title: title.under, level: 'danger' }], 37.4), '斷頭距離只剩約 37%');
  assert.equal(leverageNote([{ key, title: title.under, level: 'info' }], 60.1), '斷頭距離約 60%');
  assert.equal(leverageNote([], 80), '斷頭距離約 80%');
});

test('總覽融資槓桿格：借得少、離強平線卻不到 40% 時也寫「只剩」；剛好 40% 照平常寫', () => {
  /** 用後端真的算出來的提醒與距離。 @param {number} stock @param {number} loan @param {number} maint 維持率（%） */
  const note = (stock, loan, maint) => {
    const { reminders, ib } = buildSummary({ settings: { usdTwd: 1, ibMaintenancePct: maint, ib: { lastEquity: { stock, cash: -loan } } }, accounts: [], holdings: [], transactions: [], subscriptions: [] });
    assert.ok(ib.leverage < 1.1, '對照：真的借得少');
    return leverageNote(reminders, ib.mcDist);
  };
  assert.equal(note(107, 7, 90), '斷頭距離只剩約 35%');
  assert.equal(note(100, 6, 90), '斷頭距離約 40%');
  assert.equal(note(107, 7, 89), '斷頭距離約 41%');
});

test('總覽跳檔說明：美股加碼講股債比，其他市場加碼講衛星部位', () => {
  assert.equal(tierZoneHtml('us', 1), `<b>加碼區</b>——建議股債比 ${US_RATIO[1]}`);
  for (const market of ['china', 'japan', 'korea', 'taiwan']) assert.match(tierZoneHtml(market, 1), /把衛星部位往這裡傾斜/, market);
  assert.match(tierZoneHtml('us', 2), /重壓區/);
  assert.match(tierZoneHtml('us', 0), /常態區/);
});

test('森林總覽月快照：同月取最新日期、排除壞月份與非數字，只留最近 12 月', () => {
  const rows = Array.from({ length: 13 }, (_, i) => {
    const year = 2025 + Math.floor(i / 12);
    const month = i % 12 + 1;
    return {
      month: `${year}-${String(month).padStart(2, '0')}`,
      date: `${year}-${String(month).padStart(2, '0')}-01`,
      netWorth: i * 100,
    };
  });
  rows.push(
    { month: '2025-12', date: '2025-12-31', netWorth: 9999 },
    { month: '2025-12', date: '2025-12-99', netWorth: 123456 },
    { month: '2026-13', date: '2026-12-31', netWorth: 1 },
    { month: '2026-01', date: '2026-01-31', netWorth: 'not-a-number' },
  );
  const result = dashboardSnapshotSeries(rows, '2026-01');
  assert.equal(result.length, 12);
  assert.equal(result[0].month, '2025-02');
  assert.deepEqual(result.at(-2), { month: '2025-12', date: '2025-12-31', netWorth: 9999 });
  assert.equal(result.at(-1)?.month, '2026-01');
});

test('森林總覽月快照：固定使用指定本月結尾的 12 個日曆月，缺月保留 null 不接線', () => {
  const result = dashboardSnapshotSeries([
    { month: '2024-01', date: '2024-01-31', netWorth: 100 },
    { month: '2025-12', date: '2025-12-20', netWorth: 200 },
    { month: '2026-01', date: '2026-01-15', netWorth: 220 },
  ], '2026-01');
  assert.equal(result.length, 12);
  assert.deepEqual(result[0], { month: '2025-02', date: '', netWorth: null });
  assert.deepEqual(result.at(-2), { month: '2025-12', date: '2025-12-20', netWorth: 200 });
  assert.deepEqual(result.at(-1), { month: '2026-01', date: '2026-01-15', netWorth: 220 });
});

test('森林總覽月快照：null、空字串與數字字串都不是淨資產 0', () => {
  const snapshots = [
    { month: '2026-02', date: '2026-02-28', netWorth: 100 },
    { month: '2026-03', date: '2026-03-01', netWorth: null },
    { month: '2026-03', date: '2026-03-02', netWorth: '' },
    { month: '2026-03', date: '2026-03-03', netWorth: '0' },
  ];
  assert.deepEqual(dashboardSnapshotSeries(snapshots, '2026-03', 2), [
    { month: '2026-02', date: '2026-02-28', netWorth: 100 },
    { month: '2026-03', date: '', netWorth: null },
  ]);
  assert.equal(dashboardNetWorthChange(snapshots, '2026-03').current, null);
});

test('這個月用現在的淨資產：記過的那一筆整筆換掉，別的月份不動；還沒記過、整包讀不到也一樣補得上', () => {
  const now = { month: '2026-03', date: '2026-03-20', netWorth: 170 }, before = { month: '2026-02', date: '2026-02-27', netWorth: 100 };
  const read = [{ month: '2026-03', date: '2026-03-31', netWorth: 7 }, before, { month: '2026-03', date: '2026-03-01', netWorth: 70 }];
  assert.deepEqual(withThisMonth(read, now), [before, now], '這個月的整筆換掉：日期寫得比今天還晚的也不可以留著');
  assert.equal(read.length, 3, '不改呼叫端手上的那一份');
  assert.deepEqual(withThisMonth([before, null], now), [before, null, now]);
  for (const nothing of [undefined, null, {}]) assert.deepEqual(withThisMonth(/** @type {any} */ (nothing), now), [now]);
});

test('是不是月底：大小月、閏年、跨年都對；不是日期的不算', () => {
  for (const date of ['2026-01-31', '2026-02-28', '2028-02-29', '2026-04-30', '2026-12-31']) assert.equal(isMonthEnd(date), true, date);
  for (const date of ['2026-01-30', '2028-02-28', '2026-12-30', '2026-12-01', '2026-02-30', '2026-12', '', undefined]) assert.equal(isMonthEnd(/** @type {any} */ (date)), false, String(date));
});

test('森林總覽兩張趨勢圖共用同一個日曆月視窗，記帳前缺月不用 0 冒充', () => {
  const result = dashboardCashflowSeries([
    { month: '2026-02', income: null, expense: 0, net: 0 },
    { month: '2026-03', income: 100, expense: 40, net: 60 },
    { month: '2026-04', income: 0, expense: 0, net: 0 },
    { month: '2026-05', income: 0, expense: 0, net: 0 },
    { month: '2026-06', income: 0, expense: 30, net: -30 },
  ], '2026-06', 6);
  assert.deepEqual(result, [
    { month: '2026-01', income: null, expense: null, net: null },
    { month: '2026-02', income: null, expense: null, net: null },
    { month: '2026-03', income: 100, expense: 40, net: 60 },
    { month: '2026-04', income: 0, expense: 0, net: 0 },
    { month: '2026-05', income: 0, expense: 0, net: 0 },
    { month: '2026-06', income: 0, expense: 30, net: -30 },
  ]);
});

test('森林總覽月差額：只比較指定本月與緊鄰上月', () => {
  const change = dashboardNetWorthChange([
    { month: '2026-05', date: '2026-05-31', netWorth: 100 },
    { month: '2026-06', date: '2026-06-30', netWorth: 125 },
  ], '2026-06');
  assert.equal(change.amount, 25);
  assert.equal(change.pct, 25);

  const gap = dashboardNetWorthChange([
    { month: '2026-04', netWorth: 100 },
    { month: '2026-06', netWorth: 125 },
  ], '2026-06');
  assert.deepEqual([gap.previous, gap.amount, gap.pct], [null, null, null]);
});

test('森林總覽月差額：上月為零保留金額，但不捏造百分比', () => {
  const change = dashboardNetWorthChange([
    { month: '2026-05', netWorth: 0 },
    { month: '2026-06', netWorth: 80 },
  ], '2026-06');
  assert.equal(change.amount, 80);
  assert.equal(change.pct, null);
});

test('森林總覽月差額：上個月那一筆帶著算出來的尾數，什麼都沒變就是 0，不寫成多了或少了一點點', () => {
  const since = (/** @type {number} */ before, /** @type {number} */ now) => { const { amount, pct } = dashboardNetWorthChange([{ month: '2026-05', netWorth: before }, { month: '2026-06', netWorth: now }], '2026-06'); return [amount, pct]; };
  const less = 700_000.7 + 7_000.7, more = 1_000.1 + 700.7, usd = [70.07, 70.07, 70.07].map(n => n * 31.985123), long = usd.reduce((sum, n) => sum + n, 0);
  assert.ok(less < 707_001.4 && more > 1_700.8 && tidy(addUp(usd) - long) > 0, '前提：直接加，一個少一點點、一個多一點點；匯率有六位小數的，差到小數第六位');
  assert.deepEqual([since(less, 707_001.4), since(more, 1_700.8), since(-less, -707_001.4), since(long, addUp(usd))], [[0, 0], [0, 0], [0, 0], [0, 0]]);
  assert.deepEqual(since(77_777.7, 77_777.77)[0], .07, '差幾分錢照樣算');
});

test('森林總覽月差額：淨資產減少保留負號與負百分比', () => {
  const change = dashboardNetWorthChange([
    { month: '2026-05', netWorth: 200 },
    { month: '2026-06', netWorth: 150 },
  ], '2026-06');
  assert.equal(change.amount, -50);
  assert.equal(change.pct, -25);
});

test('森林總覽月差額：缺本月快照時明確回報，不拿舊月冒充本月', () => {
  const change = dashboardNetWorthChange([
    { month: '2026-04', netWorth: 100 },
    { month: '2026-05', netWorth: 120 },
  ], '2026-06');
  assert.deepEqual([change.current, change.amount, change.pct], [null, null, null]);
});

test('森林總覽文案與小森森狀態：月份白話、情緒只跟提醒嚴重度走', () => {
  assert.equal(dashboardMonthLabel('2026-08'), '2026 年 8 月');
  assert.equal(dashboardGuideState([]).mood, 'positive');
  assert.equal(dashboardGuideState([{ level: 'warn' }]).mood, 'neutral');
  assert.equal(dashboardGuideState([{ level: 'danger' }, { level: 'warn' }]).mood, 'negative');
});

test('理財中心總覽接線：月份以後端現金流月份為單一來源，資產摘要直接顯示', () => {
  const source = readFileSync(new URL('../public/modules/dashboard.js', import.meta.url), 'utf8');
  const shell = readFileSync(new URL('../public/index.html', import.meta.url), 'utf8');
  const styles = readFileSync(new URL('../public/styles.css', import.meta.url), 'utf8');
  assert.match(source, /String\(cf\.month\)/);
  assert.doesNotMatch(source, /上月底/);
  assert.doesNotMatch(source, /src="\/assets\//, 'HOSTED 掛在 /finance/，森林素材不可指向網站根目錄');
  assert.doesNotMatch(source, /src="assets\/forest-return-positive\.webp"/);
  assert.match(source, /<section class="forest-overview ov" aria-label="理財中心總覽">/);
  assert.match(source, /<h1 class="forest-overview-heading">總覽<\/h1>/);
  assert.doesNotMatch(source, /forest-message-stage|forestDashboardMessage|forestDashboardTitle/);
  assert.doesNotMatch(styles, /\.forest-message-stage|\.forest-quote-mark/);
  assert.match(styles, /\.forest-overview-heading \{[^}]*position: absolute;[^}]*clip-path: inset\(50%\)/);
  assert.match(shell, /<title>榮祥森｜個人理財中心<\/title>/);
  assert.match(shell, /<div class="brand-title">理財中心<\/div>/);
  assert.match(shell, /<div class="brand-subtitle">榮祥森<\/div>/);
  assert.match(styles, /#nav a \{[^}]*font-size: calc\(16 \* var\(--u\)\); font-weight: 600;[^}]*\}/);
  assert.match(styles, /@media \(max-width: 820px\) \{[^@]*?#nav a \{[^}]*font-size: 12px;[^}]*\}/);
});
