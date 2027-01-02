import { test } from 'node:test';
import assert from 'node:assert/strict';
import { COMPOSITION, COMPOSITION_AS_OF, compOf, equitySources, heldEtfSplits, regionDisplayRows, regionExposure, regionSources, companyExposure, companyRegionOf, fxExposure } from '../public/modules/portfolio-exposure.js';
import { knownCompany } from '../public/modules/portfolio-companies.js';
import { buildPortfolioModel } from '../public/modules/portfolio-model.js';
import { addUp } from '../public/modules/money-math.js';

test('幣別曝險｜原型名稱聚合保留金額且不改共用原型或輸入', () => {
  const currencies = ['__proto__', 'constructor', 'toString'];
  const rows = currencies.flatMap(currency => [
    { symbol: 'SYNTH', currency, valueTwd: 7 },
    { symbol: 'SYNTH', currency, valueTwd: 11 }
  ]);
  const original = structuredClone(rows);
  const targets = [Object.prototype, Object, Object.prototype.toString];
  const before = targets.map(target => Object.getOwnPropertyDescriptors(target));
  try {
    const result = fxExposure(rows, [], {});
    assert.equal(Object.getPrototypeOf(result), null);
    for (const currency of currencies) {
      assert.equal(Object.hasOwn(result, currency), true);
      assert.deepEqual(result[currency], { stockTwd: 18, bondTwd: 0, goldTwd: 0, cashTwd: 0, netTwd: 18, holdings: Object.assign(Object.create(null), { SYNTH: 18 }), accounts: [] });
    }
    targets.forEach((target, i) => assert.deepEqual(Object.getOwnPropertyDescriptors(target), before[i]));
    assert.deepEqual(rows, original);
  } finally {
    // 拿掉防護的突變也不能把污染帶進後續考題。
    targets.forEach((target, i) => {
      for (const key of Reflect.ownKeys(target)) if (!Object.hasOwn(before[i], key)) delete target[key];
      Object.defineProperties(target, before[i]);
    });
  }
});

test('投資曝險｜已知代號走成分表，未知代號依 layer 退回', () => {
  assert.deepEqual(compOf({ symbol: ' eimi ', layer: 'core' }), {
    type: 'equity',
    regions: { 台灣: 0.267, 中國: 0.189, 韓國: 0.177, 印度: 0.151, 其他: 0.216 }
  });
  assert.deepEqual(compOf({ symbol: 'UNKNOWN', layer: 'bond' }), { type: 'bond', regions: { 其他: 1 } });
  assert.deepEqual(compOf({ symbol: 'UNKNOWN', layer: 'gold' }), { type: 'gold', regions: { 其他: 1 } });
  assert.deepEqual(compOf({ symbol: 'UNKNOWN', layer: 'satellite' }), { type: 'equity', regions: { 其他: 1 } });
});

test('投資曝險｜區域穿透依 ETF 權重加總並排除債券與黃金', () => {
  assert.deepEqual(regionExposure([
    { symbol: 'CSPX', layer: 'core', valueTwd: 1_000 },
    { symbol: 'EIMI', layer: 'satellite', valueTwd: 1_000 },
    { symbol: '00719B', layer: 'bond', valueTwd: 5_000 },
    { symbol: 'IAU', layer: 'gold', valueTwd: 5_000 }
  ]), {
    美國: 1_000,
    中國: 189,
    印度: 151,
    台灣: 267,
    韓國: 177,
    其他: 216
  });
});

