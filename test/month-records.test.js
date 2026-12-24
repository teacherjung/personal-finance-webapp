// @ts-check
// 以前記錯的月份（lib/month-records.js、lib/services/snapshot.js 的 fixMonthRecords）：列得出哪幾個月、從多少改成多少；他看過、按下去才改，只改清單上的。
// 清單在畫面上的樣子：overview 考卷；按下去那一下：overview-ui；路由：server。守不到：那天最後一次打開之後才改的錢，每天的紀錄也沒有。
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { rmSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';

const TEST_STORE = join(tmpdir(), `finance-month-records-${process.pid}.db`);
process.env.STORE_FILE = TEST_STORE;

const store = await import('../lib/store.js');
const { fixMonths, wrongMonths } = await import('../lib/month-records.js');
const { fixMonthRecords } = await import('../lib/services/snapshot.js');
const { buildSummary } = await import('../lib/derive.js');
const { dashboardNetWorthChange, dashboardSnapshotSeries } = await import('../public/modules/dashboard-forest.js');
const { investmentChartConfig } = await import('../public/modules/portfolio-chart.js');

after(() => { for (const suf of ['', '.bak', '.pre-ledger-migration.bak', '-wal', '-shm', '.json']) { try { rmSync(TEST_STORE + suf); } catch { /* 可能不存在 */ } } });

const day = (/** @type {string} */ date, /** @type {number} */ netWorth, more = {}) => ({ date, netWorth, assets: netWorth + 7_000, liabilities: 7_000, pfCost: 700, pfValue: 1_000, usdTwd: 30, gbpTwd: 40, jpyTwd: .2, ...more });
const month = (/** @type {string} */ date, /** @type {number} */ netWorth) => ({ month: date.slice(0, 7), date, netWorth, assets: netWorth + 7_000, liabilities: 7_000, byClass: { 現金: netWorth + 7_000 } });
const pf = (/** @type {string} */ key, value = 1_000, cost = 700) => ({ month: key, cost, value });
/** 2026/12/23：9 月記對了；10 月最後那天下午付了 7 萬；11 月 27 日早上記的，晚上股票漲了 12 萬；8 月還沒有每天的紀錄；這個月還在記。 */
const past = () => ({
  snapshots: [month('2026-08-31', 500_000.4), month('2026-09-30', 600_000.4), month('2026-10-31', 770_000.4), month('2026-11-27', 700_000.4), month('2026-12-23', 900_000)],
  portfolioSnapshots: ['2026-08', '2026-09', '2026-10', '2026-11', '2026-12'].map(key => pf(key)),
  dailyValues: [day('2026-09-30', 600_000), day('2026-10-30', 760_000), day('2026-10-31', 700_000), day('2026-11-27', 820_000, { pfValue: 121_000 }), day('2026-11-02', 710_000), day('2026-12-23', 950_000)],
});
const LIST = [{ month: '2026-10', date: '2026-10-31', changes: [['淨資產', 770_000, 700_000]] },
  { month: '2026-11', date: '2026-11-27', changes: [['淨資產', 700_000, 820_000], ['投資組合市值', 1_000, 121_000]] }];

test('列出來的只有跟那天最後的數字不一樣的月份：記對的、沒有每天紀錄可以對的、這個月都不列；照月份排，每天的紀錄沒照順序也找得到最後一天', () => {
  const db = past();
  assert.deepEqual(wrongMonths(db, '2026-12'), LIST);
  assert.deepEqual(wrongMonths({ ...db, snapshots: [...db.snapshots].reverse() }, '2026-12'), LIST);
  assert.deepEqual(db, past(), '只看，不改');
  assert.deepEqual(wrongMonths({}, '2026-12'), []);
  assert.deepEqual(wrongMonths({ ...db, dailyValues: [null, ...db.dailyValues], snapshots: [null, ...db.snapshots], portfolioSnapshots: [null, ...db.portfolioSnapshots] }, '2026-12'), LIST, '壞掉的列跳過，總覽照樣打得開');
});

test('只有投資組合記錯也列、也改；那個月沒有投資組合的紀錄就只看淨資產', () => {
  const same = { snapshots: [month('2026-11-27', 700_000)], dailyValues: [day('2026-11-27', 700_000, { pfCost: 77_700, pfValue: 78_000 })] };
  const both = { ...same, portfolioSnapshots: [pf('2026-10'), pf('2026-11')] };
  assert.deepEqual(wrongMonths(both, '2026-12'), [{ month: '2026-11', date: '2026-11-27', changes: [['投資組合市值', 1_000, 78_000], ['投資組合投入', 700, 77_700]] }]);
  fixMonths(both, '2026-12');
  assert.deepEqual(both.portfolioSnapshots, [pf('2026-10'), pf('2026-11', 78_000, 77_700)]);
  assert.deepEqual(wrongMonths({ ...same, portfolioSnapshots: [pf('2026-10')] }, '2026-12'), []);
});

test('不拿比較舊的或壞掉的那一天去改：每月那一筆記得比較晚、最後一天的數字缺了，都不列', () => {
  for (const netWorth of [700_000, null]) assert.deepEqual(wrongMonths({ snapshots: [{ ...month('2026-11-30', 7), netWorth }], dailyValues: [day('2026-11-27', 820_000)] }, '2026-12'), []);
  // 前一天的數字是好的，每月那一筆也沒有比它晚：還是不可以拿前一天來改，它不是那個月最後的數字
  for (const key of ['netWorth', 'assets', 'liabilities', 'pfCost', 'pfValue']) for (const date of ['2026-11-25', undefined]) {
    const broken = { snapshots: [{ ...month('2026-11-25', 700_000), date }], dailyValues: [day('2026-11-26', 690_000), { ...day('2026-11-27', 820_000), [key]: null }] };
    assert.deepEqual(wrongMonths(broken, '2026-12'), [], key);
    assert.equal(wrongMonths({ ...broken, dailyValues: broken.dailyValues.slice(0, 1) }, '2026-12').length, 1, '對照：最後一天就是那一天的話會列');
  }
  // 每月那一筆沒有寫是哪一天的：照那個月最後一天的紀錄改，日期一起補上
  const { date, ...undated } = month('2026-11-27', 700_000), db = { snapshots: [undated], dailyValues: [day('2026-11-27', 820_000)] };
  assert.deepEqual(wrongMonths(db, '2026-12'), [{ month: '2026-11', date, changes: [['淨資產', 700_000, 820_000]] }]);
  fixMonths(db, '2026-12');
  assert.deepEqual(db.snapshots, [{ month: '2026-11', date, netWorth: 820_000, assets: 827_000, liabilities: 7_000 }]);
});

test('很舊的備份同一個月有兩筆：走勢圖畫的是哪一筆，就拿哪一筆來比，一個月只列一次；改正時每一筆都換', () => {
  const rows = [undefined, '2026-11-05', '2026-11-27'].flatMap(date => [null, 700_000, 820_000].map(netWorth => ({ month: '2026-11', date, netWorth })));
  for (const one of rows) for (const two of rows) {
    const snapshots = [one, two], drawn = dashboardSnapshotSeries(snapshots, '2026-11', 1)[0].netWorth ?? 0;
    assert.deepEqual(wrongMonths({ snapshots, dailyValues: [day('2026-11-27', 820_000)] }, '2026-12'),
      drawn === 820_000 ? [] : [{ month: '2026-11', date: '2026-11-27', changes: [['淨資產', drawn, 820_000]] }], JSON.stringify(snapshots));
  }
  const db = { snapshots: [month('2026-11-17', 750_000), month('2026-11-05', 700_000), month('2026-10-31', 600_000)],
    portfolioSnapshots: [pf('2026-11', 7_000), pf('2026-11', 70_000), pf('2026-10')], dailyValues: [day('2026-11-27', 820_000, { pfValue: 17_000 })] };
  assert.deepEqual(wrongMonths(db, '2026-12'), [{ month: '2026-11', date: '2026-11-27', changes: [['淨資產', 750_000, 820_000], ['投資組合市值', 70_000, 17_000]] }]);
  fixMonths(db, '2026-12');
  const fixed = { month: '2026-11', date: '2026-11-27', netWorth: 820_000, assets: 827_000, liabilities: 7_000 };
  assert.deepEqual(db.snapshots, [fixed, fixed, month('2026-10-31', 600_000)]);
  assert.deepEqual(db.portfolioSnapshots, [pf('2026-11', 17_000), pf('2026-11', 17_000), pf('2026-10')]);
  assert.deepEqual(wrongMonths(db, '2026-12'), []);
});

test('很舊的備份同一個月有兩筆投資組合：投資組合的圖兩筆都畫，有一筆不對就列那一筆，改正之後兩筆都對', () => {
  const right = pf('2026-11', 121_000), rows = [right, pf('2026-11'), pf('2026-11', 121_000, 77)];
  for (const one of rows) for (const two of rows) {
    const db = { snapshots: [month('2026-11-27', 820_000)], portfolioSnapshots: [{ ...one }, { ...two }], dailyValues: [day('2026-11-27', 820_000, { pfValue: 121_000 })] };
    /** 圖上畫的投入與市值；最後一點是現在，不算。 */
    const drawn = () => investmentChartConfig(db.portfolioSnapshots, 0, 0, { viewCurrency: 'TWD', usdRate: 30 }).data.datasets.map(line => line.data.slice(0, -1));
    const from = [one, two].map(row => row.value).find(value => value !== 121_000), paid = [one, two].map(row => row.cost).find(cost => cost !== 700);
    const changes = [...(from ? [['投資組合市值', from, 121_000]] : []), ...(paid ? [['投資組合投入', paid, 700]] : [])];
    assert.deepEqual(wrongMonths(db, '2026-12'), changes.length ? [{ month: '2026-11', date: '2026-11-27', changes }] : [], JSON.stringify([one, two]));
    fixMonths(db, '2026-12');
    assert.deepEqual(drawn(), [[700, 700], [121_000, 121_000]]);
    assert.deepEqual(wrongMonths(db, '2026-12'), []);
  }
});

test('清單送出去再送回來還是同一張；改過就不會再列', () => {
  for (const missing of [-0.3, null, undefined]) {
    const db = { snapshots: [{ ...month('2026-11-27', 7), netWorth: missing }], portfolioSnapshots: [{ month: '2026-11', cost: 700, value: missing }], dailyValues: [day('2026-11-27', 820_000.5)] };
    const list = wrongMonths(db, '2026-12');
    assert.deepEqual(list, [{ month: '2026-11', date: '2026-11-27', changes: [['淨資產', 0, 820_001], ['投資組合市值', 0, 1_000]] }]);
    assert.deepEqual(JSON.parse(JSON.stringify(list)), list);
    fixMonths(db, '2026-12');
    assert.deepEqual(wrongMonths(db, '2026-12'), []);
  }
});

test('照清單改正：清單上的月份換成那天最後的數字，本月淨資產變動跟著對；其他月份、每天的紀錄、帳戶與持股都不動', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: new Date(2026, 11, 23, 21) });
  const cash = { id: 'cash', name: '現金', type: 'cash', class: '現金', currency: 'TWD', balance: 900_000 };
  const held = { id: 'h', symbol: 'AAA', name: 'AAA', quantity: 3, price: 0, avgCost: 7, currency: 'TWD' };   // 股價 0：下面的金額只算現金
  store.save({ ...store.emptyDb(), accounts: [cash], holdings: [held], ...past() });
  const before = /** @type {any} */ (store.load()), change = () => dashboardNetWorthChange(/** @type {any} */ (store.load()).snapshots, '2026-12').amount;
  assert.deepEqual(buildSummary(before).monthFixes, LIST, '前置條件：總覽拿得到清單');
  assert.equal(Math.round(Number(change())), 200_000, '前置條件：改正前，本月變動把 11 月那天晚上漲的 12 萬也算進來');

  assert.deepEqual(await fixMonthRecords(JSON.parse(JSON.stringify(LIST))), { fixed: 2 });
  const db = /** @type {any} */ (store.load());
  assert.deepEqual(db.snapshots.slice(0, 4), [...before.snapshots.slice(0, 2),
    { month: '2026-10', date: '2026-10-31', netWorth: 700_000, assets: 707_000, liabilities: 7_000 }, { month: '2026-11', date: '2026-11-27', netWorth: 820_000, assets: 827_000, liabilities: 7_000 }]);
  assert.deepEqual(db.portfolioSnapshots.slice(0, 4), [pf('2026-08'), pf('2026-09'), pf('2026-10'), pf('2026-11', 121_000)]);
  const pastDays = (/** @type {any} */ each) => each.dailyValues.filter((/** @type {any} */ row) => row.date < '2026-12-23').sort((/** @type {any} */ a, /** @type {any} */ b) => a.date.localeCompare(b.date));   // 存檔時會照日期排好；今天那一列本來就跟著每次存檔重記
  assert.equal(before.holdings.length, 1, '前置條件：帳本裡有持股');
  assert.deepEqual([pastDays(db), db.accounts, db.holdings], [pastDays(before), before.accounts, before.holdings]);
  assert.equal(change(), 80_000);
  assert.deepEqual(buildSummary(db).monthFixes, [], '改過就不再列');
});

