// @ts-check
// 總覽的「小森森提醒」那張卡，以及從那裡開的兩個視窗：投資提醒、持續追蹤。
// 純字串、零 DOM；要提醒什麼、多急由後端決定（lib/derive.js computeReminders），這裡只分組與排版。接事件在 dashboard.js。
// esc、icon 由呼叫端注入：本檔被 dashboard.js 匯入，直接 import app.js 會撞循環 import（鐵則 2）。

import { dashboardGuideState } from './dashboard-forest.js';
import { etfCheckCardHtml } from './etf-weight-check.js';
import { TIER_LABELS } from './signal-tiers.js';
import { upcomingDateLabel, upcomingDaysLabel, upcomingHeadline } from './upcoming-payments.js';

/** @typedef {import('../../lib/types.js').Reminder} Reminder */
/** @typedef {{ esc: (value: any) => string, icon: (name: string, size?: number) => string }} Deps */
/** @typedef {{ tone: 'danger'|'warn'|'info', pill: string, date: string, title: string, note: string, to: readonly string[]|null }} Row 明細視窗的一列 */

export const NOTHING_TRACKED = '目前沒有要追蹤的';
const RANK = { danger: 0, warn: 1, info: 2 };
const SCOPE_RANK = { total: 0, country: 1, stock: 2 };
const SCOPE_NAME = { total: '整體', country: '國家', stock: '個股' };
export const MARKET_NAMES = { us: '美股', china: '中股', japan: '日股', korea: '韓股', taiwan: '台股' };

/** 提醒的「按鈕」去哪一頁；講的是某一個月的，直接開那個月。 @type {Record<string, readonly string[]>} */
const PAGES = {
  收支: ['#cashflow', '銀行收支'], 投資: ['#ib', '投資組合'], 資產配置: ['#assets', '資產配置'], 訂閱: ['#subscriptions', '訂閱追蹤'],
  卡片: ['#transactions', '查看帳單'], 保險: ['#insurance', '保險追蹤'], 匯率: ['#settings', '設定'], 目標: ['#settings', '設定'],
};
const pageOf = (/** @type {Reminder} */ r) => { const page = Object.hasOwn(PAGES, r.module) ? PAGES[r.module] : null; return page && r.month ? [`${page[0]}?month=${r.month}`, page[1]] : page; };

/** 同樣是「高」的時候誰排最前面：可能被強制平倉的最急，其次是保障可能中斷。 */
const MOST_URGENT = ['ib-underwater', 'ib-leverage', 'ins-pay-'];
const urgency = (/** @type {Reminder} */ r) => { const i = MOST_URGENT.findIndex(key => r.key.startsWith(key)); return i < 0 ? MOST_URGENT.length : i; };
const bySeverity = (/** @type {Reminder} */ a, /** @type {Reminder} */ b) =>
  RANK[a.level] - RANK[b.level] || urgency(a) - urgency(b) || (a.due?.days ?? 999) - (b.due?.days ?? 999);

/** 最急的那一件；沒有「高」的就沒有。 @param {Reminder[]} reminders @returns {Reminder|undefined} */
const topReminder = (reminders) => reminders.filter(r => r.level === 'danger').sort(bySeverity)[0];

/** 名字後面接中文：英文結尾的空一格。 @param {string} name @param {string} tail */
const named = (name, tail) => `${name || '（未命名）'}${/[!-~]$/.test(name) ? ' ' : ''}${tail}`;

/** @param {Reminder} r @param {string} today @returns {Row} */
function rowOf(r, today) {
  const base = { tone: r.level, to: pageOf(r) };
  if (!r.due) return { ...base, pill: { danger: '優先處理', warn: '要注意', info: '參考' }[r.level], date: '', title: r.title, note: r.detail };
  const { kind, what, name, days, statementDay } = r.due, late = days < 0, date = upcomingDateLabel(r.due.date, late ? today : '');
  const pill = late ? `已過 ${-days} 天` : upcomingDaysLabel(days);
  if (what === 'end') return { ...base, pill, date, title: named(name, kind === 'insurance' ? `保障${late ? '已' : ''}停用` : '停用'), note: late ? '續保了請更新保障迄日；不續保，請刪掉這張保單。' : '' };
  if (late) {
    const note = kind === 'insurance' ? '已繳請更新下次繳費日，不用再繳的就清空；未繳請盡快處理。' : '多半已自動扣款，請把下次續費日更新到下一期。';
    return { ...base, pill, date, title: named(name, kind === 'insurance' ? '保費繳款日已過' : '續費日已過'), note };
  }
  const note = kind === 'card' ? (statementDay ? `每月 ${statementDay} 日結帳。` : '') : kind === 'insurance' ? `${r.detail}。` : '';
  return { ...base, pill, date, title: named(name, kind === 'card' ? (name.includes('卡') ? '繳款日' : '信用卡繳款日') : kind === 'insurance' ? '繳保費' : '續費'), note };
}