test('ETF 成分表｜每一檔的國家比重加起來是 100%、有資料日期；前十大公司的國家不跟那一檔打架', () => {
  const etfs = Object.entries(COMPOSITION).filter(([symbol, c]) => c.type === 'equity' && !knownCompany({ symbol }));
  assert.ok(etfs.length >= 30, `只剩 ${etfs.length} 檔，下面的比對會變成空轉`);
  assert.deepEqual(Object.keys(COMPOSITION_AS_OF).sort(), etfs.map(([symbol]) => symbol).sort(), '說明視窗要講得出每一檔是哪一天的資料');
  let companies = 0;
  for (const [symbol, { regions }] of etfs) {
    const sum = Object.values(regions).reduce((total, weight) => total + weight, 0);
    assert.ok(Math.abs(sum - 1) < 1e-9, `${symbol} 的國家比重加起來是 ${sum}，有錢會憑空多出來或不見`);
    assert.match(COMPOSITION_AS_OF[symbol], /^20\d{2}-\d{2}-\d{2}$/);
    const byCountry = /** @type {Record<string, number>} */ ({});
    for (const [company, item] of companyExposure([{ symbol, valueTwd: 1 }], 99).top) {
      const country = companyRegionOf(company);
      assert.ok(country, `${symbol} 的前十大「${company}」沒有登記國家，Top 20 會畫成灰色`);
      byCountry[country] = (byCountry[country] || 0) + item.v;
      companies++;
    }
    for (const [country, weight] of Object.entries(byCountry)) {
      assert.ok(weight <= (regions[country] || 0) + 1e-9, `${symbol} 光前十大就有 ${weight} 在${country}，國家表卻只寫 ${regions[country] || 0}`);
    }
  }
  assert.ok(companies >= 200, `只比到 ${companies} 家公司`);
});

test('ETF 成分表｜同一個代號有兩檔基金時，說明視窗講明用的是哪一檔', () => {
  const [smh, other] = heldEtfSplits([{ symbol: 'smh', layer: 'satellite', valueTwd: -1 }, { symbol: 'VT', layer: 'core', valueTwd: 1 }]);
  assert.deepEqual([smh.symbol, smh.note, other.symbol, other.note], ['SMH', '倫敦掛牌那檔', 'VT', '']);
});

test('投資曝險｜每一國記得是哪幾檔帶來的：分批買的併成一檔，代號撞到原型名也不漏', () => {
  const rows = [
    { symbol: 'CSKR', layer: 'satellite', valueTwd: 100 },
    { symbol: ' cskr ', layer: 'satellite', valueTwd: 50 },
    { symbol: '0050', layer: 'satellite', valueTwd: 70 },
    { symbol: '__proto__', layer: 'stock', country: '韓國', valueTwd: 30 },
    { symbol: 'IAU', layer: 'gold', valueTwd: 500 }
  ];
  const sources = regionSources(rows);
  assert.deepEqual(Object.keys(sources).sort(), ['台灣', '韓國'].sort(), '黃金不算國家');
  assert.equal(sources.韓國.v, 180);
  assert.deepEqual(Object.entries(sources.韓國.src), [['CSKR', 150], ['__PROTO__', 30]]);
  assert.deepEqual(regionExposure(rows), { 韓國: 180, 台灣: 70 }, '金額與來源出自同一次計算');
  const bad = regionSources([{ symbol: 'Z', layer: 'stock', country: '__proto__', valueTwd: 1 }]);
  assert.deepEqual(Object.keys(bad), ['其他'], '不合法的國家不當成國家');
});

