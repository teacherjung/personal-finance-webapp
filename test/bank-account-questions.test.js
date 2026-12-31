// @ts-check
// 匯入對帳單時，先問「這是不是你登記過的帳戶」（lib/services/account-questions.js、public/modules/bank-account-plan.js、bank-account-questions.js）。
// 這支守：①哪些帳戶會被拿來問、哪些不會；②回答之後帳本變成什麼樣子（真的走 HTTP 匯入，不只叫純函式；沒有交易的那幾份，走 HTTP 會被 AI 那條路退回，直接叫匯入的服務），交易的帳戶名跟畫面上寫的一樣；
// ③畫面沒選完不能按、選了之後下面的字跟著改口；④選錯了改得回來（帳戶表單清掉帳號，就忘掉它是對帳單的哪一個）。
// 本支不守：正式的預覽視窗接不接得上、確認鈕真的把回答送出去（題在 test/cashflow-reload.test.js）、長什麼樣子（用眼睛看）。
// 帳號、店名、金額都是假的。每一題自己種帳本，不吃別題留下的狀態（鐵則 9③）。
import { test, after, mock } from 'node:test';
import assert from 'node:assert/strict';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { rmSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { once } from 'node:events';
import { JSDOM } from 'jsdom';
import { cpuMs } from './helpers/cpu-ms.js';

// 必須在 import server.js「之前」設好（store.js 在載入時就決定檔案路徑）
const TEST_STORE = join(tmpdir(), `finance-test-account-questions-${process.pid}.db`);
process.env.STORE_FILE = TEST_STORE;

const { app } = await import('../server.js');
const { getDb, saveDb } = await import('../lib/repo.js');
const { MASK_CHARS, acctPatternsIntersect, parseTaishinDebit } = await import('../lib/bank-statement.js');
const { issueAiTicket } = await import('../lib/ai-confirm-ticket.js');
const { accountLinks, forgetStatement, numberToKeep } = await import('../lib/services/account-questions.js');
const { applyBalancesToDb, applyBankStatement, blankTxFollows, mayShowForTest, previewBalancesForDb, previewBankTxForDb, applyOptsFromBody, reconcileBankTxAccountNames } = await import('../lib/services/bank-import.js');
const { computeCashflow } = await import('../lib/derive.js');
const { sanitizeDbForWrite } = await import('../lib/schema.js');
const { accountPlan } = await import('../public/modules/bank-account-plan.js');
const { accountQuestionsHtml, accountCountText, leftDepositsHtml, wireAccountQuestions } = await import('../public/modules/bank-account-questions.js');
const { bankApplyDoneText } = await import('../public/modules/cashflow-model.js');
const server = app.listen(0, '127.0.0.1');
await once(server, 'listening');
const base = `http://127.0.0.1:${/** @type {any} */ (server.address()).port}/api`;

// 日子釘住：手動改餘額蓋的是電腦當天，對帳單的日期是寫死的。電腦的日子過了那一期，帳單就比手動的舊、不更新，考題會紅。
mock.timers.enable({ apis: ['Date'], now: new Date(2026, 11, 24, 12) });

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
/** 定存有自己的帳號，跟活存的不一樣 */
const OWN = '900100****8802', apart = (/** @type {number} */ balance) => ({ ...time(balance), suffix: '8802', masked: OWN });
/** 簽帳金融卡明細讀出來的那一列（合成的座標，照真版面的欄位位置）。旗標拿解析器真的吐出來的：自己抄一份，它不吐了也不會紅 */
const [PRINTED] = parseTaishinDebit(/** @type {any} */ ([
  [700, [[137, '感謝您使用本行簽帳金融卡消費(存款帳號**********3301) ，對帳單期間內之消費明細提供您核對。', 293]]],
  [690, [[137, '對帳單期間：2026/11/01 ~ 2026/11/30', 123]]],
  [400, [[143, '日期', 13], [191, '摘要', 13], [239, '支出', 13], [291, '存入', 13], [342, '餘額', 13], [415, '備註', 13]]],
  [390, [[131, '2026/11/07', 37], [185, '薪資', 27], [251, '0', 17], [312, '77,000', 11], [346, '407,000', 25]]],
].map(([y, cells]) => ({ y, cells: /** @type {any[]} */ (cells).map(([x, s, w]) => ({ x, s, w })) })))).accounts;
/** 簽帳金融卡明細的那一列：帳號只印末四碼，這種版面不印定存 @param {any} [more] */
const debit = (more = {}) => ({ ...PRINTED, masked: '****3301', ...more });
/** 整份對帳單的帳號都只印末四碼 */
const ONLY = { accountCurrency: { '****3301': 'TWD' } };
/** 對帳單自動建的一張定存 170,000，認得出來是 THREE 的第二張 @param {any} [more] */
const auto = (more = {}) => mine({ id: 'auto', name: '自動建的定存', balance: 170000, bank: '台新', accountNo: MASK, cdKey: '台新|3301|TWD|2026/07/07~2027/07/07|170000|#1', ...more });
/** @param {any[]} accounts @param {any} [more] @returns {any} */
const statement = (accounts, more = {}) => ({ bank: '台新', referenceDate: REF, accounts, accountCurrency: { [MASK]: 'TWD' }, transactions: [], ...more });
/** 這份帳本遇到這份對帳單，會問什麼 @param {any[]} accounts @param {any[]} rows @param {any} [more] @returns {any[]} */
const asked = (accounts, rows, more) => previewBalancesForDb({ accounts, transactions: [], settings: {} }, statement(structuredClone(rows), more)).questions;   // 先複製：程式會在每一列上做記號，下一次再用同一列就帶著它
const names = (/** @type {any} */ q) => q.choices.map((/** @type {any} */ c) => c.name);
/** 照名稱回答：每一題選這個名字的帳戶，沒有這個名字就選「都不是」 @param {any[]} questions @param {string} [name] */
const say = (questions, name) => questions.map(q => ({ q, id: q.choices.find((/** @type {any} */ c) => c.name === name)?.id ?? null }));

// ---- 拿誰來問 ----

test('活存：程式認不出來的現金帳戶才問；填了別的帳號、別家銀行、別種幣別、不是現金、IB 現金、自動建的定存都不問', () => {
  assert.deepEqual(asked([mine()], [demand()]).map(names), [['薪轉戶']], '前提：沒填帳號的真的會問');
  assert.deepEqual(asked([mine({ type: undefined, currency: undefined })], [demand()]).map(names), [['薪轉戶']], '舊資料沒寫種類和幣別，當成台幣的現金帳戶');
  for (const [why, more] of /** @type {[string, any][]} */ ([
    ['填了別的帳號', { accountNo: '900200****7702' }], ['填了別的完整帳號，只有前面一樣', { accountNo: '90010077777702' }],
    ['記著是別家銀行', { bank: '國泰世華銀行' }], ['美元', { currency: 'USD' }], ['不是現金帳戶', { type: 'other' }], ['IB 的現金', { ibCashCur: 'TWD' }],
    ['自動建的定存', { cdKey: 'x|3301|TWD|2026/01/01~2026/07/01|7|1' }], ['沒有 id（改過的備份檔才會有），選了也指不到它', { id: undefined }],
  ])) assert.deepEqual(asked([mine(more)], [demand()]), [], why);
  assert.deepEqual(asked([mine({ bank: '台新國際商業銀行' })], [demand()]).map(names), [['薪轉戶']], '同一家銀行的另一種寫法還是要問');
});

test('帳號填了、程式卻認不出來的，也要問：最後幾碼不一樣才證明是別的帳號；打錯前面、多打了字，不問就會多建一個', () => {
  const ask = (/** @type {string} */ accountNo, masked = MASK) => asked([mine({ accountNo })], [demand({ masked })]).map(names);
  for (const typed of ['  ', '3301', ' 3301 ', '３３０１', '77-3301', '0100773301', '812-900100773301', '(812) 9001-0077-3301', '8120077-900100773301', '00900100773301', // 只填後面幾碼、前面多了銀行代碼或 0
    '900100773301（活存）', '帳號：900100773301', '2026 年開的 3301', '無', '忘記了', '-', '301', '07',                                                                                      // 前後寫了字、沒有可以比的數字
    `812-${MASK}`, '900177****3301', '9002**3301', '9002＊＊3301', '900200773301']) assert.deepEqual(ask(typed), [['薪轉戶']], typed);                         // 前面跟對帳單的不一樣，可能是打錯
  assert.deepEqual(ask('3301', '****3301'), [['薪轉戶']], '對帳單也只印末四碼');
  assert.deepEqual(ask('900200773301', '900100-****-3301'), [['薪轉戶']], '對帳單印了分隔線也一樣');
  for (const typed of ['7702', '７７０２', '900100777702', '812-900100****7702', '900100773307']) assert.deepEqual(ask(typed), [], `${typed}：最後幾碼不是這一列的`);
  for (const typed of ['****3301', '＊＊＊＊3301', '900100****', '9001****3301']) assert.deepEqual(ask(typed), [['薪轉戶']], `${typed}：看得見的都對得上，只是證明不了`);
});

test('填的是定存自己的帳號：登記成一筆的，活存那一列也要問它；只說是定存的，只問定存', () => {
  const lump = (/** @type {any} */ more) => mine({ name: '台新', balance: 907000, balanceAsOf: '2026-12-07', balanceSource: 'manual', ...more }), rows = [demand(), apart(500000)];
  for (const accountNo of ['8802', '900100778802', `812-${OWN}`]) {
    assert.deepEqual(at([lump({ accountNo })], rows), [[[0], ['台新']], [[1], ['台新']]], `整筆、填了 ${accountNo}：活存那一列不問它，就會另外建一個`);
    assert.deepEqual(at([lump({ accountNo, name: '台新定存', balance: 500000 })], rows), [[[1], ['台新定存']]], `定存、填了 ${accountNo}`);
    assert.deepEqual(at([lump({ accountNo, balance: 510000, balanceAsOf: undefined })], [apart(500000)]), [[[0], ['台新']]], `名稱沒說是定存、金額也不一樣，可是填了這張定存的帳號 ${accountNo}`);
  }
  assert.deepEqual(at([lump({ accountNo: '3301' }), mine({ id: 'home', name: '家用', accountNo: '7702' })], [demand(), demand({ suffix: '7702', masked: '900100****7702', balance: 7000 })]),
    [[[0], ['台新']], [[1], ['家用']]], '各填了自己那一列的末四碼，就不拿去問另一列');
  const usd = mine({ name: '美元', currency: 'USD', balance: 7000, accountNo: '3301' });
  assert.deepEqual(at([usd], [demand(), demand({ suffix: '7702', masked: '900100****7702', currency: 'USD', balance: 7000 })]), [[[1], ['美元']]], '填的是台幣那一列的帳號：幣別不同，不會是那一列的，美元那一列還是要問');
});

test('活存：對帳單自己認得出來的帳戶不問；認不出是哪一顆的、讀不到參考日（餘額不更新）的也不問', () => {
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
  // 寫了到期日、種類、續存的，也只說是定存
  for (const name of ['台新定存（12/7 到期）', '台新定存 2026 / 06 / 07～2026／12／07', '台新定存１２／７', '台新整存整付定存', '台新零存整付定期存款', '台新定存（存本取息）', '台新定存（自動續存）', '台新定存單', '台新存單（定存）']) {
    assert.deepEqual(asked([mine({ name })], [demand()]), [], name);
  }
});

test('活存：名稱裡有「定存」「定期」，但不是只說定存的，也要列', () => {
  const both = ['活期', '儲蓄', '存款', ...'+＋、&＆/／和及與跟含'].map(word => ({ name: `薪轉${word}定存` }));
  for (const more of [{ name: '定期定額扣款戶' }, { name: '定期扣款帳戶' }, { name: '台新存款（含定存）' }, { name: '台新', class: '活存＋定存' }, { name: '薪轉 12/7' }, { name: '台新續存' }, { name: '定存17/薪轉7' }, { name: '定存／7 號薪轉戶' }, { name: '定存（12/7 到期）／薪轉' }, ...both]) {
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
  const slip = (/** @type {any} */ more) => at([mine({ name: '台新定存', balance: 170000, accountNo: '900200777702', ...more })], THREE());
  assert.deepEqual(slip({}), [[[1], ['台新定存']]], '說是定存的，填的可能是存單自己的號碼：金額一樣就要問，不問就會多一張');
  assert.deepEqual([slip({ name: '七月那張' }), slip({ balance: 510000 })], [[], []], '填了別的帳號，又沒說是定存、或金額也不一樣：不是這幾張');
  const cents = [time(100.1), time(200.2)].map(row => ({ ...row, currency: 'USD' }));
  assert.notEqual(100.1 + 200.2, 300.3, '前提：小數加起來會差一點點，那不是錢');
  assert.deepEqual(at([mine({ name: '美元', balance: 300.3, currency: 'USD' })], cents), [[[0, 1], ['美元']]]);
});

test('定存：一樣多的不只一個帳戶，全部列出來選；一樣多的不只一張定存，每一張都問', () => {
  assert.deepEqual(at([mine({ balance: 170000 }), mine({ id: 'cd', name: '台新定存', balance: 170000 })], [time(170000)]), [[[0], ['薪轉戶', '台新定存']]], '只列第一個，真正的那一個就沒得選');
  const twins = [time(70000), time(70000, '2026/08/07~2027/08/07')], july = mine({ name: '七月那張', balance: 70000 });
  assert.deepEqual(at([july], twins), [[[0], ['七月那張']], [[1], ['七月那張']]], '只問第一張，它其實是第二張的時候就沒得選');
  assert.deepEqual(at([july, mine({ id: 'b', name: '八月那張', balance: 70000 })], twins), [[[0], ['七月那張', '八月那張']], [[1], ['七月那張', '八月那張']]]);
  const pair = [mine({ name: '定存甲', balance: 70000 }), mine({ id: 'b', name: '定存乙', balance: 70000 })], both = ['定存甲', '定存乙'];
  assert.deepEqual(at(pair, [time(70000), time(77000)]), [[[0], both], [[1], both]], '登記兩筆一樣多的，其中一張續存之後金額變了：剩下的那一張也要問，不然就會多一張');
  assert.deepEqual(at(pair, [...twins, time(270000)]), [[[0], both], [[1], both]], '兩張都還是那個數字，就不拿去問別張');
});

test('定存：名稱沒說是定存、金額對不上、也沒有別的線索的帳戶不問，不然每多一張定存就會問一次；類別說是定存、幣別一樣的才問', () => {
  assert.deepEqual(asked([mine()], THREE()), []);
  assert.deepEqual(asked([mine({ balance: 499999 })], THREE()), [], '差一塊錢就不是一樣多');
  for (const name of ['定期定額扣款戶', '定期扣款帳戶']) assert.deepEqual(asked([mine({ name })], THREE()), [], `${name}不是定存`);
  for (const name of ['台新定存', '台新定期', '定期儲蓄存款']) assert.deepEqual(asked([mine({ name })], THREE()).map(names), [[name]]);
  assert.deepEqual(asked([mine({ class: '定存' })], THREE()).map(names), [['薪轉戶']]);
  assert.deepEqual(asked([mine({ class: '定存', currency: 'USD' })], THREE()), [], '美元的定存不會是台幣這幾張');
  assert.deepEqual(asked([mine({ class: '定存', currency: 'USD', balance: 170000 })], THREE()), [], '數字剛好一樣也不是：一邊是美元');
  const mixed = [time(270000), { ...time(7000), currency: 'USD' }, time(230000)];
  assert.deepEqual(at([mine({ name: '台新定存', balance: 510000 }), mine({ id: 'usd', name: '美元定存', currency: 'USD', balance: 7700 })], mixed), [[[0, 2], ['台新定存']], [[1], ['美元定存']]], '兩種幣別各問各的');
});

test('定存：對帳單自己認得出來的那一張不問，不然每個月都要再答一次', () => {
  const lump = mine({ name: '台新定存', balance: 510000 });
  assert.deepEqual(at([auto(), lump], [time(170000)]), []);
  assert.deepEqual(at([auto(), lump], [time(170000), time(270000)]), [[[1], ['台新定存']]], '對照：認不出來的那一張才問');
  const newer = [time(170000, '2026/08/07~2027/08/07')];
  assert.deepEqual(at([auto()], newer), [], '新的一張跟自動建的另一張一樣多：那一張有自己的身分鍵，不是它');
  assert.deepEqual(at([mine({ name: '國泰定存', bank: '國泰世華銀行', balance: 170000 })], newer), [], '記著是別家銀行的定存，一樣多也不是它');
});

test('題目帶著其餘的定存：同幣別、還沒有帳戶的才算，拿去問別題的也算；不印定存的對帳單說不知道', () => {
  const left = (/** @type {any[]} */ accounts, /** @type {any[]} */ rows, more = {}) => asked(accounts, rows, more).map(q => [q.at, q.apart]);
  assert.deepEqual(left([mine()], [demand(), ...THREE(), { ...time(7000), currency: 'USD' }]), [[[0], { count: 3, total: 500000 }]], '美元的不加進來');
  assert.deepEqual(left([mine({ name: '台新', class: '活存＋定存' })], [demand(), ...THREE()]), [[[0], { count: 3, total: 500000 }], [[1, 2, 3], { count: 0, total: 0 }]], '活存那一題選了它，它就只剩活存：定存不管那一題怎麼答，都不在裡面');
  assert.deepEqual(left([mine(), auto()], [demand(), ...THREE()]), [[[0], { count: 2, total: 330000 }]], '認得出來的那一張早就分開記了');
  assert.deepEqual(left([mine()], [debit()], ONLY), [[[0], null]]);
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
    ['比這幾張加起來還少，裝不下', { balance: 470000 }],
    ['數字是從對帳單來的，裡面只有活存', { balanceSource: 'statement' }], ['美元', { currency: 'USD' }],
  ])) assert.deepEqual(at([lump(more)], THREE()), [], why);
  assert.deepEqual(at([lump({ balanceAsOf: '2026-11-07' })], [demand(), ...THREE()]), [[[0], ['薪轉戶']]], '對帳單比較新：只有活存那一列問它，選了就換成對帳單的數字，不會算兩次');
  assert.deepEqual(at([lump(), mine({ id: 'cd', name: '老本', balance: 500000 })], THREE()), [[[0, 1, 2], ['老本', '薪轉戶']]], '有剛好一樣多的，裝得下的也列：錢可能早就算在那一筆裡');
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
  assert.deepEqual(accountLinks([], []), { rows: new Map(), gone: new Map(), nameless: [], asked: new Set() });
});

test('同一個帳戶被好幾題選到：對帳單比較新就分開記，他登記的比較新就先都不記', () => {
  /** 每一題都選同一個帳戶，看每一列會怎樣 @param {boolean} keep @param {[number[], boolean][]} asks 每一題：哪幾列、是不是定存 @param {any} [apart] 沒有問到的定存 @param {number} [balance] 登記的數字 */
  const plan = (keep, asks, apart = { count: 0, total: 0 }, balance = 77) => {
    const { rows, gone, nameless } = accountPlan(asks.map(([at, time]) => ({ id: 'mine', q: { at, time, label: '', suffix: '3301', period: '', currency: 'TWD', total: 7, choices: [{ id: 'mine', name: '台新', balance, keep, matched: null }], apart } })));
    assert.deepEqual(nameless, [], '有名稱的不用先取名');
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
  /** @type {[number[], boolean][]} */ const one = [[[0], false]];
  assert.deepEqual([plan(true, one, null), plan(true, one, null, 7), plan(false, one, null)], ['inside', 'known', 'update'], '不印定存的對帳單，他登記的又比較多、比較新：裡面可能還有定存，不可以就這樣認成活存');
});

test('回答從請求裡拿：不是一串就當作沒回答', () => {
  const answers = [{ q: {}, id: null }];
  assert.deepEqual(applyOptsFromBody({ accountAnswers: answers }).accountAnswers, answers);
  for (const junk of [undefined, null, 'x', 7, {}]) assert.deepEqual(applyOptsFromBody({ accountAnswers: junk }).accountAnswers, []);
});

// ---- 回答之後，帳本變成什麼樣子（真的 HTTP；憑票走 AI 那條路，不用真的帳單檔；沒有交易的直接叫服務） ----

const TX = [
  { acctSuffix: '3301', acctMasked: MASK, date: '2026-11-07', summary: '薪資', direction: 'in', amount: 77000, balance: 470000, note: '合成薪水' },
  { acctSuffix: '3301', acctMasked: MASK, date: '2026-11-17', summary: '轉帳', direction: 'out', amount: 63000, balance: 407000, note: '合成房租' },
];
/** 種好帳戶、看題目、回答、送一次匯入 @param {any[]} accounts @param {any[]} rows
 * @param {string|null|((questions:any[]) => any)} pick 每一題都選這個名字的帳戶（null＝都不是）；給函式就自己寫回答 @param {any} [more] @param {any[]} [before] 帳本裡本來就有的交易 */
async function send(accounts, rows, pick, more = {}, before = []) {
  const db = await getDb();
  db.accounts = structuredClone(accounts); db.transactions = structuredClone(before);
  await saveDb(db);
  const parsed = statement(rows, { transactions: structuredClone(TX), ...more });
  // 題目轉成 JSON 再讀回來，跟畫面拿到的一樣
  const questions = JSON.parse(JSON.stringify(previewBalancesForDb(await getDb(), structuredClone(parsed)).questions));
  const accountAnswers = typeof pick === 'function' ? pick(questions) : say(questions, pick);
  if (!parsed.transactions.length) {   // AI 那條路不收一筆交易都沒有的，改走服務：模板讀的對帳單會有這種
    const { status, body } = await applyBankStatement('eA==', '', async () => /** @type {any} */ (parsed), { accountAnswers }).then((/** @type {any} */ done) => ({ status: 200, body: done }), (/** @type {any} */ err) => ({ status: err.status, body: { error: err.message } }));
    return { status, body, db: await getDb(), questions };
  }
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
/** 每一筆交易寫的帳戶名 @param {any} db @returns {any[]} */
const owners = (db) => db.transactions.map((/** @type {any} */ t) => t.account);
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

test('匯入｜帳戶名稱讀不出來（備份裡存成物件）：照樣問、照樣匯得進來；交易用對帳單上的名稱，拿掉的那一筆也說得出來', async () => {
  const name = JSON.parse('{"toString":null}'), yes = (/** @type {any[]} */ questions) => questions.map(q => ({ q, id: 'mine' }));
  const one = await send([mine({ name })], [demand()], yes);
  assert.equal(one.status, 200, JSON.stringify(one.body));
  assert.deepEqual(one.questions.map(names), [['']]);
  assert.deepEqual([one.db.accounts.length, one.db.accounts[0].balance], [1, 407000]);
  assert.deepEqual(one.db.transactions.map((/** @type {any} */ t) => t.account), Array(2).fill('台新 3301（新臺幣活存）'));

  const three = await send([mine({ name, class: '定存', balance: 500000 })], THREE(), yes);
  assert.equal(three.status, 200, JSON.stringify(three.body));
  assert.deepEqual([three.db.accounts.length, three.body.replaced], [3, [{ name: '', count: 3 }]]);
});

test('匯入｜帳戶名稱存成清單、是非值或數字（備份裡才會有）：跟寫成字的一樣問得到、不多建一個；交易上寫的是字，改名時一起改', async () => {
  const hand = (/** @type {any} */ account, /** @type {string} */ id) => ({ id, date: '2026-11-07', type: 'expense', category: '餐飲', amount: 7, account });
  for (const [name, text] of /** @type {[any, string][]} */ ([[['我的帳戶'], '我的帳戶'], [true, 'true'], [7, '7'], [0, '0']])) {
    const one = await send([mine({ name })], [demand()], text, {}, [hand(text, 'cash'), hand(name, 'copied')]);   // 後一筆：交易上的帳戶名也存成那個樣子
    assert.deepEqual([one.questions.map(names), one.body.updated, one.body.created, sum(one.db.accounts)], [[[text]], 1, 0, 407000], text);
    assert.deepEqual(one.db.transactions.filter((/** @type {any} */ t) => t.bankRef).map((/** @type {any} */ t) => t.account), [text, text]);
    assert.deepEqual((await put('mine', { name: '新帳戶' })).db.transactions.map((/** @type {any} */ t) => t.account), Array(4).fill('新帳戶'), text);
  }
  const name = ['我的定存'], held = await send([mine({ name, balance: 100, balanceAsOf: '2025-01-01' })], [time(200)], '我的定存');
  assert.deepEqual([held.questions.map(names), held.body.updated, held.body.created, sum(held.db.accounts)], [[['我的定存']], 1, 0, 200], '名稱說是定存，金額不一樣也要問；不問就多建一個，同一筆錢算兩次');
  assert.deepEqual((await send([mine({ name, balance: 500000 })], THREE(), '我的定存')).body.replaced, [{ name: '我的定存', count: 3 }]);
});

test('「算在裡面」的帳戶，它的名稱或交易上的帳戶名存成清單（備份裡才會有）：跟寫成字的一樣認得出來', async () => {
  const paid = { bank: '合作金庫', referenceDate: REF, accounts: [], accountCurrency: { '013355****6602': 'TWD' },
    transactions: [{ acctSuffix: '6602', acctMasked: '013355****6602', date: '2026-11-05', summary: '轉帳', direction: 'out', amount: 47000, balance: 53000, note: '812-900100****3301' }] };
  const owner = async () => String((await getDb()).transactions[0].account), WAYS = ['台新', ['台新']];
  for (const name of WAYS) for (const account of WAYS) {
    const why = JSON.stringify({ name, account }), lump = mine({ name, balance: 907000, askBank: '台新' });
    const book = async (/** @type {any[]} */ accounts, last = '3301') => {
      const db = await getDb();
      Object.assign(db, { accounts: structuredClone(accounts), transactions: [{ id: 't', date: '2026-11-07', type: 'income', category: '薪資', amount: 77000, account, source: 'bank', bankRef: `bank|****${last}|2026-11-07|in|77000|470000|薪資|合成薪水` }] });
      await saveDb(db);
    };
    await book([lump, mine({ id: 'other', name: '家用', balance: 7000, bank: '台新', accountNo: '3301' })]);
    assert.equal(previewBankTxForDb({ ...(await getDb()), accounts: [lump] }, /** @type {any} */ (paid)).rows[0].type, 'transfer', `${why}：轉給它的是自己轉自己`);
    assert.equal((await fetch(`${base}/accounts/reconcile-names`, { method: 'POST' })).status, 200);
    assert.equal(await owner(), '台新', `${why}：打開 App，末四碼一樣的「家用」拿不走`);
    await put('mine', { name: '台新存款' });
    assert.equal(await owner(), '台新存款', `${why}：改名，它的交易跟著改`);
    for (const twin of WAYS) {
      await book([lump, mine({ id: 'twin', name: twin, balance: 7 })]);
      await put('mine', { name: '台新存款' });
      assert.equal(await owner(), '台新', `${why}：還有一個帳戶也叫「台新」（${JSON.stringify(twin)}），分不出是誰的，不改`);
    }
    await book([lump, mine({ id: 'known', name, balance: 7000, bank: '台新', accountNo: '900200****7702' })], '7702');
    await put('known', { name: '台新活存' });
    assert.equal(await owner(), '台新活存', `${why}：靠帳號認得的那一個改名，它的交易跟著它`);
  }
});

test('「算在裡面」的帳戶沒有名稱、交易也沒寫帳戶名，或兩邊各存成一個物件：不當成同一個，也不跟空白的混在一起；空白對空白的照樣算。打開 App 對齊，只憑末四碼的一筆都不改掛', () => {
  const odd = () => JSON.parse('{"toString":null}'), GONE = [undefined, null, odd(), [], { label: '薪轉' }, [{ label: '家用' }], ['家用', { label: '家用' }]], ref = (/** @type {string} */ last) => `bank|****${last}|2026-11-07|in|77000|470000|薪資|合成薪水`;
  const paid = { bank: '合作金庫', referenceDate: REF, accounts: [], accountCurrency: { '013355****6602': 'TWD' }, transactions: [{ acctSuffix: '6602', acctMasked: '013355****6602', date: '2026-11-05', summary: '轉帳', direction: 'out', amount: 47000, balance: 53000, note: '812-900100****3301' }] };
  const pairs = /** @type {[any, any, boolean][]} */ ([...GONE.flatMap(name => [...GONE, ''].map(account => [name, account, false])), ...GONE.map(account => ['', account, false]), ['', '', true], ['[object Object]', '[object Object]', true], ['[object Object]', { label: '薪轉' }, false], [0, '0', true], ['0', 0, true], [false, 'false', true]]);
  assert.equal(pairs.length, 69);
  for (const [name, account, same] of pairs) {
    const why = `帳戶 ${JSON.stringify([name])}、交易 ${JSON.stringify([account])}`, lump = mine({ name, balance: 907000, askBank: '台新' });
    const tx = { id: 't', source: 'bank', type: 'income', amount: 77000, account, bankRef: ref('3301') };
    assert.equal(previewBankTxForDb({ accounts: [lump], transactions: [tx], settings: {} }, /** @type {any} */ (paid)).rows[0].type, same ? 'transfer' : 'expense', `${why}：認錯了，付給別人的錢會變成轉給自己`);
    for (const [bankRef, moves] of /** @type {[string, number][]} */ ([[tx.bankRef, 0], [tx.bankRef.replace('****3301', '3301'), 0], [tx.bankRef.replace('****3301', '73301'), 0], [tx.bankRef.replace('****3301', MASK), 1]])) {
      const db = { accounts: [lump, mine({ id: 'other', name: '家用', bank: '台新', accountNo: moves ? '900100773301' : bankRef.split('|')[1].replace(/\*/g, '') })], transactions: [{ ...tx, bankRef }] };
      assert.deepEqual([reconcileBankTxAccountNames(db), db.transactions[0].account], [moves, moves ? '家用' : account], `${why}：打開 App 對齊，記的是 ${bankRef.split('|')[1]}`);
    }
  }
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
  assert.deepEqual(db.accounts, [typed({ bank: '台新國際商業銀行', accountNo: MASK, picked: true })], '只多了帳號、和「他選的」記號；原本記著的銀行寫法不改');
  assert.deepEqual(next(db, [demand({ balance: 370000 })], '2026-12-31'), []);
  assert.deepEqual(db.accounts.map((/** @type {any} */ a) => a.balance), [370000]);
});

test('匯入｜選「是」之後記哪一個帳號：他打的那一串裡有對得上的完整帳號，就留那一段；沒有就用對帳單印的；下一期都不用再問', async () => {
  for (const [accountNo, kept] of [['3301', MASK], ['３３０１', MASK], ['無', MASK], [`812-${MASK}`, MASK], ['900200773301', MASK],
    ['812-900100773301', '900100773301'], ['8120077-900100773301', '900100773301'], ['900100773301（活存）', '900100773301'], ['帳號：900100773301', '900100773301']]) {
    const { db } = await send([mine({ accountNo })], [demand()], '薪轉戶');
    assert.deepEqual(db.accounts.map((/** @type {any} */ a) => [a.id, a.accountNo, a.balance]), [['mine', kept, 407000]], '換成有星號的，他打的中間幾碼就找不回來了');
    assert.deepEqual([next(db, [demand({ balance: 370000 })], '2026-12-31'), db.accounts.map((/** @type {any} */ a) => a.balance)], [[], [370000]], '下一期不用再問');
  }
  for (const [accountNo, masked, suffixOnly] of /** @type {[string, string, boolean][]} */ ([['900100773301（活存）', '****3301', false], ['900100773301（第 2 本）', '****3301', true], ['9001-0077-3301（活存）', '900100ＸＸＸＸ3301', false]])) {
    const db = { accounts: [mine({ accountNo })], transactions: [], settings: {} }, parsed = statement([demand({ masked, suffixOnly })], { accountCurrency: { [masked]: 'TWD' } });
    const { questions } = previewBalancesForDb(db, parsed);
    applyBalancesToDb(db, parsed, { links: accountLinks(questions, say(questions, '薪轉戶')) });
    assert.deepEqual([questions.length, db.accounts[0].accountNo, db.accounts[0].accountNoSuffixOnly], [1, '900100773301', undefined], `對帳單印 ${masked}，也不可以把他打的前面切掉，更不是「只知道末四碼」`);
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

test('匯入｜只問了活存那一列：定存照舊新建，類別是「現金」，不跟著選的那個帳戶', async () => {
  const { db, questions } = await send([mine({ name: '台新', balance: 907000, class: '備用金' })], [demand(), ...THREE()], '台新');
  assert.deepEqual(questions.map((/** @type {any} */ q) => q.at), [[0]], '前提：只有活存那一列拿來問');
  assert.deepEqual(db.accounts.map((/** @type {any} */ a) => [a.balance, a.class]), [[407000, '備用金'], [270000, '現金'], [170000, '現金'], [60000, '現金']]);
});

test('匯入｜好幾張定存選「是，同一筆錢」，但登記的比較新：先照登記的，這幾張不建；換比較新的對帳單來，再問、再換', async () => {
  const mineNow = typed({ name: '台新定存', balance: 500000 });
  const { status, body, db } = await send([mineNow], [demand(), ...THREE()], '台新定存');
  assert.equal(status, 200, JSON.stringify(body));
  assert.deepEqual(db.accounts.find((/** @type {any} */ a) => a.id === 'mine'), { ...mineNow, askBank: '台新' }, '他登記的比較新，餘額、帳號都不動；加起來一樣多也一樣');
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

test('匯入｜定存填的是存單自己的號碼：選「是」之後留著他填的，下一期認得它', async () => {
  for (const accountNo of ['900200777702', '９００２００７７７７０２', '第７張']) {
    const { db } = await send([mine({ name: '台新定存', balance: 500000, accountNo })], [time(500000)], '台新定存');
    assert.deepEqual(db.accounts.map((/** @type {any} */ a) => [a.id, a.accountNo]), [['mine', accountNo]], '換成對帳單印的，他打的就找不回來了');
    assert.deepEqual([next(db, [time(500000)], '2026-12-31'), db.accounts.map((/** @type {any} */ a) => [a.balance, a.balanceAsOf])], [[], [[500000, '2026-12-31']]]);
  }
});

test('匯入｜自動建的定存，到帳戶頁把帳號改成存單自己的號碼：下一期照樣認得它，不用問、也不會多一張', async () => {
  const { db } = await send([mine({ accountNo: MASK, bank: '台新' })], [demand(), time(500000)], null), made = db.accounts.find((/** @type {any} */ a) => a.cdKey);
  const res = await fetch(`${base}/accounts/${made.id}`, { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ accountNo: '900200777702' }) });
  assert.equal(res.status, 200);
  const later = await getDb();
  assert.deepEqual(next(later, [demand(), time(500000)], '2026-12-31'), []);
  assert.deepEqual([sum(later.accounts), later.accounts.map((/** @type {any} */ a) => a.accountNo)], [907000, [MASK, '900200777702']]);
});

test('匯入｜選「是」選錯了的定存，到帳戶頁換成它真正的帳號：名稱說是定存、金額一樣的，下一期重新問；選「不是」就另外建，到期也不會把它歸零', async () => {
  const { db } = await send([mine({ name: '國泰定存', balance: 500000 })], [time(500000)], '國泰定存');
  assert.deepEqual([db.accounts.length, db.accounts[0].cdKey?.length > 0], [1, true], '前提：記成那一張了');
  const res = await fetch(`${base}/accounts/mine`, { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ accountNo: '700700445566' }) });
  assert.equal(res.status, 200);
  const later = await getDb();
  assert.deepEqual(next(later, [time(500000)], '2026-12-31'), [['國泰定存']]);
  applyBalancesToDb(later, statement([demand()], { referenceDate: '2027-07-31' }), { deterministic: true });
  assert.deepEqual(later.accounts.map((/** @type {any} */ a) => [a.name.slice(0, 4), a.balance]), [['國泰定存', 500000], ['台新 定', 0], ['台新 3', 407000]]);
});

test('匯入｜帳號那一格寫「無」的定存選錯了：換成它真正的帳號，就忘掉是哪一張，到期不會把它歸零；之後金額不一樣的定存也不拿它問', async () => {
  for (const accountNo of ['無', '第1張', '忘記了']) for (const right of ['700700445561', '']) {
    const { db } = await send([mine({ name: '老本', balance: 500000, accountNo })], [time(500000)], '老本');
    assert.deepEqual([db.accounts.length, Boolean(db.accounts[0].cdKey), db.accounts[0].accountNo], [1, true, /\d/.test(accountNo) ? accountNo : MASK], '前提：記成那一張了；沒有數字的換成對帳單印的');
    const res = await fetch(`${base}/accounts/mine`, { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ accountNo: right }) });
    assert.equal(res.status, 200);
    const later = await getDb(), why = `原本寫「${accountNo}」，改成「${right}」`;
    assert.deepEqual(next(later, [time(270000), time(170000)], '2026-12-31'), [], `${why}：金額不一樣、名稱也沒說是定存的，不拿它問`);
    applyBalancesToDb(later, statement([demand()], { referenceDate: '2027-07-31' }), { deterministic: true });
    assert.equal(later.accounts.find((/** @type {any} */ a) => a.id === 'mine').balance, 500000, `${why}：別家的定存，不可以歸零`);
  }
});

test('匯入｜一張定存選「是」，但登記的比較新：不記成那一張，只記下還要再問；它後來到期換過一張，下一期還是認得回來', async () => {
  const mineNow = typed({ name: '定存', balance: 170000 });
  const { body, db } = await send([mineNow], [time(170000, '2025/12/03~2026/12/03')], '定存');
  assert.deepEqual([db.accounts, body.skipped], [[{ ...mineNow, askBank: '台新' }], 1], '記成舊的那一張，換過的那一張下次就會被當成新的');
  assert.deepEqual(next(db, [time(170000, '2026/12/03~2027/12/03')], '2026-12-31', '定存'), [['定存']]);
  assert.deepEqual(db.accounts.map((/** @type {any} */ a) => [a.id, a.balance]), [['mine', 170000]], '同一筆錢只有一個帳戶');
});

test('匯入｜活存和定存登記成一筆，登記的比較新：兩題都選它，總數不變；換比較新的對帳單來，就分開記', async () => {
  const lump = typed({ name: '台新', class: '活存＋定存', balance: 920000 });
  const { body, db, questions } = await send([lump], [demand(), ...THREE()], '台新');
  assert.deepEqual(questions.map((/** @type {any} */ q) => q.at), [[0], [1, 2, 3]], '前提：活存、定存各問一題');
  assert.deepEqual([db.accounts, body.skipped], [[{ ...lump, askBank: '台新' }], 4], '記下活存的帳號、定存另外建，就會多算一次定存');
  assert.deepEqual(db.transactions.map((/** @type {any} */ t) => t.account), ['台新', '台新'], '沒有記下帳號，交易也要掛在它底下');
  next(db, [demand(), ...THREE()], '2026-12-31', '台新');
  assert.deepEqual(db.accounts.map((/** @type {any} */ a) => [a.balance, a.class]), [[407000, '活存＋定存'], [270000, '活存＋定存'], [170000, '活存＋定存'], [60000, '活存＋定存']]);
  assert.deepEqual([db.accounts[0].id, db.accounts[0].name], ['mine', '台新'], '原本那個帳戶記成活存');
});

test('匯入｜帳號填好的活存，手填的數字把定存也算進去了：定存選「是」就不另外建', async () => {
  const lump = typed({ balance: 920000, accountNo: MASK, bank: '台新' });
  const { db } = await send([lump], [demand(), ...THREE()], '薪轉戶');
  assert.deepEqual(db.accounts, [lump], '靠帳號認得出來的，不必另外記下要再問');
  assert.deepEqual([next(db, [demand(), ...THREE()], '2026-12-31'), sum(db.accounts)], [[], 907000], '對帳單比較新：它換成活存那一列，定存各自新建');
});

test('匯入｜帳號留空、只填末四碼、前面加銀行代碼、後面寫字、填定存自己的帳號：照實回答，總數都對；登記成一筆的、分開登記的、比對帳單新的舊的都試', async () => {
  const demandNo = ['', '3301', '812-900100773301', '900100773301（活存）'], ownNo = ['8802', '900100778802', OWN];   // 定存有自己的帳號時，兩個帳號都可能被填上去
  for (const [deposit, forms] of /** @type {[any, string[]][]} */ ([[time(500000), demandNo], [apart(500000), [...demandNo, ...ownNo]]])) for (const balanceAsOf of ['2026-12-07', '2026-11-07']) for (const accountNo of forms) {
    const why = `${balanceAsOf}，帳號填「${accountNo}」，定存印 ${deposit.suffix}`, more = { accountCurrency: { [MASK]: 'TWD', [OWN]: 'TWD' } }, saved = { balanceAsOf, balanceSource: 'manual' };
    const lump = await send([mine({ name: '台新', balance: 907000, accountNo, ...saved })], [demand(), deposit], '台新', more);
    assert.deepEqual([lump.status, sum(lump.db.accounts)], [200, 907000], `登記成一筆，${why}`);
    const two = await send([mine({ balance: 407000, accountNo: '900100773301', ...saved }), mine({ id: 'cd', name: '台新定存', balance: 500000, accountNo, ...saved })], [demand(), deposit], '台新定存', more);
    assert.deepEqual([two.status, sum(two.db.accounts), two.db.accounts.length], [200, 907000, 2], `分開登記，${why}`);
  }
});

test('匯入｜規則卡讀的定存選了「是」，下一期改由說得出「這是定存」的那條路讀：再問一次，不會多建一個', async () => {
  const more = { accountCurrency: { [MASK]: 'TWD', [OWN]: 'TWD' } };
  const { db } = await send([mine({ accountNo: '900100773301' }), mine({ id: 'cd', name: '台新定存', balance: 500000 })], [demand({ kind: undefined }), { ...apart(500000), kind: undefined }], '台新定存', more);
  assert.deepEqual(db.accounts.map((/** @type {any} */ a) => [a.id, a.balance, a.accountNo]), [['mine', 407000, '900100773301'], ['cd', 500000, OWN]], '前提：規則卡只說得出帳號');
  assert.deepEqual([next(db, [demand({ balance: 410000 }), apart(500000)], '2026-12-31', '台新定存'), sum(db.accounts), db.accounts.length], [[['台新定存']], 910000, 2]);
  assert.deepEqual(next(db, [demand({ balance: 410000 }), apart(500000)], '2027-01-31'), [], '認得是哪一張了，不用再問');
});

test('匯入｜名稱、金額都看不出是定存，選過「算在裡面」的：下一份來、金額變了還是會問；說過不是，再來新的一張也還是會問', async () => {
  const save = mine({ id: 'old', name: '老本', balance: 500000, balanceAsOf: '2026-12-07', balanceSource: 'manual' }), known = mine({ accountNo: MASK, bank: '台新' });
  const renewed = () => [demand({ balance: 411000 }), time(274000, '2026/12/17~2027/12/17'), time(170000), time(60000)];
  assert.deepEqual(at([known, save], renewed()), [], '前提：沒有記下來，只看這一份是看不出來的');
  const start = async () => (await send([known, save], [demand(), ...THREE()], '老本')).db;
  const db = await start();
  assert.equal(sum(db.accounts), 907000, '前提：登記的比較新，這次照它的數字');
  assert.deepEqual([next(db, renewed(), '2026-12-31', '老本'), sum(db.accounts)], [[['老本']], 411000 + 504000]);
  const no = await start();
  assert.deepEqual([next(no, renewed(), '2026-12-31'), sum(no.accounts)], [[['老本']], 411000 + 504000 + 500000], '說不是，就各記各的');
  assert.deepEqual([next(no, renewed(), '2027-01-31'), next(no, [...renewed(), time(7000)], '2027-02-28')], [[], [['老本']]], '沒有新的一張就不問；多問一次，他再說一次不是就好');
  const other = statement(renewed().slice(1), { bank: '國泰世華銀行', referenceDate: '2026-12-31' });
  assert.deepEqual(previewBalancesForDb(await start(), other).questions.map(names), [], '別家銀行的定存，不拿它問');
  const put = await fetch(`${base}/accounts/old`, { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ askBank: '國泰世華銀行' }) });
  assert.deepEqual([put.status, (await getDb()).accounts.find((/** @type {any} */ a) => a.id === 'old').askBank], [200, '台新'], '這一格由匯入寫，表單送來的不算');
  const broken = { ...await getDb(), accounts: [{ ...save, askBank: 7 }] };
  assert.equal(/** @type {any} */ (sanitizeDbForWrite(/** @type {any} */ (broken), { mode: 'strip' })).accounts[0].askBank, undefined, '改壞的備份檔：不是文字的丟掉');
});

