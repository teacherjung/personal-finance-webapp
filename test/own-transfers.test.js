// @ts-check
// 跟他登記的另一個帳戶之間轉的錢（lib/own-transfers.js、lib/services/bank-import.js 的 answerOwnTransfers）：匯入時認不出來的，找得出來、問過才改、答過就記得。
// 清單在畫面上的樣子：overview 考卷；按下去那一下：overview-ui；銀行收支那一塊、編輯之後再問一次：cashflow-reload；存帳戶之後跳出來：assets-page-ui。
// 守不到：帳單沒有印對方帳號的、整串都印出來沒有遮的，這裡也找不到。帳號一律用一看就是假的。
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { rmSync } from 'node:fs';
import express from 'express';

const TEST_STORE = join(tmpdir(), `finance-own-transfers-${process.pid}.db`);
process.env.STORE_FILE = TEST_STORE;

const { forgetAsked, forgetRule, ownAgain, ownAnswer, ownRows, ownTransfers, paidAway, rulesInUse, setOwnAnswer } = await import('../lib/own-transfers.js');
const { answerOwnTransfers, applyBalancesToDb, applyBankStatement, applyLearnedBankToDb, importBankTxToDb, learnFromBankEdit, listLearnedBank, listOwnTransfers, deleteLearnedBank, previewBankStatement, previewBankTxForDb } = await import('../lib/services/bank-import.js');
const { avgMonthlyExpense, buildSummary } = await import('../lib/derive.js');
const { buildOverview } = await import('../lib/overview.js');
const { cashflowMonthSummary } = await import('../public/modules/cashflow-model.js');
const { sanitizeLearnedBank, validateImportItem } = await import('../lib/schema.js');
const { getDb, saveDb } = await import('../lib/repo.js');
const { crudRoutes } = await import('../lib/routes/crud.js');
const { statementRoutes } = await import('../lib/routes/statement.js');

after(() => { for (const suf of ['', '.bak', '.pre-ledger-migration.bak', '-wal', '-shm', '.json']) { try { rmSync(TEST_STORE + suf); } catch { /* 可能不存在 */ } } });

const HERE = '900100****3301', THERE = '006-90020001****7702', FRIEND = '812-90030001****7703';
/** 帳單的一列，預設是台新帳戶轉出去。 */
const line = (/** @type {string} */ note, more = {}) => ({ acctSuffix: '3301', acctMasked: HERE, date: '2026-11-28', summary: '轉帳支取', direction: 'out', amount: 70_000, balance: null, note, ...more });
const statement = (/** @type {any[]} */ transactions, more = {}) => ({ bank: '台新', accounts: [], accountCurrency: { [HERE]: 'TWD' }, transactions, ...more });
const account = (/** @type {string} */ name, /** @type {any} */ accountNo, more = {}) => ({ id: name, name, type: 'cash', currency: 'TWD', balance: 7, accountNo, ...more });
/** 只登記了台新的帳本，先匯入這幾列。 @param {any[]} lines @returns {any} */
const ledger = (...lines) => {
  const db = { accounts: [account('台新 活存', '90010000003301')], transactions: [], learnedBank: {}, settings: {} };
  importBankTxToDb(db, statement(lines));
  return db;
};
const kinds = (/** @type {any} */ db) => db.transactions.map((/** @type {any} */ t) => [t.type, t.category, t.subcategory].join('・'));
const accts = (/** @type {any} */ db) => ownTransfers(db).map(q => q.acct);
/** 問的那幾題：另外有幾筆不動、每一筆多少錢、現在算成什麼。 */
const look = (/** @type {any} */ db) => ownTransfers(db).map(q => [q.kept, ...q.rows.map(row => `${row.amount}${row.kind && `・${row.kind}`}`)]);
/** 教他這一種歸哪一類：跟在網頁上改那一筆一樣，那一筆也改。 */
const teach = (/** @type {any} */ db, /** @type {any} */ t, /** @type {[string, string, string]} */ [type, category, subcategory]) => { Object.assign(t, { type, category, subcategory }); learnFromBankEdit(db, t); };
/** 只看得到規則，那一筆上沒有記的：很早以前改的。 */
const teachOld = (/** @type {any} */ db, /** @type {any} */ t, /** @type {[string, string, string]} */ to) => { teach(db, t, to); delete t.chosen; };
const LIVING = /** @type {[string, string, string]} */ (['expense', '生活', '其他生活雜支']), MOVED = /** @type {[string, string, string]} */ (['transfer', '內轉', '內轉出']);
const RENT = /** @type {[string, string, string]} */ (['expense', '居住', '房租']), NONE = /** @type {[string, string, string]} */ (['expense', '其他', '未分類']);
/** 再匯一份（日期不一樣，不會當成重複）。 */
const again = (/** @type {any} */ db, /** @type {string} */ note, more = {}) => { importBankTxToDb(db, statement([line(note, { date: '2026-12-28', ...more })])); return kinds(db).at(-1); };
const store = async (/** @type {any} */ db) => { await saveDb({ ...await getDb(), transferSubs: undefined, ...db }); };
/** 跟在網頁上改一筆一樣：改、教、看要不要再問其餘的。 */
const edit = (/** @type {any} */ db, /** @type {any} */ t, /** @type {[string, string, string]} */ to) => { const prev = { ...t }; teach(db, t, to); return ownAgain(db, t, prev); };
/** 帳戶刪掉（to 是空的）、或改了幾格，連同他說過的一起處理：跟在網頁上做一樣。 */
const change = (/** @type {any} */ db, /** @type {any} */ a, /** @type {any} */ to) => {
  const prev = { ...a };
  if (to) Object.assign(a, to); else db.accounts = db.accounts.filter((/** @type {any} */ x) => x !== a);
  forgetAsked(db, to && a, prev);
};
/** 登記了合庫、但沒有記下帳號，只能靠名字認它是哪一個（匯入時選過「已經算在裡面」）；轉過去的那一筆，他說過「是」。 */
const byName = () => {
  const db = ledger(line(THERE));
  importBankTxToDb(db, { ...statement([line('水費', { acctSuffix: '7702', acctMasked: '90020001****7702', amount: 70 })], { accountCurrency: { '90020001****7702': 'TWD' } }), bank: '合作金庫' });
  db.transactions[1].account = '合庫一筆';
  db.accounts.push(account('合庫一筆', undefined, { id: 'a2', askBank: '合作金庫' }));
  setOwnAnswer(db, THERE, true);
  return db;
};
/** 匯入合庫的對帳單，上面印著一個帳戶，有存期的是定存；給的是新建的那個帳戶。 */
const printed = (/** @type {any} */ db, /** @type {string} */ masked, /** @type {string} */ referenceDate, period = '') => {
  applyBalancesToDb(db, /** @type {any} */ ({ bank: '合作金庫', referenceDate, accounts: [{ label: period ? '定期存款' : '活期存款', kind: period ? 'time' : 'demand', period, suffix: '7702', masked, currency: 'TWD', balance: 70_000 }], accountCurrency: { [masked]: 'TWD' }, transactions: [] }));
  return db.accounts.at(-1);
};
/** 走網頁的那幾支：開一個伺服器，做完就關。 @param {(call:(method:string, path:string, body?:any) => Promise<{status:number, body:any}>) => Promise<void>} run */
const web = async (run) => {
  const server = express().use(express.json(), crudRoutes, statementRoutes).listen(0, '127.0.0.1');
  await new Promise(ready => server.once('listening', ready));
  try {
    await run(async (method, path, body) => { const r = await fetch(`http://127.0.0.1:${/** @type {any} */ (server.address()).port}/api${path}`, { method, headers: { 'content-type': 'application/json' }, body: body && JSON.stringify(body) }); return { status: r.status, body: await r.json() }; });
  } finally { server.close(); }
};
/** 帳單在星號後面印六碼：自己帳戶的，匯入時也認不出來。看得出有沒有照他說的。 */
const SIX = '812-900200**237702';

test('先匯入、後來才登記那個帳戶：以前轉過去、轉回來的都找得出來，新的在前面；別人的帳戶不在裡面', () => {
  const db = ledger(line(THERE, { date: '2026-10-28', amount: 7_000 }), line(`${THERE} 手續費15元`), line(THERE, { summary: 'CD轉入', direction: 'in', amount: 700, date: '2026-11-30' }), line(FRIEND, { amount: 270 }), line('房租', { amount: 27_000 }));
  assert.deepEqual(kinds(db), ['expense・其他・未分類', 'expense・其他・未分類', 'income・其他・其他收入', 'expense・其他・未分類', 'expense・其他・未分類'], '先確認：還沒登記，匯入時認不出來');
  assert.deepEqual(ownTransfers(db), []);
  db.accounts.push(account('合庫 活存', '90020001237702'));
  const seen = structuredClone(db), [q, ...rest] = ownTransfers(db), of = (/** @type {number} */ at) => db.transactions[at].id;
  assert.deepEqual(rest, []);
  assert.deepEqual(q, { acct: THERE, names: ['合庫 活存'], kept: 0, check: q.check, rows: [
    { id: of(2), date: '2026-11-30', summary: 'CD轉入', account: '台新 活存', out: false, amount: 700, moved: false, kind: '' },
    { id: of(1), date: '2026-11-28', summary: '轉帳支取', account: '台新 活存', out: true, amount: 70_000, moved: false, kind: '' },
    { id: of(0), date: '2026-10-28', summary: '轉帳支取', account: '台新 活存', out: true, amount: 7_000, moved: false, kind: '' }] });
  assert.deepEqual(db, seen, '只看，不改');
});

test('兩邊印的不一樣，也比得出是不是同一個；碰巧像的不算', () => {
  /** @type {[string, any, boolean, string][]} */ const cases = [
    [THERE, '90020001237702', true, '完整帳號'],
    [THERE, '7702', true, '只填末四碼'],
    [THERE, '006-90020001237702', true, '前面多了銀行代碼'],
    [THERE, '活存 9002-0001-237702', true, '前後寫了字、中間有橫線'],
    [THERE, '90020001****7702', true, '遮起來的'],
    [THERE, '99990001237702', true, '前面打錯：最後幾碼一樣就問'],
    ['812-900200**237702', '7702', true, '帳單在星號後面印了六碼'],
    ['812-900200**237702', '90020001237702', true, '帳單印六碼、登記的是完整的'],
    ['812-900200**237702', '90020001997702', false, '六碼裡面有不一樣的'],
    ['006-00090020****7702', '9002000***702', true, '自己這邊只看得到三碼，前面對得起來'],
    ['006-00090030****7702', '9002000***702', false, '只看得到三碼，前面對不起來'],
    ['006-90020001****702', '90020001237702', true, '帳單只印三碼，前面對得起來'], ['006-90020001****702', '006-90020001237702', true, '自己填的前面多了銀行代碼'], ['006-90020001****702', '00600090020001237702', true, '代碼後面還補了零'], ['00690020001****702', '90020001237702', true, '帳單印的前面多了銀行代碼，中間沒有橫線'],
    ['006-90020001****702', '006-90030001237702', false, '有銀行代碼的，前面對不起來'],
    [THERE, '702', false, '只填了三碼，前面看不到'], [THERE, '90020001****02', false, '自己這邊只看得到兩碼'], ['轉出 ****7702', '702', false, '兩邊都看不到前面，只有三碼一樣'],
    [THERE, '90020001237703', false, '末碼不一樣'], [THERE, '90020077020001', false, '那幾碼在中間，不在最後'],
    [THERE, '7702 停用', true, '號碼後面寫了字'], [THERE, '2 號帳戶 90020001237702', true, '前面的字裡也有號碼'], [THERE, '90020001237702 第 2 戶', true, '後面的字裡也有號碼'], [THERE, '9002-0001-2377-02', true, '橫線在最後幾碼中間'],
    [THERE, '沒有', false, '不是號碼'], [THERE, '', false, '沒填'], [THERE, undefined, false, '沒有這一格'],
    ['轉出 ****7702', '90020001237702', true, '帳單只印了最後幾碼'], ['轉出 *7702', '90020001237702', true, '只印一顆星號'],
    ['90020001**** 7702', '90020001237702', true, '星號後面空一格'],
    ['006-9002000*702', '90020001237702', true, '只印一顆星號、後三碼（合庫）'], ['006-9002000***702', '9002000702', true, '登記的只有十碼：整串都看得到'], ['006-9002000***702', '900200702', false, '登記的只有九碼：那是最後九碼，前面看不到'], ['9002000* 702', '90020001237702', true, '一顆星號、後三碼，中間空一格'], ['006-9003000*702', '90020001237702', false, '一顆星號、後三碼，前面對不起來'], ['9002*702', '90020001237702', true, '後三碼，前面剛好四碼'], ['900*702', '90020001237702', false, '一顆星號、後三碼，前面也只有三碼'],
    ['轉出 ****702', '90020001237702', false, '只印了三碼，前面看不到'], ['轉出 *702', '90020001237702', false, '只印了三碼，前面看不到，星號也只有一顆'], ['900***702', '90020001237702', false, '只印了三碼，前面也只有三碼'], ['90020001****02', '90020001237702', false, '只印了兩碼'], ['轉出 90020001237702', '90020001237702', false, '整串都印出來、沒有遮的，不當成帳號'],
    ['訂單 20261128*123 轉出 ****7702', '90020001237702', true, '前面另有一串編號，遮起來以後印了三碼'], ['訂單 20261128**123 轉出 ****7702', '90020001237702', true, '編號有兩顆星號'], ['0912-345*678 轉出 *7702', '90020001237702', true, '前面是電話'], ['會員 *1234 轉出 90020001****7702', '90020001237702', true, '前面另有四碼的，看得到前段的才是帳號'], ['0912-345*67 轉出 9002000*702', '90020001237702', true, '電話只剩兩碼，帳號印後三碼'],
    ['轉出 9002-0001*702', '90020001237702', true, '只印後三碼的，前面有橫線'],
    // 備註裡有好幾串的，拿最像帳號的
    ['2*100 轉出 006-90020001***702', '90020001237702', true, '前面另有算式，兩串都是後三碼'], ['3*500 轉出 006-9002000*702', '90020001237702', true, '前面另有算式，帳號也只有一顆星號'], ['006-9002000***702 2*5000 生活費', '90020001237702', true, '後面另有算式，印到四碼'],
    ['006-9002000*702 訂單 20261128****1234', '90020001237702', true, '有銀行代碼的才是帳號，別的地方都比較不像也一樣'], ['訂單 20261128****1234 轉出 006-****7702', '90020001237702', true, '銀行代碼後面整段遮起來的也算有代碼'], ['會員 *1234 轉出 9002000***702', '90020001237702', true, '星號有兩顆的才是帳號，只印後三碼也一樣'],
    ['會員 ****1234 轉出 90020001****7702', '90020001237702', true, '前面看得到四碼的才是帳號'], ['會員 ****123 轉出 90020001*7702', '90020001237702', true, '只印三碼、前面看不到的，配不到帳戶'], ['812-9***123 轉出 90020001*7702', '90020001237702', true, '有銀行代碼，前面只看得到一碼的也是'], ['編號 0000123***456 轉出 90020001*7702', '90020001237702', true, '前面補的零不算'], ['90020001****7702 訂單 20261128****1234', '90020001237702', true, '一樣像的，拿前面那一串'],
    ['王** 9002000***702', '90020001237702', true, '前面是遮起來的名字，空一格才是帳號'], ['會員 *1234 轉出 9002000**702', '90020001237702', true, '星號剛好兩顆'], ['006-9002***702', '90020001237702', true, '銀行代碼後面剛好看得到四碼'],
  ];
  for (const [theirs, mine, same, why] of cases) {
    const db = ledger(line(theirs));
    db.accounts.push(account('合庫 活存', mine));
    assert.equal(accts(db).length, same ? 1 : 0, why);
  }
  const busy = ledger(line('0912-345*** 006-9002000***702'));
  busy.accounts.push(account('合庫 活存', '90020001237702'));
  assert.deepEqual(accts(busy), ['006-9002000***702'], '前面是遮起來的電話，銀行代碼也還在');
});

