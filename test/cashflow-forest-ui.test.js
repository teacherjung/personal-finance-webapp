import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { applyLearnedBankToDb } from '../lib/services/bank-import.js';
import { emptyDb } from '../lib/store.js';
import {
  cashflowDateLabel,
  cashflowDescriptionLines,
  cashflowMonthSummary,
  cashflowPeriodLabel,
} from '../public/modules/cashflow-model.js';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');

test('銀行收支月摘要：0 是合法金額、內轉只計轉出且不進收入支出與結餘', () => {
  const rows = [
    { date: '2026-08-01', type: 'income', amount: 0 },
    { date: '2026-08-02', type: 'income', amount: 1000 },
    { date: '2026-08-03', type: 'expense', amount: 250 },
    { date: '2026-08-04', type: 'transfer', dir: 'out', amount: 99999 },
    { date: '2026-08-04', type: 'transfer', dir: 'in', amount: 99999 },
    { date: '2026-07-31', type: 'expense', amount: 700 },
  ];
  const out = cashflowMonthSummary(rows, '2026-08');
  assert.equal(out.monthRows.length, 5);
  assert.deepEqual({ income: out.income, expense: out.expense, transfer: out.transfer, net: out.net }, {
    income: 1000, expense: 250, transfer: 99999, net: 750,
  });
});

test('銀行收支月摘要：舊銀行方向優先於可改的子分類；手動內轉按角色，方向不明不計', () => {
  const rows = [
    { date: '2026-08-01', type: 'transfer', amount: 100, dir: 'out', bankRef: 'bank|a|2026-08-01|in|100|', subcategory: '內轉入' },
    { date: '2026-08-02', type: 'transfer', amount: 200, dir: 'in', bankRef: 'bank|a|2026-08-02|out|200|', subcategory: '內轉出' },
    { date: '2026-08-03', type: 'transfer', amount: 300, bankRef: 'bank|a|2026-08-03|out|300|', subcategory: '內轉入' },
    { date: '2026-08-04', type: 'transfer', amount: 400, bankRef: 'bank2|銀行|a|2026-08-04|in|400|', subcategory: '內轉出' },
    { date: '2026-08-05', type: 'transfer', amount: 500, subcategory: '改名轉出' },
    { date: '2026-08-06', type: 'transfer', amount: 600, subcategory: '內轉出' },
    { date: '2026-08-07', type: 'transfer', amount: 700, subcategory: '自訂內轉' },
    { date: '2026-08-08', type: 'transfer', amount: 800, subcategory: '交割' },
    { date: '2026-07-31', type: 'transfer', amount: 900, dir: 'out' },
  ];
  const subs = [{ label: '改名轉出', role: 'out' }, { label: '自訂內轉' }];
  assert.equal(cashflowMonthSummary(rows, '2026-08', subs).transfer, 1500);
});

test('舊銀行內轉方向：前端月摘要與後端同類套用對兩種識別格式的判斷一致', () => {
  const rows = [
    { id: 'old-out', date: '2026-08-01', type: 'transfer', subcategory: '內轉入', amount: 100,
      bankRef: 'bank|900100****3301|2026-08-01|out|100|', bankKey: '合成鑰匙', source: 'bank' },
    { id: 'old-in', date: '2026-08-02', type: 'transfer', subcategory: '內轉出', amount: 200,
      bankRef: 'bank|900100****3301|2026-08-02|in|200|', bankKey: '合成鑰匙', source: 'bank' },
    { id: 'other-out', date: '2026-08-03', type: 'transfer', subcategory: '內轉入', amount: 300,
      bankRef: 'bank2|合成銀行|900100****3301|2026-08-03|out|300|', bankKey: '合成鑰匙', source: 'bank' },
    { id: 'other-in', date: '2026-08-04', type: 'transfer', subcategory: '內轉出', amount: 400,
      bankRef: 'bank2|合成銀行|900100****3301|2026-08-04|in|400|', bankKey: '合成鑰匙', source: 'bank' },
  ];
  const db = emptyDb();
  db.transactions = structuredClone(rows);
  db.learnedBank = { 合成鑰匙: { type: 'income', category: '其他', subcategory: '其他收入' } };
  const front = cashflowMonthSummary(rows, '2026-08');
  const back = applyLearnedBankToDb(db, '合成鑰匙');
  assert.equal(front.transfer, 400);
  assert.equal(back.skipped, 2, '後端應拒絕將兩筆轉出當收入');
  assert.deepEqual(db.transactions.filter(t => t.type === 'transfer').map(t => t.id),
    ['old-out', 'other-out'], '前端計入的轉出集合須與後端拒絕改收入的集合相同');
});

test('銀行收支期間：月份鍵轉成中文年月，壞值不硬猜', () => {
  assert.equal(cashflowPeriodLabel('2026-05'), '2026 年 5 月');
  assert.equal(cashflowPeriodLabel('2026-12'), '2026 年 12 月');
  assert.equal(cashflowPeriodLabel('2026-13'), '所選月份');
  assert.equal(cashflowPeriodLabel('本月'), '所選月份');
});

