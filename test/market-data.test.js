// 市場資料服務＋開 app 自動刷新報價（D1）考題。fetch 注入（不打真外部）；refreshQuotesIfStale 用 STORE_FILE 隔離。
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { rmSync } from 'node:fs';

const TEST_STORE = join(tmpdir(), `finance-market-${process.pid}.db`);
process.env.STORE_FILE = TEST_STORE;

const { getQuotes, refreshQuotesIfStale } = await import('../lib/services/market-data.js');
const { getDb, saveDb } = await import('../lib/repo.js');

after(() => {
  for (const suf of ['', '.bak', '.pre-ledger-migration.bak', '-wal', '-shm', '.json']) {
    try { rmSync(TEST_STORE + suf); } catch { /* 可能不存在 */ }
  }
});

/** 假 fetch：url 帶 chart/<sym> → 回該 sym 的 meta；值＝'throw' 丟例外、undefined 回空（→null）。 @param {Record<string,any>} quotes */
const makeFetch = (quotes) => async (/** @type {string} */ url) => {
  const m = String(url).match(/chart\/([^?]+)/);
  const sym = m ? decodeURIComponent(m[1]) : '';
  const entry = quotes[sym];
  if (entry === 'throw') throw new Error('network down');
  if (entry === undefined) return /** @type {any} */ ({ json: async () => ({}) });
  return /** @type {any} */ ({ json: async () => ({ chart: { result: [{ meta: { regularMarketPrice: entry.price, currency: entry.currency } }] } }) });
};

/** 種入隔離庫。共用 STORE_FILE，故未指定 quotesLastAt 時**清掉**（否則上一題寫的會外洩讓下一題誤判 fresh）。
 * @param {any[]} holdings @param {any} settings */
const seedDb = async (holdings, settings = {}) => {
  const db = await getDb();
  db.holdings = holdings;
  db.settings = { ...db.settings, ...settings };
  if (!('quotesLastAt' in settings)) delete db.settings.quotesLastAt;
  await saveDb(db);
};

// ---------- getQuotes ----------
test('getQuotes：解析 regularMarketPrice＋幣別；GBp→英鎊÷100；缺 meta／抓失敗→null', async () => {
  const fetchImpl = makeFetch({ AAPL: { price: 150, currency: 'USD' }, LON: { price: 500, currency: 'GBp' }, BAD: 'throw' });
  const q = await getQuotes(['AAPL', 'LON', 'BAD', 'MISSING'], { fetchImpl, ttlMs: 0 });
  assert.equal(q.AAPL.price, 150); assert.equal(q.AAPL.currency, 'USD');
  assert.equal(q.LON.price, 5); assert.equal(q.LON.currency, 'GBP');   // 便士→英鎊
  assert.equal(q.BAD, null);
  assert.equal(q.MISSING, null);
});

// ---------- refreshQuotesIfStale ----------
test('refreshQuotesIfStale：報價舊 → 更新持股報價＋匯率＋寫 quotesLastAt', async () => {
  await seedDb([{ id: 'h1', symbol: 'VOO', quoteSymbol: 'VOO', currency: 'USD', price: 400, quantity: 10 }], { usdTwd: 30 });
  const fetchImpl = makeFetch({
    VOO: { price: 500, currency: 'USD' }, 'TWD=X': { price: 32.5, currency: '' },
    'GBPTWD=X': { price: 41, currency: '' }, 'JPYTWD=X': { price: 0.22, currency: '' },
  });
  const r = await refreshQuotesIfStale({ fetchImpl, now: Date.parse('2026-07-21T10:00:00Z'), quoteTtlMs: 0 });
  assert.equal(r.refreshed, true); assert.equal(r.updated, 1);
  const db = await getDb();
  assert.equal(db.holdings[0].price, 500);
  assert.equal(db.settings.usdTwd, 32.5);
  assert.equal(db.settings.fxTwd.GBP, 41);
  assert.equal(db.settings.quotesLastAt, '2026-07-21T10:00:00.000Z');
});

