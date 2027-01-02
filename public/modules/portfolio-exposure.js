// @ts-check
// 投資組合的曝險資料與純計算：不碰 DOM、API 或頁面狀態。

import { normalizePortfolioSymbol } from './portfolio-symbol.js';
import { COMPANY_REGION, MULTI_COUNTRY, companyKey, compositionOutsideTable, knownCompany, needsCountry } from './portfolio-companies.js';
import { LIABILITY_TYPES } from './accounts-model.js';   // 負債型帳戶白名單的單一真相（見下方 fxExposure 上面那段）
import { addUp, tidy } from './money-math.js';

/** @typedef {{ type: 'equity'|'bond'|'gold', regions: Record<string, number> }} Composition */
/** @typedef {{ id?: string, symbol?: string, layer?: string, currency?: string, country?: string, valueTwd: number }} ExposureRow */
/** @typedef {{ v: number, src: Record<string, number> }} CompanyExposure */
/** @typedef {{ v: number, src: Record<string, number> }} RegionExposure */
/** @typedef {{ name?: string, type?: string, currency?: string, balance?: number }} ExposureAccount */
/** holdings／accounts＝這個幣別是哪幾檔、哪幾個帳戶帶來的。 @typedef {{ stockTwd: number, bondTwd: number, goldTwd: number, cashTwd: number, netTwd: number, holdings: Record<string, number>, accounts: [string, number][] }} CurrencyExposure */

