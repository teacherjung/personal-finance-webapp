// @ts-check
// ETF 國家比重：把 SEC 基金申報（N-PORT，每季逐檔公布持股）算成國家比重，並決定要不要換掉內建表的數字。
// 零 IO、零網路；抓檔與存檔在 lib/services/etf-weights.js。
//
// 為什麼不照申報上的「註冊國」直接加總：中國公司多半註冊在開曼、百慕達，台股 ADR 算美元計價，照抄會把中國算少、
// 把美國算多。判法與門檻的裁示寫在契約 docs/contracts/investment-sec.md「ETF 國家比重自動更新」。

import { COMPOSITION, COMPOSITION_AS_OF } from '../public/modules/portfolio-exposure.js';
import { ETF_COUNTRIES, MULTI_COUNTRY } from '../public/modules/portfolio-companies.js';
import { normalizePortfolioSymbol } from '../public/modules/portfolio-symbol.js';
import { isRealDate } from '../public/modules/calendar-date.js';

/** @typedef {{ isin: string, lei: string, currency: string, country: string, pct: number }} Equity 國家＝申報寫的註冊國（兩碼） */
/** @typedef {{ series: string, asOf: string, equities: Equity[] }} Filing */
/** @typedef {{ asOf: string, regions: Record<string, number> }} Weights */
/** 沒有自動換上的那一份。regions＝算得出來、只是差太多（擁有者核對後可以改用）；kept＝他看過、決定維持原本。 @typedef {{ asOf: string, why: string, regions?: Record<string, number>, kept?: boolean }} Blocked */
/** @typedef {{ accessions: Record<string, string>, weights: Record<string, Weights>, files: Record<string, Weights>, blocked: Record<string, Blocked>, checkedAt?: string, attemptedAt?: string, failingSince?: string, error?: string }} EtfWeightsState */

/** 要抓的基金 → SEC 的系列代碼。算出來的比重用在哪幾個代號寫在 TARGETS；MCHI 只拿來認中國公司。 */
export const SOURCES = Object.freeze({
  MCHI: 'S000031717', VWO: 'S000005786', VT: 'S000022482', IEMG: 'S000038923', URTH: 'S000035395', QQQM: 'S000069448', VXUS: 'S000002932', VEA: 'S000004386'
});
/** @typedef {keyof typeof SOURCES} SourceTicker */

/** 認中國公司要 MCHI 與 VWO，認歐元股票的國家要 VT：三檔缺一就不算。 @type {readonly SourceTicker[]} */
export const NEEDED = Object.freeze(/** @type {SourceTicker[]} */ (['MCHI', 'VWO', 'VT']));

/**
 * 代號 → 用哪一檔基金的申報。沒有自己申報的（歐洲掛牌）用追蹤同一個指數的美國基金。
 * withoutUs＝「美國以外」的指數：拿全世界那檔扣掉美國再放大。
 * @type {Record<string, { source: SourceTicker, withoutUs?: boolean }>}
 */
export const TARGETS = {
  VT: { source: 'VT' }, VWO: { source: 'VWO' }, IEMG: { source: 'IEMG' }, EIMI: { source: 'IEMG' }, VXUS: { source: 'VXUS' }, VEA: { source: 'VEA' },
  IWDA: { source: 'URTH' }, SWDA: { source: 'URTH' }, XUSE: { source: 'URTH', withoutUs: true }, EXUS: { source: 'URTH', withoutUs: true },
  QQQM: { source: 'QQQM' }, QQQ: { source: 'QQQM' }, XNAS: { source: 'QQQM' }, CNDX: { source: 'QQQM' }
};

/** @param {string} xml @param {string} name */
const tagOf = (xml, name) => new RegExp(`<(?:\\w+:)?${name}>([^<]*)<`).exec(xml)?.[1]?.trim() ?? '';
const REAL_ID = /^(?!N\/?A$)(?!0+$).+/i;
const realId = (/** @type {string} */ value) => REAL_ID.test(value) ? value : '';
/** iShares 把存託憑證、單位、認股權寫成 OTHER 加說明，它們也是股票。 */
const OTHER_EQUITY = /^(ADR|GDR|DEPOSITORY RECEIPT|UNITS|RIGHTS)$/i;

