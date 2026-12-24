// @ts-check
// 匯入對帳單的預覽：「這是不是你已經有的帳戶」。題目由後端出（lib/services/account-questions.js），這裡只畫、收回答、讓畫面跟著改口。
// 沒有預設答案：兩邊選錯都會算錯錢，先幫忙選好一個，容易看都沒看就按過去。
// 不 import app.js：跳脫與金額格式由呼叫端給（deps），考題才能直接跑這一支。
import { bankApplyLabel } from './cashflow-model.js';

/** @typedef {import('../../lib/services/account-questions.js').Question} Question */
/** @typedef {Question['choices'][number]} Choice */
/** @typedef {{ at:number[], id:string|null }} Answer id＝選了哪一個帳戶；null＝都不是 */
/** @typedef {{ esc:(value:any) => string, money:(n:number, currency?:string) => string }} Deps */

/** 選「是」之後會怎樣。 @param {Question} q @param {Choice} choice @param {Deps} deps */
function yes(q, choice, { money }) {
  const total = money(q.total, q.currency), mine = money(choice.balance, q.currency), alike = total === mine;   // 比寫出來的字：看起來一樣就說一樣
  if (q.at.length > 1) {
    const sum = `加起來 ${total}，${alike ? '一樣多' : `差 ${money(Math.abs(q.total - choice.balance), q.currency)}`}`;
    if (choice.keep) return `${sum}。對帳單的沒有比較新，先照你填的，下次匯入再問`;
    return `${sum}${alike ? '' : '，以對帳單為準'}。換成 ${q.at.length} 張分開記`;
  }
  if (choice.keep) return `餘額照你填的 ${mine}，對帳單的沒有比較新`;
  return alike ? `餘額一樣是 ${total}` : `更新餘額：${mine} → ${total}`;
}

/** 一題。只有一個可能的帳戶就問「是不是」，有好幾個才列名字選。 @param {Question} q @param {number} n @param {Deps} deps */
function questionHtml(q, n, deps) {
  const { esc } = deps, one = q.choices.length === 1, many = q.at.length > 1;
  const option = (/** @type {string} */ id, /** @type {string} */ title, /** @type {string} */ note) => '<label class="bk-pick"><input type="radio" name="bkAsk' + n + '" value="' + esc(id) + '">'
    + '<span><b>' + esc(title) + '</b>' + esc(note) + '</span></label>';
  // 一張定存用金額和起迄日來指：同一個帳號底下常有好幾張，名稱和末碼都一樣。
  const what = many ? `對帳單的 ${q.at.length} 張定存`
    : q.time ? `對帳單的定存 ${deps.money(q.total, q.currency)}${q.period ? `（${q.period.replace('~', '〜')}）` : ''}` : `對帳單的「${q.label ? q.label + '・' : ''}末 ${q.suffix}」`;
  const title = one ? `${what}，跟你的「${q.choices[0].name}」是同一${many ? '筆錢' : '個'}嗎？` : `${what}，是你的哪一個帳戶？`;
  return '<fieldset class="bk-ask" data-ask="' + n + '"><legend>' + esc(title) + '</legend><div class="bk-picks">'
    + q.choices.map(c => option(c.id, one ? `是，同一${many ? '筆錢' : '個'}` : `「${c.name}」`, yes(q, c, deps))).join('')
    + option('', one ? '不是' : '都不是', `另外新建${many ? ` ${q.at.length} ` : '一'}個帳戶，總資產會多 ${deps.money(q.total, q.currency)}`) + '</div></fieldset>';
}

/** 視窗最上面那一塊；沒有要問的就什麼都不畫。 @param {Question[]|undefined} questions @param {Deps} deps */
export const accountQuestionsHtml = (questions, deps) => questions?.length
  ? '<section class="bk-asks" aria-label="先確認帳戶"><div class="section-title">先確認帳戶</div>'
    + '<p class="muted">對帳單靠帳號認帳戶。你有帳戶沒填帳號，要請你選。</p>' + questions.map((q, n) => questionHtml(q, n, deps)).join('') + '</section>'
  : '';

/** 照這些回答，會更新、新建、拿掉幾個帳戶；還沒回答的先當成新建。 @param {any[]} rows @param {Question[]} questions @param {Answer[]} answers */
function counts(rows, questions, answers) {
  let update = 0, create = 0, gone = 0;
  for (const { action } of rows) { if (action === 'update') update++; if (action === 'create') create++; }
  for (const { at, id } of answers) {
    const choice = questions.find(q => q.at === at)?.choices.find(c => c.id === id);
    if (!choice) continue;   // 都不是：照原本的，新建
    if (at.length > 1 && !choice.keep) { gone++; continue; }
    create -= at.length;
    if (!choice.keep) update++;
  }
  return { update, create, gone };
}

