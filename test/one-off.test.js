// @ts-check
// 「一次性」收支：標了之後，平常收支的每一個統計都跳過它，另外列出；取消標記就算回來。
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { rmSync } from 'node:fs';
import { once } from 'node:events';

const TEST_STORE = join(tmpdir(), `finance-one-off-${process.pid}.db`);
process.env.STORE_FILE = TEST_STORE;
const { app } = await import('../server.js');
const { getDb, saveDb } = await import('../lib/repo.js');
const { buildMonthlyReview, buildSummary, computeCashflow, computeOneOff, computeGoalTracking } = await import('../lib/derive.js');
const { applyLearnedBankToDb } = await import('../lib/services/bank-import.js');
const { cashflowMonthSummary } = await import('../public/modules/cashflow-model.js');
const server = app.listen(0, '127.0.0.1');
await once(server, 'listening');
after(() => {
  server.close();
  for (const suffix of ['', '.bak', '.pre-ledger-migration.bak', '-wal', '-shm']) rmSync(TEST_STORE + suffix, { force: true });
});

const monthsAgo = (/** @type {number} */ n, now = new Date()) => { const d = new Date(now.getFullYear(), now.getMonth() - n, 1); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`; };
let serial = 0;
/** @param {number} ago @param {string} type @param {number} amount @param {any} [more] */
const row = (ago, type, amount, more = {}) => ({ id: `t${++serial}`, date: `${monthsAgo(ago)}-10`, type, category: type === 'income' ? '其他' : '居住', subcategory: '', amount, ledger: 'cashflow', ...more });
/** @param {any[]} transactions @param {any} [more] @returns {any} */
const dbWith = (transactions, more = {}) => ({ settings: { emergencyFundMonths: 6 }, accounts: [], holdings: [], subscriptions: [], insurance: [], snapshots: [], transactions, ...more });

test('標成一次性的收入與支出都不算進那個月，另外加總；內轉與刷卡明細標了也沒有作用', () => {
  const db = dbWith([row(1, 'income', 100), row(1, 'expense', 40), row(1, 'income', 9000, { oneOff: true }), row(1, 'expense', 500, { oneOff: true }),
    row(1, 'transfer', 700, { oneOff: true }), row(1, 'expense', 300, { oneOff: true, ledger: 'card', source: 'stmt' })]);
  assert.deepEqual(computeCashflow(db, monthsAgo(1)), { month: monthsAgo(1), income: 100, expense: 40, net: 60 });
  assert.deepEqual(computeOneOff(db, monthsAgo(1)), { month: monthsAgo(1), income: 9000, expense: 500, net: 8500, count: 2 });
  const page = cashflowMonthSummary(db.transactions.filter((/** @type {any} */ t) => t.ledger !== 'card'), monthsAgo(1));
  assert.deepEqual([page.income, page.expense, page.net, page.oneOff], [100, 40, 60, { count: 2, net: 8500 }], '銀行收支頁跟後端要算出一樣的數字');
});

test('只有真的 true 才算標記：舊資料沒有這一格、或存成別的值，都照平常算', () => {
  const db = dbWith([row(1, 'income', 100), row(1, 'income', 10, { oneOff: false }), row(1, 'income', 1, { oneOff: 'true' })]);
  assert.equal(computeCashflow(db, monthsAgo(1)).income, 111);
});

test('近 12 月走勢、平均支出與預備金提醒、儲蓄速度都跳過一次性', () => {
  const months = [1, 2, 3, 4, 5, 6];
  const plain = months.flatMap(n => [row(n, 'income', 50000), row(n, 'expense', 30000)]);
  const cash = { accounts: [{ id: 'a', name: '活存', type: 'cash', class: '現金', currency: 'TWD', balance: 90000 }] };
  const spent = (/** @type {any} */ db) => buildSummary(db).reminders.find((/** @type {any} */ r) => r.key === 'emergency-fund-low')?.detail || '';
  assert.match(spent(dbWith(plain, cash)), / 3\.0 個月/);
  const roof = row(2, 'expense', 600000), sale = row(3, 'income', 900000);
  assert.match(spent(dbWith([...plain, roof], cash)), / 0\.7 個月/, '對照組：沒標的時候平均支出真的會被墊高');
  const marked = dbWith([...plain, { ...roof, oneOff: true }, { ...sale, oneOff: true }], { ...cash, settings: { emergencyFundMonths: 6, netWorthTarget: 1e7 } });
  assert.match(spent(marked), / 3\.0 個月/);
  const summary = buildSummary(marked);
  assert.deepEqual(summary.cashflowHistory.map((/** @type {any} */ m) => [m.income, m.expense]), months.map(() => [50000, 30000]));
  assert.equal(summary.oneOffCount, 2);
  assert.equal(computeGoalTracking(marked)?.savingsSpeed, 20000);
});

test('一個月只有一次性收支：不當成零支出的月份去拉低平均，也不當成儲蓄速度的樣本', () => {
  const db = dbWith([row(1, 'expense', 30000), row(2, 'expense', 900000, { oneOff: true })],
    { settings: { emergencyFundMonths: 6, netWorthTarget: 1e7 }, accounts: [{ id: 'a', name: '活存', type: 'cash', currency: 'TWD', balance: 60000 }] });
  assert.match(buildSummary(db).reminders.find((/** @type {any} */ r) => r.key === 'emergency-fund-low')?.detail || '', / 2\.0 個月/);
  assert.equal(computeGoalTracking(db)?.savingsSamples, 1);
});

test('走勢不把只有一次性的月份畫成零收支；筆數照樣數滿 12 個月', () => {
  const history = (/** @type {any[]} */ rows) => { const s = buildSummary(dbWith(rows)); return [s.cashflowHistory.map((/** @type {any} */ m) => [m.month, m.income, m.expense]), s.oneOffCount]; };
  const sale = (/** @type {number} */ ago) => row(ago, 'income', 900000, { oneOff: true });
  assert.deepEqual(history([row(1, 'income', 50000), row(0, 'income', 7)]), [[[monthsAgo(1), 50000, 0], [monthsAgo(0), 7, 0]], 0], '對照組：平常收支的本月會畫出來');
  assert.deepEqual(history([row(1, 'income', 50000), sale(0)]), [[[monthsAgo(1), 50000, 0]], 1], '本月只有一次性：總覽要說還沒記帳，不是收支都 0');
  assert.deepEqual(history([sale(11), row(3, 'expense', 40), row(1, 'income', 50), sale(0), sale(0)]),
    [[[monthsAgo(3), 0, 40], [monthsAgo(2), 0, 0], [monthsAgo(1), 50, 0]], 3], '頭尾不畫，中間空的月份照舊補 0');
  assert.deepEqual(history([sale(5), sale(12)]), [[], 1], '整段都是一次性就沒有走勢；12 個月以外的不數');
});

test('月度回顧：只有一次性收支的月份仍點得到，看得到另外列出的那一行', () => {
  const now = new Date(2026, 8, 15);
  const review = buildMonthlyReview(dbWith([{ ...row(1, 'income', 900000, { oneOff: true }), date: '2026-08-10' }]), '2026-08', now);
  assert.deepEqual([review.selectedMonth, review.selected.total, review.selected.oneOff.count], ['2026-08', 0, 1]);
});

test('月度回顧：一次性的支出不進消費分類，配到它的退款也不會去扣同分類的其他筆；現金流與旁註分開列', () => {
  const now = new Date(2026, 8, 15), account = { account: '同一個帳戶', category: '居住', subcategory: '修繕', ledger: 'cashflow' };
  const note = (/** @type {string} */ date, /** @type {number} */ amount, more = {}) => ({ id: `m${++serial}`, date, type: 'expense', amount, storeKey: 'shop:防水行', ...account, ...more });
  const roof = note('2026-08-03', 30000), refund = note('2026-08-20', -30000), normal = note('2026-08-05', 800, { storeKey: 'shop:五金行' });
  const before = buildMonthlyReview(dbWith([roof, refund, normal]), '2026-08', now);
  assert.equal(before.selected.total, 800, '對照組：沒標的時候，退款真的配到那一筆');
  const review = buildMonthlyReview(dbWith([{ ...roof, oneOff: true }, refund, normal]), '2026-08', now);
  assert.equal(review.selected.total, 800);
  assert.deepEqual([review.selected.oneOff.count, review.selected.oneOff.expense], [1, 30000]);
  // 只標退款那一筆：它不算在平常裡，買的那一筆就照原價算，跟現金流一致
  const back = buildMonthlyReview(dbWith([roof, { ...refund, oneOff: true }, normal]), '2026-08', now);
  assert.deepEqual([back.selected.total, back.selected.cashflow.expense], [30800, 30800]);
});

test('套用到同類：同一把鑰匙的其他筆被改成內轉，標記一起取消；改成別的支出分類就留著', () => {
  const twin = () => row(1, 'expense', 90, { source: 'bank', bankKey: '匯出|456', bankRef: 'bank|y', oneOff: true });
  const apply = (/** @type {any} */ learned) => { const db = dbWith([twin()], { learnedBank: { '匯出|456': learned } }); assert.equal(applyLearnedBankToDb(db, '匯出|456').changed, 1); return [db.transactions[0].type, db.transactions[0].oneOff]; };
  assert.deepEqual(apply({ type: 'transfer', category: '內轉', subcategory: '內轉出' }), ['transfer', false]);
  assert.deepEqual(apply({ type: 'expense', category: '生活', subcategory: '水電瓦斯' }), ['expense', true]);
});

test('存檔：標與取消都存得進去；只標一次性不會改掉學過的分類；刷卡明細與不是布林的值拒收', async () => {
  const db = await getDb();
  db.transactions.push(row(1, 'income', 900, { id: 'sale', source: 'bank', bankKey: '匯入|123', bankRef: 'bank|x', note: '匯入', category: '其他', subcategory: '其他收入' }),
    row(1, 'expense', 90, { id: 'swipe', ledger: 'card', source: 'stmt', note: '店' }));
  db.learnedBank = { '匯入|123': { type: 'income', category: '工作', subcategory: '薪資' } };
  await saveDb(db);
  const put = (/** @type {string} */ id, /** @type {any} */ body) => fetch(`http://127.0.0.1:${/** @type {any} */ (server.address()).port}/api/transactions/${id}`, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  const find = async (/** @type {string} */ id) => (await getDb()).transactions.find((/** @type {any} */ t) => t.id === id);

  assert.equal((await put('sale', { oneOff: true })).status, 200);
  assert.equal((await find('sale')).oneOff, true);
  assert.deepEqual((await getDb()).learnedBank['匯入|123'], { type: 'income', category: '工作', subcategory: '薪資' });
  assert.equal((await put('sale', { oneOff: false })).status, 200);
  assert.equal((await find('sale')).oneOff, false);
  assert.equal((await put('sale', { oneOff: 1 })).status, 400);
  const card = await put('swipe', { oneOff: true });
  assert.equal(card.status, 400);
  assert.match((await card.json()).error, /信用卡消費不能標成一次性/);
  assert.equal((await find('swipe')).oneOff, undefined);

  // 內轉不算收支：標不上去；標過的改成內轉，標記一起取消
  await put('sale', { oneOff: true });
  const moved = await put('sale', { type: 'transfer', category: '內轉', subcategory: '內轉入' });
  assert.deepEqual([moved.status, (await moved.json()).oneOff, (await find('sale')).oneOff], [200, false, false]);
  const again = await put('sale', { oneOff: true });
  assert.equal(again.status, 400);
  assert.match((await again.json()).error, /內轉不能標成一次性/);
  const made = await fetch(`http://127.0.0.1:${/** @type {any} */ (server.address()).port}/api/transactions`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ date: '2026-08-01', type: 'transfer', category: '內轉', amount: 5, oneOff: true }) });
  assert.equal(made.status, 400);

  // 對照組：改分類照樣會學
  assert.equal((await put('sale', { type: 'income', category: '其他', subcategory: '其他收入', oneOff: true })).status, 200);
  assert.equal((await getDb()).learnedBank['匯入|123'].category, '其他');
});
