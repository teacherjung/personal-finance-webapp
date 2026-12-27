// @ts-check
// 現價是哪一刻的（holdings.priceAt）：抓到的報價記它自己的成交時間，手填的記填的那一刻。
// IBKR 同步與自動抓報價都拿它比新舊，比較舊的不可以蓋掉比較新的：報表通常是前一個交易日的收盤價，拿它蓋掉今天的價，
// 已經跌掉的那一段會不見；反過來，某個代號的報價停住時，拿它蓋掉報表也一樣。兩種都會讓融資槓桿的警告跟著消失。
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
const { getQuotes, refreshQuotesIfStale } = await import('../lib/services/market-data.js');
const { sanitizeDbForWrite, validateImportItem } = await import('../lib/schema.js');
const { getDb, saveDb } = await import('../lib/repo.js');
const { holdingFormModel, holdingSubmission } = await import('../public/modules/portfolio-forms.js');
const { QUOTE_GROUP } = await import('../public/modules/portfolio-quotes.js');
const { createPortfolioRemoteActions } = await import('../public/modules/portfolio-remote-actions.js');
const server = app.listen(0, '127.0.0.1');
await once(server, 'listening');
const base = `http://127.0.0.1:${/** @type {any} */ (server.address()).port}/api`;

after(() => {
  server.close();
  for (const suffix of ['', '.bak', '.pre-ledger-migration.bak', '-wal', '-shm']) { try { rmSync(TEST_STORE + suffix); } catch { /* 沒有就算了 */ } }
});

const OLD = '2026-01-02T03:04:05.000Z', FAKE = '2099-01-01T00:00:00.000Z';
const HOLDING = { id: 'h', symbol: 'SAMPLE', name: '合成持股', layer: 'core', currency: 'USD', quantity: 7, price: 77, avgCost: 70, source: 'ib' };
/** 帳本裡只放這幾檔；上一題同步過、抓過報價的痕跡都清掉。 */
async function plant(/** @type {any[]} */ ...holdings) {
  const db = await getDb();
  db.holdings = holdings.map(each => ({ ...HOLDING, ...each }));
  delete db.settings.quotesLastAt;
  db.settings.ib = { ...db.settings.ib, lastEquity: null, lastSync: null };
  await saveDb(db);
}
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
const priced = async (id = 'h') => { const { price, priceAt } = await stored(id); return [price, priceAt]; };
/** 假的 Yahoo：代號 → [價, 幣別, 成交時間（可以不給）]；沒列的代號抓不到。匯率固定。代號每題專屬：報價快取整個程式共用。 */
const yahoo = (/** @type {Record<string, any[]>} */ quotes) => /** @type {any} */ (async (/** @type {string} */ url) => {
  const [price, currency, traded] = { 'TWD=X': [32, 'TWD'], 'GBPTWD=X': [41, 'TWD'], 'JPYTWD=X': [0.21, 'TWD'], ...quotes }[decodeURIComponent(String(url).split('/chart/')[1]?.split('?')[0] ?? '')] ?? [];
  const meta = { regularMarketPrice: price, currency, ...(traded === undefined ? {} : { regularMarketTime: typeof traded === 'string' ? Date.parse(traded) / 1000 : traded }) };
  return new Response(JSON.stringify({ chart: { result: price ? [{ meta }] : [] } }));
});

