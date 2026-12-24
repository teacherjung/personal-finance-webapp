// @ts-check
// 投資組合頁整條路：帳上的持股與帳戶 → 模型 → 持股曝險、紀律檢查、幣別曝險、持股公司 Top 20 四張卡與列印報表。
// 各函式自己的考題直接餵手造的中間資料，守不到「中間那一段沒交過去」；這裡載入真的 app.js，只給假櫃檯（題名關鍵字「別處存了新匯率」那一題，存設定走真的後端）。
// 做法同 test/daily-numbers-ui.test.js；不可與別的考題合檔。守不到：真瀏覽器的排版、滑鼠停留時明細有沒有浮出來。
/* global document, location */   // boot() 把 jsdom 的 document 定到 globalThis（node --test 每檔一個行程）
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { JSDOM } from 'jsdom';
import { COMPOSITION } from '../public/modules/portfolio-exposure.js';

const etf = (/** @type {string} */ symbol) => ({ id: symbol, symbol, layer: 'core', currency: 'USD', quantity: 100, price: 100, cost: 10_000 });
// 匯率 32：每檔 32 萬台幣。SMH 拆成美 71.1%、台 10.6%、荷 9.3%、韓 8.5%、瑞士 0.5%。
const HOLDINGS = () => [etf('CSPX'), etf('SMH'), etf('SJPA'), { ...etf('AAPL'), layer: 'stock' }];
const SETTINGS = { usdTwd: 32, fxTwd: {}, ibConcentrationPct: 5, equityCapPct: 90, countryCapPct: 15, chinaCapPct: 15, levCapPct: 1.3, ibMaintenancePct: 25 };
/** 路徑 → 回什麼；給函式的就由它回（收到的跟 fetch 一樣）。 @type {Record<string, any>} */
const API = {
  '/api/holdings': HOLDINGS(), '/api/settings': SETTINGS,
  '/api/accounts': [{ id: 'a1', name: '合成美元戶', type: 'bank', class: '現金', currency: 'USD', balance: 1000 }],
  '/api/watchlist': [], '/api/research': [], '/api/philosophy': [], '/api/portfolioSnapshots': [], '/api/ibTrades': [],
  '/api/summary': { netWorth: 2_000_000, reminders: [], defaultFx: [], missingFx: [] },
};

