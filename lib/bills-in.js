// @ts-check
// 一個月的帳單到齊了沒（純函式，不讀寫資料庫）。信用卡帳單常在月中截止，下半個月刷的要等下一期才看得到；
// 只看日曆的話，剛過完的那個月會少一截，看起來像變省了。
// 這裡看得到的只有匯進來的明細：整期沒刷的帳單一筆都留不下來，跟沒匯長得一樣。
// 所以只追每期都在刷的卡；漏匯的那一期，靠銀行扣的卡費來對。
import { DEBIT_CARD_SUMMARIES, isCardTx, isOneOff, isTwdConsumption } from '../public/modules/categories.js';
import { CARD_ISSUERS, cardCode, cardIssuerText } from '../public/modules/card-issuers.js';
import { filed, isDebit } from '../public/modules/cashflow-model.js';
import { bankRawText } from './bank-alias.js';
import { isRealDate, isRealMonth } from './schema.js';
import { escapeRe } from './store-rules.js';
/** @typedef {import('./types.js').Db} Db */
/** 一份帳單：印的應繳金額、每一筆刷卡。 @typedef {{ dues: Set<unknown>, swiped: { date: string, amount: number }[] }} Bill */
/** 一張信用卡匯過的帳單。banks＝它是哪一家的，sure＝看得出是哪一家；issuer、names＝發卡行和卡名，用來看是哪一家；periods＝哪幾期（一期＝結帳那個月）、那一期記在每張卡的帳單；
 * first、last＝最早和最近一期；lost＝銀行扣過錢、明細卻沒匯的那幾期；reach＝刷卡明細算到哪一天；registered＝還登記著（從卡片追蹤刪掉的，明細照樣留在帳上）。
 * @typedef {{ name: string, issuer: string, names: Set<string>, banks: string[], sure: boolean, day: number, registered: boolean, periods: Map<string, Map<string, Bill>>, lost: Set<string>, first: string, last: string, reach: string }} Card */
/** 銀行扣的一筆卡費。named＝寫的是哪幾張卡；able＝可以比金額的卡；bills＝可以抵的帳單；turn＝輪到它找的先後。
 * @typedef {{ turn: string, date: string, month: string, amount: number, named: Card[] | null, able: Card[], bills: Bill[], found: boolean }} Paid */

/** 往後推幾個月。 @param {string} month YYYY-MM @param {number} n */
const shift = (month, n) => new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5)) - 1 + n, 1)).toISOString().slice(0, 7);
/** 那個月的第幾天，超過月底算月底。 @param {string} month @param {number} day */
const dayIn = (month, day) => `${month}-${String(Math.min(day, new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5)), 0)).getUTCDate())).padStart(2, '0')}`;
const endOf = (/** @type {string} */ month) => dayIn(month, 31);
const textOf = (/** @type {unknown} */ v) => typeof v === 'string' ? v : typeof v === 'number' ? String(v) : '';
/** 卡片登記的結帳日。不是 1 到 31 號的當作沒登記，不然會算出 11 月 1.5 日。 @param {unknown} v */
const closingDay = (v) => { const day = Number(v); return Number.isInteger(day) && day >= 1 && day <= 31 ? day : 0; };

/** 登記著、收得到帳單的卡：跟匯入信用卡帳單時挑卡同一個條件。信用卡後來改成金融卡、會員卡的，跟刪掉的一樣看。 @param {Db} db */
const creditCards = (db) => (db.cards || []).filter(c => c && (c.type || 'credit') === 'credit');
/** 這張卡的發卡行：從清單選的看代號（兩家富邦的卡都寫「富邦」也分得出來），自己打的看字；代號跟字對不起來的，當作沒填。 @param {any} card */
const issuerOf = (card) => { const code = cardCode(card); return code.state === 'ok' ? code.issuer.name : code.state === 'none' ? cardIssuerText(card) : ''; };

