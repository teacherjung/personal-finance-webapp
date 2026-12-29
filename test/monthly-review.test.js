// 月度回顧 P1：消費視角的兩帳聯集、退款跨月配對與分類彙總。
// 只用合成資料，不讀取任何真實 store。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { consumptionByMonth, buildMonthlyReview, pairRefunds } from '../lib/derive.js';
import { refundPairKeyOf } from '../lib/statement.js';

const tx = (id, date, amount, extra = {}) => ({
  id, date, amount, type: 'expense', ledger: 'card', source: 'stmt',
  account: '合成測試卡', storeKey: '星巴克', note: '星巴克', category: '飲食', subcategory: '飲料／咖啡',
  stmtRef: `card-1|${date}|${amount}|星巴克`, ...extra,
});

test('consumptionByMonth：跨月退款抵回原消費月與原分類，退款月不變負', () => {
  const out = consumptionByMonth({ transactions: [
    tx('buy', '2026-05-10', 500),
    tx('refund', '2026-07-02', -500, { category: '其他', subcategory: '未分類', note: '星巴克退款' }),
    tx('cash', '2026-05-12', 300, { ledger: 'cashflow', source: 'bank', account: '現金', storeKey: '市場', category: '生活', subcategory: '', stmtRef: undefined }),
  ] });

  assert.equal(out.byMonth['2026-05']['飲食'].total, 0, '退款歸原購買月與原分類');
  assert.equal(out.byMonth['2026-05']['生活'].total, 300, '現金流帳本也要納入消費視角');
  assert.equal(out.byMonth['2026-07'], undefined, '退款本身不應讓退款月出現負消費');
  assert.deepEqual(out.unmatchedRefunds, []);
});

test('consumptionByMonth：先匯退款時擱置，後補舊月消費會自癒', () => {
  const refund = tx('refund', '2026-07-02', -500, { note: '星巴克退款' });
  const first = consumptionByMonth({ transactions: [refund] });
  assert.equal(first.unmatchedRefunds.length, 1);
  assert.equal(first.unmatchedRefunds[0].amount, 500);
  assert.deepEqual(Object.keys(first.byMonth), [], '孤兒退款不可出現在任何月份');

  const healed = consumptionByMonth({ transactions: [refund, tx('buy', '2026-05-10', 500)] });
  assert.equal(healed.unmatchedRefunds.length, 0);
  assert.equal(healed.byMonth['2026-05']['飲食'].total, 0);
});

test('consumptionByMonth：部分退款不亂抵；同額退款一對一、優先最近的較早消費', () => {
  const out = consumptionByMonth({ transactions: [
    tx('old', '2026-04-01', 500),
    tx('recent', '2026-05-01', 500),
    tx('refund-1', '2026-07-01', -500),
    tx('refund-2', '2026-07-02', -500),
    tx('partial', '2026-07-03', -200),
    tx('extra-refund', '2026-07-04', -500),
  ] });

  assert.equal(out.byMonth['2026-05']['飲食'].total, 0, '第一筆先抵最近的 5 月');
  assert.equal(out.byMonth['2026-04']['飲食'].total, 0, '第二筆才抵 4 月，同一消費不重複用');
  assert.deepEqual(out.unmatchedRefunds.map(r => r.amount), [200, 500], '部分退款與多出的退款都明示擱置');
});

test('consumptionByMonth：同店同額也不可跨卡或用同日交易配對，且不修改 db', () => {
  const db = { transactions: [
    tx('card-a-buy', '2026-05-01', 500),
    tx('card-b-refund', '2026-07-01', -500, { stmtRef: 'card-2|2026-07-01|-500|星巴克退款' }),
    tx('same-day-buy', '2026-06-01', 800, { storeKey: '書店', stmtRef: 'card-1|2026-06-01|800|書店' }),
    tx('same-day-refund', '2026-06-01', -800, { storeKey: '書店', stmtRef: 'card-1|2026-06-01|-800|書店退款' }),
  ] };
  const before = JSON.stringify(db);
  const out = consumptionByMonth(db);

  assert.equal(out.byMonth['2026-05']['飲食'].total, 500);
  assert.equal(out.byMonth['2026-06']['飲食'].total, 800);
  assert.deepEqual(out.unmatchedRefunds.map(r => r.amount), [800, 500]);
  assert.equal(JSON.stringify(db), before, '彙總只能推導，不可偷寫 refundOf 或改交易');
});

