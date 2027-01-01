// @ts-check
// 直接持有的個股：代號 → 公司 → 國家，以及「認不得的代號」怎麼歸國家、什麼算單一公司。
// 零 DOM／零 API，只依賴代號正規化；前端與 lib/derive.js 讀同一份。
//
// 為什麼獨立成一檔：COMPOSITION 前後端各有一份（刻意的同步點）。個股名單會一直長，再抄兩份只會走散，
// 而後端本來就能單向 import 前端純模組，所以名單只放這裡。
//
// 沒有登記的代號一律回 null——不從公司名稱或幣別猜國家：猜錯國家會讓上限提醒靜靜失準，比「認不得」更難發現。

import { normalizePortfolioSymbol } from './portfolio-symbol.js';

/** 公司 → 國家。ETF 前十大成分與直接持股共用（Top 20 的顏色也讀它）。 @type {Record<string, string>} */
export const COMPANY_REGION = {
  台積電: '台灣', 鴻海: '台灣', 聯發科: '台灣', 台達電: '台灣', 廣達: '台灣', 富邦金: '台灣', 國泰金: '台灣', 中信金: '台灣', 日月光: '台灣', 聯電: '台灣', 台光電: '台灣', 南亞: '台灣',
  輝達: '美國', 微軟: '美國', 蘋果: '美國', Alphabet: '美國', 亞馬遜: '美國', Meta: '美國', 博通: '美國', 特斯拉: '美國', 波克夏: '美國', 禮來: '美國',
  Netflix: '美國', Costco: '美國', 超微: '美國', 德儀: '美國', 高通: '美國', 美光: '美國', 應用材料: '美國', 科林研發: '美國', 英特爾: '美國', SpaceX: '美國',
  騰訊: '中國', 阿里巴巴: '中國', 拼多多: '中國', 美團: '中國', 網易: '中國', 京東: '中國', 百度: '中國', 攜程: '中國', 快手: '中國', 貝殼: '中國', 比亞迪: '中國', 小米: '中國',
  建設銀行: '中國', 工商銀行: '中國', 中國銀行: '中國', 中國平安: '中國',
  三星電子: '韓國', SK海力士: '韓國', 現代汽車: '韓國', Celltrion: '韓國', KB金融: '韓國', 新韓金融: '韓國', 'SK Square': '韓國', 三星電機: '韓國', 三星SDI: '韓國', 韓亞金融: '韓國',
  豐田: '日本', 三菱UFJ: '日本', Sony: '日本', 日立: '日本', 三井住友金融: '日本', 東京威力科創: '日本', 任天堂: '日本', Keyence: '日本', 迅銷: '日本', 軟銀集團: '日本', 愛德萬測試: '日本', 瑞可利: '日本', 瑞穗金融: '日本', 三菱商事: '日本',
  HDFC銀行: '印度', ICICI銀行: '印度', 信實工業: '印度', 艾司摩爾: '荷蘭'
};

