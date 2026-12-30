// @ts-check
// 跟他登記的另一個帳戶之間轉的錢，匯入時認不出來的那幾筆：找出來問他，也記住他的回答。零 IO，只看、只改交進來的那一份 db。
//
// 匯入時拿對方帳號的最後幾碼，跟那時候登記的帳戶比；帳戶晚一點才登記、帳號沒填、最後幾碼印得比較多或比較少，都認不出來，先算成支出或收入。
// 這裡回頭再比一次。只比得到最後幾碼，有可能剛好跟別人的帳號一樣，所以找到了只列出來，是不是同一個帳戶由他選。
import { isDeepStrictEqual } from 'node:util';
import { bankDirFromRef, bankKeyOf, bankRawText, sameBank } from './bank-alias.js';
import { cleanAcct } from './bank-statement.js';
import { getOwn, setOwn } from './safe-map.js';
import { idOf, knownByName, rowsByName } from './services/account-questions.js';
import { cashflowDescriptionLines } from '../public/modules/cashflow-model.js';
import { nameText } from '../public/modules/html-escape.js';

/** @typedef {{ id:string|number, date:string, summary:string, account:string, out:boolean, amount:number, moved:boolean, kind:string }} OwnRow account＝這一筆記在哪個帳戶；out＝錢出去；moved＝算成內轉；kind＝算成哪一類，還沒分類的是空的 */
/** @typedef {{ acct:string, names:string[], rows:OwnRow[], kept:number, check:number, was?:boolean }} OwnQuestion acct＝帳單印的對方帳號；names＝最後幾碼跟它一樣的，是他的哪幾個帳戶；kept＝同一個帳號、他自己分過類別的有幾筆，答什麼都不動；check＝檢查碼（checkOf）；was＝他之前的回答，再問一次的時候才有 */
/** @typedef {{ id:string, name:string, no:string, end?:boolean, bank:string, deposit:boolean }} OwnNumber end＝no 只是最後幾碼；bank＝哪一家的：對帳單新建的、匯入時他選過是哪一個的才有；deposit＝記成對帳單上某一張定存的 */
/** @typedef {{ acct:string, list:any[], his:any[] }} Group 跟同一個對方帳號往來的；his＝他自己分過類別的，答什麼都不動；list＝其他的 */

/** 匯入時歸不出類別的：支出「其他・未分類」、收入「其他・其他收入」。 @param {any} t */
export const unsorted = (t) => t.category === '其他' && ((t.type === 'expense' && t.subcategory === '未分類') || (t.type === 'income' && t.subcategory === '其他收入'));

const isMoved = (/** @type {any} */ t) => t.type === 'transfer';   // 交易：算成內轉；他的回答：是

/** 帳本裡的一格寫成文字。編號、名稱、帳號、分類沒有規定要存成什麼，改過的備份可能放了轉不成文字的東西（一轉就拋錯）：總覽算每一筆都經過這裡，一格壞掉，整頁就讀不到。
 * @param {unknown} v @returns {string} */
const text = (v) => { try { return String(v ?? ''); } catch { return ''; } };

/** 刷卡買東西和退貨，銀行在摘要印的字。整格一模一樣才算：只看有沒有「消費」兩個字，轉到「消費帳戶」的錢也會被當成買東西。 */
const CARD = ['刷卡消費', '刷卡退貨', '金融卡消費', '簽帳卡扣款', '行動支付消費'];

/** 錢是付給銀行、商店的，或是他們退回來的：不是在帳戶之間轉。手續費那一列印著對方帳號；刷卡印的是店名，後面可能帶著星號和幾個數字，剛好跟他的最後幾碼一樣。
 * 「含手續費」「免手續費」說的是轉帳的那一筆。繳卡費的不在這裡：號碼一樣的，也可能是他自己轉到那個帳戶去繳的。 @param {string} summary 帳單上印的 */
export const paidAway = (summary) => /(?<![含免])手續費/.test(summary) || CARD.includes(summary);

/** 印的是誰的帳號都一樣，不在這一題裡，匯入時也不看他說過的：上面那幾種，和買賣證券的劃撥。 @param {string} summary @param {string} note */
export const aside = (summary, note) => paidAway(summary) || /劃撥/.test(`${summary} ${note}`);