/** 帳本裡現在的每月紀錄。 */
const kept = () => { const { snapshots, portfolioSnapshots } = /** @type {any} */ (store.load()); return { snapshots, portfolioSnapshots }; };

test('跟他看過的那一張不一樣就一個字都不改，請他重看；沒有要改的也一樣', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: new Date(2026, 11, 23, 21) });
  store.save({ ...store.emptyDb(), ...past() });
  const before = kept(), other = structuredClone(LIST);
  other[1].changes[0][1] = 777_000;
  for (const seen of [other, LIST.slice(0, 1), [], undefined]) {
    await assert.rejects(fixMonthRecords(seen), { status: 409, message: '清單跟剛才看到的不一樣了，這次沒有改。請重新整理頁面，再看一次清單。' });
    assert.deepEqual(kept(), before);
  }
  await fixMonthRecords(LIST);
  await assert.rejects(fixMonthRecords([]), { status: 409 }, '改過了再按一次');
});

test('存檔沒有成功就不可以說改好了：錯誤傳得出來，帳本一個字都沒變；之後再按一次照樣改得成', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: new Date(2026, 11, 23, 21) });
  store.save({ ...store.emptyDb(), ...past() });
  const before = kept(), other = new DatabaseSync(TEST_STORE);
  try {
    other.exec("CREATE TRIGGER stop BEFORE INSERT ON kv BEGIN SELECT RAISE(ABORT, '合成的存檔失敗'); END");
    await assert.rejects(fixMonthRecords(LIST), /合成的存檔失敗/);
    assert.deepEqual(kept(), before);
  } finally { other.exec('DROP TRIGGER IF EXISTS stop'); other.close(); }
  assert.deepEqual(await fixMonthRecords(LIST), { fixed: 2 });
});
