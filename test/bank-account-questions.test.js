// @ts-check
// 匯入對帳單時，先問「這是不是你登記過的帳戶」（lib/services/account-questions.js、public/modules/bank-account-plan.js、bank-account-questions.js）。
// 這支守四件事：①哪些帳戶會被拿來問、哪些不會；②回答之後帳本變成什麼樣子（真的走 HTTP 匯入，不只叫純函式）；
// ③畫面沒選完不能按、選了之後下面的字跟著改口；④選錯了改得回來（帳戶表單清掉帳號，就忘掉它是對帳單的哪一個）。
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
const { accountLinks } = await import('../lib/services/account-questions.js');
const { applyBalancesToDb, previewBalancesForDb, previewBankTxForDb, applyOptsFromBody } = await import('../lib/services/bank-import.js');
const { accountPlan } = await import('../public/modules/bank-account-plan.js');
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
/** 照名稱回答：每一題選這個名字的帳戶，沒有這個名字就選「都不是」 @param {any[]} questions @param {string} [name] */
const say = (questions, name) => questions.map(q => ({ q, id: q.choices.find((/** @type {any} */ c) => c.name === name)?.id ?? null }));

// ---- 拿誰來問 ----

test('程式認不出來的現金帳戶才問；有帳號、別家銀行、別種幣別、不是現金、IB 現金、自動建的定存都不問', () => {
  assert.deepEqual(asked([mine()], [demand()]).map(names), [['薪轉戶']], '前提：沒填帳號的真的會問');
  assert.deepEqual(asked([mine({ type: undefined, currency: undefined })], [demand()]).map(names), [['薪轉戶']], '舊資料沒寫種類和幣別，當成台幣的現金帳戶');
  for (const [why, more] of /** @type {[string, any][]} */ ([
    ['填了別的帳號', { accountNo: '900200****7702' }], ['填了完整的帳號，只有末四碼一樣', { accountNo: '90020077773301' }],
    ['記著是別家銀行', { bank: '國泰世華銀行' }], ['美元', { currency: 'USD' }], ['不是現金帳戶', { type: 'other' }], ['IB 的現金', { ibCashCur: 'TWD' }],
    ['自動建的定存', { cdKey: 'x|3301|TWD|2026/01/01~2026/07/01|7|1' }], ['沒有 id（改過的備份檔才會有），選了也指不到它', { id: undefined }],
  ])) assert.deepEqual(asked([mine(more)], [demand()]), [], why);
  assert.deepEqual(asked([mine({ bank: '台新國際商業銀行' })], [demand()]).map(names), [['薪轉戶']], '同一家銀行的另一種寫法還是要問');
});

test('帳號只填了後面幾碼、或前面多打了銀行代碼，也要問：程式認不出來，不問就會多建一個', () => {
  const ask = (/** @type {string} */ accountNo, masked = MASK) => asked([mine({ accountNo })], [demand({ masked })]).map(names);
  for (const typed of ['  ', '3301', ' 3301 ', '77-3301', '0100773301', '812-900100773301', '(812) 9001-0077-3301', '8120077-900100773301']) assert.deepEqual(ask(typed), [['薪轉戶']], typed);
  assert.deepEqual(ask('3301', '****3301'), [['薪轉戶']], '對帳單也只印末四碼');
  assert.deepEqual(ask('812-900200773301'), [], '拿掉銀行代碼，還是別的帳號');
  assert.deepEqual(ask('90020077773301', '900100-****-3301'), [], '對帳單印的分隔線不算一碼：這是填完整的，前面不一樣');
  assert.deepEqual(ask('7702'), [], '末四碼不是這一列的');
  for (const typed of ['****3301', '＊＊＊＊3301']) assert.deepEqual(ask(typed), [], '有星號的由帳號比對處理（分不出是誰就不動它）');
  for (const typed of ['9002**3301', '9002＊＊3301']) assert.deepEqual(ask(typed), [], '有星號、前面就跟這一列不一樣：是別的帳號');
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
  const [q] = asked([mine({ id: 'far', name: '備用', balance: 70000 }), mine(), mine({ id: 'cd', name: '台新定存', balance: 407000 }), mine({ id: 'cd2', name: '台新定期儲蓄存款', balance: 407000 }),
    mine({ id: 'both', name: '台新活存加定存', balance: 700000 })], [demand()]);
  assert.deepEqual(names(q), ['薪轉戶', '台新活存加定存', '備用']);
  assert.deepEqual([q.at, q.time, q.total, q.suffix, q.label], [[0], false, 407000, '3301', '新臺幣活存']);
});

test('活存：名稱裡有「定存」「定期」，但不是只說定存的，也要列', () => {
  const both = ['活期', '儲蓄', '存款', ...'+＋、&＆/／和及與跟含'].map(word => ({ name: `薪轉${word}定存` }));
  for (const more of [{ name: '定期定額扣款戶' }, { name: '定期扣款帳戶' }, { name: '台新存款（含定存）' }, { name: '台新', class: '活存＋定存' }, ...both]) {
    assert.deepEqual(asked([mine(more)], [demand()]).map(names), [[more.name]], more.name);
  }
});

test('規則卡讀的對帳單分不出活存和定存：說是定存的帳戶也列出來選', () => {
  const [q] = asked([mine({ name: '台新定存' })], [demand({ kind: undefined })]);
  assert.deepEqual([q.time, names(q)], [false, ['台新定存']]);
  assert.deepEqual(asked([mine({ name: '台新定存' })], [demand()]), [], '對照：說得出是活存的那種，就不列');
});

/** 會問哪幾題：每一題是哪幾列、列了誰 @param {any[]} accounts @param {any[]} rows */
const at = (accounts, rows) => asked(accounts, rows).map(q => [q.at, names(q)]);

test('定存：跟登記的金額一樣多的那一張單獨問；剩下的整批問一次', () => {
  const one = asked([mine({ name: '七月那張', balance: 170000 }), mine({ id: 'sum', name: '另外兩張', balance: 330000 })], THREE());
  assert.deepEqual(one.map(q => [q.at, names(q), q.total]), [[[1], ['七月那張'], 170000], [[0, 2], ['另外兩張'], 330000]]);
  assert.deepEqual(at([mine({ name: '定期存款', balance: 510000 })], THREE()), [[[0, 1, 2], ['定期存款']]], '金額差一點，名稱說是定期也要問');
  assert.deepEqual(at([mine({ name: '台新定存', balance: 170000 })], THREE()), [[[1], ['台新定存']]], '問過是不是其中一張，就不再拿去問剩下的');
  assert.deepEqual(at([mine({ name: '台新定存', balance: 170000, accountNo: '900200****7702' })], THREE()), [], '填了別的帳號，金額一樣也不是它');
  const cents = [time(100.1), time(200.2)].map(row => ({ ...row, currency: 'USD' }));
  assert.notEqual(100.1 + 200.2, 300.3, '前提：小數加起來會差一點點，那不是錢');
  assert.deepEqual(at([mine({ name: '美元', balance: 300.3, currency: 'USD' })], cents), [[[0, 1], ['美元']]]);
});

