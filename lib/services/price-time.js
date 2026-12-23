// @ts-check
// 現價是哪一刻的（`holdings.priceAt`）：IBKR 同步與抓報價都拿它比新舊，比較舊的不可以蓋掉比較新的（同步那一半在 ib-sync.js）。
// 編輯持股與「更新報價」按鈕走通用的存檔路由（lib/routes/crud.js），在這裡蓋；瀏覽器送來的時間一律不收。
// 這一支不連網，也不可以 import 會連網的（market-data.js）：存檔路由載入它，連過去就變成能對外連線的路由（test/hosted-auth.test.js 擋著）。
import { roundRate } from '../../public/modules/fx-rates.js';
import { priceDay, reportDay } from '../../public/modules/ib-leverage.js';
import { normalizePortfolioSymbol as keyOf } from '../../public/modules/portfolio-symbol.js';

/** 報價代號 → 抓到過的、成交時間最新的那一筆 { t: 抓到的時刻, price, currency, at: 成交的時刻 }；market-data.js 的 getQuotes 寫，十分鐘內不重抓也是看它。 */
export const quoteCache = new Map();

/** 這三欄認的是「哪一檔、用什麼錢報、照哪個代號抓」：換掉任何一個，原來那個現價就不是這一檔的了。 @param {any} item */
const identity = item => JSON.stringify([item?.symbol, item?.currency, item?.quoteSymbol].map(keyOf));

/**
 * 在 `updateItem`／`addItem` 的 beforeSave 裡呼叫：同步、只動記憶體裡這一筆。數字變了才記成現在：只改名字不是一個新的股價。
 * @param {any} item 這次要寫的那一筆（就地改） @param {any} [prev] 更新前的那一筆；新建時沒有
 */
export function stampPrice(item, prev) {
  if (Number(item?.price) > 0 && Number(prev?.price) !== Number(item.price)) item.priceAt = new Date().toISOString();
  else if (prev && identity(item) !== identity(prev)) delete item.priceAt;
}

/**
 * 把一筆報價寫進持股，連它是哪一刻成交的一起記。開 App 自動抓的與「更新報價」共用。
 * 報價比 IBKR 報表那天舊，現價卻是報表那天或之後的（報表寫的、手填的）：那個代號的報價停住了，不寫、回 false。寫回去的話，
 * 報表已經跌掉的那一段會不見，融資槓桿的警告跟著消失。
 * 沒有 priceAt＝報表的收盤價，除非那份報表根本沒給這一檔市價：那個價是哪一天的沒有人知道，擋不了誰。
 * @param {any} holding @param {{ price: number, at: string }} quote @param {any} settings
 */
export function takeQuote(holding, quote, settings) {
  const equity = settings?.ib?.lastEquity, reported = reportDay(equity) ?? '';
  const priced = !Array.isArray(equity?.positions) || equity.positions.some((/** @type {any} */ each) => each.symbol === keyOf(holding.symbol));   // 舊帳本沒有逐檔紀錄，照報表的收盤價算
  const own = priceDay(holding.priceAt) ?? (priced ? reported : '');
  if (holding.source === 'ib' && Number(holding.price) > 0 && (priceDay(quote.at) ?? reported) < reported && own >= reported) return false;
  holding.price = roundRate(quote.price, 100) ?? quote.price;   // 不到半分錢的照原樣：捨成 0 會被當成沒有現價
  holding.priceAt = quote.at;
  return true;
}

/** 報價是不是用這一檔的幣別報的；Yahoo 沒寫幣別就當作是。 @param {any} holding @param {{ currency?: string }} quote */
export const sameMoney = (holding, quote) => !quote.currency || quote.currency.toUpperCase() === (holding.currency || 'TWD').toUpperCase();

/**
 * 「更新報價」：瀏覽器只把現價送回來。一律換成後端自己最近抓到的那一筆，跟自動抓的走同一套：送回來之前，別的分頁可能又觸發了一次，
 * 或把這一檔的幣別改掉了（幣別對不上的不寫，留著原來的價）。後端沒抓過那個代號（剛重新啟動），才照瀏覽器送來的、當成現在填的。
 * @param {any} item 這次要寫的那一筆（就地改） @param {any} prev @param {any} settings @returns {boolean} 有沒有寫進去；沒有的話要告訴瀏覽器，不然它會說已更新
 */
export function stampQuote(item, prev, settings) {
  const quote = quoteCache.get(item.quoteSymbol);
  if (!quote) { stampPrice(item); return true; }
  item.price = prev.price;
  return sameMoney(item, quote) && takeQuote(item, quote, settings);
}
