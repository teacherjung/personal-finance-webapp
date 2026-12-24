// 未來付款時間軸（功能候選 1-4）：後端收錄判準＋前端純呈現層。
// 「今天」一律由考題帶入固定日期，不受跨月與時區影響（2026-08-01 假紅事故的教訓，見 test/derive-reminders.test.js 檔頭）。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { computeUpcomingPayments, buildSummary, billDueOf } from '../lib/derive.js';
import { extractDueDate, extractStatementMonth } from '../lib/statement.js';
import { upcomingPaymentsHtml, upcomingDateLabel, upcomingDaysLabel, upcomingHeadline } from '../public/modules/upcoming-payments.js';
import { dialogScreen } from '../public/modules/overview-dialogs.js';
import { esc } from '../public/modules/html-escape.js';
import { rolledNextCharge } from '../public/modules/subscriptions-model.js';

const NOW = new Date(2026, 11, 14, 15, 30);   // 2026-12-14 下午：時分不可影響天數
const money = (n) => `${Math.round(n).toLocaleString('en-US')} 元`;
/** 「付款時程」說明視窗裡的字（標籤拿掉、空白收成一格）。 */
const NOTES = (dialogScreen('pay', /** @type {any} */ ({ upcomingPayments: { horizonDays: 30 }, subscriptions: { items: [] } }), {}, /** @type {any} */ ({ esc, wan: String, money, icon: () => '' }))?.html ?? '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');
const run = (db) => computeUpcomingPayments({ subscriptions: [], cards: [], insurance: [], ...db }, NOW);

test('時間軸｜三種款項都收、照天數排序，同一天卡費排在保費、訂閱前面', () => {
  const r = run({
    // 三種都放在 12/20 同一天，名稱刻意讓字母序跟種類序相反（訂閱 A、保單 M、卡片 Z 開頭），才分得出是照種類排的；
    // 另一筆訂閱放在更早的 12/16，分得出天數先排
    subscriptions: [
      { id: 's1', name: 'A 串流', amount: 390, cycle: 'monthly', nextCharge: '2026-12-20' },
      { id: 's0', name: 'Z 雲端', amount: 90, cycle: 'monthly', nextCharge: '2026-12-16' },
    ],
    cards: [{ id: 'c1', name: 'Z 卡', type: 'credit', dueDay: 20 }],
    insurance: [{ id: 'p1', policyName: 'M 醫療險', premium: 12000, premiumCycle: 'yearly', nextPayment: '2026-12-20' }],
  });
  assert.deepEqual(r.items.map(i => [i.kind, i.id, i.date, i.days]), [
    ['subscription', 's0', '2026-12-16', 2],
    ['card', 'c1', '2026-12-20', 6],
    ['insurance', 'p1', '2026-12-20', 6],
    ['subscription', 's1', '2026-12-20', 6],
  ]);
  assert.equal(r.horizonDays, 30);
});

test('時間軸｜沒有對得上的帳單時卡費不帶金額、合計只加有金額的項目，並數出沒金額的筆數', () => {
  const r = run({
    subscriptions: [{ id: 's1', name: 'Spotify', amount: 149, cycle: 'monthly', nextCharge: '2026-12-15' }],
    cards: [{ id: 'c1', name: 'A 卡', type: 'credit', dueDay: 25 }],
    insurance: [{ id: 'p1', policyName: '壽險', premium: 5000, premiumCycle: 'yearly', nextPayment: '2026-12-31' }],
  });
  const card = r.items.find(i => i.kind === 'card');
  assert.equal(card.amount, null);
  assert.equal(r.total, 5149);
  assert.equal(r.unknownAmountCount, 1);
});

test('時間軸｜視窗邊界：今天算、第 30 天算、第 31 天與昨天不算', () => {
  const sub = (id, nextCharge) => ({ id, name: id, amount: 1, cycle: 'monthly', nextCharge });
  const r = run({ subscriptions: [sub('today', '2026-12-14'), sub('d30', '2027-01-13'), sub('d31', '2027-01-14'), sub('past', '2026-12-13')] });
  assert.deepEqual(r.items.map(i => i.id), ['today', 'd30']);
  assert.equal(r.items[0].days, 0);
});

test('時間軸｜訂閱收錄判準與提醒牆同口徑：停用、即將停用、終身、沒填日期都不收', () => {
  const base = { amount: 100, cycle: 'monthly', nextCharge: '2026-12-20' };
  const r = run({ subscriptions: [
    { id: 'ok', name: 'ok', ...base },
    { id: 'ended', name: 'ended', ...base, status: 'ended' },
    { id: 'inactive', name: 'inactive', ...base, active: false },
    { id: 'ending', name: 'ending', ...base, status: 'ending', endsOn: '2026-12-25' },
    { id: 'ending-nodate', name: 'ending-nodate', ...base, status: 'ending' },
    { id: 'endsOn', name: 'endsOn', ...base, endsOn: '2026-12-25' },
    { id: 'life', name: 'life', ...base, cycle: 'lifetime' },
    { id: 'nodate', name: 'nodate', amount: 100, cycle: 'monthly' },
  ] });
  assert.deepEqual(r.items.map(i => i.id), ['ok']);
});