/** 一串遮起來的號碼：前面看得到的、星號、後面看得到的。後面那幾碼又接著星號的不算，那是下一串的前面（王** 9002000***702）。從第一顆星號找起，不然星號很多的，每一顆都重找一次。 */
const MASKED = /(\d[\d-]*)?(?<!\*)(\*+)\s*\d{3,}(?![\d-]*\*)/g;

/** 帳單印的對方帳號。前面的數字沒印的（****7702）、只有一顆星號的、星號後面空一格的也算：那個帳戶先登記好的話，匯入時就是這樣認的（bank-import.js 的 noteAccountSuffixes）。只印後三碼的（合庫），前面要看得到四碼：少了就配不到任何帳戶（alike）。
 * 備註裡可能另有遮起來的編號、電話、卡號，或「2*100」這種算式，所以每一串都看，拿最像帳號的：先比有沒有銀行代碼，再比星號有沒有兩顆、後面有沒有印到四碼、前面看不看得到四碼；一樣像的，拿前面那一串。
 * 超過一千個字的不找：帳單的一列不會印這麼長。改過的備份放得進來，而找一次的時間是字數的平方，總覽又每一筆都找，一筆就能讓整頁等很久。 @param {string} note */
export function theirAcct(note) {
  const printed = String(note || '');
  let best = '', most = '';
  if (printed.length <= 1000) for (const [found, head = '', stars] of printed.matchAll(MASKED)) {
    const coded = /^\d{3}-/.test(head), seen = ends(coded ? found.slice(4) : found), front = four(seen.head).length > 3, back = seen.tail.length > 3;
    const looks = [coded, stars.length > 1, back, front].map(Number).join('');
    if ((back || front) && looks > most) { best = found; most = looks; }
  }
  return best.replace(/\s/g, '');
}

/** 同一個帳號每次印的可能不一樣：星號幾顆（AI 抄的也是）、有沒有銀行代碼。前面只看得到三碼以下的，代碼留著：少了它就分不出是哪一家的。 @param {string} acct */
const keyOf = (acct) => acct.replace(/^\d{3}-(?=\d{4})/, '').replace(/\*+/g, '****');

// ---------- 他的回答 ----------
// 放在「銀行收支學習」那張表（learnedBank）：設定頁看得到、刪得掉，備份也帶著；刪掉那一批交易，回答還在。
// 最前面空一格，才不會跟他教過的類別撞在同一格：那邊的鑰匙是帳單上的摘要開頭，前後的空格都去掉了（bankKeyOf）。
const SAME = ' 登記的帳戶|#', OTHER = ' 不是登記的帳戶|#';

/** 從帳單上的字算這一筆是「哪一種」：摘要加對方帳號，他教過的類別記在這把鑰匙底下。 @param {any} t */
const kindNow = (t) => { const { summary, note } = bankRawText(t); return bankKeyOf(summary, note); };

/** 這一筆是「哪一種」：匯入時記下來的；很早匯入的沒有記，從帳單上的字算。 @param {any} t */
export const kindOf = (t) => text(t.bankKey) || kindNow(t);

/** 他說過的、還算數的那一個。改過的備份兩種都有的，設定頁列的就是它。 @param {any} db @param {string} key */
const inForce = (db, key) => [SAME, OTHER].map(each => getOwn(db.learnedBank, each + key)).find(each => each && !each.past);

/** 他說過這個對方帳號是不是他登記的帳戶；沒說過、不算數了（retire）＝null。 @param {any} db @param {string} acct @returns {boolean|null} */
export function ownAnswer(db, acct) {
  const said = inForce(db, keyOf(acct));
  return said ? isMoved(said) : null;
}

/** 這個回答不算數了：以後匯入的不照它，也當作沒問過。留著不刪，因為以前那幾筆還是照它算的：他改其中一筆，才知道其餘的要再問（again）。 @param {any} said */
const retire = (said) => { said.past = true; };

/** 記住他的回答。匯入時先看教過的類別、再看這裡，所以他看過的那幾種要是教過相反的，那條規則拿掉：不拿掉，以後匯入的就不照他這次選的。
 * 視窗說「不動」的那幾筆記在那一筆上（chosen）：看得出是他分的，可能就靠這裡拿掉的那條規則。
 * @param {any} db @param {string} acct @param {boolean} own @param {any[]} [seen] 列出來給他看的那幾筆 */