const limitsOf = (/** @type {Reminder[]} */ reminders) => reminders.flatMap(r => r.limit ? [{ ...r.limit, key: r.key }] : [])
  .sort((a, b) => SCOPE_RANK[a.scope] - SCOPE_RANK[b.scope] || (b.pct - b.cap) - (a.pct - a.cap));

const pillHtml = (/** @type {string} */ tone, /** @type {string} */ text, /** @type {Deps['esc']} */ esc) => `<span class="rb-pill ${tone}">${esc(text)}</span>`;
/** 記號寫是哪一項提醒：連到同一頁的有好幾列，上面少了一列時，焦點才不會跑到別列。 */
const goHtml = (/** @type {readonly string[]|null} */ to, /** @type {Deps} */ { esc, icon }, key = '') => to ? `<a class="btn-ghost rb-go" data-rb-go="${esc(key)}" href="${esc(to[0])}">${esc(to[1])}${icon('arrow-right', 16)}</a>` : '';

const DUE_SOON = 3;   // 幾天內要付的錢才搶最上面那一句
/** 帳本裡沒有「這期卡費繳了沒」：講到繳款日的地方都要說，不然繳掉的人會以為沒繳成，忘了繳的人會以為這裡會一直提醒。 */
const NOT_KNOWN = '這裡不知道你繳了沒，已經繳了就不用理它。';
/** 沒有「高」的事情時，換成最近幾天要付的那一筆；也沒有就講整體狀況。 @param {Reminder[]} reminders @param {string} today */
function leadOf(reminders, today) {
  const top = topReminder(reminders), guide = dashboardGuideState(reminders);
  if (top) {
    const { due } = top;
    if (due && due.kind === 'insurance' && due.days < 0) return { top, guide, title: `先確認${/^[!-~]/.test(due.name) ? ' ' : ''}${named(due.name, '是否已繳費')}`, line: `原繳費日為 ${upcomingDateLabel(due.date, today)}，已過 ${-due.days} 天。` };
    return { top, guide, title: top.title, line: top.detail };
  }
  const soon = reminders.filter(r => r.due && r.due.what !== 'end' && r.due.days >= 0 && r.due.days <= DUE_SOON).sort((a, b) => (a.due?.days ?? 0) - (b.due?.days ?? 0));
  // 卡費跟別的同一天時分開講：「已經繳了就不用理它」只有卡費是這樣，保費繳了還要去更新下次繳費日
  const near = soon.filter(r => r.due?.days === soon[0].due?.days), say = (/** @type {Reminder[]} */ list) => upcomingHeadline(list.map(r => r.due));
  const cards = near.filter(r => r.due?.kind === 'card'), others = near.filter(r => r.due?.kind !== 'card');
  if (others.length) return { top: others[0], guide, title: say(others), line: cards.length ? `${say(cards)}，這裡不知道你繳了沒。` : '' };
  return cards.length ? { top: cards[0], guide, title: say(cards), line: NOT_KNOWN } : { top: undefined, guide, title: guide.title, line: '' };
}

/**
 * 上次看過之後才出現的。洞察還沒到、抓不到、或第一次開，就不講哪些是新的。
 * 洞察一天看一次，提醒每次重畫都是新的：股價跌回去、又超過上限的那一項，要列在追蹤的清單裡，不可以同時寫「已解除」。
 * 早上寫融資槓桿解除了，同一天借款又超過持股市值：是更糟，不是好了，投資的都不寫（跟 lib/services/insights.js 同一個道理）。
 * @param {any} ins /insights 的回應 @param {Reminder[]} reminders 現在的提醒，全部都給
 */