/**
 * 讀一份 N-PORT。不完整、不是這檔基金、數字讀不出來一律丟錯：少讀一段會靜靜算出錯的比重。
 * @param {string} xml @param {string} series @returns {Filing}
 */
export function parseFiling(xml, series) {
  if (!/<\/(?:\w+:)?edgarSubmission>\s*$/.test(xml)) throw new Error('申報檔不完整');
  if (tagOf(xml, 'seriesId') !== series) throw new Error('申報檔不是這檔基金');
  const asOf = tagOf(xml, 'repPdDate');
  if (!isRealDate(asOf)) throw new Error('申報檔沒有資料日期');
  /** @type {Equity[]} */
  const equities = [];
  for (const [row] of xml.matchAll(/<invstOrSec>[\s\S]*?<\/invstOrSec>/g)) {
    const other = /<assetConditional\s+([^>]*?)\/?>/.exec(row)?.[1] ?? '';
    const category = tagOf(row, 'assetCat') || (/assetCat="([^"]*)"/.exec(other)?.[1] ?? '');
    const note = /desc="([^"]*)"/.exec(other)?.[1] ?? '';
    if (!/^E[CP]$/.test(category) && !(category === 'OTHER' && OTHER_EQUITY.test(note))) continue;
    const pct = Number(tagOf(row, 'pctVal') || NaN);
    if (!Number.isFinite(pct)) throw new Error('申報檔有一檔股票沒有佔比');
    equities.push({
      isin: realId(/<isin value="([^"]+)"/.exec(row)?.[1] ?? ''), lei: realId(tagOf(row, 'lei')),
      currency: tagOf(row, 'curCd') || (/curCd="(\w+)"/.exec(row)?.[1] ?? ''), country: tagOf(row, 'invCountry'), pct
    });
  }
  return { series, asOf, equities };
}

/** 股票合計佔淨資產的百分比。 @param {Filing} filing */
export const equityTotal = (filing) => filing.equities.reduce((sum, row) => sum + row.pct, 0);
const TOTAL_MIN = 98, TOTAL_MAX = 100.5;
/** 這幾檔都是滿倉的股票基金；股票合計離 100 太遠＝漏讀或判錯類別。 @param {Filing} filing */
export const totalLooksRight = (filing) => equityTotal(filing) >= TOTAL_MIN && equityTotal(filing) <= TOTAL_MAX;

/** 只有一國在用的幣別。 @type {Record<string, string>} */
const CURRENCY_COUNTRY = { TWD: '台灣', KRW: '韓國', JPY: '日本', INR: '印度', CNY: '中國', CNH: '中國', GBP: '英國', CAD: '加拿大', CHF: '瑞士', AUD: '澳洲' };
/** 美元計價、註冊在這些國家＝那一國的公司。 @type {Record<string, string>} */
const USD_COUNTRY = { US: '美國', CN: '中國', TW: '台灣', KR: '韓國', IN: '印度', JP: '日本', CA: '加拿大', NL: '荷蘭', GB: '英國', DE: '德國', FR: '法國' };
/** 美元計價、註冊在這些國家＝外國公司，但表上沒有那一國。不在這兩張表的（愛爾蘭、瑞士、百慕達、開曼…）多半是把總部設在那裡的美國公司。 */
const USD_FOREIGN = new Set(['HK', 'BR', 'MX', 'CL', 'PE', 'CO', 'ZA', 'AR', 'GR', 'PH', 'ID', 'TR', 'RU', 'AE', 'SA', 'QA', 'KW', 'EG', 'IL', 'DK', 'SE', 'FI', 'ES', 'IT']);
/** @type {Record<string, string>} */
const EURO_COUNTRY = { FR: '法國', DE: '德國', NL: '荷蘭' };
const EMERGING = new Set(['IEMG', 'VWO']);
/** 指數不含美國的基金：裡面美元計價的是外國公司在美國掛牌，不能算美國。 */
const OUTSIDE_US = new Set(['VXUS', 'VEA']);
const CHINA_CURRENCIES = new Set(['HKD', 'CNY', 'CNH']);
/** 外國公司在美國掛牌的存託憑證：ISIN 是美國開頭、註冊國卻不是美國。 @param {Equity} row */
const isAdr = (row) => row.isin.startsWith('US') && row.country !== 'US';

