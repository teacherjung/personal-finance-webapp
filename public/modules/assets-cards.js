// @ts-check
// 資產配置頁的主卡：左邊圓環（實際、目標），右邊配置檢查或再平衡試算；還有三個說明視窗的內容。
// 數字都是算好的（lib/derive.js computeAllocation、modules/rebalance.js），這裡只排版。esc、wan 由呼叫端注入（鐵則 2）。

import { aimedClasses, aimsOf, allocationClass } from './accounts-model.js';
import { addUp } from './money-math.js';
import { ring, shares, signed, term } from './overview-cards.js';
import { rebalancePlan } from './rebalance.js';
import { ASSET_CLASSES, SPEND_COLORS, SPEND_REST } from './theme.js';

/** @typedef {import('./overview-cards.js').Deps} Deps */
/** @typedef {{ name: string, value: number, actual: number, target: number, aim: number, diff: number, over: boolean, color: string, inside?: [string, number][] }} Row actual＝整數，跟總覽同一種取法；aim＝再平衡試算算出來的目標金額，只算有設目標的類別 */
/** @typedef {{ rows: Row[], assets: number, limit: number, targets: number, held: number }} Model targets＝目標加起來是多少；0＝還沒設定。held＝有設目標的類別現在共多少錢；0＝沒有東西可以賣，試算只能算新的錢 */
/** @typedef {{ class?: unknown, type?: unknown, value: number }} Counted 算進資產、還有錢的帳戶：自己打的字有沒有設目標，會換它算在哪一類（/api/summary 的 allocation.accounts） */
/** @typedef {{ view?: 'check'|'plan', side?: 'actual'|'target', pick?: string, buyOnly?: boolean, cash?: string }} Kept 使用者選了什麼；呼叫端留著同一份，重畫之後還停在那裡 */

const ORDER = ASSET_CLASSES.map(([name]) => String(name)), COLORS = new Map(ASSET_CLASSES.map(([name, color]) => [String(name), String(color)]));

/** 五類照總覽的順序與顏色；自己打的類別排在後面，依序用後面幾色。一樣多的照名稱排：取整數時多出來的 1%，在設定目標的視窗跟存好之後才會給同一類。 @param {{ rows: { class: string, value: number, actualPct: number, targetPct: number, diff: number, inside?: [string, number][] }[], total: number }} allocation @param {number} limit @returns {Model} */
export function assetsModel({ rows, total }, limit) {
  const rank = (/** @type {string} */ name) => ORDER.includes(name) ? ORDER.indexOf(name) : ORDER.length, shown = rows.filter(each => each.value || each.targetPct > 0).sort((a, b) => rank(a.class) - rank(b.class) || b.value - a.value || (a.class < b.class ? -1 : 1));
  const aims = new Map(rebalancePlan(shown, { buyOnly: false }).rows.map(each => [each.class, each.after])), part = total > 0 ? shares(shown.map(each => each.value), total) : [], own = shown.map(each => each.class).filter(name => !COLORS.has(name));
  return { assets: total, limit, targets: shown.reduce((sum, each) => sum + each.targetPct, 0), held: shown.reduce((sum, each) => sum + (each.targetPct > 0 ? each.value : 0), 0),
    rows: shown.map((each, i) => ({ name: each.class, value: each.value, inside: each.inside, actual: part[i] ?? 0, target: each.targetPct, aim: aims.get(each.class) ?? 0, diff: each.diff, over: limit > 0 && Math.abs(each.diff) >= limit,   // 跟總覽的提醒同一個判準（lib/derive.js alloc-drift）；門檻是 0 就一類都不標
      color: COLORS.get(each.class) ?? SPEND_COLORS.slice(6)[own.indexOf(each.class)] ?? SPEND_REST })) };
}

/**
 * 照這組目標存下去，這一頁每一類會是多少：錢從現在算在的那一類，搬到新目標之下會算在的那一類（accounts-model.js 的 allocationClass()，伺服器也用它）。
 * 設定目標的視窗邊填邊問，那裡寫的「現在」才會是存好之後看到的數字，不會照著舊的占比填。
 * 加減也用伺服器那一種算法：搬空的那一類要剛好是 0，剩一點點就會當成還有錢。
 * @param {Model} model @param {Counted[]} accounts @param {{ class: string, targetPct: number }[]} targets @returns {Model}
 */