test('refreshQuotesIfStale：報價 <1 小時新 → 跳過、不動價（fresh）', async () => {
  await seedDb([{ id: 'h1', symbol: 'VOO', quoteSymbol: 'VOO', currency: 'USD', price: 400, quantity: 10 }],
    { quotesLastAt: '2026-07-21T09:30:00.000Z' });
  const fetchImpl = makeFetch({ VOO: { price: 999, currency: 'USD' } });
  const r = await refreshQuotesIfStale({ fetchImpl, now: Date.parse('2026-07-21T10:00:00Z'), quoteTtlMs: 0 });
  assert.equal(r.refreshed, false); assert.equal(r.reason, 'fresh');
  assert.equal((await getDb()).holdings[0].price, 400);
});

test('refreshQuotesIfStale：上次抓過之後按過 IBKR 同步 → 一小時內也再抓一次；同步比較早就照舊，滿一小時才抓', async () => {
  const fetchImpl = makeFetch({ VOO: { price: 500, currency: 'USD' } }), now = Date.parse('2026-07-21T10:00:00Z');
  const at = (/** @type {string|null} */ clock) => clock && `2026-07-21T${clock}:00.000Z`;
  for (const [fetched, synced, refreshed] of /** @type {[string, string|null, boolean][]} */ ([['09:30', '09:45', true], ['09:30', '09:15', false], ['09:30', null, false], ['09:01', '08:15', false], ['09:00', '08:15', true], ['23:00', '09:45', true]])) {
    await seedDb([{ id: 'h1', symbol: 'VOO', quoteSymbol: 'VOO', currency: 'USD', price: 400, quantity: 10 }], { quotesLastAt: at(fetched), ib: { lastSync: at(synced) } });
    assert.equal((await refreshQuotesIfStale({ fetchImpl, now, quoteTtlMs: 0 })).refreshed, refreshed, `十點整：上次抓 ${fetched}、上次同步 ${synced}`);
    assert.equal((await getDb()).holdings[0].price, refreshed ? 500 : 400);
  }
  await seedDb([], { ib: {} });
});

test('refreshQuotesIfStale：報價幣別與持股不符 → 略過該筆（不亂改台股價）', async () => {
  await seedDb([{ id: 'h1', symbol: '2330', quoteSymbol: '2330.TW', currency: 'TWD', price: 600, quantity: 1000 }], {});
  const fetchImpl = makeFetch({
    '2330.TW': { price: 5, currency: 'GBp' }, 'TWD=X': { price: 32, currency: '' },
    'GBPTWD=X': { price: 41, currency: '' }, 'JPYTWD=X': { price: 0.22, currency: '' },
  });
  const r = await refreshQuotesIfStale({ fetchImpl, now: Date.parse('2026-07-21T10:00:00Z'), quoteTtlMs: 0 });
  assert.equal((await getDb()).holdings[0].price, 600);   // 幣別不符 → 不動
  assert.ok((r.skipped || 0) >= 1);
});

test('refreshQuotesIfStale：全抓不到 → 保留舊價、不寫 quotesLastAt（下次開再試，失敗靜默）', async () => {
  await seedDb([{ id: 'h1', symbol: 'ZZZ', quoteSymbol: 'ZZZ', currency: 'USD', price: 400, quantity: 10 }], {});
  const fetchImpl = makeFetch({});   // 全部回空 → null
  const r = await refreshQuotesIfStale({ fetchImpl, now: Date.parse('2026-07-21T10:00:00Z'), quoteTtlMs: 0 });
  assert.equal(r.refreshed, false); assert.equal(r.reason, 'no-data');
  const db = await getDb();
  assert.equal(db.holdings[0].price, 400);
  assert.equal(db.settings.quotesLastAt, undefined);
});

