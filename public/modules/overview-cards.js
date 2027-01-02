// @ts-check
// 總覽上半部的排版：總資產、淨資產與總負債、本月變動、現金、融資槓桿、前月現金流、資產配置。
// 純字串、零 DOM：數字由後端算好（lib/derive.js 的 buildSummary＋lib/overview.js）。esc、wan、money、icon 由呼叫端注入（鐵則 2）。
// 有 data-ov 的字可以點，視窗內容在 overview-dialogs.js（可支應生活在 overview-info.js）。

import { literalDay } from './calendar-date.js';
import { monthsOf, tidy } from './money-math.js';
import { dashboardMonthLabel, leverageNote } from './dashboard-forest.js';
import { loanDay } from './ib-leverage.js';
import { ASSET_CLASSES as CLASSES, FILL_BAD as NEG, FILL_GOOD as POS, GRID, TRACK } from './theme.js';
import { upcomingDateLabel } from './upcoming-payments.js';

/** @typedef {{ esc: (v: any) => string, wan: (n: number) => string, money: (n: number) => string, icon: (name: string, size?: number) => string }} Deps */

export { CLASSES };
/** @param {string} name */
export const colorOf = (name) => CLASSES.find(([each]) => each === name)?.[1] ?? '#8E8571';

export const big = (/** @type {string} */ text) => text.replace(/ ([萬元])$/, '<small>$1</small>');
/** 點了會跳出說明的字。整格都可以點、滑過去底色會變；字本身不加底線（本人 2026-12-19 不要虛線）。 @param {string} key @param {string} text */
export const term = (key, text) => `<button type="button" class="ov-term" data-ov="${key}">${text}</button>`;
export const signed = (/** @type {number} */ n, /** @type {Deps['wan']} */ wan) => `${n > 0 ? '+' : ''}${wan(n)}`;
const whole = (/** @type {number} */ n) => `${Math.round(n)}%`;

/** 整數百分比，加起來剛好 100：各自四捨五入會變成 101。多出來的先給小數最大的；小數一樣大就給金額大的，金額也一樣才照原本的先後，
 * 因為總覽照金額排、資產配置頁照固定的類別順序排，只照先後給的話，同一類在兩頁會差 1%。 @param {number[]} values @param {number} total */
export function shares(values, total) {
  const exact = values.map(v => v / total * 100), out = exact.map(Math.floor);
  const order = exact.map((v, i) => [Math.round((v - out[i]) * 1e9), tidy(values[i]), i]).sort((x, y) => y[0] - x[0] || y[1] - x[1]);   // 除出來的尾數先收掉：14.5 和 85.5 的小數要算一樣大
  for (let left = Math.round(exact.reduce((x, y) => x + y, 0)) - out.reduce((x, y) => x + y, 0), i = 0; i < left; i++) out[order[i][2]] += 1;
  return out;
}

/** 圓環。 @param {{ name?: string, value: number, color: string }[]} parts @param {number} total @param {{ r: number, w: number, gap?: number }} size @param {string} center */
export function ring(parts, total, { r, w, gap = 0 }, center) {
  const c = 2 * Math.PI * r, box = r + w / 2 + 1;
  let at = 0;
  const arcs = parts.filter(p => p.value > 0).map(({ name, value, color }) => {
    const len = value / total * c, html = `<circle${name ? ` data-c="${name}"` : ''} r="${r}" fill="none" stroke="${color}" stroke-width="${w}" stroke-dasharray="${Math.max(1, len - gap).toFixed(2)} ${c.toFixed(2)}" stroke-dashoffset="${(-at - gap / 2).toFixed(2)}" transform="rotate(-90)"/>`;
    at += len;
    return html;
  }).join('');
  return `<div class="ov-ring"><svg viewBox="${-box} ${-box} ${box * 2} ${box * 2}" aria-hidden="true"><circle r="${r}" fill="none" stroke="${TRACK}" stroke-width="${w}"/>${arcs}</svg><div>${center}</div></div>`;
}