test('定存：一樣多的不只一個帳戶，全部列出來選；一樣多的不只一張定存，每一張都問', () => {
  assert.deepEqual(at([mine({ balance: 170000 }), mine({ id: 'cd', name: '台新定存', balance: 170000 })], [time(170000)]), [[[0], ['薪轉戶', '台新定存']]], '只列第一個，真正的那一個就沒得選');
  const twins = [time(70000), time(70000, '2026/08/07~2027/08/07')], july = mine({ name: '七月那張', balance: 70000 });
  assert.deepEqual(at([july], twins), [[[0], ['七月那張']], [[1], ['七月那張']]], '只問第一張，它其實是第二張的時候就沒得選');
  assert.deepEqual(at([july, mine({ id: 'b', name: '八月那張', balance: 70000 })], twins), [[[0], ['七月那張', '八月那張']], [[1], ['七月那張', '八月那張']]]);
});

test('定存：名稱沒說是定存、金額也對不上的帳戶不問，不然每多一張定存就會問一次；類別說是定存、幣別一樣的才問', () => {
  assert.deepEqual(asked([mine()], THREE()), []);
  assert.deepEqual(asked([mine({ balance: 499999 })], THREE()), [], '差一塊錢就不是一樣多');
  for (const name of ['定期定額扣款戶', '定期扣款帳戶']) assert.deepEqual(asked([mine({ name })], THREE()), [], `${name}不是定存`);
  for (const name of ['台新定存', '台新定期', '定期儲蓄存款']) assert.deepEqual(asked([mine({ name })], THREE()).map(names), [[name]]);
  assert.deepEqual(asked([mine({ class: '定存' })], THREE()).map(names), [['薪轉戶']]);
  assert.deepEqual(asked([mine({ class: '定存', currency: 'USD' })], THREE()), [], '美元的定存不會是台幣這幾張');
  const mixed = [time(270000), { ...time(7000), currency: 'USD' }, time(230000)];
  assert.deepEqual(at([mine({ name: '台新定存', balance: 510000 }), mine({ id: 'usd', name: '美元定存', currency: 'USD', balance: 7700 })], mixed), [[[0, 2], ['台新定存']], [[1], ['美元定存']]], '兩種幣別各問各的');
});

test('定存：帳號填好、活存那一列認得出來的帳戶，對帳單比較新就不拿來問：餘額會換成活存那一列，再選它，定存那筆錢就沒有地方記', () => {
  for (const [why, more] of /** @type {[string, any][]} */ ([['名稱提到定存', { name: '台新（活存＋定存）', balance: 907000 }], ['跟定存剛好一樣多', { balance: 500000 }]])) {
    const known = mine({ accountNo: '900100773301', ...more }), db = { accounts: [known], transactions: [], settings: {} };
    assert.deepEqual(at([known], [demand(), ...THREE()]), [], why);
    applyBalancesToDb(db, statement([demand(), ...THREE()]), {});
    assert.deepEqual(db.accounts.map(a => a.balance), [407000, 270000, 170000, 60000], `${why}：活存照對帳單，每一張定存都有地方記`);
  }
});

test('定存：手填的數字比對帳單新、又裝得下這幾張，也要問：登記成一筆的時候，定存已經算在裡面', () => {
  const lump = (/** @type {any} */ more = {}) => mine({ balance: 907000, balanceAsOf: '2026-12-07', balanceSource: 'manual', ...more });
  assert.deepEqual(at([lump()], THREE()), [[[0, 1, 2], ['薪轉戶']]]);
  assert.deepEqual(at([lump({ accountNo: MASK, bank: '台新' })], [demand(), ...THREE()]), [[[1, 2, 3], ['薪轉戶']]], '帳號填好、活存那一列認得出來的也一樣');
  assert.deepEqual(at([lump({ accountNo: MASK, bank: '台新', balance: 500000 })], [demand({ balance: 0 }), ...THREE()]), [[[1, 2, 3], ['薪轉戶']]], '活存是 0，剛好裝得下');
  for (const [why, more] of /** @type {[string, any][]} */ ([
    ['比這幾張加起來還少，裝不下', { balance: 470000 }], ['對帳單比較新：活存那一列會先問它，換成對帳單的數字，不會算兩次', { balanceAsOf: '2026-11-07' }],
    ['數字是從對帳單來的，裡面只有活存', { balanceSource: 'statement' }], ['美元', { currency: 'USD' }],
  ])) assert.deepEqual(at([lump(more)], THREE()), [], why);
  assert.deepEqual(at([lump(), mine({ id: 'cd', name: '老本', balance: 500000 })], THREE()), [[[0, 1, 2], ['老本']]], '已經有剛好一樣多的，就不再列裝得下的');
  assert.deepEqual(at([lump({ accountNo: MASK, bank: '台新', currency: 'USD' })], [demand({ currency: 'USD' }), ...THREE()]), [], '認得出來的是美元，裝不了台幣的定存');
  const old = time(907000, '2026/01/07~2027/01/07'), known = lump({ accountNo: MASK, bank: '台新', cdKey: '台新|3301|TWD|2026/01/07~2027/01/07|907000|#1' });
  const seen = previewBalancesForDb({ accounts: [known], transactions: [], settings: {} }, statement([old, ...THREE()]));
  assert.deepEqual([seen.rows[0].matchedName, seen.questions], ['薪轉戶', []], '已經認得是某一張定存的，裡面不會再有別張');
});

test('登記的數字比對帳單新（或同一天），要註明選了它餘額也不動', () => {
  const keep = (/** @type {any} */ asOf, /** @type {any[]} */ rows = [demand()], more = {}) => asked([mine({ balanceAsOf: asOf, ...more })], rows)[0].choices[0].keep;
  assert.deepEqual([keep('2026-12-07'), keep(REF), keep('2026-11-07'), keep(undefined)], [true, true, false, false]);
  const same = { name: '台新定存', balance: 500000 };
  assert.deepEqual([keep('2026-12-07', THREE(), same), keep(REF, THREE(), same), keep('2026-11-07', THREE(), same)], [true, true, false], '好幾張定存也是同一把尺；加起來一樣多也一樣，舊的那幾張可能已經換過了');
});

// ---- 回答對不對得上，答完每一列會怎樣 ----

