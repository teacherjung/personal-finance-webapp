// 總覽的「消費回顧」：純函式的數字與畫面文字。點、滑過、換月份、重畫之後留在原處，在 test/overview-ui.test.js 用整張頁面測。
// 守不到：真瀏覽器的排版與顏色。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  MONTHLY_REVIEW_INFO, categoryInfoHtml, compareHtml, compareTo, monthlyReviewCardHtml, monthlyReviewMonthLabel, reviewModel, reviewTurns, rewardInfoHtml, shareText, unmatchedRefundInfoHtml,
} from '../public/modules/monthly-review-card.js';
import { SPEND_COLORS, SPEND_REST } from '../public/modules/theme.js';

const esc = (v) => String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const money = (v) => `${Number(v) < 0 ? '−' : ''}${Math.round(Math.abs(Number(v))).toLocaleString('en-US')} 元`;
const fmt = { esc, money, wan: (v) => `${(Number(v) / 10000).toFixed(1)} 萬`, icon: (name) => `<svg data-icon="${name}"></svg>` };
const textOf = (html) => html.replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim();

/** amounts 由舊到新，最後一個是 last；null＝那個月沒有資料。 */
function reviewOf(amounts, { last = '2026-11', selected = last, cats = [['生活', 6000], ['<飲食>', 4000]], flow = {}, oneOff = { count: 0, income: 0, expense: 0 }, refunds = [], rewards = [], both = 0, lacking = {}, stray = { count: 0, total: 0 } } = {}) {
  const at = (n) => new Date(Date.UTC(Number(last.slice(0, 4)), Number(last.slice(5)) - 1 - n, 1)).toISOString().slice(0, 7);
  const months = amounts.map((total, i) => ({ month: at(amounts.length - 1 - i), total: total ?? 0, hasData: total !== null, lacking: lacking[at(amounts.length - 1 - i)] ?? null }));
  const sum = cats.reduce((n, each) => n + each[1], 0), listed = (items) => ({ count: items.length, total: items.reduce((n, each) => n + each.amount, 0), items });
  return {
    months, selectedMonth: selected,
    selected: { total: months.find(row => row.month === selected).total, categories: cats.map(([name, amount]) => ({ name, amount, pct: amount / sum * 100, subcategories: [{ name: `<${name}細項>`, amount, pct: 100 }] })), cashflow: { income: 100000, expense: 177777, net: -77777, rows: 7, daily: 7, ...flow }, oneOff, stray },
    excluded: { count: stray.count + oneOff.count + refunds.length + rewards.length - both, both }, unmatchedRefunds: listed(refunds), rewards: listed(rewards),
  };
}
const FULL = [327000, 267000, 217000, 157000, 224000, 177000];

test('圖上固定六個月：前面還沒開始記帳的補成沒有資料；沒有資料跟花了 0 元分開；六個月都有才算月均', () => {
  const model = reviewModel(reviewOf([9000, null, 0, 5000]));
  assert.deepEqual(model.months, [['2026-06', null], ['2026-07', null], ['2026-08', 9000], ['2026-09', null], ['2026-10', 0], ['2026-11', 5000]].map(([month, amount]) => ({ month, amount, lacking: null })));
  assert.equal(model.mean, null);
  assert.equal(reviewModel(reviewOf(FULL)).mean, 1369000 / 6);
  const html = monthlyReviewCardHtml(reviewOf([9000, null, 0, 5000]), fmt);
  assert.match(html, /disabled[^>]*aria-label="9 月還沒有資料"><i><b>—<\/b>/);
  assert.match(html, /data-bar="4"[^>]*aria-label="10 月消費 0 元，跟 11 月比較"/);
  assert.match(textOf(html), /未滿 6 個月，先不算月均.*「—」是那個月還沒有資料，不是沒花錢。/);
  assert.doesNotMatch(monthlyReviewCardHtml(reviewOf(FULL), fmt), /不是沒花錢|先不算月均/);
});

