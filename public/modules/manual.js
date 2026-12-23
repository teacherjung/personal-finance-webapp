// @ts-check
// 使用說明書那一頁：左邊目錄，右邊小森森一次講一件事。內容在 manual-entries.js，這裡只管排版、翻頁與拉桿。
// 說明與範例數字都是寫定的：不打 API、不讀帳本，拉桿只換畫面。裡面沒有使用者打的字，所以組 HTML 時不用 esc。
import { keepNav, view } from '../app.js';
import { icon } from './icons.js';
import { ENTRIES } from './manual-entries.js';
import { pointAt } from './spotlight.js';

const READ_KEY = 'manual_read';
/** 看完過哪幾則：只記在這個瀏覽器，不進帳本。 @returns {string[]} */
function readIds() {
  try { const list = JSON.parse(localStorage.getItem(READ_KEY) || '[]'); return Array.isArray(list) ? list : []; } catch { return []; }
}

/** 看到哪一則、第幾步、拉桿拉到多少：去了別頁再回來，照這個畫回來。 */
const at = { id: '', step: -1, value: 0 };

/** 網址寫的是哪一則、第幾步（`#manual?q=leverage-limit&step=2`）。沒寫就接著剛才看到的地方。剛打開、或沒有那一則，從第一則開始；步數不對，停在那一則最接近的一步。 */
function asked() {
  const query = new URLSearchParams(location.hash.split('?')[1] || '');
  if (at.id && !query.has('q')) return at;
  const entry = ENTRIES.find(each => each.id === query.get('q')) ?? ENTRIES[0];
  const step = Math.trunc(Number(query.get('step'))) || 1;
  return { id: entry.id, step: Math.min(Math.max(step, 1), entry.steps.length) - 1 };
}

/** 目錄：同一頁的問題放在一起。 */
function tocHtml() {
  const pages = [...new Set(ENTRIES.map(each => each.page))];
  return pages.map(page => {
    const list = ENTRIES.filter(each => each.page === page);
    return `<h2 class="ov-h">${icon(list[0].icon, 20)}${page}</h2><ul>${list.map(({ id, ask }) => `<li><button type="button" data-entry="${id}"><span>${ask}</span>${icon('check', 16)}</button></li>`).join('')}</ul>`;
  }).join('');
}