test('匯入｜一題列出好幾個帳戶、選了其中一個「算在裡面」：只記在選的那一個，另一個一個字都不動', async () => {
  const picked = typed({ name: '台新定存', balance: 500000 }), other = typed({ id: 'other', name: '國泰定存', balance: 300000 });
  const { db, questions } = await send([picked, other], [...THREE()], '台新定存', ONLY);
  assert.deepEqual(questions.map(names), [['台新定存', '國泰定存']], '前提：兩個都列出來');
  assert.deepEqual(db.accounts, [{ ...picked, askBank: '台新' }, other], '另一個也記，下個月就拿台新的定存去問它');
});

test('匯入｜選過「算在裡面」：中間匯了別家銀行的、或同一家另一份對帳單（家人的），不管那一份怎麼答，下一次還是會問，不會多建', async () => {
  const save = typed({ id: 'old', name: '老本', balance: 500000 }), home = typed({ id: 'home', name: '家人定存', balance: 77000 });
  const renewed = [demand({ balance: 411000 }), time(274000, '2026/12/17~2027/12/17'), time(170000), time(60000)];
  const start = async () => (await send([mine({ accountNo: MASK, bank: '台新' }), save, home], [demand(), ...THREE()], '老本')).db;
  const other = demand({ suffix: '7702', masked: '900200****7702', balance: 7000 }), deposit = (/** @type {number} */ balance) => ({ ...other, kind: 'time', period: '2026/07/07~2027/07/07', balance });
  /** 中間那一份 @param {any} db @param {any[]} rows @param {any} more @param {string} [pick] */
  const between = (db, rows, more, pick) => {
    const parsed = statement(rows, { referenceDate: '2026-12-10', accountCurrency: { [other.masked]: 'TWD' }, ...more }), { questions } = previewBalancesForDb(db, parsed);
    assert.ok(questions.length && questions.every((/** @type {any} */ q) => names(q).includes('老本')), '前提：這一份每一題都有列到它');
    applyBalancesToDb(db, parsed, { links: accountLinks(questions, say(questions, pick)) });
    return db.accounts.find((/** @type {any} */ a) => a.id === 'old');
  };
  for (const [why, rows, more, pick] of /** @type {[string, any[], any, string|undefined][]} */ ([
    ['別家的活存', [other], { bank: '合作金庫' }, undefined], ['別家的定存，金額剛好一樣', [deposit(500000)], { bank: '合作金庫' }, undefined], ['同一家的另一本活存', [other], {}, undefined],
    ['同一家另一份的定存，說不是', [other, deposit(270000)], {}, undefined], ['同一家另一份的定存，是另一個帳戶的', [deposit(77000), deposit(170000)], {}, '家人定存'],
  ])) {
    const db = await start(), before = structuredClone(db.accounts.find((/** @type {any} */ a) => a.id === 'old'));
    assert.deepEqual([before.askBank, between(db, rows, more, pick)], ['台新', before], `${why}：說它不是老本，沒有收回「台新那幾張定存算在老本裡」`);
    const total = sum(db.accounts), asks = next(db, renewed, '2026-12-31', '老本');
    assert.deepEqual([asks.length, asks[0]?.includes('老本'), sum(db.accounts) - total], [1, true, 4000 + 4000], `${why}：不問就會多建三張，同一筆錢算兩次`);
  }
  const picked = await start();
  assert.equal(between(picked, [other], {}, '老本').askBank, undefined, '選了它、記成那一本活存的，下次認得出來，用不著這個記號');
  assert.equal(between(await start(), [other], { bank: '合作金庫' }, '老本').askBank, '台新', '記成別家銀行那一列的：以前匯過的台新交易，還是只能靠名字認');
});

test('匯入｜簽帳金融卡明細不印定存：登記成一筆的選了「是」，數字比較新就先不記成活存，等綜合對帳單來再分開', async () => {
  const lump = typed({ name: '台新', balance: 907000 }), { db, questions } = await send([lump], [debit()], '台新', ONLY);
  assert.deepEqual([questions.map(names), db.accounts], [[['台新']], [{ ...lump, askBank: '台新' }]], '記成末 3301，下一份明細就會不問一聲、把整筆換成活存那一列');
  assert.deepEqual(db.transactions.map((/** @type {any} */ t) => t.account), ['台新', '台新']);
  const again = statement([debit()], { ...ONLY, referenceDate: '2026-12-31' });
  assert.deepEqual(previewBalancesForDb(db, again).questions.map(names), [['台新']], '下一份明細還是先問');
  next(db, [demand(), ...THREE()], '2026-12-31', '台新');
  assert.equal(sum(db.accounts), 907000);
  const small = await send([typed({ balance: 407000 })], [debit()], '薪轉戶', ONLY);
  assert.equal(small.db.accounts[0].accountNo, '****3301', '登記的沒有比較多：照活存記下帳號，下次不用再問');
});

test('匯入｜選了「算在裡面」的帳戶沒有記下帳號：匯過它的交易，別家銀行轉給它的就算自己轉自己，不是支出', async () => {
  const from = { bank: '合作金庫', referenceDate: REF, accounts: [], accountCurrency: { '013355****6602': 'TWD' },
    transactions: [{ acctSuffix: '6602', acctMasked: '013355****6602', date: '2026-11-05', summary: '轉帳', direction: 'out', amount: 47000, balance: 53000, note: `812-${MASK}` }] };
  const type = (/** @type {any} */ db) => previewBankTxForDb(db, /** @type {any} */ (from)).rows[0].type, lump = typed({ name: '台新', balance: 907000 });
  assert.equal(type({ accounts: [lump], transactions: [], settings: {} }), 'expense', '前提：還沒匯過台新，看不出那是自己的帳號');
  const { db } = await send([lump], [demand(), time(500000)], '台新');
  assert.deepEqual([db.accounts.map((/** @type {any} */ a) => a.accountNo), type(db)], [[undefined], 'transfer']);
  // 帳本裡的銀行交易記著自己是哪個帳號的（bankRef）：兩種寫法、印完整帳號的（中間有橫線也算）、只記了末四碼的都認得；只看得到三碼的不算，別人的帳號也可能這三碼
  const kind = (/** @type {string} */ ref, /** @type {string} */ note, /** @type {any[]} */ accounts = [{ ...lump, askBank: '台新' }], /** @type {any} */ more = {}) => previewBankTxForDb({ accounts, transactions: [{ source: 'bank', account: '台新', bankRef: `${ref}|2026-11-07|in|7|7||`, ...more }], settings: {} },
    /** @type {any} */ ({ ...from, transactions: [{ ...from.transactions[0], note }] })).rows[0].type;
  assert.deepEqual([kind(`bank|${MASK}`, '****3301'), kind('bank|900100773301', '****3301'), kind('bank|3301', '****3301'), kind(`bank2|國泰世華銀行|${MASK}`, '****3301'), kind('bank2|國泰世華銀行|900-100-773301', '****3301'), kind('bank|900300****162', '****162')],
    ['transfer', 'transfer', 'transfer', 'transfer', 'transfer', 'expense']);
  assert.equal(kind(`bank|${MASK}`, '****3301', undefined, { ledger: 'card' }), 'expense', '信用卡費的明細寫的是卡名，跟帳戶同名也證明不了那是自己的帳號');
  assert.equal(kind(`bank|${MASK}`, '****3301', undefined, { source: undefined }), 'expense', '手動記的，帶著銀行編號（改過的備份檔才會有）也證明不了');
  assert.equal(kind(`bank|${MASK}`, '****3301', []), 'expense', '帳戶已經刪掉的（例如以前幫家人匯過），舊交易還留著，轉給它的是支出');
  assert.equal(kind(`bank|${MASK}`, '****3301', [{ ...lump, askBank: '台新', type: undefined, currency: undefined }]), 'transfer', '舊資料沒寫種類和幣別，當成台幣的現金帳戶');
  for (const [why, more] of /** @type {[string, any][]} */ ([['帳號填好了', { accountNo: '900200777702' }], ['沒填帳號，也沒說過「算在裡面」', {}], ['記成某一張定存的', { picked: true, bank: '台新', cdKey: '台新|3301|TWD|2026/07/07~2027/07/07|500000|#1' }],
    ['美元', { askBank: '台新', currency: 'USD' }], ['房子', { askBank: '台新', type: 'other' }]])) {
    assert.equal(kind(`bank|${MASK}`, '****3301', [mine({ name: '台新', ...more })]), 'expense', `現在這個「台新」${why}：同名的舊交易不是它的，是以前刪掉的那一個`);
  }
});

/** 名稱認不出來的樣子：沒有這一格、null、空白、全形空白、讀不出來、空清單、物件（變成文字全都是「[object Object]」） */
const NAMELESS = () => /** @type {[string, any][]} */ ([['沒有這一格', undefined], ['null', null], ['空字串', ''], ['空白', '  '], ['全形空白', '　'], ['讀不出來', JSON.parse('{"toString":null}')], ['空清單', []], ['物件', { label: '薪轉' }]]);
const UNNAMED = '這個帳戶沒有名稱。請先到「銀行帳戶」幫它取名，再上傳一次。';
/** 合作金庫的對帳單：薪水 15,000，轉給末 3301 那個帳戶 47,000 */
const PAID = () => {
  const other = { acctSuffix: '6602', acctMasked: '013355****6602' };
  return statement([], { bank: '合作金庫', accountCurrency: { [other.acctMasked]: 'TWD' }, transactions: [{ ...TX[0], ...other, amount: 15000, balance: 100000 }, { ...TX[1], ...other, amount: 47000, balance: 53000, note: `812-${MASK}` }] });
};
/** 真的匯進去（這一份沒有要回答的題目），回匯完的帳本 @param {any} [paid] */
async function pay(paid = PAID()) {
  const aiTicket = issueAiTicket({ parsed: structuredClone(paid), aiModel: 'claude-haiku-4-5-20251001' });
  const res = await fetch(`${base}/bank-statement/apply`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ useAi: true, aiTicket, accountAnswers: [] }) });
  assert.equal(res.status, 200, JSON.stringify(await res.json()));
  return getDb();
}
/** 打開 App 會做的那一步：交易上的帳戶名對齊到現在的名字；回對齊完的帳本 */
async function reopen() {
  assert.equal((await fetch(`${base}/accounts/reconcile-names`, { method: 'POST' })).status, 200);
  return getDb();
}
const allMine = (/** @type {any[]} */ questions) => questions.map(q => ({ q, id: 'mine' }));

test('匯入｜選了「算在裡面」的帳戶沒有名稱、空白、或讀不出來：不收，帳本一個字都不動；到帳戶取好名字再匯，別家銀行轉給它的才認得，之後改名也跟著', async () => {
  for (const [why, name] of NAMELESS()) {
    const lump = typed({ name, balance: 907000 }), rows = [demand(), time(500000)], hand = { id: 'cash', date: '2026-11-07', type: 'expense', category: '餐飲', amount: 7, account: '台新 3301（新臺幣活存）' };
    if (typeof name !== 'string') assert.equal((await send([{ ...lump, askBank: '台新' }], rows, allMine)).status, 409, `${why}：以前就說過「算在裡面」也一樣，上一期的交易寫的是對帳單上的名字，認不出是它的`);
    const book = await getDb();
    Object.assign(book, { accounts: [structuredClone(lump)], transactions: [{ ...hand }] });
    await saveDb(book);
    const before = structuredClone(await getDb()), refused = await send([lump], rows, allMine, {}, [hand]);
    assert.deepEqual([refused.questions.length, refused.status], [2, 409], `前提：活存、定存各問一題，都選它｜${why}`);
    assert.equal(refused.body.error, '有帳戶沒有名稱，這次沒有匯入。請先到「銀行帳戶」幫它取名，再上傳一次。', why);
    assert.deepEqual([refused.db.accounts, refused.db.transactions], [before.accounts, before.transactions], `${why}：帳戶、交易都不動，也不替他取名字`);

    await put('mine', { name: '薪轉' });
    const second = await send((await getDb()).accounts, rows, allMine);
    assert.equal(second.status, 200, JSON.stringify(second.body));
    assert.deepEqual([second.db.accounts.length, second.db.accounts[0].name, second.db.accounts[0].balance, second.db.accounts[0].accountNo, owners(second.db)], [1, '薪轉', 907000, undefined, ['薪轉', '薪轉']], why);
    assert.equal((await pay()).transactions.find((/** @type {any} */ t) => t.amount === 47000)?.type, 'transfer', `${why}：算成支出，那個月的支出就多 47,000`);
    assert.deepEqual(owners((await put('mine', { name: '薪資戶' })).db).slice(0, 2), ['薪資戶', '薪資戶'], `${why}：之後改名，它的交易跟著改`);
  }
});

/** 名稱空白的帳戶以前匯過的一筆銀行交易 @param {string} [who] 哪家銀行、哪個帳號（bankRef 前段） @param {any} [more] */
const past = (who = `bank|${MASK}`, more = {}) => JSON.parse(JSON.stringify({ id: 'old', date: '2026-10-07', type: 'income', category: '薪資', amount: 7000, account: '', source: 'bank', bankRef: `${who}|2026-10-07|in|7000|60000|薪資|合成薪水`, ...more }));   // 轉一次 JSON：寫 undefined 的就是沒有那一格

test('匯入｜名稱空白、說過「算在裡面」的帳戶：帳本裡有它以前的銀行交易，才不用先取名；第一次選的、只選過定存的、看不出是不是它的，都要先取', async () => {
  const rows = [demand(), time(500000)], quiet = { transactions: [] }, tails = { accountCurrency: { '****3301': 'TWD' }, transactions: TX.map(t => ({ ...t, acctMasked: '****3301' })) };
  const printed = (/** @type {string[]} */ ...accts) => ({ transactions: accts.flatMap(acctMasked => TX.map(t => ({ ...t, acctMasked }))) }), FULL = '900100773301';   // 明細印的跟概要不一樣
  const [only, whole] = ['****3301', FULL].map(masked => [demand({ masked }), time(500000)]);   // 概要只印末四碼、印全號
  for (const [why, before, more, statementRows, status, first] of /** @type {[string, any[], any, any[], number, boolean?][]} */ ([
    ['同一家銀行、同一個帳號', [past()], {}, rows, 200], ['同一個帳號，另一種寫法', [past('bank2|台新國際商業銀行|900-100****3301')], {}, rows, 200],
    ['只選過定存，沒有匯過它的交易', [], {}, rows, 409], ['只選過定存，這一期也沒有交易', [], quiet, rows, 409],
    ['沒說過「算在裡面」', [past()], {}, rows, 409, true], ['沒說過，這一期也沒有交易', [past()], quiet, rows, 409, true],
    ['交易寫的是一個空格', [past(undefined, { account: ' ' })], {}, rows, 409], ['交易沒寫帳戶名', [past(undefined, { account: undefined })], {}, rows, 409],
    ['別家銀行的交易', [past(`bank2|合作金庫|${MASK}`)], {}, rows, 409], ['別家銀行的，這一期沒有交易', [past(`bank2|合作金庫|${MASK}`)], quiet, rows, 409],
    ['舊交易是台新的，這一份是別家銀行的', [past()], { bank: '合作金庫' }, rows, 409], ['舊交易是台新的，這一份是別家銀行的、也沒有交易', [past()], { bank: '合作金庫', ...quiet }, rows, 409],
    ['末四碼一樣，前面不一樣', [past('bank|900200****3301')], {}, rows, 409], ['末四碼一樣、前面不一樣，這一期沒有交易', [past('bank|900200****3301')], quiet, rows, 200],
    ['舊交易只看得到末四碼', [past('bank|****3301')], {}, rows, 409], ['舊交易只記了末四碼', [past('bank|3301')], {}, rows, 409],
    ['對帳單也只印末四碼', [past('bank|****3301')], tails, only, 409], ['對帳單也只印末四碼，這一期沒有交易', [past('bank|****3301')], { ...tails, ...quiet }, only, 200],
    ['概要印遮罩、明細印全號，舊交易寫的是全號', [past(`bank2|台新|${FULL}`)], printed(FULL), rows, 200], ['明細印全號，舊交易寫的是概要那一種', [past()], printed(FULL), rows, 200],
    ['明細印的全號不是同一個', [past('bank2|台新|900100883301')], printed(FULL), rows, 409], ['明細印了兩個全號，只認得其中一個', [past(`bank2|台新|${FULL}`)], printed(FULL, '900100883301'), rows, 409],
    ['概要的遮罩以前有過，明細印了兩個全號', [past()], printed(FULL, '900100883301'), rows, 409], ['概要的遮罩以前有過，以前印的是另一個全號', [past(), past('bank2|台新|900100883301', { id: 'old2' })], printed(FULL), rows, 409],
    ['概要印全號、明細印遮罩，舊交易寫的是全號', [past(`bank2|台新|${FULL}`)], {}, whole, 200], ['概要印全號、明細印遮罩，以前還有另一個全號', [past(`bank2|台新|${FULL}`), past('bank2|台新|900100883301', { id: 'old2' })], {}, whole, 409],
    ['概要的遮罩以前有過，明細的遮罩露出來的比較少', [past()], printed('9001****3301'), rows, 409],
    ['明細只印末四碼，概要那一種以前有過', [past()], printed('****3301'), rows, 409], ['概要只印末四碼，明細印得比較完整', [past()], {}, only, 200],
    ['以前和概要都只有末四碼，明細印全號', [past('bank|****3301')], printed(FULL), only, 409], ['舊交易寫的是全號，明細只印末四碼', [past(`bank2|台新|${FULL}`)], printed('****3301'), whole, 409],
    ['舊交易記了末五碼，對帳單印的就是那五碼', [past('bank|13301')], { accountCurrency: { 13301: 'TWD' }, ...printed('13301') }, [demand({ masked: '13301' }), time(500000)], 409],
    ['手動記的，帶著銀行編號', [past(undefined, { source: undefined })], quiet, rows, 409], ['寫著從對帳單來、卻沒有銀行編號，看不出是哪一家', [past(undefined, { bankRef: undefined })], quiet, rows, 409], ['信用卡費的', [past(undefined, { ledger: 'card' })], quiet, rows, 409],
  ])) for (const name of status === 200 ? ['', '  ', '　', '\n'] : ['']) {
    const lump = typed({ name, balance: 907000, ...(first ? {} : { askBank: '台新' }) }), book = before.map(t => t.account === '' ? { ...t, account: name } : t), where = `${why}｜${JSON.stringify(name)}`;
    const page = open([lump], statementRows, { transactions: TX, ...more }, {}, book); for (const n of [0, 1]) page.pick(n, 0);
    assert.deepEqual([page.ok.disabled, page.one('[data-bk-left]'), page.note(0, 0) === UNNAMED], status === 200 ? [false, '', false] : [true, '選到的帳戶沒有名稱', true], `${where}：畫面`);
    const sent = await send([lump], statementRows, allMine, more, book);
    assert.deepEqual([sent.questions.length, sent.status, sent.db.accounts.length, sent.db.accounts[0].balance], [2, status, 1, 907000], where);
    if (status === 409) { assert.deepEqual([sent.body.error.slice(0, 6), sent.db.transactions], ['有帳戶沒有名', JSON.parse(JSON.stringify(book))], where); continue; }
    if (!more.transactions) assert.deepEqual(owners(sent.db), [name, name, name], `${where}：這一期的交易照樣掛在它底下`);
  }
  // 舊交易是另一個也說過「算在裡面」的帳戶的，同一家銀行、同一個帳號：證明不了空白的這一個
  const home = mine({ id: 'home', name: '家用', balance: 7, askBank: '台新' }), its = [past(undefined, { account: '家用' })];
  assert.deepEqual([(await send([typed({ name: '', balance: 907000, askBank: '台新' }), home], rows, allMine, {}, its)).status, (await send([typed({ balance: 907000, askBank: '台新' }), home], rows, allMine, {}, its)).status], [409, 200]);
  // 沒有這一格、讀不出來、存成物件的：舊交易壞成一樣的，也證明不了
  for (const [why, name] of NAMELESS().filter(([, value]) => typeof value !== 'string')) {
    const lump = typed({ name, balance: 907000, askBank: '台新' }), book = [past(undefined, { account: name })];
    const page = open([lump], rows, { transactions: TX }, {}, book); for (const n of [0, 1]) page.pick(n, 0);
    assert.deepEqual([page.ok.disabled, page.one('[data-bk-left]')], [true, '選到的帳戶沒有名稱'], why);
  }
});

test('匯入｜名稱空白的帳戶，同一份對帳單選了兩列活存：這一期有交易、又認不出來的那一列在，就要先取名，哪一列先問都一樣', async () => {
  const OTHER = '900100****7702', second = demand({ suffix: '7702', masked: OTHER, balance: 53000 }), lump = typed({ name: '', balance: 907000, askBank: '台新' });
  const more = { accountCurrency: { [MASK]: 'TWD', [OTHER]: 'TWD' }, transactions: [...TX, { ...TX[0], acctSuffix: '7702', acctMasked: OTHER, amount: 7000, balance: 53000 }] };
  for (const rows of [[demand(), second, time(447000)], [second, demand(), time(447000)]]) {
    const page = open([lump], rows, more, {}, [past()]); for (const n of [0, 1, 2]) page.pick(n, 0);
    assert.deepEqual([page.questions.map((/** @type {any} */ q) => q.suffix), page.ok.disabled], [[...rows.slice(0, 2).map(row => row.suffix), '3301'], true]);
    const why = `先問末 ${rows[0].suffix}`, all = await send([lump], rows, allMine, more, [past()]);
    assert.deepEqual([all.status, all.db.transactions.length], [409, 1], why);
    const part = await send([lump], rows, questions => questions.map(q => ({ q, id: q.suffix === '7702' ? null : 'mine' })), more, [past()]);
    assert.deepEqual([part.status, sum(part.db.accounts)], [200, 907000 + 53000], `${why}：第一次選的那一列說不是，以前認過的照樣匯得進來`);
    assert.equal((await send([lump], rows, allMine, more, [past(), past(`bank|${OTHER}`, { id: 'old2' })])).status, 200, `${why}：兩列以前都認過`);
    assert.equal((await send([lump], rows, allMine, { ...more, transactions: TX }, [past()])).status, 200, `${why}：末 7702 這一期沒有交易，沒有東西要掛到它名下`);
  }
  // 兩列末四碼一樣、前面不一樣：看交易是哪一列的，不能只看末四碼
  const TWIN = '900200****3301', tails = { accountCurrency: { [MASK]: 'TWD', [TWIN]: 'TWD' } };
  for (const [its, other, status] of [[MASK, TWIN, 200], [TWIN, MASK, 409]]) {
    const rows = [demand({ masked: its }), demand({ masked: other, balance: 53000 })], transactions = TX.map(t => ({ ...t, acctMasked: its }));
    assert.equal((await send([lump], rows, allMine, { ...tails, transactions }, [past()])).status, status, `這一期的交易是 ${its} 的`);
  }
  const home = mine({ id: 'home', name: '家用', balance: 7, bank: '台新', accountNo: TWIN }), sheet = { ...tails, transactions: TX.map(t => ({ ...t, acctMasked: TWIN })) };
  const sent = await send([lump, home], [demand({ balance: 53000 }), demand({ masked: TWIN }), time(500000)], allMine, sheet, [past()]);
  assert.deepEqual([sent.questions.length, sent.status, owners(sent.db)], [2, 200, ['', '家用', '家用']], '這一期的交易都是「家用」的，末四碼剛好一樣：空白的那一個沒有東西要掛上去，不用先取名');
});

