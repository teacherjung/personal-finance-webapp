// @ts-check
// 匯入對帳單時，先問「這是不是你登記過的帳戶」（lib/services/account-questions.js、public/modules/bank-account-questions.js）。
// 這支守三件事：①哪些帳戶會被拿來問、哪些不會；②回答之後帳本變成什麼樣子（真的走 HTTP 匯入，不只叫純函式）；
// ③畫面沒選完不能按、選了之後下面的字跟著改口。
// 本支不守：確認鈕真的把回答送出去（題在 test/cashflow-reload.test.js）、長什麼樣子（用眼睛看）。
// 帳號、店名、金額都是假的。每一題自己種帳本，不吃別題留下的狀態（鐵則 9③）。
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { rmSync } from 'node:fs';
import { once } from 'node:events';
import { JSDOM } from 'jsdom';

// 必須在 import server.js「之前」設好（store.js 在載入時就決定檔案路徑）
const TEST_STORE = join(tmpdir(), `finance-test-account-questions-${process.pid}.db`);
process.env.STORE_FILE = TEST_STORE;

const { app } = await import('../server.js');
const { getDb, saveDb } = await import('../lib/repo.js');
const { issueAiTicket } = await import('../lib/ai-confirm-ticket.js');
const { accountQuestions, accountLinks } = await import('../lib/services/account-questions.js');
const { applyBalancesToDb, previewBalancesForDb, applyOptsFromBody } = await import('../lib/services/bank-import.js');
const { accountQuestionsHtml, accountCountText, wireAccountQuestions } = await import('../public/modules/bank-account-questions.js');
const { bankApplyDoneText } = await import('../public/modules/cashflow-model.js');
const server = app.listen(0, '127.0.0.1');
await once(server, 'listening');
const base = `http://127.0.0.1:${/** @type {any} */ (server.address()).port}/api`;

after(() => {
  server.close();
  for (const suf of ['', '.bak', '.pre-ledger-migration.bak', '-wal', '-shm']) { try { rmSync(TEST_STORE + suf); } catch { /* 可能不存在 */ } }
});

const MASK = '900100****3301', REF = '2026-11-30';
/** 自己登記、沒填帳號的帳戶 @param {any} [more] */
const mine = (more = {}) => ({ id: 'mine', name: '薪轉戶', type: 'cash', class: '現金', currency: 'TWD', balance: 420000, ...more });
/** 對帳單的一列活存 @param {any} [more] */
const demand = (more = {}) => ({ suffix: '3301', masked: MASK, balance: 407000, currency: 'TWD', label: '新臺幣活存', note: '', kind: 'demand', period: '', ...more });
/** 對帳單的一張定存 @param {number} balance @param {string} [period] */
const time = (balance, period = '2026/07/07~2027/07/07') => demand({ balance, label: '新臺幣定存', kind: 'time', period });
const THREE = () => [time(270000), time(170000), time(60000)];
/** @param {any[]} accounts @param {any} [more] @returns {any} */
const statement = (accounts, more = {}) => ({ bank: '台新', referenceDate: REF, accounts, accountCurrency: { [MASK]: 'TWD' }, transactions: [], ...more });
/** 這份帳本遇到這份對帳單，會問什麼 @param {any[]} accounts @param {any[]} rows @param {any} [more] @returns {any[]} */
const asked = (accounts, rows, more) => previewBalancesForDb({ accounts, transactions: [], settings: {} }, statement(rows, more)).questions;
const names = (/** @type {any} */ q) => q.choices.map((/** @type {any} */ c) => c.name);

// ---- 拿誰來問 ----

test('沒填帳號的現金帳戶才問；有帳號、別家銀行、別種幣別、不是現金、IB 現金、自動建的定存都不問', () => {
  assert.deepEqual(asked([mine()], [demand()]).map(names), [['薪轉戶']], '前提：沒填帳號的真的會問');
  for (const [why, more] of /** @type {[string, any][]} */ ([
    ['填了別的帳號', { accountNo: '900200****7702' }], ['記著是別家銀行', { bank: '國泰世華銀行' }], ['美元', { currency: 'USD' }],
    ['不是現金帳戶', { type: 'other' }], ['IB 的現金', { ibCashCur: 'TWD' }], ['自動建的定存', { cdKey: 'x|3301|TWD|2026/01/01~2026/07/01|7|1' }],
  ])) assert.deepEqual(asked([mine(more)], [demand()]), [], why);
  assert.deepEqual(asked([mine({ bank: '台新國際商業銀行' })], [demand()]).map(names), [['薪轉戶']], '同一家銀行的另一種寫法還是要問');
});

