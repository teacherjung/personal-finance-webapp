// @ts-check
// 「投資哲學」的按鈕：新增、更新、看以前的、刪除。怎麼畫在 investment-philosophy.js。
// 存好只重畫這一塊，不重載整頁：頁面捲到哪裡就留在哪裡；換到別頁就找不到這一塊，不會畫錯地方。

import { api, byId, confirmDelete, esc, openInfo, toast, todayStr } from '../app.js';
import { icon } from './icons.js';
import { philosophyFormHtml, philosophyHistoryHtml, philosophySectionHtml } from './investment-philosophy.js';
import { openModalShell } from './modal-shell.js';

/** @typedef {import('./investment-philosophy.js').Topic} Topic */

const deps = () => ({ esc, icon });   // 用到才取：檔案頂層碰 esc 會整站白屏（循環 import，鐵則 2）
let readings = 0;

/** @param {Topic[]} topics @param {string} [openId] 要攤開哪一則；沒給就最近更新的那一則 */
export function paintPhilosophy(topics, openId) {
  const block = byId('philosophyBlock');
  if (!block) return;
  readings += 1;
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

/** 存好之後重讀這一塊，攤開剛存的那一則、焦點放回它的「更新想法」。 @param {string} id */
async function repaint(id) {
  const reading = ++readings;
  try {
    const topics = await api('/philosophy');
    if (reading !== readings) return;   // 等的時候又存了一則，或整頁重畫過：那一次比較新
    paintPhilosophy(topics, id);
    byId('philosophyBlock')?.querySelector('.ph-topic[open] [data-ph-edit]')?.focus({ preventScroll: true });
  } catch (e) {
    if (reading === readings) toast(`存好了，但畫面沒有更新，請重新整理：${/** @type {any} */ (e).message}`, true);
  }
}

/** @param {Topic|null} topic 沒有＝新增 */
function openPhilosophyForm(topic) {
  // 打很多字的視窗：點到外面不關，打了字要關先問
  const { root, close } = openModalShell({ title: topic ? '更新想法' : '新增想法', backdrop: false, bodyHtml: philosophyFormHtml(topic, todayStr(), deps()) });
  const form = root.querySelector('.ph-form'), buttons = [...form.querySelectorAll('button')], now = topic?.versions[0];
  const read = () => Object.fromEntries([...form.querySelectorAll('[name]')].map(field => [field.name, field.value.trim()]));
  const opened = read(), changed = (/** @type {string[]} */ ...names) => { const typed = read(); return names.some(name => typed[name] !== opened[name]); };
  root.querySelector('.x-close').onclick = () => { if (!changed(...Object.keys(opened)) || window.confirm('打好的字還沒存，確定要關掉嗎？')) close(); };

  const save = async (/** @type {boolean} */ fix) => {
    if (buttons[0].disabled || !form.reportValidity()) return;
    if (topic && !fix && !changed('view', 'why', 'how', 'goal', 'note')) {
      toast('想法沒有改，不用多留一版。只改主題或日期，請按「只改錯字，不留舊版」。', true);
      return;
    }
    const { title, ...version } = read();
    if (fix) {   // 改錯字不是新的想法：沒動日期就留著原本那一天，沒寫「為什麼改」就留著原本那一句
      if (!changed('date')) version.date = String(now?.date);
      version.note ||= now?.note || '';
    }
    for (const button of buttons) button.disabled = true;
    try {
      const saved = await api(topic ? `/philosophy/${encodeURIComponent(topic.id)}` : '/philosophy',
        { method: topic ? 'PUT' : 'POST', body: topic ? { title, version, fix, seen: topic } : { title, version } });
      close();
      toast(fix ? `「${title}」已經改好，沒有多留一版` : topic ? `「${title}」已經更新，之前的想法留著` : `「${title}」已經存好`);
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