/** 半圓儀表：左邊是 1 倍（沒借錢），右邊是自訂上限；超過上限時指針停在最右邊、整條變紅。 @param {number} value @param {number} cap */
export function gauge(value, cap) {
  const over = value > cap, share = over ? 1 : cap > 1 ? Math.max(0, (value - 1) / (cap - 1)) : 0, angle = Math.PI * (1 - share);
  const point = (/** @type {number} */ a, /** @type {number} */ r) => `${(Math.cos(a) * r).toFixed(1)} ${(-Math.sin(a) * r).toFixed(1)}`;
  const ticks = [1, 2, 3, 4, 5].map(i => Math.PI * i / 6).map(a => `<path d="M${point(a, 37)} L${point(a, 42)}"/>`).join('');
  return `<svg class="ov-gauge" viewBox="-70 -62 140 88" aria-hidden="true">
      <path d="M-52 0 A52 52 0 0 1 52 0" fill="none" stroke="${TRACK}" stroke-width="10" stroke-linecap="round"/>
      ${share > 0 ? `<path d="M-52 0 A52 52 0 0 1 ${point(angle, 52)}" fill="none" stroke="${over ? '#B84A39' : '#BE6A23'}" stroke-width="10" stroke-linecap="round"/>` : ''}
      <g stroke="#b8a476" stroke-width="1.5" stroke-linecap="round">${ticks}</g>
      <path d="M0 0 L${point(angle, 45)}" stroke="#34291e" stroke-width="3.4" stroke-linecap="round"/><circle r="4.6" fill="#fffdf6" stroke="#34291e" stroke-width="3"/>
      <text x="-52" y="22" text-anchor="middle">1.00</text><text x="52" y="22" text-anchor="middle">${cap.toFixed(2)}</text></svg>`;
}

/** 收入、支出兩根柱子。 @param {number} income @param {number} expense @param {Deps['wan']} wan */
export function bars(income, expense, wan) {
  const top = Math.max(0, income, expense) || 1;   // 退款比花的多時會是負的
  const bar = (/** @type {string} */ name, /** @type {number} */ value, /** @type {string} */ color) => `<div><b>${wan(value)}</b><i style="--h:${Math.max(.04, value / top).toFixed(3)};background:${color}"></i><span>${name}</span></div>`;
  return `<div class="ov-bars">${bar('收入', income, POS)}${bar('支出', expense, NEG)}</div>`;
}

export const head = (/** @type {string} */ ic, /** @type {string} */ title, /** @type {Deps['icon']} */ icon) => `<h2 class="ov-h">${icon(ic, 21)}${title}</h2>`;

/** @typedef {import('../../lib/derive.js').buildSummary} BuildSummary */
/** @typedef {ReturnType<BuildSummary> & { overview: ReturnType<typeof import('../../lib/overview.js').buildOverview>, change: ReturnType<typeof import('./dashboard-forest.js').dashboardNetWorthChange>, today: string, quoted?: string }} Summary /api/summary 加上前端算的本月變動、今天的日期（YYYY-MM-DD），與股價不是今天的時候要寫的那幾個字（day-refresh.js 的 note） */

/** 可支應幾個月，連小數；沒有支出紀錄就除不出來。要寫出來時才取整數：先取的話，目標 5.5 個月、剛好撐 5.5 個月的會說不足。 @param {Summary['overview']} overview */
const livingMonths = ({ cash, living }) => living.spend > 0 ? monthsOf(cash.total, living.spend) : null;

/** 幾個月寫成幾年幾個月：37 個月一眼看不出是三年多。卡片與說明視窗共用，兩邊才會寫成同一個字。 @param {number} months 整數 */
export const monthsLabel = (months) => months < 12 ? `${months} 個月` : `${Math.floor(months / 12)} 年${months % 12 ? ` ${months % 12} 個月` : ''}`;

/** 預備金夠不夠的勳章；算不出月數（沒有支出紀錄）、或把目標月數設成 0，就不放，免得沒根據也亮綠色。 @param {number|null} months @param {number} goal */
const fundBadge = (months, goal) => months === null || !(goal > 0) ? '' : months < goal ? '<img class="ov-badge" src="assets/fund-low.svg" alt="預備金不足">' : '<img class="ov-badge" src="assets/fund-ok.svg" alt="預備金充足">';

