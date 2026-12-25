// @ts-check
// 銀行收支頁的純計算：主卡那一行小字、明細的範圍、帳戶與搜尋、篩選後的合計、分頁、每一列前面的分類小圖示。
// 畫面怎麼接這些函式由 test/cashflow-reload.test.js 的「明細」幾題守；本檔只管算出來的東西對不對。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  CASHFLOW_SCOPES, cashflowAccountChoices, cashflowAccountKey, cashflowCategoryMark, cashflowCoverageText, cashflowInScope, cashflowLedgerRows,
  cashflowMonthSummary, cashflowPage, cashflowSubtotal, transferOutTotal,
} from '../public/modules/cashflow-model.js';
import { EXPENSE_TREE, INCOME_TREE } from '../public/modules/categories.js';
import { icon } from '../public/modules/icons.js';
import { SPEND_REST } from '../public/modules/theme.js';
// 跟 app.js 的 money() 同一種寫法；app.js 一載入就要瀏覽器環境，這裡只要格式。
const money = (/** @type {number} */ n) => `${n < 0 ? '−' : ''}${Math.round(Math.abs(n)).toLocaleString('en-US')} 元`;

const SUBS = [{ label: '內轉出', role: /** @type {const} */ ('out') }, { label: '內轉入', role: /** @type {const} */ ('in') }, { label: '交割', role: /** @type {const} */ ('settle') }];
const ROWS = [
  { id: 'i1', date: '2026-11-05', type: 'income', category: '工作', subcategory: '薪資', account: '活存', amount: 52000, summary: '薪資轉入', remark: '11 月薪資' },
  { id: 'e1', date: '2026-11-29', type: 'expense', category: '生活', subcategory: '卡費', account: '活存', amount: 32700, summary: '信用卡自動扣繳', remark: '' },
  { id: 'e2', date: '2026-11-24', type: 'expense', category: '養育', subcategory: '教育', account: '日用', amount: 38800, bankSummary: '學費轉帳', bankNote: '本期學費' },
  { id: 'o1', date: '2026-11-25', type: 'income', category: '其他', subcategory: '大額收入', account: '活存', amount: 200000, summary: '資產處分款', oneOff: true },
  { id: 'o2', date: '2026-11-20', type: 'expense', category: '居住', subcategory: '購屋', account: '日用', amount: 21000, summary: '購屋款項', oneOff: true },
  { id: 't1', date: '2026-11-09', type: 'transfer', category: '內轉', subcategory: '內轉出', account: '活存', amount: 50000, summary: '轉入日用' },
  { id: 't2', date: '2026-11-09', type: 'transfer', category: '內轉', subcategory: '內轉入', account: '日用', amount: 50000, summary: '由活存轉入' },
  { id: 't3', date: '2026-11-12', type: 'transfer', category: '內轉', subcategory: '交割', account: '活存', amount: 9000, summary: '證券交割' },
];
const ids = (/** @type {any[]} */ rows) => rows.map(t => t.id).sort().join(',');

test('主卡小字：參考包列的每一種情況，最後才四捨五入，不出現 NaN、負零或 100%', () => {
  const say = (/** @type {number} */ income, /** @type {number} */ expense, dailyCount = 1) => cashflowCoverageText({ dailyCount, income, expense, net: income - expense }, money);
  assert.equal(say(0, 0, 0), '尚無日常收支');
  assert.equal(say(5000, 0), '沒有日常支出');
  assert.equal(say(0, 0), '沒有日常支出', '有紀錄但收支都是 0：不能除以 0');
  assert.equal(say(8000, 8000), '收支平衡');
  assert.equal(say(12000, 8000), '結餘 4,000 元');
  assert.equal(say(52360, 154000), '收入可支應 34% 的支出');
  assert.equal(say(0, 154000), '收入可支應 0% 的支出', '真的沒有收入就是 0%，不寫「不到 1%」');
  assert.equal(say(100, 154000), '收入可支應 不到 1% 的支出', '有收入卻四捨五入成 0：不能寫成 0%');
  assert.equal(say(153999, 154000), '收入可支應 逾 99% 的支出', '收入確實比較少卻進位成 100：不能寫成 100%');
  assert.equal(say(152000, 154000), '收入可支應 99% 的支出');
  for (const text of [say(1, 3), say(2, 3), say(0.4, 1e9)]) assert.doesNotMatch(text, /NaN|−0|-0|Infinity/);
});