test('只拿現金帳戶來比；同一個帳號底下有定存的，說的是活存那一個；兩個帳戶都像就都寫', () => {
  const db = ledger(line(THERE)), mine = db.accounts;
  const names = (/** @type {any[]} */ ...more) => { db.accounts = [...mine, ...more]; return ownTransfers(db).map(q => q.names); };
  assert.deepEqual(names(account('合庫 房貸', '90020001237702', { type: 'liability' })), []);
  assert.deepEqual(names(account('合庫 外幣', '90020001237702', { currency: 'USD' })), [['合庫 外幣']]);
  assert.deepEqual(names(account('合庫 活存', '90020001237702', { type: undefined })), [['合庫 活存']], '沒寫種類的當現金，跟別的地方一樣');
  assert.deepEqual(names(account('合庫 定存', '90020001237702', { cdKey: 'k1' }), account('合庫 活存', '90020001237702'), account('合庫 定存 2', '90020001237702', { cdKey: 'k2' })), [['合庫 活存']]);
  assert.deepEqual(names(account('合庫 定存', '90020001237702', { cdKey: 'k1' })), [['合庫 定存']]);
  // 看不出跟活存是同一個帳號的定存，也要說：只說活存的話，答了「不是」，就再也不會問到它
  const saving = (/** @type {string} */ no) => account('合庫 定存', no, { cdKey: 'k1' });
  for (const [mine, no, both, why] of /** @type {[string, string, boolean, string][]} */ ([['90020001237702', '90050001237702', true, '前面不一樣'], ['90020001237702', '90050001****7702', true, '前面不一樣，定存是遮起來的'], ['90020001237702', '90020001557702', true, '中間不一樣'], ['90020001237702', '90025001****7702', true, '第五碼才不一樣'], ['9002000***702', '9002500***702', true, '都只印後三碼，第五碼才不一樣'], ['900200**237702', '900200**557702', true, '都遮起來，看得到的那幾碼不一樣'],
    ['90020001237702', '90020001****7702', false, '看得到的都一樣'], ['7702', '90020001****7702', true, '活存只填了末四碼，比不出來'], ['001237702', '90020001****7702', true, '活存只填了末九碼，比不出來'], ['8001237702', '90020001****7702', true, '十碼的是整個帳號，前面不一樣'], ['9002007702', '900200****7702', false, '十碼的是整個帳號，前面一樣'], ['900207702', '90020****7702', true, '活存只填了末九碼：剛好跟定存的前面一樣，也比不出來'], ['006-90020001237702', '90020001****7702', false, '活存多填了銀行代碼'], ['90020001237702', '00690020001****7702', false, '定存連著銀行代碼'], ['0090020001237702', '90020001****7702', false, '前面補了零'],
    ['90020001****7702', '90020001237702', false, '活存是遮起來的'], ['9002****7702', '90020001****7702', false, '前面剛好看得到四碼'], ['900****7702', '90020001****7702', true, '前面只看得到三碼，比不出來'], ['90020001****7702', '900****7702', true, '定存的前面只看得到三碼'],
    ['006-0001****7702', '18889999****7702', true, '前面補的零拿掉，只剩一碼'], ['0000****7702', '90020001****7702', true, '前面都是零'], ['90020001****7702', '824-0000****7702', true, '定存的前面都是零'], ['288810****7702', '810999****7702', true, '拿掉三碼，只剩三碼'], ['9000****7702', '12345678****7702', true, '拿掉三碼，只剩一個零']])) assert.deepEqual(names(account('合庫 活存', mine), saving(no)), [both ? ['合庫 活存', '合庫 定存'] : ['合庫 活存']], why);
  // 記著是哪一家的，不同家就是另一個帳戶；同一家印得一字不差的，前面看不到也是同一個
  for (const [mine, bank, no, both, why] of /** @type {[string, string|undefined, string, boolean, string][]} */ ([['90020001****7702', '玉山', '90020001****7702', true, '不同家的，印得一樣也是另一個'], ['90020001****7702', '合作金庫銀行', '90020001237702', false, '同一家，名字寫得不一樣'], ['90020001****7702', undefined, '90020001****7702', false, '活存是自己登記的，沒有記哪一家'],
    ['****7702', '合作金庫', '****7702', false, '同一家，都只印最後幾碼'], ['****7702', '玉山', '****7702', true, '不同家，都只印最後幾碼'], ['****7702', undefined, '****7702', true, '沒有記哪一家，都只看得到最後幾碼']])) assert.deepEqual(names(account('活存', mine, { bank }), account('定存', no, { cdKey: 'k1', bank: '合作金庫' })), [both ? ['活存', '定存'] : ['活存']], why);
  assert.deepEqual(names(account('合庫 活存', '90020001237702', { bank: '合作金庫' }), saving('90020001****7702')), [['合庫 活存']], '定存沒有記是哪一家的，只看帳號');
  assert.deepEqual(names(account('合庫 活存', '90020001237702'), account('合庫 另一個', '90050001237702'), saving('90050001****7702')), [['合庫 活存', '合庫 另一個']], '有兩個活存，定存是其中一個底下的');
  for (const [askBank, both] of /** @type {[string, boolean][]} */ ([['玉山', true], ['合作金庫', false]])) assert.equal(names(account('合庫 活存', '90020001237702', { askBank }), account('合庫 定存', '90020001****7702', { cdKey: 'k1', bank: '合作金庫' }))[0].length, both ? 2 : 1, `匯入時選過「已經算在裡面」的，看那時候是哪一家：${askBank}`);
  assert.deepEqual(names(account('合庫 活存', '90020001237702'), account('舊帳戶', '7702'), account('舊帳戶', '237702')), [['合庫 活存', '舊帳戶']]);
});

test('帳戶上沒有記下帳號、匯入時選了「已經算在裡面」的，從它的銀行交易認得是自己的；別的帳戶名一樣的不算', () => {
  const db = ledger(line(THERE));
  importBankTxToDb(db, { ...statement([line('水費', { acctSuffix: '7702', acctMasked: '90020001****7702', amount: 70 })], { accountCurrency: { '90020001****7702': 'TWD' } }), bank: '合作金庫' });
  const its = db.transactions.at(-1);
  its.account = '合庫一筆';
  db.accounts.push(account('合庫一筆', undefined));
  assert.deepEqual(accts(db), []);
  db.accounts.at(-1).askBank = '合作金庫';
  assert.deepEqual(ownTransfers(db).map(q => q.names), [['合庫一筆']]);
  // 同一個帳號匯了兩次、各選了一個這種帳戶：兩個都寫
  db.transactions.push({ ...its, id: 'more', account: '合庫二筆' });
  db.accounts.push(account('合庫二筆', undefined, { askBank: '合作金庫' }));
  assert.deepEqual(ownTransfers(db).map(q => q.names), [['合庫一筆', '合庫二筆']]);
  // 反過來也一樣：合庫轉到台新，靠名字認的是台新那一個（兩家去重的那一串，帳號寫在不同的位置）
  const back = ledger(line('水費', { amount: 70 })), its2 = back.transactions[0];
  back.accounts = [];
  importBankTxToDb(back, { ...statement([line('812-900100****3301', { acctSuffix: '7702', acctMasked: '90020001****7702' })], { accountCurrency: { '90020001****7702': 'TWD' } }), bank: '合作金庫' });
  its2.account = '台新一筆';
  back.accounts.push(account('台新一筆', undefined, { askBank: '台新' }));
  assert.deepEqual(ownTransfers(back).map(q => [q.names, q.rows.map(row => row.out)]), [[['台新一筆'], [true]]]);
  delete back.transactions[1].dir;
  assert.equal(ownTransfers(back)[0].rows[0].out, true, '以前匯入的沒有記下方向，從去重的那一串看');
});

test('靠名字認的帳戶，很早匯入的交易只記了最後幾碼、沒有星號：當成最後幾碼看，不當成整串。他說過的「是」，跟寫了星號的一樣留著', () => {
  const to = '812-900300****702', sent = (/** @type {string} */ date) => ({ ...statement([line(to, { date, acctSuffix: '7702', acctMasked: '90020001****7702', amount: 47_000 })], { accountCurrency: { '90020001****7702': 'TWD' } }), bank: '合作金庫' });
  /** 帳本裡那幾筆舊交易的 `bankRef` 前半段（寫法、帳號）是這樣的時候。 @param {string[]} refs */
  const after = (...refs) => {
    const old = refs.map((ref, i) => ({ id: `old${i}`, source: 'bank', date: '2026-07-01', type: 'expense', amount: 70, category: '居住', subcategory: '水電瓦斯', account: '台新一筆', bankRef: `${ref}|2026-07-01|out|70||水費|` }));
    const db = /** @type {any} */ ({ accounts: [account('合庫 活存', '90020001237702'), account('收款的', '900300000702'), account('台新一筆', undefined, { askBank: '台新' })], transactions: old, learnedBank: {}, settings: {} });
    importBankTxToDb(db, sent('2026-11-28'));
    const names = ownTransfers(db).map(q => q.names);
    setOwnAnswer(db, to, true);
    change(db, db.accounts[1], { type: 'invest' });
    importBankTxToDb(db, sent('2026-12-28'));
    return { names, said: ownAnswer(db, to), last: kinds(db).at(-1) };
  };
  const starred = after('bank|****9002007702');
  assert.deepEqual(starred, { names: [['收款的']], said: true, last: 'transfer・內轉・內轉出' }, '前提：寫了星號的是這樣');
  assert.deepEqual(after('bank|9002007702'), starred);
  // 新的交易記了整串、數字剛好一樣的，兩個都留著比，跟先後沒有關係
  for (const refs of [['bank|9002007702', 'bank2|台新|9002007702'], ['bank2|台新|9002007702', 'bank|9002007702']]) assert.deepEqual(after(...refs), starred, refs[0]);
  // 前面看得到、對不起來的，才不是同一個：收款的那一戶改成投資之後，沒有一個帳戶像這個號碼了
  for (const ref of ['bank|900200****7702', 'bank2|合作金庫|900200007702', 'bank2|006|900200007702']) assert.deepEqual(after(ref), { names: [['收款的']], said: null, last: 'expense・其他・未分類' }, ref);
});

test('靠名字認的帳戶，很早匯入的交易只記了最後幾碼：他說過「不是」，之後同一家銀行又多一個末幾碼一樣的，照樣問新的那一個；對帳單印得一字不差的才算同一個', () => {
  const then = (/** @type {string} */ ref, /** @type {string} */ made) => {
    const db = ledger(line(THERE)), old = { id: 'old', source: 'bank', date: '2026-07-01', type: 'expense', amount: 70, category: '居住', subcategory: '水電瓦斯', account: '合庫一筆', bankRef: `${ref}|2026-07-01|out|70||水費|` };
    db.accounts.push(account('合庫一筆', undefined, { askBank: '合作金庫' })); db.transactions.push(old);
    assert.deepEqual(ownTransfers(db).map(q => q.names), [['合庫一筆']], '前提');
    setOwnAnswer(db, THERE, false);
    db.accounts.push(account('新開的', made, { bank: '合作金庫' }));
    return ownTransfers(db).map(q => q.names);
  };
  for (const made of ['*7702', '**7702', '****7702', '90020001****7702']) assert.deepEqual(then('bank|7702', made), [['新開的']], made);
  assert.deepEqual([then('bank|****7702', '****7702'), then('bank|7702', '7702')], [[], []], '一字不差');
});

test('靠名字認的帳戶，很早匯入的交易只記了最後十碼：前四碼剛好對得上的照樣問，新的交易也記了一樣的數字、先後不同，都一樣', () => {
  for (const refs of [['bank|9002007702'], ['bank2|台新|9002007702', 'bank|9002007702'], ['bank|9002007702', 'bank2|台新|9002007702']]) {
    const db = ledger(line('812-900200****702'));
    db.accounts.push(account('台新一筆', undefined, { askBank: '台新' }));
    db.transactions.push(...refs.map((ref, i) => ({ id: `old${i}`, source: 'bank', date: '2026-07-01', type: 'expense', amount: 70, category: '居住', subcategory: '水電瓦斯', account: '台新一筆', bankRef: `${ref}|2026-07-01|out|70||水費|` })));
    assert.deepEqual(ownTransfers(db).map(q => q.names), [['台新一筆']], refs.join('、'));
  }
});

test('登記的帳號後面寫了備註的，匯入之後才加上去也照樣問、說過的「是」留著；最後幾碼遮住的看不到末碼，不問', () => {
  const to = '006-90030001****0363', asks = (/** @type {string} */ typed) => { const db = ledger(line(to)); db.accounts.push(account('合成第三戶', typed)); return ownTransfers(db).map(q => q.names); };
  for (const typed of ['900300010363 – 1', '900300010363 — 2026', '900300010363 ●●主戶', '900300010363 xx主戶', '9003000****0363 – 1']) {
    assert.deepEqual(asks(typed), [['合成第三戶']], typed);
    const db = ledger(line(to));
    db.accounts.push(account('合成第三戶', '900300010363'));
    setOwnAnswer(db, to, true);
    change(db, db.accounts.at(-1), { accountNo: typed });
    assert.equal(ownAnswer(db, to), true, typed);
  }
  for (const typed of ['9003****0363****', '****0363****', '9003****363****', '9003****0363xxxx', '9003****0363●●●●', '90030363****']) assert.deepEqual(asks(typed), [], typed);
});

test('靠名字認的帳戶，很早匯入的交易只記了最後幾碼：看不出同一家銀行的定存跟它是不是同一個帳號，兩個都說出來', () => {
  const by = (/** @type {string} */ name, more = {}) => account(name, undefined, { askBank: '合作金庫', ...more }), seen = (/** @type {string} */ name, more = {}) => account(name, '90020****7702', { bank: '合作金庫', ...more });
  const names = (/** @type {any[]} */ accounts, /** @type {string} */ booked, /** @type {string} */ ref) => {
    const db = ledger(line(THERE));
    db.accounts.push(...accounts); db.transactions.push({ id: 'old', source: 'bank', date: '2026-07-01', type: 'expense', amount: 70, category: '居住', subcategory: '水電瓦斯', account: booked, bankRef: `${ref}|2026-07-01|out|70||水費|` });
    return ownTransfers(db).map(q => q.names);
  };
  for (const [accounts, booked] of /** @type {[any[], string][]} */ ([[[by('合庫活存'), seen('合庫定存', { cdKey: 'k' })], '合庫活存'], [[seen('合庫活存'), by('合庫定存', { cdKey: 'k' })], '合庫定存']])) {
    assert.deepEqual(names(accounts, booked, 'bank2|合作金庫|9002000177702').flat(), ['合庫活存'], '前提：記的是整串的，看得出是同一個帳號，只說活存');
    assert.deepEqual(names(accounts, booked, 'bank|9002007702').flat().sort(), ['合庫定存', '合庫活存'].sort(), booked);
  }
});

test('靠名字認的帳戶，名稱存成數字、清單的（改過的備份），跟寫成字的是同一個；兩邊都沒有名稱、存成物件的，不拿來認', () => {
  const asked = (/** @type {any} */ name, /** @type {any} */ booked) => {
    const db = byName();   // 先是一般的名字，再換成要試的那一種
    db.learnedBank = {};
    assert.deepEqual(ownTransfers(db).map(q => q.names), [['合庫一筆']]);
    db.accounts[1].name = name;
    db.transactions[1].account = booked;
    return ownTransfers(db).map(q => q.names);
  };
  for (const [name, booked] of [[7, '7'], ['7', 7], [['7'], '7']]) assert.deepEqual(asked(name, booked), [['7']], JSON.stringify([name, booked]));
  for (const [name, booked] of [[undefined, undefined], [null, null], [undefined, null], [{}, '[object Object]']]) assert.deepEqual(asked(name, booked), [], JSON.stringify([name, booked]));
});

