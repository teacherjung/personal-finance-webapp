// 一個月的帳單到齊了沒（lib/bills-in.js）。畫面上怎麼寫在 test/monthly-review-card.test.js，打開時停在哪個月在 test/monthly-review.test.js。
// 守不到：真帳單。整期沒刷的帳單匯進來一筆都不留，跟沒匯長得一樣；那一期銀行也沒有扣款紀錄的話，看不出來。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { missingBills, strayCardPayments } from '../lib/bills-in.js';
import { CARD_ISSUERS } from '../public/modules/card-issuers.js';

const TAISHIN = { id: 'c1', name: '台新', issuer: '台新銀行', type: 'credit', statementDay: 5 };
const FUBON = { id: 'c2', name: '富邦', issuer: '台北富邦銀行', type: 'credit', statementDay: 8 };
const FAR = { id: 'c3', name: '遠銀', issuer: '遠東商銀', type: 'credit', statementDay: 12 };
const MONTHS = ['2026-06', '2026-07', '2026-08', '2026-09', '2026-10', '2026-11'];
const next = (month, n = 1) => new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5)) - 1 + n, 1)).toISOString().slice(0, 7);
const range = (from, to) => { const out = []; for (let m = from; m <= to; m = next(m)) out.push(m); return out; };
/** 每張卡每一期印的應繳金額都不一樣。 */
const due = (card, period) => 21000 + Number(card.id.slice(1)) * 100 + Number(period.slice(5));

/** 每個月 3、10、20 號各刷一筆 7,000 元；periods 是匯了哪幾期（結帳那個月）。 */
const bills = (card, periods, more = {}) => periods.flatMap(period => [next(period, -1), period].flatMap(month => ['03', '10', '20'].map(day => `${month}-${day}`))
  .filter(date => date > `${next(period, -1)}-${String(card.statementDay).padStart(2, '0')}` && date <= `${period}-${String(card.statementDay).padStart(2, '0')}`)
  .map(date => ({ id: `${card.id}-${date}`, date, type: 'expense', category: '生活', amount: 7000, ledger: 'card', source: 'stmt', account: card.name, stmtRef: `${card.id}|${date}|7000|合成店家`, stmtMonth: period, stmtDue: due(card, period), ...more })));
/** 每個月的房租與薪水。 */
const rent = (months) => months.flatMap(month => [['07', 'expense', '居住', 27000], ['05', 'income', '工作', 77000]].map(([day, type, category, amount]) => ({ id: `${month}-${day}`, date: `${month}-${day}`, type, category, amount, ledger: 'cashflow', source: 'bank' })));
/** 銀行扣的一筆卡費；bank 是哪家銀行的帳。 */
const paid = (date, amount, note, { bank = '合成銀行', summary = '轉帳', ...more } = {}) => ({ id: `${date}${note}`, date, type: 'expense', category: '', amount, ledger: 'cashflow', source: 'bank', bankRef: `bank2|${bank}|9001****3301|${date}|out|${amount}|7000|${summary}|${note}`, bankSummary: summary, bankNote: note, ...more });
/** 每個月一句：台新→11-05＝刷卡明細只算到那天；台新缺09＝缺那一期；銀行＝沒有銀行收支。 */
const lacking = (transactions, cards = [TAISHIN, FUBON, FAR], months = MONTHS) => [...missingBills({ cards, transactions }, months, next(months[months.length - 1]))]
  .map(([month, { cards: late, bank }]) => `${month.slice(5)}：${[...late.map(c => c.lost ? `${c.name}缺${c.lost.slice(5)}` : `${c.name}→${c.until.slice(5)}`), ...(bank ? ['銀行'] : [])].join('、')}`);
/** 那個月找不到明細的卡費：[幾筆, 共多少]。 */
const stray = (transactions, cards = [TAISHIN, FUBON, FAR], month = '2026-11') => { const { count, total } = strayCardPayments({ cards, transactions }, month, '2026-12'); return [count, total]; };

const all = range('2026-05', '2026-12'), upTo = (last) => range('2026-05', last), but9 = all.filter(period => period !== '2026-09');

test('帳單在月中截止：下半個月要等下一期；下一期進來就到齊；結帳日在月底的，那一期進來就到齊', () => {
  const three = (last) => [TAISHIN, FUBON, FAR].flatMap(card => bills(card, upTo(last)));
  assert.deepEqual(lacking([...three('2026-11'), ...rent(MONTHS)]), ['11：台新→11-05、富邦→11-08、遠銀→11-12']);
  assert.deepEqual(lacking([...three('2026-12'), ...rent(MONTHS)]), []);
  assert.deepEqual(lacking([...bills(TAISHIN, all), ...bills(FUBON, all), ...bills(FAR, upTo('2026-11')), ...rent(MONTHS)]), ['11：遠銀→11-12'], '只差一張');
  assert.deepEqual(lacking([...bills(TAISHIN, upTo('2026-10')), ...rent(MONTHS)]), ['10：台新→10-05', '11：台新→10-05'], '兩期都還沒匯');
  for (const statementDay of [30, 31]) assert.deepEqual(lacking(bills({ ...TAISHIN, statementDay }, upTo('2026-11')), [{ ...TAISHIN, statementDay }]), [], `${statementDay} 號結帳，11 月只有 30 天`);
  assert.deepEqual(lacking(bills(TAISHIN, range('2026-07', '2027-01')), undefined, range('2026-08', '2027-01')), ['01：台新→01-05'], '跨年');
  assert.deepEqual(lacking(bills(TAISHIN, [...range('2026-08', '2026-11'), ...range('2026-05', '2026-07')])), ['11：台新→11-05'], '先匯新的再補舊的');
  assert.deepEqual(lacking(bills(TAISHIN, upTo('2026-11')), [{ ...TAISHIN, name: '改過的名字' }]), ['11：改過的名字→11-05']);
});

test('沒登記結帳日，或登記的不是 1 到 31 號：算到看得到的最後一筆', () => {
  const plain = { ...TAISHIN, statementDay: undefined }, last = bills(TAISHIN, upTo('2026-11'));
  assert.deepEqual(lacking(last, [plain]), ['11：台新→11-03']);
  assert.deepEqual(lacking(last.filter(t => t.date < '2026-11'), [plain]), ['11：台新→10-31'], '這一期在 11 月結帳，10 月一定蓋滿了');
  assert.deepEqual(lacking(last.map(t => ({ ...t, stmtMonth: undefined })), [plain]), ['11：台新→11-03'], '期別也讀不出來：用刷卡那天的月份');
  for (const statementDay of [0, -5, 1.5, 32]) assert.deepEqual([last, last.filter(t => t.date < '2026-11')].map(rows => lacking(rows, [{ ...TAISHIN, statementDay }])), [['11：台新→11-03'], ['11：台新→10-31']], `${statementDay} 號`);
  for (const [statementDay, end, until] of [[31, '2026-10', '10-31'], [1, '2026-11', '11-01']]) assert.deepEqual(lacking(bills({ ...TAISHIN, statementDay }, upTo(end)), [{ ...TAISHIN, statementDay: String(statementDay) }]), [`11：台新→${until}`], `${statementDay} 號結帳`);
  assert.deepEqual(lacking(bills(TAISHIN, all).filter(t => t.date < '2026-12'), [plain]), [], '這一期在 12 月結帳，11 月一定蓋滿了');
  const leap = range('2027-10', '2028-02');
  assert.deepEqual(lacking([...bills(TAISHIN, leap), { ...last[0], id: 'x', date: '2028-02-28', stmtRef: 'c1|2028-02-28|7000|合成店家', stmtMonth: '2028-02' }], [plain], leap), ['02：台新→02-28'], '閏年的 2 月有 29 天');
});

test('帳單讀不出是哪一期：照結帳日推，過了結帳日刷的算下一期；期別比刷卡日還早的不照它', () => {
  const last = bills(TAISHIN, upTo('2026-11')), late = last.filter(t => t.date.slice(8) !== '03');   // late：結帳日以前那幾天都沒刷
  for (const stmtMonth of [undefined, '2026-03']) {
    assert.deepEqual(lacking(last.map(t => ({ ...t, stmtMonth }))), ['11：台新→11-05']);
    assert.deepEqual(lacking(late.map(t => ({ ...t, stmtMonth }))), ['11：台新→11-05'], '最後一筆是 10/20，那一期在 11 月結帳');
    assert.deepEqual(lacking(late.map(t => t.stmtMonth === '2026-11' ? t : { ...t, stmtMonth })), ['11：台新→11-05'], '只有最近一份補了期別');
  }
  assert.deepEqual(lacking(bills({ ...TAISHIN, statementDay: 25 }, upTo('2026-11')), [TAISHIN]), ['11：台新→11-20'], '讀得到期別就照它，不管登記的結帳日');
  const mid = { ...TAISHIN, statementDay: 20 };
  assert.deepEqual(lacking(bills(mid, upTo('2026-11')).map(t => ({ ...t, stmtMonth: undefined })), [mid]), ['11：台新→11-20'], '結帳那天刷的算這一期');
  assert.deepEqual(lacking([...bills(mid, upTo('2026-11')), ...bills(mid, ['2026-12']).filter(t => t.date === '2026-12-10')], [mid]), [], '12 月那期只有這個月刷的，11 月一樣到齊');
});

test('刷卡日後來改過的、清空的，照帳單上印的那天', () => {
  const last = bills(TAISHIN, upTo('2026-11'));
  for (const date of ['', null, undefined]) assert.deepEqual(lacking(last.map(t => t.stmtMonth === '2026-11' ? { ...t, date } : t)), ['11：台新→11-05'], `清空最近一期的：${date}`);
  for (const date of ['2026-11-28', '2026-12-28', '2026-03-28']) assert.deepEqual(lacking(last.map(t => t.date === '2026-10-20' ? { ...t, date } : t)), ['11：台新→11-05'], date);
  assert.deepEqual(lacking(last.map(t => ({ ...t, stmtRef: 'c1||7000|合成店家', stmtMonth: '' }))), ['11：台新→11-05'], '印的那天讀不出來，才看記在帳上的');
});

test('刷卡日、期別讀成還沒到的：不採用，那張卡照別的明細算，別張卡也照樣追', () => {
  const mine = bills(TAISHIN, upTo('2026-11')), others = [...bills(FUBON, upTo('2026-11')), ...rent(MONTHS)], both = ['11：台新→11-05、富邦→11-08'];
  for (const date of ['2027-12-20', '2027-01-03', '2026-12-20']) assert.deepEqual(lacking([...mine, ...others, { ...mine[0], id: 'x', date, stmtRef: `c1|${date}|7000|合成店家` }]), both, date);
  assert.deepEqual(lacking([...mine.map(t => t.stmtMonth === '2026-11' ? { ...t, stmtMonth: '2027-11' } : t), ...others]), both, '11 月那期讀成隔年的');
});