const realFetch = globalThis.fetch;   // boot() 會把全域的換成假櫃檯；要打真的後端就用這一份，在檔案最上面留才不會留到假的
// 帳本也在最上面就指到暫存檔：不管哪一題先載入後端，都不會開到真帳本。
const STORE = join(tmpdir(), `finance-portfolio-page-${process.pid}.db`);
process.env.STORE_FILE = STORE;
after(() => { for (const suffix of ['', '.bak', '.pre-ledger-migration.bak', '-wal', '-shm', '.json']) rmSync(STORE + suffix, { force: true }); });
/** @type {any} */ let app;
/** 列印視窗收到的 HTML。 */ let printed = '';
async function boot() {
  if (app) return;
  const dom = new JSDOM('<!doctype html><html><body><nav id="nav"></nav><button id="snapshotBtn"></button><main id="view"></main><div id="modal-root"></div><div id="toast-root"></div></body></html>',
    { url: 'http://localhost/#ib', pretendToBeVisual: true });
  const win = /** @type {any} */ (dom.window);
  for (const k of ['document', 'window', 'location', 'localStorage', 'HTMLElement', 'Element', 'Node', 'Event', 'CustomEvent', 'MutationObserver', 'requestAnimationFrame', 'getComputedStyle']) {
    Object.defineProperty(globalThis, k, { value: k === 'window' ? win : win[k], configurable: true, writable: true });
  }
  Object.defineProperty(globalThis, 'Chart', { configurable: true, writable: true, value: class { destroy() {} } });
  Object.defineProperty(globalThis, 'fetch', { configurable: true, writable: true, value: async (/** @type {string} */ url, /** @type {any} */ init) => {
    const answer = API[String(url).split('?')[0]];
    return typeof answer === 'function' ? answer(url, init) : new Response(JSON.stringify(answer ?? {}), { status: 200, headers: { 'Content-Type': 'application/json' } });
  } });
  win.open = () => ({ document: { open() { printed = ''; }, write(/** @type {string} */ html) { printed += html; }, close() {} } });
  app = await import('../public/app.js');
  await app.bootSettled;
  await settle();
}
const settle = async () => { for (let i = 0; i < 30; i++) await new Promise(r => setTimeout(r, 1)); };
/** 改假帳本、重開投資組合頁。 @param {Record<string, any>} [patch] */
async function open(patch = {}) {
  await boot();
  Object.assign(API, { '/api/holdings': HOLDINGS(), '/api/settings': SETTINGS }, patch);
  location.hash = '#ib';
  await app.router();
  await settle();
}
/** 一張卡的每一列：{ 列名: { 右邊的數字, 長條寬, 明細 } }。 @param {string} title */
function card(title) {
  const found = [...document.querySelectorAll('.chart-card')].find(el => el.querySelector('h3')?.textContent?.trim().startsWith(title));
  assert.ok(found, `頁面上要有「${title}」`);
  return Object.fromEntries([...found.querySelectorAll('.tip-row')].map(row => {
    const text = (/** @type {Element|null|undefined} */ el) => String(el?.textContent ?? '').replace(/\s+/g, ' ').trim();
    const tip = [...row.querySelectorAll('.bar-tip > *')].map(line => line.classList.contains('bar-tip-title') ? text(line) : [...line.children].map(text).join('＝'));
    return [text(row.firstElementChild), { value: text(row.querySelector('.rval')), width: /** @type {any} */ (row.querySelector('.rbar > div'))?.style.width, tip }];
  }));
}
/** 列印報表「持股曝險」那一節：每列與下面的註。 @returns {Promise<{ rows: string[][], note: string }>} */
async function printedRegions() {
  /** @type {any} */ (document.querySelector('#printPortfolio')).click();
  await settle();
  const section = [...new JSDOM(printed).window.document.querySelectorAll('section')].find(el => el.querySelector('h2')?.textContent?.startsWith('持股曝險'));
  assert.ok(section, '報表要有「持股曝險」');
  return { rows: [...section.querySelectorAll('tbody tr')].map(tr => [...tr.children].map(td => String(td.textContent))), note: String(section.querySelector('p.muted')?.textContent ?? '') };
}

// 期望值由比重表算出，不寫死：表以後會更新，這裡守的是「有沒有照表交到畫面上」。
const smh = (/** @type {string} */ region) => COMPOSITION.SMH.regions[region] * 320_000;
const SMALL = ['台灣', '荷蘭', '韓國', '瑞士'];
const wan = (/** @type {number} */ n) => { const v = n / 10_000; return `${Math.abs(v) >= 10 ? Math.round(v) : v.toFixed(1)} 萬`; };
const int = (/** @type {number} */ n) => Math.round(n).toLocaleString('en-US');
const us = 640_000 + smh('美國');
const other = SMALL.reduce((sum, region) => sum + smh(region), 0);

test('投資組合頁：帳上的持股走到四張卡，每一列都有國家、金額與來源', async () => {
  await open();
  const regions = card('持股曝險');
  assert.deepEqual(Object.keys(regions), ['美國', '日本', '其他']);
  assert.equal(regions.美國.value, `${(us / 12_800).toFixed(1)}% ${wan(us)}`);
  assert.deepEqual(regions.美國.tip, ['美國來自', 'CSPX＝32 萬', 'AAPL＝32 萬', `SMH＝${wan(smh('美國'))}`]);
  assert.deepEqual(regions.日本, { value: '25.0% 32 萬', width: `${Number((320_000 / us * 100).toFixed(1))}%`, tip: ['日本來自', 'SJPA＝32 萬'] });
  assert.deepEqual(regions.其他.tip, ['不到 5% 的國家', ...SMALL.map(region => `${region} SMH＝${wan(smh(region))}`)]);

  const caps = card('紀律檢查');
  assert.deepEqual(Object.keys(caps), ['股票總曝險', 'AAPL', '日本（穿透）', 'IB 融資槓桿'], '佔比小的國家收成一句');
  assert.deepEqual(caps['日本（穿透）'].tip, ['日本來自', 'SJPA＝32 萬']);
  assert.match(caps['日本（穿透）'].value, /^16\.0%\/15%凍結$/);
  assert.deepEqual(caps.股票總曝險.tip, ['股票來自', 'CSPX＝32 萬', 'SMH＝32 萬', 'SJPA＝32 萬', 'AAPL＝32 萬']);

  assert.deepEqual(card('幣別曝險').USD.tip, ['持股', 'CSPX＝32 萬', 'SMH＝32 萬', 'SJPA＝32 萬', 'AAPL＝32 萬', '帳戶', '合成美元戶＝3.2 萬']);
  assert.deepEqual(card('持股公司')['1蘋果'].tip.slice(0, 2), ['蘋果來自', 'AAPL＝32 萬']);
});

