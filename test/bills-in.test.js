// 一個月的帳單到齊了沒（lib/bills-in.js）。畫面上怎麼寫在 test/monthly-review-card.test.js，打開時停在哪個月在 test/monthly-review.test.js。
// 守不到：真帳單。整期沒刷的帳單匯進來一筆都不留，跟沒匯長得一樣；那一期銀行也沒有扣款紀錄的話，看不出來。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { missingBills, strayCardPayments } from '../lib/bills-in.js';

const TAISHIN = { id: 'c1', name: '台新', issuer: '台新銀行', type: 'credit', statementDay: 5 };
const FUBON = { id: 'c2', name: '富邦', issuer: '台北富邦銀行', type: 'credit', statementDay: 8 };
const FAR = { id: 'c3', name: '遠銀', issuer: '遠東商銀', type: 'credit', statementDay: 12 };
const MONTHS = ['2026-06', '2026-07', '2026-08', '2026-09', '2026-10', '2026-11'];
const next = (month, n = 1) => new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5)) - 1 + n, 1)).toISOString().slice(0, 7);
const range = (from, to) => { const out = []; for (let m = from; m <= to; m = next(m)) out.push(m); return out; };

/** 每個月 3、10、20 號各刷一筆 7,000 元；periods 是匯了哪幾期（結帳那個月）。 */
const bills = (card, periods, more = {}) => periods.flatMap(period => [next(period, -1), period].flatMap(month => ['03', '10', '20'].map(day => `${month}-${day}`))
  .filter(date => date > `${next(period, -1)}-${String(card.statementDay).padStart(2, '0')}` && date <= `${period}-${String(card.statementDay).padStart(2, '0')}`)
  .map(date => ({ id: `${card.id}-${date}`, date, type: 'expense', category: '生活', amount: 7000, ledger: 'card', source: 'stmt', account: card.name, stmtRef: `${card.id}|${date}|7000|合成店家`, stmtMonth: period, stmtDue: 21000, ...more })));
/** 每個月的房租與薪水。 */
const rent = (months) => months.flatMap(month => [['07', 'expense', '居住', 27000], ['05', 'income', '工作', 77000]].map(([day, type, category, amount]) => ({ id: `${month}-${day}`, date: `${month}-${day}`, type, category, amount, ledger: 'cashflow', source: 'bank' })));
/** 銀行扣的一筆卡費。 */
const paid = (date, amount, note, more = {}) => ({ id: `${date}${note}`, date, type: 'expense', category: '', amount, ledger: 'cashflow', source: 'bank', bankRef: `bank2|合成銀行|9001****3301|${date}|out|${amount}|7000|轉帳|${note}`, bankSummary: '轉帳', bankNote: note, ...more });
/** 每個月一句：台新→11-05＝刷卡明細只算到那天；台新缺09＝缺那一期；銀行＝沒有銀行收支。 */
const lacking = (transactions, cards = [TAISHIN, FUBON, FAR]) => [...missingBills({ cards, transactions }, MONTHS)]
  .map(([month, { cards: late, bank }]) => `${month.slice(5)}：${[...late.map(c => c.lost ? `${c.name}缺${c.lost.slice(5)}` : `${c.name}→${c.until.slice(5)}`), ...(bank ? ['銀行'] : [])].join('、')}`);

const all = range('2026-05', '2026-12'), upTo = (last) => range('2026-05', last);

test('帳單在月中截止：下半個月要等下一期；下一期進來就到齊；結帳日在月底的，那一期進來就到齊', () => {
  const three = (last) => [TAISHIN, FUBON, FAR].flatMap(card => bills(card, upTo(last)));
  assert.deepEqual(lacking([...three('2026-11'), ...rent(MONTHS)]), ['11：台新→11-05、富邦→11-08、遠銀→11-12']);
  assert.deepEqual(lacking([...three('2026-12'), ...rent(MONTHS)]), []);
  assert.deepEqual(lacking([...bills(TAISHIN, all), ...bills(FUBON, all), ...bills(FAR, upTo('2026-11')), ...rent(MONTHS)]), ['11：遠銀→11-12'], '只差一張');
  assert.deepEqual(lacking([...bills(TAISHIN, upTo('2026-10')), ...rent(MONTHS)]), ['10：台新→10-05', '11：台新→10-05'], '兩期都還沒匯');
  for (const statementDay of [30, 31]) assert.deepEqual(lacking(bills({ ...TAISHIN, statementDay }, upTo('2026-11')), [{ ...TAISHIN, statementDay }]), [], `${statementDay} 號結帳，11 月只有 30 天`);
});

