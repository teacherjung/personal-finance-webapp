import { test } from 'node:test';
import assert from 'node:assert/strict';
import { LIABILITY_TYPES } from '../public/modules/accounts-model.js';
import { buildPortfolioModel } from '../public/modules/portfolio-model.js';
import { portfolioCaps, portfolioFreeze } from '../public/modules/portfolio-risk.js';
import { summarizeStockPosition } from '../public/modules/stock-research-model.js';
import { buildSummary, computeIb } from '../lib/derive.js';

const holdings = [
  { symbol: 'CSPX', layer: 'core', currency: 'USD', price: 100, quantity: 2, avgCost: 80, source: 'ib' },
  { symbol: '00719B', layer: 'bond', currency: 'TWD', price: 30, quantity: 10, avgCost: 25 },
  { symbol: 'IAU', layer: 'gold', currency: 'USD', price: 50, quantity: 1, avgCost: 40 },
  { symbol: '0050', layer: 'satellite', price: 100, quantity: 2, avgCost: 90 }
];

const accounts = [
  { name: '台幣', type: 'cash', class: '現金', currency: 'TWD', balance: 1_000 },
  { name: '英鎊', type: 'cash', class: '現金', currency: 'GBP', balance: 10 },
  { name: '黃金存摺', type: 'asset', class: '黃金', currency: 'TWD', balance: 500 },
  { name: 'IB USD', type: 'cash', class: '現金', currency: 'USD', balance: -50, ibCashCur: 'USD' },
  { name: '房貸', type: 'mortgage', class: '負債', currency: 'TWD', balance: -100 }
];

test('投資模型｜持股、成本、資產分類與帳戶都維持台幣口徑', () => {
  const model = buildPortfolioModel(holdings, accounts, {
    usdTwd: 32,
    fxTwd: { GBP: 40.8, JPY: 0.22 },
    ib: {}
  });

  assert.deepEqual(model.rows.map(row => ({
    symbol: row.symbol,
    valueTwd: row.valueTwd,
    costTwd: row.costTwd,
    pnlTwd: row.pnlTwd
  })), [
    { symbol: 'CSPX', valueTwd: 6_400, costTwd: 5_120, pnlTwd: 1_280 },
    { symbol: '00719B', valueTwd: 300, costTwd: 250, pnlTwd: 50 },
    { symbol: 'IAU', valueTwd: 1_600, costTwd: 1_280, pnlTwd: 320 },
    { symbol: '0050', valueTwd: 200, costTwd: 180, pnlTwd: 20 }
  ]);
  assert.deepEqual({
    total: model.total,
    totalCost: model.totalCost,
    totalPnl: model.totalPnl,
    eqV: model.eqV,
    bondV: model.bondV,
    goldV: model.goldV,
    cashV: model.cashV,
    goldAll: model.goldAll,
    allBase: model.allBase
  }, {
    total: 8_500,
    totalCost: 6_830,
    totalPnl: 1_670,
    eqV: 6_600,
    bondV: 300,
    goldV: 1_600,
    cashV: 1_408,
    goldAll: 2_100,
    allBase: 10_408
  });
  assert.deepEqual(model.cashAccounts.map(account => [account.name, account.valueTwd]), [
    ['台幣', 1_000],
    ['英鎊', 408]
  ]);
  assert.deepEqual(model.goldAccounts.map(account => [account.name, account.valueTwd]), [
    ['黃金存摺', 500]
  ]);
  assert.deepEqual(model.regionMap, { 美國: 6_400, 台灣: 200 });
});

test('投資模型｜負債不算進現金與黃金：存著「現金」或「黃金」、欠款填正的填負的都一樣，點開的明細也不列；旁邊真的現金與黃金照算，存款沒填類別也算現金', () => {
  const own = [
    { name: '活存', type: 'cash', class: '現金', currency: 'TWD', balance: 700 }, { name: '零錢', type: 'other', class: '現金', currency: 'TWD', balance: 70 },
    { name: '沒填類別', type: 'cash', currency: 'TWD', balance: 7 }, { name: '房子', type: 'property', class: '房產', currency: 'TWD', balance: 7_000 }, { name: '空的', type: 'cash', class: '現金', currency: 'TWD', balance: 0 },
    { name: '金存摺', type: 'cash', class: '黃金', currency: 'TWD', balance: 40 }, { name: '金條', type: 'other', class: '黃金', currency: 'TWD', balance: 4 }];
  /** 股票、債券、現金、黃金、四種合計，和兩份明細的名字。 @param {any[]} debts */
  const read = debts => {
    const model = buildPortfolioModel(holdings, [...debts, ...own], { usdTwd: 32, ib: {} });
    return [model.eqV, model.bondV, model.cashV, model.goldAll, model.allBase, model.cashAccounts.map(account => [account.name, account.valueTwd]), model.goldAccounts.map(account => [account.name, account.valueTwd])];
  };
  const without = [6_600, 300, 777, 1_644, 9_321, [['活存', 700], ['零錢', 70], ['沒填類別', 7]], [['金存摺', 40], ['金條', 4]]];
  assert.deepEqual(read([]), without);
  for (const type of LIABILITY_TYPES) for (const kept of ['現金', '黃金']) for (const balance of [300_000, 0, -300_000]) {
    assert.deepEqual(read([{ name: '欠款', type, class: kept, currency: 'TWD', balance }]), without, `${type} 存著「${kept}」、餘額 ${balance}`);
  }
  const model = buildPortfolioModel([], [{ name: '歐元貸款', type: 'loan', class: '現金', currency: 'EUR', balance: 300 }], { usdTwd: 32, ib: {} });
  assert.deepEqual(model.missingFx, [{ currency: 'EUR', count: 1, liabilities: 1 }], '不算進現金，缺匯率的提醒還是要說到這筆負債');
});