export function afterSaving(model, accounts, targets) {
  const aims = aimsOf(targets), before = aimedClasses(model.rows.map(row => ({ class: row.name, targetPct: row.target }))), after = aimedClasses(targets);
  /** 每一類要加減的錢，收齊了才一次加完。 @type {Map<string, number[]>} */
  const values = new Map(model.rows.map(row => [row.name, [row.value]])), move = (/** @type {string} */ name, /** @type {number} */ value) => { values.set(name, [...(values.get(name) ?? []), value]); };
  for (const each of accounts) {
    const from = allocationClass(each, before), to = allocationClass(each, after);
    if (from !== to) { move(from, -each.value); move(to, each.value); }
  }
  const rows = [...new Set([...values.keys(), ...aims.keys()])].map(name => {
    const value = addUp(values.get(name) ?? []), targetPct = aims.get(name) ?? 0, actualPct = model.assets > 0 ? value / model.assets * 100 : 0;
    return { class: name, value, actualPct, targetPct, diff: actualPct - targetPct };
  });
  return assetsModel({ rows, total: model.assets }, model.limit);
}

/** 萬只寫一位小數，不到一千元會寫成 0.0 或多寫好幾成，所以改寫元；一元都不到才算沒有。 @param {number} n @param {Deps} deps */
const amountText = (n, { wan, money }) => !Math.round(n) ? '—' : Math.abs(Math.round(n)) < 1000 ? money(n) : wan(n);
/** 要增減多少；一元都不到才是不用動。 @param {number} n @param {Deps} deps */
const moveText = (n, deps) => Math.round(n) ? signed(n, each => amountText(Number(each), deps)) : '不用動';
/** @param {number} n @param {number} [digits] 最多幾位小數 */
export const goal = (n, digits = 1) => `${Number(n.toFixed(digits))}%`;
/** 門檻一位都不省略：標不標是拿原本的數字比的，寫得比較粗，字就會跟標出來的對不上。 @param {number} n */
export const limitText = n => `${n.toLocaleString('en-US', { maximumFractionDigits: 20 })}%`;
const aimed = (/** @type {number} */ target) => Number(target.toFixed(1));
/** 目標，最多一位小數；有設、但小到會寫成 0 的另外寫，0% 只留給沒設目標的。 */
const aimText = (/** @type {Pick<Row, 'target'>} */ { target }) => target > 0 && !aimed(target) ? '&lt;0.1%' : goal(target);
export const actualText = (/** @type {Pick<Row, 'value'|'actual'>} */ { value, actual }) => !value ? '—' : actual ? `${actual}%` : '&lt;1%';
/** 差距＝畫面上的實際減目標，一列看過去才對得起來。取整數之後剛好跨過門檻的，改寫沒取整數的，小數寫到看得出在門檻的哪一邊為止，才不會「差 5%」卻沒有標出來。 @param {Row} row @param {number} limit */
function gapOf({ value, actual, target, diff, over }, limit) {
  const fits = (/** @type {number} */ n) => !(limit > 0) || (Math.abs(n) >= limit) === over;
  let n = value && !actual ? Math.round(diff) : Number((actual - aimed(target)).toFixed(1));
  for (let digits = 1; digits <= 12 && !fits(n); digits++) n = Math.trunc(diff * 10 ** digits) / 10 ** digits;
  if (!fits(n)) n = diff;   // 門檻的小數比上面寫得到的還長：整個照寫
  return n;
}
/** @param {Row} row @param {number} limit */
export function gapText(row, limit) {
  const n = gapOf(row, limit);
  return n ? `${n > 0 ? '+' : '−'}${limitText(Math.abs(n))}` : '0%';
}
/** 輸入法還在組字：這時的 Enter、Esc 是給輸入法的。 @param {KeyboardEvent} e */
export const composing = e => e.isComposing || e.keyCode === 229;

/** 卡片標題。這一頁的標題前面不放圖示（擁有者 2026-12-21 說拿掉看看）。 @param {string} title */
export const heading = title => `<h2 class="ov-h">${title}</h2>`;
/** 名稱要不要變灰：其他類別有設目標，只有它沒有。 @param {Row} row @param {Model} model */
const off = ({ target }, { targets }) => targets > 0 && !target ? ' off' : '';

/** 兩個選一個的開關。 @param {string} name @param {string} label @param {[string, string][]} options @param {string} on */
const choose = (name, label, options, on) => `<div class="as-seg" role="group" aria-label="${label}">${options.map(([key, text]) => `<button type="button" data-${name}="${key}" aria-pressed="${key === on}">${text}</button>`).join('')}</div>`;