/**
 * 這批申報裡，每一檔股票算哪一國的判斷函式。
 * @param {Record<string, Filing>} filings 一定要有 NEEDED 那三檔
 * @param {SourceTicker} fund @returns {(row: Equity) => string}
 */
export function countryRule(filings, fund) {
  const china = new Set([...filings.MCHI.equities, ...filings.VWO.equities.filter(row => CHINA_CURRENCIES.has(row.currency))]
    .flatMap(row => [row.isin, row.lei]).filter(Boolean));
  const vtCountry = new Map(filings.VT.equities.filter(row => row.isin).map(row => [row.isin, row.country]));
  const emerging = EMERGING.has(fund);
  return (row) => {
    if (china.has(row.isin) || china.has(row.lei)) return '中國';
    if (Object.hasOwn(CURRENCY_COUNTRY, row.currency)) return CURRENCY_COUNTRY[row.currency];
    if (row.currency === 'HKD') return emerging ? '中國' : MULTI_COUNTRY;
    if (row.currency === 'USD') {
      if (emerging) return row.country === 'CN' ? '中國' : MULTI_COUNTRY;
      if (Object.hasOwn(USD_COUNTRY, row.country) && !(OUTSIDE_US.has(fund) && row.country === 'US')) return USD_COUNTRY[row.country];
      return OUTSIDE_US.has(fund) || USD_FOREIGN.has(row.country) || isAdr(row) ? MULTI_COUNTRY : '美國';
    }
    if (row.currency === 'EUR') {
      const country = vtCountry.get(row.isin) ?? row.country;
      return Object.hasOwn(EURO_COUNTRY, country) ? EURO_COUNTRY[country] : MULTI_COUNTRY;
    }
    return MULTI_COUNTRY;
  };
}

/** 比重進位到千分之一，「其他」收剩下的，合計剛好 1。 @param {Record<string, number>} parts @returns {Record<string, number>} */
function roundWeights(parts) {
  const total = Object.values(parts).reduce((sum, value) => sum + value, 0);
  /** @type {Record<string, number>} */
  const out = {};
  let left = 1000;
  for (const [country, value] of Object.entries(parts).filter(([name]) => name !== MULTI_COUNTRY).sort((a, b) => b[1] - a[1])) {
    const thousandths = Math.min(left, Math.round(value / total * 1000));
    if (thousandths > 0) { out[country] = thousandths / 1000; left -= thousandths; }
  }
  if (left > 0) out[MULTI_COUNTRY] = left / 1000;
  return out;
}

/** 這個代號照申報算出來的國家比重。 @param {Record<string, Filing>} filings @param {string} symbol @returns {Weights} */
export function weightsFromFilings(filings, symbol) {
  const { source, withoutUs } = TARGETS[symbol];
  const countryOf = countryRule(filings, source);
  /** @type {Record<string, number>} */
  const parts = {};
  for (const row of filings[source].equities) {
    const country = countryOf(row);
    if (withoutUs && country === '美國') continue;
    parts[country] = (parts[country] ?? 0) + row.pct;
  }
  return { asOf: filings[source].asOf, regions: roundWeights(parts) };
}