test('銀行收支明細：日期只顯示月日，壞值保留原字避免猜錯', () => {
  assert.equal(cashflowDateLabel('2026-08-26'), '8/26');
  assert.equal(cashflowDateLabel('2026-01-03'), '1/3');
  assert.equal(cashflowDateLabel('2026-13-03'), '2026-13-03');
  assert.equal(cashflowDateLabel(''), '—');
});

test('銀行收支明細：銀行匯入顯示原始摘要與備註，舊資料與手動記帳只退回既有說明', () => {
  assert.deepEqual(cashflowDescriptionLines({
    note: '整理後說明', bankSummary: '原始摘要', bankNote: '原始備註',
  }), { summary: '原始摘要', note: '原始備註' });
  assert.deepEqual(cashflowDescriptionLines({
    note: '整理後說明', bankSummary: '', bankNote: '',
  }), { summary: '', note: '' }, '兩個原文欄位都是空字串仍是合法原文');
  assert.deepEqual(cashflowDescriptionLines({
    note: '整理後說明', bankRef: 'bank|900100****1234|2026-08-26|out|300|9000|舊摘要|舊備註',
  }), { summary: '整理後說明', note: '' }, '本支不讓前端依賴 bankRef 的內部格式');
  assert.deepEqual(cashflowDescriptionLines({
    note: '半份原文退路', bankSummary: '只有摘要', bankNote: null,
  }), { summary: '半份原文退路', note: '' }, '兩欄沒有同時存在時不把半份資料冒充原文');
  assert.deepEqual(cashflowDescriptionLines({ note: '手動輸入說明' }), {
    summary: '手動輸入說明', note: '',
  });
});

test('銀行收支接線（字面釘：只掃原始碼字串；分堆結果的行為題在 test/ledger-split-behavior.test.js，明細的篩選與分頁在 test/cashflow-reload.test.js）：主卡、明細工具列、清單元素與文案各有一處', () => {
  const source = readFileSync(join(ROOT, 'public/modules/cashflow.js'), 'utf8');
  assert.match(source, /allRaw\.filter\(t => !isCardTx\(t\)\)/);
  assert.match(source, /step\('cfPrev', older, '上一個有紀錄的月份', 'chevron-left'\)/);
  assert.match(source, /step\('cfNext', newer, '下一個有紀錄的月份', 'chevron-right'\)/);
  for (const id of ['monthPick', 'cfNetInfo', 'uploadBank', 'bankBatches', 'addCf', 'cfScope', 'cfAccount', 'cfSearch', 'cfBack']) {
    assert.match(source, new RegExp(`id="${id}"`));
  }
  for (const removed of ['yearSel', 'monthSel', 'yearSelDesktop', 'monthSelDesktop', 'cashflowInfo-', 'cashflow-stat-action', 'flowTab']) {
    assert.doesNotMatch(source, new RegExp(removed), `舊版面的 ${removed} 不再出現`);
  }
  const actions = source.match(/<div class="page-actions">([\s\S]*?)<\/div>/)?.[1] || '';
  assert.ok(actions.indexOf('id="bankBatches"') < actions.indexOf('id="uploadBank"'), '參考包順序：匯入紀錄、上傳對帳單、記一筆');
  assert.ok(actions.indexOf('id="uploadBank"') < actions.indexOf('id="addCf"'));
  assert.match(source, /data-edit="\$\{esc\(t\.id\)\}"/);
  assert.match(source, /data-del="\$\{esc\(t\.id\)\}"/);
  assert.match(source, /class="cashflow-workspace ov"/);
  assert.match(source, /class="ov-card cashflow-summary cf-sum"/);
  assert.match(source, /const summary = cashflowMonthSummary\(all, monthFilter, subs\);/);
  assert.match(source, /const subs = Array\.isArray\(transferRes\) \? transferRes : \[\];/);
  assert.ok(source.indexOf('${summaryCardHtml(summary, periodLabel)}') < source.indexOf('class="ov-card cashflow-ledger-section cf-led"'),
    '主卡排在明細上方');
  assert.match(source, /<h2 id="cashflow-ledger-title">交易明細<span class="cf-count" aria-live="polite"><\/span><\/h2>/);
  assert.match(source, /const periodLabel = cashflowPeriodLabel\(monthFilter\);/);
  assert.match(source, /<span>未計入日常收支<\/span>/);
  assert.match(source, /<h2 class="ov-lab">日常淨現金流<button type="button" class="cf-info" id="cfNetInfo" aria-haspopup="dialog"/);
  assert.match(source, /cashflowCoverageText\(\{ dailyCount, income, expense, net \}, money\)/);
  assert.match(source, /th\('date', '日期'\)/);
  assert.match(source, /th\('note', '摘要與備註'\)/);
  assert.doesNotMatch(source, /th\('note', '收支說明'\)/);
  assert.match(source, /th\('account', '銀行帳戶'\)/);
  assert.match(source, /th\('category', '分類'\)/);
  assert.match(source, /th\('amount', '金額（元）', 'num'\)/);
  assert.match(source, /class="cf-note-summary"/);
  assert.match(source, /class="cf-note-remark"/);
  assert.match(source, /<th>日期<\/th><th>銀行帳戶<\/th><th>摘要與備註<\/th><th>分類<\/th><th class="num">金額<\/th>/, '匯入預覽表不在這支改動範圍');
  assert.match(source, /cashflowDateLabel\(x\.date\)/);
  assert.match(source, /cashflowDescriptionLines\(x\)/);
  assert.match(source, /`\$\{data\.periodLabel\}尚無銀行收支`/);
  assert.doesNotMatch(source, /本月尚無銀行收支/);
  assert.doesNotMatch(source, /到「信用卡費」上傳信用卡帳單/);
  assert.match(source, /src="assets\/guide-return-neutral\.webp"/);
});