test('投資模型｜股票總額直接加：持股換個先後都一樣；只有債券和黃金就是 0，不留下一點點', () => {
  const at = (/** @type {string} */ symbol, /** @type {string} */ layer, /** @type {number} */ price, currency = 'TWD') => ({ symbol, layer, currency, price, quantity: 1, avgCost: 1 });
  const three = [at('CSPX', 'core', 547, 'USD'), at('VT', 'core', 2_362, 'USD'), at('QQQM', 'core', 3_341, 'USD')], stocks = (/** @type {any[]} */ rows) => buildPortfolioModel(rows, [], { usdTwd: 31.2, ib: {} }).eqV;
  const orders = [[0, 1, 2], [0, 2, 1], [1, 0, 2], [1, 2, 0], [2, 0, 1], [2, 1, 0]].map(order => order.map(i => three[i]));
  assert.equal(new Set(orders.map(rows => rows.reduce((sum, row) => sum + Number((row.price * 31.2).toFixed(6)), 0))).size, 2, '前提：每一檔先取過六位，直接加還是會跟著先後變');
  assert.deepEqual([...new Set(orders.map(stocks))], [195_000]);
  assert.ok(1_000.7 + 2_000.77 - 1_000.7 - 2_000.77 > 0, '前提：拿總額去扣，會留下一點點');
  assert.equal(stocks([at('00719B', 'bond', 1_000.7), at('IAU', 'gold', 2_000.77)]), 0);
});

test('投資模型｜成本與損益也先取六位小數再加：持股換個先後，投資組合頁、總覽與研究頁都是同一個數字；只有一檔時，那一列跟合計一樣', () => {
  const settings = { usdTwd: 31.2 }, orders = [[0, 1, 2], [0, 2, 1], [1, 0, 2], [1, 2, 0], [2, 0, 1], [2, 1, 0]];
  for (const [three, all] of /** @type {[[number, string][], number][]} */ ([[[[2_099, 'USD'], [11_400, 'TWD'], [901, 'USD']], 105_000], [[[700.1, 'TWD'], [70.2, 'TWD'], [7.7, 'TWD']], 778],
    [[[9_000_004_999.999998, 'TWD'], [.000001, 'TWD'], [.000001, 'TWD']], 9_000_005_000]])) for (const [field, value, cost] of /** @type {[string, number, number][]} */ ([['price', all, 0], ['avgCost', 0, all]])) for (const order of orders) {
    assert.equal(new Set(orders.map(each => each.reduce((sum, i) => sum + three[i][0] * (three[i][1] === 'USD' ? 31.2 : 1), 0))).size, 2, '前提：直接加會跟著先後變');
    const holdings = order.map(i => ({ symbol: 'ZZQ', layer: 'stock', quantity: 1, price: 0, avgCost: 0, [field]: three[i][0], currency: three[i][1] }));
    const model = buildPortfolioModel(holdings, [], settings), ib = computeIb(/** @type {any} */ ({ settings, holdings })), stock = summarizeStockPosition('ZZQ', model.rows), want = [value, cost, value - cost];
    assert.deepEqual([[model.total, model.totalCost, model.totalPnl], [ib.totalValue, ib.totalCost, ib.totalPnl], [stock.valueTwd, stock.costTwd, stock.pnlTwd]], [want, want, want], `${field} ${order}`);
  }
  for (const [currency, usdTwd, quantity, price, avgCost, want] of /** @type {[string, number, number, number, number, number[]][]} */ ([['USD', 31.25, 15, 131.2, 0, [61_500, 0, 61_500]], ['USD', 31.25, 15, 0, 131.2, [0, 61_500, -61_500]], ['TWD', 31.25, 1, 140_567.77, 76_067.77, [140_567.77, 76_067.77, 64_500]]])) {
    const holdings = [{ symbol: 'ZZQ', layer: 'core', currency, quantity, price, avgCost }], { rows: [row], total, totalCost, totalPnl } = buildPortfolioModel(holdings, [], { usdTwd }), ib = computeIb(/** @type {any} */ ({ settings: { usdTwd }, holdings })), [same] = ib.positions;
    assert.deepEqual([[row.valueTwd, row.costTwd, row.pnlTwd], [total, totalCost, totalPnl], [same.marketValue, same.costBasis, same.unrealizedPnl], [ib.totalValue, ib.totalCost, ib.totalPnl]], [want, want, want, want], `${currency} ${price} ${avgCost}`);
  }
  assert.deepEqual([131.2 * 15 * 31.25 < 61_500, 140_567.77 - 76_067.77 < 64_500], [true, true], '前提：直接乘、直接減都會少一點點，萬元會少寫 0.1 萬');
});