/** @param {Model} model @param {Row|undefined} row @param {boolean} aim @param {Deps} deps */
function centerHtml({ assets }, row, aim, deps) {
  const { esc, wan } = deps;
  if (!row) return `<span>總資產</span><b>${wan(assets).replace(' 萬', '')}</b><span>萬元</span>`;
  const amount = aim ? assets * row.target / 100 : row.value;   // 跟旁邊的百分比同一個分母（總資產）；試算的金額只算有設目標的類別，不能拿來用
  return `<span>${esc(row.name)}</span><b>${aim ? aimText(row) : actualText(row)}</b><span>${Math.round(amount) ? `約 ${amountText(amount, deps)}` : amount ? '不到 1 元' : aim ? '沒有設目標' : '目前沒有'}</span>`;
}

/** 左邊：圓環與圖例。圖例兩邊都列出全部的類別，實際與目標換來換去，卡片才不會忽高忽矮。 @param {Model} model @param {Kept} kept @param {Deps} deps */
function ringHtml(model, kept, deps) {
  const aim = kept.side === 'target' && model.targets > 0, part = (/** @type {Row} */ row) => aim ? row.target : row.value, shown = model.rows.filter(row => part(row) > 0), total = shown.reduce((sum, row) => sum + part(row), 0);
  return `<div class="ov-line">${heading(term('alloc', '資產分布'))}${model.targets > 0 ? choose('side', '圓環看實際還是目標', [['actual', '實際'], ['target', '目標']], aim ? 'target' : 'actual') : ''}</div>
    <div class="as-ring">${ring(model.rows.map((row, i) => ({ name: String(i), value: part(row), color: row.color })), total, { r: 62, w: 17, gap: shown.length > 1 ? 2 : 0 }, '')}
      <div class="as-legend">${model.rows.map((row, i) => `<button type="button" class="as-key${off(row, model)}" data-c="${i}" aria-pressed="false" style="--c:${row.color}"><i></i><span>${deps.esc(row.name)}</span><b${part(row) ? '' : ' class="none"'}>${aim ? aimText(row) : actualText(row)}</b></button>`).join('')}</div></div>`;
}

/** 一列：名稱、兩個數字、從中間往兩邊長的長條、差多少。 @param {Row} row @param {number} i @param {{ now: string, aim: string, gap: string, bar: number, label: string, over?: boolean, off?: string }} cells @param {Deps} deps */
const rowHtml = (row, i, { now, aim, gap, bar, label, over, off = '' }, { esc }) => `<button type="button" class="as-row${off}" data-c="${i}" aria-pressed="false" aria-label="${esc(row.name)}：${label}" style="--c:${row.color}">
      <span class="as-name${row.value ? '' : ' none'}"><i></i><b>${esc(row.name)}</b></span><span class="as-now">${now}</span><span class="as-aim">${aim}</span>
      <span class="as-track"><i style="left:${(bar < 0 ? 50 + bar : 50).toFixed(2)}%;width:${Math.abs(bar).toFixed(2)}%"></i></span><span class="as-gap${over ? ' over' : ''}">${gap}</span></button>`;
const headHtml = (/** @type {string[]} */ [now, aim, left, middle, right, gap]) => `<div class="as-row as-cols" aria-hidden="true"><span>類別</span><span>${now}</span><span>${aim}</span><span class="as-way"><span>${left}</span><b>${middle}</b><span>${right}</span></span><span>${gap}</span></div>`;
/** 長條最長到半邊的九成多。 @param {number[]} values */
const scale = values => { const most = Math.max(...values.map(Math.abs), 0); return (/** @type {number} */ n) => most ? n / most * 46 : 0; };

/** 右邊：實際跟目標差多少。 @param {Model} model @param {Deps} deps */
function checkHtml(model, deps) {
  const { rows, limit } = model, over = rows.filter(row => row.over).length, gaps = rows.map(row => gapOf(row, limit)), bar = scale([...gaps, limit]);   // 長條跟寫出來的差距用同一個數字，方向才不會相反
  return `<div class="ov-line">${heading(term('check', '配置檢查'))}${limit > 0 ? `<span class="ov-count${over ? ' as-over' : ''}">${over ? `${over} 項差 ${limitText(limit)} 以上` : `都差不到 ${limitText(limit)}`}</span>` : ''}</div>
    <div class="as-grid">${headHtml(['實際', '目標', '低於', '目標', '高於', '差距'])}${rows.map((row, i) => {
    const gap = gapText(row, limit), now = actualText(row), aim = aimText(row);
    return rowHtml(row, i, { now, aim, gap, bar: bar(gaps[i]), over: row.over, off: off(row, model), label: `實際 ${now}，目標 ${aim}，差距 ${gap}${row.over ? `，差 ${limitText(limit)} 以上` : ''}` }, deps);
  }).join('')}</div>`;
}