test('只追每期都在刷的卡：中間空過一期的、從卡片追蹤刪掉的，都不追', () => {
  const others = [...bills(TAISHIN, all), ...rent(MONTHS)];
  for (const periods of [['2026-08', '2026-11'], ['2026-11', '2026-08']]) assert.deepEqual(lacking([...others, ...bills(FAR, periods)]), [], '偶爾才刷');
  for (const gap of ['2026-08', '2026-09', '2026-10']) assert.deepEqual(lacking([...others, ...bills(FAR, upTo('2026-11').filter(period => period !== gap))]), [], `最近四期空過一期：${gap}`);
  assert.deepEqual(lacking([...others, ...bills(FAR, ['2026-06', '2026-08', '2026-09', '2026-10', '2026-11'])]), ['11：遠銀→11-12'], '空的那一期比最近四期還早');
  assert.deepEqual(lacking([...others, ...bills(FAR, ['2026-10', '2026-11'])]), ['11：遠銀→11-12'], '新的卡從第一期算起');
  assert.deepEqual(lacking([...others, ...bills(FAR, upTo('2026-11'))], [TAISHIN]), [], '刪掉了');
});

test('中間空過一期的，之後連著四期又都有明細、或銀行扣過錢，就再追', () => {
  const others = [...bills(TAISHIN, upTo('2026-11')), ...rent(MONTHS)], fee = (date) => paid(date, 700, '遠銀信用卡費'), waiting = ['09：遠銀→09-12', '10：遠銀→09-12', '11：台新→11-05、遠銀→09-12'];
  const back = bills(FAR, ['2026-05', '2026-07', '2026-08', '2026-09']);
  assert.deepEqual(lacking([...others, ...back]), ['11：台新→11-05'], '6 月空過，只有三期');
  assert.deepEqual(lacking([...others, ...back, fee('2026-10-27')]), waiting, '10 月那期銀行扣過錢，是第四期');
  assert.deepEqual(lacking([...others, ...back, fee('2026-10-27'), fee('2026-12-20')]), waiting, '11 月那期看不到扣款');
  assert.deepEqual(lacking([...others, ...bills(FAR, upTo('2026-08')), fee('2026-12-20')]), ['08：遠銀→08-12', '09：遠銀→08-12', '10：遠銀→08-12', '11：台新→11-05、遠銀→08-12'], '匯到 8 月都沒空過，之後隔了幾期才又看到扣款');
  assert.deepEqual(lacking([...others, ...bills(FAR, ['2026-05', '2026-06', '2026-07', '2026-11']), fee('2026-08-27')]), ['07：遠銀缺08', '08：遠銀缺08', '11：台新→11-05'], '連著四期之後又空了兩期，最近只匯一期');
});

test('信用卡改成金融卡、會員卡的，跟刪掉的一樣不追，也不說它缺哪一期；明細照樣拿來對金額', () => {
  const others = [...bills(TAISHIN, all), ...rent(MONTHS)], fee = (amount) => paid('2026-09-26', amount, '遠銀信用卡費');
  const look = (cards) => [lacking([...others, ...bills(FAR, upTo('2026-10'))], cards), lacking([...others, ...bills(FAR, but9), fee(700)], cards), stray([...others, ...bills({ ...FAR, name: '樂家卡' }, all), fee(due(FAR, '2026-09'))], cards, '2026-09')];
  assert.deepEqual(look([TAISHIN, FAR]), [['10：遠銀→10-12', '11：遠銀→10-12'], ['08：遠銀缺09', '09：遠銀缺09'], [0, 0]]);
  for (const cards of [[TAISHIN], [TAISHIN, { ...FAR, type: 'debit' }], [TAISHIN, { ...FAR, type: 'membership' }]]) assert.deepEqual(look(cards), [[], [], [0, 0]], cards[1]?.type ?? '刪掉');
  const debit = { id: 'c6', name: '京城簽帳金融卡', issuer: '京城銀行', type: 'debit' }, rows = [...bills(TAISHIN, but9), paid('2026-09-26', 700, '京城銀行信用卡費', { bank: '台新銀行' })];
  assert.deepEqual([lacking(rows, [TAISHIN, debit]), stray(rows, [TAISHIN, debit], '2026-09')], [[], [1, 700]], '只有金融卡的那一家：寫了它的卡費，不會當成扣款銀行自己的');
});

test('發卡行從清單選的照代號：兩張都寫「富邦」也分得出是哪一家；代號跟寫的字對不起來的，當作沒填', () => {
  const taipei = { ...FUBON, issuer: '富邦', issuerId: 'fubon-taipei' }, hongkong = { ...FUBON, id: 'c7', name: '港富邦', issuer: '富邦', issuerId: 'fubon-hk' }, two = [taipei, hongkong];
  assert.deepEqual(lacking([...bills(taipei, all), ...bills(hongkong, upTo('2026-11'))], two), ['11：港富邦→11-08'], '同一天結帳，也不是同一張');
  const gone = [...bills(taipei, but9), ...bills(hongkong, but9)];
  for (const [note, want] of [['香港富邦信用卡費', ['08：港富邦缺09', '09：港富邦缺09']], ['北富銀信用卡費', ['08：富邦缺09', '09：富邦缺09']], ['富邦信用卡費', []]]) assert.deepEqual(lacking([...gone, paid('2026-09-26', 700, note)], two), want, note);
  const plain = [...bills(taipei, but9), paid('2026-09-26', 700, '富邦信用卡費')];
  assert.deepEqual([lacking(plain, [taipei]), lacking(plain, two)], [['08：富邦缺09', '09：富邦缺09'], []], '香港那張登記了、還沒匯過帳單：只寫富邦的一樣分不出來');
  const mark = (more) => { const card = { ...TAISHIN, name: '卡', ...more }; return [lacking([...bills(card, but9), paid('2026-09-26', 700, '台新卡費')], [card]).length > 0, stray([...bills(card, all), paid('2026-09-26', due(card, '2026-09'), '北富銀信用卡費')], [card], '2026-09')[0]]; };
  assert.deepEqual(mark({ issuer: '', issuerId: 'taishin' }), [true, 1], '只有代號，沒有字');
  assert.deepEqual(mark({ issuer: '美國運通', issuerId: 'taishin' }), [false, 0], '看不出是哪一家，只比金額');
  assert.deepEqual(mark({ issuer: '美國運通', issuerId: 'taishin', name: '台新運通卡' }), [true, 1], '當作沒填，看卡名');
  // 對不起來的那幾個字，銀行那一行寫到了也不算在講另一家；同樣的字、沒有代號的，才是自己打的發卡行
  for (const [issuerId, two] of [['taishin', false], [undefined, true]]) for (const type of ['credit', 'debit']) {
    const shop = { ...FUBON, name: '聯名卡', issuer: '好市多', issuerId, type }, cards = [TAISHIN, shop], owed = due(TAISHIN, '2026-09');
    assert.deepEqual(lacking([...bills(TAISHIN, but9), paid('2026-09-26', 700, '台新好市多聯名卡費')], cards), two ? [] : ['08：台新缺09', '09：台新缺09'], `${issuerId}、${type}`);
    assert.deepEqual(stray([...bills(TAISHIN, all), paid('2026-09-26', owed, '好市多信用卡費', { bank: '台新銀行' })], cards, '2026-09'), two ? [1, owed] : [0, 0], `${issuerId}、${type}`);
  }
});

test('沒在用了：別張卡的明細已經過了它第二次沒匯的結帳日；還沒過的只是晚一點來，照樣等', () => {
  const others = [...bills(TAISHIN, all), ...rent(MONTHS)];   // 台新算到 12/5
  assert.deepEqual(lacking([...others, ...bills(FAR, upTo('2026-09'))]), [], '遠銀 10/12、11/12 兩期都沒匯');
  for (const date of ['2027-01-02', '2027-09-23']) assert.deepEqual(lacking([...others, ...bills(FAR, upTo('2026-09')), paid(date, 700, '遠銀信用卡費')]), [], `卡費的日子讀成 ${date}，不會讓它看起來還在用`);
  assert.deepEqual(lacking([...bills(TAISHIN, range('2026-01', '2026-08')), ...bills(FAR, range('2026-01', '2026-05')), paid('2026-09-23', 700, '遠銀信用卡費')], undefined, range('2026-02', '2026-07')), [], '現在是 8 月，讀成 9 月的');
  assert.deepEqual(lacking([...others, ...bills(FAR, all.filter(period => period !== '2026-11')), paid('2026-12-01', 700, '遠銀信用卡費')]), ['10：遠銀缺11', '11：遠銀缺11'], '這個月扣的照樣看');
  assert.deepEqual(lacking([...others, ...bills(FAR, upTo('2026-10'))]), ['10：遠銀→10-12', '11：遠銀→10-12'], '第二次是 12/12，還沒到');
  assert.deepEqual(lacking([...others, ...bills({ ...FAR, statementDay: 5 }, upTo('2026-10'))], [TAISHIN, { ...FAR, statementDay: 5 }]), [], '兩張同一天結帳，台新 12/5 那期已經匯了');
  for (const statementDay of [25, 28]) assert.deepEqual(lacking([...others, ...bills({ ...FAR, statementDay }, upTo('2026-10'))], [TAISHIN, { ...FAR, statementDay }]), [`10：遠銀→10-${statementDay}`, `11：遠銀→10-${statementDay}`], `${statementDay} 號那期還在路上`);
  assert.deepEqual(lacking([...bills(TAISHIN, range('2026-05', '2027-01')), ...bills(FUBON, all), ...bills(FAR, upTo('2026-11'))]), ['11：遠銀→11-12'], '三張進度都不一樣');
  assert.deepEqual(lacking([...others, ...bills(FUBON, upTo('2026-08')), ...bills(FAR, upTo('2026-07'))]), [], '兩張都不用了，不會互相等');
  assert.deepEqual(lacking([...bills(FUBON, upTo('2026-07')), ...bills(FAR, ['2026-08', '2026-12']), ...rent(MONTHS)]), [], '比的是每一張還在匯的卡，不是只比每期都刷的');
  const plain = { ...FAR, statementDay: undefined };
  assert.deepEqual(lacking([...others, ...bills(FAR, upTo('2026-09'))], [TAISHIN, plain]), [], '沒登記結帳日的，等到那個月底');
  assert.deepEqual(lacking([...others, ...bills(FAR, upTo('2026-10'))], [TAISHIN, plain]), ['10：遠銀→10-10', '11：遠銀→10-10']);
  const [before, onDay] = [30, 31].map(statementDay => lacking([...bills({ ...TAISHIN, statementDay }, upTo('2026-10')), ...bills(FAR, upTo('2026-08'))], [{ ...TAISHIN, statementDay }, plain]));
  assert.deepEqual(before, ['08：遠銀→08-10', '09：遠銀→08-10', '10：台新→10-30、遠銀→08-10', '11：台新→10-30、遠銀→08-10'], '別張卡算到 10/30：10 月還沒過完');
  assert.deepEqual(onDay, ['11：台新→10-31']);
});

