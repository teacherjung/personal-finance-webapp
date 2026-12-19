// @ts-check
// 總覽的「小森森提醒」：最急的一件、投資提醒、持續追蹤，以及按「查看全部」開的明細。
// 純字串、零 DOM；要提醒什麼、多急由後端決定（lib/derive.js computeReminders），這裡只分組與排版。接事件在 dashboard.js。
// esc、icon 由呼叫端注入：本檔被 dashboard.js 匯入，直接 import app.js 會撞循環 import（鐵則 2）。

import { dashboardGuideState } from './dashboard-forest.js';
import { etfCheckCardHtml } from './etf-weight-check.js';
import { TIER_LABELS } from './signal-tiers.js';
import { upcomingDateLabel, upcomingDaysLabel } from './upcoming-payments.js';

/** @typedef {import('../../lib/types.js').Reminder} Reminder */
/** @typedef {{ esc: (value: any) => string, icon: (name: string, size?: number) => string }} Deps */
/** @typedef {{ tone: 'danger'|'warn'|'info', pill: string, date: string, title: string, note: string, line: string, to: readonly string[]|null }} Row 一列：line 是總覽用的一句（含日期），date＋note 是明細用的 */

const RANK = { danger: 0, warn: 1, info: 2 };
const SCOPE_RANK = { total: 0, country: 1, stock: 2 };
const SCOPE_NAME = { total: '整體', country: '國家', stock: '個股' };
export const MARKET_NAMES = { us: '美股', china: '中股', japan: '日股', korea: '韓股', taiwan: '台股' };

/** 提醒的「按鈕」去哪一頁。 @type {Record<string, readonly string[]>} */
const PAGES = {
  收支: ['#cashflow', '銀行收支'], 投資: ['#ib', '投資組合'], 資產配置: ['#assets', '資產配置'], 訂閱: ['#subscriptions', '訂閱追蹤'],
  卡片: ['#transactions', '查看帳單'], 保險: ['#insurance', '保險追蹤'], 匯率: ['#settings', '設定'], 目標: ['#settings', '設定'],
};
const pageOf = (/** @type {Reminder} */ r) => Object.hasOwn(PAGES, r.module) ? PAGES[r.module] : null;

/** 同樣是「高」的時候誰排最前面：可能被強制平倉的最急，其次是保障可能中斷。 */
const MOST_URGENT = ['ib-underwater', 'ib-leverage', 'ins-pay-'];
const urgency = (/** @type {Reminder} */ r) => { const i = MOST_URGENT.findIndex(key => r.key.startsWith(key)); return i < 0 ? MOST_URGENT.length : i; };
const bySeverity = (/** @type {Reminder} */ a, /** @type {Reminder} */ b) =>
  RANK[a.level] - RANK[b.level] || urgency(a) - urgency(b) || (a.due?.days ?? 999) - (b.due?.days ?? 999);

/** 小森森旁邊那一件：只有「高」才上去。 @param {Reminder[]} reminders @returns {Reminder|undefined} */
export const topReminder = (reminders) => reminders.filter(r => r.level === 'danger').sort(bySeverity)[0];

/** 名字後面接中文：英文結尾的空一格。 @param {string} name @param {string} tail */
const named = (name, tail) => `${name || '（未命名）'}${/[!-~]$/.test(name) ? ' ' : ''}${tail}`;