test('每一題都要回答，選的要在選項裡；他看到的題目跟現在的要一字不差', () => {
  const two = asked([mine(), mine({ id: 'b', name: '備用' })], [demand(), demand({ suffix: '7702', masked: '900100****7702' })]), [first, second] = two;
  assert.equal(two.length, 2, '前提：真的有兩題');
  const said = (/** @type {any} */ a, /** @type {any} */ b) => [{ q: first, id: a }, { q: second, id: b }];
  const fates = (/** @type {any} */ a, /** @type {any} */ b) => [...accountLinks(two, said(a, b)).rows].map(([row, { id, fate }]) => [row, id, fate]);
  assert.deepEqual(fates('mine', 'b'), [[0, 'mine', 'update'], [1, 'b', 'update']]);
  assert.deepEqual(fates(null, 'mine'), [[1, 'mine', 'update']], '都不是＝照舊新建');
  const stale = (/** @type {any} */ answers, /** @type {string} */ why) => assert.throws(() => accountLinks(two, answers), (/** @type {any} */ e) => e.status === 409 && /跟預覽的時候不一樣/.test(e.message), why);
  for (const [why, answers] of /** @type {[string, any][]} */ ([
    ['只回答一題', [{ q: first, id: 'mine' }]], ['選了不在選項裡的', said('nobody', null)], ['沒有說選哪個', [{ q: first }, { q: second, id: null }]],
    ['順序反了', [{ q: second, id: null }, { q: first, id: null }]], ['多回答一題', [...said(null, null), { q: second, id: null }]], ['沒有說是哪一題', [{ id: 'mine' }, { id: null }]],
  ])) stale(answers, why);
  // 題目的每一格都算：他是看著那些字答應的
  for (const key of Object.keys(first)) stale([{ q: { ...first, [key]: 7 }, id: 'mine' }, { q: second, id: null }], key);
  for (const key of Object.keys(first.choices[0])) stale([{ q: { ...first, choices: [{ ...first.choices[0], [key]: 7 }, ...first.choices.slice(1)] }, id: null }, { q: second, id: null }], `選項的 ${key}`);
  for (const nothing of [undefined, null, [], 'x', { q: first }]) {
    assert.throws(() => accountLinks(two, nothing), (/** @type {any} */ e) => e.status === 409 && /有帳戶要先問過你/.test(e.message), '沒有回答＝不可以照舊新建');
  }
  assert.throws(() => accountLinks([], said('mine', null)), /跟預覽的時候不一樣/, '現在沒有要問的，回答就是舊的');
  assert.deepEqual(accountLinks([], []), { rows: new Map(), gone: new Map() });
});

test('同一個帳戶被好幾題選到：對帳單比較新就分開記，他登記的比較新就先都不記', () => {
  /** 每一題都選同一個帳戶，看每一列會怎樣 @param {boolean} keep @param {[number[], boolean][]} asks 每一題：哪幾列、是不是定存 */
  const plan = (keep, asks) => {
    const { rows, gone } = accountPlan(asks.map(([at, time]) => ({ id: 'mine', q: { at, time, label: '', suffix: '3301', period: '', currency: 'TWD', total: 7, choices: [{ id: 'mine', name: '台新', balance: 7, keep }] } })));
    return `${[...rows].sort(([a], [b]) => a - b).map(([, row]) => row.fate).join(' ')}${gone.size ? `，拿掉（${gone.get('mine')}）` : ''}`;
  };
  for (const [why, asks, newer, older] of /** @type {[string, [number[], boolean][], string, string][]} */ ([
    ['一個活存', [[[0], false]], 'update', 'known'],
    ['一張定存', [[[0], true]], 'update', 'inside'],
    ['好幾張定存', [[[0, 1, 2], true]], 'new new new，拿掉（0,1,2）', 'inside inside inside'],
    ['兩張定存，各問一題', [[[0], true], [[1], true]], 'new new，拿掉（0,1）', 'inside inside'],
    ['活存加定存', [[[0], false], [[1, 2], true]], 'update new new', 'inside inside inside'],
    ['活存加定存，對帳單把定存印在前面', [[[0, 1], true], [[2], false]], 'new new update', 'inside inside inside'],
    ['兩個活存', [[[0], false], [[1], false]], 'update new', 'inside inside'],
  ])) assert.deepEqual([plan(false, asks), plan(true, asks)], [newer, older], why);
});

test('回答從請求裡拿：不是一串就當作沒回答', () => {
  const answers = [{ q: {}, id: null }];
  assert.deepEqual(applyOptsFromBody({ accountAnswers: answers }).accountAnswers, answers);
  for (const junk of [undefined, null, 'x', 7, {}]) assert.deepEqual(applyOptsFromBody({ accountAnswers: junk }).accountAnswers, []);
});

// ---- 回答之後，帳本變成什麼樣子（真的 HTTP；憑票走 AI 那條路，不用真的帳單檔） ----

const TX = [
  { acctSuffix: '3301', acctMasked: MASK, date: '2026-11-07', summary: '薪資', direction: 'in', amount: 77000, balance: 470000, note: '合成薪水' },
  { acctSuffix: '3301', acctMasked: MASK, date: '2026-11-17', summary: '轉帳', direction: 'out', amount: 63000, balance: 407000, note: '合成房租' },
];
/** 種好帳戶、看題目、回答、送一次匯入 @param {any[]} accounts @param {any[]} rows
 * @param {string|null|((questions:any[]) => any)} pick 每一題都選這個名字的帳戶（null＝都不是）；給函式就自己寫回答 @param {any} [more] */
async function send(accounts, rows, pick, more = {}) {
  const db = await getDb();
  db.accounts = structuredClone(accounts); db.transactions = [];
  await saveDb(db);
  const parsed = statement(rows, { transactions: structuredClone(TX), ...more });
  // 題目轉成 JSON 再讀回來，跟畫面拿到的一樣
  const questions = JSON.parse(JSON.stringify(previewBalancesForDb(await getDb(), structuredClone(parsed)).questions));
  const accountAnswers = typeof pick === 'function' ? pick(questions) : say(questions, pick);
  const aiTicket = issueAiTicket({ parsed, aiModel: 'claude-haiku-4-5-20251001' });
  const res = await fetch(`${base}/bank-statement/apply`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ useAi: true, aiTicket, accountAnswers }) });
  return { status: res.status, body: await res.json(), db: await getDb(), questions };
}
/** 同一本帳本，再匯下一份 @param {any} db @param {any[]} rows @param {string} referenceDate @param {string|null} [pick] */
function next(db, rows, referenceDate, pick = null) {
  const parsed = statement(rows, { referenceDate }), { questions } = previewBalancesForDb(db, parsed);
  applyBalancesToDb(db, parsed, { links: accountLinks(questions, say(questions, pick)) });
  return questions.map(names);
}
const sum = (/** @type {any[]} */ accounts) => accounts.reduce((n, a) => n + a.balance, 0);
/** 他手填的，日期比對帳單新 @param {any} more */
const typed = (more) => mine({ balanceAsOf: '2026-12-07', balanceSource: 'manual', ...more });