test('沒登記結帳日：算到看得到的最後一筆；帳單讀不出是哪一期時，用刷卡那天的月份', () => {
  const plain = { ...TAISHIN, statementDay: undefined }, last = bills(TAISHIN, upTo('2026-11'));
  assert.deepEqual(lacking(last, [plain]), ['11：台新→11-03']);
  assert.deepEqual(lacking(last.filter(t => t.date < '2026-11'), [plain]), ['11：台新→10-31'], '這一期在 11 月結帳，10 月一定蓋滿了');
  assert.deepEqual(lacking(last.map(t => ({ ...t, stmtMonth: undefined }))), ['11：台新→11-05']);
  assert.deepEqual(lacking(last.map(t => ({ ...t, stmtMonth: '2026-03' }))), ['11：台新→11-05'], '期別比刷卡那天還早＝改錯了，不照它');
});

test('只追每期都在刷的卡：中間空過一期的、別張都往後匯了兩期還停在原地的、從卡片追蹤刪掉的，都不追', () => {
  const others = [...bills(TAISHIN, all), ...rent(MONTHS)];
  assert.deepEqual(lacking([...others, ...bills(FAR, ['2026-08', '2026-11'])]), [], '偶爾才刷');
  for (const periods of [['2026-07', '2026-08', '2026-10', '2026-11'], ['2026-07', '2026-09', '2026-10', '2026-11']]) assert.deepEqual(lacking([...others, ...bills(FAR, periods)]), [], '最近四期空過一期');
  assert.deepEqual(lacking([...others, ...bills(FAR, ['2026-06', '2026-08', '2026-09', '2026-10', '2026-11'])]), ['11：遠銀→11-12'], '空的那一期比最近四期還早');
  assert.deepEqual(lacking([...others, ...bills(FAR, ['2026-10', '2026-11'])]), ['11：遠銀→11-12'], '新的卡從第一期算起');
  assert.deepEqual(lacking([...bills(FAR, upTo('2026-10')), ...others]), [], '停用了');
  assert.deepEqual(lacking([...others, ...bills(FAR, upTo('2026-11'))], [TAISHIN]), [], '刪掉了');
});

test('金融卡的明細跟著銀行那份進來，手動記的刷卡沒有帳單：都不拿來當信用卡帳單', () => {
  assert.deepEqual(lacking([...bills(TAISHIN, upTo('2026-11'), { bankBatch: 'b' }), ...rent(MONTHS)]), []);
  assert.deepEqual(lacking([...bills(TAISHIN, upTo('2026-11'), { source: 'manual' }), ...rent(MONTHS)]), []);
});

test('平常都有銀行收支、偏偏這個月一筆都沒有，才說銀行還沒匯；只有內轉或一次性的也算沒有；本來就不匯銀行的不講', () => {
  const cards = bills(TAISHIN, all), but = (month, ...rows) => [...cards, ...rent(MONTHS.filter(each => each !== month)), ...rows];
  assert.deepEqual(lacking(but('2026-11')), ['11：銀行']);
  assert.deepEqual(lacking(but('2026-09')), ['09：銀行']);
  const [one] = rent(['2026-11']);
  assert.deepEqual(lacking(but('2026-11', one)), []);
  assert.deepEqual(lacking(but('2026-11', { ...one, type: 'transfer' }, { ...one, oneOff: true })), ['11：銀行']);
  assert.deepEqual(lacking([...cards, ...rent(MONTHS.slice(0, 4))]), ['10：銀行', '11：銀行'], '六個月裡有四個月有');
  assert.deepEqual(lacking([...cards, ...rent(MONTHS.slice(0, 3))]), [], '只有一半的月份有：看不出平常有沒有在匯');
  assert.deepEqual(lacking(cards), []);
});