// 依「在哪個幣別買賣」分組。同一個代號在別的交易所可能是另一家公司（倫敦的 COST 是營造商 Costain、
// 東京的四位數字代號跟台股重號），所以幣別對不上就當成沒登記。
// ANY＝COMPOSITION 本來就只看代號、不看幣別的那幾檔：這裡若多看幣別，同一檔的國家與「是不是單一公司」會答不一樣。
// 名單認得的代號使用者改不動國家，所以寧缺勿錯：新增前先核對真實的掛牌代號。
/** @type {Record<string, Record<string, string>>} */
const COMPANIES_BY_CURRENCY = {
  ANY: { AAPL: '蘋果', GOOGL: 'Alphabet', GOOG: 'Alphabet', TSLA: '特斯拉', SPCX: 'SpaceX', SPACEX: 'SpaceX', SMSN: '三星電子' },
  USD: {
    MSFT: '微軟', NVDA: '輝達', AMZN: '亞馬遜', META: 'Meta', AVGO: '博通',
    'BRK A': '波克夏', 'BRK B': '波克夏', 'BRK.A': '波克夏', 'BRK.B': '波克夏', 'BRK-A': '波克夏', 'BRK-B': '波克夏',   // IBKR 用空格、Yahoo 用連字號
    LLY: '禮來', NFLX: 'Netflix', COST: 'Costco', AMD: '超微', TXN: '德儀', QCOM: '高通', MU: '美光', AMAT: '應用材料', LRCX: '科林研發', INTC: '英特爾',
    ASML: '艾司摩爾',
    BABA: '阿里巴巴', TCEHY: '騰訊', PDD: '拼多多', MPNGY: '美團', NTES: '網易', JD: '京東', BIDU: '百度', TCOM: '攜程', BEKE: '貝殼', BYDDY: '比亞迪', XIACY: '小米',
    TSM: '台積電', UMC: '聯電', ASX: '日月光',
    KB: 'KB金融', SHG: '新韓金融',
    TM: '豐田', MUFG: '三菱UFJ', MFG: '瑞穗金融', SONY: 'Sony', HTHIY: '日立', SMFG: '三井住友金融', TELWY: '東京威力科創', TOELY: '東京威力科創', NTDOY: '任天堂', KYCCF: 'Keyence', FRCOY: '迅銷', SFTBY: '軟銀集團',   // TOELY＝TELWY 改名前的代號，舊紀錄還會出現
    HDB: 'HDFC銀行', IBN: 'ICICI銀行'
  },
  TWD: {
    2330: '台積電', 2317: '鴻海', 2454: '聯發科', 2308: '台達電', 2382: '廣達', 2881: '富邦金', 2882: '國泰金', 2891: '中信金', 3711: '日月光', 2303: '聯電', 2383: '台光電', 1303: '南亞'
  }
};

/** 代號 → {公司, 國家, 幣別}。null 原型：代號是使用者打的字。 @type {Record<string, {company: string, country: string, currency: string}>} */
const BY_SYMBOL = Object.create(null);
for (const [currency, companies] of Object.entries(COMPANIES_BY_CURRENCY)) {
  for (const [symbol, company] of Object.entries(companies)) BY_SYMBOL[symbol] = { company, country: COMPANY_REGION[company], currency };
}

/** 多國 ETF／基金存的值：跟 ETF 拆不出國家的那一塊同一桶，不設國家上限。 */
export const MULTI_COUNTRY = '其他';
/** 國家不在下面清單上的公司存的值：刻意不跟 MULTI_COUNTRY 共用，這樣它仍受單一國家上限管。 */
export const UNLISTED_COUNTRY = '名單外國家';
/** 持股 `country` 可存的值（空字串另計＝還沒選）。schema、表單、計算讀同一份。 */
export const COUNTRIES = ['美國', '中國', '香港', '台灣', '日本', '韓國', '印度', '新加坡', '澳洲', '加拿大', '英國', '德國', '法國', '荷蘭', '瑞士', '丹麥', '瑞典', '愛爾蘭', '以色列', '巴西', UNLISTED_COUNTRY, MULTI_COUNTRY];
/** COMPOSITION 拆得出來的國家；其餘國家只算得到直接持有的部分，畫面要照實講。 */
export const ETF_COUNTRIES = ['美國', '中國', '日本', '韓國', '台灣', '印度', '英國', '加拿大', '瑞士', '法國', '德國', '澳洲', '荷蘭'];

/** @typedef {{symbol?: string, layer?: string, currency?: string, country?: string}} CompanyHolding */

/**
 * 登記過的單一公司；不是（含 ETF、沒登記、幣別對不上）就回 null。
 * 沒帶幣別時只比代號（舊資料與只有代號的呼叫端）。
 * @param {CompanyHolding} h
 * @returns {{company: string, country: string, currency: string} | null}
 */
export function knownCompany(h) {
  const hit = BY_SYMBOL[normalizePortfolioSymbol(h.symbol)];
  if (!hit) return null;
  const currency = String(h.currency || '').trim().toUpperCase();
  return hit.currency !== 'ANY' && currency && currency !== hit.currency ? null : hit;
}

/**
 * 把持股歸成「同一家公司」的鍵，也是畫面上的稱呼：平常就是代號；代號跟名單上的公司撞名、幣別卻對不上時
 * 帶幣別（例：COST（GBP）），免得兩家公司的部位加在一起、或一家顯示另一家的價格。
 * 兩邊都不在名單上的同代號分不出是不是同一家，照舊合併（寧可早一點提醒）。
 * @param {CompanyHolding} h
 */
