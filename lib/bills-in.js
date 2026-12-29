// @ts-check
// 一個月的帳單到齊了沒（純函式，不讀寫資料庫）。信用卡帳單常在月中截止，下半個月刷的要等下一期才看得到；
// 只看日曆的話，剛過完的那個月會少一截，看起來像變省了。
// 這裡看得到的只有匯進來的明細：整期沒刷的帳單一筆都留不下來，跟沒匯長得一樣。
// 所以只追每期都在刷的卡；漏匯的那一期，靠銀行扣的卡費來對。
import { isCardTx, isOneOff } from '../public/modules/categories.js';
import { CARD_ISSUERS, cardIssuerText, issuersNamed } from '../public/modules/card-issuers.js';
import { bankRawText } from './bank-alias.js';
import { isRealDate, isRealMonth } from './schema.js';
/** @typedef {import('./types.js').Db} Db */
/** 一份帳單：印的應繳金額、每一筆刷卡。 @typedef {{ dues: Set<unknown>, swiped: { date: string, amount: number }[] }} Bill */
/** 一張信用卡匯過的帳單。banks＝它是哪一家的；periods＝哪幾期（一期＝結帳那個月）、那一期記在每張卡的帳單；first、last＝最早和最近一期；
 * lost＝銀行扣過錢、明細卻沒匯的那幾期；reach＝刷卡明細算到哪一天；registered＝還登記著（從卡片追蹤刪掉的，明細照樣留在帳上）。
 * @typedef {{ name: string, banks: string[], day: number, registered: boolean, periods: Map<string, Map<string, Bill>>, lost: Set<string>, first: string, last: string, reach: string }} Card */

/** 銀行對帳單上繳卡費的字樣；匯入時照這個認，不給分類。 */
export const CARD_BILL_PAID = /卡費|信用卡款/;

/** 往後推幾個月。 @param {string} month YYYY-MM @param {number} n */
const shift = (month, n) => new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5)) - 1 + n, 1)).toISOString().slice(0, 7);
/** 那個月的第幾天，超過月底算月底。 @param {string} month @param {number} day */
const dayIn = (month, day) => `${month}-${String(Math.min(day, new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5)), 0)).getUTCDate())).padStart(2, '0')}`;
const endOf = (/** @type {string} */ month) => dayIn(month, 31);
const textOf = (/** @type {unknown} */ v) => typeof v === 'string' ? v : '';
/** 卡片登記的結帳日。不是 1 到 31 號的當作沒登記，不然會算出 11 月 1.5 日。 @param {unknown} v */
const closingDay = (v) => { const day = Number(v); return Number.isInteger(day) && day >= 1 && day <= 31 ? day : 0; };

/**
 * 每張信用卡匯過的帳單。金融卡的明細跟著銀行那份進來，不在這裡。
 * 同一家、同一天結帳的幾張常合寫一份帳單，匯入時整份記在其中一張 ⇒ 當成一張看（都沒登記結帳日的也是），名字用最近一期的那張。
 * @param {Db} db @param {string} now 這個月
 */