const MAX_SHIFT = 0.08, TINY = 0.01;
const percent = (/** @type {number} */ weight) => `${Math.round(weight * 1000) / 10}%`;
/**
 * 新的比重跟現在用的差太多時，差最多的是哪一國；沒有差太多回 null。
 * 指數一季很少動這麼多，動了多半是判錯國家。中國有自己的上限、比重又小，所以另外看「差一半以上」。
 * @param {Record<string, number>} now @param {Record<string, number>} next
 */
export function biggestGap(now, next) {
  const gaps = ETF_COUNTRIES.map(country => ({ country, now: now[country] ?? 0, next: next[country] ?? 0 })).filter(({ country, now: a, next: b }) =>
    Math.abs(a - b) > MAX_SHIFT + 1e-9 || (country === '中國' && Math.max(a, b) >= TINY && Math.abs(a - b) >= Math.max(a, b) / 2));
  return gaps.sort((x, y) => Math.abs(y.next - y.now) - Math.abs(x.next - x.now))[0] ?? null;
}
/** 同上，寫成一句話；沒有差太多回空字串。 @param {Record<string, number>} now @param {Record<string, number>} next */
export function tooDifferent(now, next) {
  const gap = biggestGap(now, next);
  return gap ? `${gap.country} ${percent(gap.now)} → ${percent(gap.next)}` : '';
}

/**
 * 現在該用的比重：擁有者自己匯入的（files）、內建表、自動更新的（weights），資料日新的那份。
 * 同一天照這個順序：他拿的是基金公司的官方檔，內建表人工對過出處，SEC 的國家是推出來的。
 * 表上沒有的回 null；個股（表上沒有資料日）只用內建表，匯入的檔改不到。
 * @param {Partial<EtfWeightsState>|undefined} state @param {unknown} symbol @returns {(Weights & { source: 'file'|'builtin'|'sec' })|null}
 */
export function currentWeights(state, symbol) {
  const key = normalizePortfolioSymbol(symbol);
  if (!Object.hasOwn(COMPOSITION, key)) return null;
  /** @type {Weights & { source: 'file'|'builtin'|'sec' }} */
  let best = { asOf: COMPOSITION_AS_OF[key] ?? '', regions: COMPOSITION[key].regions, source: 'builtin' };
  const sec = state?.weights && Object.hasOwn(TARGETS, key) && Object.hasOwn(state.weights, key) ? state.weights[key] : null;
  if (sec && sec.asOf > best.asOf) best = { ...sec, source: 'sec' };
  const file = state?.files && Object.hasOwn(COMPOSITION_AS_OF, key) && Object.hasOwn(state.files, key) ? state.files[key] : null;
  return file && file.asOf >= best.asOf ? { ...file, source: 'file' } : best;
}

/** 不用內建表的那幾檔與來源（前後端都拿這一份去蓋內建表）。 @param {Partial<EtfWeightsState>|undefined} state @returns {Record<string, Weights & { source: 'file'|'sec' }>} */
export function updatedWeights(state) {
  /** @type {Record<string, Weights & { source: 'file'|'sec' }>} */
  const out = {};
  for (const symbol of Object.keys(COMPOSITION_AS_OF)) {
    const weights = currentWeights(state, symbol);
    if (weights && weights.source !== 'builtin') out[symbol] = { ...weights, source: weights.source };
  }
  return out;
}

const FAILING_DAYS = 14;
/** 給總覽那張卡與核對視窗用。from＝這個代號用哪一檔基金的申報代算（自己的就是空字串），withoutUs＝那一檔還要扣掉美國；rows 每一國一列，大的在前。
 * @typedef {{ symbol: string, from: string, withoutUs: boolean, asOf: string, nowAsOf: string, gap: { country: string, now: number, next: number }, rows: { country: string, now: number, next: number }[], url: string }} EtfCheck */