test('時間軸｜卡片只收有繳款日的信用卡；繳款日已過就排到下個月，31 號在小月收到月底', () => {
  const r = run({ cards: [
    { id: 'passed', name: 'passed', type: 'credit', dueDay: 10 },     // 12/10 已過 → 1/10（27 天後）
    { id: 'eom', name: 'eom', dueDay: 31 },                            // 沒寫 type＝credit；12/31
    { id: 'debit', name: 'debit', type: 'debit', dueDay: 20 },
    { id: 'member', name: 'member', type: 'membership', dueDay: 20 },
    { id: 'none', name: 'none', type: 'credit' },
    { id: 'bad', name: 'bad', type: 'credit', dueDay: 32 },
    { id: 'cleared', name: 'cleared', type: 'credit', dueDay: null },   // 編輯卡片時把繳款日清空，存進去就是 null
    { id: 'zero', name: 'zero', type: 'credit', dueDay: 0 },
  ] });
  assert.deepEqual(r.items.map(i => [i.id, i.date, i.days]), [['eom', '2026-12-31', 17], ['passed', '2027-01-10', 27]]);
  const feb = computeUpcomingPayments({ cards: [{ id: 'c', name: 'c', type: 'credit', dueDay: 31 }] }, new Date(2027, 1, 3));
  assert.equal(feb.items[0].date, '2027-02-28');
});

test('時間軸｜同一天、同一類的照名稱排，不照存進去的先後', () => {
  const sub = (/** @type {string} */ id, /** @type {string} */ name) => ({ id, name, amount: 1, cycle: 'monthly', nextCharge: '2026-12-20' });
  assert.deepEqual(run({ subscriptions: [sub('s1', 'B 影音'), sub('s2', 'A 影音')] }).items.map(i => i.name), ['A 影音', 'B 影音']);
});

test('時間軸｜保單沒填下次繳費日、日期不合法都不收', () => {
  const r = run({ insurance: [
    { id: 'a', policyName: 'a', premium: 1, nextPayment: '' },
    { id: 'b', policyName: 'b', premium: 1, nextPayment: '2026-02-30' },
    { id: 'c', policyName: 'c', premium: 1, nextPayment: '2026-12-20' },
  ] });
  assert.deepEqual(r.items.map(i => i.id), ['c']);
  // 日期存成不是文字的東西：不收，也不拋錯（時間軸拋錯，整個總覽就讀不到）
  for (const bad of [JSON.parse('{"toString":null}'), ['2026-12-20']]) {
    assert.deepEqual(run({ insurance: [{ id: 'x', policyName: 'x', premium: 1, nextPayment: bad }],
      subscriptions: [{ id: 'y', name: 'y', amount: 1, cycle: 'monthly', nextCharge: bad }] }).items, []);
  }
});

// buildSummary 用真正的今天（不收 now）：日期一律從今天往後推，3／5／10 天都落在 30 天視窗內、不受跨月影響。
const isoFromToday = (/** @type {number} */ n) => { const t = new Date(); t.setDate(t.getDate() + n); return `${t.getFullYear()}-${String(t.getMonth() + 1).padStart(2, '0')}-${String(t.getDate()).padStart(2, '0')}`; };
const summaryDb = (over) => ({ settings: { usdTwd: 32 }, accounts: [], holdings: [], transactions: [], subscriptions: [], cards: [], insurance: [], ...over });

test('時間軸｜總覽 summary 帶出的是這份資料算出來的時間軸，不是空殼', () => {
  const in3 = isoFromToday(3);
  const s = buildSummary(summaryDb({
    subscriptions: [{ id: 'sum-sub', name: '本題訂閱', amount: 1234, cycle: 'monthly', status: 'active', nextCharge: isoFromToday(10), since: '2026-01' }],
    cards: [{ id: 'sum-card', name: '本題卡', type: 'credit', dueDay: Number(in3.slice(8)) }],
    insurance: [{ id: 'sum-ins', policyName: '本題保單', premium: 56789, premiumCycle: 'yearly', nextPayment: isoFromToday(5) }],
  }));
  const u = s.upcomingPayments;
  assert.deepEqual(u.items.map(i => [i.id, i.date, i.amount]),
    [['sum-card', in3, null], ['sum-ins', isoFromToday(5), 56789], ['sum-sub', isoFromToday(10), 1234]]);
  assert.equal(u.total, 58023);
  assert.equal(u.unknownAmountCount, 1);
});