function cardBills(db, now) {
  const known = new Map((db.cards || []).map(c => {
    const issuer = cardIssuerText(c), banks = issuer ? banksOf(issuer, '') : null, day = closingDay(c.statementDay);
    return [String(c.id), { name: textOf(c.name), banks, day, key: banks ? `${banks}|${day}` : String(c.id) }];
  }));
  /** @type {Map<string, Card>} */
  const cards = new Map();
  for (const t of db.transactions || []) {
    if (!isCardTx(t) || t.source !== 'stmt' || t.bankBatch || !isRealDate(t.date)) continue;
    const [id, printed] = textOf(t.stmtRef).split('|'), c = known.get(id), day = c?.day ?? 0, key = c?.key ?? id;
    const date = isRealDate(printed) ? printed : t.date, swiped = date.slice(0, 7), told = textOf(t.stmtMonth);   // 刷卡日可以改，帳單印的那天留在 stmtRef
    // 期別讀不出來、或跟日子對不上的，照結帳日推
    const period = isRealMonth(told) && told >= swiped && told <= now ? told : shift(swiped, day && date > dayIn(swiped, day) ? 1 : 0);
    if (period > now) continue;   // 還沒結帳的不會有帳單，是日子讀錯了：一筆 12/20 讀成隔年的，會讓別張卡看起來都沒在用
    const card = cards.get(key) ?? { name: '', banks: c?.banks ?? banksOf('', c?.name || textOf(t.account)), day, registered: Boolean(c), periods: new Map(), lost: new Set(), first: period, last: '', reach: '' };
    const bills = card.periods.get(period) ?? new Map(), bill = bills.get(id) ?? { dues: new Set(), swiped: [] };
    bill.dues.add(t.stmtDue).add(t.stmtDueAlt);
    bill.swiped.push({ date, amount: Number(t.amount) });
    card.periods.set(period, bills.set(id, bill));
    if (period < card.first) card.first = period;
    if (period >= card.last) Object.assign(card, { last: period, name: c?.name ?? '' });
    // 沒登記結帳日的卡，只知道那一期在這個月裡結帳：前一個月一定蓋滿了，這個月算到看得到的最後一筆
    for (const each of [date, endOf(shift(period, -1)), day ? dayIn(period, day) : '']) if (each > card.reach) card.reach = each;
    cards.set(key, card);
  }
  return [...cards.values()];
}

/** 比對用的寫法：「銀行」的各種全名收成一種，各家自己的名字不動。 @param {string} name */
const tidy = (name) => name.normalize('NFKC').replace(/臺/g, '台').replace(/滙/g, '匯').replace(/\((?:台灣|香港)\)/g, '').replace(/(?:國際)?商業(?:儲蓄)?銀行|商銀/g, '銀行');
const LISTED = CARD_ISSUERS.map(each => tidy(each.name));

/** 這段字最像這一家的地方：連著的幾個字，照順序都挑得進全名（代繳北富銀信用卡費、台北富邦銀行 → 北富銀）。 @param {string} text @param {string} full */
function wordFor(text, full) {
  let best = '';
  for (let from = 0; from < text.length; from++) {
    let to = from;
    for (let at = -1; to < text.length && (at = full.indexOf(text[to], at + 1)) >= 0;) to++;
    if (to - from > best.length && /[^銀行]/.test(text.slice(from, to))) best = text.slice(from, to);
  }
  return best;
}

/**
 * 這段字寫的是哪一家：最像的才算，一樣像的都列。一家都沒寫＝null；一個字對得上好幾家（台銀、華銀）＝空的。
 * @param {string} text @param {string[]} names @returns {string[] | null}
 */
function banksIn(text, names) {
  const said = tidy(text).replace(/信用卡|台灣(?=\s*(?:pay|行動支付|票據))/gi, ' ');   // 不去掉的話，台中信用卡費會讀出中信、台灣Pay 會讀出台灣銀行
  const words = names.map(full => wordFor(said, full)), word = words.reduce((a, b) => b.length > a.length ? b : a, ''), one = word.replace(/[銀行]/g, '').length < 2;
  if (one && !word.includes('銀')) return null;
  const like = names.filter((_, i) => words[i].length === word.length);
  return one && like.length > 1 ? [] : like;
}

/**
 * 這張卡是哪一家的；沒填發卡行、或已經刪掉的，看卡名。自己打的發卡行只寫簡稱的（國泰世華、中信），中文字照順序挑得進一家的全名、而且只有那一家，就是那一家；
 * 已經寫到「銀行」的當成全名，不猜（中國銀行不是中國信託）。不在清單上的用原來的字，去掉「卡」，不然會跟「台新卡費」的卡字湊成更像的。 @param {string} issuer @param {string} name
 */
