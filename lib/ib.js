// @ts-check
// Interactive Brokers Flex Query（唯讀報表服務）串接。
// 只會「讀取」你的持倉與現金，完全不涉及任何下單/轉帳權限。
//
// 設定方式（在 IB Client Portal 內）：
//   Performance & Reports → Flex Queries → 建立一個 "Activity Flex Query"，勾選六個區塊：
//   Open Positions（持倉）、Cash Report（各幣別現金）、Trades（成交，交易摘要/XIRR）、
//   Cash Transactions（股息/利息現金流）、Net Asset Value (NAV) in Base（官方淨值，槓桿/斷頭距離）、
//   Account Information（至少勾 Currency 欄＝帳戶基準幣別——報表現金只有彙總列時靠它判定入帳幣別，Codex r7#1；淨值摘要的金額是哪一種錢也看它）。
//   格式 XML、期間建議 Last 365 Calendar Days。
//   再到 Settings → 取得 Flex Web Service Token。
//   把 Token 與 Query ID 填到網頁的「設定 → IBKR Flex Query 連線」。
import { XMLParser } from 'fast-xml-parser';
import { positiveRate } from '../public/modules/fx-rates.js';
import { CURRENCIES } from './schema.js';
import { assertXmlSize, assertRowLimit, assertXmlRowLimits, readCappedText, assertXmlElementLimit, countXmlRows, XmlTooLargeError } from './parse-limits.js';

const BASE = 'https://ndcdyn.interactivebrokers.com/AccountManagement/FlexWebService';
// 屬性和子標籤讀進來放在同一層。這裡用到的屬性都是小寫開頭、標籤都是大寫開頭，所以大寫開頭的屬性前面加 @：
// 不加的話，`Trades="0"` 會被當成有成交那一段；真的有那一段時，還會把它整段蓋掉。
/** 一個字可以寫成編號：`&#49;` 就是 1，`&#x53;` 就是 S。套件預設原樣留著，股息寫 `&#49;00` 會被算成 0，查詢碼會送錯。所以自己還原，只還原一次；CDATA 裡的是字面，套件不會拿來問。
 * 套件的 htmlEntities 不能用：前面補很多零的照樣留著，XML 不准有的字直接拿掉（`1&#0;2` 變成 12）。XML 不准的、認不得的，在這裡丟出去，整份不收。 */
const NAMED = new Map([['lt', '<'], ['gt', '>'], ['amp', '&'], ['quot', '"'], ['apos', "'"]]);
/** XML 不准的字。解析器不看這個：直接寫在裡面的，它照收，`USD` 後面多一個就對不上 `USD`。
 *  找「有沒有一個」，不寫成「從頭到尾都是准的」：那種寫法遇到八百多萬個字、裡面有中文的報表，會丟 Maximum call stack size exceeded，整份就當成不是報表。 */