test('匯入｜選「是，同一個」：更新原本那個帳戶，不新建；名稱照舊，帳號記下來，下一期不用再問', async () => {
  const { status, body, db } = await send([mine()], [demand()], '薪轉戶');
  assert.equal(status, 200, JSON.stringify(body));
  assert.equal(db.accounts.length, 1, '同一筆錢不可以變成兩個帳戶');
  const [acc] = db.accounts;
  assert.deepEqual([acc.id, acc.name, acc.balance, acc.balanceAsOf, acc.accountNo, acc.bank], ['mine', '薪轉戶', 407000, REF, MASK, '台新']);
  assert.deepEqual([body.updated, body.created], [1, 0]);
  assert.deepEqual(db.transactions.map((/** @type {any} */ t) => t.account), ['薪轉戶', '薪轉戶'], '這一批交易掛在原本那個帳戶底下');
  assert.deepEqual(next(db, [demand({ balance: 370000 })], '2026-12-31'), []);
  assert.deepEqual(db.accounts.map((/** @type {any} */ a) => [a.id, a.balance]), [['mine', 370000]], '下一期認得它');
});

test('匯入｜選「不是」：另外新建，原本的一個字都不動', async () => {
  const { status, db } = await send([mine()], [demand()], null);
  assert.equal(status, 200);
  assert.equal(db.accounts.length, 2);
  assert.deepEqual(db.accounts.find((/** @type {any} */ a) => a.id === 'mine'), mine());
  assert.equal(sum(db.accounts), 827000);
});

test('匯入｜登記的比較新：記下帳號，餘額不動；下一份比較新的才照對帳單', async () => {
  const { body, db } = await send([typed({ bank: '台新國際商業銀行' })], [demand()], '薪轉戶');
  assert.deepEqual([body.updated, body.created, body.skipped], [0, 0, 1]);
  assert.deepEqual(db.accounts, [typed({ bank: '台新國際商業銀行', accountNo: MASK })], '只多了帳號；原本記著的銀行寫法不改');
  assert.deepEqual(next(db, [demand({ balance: 370000 })], '2026-12-31'), []);
  assert.deepEqual(db.accounts.map((/** @type {any} */ a) => a.balance), [370000]);
});

test('匯入｜帳號只填了末四碼：選「是」就補成對帳單印的那個；打了完整的、只是多了銀行代碼，就留他打的、拿掉代碼', async () => {
  for (const [accountNo, kept] of [['3301', MASK], ['812-900100773301', '900100773301'], ['8120077-900100773301', '900100773301']]) {
    const { db } = await send([mine({ accountNo })], [demand()], '薪轉戶');
    assert.deepEqual(db.accounts.map((/** @type {any} */ a) => [a.id, a.accountNo, a.balance]), [['mine', kept, 407000]], '換成有星號的，他打的中間幾碼就找不回來了');
    assert.deepEqual([next(db, [demand({ balance: 370000 })], '2026-12-31'), db.accounts.map((/** @type {any} */ a) => a.balance)], [[], [370000]], '下一期不用再問');
  }
});

test('匯入｜好幾張定存選「是，同一筆錢」：分開記，拿掉原本那一筆，類別跟著原本的', async () => {
  const { status, body, db } = await send([mine({ name: '台新定存', balance: 510000, class: '備用金' }), mine({ id: 'other', name: '別的', balance: 7, accountNo: '900200****7702' })],
    [demand(), ...THREE()], '台新定存');
  assert.equal(status, 200, JSON.stringify(body));
  assert.equal(db.accounts.some((/** @type {any} */ a) => a.id === 'mine'), false, '留著原本那筆，同一筆錢就算兩次');
  const deposits = db.accounts.filter((/** @type {any} */ a) => a.cdKey);
  assert.deepEqual(deposits.map((/** @type {any} */ a) => [a.balance, a.class]), [[270000, '備用金'], [170000, '備用金'], [60000, '備用金']]);
  assert.equal(sum(db.accounts), 407000 + 500000 + 7, '活存、三張定存、不相干的那個');
  assert.equal(db.accounts.find((/** @type {any} */ a) => a.balance === 407000).class, '現金', '活存那一列不跟著改類別');
  assert.match(bankApplyDoneText(body, body.transactions), /^帳戶：更新 0、新建 4、拿掉「台新定存」（換成分開記的 3 張定存）；交易：匯入 2/, '拿掉了什麼要說出來');
});

test('匯入｜好幾張定存選「是，同一筆錢」，但登記的比較新：先照登記的，這幾張不建；換比較新的對帳單來，再問、再換', async () => {
  const mineNow = typed({ name: '台新定存', balance: 500000 });
  const { status, body, db } = await send([mineNow], [demand(), ...THREE()], '台新定存');
  assert.equal(status, 200, JSON.stringify(body));
  assert.deepEqual(db.accounts.find((/** @type {any} */ a) => a.id === 'mine'), mineNow, '他登記的比較新，一個字都不動；加起來一樣多也一樣');
  assert.equal(sum(db.accounts), 407000 + 500000, '這幾張也建出來，就算兩次');
  assert.match(bankApplyDoneText(body, body.transactions), /^帳戶：更新 0、新建 1、跳過 3；/);
  assert.deepEqual(next(db, [demand(), ...THREE()], '2026-12-31', '台新定存'), [['台新定存']]);
  assert.deepEqual([db.accounts.some((/** @type {any} */ a) => a.id === 'mine'), sum(db.accounts)], [false, 407000 + 500000]);
});

test('匯入｜一張定存選「是，同一個」：變成那一張；下一期再匯一次也不會多一個', async () => {
  const { status, body, db } = await send([mine({ name: '七月那張', balance: 170000 })], [time(170000)], '七月那張');
  assert.equal(status, 200, JSON.stringify(body));
  assert.deepEqual(db.accounts.map((/** @type {any} */ a) => [a.id, a.name, a.balance]), [['mine', '七月那張', 170000]]);
  assert.deepEqual(next(db, [time(170000)], '2026-12-31'), [], '認得是哪一張，不用再問');
  assert.deepEqual(db.accounts.map((/** @type {any} */ a) => [a.id, a.balance, a.balanceAsOf]), [['mine', 170000, '2026-12-31']]);
});

