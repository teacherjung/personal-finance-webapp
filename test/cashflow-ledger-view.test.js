// @ts-check
// 銀行收支頁的純計算：主卡那一行小字、明細的範圍、帳戶與搜尋、篩選後的合計、分頁、每一列前面的分類小圖示。
// 畫面怎麼接這些函式由 test/cashflow-reload.test.js 的「明細」幾題守；本檔只管算出來的東西對不對。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  CASHFLOW_SCOPES, cashflowAccountChoices, cashflowAccountKey, cashflowAppliedText, cashflowBlankChoice, cashflowCategory, cashflowCategoryMark, cashflowCategoryNote, cashflowCoverageText, cashflowInScope, cashflowLedgerRows,
  cashflowMonthSummary, cashflowPage, cashflowSubtotal, hasCardDetail, transferOutTotal,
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

// 沒有分類的四種：繳信用卡費、刷金融卡買東西、刷金融卡退貨、收入（退回來的那一筆記在卡片那一頁，這裡只是錢進來）
const FEE = { id: 'f1', date: '2026-11-23', type: 'expense', category: '', subcategory: '', account: '活存', amount: 7700, bankSummary: '合成扣款', bankNote: '合成銀行' };
const SWIPE = { ...FEE, id: 'f2', bankSummary: '刷卡消費', bankNote: '合成店家' }, BACK = { ...SWIPE, id: 'f3', type: 'income', bankSummary: '刷卡退貨' }, BLANK_IN = { ...FEE, id: 'f4', type: 'income' };
// 很早匯入的，沒有另外存帳單印的字，最早那幾份連鑰匙都沒有；手動記的，摘要是他自己寫的
const OLD = { ...SWIPE, source: 'bank', bankSummary: undefined, bankNote: undefined, note: '合成店家', bankKey: '刷卡消費|合成店家' }, OLDEST = { ...OLD, note: '刷卡消費・合成店家', bankKey: undefined }, BY_HAND = { type: 'expense', category: '', summary: '刷卡消費', note: '刷卡消費' };

test('分類那一欄：沒有分類的寫出它是什麼，搜尋也找得到；有分類的照分類寫；沒有分類的收入沒有字', () => {
  const words = (/** @type {any} */ t) => cashflowCategory(t).join('/');
  assert.equal(words({ ...FEE, category: '生活', subcategory: '卡費' }), '生活/卡費');
  for (const subcategory of ['', ' ', undefined]) assert.equal(words({ ...FEE, category: '生活', subcategory }), '生活');
  assert.equal(words({ ...SWIPE, category: '其他', subcategory: '未分類' }), '其他/未分類', '刷金融卡的，沒對到明細的那幾筆照樣有分類');
  for (const category of ['', ' ', undefined, null]) for (const subcategory of [category, '房租']) assert.equal(words({ ...FEE, category, subcategory }), '繳信用卡費', '大分類空著的，算消費時也跳過');
  assert.deepEqual([{ ...FEE, category: 7 }, { ...BLANK_IN, subcategory: '薪資' }].map(words), ['7', '薪資'], '備份裡存成數字的，算消費時有算，不是繳卡費');
  assert.deepEqual([{ ...BY_HAND, summary: '還信用卡' }, BY_HAND].map(words), ['繳信用卡費', '繳信用卡費'], '手動記的，沒有帳單上的字');
  assert.deepEqual([SWIPE, { ...SWIPE, summary: '買菜' }, BACK, OLD, OLDEST, { ...OLDEST, note: '刷卡消費', bankKey: '' }, { ...OLD, bankKey: JSON.parse('{"toString":null}'), type: 'income' }, BLANK_IN, { type: 'transfer' }, null].map(words), [...Array(6).fill('刷金融卡'), '', '', '', ''], '摘要改過的，看帳單印的');
  const found = (/** @type {string} */ query) => ids(cashflowLedgerRows([...ROWS, FEE, SWIPE, BACK, BLANK_IN], { scope: 'all', account: '', query }));
  assert.equal(found('繳信用卡費'), 'f1');
  assert.equal(found('刷金融卡'), 'f2,f3');
});