// ETF 成分穿透（近似權重）。比重怎麼填、來源怎麼挑＝docs/contracts/investment-sec.md「新增 ETF 持股」。
// 與 lib/derive.js 的同名複本是刻意同步點。
// ⚠️ 這裡原本寫「前後端無法直接共用 runtime 模組」——那句是錯的（#409 r8 改口）：
//    後端**可以**單向 import 前端純模組，`lib/derive.js` 現在就 import 了 categories.js／
//    portfolio-risk.js／portfolio-symbol.js 三支。真正的現況是「這兩份表還沒收斂」，
//    收斂要動後端計算的資料流，不在本支範圍；本支只把**前端自己的複本**收成一份
//    （負債白名單，見下方）。兩份表不可走散由 test/exposure-sync-integrity.test.js 守。
/** @type {Record<string, Composition>} */
export const COMPOSITION = {
  CSPX: { type: 'equity', regions: { 美國: 1 } },
  VUAA: { type: 'equity', regions: { 美國: 1 } },
  VUSA: { type: 'equity', regions: { 美國: 1 } },
  SPY: { type: 'equity', regions: { 美國: 1 } },
  VOO: { type: 'equity', regions: { 美國: 1 } },
  IVV: { type: 'equity', regions: { 美國: 1 } },
  '00646': { type: 'equity', regions: { 美國: 1 } },
  QQQM: { type: 'equity', regions: { 美國: 0.947, 英國: 0.017, 荷蘭: 0.013, 加拿大: 0.011, 其他: 0.012 } },
  QQQ: { type: 'equity', regions: { 美國: 0.947, 英國: 0.017, 荷蘭: 0.013, 加拿大: 0.011, 其他: 0.012 } },
  XNAS: { type: 'equity', regions: { 美國: 0.947, 英國: 0.017, 荷蘭: 0.013, 加拿大: 0.011, 其他: 0.012 } },
  CNDX: { type: 'equity', regions: { 美國: 0.947, 英國: 0.017, 荷蘭: 0.013, 加拿大: 0.011, 其他: 0.012 } },
  SMH: { type: 'equity', regions: { 美國: 0.711, 台灣: 0.106, 荷蘭: 0.093, 韓國: 0.085, 瑞士: 0.005 } },
  VWRA: { type: 'equity', regions: { 美國: 0.629, 日本: 0.059, 英國: 0.033, 台灣: 0.031, 加拿大: 0.031, 中國: 0.023, 瑞士: 0.021, 韓國: 0.021, 法國: 0.02, 印度: 0.018, 德國: 0.018, 澳洲: 0.016, 荷蘭: 0.01, 其他: 0.07 } },
  VT: { type: 'equity', regions: { 美國: 0.624, 日本: 0.06, 台灣: 0.035, 英國: 0.031, 加拿大: 0.03, 中國: 0.026, 韓國: 0.025, 瑞士: 0.018, 法國: 0.018, 德國: 0.017, 其他: 0.116 } },
  IWDA: { type: 'equity', regions: { 美國: 0.729, 日本: 0.057, 英國: 0.035, 加拿大: 0.034, 瑞士: 0.024, 德國: 0.02, 法國: 0.02, 澳洲: 0.015, 荷蘭: 0.013, 其他: 0.053 } },
  SWDA: { type: 'equity', regions: { 美國: 0.729, 日本: 0.057, 英國: 0.035, 加拿大: 0.034, 瑞士: 0.024, 德國: 0.02, 法國: 0.02, 澳洲: 0.015, 荷蘭: 0.013, 其他: 0.053 } },
  XUSE: { type: 'equity', regions: { 日本: 0.211, 英國: 0.128, 加拿大: 0.128, 瑞士: 0.085, 法國: 0.081, 德國: 0.077, 澳洲: 0.058, 荷蘭: 0.05, 其他: 0.182 } },
  EXUS: { type: 'equity', regions: { 日本: 0.211, 英國: 0.128, 加拿大: 0.128, 瑞士: 0.085, 法國: 0.081, 德國: 0.077, 澳洲: 0.058, 荷蘭: 0.05, 其他: 0.182 } },
  VXUS: { type: 'equity', regions: { 日本: 0.161, 台灣: 0.093, 英國: 0.081, 加拿大: 0.079, 中國: 0.069, 韓國: 0.067, 瑞士: 0.048, 法國: 0.048, 德國: 0.046, 印度: 0.043, 其他: 0.265 } },
  VEA: { type: 'equity', regions: { 日本: 0.219, 英國: 0.111, 加拿大: 0.108, 韓國: 0.092, 瑞士: 0.066, 法國: 0.066, 德國: 0.062, 澳洲: 0.056, 荷蘭: 0.04, 其他: 0.18 } },
  EIMI: { type: 'equity', regions: { 台灣: 0.267, 中國: 0.189, 韓國: 0.177, 印度: 0.151, 其他: 0.216 } },
  IEMG: { type: 'equity', regions: { 台灣: 0.267, 中國: 0.189, 韓國: 0.177, 印度: 0.151, 其他: 0.216 } },
  VWO: { type: 'equity', regions: { 台灣: 0.351, 中國: 0.26, 印度: 0.16, 其他: 0.229 } },
  ICHN: { type: 'equity', regions: { 中國: 1 } },
  KWEB: { type: 'equity', regions: { 中國: 1 } },
  MCHI: { type: 'equity', regions: { 中國: 1 } },
  FLXC: { type: 'equity', regions: { 中國: 1 } },
  CSKR: { type: 'equity', regions: { 韓國: 1 } },
  EWY: { type: 'equity', regions: { 韓國: 1 } },
  SJPA: { type: 'equity', regions: { 日本: 1 } },
  VJPA: { type: 'equity', regions: { 日本: 1 } },
  EWJ: { type: 'equity', regions: { 日本: 1 } },
  '0050': { type: 'equity', regions: { 台灣: 1 } },
  '006208': { type: 'equity', regions: { 台灣: 1 } },
  GOOGL: { type: 'equity', regions: { 美國: 1 } },
  GOOG: { type: 'equity', regions: { 美國: 1 } },
  AAPL: { type: 'equity', regions: { 美國: 1 } },
  TSLA: { type: 'equity', regions: { 美國: 1 } },
  SPACEX: { type: 'equity', regions: { 美國: 1 } },
  SPCX: { type: 'equity', regions: { 美國: 1 } },
  SMSN: { type: 'equity', regions: { 韓國: 1 } },
  SGLD: { type: 'gold', regions: {} },
  GLD: { type: 'gold', regions: {} },
  IAU: { type: 'gold', regions: {} },
  '00719B': { type: 'bond', regions: {} },
  '00720B': { type: 'bond', regions: {} }
};

