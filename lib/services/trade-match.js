// @ts-check
// IBKR 報表裡的成交怎麼記進查帳（securityTrades）：哪幾筆加、哪幾筆換、哪幾筆帳上本來就有。
// 先在這裡算好，ib-sync.js 照著寫：檢查過的和寫進去的是同一份結果。純函式，不碰資料庫。
//
// #854 以前讀不懂、會略過的列（別的格子寫成編號、數字有千分位逗號；lib/ib.js 把以前的樣子記在 `&` 底下）也收，下面叫「多收的」。
// 這種列說不定帳上已經有了、已經取消了，或之後又用別種編號出現；硬存會讓同一筆多一份，或蓋掉別的一筆。所以：
// ①多收的記著 `readLate`，到以前就收得進來的列用同一個鍵、足夠的份數再出現為止。
// ②以前就收得進來的列，每一個鍵加幾筆、換哪幾筆，跟「沒有多收過」一樣。沒有官方編號的，拿掉有記號的、照 `readOld` 換回去，就是以前會有的那幾筆：之後再來什麼，才算得出以前會怎麼做。
//   沒有官方編號的靠內容認：先照現在的內容配，配不到的照以前的做法按數量抵。有一格以前讀成別的（手續費 `1,777` 讀成沒有），存現在讀的，以前讀的另外記在 `readOld`，兩種讀法都拿來對。
//   照多收的那一列更正過的，以前的程式會停在更正前的內容：也記在 `readOld`，之後沒有編號的一列說不定是它又改回去了，靠這個才看得出來。
// ③牽涉到多收的，分不出是不是另外那一筆：這一份裡多收的那幾列先不收，跟 #854 以前一樣略過，算進略過的筆數（`unsure`），其餘的照收。
//   沒有哪一列可以先不收的（帳上那一筆才是多收的），回 null：整份停下，一筆都不寫。
import { CURRENCIES, FIELD_SCHEMA, oldCellsOf } from '../schema.js';
import { accountFingerprint, baseRef, isOfficialRef, normalizeIbTrade, reconcileFingerprintRows } from './security-trades.js';

/** @typedef {NonNullable<ReturnType<typeof normalizeIbTrade>>} Trade */
/** 帳上那一筆是哪個帳戶的（指紋）。沒有另外記的，鍵裡面就有；兩邊都沒有的是空字串。 @param {any} row @returns {string} */
const accountOf = (row) => row.sourceAccountId || /^ib\|(?:txn|trd|exe|fp)\|([\da-f]{12})\|/.exec(String(row.sourceRef || ''))?.[1] || '';
/** 報表裡收得進來的一列。was＝以前讀的（那時收不進來的，就是 t）；old＝以前讀成別的那幾格，那時讀成什麼；text＝會寫進帳上的內容；late＝多收的；literal＝認帳的字面就像編號寫法；
 * ids＝它帶著的每一種官方編號，比的時候怎麼叫；others＝認帳那一種以外的，記進 `otherIds`；legible＝照那幾種編號認帳各是哪一個鍵，字面不像編號寫法的那幾個（像的話，看不出帳上那一筆當時是怎麼讀的）；silent＝報表沒給的那幾格費用。
 * @typedef {{ t: Trade, was: Trade, old?: object, text: string, late: boolean, literal: boolean, ids: string[][], others: string[], legible: string[], silent: string[] }} Each */
/** 記完以後帳上的一筆；沒有官方編號的，內容指紋一樣的算在一起。kind＝哪一種官方編號（沒有的是空字串）；ids＝帳上那一筆有的、這次的報表寫的每一種編號，told＝這次的有帳上沒有的；
 * late＝帳上多收的那幾筆，記完以後還記著；old＝裡面有沒記號的，看不出當時是怎麼讀的；
 * loose＝裡面有這次的報表沒有指明的：沒有列出來，或內容對不上、只靠數量抵掉；gone＝沒有指明的裡面有多收的；bare＝這次的報表列了，可是沒有編號；lates＝這次的報表裡，這個鍵多收的那幾列；
 * held＝沒有編號、帳上多收的那幾筆，這次只靠內容一模一樣認出來；fresh＝這次有加，或照鍵換了內容、可是鍵就像編號寫法：換上來的說不定是另一筆；changed＝照鍵換了內容；only＝內容沒有換，帳上記著的編號也都留著，只是多了別種；moved＝連日期或代號、買賣別都換了；
 * extra＝這些都是多收的那幾列帶來的：先不收它們，這個鍵就跟以前一樣；brings＝同一個鍵另外有直接寫的，多收的這幾列只多帶了編號來。
 * @typedef {{ key: string, kind: string, ids: string[][], told: boolean, t: any, late: boolean, old: boolean, loose: boolean, gone: boolean, bare: boolean, lates: Each[], held: boolean, fresh: boolean, changed: boolean, only: boolean, moved: boolean, extra: Each[], brings: Each[] }} Stand */

