// @ts-check
// IBKR Flex Query 同步（B2 服務層）：持倉合併進 holdings、現金更新到帳戶、
// 官方淨值/現金流/成交紀錄寫入 settings.ib 與 ibTrades。失敗直接 throw（路由層轉 400）。
import { getDb, saveDb, getSettings, uid } from '../repo.js';
import { fetchFlex, UNREADABLE } from '../ib.js';
import { CURRENCIES } from '../schema.js';
import { incomePeriodDates, IB_INCOME_PERIOD_BASIS } from '../../public/modules/ib-income-period.js';
import { resolveFxTable, fxFor } from '../../public/modules/fx-rates.js';   // 匯率表唯一實作（丙-2）
import { ibMarks, priceDay } from '../../public/modules/ib-leverage.js';
import { normalizePortfolioSymbol as keyOf } from '../../public/modules/portfolio-symbol.js';
import { normalizeIbTrade, isOfficialRef, baseRef, reconcileFingerprintRows, ibDate } from './security-trades.js';
import { nowLocal } from './snapshot.js';

/**
 * ibTrades 鏡像的合併：這份報表涵蓋的日期範圍內以新報表為準，範圍外的舊成交留著。
 * 為什麼不整包取代：Flex 一次最多一年，整包取代會讓一年前的已實現損益從交易摘要與 XIRR 消失
 * （William 2026-12-16 選「從現在起不丟舊交易」）。日後補匯更早期間的報表也走這條：只換它自己那段。
 * 範圍：期間兩端都讀得到、起日不晚於迄日時＝報表期間本身。新成交日期跑出期間外時只換那一天的舊列，免得同一筆算兩次；
 * 不可把範圍拉長到那一天，否則期間與那一天之間的舊歷史整段被清掉（Antigravity #778 掃描實測：一筆 2023 年日期的成交
 * 清掉 2024、2025 年的舊成交）。期間只讀得到一端時，範圍＝那一端與新成交日期的最早到最晚；起日晚於迄日（倒置）時
 * 兩端都不算，只看新成交日期。舊列日期讀不到的，有範圍時一律換掉，不讓它永遠留著又跟新報表重複。
 * 日期只認 ibDate 認得的寫法（八碼、ISO；securityTrades 同一把尺）。Flex 若設成別種日期格式，期間與成交日
 * 全都讀不到＝沒有範圍可比：有新成交就整包換成新報表（與改版前同，保不住更早的成交），不可把新報表接在
 * 舊的後面——同一份報表每同步一次就多一份、損益跟著加倍（Codex #778 r1#1 實測）。沒有新成交就舊的全留。
 * 守不到：報表若漏勾 Trades 區塊、期間內回 0 筆，期間內的舊成交照樣被清掉（與整包取代同）。期間外那一天整天換掉：
 * 成交列沒有識別碼可比，那天沒被重報的其他舊成交會一起換掉。期間不完整或倒置時，新成交日期本身跨得很開，中間的舊成交照樣被換掉。
 * @param {any[]|undefined} oldTrades 舊備份可能缺這個集合
 * @param {any[]} newTrades
 * @param {{from?: unknown, to?: unknown}|null|undefined} period
 * @returns {any[]}
 */
export function mergeIbTrades(oldTrades, newTrades, period) {
  const incoming = Array.isArray(newTrades) ? newTrades : [];
  const previous = Array.isArray(oldTrades) ? oldTrades : [];
  const isDay = /** @returns {d is string} */ (/** @type {string|null} */ d) => d != null;
  const newDays = [...new Set(incoming.map(t => ibDate(t?.date)).filter(isDay))];
  const pFrom = ibDate(period?.from), pTo = ibDate(period?.to);
  const fullPeriod = pFrom != null && pTo != null;
  let from, to;
  if (fullPeriod && pFrom <= pTo) { from = pFrom; to = pTo; }
  else {
    const bounds = [...(fullPeriod ? [] : [pFrom, pTo].filter(isDay)), ...newDays].sort();
    if (!bounds.length) return incoming.length ? [...incoming] : [...previous];
    from = bounds[0]; to = bounds[bounds.length - 1];
  }
  const replacedDays = new Set(newDays);
  const kept = previous.filter(t => {
    const d = ibDate(t?.date);
    return d != null && (d < from || d > to) && !replacedDays.has(d);
  });
  return [...kept, ...incoming];
}

