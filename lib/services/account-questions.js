// @ts-check
// 匯入銀行對帳單時，先問「這是不是你已經登記過的帳戶」。
//
// 為什麼要問人：對帳單和登記過的帳戶之間，能證明是同一個的只有帳號；登記時沒填帳號，程式就沒有證據。猜錯的兩邊都是錢：
// 不同的當成同一個，那個帳戶原本的餘額會被蓋掉；同一個當成不同的，同一筆錢算兩次。所以這裡只挑「可能是」的，是不是由使用者選。
//
// 預覽與套用走同一支 `accountQuestions`：套用時拿當下的帳本重問一次，答案對不上就停下來、一個字都不寫（預覽開著的時候，
// 帳戶可能已經在別的分頁改過、補了帳號或刪掉）。答完之後每一列會怎樣，在 public/modules/bank-account-plan.js。
import { sameBank } from '../bank-alias.js';
import { acctPatternsIntersect } from '../bank-statement.js';
import { accountPlan } from '../../public/modules/bank-account-plan.js';

/** @typedef {{ at:number, pa:any, time:boolean }} FreshRow 這份對帳單要新建的一列；at＝它在 parsed.accounts 的位置，time＝它是一筆定存 */
/** @typedef {{ id:string, name:string, balance:number, keep:boolean }} Choice keep＝登記的數字比對帳單新（或同一天），選了它餘額也不動 */
/** @typedef {{ at:number[], label:string, suffix:string, period:string, currency:string, time:boolean, total:number, choices:Choice[] }} Question period＝定存的起迄日，活存是空的 */

/** 分以下的差是浮點誤差，不是錢。 */
const SAME = 0.005;
const currencyOf = (/** @type {any} */ a) => String(a?.currency || 'TWD');
const money = (/** @type {any} */ x) => Number(x?.balance || 0);
const digits = (/** @type {any} */ v) => String(v || '').replace(/\D/g, '');
const apiError = (/** @type {number} */ status, /** @type {string} */ message) => Object.assign(new Error(message), { status });

const label = (/** @type {any} */ a) => `${a.name || ''} ${a.class || ''}`;
/** 名稱或類別提到定存：拿來問定存那幾列。「定期定額」是買基金，「定期扣款」是繳費，都不是定存。 @param {any} a */
const saysTime = (a) => /定存|定期(?!定額|扣款)/.test(label(a));
/** 只說是定存、沒提到別的錢：不拿來問活存那一列。「台新（活存＋定存）」「台新存款（含定存）」兩邊都要問。
 * 這一把比上面那把嚴：多列一個只是多一個選項，少列一個，同一筆錢就會算兩次。 @param {any} a */
const onlyTime = (a) => {
  const rest = label(a).replace(/定存|定期(儲蓄)?存款/g, '');
  return rest !== label(a) && !/[活存儲含+＋、&＆/／和及與跟]/.test(rest);
};

/** 帳號前面多打了銀行代碼（三碼，連分行是七碼）：拿掉代碼，跟對帳單印的對得起來的那一串；不是這種就是空的。 @param {any} typed @param {any} masked */
export const withoutBankCode = (typed, masked) => [3, 7].map(n => digits(typed).slice(n)).find(rest => acctPatternsIntersect(rest, masked)) || '';
/** 沒填帳號、只填了後面幾碼（比對帳單印出來的還短）、或前面多打了銀行代碼：程式認不出來，但可能就是這一列。 @param {any} a @param {any} pa */
const unproven = (a, pa) => {
  const typed = String(a.accountNo || '').trim(), number = digits(typed);
  if (!typed || /[*＊]/.test(typed)) return !typed;   // 有星號的由帳號比對處理
  const printed = String(pa.masked || '').replace(/[^0-9A-Za-z*＊]/g, '');   // 星號也算一碼：只算看得見的，少打開頭幾碼的會被當成別的帳號
  return number.endsWith(pa.suffix) && (number.length < printed.length || withoutBankCode(typed, pa.masked) !== '');
};

/**
 * 這份對帳單要新建的帳戶裡，哪幾個可能是使用者自己登記過的。
 * 活存：同幣別、認不出來的都列出來選。定存：每期都可能有新的一張，全列會每個月問一次不相干的，所以只列金額一樣的、說是定存的、
 * 以及「手填的數字比對帳單新、又裝得下這幾張」的（一家銀行登記成一筆時，定存已經算在裡面）。一張對得上一個就單獨問，剩下的整批問一次。
 * @param {any[]} accounts 匯入前的帳戶 @param {FreshRow[]} fresh @param {string} bank 開戶機構 @param {string|null} ref 現值參考日
 * @param {any[]} [hit] 這份對帳單認出來的活存帳戶 @returns {Question[]}
 */