function banksOf(issuer, name) {
  const listed = issuer ? issuersNamed(issuer).map(each => tidy(each.name)) : banksIn(name, LISTED);
  if (listed?.length) return listed;
  const own = tidy(issuer || name).replace(/信用卡|卡|\s/g, ''), short = own.replace(/\P{Script=Han}/gu, '');
  const like = short.length < 2 || own.includes('銀行') ? [] : LISTED.filter(full => wordFor(short, full) === short);
  return like.length === 1 ? like : [own];
}

/** 這段字寫的是哪幾張卡，連發卡行清單一起比。寫的是別家＝空的；一家都沒寫＝null。 @param {string} text @param {Card[]} cards */
function cardsNamed(text, cards) {
  const banks = banksIn(text, [...new Set([...LISTED, ...cards.flatMap(c => c.banks)])]);
  return banks && cards.filter(c => c.banks.some(bank => banks.includes(bank)));
}

/**
 * 銀行扣的每一筆卡費，找不找得到那一期的刷卡明細。認得出是哪張卡、那一期也匯過，或金額對得上，就算找得到。
 * 沒寫是哪一家的，當作銀行自己的卡；連是哪家銀行的帳都不知道（手動記的），有一張卡匯過那一期就不追。
 * 認得出是哪張卡、偏偏缺那一期的，記在那張卡的 lost（從沒匯過帳單的卡不在 cards 裡，不會有）。
 * @param {Db} db @param {Card[]} cards
 */
function cardPayments(db, cards) {
  /** @type {{ date: string, month: string, amount: number, named: Card[] | null, found: boolean }[]} */
  const paid = [];
  for (const t of db.transactions || []) {
    if (isCardTx(t) || isOneOff(t) || t.type !== 'expense' || textOf(t.category).trim() || !(Number(t.amount) > 0) || !isRealDate(t.date)) continue;
    const raw = bankRawText(t), text = (raw.ok ? [raw.summary, raw.note] : [t.summary, t.remark, t.note]).map(textOf).join(' ');
    if (!CARD_BILL_PAID.test(text)) continue;
    paid.push({ date: t.date, month: t.date.slice(0, 7), amount: Number(t.amount), named: cardsNamed(text, cards) ?? (raw.ok ? cardsNamed(raw.bank, cards) ?? [] : null), found: false });
  }
  paid.sort((a, b) => Number(a.date > b.date) - Number(a.date < b.date));
  // 付的是這天以前最近結帳的那一期；結帳當天，那一期的帳單還沒印出來
  const closed = (/** @type {Card} */ card, /** @type {string} */ date) => shift(date.slice(0, 7), card.day && dayIn(date.slice(0, 7), card.day) >= date ? -1 : 0);
  const billsOf = (/** @type {Card} */ card, /** @type {string} */ period) => [...(card.periods.get(period)?.values() ?? [])];
  // 也可能晚一個月才繳，所以再往前看一期。沒登記結帳日的卡不知道是哪一期，舊的先對，才不會搶走下一筆的
  const both = (/** @type {Card} */ card, /** @type {string} */ date) => (card.day ? [0, -1] : [-1, 0]).flatMap(n => billsOf(card, shift(closed(card, date), n)));
  // 一份帳單印的金額只抵一筆：每期都繳一樣的錢，漏匯的那一期才看得出來
  const settle = (/** @type {Bill[]} */ bills, /** @type {number} */ amount) => { const bill = bills.find(each => each.dues.has(amount)); bill?.dues.clear(); return Boolean(bill); };
  // 結帳前就先繳清：下一期帳單裡，到那天為止刷的加起來剛好這麼多。前三期都有、偏偏這一期沒有的不看，照樣當漏匯
  const early = (/** @type {Card} */ card, /** @type {string} */ date, /** @type {number} */ amount) => {
    const period = closed(card, date), swiped = billsOf(card, shift(period, 1)).flatMap(bill => bill.swiped).filter(each => each.date <= date);
    const gap = !card.periods.has(period) && [1, 2, 3].every(n => card.periods.has(shift(period, -n)));
    return !gap && swiped.reduce((n, each) => n + each.amount, 0) === amount;
  };
  for (const each of paid) {
    const bills = (each.named ?? cards).flatMap(card => card.day ? billsOf(card, closed(card, each.date)) : both(card, each.date));
    each.found = settle(bills, each.amount) || bills.length > 0;
  }
  // 沒填發卡行、或已經刪掉的卡只剩卡名，不一定看得出是哪一家的
  const unknown = cards.filter(card => !card.banks.some(bank => LISTED.includes(bank)));
  for (const each of paid.filter(one => !one.found)) {
    each.found = settle(cards.flatMap(card => both(card, each.date)), each.amount) || (each.named?.length ? each.named : cards).some(card => early(card, each.date, each.amount));
    if (each.found) continue;
    // 新卡的第一期以前，繳的可能是刪掉的舊卡，不說新卡缺
    const before = (/** @type {Card} */ card) => { const period = closed(card, each.date); return period < card.first && unknown.some(one => one.periods.has(period)); };
    // 同一家有好幾張的，算最近還在匯的那張，不然早就不用的舊卡會像還在用
    const card = each.named?.filter(one => one.day && !before(one)).sort((a, b) => Number(a.last < b.last) - Number(a.last > b.last))[0];
    card?.lost.add(closed(card, each.date));
  }
  return paid;
}

