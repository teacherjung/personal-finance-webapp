// @ts-check
// 總覽的兩張走勢圖：淨資產、日常收支。前面都是純字串、零 DOM；最後的 mountTrends 才把滑過、點選、選單、時間區間接到畫面上。
// 數字照 /api/summary 與 /api/dailyValues 給的畫，收支不在這裡重算。wan、icon 由呼叫端注入（鐵則 2）；插進畫面的文字只有月份與金額，沒有使用者打的字。

import { dashboardCashflowSeries, dashboardMonthLabel, dashboardNetWorthChange, dashboardSnapshotSeries, isDashboardDate, isDashboardMonth } from './dashboard-forest.js';
import { changeOf } from './money-math.js';
import { big, signed } from './overview-cards.js';
import { FILL_BAD, FILL_GOOD, LINE_NET } from './theme.js';

/** @typedef {'worth'|'flow'} Kind */
/**
 * 一個月或一天一列。line＝折線的值（淨資產或淨現金流），null 是那個月沒有資料。
 * 有 date 就是一天一列：amount、pct 跟 from 那一天（這段期間的第一筆）比；沒有 date 的跟上個月比。
 * @typedef {{ month: string, date?: string, from?: string, line: number|null, amount?: number|null, pct?: number|null, bars?: [number, number], open?: boolean }} Row
 */
/** 時間區間 → 那段期間的列；daily＝用每天的紀錄，rows 是 null＝每天的紀錄讀不到（跟「沒有紀錄」的 [] 分開）。 @typedef {Record<string, { daily: boolean, rows: Row[]|null }>} Ranges */
/** 使用者動過的時間區間與固定的月份或日子。 @typedef {{ range?: string, pinned?: string }} Kept */
/** @typedef {{ wan: (n: number) => string, icon: (name: string, size?: number) => string }} Deps */

/** 頭尾沒有資料的月份不畫；中間缺的留著位置。 @param {Row[]} rows @returns {Row[]} */
function trim(rows) {
  const filled = rows.flatMap((row, i) => row.line === null ? [] : [i]);
  return filled.length ? rows.slice(filled[0], filled[filled.length - 1] + 1) : [];
}

/** 較上月只比緊鄰的上個月，口徑跟上面「本月淨資產變動」同一支函式。 @param {any[]} snapshots @param {string} now @param {number} [months] */
export function worthRows(snapshots, now, months = 12) {
  return trim(dashboardSnapshotSeries(snapshots, now, months).map(({ month, netWorth }) => {
    const { amount, pct } = dashboardNetWorthChange(snapshots, month);
    return { month, line: netWorth, amount, pct };
  }));
}

const RANGES = /** @type {const} */ ([['1w', '1週'], ['mtd', '本月'], ['1m', '1個月'], ['3m', '3個月'], ['ytd', '今年'], ['1y', '1年'], ['all', '全部']]);
const FIRST_RANGE = '1y';
const MONTHLY = '每月紀錄・那個月最後記下的數字', DAILY = '每日紀錄・沒開 App 的日子沒有';
const iso = (/** @type {number} */ y, /** @type {number} */ m, /** @type {number} */ d) => new Date(Date.UTC(y, m, d)).toISOString().slice(0, 10);
const dayNo = (/** @type {string} */ date) => Date.parse(date) / 86400000;
const shortDay = (/** @type {string} */ date) => `${Number(date.slice(5, 7))}/${Number(date.slice(8, 10))}`;

const list = (/** @type {any} */ value) => /** @type {any[]} */ (Array.isArray(value) ? value : []);

/** 從哪一天算起。本月、今年從上一期的最後一天算，第一天的變動才看得到（第一筆用哪一列見 worthRanges）；上個月沒有這一號就用月底。 @param {string} range @param {string} today @returns {string|undefined} */
export function rangeStart(range, today) {
  const [y, m, d] = today.split('-').map(Number), back = (/** @type {number} */ n) => iso(y, m - 1 - n, Math.min(d, new Date(Date.UTC(y, m - n, 0)).getUTCDate()));
  return new Map([['1w', iso(y, m - 1, d - 7)], ['mtd', iso(y, m - 1, 0)], ['1m', back(1)], ['3m', back(3)], ['ytd', iso(y - 1, 11, 31)]]).get(range);
}