const ILLEGAL = /[^\t\n\r\x20-\uD7FF\uE000-\uFFFD\u{10000}-\u{10FFFF}]/u;
const decode = (/** @type {string} */ text) => text.replace(/&([^;]*;?)/g, (_, ref) => {
  const [, ten, hex, name] = /^(?:#(\d+)|#x([\da-fA-F]+)|(\w+));$/.exec(ref) ?? [];
  const letter = name ? NAMED.get(name) : String.fromCodePoint(ten ? Number(ten) : parseInt(hex, 16));
  if (!letter || ILLEGAL.test(letter)) throw new Error('讀不懂的字');
  return letter;
});
/** 交給套件的那一份：它要還原的時候來問的。 @param {(text: string) => string} read */
const decoder = read => ({ decode: read, reset() {}, setXmlVersion() {}, addInputEntities() {}, setExternalEntities() {} });
/** 每一種列裡寫數字的欄位。寫了別的、讀不成數字的，整份不收：先看完才決定這一列要不要略過（零股、換不成美元的那幾種），不然同一個壞數字收不收，要看隔壁那一格。
 * @type {Record<string, string[]>} */
const NUMBERS = { CashReportCurrency: [], OpenPosition: ['position', 'costBasisPrice', 'costBasisMoney', 'markPrice'], CashTransaction: ['amount'],
  Trade: ['quantity', 'tradePrice', 'netCash', 'fifoPnlRealized', 'tradeMoney', 'proceeds', 'ibCommission', 'taxes'] };
/** 這幾格的千分位逗號，讀進來就拿掉（NUMBERS 沒有的那幾個，讀不出來時各有退路，不會整份停下）。別的不動：代號、名稱、成交編號裡的逗號是字，不是千分位。 */
const COMMAS = new Set([...Object.values(NUMBERS).flat(), 'fxRateToBase', 'endingCash', 'endingSettledCash', 'cash', 'stock']);
/** #854 以前的讀法：只還原名稱（`&amp;`），編號、逗號原樣留著。 @param {string} raw */
const readBefore = raw => raw.replace(/&(\w+);/g, (_, name) => /** @type {string} */ (NAMED.get(name)));
const ACCOUNT = 'FlexQueryResponse FlexStatements FlexStatement';
/** 帳上靠哪幾格認是哪一檔、哪一筆（成交的鍵裡有帳戶編號的指紋）：從最外層寫到那一列 → 那一列的格子。現金靠幣別，寫成編號的還原以後就是那三個字母，不用擋；股息利息沒有要認的。這兩種列在這裡，是要留它以前的樣子。
 *  寫成編號的（`CSP&#88;`）整份不收：#854 以前是原樣存進帳本，存進去以後看不出當時是字面還是編號，還原也好、照舊也好，都有一種混著寫的會讓同一筆多一份、或蓋掉別的一筆。
 *  零股、後面會略過的列也一樣看，不然收不收要看隔壁那一格。 */
const IDS = new Map([[ACCOUNT, ['accountId']], [`${ACCOUNT} OpenPositions OpenPosition`, ['symbol']], [`${ACCOUNT} CashReport CashReportCurrency`, []], [`${ACCOUNT} CashTransactions CashTransaction`, []], [`${ACCOUNT} Trades Trade`, ['accountId', 'symbol', 'transactionID', 'tradeID', 'ibExecID']]]);
/** 一個標籤的每一格都先過這裡，再給後面的人讀。套件先去掉前後的空白才還原編號，寫成編號的空白會留下來（`USD&#32;` 對不上 `USD`，那個帳戶會被歸零），所以還原以後再去一次。
 * 逗號也在這裡拿掉：讀數字的地方不只一處，漏掉一處，同一筆成交兩邊會記成不一樣的錢。
 * IDS 那幾格不可以寫成編號。會讀的格子都不可以寫成子標籤（LEAVES、REPORT）：套件把子標籤和屬性放在同一層，後面的人分不出來。
 * 那幾種列有別的格子跟以前讀得不一樣的，以前的樣子記在 `&` 底下（屬性不會叫這個名字）：以前會略過、現在收得進來的持股與現金，存進去之前要先跟同一份裡別的列、跟帳上比（writtenTwice、ib-sync.js 的 cannotTell）；成交記進查帳那一份，照以前的樣子讀（ib-sync.js 的 asBefore）。
 * @param {string} tag @param {any} at 走到這個標籤的路 @param {Record<string, any>} [attrs] */
const readAttributes = (tag, at, attrs = {}) => {
  const path = at.toArray(), outer = path.slice(0, -1).join(' '), ids = IDS.get(path.join(' '));
  if (ids?.some(name => attrs[name]?.includes('&#')) || LEAVES.has(outer) || (outer === ACCOUNT && REPORT.includes(tag))) throw new Error(UNREADABLE);
  /** @type {Record<string, string>} */ const before = {};
  for (const [name, raw] of Object.entries(attrs)) {
    const text = decode(raw).trim();
    attrs[name] = COMMAS.has(name) && /^[-+]?\d{1,3}(,\d{3})+(\.\d*)?$/.test(text) ? text.replaceAll(',', '') : text;
    if (ids && attrs[name] !== readBefore(raw)) before[name] = readBefore(raw);
  }
  if (Object.keys(before).length) attrs['&'] = before;
  return true;   // 這個標籤留著
};
/** 報表的解析器：編號先看過、原樣交出去，等 readAttributes 知道是哪一格了再還原。 */
const parser = new XMLParser({ entityDecoder: decoder(text => { decode(text); return text; }), ignoreAttributes: false, attributeNamePrefix: '', transformAttributeName: name => /^[A-Z]/.test(name) ? '@' + name : name, updateTag: readAttributes, jPath: false });
// 兩步都可能收到的狀態回應（FlexStatementResponse）用另一個解析器，標籤文字保留原字串（FIN-066、FIN-078）：
// 預設設定會把長得像數字的文字轉成數字（`<ReferenceCode>0123</ReferenceCode>` 讀成 123、`<ErrorCode>01019</ErrorCode>` 讀成 1019），
// 而查詢碼要原樣送回去取報表、錯誤碼要原樣比對。屬性不讀：子標籤只要帶一個屬性就會變成物件，查詢碼會組成 [object Object]。
// 報表本身照舊用上面那個解析器，免得連帶改到報表的解析結果。
// 空白也先留著：一個標籤裡的字可以分成幾段寫（CDATA、註解），一段一段去掉空白再接，`7 8` 會變成 `78`、`1 019` 會變成要重試的 1019。整個接好了，才去掉前後的。
const responseParser = new XMLParser({ entityDecoder: decoder(decode), parseTagValue: false, trimValues: false });
/** @param {any} v @returns {any} */
const trimmed = v => typeof v === 'string' ? v.trim() : v && typeof v === 'object' && !Array.isArray(v) ? Object.fromEntries(Object.entries(v).map(([key, each]) => [key, trimmed(each)])) : v;
/** 狀態回應；連這個都不是的，回空的。 @param {string} xml */
const readResponse = xml => trimmed(parseXml(responseParser, xml).FlexStatementResponse);

export const UNREADABLE = 'IB 這次的回應看不懂，你的資料沒有動。請稍後再試。';
/** 同步會讀的報表區段，和那一段裡的一列叫什麼（帳戶資料讀的是那一段自己，沒有列）。parseStatement 多讀一種，這裡就要多列一種：沒列的，重複了、放錯地方了，都不會發現。
 *  有列的那幾段，空的也算有（那是「這一段沒有東西」）；一段都沒有的不是報表。 */
const SECTIONS = Object.entries({ OpenPositions: 'OpenPosition', CashReport: 'CashReportCurrency', EquitySummaryInBase: 'EquitySummaryByReportDateInBase',
  Trades: 'Trade', CashTransactions: 'CashTransaction', AccountInformation: '' });

/** 一格一格都寫成屬性的那幾種（走到它的路）：底下有標籤就整份不收，用不到的那一種也一樣。放在別的地方的，留給 getStatement 說沒有送來完整的報表。寫成子標籤的，套件會自己把字轉成數字、是非值，也不還原編號，讀出來跟寫成屬性的不一樣。 */
const LEAVES = new Set(SECTIONS.map(([name, row]) => [ACCOUNT, name, row].filter(Boolean).join(' ')));
/** 報表那一層自己的格子。底下本來就有標籤（各個區段），所以只擋這幾個名字。 */
const REPORT = ['accountId', 'fromDate', 'toDate'];
/** 先驗標籤有沒有成對收好，再讀（大小與元素數的上限要先過）。解析器自己很寬：中間少一個結束標籤，後面的持股與成交會被當成
 *  前一段的內容，讀出一份看起來正常、其實少了一大截的報表。前後的空白先去掉：宣告前面多一個換行，那個檢查也會擋下。
 *  對不起來、或解析器自己放棄時回空物件，跟「讀得出來、但不是要的東西」走同一條路：
 *  它的英文原句夾著一段收到的內容，上了畫面看不懂，那一段也可能剛好有 token。
 *  只有 readAttributes 自己說看不懂的照樣丟出去：那一份是完整的報表，不可以叫人去改 Flex Query 的格式、勾區段。 @param {XMLParser} how @param {string} xml */
const parseXml = (how, xml) => { try { return !ILLEGAL.test(xml) && how.parse(xml.trim(), true) || {}; } catch (e) { if (/** @type {any} */ (e)?.message === UNREADABLE) throw e; return {}; } };

/** 報表上的數字。沒填的（空白、-、--、N/A）照舊算 0。寫了別的、讀不成數字的，算成 0 會少一筆錢而沒有人知道，所以整份不收。 @param {any} v */
function num(v) {
  const text = String(v ?? '').trim();
  if (['', '-', '--', 'N/A'].includes(text)) return 0;
  const n = Number(text);
  if (!Number.isFinite(n)) throw new Error(UNREADABLE);
  return n;
}

function asArray(x) {
  if (x == null) return [];
  return Array.isArray(x) ? x : [x];
}
/**
 * 同一檔持股、同一種現金，在同一份裡寫了好幾次、寫的又不一樣：後一列會蓋掉前一列（FIN-166）。其中有一格是 #854 以前讀不懂的，蓋下去的就換了一列，看不出該聽哪一列：回 true，整份不收。要記住前面每一列，不能只跟前一列比：不然換個順序答案就不一樣。
 * 一個帳戶用一個，一列一列問（好幾個帳戶的，ib-sync.js 另外說清楚為什麼不收）。 @param {string[]} cells 會寫進帳上的那幾格
 */
export const writtenTwice = cells => {
  /** @type {Map<string, { said: string, odd: boolean, differ: boolean }>} */ const seen = new Map();
  return (/** @type {string} */ name, /** @type {any} */ row, /** @type {any} */ content) => {
    const said = JSON.stringify(content), had = seen.get(name) ?? { said, odd: false, differ: false };
    const odd = had.odd || cells.some(cell => cell in (row['&'] ?? {})), differ = had.differ || had.said !== said;
    seen.set(name, { said, odd, differ });
    return odd && differ;
  };
};
/** 帳戶的基準幣別：報表寫的；沒寫（沒勾 Account Information）的話，換算匯率剛好是 1 的那一檔，用的就是它。都看不出來回空字串。 @param {{ baseCurrency?: string, positions?: any[] }} report */
export const baseOf = ({ baseCurrency, positions = [] }) => String(baseCurrency || positions.find(p => p.fxRateToBase === 1)?.currency || '').toUpperCase();
/** 一個區段裡的列，數字都看過了。 @param {any} section @param {string} row @returns {any[]} */
const readRows = (section, row) => asArray(section?.[row]).map(each => { for (const key of NUMBERS[row]) num(each[key]); return each; });

async function getText(url, timeoutMs = 20000) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  let why;
  try {
    // 不跟著重新導向走：網址裡有 token，只能送到寫死的那個地方（FIN-077）
    const res = await fetch(url, { headers: { 'User-Agent': 'rxs-finance/0.1' }, signal: ctrl.signal, redirect: 'manual' });
    // ⚠️ **不可以用 `await res.text()`**（2026-07-28 修）：那會把「任意大小」的回應先整包放進
    // 記憶體，之後 assertXmlSize 才有機會看到它——檢查得太晚（實測 1GB 回應會讓 RSS 衝到 1.8GB，
    // 而且丟出來的是 V8 的字串長度上限錯誤，沒有 status、沒有可讀原因）。細節見 readCappedText。
    // 這條路 **sendRequest 與 getStatement 共用**，所以第一步的回應也一併有了上限（以前完全沒檢查）。
    if (res.ok) return await readCappedText(res, ctrl);
    why = `失敗，請稍後再試 (HTTP ${res.status})`;
  } catch (e) {
    if (e instanceof XmlTooLargeError) throw e;   // 我們自己擋下的，話已經說清楚了
    // 其餘的原始錯誤都不往外帶，帶著狀態值的也一樣：有的會把整個網址寫進去，token 就跟著上畫面。
    // 只留代碼或錯誤的種類，而且要長得像代碼（大寫開頭、只有英文字母和底線）才印
    const kind = [e?.cause?.code, e?.name].find(word => /^[A-Z][A-Za-z_]*$/.test(word)) ?? 'Error';
    why = kind === 'AbortError' ? '逾時，請稍後再試' : `失敗，請確認網路後再試 (${kind})`;
  } finally {
    clearTimeout(timer);
  }
  throw new Error(`IB 連線${why}`);
}

