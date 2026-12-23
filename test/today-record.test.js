// @ts-check
// 今天的紀錄跟著存檔走（lib/today-record.js、櫃檯 lib/repo.js）：不管從哪裡改，存檔那一下就把今天、這個月記成現在的數字；記不成不擋存檔。
// 一天一列、一個月一列的覆蓋規則、時鐘倒退、匯率留底：daily-values、snapshot-safety、snapshot-history-integrity 三份考卷。
// 雲端撞版本重做的那一次：hosted-store-pg。守不到：真的雲端資料庫；伺服器跟瀏覽器不在同一個時區時，「今天」會差一天。
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { rmSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';

const TEST_STORE = join(tmpdir(), `finance-today-record-${process.pid}.db`);
process.env.STORE_FILE = TEST_STORE;

const store = await import('../lib/store.js');
const repo = await import('../lib/repo.js');
const { nowLocal, takeSnapshot, takeSnapshotIfDue } = await import('../lib/services/snapshot.js');
const { buildSummary } = await import('../lib/derive.js');
const { dashboardNetWorthChange, withThisMonth } = await import('../public/modules/dashboard-forest.js');
const { worthRanges } = await import('../public/modules/overview-trends.js');

after(() => { for (const suf of ['', '.bak', '.pre-ledger-migration.bak', '-wal', '-shm', '.json']) { try { rmSync(TEST_STORE + suf); } catch { /* 可能不存在 */ } } });

const cash = (/** @type {number} */ balance) => ({ id: 'cash', name: '現金', type: 'cash', class: '現金', currency: 'TWD', balance });
/** 現金 70,000、美元 100（匯率 30＝3,000）、貸款 7,000、ETF 10 股×100（成本 70）：淨資產 67,000。直接放進資料庫，不經櫃檯。 @param {any} [more] */
const seed = (more = {}) => store.save({ ...store.emptyDb(), settings: { ...store.emptyDb().settings, usdTwd: 30 },
  accounts: [cash(70_000), { id: 'usd', name: '美元', type: 'cash', class: '現金', currency: 'USD', balance: 100 }, { id: 'loan', name: '貸款', type: 'loan', currency: 'TWD', balance: 7_000 }],
  holdings: [{ id: 'etf', symbol: '0050', name: 'ETF', layer: 'core', currency: 'TWD', quantity: 10, price: 100, avgCost: 70 }], ...more });
const rows = () => { const { dailyValues = [], snapshots = [], portfolioSnapshots = [] } = /** @type {any} */ (store.load()); return { dailyValues, snapshots, portfolioSnapshots }; };
/** 今天、這個月、這個月的投資組合各剩一列時，它們的數字。 */
const kept = () => { const { dailyValues: d, snapshots: m, portfolioSnapshots: p } = rows(); return [d.length, m.length, p.length].join() === '1,1,1' ? [d[0].netWorth, m[0].netWorth, d[0].pfValue, p[0].value] : rows(); };

/** 從櫃檯改東西的每一種做法，跟改完該記下的 [今天的淨資產, 這個月的淨資產, 今天的市值, 這個月的市值]。 @type {[string, () => Promise<any>, number[]][]} */
const WAYS = [
  ['新增一個帳戶', () => repo.addItem('accounts', { name: '新', type: 'cash', class: '現金', currency: 'TWD', balance: 700 }), [67_700, 67_700, 1_000, 1_000]],
  ['改一個帳戶的餘額', () => repo.updateItem('accounts', 'cash', { balance: 77_000 }), [74_000, 74_000, 1_000, 1_000]],
  ['刪掉一筆貸款', () => repo.deleteItem('accounts', 'loan'), [74_000, 74_000, 1_000, 1_000]],
  ['整批換掉持股', () => repo.replaceCollection('holdings', [{ id: 'etf', symbol: '0050', name: 'ETF', layer: 'core', currency: 'TWD', quantity: 10, price: 170, avgCost: 70 }]), [67_700, 67_700, 1_700, 1_700]],
  ['改匯率', () => repo.updateSettings({ usdTwd: 37 }), [67_700, 67_700, 1_000, 1_000]],
  ['讀出來改完整包存回去（開 App 時自動更新報價、IBKR 同步、匯對帳單都走這條）', async () => { const db = /** @type {any} */ (await repo.getDb()); db.holdings[0].price = 170; await repo.saveDb(db); }, [67_700, 67_700, 1_700, 1_700]],
];
for (const [name, change, expected] of WAYS) {
  test(`${name}：存檔那一下，今天與這個月的紀錄就換成現在的數字`, async () => {
    seed();
    await repo.recordNow(nowLocal());
    assert.deepEqual(kept(), [67_000, 67_000, 1_000, 1_000], '前置條件：早上開 App 時記過一次');
    await change();
    assert.deepEqual(kept(), expected);
  });
}

test('月底那天早上開過 App、下午才改的錢，留在那個月：下個月的「本月淨資產變動」不會把它再算一次，走勢圖也一樣', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: new Date(2026, 10, 30, 9) });
  const at = (/** @type {number} */ month, /** @type {number} */ day, /** @type {number} */ hour) => t.mock.timers.setTime(new Date(2026, month - 1, day, hour).getTime());
  /** 12 月 1 日那天，總覽的本月變動、走勢圖「本月」與「1年」最後一點各寫多少。 @param {number} netWorth 那一刻的淨資產 */
  const shown = (netWorth) => {
    const kept = rows(), snapshots = withThisMonth(kept.snapshots, { month: '2026-12', date: '2026-12-01', netWorth });
    const ranges = worthRanges({ snapshots, netWorth }, kept.dailyValues, '2026-12', '2026-12-01');
    return [dashboardNetWorthChange(snapshots, '2026-12').amount, ranges.mtd.rows?.at(-1)?.amount, ranges['1y'].rows?.at(-1)?.amount];
  };
  seed();
  await takeSnapshotIfDue();
  at(11, 30, 17);
  await repo.updateItem('accounts', 'cash', { balance: 77_000 });
  at(12, 1, 9);
  await takeSnapshotIfDue();
  assert.deepEqual(rows().snapshots.map((/** @type {any} */ row) => [row.month, row.date, row.netWorth]), [['2026-11', '2026-11-30', 74_000], ['2026-12', '2026-12-01', 74_000]]);
  assert.deepEqual(shown(74_000), [0, 0, 0]);
  at(12, 1, 17);
  await repo.updateItem('accounts', 'cash', { balance: 77_700 });
  assert.deepEqual(shown(74_700), [700, 700, 700]);
});