test('pairRefunds：明細沒有帳單編號時靠卡名認同一張，卡名存成數字、清單的跟寫成字的認得；讀不出來、存成物件的不拿來認，也不會整塊算不出來（備份裡才會有）', () => {
  const odd = JSON.parse('{"toString":null}');
  for (const [buy, back, same, shown] of [['甲卡', '甲卡', true], ['甲卡', '乙卡', false, '乙卡'], [' 甲卡 ', '甲卡', true], [7, '7', true], ['0', 0, true], [7, 8, false, '8'], [['甲卡'], '甲卡', true],
    [{ label: '甲卡' }, { label: '乙卡' }, false, ''], [{ label: '甲卡' }, { label: '甲卡' }, false, ''], [odd, odd, false, ''], ['', '', false, '']]) {
    const { pairs, unmatchedRefunds } = pairRefunds({ transactions: [
      tx('buy', '2026-05-01', 500, { account: buy, stmtRef: undefined }), tx('refund', '2026-07-01', -500, { account: back, stmtRef: undefined })] });
    assert.deepEqual([pairs.map(p => [p.purchase.id, p.refund.id]), unmatchedRefunds.map(r => r.account)], same ? [[['buy', 'refund']], []] : [[], [shown]], JSON.stringify([buy, back]));
  }
});

test('consumptionByMonth：排除繳卡費、外幣、壞日期與非支出；使用者文字不污染原型', () => {
  const protoCategory = JSON.parse('{"id":"proto","date":"2026-05-03","amount":100,"type":"expense","ledger":"cashflow","category":"__proto__","subcategory":"toString","account":"cash","storeKey":"shop"}');
  const out = consumptionByMonth({ transactions: [
    protoCategory,
    tx('payment', '2026-05-04', 10_000, { ledger: 'cashflow', source: 'bank', category: '', subcategory: '', note: '信用卡款', stmtRef: undefined }),
    tx('usd', '2026-05-05', 100, { currency: 'USD' }),
    tx('bad-date', '2026-02-31', 100),
    tx('income', '2026-05-06', 100, { type: 'income' }),
    tx('transfer', '2026-05-07', 100, { type: 'transfer' }),
  ] });

  assert.equal(out.byMonth['2026-05']['__proto__'].total, 100);
  assert.equal(out.byMonth['2026-05']['__proto__'].subs.toString, 100);
  assert.equal(Object.getPrototypeOf(out.byMonth), null);
  assert.equal(Object.getPrototypeOf(out.byMonth['2026-05']), null);
  assert.equal(Object.getPrototypeOf(out.byMonth['2026-05']['__proto__'].subs), null);
  assert.equal(Object.prototype.polluted, undefined);
  assert.deepEqual(Object.keys(out.byMonth), ['2026-05']);
});

test('buildMonthlyReview：只列過完的月份、不補記帳前假月，分類百分比與現金流透支分開', () => {
  const db = { transactions: [
    tx('a', '2026-03-03', 300, { category: '飲食', subcategory: '' }),
    tx('b', '2026-03-04', 100, { category: '生活', subcategory: '日用品' }),
    tx('income', '2026-03-10', 250, { type: 'income', ledger: 'cashflow', source: undefined, category: '工作', subcategory: '薪資', stmtRef: undefined }),
    tx('cash-expense', '2026-03-11', 400, { ledger: 'cashflow', source: 'bank', account: '現金', storeKey: '房東', category: '居住', subcategory: '房租', stmtRef: undefined }),
    tx('current', '2026-07-01', 999),
  ] };
  const out = buildMonthlyReview(db, '2026-03', new Date(2026, 6, 22));

  assert.deepEqual(out.months.map(m => m.month), ['2026-03', '2026-04', '2026-05', '2026-06']);
  assert.equal(out.months[0].total, 800, '消費視角同時收 card 與 cashflow');
  assert.equal(out.months[1].hasData, false, '開始記帳後的空檔要誠實標記');
  assert.equal(out.months.some(m => m.month === '2026-07'), false, '本月不列入');
  assert.equal(out.selected.total, 800);
  assert.deepEqual(out.selected.categories.map(c => [c.name, c.amount, c.pct]), [
    ['居住', 400, 50], ['飲食', 300, 37.5], ['生活', 100, 12.5],
  ]);
  assert.equal(out.selected.categories.find(c => c.name === '飲食').subcategories[0].name, '（未分子類）');
  assert.deepEqual(out.selected.cashflow, { month: '2026-03', income: 250, expense: 400, net: -150, rows: 2, daily: 2, overdraft: true, overdraftAmount: 150 });
});