test('對帳單自己認得出來的帳戶不問；認不出是哪一顆的、讀不到參考日（餘額不更新）的也不問', () => {
  const known = mine({ id: 'known', name: '台新活存', accountNo: MASK, bank: '台新' });
  assert.deepEqual(asked([known, mine()], [demand()]), [], '帳號對得上，就是它');
  assert.deepEqual(asked([mine()], [demand()], { referenceDate: null }), [], '這次不會新建帳戶，沒有東西要問');
  const twice = { accountCurrency: { [MASK]: 'TWD', '****3301': 'TWD' } }, rows = [demand(), demand({ masked: '****3301', suffixOnly: true })];
  const unsure = previewBalancesForDb({ accounts: [mine()], transactions: [], settings: {} }, statement(rows, twice));
  assert.deepEqual([unsure.rows.map(r => r.action), unsure.questions.map(q => q.at)], [['create', 'ambiguous'], [[0]]], '只印末四碼的那一列分不出是誰，這次不動它，問了也不會照做');
});

test('活存：好幾個可能的都列出來，金額最接近的排前面；只說是定存的不列', () => {
  const [q] = asked([mine({ id: 'far', name: '備用', balance: 70000 }), mine(), mine({ id: 'cd', name: '台新定存', balance: 407000 }),
    mine({ id: 'both', name: '台新活存加定存', balance: 700000 })], [demand()]);
  assert.deepEqual(names(q), ['薪轉戶', '台新活存加定存', '備用']);
  assert.deepEqual([q.at, q.time, q.total, q.suffix, q.label], [[0], false, 407000, '3301', '新臺幣活存']);
});

test('定存：一張剛好等於登記的金額就單獨問；剩下的整批問一次', () => {
  const one = asked([mine({ name: '七月那張', balance: 170000 }), mine({ id: 'sum', name: '另外兩張', balance: 330000 })], THREE());
  assert.deepEqual(one.map(q => [q.at, names(q), q.total]), [[[1], ['七月那張'], 170000], [[0, 2], ['另外兩張'], 330000]]);
  const all = asked([mine({ name: '定期存款', balance: 510000 })], THREE());
  assert.deepEqual(all.map(q => [q.at, names(q), q.total]), [[[0, 1, 2], ['定期存款'], 500000]], '金額差一點，名稱說是定期也要問');
});

test('定存：一個帳戶只問一次；兩張一樣的金額只有一張配得到它，配走了也不再出現在整批那一題', () => {
  const at = (/** @type {any[]} */ accounts, /** @type {any[]} */ rows) => asked(accounts, rows).map(q => [q.at, names(q)]);
  const twins = () => [time(70000), time(70000, '2026/08/07~2027/08/07')];
  assert.deepEqual(at([mine({ name: '七月那張', balance: 70000 })], twins()), [[[0], ['七月那張']]]);
  assert.deepEqual(at([mine({ name: '七月那張', balance: 70000 }), mine({ id: 'b', name: '八月那張', balance: 70000 })], twins()), [[[0], ['七月那張']], [[1], ['八月那張']]]);
  assert.deepEqual(at([mine({ name: '台新定存', balance: 170000 })], THREE()), [[[1], ['台新定存']]], '名稱說是定存，也不可以在剩下兩張那一題再問一次');
});

test('定存：名稱沒說是定存、金額也對不上的帳戶不問，不然每多一張定存就會問一次；類別說是定存、幣別一樣的才問', () => {
  assert.deepEqual(asked([mine()], THREE()), []);
  assert.deepEqual(asked([mine({ class: '定存' })], THREE()).map(names), [['薪轉戶']]);
  assert.deepEqual(asked([mine({ class: '定存', currency: 'USD' })], THREE()), [], '美元的定存不會是台幣這幾張');
});