export function setOwnAnswer(db, acct, own, seen = []) {
  const map = (db.learnedBank ||= {}), key = keyOf(acct);
  for (const t of groups(db).get(key)?.his ?? []) t.chosen = true;
  // 記下來的那一種跟重新算的可能不一樣（摘要裡有直線、沒有另外存原文的，拆回來會切錯地方），再分一次看的是重新算的
  for (const kind of seen.flatMap(t => [kindOf(t), kindNow(t)])) if (getOwn(map, kind) && isMoved(map[kind]) !== own) delete map[kind];
  for (const said of [SAME, OTHER]) delete map[said + key];
  // 記著問的是哪幾個帳戶。說「不是」的，之後又有一個最後幾碼一樣的，才知道要再問；說「是」的，那個帳戶後來不在了，才知道不算數了
  const asked = lookalikes(acct, ownNumbers(db), own).map(each => each.id).join('|');
  if (own) setOwn(map, SAME + key, { type: 'transfer', category: '內轉', subcategory: '', asked });
  else setOwn(map, OTHER + key, { type: 'expense', category: '其他', subcategory: '未分類', asked });
}

/** 帳戶的帳號換過了、換了種類（拿來比的只有現金帳戶），或是不在了（item 是空的）；他自己改、自己刪的，和匯入時換掉的都是：他答的時候，說的是原來的那一個。說「不是」的，換了帳號要再問；說「是」的，要是再也沒有一個帳戶像它，
 * 就不算數了：以後轉過去的錢，不是在他登記的帳戶之間轉。別的都沒換就不用看：沒有記下帳號的帳戶，刪掉一批交易會暫時看不出它是哪一個。
 * 說「不是」的，同一個帳號還有別的帳戶（到期的那一張定存刪掉了，續存的還在），改成記那一個。
 * @param {any} db 已經改好、拿掉了的 @param {any} item @param {any} prev */
export function forgetAsked(db, item, prev) {
  const renumbered = !item || text(item.accountNo) !== text(prev.accountNo);
  if (!renumbered && isCash(item) === isCash(prev) && knownByName(item) === knownByName(prev)) return;
  const was = numberOf(prev), mine = ownNumbers(db);
  for (const [key, said] of Object.entries(db.learnedBank || {})) {
    const ids = text(said?.asked).split('|'), same = key.startsWith(SAME);
    if (!ids.includes(was.id) || !(same || renumbered)) continue;
    const left = same ? lookalikes(key.slice(SAME.length), mine, true).map(each => each.id) : [...new Set([...ids, ...mine.filter(each => sameNo(each, was)).map(each => each.id)])].filter(id => id !== was.id);
    if (same && !left.length) retire(said);
    else said.asked = left.join('|');
  }
}

/** 這一條是他的回答，不是他教過的類別。 @param {string} key */
const isSaid = (key) => [SAME, OTHER].some(each => key.startsWith(each));

/** 設定頁列的規則。不算數了的回答不列：匯入不看它。教過的類別都列，改過的備份在上面寫了 past 也一樣：匯入還是照它分。 @param {any} db @returns {[string, any][]} */
export const rulesInUse = (db) => Object.entries(db.learnedBank || {}).filter(([key, rule]) => !(rule.past && isSaid(key)));

/** 設定頁刪掉一條規則。刪的是他的回答，就是那個回答不算數了：以前那幾筆還是照它算的。 @param {any} db @param {string} key 表裡有的 */
export function forgetRule(db, key) {
  if (isSaid(key)) retire(db.learnedBank[key]);
  else delete db.learnedBank[key];
}

// ---------- 找出來 ----------

/** 帳號看得到的前後兩段（沒有星號的，整串都看得到；不到十碼的，是只填了最後幾碼，前面看不到）。填的那一格前後可能寫了字，取最長的那一段號碼。 @param {unknown} acct */
function ends(acct) {
  const run = (cleanAcct(text(acct)).match(/[\d*]+/g) || ['']).reduce((a, b) => b.length > a.length ? b : a).split('*');
  return { head: run.length > 1 || run[0].length > 9 ? run[0] : '', tail: run[run.length - 1] };
}

