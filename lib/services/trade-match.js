// @ts-check
// IBKR 報表裡的成交怎麼記進查帳（securityTrades）：哪幾筆加、哪幾筆換、哪幾筆帳上本來就有。
// 先在這裡算好，ib-sync.js 照著寫：檢查過的和寫進去的是同一份結果。純函式，不碰資料庫。
//
// #854 以前讀不懂、會略過的列（別的格子寫成編號、數字有千分位逗號；lib/ib.js 把以前的樣子記在 `&` 底下）也收，下面叫「多收的」。
// 這種列說不定帳上已經有了，或之後又用別種編號出現；硬存會讓同一筆多一份，或蓋掉別的一筆。所以：
// ①多收的記著 `readLate`，到以前就收得進來的列用同一個鍵、足夠的份數再出現為止。
// ②以前就收得進來的列，每一個鍵加幾筆、換哪幾筆，跟「沒有多收過」一樣：拿掉有記號的，筆數就是以前會有的那麼多。
//   沒有官方編號的靠內容認：先照現在的內容配，配不到的照以前的做法按數量抵。有一格以前讀成別的（手續費 `1,777` 讀成沒有），存現在讀的，以前讀的另外記在 `readOld`，兩種讀法都拿來對。
// ③牽涉到多收的，分不出是不是另外那一筆：這一份裡多收的那幾列先不收，跟 #854 以前一樣略過，算進略過的筆數（`unsure`），其餘的照收。
//   沒有哪一列可以先不收的（帳上那一筆才是多收的），回 null：整份停下，一筆都不寫。
import { CURRENCIES, READ_OLD } from '../schema.js';
import { baseRef, isOfficialRef, normalizeIbTrade, reconcileFingerprintRows } from './security-trades.js';

/** @typedef {NonNullable<ReturnType<typeof normalizeIbTrade>>} Trade */
/** 帳上那一筆是哪個帳戶的（指紋）。沒有另外記的，鍵裡面就有；兩邊都沒有的是空字串。 @param {any} row @returns {string} */
const accountOf = (row) => row.sourceAccountId || /^ib\|(?:txn|trd|exe|fp)\|([\da-f]{12})\|/.exec(String(row.sourceRef || ''))?.[1] || '';
/** 報表裡收得進來的一列。was＝以前讀的（那時收不進來的，就是 t）；old＝以前讀成別的那幾格，那時讀成什麼；text＝會寫進帳上的內容；late＝多收的；literal＝認帳的字面就像編號寫法；
 * ids＝它帶著的每一種官方編號；others＝認帳那一種以外的，記進 `otherIds`；keys＝照那幾種編號認帳，各是哪一個鍵；legible＝keys 裡面，字面不像編號寫法的（像的話，看不出帳上那一筆當時是怎麼讀的）；silent＝報表沒給的那幾格費用。
 * @typedef {{ t: Trade, was: Trade, old?: object, text: string, late: boolean, literal: boolean, ids: string[][], others: string[], keys: string[], legible: string[], silent: string[] }} Each */
/** 記完以後帳上的一筆；沒有官方編號的，內容指紋一樣的算在一起。kind＝哪一種官方編號（沒有的是空字串）；late＝裡面還有多收的；old＝裡面有沒記號的，看不出當時是怎麼讀的；
 * loose＝裡面有這次的報表沒有指明的：沒有列出來，或內容對不上、只靠數量抵掉；gone＝沒有指明的裡面有多收的；bare＝這次的報表列了，可是沒有編號；lates＝這次的報表裡，這個鍵多收的那幾列；
 * held＝沒有編號、帳上多收的那幾筆，這次只靠內容一模一樣認出來；fresh＝這次有加，或照鍵換了內容、可是鍵就像編號寫法：換上來的說不定是另一筆；extra＝加的是多收的：先不收這幾列，這個鍵就跟以前一樣。
 * @typedef {{ key: string, kind: string, ids: string[][], t: any, late: boolean, old: boolean, loose: boolean, gone: boolean, bare: boolean, lates: Each[], held: boolean, fresh: boolean, extra: Each[] }} Stand */