test('登記的餘額比對帳單新（或同一天），要註明對帳單不會蓋掉它', () => {
  const keep = (/** @type {any} */ asOf, /** @type {any[]} */ rows = [demand()], more = {}) => asked([mine({ balanceAsOf: asOf, ...more })], rows)[0].choices[0].keep;
  assert.deepEqual([keep('2026-12-07'), keep(REF), keep('2026-11-07'), keep(undefined)], [true, true, false, false]);
  assert.equal(keep('2026-12-07', [demand({ balance: 420000 })]), true, '金額一樣也照登記的：匯入時不會動到它，先說「更新」就跟結果不一樣');
  const deposits = (/** @type {any} */ asOf, /** @type {number} */ balance) => keep(asOf, THREE(), { name: '台新定存', balance });
  assert.deepEqual([deposits('2026-12-07', 510000), deposits(REF, 510000), deposits('2026-11-07', 510000), deposits(undefined, 510000)], [true, true, false, false], '好幾張定存也是同一把尺');
  assert.equal(deposits('2026-12-07', 500000), false, '加起來一樣多：換成分開記，總數不變');
});

// ---- 回答對不對得上 ----

test('每一題都要回答；選的要在選項裡；同一個帳戶只能選一次', () => {
  const two = accountQuestions([mine(), mine({ id: 'b', name: '備用' })], [{ at: 0, pa: demand(), time: false, name: '台新 3301' },
    { at: 1, pa: demand({ suffix: '7702', masked: '900100****7702' }), time: false, name: '台新 7702' }], '台新', REF);
  assert.equal(two.length, 2, '前提：真的有兩題');
  const said = (/** @type {any} */ a, /** @type {any} */ b) => [{ at: [0], id: a }, { at: [1], id: b }];
  assert.deepEqual([...accountLinks(two, said('mine', 'b')).own], [[0, 'mine'], [1, 'b']]);
  assert.deepEqual([...accountLinks(two, said(null, 'mine')).own], [[1, 'mine']], '都不是＝照舊新建');
  for (const [why, answers] of /** @type {[string, any][]} */ ([
    ['只回答一題', [{ at: [0], id: 'mine' }]], ['同一個選兩次', said('mine', 'mine')], ['選了不在選項裡的', said('nobody', null)],
    ['沒有說選哪個', [{ at: [0] }, { at: [1], id: null }]], ['位置對不上', [{ at: [0], id: null }, { at: [7], id: null }]], ['多回答一題', [...said(null, null), { at: [2], id: null }]],
  ])) assert.throws(() => accountLinks(two, answers), (/** @type {any} */ e) => e.status === 409 && /跟預覽的時候不一樣/.test(e.message), why);
  for (const nothing of [undefined, null, [], 'x', { at: [0] }]) {
    assert.throws(() => accountLinks(two, nothing), (/** @type {any} */ e) => e.status === 409 && /有帳戶要先問過你/.test(e.message), '沒有回答＝不可以照舊新建');
  }
  assert.throws(() => accountLinks([], [{ at: [0], id: 'mine' }]), /跟預覽的時候不一樣/, '現在沒有要問的，回答就是舊的');
  const deposits = asked([mine({ name: '台新定存' })], THREE());
  assert.deepEqual([...accountLinks(deposits, [{ at: [0, 1, 2], id: 'mine' }]).gone], [['mine', [0, 1, 2]]]);
  for (const at of [[0, 1], [0, 2, 1], [0, 1, 7], [0, 1, 2, 3]]) assert.throws(() => accountLinks(deposits, [{ at, id: 'mine' }]), /跟預覽的時候不一樣/, '回答的是別的幾張');
  assert.deepEqual(accountLinks([], []), { own: new Map(), gone: new Map(), stay: new Set() });
});

test('回答從請求裡拿：不是一串就當作沒回答', () => {
  const answers = [{ at: [0], id: null }];
  assert.deepEqual(applyOptsFromBody({ accountAnswers: answers }).accountAnswers, answers);
  for (const junk of [undefined, null, 'x', 7, {}]) assert.deepEqual(applyOptsFromBody({ accountAnswers: junk }).accountAnswers, []);
});

// ---- 回答之後，帳本變成什麼樣子（真的 HTTP；憑票走 AI 那條路，不用真的帳單檔） ----