test('靠名字認的帳戶是哪個帳號，只看從對帳單匯進來的交易；手動記的、信用卡費的帶著銀行編號（改過的備份才會有）不算：不拿來問，也不會讓他說過的「是」一直算下去、少算支出', () => web(async call => {
  const next = async () => /** @type {any} */ (statement([line(THERE, { date: '2026-12-28' }), line('薪水', { date: '2026-12-28', summary: '薪資', direction: 'in', amount: 77_000 })], { referenceDate: '2026-12-31' }));
  for (const name of ['合庫一筆', 7]) for (const [why, more, its] of /** @type {[string, any, boolean][]} */ ([
    ['從對帳單匯進來的', { source: 'bank', ledger: 'cashflow' }, true], ['手動記的', { source: 'manual', ledger: 'cashflow' }, false], ['信用卡費的', { source: 'bank', ledger: 'card' }, false]])) {
    const db = byName(), where = `${why}，帳戶名 ${JSON.stringify(name)}`, asked = async () => /** @type {any[]} */ ((await call('GET', '/own-transfers')).body);
    db.learnedBank = {};
    db.accounts[1].name = name;
    Object.assign(db.transactions[1], { account: String(name), ...more });
    await store(db);
    assert.deepEqual((await asked()).map(q => q.names), its ? [[String(name)]] : [], where);
    // 登記真的收到那筆錢的帳戶、說「是」，再把它改成不是現金的：還像它的，只剩靠名字認的那一個
    const { id } = (await call('POST', '/accounts', { ...account('合庫 活存', '90020001237702'), id: undefined })).body;
    assert.equal((await call('POST', '/own-transfers/answer', { answers: (await asked()).map(q => ({ ...q, own: true })) })).body.moved, 1, where);
    assert.equal((await call('PUT', `/accounts/${id}`, { type: 'other' })).status, 200, where);
    assert.equal(ownAnswer(await getDb(), THERE), its || null, where);
    await applyBankStatement('QUFBQQ==', undefined, next);
    const { expense, net } = cashflowMonthSummary((await getDb()).transactions, '2026-12');
    assert.deepEqual([expense, net], its ? [0, 77_000] : [70_000, 7_000], where);
  }
}));

test('照帳單上的字分好的也列出來，寫著現在算成什麼；他教過這一種的不列，只說另外有幾筆', () => {
  const db = ledger(line(THERE, { amount: 1 }), line(`${THERE} 房貸`, { amount: 2 }), line(THERE, { amount: 3, summary: '網銀轉帳' }), line(THERE, { amount: 4, summary: '利息', direction: 'in' }), line(`${THERE} 卡費`, { amount: 5 }));
  db.accounts.push(account('合庫 活存', '90020001237702'));
  const all = [0, '1', '2・居住・房貸', '3', '4・被動・利息', '5・繳信用卡費'], net = db.transactions[2];
  assert.deepEqual(look(db), [all]);
  // 「其他」底下自己分的、別的大類別底下剛好也叫「未分類」「其他收入」的，都算分過
  for (const [at, ...to] of /** @type {[number, string, string, string][]} */ ([[2, ...LIVING], [2, 'expense', '其他', '紅包'], [2, 'expense', '生活', '未分類'], [3, 'income', '其他', '紅包'], [3, 'income', '工作', '其他收入']])) {
    const t = db.transactions[at], was = { ...t };
    teachOld(db, t, to);
    assert.deepEqual(look(db), [[1, ...all.slice(1).filter(row => !String(row).startsWith(`${t.amount}`))]], to.join('・'));
    Object.assign(t, was); db.learnedBank = {};
  }
  teachOld(db, net, LIVING);
  net.subcategory = '未分類'; net.category = '其他';
  assert.deepEqual(look(db), [all], '教過之後，以前那幾筆還沒分類的：照樣問');
  Object.assign(net, { category: '生活', subcategory: '其他生活雜支' });
  delete db.learnedBank[net.bankKey];
  assert.deepEqual(look(db)[0][3], '3・生活・其他生活雜支', '看不出是不是他分的：列出來，寫著現在算成什麼，由他選');
  net.subcategory = '';
  assert.deepEqual(look(db)[0][3], '3・生活');
  // 那一筆上沒有記的，才看規則
  delete db.transactions[1].chosen;
  for (const [[type, category, subcategory], why] of /** @type {[[string, string, string], string][]} */ ([[NONE, '教的是「未分類」'], [MOVED, '教的是另一邊的，這一筆沒有跟著改']])) {
    db.learnedBank[db.transactions[1].bankKey] = { type, category, subcategory };
    assert.equal(look(db)[0][2], '2・居住・房貸', `${why}：不算分過`);
  }
  const next = ledger(line(THERE, { amount: 1 }), line(THERE, { amount: 2, summary: '網銀轉帳' }));
  teach(next, next.transactions[0], RENT);
  assert.equal(again(next, THERE, { amount: 3 }), RENT.join('・'));
  next.accounts.push(account('合庫 活存', '90020001237702'));
  assert.deepEqual(look(next), [[2, '2']], '教過以後才匯進來的同一種，是照他教的分的，也不列');
});

test('自己記的帳、帳單沒印對方帳號的、手續費、劃撥、說過「是」的，都不問；壞掉的列跳過', () => {
  const db = ledger(line(THERE), line('房租'), line(THERE, { summary: '跨轉手續費', amount: 15 }), line(THERE, { summary: '手續費退還', amount: 16, direction: 'in' }));
  db.accounts.push(account('合庫 活存', '90020001237702'));
  const ask = () => ownTransfers(db).flatMap(q => q.rows.map(row => row.id)), [t] = db.transactions;
  assert.deepEqual(ask(), [t.id]);
  for (const change of [{ source: 'manual' }, { bankNote: '薪水存過去' }, { bankSummary: '劃撥' }, { bankSummary: '跨轉手續費' }]) {
    const kept = { ...t };
    Object.assign(t, change);
    assert.deepEqual(ask(), [], JSON.stringify(change));
    Object.assign(t, kept);
  }
  assert.deepEqual(ask(), [t.id], '改回來又問：上面每一種都是那一格擋下來的');
  db.transactions.push(/** @type {any} */ (null));
  assert.deepEqual(ask(), [t.id], '總覽打得開');
  setOwnAnswer(db, THERE, true);
  assert.deepEqual(ask(), []);
});

test('好幾題：錢多的先問；同一個帳號星號印得不一樣多、少印了銀行代碼，還是同一題；看不出是哪一家的，不混在一起', () => {
  const db = ledger(line(FRIEND, { amount: 7_000 }), line(THERE, { amount: 4_000 }), line(THERE.replace('****', '******'), { amount: 3_000 }), line(THERE.replace('****', '*'), { amount: 500 }), line(THERE.slice(4), { amount: 2_000 }), line('012-****7702', { amount: 17_000 }), line('013-****7702', { amount: 6 }), line('90020001**** 7702', { amount: 1_000 }));
  db.accounts.push(account('合庫 活存', '7702'), account('玉山 活存', '7703'));
  assert.deepEqual(ownTransfers(db).map(q => [q.acct, q.rows.length]), [['012-****7702', 1], [THERE, 5], [FRIEND, 1], ['013-****7702', 1]]);
  assert.match(String(buildSummary(/** @type {any} */ ({ ...db, subscriptions: [], insurance: [], cards: [], holdings: [] })).reminders.find(r => r.key === 'own-transfers')?.title), /有 8 筆錢/, '每一題加起來');
  assert.equal(again(db, FRIEND), 'transfer・內轉・內轉出');
  assert.deepEqual(ownTransfers(db).slice(1, 3).map(q => q.acct), [THERE, FRIEND], '已經算成內轉的 70,000 不算：比的是還沒認出來的錢');
});

test('程式自己算成內轉的，排在後面一起給他看；只剩那幾筆就不主動問。他自己教過「這一種是內轉」的、手續費、劃撥，都不在裡面', () => {
  const db = ledger(line(THERE, { amount: 7 }));
  db.accounts.push(account('合庫 活存', '90020001237702'));
  importBankTxToDb(db, statement([line(THERE, { amount: 1, date: '2026-12-01' }), line(THERE, { amount: 2, date: '2026-12-02', direction: 'in' }), line(THERE, { amount: 3, summary: '網銀轉帳' }), line(`${THERE} 劃撥`, { amount: 4 }), line(THERE, { amount: 5, summary: '跨轉手續費' })]));
  assert.deepEqual(kinds(db).map((/** @type {string} */ k) => k.split('・')[0]), ['expense', 'transfer', 'transfer', 'transfer', 'transfer', 'expense'], '先確認：登記以後匯入的，認得出來');
  const seen = () => ownTransfers(db).map(q => [q.kept, ...q.rows.map(row => [row.amount, row.out, row.moved, row.kind])]);
  assert.deepEqual(seen(), [[0, [7, true, false, ''], [2, false, true, '內轉'], [1, true, true, '內轉'], [3, true, true, '內轉']]]);
  delete db.transactions[1].dir;
  assert.deepEqual(seen()[0][3], [1, true, true, '內轉'], '以前匯入的沒有記下方向，從去重的那一串看');
  teachOld(db, db.transactions[3], MOVED);
  assert.deepEqual(look(db), [[1, '7', '2・內轉', '1・內轉']]);
  for (const key of ['bankKey', 'bankSummary', 'bankNote']) delete db.transactions[3][key];
  assert.deepEqual(look(db), [[1, '7', '2・內轉', '1・內轉']], '很早匯入的沒有記下是哪一種，從帳單上的字算');
  db.learnedBank = {}; db.transactions[3].note = '媽媽・生活費';
  teachOld(db, db.transactions[3], MOVED);
  assert.deepEqual(look(db), [[1, '7', '2・內轉', '1・內轉']], '教的時候也一樣，不看他改過的說明');
  teach(db, db.transactions[0], LIVING);
  assert.deepEqual(ownTransfers(db), []);
});

test('選「是」：那幾筆改成內轉、一次性的記號拿掉，其餘的字和金額不動；選「不是」：一個字都不動。兩種都不再問，沒選的下次再問', async () => {
  const db = ledger(line(THERE), line(THERE, { summary: 'CD轉入', direction: 'in', amount: 700 }), line(FRIEND, { amount: 270 }), line('805-90040001****7704', { amount: 27 }), line('房租', { amount: 27_000 }));
  db.accounts.push(account('合庫 活存', '7702'), account('玉山 活存', '7703'), account('遠東 活存', '7704'));
  db.transferSubs = [{ label: '匯出', role: 'out' }, { label: '匯入', role: 'in' }, { label: '交割', role: 'settle' }];
  db.transactions[0].oneOff = true;
  await store(db);
  const before = (await getDb()).transactions, [mine, friend, later] = await listOwnTransfers();
  assert.deepEqual([mine.acct, friend.acct, later.rows.length], [THERE, FRIEND, 1]);
  assert.deepEqual(await answerOwnTransfers([{ ...mine, own: true }, { ...friend, own: false }]), { moved: 2, back: 0 });
  const now = await getDb();
  assert.deepEqual(now.transactions, [
    { ...before[0], type: 'transfer', category: '內轉', subcategory: '匯出', oneOff: false },
    { ...before[1], type: 'transfer', category: '內轉', subcategory: '匯入' }, before[2], before[3], before[4]]);
  assert.deepEqual(await listOwnTransfers(), [later]);
  assert.deepEqual((await listLearnedBank()).map(r => [r.summary, r.counterparty, r.type]), [['登記的帳戶', '90020001****7702', 'transfer'], ['不是登記的帳戶', '90030001****7703', 'expense']], '設定頁的「銀行收支學習」看得到');
  await deleteLearnedBank(' 不是登記的帳戶|#90030001****7703');
  assert.deepEqual((await listOwnTransfers()).map(q => q.acct), [FRIEND, later.acct], '在設定頁刪掉，就會再問');
});

test('選「不是」：程式自己算成內轉的那幾筆，跟重新匯入一樣再分一次：他教過類別的照他教的，其餘照帳單上的字', async () => {
  const db = ledger(line(FRIEND));
  db.accounts.push(account('合庫 活存', '7703'));
  importBankTxToDb(db, statement([line(FRIEND, { amount: 1 }), line(FRIEND, { amount: 2, direction: 'in' }), line(`${FRIEND} 房貸`, { amount: 3 }), line(FRIEND, { amount: 4, summary: '網銀轉帳' }), line('房租')]));
  assert.deepEqual(kinds(db).slice(1), ['transfer・內轉・內轉出', 'transfer・內轉・內轉入', 'transfer・內轉・內轉出', 'transfer・內轉・內轉出', 'expense・其他・未分類'], '先確認：末四碼剛好一樣，匯入時都算成內轉');
  db.learnedBank[db.transactions[4].bankKey] = { type: 'expense', category: '養育', subcategory: '贍養費' };
  for (const t of db.transactions) for (const key of ['dir', 'bankKey', 'bankSummary', 'bankNote']) delete t[key];   // 很早匯入的只剩去重的那一串
  await store(db);
  const [q] = await listOwnTransfers();
  assert.equal(q.rows.length, 5);
  assert.deepEqual(await answerOwnTransfers([{ ...q, own: false }]), { moved: 0, back: 4 });
  assert.deepEqual(kinds(await getDb()), ['expense・其他・未分類', 'expense・其他・未分類', 'income・其他・其他收入', 'expense・居住・房貸', 'expense・養育・贍養費', 'expense・其他・未分類']);
  assert.deepEqual(await listOwnTransfers(), []);
});

test('「不是」說的是那時候問的那幾個帳戶：之後又登記一個最後幾碼也一樣的，再問一次，問的是新的那一個；改名不算新的', async () => {
  const db = ledger(line(THERE));
  db.accounts.push(account('合庫 活存', '99990001237702', { id: 'a2' }));
  await store(db);
  const say = async (/** @type {boolean} */ own) => answerOwnTransfers((await listOwnTransfers()).map(q => ({ ...q, own })));
  await say(false);
  const later = await getDb();
  later.accounts[1].name = '合庫 舊的';
  assert.deepEqual(ownTransfers(later), []);
  assert.equal(again(later, THERE), 'expense・其他・未分類');
  later.accounts.push(account('合庫 新的', '90020001237702', { id: 'a3' }));
  assert.deepEqual(ownTransfers(later).map(q => [q.names, q.rows.length]), [[['合庫 新的'], 2]]);
  assert.equal(again(later, THERE, { amount: 1 }), 'expense・其他・未分類', '新的那一個還沒答：照他說過的，不自己改成內轉');
  assert.deepEqual(look(later), [[0, '70000', '1', '70000']], '也在那一題裡');
  await saveDb(later);
  await say(false);
  const done = await getDb();
  assert.deepEqual([ownTransfers(done), again(done, THERE, { amount: 2 })], [[], 'expense・其他・未分類'], '兩個都說過不是，就不再問');
});

test('說過「不是」的裡面有定存：每續存一次，匯入就建一個新的帳戶，同一家銀行、帳號印得一樣的不再問，到期的那一張刪掉了也一樣；別家的、自己登記的、印得不一樣的，照樣問', () => {
  const NO = '90050001****7702', db = ledger(line(THERE));
  const deposit = (/** @type {string} */ ref, /** @type {string} */ period, masked = NO) => printed(db, masked, ref, period);
  const asks = () => ownTransfers(db).map(q => q.names), first = deposit('2026-10-31', '2026/10/01~2026/11/01');
  assert.deepEqual(asks(), [[first.name]]);
  setOwnAnswer(db, THERE, false);
  const second = deposit('2026-11-30', '2026/11/01~2026/12/01');
  assert.deepEqual([db.accounts.length, first.accountNo, second.accountNo], [3, NO, NO], '先確認：續存的是新的帳戶，帳號印得一樣');
  assert.deepEqual(asks(), []);
  change(db, first, null);
  assert.deepEqual(asks(), []);
  deposit('2026-12-31', '2026/12/01~2027/01/01');
  assert.deepEqual([db.accounts.length, asks()], [3, []], '說「不是」的時候的那一張已經不在了，接著續存的也不再問');
  for (const other of [account('別家的', NO, { bank: '玉山' }), account('自己登記的', NO)]) {
    db.accounts.push(other);
    assert.deepEqual(asks(), [[other.name]]);
    change(db, other, null);
  }
  for (const masked of ['90050****7702', '90050001*****7702']) {
    const next = deposit('2027-01-31', '2027/01/01~2027/02/01', masked);
    assert.deepEqual(asks(), [[next.name]], `帳號印得不一樣的，差一顆星號也算：${masked}`);
    change(db, next, null);
  }
});

