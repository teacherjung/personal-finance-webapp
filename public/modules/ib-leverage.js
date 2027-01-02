// @ts-check
// IB 融資槓桿的算法：後端 lib/derive.js 的 computeLeverage 與前端 portfolio-model.js 的 buildPortfolioModel 都呼叫這一份，
// 總覽與投資組合頁才不會對同一件事說兩個數字。
//
// 借款＝上次「IBKR 同步」那份報表的負現金；股票＝同一份報表的股票總額，加上每一檔從報表的收盤價到現在漲跌了多少。
// 為什麼不直接用報表的總額：那是報表那天的價，股價跌了它不會動，該警告的時候不會變紅。
// 為什麼不直接加總持股表：出清或被強制平倉的持股，同步後要使用者按「移除」才會離開持股表；還留著就會被當成還有，
// 槓桿因此偏低，是最危險的那個方向。持股表收不進來的那幾檔（系統不支援的幣別）也只有總額裡才有。
import { dateText, isRealDate, literalDay, whenText } from './calendar-date.js';
import { fxFor } from './fx-rates.js';
import { addUp, amountOf, fraction, tidy } from './money-math.js';
import { normalizePortfolioSymbol as keyOf } from './portfolio-symbol.js';

/** @typedef {import('./fx-rates.js').FxTable} FxTable */
/** @typedef {{ symbol?: string, currency?: string, quantity?: number|string, price?: number|string|null, priceAt?: string, quoteSymbol?: string, source?: string }} IbHolding */
/** @typedef {{ currency?: string, balance?: number|string, ibCashCur?: string }} IbAccount */
/** @typedef {{ symbol: string, quantity: number, value: number }} IbMark 報表上的一檔：股數、照報表的收盤價值多少（用帳戶的基準幣別算，跟報表的總額同一種錢） */
/**
 * 數字是照什麼算的，畫面寫說明用。
 * @typedef {Object} IbBasis
 * @property {string|null} syncedAt 借款是哪一刻同步的；報表沒有淨值那一段、改照銀行帳戶頁的 IBKR 現金算（stockBy＝table），或帳本沒記到同步時間時是 null
 * @property {string|null} reportDay 報表是哪一天的（YYYY-MM-DD）；讀不出來是 null
 * @property {'marks'|'old'|'unpriced'|'empty'|'table'} stockBy 股票：marks＝報表總額加上每一檔的漲跌；old＝舊版程式同步的，沒有逐檔紀錄；
 *   unpriced＝報表上沒有一檔算得出市值（沒給市價、沒寫幣別，或那一檔、帳戶本身的幣別不支援）；empty＝報表上已經沒有股票；table＝報表沒有淨值那一段，直接加總持股表
 * @property {string|null} pricedAt 算進去的那幾檔，最新的股價是哪一刻的；一檔都不知道是哪一刻的時是 null
 * @property {string[]} behind 有報價代號、股價卻沒有跟上的是哪幾檔。這三份名單裡的，跌了槓桿也看不到，畫面要點名
 * @property {string[]} uncoded 沒有報價代號的是哪幾檔：股價不會自己動
 * @property {string[]} unmarked 停在報表那天的值的是哪幾檔：報表上算不出市值的（沒給市價、幣別不支援或沒寫），或持股表上找不到它、現價是空白的
 */

const DAY_MS = 86_400_000;

/**
 * 那個價是哪一天的，拿來跟報表的日子比誰新。用 UTC：美股、倫敦、東京的交易時段都落在同一個 UTC 日子裡，換成台灣時間的話美股收盤已經是隔天。
 * 沒有、或在未來（電腦的時鐘曾經快過頭）回 null：信了未來的時間，之後的報表都蓋不掉它。留一天給雲端版伺服器跟瀏覽器的時鐘差。
 * @param {unknown} at
 */
export function priceDay(at) {
  const moment = Date.parse(String(at ?? ''));
  return moment < Date.now() + DAY_MS ? new Date(moment).toISOString().slice(0, 10) : null;
}

/** 報表是哪一天的；讀不出來回 null。 @param {any} equity settings.ib.lastEquity */
export function reportDay(equity) {
  const day = String(equity?.date || '').replace(/^(\d{4})(\d{2})(\d{2})$/, '$1-$2-$3');
  return isRealDate(day) ? day : null;
}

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

/**
 * 同步時記下報表上每一檔的股數與市值，之後的漲跌都從這裡算起。換成基準幣別用報表自己的匯率，報表沒附才用帳本上的：
 * 帳本上的可能是好幾天前的，接著抓到新匯率時，報表總額已經算進去的那一段匯率變動會再加一次。
 * @param {(IbHolding & { fxRateToBase?: number })[]} reported 報表有給市價的那幾檔，price＝報表的收盤價 @param {FxTable} table @param {string} base 帳戶的基準幣別 @returns {IbMark[]}
 */