test('buildMonthlyReview：打開時停在最近一個帳單到齊的月份；都沒到齊就停在最近有消費的；他點了沒到齊的月份照樣給', () => {
  const cards = [{ id: 'card-1', name: '合成測試卡', issuer: '合成銀行', type: 'credit', statementDay: 5 }], now = new Date(2026, 6, 22);
  const buy = (date, stmtMonth) => tx(date, date, 700, { stmtMonth }), three = [buy('2026-04-20', '2026-05'), buy('2026-05-20', '2026-06'), buy('2026-06-03', '2026-06')];
  const of = (transactions, month = '') => buildMonthlyReview({ cards, transactions }, month, now);
  const late = of(three);
  assert.deepEqual([late.selectedMonth, late.months.map(row => Boolean(row.lacking))], ['2026-05', [false, false, true]]);
  assert.deepEqual(late.months[2].lacking, { cards: [{ name: '合成測試卡', until: '2026-06-05' }], bank: false });
  assert.deepEqual([of(three, '2026-06').selectedMonth, of(three, '2026-06').selected.total], ['2026-06', 700]);
  assert.equal(of([...three, buy('2026-07-02', '2026-07')]).selectedMonth, '2026-06', '下一期進來就到齊了');
  assert.equal(of([buy('2026-05-03', '2026-05')]).selectedMonth, '2026-05', '有花費的那個月還沒到齊，也不可以停在空白的 6 月');
  const misread = of([buy('2026-04-20', '2026-05'), buy('2026-06-03', '2027-06'), tx('fee', '2026-06-23', 7000, { ledger: 'cashflow', source: 'bank', stmtRef: undefined, category: '', note: '合成銀行卡費' })], '2026-06');
  assert.deepEqual([misread.months.map(row => Boolean(row.lacking)), misread.selected.stray.count], [[false, false, true], 0], '帳單年月讀成隔年的照刷卡日算：6 月還沒到齊，卡費也找得到明細');
});

test('buildMonthlyReview：銀行那本這個月有幾筆、其中幾筆是日常收支；找不到明細的卡費算進未計入消費的筆數', () => {
  const bank = (id, date, extra = {}) => tx(id, date, 7000, { ledger: 'cashflow', source: 'bank', stmtRef: undefined, category: '居住', ...extra });
  const rows = [tx('card', '2026-05-10', 700), bank('rent', '2026-06-07'), bank('sofa', '2026-05-07', { oneOff: true }), bank('usd', '2026-04-07', { currency: 'USD' }), bank('move', '2026-05-08', { type: 'transfer', category: '內轉' })];
  const count = (month) => { const { rows: all, daily } = buildMonthlyReview({ transactions: [tx('first', '2026-03-10', 700), ...rows] }, month, new Date(2026, 6, 22)).selected.cashflow; return [all, daily]; };
  assert.deepEqual(['2026-03', '2026-05', '2026-06', '2026-04'].map(count), [[0, 0], [2, 0], [1, 1], [1, 1]], '刷卡不算；內轉與一次性算紀錄、不算日常；外幣照算，現金流照樣加它');
  const fees = [['2026-06-23', 44000], ['2026-05-23', 27000]].map(([date, amount]) => bank(`fee${date}`, date, { category: '', note: '台新卡費', amount }));
  const lost = (month) => { const { selected, excluded } = buildMonthlyReview({ transactions: [...rows, ...fees] }, month, new Date(2026, 6, 22)); return [selected.stray, excluded.count]; };
  assert.deepEqual(lost('2026-06'), [{ count: 1, total: 44000 }, 1]);
  assert.deepEqual(lost('2026-05'), [{ count: 1, total: 27000 }, 2], '看哪個月就列哪個月扣的；另一筆是那個月的一次性');
});