export function companyKey(h) {
  const symbol = normalizePortfolioSymbol(h.symbol);
  return BY_SYMBOL[symbol] && !knownCompany(h) ? `${symbol}（${String(h.currency || '').trim().toUpperCase()}）` : symbol;
}

/**
 * 跟這一筆同一家公司的全部代號（兩種股別、本國股加 ADR）；沒登記的、撞名的那一家，就只有它自己。
 * 單一個股上限管的是「一家公司出事會傷多重」：一個代號算一次的話，同一家拆成兩半，看起來會各自安全。
 * @param {CompanyHolding} h @returns {string[]}
 */
export function companySymbols(h) {
  const known = knownCompany(h);
  return known ? Object.keys(BY_SYMBOL).filter(symbol => BY_SYMBOL[symbol].company === known.company) : [companyKey(h)];
}

/** 個股研究頁的網址；只有撞名的那一家才需要帶幣別。 @param {CompanyHolding} h */
export function stockPageHash(h) {
  const symbol = normalizePortfolioSymbol(h.symbol);
  const currency = companyKey(h) === symbol ? '' : `&currency=${encodeURIComponent(String(h.currency).trim().toUpperCase())}`;
  return `#stock?symbol=${encodeURIComponent(symbol)}${currency}`;
}

/**
 * 研究頁要看哪一家：網址的代號＋幣別。網址沒帶幣別、手上又只有撞名的另一家（舊書籤）時，就看那一家。
 * @param {CompanyHolding} wanted @param {CompanyHolding[]} rows @returns {CompanyHolding[]} 那一家的個股持股
 */
export function rowsOfCompany(wanted, rows) {
  const symbol = normalizePortfolioSymbol(wanted.symbol);
  const stocks = symbol ? rows.filter(row => row && isSingleCompany(row) && normalizePortfolioSymbol(row.symbol) === symbol) : [];
  const same = stocks.filter(row => companyKey(row) === companyKey(wanted));
  if (same.length || wanted.currency || !stocks.length) return same;
  return stocks.filter(row => companyKey(row) === companyKey(stocks[0]));
}

/**
 * 單一個股上限管的是「一家公司出事會傷多重」，跟放在哪一層無關：層是個股、或代號是登記過的單一公司都算。
 * @param {CompanyHolding} h
 */
export const isSingleCompany = (h) => h.layer === 'stock' || knownCompany(h) !== null;

/** 使用者選的國家；沒選或不是合法值回 null。 @param {CompanyHolding} h @returns {string | null} */
const chosenCountry = (h) => h.country && COUNTRIES.includes(h.country) ? h.country : null;

/**
 * ETF 成分表查不到的代號：資產型別與國家。登記名單優先於使用者選的國家——使用者填的值不能蓋過已核對的答案。
 * @param {CompanyHolding} h
 * @returns {{ type: 'equity'|'bond'|'gold', regions: Record<string, number> }}
 */
export function compositionOutsideTable(h) {
  const known = knownCompany(h);
  if (known) return { type: 'equity', regions: { [known.country]: 1 } };
  if (h.layer === 'bond' || h.layer === 'gold') return { type: h.layer, regions: { [MULTI_COUNTRY]: 1 } };
  return { type: 'equity', regions: { [chosenCountry(h) || MULTI_COUNTRY]: 1 } };
}

/**
 * 「還沒選國家」的股票類持股：成分表與名單都認不得、使用者也還沒選。它們暫時落在「其他」＝沒有國家上限在看，
 * 所以畫面與提醒都要把它們點名出來。
 * @param {CompanyHolding} h
 * @param {Record<string, unknown>} composition 呼叫端自己那份 COMPOSITION
 */
export const needsCountry = (h, composition) => !Object.hasOwn(composition, normalizePortfolioSymbol(h.symbol))
  && h.layer !== 'bond' && h.layer !== 'gold' && !knownCompany(h) && !chosenCountry(h);

/** 名單全部代號與它的幣別（考題用）。 @returns {{symbol: string, company: string, country: string, currency: string}[]} */
export const knownCompanies = () => Object.entries(BY_SYMBOL).map(([symbol, hit]) => ({ symbol, ...hit }));
