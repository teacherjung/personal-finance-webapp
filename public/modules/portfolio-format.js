// @ts-check
// 投資頁共用數字格式：統一 K／萬／百分比與 NT／US 雙計價，不碰頁面狀態。
import { AMOUNT_MASK, amountsHidden, maskAmount } from './amount-privacy.js';   // 隱藏金額模式

/** @param {number} value */
export function formatK(value) {
  if (amountsHidden()) return AMOUNT_MASK;   // 呼叫端自己接單位（K USD）
  const scaled = value / 1000;
  return Math.abs(scaled) >= 10 ? Math.round(scaled).toLocaleString('en-US') : scaled.toFixed(1);
}

/** @param {number} value */
export function formatWan(value) {
  if (amountsHidden()) return AMOUNT_MASK;   // 呼叫端自己接單位（萬）
  const scaled = value / 10000;
  return Math.abs(scaled) >= 10 ? Math.round(scaled).toLocaleString('en-US') : scaled.toFixed(1);
}

/** @param {unknown} value @param {number} [digits] */
export function formatPercent(value, digits = 1) {
  return (Number(value) || 0).toFixed(digits) + '%';
}

/**
 * 把台幣金額依目前檢視模式顯示為「萬」或「K USD」。
 * @param {unknown} twd
 * @param {{ viewCurrency:string, usdRate:number }} options
 */
export function formatPortfolioMoney(twd, { viewCurrency, usdRate }) {
  const amount = Number(twd || 0);
  const sign = amount < 0 ? '−' : '';
  const value = Math.abs(amount);
  // 正負號一起遮（maskAmount）：「−」本身就說出是虧損
  return viewCurrency === 'USD'
    ? maskAmount(sign + formatK(value / usdRate) + ' K USD', 'K USD')
    : maskAmount(sign + formatWan(value) + ' 萬', '萬');
}