test('refreshQuotesIfStale：持股都沒 quoteSymbol → 只更新匯率，updated:0 但 refreshed:true（前端據此重繪外幣估值）', async () => {
  await seedDb([{ id: 'h1', symbol: 'CASHUSD', currency: 'USD', price: 0, quantity: 0 }], {});   // 無 quoteSymbol
  const fetchImpl = makeFetch({ 'TWD=X': { price: 31, currency: '' }, 'GBPTWD=X': { price: 40, currency: '' }, 'JPYTWD=X': { price: 0.2, currency: '' } });
  const r = await refreshQuotesIfStale({ fetchImpl, now: Date.parse('2026-07-21T10:00:00Z'), quoteTtlMs: 0 });
  assert.equal(r.refreshed, true); assert.equal(r.updated, 0);
  assert.equal((await getDb()).settings.usdTwd, 31);
  assert.deepEqual([r.reason, (await getDb()).settings.quotesLastAt], [undefined, '2026-07-21T10:00:00.000Z'], '沒有一檔要抓的，抓到匯率就算抓過');
});

test('refreshQuotesIfStale：匯率抓到了、股價一檔都沒回來 → 匯率照存、不記時間，下次再試；只要有一檔回來就照記，不因為別檔是壞代號一直重抓', async () => {
  const now = Date.parse('2026-07-21T10:00:00Z'), done = new Date(now).toISOString();
  const run = async (/** @type {Record<string, any>} */ quotes) => {
    await seedDb(['VOO', 'ZZZ'].map((code, i) => ({ id: `h${i}`, symbol: code, quoteSymbol: code, currency: 'USD', price: 400, quantity: 7 })), { usdTwd: 30 });
    const { refreshed, updated, skipped, reason } = await refreshQuotesIfStale({ fetchImpl: makeFetch({ 'TWD=X': { price: 31, currency: '' }, ...quotes }), now, quoteTtlMs: 0 });
    const { settings, holdings } = await getDb();
    return [refreshed, updated, skipped, reason, settings.usdTwd, settings.quotesLastAt, holdings[0].price];
  };
  assert.deepEqual(await run({}), [true, 0, 2, 'no-prices', 31, undefined, 400]);
  assert.deepEqual(await run({ VOO: { price: 500, currency: 'USD' } }), [true, 1, 1, undefined, 31, done, 500]);
  assert.deepEqual(await run({ VOO: { price: 500, currency: 'GBP' } }), [true, 0, 2, undefined, 31, done, 400], '幣別不符也是有回來');
});

/** 每個代號都有價的假 fetch：匯率照給的，其餘一律 2 美元。`count.asked`＝問了幾次、`count.peak`＝同時在路上的最多幾個。 */
const everyCode = (/** @type {{ asked: number, peak: number }} */ count) => {
  const known = makeFetch({ 'TWD=X': { price: 33, currency: '' }, 'GBPTWD=X': { price: 40, currency: '' }, 'JPYTWD=X': { price: 0.2, currency: '' } }), others = makeFetch({ any: { price: 2, currency: 'USD' } });
  let live = 0;
  return async (/** @type {string} */ url) => {
    count.asked++; count.peak = Math.max(count.peak, ++live);
    await new Promise(resolve => setTimeout(resolve, 1));
    live--;
    return /TWD%3DX/.test(String(url)) ? known(url) : others('chart/any');
  };
};

test('refreshQuotesIfStale：持股再多，每一檔跟三種匯率都更新得到；分批問，同時在路上的最多 40 個', async () => {
  for (const held of [37, 38, 517]) {   // 加上三種匯率是 40、41、520 個代號
    await seedDb(Array.from({ length: held }, (_, i) => ({ id: 'h' + i, symbol: 'S' + i, quoteSymbol: 'SYM' + i, currency: 'USD', price: 1, quantity: 1 })), { usdTwd: 1, fxTwd: { GBP: 1, JPY: 1 } });
    const count = { asked: 0, peak: 0 };
    const r = await refreshQuotesIfStale({ fetchImpl: everyCode(count), now: Date.parse('2026-07-21T10:00:00Z'), quoteTtlMs: 0 });
    assert.deepEqual([r.updated, r.skipped, count.asked, count.peak], [held, 0, held + 3, 40], `${held} 檔持股`);
    const { holdings, settings } = await getDb();
    assert.deepEqual([...new Set(holdings.map(holding => holding.price)), settings.usdTwd, settings.fxTwd], [2, 33, { GBP: 40, JPY: 0.2 }], `${held} 檔持股`);
  }
});