const TX = [
  { acctSuffix: '3301', acctMasked: MASK, date: '2026-11-07', summary: '薪資', direction: 'in', amount: 77000, balance: 470000, note: '合成薪水' },
  { acctSuffix: '3301', acctMasked: MASK, date: '2026-11-17', summary: '轉帳', direction: 'out', amount: 63000, balance: 407000, note: '合成房租' },
];
/** 種好帳戶、送一次匯入 @param {any[]} accounts @param {any[]} rows @param {any} accountAnswers @param {any} [more] */
async function send(accounts, rows, accountAnswers, more = {}) {
  const db = await getDb();
  db.accounts = structuredClone(accounts); db.transactions = [];
  await saveDb(db);
  const aiTicket = issueAiTicket({ parsed: statement(rows, { transactions: structuredClone(TX), ...more }), aiModel: 'claude-haiku-4-5-20251001' });
  const res = await fetch(`${base}/bank-statement/apply`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ useAi: true, aiTicket, accountAnswers }) });
  return { status: res.status, body: await res.json(), db: await getDb() };
}
const sum = (/** @type {any[]} */ accounts) => accounts.reduce((n, a) => n + a.balance, 0);

test('匯入｜選「是，同一個」：更新原本那個帳戶，不新建；名稱照舊，帳號記下來，下一期不用再問', async () => {
  const { status, body, db } = await send([mine()], [demand()], [{ at: [0], id: 'mine' }]);
  assert.equal(status, 200, JSON.stringify(body));
  assert.equal(db.accounts.length, 1, '同一筆錢不可以變成兩個帳戶');
  const [acc] = db.accounts;
  assert.deepEqual([acc.id, acc.name, acc.balance, acc.balanceAsOf, acc.accountNo, acc.bank], ['mine', '薪轉戶', 407000, REF, MASK, '台新']);
  assert.deepEqual([body.updated, body.created], [1, 0]);
  assert.deepEqual(db.transactions.map((/** @type {any} */ t) => t.account), ['薪轉戶', '薪轉戶'], '這一批交易掛在原本那個帳戶底下');
  assert.deepEqual(asked(db.accounts, [demand({ balance: 370000 })], { referenceDate: '2026-12-31' }), [], '下一期認得它');
});

test('匯入｜選「不是」：另外新建，原本的一個字都不動', async () => {
  const { status, db } = await send([mine()], [demand()], [{ at: [0], id: null }]);
  assert.equal(status, 200);
  assert.equal(db.accounts.length, 2);
  assert.deepEqual(db.accounts.find((/** @type {any} */ a) => a.id === 'mine'), mine());
  assert.equal(sum(db.accounts), 827000);
});

test('匯入｜登記的餘額比較新：認得帳號，餘額照你填的', async () => {
  const { db } = await send([mine({ balanceAsOf: '2026-12-07', balanceSource: 'manual' })], [demand()], [{ at: [0], id: 'mine' }]);
  assert.equal(db.accounts.length, 1);
  assert.deepEqual([db.accounts[0].balance, db.accounts[0].balanceAsOf, db.accounts[0].accountNo], [420000, '2026-12-07', MASK]);
});

test('匯入｜好幾張定存選「是，同一筆錢」：分開記，拿掉原本那一筆，類別跟著原本的', async () => {
  const { status, body, db } = await send([mine({ name: '台新定存', balance: 510000, class: '備用金' }), mine({ id: 'other', name: '別的', balance: 7, accountNo: '900200****7702' })],
    [demand(), ...THREE()], [{ at: [1, 2, 3], id: 'mine' }]);
  assert.equal(status, 200, JSON.stringify(body));
  assert.equal(db.accounts.some((/** @type {any} */ a) => a.id === 'mine'), false, '留著原本那筆，同一筆錢就算兩次');
  const deposits = db.accounts.filter((/** @type {any} */ a) => a.cdKey);
  assert.deepEqual(deposits.map((/** @type {any} */ a) => [a.balance, a.class]), [[270000, '備用金'], [170000, '備用金'], [60000, '備用金']]);
  assert.equal(sum(db.accounts), 407000 + 500000 + 7, '活存、三張定存、不相干的那個');
  assert.equal(db.accounts.find((/** @type {any} */ a) => a.balance === 407000).class, '現金', '活存那一列不跟著改類別');
  assert.match(bankApplyDoneText(body, body.transactions), /^帳戶：更新 0、新建 4、拿掉「台新定存」（換成分開記的 3 張定存）；交易：匯入 2/, '拿掉了什麼要說出來');
});

