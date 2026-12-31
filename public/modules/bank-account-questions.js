// @ts-check
// 匯入對帳單的預覽：「這是不是你已經有的帳戶」。題目由後端出（lib/services/account-questions.js），這裡只畫、收回答、讓畫面跟著改口。
// 沒有預設答案：兩邊選錯都會算錯錢，先幫忙選好一個，容易看都沒看就按過去。
// 不 import app.js：跳脫與金額格式由呼叫端給（deps），考題才能直接跑這一支。
import { bankApplyLabel } from './cashflow-model.js';
import { accountPlan } from './bank-account-plan.js';

/** @typedef {import('./bank-account-plan.js').Question} Question */
/** @typedef {import('./bank-account-plan.js').Answer} Answer */
/** @typedef {Question['choices'][number]} Choice */
/** @typedef {{ esc:(value:any) => string, money:(n:number, currency?:string) => string }} Deps */

/** 選了它就不能匯入，要先取名（accountPlan 的 nameless）。選項底下說怎麼做，確認鈕旁邊說為什麼不能按。 */
const NAMELESS = '這個帳戶沒有名稱。請先到「銀行帳戶」幫它取名，再上傳一次。';

/** 這一題選這個帳戶會怎樣；別題照現在選的，同一個帳戶可能別題也選了。
 * @param {Question[]} questions @param {Answer[]} said @param {Question} q @param {Choice} choice @param {Deps} deps */
function yes(questions, said, q, choice, { money }) {
  const { rows, gone, nameless } = accountPlan(questions.flatMap(each => each === q ? [{ q, id: choice.id }] : said.filter(a => a.q === each)));
  if (nameless.includes(choice.id)) return NAMELESS;
  const say = (/** @type {number} */ n) => money(n, q.currency), mine = say(choice.balance), fate = rows.get(q.at[0])?.fate;
  if (fate === 'update') {
    if (say(q.total) === mine) return `餘額一樣是 ${mine}`;   // 比寫出來的字：看起來一樣就說一樣
    // 變少了：定存也算在這一筆裡的，要知道那些錢去哪裡，不然會以為選「是」就少掉。
    const rest = choice.balance < q.total ? '' : !q.apart ? `。這種明細只印一個帳戶，「${choice.name}」裡還有別的活存或定存的話，請先匯綜合對帳單`
      : q.apart.count ? `，另外 ${q.apart.count} 張定存 ${say(q.apart.total)}分開記` : '';
    return `更新餘額：${mine} → ${say(q.total)}${rest}`;
  }
  const inside = questions.filter(each => rows.get(each.at[0])?.id === choice.id), count = inside.flatMap(each => each.at).length;
  // 靠帳號認出來的（matched）：活存那一列也在他登記的那一筆裡，不加進來，剛好一樣多的也會寫成差很多。
  const { matched } = choice, total = inside.reduce((sum, each) => sum + each.total, matched || 0), alike = say(total) === mine;
  const sum = `${matched === null ? '加起來' : `加上活存 ${say(matched)}，一共`} ${say(total)}，${alike ? '一樣多' : `差 ${say(Math.abs(total - choice.balance))}`}`;
  if (gone.has(choice.id)) return `${sum}${alike ? '' : '，以對帳單為準'}。換成 ${count} 張分開記`;
  if (fate === 'new') return `「${choice.name}」記成末 ${inside.find(each => !each.time)?.suffix}，這${q.time ? ` ${q.at.length} 張` : '個'}另外新建`;
  // 它也不說會再問：換比較新的對帳單來，它就換成自己那一列的餘額，其餘的照舊新建。
  const again = fate === 'inside' && matched === null ? '，下一份對帳單還有的話再問' : '';
  return count > 1 || matched !== null ? `${sum}。對帳單的沒有比較新，餘額不動${again}` : `餘額不動，還是 ${mine}。對帳單的沒有比較新${again}`;
}