const bare = (/** @type {string} */ head) => head.replace(/^0+/, '');   // 前面補的零不算
/** 最前面四碼。 @param {string} head */
const four = (head) => bare(head).slice(0, 4);

/** 有沒有可能是同一個帳號：兩邊都看得到的最後幾碼要一樣，而且至少四碼。只看得到三碼的（合庫這樣印），一千個帳號就有一個一樣，前面也要有四碼一樣才算。
 * 前面對不起來的照樣算：可能多了銀行代碼、補了零、打錯一碼。多問一次，他自己會說不是；沒問到，那幾筆就一直算成支出。
 * 他說過「是」的（said），只有三碼一樣、前面又比不出來的也算：匯入時選「是同一個」，帳號會換成對帳單印的，合庫只印後三碼。不算的話，他沒有改口，回答卻不見了。
 * @param {string} theirs 帳單印的對方帳號（前面可能有三碼銀行代碼） @param {unknown} mine @param {boolean} [said] */
function alike(theirs, mine, said = false) {
  const a = ends(theirs.replace(/^\d{3}-/, '')), b = ends(mine);
  const [short, long] = a.tail.length < b.tail.length ? [a.tail, b.tail] : [b.tail, a.tail];
  if (short.length < 3 || !long.endsWith(short)) return false;
  const x = four(a.head), y = four(b.head), same = [[x, y], [four(a.head.slice(3)), y], [x, four(b.head.slice(3))]].some(([p, q]) => p.length === 4 && p === q);   // 有一邊可能連著三碼銀行代碼
  return short.length > 3 || same || (said && (x.startsWith(y) || y.startsWith(x)));
}

const isCash = (/** @type {any} */ a) => (a.type || 'cash') === 'cash';

/** 編號記在回答裡，用直線隔開（asked）：編號本身有直線的，換成空格。編號和名稱都沒有的，寫成問號：空的跟「還沒問過」分不開。 @param {any} a @param {unknown} [no] @returns {OwnNumber} */
const numberOf = (a, no = a.accountNo) => ({ id: (idOf(a) || text(a.name) || '?').replaceAll('|', ' '), name: text(a.name), no: text(no), bank: text(a.bank || a.askBank), deposit: Boolean(a.cdKey) });

/** 他的現金帳戶各自的帳號。帳戶上沒有記下帳號、只能靠名字認的（knownByName），從它的銀行交易看是哪一個。 @param {any} db @returns {OwnNumber[]} */
function ownNumbers(db) {
  const seen = new Map();
  for (const { a, t } of rowsByName(db)) {
    const [kind, first, second] = text(t.bankRef).split('|'), no = kind === 'bank2' ? second : first;
    const end = kind !== 'bank2' && /^\d+$/.test(first);   // 舊的寫法只有數字：那是最後幾碼，不是整串（bank-import.js 的 refParts）
    if (no) seen.set(`${nameText(a.name)}|${end}|${no}`, { ...numberOf(a, no), end });   // 數字一樣、一筆記的是整串一筆記的是最後幾碼：兩個都留著比
  }
  return [...(db.accounts || []).filter((/** @type {any} */ a) => isCash(a) && a.accountNo).map((/** @type {any} */ a) => numberOf(a)), ...seen.values()];
}

/** 只是最後幾碼的，補一顆星號：前面看不到。不補進 no：那一格要跟對帳單印的一字不差才算同一個帳號。 @param {OwnNumber} each */
const shownNo = (each) => (each.end ? `*${each.no}` : each.no);

/** 他的兩個帳戶是不是同一個帳號：同一家銀行、對帳單印的一字不差。定存每續存一次，匯入就建一個新的帳戶，帳號還是那一個。 @param {OwnNumber} a @param {OwnNumber} b */
const sameNo = (a, b) => a.no === b.no && sameBank(a.bank, b.bank);