export function ibMarks(reported, table, base) {
  const { rate } = fxFor(table, base);
  return reported.flatMap(holding => {
    const quantity = Number(holding.quantity), twd = worth(holding, quantity, table);
    const value = twd && (holding.fxRateToBase ? quantity * Number(holding.price) * holding.fxRateToBase : rate && twd / rate);
    return value ? [{ symbol: keyOf(holding.symbol), quantity, value }] : [];
  });
}

/** @param {IbHolding[]} holdings @param {FxTable} table */
const tableSum = (holdings, table) => addUp(holdings.map(each => worth(each, Number(each.quantity || 0), table) ?? 0));

/**
 * 算進去的那幾檔，股價是哪一刻的、哪幾檔沒有跟上最新的那一檔。沒有 priceAt 的當成報表那天的：是報表的收盤價，或換過報價代號、還沒重抓。
 * 抓到過的，差超過一個星期才算停住：各國休市的日子不同，英國的聖誕、日本的黃金週會跟美股差到五、六天。
 * @param {IbHolding[]} counted @param {string|null} reported 報表是哪一天的
 */
function priceAge(counted, reported) {
  const rows = counted.map(({ symbol, quoteSymbol, priceAt }) => {
    const own = priceDay(priceAt);
    return { name: String(symbol || ''), coded: Boolean(quoteSymbol), own, at: Date.parse(String(priceAt)), day: Date.parse(own ?? reported ?? '') || 0 };
  });
  const newest = Math.max(0, ...rows.map(each => each.day)), moments = rows.filter(each => each.own).map(each => each.at);
  const names = (/** @type {(each: { coded: boolean, own: string|null }, lag: number) => boolean} */ which) => rows.filter(each => which(each, (newest - each.day) / DAY_MS)).map(each => each.name);
  return {
    pricedAt: moments.length ? new Date(Math.max(...moments)).toISOString() : null,
    behind: names(({ coded, own }, lag) => coded && lag > (own ? 7 : 0)),
    uncoded: names(({ coded, own }, lag) => !coded && (!own || lag > 0)),
  };
}

/**
 * @param {{ ib?: { lastEquity?: any, lastSync?: string|null } }} settings
 * @param {IbHolding[]} holdings @param {IbAccount[]} accounts @param {FxTable} table
 * @returns {{ stock: number, loan: number, net: number, leverage: number, basis: IbBasis }} 台幣，都取到第六位小數，跟總資產、總負債裡的同一筆錢才會寫得一樣；有借款而淨值不是正的，leverage＝Infinity
 */
export function ibLeverage(settings, holdings, accounts, table) {
  const equity = settings.ib?.lastEquity, mine = holdings.filter(each => each.source === 'ib'), found = bySymbol(holdings);
  // 持股>0、**或**現金為負（欠款）就採用報表（Codex r10#1）：全部被平倉只剩負現金＝持股市值是合法的 0，
  // 只看 stock>0 會退回帳戶自算，而 IB 現金帳戶剛被同步歸零，結果變成「沒有借款」。
  const official = Boolean(equity) && (Number(equity.stock) > 0 || Number(equity.cash) < 0);
  // 報表的金額是用帳戶的基準幣別寫的（用舊版程式同步的沒記，當成美元）。系統換算不了的照美元換：金額不準，但股票與借款錯得一樣多，
  // 倍數還是報表那天的。那個總額不是真的台幣，所以每一檔的漲跌不可以加進去，也不可以拿它跟持股表比大小
  const base = fxFor(table, equity?.currency || 'USD'), rate = base.rate ?? table.rates.USD;
  /** 報表上的每一檔，加上它現在值多少（now；持股表上找不到、或沒有現價可用是 null）。 @type {(IbMark & { now: number|null })[]} */
  const marks = !official || base.missing || !Array.isArray(equity.positions) ? [] : equity.positions.map((/** @type {IbMark} */ each) => ({ ...each, now: worth(found.get(each.symbol), each.quantity, table) }));
  const priced = mine.filter(each => worth(each, Number(each.quantity || 0), table));   // 表上算得進去的：有現價、股數不是 0
  const total = official ? tidy((Number(equity.stock) || 0) * rate) : 0;
  const stock = !official ? tableSum(priced, table)
    // 沒有逐檔紀錄時，持股表加總跟報表總額取小的。加總看得到下跌，但表上可能還留著已經出清的，只用它會把本來該有的警告關掉
    // ——全部被平倉、只剩欠款時最嚴重（總額是 0，表上卻還有）。表上一檔都沒有，就只剩報表總額可用；有幾檔、
    // 買的跟放空的剛好相抵是 0，不是一檔都沒有。
    : !marks.length ? (base.missing || !priced.length ? total : Math.min(tableSum(priced, table), total))
      // 現在有現價的那幾檔，先用報表的幣別扣掉當時的值，剩下的（now 是 null，停在報表那天的）換成台幣，再一檔一檔加現在的值。
      // 每一檔先換成台幣再扣的話，匯率會把尾數放大，全部都有現價時也跟投資組合的合計差一點
      : addUp([amountOf([[Number(equity.stock) || 0, rate], ...marks.map(({ value, now }) => [now === null ? 0 : -value, rate])]), ...marks.map(({ now }) => now ?? 0)]);
  const debts = (official ? [-(Number(equity.cash) || 0) * rate]
    : accounts.flatMap(each => { const f = fxFor(table, each.currency); return !each.ibCashCur || f.missing ? [] : [-(Number(each.balance) || 0) * f.rate]; })).filter(each => each > 0);
  const loan = debts.length ? Math.max(addUp(debts), 1e-6) : 0;   // 再少也是欠款：收成 0 的話，股票歸零時的「淨值為負」會變成「沒有借款」
  const net = addUp([stock, -loan]), reported = official ? reportDay(equity) : null;   // 沒採用的那份報表，日子也不可以拿來比股價新舊
  const stockBy = !official ? 'table' : marks.length ? 'marks' : !total ? 'empty' : Array.isArray(equity.positions) ? 'unpriced' : 'old';
  return { stock, loan, net, leverage: loan > 0 ? (net > 0 ? fraction([[stock]], [[net]]) : Infinity) : 1, basis: {
    syncedAt: official ? settings.ib?.lastSync ?? null : null,
    reportDay: reported,
    stockBy,
    ...priceAge(marks.length ? marks.flatMap(({ symbol, now }) => (now === null ? [] : found.get(symbol) ?? [])) : priced, reported),   // 沒有現價、股數是 0 的沒算進去，它的時間不可以拿來講別檔
    unmarked: stockBy === 'marks' ? [...new Set([...(equity.unmarked ?? []), ...marks.filter(each => each.now === null).map(each => each.symbol)])] : [],
  } };
}