test('getQuotes：沒有說要全部時只問前 40 個代號，後面的不問、也不在答案裡', async () => {
  const count = { asked: 0, peak: 0 }, codes = Array.from({ length: 41 }, (_, i) => 'CAP' + i);
  const quotes = await getQuotes(codes, { fetchImpl: everyCode(count), ttlMs: 0 });
  assert.deepEqual([count.asked, Object.keys(quotes)], [40, codes.slice(0, 40)]);
});

test('refreshQuotesIfStale：抓取整個丟例外 → 不擋、回 fetch-failed、保留舊價', async () => {
  await seedDb([{ id: 'h1', symbol: 'VOO', quoteSymbol: 'VOO', currency: 'USD', price: 400, quantity: 10 }], {});
  const fetchImpl = async () => { throw new Error('offline'); };
  const r = await refreshQuotesIfStale({ fetchImpl, now: Date.parse('2026-07-21T10:00:00Z'), quoteTtlMs: 0 });
  // getQuotes 內部每檔各自 try/catch → 回全 null → no-data（不會拋到 refreshQuotesIfStale 的 catch）
  assert.equal(r.refreshed, false);
  assert.equal((await getDb()).holdings[0].price, 400);
});

test('refreshQuotesIfStale：報價期間的並發寫入不被 await 前的舊快照覆蓋（Codex r13#1，高）', async () => {
  await seedDb([{ id: 'h1', symbol: 'VOO', quoteSymbol: 'VOO', currency: 'USD', price: 400, quantity: 10 }], { quotesLastAt: '' });
  // 假 fetch：在「網路等待期間」模擬另一條路徑（開 app 同時跑的店名整理/記帳）寫入一筆交易。
  // 舊碼在 await 前 getDb()、await 後拿那份舊快照整包寫回 → 這筆會消失；新碼 await 後重讀才寫 → 存活。
  let injected = false;
  const q = { 'TWD=X': { price: 32, currency: 'TWD' }, 'VOO': { price: 680, currency: 'USD' } };
  const fetchImpl = async (/** @type {string} */ url) => {
    if (!injected) {
      injected = true;
      const d = await getDb();
      d.transactions = [...(d.transactions || []), { id: 'concurrent', type: 'expense', category: '生活', subcategory: '外食', amount: 50, date: '2026-06-01', ledger: 'cashflow' }];
      await saveDb(d);
    }
    return makeFetch(q)(url);
  };
  const r = await refreshQuotesIfStale({ fetchImpl, quoteTtlMs: 0 });
  assert.equal(r.refreshed, true);
  const after = await getDb();
  assert.ok(after.transactions?.find(t => t.id === 'concurrent'), '報價期間新增的交易必須存活（不被 await 前的舊 db 覆蓋）');
  assert.equal(after.holdings.find(h => h.symbol === 'VOO').price, 680, '報價仍有更新');
  assert.equal(after.settings.usdTwd, 32);
});

// ============================================================================
// 匯率備援管道（丙，William 2026-09-04 裁「多管道降低缺匯率的機率」）：Yahoo 沒給的匯率代號 → open.er-api.com → currency-api。
// 假 fetch 用 URL 路由（不打真外部）；ttlMs:0 讓每題都不吃模組快取。
// ============================================================================
/** @param {[RegExp, (url:string)=>any][]} handlers */
const routeFetch = (handlers) => async (/** @type {string} */ url) => {
  for (const [re, h] of handlers) if (re.test(String(url))) return h(String(url));
  return /** @type {any} */ ({ json: async () => ({}) });   // 其餘（含 Yahoo 沒資料）＝空 JSON → null
};
const erApi = (/** @type {any} */ rates) => ({ json: async () => ({ result: 'success', base_code: 'USD', rates }) });
const currencyApi = (/** @type {any} */ usd) => ({ json: async () => ({ date: '2026-09-03', usd }) });
const { fetchFxFallback, FX_SYMBOLS } = await import('../lib/services/market-data.js');