/**
 * 每張信用卡匯過的帳單，照卡片追蹤的順序，刪掉的排後面。金融卡的明細跟著銀行那份進來，不在這裡。
 * 同一家、同一天結帳的幾張常合寫一份帳單，匯入時整份記在其中一張 ⇒ 當成一張看（都沒登記結帳日的也是），名字用最近一期的那張。
 * @param {Db} db @param {string} now 這個月
 */
function cardBills(db, now) {
  const known = new Map(creditCards(db).filter(c => textOf(c.id)).map(c => {
    const id = textOf(c.id), issuer = issuerOf(c), banks = banksOf(issuer), day = closingDay(c.statementDay);
    return [id, { issuer, name: textOf(c.name), day, key: banks.length ? `${banks}|${day}` : id }];
  }));
  /** @type {Map<string, Card>} */
  const cards = new Map();
  for (const t of db.transactions || []) {
    if (!isCardTx(t) || t.source !== 'stmt' || t.bankBatch) continue;
    const [id, printed] = textOf(t.stmtRef).split('|'), c = known.get(id), day = c?.day ?? 0, key = c?.key ?? id;
    const date = isRealDate(printed) ? printed : t.date;   // 刷卡日可以改、可以清空，帳單印的那天留在 stmtRef
    if (!isRealDate(date)) continue;
    const swiped = date.slice(0, 7), told = textOf(t.stmtMonth);
    // 期別讀不出來、或跟日子對不上的，照結帳日推
    const period = isRealMonth(told) && told >= swiped && told <= now ? told : shift(swiped, day && date > dayIn(swiped, day) ? 1 : 0);
    if (period > now) continue;   // 還沒結帳的不會有帳單，是日子讀錯了：一筆 12/20 讀成隔年的，會讓別張卡看起來都沒在用
    /** @type {Card} */
    const card = cards.get(key) ?? { name: '', issuer: c?.issuer ?? '', names: new Set(), banks: [], sure: false, day, registered: Boolean(c), periods: new Map(), lost: new Set(), first: period, last: '', reach: '' };
    const bills = card.periods.get(period) ?? new Map(), bill = bills.get(id) ?? { dues: new Set(), swiped: [] };
    bill.dues.add(t.stmtDue).add(t.stmtDueAlt);
    if (t.type === 'expense' && isTwdConsumption(t)) bill.swiped.push({ date, amount: Number(t.amount) });
    cards.set(key, card);
    card.names.add(c?.name || textOf(t.account));
    card.periods.set(period, bills.set(id, bill));
    if (period < card.first) card.first = period;
    if (period > card.last) card.last = period;
    // 沒登記結帳日的卡，只知道那一期在這個月裡結帳：前一個月一定蓋滿了，這個月算到看得到的最後一筆
    for (const each of [date, endOf(shift(period, -1)), day ? dayIn(period, day) : '']) if (each > card.reach) card.reach = each;
  }
  const keys = new Set([...[...known.values()].map(c => c.key), ...cards.keys()]);
  return [...keys].flatMap(key => cards.get(key) ?? []).map(card => {
    const banks = cardBanks(card.issuer, [...card.names].join('|')), name = [...known].find(([id]) => card.periods.get(card.last)?.has(id))?.[1].name ?? '';
    return Object.assign(card, { name, banks, sure: clear(banks) });
  });
}

/** 比對用的寫法：空白、大小寫、異體字、公司字尾、「銀行」的各種全名收成一種，各家自己的名字不動。（台灣）只有名字裡本來就有的四家去掉。 @param {string} name */
const tidy = (name) => name.normalize('NFKC').replace(/\s/g, '').toLowerCase().replace(/臺/g, '台').replace(/滙/g, '匯').replace(/信托/g, '信託').replace(/(?:股份)?有限公司/g, '')
  .replace(/(?:國際)?(?:(?:商業|儲蓄)*銀行|商銀)/g, '銀行').replace(/(?:中小|(?<=台灣))企業?銀行?/g, '企銀')
  .replace(/(?<=(?:星展|匯豐|渣打|花旗)(?:銀行)?)\(台灣\)|(?<=星展|匯豐|渣打|花旗)台灣/g, '').replace(/(?<!台北)富邦銀行\(香港\)/g, '香港富邦');