/** @param {Reminder} r @returns {Row} */
function rowOf(r) {
  const base = { tone: r.level, to: pageOf(r) };
  if (!r.due) return { ...base, pill: { danger: '優先處理', warn: '要注意', info: '參考' }[r.level], date: '', title: r.title, note: r.detail, line: r.detail };
  const { kind, what, name, days, statementDay } = r.due, date = upcomingDateLabel(r.due.date), late = days < 0;
  const pill = late ? `已過 ${-days} 天` : upcomingDaysLabel(days);
  if (what === 'end') return { ...base, pill, date, title: named(name, kind === 'insurance' ? '保障停用' : '停用'), note: '', line: `${date}停用。` };
  if (late) {
    const note = kind === 'insurance' ? '已繳請更新下次繳費日，未繳請盡快處理。' : '多半已自動扣款，請把下次續費日更新到下一期。';
    return { ...base, pill, date, title: named(name, kind === 'insurance' ? '保費繳款日已過' : '續費日已過'), note, line: `原${kind === 'insurance' ? '繳費' : '續費'}日為 ${date}。${note}` };
  }
  const note = kind === 'card' ? (statementDay ? `每月 ${statementDay} 日結帳。` : '') : kind === 'insurance' ? `${r.detail}。` : '';
  return { ...base, pill, date, title: named(name, kind === 'card' ? (name.includes('卡') ? '繳款' : '信用卡繳款') : kind === 'insurance' ? '繳保費' : '續費'), note, line: `${date}到期${note ? `，${note}` : '。'}` };
}

const limitsOf = (/** @type {Reminder[]} */ reminders) => reminders.flatMap(r => r.limit ? [r.limit] : [])
  .sort((a, b) => SCOPE_RANK[a.scope] - SCOPE_RANK[b.scope] || (b.pct - b.cap) - (a.pct - a.cap));

const pillHtml = (/** @type {string} */ tone, /** @type {string} */ text, /** @type {Deps['esc']} */ esc) => `<span class="rb-pill ${tone}">${esc(text)}</span>`;
const goHtml = (/** @type {readonly string[]|null} */ to, /** @type {Deps} */ { esc, icon }) => to ? `<a class="btn-ghost rb-go" data-rb-go href="${to[0]}">${esc(to[1])}${icon('arrow-right', 16)}</a>` : '';

/** 小森森、最急的那一件、右上角兩個數字。 @param {Reminder[]} reminders @param {Deps} deps */
export function reminderLeadHtml(reminders, deps) {
  const { esc } = deps, guide = dashboardGuideState(reminders), top = topReminder(reminders);
  const attention = reminders.filter(r => r.level !== 'info').length, checks = reminders.filter(r => r.etfCheck).length;
  const counts = [attention ? `${attention} 件要注意` : '', checks ? `${checks} 件待確認` : ''].filter(Boolean);
  let title = guide.title, lines = [guide.detail];
  if (top) {
    const { due } = top, overdue = due && due.kind === 'insurance' && due.days < 0;
    title = overdue ? `先確認${/^[!-~]/.test(due.name) ? ' ' : ''}${named(due.name, '是否已繳費')}` : top.title;
    lines = overdue ? [`原繳費日為 ${upcomingDateLabel(due.date)}，已過 ${-due.days} 天。`, '已繳請更新下次繳費日，未繳請盡快處理。'] : [top.detail];
  }
  return `<div class="rb-lead">
      <img src="assets/guide-return-${guide.mood}.webp" alt="小森森嚮導">
      <div class="rb-lead-text"><p class="rb-kicker">小森森提醒${top ? pillHtml('danger', '優先處理', esc) : ''}</p><h2>${esc(title)}</h2>${lines.map(line => `<p>${esc(line)}</p>`).join('')}</div>
      <div class="rb-lead-side">${counts.length ? `<p class="rb-counts">${counts.map(c => `<span>${c}</span>`).join('')}</p>` : ''}${top ? goHtml(pageOf(top), deps) : ''}</div>
    </div>`;
}

const heading = (/** @type {string} */ ic, /** @type {string} */ title, /** @type {string} */ side, /** @type {Deps} */ { icon }) => `<div class="rb-h">${icon(ic, 20)}<h3>${title}</h3>${side}</div>`;

/** 「持續追蹤」的一列。 @param {{ tone: string, pill: string, title: string, text: string, fresh: boolean, go: string }} row @param {Deps['esc']} esc */
const boardRow = ({ tone, pill, title, text, fresh, go }, esc) =>
  `<li class="rb-row">${pillHtml(tone, pill, esc)}<div><b>${esc(title)}${fresh ? ' <i class="rb-new">新</i>' : ''}</b>${text ? `<p>${esc(text)}</p>` : ''}</div>${go}</li>`;