/** 有設目標的類別都沒有錢，就沒有東西可以賣，只能算新的錢怎麼分。 @param {Model} model @param {Kept} kept */
const buying = ({ held }, { buyOnly = false }) => buyOnly || !(held > 0);

/** 試算那幾列，跟底下的小字。 @param {Model} model @param {Kept} kept @param {Deps} deps */
function planRowsHtml(model, kept, deps) {
  const { rows, targets } = model, { cash = '' } = kept, buyOnly = buying(model, kept), { esc } = deps, money = Math.max(0, Number(cash) || 0) * 10_000, wait = buyOnly && !money;
  const plan = rebalancePlan(rows.map(row => ({ class: row.name, value: row.value, targetPct: row.target })), { buyOnly, cash: money }), bar = scale(plan.rows.map(each => each.delta));
  const body = plan.rows.map(({ class: name, value, after, delta }) => {
    const i = rows.findIndex(row => row.name === name), now = amountText(value, deps), aim = wait ? '—' : amountText(after, deps), gap = wait ? '—' : moveText(delta, deps);
    return rowHtml(rows[i], i, { now, aim, gap, bar: wait || !Math.round(delta) ? 0 : bar(delta), label: `現在 ${now}，${buyOnly ? '買完後' : '目標'} ${aim}，${gap}` }, deps);
  }).join('');
  const notes = [...(wait ? ['先填這次要投入多少錢，就會算出每一類怎麼分。'] : []), ...(plan.excluded.length ? [`沒有設目標的不算進來：${plan.excluded.map(esc).join('、')}。`] : []), ...(Math.abs(targets - 100) > .05 ? [`目標加起來是 ${goal(targets, 3)}，先照比例換算成 100%。`] : []), '只是試算，不會下單，也不會改動任何資料；沒有算稅和手續費。'];
  return `<div class="as-grid as-plan">${headHtml(['現在', buyOnly ? '買完後' : '目標', '減少', '0', '增加', '要增減'])}${body}</div><p class="as-note">${notes.join('<br>')}</p>`;
}

/** 右邊：要調回目標，每一類要增減多少。 @param {Model} model @param {Kept} kept @param {Deps} deps */
const planHtml = (model, kept, deps) => `<div class="ov-line">${heading(term('plan', '再平衡試算'))}<div class="as-tools">${buying(model, kept)
  ? `<label>這次投入<input type="number" id="asCash" min="0" step="any" inputmode="decimal" placeholder="例 10" value="${deps.esc(kept.cash ?? '')}">萬元</label>` : ''}${model.held > 0 ? choose('way', '試算的方式', [['both', '有買有賣'], ['buy', '只買不賣']], kept.buyOnly ? 'buy' : 'both') : ''}</div></div>
    <div id="asPlan">${planRowsHtml(model, kept, deps)}</div>`;

/** @param {Model} model @param {Kept} kept @param {Deps} deps */
function sideHtml(model, kept, deps) {
  if (model.targets > 0 && kept.view === 'plan') return planHtml(model, kept, deps);
  if (model.targets > 0 && model.assets > 0) return checkHtml(model, deps);
  return `<div class="ov-line">${heading(term('check', '配置檢查'))}</div><div class="as-start">${model.targets > 0
    ? '<p>目標設好了，還沒有資產可以比。可以先算算看，第一筆錢要怎麼分。</p><button type="button" class="btn" data-plan>試算怎麼分</button>'
    : '<p>還沒有設定目標。設好之後，這裡會告訴你哪一類太多、哪一類太少。</p><button type="button" class="btn" data-goal>設定目標</button>'}</div>`;
}

/** @param {Model} model @param {Kept} kept @param {Deps} deps */
export const mainCardHtml = (model, kept, deps) => `<section class="ov-card as-main" aria-label="資產分布與配置檢查">${model.assets > 0
  ? `<div class="as-left">${ringHtml(model, kept, deps)}</div>`
  : `<div class="as-left"><div class="ov-line">${heading('資產分布')}</div><p class="ov-empty">還沒有資產資料。可以在下面新增帳戶，或到「投資組合」「銀行帳戶」登記。</p></div>`}${model.assets > 0 || model.targets > 0 ? `<div class="as-right">${sideHtml(model, kept, deps)}</div>` : ''}</section>`;