function changesOf(ins, reminders) {
  const known = Boolean(ins) && !ins.error && !ins.firstRun, now = new Set(reminders.map(r => r.key)), worse = now.has('ib-underwater');
  return { known, fresh: new Set(known ? (ins.reminders?.new || []).map((/** @type {any} */ r) => r.key) : []), tiers: known ? ins.tierChanges || [] : [],
    cleared: known ? (ins.reminders?.cleared || []).filter((/** @type {any} */ r) => !now.has(r.key) && !(worse && r.module === '投資')) : [] };
}
const newTag = (/** @type {number} */ n) => n ? ` <i class="rb-new">新 ${n}</i>` : '';

/**
 * 總覽那張卡：小森森、最要緊的一句、「投資提醒」與「持續追蹤」各幾項（按了開視窗）；上次看過之後解除了幾項也寫在這裡：
 * 只放在「持續追蹤」視窗裡的話，全部解除那天沒有東西可以按，就看不到了。
 * @param {Reminder[]} reminders 以 /summary 的為準 @param {any} ins /insights 的回應，還沒到就是 null @param {string} today YYYY-MM-DD @param {Deps} deps
 */
export function reminderCardHtml(reminders, ins, today, deps) {
  const { esc } = deps, { top, guide, title, line } = leadOf(reminders, today), { fresh, tiers, cleared } = changesOf(ins, reminders);
  const checks = reminders.filter(r => r.etfCheck), tracked = reminders.filter(r => !r.etfCheck), isNew = (/** @type {Reminder[]} */ list) => list.filter(r => fresh.has(r.key)).length;
  const count = (/** @type {string} */ key, /** @type {string} */ name, /** @type {number} */ n, /** @type {number} */ added) => n ? `<span><button type="button" class="ov-term" data-rb-open="${key}">${name} ${n} 項</button>${newTag(added)}</span>` : '';
  const counts = count('invest', '投資提醒', checks.length + tiers.length, isNew(checks) + tiers.length) + count('track', '持續追蹤', tracked.length, isNew(tracked));
  return `<img src="assets/guide-return-${guide.mood}.webp" alt="小森森">
      <div><p class="ov-guide-top"><b>小森森提醒${top?.level === 'danger' ? pillHtml('danger', '優先處理', esc) : ''}</b><time>${esc(today.replaceAll('-', '/'))}</time></p><h2>${esc(title)}</h2>${line ? `<p class="ov-guide-line">${esc(line)}</p>` : ''}
        <p class="ov-guide-foot">${counts || `<span>${NOTHING_TRACKED}</span>`}${count('cleared', '已解除', cleared.length, 0)}${top ? goHtml(pageOf(top), deps, top.key) : ''}</p></div>`;
}

/** 「投資提醒」視窗：要核對的 ETF 比重、估值換檔。什麼都沒有就回空的。 @param {Reminder[]} reminders @param {any} ins @param {Deps} deps */
export function investReminderHtml(reminders, ins, deps) {
  const { esc, icon } = deps, { known, fresh, tiers } = changesOf(ins, reminders), checks = reminders.filter(r => r.etfCheck), news = checks.filter(r => fresh.has(r.key)).length + tiers.length;
  const bell = !known ? '' : `<p class="rb-side${news ? ' hot' : ''}">${icon('bell', 18)}${news ? `上次查看後新增 ${news} 項` : '沒有新提醒'}</p>`;
  return !known && !checks.length ? '' : `<div class="rb-invest">${bell}${checks.map(r => r.etfCheck ? etfCheckCardHtml(r.etfCheck, fresh.has(r.key), deps) : '').join('')}${tiers.map((/** @type {any} */ c, /** @type {number} */ i) =>
    `<article class="rb-card rb-tier"><h4>${esc(marketName(c.market))}估值：${esc(tierName(c.from))} → ${esc(tierName(c.to))}</h4><button type="button" class="btn-ghost rb-go" data-tier="${i}">看說明${icon('arrow-right', 16)}</button></article>`).join('')}</div>`;
}

const foot = (/** @type {string} */ text, /** @type {Deps} */ { icon }) => `<p class="rb-foot">${icon('info', 18)}<span>${text}</span></p>`;
const heading = (/** @type {string} */ ic, /** @type {string} */ title, /** @type {string} */ side, /** @type {Deps} */ { icon }) => `<div class="rb-h">${icon(ic, 20)}<h3>${title}</h3>${side}</div>`;

const marketName = (/** @type {string} */ market) => Object.hasOwn(MARKET_NAMES, market) ? MARKET_NAMES[/** @type {keyof typeof MARKET_NAMES} */ (market)] : market;
const tierName = (/** @type {number} */ tier) => TIER_LABELS[tier] ?? tier;

