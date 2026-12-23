// @ts-check
// 手動改餘額蓋手動章（日期＝今天、來源＝手動）（William 2026-12-16 選 a；蓋章在 lib/services/manual-balance.js）。
// 這支守兩件事：①帳戶表單（真的 HTTP 路由）新建或改了餘額時才蓋章（IB 現金帳戶也蓋），改名不蓋；日子是電腦當天；
// ②之後匯入對帳單，只有帳單的參考日比手動那天新才蓋掉手動的數字，蓋掉時來源改回對帳單。
// 每一題自己種帳戶、自己跑操作，不吃別題留下的狀態（鐵則 9③）。
// 本支不守：那行小字長什麼樣（test/bank-accounts-asof-ui.test.js）。
import { test, after, beforeEach, mock } from 'node:test';
import assert from 'node:assert/strict';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { rmSync } from 'node:fs';
import { once } from 'node:events';

// 必須在 import server.js「之前」設好（store.js 在載入時就決定檔案路徑）
const TEST_STORE = join(tmpdir(), `finance-test-manual-balance-${process.pid}.db`);
process.env.STORE_FILE = TEST_STORE;

const { app } = await import('../server.js');
const { getDb, saveDb } = await import('../lib/repo.js');
const { applyBalancesToDb, previewBalancesForDb } = await import('../lib/services/bank-import.js');
const { parseBankSummary } = await import('../lib/bank-statement.js');
const server = app.listen(0, '127.0.0.1');
await once(server, 'listening');
const base = `http://127.0.0.1:${/** @type {any} */ (server.address()).port}/api`;

after(() => {
  server.close();
  for (const suf of ['', '.bak', '.pre-ledger-migration.bak', '-wal', '-shm']) { try { rmSync(TEST_STORE + suf); } catch { /* 可能不存在 */ } }
});