test('說過「不是」的那一個刪掉了、改了帳號：還沒答的另一個照樣問；續存的那一張、問過的別的帳戶不再問', () => {
  for (const to of [null, { accountNo: '90050001237799' }]) {
    const db = ledger(line(THERE)), typo = account('合庫（打錯的）', '99990001237702');
    db.accounts.push(typo);
    setOwnAnswer(db, THERE, false);
    db.accounts.push(account('合庫 活存', '90020001237702'));
    change(db, typo, to);
    assert.deepEqual(ownTransfers(db).map(q => q.names), [['合庫 活存']]);
    const both = ledger(line(THERE));
    both.accounts.push(account('合庫（打錯的）', '99990001237702'));
    const old = printed(both, '90050001****7702', '2026-10-31', '2026/10/01~2026/11/01');
    setOwnAnswer(both, THERE, false);
    printed(both, '90050001****7702', '2026-11-30', '2026/11/01~2026/12/01');
    change(both, old, to);
    assert.deepEqual([both.accounts.length, ownTransfers(both)], [to ? 4 : 3, []]);
  }
});

test('說過「不是」的是活存：之後匯入的定存，看得出在它底下的不再問，看不出的再問。說過「不是」的是定存、是靠名字認的，匯入同一家、印得一樣的也不再問；都是自己登記、只填末四碼的，照樣問', () => {
  const asks = (/** @type {any} */ db) => ownTransfers(db).map(q => q.names), when = /** @type {[string, string]} */ (['2026-10-31', '2026/10/01~2026/11/01']);
  const mine = ledger(line(THERE));
  mine.accounts.push(account('合庫 活存', '90020001237702'));
  setOwnAnswer(mine, THERE, false);
  printed(mine, '90020001****7702', ...when);
  assert.deepEqual([mine.accounts.length, asks(mine)], [3, []]);
  for (const [masked, period] of [['****7702', '2026/10/02~2026/11/02'], ['90050001****7702', '2026/10/03~2026/11/03']]) {
    const next = printed(mine, masked, when[0], period);
    assert.deepEqual([mine.accounts.length, asks(mine)], [4, [[next.name]]], masked);
    change(mine, next, null);
  }
  const saving = ledger(line(THERE));
  printed(saving, '90050001****7702', ...when);
  setOwnAnswer(saving, THERE, false);
  printed(saving, '90050001****7702', '2026-11-30');
  assert.deepEqual([saving.accounts.length, saving.accounts.at(-1).cdKey, asks(saving)], [3, undefined, []], '活存');
  const named = byName();
  setOwnAnswer(named, THERE, false);
  named.accounts.push(account('合庫 另記的', '90020001****7702', { bank: '合作金庫' }), account('玉山 活存', '90020001****7702', { bank: '玉山' }));
  assert.deepEqual(asks(named), [['玉山 活存']]);
  const typed = ledger(line(THERE));
  typed.accounts.push(account('玉山 活存', '7702'));
  setOwnAnswer(typed, THERE, false);
  typed.accounts.push(account('合庫 活存', '7702'));
  assert.deepEqual(asks(typed), [['合庫 活存']]);
});

test('說過「是」的：他把其中一筆改回「未分類」，之後又登記一個最後幾碼也一樣的，都不主動問', async () => {
  const db = ledger(line(THERE, { amount: 1 }), line(THERE, { amount: 2 }));
  db.accounts.push(account('合庫 活存', '90020001237702', { id: 'a2' }));
  await store(db);
  await answerOwnTransfers((await listOwnTransfers()).map(q => ({ ...q, own: true })));
  const later = await getDb();
  edit(later, later.transactions[0], NONE);
  later.accounts.push(account('合庫 新的', '99990001237702', { id: 'a3' }));
  assert.deepEqual([kinds(later), ownAnswer(later, THERE)], [[NONE, MOVED].map(kind => kind.join('・')), true], '先確認：有一筆沒算成內轉，「是」還算數');
  assert.deepEqual(ownTransfers(later), []);
});

test('說過「不是」以後，那個帳戶的帳號改過：問的是舊的號碼，所以再問；沒有動到帳號的不再問。還沒再答之前照他說過的，問過的帳戶都不在了也一樣', () => {
  const db = ledger(line(THERE)), mine = account('合庫 活存', '99990001237702'), other = account('合庫 舊的', '7702');
  db.accounts.push(mine, other);
  setOwnAnswer(db, THERE, false);
  assert.deepEqual(ownTransfers(db), []);
  forgetAsked(db, { ...mine, balance: 70 }, mine);
  assert.deepEqual(ownTransfers(db), []);
  forgetAsked(db, Object.assign(mine, { accountNo: '90020001237702' }), { ...mine, accountNo: '99990001237702' });
  assert.deepEqual(ownTransfers(db).map(q => q.names), [['合庫 活存']], '只問改過的那一個');
  assert.equal(again(db, THERE), 'expense・其他・未分類', '還沒再答：照他說過的');
  change(db, other, null);
  assert.deepEqual([ownAnswer(db, THERE), again(db, THERE, { amount: 1 })], [false, 'expense・其他・未分類']);
  // 選過「已經算在裡面」的，也看它的銀行交易是哪一個號碼：交易上還是舊的，照樣再問
  const both = byName();
  Object.assign(both.accounts[1], { accountNo: '90020001****7702', bank: '合作金庫' });
  setOwnAnswer(both, THERE, false);
  assert.deepEqual(ownTransfers(both), []);
  change(both, both.accounts[1], { accountNo: '90020001237702' });
  assert.deepEqual(ownTransfers(both).map(q => q.names), [['合庫一筆']]);
});

test('說「不是」之前就自己改成內轉的那一筆：帳號換過、再問一次，又說「不是」，它還是內轉', async () => {
  const db = ledger(line(FRIEND, { amount: 1 }), line(FRIEND, { amount: 2 }));
  db.accounts.push(account('玉山 活存', '99990001237703', { id: 'a2' }));
  teachOld(db, db.transactions[0], MOVED);
  await store(db);
  const say = async () => { const asks = await listOwnTransfers(); await answerOwnTransfers(asks.map(q => ({ ...q, own: false }))); return asks.map(q => [q.kept, q.rows.map(row => row.amount)]); };
  assert.deepEqual(await say(), [[1, [2]]]);
  const next = await getDb(), mine = next.accounts[1];
  assert.equal(next.learnedBank[next.transactions[0].bankKey], undefined, '先確認：同一種的，他教過的那條規則拿掉了，看不出是他分的');
  forgetAsked(next, Object.assign(mine, { accountNo: '90030001237703' }), { ...mine, accountNo: '99990001237703' });
  await saveDb(next);
  assert.deepEqual(await say(), [[1, [2]]]);
  assert.deepEqual(kinds(await getDb()), ['transfer・內轉・內轉出', 'expense・其他・未分類']);
});

test('說過「是」的，那個帳戶刪掉、帳號清掉或換成別的：再也沒有一個像它，那個回答就不算數了，之後轉過去的錢算支出；還有一個像它的、只是把號碼補完整的、改名的，回答都留著', () => {
  const start = (/** @type {any[]} */ ...accounts) => { const db = ledger(line(THERE)); db.accounts.push(...accounts); setOwnAnswer(db, THERE, true); assert.equal(ownAnswer(db, THERE), true); return db; };
  for (const to of [null, { accountNo: '' }, { accountNo: '90080001237799' }]) {   // null＝整個刪掉
    const mine = account('合庫 活存', '90020001237702'), db = start(mine);
    change(db, mine, to);
    assert.deepEqual([ownAnswer(db, THERE), ownTransfers(db), again(db, THERE)], [null, [], 'expense・其他・未分類'], JSON.stringify(to));
  }
  const short = account('合庫 活存', '7702'), other = account('合庫 舊的', '99990001237702'), far = account('玉山 活存', '7703'), later = account('合庫 後來的', '90020001237702'), db = start(short, other, far);
  change(db, short, { accountNo: '90020001237702' }); change(db, short, { name: '合庫 新的' }); change(db, far, null); change(db, short, null);
  assert.equal(ownAnswer(db, THERE), true);
  db.accounts.push(later);
  change(db, other, null);
  assert.equal(ownAnswer(db, THERE), true, '答完才登記的也算');
  change(db, later, null);
  assert.equal(ownAnswer(db, THERE), null, '最後一個也不在了');
  // 只登記了這一個的：補完整、前面加上銀行代碼、改成只填最後幾碼，看不出是別的號碼
  for (const [there, from, to] of [[THERE, '7702', '90020001237702'], ['006-90020001****702', '90020001237702', '006-90020001237702'], ['006-90020001****702', '90020001237702', '001237702']]) {
    const mine = account('合庫 活存', from), only = ledger(line(there));
    only.accounts.push(mine); setOwnAnswer(only, there, true);
    change(only, mine, { accountNo: to });
    assert.equal(ownAnswer(only, there), true, to);
  }
  // 沒有登記過的，他說是就是：刪掉不相干的帳戶，跟它無關
  const none = start(far);
  change(none, far, null);
  assert.equal(ownAnswer(none, THERE), true);
});

test('說過「是」，後來那個帳戶刪掉、改成不是現金、帳號清掉或換成別的，或在設定頁把回答刪掉：以後匯入的不照它；改其中一筆，其餘的照樣再問', () => web(async call => {
  const [type, category, subcategory] = LIVING;
  for (const [how, method, path, body] of /** @type {[string, string, string, any?][]} */ ([['刪掉帳戶', 'DELETE', '/accounts/a2'], ['改成房貸', 'PUT', '/accounts/a2', { type: 'mortgage' }], ['清掉帳號', 'PUT', '/accounts/a2', { accountNo: '' }],
    ['換成別的帳號', 'PUT', '/accounts/a2', { accountNo: '90080001237799' }], ['在設定頁刪掉', 'POST', '/bank-learned/delete', { key: ' 登記的帳戶|#900200****237702' }]])) {
    const db = ledger(line(SIX, { amount: 1 }), line(SIX, { amount: 2 }), line(SIX, { amount: 3, summary: '網銀轉帳' }));
    db.accounts.push(account('合庫 活存', '90020001237702', { id: 'a2' }));
    await store(db);
    const [q] = (await call('GET', '/own-transfers')).body, next = async () => [(await call('GET', '/bank-learned')).body.length, again(await getDb(), SIX)];
    assert.deepEqual((await call('POST', '/own-transfers/answer', { answers: [{ ...q, own: true }] })).body, { moved: 3, back: 0 });
    assert.deepEqual(await next(), [1, 'transfer・內轉・內轉出'], '先確認：以後匯入的照他說的');
    assert.equal((await call(method, path, body)).status, 200, how);
    assert.deepEqual([await next(), kinds(await getDb())], [[0, 'expense・其他・未分類'], Array(3).fill(MOVED.join('・'))], `${how}：以前那幾筆不動`);
    const { ownAsk } = (await call('PUT', `/transactions/${db.transactions[0].id}`, { type, category, subcategory })).body;
    assert.deepEqual([ownAsk?.was, ownAsk?.rows.map((/** @type {any} */ row) => row.amount)], [true, [2, 3]], how);
    assert.deepEqual((await call('POST', '/own-transfers/answer', { answers: [{ ...ownAsk, own: false }] })).body, { moved: 0, back: 2 });
    assert.deepEqual(kinds(await getDb()), [LIVING.join('・'), LIVING.join('・'), 'expense・其他・未分類'], how);
  }
}));

test('帳戶改成不是現金的：說過「是」的，那個回答就不算數了，改回現金要再問；說過「不是」的不用再問。跟號碼、種類無關的，回答都留著', () => {
  const start = (/** @type {boolean} */ own) => { const db = ledger(line(THERE)); db.accounts.push(account('合庫 活存', '90020001237702')); setOwnAnswer(db, THERE, own); return db; };
  const yes = start(true), no = start(false);
  for (const db of [yes, no]) change(db, db.accounts[1], { type: 'mortgage' });
  assert.deepEqual([ownAnswer(yes, THERE), ownTransfers(yes), again(yes, THERE)], [null, [], 'expense・其他・未分類']);
  assert.equal(ownAnswer(no, THERE), false);
  for (const db of [yes, no]) change(db, db.accounts[1], { type: 'cash' });
  assert.deepEqual([ownTransfers(yes).map(q => q.names), ownTransfers(no)], [[['合庫 活存']], []]);
  // 還有一個像的（答完才登記的也算）就留著，那一個也不在了才不算數
  const two = start(true), later = account('合庫 後來的', '7702');
  two.accounts.push(later);
  change(two, two.accounts[1], { type: 'mortgage' });
  assert.equal(ownAnswer(two, THERE), true);
  change(two, later, null);
  assert.equal(ownAnswer(two, THERE), null);
  // 靠名字認的只有台幣帳戶：改成外幣，就認不出它是哪一個號碼了
  const dollar = byName(), cleared = byName();
  change(dollar, dollar.accounts[1], { currency: 'USD' });
  assert.equal(ownAnswer(dollar, THERE), null);
  cleared.transactions.pop();
  for (const to of [{ balance: 70 }, { name: '合庫 改過的' }]) {
    change(cleared, cleared.accounts[1], to);
    assert.equal(ownAnswer(cleared, THERE), true, `它的交易刪掉了，暫時看不出號碼；帳戶還在，只改 ${Object.keys(to)}`);
  }
});

test('匯入時選「是同一個」，那個帳戶換成別的帳號、或拿掉換成好幾張定存：他說過的「是」，照匯入以後的帳戶再看一次；這一份自己的收支別照預覽寫的', async () => {
  const row = (/** @type {string} */ masked, more = {}) => ({ suffix: masked.slice(-4), masked, balance: 7_000, currency: 'TWD', label: '活期存款', note: '', kind: 'demand', ...more });
  /** 登記一個帳戶、說過「是」，再上傳合庫的對帳單、按匯入（跟網頁走一樣的兩支），問到的都照 pick 答。 @param {any} mine @param {any[]} accounts @param {(q:any) => string|null} pick @param {any[]} [transactions] @param {string} [theirs] 說過「是」的對方帳號 */
  const upload = async (mine, accounts, pick, transactions = [], theirs = SIX) => {
    const db = ledger(line(theirs));
    db.accounts.push(mine);
    setOwnAnswer(db, theirs, true);
    await store(db);
    const read = async () => /** @type {any} */ ({ bank: '合作金庫', referenceDate: '2026-12-31', accounts: structuredClone(accounts), accountCurrency: Object.fromEntries(accounts.map(a => [a.masked, 'TWD'])), transactions: structuredClone(transactions) });
    const { questions, transactions: seen } = /** @type {any} */ (await previewBankStatement('QUFBQQ==', undefined, read));
    assert.ok(questions.length, '先確認：真的有問');
    await applyBankStatement('QUFBQQ==', undefined, read, { accountAnswers: questions.map((/** @type {any} */ q) => ({ q, id: pick(q) })) });
    return { db: /** @type {any} */ (await getDb()), seen: seen.rows };
  };
  const OTHER_NO = '90020001****8803', { db: moved, seen } = await upload(account('合庫 活存', '合庫 90020001237702', { id: 'a2' }), [row(OTHER_NO)], () => 'a2', [line(SIX, { acctSuffix: '8803', acctMasked: OTHER_NO, amount: 7 })]);
  assert.equal(moved.accounts.find((/** @type {any} */ a) => a.id === 'a2').accountNo, OTHER_NO, '先確認：帳號換掉了');
  assert.deepEqual([seen[0].type, kinds(moved).at(-1)], ['transfer', MOVED.join('・')]);
  assert.deepEqual([ownAnswer(moved, SIX), again(moved, SIX)], [null, 'expense・其他・未分類']);
  const MINE = '90020001****7702', time = (/** @type {string} */ period) => row(MINE, { label: '定期存款', kind: 'time', period });
  const { db: split } = await upload(account('合庫定存', '237702', { id: 'a2' }), [row(MINE), time('2026/06/01~2027/06/01'), time('2026/07/01~2027/07/01')], q => q.time ? 'a2' : null);
  const rest = split.accounts.slice(1);
  assert.deepEqual([rest.length, rest.some((/** @type {any} */ a) => a.id === 'a2'), ownAnswer(split, SIX)], [3, false, true], '原本的拿掉了，換成的那幾個也像');
  rest.forEach((/** @type {any} */ a, /** @type {number} */ n) => { change(split, a, null); assert.equal(ownAnswer(split, SIX), n < 2 ? true : null); });
  // 合庫只印後三碼：帳號換成它印的，跟對方帳號就只有三碼一樣。前面比不出來的，還算數；看得到不一樣的，才不算數
  const three = (/** @type {string} */ no) => row(no, { suffix: no.slice(-3) }), SHORT = '006-****7702', printed = '9002000***702';
  for (const [typed, accounts, no, theirs, want, why] of /** @type {[string, any[], string, string, boolean|null, string][]} */ ([
    ['7702', [three(printed)], printed, SHORT, true, '對方帳號前面沒印'], ['7702', [three('900***702')], '900***702', THERE, true, '合庫那一份前面只印三碼'],
    ['7702', [three('9008000***702')], '9008000***702', THERE, null, '兩邊都印了，前面不一樣'], ['7702', [three(printed)], printed, '007-00000800****7702', null, '對方帳號前面只看得到三碼，也不一樣'], ['7702', [three(printed)], printed, '007-00000900****7702', true, '對方帳號前面只看得到三碼，那三碼一樣'],
    ['合庫 90020001237702', [three('9008000***599'), three(printed)], '9008000***599', SHORT, true, '他把兩個帳戶登記成一筆，拆成兩個，像的是新建的那一個']])) {
    const { db } = await upload(account('合庫 活存', typed, { id: 'a2' }), accounts, () => 'a2', [], theirs);
    assert.equal(db.accounts.find((/** @type {any} */ a) => a.id === 'a2').accountNo, no, `先確認：帳號換掉了，${why}`);
    assert.equal(ownAnswer(db, theirs), want, why);
    if (!want) continue;
    assert.deepEqual([again(db, theirs), again(db, theirs, { amount: 7 })], Array(2).fill(MOVED.join('・')), why);
    assert.deepEqual(edit(db, db.transactions.at(-1), RENT)?.names, [db.accounts.at(-1).name], `${why}；改了一筆，其餘的再問也寫得出是哪一個`);
    setOwnAnswer(db, theirs, true);
    change(db, db.accounts.at(-1), null);
    assert.equal(ownAnswer(db, theirs), null, `${why}；那一個刪掉就不算數`);
  }
});