test('匯入｜一張定存選「是」，但登記的比較新：這次什麼都不記；它後來到期換過一張，下一期還是認得回來', async () => {
  const mineNow = typed({ name: '定存', balance: 170000 });
  const { body, db } = await send([mineNow], [time(170000, '2025/12/03~2026/12/03')], '定存');
  assert.deepEqual([db.accounts, body.skipped], [[mineNow], 1], '記成舊的那一張，換過的那一張下次就會被當成新的');
  assert.deepEqual(next(db, [time(170000, '2026/12/03~2027/12/03')], '2026-12-31', '定存'), [['定存']]);
  assert.deepEqual(db.accounts.map((/** @type {any} */ a) => [a.id, a.balance]), [['mine', 170000]], '同一筆錢只有一個帳戶');
});

test('匯入｜活存和定存登記成一筆，登記的比較新：兩題都選它，總數不變；換比較新的對帳單來，就分開記', async () => {
  const lump = typed({ name: '台新', class: '活存＋定存', balance: 920000 });
  const { body, db, questions } = await send([lump], [demand(), ...THREE()], '台新');
  assert.deepEqual(questions.map((/** @type {any} */ q) => q.at), [[0], [1, 2, 3]], '前提：活存、定存各問一題');
  assert.deepEqual([db.accounts, body.skipped], [[lump], 4], '記下活存的帳號、定存另外建，就會多算一次定存');
  assert.deepEqual(db.transactions.map((/** @type {any} */ t) => t.account), ['台新', '台新'], '沒有記下帳號，交易也要掛在它底下');
  next(db, [demand(), ...THREE()], '2026-12-31', '台新');
  assert.deepEqual(db.accounts.map((/** @type {any} */ a) => [a.balance, a.class]), [[407000, '活存＋定存'], [270000, '活存＋定存'], [170000, '活存＋定存'], [60000, '活存＋定存']]);
  assert.deepEqual([db.accounts[0].id, db.accounts[0].name], ['mine', '台新'], '原本那個帳戶記成活存');
});

test('匯入｜帳號填好的活存，手填的數字把定存也算進去了：定存選「是」就不另外建', async () => {
  const lump = typed({ balance: 920000, accountNo: MASK, bank: '台新' });
  const { db } = await send([lump], [demand(), ...THREE()], '薪轉戶');
  assert.deepEqual(db.accounts, [lump]);
});

test('匯入｜同一份對帳單有兩列末四碼一樣：前一列記下的帳號，不影響後一列', async () => {
  const both = { accountCurrency: { [MASK]: 'TWD', '****3301': 'TWD' } };
  const { db } = await send([mine({ id: 'home', name: '家用', balance: 0 }), mine()], [demand({ masked: '****3301', balance: 230000 }), demand()],
    questions => questions.map((q, n) => ({ q, id: ['home', 'mine'][n] })), both);
  assert.deepEqual(db.accounts.map((/** @type {any} */ a) => [a.name, a.balance]), [['家用', 230000], ['薪轉戶', 407000]], '第二列要照預覽說的更新');
});

test('匯入｜交易掛在選的那個帳戶底下：末四碼、名目都一樣的兩個活存分得開；明細跟概要的帳號印法不同也掛得到', async () => {
  const OTHER = '900200****3301', two = [demand(), demand({ masked: OTHER, balance: 81000 })];
  const pair = { accountCurrency: { [MASK]: 'TWD', [OTHER]: 'TWD' }, transactions: [{ ...TX[0], balance: 407000 }, { ...TX[1], acctMasked: OTHER, balance: 81000 }] };
  const accounts = [mine(), mine({ id: 'home', name: '家用', balance: 70000 })], pick = (/** @type {any[]} */ questions) => questions.map((q, n) => ({ q, id: ['mine', 'home'][n] }));
  const where = (/** @type {any[]} */ rows, /** @type {any} */ more) => previewBankTxForDb({ accounts, transactions: [], settings: {} }, statement(rows, more)).rows.map((/** @type {any} */ r) => r.accountAt);
  assert.deepEqual(where(two, pair), [0, 1], '畫面靠這個知道是哪一列的交易');
  assert.deepEqual((await send(accounts, two, pick, pair)).db.transactions.map((/** @type {any} */ t) => t.account), ['薪轉戶', '家用']);
  const full = { accountCurrency: { [MASK]: 'TWD', '900100773301': 'TWD' }, transactions: TX.map(t => ({ ...t, acctMasked: '900100773301' })) };
  assert.deepEqual(where([demand()], full), [0, 0]);
  assert.deepEqual((await send([mine()], [demand()], '薪轉戶', full)).db.transactions.map((/** @type {any} */ t) => t.account), ['薪轉戶', '薪轉戶']);
  const short = { accountCurrency: { [MASK]: 'TWD', '****3301': 'TWD' }, transactions: TX };
  assert.deepEqual(where([demand({ masked: '****3301', suffixOnly: true }), demand()], short), [1, 1], '印法一模一樣的那一列優先');
  const behind = [time(170000), demand()], printed = { ...full, transactions: [TX[0], { ...TX[1], acctMasked: '900100773301' }, { ...TX[1], acctMasked: '' }] };
  assert.deepEqual(where(behind, printed), [1, 1, 1], '定存印在活存前面，交易還是活存的');
  const stranger = { ...TX[0], acctMasked: '900300****3301' };
  assert.deepEqual(where([demand()], { accountCurrency: { [MASK]: 'TWD', '900300****3301': 'TWD' }, transactions: [stranger] }), [-1], '末四碼一樣、前面不一樣的是別的帳戶');
});

test('匯入｜兩個活存登記成一筆，分開記之後：各自的交易掛在各自的帳戶底下', async () => {
  const OTHER = '900100****7702', rows = [demand(), demand({ suffix: '7702', masked: OTHER, balance: 73000 })];
  const second = { acctSuffix: '7702', acctMasked: '900100777702' };
  const transactions = [...TX.map(t => ({ ...t, acctMasked: '900100773301' })), { ...TX[0], ...second, amount: 17000, balance: 80000 }, { ...TX[1], ...second, amount: 7000, balance: 73000 }];
  const more = { accountCurrency: { '900100773301': 'TWD', '900100777702': 'TWD' }, transactions };
  const { status, body, db } = await send([mine({ name: '台新', balance: 480000 })], rows, '台新', more);
  assert.equal(status, 200, JSON.stringify(body));
  assert.deepEqual(db.accounts.map((/** @type {any} */ a) => [a.name, a.balance]), [['台新', 407000], ['台新 7702（新臺幣活存）', 73000]]);
  assert.deepEqual(db.transactions.map((/** @type {any} */ t) => t.account), ['台新', '台新', '台新 7702（新臺幣活存）', '台新 7702（新臺幣活存）']);
});