/** 前月有沒有平常的收支；整個月都標成一次性的話，寫「+0」會像是收支剛好打平。 @param {Summary['overview']} overview */
export const hasPlainFlow = ({ flow }) => flow.items.some(each => !each.oneOff);

/** @param {Summary['change']} change @param {Deps} deps */
function changeHtml(change, { wan, icon }) {
  if (change.amount === null) return '<p class="ov-v words">尚無上月基準</p>';
  const { amount, pct } = change;
  return `<p class="ov-v ${amount < 0 ? 'neg' : amount > 0 ? 'pos' : ''}">${big(signed(amount, wan))}${pct === null ? '' : `<em${pct < 0 ? ' class="down"' : ''}>${pct ? icon('trending', 18) : ''}${pct > 0 ? '+' : pct < 0 ? '−' : ''}${Math.abs(pct).toFixed(1)}%</em>`}</p>`;
}

/** 淨資產跟負債各占總資產多少；負債比資產多的時候，負債那段占滿、數字照實寫。
    顏色用 --seg 給：滑過淨資產或總負債那格時，public/overview.css 把另一段換成 --seg-off 的灰（圖表格線那個中性灰；TRACK 偏米色，看起來像還沒填滿）。寫死 background 在 style 裡的話樣式檔蓋不掉。 @param {number} assets @param {number} liabilities */
function shareHtml(assets, liabilities) {
  if (!(assets > 0)) return '';
  const debt = liabilities / assets * 100, own = Math.max(0, 100 - debt);
  return `<div class="ov-share" style="--seg-off:${GRID}"><span class="pos">${whole(own)}</span><i aria-hidden="true"><b class="own" style="--seg:${POS};flex:${own.toFixed(1)}"></b><b class="debt" style="--seg:${NEG};flex:${Math.min(100, debt).toFixed(1)}"></b></i><span class="neg">${debt > 100 ? whole(debt) : `${100 - Math.round(own)}%`}</span></div>`;
}

/** 總資產、淨資產與總負債兩張卡；資產配置頁也用。後面要寫報價是哪一天的時候，日期寫短的：視窗 1024 寬時，長的會超出卡片。 @param {Pick<Summary, 'assets'|'liabilities'|'netWorth'|'today'|'quoted'>} s @param {Deps} deps */
export const worthHtml = ({ assets, liabilities, netWorth, today, quoted = '' }, { wan }) => `<section class="ov-card ov-hit"><h2 class="ov-lab">${term('assets', '總資產')}</h2><p class="ov-v">${big(wan(assets))}</p><p class="ov-sub">${quoted ? `${literalDay(today, new Date())}・${quoted}` : `${today.slice(0, 4)}/${upcomingDateLabel(today)}`}</p></section>
      <section class="ov-card ov-split">
        <div class="ov-hit"><h2 class="ov-lab">${term('net', '淨資產')}</h2><p class="ov-v${netWorth < 0 ? ' neg' : ''}">${big(wan(netWorth))}</p></div>
        <div class="ov-hit"><h2 class="ov-lab">${term('debt', '總負債')}</h2><p class="ov-v">${big(wan(liabilities))}</p></div>
        ${shareHtml(assets, liabilities)}
      </section>`;

