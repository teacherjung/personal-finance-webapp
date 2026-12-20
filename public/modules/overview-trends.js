// @ts-check
// 總覽的兩張走勢圖：淨資產、日常收支。前面都是純字串、零 DOM；最後的 mountTrends 才把滑過、點選、選單接到畫面上。
// 數字照 /api/summary 給的畫，收支不在這裡重算。wan、icon 由呼叫端注入（鐵則 2）；插進畫面的文字只有月份與金額，沒有使用者打的字。

import { dashboardCashflowSeries, dashboardMonthLabel, dashboardNetWorthChange, dashboardSnapshotSeries } from './dashboard-forest.js';
import { big, signed } from './overview-cards.js';
import { FILL_BAD, FILL_GOOD, LINE_NET } from './theme.js';

/** @typedef {'worth'|'flow'} Kind */
/** line＝折線的值（淨資產或淨現金流），null 是那個月沒有資料。 @typedef {{ month: string, line: number|null, amount?: number|null, pct?: number|null, bars?: [number, number], open?: boolean }} Row */
/** @typedef {{ wan: (n: number) => string, icon: (name: string, size?: number) => string }} Deps */

/** 頭尾沒有資料的月份不畫；中間缺的留著位置。 @param {Row[]} rows @returns {Row[]} */
function trim(rows) {
  const filled = rows.flatMap((row, i) => row.line === null ? [] : [i]);
  return filled.length ? rows.slice(filled[0], filled[filled.length - 1] + 1) : [];
}

/** 較上月只比緊鄰的上個月，口徑跟上面「本月淨資產變動」同一支函式。 @param {any[]} snapshots @param {string} now */
export function worthRows(snapshots, now) {
  return trim(dashboardSnapshotSeries(snapshots, now).map(({ month, netWorth }) => {
    const { amount, pct } = dashboardNetWorthChange(snapshots, month);
    return { month, line: netWorth, amount, pct };
  }));
}

/** @param {any[]} history @param {string} now 這個月：還沒過完，只有一部分的收支 */
export function flowRows(history, now) {
  return trim(dashboardCashflowSeries(history, now).map(({ month, income, expense, net }) => (
    { month, line: net, bars: [income ?? 0, expense ?? 0], open: month === now })));
}

/** 一開始停在哪個月：最新一個過完的月份；只有這個月的話就是它。 @param {Row[]} rows */
export function startAt(rows) {
  const filled = rows.flatMap((row, i) => row.line === null ? [] : [i]), done = filled.filter(i => !rows[i].open);
  return (done.length ? done : filled).slice(-1)[0] ?? -1;
}

/** 直軸的刻度：一定含 0，最多五條。 @param {number[]} values @returns {number[]} */
export function axisTicks(values) {
  const lo = Math.min(0, ...values), hi = Math.max(0, ...values) || (lo < 0 ? 0 : 10000);
  const base = 10 ** Math.floor(Math.log10((hi - lo) / 4));
  const spans = (/** @type {number} */ step) => Math.ceil(hi / step) - Math.floor(lo / step);
  const step = [1, 2, 2.5, 5, 10, 20].map(n => n * base).find(each => spans(each) <= 4) ?? 50 * base;
  return Array.from({ length: spans(step) + 1 }, (_, i) => (Math.floor(lo / step) + i) * step);
}

const minus = (/** @type {number} */ n, /** @type {string} */ text) => `${n < 0 ? '−' : ''}${text}`;
const tickText = (/** @type {number} */ n) => minus(n, (Math.abs(n) / 10000).toLocaleString('en-US', { maximumFractionDigits: 4 }));
const tone = (/** @type {number} */ n) => n < 0 ? 'neg' : n > 0 ? 'pos' : '';
/** @param {number} pct */
function pctText(pct) {
  const text = Math.abs(pct).toFixed(1);
  return text === '0.0' ? '0.0%' : `${pct > 0 ? '+' : '−'}${text}%`;
}

/** 柱子：只有離零線遠的那一頭是圓角；負的往下長。 @param {number} x @param {number} w @param {number} zero @param {number} y */
function barPath(x, w, zero, y) {
  const tall = Math.abs(zero - y), r = Math.min(2.2, w * .37, tall / 2), s = y < zero ? -1 : 1;
  return tall < .1 ? '' : `M${n1(x)} ${n1(zero)}V${n1(y - s * r)}q0 ${n1(s * r)} ${n1(r)} ${n1(s * r)}h${n1(w - 2 * r)}q${n1(r)} 0 ${n1(r)} ${n1(-s * r)}V${n1(zero)}Z`;
}
const n1 = (/** @type {number} */ v) => Number(v.toFixed(1));