test('匯入｜登記的比較新、又只記到末四碼的帳戶：之後的交易照樣掛在它底下，不會掛到一個不存在的帳戶名', async () => {
  const half = typed({ accountNo: '****3301', accountNoSuffixOnly: true, bank: '台新' });
  const { db, questions } = await send([half], [demand()], null);
  assert.deepEqual([questions, db.accounts], [[], [half]], '前提：認得出是它，登記的比較新就不動它');
  assert.deepEqual(db.transactions.map((/** @type {any} */ t) => t.account), ['薪轉戶', '薪轉戶']);
});

test('匯入｜只看得到末四碼的對帳單：記下這個帳號是不完整的；之後拿到完整的，補上去、不多建一個', () => {
  const only = { accountCurrency: { '****3301': 'TWD' } }, partial = () => [demand({ masked: '****3301', suffixOnly: true })];
  for (const [account, balance] of [[mine(), 407000], [typed({}), 420000]]) {
    const db = { accounts: [account], transactions: [], settings: {} }, parsed = statement(partial(), only), { questions } = previewBalancesForDb(db, parsed);
    applyBalancesToDb(db, parsed, { links: accountLinks(questions, say(questions, '薪轉戶')) });
    assert.deepEqual(db.accounts.map((/** @type {any} */ a) => [a.id, a.accountNo, a.accountNoSuffixOnly, a.balance]), [['mine', '****3301', true, balance]]);
    assert.deepEqual(next(db, [demand({ balance: 370000 })], '2026-12-31'), []);
    assert.deepEqual(db.accounts.map((/** @type {any} */ a) => [a.id, a.accountNo, a.accountNoSuffixOnly, a.balance]), [['mine', MASK, undefined, 370000]]);
  }
});

test('匯入｜沒有 id 的帳戶（改過的備份檔才會有）不會被蓋掉；編號是數字的帳戶也選得到', () => {
  const house = { name: '合成房產', type: 'other', class: '房產', currency: 'TWD', balance: 7000000 };
  const db = { accounts: [structuredClone(house), mine({ id: 7 })], transactions: [], settings: {} }, parsed = statement([demand(), time(270000)]), { questions } = previewBalancesForDb(db, parsed);
  assert.deepEqual(questions.map(q => q.at), [[0]], '前提：定存那一列沒有問，照舊新建');
  applyBalancesToDb(db, parsed, { links: accountLinks(questions, say(questions, '薪轉戶')) });
  assert.deepEqual(db.accounts[0], house);
  assert.deepEqual(db.accounts.slice(1).map((/** @type {any} */ a) => [a.id === 7, a.balance]), [[true, 407000], [false, 270000]]);
  const lump = { accounts: [mine({ id: 7, name: '台新定存', balance: 500000 })], transactions: [], settings: {} };
  next(lump, THREE(), REF, '台新定存');
  assert.deepEqual(lump.accounts.map((/** @type {any} */ a) => [a.id === 7, a.balance]), [[false, 270000], [false, 170000], [false, 60000]], '換成分開記的，原本那一筆要拿得掉');
});

test('匯入｜沒有回答、或帳戶跟預覽時不一樣：說明原因，帳戶和交易都不動', async () => {
  /** 預覽的時候看到的題目 @param {any[]} accounts */
  const seen = (accounts) => () => say(JSON.parse(JSON.stringify(asked(accounts, [demand()]))), '薪轉戶');
  const now = /跟預覽的時候不一樣，這次沒有匯入/;
  for (const [why, accounts, pick, message] of /** @type {[string, any[], any, RegExp][]} */ ([
    ['畫面是舊的，沒有回答', [mine()], () => undefined, /有帳戶要先問過你，這次沒有匯入/],
    ['預覽之後帳戶刪掉了', [mine({ id: 'b', name: '備用' })], seen([mine()]), now],
    ['預覽之後帳號補上了', [mine({ accountNo: MASK })], seen([mine()]), now],
    ['預覽之後餘額改過', [mine({ balance: 470000 })], seen([mine()]), now],
    ['預覽之後登記日變成比較新', [typed({})], seen([mine()]), now],
    ['預覽之後多了一個可能的帳戶', [mine(), mine({ id: 'b', name: '備用' })], seen([mine()]), now],
  ])) {
    const { status, body, db } = await send(accounts, [demand()], pick);
    assert.equal(status, 409, why); assert.match(body.error, message, why);
    assert.deepEqual(db.accounts, accounts, why); assert.deepEqual(db.transactions, [], why);
  }
});

// ---- 選錯了改得回來 ----

test('選錯了：到銀行帳戶把帳號清掉或換成別的，就忘掉它是對帳單的哪一個；補成完整的、改別的欄位都不算', async () => {
  const bound = mine({ accountNo: MASK, bank: '台新', cdKey: '台新|3301|TWD|2026/07/07~2027/07/07|170000|1', accountNoSuffixOnly: true });
  const forgets = async (/** @type {any} */ patch) => {
    const db = await getDb();
    db.accounts = [structuredClone(bound)]; await saveDb(db);
    const res = await fetch(`${base}/accounts/mine`, { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify(patch) });
    assert.equal(res.status, 200, JSON.stringify(patch));
    const [now] = (await getDb()).accounts;
    for (const [key, value] of Object.entries(patch)) assert.equal(now[key] ?? '', value, '前提：這次真的有改到');
    const left = ['bank', 'cdKey', 'accountNoSuffixOnly'].filter(key => now[key] !== undefined);
    assert.ok(left.length === 0 || left.length === 3, `要忘就三個一起忘：${left}`);
    return left.length === 0;
  };
  assert.deepEqual([await forgets({ accountNo: '' }), await forgets({ accountNo: '900200****7702' })], [true, true]);
  assert.deepEqual([await forgets({ accountNo: '900100773301' }), await forgets({ name: '改個名字' }), await forgets({ balance: 470000 })], [false, false, false]);
  const db = await getDb();
  db.accounts = [mine({ bank: '台新' })]; await saveDb(db);
  await fetch(`${base}/accounts/mine`, { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ name: '本來就沒有帳號的' }) });
  assert.deepEqual((await getDb()).accounts.map((/** @type {any} */ a) => [a.name, a.bank]), [['本來就沒有帳號的', '台新']]);
});

test('選錯了：清掉帳號再匯下一份，會重新問，不會照錯的蓋下去', async () => {
  const { db } = await send([mine({ name: '備用' })], [demand()], '備用');
  assert.equal(db.accounts[0].accountNo, MASK, '前提：選錯了，記成對帳單的那一個');
  const res = await fetch(`${base}/accounts/mine`, { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ accountNo: '', balance: 420000 }) });
  assert.equal(res.status, 200);
  const fixed = await getDb();
  assert.deepEqual(next(fixed, [demand({ balance: 370000 })], '2027-01-31'), [['備用']]);
  assert.deepEqual(fixed.accounts.map((/** @type {any} */ a) => a.balance), [420000, 370000], '這次選不是：原本的不動，另外新建');
});

