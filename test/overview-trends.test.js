// 總覽的兩張走勢圖（public/modules/overview-trends.js）：缺月、負數、單月、當月還沒過完，與滑過、點選、選單、時間區間。
// 守不到：真瀏覽器的排版、顏色與字寬（月份會不會疊在一起，這裡用字級估）；重畫後停在原來的月份在 test/overview-ui.test.js。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';
import { dashboardNetWorthChange, withThisMonth } from '../public/modules/dashboard-forest.js';
import { axisTicks, flowRows, mountTrends, optionsHtml, rangeStart, startAt, statsHtml, trendSvg, trendsHtml, worthRanges, worthRows } from '../public/modules/overview-trends.js';

const wan = n => { const w = Math.abs(n) / 10000; return `${n < 0 ? '−' : ''}${w >= 10 ? Math.round(w).toLocaleString('en-US') : w.toFixed(1)} 萬`; };
const deps = { wan, icon: name => `<svg class="ic" data-icon="${name}"></svg>` };
const snap = (month, n) => ({ month, date: `${month}-15`, netWorth: n * 10000 });
const flow = (month, income, expense) => ({ month, income: income * 10000, expense: expense * 10000, net: (income - expense) * 10000 });
const months = rows => rows.map(row => row.month);
const nodes = svg => new JSDOM(svg).window.document;
const texts = html => [...nodes(html).querySelectorAll('.ov-v')].map(n => [n.textContent, n.className.replace('ov-v', '').trim()]);
/** 每個月都有資料的 n 個月，最後一個月是 2026-03。 */
const run = n => Array.from({ length: n }, (_, i) => { const k = 2026 * 12 + 2 - (n - 1 - i); return `${Math.floor(k / 12)}-${String(k % 12 + 1).padStart(2, '0')}`; });

test('第一筆以前、最後一筆以後的月份不畫；中間缺的留著位置，折線在那裡斷開、也滑不到', () => {
  const rows = worthRows([snap('2026-02', 100), snap('2026-03', 110), snap('2026-06', 130), snap('2026-07', 120)], '2026-09');
  assert.deepEqual(months(rows), ['2026-02', '2026-03', '2026-04', '2026-05', '2026-06', '2026-07']);
  const { svg, centres } = trendSvg('worth', rows, 5, 500, 1), page = nodes(svg);
  assert.deepEqual(centres.map(x => x === null), [false, false, true, true, false, false]);
  assert.equal(page.querySelectorAll('path.line').length, 2, '缺月的兩邊要是兩段線');
  assert.equal(page.querySelectorAll('circle.dot').length, 4, '缺月不可以畫點');
  assert.equal(page.querySelectorAll('text.month.none').length, 2);
  assert.deepEqual(rows.filter(row => row.line !== null).map(row => [row.amount, row.pct === null ? null : Math.round(row.pct * 10) / 10]), [[null, null], [100000, 10], [null, null], [-100000, -7.7]], '較上月只比緊鄰的上個月');
  assert.deepEqual([...nodes(`<select>${optionsHtml(rows)}</select>`).querySelectorAll('option')].map(n => n.value), ['0', '1', '4', '5'], '選單也不列缺的月份');
  assert.deepEqual(worthRows([], '2026-09'), []);
  assert.deepEqual(flowRows([], '2026-09'), []);
});

test('一開始停在最新一個過完的月份；只有這個月的資料就停在這個月；淨資產停在最新的快照', () => {
  const history = [flow('2026-01', 5, 3), flow('2026-02', 5, 4), flow('2026-03', 0, 1)];
  assert.equal(startAt(flowRows(history, '2026-03')), 1);
  assert.equal(startAt(flowRows(history, '2026-04')), 2, '這個月還沒有收支時，上個月就是最新過完的');
  assert.equal(startAt(flowRows([flow('2026-03', 5, 1)], '2026-03')), 0);
  assert.equal(startAt(worthRows([snap('2026-02', 1), snap('2026-03', 2)], '2026-03')), 1);
  assert.equal(startAt([]), -1);
});

test('還沒過完的月份：選單寫「還沒結束」，柱子變淡、連到它的線是虛線；過完的不會', () => {
  const rows = flowRows([flow('2026-01', 5, 3), flow('2026-02', 5, 4), flow('2026-03', 0, 1)], '2026-03');
  const options = [...nodes(`<select>${optionsHtml(rows)}</select>`).querySelectorAll('option')].map(n => n.textContent);
  assert.deepEqual(options, ['2026 年 1 月', '2026 年 2 月', '2026 年 3 月（還沒結束）']);
  const page = nodes(trendSvg('flow', rows, 1, 500, 1).svg);
  assert.equal(page.querySelectorAll('g.open').length, 1);
  assert.equal(page.querySelectorAll('path.line.open').length, 1);
  const done = nodes(trendSvg('flow', flowRows([flow('2026-01', 5, 3), flow('2026-02', 5, 4)], '2026-03'), 1, 500, 1).svg);
  assert.equal(done.querySelectorAll('.open').length, 0);
});