test('說過「不是」的：匯入別家的對帳單，不再問；匯入時選「是同一個」、那個帳戶的帳號換掉了，才再問一次', async () => {
  const db = ledger(line(THERE)), MINE = '90020001****7702';
  db.accounts.push(account('合庫 活存', '7702', { id: 'a2' }));
  setOwnAnswer(db, THERE, false);
  await store(db);
  const asks = [];
  for (const [bank, masked, balance] of /** @type {[string, string, number][]} */ ([['台新', HERE, 70], ['合作金庫', MINE, 700]])) {
    const read = async () => /** @type {any} */ ({ bank, referenceDate: '2026-12-31', accounts: [{ suffix: masked.slice(-4), masked, balance, currency: 'TWD', label: '活期存款', note: '', kind: 'demand' }], accountCurrency: { [masked]: 'TWD' }, transactions: [] });
    const { questions } = /** @type {any} */ (await previewBankStatement('QUFBQQ==', undefined, read));
    await applyBankStatement('QUFBQQ==', undefined, read, { accountAnswers: questions.map((/** @type {any} */ q) => ({ q, id: 'a2' })) });
    const now = await getDb();
    asks.push([now.accounts.map((/** @type {any} */ a) => a.balance), now.accounts[1].accountNo, accts(now)]);
  }
  assert.deepEqual(asks, [[[70, 7], '7702', []], [[70, 700], MINE, [THERE]]]);
});

test('回答不算數以後又問到：那之前他自己分好的，不列、也不動；跟別筆是同一種的也一樣', async () => {
  const start = () => { const db = ledger(line(SIX, { amount: 1 }), line(SIX, { amount: 2 }), line(SIX, { amount: 3 })); db.accounts.push(account('合庫 活存', '90020001237702')); return db; };
  const say = async (/** @type {any} */ db, /** @type {any[]} */ asks, /** @type {boolean} */ own) => { await store(db); await answerOwnTransfers(asks.map(q => ({ ...q, own }))); return /** @type {any} */ (await getDb()); };
  const are = (/** @type {any} */ db, /** @type {string[][]} */ ...want) => assert.deepEqual(kinds(db), want.map(each => each.join('・')));
  // 說「是」；兩筆自己分成別的，其餘的每次都再說「是」。帳戶刪掉、又登記回來，再匯兩筆：帳單上寫著房貸的那一筆是程式分的，不是他
  let db = start(); db = await say(db, ownTransfers(db), true);
  db = await say(db, [edit(db, db.transactions[0], RENT)], true);
  const rest = edit(db, db.transactions[1], LIVING);
  assert.deepEqual([rest?.kept, rest?.rows.map(row => row.amount)], [2, [3]], '前一次分好的，也算在「不動」的那幾筆裡');
  db = await say(db, [rest], true);
  change(db, db.accounts[1], null); db.accounts.push(account('合庫 回來的', '90020001237702'));
  again(db, SIX, { amount: 4 }); again(db, `${SIX} 房貸`, { amount: 5 });
  assert.deepEqual(look(db), [[2, '4', '5・居住・房貸', '3・內轉']]);
  are(await say(db, ownTransfers(db), true), RENT, LIVING, MOVED, MOVED, MOVED);
  // 說「不是」；一筆一筆改成內轉，改完那個回答就不算數了；又把最後一筆改回未分類
  db = start(); db = await say(db, ownTransfers(db), false);
  for (const t of db.transactions) edit(db, t, MOVED);
  edit(db, db.transactions[2], NONE);
  assert.deepEqual(look(db), [[2, '3']]);
  are(await say(db, ownTransfers(db), false), MOVED, MOVED, NONE);
  // 說「不是」；一筆改成內轉，其餘的再說「不是」；在設定頁把回答刪掉
  db = start(); db = await say(db, ownTransfers(db), false);
  await say(db, [edit(db, db.transactions[0], MOVED)], false);
  await deleteLearnedBank(' 不是登記的帳戶|#900200****237702');
  db = await getDb();
  assert.deepEqual(look(db), [[1, '2', '3']]);
  are(await say(db, ownTransfers(db), false), MOVED, NONE, NONE);
});

test('回答不算數以後才匯進來的，是程式分的：他改其中一筆的時候，跟其餘的一起再問；他再說一次同樣的，那幾筆也照他說的', async () => {
  // 說「是」的印六碼，匯入時認不出來；說「不是」的印四碼，匯入時自己算成內轉。中間匯進來的，都落在跟回答相反的那一邊
  for (const [own, note, to, lapse, why] of /** @type {[boolean, string, [string, string, string], (db: any) => any, string][]} */ ([
    [true, SIX, LIVING, db => change(db, db.accounts[1], null), '說「是」，帳戶刪掉'],
    [true, SIX, LIVING, db => { change(db, db.accounts[1], null); db.accounts.push(account('合庫 回來的', '90020001237702')); }, '說「是」，帳戶刪掉又登記回來'],
    [false, THERE, MOVED, db => forgetRule(db, ' 不是登記的帳戶|#90020001****7702'), '說「不是」，在設定頁刪掉'],
  ])) {
    const db = ledger(line(note, { amount: 1 }), line(note, { amount: 2 }));
    db.accounts.push(account('合庫 活存', '90020001237702'));
    await store(db);
    await answerOwnTransfers((await listOwnTransfers()).map(q => ({ ...q, own })));
    const next = /** @type {any} */ (await getDb());
    lapse(next);
    assert.deepEqual([again(next, note, { amount: 3 }), again(next, `${note} 房貸`, { amount: 4 })].map(k => k.startsWith('transfer')), [!own, !own], `${why}：先確認，中間匯進來的在另一邊`);
    const q = edit(next, next.transactions[0], to);
    assert.deepEqual([q?.kept, q?.rows.map(row => row.amount).sort()], [1, [2, 3, 4]], why);
    const both = structuredClone(next);
    assert.equal(edit(both, both.transactions[1], to), null, `${why}：選了先不改，又把另一筆也改掉。剩下的本來就在這一邊，沒有要問的`);
    await store(next);
    await answerOwnTransfers([{ ...q, own }]);
    const done = /** @type {any} */ (await getDb());
    assert.deepEqual(kinds(done).map((/** @type {string} */ k) => k.startsWith('transfer')), [!own, own, own, own], why);
    assert.deepEqual([ownTransfers(done), again(done, note, { amount: 5 }).startsWith('transfer')], [[], own], `${why}：下個月的也一樣`);
  }
});

test('他自己選過類別的，記在那一筆上：教的那條規則後來換掉、刪掉，又答過別的，再問到都不列、不動；改回「未分類」的還是問，答了以後就照他答的', async () => {
  /** 問到的都答一樣的；asks 不給，就是銀行收支最上面那幾題。 */
  const say = async (/** @type {boolean} */ own, /** @type {any} */ db, /** @type {any[]} */ asks = ownTransfers(db)) => { await store(db); await answerOwnTransfers(asks.map(q => ({ ...q, own }))); return /** @type {any} */ (await getDb()); };
  const start = async (/** @type {boolean} */ own) => { const db = ledger(line(SIX, { amount: 1 }), line(SIX, { amount: 2 }), line(SIX, { amount: 3 })); db.accounts.push(account('合庫 活存', '90020001237702')); return say(own, db); };
  const amounts = (/** @type {any} */ q) => [q?.kept, q?.rows.map((/** @type {any} */ row) => row.amount)];
  // 說「不是」，第一筆自己分成房租：跟回答同一邊。在設定頁把回答、把教過的那條規則刪掉，再把同一種的另一筆改成內轉
  let db = await start(false);
  edit(db, db.transactions[0], RENT);
  forgetRule(db, ' 不是登記的帳戶|#900200****237702'); forgetRule(db, db.transactions[0].bankKey);
  assert.deepEqual(look(db), [[1, '2', '3']]);
  const rest = edit(db, db.transactions[1], MOVED);
  assert.deepEqual(amounts(rest), [2, [3]]);
  db = await say(true, db, [rest]);
  assert.deepEqual(kinds(db), [RENT, MOVED, MOVED].map(each => each.join('・')));
  // 說「是」，第一筆改成房租、其餘的再說「是」（那條規則就拿掉了）。帳戶換成新登記的，說「不是」；又登記一個末幾碼一樣的，再問
  db = await start(true);
  db = await say(true, db, [edit(db, db.transactions[0], RENT)]);
  change(db, db.accounts[1], null); db.accounts.push(account('合庫 回來的', '90020001237702')); again(db, SIX, { amount: 4 });
  assert.deepEqual(look(db), [[1, '4', '2・內轉', '3・內轉']]);
  db = await say(false, db);
  db.accounts.push(account('合庫 又一個', '7702'));
  assert.deepEqual(look(db), [[1, '4', '2', '3']]);
  // 說「是」，第一筆改回未分類：不是在說它是哪一類，所以最上面照樣問；答過「不是」，它就跟別筆一樣，改別筆的時候也再問它
  db = await start(true);
  assert.deepEqual(amounts(edit(db, db.transactions[0], NONE)), [0, [2, 3]]);
  change(db, db.accounts[1], null); db.accounts.push(account('合庫 回來的', '90020001237702'));
  assert.deepEqual(look(db), [[0, '1', '2・內轉', '3・內轉']]);
  db = await say(false, db);
  assert.deepEqual(amounts(edit(db, db.transactions[1], MOVED)), [1, [1, 3]]);
  // 先教過這一種是內轉，才選錯「是」：改別種的一筆，答的時候改掉的那一筆照樣再問
  db = ledger(line(SIX, { amount: 1 }), line(SIX, { amount: 2 }), line(SIX, { amount: 3, summary: '網銀轉帳' })); db.accounts.push(account('合庫 活存', '90020001237702'));
  edit(db, db.transactions[0], MOVED);
  db = await say(true, db);
  assert.deepEqual(amounts(edit(db, db.transactions[2], RENT)), [2, [2]]);
});

test('勾了同類一起改：連帶改的、本來就一樣的，都算他自己分過；同一種、方向不合沒有改到的不算', () => {
  const db = ledger(line(`${SIX} 房貸`, { amount: 1 }), line(`${SIX} 房貸`, { amount: 2 }), line(SIX, { amount: 3, summary: '利息' }), line(SIX, { amount: 4, summary: '利息' }), line(SIX, { amount: 5, summary: '利息', direction: 'in' }));
  db.accounts.push(account('合庫 活存', '90020001237702'));
  assert.deepEqual(look(db), [[0, '1・居住・房貸', '2・居住・房貸', '3', '4', '5・被動・利息']]);
  for (const [at, to] of /** @type {[number, [string, string, string]][]} */ ([[0, ['expense', '居住', '房貸']], [2, RENT]])) { edit(db, db.transactions[at], to); applyLearnedBankToDb(db, db.transactions[at].bankKey); }
  assert.deepEqual(look(db), [[4, '5・被動・利息']]);
});

test('靠名字認的帳戶，同一次改了名字、又填了別的號碼：還是同一個帳戶，他說過的「是」留著', () => web(async call => {
  await store(byName());
  assert.equal((await call('PUT', '/accounts/a2', { name: '合庫 全部', accountNo: '90080001237799' })).status, 200);
  const now = await getDb();
  assert.deepEqual([now.transactions[1].account, ownAnswer(now, THERE)], ['合庫 全部', true]);
}));

test('跟他看到的清單不一樣就停下來，一個字都不寫；沒有答案的也不收', async () => {
  const db = ledger(line(THERE), line(FRIEND));
  db.accounts.push(account('合庫 活存', '7702'), account('玉山 活存', '7703'));
  await store(db);
  const [a, b] = await listOwnTransfers(), before = await getDb(), row = a.rows[0], { kept, ...old } = a;
  const refused = async (/** @type {any} */ answers, /** @type {number} */ status, /** @type {string} */ why) => {
    await assert.rejects(answerOwnTransfers(answers), { status }, why);
    assert.deepEqual(await getDb(), before, `${why}：帳本沒有動`);
  };
  await refused([{ ...b, own: true }, { ...a, own: true, rows: [] }], 409, '少了一筆；前面那一題對得上也不先改');
  await refused([{ ...a, own: true, rows: [row, { ...row, id: 'x' }] }], 409, '多了一筆');
  await refused([{ ...a, own: true, rows: [{ ...row, amount: 7 }] }], 409, '金額改過');
  await refused([{ ...a, own: true, rows: [{ ...row, kind: '居住・房貸' }] }], 409, '別處已經分過類別');
  await refused([{ ...a, own: true, kept: kept + 1 }], 409, '不動的筆數不一樣');
  await refused([{ ...old, own: true }], 409, '程式更新了，分頁還是舊的');
  await refused([{ ...a, own: false, names: ['玉山 活存'] }], 409, '帳戶改過');
  await refused([{ ...a, own: true }, { ...a, own: false }], 409, '同一題兩個答案');
  for (const was of [true, false]) await refused([{ ...a, own: true, was }], 409, '沒有答過的，不是「再問一次」');
  await refused([{ acct: FRIEND.replace('7703', '7709'), names: [], rows: [], kept: 0, own: true }], 409, '沒有問過的帳號');
  const broken = JSON.parse('{"toString":null}');
  await refused([{ ...a, acct: broken, own: true }], 409, '帳號不是文字');
  await refused([{ ...a, acct: broken, own: true, was: true }], 409, '帳號不是文字，又說是「再問一次」');
  for (const bad of [undefined, null, {}, 'x', [], [null], [a], [{ ...a, own: 'true' }], [{ ...a, own: true }, b]]) await refused(bad, 400, JSON.stringify(bad));
  assert.deepEqual(await answerOwnTransfers([{ ...a, own: true }]), { moved: 1, back: 0 }, '對照：一字不差的就收');
});

