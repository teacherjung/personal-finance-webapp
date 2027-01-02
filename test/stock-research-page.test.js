import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';
import {
  createStockResearchPage,
  revealActiveStockTab,
  stockQuoteFromHoldings,
  stockSymbolFromHash,
  stockTabFromHash
} from '../public/modules/stock-research-page.js';

const esc = (value) => String(value ?? '').replace(/[&<>"']/g, char => ({
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
})[char]);

function button(dataset = {}) {
  return { dataset, onclick: null };
}

function fakeView(nodes = {}) {
  return {
    innerHTML: '',
    ownerDocument: { getElementById: () => null },
    querySelector: selector => {
      const value = nodes[selector];
      return Array.isArray(value) ? (value[0] || null) : (value || null);
    },
    querySelectorAll: selector => nodes[selector] || []
  };
}

function baseData(symbol = 'AAPL') {
  return {
    holdings: [{
      id: 'h1',
      symbol,
      name: symbol === 'AAPL' ? 'Apple' : 'Alphabet',
      layer: 'stock',
      currency: 'USD',
      quantity: 10,
      price: 200,
      avgCost: 150,
      quoteSymbol: symbol
    }],
    research: [{
      id: 'r1',
      symbol,
      thesis: '長期現金流',
      metrics: '營收',
      risks: '估值',
      status: 'valid',
      checkpoints: [{ date: '2026-07-01', note: '既有檢查' }]
    }],
    securities: {
      trades: [{
        id: 't1',
        symbol,
        source: 'ibkr',
        tradeDate: '2026-07-01',
        side: 'buy',
        quantity: 1,
        price: 180,
        netSettlement: 180,
        cashDirection: 'out',
        currency: 'USD'
      }]
    },
    summary: { netWorth: 2000000 },
    settings: { usdTwd: 32, ibConcentrationPct: 5, quotesLastAt: '2026-07-25T08:00:00.000Z' },
    fundamentals: {
      symbol,
      freshness: 'fresh',
      fresh: true,
      stale: false,
      fetchedAt: '2026-07-28T00:00:00.000Z',
      data: {
        symbol,
        market: 'US',
        company: { cik: '0000000001', name: `${symbol} Official`, sic: '3571', fiscalYearEnd: '12-31' },
        metrics: {},
        warnings: []
      }
    }
  };
}

function pageHarness(data = baseData(), nodes = {}) {
  let hash = '#stock?symbol=AAPL';
  let routeSeq = 1;
  const calls = [];
  const forms = [];
  const infos = [];
  const toasts = [];
  const root = fakeView(nodes);
  const responseOf = path => {
    if (/^\/stock-fundamentals\/[^/]+\/refresh$/.test(path)) {
      return data.fundamentalsRefresh || data.fundamentals;
    }
    if (/^\/stock-fundamentals\/[^/]+$/.test(path)) return data.fundamentals;
    return ({
      '/holdings': data.holdings,
      '/research': data.research,
      '/securities': data.securities,
      '/summary': data.summary,
      '/settings': data.settings
    })[path];
  };
  const render = createStockResearchPage({
    api: async (path, options) => {
      calls.push({ path, options });
      return responseOf(path);
    },
    getView: () => root,
    getHash: () => hash,
    getRouteSeq: () => routeSeq,
    getViewCurrency: () => 'TWD',
    esc,
    openForm: config => forms.push(config),
    openInfo: (title, html) => infos.push({ title, html }),
    toast: (message, error) => toasts.push({ message, error }),
    today: () => '2026-07-26'
  });
  return {
    render, root, calls, forms, infos, toasts, answer: responseOf,
    setHash: value => { hash = value; },
    setRouteSeq: value => { routeSeq = value; }
  };
}

test('個股研究頁路由｜每次從當下 hash 解析代號，非 stock 路由與缺代號回空', () => {
  assert.equal(stockSymbolFromHash('#stock?symbol=aapl'), 'AAPL');
  assert.equal(stockSymbolFromHash('#stock?foo=1&symbol=%20googl%20'), 'GOOGL');
  assert.equal(stockSymbolFromHash('#stock'), '');
  assert.equal(stockSymbolFromHash('#ib?symbol=AAPL'), '');
});