test('同一家、同一天結帳的幾張合寫一份帳單，整份只記在其中一張：當成一張看；結帳日不同、不同家、沒寫是哪一家的各看各的', () => {
  const mate = { ...FUBON, id: 'c4', name: '富邦乙' }, rest = upTo('2026-11').filter(period => period !== '2026-09');
  assert.deepEqual(lacking([...bills(TAISHIN, all), ...bills(FUBON, rest), ...bills(mate, ['2026-09'])], [TAISHIN, FUBON, mate]), ['11：富邦→11-08'], '9 月那份記到另一張');
  const parts = [bills(mate, ['2026-11']), bills(FUBON, upTo('2026-10'))];
  for (const order of [parts, [...parts].reverse()]) assert.deepEqual(lacking([...bills(TAISHIN, all), ...order.flat()], [TAISHIN, FUBON, mate]), ['11：富邦乙→11-08'], '寫最近一期的那張');
  for (const [full, short] of [[FUBON.issuer, '北富銀'], ['台新銀行', '台新']]) assert.deepEqual(lacking([...bills(TAISHIN, all), ...bills(FUBON, rest), ...bills(mate, ['2026-09'])], [TAISHIN, { ...FUBON, issuer: full }, { ...mate, issuer: short }]), ['11：富邦→11-08'], `發卡行一張寫${full}、一張寫${short}`);
  const plains = [{ ...FUBON, statementDay: undefined }, { ...mate, statementDay: null }];
  assert.deepEqual(lacking([...bills(TAISHIN, all), ...bills(FUBON, rest), ...bills(mate, ['2026-09'])], [TAISHIN, ...plains]), ['11：富邦→11-03'], '都沒登記結帳日的也是');
  for (const change of [{ statementDay: 12 }, { issuer: '遠東商銀' }]) {
    const other = { ...mate, ...change };
    assert.deepEqual(lacking([...bills(FUBON, all), ...bills(other, upTo('2026-11'))], [FUBON, other]), [`11：富邦乙→11-${other.statementDay === 12 ? 12 : '08'}`], JSON.stringify(change));
  }
  for (const [first, second] of [['', ''], ['   ', '信用卡'], ['銀行', '國際商業銀行'], ['匯豐銀行（台灣）', '匯豐銀行（香港）'], ['星展銀行（台灣）', '星展（香港）'], ['台新銀行', '台新銀行（澳門）'],
    ['台灣銀行', 'HSBC 台灣'], ['第一銀行', '第一 ABC'], ['台灣銀行', '台灣Pay'], ['匯豐銀行（台灣）', '匯豐銀行(HK)'], ['匯豐', '匯豐 HK'], ['國泰世華銀行', '國泰世華 CUBE'], ['HSBC', 'HSBC（台灣）']]) {
    const [one, two] = [{ ...FUBON, issuer: first }, { ...mate, issuer: second }];
    assert.deepEqual(lacking([...bills(one, all), ...bills(two, upTo('2026-11'))], [one, two]), ['11：富邦乙→11-08'], `發卡行是「${first}」和「${second}」`);
  }
});

test('金融卡的明細跟著銀行那份進來，手動記的刷卡沒有帳單：都不拿來當信用卡帳單', () => {
  assert.deepEqual(lacking([...bills(TAISHIN, upTo('2026-11'), { bankBatch: 'b' }), ...rent(MONTHS)]), []);
  assert.deepEqual(lacking([...bills(TAISHIN, upTo('2026-11'), { source: 'manual' }), ...rent(MONTHS)]), []);
  assert.deepEqual(lacking([...bills(TAISHIN, upTo('2026-11'), { ledger: 'cashflow' }), ...rent(MONTHS)]), [], '搬到銀行收支的不是刷卡明細');
});

test('平常都匯銀行對帳單、偏偏這個月一筆都沒有，才說銀行還沒匯；只有內轉、一次性、手動記的也算沒有；本來就不匯銀行的不講', () => {
  const cards = bills(TAISHIN, all), but = (month, ...rows) => [...cards, ...rent(MONTHS.filter(each => each !== month)), ...rows], byHand = (rows) => rows.map(t => ({ ...t, source: undefined }));
  assert.deepEqual(lacking(but('2026-11')), ['11：銀行']);
  assert.deepEqual(lacking(but('2026-09')), ['09：銀行']);
  const [one, pay] = rent(['2026-11']);
  assert.deepEqual(lacking(but('2026-11', { ...one, account: '另一家銀行' })), [], '有一家匯了就算有；兩家只匯一家，看不出來');
  assert.deepEqual(lacking(but('2026-11', pay)), [], '只有收入也算有');
  assert.deepEqual(lacking(but('2026-11', { ...one, type: 'transfer' }, { ...one, oneOff: true }, ...byHand([one]))), ['11：銀行']);
  assert.deepEqual(lacking([...cards, ...rent(MONTHS.slice(0, 4))]), ['10：銀行', '11：銀行'], '六個月裡有四個月有');
  assert.deepEqual(lacking([...cards, ...rent(MONTHS.slice(0, 3))]), [], '只有一半的月份有：看不出平常有沒有在匯');
  assert.deepEqual(lacking([...cards, ...byHand(rent(MONTHS.slice(0, 4)))]), [], '都是手動記的');
  assert.deepEqual(lacking([...cards, ...rent(['2026-09', '2026-10'])], undefined, MONTHS.slice(3)), ['11：銀行'], '才記三個月');
  assert.deepEqual(lacking(cards), []);
});

test('漏匯的那一期靠銀行扣的卡費抓出來；一期跨兩個月，兩個月都標；補上那一期之前，後面還沒到齊的照樣講', () => {
  const db = (...payments) => [...[TAISHIN, FUBON, FAR].flatMap(card => bills(card, but9)), ...rent(MONTHS), ...payments];
  assert.deepEqual(lacking(db()), [], '銀行沒有扣款紀錄就看不出來');
  assert.deepEqual(lacking(db(paid('2026-09-23', 21700, '台新卡費'))), ['08：台新缺09', '09：台新缺09']);
  assert.deepEqual(lacking(db(paid('2026-10-01', 21700, '遠銀信用卡費'))), ['08：遠銀缺09', '09：遠銀缺09'], '10/1 繳的是 9/12 結帳的那一期');
  assert.deepEqual(lacking([...bills(TAISHIN, all.filter(period => period !== '2026-10')), paid('2026-10-06', due(TAISHIN, '2026-09'), '台新卡費')]), [], '晚繳的 9 月那期，不是 10 月那期');
  assert.deepEqual(lacking(db(paid('2026-09-23', 21700, '台新卡費', { oneOff: true }))), [], '標了一次性的不拿來對');
  assert.deepEqual(lacking([...bills(TAISHIN, all.filter(period => period !== '2026-10')), paid('2026-10-05', 700, '台新卡費')]), [], '結帳那天付的是上一期：10 月那期的帳單還沒印出來');
  assert.deepEqual(lacking([...bills(TAISHIN, but9), ...bills(FAR, upTo('2026-11').filter(period => period !== '2026-09')), ...rent(MONTHS), paid('2026-09-23', 21700, '台新卡費')]), ['08：台新缺09', '09：台新缺09'], '台新漏的那一期，不會讓空過一期的遠銀看起來每期都刷');
  assert.deepEqual(lacking([...bills(TAISHIN, but9.filter(period => period < '2026-12')), paid('2026-09-23', 21700, '台新卡費')]), ['08：台新缺09', '09：台新缺09', '11：台新→11-05'], '漏了一期，不是不刷了');
  const plain = { ...TAISHIN, statementDay: undefined };
  assert.deepEqual(lacking([...bills(TAISHIN, but9.filter(period => period !== '2026-08')), paid('2026-09-23', 21700, '台新卡費')], [plain]), [], '沒登記結帳日，不知道是哪一期');
  const ends = (statementDay, period, date) => { const card = { ...TAISHIN, statementDay }; return lacking([...bills(card, all.filter(each => each !== period)), paid(date, 21700, '台新卡費')], [card]); };
  assert.deepEqual(ends(31, '2026-09', '2026-10-15'), ['09：台新缺09'], '月底結帳的只跨一個月');
  assert.deepEqual(ends(30, '2026-07', '2026-08-15'), ['07：台新缺07'], '6/30 結帳就是月底，7 月那期沒跨到 6 月');
  assert.deepEqual(ends(30, '2026-09', '2026-10-15'), ['08：台新缺09', '09：台新缺09'], '8/31 刷的在 9 月那期');
});

test('結帳前就先繳清的：新辦的、偶爾才刷的卡，不會被說缺了上一期；每期都刷的，漏匯照樣看得出來', () => {
  const early = (periods, date, amount) => { const rows = [...bills(TAISHIN, all), ...bills(FAR, periods), ...rent(MONTHS), paid(date, amount, '遠銀信用卡費')]; return [lacking(rows), stray(rows, undefined, date.slice(0, 7))]; };
  const seldom = ['2026-05', '2026-06', '2026-08', '2026-11'];   // 12 號結帳；11 月那期刷了 10/20、11/3、11/10 三筆
  assert.deepEqual(early(seldom, '2026-11-05', 14000), [[], [0, 0]], '到 11/5 為止刷了兩筆');
  for (const two of [['2026-07', '2026-08'], ['2026-07', '2026-09'], ['2026-08', '2026-09']]) assert.deepEqual(early([...two, '2026-11'], '2026-11-05', 14000), [[], [0, 0]], `前三期裡只有 ${two}，也是偶爾才刷`);
  assert.deepEqual(early(['2026-07', '2026-08', '2026-09', '2026-11', '2026-12'], '2026-11-05', 14000), [['09：遠銀缺10', '10：遠銀缺10'], [1, 14000]], '前三期都有，才當成漏匯');
  assert.deepEqual(stray([...bills(FAR, seldom), paid('2026-11-03', 14000, '遠銀信用卡費')]), [0, 0], '刷的當天就繳');
  assert.deepEqual(early(range('2026-10', '2026-12'), '2026-10-08', 14000), [[], [0, 0]], '新卡的第一期');
  const cents = bills(FAR, seldom).map(t => ({ ...t, amount: { '2026-10-20': 100.1, '2026-11-03': 200.2 }[t.date] ?? t.amount }));
  assert.deepEqual(stray([...cents, paid('2026-11-05', 300.3, '遠銀信用卡費')]), [0, 0], '帶小數的加起來');
  assert.deepEqual(stray([...bills(FAR, seldom), { ...bills(FAR, ['2026-11'])[0], id: 'usd', currency: 'USD', amount: 77 }, paid('2026-11-05', 14000, '遠銀信用卡費')]), [0, 0], '外幣的那筆不加進來');
  assert.deepEqual(stray([...bills(FAR, seldom), { ...bills(FAR, ['2026-11'])[0], id: 'in', type: 'income', amount: 77 }, paid('2026-11-05', 14000, '遠銀信用卡費')]), [0, 0], '不是支出的不加進來');
  const byHand = { id: 'h', date: '2026-11-05', type: 'expense', category: '', amount: 14000, note: '繳卡費' };
  for (const pay of [byHand, paid('2026-11-05', 14000, '合成信用卡費')]) for (const periods of [seldom, all]) assert.deepEqual(stray([...bills(FAR, periods), pay]), [0, 0], `看不出哪一家：${pay.note ?? pay.bankNote}、${periods.length} 期`);
  assert.deepEqual(early(seldom.slice(0, 3), '2026-11-02', 14000), [['09：遠銀缺10', '10：遠銀缺10'], [1, 14000]], '寫明是遠銀的，不看台新刷了多少');
  for (const amount of [7000, 13999, 14001]) assert.deepEqual(early(seldom, '2026-11-05', amount), [['09：遠銀缺10', '10：遠銀缺10'], [1, amount]], '沒有剛好一樣的（只先繳一部分），跟漏匯分不出來');
  assert.deepEqual(lacking([...bills(TAISHIN, but9), ...rent(MONTHS), paid('2026-10-04', 21000, '台新卡費')]), ['08：台新缺09', '09：台新缺09'], '每期都刷、每期都先繳清：10/4 繳的是 10 月那期，9 月那期沒匯');
});