test('視窗開著的時候，別的分頁把那個帳戶換成末幾碼一樣的別的帳號、或改了哪一筆標成一次性：畫面上看不出來，舊的答案照樣不收。換了別的帳戶的帳號不影響；帳號不送到畫面上', async () => {
  const start = async () => {
    const db = ledger(line(THERE, { amount: 1 }), line(THERE, { amount: 2 }), line(FRIEND));
    db.transactions[1].oneOff = true;
    db.accounts.push(account('合庫 活存', '90020001237702', { id: 'a2' }), account('玉山 活存', '90030001237703', { id: 'a3' }), account('遠東 活存', '90040001237704', { id: 'a4' }), account('合庫 另一個', '99990001237702', { id: 'a5' }));
    await store(db);
    const asks = await listOwnTransfers();
    assert.doesNotMatch(JSON.stringify(asks), /2377/, '只有對方帳號，沒有他登記的');
    return /** @type {any} */ (asks.find(q => q.acct === THERE));
  };
  for (const [change, ok, why] of /** @type {[(db: any) => void, boolean, string][]} */ ([
    [db => { db.accounts[1].accountNo = '90020001337702'; }, false, '換了一碼'], [db => { db.accounts[1].accountNo = '90090001237702'; }, false, '換了前面的一碼'], [db => { db.accounts[1].accountNo = '90020001327702'; }, false, '兩碼對調'], [db => { db.accounts[1].accountNo = '7702'; }, false, '只留末四碼'], [db => { db.accounts[4].accountNo = '99990001337702'; }, false, '換的是另一個像的'],
    [db => { db.transactions[0].oneOff = true; }, false, '又標了一筆'], [db => { db.transactions[1].oneOff = false; }, false, '拿掉了'], [db => { db.transactions[0].oneOff = true; db.transactions[1].oneOff = false; }, false, '換成標另一筆'],
    [db => { db.accounts[3].accountNo = '90040009997704'; db.accounts[2].accountNo = '90030009997703'; db.transactions[2].oneOff = true; }, true, '動的是別的帳戶、別題的'], [() => {}, true, '沒有動'],
  ])) for (const own of [true, false]) {
    const seen = await start(), db = /** @type {any} */ (await getDb());
    change(db);
    await saveDb(db);
    assert.deepEqual((await listOwnTransfers()).map(q => ({ ...q, check: 0 })).find(q => q.acct === THERE), { ...seen, check: 0 }, `${why}：先確認，看得到的都一樣`);
    if (ok) await answerOwnTransfers([{ ...seen, own }]); else await assert.rejects(answerOwnTransfers([{ ...seen, own }]), { status: 409 }, why);
    const now = /** @type {any} */ (await getDb());
    const marks = (/** @type {any} */ from) => from.transactions.map((/** @type {any} */ t) => Boolean(t.oneOff));
    assert.deepEqual([ownAnswer(now, THERE), marks(now)], ok ? [own, own ? [false, false, marks(db)[2]] : marks(db)] : [null, marks(db)], why);
    if (!ok) await answerOwnTransfers((await listOwnTransfers()).filter(q => q.acct === THERE).map(q => ({ ...q, own })));   // 重看一次再答，就收
    assert.equal(ownAnswer(await getDb(), THERE), own, why);
  }
});

test('「再問一次」的視窗開著的時候也一樣：別的分頁換了那個帳戶的帳號、改了哪一筆的一次性，舊的答案不收', async () => {
  for (const [change, ok, why] of /** @type {[(db: any) => void, boolean, string][]} */ ([[db => { db.accounts[1].accountNo = '90020001337702'; }, false, '換了一碼'], [db => { db.transactions[2].oneOff = true; }, false, '標了一筆'], [() => {}, true, '沒有動']])) {
    const db = ledger(...[1, 2, 3].map(amount => line(THERE, { amount })));
    db.accounts.push(account('合庫 活存', '90020001237702', { id: 'a2' }));
    await store(db);
    await answerOwnTransfers((await listOwnTransfers()).map(q => ({ ...q, own: true })));
    const now = /** @type {any} */ (await getDb()), seen = edit(now, now.transactions[0], RENT);
    assert.deepEqual([seen?.was, seen?.rows.length], [true, 2], '先確認：其餘的再問一次');
    change(now);
    await saveDb(now);
    const answer = answerOwnTransfers([{ ...seen, own: false }]);
    if (ok) assert.deepEqual(await answer, { moved: 0, back: 2 }, why); else await assert.rejects(answer, { status: 409 }, why);
    assert.equal(ownAnswer(await getDb(), THERE), !ok, why);
  }
});

test('答了以後，列出來的每一筆，重新匯入一次就照他答的：以前教過什麼、錢進還是錢出、有沒有編號都一樣；不在裡面的不動', async () => {
  const lines = [line(THERE), line(`${THERE} 房貸`), line(THERE, { summary: '網銀轉帳' }), line(THERE, { summary: 'CD轉入', direction: 'in' }), line(THERE, { summary: '利息', direction: 'in' }), line(`${THERE} 卡費`, { summary: '跨行轉帳' })].map((each, n) => ({ ...each, amount: n + 1 }));
  /** @type {any[]} */ const taughts = [null, LIVING, MOVED, ['income', '工作', '鐘點'], ['expense', '其他', '未分類']];
  for (const own of [true, false]) for (const taught of taughts) {
    const why = `${own ? '是' : '不是'}，${taught ? `教過${taught.join('・')}` : '沒教過'}`, db = ledger(...lines);
    if (taught) for (const { bankKey } of db.transactions) db.learnedBank[bankKey] = { type: taught[0], category: taught[1], subcategory: taught[2] };
    db.accounts.push(account('合庫 活存', '7702'));
    importBankTxToDb(db, statement(lines.map(each => ({ ...each, amount: each.amount + 10 }))));
    delete db.transactions[0].id; delete db.transactions[1].id;
    db.transactions.push({ source: 'manual', type: 'expense', category: '飲食', subcategory: '聚餐', amount: 7_000, date: '2026-12-01' });
    await store(db);
    const before = await getDb(), [q, ...rest] = await listOwnTransfers(), listed = q.rows.map(row => row.amount);
    assert.deepEqual([rest, listed.length + q.kept], [[], 12], `${why}：不是列出來，就是算在不動的裡面`);
    await answerOwnTransfers([{ ...q, own }]);
    const now = await getDb();
    for (const [n, t] of now.transactions.entries()) {
      if (!listed.includes(t.amount)) { assert.deepEqual(t, t.source === 'bank' ? { ...before.transactions[n], chosen: true } : before.transactions[n], `${why}：沒列出來的不動，只記下是他自己分的`); continue; }
      const next = again(structuredClone(now), String(t.bankNote), { summary: t.bankSummary, direction: t.dir, amount: 777 }).split('・')[0];
      assert.deepEqual([t.type === 'transfer', next === 'transfer'], [own, own], `${why}：${t.bankSummary} ${t.bankNote}`);
    }
  }
});

test('這一筆記下來的「哪一種」，跟從帳單的字重新算的不一樣：兩種教過相反的都拿掉，答「是」就改成內轉', async () => {
  const db = ledger(line(THERE, { summary: 'ATM|轉帳' })), [t] = db.transactions;
  db.accounts.push(account('合庫 活存', '7702'));
  delete t.bankSummary; delete t.bankNote;   // 沒有另外存原文的，從去重鍵拆回來：摘要只剩直線前面那一段
  for (const key of [t.bankKey, 'ATM|#006-90020001****7702']) db.learnedBank[key] = { type: 'expense', category: '居住', subcategory: '房租' };
  await store(db);
  assert.deepEqual(Object.keys((await getDb()).learnedBank).sort(), ['ATM|#006-90020001****7702', 'ATM|轉帳|#006-90020001****7702'], '先確認：兩種不一樣');
  await answerOwnTransfers([{ ...(await listOwnTransfers())[0], own: true }]);
  const now = await getDb();
  assert.deepEqual([kinds(now), Object.keys(now.learnedBank)], [['transfer・內轉・內轉出'], [' 登記的帳戶|#90020001****7702']]);
});

test('之後再匯入：照他說的分，不管最後幾碼認不認得出來', () => {
  const six = '812-900200**237702', db = ledger(line(six), line(FRIEND));
  db.accounts.push(account('合庫 活存', '90020001237702'), account('玉山 活存', '7703'));
  assert.equal(again(db, six), 'expense・其他・未分類', '先確認：帳單印六碼的，自己認不出來');
  assert.equal(again(db, FRIEND), 'transfer・內轉・內轉出', '先確認：末四碼一樣的，會自己當成內轉');
  setOwnAnswer(db, six, true);
  setOwnAnswer(db, FRIEND, false);
  assert.equal(again(db, six, { amount: 1 }), 'transfer・內轉・內轉出');
  assert.equal(again(db, six.replace('**', '****').slice(4), { amount: 2, direction: 'in' }), 'transfer・內轉・內轉入', '星號印幾顆、有沒有印銀行代碼都一樣');
  assert.equal(again(db, FRIEND, { amount: 3 }), 'expense・其他・未分類');
  assert.equal(again(db, `${FRIEND} 房貸`, { amount: 4 }), 'expense・居住・房貸', '不是同一個，還是照帳單上的字分');
  setOwnAnswer(db, '****7709', true);
  assert.equal(again(db, '轉出 ****7709', { amount: 9 }), 'transfer・內轉・內轉出', '只印最後幾碼的也一樣');
  setOwnAnswer(db, '006-9002000****702', true);
  assert.equal(again(db, '006-9002000*702', { amount: 10 }), 'transfer・內轉・內轉出', '只印一顆星號、後三碼的也一樣');
  assert.equal(again(db, '2*100 006-9002000*702 會員 ****1234', { amount: 11 }), 'transfer・內轉・內轉出', '備註裡另有算式、會員編號的也一樣');
  const { rows } = previewBankTxForDb(db, statement([line(six, { amount: 5 }), line(FRIEND, { amount: 6 }), line(six, { amount: 7, summary: '跨轉手續費' }), line(`${FRIEND} 劃撥`, { amount: 8 })]));
  assert.deepEqual(rows.map(r => [r.type, r.learned]), [['transfer', true], ['expense', false], ['expense', false], ['transfer', false]], '預覽寫的跟匯進去的一樣；照他說的才標「已學」');
});

test('帳單的摘要剛好就叫「登記的帳戶」「不是登記的帳戶」：教那一種的類別，不會變成他的回答，也不會蓋掉他的回答；設定頁兩條都列、各刪各的', async () => {
  for (const [summary, own] of /** @type {[string, boolean][]} */ ([['登記的帳戶', true], ['不是登記的帳戶', false]])) {
    const there = THERE.slice(4), db = ledger(line(there, { summary, amount: 1 }), line(there, { amount: 2 }));   // 沒有印銀行代碼的，帳號那一段就一字不差
    db.accounts.push(account('合庫 活存', '90020001237702'));
    teach(db, db.transactions[0], own ? MOVED : LIVING);
    assert.deepEqual([ownAnswer(db, there), look(db)], [null, [[1, '2']]], `${summary}：只是教了那一種`);
    setOwnAnswer(db, there, own);
    assert.deepEqual([ownAnswer(db, there), Object.keys(db.learnedBank).length], [own, 2]);
    teach(db, db.transactions[0], own ? RENT : MOVED);
    assert.equal(ownAnswer(db, there), own, `${summary}：後來改教別的，他說過的還在`);
    await store(db);
    const rules = await listLearnedBank(), taught = db.transactions[0].bankKey, said = rules.map(rule => rule.key).find(key => key !== taught);
    assert.deepEqual(rules.map(rule => [rule.summary, rule.counterparty]), Array(2).fill([summary, there]));
    // 刪哪一條，就只有那一條沒了：再匯一份，照剩下的那一條分
    for (const [key, left, next] of /** @type {[string, boolean|null, string[]][]} */ ([[taught, own, own ? MOVED : NONE], [String(said), null, own ? RENT : MOVED]])) {
      await store(db);
      await deleteLearnedBank(key);
      const now = await getDb();
      assert.deepEqual([(await listLearnedBank()).length, ownAnswer(now, there), again(now, there, { summary, amount: 3 })], [1, left, next.join('・')], `${summary}：刪「${key}」`);
    }
  }
});

test('教過類別的照類別，方向不合的照他說的帳戶；只改備註不算教；教的是「未分類」、或那個類別後來刪掉了，也照他說的帳戶', () => {
  const db = ledger(line(THERE)), [t] = db.transactions;
  setOwnAnswer(db, THERE, true);
  learnFromBankEdit(db, { ...t, remark: '存過去' }, false);
  assert.deepEqual([db.learnedBank[t.bankKey], again(db, THERE)], [undefined, 'transfer・內轉・內轉出']);
  teach(db, t, LIVING);
  assert.equal(again(db, THERE, { amount: 1 }), 'expense・生活・其他生活雜支');
  assert.equal(again(db, THERE, { amount: 2, direction: 'in' }), 'transfer・內轉・內轉入');
  db.settings.expenseTree = { 飲食: ['聚餐'], 其他: ['未分類'] };
  assert.equal(again(db, THERE, { amount: 3 }), 'transfer・內轉・內轉出');
  delete db.settings.expenseTree;
  teach(db, t, ['expense', '其他', '未分類']);
  assert.equal(again(db, THERE, { amount: 4 }), 'transfer・內轉・內轉出');
  setOwnAnswer(db, THERE, false);
  db.accounts.push(account('合庫 活存', '7702'));
  assert.equal(again(db, THERE, { amount: 5 }), 'expense・其他・未分類');
});

test('手續費那一列也印著對方帳號：錢是付給銀行的，退回來也是銀行退的，都不算內轉；「含手續費」「免手續費」說的是轉帳的那一筆', () => {
  for (const [summary, away] of /** @type {[string, boolean][]} */ ([['跨轉手續費', true], ['手續費退還', true], ['刷卡消費', true], ['刷卡退貨', true], ['金融卡消費', true], ['簽帳卡扣款', true], ['行動支付消費', true], ['刷卡', false], ['消費', false], ['國外刷卡消費', false], ['轉帳刷卡消費', false], ['信用卡費', false], ['卡費', false], ['轉帳至消費帳戶', false], ['刷卡消費帳戶轉出', false], ['繳台新卡費', false], ['信用卡款', false], ['跨行轉帳(含手續費)', false], ['免手續費轉帳', false], ['轉帳支取', false], ['', false]])) assert.equal(paidAway(summary), away, summary);
  const db = ledger();
  db.accounts.push(account('合庫 活存', '90020001237702'));
  assert.equal(again(db, THERE), 'transfer・內轉・內轉出', '先確認：這個帳號認得出來');
  assert.equal(again(db, THERE, { summary: '跨轉手續費', amount: 15 }), 'expense・其他・手續費');
  assert.equal(again(db, THERE, { summary: '手續費退還', amount: 16, direction: 'in' }), 'income・其他・其他收入');
  assert.equal(again(db, THERE, { summary: '跨行轉帳(含手續費)' }), 'transfer・內轉・內轉出');
  assert.equal(again(db, `${THERE} 手續費15元`, { amount: 14 }), 'transfer・內轉・內轉出', '寫在備註的，也是轉帳的那一筆');
  assert.equal(again(db, '卡費', { summary: '手續費', amount: 17 }), 'expense・・', '別的列照舊：繳卡費還是先認');
  setOwnAnswer(db, THERE, true);
  assert.equal(again(db, THERE, { summary: '跨轉手續費', amount: 18 }), 'expense・其他・手續費', '他說過是同一個，手續費還是付給銀行的');
});

