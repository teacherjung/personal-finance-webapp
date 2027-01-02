// @ts-check
// 投資表單的純資料規格：欄位、預設值、持股送出前整理與凍結加碼原因。

import { COMPOSITION, SAME_CODE_NOTE, compOf, splitText } from './portfolio-exposure.js';
import { COUNTRIES, MULTI_COUNTRY, UNLISTED_COUNTRY, companyKey, isSingleCompany, knownCompany } from './portfolio-companies.js';
import { normalizePortfolioSymbol } from './portfolio-symbol.js';

export const PORTFOLIO_CURRENCIES = ['USD', 'TWD', 'GBP', 'JPY'];

const COUNTRY_LABELS = { [UNLISTED_COUNTRY]: `${UNLISTED_COUNTRY}（這裡沒列的）`, [MULTI_COUNTRY]: '多國 ETF／基金' };
const countryOptions = (blank) => [{ value: '', label: blank }, ...COUNTRIES.map(value => ({ value, label: COUNTRY_LABELS[value] || value }))];

/** 系統自己答得出國家的代號（ETF 成分表或個股名單）：不給使用者改，也不留使用者填過的值。 @param {{symbol?: string, currency?: string}} h */
const countryIsKnown = (h) => Object.hasOwn(COMPOSITION, normalizePortfolioSymbol(h.symbol)) || knownCompany(h) !== null;

/** 代號下面那一行：系統認得的就寫出國家，免得使用者以為漏填。債券與黃金不看國家、認不得的改用選的，都不寫。 @param {any} h */
function knownCountryNote(h) {
  if (!countryIsKnown(h) || compOf(h).type !== 'equity') return '';
  const which = knownCompany(h)?.company || SAME_CODE_NOTE[normalizePortfolioSymbol(h.symbol)];
  return `國家：${splitText(compOf(h).regions)}（系統認得${which ? `：${which}` : ''}）`;
}

/** @param {any} settings */
export function fxBandsFormModel(settings) {
  return {
    title: '調整換匯分批區間',
    fields: [
      { key: 'fxLow', label: '低於此值＝台幣→美元 分批區', type: 'number', required: true, step: '0.1' },
      { key: 'fxHigh', label: '高於此值＝美元→台幣 分批區', type: 'number', required: true, step: '0.1' }
    ],
    values: { fxLow: settings.fxLow || 28, fxHigh: settings.fxHigh || 32 }
  };
}

/** @param {any} settings */
export function signalsFormModel(settings) {
  return {
    title: '更新估值訊號（區域市場，每月一次）',
    size: 'md',
    fields: [
      { key: 'china', label: '中股 滬深300 本益比', type: 'number', step: '0.1', placeholder: '例：12.3' },
      { key: 'japan', label: '日股 整體 P/B', type: 'number', step: '0.01', placeholder: '例：1.25' },
      { key: 'korea', label: '韓股 KOSPI P/B', type: 'number', step: '0.01', placeholder: '例：0.95' },
      { key: 'taiwanPE', label: '台股 大盤本益比', type: 'number', step: '0.1', placeholder: '例：17.5' },
      { key: 'taiwanYield', label: '台股 大盤殖利率（%）', type: 'number', step: '0.1', placeholder: '例：3.2' },
      { key: 'realYieldManual', label: '美10年實質利率手動值（%，FRED 失敗時才需填）', type: 'number', step: '0.01', full: true }
    ],
    values: settings.signals || {}
  };
}

/** @param {any} settings */
export function capeFormModel(settings) {
  return {
    title: '手動設定 Shiller PE',
    fields: [{ key: 'capeManual', label: '目前 CAPE 值（multpl.com 可查）', type: 'number', required: true }],
    values: { capeManual: settings.capeManual || '' }
  };
}

/**
 * @param {any} holding
 * @param {Record<string, {label:string}>} layers
 * @param {string[]} layerOrder
 */
export function holdingFormModel(holding, layers, layerOrder) {
  // 債券、黃金不看國家；系統認得的只顯示答案。新增時還不知道代號，所以先給「自動」。
  const askCountry = !holding || (!countryIsKnown(holding) && holding.layer !== 'bond' && holding.layer !== 'gold');
  return {
    title: holding ? '編輯持股' : '新增持股',
    fields: [
      { key: 'symbol', label: '代號', type: 'text', required: true, placeholder: '例：CSPX', note: holding ? knownCountryNote(holding) : '' },
      { key: 'name', label: '說明（一眼看懂持有什麼）', type: 'text', placeholder: '例：美國指數' },
      { key: 'layer', label: '層（核心–衛星）', type: 'select', options: layerOrder.map(key => ({ value: key, label: layers[key].label })), note: askCountry ? '一家公司選個股；ETF 或基金選核心、衛星、債券或黃金。' : '' },
      ...(askCountry ? [{ key: 'country', label: '國家', type: 'select', options: countryOptions(holding ? '還沒選' : '自動（認不得再選）'), note: '選公司主要做生意的國家，不是掛牌地：在美國或香港掛牌的中國公司，選中國。' }] : []),
      { key: 'currency', label: '計價幣別', type: 'select', options: PORTFOLIO_CURRENCIES },
      { key: 'quantity', label: '股數', type: 'number', required: true },
      { key: 'avgCost', label: '購買均價（原幣，自動算投入成本）', type: 'number', step: '0.01' },
      { key: 'price', label: '現價（原幣）', type: 'number', required: true, step: '0.01' },
      { key: 'quoteSymbol', label: 'Yahoo 報價代號（留空＝手動報價）', type: 'text', placeholder: '例：CSPX.L、00719B.TWO、QQQM' }
    ],
    values: holding
      ? {
          ...holding,
          avgCost: holding.avgCost != null
            ? Math.round(Number(holding.avgCost) * 100) / 100
            : (Number(holding.quantity) ? Math.round(Number(holding.cost || 0) / Number(holding.quantity) * 100) / 100 : '')
        }
      : { currency: 'USD', layer: 'core' }
  };
}