const LISTED = CARD_ISSUERS.map(each => tidy(each.name));
/** 清單以外認得的簡稱；只拿來讀卡費那一行，不當帳戶的身分。沒列的寫法當作沒寫是哪一家：猜得越寬，平常的詞越容易看成銀行（線上銀行不是上海銀行）。 */
const SHORT = { 國泰: '國泰世華銀行', 世華: '國泰世華銀行', 國世: '國泰世華銀行', 中信: '中國信託銀行', 北富: '台北富邦銀行', 合庫: '合作金庫銀行', 台企: '台灣企銀', 企銀: '台灣企銀', 台銀: '台灣銀行', 土銀: '土地銀行', 一銀: '第一銀行', 彰銀: '彰化銀行', 華銀: '華南銀行', 遠銀: '遠東銀行', 高銀: '高雄銀行' };
/** 去掉「銀行」是平常的詞，連著「銀」字才算（台灣Pay、台中分行、第一期、連線扣款）。 */
const COMMON = ['第一', '彰化', '台灣', '土地', '上海', '台中', '高雄', '將來', '連線'];
const bare = (/** @type {string} */ name) => name.replace(/銀行$/, '');
/** 一種名字（不含「銀行」）是哪幾家；富邦有兩家。 @type {Map<string, string[]>} */
const BANKS = new Map();
for (const each of CARD_ISSUERS) for (const name of new Set([each.name, ...(each.aka ?? [])].map(one => bare(tidy(one))))) BANKS.set(name, [...(BANKS.get(name) ?? []), tidy(each.name)]);
for (const [name, bank] of Object.entries(SHORT)) BANKS.set(name, [bank]);
/** 一段字裡找得到的寫法，各是哪幾家。 */
const WORDS = new Map([...BANKS].map(([name, banks]) => [COMMON.includes(name) ? `${name}銀` : name, banks]));
/** 後面接了這些就是別的詞：本土銀行、台中信用卡費、第三信用合作社。「一銀行動銀行」還是一銀，「中信用合作金庫」是兩家。 @param {string} word */
const except = (word) => /^.銀$/.test(word) ? '(?!行(?!動))' : /信$/.test(word) ? '(?!用(?:卡|合作(?!金庫)))' : '';

/**
 * 這段字（見 tidy）寫的是哪一家（富邦有兩家）；一家都沒寫＝null，寫了兩家的分不出是哪一家＝空的。all＝寫到的每一家。
 * words 裡自己打的名字整串照字面找。 @param {string} text @param {Map<string, string[]>} words @returns {{ bank: string[] | null, all: string[] }}
 */
function banksSaid(text, words) {
  const forms = [...words.keys()].sort((a, b) => b.length - a.length).map(word => escapeRe(word) + (WORDS.has(word) ? except(word) : ''));
  const hits = [...text.matchAll(new RegExp(forms.join('|'), 'g'))].map(hit => words.get(hit[0]) ?? []);
  return { bank: hits.length ? hits.reduce((a, b) => a.filter(bank => b.includes(bank))) : null, all: hits.flat() };
}

/**
 * 這一格是哪一家（發卡行、對帳單的銀行）：整格剛好是一家的名字或簡稱才算，前面多寫「台灣」、後面多寫「信用卡」的也算（台灣土地銀行、台新卡）。
 * 多了別的字就是原來那一整串，不猜：匯豐銀行(HK) 不是台灣那家匯豐，HSBC 台灣不是台灣銀行。
 * 空白、只寫「信用卡」的什麼都沒說＝空的，不然兩張不相干的卡會看成同一家。 @param {string} name
 */