/** 一天一列，跟這段期間的第一筆比。每天的紀錄只記到元，跟它比的時候，差不到一元的是取整數差出來的，不是多了或少了：不收掉，沒動過的日子會寫「+0.0 萬」「−0.0 萬」。
 * exact＝每月的那一筆、今天現在的淨資產：這兩種互比就照實寫，今天那一點才會跟上面的「本月淨資產變動」一樣。 @param {any[]} days @returns {Row[]} */
function dayRows(days) {
  const rows = [...days].sort((a, b) => a.date < b.date ? -1 : 1), [first] = rows;
  return rows.map(({ date, netWorth, exact }, i) => {
    const base = first.netWorth, moved = changeOf(netWorth, base), amount = i ? (Math.abs(moved) < 1 && !(exact && first.exact) ? 0 : moved) : null;
    return { month: date.slice(0, 7), date, from: first.date, line: netWorth, amount, pct: amount === null || !base ? null : amount / Math.abs(base) * 100 };
  });
}

/**
 * 三個月以內看每天，再長就看每月（一年份的每天擠在這張卡裡點不準）。
 * 今天那一點用總覽上面的淨資產：開 App 時總覽比「記下今天」早畫好，讀到的可能還是今天稍早的數字。
 * @param {{ snapshots: any[], netWorth: number }} summary @param {any[]|null} daily null＝讀不到 @param {string} now @param {string} today @returns {Ranges}
 */