test('投資模型｜缺官方淨值時用 IB 持股與負現金算槓桿', () => {
  const model = buildPortfolioModel(holdings, accounts, {
    usdTwd: 32,
    fxTwd: { GBP: 40.8 },
    ib: {}
  });

  assert.equal(model.ibValTwd, 6_400);
  assert.equal(model.loanTwd, 1_600);
  assert.equal(model.netEquity, 4_800);
  assert.equal(model.leverage, 4 / 3);
});

test('投資模型｜報表說股票是 0、只剩欠款：持股表上還留著的不算，仍顯示負淨值風險', () => {
  const model = buildPortfolioModel(holdings, accounts, {
    usdTwd: 32,
    fxTwd: { GBP: 40.8 },
    ib: { lastEquity: { stock: 0, cash: -20 } }
  });

  assert.equal(model.ibValTwd, 0);
  assert.equal(model.loanTwd, 640);
  assert.equal(model.netEquity, -640);
  assert.equal(model.leverage, Infinity);
});

test('投資模型｜帳戶資料暫時缺席時沿用舊頁面的空陣列退路', () => {
  const model = buildPortfolioModel([], undefined, { usdTwd: 32, ib: {} });

  assert.equal(model.total, 0);
  assert.equal(model.cashV, 0);
  assert.equal(model.goldAll, 0);
  assert.equal(model.leverage, 1);
});

/**
 * 同一份台幣帳本兩邊各自算到底：[伺服器提醒了哪幾項, 前端凍結了哪幾項]。沒寫到的上限放到 100%。
 * @param {[string, number, any?][]} held 代號、市值、其他欄位 @param {number} cash @param {any} caps @param {any[]} [more] 其他帳戶
 */
const bothSides = (held, cash, caps, more = []) => {
  const db = /** @type {any} */ ({ settings: { usdTwd: 31, ibConcentrationPct: 100, equityCapPct: 100, countryCapPct: 100, chinaCapPct: 100, ...caps }, transactions: [], subscriptions: [],
    accounts: [{ id: 'c', name: '現金', type: 'cash', class: '現金', currency: 'TWD', balance: cash }, ...more],
    holdings: held.map(([symbol, price, over], i) => ({ id: `h${i}`, symbol, price, quantity: 1, layer: 'stock', ...over })) });   // 不寫幣別＝台幣，名單上的代號照樣認得
  const summary = buildSummary(db), model = buildPortfolioModel(db.holdings, db.accounts, db.settings);
  const freeze = portfolioFreeze(model.rows, model.regionMap, model.eqV, summary.netWorth, portfolioCaps(db.settings));
  return [summary.reminders.filter(r => r.key.startsWith('conc-')).map(r => r.limit?.name).sort(), [...freeze.symbols, ...freeze.regions, ...(freeze.equity ? ['股票總曝險'] : [])].sort()];
};