test('刷卡的備註是店名，後面的數字剛好跟他的末四碼一樣：帳戶先登記好也不算內轉；不列、選「是」也不動，刪掉重匯還是一樣', async () => {
  const shop = [line('雜貨店 *7702', { summary: '刷卡消費', amount: 7 }), line('雜貨店 *7702', { summary: '刷卡退貨', direction: 'in', amount: 70 })], spent = ['expense・其他・未分類', 'income・其他・其他收入'];
  const db = ledger(line('轉出 ****7702'), ...shop);
  db.accounts.push(account('合庫 活存', '90020001237702'));
  assert.equal(again(db, '轉出 ****7702', { amount: 77 }), MOVED.join('・'), '先確認：末四碼一樣的，匯入時自己當成內轉');
  assert.deepEqual(look(db), [[0, '70000', '77・內轉']]);
  await store(db);
  assert.deepEqual(await answerOwnTransfers((await listOwnTransfers()).map(q => ({ ...q, own: true }))), { moved: 1, back: 0 });
  const now = await getDb();
  assert.deepEqual(kinds(now), [MOVED.join('・'), ...spent, MOVED.join('・')]);
  assert.equal(edit(now, now.transactions[1], LIVING), null, '改它的分類，不是在說那個帳戶是不是他的');
  assert.equal(ownAnswer(now, '****7702'), true);
  now.transactions = []; now.learnedBank = Object.fromEntries(Object.entries(now.learnedBank || {}).filter(([, rule]) => rule.asked !== undefined));
  importBankTxToDb(now, statement(shop));
  assert.deepEqual([ownAnswer(now, '****7702'), kinds(now)], [true, spent]);
});

test('刷卡買東西的：帳戶登記了還沒問、說「是」、說「不是」，都不算內轉；摘要不是那幾種寫法的，照舊比號碼、照他說的。預覽寫的跟匯進去的一樣', () => {
  const kind = (/** @type {any} */ t) => [t.type, t.category, t.subcategory].join('・');
  for (const said of [null, true, false]) {
    const db = ledger();
    db.accounts.push(account('合庫 活存', '90020001237702'));
    if (said !== null) setOwnAnswer(db, '****7702', said);
    const cards = ['刷卡消費', '金融卡消費', '簽帳卡扣款', '行動支付消費'], others = ['轉帳支取', '轉帳至消費帳戶', '刷卡', 'POS扣款'];
    const lines = statement([...cards, ...others].map((summary, n) => line('雜貨店 *7702', { summary, amount: 7 + n })));
    const shown = previewBankTxForDb(structuredClone(db), lines).rows.map(kind);
    importBankTxToDb(db, lines);
    assert.deepEqual(shown, [...cards.map(() => NONE), ...others.map(() => said === false ? NONE : MOVED)].map(each => each.join('・')), `他說過：${said}`);
    assert.deepEqual(kinds(db), shown, `他說過：${said}`);
  }
});

test('手續費、刷卡、劃撥教過「未分類」的：之後答了同一個號碼的那一題，說「是」說「不是」都不影響，再匯進來還是未分類；只有備註寫劃撥、其餘都跟轉帳一樣的，算同一種，教過的那條規則跟這次答的相反就一起拿掉，一樣就留著', () => {
  for (const own of [true, false]) for (const [summary, note, usual] of [['刷卡消費', '房貸顧問 *7702', 'expense・居住・房貸'], ['跨轉手續費', '轉出 ****7702', 'expense・其他・手續費'], ['劃撥', '轉出 ****7702', 'transfer・內轉・交割'], ['跨行轉出', '劃撥 轉出 ****7702', 'transfer・內轉・交割']]) {
    const db = ledger(line('轉出 ****7702'), line(note, { summary, amount: 7 })), [t, odd] = db.transactions;
    assert.equal(kinds(db)[1], usual, `${summary}：先確認沒教過的，照帳單上的字分`);
    teach(db, odd, NONE);
    if (!own) db.accounts.push(account('合庫 活存', '90020001237702'));   // 登記了：沒有說「不是」，轉帳的那一種會算成內轉
    setOwnAnswer(db, '****7702', own, [t]);
    assert.equal(again(db, '轉出 ****7702', { amount: 77 }), (own ? MOVED : NONE).join('・'), '先確認：轉帳的那一種照他說的');
    assert.equal(again(db, note, { summary, amount: 70 }), NONE.join('・'), `${summary}：說${own ? '是' : '不是'}`);
  }
  for (const own of [true, false]) for (const taught of [NONE, MOVED]) {
    const db = ledger(line(THERE), line(`${THERE} 劃撥`, { amount: 7 })), [t, odd] = db.transactions;
    assert.equal(t.bankKey, odd.bankKey, '先確認：同一種');
    teach(db, t, taught);
    setOwnAnswer(db, THERE, own, [t]);
    const agrees = own === (taught === MOVED);
    assert.equal(again(db, `${THERE} 劃撥`, { amount: 70 }), agrees ? taught.join('・') : 'transfer・內轉・交割', `同一種的，教過「${taught[2]}」，說${own ? '是' : '不是'}`);
  }
});

test('他答過以後，把其中一筆改成相反的：其餘還照那個回答算的，再問一次；回答先不動。跟回答一樣的、沒有改金流的、手續費，都不算相反', () => {
  const [spent, living, moved] = [['expense', '其他', '未分類'], LIVING, MOVED].map(([type, category, subcategory]) => ({ type, category, subcategory }));
  /** @type {[boolean|null, any, any, any, boolean, string][]} */ const cases = [
    [true, moved, spent, {}, true, '說是，改成支出'], [true, moved, living, {}, true, '說是，改成別的類別'], [false, spent, moved, {}, true, '說不是，改成內轉'],
    [true, spent, moved, {}, false, '說是，改成內轉：一樣'], [false, moved, spent, {}, false, '說不是，改成支出：一樣'], [null, moved, spent, {}, false, '沒答過的'],
    [true, moved, spent, { bankSummary: undefined, bankNote: undefined }, true, '很早匯入的，沒有存帳單上的字'],
    [true, moved, { ...moved, amount: 7 }, {}, false, '沒有改金流'], [true, spent, living, {}, false, '本來就是支出'],
    [true, moved, spent, { bankSummary: '跨轉手續費' }, false, '手續費本來就不是轉帳'], [true, moved, spent, { bankNote: `${THERE} 劃撥` }, false, '劃撥'],
    [true, moved, spent, { source: 'manual' }, false, '自己記的帳'], [true, moved, spent, { bankNote: FRIEND }, false, '別的對方帳號'],
  ];
  for (const [said, from, to, more, asks, why] of cases) {
    const db = ledger(line(THERE, { amount: 1 }), line(THERE, { amount: 2, summary: '網銀轉帳' })), [t, rest] = db.transactions;
    db.accounts.push(account('合庫 活存', '7702'));
    if (said !== null) setOwnAnswer(db, THERE, said);
    Object.assign(rest, said === false ? spent : moved); Object.assign(t, more, to, { chosen: true });   // 其餘的都還照那個回答算
    const q = ownAgain(db, t, { ...t, ...from });
    assert.deepEqual(q && [q.names, q.was, q.rows.map(row => row.id)], asks ? [['合庫 活存'], said, [rest.id]] : null, why);
    assert.equal(ownAnswer(db, THERE), said, why);
  }
});

test('再問的那一次：剛改的那一筆不在裡面；那個帳戶已經刪掉了，照樣問', () => {
  const db = ledger(line(THERE, { amount: 1 }), line(THERE, { amount: 2 })), [t, rest] = db.transactions, prev = { ...t };
  setOwnAnswer(db, THERE, false);
  Object.assign(t, { type: 'transfer', category: '內轉', subcategory: '內轉出', chosen: true });
  const q = ownAgain(db, t, prev);
  assert.deepEqual(q, { acct: THERE, names: [], kept: 1, check: q?.check, was: false, rows: [{ id: rest.id, date: '2026-11-28', summary: '轉帳支取', account: '台新 活存', out: true, amount: 2, moved: false, kind: '' }] });
});

test('改到沒有別筆可以問了：剛推翻的那個回答就不算數了。以後匯入的不再照它；還沒分類的，再問一次', () => {
  for (const [said, to, next] of /** @type {[boolean, [string, string, string], string][]} */ ([[true, ['expense', '其他', '未分類'], 'expense・其他・未分類'], [true, LIVING, 'expense・生活・其他生活雜支'], [false, MOVED, 'transfer・內轉・內轉出']])) {
    const db = ledger(line(THERE)), [t] = db.transactions, why = `${said ? '是' : '不是'}，改成${to.join('・')}`;
    db.accounts.push(account('合庫 活存', '90020001237702'));
    setOwnAnswer(db, THERE, said);
    if (said) Object.assign(t, { type: 'transfer', category: '內轉', subcategory: '內轉出' });
    assert.deepEqual([edit(db, t, to), ownAnswer(db, THERE)], [null, null], why);
    assert.deepEqual(look(db), to[2] === '未分類' ? [[0, '70000']] : [], why);
    assert.equal(again(db, THERE, { amount: 1 }), next, why);
    if (!said) continue;
    // 別種的，程式照最後四碼自己算成內轉。這也不是他要的，改其中一筆，照樣再問其餘的
    for (const amount of [2, 3]) assert.equal(again(db, THERE, { amount, summary: '網銀轉帳' }), MOVED.join('・'), why);
    assert.deepEqual(edit(db, db.transactions[2], LIVING)?.rows.filter(row => row.moved).map(row => row.amount), [3], why);
  }
});

test('從網頁改：編輯把一筆改成相反的，回應帶著其餘那幾筆的問題；沒選之前，回答照舊。只改備註、日期、金額，只標一次性，都不算教', () => web(async call => {
  const answer = async (/** @type {any} */ q, /** @type {boolean} */ own) => (await call('POST', '/own-transfers/answer', { answers: [{ ...q, own }] })).body;
  const db = ledger(line(THERE, { amount: 1 }), line(THERE, { amount: 2 }), line(THERE, { amount: 3, summary: '網銀轉帳' }));
  db.accounts.push(account('合庫 活存', '7702', { id: 'a2' }));
  const ids = db.transactions.map((/** @type {any} */ t) => t.id), [type, category, subcategory] = LIVING, spent = { type, category, subcategory };
  const start = async () => { await store(structuredClone(db)); return answer((await call('GET', '/own-transfers')).body[0], true); };
  /** 下個月同一種又來一筆，會算成什麼。 */
  const next = async (/** @type {string} */ summary) => again(await getDb(), THERE, { summary }).split('・')[0];
  const edit = async (/** @type {number} */ at, /** @type {any} */ body) => (await call('PUT', `/transactions/${ids[at]}`, body)).body;
  assert.deepEqual(await start(), { moved: 3, back: 0 });
  const one = await edit(0, spent);
  assert.deepEqual([one.ownAsk.names, one.ownAsk.was, one.ownAsk.kept, one.ownAsk.rows.map((/** @type {any} */ row) => row.id)], [['合庫 活存'], true, 1, [ids[1], ids[2]]]);
  assert.deepEqual([(await call('GET', '/own-transfers')).body, await next('轉帳支取'), await next('網銀轉帳')], [[], 'expense', 'transfer'], '關掉不選：剛教的那一種照教的，其餘照他說過的');
  assert.deepEqual(await answer(one.ownAsk, false), { moved: 0, back: 2 });
  assert.deepEqual(kinds(await getDb()), ['expense・生活・其他生活雜支', 'expense・生活・其他生活雜支', 'expense・其他・未分類'], '同一種的照他剛選的，別種的照帳單上的字');
  assert.equal((await edit(0, { ...spent, amount: 7 })).ownAsk, undefined, '沒有改金流');
  assert.deepEqual((await call('POST', '/own-transfers/answer', { answers: [{ ...one.ownAsk, own: true }] })), { status: 409, body: { error: '清單跟剛才看到的不一樣了，這次沒有改。請關掉這個視窗。其餘的還要改，就到「銀行收支」再改其中一筆。' } }, '回答已經換過，那一題就過期了');
  assert.deepEqual((await call('POST', '/own-transfers/answer', {})), { status: 400, body: { error: '沒有收到你選的答案，請再選一次。' } });
  await call('PUT', '/accounts/a2', { balance: 70 });
  assert.deepEqual((await call('GET', '/own-transfers')).body, []);
  await call('PUT', '/accounts/a2', { accountNo: '90020001237702' });
  const asks = (await call('GET', '/own-transfers')).body;
  assert.deepEqual(asks.map((/** @type {any} */ q) => [q.names, q.kept, q.rows.length]), [[['合庫 活存'], 1, 2]], '帳號改過，再問；照他教的分過、可是是答了才改的那一筆，也再問');
  assert.deepEqual((await call('POST', '/own-transfers/answer', { answers: [{ ...asks[0], kept: 2, own: true }] })), { status: 409, body: { error: '清單跟剛才看到的不一樣了，這次沒有改。請關掉這個視窗，到「銀行收支」再看一次。' } });

  await start();
  assert.deepEqual(await answer((await edit(0, spent)).ownAsk, true), { moved: 0, back: 0 });
  assert.equal(await next('轉帳支取'), 'transfer', '其餘的選「是」：以後匯入的也是，只有那一筆是例外');
  await start();
  const kind = await edit(0, { ...spent, applyAll: true });
  assert.deepEqual([kind.applied.changed, kind.ownAsk.rows.map((/** @type {any} */ row) => row.id)], [1, [ids[2]]], '勾了同類一起改，問的是剩下的');
  const taught = async () => (await getDb()).learnedBank[db.transactions[0].bankKey]?.type;
  for (const body of [{ type: 'transfer' }, { category: '內轉' }, { subcategory: '內轉出' }, { applyAll: true }]) {
    await start();
    assert.equal((await edit(0, body)).ownAsk, undefined, '跟之前的回答一樣');
    assert.equal(await taught(), 'transfer', `選了其中一格、或勾了同類一起改，就是教：${Object.keys(body)}`);
  }
  for (const [why, ...steps] of /** @type {[string, ...[number, any][]][]} */ ([['一筆一筆改', [0, spent], [1, spent], [2, spent]], ['同類一起改，再改剩下的', [0, { ...spent, applyAll: true }], [2, spent]]])) {
    await start();
    const asked = []; for (const [at, body] of steps) asked.push(Boolean((await edit(at, body)).ownAsk));
    assert.deepEqual([asked.lastIndexOf(true), ownAnswer(await getDb(), THERE)], [steps.length - 2, null], `${why}：最後那一筆改完，沒有別筆可以問，回答就不算數了`);
  }
  await start();
  await edit(0, spent);
  assert.deepEqual((await edit(0, { ...spent, applyAll: true })).ownAsk?.rows.map((/** @type {any} */ row) => row.id), [ids[2]], '先只改一筆，後來才勾同類一起改：連帶改的也是相反的，照樣問剩下的');
  await start();
  await edit(2, spent); await edit(0, spent);
  assert.deepEqual([(await edit(0, { ...spent, applyAll: true })).ownAsk, ownAnswer(await getDb(), THERE)], [undefined, null], '沒有剩下的，回答就不算數了');
  await start();
  assert.deepEqual([(await call('DELETE', '/accounts/a0')).status, ownAnswer(await getDb(), THERE)], [200, true], '本來就沒有的那一個，刪了也沒事');
  assert.equal((await call('DELETE', '/accounts/a2')).status, 200);
  assert.deepEqual([ownAnswer(await getDb(), THERE), kinds(await getDb())], [null, Array(3).fill('transfer・內轉・內轉出')], '刪掉帳戶：回答不算數了，以前那幾筆不動');
  await start();
  for (const body of [{ remark: '存過去' }, { date: '2026-11-27' }, { amount: 7 }, { summary: '改名' }, { oneOff: false }, { chosen: true }]) assert.equal((await edit(0, body)).chosen, false, `不算他分過類別：${Object.keys(body)}`);
  assert.equal(await taught(), undefined);
  await edit(0, spent);
  for (const body of [{ remark: '存過去' }, { oneOff: false }]) assert.equal((await edit(1, body)).type, 'transfer', '先確認：這一筆還是內轉');
  assert.equal(await taught(), 'expense', '不會拿它蓋掉剛教的');
}));