test('匯入｜好幾張定存選「是，同一筆錢」，但登記的比較新：先照登記的，這幾張不建；換比較新的對帳單來，再問、再換', async () => {
  const typed = mine({ name: '台新定存', balance: 510000, balanceAsOf: '2026-12-07', balanceSource: 'manual' });
  const { status, body, db } = await send([typed], [demand(), ...THREE()], [{ at: [1, 2, 3], id: 'mine' }]);
  assert.equal(status, 200, JSON.stringify(body));
  assert.deepEqual(db.accounts.find((/** @type {any} */ a) => a.id === 'mine'), typed, '他填的比較新，一個字都不動');
  assert.equal(sum(db.accounts), 407000 + 510000, '這幾張也建出來，就算兩次');
  assert.match(bankApplyDoneText(body, body.transactions), /^帳戶：更新 0、新建 1、跳過 3；/);
  const later = { referenceDate: '2026-12-31' }, [again] = previewBalancesForDb(db, statement([demand(), ...THREE()], later)).questions;
  assert.deepEqual([again.at, names(again), again.choices[0].keep], [[1, 2, 3], ['台新定存'], false]);
  applyBalancesToDb(db, statement([demand(), ...THREE()], later), { links: accountLinks([again], [{ at: [1, 2, 3], id: 'mine' }]) });
  assert.equal(sum(db.accounts), 407000 + 500000);
});

test('匯入｜一張定存選「是，同一個」：變成那一張，下一期靠起迄日認得它', async () => {
  const { status, body, db } = await send([mine({ name: '七月那張', balance: 170000 })], [time(170000)], [{ at: [0], id: 'mine' }]);
  assert.equal(status, 200, JSON.stringify(body));
  assert.equal(db.accounts.length, 1);
  const [acc] = db.accounts;
  assert.deepEqual([acc.id, acc.name, acc.balance], ['mine', '七月那張', 170000]);
  assert.ok(acc.cdKey, '沒記下是哪一張，下一期又會新建一個');
  assert.deepEqual(asked(db.accounts, [time(170000)], { referenceDate: '2026-12-31' }), []);
});

test('匯入｜只看得到末四碼的對帳單：記下這個帳號是不完整的，之後拿到完整的才會補上', () => {
  const only = { accountCurrency: { '****3301': 'TWD' } };
  const db = { accounts: [mine()], transactions: [], settings: {} }, parsed = statement([demand({ masked: '****3301', suffixOnly: true })], only);
  const links = accountLinks(previewBalancesForDb(db, parsed).questions, [{ at: [0], id: 'mine' }]);
  applyBalancesToDb(db, parsed, { links });
  assert.deepEqual(db.accounts.map((/** @type {any} */ a) => [a.id, a.accountNo, a.accountNoSuffixOnly]), [['mine', '****3301', true]]);
  const newer = { accounts: [mine({ balanceAsOf: '2026-12-07' })], transactions: [], settings: {} };
  applyBalancesToDb(newer, parsed, { links });
  assert.deepEqual(newer.accounts.map((/** @type {any} */ a) => [a.balance, a.accountNo, a.accountNoSuffixOnly]), [[420000, '****3301', true]], '餘額照登記的那條路也要記');
  assert.deepEqual(asked(db.accounts, [demand({ masked: '****3301', suffixOnly: true })], { ...only, referenceDate: '2026-12-31' }), []);
});

test('匯入｜沒有回答、或帳戶跟預覽時不一樣：說明原因，帳戶和交易都不動', async () => {
  for (const [why, accounts, answers, message] of /** @type {[string, any[], any, RegExp][]} */ ([
    ['畫面是舊的，沒有回答', [mine()], undefined, /有帳戶要先問過你，這次沒有匯入/],
    ['預覽之後帳戶刪掉了', [mine({ id: 'b', name: '備用' })], [{ at: [0], id: 'mine' }], /跟預覽的時候不一樣，這次沒有匯入/],
    ['預覽之後帳號補上了', [mine({ accountNo: MASK })], [{ at: [0], id: 'mine' }], /跟預覽的時候不一樣，這次沒有匯入/],
  ])) {
    const { status, body, db } = await send(accounts, [demand()], answers);
    assert.equal(status, 409, why); assert.match(body.error, message, why);
    assert.deepEqual(db.accounts, accounts, why); assert.deepEqual(db.transactions, [], why);
  }
});

// ---- 畫面 ----

