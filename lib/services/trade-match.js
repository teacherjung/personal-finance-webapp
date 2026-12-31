// @ts-check
// IBKR 報表裡的成交怎麼記進查帳（securityTrades）：哪幾筆加、哪幾筆換、哪幾筆帳上本來就有。
// 先在這裡算好，ib-sync.js 照著寫：檢查過的和寫進去的是同一份結果。純函式，不碰資料庫。
//
// #854 以前讀不懂、會略過的列（別的格子寫成編號、數字有千分位逗號；lib/ib.js 把以前的樣子記在 `&` 底下）也收，下面叫「多收的」。
// 這種列說不定帳上已經有了，或之後又用別種編號出現；硬存會讓同一筆多一份，或蓋掉別的一筆。所以：
// ①多收的記著 `readLate`，到以前就收得進來的列用同一個鍵、足夠的份數再出現為止。
// ②以前就收得進來的列，加哪幾筆、換哪幾筆，照「沒有多收過」那樣算：拿掉有記號的，就是以前會有的那一本帳。
// ③牽涉到多收的，分不出是不是另外那一筆，回 null：整份停下，一筆都不寫。
import { CURRENCIES } from '../schema.js';
import { baseRef, isOfficialRef, normalizeIbTrade, reconcileFingerprintRows } from './security-trades.js';

/** @typedef {NonNullable<ReturnType<typeof normalizeIbTrade>>} Trade */
/** 報表裡收得進來的一列。text＝會寫進帳上的內容；late＝多收的；literal＝認帳的字面就像編號寫法；ids＝它帶著的每一種官方編號。 @typedef {{ t: Trade, text: string, late: boolean, literal: boolean, ids: string[][] }} Each */
/** 記完以後帳上的一筆；沒有官方編號的，內容指紋一樣的算在一起。kind＝哪一種官方編號（沒有的是空字串）；late＝裡面還有多收的；old＝裡面有沒記號的，看不出當時是怎麼讀的；
 * loose＝裡面有這次的報表沒有指明的：沒有列出來，或內容對不上、只靠數量抵掉；bare＝這次的報表列了，可是沒有編號；
 * fresh＝這次有加，或照鍵換了內容、可是鍵就像編號寫法：換上來的說不定是另一筆。
 * @typedef {{ key: string, kind: string, ids: string[][], t: any, late: boolean, old: boolean, loose: boolean, bare: boolean, fresh: boolean }} Stand */