/** 上表的國家比重是哪一天的（說明視窗會顯示）。 @type {Record<string, string>} */
export const COMPOSITION_AS_OF = Object.fromEntries(Object.entries({
  '2026-09-30': ['VT', 'VXUS', 'VEA', 'VWO'],
  '2026-10-30': ['CSPX', 'VUAA', 'VUSA', 'SPY', 'VOO', 'IVV', '00646', 'QQQM', 'QQQ', 'XNAS', 'CNDX', 'ICHN', 'KWEB', 'MCHI', 'FLXC', 'CSKR', 'EWY', 'SJPA', 'VJPA', 'EWJ'],
  '2026-10-31': ['SMH', 'XUSE', 'EXUS'],
  '2026-11-30': ['VWRA', 'IWDA', 'SWDA', 'EIMI', 'IEMG'],
  '2026-12-18': ['0050', '006208']
}).flatMap(([date, symbols]) => symbols.map(symbol => [symbol, date])));

/** @typedef {{ asOf: string, regions: Record<string, number>, source: string }} UpdatedWeights */
/** 不用內建表的那幾檔（GET /summary 的 etfWeights.updated；source 是 sec＝自動更新的）。要不要換由伺服器決定，這裡照用。 @type {Record<string, UpdatedWeights>} */
let updatedWeights = {};
/** @param {Record<string, UpdatedWeights>|undefined} updated */
export function useUpdatedWeights(updated) { updatedWeights = updated || {}; }
const updatedFor = (/** @type {string} */ symbol) => Object.hasOwn(updatedWeights, symbol) ? updatedWeights[symbol] : null;

/** ETF/持股 → 成分（型別、區域穿透）；表上沒有的走個股名單與使用者選的國家。 @param {{symbol?: string, layer?: string, currency?: string, country?: string}} h @returns {Composition} */
export function compOf(h) {
  const symbol = normalizePortfolioSymbol(h.symbol);
  const known = COMPOSITION[symbol], updated = updatedFor(symbol);
  return known && updated ? { type: known.type, regions: updated.regions } : known || compositionOutsideTable(h);
}

/**
 * 同一個代號其實有兩檔不同的基金、這裡又分不出是哪一檔時，畫面要講明用的是哪一檔的比重。
 * SMH 用倫敦那檔：它放在有上限的國家比較多，上限寧可多算；美國掛牌那檔的美國比重約高一成。
 * @type {Record<string, string>}
 */
export const SAME_CODE_NOTE = { SMH: '倫敦掛牌那檔' };

/** 一檔怎麼拆成國家的文字：比重由大到小、「其他」放最後；只有一國就只寫國名。 @param {Record<string, number>} regions */
export function splitText(regions) {
  const weights = Object.entries(regions).sort((a, b) => Number(a[0] === MULTI_COUNTRY) - Number(b[0] === MULTI_COUNTRY) || b[1] - a[1]);
  return weights.length === 1 ? weights[0][0] : weights.map(([region, weight]) => `${region} ${Math.round(weight * 1000) / 10}%`).join('、');
}

/**
 * 持有的股票 ETF 各自怎麼拆成國家、資料是哪一天的（說明視窗用；單一公司與認不得的不列）。
 * @param {ExposureRow[]} rows @returns {{ symbol: string, note: string, split: string, asOf: string, fromSec: boolean }[]}
 */
export function heldEtfSplits(rows) {
  const symbols = new Set(rows.filter(row => row.valueTwd && !knownCompany(row)).map(row => normalizePortfolioSymbol(row.symbol)));
  return [...symbols].filter(symbol => Object.hasOwn(COMPOSITION, symbol) && COMPOSITION[symbol].type === 'equity').sort()
    .map(symbol => ({ symbol, note: SAME_CODE_NOTE[symbol] || '', split: splitText(compOf({ symbol }).regions),
      asOf: updatedFor(symbol)?.asOf || COMPOSITION_AS_OF[symbol] || '', fromSec: updatedFor(symbol)?.source === 'sec' }));
}

/** 還沒選國家的持股（零市值不列）。 @param {ExposureRow[]} rows */
export const unclassifiedRows = (rows) => rows.filter(row => row.valueTwd > 0 && needsCountry(row, COMPOSITION));

