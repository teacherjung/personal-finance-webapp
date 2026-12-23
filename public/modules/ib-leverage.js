// @ts-check
// IB 融資槓桿的算法：後端 lib/derive.js 的 computeLeverage 與前端 portfolio-model.js 的 buildPortfolioModel 都呼叫這一份，
// 總覽與投資組合頁才不會對同一件事說兩個數字。
//
// 借款＝上次「IBKR 同步」那份報表的負現金；股票＝同一份報表的股票總額，加上每一檔從報表的收盤價到現在漲跌了多少。
// 為什麼不直接用報表的總額：那是報表那天的價，股價跌了它不會動，該警告的時候不會變紅。
// 為什麼不直接加總持股表：出清或被強制平倉的持股，同步後要使用者按「移除」才會離開持股表；還留著就會被當成還有，
// 槓桿因此偏低，是最危險的那個方向。持股表收不進來的那幾檔（系統不支援的幣別）也只有總額裡才有。
import { dateText, literalDay } from './calendar-date.js';
import { fxFor } from './fx-rates.js';
import { normalizePortfolioSymbol as keyOf } from './portfolio-symbol.js';

/** @typedef {import('./fx-rates.js').FxTable} FxTable */
/** @typedef {{ symbol?: string, currency?: string, quantity?: number|string, price?: number|string|null, priceAt?: string, source?: string }} IbHolding */
/** @typedef {{ currency?: string, balance?: number|string, ibCashCur?: string }} IbAccount */
/** @typedef {{ symbol: string, quantity: number, usd: number }} IbMark 報表上的一檔：股數、照報表的收盤價值多少美元 */
/**
 * 數字是照什麼算的，畫面寫說明用。
 * @typedef {Object} IbBasis
 * @property {string|null} syncedAt 借款是哪一刻同步的；報表沒有淨值那一段、改照銀行帳戶頁的 IBKR 現金算時是 null
 * @property {string|null} reportDay 淨值那一段是哪一天的（YYYY-MM-DD）
 * @property {'marks'|'old'|'unpriced'|'empty'|'table'} stockBy 股票：marks＝報表總額加上每一檔的漲跌；old＝舊版程式同步的，沒有逐檔紀錄；
 *   unpriced＝報表沒有每一檔的市價；empty＝報表上已經沒有股票；table＝報表沒有淨值那一段，直接加總持股表
 * @property {string|null} pricedAt 算進去的那幾檔，最新的股價是哪一刻的；都還是報表的收盤價時是 null
 * @property {string[]} behind 股價沒有跟上那一刻的是哪幾檔：跌了這裡也看不到，畫面要點名
 */

const DAY_MS = 86_400_000;

/** 現在值多少台幣；沒有可用的現價或匯率回 null。 @param {IbHolding|undefined} holding @param {number} quantity @param {FxTable} table */
function worth(holding, quantity, table) {
  const f = fxFor(table, holding?.currency), price = Number(holding?.price);
  return !holding || f.missing || !(price > 0) ? null : quantity * price * f.rate;
}

/** 代號 → 持股表上的那一檔（同代號有兩筆時取前面那筆，跟同步寫入時認的是同一筆）。 @param {IbHolding[]} holdings */
function bySymbol(holdings) {
  /** @type {Map<string, IbHolding>} */ const found = new Map();
  for (const each of holdings) if (!found.has(keyOf(each.symbol))) found.set(keyOf(each.symbol), each);
  return found;
}

/** 同步時記下報表上每一檔的股數與市值，之後的漲跌都從這裡算起。 @param {IbHolding[]} reported 報表有給市價的那幾檔，price＝報表的收盤價 @param {FxTable} table @returns {IbMark[]} */
export function ibMarks(reported, table) {
  return reported.flatMap(holding => {
    const quantity = Number(holding.quantity), twd = worth(holding, quantity, table);
    return twd ? [{ symbol: keyOf(holding.symbol), quantity, usd: twd / table.rates.USD }] : [];
  });
}

/** @param {IbHolding[]} holdings @param {FxTable} table */
const tableSum = (holdings, table) => holdings.reduce((sum, each) => sum + (worth(each, Number(each.quantity || 0), table) ?? 0), 0);

/** 這幾檔的股價是哪一刻的、哪幾檔沒有跟上。差一天以上才算沒跟上；沒有 priceAt＝還是報表的收盤價。 @param {IbHolding[]} counted */
function priceAge(counted) {
  const at = (/** @type {IbHolding} */ each) => Date.parse(each.priceAt ?? '') || 0, latest = Math.max(0, ...counted.map(at));
  return { pricedAt: latest ? new Date(latest).toISOString() : null, behind: counted.filter(each => latest - at(each) > DAY_MS).map(each => String(each.symbol || '')).filter(Boolean) };
}

/**
 * @param {{ ib?: { lastEquity?: any, lastSync?: string|null } }} settings
 * @param {IbHolding[]} holdings @param {IbAccount[]} accounts @param {FxTable} table
 * @returns {{ stock: number, loan: number, net: number, leverage: number, basis: IbBasis }} 台幣；有借款而淨值不是正的，leverage＝Infinity
 */