test('buildMonthlyReview：一筆卡費有沒有分類，消費和「找不到明細」讀法一樣：不會兩邊都算，也不會兩邊都漏', () => {
  const blank = ['', ' ', undefined, null, 0, false, []], filed = ['居住', 45, true, ['居住'], {}];
  for (const category of [...blank, ...filed]) {
    const fee = tx('fee', '2026-06-20', 900, { ledger: 'cashflow', source: 'bank', stmtRef: undefined, note: '台新信用卡費', category }), { total, stray } = buildMonthlyReview({ transactions: [fee] }, '2026-06', new Date(2026, 6, 22)).selected;
    assert.deepEqual([total, stray], filed.includes(category) ? [900, { count: 0, total: 0 }] : [0, { count: 1, total: 900 }], JSON.stringify(category));
  }
});

test('buildMonthlyReview：備份裡幣別壞掉的那一筆不算台幣，消費回顧照樣開得起來；刷卡日清空的也一樣', () => {
  const card = { id: 'card-1', name: '合成測試卡', issuer: '台新銀行', type: 'credit', statementDay: 25 }, pay = { ledger: 'cashflow', source: 'bank', stmtRef: undefined, note: '台新信用卡費', category: '' };
  for (const currency of [{ toString: null }, [{ toString: null }], { toString: 1, valueOf: 1 }, {}]) for (const date of ['2026-06-21', '']) {
    const rows = [tx('good', '2026-06-20', 900), tx('bad', '2026-06-21', 700, { date, currency }), tx('fee', '2026-06-27', 77, { ...pay, date: date && '2026-06-27', currency })];
    const { total, stray } = buildMonthlyReview({ cards: [card], transactions: rows }, '2026-06', new Date(2026, 6, 22)).selected;
    assert.deepEqual([total, stray], [900, { count: 0, total: 0 }], `${JSON.stringify(currency)}、${date || '清空'}`);
  }
});

test('buildMonthlyReview：未指定月份時跳過尚未匯入的空月，明點空月仍照選', () => {
  const db = { transactions: [
    tx('may', '2026-05-08', 500, { category: '飲食' }),
  ] };
  const now = new Date(2026, 6, 22);

  const defaultReview = buildMonthlyReview(db, '', now);
  assert.deepEqual(defaultReview.months.map(m => [m.month, m.total]), [['2026-05', 500], ['2026-06', 0]]);
  assert.equal(defaultReview.selectedMonth, '2026-05', '最新的月份空白時，預設應回到最近有消費的月份');

  const requestedEmpty = buildMonthlyReview(db, '2026-06', now);
  assert.equal(requestedEmpty.selectedMonth, '2026-06', '使用者明點空月時仍須尊重選擇');
});

// ── 回饋（點數折抵）＝負數列的第三格（使用者定 2026-08-06）─────────────────────────────
// 判準本身的正負例在 test/reward-credit.test.js；這裡測的是「進了 pairRefunds 之後行為變成怎樣」。
const reward = (id, date, amount, extra = {}) => tx(id, date, amount, {
  storeKey: '折帳單', note: '折帳單（信用卡點數折抵消費）', category: '其他', subcategory: '未分類',
  stmtRef: `card-1|${date}|${amount}|折帳單_信用卡點數折抵消費`, ...extra,
});