test('數字跟記過的一樣就不寫檔；變了才寫', async (t) => {
  /** 資料庫上次被寫的時間（跟資料同一筆交易寫進去）。 */
  const written = () => { const db = new DatabaseSync(TEST_STORE, { readOnly: true }); try { return JSON.parse(String(/** @type {any} */ (db.prepare('SELECT data FROM kv WHERE key=?').get('__dbUpdatedAt')).data)); } finally { db.close(); } };
  const at = (/** @type {number} */ hour) => new Date(2026, 10, 30, hour).getTime();
  t.mock.timers.enable({ apis: ['Date'], now: at(9) });
  seed();
  assert.equal((await repo.recordNow(nowLocal())).changed, true);
  t.mock.timers.setTime(at(10));
  assert.equal((await repo.recordNow(nowLocal())).changed, false);
  assert.equal(written(), at(9), '十點那一次沒有變，不可以寫');
  store.save(/** @type {any} */ ({ ...store.load(), accounts: [cash(7)] }));
  t.mock.timers.setTime(at(11));
  assert.equal((await repo.recordNow(nowLocal())).changed, true);
  assert.equal(written(), at(11));
});

test('三份紀錄少了哪一份，打開 App 都要補；不可以只看其中一份就說沒變', async () => {
  for (const name of ['dailyValues', 'snapshots', 'portfolioSnapshots']) {
    seed();
    await repo.recordNow(nowLocal());
    const full = rows();
    store.save({ ...store.load(), [name]: [] });
    assert.equal((await repo.recordNow(nowLocal())).changed, true, name);
    assert.deepEqual(rows(), full, name);
  }
});

test('帳本裡本來就有重複的列（例如匯入的備份）：第一列跟現在一樣，也要清成一列存回去', async () => {
  for (const [name, field] of /** @type {[keyof ReturnType<typeof rows>, string][]} */ ([['dailyValues', 'netWorth'], ['snapshots', 'netWorth'], ['portfolioSnapshots', 'value']])) {
    seed();
    await repo.recordNow(nowLocal());
    const once = rows(), [row] = once[name];
    store.save({ .../** @type {any} */ (store.load()), [name]: [row, { ...row, [field]: 7 }] });
    assert.deepEqual(rows()[name].map((/** @type {any} */ each) => each[field]), [row[field], 7], '前置條件：真的有兩列');
    assert.equal((await takeSnapshotIfDue()).recorded, true, name);
    assert.deepEqual(rows(), once, name);
  }
});