/** 一題。只有一個可能的帳戶就問「是不是」，有好幾個才列名字選。 @param {Question[]} questions @param {Question} q @param {number} n @param {Deps} deps */
function questionHtml(questions, q, n, deps) {
  const { esc } = deps, one = q.choices.length === 1, many = q.at.length > 1, total = deps.money(Math.abs(q.total), q.currency);
  const option = (/** @type {string} */ id, /** @type {string} */ title, /** @type {string} */ note) => '<label class="bk-pick"><input type="radio" name="bkAsk' + n + '" value="' + esc(id) + '">'
    + '<span><b>' + esc(title) + '</b><span data-bk-note>' + esc(note) + '</span></span></label>';
  // 一張定存用金額和起迄日來指：同一個帳號底下常有好幾張，名稱和末碼都一樣。
  const what = many ? `對帳單的 ${q.at.length} 張定存`
    : q.time ? `對帳單的定存 ${total}${q.period ? `（${q.period.replace('~', '〜')}）` : ''}` : `對帳單的「${q.label ? q.label + '・' : ''}末 ${q.suffix}」`;
  const title = one ? `${what}，跟你的「${q.choices[0].name}」是同一${many ? '筆錢' : '個'}嗎？` : `${what}，是你的哪一個帳戶？`;
  return '<fieldset class="bk-ask" data-ask="' + n + '"><legend>' + esc(title) + '</legend><div class="bk-picks">'
    + q.choices.map(c => option(c.id, one ? `是，同一${many ? '筆錢' : '個'}` : `「${c.name}」`, yes(questions, [], q, c, deps))).join('')
    + option('', one ? '不是' : '都不是', `另外新建${many ? ` ${q.at.length} ` : '一'}個帳戶，${q.total < 0 ? '總負債' : '總資產'}會多 ${total}`) + '</div></fieldset>';
}

/** 視窗最上面那一塊；沒有要問的就什麼都不畫。 @param {Question[]|undefined} questions @param {Deps} deps */
export const accountQuestionsHtml = (questions, deps) => questions?.length
  ? '<section class="bk-asks" aria-label="先確認帳戶"><div class="section-title">先確認帳戶</div>'
    + '<p class="muted">對帳單靠帳號認帳戶，下面這幾個認不出來，要請你選。</p>' + questions.map((q, n) => questionHtml(questions, q, n, deps)).join('') + '</section>'
  : '';

/** 上面還有題目問到這個帳戶、還沒答，或答了就是它：這時候不能說對帳單上沒有它。 @param {Question[]} questions @param {Answer[]} said @param {string|undefined} id */
const mayBeHere = (questions, said, id) => questions.some(q => q.choices.some(c => c.id === id) && !said.some(a => a.q === q && a.id !== id));

/** 這份對帳單上沒有核對到、可能已經到期的定存：請他自己確認，程式不替他歸零（還在續存、列在別份對帳單的也會在這裡）。
 * @param {{ id:string, name:string, balance:number, currency:string }[]|undefined} left @param {Question[]|undefined} questions @param {Deps} deps */
export const leftDepositsHtml = (left, questions, { esc, money }) => (left || []).map(a => `<p class="hint" data-bk-gone="${esc(a.id)}"${mayBeHere(questions || [], [], a.id) ? ' hidden' : ''}>`
  + esc(`這份對帳單上沒有看到「${a.name}」（${money(a.balance, a.currency)}）。如果錢已經回到活存，現在等於算了兩次，請到「銀行帳戶」改它的餘額；還在存、或印在別份對帳單上的，不用改。`) + '</p>').join('');

/** 照這些回答，會更新、新建、拿掉幾個帳戶；還沒回答的先當成新建。 @param {any[]} rows @param {Answer[]} said */
function counts(rows, said) {
  const plan = accountPlan(said), fates = [...plan.rows.values()].map(each => each.fate);
  const updated = fates.filter(fate => fate === 'update').length, recorded = fates.filter(fate => fate !== 'new').length;
  const of = (/** @type {string} */ action) => rows.filter(row => row.action === action).length;
  return { update: of('update') + updated, create: of('create') - recorded, gone: plan.gone.size };
}

/** 餘額表底下那一句；還沒選完，數量就還沒有定。 @param {any[]} rows @param {Question[]} [questions] @param {Answer[]} [said] */
export function accountCountText(rows, questions = [], said = []) {
  if (said.length < questions.length) return '上面選好以後，這裡會寫要更新、新建幾個帳戶。';
  const { update, create, gone } = counts(rows, said);
  return `將更新 ${update} 個、新建 ${create} 個帳戶${gone ? `、拿掉原本的 ${gone} 個` : ''}（在「銀行帳戶」頁看得到）。`;
}