test('投資曝險｜剛好 5% 就單獨列；不到 5% 的併進「其他」，中國再小也單獨列，合計不變', () => {
  const item = (v, src = { ETF: v }) => ({ v, src });
  const sources = { 其他: item(60, { XX: 10, YY: 50 }), 英國: item(49.9), 日本: item(50), 中國: item(1), 美國: item(819.1), 丹麥: item(20), 巴西: item(0) };
  const rows = regionDisplayRows(sources, 1000);
  assert.deepEqual(rows.map(r => r.region), ['美國', '日本', '中國', '其他'], '「其他」放最後，不跟國家排大小');
  const rest = rows.at(-1);
  assert.deepEqual(rest.small, [['英國', 49.9], ['丹麥', 20]]);
  assert.deepEqual(rest.src, [['YY', 50], ['XX', 10]], '拆不出國家的部分另外列，不跟併進來的國家混在一起');
  assert.equal(Math.round(rest.value * 10) / 10, 129.9);
  assert.equal(Math.round(rows.reduce((sum, r) => sum + r.value, 0) * 10) / 10, 1000, '併列不可讓錢消失');
  assert.deepEqual(regionDisplayRows({ 美國: item(100) }, 100).map(r => r.region), ['美國'], '沒有東西就不畫「其他」');
  assert.deepEqual(regionDisplayRows({ 美國: item(96), 荷蘭: item(4) }, 100).at(-1), { region: '其他', value: 4, src: [], small: [['荷蘭', 4]] });
  // 放空：負的也算在內，正負剛好抵銷時也要看得到裡面有什麼
  assert.deepEqual(regionDisplayRows({ 美國: item(110), 日本: item(-6), 荷蘭: item(-3), 其他: { v: -1, src: { ZZ: -1 } } }, 100),
    [{ region: '美國', value: 110, src: [['ETF', 110]], small: [] }, { region: '日本', value: -6, src: [['ETF', -6]], small: [] }, { region: '其他', value: -4, src: [['ZZ', -1]], small: [['荷蘭', -3]] }]);
  assert.deepEqual(regionDisplayRows({ 美國: item(100), 英國: item(3), 荷蘭: item(-3) }, 100).at(-1), { region: '其他', value: 0, src: [], small: [['英國', 3], ['荷蘭', -3]] });
});

test('投資曝險｜公司穿透合併直接持股與 ETF 來源並維持排行', () => {
  const { top, coveredValue } = companyExposure([
    { symbol: 'AAPL', layer: 'stock', valueTwd: 100 },
    { symbol: 'CSPX', layer: 'core', valueTwd: 1_000 },
    { symbol: 'IAU', layer: 'gold', valueTwd: 9_999 },
    { symbol: 'XUSE', layer: 'satellite', valueTwd: 9_999 },
    { symbol: 'QQQM', layer: 'core', valueTwd: -500 }
  ], 3);

  assert.deepEqual(top, [
    ['蘋果', { v: 177, src: { AAPL: 100, CSPX: 77 } }],
    ['輝達', { v: 54, src: { CSPX: 54 } }],
    ['微軟', { v: 52, src: { CSPX: 52 } }]
  ]);
  assert.equal(coveredValue, 283);
});

test('投資曝險｜公司所屬區域維持既有顏色查表依據', () => {
  assert.equal(companyRegionOf('蘋果'), '美國');
  assert.equal(companyRegionOf('台積電'), '台灣');
  assert.equal(companyRegionOf('不存在公司'), undefined);
});

const src = (/** @type {Record<string, number>} */ map = {}) => Object.assign(Object.create(null), map);

test('投資曝險｜幣別曝險維持美債 ETF、黃金與缺省幣別口徑', () => {
  assert.deepEqual(fxExposure([
    { symbol: 'CSPX', layer: 'core', currency: 'USD', valueTwd: 1_000 },
    { symbol: '00719B', layer: 'bond', currency: 'TWD', valueTwd: 2_000 },
    { symbol: 'IAU', layer: 'gold', currency: 'USD', valueTwd: 3_000 },
    { symbol: 'UNKNOWN', layer: 'satellite', valueTwd: 4_000 }
  ], [], { TWD: 1, USD: 32 }), Object.assign(Object.create(null), {
    USD: { stockTwd: 1_000, bondTwd: 2_000, goldTwd: 0, cashTwd: 0, netTwd: 3_000, holdings: src({ CSPX: 1_000, '00719B': 2_000 }), accounts: [] },
    黃金: { stockTwd: 0, bondTwd: 0, goldTwd: 3_000, cashTwd: 0, netTwd: 3_000, holdings: src({ IAU: 3_000 }), accounts: [] },
    TWD: { stockTwd: 4_000, bondTwd: 0, goldTwd: 0, cashTwd: 0, netTwd: 4_000, holdings: src({ UNKNOWN: 4_000 }), accounts: [] }
  }));
});