test('匯入｜名稱空白的帳戶：同一份對帳單再送一次，沒有新的交易要掛到它名下，只印末四碼也不用先取名；多了一筆新的才要', async () => {
  const TAIL = '****3301', rows = [demand({ masked: TAIL }), time(500000)], more = { accountCurrency: { [TAIL]: 'TWD' }, transactions: TX.map(t => ({ ...t, acctMasked: TAIL })) };
  const first = await send([typed({ name: '薪轉', balance: 907000 })], rows, allMine, more);
  assert.deepEqual([first.status, owners(first.db)], [200, ['薪轉', '薪轉']], '前提：第一次真的匯進來了');
  const lump = typed({ name: '', balance: 907000, askBank: '台新' }), book = first.db.transactions.map((/** @type {any} */ t) => ({ ...t, account: '' }));   // 名稱是空白的時候匯進來的，帳本裡就長這樣
  const news = { ...more, transactions: [{ ...TX[0], acctMasked: TAIL, date: '2026-11-01', amount: 7, balance: 393000 }, ...more.transactions] };
  for (const [why, sheet, status, count] of /** @type {[string, any, number, number][]} */ ([['同一份', more, 200, 2], ['多了一筆新的', news, 409, 2]])) {
    const page = open([lump], rows, sheet, {}, book); for (const n of [0, 1]) page.pick(n, 0);
    assert.equal(page.ok.disabled, status === 409, `${why}：畫面`);
    const sent = await send([lump], rows, allMine, sheet, book);
    assert.deepEqual([sent.status, sent.db.transactions.length, sent.db.accounts[0].balance], [status, count, 907000], why);
  }
  // 同一天兩筆一模一樣的（印不出餘額），帳本裡只有一筆：第二筆是新的
  const same = { ...TX[0], acctMasked: TAIL, balance: null }, once = past(undefined, { bankRef: `bank|${TAIL}|${same.date}|in|77000||薪資|合成薪水` });
  for (const [transactions, blocked] of /** @type {[any[], boolean][]} */ ([[[same], false], [[same, same], true]])) {
    const page = open([lump], rows, { ...more, transactions }, {}, [once]); for (const n of [0, 1]) page.pick(n, 0);
    assert.equal(page.ok.disabled, blocked, `對帳單上有 ${transactions.length} 筆`);
  }
});

test('匯入｜名稱空白的帳戶：預覽開著的時候取了名、或舊交易不見了，照舊的預覽送出去不收', async () => {
  const rows = [demand(), time(500000)], lump = typed({ name: '', balance: 907000, askBank: '台新' }), stale = /跟預覽的時候不一樣，這次沒有匯入/;
  const seen = (/** @type {any[]} */ before) => { const page = open([lump], rows, { transactions: TX }, {}, before); return () => allMine(JSON.parse(JSON.stringify(page.questions))); };
  for (const [why, accounts, before, answers] of /** @type {[string, any[], any[], any][]} */ ([
    ['取了名', [{ ...lump, name: '薪轉' }], [past()], seen([past()])], ['舊交易刪掉了', [lump], [], seen([past()])], ['舊交易改掛別的帳戶', [lump], [past(undefined, { account: '家用' })], seen([past()])],
    ['當時還沒有舊交易', [lump], [past()], seen([])],
  ])) {
    const sent = await send(accounts, rows, answers, {}, before);
    assert.equal(sent.status, 409, why); assert.match(sent.body.error, stale, why);
    assert.deepEqual([sent.db.accounts, sent.db.transactions], [accounts, before], `${why}：帳本不動`);
  }
});

test('匯入｜兩個帳戶的名稱都是空白：匯得進來；其中一個取了名，另一個也說過「算在裡面」的，分不出舊交易是誰的，先不動；沒說過的跟著改。兩種，別家銀行轉給它的都不算支出', async () => {
  const rows = [demand(), time(500000)], lump = typed({ name: '', balance: 907000, askBank: '台新' });
  for (const [why, more, want] of /** @type {[string, any, string][]} */ ([['也說過', { askBank: '台新' }, ''], ['沒說過', {}, '薪轉']])) {
    const sent = await send([lump, mine({ id: 'twin', name: '', balance: 7, ...more })], rows, allMine, {}, [past()]);
    assert.deepEqual([sent.status, sent.db.accounts.map((/** @type {any} */ a) => a.balance), owners(sent.db)], [200, [907000, 7], ['', '', '']], why);
    const named = (await put('mine', { name: '薪轉' })).db;
    assert.deepEqual([owners(named), previewBankTxForDb(named, /** @type {any} */ (PAID())).rows[1].type], [[want, want, want], 'transfer'], why);
  }
});

/** 銀行帳戶頁存一次：編號不是文字的，連打開時看到的整筆一起送 @param {any} acc 打開時看到的那一筆 @param {any} patch */
async function save(acc, patch) {
  const res = await fetch(`${base}/accounts/${encodeURIComponent(acc.id)}`, { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify(typeof acc.id === 'string' ? patch : { ...patch, seen: acc }) });
  return { status: res.status, body: await res.json(), db: await getDb() };
}
/** 頁面讀到的帳戶 @returns {Promise<any[]>} */
const listed = async () => /** @type {any} */ (await (await fetch(`${base}/db`)).json()).accounts;

test('匯入｜沒有名稱、編號是數字的帳戶：先擋下來；到「銀行帳戶」取了名再匯，還是同一個帳戶、同一筆錢，別家銀行轉給它的不算支出', async () => {
  const rows = [demand(), time(500000)], paid = PAID(), to = (/** @type {any[]} */ questions) => questions.map(q => ({ q, id: q.choices[0].id }));
  for (const t of paid.transactions) t.date = t.date.replace('-11-', '-12-');
  for (const id of [7, 0]) for (const [name, value] of NAMELESS()) {
    const why = `編號 ${id}｜${name}`, lump = typed({ id, name: value, balance: 907000 });
    const first = await send([lump], rows, to), old = to(first.questions);
    assert.deepEqual([first.status, first.body.error.slice(0, 6), first.db.transactions], [409, '有帳戶沒有名', []], why);
    const [seen] = await listed(), named = await save(seen, { name: '薪轉', type: 'cash', currency: 'TWD', class: '現金', balance: 907000 });
    assert.deepEqual([named.status, named.db.accounts.map((/** @type {any} */ a) => [a.id, a.name, a.balance, a.balanceAsOf])], [200, [[id, '薪轉', 907000, '2026-12-07']]], `${why}：編號還是數字，沒有多一個帳戶，日期也沒動`);
    const again = await send(named.db.accounts, rows, () => old);
    assert.equal(again.status, 409, why); assert.match(again.body.error, /跟預覽的時候不一樣/, `${why}：取名以前開的預覽不算數`);
    assert.equal((await send(again.db.accounts, rows, to)).status, 200, why);
    const db = await pay(paid), { income, expense, net } = computeCashflow(db, '2026-12');
    assert.deepEqual([income, expense, net], [15000, 0, 15000], `${why}：轉給它的 47,000 是自己轉自己`);
    assert.deepEqual(db.accounts.map((/** @type {any} */ a) => [a.id, a.name, a.balance, a.balanceAsOf]), [[id, '薪轉', 907000, '2026-12-07']], why);
  }
});

test('存檔｜帳戶的編號是數字、或跟別人重複：存的時候對不上打開時看到的那一筆就不存，不會寫到別的帳戶', async () => {
  const acc = (/** @type {any} */ id, more = {}) => mine({ id, name: '甲', balance: 7, ...more }), same = /跟打開的時候不一樣，這次沒有存/, broken = /編號壞了/;
  /** @param {any[]} now 存檔時的帳戶 @param {any} seen 打開時看到的 */
  const go = async (now, seen, patch = { name: '乙' }) => {
    const book = await getDb(); Object.assign(book, { accounts: structuredClone(now), transactions: [] }); await saveDb(book);
    const view = (await listed()).find(a => a.id === seen.id), sent = await save({ ...view, ...seen }, patch);
    return [sent.status, sent.db.accounts.map((/** @type {any} */ a) => [a.id, a.name]), String(sent.body.error ?? '')];
  };
  for (const id of [7, 0, 7.5, '7', '07', 'a/b?c#d 100%']) assert.deepEqual(await go([acc('別的'), acc(id)], { id }), [200, [['別的', '甲'], [id, '乙']], ''], `編號 ${JSON.stringify(id)}`);
  assert.deepEqual(await go([acc('7', { name: '文字的' }), acc(7)], { id: 7 }), [200, [['7', '文字的'], [7, '乙']], ''], '數字的跟文字的都有：只改他打開的那一個');
  assert.deepEqual(await go([acc('7'), acc(7, { name: '數字的' })], { id: '7' }), [200, [['7', '乙'], [7, '數字的']], '']);
  for (const [why, now, seen, status, message] of /** @type {[string, any[], any, number, RegExp][]} */ ([
    ['打開之後，數字的換成文字的', [acc('7')], { ...acc(7), accountNoSet: false, accountNoLast4: '' }, 404, /./],
    ['打開之後，換成別的帳戶，編號一樣', [acc(7, { name: '丙' })], { id: 7, name: '甲' }, 409, same], ['打開之後，餘額變了', [acc(7, { balance: 77 })], { id: 7, balance: 7 }, 409, same],
    ['兩個都是 7', [acc(7), acc(7, { name: '丙' })], { id: 7 }, 409, broken], ['兩個文字的一樣', [acc('x'), acc('x', { name: '丙' })], { id: 'x' }, 409, broken],
    ['07 跟 7 不是同一個', [acc('7')], { id: '07' }, 404, /./],
  ])) {
    const [code, accounts, error] = await go(now, seen);
    assert.deepEqual([code, accounts], [status, now.map(a => [a.id, a.name])], `${why}：一個都不動`); assert.match(String(error), message, why);
  }
  // 不是只比名稱、餘額：別的格子變了，也可能是換了一個帳戶
  for (const [what, now, opened] of /** @type {[string, any, any][]} */ ([
    ['幣別', { currency: 'USD' }, { currency: 'TWD' }], ['種類', { type: 'other' }, { type: 'cash' }], ['類別', { class: '緊急預備' }, { class: '現金' }],
    ['餘額的日期', { balanceAsOf: '2026-12-20' }, { balanceAsOf: '2026-12-07' }], ['帳號的末四碼', { accountNo: '900100777702' }, { accountNoLast4: '3301' }],
  ])) {
    assert.equal((await go([acc(7, now)], { id: 7 }))[0], 200, `對照：${what}沒有變，存得進去`);
    const [code, accounts, error] = await go([acc(7, now)], { id: 7, ...opened });
    assert.deepEqual([code, accounts], [409, [[7, '甲']]], `打開之後，${what}變了`); assert.match(String(error), same, what);
  }
  // 頁面看不到完整帳號：末四碼一樣的，也認得出換了一個帳戶，餘額和帳號都不動
  const hold = async (/** @type {string} */ accountNo) => { const book = await getDb(); Object.assign(book, { accounts: [acc(7, { accountNo })], transactions: [] }); await saveDb(book); };
  for (const [what, later, status] of /** @type {[string, string, number][]} */ ([['對照：還是同一個帳號', '900100773301', 200], ['換成末四碼一樣的帳號', '900200883301', 409]])) {
    await hold('900100773301'); const [opened] = await listed(); await hold(later); const [now] = await listed();
    assert.deepEqual([opened.accountNoLast4, now.accountNoLast4, 'accountNo' in opened], ['3301', '3301', false], `前提：${what}，看末四碼都一樣`);
    const sent = await save(opened, { name: '乙', balance: 77, accountNo: '' }), [kept] = sent.db.accounts;
    assert.deepEqual([sent.status, kept.name, kept.balance, kept.accountNo], status === 200 ? [200, '乙', 77, ''] : [409, '甲', 7, later], what);
  }
  // 網址跟送回來的那一筆，編號對不上：不挑其中一個來寫
  const book = await getDb(); book.accounts = [acc(7), acc('7'), acc(8)]; await saveDb(book);
  const res = await fetch(`${base}/accounts/7`, { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ name: '乙', seen: (await listed())[2] }) });
  assert.deepEqual([res.status, (await getDb()).accounts.map((/** @type {any} */ a) => a.name)], [409, ['甲', '甲', '甲']]);
  // 只有帳戶看 seen：別的頁帶了，也照網址上的編號寫
  const deck = await getDb(), kept = structuredClone(deck.cards); deck.cards = [{ id: 7, type: 'credit', name: '數字的' }, { id: '7', type: 'credit', name: '文字的' }]; await saveDb(deck);
  const card = await fetch(`${base}/cards/7`, { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ name: '改好的', seen: { id: 7 } }) });
  const after = await getDb(), cards = after.cards.map((/** @type {any} */ c) => [c.id, c.name]); after.cards = kept; await saveDb(after);
  assert.deepEqual([card.status, cards], [200, [[7, '數字的'], ['7', '改好的']]]);
});

test('頁面讀到的帳戶｜編號是數字、填過帳號的，多一個帳號的記號：帳號一樣才一樣，伺服器重開就換；編號是文字的、沒填帳號的沒有', () => {
  const at = JSON.stringify(new URL('../lib/secret-fields.js', import.meta.url).href), rows = [{ id: 7, accountNo: '900100773301' }, { id: 0, accountNo: '900100773301' }, { id: 7, accountNo: '900200883301' }, { id: '7', accountNo: '900100773301' }, { id: 7 }, { id: 7, accountNo: '' }];
  /** 另開一個程式讀，等於伺服器重開一次 @returns {any[]} */
  const read = () => JSON.parse(execFileSync(process.execPath, ['--input-type=module', '-e', `import { projectAccount } from ${at}; console.log(JSON.stringify(${JSON.stringify(rows)}.map(projectAccount)))`], { encoding: 'utf8' })).map((/** @type {any} */ a) => a.accountNoMark);
  const [first, same, other, ...rest] = read(), [restarted] = read();
  assert.match(first, /^[0-9a-f]{64}$/); assert.equal(same, first); assert.notEqual(other, first); assert.notEqual(restarted, first);
  assert.deepEqual(rest, [undefined, undefined, undefined]);
});

test('匯入｜新帳戶沒有名稱，以前刪掉的帳戶還留著交易：不可以替它取一個一樣的名字，別人的帳號會變成自己的', async () => {
  const GIVEN = '台新 3301（新臺幣活存）', old = (/** @type {string} */ id, /** @type {string} */ masked) => ({ id, date: '2026-05-07', type: 'income', category: '薪資', amount: 7000, account: GIVEN, source: 'bank', bankRef: `bank|${masked}|2026-05-07|in|7000|70000|薪資|合成薪水` });
  const before = [old('a', '900100****3301'), old('b', '900100****7702')], lump = typed({ name: undefined, balance: 907000 });   // 刪掉的那個帳戶叫這個名字，裡面有末 7702 的交易
  const to7702 = PAID(); to7702.transactions[1].note = '812-900100****7702';
  const kind = (/** @type {any} */ db) => previewBankTxForDb(db, /** @type {any} */ (to7702)).rows[1].type;
  const { status, db } = await send([lump], [demand(), time(500000)], allMine, {}, before);
  assert.deepEqual([status, db.accounts, db.transactions.length, kind(db)], [409, [JSON.parse(JSON.stringify(lump))], 2, 'expense'], '轉給末 7702 的是付給別人的錢');
  await put('mine', { name: '薪轉' });
  const named = await send((await getDb()).accounts, [demand(), time(500000)], allMine, {}, before);
  assert.deepEqual([named.status, kind(named.db), owners(named.db).slice(0, 2)], [200, 'expense', [GIVEN, GIVEN]], '自己取的名字跟它們不一樣，就不會認在一起');
});

test('匯入｜帳戶沒有名稱、可是用不著靠名字認的：照樣匯得進來，也不替它取名', async () => {
  const GIVEN = '台新 3301（新臺幣活存）', USD = '900100****7702', usd = demand({ currency: 'USD', suffix: '7702', masked: USD, label: '美元活存' });
  const keeps = (/** @type {any} */ acc, /** @type {any} */ name) => assert.equal(JSON.stringify([acc.name]), JSON.stringify([name]), '名稱照原樣');
  for (const [why, name] of NAMELESS()) {
    const shown = typeof name === 'string' ? name : GIVEN;   // 沒有字可寫的，交易掛對帳單上的名字；空白的照它自己的
    for (const [what, account, rows, balance] of /** @type {[string, any, any[], number][]} */ ([
      ['對帳單比較新', mine({ name }), [demand()], 407000], ['登記的比較新、只有一個活存', typed({ name }), [demand()], 420000],
    ])) {
      const seen = open([account], rows, { transactions: TX }); seen.pick(0, 0);
      assert.deepEqual([seen.ok.disabled, seen.texts('[data-bk-account]')], [false, [shown, shown]], `${why}｜${what}：畫面`);
      const { status, db } = await send([account], rows, allMine);
      assert.deepEqual([status, db.accounts.length, db.accounts[0].accountNo, db.accounts[0].balance, owners(db)], [200, 1, MASK, balance, [shown, shown]], `${why}｜${what}：帳號記下來了，之後靠帳號認`);
      keeps(db.accounts[0], name);
      assert.deepEqual(owners((await put('mine', { name: '薪轉' })).db), ['薪轉', '薪轉'], `${why}｜${what}：之後取了名字，這些交易跟著寫上去`);
    }
    const deposit = await send([typed({ name, balance: 507000 })], [time(500000)], allMine);
    assert.deepEqual([deposit.status, deposit.db.accounts.length], [200, 1], `${why}：只有定存算在裡面，沒有交易掛在它底下`); keeps(deposit.db.accounts[0], name);
    const both = [usd, { ...usd, label: '美元活存二', suffix: '7703', masked: '900100****7703' }], foreign = typed({ name, currency: 'USD', balance: 907000 }), page = open([foreign], both);
    page.pick(0, 0); page.pick(1, 0);
    assert.deepEqual([page.texts('[data-bk-action]'), page.ok.disabled], [Array(2).fill(`算在「${name && typeof name === 'object' && 'label' in name ? '[object Object]' : shown === GIVEN ? '' : name}」裡`), false], `${why}：外幣的交易不匯入，用不著靠名字認`);
    const OTHER = '900100****7702', two = [demand(), demand({ suffix: '7702', masked: OTHER, balance: 53000 })], older = mine({ name, balance: 460000 }), more = { accountCurrency: { [MASK]: 'TWD', [OTHER]: 'TWD' } };
    const apart = open([older], two, { transactions: TX, ...more }); apart.pick(0, 0); apart.pick(1, 0);
    const done = await send([older], two, allMine, more);
    assert.deepEqual([apart.ok.disabled, done.status, done.db.accounts.map((/** @type {any} */ a) => [a.accountNo, a.balance])], [false, 200, [[MASK, 407000], [OTHER, 53000]]], `${why}：兩個活存登記成一筆、對帳單比較新：一個記下帳號，另一個另外新建，都不用靠名稱認`);
    const no = await send([typed({ name, balance: 907000 })], [demand(), time(500000)], null);
    assert.deepEqual([no.status, no.db.accounts.length], [200, 3], `${why}：都說不是，跟它沒有關係`); keeps(no.db.accounts[0], name);
  }
});