test('刻度：含 0、最多五條、間隔相等，而且包得住每一個值', () => {
  for (const values of [[0], [0, 0], [5], [27770000], [-380000, 240000], [-12], [340000, -270000, 170000], [1, 99999999], [-1, -99999999], [70000, 90000]]) {
    const ticks = axisTicks(values), step = ticks[1] - ticks[0];
    assert.ok(ticks.length >= 2 && ticks.length <= 5, `${values}：${ticks}`);
    assert.ok(ticks.includes(0), `${values}：${ticks}`);
    assert.ok(ticks[0] <= Math.min(...values) && ticks.at(-1) >= Math.max(...values), `${values}：${ticks}`);
    assert.ok(ticks.every((t, i) => !i || Math.abs(t - ticks[i - 1] - step) < step / 1e6), `${values}：${ticks}`);
  }
  assert.deepEqual(axisTicks([27770000]), [0, 10000000, 20000000, 30000000]);
});

test('各種月數與正負都畫在圖裡面：單月、全零、負的收入與支出，座標都是數字', () => {
  const cases = [
    ['worth', worthRows([snap('2026-03', 1768)], '2026-03')], ['worth', worthRows([snap('2026-02', -38), snap('2026-03', 24)], '2026-03')], ['worth', worthRows([snap('2026-03', 0)], '2026-03')],
    ['flow', flowRows([flow('2026-03', 9, 3)], '2026-03')], ['flow', flowRows([flow('2026-02', 0, 0), flow('2026-03', 0, 0)], '2026-03')], ['flow', flowRows([flow('2026-02', -2, 5), flow('2026-03', 6, -14)], '2026-03')],
    ['flow', flowRows(run(12).map((m, i) => flow(m, i * 3, 40 - i * 7)), '2026-03')],
  ];
  for (const [kind, rows] of cases) for (const width of [280, 520]) {
    const { svg, centres } = trendSvg(kind, rows, rows.length - 1, width, 1), page = nodes(svg), height = Number(page.querySelector('svg').getAttribute('height'));
    assert.doesNotMatch(svg, /NaN|Infinity|undefined/, months(rows).join());
    assert.ok(centres.every(x => x > 0 && x < width));
    for (const dot of page.querySelectorAll('circle')) { const y = Number(dot.getAttribute('cy')); assert.ok(y > 0 && y < height, `${kind} ${width}：${y}`); }
  }
  const bars = [...nodes(trendSvg('flow', cases[5][1], 1, 520, 1).svg).querySelectorAll('g path')].map(n => n.getAttribute('d').match(/^M\S+ ([\d.]+)V([\d.]+)q0 ([-\d.]+)/).slice(1).map(Number));
  assert.deepEqual(bars.map(([zero, end]) => end > zero ? '往下' : '往上'), ['往下', '往上', '往上', '往下']);
  assert.ok(bars.every(([zero, end, round]) => round * (end - zero) > 0), '圓角要在離零線遠的那一頭，再往外才是柱子的頂');
});

test('月份標示：選到的一定在，放不下時隔著標、不會疊在一起；跨年標出年份，同一年就不標', () => {
  const rows = worthRows(run(12).map((m, i) => snap(m, 100 + i)), '2026-03');
  for (const width of [270, 330, 430, 520]) for (let active = 0; active < rows.length; active++) {
    const page = nodes(trendSvg('worth', rows, active, width, 1).svg), labels = [...page.querySelectorAll('text.month')].filter(n => n.textContent.endsWith('月')).map(n => [Number(n.getAttribute('x')), n.textContent]).sort((a, b) => a[0] - b[0]);
    assert.equal(page.querySelector('text.month.on').textContent, `${Number(rows[active].month.slice(5))}月`);
    assert.ok(labels.length >= 5, `${width}：只剩 ${labels.length} 個月份`);
    for (let i = 1; i < labels.length; i++) assert.ok(labels[i][0] - labels[i - 1][0] >= 28, `${width}、選 ${active}：${labels[i - 1][1]} 和 ${labels[i][1]} 疊在一起`);
  }
  const years = svg => [...nodes(svg).querySelectorAll('text.month')].map(n => n.textContent).filter(t => /^\d{4}$/.test(t));
  assert.deepEqual(years(trendSvg('worth', rows, 0, 520, 1).svg), ['2025', '2026']);
  assert.deepEqual(years(trendSvg('worth', rows.slice(-3), 0, 520, 1).svg), []);
});

test('三個數字：線是綠的，只有變少才紅；沒有上個月寫「—」，上個月是 0 只有月增率「—」', () => {
  const rows = worthRows([snap('2026-01', 0), snap('2026-02', 2277), snap('2026-03', 2177), snap('2026-05', -5), snap('2026-06', -4)], '2026-06'), at = month => texts(statsHtml('worth', rows.find(row => row.month === month), deps));
  assert.deepEqual(at('2026-03'), [['2,177萬', ''], ['−100萬', 'neg'], ['−4.4%', 'neg']]);
  assert.deepEqual(at('2026-01'), [['0.0萬', ''], ['—', 'none'], ['—', 'none']]);
  assert.deepEqual(at('2026-02'), [['2,277萬', ''], ['+2,277萬', 'pos'], ['—', 'none']]);
  assert.deepEqual(at('2026-05'), [['−5.0萬', ''], ['—', 'none'], ['—', 'none']]);
  assert.deepEqual(at('2026-06'), [['−4.0萬', ''], ['+1.0萬', 'pos'], ['+20.0%', 'pos']], '負的變少是變好');
  assert.equal(texts(statsHtml('worth', { month: '2026-03', line: 1, amount: -1, pct: -0.04 }, deps))[2][0], '0.0%', '四捨五入成 0 就不帶負號');
});