const once = (amounts, ...at) => { const review = reviewOf(amounts); for (const i of at) review.months[i].onlyOneOff = true; if (at.some(i => review.months[i].month === review.selectedMonth)) Object.assign(review.selected.cashflow, { income: 0, expense: 0, net: 0, rows: 1, daily: 0 }); return review; };
test('月均：有月份只有一次性收支就不算，講得出是哪個月，不說成沒有資料；真的花 0 元的月份照算；兩種都有就兩句都講', () => {
  const six = [6000, 6000, 6000, 6000, 6000, 0];
  assert.equal(reviewModel(reviewOf(six)).mean, 5000);
  assert.equal(reviewModel(once(six, 5)).mean, null);
  const said = textOf(monthlyReviewCardHtml(once(six, 5), fmt));
  assert.match(said, /未滿 6 個月，先不算月均.*11 月只有一次性收支，不拿來比較，也不算月均。/);
  assert.doesNotMatch(said, /還沒有資料/);
  assert.match(textOf(monthlyReviewCardHtml(once([6000, null, 0, 0, 6000, 6000], 2, 3), fmt)), /補匯帳單後會自動更新。8 月、9 月只有一次性收支，不拿來比較，也不算月均。/);
});

test('只有一次性收支的月份：不當成花了 0 元拿來比，選單裡也沒有；選到它時三欄都寫沒有平常收支', () => {
  const lone = reviewModel(once([0, 5000], 0)), html = monthlyReviewCardHtml(once([3000, 0, 5000], 1), fmt);
  assert.deepEqual([lone.base, lone.months[4].amount], [-1, null]);
  assert.match(html, /disabled[^>]*aria-label="10 月沒有平常收支"/);
  assert.deepEqual([...html.matchAll(/<option value="(\d)"/g)].map(each => each[1]), ['3'], '只剩 9 月可以比');
  const only = monthlyReviewCardHtml(once([3000, 0], 1), fmt);
  assert.match(textOf(only), /11 月總消費 — 這個月沒有平常收支 跟別的月份比 — 這個月沒有平常收支 日常淨現金流 — 這個月沒有平常收支/);
  assert.doesNotMatch(only, /data-rv="gap"/);
  assert.doesNotMatch(monthlyReviewCardHtml(once([0], 0), fmt), /NaN|Infinity|undefined|null/);
});

const LATE = { cards: [{ name: '<台新>', until: '2026-11-05' }, { name: '富邦', lost: '2026-11' }], bank: false };
test('帳單還沒到齊的月份：長條畫斜線、按不下去，選單裡沒有、不當作基準，月均不算它，圖下面講是哪個月', () => {
  const review = reviewOf(FULL, { selected: '2026-10', lacking: { '2026-11': LATE } }), html = monthlyReviewCardHtml(review, fmt);
  assert.equal(reviewModel(review).mean, (1369000 - 177000) / 5);
  assert.match(html, /<button[^>]*class="ov-rv-bar part" disabled[^>]*aria-label="11 月消費 177,000 元，帳單還沒到齊"/);
  assert.deepEqual([...html.matchAll(/<option value="(\d)"/g)].map(each => each[1]), ['3', '2', '1', '0']);
  assert.match(html, /<option value="2026-11">2026 年 11 月（還沒到齊）</);
  assert.match(textOf(html), /11 月帳單還沒到齊（斜線），先不拿來比、不算月均。/);
  const odd = reviewOf(FULL, { selected: '2026-10', lacking: { '2026-11': LATE } }); odd.months[5].onlyOneOff = true;
  assert.match(monthlyReviewCardHtml(odd, fmt), /<option value="2026-11">2026 年 11 月</, '只有一次性收支的月份寫「—」，不再說它沒到齊');
  const before = reviewModel(reviewOf(FULL, { selected: '2026-10', lacking: { '2026-09': LATE } }));
  assert.equal(before.months[before.base].month, '2026-08', '上個月沒到齊就再往前找');
  assert.doesNotMatch(monthlyReviewCardHtml(reviewOf(FULL), fmt), /沒到齊（|ov-rv-bar part/);
});

