import { test } from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';
import { buildSummary } from '../lib/derive.js';
import { buildPortfolioModel } from '../public/modules/portfolio-model.js';
import { digitsOverCap, isOverCap, portfolioCaps, portfolioFreeze, stockExposureByCompany } from '../public/modules/portfolio-risk.js';
import { disciplineSection } from '../public/modules/portfolio-visuals.js';
import { stockAllocationForSymbol } from '../public/modules/stock-research-model.js';

test('投資風險｜未設定採預設值，明確設定 0 不被改回預設', () => {
  assert.deepEqual(portfolioCaps({}), {
    stock: 5, equity: 90, country: 15, china: 15, lev: 1.3, maint: 25
  });
  assert.deepEqual(portfolioCaps({
    ibConcentrationPct: 0,
    equityCapPct: 0,
    countryCapPct: 0,
    levCapPct: 0,
    ibMaintenancePct: 0
  }), {
    stock: 0, equity: 0, country: 0, china: 0, lev: 0, maint: 0
  });
});

test('投資風險｜超過上限的占比平常印一位小數；印出來會比上限小才多印，印到不比上限小為止', () => {
  const shown = (/** @type {number} */ pct, /** @type {number} */ cap) => pct.toFixed(digitsOverCap(pct, cap));
  assert.deepEqual([shown(5.04, 5), shown(5.07, 5.03), shown(5.04, 5.03), shown(5.0349, 5.03), shown(15.0342, 15.0341), shown(0.0000001, 0)],
    ['5.0', '5.1', '5.04', '5.03', '15.0342', '0.0']);
  assert.ok(isOverCap(808, 1_584, 51.01010101010101) && 808 / 1_584 * 100 < 51.01010101010101, '前提：真的超過，除出來的百分比卻比上限小');
  assert.equal(digitsOverCap(808 / 1_584 * 100, 51.01010101010101), 15, '上限打到小數十幾位：印到第 15 位就停，不可以印到整頁讀不到');
});

test('投資風險｜個股（拆成三筆）、國家、中國、股票總曝險：剛好等於上限都不凍結，多一分錢就都凍結', () => {
  /** 淨資產 100 元：TSLA 拆成三筆 5 元、台灣 7 元、中國 14 元、股票總曝險 55 元，各自剛好等於上限；extra＝每一種再多幾元。 @param {number} extra */
  const frozen = extra => {
    const rows = [1.1, 3.2, 0.7 + extra].map(valueTwd => ({ symbol: 'TSLA', layer: 'stock', valueTwd }));
    const { symbols, regions, equity } = portfolioFreeze(rows, { 台灣: 7 + extra, 中國: 14 + extra }, 55 + extra, 100, { ...portfolioCaps({}), stock: 5, country: 7, china: 14, equity: 55 });
    return [...symbols, ...regions, equity];
  };
  assert.deepEqual(frozen(0), [false]);
  assert.deepEqual(frozen(0.01), ['TSLA', '台灣', '中國', true]);
});

test('投資風險｜同代號多筆且大小寫不同要合併，不能拆單逃過上限', () => {
  const caps = portfolioCaps({ ibConcentrationPct: 5 });
  const rows = [
    { symbol: 'TSLA', layer: 'stock', valueTwd: 3 },
    { symbol: ' tsla ', layer: 'stock', valueTwd: 3 },
    { symbol: 'TSLA', layer: 'core', valueTwd: 4 },
    { symbol: 'CSPX', layer: 'satellite', valueTwd: 99 }
  ];
  const freeze = portfolioFreeze(rows, {}, 6, 100, caps);

  assert.deepEqual(stockExposureByCompany(rows), [{ id: 'TSLA', name: 'TSLA', symbols: ['TSLA'], held: [['TSLA', 10]], value: 10 }], '登記過的單一公司放在哪一層都算；ETF 不算');
  assert.deepEqual([...freeze.symbols], ['TSLA']);
});