/** 這張定存看不看得出就在這個活存的帳號底下：同一家銀行、印得一字不差；或是兩邊前面都看得到四碼以上，前後都沒有對不起來的（有一邊可能連著三碼銀行代碼）。兩邊記著的銀行不一樣的不算。 @param {OwnNumber} one @param {OwnNumber} each */
function under(one, each) {
  if (sameNo(one, each)) return true;
  if (one.bank && each.bank && !sameBank(one.bank, each.bank)) return false;
  const x = ends(shownNo(one)), y = ends(shownNo(each));
  const fits = (/** @type {string} */ p, /** @type {string} */ q) => four(p).length > 3 && four(q).length > 3 && (bare(p).startsWith(bare(q)) || bare(q).startsWith(bare(p)));
  return (x.tail.endsWith(y.tail) || y.tail.endsWith(x.tail)) && (fits(x.head, y.head) || fits(x.head.slice(3), y.head) || fits(x.head, y.head.slice(3)));
}

/** 最後幾碼跟這個對方帳號一樣的帳戶。同一個帳號底下可能有活存和好幾張定存，錢是轉到活存那一個，定存不列。看不出是同一個帳號的定存照樣列：只說活存的話，他答了「不是」，就再也不會問到那一張。 @param {string} acct @param {OwnNumber[]} mine @param {boolean} [said] 他說過「是」（alike） */
function lookalikes(acct, mine, said) {
  const hits = mine.filter(each => alike(acct, each.no, said) || alike(acct, shownNo(each), said)), main = hits.filter(each => !each.deposit);
  return hits.filter(each => !each.deposit || !main.some(one => under(one, each)));
}

/** 跟每個對方帳號往來的那幾筆。他自己分過類別的分開放，看記在那一筆上的（chosen）；沒有記的（那一格出現之前的、照他教的匯進來的），看教他這一種的規則還在、
 * 這一筆也算在那一邊。程式照帳單上的字分好的（房貸、利息…）不算他分的：那也可能是轉到自己帳戶的。 @param {any} db @returns {Map<string, Group>} */
function groups(db) {
  const found = new Map();
  for (const t of db.transactions || []) {
    if (t?.source !== 'bank') continue;
    const { summary, note } = bankRawText(t), acct = theirAcct(note), key = keyOf(acct);
    if (!acct || !wayOf(t) || aside(summary, note)) continue;
    if (!found.has(key)) found.set(key, { acct, list: [], his: [] });
    const group = found.get(key), taught = getOwn(db.learnedBank, kindOf(t)), his = t.chosen ?? (taught?.type === t.type && !unsorted(taught));
    (his && !unsorted(t) ? group.his : group.list).push(t);   // 他改回「未分類」的還是要問
  }
  return found;
}

/** 錢出去還是進來：匯入時記的。沒有的（改過的備份）不列：他答「不是」的時候，分不出該改成支出還是收入。 @param {any} t @returns {'in'|'out'|null} */
const wayOf = (t) => t.dir || bankDirFromRef(t.bankRef);

/** 視窗上看不到、答了卻會用到或改到的：那幾個帳戶登記的帳號（記成問過的就是它們），和哪幾筆標成一次性（改成內轉就拿掉）。合成一個數跟著題目送出去、送回來：視窗開著的時候，別的分頁改過，就對不上。
 * 帳號不送到畫面上，所以只留除以 97 的餘數，猜不出是幾號。那幾個帳號前後只換掉一碼的，餘數不會一樣；多一碼、少一碼、換掉好幾碼的，大約一百次有一次剛好一樣，那一次就看不出來。 @param {OwnNumber[]} like @param {any[]} list */
const checkOf = (like, list) => [...`${like.map(each => each.no)}|${list.map(t => t.oneOff ? 1 : 0)}`].reduce((sum, char) => (sum * 10 + char.charCodeAt(0)) % 97, 0);

/** 一題，和它說的那幾筆交易。還沒算成內轉的在前面，各自新的在前。
 * @param {Group} group @param {OwnNumber[]} like @param {boolean} [was] @returns {{ ask:OwnQuestion, list:any[] }} */
function question({ acct, list, his }, like, was) {
  const inOrder = [...list].sort((a, b) => Number(isMoved(a)) - Number(isMoved(b)) || text(b.date).localeCompare(text(a.date)));
  const rows = inOrder.map(t => ({ id: typeof t.id === 'number' ? t.id : text(t.id), date: text(t.date), summary: cashflowDescriptionLines(t).summary, account: text(t.account), out: wayOf(t) === 'out',
    amount: Number(t.amount) || 0, moved: isMoved(t), kind: isMoved(t) ? '內轉' : unsorted(t) ? '' : [t.category, t.subcategory].map(text).filter(Boolean).join('・') }));
  return { list: inOrder, ask: { acct, names: [...new Set(like.map(each => each.name))].filter(Boolean), rows, kept: his.length, check: checkOf(like, inOrder), ...(was === undefined ? {} : { was }) } };
}