/** 借款是哪天同步的（「11/20」），寫在槓桿旁邊：股票跟著股價天天動，借款要等下次同步才會換，不寫出來會以為兩個都是今天的。
 * @param {{ syncedAt: string|null }} basis @param {Date} [now] @returns {string|null} 不是照報表算的、或沒有日期，回 null */
export const loanDay = ({ syncedAt }, now = new Date()) => dateText(syncedAt, now);

/** 還了款、按了同步卻沒變，會以為算錯：IBKR 的報表只到前一個交易日，當天還的款要等隔天的報表。 */
export const LOAN_LATER = '還款或買賣之後，等隔天 IBKR 出了報表，再按一次「IBKR 同步」才會換。';

/** 借款那一半是怎麼來的，總覽與投資組合頁共用這一句。 @param {IbBasis} basis @param {Date} [now] */
export function loanNote(basis, now = new Date()) {
  if (basis.stockBy === 'table') return 'IBKR 現金帳戶裡的負餘額。';
  const day = loanDay(basis, now), upTo = literalDay(basis.reportDay, now);
  return `${day ? `${day} ` : '上次'}同步的金額${upTo ? `（報表到 ${upTo}）` : ''}。`;
}

/** 股票那一半是怎麼算的，總覽與投資組合頁共用這一句。 @param {IbBasis} basis @param {(v: any) => string} esc @param {Date} [now] */
export function stockNote(basis, esc, now = new Date()) {
  const { stockBy } = basis, day = loanDay(basis, now), upTo = literalDay(basis.reportDay, now), priced = whenText(basis.pricedAt, now);
  if (stockBy === 'empty') return 'IBKR 的報表上已經沒有股票。';
  // 這兩種只能說「漲了不會跟」，不可以保證跌了一定會跟：表上還留著已經出清的那幾檔時，跌幅要先吃掉它們的市值才看得到
  if (stockBy === 'old') return `${day ? `${day} 那次` : '上次'}同步還沒有記下每一檔的股價，所以股價漲了，這裡暫時不會跟。按一次「IBKR 同步」就好。`;
  if (stockBy === 'unpriced') return 'IBKR 的報表上，沒有一檔算得出市值，所以股價漲了，這裡不會跟。到 IBKR 的 Flex Query，看 Open Positions 有沒有勾 Mark Price 和 Currency、Account Information 有沒有勾 Currency，勾好再同步一次；都勾了還是這樣，就是那幾檔、或帳戶的基準幣別這裡不支援。';
  const price = priced ? `最近的股價（到 ${priced}；休市時是收盤價）` : `投資組合上的現價${stockBy === 'marks' ? `（${upTo ? `報表到 ${upTo}，` : ''}之後還沒抓到新的股價）` : ''}`;
  const about = (/** @type {string[]} */ names, /** @type {string} */ said) => (names.length ? `${names.slice(0, 3).map(esc).join('、')}${names.length > 3 ? ` 等 ${names.length} 檔` : ' '}${said}` : '');
  return `${stockBy === 'table' ? 'IBKR 持股' : `${day ? `${day} ` : '上次'}同步`}的股數，乘${price}。`
    + about(basis.behind, '還是舊的股價：到「投資組合」按「更新報價」再抓一次；還是不行，就檢查報價代號（那一國正好放假的話不用管）。')
    + about(basis.uncoded, '沒有報價代號，股價不會自己更新：到「投資組合」填上才會跟著動。')
    + about(basis.unmarked, '停在報表那天的值，股價變了這裡也不會跟。');
}