/** 本機日曆的今天（蓋章用當地日曆日，不是 UTC 日）。 */
const today = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};
/** @param {string} method @param {string} p @param {any} body */
const send = async (method, p, body) => {
  const r = await fetch(base + p, { method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  assert.equal(r.status, 200, `${method} ${p} 要成功`);
  return r.json();
};
/** @param {string} id */
const stored = async (id) => (await getDb()).accounts.find((/** @type {any} */ a) => a.id === id);

const STATEMENT_ACC = Object.freeze({ id: 'stmt', name: '合成活存', type: 'cash', class: '現金', currency: 'TWD',
  balance: 1000, accountNo: '900100****3301', bank: '台新', balanceAsOf: '2026-11-30' });

beforeEach(async () => {
  const db = await getDb();
  db.accounts = [{ ...STATEMENT_ACC }];
  db.snapshots = [];
  db.dailyValues = [];
  await saveDb(db);
});

test('表單｜新建帳戶：蓋「手動、今天」', async () => {
  const created = await send('POST', '/accounts', { name: '合成定存', type: 'cash', class: '現金', currency: 'TWD', balance: 8000 });
  const acc = await stored(created.id);
  assert.equal(acc.balanceAsOf, today());
  assert.equal(acc.balanceSource, 'manual');
  assert.equal(created.balanceSource, 'manual', '回應也帶著章，畫面存完就看得到');
});

test('表單｜改了餘額：原本的對帳單日期換成「手動、今天」', async () => {
  assert.equal((await stored('stmt')).balanceSource, undefined, '前提：種的是沒有來源欄的對帳單帳戶（舊資料的樣子）');
  await send('PUT', '/accounts/stmt', { name: '合成活存', type: 'cash', currency: 'TWD', balance: 1234 });
  const acc = await stored('stmt');
  assert.equal(acc.balance, 1234, '前提：餘額真的改了');
  assert.equal(acc.balanceAsOf, today());
  assert.equal(acc.balanceSource, 'manual');
});

test('表單｜新建沒填餘額（null）：不蓋章，前端夾帶的日期與來源也進不來', async () => {
  const created = await send('POST', '/accounts', { name: '合成空白', type: 'cash', class: '現金', currency: 'TWD', balance: null,
    balanceAsOf: '2099-01-01', balanceSource: 'statement' });
  const acc = await stored(created.id);
  assert.ok(acc, '前提：帳戶真的建起來了');
  assert.equal(acc.balance, null, '前提：存進去的是空白，不是 0');
  assert.equal(acc.balanceAsOf, undefined, 'Number(null) 是 0，不可當成填了 0 而蓋章；前端送的日期也要被剝掉');
  assert.equal(acc.balanceSource, undefined);
});

test('表單｜原本空白的餘額填成 0：算改了餘額，蓋手動', async () => {
  const db = await getDb();
  db.accounts[0].balance = null;
  await saveDb(db);
  await send('PUT', '/accounts/stmt', { name: '合成活存', type: 'cash', currency: 'TWD', balance: 0 });
  const acc = await stored('stmt');
  assert.equal(acc.balance, 0, '前提：餘額真的寫成 0');
  assert.equal(acc.balanceAsOf, today());
  assert.equal(acc.balanceSource, 'manual');
});

test('表單｜只改幣別（數字不變）：算改了餘額，蓋手動', async () => {
  await send('PUT', '/accounts/stmt', { name: '合成活存', type: 'cash', currency: 'USD', balance: 1000 });
  const acc = await stored('stmt');
  assert.equal(acc.currency, 'USD', '前提：幣別真的改了');
  assert.equal(acc.balanceAsOf, today());
  assert.equal(acc.balanceSource, 'manual');
});

test('表單｜舊資料沒有幣別、表單補送台幣、數字不變：不算改，對帳單日期留著', async () => {
  const db = await getDb();
  delete db.accounts[0].currency;
  await saveDb(db);
  await send('PUT', '/accounts/stmt', { name: '合成活存', type: 'cash', currency: 'TWD', balance: 1000 });
  const acc = await stored('stmt');
  assert.equal(acc.currency, 'TWD', '前提：這次儲存真的寫進去了');
  assert.equal(acc.balanceAsOf, '2026-11-30');
  assert.equal(acc.balanceSource, undefined);
});

test('表單｜只改名字（餘額照原值一起送來）：不蓋章，對帳單日期留著', async () => {
  await send('PUT', '/accounts/stmt', { name: '改名後的活存', type: 'cash', currency: 'TWD', balance: 1000 });
  const acc = await stored('stmt');
  assert.equal(acc.name, '改名後的活存', '前提：這次儲存真的寫進去了');
  assert.equal(acc.balanceAsOf, '2026-11-30');
  assert.equal(acc.balanceSource, undefined);
});

test('表單｜IB 現金帳戶改了餘額：蓋手動章，蓋掉上次 IB 同步的日期與來源', async () => {
  const db = await getDb();
  db.accounts.push({ id: 'ib', name: 'IB 美元現金', type: 'cash', currency: 'USD', balance: 50, ibCashCur: 'USD',
    balanceAsOf: '2026-01-02', balanceSource: 'ib' });
  await saveDb(db);
  await send('PUT', '/accounts/ib', { name: 'IB 美元現金', type: 'cash', currency: 'USD', balance: 75 });
  const acc = await stored('ib');
  assert.equal(acc.balance, 75, '前提：餘額真的改了');
  assert.equal(acc.balanceAsOf, today(), '★手填的數字比上次同步新，日期要換成存檔那天');
  assert.equal(acc.balanceSource, 'manual', '★講成 IB 同步來的就錯了');
  assert.equal(acc.ibCashCur, 'USD', '前提：它還是 IB 現金帳戶');
});

test('表單｜時鐘曾調快留下未來的快照、校時後才改餘額：蓋電腦當天，之後比當天新的對帳單照樣蓋掉', async () => {
  // 只換 Date（計時器照常），讓正式的 POST /api/snapshot 在「調快的時鐘」下記一筆；校時＝把 Date 換回真的。
  mock.timers.enable({ apis: ['Date'], now: new Date(2099, 0, 15, 12) });
  try { await send('POST', '/snapshot', {}); } finally { mock.timers.reset(); }
  const snaps = (await getDb()).snapshots;
  assert.ok(snaps.some((/** @type {any} */ x) => x.date === '2099-01-15'), '前提：調快的時鐘真的留下了未來那天的快照');
  await send('PUT', '/accounts/stmt', { name: '合成活存', type: 'cash', currency: 'TWD', balance: 4321 });
  const acc = await stored('stmt');
  assert.equal(acc.balance, 4321, '前提：餘額真的改了');
  assert.equal(acc.balanceAsOf, today(), '不可拿未來的快照日墊底（#779 r1#1）');
  assert.equal(acc.balanceSource, 'manual');

  // 之後匯入一份比手動那天新、但比那筆未來快照早的對帳單：要蓋掉手填的數字，預覽也不能講跳過。
  const db = await getDb();
  const pv = previewBalancesForDb(db, /** @type {any} */ (statement('2098-12-31', 999)));
  assert.equal(pv.rows[0].action, 'update');
  const r = applyBalancesToDb(db, /** @type {any} */ (statement('2098-12-31', 999)));
  assert.equal(r.updated, 1);
  assert.equal(db.accounts.find((/** @type {any} */ a) => a.id === 'stmt').balance, 999);
});

test('表單｜原本的日期在未來（讀錯的參考日）：照樣寫手動那天，手填的數字就是那天的數字', async () => {
  const db = await getDb();
  db.accounts[0].balanceAsOf = '2099-12-31';
  await saveDb(db);
  await send('PUT', '/accounts/stmt', { name: '合成活存', type: 'cash', currency: 'TWD', balance: 2222 });
  const acc = await stored('stmt');
  assert.equal(acc.balanceAsOf, today());
  assert.equal(acc.balanceSource, 'manual');
});

test('表單｜前端送不進日期與來源：兩欄都只由服務層寫', async () => {
  await send('PUT', '/accounts/stmt', { name: '合成活存', balance: 1000, balanceAsOf: '2030-01-01', balanceSource: 'manual' });
  const acc = await stored('stmt');
  assert.equal(acc.balanceAsOf, '2026-11-30');
  assert.equal(acc.balanceSource, undefined);
});

// ---- 之後匯入對帳單（純函式，與正式匯入同一支 applyBalancesToDb）----

/** 一份只有一個活存帳戶的合成對帳單。 @param {string} ref @param {number} balance */
const statement = (ref, balance) => ({ bank: '台新', referenceDate: ref, accountCurrency: {},
  accounts: [{ suffix: '3301', masked: '900100****3301', currency: 'TWD', balance, label: '新臺幣活存' }] });
const manualDb = () => ({ accounts: [{ ...STATEMENT_ACC, balance: 1234, balanceAsOf: '2026-12-16', balanceSource: 'manual' }] });

test('匯入｜比手動那天舊或同一天的對帳單：不蓋掉手動的數字，預覽講「跳過」', () => {
  for (const ref of ['2026-11-30', '2026-12-16']) {
    const db = manualDb();
    const pv = previewBalancesForDb(db, /** @type {any} */ (statement(ref, 999)));
    assert.equal(pv.rows[0].action, 'skip-stale', `${ref}：預覽要講跳過`);
    const r = applyBalancesToDb(db, /** @type {any} */ (statement(ref, 999)));
    assert.equal(r.skipped, 1, `${ref}：前提——真的比對到這個帳戶、而且判成較舊`);
    assert.equal(db.accounts[0].balance, 1234, `${ref}：手動的數字留著`);
    assert.equal(db.accounts[0].balanceSource, 'manual');
    assert.equal(db.accounts[0].balanceAsOf, '2026-12-16');
  }
});

test('匯入｜比手動那天新的對帳單：蓋掉手動的數字，來源改回對帳單', () => {
  const db = manualDb();
  const r = applyBalancesToDb(db, /** @type {any} */ (statement('2026-12-31', 999)));
  assert.equal(r.updated, 1);
  assert.equal(db.accounts[0].balance, 999);
  assert.equal(db.accounts[0].balanceAsOf, '2026-12-31');
  assert.equal(db.accounts[0].balanceSource, 'statement', '來源不改回去，那行會把帳單的數字講成手動填的');
});

test('匯入｜對帳單新建的帳戶：來源寫對帳單', () => {
  const db = { accounts: [] };
  const r = applyBalancesToDb(db, /** @type {any} */ (statement('2026-12-31', 500)));
  assert.equal(r.created, 1);
  assert.equal(/** @type {any} */ (db.accounts[0]).balanceSource, 'statement');
});

const L = (/** @type {any[][]} */ pairs) => ({ y: 0, cells: pairs.map((p) => ({ x: p[0], s: p[1] })) });
/** 只有台幣活存的確定性範本帳單（定存列不再印＝到期判定的條件之一）。 @param {string} ref 例：2026/08/31 */
const demandOnly = (ref) => {
  const r = parseBankSummary([
    L([[47, '新臺幣帳戶概要區'], [452, `現值參考日:${ref}`]]),
    L([[78, '帳號類別'], [163, '帳戶號碼'], [300, '定存/專案起迄日'], [433, '帳戶餘額'], [509, '備註']]),
    L([[50, '新臺幣活存'], [150, '900100****3301'], [473, '$9,000']]),
    L([[47, '合計'], [445, '$9,000']]),
  ]);
  return { bank: '台新', referenceDate: ref.replaceAll('/', '-'), accounts: r.accounts, accountCurrency: r.accountCurrency };
};
/** 手動改過餘額的定存帳戶（迄日 2026/07/10）。 @param {string} manualDay */
const manualCd = (manualDay) => ({ id: 'cd', name: '台新 3301（台幣定存）', type: 'cash', currency: 'TWD', bank: '台新',
  cdKey: '台新|3301|TWD|2026/01/10~2026/07/10|20000|#1', balance: 20000, balanceAsOf: manualDay, balanceSource: 'manual' });

test('匯入｜定存到期歸零：帳單比手動那天新才歸零，歸零時來源改回對帳單', () => {
  const newer = { accounts: [{ ...STATEMENT_ACC }, manualCd('2026-08-01')] };
  const r = applyBalancesToDb(newer, /** @type {any} */ (demandOnly('2026/08/31')), { deterministic: true });
  assert.equal(r.matured, 1, '前提：這份帳單真的判得到這筆定存到期');
  const cd = newer.accounts.find((a) => a.id === 'cd');
  assert.equal(cd?.balance, 0);
  assert.equal(/** @type {any} */ (cd).balanceSource, 'statement');

  const older = { accounts: [{ ...STATEMENT_ACC }, manualCd('2026-09-05')] };
  const r2 = applyBalancesToDb(older, /** @type {any} */ (demandOnly('2026/08/31')), { deterministic: true });
  assert.equal(r2.matured, undefined, '手動那天比帳單新：不歸零（沒有歸零時結果不帶 matured）');
  assert.equal(older.accounts.find((a) => a.id === 'cd')?.balance, 20000);
});