test('主卡小字跟月摘要接得起來：只有一次性與內轉的月份算「尚無日常收支」', () => {
  const onlyOther = cashflowMonthSummary(ROWS.filter(t => t.oneOff || t.type === 'transfer'), '2026-11', SUBS);
  assert.equal(onlyOther.dailyCount, 0);
  assert.equal(cashflowCoverageText(onlyOther, money), '尚無日常收支');
  const all = cashflowMonthSummary(ROWS, '2026-11', SUBS);
  assert.equal(all.dailyCount, 3);
  assert.equal(all.income, 52000);
  assert.equal(all.expense, 71500);
  assert.equal(all.transfer, 50000, '內轉只計轉出；交割看不出方向，不計');
  assert.deepEqual(all.oneOff, { count: 2, net: 179000 });
  assert.equal(cashflowCoverageText(all, money), '收入可支應 73% 的支出');
});

test('明細的範圍：日常不含一次性與內轉；一次性只收收入與支出；全部什麼都有', () => {
  assert.deepEqual(CASHFLOW_SCOPES.map(([value]) => value), ['daily', 'income', 'expense', 'transfer', 'once', 'all']);
  const pick = (/** @type {string} */ scope) => ids(ROWS.filter(t => cashflowInScope(t, scope)));
  assert.equal(pick('daily'), 'e1,e2,i1');
  assert.equal(pick('income'), 'i1');
  assert.equal(pick('expense'), 'e1,e2');
  assert.equal(pick('transfer'), 't1,t2,t3', '內轉明細轉入、轉出、交割都列');
  assert.equal(pick('once'), 'o1,o2');
  assert.equal(pick('all'), ROWS.map(t => t.id).sort().join(','));
  assert.equal(pick('不認得的值'), 'e1,e2,i1', '壞掉的範圍值退回日常，不會變成全部');
  assert.equal(cashflowInScope({ type: 'transfer', oneOff: true }, 'once'), false, '內轉不能算一次性（同 isOneOff）');
});

test('帳戶與搜尋：帳戶名用前綴分開，搜尋比對畫面上看得到的字', () => {
  const choices = cashflowAccountChoices([...ROWS, { id: 'n1', type: 'expense', amount: 1 }]);
  assert.deepEqual(choices.map(c => c.label), ['日用', '活存', '（不指定）']);
  assert.ok(choices.every(c => c.value.startsWith('a:')), '帳戶就算叫空字串，值也不會跟「全部帳戶」的空值撞在一起');
  const find = (/** @type {Partial<{scope:string,account:string,query:string}>} */ f) => ids(cashflowLedgerRows(ROWS, { scope: 'all', account: '', query: '', ...f }));
  assert.equal(find({ account: cashflowAccountKey('日用') }), 'e2,o2,t2');
  assert.equal(find({ scope: 'daily', account: cashflowAccountKey('日用') }), 'e2');
  assert.equal(find({ query: '本期學費' }), 'e2', '帳單原文的備註也搜得到');
  assert.equal(find({ query: '卡費' }), 'e1', '子分類');
  assert.equal(find({ query: '養育' }), 'e2', '分類');
  assert.equal(find({ query: '11/9' }), 't1,t2', '畫面上的月/日寫法');
  assert.equal(find({ query: '2026-11-24' }), 'e2', '完整日期');
  assert.equal(find({ query: '  活存  ' }), 'e1,i1,o1,t1,t2,t3', '前後空白不算；「由活存轉入」的摘要也有活存');
  assert.equal(find({ query: '不存在的字' }), '');
  assert.equal(find({ query: 'TOSTRING' }), '', '不分大小寫，也不會撈到原型上的東西');
});

test('帳戶與搜尋：帳戶名存成數字、清單的（備份裡才會有），跟寫成字的是同一個；讀不出來、存成物件的跟沒有填帳戶的放在一起，選單不列看不懂的字', () => {
  const rows = [7, '7', ['乙戶'], '乙戶', JSON.parse('{"toString":null}'), { label: '丙戶' }, null, '', ['己戶']].map((account, i) => ({ id: `r${i}`, date: '2026-11-01', type: 'expense', amount: 1, account }));
  assert.deepEqual(cashflowAccountChoices(rows).map(c => c.label), ['7', '乙戶', '己戶', '（不指定）']);
  const find = (/** @type {Partial<{scope:string,account:string,query:string}>} */ f) => ids(cashflowLedgerRows(rows, { scope: 'all', account: '', query: '', ...f }));
  assert.deepEqual(cashflowAccountChoices(rows).map(c => find({ account: c.value })), ['r0,r1', 'r2,r3', 'r8', 'r4,r5,r6,r7']);
  assert.deepEqual(['7', '乙戶', 'object', '丙戶'].map(query => find({ query })), ['r0,r1', 'r2,r3', '', '']);
});