test('個股研究頁路由｜tab 深連結可重載，非法值與原型名稱一律回總覽', () => {
  assert.equal(stockTabFromHash('#stock?symbol=AAPL&tab=valuation'), 'valuation');
  assert.equal(stockTabFromHash('#stock?tab=trades&symbol=AAPL'), 'trades');
  for (const hash of [
    '#stock?symbol=AAPL',
    '#stock?symbol=AAPL&tab=not-real',
    '#stock?symbol=AAPL&tab=__proto__',
    '#stock?symbol=AAPL&tab=toString',
    '#ib?tab=trades'
  ]) {
    assert.equal(stockTabFromHash(hash), 'overview', hash);
  }
});

test('個股研究頁路由｜render 後把目前頁籤捲進可視範圍，缺 DOM 時安全略過', () => {
  const calls = [];
  revealActiveStockTab({
    querySelector: selector => selector === '.workspace-tab[aria-current="page"]'
      ? { scrollIntoView: options => calls.push(options) }
      : null
  });
  revealActiveStockTab(null);
  revealActiveStockTab({});
  assert.deepEqual(calls, [{ block: 'nearest', inline: 'center' }]);
});

test('個股研究頁報價｜只讀持股已保存現價，來源與日期不假裝成即時資料', () => {
  const quote = stockQuoteFromHoldings('aapl', baseData().holdings, baseData().settings);
  assert.deepEqual(quote, {
    price: 200,
    currency: 'USD',
    source: 'Yahoo Finance',
    asOf: '2026-07-25'
  });
  assert.equal(stockQuoteFromHoldings('NVDA', [{ symbol: 'NVDA', layer: 'satellite', price: 100, currency: 'USD' }], {}).price, 100, '登記過的公司放衛星也讀得到現價');
  assert.deepEqual(stockQuoteFromHoldings('COST', [{ symbol: 'COST', layer: 'satellite', price: 100, currency: 'GBP' }], {}), {}, '別的交易所的同代號不是那一家');
  assert.deepEqual(stockQuoteFromHoldings('GOOGL', baseData().holdings, baseData().settings), {});
  assert.deepEqual(stockQuoteFromHoldings('AAPL', [{
    symbol: 'AAPL', layer: 'stock', price: null, currency: 'USD', quoteSymbol: 'AAPL'
  }], baseData().settings), {}, '缺報價不可被 Number(null) 冒充成真的 0');
});

test('個股研究頁控制器｜平行讀五個唯讀來源，總覽與交易深連結各只顯示自己的內容', async () => {
  const harness = pageHarness();
  await harness.render();

  assert.deepEqual(harness.calls.map(call => call.path).sort(), [
    '/holdings', '/research', '/securities', '/settings', '/summary'
  ]);
  assert.ok(harness.calls.every(call => call.options == null));
  assert.match(harness.root.innerHTML, /AAPL/);
  assert.match(harness.root.innerHTML, /Apple/);
  assert.match(harness.root.innerHTML, /長期現金流/);
  assert.match(harness.root.innerHTML, /6\.4 萬/);
  assert.match(harness.root.innerHTML, /data-stock-tab="overview"/);
  assert.doesNotMatch(harness.root.innerHTML, /我的交易紀錄/);

  harness.setHash('#stock?symbol=AAPL&tab=trades');
  await harness.render();
  assert.match(harness.root.innerHTML, /data-stock-tab="trades"/);
  assert.match(harness.root.innerHTML, /我的交易紀錄/);
  assert.doesNotMatch(harness.root.innerHTML, /長期現金流|6\.4 萬/);
});

test('個股研究頁基本面｜只在基本面頁籤讀快取；fresh 不自動重抓', async () => {
  const harness = pageHarness();
  harness.setHash('#stock?symbol=AAPL&tab=fundamentals');
  await harness.render();

  assert.deepEqual(harness.calls.filter(call => call.path.startsWith('/stock-fundamentals')), [{
    path: '/stock-fundamentals/AAPL',
    options: undefined
  }]);
  assert.match(harness.root.innerHTML, /AAPL Official/);
  assert.match(harness.root.innerHTML, /SEC 官方資料已是最新快取/);
  assert.match(harness.root.innerHTML, /研究這家公司要問的八組問題/);
});

