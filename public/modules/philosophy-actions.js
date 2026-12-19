// @ts-check
// 「投資哲學」的按鈕：新增、更新、看以前的、刪除。怎麼畫在 investment-philosophy.js。
// 存好只重畫這一塊，不重載整頁：頁面捲到哪裡就留在哪裡；換到別頁就找不到這一塊，不會畫錯地方。

import { api, byId, confirmDelete, esc, openInfo, toast, todayStr } from '../app.js';
import { icon } from './icons.js';
import { philosophyFormHtml, philosophyHistoryHtml, philosophyMark, philosophySectionHtml } from './investment-philosophy.js';
import { openModalShell } from './modal-shell.js';

/** @typedef {import('./investment-philosophy.js').Topic} Topic */

const deps = () => ({ esc, icon });   // 用到才取：檔案頂層碰 esc 會整站白屏（循環 import，鐵則 2）
let asked = 0;
/** @type {{ turn: number, topics: Topic[] }} */ let newest = { turn: 0, topics: [] };

/**
 * 讀清單，整頁載入與存好之後都走這裡。晚發出的比較新：整頁還在載入時存了一則，
 * 先發的那一份晚回來也不能把剛存的蓋掉。
 * @returns {Promise<boolean>} 這一份是不是目前最新的
 */
export async function readPhilosophy() {
  const turn = ++asked, topics = await api('/philosophy');
  if (turn > newest.turn) newest = { turn, topics };
  return turn === newest.turn;
}

/** 畫目前讀到最新的那一份。 @param {string} [openId] 要攤開哪一則；沒給就最近更新的那一則 */
export function paintPhilosophy(openId) {
  const block = byId('philosophyBlock');
  if (!block) return;
  const { topics } = newest;
  block.innerHTML = philosophySectionHtml(topics, deps(), openId);
  const on = (/** @type {string} */ name, /** @type {(topic: Topic) => void} */ run) => {
    for (const button of block.querySelectorAll(`[data-ph-${name}]`)) {
      const topic = topics.find(each => each.id === button.getAttribute(`data-ph-${name}`));
      if (topic) button.onclick = () => run(topic);
    }
  };
  block.querySelector('[data-ph-add]').onclick = () => openPhilosophyForm(null);
  on('edit', openPhilosophyForm);
  on('old', topic => openInfo(`${topic.title}：以前的想法`, philosophyHistoryHtml(topic, deps()), { size: 'md' }));
  on('del', ({ id, title, versions }) => confirmDelete(versions.length > 1 ? `${title}（連同以前的 ${versions.length - 1} 則想法）` : title,
    () => api(`/philosophy/${encodeURIComponent(id)}`, { method: 'DELETE' })));
}

/** 存好之後重讀這一塊，攤開剛存的那一則、焦點放回它的「更新想法」；等的時候開了別的視窗、或移到頁面別處，就不搶焦點。 @param {string} id */
async function repaint(id) {
  const turn = asked + 1;   // 下一行發出的那一次
  try {
    if (!await readPhilosophy()) return;   // 等的時候又存了一則，或整頁重讀過：比較新的那一份已經畫了
    // 要在重畫之前看：換掉舊的按鈕之後焦點一定掉回 body，會以為沒移過
    // 有些瀏覽器點按鈕不會把焦點移過去，關窗後就還在換頁時給的標題上，也算沒移過
    const at = document.activeElement, stayed = !byId('modal-root').firstElementChild && (!at || at.matches('body, #view h1, #philosophyBlock *'));
    paintPhilosophy(id);
    if (stayed) byId('philosophyBlock')?.querySelector('.ph-topic[open] [data-ph-edit]')?.focus({ preventScroll: true });
  } catch (e) {
    if (turn === asked) toast(`存好了，但畫面沒有更新，請重新整理：${/** @type {any} */ (e).message}`, true);
  }
}

/** @param {Topic|null} topic 沒有＝新增 */
function openPhilosophyForm(topic) {
  // 打很多字的視窗：點到外面不關，打了字要關先問
  const { root, close } = openModalShell({ title: topic ? '更新想法' : '新增想法', backdrop: false, bodyHtml: philosophyFormHtml(topic, todayStr(), deps()) });
  const form = root.querySelector('.ph-form'), buttons = [...form.querySelectorAll('button')], now = topic?.versions[0];
  const read = () => Object.fromEntries([...form.querySelectorAll('[name]')].map(field => [field.name, field.value.trim()]));
  const opened = read(), changed = (/** @type {string[]} */ ...names) => { const typed = read(); return names.some(name => typed[name] !== opened[name]); };
  // 日期一打開就填今天，跟打開時比分不出「沒動」和「特地選今天」，所以記有沒有動過
  let datePicked = false;
  form.querySelector('[name="date"]').oninput = () => { datePicked = true; };
  root.querySelector('.x-close').onclick = () => { if (!changed(...Object.keys(opened)) || window.confirm('打好的字還沒存，確定要關掉嗎？')) close(); };

  const save = async (/** @type {boolean} */ fix) => {
    if (!form.reportValidity()) return;
    if (topic && !fix && !changed('view', 'why', 'how', 'goal', 'note')) {
      toast('想法沒有改，不用多留一版。只改主題或日期，請按「只改錯字，不留舊版」。', true);
      return;
    }
    const { title, ...version } = read(), kept = `日期留著原本的 ${String(now?.date).replaceAll('-', '/')}`;
    if (fix && !datePicked && !changed(...Object.keys(opened))) {
      toast(`沒有改到東西，${kept}`, true);
      return;
    }
    if (fix) {   // 改錯字不是新的想法：沒動日期就留著原本那一天，沒寫「為什麼改」就留著原本那一句
      if (!datePicked) version.date = String(now?.date);
      version.note ||= now?.note || '';
    }
    for (const button of buttons) button.disabled = true;
    try {
      const saved = await api(topic ? `/philosophy/${encodeURIComponent(topic.id)}` : '/philosophy',
        { method: topic ? 'PUT' : 'POST', body: topic ? { title, version, fix, seen: philosophyMark(topic) } : { title, version } });
      close();
      toast(fix ? `「${title}」已經改好，沒有多留一版${datePicked ? '' : `；${kept}`}` : topic ? `「${title}」已經更新，之前的想法留著` : `「${title}」已經存好`);
      await repaint(saved.id);
    } catch (e) {
      for (const button of buttons) button.disabled = false;
      toast(`沒有存成：${/** @type {any} */ (e).message}`, true);
    }
  };
  form.onsubmit = (/** @type {Event} */ e) => { e.preventDefault(); save(false); };
  const fixButton = form.querySelector('[data-ph-fix]');
  if (fixButton) fixButton.onclick = () => save(true);
}
