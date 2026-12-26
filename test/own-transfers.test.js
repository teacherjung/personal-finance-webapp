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

const { forgetAsked, isFee, ownAgain, ownAnswer, ownTransfers, setOwnAnswer } = await import('../lib/own-transfers.js');
const { answerOwnTransfers, applyBalancesToDb, importBankTxToDb, learnFromBankEdit, listLearnedBank, listOwnTransfers, deleteLearnedBank, previewBankTxForDb } = await import('../lib/services/bank-import.js');
const { avgMonthlyExpense, buildSummary } = await import('../lib/derive.js');
const { buildOverview } = await import('../lib/overview.js');
const { sanitizeLearnedBank } = await import('../lib/schema.js');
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
const LIVING = /** @type {[string, string, string]} */ (['expense', '生活', '其他生活雜支']), MOVED = /** @type {[string, string, string]} */ (['transfer', '內轉', '內轉出']);
/** 再匯一份（日期不一樣，不會當成重複）。 */
const again = (/** @type {any} */ db, /** @type {string} */ note, more = {}) => { importBankTxToDb(db, statement([line(note, { date: '2026-12-28', ...more })])); return kinds(db).at(-1); };
const store = async (/** @type {any} */ db) => { await saveDb({ ...await getDb(), transferSubs: undefined, ...db }); };

