// @ts-check
// 匯入對帳單：「這是不是你已經有的帳戶」答完之後，對帳單的每一列會怎樣。
// 預覽的畫面（bank-account-questions.js）跟真的匯入（lib/services/bank-import.js）用這同一支：分開寫，畫面說的跟做的就會不一樣。
//
// 一個帳戶可以被好幾題選到：使用者常把同一家銀行的錢登記成一筆（活存加定存、好幾張定存）。

/** @typedef {import('../../lib/services/account-questions.js').Question} Question */
/** @typedef {{ q:Question, id:string|null }} Answer id＝選了哪一個帳戶；null＝都不是 */
/** @typedef {'update'|'known'|'inside'|'new'} Fate update＝就是它，餘額換成對帳單的；known＝就是它，餘額不動；inside＝已經算在它裡面，這次不另外記；new＝另外新建一個 */

/**
 * @param {Answer[]} answers 照題目的順序；還沒答的不在裡面
 * @returns {{ rows:Map<number, {id:string, fate:Fate}>, gone:Map<string, number[]>, nameless:string[] }} rows 只有選了帳戶的那幾列；gone＝換成好幾張定存之後要拿掉的帳戶；nameless＝要先取名才能匯入的帳戶
 */
export function accountPlan(answers) {
  /** @type {Map<string, { keep:boolean, more:boolean, blank:boolean, demand:number[], time:number[] }>} */ const picked = new Map();
  for (const { q, id } of answers) {
    const choice = q.choices.find(c => c.id === id);
    if (!choice) continue;   // 都不是：另外新建
    const all = picked.get(choice.id) || { keep: choice.keep, more: false, blank: q.currency === 'TWD' && (choice.given !== undefined || !choice.name.trim()), demand: [], time: [] };
    (q.time ? all.time : all.demand).push(...q.at);
    if (!q.apart && choice.balance > q.total) all.more = true;   // 這種對帳單不印定存，登記的又比較多：裡面可能還有定存
    picked.set(choice.id, all);
  }
  /** @type {Map<number, {id:string, fate:Fate}>} */ const rows = new Map();
  /** @type {Map<string, number[]>} */ const gone = new Map();
  /** @type {string[]} */ const nameless = [];
  for (const [id, { keep, more, blank, demand, time }] of picked) {
    const all = [...demand, ...time], alone = all.length === 1;
    // 登記的數字比較新：只有單獨一個活存才認（記下帳號，下次不用再問）。定存不認：它可能在登記那天以前就到期換過一張，
    // 認了舊的那一張，換過的那一張下次會被當成新的，同一筆錢算兩次。裡面可能還有定存的（more）也不認：認了，下次不會再問，整筆直接換成活存那一列。
    const self = keep ? (alone && !more ? demand[0] : undefined) : demand[0] ?? (alone ? time[0] : undefined);
    for (const at of all) rows.set(at, { id, fate: at === self ? (keep ? 'known' : 'update') : keep ? 'inside' : 'new' });
    if (!keep && self === undefined) gone.set(id, all);
    // 「算在裡面」的帳戶不會記下帳號，活存那幾列的交易之後只能靠名稱認。名稱是空的、或備份壞掉讀不出來（given），別家銀行轉給它的就分不出是不是自己的；
    // 程式也不替他取：取的名字可能跟以前刪掉的帳戶一樣，那個帳戶留下的交易會被當成它的。外幣的交易不匯入，不用擋。
    if (blank && demand.some(at => rows.get(at)?.fate === 'inside')) nameless.push(id);
  }
  return { rows, gone, nameless };
}