test('匯入｜好幾個帳戶都沒有名稱：只擋真的選到、又要靠名字認的那一個', async () => {
  const lump = typed({ name: undefined, balance: 907000 }), twin = { ...lump, id: 'twin' }, named = typed({ id: 'named', name: '薪轉', balance: 907000 }), rows = [demand(), time(500000)];
  const to = (/** @type {string} */ id, one = id) => (/** @type {any[]} */ questions) => questions.map(q => ({ q, id: q.time ? one : id }));
  const go = (/** @type {any} */ pick) => send([lump, twin, named], rows, pick);
  assert.deepEqual([(await go(to('mine'))).status, (await go(to('twin'))).status, (await go(to('named'))).status], [409, 409, 200]);
  const split = await go(to('named', 'mine'));
  assert.deepEqual([split.questions.map((/** @type {any} */ q) => q.time), split.status, owners(split.db)], [[false, true], 200, ['薪轉', '薪轉']], '活存是有名稱的那一個，沒有名稱的只裝定存');
  assert.equal((await go(to('mine', 'twin'))).status, 200, '活存、定存是兩個不同的帳戶，單獨的活存記得下帳號，不用靠名稱認');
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

/** 畫面上每一筆交易寫的帳戶名、匯入之後帳本裡的，兩個一起回 @param {any[]} accounts @param {any[]} rows @param {(string|null)[]} said 每一題選哪個名字（null＝不是） @param {any} [more] */
async function twoNames(accounts, rows, said, more = {}) {
  const seen = structuredClone(accounts), page = open(seen, structuredClone(rows), { transactions: structuredClone(TX), ...more });
  assert.deepEqual(seen, accounts, '只是預覽，帳戶不可以被改到');
  assert.equal(page.questions.length, said.length, `前提：問了 ${page.questions.map(names).join('／')}`);
  said.forEach((name, n) => page.pick(n, name === null ? page.questions[n].choices.length : names(page.questions[n]).indexOf(name)));
  const { status, body, db } = await send(accounts, rows, questions => questions.map((q, n) => say([q], said[n] ?? undefined)[0]), more);
  assert.equal(status, 200, JSON.stringify(body));
  return [page.texts('[data-bk-account]'), db.transactions.map((/** @type {any} */ t) => t.account)];
}

test('匯入｜交易的帳戶名：看得出是哪一列的，畫面寫的就是寫進帳本的；選了是、不是、換掉、算在裡面都一樣', async () => {
  const NEW = '台新 3301（新臺幣活存）', big = (/** @type {any} */ more) => typed({ id: 'big', name: '台新', balance: 847000, ...more });
  for (const [why, accounts, rows, said, want] of /** @type {[string, any[], any[], (string|null)[], string][]} */ ([
    ['只填末四碼、選不是：會新建一個，交易是新的那個的', [mine({ accountNo: '3301' })], [demand()], [null], NEW],
    ['只填末四碼、選是', [mine({ accountNo: '3301' })], [demand()], ['薪轉戶'], '薪轉戶'],
    ['選了另一個整筆的，只填末四碼的那個沒選', [mine({ accountNo: '3301' }), big({ balance: 907000 })], [demand(), time(500000)], ['台新', '台新'], '台新'],
    ['定存填了活存的末四碼，換成三張：活存那一列是新建的', [mine({ name: '台新定存', balance: 500000, accountNo: '3301' })], [demand(), ...THREE()], ['台新定存'], NEW],
    ['定存填了活存的末四碼，算在裡面', [typed({ name: '台新定存', balance: 500000, accountNo: '3301' })], [demand(), ...THREE()], ['台新定存'], NEW],
    ['活存算在整筆裡，另一張定存填了活存的末四碼', [big({}), typed({ name: '台新定存', balance: 60000, accountNo: '3301' })], [demand(), ...THREE()], ['台新', '台新定存', '台新'], '台新'],
    ['定存的帳號打了星號，活存那一列也問得到只填末四碼的那個', [mine({ accountNo: '3301' }), mine({ id: 'cd', name: '台新定存', balance: 500000, accountNo: '****3301' })], [demand(), time(500000)], ['薪轉戶', '台新定存'], '薪轉戶'],
    ['帳號打了星號、選是', [mine({ accountNo: '9001****3301' })], [demand()], ['薪轉戶'], '薪轉戶'],
    ['帳號打了星號、選不是：會新建一個', [mine({ accountNo: '9001****3301' })], [demand()], [null], NEW],
  ])) assert.deepEqual(await twoNames(accounts, rows, said, { transactions: TX.map(t => ({ ...t, acctMasked: '****3301' })) }), [[want, want], [want, want]], why);
});

test('匯入｜轉給自己另一個帳戶的錢：畫面寫內轉，寫進帳本的就是內轉；這次把帳戶換掉了也一樣', async () => {
  // 以前匯末 7702 的時候說過「算在裡面」，交易掛在這次要換掉的那一筆底下：等換掉了才看哪些帳號是自己的，就看不到 7702，轉給它的會變成支出
  const accounts = [mine({ name: '台新定存', balance: 500000, askBank: '台新' })], rows = [demand(), ...THREE()], more = { transactions: [TX[0], { ...TX[1], note: '900100****7702' }] };
  const before = [{ id: 'old', date: '2026-10-07', type: 'income', category: '其他', subcategory: '其他收入', amount: 7000, account: '台新定存', note: '', ledger: 'cashflow', source: 'bank', bankRef: 'bank|900100****7702|2026-10-07|in|7000|7000|轉帳|' }];
  const seen = previewBankTxForDb({ accounts, transactions: before, settings: {} }, statement(rows, more)).rows.map((/** @type {any} */ r) => r.type);
  const { db } = await send(accounts, rows, '台新定存', more, before);
  assert.deepEqual([db.accounts.some((/** @type {any} */ a) => a.id === 'mine'), db.transactions.length], [false, 3], '前提：原本那一筆換掉了，兩筆交易都匯進來');
  assert.deepEqual([seen, db.transactions.slice(1).map((/** @type {any} */ t) => t.type)], [['income', 'transfer'], ['income', 'transfer']]);
});

test('匯入｜明細只印末四碼、對帳單上有兩個帳戶是這個末四碼：兩個都登記好帳號的，分不出是誰的，不掛到其中一個', async () => {
  const OTHER = '900200****3301', pair = [mine({ accountNo: '900100773301' }), mine({ id: 'home', name: '家用', balance: 70000, accountNo: '900200773301' })];
  const more = { accountCurrency: { [MASK]: 'TWD', [OTHER]: 'TWD', '****3301': 'TWD' }, transactions: TX.map(t => ({ ...t, acctMasked: '****3301' })) };
  assert.deepEqual(await twoNames(pair, [demand(), demand({ masked: OTHER, balance: 81000 })], [], more), [['台新 3301', '台新 3301'], ['台新 3301', '台新 3301']]);
  const where = (/** @type {any[]} */ rows) => previewBankTxForDb({ accounts: pair, transactions: [], settings: {} }, statement(rows, more)).rows.map((/** @type {any} */ r) => r.accountAt);
  assert.deepEqual([where([demand()]), where([demand(), demand({ masked: OTHER })])], [[0, 0], [-1, -1]], '只有一列是這個末四碼，就是它');
  assert.deepEqual(where([demand({ currency: 'USD' }), demand({ currency: 'JPY' })]), [-1, -1], '同一個帳號有兩種外幣，明細上沒有幣別，也分不出是哪一列');
  const bare = statement([demand(), demand({ suffix: '7702', masked: '900100****7702' })], { ...more, transactions: TX.map((t, n) => ({ ...t, acctMasked: '', acctSuffix: ['7702', '8802'][n] })) });
  assert.deepEqual(previewBankTxForDb({ accounts: pair, transactions: [], settings: {} }, bare).rows.map((/** @type {any} */ r) => r.accountAt), [1, -1], '明細只給得出末四碼：照末四碼找是哪一列，沒有就是沒有');
});

test('匯入｜登記的比較新、又只記到末四碼的帳戶：之後的交易照樣掛在它底下，不會掛到一個不存在的帳戶名', async () => {
  const half = typed({ accountNo: '****3301', accountNoSuffixOnly: true, bank: '台新' });
  const { db, questions } = await send([half], [demand()], null);
  assert.deepEqual([questions, db.accounts], [[], [half]], '前提：認得出是它，登記的比較新就不動它');
  assert.deepEqual(db.transactions.map((/** @type {any} */ t) => t.account), ['薪轉戶', '薪轉戶']);
});

test('匯入｜只印末四碼的明細、他填了完整帳號：問是不是它；選是，交易掛在它底下，選不是，掛在新建的那一個', async () => {
  const more = { ...ONLY, transactions: TX.map(t => ({ ...t, acctMasked: '****3301' })) }, full = mine({ accountNo: '900100773301' });
  assert.equal(previewBalancesForDb({ accounts: [full], transactions: [], settings: {} }, statement([debit()], more)).rows[0].matchedName, null, '前提：末四碼對得上，但證明不了是它');
  for (const [said, want] of /** @type {[string|null, string][]} */ ([['薪轉戶', '薪轉戶'], [null, '台新 3301（簽帳金融卡）']])) assert.deepEqual(await twoNames([full], [debit()], [said], more), [[want, want], [want, want]]);
});

test('匯入｜只看得到末四碼的對帳單：記下這個帳號是不完整的；之後拿到完整的，補上去、不多建一個', () => {
  for (const [account, balance] of [[mine(), 407000], [mine({ accountNo: '３３０１' }), 407000], [typed({ balance: 407000 }), 407000]]) {
    const db = { accounts: [account], transactions: [], settings: {} }, parsed = statement([debit()], ONLY), { questions } = previewBalancesForDb(db, parsed);
    applyBalancesToDb(db, parsed, { links: accountLinks(questions, say(questions, '薪轉戶')) });
    assert.deepEqual(db.accounts.map((/** @type {any} */ a) => [a.id, a.accountNo, a.accountNoSuffixOnly, a.balance]), [['mine', '****3301', true, balance]]);
    assert.deepEqual(next(db, [demand({ balance: 370000 })], '2026-12-31'), []);
    assert.deepEqual(db.accounts.map((/** @type {any} */ a) => [a.id, a.accountNo, a.accountNoSuffixOnly, a.balance]), [['mine', MASK, undefined, 370000]]);
  }
});

// ---- 證明不了是誰的、補匯舊的、定存到期（範本讀的對帳單才會自動歸零，所以都帶 deterministic） ----

/** 一本帳 @param {any[]} accounts @returns {any} */
const book = (...accounts) => ({ accounts, transactions: [], settings: {} });
/** 照順序匯好幾份對帳單，回每一份的預覽。每一題照 said 選那個名字的帳戶：活存題看 demand、定存題看 time；沒有這個名字就選「都不是」
 * @param {any} db @param {[string, any[], any?][]} papers 參考日、每一列、其他欄位 @param {{ demand?:string, time?:string }} [said] @param {any} [route] @returns {any[]} */
const take = (db, papers, said = {}, route = { deterministic: true }) => papers.map(([referenceDate, rows, more]) => {
  const parsed = () => statement(structuredClone(rows), { referenceDate, ...more }), seen = previewBalancesForDb(db, parsed(), route);
  applyBalancesToDb(db, parsed(), { ...route, links: accountLinks(seen.questions, seen.questions.map((/** @type {any} */ q) => say([q], q.time ? said.time : said.demand)[0])) });
  return seen;
});
const kept = (/** @type {any} */ db) => db.accounts.map((/** @type {any} */ a) => [a.name, a.balance]);
const doing = (/** @type {any} */ seen) => seen.rows.map((/** @type {any} */ r) => r.action);
const asks = (/** @type {any} */ seen) => seen.questions.map((/** @type {any} */ q) => [q.time ? '定存' : '活存', names(q)]);
const FULL = '900100773301', NEW_DEMAND = '台新 3301（新臺幣活存）';
/** 12/7 到期的那一張 */
const ENDED = (/** @type {any} */ more = {}) => ({ ...time(170000, '2026/06/07~2026/12/07'), ...more });
/** 接著它的那一張 */
const RENEWED = (/** @type {number} */ balance = 170000) => time(balance, '2026/12/07~2027/06/07');

test('匯入｜定存填了活存的完整帳號：活存那一列不直接認它，也不蓋掉它；沒填帳號的活存帳戶問得到', () => {
  const cd = (/** @type {any} */ more = {}) => mine({ id: 'cd', name: '台新定存', balance: 300000, accountNo: FULL, ...more }), rows = [demand({ balance: 200000 }), time(300000)];
  const db = book(mine({ balance: 207000 }), cd()), [seen] = take(db, [[REF, rows]], { demand: '薪轉戶', time: '台新定存' });
  assert.deepEqual(asks(seen), [['活存', ['薪轉戶', '台新定存']], ['定存', ['台新定存']]]);
  assert.deepEqual(kept(db), [['薪轉戶', 200000], ['台新定存', 300000]]);
  assert.deepEqual([asks(take(db, [['2026-12-31', rows]])[0]), db.accounts.length], [[], 2], '答過了，下一期都認得');
  // 兩個填同一個帳號：帳號分不出是誰，兩個都列出來選；選活存的那一個，定存不動
  const twins = book(mine({ accountNo: FULL }), cd()), [two] = take(twins, [[REF, [demand({ balance: 200000 })]]], { demand: '薪轉戶' });
  assert.deepEqual([asks(two), kept(twins)], [[['活存', ['台新定存', '薪轉戶']]], [['薪轉戶', 200000], ['台新定存', 300000]]]);
  assert.deepEqual([asked([cd({ bank: '台新' })], [demand()]), previewBalancesForDb(book(cd({ bank: '台新' })), statement([demand()])).rows[0].matchedName], [[], '台新定存'], '記過機構的是認出來過的，名稱後來才改成定存：照認');
  // 名稱裡寫了到期日、種類、分行、利息的也一樣；還提到活存、存款、儲蓄的，那個帳號本來就可能是它的，照帳號認
  for (const more of [{ name: '台新定存（12/7 到期）' }, { name: '台新定存１２／７' }, { name: '台新整存整付定存' }, { name: '台新中和定存' }, { name: '台新定存（含利息）' }, { name: '台新 3301', class: '定存 12/7' }]) {
    const seen = previewBalancesForDb(book(cd(more)), statement([demand()]));
    assert.deepEqual([asks(seen), doing(seen)], [[['活存', [more.name]]], ['create']], more.name);
  }
  for (const more of [{ name: '台新（活存＋定存）' }, { name: '台新存款（含定存）' }, { name: '儲蓄與定存' }, { name: '台新活儲', class: '定存' }]) assert.deepEqual(doing(previewBalancesForDb(book(cd(more)), statement([demand()]))), ['update'], more.name);
  // 名稱寫定存、其實是活存：問得到，選是就更新它
  const only = book(cd({ name: '定存戶頭', balance: 7000 })); take(only, [[REF, [demand()]]], { demand: '定存戶頭' });
  assert.deepEqual(kept(only), [['定存戶頭', 407000]]);
});

test('匯入｜帳號對得上、名稱說是定存的：只會多問一次，不會直接蓋掉它，也不會因為它是定存就認定是別的帳戶', () => {
  const cd = (/** @type {any} */ more = {}) => mine({ id: 'cd', name: '台新定存', balance: 170000, accountNo: FULL, ...more });
  for (const [why, account, row] of /** @type {[string, any, any][]} */ ([
    ['類別寫「儲蓄」', cd({ class: '儲蓄' }), demand({ balance: 7000 })], ['名稱沒寫、類別說是定存', cd({ name: '年底那筆', class: '定存' }), demand({ balance: 7000 })],
    ['規則卡讀的分不出這一列是活存還是定存', cd(), demand({ balance: 7000, kind: undefined })], ['規則卡，名稱裡也有活存', cd({ name: '台新（活存＋定存）' }), demand({ balance: 7000, kind: undefined })],
  ])) {
    const db = book(account), [seen] = take(db, [[REF, [row]]]);
    assert.deepEqual([asks(seen), kept(db)[0][1], db.accounts.length], [[['活存', [account.name]]], 170000, 2], `${why}：問；選不是，原本的不動`);
  }
  for (const [why, more] of /** @type {[string, any][]} */ ([['名稱裡還有活存', { name: '台新（活存＋定存）' }], ['定期定額是買基金', { name: '定期定額扣款戶' }], ['名稱是活存、類別說是定存', { name: '台新活儲', class: '定存' }]])) {
    const db = book(cd(more)); assert.deepEqual([asks(take(db, [[REF, [demand()]]])[0]), db.accounts[0].balance], [[], 407000], `對照：${why}，帳號證明得了，直接認`);
  }
  // 明細只印末四碼：一個沒記過銀行、名稱說是定存，另一個記過。分不出是誰，兩個都列；不可以因為第一個是定存，就認定是第二個
  const pair = () => book(mine({ id: 'cd', name: '定存戶頭', balance: 7000, accountNo: '900200443301' }), mine({ accountNo: FULL, bank: '台新' })), card = /** @type {[string, any[], any]} */ ([REF, [debit()], ONLY]);
  const db = pair(), [seen] = take(db, [card], { demand: '定存戶頭' });
  assert.deepEqual([asks(seen), kept(db)], [[['活存', ['薪轉戶', '定存戶頭']]], [['定存戶頭', 407000], ['薪轉戶', 420000]]]);
});

test('匯入｜帳號可能是、又證明不了的：拿來問；選是就更新它，選不是才新建；選不到它的不動也不建', () => {
  const lump = (/** @type {string} */ accountNo, /** @type {any} */ more = {}) => mine({ name: '台新', balance: 907000, accountNo, ...more });
  for (const [why, accountNo, rows, more, want] of /** @type {[string, string, any[], any, any[]][]} */ ([
    ['打了星號，活存和定存登記成一筆', '****3301', [demand(), time(500000)], {}, [['台新', 407000], ['台新 定存 2026/07/07〜2027/07/07', 500000]]],
    ['打了星號，只有活存', '9001****3301', [demand()], {}, [['台新', 407000]]],
    ['填了完整帳號，明細只印末四碼', FULL, [debit()], ONLY, [['台新', 407000]]],
  ])) {
    const yes = book(lump(accountNo)), [seen] = take(yes, [[REF, rows, more]], { demand: '台新' });
    assert.deepEqual([asks(seen)[0], doing(seen)[0]], [['活存', ['台新']], 'create'], why);
    assert.deepEqual(kept(yes).map(([name, n]) => [name.replace(/・\$[\d,]+$/, ''), n]), want, `${why}：選是`);
    const no = book(lump(accountNo)); take(no, [[REF, rows, more]]);
    assert.deepEqual([no.accounts[0].balance, no.accounts.length], [907000, rows.length + 1], `${why}：選不是，原本的不動、對帳單的另外建`);
    // 可能的那一個選不到：不問。只列得出別的，他要的剛好是那一個，選「都不是」會多建一個
    const lost = lump(accountNo, { id: undefined }), house = { ...lump(''), id: 'mine', name: '合成房產', type: 'other', class: '房產' };
    for (const [how, accounts] of /** @type {[string, any[]][]} */ ([['沒有編號', [lost]], ['沒有編號，還有別的帳戶', [lost, mine({ id: 'b', name: '零用金' })]], ['編號跟房子的一樣', [lump(accountNo), house]], ['另一個可能的選得到', [lost, lump('9001****3301', { id: 'b', name: '乙' })]]])) {
      const db = book(...structuredClone(accounts)), [quiet] = take(db, [[REF, rows.slice(0, 1), more]]);
      assert.deepEqual([asks(quiet), doing(quiet), db.accounts], [[], ['ambiguous'], accounts], `${why}：${how}`);
    }
  }
  // 一個證明得了、一個只是可能：兩個都列，不挑
  assert.deepEqual(asked([mine({ accountNo: FULL }), lump('****3301', { id: 'b' })], [demand()]).map(names).map(each => each.sort()), [['台新', '薪轉戶']]);
  // 只看得到末四碼，而末四碼一樣的不只一個：在對帳單上，或在帳本裡，都一樣拿來問
  const other = '900200****3301', two = [debit(), demand({ masked: other, balance: 60000 })], full = book(mine({ accountNo: FULL, bank: '台新' })), [one] = take(full, [[REF, two, { accountCurrency: { '****3301': 'TWD', [other]: 'TWD' } }]], { demand: '薪轉戶' });
  assert.deepEqual([asks(one), kept(full)], [[['活存', ['薪轉戶']], ['活存', ['薪轉戶']]], [['薪轉戶', 407000], [NEW_DEMAND, 60000]]], '對帳單上有兩個：明細那一列問得到');
  const partial = book(mine({ accountNo: '****3301', accountNoSuffixOnly: true, bank: '台新' }), lump('900200773301', { id: 'b' })), [seen] = take(partial, [[REF, [demand()]]], { demand: '薪轉戶' });
  assert.deepEqual([asks(seen), kept(partial)], [[['活存', ['薪轉戶', '台新']]], [['薪轉戶', 407000], ['台新', 907000]]], '帳本裡有兩個，其中一個只記了末四碼');
  // 看得到前幾碼的那一個已經認出是對帳單上的另一列：剩下的那一列照樣問得到，選項裡只有還不知道是誰的那一個
  const both = book(mine({ accountNo: FULL, bank: '台新' }), lump('****3301', { id: 'b', accountNoSuffixOnly: true, bank: '台新' })), [rest] = take(both, [[REF, [demand(), demand({ masked: other, balance: 60000 })], { accountCurrency: { [MASK]: 'TWD', [other]: 'TWD' } }]], { demand: '台新' });
  assert.deepEqual([asks(rest), kept(both)], [[['活存', ['台新']]], [['薪轉戶', 407000], ['台新', 60000]]]);
  // 帳號補成對帳單印的，不再記成只有末四碼；他的數字比較新、餘額不換的時候也一樣
  const newer = book(mine({ accountNo: '****3301', accountNoSuffixOnly: true, bank: '台新', balanceAsOf: '2026-12-07', balanceSource: 'manual' }), lump('900200773301', { id: 'b' })); take(newer, [[REF, [demand()]]], { demand: '薪轉戶' });
  for (const [db, balance] of /** @type {[any, number][]} */ ([[partial, 407000], [newer, 420000]])) assert.deepEqual([db.accounts[0].balance, db.accounts[0].accountNo, db.accounts[0].accountNoSuffixOnly], [balance, MASK, undefined]);
  // 原本記成一張定存、後來放了別的錢進去的（CD_LEFT）：選了它是活存，下一期就認得出來，不用再問
  const was = book(mine({ accountNo: MASK, cdKey: 'left' })), [first, next] = take(was, [[REF, [demand()]], ['2026-12-31', [demand({ balance: 370000 })]]], { demand: '薪轉戶' });
  assert.deepEqual([asks(first), asks(next), doing(next), kept(was)], [[['活存', ['薪轉戶']]], [], ['update'], [['薪轉戶', 370000]]]);
});

test('匯入｜只看得到末四碼的帳戶也可能是這一列：別的帳戶證明不了、或名稱說是定存而拿來問的時候，它也要在選項裡；選不到它就不問', () => {
  const other = '900200****3301', row = () => demand({ masked: other }), short = (/** @type {any} */ more = {}) => mine({ id: 'b', name: '定存戶頭', balance: 7000, accountNo: '****3301', accountNoSuffixOnly: true, bank: '台新', ...more });
  for (const [why, first] of /** @type {[string, any][]} */ ([
    ['遮得比較多，證明不了', mine({ accountNo: '9002****3301', bank: '台新' })], ['帳號對得上，名稱說是定存', mine({ name: '台新定存', accountNo: '900200773301' })],
  ])) {
    for (const [how, printed] of /** @type {[string, any][]} */ ([['對帳單只印這一個帳號', { [other]: 'TWD' }], ['還印了另一個末四碼一樣的', { [other]: 'TWD', [MASK]: 'TWD' }]])) {
      const db = book(first, short()), [seen] = take(db, [[REF, [row()], { accountCurrency: printed }]], { demand: '定存戶頭' });
      assert.deepEqual([asks(seen), kept(db)], [[['活存', [first.name, '定存戶頭']]], [[first.name, 420000], ['定存戶頭', 407000]]], `${why}，${how}：選了它，就記到它那裡`);
    }
    assert.deepEqual(asked([first, short(), short({ id: 'c', name: '年底的定存', balance: 0 })], [row()]).map(names), [[first.name, '定存戶頭', '年底的定存']], `${why}：有兩個，兩個都列`);
    for (const [how, more] of /** @type {[string, any][]} */ ([['沒有編號', { id: undefined }], ['編號跟另一個一樣', { id: first.id }]])) {
      const lost = book(first, short(more)), was = structuredClone(lost.accounts), [quiet] = take(lost, [[REF, [row()]]]);
      assert.deepEqual([asks(quiet), doing(quiet), lost.accounts], [[], ['ambiguous'], was], `${why}，另一個${how}：不問、不動、也不建`);
    }
  }
  // 末四碼一樣、已經認出是對帳單上另一列的，不算這一列可能的帳戶：算進去，這一列就問不了
  const own = [mine({ accountNo: FULL, bank: '台新' }), mine({ id: 'c', name: '乙', accountNo: '9002****3301', bank: '台新' }), short()];
  assert.deepEqual(asked(own, [demand(), row()]).map(q => [q.at, names(q)]), [[[1], ['乙', '定存戶頭']]]);
});

test('匯入｜選了是同一個之後，帳號只會補完整、不會變少：末四碼一樣的另一個帳戶來了，不會被當成它、把它的餘額蓋掉', async () => {
  const other = '900200****3301', more = { accountCurrency: { [other]: 'TWD' } }, card = { ...ONLY, transactions: TX.map(t => ({ ...t, acctMasked: '****3301' })) };
  for (const [why, accountNo, now, again] of /** @type {[string, string, string, string[][]][]} */ ([
    ['遮罩的', MASK, MASK, []], ['遮罩後面寫了字', `${MASK}（薪轉）`, '900100*3301', []], ['完整的', FULL, FULL, []], ['前面加了銀行代碼的遮罩', `812-${MASK}`, `812-${MASK}`, [['薪轉戶', NEW_DEMAND]]],
  ])) {
    const { db } = await send([mine({ accountNo })], [debit()], '薪轉戶', card);
    assert.deepEqual([db.accounts.map((/** @type {any} */ a) => [a.balance, a.accountNo, a.accountNoSuffixOnly]), owners(db)], [[[407000, now, undefined]], ['薪轉戶', '薪轉戶']], `${why}：這一期的明細認成它了，前面幾碼還在`);
    assert.deepEqual(asks(take(db, [['2026-12-31', [demand({ masked: other, balance: 60000 })], more]])[0]), [['活存', ['薪轉戶']]], `${why}：前面不一樣也可能是打錯，還是問他；他說不是`);
    assert.deepEqual([db.accounts.length, db.accounts[0].balance, sum(db.accounts)], [2, 407000, 467000], `${why}：兩個帳戶各記各的`);
    assert.deepEqual([next(db, [demand({ balance: 400000 })], '2027-01-31', '薪轉戶'), next(db, [demand({ balance: 393000 })], '2027-02-28')], [again, []], `${why}：它自己的綜合對帳單來了，最多再問一次`);
    assert.deepEqual([db.accounts.length, db.accounts[0].balance], [2, 393000]);
  }
  // 本來就只看得到末四碼的，記成對帳單印的，標記說的就是這件事；綜合對帳單來了補成完整的
  for (const accountNo of ['3301', '', '****3301', '無']) {
    const { db } = await send([mine({ accountNo })], [debit()], '薪轉戶', card), [acc] = db.accounts;
    assert.deepEqual([acc.accountNo, acc.accountNoSuffixOnly], ['****3301', true], accountNo);
    assert.deepEqual([next(db, [demand({ balance: 400000 })], '2026-12-31'), db.accounts.map((/** @type {any} */ a) => [a.accountNo, a.accountNoSuffixOnly, a.balance])], [[], [[MASK, undefined, 400000]]], accountNo);
  }
  // 他後來自己補成完整的：綜合對帳單來了，留著他補的
  const { db } = await send([mine()], [debit()], '薪轉戶', card); Object.assign(db.accounts[0], { accountNo: FULL });
  assert.deepEqual([next(db, [demand({ balance: 400000 })], '2026-12-31'), db.accounts[0].accountNo, db.accounts[0].accountNoSuffixOnly], [[], FULL, undefined]);
});

test('匯入｜帳號裡的字母、星號前面的數字也看得出是哪一個：選了是同一個，照樣留著；末四碼一樣的另一個帳戶來了，問過才動，不會直接蓋掉它', () => {
  const other = '900200****3301', later = '2026-12-31', paper = (/** @type {string} */ day, /** @type {any} */ row) => [day, [row], { accountCurrency: { [row.masked]: 'TWD' } }];
  for (const [accountNo, masked, now = accountNo] of [['AB****3301', '****3301'], ['AB12****3301', '****3301'], ['AB1234****3301', 'AB****3301'], ['AB12773301', '****3301'], ['A-B 12773301（薪轉）', '****3301', 'AB12773301'], ['帳號 AB****3301', '****3301', 'AB*3301'], ['AB****3301', 'AB12****3301', 'AB12****3301'], ['3****301', '****3301'], ['33**01', '****3301'], ['3301****', '****3301']]) {
    const row = masked === '****3301' ? debit() : demand({ masked }), db = book(mine({ accountNo })), [seen, next] = take(db, [paper(REF, row), paper(later, demand({ masked: other, balance: 60000 }))], { demand: '薪轉戶' });
    assert.deepEqual([asks(seen), asks(next)], [[['活存', ['薪轉戶']]], [['活存', ['薪轉戶']]]], `${accountNo} 遇到 ${masked}`);
    const no = book(mine({ accountNo })); take(no, [paper(REF, row)], { demand: '薪轉戶' });
    assert.deepEqual([no.accounts[0].accountNo, no.accounts[0].accountNoSuffixOnly, no.accounts[0].balance], [now, undefined, 407000], `${accountNo} 遇到 ${masked}`);
    take(no, [paper(later, demand({ masked: other, balance: 60000 }))]);
    assert.deepEqual([no.accounts[0].balance, no.accounts[0].accountNo, no.accounts.length], [407000, now, 2], `${accountNo} 遇到 ${masked}：他說不是，兩個各記各的`);
  }
  // 沒有問過的也一樣：記過是這家銀行的，明細照末四碼認它，不會因此記成「只有末四碼」；早就記成那樣、後來自己補上字母的，綜合對帳單也不會直接認它
  for (const more of [{}, { accountNoSuffixOnly: true }]) for (const accountNo of ['AB****3301', '3****301']) {
    const db = book(mine({ accountNo, bank: '台新', ...more })), [seen, next] = take(db, [paper(REF, debit()), paper(later, demand({ masked: other, balance: 60000 }))]);
    assert.deepEqual([doing(seen), asks(next), kept(db)], [['update'], [['活存', ['薪轉戶']]], [['薪轉戶', 407000], [NEW_DEMAND, 60000]]], accountNo);
  }
  // 對照：拿 X 遮住的不是字母，照樣算只有末四碼，綜合對帳單來了補成它印的
  const crossed = book(mine({ accountNo: 'XXXX3301', bank: '台新' })), [, filled] = take(crossed, [paper(REF, debit()), paper(later, demand({ balance: 370000 }))]);
  assert.deepEqual([asks(filled), crossed.accounts.map((/** @type {any} */ a) => [a.accountNo, a.balance])], [[], [[MASK, 370000]]]);
});

test('匯入｜帳號那一格留哪一段：好幾段星號的照順序找，一顆星至少遮一個字；打了很多段星號也不多燒 CPU', () => {
  for (const [typed, masked, want] of [
    ['9001002211773301', '900100**11**3301', '9001002211773301'], ['8129001002211773301', '900100**11**3301', '9001002211773301'], ['900100773301', '900100**11**3301', '900100**11**3301'], ['9001003301', '900100****3301', '900100****3301'],
    ['900100113301', '900100**11**3301', '900100**11**3301'], ['900100773301', '900100****', '900100773301'], ['900100773301', '900100773301', '900100773301'], ['812-900100773301', '900100773301', '900100773301'],
    ['90010011773301', '900100**11**3301', '900100**11**3301'], ['90010021177113301', '900100**11**3301', '90010021177113301'], ['9001007733019', '900100****3301', '900100773301'], ['812（台新）900100773301', '900100****3301', '900100773301'], ['ab12773301', '****3301', 'ab12773301'], ['活期1（812900100773301）', '900100****3301', '900100773301'],
    ['900100****3301', '900100**11**3301', '900100**11**3301'], ['900100**22**3301', '900100**11**3301', '900100**22**3301'], ['9001007****', '900100****3301', '9001007****'], ['900****', '900100****3301', '900100****3301'], ['****13301', '900100****3301', '****13301'],
    ['812-900100****773301', '900100****3301', '900100****3301'], ['812（台新）900100****773301', '900100****3301', '900100*773301'],   // 前面連著銀行代碼、又打了星號的接不起來：契約寫明的限制；隔開寫的接得起來
  ]) assert.equal(numberToKeep(typed, masked), want, `${typed} 遇到 ${masked}`);
  // 純粹是計算，沒有等待；量到的是一毫秒以內。改成把星號換成 .+ 的正規式，同一個例子要好幾秒
  const typed = `${'1*'.repeat(12)}23301`, masked = `${'1'.repeat(40)}*3301`; let got = '';
  const ms = cpuMs(() => { got = numberToKeep(typed, masked); });
  assert.equal(got, typed); assert.ok(ms < 300, `用了 ${ms} 毫秒`);
});

test('匯入｜先匯新的、再補舊的：舊的那一份上的定存照樣建出來，預覽看得到；程式證明不了它已經結清，不會悄悄少建', () => {
  const twice = (/** @type {[string, any[], any?]} */ first, /** @type {any[]} */ rows) => { const db = book(), seen = take(db, [first, [REF, rows]])[1]; return { db, seen, total: sum(db.accounts) }; };
  const old = [demand({ balance: 200000 }), ENDED()];
  // 另一戶有比較新的資料，不代表這一戶的定存結清了
  const A = demand({ balance: 50000 }), B = (/** @type {any} */ row) => ({ ...row, suffix: '7702', masked: '900200****7702' });
  for (const rows of [[A, B(demand({ balance: 200000 })), B(ENDED())], [B(ENDED()), B(demand({ balance: 200000 })), A]]) assert.equal(twice(['2026-12-31', [demand({ balance: 100000 })]], rows).total, 470000, '甲戶照比較新的那一份 100,000，乙戶 200,000 加定存 170,000');
  assert.equal(twice(['2026-12-31', [{ ...demand({ balance: 80000 }), masked: '900200****3301' }]], old).total, 450000, '末四碼一樣的別戶');
  assert.equal(twice(['2026-12-31', [debit({ balance: 370000 })], ONLY], old).db.accounts.length, 2, '明細本來就不印定存');
  // 接受的限制：同一戶比較新的那一份匯過了，錢已經回到活存；再匯下一份比較新的才歸零
  const back = twice(['2026-12-31', [demand({ balance: 370000 })]], old);
  assert.deepEqual([doing(back.seen), back.total], [['skip-stale', 'create'], 540000]);
  take(back.db, [['2027-01-31', [demand({ balance: 370700 })]]]);
  assert.deepEqual([back.db.accounts.length, sum(back.db.accounts)], [2, 370700]);
  // 舊的先匯過，第二次再匯一次舊的：認得出來，不會多一張
  const db = book(); take(db, [[REF, old], ['2026-12-31', [demand({ balance: 370000 })]], [REF, old]]);
  assert.deepEqual([db.accounts.length, sum(db.accounts)], [2, 370000]);
});

test('匯入｜手填的數字比對帳單新，對帳單上的定存那時候已經到期：一張一張問是不是已經算在裡面；還沒到期、又裝不下的不問', () => {
  const lump = (/** @type {number} */ balance, /** @type {any} */ more = {}) => book(mine({ balance, accountNo: FULL, balanceAsOf: '2026-12-20', balanceSource: 'manual', ...more }));
  for (const balance of [370000, 100000]) for (const [why, period] of [['到期了', '2026/06/07~2026/12/07'], ['讀不出到期日：可能到期了', ''], ['讀出來的不是一個日子，跟讀不出來一樣', '2026/06/07~2027/02/30'], ['就是他填的那一天到期', '2026/06/20~2026/12/20']]) {   // 到期的錢還在，和花掉一些、比定存還少的
    const db = lump(balance), [seen] = take(db, [[REF, [demand({ balance: 200000 }), ENDED({ period })]]], { time: '薪轉戶' });
    assert.deepEqual([asks(seen), sum(db.accounts)], [[['定存', ['薪轉戶']]], balance], `手填 ${balance}，${why}`);
  }
  // 兩張，一張到期了、一張還沒有：到期的那一張問得到，另一張照樣另外記
  const later = '2026/06/07~2027/06/07', rows = (/** @type {any[]} */ ...cds) => [demand({ balance: 200000 }), ...cds];
  for (const cds of [[ENDED(), time(270000, later)], [time(270000, later), ENDED()]]) {
    const db = lump(100000), [seen] = take(db, [[REF, rows(...cds)]], { time: '薪轉戶' });
    assert.deepEqual([asks(seen), kept(db).map(([, n]) => n)], [[['定存', ['薪轉戶']]], [100000, 270000]]);
    const no = lump(100000); take(no, [[REF, rows(...cds)]]);
    assert.equal(sum(no.accounts), 540000, '說不是：兩張都另外記');
  }
  const wide = lump(500000), [both] = take(wide, [[REF, rows(ENDED(), time(270000, later))]], { time: '薪轉戶' });
  assert.deepEqual([asks(both).length, sum(wide.accounts)], [2, 500000], '兩張都裝得下：一張一題');
  for (const [why, db] of /** @type {[string, any][]} */ ([
    ['手填那天還沒到期、又裝不下，不可能在裡面', lump(100000, { balanceAsOf: '2026-12-01' })], ['數字是對帳單的，不是他填的', lump(100000, { balanceSource: 'statement' })], ['美元', lump(100000, { currency: 'USD', accountNo: '' })],
  ])) assert.deepEqual(asks(take(db, [[REF, rows(ENDED())]])[0]).filter(([what]) => what === '定存'), [], `對照：${why}`);
});

test('預覽｜這份對帳單上沒有核對到、可能到期的定存：請他自己確認，餘額不動；別家銀行的、還沒到期的、數字比這一份新的都不提', () => {
  const cd = (/** @type {any} */ more = {}) => mine({ id: 'cd', name: '台新定存', balance: 170000, balanceAsOf: REF, balanceSource: 'manual', ...more }), rows = [demand({ balance: 326000 })];
  const told = (/** @type {any} */ account, /** @type {any[]} */ printed = rows, /** @type {any} */ more = {}, route = { deterministic: true }) => previewBalancesForDb(book(mine({ accountNo: FULL }), JSON.parse(JSON.stringify(account))), statement(printed, { referenceDate: '2026-12-31', ...more }), route).left.map((/** @type {any} */ a) => a.id);
  const own = { name: '年底那張', bank: '台新', accountNo: OWN, cdKey: '台新|8802|TWD|2026/06/07~2026/12/07|170000|#1', balanceSource: 'statement' }, AI = { deterministic: false };
  const auto = { ...own, accountNo: MASK, cdKey: '台新|3301|TWD|2026/06/07~2026/12/07|170000|#1' };
  for (const [why, more, route] of /** @type {[string, any, any?][]} */ ([
    ['名稱寫了是台新的定存', {}], ['寫成「臺新」', { name: '臺新 定期存款' }], ['名稱裡有到期日', { name: '台新定存（12/7 到期）' }], ['名稱沒寫銀行，帳號對得上', { name: '定存', accountNo: FULL }], ['名稱沒寫銀行，記過機構', { name: '定存', bank: '台新國際商業銀行' }],
    ['有自己帳號的那一張，過了到期日', own], ['AI 讀的不會自動歸零', auto, AI], ['讀不出到期日，這一份印了它的帳號、沒有印它', { ...auto, cdKey: '台新|3301|TWD||170000|#1' }],
    ['讀不出到期日，印的是末四碼一樣的別戶：分不出來，多提一句', { ...auto, accountNo: '900200****3301', cdKey: '台新|3301|TWD||170000|#1' }],
  ])) assert.deepEqual(told(cd(more), rows, {}, route), ['cd'], why);
  for (const [why, more, route] of /** @type {[string, any, any?][]} */ ([
    ['沒寫是哪家銀行', { name: '定存' }], ['別家銀行的', { name: '國泰定存' }], ['名稱寫台新、記的是別家', { bank: '國泰世華銀行' }], ['名稱裡還有活存', { name: '台新（活存＋定存）' }], ['已經是 0', { balance: 0 }], ['欠的錢', { balance: -7 }],
    ['他填的日子比這一份新', { balanceAsOf: '2027-01-07' }], ['同一天', { balanceAsOf: '2026-12-31' }], ['說不出是哪一天的', { balanceAsOf: undefined }], ['不是現金帳戶', { type: 'other' }], ['美元的，這一份只有台幣', { currency: 'USD' }],
    ['範本讀的會自動歸零，不用再說', auto], ['還沒到期', { ...own, cdKey: '台新|8802|TWD|2026/06/07~2027/06/07|170000|#1' }], ['到期那一天', { ...own, cdKey: '台新|8802|TWD|2026/06/07~2026/12/31|170000|#1' }],
    ['讀不出到期日，這一份也沒有印它的帳號', { ...own, cdKey: '台新|8802|TWD||170000|#1' }],
    ['到期了，可是他後來自己改過數字', { ...auto, balance: 500000, balanceAsOf: '2027-01-08', balanceSource: 'manual' }, AI], ['補匯舊的那一份，這一張那時候還沒開始', { ...auto, balanceAsOf: '2027-01-31', cdKey: '台新|3301|TWD|2026/12/07~2027/06/07|170000|#1' }, AI],
  ])) assert.deepEqual(told(cd(more), rows, {}, route), [], why);
  assert.deepEqual([told(cd(), [debit()], ONLY), told(cd(), [demand({ kind: undefined })])], [[], []], '簽帳金融卡明細、規則卡讀的，本來就看不出有沒有定存');
  // 同一列印了兩次：問的是第一次的那一列，第二次的不算「問不了的」，照樣提
  for (const printed of [rows, [...rows, ...rows]]) assert.deepEqual(told(cd({ accountNo: '9001****3301' }), printed), ['cd']);
  // 過了到期日、這一份還印著的：認得出來，不提
  assert.deepEqual(told(cd(auto), [...rows, ENDED()], {}, AI), []);
  // 抬頭只抄到「銀行」兩個字，說不出是哪一家：不當成名稱裡寫了它
  for (const bank of ['銀行', '商業銀行', '國際商業銀行']) assert.deepEqual([told(cd({ name: '國泰定存' }), rows, { bank }), told(cd({ name: '國泰定存', bank }), rows, { bank })], [[], ['cd']], bank);
  assert.deepEqual(told(cd({ currency: 'USD', balance: 7000 }), rows, { accountCurrency: { [MASK]: 'TWD', '900100****8803': 'USD' } }), ['cd'], '美元的帳戶在幣別表上：這一份管得到');
  // 同一家銀行分兩份印：定存印著另一個活存的帳號，那個活存不在這一份上，回來的錢還沒匯進來，不提；分不出是誰的照樣提
  const other = { ...auto, cdKey: '台新|8802|TWD|2026/06/07~2026/12/07|170000|#1' };
  for (const [why, more, b, want] of /** @type {[string, any, any, string[]][]} */ ([
    ['自動建的', other, { accountNo: OWN }, []], ['自己登記的', { accountNo: OWN }, { accountNo: OWN }, []], ['另一個活存只記末碼', other, { accountNo: '****8802' }, []], ['另一個活存只填末四碼', other, { accountNo: '8802' }, []], ['另一個活存只填末三碼', other, { accountNo: '802' }, []], ['另一個活存只填兩碼，太短了跟誰都像', other, { accountNo: '02' }, ['cd']], ['另一個活存沒有填帳號', other, { accountNo: '' }, ['cd']], ['另一個活存前面加了銀行代碼', { accountNo: OWN }, { accountNo: '812-900100778802' }, []],
    ['另一個活存前面連著寫了分行代碼', { ...other, accountNo: '900100****8802' }, { accountNo: `0012${OWN}` }, []], ['定存自己前面連著寫了分行代碼', { accountNo: `0012${OWN}` }, { accountNo: '900100****8802' }, []],
    ['另一個是別家銀行的', other, { accountNo: OWN, bank: '國泰世華銀行' }, ['cd']], ['另一個也是定存', other, { name: '台新定存', accountNo: OWN, balance: 0 }, ['cd']], ['另一個是對帳單建的定存，名稱看不出來', other, { name: '旅遊基金', accountNo: OWN, cdKey: '台新|8802|TWD|2026/07/07~2027/07/07|420000|#1' }, ['cd']], ['另一個活存是別的帳號', other, { accountNo: '900100771234' }, ['cd']], ['另一個不是現金帳戶', other, { type: 'investment', accountNo: OWN }, ['cd']],
  ])) assert.deepEqual(previewBalancesForDb(book(mine({ accountNo: FULL }), cd(more), mine({ id: 'other', ...b })), statement(rows, { referenceDate: '2026-12-31' }), AI).left.map((/** @type {any} */ a) => a.id), want, why);
  // 只請他看、不動它；補匯舊的那一份，照那一份的日期看
  const db = book(mine({ accountNo: FULL }), cd()), seen = take(db, [['2026-12-31', rows], ['2026-10-31', [demand({ balance: 156000 })]]]);
  assert.deepEqual([seen.map((/** @type {any} */ s) => s.left.length), db.accounts[1].balance, db.accounts.length], [[1, 0], 170000, 2]);
  // 分不出這一列是不是它、又問不了的（沒有編號）：不能說這一份沒有它
  assert.deepEqual(told({ ...cd({ accountNo: '9001****3301' }), id: undefined }, [demand({ balance: 326000, masked: '900177****3301' })]), []);
});

test('匯入｜對帳單自己建的定存，拿去改記別的錢：到期歸零之後又放錢、還沒到期就換了幣別或種類，下一期都不動它；帳號一個字都不清', () => {
  const change = (/** @type {any} */ db, /** @type {any} */ patch) => { const cd = db.accounts[1], was = structuredClone(cd); Object.assign(cd, { balanceSource: 'manual', balanceAsOf: '2027-01-07', ...patch }); forgetStatement(cd, was); return cd; };
  const first = /** @type {[string, any[]]} */ ([REF, [demand({ balance: 200000 }), ENDED()]]), back = /** @type {[string, any[]]} */ (['2026-12-31', [demand({ balance: 370000 })]]), after = /** @type {[string, any[]]} */ (['2027-01-31', [demand({ balance: 370700 })]]);
  const fresh = (/** @type {any[]} */ ...papers) => { const db = book(); take(db, papers); return db; }, marks = (/** @type {any} */ a) => [a.accountNo, a.bank, a.cdKey];
  const gone = fresh(first, back);
  assert.equal(gone.accounts[1].balance, 0, '前提：到期歸零了');
  assert.deepEqual(marks(change(gone, { name: '國泰定存', balance: 500000 })), [MASK, undefined, 'left'], '帳號看不出是對帳單印的還是他填的，留著');
  assert.deepEqual([asks(take(gone, [after])[0]), kept(gone)], [[], [[NEW_DEMAND, 370700], ['國泰定存', 500000]]], '活存那一列也不會照著那個帳號認到它');
  // 分兩次存：先補了完整的帳號，再放錢進去
  const twice = fresh(first, back); change(twice, { accountNo: '900200223301' });
  assert.deepEqual(marks(change(twice, { name: '國泰定存', balance: 500000 })), ['900200223301', undefined, 'left'], '第二次看起來沒有改帳號，也不可以清掉他上次填的');
  assert.deepEqual(marks(change(twice, { accountNo: '700700445566' })), ['700700445566', undefined, undefined], '之後換成別的帳號：記號拿掉，靠新的帳號認');
  const once = fresh(first, back);
  assert.deepEqual(marks(change(once, { name: '國泰定存', balance: 500000, accountNo: '700700445566' })), ['700700445566', undefined, undefined], '一次改好');
  for (const [why, patch, want] of /** @type {[string, any, any[]][]} */ ([['換成美元', { name: '美元', currency: 'USD', balance: 7000 }, ['USD', 7000]], ['改成不是現金', { name: '基金', type: 'investment', balance: 300000 }, ['TWD', 300000]]])) {
    for (const still of [first[1], back[1]]) {   // 定存還印著、已經到期
      const db = fresh(first); change(db, patch); take(db, [['2027-02-28', still]]);
      assert.deepEqual([[db.accounts[1].currency, db.accounts[1].balance], db.accounts[1].cdKey, db.accounts.length], [want, 'left', still === first[1] ? 3 : 2], why);
    }
    // 以前的版本留下來的：改過幣別、種類，cdKey 還是原來那一張的
    const old = fresh(first), key = old.accounts[1].cdKey; Object.assign(old.accounts[1], patch, { balanceAsOf: '2026-12-01' });
    take(old, [['2027-02-28', first[1]], ['2027-03-31', back[1]]]);
    assert.deepEqual([old.accounts[1].cdKey === key, old.accounts[1].balance], [true, patch.balance], `${why}，以前改的：不寫進去，也不歸零`);
    // 改回原來的幣別、種類，放的是別的錢：不可以又變成那一張。只改名稱的不動它
    for (const [still, picked] of [[first[1], true], [back[1], undefined]]) {
      const again = structuredClone(old); again.accounts = again.accounts.slice(0, 2); again.accounts[1].picked = picked;
      assert.deepEqual([change(again, { name: '旅費' }).cdKey === key, again.accounts[1].bank], [true, '台新']);
      assert.deepEqual(marks(change(again, { currency: 'TWD', type: 'cash', balance: 77000 })), [MASK, undefined, 'left'], `${why}，再改回來`);
      take(again, [['2027-02-28', still]]);
      assert.equal(again.accounts[1].balance, 77000, `${why}，再改回來：那一張的數字不寫進來，也不歸零`);
    }
    if (!patch.currency) continue;
    const dollars = { ...time(9000, '2027/01/07~2028/01/07'), currency: 'USD' }, alone = book(structuredClone(old.accounts[1]));
    assert.deepEqual(asks(take(old, [['2027-04-30', [demand({ balance: 370000 }), dollars]]])[0]), [['定存', ['美元']]], '以前改的，也看得出裝的不是那一張：美元的定存來了，拿它來問');
    assert.deepEqual(previewBankTxForDb(alone, statement([], { transactions: TX, accountCurrency: {} })).rows.map((/** @type {any} */ r) => r.currency), TX.map(() => 'TWD'), '以前改的，它的幣別不是這個帳號的：台幣的交易照樣是台幣');
  }
  const same = fresh(first);
  assert.match(change(same, { name: '旅遊基金', balance: 177000 }).cdKey, /3301/, '對照：只改名稱、金額，看不出裝的是不是別的錢');
  // 歸零之後他先把續存的數字填回去：下一期拿續存的那一張來問，選是，總數不變
  for (const name of [undefined, '旅遊基金']) {
    const early = fresh(first, ['2026-12-31', [demand({ balance: 200000 })]]), cd = change(early, { balance: 170000, balanceAsOf: '2027-01-05', ...(name ? { name } : {}) });
    const [asked, quiet] = take(early, [['2027-01-31', [demand({ balance: 200000 }), RENEWED(170700)]], ['2027-02-28', [demand({ balance: 200000 }), RENEWED(170700)]]], { time: cd.name });
    assert.deepEqual([asks(asked), asks(quiet), sum(early.accounts), early.accounts.length], [[['定存', [cd.name]]], [], 370700, 2], name);
  }
});

test('匯入｜定存續存：金額一樣、起始日就是舊的到期日、一張對一張，新的那一張照舊的類別；對不上、分不出是哪一張續存的就是現金', () => {
  const kinds = (/** @type {any[]} */ old, /** @type {string[]} */ classes, /** @type {any[]} */ now, /** @type {any} */ said = {}) => {
    const db = book(); take(db, [[REF, [demand(), ...old]]]); classes.forEach((c, n) => { db.accounts[n + 1].class = c; });
    const before = db.accounts.length; take(db, [['2026-12-31', [demand(), ...now]]], said);
    return db.accounts.slice(before).map((/** @type {any} */ a) => a.class);
  };
  assert.deepEqual(kinds([ENDED()], ['備用金'], [RENEWED()]), ['備用金']);
  for (const other of [RENEWED(7000), { ...RENEWED(), currency: 'USD' }]) assert.deepEqual(kinds([ENDED()], ['備用金'], [RENEWED(), other]), ['備用金', '現金'], `同一天新開的別張不算：${other.balance} ${other.currency}`);
  for (const now of [[RENEWED(270000), RENEWED(170000)], [RENEWED(170000), RENEWED(270000)]]) assert.deepEqual(kinds([ENDED(), ENDED({ balance: 270000 })], ['備用金', '旅費'], now), now[0].balance === 270000 ? ['旅費', '備用金'] : ['備用金', '旅費'], '照金額一樣的那一張，跟印的順序無關');
  for (const [why, old, classes, now, want] of /** @type {[string, any[], string[], any[], string[]][]} */ ([
    ['利息滾進本金：契約的「守不到」', [ENDED()], ['備用金'], [RENEWED(170700)], ['現金']], ['不是接著那一天開始的', [ENDED()], ['備用金'], [time(170000, '2026/12/08~2027/06/08')], ['現金']], ['讀不出起始日', [ENDED()], ['備用金'], [time(170000, '')], ['現金']],
    ['不同幣別', [ENDED({ currency: 'USD' })], ['備用金'], [RENEWED()], ['現金']], ['不同帳號', [ENDED({ suffix: '8802', masked: OWN })], ['備用金'], [RENEWED()], ['現金']], ['末四碼一樣的別戶', [ENDED({ masked: '900200****3301' })], ['備用金'], [RENEWED()], ['現金']],
    ['新的有兩張一樣多：看不出是哪一張續存的', [ENDED()], ['備用金'], [RENEWED(), RENEWED()], ['現金', '現金']], ['舊的有兩張一樣多、類別不一樣', [ENDED(), ENDED()], ['備用金', '旅費'], [RENEWED()], ['現金']],
    ...[[ENDED(), ENDED({ masked: '9001****3301' })], [ENDED({ masked: '9001****3301' }), ENDED()]].map(old => /** @type {[string, any[], string[], any[], string[]]} */ (['舊的有兩張一樣多、其中一張證明不了是不是它', old, ['備用金', '旅費'], [RENEWED()], ['現金']])),
    ['舊的讀不出到期日', [time(170000, '2026/06/07~')], ['備用金'], [RENEWED()], ['現金']], ['舊的讀不出到期日、新的讀不出起始日', [time(170000, '2026/06/07~')], ['備用金'], [time(170000, '~2027/06/07')], ['現金']], ['兩份都只印末四碼：可能是別戶', [ENDED({ masked: '****3301' })], ['備用金'], [{ ...RENEWED(), masked: '****3301' }], ['現金']], ['前面印的碼數不一樣：可能是、證明不了', [ENDED({ masked: '9001****3301' })], ['備用金'], [RENEWED()], ['現金']],
  ])) assert.deepEqual(kinds(old, classes, now), want, why);
  // 接得上的那一張上個月就建過了：這個月才冒出來的同額那一張，不會再抄一次
  const late = book(); take(late, [[REF, [demand(), ENDED()]]]); late.accounts[1].class = '備用金';
  take(late, [['2026-12-31', [demand(), RENEWED()]], ['2027-01-31', [demand(), RENEWED(), RENEWED()]]]);
  assert.deepEqual(late.accounts.slice(1).map((/** @type {any} */ a) => a.class), ['備用金', '備用金', '現金']);
  const gone = book(); take(gone, [[REF, [demand(), ENDED()]]]); gone.accounts[1].class = '備用金';
  take(gone, [['2026-12-31', [demand(), time(170000, '2026/12/07~2027/01/07')]], ['2027-01-31', [demand(), RENEWED()]]]);
  assert.deepEqual(gone.accounts.slice(1).map((/** @type {any} */ a) => a.class), ['備用金', '備用金', '現金'], '上個月建過的那一張已經到期、這一份沒有印，也一樣');
  // 舊的有幾張，數的是對帳單印過的末幾碼，不看帳號那一格：那一格他改得到（換成存單號碼、清掉、只抄幾碼），拿它排除，剩下的那一張看起來就像是唯一的
  for (const accountNo of ['55566677', '', '9001003301', '900200****3301']) for (const at of [1, 2]) {
    const db = book(); take(db, [[REF, [demand(), ENDED(), ENDED()]]]); db.accounts[1].class = '備用金'; db.accounts[2].class = '旅費'; db.accounts[at].accountNo = accountNo;
    take(db, [['2026-12-31', [demand(), RENEWED()]]]); assert.equal(db.accounts.at(-1).class, '現金', `第 ${at} 張的帳號是「${accountNo}」`);
  }
  assert.deepEqual(kinds([ENDED(), ENDED({ masked: '900200****3301' })], ['備用金', '旅費'], [RENEWED()]), ['現金'], '另一張是末四碼一樣的別戶：不分，當成有兩張');
  // 印的碼數不一樣、日期讀不出來：看不出不是，也算一張
  const longer = { masked: '900100***73301', suffix: '73301' }, shorter = { masked: '900100*****301', suffix: '301' };
  for (const other of [ENDED(longer), ENDED(shorter), time(170000, '2026/06/07~'), time(170000, '')]) for (const old of [[ENDED(), other], [other, ENDED()]]) {
    assert.deepEqual(kinds(old, old.map(row => row === other ? '旅費' : '備用金'), [RENEWED()]), ['現金'], `舊的另一張：${other.masked}、${other.period}`);
  }
  for (const other of [{ ...RENEWED(), ...longer }, { ...RENEWED(), ...shorter }, time(170000, '~2027/06/07')]) for (const now of [[RENEWED(), other], [other, RENEWED()]]) {
    assert.deepEqual(kinds([ENDED()], ['備用金'], now), ['現金', '現金'], `新的另一張：${other.masked}、${other.period}`);
  }
  for (const other of [ENDED({ suffix: '8802', masked: OWN }), time(170000, '2026/06/08~2026/12/08'), ENDED({ currency: 'USD' }), ENDED({ balance: 277000 })]) {
    assert.deepEqual(kinds([ENDED(), other], ['備用金', '旅費'], [RENEWED()]), ['備用金'], `對照：印出來就看得出不是的不算：${other.masked}、${other.period}`);
  }
  const trip = book(mine({ id: 'trip', name: '旅費定存', balance: 170000, class: '旅費', accountNo: '55566677' }));
  take(trip, [['2026-10-31', [demand(), ENDED()]]], { time: '旅費定存' }); take(trip, [[REF, [demand(), ENDED(), ENDED()]]]); trip.accounts.at(-1).class = '備用金';
  assert.deepEqual(trip.accounts.filter((/** @type {any} */ a) => a.cdKey).map((/** @type {any} */ a) => [a.class, a.accountNo]), [['旅費', '55566677'], ['備用金', MASK]], '前提：選「是」的那一張留著存單號碼，另一張新建');
  take(trip, [['2026-12-31', [demand(), RENEWED()]]]); assert.equal(trip.accounts.at(-1).class, '現金');
  // 只有一張，當初印的末幾碼卻不一樣：他填的存單號碼剛好跟這個帳號一樣，也不是它
  for (const [masked, suffix, want] of [[OWN, '8802', '現金'], [longer.masked, longer.suffix, '現金'], [MASK, '3301', '備用金']]) {
    const slip = book(); take(slip, [[REF, [demand(), ENDED({ masked, suffix })]]]); Object.assign(slip.accounts[1], { class: '備用金', accountNo: MASK });
    take(slip, [['2026-12-31', [demand(), RENEWED()]]]); assert.equal(slip.accounts.at(-1).class, want, masked);
  }
  // 他這次選的那個帳戶的類別優先
  const pick = book(mine({ id: 'cd', name: '台新定存', balance: 340000, class: '旅費' })), said = { time: '台新定存' };
  take(pick, [[REF, [demand(), ENDED()]]]); pick.accounts.at(-1).class = '備用金'; take(pick, [['2026-12-31', [demand(), RENEWED(), time(170000, '2026/12/01~2027/06/01')]]], said);
  assert.deepEqual(pick.accounts.filter((/** @type {any} */ a) => /12\/0[17]〜2027/.test(a.name)).map((/** @type {any} */ a) => a.class), ['旅費', '旅費']);
  for (const accountNo of [undefined, MASK]) {
    const db = book(mine({ id: 'cd', name: '國泰定存', balance: 170000, class: '備用金', bank: '國泰', accountNo, cdKey: '國泰|3301|TWD|2026/06/07~2026/12/07|170000|#1' })); take(db, [['2026-12-31', [demand(), RENEWED()]]]);
    assert.equal(db.accounts.at(-1).class, '現金', `別家銀行、${accountNo ? '看得到的帳號' : '末四碼'}剛好一樣`);
  }
});

test('匯入｜定存到期改名：手動記在它名下的交易跟著改；匯入的、信用卡費明細、別的帳戶也叫這個舊名的不動', () => {
  const run = (/** @type {any[]} */ olds, /** @type {any[]} */ more, /** @type {any[]} */ transactions) => {
    const db = /** @type {any} */ (book()); take(db, [[REF, [demand({ balance: 200000 }), ...olds]]]); for (const a of db.accounts.slice(1)) a.name = '年底那張';
    db.accounts.push(...more); db.transactions = transactions.map((t, n) => ({ id: `t${n}`, type: 'income', amount: 7, account: '年底那張', ...t }));
    take(db, [['2026-12-31', [demand({ balance: 370000 })]]]);
    assert.deepEqual(db.accounts.slice(1, 1 + olds.length).map((/** @type {any} */ a) => [a.name, a.balance]), olds.map(() => ['年底那張（已到期）', 0]), '前提：都到期改名了');
    return [owners(db), db.settings.accountNamesLastAlignedAt];
  };
  const hand = { source: 'manual', ledger: 'cashflow' }, stamp = '2026-12-24T04:00:00.000Z', bank = { ledger: 'cashflow', bankRef: 'bank|900100****7702|2026-11-07|in|7|7|x|' }, card = { ledger: 'card', source: 'stmt' };
  const [names, at] = run([ENDED()], [], [hand, { ...hand, account: '別的' }, bank, card]);
  assert.deepEqual(names, ['年底那張（已到期）', '別的', '年底那張', '年底那張']);
  assert.equal(new Date(at).getTime(), Date.now(), '改到交易的那一刻要記下來，跟在帳戶表單改名一樣'); assert.ok(stamp);
  assert.deepEqual(run([ENDED()], [], [bank, card]), [['年底那張', '年底那張'], undefined], '沒有改到交易：不記');
  assert.deepEqual(run([ENDED()], [mine({ name: '年底那張', bank: '國泰世華銀行' })], [hand]), [['年底那張'], undefined], '分不出是哪一個帳戶的');
  // 兩張都叫這個名字、同一批到期：改完第一張，第二張看起來就成了唯一的
  for (const olds of [[ENDED(), ENDED({ balance: 270000 })], [ENDED({ balance: 270000 }), ENDED()]]) assert.deepEqual(run(olds, [], [hand]), [['年底那張'], undefined]);
  // 這一次新建的剛好也叫這個名字：手動記的是匯入以前的，還是到期的那一張的
  const fresh = /** @type {any} */ (book(mine({ name: NEW_DEMAND, balance: 170000, bank: '台新', accountNo: MASK, cdKey: '台新|3301|TWD|2026/06/07~2026/12/07|170000|#1' })));
  fresh.transactions = [{ id: 't', type: 'income', amount: 7, ...hand, account: NEW_DEMAND }]; take(fresh, [['2026-12-31', [demand({ balance: 370000 })]]]);
  assert.deepEqual([fresh.accounts.map((/** @type {any} */ a) => a.name), owners(fresh)], [[`${NEW_DEMAND}（已到期）`, NEW_DEMAND], [`${NEW_DEMAND}（已到期）`]]);
  // 同名的另一個，這次換成分開的兩張、拿掉了：看不出手動記的是誰的
  const split = /** @type {any} */ (book()); take(split, [[REF, [demand({ balance: 200000 }), ENDED()]]]); split.accounts[1].name = '年底那張';
  split.accounts.push(mine({ id: 'lump', name: '年底那張', balance: 277000, askBank: '台新' })); split.transactions = [{ id: 't', type: 'income', amount: 7, ...hand, account: '年底那張' }];
  take(split, [['2026-12-31', [demand({ balance: 370000 }), time(100000, '2026/06/17~2027/06/17'), time(177000, '2026/06/27~2027/06/27')]]], { time: '年底那張' });
  assert.deepEqual([kept(split), owners(split)], [[[NEW_DEMAND, 370000], ['年底那張（已到期）', 0], ['台新 定存 2026/06/17〜2027/06/17・$100000', 100000], ['台新 定存 2026/06/27〜2027/06/27・$177000', 177000]], ['年底那張']]);
  const blank = /** @type {any} */ (book()); take(blank, [[REF, [demand({ balance: 200000 }), ENDED()]]]); blank.accounts[1].name = ''; blank.transactions = [{ id: 't', type: 'income', amount: 7, ...hand, account: '' }];
  take(blank, [['2026-12-31', [demand({ balance: 370000 })]]]);
  assert.deepEqual([blank.accounts[1].name, owners(blank)], ['（已到期）', ['']], '名稱是空白的：沒寫帳戶的交易，看不出是不是它的');
});

test('匯入｜改過的備份檔，帳戶的編號不對勁：沒有編號、跟別人重複、不是文字的都不拿來問，也不會被蓋掉或拿掉；編號是數字的選得到', () => {
  const house = { name: '合成房產', type: 'other', class: '房產', currency: 'TWD', balance: 7000000 };
  const db = { accounts: [structuredClone(house), mine({ id: 7 })], transactions: [], settings: {} }, parsed = statement([demand(), time(270000)]), { questions } = previewBalancesForDb(db, parsed);
  assert.deepEqual(questions.map(q => q.at), [[0]], '前提：定存那一列沒有問，照舊新建');
  applyBalancesToDb(db, parsed, { links: accountLinks(questions, say(questions, '薪轉戶')) });
  assert.deepEqual(db.accounts[0], house);
  assert.deepEqual(db.accounts.slice(1).map((/** @type {any} */ a) => [a.id === 7, a.balance]), [[true, 407000], [false, 270000]]);
  const lump = { accounts: [mine({ id: 7, name: '台新定存', balance: 500000 })], transactions: [], settings: {} };
  next(lump, THREE(), REF, '台新定存');
  assert.deepEqual(lump.accounts.map((/** @type {any} */ a) => [a.id === 7, a.balance]), [[false, 270000], [false, 170000], [false, 60000]], '換成分開記的，原本那一筆要拿得掉');
  // 選了也指不到它：照編號去找，找到的可能是房子。問了又不照做，不如不問，照舊新建。
  const deposit = mine({ name: '台新定存', balance: 500000 }), full = typed({ balance: 920000, accountNo: MASK, bank: '台新' }), odd = JSON.parse('{"toString":7,"valueOf":7}');
  for (const [why, rows, own] of /** @type {[string, any[], any][]} */ ([['一筆換成三張定存', THREE(), deposit], ['一張定存', [time(500000)], deposit], ['一個活存', [demand()], mine()], ['認得出來、數字比較新的活存', [demand(), ...THREE()], full]])) {
    const ask = (/** @type {any[]} */ accounts) => previewBalancesForDb({ accounts, transactions: [], settings: {} }, statement(rows)).questions.map(names);
    assert.deepEqual(ask([own]), [[own.name]], `前提：編號好好的會問｜${why}`);
    for (const id of ['mine', undefined, '', odd]) for (const first of [true, false]) {
      const pair = [{ ...house, id: 'mine' }, { ...own, id }], accounts = structuredClone(first ? pair : pair.reverse()), before = structuredClone(accounts), book = { accounts, transactions: [], settings: {} };
      assert.deepEqual(next(book, rows, REF), [], `${why}｜編號 ${typeof id} ${typeof id === 'string' ? id : ''}`);
      assert.deepEqual(book.accounts.slice(0, 2), before, `${why}｜房子排${first ? '前' : '後'}面：兩個都不可以動`);
    }
  }
  assert.deepEqual(asked([mine({ id: 7 }), { ...house, id: '7' }], [demand()]), [], '數字 7 跟文字 7 送回來是一樣的，也算重複');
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

// ---- 改名 ----

test('匯入｜「算在裡面」的帳戶改名：它的銀行交易跟著改；別的台幣現金帳戶也叫這個舊名，就不照舊名改', async () => {
  const rename = async (/** @type {string} */ id, /** @type {string} */ name) => {
    const res = await fetch(`${base}/accounts/${id}`, { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ name }) });
    assert.equal(res.status, 200);
    return (await getDb()).transactions.map((/** @type {any} */ t) => t.account);
  };
  const lump = typed({ name: '台新', balance: 907000 });
  const { db } = await send([lump], [demand(), time(500000)], '台新');
  assert.deepEqual([db.accounts[0].accountNo, db.transactions.map((/** @type {any} */ t) => t.account)], [undefined, ['台新', '台新']], '前提：帳戶上沒有帳號，交易認不出是它的');
  assert.deepEqual(await rename('mine', '台新存款'), ['台新存款', '台新存款'], '不跟著改，就掛在一個不存在的帳戶名底下');
  await send([lump, mine({ id: 'same', name: '台新', balance: 7, currency: 'USD' })], [demand(), time(500000)], '台新');
  const book = await getDb(); book.transactions.push({ id: 'cash', date: '2026-11-07', type: 'expense', category: '餐飲', amount: 7, account: '台新' }); await saveDb(book);
  assert.deepEqual(await rename('same', '台新美元'), ['台新', '台新', '台新美元'], '改名的是另一個同名的帳戶：銀行的交易不動，手動記的照舊名改');
  for (const [why, more, want] of /** @type {[string, any, string][]} */ ([
    ['同名的是美元帳戶', { currency: 'USD' }, '台新存款'], ['同名的是房子', { type: 'other' }, '台新存款'], ['同名的是另一個台幣現金帳戶，分不出是誰的', {}, '台新'],
  ])) {
    await send([lump, mine({ id: 'same', name: '台新', balance: 7, ...more })], [demand(), time(500000)], questions => questions.map(q => ({ q, id: 'mine' })));   // 兩個同名，照編號選
    assert.deepEqual(await rename('mine', '台新存款'), [want, want], why);
  }
  for (const more of [{ currency: 'USD' }, { type: 'other' }]) {
    await send([lump, mine({ id: 'same', name: '台新', balance: 7, ...more })], [demand(), time(500000)], '台新');
    const left = await getDb(); left.accounts = left.accounts.filter((/** @type {any} */ a) => a.id === 'same'); await saveDb(left);
    assert.deepEqual(await rename('same', '台新二'), ['台新', '台新'], `原本那一筆刪掉了，剩下同名的${more.type ? '房子' : '美元帳戶'}改名：以前匯入的交易不是它的`);
  }
});

test('匯入｜沒說過「算在裡面」的帳戶改名：以前刪掉的同名帳戶留下的銀行交易，不跟著改', async () => {
  const ref = (/** @type {string} */ masked) => `bank|${masked}|2026-11-07|in|77000|470000|薪資|合成薪水`;
  const rename = async (/** @type {any} */ more, /** @type {any} */ patch = {}) => {
    const db = await getDb();
    db.accounts = [mine({ name: '備用', ...more })];
    db.transactions = [['old', '900200****7702'], ['now', MASK]].map(([id, masked]) => ({ id, date: '2026-11-07', type: 'income', category: '薪資', amount: 77000, account: '備用', source: 'bank', bankRef: ref(masked) }));
    await saveDb(db);
    const res = await fetch(`${base}/accounts/mine`, { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ name: '新備用', ...patch }) });
    assert.equal(res.status, 200);
    return (await getDb()).transactions.map((/** @type {any} */ t) => t.account);
  };
  const cd = { bank: '台新', cdKey: '台新|3301|TWD|2026/07/07~2027/07/07|420000|#1' };
  for (const [why, more, patch, now] of /** @type {[string, any, any, string][]} */ ([
    ['對帳單記好的', { accountNo: MASK, bank: '台新' }, {}, '新備用'], ['自己填好完整帳號的，沒有記下機構', { accountNo: '900100773301' }, {}, '新備用'], ['沒填帳號的', {}, {}, '備用'], ['只有機構、沒有帳號的', { bank: '台新' }, {}, '備用'],
    ['同一次把帳號清掉', { accountNo: MASK, bank: '台新' }, { accountNo: '' }, '備用'], ['選成某一張定存的', { ...cd, accountNo: MASK, picked: true }, {}, '備用'], ['對帳單自己建的定存', { ...cd, accountNo: MASK }, {}, '備用'],
  ])) assert.deepEqual(await rename(more, patch), ['備用', now], why);
  assert.deepEqual(await rename({ askBank: '台新' }), ['新備用', '新備用'], '對照：說過「算在裡面」的，交易只能靠名字認，都跟著改');
  assert.deepEqual(await rename({ askBank: '台新' }, { currency: 'USD' }), ['新備用', '新備用'], '同一次把幣別也改了：那些交易還是它的');
  assert.deepEqual(await rename({ ...cd, accountNo: MASK, picked: true, askBank: '國泰世華銀行' }), ['新備用', '新備用'], '一筆包了兩家銀行的：先說國泰的算在裡面，後來又選成台新的定存，國泰那幾筆還是只能靠名字認');
});