const esc = (/** @type {any} */ v) => String(v).replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;');
const deps = { esc, money: (/** @type {number} */ n, cur = 'TWD') => `${n.toLocaleString('en-US')} ${cur === 'TWD' ? '元' : cur}` };
/** 把題目和一張最小的預覽表畫出來 @param {any[]} accounts @param {any[]} statementRows @param {string[]} [txAccounts] @param {any} [route] */
function open(accounts, statementRows, txAccounts = [], route = {}) {
  const { rows, questions } = previewBalancesForDb({ accounts, transactions: [], settings: {} }, statement(statementRows), route);
  const { document } = new JSDOM('<div class="modal"></div>').window;
  const dialog = /** @type {any} */ (document.querySelector('.modal'));
  dialog.innerHTML = accountQuestionsHtml(questions, deps)
    + rows.map((/** @type {any} */ r) => `<i data-bk-old="${r.at}">—</i><i data-bk-action="${r.at}">${r.action}</i>`).join('') + `<p data-bk-count>${accountCountText(rows, questions)}</p>`
    + txAccounts.map(name => `<u data-bk-account title="${name}">${name}</u>`).join('') + '<span data-bk-left></span><button id="ok"><span data-bk-label></span></button>';
  const ok = dialog.querySelector('#ok'), wired = wireAccountQuestions(dialog, { questions, rows }, ok, deps);
  const texts = (/** @type {string} */ sel) => [...dialog.querySelectorAll(sel)].map(each => each.textContent);
  const pick = (/** @type {number} */ question, /** @type {number} */ option) => dialog.querySelectorAll(`[data-ask="${question}"] input`)[option].click();
  return { dialog, ok, wired, texts, pick, questions, one: (/** @type {string} */ sel) => texts(sel)[0] };
}

test('畫面｜沒有預設答案，沒選完不能按確認；選完才解開', () => {
  const page = open([mine(), mine({ id: 'cd', name: '台新定存', balance: 500000 })], [demand(), ...THREE()]);
  assert.equal(page.questions.length, 2, '前提：真的有兩題');
  assert.equal(page.dialog.querySelectorAll('input:checked').length, 0);
  assert.deepEqual([page.ok.disabled, page.one('[data-bk-left]')], [true, '上面還有 2 題沒選']);
  const WAIT = '上面選好以後，這裡會寫要更新、新建幾個帳戶。';
  assert.deepEqual([page.texts('[data-bk-action]'), page.one('[data-bk-count]')], [['等你選', '等你選', '等你選', '等你選'], WAIT], '還沒選，不可以先說要新建');
  page.pick(0, 0);
  assert.deepEqual([page.ok.disabled, page.one('[data-bk-left]')], [true, '上面還有 1 題沒選']);
  assert.deepEqual([page.texts('[data-bk-action]'), page.one('[data-bk-count]')], [['更新「薪轉戶」', '等你選', '等你選', '等你選'], WAIT]);
  page.pick(1, 1);
  assert.deepEqual([page.ok.disabled, page.one('[data-bk-left]')], [false, '']);
  assert.deepEqual([page.texts('[data-bk-action]'), page.one('[data-bk-count]')], [['更新「薪轉戶」', 'create', 'create', 'create'], '將更新 1 個、新建 3 個帳戶（在「銀行帳戶」頁看得到）。']);
  assert.deepEqual(page.wired.answers(), [{ at: [0], id: 'mine' }, { at: [1, 2, 3], id: null }]);
});

test('畫面｜選了是同一個：動作、目前餘額、數量、交易的帳戶名跟著改口；改選不是就變回來', () => {
  const [q] = asked([mine()], [demand()]);
  const page = open([mine()], [demand()], [q.name, '別的帳戶']);
  assert.deepEqual([page.one('[data-bk-old]'), ...page.texts('[data-bk-account]')], ['—', q.name, '別的帳戶']);
  page.pick(0, 0);
  assert.deepEqual([page.one('[data-bk-action]'), page.one('[data-bk-old]'), page.one('[data-bk-count]')], ['更新「薪轉戶」', '420,000 元', '將更新 1 個、新建 0 個帳戶（在「銀行帳戶」頁看得到）。']);
  assert.deepEqual(page.texts('[data-bk-account]'), ['薪轉戶', '別的帳戶']);
  assert.equal(page.dialog.querySelector('[data-bk-account]').title, '薪轉戶', '名字放不下時靠滑過去看，也要跟著換');
  page.pick(0, 1);
  assert.deepEqual([page.one('[data-bk-action]'), page.one('[data-bk-old]'), page.one('[data-bk-count]')], ['create', '—', '將更新 0 個、新建 1 個帳戶（在「銀行帳戶」頁看得到）。']);
  assert.deepEqual(page.texts('[data-bk-account]'), [q.name, '別的帳戶']);
});