test('篩選後的合計：內轉只計轉出，其餘收入加、支出減；全部交易不含內轉', () => {
  const sub = (/** @type {string} */ scope, rows = ROWS.filter(t => cashflowInScope(t, scope))) => cashflowSubtotal(rows, scope, SUBS);
  assert.deepEqual(sub('transfer'), { label: '內轉合計（只計轉出）', amount: 50000, signed: false });
  assert.deepEqual(sub('once'), { label: '一次性淨額', amount: 179000, signed: true });
  assert.deepEqual(sub('income'), { label: '收入合計', amount: 52000, signed: true });
  assert.deepEqual(sub('expense'), { label: '支出合計', amount: -71500, signed: true });
  assert.deepEqual(sub('all'), { label: '收支淨額（含一次性，不含內轉）', amount: 52000 - 71500 + 179000, signed: true });
  assert.deepEqual(sub('daily', ROWS.filter(t => t.id === 'e1')), { label: '篩選後淨額', amount: -32700, signed: true });
  assert.equal(transferOutTotal(ROWS, SUBS), 50000);
  assert.equal(transferOutTotal([{ type: 'transfer', subcategory: '內轉入', dir: 'out', amount: 7 }], SUBS), 7, '存好的方向比子分類優先');
});

test('分頁：每頁 10 筆，頁碼超出範圍拉回最後一頁，沒有資料仍是第 1 頁', () => {
  assert.deepEqual(cashflowPage(0, 0), { page: 0, pages: 1, start: 0, end: 0 });
  assert.deepEqual(cashflowPage(16, 0), { page: 0, pages: 2, start: 0, end: 10 });
  assert.deepEqual(cashflowPage(16, 1), { page: 1, pages: 2, start: 10, end: 16 });
  assert.deepEqual(cashflowPage(10, 1), { page: 0, pages: 1, start: 0, end: 10 }, '刪掉第 2 頁唯一一筆後回到第 1 頁');
  assert.deepEqual(cashflowPage(16, -3), { page: 0, pages: 2, start: 0, end: 10 });
  assert.deepEqual(cashflowPage(16, Number.NaN), { page: 0, pages: 2, start: 0, end: 10 });
  assert.deepEqual(cashflowPage(12, 1, 6), { page: 1, pages: 2, start: 6, end: 12 });
});

test('分類小圖示：內建大分類各有一個畫得出來的形狀；內轉、自己加的分類與保留字各落到該去的預設', () => {
  const drawn = (/** @type {string} */ name) => /<(path|circle|rect)/.test(icon(name));
  const builtIn = [...new Set([...Object.keys(EXPENSE_TREE), ...Object.keys(INCOME_TREE)])].filter(c => c !== '其他');
  const shapes = new Set();
  for (const category of builtIn) {
    const mark = cashflowCategoryMark({ type: 'expense', category });
    assert.notEqual(mark.icon, 'receipt-text', `${category} 要有自己的圖示`);
    assert.ok(drawn(mark.icon), `${category} 的 ${mark.icon} 在 icons.js 要有形狀，否則畫面上是空框`);
    assert.match(mark.tone, /^#[0-9A-F]{6}$/i);
    shapes.add(mark.icon);
  }
  assert.equal(shapes.size, builtIn.length, '每個內建大分類的形狀都不一樣');
  assert.ok(drawn('receipt-text') && drawn('arrow-left-right'));

  assert.deepEqual(cashflowCategoryMark({ type: 'transfer', category: '內轉' }), { icon: 'arrow-left-right', tone: SPEND_REST });
  assert.deepEqual(cashflowCategoryMark({ type: 'transfer', category: '生活' }), { icon: 'arrow-left-right', tone: SPEND_REST }, '內轉看種類，不看分類名');
  const fallback = { icon: 'receipt-text', tone: SPEND_REST };
  for (const category of ['其他', '寵物', '', undefined, 42]) {
    assert.deepEqual(cashflowCategoryMark({ type: 'expense', category }), fallback, `${String(category)} 沒有對應：灰色收據`);
  }
  // 分類名是使用者打的字；保留字要用 JSON.parse 才做得出「自有的 __proto__ 鍵」（AGENTS 鐵則 3.5）
  for (const category of JSON.parse('["__proto__","toString","constructor","hasOwnProperty"]')) {
    assert.deepEqual(cashflowCategoryMark({ type: 'expense', category }), fallback, `${category} 不可撈到物件原型上的東西`);
  }
  assert.deepEqual(cashflowCategoryMark(undefined), fallback);
});