test('投資風險｜同一家公司的兩個代號合起來比上限：剛好等於不算超過；上限 0 時有部位就凍結；還沒買的那個代號也凍結', () => {
  const frozen = (/** @type {any[]} */ rows, /** @type {number} */ cap) => [...portfolioFreeze(rows, {}, 0, 100, portfolioCaps({ ibConcentrationPct: cap })).symbols].sort();
  const pair = (/** @type {number} */ a, /** @type {number} */ b) => [{ symbol: 'GOOG', layer: 'core', valueTwd: a }, { symbol: ' googl ', layer: 'stock', valueTwd: b }];
  assert.deepEqual(frozen(pair(4, 4), 5), ['GOOG', 'GOOGL']);
  assert.deepEqual(frozen(pair(2.5, 2.5), 5), [], '剛好等於上限');
  assert.deepEqual([frozen(pair(0.1, 0), 0), frozen(pair(0, 0), 0)], [['GOOG', 'GOOGL'], []], '上限 0：有部位才算');
  assert.deepEqual(frozen([pair(6, 0)[0]], 5), ['GOOG', 'GOOGL'], '手上只有一個代號，另一個也不能加碼');
  assert.deepEqual(stockExposureByCompany(pair(4, 3)), [{ id: 'GOOGL', name: 'GOOGL＋GOOG', symbols: ['GOOGL', 'GOOG'], held: [['GOOG', 4], ['GOOGL', 3]], value: 7 }]);
  const named = (/** @type {any[]} */ rows) => stockExposureByCompany(rows).map(({ name, held, value }) => [name, held, value]);
  assert.deepEqual(named(pair(4, 0)), [['GOOG', [['GOOG', 4]], 4]], '賣光、還留著那一列的代號不寫進稱呼');
  assert.deepEqual(named(pair(0, 0)), [['GOOGL＋GOOG', [['GOOG', 0], ['GOOGL', 0]], 0]], '全部賣光：那一列還在，要有名字');
  assert.deepEqual(named([pair(4, 0)[0], { symbol: 'GOOG', layer: 'stock' }]), [['GOOG', [['GOOG', 4]], 4]], '拆成兩筆、其中一筆沒有市值：當 0，合計不可以跟著不見');
});

test('投資風險｜同一家公司的合計跟持股的先後無關；買進與放空剛好抵銷就是 0，上限 0 也不凍結', () => {
  const orders = [[0, 1, 2], [0, 2, 1], [1, 0, 2], [1, 2, 0], [2, 0, 1], [2, 1, 0]], codes = ['GOOG', 'GOOGL', 'GOOG'];
  const company = (/** @type {number[]} */ values, /** @type {number[]} */ order) => order.map(i => ({ symbol: codes[i], layer: 'stock', valueTwd: values[i] }));
  const sums = (/** @type {number[]} */ values) => new Set(orders.map(order => order.reduce((sum, i) => sum + values[i], 0))), even = [2_099 * 31.2, 11_400, 901 * 31.2], short = [1.1, .2, -1.3], own = [.1, 7, .2];
  assert.deepEqual([sums(even).size, [...sums(short)].some(sum => sum !== 0)], [2, true], '前提：直接加會跟著先後變，抵銷的會剩一點點');
  for (const order of orders) {
    assert.deepEqual([stockExposureByCompany(company(even, order))[0].value, stockExposureByCompany(company(short, order))[0].value], [105_000, 0], String(order));
    assert.equal(new Map(stockExposureByCompany(company(own, order))[0].held).get('GOOG'), .3, `一個代號自己的合計，${order}`);
    assert.equal(stockExposureByCompany(company([.1, .2, .3], order))[0].value, .6, `兩個代號合起來，${order}`);
    assert.deepEqual([...portfolioFreeze(company(short, order), {}, 0, 100, portfolioCaps({ ibConcentrationPct: 0 })).symbols], [], `抵銷成 0，${order}`);
  }
});

test('投資風險｜中國獨立上限、其他國家零上限與股票總曝險都各自生效', () => {
  const caps = portfolioCaps({ countryCapPct: 0, chinaCapPct: 5, equityCapPct: 5 });
  const freeze = portfolioFreeze([], { 美國: 80, 其他: 10, 台灣: 1, 中國: 4 }, 6, 100, caps);

  assert.deepEqual([...freeze.regions], ['台灣']);
  assert.equal(freeze.equity, true);
});