export function accountQuestions(accounts, fresh, bank, ref, hit = []) {
  // IB 的現金由同步認；自動建的定存有自己的身分鍵；沒有 id 的（改過的備份檔才會有）選了也指不到它。
  // 已經認出來是活存那一列的（hit）不當成定存來問：餘額會換成那一列的，再選它，定存那筆錢就沒有地方記。它的數字比較新、不會被換掉的時候才問（下面的 wide）。
  const open = accounts.filter(a => a.id && !hit.includes(a) && (a.type || 'cash') === 'cash' && !a.cdKey && !a.ibCashCur && (!a.bank || sameBank(a.bank, bank)));
  const same = (/** @type {any} */ a, /** @type {number} */ amount) => Math.abs(money(a) - amount) < SAME;
  // 跟對帳單更新餘額同一把尺（較新才覆蓋）
  const keep = (/** @type {any} */ a) => Boolean(a.balanceAsOf && ref && ref <= a.balanceAsOf);
  const totalOf = (/** @type {FreshRow[]} */ rows) => rows.reduce((sum, { pa }) => sum + money(pa), 0);
  /** @type {Question[]} */ const out = [];
  const ask = (/** @type {FreshRow[]} */ rows, /** @type {any[]} */ found) => {
    const total = totalOf(rows), far = (/** @type {any} */ a) => Math.abs(money(a) - total), [{ pa, time }] = rows;
    if (found.length) out.push({
      at: rows.map(r => r.at), label: String(pa.label || ''), suffix: pa.suffix, period: String(pa.period || ''), currency: pa.currency, time, total,
      choices: [...new Set(found)].sort((a, b) => far(a) - far(b)).map(a => ({ id: String(a.id), name: String(a.name || ''), balance: money(a), keep: keep(a) })),
    });
  };
  // 規則卡讀的對帳單分不出活存和定存（沒有 kind），說是定存的帳戶也列進來。
  for (const row of fresh) if (!row.time) ask([row], open.filter(a => currencyOf(a) === row.pa.currency && unproven(a, row.pa) && !(row.pa.kind === 'demand' && onlyTime(a))));
  const times = fresh.filter(row => row.time);
  for (const currency of new Set(times.map(row => row.pa.currency))) {
    const rows = times.filter(row => row.pa.currency === currency), found = open.filter(a => currencyOf(a) === currency && rows.some(({ pa }) => unproven(a, pa)));
    const single = rows.filter(row => found.some(a => same(a, money(row.pa))));
    /** 跟其中一張一樣多的，不再拿去問別張。 @param {any} a */
    const spoken = (a) => single.some(row => same(a, money(row.pa)));
    for (const some of [...single.map(row => [row]), rows.filter(row => !single.includes(row))]) {
      const total = totalOf(some), alike = found.filter(a => same(a, total));
      const wide = alike.length ? [] : [...found, ...hit.filter(a => currencyOf(a) === currency)].filter(a => keep(a) && a.balanceSource === 'manual' && money(a) > total - SAME);
      if (some.length) ask(some, [...alike, ...found.filter(a => saysTime(a) && !spoken(a)), ...wide]);
    }
  }
  return out;
}

/**
 * 把使用者的回答換成「每一列會怎樣」。每一題都要回答，而且他看到的題目要跟現在重問的一字不差（有哪些帳戶、餘額多少、誰比較新都在裡面）：
 * 不一樣，他答應的就不是現在會做的事。沒有回答也停下來：照舊新建，正是同一筆錢算兩次的那條路（例如程式更新了、分頁還是舊的）。
 * @param {Question[]} questions 拿當下的帳本重問的題目 @param {any} answers 前端送回的 `[{ q:Question, id:string|null }]`，順序照題目
 */
export function accountLinks(questions, answers) {
  const list = Array.isArray(answers) ? answers : [];
  if (questions.length && !list.length) throw apiError(409, '有帳戶要先問過你，這次沒有匯入。請重新整理頁面，再上傳一次。');
  const alike = list.length === questions.length && questions.every((q, n) => JSON.stringify(list[n]?.q) === JSON.stringify(q)
    && (list[n].id === null || q.choices.some(c => c.id === list[n].id)));
  if (!alike) throw apiError(409, '帳戶資料跟預覽的時候不一樣，這次沒有匯入。請重新整理頁面，再上傳一次。');
  return accountPlan(questions.map((q, n) => ({ q, id: list[n].id })));
}

/**
 * 帳戶表單把帳號清掉、或換成對不起來的另一個：忘掉它是對帳單上的哪一個（機構、哪一張定存、帳號只有末幾碼）。
 * 不忘的話，選錯了就改不回來：下一期照舊的身分蓋掉它的餘額，到期還會把它歸零。把遮罩的帳號補成完整的不算換。
 * @param {any} item 這次要寫的那一筆（就地改） @param {any} prev 更新前的那一筆
 */
export function forgetStatement(item, prev) {
  if (!prev?.accountNo || acctPatternsIntersect(prev.accountNo, String(item.accountNo || ''))) return;
  delete item.bank; delete item.cdKey; delete item.accountNoSuffixOnly;
}