test('漏匯好幾期的那張卡，下一期的提醒照樣先講明細算到哪一天，同一張卡不講兩次', () => {
  assert.deepEqual(lacking([...bills(TAISHIN, all), ...bills(FAR, upTo('2026-11')), ...rent(MONTHS), paid('2026-12-01', 21000, '遠銀卡費'), paid('2027-01-01', 21700, '遠銀卡費')]), ['11：遠銀→11-12']);
  assert.deepEqual(lacking([...bills(TAISHIN, all), ...bills(FAR, upTo('2026-09')), ...rent(MONTHS), paid('2026-11-01', 21700, '遠銀卡費'), paid('2026-12-01', 21700, '遠銀卡費')]), ['09：遠銀→09-12', '10：遠銀→09-12', '11：遠銀→09-12'], '兩期沒匯，但銀行還在扣：不是沒在用了');
  assert.deepEqual(lacking([...bills(TAISHIN, all), ...bills(FAR, upTo('2026-08')), ...rent(MONTHS), paid('2026-10-01', 21700, '遠銀卡費')]), ['08：遠銀缺09', '09：遠銀缺09'], '最後只多扣了 9 月那期');
});

test('兩張卡同名：一張還沒到齊、一張缺一期，兩張都講；名字是數字的照寫', () => {
  const [one, two] = [{ ...TAISHIN, name: '聯名卡' }, { ...FAR, name: '聯名卡' }], rows = [...bills(one, upTo('2026-11')), ...bills(two, all.filter(period => period !== '2026-11')), paid('2026-11-27', 700, '遠銀信用卡費')];
  assert.deepEqual(lacking(rows, [one, two]), ['10：聯名卡缺11', '11：聯名卡→11-05、聯名卡缺11']);
  assert.deepEqual(lacking(bills(TAISHIN, upTo('2026-11')), [{ ...TAISHIN, name: 777 }]), ['11：777→11-05']);
});

test('同一家有新卡舊卡：缺的那一期算在最近還在匯的那張，不會以為舊卡還在用；舊卡刪掉了也一樣，它的卡費不會說成新卡缺', () => {
  const old = { ...TAISHIN, name: '台新舊' }, fresh = { ...TAISHIN, id: 'c4', name: '台新新', statementDay: 20 }, used = bills(old, upTo('2026-06')), miss = [...bills(fresh, but9), paid('2026-09-24', 21700, '台新信用卡費')];
  assert.deepEqual(lacking([...used, ...bills(fresh, upTo('2026-11')), paid('2026-12-24', 21700, '台新信用卡費')], [old, fresh]), ['11：台新新→11-20'], '新卡 12 月那期還沒匯');
  for (const rows of [[...used, ...miss], [...miss, ...used]]) assert.deepEqual(lacking(rows, [old, fresh]), ['08：台新新缺09', '09：台新新缺09']);
  for (const name of ['台新舊卡', '台新 GoGo', '台新信用卡']) for (const note of ['台新卡費', '台新信用卡款']) {
    assert.deepEqual(lacking([...bills({ ...old, name }, upTo('2026-06')), ...bills(fresh, but9), paid('2026-09-24', 21700, note)], [fresh]), ['08：台新新缺09', '09：台新新缺09'], `刪掉的叫${name}：${note}`);
  }
  const parts = ['2026-07', '2026-08', '2026-09'].map(month => paid(`${month}-27`, 5000, '遠銀信用卡費')), renewed = [...bills(FAR, range('2026-10', '2026-12')), ...parts];
  const since7 = ['06：遠銀缺07', '07：遠銀缺07', '08：遠銀缺08', '09：遠銀缺09'];
  const nameless = { ...FAR, id: 'c6', name: '樂家卡', issuer: '' };
  for (const cards of [[FAR], [FAR, nameless]]) assert.deepEqual(lacking([...bills(nameless, upTo('2026-09')), ...renewed], cards), [], `10 月才換的新卡，7、8、9 月繳的是舊的樂家卡；登記著 ${cards.length} 張`);
  assert.deepEqual(lacking([...bills(nameless, upTo('2026-06')), ...renewed], [FAR]), since7, '看不出哪家的那張 6 月就停了，7 月以後的不是它的');
  assert.deepEqual(lacking([...bills(nameless, all), ...bills(FAR, but9), ...rent(MONTHS), paid('2026-09-27', 5000, '遠銀信用卡費')], [FAR]), ['08：遠銀缺09', '09：遠銀缺09'], '早就在匯的卡中間漏一期，跟那張看不出哪家的沒關係');
  assert.deepEqual(lacking([...bills({ ...FAR, id: 'c6', name: '台新卡' }, upTo('2026-09')), ...renewed], [FAR]), since7, '刪掉的看得出是別家的，跟它沒關係');
  assert.deepEqual(lacking(renewed, [FAR]), since7, '10 月才開始匯的卡，銀行早就在扣它的卡費');
  const amex = { ...FAR, id: 'c6', name: '白金', issuer: '美國運通' };
  assert.deepEqual(lacking([...bills(amex, all), ...renewed], [FAR, amex]), since7, '一直在匯的那張是別家的，跟它沒關係');
});

/** 銀行扣的這一筆，認不認得出是這張卡的：認得出，就會說它缺 9 月那期。 */
const reads = (card, note, more) => lacking([...bills({ statementDay: 5, ...card }, but9), paid('2026-09-26', 700, note, more)], [{ statementDay: 5, ...card }]).length > 0;
const CATHAY = { id: 'c5', name: 'CUBE', issuer: '國泰世華銀行' };