test('匯率備援｜Yahoo 三個匯率代號都沒資料 → 退到 open.er-api.com：USD 直接用、GBP／JPY 用 TWD÷該幣換算，帶 source', async () => {
  const fetchImpl = routeFetch([[/open\.er-api\.com/, () => erApi({ TWD: 31.5, GBP: 0.75, JPY: 150 })]]);
  const q = await getQuotes([...FX_SYMBOLS, 'VOO'], { fetchImpl, ttlMs: 0 });
  assert.equal(q['TWD=X']?.price, 31.5);
  assert.ok(Math.abs(q['GBPTWD=X'].price - 42) < 1e-9, `GBP→TWD 應為 31.5÷0.75＝42（實際 ${q['GBPTWD=X']?.price}）`);
  assert.ok(Math.abs(q['JPYTWD=X'].price - 0.21) < 1e-9, `JPY→TWD 應為 31.5÷150＝0.21（實際 ${q['JPYTWD=X']?.price}）`);
  assert.equal(q['TWD=X'].source, 'open.er-api.com');
  assert.equal(q.VOO, null, '對照：非匯率代號不走備援、仍是 null');
});

test('匯率備援｜open.er-api.com 也失敗（丟例外）→ 再退到 currency-api（小寫鍵）', async () => {
  const fetchImpl = routeFetch([[/open\.er-api\.com/, () => { throw new Error('down'); }], [/currency-api/, () => currencyApi({ twd: 32, gbp: 0.8, jpy: 160 })]]);
  const q = await getQuotes([...FX_SYMBOLS], { fetchImpl, ttlMs: 0 });
  assert.equal(q['TWD=X']?.price, 32);
  assert.ok(Math.abs(q['GBPTWD=X'].price - 40) < 1e-9);
  assert.ok(Math.abs(q['JPYTWD=X'].price - 0.2) < 1e-9);
  assert.equal(q['JPYTWD=X'].source, 'currency-api');
});

test('匯率備援｜Yahoo 只給了美元 → 只補英鎊／日圓，美元保留 Yahoo 的值（不被備援蓋掉）', async () => {
  const fetchImpl = routeFetch([[/chart\/TWD%3DX|chart\/TWD=X/, () => ({ json: async () => ({ chart: { result: [{ meta: { regularMarketPrice: 30.9, currency: '' } }] } }) })], [/open\.er-api\.com/, () => erApi({ TWD: 31.5, GBP: 0.75, JPY: 150 })]]);
  const q = await getQuotes([...FX_SYMBOLS], { fetchImpl, ttlMs: 0 });
  assert.equal(q['TWD=X']?.price, 30.9, '美元要是 Yahoo 的 30.9，不是備援的 31.5');
  assert.equal(q['TWD=X'].source, undefined, 'Yahoo 來的沒有 source 欄');
  assert.ok(Math.abs(q['GBPTWD=X'].price - 42) < 1e-9, '英鎊由備援補上');
});

test('匯率備援｜每個管道都失敗 → 匯率仍是 null、fetchFxFallback 回空物件；refreshQuotesIfStale 不寫入、reason=no-data（保留舊匯率）', async () => {
  const fetchImpl = routeFetch([[/open\.er-api\.com/, () => { throw new Error('down'); }], [/currency-api/, () => ({ json: async () => ({ result: 'error' }) })]]);
  assert.deepEqual(Object.keys(await fetchFxFallback({ fetchImpl })), []);
  await seedDb([], { usdTwd: 30.5, fxTwd: { GBP: 41 } });   // 不帶 quotesLastAt＝helper 會清掉（否則會被判 fresh）
  const r = await refreshQuotesIfStale({ fetchImpl, now: Date.parse('2026-09-04T00:00:00Z'), quoteTtlMs: 0 });
  assert.equal(r.reason, 'no-data');
  const db = await getDb();
  assert.equal(db.settings.usdTwd, 30.5, '全部失敗：沿用上次抓到的匯率');
  assert.equal(db.settings.fxTwd?.GBP, 41);
});