test('表單與「更新報價」｜新建有填現價、改了現價：記下現在；瀏覽器送來的時間不算', async () => {
  await plant({ priceAt: OLD });
  assert.ok(await stampedDuring(() => send('POST', '/holdings', { symbol: 'NEW', currency: 'USD', quantity: 7, price: 77, priceAt: FAKE })), '新建');
  assert.ok(await stampedDuring(() => send('PUT', '/holdings/h', { price: 70, priceAt: FAKE })), '改現價');
  assert.equal((await stored()).price, 70, '前提：真的改了');
  assert.ok(await stampedDuring(() => send('PUT', '/holdings/h', { price: 70 })), '「更新報價」只送現價：抓到的跟原來一樣，也是剛抓到的');
  assert.equal('quoteRefused' in await send('PUT', '/holdings/h', { price: 70 }), false, '後端沒抓過那個代號：照送來的寫，不可以說成沒寫進去');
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

test('表單｜換了代號、幣別或報價代號，現價沒動：那是原來那一檔的價，時間拿掉，下次同步才會照報表寫', async () => {
  const later = '2026-12-22T03:00:00.000Z';
  for (const change of [{ symbol: 'OTHER' }, { currency: 'GBP' }, { quoteSymbol: 'PT-OTHER' }]) {
    await plant({ priceAt: later, quoteSymbol: 'PT-SAME' });
    await send('PUT', '/holdings/h', { quoteSymbol: 'PT-SAME', ...change });
    assert.deepEqual(await priced(), [77, undefined], JSON.stringify(change));
  }
  await plant({ priceAt: later, quoteSymbol: 'PT-SAME' });
  await send('PUT', '/holdings/h', { symbol: ' sample ', currency: 'USD', quoteSymbol: ' PT-SAME ', name: '改名' });
  assert.deepEqual([(await stored()).name, ...await priced()], ['改名', 77, later], '大小寫與空白不同，還是同一檔');
  await send('PUT', '/holdings/h', { symbol: 'OTHER' });
  assert.deepEqual(await sync({}, { symbol: 'OTHER', marketPrice: 40 }), [40, undefined], '接到同步：舊代號的 77 不可以擋住報表');
  await plant({ priceAt: OLD });
  assert.ok(await stampedDuring(() => send('PUT', '/holdings/h', { symbol: 'OTHER', price: 70 })), '連現價一起改：是新的價');
});

test('編輯表單開著的時候背景抓到新的股價：只改名字存檔，不可以把打開那一刻的舊價寫回去', async () => {
  await plant({ priceAt: OLD });
  const opened = await stored(), { values } = holdingFormModel(opened, /** @type {any} */ ({ core: { label: '核心' } }), ['core']), fresh = '2026-12-22T21:00:00.000Z';
  const db = await getDb();
  Object.assign(db.holdings[0], { price: 40, priceAt: fresh });
  await saveDb(db);
  await send('PUT', '/holdings/h', holdingSubmission(opened, { ...values, name: '改名' }, { symbols: new Set(), regions: new Set(), equity: false }).body);
  assert.deepEqual([(await stored()).name, ...await priced()], ['改名', 40, fresh]);
});

test('自動抓報價｜記報價自己的成交時間，不是抓的那一刻；沒抓到的、幣別對不上的留著原來的價與時間；Yahoo 沒寫幣別就照寫', async () => {
  const traded = '2026-12-22T21:00:00.000Z', all = { 'PT-GOT': [70, 'USD', traded], 'PT-POUND': [7, 'GBP', traded], 'PT-BARE': [70, undefined, traded] };
  await plant({ id: 'got', quoteSymbol: 'PT-GOT', priceAt: OLD }, { id: 'lost', quoteSymbol: 'PT-LOST', priceAt: OLD }, { id: 'pound', quoteSymbol: 'PT-POUND', priceAt: OLD }, { id: 'bare', quoteSymbol: 'PT-BARE', priceAt: OLD }, { id: 'none' });
  assert.deepEqual(await refreshQuotesIfStale({ fetchImpl: yahoo(all) }), { refreshed: true, updated: 2, skipped: 2 }, '前提：抓到兩檔、兩檔略過');
  for (const id of ['got', 'bare']) assert.deepEqual(await priced(id), [70, traded], id);
  for (const id of ['lost', 'pound']) assert.deepEqual(await priced(id), [77, OLD], id);
  assert.deepEqual(await priced('none'), [77, undefined], '沒有填報價代號');
});

test('報價沒附成交時間、或附的不能信：記抓到的那一刻', async () => {
  for (const [i, traded] of [undefined, null, 0, -7, '2099-01-01T00:00:00.000Z'].entries()) {
    await plant({ quoteSymbol: `PT-NOTIME${i}` });
    assert.ok(await stampedDuring(() => refreshQuotesIfStale({ fetchImpl: yahoo({ [`PT-NOTIME${i}`]: [70, 'USD', traded] }) }).then(() => undefined)), String(traded));
    assert.equal((await stored()).price, 70, '前提：真的寫進去了');
  }
});

test('「更新報價」｜瀏覽器只把現價送回來：照後端最近抓到的那一筆寫，連它的成交時間', async () => {
  const traded = '2026-12-22T21:00:00.000Z', later = '2026-12-23T01:00:00.000Z';
  const got = (/** @type {number} */ price, /** @type {string} */ at) => getQuotes(['PT-BUTTON'], { fetchImpl: yahoo({ 'PT-BUTTON': [price, 'USD', at] }), ttlMs: 0 });
  await plant({ quoteSymbol: 'PT-BUTTON', priceAt: OLD });
  await got(70.004, traded);
  await send('PUT', '/holdings/h', { price: 70, priceAt: FAKE });
  assert.deepEqual(await priced(), [70, traded]);
  await got(40, later);
  await send('PUT', '/holdings/h', { price: 70 });
  assert.deepEqual(await priced(), [40, later], '送回來之前後端又抓到新的（別的分頁觸發的）：比較舊的 70 不可以寫回去、還說成是現在的');
});

test('兩個分頁同時在抓：先送出去的那一次比較晚寫，不可以拿比較舊的價蓋掉比較新的', async () => {
  const older = '2026-12-22T15:00:00.000Z', newer = '2026-12-22T15:00:07.000Z', cases = ['這一檔自己晚回來', '這一檔早就回來了，同一批要等的是別檔', '這一檔早就回來了，要等的是下一批'];
  for (const [i, why] of cases.entries()) {
    const mine = `PT-RACE${i}`, mate = `PT-MATE${i}`, late = [mine, mate, mate][i], said = yahoo({ [mine]: [100, 'USD', older], [mate]: [70, 'USD', older] });
    const between = Array.from({ length: i === 2 ? QUOTE_GROUP - 4 : 0 }, (_, n) => ({ id: 'fill' + n, symbol: 'FILL' + n, quoteSymbol: 'PT-FILL' + n }));   // 三種匯率、這一檔、這些剛好湊滿一批
    await plant({ quoteSymbol: mine, priceAt: OLD }, ...between, { id: 'mate', symbol: 'MATE', quoteSymbol: mate });
    let release = () => {}, waiting = () => {};
    const gate = new Promise(done => { release = () => done(undefined); }), asked = new Promise(done => { waiting = () => done(undefined); });
    const first = refreshQuotesIfStale({ fetchImpl: /** @type {any} */ (async (/** @type {string} */ url) => { const got = await said(url); if (String(url).includes(late)) { waiting(); await gate; } return got; }), quoteTtlMs: 0, maxAgeMs: 0 });
    await Promise.race([asked, first]);   // 沒問到要等的那一檔就寫完了：下一行會紅，不要一直等
    assert.deepEqual(await priced(), [77, OLD], `還在等的時候，先回來的也還沒寫（${why}）`);
    await refreshQuotesIfStale({ fetchImpl: yahoo({ [mine]: [75, 'USD', newer], [mate]: [70, 'USD', newer] }), quoteTtlMs: 0, maxAgeMs: 0 });
    assert.deepEqual(await priced(), [75, newer], `前提：後送出去的先寫進來了（${why}）`);
    release();
    assert.equal((await first).updated, 2, '前提：先送出去的那一次也真的走到寫入');
    assert.deepEqual(await priced(), [75, newer], why);
    assert.equal((await send('PUT', '/holdings/h', { price: 100 })).price, 75, `「更新報價」把 100 送回來（${why}）`);
  }
});

test('以前抓到過、這一次沒抓到：不可以拿以前那一筆來寫，後來手填的價會不見', async () => {
  await plant({ quoteSymbol: 'PT-GONE', priceAt: OLD });
  await refreshQuotesIfStale({ fetchImpl: yahoo({ 'PT-GONE': [70, 'USD', '2026-12-22T21:00:00.000Z'] }), quoteTtlMs: 0, maxAgeMs: 0 });
  assert.equal((await stored()).price, 70, '前提：以前抓到過');
  await send('PUT', '/holdings/h', { ...HOLDING, quoteSymbol: 'PT-GONE', price: 40 });
  const typed = await priced();
  assert.deepEqual(await refreshQuotesIfStale({ fetchImpl: yahoo({}), quoteTtlMs: 0, maxAgeMs: 0 }), { refreshed: true, updated: 0, skipped: 1, reason: 'no-prices' }, '前提：這一次沒抓到');
  assert.deepEqual(await priced(), typed);
});

test('「更新報價」｜送回來之前，別的分頁把這一檔換成別的幣別：抓到的是舊幣別報的，不寫，留著原來的價', async () => {
  await plant({ quoteSymbol: 'PT-MONEY', priceAt: OLD });
  await getQuotes(['PT-MONEY'], { fetchImpl: yahoo({ 'PT-MONEY': [70, 'USD', '2026-12-22T21:00:00.000Z'] }), ttlMs: 0 });
  await send('PUT', '/holdings/h', { currency: 'GBP' });
  const kept = await send('PUT', '/holdings/h', { price: 70 });
  assert.deepEqual([kept.price, kept.quoteRefused], [77, true], '沒寫進去要告訴瀏覽器');
  await send('PUT', '/holdings/h', { currency: 'USD' });
  const took = await send('PUT', '/holdings/h', { price: 70 });
  assert.deepEqual([took.price, 'quoteRefused' in took], [70, false], '改回來就照寫');
});

test('「更新報價」｜抓到的比報表舊、後端沒寫進去的那一檔，提示不可以算成已更新', async () => {
  const quotes = { 'PT-FRESH': [70, 'USD', '2026-12-22T21:00:00.000Z'], 'PT-STALE': [77, 'USD', '2026-12-18T21:00:00.000Z'] };
  await plant({ id: 'fresh', symbol: 'FRESH', quoteSymbol: 'PT-FRESH' }, { id: 'stale', symbol: 'STALE', quoteSymbol: 'PT-STALE', price: 14 }, { id: 'lost', symbol: 'LOST', quoteSymbol: 'PT-NOWHERE' });
  const db = await getDb();
  db.settings.ib = { ...db.settings.ib, lastEquity: { stock: 1700, cash: -170, date: '20261221' } };
  await saveDb(db);
  const said = /** @type {string[]} */ ([]);
  const { refreshQuotes } = createPortfolioRemoteActions({
    api: async (path, options) => (options ? send(options.method, path, options.body) : getQuotes(decodeURIComponent(path.split('symbols=')[1]).split(','), { fetchImpl: yahoo(quotes), ttlMs: 0 })),
    getElement: () => null, toast: message => { said.push(message); }, priced: () => {}, rerender: () => {}, getRouteSeq: () => 7, today: () => '2026-12-23', formatOriginalMoney: String, confirmMissing: () => false,
  });
  await refreshQuotes({}, db.holdings, []);
  assert.deepEqual([await priced('fresh'), await priced('stale')], [[70, quotes['PT-FRESH'][2]], [14, undefined]], '前提：一檔寫進去、一檔被擋下');
  assert.deepEqual(said, ['已更新 1 檔報價與匯率，2 檔略過（無資料、幣別不符，或抓到的比報表舊）']);
});

test('不到半分錢的股價照原樣記：捨成 0 會被當成沒有現價，槓桿停在報表那天', async () => {
  await plant({ quoteSymbol: 'PT-TINY' });
  await refreshQuotesIfStale({ fetchImpl: yahoo({ 'PT-TINY': [0.004, 'USD', '2026-12-22T21:00:00.000Z'] }) });
  assert.equal((await stored()).price, 0.004);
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

test('IBKR 同步｜網頁上的股價是報表那天之後的：留著，連時間一起', async () => {
  const later = '2026-12-22T00:30:00.000Z', rest = /** @type {[string, any, any?][]} */ ([
    ['報表那天的隔天', {}], ['報表沒有淨值那一段：看報表涵蓋到哪一天', { equity: null, period: { from: '20260101', to: '20261221' } }], ['報表那一列沒寫幣別', {}, { currency: '' }],
  ]);
  for (const [why, feed, position] of rest) {
    await plant({ priceAt: later });
    assert.deepEqual(await sync(feed, position), [77, later], why);
  }
});

test('IBKR 同步｜報表比較新、或比不出誰新：照報表的收盤價，時間拿掉', async () => {
  const cases = /** @type {[string, any, any?, any?][]} */ ([
    ['報表那天成交的：盤中的價、或就是那個收盤價', { priceAt: '2026-12-21T21:00:00.000Z' }],
    ['報表沒有淨值那一段：看報表涵蓋到哪一天，不是從哪一天開始', { priceAt: '2026-06-01T03:00:00.000Z' }, { equity: null, period: { from: '20260101', to: '20261221' } }],
    ['電腦的時鐘曾經快過頭，時間記到未來', { priceAt: FAKE }],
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
  await plant({ priceAt: '2026-12-22T03:00:00.000Z', currency: 'GBP' });
  assert.deepEqual(await sync({}, { marketPrice: 0 }), [77, undefined], '報表換了幣別、又沒給市價：那個價是用舊幣別報的，時間不可以留著');
  assert.equal((await stored()).currency, 'USD', '前提：幣別真的換了');
  assert.deepEqual(await sync(), [100, undefined], '補勾了 Mark Price，同一天的報表再同步一次：寫得進來');
});

test('報價停住了、報表比它新：同步寫得進來，接著自動抓、按「更新報價」都不可以把舊價寫回去；自己再改過現價也一樣', async () => {
  const stuck = '2026-12-18T21:00:00.000Z', fetchImpl = yahoo({ 'PT-STUCK': [77, 'USD', stuck] });
  const refetch = () => refreshQuotesIfStale({ fetchImpl, quoteTtlMs: 0, maxAgeMs: 0 });
  const cases = /** @type {[string, any, any?, any?][]} */ ([
    ['一般的報表', {}],
    ['淨值那一段沒寫日期：看報表涵蓋到哪一天', { equity: { stock: 1700, cash: -170, date: '' }, period: { from: '20260101', to: '20261221' } }, {}, { symbol: 'sample ' }],
    ['系統換算不了帳戶的基準幣別：報表一樣有給這一檔市價', { baseCurrency: 'EUR' }, { fxRateToBase: 0.9 }],
  ]);
  for (const [why, feed, position, planted] of cases) {
    await plant({ quoteSymbol: 'PT-STUCK', ...planted });
    await refetch();
    assert.deepEqual(await priced(), [77, stuck], '前提：報價停在報表之前');
    assert.deepEqual(await sync(feed, { marketPrice: 14, ...position }), [14, undefined], `停住的價不算比報表新｜${why}`);
    assert.deepEqual(await refetch(), { refreshed: true, updated: 0, skipped: 0 });
    assert.deepEqual(await priced(), [14, undefined], `自動抓｜${why}`);
    assert.equal((await send('PUT', '/holdings/h', { price: 77 })).price, 14, '「更新報價」回給瀏覽器的也是留著的那個價');
    assert.deepEqual(await priced(), [14, undefined], `「更新報價」｜${why}`);
    const db = await getDb();
    delete db.settings.ib.lastEquity.positions;
    await saveDb(db);
    await refetch();
    assert.deepEqual(await priced(), [14, undefined], `舊版程式同步過、還沒有逐檔紀錄的帳本｜${why}`);
  }
  await send('PUT', '/holdings/h', { ...HOLDING, quoteSymbol: 'PT-STUCK', price: 7 });
  const typed = await priced();
  assert.equal(typed[0], 7, '前提：真的改了');
  await refetch();
  assert.deepEqual(await priced(), typed, '自動抓：手填的比報表還新，更不可以蓋掉');
  await send('PUT', '/holdings/h', { price: 77 });
  assert.deepEqual(await priced(), typed, '「更新報價」');
});

test('報價不比報表舊、或現價比報表還舊：照報價寫', async () => {
  const cases = /** @type {[string, any, string, any?][]} */ ([
    ['倫敦收盤比美股早，還是同一天', { source: 'ib' }, '2026-12-21T16:35:00.000Z'],
    ['現價是手填的：只頂到下一次抓到股價為止', { source: 'ib', priceAt: '2026-12-23T03:00:00.000Z' }, '2026-12-22T21:00:00.000Z'],
    ['報表沒給這一檔市價，現價停在更早以前', { source: 'ib', priceAt: '2026-12-10T21:00:00.000Z' }, '2026-12-18T21:00:00.000Z'],
    ['不是 IBKR 的持股：報表裡沒有它', { source: 'manual' }, '2026-12-18T21:00:00.000Z'],
    ['現價是空白：沒有東西可以留', { source: 'ib', price: null }, '2026-12-18T21:00:00.000Z'],
    ['報表沒有淨值那一段：不知道是哪一天的', { source: 'ib' }, '2026-12-18T21:00:00.000Z', null],
    ['報表沒給這一檔市價，現價也沒記時間：那不是報表的收盤價，不知道是哪一天的', { source: 'ib' }, '2026-12-18T21:00:00.000Z', { stock: 1700, cash: -170, date: '20261221', positions: [{ symbol: 'OTHER', quantity: 7, value: 1700 }] }],
  ]);
  for (const [i, [why, planted, traded, equity = { stock: 1700, cash: -170, date: '20261221' }]] of cases.entries()) {
    await plant({ quoteSymbol: `PT-TAKE${i}`, ...planted });
    const db = await getDb();
    db.settings.ib = { ...db.settings.ib, lastEquity: equity };
    await saveDb(db);
    const fetchImpl = yahoo({ [`PT-TAKE${i}`]: [70, 'USD', traded] });
    await refreshQuotesIfStale({ fetchImpl });
    assert.deepEqual(await priced(), [70, traded], `自動抓：${why}`);
    await plant({ quoteSymbol: `PT-TAKE${i}`, ...planted });
    await send('PUT', '/holdings/h', { price: 70 });
    assert.deepEqual(await priced(), [70, traded], `「更新報價」：${why}`);
  }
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