test('投資組合頁：伺服器自動更新過的 ETF 比重走到卡片、紀律檢查與說明窗；沒更新過的用內建表', async () => {
  const summary = API['/api/summary'];
  await open({ '/api/summary': { ...summary, etfWeights: { updated: { SMH: { asOf: '2099-12-31', regions: { 台灣: 0.5, 日本: 0.5 }, source: 'sec' } }, checkedAt: '2099-12-31T04:00:00.000Z' } } });
  try {
    assert.deepEqual(card('持股曝險').台灣.tip, ['台灣來自', 'SMH＝16 萬']);
    assert.deepEqual(card('紀律檢查')['日本（穿透）'].tip, ['日本來自', 'SJPA＝32 萬', 'SMH＝16 萬']);
    /** @type {any} */ (document.querySelector('#regionInfo')).click();
    const text = String(document.querySelector('#modal-root')?.textContent).replace(/\s+/g, ' ');
    assert.match(text, /SMH（倫敦掛牌那檔）：台灣 50%、日本 50%（2099\/12\/31 的資料，自動更新）/);
    assert.match(text, /上次查是 12\/31。/);
  } finally { await open({ '/api/summary': summary }); }
  assert.deepEqual(card('持股曝險').日本.tip, ['日本來自', 'SJPA＝32 萬'], '回到沒更新過的狀態，不能留著上一次的');
});

test('投資組合頁：同步之後股價跌了，槓桿照現在的股價算，借款寫明是哪天同步的；列印報表同一套', async () => {
  const year = new Date().getFullYear() - 1, lastSync = new Date(year, 0, 7, 9).toISOString();   // 用去年：今年還沒到的日子，算式會當成時鐘錯了、不採用
  // 同步那天 CSPX 每股 125 美元（帳上 100 股 × 現價 100）：股票從 40,000 美元跌成 37,500，借 10,000
  const holdings = API['/api/holdings'].map((/** @type {any} */ each) => each.symbol === 'CSPX' ? { ...each, priceAt: new Date(year, 0, 8, 9).toISOString() } : each);
  const ib = { lastSync, lastEquity: { stock: 40_000, cash: -10_000, date: `${year}0106`, positions: [{ symbol: 'CSPX', quantity: 100, value: 12_500 }] } };
  await open({ '/api/settings': { ...SETTINGS, ib }, '/api/holdings': holdings });
  try {
    const text = String(document.querySelector('#view')?.textContent).replace(/\s+/g, ' ');
    assert.match(text, /IB 融資槓桿 ?1\.36 倍 ?IB 淨值 88 萬｜IB 融資 32 萬（\d+\/1\/7 同步）/);
    assert.match(card('紀律檢查')['IB 融資槓桿'].value, /^1\.36x\/1\.3x停借$/);
    assert.match(text, /IB 持倉市值再跌 64% 會觸及強平線/, '照報表那天的 40,000 算會是 67%');
    assert.ok(text.includes(`股票：${year}/1/7 同步的股數，乘最近的股價（到 ${year}/1/8 09:00；休市時是收盤價）。借款：${year}/1/7 同步的金額（報表到 ${year}/1/6）。若 IB 危機時`), text);
    await printedRegions();
    assert.match(printed, /IB 融資 [^（<]+（\d+\/1\/7 同步）・IB 融資槓桿 1\.36x/);
  } finally { await open(); }
});