const ticker = (/** @type {any} */ s) => String(s || '').toUpperCase().trim();
const r2 = (/** @type {any} */ x) => Math.round(Number(x || 0) * 100) / 100;   // 金額統一到小數點後兩位
/** 帳上的成交照這次報表更新時，留著第一次的這幾格。 */
const KEEP = new Set(['id', 'importBatch', 'importedAt', 'sourceRef']);
/** 舊官方鍵沒有帳戶指紋（ib|txn|{id}）→ 用該列自帶的 sourceAccountId 補上（Codex S2r1#4）。冪等：補過的識別碼前面已有指紋段，不再重寫。 @param {any} row @returns {any} */
const fullRef = (row) => {
  const m = String(row.sourceRef || '').match(/^ib\|(txn|trd|exe)\|([^|]+)$/);
  return m && row.sourceAccountId ? `ib|${m[1]}|${row.sourceAccountId}|${m[2]}` : row.sourceRef;
};
/** 這一筆成交為什麼不進查帳（secSkippedReasons 的鍵）；進得去的是空字串。 @param {ReturnType<typeof normalizeIbTrade>} t */
const whyNot = (t) => {
  if (!t) return 'badRow';                                                                       // 缺成交日/代號/數量（含假日曆日）
  if (t.flags.unknownType) return 'cancelOrUnknown';                                             // BUY (Ca.) 取消列等：不猜方向
  if (t.flags.missingAccount) return 'missingAccount';                                           // 空指紋會跨帳戶互撞去重
  if (t.flags.missingCurrency) return 'missingCurrency';                                         // 缺幣別**不猜 USD**（Codex S2r1#1）
  if (t.flags.missingCore) return 'missingCore';                                                 // 缺價/成交額/應收付＝不可入庫
  if (!CURRENCIES.includes(String(t.currency).toUpperCase())) return 'unsupportedCurrency';      // 幣別牆
  // 手續費幣別也要過牆（Codex S3r2#1，高）：漏驗會讓這筆一路走到寫入櫃檯被枚舉檢查 throw——
  // 同步是一次原子寫入，等於一筆 EUR 手續費炸掉整次同步（持股/現金全失敗）。提早跳過＋回報。
  return t.commissionCurrency && !CURRENCIES.includes(String(t.commissionCurrency).toUpperCase()) ? 'unsupportedFeeCurrency' : '';
};

