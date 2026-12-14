// @ts-check
// 隱藏金額模式（功能候選 1-14）：遮罩開關、格式器出口、圖表數值軸遮罩。
// 誠實劃界：app.js 的 money／wan／moneyCur 在 node 裡 import 不進來（頂層碰 document），
// 那三個出口靠畫面巡檢（每頁開著隱藏模式掃一遍「數字＋元／萬／USD」）；本檔守零依賴模組與投資頁格式器。
import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { AMOUNT_MASK, amountsHidden, setAmountsHidden, maskAmount, installChartAmountMask } from '../public/modules/amount-privacy.js';
import { formatK, formatWan, formatPercent, formatPortfolioMoney } from '../public/modules/portfolio-format.js';

afterEach(() => { setAmountsHidden(false); });

test('沒有 localStorage 的環境預設是顯示金額', () => {
  assert.equal(amountsHidden(), false);
  assert.equal(maskAmount('1,234 元', '元'), '1,234 元');
});

test('開啟後 maskAmount 回遮罩，有單位就留單位', () => {
  assert.equal(setAmountsHidden(true), true);
  assert.equal(maskAmount('1,234 元', '元'), `${AMOUNT_MASK} 元`);
  assert.equal(maskAmount('−5.4 USD', 'USD'), `${AMOUNT_MASK} USD`);
  assert.equal(maskAmount('12'), AMOUNT_MASK);
  assert.equal(setAmountsHidden(false), false);
  assert.equal(maskAmount('1,234 元', '元'), '1,234 元');
});

test('開關會寫進 localStorage，關掉時移除', () => {
  /** @type {Map<string,string>} */ const store = new Map();
  const fake = { getItem: (/** @type {string} */ k) => store.get(k) ?? null, setItem: (/** @type {string} */ k, /** @type {string} */ v) => { store.set(k, v); }, removeItem: (/** @type {string} */ k) => { store.delete(k); } };
  const had = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  Object.defineProperty(globalThis, 'localStorage', { value: fake, configurable: true, writable: true });
  try {
    setAmountsHidden(true);
    assert.equal(store.get('pf_hideAmounts'), '1');
    setAmountsHidden(false);
    assert.equal(store.has('pf_hideAmounts'), false);
  } finally {
    if (had) Object.defineProperty(globalThis, 'localStorage', had);
    else delete (/** @type {any} */ (globalThis)).localStorage;
  }
});

test('localStorage 寫入丟錯時照樣切換', () => {
  const had = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  const broken = { setItem() { throw new Error('quota'); }, removeItem() { throw new Error('quota'); }, getItem() { return null; } };
  Object.defineProperty(globalThis, 'localStorage', { value: broken, configurable: true, writable: true });
  try {
    assert.equal(setAmountsHidden(true), true);
    assert.equal(amountsHidden(), true);
  } finally {
    if (had) Object.defineProperty(globalThis, 'localStorage', had);
    else delete (/** @type {any} */ (globalThis)).localStorage;
  }
});

test('投資頁格式器：金額遮、連負號一起遮；百分比不遮', () => {
  const opts = { viewCurrency: 'TWD', usdRate: 31 };
  assert.equal(formatPortfolioMoney(-1234567, opts), '−123 萬');
  setAmountsHidden(true);
  assert.equal(formatK(123456), AMOUNT_MASK);
  assert.equal(formatWan(123456), AMOUNT_MASK);
  assert.equal(formatPortfolioMoney(-1234567, opts), `${AMOUNT_MASK} 萬`);
  assert.equal(formatPortfolioMoney(310000, { viewCurrency: 'USD', usdRate: 31 }), `${AMOUNT_MASK} K USD`);
  assert.equal(formatPercent(12.34), '12.3%');
});

test('圖表遮罩：數值軸刻度字在隱藏時清空、顯示時不動', () => {
  /** @type {any} */ const Chart = { defaults: { scales: { linear: {}, logarithmic: {}, category: {} } } };
  installChartAmountMask(Chart);
  assert.equal(typeof Chart.defaults.scales.linear.afterTickToLabelConversion, 'function');
  assert.equal(typeof Chart.defaults.scales.logarithmic.afterTickToLabelConversion, 'function');
  assert.equal(Chart.defaults.scales.category.afterTickToLabelConversion, undefined);   // 類別軸（月份）不遮
  const scale = { ticks: [{ label: '100萬' }, { label: '200萬' }] };
  Chart.defaults.scales.linear.afterTickToLabelConversion(scale);
  assert.deepEqual(scale.ticks.map(t => t.label), ['100萬', '200萬']);
  setAmountsHidden(true);
  Chart.defaults.scales.linear.afterTickToLabelConversion(scale);
  assert.deepEqual(scale.ticks.map(t => t.label), ['', '']);
});

test('沒有 Chart（圖表庫沒載到）不會丟錯', () => {
  installChartAmountMask(undefined);
  installChartAmountMask({});
});