test('分類選單值是空的那一項：支出都有「繳信用卡費」；刷金融卡的，找不到刷卡明細、現在也有分類的才沒有；收入，現在就沒有分類的才有', () => {
  const label = (/** @type {string} */ flow, /** @type {any} */ t, /** @type {boolean|null} */ detail = false) => cashflowBlankChoice(flow, t, detail).map(each => { assert.equal(each.value, ''); return each.label; }).join('、');
  const fee = '繳信用卡費（不算消費）', card = '刷金融卡（明細記在信用卡費頁）';
  for (const t of [undefined, FEE, { ...FEE, category: '生活' }, BLANK_IN, BY_HAND, { ...BY_HAND, category: '生活' }]) assert.equal(label('expense', t), fee);
  assert.deepEqual([undefined, BLANK_IN, { ...BLANK_IN, category: ' ' }, { ...BLANK_IN, category: '工作' }, FEE].map(t => label('income', t)), ['', '（不分類）', '（不分類）', '', ''], '換金流的，不會多一項');
  for (const [flow, t] of /** @type {[string, any][]} */ ([['expense', SWIPE], ['income', BACK], ['expense', { ...SWIPE, summary: '買菜' }], ['expense', OLD], ['expense', OLDEST]])) {
    assert.equal(label(flow, { ...t, category: ' ' }), card);
    assert.deepEqual([true, null, false].flatMap(detail => [label(flow, t, detail), label(flow, { ...t, category: '飲食' }, detail)]), [card, card, card, card, card, ''], '找不到明細的，消費只記在這一筆；分不出來的（null），選錯了要改得回來');
  }
  for (const t of [undefined, FEE, SWIPE, BLANK_IN, { type: 'transfer' }]) assert.equal(label('transfer', t, true), '');
});

