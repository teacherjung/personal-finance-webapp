// @ts-check
// 投資原則的純風險規則：前端凍結加碼與後端提醒共用同一組上限口徑，也共用「有沒有超過」的判斷。

import { addUp, overPct } from './money-math.js';
import { companyKey, isSingleCompany } from './portfolio-companies.js';

/** @typedef {{ ibConcentrationPct?: number|string, equityCapPct?: number|string, countryCapPct?: number|string, chinaCapPct?: number|string, levCapPct?: number|string, ibMaintenancePct?: number|string }} RiskSettings */
/** @typedef {{ symbol?: string, layer?: string, currency?: string, valueTwd?: number|string }} RiskHolding */

/**
 * 解析投資原則上限。使用 nullish fallback，讓使用者明確設定的 0 保持為 0。
 * @param {RiskSettings} settings
 */
export function portfolioCaps(settings) {
  return {
    stock: Number(settings.ibConcentrationPct ?? 5),
    equity: Number(settings.equityCapPct ?? 90),
    country: Number(settings.countryCapPct ?? 15),
    china: Number(settings.chinaCapPct ?? settings.countryCapPct ?? 15),
    lev: Number(settings.levCapPct ?? 1.3),
    maint: Number(settings.ibMaintenancePct ?? 25)
  };
}

/** 這筆錢有沒有超過淨資產的 cap%；剛好等於不算超過，上限 0 時有一點點就算。 @param {number} value @param {number} netWorth @param {number} cap 佔淨資產的 % */
export const isOverCap = (value, netWorth, cap) => netWorth > 0 && overPct(value, netWorth, cap);

/**
 * 個股部位依標準化代號彙總；紀律顯示、凍結判斷與後端提醒必須共用，不能讓拆單看起來各自安全。
 * 什麼算個股＝isSingleCompany（層是個股，或代號是登記過的單一公司）；同代號的另一家公司用 companyKey 分開。
 * @param {RiskHolding[]} rows
 */
export function stockExposureBySymbol(rows) {
  /** @type {Record<string, number[]>} */
  const values = Object.create(null);
  for (const row of rows) {
    if (!isSingleCompany(row)) continue;
    const symbol = companyKey(row);
    if (!symbol) continue;
    (values[symbol] ??= []).push(Number(row.valueTwd || 0));
  }
  /** @type {Record<string, number>} */
  const totals = Object.create(null);
  for (const symbol of Object.keys(values)) totals[symbol] = addUp(values[symbol]);
  return totals;
}

/**
 * 算出前端「凍結加碼」名單。同代號不分大小寫合併，避免拆成多筆逃過單一個股上限。
 * @param {RiskHolding[]} rows
 * @param {Record<string, number>} regionMap
 * @param {number} equityValue
 * @param {number} netWorth
 * @param {ReturnType<typeof portfolioCaps>} caps
 */
export function portfolioFreeze(rows, regionMap, equityValue, netWorth, caps) {
  const freeze = { symbols: new Set(), regions: new Set(), equity: false };
  if (!(netWorth > 0)) return freeze;

  for (const [symbol, value] of Object.entries(stockExposureBySymbol(rows))) {
    if (isOverCap(value, netWorth, caps.stock)) freeze.symbols.add(symbol);
  }

  for (const [region, value] of Object.entries(regionMap)) {
    if (region === '美國' || region === '其他') continue;
    const cap = region === '中國' ? caps.china : caps.country;
    if (isOverCap(value, netWorth, cap)) freeze.regions.add(region);
  }
  freeze.equity = isOverCap(equityValue, netWorth, caps.equity);
  return freeze;
}
