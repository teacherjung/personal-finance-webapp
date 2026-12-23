// @ts-check
// 現價是什麼時候寫進來的（holdings.priceAt）：抓到報價、改了數字就記下那一刻，IBKR 同步拿它跟報表那天比。
// 報表通常是前一個交易日的收盤價；拿它蓋掉今天抓到的價，已經跌掉的那一段會不見，融資槓桿的警告跟著消失。
//
// 每一題自己種持股、自己跑真的路由／服務（鐵則 9③）。本支不守：槓桿算出來是多少、畫面怎麼寫（test/ib-leverage.test.js）。
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const TEST_STORE = join(tmpdir(), `finance-price-time-${process.pid}.db`);
process.env.STORE_FILE = TEST_STORE;   // 要在 import server.js 之前設好

const { app } = await import('../server.js');
const { syncIb } = await import('../lib/services/ib-sync.js');
const { refreshQuotesIfStale } = await import('../lib/services/market-data.js');
const { sanitizeDbForWrite, validateImportItem } = await import('../lib/schema.js');
const { getDb, saveDb } = await import('../lib/repo.js');
const server = app.listen(0, '127.0.0.1');
await once(server, 'listening');
const base = `http://127.0.0.1:${/** @type {any} */ (server.address()).port}/api`;

after(() => {
  server.close();
  for (const suffix of ['', '.bak', '-wal', '-shm']) { try { rmSync(TEST_STORE + suffix); } catch { /* 沒有就算了 */ } }
});