test('回饋｜不進退款配對：配對身分真的撞上時，那筆真消費不會被抵掉', () => {
  // ⚠️ **配對身分不是 storeKey，是帳單原文算出來的 refundPairKeyOf**（lib/derive.js 的 refundPairIdentity）。
  //    第一版這題的 fixture 給消費與回饋兩種不同的原文（`某店消費` vs `折帳單_…`）＝兩把鑰匙根本不同，
  //    回饋本來就配不到任何東西 ⇒ 就算把「回饋提前 continue」整段拿掉、讓它照常進配對池，這題照樣全綠。
  //    （Grok 掃描 2026-08-23 抓到；我實跑那個突變確認 12 題全過＝原版是空包彈。）
  //    正解＝兩組的配對鑰匙**都相同**（都是 `星巴克`），唯一的變因只有負數列原文帶不帶回饋字樣。
  const buy = (id) => tx(id, '2026-05-10', 365, { note: '星巴克', stmtRef: 'card-1|2026-05-10|365|星巴克' });
  // ⚠️ **變因只有一個**這件事要自己斷言，不能靠「今天剛好相等」：兩組的配對鑰匙必須都等於消費那把。
  //    現況三者都被 lib/statement.js 的 STORE_CANON 收成 `星巴克`；哪天有人把 /點數折抵/ 排到 /星巴克/ 前面，
  //    實驗組的鑰匙就會變成 `點數折抵` ⇒ 兩組不再可比 ⇒ 這題會靜靜退化成空包彈。（Grok 掃描 2026-08-23 第 2 條）
  assert.equal(refundPairKeyOf('退貨_星巴克'), refundPairKeyOf('星巴克'), '對照組與消費不同鑰匙＝這題比不出東西');
  assert.equal(refundPairKeyOf('點數折抵_星巴克'), refundPairKeyOf('星巴克'), '實驗組與消費不同鑰匙＝這題比不出東西');

  // 對照組：同一把鑰匙、負數列**沒有**回饋字樣 ⇒ 是普通退款 ⇒ 配得起來、5 月被抵成 0
  const asRefund = consumptionByMonth({ transactions: [
    buy('buy'),
    tx('neg', '2026-06-14', -365, { note: '星巴克退貨', stmtRef: 'card-1|2026-06-14|-365|退貨_星巴克' }),
  ] });
  assert.equal(asRefund.byMonth['2026-05']['飲食'].total, 0, '對照組沒配起來＝這題證明不了任何事（鑰匙沒對上？）');
  assert.equal(asRefund.rewards.length, 0, '對照組不該有回饋');

  // 實驗組：**同一把鑰匙**、負數列帶回饋字樣 ⇒ 不進配對池 ⇒ 5 月那 365 原封不動
  const asReward = consumptionByMonth({ transactions: [
    buy('buy'),
    tx('rw', '2026-06-14', -365, { note: '點數折抵（星巴克）', stmtRef: 'card-1|2026-06-14|-365|點數折抵_星巴克' }),
  ] });
  assert.equal(asReward.byMonth['2026-05']['飲食'].total, 365, '回饋把真消費抵掉了');
  assert.deepEqual(asReward.unmatchedRefunds, [], '回饋不該落進未對應退款清單');
  assert.equal(asReward.rewards.length, 1);
  assert.equal(asReward.rewards[0].amount, 365, '回饋金額要取絕對值＝畫面講「有多少錢」');
});

test('回饋｜自己的月份不長出負數、不新增分類', () => {
  const out = consumptionByMonth({ transactions: [reward('rw', '2026-06-14', -365)] });
  assert.deepEqual(Object.keys(out.byMonth), [], '回饋自己不可長出任何月份');
  assert.equal(out.rewards.length, 1);
});

test('回饋｜讓位給真退款：三列同一把配對鑰匙時，配上那筆消費的必須是真退款、不是回饋', () => {
  // ⚠️ **不可以用「5 月歸零」當這題的核心斷言**：回饋若仍進配對池，它日期較早會先把消費配走，
  //    5 月**照樣歸零**（只是抵它的人換成回饋）——那條斷言在目標突變下恆真，證明不了題名說的事。
  //    （第一版的註解正好寫反，說「回饋若仍進配對池⋯5 月不會歸零」；Grok 掃描 2026-08-23 第 1 條抓到。）
  //    真正要釘的是**配對關係本身**：pairs 裡那一對的 refund 必須是 `ref`，不是 `rw`。
  const rows = [
    tx('buy', '2026-05-10', 365, { note: '星巴克', stmtRef: 'card-1|2026-05-10|365|星巴克' }),
    tx('rw', '2026-05-20', -365, { note: '點數折抵（星巴克）', stmtRef: 'card-1|2026-05-20|-365|點數折抵_星巴克' }),
    tx('ref', '2026-06-14', -365, { note: '星巴克退貨', stmtRef: 'card-1|2026-06-14|-365|退貨_星巴克' }),
  ];
  const { pairs, unmatchedRefunds, rewards } = pairRefunds({ transactions: rows });
  assert.equal(pairs.length, 1, '應該恰好配成一對');
  assert.equal(pairs[0].refund.id, 'ref', '配上那筆消費的不是真退款（被回饋佔走了？）');
  assert.equal(pairs[0].purchase.id, 'buy');
  assert.deepEqual(unmatchedRefunds, [], '真退款被擠到未對應清單去了');
  assert.equal(rewards.length, 1, '回饋要獨立成一格');
  assert.equal(rewards[0].id, 'rw');
  // 連帶：消費視角那一頭 5 月確實被抵成 0（由真退款抵的）
  const out = consumptionByMonth({ transactions: rows });
  assert.equal(out.byMonth['2026-05']['飲食'].total, 0);
});