// ---- 畫面 ----

const esc = (/** @type {any} */ v) => String(v).replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;');
const deps = { esc, money: (/** @type {number} */ n, cur = 'TWD') => `${n.toLocaleString('en-US')} ${cur === 'TWD' ? '元' : cur}` };
/** 把題目、一張最小的餘額表、交易的帳戶名畫出來 @param {any[]} accounts @param {any[]} statementRows @param {any} [more] @param {any} [route] */
function open(accounts, statementRows, more = {}, route = {}) {
  const db = { accounts, transactions: [], settings: {} }, parsed = statement(statementRows, more), { rows, questions } = previewBalancesForDb(db, parsed, route);
  const { document } = new JSDOM('<div class="modal"></div>').window;
  const dialog = /** @type {any} */ (document.querySelector('.modal'));
  dialog.innerHTML = accountQuestionsHtml(questions, deps)
    + rows.map((/** @type {any} */ r) => `<i data-bk-old="${r.at}">—</i><i data-bk-action="${r.at}">${r.action}</i>`).join('') + `<p data-bk-count>${accountCountText(rows, questions)}</p>`
    + previewBankTxForDb(db, parsed).rows.map((/** @type {any} */ r) => `<u data-bk-account="${r.accountAt}" title="${r.account}">${r.account}</u>`).join('')
    + '<span data-bk-left></span><button id="ok"><span data-bk-label></span></button>';
  const ok = dialog.querySelector('#ok'), wired = wireAccountQuestions(dialog, { questions, rows }, ok, deps);
  const texts = (/** @type {string} */ sel) => [...dialog.querySelectorAll(sel)].map(each => each.textContent);
  const pick = (/** @type {number} */ question, /** @type {number} */ option) => dialog.querySelectorAll(`[data-ask="${question}"] input`)[option].click();
  /** 第幾題、第幾個選項底下的說明 @param {number} question @param {number} option */
  const note = (question, option) => texts(`[data-ask="${question}"] [data-bk-note]`)[option];
  return { dialog, ok, wired, texts, pick, note, questions, one: (/** @type {string} */ sel) => texts(sel)[0] };
}
const COUNT = (/** @type {string} */ what) => `將${what}（在「銀行帳戶」頁看得到）。`;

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
  assert.deepEqual([page.texts('[data-bk-action]'), page.one('[data-bk-count]')], [['更新「薪轉戶」', 'create', 'create', 'create'], COUNT('更新 1 個、新建 3 個帳戶')]);
  assert.deepEqual(page.wired.answers(), [{ q: page.questions[0], id: 'mine' }, { q: page.questions[1], id: null }], '連他看到的題目一起帶回去，後端才對得出是不是舊的');
});

test('畫面｜選了是同一個：動作、目前餘額、數量、交易的帳戶名跟著改口；改選不是就變回來', () => {
  const OTHER = '900300****7702', transactions = [TX[0], { ...TX[1], acctSuffix: '7702', acctMasked: OTHER }];
  const page = open([mine(), mine({ id: 'b', name: '別的帳戶', accountNo: OTHER, balance: 7 })], [demand(), demand({ suffix: '7702', masked: OTHER, balance: 7 })], { transactions });
  const NEW = '台新 3301（新臺幣活存）', now = () => [page.one('[data-bk-action="0"]'), page.one('[data-bk-old="0"]'), page.one('[data-bk-count]')];
  assert.deepEqual([page.questions.length, page.texts('[data-bk-account]')], [1, [NEW, '別的帳戶']], '前提：第二列認得出來，沒有問');
  page.pick(0, 0);
  assert.deepEqual(now(), ['更新「薪轉戶」', '420,000 元', COUNT('更新 2 個、新建 0 個帳戶')]);
  assert.deepEqual(page.texts('[data-bk-account]'), ['薪轉戶', '別的帳戶']);
  assert.equal(page.dialog.querySelector('[data-bk-account]').title, '薪轉戶', '名字放不下時靠滑過去看，也要跟著換');
  page.pick(0, 1);
  assert.deepEqual(now(), ['create', '—', COUNT('更新 1 個、新建 1 個帳戶')]);
  assert.deepEqual(page.texts('[data-bk-account]'), [NEW, '別的帳戶']);
});

test('畫面｜兩個活存的末四碼、名目都一樣：每一筆交易寫的是自己那一列選的帳戶', () => {
  const OTHER = '900200****3301', two = [demand(), demand({ masked: OTHER, balance: 81000 })];
  const page = open([mine(), mine({ id: 'home', name: '家用', balance: 70000 })], two, { accountCurrency: { [MASK]: 'TWD', [OTHER]: 'TWD' }, transactions: [TX[0], { ...TX[1], acctMasked: OTHER }] });
  const option = (/** @type {number} */ n, /** @type {string} */ name) => names(page.questions[n]).indexOf(name);
  page.pick(0, option(0, '薪轉戶')); page.pick(1, option(1, '家用'));
  assert.deepEqual(page.texts('[data-bk-account]'), ['薪轉戶', '家用']);
});

test('畫面｜好幾張定存換掉原本那一筆：每一張都寫，數量也說拿掉了一個', () => {
  const page = open([mine({ name: '台新定存', balance: 510000 })], THREE());
  page.pick(0, 0);
  assert.deepEqual(page.texts('[data-bk-action]'), ['換掉「台新定存」', '換掉「台新定存」', '換掉「台新定存」']);
  assert.deepEqual(page.texts('[data-bk-old]'), ['—', '—', '—'], '原本那個是一整筆，不是其中哪一張的餘額');
  assert.equal(page.one('[data-bk-count]'), COUNT('更新 0 個、新建 3 個帳戶、拿掉原本的 1 個'));
});

test('畫面｜登記的餘額比較新：說餘額不動，也不算進更新的數量', () => {
  const page = open([mine({ balanceAsOf: '2026-12-07' })], [demand()]);
  page.pick(0, 0);
  assert.deepEqual([page.one('[data-bk-action]'), page.one('[data-bk-old]'), page.one('[data-bk-count]')], ['餘額不動', '420,000 元', COUNT('更新 0 個、新建 0 個帳戶')]);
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
  const zeroed = open([ended, mine({ balanceAsOf: '2026-12-07' })], [demand()], {}, { deterministic: true });
  zeroed.pick(0, 0);
  assert.deepEqual([zeroed.texts('[data-bk-action]')[1], zeroed.one('[data-bk-label]')], ['mature-zero', UPDATE], '有一張定存到期要歸零');
});