test('個股研究頁基本面｜missing 先畫可用內容再背景更新，手動研究不被外部資料擋住', async () => {
  const data = baseData();
  data.fundamentals = {
    symbol: 'AAPL',
    freshness: 'missing',
    fresh: false,
    stale: false,
    fetchedAt: null,
    data: null
  };
  data.fundamentalsRefresh = baseData().fundamentals;
  const refreshButton = button();
  const infoButton = button({ stockInfo: 'missing' });
  const mount = {
    innerHTML: '',
    querySelectorAll: selector => ({
      '[data-stock-fundamentals-refresh]': [refreshButton],
      '[data-stock-info]': [infoButton]
    })[selector] || []
  };
  const harness = pageHarness(data, { '[data-stock-fundamentals-root]': mount });
  harness.setHash('#stock?symbol=AAPL&tab=fundamentals');
  await harness.render();
  await new Promise(resolve => setImmediate(resolve));

  assert.deepEqual(harness.calls.filter(call => call.path.startsWith('/stock-fundamentals')).map(call => ({
    path: call.path,
    method: call.options?.method
  })), [
    { path: '/stock-fundamentals/AAPL', method: undefined },
    { path: '/stock-fundamentals/AAPL/refresh', method: 'POST' }
  ]);
  assert.match(mount.innerHTML, /AAPL Official/);
  assert.match(mount.innerHTML, /關鍵指標/);
  assert.match(mount.innerHTML, /營收/);
  infoButton.onclick();
  assert.equal(harness.infos.at(-1).title, '「尚未取得」是 0 嗎？',
    '背景替換基本面內容後，新說明按鈕仍要重新綁定');
});

test('個股研究頁基本面｜fresh 仍可手動更新，按鈕只走同一支 refresh API', async () => {
  const refreshButton = button();
  const mount = {
    innerHTML: '',
    querySelectorAll: selector => selector === '[data-stock-fundamentals-refresh]' ? [refreshButton] : []
  };
  const harness = pageHarness(baseData(), { '[data-stock-fundamentals-root]': mount });
  harness.setHash('#stock?symbol=AAPL&tab=fundamentals');
  await harness.render();

  assert.equal(typeof refreshButton.onclick, 'function');
  refreshButton.onclick();
  await new Promise(resolve => setImmediate(resolve));

  const refreshCalls = harness.calls.filter(call => call.path.endsWith('/refresh'));
  assert.deepEqual(refreshCalls, [{
    path: '/stock-fundamentals/AAPL/refresh',
    options: { method: 'POST' }
  }]);
  assert.deepEqual(harness.toasts.at(-1), { message: '官方基本面已更新', error: false });
});

test('個股研究頁控制器｜缺 symbol 直接顯示引導，不讀資料也不自動建立研究', async () => {
  const harness = pageHarness();
  harness.setHash('#stock');
  await harness.render();

  assert.equal(harness.calls.length, 0);
  assert.match(harness.root.innerHTML, /請先選擇一檔個股/);
  assert.doesNotMatch(harness.root.innerHTML, /data-stock-create/);
});

test('個股研究頁控制器｜同頁較舊請求晚回來也不能蓋掉新代號', async () => {
  let resolveFirst;
  const firstHoldings = new Promise(resolve => { resolveFirst = resolve; });
  let hash = '#stock?symbol=AAPL';
  let holdingCalls = 0;
  const root = fakeView();
  const allData = baseData('GOOGL');
  const render = createStockResearchPage({
    api: async path => {
      if (path === '/holdings') {
        holdingCalls += 1;
        if (holdingCalls === 1) return firstHoldings;
      }
      return ({
        '/holdings': allData.holdings,
        '/research': allData.research,
        '/securities': allData.securities,
        '/summary': allData.summary,
        '/settings': allData.settings
      })[path];
    },
    getView: () => root,
    getHash: () => hash,
    getRouteSeq: () => 1,
    getViewCurrency: () => 'TWD',
    esc,
    openForm: () => {},
    openInfo: () => {},
    toast: () => {},
    today: () => '2026-07-26'
  });

  const oldRender = render();
  hash = '#stock?symbol=GOOGL';
  await render();
  assert.match(root.innerHTML, /GOOGL/);
  resolveFirst(baseData('AAPL').holdings);
  await oldRender;
  assert.match(root.innerHTML, /GOOGL/);
  assert.doesNotMatch(root.innerHTML, /AAPL/);
});

