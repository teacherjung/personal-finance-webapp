// 直接持有的個股：國家、單一公司、還沒選國家。前後端都從正式入口驗（compOf／buildSummary／畫面 HTML）。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  COUNTRIES, ETF_COUNTRIES, MULTI_COUNTRY, UNLISTED_COUNTRY, isSingleCompany, knownCompanies, knownCompany, stockPageHash
} from '../public/modules/portfolio-companies.js';
import { COMPOSITION, companyExposure, compOf as feCompOf, unclassifiedRows } from '../public/modules/portfolio-exposure.js';
import { COMPOSITION as BE_COMPOSITION, buildSummary, compOf as beCompOf } from '../lib/derive.js';
import { companiesSection, disciplineSection } from '../public/modules/portfolio-visuals.js';
import { buildPortfolioModel } from '../public/modules/portfolio-model.js';
import { buildPortfolioReport } from '../public/modules/portfolio-report.js';
import { portfolioCaps, portfolioFreeze } from '../public/modules/portfolio-risk.js';
import { holdingFormModel, holdingSubmission } from '../public/modules/portfolio-forms.js';
import { buildStockResearchModel } from '../public/modules/stock-research-model.js';
import { LAYERS, LAYER_ORDER } from '../public/modules/portfolio-visuals.js';
import { stockCurrencyFromHash, stockQuoteFromHoldings } from '../public/modules/stock-research-page.js';
import { stockResearchViewHtml } from '../public/modules/stock-research-view.js';
import { holdingsTableHtml } from '../public/modules/portfolio-tables.js';
import { researchSectionHtml } from '../public/modules/portfolio-research.js';
import { pickWritable } from '../lib/schema.js';
import { DEFAULT_LAYER } from '../lib/services/ib-sync.js';