test('畫面｜好幾張定存、登記的比較新：說算在裡面，也不算進新建的數量', () => {
  const page = open([mine({ name: '台新定存', balance: 510000, balanceAsOf: '2026-12-07' })], [demand(), ...THREE()]);
  assert.deepEqual(page.questions.map(q => q.at), [[1, 2, 3]], '前提：活存那一列沒有可以選的，照舊新建');
  page.pick(0, 0);
  const inside = '算在「台新定存」裡';
  assert.deepEqual(page.texts('[data-bk-action]'), ['create', inside, inside, inside]);
  assert.deepEqual(page.texts('[data-bk-old]'), ['—', '—', '—', '—'], '那是一整筆，不是其中哪一張的餘額');
  assert.equal(page.one('[data-bk-count]'), COUNT('更新 0 個、新建 1 個帳戶'));
});

test('畫面｜活存和定存登記成一筆：兩題都可以選它，選了一題，另一題的說明跟著改', () => {
  const lump = (/** @type {any} */ more = {}) => mine({ name: '台新', class: '活存＋定存', balance: 920000, ...more }), rows = [demand(), ...THREE()];
  const page = open([lump()], rows), alone = '加起來 500,000 元，差 420,000 元，以對帳單為準。換成 3 張分開記';
  assert.deepEqual([page.note(0, 0), page.note(1, 0)], ['更新餘額：920,000 元 → 407,000 元', alone]);
  page.pick(0, 0);
  assert.deepEqual([page.note(0, 0), page.note(1, 0)], ['更新餘額：920,000 元 → 407,000 元', '「台新」記成末 3301，這 3 張另外新建']);
  page.pick(1, 0);
  assert.deepEqual([page.texts('[data-bk-action]'), page.one('[data-bk-count]')], [['更新「台新」', 'create', 'create', 'create'], COUNT('更新 1 個、新建 3 個帳戶')]);
  page.pick(0, 1);
  assert.equal(page.note(1, 0), alone, '改選不是，說明也要變回來');
  const kept = open([lump({ balanceAsOf: '2026-12-07' })], rows), both = '加起來 907,000 元，差 13,000 元。對帳單的沒有比較新，餘額不動，下次匯入再問';
  kept.pick(0, 0); kept.pick(1, 0);
  assert.deepEqual([kept.note(0, 0), kept.note(1, 0), kept.one('[data-bk-count]')], [both, both, COUNT('更新 0 個、新建 0 個帳戶')]);
  assert.deepEqual([...new Set(kept.texts('[data-bk-action]'))], ['算在「台新」裡']);
});

test('畫面｜兩個活存登記成一筆：一個照對帳單更新，另一個分開記', () => {
  const page = open([mine({ name: '台新', balance: 480000 })], [demand(), demand({ suffix: '7702', masked: '900100****7702', balance: 73000 })]);
  page.pick(0, 0); page.pick(1, 0);
  assert.deepEqual([page.note(0, 0), page.note(1, 0)], ['更新餘額：480,000 元 → 407,000 元', '「台新」記成末 3301，這個另外新建']);
});

test('畫面｜每一題的說明：差多少、換成幾張、選不是總資產會多多少', () => {
  const words = (/** @type {any[]} */ accounts, /** @type {any[]} */ rows) => open(accounts, rows).texts('[data-ask="0"] legend, [data-ask="0"] .bk-pick > span');
  assert.deepEqual(words([mine()], [demand()]), ['對帳單的「新臺幣活存・末 3301」，跟你的「薪轉戶」是同一個嗎？', '是，同一個更新餘額：420,000 元 → 407,000 元', '不是另外新建一個帳戶，總資產會多 407,000 元']);
  assert.deepEqual(words([mine({ name: '台新定存', balance: 510000 })], THREE()), ['對帳單的 3 張定存，跟你的「台新定存」是同一筆錢嗎？',
    '是，同一筆錢加起來 500,000 元，差 10,000 元，以對帳單為準。換成 3 張分開記', '不是另外新建 3 個帳戶，總資產會多 500,000 元']);
  assert.match(words([mine({ name: '台新定存', balance: 500000 })], THREE())[1], /加起來 500,000 元，一樣多。換成 3 張分開記$/);
  assert.match(words([mine({ balance: 407000 })], [demand()])[1], /餘額一樣是 407,000 元$/);
  assert.match(words([mine({ balance: 407000.0004 })], [demand()])[1], /餘額一樣是 407,000 元$/, '寫出來的字一樣，就不可以說要更新');
  assert.match(words([mine({ balanceAsOf: REF })], [demand()])[1], /餘額不動，還是 420,000 元。對帳單的沒有比較新$/);
  assert.match(words([mine({ name: '定存', balance: 170000, balanceAsOf: REF })], [time(170000)])[1], /餘額不動，還是 170,000 元。對帳單的沒有比較新，下次匯入再問$/);
  assert.match(words([mine({ name: '台新定存', balance: 510000, balanceAsOf: '2026-12-07' })], THREE())[1], /加起來 500,000 元，差 10,000 元。對帳單的沒有比較新，餘額不動，下次匯入再問$/);
  assert.equal(words([mine({ name: '七月那張', balance: 170000 })], THREE())[0], '對帳單的定存 170,000 元（2026/07/07〜2027/07/07），跟你的「七月那張」是同一個嗎？', '同一個帳號底下有好幾張，只說末碼分不出是哪一張');
  assert.equal(words([mine({ name: '定存', balance: 7 })], [time(170000, '')])[0], '對帳單的定存 170,000 元，跟你的「定存」是同一個嗎？', '帳單沒印起迄日');
  assert.match(words([mine({ name: '美元定存', currency: 'USD', balance: 7000 })], [time(7700), time(700)].map(row => ({ ...row, currency: 'USD' })))[1], /加起來 8,400 USD，差 1,400 USD，/);
  assert.deepEqual(words([mine(), mine({ id: 'b', name: '備用', balance: 70000 })], [demand()]), ['對帳單的「新臺幣活存・末 3301」，是你的哪一個帳戶？',
    '「薪轉戶」更新餘額：420,000 元 → 407,000 元', '「備用」更新餘額：70,000 元 → 407,000 元', '都不是另外新建一個帳戶，總資產會多 407,000 元']);
  assert.equal(words([mine()], [demand({ balance: -7000 })])[2], '不是另外新建一個帳戶，總負債會多 7,000 元', '透支的那一列是欠銀行的錢');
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
  assert.deepEqual(several.wired.answers().map(a => a.id), [id]);
  const none = open([], [demand()]);
  assert.equal(none.dialog.querySelector('.bk-asks'), null);
  assert.deepEqual([none.ok.disabled, none.wired.answers()], [false, []]);
});