function banksOf(name) {
  const own = tidy(name), word = own.replace(/(?:信用卡(?:中心)?|卡)$/, '');
  if (!own.replace(/信用卡(?:中心)?|銀行|卡/g, '')) return [];
  return [word, word.replace(/^台灣/, '')].flatMap(each => [each, each.replace(/銀行?$/, '')]).map(each => BANKS.get(each)).find(Boolean) ?? [own];
}
/** 一張卡是哪一家的：看發卡行。什麼都沒說、或已經刪掉的，看卡名寫的是清單上的哪一家。 @param {string} issuer @param {string} name */
const cardBanks = (issuer, name) => { const banks = banksOf(issuer); return banks.length ? banks : banksSaid(tidy(name), WORDS).bank ?? []; };
/** 發卡行看得出是哪一家：清單上的，或寫明是另一家機構（美國運通、京城銀行）。寫店名、英文（好市多、HSBC銀行）的，清單上的名字又多了別的字（國泰世華 CUBE、匯豐銀行 HK）的，看不出來。 @param {string[]} banks */
const clear = (banks) => banks.some(bank => LISTED.includes(bank) || (/\p{Script=Han}{2}銀行|運通|合作社/u.test(bank) && !banksSaid(bank, WORDS).all.length));

/**
 * 銀行扣的每一筆台幣卡費（沒有分類的支出，字不一定寫著卡費），找不找得到那一期的刷卡明細。認得出是哪張卡、那一期也匯過，或金額對得上，就算找得到。標了外幣的不看：數字一樣，不是同一筆錢。
 * 沒寫是哪一家的，當作銀行自己的卡；寫了跨行、他行的，和分不出是哪一家的，只比金額。連是哪家銀行的帳都不知道（手動記的），有一張卡匯過那一期就不追。
 * 寫明哪一家的，別家的卡金額剛好一樣也不是它的；看不出是哪一家的卡、字裡也寫到的別家，照樣比金額。
 * 認得出是哪張卡、偏偏缺那一期的，記在那張卡的 lost（從沒匯過帳單的卡不在 cards 裡，不會有）。
 * @param {Db} db @param {Card[]} cards @param {string} now 這個月
 */