test('投資組合頁：借款照帳戶餘額算的時候不寫哪天同步的；點名的代號是文字，不可以變成頁面上的東西', async () => {
  const [first] = API['/api/holdings'], accounts = API['/api/accounts'], odd = '<img src=x>';
  await open({ '/api/settings': { ...SETTINGS, ib: { lastSync: new Date().toISOString(), lastEquity: null } },
    '/api/holdings': [{ ...first, source: 'ib', priceAt: new Date().toISOString() }, { ...first, id: 'odd', symbol: odd, source: 'ib', priceAt: undefined }],
    '/api/accounts': [{ id: 'usd', name: 'IB USD', type: 'cash', class: '現金', currency: 'USD', ibCashCur: 'USD', balance: -3000 }] });
  try {
    const view = document.querySelector('#view'), text = String(view?.textContent).replace(/\s+/g, ' ');
    assert.match(text, /IB 融資 9\.6 萬/, '前提：真的有借款');
    assert.match(text, /借款：IBKR 現金帳戶裡的負餘額。/);
    assert.doesNotMatch(text, /null|undefined|同步）/);
    assert.ok(text.includes(`${odd} 沒有報價代號`), '前提：真的點名了');
    assert.equal(view?.querySelectorAll('img[src="x"]').length, 0);
  } finally { await open({ '/api/accounts': accounts }); }
});

test('投資組合頁：國家上限設 0 時，佔比再小的國家也各有一行、標凍結', async () => {
  await open({ '/api/settings': { ...SETTINGS, countryCapPct: 0 } });
  const caps = card('紀律檢查');
  for (const region of SMALL) {
    assert.match(caps[`${region}（穿透）`]?.value ?? '', /\/0%凍結$/, region);
    assert.deepEqual(caps[`${region}（穿透）`].tip, [`${region}來自`, `SMH＝${wan(smh(region))}`]);
  }
});

test('投資組合頁：列印報表的國家跟畫面同一套，小國註記的金額與單位跟著計價走', async () => {
  await open();
  /** @param {number} rate @param {string} unit */
  const expected = (rate, unit) => {
    const amount = (/** @type {number} */ twd) => `${int(twd / rate)} ${unit}`;
    return {
      rows: [['美國', us], ['日本', 320_000], ['其他', other]].map(([region, twd]) => [String(region), amount(Number(twd)), `${(Number(twd) / 12_800).toFixed(1)}%`]),
      note: `註：「其他」含不到 5% 的國家：${SMALL.map(region => `${region} ${amount(smh(region))}`).join('、')}。`,
    };
  };
  assert.deepEqual(await printedRegions(), expected(1, '元'));
  try {
    /** @type {any} */ (document.querySelector('.fee-tog[data-cur="USD"]')).click();
    await settle();
    assert.deepEqual(await printedRegions(), expected(32, 'USD'));
  } finally {
    /** @type {any} */ (document.querySelector('.fee-tog[data-cur="TWD"]')).click();
    await settle();
  }
});

test('投資組合頁：放空的持股讓某一國變負的，卡片與報表都要列出來，各列加起來才等於股票部位', async () => {
  // TSM −16 萬：台灣＝SMH 帶來的減掉它，佔股票部位超過 5%；荷、韓、瑞士仍在「其他」。
  await open({ '/api/holdings': [...HOLDINGS(), { ...etf('TSM'), layer: 'stock', quantity: -50, cost: -5000 }] });
  const taiwan = smh('台灣') - 160_000, total = 1_120_000;
  const regions = card('持股曝險');
  assert.deepEqual(Object.keys(regions), ['美國', '日本', '台灣', '其他']);
  assert.equal(regions.台灣.value.replace('−', '-'), `${(taiwan / total * 100).toFixed(1)}% ${wan(taiwan)}`);
  assert.equal(regions.台灣.width, `${Number((-taiwan / us * 100).toFixed(1))}%`, '長條照大小畫，負的寬度瀏覽器會當沒寫');
  assert.deepEqual(regions.台灣.tip.map(line => line.replace('−', '-')), ['台灣來自', `SMH＝${wan(smh('台灣'))}`, 'TSM＝-16 萬']);
  assert.ok(Object.hasOwn(card('紀律檢查'), '台灣（穿透）'), '負的也不算「佔比小」');

  const report = await printedRegions();
  const amounts = report.rows.map(row => Number(row[1].replace('−', '-').replace(/[^\d-]/g, '')));
  assert.deepEqual(report.rows.map(row => row[0]), ['美國', '日本', '台灣', '其他']);
  assert.equal(amounts.reduce((sum, n) => sum + n, 0), total);
});

