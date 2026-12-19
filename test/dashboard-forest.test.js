import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  dashboardCashflowSeries,
  dashboardGuideState,
  dashboardMonthLabel,
  dashboardNetWorthChange,
  dashboardSnapshotSeries,
  leverageNote,
  tierZoneHtml,
} from '../public/modules/dashboard-forest.js';
import { US_RATIO } from '../public/modules/signal-tiers.js';

test('總覽融資槓桿格：只有提醒標題說超過上限時才寫「超過上限」，距離太近的警告改報剩下的距離', () => {
  const title = { over: 'IB 融資槓桿 1.50x（超過上限 1.3x，停借新錢）', under: 'IB 融資槓桿 1.89x（借款 1,000 元）' };
  const key = 'ib-leverage';
  assert.equal(leverageNote([{ key, title: title.over, level: 'warn' }], 45.2), '超過上限，停借新錢');
  assert.equal(leverageNote([{ key, title: title.over, level: 'danger' }], 20), '超過上限，停借新錢');
  assert.equal(leverageNote([{ key, title: title.under, level: 'danger' }], 37.4), '斷頭距離只剩約 37%');
  assert.equal(leverageNote([{ key, title: title.under, level: 'info' }], 60.1), '斷頭距離約 60%');
  assert.equal(leverageNote([], 80), '斷頭距離約 80%');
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
  assert.equal(dashboardNetWorthChange(snapshots, '2026-03').status, 'missing-current');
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
  assert.equal(change.status, 'ready');
  assert.equal(change.amount, 25);
  assert.equal(change.pct, 25);

  const gap = dashboardNetWorthChange([
    { month: '2026-04', netWorth: 100 },
    { month: '2026-06', netWorth: 125 },
  ], '2026-06');
  assert.equal(gap.status, 'missing-previous');
  assert.equal(gap.amount, null);
});

test('森林總覽月差額：上月為零保留金額，但不捏造百分比', () => {
  const change = dashboardNetWorthChange([
    { month: '2026-05', netWorth: 0 },
    { month: '2026-06', netWorth: 80 },
  ], '2026-06');
  assert.equal(change.status, 'zero-base');
  assert.equal(change.amount, 80);
  assert.equal(change.pct, null);
});

test('森林總覽月差額：淨資產減少保留負號與負百分比', () => {
  const change = dashboardNetWorthChange([
    { month: '2026-05', netWorth: 200 },
    { month: '2026-06', netWorth: 150 },
  ], '2026-06');
  assert.equal(change.status, 'ready');
  assert.equal(change.amount, -50);
  assert.equal(change.pct, -25);
});

test('森林總覽月差額：缺本月快照時明確回報，不拿舊月冒充本月', () => {
  const change = dashboardNetWorthChange([
    { month: '2026-04', netWorth: 100 },
    { month: '2026-05', netWorth: 120 },
  ], '2026-06');
  assert.equal(change.status, 'missing-current');
  assert.equal(change.amount, null);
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
  assert.match(source, /<section class="forest-overview" aria-label="理財中心總覽">/);
  assert.match(source, /<h1 class="forest-overview-heading">總覽<\/h1>/);
  assert.doesNotMatch(source, /forest-message-stage|forestDashboardMessage|forestDashboardTitle/);
  assert.doesNotMatch(styles, /\.forest-message-stage|\.forest-quote-mark/);
  assert.match(styles, /\.forest-overview-heading \{[^}]*position: absolute;[^}]*clip-path: inset\(50%\)/);
  assert.match(shell, /<title>榮祥森｜個人理財中心<\/title>/);
  assert.match(shell, /<div class="brand-title">理財中心<\/div>/);
  assert.match(shell, /<div class="brand-subtitle">榮祥森<\/div>/);
  assert.match(styles, /#nav a \{[^}]*font-size: 15\.5px; font-weight: 600;[^}]*\}/);
  assert.match(styles, /@media \(max-width: 820px\) \{[^@]*?#nav a \{[^}]*font-size: 12px;[^}]*\}/);
  assert.match(source, /近 12 個月尚無銀行收支紀錄/);
  assert.match(source, /近 12 個月尚無淨資產快照/);
});

test('理財中心最上面兩排：共用同一套外框與四格等寬，格與格之間是細線', () => {
  const styles = readFileSync(new URL('../public/styles.css', import.meta.url), 'utf8');
  const rule = styles.match(/^\.forest-scene-summary, \.kpi-row \{([^}]*)\}/m)?.[1] ?? '';
  assert.match(rule, /grid-template-columns: repeat\(4, minmax\(0, 1fr\)\);/);
  assert.match(styles, /^\.kpi \+ \.kpi::before \{[^}]*width: 1px; background: var\(--line\);/m);
  assert.match(rule, /border: 2px solid var\(--frame\);/);
  assert.match(rule, /box-shadow: var\(--shadow\);/);
});