test('匯入｜選了「算在裡面」，之後打開 App、改名、改幣別、別的帳戶改名：只看得到末幾碼的交易，不會被末幾碼一樣的別的帳戶拿走；帳號證明是別的帳戶的才改', async () => {
  const LAST = '****3301', lump = typed({ name: '台新', balance: 907000 }), rows = [demand(), time(500000)];
  const other = (/** @type {any} */ more) => mine({ id: 'other', name: '家用', balance: 7000, bank: '台新', ...more });
  const printed = (/** @type {string} */ acctMasked) => ({ transactions: TX.map(t => ({ ...t, acctMasked })), accountCurrency: { [MASK]: 'TWD', [acctMasked]: 'TWD' } });
  const now = async () => owners(await getDb());
  const open = async () => assert.equal((await fetch(`${base}/accounts/reconcile-names`, { method: 'POST' })).status, 200);
  const acts = /** @type {[string, string, string, () => Promise<any>][]} */ ([
    ['打開 App', '台新', '家用', open], ['改名', '台新存款', '家用', () => put('mine', { name: '台新存款' })], ['改幣別', '台新', '家用', () => put('mine', { currency: 'USD' })],
    ['別的帳戶改名', '台新', '家用二', () => put('other', { name: '家用二' })],
  ]);
  for (const [act, name, theirs, go] of acts) {
    await send([lump, other({ accountNo: '3301' })], rows, '台新', printed(LAST));
    assert.deepEqual(await now(), ['台新', '台新'], '前提：匯入的時候掛在他選的那個帳戶');
    await go();
    assert.deepEqual(await now(), [name, name], `${act}：別的帳戶本來就在，只填了末四碼`);
    for (const [why, masked, more, want] of /** @type {[string, string, any, string][]} */ ([
      ['別的帳戶填了完整帳號，可是交易只印末四碼', LAST, { accountNo: '900200773301' }, name],
      ['交易看得到前面，可是別的帳戶只知道末四碼', MASK, { accountNo: LAST, accountNoSuffixOnly: true }, name],
      ['交易看得到前面，別的帳戶填的完整帳號對得上', MASK, { accountNo: '900100773301' }, theirs],
    ])) {
      const { db } = await send([lump], rows, '台新', printed(masked));
      db.accounts.push(other(more)); await saveDb(db);
      await go();
      assert.deepEqual(await now(), [want, want], `${act}：${why}`);
    }
    const { db } = await send([lump], rows, '台新', printed(LAST));
    delete db.accounts[0].askBank; db.accounts.push(other({ accountNo: '3301' })); await saveDb(db);
    await go();
    assert.deepEqual(await now(), [theirs, theirs], `${act}：對照，沒說過「算在裡面」的，照舊靠帳號改`);
  }
});

test('改名｜跟「算在裡面」的帳戶同名過的別的帳戶：靠帳號認得的那幾筆，跟著它改成新名字，不會留給「算在裡面」的帳戶', async () => {
  const lump = mine({ name: '台新', balance: 907000, askBank: '台新' });                                                       // 說過「算在裡面」，沒有記下帳號
  const known = mine({ id: 'known', name: '台新', balance: 7000, bank: '台新', accountNo: '900200****7702' });                  // 靠帳號認得
  const third = mine({ id: 'third', name: '家用', balance: 7, bank: '台新', accountNo: '3301' });                               // 末四碼剛好跟整筆那幾筆交易一樣
  for (const [why, accounts, steps, want] of /** @type {[string, any[], [string, string][], string[]][]} */ ([
    ['本來就同名', [lump, known, third], [['known', '台新活存']], ['台新', '台新活存']],
    ['整筆的那一個先改成同名', [{ ...lump, name: '台新定存' }, known, third], [['mine', '台新'], ['known', '台新活存']], ['台新', '台新活存']],
    ['兩個對調名字', [{ ...lump, name: '薪轉' }, known, third], [['mine', '台新'], ['known', '薪轉']], ['台新', '薪轉']],
  ])) {
    const db = await getDb();
    db.accounts = structuredClone(accounts);
    db.transactions = [['****3301', accounts[0].name], ['****7702', '台新']].map(([masked, account], i) => ({ id: `t${i}`, date: '2026-11-07', type: 'income', category: '薪資', amount: 77000, account, source: 'bank', bankRef: `bank|${masked}|2026-11-07|in|77000|470000|薪資|合成薪水` }));
    await saveDb(db);
    for (const [id, name] of steps) await put(id, { name });
    assert.equal((await fetch(`${base}/accounts/reconcile-names`, { method: 'POST' })).status, 200);
    assert.deepEqual((await getDb()).transactions.map((/** @type {any} */ t) => t.account), want, `${why}：第一筆是他選的那一個的，第二筆是靠帳號認得的`);
  }
});

test('改名｜沒有名稱的帳戶補上名稱：另一個空白名稱、說過「算在裡面」的帳戶，只印末四碼的交易不會被拿走', async () => {
  for (const name of [undefined, null, JSON.parse('{"toString":null}'), { label: '薪轉' }]) {
    const db = await getDb();
    db.accounts = [mine({ name, balance: 7000, bank: '台新', accountNo: '900200****7702' }), mine({ id: 'blank', name: '', balance: 907000, askBank: '台新' })];
    db.transactions = ['', name].map((account, i) => ({ id: `t${i}`, date: '2026-11-07', type: 'income', category: '薪資', amount: 77000, account, source: 'bank', bankRef: 'bank|****7702|2026-11-07|in|77000|470000|薪資|合成薪水' }));
    await saveDb(db);
    const kept = owners(await getDb());
    assert.deepEqual(owners((await put('mine', { name: '薪轉' })).db), kept, `${JSON.stringify([name])}：沒有這一格、讀不出來，跟空白不是同一回事；兩邊都讀不出來，也不是同一個名字`);
  }
});

test('改名｜名稱空白的帳戶補上名稱：寫著空白的銀行交易，說過「算在裡面」的才跟著改；別的帳戶也是同一種空白、也說過同一家銀行的，分不出是誰的，不改；末幾碼跟別的帳戶一樣的也不改', async () => {
  const lump = (/** @type {any} */ more = {}) => mine({ name: '', balance: 907000, askBank: '台新', ...more }), other = (/** @type {any} */ more = {}) => mine({ id: 'other', name: '', balance: 7, ...more });
  for (const [why, accounts, want] of /** @type {[string, any[], string][]} */ ([
    ['只有它', [lump()], '薪轉'], ['另一個也是空白、也說過「算在裡面」', [lump(), other({ askBank: '台新' })], ''], ['也說過，同一家銀行的另一種寫法', [lump(), other({ askBank: '台新國際商業銀行' })], ''], ['也說過，是別家銀行', [lump(), other({ askBank: '合作金庫' })], '薪轉'],
    ['另一個也是空白，沒說過', [lump(), other()], '薪轉'], ['沒說過，有別家銀行的帳號', [lump(), other({ accountNo: '700700889900', bank: '合作金庫' })], '薪轉'], ['也說過，可是是另一種空白', [lump(), other({ name: '　', askBank: '台新' })], '薪轉'], ['也說過，可是它沒有名稱這一格', [lump(), other({ name: undefined, askBank: '台新' })], '薪轉'],
    ['另一個有名稱、也沒說過，末四碼剛好一樣', [lump(), other({ name: '家用', accountNo: '900200773301', bank: '台新' })], ''],
    ['另一個沒有名稱這一格，末四碼剛好一樣', [lump(), other({ name: undefined, accountNo: '900200773301', bank: '台新' })], ''],
    ['沒說過「算在裡面」', [mine({ name: '', balance: 907000 })], ''], ['它不是空白，是沒有名稱', [lump({ name: undefined })], ''], ['是讀不出來', [lump({ name: JSON.parse('{"toString":null}') })], ''], ['是空清單', [lump({ name: [] })], ''],
  ])) {
    const db = await getDb();
    db.accounts = accounts; db.transactions = [{ id: 't', date: '2026-11-07', type: 'income', category: '薪資', amount: 77000, account: '', source: 'bank', bankRef: 'bank|****3301|2026-11-07|in|77000|470000|薪資|合成薪水' }];
    await saveDb(db);
    assert.deepEqual(owners((await put('mine', { name: '薪轉' })).db), [want], why);
  }
});