const ticker = (/** @type {any} */ s) => String(s || '').toUpperCase().trim();
/** 帳上的成交照這次報表更新時，留著第一次的這幾格；`otherIds` 這次有寫就換成這次的。 */
export const KEEP = new Set(['id', 'importBatch', 'importedAt', 'sourceRef', 'otherIds']);
const NOT_CONTENT = new Set([...KEEP, 'flags', 'readLate', 'readOld', 'sourceAccountId', 'sourceAccountLabel']);
/** 費用那幾格，報表裡沒給的是哪幾格：換掉整列的時候，帳上記著的會被清掉。手續費幣別跟成交的一樣就不記，所以看報表有沒有寫。 @param {any} raw @param {any} t */
const silentCosts = (raw, t) => [...['commission', 'tax'].filter(cell => t[cell] == null), ...(raw.ibCommissionCurrency ? [] : ['commissionCurrency'])];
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
/** 成交的內容；兩筆一樣，換過去什麼都不會變。帳戶照 accountOf（舊的列可能沒有另外記）；`readLate`、`readOld` 是這裡記的，不是內容。 @param {any} t */
const written = (t) => JSON.stringify([accountOf(t), ...Object.entries(t).filter(([key, value]) => value != null && !NOT_CONTENT.has(key)).sort()]);
/** 帳上的一筆，以前會存成什麼樣子。只認得靠內容認帳的那幾格：鍵、帳戶不會被換掉。 @param {any} row */
const asThen = (row) => ({ ...row, ...Object.fromEntries(Object.entries(row.readOld ?? {}).filter(([cell]) => READ_OLD.has(cell))) });
/** 靠內容認帳的那幾格，以前讀成別的是哪幾格、那時讀成什麼（沒有的是 null）。每一格都一樣的回 undefined。 @param {any} t @param {any} was */
const former = (t, was) => {
  const cells = [...READ_OLD.keys()].filter(cell => was[cell] !== t[cell]);
  return cells.length ? Object.fromEntries(cells.map(cell => [cell, was[cell]])) : undefined;
};
/** @template T @param {Map<string, T[]>} map @param {string} key @param {T} each */
const put = (map, key, each) => { const list = map.get(key); if (list) list.push(each); else map.set(key, [each]); };
/** 一份一份拿走：還有這個內容的就給一份（後放的先給），沒有了回 undefined；rest＝還沒被拿走的。 @template T @param {T[]} list @param {(each: T) => string} how */
const stock = (list, how) => {
  /** @type {Map<string, T[]>} */ const left = new Map();
  for (const each of list) put(left, how(each), each);
  return { take: (/** @type {string} */ text) => left.get(text)?.pop(), rest: () => [...left.values()].flat() };
};
/** 沒有編號的那幾列，照以前的做法會加哪幾列：內容一樣的先配掉，剩下的按數量抵。兩邊都用以前讀的。 @param {any[]} rows @param {Each[]} list */
const asBefore = (rows, list) => { const { insertRefs } = reconcileFingerprintRows(rows.map(asThen), list.map(each => each.was)); return list.filter((_, n) => insertRefs[n]); };
/** 點名：同一個叫法，叫的是哪一個（不只一個的記 true）。other＝除了自己，還有沒有別的也這樣叫。 */
const roll = () => {
  /** @type {Map<string, string | true>} */ const called = new Map();
  return {
    call: (/** @type {string} */ name, /** @type {string} */ who) => { const had = called.get(name); called.set(name, had === undefined || had === who ? who : true); },
    other: (/** @type {string} */ name, /** @type {string} */ me) => { const who = called.get(name); return who !== undefined && who !== me; },
  };
};
const texts = (/** @type {Each[]} */ list) => JSON.stringify(list.map(each => each.text).sort());
/** 哪一筆：有官方編號的就是那個鍵，沒有的是內容指紋（不含第幾筆）。 @param {any} row */
const keyOf = (row) => { const ref = fullRef(row); return isOfficialRef(ref) ? ref : baseRef(ref); };
const placeOf = (/** @type {any} */ t, /** @type {string} */ symbol, account = accountOf(t)) => `${symbol}|${t.tradeDate}|${t.side}|${account}`;
const bodyOf = (/** @type {any} */ t, symbol = ticker(t.symbol)) => [symbol, t.tradeDate, t.side, t.quantity, t.price, t.netSettlement].join('|');
/** 帳上沒有記號的那幾筆，代號、編號要是編號寫法，看不出當時是字面還是編號：記換好的那一個。來比的字面、換好的都會找，兩種讀法都比得到。 @param {Stand} it @param {string} text */
const asRead = (it, text) => (it.old && coded(text) ? spelled(text) : text);
const IDS = [['transactionID', 'txn'], ['tradeID', 'trd'], ['ibExecID', 'exe']], KINDS = ['', 'txn', 'trd', 'exe'];
/** 一個編號，比的時候怎麼叫。IBKR 更正一筆成交，換上來的 ibExecID 只差最後一個點後面的數字（`….01.01` → `….01.02`；https://interactivebrokers.github.io/tws-api/executions_commissions.html ），
 *  所以多一種不看那一段的叫法。組合單的每一腿也可能只差那一段，那一種連代號一起比。 @param {string} kind @param {string} id @param {string} symbol */