export function worthRanges({ snapshots, netWorth }, daily, now, today) {
  const days = new Map(list(daily).filter(row => isDashboardDate(row?.date) && Number.isFinite(row.netWorth)).map(row => [row.date, row]));   // 一天只留一筆：匯入的備份可能重複
  const live = days.size ? [...days.set(today, { date: today, netWorth, exact: true }).values()] : [];
  const first = list(snapshots).map(row => row?.month).filter(isDashboardMonth).sort()[0] ?? now;
  const all = (Number(now.slice(0, 4)) - Number(first.slice(0, 4))) * 12 + Number(now.slice(5)) - Number(first.slice(5)) + 1;
  return Object.fromEntries(RANGES.map(([range]) => {
    const start = rangeStart(range, today);
    if (start && dayNo(today) - dayNo(start) <= 92) {
      const rows = live.filter(row => row.date >= start && row.date <= today), month = start.slice(0, 7);
      // 本月、今年的第一筆用上個月、去年 12 月的每月紀錄：上面「本月淨資產變動」比的就是上個月那一筆，每天的紀錄可能沒有那一天，或同一天記的是別的數字
      const [base] = range === 'mtd' || range === 'ytd' ? dashboardSnapshotSeries(snapshots, month, 1) : [];
      const from = rows.length && base?.date.startsWith(month) ? [{ ...base, exact: true }, ...rows.filter(row => row.date > start)] : rows;
      return [range, { daily: true, rows: daily === null ? null : dayRows(from) }];
    }
    return [range, { daily: false, rows: worthRows(snapshots, now, range === 'all' ? all : range === 'ytd' ? Number(now.slice(5)) : 12) }];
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

/**
 * 直軸的刻度，最多五條。平常一定含 0；zoom 是每天的走勢用的：從 0 開始的話線會是平的，所以只框住有資料的範圍，
 * 但至少留淨資產的 1%（最少一萬），免得幾百元的起伏看起來像大漲大跌。
 * @param {number[]} values @param {boolean} [zoom] @returns {number[]}
 */
export function axisTicks(values, zoom = false) {
  let lo = Math.min(...values), hi = Math.max(...values);
  if (zoom) { const spare = Math.max(10000, Math.abs(hi) * .01) - (hi - lo); if (spare > 0) { lo -= spare / 2; hi += spare / 2; } }
  else { lo = Math.min(0, lo); hi = Math.max(0, hi) || (lo < 0 ? 0 : 10000); }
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
 * 一張圖。每個月佔一欄，欄寬照月數平分；一天一列的照日期排，沒開 App 的日子直接連過去。寬度由呼叫端量，u 是總覽的放大倍率（public/overview.css 的 --u）。
 * @param {Kind} kind @param {Row[]} rows @param {number} active @param {number} width @param {number} u
 * @returns {{ svg: string, centres: (number|null)[] }} centres＝每個月的橫向位置，沒有資料的月份是 null（滑不到）
 */
export function trendSvg(kind, rows, active, width, u) {
  const flow = kind === 'flow', font = Math.max(11.5, 11.4 * u), first = rows[0].month, last = rows[rows.length - 1].month;
  const daily = rows[0].date !== undefined, day0 = daily ? dayNo(rows[0].date ?? '') : 0, days = daily ? dayNo(rows[rows.length - 1].date ?? '') - day0 : 0, years = !daily && first.slice(0, 4) !== last.slice(0, 4);
  const ticks = axisTicks(rows.flatMap(row => row.line === null ? [] : [row.line, ...(row.bars ?? [])]), daily);
  // 日常收支高一點：補上淨資產那張多出來的一排時間區間，兩張卡的底才會對齊（40 跟 public/overview.css 的 .ov-trend-ranges 同高）
  const height = Math.round(Math.min(270, Math.max(200, width * .44)) + (flow ? 40 * u : 0)), top = 14 * u, bottom = height - font * (years ? 3.5 : 2.4);
  const left = Math.max(...ticks.map(n => tickText(n).length)) * font * .6 + 9 * u, right = width - 3;
  const span = (right - left) / rows.length, edge = 8 * u, dayAt = (/** @type {number} */ n) => days ? left + edge + (right - left - 2 * edge) * n / days : (left + right) / 2;
  const at = (/** @type {number} */ i) => daily ? dayAt(dayNo(rows[i].date ?? '') - day0) : left + span * (i + .5);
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
    for (const run of runs) if (run.length > 1) out.push(`<path fill="url(#ovTrendWash)" d="${line(run)}V${n1(y(Math.min(highest, Math.max(lowest, 0))))}H${n1(at(run[0]))}Z"/>`);
    if (focus) out.push(`<path class="drop" d="M${n1(focus.x)} ${n1(focus.y)}V${n1(bottom)}"/>`);
  }
  for (const run of runs) {
    const tail = rows[run[run.length - 1]].open ? run.slice(-2) : [], solid = tail.length ? run.slice(0, -1) : run;   // 還沒過完的那一段用虛線
    if (solid.length > 1) out.push(`<path class="line" d="${line(solid)}"/>`);
    if (tail.length > 1) out.push(`<path class="line open" d="${line(tail)}"/>`);
  }
  const roomy = span >= 16 * u, lone = new Set(runs.flatMap(run => run.length === 1 ? run : []));   // 太密就只畫選到的點；落單的沒有線，一定要畫
  dots.forEach((dot, i) => { if (dot && (roomy || i === active || lone.has(i))) out.push(`${i === active ? `<circle class="halo" cx="${n1(dot.x)}" cy="${n1(dot.y)}" r="${n1(8 * u)}"/>` : ''}<circle class="${i === active ? 'dot on' : 'dot'}" cx="${n1(dot.x)}" cy="${n1(dot.y)}" r="${n1((i === active ? 4.7 : 3.1) * u)}"/>`); });

  const chip = { w: font * (daily ? 3.5 : 2.8), h: font * 1.65, y: bottom + font * .7 }, put = (/** @type {number} */ x) => Math.min(width - chip.w / 2, Math.max(chip.w / 2, x));
  const mark = (/** @type {number} */ x, /** @type {string} */ body, /** @type {string} */ cls) => {
    if (cls === 'month on') out.push(`<rect class="chip" x="${n1(put(x) - chip.w / 2)}" y="${n1(chip.y)}" width="${n1(chip.w)}" height="${n1(chip.h)}" rx="4"/>`);
    out.push(text(put(x), chip.y + font * 1.18, body, cls));
  };
  if (daily) {
    // 日期從最後一天往回標，間隔固定；會碰到選到的那一天就讓開
    const gap = [1, 2, 5, 7, 10, 14].find(n => dayAt(n) - dayAt(0) >= font * 4.2) ?? 30;
    for (let n = days; n >= 0; n -= gap) if (Math.abs(put(dayAt(n)) - put(at(active))) >= chip.w) mark(dayAt(n), shortDay(new Date((day0 + n) * 86400000).toISOString()), 'month');
    mark(at(active), shortDay(rows[active].date ?? ''), 'month on');
  } else {
    // 放不下全部月份時，先留選到的、一月，其餘從頭數，會碰到的就跳過
    const januaries = rows.flatMap((row, i) => row.month.endsWith('-01') ? [i] : []), spaced = (/** @type {number[]} */ list, /** @type {number} */ need) => {
      /** @type {number[]} */
      const kept = [];
      for (const i of list) if (!kept.some(j => Math.abs(put(at(i)) - put(at(j))) < need)) kept.push(i);   // 頭尾的字會往裡面推，要用推過的位置量
      return kept.sort((a, b) => a - b);
    };
    for (const i of spaced([active, ...januaries, ...rows.keys()], font * 2.6)) mark(at(i), `${Number(rows[i].month.slice(5))}月`, i === active ? 'month on' : dots[i] ? 'month' : 'month none');
    if (years) for (const i of spaced([...januaries, 0], font * 3)) out.push(text(put(at(i)), height - font * .25, rows[i].month.slice(0, 4), 'month', font * .88));
  }

  const name = flow ? '日常收支走勢' : '淨資產走勢', from = fullName(rows[0]), to = fullName(rows[rows.length - 1]), range = from === to ? from : `${from}到 ${to}`;
  return { svg: `<svg width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" role="img" aria-label="${name}，${range}">${out.join('')}</svg>`, centres: dots.map(dot => dot && dot.x) };
}

const fullName = (/** @type {Row} */ row) => `${dashboardMonthLabel(row.month)}${row.date ? ` ${Number(row.date.slice(8, 10))} 日` : ''}`;

/** 選到那個月（或那一天）的三個數字：名稱、字、顏色、圖例記號。 @param {Kind} kind @param {Row} row @param {Deps} deps @returns {{ name: string, text: string, tone: string, mark?: string }[]} */
function figures(kind, row, { wan }) {
  const month = row.date ? `${shortDay(row.date)} ` : `${Number(row.month.slice(5))} 月`, line = row.line ?? 0, [income, expense] = row.bars ?? [0, 0], { amount = null, pct = null } = row;
  return kind === 'flow' ? [
    { name: `${month}淨現金流`, text: signed(line, wan), tone: tone(line), mark: '<i class="line" aria-hidden="true"></i>' },
    { name: '收入', text: wan(income), tone: 'pos', mark: `<i style="background:${FILL_GOOD}" aria-hidden="true"></i>` },
    { name: '支出', text: wan(expense), tone: 'neg', mark: `<i style="background:${FILL_BAD}" aria-hidden="true"></i>` },
  ] : [
    { name: `${month}淨資產`, text: wan(line), tone: '', mark: '<i class="line" aria-hidden="true"></i>' },
    { name: row.from ? `較 ${shortDay(row.from)}` : '較上月', text: amount === null ? '—' : signed(amount, wan), tone: amount === null ? 'none' : tone(amount) },
    { name: row.from ? '增減率' : '月增率', text: pct === null ? '—' : pctText(pct), tone: pct === null ? 'none' : tone(pct) },
  ];
}

/** @param {Kind} kind @param {Row} row @param {Deps} deps */
export const statsHtml = (kind, row, deps) => figures(kind, row, deps).map(({ name, text, tone: cls, mark = '' }) => `<div><p class="ov-lab">${mark}${name}</p><p class="ov-v${cls ? ` ${cls}` : ''}">${big(text)}</p></div>`).join('');

const CARDS = /** @type {const} */ ([
  ['worth', '淨資產走勢', 'growth', 'calendar'],
  ['flow', '日常收支走勢', 'in-out', 'receipt'],
]);

/** 右上角的年月，跟手機選單的選項同一句。 @param {Row} row */
const whenText = (row) => `${fullName(row)}${row.open ? '（還沒結束）' : ''}`;

/** @param {Row[]} rows */
export const optionsHtml = (rows) => rows.map((row, i) => row.line === null ? '' : `<option value="${i}">${whenText(row)}</option>`).join('');

/** 兩張卡的骨架；圖、數字、右上角的年月由 mountTrends 填。年月有兩份，樣式只顯示一份：電腦版直接在圖上指，只要寫字；手機沒有滑鼠可以指，維持選單（C32）。 @param {{ worth: Ranges, flow: Row[] }} data @param {number} oneOffCount @param {Deps} deps */
export function trendsHtml(data, oneOffCount, { icon }) {
  const cards = CARDS.map(([kind, title, titleIcon, noteIcon]) => {
    const worth = kind === 'worth', filled = worth || data.flow.length > 0, note = worth ? MONTHLY : `銀行收支帳本${oneOffCount > 0 ? `・不含一次性 ${oneOffCount} 筆` : ''}`;
    const ranges = worth ? `<div class="ov-trend-ranges" role="group" aria-label="${title}的時間區間">${RANGES.map(([range, name]) => `<button type="button" data-range="${range}">${name}</button>`).join('')}</div>` : '';
    return `<section class="ov-card ov-trend" data-trend="${kind}"${worth ? '' : ` style="--trend:${LINE_NET}"`} aria-label="${title}">
      <div class="ov-line"><h2 class="ov-h">${icon(titleIcon, 21)}${title}</h2>${filled ? `<span class="ov-trend-when"></span><select aria-label="選擇${title}的${worth ? '月份或日期' : '月份'}"></select>` : ''}</div>
      ${filled ? `<div class="ov-trend-stats"></div><div class="ov-trend-plot"></div>${ranges}<p class="ov-trend-said" aria-live="polite"></p>` : '<p class="ov-empty">近 12 個月尚無銀行收支紀錄；有資料後，這裡會顯示每月收入、支出與淨現金流。</p>'}
      <div class="ov-line ov-trend-foot"><span>${icon(noteIcon, 16)}<span class="ov-trend-note">${note}</span></span><span>新台幣（萬元）</span></div>
    </section>`;
  }).join('');
  return `<div class="ov ov-trends-wrap"><div class="ov-board"><div class="ov-trends">${cards}</div></div></div>`;
}

/** 視窗變寬變窄時重畫。只留最新這一份總覽的：每重畫一次就多掛一個的話，舊的圖與資料都收不掉。 */
let onResize = () => {};

/**
 * 兩張卡各管各的：pinned 是點了或選了的月份（或日子），active 是畫面上現在的那一個（滑過時暫時換掉）。
 * @param {ParentNode} root @param {{ worth: Ranges, flow: Row[] }} data @param {Deps} deps
 * @param {Partial<Record<Kind, Kept>>} kept 使用者動過什麼就記在這裡；呼叫端留著同一份，重畫之後還停在那裡
 * @param {() => Promise<Ranges>} reread 每天的紀錄讀不到時，「再試一次」重讀
 */
export function mountTrends(root, data, deps, kept, reread) {
  window.removeEventListener('resize', onResize);
  /** @type {(() => void)[]} */
  const redraws = [];
  onResize = () => { for (const redraw of redraws) redraw(); };
  window.addEventListener('resize', onResize);
  for (const node of root.querySelectorAll('[data-trend]')) {
    const card = /** @type {HTMLElement} */ (node), kind = /** @type {Kind} */ (card.dataset.trend), worth = kind === 'worth';
    const find = (/** @type {string} */ sel) => /** @type {any} */ (card.querySelector(sel)), menu = find('select'), when = find('.ov-trend-when'), stats = find('.ov-trend-stats'), plot = find('.ov-trend-plot'), said = find('.ov-trend-said');
    if (!plot) continue;
    const buttons = /** @type {HTMLElement[]} */ ([...card.querySelectorAll('[data-range]')]), keyOf = (/** @type {Row} */ row) => row.date ?? row.month, mine = kept[kind] ??= {};
    /** @type {Row[]} */
    let rows = [];
    let pinned = -1, active = -1, width = 0;
    /** @type {(number|null)[]} */
    let centres = [];

    const draw = () => {
      width = plot.clientWidth;
      if (!width || !rows.length) return;
      const board = plot.closest('.ov-board').clientWidth;
      const drawn = trendSvg(kind, rows, active, width, Math.min(1.32, Math.max(.8, board / 960)));   // 跟 public/overview.css 的 --u 同一條算式
      centres = drawn.centres;
      plot.innerHTML = drawn.svg;
    };
    const show = (/** @type {number} */ i) => { active = i; menu.value = String(i); when.textContent = whenText(rows[i]); stats.innerHTML = statsHtml(kind, rows[i], deps); draw(); };
    const pin = (/** @type {number} */ i) => {
      pinned = i; mine.pinned = keyOf(rows[i]);   // 正在預覽的就是這一個時也要記
      if (i !== active) show(i);
      said.textContent = `${fullName(rows[i])}：${figures(kind, rows[i], deps).map(({ name, text }) => `${name} ${text === '—' ? '沒有資料可比' : text}`).join('，')}`;   // 滑過時不唸，固定了才唸
    };
    let asking = false;
    /** 重讀每天的紀錄。一次只送一個：等的時候換區間不會多送，舊的回應也就蓋不掉新的。 */
    const retry = async () => {
      if (asking) return;
      asking = true;
      find('.ov-trend-plot button').textContent = '讀取中…';
      data.worth = await reread();
      asking = false;
      const again = find('.ov-trend-plot button');
      if (!plot.isConnected || !again) return;   // 總覽重畫過，或已經換去看每月的：不用再畫
      const held = again === card.ownerDocument.activeElement;   // 使用者移到別處、或開了視窗，就不搶焦點
      open();
      said.textContent = find('.ov-trend-plot button') ? '還是讀不到每天的紀錄。' : '每天的紀錄讀到了。';
      if (held) (find('.ov-trend-plot button') ?? find('[aria-pressed="true"]')).focus();
    };
    /** 照 mine 畫：停在固定的那一個，沒有或已經不在這段期間就停在最新的那一筆。 */
    const open = () => {
      const range = mine.range ?? FIRST_RANGE, shown = worth ? data.worth[range] : { daily: false, rows: data.flow };
      rows = shown.rows ?? [];
      for (const button of buttons) button.setAttribute('aria-pressed', String(button.dataset.range === range));
      if (worth) find('.ov-trend-note').textContent = shown.daily ? DAILY : MONTHLY;
      const before = rows.findIndex(row => row.line !== null && keyOf(row) === mine.pinned);
      menu.innerHTML = optionsHtml(rows);
      menu.hidden = !rows.length;
      pinned = before < 0 ? startAt(rows) : before;
      if (rows.length) show(pinned);
      else { active = pinned; when.textContent = ''; stats.innerHTML = ''; plot.innerHTML = `<p class="ov-empty">${shown.rows ? '這段期間還沒有紀錄。' : '暫時讀不到每天的紀錄。<button type="button" class="btn-link">再試一次</button>'}</p>`; }
      const again = find('.ov-trend-plot button');
      if (again) { again.onclick = retry; if (asking) again.textContent = '讀取中…'; }
    };
    const near = (/** @type {MouseEvent} */ e) => {
      const x = e.clientX - plot.getBoundingClientRect().left, far = centres.map(centre => centre === null ? Infinity : Math.abs(centre - x));
      return far.indexOf(Math.min(...far));
    };
    for (const button of buttons) button.onclick = () => { mine.range = button.dataset.range; delete mine.pinned; open(); };
    menu.onchange = () => pin(Number(menu.value));
    plot.onpointermove = (/** @type {PointerEvent} */ e) => { if (rows.length && e.pointerType === 'mouse') { const i = near(e); if (i !== active) show(i); } };
    plot.onpointerleave = () => { if (active !== pinned) show(pinned); };
    plot.onclick = (/** @type {MouseEvent} */ e) => { if (rows.length) pin(near(e)); };
    redraws.push(() => { if (plot.clientWidth !== width) draw(); });
    open();
  }
}