// ETF 內含公司穿透（各 ETF 前十大成分的近似權重，同一家公司的兩種股份合併算）。
// 追蹤同一個指數的共用一份。「美國以外」的世界型刻意不列：成分極分散，僅做區域穿透。
const SP500 = { 蘋果: 0.077, 輝達: 0.054, 微軟: 0.052, Alphabet: 0.047, 亞馬遜: 0.041, 博通: 0.03, Meta: 0.025, 禮來: 0.017, 特斯拉: 0.017 };   // 2026-12-17
const NASDAQ100 = { 蘋果: 0.081, 輝達: 0.056, 微軟: 0.055, Alphabet: 0.053, 亞馬遜: 0.047, 美光: 0.045, 超微: 0.038, Meta: 0.035, 特斯拉: 0.033, 博通: 0.031 };   // 2026-12-17
const TAIWAN50 = { 台積電: 0.597, 聯發科: 0.061, 鴻海: 0.031, 台達電: 0.023, 日月光: 0.02, 台光電: 0.013, 富邦金: 0.012, 聯電: 0.012, 南亞: 0.011, 中信金: 0.011 };   // 2026-12-18
const MSCI_WORLD = { 蘋果: 0.056, 輝達: 0.052, 微軟: 0.041, Alphabet: 0.033, 亞馬遜: 0.026, 博通: 0.016, Meta: 0.015, 特斯拉: 0.013, 禮來: 0.013 };   // 2026-10-30
/** @type {Record<string, Record<string, number>>} */
const COMPANY_WEIGHTS = {
  CSPX: SP500, VUAA: SP500, VUSA: SP500, SPY: SP500, VOO: SP500, IVV: SP500, '00646': SP500,
  QQQM: NASDAQ100, QQQ: NASDAQ100, XNAS: NASDAQ100, CNDX: NASDAQ100,
  '0050': TAIWAN50, '006208': TAIWAN50,
  VWRA: { 蘋果: 0.047, 輝達: 0.046, 微軟: 0.037, Alphabet: 0.028, 亞馬遜: 0.022, 台積電: 0.017, 博通: 0.014, Meta: 0.013, 特斯拉: 0.011 },   // 2026-10-31
  VT: { 蘋果: 0.046, 微軟: 0.032, 輝達: 0.032, Alphabet: 0.028, 亞馬遜: 0.022, 台積電: 0.015, 博通: 0.013, Meta: 0.012, 特斯拉: 0.011 },   // 2026-11-30
  IWDA: MSCI_WORLD, SWDA: MSCI_WORLD,
  SMH: { 超微: 0.108, 台積電: 0.106, 輝達: 0.104, 博通: 0.101, 美光: 0.098, 艾司摩爾: 0.086, SK海力士: 0.085, 英特爾: 0.044, 應用材料: 0.04, 科林研發: 0.038 },   // 2026-10-30
  EIMI: { 台積電: 0.139, 三星電子: 0.069, SK海力士: 0.046, 騰訊: 0.023, 阿里巴巴: 0.016, 聯發科: 0.014, 建設銀行: 0.009, 鴻海: 0.007, HDFC銀行: 0.006 },   // 2026-10-30
  IEMG: { 台積電: 0.128, 三星電子: 0.059, SK海力士: 0.042, 騰訊: 0.023, 阿里巴巴: 0.016, 聯發科: 0.013, HDFC銀行: 0.009, 建設銀行: 0.009, ICICI銀行: 0.008 },   // 2026-12-16
  VWO: { 台積電: 0.149, 騰訊: 0.025, 阿里巴巴: 0.019, 聯發科: 0.016, 建設銀行: 0.01, HDFC銀行: 0.01, 信實工業: 0.009, ICICI銀行: 0.009 },   // 2026-11-30
  KWEB: { 騰訊: 0.099, 阿里巴巴: 0.088, 拼多多: 0.08, 美團: 0.072, 網易: 0.062, 京東: 0.04, 貝殼: 0.04, 快手: 0.04, 攜程: 0.04, 百度: 0.039 },   // 2026-12-15
  ICHN: { 騰訊: 0.132, 阿里巴巴: 0.092, 建設銀行: 0.049, 工商銀行: 0.029, 小米: 0.025, 中國銀行: 0.023, 美團: 0.02, 拼多多: 0.018, 網易: 0.018, 中國平安: 0.017 },   // 2026-10-30
  MCHI: { 騰訊: 0.125, 阿里巴巴: 0.085, 建設銀行: 0.049, 工商銀行: 0.029, 小米: 0.025, 中國銀行: 0.023, 美團: 0.021, 拼多多: 0.019, 中國平安: 0.018, 網易: 0.018 },   // 2026-12-16
  FLXC: { 騰訊: 0.127, 阿里巴巴: 0.097, 建設銀行: 0.046, 工商銀行: 0.031, 拼多多: 0.025, 小米: 0.024, 中國銀行: 0.021, 美團: 0.021, 網易: 0.018, 中國平安: 0.015 },   // 2026-10-27
  SJPA: { 三菱UFJ: 0.036, 豐田: 0.029, 愛德萬測試: 0.025, 瑞可利: 0.025, 三井住友金融: 0.023, Sony: 0.023, 日立: 0.022, 東京威力科創: 0.021, 瑞穗金融: 0.018, 軟銀集團: 0.016 },   // 2026-10-30
  VJPA: { 三菱UFJ: 0.038, 豐田: 0.033, 瑞可利: 0.026, 愛德萬測試: 0.026, Sony: 0.024, 三井住友金融: 0.024, 日立: 0.023, 東京威力科創: 0.021, 瑞穗金融: 0.019, 軟銀集團: 0.017 },   // 2026-10-31
  EWJ: { 豐田: 0.042, 三菱UFJ: 0.042, 日立: 0.032, Sony: 0.031, 瑞可利: 0.03, 三井住友金融: 0.027, 愛德萬測試: 0.025, 東京威力科創: 0.024, 瑞穗金融: 0.022, 三菱商事: 0.02 },   // 2026-12-16
  CSKR: { 三星電子: 0.317, SK海力士: 0.171, 'SK Square': 0.042, 三星電機: 0.034, KB金融: 0.026, 現代汽車: 0.019, 新韓金融: 0.019, 三星SDI: 0.017, 韓亞金融: 0.016 },   // 2026-10-30
  EWY: { SK海力士: 0.23, 三星電子: 0.2, 'SK Square': 0.026, 三星電機: 0.024, KB金融: 0.021, Celltrion: 0.017, 新韓金融: 0.016, 現代汽車: 0.016, 三星SDI: 0.015 }   // 2026-12-16
};