/**
 * 這次要存的國家。只認這次表單上選的：畫面沒問、庫裡卻留著的舊國家不沿用。國家留空時，同代號同幣別的另一筆已經選過就用它的
 * （否則分批買的第二筆會躲過那一國的上限）；同一筆只是把國家退回「還沒選」則照使用者的。系統認得的、以及債券與黃金一律空白。
 * @param {any} holding @param {any} data @param {string} symbol @param {any[]} holdings
 */
function countryToSave(holding, data, symbol, holdings) {
  if (data.layer === 'bond' || data.layer === 'gold' || countryIsKnown({ symbol, currency: data.currency })) return '';
  const sameStock = (/** @type {any} */ h) => normalizePortfolioSymbol(h.symbol) === symbol && (h.currency || 'TWD') === (data.currency || 'TWD');
  if (data.country || (holding && sameStock(holding) && data.country !== undefined)) return data.country || '';
  return holdings.find(h => h.id !== holding?.id && sameStock(h) && h.layer !== 'bond' && h.layer !== 'gold' && COUNTRIES.includes(h.country))?.country || '';
}

/**
 * @param {any} holding
 * @param {any} data
 * @param {{symbols:Set<string>, regions:Set<string>, equity:boolean}} freeze
 * @param {any[]} [holdings] 現有持股（查同代號的國家用）
 */
export function holdingSubmission(holding, data, freeze, holdings = []) {
  const oldQty = holding ? Number(holding.quantity || 0) : 0;
  const newQty = Number(data.quantity || 0);
  const symbol = normalizePortfolioSymbol(data.symbol);
  /** @type {string[]} */
  const freezeReasons = [];

  const country = countryToSave(holding, data, symbol, holdings);
  const saved = { symbol, layer: data.layer, currency: data.currency };
  const before = holding ? { symbol: normalizePortfolioSymbol(holding.symbol), layer: holding.layer, currency: holding.currency } : null;
  const sameHolding = before !== null && companyKey(saved) === companyKey(before);   // 只改幣別也可能換成撞名的另一家
  // 原本沒選國家、這次第一次補上，不是換了資產：拿補上的國家當舊值比，否則那一國凍結時會跳「凍結加碼」、按取消就沒存到分類。
  // 同時也改了層的不算：那次存檔做了兩件事，要拿真的舊值比，才不會只問其中一件。
  const onlyFirstCountry = sameHolding && saved.layer === before.layer && !holding.country;
  const composition = compOf({ ...saved, country });
  const oldComposition = before && compOf({ ...before, country: onlyFirstCountry ? country : holding.country });
  // 三種上限各自比存檔前後：同一檔又沒有多買時，原本就算在裡面的不重問，只問這次才算進去的。
  const asks = (/** @type {boolean} */ counted, /** @type {boolean} */ countedBefore) => newQty > 0 && counted
    && (newQty > oldQty || !sameHolding || !countedBefore);

  // 存檔後這筆若不算個股（例如 ETF 改回正確的層），就跟個股凍結無關。
  if (freeze.symbols.has(companyKey(saved)) && asks(isSingleCompany(saved), before !== null && isSingleCompany(before))) freezeReasons.push('單一個股上限');
  for (const region of Object.keys(composition.regions || {})) {
    if (freeze.regions.has(region) && asks(true, Object.hasOwn(oldComposition?.regions || {}, region))) freezeReasons.push(`${region}上限`);
  }
  if (freeze.equity && asks(composition.type === 'equity', oldComposition?.type === 'equity')) freezeReasons.push('股票總曝險上限');

  const body = { ...data };
  body.symbol = symbol;
  if (country || data.country || holding?.country) body.country = country;
  const cents = (/** @type {any} */ v) => Math.round(Number(v || 0) * 100) / 100;
  body.avgCost = cents(data.avgCost);
  body.price = cents(data.price);
  // 現價沒動就不送：表單開著的時候背景可能已經抓到新的，把打開那一刻的舊價送回去會蓋掉它
  if (holding && body.price === cents(holding.price)) delete body.price;
  body.cost = Math.round((body.avgCost * Number(data.quantity || 0)) * 100) / 100;
  return { symbol, freezeReasons, body };
}

/** @param {any} watch */
export function watchFormModel(watch) {
  return {
    title: watch ? '編輯願望清單' : '新增願望清單',
    fields: [
      { key: 'symbol', label: '代號', type: 'text', required: true },
      { key: 'name', label: '說明', type: 'text', placeholder: '例：中國網路' },
      { key: 'targetPrice', label: '目標買價（原幣）', type: 'number', required: true, step: '0.01' },
      { key: 'currency', label: '幣別', type: 'select', options: PORTFOLIO_CURRENCIES },
      { key: 'quoteSymbol', label: 'Yahoo 報價代號', type: 'text', placeholder: '例：KWEB、ICHN.L' },
      { key: 'note', label: '備註（為什麼等這個價位）', type: 'text', full: true }
    ],
    values: watch || { currency: 'USD' }
  };
}