// 第一步：送出請求，拿到 reference code
async function sendRequest(token, queryId) {
  let xml;
  try {
    xml = await getText(`${BASE}/SendRequest?t=${encodeURIComponent(token)}&q=${encodeURIComponent(queryId)}&v=3`);
    // 解析前先數元素（FIN-065；與取報表那一步同一道牆）：getText 只限位元組，同樣的位元組數
    // 塞滿極小元素，解析時的記憶體高得多（量測見 parse-limits.js 的 MAX_IB_XML_ELEMENTS）。
    assertXmlElementLimit(xml);
  } catch (e) {
    // 這一步還沒拿到報表，那兩道牆寫的「把期間縮短」在這裡不適用（FIN-079）。
    const code = /** @type {any} */ (e)?.code;
    if (code !== 'xml_too_large' && code !== 'ib_too_many_elements') throw e;
    throw Object.assign(new Error('IB 的回應比正常大很多，還沒拿到報表就先停下來了，你的資料沒有動。請稍後再試。', { cause: e }), { status: 400, code });
  }
  const r = readResponse(xml);
  const code = r?.ReferenceCode;
  // 連狀態回應都不是（空白、維護中的網頁、傳到一半斷掉）：沒有人拒絕，不要叫人去查 Token。
  // 說成功卻沒給查詢碼、或給了不只一個，也在這裡停：拿不對的碼去取報表，畫面上寫的會是第二步的失敗原因。
  // 一個英文字母或數字都沒有的，也算沒給：寫在 CDATA 裡的空格與換行、看不見的字元，解析器都原樣留著。有給、但不能用的，這裡分不出來，由 IBKR 在下一步說
  if (!r || (r.Status === 'Success' && (typeof code !== 'string' || !/[A-Za-z0-9]/.test(code)))) throw new Error(UNREADABLE);
  if (r.Status !== 'Success') {
    throw new Error(`IB 拒絕請求：${r.ErrorMessage || r.ErrorCode || '未知錯誤（請檢查 Token 與 Query ID）'}`);
  }
  return code;
}