test('投資曝險｜現金依匯率換算且正數負債反向計入', () => {
  assert.deepEqual(fxExposure([], [
    { name: '活存', type: 'cash', currency: 'TWD', balance: 100 },
    { type: 'mortgage', currency: 'TWD', balance: 500 },
    { type: 'cash', currency: 'GBP', balance: 10 },
    { type: 'loan', currency: 'USD', balance: -20 },
    { type: 'cash', balance: 50 },
    { type: 'cash', currency: 'JPY', balance: 0 }
  ], { TWD: 1, USD: 32, GBP: 40 }), Object.assign(Object.create(null), {
    TWD: { stockTwd: 0, bondTwd: 0, goldTwd: 0, cashTwd: -350, netTwd: -350, holdings: src(), accounts: [['活存', 100], ['沒有名稱的帳戶', -500], ['沒有名稱的帳戶', 50]] },
    GBP: { stockTwd: 0, bondTwd: 0, goldTwd: 0, cashTwd: 400, netTwd: 400, holdings: src(), accounts: [['沒有名稱的帳戶', 400]] },
    USD: { stockTwd: 0, bondTwd: 0, goldTwd: 0, cashTwd: -640, netTwd: -640, holdings: src(), accounts: [['沒有名稱的帳戶', -640]] }
  }));
});

test('投資曝險｜幣別曝險、紀律檢查的「股票來自」跟同一頁的現金、股票是同一筆錢：換算的尾數收掉，分幾筆、哪一筆在前都是同一個數字', () => {
  const settings = { usdTwd: 32.05 }, cash = (/** @type {number[]} */ ...usd) => usd.map(balance => ({ name: '外幣', type: 'cash', class: '現金', currency: 'USD', balance }));
  const lots = (/** @type {string} */ symbol, /** @type {string} */ layer, /** @type {number[]} */ values) => values.map(valueTwd => ({ symbol, layer, currency: 'USD', valueTwd }));
  for (const [raw, whole] of [[170 * 32.05, 5_448.5], [246.785 + 2_265.935 + 226.5935, 2_739.3135]]) assert.ok(raw < whole, `前提：直接乘、直接加，會比 ${whole} 少一點點`);
  for (const [usd, twd] of /** @type {[number[], number][]} */ ([[[170], 5_448.5], [[99.9, 70.1], 5_448.5], [[7.7, 70.7, 7.07], 2_739.3135], [[7.07, 70.7, 7.7], 2_739.3135]])) {
    const accounts = cash(...usd), model = buildPortfolioModel([], accounts, settings), { USD } = fxExposure([], accounts, model.fx);
    assert.deepEqual([model.cashV, USD.cashTwd, USD.netTwd], [twd, twd, twd], `分成 ${usd}`);
    assert.deepEqual(USD.accounts.map(([, value]) => value), model.cashAccounts.map(each => each.valueTwd));
  }
  for (const values of [[70, .7000005, 70.7], [70.7, 70, .7000005], [.7000005, 70.7, 70]]) {
    const stock = lots('TSLA', 'theme', values), exposure = fxExposure([...stock, ...lots('BND', 'bond', values), ...lots('GLD', 'gold', values)], [], {});
    assert.deepEqual([equitySources(stock).TSLA, exposure.USD.stockTwd, exposure.USD.holdings.TSLA, exposure.USD.bondTwd, exposure.黃金.goldTwd], Array(5).fill(141.400001), `${values}`);
  }
  // 合計超過 85 億元：加好一筆就換回一般的數字，第六位小數會掉，又變成跟著先後變
  const [a, b, c] = [8_700_000_000.00007, 70_000_000.000068, 6_999_999.999862];
  assert.ok(addUp([addUp([a, b]), c]) < 8_777_000_000, '前提：一筆一筆加會少一點點');
  for (const values of [[a, b, c], [a, c, b], [b, a, c], [b, c, a], [c, a, b], [c, b, a]]) {
    const stock = lots('TSLA', 'theme', values), exposure = fxExposure([...stock, ...lots('BND', 'bond', values), ...lots('GLD', 'gold', values)], values.map(balance => ({ type: 'cash', balance })), {});
    assert.deepEqual([equitySources(stock).TSLA, exposure.USD.stockTwd, exposure.USD.holdings.TSLA, exposure.USD.bondTwd, exposure.黃金.goldTwd, exposure.TWD.cashTwd], Array(6).fill(8_777_000_000), `${values}`);
  }
  assert.equal(fxExposure([a, b].map(valueTwd => ({ symbol: 'TSLA', layer: 'theme', currency: 'TWD', valueTwd })), [{ type: 'cash', balance: c }], {}).TWD.netTwd, 8_777_000_000, '合計也是一次加完');
  assert.equal(fxExposure([...lots('TSLA', 'theme', [.1]), ...lots('BND', 'bond', [.2])], [], {}).USD.netTwd, .3);
  assert.deepEqual({ ...fxExposure([...lots('TSLA', 'theme', [7]), ...lots(' tsla ', 'theme', [70])], [], {}).USD.holdings }, { TSLA: 77 }, '代號寫法不同，也是同一檔');
});

