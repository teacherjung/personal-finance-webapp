// @ts-check
// 投資頁「更新報價」與設定頁「立即更新」的純備料：整理 Yahoo 代號、匯率與逐筆寫回計畫，不碰 API 或 DOM。

import { roundRate } from './fx-rates.js';   // 四捨五入後仍是正數才寫回（丙）
const FX_QUOTE_SYMBOLS = ['TWD=X', 'GBPTWD=X', 'JPYTWD=X'];
/** 一次最多同時問幾個代號。/api/quotes 一個請求也只收這麼多，多的不問：兩邊都讀這個數字（lib/services/market-data.js）。 */
export const QUOTE_GROUP = 40;
/** 代號照 QUOTE_GROUP 分批。 @param {string[]} symbols @returns {string[][]} */
export const quoteGroups = symbols => Array.from({ length: Math.ceil(symbols.length / QUOTE_GROUP) }, (_, i) => symbols.slice(i * QUOTE_GROUP, (i + 1) * QUOTE_GROUP));

/** @typedef {{ id?: string, quoteSymbol?: string, currency?: string }} QuoteHolding */
/** @typedef {{ id?: string, quoteSymbol?: string }} QuoteWatch */
/** @typedef {{ price?: number|string|null, currency?: string }} Quote */

/**
 * @param {QuoteHolding[]} holdings
 * @param {QuoteWatch[]} watchlist
 */
export function portfolioQuoteSymbols(holdings, watchlist) {
  return /** @type {string[]} */ ([...new Set([
    ...holdings.map(holding => holding.quoteSymbol).filter(Boolean),
    ...watchlist.map(item => item.quoteSymbol).filter(Boolean),
    ...FX_QUOTE_SYMBOLS
  ])]);
}

/**
 * @param {QuoteHolding[]} holdings
 * @param {QuoteWatch[]} watchlist
 * @param {Record<string, Quote|undefined>} quotes
 */
export function portfolioQuoteWritePlan(holdings, watchlist, quotes) {
  /** @type {{ usdTwd?: number, fxTwd?: { GBP?: number, JPY?: number } }} */
  const fxBody = {};
  // 只有「四捨五入後仍是正數」才寫回（Codex #556 r3／r4）：壞值算成 NaN、有限大數乘 1000 溢位成 Infinity，
  // 寫進 JSON 都變 null → 現在 null 是合法的「清除」，會把好好的匯率清掉。
  const usd = roundRate(quotes['TWD=X']?.price, 1000), gbp = roundRate(quotes['GBPTWD=X']?.price, 1000), jpy = roundRate(quotes['JPYTWD=X']?.price, 10000);
  // 沒抓到的幣別整個不放：後端逐幣別合併 fxTwd（lib/repo.js 的 updateSettings），沒送的就留著存檔裡的值。拿畫面上的舊值補滿，會蓋掉別處在這中間存的新值（Codex #790 r1#2）。
  if (usd != null) fxBody.usdTwd = usd;
  if (gbp != null) fxBody.fxTwd = { GBP: gbp };
  if (jpy != null) fxBody.fxTwd = { ...fxBody.fxTwd, JPY: jpy };

  const holdingWrites = [];
  let skippedHoldings = 0;
  for (const holding of holdings) {
    const quote = holding.quoteSymbol && quotes[holding.quoteSymbol];
    if (!quote || quote.price == null) {
      if (holding.quoteSymbol) skippedHoldings++;
      continue;
    }
    // 缺幣別的舊持股預設 TWD，與投資估值及後端自動報價同口徑。
    if (quote.currency && quote.currency.toUpperCase() !== (holding.currency || 'TWD').toUpperCase()) {
      skippedHoldings++;
      continue;
    }
    holdingWrites.push({ id: holding.id, body: { price: Math.round(Number(quote.price) * 100) / 100 } });
  }

  const watchWrites = [];
  for (const item of watchlist) {
    const quote = item.quoteSymbol && quotes[item.quoteSymbol];
    if (!quote || quote.price == null) continue;
    watchWrites.push({ id: item.id, body: { lastPrice: Math.round(Number(quote.price) * 100) / 100 } });
  }

  return {
    fxBody,
    saveFx: Object.keys(fxBody).length > 0,   // 改看報價物件在不在的話，物件在、數值無效時會一邊說沒抓到、一邊又送出一次（#786 掃描第 1 條）
    fxFailed: [usd == null && '美元', gbp == null && '英鎊', jpy == null && '日圓'].filter(Boolean),   // 這次沒拿到、沒有放進 fxBody 的幣別
    holdingWrites,
    watchWrites,
    updatedHoldings: holdingWrites.length,
    skippedHoldings
  };
}