test('時間軸｜過了日期的不畫：保費、推不動的訂閱，提醒牆一直提醒；卡費換成下一期，兩邊都不再提這一期。說明窗照這個講', () => {
  for (const days of [1, 61, 400]) {
    const stuck = { id: 'stuck', name: '推不動的訂閱', amount: 270, cycle: 'monthly', status: 'active', nextCharge: isoFromToday(-days).replaceAll('-', '/') };
    assert.equal(rolledNextCharge(stuck, isoFromToday(0)), null, '要真的推不動，不然提醒停了也看不出來');
    const s = buildSummary(summaryDb({ subscriptions: [stuck],
      insurance: [{ id: 'late', policyName: '逾期保單', premium: 5000, premiumCycle: 'yearly', nextPayment: isoFromToday(-days) }] }));
    assert.deepEqual(s.reminders.map(r => r.key).filter(key => /late|stuck/.test(key)).sort(), ['ins-pay-late', 'sub-charge-stuck'], `過了 ${days} 天`);
    assert.equal(s.upcomingPayments.items.length, 0, '過期的不畫在時間軸');
  }
  const yesterday = isoFromToday(-1), s = buildSummary(summaryDb({ cards: [{ id: 'c1', name: '測試卡', type: 'credit', dueDay: Number(yesterday.slice(8)) }] }));
  assert.deepEqual(s.reminders.filter(r => r.key === 'card-due-c1'), []);
  assert.ok(s.upcomingPayments.items.every(it => it.days > 7), '畫的是下一期');
  assert.match(NOTES, /卡費繳了沒 這裡不知道。繳款日以前都會列著，也算進已知金額；過了那天，就換成下一期。 保費過期 「小森森提醒」會一直提醒，直到你更新下次繳費日。 訂閱過期 自動換成下一次。/);
});

test('時間軸｜訂閱、保單沒填金額算 0 元，「查看帳單」與「金額待確認」只留給卡費', () => {
  const r = run({
    subscriptions: [{ id: 's-blank', name: '沒填金額的訂閱', cycle: 'monthly', nextCharge: '2026-12-18' }],
    cards: [{ id: 'c1', name: '台新', type: 'credit', dueDay: 23 }],
    insurance: [{ id: 'p-blank', policyName: '沒填保費的保單', nextPayment: '2026-12-20' }],
  });
  const byId = Object.fromEntries(r.items.map(it => [it.id, it]));
  assert.deepEqual(Object.keys(byId).sort(), ['c1', 'p-blank', 's-blank'], '三筆都要先收進來，後面的斷言才有意義');
  assert.equal(byId['s-blank'].amount, 0);
  assert.equal(byId['p-blank'].amount, 0);
  assert.equal(byId.c1.amount, null);
  assert.equal(r.unknownAmountCount, 1);
  const html = upcomingPaymentsHtml(r, { esc, money });
  assert.equal(html.match(/查看帳單/g).length, 1, '只有卡費那一列寫「查看帳單」');
  assert.match(html, /<span>另有 1 筆卡費待確認<\/span>/);
});

test('時間軸｜名稱存成物件（不是文字）時不拋錯，那一列當未命名', () => {
  // 用 JSON.parse 造：物件字面量寫不出「自有的 toString 鍵」（鐵則 3.5 的考題寫法）
  const odd = () => JSON.parse('{"toString":null}');
  const r = run({
    subscriptions: [{ id: odd(), name: odd(), amount: 100, cycle: 'monthly', nextCharge: '2026-12-20' }],
    cards: [{ id: 'c1', name: odd(), type: 'credit', dueDay: 23 }],
    insurance: [{ id: 'p1', policyName: odd(), premium: 500, nextPayment: '2026-12-21' }],
  });
  assert.equal(r.items.length, 3, '三筆都要收進來，才證明三種名稱都走過轉換');
  assert.deepEqual(r.items.map(it => it.name), ['', '', '']);
  assert.equal(r.total, 600);
  const html = upcomingPaymentsHtml(r, { esc, money });
  assert.equal(html.match(/<b>（未命名）<\/b>/g).length, 3);
});

// 卡費金額：卡片的下一個繳款日＝某份已匯入帳單印的截止日（stmtDueDate），才掛那份帳單的應繳金額（stmtDue）。
// 帳單交易的形狀照 lib/services/statement-import.js importRowsToDb 寫進去的欄位（stmtRef 第一段＝卡片 id）。
const billTx = (cardId, over = {}) => ({ id: `t-${cardId}-${Math.random()}`, date: '2026-11-20', type: 'expense', amount: 100,
  account: '帳上寫的卡名', ledger: 'card', source: 'stmt', stmtRef: `${cardId}|2026-11-20|100|某店`,
  importBatch: 'b1', stmtMonth: '2026-11', stmtDue: 23456, stmtDueDate: '2026-12-20', ...over });

test('卡費金額｜帳單印的截止日＝卡片的下一個繳款日：掛上帳單的應繳金額，合計加進去、不算「查看帳單」', () => {
  const r = run({
    cards: [{ id: 'c1', name: '台新卡', type: 'credit', dueDay: 20 }],
    subscriptions: [{ id: 's1', name: 'Spotify', amount: 149, cycle: 'monthly', nextCharge: '2026-12-15' }],
    transactions: [billTx('c1'), billTx('c1', { amount: 200, stmtRef: 'c1|2026-11-21|200|另一店' })],
  });
  const card = r.items.find(i => i.kind === 'card');
  assert.equal(card.date, '2026-12-20', '對照：卡片的下一個繳款日就是帳單印的那天');
  assert.equal(card.amount, 23456, '應繳金額照帳單印的（不是這批消費加總 300）');
  assert.equal(r.total, 23456 + 149);
  assert.equal(r.unknownAmountCount, 0);
});