test('個股研究頁控制器｜同代號的兩家公司照網址的幣別各看各的；較舊請求晚回來也不能蓋掉', async () => {
  const data = baseData('COST');
  data.holdings = /** @type {any} */ ([
    { id: 'us', symbol: 'COST', name: 'Costco', layer: 'core', currency: 'USD', quantity: 40, price: 987, avgCost: 800 },
    { id: 'uk', symbol: 'COST', name: 'Costain', layer: 'stock', currency: 'GBP', country: '英國', quantity: 400, price: 123, avgCost: 90 }
  ]);
  data.research = /** @type {any} */ ([{ ...data.research[0], valuationScenarios: { base: 500, currency: 'USD' } }]);
  let releaseFirst;
  const firstHoldings = new Promise(resolve => { releaseFirst = resolve; });
  let holdingCalls = 0;
  let hash = '#stock?symbol=COST&currency=GBP';
  const root = fakeView();
  const render = createStockResearchPage({
    api: async path => {
      if (path === '/holdings' && ++holdingCalls === 3) return firstHoldings;
      return ({ '/holdings': data.holdings, '/research': data.research, '/securities': data.securities, '/summary': data.summary, '/settings': data.settings })[path];
    },
    getView: () => root, getHash: () => hash, getRouteSeq: () => 1, getViewCurrency: () => 'TWD', esc,
    openForm: () => {}, openInfo: () => {}, toast: () => {}, today: () => '2026-07-26'
  });
  const shows = async (currency, own, other, price) => {
    hash = `#stock?symbol=COST${currency}&tab=valuation`;
    await render();
    assert.match(root.innerHTML, new RegExp(`${own}[\\s\\S]*現價 ${price} `));
    assert.doesNotMatch(root.innerHTML, new RegExp(other));
  };
  await shows('', 'Costco', 'Costain', 987);
  await shows('&currency=GBP', 'Costain', 'Costco', 123);
  hash = '#stock?symbol=COST&tab=valuation';
  const oldRender = render();
  hash = '#stock?symbol=COST&currency=GBP&tab=valuation';
  releaseFirst(data.holdings);
  await oldRender;
  assert.match(root.innerHTML, /Costain/, '先按的那一家晚回來，不能蓋掉現在看的這一家');
});

/** 同代號的兩家：名單上的 Costco（美元）與倫敦的 Costain（英鎊）。 */
const COSTCO = { id: 'us', symbol: 'COST', name: 'Costco', layer: 'stock', currency: 'USD', quantity: 40, price: 987, avgCost: 800 };
const COSTAIN = { id: 'uk', symbol: 'COST', name: 'Costain', layer: 'stock', currency: 'GBP', country: '英國', quantity: 400, price: 123, avgCost: 90 };

