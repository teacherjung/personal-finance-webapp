// @ts-check
// 投資原則的純風險規則：前端凍結加碼與後端提醒共用同一組上限口徑，也共用「有沒有超過」的判斷。

import { addUp, overPct } from './money-math.js';
import { companyKey, companySymbols, isSingleCompany } from './portfolio-companies.js';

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
 * 超過上限的占比要印幾位小數：只印一位反而比上限小時（實際 5.04%、上限 5.03%，印成 5.0%），多印幾位，印到不比上限小為止。
 * 只給已經超過的用。最多 15 位：上限自己就打到小數十幾位時，除出來的百分比可能永遠比它小一點點，不停會整頁讀不到。
 * @param {number} pct @param {number} cap
 */
export function digitsOverCap(pct, cap) {
  let digits = 1;
  while (digits < 15 && Number(pct.toFixed(digits)) < cap) digits++;
  return digits;
}

/**
 * 個股部位依公司彙總；紀律顯示、凍結判斷、後端提醒與研究頁必須共用，不能讓拆單、或拆成兩個代號看起來各自安全。
 * 什麼算個股＝isSingleCompany（層是個股，或代號是登記過的單一公司）；同代號的另一家公司用 companyKey 分開。
 * id 用來認公司，name 是給人看的，兩個不可混用：代號是使用者打的字，打成「GOOGL＋GOOG」也不可以蓋掉真的那一家的合計。
 * id 固定用 companySymbols() 的第一個代號（純數字的排前面：台積電是 2330），不看手上有哪幾個：總覽拿它認「是不是同一則提醒」，多買一個代號不可以變成「已解除」。
 * @param {RiskHolding[]} rows
 * @returns {{ id: string, name: string, symbols: string[], held: [string, number][], value: number }[]} symbols＝全部代號，沒持有的也在內；held＝手上的代號各多少錢（賣光、還留著那一列的不算；每一個都沒有市值時全列，市值是 0）
 */
export function stockExposureByCompany(rows) {
  /** @type {Map<string, { symbols: string[], held: Map<string, number[]> }>} */
  const companies = new Map();
  for (const row of rows) {
    if (!isSingleCompany(row)) continue;
    const symbol = companyKey(row);
    if (!symbol) continue;
    const symbols = companySymbols(row), company = companies.get(symbols[0]) || { symbols, held: new Map() };
    company.held.set(symbol, [...company.held.get(symbol) || [], Number(row.valueTwd || 0)]);
    companies.set(symbols[0], company);
  }
  return [...companies].map(([id, { symbols, held }]) => {
    const all = [...held].map(([symbol, values]) => /** @type {[string, number]} */ ([symbol, addUp(values)]));
    const worth = all.filter(([, value]) => value), shown = new Map(worth.length ? worth : all);   // 每一個都沒有市值時照舊列出來，不然那一列沒有名字
    return { id, name: symbols.filter(symbol => shown.has(symbol)).join('＋'), symbols, held: [...shown], value: addUp([...held.values()].flat()) };
  });
}

/**
 * 算出前端「凍結加碼」名單。同代號不分大小寫合併，避免拆成多筆逃過單一個股上限；
 * 超標的公司連還沒買的那個代號一起放進名單，否則換個代號買同一家就不會問。
 * @param {RiskHolding[]} rows
 * @param {Record<string, number>} regionMap
 * @param {number} equityValue
 * @param {number} netWorth
 * @param {ReturnType<typeof portfolioCaps>} caps
 */
export function portfolioFreeze(rows, regionMap, equityValue, netWorth, caps) {
  const freeze = { symbols: new Set(), regions: new Set(), equity: isOverCap(equityValue, netWorth, caps.equity) };

  for (const { symbols, value } of stockExposureByCompany(rows)) {
    if (isOverCap(value, netWorth, caps.stock)) symbols.forEach(symbol => freeze.symbols.add(symbol));
  }

  for (const [region, value] of Object.entries(regionMap)) {
    if (region === '美國' || region === '其他') continue;
    const cap = region === '中國' ? caps.china : caps.country;
    if (isOverCap(value, netWorth, cap)) freeze.regions.add(region);
  }
  return freeze;
}