test('同類一起改，還是算在同一邊的（支出換一類、內轉換一種），或改成跟他的回答一樣的：不再問，回答也照樣算數；改成相反的才問', () => web(async call => {
  const SETTLE = /** @type {[string, string, string]} */ (['transfer', '內轉', '交割']);
  for (const [said, from, same, agree] of /** @type {[boolean, ...[string, string, string][]][]} */ ([[true, RENT, LIVING, MOVED], [false, MOVED, SETTLE, RENT]])) for (const rest of [[], [3]]) {
    const db = ledger(line(THERE, { amount: 1 }), line(THERE, { amount: 2 }), ...rest.map(amount => line(THERE, { amount, summary: '網銀轉帳' }))), [one, two, three] = db.transactions, why = `${said ? '是' : '不是'}，${rest.length ? '還有一筆照回答算的' : '只剩他自己分的'}`;
    db.accounts.push(account('合庫 活存', '7702'));
    teach(db, one, from); teach(db, two, from);
    setOwnAnswer(db, THERE, said);
    if (three) Object.assign(three, said ? { type: 'transfer', category: '內轉', subcategory: '內轉出' } : {}, { chosen: false });
    await store(db);
    const seen = [];
    for (const [type, category, subcategory] of [same, agree, from]) {
      const { applied, ownAsk } = (await call('PUT', `/transactions/${one.id}`, { type, category, subcategory, applyAll: true })).body;
      seen.push([applied.changed, ownAsk?.rows.map((/** @type {any} */ row) => row.amount) ?? [], ownAnswer(await getDb(), THERE)]);
    }
    assert.deepEqual(seen, [[1, [], said], [1, [], said], [1, rest, rest.length ? said : null]], why);
  }
}));

test('總覽：先提醒有幾筆要看；選了「是」，前月現金流、平均支出（可支應生活）就對了，提醒也不見', async () => {
  const now = new Date(), month = (/** @type {number} */ back) => { const d = new Date(now.getFullYear(), now.getMonth() - back, 15); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-15`; };
  const db = ledger(line('薪資', { date: month(1), direction: 'in', amount: 77_000 }), line('房租', { date: month(1), amount: 27_000 }), line(THERE, { date: month(1) }));
  db.accounts.push(account('合庫 活存', '90020001237702'));
  importBankTxToDb(db, statement([line(THERE, { date: month(0), amount: 7 })]));   // 登記以後才匯的，已經算成內轉：不算在「有幾筆」裡
  await store({ ...db, subscriptions: [], insurance: [], cards: [], holdings: [] });
  const look = async () => { const all = /** @type {any} */ (await getDb()), s = buildSummary(all), row = s.reminders.find(r => r.key === 'own-transfers'); return { net: buildOverview(all, s.reminders).flow.net, spent: avgMonthlyExpense(all), title: row?.title, module: row?.module, level: row?.level, next: row?.detail.match(/到「.*」按「.*?」/)?.[0], asks: s.ownTransfers.length }; };
  const [q] = await listOwnTransfers();
  assert.deepEqual(await look(), { net: -20_000, spent: 97_000, title: '有 1 筆錢，可能是在你登記的帳戶之間轉的', module: '收支', level: 'warn', next: '到「銀行收支」按「看清單」', asks: 1 });
  await answerOwnTransfers([{ ...q, own: true }]);
  assert.deepEqual(await look(), { net: 50_000, spent: 27_000, title: undefined, module: undefined, level: undefined, next: undefined, asks: 0 });
});

test('回答放得進備份、再讀回來還在，問的是哪幾個帳戶、哪一個不算數了、哪一筆是他自己分的也在；改了答案，舊的那一個不留', () => {
  const db = ledger(line(FRIEND)), mine = account('合庫 活存', '7702');
  db.accounts.push(account('玉山 活存', '7703'), mine);
  setOwnAnswer(db, THERE, true); setOwnAnswer(db, FRIEND, false);
  const restore = (/** @type {any} */ from) => ({ ...from, learnedBank: sanitizeLearnedBank(JSON.parse(JSON.stringify(from.learnedBank))) }), back = restore(db), left = restore(db);
  assert.deepEqual([ownAnswer(back, THERE), ownAnswer(back, FRIEND), ownAnswer(back, '')], [true, false, null]);
  assert.deepEqual(Object.entries(back.learnedBank), [[' 登記的帳戶|#90020001****7702', { type: 'transfer', category: '內轉', subcategory: '', asked: '合庫 活存' }], [' 不是登記的帳戶|#90030001****7703', { type: 'expense', category: '其他', subcategory: '未分類', asked: '玉山 活存' }]], '設定頁照這幾格寫');
  assert.deepEqual(ownTransfers(back), [], '說過不是的那一個帳戶，不會再問');
  change(left, mine, null);
  for (const each of [left, restore(left)]) assert.deepEqual([ownAnswer(each, THERE), ownAnswer(each, FRIEND)], [null, false], '說過是的那一個帳戶刪掉了，那個回答就不算數了');
  setOwnAnswer(back, THERE, false);
  assert.deepEqual([ownAnswer(back, THERE), Object.keys(back.learnedBank).length], [false, 2]);
  // 寫成字的「false」要讀成不是：當成是他分的，就不問了
  assert.deepEqual([true, false, 'false'].map(chosen => validateImportItem('transactions', { ...db.transactions[0], chosen }).item?.chosen), [true, false, false]);
});

test('改過的備份，有一格存成不能轉成文字的東西，或少一格：總覽照樣算得出來，別題照問；每一題都答得進去，改一筆、換帳號、刪掉那個帳戶也做得完', () => {
  const base = ledger(line(THERE, { amount: 1 }), line(THERE, { amount: 2 }), line(FRIEND)), odds = '[{"toString":null},[{"toString":null}],{},[],7,true,null,""]';
  base.accounts.push(account('合庫 活存', '90020001237702', { class: '現金' }), account('玉山 活存', '7703'));
  const friend = ownTransfers(base).find(q => q.acct === FRIEND), passed = new Set();
  assert.ok(friend);
  for (const [col, at] of /** @type {[string, number][]} */ ([['accounts', 1], ['transactions', 0]])) for (const key of Object.keys(base[col][at])) [...JSON.parse(odds), undefined].forEach((/** @type {any} */ odd, /** @type {number} */ n) => {
    const db = structuredClone(base), why = `${col}.${key}＝${JSON.stringify(odd)}`, { item, errors } = validateImportItem(col, { ...db[col][at], [key]: odd });
    if (errors.length) return;   // 規定過要存成什麼的，還原時就擋掉
    db[col][at] = item;
    if (!n) passed.add(col);
    assert.deepEqual(buildSummary(db).ownTransfers.find((/** @type {any} */ q) => q.acct === FRIEND), friend, why);
    for (const ask of ownTransfers(db)) assert.equal(ownRows(db, JSON.parse(JSON.stringify(ask))).length, ask.rows.length, `${why}：畫面拿到的跟送回來的要一樣，不然永遠存不進去`);
    setOwnAnswer(db, THERE, true);
    edit(db, db.transactions[1], LIVING);
    change(db, db.accounts[1], { accountNo: '90080001237799' });
    change(db, db.accounts[1], null);
  });
  assert.deepEqual([...passed], ['accounts', 'transactions'], '先確認：兩邊都有放得進來的');
  // 只能靠名字認的帳戶，名字讀不出來：存別的帳戶時會把這個名字填到它的交易上，兩邊就是同一個東西
  const [name] = JSON.parse(odds), db = structuredClone(base);
  db.accounts.push(account(name, '', { askBank: '合作金庫' }));
  db.transactions[1].account = name;
  assert.deepEqual(ownTransfers(db).find(q => q.acct === FRIEND), friend);
});

test('編號和名稱都是空的、都讀不出來的帳戶，和編號裡有直線的：照樣問；沒有名稱的不寫名字；答過就不再問，刪掉了也認得是它', () => {
  const none = JSON.parse('{"toString":null}');
  for (const [name, more, names] of /** @type {[any, any, string[]][]} */ ([['', {}, []], [none, {}, []], ['合庫 活存', { id: 'a|b' }, ['合庫 活存']], ['合庫 活存', { id: '|' }, ['合庫 活存']]])) {
    const start = () => { const db = ledger(line(THERE)); db.accounts.push(account(name, '90020001237702', more)); return db; }, no = start(), yes = start();
    assert.deepEqual(ownTransfers(no).map(q => q.names), [names]);
    setOwnAnswer(no, THERE, false);
    assert.deepEqual(ownTransfers(no), []);
    setOwnAnswer(yes, THERE, true);
    change(yes, yes.accounts[1], null);
    assert.equal(ownAnswer(yes, THERE), null);
  }
  const db = ledger(line(THERE)), [first, second] = ['合庫 活存', '合庫 後來的'].map(name => account(name, '90020001237702', { id: undefined }));   // 沒有編號、有名稱的，看名稱
  db.accounts.push(first);
  setOwnAnswer(db, THERE, false);
  db.accounts.push(second);
  assert.deepEqual(ownTransfers(db).map(q => q.names), [['合庫 後來的']]);
});

test('兩個靠名字認的帳戶，後一個的交易沒有寫帳號（改過的備份才會有）：說「不是」之後刪掉前一個，不會把後一個也當成問過的；它的帳號看得到了，照樣問', () => {
  const db = byName(), its = db.transactions[1];
  db.accounts.push(account('合庫二筆', undefined, { id: 'a3', askBank: '合作金庫' }));
  db.transactions.push({ ...its, id: 'none', account: '合庫二筆', bankRef: its.bankRef.replace('90020001****7702', '') });
  assert.notEqual(db.transactions.at(-1).bankRef, its.bankRef, '前提：真的拿掉了帳號');
  setOwnAnswer(db, THERE, false);
  change(db, db.accounts[1], null);
  assert.deepEqual(ownTransfers(db), [], '前提：還看不到它的帳號，沒有東西可以問');
  db.transactions.push({ ...its, id: 'more', account: '合庫二筆' });
  assert.deepEqual(ownTransfers(db).map(q => q.names), [['合庫二筆']]);
});

test('帳本少了帳戶、交易、學過的那幾格：當作沒有，讀得到也改得動', () => {
  const { accounts, transactions } = byName();
  assert.deepEqual([{}, { transactions }, { accounts }].map(db => [ownTransfers(db), rulesInUse(db), forgetAsked(db, null, accounts[0])]), Array(3).fill([[], [], undefined]));
});

test('同一個帳號兩種回答都有的（改過的備份）：在設定頁刪掉一個，剩下的那一個就算數', async () => {
  const YES = ' 登記的帳戶|#900200****237702', NO = ' 不是登記的帳戶|#900200****237702';
  for (const [gone, left, own] of /** @type {[string, string, boolean][]} */ ([[NO, YES, true], [YES, NO, false]])) {
    const db = ledger(line(SIX));
    db.accounts.push(account('合庫 活存', '90020001237702'));
    setOwnAnswer(db, SIX, true);
    const yes = { ...db.learnedBank };
    setOwnAnswer(db, SIX, false);
    Object.assign(db.learnedBank, yes);
    await store(db);
    assert.deepEqual((await listLearnedBank()).map(rule => rule.key).sort(), [YES, NO].sort(), '先確認：兩種都有');
    await deleteLearnedBank(gone);
    assert.deepEqual([(await listLearnedBank()).map(rule => rule.key), ownAnswer(await getDb(), SIX)], [[left], own]);
  }
});

test('兩種回答都有的，以前那幾筆照其中一個算：先在設定頁刪掉那一個，再改其中一筆，其餘的照樣再問', async () => {
  for (const own of [true, false]) {
    const db = ledger(line(SIX, { amount: 1 }), line(SIX, { amount: 2 }));
    db.accounts.push(account('合庫 活存', '90020001237702'));
    setOwnAnswer(db, SIX, !own);
    const other = { ...db.learnedBank };
    await store({ ...db, learnedBank: {} });
    await answerOwnTransfers((await listOwnTransfers()).map(q => ({ ...q, own })));
    const both = await getDb(), [said] = Object.keys(both.learnedBank || {});
    await saveDb({ ...both, learnedBank: { ...both.learnedBank, ...other } });
    await deleteLearnedBank(said);
    const left = /** @type {any} */ (await getDb());
    assert.equal(ownAnswer(left, SIX), !own, '先確認：剩下的是另一種');
    const ask = edit(left, left.transactions[0], own ? LIVING : MOVED);
    assert.deepEqual([ask?.was, ask?.rows.map(row => row.amount)], [own, [2]]);
  }
});

test('改過的備份，「是」那個回答寫成支出：匯入照支出算，要不要問也看它；沒有寫問過哪幾個帳戶的，照樣問', () => {
  const db = ledger(line(THERE));
  db.accounts.push(account('合庫 活存', '90020001237702'));
  setOwnAnswer(db, THERE, true);
  const [key] = Object.keys(db.learnedBank);
  assert.deepEqual([again(db, THERE), accts(db)], [MOVED.join('・'), []], '先確認：「是」照內轉算，不再問');
  Object.assign(db.learnedBank[key], { type: 'expense' });
  assert.deepEqual([again(db, THERE, { amount: 9 }), accts(db)], [NONE.join('・'), []], '寫著問過這個帳戶了');
  delete db.learnedBank[key].asked;
  assert.deepEqual(accts(db), [THERE]);
});

test('改過的備份，教過的類別上面寫了不算數：匯入還是照它分，所以設定頁照樣列、刪得掉', async () => {
  const db = ledger(line(FRIEND)), [t] = db.transactions;
  teach(db, t, RENT);
  db.learnedBank[t.bankKey].past = true;
  await store(db);
  assert.equal(again(await getDb(), FRIEND), RENT.join('・'));
  assert.deepEqual((await listLearnedBank()).map(rule => rule.key), [t.bankKey]);
  await deleteLearnedBank(t.bankKey);
  assert.deepEqual([(await listLearnedBank()).length, again(await getDb(), FRIEND)], [0, NONE.join('・')]);
});

test('改過的備份，備註長得不像帳單印的：不找對方帳號（找的時間是字數的平方，一筆就能讓總覽等很久），別題照問', () => {
  const db = ledger(line(`${'7'.repeat(1000)} ${THERE}`), line(`${'7'.repeat(700)} ${FRIEND}`));
  db.accounts.push(account('合庫 活存', '7702'), account('玉山 活存', '7703'));
  assert.deepEqual(accts(db), [FRIEND]);
  for (const [size, found] of [[1000, [THERE]], [1001, []]]) {
    const edge = ledger(line(THERE.padStart(/** @type {number} */ (size), '。')));
    edge.accounts.push(account('合庫 活存', '7702'));
    assert.deepEqual(accts(edge), found, `${size} 個字`);
  }
});

test('錢出去還是進來，看匯入時記的方向，兩格有一格就夠；答「不是」照同一個方向改。改過的備份兩格都沒有的，不列也不改', async () => {
  const has = ['dir', 'bank', 'bank2', ''], db = ledger(...['out', 'in'].flatMap((direction, n) => has.map((_, at) => line(THERE, { direction, amount: n * 4 + at + 1 }))));
  db.accounts.push(account('合庫 活存', '7702'));
  db.transactions.forEach((/** @type {any} */ t, /** @type {number} */ n) => {
    const kept = has[n % 4];
    if (kept !== 'dir') delete t.dir;
    if (kept === 'bank2') t.bankRef = t.bankRef.replace(/^bank\|/, 'bank2|合作金庫|');   // 別家銀行的多一格
    else if (kept !== 'bank') delete t.bankRef;
    if (n !== 0 && n !== 3) Object.assign(t, { type: 'transfer', category: '內轉', subcategory: '' });   // 子分類看不出方向
  });
  await store(db);
  const before = (await getDb()).transactions, [q] = await listOwnTransfers();
  assert.deepEqual(q.rows.map(row => [row.amount, row.out]).sort(), [[1, true], [2, true], [3, true], [5, false], [6, false], [7, false]]);
  await answerOwnTransfers([{ ...q, own: false }]);
  const now = (await getDb()).transactions;
  assert.deepEqual(now.map((/** @type {any} */ t) => t.type), ['expense', 'expense', 'expense', 'expense', 'income', 'income', 'income', 'transfer']);
  for (const at of [3, 7]) assert.deepEqual(now[at], before[at]);
});

test('由對帳單自己建起來的帳戶，也拿來比', () => {
  const db = ledger(line(THERE));
  applyBalancesToDb(db, { bank: '合作金庫', referenceDate: '2026-11-30', accounts: [{ label: '活存', suffix: '7702', masked: '90020001****7702', currency: 'TWD', balance: 70_000 }], accountCurrency: { '90020001****7702': 'TWD' }, transactions: [] });
  assert.deepEqual(accts(db), [THERE]);
});