test('投資風險｜有沒有超過照原來的數字比：剛好等於不算，差百萬分之一元就看得出來；上限有幾位小數就照幾位', () => {
  assert.ok(10_000.04 / 200_000.8 * 100 > 5, '前提：直接除成百分比，剛好 5% 的會多一點點');
  for (const [worth, cap, limit] of /** @type {[number, number, number][]} */ ([[200_000.8, 5, 10_000.04], [1_000, 7.123456, 71.23456], [1_000, 5.1, 51], [300, 33.33, 99.99], [4_600_000_000, 12.5, 575_000_000], [700, 0, 0]])) {
    const step = (/** @type {number} */ n) => Number((limit + n).toFixed(6));
    assert.deepEqual([step(-.000001), limit, step(.000001)].map(value => isOverCap(value, worth, cap)), [false, false, true], `${worth} 的 ${cap}%`);
  }
  assert.deepEqual([isOverCap(7, 0, 5), isOverCap(7, -100, 5), isOverCap(NaN, 100, 5), isOverCap(7, 100, NaN)], [false, false, false, false], '淨資產不是正數、數字是壞的，都不說超過');
});

test('投資風險｜剛好等於上限不算超過、多一分就算：後端提醒、凍結名單、紀律檢查那一列的字與紅色長條、個股研究頁都同一個答案', () => {
  const formatters = { escapeHtml: String, formatMoney: String, formatPercent: (/** @type {number} */ n) => `${n.toFixed(1)}%` };
  /** 五個地方各自有沒有說超過。 @param {string} key @param {string} name @param {string} label @param {any} settings @param {any} cash @param {any[]} holdings */
  const says = (key, name, label, settings, cash, holdings) => {
    const db = { settings: { usdTwd: 31.2, ib: {}, ...settings }, accounts: [{ name: '活存', type: 'cash', class: '現金', currency: 'TWD', ...cash }], holdings: holdings.map(each => ({ currency: 'TWD', quantity: 1, avgCost: 1, ...each })), transactions: [], subscriptions: [] };
    const s = buildSummary(/** @type {any} */ (db)), model = buildPortfolioModel(db.holdings, db.accounts, db.settings), caps = portfolioCaps(db.settings), freeze = portfolioFreeze(model.rows, model.regionMap, model.eqV, s.netWorth, caps);
    const html = disciplineSection(/** @type {any} */ (model.rows), model.regionSources, model.eqV, s.netWorth, model.leverage, caps, model.ibValTwd, model.loanTwd, formatters);
    const row = [...new JSDOM(html).window.document.querySelectorAll('.cap-row')].find(each => each.querySelector('.nowrap')?.textContent === label), tag = row?.querySelector('.rv-tag')?.textContent;
    assert.ok(tag, `紀律檢查有「${label}」這一列`);
    return [s.reminders.some(r => r.key === key), [...freeze.symbols, ...freeze.regions, freeze.equity && '股票總曝險'].includes(name), ['凍結', '剛超過'].includes(tag), Boolean(row?.querySelector('.cb-over')), ...key.startsWith('conc-stock-') ? [stockAllocationForSymbol(name, model.rows, s.netWorth, db.settings).frozen] : []];
  };
  const cent = (/** @type {number} */ n) => Number((n + .01).toFixed(2));
  /** @type {[string, [string, string, string], any, any, any[], any?][]} 最後一格＝改上限才超過得了的（整本只有那一檔，多一分佔比也不變） */
  const cases = [
    ['個股 5%', ['conc-stock-TSLA', 'TSLA', 'TSLA'], {}, { balance: 190_000.76 }, [{ symbol: 'TSLA', layer: 'stock', price: 10_000.04 }]],
    ['同一檔拆兩筆', ['conc-stock-TSLA', 'TSLA', 'TSLA'], {}, { balance: 33_973.52 }, [{ symbol: 'TSLA', layer: 'stock', price: 1_717.31 }, { symbol: ' tsla ', layer: 'stock', price: 70.77 }]],
    ['美元', ['conc-stock-TSLA', 'TSLA', 'TSLA'], {}, { balance: 1_366.67, currency: 'USD' }, [{ symbol: 'TSLA', layer: 'stock', price: 71.93, currency: 'USD' }]],
    ['上限 12.5%', ['conc-stock-TSLA', 'TSLA', 'TSLA'], { ibConcentrationPct: 12.5 }, { balance: 5_057.99 }, [{ symbol: 'TSLA', layer: 'stock', price: 722.57 }]],
    ['上限 33.33%', ['conc-stock-TSLA', 'TSLA', 'TSLA'], { ibConcentrationPct: 33.33 }, { balance: 19_267.63 }, [{ symbol: 'TSLA', layer: 'stock', price: 9_632.37 }]],
    ['股票總額 90%', ['conc-equity-total', '股票總曝險', '股票總曝險'], {}, { balance: 16.52 }, [{ symbol: 'CSPX', layer: 'core', price: 71.61 }, { symbol: 'SPY', layer: 'core', price: 77.07 }]],
    ['直接持有的國家 15%', ['conc-country-台灣', '台灣', '台灣（穿透）'], {}, { balance: 3_967.29 }, [{ symbol: '0050', layer: 'satellite', price: 700.11 }]],
    ['中國自己的上限', ['conc-country-中國', '中國', '中國（穿透）'], { chinaCapPct: 7.7 }, { balance: 28_732.99 }, [{ symbol: 'MCHI', layer: 'satellite', price: 2_397.01 }]],
    ['上限 0、買的跟放空的剛好抵掉', ['conc-country-中國', '中國', '中國（穿透）'], { chinaCapPct: 0 }, { balance: 100_000 }, [{ symbol: 'KWEB', layer: 'satellite', price: 104.4 }, { symbol: 'KWEB', layer: 'satellite', price: 202.8 }, { symbol: 'KWEB', layer: 'satellite', price: 307.2, quantity: -1 }]],
    ['ETF 裡的日本 6%', ['conc-country-日本', '日本', '日本（穿透）'], { countryCapPct: 6, equityCapPct: 100 }, { balance: 0 }, [{ symbol: 'VT', layer: 'core', price: 700.07 }], { countryCapPct: 5.99 }],
  ];
  assert.ok(104.4 + 202.8 - 307.2 > 0, '前提：直接加，抵掉之後還剩一點點');
  for (const [why, [key, name, label], settings, cash, holdings, lower] of cases) {
    const places = key.startsWith('conc-stock-') ? 5 : 4, [first, ...rest] = holdings;
    assert.deepEqual(says(key, name, label, settings, cash, holdings), Array(places).fill(false), `${why}：剛好等於`);
    assert.deepEqual(lower ? says(key, name, label, { ...settings, ...lower }, cash, holdings) : says(key, name, label, settings, cash, [{ ...first, price: cent(first.price) }, ...rest]), Array(places).fill(true), `${why}：多一分`);
  }
});

test('投資風險｜還沒選國家的持股：合計剛好等於國家上限只是提一下，多一分才算警告', () => {
  const level = (/** @type {number} */ price) => buildSummary(/** @type {any} */ ({ settings: { usdTwd: 31.2, chinaCapPct: 20 }, accounts: [{ name: '活存', type: 'cash', class: '現金', balance: 3_967.29 }], holdings: [{ symbol: 'ZZZ', layer: 'satellite', currency: 'TWD', quantity: 1, avgCost: 1, price }], transactions: [], subscriptions: [] })).reminders.find(r => r.key === 'holding-no-country')?.level;
  assert.ok(700.11 / (700.11 + 3_967.29) * 100 > 15, '前提：直接除成百分比，剛好 15% 的會多一點點');
  assert.deepEqual([level(700.11), level(700.12)], ['info', 'warn']);
});

test('投資風險｜淨資產不是正數時不產生可操作的凍結名單', () => {
  const freeze = portfolioFreeze([{ symbol: 'TSLA', layer: 'stock', valueTwd: 100 }], { 台灣: 100 }, 100, 0, portfolioCaps({}));

  assert.equal(freeze.symbols.size, 0);
  assert.equal(freeze.regions.size, 0);
  assert.equal(freeze.equity, false);
});