/** 餘額表底下那一句；還沒選完，數量就還沒有定。 @param {any[]} rows @param {Question[]} [questions] @param {Answer[]} [answers] */
export function accountCountText(rows, questions = [], answers = []) {
  if (answers.length < questions.length) return '上面選好以後，這裡會寫要更新、新建幾個帳戶。';
  const { update, create, gone } = counts(rows, questions, answers);
  return `將更新 ${update} 個、新建 ${create} 個帳戶${gone ? `、拿掉原本的 ${gone} 個` : ''}（在「銀行帳戶」頁看得到）。`;
}

/** 開窗之後接上：選了什麼，下面的表格、數量、交易的帳戶名就跟著改口；每一題都選了才能按確認。
 * @param {Element} dialog @param {{questions?:Question[], rows:any[]}} preview @param {HTMLButtonElement|null} confirm @param {Deps} deps
 * @returns {{ answers:() => Answer[], hold:(on:boolean) => void }} hold＝送出中鎖住選項：這時改答案會把確認鈕解開，同一份帳單就送得出第二次 */
export function wireAccountQuestions(dialog, preview, confirm, deps) {
  const questions = preview.questions || [];
  /** @returns {Answer[]} 還沒選的不在裡面 */
  const answers = () => questions.flatMap((q, n) => {
    const picked = /** @type {HTMLInputElement|null} */ (dialog.querySelector(`[data-ask="${n}"] input:checked`));
    return picked ? [{ at: q.at, id: picked.value || null }] : [];
  });
  /** 帳戶那一欄放不下會截斷，滑過去看全名靠 title，字換了它也要換。 @param {Element} cell @param {string|null} text */
  const write = (cell, text) => { cell.textContent = text; if (cell.hasAttribute('title')) cell.setAttribute('title', String(text)); };
  const first = new Map([...dialog.querySelectorAll('[data-bk-action], [data-bk-old], [data-bk-account]')].map(cell => [cell, cell.textContent]));
  const sync = () => {
    const said = answers(), used = new Map(said.map(a => [a.id, a.at]));
    for (const [cell, text] of first) write(cell, text);
    questions.forEach((q, n) => {
      const answer = said.find(a => a.at === q.at), choice = q.choices.find(c => c.id === answer?.id), many = q.at.length > 1;
      // 一個帳戶只能是一個：別題選走的，這一題就不能再選。
      for (const input of /** @type {NodeListOf<HTMLInputElement>} */ (dialog.querySelectorAll(`[data-ask="${n}"] input`))) input.disabled = used.has(input.value) && used.get(input.value) !== q.at;
      if (answer && !choice) return;   // 選了不是：照原本的字，新建帳戶
      const action = !choice ? '等你選' : choice.keep ? `就是「${choice.name}」，餘額不動` : many ? `換掉「${choice.name}」` : `更新「${choice.name}」`;
      for (const at of q.at) for (const cell of dialog.querySelectorAll(`[data-bk-action="${at}"]`)) write(cell, action);
      if (!choice || many) return;   // 好幾張的不寫目前餘額：原本那個是一整筆，對不到其中哪一張
      for (const cell of dialog.querySelectorAll(`[data-bk-old="${q.at[0]}"]`)) write(cell, deps.money(choice.balance, q.currency));
      if (!q.time) for (const cell of dialog.querySelectorAll('[data-bk-account]')) if (first.get(cell) === q.name) write(cell, choice.name);
    });
    const count = dialog.querySelector('[data-bk-count]'), left = questions.length - said.length, hint = dialog.querySelector('[data-bk-left]');
    if (count) count.textContent = accountCountText(preview.rows, questions, said);
    // 選完之後一個餘額都不會動，鈕上就不可以還寫著要更新餘額。
    const { update, create } = counts(preview.rows, questions, said), label = confirm?.querySelector('[data-bk-label]');
    if (label) label.textContent = bankApplyLabel(false, !update && !create && !preview.rows.some(row => row.action === 'mature-zero'));
    if (hint) hint.textContent = left ? `上面還有 ${left} 題沒選` : '';
    if (confirm) confirm.disabled = left > 0;
  };
  for (const input of dialog.querySelectorAll('[data-ask] input')) input.addEventListener('change', sync);
  if (questions.length) sync();
  return { answers, hold: on => { for (const each of /** @type {NodeListOf<HTMLFieldSetElement>} */ (dialog.querySelectorAll('[data-ask]'))) each.disabled = on; } };
}
