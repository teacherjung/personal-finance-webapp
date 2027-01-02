import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  capeFormModel,
  fxBandsFormModel,
  holdingFormModel,
  holdingSubmission,
  signalsFormModel,
  watchFormModel
} from '../public/modules/portfolio-forms.js';
import { portfolioCaps, portfolioFreeze } from '../public/modules/portfolio-risk.js';

const LAYERS = { core: { label: '核心' }, stock: { label: '個股' } };
const ORDER = ['core', 'stock'];

test('投資表單｜新增持股保留 USD 與核心預設，欄位沿用分層和四種幣別', () => {
  const form = holdingFormModel(null, LAYERS, ORDER);
  assert.equal(form.title, '新增持股');
  assert.deepEqual(form.values, { currency: 'USD', layer: 'core' });
  assert.deepEqual(form.fields.find(field => field.key === 'layer').options, [
    { value: 'core', label: '核心' },
    { value: 'stock', label: '個股' }
  ]);
  assert.deepEqual(form.fields.find(field => field.key === 'currency').options, ['USD', 'TWD', 'GBP', 'JPY']);
});

test('投資表單｜舊持股缺均價時由成本除股數帶回，已有均價則四捨五入兩位', () => {
  assert.equal(holdingFormModel({ quantity: 3, cost: 100 }, LAYERS, ORDER).values.avgCost, 33.33);
  assert.equal(holdingFormModel({ quantity: 3, cost: 100, avgCost: 9.876 }, LAYERS, ORDER).values.avgCost, 9.88);
  assert.equal(holdingFormModel({ quantity: 0, cost: 100 }, LAYERS, ORDER).values.avgCost, '');
});

test('投資表單｜持股送出統一價格精度並重算成本，不改動原始表單資料', () => {
  const data = { symbol: ' cspx ', layer: 'core', quantity: 3, avgCost: 10.126, price: 12.345 };
  const result = holdingSubmission(null, data, { symbols: new Set(), regions: new Set(), equity: false });
  assert.equal(result.symbol, 'CSPX');
  assert.deepEqual(result.body, { ...data, symbol: 'CSPX', avgCost: 10.13, price: 12.35, cost: 30.39 });
  assert.equal(data.cost, undefined);
});

test('投資表單｜編輯時現價沒動就不送：背景可能已經抓到新的，把打開表單那一刻的舊價送回去會蓋掉它', () => {
  const none = { symbols: new Set(), regions: new Set(), equity: false }, price = (/** @type {any} */ opened, /** @type {any} */ typed) => holdingSubmission({ symbol: 'CSPX', layer: 'core', quantity: 7, price: opened }, { symbol: 'CSPX', layer: 'core', quantity: 7, price: typed }, none).body;
  for (const [opened, typed] of [[77, '77'], [77.004, 77.004], [undefined, ''], [null, '']]) assert.equal('price' in price(opened, typed), false, `${opened} → ${JSON.stringify(typed)}`);
  for (const [opened, typed, sent] of [[77, '70', 70], [undefined, 77, 77], [77, '', 0]]) assert.equal(price(opened, typed).price, sent, `${opened} → ${JSON.stringify(typed)}`);
  assert.equal(holdingSubmission(null, { symbol: 'CSPX', layer: 'core', quantity: '7', price: '' }, none).body.price, 0, '新增的照送：沒有原來的價可以比');
});

test('投資表單｜只有加碼才列凍結原因，且依單一個股、區域、股票總曝險排序', () => {
  const freeze = { symbols: new Set(['AAPL']), regions: new Set(['美國']), equity: true };
  const added = holdingSubmission({ symbol: 'AAPL', layer: 'stock', quantity: 1 }, { symbol: 'aapl', layer: 'stock', quantity: 2 }, freeze);
  assert.deepEqual(added.freezeReasons, ['單一個股上限', '美國上限', '股票總曝險上限']);

  const bought = holdingSubmission(null, { symbol: 'aapl', layer: 'stock', quantity: 1 }, freeze);
  assert.deepEqual(bought.freezeReasons, ['單一個股上限', '美國上限', '股票總曝險上限'], '新增的一檔也要問');

  const reduced = holdingSubmission({ symbol: 'AAPL', layer: 'stock', quantity: 2 }, { symbol: 'aapl', layer: 'stock', quantity: 1 }, freeze);
  assert.deepEqual(reduced.freezeReasons, []);
});

test('投資表單｜股數不變但改成已凍結標的仍要警告，不能靠換代號繞過上限', () => {
  const freeze = { symbols: new Set(['AAPL']), regions: new Set(['美國']), equity: true };
  const changed = holdingSubmission(
    { symbol: 'GOOGL', layer: 'stock', quantity: 2 },
    { symbol: ' aapl ', layer: 'stock', quantity: 2 },
    freeze
  );

  assert.equal(changed.body.symbol, 'AAPL');
  assert.deepEqual(changed.freezeReasons, ['單一個股上限', '美國上限', '股票總曝險上限']);
});

/** 三種上限都凍結時，把一筆持股改成 change，會問哪幾條。 @param {any} from @param {any} change */
const asked = (from, change) => {
  const holding = { currency: 'USD', quantity: 2, country: '', ...from };
  return holdingSubmission(holding, { ...holding, ...change }, { symbols: new Set(['AAPL', 'ZZZ', 'VWRA', 'GOOG', 'GOOGL']), regions: new Set(['英國', '丹麥']), equity: true }).freezeReasons;
};