test('銀行那一行寫的是哪一家：簡稱、全名、前後多寫幾個字、寫在另一欄都認得', () => {
  for (const note of ['台新卡費', '台新銀行信用卡費', '台新國際商業銀行信用卡款', '台新國際商業銀行股份有限公司信用卡費', '代繳台新卡費', '臺新卡費', '台新卡費自動扣繳', '台新 信用卡費', '信用卡費 台新銀行', '9月台新卡費', '委託扣繳台新信用卡卡費', '委託銀行代繳台新卡費', '本國銀行代繳台新卡費', '台 新 信 用 卡費', '台新用戶信用卡費', '台新行動銀行繳信用卡費', '台新國際商業銀行 台新卡費']) assert.equal(reads(TAISHIN, note), true, note);
  for (const [issuer, note] of [['台北富邦銀行', '富邦信用卡費'], ['台北富邦銀行', '北富銀信用卡費'], ['台北富邦', '北富銀信用卡費'], ['富邦', '北富銀信用卡費'], ['遠東商銀', '遠銀信用卡費'], ['遠東商銀', '遠東國際商業銀行信用卡費'], ['中國信託銀行', '中信卡費'], ['國泰世華銀行', '本國銀行代繳國泰卡費'], ['台灣銀行', '台灣銀行信用卡費'], ['第一銀行', '一銀信用卡費'], ['合作金庫銀行', '合庫卡費'], ['匯豐銀行（台灣）', '滙豐信用卡費'], ['富邦銀行（香港）', '富邦信用卡費'], ['上海商業儲蓄銀行', '上海商銀信用卡費'], ['合成銀行', '合成銀行信用卡費'], ['中國銀行', '中國銀行信用卡費'], ['美國運通', '美國運通信用卡費'], ['第一銀行', '一銀行動銀行繳信用卡費'], ['中國信託銀行', '中信用戶信用卡費'], ['富邦銀行（香港）', '香港富邦信用卡費'], ['台北富邦銀行', '台北富邦銀行（香港）信用卡費'], ['台新卡', '台新信用卡費'], ['台灣土銀卡', '土地銀行信用卡費'], ['台灣銀行信用卡中心', '台銀信用卡費'], ['第一', '第一銀行信用卡費'], ['台新銀行', '台新用卡費'], ['富邦銀行（香港）', '富邦銀行（香港）用卡費'],
    // 不在清單上的，整串一樣就認得：有符號、中間有「卡」字、大小寫不一樣的也是
    ['新光三越', '新光三越信用卡費'], ['合成卡友銀行', '合成卡友銀行信用卡費'], ['好市多聯名卡', '好市多聯名卡費'], ['誠品', '誠品信用卡費'], ['HSBC', 'hsbc信用卡費'], ['LINE Bank', 'LINE Bank信用卡費'], ['7-ELEVEN', '7-Eleven聯名卡費'], ['合成-銀行', '合成－銀行信用卡費'], ['Citi.(TW)+', 'Citi.(TW)+ 信用卡費'], ['合成銀行 A', '合成銀行A信用卡費'], ['美國運通', '美國運通用卡費'], ['淡水一信', '淡水一信用卡費'],
    // 裡面有清單上的名字也一樣
    ['HSBC 台灣', 'HSBC台灣信用卡費'], ['HSBC（台灣）', 'HSBC(台灣)信用卡費'], ['台灣Pay', '台灣Ｐａｙ信用卡費'], ['第一 ABC', '第一 ABC 信用卡費'], ['匯豐銀行(HK)', '匯豐銀行（HK）信用卡費'], ['國泰世華 CUBE', '國泰世華 CUBE 信用卡費'],
    ['玉山銀行', '\u7389\u2F2D\u9280\u2F8F\u4FE1\u2F64\u5361\u8CBB'],   // PDF 讀出來的山、行、用，看起來一樣、其實是別的字
    // 發卡行自己打、只寫簡稱的
    ['國泰世華', '國泰世華銀行信用卡費'], ['玉山', '玉山銀行信用卡費'], ['中信', '中國信託商業銀行信用卡費'], ['合庫', '合作金庫銀行信用卡費'], ['遠東', '遠東國際商業銀行信用卡費'], ['國泰世華商銀', '國泰世華銀行信用卡費'], ['中小企銀', '台灣中小企業銀行信用卡費'], ['中信銀行', '中國信託信用卡費'], ['中信銀', '中國信託信用卡費'], ['中國信托', '中國信託信用卡費'], ['國世', '國泰世華信用卡費'], ['台企銀', '台灣企銀信用卡費'], ['北富銀行', '台北富邦信用卡費'], ['兆豐國際商銀', '兆豐信用卡費'], ['台新國際銀行', '台新信用卡費'], ['上海儲蓄商業銀行', '上海商銀信用卡費'], ['星展台灣商業銀行', '星展信用卡費'], ['玉山銀行信用卡中心', '玉山信用卡費'], ['國泰銀行', '國泰世華信用卡費'], ['北富銀', '台北富邦信用卡費'], ['華銀', '華南銀行信用卡費']]) assert.equal(reads({ id: 'c6', name: '卡', issuer }, note), true, `${issuer}：${note}`);
  assert.equal(reads(CATHAY, '信用卡款', { summary: '國泰世華卡費' }), true, '寫在摘要');
  assert.equal(reads(CATHAY, '900100', { summary: '國泰世華信用卡款' }), true, '備註只有號碼');
  assert.equal(reads(TAISHIN, '', { summary: '台新卡費' }), true, '沒有備註');
  for (const marked of ['合成-銀行', '合成(銀行', '合成[銀行', '合成\\銀行', '*合成', '7-ELEVEN', 'AT&T']) {
    const odd = { ...CATHAY, id: 'c6', issuer: marked }, rows = [...bills(TAISHIN, but9), ...bills({ ...odd, statementDay: 8 }, all)];
    assert.deepEqual(lacking([...rows, paid('2026-09-26', 700, '台新卡費')], [TAISHIN, { ...odd, statementDay: 8 }]), ['08：台新缺09', '09：台新缺09'], `發卡行有符號，別張卡照樣看得出來：${marked}`);
    assert.deepEqual(stray([...rows, paid('2026-09-26', 700, `${marked}信用卡費`)], [TAISHIN, { ...odd, statementDay: 8 }], '2026-09'), [0, 0], marked);
  }
  const shop = { id: 'c6', name: '會員卡', issuer: '好市多', type: 'membership' };
  assert.deepEqual(lacking([...bills(TAISHIN, but9), paid('2026-09-26', 700, '台新好市多聯名卡費')], [TAISHIN, shop]), ['08：台新缺09', '09：台新缺09'], '會員卡的發卡行是店名，不是寫了兩家');
  assert.deepEqual(lacking([...bills({ ...FUBON, issuer: '富邦' }, but9), ...bills({ ...FUBON, id: 'c7', statementDay: 20 }, upTo('2026-06')), paid('2026-09-26', 700, '富邦信用卡費')], [{ ...FUBON, issuer: '富邦' }, { ...FUBON, id: 'c7', statementDay: 20 }]), ['08：富邦缺09', '09：富邦缺09'], '一張只寫富邦、一張寫台北富邦，是同一家');
  for (const [name, note] of [['台新 玫瑰', '台新卡費'], ['臺新 玫瑰', '台新卡費'], ['富邦 J 卡', '北富銀信用卡費'], ['國世 CUBE', '國泰世華信用卡費']]) for (const issuer of ['', ' ', '信用卡']) assert.equal(reads({ id: 'c6', name, issuer }, note), true, `沒填發卡行就看卡名：${name}、${issuer}`);
  const nick = { ...TAISHIN, id: 'c6', name: '公司卡', issuer: '' };
  assert.deepEqual(lacking([...bills(nick, but9), ...bills(TAISHIN, but9), paid('2026-09-26', 700, '台新國際商業銀行股份有限公司信用卡費')], [nick, TAISHIN]), ['08：台新缺09', '09：台新缺09'], '股份有限公司不是在講那張公司卡');
  for (const field of ['summary', 'remark', 'note']) assert.deepEqual(lacking([...bills(TAISHIN, but9), { id: 'h', date: '2026-09-26', type: 'expense', category: '', amount: 700, [field]: '繳台新卡費' }]), ['08：台新缺09', '09：台新缺09'], `手動記的也看：${field}`);
});

test('銀行那一行寫的是別家，就不當成這張卡的：順序不一樣的、只差幾個字的、剛好有幾個字像的', () => {
  for (const [issuer, note] of [['台新銀行', '新台幣帳戶信用卡費'], ['台中銀行', '中銀信用卡費'], ['國泰世華銀行', '華泰信用卡費'], ['中國信託銀行', '台中信用卡費'], ['星展銀行（台灣）', '台灣中小企業銀行信用卡費'], ['上海商業儲蓄銀行', '台灣中小企業銀行信用卡費'], ['遠東商銀', '聯邦商銀信用卡費'], ['新光銀行', '台新卡費'], ['台灣銀行', '台灣企銀信用卡費'], ['台灣企銀', '台灣銀行信用卡費'], ['星展銀行（台灣）', '台灣銀行信用卡費'], ['星展台灣商業銀行', '台灣銀行信用卡費'], ['台新銀行', '台銀信用卡費'], ['國泰世華銀行', '華銀信用卡費'], ['樂天國際商業銀行', '國際信用卡費'], ['中國信託銀行', '中華電信信用卡費'], ['台新銀行', '新新百貨信用卡費'],
    // 發卡行自己打的：多了別的字、只有幾個字像的不猜
    ['中國銀行', '中國信託信用卡費'], ['富邦銀行（香港）', '台北富邦信用卡費'], ['美國銀行', '美國運通信用卡費'], ['彰化第一信用合作社', '彰化銀行信用卡費'], ['新光三越', '新光銀行信用卡費'], ['玉', '玉山銀行信用卡費'], ['玉玉', '玉山銀行信用卡費'], ['泰國', '國泰世華銀行信用卡費'], ['合成銀行 A', '合成銀行信用卡費'], ['LINE Bank', 'LINE Pay信用卡費'], ['合成卡友銀行', '合成友銀行信用卡費'], ['玉卡山銀行', '玉山銀行信用卡費'], ['香港星展銀行', '星展信用卡費'], ['合作台灣金庫', '合作金庫信用卡費'], ['台北富邦銀行', '香港富邦信用卡費'], ['行', '行動支付信用卡費'],
    ['匯豐銀行（香港）', '匯豐(台灣)商業銀行信用卡費'], ['星展銀行（新加坡）', '星展信用卡費'], ['花旗銀行（美國）', '花旗銀行信用卡費'], ['中國銀行（香港）', '香港信用卡費'],
    ['匯豐銀行(HK)', '匯豐銀行信用卡費'], ['樂天(JP)', '樂天信用卡費'], ['HSBC 台灣', '台灣銀行信用卡費'], ['HSBC（台灣）', 'HSBC信用卡費'], ['第一 ABC', '第一銀行信用卡費'], ['國泰世華 CUBE', '國泰世華信用卡費'], ['第一', '第一期信用卡費'],
    ...['永豐銀行', '玉山銀行', '國泰世華商業銀行', '委託銀行代繳'].flatMap(text => ['HSBC銀行', 'DBS 銀行', '銀行 A'].map(issuer => [issuer, `${text}信用卡費`])),
    // 不是銀行的「台灣」
    ['台灣銀行', '台灣Pay信用卡費'], ['台灣銀行', '台灣 Ｐａｙ 信用卡費'], ['台灣銀行', '台灣行動支付信用卡費'], ['台灣銀行', '臺灣票據交換所信用卡費']]) assert.equal(reads({ id: 'c6', name: '台灣卡', issuer }, note), false, `${issuer}：${note}`);
  assert.equal(reads(TAISHIN, '國泰世華卡費', { bank: '台新銀行' }), false, '從台新的帳戶扣國泰的卡費');
  assert.equal(reads({ id: 'c6', name: '卡', issuer: '中國銀行' }, '銀行信用卡費', { bank: '台新銀行', summary: '中國' }), false, '一半寫在摘要、一半寫在備註');
  assert.equal(reads({ id: 'c6', name: '新卡', issuer: '' }, '台新卡費'), false, '卡名剛好有「新」「卡」兩個字');
  // 沒填發卡行、卡名也沒寫到清單上的銀行：不拿卡名去對，別張卡的也不會被它搶走
  for (const [name, note] of [['LINE Pay 聯名卡', '台新聯名卡費'], ['聯名卡', '台新聯名卡費'], ['公司卡', '台新公司卡費'], ['台灣Pay聯名卡', '台新 台灣Pay 信用卡費'], ['合成玫瑰卡', '台新 合成玫瑰卡費']]) {
    const other = { id: 'c6', name, issuer: '', statementDay: 8 };
    assert.deepEqual(lacking([...bills(other, but9), ...bills(TAISHIN, but9), paid('2026-09-26', 700, note)], [other, TAISHIN]), ['08：台新缺09', '09：台新缺09'], `${name}：${note}`);
    assert.equal(reads(other, `${name}費`), false, `只寫卡名：${name}`);
  }
  assert.deepEqual(stray([...bills({ ...FAR, name: '台新卡' }, all), paid('2026-11-23', 700, '遠銀信用卡費')], [{ ...FAR, name: '遠銀卡', issuer: '' }]), [0, 0], '沒填發卡行的，看改過以後的卡名');
});

/** 清單上每一家對帳單會印的全名，順序照 CARD_ISSUERS。 */
const FORMAL = '台新國際商業銀行 台北富邦商業銀行 富邦銀行(香港) 國泰世華商業銀行 中國信託商業銀行 玉山商業銀行 永豐商業銀行 聯邦商業銀行 遠東國際商業銀行 星展(台灣)商業銀行 匯豐(台灣)商業銀行 渣打國際商業銀行 花旗(台灣)商業銀行 兆豐國際商業銀行 第一商業銀行 華南商業銀行 彰化商業銀行 元大商業銀行 凱基商業銀行 臺灣新光商業銀行 安泰商業銀行 王道商業銀行 臺灣銀行 合作金庫商業銀行 臺灣土地銀行 上海商業儲蓄銀行 臺灣中小企業銀行 台中商業銀行 高雄銀行 陽信商業銀行 板信商業銀行 三信商業銀行 瑞興商業銀行 華泰商業銀行 日盛國際商業銀行 樂天國際商業銀行 將來商業銀行 連線商業銀行'.split(' ');