test('日常收支的淨現金流照正負用綠或紅，剛好打平不上色；收入綠、支出紅', () => {
  const at = (income, expense) => texts(statsHtml('flow', { month: '2026-03', line: (income - expense) * 10000, bars: [income * 10000, expense * 10000] }, deps));
  assert.deepEqual(at(17, 10), [['+7.0萬', 'pos'], ['17萬', 'pos'], ['10萬', 'neg']]);
  assert.deepEqual(at(7, 17), [['−10萬', 'neg'], ['7.0萬', 'pos'], ['17萬', 'neg']]);
  assert.deepEqual(at(7, 7)[0], ['0.0萬', '']);
});

const daily = list => list.map(([date, n]) => ({ date, netWorth: n * 10000 }));
/** 各區間的列；live＝總覽上面的淨資產（萬）。 */
const rangesOf = (snapshots, days, now, today, live) => worthRanges({ snapshots, netWorth: live * 10000 }, days, now, today);
const rowsOf = (...args) => Object.fromEntries(Object.entries(rangesOf(...args)).map(([range, { rows }]) => [range, rows]));
const RANGES = ['1w', 'mtd', '1m', '3m', 'ytd', '1y', 'all'];

test('時間區間從哪一天算起：本月、今年從上一期的最後一天算；上個月沒有那一號就用月底，跨年也對', () => {
  const at = today => ['1w', 'mtd', '1m', '3m', 'ytd'].map(range => rangeStart(range, today));
  assert.deepEqual(at('2026-03-31'), ['2026-03-24', '2026-02-28', '2026-02-28', '2025-12-31', '2025-12-31']);
  assert.deepEqual(at('2026-01-03'), ['2025-12-27', '2025-12-31', '2025-12-03', '2025-10-03', '2025-12-31']);
  assert.deepEqual([rangeStart('1y', '2026-03-31'), rangeStart('all', '2026-03-31')], [undefined, undefined]);
});

test('三個月以內用每天的紀錄，跟這段期間的第一筆比；再長用每月紀錄，「全部」不限 12 個月', () => {
  const list = run(15).map((m, i) => snap(m, 100 + i)), days = daily([['2026-03-20', 120], ['2025-11-01', 90], ['2026-03-18', 99], ['2026-02-25', 100], ['2026-03-13', 110], ['2026-03-21', 999]]);
  const ranges = rowsOf(list, days, '2026-03', '2026-03-20', 120), dates = range => ranges[range].map(row => row.date);
  assert.deepEqual(Object.keys(ranges), RANGES);
  assert.deepEqual(dates('1w'), ['2026-03-13', '2026-03-18', '2026-03-20'], '照日期排、頭一天算在內、今天以後的不算');
  assert.deepEqual(dates('1m'), ['2026-02-25', '2026-03-13', '2026-03-18', '2026-03-20']);
  assert.deepEqual(dates('mtd'), ['2026-02-15', ...dates('1w')], '本月從上個月的每月紀錄（2/15）算起');
  assert.deepEqual(dates('ytd'), ['2025-12-15', ...dates('1m')], '今年還沒超過三個月時也看每天');
  assert.deepEqual(ranges['1w'].map(row => [row.from, row.amount, row.pct === null ? null : Math.round(row.pct * 10) / 10]), [['2026-03-13', null, null], ['2026-03-13', -110000, -10], ['2026-03-13', 100000, 9.1]]);
  assert.deepEqual([months(ranges['1y']).length, months(ranges.all).length, ranges.all[0].month], [12, 15, '2025-01']);
  assert.deepEqual(Object.entries(rangesOf(list, days, '2026-06', '2026-06-20', 120)).filter(([, { daily: each }]) => each).map(([range]) => range), ['1w', 'mtd', '1m', '3m']);
  for (const month of ['', '---', '0000-xx', undefined]) assert.equal(rowsOf([{ month, netWorth: 1 }, ...list], days, '2026-03', '2026-03-20', 120).all.length, 15, `壞掉的列不影響「全部」從哪個月開始：${month}`);
  const rate = base => rowsOf([], daily([['2026-03-19', base]]), '2026-03', '2026-03-20', 5)['1w'][1].pct;
  assert.deepEqual([rate(0), rate(-10)], [null, 150], '第一筆是 0 就沒有增減率；從負的變正是變好');
  assert.deepEqual(months(rowsOf(list, days, '2026-06', '2026-06-20', 120).ytd), ['2026-01', '2026-02', '2026-03']);
  const bad = ['2026-03-99', '2026-03-1', '2026-03', '2026"<>', 20260319, undefined].map(date => ({ date, netWorth: 1 })), kept = rowsOf([], [{ date: '2026-03-18', netWorth: null }, null, ...bad, ...daily([['2026-03-19', 2], ['2026-03-19', 3]])], '2026-03', '2026-03-20', 4);
  for (const range of ['1w', '3m']) assert.deepEqual(kept[range].map(row => [row.date, row.line]), [['2026-03-19', 30000], ['2026-03-20', 40000]], '壞掉的列不算；同一天重複就用後面那一筆');
  assert.deepEqual(rowsOf([], bad, '2026-03', '2026-03-20', 4)['1w'], [], '只有壞掉的列，等於沒有紀錄');
});