const idNames = (kind, id, symbol) => [[kind, id], ...(kind === 'exe' ? [[kind, `${id.replace(/\.\d+$/, '')}|${symbol}`]] : [])];
/** 帳上那一筆另外記著的那幾種編號，比的時候怎麼叫。 @param {any} row */
const otherNames = (row) => (row.otherIds ?? []).flatMap((/** @type {string} */ each) => idNames(each.slice(0, 3), each.slice(4), ticker(row.symbol)));

/**
 * 記完以後，這次加的那幾筆，哪幾筆跟別的分不清。沒牽涉到多收的不管：以前就是那樣。
 * @param {Stand[]} after @param {any[]} dropped 這一份裡的取消列（`BUY (Ca.)`；買賣別看不懂的也算）
 * @returns {Each[][]} 每一處一份：先不收這幾列，那一處就跟以前一樣。空的＝分不清的是帳上那一筆，這一份裡沒有哪一列可以先不收
 */
function blurred(after, dropped) {
  const { call, other } = roll();
  // 取消列不收，也不猜它是買是賣。以前被它取消的那一筆要是讀不懂，帳上就沒有；現在讀得懂了，不可以多出一筆已經取消的
  for (const t of dropped) for (const side of ['buy', 'sell']) call(`${placeOf({ ...t, side }, ticker(t.symbol))}|dropped`, 'dropped');
  /** 怎麼叫 → 這次才多收的那幾列。 @type {Map<string, Each[]>} */ const extras = new Map();
  for (const it of after) {
    const { key, kind, t } = it, from = accountOf(t), symbol = asRead(it, ticker(t.symbol)), place = placeOf(t, symbol);
    if (it.loose) call(`${place}|loose|${kind}`, key);
    if (it.gone) call(`${place}|gone|${kind}`, key);
    if (it.held) call(`${place}|held`, key);
    if (it.loose && it.old && !t.otherIds) call(`${place}|blank|${kind}`, key);
    if (it.bare) { call(`${place}|bare`, key); for (const each of it.lates) put(extras, `${place}|bare`, each); }
    // 認帳的編號種類一樣、號碼不一樣，本來是兩筆；可是報表沒有指明的那一筆，別種編號跟這次的一樣：說不定就是它更正過、換了號碼。所以沒有指明的多一種叫法（`*`）
    for (const name of [`${kind}=${bodyOf(t, symbol)}`, ...(it.loose ? [kind, `${kind}*`] : [kind]).flatMap(how => it.ids.map(([each, id]) => `${how}|${each}|${asRead(it, id)}`))]) {
      for (const late of it.late ? ['', 'late'] : ['']) call(`${from}|${late}|${name}`, key);
      for (const each of it.extra) put(extras, `${from}|${name}`, each);
      if (it.old && it.loose) call(`*|${name}`, from);
    }
  }
  return after.flatMap(({ key, kind, ids, t, fresh, extra }) => {
    if (!fresh) return [];
    const late = extra.length > 0, symbols = [ticker(t.symbol), spelled(t.symbol)], places = symbols.flatMap(symbol => [t.sourceAccountId, ''].map(account => placeOf(t, symbol, account)));
    /** 那裡（代號的兩種讀法都算，帳上看不出是哪個帳戶的也算）除了自己，有沒有這樣的一筆。 */ const near = (/** @type {string} */ what, me = '') => places.some(place => other(`${place}|${what}`, me));
    // 那裡有報表沒有指明的：要加的這一筆，說不定就是它換了編號、或更正過。這一筆是多收的，每一筆沒有指明的都要看；不是的話只看多收的那幾筆，跟別的混在一起以前也一樣。
    // 同一種編號、號碼不一樣的，就真的是兩筆；可是這次在那裡列了沒有編號的（要加的這一筆自己就是，也算），就不一定：沒有編號的那一筆，說不定才是報表沒有指明的那一筆，要加的這一筆，說不定是它在帳上抵掉的那一筆
    // 帳上多收的那一筆，這次有一列跟它一模一樣，也不一定是它：那一列說不定是另一筆（帳上沒有指明的）更正成這樣，要加的這一筆才是它
    const lost = (/** @type {string} */ each) => near(`${late ? 'loose' : 'gone'}|${each}`, key), swapped = !late && near('held') && KINDS.some(each => near(`loose|${each}`, key));
    const stuck = swapped || KINDS.some(each => each !== kind && lost(each)), mixed = near('bare') && lost(kind);
    // 要加的這一筆是多收的，還有兩種看不出來：說不定它已經取消了；或帳上那一筆是 #854 以前存的，只留一種編號，這一筆的別種沒有得比
    const hidden = late && (near('dropped') || (ids.some(([which]) => which !== kind) && near(`blank|${kind}`, key)));
    // 內容一樣、編號不是同一種；或有一種編號的號碼一樣：是同一筆的樣子，同一份裡列了兩次也算。兩筆都不是多收的不比，以前就是各記一筆
    const names = [...symbols.flatMap(symbol => KINDS.filter(each => !each || each !== kind).map(each => `${each}=${bodyOf(t, symbol)}`)),
      ...ids.flatMap(([which, id]) => [...KINDS.filter(each => each !== kind || which === kind), `${kind}*`].flatMap(each => [id, spelled(id)].map(text => `${each}|${which}|${text}`)))];
    // 帳戶看起來不一樣的：帳本不留帳戶原文，沒記號的那一筆看不出是兩個帳戶、還是同一個帳戶的兩種寫法，除非這次的報表把它列出來了
    if (!hidden && !stuck && !mixed && !names.some(name => other(`${t.sourceAccountId}|${late ? '' : 'late'}|${name}`, key) || (late && other(`*|${name}`, t.sourceAccountId)))) return [];
    // 要加的這一筆自己就是多收的，先不收它；不是的話，先不收的是這一份裡讓它分不清的那幾列：沒有編號的，或跟它是同一筆的樣子的
    if (late || stuck) return [late ? extra : []];
    return [(mixed ? places.map(place => `${place}|bare`) : names.map(name => `${t.sourceAccountId}|${name}`)).flatMap(name => extras.get(name) ?? [])];
  });
}