export function ibLeverage(settings, holdings, accounts, table) {
  const equity = settings.ib?.lastEquity, mine = holdings.filter(each => each.source === 'ib'), found = bySymbol(holdings);
  // 持股>0、**或**現金為負（欠款）就採用報表（Codex r10#1）：全部被平倉只剩負現金＝持股市值是合法的 0，
  // 只看 stock>0 會退回帳戶自算，而 IB 現金帳戶剛被同步歸零，結果變成「沒有借款」。
  const official = Boolean(equity) && (Number(equity.stock) > 0 || Number(equity.cash) < 0);
  /** @type {IbMark[]} */ const marks = official && Array.isArray(equity.positions) ? equity.positions : [];
  const total = official ? (Number(equity.stock) || 0) * table.rates.USD : 0;
  const stock = !official ? tableSum(mine, table)
    // 沒有逐檔紀錄時，持股表加總跟報表總額取小的。加總看得到下跌，但表上可能還留著已經出清的，只用它會把本來該有的警告關掉
    // ——全部被平倉、只剩欠款時最嚴重（總額是 0，表上卻還有）。表上一檔都沒有，就只剩報表總額可用。
    : !marks.length ? Math.min(tableSum(mine, table) || total, total)
      : marks.reduce((sum, { symbol, quantity, usd }) => {
        const now = worth(found.get(symbol), quantity, table);
        return now === null ? sum : sum + now - usd * table.rates.USD;   // 沒有現價可用的那一檔，停在報表那天的值
      }, total);
  const loan = official ? Math.max(0, -(Number(equity.cash) || 0)) * table.rates.USD
    : accounts.reduce((sum, each) => { const f = fxFor(table, each.currency); return !each.ibCashCur || f.missing ? sum : sum + Math.max(0, -(Number(each.balance) || 0)) * f.rate; }, 0);
  const net = stock - loan;
  return { stock, loan, net, leverage: loan > 0 ? (net > 0 ? stock / net : Infinity) : 1, basis: {
    syncedAt: official ? settings.ib?.lastSync ?? null : null,
    reportDay: String(equity?.date || '').replace(/^(\d{4})(\d{2})(\d{2})$/, '$1-$2-$3') || null,
    stockBy: !official ? 'table' : marks.length ? 'marks' : !total ? 'empty' : Array.isArray(equity.positions) ? 'unpriced' : 'old',
    ...priceAge(marks.length ? marks.flatMap(({ symbol }) => found.get(symbol) ?? []) : mine),
  } };
}

/** 借款是哪天同步的（「11/20」），寫在槓桿旁邊：股票跟著股價天天動，借款要等下次同步才會換，不寫出來會以為兩個都是今天的。
 * @param {{ syncedAt: string|null }} basis @param {Date} [now] @returns {string|null} 不是照報表算的、或沒有日期，回 null */
export const loanDay = ({ syncedAt }, now = new Date()) => dateText(syncedAt, now);

/** 還了款、按了同步卻沒變，會以為算錯：IBKR 的報表只到前一個交易日，當天還的款要等隔天的報表。 */
export const LOAN_LATER = '還款或買賣之後，等隔天 IBKR 出了報表，再按一次「IBKR 同步」才會換。';

/** 借款那一半是怎麼來的，總覽與投資組合頁共用這一句。 @param {IbBasis} basis @param {Date} [now] */
export function loanNote(basis, now = new Date()) {
  const day = loanDay(basis, now), upTo = literalDay(basis.reportDay, now);
  return day ? `${day} 同步的金額${upTo ? `（報表到 ${upTo}）` : ''}。` : 'IBKR 現金帳戶裡的負餘額。';
}

/** 股票那一半是怎麼算的，總覽與投資組合頁共用這一句。 @param {IbBasis} basis @param {(v: any) => string} esc @param {Date} [now] */
export function stockNote(basis, esc, now = new Date()) {
  const { stockBy, behind } = basis, day = loanDay(basis, now), upTo = literalDay(basis.reportDay, now), priced = dateText(basis.pricedAt, now);
  if (stockBy === 'empty') return 'IBKR 的報表上已經沒有股票。';
  // 這兩種只能說「漲了不會跟」，不可以保證跌了一定會跟：表上還留著已經出清的那幾檔時，跌幅要先吃掉它們的市值才看得到
  if (stockBy === 'old') return `${day ? `${day} 那次` : '上次'}同步還沒有記下每一檔的股價，所以股價漲了，這裡暫時不會跟。按一次「IBKR 同步」就好。`;
  if (stockBy === 'unpriced') return 'IBKR 的報表沒有每一檔能用的市價，所以股價漲了，這裡不會跟。到 IBKR 的 Flex Query，在 Open Positions 勾選 Mark Price，再同步一次。';
  const price = priced ? ` ${priced} 的股價` : stockBy === 'marks' ? `報表${upTo ? ` ${upTo} ` : '那天'}的收盤價（之後還沒抓到新的股價）` : '投資組合上的現價';
  const names = behind.slice(0, 3).map(esc).join('、') + (behind.length > 3 ? ` 等 ${behind.length} 檔` : ' ');
  return `${day ? `${day} 同步的股數` : 'IBKR 持股的股數'}，乘${price}。${behind.length ? `${names}抓不到新的股價，還是舊的：到「投資組合」逐檔檢查報價代號。` : ''}`;
}
