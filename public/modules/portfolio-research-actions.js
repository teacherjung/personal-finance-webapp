// @ts-check
// 投資研究互動：研究表單與檢查點的新增、寫入、提示與重畫。

import { findResearch, researchFormModel } from './portfolio-research.js';
import { normalizePortfolioSymbol } from './portfolio-symbol.js';

/**
 * @param {{
 *   api: (path:string, options?:any) => Promise<any>,
 *   getElement: (id:string) => any,
 *   getAll: (selector:string) => any,
 *   openForm: (config:any) => void,
 *   toast: (message:string, error?:boolean) => void,
 *   rerender: () => any,
 *   today: () => string
 * }} deps
 */
export function createPortfolioResearchActions(deps) {
  /**
   * 記一筆檢查點。送出去的是整份清單，所以先問現在的那一份、接在它後面：頁面讀過之後，他離開前按的那一次、
   * 別的分頁可能又記了一筆，接在頁面讀過的後面，會把那一筆蓋掉。
   * @param {string} symbol @param {{ date: string, note: string }} checkpoint
   */
  async function saveCheckpoint(symbol, checkpoint) {
    const existing = findResearch(symbol, await deps.api('/research'));
    const before = existing?.checkpoints || [], last = before.at(-1);
    if (!existing) await deps.api('/research', { method: 'POST', body: { symbol, thesis: '', metrics: '', risks: '', checkpoints: [checkpoint] } });
    else if (last?.date !== checkpoint.date || last.note !== checkpoint.note) {   // 一樣的那一筆是連按兩下，前一下已經記好了
      await deps.api('/research/' + encodeURIComponent(existing.id), { method: 'PUT', body: { checkpoints: [...before, checkpoint] } });
    }
  }

  /** @param {string} symbol */
  async function addCheckpoint(symbol) {
    const normalizedSymbol = normalizePortfolioSymbol(symbol);
    const input = deps.getElement('cp_' + normalizedSymbol);
    const note = (input?.value || '').trim();
    if (!note) return deps.toast('先輸入筆記內容', true);
    try {
      await saveCheckpoint(normalizedSymbol, { date: deps.today(), note });
      deps.toast('已記錄檢查點');
      const box = deps.getElement('cp_' + normalizedSymbol);   // 存的途中頁面可能重畫過，格子換了一個
      // 重畫會留著打到一半的字：不先清掉，存好的那一句可能又回到格子裡，再按一次就記成兩筆。他離開又回來、另外打的那一句還沒存，不可以清
      if (box?.value.trim() === note) box.value = '';
      deps.rerender();
    } catch (error) {
      deps.toast(error.message, true);
    }
  }

  /** @param {string} symbol @param {any[]} research */
  function openResearchForm(symbol, research) {
    const form = researchFormModel(symbol, research);
    deps.openForm({
      title: form.title,
      fields: form.fields,
      values: form.values,
      onSubmit: async (data) => {
        if (form.existing) await deps.api('/research/' + form.existing.id, { method: 'PUT', body: data });
        else await deps.api('/research', { method: 'POST', body: { symbol: form.symbol, ...data, checkpoints: [] } });
        deps.toast('已儲存');
        deps.rerender();
      }
    });
  }

  /** @param {any[]} research */
  function bind(research) {
    deps.getAll('[data-edit-r]').forEach((button) => {
      button.onclick = () => openResearchForm(button.dataset.editR, research);
    });
    deps.getAll('[data-add-cp]').forEach((button) => {
      button.onclick = () => addCheckpoint(button.dataset.addCp);
    });
  }

  return { addCheckpoint, bind, openResearchForm, saveCheckpoint };
}