test('漏匯的那一期靠銀行扣的卡費抓出來：寫簡稱、寫全名、前面多寫「代繳」都認得，沒寫是哪一家就當作銀行自己的卡；一期跨兩個月，兩個月都標', () => {
  const but9 = all.filter(period => period !== '2026-09'), db = (...payments) => [...bills(TAISHIN, but9), ...bills(FUBON, but9), ...bills(FAR, but9), ...rent(MONTHS), ...payments];
  assert.deepEqual(lacking(db()), [], '銀行沒有扣款紀錄就看不出來');
  for (const note of ['台新卡費', '台新銀行信用卡費', '台新國際商業銀行信用卡款', '代繳台新卡費', '臺新卡費']) assert.deepEqual(lacking(db(paid('2026-09-23', 21700, note))), ['08：台新缺09', '09：台新缺09'], note);
  assert.deepEqual(lacking(db(paid('2026-09-26', 21700, '北富銀信用卡費'))), ['08：富邦缺09', '09：富邦缺09']);
  assert.deepEqual(lacking(db(paid('2026-10-01', 21700, '遠銀信用卡費'))), ['08：遠銀缺09', '09：遠銀缺09'], '10/1 繳的是 9/12 結帳的那一期');
  const wide = { ...FAR, name: '合成卡', issuer: '中國信託銀行' }, near = { ...FAR, name: '台灣卡', issuer: '新光銀行' };
  assert.deepEqual(lacking([...bills(wide, but9), paid('2026-10-01', 21700, '中信卡費')], [wide]), ['08：合成卡缺09', '09：合成卡缺09'], '簡稱不一定連在一起');
  assert.deepEqual(lacking([...bills(near, but9), paid('2026-10-01', 21700, '台新卡費')], [near]), [], '字一樣、順序不一樣的是別家');
  const own = { bankRef: 'bank2|台新銀行|9001****3301|2026-09-23|out|21700|7000|扣款|信用卡款' };
  for (const note of ['信用卡款', '自動轉帳扣繳信用卡款']) assert.deepEqual(lacking(db(paid('2026-09-23', 21700, note, own))), ['08：台新缺09', '09：台新缺09'], note);
  const month = { ...TAISHIN, statementDay: 31 };
  assert.deepEqual(lacking([...bills(month, but9), paid('2026-10-15', 21700, '台新卡費')], [month]), ['09：台新缺09'], '月底結帳的只跨一個月');
  const plain = { ...TAISHIN, statementDay: undefined }, but89 = but9.filter(period => period !== '2026-08');
  assert.deepEqual(lacking([...bills(TAISHIN, but89), paid('2026-09-23', 21700, '台新卡費')], [plain]), [], '沒登記結帳日，不知道是哪一期');
});

test('漏匯好幾期的那張卡，下一期的提醒照樣先講明細算到哪一天，同一張卡不講兩次', () => {
  assert.deepEqual(lacking([...bills(TAISHIN, all), ...bills(FAR, upTo('2026-11')), ...rent(MONTHS), paid('2026-12-01', 21000, '遠銀卡費'), paid('2027-01-01', 21700, '遠銀卡費')]), ['11：遠銀→11-12']);
  assert.deepEqual(lacking([...bills(TAISHIN, all), ...bills(FAR, upTo('2026-09')), ...rent(MONTHS), paid('2026-11-01', 21700, '遠銀卡費'), paid('2026-12-01', 21700, '遠銀卡費')]), ['09：遠銀缺10', '10：遠銀缺10', '11：遠銀缺11'], '當作沒在用的卡，銀行還在扣就再講');
});