/** @param {ReturnType<typeof limitsOf>} limits */
const limitNames = (limits) => {
  const names = limits.map(l => l.scope === 'country' ? `${l.name}曝險` : l.name), last = names.pop();
  return names.length ? `${names.join('、')}${/[!-~]$/.test(names.at(-1) ?? '') ? ' ' : ''}和${/^[!-~]/.test(last ?? '') ? ' ' : ''}${last}。` : `${last}。`;
};

/**
 * 小森森下面的兩段。洞察還沒到、或抓不到（ins 是 null 或帶 error）時照樣列得出來，只是不講哪些是新的。
 * @param {Reminder[]} reminders 以 /summary 的為準 @param {any} ins /insights 的回應 @param {Deps} deps
 */
export function reminderBoardHtml(reminders, ins, deps) {
  const { esc, icon } = deps, known = Boolean(ins) && !ins.error && !ins.firstRun;
  const fresh = new Set(known ? (ins.reminders?.new || []).map((/** @type {any} */ r) => r.key) : []);
  const tiers = known ? ins.tierChanges || [] : [], cleared = known ? ins.reminders?.cleared || [] : [];
  const checks = reminders.filter(r => r.etfCheck), tracked = reminders.filter(r => !r.etfCheck), top = topReminder(reminders);

  const news = checks.filter(r => fresh.has(r.key)).length + tiers.length;
  const bell = !known ? '' : news ? `<span class="rb-side hot">${icon('bell', 18)}上次查看後新增 ${news} 項</span>` : `<span class="rb-side">${icon('bell', 18)}沒有新提醒</span>`;
  const cards = checks.map(r => r.etfCheck ? etfCheckCardHtml(r.etfCheck, fresh.has(r.key), deps) : '').join('')
    + tiers.map((/** @type {any} */ c, /** @type {number} */ i) => `<article class="rb-card rb-tier"><h4>${esc(marketName(c.market))}估值：${esc(tierName(c.from))} → ${esc(tierName(c.to))}</h4><button type="button" class="btn-ghost rb-go" data-tier="${i}">看說明${icon('arrow-right', 16)}</button></article>`).join('');
  const invest = cards ? `<section class="rb-sec">${heading('bars', '投資提醒', bell, deps)}${cards}</section>` : '';

  // 外面只放要注意的與剛出現的，其餘收在「查看全部」；超過上限的合成一列，免得一次佔掉四、五列。
  const limits = limitsOf(tracked);
  const shown = tracked.filter(r => r !== top && !r.limit && (r.level !== 'info' || fresh.has(r.key))).sort(bySeverity);
  const rows = shown.map(r => { const row = rowOf(r); return { level: r.level, html: boardRow({ ...row, text: row.line, fresh: fresh.has(r.key), go: goHtml(row.to, deps) }, esc) }; });
  if (limits.length) {
    const html = boardRow({ tone: 'warn', pill: '超出上限', title: `${limits.length} 項投資凍結加碼`, text: limitNames(limits), fresh: tracked.some(r => r.limit && fresh.has(r.key)),
      go: `<button type="button" class="btn-ghost rb-go" data-rb-limits>查看明細${icon('arrow-right', 16)}</button>` }, esc);
    const before = rows.findIndex(row => row.level === 'info');
    rows.splice(before < 0 ? rows.length : before, 0, { level: 'warn', html });
  }
  const rest = tracked.length - (top ? 1 : 0);
  const all = `<button type="button" class="rb-side rb-all" data-rb-all>查看全部${icon('arrow-right', 16)}</button>`;
  const follow = rest ? `<section class="rb-sec">${heading('list', '持續追蹤', `<span class="rb-count">${tracked.length} 項</span>${all}`, deps)}
      ${rows.length ? `<ul class="rb-rows">${rows.map(row => row.html).join('')}</ul>` : `<p class="rb-quiet">${top ? '其餘' : '這'} ${rest} 項都不急，有空再看。</p>`}</section>` : '';
  const done = cleared.map((/** @type {any} */ r) => `<p class="rb-done">${icon('check', 16)}已解除：${esc(r.title)}</p>`).join('');
  return invest + follow + done || (top ? '' : `<p class="rb-quiet">${icon('check', 16)}目前沒有要追蹤的提醒。</p>`);
}

