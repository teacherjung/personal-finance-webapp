// @ts-check
// 投資組合頁的純資料模型：把 API 原始資料換算成畫面共用的台幣金額與資產分組。

import { resolveFxTable, fxFor, fxUsageTracker, holdingCost } from './portfolio-calculations.js';
import { compOf, regionSources, regionTotals } from './portfolio-exposure.js';
import { ibLeverage } from './ib-leverage.js';   // 融資槓桿的算法，前後端同一份
import { LIABILITY_TYPES, accountClass } from './accounts-model.js';   // 負債型帳戶白名單（缺匯率的負債要另計：方向最危險）；帳戶算在哪一類
import { addUp, cents } from './cents.js';   // 金額記到分：跟總覽的現金、黃金同一種加法

/** @typedef {{ symbol?: string, layer?: string, currency?: string, country?: string, price?: number|string, quantity?: number|string, avgCost?: number|string, cost?: number|string, source?: string }} ModelHolding */
/** @typedef {{ name?: string, type?: string, class?: string, currency?: string, balance?: number|string, ibCashCur?: string }} ModelAccount */
/** @typedef {{ usdTwd?: number|string, fxTwd?: Record<string, number|string>, ib?: import('../../lib/types.js').IbSettings }} ModelSettings */

/**
 * 建立投資頁會重複使用的金額模型。這裡只算資料，不碰 DOM、API 或 localStorage。
 * @param {ModelHolding[]} holdings
 * @param {ModelAccount[]|undefined} accounts
 * @param {ModelSettings} settings
 */
export function buildPortfolioModel(holdings, accounts, settings) {
  const table = resolveFxTable(settings);   // 與後端 derive 同一份實作（丙）：沒抓到的幣別已填預設值
  const fx = table.rates;
  const accountRows = accounts || [];
  const usage = fxUsageTracker();   // defaultFx／missingFx 與後端 computeAssets 同形狀；只登記真的有曝險的列
  const rows = holdings.map(h => {
    // 缺 currency 預設台幣，與後端 derive 的持股口徑一致；不支援的幣別＝市值／成本記 0 並帶 fxMissing（不進總數）；預設匯率照算。
    const f = fxFor(table, h.currency);
    if (Number(h.quantity || 0) !== 0) usage.note(f);   // 零股數不算曝險
    const rate = f.missing ? 0 : f.rate;
    const valueTwd = Number(h.price || 0) * Number(h.quantity || 0) * rate;
    const costTwd = holdingCost(h) * rate;
    return { ...h, valueTwd, costTwd, pnlTwd: valueTwd - costTwd, fxMissing: f.missing, fxSource: f.source };
  });
  const total = rows.reduce((sum, row) => sum + row.valueTwd, 0);
  const totalCost = rows.reduce((sum, row) => sum + row.costTwd, 0);
  const totalPnl = total - totalCost;

  const bondV = rows.filter(row => compOf(row).type === 'bond').reduce((sum, row) => sum + row.valueTwd, 0);
  const goldV = rows.filter(row => compOf(row).type === 'gold').reduce((sum, row) => sum + row.valueTwd, 0);
  const eqV = total - bondV - goldV;
  for (const account of accountRows) {
    const f = fxFor(table, account.currency); const bal = Number(account.balance || 0);
    if (bal !== 0) usage.note(f, LIABILITY_TYPES.has(account.type || '') || bal < 0);   // 零餘額不算曝險；負債另計
  }
  const accTwd = (account) => { const f = fxFor(table, account.currency); return f.missing ? 0 : cents(Number(account.balance || 0) * f.rate); };

  const { stock: ibValTwd, loan: loanTwd, net: netEquity, leverage, basis: ibBasis } = ibLeverage(settings, rows, accountRows, table);

  const stockRows = rows.filter(row => compOf(row).type === 'equity');
  const bondRows = rows.filter(row => compOf(row).type === 'bond');
  const goldRows = rows.filter(row => compOf(row).type === 'gold');
  // 負債不是現金也不是黃金：貸款帳戶存著「現金」、欠款又填成正數時，照樣不算。只在這裡排除，因為缺匯率的提醒、融資槓桿與幣別曝險要看整份帳戶。
  // 合計從同一份清單加，點開看到的明細才對得起來。
  const owned = accountRows.filter(account => Number(account.balance) > 0 && !LIABILITY_TYPES.has(account.type || ''))
    .map(account => ({ ...account, valueTwd: accTwd(account) }));
  const goldAccounts = owned.filter(account => accountClass(account) === '黃金');
  const cashAccounts = owned.filter(account => accountClass(account) === '現金');
  const goldAll = addUp([...goldRows, ...goldAccounts].map(each => each.valueTwd));
  const cashV = addUp(cashAccounts.map(account => account.valueTwd));
  const allBase = eqV + bondV + cashV + goldAll;

  const regions = regionSources(rows);

  return {
    fx,
    fxSources: table.sources,   // 各幣別是「抓到的」還是「預設值」（丙-2：台幣換算的標註用）
    rows,
    total,
    totalCost,
    totalPnl,
    bondV,
    goldV,
    eqV,
    ibValTwd,
    loanTwd,
    netEquity,
    leverage,
    ibBasis,
    goldAll,
    cashV,
    allBase,
    stockRows,
    bondRows,
    goldRows,
    cashAccounts,
    goldAccounts,
    regionSources: regions,
    regionMap: regionTotals(regions),
    defaultFx: usage.defaultFx(),
    missingFx: usage.missingFx()
  };
}