test('清單上每一家都有卡：寫全名只算到它自己；地名、平常的詞不算在講銀行，不怪任何一張', () => {
  assert.equal(FORMAL.length, CARD_ISSUERS.length, '清單多一家，就補它的全名');
  // 最後一張看不出是哪一家，卡名只有一個中文字：分行、銀行的「行」不是在講它
  const cards = [...CARD_ISSUERS.map((each, i) => ({ id: `b${i}`, name: each.name, issuer: each.name, statementDay: 5 })), { id: 'c7', name: '行 J 卡', issuer: '', statementDay: 5 }], rows = cards.flatMap(card => bills(card, but9));
  const blamed = (note, bank = '合成銀行') => lacking([...rows, paid('2026-09-26', 700, note, { bank })], cards);
  for (const [i, full] of FORMAL.entries()) for (const text of [full, `${full}股份有限公司`, full.replace('(台灣)', '台灣')]) {
    const name = cards[i].name, lost = [`08：${name}缺09`, `09：${name}缺09`];
    assert.deepEqual(blamed(`${text}信用卡費`), lost, text);
    assert.deepEqual(blamed('信用卡款', text), lost, `從${text}的帳戶扣，沒寫是哪一家`);
    assert.deepEqual(blamed(`${name}用卡費`), lost, `${name}用卡費`);
    assert.equal(reads({ id: 'c6', name: '卡', issuer: text }, `${name}信用卡費`), true, `發卡行自己打全名：${text}`);
  }
  for (const text of ['富邦', '富邦銀行']) assert.deepEqual(blamed(`${text}信用卡費`), [], `兩家富邦都有卡，分不出是哪一家：${text}`);
  for (const [name, text] of [['台灣企銀', '台灣中小企銀'], ['台灣企銀', '中小企銀'], ['樂天國際商業銀行', '台灣樂天'], ['彰化銀行', '彰銀'], ['土地銀行', '土銀'], ['上海商業儲蓄銀行', '上海商銀'], ['台灣銀行', '台銀'], ['華南銀行', '華銀'], ['高雄銀行', '高銀'], ['第一銀行', '第一銀'], ['台中銀行', '台中銀'], ['國泰世華銀行', '國世'], ['台北富邦銀行', '北富'], ['台灣企銀', '台企'], ['台灣企銀', '台灣企業銀行'], ['中國信託銀行', '中國信托'], ['渣打銀行（台灣）', '渣打台灣銀行']]) assert.deepEqual(blamed(`${text}信用卡費`), [`08：${name}缺09`, `09：${name}缺09`], text);
  for (const word of ['台灣Pay', '台灣 Ｐａｙ', '台灣行動支付', '臺灣票據交換所', '台灣大哥大', '台中分行', '高雄分行', '彰化分行', '台北分行', '上海分行', '土地', '第一期', '連線扣繳', '將來', '合作店家', '儲蓄帳戶', '商業', '委託銀行', '彰化第一信用合作社', '高雄第三信用合作社', '中國銀行', '線上銀行', '往來銀行', '本地銀行', '外匯銀行', '單一銀行', '本國銀行', '外國銀行', '澳盛銀行', '三菱日聯銀行', '本土銀行']) {
    assert.deepEqual(blamed(`${word}信用卡費`), [], word);
    assert.deepEqual(blamed(`${word}信用卡費`, '玉山銀行'), ['08：玉山銀行缺09', '09：玉山銀行缺09'], `${word}：沒寫是哪一家，當作銀行自己的卡`);
    assert.deepEqual(stray([...bills(TAISHIN, all), paid('2026-11-23', due(TAISHIN, '2026-11'), `${word}信用卡費`)]), [0, 0], `${word}：沒寫是別家，照樣比金額`);
  }
});

test('轉到別家銀行的、寫了兩家的、分不出是哪一家的：不說是哪張卡缺，只比金額；寫明是別家的，金額一樣也不算找到', () => {
  const cube = { ...CATHAY, statementDay: 5 }, hongkong = { ...FUBON, id: 'c7', name: '港富邦', issuer: '富邦銀行（香港）' };
  const amountOnly = (cards, note, more, never = []) => {   // never：登記了、沒匯過帳單的卡
    const why = `${cards.map(card => card.issuer || card.name)}：${more?.summary ?? ''} ${note}`, some = cards.flatMap(card => bills(card, but9)), full = cards.flatMap(card => bills(card, all));
    const seen = (rows, amount, others = []) => { const list = [...rows, paid('2026-09-26', amount, note, more)], mine = [...cards, ...never, ...others]; return [lacking(list, mine), stray(list, mine, '2026-09')]; };
    for (const rows of [some, [...some].reverse()]) assert.deepEqual(seen(rows, 700), [[], [1, 700]], `金額對不上，${why}`);
    for (const card of cards) assert.deepEqual(seen(full, due(card, '2026-09')), [[], [0, 0]], `跟${card.name}印的一樣，${why}`);
    assert.deepEqual(seen([...full, ...bills(FAR, all)], due(FAR, '2026-09'), [FAR]), [[], [1, due(FAR, '2026-09')]], `只跟遠銀那張一樣，${why}`);
  };
  for (const [summary, note] of [['跨行轉帳', '台新卡費'], ['行動跨轉', '台新國際商業銀行信用卡費'], ['轉帳', '繳他行台新卡費'], ['台新卡費', '跨\u2F8F轉出']]) amountOnly([TAISHIN], note, { summary });
  for (const note of ['國泰世華扣台新卡費', '台新卡費 國泰世華代扣', '國泰世華信用卡費 台新代扣', '國泰世華 9月信用卡 台新卡費']) for (const summary of ['轉帳', '信用卡費', '台新轉帳']) amountOnly([TAISHIN, cube], note, { summary });
  amountOnly([TAISHIN, { id: 'c6', name: '白金', issuer: '美國運通', statementDay: 5 }], '美國運通 台新代收卡費');
  amountOnly([TAISHIN, { id: 'c6', name: '好市多', issuer: '好市多', type: 'credit', statementDay: 5 }], '台新好市多聯名卡費');
  for (const [one, two, note] of [['國泰世華銀行', '合作金庫銀行', '國泰用合庫繳卡費'], ['中國信託銀行', '合作金庫銀行', '中信用合作金庫繳卡費'], ['陽信銀行', '台新銀行', '陽信用台新繳卡費'], ['匯豐銀行（台灣）', '台灣銀行', '匯豐銀行 台灣銀行代扣卡費']]) amountOnly([{ ...cube, issuer: one }, { ...TAISHIN, id: 'c6', name: '另一張', issuer: two }], note);
  for (const note of ['富邦信用卡費', '富邦商業銀行卡費']) {
    amountOnly([FUBON, hongkong], note);
    amountOnly([hongkong], note, undefined, [FUBON]);
    amountOnly([FUBON], note, undefined, [{ id: 'c8', name: '香港富邦', issuer: '' }]);
    for (const type of ['membership', 'debit']) assert.deepEqual(lacking([...bills(hongkong, but9), paid('2026-09-26', 700, note)], [hongkong, { ...FUBON, type }]), ['08：港富邦缺09', '09：港富邦缺09'], `另一家富邦的不是信用卡：${type}、${note}`);
    const gone = [...bills(hongkong, but9), ...bills({ ...FUBON, name: '台北富邦' }, but9), paid('2026-09-26', 700, note)];
    assert.deepEqual([lacking(gone, [hongkong]), stray(gone, [hongkong], '2026-09')], [[], [1, 700]], `另一家富邦的卡刪掉了：${note}`);
  }
  for (const [cards, named] of [[[hongkong], ['08：港富邦缺09', '09：港富邦缺09']], [[hongkong, FUBON], []]]) assert.deepEqual(lacking([...bills(hongkong, but9), paid('2026-09-26', 700, '信用卡款', { bank: '富邦銀行' })], cards), named, `從富邦的帳戶扣、沒寫是哪一家，登記了 ${cards.length} 家富邦的卡`);
  const byHand = { id: 'h', date: '2026-09-26', type: 'expense', category: '', amount: 700 };
  assert.deepEqual(stray([...bills(TAISHIN, all), { ...byHand, note: '跨行轉帳繳台新卡費' }], [TAISHIN], '2026-09'), [1, 700], '手動記的，寫了跨行也一樣');
  assert.deepEqual(stray([...bills(TAISHIN, all), { ...byHand, note: '跨行轉帳繳卡費' }], [TAISHIN], '2026-09'), [0, 0], '手動記的，沒寫是哪一家');
  for (const name of ['國泰航空聯名卡（台新）', '台新國泰世華聯名卡']) for (const note of ['台新卡費', '國泰世華信用卡費']) {
    const card = { id: 'c6', name, issuer: '', statementDay: 5 }, owed = due(card, '2026-09');
    assert.deepEqual([reads(card, note), stray([...bills(card, all), paid('2026-09-26', owed, note)], [card], '2026-09'), stray([...bills(card, all), paid('2026-09-26', 700, note)], [card], '2026-09')], [false, [0, 0], [1, 700]], `沒填發卡行、卡名寫到兩家：${name}、${note}`);
  }
});

test('清單上的字隨便湊：兩個字加「銀行」、一個字加「銀」，只有真的是一家名字或簡稱的才算在講銀行', () => {
  const chars = [...new Set(CARD_ISSUERS.map(each => each.name).join('').replace(/銀行|[（）]/g, ''))].filter(char => char !== '銀'), owed = due(TAISHIN, '2026-11');
  const taken = (note) => stray([...bills(TAISHIN, ['2026-11']), paid('2026-11-23', owed, note)], [TAISHIN])[0] > 0;   // 寫明是別家的，金額一樣也不算找到
  const short = CARD_ISSUERS.map(each => each.name.replace(/（.+）/, '').replace(/(國際|商業|儲蓄)*(銀行|商銀)$/, '')).filter(name => name.length === 2 && name !== '台新');
  assert.deepEqual(chars.flatMap(a => chars.map(b => a + b)).filter(pair => taken(`${pair}銀行信用卡費`)).sort(), [...short, '國泰', '世華', '國世', '中信', '合庫', '北富', '台企'].sort());
  assert.deepEqual(chars.filter(char => taken(`${char}銀信用卡費`)).sort(), [...'台土一彰華遠高企'].sort());
});