/**
 * 每一國的金額，連同是哪幾檔持股帶來的。src 用 null 原型：代號是使用者打的字。
 * @param {ExposureRow[]} rows @returns {Record<string, RegionExposure>}
 */
export function regionSources(rows) {
  /** @type {Record<string, RegionExposure>} */
  const regions = Object.create(null);
  for (const row of rows) {
    const composition = compOf(row);
    if (composition.type !== 'equity') continue;
    const symbol = companyKey(row);
    for (const [region, weight] of Object.entries(composition.regions)) {
      const item = regions[region] = regions[region] || { v: 0, src: Object.create(null) };
      item.v += row.valueTwd * weight;
      item.src[symbol] = (item.src[symbol] || 0) + row.valueTwd * weight;
    }
  }
  return regions;
}

/** @param {Record<string, RegionExposure>} sources @returns {Record<string, number>} */
export const regionTotals = (sources) => Object.fromEntries(Object.entries(sources).map(([region, item]) => [region, item.v]));
/** @param {ExposureRow[]} rows @returns {Record<string, number>} */
export const regionExposure = (rows) => regionTotals(regionSources(rows));

/** 每一堆各自加起來；收齊了才一次加完，先加後加才會是同一個數字。 @param {Record<string, number[]>} values @returns {Record<string, number>} */
function addUpEach(values) {
  const sums = Object.create(null);
  for (const key of Object.keys(values)) sums[key] = addUp(values[key]);
  return sums;
}