/** 開窗之後接上：選了什麼，選項底下的說明、下面的表格、數量、交易的帳戶名就跟著改口；每一題都選了、選到的帳戶也都不用先取名，才能按確認。
 * @param {Element} dialog @param {{questions?:Question[], rows:any[]}} preview @param {HTMLButtonElement|null} confirm @param {Deps} deps
 * @returns {{ answers:() => Answer[], hold:(on:boolean) => void }} hold＝送出中鎖住選項：這時改答案會把確認鈕解開，同一份帳單就送得出第二次 */
export function wireAccountQuestions(dialog, preview, confirm, deps) {
  const questions = preview.questions || [];
  /** @returns {Answer[]} 還沒選的不在裡面 */
  const answers = () => questions.flatMap((q, n) => {
    const picked = /** @type {HTMLInputElement|null} */ (dialog.querySelector(`[data-ask="${n}"] input:checked`));
    return picked ? [{ q, id: picked.value || null }] : [];
  });
  const all = (/** @type {string} */ selector) => [...dialog.querySelectorAll(selector)];
  /** 帳戶那一欄放不下會截斷，滑過去看全名靠 title，字換了它也要換。 @param {Element} cell @param {string|null} text */
  const write = (cell, text) => { cell.textContent = text; if (cell.hasAttribute('title')) cell.setAttribute('title', String(text)); };
  const first = new Map(all('[data-bk-action], [data-bk-old], [data-bk-account]').map(cell => [cell, cell.textContent]));
  const sync = () => {
    const said = answers(), plan = accountPlan(said);
    for (const [cell, text] of first) write(cell, text);
    questions.forEach((q, n) => {
      const notes = all(`[data-ask="${n}"] [data-bk-note]`), answer = said.find(a => a.q === q), choice = q.choices.find(c => c.id === answer?.id);
      q.choices.forEach((c, i) => write(notes[i], yes(questions, said, q, c, deps)));
      if (answer && !choice) return;   // 選了不是：照原本的字，新建帳戶
      for (const at of q.at) {
        const fate = plan.rows.get(at)?.fate, name = `「${choice?.name}」`;
        if (fate === 'new' && !plan.gone.has(String(choice?.id))) continue;
        const action = !fate ? '等你選' : fate === 'update' ? `更新${name}` : fate === 'known' ? '餘額不動' : fate === 'inside' ? `算在${name}裡` : `換掉${name}`;
        for (const cell of all(`[data-bk-action="${at}"]`)) write(cell, action);
        if (!choice || fate === 'new') continue;
        for (const cell of all(`[data-bk-account="${at}"]`)) write(cell, choice.given ?? choice.name);   // 匯進去以後交易掛的名字：後端也是這樣取
        if (fate !== 'inside') for (const cell of all(`[data-bk-old="${at}"]`)) write(cell, deps.money(choice.balance, q.currency));   // 算在一筆裡的不寫目前餘額：那是一整筆，不是這一列的
      }
    });
    for (const line of /** @type {HTMLElement[]} */ (all('[data-bk-gone]'))) line.hidden = mayBeHere(questions, said, line.dataset.bkGone);
    const count = dialog.querySelector('[data-bk-count]'), left = questions.length - said.length, hint = dialog.querySelector('[data-bk-left]');
    if (count) count.textContent = accountCountText(preview.rows, questions, said);
    // 選完之後一個餘額都不會動，鈕上就不可以還寫著要更新餘額。
    const { update, create } = counts(preview.rows, said), label = confirm?.querySelector('[data-bk-label]');
    if (label) label.textContent = bankApplyLabel(false, !update && !create && !preview.rows.some(row => row.action === 'mature-zero'));
    if (hint) hint.textContent = left ? `上面還有 ${left} 題沒選` : plan.nameless.length ? '選到的帳戶沒有名稱' : '';
    if (confirm) confirm.disabled = left > 0 || plan.nameless.length > 0;
  };
  for (const input of all('[data-ask] input')) input.addEventListener('change', sync);
  if (questions.length) sync();
  return { answers, hold: on => { for (const each of /** @type {HTMLFieldSetElement[]} */ (all('[data-ask]'))) each.disabled = on; } };
}