/** 超過上限的那張表。 @param {ReturnType<typeof limitsOf>} limits @param {(key: string) => string} mark @param {Deps} deps */
function limitTableHtml(limits, mark, { esc, icon }) {
  const tenths = (/** @type {number} */ n) => Math.round(n * 10), one = (/** @type {number} */ n) => (tenths(n) / 10).toFixed(1);
  const rows = limits.map(({ key, scope, name, pct, cap, throughEtf }) => {
    const over = tenths(pct) - tenths(cap);   // 用進位後的兩個數字相減，跟同一列看到的對得起來
    return `<tr><td><span class="rb-tag">${SCOPE_NAME[scope]}</span>${esc(name)}${throughEtf ? ' <small>（含 ETF 持股）</small>' : ''}${mark(key)}</td><td class="num">${one(pct)}%</td><td class="num">${one(cap)}%</td><td class="num over">${over > 0 ? `+${one(over / 10)}` : '不到 0.1'}</td></tr>`;
  }).join('');
  const heavy = limits.some(l => l.scope === 'total') ? '<br>股票總曝險只有在重壓訊號期，才可以接近上限。' : '';
  return `<table class="rb-table"><thead><tr><th>項目</th><th class="num">占淨資產</th><th class="num">軟上限</th><th class="num">超出（百分點）</th></tr></thead><tbody>${rows}</tbody></table>
      <p class="rb-foot">${icon('info', 18)}<span>凍結加碼＝先不再買進，也不用賣，讓占比自然下降。${heavy}</span></p>`;
}

/**
 * 「持續追蹤」視窗：繳費與到期、投資上限、其他，各自一張卡；最急的那一類排最前面。一項都沒有就回空的。
 * @param {Reminder[]} reminders @param {any} ins @param {string} today YYYY-MM-DD @param {Deps} deps
 */
export function reminderDetailHtml(reminders, ins, today, deps) {
  const { esc, icon } = deps, { fresh, cleared } = changesOf(ins, reminders), mark = (/** @type {string} */ key) => fresh.has(key) ? ' <i class="rb-new">新</i>' : '';
  const list = reminders.filter(r => !r.etfCheck), limits = limitsOf(list);
  const dated = list.filter(r => r.due).sort((a, b) => (a.due?.days ?? 0) - (b.due?.days ?? 0)), others = list.filter(r => !r.due && !r.limit).sort(bySeverity);
  const rows = (/** @type {Reminder[]} */ items) => `<ul class="rb-rows">${items.map(r => {
    const row = rowOf(r, today);
    return `<li class="rb-row lined">${pillHtml(row.tone, row.pill, esc)}<div><b>${row.date ? `<time>${esc(row.date)}</time>` : ''}${esc(row.title)}${mark(r.key)}</b>${row.note ? `<p>${esc(row.note)}</p>` : ''}</div>${goHtml(row.to, deps, r.key)}</li>`;
  }).join('')}</ul>`;
  const worst = (/** @type {Reminder[]} */ items) => Math.min(...items.map(r => RANK[r.level]));
  const cards = [
    { items: dated, html: () => heading('calendar', '繳費與到期', `<span class="rb-side">今天 ${esc(today.replaceAll('-', '/'))}</span>`, deps) + rows(dated)
      + (dated.some(r => r.due?.kind === 'card') ? foot(`信用卡只看繳款日：${NOT_KNOWN}過了那天，就換成下一期。`, deps) : '') },
    { items: list.filter(r => r.limit), html: () => heading('bars', '投資上限', `${pillHtml('warn', `${limits.length} 項凍結加碼`, esc)}<button type="button" class="rb-side rb-all" data-rb-rules>查看規則${deps.icon('arrow-right', 16)}</button>`, deps) + limitTableHtml(limits, mark, deps) },
    { items: others, html: () => heading('notice', '其他提醒', '', deps) + rows(others) },
  ];
  return !list.length && !cleared.length ? '' : `<div class="rb-detail">${cards.filter(c => c.items.length).sort((a, b) => worst(a.items) - worst(b.items)).map(c => `<section class="rb-panel">${c.html()}</section>`).join('')}${cleared.map((/** @type {any} */ r) => `<p class="rb-done">${icon('check', 16)}已解除：${esc(r.title)}</p>`).join('')}${cleared.length ? foot('你處理好了，或數字自己回到範圍內，才寫「已解除」；只是日期過了的，不會寫。', deps) : ''}</div>`;
}