test('本月、今年的第一筆用上個月、去年 12 月的每月紀錄（「本月淨資產變動」比的就是上個月那一筆）；那個月沒有記就從這段期間算起，不拿更早的月份；其他期間照天數', () => {
  const last = (date, n) => ({ ...snap(date.slice(0, 7), n), date }), rows = (range, snapshots, ...days) => rowsOf(snapshots, daily([...days, ['2026-03-13', 100]]), '2026-03', '2026-03-20', 120)[range].map(row => [row.date, row.line / 10000]);
  const now = [['2026-03-13', 100], ['2026-03-20', 120]];
  assert.deepEqual(rows('mtd', [last('2026-02-25', 77)], ['2026-02-25', 99], ['2026-02-03', 88]), [['2026-02-25', 77], ...now], '同一天每天的紀錄是別的數字：以每月的為準');
  assert.deepEqual(rows('mtd', [last('2026-02-25', 77)], ['2026-02-28', 99]), [['2026-02-25', 77], ...now], '第一筆只有一個');
  assert.deepEqual(rows('mtd', [last('2026-02-25', 77)]), [['2026-02-25', 77], ...now], '每天的紀錄沒有上個月也算得出來');
  assert.deepEqual(rows('ytd', [last('2025-12-05', 77), last('2026-02-25', 88)], ['2026-02-25', 99]), [['2025-12-05', 77], ['2026-02-25', 99], ...now]);
  for (const range of ['mtd', 'ytd']) assert.deepEqual(rows(range, [last('2025-11-30', 77), { month: '2025-12', netWorth: 770000 }, { month: '2026-02', netWorth: 770000 }]), now, `${range}：上一期沒有記、或不知道是哪一天，就不拿更早的月份來算`);
  for (const [range, early, start] of [['1w', '2026-03-12', '2026-03-13'], ['1m', '2026-02-19', '2026-02-20'], ['3m', '2025-12-19', '2025-12-20']]) {
    assert.deepEqual(rows(range, [last('2026-02-25', 77), last('2025-12-31', 77)], [early, 99]), now, range);
    if (range !== '1w') assert.deepEqual(rows(range, [last('2026-02-25', 77)], [start, 99])[0], [start, 99], range);
  }
  assert.deepEqual(rowsOf([last('2026-02-25', 77)], [], '2026-03', '2026-03-20', 120).mtd, [], '沒有每天的紀錄時，不可以只剩上個月那一點');
});

test('本月、今年：錢沒有動過就寫 0.0 萬，不帶加減號；上一期那一筆帶著算出來的尾數、每天的只記到元，都不算有動。差一元以上的照算', () => {
  for (const [was, now] of [[700_000.7 + 7_000.7, 707_001.4], [1_000.1 + 700.7, 1_700.8]]) {
    assert.notEqual(was, now, '前提：直接加會差一點點');
    const at = (/** @type {number[]} */ ...days) => worthRanges({ snapshots: [['2025-12', 31], ['2026-02', 28]].map(([month, day]) => ({ month, date: `${month}-${day}`, netWorth: was })), netWorth: now }, days.map((netWorth, i) => ({ date: `2026-03-1${i}`, netWorth })), '2026-03', '2026-03-20');
    for (const range of ['mtd', 'ytd']) {
      assert.deepEqual(at(Math.round(now))[range].rows?.slice(1).map(row => texts(statsHtml('worth', row, deps)).slice(1)), Array(2).fill([['0.0萬', ''], ['0.0%', '']]), `${range} ${now}`);
      assert.deepEqual(at(Math.round(now) + 7)[range].rows?.map(row => row.amount && Math.round(row.amount * 10) / 10), [null, Math.round((Math.round(now) + 7 - now) * 10) / 10, 0], `${range} ${now}`);
    }
  }
});

test('走勢圖「本月」的今天那一點，跟上面的「本月淨資產變動」同一個數字，差不到一元、差半分也一樣；跟每天那筆只記到元的比，不到一元才當成沒有動', () => {
  for (const [was, now, want] of [[10_000, 10_000.5, .5], [10_000, 10_000.005, .01], [20_000, 20_000.005, .01], [10_000.005, 10_000, -.01], [20_000.005, 20_000, -.01], [20_000.5, 20_000.5, 0], [10_000, 17_000.5, 7_000.5]]) {
    const snapshots = [{ month: '2026-02', date: '2026-02-28', netWorth: was }], days = ['2026-03-15', '2026-03-17'].map(date => ({ date, netWorth: Math.round(now) }));
    const card = dashboardNetWorthChange(withThisMonth(snapshots, { month: '2026-03', date: '2026-03-20', netWorth: now }), '2026-03').amount, { mtd, '1w': week } = worthRanges({ snapshots, netWorth: now }, days, '2026-03', '2026-03-20');
    const amounts = (/** @type {any} */ range) => range.rows.map((/** @type {any} */ row) => row.amount), day = Math.abs(Math.round(now) - was) < 1 ? 0 : want + (Math.round(now) - now);
    assert.deepEqual([card, amounts(mtd), amounts(week)], [want, [null, day, day, want], [null, 0, 0]], `${was} → ${now}`);
  }
});