test('卡費金額｜日期差一天就不掛：不拿帳單期別或相近的日期去推', () => {
  const r = run({ cards: [{ id: 'c1', name: '台新卡', type: 'credit', dueDay: 20 }],
    transactions: [billTx('c1', { stmtDueDate: '2026-12-21' }), billTx('c1', { stmtDueDate: '2026-12-19', stmtRef: 'c1|2026-11-22|100|某店' })] });
  assert.equal(r.items[0].date, '2026-12-20');
  assert.equal(r.items[0].amount, null);
  assert.equal(r.unknownAmountCount, 1);
});

test('卡費金額｜表頭只印別期的結帳日、截止日又沒寫本期：不把這份帳單的錢掛到下一次繳款日', () => {
  // 這份帳單 10/04 結帳、10/20 繳款；表頭卻只印得出下一期（或上一期）的日期。人在 11/14 看，卡片下一次繳款是 11/20
  const timeline = (/** @type {string} */ head) => {
    const month = extractStatementMonth(head), due = extractDueDate(head, month);
    return computeUpcomingPayments({ subscriptions: [], insurance: [], cards: [{ id: 'c1', name: '台新卡', type: 'credit', dueDay: 20 }],
      transactions: [billTx('c1', { date: '2026-10-02', stmtRef: 'c1|2026-10-02|100|某店', stmtMonth: month || '', stmtDueDate: due || '' })] }, new Date(2026, 10, 14, 12)).items[0];
  };
  for (const closing of ['下期帳單結帳日：115/11/04', '下期：帳單結帳日：115年11月04日', '（上期）帳單結帳日：115/09/04', '帳單結帳日：115/\n11/04 活動']) {
    const card = timeline(`${closing}\n繳款截止日：115/11/20`);
    assert.equal(card.date, '2026-11-20', '對照：卡片的下一個繳款日就是帳單印的那天，收下的話金額就掛上去了');
    assert.equal(card.amount, null, closing);
  }
  assert.equal(timeline('下期結帳日：115/12/04\n帳單結帳日：115/11/04\n繳款截止日：115/11/20').amount, 23456, '對照：這一期的結帳日讀得到，金額照掛');
});

test('卡費金額｜哪張卡看 stmtRef 第一段的卡片 id：別張卡的帳單不會掛過來；改過卡名（帳上的卡名對不上）照樣認得', () => {
  const r = run({
    cards: [{ id: 'c1', name: '改名後的台新卡', type: 'credit', dueDay: 20 }, { id: 'c2', name: '遠銀卡', type: 'credit', dueDay: 20 }],
    transactions: [billTx('c2', { stmtDue: 777, account: '改名後的台新卡' })],
  });
  assert.equal(r.items.find(i => i.id === 'c1').amount, null, 'c1 沒有自己的帳單＝不掛（帳上卡名剛好寫 c1 的名字也一樣）');
  assert.equal(r.items.find(i => i.id === 'c2').amount, 777, 'c2 的帳單掛在 c2（帳上卡名寫的是別的名字也一樣）');
});

test('卡費金額｜同一張卡、同一個截止日讀到兩個不同的應繳金額＝不知道哪個對，不掛（負數也算進「不同」）；兩份一樣照掛', () => {
  const two = (a, b) => run({ cards: [{ id: 'c1', name: '台新卡', type: 'credit', dueDay: 20 }],
    transactions: [billTx('c1', { stmtDue: a, importBatch: 'b1' }), billTx('c1', { stmtDue: b, importBatch: 'b2', stmtRef: 'c1|2026-11-23|100|某店' })] }).items[0].amount;
  assert.equal(two(23456, 99999), null);
  assert.equal(two(23456, 23456), 23456);
  assert.equal(two(23456, -500), null, '舊的正數＋更正版的負數＝衝突，不可只剩舊的正數');
  assert.equal(two(-500, 23456), null, '順序反過來也一樣');
  assert.equal(two(0, -500), null, '零＋負數＝衝突');
  assert.equal(two(-500, -500), null, '只有負數（兩份一樣）也不掛');
});

test('卡費金額｜stmtDueAlt（另一份帳單的明細被系統丟掉時記下的另一個金額）算進「不同金額」；只收數字型別，壞值不拋錯也不採用', () => {
  const card = { id: 'c1', name: '台新卡', type: 'credit', dueDay: 20 };
  const withAlt = (/** @type {any} */ alt) => run({ cards: [card], transactions: [billTx('c1', { stmtDueAlt: alt })] });
  const r = withAlt(33456);
  assert.equal(r.items[0].amount, null, '另一次匯入的金額不同＝衝突，查看帳單');
  assert.equal(r.unknownAmountCount, 1);
  assert.equal(r.total, 0, '合計不含它');
  assert.equal(withAlt(-500).items[0].amount, null, '另一個金額是負數也算衝突');
  assert.equal(withAlt(23456).items[0].amount, 23456, '跟 stmtDue 一樣＝不衝突');
  for (const bad of [JSON.parse('{"toString":null}'), '33456', NaN, Infinity, null, true, [33456]]) {
    assert.equal(withAlt(bad).items[0].amount, 23456, `不是有限的數字型別＝當沒有：${String(typeof bad)}`);
  }
  // 只有 stmtDueAlt、沒有有效 stmtDue 的明細不進集合：不然「另一個金額」會被當成唯一金額
  const onlyAlt = run({ cards: [card], transactions: [billTx('c1', { stmtDue: undefined, stmtDueAlt: 33456 })] });
  assert.equal(onlyAlt.items[0].amount, null, '單獨一筆只有 stmtDueAlt＝不提供金額');
  const mixed = run({ cards: [card], transactions: [billTx('c1', { stmtDue: undefined, stmtDueAlt: 33456 }), billTx('c1', { stmtRef: 'c1|2026-11-23|100|某店' })] });
  assert.equal(mixed.items[0].amount, 23456, '沒有有效 stmtDue 的那筆，它的 stmtDueAlt 不拿來比');
});