/** 按「更新報價」，等到提示出現、整頁也重畫好（按鈕換了一顆新的）。提示會自己消失，一出現就記下來、點掉（不點，它的計時器會拖住整支考題）。 @returns {Promise<string>} */
async function refreshQuotes() {
  const button = /** @type {any} */ (document.querySelector('#refreshQuotes'));
  button.click();
  let told = '';
  for (let i = 0; i < 1000 && (!told || button.isConnected || !document.querySelector('#refreshQuotes')); i++) {
    await new Promise(r => setTimeout(r, 10));
    const toast = /** @type {any} */ (document.querySelector('#toast-root .toast'));
    if (toast) { told += toast.textContent; toast.click(); }
  }
  return told;
}

test('投資組合頁：按「更新報價」，這一頁的持股寫回持股、願望清單寫回願望清單', async (t) => {
  const kept = { ...API };
  t.after(() => { for (const path of Object.keys(API)) delete API[path]; Object.assign(API, kept); });
  /** @type {any[]} */ const wrote = [];
  const take = async (/** @type {any} */ url, /** @type {any} */ init) => { wrote.push([init.method, url, JSON.parse(init.body)]); return new Response('{}', { status: 200 }); };
  await open({
    '/api/holdings': [{ ...etf('CSPX'), quoteSymbol: 'CSPX.L' }], '/api/watchlist': [{ id: 'w7', symbol: 'QQQM', quoteSymbol: 'QQQM' }],
    '/api/quotes': { 'CSPX.L': { price: 107, currency: 'USD' }, QQQM: { price: 277 } }, '/api/holdings/CSPX': take, '/api/watchlist/w7': take,
  });
  assert.equal(await refreshQuotes(), '已更新 1 檔報價，匯率沒有抓到');
  assert.deepEqual(wrote.map(([method, url, body]) => [method, url, body.price ?? body.lastPrice]), [['PUT', '/api/holdings/CSPX', 107], ['PUT', '/api/watchlist/w7', 277]]);
});

test('投資組合頁：持股與願望的名稱存成物件（不是文字）不擋整頁，畫面與列印報表跟名稱空著一樣；編輯窗打得開，改好的名稱存得進去', async (t) => {
  const kept = { ...API };
  t.after(() => { for (const path of Object.keys(API)) delete API[path]; Object.assign(API, kept); });
  /** @type {any[]} */ const wrote = [];
  const take = async (/** @type {any} */ url, /** @type {any} */ init) => { wrote.push([init.method, url, JSON.parse(init.body).name]); return new Response('{}', { status: 200 }); };
  const [first, second] = HOLDINGS(), view = () => String(document.querySelector('#view')?.innerHTML);
  /** 兩個名稱都放同一個值，回畫面與報表。 @param {any} text */
  const look = async text => {
    await open({
      '/api/holdings': [{ ...first, name: text }, { ...second, name: '別檔' }], '/api/holdings/CSPX': take,
      '/api/watchlist': [{ id: 'w7', symbol: 'QQQM', targetPrice: 200, name: text }], '/api/watchlist/w7': take,
    });
    const page = view();
    printed = '';
    /** @type {any} */ (document.querySelector('#printPortfolio'))?.click();
    await settle();
    return [page, printed];
  };
  const blank = await look('');
  for (const said of blank) assert.match(said, /別檔/, '前提：畫面與報表都真的畫出來了');
  assert.deepEqual(await look(JSON.parse('{"toString":null}')), blank);   // 用 JSON.parse 造：手改過或壞掉的備份檔就是這樣讀進來的
  for (const [button, name] of [['[data-edit-h="CSPX"]', '補上的持股'], ['[data-edit-w="w7"]', '補上的願望']]) {
    /** @type {any} */ (document.querySelector(button))?.click();
    await settle();
    const input = /** @type {any} */ (document.querySelector('#f_name'));
    assert.equal(input?.value, '', button);
    input.value = name;
    document.querySelector('#modalForm')?.dispatchEvent(new globalThis.Event('submit', { bubbles: true, cancelable: true }));
    await settle();
    /** @type {any} */ (document.querySelector('#toast-root .toast'))?.click();   // 提示自己會消失，但計時器會拖住整支考題
  }
  assert.deepEqual(wrote, [['PUT', '/api/holdings/CSPX', '補上的持股'], ['PUT', '/api/watchlist/w7', '補上的願望']]);
});