const ticker = (/** @type {any} */ s) => String(s || '').toUpperCase().trim();
/** 帳上的成交照這次報表更新時，留著第一次的這幾格。 */
const KEEP = new Set(['id', 'importBatch', 'importedAt', 'sourceRef']);
const NOT_CONTENT = new Set([...KEEP, 'readLate', 'readOld', 'otherIds', 'sourceAccountId', 'sourceAccountLabel']);
/** 成交的內容是哪幾格：登記在 lib/schema.js 的，扣掉第一次記的、這裡自己記的；帳戶另外照 accountOf 比。 */
const CONTENT = Object.keys(FIELD_SCHEMA.securityTrades).filter(cell => !NOT_CONTENT.has(cell));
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

/** 明說取消的買賣別。空白、看不懂的不算：報表沒勾那一欄的話，每一筆都是空白，不可以從此都不收。 @param {any} said */
const isCancel = (said) => String(said).includes('(Ca.)');
export const coded = (/** @type {any} */ text) => String(text).includes('&#');
/** 編號的寫法（`CSP&#88;`）全部換成字，換到沒有為止。帳上那一個只有一部分是編號、別的是字面，兩邊換完還是一樣。 @param {any} text */
export const spelled = (text) => {
  for (let now = String(text ?? ''); ;) {
    const was = now;
    now = was.replace(/&#(?:x([\da-f]+)|(\d+));/gi, (ref, hex, ten) => { const n = hex ? parseInt(hex, 16) : Number(ten); return n <= 0x10FFFF ? String.fromCodePoint(n) : ref; });
    if (now === was) return `~${ticker(now)}`;
  }
};
/** 成交的內容；兩筆一樣，換過去什麼都不會變。沒有那一格、那一格是 null 寫出來一樣：null 不存進帳本。 @param {any} t */
const written = (t) => JSON.stringify([accountOf(t), ...CONTENT.map(cell => t[cell])]);
/** 帳上的一筆，以前的程式會停在什麼樣子。`readOld` 只有可以記的那幾格（存檔、匯入都要過 lib/schema.js）。 @param {any} row */
const asThen = (row) => ({ ...row, ...row.readOld });
/** 可以記的那幾格，以前是別的樣子的是哪幾格、那時是什麼（沒有的是 null）。每一格都一樣的回 undefined。 @param {any} t @param {any} was */
const former = (t, was) => {
  const cells = oldCellsOf(t.sourceRef).filter(cell => (was[cell] ?? null) !== (t[cell] ?? null));
  return cells.length ? Object.fromEntries(cells.map(cell => [cell, was[cell] ?? null])) : undefined;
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
const alike = (/** @type {string[]} */ some, /** @type {string[]} */ others) => JSON.stringify([...some].sort()) === JSON.stringify([...others].sort());
/** 要加的那幾列各要記下什麼 `readOld`，照著換回去才會是以前會加的那幾列：先配以前讀起來一樣的；配不到的，以前加的是另一列，就記那一列的。 @param {Each[]} due @param {Each[]} usual 跟 due 一樣多 @returns {Map<Each | undefined, object | undefined>} */
const oldOf = (due, usual) => {
  const left = stock(usual, each => written(each.was)), same = new Set(due.filter(each => left.take(written(each.was)))), others = left.rest();
  return new Map(due.map(each => [each, same.has(each) ? each.old : former(each.t, others.pop()?.was)]));
};
/** 點名：同一個叫法，叫的是哪一個（不只一個的記 true）。other＝除了自己，還有沒有別的也這樣叫。 */
const roll = () => {
  /** @type {Map<string, string | true>} */ const called = new Map();
  return {
    call: (/** @type {string} */ name, /** @type {string} */ who) => { const had = called.get(name); called.set(name, had === undefined || had === who ? who : true); },
    other: (/** @type {string} */ name, /** @type {string} */ me) => { const who = called.get(name); return who !== undefined && who !== me; },
  };
};
/** 分不清的都記在這裡：leave＝這一份裡先不收哪幾列；stop＝有一處連哪一列可以先不收都說不出來。一處一處的名單不留著：五萬列互相分不清的話，乘起來記憶體會不夠。 */
const doubts = () => {
  const found = { /** @type {Set<Each>} */ leave: new Set(), stop: false };
  return { found, add: (/** @type {Each[]} */ some) => { if (!some.length) found.stop = true; for (const each of some) found.leave.add(each); } };
};
/** 哪一筆：有官方編號的就是那個鍵，沒有的是內容指紋（不含第幾筆）。 @param {any} row */
const keyOf = (row) => { const ref = fullRef(row); return isOfficialRef(ref) ? ref : baseRef(ref); };
const placeOf = (/** @type {any} */ t, symbol = ticker(t.symbol), account = accountOf(t)) => `${symbol}|${t.tradeDate}|${t.side}|${account}`;
const bodyOf = (/** @type {any} */ t, symbol = ticker(t.symbol)) => [symbol, t.tradeDate, t.side, t.quantity, t.price, t.netSettlement].join('|');
/** 帳上沒有記號的那幾筆，代號、編號要是編號寫法，看不出當時是字面還是編號：記換好的那一個。來比的字面、換好的都會找，兩種讀法都比得到。 @param {Stand} it @param {string} text */
const asRead = (it, text) => (it.old && coded(text) ? spelled(text) : text);
const IDS = [['transactionID', 'txn'], ['tradeID', 'trd'], ['ibExecID', 'exe']], KINDS = IDS.map(([, kind]) => kind);
/** 有幾種編號的各種湊法，空的排第一。 @template T @param {T[]} list */
const mixes = (list) => list.reduce((all, one) => [...all, ...all.map(some => [...some, one])], /** @type {T[][]} */ ([[]]));
/** 一筆可能帶著哪幾種編號；空的＝沒有編號。 */
const SETS = mixes(KINDS);
/** 帶著哪幾種，照固定的順序。 @param {string[][]} ids */
const kindsOf = (ids) => KINDS.filter(kind => ids.some(([which]) => which === kind));
/** 一個編號，比的時候怎麼叫。IBKR 更正一筆成交，換上來的 ibExecID 只差最後一個點後面的數字（`….01.01` → `….01.02`；https://interactivebrokers.github.io/tws-api/executions_commissions.html ），
 *  所以多一種不看那一段的叫法，留著那個點，才不會跟別筆整個編號撞在一起。代號不看：更正的說不定就是代號。 @param {string} kind @param {string} id */
const idNames = (kind, id) => [[kind, id], ...(kind === 'exe' ? [[kind, id.replace(/\.\d+$/, '.')]] : [])];
/** 帳上那一筆的每一種編號，比的時候怎麼叫。 @param {any} row @param {string} kind 認帳的是哪一種（沒有編號的是空字串） @param {string} id */
const namesOf = (row, kind, id) => [...(kind ? [[kind, id]] : []), ...(row.otherIds ?? []).map((/** @type {string} */ other) => [other.slice(0, 3), other.slice(4)])].flatMap(([which, no]) => idNames(which, no));
const called = (/** @type {string} */ account, /** @type {string[]} */ [kind, id]) => `${account}|${kind}|${id}`;
/** 認帳那一種以外的編號，一種留一個：這次寫了的換成這次的，沒寫的留著帳上的。這一份裡寫了兩個不一樣的，看不出哪一個才是，那一種就不留。 @param {any} row 帳上那一筆 @param {Each[]} group */
const keptIds = (row, group) => IDS.flatMap(([, which]) => {
  const mine = (/** @type {string[]} */ list) => list.filter(each => each.startsWith(`${which}|`)), said = new Set(mine(group.flatMap(each => each.others)));
  return said.size ? [...said].slice(0, said.size === 1 ? 1 : 0) : mine(row?.otherIds ?? []);
});

/**
 * 記完以後，這次加的、換過的那幾筆，哪幾筆跟別的分不清。沒牽涉到多收的不管：以前就是那樣。
 * @param {Stand[]} after @param {Trade[]} dropped 這一份裡的取消列（`BUY (Ca.)`；買賣別看不懂的也算） @param {Set<string>} cancelled 取消過的編號（這一份的，和以前的報表說過的）
 * @param {(some: Each[]) => void} doubt 每一處說一次：先不收這幾列，那一處就跟以前一樣。空的＝分不清的是帳上那一筆，這一份裡沒有哪一列可以先不收
 * @returns {Each[]} 也分不清，可是內容跟帳上那一筆一樣、只多帶了帳上沒有的那一種編號來的（`only`）。別列先拿掉，還分不清才輪到它們：先拿掉的話，帳上那一筆就變成沒有列出來，還丟了一個可以比的編號
 */
function blurred(after, dropped, cancelled, doubt) {
  const { call, other } = roll();
  // 取消列不收，也不猜它是買是賣。以前被它取消的那一筆要是讀不懂，帳上就沒有；現在讀得懂了，不可以多出一筆已經取消的，也不可以照它換掉帳上的
  for (const t of dropped) for (const side of ['buy', 'sell']) call(`${placeOf({ ...t, side })}|dropped`, 'dropped');
  /** 怎麼叫 → 這次才多收的那幾列。 @type {Map<string, Each[]>} */ const extras = new Map();
  for (const it of after) {
    const { key, t } = it, from = accountOf(t), symbol = asRead(it, ticker(t.symbol)), place = placeOf(t, symbol), kinds = kindsOf(it.ids);
    if (it.loose) call(`${place}|loose|${kinds}`, key);
    if (it.gone) call(`${place}|gone|${kinds}`, key);
    if (it.held) call(`${place}|held`, key);
    for (const each of it.brings) for (const [which, id] of each.ids) put(extras, `${from}|${which}|${asRead(it, id)}`, each);
    if (it.bare) { call(`${place}|bare`, key); for (const each of it.lates) put(extras, `${place}|bare`, each); }
    for (const name of [`${kinds}=${bodyOf(t, symbol)}`, ...it.ids.map(([which, id]) => `${which}|${asRead(it, id)}`)]) {
      call(`${from}||${name}`, key);
      if (it.old && it.loose) call(`*|${name}`, from);
      if (!it.late) continue;
      call(`${from}|late|${name}`, key);
      // 說不定是這幾列才帶來的（別種編號、換過的日期或代號）：先不收它們試試看。帳上那一筆本來就這樣的話，下一次一樣分不清，再停下
      for (const each of it.extra) put(extras, `${from}|${name}`, each);
    }
  }
  /** 分不清的那幾筆直接寫的，是哪幾個叫法引起的。 @type {Set<string>} */ const blamed = new Set(), /** @type {Each[]} */ known = [];
  for (const { key, ids, told, t, fresh, changed, only, moved, extra } of after) {
    if (!fresh && !changed && !told) continue;
    const late = extra.length > 0, symbols = [ticker(t.symbol), spelled(t.symbol)], places = symbols.flatMap(symbol => [t.sourceAccountId, ''].map(account => placeOf(t, symbol, account)));
    /** 那裡（代號的兩種讀法都算，帳上看不出是哪個帳戶的也算）除了自己，有沒有這樣的一筆。 */ const near = (/** @type {string} */ what, me = '') => places.some(place => other(`${place}|${what}`, me));
    // 說不定它已經取消了：這一份的那一天有取消列，或它的編號取消過。只是原樣再列一次的不算，帳上什麼都不會動
    const off = late && (fresh || changed) && (near('dropped') || ids.some(id => cancelled.has(called(t.sourceAccountId, id))));
    // 那裡有報表沒有指明的：要加的這一筆，說不定就是它換了編號、或更正過。這一筆是多收的，每一筆沒有指明的都要看；不是的話只看多收的那幾筆，跟別的混在一起以前也一樣。
    // 有一種編號兩筆都有、號碼不一樣的，就真的是兩筆（一樣的，下面會比到）。多收的那一筆，要它帶著的每一種都有得比：帳上以前只留一種，說不定就是那一筆換了其中一種的號碼
    // 有得比也不一定：這次在那裡列了沒有編號的（要加的這一筆自己就是，也算），它說不定才是報表沒有指明的那一筆，要加的這一筆，說不定是它在帳上抵掉的那一筆
    // 帳上多收的那一筆，這次有一列跟它一模一樣，也不一定是它：那一列說不定是另一筆（帳上沒有指明的）更正成這樣，要加的這一筆才是它
    const mine = kindsOf(ids), shares = (/** @type {string[]} */ set) => mine.some(each => set.includes(each)), comparable = (/** @type {string[]} */ set) => (mine.length ? shares(set) && (!late || mine.every(each => set.includes(each))) : !set.length);
    const lost = (/** @type {string[]} */ set) => near(`${late ? 'loose' : 'gone'}|${set}`, key), swapped = near('held') && SETS.some(set => near(`loose|${set}`, key));
    const stuck = fresh && (swapped || SETS.some(set => !comparable(set) && lost(set))), mixed = fresh && near('bare') && SETS.some(set => comparable(set) && lost(set));
    // 有一種編號的號碼跟別筆的一樣：不管認帳的那一種一不一樣，都是同一筆的樣子；照鍵換了內容的也比，換上來的說不定是別的一筆。
    // 要加的、連日期或代號都換了的，還比內容：內容一樣、編號不是同一種的，也是同一筆的樣子。兩筆都不是多收的不比，以前就是各記一筆
    const names = [...ids.flatMap(([which, id]) => [id, spelled(id)].map(text => `${which}|${text}`)),
      ...(fresh || moved ? symbols.flatMap(symbol => SETS.filter(set => !shares(set)).map(set => `${set}=${bodyOf(t, symbol)}`)) : [])];
    // 帳戶看起來不一樣的：帳本不留帳戶原文，沒記號的那一筆看不出是兩個帳戶、還是同一個帳戶的兩種寫法，除非這次的報表把它列出來了
    if (!off && !stuck && !mixed && !names.some(name => other(`${t.sourceAccountId}|${late ? '' : 'late'}|${name}`, key) || (late && other(`*|${name}`, t.sourceAccountId)))) continue;
    // 要加的這一筆自己就是多收的，先不收它；不是的話，先不收的是這一份裡讓它分不清的那幾列：沒有編號的，或跟它是同一筆的樣子的
    const why = late ? [] : (mixed ? places.map(place => `${place}|bare`) : names.map(name => `${t.sourceAccountId}|${name}`)).filter(name => extras.has(name));
    if (why.length) for (const name of why) blamed.add(name); else if (late && only) known.push(...extra); else doubt(late ? extra : []);
  }
  for (const name of blamed) doubt(extras.get(name) ?? []);
  return known;
}

/**
 * 帳上照多收的那一列更正過、這次沒有照它的鍵列出來的那幾筆：有一列的內容跟更正前的對得起來，說不定就是它又改回去了。
 * 以前的程式停在更正前，剛好是對的；這裡要是悄悄按數量抵掉，帳上就停在更正過的那一版。所以多收的先不收，不是多收的整份停下。
 * @param {Stand[]} after @param {Each[]} list @param {Map<string, any[]>} own @param {(some: Each[]) => void} doubt 跟 blurred 一樣
 */
function undone(after, list, own, doubt) {
  const fixed = after.filter(({ kind, t }) => kind && t.readOld);
  if (!fixed.length) return;
  const look = (/** @type {string[]} */ cells, /** @type {any} */ t) => JSON.stringify(cells.map(cell => t[cell]));
  /** 換過的那幾格裡，這一列寫了哪幾格、兩種讀法各讀成什麼。沒寫的看不出來是哪一版，只比有寫的。 @param {Each} each @param {string[]} cells */
  const said = (each, cells) => { const some = cells.filter(cell => each.t[/** @type {keyof Trade} */ (cell)] != null && each.t[/** @type {keyof Trade} */ (cell)] !== ''); return { some, texts: [look(some, each.t), look(some, each.was)] }; };
  /** 哪一列寫了這個編號。 @type {Map<string, Each[]>} */ const citing = new Map();
  for (const each of list) for (const id of each.ids) put(citing, called(each.t.sourceAccountId, id), each);
  const shown = stock(list.filter(each => !each.ids.length), each => each.text);
  /** @type {Set<Each>} */ const again = new Set();
  /** 更正前的大樣 → 大樣以外哪幾格換過、有哪幾種編號、是不是好像列出來了 → 那幾筆更正前的樣子。 @type {Map<string, Map<string, { cells: string[], kinds: string[], listed: boolean, rows: any[], seen: Map<string, Set<string>> }>>} */ const back = new Map();
  for (const { t: row, ids } of fixed) {
    const from = accountOf(row), was = asThen(row), cells = oldCellsOf('').filter(cell => cell in row.readOld), kinds = kindsOf(ids), body = bodyOf(was);
    // 寫了它的編號的就是它（它自己的鍵以外）：帳上還沒有那一列，內容又是更正前的，才是改回去
    const cited = ids.flatMap(id => citing.get(called(from, id)) ?? []);
    for (const each of cited) { const { some, texts } = said(each, cells); if (!own.has(each.t.sourceRef) && bodyOf(each.t) === body && texts.includes(look(some, was))) again.add(each); }
    if (cited.length) continue;
    // 沒有編號的一列跟它現在的內容一模一樣：列出來的說不定就是它，沒有改回去；也說不定是另一筆。直接寫的照收，以前也是；多收的先不收
    const listed = Boolean(shown.take(written(row)));
    const piles = back.get(`${from}|${body}`) ?? new Map(), how = [...cells, ...kinds, listed].join(), pile = piles.get(how) ?? { cells, kinds, listed, rows: [], seen: new Map() };
    pile.rows.push(was); back.set(`${from}|${body}`, piles.set(how, pile));
  }
  for (const each of list) {
    // 照編號列出來的是帳上別的那一筆，跟這裡沒有關係
    if (each.legible.some(key => own.has(key))) continue;
    for (const { cells, kinds, listed, rows, seen } of back.get(`${each.t.sourceAccountId}|${bodyOf(each.t)}`)?.values() ?? []) {
      // 有一種編號兩邊都有、號碼不一樣，就是兩筆
      if ((listed && !each.late) || each.ids.some(([which]) => kinds.includes(which))) continue;
      const { some, texts } = said(each, cells), name = some.join();
      if (!seen.has(name)) seen.set(name, new Set(rows.map(was => look(some, was))));
      if (texts.some(text => seen.get(name)?.has(text))) again.add(each);
    }
  }
  for (const each of again) doubt(each.late ? [each] : []);
}

/** 先不收幾列以後，要從原來的帳再算一次。算到這麼多次還有分不清的，這一份裡剩下多收的就一起先不收：平常兩三次就停，可是一筆牽動一筆的話，次數會跟著列數長，每一次又要把整份走一遍。 */
const ROUNDS = 10;

/**
 * @param {any[]} booked 帳上的成交（securityTrades） @param {any[]} raws 報表裡的成交，原來的格子 @param {string[]} [known] 以前的報表說過已經取消的編號（settings.ib.cancelledIds）
 * @returns {null | { skipped: Record<string, number>, cancelled: string[], official: { t: Trade, others: string[], old?: object }[], late: Set<string>, sure: { row: any, old?: object }[], added: { t: Trade, sourceRef: string, late: boolean, old?: object }[] }}
 *   null＝認不準，整份停下。cancelled＝加上這一份以後，取消過的編號；official＝有官方編號的，照鍵換或加；late＝其中還是多收的那幾個鍵；sure＝帳上不再是多收的、或 `readOld` 要改的那幾筆；added＝沒有官方編號、要加的。old＝那一筆的 `readOld`。
 */
export function planTrades(booked, raws, known = []) {
  /** 分原因跳過計數（Codex S2r1#1/#2：總數以**原始列數**為基準——壞列 normalize 成 null 也要算；病因各自說對，使用者才知道去 Flex 補勾哪個欄位）。
   * unsure＝讀得懂，只是分不清是不是帳上另外那一筆，或沒有編號、列得比帳上多：每一欄都勾了，不可以算進「缺」的那幾種。 @type {Record<string, number>} */
  const skipped = { badRow: 0, cancelOrUnknown: 0, missingAccount: 0, missingCurrency: 0, missingCore: 0, unsupportedCurrency: 0, unsupportedFeeCurrency: 0, unsure: 0 };
  /** @type {Trade[]} */ const dropped = [], cancelled = new Set(known);
  /** @type {Each[]} */ let list = [];
  for (const raw of raws) {
    const t = normalizeIbTrade(raw), why = whyNot(t), given = IDS.filter(([name]) => raw[name]), ids = given.flatMap(([name, kind]) => idNames(kind, String(raw[name])));
    // 取消列的數量寫 0、空白或沒寫，整列就讀不出來；是哪一天、哪一檔還看得到，線索照留。編號要記下來：原來那一筆說不定比取消列晚到
    const off = t ?? normalizeIbTrade({ ...raw, quantity: 1 });
    if (off?.flags.unknownType) dropped.push(off);
    if (raw.accountId && isCancel(raw.buySell)) for (const id of ids) cancelled.add(called(accountFingerprint(String(raw.accountId)), id));
    if (!t || why) { skipped[why]++; continue; }
    const keys = given.map(([name, kind]) => `ib|${kind}|${t.sourceAccountId}|${raw[name]}`);
    const then = raw['&'] ? normalizeIbTrade({ ...raw, ...raw['&'] }) : t, late = Boolean(whyNot(then)), was = then && !late ? then : t;
    list.push({ t, was, old: former(t, was), text: written(t), late, silent: silentCosts(raw, t), literal: coded(raw.accountId) || coded(ids[0]?.[1] ?? t.symbol), ids, others: given.slice(1).map(([name, kind]) => `${kind}|${raw[name]}`),
      legible: keys.filter(key => !coded(key)) });
  }
  /** @type {Each[]} */ const left = [];
  // 先不收的那幾列拿掉以後，本來靠它們才分得清的，說不定又分不清了：從原來的帳再算一次，到沒有為止。
  // 有一處沒有哪一列可以先不收的，再拿掉別的也一樣：拿掉只會讓帳上更多筆沒有列出來
  for (let round = 1; ; round++) {
    const { leave, stop, ...plan } = settle(booked, list, dropped, cancelled);
    if (stop) return null;
    if (!leave.size) return { skipped: { ...skipped, unsure: missing(booked, list, left, plan) }, cancelled: [...cancelled], ...plan };
    const out = round < ROUNDS ? leave : new Set(list.filter(each => each.late));
    for (const each of out) left.push(each);
    list = list.filter(each => !out.has(each));
  }
}

/** 哪幾種編號，寫成一串。 @param {string[]} refs */
const kindsIn = (refs) => refs.map(ref => ref.slice(3, 6)).join();

/** 多收的那幾列，有幾列沒有記進去。同一筆、同樣的內容本來就在帳上的，不是沒納入，不可以說成少收；帳上的一筆只抵報表的一列。
 * @param {any[]} booked @param {Each[]} list 收下的 @param {Each[]} left 先不收的 @param {{ official: { t: Trade, others: string[] }[], added: { t: Trade }[] }} plan */
function missing(booked, list, left, { official, added }) {
  // 都是直接寫的，就跟以前一樣：列得比帳上多，多的都加了
  if (!left.length && !list.some(each => each.late)) return 0;
  /** 有官方編號的，鍵 → 記完以後的內容、每一種編號各是哪一個鍵。 @type {Map<string, { text: string, refs: string[], used: boolean }>} */ const keyed = new Map();
  /** 沒有官方編號的，指紋 → 記完以後帳上還有幾筆沒有用掉、先不收的有幾列、其中幾列的內容帳上沒有。 @type {Map<string, { have: ReturnType<typeof stock<any>>, room: number, many: number, unmet: number }>} */ const bare = new Map();
  /** @type {Map<string, any[]>} */ const rows = new Map();
  const note = (/** @type {any} */ t, /** @type {string} */ key, /** @type {string[]} */ others) => keyed.set(key, { text: written(t), refs: [key, ...others.map(each => `ib|${each.slice(0, 3)}|${accountOf(t)}|${each.slice(4)}`)], used: false });
  for (const row of booked) { const key = keyOf(row); if (isOfficialRef(key)) note(row, key, row.otherIds ?? []); else put(rows, key, row); }
  for (const { t, others } of official) note(t, t.sourceRef, others);
  for (const { t } of added) put(rows, t.sourceRef, t);
  for (const [key, some] of rows) bare.set(key, { have: stock(some, written), room: some.length, many: 0, unmet: 0 });
  /** 帳上那一筆有哪幾種編號、其中哪幾種是幾號、內容 → 那幾筆。 @type {Map<string, { used: boolean }[]>} */ const citing = new Map(), wanted = new Set(left.filter(each => each.ids.length).map(each => each.text));
  for (const one of keyed.values()) if (wanted.has(one.text)) { const refs = one.refs.sort(); for (const some of mixes(refs).slice(1)) put(citing, [kindsIn(refs), ...some, one.text].join('\n'), one); }
  /** 這一列就是帳上的哪一筆：鍵一樣；或兩邊都有的那幾種編號，號碼都一樣，帳上那一筆也還沒有人認。 @param {Each} each */
  const found = ({ t, text, legible }) => {
    if (keyed.get(t.sourceRef)?.text === text) return true;
    for (const kinds of mixes(['exe', 'trd', 'txn']).slice(1)) {
      const both = legible.filter(ref => kinds.includes(kindsIn([ref]))).sort(), pile = both.length ? citing.get([kinds.join(), ...both, text].join('\n')) : undefined;
      for (let one = pile?.pop(); one; one = pile?.pop()) if (!one.used) { one.used = true; return true; }
    }
    return false;
  };
  // 照鍵認得出來的先認，那一筆就不能再抵別列；沒有編號的，收下的先認
  for (const { t, text } of [...list, ...left]) { const one = keyed.get(t.sourceRef); if (one?.text === text) one.used = true; }
  for (const { t, text } of list) { const pile = bare.get(t.sourceRef); if (pile) { pile.have.take(text); pile.room--; } }
  let count = 0;
  for (const each of left) {
    const pile = bare.get(each.t.sourceRef);
    if (pile) { pile.many++; if (!pile.have.take(each.text)) pile.unmet++; } else if (!found(each)) count++;
  }
  // 內容都對得上，帳上還是可能少一筆：直接寫的那幾列照以前那樣按數量抵掉了，抵的就是多收的配到的那一筆
  for (const { room, many, unmet } of bare.values()) count += Math.max(unmet, many - room);
  return count;
}

/** 照這幾列算一次。leave、stop 見 doubts；有分不清的話，別的格子不能用。 @param {any[]} booked @param {Each[]} list @param {Trade[]} dropped @param {Set<string>} cancelled */
function settle(booked, list, dropped, cancelled) {
  /** 鍵 → 這次報表裡的那幾列。 @type {Map<string, Each[]>} */ const coming = new Map();
  for (const each of list) put(coming, each.t.sourceRef, each);
  /** 鍵 → 帳上的那幾筆。 @type {Map<string, any[]>} */ const own = new Map();
  for (const row of booked) if (row.source === 'ibkr') put(own, keyOf(row), row);
  /** 帳上沒有這次的鍵，可是照另一種編號列出來了的那幾筆。一列只算列出一筆：同一列不能當成兩筆的證明。 */
  const named = new Set(list.map(each => (own.has(each.t.sourceRef) ? '' : each.legible.find(key => own.has(key)) ?? '')));
  /** 沒有官方編號的，這次要加的那幾列。 @type {Map<Each, { late: boolean, sourceRef: string, old?: object }>} */ const adding = new Map();
  /** @type {Set<string>} */ const late = new Set(); /** @type {{ row: any, old?: object }[]} */ const sure = []; /** @type {Stand[]} */ const after = [], { found, add: doubt } = doubts();
  /** 有官方編號的，記完以後帶著哪幾種別的編號、以前的程式會停在什麼內容。 @type {Map<string, { others: string[], old?: object }>} */ const keyed = new Map();
  // 同一個官方編號，這一份裡寫了兩種內容、或兩個不一樣的別種編號：看不出哪一種才對
  const says = roll(), what = (/** @type {Each} */ each) => (each.ids.length ? [['', each.text], ...each.others.map(id => [id.slice(0, 3), id])] : []);
  for (const each of list) for (const [cell, value] of what(each)) says.call(`${each.t.sourceRef}|${cell}`, value);
  const torn = list.filter(each => each.late && what(each).some(([cell, value]) => says.other(`${each.t.sourceRef}|${cell}`, value))), direct = new Set(torn.length ? list.filter(each => !each.late).map(each => each.t.sourceRef) : []);
  // 跟帳上一模一樣的那一列留著：它只是原樣再列一次。同一個鍵另外有直接寫的就不留，內容要照直接寫的
  const doubted = torn.filter(({ t, text, others }) => direct.has(t.sourceRef) || !own.get(t.sourceRef)?.some(row => written(row) === text && others.every(id => row.otherIds?.includes(id))));
  if (doubted.length) doubt(doubted);
  for (const key of new Set([...own.keys(), ...coming.keys()])) {
    const mine = own.get(key) ?? [], group = coming.get(key) ?? [], t = group.at(-1)?.t ?? mine.at(-1), old = mine.filter(row => !row.readLate), marked = mine.filter(row => row.readLate);
    const lates = group.filter(each => each.late), plain = group.filter(each => !each.late), literal = old.length > 0 && group.some(each => each.literal);
    const [, kind = '', id = ''] = /^ib\|(txn|trd|exe)\|(?:[\da-f]{12}\|)?(.+)$/s.exec(key) ?? [];
    const had = new Map(mine.flatMap(row => namesOf(row, kind, id)).map(each => [each.join('|'), each])), ids = new Map([...had, ...group.flatMap(each => each.ids).map(each => /** @type {[string, string[]]} */ ([each.join('|'), each]))]);
    /** @type {Stand} */ const it = { key, kind, ids: [...ids.values()], told: ids.size > had.size, t, late: marked.length > 0, old: old.length > 0, loose: !group.length && !named.has(key), gone: !group.length && marked.length > 0, bare: !kind && group.length > 0, lates, held: false, fresh: false, changed: false, only: false, moved: false, extra: [], brings: [] };
    after.push(it);
    if (!group.length) continue;
    if (kind) {
      // 字面就像編號寫法的，帳上那一筆說不定是別的，內容不一樣不能蓋。以前不會有這一次換：這次沒給的手續費、稅，照整列換會把帳上記著的清掉
      const clash = plain.length ? [] : lates.filter(each => mine.some(row => (literal && written(row) !== each.text) || each.silent.some(cell => row[cell] != null)));
      if (clash.length) { doubt(clash); continue; }
      const row = mine.at(-1), last = group[group.length - 1], others = keptIds(row, group);
      it.changed = mine.length > 0 && written(row) !== last.text; it.fresh = !mine.length || (literal && it.changed);
      it.only = !it.fresh && !it.changed && (row.otherIds ?? []).every((/** @type {string} */ id) => others.includes(id));
      it.late = marked.length > 0 && !plain.length; it.moved = mine.length > 0 && placeOf(row) !== placeOf(t);
      if (!old.length && !plain.length) late.add(key);
      if (plain.length) it.brings = lates; else it.extra = lates;
      // 只有多收的那幾列在換它：以前的程式會略過，停在換之前的樣子
      keyed.set(key, { others, old: old.length && !plain.length ? former(last.t, asThen(row)) : undefined });
      continue;
    }
    // 內容一模一樣的先配掉：以前就收得進來的列先配，帳上沒記號的先給
    const here = stock([...marked, ...old], written), extra = [...plain, ...lates].filter(each => !here.take(each.text)), gone = here.rest();
    it.loose = gone.length > 0; it.gone = gone.some(row => row.readLate);
    // 多收的，內容對不上，帳上又有這次沒列出來的：說不定就是那一筆更正過，不可以悄悄按數量抵掉
    const strange = literal ? lates : gone.length ? extra.filter(each => each.late) : [];
    if (strange.length) { doubt(strange); continue; }
    // 以前就收得進來的那幾列，以前的程式會加哪幾列。有一格以前讀成別的，先照現在的內容配，配不到的才照以前的做法抵
    const odd = plain.some(each => each.old) || old.some(row => row.readOld), usual = asBefore(old, plain), found = stock(old, written), left = plain.filter(each => !found.take(each.text)), quiet = found.rest(), due = odd ? asBefore(quiet, left) : usual;
    // 裡面跟帳上多收的一模一樣的：那一筆以前也會有了，拿掉記號，不用再加。列出來了、可是以前會拿它去抵別筆的，以前還是沒有它：記號留著
    /** @type {Map<Each, any>} */ const twins = new Map(), same = stock(marked, written);
    for (const each of due) { const row = same.take(each.text); if (row) twins.set(each, row); }
    const rest = due.filter(each => !twins.has(each)); it.held = twins.size < marked.length;
    // 說不出要加的是不是另外一筆：兩種讀法選出來的不一樣，帳上又有對不上的；或帳上多收的有一筆這次沒有列出來，要加的說不定就是它更正過。
    // 多收的那一筆，這次有一列跟它一模一樣，可是別的有沒列出來的：那一列說不定是別的更正成這樣，要加的才是它
    if ((odd && quiet.length && !alike(due.map(each => each.text), usual.map(each => each.text))) || (rest.length && (it.gone || (it.loose && it.held)))) { doubt(lates); continue; }
    // 現在的內容就跟以前會有的那幾筆一樣：以前讀的都不用再記
    const settled = odd && alike([...old.map(written), ...due.map(each => each.text)], [...old.map(row => written(asThen(row))), ...usual.map(each => written(each.was))]);
    const then = oldOf(odd && !settled ? due : [], usual);
    sure.push(...[...twins].map(([each, row]) => ({ row, old: then.get(each) })), ...old.filter(row => settled && row.readOld).map(row => ({ row })));
    // 帳上每一筆都列出來了，對不上的就都是另外的成交；不然只加以前會加的那幾列
    const known = stock(rest, each => each.text), adds = lates.length && !gone.length ? extra : rest, more = [];
    let last = mine.reduce((max, row) => Math.max(max, Number(/\|#(\d+)$/.exec(row.sourceRef)?.[1] ?? 0)), 0);
    for (const each of adds) {
      const one = known.take(each.text);
      if (!one) more.push(each);
      adding.set(each, { late: !one, sourceRef: `${key}|#${++last}`, old: then.get(one) });
    }
    // 以前會加的那一列不在裡面：以前比內容，不看交易所、手續費的幣別，抵掉的是另一列。多收的先不收，其餘就照以前那樣
    if (known.rest().length) { doubt(lates); continue; }
    it.fresh = adds.length > 0; it.late = it.held;
    // 直接寫的那一列也是這次才多加的：帳上那一筆是靠多收的那一列才對上的，先不收它，直接寫的就照以前那樣抵掉
    it.extra = more.every(each => each.late) ? more : lates;
  }
  if (!found.stop && !found.leave.size) {
    const known = blurred(after, dropped, cancelled, doubt);
    undone(after, list, own, doubt);
    if (known.length && !found.leave.size) doubt(known);
  }
  return { ...found, official: list.flatMap(({ t }) => { const how = keyed.get(t.sourceRef); return how ? [{ t, ...how }] : []; }), late, sure, added: list.flatMap(each => { const how = adding.get(each); return how ? [{ t: each.t, ...how }] : []; }) };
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
  for (const { t, others, old } of official) {
    const row = { ...cells(t, t.sourceRef, late.has(t.sourceRef)), ...(others.length && { otherIds: others }), ...(old && { readOld: old }) }, existing = byRef.get(t.sourceRef);
    if (!existing) { byRef.set(t.sourceRef, add(row)); continue; }
    for (const key of Object.keys(existing)) if (!KEEP.has(key)) delete existing[key];
    Object.assign(existing, row);
    updated++;
  }
  // 指紋列（無官方識別碼）：**內容比對＋計數對帳**（自審三 HIGH 根治）——只插入、永不就地更新既有列；
  // 序號＝庫內該 base 已用最大序＋1（視窗位移/補印插入都不會覆寫或漏記）。
  for (const { row, old } of sure) { delete row.readLate; delete row.readOld; if (old) row.readOld = old; }
  for (const { t, sourceRef, late: isLate, old } of added) add({ ...cells(t, sourceRef, isLate), ...(old && { readOld: old }) });
  return { added: count, updated };
}