test('投資模型｜同一份帳本，前端的凍結名單跟伺服器的提醒答案一樣：剛好等於上限都沒有，少一分錢也沒有，多一分錢兩邊都有', () => {
  /** @type {[string, [string, number, any?][], number, any][]} 哪一項、持股（最後一筆加減一分錢）、現金、上限；淨資產都是 100 元 */
  const cases = [
    ['TSLA', [['TSLA', 7]], 93, { ibConcentrationPct: 7 }],
    ['TSLA', [['TSLA', 1.1], ['TSLA', 3.2], ['TSLA', 0.7]], 95, { ibConcentrationPct: 5 }],
    ['股票總曝險', [['CSPX', 20.9, { layer: 'core' }], ['VWRA', 33.3, { layer: 'core' }], ['SMH', 35.8, { layer: 'core' }]], 10, { equityCapPct: 90 }],
    ['台灣', [['EIMI', 50, { layer: 'satellite' }], ['2330', 1.65]], 48.35, { countryCapPct: 15 }],   // EIMI 裡的台灣 13.35 元，加直接持有的 1.65 元
    ['中國', [['EIMI', 10, { layer: 'satellite' }], ['BABA', 5.11]], 84.89, { chinaCapPct: 7, countryCapPct: 15 }],   // EIMI 裡的中國 1.89 元，比的是中國自己的上限
  ];
  for (const [name, held, cash, caps] of cases) {
    const at = (/** @type {number} */ extra) => bothSides(held.map((row, i) => i === held.length - 1 ? [row[0], Number((row[1] + extra).toFixed(2)), row[2]] : row), Number((cash - extra).toFixed(2)), caps);
    assert.deepEqual([at(0), at(-0.01), at(0.01)], [[[], []], [[], []], [[name], [name]]], `${name} ${JSON.stringify(caps)}`);
  }
});

test('投資模型｜同一份帳本，兩邊答案一樣：一千萬裡多一分錢、上限 0、只有債券與黃金、淨資產是零或負的', () => {
  const cap = (/** @type {number} */ ibConcentrationPct) => ({ ibConcentrationPct });
  assert.deepEqual(bothSides([['TSLA', 500_000.01]], 9_499_999.99, cap(5)), [['TSLA'], ['TSLA']], '一千萬的 5%，多一分錢');
  assert.deepEqual(bothSides([['TSLA', 0.01]], 9_999_999.99, cap(0)), [['TSLA'], ['TSLA']], '上限 0，只有一分錢');
  assert.deepEqual(bothSides([['TSLA', 500_000.06]], 9_499_999.94, cap(5.0000006)), [[], []], '實際與上限都是 5.0000006%');
  const zero = { ibConcentrationPct: 0, equityCapPct: 0, countryCapPct: 0, chinaCapPct: 0 };
  assert.deepEqual(bothSides([['ZZB', 0.1, { layer: 'bond' }], ['ZZG', 0.2, { layer: 'gold' }]], 7, zero), [[], []], '沒有股票：上限 0 也不算');
  for (const loan of [107, 177]) assert.deepEqual(bothSides([['2330', 100]], 7, zero, [{ id: 'l', name: '借款', type: 'loan', class: '負債', currency: 'TWD', balance: loan }]), [[], []], `淨資產 ${107 - loan} 元`);
});

// 「丙」（William 2026-09-04 裁）：沒抓到匯率用預設值照算並標註；不支援的幣別才不計入。parity 題在 test/derive.test.js。
test('丙｜buildPortfolioModel：GBP 持股與 GBP 現金沒抓到匯率 → 用預設值 41 照算、fxSource=default、defaultFx 各計一筆；EUR 帳戶不支援 → 不計入、missingFx', async () => {
  const { buildPortfolioModel: build } = await import('../public/modules/portfolio-model.js');
  const holdings = /** @type {any} */ ([
    { id: 'u', symbol: 'VT', currency: 'USD', quantity: 10, price: 100, avgCost: 90, source: 'ib' },
    { id: 'g', symbol: 'ISF', currency: 'GBP', quantity: 5, price: 8, avgCost: 7, source: 'manual' },
  ]);
  const accounts = /** @type {any} */ ([{ id: 'c', type: 'cash', class: '現金', currency: 'GBP', balance: 100 }, { id: 'e', type: 'cash', class: '現金', currency: 'EUR', balance: 30 }]);
  const m = build(holdings, accounts, /** @type {any} */ ({ usdTwd: 32 }));
  const g = m.rows.find(r => r.id === 'g');
  assert.ok(g && g.fxSource === 'default' && g.valueTwd === 5 * 8 * 41, '預設匯率的持股照算並標 fxSource=default');
  assert.equal(m.total, 10 * 100 * 32 + 5 * 8 * 41);
  assert.equal(m.cashV, 100 * 41, 'GBP 現金用預設值；EUR 不支援不計入');
  assert.deepEqual(m.defaultFx, [{ currency: 'GBP', count: 2, rate: 41 }]);
  assert.deepEqual(m.missingFx, [{ currency: 'EUR', count: 1, liabilities: 0 }]);
  const ok = build(holdings, accounts, /** @type {any} */ ({ usdTwd: 32, fxTwd: { GBP: 40 } }));
  assert.equal(ok.total, 10 * 100 * 32 + 5 * 8 * 40, '對照：抓到匯率就用即時值');
  assert.deepEqual(ok.defaultFx, []);
});