/**
 * 一張圖。每個月佔一欄，欄寬照月數平分；寬度由呼叫端量，u 是總覽的放大倍率（public/overview.css 的 --u）。
 * @param {Kind} kind @param {Row[]} rows @param {number} active @param {number} width @param {number} u
 * @returns {{ svg: string, centres: (number|null)[] }} centres＝每個月的橫向位置，沒有資料的月份是 null（滑不到）
 */
export function trendSvg(kind, rows, active, width, u) {
  const flow = kind === 'flow', font = Math.max(11.5, 11.4 * u), first = rows[0].month, last = rows[rows.length - 1].month, years = first.slice(0, 4) !== last.slice(0, 4);
  const ticks = axisTicks(rows.flatMap(row => row.line === null ? [] : [row.line, ...(row.bars ?? [])]));
  const height = Math.round(Math.min(270, Math.max(200, width * .44))), top = 14 * u, bottom = height - font * (years ? 3.5 : 2.4);
  const left = Math.max(...ticks.map(n => tickText(n).length)) * font * .6 + 9 * u, right = width - 3;
  const span = (right - left) / rows.length, at = (/** @type {number} */ i) => left + span * (i + .5);
  const lowest = ticks[0], highest = ticks[ticks.length - 1], y = (/** @type {number} */ v) => bottom - (v - lowest) / (highest - lowest) * (bottom - top);
  const dots = rows.map((row, i) => row.line === null ? null : { x: at(i), y: y(row.line) }), focus = dots[active], out = [];
  const text = (/** @type {number} */ x, /** @type {number} */ ty, /** @type {string} */ body, /** @type {string} */ cls = '', size = font) => `<text x="${n1(x)}" y="${n1(ty)}" font-size="${n1(size)}"${cls ? ` class="${cls}"` : ''}>${body}</text>`;

  if (flow) { const w = Math.min(span - 2, 42 * u); out.push(`<rect class="on" x="${n1(at(active) - w / 2)}" y="${n1(top - 5)}" width="${n1(w)}" height="${n1(bottom - top + 10)}" rx="5"/>`); }
  for (const n of ticks) out.push(`<path class="${n ? 'grid' : 'base'}" d="M${n1(left)} ${n1(y(n))}H${n1(right)}"/>`, text(left - 7 * u, y(n) + font * .35, tickText(n), n ? 'tick' : 'tick zero'));

  if (flow) {
    const w = Math.min(15 * u, (span - 5) * .385);
    rows.forEach((row, i) => {
      const [income, expense] = row.bars ?? [0, 0];
      out.push(`<g${row.open ? ' class="open"' : ''}><path fill="${FILL_GOOD}" d="${barPath(at(i) - w - 1, w, y(0), y(income))}"/><path fill="${FILL_BAD}" d="${barPath(at(i) + 1, w, y(0), y(expense))}"/></g>`);
    });
  }
  // 中間缺月就斷開：接起來會像是那幾個月也有資料
  /** @type {number[][]} */
  const runs = [];
  dots.forEach((dot, i) => { if (dot) { if (i && dots[i - 1]) runs[runs.length - 1].push(i); else runs.push([i]); } });
  const line = (/** @type {number[]} */ run) => `M${run.map(i => `${n1(dots[i]?.x ?? 0)} ${n1(dots[i]?.y ?? 0)}`).join('L')}`;
  if (!flow) {
    out.push('<defs><linearGradient id="ovTrendWash" x1="0" x2="0" y1="0" y2="1"><stop offset="0" class="wash"/><stop offset="1" class="wash end"/></linearGradient></defs>');
    for (const run of runs) if (run.length > 1) out.push(`<path fill="url(#ovTrendWash)" d="${line(run)}V${n1(y(0))}H${n1(at(run[0]))}Z"/>`);
    if (focus) out.push(`<path class="drop" d="M${n1(focus.x)} ${n1(focus.y)}V${n1(bottom)}"/>`);
  }
  for (const run of runs) {
    const tail = rows[run[run.length - 1]].open ? run.slice(-2) : [], solid = tail.length ? run.slice(0, -1) : run;   // 還沒過完的那一段用虛線
    if (solid.length > 1) out.push(`<path class="line" d="${line(solid)}"/>`);
    if (tail.length > 1) out.push(`<path class="line open" d="${line(tail)}"/>`);
  }
  dots.forEach((dot, i) => { if (dot) out.push(`${i === active ? `<circle class="halo" cx="${n1(dot.x)}" cy="${n1(dot.y)}" r="${n1(8 * u)}"/>` : ''}<circle class="${i === active ? 'dot on' : 'dot'}" cx="${n1(dot.x)}" cy="${n1(dot.y)}" r="${n1((i === active ? 4.7 : 3.1) * u)}"/>`); });

  // 放不下全部月份時，先留選到的、一月，其餘從頭數，會碰到的就跳過
  const need = font * 2.6, newYear = rows.findIndex(row => row.month.endsWith('-01'));
  /** @type {number[]} */
  const shownAt = [];
  for (const i of [active, newYear, ...rows.keys()]) if (i >= 0 && !shownAt.some(j => Math.abs(i - j) * span < need)) shownAt.push(i);
  const chip = { w: font * 2.8, h: font * 1.65, y: bottom + font * .7 }, put = (/** @type {number} */ x) => Math.min(width - chip.w / 2, Math.max(chip.w / 2, x));
  for (const i of shownAt) {
    if (i === active) out.push(`<rect class="chip" x="${n1(put(at(i)) - chip.w / 2)}" y="${n1(chip.y)}" width="${n1(chip.w)}" height="${n1(chip.h)}" rx="4"/>`);
    out.push(text(put(at(i)), chip.y + font * 1.18, `${Number(rows[i].month.slice(5))}月`, i === active ? 'month on' : dots[i] ? 'month' : 'month none'));
  }
  if (years) for (const i of newYear > 0 && newYear * span < font * 3 ? [newYear] : [0, newYear]) out.push(text(put(at(i)), height - font * .25, rows[i].month.slice(0, 4), 'month', font * .88));

  const name = flow ? '日常收支走勢' : '淨資產走勢', range = first === last ? dashboardMonthLabel(first) : `${dashboardMonthLabel(first)}到 ${dashboardMonthLabel(last)}`;
  return { svg: `<svg width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" role="img" aria-label="${name}，${range}">${out.join('')}</svg>`, centres: dots.map(dot => dot && dot.x) };
}