test('改名｜兩個帳戶的名稱都是空白：照提示幫「算在裡面」的那一個取名，它的舊交易跟著改；別家銀行轉給它的，預覽、存下來的、那個月的結餘都不算支出；重開 App、再匯一期都一樣', async () => {
  const lump = typed({ name: '', balance: 907000, askBank: '台新' });
  for (const [why, more, owner] of /** @type {[string, any, string][]} */ ([
    ['另一個沒匯過對帳單', {}, '薪轉'], ['有別家銀行的帳號', { accountNo: '700700889900', bank: '合作金庫' }, '薪轉'], ['美元', { currency: 'USD' }, '薪轉'], ['房子', { type: 'other' }, '薪轉'], ['另一種空白', { name: '　' }, '薪轉'], ['沒有名稱這一格', { name: undefined }, '薪轉'],
    ['在別家銀行也說過「算在裡面」', { askBank: '合作金庫' }, '薪轉'],
  ])) {
    const db = await getDb();
    db.accounts = JSON.parse(JSON.stringify([lump, mine({ id: 'other', name: '', balance: 7, ...more })])); db.transactions = [past()];
    await saveDb(db);
    for (const now of [(await put('mine', { name: '薪轉' })).db, await reopen()]) assert.deepEqual([owners(now), previewBankTxForDb(now, /** @type {any} */ (PAID())).rows[1].type], [[owner], 'transfer'], why);
    const paid = await pay();
    assert.deepEqual([paid.transactions.find((/** @type {any} */ t) => t.amount === 47000)?.type, computeCashflow(paid, '2026-11').net], ['transfer', 15000], `${why}：存下來的收支別、那個月的結餘`);
    const again = await send(paid.accounts, [demand(), time(500000)], allMine, {}, paid.transactions.slice(0, 1));
    assert.deepEqual([again.status, owners(again.db), previewBankTxForDb(await reopen(), /** @type {any} */ (PAID())).rows[1].type], [200, [owner, '薪轉', '薪轉'], 'transfer'], `${why}：再匯一期`);
  }
});

test('改名｜名稱空白的帳戶自己填了帳號、又證明不了是同一個：它不是別的帳戶，舊交易照樣跟著它改', async () => {
  for (const others of [[], [mine({ id: 'other', name: '', balance: 7 })]]) for (const accountNo of [MASK, '3301']) {
    const db = await getDb();
    db.accounts = [typed({ name: '', balance: 907000, askBank: '台新', accountNo }), ...others]; db.transactions = [past('bank2|台新|900100773301')];
    await saveDb(db);
    assert.deepEqual(owners((await put('mine', { name: '薪轉' })).db), ['薪轉'], `填的是 ${accountNo}，另外有 ${others.length} 個空白的`);
  }
});

test('改名｜兩個帳戶的名稱都是空白：跟著改的只有它說過「算在裡面」的那一家銀行的；別的帳戶都有名稱的，不看是哪一家', async () => {
  for (const [name, want] of /** @type {[string, string[]][]} */ ([['', ['薪轉', '薪轉', '', '']], ['家用', ['薪轉', '薪轉', '薪轉', '薪轉']]])) {
    const db = await getDb();
    db.accounts = [typed({ name: '', balance: 907000, askBank: '台新' }), mine({ id: 'other', name, balance: 7 })];
    db.transactions = [past(), past('bank2|台新國際商業銀行|900100773301', { id: 'long' }), past('bank2|國泰世華銀行|700700****8804', { id: 'else' }), past('bank2||700700****8804', { id: 'none' })];
    await saveDb(db);
    await put('mine', { name: '薪轉' });
    assert.deepEqual(owners(await reopen()), want, `另一個叫 ${JSON.stringify(name)}：台新兩種寫法、別家銀行、看不出是哪一家`);
  }
});

/** 兩個名稱空白的帳戶（甲說過「算在裡面」、乙沒說過）取名，看另一筆銀行交易掛在誰名下；每取一次名就重開一次 App。
 * 回四次：甲取名「薪轉」；乙接著取名「家用」；換成乙先、甲後；乙本來就叫「家用」、只有甲取名
 * @param {string} who 那一筆的銀行和帳號（bankRef 前段） @param {any} more 乙填了什麼 */
async function whose(who, more) {
  /** @param {string} name 乙本來的名稱 @param {string[]} order */
  const run = async (name, order) => {
    const db = await getDb(), seen = [];
    db.accounts = JSON.parse(JSON.stringify([typed({ name: '', balance: 907000, askBank: '台新' }), mine({ id: 'other', name, balance: 7, bank: '台新', ...more })])); db.transactions = [past(), past(who, { id: 'theirs' })];
    await saveDb(db);
    for (const id of order) { await put(id, { name: id === 'mine' ? '薪轉' : '家用' }); seen.push(owners(await reopen())); }
    assert.equal(seen.at(-1)?.[0], '薪轉', `前提：自己的那一筆跟著改｜乙本來叫 ${JSON.stringify(name)}，照 ${order} 取名`);
    return seen.map(([, theirs]) => theirs);
  };
  return [...await run('', ['mine', 'other']), (await run('', ['other', 'mine']))[1], ...await run('家用', ['mine'])];
}
const ITS = 'bank|900200****7702', ITS_FULL = '900200557702', LAST4 = 'bank|****7702';

test('改名｜名稱空白的帳戶取了名：交易上的帳號證明得了是別的帳戶的，不跟著改；那個帳戶一有名稱，就掛給它', async () => {
  for (const [why, who, more] of /** @type {[string, string, any][]} */ ([
    ['登記全號，對帳單印遮罩', ITS, { accountNo: ITS_FULL }], ['登記的跟印的一樣', ITS, { accountNo: '900200****7702' }], ['兩邊都是全號', `bank2|台新|${ITS_FULL}`, { accountNo: ITS_FULL }], ['沒有登記是哪一家銀行', ITS, { accountNo: ITS_FULL, bank: undefined }], ['兩邊都是全號，沒有登記是哪一家銀行', `bank2|台新|${ITS_FULL}`, { accountNo: ITS_FULL, bank: undefined }],
    ['舊資料沒寫種類，當成現金', ITS, { accountNo: ITS_FULL, type: undefined }], ['舊資料沒寫幣別，當成台幣', ITS, { accountNo: ITS_FULL, currency: undefined }],
  ])) assert.deepEqual(await whose(who, more), ['', '家用', '家用', '家用'], why);
});

test('改名｜名稱空白的帳戶取了名：交易的最後四碼跟別的帳戶一樣，也不改；先取哪一個的名字、別的帳戶本來就有名稱，都一樣', async () => {
  for (const [why, who, more] of /** @type {[string, string, any][]} */ ([
    ['登記全號，對帳單只印末四碼', LAST4, { accountNo: ITS_FULL }], ['兩邊都只有末四碼', LAST4, { accountNo: '7702' }], ['舊格式記了末五碼', 'bank|57702', { accountNo: ITS_FULL }], ['舊格式記了末五碼，只登記末四碼', 'bank|57702', { accountNo: '7702' }],
    ['舊格式記了末五碼，也只登記那五碼', 'bank|57702', { accountNo: '57702' }], ['舊格式記了末六碼，也只登記那六碼', 'bank|557702', { accountNo: '557702' }], ['舊格式記了一長串，登記的一樣長', `bank|${ITS_FULL}`, { accountNo: ITS_FULL }],
    ['只登記末四碼，對帳單印遮罩', ITS, { accountNo: '7702' }], ['只登記末四碼、前面打了星號', ITS, { accountNo: '****7702' }], ['只登記末五碼，對帳單印遮罩', ITS, { accountNo: '57702' }], ['登記的寫了字', ITS, { accountNo: '台新 7702' }],
    ['只登記末四碼，對帳單印全號', `bank2|台新|${ITS_FULL}`, { accountNo: '7702' }], ['登記的遮罩，看得到的前幾碼不一樣', ITS, { accountNo: '900300****7702' }], ['登記的全號，前幾碼不一樣', ITS, { accountNo: '900300557702' }],
    ['銀行代碼加末四碼，對帳單印遮罩', ITS, { accountNo: '812-****7702' }], ['銀行代碼加末四碼，對帳單印全號', `bank2|台新|${ITS_FULL}`, { accountNo: '812-7702' }], ['寫了兩個帳號，後面那個只有末四碼', ITS, { accountNo: '900300557703／7702' }], ['寫了兩個帳號，後面那個比較長', ITS, { accountNo: '900200****7702／90020055880412' }],
    ['寫了兩個帳號，中間空一格', ITS, { accountNo: '900200557702 900200880412' }], ['一樣，打成全形數字', ITS, { accountNo: '９００２００５５７７０２　９００２００８８０４１２' }], ['寫了兩個帳號，中間是橫線，對帳單只印末四碼', LAST4, { accountNo: '900200557702-900200880412' }], ['一個帳號，中間空一格，後面那一段不到四碼', LAST4, { accountNo: '900200557 702' }],
    ['寫了兩個帳號，中間空一格，前面那個有橫線', ITS, { accountNo: '900200557-702 900300668804' }], ['寫了兩個帳號，中間是橫線，前面那個有空格', ITS, { accountNo: '900200557 702-900300668804' }], ['寫了三個帳號，中間那個有橫線', ITS, { accountNo: '900300668804 900200557-702 900300889906' }],
    ['帳號後面連著寫了英文字', ITS, { accountNo: '900200557702TWD' }], ['兩段連起來剛好 34 碼', LAST4, { accountNo: `${'9'.repeat(30)}7 702` }],
    ['最後四碼裡有英文字', 'bank2|台新|900200****55A02', { accountNo: '900300775A02' }], ['對帳單只印末三碼', 'bank|****702', { accountNo: ITS_FULL }], ['對帳單只印末三碼，也只登記那三碼', 'bank|****702', { accountNo: '702' }], ['對帳單印分好幾段的遮罩，最後只看得到兩碼', 'bank2|台新|9002****55**02', { accountNo: '900300557702' }],
  ])) assert.deepEqual(await whose(who, more), ['', '', '', ''], why);
});

test('改名｜名稱空白的帳戶取了名：兩邊都看得到前面幾碼、又對得起來的，可能是別的帳戶的，證明不了也不改', async () => {
  for (const [why, who, accountNo] of [
    ['登記遮罩，對帳單印全號', `bank2|台新|${ITS_FULL}`, '900200****7702'], ['兩邊都是遮罩，露出來的不一樣多', ITS, '9002****02'], ['分好幾段的遮罩', 'bank2|台新|90020055117702', '900****55**02'],
    ['只看得到前幾碼', ITS, '900200****'], ['中間有橫線', ITS, '9002-00****'], ['帶字母', 'bank|AB9002****7702', 'AB9002****'], ['前面多填了銀行代碼', ITS, '812-900200****'], ['銀行代碼連著寫，遮罩是圓點', ITS, '812900200••••02'],
    ['前面寫了字', ITS, '台新 900200****02'], ['前面寫了英文字', ITS, 'TSIB900200****'], ['英文字加銀行代碼', ITS, 'TSIB812-900200****'], ['後面寫了字，遮罩是圓點', ITS, '900200••••（家用）'], ['寫了兩個帳號', ITS, '900200****8804／900200****'], ['寫了兩個帳號，中間空一格', ITS, '900200••••02 900200••••8804'], ['銀行代碼加帶字母的', 'bank|AB9002****7702', '812-AB****02'],
    ['寫了兩個帳號，中間空一格，後面那個有橫線', `bank2|台新|${ITS_FULL}`, '900300668804 900-200****'], ['寫了兩個帳號，中間是橫線，前面那個有空格', ITS, '900 200****-900300668804'], ['寫了兩個帳號，中間空一格，前面那個有空格、後面那個有橫線', ITS, '9002 00** 9003-0066-8804'],
    ['中間是長橫線', ITS, '900–200****'], ['中間是句點', ITS, '900.200.****'], ['只看得到中間幾碼，對帳單印全號', `bank2|台新|${ITS_FULL}`, '****5577****'], ['只看得到前面，對帳單只看得到中間和最後兩碼', 'bank2|台新|****55**02', '900200****'],
    ['單獨一顆星號', ITS, '900200*02'], ['單獨一顆星號，前面只看得到三碼', 'bank|700200****7702', '700*'], ['遮罩中間夾著斜線', ITS, '900200x/x/x02'], ['遮罩中間夾著斜線，前面只看得到三碼', 'bank|700200****7702', '700x/x/x'], ['一個字一個字隔開的遮罩', ITS, '900 200 X X X X 0 2'], ['兩個帳號，前一個遮住後面、後一個遮住前面，中間只空一格', `bank2|台新|${ITS_FULL}`, '900200**** ****8804'],
    ['只寫了前面六碼', ITS, '900200'], ['只寫了前面四碼', ITS, '9002'], ['只寫了前面六碼，對帳單印全號', `bank2|台新|${ITS_FULL}`, '9002-00'], ['只寫了前面九碼', ITS, '900-200-557'], ['只寫了前面，前面有銀行代碼', ITS, '812-900200'], ['銀行代碼連著寫', ITS, '812900200'], ['只寫了前面，後面寫了字', ITS, '900200…（家用）'], ['寫了兩個帳號，後面那個只寫了前面', ITS, '900300668804／900200'],
    ['帳號有英文字，開頭是兩個 X', 'bank|XX900200A****7702', 'XX900200A****02'], ['一樣，只寫了前面', 'bank|XX900200A****7702', 'XX900200'], ['一樣，前面只看得到英文字', 'bank|XXA9002****7702', 'XXA****02'], ['x 當遮罩、帳號又有英文字', 'bank|AB9002****7702', 'AB9002xxxx02'], ['前面只看得到英文字，後面用 x 遮住', 'bank|AB9002****7702', 'ABxxxx02'], ['前面只看得到英文字，後面一顆星號', 'bank|AB9002****7702', 'AB*02'],
    ['兩顆分開的星號，前一顆是隔開、後一顆是遮住', `bank2|台新|${ITS_FULL}`, '9002*00*02'], ['兩顆分開的星號，前一顆隔開兩個帳號、後一顆是遮住', ITS, '900300668804*9002*02'], ['一顆星號隔開兩個帳號，前一個遮住中間', ITS, '9002**02*900300668804'], ['兩個帳號都用 x 遮住，中間空一格', ITS, '900200XXXX XXXX8804'], ['兩個 x 只是隔開，後面才是遮住的', `bank2|台新|${ITS_FULL}`, '900200xx5577****'],
    ['帳號有英文字，對帳單前面遮住、中間看得到', 'bank2|台新|****55**7702', 'AB****02'], ['英文字黏在帳號前後', 'bank|AB900200****7702', 'TCB006AB****02TWD'], ['一樣，打成小寫、隔著空格', 'bank|AB900200****7702', 'tcb 006 ab****02 twd'], ['對帳單印的是小寫', 'bank|ab900200****7702', 'AB****02'], ['前面黏著編號', 'bank|AB900200****7702', 'No1AB****02'], ['後面黏著英文字和數字', 'bank|AB900200****7702', 'AB****02TWD2'], ['帳號的英文字和遮住的中間，夾著幣別', 'bank|AB900200****7702', 'AB（TWD）****02'],
    ['英文字黏在前面，遮住的那一碼剛好是英文字', 'bank2|台新|900200A02', 'TWD900200**02'], ['一樣，看得到的地方也有英文字', 'bank2|台新|9A0200B77', 'TWD9A0200**77'], ['帳號的英文字後面黏著幣別', 'bank|AB900200****7702', 'ABTWD****02'], ['前面遮住，英文字黏在看得到的那幾碼前面，對帳單印全號', `bank2|台新|${ITS_FULL}`, '****TWD5577****'], ['備註最後一個字是 x，用圓點隔開，帳號用 x 遮住', ITS, 'max·900200xxxx02'], ['前面打了兩顆星號當記號，中間空一格', ITS, '* *900200****02'],
    ['用程式不當成遮罩的符號遮住', ITS, '900200##02'], ['帳號後面多寫了幾碼，對帳單印全號', `bank2|台新|${ITS_FULL}`, `${ITS_FULL}001`], ['一樣，再後面還寫了兩個帳號', `bank2|台新|${ITS_FULL}`, `${ITS_FULL}001 900300668804 900400779906`], ['一樣，再後面那個帳號有遮住', `bank2|台新|${ITS_FULL}`, `${ITS_FULL}001／900300668804****`], ['一樣，三十四碼的帳號、一碼一碼隔開，再後面那個帳號有遮住', `bank2|台新|${'9'.repeat(30)}7702`, `${'9 '.repeat(30)}7 7 0 2001／900300668804****`], ['對帳單印的有英文字，登記的沒寫', 'bank|AB9002****7702', '9002****'], ['連起來剛好 34 碼', `bank2|台新|${'9'.repeat(32)}7702`, `${'9'.repeat(32)}7 ****`],
  ]) assert.deepEqual(await whose(who, { accountNo }), ['', '', '', ''], why);
});

test('改名｜名稱空白的帳戶取了名：看不出可能是別的帳戶的，照樣跟著改；只憑兩三碼、只剩星號、別家銀行、收不到台幣交易的都不算', async () => {
  for (const [why, who, more] of /** @type {[string, string, any][]} */ ([
    ['沒填', ITS, {}], ['寫的是字', ITS, { accountNo: '家裡的' }], ['最後一碼不一樣', ITS, { accountNo: '900200557703' }], ['只填了末三碼', LAST4, { accountNo: '702' }], ['只填了末三碼，對帳單印遮罩', ITS, { accountNo: '****702' }], ['只填了末三碼，對帳單印全號', `bank2|台新|${ITS_FULL}`, { accountNo: '****702' }], ['連起來有 35 碼', `bank2|台新|${'9'.repeat(32)}7702`, { accountNo: `${'9'.repeat(32)}77 ****` }], ['銀行代碼加末三碼', LAST4, { accountNo: '812-702' }],
    ['寫了第幾本，剛好是最後一碼', LAST4, { accountNo: '第2本' }], ['對帳單只印末三碼，只填了兩碼', 'bank|****702', { accountNo: '02' }],
    ['只有星號', ITS, { accountNo: '****' }], ['銀行代碼後面只有星號', ITS, { accountNo: '777****' }], ['圓點當星號、前面寫了字', ITS, { accountNo: '國泰 777••••' }], ['只看得到前幾碼，對帳單只印末四碼：沒有一碼可以對', LAST4, { accountNo: '900200****' }],
    ['寫了兩個帳號，後面那個前幾碼不一樣', `bank2|台新|${ITS_FULL}`, { accountNo: '900300668804 901-200****' }], ['隔著一段才連得起來的不算', `bank2|台新|${ITS_FULL}`, { accountNo: '900 77 200****' }], ['跳過遮住的地方才連得起來的不算', `bank2|台新|${ITS_FULL}`, { accountNo: '900200****55770299' }],
    ['只寫了前面三碼', ITS, { accountNo: '900' }], ['只寫了前面，對不上', ITS, { accountNo: '900300' }], ['寫到十碼：是寫完整的，最後四碼不一樣', ITS, { accountNo: '9002005577' }], ['只寫了前面，對帳單只印末四碼：沒有一碼可以對', LAST4, { accountNo: '900200' }], ['只寫了前面，對帳單前面就遮住', `bank2|台新|****55**02`, { accountNo: '900200' }],
    ['中間夾著圓點，最後一碼不一樣', ITS, { accountNo: '900·200·557·703' }], ['前面一樣，遮住後面的最後兩碼不一樣', ITS, { accountNo: '900200**03' }], ['遮住的前後各兩碼，湊起來才像末四碼', LAST4, { accountNo: '900300577**02' }], ['兩個 x 中間夾著字：不是遮住', ITS, { accountNo: '900x和x' }],
    ['帳號有英文字，開頭是兩個 X，最後四碼不一樣', 'bank|XX900200A****7702', { accountNo: 'XX900200A****8804' }], ['兩顆分開的星號，最後一碼不一樣', `bank2|台新|${ITS_FULL}`, { accountNo: '9002*00*03' }], ['兩處都是遮住，至少各遮一碼就對不上', `bank2|台新|${ITS_FULL}`, { accountNo: '9002**00**02' }], ['用 x 遮住的前後各兩碼，湊起來才像末四碼', LAST4, { accountNo: '900300577xx02' }], ['用 x 遮住後面，最後兩碼不一樣', ITS, { accountNo: '900200xxxx03' }],
    ['帳號有英文字，最後兩碼不一樣，對帳單前面遮住', 'bank2|台新|****55**7702', { accountNo: 'AB****03' }], ['一樣，對帳單只印末四碼：沒有一碼可以對', LAST4, { accountNo: 'AB****02' }], ['英文字黏在帳號前後，最後兩碼不一樣', 'bank|AB900200****7702', { accountNo: 'TCB006AB****03TWD' }], ['帳號的英文字不一樣', 'bank|AB900200****7702', { accountNo: 'CD****02' }],
    ['只有星號和英文字，對帳單印全號', `bank2|台新|${ITS_FULL}`, { accountNo: '****TWD****' }], ['後面黏著一長串英文字，最後一碼不一樣', ITS, { accountNo: `900200557703${'A'.repeat(35)}` }],
    ['只看得到中間幾碼，對帳單印遮罩：沒有一碼可以對', ITS, { accountNo: '****5577****' }], ['寫了兩個帳號，都看得到前面幾碼，都對不上', ITS, { accountNo: '9003 00** **8804-900400****' }], ['遮住的後面那一碼，不能跟下一個帳號連起來當開頭', ITS, { accountNo: '900300****1／23900200' }],
    ['別家銀行的', ITS, { accountNo: ITS_FULL, bank: '合作金庫' }], ['美元的', ITS, { accountNo: ITS_FULL, currency: 'USD' }], ['不是現金', ITS, { accountNo: ITS_FULL, type: 'other' }], ['自動建的定存', ITS, { accountNo: ITS_FULL, cdKey: '台新|7702|TWD|2026/07/07~2027/07/07|500000|#1' }],
  ])) assert.deepEqual(await whose(who, more), ['薪轉', '薪轉', '薪轉', '薪轉'], why);
});

test('改名｜別的帳戶的帳號中間、兩個帳號之間夾著什麼都一樣：最後四碼一樣的不跟著改，不一樣的照樣跟著改', () => {
  const me = typed({ name: '薪轉' }), follows = (/** @type {string} */ accountNo, /** @type {string} */ who) => blankTxFollows([me, mine({ id: 'other', bank: '台新', accountNo })], me, '台新', true)(past(who));
  // 鍵盤打得出來的每一個、每一種遮罩字元，再加上中文標點、字、看不見的
  const between = [...Array.from({ length: 95 }, (_, i) => String.fromCharCode(32 + i)).filter(char => !/\d/.test(char)), ...MASK_CHARS, ...'－＿–—‐−・。、，；／｜（）～…　號家', '\t', '\n', '\u00a0', '\u200b', ' - ', '／ ', ' 和 '];
  assert.ok(between.length > 120, '前提：真的每一個都試');
  for (const who of [ITS, LAST4, `bank2|台新|${ITS_FULL}`]) for (const char of between) {
    const wrong = [ITS_FULL, '900200557703'].map(no => [...Array.from({ length: no.length - 1 }, (_, i) => no.slice(0, i + 1) + char + no.slice(i + 1)), `${no}${char}900300668804`, `900300668804${char}${no}`].filter(accountNo => follows(accountNo, who) === (no === ITS_FULL)));
    assert.deepEqual(wrong, [[], []], `${who}｜夾著 ${JSON.stringify(char)}`);
  }
});

test('改名｜名稱空白的帳戶取了名：別的帳戶的帳號讀不出來也不出錯；交易再多，每個帳戶的帳號只拆一次', () => {
  let read = 0;
  const me = typed({ name: '薪轉' }), odd = mine({ id: 'odd', bank: '台新', accountNo: JSON.parse('{"toString":null}') });
  const other = Object.defineProperty(mine({ id: 'other', bank: '台新' }), 'accountNo', { get: () => { read++; return ITS_FULL; } });
  const follows = blankTxFollows([me, odd, other], me, '台新', true);
  assert.deepEqual([[past(), past(ITS), past(LAST4)].map(follows), read], [[true, false, false], 1]);
});

test('改名｜別的帳戶的帳號那一格，連著寫超過 34 碼的比不出來：不出錯，看得到前面幾碼的交易都留空白，他自己改得掉；只看得到末四碼的照樣比得出來', () => {
  const me = typed({ name: '薪轉' }), LONG = `900200${'1'.repeat(10000)}****8804`;
  for (const [accountNo, who, want] of /** @type {[string, string, boolean][]} */ ([
    ['9'.repeat(34), ITS, true], ['9'.repeat(35), ITS, false], ['9'.repeat(35), LAST4, true], [LONG, 'bank|AB900200****7702', false], [LONG, ITS, false], [LONG, `bank2|台新|${ITS_FULL}`, false], [LONG, LAST4, true], [LONG, 'bank|****8804', false],
  ])) assert.equal(blankTxFollows([me, mine({ id: 'other', bank: '台新', accountNo })], me, '台新', true)(past(who)), want, `${accountNo.length} 個字｜${who}`);
});

test('改名｜別的帳戶的帳號那一格，用 x 寫的有四段以上就不比：看得到前面幾碼的交易都留空白；只印末幾碼的照樣比，別家銀行、美元、不是現金的照舊不算', () => {
  const me = typed({ name: '薪轉' }), THREE_X = '901xx300xx66xx8804', FOUR_X = '901xx300xx6xx6xx8804';
  for (const [accountNo, who, want, more = {}] of /** @type {[string, string, boolean, any?][]} */ ([
    [THREE_X, ITS, true], [FOUR_X, ITS, false], [FOUR_X, `bank2|台新|${ITS_FULL}`, false], [FOUR_X, LAST4, true], [FOUR_X, 'bank|****8804', false],
    [FOUR_X, ITS, true, { bank: '合作金庫' }], [FOUR_X, ITS, true, { currency: 'USD' }], [FOUR_X, ITS, true, { type: 'investment' }],
    ['901xx xx-xx xx300668804', ITS, true], ['901x3x0x0x668804', ITS, true],   // 中間只隔著空格、符號的是同一段；單獨一個 x 不算一段
  ])) assert.equal(blankTxFollows([me, mine({ id: 'other', bank: '台新', accountNo, ...more })], me, '台新', true)(past(who)), want, `${accountNo}｜${who}｜${JSON.stringify(more)}`);
});

test('改名｜同一個帳號的交易只比一次：兩家銀行印的帳號一樣，還是各看各的', () => {
  const me = typed({ name: '薪轉' }), follows = blankTxFollows([me, mine({ id: 'other', bank: '台新', accountNo: ITS_FULL })], me, '台新', true);
  assert.deepEqual(['台新', '合作金庫', '台新', '合作金庫'].map(bank => follows(past(`bank2|${bank}|${ITS_FULL}`))), [false, true, false, true]);
});

test('改名｜別的帳戶的帳號那一格寫得很長（一千多個字隔成兩百段、八千個字裡有四千顆分開的星號、連著四千個英文字、兩萬個分開的數字，再加上三段 x），交易又有七百筆：CPU 工作量還是毫秒級', () => {
  const me = typed({ name: '薪轉' });
  for (const [why, who, accountNo] of [
    ['兩百段', ITS, Array.from({ length: 200 }, (_, i) => `${(16807 + i).toString(7)}**`).join(' ')],   // 每一段都是七進位，沒有 9，第一碼就對不上
    ['四千顆', 'bank|9****8', `${'9*'.repeat(4000)}**7`],   // 前面都對得上，最後一碼一個是 8、一個是 7：每一段都要比到底才知道
    ['連著的英文字', `bank|${'A9'.repeat(12)}****8`, 'A'.repeat(4000)], ['一長串一長串的英文字', `bank|${'A'.repeat(20)}****8`, `${'A'.repeat(34)} `.repeat(115)],   // 帳號可以從任何一個英文字開始：每一個都要比
    ['兩萬個數字', `bank2|台新|${ITS_FULL}`, '9 '.repeat(20000)],   // 每一個都可能是開頭，都要往後連
    ['四千個英文字和三段 x', `bank|${'A'.repeat(20)}****8804`, `${'A'.repeat(4000)}xx1xx2xx3`], ['兩萬個數字和三段 x', ITS, `xx7xx7xx${'9 '.repeat(20000)}`],
  ]) {
    const long = mine({ id: 'long', bank: '台新', accountNo }), rows = Array(700).fill(past(who));
    let moved = 0;
    // 量到的多半一百毫秒上下，最多兩百。壞法：前面幾碼往後連不設上限，兩萬個數字的兩種要四千多毫秒；每一種讀法的組合、每一個開頭各走一遍，四千個英文字和三段 x 的要六百毫秒上下；每一筆都重比一次，除了兩百段那一種，都要兩千毫秒以上。這一段是純計算，沒有等檔案、等網路
    const ms = cpuMs(() => { moved = rows.filter(blankTxFollows([me, long], me, '台新', true)).length; });
    assert.equal(moved, rows.length, `前提：每一段都比過了，沒有一段對得上（${why}）`);
    assert.ok(ms < 500, `${why}：用了 ${Math.round(ms)} 毫秒的 CPU`);
  }
});

test('改名｜一碼一碼往後比，跟共用的 acctPatternsIntersect 判得一樣：四碼以內的樣子全部兩兩比一遍；看不出來的那一顆，拿掉、當成遮住，夾在中間的英文字，留著、拿掉，有一種對得上就要認得出來', () => {
  let last = [''];
  const all = Array.from({ length: 4 }, () => last = last.flatMap(s => ['0', '1', '*'].filter(char => char !== '*' || !s.endsWith('*')).map(char => s + char))).flat();
  const mine = all.filter(s => s[0] !== '*' && !/^\d{3}/.test(s));   // 前面就遮住的不比；開頭三碼會當成銀行代碼，拿掉再比一次
  assert.deepEqual(mine.flatMap(a => all.filter(b => mayShowForTest(a.replaceAll('*', '**'), b) !== acctPatternsIntersect(a, b)).map(b => `${a}｜${b}`)), []);
  /** @param {string} s @returns {string[]} */
  const each = (s) => s.includes('~') ? ['', '*'].flatMap(way => each(s.replace('~', way))) : [s];
  const doubt = mine.filter(s => s.includes('*')).map(s => s.replaceAll('*', '~'));
  assert.ok(doubt.some(s => s.split('~').length === 3), '前提：有兩顆分開的');
  assert.deepEqual(doubt.flatMap(a => all.filter(b => each(a).some(way => acctPatternsIntersect(way, b)) && !mayShowForTest(a.replaceAll('~', '*'), b)).map(b => `${a}｜${b}`)), []);
  const words = all.filter(s => s.includes('1')).map(s => s.replaceAll('1', 'A')), noted = words.filter(s => s[0] !== '*' && /.A/.test(s));
  /** @param {string} s @returns {string[]} 開頭那一個一定留著：拿掉的話，是從後面開始的另一個帳號 */
  const either = (s) => /.A/.test(s) ? ['', 'a'].flatMap(way => either(s.replace(/(?<=.)A/, way))) : [s.toUpperCase()];
  assert.ok(noted.some(s => either(s).length === 2), '前提：有英文字夾在中間的');
  assert.deepEqual(noted.flatMap(a => words.filter(b => either(a).some(way => acctPatternsIntersect(way, b)) && !mayShowForTest(a, b)).map(b => `${a}｜${b}`)), []);
});

test('改名｜用 x 遮住的帳號，一段 x 有三種讀法，每一段自己算：整段都是遮住的、整段都是英文字、第一個是英文字而後面才是遮住的。原本是哪一種都認得出來，最後一碼不一樣的認不出來', () => {
  const was = ['57', 'XXX', 'X57'];   // 每一段都寫 xxx；遮住的是 5、7，別的地方沒有這兩個數字
  for (const a of was) for (const b of was) for (const c of was) {
    const its = `A${a}1${b}2${c}`;
    assert.deepEqual([`${its}3`, `${its}4`].map(printed => mayShowForTest('Axxx1xxx2xxx3', printed)), [true, false], its);
  }
  for (const mark of MASK_CHARS.replace('*', '')) for (const [typed, printed] of [[`xx${mark}xxxx`, 'XXA900200*77'], [`x${mark}x`, 'XA900200*77']]) {   // 混著別的遮罩字元寫（單獨一顆星號自己就可能是遮住的，上一題比過）
    assert.deepEqual(['02', '03'].map(end => mayShowForTest(typed + end, `${printed}02`)), [true, false], typed);
  }
  assert.deepEqual(['xx02', 'x·02'].map(typed => mayShowForTest(typed, 'XA900200*7702')), [false, false], '英文字後面只剩一個遮罩字元的，不算遮住');
});

test('改名｜別的帳戶的帳號那一格，看不出來的記號可能遮住幾碼、也可能只是隔開，兩種都要比；帳號可以停在 x、星號前面，從它們後面開始；開頭三個數字，中間只隔著空格、符號的，才當成銀行代碼', () => {
  const two = (/** @type {string} */ end) => `${'1'.repeat(30)} 900200****${end}`;   // 前面那個帳號很長：後面那個從頭算起，不能接著前面的算到上限
  for (const [printed, may, not] of /** @type {[string, string[], string[]][]} */ ([
    ['900200*7702', ['900200*x0009', '900200x****x0009', '900200****02x****03', '****x900200****02', 'x****x900200****02', 'x·x*900200****02', '812900200****02', '81 2900200****02', '8-1.2900200****02'],
      ['900201*x0009', '900201x****x0009', '900200****03x****03', '****x900200****03', 'x****x900200****03', 'x·x*900200****03', '12900200****02', '8A2900200****02', '81xx 2900200****02', '81*2900200****02']],
    ['A900200*7702', ['Axx02', 'A*02*0009'], ['Axx03', 'A*03*0009']], [ITS_FULL, ['*A557xx702', '*A557x·702'], ['*A557xx703', '*A557x·703']], ['*0200*7702', [two('02')], [two('03')]],
  ])) assert.deepEqual([may.filter(typed => !mayShowForTest(typed, printed)), not.filter(typed => mayShowForTest(typed, printed))], [[], []], `${printed}：該認出來卻沒有的、不該認出來的`);
});