function cardPayments(db, cards, now) {
  const words = new Map(WORDS);   // 加上自己打的發卡行，要整串一樣才算。金融卡的也加；會員卡填的是店名：台新好市多聯名卡費，不是寫了兩家
  for (const bank of (db.cards || []).filter(c => c?.type !== 'membership').flatMap(c => banksOf(issuerOf(c)))) if (bank.length > 1) words.set(bank, [bank]);
  const held = [...cards.map(card => card.banks), ...creditCards(db).map(c => cardBanks(issuerOf(c), textOf(c.name)))];   // 沒匯過帳單的也算
  /** 這幾家是哪幾張卡。只寫富邦、兩家富邦的卡都有的，分不出來＝空的。 @param {string[]} banks */
  const cardsOf = (banks) => {
    const theirs = (/** @type {string[]} */ one) => one.some(bank => banks.includes(bank));
    return banks.some(bank => held.filter(theirs).every(one => one.includes(bank))) ? cards.filter(card => theirs(card.banks)) : [];
  };
  /** @type {Paid[]} */
  const paid = [];
  for (const t of db.transactions || []) {
    if (isCardTx(t) || isOneOff(t) || t.type !== 'expense' || !isRealDate(t.date) || t.date.slice(0, 7) > now || !isTwdConsumption(t) || !(Number(t.amount) > 0) || filed(t.category)) continue;
    const raw = bankRawText(t), fields = (raw.ok ? [raw.summary, raw.note] : [t.summary, t.remark, t.note]).map(textOf);
    if (isDebit(t) || DEBIT_CARD_SUMMARIES.includes(raw.summary)) continue;   // 刷金融卡的也沒有分類，但不是繳卡費
    const line = fields.map(tidy).join('\n'), { bank, all } = banksSaid(line, words), away = /跨行|跨轉|(?<!其)他行/.test(line);
    const named = bank || raw.ok ? cardsOf(away ? [] : bank ?? banksOf(raw.bank)) : null;
    const able = bank ? cards.filter(card => !card.sure || card.banks.some(one => all.includes(one))) : cards;
    // 日期早的先找；同一天的，寫了是哪一家的先。後面那幾格只是讓結果不看匯入的先後
    const turn = [t.date, named?.length ? 0 : 1, t.amount, raw.bank, line].join('|');
    paid.push({ turn, date: t.date, month: t.date.slice(0, 7), amount: Number(t.amount), named, able, bills: [], found: false });
  }
  paid.sort((a, b) => Number(a.turn > b.turn) - Number(a.turn < b.turn));
  // 付的是這天以前最近結帳的那一期；結帳當天，那一期的帳單還沒印出來
  const closed = (/** @type {Card} */ card, /** @type {string} */ date) => shift(date.slice(0, 7), card.day && dayIn(date.slice(0, 7), card.day) >= date ? -1 : 0);
  const billsOf = (/** @type {Card} */ card, /** @type {string} */ period) => [...(card.periods.get(period)?.values() ?? [])];
  // 也可能晚一個月才繳，所以再往前看一期；沒登記結帳日的卡，兩期都可能是那一期
  const both = (/** @type {Card} */ card, /** @type {string} */ date) => [0, -1].flatMap(n => billsOf(card, shift(closed(card, date), n)));
  /** 哪一份帳單抵給了哪一筆。 @type {Map<Bill, Paid>} */
  const taken = new Map();
  /**
   * 一份帳單印的金額只抵一筆：每期都繳一樣的錢，漏匯的那一期才看得出來。
   * 已經抵給別筆的，那一筆換得到另一份就讓它換；不然兩張卡剛好同額，先匯哪一份會決定誰找不到。
   * @param {Paid} one @param {Bill[]} bills @param {Set<Bill>} [seen] @returns {boolean}
   */
  const settle = (one, bills, seen = new Set()) => {
    for (const bill of bills) {
      if (seen.has(bill) || !bill.dues.has(one.amount)) continue;
      seen.add(bill);
      const other = taken.get(bill);
      if (other && !settle(other, other.bills, seen)) continue;
      taken.set(bill, one);
      one.bills = bills;
      return true;
    }
    return false;
  };
  // 結帳前就先繳清：下一期帳單裡，到那天為止刷的加起來剛好這麼多。前三期都有、偏偏這一期沒有的不看，照樣當漏匯
  const early = (/** @type {Card} */ card, /** @type {string} */ date, /** @type {number} */ amount) => {
    const period = closed(card, date), swiped = billsOf(card, shift(period, 1)).flatMap(bill => bill.swiped).filter(each => each.date <= date);
    const gap = !card.periods.has(period) && [1, 2, 3].every(n => card.periods.has(shift(period, -n)));
    return !gap && Math.abs(swiped.reduce((n, each) => n + each.amount, 0) - amount) < .005;
  };
  const dueThen = (/** @type {Card[]} */ those, /** @type {string} */ date) => those.flatMap(card => card.day ? billsOf(card, closed(card, date)) : both(card, date));
  for (const each of paid) {
    const bills = dueThen(each.named ?? cards, each.date);
    each.found = settle(each, bills) || bills.length > 0;
  }
  // 先都比那一期的，再比前一期的：不然每期都繳一樣的錢時，會一筆推一筆，全推成晚一個月才繳
  for (const each of paid) if (!each.found) each.found = settle(each, dueThen(each.able, each.date));
  for (const each of paid.filter(one => !one.found)) {
    each.found = settle(each, each.able.flatMap(card => both(card, each.date))) || each.able.some(card => early(card, each.date, each.amount));
    if (each.found) continue;
    // 新卡的第一期以前，繳的可能是刪掉的舊卡，不說新卡缺
    const before = (/** @type {Card} */ card) => { const period = closed(card, each.date); return period < card.first && cards.some(one => !one.sure && one.periods.has(period)); };
    // 同一家有好幾張的，算最近還在匯的那張，不然早就不用的舊卡會像還在用
    const card = each.named?.filter(one => one.day && !before(one)).sort((a, b) => Number(a.last < b.last) - Number(a.last > b.last))[0];
    card?.lost.add(closed(card, each.date));
  }
  return paid;
}

