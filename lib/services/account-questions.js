// @ts-check
// 匯入銀行對帳單時，先問「這是不是你已經登記過的帳戶」。
//
// 為什麼要問人：對帳單和他自己登記的帳戶之間，一開始能證明是同一個的只有帳號；登記時沒填帳號，程式就沒有證據。猜錯的兩邊都是錢：
// 不同的當成同一個，那個帳戶原本的餘額會被蓋掉；同一個當成不同的，同一筆錢算兩次。所以這裡只挑「可能是」的，是不是由使用者選。
//
// 預覽與套用走同一支 `accountQuestions`：套用時拿當下的帳本重問一次，答案對不上就停下來、一個字都不寫（預覽開著的時候，
// 帳戶可能已經在別的分頁改過、補了帳號或刪掉）。答完之後每一列會怎樣，在 public/modules/bank-account-plan.js。
import { sameBank } from '../bank-alias.js';
import { isRealDate } from '../schema.js';
import { acctPatternsIntersect, cleanAcct } from '../bank-statement.js';
import { asText, nameText } from '../../public/modules/html-escape.js';
import { isCardTx } from '../../public/modules/categories.js';
import { accountPlan } from '../../public/modules/bank-account-plan.js';

/** @typedef {{ at:number, pa:any, time:boolean, hit:any, doubt:any[], fresh:boolean, name:string }} Row 對帳單的一列；at＝它在 parsed.accounts 的位置，time＝它是一筆定存，hit＝認出來的帳戶，doubt＝帳號對得上、卻證明不了是不是它的帳戶，fresh＝認不出來、要問或新建，name＝照對帳單取的名字 */
/** @typedef {{ id:string, name:string, given?:string, unnamed?:boolean, balance:number, keep:boolean, matched:number|null }} Choice given＝它沒有名稱、或備份壞掉讀不出來：選了它，這一列的交易掛這個名字；unnamed＝這一列要「算在裡面」得先取名（見 accountPlan）；keep＝登記的數字比對帳單新（或同一天），選了它餘額也不動；matched＝對帳單的活存那一列已經靠帳號認出它，那一列的餘額（沒有認出來＝null） */
/** @typedef {{ at:number[], label:string, suffix:string, period:string, currency:string, time:boolean, total:number, choices:Choice[], apart:{count:number, total:number}|null }} Question period＝定存的起迄日，活存是空的；apart＝這一題以外、同幣別、還沒有帳戶的定存（null＝這種對帳單不印定存，有沒有都看不出來） */

/** 分以下的差是浮點誤差，不是錢。 */
const SAME = 0.005;
const currencyOf = (/** @type {any} */ a) => String(a?.currency || 'TWD');
const money = (/** @type {any} */ x) => Number(x?.balance || 0);
/** 帳戶的編號，跟回答對的時候用。改過的備份檔裡，它可能是數字、沒有、或根本不是文字（轉成文字會拋錯，整份對帳單就匯不進去）。 @param {any} a */
export const idOf = (a) => typeof a.id === 'string' || typeof a.id === 'number' ? String(a.id) : '';
/** 銀行交易只能靠帳戶名認的帳戶：選了「已經算在裡面」，帳戶上沒有記下是哪個帳號。銀行匯入的交易只有台幣的。
 * 只認他自己說過的，不拿「沒有記下機構」去猜：自己填好完整帳號的也沒有。猜錯了，以前刪掉的同名帳戶留下的交易會被當成它的。 @param {any} a */
export const knownByName = (a) => Boolean(a?.askBank) && (a.type || 'cash') === 'cash' && currencyOf(a) === 'TWD';
/** 真的從對帳單匯進來的銀行交易。信用卡費的不算；手動記的也不算，帶著銀行編號（改過的備份檔才會有）也一樣，那幾碼證明不了是誰的帳號。 @param {any} t */
export const fromBank = (t) => t?.source === 'bank' && Boolean(t.bankRef) && !isCardTx(t);
/** 名稱找帳戶。存成數字、清單的，變成字再比。沒有名稱、讀不出來、存成物件的不收：交易那一邊也讀不出來，不代表記的就是它；當成同一個，付給別人的錢會變成轉給自己。
 * 空白的照樣收：匯入時寫到交易上的就是空白。 @param {any[]} accounts @returns {Map<string|undefined, any>} */