test('刷金融卡的有沒有刷卡明細：同一份銀行帳單帶進來、帳單印的金額一樣的才算，退貨的是負的；一樣金額的有好幾筆、明細不夠的，或帳單印的讀不出來的，分不出來', () => {
  const printed = (/** @type {'out'|'in'} */ dir, /** @type {number} */ amount, bank = 'bank') => ({ dir, amount, importBatch: 'b1', bankRef: `${bank}|900100****3301|2026-11-23|${dir}|${amount}|70000|刷卡消費|合成店家` });
  const out = { ...SWIPE, ...printed('out', 7700) }, back = { ...BACK, ...printed('in', 7700) }, twin = { ...out, date: '2026-11-25' };
  const bought = { ledger: 'card', source: 'stmt', importBatch: 'c1', bankBatch: 'b1', amount: 7700, note: '合成店家', stmtRef: 'c7|2026-11-22|7700|合成店家' }, returned = { ...bought, amount: -7700, stmtRef: 'c7|2026-11-22|-7700|合成店家' };
  const found = (/** @type {any} */ t, /** @type {any[]} */ ...others) => hasCardDetail(t, [t, ...others]);
  assert.deepEqual([found(out, bought), found(back, returned), found(out, bought, back, returned), found(out, { ...bought, amount: 770 }), found(out, { ...bought, stmtRef: 'c7|2026-11-22|7700|國外交易服務費' })], Array(5).fill(true), '後兩筆：跟別人分攤，把明細的金額改小了；帳單自己列了一筆服務費');
  for (const others of [[], [returned], [{ ...bought, bankBatch: 'b2' }], ...['c7|2026-11-22|77|合成店家', 'c7|2026-11-22|7700|合成店家 國外交易服務費'].map(stmtRef => [{ ...bought, stmtRef }])]) assert.equal(found(out, ...others), false, JSON.stringify(others));
  assert.equal(found(back, bought), false);
  for (const bank of ['bank', 'bank2|合成銀行']) for (const [each, detail] of [[{ ...SWIPE, ...printed('out', 7700, bank) }, bought], [{ ...BACK, ...printed('in', 7700, bank) }, returned]]) {
    assert.deepEqual([found({ ...each, amount: 77, dir: undefined }, detail), found({ ...each, bankRef: each.bankRef.replace('|7700|', '|77|') }, detail)], [true, false], `${bank}：看帳單印的，不看後來改的`);
  }
  assert.deepEqual([found(out, twin, bought), found(twin, out, bought), found(out, { ...twin, amount: 77 }, bought), found(out, twin, bought, { ...bought, stmtRef: `${bought.stmtRef}|#2` })], [null, null, null, true]);
  assert.equal(found(out, twin), false, '一筆明細都沒有的，兩筆都沒有');
  for (const other of [{ ...twin, importBatch: 'b2' }, { ...twin, ...printed('out', 77), amount: 7700 }, { ...twin, ...printed('in', 7700) }, { ...twin, bankSummary: '跨行轉帳' }]) assert.equal(found(out, other, bought), true, '不是同一種的，不用等它的明細');
  assert.deepEqual([hasCardDetail(undefined, [bought]), found({ ...out, importBatch: undefined }, { ...bought, bankBatch: undefined }), hasCardDetail(out)], Array(3).fill(false), '新的一筆、認不出是哪一份帳單的');
  // 備份壞掉才會有：那一筆明細可能是它的，不拿現在的金額猜
  const odd = [undefined, null, 7, '', JSON.parse('{"toString":null}')];
  for (const bankRef of [...odd, 'bank|900100****3301', ...['out|', 'out|七千七', '|7700', '出帳|7700'].map(move => `bank|900100****3301|2026-11-23|${move}|70000|刷卡消費|合成店家`)]) {
    assert.deepEqual([found({ ...out, bankRef }, bought), found({ ...out, bankRef }), found(out, { ...twin, bankRef }, bought), found(out, { ...twin, bankRef }, bought, bought), found(out, { ...twin, bankRef, bankSummary: '跨行轉帳' }, bought)], [null, false, null, true, true], JSON.stringify(bankRef));
  }
  assert.deepEqual([returned, bought].map(detail => found({ ...back, bankRef: back.bankRef.replace('|7700|', '||') }, detail)), [null, null], '退貨的也一樣');
  for (const stmtRef of [...odd, 'c7|2026-11-22', 'c7|2026-11-22||合成店家', 'c7|2026-11-22|七千七|合成店家']) assert.deepEqual([found(out, { ...bought, stmtRef }), found(out, bought, { ...bought, stmtRef })], [null, true], JSON.stringify(stmtRef));
});