/**
 * 這幾個月裡，平常都有匯銀行對帳單、卻還沒匯的是哪幾個月；記帳開始前的月份不算。本來就不匯銀行的人，不會每個月都被說沒到齊。
 * @param {Db} db @param {string[]} months 由舊到新
 */
export function bankMissing(db, months) {
  const rows = (db.transactions || []).filter(t => isRealDate(t.date) && ['income', 'expense'].includes(t.type || '')), monthOf = (/** @type {{ date?: string }} */ t) => String(t.date).slice(0, 7);
  const kept = new Set(rows.filter(t => isTwdConsumption(t)).map(monthOf)), banked = new Set(rows.filter(t => t.source === 'bank' && !isOneOff(t)).map(monthOf));
  const since = months.slice(months.findIndex(month => kept.has(month)));
  return since.filter(month => banked.has(month)).length * 3 >= since.length * 2 ? since.filter(month => !banked.has(month)) : [];
}

/**
 * 這幾個月各還缺哪些帳單；不缺的不列。months 是圖上看得到的月份，由舊到新。
 * cards：until＝這張卡的刷卡明細只算到哪一天；lost＝缺哪一期（銀行扣過那一期的錢）。bank＝平常都有匯的銀行對帳單，這個月沒有。
 * @param {Db} db @param {string[]} months @param {string} now 這個月
 * @returns {Map<string, { cards: { name: string, until?: string, lost?: string }[], bank: boolean }>}
 */
export function missingBills(db, months, now) {
  const cards = cardBills(db, now), out = new Map();
  cardPayments(db, cards, now);   // 填好每張卡的 lost
  // 每期都在刷：從最近匯的那一期、或之後銀行扣過錢的一期往回數，連著四期都有明細或扣過錢；還沒有四期的，從第一期算起
  const steady = (/** @type {Card} */ c) => [c.last, ...c.lost].some(end => end >= c.last && [1, 2, 3].map(n => shift(end, -n)).every(month => c.periods.has(month) || c.lost.has(month) || month < c.first));
  // 沒在用了：別張卡的明細，已經過了它最近一期以後的第二個結帳日
  const idle = (/** @type {Card} */ c) => { const second = dayIn(shift([c.last, ...c.lost].sort().slice(-1)[0], 2), c.day || 31); return cards.some(other => other.reach >= second); };
  const kept = cards.filter(c => c.registered && steady(c) && !idle(c));
  const unbanked = bankMissing(db, months);
  for (const month of months) {
    const told = new Set(kept.filter(c => c.reach < endOf(month)));
    /** @type {{ name: string, until?: string, lost?: string }[]} */
    const late = [...told].map(({ name, reach }) => ({ name, until: reach }));
    // 一期跨兩個月：結帳那個月的前半，和前一個月的後半。同一張卡只講一次；認的是卡，兩張可以同名
    for (const card of cards) for (const period of card.lost) {
      if (told.has(card) || !(month === period || (month === shift(period, -1) && dayIn(month, card.day) < endOf(month)))) continue;
      told.add(card);
      late.push({ name: card.name, lost: period });
    }
    const bank = unbanked.includes(month);
    if (late.length || bank) out.set(month, { cards: late, bank });
  }
  return out;
}

/** 那個月銀行扣了卡費，卻找不到那一期的刷卡明細：那張卡的帳單可能還沒匯，總消費會少算。 @param {Db} db @param {string} month @param {string} now 這個月 */
export function strayCardPayments(db, month, now) {
  const stray = cardPayments(db, cardBills(db, now), now).filter(each => each.month === month && !each.found);
  return { count: stray.length, total: stray.reduce((n, each) => n + each.amount, 0) };
}