export const byName = (accounts) => {
  const found = new Map(accounts.map(a => [nameText(a.name), a]));
  found.delete(undefined);
  return found;
};
/** 靠名字認的帳戶（knownByName）名下的銀行交易。要拿交易上印的帳號證明「這是他的」，都從這裡拿：自己去比名字，容易忘了先看它是不是從對帳單匯進來的，
 * 手動記的、信用卡費的就會被當成證據，轉給別人的錢變成轉給自己。 @param {any} db @param {any[]} [accounts] 只看這幾個 @returns {{ a:any, t:any }[]} */
export const rowsByName = (db, accounts = db.accounts || []) => {
  const named = byName(accounts.filter(knownByName));
  return named.size ? (db.transactions || []).filter(fromBank).flatMap((/** @type {any} */ t) => named.has(nameText(t.account)) ? [{ a: named.get(nameText(t.account)), t }] : []) : [];
};
/** 定存起迄日的那一頭（YYYY-MM-DD；讀不出來就是空的）。 @param {any} period @param {0|1} n 0＝起、1＝迄 */
export const cdDay = (period, n) => {
  const day = String(period || '').split('~')[n]?.replace(/\//g, '-').trim() || '';
  return isRealDate(day) ? day : '';
};
const apiError = (/** @type {number} */ status, /** @type {string} */ message) => Object.assign(new Error(message), { status });

/** 不再當成原來那一張定存的帳戶，`cdKey` 換成這個字、不是拿掉：帳號那一格多半還是對帳單印的活存帳號，拿掉了，活存那一列就會照著認到它、蓋掉他改記的錢。 */
const CD_LEFT = 'left';
/** 這個帳戶記的是對帳單上的哪一張定存，拆開來。幣別、種類已經改成別的，或配對拿掉了的，都回 null：裝的不是那一張了。 @param {any} a */
export const cdOf = (a) => {
  const [bank, suffix, currency, period, amount] = String(a?.cdKey || '').split('|');
  return period !== undefined && (a.type || 'cash') === 'cash' && currency === currencyOf(a) ? { bank, suffix, period, amount } : null;
};
/** 記過某一張定存、現在裝的不是那一張了：它的帳號證明不了什麼，那個號碼多半是活存的。 @param {any} a */
export const cdLeft = (a) => Boolean(a?.cdKey) && cdOf(a) === null;

const label = (/** @type {any} */ a) => `${asText(a.name)} ${a.class || ''}`;
/** 名稱或類別提到定存（或以前記過某一張定存）：拿來問定存那幾列。「定期定額」是買基金，「定期扣款」是繳費，都不是定存。 @param {any} a */
export const saysTime = (a) => cdLeft(a) || /定存|定期(?!定額|扣款)/.test(label(a));
/** 這幾個字說是定存，而且沒提到 `others` 裡的字。先拿掉定存自己的說法（種類、續存、存單）和寫日期的斜線（「12/7 到期」），剩下的才算別的錢。 @param {string} text @param {RegExp} others */
const only = (text, others) => /定存|定期(儲蓄)?存款/.test(text)
  && !others.test(text.replace(/定存|定期(儲蓄)?存款|[整零]存[整零]付|存本取息|續存|存單|(?<=[\d０-９]\s*)[/／](?=\s*[\d０-９])/g, ''));
/** 只說是定存、沒提到別的錢：不拿來問活存那一列。「台新（活存＋定存）」「台新存款（含定存）」兩邊都要問。
 * 這一把比上面那把嚴：多列一個只是多一個選項，少列一個，同一筆錢就會算兩次。 @param {any} a */
export const onlyTime = (a) => only(label(a), /[活存儲含+＋、&＆/／和及與跟]/);
/** 帳號認出來了，還要不要先問：名稱（或類別）說是定存，沒提到活存、存款、儲蓄。類別寫「儲蓄」的，不會讓名稱那句「台新定存」不算數。
 * 這一把只用來多問一次，所以比 onlyTime 寬：「台新中和定存」「台新定存（含利息）」的「和」「含」不算提到別的錢。 @param {any} a */
export const namedTime = (a) => only(asText(a.name), /[活存儲]/) || (only(String(a.class || ''), /[活存儲]/) && !/活/.test(asText(a.name)));

/** 帳號那一格是自由填的，前後可能寫了字：取最長的那一段號碼，最後看得見的幾碼。 @param {any} typed */
const tail = (typed) => (cleanAcct(typed).match(/[\d*]+/g) || ['']).reduce((a, b) => b.length > a.length ? b : a).split('*').pop() || '';
/** 看得出是哪個帳號的，才拿最後幾碼去比：空的、寫了字的、不到四個字（星號也算）的都回空的。 @param {any} typed */
const lastDigits = (typed) => /^[\d*]{4,}$/.test(cleanAcct(typed)) ? tail(typed) : '';
/** 最後幾碼不一樣，才證明得了是別的帳號；有一邊看不出來就不算。前面的不比：可能多了銀行代碼、補了零、打錯一碼，也可能只填了最後幾碼。
 * 多問一次，他自己會說不是；當成別的，就會多建一個。 @param {string} a @param {string} b */
const differ = (a, b) => !a.endsWith(b) && !b.endsWith(a);
/** 這一串裡，照這種印法對得上的那一段（一顆星至少遮一個字，能多長就多長）；沒有就是空的。照順序找一遍就好，不用正規式：好幾段星號的，正規式會一種一種重試，愈試愈久。
 * @param {string} text @param {string} mask */
const within = (text, mask) => {
  const [head, ...rest] = mask.split('*'), last = rest.pop(), from = text.indexOf(head);
  let at = from + head.length;
  for (const part of rest) { const next = text.indexOf(part, at + 1); if (next < 0) return ''; at = next + part.length; }
  const end = last === undefined ? at : text.lastIndexOf(last);
  return from < 0 || (last !== undefined && end <= at) ? '' : text.slice(from, end + (last || '').length);
};
/** 帳號那一格是自由填的，前後可能寫了字：拆成一段一段。字母留著：`AB****5678` 的 AB 也看得出是哪一個帳號。 @param {string} typed 比對形 @returns {string[]} */
const parts = (typed) => typed.match(/[0-9A-Za-z*]+/g) || [];
/** 選了「是同一個」以後，帳號那一格記哪一個：只補、不減。他打的有完整的就留對得上的那一段（前面連著寫的銀行代碼不要）；打了星號、看得見的不全在對帳單印的那一個裡的也留著（前面連著寫銀行代碼的接不起來，除外：FIN-267），其餘的記對帳單印的。
 * 換成看得見比較少的（例如簽帳金融卡明細只印末四碼），末幾碼一樣的另一個帳戶下次來，就會被當成它。 @param {any} typed @param {any} masked @returns {string} */
export const numberToKeep = (typed, masked) => {
  const printed = cleanAcct(masked), mine = cleanAcct(typed);
  const whole = parts(mine).flatMap(part => part.includes('*') ? [] : [within(part, printed)]).find(Boolean);
  const more = parts(mine).find(part => acctPatternsIntersect(part, printed) && within(printed, part) !== printed);
  return whole || (more === undefined ? masked : more === mine ? String(typed) : more);
};

/**
 * 這份對帳單要新建的帳戶裡，哪幾個可能是使用者自己登記過的。
 * 活存：同幣別、認不出來的都列出來選，只說是定存的、填的是另一列活存帳號的除外。定存：每期都可能有新的一張，全列會每個月問一次不相干的，所以只列金額一樣的、說是定存的、
 * 說過「已經算在裡面」的、填的是定存那幾列的帳號的，以及「手填的數字比對帳單新，又裝得下這幾張、或這幾張那時候已經到期」的（一家銀行登記成一筆時，定存已經算在裡面）。
 * 一張對得上一個、或手填那天以前就到期的，單獨問；剩下的整批問一次。
 * @param {any[]} accounts 匯入前的帳戶 @param {Row[]} rows 對帳單的每一列 @param {string} bank 開戶機構 @param {string|null} ref 現值參考日
 * @param {(a:any, row:Row) => boolean} linked 名稱空白的帳戶，靠帳本裡以前的銀行交易，就認得出這一列的交易是它的
 * @returns {Question[]}
 */
export function accountQuestions(accounts, rows, bank, ref, linked) {
  const hit = rows.flatMap(row => row.hit && !row.time ? [row.hit] : []);
  /** 填的帳號可能就是這一列。 @param {any} a @param {Row} row */
  const may = (a, row) => !differ(lastDigits(a.accountNo), String(row.pa.suffix));
  const ids = accounts.map(idOf);
  /** 選了指得到它：沒有編號、或編號跟別的帳戶一樣的，寫下去會動到另一個。 @param {any} a */
  const exact = (a) => idOf(a) !== '' && ids.indexOf(idOf(a)) === ids.lastIndexOf(idOf(a));
  // IB 的現金由同步認；記得是哪一張定存的有自己的身分鍵。
  // 已經認出來是活存那一列的（hit）不當成定存來問：餘額會換成那一列的，再選它，定存那筆錢就沒有地方記。它的數字比較新、不會被換掉的時候才問（下面的 wide）。
  const free = accounts.filter(a => exact(a) && !hit.includes(a) && (a.type || 'cash') === 'cash' && !cdOf(a) && !a.ibCashCur && (!a.bank || sameBank(a.bank, bank)));
  // 填的帳號要跟整份對帳單比，不是只跟這一列比：一家銀行登記成一筆的，填的是活存的帳號，定存也算在裡面。
  const open = free.filter(a => rows.some(row => may(a, row)));
  /** 填的帳號對得上某一列活存（沒填的對得上每一列）。 @param {any} a */
  const onDemand = (a) => rows.some(row => !row.time && row.pa.currency === currencyOf(a) && may(a, row));
  const same = (/** @type {any} */ a, /** @type {number} */ amount) => Math.abs(money(a) - amount) < SAME;
  // 跟對帳單更新餘額同一把尺（較新才覆蓋）
  const keep = (/** @type {any} */ a) => Boolean(a.balanceAsOf && ref && ref <= a.balanceAsOf);
  const totalOf = (/** @type {Row[]} */ some) => some.reduce((sum, { pa }) => sum + money(pa), 0);
  /** @type {Omit<Question, 'apart'>[]} */ const out = [];
  /** 這一列要「算在裡面」得先取名：它的交易之後只能靠帳戶名認，沒有名稱、讀不出來、存成物件、空白的都認不出來。定存、外幣沒有交易要認。
   * 空白、可是帳本裡有它以前的銀行交易（`linked`）的不用：舊交易寫的也是空白，還認得出來。 @param {any} a @param {Row} row */
  const unnamed = (a, row) => {
    const name = nameText(a.name);
    return !row.time && row.pa.currency === 'TWD' && (name === undefined || (!name.trim() && !linked(a, row)));
  };
  /** 對帳單的活存那一列已經認出它：那一列的餘額。 @param {any} a */
  const matched = (a) => { const row = rows.find(each => each.hit === a); return row ? money(row.pa) : null; };
  const ask = (/** @type {Row[]} */ some, /** @type {any[]} */ found) => {
    const total = totalOf(some), far = (/** @type {any} */ a) => Math.abs(money(a) - total), [{ pa, time }] = some;
    if (found.length) out.push({
      at: some.map(row => row.at), label: String(pa.label || ''), suffix: pa.suffix, period: String(pa.period || ''), currency: pa.currency, time, total,
      choices: [...new Set(found)].sort((a, b) => far(a) - far(b)).map(a => ({ id: idOf(a), name: asText(a.name), ...(nameText(a.name) === undefined ? { given: some[0].name } : {}), ...(unnamed(a, some[0]) ? { unnamed: true } : {}), balance: money(a), keep: keep(a), matched: matched(a) })),
    });
  };
  // 規則卡讀的對帳單分不出活存和定存（沒有 kind），說是定存的帳戶也列進來。填的是另一列活存的帳號，就留給那一列；填的是定存的帳號，也可能是登記成一筆的，兩邊都問。
  // 帳號對得上、只是證明不了的（doubt）每一個都要在選項裡；有一個指不到（沒有編號、編號重複）就不問，那一列照舊不動：他要的剛好是那一個，選「都不是」會多建一個。
  for (const row of rows) if (row.fresh && !row.time && row.doubt.every(a => free.includes(a))) {
    ask([row], [...row.doubt, ...open.filter(a => currencyOf(a) === row.pa.currency && (may(a, row) || !onDemand(a)) && !(row.pa.kind === 'demand' && onlyTime(a)))]);
  }
  const times = rows.filter(row => row.fresh && row.time);
  for (const currency of new Set(times.map(row => row.pa.currency))) {
    const mine = times.filter(row => row.pa.currency === currency), found = open.filter(a => currencyOf(a) === currency);
    const deposit = found.filter(a => saysTime(a) || sameBank(a.askBank, bank) || (lastDigits(a.accountNo) && !onDemand(a)));
    /** 剛好這麼多錢的。說是定存的，帳號不一樣也算：那一格常填存單自己的號碼，對帳單印的多半是活存的帳號，證明不了是別張。 @param {number} amount */
    const equal = (amount) => free.filter(a => currencyOf(a) === currency && same(a, amount) && (open.includes(a) || saysTime(a)));
    /** 手填的數字比對帳單新：定存可能早就算在裡面。 */
    const later = [...found, ...hit.filter(a => exact(a) && currencyOf(a) === currency)].filter(a => keep(a) && a.balanceSource === 'manual');
    /** 他填的那一天，這一張已經到期了（讀不出到期日的，也可能是）：錢可能回到他填的那一筆、又花掉一些，所以裝不裝得下都問。 @param {any} a @param {Row} row */
    const over = (a, row) => cdDay(row.pa.period, 1) <= a.balanceAsOf;
    const single = mine.filter(row => equal(money(row.pa)).length || later.some(a => over(a, row)));
    /** 跟其中一張一樣多的，不再拿去問剩下的（裝得下的那一種除外）。說是定存的登記了兩筆一樣多、對帳單只剩一張是那個數字，另一筆就可能是剩下的，照樣問。 @param {any} a */
    const spoken = (a) => deposit.filter(b => same(b, money(a))).length <= single.filter(row => same(a, money(row.pa))).length;
    for (const some of [...single.map(row => [row]), mine.filter(row => !single.includes(row))]) {
      const total = totalOf(some), alike = equal(total);
      const wide = later.filter(a => money(a) > total - SAME || some.every(row => over(a, row)));
      if (some.length) ask(some, [...alike, ...deposit.filter(a => !spoken(a)), ...wide]);
    }
  }
  // 其餘的定存跟著題目帶出去：一家銀行登記成一筆的，看到餘額變少，要知道其餘的會另外記，才答得出「是同一個」。
  // 已經拿去問別題的也算：這一筆換成對帳單的一列之後，別的定存不管怎麼答，都不在這一筆裡。
  const blind = rows.some(row => row.pa.onlyAccount === true);
  return out.map(q => {
    const some = times.filter(row => row.pa.currency === q.currency && !q.at.includes(row.at));
    return { ...q, apart: blind ? null : { count: some.length, total: totalOf(some) } };
  });
}

/**
 * 把使用者的回答換成「每一列會怎樣」。每一題都要回答，而且他看到的題目要跟現在重問的一字不差（有哪些帳戶、餘額多少、誰比較新都在裡面）：
 * 不一樣，他答應的就不是現在會做的事。沒有回答也停下來：照舊新建，正是同一筆錢算兩次的那條路（例如程式更新了、分頁還是舊的）。
 * @param {Question[]} questions 拿當下的帳本重問的題目 @param {any} answers 前端送回的 `[{ q:Question, id:string|null }]`，順序照題目
 * @returns {ReturnType<typeof accountPlan> & { asked:Set<number> }} asked＝問過的那幾列；分不出是誰的，問過、選了「都不是」才新建
 */
export function accountLinks(questions, answers) {
  const list = Array.isArray(answers) ? answers : [];
  if (questions.length && !list.length) throw apiError(409, '有帳戶要先問過你，這次沒有匯入。請重新整理頁面，再上傳一次。');
  const alike = list.length === questions.length && questions.every((q, n) => JSON.stringify(list[n]?.q) === JSON.stringify(q)
    && (list[n].id === null || q.choices.some(c => c.id === list[n].id)));
  if (!alike) throw apiError(409, '帳戶資料跟預覽的時候不一樣，這次沒有匯入。請重新整理頁面，再上傳一次。');
  const plan = accountPlan(questions.map((q, n) => ({ q, id: list[n].id })));
  if (plan.nameless.length) throw apiError(409, '有帳戶沒有名稱，這次沒有匯入。請先到「銀行帳戶」幫它取名，再上傳一次。');
  return { ...plan, asked: new Set(questions.flatMap(q => q.at)) };
}

/**
 * 帳戶表單存檔的時候，忘掉「它是對帳單上的哪一個」（機構、哪一張定存、帳號只有末幾碼）。不忘，選錯的定存下一期照樣被蓋掉、到期還會歸零；
 * 選錯的活存還記著那家機構，它真正那家銀行的對帳單來了不會問它。
 * ①把帳號清掉、或換成另一個。只有匯入時使用者自己選過的（picked）才忘：對帳單自己建的、帳號本來就認得出來的，沒有選錯可以改；忘了，到期的定存不會歸零，只印末四碼的明細也認不得它。
 *   最後幾碼（超過四碼的看四碼）一樣，就只是換個寫法（補成完整的、前面加了銀行代碼、打錯中間改回來、後面寫了字），不忘。有好幾串數字的，看最長的那一串。
 *   看不到最後幾碼、少了幾碼、原本就只有一兩碼的，對得上也可能是碰巧：比不出來就忘掉，下一份對帳單再認一次。
 * ②記成某一張定存的（對帳單自己建的也算），改了幣別、改成不是現金，或沒有錢了又放錢進去：裝的不是那一張了，不忘就會再被那一張的數字蓋掉、再歸零一次。
 *   以前就改過幣別或種類、配對還留著的（舊版存下來的），改回來的時候也一樣：不忘，又變成那一張。
 *   只改名稱、只改金額的不算：看不出裝的是不是別的錢，也可能只是先把續存的數字填上去。
 *   帳號留著：看不出是對帳單印的、還是他自己填的。留著記號（CD_LEFT），活存那一列才不會照著它認過來；他之後換成別的帳號，記號就拿掉。
 * @param {any} item 這次要寫的那一筆（就地改） @param {any} prev 更新前的那一筆
 */
export function forgetStatement(item, prev) {
  if (!prev) return;
  const was = tail(prev.accountNo), seen = Math.min(4, was.length);
  const moved = item.accountNo !== prev.accountNo && !(seen > 2 && tail(item.accountNo).slice(-seen) === was.slice(-seen));
  const its = cdOf(prev) !== null, still = cdOf(item) !== null, other = its !== still || (its && !money(prev) && money(item) !== 0);
  if (!other && !(moved && (prev.picked || cdLeft(prev)))) return;
  delete item.bank; delete item.cdKey; delete item.accountNoSuffixOnly; delete item.picked;
  if (other && !moved) item.cdKey = CD_LEFT;
}