const marketName = (/** @type {string} */ market) => Object.hasOwn(MARKET_NAMES, market) ? MARKET_NAMES[/** @type {keyof typeof MARKET_NAMES} */ (market)] : market;
const tierName = (/** @type {number} */ tier) => TIER_LABELS[tier] ?? tier;

/** 超過上限的那張表。 @param {ReturnType<typeof limitsOf>} limits @param {Deps} deps */
function limitTableHtml(limits, { esc, icon }) {
  const tenths = (/** @type {number} */ n) => Math.round(n * 10), one = (/** @type {number} */ n) => (tenths(n) / 10).toFixed(1);
  const rows = limits.map(({ scope, name, pct, cap, throughEtf }) => {
    const over = tenths(pct) - tenths(cap);   // 用進位後的兩個數字相減，跟同一列看到的對得起來
    return `<tr><td><span class="rb-tag">${SCOPE_NAME[scope]}</span>${esc(name)}${throughEtf ? ' <small>（含 ETF 持股）</small>' : ''}</td><td class="num">${one(pct)}%</td><td class="num">${one(cap)}%</td><td class="num over">${over > 0 ? `+${one(over / 10)}` : '不到 0.1'}</td></tr>`;
  }).join('');
  const heavy = limits.some(l => l.scope === 'total') ? '<br>股票總曝險只有在重壓訊號期，才可以接近上限。' : '';
  return `<table class="rb-table"><thead><tr><th>項目</th><th class="num">占淨資產</th><th class="num">軟上限</th><th class="num">超出（百分點）</th></tr></thead><tbody>${rows}</tbody></table>
      <p class="rb-foot">${icon('info', 18)}<span>凍結加碼＝先不再買進，也不用賣，讓占比自然下降。${heavy}</span></p>`;
}

/**
 * 明細視窗：繳費與到期、投資上限、其他，各自一張卡；最急的那一類排最前面。
 * @param {Reminder[]} reminders @param {string} today YYYY-MM-DD @param {Deps} deps
 */
export function reminderDetailHtml(reminders, today, deps) {
  const { esc } = deps, list = reminders.filter(r => !r.etfCheck), limits = limitsOf(list);
  const dated = list.filter(r => r.due).sort((a, b) => (a.due?.days ?? 0) - (b.due?.days ?? 0)), others = list.filter(r => !r.due && !r.limit).sort(bySeverity);
  const rows = (/** @type {Reminder[]} */ items) => `<ul class="rb-rows">${items.map(r => {
    const row = rowOf(r);
    return `<li class="rb-row lined">${pillHtml(row.tone, row.pill, esc)}<div><b>${row.date ? `<time>${esc(row.date)}</time>` : ''}${esc(row.title)}</b>${row.note ? `<p>${esc(row.note)}</p>` : ''}</div>${goHtml(row.to, deps)}</li>`;
  }).join('')}</ul>`;
  const worst = (/** @type {Reminder[]} */ items) => Math.min(...items.map(r => RANK[r.level]));
  const cards = [
    { items: dated, html: () => heading('calendar', '繳費與到期', `<span class="rb-side">今天 ${esc(today.replaceAll('-', '/'))}</span>`, deps) + rows(dated) },
    { items: list.filter(r => r.limit), html: () => heading('bars', '投資上限', `${pillHtml('warn', `${limits.length} 項凍結加碼`, esc)}<button type="button" class="rb-side rb-all" data-rb-rules>查看規則${deps.icon('arrow-right', 16)}</button>`, deps) + limitTableHtml(limits, deps) },
    { items: others, html: () => heading('notice', '其他提醒', '', deps) + rows(others) },
  ];
  return `<div class="rb-detail">${cards.filter(c => c.items.length).sort((a, b) => worst(a.items) - worst(b.items)).map(c => `<section class="rb-panel">${c.html()}</section>`).join('')}</div>`;
}