test('個股研究頁基本面｜撞名的那一家不查、不顯示官方財報；從名單上的那一家切過來，晚回來的也不收', async () => {
  const official = baseData('COST').fundamentals, missing = { symbol: 'COST', freshness: 'missing', fresh: false, stale: false, fetchedAt: null, data: null };
  const uk = '#stock?symbol=COST&currency=GBP&tab=fundamentals', us = '#stock?symbol=COST&tab=fundamentals', notice = /系統認得的 COST 是用 USD 買賣的「Costco」；這一檔用 GBP 買賣，當成另一家公司，所以不查、也不顯示/;
  const settle = () => new Promise(resolve => setImmediate(resolve));
  for (const late of ['讀快取', '背景更新']) for (const arrives of ['新的一頁畫好之後', '網址換了、還沒重畫']) {
    const where = `${late}在${arrives}才回來`, mount = { innerHTML: '', querySelectorAll: () => [] };
    /** @type {(value: any) => void} */
    let release = () => {};
    const waiting = new Promise(resolve => { release = resolve; });
    const data = { ...baseData('COST'), holdings: /** @type {any} */ ([COSTCO, COSTAIN]), fundamentals: /** @type {any} */ (late === '讀快取' ? waiting : missing), fundamentalsRefresh: waiting };
    const page = pageHarness(data, { '[data-stock-fundamentals-root]': mount });
    const asked = () => page.calls.filter(call => call.path.startsWith('/stock-fundamentals')).length;

    page.setHash(us);
    const first = page.render();
    await settle();
    assert.equal(asked(), late === '讀快取' ? 1 : 2, `${where}：對照，名單上的那一家真的去查了`);
    const before = [asked(), mount.innerHTML];

    page.setHash(uk);
    const second = arrives === '新的一頁畫好之後' ? page.render() : null;
    await settle();
    if (second) assert.match(page.root.innerHTML, notice, `${where}：對照，新的一頁不必等官方財報就畫好了`);
    release(official);
    await first; await settle();
    await (second || page.render());
    assert.deepEqual([asked(), mount.innerHTML], before, `${where}：沒有再查，也沒有寫進畫面`);
    assert.match(page.root.innerHTML, notice, where);
    assert.doesNotMatch(page.root.innerHTML, /COST Official|data-stock-fundamentals-refresh/, where);
  }

  const data = { ...baseData('COST'), holdings: /** @type {any} */ ([COSTAIN]) }, page = pageHarness(data);
  page.setHash(us);
  await page.render();
  assert.match(page.root.innerHTML, notice, '舊書籤沒寫幣別，手上只有撞名的那一家');
  assert.equal(page.calls.some(call => call.path.startsWith('/stock-fundamentals')), false);
  data.holdings = /** @type {any} */ ([COSTCO, COSTAIN]);
  await page.render();
  assert.match(page.root.innerHTML, /COST Official/, '同一個網址，看的是名單上的那一家時照常顯示');
  assert.doesNotMatch(page.root.innerHTML, notice);
});

test('個股研究頁控制器｜交易紀錄連幣別一起對：同代號的兩家互切、舊書籤、沒寫幣別、沒登記的公司都不混', async () => {
  const data = baseData('COST'), trade = (/** @type {string} */ symbol, /** @type {string} */ currency, /** @type {number} */ price) => ({ ...data.securities.trades[0], id: `${symbol}${currency}`, symbol, currency, price });
  data.securities.trades = [trade('COST', 'USD', 987), trade('cost', 'GBP', 0.91), trade('COST', '', 55), trade('ZZZ', 'USD', 11), trade('ZZZ', 'GBP', 22)];
  data.research = [...data.research, { ...data.research[0], id: 'r2', symbol: 'ZZZ' }];
  const page = pageHarness(data), zzz = (/** @type {string} */ currency) => ({ ...COSTCO, id: `z${currency}`, symbol: 'ZZZ', name: 'Zed', currency });
  const open = async (/** @type {string} */ query, /** @type {any[]} */ holdings) => {
    data.holdings = holdings;
    page.setHash(`#stock?${query}&tab=trades`);
    await page.render();
    const { document } = new JSDOM(page.root.innerHTML).window;
    return [[...document.querySelectorAll('.stock-trades-table tbody tr')].map(tr => tr.children[3]?.textContent).join(), ...[...document.querySelectorAll('.stock-trades-note')].map(note => (/（(.*?)）/.exec(note.textContent) || [])[1])];
  };
  assert.deepEqual(await open('symbol=COST', [COSTCO, COSTAIN]), ['987', '幣別：GBP、沒寫']);
  assert.deepEqual(await open('symbol=COST&currency=GBP', [COSTCO, COSTAIN]), ['0.91', '幣別：USD、沒寫']);
  assert.deepEqual(await open('symbol=COST', [COSTCO, COSTAIN]), ['987', '幣別：GBP、沒寫'], '切回來');
  assert.deepEqual(await open('symbol=COST', [COSTAIN]), ['0.91', '幣別：USD、沒寫'], '舊書籤沒寫幣別，手上只有撞名的那一家');
  assert.deepEqual(await open('symbol=COST', []), ['987', '幣別：GBP、沒寫'], '賣光了：照名單');
  assert.deepEqual(await open('symbol=ZZZ', [zzz('GBP')]), ['22', '幣別：USD'], '沒登記的公司照手上那一筆');
  assert.deepEqual(await open('symbol=ZZZ&currency=GBP', [zzz('USD'), zzz('GBP')]), ['22', '幣別：USD'], '網址寫了就聽網址的');
  assert.deepEqual(await open('symbol=ZZZ', [zzz('USD'), zzz('GBP')]), ['22,11', 'GBP、USD'], '兩種都有持股：都列，並說分不出來');
  assert.deepEqual(await open('symbol=ZZZ', []), ['22,11', 'GBP、USD'], '賣光了、什麼線索都沒有：都列，並說分不出來');
});