test('投資組合頁：開著的時候別處存了新匯率，按「更新報價」不會把它蓋回畫面上的舊值；沒抓到的、抓到無效數字的都不送', async (t) => {
  // 逐幣別合併是後端做的，假櫃檯照抄一份規則就守不到它，所以設定這一條走真的後端。
  const kept = { ...API };
  const server = (await import('../server.js')).app.listen(0, '127.0.0.1');
  // 起好就登記關閉：開頁面那一步就出錯時，沒關掉的伺服器會讓整支考題跑不完，也看不到錯在哪裡。
  t.after(() => { server.close(); for (const path of Object.keys(API)) delete API[path]; Object.assign(API, kept); });
  await once(server, 'listening');
  const url = `http://127.0.0.1:${/** @type {any} */ (server.address()).port}/api/settings`;
  const save = async (/** @type {any} */ body) => assert.equal((await realFetch(url, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })).status, 200);
  const stored = async () => { const { usdTwd, fxTwd } = await (await realFetch(url)).json(); return { usdTwd, ...fxTwd }; };
  const pounds = () => card('幣別曝險').GBP.tip.at(-1);
  /** @type {any[]} */ let sent = [];
  const settings = async (/** @type {any} */ _url, /** @type {any} */ init) => {
    if (init?.method === 'PUT') sent.push(JSON.parse(init.body));
    return realFetch(url, init);
  };
  for (const [quotes, body, ledger, said] of /** @type {[any, any[], any, string][]} */ ([
    [{ 'JPYTWD=X': { price: 0.2177, currency: 'TWD' } }, [{ fxTwd: { JPY: 0.2177 } }], { usdTwd: 32, GBP: 77, JPY: 0.2177, EUR: 35 }, '部分匯率沒有抓到（美元、英鎊）'],
    [{ 'TWD=X': { price: 27.7 }, 'JPYTWD=X': null }, [{ usdTwd: 27.7 }], { usdTwd: 27.7, GBP: 77, JPY: 0.2, EUR: 35 }, '部分匯率沒有抓到（英鎊、日圓）'],
    [{ 'TWD=X': { price: 0 }, 'GBPTWD=X': { price: -7 }, 'JPYTWD=X': { price: 1e-9 } }, [], { usdTwd: 32, GBP: 77, JPY: 0.2, EUR: 35 }, '匯率沒有抓到'],
  ])) {
    await save({ usdTwd: 32, fxTwd: { GBP: 37, JPY: 0.2, EUR: 35 } });
    await open({ '/api/settings': settings, '/api/quotes': quotes, '/api/accounts': [{ id: 'gbp', name: '合成英鎊戶', type: 'bank', class: '現金', currency: 'GBP', balance: 1000 }] });
    assert.equal(pounds(), '合成英鎊戶＝3.7 萬', '前提：畫面拿的是舊的英鎊');
    await save({ fxTwd: { GBP: 77 } });
    sent = [];
    assert.equal(await refreshQuotes(), `已更新 0 檔報價，${said}`);
    assert.deepEqual(sent, body, said);
    assert.deepEqual(await stored(), ledger, said);
    assert.equal(pounds(), '合成英鎊戶＝7.7 萬', '重讀之後畫面也是別處存的那個');
  }
});