/**
 * 接上操作：滑過只是先看，點了才固定，再點一次放開；兩邊一起亮。
 * @param {HTMLElement} card @param {Model} model @param {Kept} kept @param {Deps} deps
 * @param {{ onInfo: (key: string) => void, onGoal: () => void, onView: () => void }} actions onView＝在檢查與試算之間換過
 */
export function mountMain(card, model, kept, deps, { onInfo, onGoal, onView }) {
  const all = (/** @type {string} */ sel) => /** @type {HTMLElement[]} */ ([...card.querySelectorAll(sel)]), find = (/** @type {string} */ sel) => /** @type {HTMLElement|null} */ (card.querySelector(sel));
  if (!find('.as-right')) return { toggle: () => {} };
  const light = (/** @type {number} */ at) => {
    const center = find('.ov-ring > div');
    if (center) center.innerHTML = centerHtml(model, model.rows[at], kept.side === 'target' && model.targets > 0, deps);
    for (const each of all('circle[data-c]')) each.classList.toggle('fade', at >= 0 && Number(each.dataset.c) !== at);
    for (const each of all('button[data-c]')) each.classList.toggle('on', Number(each.dataset.c) === at);
  };
  const picked = () => model.rows.findIndex(row => row.name === kept.pick);
  const settle = () => { light(picked()); for (const each of all('button[data-c]')) each.setAttribute('aria-pressed', String(Number(each.dataset.c) === picked())); };
  const pair = (/** @type {string} */ scope) => {
    for (const each of all(`${scope} [data-c]`)) {
      const at = Number(each.dataset.c);
      each.onmouseenter = () => light(at);
      each.onmouseleave = () => light(picked());
      each.onclick = () => { kept.pick = at === picked() ? undefined : model.rows[at].name; settle(); };
    }
    settle();
  };
  /** 重畫一邊；正按著的那一顆，焦點留在同一顆上。 @param {string} scope @param {string} html @param {string} [focus] */
  const redraw = (scope, html, focus) => { const box = /** @type {HTMLElement} */ (find(scope)); box.innerHTML = html; wire(scope); if (focus) find(focus)?.focus({ preventScroll: true }); };
  const left = (/** @type {string} */ focus) => redraw('.as-left', ringHtml(model, kept, deps), focus), right = (/** @type {string} */ focus) => redraw('.as-right', sideHtml(model, kept, deps), focus);
  const wire = (/** @type {string} */ scope) => {
    for (const each of all(`${scope} [data-ov]`)) each.onclick = () => onInfo(String(each.dataset.ov));
    for (const each of all(`${scope} [data-side]`)) each.onclick = () => { kept.side = each.dataset.side === 'target' ? 'target' : 'actual'; left(`[data-side="${kept.side}"]`); };
    for (const each of all(`${scope} [data-way]`)) each.onclick = () => { kept.buyOnly = each.dataset.way === 'buy'; right(kept.buyOnly ? '#asCash' : '[data-way="both"]'); };
    for (const each of all(`${scope} [data-goal]`)) each.onclick = onGoal;
    for (const each of all(`${scope} [data-plan]`)) each.onclick = () => { toggle(); find('#asCash')?.focus({ preventScroll: true }); };   // 按的那一顆不見了，焦點接到要填的那一格
    const cash = /** @type {HTMLInputElement|null} */ (find(`${scope} #asCash`));
    if (cash) cash.oninput = () => { kept.cash = cash.value; /** @type {HTMLElement} */ (find('#asPlan')).innerHTML = planRowsHtml(model, kept, deps); pair('#asPlan'); };   // 只換下面幾列，正在打字的那一格不動
    pair(scope);
  };
  wire('.as-left');
  wire('.as-right');
  const toggle = () => { kept.view = kept.view === 'plan' ? 'check' : 'plan'; redraw('.as-right', sideHtml(model, kept, deps)); onView(); };
  card.onkeydown = e => {
    if (e.key !== 'Escape' || composing(e)) return;
    if (picked() >= 0) { kept.pick = undefined; settle(); } else if (kept.view === 'plan') toggle();
  };
  return { toggle };
}