/** 要主動問的：最後幾碼跟他的帳戶一樣、那個帳號還沒問過，而且有沒認出來的。程式自己算成內轉的放在同一題，他說不是就要改回來。錢多的在前面。 @param {any} db */
function questions(db) {
  const all = groups(db), mine = all.size ? ownNumbers(db) : [];
  const open = (/** @type {{ ask:OwnQuestion }} */ { ask }) => ask.rows.reduce((sum, row) => sum + (row.moved ? 0 : row.amount), 0);
  return [...all].flatMap(([key, group]) => {
    const said = inForce(db, key);
    if (group.list.every(isMoved) || (said && isMoved(said))) return [];
    const asked = text(said?.asked).split('|'), known = mine.filter(each => asked.includes(each.id));   // 說過「不是」的，那幾個、跟它們同一個帳號的，都不用再問
    const like = lookalikes(group.acct, mine).filter(each => !known.some(one => one.id === each.id || sameNo(one, each)));
    return like.length ? [question(group, like)] : [];
  }).sort((a, b) => open(b) - open(a));
}

/** @param {any} db @returns {OwnQuestion[]} */
export const ownTransfers = (db) => questions(db).map(({ ask }) => ask);

/** 他答過 was 的，除了他自己選過的，都再問一次；那個回答不算數了也問，連不算數以後才匯進來的一起：他再說一次，那幾筆也要照他說的。
 * 沒有一筆還算在他回答的那一邊，就不用問。那個帳戶可能刪掉了，沒有名字可以寫也照問。 @param {any} db @param {string} acct @param {boolean} was 他說過是不是他登記的帳戶 */
function again(db, acct, was) {
  const key = keyOf(acct), group = getOwn(db.learnedBank, (was ? SAME : OTHER) + key) && groups(db).get(key);
  if (!group) return null;
  const list = group.list.filter((/** @type {any} */ t) => !t.chosen);   // 剛改成「未分類」的那一筆，也是他選的
  return list.some((/** @type {any} */ t) => isMoved(t) === was) ? question({ ...group, list }, lookalikes(group.acct, ownNumbers(db), was), was) : null;
}

/** 他答過的，這次卻把一筆改成相反的：其餘的再問一次。回答先留著，等他選了才換：可能只是要改這一筆。
 * 沒有其餘的可以問，那個回答就不算數了：不然以後匯入的還照他剛推翻的那一個算，也不會再問。
 * 看的是跟這一筆相反的那一種，不是還算數的那一個：改過的備份兩種都有的，他先在設定頁刪掉「是」，其餘的還是照「是」算的。
 * @param {any} db @param {any} t 改過之後的那一筆 @param {any} prev 改之前的 @param {number} [others] 同類一起改的，連帶有幾筆從收支變成內轉、或反過來：這一筆可能上次就改過了。只換了類別的不算，沒有跟他的回答相反 @returns {OwnQuestion|null} */
export function ownAgain(db, t, prev, others = 0) {
  const { summary, note } = bankRawText(t), acct = theirAcct(note), was = !isMoved(t), said = getOwn(db.learnedBank, (was ? SAME : OTHER) + keyOf(acct));
  if (t.source !== 'bank' || (isMoved(t) === isMoved(prev) && !others) || aside(summary, note) || !said) return null;
  const rest = again(db, acct, was);
  if (!rest) retire(said);
  return rest?.ask ?? null;
}

/** 他看到的那一題（原樣送回來的），說的是哪幾筆交易；跟現在找出來的差一個字，就一筆都不給。 @param {any} db @param {any} seen @returns {any[]} */
export function ownRows(db, seen) {
  if (typeof seen.acct !== 'string') return [];
  const now = 'was' in seen ? again(db, seen.acct, seen.was) : questions(db).find(({ ask }) => ask.acct === seen.acct);
  return now && isDeepStrictEqual(seen, now.ask) ? now.list : [];
}