test('打開 App、別的帳戶存檔｜帳戶名空白的銀行交易：只憑末幾碼不改掛，帳號證明得了的才改；寫著舊名字的，只憑末四碼也照舊改', () => {
  for (const [why, who, accountNo, proven] of /** @type {[string, string, string, boolean][]} */ ([
    ['對帳單只印末四碼', LAST4, ITS_FULL, false], ['兩邊都只有末四碼', LAST4, '7702', false], ['舊格式記了末五碼，也只登記那五碼', 'bank|57702', '57702', false], ['登記全號，對帳單印遮罩', ITS, ITS_FULL, true], ['兩邊都是全號', `bank2|台新|${ITS_FULL}`, ITS_FULL, true], ['登記的跟印的一樣', ITS, '900200****7702', true],
  ])) for (const [account, moves] of /** @type {[string, boolean][]} */ ([['', proven], ['　', proven], ['台新 7702', true]])) for (const saved of [false, true]) {
    const acc = mine({ id: 'other', name: '家用', bank: '台新', accountNo }), db = { accounts: [acc], transactions: [past(who, { account })] };
    reconcileBankTxAccountNames(db, saved ? { acc, from: '家用' } : undefined);
    assert.deepEqual(owners(db), [moves ? '家用' : account], `${why}｜${JSON.stringify(account)}｜${saved ? '「家用」存檔' : '打開 App'}`);
  }
});

test('改名｜名稱空白、只憑末四碼認得的帳戶取了名：同一家銀行另外有說過「算在裡面」的帳戶，分不出是誰的，舊交易不掛過來；沒有那種帳戶、或帳號證明得了的，照舊掛過來', async () => {
  const lump = (/** @type {any} */ more = {}) => typed({ name: '', balance: 907000, askBank: '台新', ...more });
  for (const [why, others, who, want] of /** @type {[string, any[], string, string][]} */ ([
    ['沒有別的帳戶', [], LAST4, '家用'], ['說過的是別家銀行', [lump({ askBank: '合作金庫' })], LAST4, '家用'], ['說過，可是是美元帳戶', [lump({ currency: 'USD' })], LAST4, '家用'], ['沒說過', [lump({ askBank: undefined })], LAST4, '家用'],
    ['說過同一家', [lump()], LAST4, ''], ['同一家的另一種寫法', [lump({ askBank: '台新國際商業銀行' })], LAST4, ''], ['說過的那一個已經有名稱', [lump({ name: '薪轉' })], LAST4, ''], ['帳號證明得了', [lump()], ITS, '家用'],
  ])) {
    const db = await getDb();
    db.accounts = JSON.parse(JSON.stringify([mine({ id: 'other', name: '', balance: 7, bank: '台新', accountNo: ITS_FULL }), ...others])); db.transactions = [past(who)];
    await saveDb(db);
    await put('other', { name: '家用' });
    assert.deepEqual(owners(await reopen()), [want], why);
  }
  // 說過的就是它自己，也填了末四碼；別的帳戶把兩個帳號寫在一起，拆開來有一個的末四碼一樣：照舊名改的時候不改，拿帳號對齊也不能又掛過來
  for (const [accountNo, want] of [['900200557702／900200880412', ''], ['900200880412', '家用']]) {
    const db = await getDb();
    db.accounts = [typed({ name: '', balance: 907000, askBank: '台新', bank: '台新', accountNo: '7702' }), mine({ id: 'other', name: '備用', balance: 7, bank: '台新', accountNo })]; db.transactions = [past(LAST4)];
    await saveDb(db);
    await put('mine', { name: '家用' });
    assert.deepEqual(owners(await reopen()), [want], `別的帳戶寫 ${accountNo}`);
  }
});

test('改名｜名稱空白的帳戶，取名的同一次改成別種幣別、不是現金：帳號證明得了的舊交易是它的，先取哪一個的名字都一樣；手動記的、信用卡費的、寫著另一種空白的都不動', async () => {
  const full = { bank: '台新', accountNo: ITS_FULL }, date = { cdKey: '台新|7702|TWD|2026/07/07~2027/07/07|500000|#1' };
  for (const [why, more, patch, who, first, last] of /** @type {[string, any, any, string, string, string][]} */ ([
    ['改成美元', full, { currency: 'USD' }, ITS, '家用', '家用'], ['改成投資', full, { type: 'investment' }, ITS, '家用', '家用'], ['沒登記是哪一家銀行', { accountNo: ITS_FULL }, { currency: 'USD' }, ITS, '家用', '家用'], ['登記的跟印的一樣', { ...full, accountNo: '900200****7702' }, { currency: 'USD' }, ITS, '家用', '家用'],
    ['兩邊都是全號', full, { type: 'investment' }, `bank2|台新|${ITS_FULL}`, '家用', '家用'], ['只印末四碼，證明不了', full, { currency: 'USD' }, LAST4, '', '薪轉'], ['舊格式記了末五碼，也只登記那五碼，證明不了', { ...full, accountNo: '57702' }, { type: 'investment' }, 'bank|57702', '', '薪轉'], ['帳號也換掉', full, { currency: 'USD', accountNo: '900300557703' }, ITS, '', '薪轉'], ['帳號也清掉', full, { currency: 'USD', accountNo: '' }, ITS, '', '薪轉'],
    ['本來就是美元', { ...full, currency: 'USD' }, { type: 'investment' }, ITS, '薪轉', '薪轉'], ['本來就是投資', { ...full, type: 'investment' }, { currency: 'USD' }, ITS, '薪轉', '薪轉'], ['本來就是定存', { ...full, ...date }, { currency: 'USD' }, ITS, '薪轉', '薪轉'],
  ])) for (const [blank, near] of [['', '　'], ['　', '']]) for (const order of [['mine', 'other'], ['other', 'mine']]) {
    const db = await getDb(), same = { account: blank }, still = [past(ITS, { ...same, id: 'hand', source: undefined }), past(ITS, { ...same, id: 'card', ledger: 'card' }), past(ITS, { id: 'near', account: near })];
    db.accounts = JSON.parse(JSON.stringify([typed({ name: blank, balance: 907000, askBank: '台新' }), mine({ id: 'other', name: blank, balance: 7, ...more })])); db.transactions = [past(undefined, same), past(who, { ...same, id: 'theirs' }), ...still];
    await saveDb(db);
    for (const id of order) await put(id, id === 'mine' ? { name: '薪轉' } : { name: '家用', ...patch });
    assert.deepEqual(owners(await reopen()), ['薪轉', (order[0] === 'mine' ? first : last) || blank, blank, blank, near], `${why}｜空白是 ${JSON.stringify(blank)}｜先取 ${order[0]}`);
  }
  for (const [bank, want] of [['台新', '家用'], ['合作金庫', '']]) {   // 表單改不到機構，所以直接呼叫
    const prev = mine({ id: 'other', name: '', bank: '台新', accountNo: ITS_FULL }), acc = { ...prev, name: '家用', bank, currency: 'USD' }, db = { accounts: [acc], transactions: [past(ITS)] };
    reconcileBankTxAccountNames(db, { acc, from: '', prev });
    assert.deepEqual(owners(db), [want], `改成美元，機構是 ${bank}`);
  }
  for (const name of [undefined, null, JSON.parse('{"toString":null}')]) {   // 原本沒有名稱這一格、讀不出來的：空白的交易寫的不是它的舊名
    const db = await getDb();
    db.accounts = JSON.parse(JSON.stringify([mine({ ...full, name })])); db.transactions = [past(ITS)];
    await saveDb(db);
    assert.deepEqual(owners((await put('mine', { name: '家用', currency: 'USD' })).db), [''], `原本的名稱是 ${JSON.stringify([name])}`);
  }
});

/** 別家銀行轉 47,000 給這個帳號（備註打星號的才認得出是帳號）：預覽說的、真的匯進去存下來的收支別，和那個月的支出、結餘。匯完把帳本放回去 @param {string} note */
async function paying(note) {
  const paid = PAID(), keep = structuredClone(await getDb()); paid.transactions[1].note = note;
  const shown = previewBankTxForDb(await getDb(), /** @type {any} */ (paid)).rows[1].type, db = await pay(paid);
  const { expense, net } = computeCashflow(db, '2026-11'), seen = [shown, db.transactions.find((/** @type {any} */ t) => t.amount === 47000)?.type, expense, net];
  await saveDb(Object.assign(await getDb(), keep));
  return seen;
}
/** 內＝自己轉自己、支＝支出（薪水 15,000 照算） */
const FLOW = { 內: ['transfer', 'transfer', 0, 15000], 支: ['expense', 'expense', 47000, -32000] };

test('改名｜兩個帳戶的名稱都是空白，一個一個取名：先取哪一個，舊交易掛的帳戶、別家銀行轉進來算什麼都一樣；重開 App、再匯一期、把一個移出帳本之後也一樣', async () => {
  const CATHAY = 'bank2|國泰世華銀行|700700****8804', ME = `812-${MASK}`, IT = '812-900200****7702';
  // 三組各兩個字：兩個都在、乙移出帳本、甲移出帳本的時候，轉給甲的、轉給乙的各算什麼。最後一格是再匯一期之後，沒寫就是跟之前一樣
  for (const [why, more, patch, refs, want, to, flows, later = flows] of /** @type {[string, any, any, string[], string[], string, string[], string[]?][]} */ ([
    ['在別家銀行也說過「算在裡面」', { askBank: '國泰世華銀行' }, {}, [`bank|${MASK}`, 'bank2|台新國際商業銀行|900100773301', CATHAY], ['薪轉', '薪轉', '家用'], '013-700700****8804', ['內內', '內支', '支內']],
    ['只填了末三碼，甲的交易只印末四碼', { accountNo: '301' }, {}, ['bank|****3301'], ['薪轉'], IT, ['內支', '內支', '支支']],
    ['銀行代碼加末四碼，它的交易印全號', { accountNo: '812-7702' }, {}, [`bank|${MASK}`, `bank2|台新|${ITS_FULL}`], ['薪轉', ''], IT, ['內內', '內支', '支內']],
    ['寫了兩個帳號，它的交易只印後面那個的末四碼', { accountNo: '900300557703／7702' }, {}, [`bank|${MASK}`, LAST4], ['薪轉', ''], IT, ['內內', '內支', '支內']],
    ['寫了兩個帳號，後面那個有橫線、只看得到前面幾碼，它的交易印全號', { bank: '台新', accountNo: '900300668804 900-200****' }, {}, [`bank|${MASK}`, `bank2|台新|${ITS_FULL}`], ['薪轉', ''], IT, ['內支', '內支', '支支']],
    ['銀行代碼後面只有星號', { accountNo: '777****' }, {}, [`bank|${MASK}`], ['薪轉'], IT, ['內支', '內支', '支支']],
    ['登記遮罩，它的交易印全號', { bank: '台新', accountNo: '900200****7702' }, {}, [`bank|${MASK}`, `bank2|台新|${ITS_FULL}`], ['薪轉', ''], IT, ['內內', '內支', '支內']],
    ['登記全號，它的交易只印末四碼', { bank: '台新', accountNo: ITS_FULL }, {}, [`bank|${MASK}`, LAST4], ['薪轉', ''], IT, ['內內', '內支', '支內']],
    ['登記全號，它的交易印遮罩', { bank: '台新', accountNo: ITS_FULL }, {}, [`bank|${MASK}`, ITS], ['薪轉', '家用'], IT, ['內內', '內支', '支內']],
    ['登記全號，取名的同一次改成投資', { bank: '台新', accountNo: ITS_FULL }, { type: 'investment' }, [`bank|${MASK}`, ITS], ['薪轉', '家用'], IT, ['內支', '內支', '支支']],
    ['末四碼跟甲一樣，甲的交易只印末四碼：分不出是誰的，留空白', { bank: '台新', accountNo: '900200773301' }, {}, ['bank|****3301'], [''], '812-900200****3301', ['內內', '支支', '內內'], ['內內', '內內', '內內']],
  ])) for (const order of [['mine', 'other'], ['other', 'mine']]) {
    const db = await getDb(), when = `${why}｜先取 ${order[0]}`;
    db.accounts = [typed({ name: '', balance: 907000, askBank: '台新' }), mine({ id: 'other', name: '', balance: 7, ...more })]; db.transactions = refs.map((ref, i) => past(ref, { id: `old${i}` }));
    await saveDb(db);
    for (const id of order) await put(id, id === 'mine' ? { name: '薪轉' } : { name: '家用', ...patch });
    /** @param {string} at @param {string[]} expected */
    const look = async (at, expected) => {
      const all = structuredClone(await getDb());
      for (const [i, gone] of [null, 'other', 'mine'].entries()) {
        await saveDb(Object.assign(await getDb(), structuredClone(all)));
        if (gone) { assert.equal((await fetch(`${base}/accounts/${gone}`, { method: 'DELETE' })).status, 200); await reopen(); }
        assert.deepEqual([await paying(ME), await paying(to)], [...expected[i]].map(k => FLOW[/** @type {'內'|'支'} */ (k)]), `${when}｜${at}，${gone ? `移出 ${gone}` : '兩個都在'}：轉給甲的、轉給乙的`);
      }
      return saveDb(Object.assign(await getDb(), all));
    };
    const now = await reopen();
    assert.deepEqual(owners(now), want, when);
    await look('取完名稱', flows);
    const again = await send(now.accounts, [demand(), time(500000)], allMine, { transactions: TX.map(t => ({ ...t, date: t.date.replace('-11-', '-10-') })) }, now.transactions);   // 十月的，不影響十一月的結餘
    assert.deepEqual([again.status, owners(await reopen())], [200, [...want, '薪轉', '薪轉']], `${when}：再匯一期，新交易掛甲，舊的不動`);
    await look('再匯一期', later);
  }
});

/** 兩個名稱空白的帳戶：甲說過「算在裡面」、沒有帳號，乙照 `other` 登記。照 `order` 取名，回那一筆舊交易掛在誰名下：每取一次名，存檔當下、重開 App 各看一次
 * @param {string} who @param {any} other @param {any} patch 乙取名的同一次還改了什麼 @param {string[]} order @param {any} [lump] */
async function naming(who, other, patch, order, lump = {}) {
  const db = await getDb(), seen = [];
  db.accounts = JSON.parse(JSON.stringify([typed({ name: '', balance: 907000, askBank: '台新', ...lump }), mine({ id: 'other', name: '', balance: 7, bank: '台新', ...other })]));
  db.transactions = [past(who), past(who, { id: 'hand', source: undefined }), past(who, { id: 'card', ledger: 'card' }), past(who, { id: 'near', account: '　' })];
  await saveDb(db);
  for (const id of order) for (const now of [(await put(id, id === 'mine' ? { name: '薪轉' } : { name: '家用', ...patch })).db, await reopen()]) {
    const [its, ...others] = owners(now); seen.push(its);
    assert.deepEqual(others, ['', '', '　'], '手動記的、信用卡費的、寫著另一種空白的都不動');
  }
  return seen;
}

test('改名｜別的帳戶那一格寫了兩個帳號、中間夾著符號、用 x 遮住、夾著一長串備註、或只寫了前面幾碼：舊交易可能是它的就留空白。兩個都取好名、它再改成投資之後，轉給它的 47,000 是支出；先取哪一個的名字都一樣', async () => {
  const X = 'XX900200A****7702', AB = 'AB900200****7702', HID = '****55**7702', XXA = 'XXA900200****7702', NOTE = '（Credit Union Home Office Richmond Hill）';
  for (const [accountNo, owner, flow, printed = ITS_FULL] of /** @type {[string, string, any, string?][]} */ ([
    ['900300668804 900-200****', '', FLOW.支], ['900 200****-900300668804', '', FLOW.支], ['900200557-702 900300668804', '', FLOW.支], ['900·200·557·702', '', FLOW.支], ['900300668804·900·200****', '', FLOW.支], ['900200', '', FLOW.支],
    ['900300668804 901-200****', '薪轉', FLOW.內], ['900·200·557·703', '薪轉', FLOW.內],   // 對不上的：那一筆是薪轉的，轉到那個帳號是自己轉自己
    ['9002*00*02', '', FLOW.支], ['9002*00*03', '薪轉', FLOW.內], ['9002**00**02', '薪轉', FLOW.內], ['XX900200A****02', '', FLOW.支, X], ['XX900200A****8804', '薪轉', FLOW.內, X],
    ['AB****02', '', FLOW.支, HID], ['AB****03', '薪轉', FLOW.內, HID], ['AB****02TWD', '', FLOW.支, AB], ['TCB006AB****02', '', FLOW.支, AB], ['AB****03TWD', '薪轉', FLOW.內, AB],
    // x 是遮罩字元，也可能是帳號開頭的英文字：每一段 x 自己算、遮住的那一段多長都一樣、混著別的遮罩字元寫也一樣；備註寫得再長也一樣
    ['XXAxxxx00xxxx02', '', FLOW.支, XXA], ['XXAxxxx00xxxx03', '薪轉', FLOW.內, XXA], [`AB${'x'.repeat(32)}02`, '', FLOW.支, AB], [`AB${'x'.repeat(32)}03`, '薪轉', FLOW.內, AB], ['XX·xxxx02', '', FLOW.支, XXA], ['XX·xxxx03', '薪轉', FLOW.內, XXA],
    ['xxx02', '', FLOW.支, 'X900200****7702'], ['xxx03', '薪轉', FLOW.內, 'X900200****7702'], ['家用·Xxxx02', '', FLOW.支, 'X900200****7702'], ['家用·Xxxx03', '薪轉', FLOW.內, 'X900200****7702'], [`AB${NOTE}****02`, '', FLOW.支, AB], [`AB${NOTE}****03`, '薪轉', FLOW.內, AB],
  ])) for (const order of [['mine', 'other'], ['other', 'mine']]) {
    assert.equal((await naming(`bank2|合作金庫|${printed}`, { bank: '合作金庫', accountNo }, {}, order, { askBank: '合作金庫' })).at(-1), owner, `${accountNo}｜照 ${order} 取名`);
    await put('other', { type: 'investment' });
    assert.deepEqual([owners(await reopen())[0], await paying('006-900200****7702')], [owner, flow], `${accountNo}｜照 ${order} 取名，再改成投資`);
  }
});

test('改名｜舊格式只記末幾碼、沒有星號：登記的剛好是同樣那幾碼，也不是證明。乙取名的同一次改成投資，舊交易留空白，轉過去的 47,000 不變成支出；帳號證明得了的才跟著乙', async () => {
  // 三個字：兩個都在、甲移出帳本、乙移出帳本的時候，轉給乙那個帳號的算什麼
  for (const [why, who, accountNo, patch, owner, flows] of /** @type {[string, string, string, any, string, string][]} */ ([
    ['舊格式記了末五碼', 'bank|57702', '57702', { type: 'investment' }, '', '內支內'], ['打了星號的末五碼', 'bank|****57702', '57702', { type: 'investment' }, '', '內支內'], ['舊格式記了一長串', `bank|${ITS_FULL}`, ITS_FULL, { type: 'investment' }, '', '內支內'],
    ['兩邊都是全號', `bank2|台新|${ITS_FULL}`, ITS_FULL, { type: 'investment' }, '家用', '支支支'], ['登記全號，對帳單印遮罩', ITS, ITS_FULL, { type: 'investment' }, '家用', '支支支'],
    ['舊格式記了末五碼，改成美元', 'bank|57702', '57702', { currency: 'USD' }, '', '內內內'], ['兩邊都是全號，改成美元', `bank2|台新|${ITS_FULL}`, ITS_FULL, { currency: 'USD' }, '家用', '內內支'], ['登記全號，對帳單印遮罩，改成美元', ITS, ITS_FULL, { currency: 'USD' }, '家用', '內內支'],
  ])) {
    assert.deepEqual(await naming(who, { accountNo }, patch, ['other']), [owner, owner], why);
    const all = structuredClone(await getDb());
    for (const [i, gone] of [null, 'mine', 'other'].entries()) {
      await saveDb(Object.assign(await getDb(), structuredClone(all)));
      if (gone) { assert.equal((await fetch(`${base}/accounts/${gone}`, { method: 'DELETE' })).status, 200); await reopen(); }
      assert.deepEqual([await paying('812-900200****7702'), await paying('812-900300****8804')], [FLOW[/** @type {'內'|'支'} */ (flows[i])], FLOW.支], `${why}｜${gone ? `移出 ${gone}` : '兩個都在'}：轉給乙那個帳號的、轉給外人的`);
    }
  }
});

test('改名｜舊格式只記末幾碼、沒有星號：另一個空白帳戶說過「算在裡面」、是同一家銀行，那一筆留空白，跟打了星號的同一個算法；記幾碼、登記幾碼、怎麼寫銀行、先取哪一個的名字都一樣', async () => {
  const TAILS = [ITS_FULL.slice(-4), ITS_FULL.slice(-5), ITS_FULL.slice(-6), ITS_FULL], ORDERS = [['other'], ['mine', 'other'], ['other', 'mine']];
  const cases = [...TAILS.flatMap(tail => [...new Set([tail, '57702', ITS_FULL, '900200****7702'])].map(accountNo => /** @type {[string, any, any]} */ ([tail, { accountNo }, {}]))),
    ...['7702', '57702'].flatMap(tail => /** @type {[string, any, any][]} */ ([[tail, { accountNo: tail, bank: undefined }, {}], [tail, { accountNo: tail, bank: '台新國際商業銀行' }, {}], [tail, { accountNo: tail }, { askBank: '台新國際商業銀行' }], [tail, { accountNo: `812-${tail}` }, {}]]))];
  for (const [tail, other, lump] of cases) for (const patch of [{}, { type: 'investment' }, { currency: 'USD' }]) for (const order of ORDERS) {
    // 乙先取名、同一次改成收不到台幣交易的，甲再取名，那一筆會跟著甲：契約「守不到」說的，兩種寫法都一樣
    const last = order.length > 1 && order[0] === 'other' && Object.keys(patch).length ? '薪轉' : '', want = order.flatMap((_, i) => Array(2).fill(i === order.length - 1 ? last : ''));
    for (const who of [`bank|${tail}`, `bank|****${tail}`]) assert.deepEqual(await naming(who, other, patch, order, lump), want, `${who}｜乙 ${JSON.stringify(other)}、甲 ${JSON.stringify(lump)}｜${JSON.stringify(patch)}｜照 ${order} 取名`);
  }
});

test('打開 App、改名｜舊格式只記末幾碼、沒有星號：登記過同一家銀行、而且只有一個帳戶的末幾碼一樣，才掛給它；分不出來的留著原來的帳戶名', async () => {
  const its = (/** @type {any} */ more = {}) => mine({ id: 'other', name: '家用', balance: 7, bank: '台新', accountNo: '57702', ...more }), long = (/** @type {any} */ more = {}) => typed({ name: '薪轉', bank: '台新', accountNo: ITS_FULL, ...more });
  /** 舊格式、打星號的兩種寫法，打開 App 之後各掛在誰名下 @param {any[]} accounts @param {string} tail @param {any} account */
  const opened = async (accounts, tail, account) => {
    const seen = [];
    for (const who of [`bank|${tail}`, `bank|****${tail}`]) { await saveDb(Object.assign(await getDb(), { accounts: JSON.parse(JSON.stringify(accounts)), transactions: [past(who, { account })] })); seen.push(owners(await reopen())[0]); }
    return seen;
  };
  for (const [why, accounts, tail, want] of /** @type {[string, any[], string, string[]][]} */ ([
    ['只有它', [its()], '57702', ['家用', '家用']], ['另一個登記全號，末五碼也一樣', [long(), its()], '57702', ['薪轉', '薪轉']], ['另一個也一樣，它打成全形數字', [long({ name: '備用' }), its({ accountNo: '５７７０２' })], '57702', ['薪轉', '備用']], ['另一個的末五碼不一樣', [long({ accountNo: '900200887702' }), its()], '57702', ['家用', '家用']],
    ['另一個是別家銀行的', [long({ bank: '合作金庫' }), its()], '57702', ['家用', '家用']], ['另一個是美元', [long({ currency: 'USD' }), its()], '57702', ['家用', '家用']], ['沒有登記是哪一家銀行', [its({ bank: undefined })], '57702', ['薪轉', '薪轉']],
    ['另一個沒有登記是哪一家銀行，末五碼也一樣', [long({ bank: undefined }), its()], '57702', ['薪轉', '薪轉']], ['簽帳金融卡建的，只知道末四碼', [its({ accountNo: '****7702', accountNoSuffixOnly: true })], '57702', ['薪轉', '薪轉']],
    ['只記了末四碼：舊格式從來不拿它認帳戶', [its({ accountNo: '7702' })], '7702', ['薪轉', '家用']], ['只記了末三碼', [its({ accountNo: '702' })], '702', ['薪轉', '家用']],
  ])) assert.deepEqual(await opened(accounts, tail, '薪轉'), want, `${why}：舊格式、打了星號`);
  for (const who of ['bank|57702', 'bank|****57702']) {   // 兩個都空白、都沒說過「算在裡面」，末五碼也都一樣：先取哪一個的名字都分不出是誰的
    for (const order of [['mine', 'other'], ['other', 'mine']]) assert.deepEqual(await naming(who, { accountNo: '57702' }, {}, order, { askBank: undefined, bank: '台新', accountNo: ITS_FULL }), Array(4).fill(''), `${who}｜照 ${order} 取名`);
    assert.deepEqual(await naming(who, { accountNo: '57702', bank: undefined }, {}, ['other'], { askBank: undefined }), ['', ''], `${who}：只有乙對得上，可是它沒有登記是哪一家銀行`);
    assert.deepEqual(await naming(who, { accountNo: '57702' }, {}, ['other'], { askBank: undefined }), ['家用', '家用'], `${who}：對照，登記過同一家`);
  }
});

test('改名｜舊格式只記末幾碼、沒有星號，交易寫著它的舊名：帳戶沒有登記是哪一家銀行也跟著改；別的帳戶末幾碼也一樣，就分不出是誰的，不改', async () => {
  const lump = typed({ name: '共用', balance: 907000, askBank: '台新' }), its = mine({ id: 'other', name: '共用', balance: 7, accountNo: '57702' }), third = (/** @type {any} */ more = {}) => mine({ id: 'third', name: '備用', balance: 7, bank: '台新', accountNo: '900300557702', ...more });
  for (const [why, more, want] of /** @type {[string, any[], string][]} */ ([
    ['沒有別人', [], '家用'], ['第三個的末五碼也一樣', [third()], '共用'], ['也沒有登記是哪一家銀行', [third({ bank: undefined })], '共用'], ['第三個只有末四碼一樣', [third({ accountNo: '900300887702' })], '家用'], ['第三個是別家銀行的', [third({ bank: '合作金庫' })], '家用'], ['第三個是投資', [third({ type: 'investment' })], '家用'],
  ])) {
    await saveDb(Object.assign(await getDb(), { accounts: JSON.parse(JSON.stringify([lump, its, ...more])), transactions: ['bank|57702', undefined].map((ref, i) => past(ref, { id: `t${i}`, account: '共用', ...(ref ? {} : { source: undefined, bankRef: undefined }) })) }));
    for (const now of [(await put('other', { name: '家用' })).db, await reopen()]) assert.deepEqual(owners(now), [want, '家用'], `${why}；後一筆是手動記的，照名字改`);
    if (more.length) continue;
    assert.deepEqual(await paying('812-900200****7702'), FLOW.內, '轉給它的是自己轉自己');
    assert.equal((await fetch(`${base}/accounts/other`, { method: 'DELETE' })).status, 200);
    assert.deepEqual(await paying('812-900200****7702'), FLOW.支, '移出帳本之後，轉給它的是支出；那一筆要是還叫「共用」，會被當成轉給自己');
  }
});

test('改名｜接受的限制：另一個先取了名，留著空白、又看不出可能是它的那幾筆，會跟著最後取名的這一個改', async () => {
  for (const [why, more, steps, who, last] of /** @type {[string, any, any[], string, any?][]} */ ([
    ['兩個說過的是同一家銀行', { askBank: '台新' }, [{ name: '家用' }], ITS], ['說過的是不同銀行，那一筆是第三家的', { askBank: '國泰世華銀行' }, [{ name: '家用' }], 'bank2|合作金庫|013355****6602'],
    ['說過的是不同銀行，那一筆是先取名的那一家的，末四碼跟最後取名的一樣', { askBank: '國泰世華銀行' }, [{ name: '家用' }], 'bank2|國泰世華銀行|700700****3301', { accountNo: '900100773301' }],
    ['取名之前就先改成美元', { bank: '台新', accountNo: ITS_FULL }, [{ currency: 'USD' }, { name: '家用' }], ITS], ['取了名，又移出帳本', { bank: '台新', accountNo: ITS_FULL }, [{ name: '家用' }, null], LAST4],
  ])) {
    const db = await getDb();
    db.accounts = [typed({ name: '', balance: 907000, askBank: '台新', ...last }), mine({ id: 'other', name: '', balance: 7, ...more })]; db.transactions = [past(), past(who, { id: 'theirs' })];
    await saveDb(db);
    for (const patch of steps) {
      if (patch) await put('other', patch); else assert.equal((await fetch(`${base}/accounts/other`, { method: 'DELETE' })).status, 200);
      assert.deepEqual(owners(await getDb()), ['', ''], `${why}：先取名的那一個一筆都沒有`);
    }
    await put('mine', { name: '薪轉' });
    assert.deepEqual(owners(await reopen()), ['薪轉', '薪轉'], why);
  }
});

test('改名｜接受的限制：本來就有名稱的帳戶，改名的同一次改成美元，以前的銀行交易停在舊名', async () => {
  const db = await getDb();
  db.accounts = [mine({ id: 'other', name: '家用', balance: 7, bank: '台新', accountNo: ITS_FULL })]; db.transactions = [past(ITS, { account: '家用' }), past(ITS, { id: 'hand', account: '家用', source: undefined, bankRef: undefined })];
  await saveDb(db);
  await put('other', { name: '新家', currency: 'USD' });
  assert.deepEqual(owners(await reopen()), ['家用', '新家'], '對照：手動記的那一筆跟著改');
});

/** 掛在同一個帳戶名底下的五種交易：從對帳單匯進來的、手動記的、手動記卻帶著銀行編號的、少了銀行編號的、信用卡費的 @param {string} account */
const kinds = (account) => [past(undefined, { account }), past(undefined, { id: 'hand', account, source: undefined, bankRef: undefined }), past(undefined, { id: 'odd', account, source: undefined }), past(undefined, { id: 'bare', account, bankRef: undefined }), past(undefined, { id: 'card', account, ledger: 'card' })];

test('改名｜名稱空白的帳戶補上名稱：只有從對帳單匯進來的銀行交易跟著改；手動記的、手動記卻帶著銀行編號的、少了銀行編號的、信用卡費的都不動', async () => {
  for (const [name, want, twin] of /** @type {[string, string[], string[]][]} */ ([
    ['', ['薪轉', '', '', '', ''], ['薪轉', '', '', '', '']], ['  ', ['薪轉', '  ', '  ', '  ', '  '], ['薪轉', '  ', '  ', '  ', '  ']], ['　', ['薪轉', '　', '　', '　', '　'], ['薪轉', '　', '　', '　', '　']],
    ['台新', ['薪轉', '薪轉', '薪轉', '薪轉', '台新'], ['台新', '薪轉', '台新', '薪轉', '台新']],
  ])) for (const [others, owner] of /** @type {[any[], string[]][]} */ ([[[], want], [[mine({ id: 'twin', name, balance: 7 })], twin]])) {
    const db = await getDb();
    db.accounts = [mine({ name, balance: 907000, askBank: '台新' }), ...others]; db.transactions = [...kinds(name), past(undefined, { id: 'near', account: name ? '' : '  ' })];
    await saveDb(db);
    await put('mine', { name: '薪轉' });
    assert.deepEqual(owners(await reopen()), [...owner, name ? '' : '  '], `${JSON.stringify(name)}，${others.length} 個同名的：空字串跟空格分開看；有名字的照舊`);
  }
});

test('改名｜「算在裡面」的帳戶改成空白（網頁上存不進去，直接呼叫後端才會）：從對帳單匯進來的跟著它，轉給它的照樣算自己轉自己，之後取了名也跟得回來；其餘的留著原來的帳戶名', async () => {
  for (const blank of ['', '  ']) {
    const db = await getDb();
    db.accounts = [mine({ name: '台新', balance: 907000, askBank: '台新' })]; db.transactions = kinds('台新');
    await saveDb(db);
    for (const name of [blank, '薪轉', blank, '台新']) {
      const now = (await put('mine', { name })).db;
      assert.deepEqual([owners(now), previewBankTxForDb(now, /** @type {any} */ (PAID())).rows[1].type], [[name, '台新', '台新', '台新', '台新'], 'transfer'], JSON.stringify([blank, name]));
    }
    // 改成物件、讀不出來的：沒有字可以抄，全部留著原來的
    for (const bad of [{ label: '家用' }, JSON.parse('{"toString":null}')]) {
      const { status, db: now } = await save({ id: 'mine' }, { name: bad });
      assert.deepEqual([status, now.accounts[0].name, owners(now)], [200, bad, Array(5).fill('台新')], JSON.stringify([bad]));
      assert.deepEqual(owners((await put('mine', { name: '台新' })).db), Array(5).fill('台新'));
    }
  }
});