test('今天那一點用總覽上面的淨資產，不用早先讀到的；沒有任何每天的紀錄就不無中生有；讀不到跟沒有紀錄分開', () => {
  const week = (days, today = '2026-03-20') => rowsOf([snap('2026-03', 5)], days, '2026-03', today, 200)['1w'];
  assert.deepEqual(week(daily([['2026-03-19', 90], ['2026-03-20', 100]])).map(row => row.line), [900000, 2000000]);
  assert.deepEqual(week(daily([['2026-03-19', 90]])).map(row => row.date), ['2026-03-19', '2026-03-20'], '今天還沒記也先畫');
  assert.deepEqual(week([]), []);
  assert.equal(week(null), null);
  assert.deepEqual(months(rowsOf([snap('2026-03', 5)], null, '2026-03', '2026-03-20', 200)['1y']), ['2026-03'], '每月的不受影響');
});

test('每天的走勢：照日期排（沒開 App 的日子直接連過去），直軸不從 0 開始但留一段，日期不會疊在一起', () => {
  const rows = rowsOf([], daily([['2026-03-13', 440], ['2026-03-14', 441]]), '2026-03', '2026-03-20', 440.5)['1w'];
  const { svg, centres } = trendSvg('worth', rows, 2, 440, 1), page = nodes(svg);
  assert.ok(Math.abs((centres[2] - centres[1]) / (centres[1] - centres[0]) - 6) < .01, '隔六天的要隔六格');
  assert.ok(centres[0] < 60 && centres[2] > 420 && centres[2] < 440, `畫滿整張圖的寬度：${centres}`);
  assert.equal(page.querySelectorAll('path.line').length, 1);
  assert.equal(page.querySelector('text.month.on').textContent, '3/20');
  const ticks = [...page.querySelectorAll('text.tick')].map(n => Number(n.textContent));
  assert.ok(ticks[0] > 400 && ticks.at(-1) - ticks[0] >= 4, `${ticks}`);
  for (const values of [[4400000], [4400000, 4400100], [-50000, 30000], [0, 0], [-4400000, -4390000]]) {
    const fit = axisTicks(values, true);
    assert.ok(fit.length >= 2 && fit.length <= 5 && fit[0] <= Math.min(...values) && fit.at(-1) >= Math.max(...values) && fit.at(-1) - fit[0] >= 10000, `${values}：${fit}`);
  }
  const long = rowsOf([], daily(Array.from({ length: 90 }, (_, i) => [new Date(Date.UTC(2025, 11, 21 + i)).toISOString().slice(0, 10), 400 + i])), '2026-03', '2026-03-20', 489)['3m'];
  for (const width of [270, 440, 560]) for (const active of [0, 1, 40, 88, 89]) {
    const drawn = nodes(trendSvg('worth', long, active, width, 1).svg), at = [...drawn.querySelectorAll('text.month')].map(n => Number(n.getAttribute('x'))).sort((a, b) => a - b);
    assert.equal(drawn.querySelectorAll('circle.dot').length, 1, '太密時只畫選到的點');
    const height = Number(drawn.querySelector('svg').getAttribute('height')), floor = Number(drawn.querySelector('path[fill^="url"]').getAttribute('d').match(/V([\d.]+)H/)[1]), label = Number(drawn.querySelector('text.month').getAttribute('y'));
    assert.ok(floor < label && label < height && height - label < 12, `底色到 ${floor}、日期在 ${label}、圖高 ${height}：底色不可以蓋過日期，跨年也不留年份那一行的空白`);
    assert.ok(at.length >= 3 && at.every((x, i) => !i || x - at[i - 1] >= 38), `${width}、選 ${active}：${at}`);
  }
  const tall = (kind, data) => Number(nodes(trendSvg(kind, data, 0, 440, 1.2).svg).querySelector('svg').getAttribute('height'));
  assert.equal(tall('flow', flowRows([flow('2026-03', 5, 1)], '2026-03')) - tall('worth', rows), 48, '日常收支要高出一排時間區間，兩張卡的底才會對齊');
  const one = trendSvg('worth', rows.slice(0, 1), 0, 440, 1);
  assert.doesNotMatch(one.svg, /NaN|Infinity|undefined/);
  assert.deepEqual(texts(statsHtml('worth', rows[0], deps)).slice(1), [['—', 'none'], ['—', 'none']], '期間的第一筆沒有得比');
  assert.deepEqual([...nodes(statsHtml('worth', rows[2], deps)).querySelectorAll('.ov-lab')].map(n => n.textContent), ['3/20 淨資產', '較 3/13', '增減率']);
});

test('「全部」超過兩年：每年的一月標年份、不疊在一起；太密就不畫每個月的點，落單的月份還是看得到', () => {
  const list = run(40), rows = worthRows(list.filter((_, i) => i !== 1).map((m, i) => snap(m, 100 + i)), '2026-03', 40), page = nodes(trendSvg('worth', rows, 39, 440, 1).svg);
  assert.deepEqual([...page.querySelectorAll('text.month')].map(n => n.textContent).filter(s => /^\d{4}$/.test(s)), ['2023', '2024', '2025', '2026']);
  assert.equal(page.querySelectorAll('circle.dot').length, 2, '選到的，加上第一個落單的');
  for (const n of [14, 26, 40, 63, 120]) for (const width of [270, 440, 560]) for (const active of [0, 1, n - 2, n - 1]) {
    const marks = [...nodes(trendSvg('worth', worthRows(run(n).map((m, i) => snap(m, 100 + i)), '2026-03', n), active, width, 1).svg).querySelectorAll('text.month')];
    for (const year of [true, false]) {
      const at = marks.filter(each => /^\d{4}$/.test(each.textContent) === year).map(each => [Number(each.getAttribute('x')), each.textContent]).sort((a, b) => a[0] - b[0]);
      assert.ok(at.length && at.every(([x], i) => !i || x - at[i - 1][0] >= 29), `${n} 個月、寬 ${width}、選 ${active} 疊在一起：${at.join(' ')}`);
    }
  }
});

