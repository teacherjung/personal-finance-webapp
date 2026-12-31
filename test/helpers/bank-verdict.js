// @ts-check
// 對帳單的每一列，程式自己判得出什麼（還沒問人）：
//   'update'＝證明得了是哪一個帳戶；'create'＝別的帳戶；'ambiguous'＝可能是，證明不了，拿來問；'not-asked'＝可能是，證明不了，也沒有拿來問。
// 光看預覽分不出「別的帳戶」和「拿來問」：證明不了的那一列也寫「新建」，等他先選。差別在沒有回答的時候：證明不了的一個都不動，別的帳戶照樣新建。
// 拿來問的，這裡還查選項裡有帳本的每一個帳戶，所以帳本裡只能放跟這一列有關的。沒有拿來問的另外給一個字：一樣寫 'ambiguous'，選項漏光了考題也不會紅。
// ⚠️ 兩支函式由考題傳進來，不在這裡 import：bank-import 一載入，就照環境變數決定帳本在哪裡，考題檔要先設好。
import assert from 'node:assert/strict';

/** @param {typeof import('../../lib/services/bank-import.js').previewBalancesForDb} preview @param {typeof import('../../lib/services/bank-import.js').applyBalancesToDb} apply */
export const bankVerdicts = (preview, apply) => (/** @type {any} */ db, /** @type {any} */ parsed) => {
  const { rows, questions } = preview(structuredClone(db), parsed), after = structuredClone(db);
  apply(after, parsed);
  const built = after.accounts.slice(db.accounts.length).map((/** @type {any} */ a) => a.accountNo);
  return rows.map((/** @type {any} */ row) => {
    if (row.action === 'ambiguous') return 'not-asked';
    if (row.action !== 'create' || built.includes(parsed.accounts[row.at].masked)) return row.action;
    const ids = (/** @type {any[]} */ list) => list.map(x => x.id).sort();
    assert.deepEqual(ids(questions.find(q => q.at.includes(row.at))?.choices || []), ids(db.accounts), '★證明不了是誰的那一列要拿來問，對得上的每一個都在選項裡');
    return 'ambiguous';
  });
};