test('卡費金額｜不提供金額的帳單交易不算數：讀不到應繳金額、溢繳（負數）、不是卡片帳本、不是帳單匯入、截止日不是真的日子', () => {
  const amountWith = (over) => run({ cards: [{ id: 'c1', name: '台新卡', type: 'credit', dueDay: 20 }], transactions: [billTx('c1', over)] }).items[0].amount;
  assert.equal(amountWith({}), 23456, '對照：同一筆沒改任何欄位時會掛上');
  assert.equal(amountWith({ stmtDue: undefined }), null, '讀不到應繳金額');
  assert.equal(amountWith({ stmtDue: null }), null, '應繳金額是 null');
  assert.equal(amountWith({ stmtDue: -500 }), null, '溢繳（負數）');
  assert.equal(amountWith({ ledger: 'cashflow' }), null, '不是卡片帳本');
  assert.equal(amountWith({ source: 'manual' }), null, '不是帳單匯入');
  assert.equal(amountWith({ stmtDueDate: '2026-12-32' }), null, '截止日不是真的日子');
  assert.equal(amountWith({ stmtRef: '|2026-11-20|100|某店' }), null, 'stmtRef 沒有卡片 id');
  assert.equal(amountWith({ stmtDue: 0 }), 0, '應繳 0 元是帳單印的數字，照掛');
  assert.equal(amountWith({ stmtDue: '23456' }), null, '應繳金額存成文字＝不是匯入寫的形狀，不換算');
  // 物件值一轉字串或數字就拋錯（{"toString":null}）：整個總覽會跟著 500，這裡要當成沒有帳單
  assert.equal(amountWith({ stmtDue: JSON.parse('{"toString":null}') }), null, '應繳金額是物件');
  assert.equal(amountWith({ stmtDueDate: JSON.parse('{"toString":null}') }), null, '截止日是物件');
});

test('卡費｜帳單讀到應繳 0 元：付款時程照讀到的寫「帳單應繳 0 元」，繳款日照樣提醒，那個 0 可能是從說明的小字讀來的；有要繳的、讀不到金額的也一樣', () => {
  const day = isoFromToday(3);
  for (const [why, stmtDue, said] of /** @type {[string, any, RegExp][]} */ ([
    ['應繳 0 元', 0, /class="ov-amt none">帳單應繳 0 元</], ['有要繳的', 777, /class="ov-amt">777 元</], ['讀不到金額', undefined, /查看帳單/],
  ])) {
    const s = buildSummary(summaryDb({ cards: [{ id: 'c1', name: '測試卡', type: 'credit', dueDay: Number(day.slice(8)) }], transactions: [billTx('c1', { stmtDue, stmtDueDate: day })] }));
    assert.ok(s.reminders.some(r => r.key === 'card-due-c1'), why);
    const html = upcomingPaymentsHtml(s.upcomingPayments, { esc, money });
    assert.match(html, said, why);
    assert.equal(/帳單應繳/.test(html), stmtDue === 0, why);
  }
  const free = upcomingPaymentsHtml({ horizonDays: 30, total: 0, unknownAmountCount: 0, items: [{ kind: 'subscription', id: 's', name: '免費的', date: day, days: 3, amount: 0 }] }, { esc, money });
  assert.doesNotMatch(free, /帳單應繳/, '只有卡費這樣寫：訂閱沒填金額也是 0');
});

test('卡費金額｜說明窗講清楚：要上傳帳單、截止日跟繳款日同一天才有金額，其他的不在合計裡', () => {
  assert.match(NOTES, /卡費沒金額 需有當期帳單，且帳單截止日與卡片繳款日相同，才會計入已知金額/);
});

test('呈現層｜名稱一律跳脫、沒有金額的卡費給到信用卡費頁的連結、標題下面數出幾筆待確認', () => {
  const html = upcomingPaymentsHtml({
    horizonDays: 30, total: 390, unknownAmountCount: 1,
    items: [
      { kind: 'card', id: 'c', name: '<img src=x onerror=alert(1)>', date: '2026-12-15', days: 1, amount: null },
      { kind: 'subscription', id: 's', name: 'Netflix', date: '2026-12-15', days: 1, amount: 390 },
    ],
  }, { esc, money });
  assert.ok(!html.includes('<img'), '使用者文字不可原樣進 HTML');
  assert.match(html, /<a href="#transactions">.*查看帳單<\/a>/);
  assert.match(html, /共 2 筆/);
  assert.match(html, /另有 1 筆卡費待確認/);
  assert.ok(html.includes('390 元'));
  assert.equal(html.match(/<li class="next( same)?">/g).length, 2, '最近那一天的兩筆都標出來');
  assert.ok(html.includes('data-ov="pay"'), '要有就地白話解釋入口（鐵則 12）');
  const classTokens = [...html.matchAll(/class="([^"]*)"/g)].flatMap(m => m[1].split(/\s+/));
  assert.ok(!classTokens.includes('card'), '列的 class 不可撞到全站的 .card（卡片外框樣式會套上去）');
});