test('改名｜改成空白的（網頁上存不進去，直接呼叫後端才會）：原本有名稱的，帳號可能是別人的那一筆也跟著；原本就空白的換成另一種空白，還有別的帳戶也是空白就不動', async () => {
  const near = mine({ id: 'other', name: '家用', balance: 7, bank: '台新', accountNo: '812-900100773301' }), wallet = mine({ id: 'other', name: '', balance: 7 });
  for (const [why, from, to, others, want] of /** @type {[string, string, string, any[], string][]} */ ([
    ['原本有名稱', '台新', '', [near], ''], ['換成另一種空白，沒有別的空白帳戶', '', '　', [], '　'], ['換成另一種空白，還有別的空白帳戶', '', '　', [wallet], ''],
  ])) {
    const db = await getDb();
    db.accounts = structuredClone([mine({ name: from, balance: 907000, askBank: '台新' }), ...others]); db.transactions = [past(undefined, { account: from })];
    await saveDb(db);
    assert.deepEqual(owners((await put('mine', { name: to })).db), [want], why);
  }
});

test('改名｜接受的限制：以前刪掉的帳戶也沒有名稱，它留下的交易分不出來，會跟著現在這個空白的帳戶改，轉給它的算自己轉自己', async () => {
  const db = await getDb();
  db.accounts = [mine({ name: '', balance: 907000, askBank: '台新' })]; db.transactions = [past(), past('bank|900100****7702', { id: 'gone' })];
  await saveDb(db);
  const after = (await put('mine', { name: '薪轉' })).db, paid = PAID(); paid.transactions[1].note = '812-900100****7702';
  assert.deepEqual([owners(after), previewBankTxForDb(after, /** @type {any} */ (paid)).rows[1].type], [['薪轉', '薪轉'], 'transfer']);
});

test('只改餘額、沒有改名：不可以記成「剛剛對齊過帳戶名」', async () => {
  const db = await getDb();
  db.accounts = [mine()]; db.transactions = [{ id: 'cash', date: '2026-11-07', type: 'expense', category: '餐飲', amount: 7, account: '薪轉戶' }]; db.settings = {};
  await saveDb(db);
  const save = async (/** @type {any} */ patch) => {
    const res = await fetch(`${base}/accounts/mine`, { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify(patch) });
    assert.equal(res.status, 200);
    return typeof (await getDb()).settings.accountNamesLastAlignedAt;
  };
  assert.deepEqual([await save({ balance: 470000 }), await save({ name: '改個名字' })], ['undefined', 'string'], '後一個是對照：真的改名才記');
});

// ---- 選錯了改得回來 ----

/** 帳戶表單存一次 @param {string} id @param {any} patch */
async function put(id, patch) {
  const res = await fetch(`${base}/accounts/${id}`, { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify(patch) });
  assert.equal(res.status, 200, JSON.stringify(patch));
  const now = await getDb(), acc = now.accounts.find((/** @type {any} */ a) => a.id === id);
  for (const [key, value] of Object.entries(patch)) assert.equal(acc[key] ?? '', value, '前提：這次真的有改到');
  return { db: now, acc };
}

test('選錯了：到銀行帳戶把帳號清掉或換成別的，就忘掉它是對帳單的哪一個；同一個帳號換一種寫法、只改名稱或金額都不算；不是他選的（對帳單自己建的）不忘', async () => {
  const made = mine({ accountNo: MASK, bank: '台新', cdKey: '台新|3301|TWD|2026/07/07~2027/07/07|170000|#1', accountNoSuffixOnly: true }), opened = mine({ accountNo: MASK, bank: '台新' });
  const deposit = { ...made, picked: true }, current = { ...opened, picked: true }, keys = ['bank', 'cdKey', 'accountNoSuffixOnly', 'picked'];
  const forgets = async (/** @type {any} */ patch, from = deposit) => {
    const db = await getDb();
    db.accounts = [structuredClone(from)]; await saveDb(db);
    const { acc } = await put('mine', patch);
    const had = keys.filter(key => /** @type {any} */ (from)[key] !== undefined), left = keys.filter(key => acc[key] !== undefined);
    assert.ok(left.length === 0 || left.length === had.length, `要忘就一起忘：${left}`);
    assert.equal(acc.askBank, /** @type {any} */ (from).askBank, '說過「算在裡面」的，跟這個帳號無關，留著');
    return left.length === 0;
  };
  // 星號打在後面、只留一兩碼的，看不出是不是同一個帳號：也當成換了
  for (const accountNo of ['', '無', '900200****7702', '7702', '國泰 900200777702', '郵局0002007777', '007', '700700****', '1234****', '01', '301']) {
    assert.equal(await forgets({ accountNo }), true, `帳號改成「${accountNo}」`);
    assert.equal(await forgets({ accountNo }, current), true, `活存，帳號改成「${accountNo}」`);
    assert.equal(await forgets({ accountNo }, { ...current, askBank: '國泰世華銀行' }), true, `又說過國泰那幾張算在裡面的，改成「${accountNo}」`);
    assert.equal(await forgets({ accountNo }, /** @type {any} */ (made)), false, `對帳單自己建的定存，換成「${accountNo}」還是它：忘了，到期就不會歸零`);
    assert.equal(await forgets({ accountNo }, /** @type {any} */ (opened)), false, `對帳單自己建的活存，換成「${accountNo}」：忘了機構，之後補回帳號，簽帳金融卡明細也認不得它`);
  }
  // 原本那一格就只有一兩碼（例如「第1張」）：新填的對得上也證明不了是同一個；三碼就比得出來（有的銀行只印三碼）；四碼以上看最後四碼
  for (const [was, accountNo, want] of /** @type {[string, string, boolean][]} */ ([['第1張', '700700445561', true], ['07', '900100770007', true], ['****162', '900300777162', false], ['****162', '62', true], ['****162', '162', false],
    ['900100773301', '3301', false], ['900100223301', '900100773301', false], ['900100773301', '900100773310', true], ['900100773301', '900100774301', true]])) {
    assert.equal(await forgets({ accountNo }, { ...deposit, accountNo: was }), want, `原本是「${was}」，改成「${accountNo}」`);
  }
  assert.equal(await forgets({ accountNo: '07', name: '只改名字' }, { ...deposit, accountNo: '07' }), false, '帳號原封不動送回來，再短也不算換');
  for (const accountNo of ['900100773301', '812-900100773301', '3301', '３３０１', '900100773301（定存）', '9001-0077-3301', '****3301', `${MASK} 活存`, '台新(812) 9001-0077-3301', '900100773301（第 2 本）', '3301（2026 年開的）']) {
    assert.deepEqual([await forgets({ accountNo }), await forgets({ accountNo }, current)], [false, false], `帳號改成「${accountNo}」`);
  }
  assert.deepEqual([await forgets({ name: '改個名字' }), await forgets({ balance: 470000 })], [false, false]);
  // 定存改放別的錢（題名關鍵字「選過的定存改放別的錢」）要忘；這幾種不是
  const bare = JSON.parse(JSON.stringify({ ...deposit, type: undefined, currency: undefined }));
  assert.deepEqual([await forgets({ balance: 0 }), await forgets({ type: 'cash', currency: 'TWD' }, bare)], [false, false], '自己改成 0、舊資料沒寫的種類和幣別被表單補上：還是那一張');
  for (const [patch, from] of /** @type {[any, any][]} */ ([[{ currency: 'USD' }, current], [{ type: 'other' }, current], [{ balance: 7 }, { ...current, balance: 0 }]])) {
    assert.equal(await forgets(patch, from), false, `活存改 ${JSON.stringify(patch)}：靠帳號、幣別、類型認，用不著忘`);
  }
});

test('選錯了沒有清掉帳號：定存到期那一期會歸零一次；他把餘額改回來，之後就不再動它，也不會被當成活存那一列；帳號留著', async () => {
  const later = (/** @type {any} */ db, /** @type {string} */ referenceDate, /** @type {number} */ balance) => {
    applyBalancesToDb(db, statement([demand({ balance })], { referenceDate }), { deterministic: true });
    return db.accounts.map((/** @type {any} */ a) => a.balance);
  };
  for (const [why, accountNo, more, left, mark] of /** @type {[string, string, any, string, any][]} */ ([
    ['沒填帳號，記成對帳單印的', '', {}, MASK, 'left'], ['填了它自己的號碼，後來補成完整的', '5566', { accountNo: '700700445566' }, '700700445566', 'left'], ['改餘額的那一次才補上帳號', '', {}, '700700445566', undefined],
  ])) {
    const { db } = await send([mine({ accountNo: MASK, bank: '台新' }), mine({ id: 'cd', name: '國泰定存', balance: 500000, accountNo })], [demand(), time(500000, '2026/06/17~2026/12/17')], '國泰定存');
    assert.deepEqual([db.accounts.length, db.accounts[1].picked], [2, true], `前提：選錯了，${why}`);
    const now = Object.keys(more).length ? (await put('cd', more)).db : db;
    assert.deepEqual(later(now, '2026-12-31', 907000), [907000, 0], `${why}：到期那一期`);
    await saveDb(now);
    assert.equal((await put('cd', { name: '國泰定存' })).acc.picked, true, '只改名字，還是那一張');
    const back = await put('cd', { balance: 500000, ...(mark ? {} : { accountNo: left }) });
    assert.deepEqual([back.acc.accountNo, back.acc.bank, back.acc.cdKey, back.acc.picked], [left, undefined, mark, undefined], why);
    assert.deepEqual([later(back.db, '2027-01-31', 907007), later(back.db, '2027-02-28', 907014)], [[907007, 500000], [907014, 500000]], `${why}：活存那一列照樣認得出來，不會照著留下來的帳號分不出是誰`);
  }
  // 還有錢的、不是定存的，都不算
  const cd = mine({ id: 'cd', name: '台新定存', balance: 500000, accountNo: MASK, bank: '台新', picked: true, cdKey: '台新|3301|TWD|2026/06/17~2026/12/17|500000|#1' });
  for (const [why, more] of /** @type {[string, any][]} */ ([['對帳單的數字，他改了一個', { balanceSource: 'statement' }], ['活存剛好是 0 元', { balance: 0, balanceSource: 'statement', cdKey: undefined }]])) {
    const db = await getDb();
    db.accounts = [JSON.parse(JSON.stringify({ ...cd, ...more }))]; await saveDb(db);
    const { acc } = await put('cd', { balance: 470000 });
    assert.deepEqual([acc.bank, acc.cdKey, acc.accountNo], ['台新', 'cdKey' in more ? undefined : cd.cdKey, MASK], why);
  }
});

test('匯入｜選過的定存改放別的錢：改了幣別、改成不是現金、沒有錢了又放錢進去，都不再是那一張；定存還印著也不會把它的數字寫進來，到期也不歸零', async () => {
  const start = async (/** @type {string} */ until) => {
    const { db } = await send([mine({ accountNo: MASK, bank: '台新' }), mine({ id: 'cd', name: '台新定存', balance: 500000 })], [demand(), time(500000, `2026/06/17~${until}`)], '台新定存');
    assert.equal(db.accounts[1].picked, true, '前提：記成那一張了');
  };
  const now = async (/** @type {string} */ referenceDate, /** @type {any[]} */ rows) => {
    const db = await getDb(), parsed = statement(rows, { referenceDate }), { questions } = previewBalancesForDb(db, parsed, { deterministic: true });
    applyBalancesToDb(db, parsed, { deterministic: true, links: accountLinks(questions, say(questions)) });
    const cd = db.accounts.find((/** @type {any} */ a) => a.id === 'cd');
    return [cd.name, cd.currency, cd.balance, cd.accountNo, cd.bank, cd.cdKey, cd.picked];
  };
  const CD = (/** @type {string} */ until) => time(500000, `2026/06/17~${until}`);
  for (const [why, steps, want] of /** @type {[string, any[], any[]][]} */ ([
    ['換成美元', [{ name: '旅費', currency: 'USD', balance: 17000 }], ['旅費', 'USD', 17000]], ['先換幣別、再改金額', [{ currency: 'USD', balance: 0 }, { balance: 17000 }], ['台新定存', 'USD', 17000]],
    ['改成投資', [{ name: '基金', type: 'investment', balance: 300000 }], ['基金', 'TWD', 300000]], ['自己先改成 0，再放別的錢', [{ balance: 0 }, { name: '旅費', balance: 303000 }], ['旅費', 'TWD', 303000]],
  ])) for (const [when, until, rows] of /** @type {[string, string, any[]][]} */ ([['定存還印著', '2027/06/17', [demand(), CD('2027/06/17')]], ['已經到期', '2026/12/17', [demand({ balance: 907000 })]]])) {
    await start(until);
    for (const step of steps) await put('cd', step);
    assert.deepEqual(await now('2026-12-31', rows), [...want, MASK, undefined, 'left', undefined], `${why}，${when}`);
  }
  await start('2026/12/17'); await put('cd', { accountNo: '700700445566' }); await start('2026/12/17');
  await put('cd', { accountNo: '900100773301（定存）' }); await put('cd', { currency: 'USD', balance: 17000 });
  assert.deepEqual((await now('2026-12-31', [demand({ balance: 907000 })])).slice(1, 4), ['USD', 17000, '900100773301（定存）'], '他自己補完整的，末幾碼還是那一張的：留著，也不會照著它認過來');
  // 對照：只改名稱、金額的，看不出裝的是不是別的錢，還是那一張
  await start('2026/12/17'); await put('cd', { name: '國泰定存', balance: 503000 });
  assert.deepEqual((await now('2026-12-31', [demand({ balance: 907000 })])).slice(0, 3), ['國泰定存（已到期）', 'TWD', 0], '契約的「守不到」：要把帳號清掉才算');
});

test('對帳單自己建的活存，把帳號清掉又填回來、或打錯又改回來：簽帳金融卡明細照樣認得它，餘額跟著更新', async () => {
  for (const steps of [['', '900100773301'], ['900100773302', '900100773301'], ['900100773301']]) {
    const { db } = await send([], [demand()]);
    const [{ id }] = db.accounts;
    assert.deepEqual([db.accounts.length, db.accounts[0].bank, db.accounts[0].picked], [1, '台新', undefined], '前提：沒有問過他，是對帳單建的');
    for (const accountNo of steps) await put(id, { accountNo });
    const now = await getDb(), parsed = statement([debit({ balance: 370000 })], { ...ONLY, referenceDate: '2026-12-31' });
    assert.deepEqual(previewBalancesForDb(now, parsed).questions, []);
    applyBalancesToDb(now, parsed);
    assert.deepEqual(now.accounts.map((/** @type {any} */ a) => a.balance), [370000], `帳號依序改成 ${JSON.stringify(steps)}：忘了是哪家銀行的，只印末四碼的明細就不敢動它`);
  }
});

test('「匯入時他選的」這個記號只有匯入會寫：表單送來的不算，改壞的備份檔丟掉，好的照樣帶著走', async () => {
  const { db } = await send([mine()], [demand()], '薪轉戶');
  assert.equal(db.accounts[0].picked, true, '前提：匯入寫的');
  for (const [was, sent] of /** @type {[boolean|undefined, any][]} */ ([[true, false], [undefined, true]])) {
    const now = await getDb();
    now.accounts = [JSON.parse(JSON.stringify({ ...db.accounts[0], picked: was }))]; await saveDb(now);
    const res = await fetch(`${base}/accounts/mine`, { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ picked: sent, class: '備用金' }) });
    const [acc] = (await getDb()).accounts;
    assert.deepEqual([res.status, acc.class, acc.picked], [200, '備用金', was], '類別有改到，記號沒有');
  }
  const kept = (/** @type {any} */ picked) => /** @type {any} */ (sanitizeDbForWrite(/** @type {any} */ ({ ...db, accounts: [{ ...db.accounts[0], picked }] }), { mode: 'strip' })).accounts[0].picked;
  assert.deepEqual([kept(true), kept('是')], [true, undefined]);
});

test('自動建的定存，帳號換一種寫法、填上存單自己的號碼、或清掉之後到期：照樣歸零，不會把同一筆錢留著又算進活存', async () => {
  const cd = mine({ id: 'cd', name: '自動建的定存', balance: 500000, balanceAsOf: REF, balanceSource: 'statement', bank: '台新', accountNo: MASK, cdKey: '台新|3301|TWD|2026/06/17~2026/12/17|500000|#1' });
  for (const accountNo of ['812-900100773301', '3301', '900100773301（定存）', '900200777702', '']) {
    const db = await getDb();
    db.accounts = [mine({ accountNo: MASK, bank: '台新', balance: 407000, balanceAsOf: REF }), structuredClone(cd)]; await saveDb(db);
    const res = await fetch(`${base}/accounts/cd`, { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ accountNo }) });
    assert.equal(res.status, 200);
    const later = await getDb();
    applyBalancesToDb(later, statement([demand({ balance: 907000 })], { referenceDate: '2026-12-31' }), { deterministic: true });
    assert.deepEqual(later.accounts.map((/** @type {any} */ a) => a.balance), [907000, 0], `帳號改成「${accountNo}」`);
  }
});

test('到期歸零｜簽帳金融卡明細不印定存：「這期沒有印它」不代表到期，不可以歸零；綜合對帳單才算', () => {
  const later = (/** @type {any} */ row) => {
    const db = { accounts: [mine({ accountNo: MASK, bank: '台新', balance: 407000, balanceAsOf: REF }), auto({ cdKey: '台新|3301|TWD|2025/12/17~2026/12/17|170000|#1', balanceAsOf: REF })], transactions: [], settings: {} };
    const parsed = statement([row], { referenceDate: '2026-12-31', accountCurrency: { [row.masked]: 'TWD' } }), { rows } = previewBalancesForDb(db, parsed, { deterministic: true });
    applyBalancesToDb(db, parsed, { deterministic: true });
    return [rows.map((/** @type {any} */ r) => r.action), db.accounts.map((/** @type {any} */ a) => a.balance)];
  };
  assert.deepEqual(later(debit({ balance: 411000 })), [['update'], [411000, 170000]], '定存自動續存了，錢還在');
  assert.deepEqual(later(demand({ balance: 577000 })), [['update', 'mature-zero'], [577000, 0]], '對照：會印定存的版面，沒有印就是回到活存了');
});

test('選錯了，刪掉那一批再上傳同一份：不會再問，餘額也不會回來；清掉帳號、改回餘額，才會再問', async () => {
  const { db } = await send([mine({ name: '備用' })], [demand()], '備用');
  assert.equal(db.accounts[0].balance, 407000, '前提：選錯了，餘額被換掉');
  const batches = await (await fetch(`${base}/bank-statement/batches`)).json();
  const gone = await fetch(`${base}/bank-statement/batch/delete`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ batchId: batches[0].batchId }) });
  const left = await getDb(), asks = () => previewBalancesForDb(left, statement([demand()], { transactions: TX })).questions.map(names);
  assert.deepEqual([gone.status, left.transactions.length, left.accounts[0].balance, asks()], [200, 0, 407000, []], '刪掉的是交易；帳戶已經記得是這一列，所以不問');
  Object.assign(left, (await put('mine', { accountNo: '', balance: 420000 })).db);
  assert.deepEqual(asks(), [['備用']]);
});

test('「算在裡面」選錯了：刪掉那一批、同一份再匯一次，會再問；選「不是」，交易掛在新建的那個帳戶', async () => {
  const LAST = '****3301', more = { ...ONLY, transactions: TX.map(t => ({ ...t, acctMasked: LAST })) }, owners = (/** @type {any} */ db) => db.transactions.map((/** @type {any} */ t) => t.account);
  const { db } = await send([typed({ name: '家用', balance: 907000 })], [debit()], '家用', more);
  assert.deepEqual([db.accounts.map((/** @type {any} */ a) => a.balance), owners(db)], [[907000], ['家用', '家用']], '前提：餘額沒有動，交易掛在選錯的那一個');
  const batches = await (await fetch(`${base}/bank-statement/batches`)).json();
  const gone = await fetch(`${base}/bank-statement/batch/delete`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ batchId: batches[0].batchId }) });
  const left = await getDb();
  assert.deepEqual([gone.status, left.transactions], [200, []]);
  const again = await send(left.accounts, [debit()], null, more), [, made] = again.db.accounts;
  assert.deepEqual([again.questions.map(names), again.db.accounts.map((/** @type {any} */ a) => a.balance)], [[['家用']], [907000, 407000]]);
  assert.deepEqual(owners(again.db), [made.name, made.name]);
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
/** 把題目、一張最小的餘額表、交易的帳戶名畫出來 @param {any[]} accounts @param {any[]} statementRows @param {any} [more] @param {any} [route] @param {any[]} [before] 帳本裡本來就有的交易 */
function open(accounts, statementRows, more = {}, route = {}, before = []) {
  const db = { accounts, transactions: before, settings: {} }, parsed = statement(statementRows, more), { rows, questions, left } = previewBalancesForDb(db, parsed, route);
  const { document } = new JSDOM('<div class="modal"></div>').window;
  const dialog = /** @type {any} */ (document.querySelector('.modal'));
  dialog.innerHTML = accountQuestionsHtml(questions, deps)
    + rows.map((/** @type {any} */ r) => `<i data-bk-old="${r.at}">—</i><i data-bk-action="${r.at}">${r.action}</i>`).join('') + `<p data-bk-count>${accountCountText(rows, questions)}</p>` + leftDepositsHtml(left, questions, deps)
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

test('畫面｜選了「算在裡面」的帳戶沒有名稱：說要先取名，不能按確認；改選別的就解開', () => {
  for (const [why, name] of NAMELESS()) {
    const rows = [demand(), time(500000)], page = open([typed({ name, balance: 907000 }), typed({ id: 'named', name: '薪轉', balance: 907000 })], rows, { transactions: TX });
    const which = page.questions.map((/** @type {any} */ q) => q.choices.findIndex((/** @type {any} */ c) => c.id === 'mine')), at = (/** @type {number} */ q) => page.note(q, which[q]);
    const state = () => [page.ok.disabled, page.one('[data-bk-left]')];
    assert.notEqual(at(0), UNNAMED, `${why}：還沒選，單獨這一題記得下帳號`);
    page.pick(0, which[0]);
    assert.deepEqual([state(), at(0) === UNNAMED, at(1)], [[true, '上面還有 1 題沒選'], false, UNNAMED], `${why}：再把定存也選成它，就要先取名`);
    page.pick(1, which[1]);
    assert.deepEqual([state(), at(0), at(1)], [[true, '選到的帳戶沒有名稱'], UNNAMED, UNNAMED], why);
    page.pick(1, page.questions[1].choices.length);
    assert.deepEqual([state(), at(0) === UNNAMED], [[false, ''], false], `${why}：定存改選都不是，活存記得下帳號，可以按`);
    page.pick(1, which[1]); page.pick(0, 1 - which[0]);
    assert.deepEqual([state(), at(1) === UNNAMED], [[false, ''], false], `${why}：活存改選有名稱的那一個`);
  }
});

test('畫面｜同一份對帳單有兩個活存：只有選到沒有名稱的那個選項說要先取名；還有題目沒選，先說那一句', () => {
  const OTHER = '900100****7702', rows = [demand(), demand({ suffix: '7702', masked: OTHER, balance: 73000 }), time(500000)];
  const page = open([typed({ name: undefined, balance: 907000 }), typed({ id: 'named', name: '薪轉', balance: 907000 })], rows, { transactions: TX, accountCurrency: { [MASK]: 'TWD', [OTHER]: 'TWD' } });
  const of = (/** @type {number} */ q, /** @type {string} */ id) => page.questions[q].choices.findIndex((/** @type {any} */ c) => c.id === id);
  assert.equal(page.questions.length, 3, '前提：兩個活存、一張定存');
  page.pick(0, of(0, 'mine')); page.pick(2, of(2, 'mine'));
  assert.deepEqual([page.ok.disabled, page.one('[data-bk-left]')], [true, '上面還有 1 題沒選']);
  assert.deepEqual([page.note(1, of(1, 'mine')), page.note(1, of(1, 'named')) === UNNAMED], [UNNAMED, false], '中間那一題選有名稱的，跟取名沒有關係');
  page.pick(1, of(1, 'named'));
  assert.deepEqual([page.ok.disabled, page.one('[data-bk-left]')], [true, '選到的帳戶沒有名稱']);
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
  const apart = '更新餘額：920,000 元 → 407,000 元，另外 3 張定存 500,000 元分開記';
  assert.deepEqual([page.note(0, 0), page.note(1, 0)], [apart, alone]);
  page.pick(0, 0);
  assert.deepEqual([page.note(0, 0), page.note(1, 0)], [apart, '「台新」記成末 3301，這 3 張另外新建']);
  page.pick(1, 0);
  assert.deepEqual([page.texts('[data-bk-action]'), page.one('[data-bk-count]')], [['更新「台新」', 'create', 'create', 'create'], COUNT('更新 1 個、新建 3 個帳戶')]);
  page.pick(0, 1);
  assert.equal(page.note(1, 0), alone, '改選不是，說明也要變回來');
  const kept = open([lump({ balanceAsOf: '2026-12-07' })], rows), both = '加起來 907,000 元，差 13,000 元。對帳單的沒有比較新，餘額不動，下一份對帳單還有的話再問';
  kept.pick(0, 0); kept.pick(1, 0);
  assert.deepEqual([kept.note(0, 0), kept.note(1, 0), kept.one('[data-bk-count]')], [both, both, COUNT('更新 0 個、新建 0 個帳戶')]);
  assert.deepEqual([...new Set(kept.texts('[data-bk-action]'))], ['算在「台新」裡']);
});

test('畫面｜選了「是」餘額會變少：說出其餘的定存會分開記；只印一個帳戶的明細，叫他先匯綜合對帳單', () => {
  const said = (/** @type {number} */ balance, /** @type {any[]} */ rows, more = {}) => open([mine({ name: '台新', balance, ...more })], rows, rows[0].suffixOnly ? ONLY : {}).note(0, 0);
  const all = [demand(), ...THREE()], GO = '更新餘額：920,000 元 → 407,000 元';
  assert.equal(said(920000, all), `${GO}，另外 3 張定存 500,000 元分開記`, '他把定存也算在這一筆裡：看到只剩 407,000，會以為選「是」就少了 50 萬');
  assert.equal(said(920000, [debit()]), `${GO}。這種明細只印一個帳戶，「台新」裡還有別的活存或定存的話，請先匯綜合對帳單`);
  assert.equal(open([mine({ name: '台新', balance: 920000 }), mine({ id: 'cd', name: '國泰定存', balance: 300000 })], all).note(0, 0), `${GO}，另外 3 張定存 500,000 元分開記`, '那三張拿去問是不是國泰定存了，還是要說：不說，一樣會以為少了 50 萬');
  assert.equal(said(920000, [demand()]), GO, '沒有定存就不用說');
  assert.deepEqual([said(320000, all), said(320000, [debit()])], ['更新餘額：320,000 元 → 407,000 元', '更新餘額：320,000 元 → 407,000 元'], '變多的，看不出少了什麼，不多說');
  assert.equal(said(407000, [debit()]), '餘額一樣是 407,000 元');
  assert.equal(said(920000, [debit()], { balanceAsOf: '2026-12-07' }), '餘額不動，還是 920,000 元。對帳單的沒有比較新，下一份對帳單還有的話再問');
});

test('畫面｜兩張定存各問一題，都選同一筆：兩題都說換成 2 張', () => {
  const page = open([mine({ name: '七月那張', balance: 70000 })], [time(70000), time(70000, '2026/08/07~2027/08/07')]), both = '加起來 140,000 元，差 70,000 元，以對帳單為準。換成 2 張分開記';
  page.pick(0, 0); page.pick(1, 0);
  assert.deepEqual([page.note(0, 0), page.note(1, 0)], [both, both]);
});

test('畫面｜選了美元帳戶：目前餘額寫 USD，不寫「元」', () => {
  const page = open([mine({ name: '美元', currency: 'USD', balance: 1700 })], [demand({ currency: 'USD', balance: 2700 })]);
  page.pick(0, 0);
  assert.equal(page.one('[data-bk-old]'), '1,700 USD');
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
  assert.match(words([mine({ name: '定存', balance: 170000, balanceAsOf: REF })], [time(170000)])[1], /餘額不動，還是 170,000 元。對帳單的沒有比較新，下一份對帳單還有的話再問$/);
  assert.match(words([mine({ name: '台新定存', balance: 510000, balanceAsOf: '2026-12-07' })], THREE())[1], /加起來 500,000 元，差 10,000 元。對帳單的沒有比較新，餘額不動，下一份對帳單還有的話再問$/);
  const known = (/** @type {number} */ balance, /** @type {any[]} */ rows) => words([typed({ balance, accountNo: MASK })], rows)[1], STAY = '對帳單的沒有比較新，餘額不動';
  assert.equal(known(907000, [demand(), ...THREE()]), `是，同一筆錢加上活存 407,000 元，一共 907,000 元，一樣多。${STAY}`, '帳號填好的，活存那一列已經認出它：只加定存，會寫成差 407,000 元；下次換成比較新的對帳單就認得出來，也不說會再問');
  assert.equal(known(920000, [demand(), ...THREE()]), `是，同一筆錢加上活存 407,000 元，一共 907,000 元，差 13,000 元。${STAY}`);
  assert.equal(known(907000, [demand(), time(500000)]), `是，同一個加上活存 407,000 元，一共 907,000 元，一樣多。${STAY}`, '只有一張定存也一樣');
  assert.equal(known(500000, [demand({ balance: 0 }), ...THREE()]), `是，同一筆錢加上活存 0 元，一共 500,000 元，一樣多。${STAY}`, '活存是 0 也是認出來了');
  assert.equal(words([mine({ name: '七月那張', balance: 170000 })], THREE())[0], '對帳單的定存 170,000 元（2026/07/07〜2027/07/07），跟你的「七月那張」是同一個嗎？', '同一個帳號底下有好幾張，只說末碼分不出是哪一張');
  assert.equal(words([mine({ name: '定存', balance: 7 })], [time(170000, '')])[0], '對帳單的定存 170,000 元，跟你的「定存」是同一個嗎？', '帳單沒印起迄日');
  assert.match(words([mine({ name: '美元定存', currency: 'USD', balance: 7000 })], [time(7700), time(700)].map(row => ({ ...row, currency: 'USD' })))[1], /加起來 8,400 USD，差 1,400 USD，/);
  assert.deepEqual(words([mine(), mine({ id: 'b', name: '備用', balance: 70000 })], [demand()]), ['對帳單的「新臺幣活存・末 3301」，是你的哪一個帳戶？',
    '「薪轉戶」更新餘額：420,000 元 → 407,000 元', '「備用」更新餘額：70,000 元 → 407,000 元', '都不是另外新建一個帳戶，總資產會多 407,000 元']);
  assert.equal(words([mine()], [demand({ balance: -7000 })])[2], '不是另外新建一個帳戶，總負債會多 7,000 元', '透支的那一列是欠銀行的錢');
});

test('畫面｜這份對帳單上沒有核對到的定存：寫出是哪一筆、多少錢；問到它的題目還沒答、或答了就是它，先不說', () => {
  const cd = mine({ id: 'cd', name: '台新定存', balance: 170000, balanceAsOf: REF, balanceSource: 'manual' }), route = { deterministic: true }, day = { referenceDate: '2026-12-31' };
  const page = open([mine({ accountNo: FULL }), cd], [demand(), time(500000)], day, route), line = page.dialog.querySelector('[data-bk-gone]');
  assert.equal(line.textContent, '這份對帳單上沒有看到「台新定存」（170,000 元）。如果錢已經回到活存，現在等於算了兩次，請到「銀行帳戶」改它的餘額；還在存、或印在別份對帳單上的，不用改。');
  assert.deepEqual([page.questions.map(names), line.hidden], [[['台新定存']], true], '它也是定存那一題的選項：還沒答，不能先說沒有它');
  page.pick(0, 0); assert.equal(line.hidden, true, '說了是同一個');
  page.pick(0, 1); assert.equal(line.hidden, false, '說了不是');
  // 兩題都問到它：都答了別的才說
  const twice = open([cd], [demand({ kind: undefined }), time(500000)], day, route), told = twice.dialog.querySelector('[data-bk-gone]');
  assert.deepEqual(twice.questions.map(names), [['台新定存'], ['台新定存']], '前提');
  twice.pick(0, 1); assert.equal(told.hidden, true); twice.pick(1, 1); assert.equal(told.hidden, false); twice.pick(0, 0); assert.equal(told.hidden, true);
  // 有題目還沒答，可是沒有問到它：一開始就說。登記成兩筆定存，到期的那一張記得是哪一張，不會拿來問
  const old = mine({ id: 'old', name: '年底那張', balance: 270000, balanceAsOf: REF, bank: '台新', accountNo: MASK, cdKey: '台新|3301|TWD|2026/06/07~2026/12/07|270000|#1' });
  const both = open([mine({ accountNo: FULL }), cd, old], [demand(), time(500000)], day, { deterministic: false }), lines = [...both.dialog.querySelectorAll('[data-bk-gone]')].map(p => [p.dataset.bkGone, p.hidden]);
  assert.deepEqual([both.questions.map(names), lines], [[['台新定存']], [['cd', true], ['old', false]]]);
  const usd = open([mine({ ...cd, currency: 'USD', balance: 7000, name: '台新定存<img src=x>' })], [demand()], { ...day, accountCurrency: { [MASK]: 'TWD', [OWN]: 'USD' } }, route), gone = usd.dialog.querySelector('[data-bk-gone]');
  assert.deepEqual([gone.textContent.includes('（7,000 USD）'), gone.hidden, usd.dialog.querySelector('img')], [true, false, null], '沒有題目問到它，直接說；幣別跟著帳戶，名稱要跳脫');
  assert.equal(open([mine()], [demand()], {}, route).dialog.querySelector('[data-bk-gone]'), null);
  assert.equal(leftDepositsHtml(undefined, undefined, deps), '', '舊的預覽沒有這一欄');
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