// 第二步：用 reference code 取回報表（可能需要重試，IB 在準備資料）。第一步的回應裡也有一個網址，不用它：
// IBKR 的說明就寫著要忽略，照它給的送，等於讓那份回應決定 token 送去哪裡（FIN-077）。
async function getStatement(token, code) {
  for (let i = 0; i < 15; i++) {   // 年度報表產生較慢，最多等 ~45 秒
    const xml = await getText(`${BASE}/GetStatement?t=${encodeURIComponent(token)}&q=${encodeURIComponent(code)}&v=3`);
    // 解析器資源上限（2026-07-28）：**擋在 parse 之前**才有意義——XML 展開成物件通常是原文的數倍大，
    // 等 parser.parse 跑完再檢查，記憶體早就吃光了。
    assertXmlSize(xml);
    // 列數也要**擋在 parse 之前**（2026-07-28 修）：fast-xml-parser 沒有串流模式，
    // 等它把整份展開成 JS object 再數陣列長度，記憶體早就吃下去了（實測 38.5MB XML → RSS 491MB）。
    // 而且原本只數 CashTransaction／Trade，**OpenPosition 完全沒數**。
    assertXmlRowLimits(xml);
    // ⚠️ **不分標籤的總量牆**（2026-07-28，Codex 收官審查 #1）：上面那道只數四種標籤，
    //    IB 官方還有 CorporateAction／Transfer／InterestAccrual 等十幾種區段完全不受約束
    //    （實測 50,001 筆 `<CorporateAction/>` 原封不動通過）。這一道不看標籤名（數法見 countXmlElements），
    //    所以任何未來新增的區段自動被涵蓋，不必再維護白名單。
    assertXmlElementLimit(xml);
    const j = parseXml(parser, xml);
    // 還在產生中會回 FlexStatementResponse + Warn
    if (j.FlexStatementResponse) {
      // ⚠️ 錯誤碼要用原字串比（FIN-078）：報表那個解析器會把標籤文字轉成數字，兩頭都出過錯——
      //    1019 變成數字、跟 '1019' 比不中，重試整段變成打不到的死碼（2026-08-05）；
      //    先 String() 再比，又會把 0 當成沒有錯誤碼、把 01019 與 0x3FB 當成 1019，白等到逾時。
      const r = readResponse(xml);
      if (r.ErrorCode && r.ErrorCode !== '1019') {
        throw new Error(`IB 取得報表失敗：${r.ErrorMessage || r.ErrorCode}`);
      }
      await new Promise(s => setTimeout(s, 3000)); // 等 IB 準備好
      continue;
    }
    // 不是一份完整的報表就在這裡停下（Flex Query 的格式設成 CSV、空白、一般網頁、只有帳戶編號的空殼、傳到一半斷掉、標籤對不起來）：
    // 往下走的話 parseStatement 讀得出一份什麼都沒有、或少了一截的報表，同步會照樣算成功——上次同步時間往前走、官方淨值清掉，
    // 沒寫到的 IBKR 持股會被問要不要移除，成交與配息會不見。同一段出現兩次的也停：解析器會把兩段排成清單，裡面的列一筆都讀不到。
    // 標籤成對也不保證讀得到：列放在別的區段、帳戶外面、另一列裡面時，解析器照收，下面卻只到它該在的地方找。所以會讀的那幾段和裡面的列，文字裡寫了幾個，就要在該在的地方讀得到幾個。
    // 帳戶資料那一段也一樣：它寫著金額是哪一種錢，讀不到的話，日圓的淨值會記成美元。
    const accounts = asArray(j.FlexQueryResponse?.FlexStatements?.FlexStatement).filter(s => typeof s === 'object');
    if (!accounts.some(s => SECTIONS.some(([name, row]) => row && name in s))
      || SECTIONS.some(([name, row]) => countXmlRows(xml, name) !== accounts.filter(s => name in s).length
        || (row && countXmlRows(xml, row) !== accounts.reduce((n, s) => n + asArray(s[name]?.[row]).length, 0)))) {
      throw new Error('IB 這次沒有送來完整的報表，你的資料沒有動。請稍後再試。一直這樣的話，請到 IBKR 的 Flex Query 看兩件事：格式選 XML、Open Positions 等區塊有勾。');
    }
    return j; // FlexQueryResponse
  }
  throw new Error('IB 報表準備逾時，請稍後再試');
}