/**
 * @param {any[]} booked 帳上的成交（securityTrades） @param {any[]} raws 報表裡的成交，原來的格子
 * @returns {null | { skipped: Record<string, number>, official: { t: Trade, others: string[] }[], late: Set<string>, sure: { row: any, old?: object }[], added: { t: Trade, sourceRef: string, late: boolean, old?: object }[] }}
 *   null＝認不準，整份停下。official＝有官方編號的，照鍵換或加；late＝其中還是多收的那幾個鍵；sure＝帳上不再是多收的那幾筆；added＝沒有官方編號、要加的。old＝那一筆的 `readOld`。
 */
export function planTrades(booked, raws) {
  /** 分原因跳過計數（Codex S2r1#1/#2：總數以**原始列數**為基準——壞列 normalize 成 null 也要算；病因各自說對，使用者才知道去 Flex 補勾哪個欄位）。
   * unsure＝讀得懂，只是分不清是不是帳上另外那一筆：每一欄都勾了，不可以算進「缺」的那幾種。 @type {Record<string, number>} */
  const skipped = { badRow: 0, cancelOrUnknown: 0, missingAccount: 0, missingCurrency: 0, missingCore: 0, unsupportedCurrency: 0, unsupportedFeeCurrency: 0, unsure: 0 };
  /** @type {Trade[]} */ const dropped = [];
  /** @type {Each[]} */ let list = [];
  for (const raw of raws) {
    const t = normalizeIbTrade(raw), why = whyNot(t);
    if (t && why === 'cancelOrUnknown') dropped.push(t);
    if (!t || why) { skipped[why]++; continue; }
    const given = IDS.filter(([name]) => raw[name]), keys = given.map(([name, kind]) => `ib|${kind}|${t.sourceAccountId}|${raw[name]}`), ids = given.flatMap(([name, kind]) => idNames(kind, String(raw[name]), ticker(t.symbol)));
    const then = raw['&'] ? normalizeIbTrade({ ...raw, ...raw['&'] }) : t, late = Boolean(whyNot(then)), was = then && !late ? then : t;
    list.push({ t, was, old: former(t, was), text: written(t), late, silent: silentCosts(raw, t), literal: coded(raw.accountId) || coded(ids[0]?.[1] ?? t.symbol), ids, others: given.slice(1).map(([name, kind]) => `${kind}|${raw[name]}`), keys,
      legible: coded(raw.accountId) ? [] : keys.filter(key => !coded(key)) });
  }
  // 先不收的那幾列拿掉以後，本來靠它們才分得清的，說不定又分不清了：從原來的帳再算一次，到沒有為止。每一次至少少一列，一定會停。
  // 有一處沒有哪一列可以先不收的，再拿掉別的也一樣：拿掉只會讓帳上更多筆沒有列出來
  for (;;) {
    const { unsure, ...plan } = settle(booked, list, dropped);
    if (!unsure.length) return { skipped, ...plan };
    if (unsure.some(some => !some.length)) return null;
    const leave = new Set(unsure.flat());
    skipped.unsure += leave.size;
    list = list.filter(each => !leave.has(each));
  }
}