test('個股研究頁控制器｜同代號快速切頁籤時，舊頁晚回來不能蓋掉新頁籤', async () => {
  let resolveFirst;
  const firstHoldings = new Promise(resolve => { resolveFirst = resolve; });
  let hash = '#stock?symbol=AAPL&tab=overview';
  let holdingCalls = 0;
  const root = fakeView();
  const data = baseData();
  const render = createStockResearchPage({
    api: async path => {
      if (path === '/holdings') {
        holdingCalls += 1;
        if (holdingCalls === 1) return firstHoldings;
      }
      return ({
        '/holdings': data.holdings,
        '/research': data.research,
        '/securities': data.securities,
        '/summary': data.summary,
        '/settings': data.settings
      })[path];
    },
    getView: () => root,
    getHash: () => hash,
    getRouteSeq: () => 1,
    getViewCurrency: () => 'TWD',
    esc,
    openForm: () => {},
    openInfo: () => {},
    toast: () => {},
    today: () => '2026-07-26'
  });

  const oldRender = render();
  hash = '#stock?symbol=AAPL&tab=trades';
  await render();
  assert.match(root.innerHTML, /data-stock-tab="trades"/);
  resolveFirst(data.holdings);
  await oldRender;
  assert.match(root.innerHTML, /data-stock-tab="trades"/);
  assert.doesNotMatch(root.innerHTML, /data-stock-tab="overview"/);
});

test('個股研究頁基本面｜AAPL 背景更新慢回來，不得改寫已切到的 GOOGL 頁面', async () => {
  let releaseRefresh;
  const delayedRefresh = new Promise(resolve => { releaseRefresh = resolve; });
  let hash = '#stock?symbol=AAPL&tab=fundamentals';
  const root = fakeView();
  const mount = {
    innerHTML: '',
    querySelectorAll: () => []
  };
  root.querySelector = selector => selector === '[data-stock-fundamentals-root]' ? mount : null;
  const aapl = baseData('AAPL');
  const googl = baseData('GOOGL');
  let current = aapl;
  const render = createStockResearchPage({
    api: async (path, options) => {
      if (path === '/stock-fundamentals/AAPL') {
        return { symbol: 'AAPL', freshness: 'missing', fresh: false, stale: false, data: null };
      }
      if (path === '/stock-fundamentals/AAPL/refresh' && options?.method === 'POST') return delayedRefresh;
      return ({
        '/holdings': current.holdings,
        '/research': current.research,
        '/securities': current.securities,
        '/summary': current.summary,
        '/settings': current.settings
      })[path];
    },
    getView: () => root,
    getHash: () => hash,
    getRouteSeq: () => 1,
    getViewCurrency: () => 'TWD',
    esc,
    openForm: () => {},
    openInfo: () => {},
    toast: () => {},
    today: () => '2026-07-26'
  });

  await render();
  const aaplMountBeforeNavigation = mount.innerHTML;
  current = googl;
  hash = '#stock?symbol=GOOGL&tab=overview';
  await render();
  assert.match(root.innerHTML, /GOOGL/);

  releaseRefresh(aapl.fundamentals);
  await new Promise(resolve => setImmediate(resolve));
  assert.match(root.innerHTML, /GOOGL/);
  assert.doesNotMatch(root.innerHTML, /AAPL Official/);
  assert.equal(mount.innerHTML, aaplMountBeforeNavigation, '離頁後舊背景回應連舊 mount 都不可再寫');
});

