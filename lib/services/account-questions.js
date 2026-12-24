// @ts-check
// 匯入銀行對帳單時，先問「這是不是你已經登記過的帳戶」。
//
// 為什麼要問人：對帳單和登記過的帳戶之間，能證明是同一個的只有帳號；登記時沒填帳號，程式就沒有證據。猜錯的兩邊都是錢：
// 不同的當成同一個，那個帳戶原本的餘額會被蓋掉；同一個當成不同的，同一筆錢算兩次。所以這裡只挑「可能是」的，是不是由使用者選。
//
// 預覽與套用走同一支 `accountQuestions`：套用時拿當下的帳本重問一次，答案對不上就停下來、一個字都不寫（預覽開著的時候，
// 帳戶可能已經在別的分頁改名、補帳號或刪掉）。
import { sameBank } from '../bank-alias.js';

/** @typedef {{ at:number, pa:any, time:boolean, name:string }} FreshRow 這份對帳單要新建的一列；at＝它在 parsed.accounts 的位置，time＝它是一筆定存，name＝新建的話會叫什麼 */
/** @typedef {{ id:string, name:string, balance:number, keep:boolean }} Choice keep＝選了它，餘額照登記的，不換成對帳單的 */
/** @typedef {{ at:number[], label:string, name:string, suffix:string, period:string, currency:string, time:boolean, total:number, choices:Choice[] }} Question period＝定存的起迄日，活存是空的 */

/** 分以下的差是浮點誤差，不是錢。 */
const SAME = 0.005;
const currencyOf = (/** @type {any} */ a) => String(a?.currency || 'TWD');
const apiError = (/** @type {number} */ status, /** @type {string} */ message) => Object.assign(new Error(message), { status });

/** 名稱或類別自己說是定存的。 @param {any} a */
const saysTime = (a) => /定存|定期/.test(`${a.name || ''} ${a.class || ''}`);
/** 只說是定存、沒提活存的：不拿來問活存那一列（「台新（活存＋定存）」兩邊都要問）。 @param {any} a */
const onlyTime = (a) => saysTime(a) && !/活/.test(String(a.name || ''));

/** 對帳單認不出來、但可能就是它的現金帳戶：沒有帳號。有帳號的由 matchAccount 認；IB 的現金由同步認；自動建的定存有自己的身分鍵。
 * @param {any} a @param {string} bank */
const unnumbered = (a, bank) => (a.type || 'cash') === 'cash' && !String(a.accountNo || '').trim()
  && !a.cdKey && !a.ibCashCur && (!a.bank || sameBank(a.bank, bank));

/**
 * 這份對帳單要新建的帳戶裡，哪幾個可能是使用者自己登記過的。
 * 活存：同幣別、沒有帳號的都列出來選。定存：每期都可能有新的一張，全列會每個月問一次不相干的，所以只在金額一樣、或名稱說是定存時才問；
 * 一張對得上一個就單獨問，剩下的整批問一次（使用者常把好幾張登記成一筆）。
 * @param {any[]} accounts 匯入前的帳戶 @param {FreshRow[]} fresh @param {string} bank 開戶機構 @param {string|null} ref 現值參考日
 * @returns {Question[]}
 */
export function accountQuestions(accounts, fresh, bank, ref) {
  const free = accounts.filter(a => unnumbered(a, bank));
  if (!free.length) return [];
  const taken = new Set();
  const same = (/** @type {any} */ a, /** @type {number} */ amount) => Math.abs(Number(a.balance || 0) - amount) < SAME;
  /** @param {FreshRow[]} rows @param {any[]} found @returns {Question} */
  const ask = (rows, found) => {
    const total = rows.reduce((sum, { pa }) => sum + Number(pa.balance || 0), 0);
    const far = (/** @type {any} */ a) => Math.abs(Number(a.balance || 0) - total);
    // 跟對帳單更新餘額同一把尺（較新才覆蓋）：登記的日期不比對帳單舊，數字就照登記的。好幾張加起來一樣多的可以換，換了總數不變。
    const keep = (/** @type {any} */ a) => Boolean(a.balanceAsOf && ref && ref <= a.balanceAsOf) && !(rows.length > 1 && same(a, total));
    return {
      at: rows.map(r => r.at), label: String(rows[0].pa.label || ''), name: rows[0].name, suffix: rows[0].pa.suffix, period: String(rows[0].pa.period || ''),
      currency: rows[0].pa.currency, time: rows[0].time, total,
      choices: [...found].sort((a, b) => far(a) - far(b)).map(a => ({ id: a.id, name: String(a.name || ''), balance: Number(a.balance || 0), keep: keep(a) })),
    };
  };
  /** @type {Question[]} */ const out = [];
  /** @type {Map<string, FreshRow[]>} */ const left = new Map();
  for (const row of fresh) {
    const found = free.filter(a => currencyOf(a) === row.pa.currency);
    if (!row.time) {
      const some = found.filter(a => !onlyTime(a));
      if (some.length) out.push(ask([row], some));
      continue;
    }
    const one = found.find(a => !taken.has(a) && same(a, row.pa.balance));
    if (one) { taken.add(one); out.push(ask([row], [one])); }
    else left.set(row.pa.currency, [...(left.get(row.pa.currency) || []), row]);
  }
  for (const [currency, rows] of left) {
    const total = rows.reduce((sum, { pa }) => sum + Number(pa.balance || 0), 0);
    const some = free.filter(a => !taken.has(a) && currencyOf(a) === currency && (same(a, total) || saysTime(a)));
    if (some.length) out.push(ask(rows, some));
  }
  return out;
}

/**
 * 把使用者的回答換成「哪一列就是哪一個帳戶」。每一題都要回答；選的帳戶要在那一題的選項裡；同一個帳戶只能被選一次。
 * 沒有回答也停下來：畫面沒問就照舊新建，正是同一筆錢算兩次的那條路（例如程式更新了、分頁還是舊的）。
 * @param {Question[]} questions 拿當下的帳本重問的題目 @param {any} answers 前端送回的 `[{ at:number[], id:string|null }]`
 * @returns {{ own:Map<number, string>, gone:Map<string, number[]>, stay:Set<number> }} own＝這一列就是這個帳戶；gone＝這個帳戶換成這幾張定存；
 *   stay＝這幾張定存已經算在登記的那一筆裡，數字照登記的，這次不建
 */
export function accountLinks(questions, answers) {
  const list = Array.isArray(answers) ? answers : [];
  if (questions.length && !list.length) throw apiError(409, '有帳戶要先問過你，這次沒有匯入。請重新整理頁面，再上傳一次。');
  /** @type {Map<number, string>} */ const own = new Map();
  /** @type {Map<string, number[]>} */ const gone = new Map();
  /** @type {Set<number>} */ const stay = new Set();
  const used = new Set();
  const stop = () => apiError(409, '帳戶資料跟預覽的時候不一樣，這次沒有匯入。請重新整理頁面，再上傳一次。');
  if (list.length !== questions.length) throw stop();
  for (const q of questions) {
    const answer = list.find(a => Array.isArray(a?.at) && a.at.length === q.at.length && a.at.every((/** @type {any} */ n, /** @type {number} */ i) => n === q.at[i]));
    if (!answer) throw stop();
    if (answer.id === null) continue;
    const choice = q.choices.find(c => c.id === answer.id);
    if (!choice || used.has(answer.id)) throw stop();
    used.add(answer.id);
    if (q.at.length === 1) own.set(q.at[0], answer.id);
    else if (choice.keep) for (const at of q.at) stay.add(at);
    else gone.set(answer.id, q.at);
  }
  return { own, gone, stay };
}