test('選到還沒到齊的月份：不寫平均每天、不比，講每張卡的明細算到哪一天或缺哪一期；到齊的不到三個月就不算月均', () => {
  const html = (more) => monthlyReviewCardHtml(reviewOf(FULL, more), fmt), late = html({ lacking: { '2026-11': LATE } });
  assert.match(textOf(late), /11 月總消費 177,000 元 帳單還沒到齊，金額可能再變多 跟別的月份比 — &lt;台新&gt;算到 11\/5、富邦缺 11 月那期 日常淨現金流/);
  assert.match(late, /class="ov-rv-bar part on" disabled aria-current="date"/);
  assert.match(textOf(late), /帳單到齊後，再比支出和消費 沒有未計入消費的項目/);
  assert.doesNotMatch(late, /data-bar|data-rv="compare"|平均每天|data-rv="gap"|支出比消費/);
  assert.match(textOf(html({ lacking: { '2026-11': { cards: [], bank: true } } })), /跟別的月份比 — 還沒有銀行的日常收支/);
  assert.match(textOf(html({ lacking: { '2026-11': { cards: [{ name: '富邦', until: '2025-11-08' }], bank: false } } })), /富邦算到 2025\/11\/8 /, '一年沒匯的，不能看起來只差半個月');
  assert.match(textOf(html({ lacking: { '2026-11': { cards: LATE.cards.slice(1), bank: true } } })), /富邦缺 11 月那期、還沒有銀行的日常收支/);
  const months = (...list) => Object.fromEntries(list.map(month => [month, LATE]));
  assert.match(textOf(html({ lacking: months('2026-09', '2026-10', '2026-11') })), /月均約 27\.0 萬.*9 月、10 月、11 月帳單還沒到齊/);
  assert.match(textOf(html({ lacking: months('2026-08', '2026-09', '2026-10', '2026-11') })), /到齊的不到 3 個月，先不算月均/);
  assert.match(textOf(monthlyReviewCardHtml(reviewOf([9000, null, 5000], { lacking: { '2026-10': LATE } }), fmt)), /未滿 6 個月，先不算月均 (?!.*沒到齊（斜線）)/, '那個月根本沒有資料，就只說沒有資料');
});

test('那個月沒有日常的銀行收支：不寫成 0 元，也不拿來跟消費比；一筆紀錄都沒有，跟只有內轉或一次性的，講的不一樣', () => {
  const card = (rows) => monthlyReviewCardHtml(reviewOf(FULL, { flow: { income: 0, expense: 0, net: 0, rows, daily: 0 } }), fmt);
  assert.match(textOf(card(0)), /日常淨現金流 — 這個月還沒有銀行收支紀錄/);
  assert.match(textOf(card(2)), /日常淨現金流 — 這個月無日常收支/);
  for (const rows of [0, 2]) assert.doesNotMatch(card(rows), /data-rv="gap"|支出和消費/);
});