const coded = (/** @type {any} */ text) => String(text).includes('&#');
/** 編號的寫法（`CSP&#88;`）全部換成字，換到沒有為止。帳上那一個只有一部分是編號、別的是字面，兩邊換完還是一樣。 @param {any} text */
const spelled = (text) => {
  for (let now = String(text ?? ''); ;) {
    const was = now;
    now = was.replace(/&#(?:x([\da-f]+)|(\d+));/gi, (ref, hex, ten) => { const n = hex ? parseInt(hex, 16) : Number(ten); return n <= 0x10FFFF ? String.fromCodePoint(n) : ref; });
    if (now === was) return `~${ticker(now)}`;
  }
};
/** 寫進帳上的那幾格；兩筆一樣，換過去什麼都不會變。 @param {any} t */
const written = (t) => JSON.stringify(Object.entries(t).filter(([key, value]) => value != null && key !== 'flags' && !KEEP.has(key)).sort());
/** 官方編號是哪一種、幾號（沒有官方編號的，兩個都是空的），和代號以外的內容。帳戶不在裡面，另外比。 @param {any} t */
const naming = (t) => {
  const [, kind = '', id = ''] = /^ib\|(txn|trd|exe)\|(?:[\da-f]{12}\|)?(.+)$/s.exec(String(t.sourceRef || '')) ?? [];
  return { kind, id, body: [t.tradeDate, t.side, t.quantity, t.price, t.netSettlement].join('|') };
};
/** @template T @param {Map<string, T[]>} map @param {string} key @param {T} each */
const put = (map, key, each) => { const list = map.get(key); if (list) list.push(each); else map.set(key, [each]); };
/**
 * 這次報表裡，有沒有一列說不定帳上已經有了、又認不準：硬存會讓同一筆多一份，或蓋掉別的一筆，所以整份停下。
 * 只看 #854 以前讀不懂、會略過的列（別的格子寫成編號、數字有千分位逗號；lib/ib.js 把以前的樣子記在 `&` 底下）。以前就收得進來的不看：那些本來就會這樣，不是多讀懂了才弄出來的。
 * 鍵一模一樣的，就是帳上那一筆。鍵不一樣、卻有下面這三種的，認不準：
 * ①帳上的代號、官方編號是編號寫法：當時原樣存進去，看不出是字面還是編號。②編號一樣（沒有編號的，內容一樣），帳戶指紋不一樣：帳本不留帳戶原文，看不出是兩個帳戶，還是同一個帳戶的兩種寫法。
 * ③內容一樣，一邊有官方編號，另一邊沒有、或是別種編號。
 * 這次的字面就像編號寫法的（`U&amp;#55;`），鍵一樣也不算數，除非換過去什麼都不會變。同一份報表裡，同一個官方編號有兩種內容的也停：後一筆會蓋掉前一筆。 @param {any} db @param {any} data
 */
function cannotTell(db, data) {
  const holdings = /** @type {any[]} */ (db.holdings || []);
  for (const p of data.positions || []) {
    const sym = ticker(p.symbol);
    if (!sym || !['position', 'currency'].some(name => name in (p['&'] ?? {}))) continue;
    const own = holdings.find(h => ticker(h.symbol) === sym);
    const same = () => own.quantity === p.quantity && [['currency', p.currency], ['price', p.marketPrice && r2(p.marketPrice)], ['avgCost', p.avgCost && r2(p.avgCost)]].every(([name, said]) => !said || own[name] === said);
    if (own ? coded(sym) && !same() : holdings.some(h => coded(h.symbol) && spelled(h.symbol) === spelled(sym))) return true;
  }
  /** 鍵 → 這次報表裡的那幾筆。 @type {Map<string, { t: any, account: any }[]>} */ const coming = new Map();
  /** 哪幾個鍵裡有以前會略過的。 @type {Set<string>} */ const late = new Set();
  for (const raw of data.rawTrades || []) {
    const t = normalizeIbTrade(raw);
    if (!t || whyNot(t)) continue;
    put(coming, t.sourceRef, { t, account: raw.accountId });
    if (raw['&'] && whyNot(normalizeIbTrade({ ...raw, ...raw['&'] }))) late.add(t.sourceRef);
  }
  if (!late.size) return false;
  /** 鍵 → 帳上的那幾筆。 @type {Map<string, any[]>} */ const booked = new Map();
  /** 叫什麼（哪一種編號、幾號；哪一種編號、什麼內容）→ 帳上這樣叫的那幾筆的鍵。 @type {Map<string, string[]>} */ const called = new Map();
  for (const row of db.securityTrades || []) {
    if (row.source !== 'ibkr') continue;
    const ref = fullRef(row), key = isOfficialRef(ref) ? ref : baseRef(ref), { kind, id, body } = naming(row);
    put(booked, key, row);
    for (const read of [String, ...(coded(id) ? [spelled] : [])]) put(called, `${kind}|${read(id)}`, key);
    for (const read of [ticker, ...(coded(row.symbol) ? [spelled] : [])]) put(called, `${kind}=${read(row.symbol)}|${body}`, key);
  }
  return [...late].some(key => {
    const group = coming.get(key) ?? [], [{ t, account }] = group, own = booked.get(key) ?? [], { kind, id, body } = naming(t);
    const literal = coded(account) || coded(kind ? id : t.symbol);
    if (kind && new Set([...group.map(each => each.t), ...(literal ? own : [])].map(written)).size > 1) return true;
    if (own.length >= (kind ? 1 : group.length)) return false;   // 帳上夠了，不會多一筆
    const names = [t.symbol, spelled(t.symbol)].flatMap(symbol => ['', 'txn', 'trd', 'exe'].filter(each => !kind || each !== kind).map(each => `${each}=${symbol}|${body}`));
    if (kind) names.push(`${kind}|${id}`, `${kind}|${spelled(id)}`);
    return literal && own.length > 0 || names.some(name => called.get(name)?.some(each => each !== key));
  });
}

// 新代號的預設分層。找不到的先放「個股」：ETF 被當成個股會多一條看得見的提醒、改一次層就好；
// 公司被當成 ETF 則是靜靜逃過單一個股上限。
// ⚠️ 同步點（docs/sync-index.md）：新增 ETF 時，兩份 COMPOSITION（portfolio-exposure.js/derive.js）也要有，而且 COMPOSITION 有的 ETF 這裡也要有；
// 單一公司加在 public/modules/portfolio-companies.js。
export const DEFAULT_LAYER = {
  CSPX: 'core', VUAA: 'core', VUSA: 'core', SPY: 'core', VOO: 'core', IVV: 'core', '00646': 'core',
  QQQM: 'core', QQQ: 'core', XNAS: 'core', CNDX: 'core',
  VWRA: 'core', VT: 'core', IWDA: 'core', SWDA: 'core',
  EIMI: 'satellite', IEMG: 'satellite', VWO: 'satellite', XUSE: 'satellite', EXUS: 'satellite', VXUS: 'satellite', VEA: 'satellite',
  ICHN: 'satellite', KWEB: 'satellite', MCHI: 'satellite', FLXC: 'satellite', CSKR: 'satellite', EWY: 'satellite',
  SJPA: 'satellite', VJPA: 'satellite', EWJ: 'satellite', SMH: 'satellite',
  '0050': 'satellite', '006208': 'satellite', '00719B': 'bond', '00720B': 'bond',
  GOOGL: 'stock', GOOG: 'stock', AAPL: 'stock',
  TSLA: 'stock', SPCX: 'stock', SMSN: 'stock',
  SGLD: 'gold', GLD: 'gold', IAU: 'gold'
};

/**
 * 執行同步；成功回傳前端要的摘要物件、失敗 throw Error。
 * @param {typeof fetchFlex=} fetchImpl 測試用注入點（考題餵合成 Flex 資料；正常執行用預設 fetchFlex）
 */
export async function syncIb(fetchImpl = fetchFlex) {
  // ⚠️ **等待網路請求之前只讀「發請求需要的設定」，整包資料庫等回應之後才讀**（Codex r3#1，高）。
  // 原本一開頭就 getDb() 拿整包、請求結束再把**那份過期快照**整包寫回——Flex Query 要跑好幾秒到幾十秒，
  // 這段期間任何寫入都會被靜默吃掉。Codex 實測：同步進行中寫入的當日日線，同步完成後整個消失。
  // 當天的日線與月快照，最後那次存檔會照新的數字重記；交易這一類被吃掉就不會自己長回來。
  const pre = await getSettings();
  const { flexToken, flexQueryId } = pre.ib || {};
  // 現金流缺 IBKR 匯率時，用設定匯率（沒抓到＝預設值；丙-2）估算為 USD 基準——與交易摘要 tradePnlBase 同一份匯率表（fx-rates.js）。
  // 只有不支援的幣別才回 null（上游列入 skippedNoFx）。
  const fxTable = resolveFxTable(pre);
  const fxToBase = (/** @type {string} */ cur) => {
    const c = String(cur || 'USD').toUpperCase();
    if (c === 'USD') return 1;
    const f = fxFor(fxTable, c);
    return f.missing ? null : f.rate / fxTable.rates.USD;
  };
  let data;
  try { data = await fetchImpl(flexToken, flexQueryId, fxToBase); }
  catch (e) {   // IB 連線/token/Query ID 類＝使用者層預期錯誤 → 標 400（路由原味回應）；其後的內部錯誤不標、交全域中介（Codex#11-2）
    throw Object.assign(new Error(String(/** @type {any} */ (e).message || 'IB 同步失敗')), { status: 400, cause: e });
  }
  // 多帳戶報表擋門（Codex r6#2）：Flex Query 可以圈多個帳戶，但現行彙整假設單帳戶——
  // 持倉會跨帳戶混疊、同代號互相覆蓋，現金與官方淨值只會留「最後一個帳戶」的值，
  // 淨值與槓桿全錯。在寫入任何東西之前整包拒絕，比默默算錯好；要支援多帳戶＝屆時再依帳戶彙總。
  if (Number(data.statementCount) > 1) {
    // 訊息依「去重帳戶數」分流（Codex r7#3）：節點數≠帳戶數——同帳戶的 Model-by-Model bundle 也是多
    // statement。兩種都整包拒絕（刻意 fail-closed：bundle 的持倉可能整體＋分模型重複列出，彙整會重複計算），
    // 但要把話說對，使用者才修得對地方。
    const msg = Number(data.accountCount) > 1
      ? `這份 Flex Query 內含 ${data.accountCount} 個帳戶的報表。目前僅支援單一帳戶——多帳戶會讓現金與淨值只剩最後一個帳戶的值、同代號持股互相覆蓋。請在 IBKR 的 Flex Query 設定裡只選一個帳戶（或替每個帳戶各建一個 Query）。`
      : `這份 Flex Query 產出了 ${data.statementCount} 份報表（可能是 Model-by-Model bundle 之類的多 statement 設定）。目前僅支援單一 statement——多份報表的持倉可能重複列出，彙整會重複計算。請把 Query 設定改為單一整體報表。`;
    throw Object.assign(new Error(msg), { status: 400 });
  }
  // 這裡才讀整包：拿到的是「請求期間別人也寫過」的最新狀態，下面只改 IB 擁有的欄位再存回
  const db = await getDb();
  if (cannotTell(db, data)) throw Object.assign(new Error(UNREADABLE), { status: 400 });
  db.holdings = db.holdings || [];
  // 現金帳戶的更新日（William 2026-12-17：沒拿到現金報表就不換日期）：只有這次報表**決定了**那個帳戶的餘額，
  // 才把 `balanceAsOf` 寫成今天、`balanceSource` 標 'ib'；下面沿用舊值的那幾條路一律不碰，畫面那行
  //（public/modules/accounts-model.js balanceAsOfNote）就停在上次真的更新的那天。
  // 不拿 `settings.ib.lastSync` 當這個日期：它在檔尾每次同步都寫，現金報表缺的時候也照樣前進。
  // 日子是電腦當下的當地日（同 lib/services/manual-balance.js）；HOSTED 的伺服器時區另列待辦 FIN-119。
  const today = nowLocal().date;
  const stampIb = (/** @type {any} */ acc) => { acc.balanceAsOf = today; acc.balanceSource = 'ib'; };
  // 幣別牆（Codex 第七輪，高）：IB 同步不可繞過 schema 的幣別枚舉——系統只支援 CURRENCIES 四種，
  // 未支援幣別（EUR/HKD…）寫進去會被 derive 用錯匯率計價（淨值/槓桿偏掉）。
  // 遇到就「跳過＋回報」（看得見的退化勝過默默算錯）；要支援新幣別＝同步擴充 fxRates/fxTable/schema（docs/sync-index.md 同步點）。
  /** @type {string[]} */
  const skippedCurrencies = [];
  /** 缺幣別而沒建立的**新**持股（2026-07-28 修）：既有持股不受影響——
   * 報表有寫幣別才換，沒寫就保住原幣別；壞的只有「新建時 `|| 'USD'`」那一條。
   * 猜錯幣別＝市值、淨資產、投資上限全部靜默算錯，寧可不建並出聲。 @type {string[]} */
  const skippedNoCurrency = [];
  const curOk = (/** @type {any} */ c) => !c || CURRENCIES.includes(String(c).toUpperCase());
  let updated = 0, created = 0;
  /** 報表有給市價的那幾檔 → 報表的收盤價與匯率（槓桿從這裡算起之後的漲跌）。 @type {Map<any, { price: number, fxRateToBase?: number }>} */
  const reported = new Map();
  // 報表是哪一天的。讀不出來就比不出誰新，照報表的寫。
  const reportedDay = ibDate(data.equity?.date) ?? ibDate(data.period?.to);
  for (const p of data.positions) {
    const sym = String(p.symbol || '').toUpperCase().trim();
    if (!sym) continue;
    if (!curOk(p.currency)) { skippedCurrencies.push(`${sym}(${p.currency})`); continue; }
    const h = db.holdings.find(x => String(x.symbol || '').toUpperCase().trim() === sym);   // 兩邊都 trim，避免夾帶空白的符號比不中→重複建立
    if (h) {
      // 報表通常是前一個交易日的收盤價。網頁上的價比它新就留著：蓋回去的話，已經跌掉的那一段會不見，融資槓桿的警告跟著消失。
      const newer = Number(h.price) > 0 && reportedDay !== null && String(priceDay(h.priceAt) ?? '') > reportedDay && (!p.currency || p.currency === h.currency);
      h.quantity = p.quantity;
      if (p.marketPrice) {
        reported.set(h, { price: r2(p.marketPrice), fxRateToBase: p.fxRateToBase });
        if (!newer) { h.price = r2(p.marketPrice); delete h.priceAt; }
      }
      if (p.avgCost) h.avgCost = r2(p.avgCost);
      // 換了幣別，留著的那個價是用舊幣別報的：時間不拿掉的話，下一份有市價的報表會被當成比較舊、寫不進來
      if (p.currency && p.currency !== h.currency) { h.currency = p.currency; delete h.priceAt; }
      h.source = 'ib';
      updated++;
    } else {
      // ⚠️ 新持股**不知道幣別就不建**（2026-07-28 修）：原本 `|| 'USD'` 會把一檔 GBP 標的存成美元，
      // 之後市值、淨資產、單一國家/個股上限全部靜默算錯。既有持股不走這條路（上面保住原幣別）。
      if (!p.currency) { skippedNoCurrency.push(sym); continue; }
      // 新持股與既有持股同口徑：價格/均價「有值才設」（缺市價時不寫入誤導性的 0，避免靜默把市值算成 0）
      /** @type {any} */
      const nh = {
        id: uid(), symbol: sym, name: p.description || sym,
        layer: /** @type {any} */ (DEFAULT_LAYER)[sym] || 'stock',
        currency: p.currency, quantity: p.quantity, quoteSymbol: '', source: 'ib'
      };
      if (p.marketPrice) { nh.price = r2(p.marketPrice); reported.set(nh, { price: nh.price, fxRateToBase: p.fxRateToBase }); }
      if (p.avgCost) nh.avgCost = r2(p.avgCost);
      db.holdings.push(nh);
      created++;
    }
  }
  // 各幣別現金 → 更新（或建立）帶 ibCashCur 標記的現金帳戶（同樣過幣別牆）
  const cashSeen = new Set();
  for (const [cur, cash] of Object.entries(data.cashByCurrency || {})) {
    if (!isFinite(cash)) continue;
    if (!curOk(cur)) { skippedCurrencies.push(`現金(${cur})`); continue; }
    cashSeen.add(cur);
    let acc = (db.accounts || []).find(a => a.ibCashCur === cur);
    if (!acc) {
      acc = { id: uid(), name: `IBKR ${cur} 現金`, type: 'cash', class: '現金', currency: cur, ibCashCur: cur, balance: 0 };
      (db.accounts = db.accounts || []).push(acc);
    }
    acc.balance = r2(cash);
    acc.currency = cur;
    stampIb(acc);
  }
  // 這次報表沒出現、但過去由 IB 同步建立的現金幣別 → 歸零（Codex r4#3）：
  // 原本只更新「有出現的幣別」，一旦某幣別現金全部提領/轉走、下次報表不再列它，
  // 帳上就永久殘留舊餘額，淨資產無聲虛增（實測：USD 現金 1000 提光後，同步後仍是 1000＝虛增 32000 TWD）。
  // ⚠️ 只在 Cash Report「確實有各幣別明細」時歸零（Codex r5#2 收緊，原判準＝區塊存在）——
  // 兩種「沒資料」都不可當成「現金為 0」：①整個區塊缺失（設定漏勾/查詢失敗）
  // ②區塊在、卻只有 BASE_SUMMARY 彙總列（部分報表的長相：彙總非零、明細空白），
  // 舊判準會在這種報表把真實 IB 現金全部歸零，淨值與融資數字嚴重失真。
  // 兩者都保留舊值並回報（看得見的退化勝過無聲的錯）。
  let cashZeroed = 0;
  let cashCollapsed = 0;         // 彙總入帳時被「折疊」歸零的其他幣別帳戶數（Codex r7#2：與真歸零分開，
                                 // 否則前端同時說「已合併顯示」與「可能已提領/轉走」自相矛盾）
  let cashBaseUnsupported = '';  // 基準幣別判定得出但系統不支援（如 EUR）——與「缺 Account Information」是不同的病
  let cashSummaryMissing = false;   // 基準幣別齊全、但彙總列沒有可用金額（Ending Cash 欄缺）——又是另一種病（Codex r8#1）
  let cashFromSummary = false;
  const cashReportMissing = !data.hasCashReport;
  const cashDetailIncomplete = Boolean(data.cashDetailIncomplete);
  // 「明細列存在但全部讀不到」也要排除在彙總折疊流程之外（Codex r10#4）：r9 的 `!cashDetailIncomplete`
  // 護欄只裝在「真明細歸零」那條（下面第一分支），明細全滅時 hasCashDetail=false 會落到第二分支
  // （只有彙總列）把其他幣別現金折疊歸零——與「資料不完整、沿用舊值」的回報自相矛盾。加上 && !cashDetailIncomplete
  // 後：明細全滅 → 兩分支都跳過、保留舊值；真正「只有彙總列、無任何明細」（cashDetailIncomplete=false）仍照走。
  let cashDetailMissing = Boolean(data.hasCashReport && !data.hasCashDetail && !cashDetailIncomplete);
  if (data.hasCashDetail && !cashDetailIncomplete) {
    for (const a of db.accounts || []) {
      if (a.ibCashCur && !cashSeen.has(a.ibCashCur)) {
        if (Number(a.balance) !== 0) { a.balance = 0; cashZeroed++; }
        stampIb(a);   // 明細完整卻沒列出＝報表說這個幣別是 0；本來就是 0 的也是這次報表確認的
      }
    }
  } else if (cashDetailMissing) {
    // 只有 BASE_SUMMARY 的報表也是**合法**的（Codex r6#1）：基準幣別的總額本來就住在彙總列，
    // 一律當「資料不完整」會讓這種設定的現金永遠不更新（首次同步甚至連帳戶都建不出來）。
    // 基準幣別判定得了（AccountInformation）且彙總金額有效 → 以「基準幣別彙總現金」**原子取代**
    // 全部 IB 現金（把其他幣別現金帳戶歸零，避免與過去的明細餘額重複計算）；
    // 判定不了 → 維持保留舊值＋警告（r5#2 的保守路線不變，那才是「真的沒資料」）。
    const base = String(data.baseCurrency || '').toUpperCase();
    if (base && curOk(base) && Number.isFinite(data.baseSummaryCash)) {
      let acc = (db.accounts || []).find(a => a.ibCashCur === base);
      if (!acc) {
        acc = { id: uid(), name: `IBKR ${base} 現金`, type: 'cash', class: '現金', currency: base, ibCashCur: base, balance: 0 };
        (db.accounts = db.accounts || []).push(acc);
      }
      acc.balance = r2(data.baseSummaryCash);
      acc.currency = base;
      stampIb(acc);
      for (const a of db.accounts || []) {
        // 記在 cashCollapsed 不是 cashZeroed（Codex r7#2）：這些幣別不是「提領/轉走」，
        // 是被折疊進基準幣別彙總——兩種語意前端要說不同的話
        if (a.ibCashCur && a.ibCashCur !== base) {
          if (Number(a.balance) !== 0) { a.balance = 0; cashCollapsed++; }
          stampIb(a);   // 折進基準幣別彙總＝這次報表決定它是 0
        }
      }
      cashFromSummary = true;
      cashDetailMissing = false;   // 有拿到可用的現金資料，不再是「缺明細」警告，改回報 cashFromSummary
    } else if (base && !curOk(base)) {
      cashBaseUnsupported = base;  // 判定得出但不支援（EUR…）→ 保留舊值；提示「幣別不支援」而非「缺欄位」（Codex r7#2）
      cashDetailMissing = false;
    } else if (base) {
      // 基準幣別齊全、彙總金額卻無效（Cash Report 沒輸出 Ending Cash 之類的金額欄）→ 保留舊值；
      // 這不是「缺 Account Information」，提示要指向金額欄位（Codex r8#1）
      cashSummaryMissing = true;
      cashDetailMissing = false;
    }
  }
  // 曾由 IB 同步、但這次報表已找不到的持股 → 可能已出清，回報給前端確認
  const seen = new Set(data.positions.map(p => String(p.symbol || '').toUpperCase().trim()));
  const missing = db.holdings
    .filter(h => h.source === 'ib' && !seen.has(String(h.symbol || '').toUpperCase().trim()))
    .map(h => ({ id: h.id, symbol: h.symbol }));
  // 缺席的區塊要「清空」而不是留舊值：看得見的退化（fallback/卡片消失）勝過
  // 默默拿過期的官方淨值算槓桿與斷頭距離。必要的 Flex 區塊清單見設定頁說明。
  // 深層驗證 stock/cash 為數字（與 /api/import 同標準）：壞值→丟棄 lastEquity 走 fallback 自算，
  // 而不是讓 NaN cash 使 computeLeverage 誤判「無融資」、把融資風險藏起來。
  const eq = data.equity;
  // ⚠️ 守衛後**重建**物件、把欄位明確收斂成 number（Codex #407 r3 High）：
  //    parser 自 2026-08-05 起對缺欄／空白回 null（嚴格取值），直接指派原物件會讓型別
  //    變成 number|null 而與 IbEquity 契約衝突；放寬 IbEquity 允許 null 是錯的方向——
  //    那會削弱「壞官方淨值整包清成 null」這個資料契約（stock 與 cash 只有兩種：都在，或整包不存在）。
  // 報表的金額是用帳戶的基準幣別寫的。報表沒寫是哪一種（沒勾 Account Information）時，換算匯率剛好是 1 的那一檔就是用它計價的；
  // 有匯率、卻沒有一檔是 1，就是看不出來：猜成美元的話，每一檔的漲跌會用別種錢加進總額。
  const currency = data.baseCurrency || data.positions.find(p => p.fxRateToBase === 1)?.currency || (data.positions.some(p => p.fxRateToBase) ? 'UNKNOWN' : 'USD');
  const positions = ibMarks([...reported].map(([h, said]) => ({ ...h, ...said })), resolveFxTable(db.settings), currency);
  // 報表上有、但算不出市值的（沒給市價、幣別不支援、沒寫幣別）：它們停在股票總額裡，跌了槓桿看不到，畫面要點名。
  // 逐列看：同一個代號可能兩列幣別不同，一列算得出來、一列算不出來
  const marked = (/** @type {any} */ p) => p.marketPrice && curOk(p.currency) && positions.some(each => each.symbol === keyOf(p.symbol));
  const unmarked = [...new Set(data.positions.filter(p => Number(p.quantity) && !marked(p)).map(p => keyOf(p.symbol)).filter(Boolean))];
  db.settings.ib.lastEquity = (eq && Number.isFinite(eq.stock) && Number.isFinite(eq.cash))
    ? { stock: Number(eq.stock), cash: Number(eq.cash), currency, date: reportedDay ?? '', positions, unmarked }
    : null;
  db.settings.ib.income = data.income ? {
    dividends: r2(data.income.dividends), paymentInLieu: r2(data.income.paymentInLieu),
    withholdingTax: r2(data.income.withholdingTax), interestPaid: r2(data.income.interestPaid),
    interestReceived: r2(data.income.interestReceived), other: r2(data.income.other),
    count: data.income.count, skippedNoFx: data.income.skippedNoFx || 0,
    // ⚠️ 這份是**逐欄白名單**（不是整包存）：新增的計數欄位漏在這裡＝同步當下的提示看得到、
    // 重新整理之後就消失，而金額總額已經排除了那些筆——「數字少了卻沒有任何註記」正是本專案禁止的默默算錯。
    // 同步點：schema.js 的 ib.income 數字欄清單、lib/types.js 的 IbIncome、前端活動卡與 A4 報表的註記。
    skippedNoCurrency: data.income.skippedNoCurrency || 0,
    estimatedNoFx: data.income.estimatedNoFx || 0, estimatedCurrencies: data.income.estimatedCurrencies || [],
    from: data.period?.from || '', to: data.period?.to || '',
    ...(data.statementCount === 1 && incomePeriodDates(data.period) ? { periodBasis: IB_INCOME_PERIOD_BASIS } : {})
  } : null;
  // 交易摘要與 XIRR 已實現損益修正讀這份；合併規則與理由見 mergeIbTrades。
  db.ibTrades = mergeIbTrades(db.ibTrades, Array.isArray(data.trades) ? data.trades : [], data.period);
  // ---- 證券交易共同集合雙寫（S2，藍圖 §五；與 ibTrades 鏡像同一次 saveDb＝原子）----
  // 語意刻意不同：ibTrades＝報表範圍內整段換新、範圍外保留（規則見 mergeIbTrades；同一份報表連續同步不多出成交，
  // 日期寫法讀得到與讀不到兩種都有題守在 test/ib-trades-history.test.js）；
  // securityTrades＝**重疊期間 upsert、永不刪**（Flex 期間縮短時查帳歷史不消失，藍圖 §六）。
  // 一致性因此是「同步窗內 ibTrades ⊆ securityTrades」而非相等（S1 複審發現：期間縮短後兩邊筆數必然不等，考題驗 ⊆）。
  // fail-closed 分流：unknownType（BUY (Ca.) 取消列等——側 null 不可猜方向）與 missingAccount（空指紋
  // 會跨帳戶互撞去重）**跳過不入庫＋回報筆數**（IB 同步無預覽關卡，比照 skippedCurrencies 看得見的退化）。
  let secTradesAdded = 0, secTradesUpdated = 0;
  /** 分原因跳過計數（Codex S2r1#1/#2：總數以**原始列數**為基準——壞列 normalize 成 null 也要算；
   *  病因各自說對，使用者才知道去 Flex 補勾哪個欄位）。 */
  const secSkippedReasons = { badRow: 0, cancelOrUnknown: 0, missingAccount: 0, missingCurrency: 0, missingCore: 0, unsupportedCurrency: 0, unsupportedFeeCurrency: 0 };
  let secTradesSkipped;
  {
    const rawList = Array.isArray(data.rawTrades) ? data.rawTrades : [];
    const normalized = rawList.map(normalizeIbTrade);
    /** @type {NonNullable<ReturnType<typeof normalizeIbTrade>>[]} */
    const usable = [];
    for (const t of normalized) {
      const why = whyNot(t);
      if (why) secSkippedReasons[why]++;
      else if (t) usable.push(t);
    }
    secTradesSkipped = rawList.length - usable.length;
    db.securityTrades = db.securityTrades || [];
    // 一次性鍵遷移（fullRef）。不遷移＝下次同步全被當新列＝整批重複。
    for (const r of db.securityTrades) { const ref = fullRef(r); if (ref !== r.sourceRef) r.sourceRef = ref; }
    const importedAt = new Date().toISOString();
    const toRow = (/** @type {any} */ t) => {
      const { flags, ...fields } = t;
      void flags;   // 明確丟棄（lint no-unused-vars）
      /** @type {any} */
      const row = {};
      for (const [k, v] of Object.entries(fields)) if (v != null) row[k] = v;   // null 欄位不落庫（schema number/str 不收 null）
      return row;
    };
    // 官方識別碼列：ref 天生唯一 → upsert 就地更新。**整列取代資料欄**（自審 #4：只 Object.assign 非 null
    // 欄會讓「來源已消失/清空的欄位」殘留舊值——例如交割日在新報表消失仍顯示舊日期）；id/批次/時間保留首次。
    /** @type {Map<string, any>} */
    const byRef = new Map(db.securityTrades.map(r => [String(r.sourceRef || ''), r]));
    const official = usable.filter(t => isOfficialRef(t.sourceRef));
    for (const t of official) {
      const row = toRow(t);
      const existing = byRef.get(t.sourceRef);
      if (existing) {
        for (const k of Object.keys(existing)) if (!KEEP.has(k)) delete existing[k];
        Object.assign(existing, row);
        secTradesUpdated++;
      } else {
        db.securityTrades.push({ id: uid(), importBatch: `ib-sync-${importedAt}`, importedAt, ...row });
        byRef.set(t.sourceRef, db.securityTrades[db.securityTrades.length - 1]);
        secTradesAdded++;
      }
    }
    // 指紋列（無官方識別碼）：**內容比對＋計數對帳**（自審三 HIGH 根治）——只插入、永不就地更新既有列；
    // 序號＝庫內該 base 已用最大序＋1（視窗位移/補印插入都不會覆寫或漏記）。
    const fp = usable.filter(t => !isOfficialRef(t.sourceRef));
    if (fp.length) {
      const plan = reconcileFingerprintRows(db.securityTrades, fp);
      for (let i = 0; i < fp.length; i++) {
        if (plan.duplicate[i]) continue;
        db.securityTrades.push({ id: uid(), importBatch: `ib-sync-${importedAt}`, importedAt, ...toRow(fp[i]), sourceRef: plan.insertRefs[i] });
        secTradesAdded++;
      }
    }
  }
  db.settings.ib.lastSync = new Date().toISOString();
  await saveDb(db);
  if (skippedNoCurrency.length) console.warn(`[ib-sync] 跳過「報表沒給幣別」的新持股：${skippedNoCurrency.join(', ')}——請在 Flex Query 的 Open Positions 勾選 Currency 欄後重新同步`);
  if (skippedCurrencies.length) console.warn(`[ib-sync] 跳過未支援幣別（系統僅支援 ${CURRENCIES.join('/')}）：${skippedCurrencies.join(', ')}——要支援請擴充 fxRates/fxTable/schema（docs/sync-index.md 同步點）`);
  if (cashReportMissing) console.warn('[ib-sync] 這份報表沒有 Cash Report 區塊 → 沿用現有現金餘額（不歸零，避免誤清）。若非預期，請確認 Flex Query 有勾 Cash Report。');
  if (cashDetailMissing) console.warn('[ib-sync] Cash Report 只有彙總列、且無法判定基準幣別（報表缺 Account Information）→ 沿用現有現金餘額（不歸零，避免誤清）。請在 Flex Query 勾選 Account Information，或替 Cash Report 開啟幣別明細。');
  if (cashFromSummary) console.warn('[ib-sync] Cash Report 只有彙總列 → 以基準幣別總額入帳（各幣別明細不可得；其他幣別現金帳戶已折疊歸零避免重複計算）。');
  if (cashBaseUnsupported) console.warn(`[ib-sync] Cash Report 只有彙總列、且基準幣別 ${cashBaseUnsupported} 尚未支援（系統僅支援 ${CURRENCIES.join('/')}）→ 沿用現有現金餘額。`);
  if (cashSummaryMissing) console.warn('[ib-sync] Cash Report 只有彙總列、且彙總列沒有可用的金額欄 → 沿用現有現金餘額。請確認 Flex Query 的 Cash Report 有勾 Ending Cash。');
  if (cashDetailIncomplete) console.warn('[ib-sync] Cash Report 有幣別列但部分讀不到（沒寫是哪一種錢，或金額空白/非數字/只有期初）→ 讀得到的已更新，其餘沿用舊值且不歸零。請確認 Cash Report 有勾 Currency 和 Ending Cash。');
  if (secTradesSkipped) {
    const parts = [];
    if (secSkippedReasons.cancelOrUnknown) parts.push(`取消列/未知買賣別 ${secSkippedReasons.cancelOrUnknown}`);
    if (secSkippedReasons.missingCurrency) parts.push(`缺幣別 ${secSkippedReasons.missingCurrency}（請在 Flex Trades 勾 Currency，不猜 USD）`);
    if (secSkippedReasons.missingCore) parts.push(`缺核心金額 ${secSkippedReasons.missingCore}（請勾 Trade Price／Trade Money／Net Cash）`);
    if (secSkippedReasons.missingAccount) parts.push(`缺帳戶識別 ${secSkippedReasons.missingAccount}（請勾 Account ID）`);
    if (secSkippedReasons.unsupportedCurrency) parts.push(`不支援幣別 ${secSkippedReasons.unsupportedCurrency}`);
    if (secSkippedReasons.badRow) parts.push(`缺日期/代號/數量 ${secSkippedReasons.badRow}`);
    console.warn(`[ib-sync] 證券交易集合跳過 ${secTradesSkipped} 筆（${parts.join('；')}）——查帳頁不顯示這些列；ibTrades 鏡像照舊保留供交易摘要/XIRR。`);
  }
  return { ok: true, updated, created, missing, skippedCurrencies, skippedNoCurrency, incomeNoCurrency: data.income?.skippedNoCurrency || 0, cashZeroed, cashCollapsed, cashReportMissing, cashDetailMissing, cashDetailIncomplete, cashFromSummary, cashBaseUnsupported, cashSummaryMissing, secTradesAdded, secTradesUpdated, secTradesSkipped, secSkippedReasons, cash: data.cashByCurrency, equity: data.equity, account: data.account };
}