/** 選到那個月的三個數字：名稱、字、顏色、圖例記號。 @param {Kind} kind @param {Row} row @param {Deps} deps @returns {{ name: string, text: string, tone: string, mark?: string }[]} */
function figures(kind, row, { wan }) {
  const month = `${Number(row.month.slice(5))} 月`, line = row.line ?? 0, [income, expense] = row.bars ?? [0, 0], { amount = null, pct = null } = row;
  return kind === 'flow' ? [
    { name: `${month}淨現金流`, text: signed(line, wan), tone: tone(line), mark: '<i class="line" aria-hidden="true"></i>' },
    { name: '收入', text: wan(income), tone: 'pos', mark: `<i style="background:${FILL_GOOD}" aria-hidden="true"></i>` },
    { name: '支出', text: wan(expense), tone: 'neg', mark: `<i style="background:${FILL_BAD}" aria-hidden="true"></i>` },
  ] : [
    { name: `${month}淨資產`, text: wan(line), tone: '', mark: '<i class="line" aria-hidden="true"></i>' },
    { name: '較上月', text: amount === null ? '—' : signed(amount, wan), tone: amount === null ? 'none' : tone(amount) },
    { name: '月增率', text: pct === null ? '—' : pctText(pct), tone: pct === null ? 'none' : tone(pct) },
  ];
}

/** @param {Kind} kind @param {Row} row @param {Deps} deps */
export const statsHtml = (kind, row, deps) => figures(kind, row, deps).map(({ name, text, tone: cls, mark = '' }) => `<div><p class="ov-lab">${mark}${name}</p><p class="ov-v${cls ? ` ${cls}` : ''}">${big(text)}</p></div>`).join('');

const CARDS = /** @type {const} */ ([
  ['worth', '淨資產走勢', 'growth', 'calendar', '近 12 個月尚無淨資產快照；記錄後，這裡會顯示每月走勢。'],
  ['flow', '日常收支走勢', 'cycle', 'receipt', '近 12 個月尚無銀行收支紀錄；有資料後，這裡會顯示每月收入、支出與淨現金流。'],
]);