/** 一格一格的算式，最後一格是答案。 @param {[string, string][]} parts @param {string} sign @param {string} tone */
const equation = ([a, b, c], sign, tone) => `<div class="oi-eq"><span><small>${a[0]}</small><b>${a[1]}</b></span><i>${sign}</i><span><small>${b[0]}</small><b>${b[1]}</b></span><i>＝</i><span class="${tone}"><small>${c[0]}</small><b>${c[1]}</b></span></div>`;
const hint = (/** @type {string} */ text) => `<p class="oi-hint">${text}</p>`;

/** 這一頁自己的三個說明；總資產、淨資產、負債、資產分布用總覽的視窗（overview-dialogs.js）。 @param {string} key @param {Model} model @param {Deps} deps @returns {import('./overview-info.js').Info|null} */
export function assetsInfo(key, { rows, assets, limit, targets, held }, deps) {
  const { esc, wan } = deps;
  const set = targets > 0 && assets > 0, gap = (/** @type {Row} */ row) => Math.abs(gapOf(row, limit)), most = set ? [...rows].sort((a, b) => gap(b) - gap(a))[0] : undefined, over = rows.filter(row => row.over).length;
  const move = held > 0 ? [...rows].filter(row => row.target > 0).sort((a, b) => Math.abs(b.aim - b.value) - Math.abs(a.aim - a.value))[0] : undefined, change = move ? move.aim - move.value : 0;
  const sum = move ? [move.aim, move.value].map(n => Math.round(n) ? amountText(n, deps) : '0 元') : [];
  const lack = targets > 0 ? '目標設好了，還沒有資產可以比。' : '還沒有設定目標。';
  if (key === 'source') return { title: '資料來源', show: () => ({ value: wan(assets), lead: '總資產從三個地方自動加起來，不用自己算。', live: '' }),
    notes: [['投資組合', '股票、債券、黃金 ETF，用最新市值。<a href="#ib">去看</a>'], ['銀行帳戶', '銀行存款和券商現金。<a href="#bank">去看</a>'], ['這一頁', '房產、實體黃金、保單現值、其他資產與負債，在最下面登記。'], ['外幣', '照匯率換算成台幣。'], ['四捨五入', '百分比只寫整數，跟實際最多差 1%。']] };
  const quiet = !(limit > 0);   // 「差多少就提醒我」是 0：只說差多少，不說多還是少才算差太多
  if (key === 'check') return { title: '配置檢查',
    show: () => ({ value: !set || !most ? '還不能比' : quiet ? `最多差 ${limitText(gap(most))}` : over ? `${over} 項` : '都差不多', lead: !set ? lack : quiet ? '現在不提醒，也不標橘色。' : `${over ? '' : '沒有一類'}跟目標差 ${limitText(limit)} 以上${over ? '的類別' : ''}。`,
      live: most ? equation([['實際', actualText(most) === '—' ? '0%' : actualText(most)], ['目標', aimText(most)], ['差距', gapText(most, limit)]], '−', quiet ? '' : most.over ? 'warn' : 'good') + hint(`用差最多的「${esc(most.name)}」來算。`) : '' }),
    notes: [['差距', '加號是比目標多，減號是比目標少。'], ['提醒', quiet ? '「差多少就提醒我」是 0，所以不提醒。要改，按「設定目標」。' : `差 ${limitText(limit)} 以上就標成橘色，總覽也會提醒。要改，按「設定目標」。`], ['灰色的字', '目標是 0%，也就是沒有設目標的類別。'], ['分母', '按總資產計算，還沒扣除負債。']] };
  if (key === 'plan') return { title: '再平衡試算',
    show: () => ({ value: move ? moveText(change, deps) : '還不能算', lead: !move ? (targets > 0 ? '有設目標的類別都還沒有資產，只能算新的錢怎麼分。' : lack) : Math.round(change) ? `拿變動最多的「${move.name}」來說，要回到目標大約要${change < 0 ? '減少' : '增加'}這麼多。` : '每一類都剛好在目標上。', live: !Math.round(change) || sum[0] === sum[1] ? '' : equation([['目標金額', sum[0]], ['現在', sum[1]], ['要增減', moveText(change, deps)]], '−', 'warn') }),   // 取整數之後兩邊一樣，就不列算式，免得看起來不用增減
    notes: [['有買有賣', '總金額不變，多的賣掉、補到少的。'], ['只買不賣', '只用新投入的錢，先補比目標少的。'], ['沒有算的', '稅、手續費，還有沒設目標的類別。'], ['不會下單', '這裡只是算給你看，不會送出交易，也不會改動資料。']] };
  return null;
}
