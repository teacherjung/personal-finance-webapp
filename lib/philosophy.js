// @ts-check
// 「投資哲學」一則的形狀：主題＋一版一版的想法，新的在前。零 IO；入口在 lib/routes/philosophy.js。
// 新增、更新、匯入備份、寫進帳本前都過這一支。

import { isRealDate } from '../public/modules/calendar-date.js';

/** @typedef {import('../public/modules/investment-philosophy.js').Version} Version */

const LIMIT = { title: 200, text: 20_000 };
/** @type {readonly (readonly ['view'|'why'|'how'|'goal'|'note', string])[]} */
const TEXTS = [['view', '看法'], ['why', '理由'], ['how', '做法'], ['goal', '長期目標'], ['note', '這次為什麼改']];

/**
 * 只留認得的欄位；沒填的不留空格子。一版沒有日期或看法就整版不留。
 * @param {any} input
 * @param {{ limited?: boolean }} [opts] limited＝連長度一起管；只管新寫的，舊備份再長也要還原得回來
 * @returns {{ item: Record<string, any>, errors: string[] }} errors 是給人看的話
 */
export function cleanPhilosophy(input, { limited = false } = {}) {
  /** @type {string[]} */ const errors = [];
  const read = (/** @type {any} */ value, /** @type {string} */ label, /** @type {number} */ max) => {
    if (value === undefined || value === null) return '';
    if (typeof value !== 'string') { errors.push(`${label}不是文字`); return ''; }
    const text = value.trim();
    if (limited && text.length > max) errors.push(`${label}太長（最多 ${max.toLocaleString('en-US')} 字，現在 ${text.length.toLocaleString('en-US')} 字）`);
    return text;
  };
  const { versions, ...rest } = input ?? {};
  const title = read(rest.title, '主題', LIMIT.title);
  if (!title) errors.push('主題沒有填');
  /** @type {Version[]} */ const kept = [];
  for (const version of Array.isArray(versions) ? versions : []) {
    /** @type {any} */ const clean = { date: version?.date };
    for (const [key, label] of TEXTS) { const text = read(version?.[key], label, LIMIT.text); if (text) clean[key] = text; }
    const dated = isRealDate(clean.date);
    if (!dated) errors.push('日期不對');
    if (!clean.view) errors.push('看法沒有填');
    if (dated && clean.view) kept.push(clean);
  }
  if (!kept.length && !errors.length) errors.push('沒有想法的內容');
  return { item: { ...(rest.id === undefined ? {} : { id: rest.id }), title, versions: kept.length ? kept : null }, errors };
}