/** 兩張卡的骨架；圖與數字由 mountTrends 填。 @param {Record<Kind, Row[]>} data @param {number} oneOffCount @param {Deps} deps */
export function trendsHtml(data, oneOffCount, { icon }) {
  const cards = CARDS.map(([kind, title, titleIcon, noteIcon, none]) => {
    const rows = data[kind], note = kind === 'worth' ? '每月快照' : `銀行收支帳本${oneOffCount > 0 ? `・不含一次性 ${oneOffCount} 筆` : ''}`;
    const options = rows.map((row, i) => row.line === null ? '' : `<option value="${i}">${dashboardMonthLabel(row.month)}${row.open ? '（還沒結束）' : ''}</option>`).join('');
    return `<section class="ov-card ov-trend" data-trend="${kind}"${kind === 'flow' ? ` style="--trend:${LINE_NET}"` : ''} aria-label="${title}">
      <div class="ov-line"><h2 class="ov-h">${icon(titleIcon, 21)}${title}</h2>${rows.length ? `<select aria-label="選擇${title}的月份">${options}</select>` : ''}</div>
      ${rows.length ? '<div class="ov-trend-stats"></div><div class="ov-trend-plot"></div><p class="ov-trend-said" aria-live="polite"></p>' : `<p class="ov-empty">${none}</p>`}
      <div class="ov-line ov-trend-foot"><span>${icon(noteIcon, 16)}${note}</span><span>新台幣（萬元）</span></div>
    </section>`;
  }).join('');
  return `<div class="ov ov-trends-wrap"><div class="ov-board"><div class="ov-trends">${cards}</div></div></div>`;
}

/** 使用者自己固定過的月份；總覽就地重畫前先記下來，畫完還停在那裡。 @param {ParentNode} root @returns {Partial<Record<Kind, string>>} */
export const keptMonths = (root) => Object.fromEntries([...root.querySelectorAll('[data-trend][data-pinned]')].map(node => { const { trend, pinned } = /** @type {HTMLElement} */ (node).dataset; return [trend, pinned]; }));

/**
 * 兩張卡各管各的：pinned 是點了或選了的月份，active 是畫面上現在的月份（滑過時暫時換掉）。
 * @param {ParentNode} root @param {Record<Kind, Row[]>} data @param {Deps} deps @param {Partial<Record<Kind, string>>} [kept]
 */
export function mountTrends(root, data, deps, kept = {}) {
  for (const node of root.querySelectorAll('[data-trend]')) {
    const card = /** @type {HTMLElement} */ (node), kind = /** @type {Kind} */ (card.dataset.trend), rows = data[kind];
    if (!rows.length) continue;
    const find = (/** @type {string} */ sel) => /** @type {any} */ (card.querySelector(sel)), menu = find('select'), stats = find('.ov-trend-stats'), plot = find('.ov-trend-plot'), said = find('.ov-trend-said');
    const before = rows.findIndex(row => row.line !== null && row.month === kept[kind]);
    let pinned = before < 0 ? startAt(rows) : before, active = pinned, width = 0;
    if (before >= 0) card.dataset.pinned = rows[before].month;
    /** @type {(number|null)[]} */
    let centres = [];

    const draw = () => {
      width = plot.clientWidth;
      if (!width) return;
      const board = plot.closest('.ov-board').clientWidth;
      const drawn = trendSvg(kind, rows, active, width, Math.min(1.32, Math.max(.8, board / 960)));   // 跟 public/overview.css 的 --u 同一條算式
      centres = drawn.centres;
      plot.innerHTML = drawn.svg;
    };
    const show = (/** @type {number} */ i) => { active = i; menu.value = String(i); stats.innerHTML = statsHtml(kind, rows[i], deps); draw(); };
    const pin = (/** @type {number} */ i) => {
      pinned = i; card.dataset.pinned = rows[i].month;   // 正在預覽的就是這個月時也要記
      if (i !== active) show(i);
      said.textContent = `${dashboardMonthLabel(rows[i].month)}：${figures(kind, rows[i], deps).map(({ name, text }) => `${name} ${text === '—' ? '沒有資料可比' : text}`).join('，')}`;   // 滑過時不唸，固定了才唸
    };
    const near = (/** @type {MouseEvent} */ e) => {
      const x = e.clientX - plot.getBoundingClientRect().left, far = centres.map(centre => centre === null ? Infinity : Math.abs(centre - x));
      return far.indexOf(Math.min(...far));
    };
    menu.onchange = () => pin(Number(menu.value));
    plot.onpointermove = (/** @type {PointerEvent} */ e) => { if (e.pointerType === 'mouse') { const i = near(e); if (i !== active) show(i); } };
    plot.onpointerleave = () => { if (active !== pinned) show(pinned); };
    plot.onclick = (/** @type {MouseEvent} */ e) => pin(near(e));
    const onResize = () => {
      if (!plot.isConnected) window.removeEventListener('resize', onResize);   // 總覽重畫或換頁之後，舊的這張不用再管
      else if (plot.clientWidth !== width) draw();
    };
    window.addEventListener('resize', onResize);
    show(active);
  }
}