/** 把兩張卡掛在假頁面上；jsdom 量不到寬度與位置，給可以改的。兩張圖的左邊界不是 0，也不一樣：程式忘了扣掉左邊界，滑鼠指的月份就會算錯。 */
function mounted(kept = {}, days = [], live = 103, reread = async data => data.worth) {
  const dom = new JSDOM('<main id="view"></main>'), root = dom.window.document.querySelector('#view'), size = { width: 440, left: { worth: 296, flow: 870 } };
  Object.defineProperty(globalThis, 'window', { value: dom.window, configurable: true, writable: true });
  Object.defineProperty(dom.window.HTMLElement.prototype, 'clientWidth', { configurable: true, get: () => size.width });
  dom.window.Element.prototype.getBoundingClientRect = function () { return { left: size.left[this.closest('[data-trend]').dataset.trend] }; };
  const list = run(4), data = { worth: rangesOf(list.map((m, i) => snap(m, 100 + i)), days && daily(days), '2026-03', '2026-03-20', live), flow: flowRows(list.map((m, i) => flow(m, 10 + i, 5)), '2026-03') };
  const draw = keep => { root.innerHTML = trendsHtml(data, 0, deps); mountTrends(root, data, deps, keep, () => reread(data)); };
  draw(kept);
  const card = kind => root.querySelector(`[data-trend="${kind}"]`);
  const when = kind => card(kind).querySelector('.ov-trend-when').textContent;
  /** 右上角的年月、第一個數字的名稱、圖上標的那一個。年月有兩份（電腦版的字、手機的選單），每次都核是同一句。 */
  const shown = kind => {
    const el = card(kind);
    assert.equal(el.querySelector('select').selectedOptions[0].textContent, when(kind), '手機的選單要跟右上角的字一起換');
    return [when(kind).replace('（還沒結束）', ''), el.querySelector('.ov-lab').textContent, el.querySelector('text.month.on')?.textContent];
  };
  const fire = (kind, type, i, pointerType = 'mouse') => {
    const plot = card(kind).querySelector('.ov-trend-plot'), width = size.width, centres = trendSvg(kind, kind === 'flow' ? data.flow : data.worth[card(kind).querySelector('[aria-pressed="true"]').dataset.range].rows, 0, width, .8).centres;
    const e = new dom.window.MouseEvent(type, { bubbles: true, clientX: i === undefined ? 0 : size.left[kind] + centres[i] + 9 });
    Object.defineProperty(e, 'pointerType', { value: pointerType });
    plot.dispatchEvent(e);
  };
  return { dom, root, size, data, card, when, shown, fire, draw };
}

test('滑過只是暫時換月份，右上角的年月跟著滑鼠變，移開回到固定的；點了才固定；兩張卡互不影響', () => {
  const { shown, when, fire, card } = mounted(), flowStart = shown('flow');
  assert.deepEqual(shown('worth'), ['2026 年 3 月', '3 月淨資產', '3月']);
  assert.deepEqual(flowStart, ['2026 年 2 月', '2 月淨現金流', '2月']);
  fire('worth', 'pointermove', 0);
  assert.deepEqual(shown('worth'), ['2025 年 12 月', '12 月淨資產', '12月']);
  assert.equal(card('worth').querySelector('.ov-trend-said').textContent, '', '滑過時不唸');
  fire('worth', 'pointerleave');
  assert.deepEqual(shown('worth'), ['2026 年 3 月', '3 月淨資產', '3月']);
  // 正在預覽的就是那個月時點下去，也要記成固定
  fire('worth', 'pointermove', 1); fire('worth', 'click', 1); fire('worth', 'pointerleave');
  assert.deepEqual(shown('worth'), ['2026 年 1 月', '1 月淨資產', '1月']);
  assert.match(card('worth').querySelector('.ov-trend-said').textContent, /^2026 年 1 月：1 月淨資產 101 萬，較上月 \+1\.0 萬/);
  assert.deepEqual(shown('flow'), flowStart);
  fire('worth', 'pointermove', 3, 'touch');
  assert.deepEqual(shown('worth')[0], '2026 年 1 月', '手指滑過去是在捲頁面，不換月份');
  fire('worth', 'click', 3, 'touch');
  assert.deepEqual(shown('worth')[0], '2026 年 3 月');
  fire('flow', 'pointermove', 3);
  assert.deepEqual([when('flow'), when('worth')], ['2026 年 3 月（還沒結束）', '2026 年 3 月'], '這個月的收支還會變，要說；淨資產是當天的數字，不用說');
  fire('flow', 'pointerleave');
  assert.deepEqual(shown('flow'), flowStart);
});