const stray = (transactions, cards = [TAISHIN, FUBON, FAR], month = '2026-11') => { const { count, total } = strayCardPayments({ cards, transactions }, month); return [count, total]; };
test('卡費找不找得到明細：從沒匯過帳單的卡找不到；那一期匯過、或跟印的應繳金額一樣就找得到，只繳一部分也算', () => {
  const mine = bills(TAISHIN, all), two = [paid('2026-11-26', 27000, '北富銀信用卡費'), paid('2026-11-02', 17000, '遠銀信用卡款')];
  assert.deepEqual(stray([...mine, paid('2026-11-23', 21000, '台新卡費'), ...two]), [2, 44000]);
  assert.deepEqual(stray([...mine, ...two], undefined, '2026-10'), [0, 0], '只算那個月扣的');
  assert.deepEqual(stray([...mine, paid('2026-11-23', 5000, '台新卡費')]), [0, 0], '只繳一部分');
  assert.deepEqual(stray([...mine, paid('2026-11-23', 21000, '信用卡款')]), [0, 0], '看不出哪一家，但金額一樣');
  assert.deepEqual(stray([...mine, paid('2026-11-23', 20999, '合成信用卡款')]), [1, 20999]);
  assert.deepEqual(stray([...bills(FUBON, ['2026-10'], { stmtDue: 20777 }), paid('2026-11-12', 20777, '合成信用卡款')]), [0, 0], '繳的是上個月結帳的那一期');
  assert.deepEqual(stray([...bills(FAR, ['2026-10']), paid('2026-11-23', 700, '遠銀卡費')], [{ ...FAR, statementDay: undefined }]), [0, 0], '沒登記結帳日的卡，兩期都算');
  assert.deepEqual(stray([...bills(TAISHIN, all, { stmtDueAlt: 777 }), paid('2026-11-23', 777, '合成信用卡款')]), [0, 0], '帳單印的另一個應繳金額');
  assert.deepEqual(stray([...mine, paid('2026-11-23', 21000, '台新卡費')], []), [0, 0], '卡片刪掉了，明細還在帳上');
});

test('找不到明細的卡費只看銀行扣的、沒有分類的那種：刷卡明細、別的支出、退回來的、標了一次性的、已經給了分類的都不算', () => {
  const pay = paid('2026-11-23', 21700, '合成信用卡費');
  assert.deepEqual(stray([pay], []), [1, 21700]);
  for (const change of [{ ledger: 'card' }, { type: 'income' }, { amount: -21700 }, { oneOff: true }, { category: '生活' }, { date: '2026-11-31' }, { bankNote: '合成手續費' }]) assert.deepEqual(stray([{ ...pay, ...change }], []), [0, 0], JSON.stringify(change));
});

test('手動記的卡費不知道是哪家的：有一張卡匯過那一期就不追；都沒匯過才算找不到，也不猜是哪張卡', () => {
  const byHand = { id: 'h', date: '2026-11-23', type: 'expense', category: '', amount: 20000, note: '繳卡費' };
  assert.deepEqual(stray([...bills(FUBON, all), byHand]), [0, 0]);
  const gone = [...bills(TAISHIN, all.filter(period => !['2026-10', '2026-11'].includes(period))), byHand];
  assert.deepEqual(stray(gone), [1, 20000]);
  assert.deepEqual(lacking(gone), []);
});

test('帳上的怪資料不會讓總覽開不起來', () => {
  const odd = [null, 7, '', [], {}], words = [...odd, { toString: null }];
  const change = (keys, values, ...rows) => rows.flatMap(row => values.flatMap(value => keys.map(key => ({ ...row, id: `${row.id}${key}${JSON.stringify(value)}`, [key]: value }))));
  const swipe = bills(TAISHIN, ['2026-11'])[0], pay = paid('2026-11-23', 700, '卡費'), byHand = { ...pay, bankRef: undefined, bankSummary: undefined, bankNote: undefined };
  const rows = [...change(['stmtRef', 'account', 'category', 'summary', 'note', 'stmtMonth', 'date'], words, swipe, pay, byHand), ...change(['amount', 'stmtDue', 'bankNote', 'bankRef'], odd, swipe, pay)];
  const cards = [...change(['name', 'issuer'], words, TAISHIN), ...change(['statementDay'], odd, TAISHIN)];
  const db = { cards, transactions: [...rows, ...cards.flatMap(card => bills({ ...TAISHIN, id: card.id }, ['2026-11']))] };
  assert.doesNotThrow(() => { missingBills(db, MONTHS); strayCardPayments(db, '2026-11'); });
  assert.deepEqual([[...missingBills({}, MONTHS)], [...missingBills({}, [])], strayCardPayments({}, '')], [[], [], { count: 0, total: 0 }]);
});