/** 股票部位裡每一檔各多少錢，分批買的併成一檔。 @param {ExposureRow[]} rows @returns {Record<string, number>} */
export function equitySources(rows) {
  /** @type {Record<string, number[]>} */
  const values = Object.create(null);
  for (const row of rows) if (compOf(row).type === 'equity') (values[companyKey(row)] ??= []).push(row.valueTwd);
  return addUpEach(values);
}

/** 明細的列法：金額大的在前，沒有金額的不列。 @param {Record<string, number>|[string, number][]} src @returns {[string, number][]} */
export const bySize = (src) => (Array.isArray(src) ? [...src] : Object.entries(src)).filter(([, value]) => value).sort((a, b) => b[1] - a[1]);

/** 佔股票部位未滿這個百分比的國家，不單獨列一行。 */
export const REGION_MIN_PCT = 5;
/** 這一國要不要單獨列：中國有自己的上限，再小也列。 @param {string} region @param {number} value @param {number} equityValue */
export const showsRegionAlone = (region, value, equityValue) => region === '中國' || !(equityValue > 0) || Math.abs(value) / equityValue * 100 >= REGION_MIN_PCT;

/**
 * 持股曝險卡與列印報表的列：要單獨列的國家由大到小，其餘國家跟拆不出國家的併成最後一列「其他」。
 * `src`＝哪幾檔持股帶來的；「其他」那一列的 `src` 只放拆不出國家的部分，併進去的國家另放 `small`，畫面才講得出「其他」裡有什麼。
 * @param {Record<string, RegionExposure>} sources @param {number} equityValue
 * @returns {{ region: string, value: number, src: [string, number][], small: [string, number][] }[]}
 */
export function regionDisplayRows(sources, equityValue) {
  const entries = Object.entries(sources).filter(([, item]) => item.v);   // 放空的持股會讓某一國是負的，也要列：各列加起來才等於股票部位
  const alone = entries.filter(([region, item]) => region !== MULTI_COUNTRY && showsRegionAlone(region, item.v, equityValue));
  const small = bySize(entries.filter(([region, item]) => region !== MULTI_COUNTRY && !showsRegionAlone(region, item.v, equityValue))
    .map(([region, item]) => /** @type {[string, number]} */ ([region, item.v])));
  const rest = sources[MULTI_COUNTRY];
  const rows = alone.map(([region, item]) => ({ region, value: item.v, src: bySize(item.src), small: /** @type {[string, number][]} */ ([]) }))
    .sort((a, b) => b.value - a.value);
  const restValue = (rest?.v || 0) + small.reduce((sum, [, value]) => sum + value, 0);
  const restSrc = bySize(rest?.src || {});
  if (small.length || restSrc.length) rows.push({ region: MULTI_COUNTRY, value: restValue, src: restSrc, small });
  return rows;
}

// ⚠️ 負債型帳戶白名單**已不在本檔定義**（#409 r8 搬家到 `./accounts-model.js`）。
//    搬家理由：本檔原本 export 的那份只是**前端的其中一份**——`public/modules/assets.js`
//    另外手寫了一份三個型別的陣列（少了信用卡那一項，而且零考題看著它），
//    帳戶表單的型別選項又是第三份手抄。現在表單選項與資產頁紅字判準都從 accounts-model 的
//    那份 Set 長出來，本檔只是**讀**同一個物件（不是複本，沒有走散的餘地）。
//    新增型別還要改哪些地方，逐一列名在 accounts-model.js 檔頭（刻意不寫「共幾處」）。

/**
 * 幣別底層曝險：00719B/00720B 歸美元、黃金獨立一列、現金含負融資。
 * @param {ExposureRow[]} rows
 * @param {ExposureAccount[]|undefined} accounts
 * @param {Record<string, number|null>} fx
 * @returns {Record<string, CurrencyExposure>}
 */