test('銀行沒寫是哪一家，當作銀行自己的卡', () => {
  for (const bank of ['國泰世華銀行', '國泰世華商業銀行', '國泰世華商業銀行股份有限公司', '國泰世華國際商銀']) for (const note of ['信用卡款', '自動轉帳扣繳信用卡款', '本行信用卡款', '其他行動支付信用卡費', '網銀繳信用卡費', '9月信用卡費', '台灣Pay信用卡費']) for (const issuer of [CATHAY.issuer, '國泰世華']) assert.equal(reads({ ...CATHAY, issuer }, note, { bank }), true, `${issuer}：${bank}：${note}`);
  for (const bank of ['合成銀行', '台新銀行']) assert.equal(reads(CATHAY, '信用卡款', { bank }), false, bank);
  for (const [issuer, bank, same] of [['第一銀行', '第一', true], ['台灣銀行', '台灣', true], ['HSBC 台灣', 'HSBC 台灣', true], ['台灣銀行', 'HSBC 台灣', false], ['匯豐銀行（台灣）', '匯豐銀行(HK)', false]]) assert.equal(reads({ ...CATHAY, issuer }, '信用卡款', { bank }), same, `${issuer}：${bank}`);
  for (const more of [{ summary: '跨行轉帳' }, { summary: '跨\u2F8F轉帳' }, { summary: '行動跨轉' }, { note: '繳他行信用卡費' }]) {
    assert.equal(reads(CATHAY, more.note ?? '信用卡費', { bank: CATHAY.issuer, ...more }), false, `轉到別家的，不是自己的卡：${JSON.stringify(more)}`);
    for (const [amount, missing] of [[due(TAISHIN, '2026-11'), 0], [700, 1]]) assert.deepEqual(stray([...bills(TAISHIN, all), paid('2026-11-23', amount, more.note ?? '信用卡費', { bank: '台新銀行', ...more })]), [missing, missing * amount], `只比金額：${amount}`);
  }
});

test('卡費找不找得到明細：從沒匯過帳單的卡找不到；那一期匯過、或跟印的應繳金額一樣就找得到，只繳一部分也算', () => {
  const mine = bills(TAISHIN, all), two = [paid('2026-11-26', 27000, '北富銀信用卡費'), paid('2026-11-02', 17000, '遠銀信用卡款')], owed = due(TAISHIN, '2026-11');
  assert.deepEqual(stray([...mine, paid('2026-11-23', owed, '台新卡費'), ...two]), [2, 44000]);
  assert.deepEqual(stray([...mine, ...two], undefined, '2026-10'), [0, 0], '只算那個月扣的');
  assert.deepEqual(stray([...mine, paid('2026-11-23', 5000, '台新卡費')]), [0, 0], '只繳一部分');
  assert.deepEqual(stray([...mine.map(t => t.stmtMonth === '2026-11' ? { ...t, stmtMonth: '2027-11' } : t), paid('2026-11-23', owed, '台新卡費')]), [0, 0], '那一期的年份讀錯了');
  assert.deepEqual(stray([...mine, paid('2026-11-23', owed, '信用卡款')]), [0, 0], '看不出哪一家，但金額一樣');
  assert.deepEqual(stray([...mine, paid('2026-11-23', owed - 70, '合成信用卡款')]), [1, owed - 70]);
  assert.deepEqual(stray([...bills(FUBON, ['2026-10']), paid('2026-11-12', due(FUBON, '2026-10'), '合成信用卡款')]), [0, 0], '繳的是上個月結帳的那一期');
  assert.deepEqual(stray([...bills(FUBON, ['2026-11']), paid('2026-11-23', due(FUBON, '2026-11'), '合成信用卡款')]), [0, 0], '繳的是這個月結帳的那一期');
  for (const period of ['2026-10', '2026-11']) assert.deepEqual(stray([...bills(FAR, [period]), paid('2026-11-23', 700, '遠銀卡費')], [{ ...FAR, statementDay: undefined }]), [0, 0], `沒登記結帳日的卡，兩期都算：${period}`);
  assert.deepEqual(stray([...bills(TAISHIN, all, { stmtDueAlt: 777 }), paid('2026-11-23', 777, '合成信用卡款')]), [0, 0], '帳單印的另一個應繳金額');
  assert.deepEqual(stray([...mine, paid('2026-11-23', 5000, '台新卡費')], []), [0, 0], '卡片刪掉了，明細還在帳上');
  assert.deepEqual(stray([...bills(TAISHIN, upTo('2026-10')), ...bills(FUBON, all), paid('2026-11-02', 700, '台新卡費'), paid('2026-11-23', 700, '北富銀信用卡費')], []), [0, 0], '刪掉兩張：各是各的；不知道哪天結帳，前一期的也算');
});

test('寫明是別家的卡費，金額剛好跟這張一樣也不算找到，漏匯的照樣標；看不出是哪一家的卡、字裡也寫到的別家，照樣比金額', () => {
  const mine = bills(TAISHIN, all);
  // 這一期的應繳、前一期的應繳、下一期先刷的 7,000
  for (const [date, amount] of [['2026-11-23', due(TAISHIN, '2026-11')], ['2026-11-23', due(TAISHIN, '2026-10')], ['2026-11-12', 7000]]) {
    for (const note of ['北富銀信用卡費', '國泰世華信用卡款', '台銀信用卡費']) assert.deepEqual(stray([...mine, paid(date, amount, note)]), [1, amount], `${note} ${amount}`);
    for (const note of ['合成信用卡款', '國泰世華扣台新卡費', '台新扣國泰世華卡費']) assert.deepEqual(stray([...mine, paid(date, amount, note)]), [0, 0], `${note} ${amount}`);
    assert.deepEqual(stray([...mine, paid(date, amount, '美國運通信用卡費', { bank: '台新銀行' })], [TAISHIN, { id: 'c6', name: '白金', issuer: '美國運通' }]), [1, amount], `登記著、從沒匯過帳單的那張 ${amount}`);
    for (const issuer of ['美國運通', '京城銀行', '高雄第三信用合作社']) for (const note of ['台新銀行信用卡費', '北富銀信用卡費']) { const card = { ...TAISHIN, name: '卡', issuer }; assert.deepEqual(stray([...bills(card, all), paid(date, amount, note)], [card]), [1, amount], `自己打的發卡行、看得出是別家：${issuer}、${note} ${amount}`); }
    for (const [name, issuer] of [['樂家卡', ''], ['美國運通白金卡', ''], ['卡', 'HSBC'], ['卡', 'HSBC銀行'], ['卡', '新光三越'], ['卡', '國泰世華聯名'], ['卡', '中國信託銀行 CTBC'], ['卡', '匯豐銀行(HK)'], ['卡', '好市多'], ['卡', '長榮航空'], ['卡', '遠商銀']]) { const card = { ...TAISHIN, name, issuer }; assert.deepEqual(stray([...bills(card, all), paid(date, amount, '北富銀信用卡費')], [card]), [0, 0], `看不出是哪一家的卡：${name}、${issuer} ${amount}`); }
  }
  for (const [issuer, note] of [['台北富邦銀行', '聯邦銀行信用卡費'], ['台灣企銀', '台灣銀行信用卡費'], ['中國信託銀行', '委託扣繳台新卡費'], ['中國信託銀行', '委託銀行代繳台新卡費']]) assert.deepEqual(stray([...bills(FUBON, all), paid('2026-11-23', due(FUBON, '2026-11'), note)], [{ ...FUBON, issuer }]), [1, due(FUBON, '2026-11')], `${note}：跟${issuer}只是有幾個字一樣`);
  assert.deepEqual(stray([...bills(FUBON, all), paid('2026-11-23', due(FUBON, '2026-11'), '北富銀扣國泰世華卡費')], [{ ...FUBON, issuer: '富邦' }]), [0, 0], '分不出是哪一家富邦的，寫到其中一家就比');
  for (const [issuer, bank] of [['台灣企銀', '台灣銀行'], ['富邦銀行（香港）', '台北富邦銀行']]) assert.deepEqual(stray([...bills(FUBON, all), paid('2026-11-23', due(FUBON, '2026-11'), `${bank}信用卡費`, { summary: `${bank}轉帳` })], [{ ...FUBON, issuer }]), [1, due(FUBON, '2026-11')], `摘要和備註都寫${bank}，不是${issuer}`);
  const owed = due(TAISHIN, '2026-09'), parts = [paid('2026-09-10', 10000, '台新卡費'), paid('2026-09-20', owed - 10000, '台新卡費')], rows = [...mine, ...bills(FUBON, but9), ...parts, paid('2026-09-23', owed, '北富銀信用卡費')];
  assert.deepEqual([lacking(rows), stray(rows, undefined, '2026-09')], [['08：富邦缺09', '09：富邦缺09'], [1, owed]], '台新那期分兩次繳清，跟富邦漏匯的那期剛好同一個金額');
});

test('每期都繳一樣的錢：一份帳單的應繳金額只抵一筆，漏匯的那一期才看得出來', () => {
  const same = { stmtDue: 21000 }, pay = (note, days) => days.map(date => paid(date, 21000, note)), months = (transactions, cards) => range('2026-07', '2026-12').filter(month => stray(transactions, cards, month)[0]);
  const days = ['2026-07-23', '2026-08-23', '2026-09-23', '2026-10-23', '2026-11-23'];
  assert.deepEqual(lacking([...bills(TAISHIN, but9, same), ...rent(MONTHS), ...pay('台新卡費', days)]), ['08：台新缺09', '09：台新缺09']);
  for (const note of ['台新卡費', '合成信用卡款']) for (const order of [days, [...days].reverse()]) assert.deepEqual(months([...bills(TAISHIN, but9, same), ...pay(note, order)]), ['2026-09'], note);
  assert.deepEqual(months([...bills(TAISHIN, all, same), ...bills(FUBON, but9, same), ...pay('台新卡費', days), ...pay('北富銀信用卡費', days)]), ['2026-09'], '認得出是哪張卡的先對，不會拿走別張的');
  const mate = { ...FUBON, id: 'c4' }, both = [FUBON, mate];
  assert.deepEqual(stray([...both.flatMap(card => bills(card, ['2026-11'])), ...both.map(card => paid(`2026-11-2${card.id[1]}`, due(card, '2026-11'), '合成信用卡款'))], both), [0, 0], '同一家、同一天結帳，但各有一份帳單');
  const late = { ...TAISHIN, statementDay: 25 }, plain = { ...TAISHIN, statementDay: undefined };
  for (const card of [late, plain]) assert.deepEqual(months([...bills(late, upTo('2026-11'), same), ...pay('合成信用卡款', ['2026-07-10', '2026-08-10', '2026-09-10', '2026-10-10', '2026-11-10', '2026-12-10'])], [card]), [], '每一筆都有自己的那一期');
});