test('中間缺月：滑過圖只停在有資料的月份，右上角不會寫出缺的那個月', () => {
  const { data, draw, fire, shown } = mounted();
  data.flow[1].line = null; draw({});
  for (const [i, name] of [[0, '2025 年 12 月'], [2, '2026 年 2 月'], [3, '2026 年 3 月']]) {
    fire('flow', 'pointermove', i);
    assert.equal(shown('flow')[0], name);
  }
});

test('選單固定月份；視窗變寬變窄只重畫圖，停在原來的月份；拿掉的舊圖不再跟著動', () => {
  const kept = {}, { dom, size, card, shown, fire, draw } = mounted(kept), menu = card('flow').querySelector('select');
  menu.value = '0'; menu.dispatchEvent(new dom.window.Event('change'));
  fire('flow', 'pointerleave');
  assert.deepEqual(shown('flow'), ['2025 年 12 月', '12 月淨現金流', '12月']);
  const resize = () => dom.window.dispatchEvent(new dom.window.Event('resize')), width = node => node.querySelector('.ov-trend-plot svg').getAttribute('width');
  size.width = 300; resize();
  assert.equal(width(card('flow')), '300');
  assert.deepEqual(shown('flow'), ['2025 年 12 月', '12 月淨現金流', '12月']);
  size.left.flow = 40;
  fire('flow', 'pointermove', 1);
  assert.equal(shown('flow')[0], '2026 年 1 月', '圖換了位置，滑鼠指的月份還是算得對');
  fire('flow', 'pointerleave');
  // 重畫前記下固定的月份：只有使用者自己動過的那一張
  const old = card('flow'), only = { worth: {}, flow: { pinned: '2025-12' } };
  assert.deepEqual(kept, only);
  draw(kept);
  assert.deepEqual([shown('flow')[0], shown('worth')[0]], ['2025 年 12 月', '2026 年 3 月']);
  assert.deepEqual(kept, only, '再重畫一次也要記得');
  size.width = 260; resize();
  assert.deepEqual([width(old), width(card('flow'))], ['300', '260']);
  draw({ flow: { pinned: '2019-01' } });
  assert.equal(shown('flow')[0], '2026 年 2 月', '那個月不見了就回到預設');
});

test('時間區間：按了換成那段期間、停在最新一筆；重畫後留在同一段期間與固定的日子；沒有紀錄的期間寫說明、不會壞掉', () => {
  const kept = {}, { card, when, shown, fire, draw, data, dom } = mounted(kept, [['2026-02-25', 100], ['2026-03-10', 98], ['2026-03-18', 99]], 120), press = range => card('worth').querySelector(`[data-range="${range}"]`).click();
  const on = () => [...card('worth').querySelectorAll('[aria-pressed="true"]')].map(n => n.dataset.range), note = () => card('worth').querySelector('.ov-trend-note').textContent, errors = [];
  dom.window.addEventListener('error', e => errors.push(e.message));
  assert.deepEqual([on(), note()], [['1y'], '每月紀錄・那個月最後記下的數字']);
  fire('worth', 'click', 0);
  press('1m');
  assert.deepEqual([on(), note(), shown('worth')], [['1m'], '每日紀錄・沒開 App 的日子沒有', ['2026 年 3 月 20 日', '3/20 淨資產', '3/20']], '換期間不留在原本固定的月份');
  assert.equal(card('worth').querySelectorAll('option').length, 4);
  fire('worth', 'pointermove', 0);
  assert.equal(shown('worth')[2], '2/25');
  fire('worth', 'click', 2);
  assert.match(card('worth').querySelector('.ov-trend-said').textContent, /^2026 年 3 月 18 日：3\/18 淨資產 99 萬，較 2\/25 −1\.0 萬，增減率 −1\.0%$/);
  for (let again = 0; again < 2; again++) {
    draw(kept);
    assert.deepEqual([on(), shown('worth')[2]], [['1m'], '3/18']);
  }
  press('1w');
  assert.equal(shown('worth')[2], '3/20');
  assert.deepEqual(kept.worth, { range: '1w' }, '換了期間，之前固定的那一天就不算了');
  data.worth['1w'].rows = []; press('1y'); press('1w');
  assert.equal(card('worth').querySelector('.ov-trend-plot').textContent, '這段期間還沒有紀錄。');
  assert.deepEqual([when('worth'), card('worth').querySelector('select').hidden], ['', true], '沒有紀錄就沒有年月可寫，不留著上一段期間的');
  for (const type of ['pointermove', 'click', 'pointerleave']) card('worth').querySelector('.ov-trend-plot').dispatchEvent(Object.assign(new dom.window.MouseEvent(type, { bubbles: true }), { pointerType: 'mouse' }));
  assert.deepEqual(errors, []);
  press('1y');
  assert.deepEqual([shown('worth')[0], card('worth').querySelector('select').hidden], ['2026 年 3 月', false]);
  assert.equal(card('flow').querySelectorAll('[data-range]').length, 0, '日常收支只有每月');
});