/** @param {string} symbol @param {Weights} now @param {{ asOf: string, regions: Record<string, number> }} next @returns {EtfCheck|undefined} */
function checkOf(symbol, now, next) {
  const gap = biggestGap(now.regions, next.regions);
  if (!gap) return undefined;
  const { source, withoutUs = false } = TARGETS[symbol];
  const rows = [...new Set([...Object.keys(now.regions), ...Object.keys(next.regions)])].map(country => ({ country, now: now.regions[country] ?? 0, next: next.regions[country] ?? 0 }))
    .sort((a, b) => Number(a.country === MULTI_COUNTRY) - Number(b.country === MULTI_COUNTRY) || Math.max(b.now, b.next) - Math.max(a.now, a.next));
  return { symbol, from: source === symbol ? '' : source, withoutUs, asOf: next.asOf, nowAsOf: now.asOf, gap, rows,
    url: `https://www.sec.gov/cgi-bin/browse-edgar?action=getcompany&CIK=${SOURCES[source]}&type=NPORT-P&dateb=&owner=include&count=10` };
}

/**
 * 手上的 ETF 裡，自動更新沒換成的那幾檔，與太久查不到新資料。文字給提醒用。
 * @param {Partial<EtfWeightsState>|undefined} state @param {unknown[]} heldSymbols @param {Date} now
 * @returns {{ key: string, title: string, detail: string, etfCheck?: EtfCheck }[]}
 */
export function etfWeightReminders(state, heldSymbols, now) {
  const held = [...new Set(heldSymbols.map(normalizePortfolioSymbol))].filter(symbol => Object.hasOwn(TARGETS, symbol)).sort();
  const out = [];
  for (const symbol of held) {
    const stopped = state?.blocked && Object.hasOwn(state.blocked, symbol) ? state.blocked[symbol] : null;
    const now = currentWeights(state, symbol);
    if (!stopped || stopped.kept || !now || stopped.asOf <= now.asOf) continue;
    const etfCheck = stopped.regions ? checkOf(symbol, now, { asOf: stopped.asOf, regions: stopped.regions }) : undefined;
    out.push({ key: `etf-weights-blocked:${symbol}`, title: `${symbol} 的國家比重有新資料，但沒有自動換上`,
      detail: `${stopped.why}（${stopped.asOf} 的資料）。可能是算錯，所以先照原本的比重算。`, ...(etfCheck ? { etfCheck } : {}) });
  }
  const days = state?.failingSince ? Math.floor((now.getTime() - Date.parse(state.failingSince)) / 86400000) : 0;
  if (held.length && days >= FAILING_DAYS) {
    out.push({ key: 'etf-weights-failing', title: `ETF 國家比重已經 ${days} 天查不到新資料`,
      detail: `原因：${state?.error || '不明'}。國家曝險照原本的比重算，每天會再試一次。` });
  }
  return out;
}

/**
 * 用一批申報更新狀態：每個代號算一次、檢查、決定換或不換。
 * @param {Partial<EtfWeightsState>|undefined} state @param {Record<string, Filing>} filings @param {readonly string[]} changed 這次有新申報的基金
 * @returns {Pick<EtfWeightsState, 'weights'|'blocked'>}
 */
export function applyFilings(state, filings, changed) {
  const weights = { ...state?.weights }, blocked = { ...state?.blocked };
  for (const [symbol, { source }] of Object.entries(TARGETS)) {
    if (!changed.includes(source)) continue;
    const now = /** @type {NonNullable<ReturnType<typeof currentWeights>>} */ (currentWeights(state, symbol));
    const asOf = filings[source].asOf;
    delete blocked[symbol];
    if (asOf <= now.asOf) continue;
    const odd = [source, ...NEEDED].find(fund => !totalLooksRight(filings[fund]));
    const next = odd ? null : weightsFromFilings(filings, symbol);
    const why = odd ? `${odd} 的申報裡，股票合計是 ${equityTotal(filings[odd]).toFixed(1)}%，不像完整的資料`
      : tooDifferent(now.regions, /** @type {Weights} */ (next).regions);
    if (why) blocked[symbol] = { asOf, why, ...(next ? { regions: next.regions } : {}) };
    else weights[symbol] = /** @type {Weights} */ (next);
  }
  return { weights, blocked };
}