test('呈現層｜每一列是按鈕、帶種類與編號；認不得的種類照列、不做成按鈕，也不進 class', () => {
  const item = { date: '2026-12-15', days: 1, amount: 1, name: 'X' };
  const html = upcomingPaymentsHtml({ horizonDays: 30, total: 4, unknownAmountCount: 0, items: [
    { ...item, kind: 'card', id: 'c"1' }, { ...item, kind: 'subscription', id: 's1' }, { ...item, kind: 'insurance', id: 'p1' }, { ...item, kind: 'a b', id: 'z' },
  ] }, { esc, money });
  assert.deepEqual([...html.matchAll(/<button type="button" class="ov-pay" data-upc-kind="([^"]*)" data-upc-id="([^"]*)"/g)].map(m => [m[1], m[2]]),
    [['card', 'c&quot;1'], ['subscription', 's1'], ['insurance', 'p1']]);
  assert.match(html, /<li class="next same"><div class="ov-pay">.*<em>其他<\/em>/);
});

test('呈現層｜合計與每一列的金額各自經 money', () => {
  const html = upcomingPaymentsHtml({
    horizonDays: 30, total: 58023.5, unknownAmountCount: 0,
    items: [
      { kind: 'subscription', id: 's', name: 'A', date: '2026-12-15', days: 1, amount: 1234.5 },
      { kind: 'insurance', id: 'p', name: 'B', date: '2026-12-16', days: 2, amount: 56789 },
    ],
  }, { esc, money });
  assert.match(html, /已知金額 <b>58,024<small>元<\/small><\/b><\/p>/, '每一筆都有金額就不提待確認');
  assert.equal(html.match(/<li class="next">/g).length, 1, '只標最近那一天');
  assert.deepEqual([...html.matchAll(/<span class="ov-amt">([^<]*)<\/span>/g)].map(m => m[1]), ['1,235 元', '56,789 元']);
});