test('先匯入、後來才登記那個帳戶：以前轉過去、轉回來的都找得出來，新的在前面；別人的帳戶不在裡面', () => {
  const db = ledger(line(THERE, { date: '2026-10-28', amount: 7_000 }), line(`${THERE} 手續費15元`), line(THERE, { summary: 'CD轉入', direction: 'in', amount: 700, date: '2026-11-30' }), line(FRIEND, { amount: 270 }), line('房租', { amount: 27_000 }));
  assert.deepEqual(kinds(db), ['expense・其他・未分類', 'expense・其他・未分類', 'income・其他・其他收入', 'expense・其他・未分類', 'expense・其他・未分類'], '先確認：還沒登記，匯入時認不出來');
  assert.deepEqual(ownTransfers(db), []);
  db.accounts.push(account('合庫 活存', '90020001237702'));
  const seen = structuredClone(db), [q, ...rest] = ownTransfers(db), of = (/** @type {number} */ at) => db.transactions[at].id;
  assert.deepEqual(rest, []);
  assert.deepEqual(q, { acct: THERE, names: ['合庫 活存'], kept: 0, rows: [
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
    [THERE, '702', false, '只填了三碼，前面看不到'],
    [THERE, '90020001237703', false, '末碼不一樣'],
    [THERE, '7702 停用', true, '號碼後面寫了字'], [THERE, '2 號帳戶 90020001237702', true, '前面的字裡也有號碼'],
    [THERE, '沒有', false, '不是號碼'], [THERE, '', false, '沒填'], [THERE, undefined, false, '沒有這一格'],
    ['轉出 ****7702', '90020001237702', true, '帳單只印了最後幾碼'], ['轉出 *7702', '90020001237702', true, '只印一顆星號'],
    ['90020001**** 7702', '90020001237702', true, '星號後面空一格'],
    ['轉出 ****702', '90020001237702', false, '只印了三碼，前面看不到'], ['900***702', '90020001237702', false, '只印了三碼，前面也只有三碼'], ['90020001****02', '90020001237702', false, '只印了兩碼'], ['轉出 90020001237702', '90020001237702', false, '整串都印出來、沒有遮的，不當成帳號'],
  ];
  for (const [theirs, mine, same, why] of cases) {
    const db = ledger(line(theirs));
    db.accounts.push(account('合庫 活存', mine));
    assert.equal(accts(db).length, same ? 1 : 0, why);
  }
});

test('只拿現金帳戶來比；同一個帳號底下有定存的，說的是活存那一個；兩個帳戶都像就都寫', () => {
  const db = ledger(line(THERE)), mine = db.accounts;
  const names = (/** @type {any[]} */ ...more) => { db.accounts = [...mine, ...more]; return ownTransfers(db).map(q => q.names); };
  assert.deepEqual(names(account('合庫 房貸', '90020001237702', { type: 'liability' })), []);
  assert.deepEqual(names(account('合庫 外幣', '90020001237702', { currency: 'USD' })), [['合庫 外幣']]);
  assert.deepEqual(names(account('合庫 活存', '90020001237702', { type: undefined })), [['合庫 活存']], '沒寫種類的當現金，跟別的地方一樣');
  assert.deepEqual(names(account('合庫 定存', '90020001237702', { cdKey: 'k1' }), account('合庫 活存', '90020001237702'), account('合庫 定存 2', '90020001237702', { cdKey: 'k2' })), [['合庫 活存']]);
  assert.deepEqual(names(account('合庫 定存', '90020001237702', { cdKey: 'k1' })), [['合庫 定存']]);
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

test('照帳單上的字分好的也列出來，寫著現在算成什麼；他教過這一種的不列，只說另外有幾筆', () => {
  const db = ledger(line(THERE, { amount: 1 }), line(`${THERE} 房貸`, { amount: 2 }), line(THERE, { amount: 3, summary: '網銀轉帳' }), line(THERE, { amount: 4, summary: '利息', direction: 'in' }));
  db.accounts.push(account('合庫 活存', '90020001237702'));
  const all = [0, '1', '2・居住・房貸', '3', '4・被動・利息'], net = db.transactions[2];
  assert.deepEqual(look(db), [all]);
  // 「其他」底下自己分的、別的大類別底下剛好也叫「未分類」「其他收入」的，都算分過
  for (const [at, ...to] of /** @type {[number, string, string, string][]} */ ([[2, ...LIVING], [2, 'expense', '其他', '紅包'], [2, 'expense', '生活', '未分類'], [3, 'income', '其他', '紅包'], [3, 'income', '工作', '其他收入']])) {
    const t = db.transactions[at], was = { ...t };
    teach(db, t, to);
    assert.deepEqual(look(db), [[1, ...all.slice(1).filter(row => !String(row).startsWith(`${t.amount}`))]], to.join('・'));
    Object.assign(t, was); db.learnedBank = {};
  }
  teach(db, net, LIVING);
  net.subcategory = '未分類'; net.category = '其他';
  assert.deepEqual(look(db), [all], '教過之後，以前那幾筆還沒分類的：照樣問');
  Object.assign(net, { category: '生活', subcategory: '其他生活雜支' });
  delete db.learnedBank[net.bankKey];
  assert.deepEqual(look(db)[0][3], '3・生活・其他生活雜支', '看不出是不是他分的：列出來，寫著現在算成什麼，由他選');
  net.subcategory = '';
  assert.deepEqual(look(db)[0][3], '3・生活');
  db.learnedBank[db.transactions[1].bankKey] = { type: 'expense', category: '其他', subcategory: '未分類' };
  assert.equal(look(db)[0][2], '2・居住・房貸', '教的是「未分類」，不算分過');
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
  const db = ledger(line(FRIEND, { amount: 7_000 }), line(THERE, { amount: 4_000 }), line(THERE.replace('****', '******'), { amount: 3_000 }), line(THERE.slice(4), { amount: 2_000 }), line('012-****7702', { amount: 17_000 }), line('013-****7702', { amount: 6 }), line('90020001**** 7702', { amount: 1_000 }));
  db.accounts.push(account('合庫 活存', '7702'), account('玉山 活存', '7703'));
  assert.deepEqual(ownTransfers(db).map(q => [q.acct, q.rows.length]), [['012-****7702', 1], [THERE, 4], [FRIEND, 1], ['013-****7702', 1]]);
  assert.match(String(buildSummary(/** @type {any} */ ({ ...db, subscriptions: [], insurance: [], cards: [], holdings: [] })).reminders.find(r => r.key === 'own-transfers')?.title), /有 7 筆錢/, '每一題加起來');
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
  teach(db, db.transactions[3], MOVED);
  assert.deepEqual(look(db), [[1, '7', '2・內轉', '1・內轉']]);
  for (const key of ['bankKey', 'bankSummary', 'bankNote']) delete db.transactions[3][key];
  assert.deepEqual(look(db), [[1, '7', '2・內轉', '1・內轉']], '很早匯入的沒有記下是哪一種，從帳單上的字算');
  db.learnedBank = {}; db.transactions[3].note = '搬去付頭期款';
  teach(db, db.transactions[3], MOVED);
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
  await deleteLearnedBank('不是登記的帳戶|#90030001****7703');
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

test('說過「不是」以後，那個帳戶的帳號改過：問的是舊的號碼，所以再問；沒有動到帳號的不再問', () => {
  const db = ledger(line(THERE)), mine = account('合庫 活存', '99990001237702'), other = account('合庫 舊的', '7702');
  db.accounts.push(mine, other);
  setOwnAnswer(db, THERE, false);
  assert.deepEqual(ownTransfers(db), []);
  forgetAsked(db, { ...mine, balance: 70 }, mine);
  assert.deepEqual(ownTransfers(db), []);
  forgetAsked(db, Object.assign(mine, { accountNo: '90020001237702' }), { ...mine, accountNo: '99990001237702' });
  assert.deepEqual(ownTransfers(db).map(q => q.names), [['合庫 活存']], '只問改過的那一個');
  assert.equal(again(db, THERE), 'expense・其他・未分類', '還沒再答：照他說過的');
});

test('說「不是」之前就自己改成內轉的那一筆：帳號換過、再問一次，又說「不是」，它還是內轉', async () => {
  const db = ledger(line(FRIEND, { amount: 1 }), line(FRIEND, { amount: 2 }));
  db.accounts.push(account('玉山 活存', '99990001237703', { id: 'a2' }));
  teach(db, db.transactions[0], MOVED);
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

test('說過「是」的，那個帳戶刪掉、帳號清掉或換成別的：再也沒有一個像它，回答就拿掉，之後轉過去的錢算支出；還有一個像它的、只是把號碼補完整的、改名的，回答都留著', () => {
  const start = (/** @type {any[]} */ ...accounts) => { const db = ledger(line(THERE)); db.accounts.push(...accounts); setOwnAnswer(db, THERE, true); assert.equal(ownAnswer(db, THERE), true); return db; };
  const gone = (/** @type {any} */ db, /** @type {any} */ a) => { db.accounts = db.accounts.filter((/** @type {any} */ x) => x !== a); forgetAsked(db, null, a); };
  const change = (/** @type {any} */ db, /** @type {any} */ a, /** @type {any} */ to) => { const prev = { ...a }; forgetAsked(db, Object.assign(a, to), prev); };
  for (const accountNo of [null, '', '90080001237799']) {   // null＝整個刪掉
    const mine = account('合庫 活存', '90020001237702'), db = start(mine);
    if (accountNo === null) gone(db, mine); else change(db, mine, { accountNo });
    assert.deepEqual([ownAnswer(db, THERE), ownTransfers(db), again(db, THERE)], [null, [], 'expense・其他・未分類'], String(accountNo));
  }
  const short = account('合庫 活存', '7702'), other = account('合庫 舊的', '99990001237702'), far = account('玉山 活存', '7703'), later = account('合庫 後來的', '90020001237702'), db = start(short, other, far);
  change(db, short, { accountNo: '90020001237702' }); change(db, short, { name: '合庫 新的' }); gone(db, far); gone(db, short);
  assert.equal(ownAnswer(db, THERE), true);
  db.accounts.push(later);
  gone(db, other);
  assert.equal(ownAnswer(db, THERE), true, '答完才登記的也算');
  gone(db, later);
  assert.equal(ownAnswer(db, THERE), null, '最後一個也不在了');
  // 沒有登記過的，他說是就是：刪掉不相干的帳戶，跟它無關
  const none = start(far);
  gone(none, far);
  assert.equal(ownAnswer(none, THERE), true);
});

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
  await refused([{ ...a, own: true, was: true }], 409, '沒有答過的，不是「再問一次」');
  await refused([{ acct: FRIEND.replace('7703', '7709'), names: [], rows: [], kept: 0, own: true }], 409, '沒有問過的帳號');
  for (const bad of [undefined, null, {}, 'x', [], [null], [a], [{ ...a, own: 'true' }]]) await refused(bad, 400, JSON.stringify(bad));
  assert.deepEqual(await answerOwnTransfers([{ ...a, own: true }]), { moved: 1, back: 0 }, '對照：一字不差的就收');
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
      if (!listed.includes(t.amount)) { assert.deepEqual(t, before.transactions[n], `${why}：沒列出來的不動`); continue; }
      const next = again(structuredClone(now), String(t.bankNote), { summary: t.bankSummary, direction: t.dir, amount: 777 }).split('・')[0];
      assert.deepEqual([t.type === 'transfer', next === 'transfer'], [own, own], `${why}：${t.bankSummary} ${t.bankNote}`);
    }
  }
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
  const { rows } = previewBankTxForDb(db, statement([line(six, { amount: 5 }), line(FRIEND, { amount: 6 }), line(six, { amount: 7, summary: '跨轉手續費' }), line(`${FRIEND} 劃撥`, { amount: 8 })]));
  assert.deepEqual(rows.map(r => [r.type, r.learned]), [['transfer', true], ['expense', false], ['expense', false], ['transfer', false]], '預覽寫的跟匯進去的一樣；照他說的才標「已學」');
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
  for (const [summary, fee] of /** @type {[string, boolean][]} */ ([['跨轉手續費', true], ['手續費退還', true], ['跨行轉帳(含手續費)', false], ['免手續費轉帳', false], ['轉帳支取', false], ['', false]])) assert.equal(isFee(summary), fee, summary);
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
    Object.assign(rest, said === false ? spent : moved); Object.assign(t, more, to);   // 其餘的都還照那個回答算
    const q = ownAgain(db, t, { ...t, ...from });
    assert.deepEqual(q && [q.names, q.was, q.rows.map(row => row.id)], asks ? [['合庫 活存'], said, [rest.id]] : null, why);
    assert.equal(ownAnswer(db, THERE), said, why);
  }
});

test('再問的那一次：剛改的那一筆不在裡面；那個帳戶已經刪掉了，照樣問', () => {
  const db = ledger(line(THERE, { amount: 1 }), line(THERE, { amount: 2 })), [t, rest] = db.transactions, prev = { ...t };
  setOwnAnswer(db, THERE, false);
  Object.assign(t, { type: 'transfer', category: '內轉', subcategory: '內轉出' });
  assert.deepEqual(ownAgain(db, t, prev), { acct: THERE, names: [], kept: 1, was: false, rows: [{ id: rest.id, date: '2026-11-28', summary: '轉帳支取', account: '台新 活存', out: true, amount: 2, moved: false, kind: '' }] });
});

test('改到沒有別筆可以問了：剛推翻的那個回答直接拿掉。以後匯入的不再照它；還沒分類的，再問一次', () => {
  for (const [said, to, next] of /** @type {[boolean, [string, string, string], string][]} */ ([[true, ['expense', '其他', '未分類'], 'expense・其他・未分類'], [true, LIVING, 'expense・生活・其他生活雜支'], [false, MOVED, 'transfer・內轉・內轉出']])) {
    const db = ledger(line(THERE)), [t] = db.transactions, why = `${said ? '是' : '不是'}，改成${to.join('・')}`;
    db.accounts.push(account('合庫 活存', '90020001237702'));
    setOwnAnswer(db, THERE, said);
    if (said) Object.assign(t, { type: 'transfer', category: '內轉', subcategory: '內轉出' });
    const prev = { ...t };
    teach(db, t, to);
    assert.deepEqual([ownAgain(db, t, prev), ownAnswer(db, THERE)], [null, null], why);
    assert.deepEqual(look(db), to[2] === '未分類' ? [[0, '70000']] : [], why);
    assert.equal(again(db, THERE, { amount: 1 }), next, why);
  }
});

test('從網頁改：編輯把一筆改成相反的，回應帶著其餘那幾筆的問題；沒選之前，回答照舊。只改備註、只標一次性，不算教', async () => {
  const app = express().use(express.json(), crudRoutes, statementRoutes), server = app.listen(0, '127.0.0.1');
  await new Promise(ready => server.once('listening', ready));
  const call = async (/** @type {string} */ method, /** @type {string} */ path, /** @type {any} */ body) => { const r = await fetch(`http://127.0.0.1:${/** @type {any} */ (server.address()).port}/api${path}`, { method, headers: { 'content-type': 'application/json' }, body: body && JSON.stringify(body) }); return { status: r.status, body: await r.json() }; };
  const answer = async (/** @type {any} */ q, /** @type {boolean} */ own) => (await call('POST', '/own-transfers/answer', { answers: [{ ...q, own }] })).body;
  try {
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
    assert.deepEqual((await call('POST', '/own-transfers/answer', { answers: [{ ...one.ownAsk, own: true }] })), { status: 409, body: { error: '清單跟剛才看到的不一樣了，這次沒有改。請關掉這個視窗，到「銀行收支」再看一次。' } }, '回答已經換過，那一題就過期了');
    assert.deepEqual((await call('POST', '/own-transfers/answer', {})), { status: 400, body: { error: '沒有收到你選的答案，請再選一次。' } });
    await call('PUT', '/accounts/a2', { balance: 70 });
    assert.deepEqual((await call('GET', '/own-transfers')).body, []);
    await call('PUT', '/accounts/a2', { accountNo: '90020001237702' });
    assert.deepEqual((await call('GET', '/own-transfers')).body.map((/** @type {any} */ q) => [q.names, q.kept, q.rows.length]), [[['合庫 活存'], 2, 1]], '帳號改過，再問');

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
      assert.deepEqual([asked.lastIndexOf(true), ownAnswer(await getDb(), THERE)], [steps.length - 2, null], `${why}：最後那一筆改完，沒有別筆可以問，回答就拿掉`);
    }
    await start();
    assert.deepEqual([(await call('DELETE', '/accounts/a0')).status, ownAnswer(await getDb(), THERE)], [200, true], '本來就沒有的那一個，刪了也沒事');
    assert.equal((await call('DELETE', '/accounts/a2')).status, 200);
    assert.deepEqual([ownAnswer(await getDb(), THERE), kinds(await getDb())], [null, Array(3).fill('transfer・內轉・內轉出')], '刪掉帳戶：回答拿掉，以前那幾筆不動');
    await start();
    for (const body of [{ remark: '存過去' }, { date: '2026-11-27' }, { summary: '改名' }, { oneOff: false }]) assert.equal((await edit(0, body)).id, ids[0]);
    assert.equal(await taught(), undefined);
    await edit(0, spent);
    for (const body of [{ remark: '存過去' }, { oneOff: false }]) assert.equal((await edit(1, body)).type, 'transfer', '先確認：這一筆還是內轉');
    assert.equal(await taught(), 'expense', '不會拿它蓋掉剛教的');
  } finally { server.close(); }
});

test('總覽：先提醒有幾筆要看；選了「是」，前月現金流、平均支出（可支應生活）就對了，提醒也不見', async () => {
  const now = new Date(), month = (/** @type {number} */ back) => { const d = new Date(now.getFullYear(), now.getMonth() - back, 15); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-15`; };
  const db = ledger(line('薪資', { date: month(1), direction: 'in', amount: 77_000 }), line('房租', { date: month(1), amount: 27_000 }), line(THERE, { date: month(1) }));
  db.accounts.push(account('合庫 活存', '90020001237702'));
  importBankTxToDb(db, statement([line(THERE, { date: month(0), amount: 7 })]));   // 登記以後才匯的，已經算成內轉：不算在「有幾筆」裡
  await store({ ...db, subscriptions: [], insurance: [], cards: [], holdings: [] });
  const look = async () => { const all = /** @type {any} */ (await getDb()), s = buildSummary(all), row = s.reminders.find(r => r.key === 'own-transfers'); return { net: buildOverview(all, s.reminders).flow.net, spent: avgMonthlyExpense(all), title: row?.title, module: row?.module, asks: s.ownTransfers.length }; };
  const [q] = await listOwnTransfers();
  assert.deepEqual(await look(), { net: -20_000, spent: 97_000, title: '有 1 筆錢，可能是在你登記的帳戶之間轉的', module: '收支', asks: 1 });
  await answerOwnTransfers([{ ...q, own: true }]);
  assert.deepEqual(await look(), { net: 50_000, spent: 27_000, title: undefined, module: undefined, asks: 0 });
});

test('回答放得進備份、再讀回來還在，問的是哪幾個帳戶也在；改了答案，舊的那一個不留', () => {
  const db = ledger(line(FRIEND)), mine = account('合庫 活存', '7702');
  db.accounts.push(account('玉山 活存', '7703'), mine);
  setOwnAnswer(db, THERE, true); setOwnAnswer(db, FRIEND, false);
  const restore = () => ({ ...db, learnedBank: sanitizeLearnedBank(JSON.parse(JSON.stringify(db.learnedBank))) }), back = restore(), left = restore();
  assert.deepEqual([ownAnswer(back, THERE), ownAnswer(back, FRIEND), ownAnswer(back, '')], [true, false, null]);
  assert.deepEqual(ownTransfers(back), [], '說過不是的那一個帳戶，不會再問');
  left.accounts = left.accounts.filter((/** @type {any} */ a) => a !== mine);
  forgetAsked(left, null, mine);
  assert.deepEqual([ownAnswer(left, THERE), ownAnswer(left, FRIEND)], [null, false], '說過是的那一個帳戶刪掉了，回答跟著拿掉');
  setOwnAnswer(back, THERE, false);
  assert.deepEqual([ownAnswer(back, THERE), Object.keys(back.learnedBank).length], [false, 2]);
});

test('由對帳單自己建起來的帳戶，也拿來比', () => {
  const db = ledger(line(THERE));
  applyBalancesToDb(db, { bank: '合作金庫', referenceDate: '2026-11-30', accounts: [{ label: '活存', suffix: '7702', masked: '90020001****7702', currency: 'TWD', balance: 70_000 }], accountCurrency: { '90020001****7702': 'TWD' }, transactions: [] });
  assert.deepEqual(accts(db), [THERE]);
});
