// ibTrades 鏡像跨次同步保留舊成交：報表範圍內整段換新、範圍外留著（合併規則與理由在 lib/services/ib-sync.js 的 mergeIbTrades）。
// 每一題自己種舊成交、自己跑同步，不吃別題留下的狀態（鐵則 9③）。
// 本支不守：交易摘要怎麼算（test/portfolio-calculations.test.js）、securityTrades 的去重（test/securities-sync.test.js）。
import { test, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const TEST_STORE = join(tmpdir(), `finance-ib-trades-history-${process.pid}.db`);
process.env.STORE_FILE = TEST_STORE;

const { syncIb, mergeIbTrades } = await import('../lib/services/ib-sync.js');
const { getDb, saveDb, updateSettings } = await import('../lib/repo.js');

after(() => { for (const suf of ['', '.bak', '-wal', '-shm']) { try { rmSync(TEST_STORE + suf); } catch { /* 不存在 */ } } });

await updateSettings({ ib: { flexToken: 'test-token', flexQueryId: 'q1' } });

/** @param {string} symbol @param {string} date @param {number} [pnl] */
const tr = (symbol, date, pnl = 0) => ({ symbol, date, buySell: pnl ? 'SELL' : 'BUY', quantity: 1, price: 1, netCash: 0, pnl, currency: 'USD', fxRateToBase: 1, pnlBase: pnl });
/** @param {any[]} list */
const names = (list) => list.map(t => t.symbol).sort();

/** 合成 syncIb 注入資料：只餵成交與期間，其餘區塊最小化。 @param {any[]} trades @param {any} period */
const feed = (trades, period) => async () => ({
  positions: [], cashByCurrency: {}, hasCashReport: false, hasCashDetail: false, cashDetailIncomplete: false,
  baseCurrency: 'USD', baseSummaryCash: null, statementCount: 1, accountCount: 1,
  equity: null, income: null, trades, rawTrades: [], period,
});

/** @param {any[]} trades */
async function seedIbTrades(trades) {
  const db = await getDb();
  db.ibTrades = trades;
  await saveDb(db);
}

beforeEach(async () => { await seedIbTrades([]); });

test('同步｜新報表期間之前的舊成交留著，期間內的整段換成新報表（Flex 八碼日期）', async () => {
  await seedIbTrades([tr('OLD-OUT', '20241105', 300), tr('OLD-IN', '20251215', 70), tr('OLD-EDGE', '20251212', 1)]);
  await syncIb(feed([tr('NEW-A', '20251230', -20), tr('NEW-B', '20261215', 9)], { from: '20251212', to: '20261215' }));
  const db = await getDb();
  assert.deepEqual(names(db.ibTrades), ['NEW-A', 'NEW-B', 'OLD-OUT'],
    '期間外（早於起日）的舊成交要留下；期間內、含起日當天的舊成交要被新報表取代');
  assert.equal(db.ibTrades.find((/** @type {any} */ t) => t.symbol === 'OLD-OUT').pnl, 300, '留下的舊成交內容不變');
});

test('同步｜同一個期間連跑兩次不會多出重複的成交', async () => {
  await seedIbTrades([tr('KEEP', '2025-11-30', 5)]);
  const report = [tr('A', '2026-01-13', 10), tr('B', '2026-01-20', -4)];
  await syncIb(feed(report, { from: '2026-01-01', to: '2026-01-31' }));
  await syncIb(feed(report, { from: '2026-01-01', to: '2026-01-31' }));
  assert.deepEqual(names((await getDb()).ibTrades), ['A', 'B', 'KEEP']);
});

test('同步｜期間讀不到時改用新成交自己的日期範圍，範圍外的舊成交照樣留著', async () => {
  await seedIbTrades([tr('KEEP-OLD', '20240101', 1), tr('SAME-DAY', '20260110', 2), tr('KEEP-NEW', '20260301', 3)]);
  await syncIb(feed([tr('N1', '20260110', 4), tr('N2', '20260120', 5)], null));
  assert.deepEqual(names((await getDb()).ibTrades), ['KEEP-NEW', 'KEEP-OLD', 'N1', 'N2']);
});

test('合併｜補匯較早期間的報表只換那一段，較新的成交不動', () => {
  const stored = [tr('Y2024', '20240615', 1), tr('Y2025', '20250615', 2), tr('Y2026', '20260615', 3)];
  const merged = mergeIbTrades(stored, [tr('B2024', '20240301', 9)], { from: '20240101', to: '20241231' });
  assert.deepEqual(names(merged), ['B2024', 'Y2025', 'Y2026']);
});

test('合併｜新成交日期跑出期間外時，同一天的舊成交也換掉，不留兩份', () => {
  const merged = mergeIbTrades([tr('DUP-OLD', '20260205', 1)], [tr('DUP-NEW', '20260205', 1)], { from: '20260101', to: '20260131' });
  assert.deepEqual(names(merged), ['DUP-NEW']);
});

test('合併｜沒有期間、也沒有新成交日期：舊成交全部留著', () => {
  const stored = [tr('A', '20250101', 1), tr('B', 'garbage', 2)];
  assert.deepEqual(names(mergeIbTrades(stored, [], null)), ['A', 'B']);
  assert.deepEqual(names(mergeIbTrades(stored, [tr('C', '', 3)], { from: 'x', to: '' })), ['A', 'B', 'C']);
});

test('合併｜有範圍時，日期讀不到的舊成交被換掉；不是真實日期的期間端點不算數', () => {
  const stored = [tr('NODATE', '', 1), tr('BADDAY', '20250230', 2), tr('KEEP', '20250101', 3)];
  const merged = mergeIbTrades(stored, [tr('N', '20260110', 4)], { from: '20251399', to: '20260131' });
  assert.deepEqual(names(merged), ['KEEP', 'N'], '起日 20251399 不是真實日期，範圍只剩新成交日到 2026-01-31');
});

test('合併｜舊資料不是陣列時當成沒有舊成交（舊備份可能缺這個集合）', () => {
  assert.deepEqual(names(mergeIbTrades(/** @type {any} */ (undefined), [tr('N', '20260110')], { from: '20260101', to: '20260131' })), ['N']);
});