export function fxExposure(rows, accounts, fx) {
  const exposureCurrency = (r) => {
    const sym = normalizePortfolioSymbol(r.symbol);
    if (compOf(r).type === 'gold') return '黃金';
    if (sym === '00719B' || sym === '00720B') return 'USD';   // 台幣交易的美元債 ETF，曝險歸美元
    return r.currency || 'TWD';   // 缺幣別預設台幣（與 derive/上面 rows 同口徑，自主體檢）
  };
  /** @type {Record<string, { stock: number[], bond: number[], gold: number[], holdings: Record<string, number[]>, accounts: [string, number][] }>} */
  const byCur = Object.create(null);
  const bucket = (cur) => byCur[cur] ??= { stock: [], bond: [], gold: [], holdings: Object.create(null), accounts: [] };
  for (const r of rows) {
    const c = bucket(exposureCurrency(r));
    const { type } = compOf(r);
    c[type === 'bond' || type === 'gold' ? type : 'stock'].push(r.valueTwd);
    (c.holdings[companyKey(r)] ??= []).push(r.valueTwd);
  }
  for (const a of accounts || []) {
    let bal = Number(a.balance || 0);
    if (!bal) continue;
    // 負債型帳戶填「正數」是允許的資料形狀（derive.js 也兜住了淨資產）——這裡不跟著兜的話，
    // 幣別曝險會把房貸當「+690 萬現金曝險」，方向整個反掉（自主體檢實測）
    if (LIABILITY_TYPES.has(a.type || '') && bal > 0) bal = -bal;
    const cur = a.currency || 'TWD';
    const rate = cur === 'TWD' ? 1 : (Object.hasOwn(fx, cur) ? fx[cur] : null);   // 台幣不需要匯率
    if (!(typeof rate === 'number' && rate > 0)) continue;   // 不支援的幣別＝不計入（丙③）；預設匯率已在表裡、照算
    bucket(cur).accounts.push([a.name || '沒有名稱的帳戶', tidy(bal * rate)]);
  }
  /** @type {Record<string, CurrencyExposure>} */
  const sums = Object.create(null);
  for (const [cur, { stock, bond, gold, holdings, accounts: own }] of Object.entries(byCur)) {
    const cash = own.map(([, value]) => value);
    sums[cur] = { stockTwd: addUp(stock), bondTwd: addUp(bond), goldTwd: addUp(gold), cashTwd: addUp(cash), netTwd: addUp([...stock, ...bond, ...gold, ...cash]), holdings: addUpEach(holdings), accounts: own };
  }
  return sums;
}

/**
 * 名單外、但使用者歸在個股層的，用代號當公司名全額列入；選了「多國 ETF／基金」的不是一家公司、不列。
 * `countries`＝這些名單外公司的國家（顏色用；名單內的由 companyRegionOf 查）。
 * @param {ExposureRow[]} rows @param {number} [limit=20]
 * @returns {{ top: [string, CompanyExposure][], coveredValue: number, countries: Record<string, string> }}
 */
export function companyExposure(rows, limit = 20) {
  /** @type {Record<string, CompanyExposure>} */
  const aggregate = Object.create(null);
  /** @type {Record<string, string>} */
  const countries = Object.create(null);
  const add = (company, value, symbol) => {
    const item = aggregate[company] = aggregate[company] || { v: 0, src: {} };
    item.v += value;
    item.src[symbol] = (item.src[symbol] || 0) + value;
  };
  for (const row of rows) {
    if (compOf(row).type !== 'equity' || !(row.valueTwd > 0)) continue;
    const symbol = normalizePortfolioSymbol(row.symbol);
    const known = knownCompany(row);
    if (known) { add(known.company, row.valueTwd, symbol); continue; }
    if (!Object.hasOwn(COMPOSITION, symbol)) {
      if (!symbol || row.layer !== 'stock' || row.country === MULTI_COUNTRY) continue;
      const key = companyKey(row);
      add(key, row.valueTwd, key);
      if (row.country) countries[key] = row.country;
      continue;
    }
    const weights = COMPANY_WEIGHTS[symbol];
    if (!weights) continue;
    for (const [company, fraction] of Object.entries(weights)) add(company, row.valueTwd * fraction, symbol);
  }
  const top = Object.entries(aggregate).sort((a, b) => b[1].v - a[1].v).slice(0, limit);
  return { top, coveredValue: top.reduce((sum, [, item]) => sum + item.v, 0), countries };
}

/** @param {string} company @returns {string|undefined} */
export const companyRegionOf = (company) => COMPANY_REGION[company];