test('投資表單｜同一檔沒有多買：只問這次才算進去的上限，原本就算在裡面的不重問', () => {
  const uk = { symbol: 'ZZZ', layer: 'stock', country: '英國' };
  assert.deepEqual(asked({ symbol: 'ZZZ', layer: 'satellite', country: '美國' }, { layer: 'stock' }), ['單一個股上限'], '股數不變、改進個股層：這次才算個股');
  assert.deepEqual(asked({ symbol: 'ZZZ', layer: 'satellite', country: '美國' }, { layer: 'stock', quantity: 1 }), ['單一個股上限'], '順便賣掉一些，還是這次才算個股');
  assert.deepEqual(asked({ symbol: 'AAPL', layer: 'core' }, { layer: 'stock' }), [], '名單上的公司放哪一層本來就都算');
  assert.deepEqual(asked({ symbol: 'VWRA', layer: 'stock' }, { layer: 'satellite' }), [], 'ETF 改回正確的層');
  assert.deepEqual(asked(uk, { country: '加拿大' }), [], '更正成沒凍結的國家');
  assert.deepEqual(asked(uk, { country: '丹麥' }), ['丹麥上限'], '改成另一個凍結的國家：只問那一國');
  assert.deepEqual(asked({ symbol: 'ZZZ', layer: 'bond' }, { layer: 'satellite' }), ['股票總曝險上限'], '這次才算股票');
  assert.deepEqual(asked(uk, {}), [], '原封不動再存一次');
  assert.deepEqual(asked(uk, { quantity: 3 }), ['單一個股上限', '英國上限', '股票總曝險上限'], '對照：多買就全部要問');
  assert.deepEqual(asked({ symbol: 'ZZZ', layer: 'satellite', country: '美國' }, { layer: 'stock', quantity: 0 }), [], '賣光了，沒有部位可以算進去');
});

test('投資表單｜原本沒選國家：只補國家不問；同時還改了層，兩件事都要問', () => {
  const blank = { symbol: 'ZZZ', layer: 'satellite' };
  assert.deepEqual(asked(blank, { country: '英國' }), [], '只是補分類');
  assert.deepEqual(asked(blank, { country: '英國', layer: 'stock' }), ['單一個股上限', '英國上限']);
  assert.deepEqual(asked(blank, { country: '英國', layer: 'core' }), ['英國上限']);
  assert.deepEqual(asked(blank, { country: '英國', quantity: 3 }), ['英國上限', '股票總曝險上限'], '多買');
  assert.deepEqual(asked({ ...blank, symbol: 'YYY' }, { symbol: 'ZZZ', country: '英國' }), ['英國上限', '股票總曝險上限'], '換了代號');
});

test('投資表單｜換了代號就是另一檔：同一家公司的另一個代號、撞名的另一家，都全部要問', () => {
  assert.deepEqual(asked({ symbol: 'GOOG', layer: 'stock' }, { symbol: 'GOOGL' }), ['單一個股上限', '股票總曝險上限']);
  assert.deepEqual(asked({ symbol: 'AAPL', layer: 'core' }, { symbol: 'ZZZ', layer: 'satellite', country: '英國' }), ['英國上限', '股票總曝險上限']);
  assert.deepEqual(asked({ symbol: 'COST', layer: 'stock' }, { currency: 'GBP', country: '英國' }), ['英國上限', '股票總曝險上限'], '只改幣別，變成倫敦的那一家');
});

test('投資表單｜剛好等於上限不問；多一分錢就問，改成已經超過的那一檔也問；第一次補國家不問', () => {
  /** 淨資產 100 元：TSLA 7 元、英國 14 元、股票總曝險 55 元，各自剛好等於上限；extra＝每一種再多幾元。 @param {number} extra */
  const freeze = (extra) => portfolioFreeze([{ symbol: 'TSLA', layer: 'stock', valueTwd: 7 + extra }], { 英國: 14 + extra }, 55 + extra, 100, portfolioCaps({ ibConcentrationPct: 7, countryCapPct: 14, equityCapPct: 55 }));
  const reasons = (/** @type {number} */ extra, /** @type {any} */ holding, /** @type {any} */ change) => holdingSubmission(holding, { ...holding, ...change }, freeze(extra)).freezeReasons;
  const tsla = { symbol: 'TSLA', layer: 'stock', currency: 'USD', quantity: 1 }, uk = { symbol: 'ZZZ', layer: 'core', currency: 'USD', quantity: 1, country: '英國' };
  assert.deepEqual([reasons(0, tsla, { quantity: 2 }), reasons(0, uk, { quantity: 2 })], [[], []]);
  assert.deepEqual([reasons(0.01, tsla, { quantity: 2 }), reasons(0.01, uk, { quantity: 2 })], [['單一個股上限', '股票總曝險上限'], ['英國上限', '股票總曝險上限']]);
  assert.deepEqual([reasons(0, uk, { symbol: 'TSLA' }), reasons(0.01, uk, { symbol: 'TSLA' })], [[], ['單一個股上限', '股票總曝險上限']], '股數沒變、改成那一檔');
  assert.deepEqual(reasons(0.01, { ...uk, country: '' }, { country: '英國' }), [], '第一次補國家');
});

test('投資表單｜願望清單、估值、CAPE 與休眠匯率表單保留原預設', () => {
  assert.deepEqual(watchFormModel(null).values, { currency: 'USD' });
  assert.equal(watchFormModel({ symbol: 'QQQM' }).title, '編輯願望清單');
  assert.deepEqual(signalsFormModel({ signals: { china: 12 } }).values, { china: 12 });
  assert.deepEqual(capeFormModel({ capeManual: 31 }).values, { capeManual: 31 });
  assert.deepEqual(fxBandsFormModel({}).values, { fxLow: 28, fxHigh: 32 });
});