test('個股研究頁基本面｜更新還在路上他改了觀察重點、這一頁重畫過：晚到的那一次不可以把改之前的畫回去', async () => {
  const data = baseData(), page = pageHarness(data), root = fakeView(), mount = { innerHTML: '', querySelectorAll: () => [] };
  root.querySelector = selector => selector === '[data-stock-fundamentals-root]' ? mount : null;
  /** @type {((fundamentals: any) => void)[]} */ const late = [];
  const api = async path => path.endsWith('/refresh') ? new Promise(yes => { late.push(yes); })
    : path.startsWith('/stock-fundamentals/') ? { symbol: 'AAPL', freshness: 'missing', fresh: false, stale: false, data: null } : page.answer(path);
  const render = createStockResearchPage({ api, getView: () => root, getHash: () => '#stock?symbol=AAPL&tab=fundamentals', getRouteSeq: () => 1, getViewCurrency: () => 'TWD', esc, openForm: () => {}, openInfo: () => {}, toast: () => {}, today: () => '2026-07-26' });
  const arrive = async (/** @type {number} */ i) => { late[i](data.fundamentals); await new Promise(r => setImmediate(r)); return mount.innerHTML; };
  await render();
  data.research = [{ ...data.research[0], metrics: '會員續約率' }];
  await render();
  assert.match(mount.innerHTML, /會員續約率/);
  assert.match(await arrive(0), /會員續約率/);
  assert.match(await arrive(1), /會員續約率[^]*AAPL Official|AAPL Official[^]*會員續約率/, '這一次自己問的照樣填進去');
});

test('個股研究頁互動｜說明、編輯與檢查點都接正確入口，儲存後仍在原頁才重畫', async () => {
  const infoButton = button({ stockInfo: 'cap' });
  const editButton = button();
  const checkpointButton = button();
  const data = baseData(), harness = pageHarness(data, {
    '[data-stock-info]': [infoButton],
    '[data-stock-edit], [data-stock-create]': [editButton],
    '[data-stock-add-checkpoint]': [checkpointButton]
  });
  await harness.render();

  infoButton.onclick();
  assert.equal(harness.infos[0].title, '個股上限怎麼看？');
  assert.match(harness.infos[0].html, /凍結加碼/);
  assert.match(harness.infos[0].html, /不會叫你賣/);

  editButton.onclick();
  assert.equal(harness.forms[0].title, 'AAPL 研究卡');
  await harness.forms[0].onSubmit({ thesis: '更新論點', metrics: '新指標', risks: '新風險' });
  assert.deepEqual(harness.calls.findLast(call => call.options?.method === 'PUT'), {
    path: '/research/r1',
    options: {
      method: 'PUT',
      body: { thesis: '更新論點', metrics: '新指標', risks: '新風險' }
    }
  });

  checkpointButton.onclick();
  assert.equal(harness.forms[1].title, 'AAPL 新增檢查點');
  const [card] = data.research;
  data.research = [{ ...card, checkpoints: [...card.checkpoints, { date: '2026-07-25', note: '填表單的時候，別的分頁記的' }] }];
  const reads = () => harness.calls.filter(call => call.path === '/holdings').length, before = reads();
  await harness.forms[1].onSubmit({ date: '2026-07-07', note: '補記那一天的' });   // 記他選的那一天，不是今天
  assert.deepEqual(harness.calls.findLast(call => call.options?.method === 'PUT'), {
    path: '/research/r1',
    options: {
      method: 'PUT',
      body: {
        checkpoints: [
          { date: '2026-07-01', note: '既有檢查' },
          { date: '2026-07-25', note: '填表單的時候，別的分頁記的' },
          { date: '2026-07-07', note: '補記那一天的' }
        ]
      }
    }
  });
  assert.equal(harness.toasts.at(-1).message, '已記錄檢查點');
  assert.equal(reads(), before + 1, '存好了要重讀一次，下面才看得到');

  harness.setRouteSeq(2);
  await harness.forms[1].onSubmit({ date: '2026-07-07', note: '送出之後就去了別頁' });
  assert.equal(reads(), before + 1, '已經走了，不可以把別頁換掉');
});