test('畫面｜好幾張定存換掉原本那一筆：每一張都寫，數量也說拿掉了一個', () => {
  const page = open([mine({ name: '台新定存', balance: 510000 })], THREE());
  page.pick(0, 0);
  assert.deepEqual(page.texts('[data-bk-action]'), ['換掉「台新定存」', '換掉「台新定存」', '換掉「台新定存」']);
  assert.deepEqual(page.texts('[data-bk-old]'), ['—', '—', '—'], '原本那個是一整筆，不是其中哪一張的餘額');
  assert.equal(page.one('[data-bk-count]'), '將更新 0 個、新建 3 個帳戶、拿掉原本的 1 個（在「銀行帳戶」頁看得到）。');
});

test('畫面｜登記的餘額比較新：說餘額不動，也不算進更新的數量', () => {
  const page = open([mine({ balanceAsOf: '2026-12-07' })], [demand()]);
  page.pick(0, 0);
  assert.equal(page.one('[data-bk-action]'), '就是「薪轉戶」，餘額不動');
  assert.equal(page.one('[data-bk-count]'), '將更新 0 個、新建 0 個帳戶（在「銀行帳戶」頁看得到）。');
});

test('畫面｜選完之後一個餘額都不會動：鈕上改說只匯入交易；還有別的要動就照舊', () => {
  const page = open([mine({ balanceAsOf: '2026-12-07' })], [demand()]), UPDATE = '確認：更新餘額＋匯入交易';
  assert.equal(page.one('[data-bk-label]'), UPDATE, '還沒選，先照新建算');
  page.pick(0, 0);
  assert.equal(page.one('[data-bk-label]'), '確認：只匯入交易（這次不更新餘額）');
  page.pick(0, 1);
  assert.equal(page.one('[data-bk-label]'), UPDATE, '新建一個，那個帳戶的餘額是這次寫的');
  const newer = open([mine()], [demand()]);
  newer.pick(0, 0);
  assert.equal(newer.one('[data-bk-label]'), UPDATE, '更新原本那一個');
  const swapped = open([mine({ name: '台新定存', balance: 510000 })], THREE());
  swapped.pick(0, 0);
  assert.equal(swapped.one('[data-bk-label]'), UPDATE, '換成分開記的');
  const ended = mine({ id: 'old', name: '到期的那張', balance: 70000, accountNo: MASK, bank: '台新', cdKey: '台新|3301|TWD|2026/01/07~2026/07/07|70000|1' });
  const zeroed = open([ended, mine({ balanceAsOf: '2026-12-07' })], [demand()], [], { deterministic: true });
  zeroed.pick(0, 0);
  assert.deepEqual([zeroed.texts('[data-bk-action]')[1], zeroed.one('[data-bk-label]')], ['mature-zero', UPDATE], '有一張定存到期要歸零');
});

test('畫面｜好幾張定存、登記的比較新：說餘額不動，也不算進新建的數量', () => {
  const page = open([mine({ name: '台新定存', balance: 510000, balanceAsOf: '2026-12-07' })], [demand(), ...THREE()]);
  assert.deepEqual(page.questions.map(q => q.at), [[1, 2, 3]], '前提：活存那一列沒有可以選的，照舊新建');
  page.pick(0, 0);
  assert.deepEqual(page.texts('[data-bk-action]'), ['create', '就是「台新定存」，餘額不動', '就是「台新定存」，餘額不動', '就是「台新定存」，餘額不動']);
  assert.equal(page.one('[data-bk-count]'), '將更新 0 個、新建 1 個帳戶（在「銀行帳戶」頁看得到）。');
});

test('畫面｜一個帳戶被一題選走，另一題就不能再選；放開了又可以選', () => {
  const page = open([mine(), mine({ id: 'b', name: '備用', balance: 70000 })], [demand(), demand({ suffix: '7702', masked: '900100****7702', balance: 70000 })]);
  const state = () => [0, 1].map(n => [...page.dialog.querySelectorAll(`[data-ask="${n}"] input`)].map((/** @type {any} */ i) => [i.value, i.disabled]));
  assert.deepEqual(state(), [[['mine', false], ['b', false], ['', false]], [['b', false], ['mine', false], ['', false]]]);
  page.pick(0, 0);
  assert.deepEqual(state(), [[['mine', false], ['b', false], ['', false]], [['b', false], ['mine', true], ['', false]]]);
  page.pick(0, 2);
  assert.deepEqual(state()[1], [['b', false], ['mine', false], ['', false]]);
});