/** 照這幾列算一次。unsure＝分不清的每一處，各是哪幾列先不收（空的＝看不出是哪幾列）；有的話，別的格子不能用。 @param {any[]} booked @param {Each[]} list @param {Trade[]} dropped */
function settle(booked, list, dropped) {
  /** 鍵 → 這次報表裡的那幾列。 @type {Map<string, Each[]>} */ const coming = new Map();
  for (const each of list) put(coming, each.t.sourceRef, each);
  /** 鍵 → 帳上的那幾筆。 @type {Map<string, any[]>} */ const own = new Map();
  for (const row of booked) if (row.source === 'ibkr') put(own, keyOf(row), row);
  /** 帳上沒有這次的鍵，可是照另一種編號列出來了的那幾筆。一列只算列出一筆：同一列不能當成兩筆的證明。 */
  const named = new Set(list.map(each => (own.has(each.t.sourceRef) ? '' : each.legible.find(key => own.has(key)) ?? '')));
  /** 沒有官方編號的，這次要加的那幾列。 @type {Map<Each, { late: boolean, sourceRef: string, old?: object }>} */ const adding = new Map();
  /** @type {Set<string>} */ const late = new Set(); /** @type {{ row: any, old?: object }[]} */ const sure = []; /** @type {Stand[]} */ const after = []; /** @type {Each[][]} */ const unsure = [];
  // 同一個官方編號，這一份裡寫了兩種內容：看不出哪一種才對。排在後面的編號，只跟照那一種編號認帳的列比；兩列都照前面那一種認帳、號碼不一樣，就是兩筆
  const says = roll(), first = roll();
  for (const { keys, text } of list) for (const key of keys) { says.call(key, text); if (key === keys[0]) first.call(key, text); }
  const torn = list.filter(({ late, keys, text }) => late && (keys.some(key => first.other(key, text)) || says.other(keys[0], text)));
  if (torn.length) unsure.push(torn);
  for (const key of new Set([...own.keys(), ...coming.keys()])) {
    const mine = own.get(key) ?? [], group = coming.get(key) ?? [], t = group.at(-1)?.t ?? mine.at(-1), old = mine.filter(row => !row.readLate), marked = mine.filter(row => row.readLate);
    const lates = group.filter(each => each.late), plain = group.filter(each => !each.late), literal = old.length > 0 && group.some(each => each.literal);
    const [, kind = '', id = ''] = /^ib\|(txn|trd|exe)\|(?:[\da-f]{12}\|)?(.+)$/s.exec(key) ?? [];
    /** @type {Stand} */ const it = { key, kind, ids: [...(kind ? idNames(kind, id, ticker(t.symbol)) : []), ...mine.flatMap(otherNames), ...group.flatMap(each => each.ids)], t, late: marked.length > 0, old: old.length > 0, loose: !group.length && !named.has(key), gone: !group.length && !named.has(key) && marked.length > 0, bare: !kind && group.length > 0, lates, held: false, fresh: false, extra: [] };
    after.push(it);
    if (!group.length) continue;
    if (kind) {
      // 字面就像編號寫法的，帳上那一筆說不定是別的，內容不一樣不能蓋。以前不會有這一次換：這次沒給的手續費、稅，照整列換會把帳上記著的清掉
      const clash = lates.filter(each => mine.some(row => (literal && !row.readLate && written(row) !== each.text) || each.silent.some(cell => row[cell] != null)));
      if (clash.length) { unsure.push(clash); continue; }
      it.fresh = !mine.length || (literal && mine.some(row => written(row) !== group[0].text)); it.late = !old.length && !plain.length;
      if (it.late) late.add(key);
      if (it.late && it.fresh) it.extra = lates;
      continue;
    }
    // 內容一模一樣的先配掉：以前就收得進來的列先配，帳上沒記號的先給
    const here = stock([...marked, ...old], written), extra = [...plain, ...lates].filter(each => !here.take(each.text)), gone = here.rest();
    it.loose = gone.length > 0; it.gone = gone.some(row => row.readLate);
    // 多收的，內容對不上，帳上又有這次沒列出來的：說不定就是那一筆更正過，不可以悄悄按數量抵掉
    const strange = literal ? lates : gone.length ? extra.filter(each => each.late) : [];
    if (strange.length) { unsure.push(strange); continue; }
    // 以前就收得進來的那幾列，照以前的做法會加幾列、是哪幾列。牽涉到多收的、或有一格以前讀成別的，先照現在的內容配：
    // 帳上沒記號的裡面有一模一樣的，配掉；有記號的裡面有一模一樣的，就是它，不用再加，也不拿去抵別筆；剩下的才照以前的做法抵
    const odd = plain.some(each => each.old) || old.some(row => row.readOld), found = stock(old, written), left = plain.filter(each => !found.take(each.text)), quiet = found.rest();
    /** @type {Map<Each, any>} */ const twins = new Map(), same = stock(marked, written);
    for (const each of left) { const row = same.take(each.text); if (row) twins.set(each, row); }
    const others = (/** @type {Each[]} */ some) => some.filter(each => !twins.has(each)), rest = odd || lates.length || marked.length ? asBefore(quiet, others(left)) : asBefore(old, plain);
    // 帳上還有對不上的，兩種讀法選出來要加的又不一樣：分不出是哪一筆。還有多收的這次沒列出來：要加的這幾列，說不定就是它更正過
    if ((odd && gone.length && quiet.length && texts(rest) !== texts(asBefore(old, others(plain)))) || (rest.length && it.gone)) { unsure.push(lates); continue; }
    // 以前會加幾筆，帳上有記號的就有幾筆拿掉記號：那幾筆以前就會有
    const clear = [...twins].slice(0, Math.max(0, left.length - quiet.length)).map(([each, row]) => ({ row, old: each.old }));
    // 帳上每一筆都列出來了，對不上的就都是另外的成交；不然只加以前會加的那幾列
    const known = stock(rest, each => each.text), adds = lates.length && !gone.length ? extra : rest, more = [];
    let last = mine.reduce((max, row) => Math.max(max, Number(/\|#(\d+)$/.exec(row.sourceRef)?.[1] ?? 0)), 0);
    for (const each of adds) {
      const usual = known.take(each.text);
      if (!usual) more.push(each);
      adding.set(each, { late: !usual, sourceRef: `${key}|#${++last}`, old: usual?.old });
    }
    sure.push(...clear); it.held = clear.length < marked.length; it.fresh = adds.length > 0; it.late = more.length > 0 || it.held;
    // 直接寫的那一列也是這次才多加的：帳上那一筆是靠多收的那一列才對上的，先不收它，直接寫的就照以前那樣抵掉
    it.extra = more.every(each => each.late) ? more : lates;
  }
  if (!unsure.length) unsure.push(...blurred(after, dropped));
  return { unsure, official: list.filter(each => each.ids.length), late, sure, added: list.flatMap(each => { const how = adding.get(each); return how ? [{ t: each.t, ...how }] : []; }) };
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
  for (const { t, others } of official) {
    const row = { ...cells(t, t.sourceRef, late.has(t.sourceRef)), ...(others.length && { otherIds: others }) }, existing = byRef.get(t.sourceRef);
    if (!existing) { byRef.set(t.sourceRef, add(row)); continue; }
    for (const key of Object.keys(existing)) if (!KEEP.has(key)) delete existing[key];
    Object.assign(existing, row);
    updated++;
  }
  // 指紋列（無官方識別碼）：**內容比對＋計數對帳**（自審三 HIGH 根治）——只插入、永不就地更新既有列；
  // 序號＝庫內該 base 已用最大序＋1（視窗位移/補印插入都不會覆寫或漏記）。
  for (const { row, old } of sure) { delete row.readLate; if (old) row.readOld = old; }
  for (const { t, sourceRef, late: isLate, old } of added) add({ ...cells(t, sourceRef, isLate), ...(old && { readOld: old }) });
  return { added: count, updated };
}