test('個股研究頁背景更新｜股價換新的才畫；換之前先叫一聲，不把頁籤捲進來；財報那一頁沒有股價，不畫、也不再問一次', async () => {
  /** @type {string[]} */ const said = [];
  const data = baseData(), page = pageHarness(data, { '.workspace-tab[aria-current="page"]': { scrollIntoView: () => said.push('捲') } });
  await page.render();
  assert.deepEqual(said, ['捲'], '前提：他自己換頁的時候要捲');
  const before = page.root.innerHTML;
  data.holdings[0].price = 270;
  await page.render(() => { said.push(page.root.innerHTML === before ? '舊的還在' : '已經換掉'); });
  assert.deepEqual(said, ['捲', '舊的還在']);
  assert.notEqual(page.root.innerHTML, before);

  page.setHash('#stock?symbol=AAPL&tab=fundamentals');
  await page.render();
  const facts = page.root.innerHTML, asked = page.calls.length;
  data.holdings[0].price = 370;
  await page.render(() => assert.fail('不應該畫'));
  assert.deepEqual([page.root.innerHTML === facts, page.calls.length], [true, asked]);
  await page.render();
  assert.equal(page.root.innerHTML, facts, '換過股價重畫一次，也是一樣的字');
});

test('個股研究頁背景更新｜表單開著的時候更新過：存好之後照樣重畫；比較早問的晚回來失敗，不可以換掉畫好的那一頁', async () => {
  const data = baseData(), edit = button(), page = pageHarness(data, { '[data-stock-edit], [data-stock-create]': [edit] });
  await page.render();
  edit.onclick();
  await page.render(() => {});
  const asked = page.calls.length;
  await page.forms[0].onSubmit({ thesis: '寫到一半', metrics: '', risks: '' });
  await new Promise(r => setImmediate(r));
  assert.ok(page.calls.slice(asked).some(({ path, options }) => path === '/holdings' && !options), '存好之後要再讀一次');

  /** @type {((error: Error) => void)[]} */ const waiting = [];
  let held = true;
  const root = fakeView();
  const render = createStockResearchPage({ api: async path => held ? new Promise((_, no) => { waiting.push(no); }) : page.answer(path), getView: () => root, getHash: () => '#stock?symbol=AAPL', getRouteSeq: () => 1, getViewCurrency: () => 'TWD', esc, openForm: () => {}, openInfo: () => {}, toast: () => {}, today: () => '2026-07-26' });
  const early = render();
  held = false;
  await render(() => {});
  const drawn = root.innerHTML;
  for (const no of waiting) no(new Error('斷線'));
  await early;
  assert.equal(root.innerHTML, drawn);
  held = true;
  const only = render();
  for (const no of waiting) no(new Error('斷線'));
  await assert.rejects(only, /斷線/, '沒有被取代的照樣說讀不到');
});

test('個股研究頁接線｜app router 先拆 query，index 載入研究頁專用 CSS', async () => {
  const [app, index] = await Promise.all([
    readFile(new URL('../public/app.js', import.meta.url), 'utf8'),
    readFile(new URL('../public/index.html', import.meta.url), 'utf8')
  ]);
  assert.match(app, /location\.hash\.replace\(\/\^#\/, ''\)\.split\('\?'\)\[0\]/);
  assert.match(app, /classList\.toggle\('stock-research-route', route === 'stock'\)/);
  assert.match(app, /stock:\s*renderStockResearch/);
  assert.match(index, /href="stock-research\.css"/);
});
