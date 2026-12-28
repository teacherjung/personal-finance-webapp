// @ts-check
// 一個月的帳單到齊了沒（純函式，不讀寫資料庫）。信用卡帳單常在月中截止，下半個月刷的要等下一期才看得到；
// 只看日曆的話，剛過完的那個月會少一截，看起來像變省了。
// 這裡看得到的只有匯進來的明細：整期沒刷的帳單一筆都留不下來，跟沒匯長得一樣。
// 所以只追每期都在刷的卡；漏匯的那一期，靠銀行扣的卡費來對。
import { isCardTx, isOneOff } from '../public/modules/categories.js';
import { cardIssuerText } from '../public/modules/card-issuers.js';
import { bankRawText } from './bank-alias.js';
import { isRealDate, isRealMonth } from './schema.js';
/** @typedef {import('./types.js').Db} Db */

/** 銀行對帳單上繳卡費的字樣；匯入時照這個認，不給分類。 */
export const CARD_BILL_PAID = /卡費|信用卡款/;

/** 往後推幾個月。 @param {string} month YYYY-MM @param {number} n */
const shift = (month, n) => new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5)) - 1 + n, 1)).toISOString().slice(0, 7);
/** 那個月的第幾天，超過月底算月底。 @param {string} month @param {number} day */
const dayIn = (month, day) => `${month}-${String(Math.min(day, new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5)), 0)).getUTCDate())).padStart(2, '0')}`;
const endOf = (/** @type {string} */ month) => dayIn(month, 31);
const textOf = (/** @type {unknown} */ v) => typeof v === 'string' ? v : '';

/**
 * 每張信用卡匯過哪幾期帳單（一期＝結帳那個月）、每期印的應繳金額、刷卡明細算到哪一天；最近匯的排前面。
 * 金融卡的明細跟著銀行那份進來，不在這裡。registered＝這張卡還登記著；從卡片追蹤刪掉的，明細照樣留在帳上。
 * @param {Db} db
 */
function cardBills(db) {
  const known = new Map((db.cards || []).map(c => [String(c.id), c]));
  /** @type {Map<string, { name: string, issuer: string, day: number, registered: boolean, periods: Map<string, Set<number>>, reach: string }>} */
  const cards = new Map();
  for (const t of db.transactions || []) {
    if (!isCardTx(t) || t.source !== 'stmt' || t.bankBatch || !isRealDate(t.date)) continue;
    const id = textOf(t.stmtRef).split('|')[0], c = known.get(id);
    const card = cards.get(id) ?? { name: textOf(c?.name) || textOf(t.account), issuer: cardIssuerText(c), day: Number(c?.statementDay) || 0, registered: Boolean(c), periods: new Map(), reach: '' };
    const swiped = t.date.slice(0, 7), period = isRealMonth(t.stmtMonth) && String(t.stmtMonth) > swiped ? String(t.stmtMonth) : swiped;
    const dues = card.periods.get(period) ?? new Set();
    for (const due of [t.stmtDue, t.stmtDueAlt]) if (typeof due === 'number') dues.add(due);
    card.periods.set(period, dues);
    // 沒登記結帳日的卡，只知道那一期在這個月裡結帳：前一個月一定蓋滿了，這個月算到看得到的最後一筆
    for (const day of [t.date, endOf(shift(period, -1)), card.day ? dayIn(period, card.day) : '']) if (day > card.reach) card.reach = day;
    cards.set(id, card);
  }
  return [...cards.values()].map(c => ({ ...c, last: [...c.periods.keys()].sort()[c.periods.size - 1] })).sort((a, b) => Number(a.last < b.last) - Number(a.last > b.last));
}

/** 每期都在刷：最近四期都有明細；還沒有四期的，從第一期算起。 @param {ReturnType<typeof cardBills>[number]} card */
const steady = ({ periods, last }) => [1, 2, 3].map(n => shift(last, -n)).every(month => periods.has(month) || month < [...periods.keys()].sort()[0]);

const tidy = (/** @type {string} */ name) => name.normalize('NFKC').replace(/臺/g, '台');
/** 銀行寫的是簡稱：全名照順序挑幾個字（北富銀＝台北富邦銀行、中信＝中國信託）。 @param {string} short @param {string} full */
function shortFor(short, full) {
  let at = -1;
  return [...tidy(short)].every(each => (at = tidy(full).indexOf(each, at + 1)) >= 0);
}
/** 「自動轉帳扣繳信用卡款」沒說是哪一家＝空字串；「代繳台新卡費」＝台新。 */
const PAYEE = /(?:自動|轉帳|扣繳|扣款|代繳|代扣|繳納|繳|還)*([\u4e00-\u9fff]*?)(?:國際|商業|商)*(?:銀行?)?(?:信用)?(?:卡費|卡款)/;