const OLD = '2026-01-02T03:04:05.000Z', FAKE = '2099-01-01T00:00:00.000Z';
const HOLDING = { id: 'h', symbol: 'SAMPLE', name: '合成持股', layer: 'core', currency: 'USD', quantity: 7, price: 77, avgCost: 70, source: 'ib' };
/** 帳本裡只放這幾檔。 */
async function plant(/** @type {any[]} */ ...holdings) { const db = await getDb(); db.holdings = holdings.map(each => ({ ...HOLDING, ...each })); delete db.settings.quotesLastAt; await saveDb(db); }
const stored = async (id = 'h') => /** @type {any} */ ((await getDb()).holdings.find(each => each.id === id));
const send = async (/** @type {string} */ method, /** @type {string} */ path, /** @type {any} */ body) => {
  const r = await fetch(base + path, { method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  assert.equal(r.status, 200, `${method} ${path} 要成功`);
  return r.json();
};
/** 做這件事的當下（前後各看一次時鐘，中間那一刻都算）。 */
async function stampedDuring(/** @type {() => Promise<any>} */ act, id = 'h') {
  const before = Date.now(), made = await act(), at = Date.parse((await stored(made?.id ?? id)).priceAt);
  return at >= before && at <= Date.now();
}

test('表單與「更新報價」｜新建有填現價、改了現價：記下現在；瀏覽器送來的時間不算', async () => {
  await plant({ priceAt: OLD });
  assert.ok(await stampedDuring(() => send('POST', '/holdings', { symbol: 'NEW', currency: 'USD', quantity: 7, price: 77, priceAt: FAKE })), '新建');
  assert.ok(await stampedDuring(() => send('PUT', '/holdings/h', { price: 70, priceAt: FAKE })), '改現價');
  assert.equal((await stored()).price, 70, '前提：真的改了');
  assert.ok(await stampedDuring(() => send('PUT', '/holdings/h', { price: 70 })), '「更新報價」只送現價：抓到的跟原來一樣，也是剛抓到的');
});

test('表單｜現價沒有變、清成空白、新建沒填：不是一個新的股價，時間不動', async () => {
  await plant({ priceAt: OLD });
  await send('PUT', '/holdings/h', { ...HOLDING, name: '改名', price: 77 });
  assert.deepEqual([(await stored()).name, (await stored()).priceAt], ['改名', OLD], '整份表單送出，現價跟原來一樣');
  await send('PUT', '/holdings/h', { price: null });
  assert.deepEqual([(await stored()).price, (await stored()).priceAt], [null, OLD]);
  const { id } = await send('POST', '/holdings', { symbol: 'BLANK', currency: 'USD', quantity: 7, price: null, priceAt: FAKE });
  assert.equal((await stored(id)).priceAt, undefined);
});

test('自動抓報價｜抓到的那一檔記下時間；沒抓到的、幣別對不上的留著原來的價與時間', async () => {
  await plant({ id: 'got', quoteSymbol: 'PT-GOT', priceAt: OLD }, { id: 'lost', quoteSymbol: 'PT-LOST', priceAt: OLD }, { id: 'pound', quoteSymbol: 'PT-POUND', priceAt: OLD }, { id: 'none' });
  const quotes = /** @type {any} */ ({ 'PT-GOT': [70, 'USD'], 'PT-POUND': [7, 'GBP'], 'TWD=X': [32, 'TWD'], 'GBPTWD=X': [41, 'TWD'], 'JPYTWD=X': [0.21, 'TWD'] });
  const fetchImpl = /** @type {any} */ (async (/** @type {string} */ url) => {
    const [price, currency] = quotes[decodeURIComponent(String(url).split('/chart/')[1]?.split('?')[0] ?? '')] ?? [];
    return new Response(JSON.stringify({ chart: { result: price ? [{ meta: { regularMarketPrice: price, currency } }] : [] } }));
  });
  const now = Date.parse('2026-12-22T03:00:00.000Z');
  assert.deepEqual(await refreshQuotesIfStale({ fetchImpl, now }), { refreshed: true, updated: 1, skipped: 2 }, '前提：抓到一檔、兩檔略過');
  const state = async (/** @type {string} */ id) => { const { price, priceAt } = await stored(id); return [price, priceAt]; };
  assert.deepEqual(await state('got'), [70, new Date(now).toISOString()]);
  for (const id of ['lost', 'pound']) assert.deepEqual(await state(id), [77, OLD], id);
  assert.deepEqual(await state('none'), [77, undefined], '沒有填報價代號');
});

/** 按一次同步；報表有這一檔、股數 17、收盤價 100。 */
async function sync(over = {}, position = {}) {
  const feed = { positions: [{ symbol: 'SAMPLE', currency: 'USD', quantity: 17, marketPrice: 100, avgCost: 70, ...position }], equity: { stock: 1700, cash: -170, date: '20261221' },
    trades: [], rawTrades: [], cashByCurrency: {}, hasCashReport: false, hasCashDetail: false, baseCurrency: 'USD', ...over };
  await syncIb(/** @type {any} */ (async () => feed));
  const { price, priceAt, quantity } = await stored();
  assert.equal(quantity, 17, '前提：同步真的寫到這一檔');
  return [price, priceAt];
}

test('IBKR 同步｜網頁上的股價是報表那天收盤之後抓的：留著，連時間一起', async () => {
  for (const priceAt of ['2026-12-21T21:00:01.000Z', '2026-12-23T03:00:00.000Z']) {
    await plant({ priceAt });
    assert.deepEqual(await sync(), [77, priceAt], priceAt);
  }
  await plant({ priceAt: '2026-12-22T03:00:00.000Z' });
  assert.deepEqual(await sync({ equity: null, period: { from: '20260101', to: '20261221' } }), [77, '2026-12-22T03:00:00.000Z'], '報表沒有淨值那一段時，看報表涵蓋到哪一天');
});

test('IBKR 同步｜報表比較新、或比不出誰新：照報表的收盤價，時間拿掉', async () => {
  const cases = /** @type {[string, any, any?, any?][]} */ ([
    ['報表那天收盤之前抓的', { priceAt: '2026-12-21T20:59:59.000Z' }],
    ['沒有記時間（這一欄出現之前的舊資料）', {}],
    ['報表讀不出是哪一天', { priceAt: '2026-12-22T03:00:00.000Z' }, { equity: null }],
    ['報表的日期不是日期', { priceAt: '2026-12-22T03:00:00.000Z' }, { equity: { stock: 1700, cash: -170, date: 'abc' } }],
    ['現價是空白', { priceAt: '2026-12-22T03:00:00.000Z', price: null }],
    ['報表說這一檔是別的幣別：原來的價是用舊幣別報的', { priceAt: '2026-12-22T03:00:00.000Z', currency: 'GBP' }],
  ]);
  for (const [why, planted, feed] of cases) {
    await plant(planted);
    assert.deepEqual(await sync(feed), [100, undefined], why);
  }
  await plant({ priceAt: OLD });
  assert.deepEqual(await sync({}, { marketPrice: 0 }), [77, OLD], '報表沒給市價：沒有東西可以蓋，原來的留著');
});

test('IBKR 同步｜新買進的那一檔用報表的收盤價，不記時間', async () => {
  await plant({});
  await sync({ positions: [{ symbol: 'SAMPLE', currency: 'USD', quantity: 17, marketPrice: 100 }, { symbol: 'FRESH', currency: 'USD', quantity: 7, marketPrice: 70 }] });
  const { price, priceAt } = /** @type {any} */ ((await getDb()).holdings.find(each => each.symbol === 'FRESH'));
  assert.deepEqual([price, priceAt], [70, undefined]);
});

test('備份還原留著這個時間；不是時間的值進不了帳本', () => {
  assert.deepEqual(validateImportItem('holdings', { ...HOLDING, priceAt: OLD }), { item: { ...HOLDING, priceAt: OLD }, errors: [] });
  for (const bad of ['昨天', 7, '2026-12-22', null]) {
    const item = { ...HOLDING, priceAt: bad };
    assert.deepEqual(validateImportItem('holdings', item).errors, ['priceAt'], `還原：${JSON.stringify(bad)}`);
    assert.throws(() => sanitizeDbForWrite({ settings: {}, holdings: [item] }), /priceAt/, `存檔：${JSON.stringify(bad)}`);
  }
});