export function renderManual() {
  const root = view();
  document.documentElement.scrollTop = 0;   // 別頁先印一小塊「載入中」，捲動位置會跟著歸零；這一頁不用等資料，從捲到底的頁按過來，標題會在畫面外
  root.innerHTML = `<div class="page-head"><div><h1>使用說明書</h1><p>哪裡看不懂，先來這裡找。圖上的數字都是例子，怎麼拉都不會改到你的資料。</p></div></div>
    <div class="ov"><div class="ov-board mn">
      <nav class="ov-card mn-toc" aria-label="說明書目錄">${tocHtml()}</nav>
      <section class="ov-card mn-stage" aria-labelledby="mn-ask">
        <header><h2 id="mn-ask"></h2><span class="mn-count"></span></header>
        <div class="mn-desk"><div class="mn-show"></div>
          <div class="mn-pull"><label for="mn-range"></label><output for="mn-range"></output><input type="range" id="mn-range"></div></div>
        <div class="mn-say"><figure><img src="assets/guide-return-positive.webp" alt=""><figcaption>小森森</figcaption></figure>
          <div class="mn-bubble" aria-live="polite"><h3></h3><ul></ul></div></div>
        <footer><div class="mn-dots"></div><button type="button" class="btn-ghost" data-go></button><button type="button" class="btn-ghost" data-flip="-1">上一步</button><button type="button" class="btn" data-flip="1"></button></footer>
      </section>
    </div></div>`;
  const find = (/** @type {string} */ sel) => /** @type {any} */ (root.querySelector(sel)), range = /** @type {HTMLInputElement} */ (find('#mn-range'));
  const here = () => `#manual?q=${at.id}&step=${at.step + 1}`;
  const now = () => { const index = ENTRIES.findIndex(each => each.id === at.id), entry = ENTRIES[index]; return { entry, step: entry.steps[at.step], next: ENTRIES[index + 1] }; };

  /** 跟著拉桿變的：圖、那幾句話、拉桿右邊的數字。 */
  const paint = () => {
    const { step } = now(), { pull } = step;
    find('.mn-show').innerHTML = step.show(at.value, { icon });
    find('.mn-bubble ul').innerHTML = step.say(at.value).map(line => `<li>${line}</li>`).join('');
    if (!pull) return;
    find('.mn-pull output').textContent = pull.unit(at.value);
    range.setAttribute('aria-valuetext', pull.unit(at.value));
    range.style.setProperty('--at', `${(at.value - pull.min) / (pull.max - pull.min) * 100}%`);
  };

  /** 換一步要換的。外框不重畫，焦點才會留在按的那一顆上。網址跟著換（不多一筆上一頁）：重新整理、從別頁按上一頁，都回到同一步。 */
  const draw = () => {
    const { entry, step, next } = now(), last = at.step === entry.steps.length - 1;
    history.replaceState(history.state, '', here());
    keepNav();
    find('#mn-ask').textContent = entry.ask;
    find('.mn-count').textContent = `${at.step + 1} / ${entry.steps.length}`;
    find('.mn-bubble h3').textContent = step.title;
    find('.mn-dots').innerHTML = entry.steps.map((each, i) => `<button type="button" data-step="${i}" aria-label="第 ${i + 1} 步：${each.title}"${i === at.step ? ' aria-current="step"' : ''}></button>`).join('');
    const pull = find('.mn-pull');
    pull.hidden = !step.pull;
    if (step.pull) {
      const { label, min, max, step: by } = step.pull;
      pull.querySelector('label').textContent = label;
      Object.assign(range, { min, max, step: by });
      range.value = String(at.value);
    }
    const go = find('[data-go]'), forward = find('[data-flip="1"]');
    go.hidden = !step.go;
    go.innerHTML = step.go ? `${step.go.label}${icon('arrow-right', 16)}` : '';
    find('[data-flip="-1"]').disabled = at.step === 0;
    forward.textContent = !last ? '下一步' : next ? '下一則' : '再看一次';
    if (last && !readIds().includes(entry.id)) { try { localStorage.setItem(READ_KEY, JSON.stringify([...readIds(), entry.id])); } catch { /* 記不住就不打勾 */ } }
    const done = readIds();
    for (const button of /** @type {NodeListOf<HTMLElement>} */ (root.querySelectorAll('.mn-toc [data-entry]'))) {
      button.toggleAttribute('data-read', done.includes(String(button.dataset.entry)));
      if (button.dataset.entry === entry.id) button.setAttribute('aria-current', 'true'); else button.removeAttribute('aria-current');
    }
    paint();
  };

  /** 翻到哪一則、第幾步；拉桿從頭拉起。 @param {string} id @param {number} step */
  const turn = (id, step) => { at.id = id; at.step = step; at.value = now().step.pull?.start ?? 0; draw(); };

  root.querySelector('.mn').onclick = (/** @type {MouseEvent} */ e) => {
    const button = /** @type {HTMLButtonElement|null} */ (/** @type {HTMLElement} */ (e.target).closest('button')), { entry, step, next } = now();
    if (!button) return;
    const { entry: id, step: to, flip } = button.dataset;
    if (id) turn(id, 0);
    else if (to) { turn(entry.id, Number(to)); find(`[data-step="${to}"]`).focus(); }
    else if (flip) {
      const target = at.step + Number(flip);
      if (target < entry.steps.length) turn(entry.id, target); else turn((next ?? entry).id, 0);
      if (button.disabled) find('[data-flip]:not(:disabled)').focus();   // 按到底那顆會變成不能按，焦點換到還能按的那一顆
    } else if (step.go) pointAt(step.go, here());   // 不讀 location.hash：連按兩下時，第一下已經把它換成那一頁的了
  };
  range.oninput = () => { at.value = Number(range.value); paint(); };

  const want = asked();
  if (want.id === at.id && want.step === at.step) draw(); else turn(want.id, want.step);
}