test('兩張卡剛好同額：哪一筆找得到明細，不看哪一份帳單先匯、哪一筆先記', () => {
  const same = (card, periods) => bills(card, periods, { stmtDue: 27000 }), away = (date) => paid(date, 27000, '跨行轉帳 信用卡費'), named = paid('2026-11-23', 27000, '台新信用卡費');
  const both = (rows, cards) => ['2026-10', '2026-11'].map(month => stray(rows, cards, month)), orders = (...lists) => lists.flatMap((_, i) => [[...lists.slice(i), ...lists.slice(0, i)], [...lists.slice(i), ...lists.slice(0, i)].reverse()]).map(each => each.flat());
  // 10 月那筆抵台新、富邦都行；11 月那筆寫明是台新的，只有台新 10 月那份抵得了
  for (const rows of orders(same(TAISHIN, ['2026-10']), same(FUBON, ['2026-10']), [away('2026-10-23')], [named])) assert.deepEqual(both(rows), [[0, 0], [0, 0]], '兩筆各有一份');
  for (const rows of orders(same(TAISHIN, ['2026-10']), same(FUBON, ['2026-10']), same(FAR, ['2026-10']), [away('2026-10-23'), away('2026-10-24')], [named])) assert.deepEqual(both(rows), [[0, 0], [0, 0]], '要換兩次');
  for (const rows of orders(same(TAISHIN, ['2026-10']), [away('2026-10-23')], [named])) assert.deepEqual(both(rows), [[0, 0], [1, 27000]], '只有一份：日期早的先');
  for (const rows of orders(same(TAISHIN, ['2026-10']), [away('2026-11-23')], [named])) assert.deepEqual([both(rows), lacking([...rows, ...bills(FUBON, upTo('2026-11'))])], [[[0, 0], [1, 27000]], ['10：台新→10-05', '11：台新→10-05、富邦→11-08']], '同一天：寫了是哪一家的先');
  // 台新漏匯 11 月那期，只剩 10 月那份抵得了：寫明台新的沒抵到，才說它缺
  const spare = [...bills(TAISHIN, all.filter(period => !['2026-10', '2026-11'].includes(period))), ...same(TAISHIN, ['2026-10'])], lost = ['10：台新缺11', '11：台新缺11'];
  for (const rows of orders(spare, [paid('2026-11-23', 27000, '他行 信用卡費')], [named])) assert.deepEqual([stray(rows), lacking(rows)], [[1, 27000], []], '同一天：寫了是哪一家的先，那張卡就不缺');
  for (const rows of orders(spare, [away('2026-11-20')], [named])) assert.deepEqual([stray(rows), lacking(rows)], [[1, 27000], lost], '不同天：早的先，有沒有寫是哪一家都一樣');
  // 日子也一樣、都寫了是哪一家（或都沒寫）：抵到的是哪一筆，不看先記哪一筆
  const shop = { ...FAR, issuer: '', name: '樂家卡' }, two = { stmtDue: 27000, stmtDueAlt: 7700 }, cards = [TAISHIN, FUBON, shop], base = [...bills(TAISHIN, but9), ...bills(FUBON, but9), ...bills(shop, ['2026-09'], two)];
  for (const [what, one, other] of [['寫的不一樣', ['台新卡費'], ['北富銀卡費']], ['從不同銀行扣', ['信用卡費', { bank: '台新銀行' }], ['信用卡費', { bank: '台北富邦銀行' }]], ['金額不一樣', ['台新卡費'], ['台新卡費', {}, 7700]]]) {
    const pays = [one, other].map(([note, more, amount = 27000]) => paid('2026-09-26', amount, note, more)), look = (list) => [lacking([...base, ...list], cards), stray([...base, ...list], cards, '2026-09')];
    assert.equal(look(pays)[1][0], 1, what);
    assert.deepEqual(look([...pays].reverse()), look(pays), what);
  }
  // 每期都繳一樣的錢、又看不出是哪一家：漏匯的那一期照樣看得出來，不會一筆推一筆，全推成晚一個月才繳
  const monthly = range('2026-06', '2026-12').map(month => away(`${month}-23`));
  for (const rows of orders(same(TAISHIN, but9), monthly)) assert.deepEqual(range('2026-06', '2026-12').filter(month => stray(rows, undefined, month)[0]), ['2026-09']);
});

test('明細和扣款的先後怎麼換，結果都一樣：缺哪幾張、寫哪個名字、照什麼順序、幾筆找不到', () => {
  const mate = { ...TAISHIN, id: 'c4', name: '台新二' }, shop = { id: 'c6', name: '樂家卡', issuer: '', statementDay: 20 }, cards = [TAISHIN, mate, FUBON, FAR, shop], same = { stmtDue: 27000 };
  const fees = ['2026-06', '2026-09', '2026-10', '2026-11'].flatMap(month => ['遠銀信用卡費', '北富銀信用卡費', '跨行轉帳 信用卡費', '台新信用卡費', '合成信用卡費'].flatMap(note => [27000, 700].map(amount => paid(`${month}-26`, amount, note))));
  const rows = [...bills(FAR, but9, same), ...bills(TAISHIN, upTo('2026-11')), ...bills(mate, upTo('2026-11'), same), ...bills(FUBON, upTo('2026-10'), same), ...bills(shop, but9, same), ...rent(upTo('2026-10')), ...fees];
  const want = [['08：遠銀缺09', '09：遠銀缺09', '10：富邦→10-08', '11：台新→11-05、富邦→10-08'], [[2, 1400], [0, 0], [0, 0], [3, 2100], [3, 28400], [5, 56100]]];
  const mixed = (/** @type {number} */ step) => rows.map((t, i) => [(i * step) % 103, i, t]).sort((a, b) => a[0] - b[0] || b[1] - a[1]).map(each => each[2]);
  for (const list of [rows, [...rows].reverse(), ...[2, 7, 37, 77, 101].map(mixed)]) assert.deepEqual([lacking(list, cards), MONTHS.map(month => stray(list, cards, month))], want);
  const gone = [...bills({ ...TAISHIN, name: '樂家卡' }, ['2026-10']), ...bills({ ...TAISHIN, name: '台新舊卡' }, ['2026-11'])], owed = due(TAISHIN, '2026-11');
  for (const list of [gone, [...gone].reverse()]) assert.deepEqual(stray([...list, paid('2026-11-23', owed, '北富銀信用卡費')], []), [1, owed], '刪掉的卡改過名字，有一個看得出是台新的');
});

test('標了外幣的不算台幣的卡費：不列進找不到明細的，也不拿來抵台幣的帳單、不說哪張卡缺', () => {
  const pay = (date, amount, currency, note = '合成信用卡款') => paid(date, amount, note, { currency }), owed = due(TAISHIN, '2026-11');
  assert.deepEqual(stray([pay('2026-11-23', 700, 'USD'), pay('2026-11-24', 700, 'TWD'), pay('2026-11-25', 700, 'twd'), pay('2026-11-26', 700, ''), pay('2026-11-27', 700, undefined)], []), [4, 2800]);
  assert.deepEqual(stray([...bills(TAISHIN, all), pay('2026-11-20', owed, 'USD'), pay('2026-11-23', owed)]), [0, 0], '數字一樣，不是同一筆錢');
  assert.deepEqual([undefined, 'USD'].map(currency => lacking([...bills(TAISHIN, but9), pay('2026-09-26', 700, currency, '台新卡費')])), [['08：台新缺09', '09：台新缺09'], []]);
  const abroad = [...bills(TAISHIN, but9), ...bills(TAISHIN, ['2026-09'], { currency: 'USD' })];
  assert.deepEqual([lacking([...abroad, pay('2026-09-26', 700, 'TWD', '台新卡費')]), stray([...abroad, pay('2026-09-26', due(TAISHIN, '2026-09'))], undefined, '2026-09')], [[], [0, 0]], '那一期只刷了外幣：帳單一樣匯過，印的應繳照樣抵');
});

test('找不到明細的卡費看的是沒有分類的支出，不看字；刷卡明細、刷金融卡的、退回來的、標了一次性的、已經給了分類的都不算', () => {
  const pay = paid('2026-11-23', 21700, '合成信用卡費'), noText = { bankSummary: undefined, bankNote: undefined };
  for (const change of [{ category: '' }, { category: ' ' }, { bankSummary: '合成扣款', bankNote: '玉山卡' }, { bankSummary: 'AUTOPAY', bankNote: '' }, { ...noText, bankRef: undefined, summary: '刷卡消費' }]) assert.deepEqual(stray([{ ...pay, ...change }], []), [1, 21700], `${JSON.stringify(change)}（最後一種是手動記的，摘要是他自己寫的字）`);
  for (const change of [{ amount: 0 }, { ledger: 'card' }, { type: 'income' }, { amount: -21700 }, { oneOff: true }, { category: '生活' }, { date: '2026-11-31' }, { bankSummary: '刷卡消費', bankNote: '合成店家' }, { bankSummary: '刷卡消費', bankNote: '合成店家', summary: '買菜' }, { ...noText, bankRef: pay.bankRef.replace('|轉帳|', '|刷卡消費|') }, { ...noText, bankRef: undefined, bankKey: '刷卡消費|合成店家' }, { ...noText, bankRef: undefined, note: '刷卡消費・合成店家' }]) assert.deepEqual(stray([{ ...pay, ...change }], []), [0, 0], JSON.stringify(change));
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
  const rows = [{ ...swipe, id: 'x', date: '2026-1x-07', stmtRef: 'c1|2026-1x-07|7000|合成店家' }, { ...swipe, stmtMonth: '2026-11x' }, ...change(['stmtRef', 'account', 'category', 'summary', 'note', 'stmtMonth', 'date'], words, swipe, pay, byHand), ...change(['amount', 'stmtDue', 'bankNote', 'bankRef'], odd, swipe, pay), ...change(['type', 'source', 'ledger', 'bankBatch', 'oneOff', 'id'], words, swipe, pay, byHand), ...change(['currency'], words, ...[swipe, pay, byHand].flatMap(t => [t, { ...t, id: `${t.id}空`, date: '' }]))];
  const cards = [...change(['name', 'issuer', 'issuerId', 'type'], words, TAISHIN), ...change(['statementDay'], odd, TAISHIN), ...words.map(id => ({ ...TAISHIN, id })), null];
  const db = { cards, transactions: [...rows, ...cards.filter(card => typeof card?.id === 'string').flatMap(card => bills({ ...TAISHIN, id: card.id }, ['2026-11']))] };
  assert.doesNotThrow(() => { missingBills(db, MONTHS, '2026-12'); strayCardPayments(db, '2026-11', '2026-12'); });
  assert.deepEqual([[...missingBills({}, MONTHS, '2026-12')], [...missingBills({}, [], '2026-12')], strayCardPayments({}, '', '2026-12')], [[], [], { count: 0, total: 0 }]);
  assert.deepEqual(stray([{ ...pay, category: { toString: null } }], []), [0, 0], '分類寫了東西，只是讀不出來');
  const loose = bills(FUBON, upTo('2026-10')).map(t => ({ ...t, stmtRef: undefined }));   // 看不出是哪張卡的明細，不可以算給編號壞掉的那張
  assert.deepEqual(lacking([...bills(TAISHIN, upTo('2026-11')), ...loose], [TAISHIN, ...words.map(id => ({ ...FUBON, id }))]), ['11：台新→11-05']);
});