test('銀行收支樣式：頁面本身的樣子住 overview.css，跟信用卡費頁、對帳單預覽共用的留在 styles.css', () => {
  const strip = (/** @type {string} */ css) => css.replace(/\/\*[\s\S]*?\*\//g, '');
  const css = strip(readFileSync(join(ROOT, 'public/styles.css'), 'utf8'));
  const ov = strip(readFileSync(join(ROOT, 'public/overview.css'), 'utf8'));
  assert.match(css, /\.cashflow-workspace \{ width: 100%; \}/);
  assert.match(css, /^\.info-link \{[^}]*font: inherit; color: inherit;[^}]*text-decoration: none;/m);
  assert.match(css, /^\.info-link:hover \{ color: var\(--accent-ink\); \}/m);
  // 舊版面的摘要卡、手機 chip 與副標說明鈕的樣式不留：留著會讓人以為還有地方在用
  for (const removed of ['cashflow-summary-grid', 'cashflow-stat', 'cashflow-flow-control', 'cashflow-controls', 'cashflow-flow-info', 'cashflow-period-desktop', 'cashflow-summary-head', 'cashflow-ledger-head']) {
    assert.doesNotMatch(css + ov, new RegExp(`\\.${removed}\\b`), `.${removed} 不再有樣式`);
  }
  // 信用卡費頁的年月下拉與對帳單預覽還在用這幾條
  assert.match(css, /@media \(min-width: 821px\) \{[\s\S]*?\.cashflow-period-selects \{[^}]*width: max\(202px, calc\(25% - 14px\)\)/);
  assert.match(css, /\.cashflow-period-selects \.cashflow-select select \{[^}]*height: var\(--ctl-lg\)/, '信用卡費頁的年月選單讀共用的大那一級');
  assert.match(css, /\.cashflow-period-year \{[^}]*flex: 3 1 0/);
  assert.match(css, /\.cashflow-period-month \{[^}]*flex: 2 1 0/);
  assert.match(css, /\.cashflow-select-arrow \{[^}]*pointer-events: none/);
  assert.match(css, /--cashflow-neutral: #858585;/);
  assert.match(css, /\.bank-preview-transfer-count \{ color: var\(--cashflow-neutral\); \}/);
  assert.match(css, /\.cashflow-desktop-only \{ display: none; \}/);
  assert.match(css, /@media \(min-width: 821px\) \{\s*\.cashflow-workspace \.cashflow-desktop-only \{ display: revert; \}/);
  assert.match(css, /\.cf-note-summary, \.cf-note-remark \{[^}]*display: block/);
  assert.match(css, /\.cashflow-empty-state \{[^}]*display: inline-flex/);
  // 這一頁：主卡左三右七、收入綠支出紅、明細欄寬固定、目前那一頁用主按鈕的綠
  assert.match(ov, /\.cf-sum-top \{[^}]*grid-template-columns: 33fr 67fr/);
  assert.match(ov, /\.cf-sum-foot \{[^}]*grid-template-columns: 33fr 33\.5fr 33\.5fr/, '下面一列的第一格跟上面的淨額對齊');
  assert.match(ov, /\.cf-bar\.income \{ --fill: #6F9A68; \}/);
  assert.match(ov, /\.cf-bar\.expense \{ --fill: #D27858; \}/);
  assert.match(ov, /\.cf-bar\.income \.cf-amt \{ color: var\(--good\); \}/);
  assert.match(ov, /\.cf-bar\.expense \.cf-amt \{ color: var\(--bad\); \}/);
  assert.match(ov, /\.cf-table \{ width: 100%; table-layout: fixed; \}/);
  assert.match(ov, /\.cf-pager button\[aria-current="page"\] \{ background: #486F36; color: #fff; \}/);
  assert.match(ov, /@container \(max-width: 760px\) \{[\s\S]*?\.cf-sum-top \{ grid-template-columns: 1fr; \}/, '窄的時候主卡改上下排，不擠壞（手機另外設計前，C32）');
  assert.ok(ov.includes('.cf-head {'));
  assert.doesNotMatch(ov.slice(ov.indexOf('.cf-head {')), /outline:[^;]*(--accent|#DC5818)/, '不加橘色焦點框（C36）');
});