test('今天的紀錄跟那次改動一起寫進資料庫，不另外寫一次', async (t) => {
  const sql = t.mock.method(DatabaseSync.prototype, 'exec'), commits = () => sql.mock.calls.filter(call => call.arguments[0] === 'COMMIT').length;
  for (const [name, change] of WAYS) {
    seed();
    const before = commits();
    await change();
    assert.equal(commits() - before, 1, name);
  }
});

test('有小數時：每天的紀錄四捨五入到元；每月的照原樣留，月初什麼都沒變，「本月淨資產變動」才會剛好是 0', async () => {
  store.save({ ...store.emptyDb(), accounts: [cash(70_000.7), { id: 'loan', name: '貸款', type: 'loan', currency: 'TWD', balance: 7_000.3 }],
    holdings: [{ id: 'etf', symbol: '0050', name: 'ETF', layer: 'core', currency: 'TWD', quantity: 10, price: 100.07, avgCost: 70.06 }] });
  await repo.recordNow(nowLocal());
  const { dailyValues: [day], snapshots: [month], portfolioSnapshots: [pf] } = rows();
  assert.deepEqual([day.netWorth, day.assets, day.liabilities, day.pfCost, day.pfValue, pf.cost, pf.value], [64_001, 71_001, 7_000, 701, 1_001, 701, 1_001]);
  const shown = buildSummary(/** @type {any} */ (store.load()));
  assert.deepEqual([month.netWorth, month.assets, month.liabilities], [shown.netWorth, shown.assets, shown.liabilities], '跟總覽上面那個數字一模一樣');
  assert.notEqual(month.netWorth, day.netWorth, '前置條件：這一份真的有小數');
});

test('「今天」照電腦的時區算，不是 UTC：台灣早上八點以前也算當天；記的時候只用交進來的那一天，不再看一次時鐘', async (t) => {
  const zone = process.env.TZ;
  process.env.TZ = 'Asia/Taipei';
  try {
    t.mock.timers.enable({ apis: ['Date'], now: Date.UTC(2026, 10, 30, 23) });   // 台灣 12 月 1 日早上七點
    assert.deepEqual(nowLocal(), { date: '2026-12-01', month: '2026-12' });
    seed();
    await repo.recordNow({ date: '2026-11-30', month: '2026-11' });
    const { dailyValues, snapshots } = rows();
    assert.deepEqual([dailyValues, snapshots].map(list => list.map((/** @type {any} */ row) => row.date)), [['2026-11-30'], ['2026-11-30']], '跨午夜那一瞬間，不可以前面看到 30 號、後面記成 1 號');
  } finally { if (zone === undefined) delete process.env.TZ; else process.env.TZ = zone; }
});

test('記今天的那一段出錯：要存的東西照樣存進去，只在主控台說一聲', async (t) => {
  seed();
  const warned = t.mock.method(console, 'warn', () => {});
  const db = /** @type {any} */ (await repo.getDb()), real = db.dailyValues;
  let reads = 0;
  db.accounts[0].balance = 77_000;
  Object.defineProperty(db, 'dailyValues', { enumerable: true, get() { if (!reads++) throw new Error('合成的錯'); return real; } });   // 第一個讀它的就是記錄那一段；後面存檔讀得到
  await repo.saveDb(db);
  assert.equal(store.load().accounts?.[0].balance, 77_000);
  assert.ok(reads > 1);
  assert.match(warned.mock.calls.map(call => call.arguments.join(' ')).join('\n'), /今天的淨資產沒有記成.*合成的錯/);
});

test('算出來不是正常的數字就不記：今天原本那一列留著，不會換成一列沒有淨資產、或沒有投入成本的', async () => {
  // 相加、相乘超出數字上限；存檔會把這種欄位拿掉
  for (const [col, list] of /** @type {[string, any[]][]} */ ([['accounts', ['a', 'b'].map(id => ({ ...cash(1e308), id }))],
    ['holdings', [{ id: 'etf', symbol: '0050', name: 'ETF', layer: 'core', currency: 'TWD', quantity: 10, price: 100, avgCost: 1e308 }]]])) {
    seed();
    await repo.recordNow(nowLocal());
    const before = rows();
    await repo.replaceCollection(col, list);
    assert.deepEqual(/** @type {any} */ (store.load())[col].map((/** @type {any} */ each) => each.id), list.map(each => each.id), '要存的照樣存');
    assert.deepEqual(rows(), before, col);
    const { recorded, daily, snap } = await takeSnapshotIfDue();
    assert.deepEqual([recorded, daily, snap], [false, null, before.snapshots[0]], '打開 App 也一樣沒記，說得出這個月原本那一筆');
    await assert.rejects(takeSnapshot(), { status: 400, message: /不是正常的數字，這次沒有記錄/ }, '自己按的不可以回報記好了');
  }
});