const formatters = {
  escapeHtml: value => String(value ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;'),
  formatMoney: value => `${Number(value).toFixed(0)} 元`,
  formatPercent: (value, digits = 1) => `${Number(value).toFixed(digits)}%`
};
const CAPS = portfolioCaps({});
/** 淨資產 100 萬：持股之外補現金。 @param {any[]} holdings @param {any} [settings] */
const dbWith = (holdings, settings = {}) => {
  const rows = holdings.map((h, i) => ({ id: `h${i}`, currency: 'USD', quantity: 1, layer: 'satellite', ...h }));
  const held = rows.reduce((sum, h) => sum + h.price, 0);
  return { settings: { usdTwd: 1, fxTwd: { USD: 1 }, equityCapPct: 100, ...settings }, transactions: [], subscriptions: [], holdings: rows,
    accounts: [{ id: 'cash', name: '現金', type: 'cash', class: '現金', currency: 'TWD', balance: 1_000_000 - held }] };
};
/** @param {any[]} holdings @param {any} [settings] */
const remindersOf = (holdings, settings) => buildSummary(/** @type {any} */ (dbWith(holdings, settings))).reminders;
/** @param {any[]} holdings @param {any} [settings] */
const keysOf = (holdings, settings) => remindersOf(holdings, settings).map(r => r.key).filter(k => /^(conc-|holding-no-country)/.test(k)).sort();

test('個股名單｜每一檔的國家都查得到、都在可選清單裡，而且不跟 ETF 成分表打架', () => {
  const list = knownCompanies();
  assert.ok(list.length >= 50, `名單只剩 ${list.length} 檔，下面的比對會變成空轉`);
  for (const { symbol, country, currency } of list) {
    assert.ok(COUNTRIES.includes(country) && country !== MULTI_COUNTRY && country !== UNLISTED_COUNTRY, `${symbol} 的國家 ${country} 不是一個真的國家選項`);
    const table = COMPOSITION[symbol];
    if (!table) { assert.notEqual(currency, 'ANY', `${symbol} 不在成分表裡，就要寫明在哪個幣別買賣`); continue; }
    assert.equal(currency, 'ANY', `${symbol} 成分表只看代號，名單若看幣別，兩邊會答不一樣`);
    assert.deepEqual(table, { type: 'equity', regions: { [country]: 1 } }, `${symbol} 的國家跟成分表不同`);
  }
});

test('個股名單｜每一國有哪些代號、對到哪家公司都釘死（誤標成美國＝那一國的上限靜靜失效，使用者又改不動）', () => {
  /** @type {Record<string, string[]>} */
  const byCountry = {};
  for (const { symbol, company, country } of knownCompanies()) (byCountry[country] ||= []).push(`${symbol} ${company}`);
  for (const list of Object.values(byCountry)) list.sort();
  assert.deepEqual(byCountry, {
    台灣: ['1303 南亞', '2303 聯電', '2308 台達電', '2317 鴻海', '2330 台積電', '2382 廣達', '2383 台光電', '2454 聯發科', '2881 富邦金', '2882 國泰金', '2891 中信金', '3711 日月光', 'ASX 日月光', 'TSM 台積電', 'UMC 聯電'],
    美國: ['AAPL 蘋果', 'AMAT 應用材料', 'AMD 超微', 'AMZN 亞馬遜', 'AVGO 博通', 'BRK A 波克夏', 'BRK B 波克夏', 'BRK-A 波克夏', 'BRK-B 波克夏', 'BRK.A 波克夏', 'BRK.B 波克夏', 'COST Costco', 'GOOG Alphabet', 'GOOGL Alphabet', 'INTC 英特爾', 'LLY 禮來', 'LRCX 科林研發', 'META Meta', 'MSFT 微軟', 'MU 美光', 'NFLX Netflix', 'NVDA 輝達', 'QCOM 高通', 'SPACEX SpaceX', 'SPCX SpaceX', 'TSLA 特斯拉', 'TXN 德儀'],
    韓國: ['KB KB金融', 'SHG 新韓金融', 'SMSN 三星電子'],
    荷蘭: ['ASML 艾司摩爾'],
    中國: ['BABA 阿里巴巴', 'BEKE 貝殼', 'BIDU 百度', 'BYDDY 比亞迪', 'JD 京東', 'MPNGY 美團', 'NTES 網易', 'PDD 拼多多', 'TCEHY 騰訊', 'TCOM 攜程', 'XIACY 小米'],
    日本: ['FRCOY 迅銷', 'HTHIY 日立', 'KYCCF Keyence', 'MFG 瑞穗金融', 'MUFG 三菱UFJ', 'NTDOY 任天堂', 'SFTBY 軟銀集團', 'SMFG 三井住友金融', 'SONY Sony', 'TELWY 東京威力科創', 'TM 豐田', 'TOELY 東京威力科創'],
    印度: ['HDB HDFC銀行', 'IBN ICICI銀行']
  });
});

test('國家清單｜成分表拆得出來的國家就是 ETF_COUNTRIES，且都能選', () => {
  const inTable = new Set(Object.values(COMPOSITION).flatMap(c => Object.keys(c.regions)).filter(r => r !== MULTI_COUNTRY));
  assert.deepEqual([...inTable].sort(), [...ETF_COUNTRIES].sort(), '成分表多了或少了國家，畫面「穿透／直接持有」的標示會說錯');
  assert.ok(ETF_COUNTRIES.every(c => COUNTRIES.includes(c)));
  assert.ok(COUNTRIES.includes('香港') && COUNTRIES.includes('中國'), '香港自成一國、不併入中國');
});

test('國家｜前後端對同一筆持股的答案一致：名單、幣別不符、使用者選的、沒選的', () => {
  /** @type {[any, any][]} */
  const cases = [
    [{ symbol: ' baba ', layer: 'satellite', currency: 'USD' }, { 中國: 1 }],
    [{ symbol: 'NVDA', layer: 'stock' }, { 美國: 1 }],
    [{ symbol: '2330', layer: 'stock', currency: 'TWD' }, { 台灣: 1 }],
    [{ symbol: '2330', layer: 'stock', currency: 'JPY' }, { 其他: 1 }],
    [{ symbol: 'COST', layer: 'stock', currency: 'GBP', country: '英國' }, { 英國: 1 }],
    [{ symbol: 'ZZZ', layer: 'stock', currency: 'USD', country: '丹麥' }, { 丹麥: 1 }],
    [{ symbol: 'ZZZ', layer: 'stock', currency: 'USD', country: UNLISTED_COUNTRY }, { [UNLISTED_COUNTRY]: 1 }],
    [{ symbol: 'ZZZ', layer: 'stock', currency: 'USD', country: '火星' }, { 其他: 1 }],
    [{ symbol: 'ZZZ', layer: 'stock', currency: 'USD', country: '' }, { 其他: 1 }],
    [{ symbol: 'BABA', layer: 'stock', currency: 'USD', country: '美國' }, { 中國: 1 }],   // 名單優先：使用者填的不能蓋過
    [{ symbol: 'EIMI', layer: 'satellite', currency: 'USD', country: '美國' }, COMPOSITION.EIMI.regions]
  ];
  for (const [h, regions] of cases) {
    assert.deepEqual(feCompOf(h), { type: 'equity', regions }, `前端：${JSON.stringify(h)}`);
    assert.deepEqual(beCompOf(h), feCompOf(h), `前後端不一致：${JSON.stringify(h)}`);
  }
  for (const layer of ['bond', 'gold']) {
    const h = { symbol: 'ZZZ', layer, currency: 'USD', country: '中國' };
    assert.equal(feCompOf(h).type, layer);
    assert.deepEqual(beCompOf(h), feCompOf(h));
  }
  for (const symbol of ['__proto__', 'constructor', 'toString', '']) {
    assert.equal(knownCompany({ symbol }), null);
    assert.deepEqual(feCompOf({ symbol, layer: 'core' }), { type: 'equity', regions: { 其他: 1 } });
  }
});

test('國家上限｜直接持有的中國公司跟 ETF 裡的中國加在一起算', () => {
  const held = [{ symbol: 'BABA', price: 80_000 }, { symbol: 'KWEB', price: 120_000 }];
  const hit = remindersOf(held).find(r => r.key === 'conc-country-中國');
  assert.match(hit?.title || '', /中國 20\.0%/);
  assert.match(hit?.detail || '', /穿透含 ETF 成分/);
  assert.ok(!keysOf([held[1]]).includes('conc-country-中國'), '對照：只有 ETF 的 12% 沒有超標');
});

/** 前端凍結名單：跟畫面同一條路（先建模型再算凍結）。 @param {any[]} holdings */
const freezeOf = (holdings) => {
  const model = buildPortfolioModel(dbWith(holdings).holdings, [], { fxTwd: { USD: 1, GBP: 1 }, usdTwd: 1 });
  return portfolioFreeze(model.rows, model.regionMap, 0, 1_000_000, CAPS);
};

test('國家上限｜使用者選的國家、清單外國家都受管；多國 ETF 不受管', () => {
  const pick = (country) => keysOf([{ symbol: 'ZZZ', layer: 'satellite', price: 200_000, country }]);
  assert.deepEqual(pick('丹麥'), ['conc-country-丹麥']);
  assert.deepEqual(pick(UNLISTED_COUNTRY), [`conc-country-${UNLISTED_COUNTRY}`]);
  assert.deepEqual(pick(MULTI_COUNTRY), []);
  for (const [country, regions] of /** @type {[string, string[]][]} */ ([['丹麥', ['丹麥']], [UNLISTED_COUNTRY, [UNLISTED_COUNTRY]], [MULTI_COUNTRY, []]])) {
    assert.deepEqual([...freezeOf([{ symbol: 'ZZZ', layer: 'satellite', price: 200_000, country }]).regions], regions, `前端：${country}`);
  }
  assert.match(remindersOf([{ symbol: 'ZZZ', price: 200_000, country: '丹麥' }]).find(r => r.key === 'conc-country-丹麥')?.detail || '', /只算直接持有的/);
});

test('還沒選國家｜整體只有一條提醒；合計大到可能超標時升成警告', () => {
  const small = remindersOf([{ symbol: 'ZZA', price: 30_000 }, { symbol: 'ZZB', price: 30_000 }]).filter(r => r.key === 'holding-no-country');
  assert.equal(small.length, 1);
  assert.equal(small[0].level, 'info');
  assert.match(small[0].title, /有 2 檔持股還沒選國家（佔淨資產 6\.0%）/);
  assert.match(small[0].detail, /ZZA、ZZB/);
  const level = (price, settings) => remindersOf([{ symbol: 'ZZA', price }], settings).find(r => r.key === 'holding-no-country')?.level;
  assert.equal(level(150_000), 'info', '剛好等於上限不算超過');
  assert.equal(level(160_000), 'warn');
  assert.equal(level(60_000, { chinaCapPct: 5 }), 'warn', '跟中國上限取小的那個比');
  assert.equal(level(60_000, { countryCapPct: 5, chinaCapPct: 15 }), 'warn', '跟單一國家上限取小的那個比');
  for (const h of [{ symbol: 'BABA' }, { symbol: 'KWEB' }, { symbol: 'ZZA', layer: 'bond' }, { symbol: 'ZZA', layer: 'gold' }, { symbol: 'ZZA', country: '丹麥' }, { symbol: 'ZZA', country: MULTI_COUNTRY }]) {
    assert.ok(!keysOf([{ ...h, price: 30_000 }]).includes('holding-no-country'), `不該點名：${JSON.stringify(h)}`);
  }
  const withZero = (price) => keysOf([{ symbol: 'ZZA', price }, { symbol: 'CSPX', price: 30_000 }]).includes('holding-no-country');
  assert.deepEqual([withZero(10_000), withZero(0)], [true, false], '零市值不點名');
  const split = remindersOf([{ symbol: 'ZZA', price: 10_000 }, { symbol: ' zza ', price: 10_000 }]).find(r => r.key === 'holding-no-country');
  assert.match(split?.title || '', /有 1 檔持股/, '同一檔拆兩筆只算一檔');
});

test('個股上限｜登記過的公司放衛星或核心照樣算，ETF 放衛星不算；前端凍結名單一致', () => {
  /** @type {[any, string[]][]} */
  const cases = [
    [{ symbol: 'NVDA', layer: 'satellite' }, ['NVDA']],
    [{ symbol: 'NVDA', layer: 'core' }, ['NVDA']],
    [{ symbol: 'ZZZ', layer: 'stock', country: '美國' }, ['ZZZ']],
    [{ symbol: 'CSPX', layer: 'satellite' }, []],
    [{ symbol: 'COST', layer: 'satellite', currency: 'GBP' }, []],
    [{ symbol: 'ZZZ', layer: 'satellite', country: '美國' }, []]
  ];
  for (const [h, expected] of cases) {
    const holdings = [{ ...h, price: 60_000 }];
    assert.deepEqual(keysOf(holdings).filter(k => k.startsWith('conc-stock-')), expected.map(s => `conc-stock-${s}`), JSON.stringify(h));
    assert.deepEqual([...freezeOf(holdings).symbols], expected, `前端：${JSON.stringify(h)}`);
  }
  assert.ok(keysOf([{ symbol: 'COST', layer: 'satellite', currency: 'GBP', price: 60_000 }]).includes('holding-no-country'), '幣別不符＝認不得，要點名');
  const twoLayers = [{ symbol: 'NVDA', layer: 'stock', price: 30_000 }, { symbol: 'NVDA', layer: 'core', price: 30_000 }];
  assert.ok(keysOf(twoLayers).includes('conc-stock-NVDA'), '同一家公司分放兩層要加總');
  assert.equal(isSingleCompany({ symbol: 'COST', layer: 'core', currency: 'GBP' }), false, '幣別不符＝不是名單上那一家');
});

test('研究頁｜登記過的公司放在衛星，部位與占比講同一件事', () => {
  const model = buildStockResearchModel({ symbol: 'NVDA', netWorth: 1000, settings: {},
    rows: [{ symbol: 'NVDA', layer: 'satellite', currency: 'USD', quantity: 3, valueTwd: 300 }], research: [] });
  assert.equal(model.position.held, true);
  assert.deepEqual([model.position.valueTwd, model.allocation.valueTwd, model.allocation.frozen], [300, 300, true]);
  const other = buildStockResearchModel({ symbol: 'COST', netWorth: 1000, settings: {},
    rows: [{ symbol: 'COST', layer: 'satellite', currency: 'GBP', quantity: 3, valueTwd: 300 }], research: [] });
  assert.deepEqual([other.position.held, other.allocation.valueTwd], [false, 0], '占比也要看幣別');
});

test('同代號的兩家公司｜上限、點名、Top 20、研究頁、現價都各算各的；同一家分批仍合併', () => {
  const us = { id: 'us', symbol: 'COST', name: 'Costco', layer: 'core', currency: 'USD', quantity: 40, price: 40_000, valueTwd: 40_000 };
  const uk = { id: 'uk', symbol: 'COST', name: 'Costain', layer: 'stock', currency: 'GBP', country: '英國', quantity: 400, price: 30_000, valueTwd: 30_000 };
  for (const rows of [[us, uk], [uk, us]]) {
    const page = (currency) => buildStockResearchModel({ symbol: 'COST', currency, rows, netWorth: 1_000_000, settings: {}, research: [] });
    for (const [currency, own] of /** @type {[string, any][]} */ ([['GBP', uk], ['', us]])) {
      const { position, allocation } = page(currency);
      assert.deepEqual([position.name, position.currency, position.positionCount, position.quantity, position.valueTwd, allocation.valueTwd, allocation.frozen],
        [own.name, own.currency, 1, own.quantity, own.valueTwd, own.valueTwd, false]);
      const quote = stockQuoteFromHoldings('COST', rows, {}, currency);
      assert.deepEqual([quote.price, quote.currency], [own.price, own.currency]);
    }
    assert.deepEqual(companyExposure(rows).top.map(([name, item]) => [name, item.v]), [['Costco', 40_000], ['COST（GBP）', 30_000]]);
  }
  const held = (usd, gbp) => [{ ...us, quantity: 1, price: usd }, { ...uk, quantity: 1, price: gbp }];
  assert.deepEqual(keysOf(held(30_000, 30_000), { fxTwd: { USD: 1, GBP: 1 } }), [], '兩家各 3%，不可加成 6%');
  assert.deepEqual(keysOf(held(30_000, 60_000), { fxTwd: { USD: 1, GBP: 1 } }), ['conc-stock-COST（GBP）']);
  const { symbols } = freezeOf(held(30_000, 60_000));
  assert.deepEqual([...symbols], ['COST（GBP）']);
  const add = (currency) => holdingSubmission(null, { symbol: 'COST', layer: 'stock', currency, quantity: 1 }, { symbols, regions: new Set(), equity: false }).freezeReasons;
  const toGbp = holdingSubmission({ id: 'x', symbol: 'COST', layer: 'stock', currency: 'USD', quantity: 1 },
    { symbol: 'COST', layer: 'stock', currency: 'GBP', country: '美國', quantity: 1 }, { symbols, regions: new Set(), equity: false }).freezeReasons;
  assert.deepEqual(toGbp, ['單一個股上限'], '股數沒變、只把幣別改成撞名的那一家，也是換了資產');
  assert.deepEqual([add('GBP'), add('USD')], [['單一個股上限'], []], '只凍結超標的那一家');
  assert.deepEqual(keysOf([{ ...uk, quantity: 1, price: 30_000 }, { ...uk, quantity: 1, price: 30_000 }], { fxTwd: { GBP: 1 } }), ['conc-stock-COST（GBP）'], '同一家分兩批要加總');
  // 入口：撞名的那一家帶幣別，其他照舊只有代號；沒帶幣別的舊書籤，手上只有撞名那一家時仍看得到
  assert.equal(stockPageHash(uk), '#stock?symbol=COST&currency=GBP');
  assert.equal(stockPageHash(us), '#stock?symbol=COST');
  assert.equal(stockPageHash({ symbol: 'zzz', currency: 'GBP' }), '#stock?symbol=ZZZ');
  assert.equal(buildStockResearchModel({ symbol: 'COST', rows: [uk], netWorth: 1_000_000 }).position.name, 'Costain');
  assert.equal(buildStockResearchModel({ symbol: 'COST', currency: 'GBP', rows: [us], netWorth: 1_000_000 }).position.held, false, '指名那一家卻沒有：不拿另一家頂替');
  const table = holdingsTableHtml(/** @type {any} */ ([uk].map(r => ({ ...r, costTwd: 1, pnlTwd: 0 }))), 30_000, /** @type {any} */ ({ sortKey: 'value', sortDir: 'desc', formatters }));
  assert.match(table, /#stock\?symbol=COST&amp;currency=GBP"/);
  assert.match(researchSectionHtml([uk], [], formatters), /#stock\?symbol=COST&amp;currency=GBP"/);
});

test('同一家公司的兩個代號｜提醒、凍結名單、研究頁都合起來算：各 4% 就超過 5%；還沒買的那個代號也要問；撞名的不算同一家', () => {
  const stocks = (/** @type {any[]} */ holdings, /** @type {any} */ settings = {}) => remindersOf(holdings, settings).filter(r => r.key.startsWith('conc-stock-'));
  const buys = (/** @type {any[]} */ held, /** @type {any} */ more) => holdingSubmission(null, { layer: 'stock', quantity: 1, ...more }, { ...freezeOf(held), regions: new Set(), equity: false }).freezeReasons;
  for (const [first, currency, second] of [['GOOGL', 'USD', 'GOOG'], ['2330', 'TWD', 'TSM']]) {
    const held = (/** @type {number} */ price) => [{ symbol: second, layer: 'stock', price }, { symbol: first, currency, layer: 'core', price }];
    assert.deepEqual([stocks(held(25_000)), [...freezeOf(held(25_000)).symbols]], [[], []], '各 2.5%：剛好等於上限，不算超過');
    assert.deepEqual(stocks(held(40_000)).map(r => [r.key, r.title, r.limit.name]), [[`conc-stock-${first}`, `${first}＋${second} 8.0%（超過個股上限 5%，凍結加碼）`, `${first}＋${second}`]], '各 4%：只出一則');
    assert.equal(stocks(held(100), { ibConcentrationPct: 0 }).length, 1, '上限 0：有一點點就算');

    const only = [{ symbol: second, layer: 'stock', price: 60_000 }];
    assert.deepEqual(stocks(only).map(r => [r.key, r.limit.name]), [[`conc-stock-${first}`, second]], '只持有一個代號：稱呼照舊；key 跟兩個都有的時候一樣，多買一個不會變成「已解除」');
    assert.deepEqual(buys(only, { symbol: first, currency }), ['單一個股上限'], '換個代號買同一家');
    assert.deepEqual(buys(only, { symbol: 'COST', currency: 'USD' }), [], '對照：別家不受影響');

    const page = (/** @type {string} */ symbol, /** @type {any[]} */ holdings) => buildStockResearchModel({ symbol, netWorth: 1_000_000, settings: {}, research: [], rows: holdings.map(h => ({ ...h, quantity: 1, valueTwd: h.price })) });
    const { position, allocation } = page(second, held(40_000));
    assert.deepEqual([position.valueTwd, allocation.valueTwd, allocation.pct, allocation.frozen, allocation.others], [40_000, 80_000, 8, true, [first]], '市值是這個代號的，占比是整家公司的');
    assert.deepEqual(page(second, only).allocation.others, [], '手上只有自己這個代號：不可以寫成含了另一個');
    const sold = [...only, { symbol: first, currency, layer: 'stock', price: 0 }];   // 賣光、還留著那一列（股數 0）
    assert.deepEqual([stocks(sold).map(r => r.limit.name), page(second, sold).allocation.others], [[second], []], '賣光的那個代號不算在手上');
    assert.deepEqual(stocks([sold[1]], { ibConcentrationPct: 0 }), [], '整家都賣光：沒有東西可以提醒');
    const none = [{ symbol: second, layer: 'stock', price: 0 }, sold[1]];
    assert.deepEqual([page(first, none), page(second, none), page(second, [sold[1]])].map(each => each.allocation.others), [[], [], []], '每一個代號都賣光、或只剩賣光的另一個：沒有東西算在一起，不可以寫「含」');
    const notHeld = page(first, only);
    assert.deepEqual([notHeld.position.held, notHeld.allocation.valueTwd, notHeld.allocation.frozen, notHeld.allocation.others], [false, 60_000, true, [second]], '沒持有的那個代號，占比講的也是整家公司');
  }
  const twins = [{ symbol: 'TSM', currency: 'GBP', layer: 'stock', price: 40_000 }, { symbol: '2330', currency: 'TWD', layer: 'stock', price: 40_000 }];
  assert.deepEqual(stocks(twins, { fxTwd: { USD: 1, GBP: 1 } }), [], '英鎊買賣的 TSM 不是台積電：各 4%，不可加成 8%');
  assert.deepEqual(buys([{ symbol: '2330', currency: 'TWD', layer: 'stock', price: 60_000 }], { symbol: 'TSM', currency: 'GBP' }), []);
});

test('同一家公司的兩個代號｜代號打得跟稱呼一模一樣的是另一家，不可以蓋掉真的合計', () => {
  const real = [{ symbol: 'GOOGL', layer: 'stock', price: 40_000 }, { symbol: 'GOOG', layer: 'stock', price: 40_000 }], typed = { symbol: 'GOOGL＋GOOG', layer: 'stock', price: 1_000, country: '美國' };
  for (const holdings of [[...real, typed], [typed, ...real]]) {
    assert.deepEqual(remindersOf(holdings).filter(r => r.key.startsWith('conc-stock-')).map(r => [r.key, r.limit.pct]), [['conc-stock-GOOGL', 8]]);
    assert.deepEqual([...freezeOf(holdings).symbols].sort(), ['GOOG', 'GOOGL']);
    const share = (/** @type {string} */ symbol) => buildStockResearchModel({ symbol, netWorth: 1_000_000, settings: {}, research: [], rows: holdings.map(h => ({ ...h, quantity: 1, valueTwd: h.price })) }).allocation.valueTwd;
    assert.deepEqual([share('GOOGL'), share('GOOG'), share('GOOGL＋GOOG')], [80_000, 80_000, 1_000]);
  }
});

test('還沒選國家｜撞名的那一家點名時帶幣別，看得出是哪一家', () => {
  const uk = { id: 'uk', symbol: 'COST', layer: 'stock', currency: 'GBP', price: 30_000, valueTwd: 30_000 };
  const hit = remindersOf([uk], { fxTwd: { USD: 1, GBP: 1 } }).find(r => r.key === 'holding-no-country');
  assert.match(String(hit?.detail), /：COST（GBP）。$/);
  const html = disciplineSection([uk], {}, 30_000, 1_000_000, 1, CAPS, 0, 0, formatters);
  assert.match(html, /data-edit-h="uk">COST（GBP）<\/button>/);
});

test('研究頁網址｜幣別照網址讀；分頁連結把幣別帶著走', () => {
  assert.equal(stockCurrencyFromHash('#stock?symbol=COST&currency=gbp&tab=trades'), 'GBP');
  assert.equal(stockCurrencyFromHash('#stock?symbol=COST'), '');
  assert.equal(stockCurrencyFromHash('#stock'), '');
  const view = (currency) => stockResearchViewHtml({ activeTab: 'overview', model: buildStockResearchModel({ symbol: 'COST', currency,
    rows: [{ symbol: 'COST', layer: 'stock', currency: currency || 'USD', quantity: 1, valueTwd: 1 }], netWorth: 10 }) }, { esc: formatters.escapeHtml });
  assert.match(view('GBP'), /#stock\?symbol=COST&amp;currency=GBP&amp;tab=trades/);
  assert.match(view(''), /#stock\?symbol=COST&amp;tab=trades/);
});

test('前 20 大｜兩種股別合併；名單外的個股用代號全額列入；多國 ETF、衛星層的未知代號不列', () => {
  const row = (symbol, over = {}) => ({ symbol, layer: 'stock', currency: 'USD', valueTwd: 100, ...over });
  const { top, countries } = companyExposure([
    row('GOOG'), row('GOOGL'), row('SPACEX', { valueTwd: 90 }), row('BABA', { valueTwd: 80, layer: 'satellite' }),
    row('zzz', { valueTwd: 70, country: '丹麥' }), row('YYY', { valueTwd: 60 }), row('COST', { valueTwd: 50, currency: 'GBP' }),
    row('MULTI', { country: MULTI_COUNTRY }), row('SATX', { layer: 'satellite' })
  ]);
  assert.deepEqual(top.map(([name, item]) => [name, item.v]), [['Alphabet', 200], ['SpaceX', 90], ['阿里巴巴', 80], ['ZZZ', 70], ['YYY', 60], ['COST（GBP）', 50]]);
  assert.deepEqual({ ...countries }, { ZZZ: '丹麥' });
  const colors = [...companiesSection([row('ZZZ', { country: '中國' }), row('BABA')], 200, formatters).matchAll(/cat-dot" style="background:([^"]+)"/g)].map(m => m[1]);
  assert.equal(colors.length, 2);
  assert.equal(colors[0], colors[1], '使用者選的國家也要有國家顏色');
  assert.doesNotMatch(companiesSection([row('ZZZ', { country: 'toString' })], 100, formatters), /function|native code/, '國家是使用者文字，不可查到物件自帶的名字');
});

// 只驗印出來的按鈕與它指到哪一筆；按下去有沒有真的開窗（portfolio.js 的事件接線）本題不守。
test('紀律檢查｜還沒選國家的逐筆印出按鈕、各自指到那一筆；都選好就不出現', () => {
  const rows = [{ id: 'a1', symbol: '<ZZ>', layer: 'satellite', valueTwd: 30 }, { id: 'a2', symbol: 'YY', layer: 'stock', valueTwd: 30 }, { id: 'a3', symbol: 'CSPX', layer: 'core', valueTwd: 40 },
    { id: 'a4', symbol: 'ZERO', layer: 'stock', valueTwd: 0 }];
  assert.deepEqual(unclassifiedRows(rows).map(r => r.id), ['a1', 'a2'], '有市值的才點名');
  const html = disciplineSection(rows, Object.fromEntries(Object.entries({ 美國: 40, 丹麥: 5, 中國: 5 }).map(([region, v]) => [region, { v, src: { CSPX: v } }])), 100, 1000, 1, CAPS, 0, 0, formatters);
  assert.match(html, />2 檔還沒選國家<[\s\S]*6\.0%[\s\S]*data-edit-h="a1">&lt;ZZ&gt;<[\s\S]*data-edit-h="a2">YY</);
  assert.match(disciplineSection([rows[1], { ...rows[1], id: 'a5' }], {}, 60, 1000, 1, CAPS, 0, 0, formatters), />1 檔還沒選國家</, '同一檔拆兩筆只算一檔');
  assert.match(html, /丹麥（直接持有）/);
  assert.match(html, /中國（穿透）/);
  assert.doesNotMatch(disciplineSection([rows[2]], {}, 40, 1000, 1, CAPS, 0, 0, formatters), /還沒選國家/);
});

test('列印報表｜還沒選國家的註明先放在「其他」', () => {
  const build = (symbol) => {
    const model = buildPortfolioModel([{ symbol, layer: 'satellite', currency: 'USD', price: 1, quantity: 1 }], [], { fxTwd: { USD: 1 }, usdTwd: 1 });
    return buildPortfolioReport(/** @type {any} */ ({ ...model, accounts: [], settings: {}, ibTrades: [], layerV: {} }), /** @type {any} */ ({
      viewCurrency: 'TWD', generated: '2026-12-17', sortKey: 'value', sortDir: 'desc', layers: LAYERS, layerOrder: LAYER_ORDER, escapeHtml: formatters.escapeHtml })).html;
  };
  assert.match(build('Z<Z'), /Z&lt;Z 還沒選國家，先放在「其他」/);
  assert.doesNotMatch(build('BABA'), /還沒選國家/);
  const uk = { symbol: 'COST', layer: 'stock', currency: 'GBP', quantity: 1, price: 100 };
  const model = buildPortfolioModel([{ ...uk, id: 'a' }, { ...uk, id: 'b' }, { ...uk, id: 'c', currency: 'USD' }], [], { fxTwd: { USD: 1, GBP: 1 } });
  const html = buildPortfolioReport(/** @type {any} */ ({ ...model, accounts: [], settings: {}, ibTrades: [], layerV: {} }), /** @type {any} */ ({
    viewCurrency: 'TWD', generated: '2026-12-17', sortKey: 'value', sortDir: 'desc', layers: LAYERS, layerOrder: LAYER_ORDER, escapeHtml: formatters.escapeHtml })).html;
  assert.match(html, /註：COST（GBP） 還沒選國家/, '兩批只寫一次，並看得出是哪一家');
});

const field = (form, key) => form.fields.find(f => f.key === key);
test('持股表單｜認不得的才問國家；系統認得的只顯示答案', () => {
  const form = (h) => holdingFormModel(h, LAYERS, LAYER_ORDER);
  const ask = form({ symbol: 'ZZZ', layer: 'stock', currency: 'USD', quantity: 1 });
  assert.deepEqual(field(ask, 'country').options.map(o => o.value), ['', ...COUNTRIES]);
  const label = (value) => field(ask, 'country').options.find(o => o.value === value).label;
  assert.match(label(MULTI_COUNTRY), /多國 ETF/, '選它＝不設國家上限，標籤不可跟下一個對調');
  assert.match(label(UNLISTED_COUNTRY), /名單外國家/);
  assert.match(field(ask, 'country').note, /主要做生意的國家/);
  assert.match(field(ask, 'layer').note, /一家公司選個股/);
  assert.equal(field(form(null), 'country').options[0].label, '自動（認不得再選）');
  for (const h of [{ symbol: 'KWEB', layer: 'satellite' }, { symbol: 'BABA', layer: 'stock', currency: 'USD' }, { symbol: 'ZZZ', layer: 'bond' }, { symbol: 'ZZZ', layer: 'gold' }]) {
    assert.equal(field(form({ quantity: 1, ...h }), 'country'), undefined, JSON.stringify(h));
  }
  assert.equal(field(form({ symbol: 'BABA', currency: 'USD', layer: 'stock', quantity: 1 }), 'symbol').note, '國家：中國（系統認得：阿里巴巴）');
  assert.equal(field(form({ symbol: 'kweb', currency: 'USD', layer: 'satellite', quantity: 1 }), 'symbol').note, '國家：中國（系統認得）');
  assert.match(field(form({ symbol: 'SMH', currency: 'USD', layer: 'satellite', quantity: 1 }), 'symbol').note, /^國家：美國 71\.1%、台灣 10\.6%、.*（系統認得：倫敦掛牌那檔）$/);
  for (const h of [{ symbol: 'IAU', layer: 'gold' }, { symbol: '00719B', layer: 'bond' }, { symbol: 'ZZZ', layer: 'stock' }]) {
    assert.equal(field(form({ quantity: 1, ...h }), 'symbol').note, '', `${h.symbol}：不看國家或還沒選的，不可以說系統認得`);
  }
  assert.ok(field(form({ symbol: 'COST', currency: 'GBP', layer: 'stock', quantity: 1 }), 'country'), '幣別不符＝認不得，要問');
});

test('持股表單｜第一次補國家不跳凍結；加碼、改國家、改成認得的代號照規矩', () => {
  const freeze = { symbols: new Set(), regions: new Set(['中國', '英國']), equity: false };
  const holding = { symbol: 'ZZZ', layer: 'stock', currency: 'USD', quantity: 2, country: '' };
  const submit = (data, from = holding) => holdingSubmission(from, { ...from, ...data }, freeze);
  assert.deepEqual(submit({ country: '中國' }).freezeReasons, [], '只是補分類，不是加碼');
  assert.equal(submit({ country: '中國' }).body.country, '中國');
  assert.deepEqual(submit({ country: '中國', quantity: 3 }).freezeReasons, ['中國上限']);
  assert.deepEqual(submit({ country: '中國' }, { ...holding, country: '美國' }).freezeReasons, ['中國上限'], '已有答案再改成凍結的國家要警告');
  assert.deepEqual(holdingSubmission(null, { symbol: 'baba', layer: 'stock', currency: 'USD', quantity: 1, country: '' }, freeze).freezeReasons, ['中國上限']);
  assert.deepEqual(holdingSubmission(null, { symbol: 'BABA', layer: 'stock', currency: 'GBP', quantity: 1, country: '' }, freeze).freezeReasons, [], '別的交易所的同代號不當成同一家');
  const old = { ...holding, country: '英國' };
  assert.equal(submit({ symbol: 'NVDA' }, old).body.country, '', '換成認得的代號要清掉舊答案');
  assert.equal(submit({ symbol: 'NVDA', country: undefined }, old).body.country, '');
  // 幣別：同代號在別的幣別是另一家，答案要留、換幣別算換資產
  const gbp = { symbol: 'COST', layer: 'stock', currency: 'GBP', quantity: 2, country: '法國' };
  assert.equal(submit({}, gbp).body.country, '法國', '原封不動再存一次，答案還在');
  const babaGbp = { symbol: 'BABA', layer: 'stock', currency: 'GBP', quantity: 2, country: '英國' };
  assert.deepEqual(submit({}, babaGbp).freezeReasons, [], '什麼都沒改不警告');
  assert.deepEqual(submit({ currency: 'USD' }, babaGbp).freezeReasons, ['中國上限'], '改幣別就變成那家中國公司');
  // 債券與黃金不看國家：不留答案，也不因為舊答案跳那一國的凍結
  for (const layer of ['bond', 'gold']) {
    const saved = submit({ layer, quantity: 3 }, { ...holding, country: '中國' });
    assert.deepEqual([saved.body.country, saved.freezeReasons], ['', []], layer);
  }
  const hidden = { symbol: 'ZZB', layer: 'bond', currency: 'USD', quantity: 2, country: '日本' };
  assert.equal(submit({ symbol: 'YYY', layer: 'stock', country: undefined }, hidden).body.country, '', '表單沒問國家時換代號，不可沿用舊答案');
  assert.equal('country' in holdingSubmission(null, { symbol: 'CSPX', layer: 'core', quantity: 1 }, freeze).body, false);
});

test('持股表單｜分批新增同一檔：國家留空就沿用已選過的，凍結照樣警告', () => {
  const freeze = { symbols: new Set(), regions: new Set(['中國']), equity: false };
  const held = [{ id: 'h1', symbol: 'ZZZ', layer: 'satellite', currency: 'USD', quantity: 1, country: '中國' }];
  const add = (data) => holdingSubmission(null, { symbol: 'zzz', layer: 'satellite', currency: 'USD', quantity: 1, country: '', ...data }, freeze, held);
  assert.deepEqual([add({}).body.country, add({}).freezeReasons], ['中國', ['中國上限']]);
  assert.equal(add({ currency: 'GBP' }).body.country ?? '', '', '別的幣別可能是另一家，不沿用');
  assert.equal(add({ country: '丹麥' }).body.country, '丹麥', '自己選的優先');
  const clear = holdingSubmission(held[0], { ...held[0], country: '' }, freeze, [...held, { ...held[0], id: 'h2' }]);
  assert.equal(clear.body.country, '', '編輯時退回「還沒選」要退得回去');
  // 編輯窗沒問國家（名單認得、或債券），只改幣別或層之後變成要選國家的：也沿用另一筆選過的
  const british = { symbols: new Set(), regions: new Set(['英國']), equity: false };
  // （庫裡留著畫面看不到的舊國家時，不可靜靜拿來用；有問國家、只是留空又改了幣別的，也一樣往下找）
  for (const [before, after] of /** @type {[any, any][]} */ ([[{ symbol: 'COST', currency: 'USD', layer: 'stock' }, { currency: 'GBP' }], [{ symbol: 'XYZ', currency: 'USD', layer: 'bond' }, { layer: 'stock' }],
    [{ symbol: 'COST', currency: 'USD', layer: 'stock', country: '美國' }, { currency: 'GBP' }], [{ symbol: 'XYZ', currency: 'USD', layer: 'bond', country: '日本' }, { layer: 'stock' }],
    [{ symbol: 'XYZ', currency: 'GBP', layer: 'stock', country: '' }, { currency: 'USD', country: '' }]])) {
    const mine = { id: 'mine', quantity: 5, ...before };
    const changed = { symbol: mine.symbol, currency: mine.currency, layer: mine.layer, quantity: 5, ...after };
    const result = holdingSubmission(mine, changed, british, [mine, { ...changed, id: 'other', country: '英國' }]);
    const firstFill = before.country === '';   // 第一次補上國家是分類、不是加碼，不跳
    assert.deepEqual([result.body.country, result.freezeReasons], ['英國', firstFill ? [] : ['英國上限']]);
  }
  const inherits = (other, currency = 'TWD') => holdingSubmission(null, { symbol: 'XYZ', layer: 'stock', currency, country: '', quantity: 1 }, british, [{ id: 'o', symbol: 'XYZ', layer: 'stock', country: '英國', ...other }]).body.country || '';
  assert.deepEqual([inherits({}), inherits({}, 'USD'), inherits({ layer: 'bond' }), inherits({ layer: 'gold' }), inherits({ country: '火星' })], ['英國', '', '', '', ''],
    '沒記幣別的舊持股當台幣；別的幣別、債券與黃金層、清單外的舊值都不沿用');
});

test('持股表單｜個股凍結只管存檔後仍算個股的那一筆', () => {
  const freeze = { symbols: new Set(['VWRA', 'COST']), regions: new Set(), equity: false };
  const etf = { symbol: 'VWRA', layer: 'stock', currency: 'USD', quantity: 5, country: '' };
  assert.deepEqual(holdingSubmission(etf, { ...etf, layer: 'core' }, freeze).freezeReasons, [], '把 ETF 改回正確的層不該被攔');
  assert.deepEqual(holdingSubmission(etf, { ...etf, quantity: 6 }, freeze).freezeReasons, ['單一個股上限'], '對照：層沒改又加碼要警告');
  const add = (currency) => holdingSubmission(null, { symbol: 'COST', layer: 'satellite', currency, quantity: 1 }, freeze).freezeReasons;
  assert.deepEqual([add('USD'), add('GBP')], [['單一個股上限'], []], '別的交易所的同代號公司不受這一家的凍結影響');
});

test('存檔｜國家只收清單上的值，也收得回空白', () => {
  const put = (country) => pickWritable('holdings', { country });
  for (const country of ['', ...COUNTRIES]) assert.deepEqual(put(country), { value: { country }, errors: [] });
  for (const bad of ['火星', 'constructor', 1, null]) assert.deepEqual(put(bad), { value: {}, errors: ['country'] });
});

test('同步預設分層｜成分表認得的 ETF 都有預設層，不會先被當成個股', () => {
  const etfs = Object.keys(COMPOSITION).filter(symbol => !knownCompany({ symbol }));
  assert.ok(etfs.length >= 10);
  for (const symbol of etfs) {
    const layer = /** @type {Record<string, string>} */ (DEFAULT_LAYER)[symbol];
    const { type } = COMPOSITION[symbol];
    assert.ok(type === 'equity' ? ['core', 'satellite'].includes(layer) : layer === type, `${symbol} 的預設層是 ${layer}，成分表寫 ${type}`);
  }
});

test('兩份成分表｜沒有一檔會被當成「還沒選國家」', () => {
  for (const table of [COMPOSITION, BE_COMPOSITION]) {
    assert.deepEqual(unclassifiedRows(Object.keys(table).map(symbol => ({ symbol, layer: 'core', valueTwd: 1 }))), []);
  }
});