/** 每天的紀錄讀不到的兩張卡；answer 放行最早那一次重讀，null＝又失敗。 */
function unread() {
  /** @type {((days: any) => void)[]} */
  const replies = [], kept = {}, page = mounted(kept, null, 103, data => new Promise(resolve => replies.push(days => resolve(days ? rangesOf([snap('2026-03', 103)], daily(days), '2026-03', '2026-03-20', 103) : data.worth))));
  const find = sel => page.card('worth').querySelector(sel);
  return { ...page, replies, kept, find, plot: () => find('.ov-trend-plot'), again: () => find('.ov-trend-plot button'), said: () => find('.ov-trend-said').textContent, focus: () => page.root.ownerDocument.activeElement,
    press: range => { find(`[data-range="${range}"]`).focus(); find(`[data-range="${range}"]`).click(); }, answer: async days => { replies.shift()(days); await new Promise(resolve => setTimeout(resolve, 0)); } };
}
const YESTERDAY = [['2026-03-19', 90]];

test('每天的紀錄讀不到：短區間照實說、可以再試一次，不說成沒有紀錄；每月的照畫；讀到了就畫出來', async () => {
  const { shown, press, plot, find, again, answer, said, focus } = unread();
  assert.equal(shown('worth')[2], '3月');
  press('1w');
  assert.deepEqual([plot().textContent, find('.ov-trend-note').textContent], ['暫時讀不到每天的紀錄。再試一次', '每日紀錄・沒開 App 的日子沒有']);
  assert.deepEqual([find('.ov-trend-when').textContent, find('select').hidden], ['', true], '讀不到也沒有年月可寫，不留著上一段期間的');
  again().focus(); again().click();
  assert.deepEqual([again().textContent, focus()], ['讀取中…', again()]);
  await answer(null);
  assert.deepEqual([plot().textContent, said(), focus()], ['暫時讀不到每天的紀錄。再試一次', '還是讀不到每天的紀錄。', again()]);
  again().click();
  await answer(YESTERDAY);
  assert.deepEqual([shown('worth'), said(), focus().dataset.range], [['2026 年 3 月 20 日', '3/20 淨資產', '3/20'], '每天的紀錄讀到了。', '1w']);
});

test('重讀還在等的時候：換區間也不會多送一個，讀到的照新的區間畫；換去看每月的就不動那張圖；總覽重畫過就算了', async () => {
  const { shown, press, plot, again, answer, replies, kept, draw, card } = unread();
  press('1w'); again().click(); press('1m');
  assert.equal(again().textContent, '讀取中…');
  again().click();
  assert.equal(replies.length, 1, '同時送兩個的話，先送的晚回來又失敗，會蓋掉已經讀到的');
  await answer(null);
  assert.equal(plot().textContent, '暫時讀不到每天的紀錄。再試一次');
  again().click(); press('1y');
  const svg = plot().firstChild;
  await answer(YESTERDAY);
  assert.equal(plot().firstChild, svg);
  press('1m');
  assert.deepEqual([shown('worth')[2], kept.worth.range], ['3/20', '1m'], '換回來就看得到剛才讀到的');
  const other = unread(), gone = other.card('worth');
  other.press('1w'); other.again().click(); other.draw(other.kept);
  await other.answer(null);
  assert.equal(gone.querySelector('.ov-trend-said').textContent, '');
  draw(kept);
  assert.equal(card('worth').querySelectorAll('[aria-pressed="true"]').length, 1);
});

test('重讀完成時，使用者已經移到別處就不搶焦點：同一張卡的區間、另一張卡、總覽外面的視窗，讀到與又失敗都一樣', async () => {
  for (const days of [YESTERDAY, null]) for (const where of ['區間', '另一張卡', '視窗']) {
    const { press, again, answer, card, focus, dom, said } = unread(), dialog = dom.window.document.createElement('input');
    dom.window.document.body.append(dialog);
    press('1w'); again().focus(); again().click();
    if (where === '區間') press('1m'); else (where === '視窗' ? dialog : card('flow').querySelector('select')).focus();
    const at = focus();
    await answer(days);
    assert.ok(said(), '前提：真的重畫過');
    assert.equal(focus(), at, `${where}、${days ? '讀到' : '又失敗'}`);
  }
});

test('頁尾：有一次性才寫不含幾筆；沒有收支紀錄時那張寫說明，不放年月、選單與圖', () => {
  const rows = flowRows([flow('2026-02', 5, 3)], '2026-03'), foot = (...args) => [...nodes(trendsHtml(...args)).querySelectorAll('.ov-trend-foot')].map(n => [...n.children].map(c => c.textContent));
  assert.deepEqual(foot({ worth: {}, flow: rows }, 2, deps), [['每月紀錄・那個月最後記下的數字', '新台幣（萬元）'], ['銀行收支帳本・不含一次性 2 筆', '新台幣（萬元）']]);
  assert.equal(foot({ worth: {}, flow: rows }, 0, deps)[1][0], '銀行收支帳本');
  const [worth, none] = nodes(trendsHtml({ worth: {}, flow: [] }, 0, deps)).querySelectorAll('.ov-trend');
  assert.match(none.querySelector('.ov-empty').textContent, /^近 12 個月尚無銀行收支紀錄；/);
  assert.equal(none.querySelectorAll('select, button, .ov-trend-when, .ov-trend-plot').length, 0);
  assert.ok(worth.querySelector('.ov-trend-plot') && worth.querySelector('select') && !worth.querySelector('.ov-empty'), '淨資產那張不跟著收支空掉');
});