// fxToBase(cur) → 該幣別兌基準幣別（USD）的匯率，缺則回 null（僅估算現金流缺 IBKR 匯率時用）。
// 預設不估算（回 null），保持既有純解析行為；server.js 會依 settings 傳入估算器。
/** @param {any} j Flex 回應（fast-xml-parser 解出來的物件） @param {(cur: string) => (number|null)} [fxToBase] */
export function parseStatement(j, fxToBase = () => null) {   // export 供考題直測旗標語意（hasCashReport/hasCashDetail）
  const stmts = asArray(j?.FlexQueryResponse?.FlexStatements?.FlexStatement);
  const positions = [];
  const cashByCurrency = {};
  let hasCashReport = false;   // Cash Report 區塊有沒有出現在報表裡（區塊缺失 ≠ 現金為 0，Codex r4#3）
  let hasCashDetail = false;   // 區塊裡有沒有「真實幣別」明細列（Codex r5#2）
  let baseCurrency = '';       // 帳戶基準幣別（AccountInformation；Codex r6#1——只有彙總列時判定「彙總＝哪個幣別」用；融資槓桿換算淨值摘要也用）
  let baseSummaryCash = null;  // BASE_SUMMARY 彙總列的期末現金（Codex r6#1：只有彙總列的報表也是合法的——
                               // 基準幣別總額本來就住在彙總列，全跳過會把合法現金當「沒資料」永遠不更新）
  let cashDetailIncomplete = false;   // 有幣別列、但金額讀不到（空白/非數字/只有期初）＝明細不完整（Codex r9#1）
  let cashNameless = false;    // 有一列看不出是哪一種錢
  // 金額欄嚴格取值（Codex r9#1，高）：只認「期末」欄位（endingCash → endingSettledCash），
  // 空字串/null/非數字一律回 null＝「沒有金額」——Number('') 是 0，把空白當成零會直接清空真實現金；
  // startingCash 是期初餘額，拿來當目前現金會用上上期的數字蓋掉本期。
  const cashAmt = (/** @type {any} */ c) => {
    for (const v of [c.endingCash, c.endingSettledCash]) {
      if (v === null || v === undefined || String(v).trim() === '') continue;
      const n = Number(v);
      if (Number.isFinite(n)) return n;
    }
    return null;
  };
  const estCur = new Set();   // 以設定或預設匯率估算過的幣別（供前端/報表註記）
  let account = '';
  /** 持股、現金、成交的列。外面哪一層有一個屬性跟裡面的標籤同名（`<FlexStatement Trades="0">`），#854 以前裡面會被它蓋掉，那些列都讀不到：以前的樣子（`&`）當成沒寫幣別，那是會略過的一種。 @param {any} s @param {string} section @param {string} row */
  const rowsOf = (s, section, row) => {
    const report = j?.FlexQueryResponse, unseen = [[report, 'FlexStatements'], [report?.FlexStatements, 'FlexStatement'], [s, section], [s?.[section], row]].some(([outer, name]) => outer?.[`@${name}`] !== undefined);
    return readRows(s?.[section], row).map(each => unseen ? { ...each, '&': { ...each['&'], currency: '' } } : each);
  };

  for (const s of stmts) {
    account = s.accountId || account;
    if (s?.AccountInformation?.currency) baseCurrency = String(s.AccountInformation.currency).toUpperCase();
    // 持倉
    for (const p of rowsOf(s, 'OpenPositions', 'OpenPosition')) {
      const qty = num(p.position);
      if (!qty) continue;
      const fxRateToBase = positiveRate(p.fxRateToBase);
      const costMoney = num(p.costBasisMoney ?? num(p.costBasisPrice) * qty);
      positions.push({
        symbol: p.symbol,
        description: p.description || '',
        currency: p.currency || '',
        quantity: qty,
        avgCost: p.costBasisPrice ? num(p.costBasisPrice) : costMoney / qty,  // 購買均價
        marketPrice: num(p.markPrice),
        ...(fxRateToBase && { fxRateToBase }), ...(p['&'] && { '&': p['&'] })
      });
    }
    // 現金（負值＝融資借款）。優先序：期末現金 → 期末已交割現金 → 期初現金
    if (s?.CashReport) hasCashReport = true;
    const twice = writtenTwice(['currency', 'endingCash', 'endingSettledCash']);
    for (const c of rowsOf(s, 'CashReport', 'CashReportCurrency')) {
      const cur = (c.currency || '').toUpperCase(), v = cashAmt(c);
      if (cur !== 'BASE_SUMMARY' && !/^[A-Z]{3}$/.test(cur)) { cashNameless = true; continue; }
      if (v !== null && (cur === 'BASE_SUMMARY' || CURRENCIES.includes(cur)) && twice(cur, c, v)) throw new Error(UNREADABLE);   // 不支援的幣別，ib-sync.js 本來就會略過
      if (cur === 'BASE_SUMMARY') {   // 彙總列＝基準幣別總額，留底供「只有彙總列」的合法報表使用（r6#1）
        if (v !== null) baseSummaryCash = v;
        continue;
      }
      if (v === null) { cashDetailIncomplete = true; continue; }   // 列在、金額不可用：不可當 0、也不可讓它觸發歸零（r9#1）
      hasCashDetail = true;
      cashByCurrency[cur] = v;
    }
  }
  // 有一列看不出來：它說不定就是沒出現的那一種，不可以把那一種歸零。明細一種都認不得、可是彙總列有金額的，照「只有彙總列」那條路走
  if (cashNameless && (hasCashDetail || baseSummaryCash === null)) cashDetailIncomplete = true;
  // 淨值摘要（基準幣別）：cash 負值＝融資、stock＝持股市值 → 算槓桿用
  let equity = null;
  for (const s of stmts) {
    const rows = asArray(s?.EquitySummaryInBase?.EquitySummaryByReportDateInBase);
    if (rows.length) {
      const e = rows[rows.length - 1];
      // ⚠️ **嚴格取值，缺欄／空白不可變成 0**（2026-08-05，Codex #407 r2 H① 實測打出來的真 bug）：
      //    `Number(undefined || 0)` 與 `Number('' || 0)` 都是 0 ⇒ 報表沒勾 Cash 欄時，
      //    官方淨值會被存成「現金 0」＝**看起來沒有融資**，槓桿與斷頭距離靜默失真，
      //    而失真方向剛好是最危險的那一邊。同檔 cashAmt 上方註解早就點名同型病
      //    （「Number('') 是 0，把空白當成零會直接清空真實現金」），這裡當時沒跟上。
      //    回 null ⇒ ib-sync 的守衛會丟棄整個 lastEquity、改走 fallback 自算（看得見的退化）。
      //    真正的 0（現金確實是零）照樣是合法值、照存。
      const numOrNull = (/** @type {any} */ v) => {
        if (v === null || v === undefined || String(v).trim() === '') return null;
        const n = Number(v);
        return Number.isFinite(n) ? n : null;
      };
      equity = { cash: numOrNull(e.cash), stock: numOrNull(e.stock), date: String(e.reportDate || '') };
    }
  }
  // 現金交易彙總（股息／替代股息／預扣稅／融資利息，基準幣別）＋ 成交紀錄
  let income = null;
  const trades = [];
  /** @type {any[]} */
  const rawTrades = [];   // 原始 Trade 屬性（S2 正規化用；不進 ibTrades 鏡像、形狀不變）
  let period = null;
  const base = baseOf({ baseCurrency, positions });
  /** 這一列換成美元的匯率，沒有回 null。報表的匯率是換成帳戶的基準幣別，基準是美元才能這樣用：基準是日圓的，照它乘出來是日圓。
   *  報表看不出基準的，照 #854 以前的做法當成美元；可是以前讀不懂的匯率（寫成編號、有千分位逗號）那時當成沒有，也照舊，不然猜錯基準的會更多。 @param {any} row */
  const toUsd = row => (base && base !== 'USD' ? null : positiveRate((base ? row : { ...row, ...row['&'] }).fxRateToBase));
  // ⚠️ **跨 statement 累計**（2026-07-28 修）：以前是每份 statement 各自檢查，
  // 10 份 × 各 3 萬筆＝總量 30 萬筆，每一份都沒超過 5 萬 → 全部放行。
  let ctTotal = 0, tradeTotal = 0;
  for (const s of stmts) {
    if (s.fromDate || s.toDate) period = { from: String(s.fromDate || ''), to: String(s.toDate || '') };   // 只寫了一端也留著：mergeIbTrades 靠它知道舊成交留到哪裡
    const ct = readRows(s?.CashTransactions, 'CashTransaction');
    ctTotal += ct.length;
    assertRowLimit(ctTotal, '現金交易');
    if (ct.length) {
      income = income || { dividends: 0, paymentInLieu: 0, withholdingTax: 0, interestPaid: 0, interestReceived: 0, other: 0, count: 0, skippedNoFx: 0, skippedNoCurrency: 0, estimatedNoFx: 0, estimatedCurrencies: /** @type {string[]} */ ([]) };
      for (const c of ct) {
        // 多幣別換算優先序（docs/contracts/investment-sec.md「多幣別損益」）：fxRateToBase（基準是美元的報表才用，見 toUsd）→ USD 直通 → 設定或預設匯率估算（標註；fxToBase 走 fx-rates.js，丙-2）→ 不支援的幣別不計入（標註）。
        // 絕不把非 USD 金額默默當 USD 加總（如 GBP 股息）。
        const fx = toUsd(c);
        // ⚠️ **缺幣別 ≠ 缺匯率**（2026-07-28 修）：原本 `c.currency || 'USD'` 會把「Flex 沒勾 Currency 欄」
        // 的列當成美元直通加總——真的是 GBP 100 的股息就少算 27%，而且 skippedNoFx 是 0＝畫面一個字都不會提。
        // securityTrades 早就改成「缺幣別不猜不入庫」（security-trades.js），這三條路當時沒跟上。
        // 有**正的** fxRateToBase 就照算（fxRateToBase 分支與幣別無關、實測正確）；沒有匯率又不知道幣別＝**跳過並回報**。
        // 匯率必為正數：0／負數＝報表壞值不是匯率——照乘的話金額歸零（或變號）卻 count++
        // ＝畫面「已計入」、skippedNoFx 是 0，一個字都不提。壞值視同沒有報表匯率：
        // 依序試 USD 直通、設定或預設匯率估算（fxToBase 走 fx-rates.js；丙-2），只有不支援的幣別才跳過並回報；估算分支的 `est > 0` 本來就是同一個判準（#407 複審記錄在案的缺口）。
        const cur = String(c.currency || '').toUpperCase();
        let amt;
        if (fx != null) amt = num(c.amount) * fx;
        else if (cur === 'USD') amt = num(c.amount);
        else if (!cur) { income.skippedNoCurrency++; continue; }
        else {
          const est = fxToBase(cur);   // 設定或預設匯率估算（換算為 USD 基準）；只有不支援的幣別回 null
          if (est != null && est > 0) { amt = num(c.amount) * est; income.estimatedNoFx++; estCur.add(cur); }
          else { income.skippedNoFx++; continue; }
        }
        income.count++;
        const ty = String(c.type || '');
        if (ty === 'Dividends') income.dividends += amt;
        else if (ty === 'Payment In Lieu Of Dividends') income.paymentInLieu += amt;
        else if (ty === 'Withholding Tax') income.withholdingTax += amt;
        else if (ty === 'Broker Interest Paid') income.interestPaid += amt;
        else if (ty === 'Broker Interest Received') income.interestReceived += amt;
        else income.other += amt;
      }
    }
    const tradeRows = rowsOf(s, 'Trades', 'Trade');
    tradeTotal += tradeRows.length;
    assertRowLimit(tradeTotal, '成交紀錄');
    for (const t of tradeRows) {
      rawTrades.push(t.accountId ? t : { ...t, accountId: s.accountId || '' });   // 外層 statement 帳戶補給缺 Account ID 欄的 Trade（Codex S2r1#2）；原始 XML 屬性物件（S2：證券交易共同集合的正規化原料——含 transactionID/tradeID/ibExecID/settleDateTarget/ibCommission/taxes 等，精簡版 trades 沒保留）
      // 缺幣別不冒充 USD。**缺幣別不擋換算**——有「正的」fxRateToBase 仍照算（fxRateToBase 分支與幣別無關）；
      // 缺幣別「又」沒有有效匯率時 pnlBase 才落到 null；前端 tradePnlBase 收到 null 後依其具名分支處理
      //（USD 直通／設定或預設匯率估算／只有不支援的幣別才歸 `missing` 並在畫面標註；丙-2），而不是默默把 GBP 損益當美元加進 XIRR。反例＝`test/ib-parser-money.test.js` 的「成交紀錄缺幣別且沒有有效匯率」那題（缺幣別＋1.27 仍得 38.1）。
      const currency = String(t.currency || '');
      // 匯率必為正數：0／負數＝報表壞值不是匯率，照乘會把已實現損益歸零／變號。
      // （與現金交易列走同一個判準 `fx > 0`——理由重述而非互指，兩邊各自看得懂。）
      // 前端 tradePnlBase（portfolio-calculations.js）先看 pnlBase != null、才看 fxRateToBase > 0：
      // 後端若把 0 存進 pnlBase，前端的 fxRateToBase > 0 分支就不會被評估，所以判準必須在後端。
      // 壞值把 `fxRateToBase` 正規化成 null＝與空字串同路；`pnlBase` 依幣別處理——
      // **USD 仍然直通、保留原損益**，非 USD 才是 null（前端 tradePnlBase 收到 null 後依其具名分支處理：USD 直通／設定或預設匯率估算／只有不支援的幣別才歸 missing 並標註）。
      // ⚠️ 不要「順手」把這裡改成壞 fx 一律 null：那會打掉 USD 退路
      // （反面斷言＝`test/ib-sync-integrity.test.js` 的「IB 成交｜fxRateToBase 是 0 或負數」那題）。
      const fxRateToBase = toUsd(t);   // 基準不是美元的報表也是 null：存下來的話，前端會照它乘
      const pnl = num(t.fifoPnlRealized);
      trades.push({
        symbol: t.symbol, date: String(t.tradeDate || ''), buySell: t.buySell,
        quantity: num(t.quantity), price: num(t.tradePrice),
        netCash: num(t.netCash), pnl,
        currency, fxRateToBase,
        pnlBase: fxRateToBase != null ? pnl * fxRateToBase : (currency === 'USD' ? pnl : null)
      });
    }
  }
  if (income && estCur.size) income.estimatedCurrencies = [...estCur];
  const accountCount = new Set(stmts.map(s => String(s?.accountId || '')).filter(Boolean)).size;   // 去重帳戶數（Codex r7#3：節點數≠帳戶數，模型 bundle 是同帳戶多 statement）
  return { account, positions, cashByCurrency, hasCashReport, hasCashDetail, cashDetailIncomplete, baseCurrency, baseSummaryCash, statementCount: stmts.length, accountCount, equity, income, trades, rawTrades, period,
    hasTrades: stmts.some(s => s?.Trades !== undefined) };   // 有沒有成交那一段。空的也算有：那是「這段期間沒有成交」
}

/** @param {string|undefined} token 設定可能沒填 @param {string|undefined} queryId @param {(cur: string) => (number|null)} [fxToBase] */
export async function fetchFlex(token, queryId, fxToBase) {
  if (!token || !queryId) throw new Error('尚未設定 IB Flex Token 或 Query ID');
  const code = await sendRequest(token, queryId);
  const stmt = await getStatement(token, code);
  return parseStatement(stmt, fxToBase);
}