const ticker = (/** @type {any} */ s) => String(s || '').toUpperCase().trim();
/** 帳上的成交照這次報表更新時，留著第一次的這幾格。 */
export const KEEP = new Set(['id', 'importBatch', 'importedAt', 'sourceRef']);
/** 舊官方鍵沒有帳戶指紋（ib|txn|{id}）→ 用該列自帶的 sourceAccountId 補上（Codex S2r1#4）。冪等：補過的識別碼前面已有指紋段，不再重寫。 @param {any} row @returns {string} */
export const fullRef = (row) => {
  const ref = String(row.sourceRef || ''), m = ref.match(/^ib\|(txn|trd|exe)\|([^|]+)$/);
  return m && row.sourceAccountId ? `ib|${m[1]}|${row.sourceAccountId}|${m[2]}` : ref;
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

export const coded = (/** @type {any} */ text) => String(text).includes('&#');
/** 編號的寫法（`CSP&#88;`）全部換成字，換到沒有為止。帳上那一個只有一部分是編號、別的是字面，兩邊換完還是一樣。 @param {any} text */
export const spelled = (text) => {
  for (let now = String(text ?? ''); ;) {
    const was = now;
    now = was.replace(/&#(?:x([\da-f]+)|(\d+));/gi, (ref, hex, ten) => { const n = hex ? parseInt(hex, 16) : Number(ten); return n <= 0x10FFFF ? String.fromCodePoint(n) : ref; });
    if (now === was) return `~${ticker(now)}`;
  }
};
/** 寫進帳上的那幾格；兩筆一樣，換過去什麼都不會變。`readLate` 是這裡記的，不是成交的內容。 @param {any} t */
const written = (t) => JSON.stringify(Object.entries(t).filter(([key, value]) => value != null && key !== 'flags' && key !== 'readLate' && !KEEP.has(key)).sort());
/** @template T @param {Map<string, T[]>} map @param {string} key @param {T} each */
const put = (map, key, each) => { const list = map.get(key); if (list) list.push(each); else map.set(key, [each]); };
/** 一份一份抵掉：還有這個內容就用掉一份，回 true。 @param {string[]} texts */
const stock = (texts) => {
  /** @type {Map<string, number>} */ const left = new Map();
  for (const text of texts) left.set(text, (left.get(text) ?? 0) + 1);
  return { take: (/** @type {string} */ text) => { const n = left.get(text) ?? 0; if (n) left.set(text, n - 1); return n > 0; }, some: () => [...left.values()].some(Boolean) };
};
/** 哪一筆：有官方編號的就是那個鍵，沒有的是內容指紋（不含第幾筆）。 @param {any} row */
const keyOf = (row) => { const ref = fullRef(row); return isOfficialRef(ref) ? ref : baseRef(ref); };
const placeOf = (/** @type {any} */ t, /** @type {string} */ symbol) => `${symbol}|${t.tradeDate}|${t.side}|${t.sourceAccountId}`;
const bodyOf = (/** @type {any} */ t, symbol = ticker(t.symbol)) => [symbol, t.tradeDate, t.side, t.quantity, t.price, t.netSettlement].join('|');
/** 帳上沒有記號的那幾筆，代號、編號要是編號寫法，看不出當時是字面還是編號：記換好的那一個。來比的字面、換好的都會找，兩種讀法都比得到。 @param {Stand} it @param {string} text */
const asRead = (it, text) => (it.old && coded(text) ? spelled(text) : text);
const IDS = [['transactionID', 'txn'], ['tradeID', 'trd'], ['ibExecID', 'exe']], KINDS = ['', 'txn', 'trd', 'exe'];
/** 一個編號，比的時候怎麼叫。IBKR 更正一筆成交，換上來的 ibExecID 只差最後一個點後面的數字（`….01.01` → `….01.02`；https://interactivebrokers.github.io/tws-api/executions_commissions.html ），
 *  所以多一種不看那一段的叫法。組合單的每一腿也可能只差那一段，那一種連代號一起比。 @param {string} kind @param {string} id @param {string} symbol */
const idNames = (kind, id, symbol) => [[kind, id], ...(kind === 'exe' ? [[kind, `${id.replace(/\.\d+$/, '')}|${symbol}`]] : [])];

/** 記完以後，這次加的那幾筆，有沒有哪一筆跟別的分不清。沒牽涉到多收的不管：以前就是那樣。 @param {Stand[]} after */
function blurred(after) {
  /** 怎麼叫 → 這樣叫的是哪一筆；不只一筆的記 true。 @type {Map<string, string | true>} */ const called = new Map();
  const call = (/** @type {string} */ name, /** @type {string} */ who) => { const had = called.get(name); called.set(name, had === undefined || had === who ? who : true); };
  /** 除了自己，還有沒有別的也這樣叫。 */
  const other = (/** @type {string} */ name, /** @type {string} */ me) => { const who = called.get(name); return who !== undefined && who !== me; };
  for (const it of after) {
    const { key, kind, t } = it, from = t.sourceAccountId ?? '', symbol = asRead(it, ticker(t.symbol)), place = placeOf(t, symbol);
    if (it.late) call(`${place}|late`, key);
    if (it.loose) call(`${place}|loose|${kind}`, key);
    if (it.bare) call(`${place}|bare`, key);
    for (const name of [`${kind}=${bodyOf(t, symbol)}`, ...it.ids.map(([each, id]) => `${kind}|${each}|${asRead(it, id)}`)]) {
      for (const late of it.late ? ['', 'late'] : ['']) call(`${from}|${late}|${name}`, key);
      if (it.old && it.loose) call(`*|${name}`, from);
    }
  }
  return after.some(({ key, kind, ids, t, late, fresh }) => {
    if (!fresh) return false;
    const symbols = [ticker(t.symbol), spelled(t.symbol)], places = symbols.map(symbol => placeOf(t, symbol));
    /** 那裡（代號的兩種讀法都算）除了自己，有沒有這樣的一筆。 */ const near = (/** @type {string} */ what, me = '') => places.some(place => other(`${place}|${what}`, me));
    // 要加一筆，那裡有多收的，又有報表沒有指明的：說不定就是那一筆換了編號、或更正過。同一種編號、號碼不一樣的，就真的是兩筆；
    // 可是這次在那裡列了沒有編號的（要加的這一筆自己就是，也算），就不一定：沒有編號的那一筆，說不定才是報表沒有指明的那一筆，要加的這一筆，說不定是它在帳上抵掉的那一筆
    if (near('late') && KINDS.some(each => (each !== kind || near('bare')) && near(`loose|${each}`, key))) return true;
    // 內容一樣、編號不是同一種；或有一種編號的號碼一樣：是同一筆的樣子。兩筆都不是多收的不比，以前就是各記一筆
    const names = [...symbols.flatMap(symbol => KINDS.filter(each => !each || each !== kind).map(each => `${each}=${bodyOf(t, symbol)}`)),
      ...ids.flatMap(([which, id]) => KINDS.filter(each => each !== kind || which === kind).flatMap(each => [id, spelled(id)].map(text => `${each}|${which}|${text}`)))];
    // 帳戶看起來不一樣的：帳本不留帳戶原文，沒記號的那一筆看不出是兩個帳戶、還是同一個帳戶的兩種寫法，除非這次的報表把它列出來了
    return names.some(name => other(`${t.sourceAccountId}|${late ? '' : 'late'}|${name}`, key) || (late && other(`*|${name}`, t.sourceAccountId)));
  });
}

/**
 * @param {any[]} booked 帳上的成交（securityTrades） @param {any[]} raws 報表裡的成交，原來的格子
 * @returns {null | { skipped: Record<string, number>, official: Trade[], late: Set<string>, sure: any[], added: { t: Trade, sourceRef: string, late: boolean }[] }}
 *   null＝認不準，整份停下。official＝有官方編號的，照鍵換或加；late＝其中還是多收的那幾個鍵；sure＝帳上不再是多收的那幾筆；added＝沒有官方編號、要加的。
 */
export function planTrades(booked, raws) {
  /** 分原因跳過計數（Codex S2r1#1/#2：總數以**原始列數**為基準——壞列 normalize 成 null 也要算；病因各自說對，使用者才知道去 Flex 補勾哪個欄位）。 @type {Record<string, number>} */
  const skipped = { badRow: 0, cancelOrUnknown: 0, missingAccount: 0, missingCurrency: 0, missingCore: 0, unsupportedCurrency: 0, unsupportedFeeCurrency: 0 };
  /** 鍵 → 這次報表裡的那幾列。 @type {Map<string, Each[]>} */ const coming = new Map();
  /** @type {Each[]} */ const official = []; /** @type {Each[]} */ const bare = [];
  for (const raw of raws) {
    const t = normalizeIbTrade(raw), why = whyNot(t);
    if (!t || why) { skipped[why]++; continue; }
    const ids = IDS.filter(([name]) => raw[name]).flatMap(([name, kind]) => idNames(kind, String(raw[name]), ticker(t.symbol)));
    const each = { t, text: written(t), late: Boolean(raw['&'] && whyNot(normalizeIbTrade({ ...raw, ...raw['&'] }))), literal: coded(raw.accountId) || coded(ids[0]?.[1] ?? t.symbol), ids };
    put(coming, t.sourceRef, each); (ids.length ? official : bare).push(each);
  }
  /** 沒有官方編號的，這次要加的那幾列。先照「沒有多收過」那樣算。 @type {Map<Each, { late: boolean, sourceRef: string }>} */ const adding = new Map();
  const before = bare.filter(each => !each.late), usual = reconcileFingerprintRows(booked.filter(row => !row.readLate), before.map(each => each.t));
  before.forEach((each, n) => { const sourceRef = usual.insertRefs[n]; if (sourceRef) adding.set(each, { late: false, sourceRef }); });

  /** 鍵 → 帳上的那幾筆。 @type {Map<string, any[]>} */ const own = new Map();
  for (const row of booked) if (row.source === 'ibkr') put(own, keyOf(row), row);
  /** @type {Set<string>} */ const late = new Set(); /** @type {any[]} */ const sure = []; /** @type {Stand[]} */ const after = [];
  for (const key of new Set([...own.keys(), ...coming.keys()])) {
    const mine = own.get(key) ?? [], group = coming.get(key) ?? [], old = mine.filter(row => !row.readLate), some = group.some(each => each.late), literal = old.length > 0 && group.some(each => each.literal);
    const [, kind = '', id = ''] = /^ib\|(txn|trd|exe)\|(?:[\da-f]{12}\|)?(.+)$/s.exec(key) ?? [];
    const it = { key, kind, ids: [...(kind ? idNames(kind, id, ticker((group.at(-1)?.t ?? mine.at(-1)).symbol)) : []), ...group.flatMap(each => each.ids)], t: group.at(-1)?.t ?? mine.at(-1), late: old.length < mine.length, old: old.length > 0, loose: !group.length, bare: !kind && group.length > 0, fresh: false };
    after.push(it);
    if (!group.length) continue;
    if (kind) {
      // 同一個官方編號有兩種內容，後一列會蓋掉前一列。字面就像編號寫法的，帳上那一筆說不定是別的，內容不一樣也不能蓋
      if (some && new Set([...group.map(each => each.text), ...(literal ? old.map(written) : [])]).size > 1) return null;
      it.fresh = !mine.length || (literal && mine.some(row => written(row) !== written(it.t))); it.late = !old.length && group.every(each => each.late);
      if (it.late) late.add(key);
      continue;
    }
    // 內容一模一樣的先配掉；剩下的按數量抵，帳上的不改（那是來源修訂）。抵不完、又看不出該加哪一種內容的，認不準
    const here = stock(mine.map(written)), extra = group.filter(each => !here.take(each.text)), short = mine.length - (group.length - extra.length);
    it.loose = short > 0;
    if (!some && !it.late) { it.fresh = group.some(each => adding.has(each)); continue; }
    if (short && extra.length > short && new Set(extra.map(each => each.text)).size > 1) return null;
    // 照「沒有多收過」那樣算會加的，要在有記號的、或這次要加的裡面找到內容一模一樣的；找不到，就分不出是哪一筆
    const usually = stock(group.filter(each => adding.delete(each)).map(each => each.text)), marked = mine.filter(row => row.readLate), clear = marked.filter(row => usually.take(written(row)));
    const adds = extra.slice(short), known = new Set(adds.filter(each => usually.take(each.text)));
    if (usually.some() || (literal && adds.length > known.size)) return null;
    let last = mine.reduce((max, row) => Math.max(max, Number(/\|#(\d+)$/.exec(row.sourceRef)?.[1] ?? 0)), 0);
    for (const each of adds) adding.set(each, { late: !known.has(each), sourceRef: `${key}|#${++last}` });
    sure.push(...clear); it.fresh = adds.length > 0; it.late = adds.length > known.size || clear.length < marked.length;
  }
  if (blurred(after)) return null;
  return { skipped, official: official.map(each => each.t), late, sure, added: bare.flatMap(each => { const how = adding.get(each); return how ? [{ t: each.t, ...how }] : []; }) };
}

/**
 * 照 planTrades 算好的記進帳本（直接改 rows）。
 * @param {any[]} rows @param {NonNullable<ReturnType<typeof planTrades>>} plan @param {{ id: () => string, importBatch: string, importedAt: string }} stamp
 */
export function writeTrades(rows, { official, late, sure, added }, { id, importBatch, importedAt }) {
  // 一次性鍵遷移（fullRef）。不遷移＝下次同步全被當新列＝整批重複。
  for (const row of rows) { const ref = fullRef(row); if (ref !== String(row.sourceRef || '')) row.sourceRef = ref; }
  let count = 0, updated = 0;
  /** null 欄位不落庫（schema number/str 不收 null）。 @param {Trade} t @param {string} sourceRef @param {boolean} isLate */
  const cells = (t, sourceRef, isLate) => ({ ...Object.fromEntries(Object.entries(t).filter(([key, value]) => value != null && key !== 'flags')), sourceRef, ...(isLate && { readLate: true }) });
  const add = (/** @type {any} */ row) => { rows.push({ id: id(), importBatch, importedAt, ...row }); count++; return rows[rows.length - 1]; };
  // 官方識別碼列：ref 天生唯一 → upsert 就地更新。**整列取代資料欄**（自審 #4：只 Object.assign 非 null
  // 欄會讓「來源已消失/清空的欄位」殘留舊值——例如交割日在新報表消失仍顯示舊日期）；id/批次/時間保留首次。
  const byRef = new Map(rows.map(row => [String(row.sourceRef || ''), row]));
  for (const t of official) {
    const row = cells(t, t.sourceRef, late.has(t.sourceRef)), existing = byRef.get(t.sourceRef);
    if (!existing) { byRef.set(t.sourceRef, add(row)); continue; }
    for (const key of Object.keys(existing)) if (!KEEP.has(key)) delete existing[key];
    Object.assign(existing, row);
    updated++;
  }
  // 指紋列（無官方識別碼）：**內容比對＋計數對帳**（自審三 HIGH 根治）——只插入、永不就地更新既有列；
  // 序號＝庫內該 base 已用最大序＋1（視窗位移/補印插入都不會覆寫或漏記）。
  for (const row of sure) delete row.readLate;
  for (const each of added) add(cells(each.t, each.sourceRef, each.late));
  return { added: count, updated };
}