test('回饋｜繳款優先：同時像繳款又像回饋的說明仍走繳款那格（順序不可調換）', () => {
  const out = consumptionByMonth({ transactions: [
    tx('pay', '2026-06-20', -1000, {
      storeKey: '折帳單', note: '自動轉帳扣繳信用卡款 折帳單',
      stmtRef: 'card-1|2026-06-20|-1000|自動轉帳扣繳信用卡款_折帳單',
    }),
  ] });
  assert.deepEqual(out.unmatchedRefunds, []);
  assert.deepEqual(out.rewards, [], '繳款被判成回饋了——三格的順序被調換過');
});

test('回饋｜月度回顧的回饋格與未對應退款同為全庫口徑（窗口外的回饋不可從畫面消失）', () => {
  // 回饋日期刻意放在「近六個月」之外——那正是使用者真實資料的處境（2025-09 的折抵）。
  const now = new Date(2026, 7, 24);   // 2026-08-24：窗口＝2026-02〜2026-07
  const review = buildMonthlyReview({ transactions: [
    reward('rw', '2025-09-14', -365),
    tx('buy', '2026-06-10', 500),
  ] }, '', now);
  assert.equal(review.rewards.count, 1, '窗口外的回饋在月度回顧上整個看不見了');
  assert.equal(review.rewards.total, 365);
  assert.equal(review.rewards.items[0].store, '折帳單（信用卡點數折抵消費）');
  assert.equal(review.unmatchedRefunds.count, 0, '回饋不該同時出現在未對應退款那一格');
});

test('buildMonthlyReview：沒算進消費的筆數合計，同時是一次性又對不到消費的退款只算一次；別的月份的一次性不算', () => {
  const orphan = (id, date, extra = {}) => tx(id, date, -70, { storeKey: id, note: `${id}退款`, ...extra });
  const review = buildMonthlyReview({ transactions: [
    tx('buy', '2026-06-10', 500),
    orphan('r1', '2026-03-02'), orphan('r2', '2026-06-02', { ledger: 'cashflow', source: 'bank', stmtRef: undefined, oneOff: true }),
    tx('point', '2026-06-03', -30, { storeKey: '折帳單', note: '折帳單', stmtRef: 'card-1|2026-06-03|-30|折帳單_信用卡點數折抵消費' }),
    tx('car', '2026-06-05', 9000, { type: 'income', ledger: 'cashflow', source: 'bank', stmtRef: undefined, oneOff: true }),
    tx('old', '2026-05-05', 800, { ledger: 'cashflow', source: 'bank', stmtRef: undefined, oneOff: true }),
  ] }, '2026-06', new Date('2026-07-15T00:00:00Z'));
  assert.deepEqual([review.unmatchedRefunds.count, review.rewards.count, review.selected.oneOff.count], [2, 1, 2], '三類各自的筆數：這一題的前提');
  assert.deepEqual(review.excluded, { count: 4, both: 1 });
});

test('buildMonthlyReview：只有一次性收支的月份照樣列出來，但標明不是平常的月份；有平常收入、沒有消費的月份不標', () => {
  const bank = (id, date, amount, extra = {}) => tx(id, date, amount, { ledger: 'cashflow', source: 'bank', stmtRef: undefined, ...extra });
  const review = buildMonthlyReview({ transactions: [
    bank('a', '2026-04-05', 600), bank('once', '2026-05-05', 100000, { oneOff: true }),
    bank('pay', '2026-06-05', 80000, { type: 'income' }), bank('car', '2026-06-06', 9000, { type: 'income', oneOff: true }),
  ] }, '', new Date('2026-08-15T00:00:00Z'));
  assert.deepEqual(review.months.map(row => [row.month, row.total, row.hasData, row.onlyOneOff]), [['2026-04', 600, true, false], ['2026-05', 0, true, true], ['2026-06', 0, true, false], ['2026-07', 0, false, false]]);
});