test('丙｜fxExposure：表上有的幣別（含預設值）照算；表上沒有的幣別（EUR）不計入、不可當台幣', async () => {
  const { fxExposure: fxExp } = await import('../public/modules/portfolio-exposure.js');
  const accounts = /** @type {any} */ ([
    { id: 'g', type: 'cash', currency: 'GBP', balance: 100 },
    { id: 'e', type: 'cash', currency: 'EUR', balance: 50 },
    { id: 't', type: 'cash', currency: 'TWD', balance: 7 },
  ]);
  const { resolveFxTable, FX_DEFAULT_TWD } = await import('../public/modules/fx-rates.js');
  const ex = fxExp([], accounts, resolveFxTable({}).rates);   // 沒設任何匯率＝表上都是預設值
  assert.equal(ex.GBP.cashTwd, 100 * FX_DEFAULT_TWD.GBP, 'GBP 用表上的值（預設值也在表上）');
  assert.equal(ex.EUR?.cashTwd ?? 0, 0, '表上沒有的 EUR 不可算進去（以前 `|| 1` 會當台幣）');
  assert.equal(ex.TWD.cashTwd, 7);
});

test('投資曝險｜SMSN（含非正規形）歸韓國區域並計入區域穿透', () => {
  for (const symbol of ['SMSN', ' smsn ']) {
    assert.deepEqual(compOf({ symbol, layer: 'stock' }), { type: 'equity', regions: { 韓國: 1 } },
      `compOf(${JSON.stringify(symbol)}) 未歸入韓國：請核對 public/modules/portfolio-exposure.js 的 COMPOSITION 並重跑 node --test test/portfolio-exposure.test.js`);
  }
  assert.deepEqual(regionExposure([
    { symbol: ' smsn ', layer: 'stock', valueTwd: 200 },
    { symbol: 'CSKR', layer: 'satellite', valueTwd: 100 }
  ]), { 韓國: 300 },
  'regionExposure 未將 SMSN 計入韓國：請核對 public/modules/portfolio-exposure.js 的 COMPOSITION 並重跑 node --test test/portfolio-exposure.test.js');
});

test('投資曝險｜SMSN（含非正規形）在公司穿透與 CSKR 合併進三星電子', () => {
  const { top, coveredValue } = companyExposure([
    { symbol: ' smsn ', layer: 'stock', valueTwd: 200 },
    { symbol: 'CSKR', layer: 'satellite', valueTwd: 1_000 }
  ], 2);
  assert.deepEqual(top, [
    ['三星電子', { v: 517, src: { SMSN: 200, CSKR: 317 } }],
    ['SK海力士', { v: 171, src: { CSKR: 171 } }]
  ], 'companyExposure 未將 SMSN 與 CSKR 合併進三星電子：請核對 public/modules/portfolio-companies.js 的個股名單 並重跑 node --test test/portfolio-exposure.test.js');
  assert.equal(coveredValue, 688);
  assert.equal(companyRegionOf('三星電子'), '韓國');
});