test('樣式｜付款時程在手機寬度不顯示、桌機才看得到（手機版面先不動，C32）', () => {
  const css = ['styles.css', 'overview.css'].map(f => readFileSync(new URL(`../public/${f}`, import.meta.url), 'utf8')).join('\n').replace(/\/\*[\s\S]*?\*\//g, '');
  assert.match(css, /^@media \(max-width: 820px\) \{ \.upcoming-panel \{ display: none; \} \}$/m);
  // 那張卡同時掛 ov-card、ov-payments、upcoming-panel；後讀的樣式另設 display 會蓋掉上面那一條
  for (const name of ['upcoming-panel', 'ov-payments', 'ov-card']) {
    const own = [...css.matchAll(new RegExp(`(?:^|[,}])\\s*\\.${name}(?:, [^{]*)? \\{([^}]*)\\}`, 'gm'))].map(m => /display: *([^;]*)/.exec(m[1])?.[1]).filter(Boolean);
    assert.deepEqual(own, [], name);
  }
});

test('呈現層｜沒有項目時說沒有登記、不印合計', () => {
  const html = upcomingPaymentsHtml({ horizonDays: 30, items: [], total: 0, unknownAmountCount: 0 }, { esc, money });
  assert.ok(html.includes('未來 30 天沒有登記的卡費、續費或保費'));
  assert.ok(html.includes('data-ov="pay"'), '沒有項目時更需要知道為什麼沒有');
  assert.ok(!html.includes('已知金額'));
  assert.ok(upcomingPaymentsHtml(undefined, { esc, money }).includes('ov-empty'), '舊版 summary 沒帶欄位時不可炸');
});

test('呈現層｜標題說最近要付的是什麼：卡費只講繳款日，不說他要繳；英文名字前後留空格；同一天有幾筆要講', () => {
  const it = (kind, name, days = 2, date = '2026-12-21') => ({ kind, name, days, date });
  assert.equal(upcomingHeadline([it('card', '台新'), it('card', '富邦', 7, '2026-12-26')]), '2 天後是台新的繳款日');
  assert.equal(upcomingHeadline([it('card', '富邦卡', 0)]), '今天是富邦卡的繳款日');
  assert.equal(upcomingHeadline([it('card', 'CUBE', 3), it('card', '台新', 3)]), '3 天後是 CUBE 等 2 筆的繳款日');
  assert.equal(upcomingHeadline([it('subscription', 'iCloud 2TB', 1)]), '明天要繳 iCloud 2TB 訂閱費');
  assert.equal(upcomingHeadline([it('insurance', '意外險'), it('subscription', '合成影音')]), '2 天後要繳意外險保費等 2 筆');
  assert.equal(upcomingHeadline([it('toString', '某項')]), '2 天後要繳某項', '認不得的種類不寫費用名');
});

test('呈現層｜日期與天數標籤', () => {
  assert.equal(upcomingDateLabel('2026-12-18'), '12/18（五）');
  assert.equal(upcomingDateLabel('2027-01-01'), '01/01（五）');
  assert.equal(upcomingDateLabel('2026-02-30'), '2026-02-30', '不存在的日子不寫成像真的一樣');
  assert.equal(upcomingDateLabel('2025-02-30', '2026-12-19'), '2025-02-30');
  assert.deepEqual(['2026-12-18', '2025-12-18'].map(iso => upcomingDateLabel(iso, '2026-12-19')), ['12/18（五）', '2025/12/18（四）'], '講過去的日子：不同年的要寫年份');
  assert.equal(upcomingDaysLabel(0), '今天');
  assert.equal(upcomingDaysLabel(1), '明天');
  assert.equal(upcomingDaysLabel(9), '9 天後');
});

// ── 每一項只列下一次（Fable 裁示：https://github.com/teacherjung/personal-finance-webapp/pull/776#issuecomment-7744984190）──
// 不能用檔案上方的 NOW（12/14）：12 月有 31 天，下一次落在第 31 天、本來就在窗口外，「只列一次」與「每一次都列」結果一樣，題目會是空的。
const at = (y, m, d) => new Date(y, m - 1, d, 15, 30);
const calc = (db, now) => computeUpcomingPayments({ subscriptions: [], cards: [], insurance: [], ...db }, now);
// 獨立的日期算術（不呼叫受測函式）：兩個 YYYY-MM-DD 差幾天
const gap = (a, b) => { const p = (s) => { const [y, m, d] = s.split('-').map(Number); return Date.UTC(y, m - 1, d); }; return Math.round((p(b) - p(a)) / 86400000); };

test('時間軸｜同一張卡在 30 天內有兩個繳款日時只列最近的那一次、筆數算一筆；那一次過了，下一次隔天就列出來', () => {
  // [今天, 繳款日, 第一次, 第二次, 第一次過後的隔天, 隔天看第二次還有幾天]
  const cases = [
    ['2027-02-01', 1, '2027-02-01', '2027-03-01', '2027-02-02', 27],    // 平年 2 月：今天就是繳款日
    ['2026-04-15', 15, '2026-04-15', '2026-05-15', '2026-04-16', 29],   // 30 天的月份：第二次剛好落在第 30 天（窗口邊界）
    ['2027-01-31', 31, '2027-01-31', '2027-02-28', '2027-02-01', 27],   // 31 號在小月收月底
    ['2027-02-01', 3, '2027-02-03', '2027-03-03', '2027-02-04', 27],    // 今天不是繳款日也會碰到
  ];
  for (const [today, dueDay, first, second, dayAfter, daysThen] of cases) {
    const db = { cards: [{ id: 'c', name: 'c', type: 'credit', dueDay }] };
    const [y, m, d] = today.split('-').map(Number);
    const r = calc(db, at(y, m, d));
    // 對照：這組資料的第二個繳款日真的在窗口裡（否則下面「只列一次」是空話）
    assert.ok(gap(today, first) >= 0 && gap(today, second) <= r.horizonDays, `${today}／${dueDay} 號：第二次 ${second} 要在窗口內`);
    assert.deepEqual(r.items.map(i => [i.kind, i.date, i.days]), [['card', first, gap(today, first)]], `${today}／${dueDay} 號`);
    assert.equal(r.unknownAmountCount, 1, `${today}／${dueDay} 號：卡費筆數`);
    const [y2, m2, d2] = dayAfter.split('-').map(Number);
    const next = calc(db, at(y2, m2, d2));
    assert.deepEqual(next.items.map(i => [i.kind, i.date, i.days]), [['card', second, daysThen]], `${dayAfter}／${dueDay} 號：下一次要接著出現`);
  }
});

test('時間軸｜只列一次是「每張卡各一次」：兩張不同的卡同一天繳款，兩筆都列', () => {
  // 5 月有 31 天：下個月同一天在第 31 天、窗口外，這題只對「去重做錯對象」轉紅，不受「每一次都列」影響。名稱用英數（中文排序看 ICU）。
  const r = calc({ cards: [{ id: 'c1', name: 'A', type: 'credit', dueDay: 15 }, { id: 'c2', name: 'B', type: 'credit', dueDay: 15 }] }, at(2026, 5, 15));
  assert.deepEqual(r.items.map(i => [i.id, i.date]), [['c1', '2026-05-15'], ['c2', '2026-05-15']]);
  assert.equal(r.unknownAmountCount, 2);
});

test('時間軸｜月繳的訂閱、保單今天要付時只列今天這一次，合計只加一次；訂閱推進到下一期後隔天就列出來', () => {
  const sub = { id: 's', name: 's', amount: 390, cycle: 'monthly', nextCharge: '2026-04-15' };
  const ins = { id: 'p', policyName: 'p', premium: 3000, premiumCycle: 'monthly', nextPayment: '2026-04-15' };
  const rolled = rolledNextCharge(sub, '2026-04-16');   // App 隔天自己會推到的日期，不手打
  assert.equal(rolled, '2026-05-15');
  const r = calc({ subscriptions: [sub], insurance: [ins] }, at(2026, 4, 15));
  assert.ok(gap('2026-04-15', rolled) <= r.horizonDays, '對照：下個月那一次真的在窗口裡');
  assert.deepEqual(r.items.map(i => [i.kind, i.date, i.days, i.amount]), [['insurance', '2026-04-15', 0, 3000], ['subscription', '2026-04-15', 0, 390]]);
  assert.equal(r.total, 3390);
  const next = calc({ subscriptions: [{ ...sub, nextCharge: rolled }], insurance: [ins] }, at(2026, 4, 16));
  assert.deepEqual(next.items.map(i => [i.kind, i.date, i.days, i.amount]), [['subscription', '2026-05-15', 29, 390]], '訂閱的下一次接著出現；保單沒更新日期，過期的不畫');
  assert.equal(next.total, 390);
});

test('時間軸｜說明窗講每一項只列最近的一次', () => {
  assert.match(NOTES, /每張卡、每筆訂閱和每張保單，只列最近一次付款/);
});

test('卡費金額｜billDueOf 只認真日子的截止日：空字串（schema 的「未設」）、不存在的日子、亂字都不算（Antigravity #781 掃描第 4 條）', () => {
  const row = (/** @type {any} */ stmtDueDate) => ({ date: '2026-11-22', type: 'expense', amount: 100, account: 'card1', ledger: 'card', source: 'stmt',
    stmtRef: 'card1|2026-11-22|100|店', stmtDue: 23456, stmtDueDate });
  for (const d of ['', '2026-02-30', 'abc']) assert.equal(billDueOf(row(d)), null, JSON.stringify(d));
  assert.deepEqual(billDueOf(row('2026-12-20')), { cardId: 'card1', dueDate: '2026-12-20', amounts: [23456] }, '對照：真日子照收');
});

test('呈現層｜同一天的付款只畫一個點：第二筆起不寫天數與日期、帶 same；換一天又從頭寫', () => {
  const at = (/** @type {string} */ date, /** @type {number} */ days, /** @type {string} */ name) => ({ kind: 'subscription', id: name, name, date, days, amount: 1 });
  const html = upcomingPaymentsHtml({ horizonDays: 30, total: 4, unknownAmountCount: 0, items: [at('2026-12-27', 6, 'A'), at('2026-12-30', 9, 'B'), at('2026-12-30', 9, 'C'), at('2027-01-09', 19, 'D')] }, { esc, money });
  const rows = [...html.matchAll(/<li( class="([^"]*)")?>.*?<span class="ov-days">([^<]*)<\/span><span class="ov-date">(.*?)<\/span>.*?<b>([^<]*)<\/b>/g)].map(m => [m[5], m[2] ?? '', m[3], m[4].replace(/<[^>]+>/g, '')]);
  assert.deepEqual(rows, [['A', 'next', '6 天後', '12/27（日）'], ['B', '', '9 天後', '12/30（三）'], ['C', 'same', '', ''], ['D', '', '19 天後', '01/09（六）']]);
  const css = readFileSync(new URL('../public/overview.css', import.meta.url), 'utf8');
  assert.match(css, /li\.same > \.ov-pay::after \{ display: none; \}/, 'same 那一列不畫點');
});

test('呈現層｜底下一列：固定訂閱幾項可以點開；每月與年化兩個金額都先畫好，由 aria-pressed 決定看哪一個；0 項、合計是負的都照放，沒給訂閱資料才不放', () => {
  const data = { horizonDays: 30, total: 0, unknownAmountCount: 0, items: [{ kind: 'subscription', id: 's', name: 'A', date: '2026-12-27', days: 6, amount: 1 }] };
  const html = upcomingPaymentsHtml(data, { esc, money }, { count: 11, monthly: 2761, yearly: 33132 });
  assert.match(html, /<div class="ov-foot"><button type="button" class="ov-term" data-ov="subs">固定訂閱 <b>11<\/b> 項<\/button>/);
  assert.match(html, /<button type="button" class="ov-cycle" aria-pressed="false"[^>]*><span class="m">每月 <b>2,761<small>元<\/small><\/b><\/span>/);
  assert.match(html, /<span class="y">年化 <b>33,132<small>元<\/small><\/b><\/span>/);
  assert.match(upcomingPaymentsHtml({ horizonDays: 30, items: [] }, { esc, money }, { count: 2, monthly: 1, yearly: 12 }), /ov-empty.*ov-foot/s, '還沒有要付的也照樣放');
  assert.match(upcomingPaymentsHtml(data, { esc, money }, { count: 0, monthly: 0, yearly: 0 }), /固定訂閱 <b>0<\/b> 項.*每月 <b>0/, '沒有訂閱也照放，跟原本那排一樣');
  assert.match(upcomingPaymentsHtml(data, { esc, money }, { count: 0, monthly: -150, yearly: -1800 }), /每月 <b>-150/, '合計是負的也照放');
  assert.doesNotMatch(upcomingPaymentsHtml(data, { esc, money }), /ov-foot/, '沒給訂閱資料才不放');
  const css = readFileSync(new URL('../public/overview.css', import.meta.url), 'utf8');
  assert.match(css, /\.ov-cycle\[aria-pressed="true"\] \.m, \.ov-cycle\[aria-pressed="false"\] \.y \{ display: none; \}/);
});