test('沒有可以比的月份時，長條只是看的：按不下去，也不說可以比；選到的那個月看得出來，沒有資料也一樣', () => {
  const bars = (review) => [...monthlyReviewCardHtml(review, fmt).matchAll(/<button[^>]*ov-rv-bar[^>]*>/g)].map(each => each[0]);
  for (const review of [reviewOf([9000, null, 5000], { selected: '2026-10', cats: [] }), reviewOf([5000])]) {
    const html = monthlyReviewCardHtml(review, fmt), at = review.selectedMonth === '2026-10' ? 4 : 5;
    assert.deepEqual(bars(review).map(each => [/ disabled/.test(each), /data-bar|aria-pressed|比較/.test(each)]), Array(6).fill([true, false]));
    assert.deepEqual(bars(review).map((each, i) => / on"/.test(each) && /aria-current="date"/.test(each) ? i : -1).filter(i => i >= 0), [at]);
    assert.match(html, /role="group" aria-label="每個月的消費"/);
  }
  assert.deepEqual(bars(reviewOf([9000, 5000])).map(each => / disabled/.test(each)), [true, true, true, true, false, false]);
  assert.match(monthlyReviewCardHtml(reviewOf([9000, 5000]), fmt), /aria-label="每個月的消費，點一個月就跟它比"/);
});

test('沒到齊的月份畫成斜線，正在看的那個月也是；缺好幾張卡時那一行會換行；說明講得出斜線是什麼、不用了的卡怎麼辦', () => {
  const css = readFileSync(new URL('../public/overview.css', import.meta.url), 'utf8').replace(/\/\*[\s\S]*?\*\//g, ''), about = textOf(MONTHLY_REVIEW_INFO.settled.html);
  for (const rule of ['.ov-rv-bar.part i { background: repeating-linear-gradient(', '.ov-rv .ov-rv-bar.part.on i { background: repeating-linear-gradient(', '.ov-rv-diff .ov-sub { white-space: normal; word-break: keep-all; overflow-wrap: anywhere; }']) assert.ok(css.includes(`\n${rule}`), rule);
  assert.match(about, /還沒等到的月份畫成斜線/);
  assert.match(about, /不用了的卡，從「卡片追蹤」刪掉，就不會再等它的帳單；同一份帳單還有別張在用的，先別刪。/);
});

test('一開始跟最近一個有花費的舊月份比；前面都沒有才往後找；一個都沒有就不比', () => {
  const base = (...args) => { const model = reviewModel(reviewOf(...args)); return model.months[model.base]?.month; };
  assert.equal(base(FULL), '2026-10');
  assert.equal(base([9000, 0, null, 5000]), '2026-08', '沒有資料與花 0 元的都跳過');
  assert.equal(base([0, 5000]), '2026-10', '真的只有 0 元的月份，還是可以比');
  assert.equal(base(FULL, { selected: '2026-06' }), '2026-07');
  assert.equal(base([5000]), undefined);
  assert.match(textOf(monthlyReviewCardHtml(reviewOf([5000]), fmt)), /跟別的月份比 — 沒有別的月份可以比/);
});

test('比較：多花、少花、一樣、基準是 0、差不到 1%，方向與字都對；跨年的月份也對', () => {
  const said = (amounts, options) => { const model = reviewModel(reviewOf(amounts, options)); return [compareTo(model, model.base).title, textOf(compareHtml(model, model.base, fmt))]; };
  assert.deepEqual(said([224000, 177000]), ['比 10 月少花', '47,000 元 21% 10 月消費 224,000 元']);
  assert.deepEqual(said([157000, 177000]), ['比 10 月多花', '20,000 元 13% 10 月消費 157,000 元']);
  assert.deepEqual(said([5000, 5000]), ['跟 10 月一樣', '0 元 10 月消費 5,000 元']);
  assert.deepEqual(said([0, 5000]), ['比 10 月多花', '5,000 元 — 10 月消費 0 元']);
  assert.deepEqual(said([100000, 100500]), ['比 10 月多花', '500 元 <1% 10 月消費 100,000 元'].map(each => each.replace('<', '&lt;')));
  assert.deepEqual(said([9000, 5000], { last: '2027-01' }), ['比 12 月少花', '4,000 元 44% 12 月消費 9,000 元']);
  const html = (a, b) => { const model = reviewModel(reviewOf([a, b])); return compareHtml(model, model.base, fmt); };
  assert.match(html(9000, 5000), /class="ov-v mid pos".*class="down"/);
  assert.match(html(5000, 9000), /class="ov-v mid neg"/);
  assert.doesNotMatch(html(5000, 9000), /class="down"/);
});

test('平均每天照那個月的天數除，閏年的二月是 29 天', () => {
  const daily = (last) => reviewModel(reviewOf([87000], { last })).daily;
  assert.deepEqual([daily('2028-02'), daily('2027-02'), daily('2026-12')].map(Math.round), [3000, 3107, 2806]);
});

test('分類：六類以內全列；超過六類列前五類，其餘合成一項，金額與占比加起來不少', () => {
  const cats = (n) => Array.from({ length: n }, (_, i) => [`類${i}`, 1000 - i * 10]);
  assert.deepEqual(reviewModel(reviewOf(FULL, { cats: cats(6) })).groups.map(each => each.name), ['類0', '類1', '類2', '類3', '類4', '類5']);
  const { groups, categories } = reviewModel(reviewOf(FULL, { cats: cats(13) }));
  assert.deepEqual(groups.map(each => each.name), ['類0', '類1', '類2', '類3', '類4', '其餘 8 類']);
  assert.deepEqual(groups.map(each => each.color), [...SPEND_COLORS.slice(0, 5), SPEND_REST]);
  assert.equal(groups.reduce((n, each) => n + each.amount, 0), categories.reduce((n, each) => n + each.amount, 0));
  assert.ok(Math.abs(groups.reduce((n, each) => n + each.pct, 0) - 100) < 1e-9);
  const rows = [...monthlyReviewCardHtml(reviewOf(FULL, { cats: cats(13) }), fmt).matchAll(/style="--c:([^"]+)"><td><button[^>]*data-cat="(\d+)"/g)];
  assert.deepEqual(rows.map(row => Number(row[2])), [...Array(13).keys()], '完整表格每一類都在，順序不變');
  assert.equal(rows[12][1], SPEND_REST, '顏色用完的不會變成沒有顏色');
  assert.deepEqual([shareText(0), shareText(.04), shareText(.99), shareText(1.4), shareText(36.6)], ['0%', '<1%', '<1%', '1%', '37%']);
});

test('整張卡：三個數字、刻度、說明的入口都在，使用者打的字有跳脫', () => {
  const html = monthlyReviewCardHtml(reviewOf(FULL), fmt), text = textOf(html);
  assert.match(text, /11 月總消費 177,000 元 平均每天 5,900 元/);
  assert.match(text, /日常淨現金流 −77,777 元 收入 100,000 元 支出 177,777 元/);
  assert.match(text, /近 6 個月消費 月均約 22\.8 萬 0 10 萬 20 萬 30 萬 40 萬 32\.7 6月/);
  assert.match(text, /12 月還沒過完，所以最新只到 11 月。/);
  assert.ok(text.includes(textOf(MONTHLY_REVIEW_INFO.settled.html)), '為什麼沒有本月，就地講得出來');
  assert.ok(html.includes('&lt;飲食&gt;') && !html.includes('<飲食>'));
  assert.equal(monthlyReviewMonthLabel('2026-06', true), '2026 年 6 月');
});

test('每個月都不到一萬時，長條與刻度改用元；很大的金額也不會出現算不出來的字', () => {
  assert.match(textOf(monthlyReviewCardHtml(reviewOf([100, 200, 300, 400, 500, 9999]), fmt)), /0 2,500 5,000 7,500 10,000 100 6月 200 7月/);
  for (const amounts of [[0, 0], [0], [null, 1], [5e9, 123456789]]) assert.doesNotMatch(monthlyReviewCardHtml(reviewOf(amounts, { cats: amounts[0] === 5e9 ? [['大', 5e9]] : [] }), fmt), /NaN|Infinity|undefined|null/, String(amounts));
});

test('選到還沒有資料的月份：不寫成 0 元，也不跟別的月份比', () => {
  const review = reviewOf([9000, null, 5000], { selected: '2026-10', cats: [] }), html = monthlyReviewCardHtml(review, fmt);
  assert.match(textOf(html), /10 月總消費 — 這個月還沒有資料 跟別的月份比 — 這個月還沒有資料 日常淨現金流 — 這個月還沒有資料/);
  assert.match(html, /<option value="2026-10" selected>2026 年 10 月（還沒有資料）/);
  assert.doesNotMatch(html, /data-rv="compare"|data-rv="gap"|data-rv="all"/);
  assert.match(html, /這個月尚無可分類的消費。/);
});

test('支出跟消費差多少：多、少、一樣三種說法；淨現金流是負的才解釋負的意思', () => {
  const card = (flow) => monthlyReviewCardHtml(reviewOf(FULL, { flow }), fmt);
  assert.match(textOf(card({})), /支出比消費多 777 元.*現金流支出 177,777 元 消費分類合計 177,000 元 差額 777 元/);
  assert.match(textOf(card({ expense: 170000 })), /支出比消費少 7,000 元.*差額 7,000 元/);
  assert.match(textOf(card({ expense: 177000 })), /支出和消費一樣多/);
  for (const [flow, shown] of [[{}, true], [{ income: 200000, net: 22223 }, false]]) {
    assert.ok(card(flow).includes(MONTHLY_REVIEW_INFO.lens.html), '兩種算法的差別一定要講');
    assert.equal(card(flow).includes(MONTHLY_REVIEW_INFO.minus.html), shown);
  }
});

test('未計入消費：列得出各是什麼、哪個期間；沒有的不列；同時算兩類的只算一次並說明', () => {
  const refunds = [{ date: '2026-07-01', store: '甲', amount: 300 }, { date: '2026-07-02', store: '乙', amount: 400 }], rewards = [{ date: '2025-09-14', store: '丙', amount: 365 }], oneOff = { count: 2, income: 680000, expense: 145000 };
  const all = monthlyReviewCardHtml(reviewOf(FULL, { refunds, rewards, oneOff, both: 1 }), fmt);
  assert.match(textOf(all), /未計入消費 4 筆 2 筆退款待核對/);
  assert.match(textOf(all), /未配對退款 2 筆 所有月份共 700 元.*一次性收支 2 筆 11 月收入 680,000 元、支出 145,000 元.*點數回饋 1 筆 所有月份共 365 元.*有 1 筆同時在兩類裡/);
  assert.match(all, /data-info="refund"/); assert.match(all, /data-info="cashback"/);
  const lost = textOf(monthlyReviewCardHtml(reviewOf(FULL, { refunds, stray: { count: 2, total: 44000 } }), fmt));
  assert.match(lost, /未計入消費 4 筆 44,000 元卡費找不到明細 .*缺明細的卡費 2 筆 11 月共繳了 44,000 元，對不到帳單：可能是有卡片還沒匯帳單，總消費會少算；也可能只是提早繳、分次繳。 未配對退款 2 筆/);
  const some = monthlyReviewCardHtml(reviewOf(FULL, { rewards }), fmt);
  assert.match(textOf(some), /未計入消費 1 筆/);
  assert.doesNotMatch(some, /待核對|找不到明細|缺明細|未配對退款|一次性收支|同時在兩類/);
  const none = monthlyReviewCardHtml(reviewOf(FULL), fmt);
  assert.match(none, /沒有未計入消費的項目/);
  assert.doesNotMatch(none, /data-rv="omit"/);
  const old = reviewOf(FULL, { refunds, oneOff }); delete old.excluded; delete old.selected.stray; delete old.selected.cashflow.rows; delete old.selected.cashflow.daily; for (const row of old.months) delete row.lacking;
  assert.match(textOf(monthlyReviewCardHtml(old, fmt)), /日常淨現金流 −77,777 元.*未計入消費 4 筆/, '後端還沒重開、少這幾格時照樣算得出來');
});

test('點開的明細：未對應退款、點數回饋與分類細項，說明都在，店名與分類都有跳脫', () => {
  const review = reviewOf(FULL, { refunds: [{ date: '2026-07-01', store: '<退款店>', amount: 300 }], rewards: [{ date: '2025-09-14', store: '<回饋店>', amount: 365 }] });
  assert.match(unmatchedRefundInfoHtml(review, fmt), /退款會自動尋找.*2026-07-01.*&lt;退款店&gt;.*300 元/s);
  assert.match(rewardInfoHtml(review, fmt), /目前記錄裡總共折抵了多少<\/b>（不分月份）.*2025-09-14.*&lt;回饋店&gt;.*365 元/s);
  assert.match(categoryInfoHtml(review.selected.categories[0], fmt), /共 6,000 元，占這個月消費的 60%.*&lt;生活細項&gt;.*100%/s);
});

test('沒有任何月份、或讀不到：有話可說，其他總覽資料不受影響', () => {
  assert.match(monthlyReviewCardHtml(null, fmt), /消費回顧暫時無法載入/);
  assert.match(monthlyReviewCardHtml({ months: [], selectedMonth: null }, fmt), /還沒有可以回顧的月份/);
});

test('換月份與總覽重畫誰算數：四次以內的每一種組合、每一種回來的順序都排一遍', () => {
  // 每次問是其中一種：換到甲月或乙月（讀得到、讀不到），或總覽重畫（讀得到、讀不到、整個重畫失敗所以沒有畫上去）
  const KINDS = [['甲', 'ok'], ['甲', 'no'], ['乙', 'ok'], ['乙', 'no'], ['重畫', 'ok'], ['重畫', 'no'], ['重畫', 'lost']], ASKS = 4;
  let runs = 0;
  /** back 由先到後＝第幾次問的；0＝在這個時候問下一次。 @param {string[][]} kinds @param {number[]} order */
  const run = (kinds, order) => {
    runs++;
    const turns = reviewTurns(), name = () => `${kinds.map(each => each.join('')).join('、')}；順序 ${order.join('')}`;
    /** @type {any[]} */ const asked = [null];
    let lastPick = 0, lastDrawn = 0, pickBack = true, before = 0;
    for (const step of order) {
      if (!step) {
        const [kind, how] = kinds[asked.length - 1], turn = kind === '重畫' ? turns.redraw() : turns.pick(kind);
        assert.equal(turn.no, asked.length);
        if (kind !== '重畫') { lastPick = turn.no; pickBack = false; }
        asked.push({ turn, kind, how, review: how === 'ok' ? { from: turn.no } : null });
      } else {
        const { turn, kind, how, review } = asked[step], waited = turns.waiting();
        if (kind !== '重畫') {
          const used = turns.picked(turn, review);
          assert.equal(used, step === lastPick && waited, `${name()}：他最後選的那次才算，而且失敗要講`);
          if (step === lastPick) pickBack = true;
          if (used && !review) assert.ok(turns.shown().no < step, name());
        } else if (how !== 'lost') {
          turns.redrawn(turn, review);
          lastDrawn = Math.max(lastDrawn, step);
          assert.ok(turns.shown().no >= step, `${name()}：重畫之後，畫面不可以還是比它早問的`);
        }
      }
      const { no, month, review } = turns.shown();
      assert.ok(no >= before, `${name()}：畫面退回比較早問的`);
      before = no;
      if (no) assert.deepEqual([month, review], [asked[no].turn.month, asked[no].review], `${name()}：月份與內容要是同一次問的`);
      assert.equal(turns.waiting(), !pickBack && lastPick > lastDrawn, `${name()}：他選的還沒回來、也沒有比較晚問的頂上，才算在等`);
    }
    const last = asked[ASKS], { no, month } = turns.shown();
    assert.equal(turns.waiting(), false, `${name()}：全部回來了還鎖著`);
    if (last.how === 'ok') assert.equal(no, ASKS, `${name()}：最後一次問到的沒有上畫面`);
    if (lastPick && asked[lastPick].how === 'ok') assert.equal(month, asked[lastPick].kind, `${name()}：沒有停在他最後選的月份`);
  };
  /** @type {number[][]} */ const orders = [];
  const arrange = (/** @type {number[]} */ order, /** @type {number[]} */ out, /** @type {number} */ next) => {
    if (next > ASKS && !out.length) { orders.push(order); return; }
    if (next <= ASKS) arrange([...order, 0], [...out, next], next + 1);
    for (const each of out) arrange([...order, each], out.filter(other => other !== each), next);
  };
  arrange([], [], 1);
  const choose = (/** @type {string[][]} */ kinds) => {
    if (kinds.length === ASKS) for (const order of orders) run(kinds, order);
    else for (const each of KINDS) choose([...kinds, each]);
  };
  choose([]);
  assert.equal(runs, 7 ** 4 * 105);   // 四次問、四次回來，回來一定在問之後：7 × 5 × 3 × 1 種順序
});