/**
 * 銀行扣的每一筆卡費，找不找得到那一期的刷卡明細。繳的錢跟哪一期印的應繳金額一樣，或認得出是哪張卡、那一期也匯過，就算找得到。
 * 沒寫是哪一家的，當作銀行自己的卡；連是哪家銀行的帳都不知道（手動記的），有一張卡匯過那一期就不追。
 * lost＝認得出是哪張卡、偏偏缺那一期（從沒匯過帳單的卡不在 cards 裡，不會有）。
 * @param {Db} db @param {ReturnType<typeof cardBills>} cards
 */
function cardPayments(db, cards) {
  const out = [];
  for (const t of db.transactions || []) {
    if (isCardTx(t) || isOneOff(t) || t.type !== 'expense' || textOf(t.category).trim() || !(Number(t.amount) > 0) || !isRealDate(t.date)) continue;
    const raw = bankRawText(t), text = raw.ok ? `${raw.summary} ${raw.note}` : `${textOf(t.summary)} ${textOf(t.note)}`;
    if (!CARD_BILL_PAID.test(text)) continue;
    const month = t.date.slice(0, 7), before = shift(month, -1), amount = Number(t.amount);
    const payee = PAYEE.exec(text)?.[1] || (raw.ok ? raw.bank : '');
    // 付的是這天以前最近結帳的那一期；沒登記結帳日的卡，兩期都算
    const named = cards.filter(c => shortFor(payee, `${c.issuer} ${c.name}`)).map(card => ({ card, periods: card.day ? [dayIn(month, card.day) <= t.date ? month : before] : [month, before] }));
    const found = named.some(({ card, periods }) => periods.some(each => card.periods.has(each)))
      || cards.some(card => [month, before].some(each => card.periods.get(each)?.has(amount)));
    const lost = found || !payee ? undefined : named.find(each => each.card.day);
    out.push({ month, amount, found, lost: lost && { card: lost.card, period: lost.periods[0] } });
  }
  return out;
}

/**
 * 這幾個月各還缺哪些帳單；不缺的不列。months 是圖上看得到的月份，由舊到新。
 * cards：until＝這張卡的刷卡明細只算到哪一天；lost＝缺哪一期（銀行扣過那一期的錢）。bank＝平常都有的銀行收支，這個月一筆都沒有。
 * @param {Db} db @param {string[]} months
 * @returns {Map<string, { cards: { name: string, until?: string, lost?: string }[], bank: boolean }>}
 */
export function missingBills(db, months) {
  const cards = cardBills(db), kept = cards.filter(c => c.registered && steady(c)), lost = cardPayments(db, cards).flatMap(each => each.lost ?? []), out = new Map();
  const banked = new Set((db.transactions || []).filter(t => !isCardTx(t) && !isOneOff(t) && isRealDate(t.date) && ['income', 'expense'].includes(String(t.type))).map(t => String(t.date).slice(0, 7)));
  const usual = months.filter(month => banked.has(month)).length * 3 >= months.length * 2;   // 本來就不匯銀行的人，不會每個月都被說沒到齊
  for (const month of months) {
    // 別張卡都往後匯了兩期、它還停在原地：當作沒在用了；真的漏匯，下面看銀行有沒有扣錢
    /** @type {{ name: string, until?: string, lost?: string }[]} */
    const late = kept.filter(c => c.reach < endOf(month) && c.last > shift(kept[0].last, -2)).map(({ name, reach }) => ({ name, until: reach }));
    // 一期跨兩個月：結帳那個月的前半，和前一個月的後半
    for (const { card, period } of lost) {
      if ((month === period || (month === shift(period, -1) && dayIn(period, card.day) < endOf(period))) && !late.some(each => each.name === card.name)) late.push({ name: card.name, lost: period });
    }
    const bank = usual && !banked.has(month);
    if (late.length || bank) out.set(month, { cards: late, bank });
  }
  return out;
}

/** 那個月銀行扣了卡費，卻找不到那一期的刷卡明細：那張卡的帳單可能還沒匯，總消費會少算。 @param {Db} db @param {string} month */
export function strayCardPayments(db, month) {
  const stray = cardPayments(db, cardBills(db)).filter(each => each.month === month && !each.found);
  return { count: stray.length, total: stray.reduce((n, each) => n + each.amount, 0) };
}