/** @param {Summary} s @param {Deps} deps */
export function overviewTopHtml(s, deps) {
  const { wan, icon } = deps, { ib } = s, { cash, living, broker, flow } = s.overview, months = livingMonths(s.overview), plain = hasPlainFlow(s.overview);
  const lev = !ib.hasLoan ? 1 : ib.equityWiped || ib.leverage === null ? Infinity : ib.leverage, alarm = s.reminders.some(r => r.key === 'ib-leverage' && r.level !== 'info'), day = loanDay(broker.basis);
  return `<div class="ov-top">
      ${worthHtml(s, deps)}
      <section class="ov-card ov-hit"><h2 class="ov-lab">${term('change', '本月淨資產變動')}</h2>${changeHtml(s.change, deps)}</section>
    </div>
    <section class="ov-card ov-three">
      <div class="ov-hit"><div>${head('lucide-wallet', term('cash', '現金餘額'), icon)}<p class="ov-v mid">${big(wan(cash.total))}</p><p class="ov-sub">${term('months', `可支應生活：<b${months !== null && months < living.goal ? ' class="neg"' : ''}>${months === null ? '—' : monthsLabel(Math.floor(months))}</b>`)}</p></div>
        ${fundBadge(months, living.goal)}</div>
      <div class="ov-hit"><div>${head('seesaw', term('leverage', '融資槓桿'), icon)}<p class="ov-v mid${lev === Infinity || !ib.hasLoan ? ' words' : ''}${lev > broker.cap ? ' neg' : ''}">${!ib.hasLoan ? '無融資' : lev === Infinity ? '淨值為負' : `${lev.toFixed(2)}×`}</p><p class="ov-sub${alarm ? ' neg' : ''}">${lev === Infinity ? '借款比股票還多，請確認 IBKR' : alarm ? leverageNote(s.reminders, ib.mcDist) : ib.hasLoan && day ? `借款是 ${day} 同步的` : `自訂上限：<b>${broker.cap.toFixed(2)}×</b>`}</p></div>
        ${gauge(lev, broker.cap)}</div>
      <div class="ov-hit"><div>${head('in-out', term('flow', '前月現金流'), icon)}${plain
    ? `<p class="ov-v mid ${flow.net < 0 ? 'neg' : 'pos'}">${big(signed(flow.net, wan))}</p>` : `<p class="ov-v mid words">${flow.items.length ? '沒有平常收支' : '尚未記帳'}</p>`}
        <p class="ov-sub">${dashboardMonthLabel(flow.month)}</p></div>${plain ? bars(flow.income, flow.expense, wan) : ''}</div>
    </section>`;
}

/** 底下那一列：投資組合幾檔（點了看是哪幾檔）、未實現損益。原本下面那排「投資組合總值」不看資料一律放，
 * 這一列接手之後也不看檔數、不看總資產（0 檔、市值是零都照放），才不會有哪一種資料狀態把數字弄丟。
 * @param {Summary['ib']|undefined} ib @param {Deps['wan']} wan */
const holdingsFoot = (ib, wan) => ib ? `<div class="ov-foot">${term('holdings', `投資組合 <b>${ib.count}</b> 檔`)}<span>未實現損益 <b class="${ib.totalPnl < 0 ? 'neg' : 'pos'}">${big(signed(ib.totalPnl, wan))}</b></span></div>` : '';

/** @param {Summary['overview']['classes']} classes @param {number} assets @param {Deps} deps @param {Summary['ib']} [ib] */
export function allocationHtml(classes, assets, { wan, icon }, ib) {
  // 金額大的排上面，圓環從十二點鐘順時鐘也照這個順序；一樣多的照原本的類別順序（sort 是穩定的），沒有金額的排最後
  classes = [...classes].sort((a, b) => (b.value > 0 ? b.value : 0) - (a.value > 0 ? a.value : 0));
  const title = `<div class="ov-line">${head('pie', term('alloc', '資產配置'), icon)}<span class="ov-note">按總資產計算</span></div>`;
  if (!(assets > 0)) return `<section class="ov-card ov-alloc">${title}<p class="ov-empty">還沒有資產資料。</p>${holdingsFoot(ib, wan)}</section>`;
  const part = shares(classes.map(each => each.value), assets);
  const rows = classes.map(({ name, value }, i) => value > 0
    ? `<li data-c="${name}" data-v="${wan(value).replace(/ 萬$/, '')}" style="--c:${colorOf(name)}"><i></i><b>${name}</b><span>${wan(value)}</span><span>${part[i]}%</span></li>`
    : `<li class="none"><i></i><b>${name}</b><span>—</span><span>—</span></li>`).join('');
  return `<section class="ov-card ov-alloc">${title}
      <div class="ov-alloc-body">${ring(classes.map(({ name, value }) => ({ name, value, color: colorOf(name) })), assets, { r: 62, w: 17, gap: classes.filter(each => each.value > 0).length > 1 ? 2 : 0 }, `<span>總資產</span><b>${wan(assets).replace(' 萬', '')}</b><span>萬元</span>`)}<ul>${rows}</ul></div>${holdingsFoot(ib, wan)}</section>`;
}