/**
 * 這幾個月各還缺哪些帳單；不缺的不列。months 是圖上看得到的月份，由舊到新。
 * cards：until＝這張卡的刷卡明細只算到哪一天；lost＝缺哪一期（銀行扣過那一期的錢）。bank＝平常都有匯的銀行對帳單，這個月沒有。
 * @param {Db} db @param {string[]} months @param {string} now 這個月
 * @returns {Map<string, { cards: { name: string, until?: string, lost?: string }[], bank: boolean }>}
 */
export function missingBills(db, months, now) {
  const cards = cardBills(db, now), out = new Map();
  cardPayments(db, cards);   // 填好每張卡的 lost
  // 每期都在刷：最近四期都有明細，或銀行扣過那一期的錢；還沒有四期的，從第一期算起
  const steady = (/** @type {Card} */ c) => [1, 2, 3].map(n => shift(c.last, -n)).every(month => c.periods.has(month) || c.lost.has(month) || month < c.first);
  // 沒在用了：別張卡的明細，已經過了它最近一期以後的第二個結帳日
  const idle = (/** @type {Card} */ c) => { const second = dayIn(shift([c.last, ...c.lost].sort().slice(-1)[0], 2), c.day || 31); return cards.some(other => other.reach >= second); };
  const kept = cards.filter(c => c.registered && steady(c) && !idle(c));
  const banked = new Set((db.transactions || []).filter(t => t.source === 'bank' && !isOneOff(t) && isRealDate(t.date) && ['income', 'expense'].includes(String(t.type))).map(t => String(t.date).slice(0, 7)));
  const usual = months.filter(month => banked.has(month)).length * 3 >= months.length * 2;   // 本來就不匯銀行的人，不會每個月都被說沒到齊
  for (const month of months) {
    /** @type {{ name: string, until?: string, lost?: string }[]} */
    const late = kept.filter(c => c.reach < endOf(month)).map(({ name, reach }) => ({ name, until: reach }));
    // 一期跨兩個月：結帳那個月的前半，和前一個月的後半
    for (const card of cards) for (const period of card.lost) {
      if ((month === period || (month === shift(period, -1) && dayIn(month, card.day) < endOf(month))) && !late.some(each => each.name === card.name)) late.push({ name: card.name, lost: period });
    }
    const bank = usual && !banked.has(month);
    if (late.length || bank) out.set(month, { cards: late, bank });
  }
  return out;
}

/** 那個月銀行扣了卡費，卻找不到那一期的刷卡明細：那張卡的帳單可能還沒匯，總消費會少算。 @param {Db} db @param {string} month @param {string} now 這個月 */
export function strayCardPayments(db, month, now) {
  const stray = cardPayments(db, cardBills(db, now)).filter(each => each.month === month && !each.found);
  return { count: stray.length, total: stray.reduce((n, each) => n + each.amount, 0) };
}