test('匯率備援｜有一檔拿匯率代號當報價代號（美元現鈔）、匯率走到備援：它跟別檔都要寫得進去，不可讓整次刷新因為少一個時間而失敗', async () => {
  await seedDb([{ id: 'cash', symbol: '美元現鈔', quoteSymbol: 'TWD=X', currency: 'TWD', price: 30, quantity: 7 }, { id: 'voo', symbol: 'VOO', quoteSymbol: 'VOO', currency: 'USD', price: 400, quantity: 7 }]);
  const yahoo = makeFetch({ VOO: { price: 500, currency: 'USD' } }), fetchImpl = routeFetch([[/open\.er-api\.com/, () => erApi({ TWD: 31.5, GBP: 0.75, JPY: 150 })], [/yahoo/, yahoo]]);
  assert.equal((await refreshQuotesIfStale({ fetchImpl, quoteTtlMs: 0 })).updated, 2);
  const { holdings } = await getDb();
  assert.deepEqual(holdings.map(each => each.price), [31.5, 500]);
  assert.ok(Date.now() - Date.parse(String(holdings[0].priceAt)) < 60_000, `備援沒附成交時間：記抓到的那一刻（${holdings[0].priceAt}）`);
});

test('報價快取｜成交時間一樣、價錢不同：照後抓到的（收盤之後 Yahoo 更正過）', async () => {
  const says = (/** @type {number} */ price) => routeFetch([[/chart\/CACHE-FIX/, () => ({ json: async () => ({ chart: { result: [{ meta: { regularMarketPrice: price, currency: 'USD', regularMarketTime: 1_798_000_000 } }] } }) })]]);
  assert.equal((await getQuotes(['CACHE-FIX'], { fetchImpl: says(70), ttlMs: 0 }))['CACHE-FIX']?.price, 70, '前提：第一次抓到的');
  assert.equal((await getQuotes(['CACHE-FIX'], { fetchImpl: says(77), ttlMs: 0 }))['CACHE-FIX']?.price, 77);
});

test('匯率備援｜備援記的是抓到的那一刻、不是成交時間：Yahoo 恢復之後要換回 Yahoo 的，不可以因為它的成交時間比較早就不收', async () => {
  const down = routeFetch([[/open\.er-api\.com/, () => erApi({ TWD: 31.5, GBP: 0.75, JPY: 150 })]]), traded = Math.floor(Date.now() / 1000) - 60;
  assert.equal((await getQuotes(['TWD=X'], { fetchImpl: down, ttlMs: 0 }))['TWD=X']?.source, 'open.er-api.com', '前提：先走到備援');
  const back = routeFetch([[/chart\/TWD/, () => ({ json: async () => ({ chart: { result: [{ meta: { regularMarketPrice: 30.9, currency: 'TWD', regularMarketTime: traded } }] } }) })]]);
  assert.equal((await getQuotes(['TWD=X'], { fetchImpl: back, ttlMs: 0 }))['TWD=X']?.price, 30.9);
});

test('匯率備援｜備援回的匯率是 0／負數／字串垃圾 → 不算抓到（positiveRate），退到下一個管道', async () => {
  const fetchImpl = routeFetch([[/open\.er-api\.com/, () => erApi({ TWD: -31.5, GBP: 0, JPY: 'x' })], [/currency-api/, () => currencyApi({ twd: 32, gbp: 0.8, jpy: 160 })]]);
  const q = await getQuotes([...FX_SYMBOLS], { fetchImpl, ttlMs: 0 });
  assert.equal(q['TWD=X']?.source, 'currency-api', 'er-api 的 TWD=-31.5 不可當匯率（負數是 truthy，只有正數判準擋得住）');
  assert.equal(q['TWD=X']?.price, 32);
});

test('逾時要包住讀 body：上游回了 headers 卻永遠不吐 body（json 永不 resolve）→ getQuotes 在逾時後照樣回來（null），不可讓開機序列無限等', async () => {
  const hang = () => /** @type {any} */ ({ json: () => new Promise(() => {}), text: () => new Promise(() => {}) });
  const fetchImpl = async () => hang();   // Yahoo 與兩個備援都卡住
  const t0 = Date.now();
  const q = await getQuotes(['TWD=X', 'VOO'], { fetchImpl, ttlMs: 0, timeoutMs: 10 });
  const took = Date.now() - t0;
  assert.equal(q['TWD=X'], null); assert.equal(q.VOO, null);
  assert.ok(took < 2000, `三段逾時串起來也要在幾十毫秒內回來（實際 ${took}ms）`);
});