test('畫面｜每一題的說明：差多少、換成幾張、選不是總資產會多多少', () => {
  const words = (/** @type {any[]} */ accounts, /** @type {any[]} */ rows) => open(accounts, rows).texts('[data-ask="0"] legend, [data-ask="0"] .bk-pick span');
  assert.deepEqual(words([mine()], [demand()]), ['對帳單的「新臺幣活存・末 3301」，跟你的「薪轉戶」是同一個嗎？', '是，同一個更新餘額：420,000 元 → 407,000 元', '不是另外新建一個帳戶，總資產會多 407,000 元']);
  assert.deepEqual(words([mine({ name: '台新定存', balance: 510000 })], THREE()), ['對帳單的 3 張定存，跟你的「台新定存」是同一筆錢嗎？',
    '是，同一筆錢加起來 500,000 元，差 10,000 元，以對帳單為準。換成 3 張分開記', '不是另外新建 3 個帳戶，總資產會多 500,000 元']);
  assert.match(words([mine({ name: '台新定存', balance: 500000 })], THREE())[1], /加起來 500,000 元，一樣多。換成 3 張分開記$/);
  assert.match(words([mine({ balance: 407000 })], [demand()])[1], /餘額一樣是 407,000 元$/);
  assert.match(words([mine({ balanceAsOf: REF })], [demand()])[1], /餘額照你填的 420,000 元，對帳單的沒有比較新$/);
  assert.match(words([mine({ name: '台新定存', balance: 510000, balanceAsOf: '2026-12-07' })], THREE())[1], /加起來 500,000 元，差 10,000 元。對帳單的沒有比較新，先照你填的，下次匯入再問$/);
  assert.equal(words([mine({ name: '七月那張', balance: 170000 })], THREE())[0], '對帳單的定存 170,000 元（2026/07/07〜2027/07/07），跟你的「七月那張」是同一個嗎？', '同一個帳號底下有好幾張，只說末碼分不出是哪一張');
  assert.equal(words([mine({ name: '定存', balance: 7 })], [time(170000, '')])[0], '對帳單的定存 170,000 元，跟你的「定存」是同一個嗎？', '帳單沒印起迄日');
  assert.match(words([mine({ name: '美元定存', currency: 'USD', balance: 7000 })], [time(7700), time(700)].map(row => ({ ...row, currency: 'USD' })))[1], /加起來 8,400 USD，差 1,400 USD，/);
  assert.deepEqual(words([mine(), mine({ id: 'b', name: '備用', balance: 70000 })], [demand()]), ['對帳單的「新臺幣活存・末 3301」，是你的哪一個帳戶？',
    '「薪轉戶」更新餘額：420,000 元 → 407,000 元', '「備用」更新餘額：70,000 元 → 407,000 元', '都不是另外新建一個帳戶，總資產會多 407,000 元']);
});

test('畫面｜帳戶名稱是使用者打的字，要跳脫；沒有要問的就什麼都不畫，確認鈕也不鎖', () => {
  const page = open([mine({ name: '<img src=x onerror=alert(1)>' })], [demand()]);
  assert.equal(page.dialog.querySelector('img'), null);
  assert.match(page.one('legend'), /<img src=x onerror=alert\(1\)>/);
  page.pick(0, 0);
  assert.equal(page.dialog.querySelector('img'), null, '選了之後改寫的字也一樣');
  const id = '"><img src=x>', several = open([mine(), mine({ id, name: '<img src=x onerror=alert(1)>' })], [demand()]);
  assert.equal(several.dialog.querySelector('img'), null, '好幾個可以選的時候，名稱寫在選項上；編號也一樣要跳脫');
  several.pick(0, 1);
  assert.deepEqual(several.wired.answers(), [{ at: [0], id }]);
  const none = open([], [demand()]);
  assert.equal(none.dialog.querySelector('.bk-asks'), null);
  assert.deepEqual([none.ok.disabled, none.wired.answers()], [false, []]);
});