test('分類下面的提醒：選「繳信用卡費」的說什麼時候才選；字看起來是繳卡費、選了別的，說會算兩次', () => {
  const say = (/** @type {string} */ category, summary = '', remark = '', /** @type {any} */ t = undefined, /** @type {boolean|null} */ detail = false, flow = 'expense') => cashflowCategoryNote({ flow, category, summary, remark }, t, detail);
  const when = '這張卡的帳單有匯入才選這一項：刷卡明細已經算過消費，這裡不再算一次。', twice = '看起來是繳信用卡費。這張卡的帳單有匯入的話，請選「繳信用卡費（不算消費）」，不然會算兩次。', card = '買了什麼記在「信用卡費」頁，再選分類會算兩次。', same = '「信用卡費」頁找得到這一筆才選這一項（刷兩次，要有兩筆），不然這筆消費就沒算到。';
  assert.deepEqual([say(''), say('', '房租'), say('', '', '', FEE)], [when, when, when]);
  const spent = { ...FEE, category: '生活' };
  assert.deepEqual([say('生活', '信用卡自動扣繳 '), say('生活', '十一月', ' 台新卡費'), say('生活', '十一月', '卡費', spent), say('生活', '繳信用卡', '', spent), say('生活', '十一月', '', { ...spent, bankNote: '台新卡費' })], Array(5).fill(twice), '帳單印的、他寫的都看');
  assert.deepEqual([say('生活', '房租'), say('生活', '房租', '', spent), say('生活', '房租', '', BLANK_IN), say('居住', '房租', '', FEE), say('其他', '信用卡年費', '', FEE)], Array(5).fill(''), '字看不出是繳卡費的不提醒，按錯成「繳信用卡費」的才改得回去');
  // 不是在繳帳單，備註剛好寫了信用卡的
  for (const summary of ['跨轉手續費', 'CD提款', '金融卡消費']) assert.deepEqual([say('其他', summary, '繳信用卡'), say('其他', '十一月', '繳信用卡', { ...spent, bankSummary: summary, bankNote: '繳信用卡' })], ['', ''], summary);
  for (const [summary, bankKey, note] of [['跨轉手續'], ['跨轉', '跨轉手續費|合成銀行'], ['跨轉', '', '跨轉手續費・合成銀行']]) assert.equal(say('其他', summary, '繳信用卡', { ...spent, source: 'bank', bankSummary: undefined, bankNote: undefined, bankKey, note }), '', '很早匯入的');
  assert.deepEqual([say('', '', '', SWIPE, true), say('飲食', '', '', SWIPE, true), say('飲食', '', '', { ...SWIPE, category: '飲食' }, true)], [card, card, card]);
  assert.deepEqual([say('', '', '', SWIPE), say('飲食', '信用卡費', '', SWIPE)], [same, '']);
  assert.deepEqual([say('', '', '', SWIPE, null), say('飲食', '', '', { ...SWIPE, category: '飲食' }, null)], [same, '「信用卡費」頁找得到這一筆的話，再選分類會算兩次。'], '分不出來的，兩種都提醒');
  for (const flow of ['income', 'transfer']) assert.equal(say('', '信用卡費', '', FEE, false, flow), '');
  for (const [category, t, detail] of /** @type {[string, any, (boolean|null)?][]} */ ([['', FEE], ['生活', { ...spent, bankNote: '台新卡費' }], ['飲食', SWIPE, true], ['飲食', SWIPE, null], ['', SWIPE]])) {
    const form = { flow: 'expense', category, summary: '', remark: '' };
    assert.deepEqual([cashflowCategoryNote(form, t, detail) !== '', cashflowCategoryNote({ ...form, oneOff: true }, t, detail)], [true, ''], '標了一次性的，整筆不進消費');
  }
});

test('同類一起改完，說改了幾筆、幾筆沒有改、為什麼', () => {
  const said = (/** @type {number} */ skipped, /** @type {number|undefined} */ kept, category = '', back = 0) => cashflowAppliedText({ changed: 2, skipped, kept, back }, category);
  assert.deepEqual([said(0, 0), said(0, undefined), said(1, 0), said(0, 1), said(0, 1, '飲食'), said(1, 7)], ['分類同步 2 筆', '分類同步 2 筆', '分類同步 2 筆（1 筆方向不符）', '分類同步 2 筆（1 筆沒有刷卡明細，沒有改成這一類）', '分類同步 2 筆（1 筆已經有刷卡明細，沒有改成這一類）', '分類同步 2 筆（1 筆方向不符；7 筆沒有刷卡明細，沒有改成這一類）']);
  assert.equal(said(0, 7, '飲食', 3), '分類同步 2 筆（7 筆已經有刷卡明細，沒有改成這一類，其中 3 筆從內轉改回來）');
  const unsure = (/** @type {number} */ still, kept = 0) => cashflowAppliedText({ changed: 2, skipped: 0, kept, unsure: 7, still }, '飲食');
  assert.deepEqual([unsure(0), unsure(3), unsure(3, 1)], ['分類同步 2 筆（7 筆分不出有沒有刷卡明細，沒有改）', '分類同步 2 筆（7 筆分不出有沒有刷卡明細，沒有改，其中 3 筆還是內轉，請一筆一筆改）', '分類同步 2 筆（1 筆已經有刷卡明細，沒有改成這一類；7 筆分不出有沒有刷卡明細，沒有改，其中 3 筆還是內轉，請一筆一筆改）']);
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