test('匯率備援｜第一個管道只給美元 → 英鎊／日圓繼續問第二個管道（逐代號續走，不因為有 TWD 就提前收工）', async () => {
  const fetchImpl = routeFetch([[/open\.er-api\.com/, () => erApi({ TWD: 31.5 })], [/currency-api/, () => currencyApi({ twd: 32, gbp: 0.8, jpy: 160 })]]);
  const q = await getQuotes([...FX_SYMBOLS], { fetchImpl, ttlMs: 0 });
  assert.equal(q['TWD=X']?.price, 31.5, '美元用第一個管道的');
  assert.equal(q['TWD=X'].source, 'open.er-api.com');
  assert.ok(Math.abs(q['GBPTWD=X'].price - 40) < 1e-9, '英鎊由第二個管道補（32÷0.8）');
  assert.equal(q['GBPTWD=X'].source, 'currency-api');
  assert.ok(Math.abs(q['JPYTWD=X'].price - 0.2) < 1e-9);
});

test('開機自動刷新｜Yahoo 給的美元匯率是壞值（字串／0）→ 不寫回 usdTwd（保留舊值，不可變 NaN／null）；英鎊正常照寫', async () => {
  await seedDb([], { usdTwd: 30.5, fxTwd: { GBP: 41 } });
  const fetchImpl = makeFetch({ 'TWD=X': { price: 'oops', currency: '' }, 'GBPTWD=X': { price: 42, currency: '' }, 'JPYTWD=X': { price: 0, currency: '' } });
  const r = await refreshQuotesIfStale({ fetchImpl, now: Date.parse('2026-09-04T00:00:00Z'), quoteTtlMs: 0 });
  assert.equal(r.refreshed, true, '有抓到英鎊就算有更新');
  const db = await getDb();
  assert.equal(db.settings.usdTwd, 30.5, '壞的美元報價不可蓋掉舊值');
  assert.equal(db.settings.fxTwd.GBP, 42, '英鎊照寫');
  assert.equal(db.settings.fxTwd.JPY, undefined, '0 不是匯率、不寫');
});

test('匯率備援｜Yahoo 回「非空但壞」的匯率（price:"oops"）→ 不算抓到、不快取，備援照樣啟動並補上（Codex #556 r4）', async () => {
  let fallbackCalls = 0;
  const fetchImpl = routeFetch([
    [/chart\/TWD%3DX|chart\/TWD=X/, () => ({ json: async () => ({ chart: { result: [{ meta: { regularMarketPrice: 'oops', currency: '' } }] } }) })],
    [/open\.er-api\.com/, () => { fallbackCalls++; return erApi({ TWD: 31.5, GBP: 0.75, JPY: 150 }); }],
  ]);
  const q = await getQuotes(['TWD=X', 'VOO'], { fetchImpl, ttlMs: 0 });
  assert.equal(q['TWD=X']?.price, 31.5, 'Yahoo 的壞值不可留下來，要退備援');
  assert.equal(q['TWD=X']?.source, 'open.er-api.com');
  assert.equal(fallbackCalls, 1, '備援要真的被叫到');
});

test('開機自動刷新｜Yahoo 給的美元匯率是有限大數（1e308）→ 四捨五入溢位不可寫回（保留舊值），也不可讓整次刷新因 schema 錯誤失敗', async () => {
  await seedDb([], { usdTwd: 30.5, fxTwd: { GBP: 41 } });
  const fetchImpl = makeFetch({ 'TWD=X': { price: 1e308, currency: '' }, 'GBPTWD=X': { price: 42, currency: '' } });
  const r = await refreshQuotesIfStale({ fetchImpl, now: Date.parse('2026-09-04T00:00:00Z'), quoteTtlMs: 0 });
  assert.equal(r.refreshed, true);
  const db = await getDb();
  assert.equal(db.settings.usdTwd, 30.5, '溢位的美元不可蓋掉舊值');
  assert.equal(db.settings.fxTwd.GBP, 42);
});