/**
 * 擁有者核對過沒自動換上的那一份：改用，或維持原本（同一份不再提醒，下一份新申報重新比）。
 * 沒有這一份、已經決定過（另一個分頁還開著舊視窗）、日期對不上（畫面開著時又更新過）、或那一份算不出比重卻要改用，回 null。
 * @param {Partial<EtfWeightsState>|undefined} state @param {string} symbol @param {string} asOf @param {boolean} use
 * @returns {Pick<EtfWeightsState, 'weights'|'blocked'>|null}
 */
export function decideBlocked(state, symbol, asOf, use) {
  const stopped = state?.blocked && Object.hasOwn(state.blocked, symbol) ? state.blocked[symbol] : null;
  if (!stopped || stopped.kept || stopped.asOf !== asOf || (use && !stopped.regions)) return null;
  const weights = { ...state?.weights }, blocked = { ...state?.blocked };
  if (use) {
    weights[symbol] = { asOf, regions: /** @type {Record<string, number>} */ (stopped.regions) };
    delete blocked[symbol];
  } else blocked[symbol] = { ...stopped, kept: true };
  return { weights, blocked };
}

/** 帳本裡的狀態只留認得的形狀；壞掉的整格丟掉，等於還沒更新過、下次重抓。 @param {any} state @returns {EtfWeightsState} */
export function cleanEtfWeights(state) {
  const isObj = (/** @type {any} */ value) => Boolean(value) && typeof value === 'object' && !Array.isArray(value);
  /** @type {EtfWeightsState} */
  const out = { accessions: {}, weights: {}, files: {}, blocked: {} };
  if (!isObj(state)) return out;
  for (const key of /** @type {const} */ (['checkedAt', 'attemptedAt', 'failingSince'])) {
    if (typeof state[key] === 'string' && Number.isFinite(Date.parse(state[key]))) out[key] = state[key];
  }
  if (typeof state.error === 'string' && state.error) out.error = state.error;
  for (const source of Object.keys(SOURCES)) {
    const accession = isObj(state.accessions) && Object.hasOwn(state.accessions, source) ? state.accessions[source] : '';
    if (typeof accession === 'string' && /^\d{10}-\d{2}-\d{6}$/.test(accession)) out.accessions[source] = accession;
  }
  const known = new Set([...ETF_COUNTRIES, MULTI_COUNTRY]);
  const regionsOf = (/** @type {any} */ saved) => {
    const parts = isObj(saved) ? Object.entries(saved) : [];
    const good = parts.every(([country, weight]) => known.has(country) && typeof weight === 'number' && weight > 0)
      && Math.abs(parts.reduce((total, [, weight]) => total + Number(weight), 0) - 1) < 1e-6;
    return good ? /** @type {Record<string, number>} */ (Object.fromEntries(parts)) : null;
  };
  const ownOf = (/** @type {string} */ field, /** @type {string} */ symbol) => isObj(state[field]) && Object.hasOwn(state[field], symbol) && isRealDate(state[field][symbol]?.asOf) ? state[field][symbol] : null;
  for (const [field, symbols] of /** @type {const} */ ([['weights', Object.keys(TARGETS)], ['files', Object.keys(COMPOSITION_AS_OF)]])) {
    for (const symbol of symbols) {
      const saved = ownOf(field, symbol), regions = regionsOf(saved?.regions);
      if (regions) out[field][symbol] = { asOf: saved.asOf, regions };
    }
  }
  for (const symbol of Object.keys(TARGETS)) {
    const stopped = ownOf('blocked', symbol), regions = regionsOf(stopped?.regions);
    if (typeof stopped?.why === 'string' && stopped.why) out.blocked[symbol] = { asOf: stopped.asOf, why: stopped.why, ...(regions ? { regions } : {}), ...(stopped.kept === true ? { kept: true } : {}) };
  }
  return out;
}
