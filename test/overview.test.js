// @ts-check
// 總覽上半部：後端往下拆的明細（lib/overview.js）對得起總數，前端排版（overview-cards.js）、點開的視窗（overview-dialogs.js）與
// 可支應生活的說明（overview-info.js）在各種情況都寫得對；試算的純函式在這裡逐一釘住。
// 守不到：真瀏覽器的排版；視窗真的開得起來、標「一次性」整條路（在 test/overview-ui.test.js）。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { buildSummary } from '../lib/derive.js';
import { buildOverview } from '../lib/overview.js';
import { allocationHtml, gauge, monthsLabel, overviewTopHtml, shares } from '../public/modules/overview-cards.js';
import { overviewInfo } from '../public/modules/overview-info.js';
import { changeSetOf, DIALOGS, dialogScreen, flowTotals, paymentRange, percentText, repay, samePayment, segmentAt, stress } from '../public/modules/overview-dialogs.js';
import { trendsHtml } from '../public/modules/overview-trends.js';
import { buildPortfolioModel } from '../public/modules/portfolio-model.js';
import { actualText, assetsModel } from '../public/modules/assets-cards.js';
import { addUp, amountOf, changeOf, fraction, monthsOf, tidy } from '../public/modules/money-math.js';
import { summarizeStockPosition } from '../public/modules/stock-research-model.js';
import { icon } from '../public/modules/icons.js';

const deps = { esc: (/** @type {any} */ v) => String(v).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/"/g, '&quot;'), wan: (/** @type {number} */ n) => `${(n / 10000).toFixed(1).replace('-', '−')} 萬`, money: String, icon: () => '' };
const words = (/** @type {string} */ html) => html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
/** 現金餘額底下那一個連結裡面寫了什麼：整行「可支應生活：幾個月」都要在裡面，點月數也開得到。 @param {string} html */
const monthsLink = (html) => { const found = html.match(/<button type="button" class="ov-term" data-ov="months">([\s\S]*?)<\/button>/); return found ? words(found[1]) : null; };
const NOW = new Date();
/** 往前第 n 個月的某一天。 @param {number} n @param {number} day */
const on = (n, day = 10) => { const d = new Date(NOW.getFullYear(), NOW.getMonth() - n, day); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
let seq = 0;
const tx = (/** @type {number} */ n, /** @type {string} */ type, /** @type {number} */ amount, more = {}) => ({ id: `t${++seq}`, date: on(n), type, amount, summary: `第 ${seq} 筆`, ...more });
/** @param {any} [over] @returns {any} */
const ledger = (over = {}) => ({ settings: { usdTwd: 30, ...over.settings }, accounts: [], holdings: [], transactions: [], cards: [], insurance: [], subscriptions: [], snapshots: [], ...over, ...(over.settings ? { settings: { usdTwd: 30, ...over.settings } } : {}) });
const NO_CHANGE = { amount: null, pct: null, current: null, previous: null };
/** 跟 /api/summary 給前端的一樣。 @param {any} db @param {any} [change] @returns {any} */
const summaryOf = (db, change = NO_CHANGE) => { const s = buildSummary(db); return { ...s, overview: buildOverview(db, s.reminders), change, today: '2026-12-20' }; };
const info = (/** @type {string} */ key, /** @type {any} */ s, v = {}) => { const it = overviewInfo(key, s, deps); assert.ok(it); const shown = it.show({ ...it.start, ...v }); return { ...shown, said: words(shown.live), notes: it.notes.map(n => n.join('：')).join('\n'), controls: it.controls ?? '' }; };
/** 視窗裡的數字照網頁上的寫法（app.js 的 money／wan），讀起來跟使用者看到的一樣。 */
const sign = (/** @type {number} */ n, /** @type {(v: number) => string} */ body) => `${n < 0 ? '−' : ''}${body(Math.abs(n))}`;
const look = { ...deps, money: (/** @type {number} */ n) => sign(Number(n || 0), v => `${Math.round(v).toLocaleString('en-US')} 元`),
  wan: (/** @type {number} */ n) => sign(Number(n || 0), v => { const w = v / 10000; return `${w >= 10 ? Math.round(w).toLocaleString('en-US') : w.toFixed(1)} 萬`; }) };
/** 點開的視窗（overview-dialogs.js）：標題、整段 HTML、去掉標籤的字；試算的那幾處另外用 patch(狀態) 拿。 @param {string} key @param {any} s @param {any} [state] @param {any} [own] */
const screen = (key, s, state = {}, own = {}) => { const it = dialogScreen(key, s, state, look, own); assert.ok(it, key); return { ...it, said: words(it.html), patch: (/** @type {any} */ v) => it.live?.({ ...state, ...v }) ?? {} }; };
/** 一列一列的字（表格的 tr、清單的 .fd-line）。 @param {string} html @param {string} pattern */
const rowsOf = (html, pattern) => [...html.matchAll(new RegExp(pattern, 'g'))].map(m => words(m[1]));

test('每一類的合計加起來就是總資產，負債加起來就是總負債；固定五類都在、自己打的類別歸得到就歸、歸不到才多一個「其他」', () => {
  const db = ledger({
    accounts: [{ name: '美元', type: 'cash', class: '外幣', currency: 'USD', balance: 10 }, { name: '甲銀行', type: 'cash', class: '現金', balance: 1000 }, { name: '自住', type: 'property', class: '房地產', balance: 5000 },
      { name: '融資', type: 'cash', class: '現金', currency: 'USD', balance: -20 }, { name: '房貸', type: 'liability', class: '房貸', balance: -2000 }, { name: '零', type: 'cash', class: '現金', balance: 0 }, { name: '不認得的幣別', type: 'cash', currency: 'XYZ', balance: 9 }],
    holdings: [{ symbol: 'VT', name: '全球', currency: 'USD', price: 10, quantity: 2, avgCost: 1 }, { symbol: 'GLD', name: '黃金', currency: 'USD', price: 5, quantity: 1, avgCost: 1 }, { symbol: 'AGG', name: '債券', currency: 'USD', price: 1, quantity: 1, avgCost: 1, assetClass: '債券' }],
  });
  const s = summaryOf(db), { classes, debts, cash } = s.overview, sum = (/** @type {number[]} */ list) => list.reduce((a, b) => a + b, 0);
  assert.deepEqual(classes.map((/** @type {any} */ c) => c.name), ['股票', '現金', '債券', '房產', '黃金']);
  assert.equal(sum(classes.map((/** @type {any} */ c) => c.value)), s.assets);
  for (const c of classes) assert.equal(sum(c.inside.map((/** @type {any} */ i) => i[1])), c.value, c.name);
  assert.deepEqual(classes[1], { name: '現金', value: 1300, inside: [['甲銀行', 1000], ['美元', 300]] }, '大的在前；自己打的「外幣」看帳戶型別歸現金');
  assert.deepEqual(classes[3].inside, [['自住', 5000]]);
  assert.deepEqual(debts, [['房貸', 2000, false], ['融資', 600, false]], '第三格＝是不是券商借款；自己記的負餘額帳戶不算');
  assert.equal(sum(debts.map((/** @type {any} */ d) => d[1])), s.liabilities);
  assert.deepEqual([cash.total, cash.twd, cash.accounts.map((/** @type {any} */ a) => a.name)], [1300, 1000, ['甲銀行', '美元']]);

  const odd = summaryOf(ledger({ accounts: [{ name: '畫', type: 'other', class: 'toString', balance: 300 }, { name: '車', type: 'other', class: '__proto__', balance: 700 }] }));
  assert.deepEqual(odd.overview.classes.at(-1), { name: '其他', value: 1000, inside: [['車', 700], ['畫', 300]] });
  assert.equal(odd.assets, 1000);
});

test('沒填資產類別的帳戶，總覽跟資產配置頁歸在同一類、裡面列同樣的幾筆；自己打的名稱，存款與房產照種類算，別的資產在資產配置頁照原字、在總覽放進「其他」', () => {
  const at = (/** @type {string} */ name, /** @type {string|undefined} */ type, /** @type {number} */ balance, /** @type {string} */ cls = '') => ({ name, type, balance, class: cls });
  const both = (/** @type {any[]} */ accounts, assetTargets = /** @type {any[]} */ ([])) => { const s = summaryOf(ledger({ accounts, assetTargets })); return { s, top: s.overview.classes.filter((/** @type {any} */ c) => c.value), page: s.allocation.rows.map((/** @type {any} */ { class: name, value, inside }) => ({ name, value, inside })) }; };
  const cash = both([at('甲銀行', 'cash', 80_000, '現金'), at('乙銀行', 'cash', 20_000)], [{ class: '現金', targetPct: 100 }]);
  assert.deepEqual(cash.top, [{ name: '現金', value: 100_000, inside: [['甲銀行', 80_000], ['乙銀行', 20_000]] }]);
  assert.deepEqual([cash.page, cash.s.overview.cash.total, cash.s.reminders], [cash.top, 100_000, []], '現金剛好等於目標 100%：一則提醒都沒有');
  assert.match(screen('alloc', cash.s, { pick: '現金' }).said, /現金 10 萬 100% .*現金明細 甲銀行 8\.0 萬 乙銀行 2\.0 萬/);

  const all = both([at('沒種類', undefined, 10), at('自住', 'property', 300), at('券商', 'investment', 40, '  '), at('保單', 'insurance-cv', 5), at('字畫', 'other', 6), at('房貸', 'mortgage', 70), at('透支', 'cash', -8)]);
  assert.deepEqual(all.top, [{ name: '現金', value: 10, inside: [['沒種類', 10]] }, { name: '房產', value: 300, inside: [['自住', 300]] }, { name: '其他', value: 51, inside: [['券商', 40], ['字畫', 6], ['保單', 5]] }]);
  assert.deepEqual(all.page, [all.top[1], all.top[2], all.top[0]], '這一頁照金額排');
  assert.deepEqual([all.s.assets, all.s.liabilities, all.s.netWorth, all.s.overview.cash.total, all.s.overview.debts], [361, 78, 283, 10, [['房貸', 70, false], ['透支', 8, false]]]);

  const moved = both([at('甲銀行', 'cash', 1_000_000, '現金'), at('自住', 'property', 4_000_000, '房產')], [{ class: '現金', targetPct: 20 }, { class: '房產', targetPct: 80 }]);
  assert.deepEqual([moved.top.map((/** @type {any} */ c) => [c.name, c.value]), moved.s.assets, moved.s.reminders], [[['現金', 1_000_000], ['房產', 4_000_000]], 5_000_000, []], '銀行帳戶改成房產、類別也跟著換之後：剛好照目標');
  assert.match(screen('alloc', moved.s).said, /^總資產 500 萬 類別 金額 占比 房產 400 萬 80% 現金 100 萬 20% /);

  const own = both([at('外幣', 'cash', 1, 'cash'), at('花瓶', 'other', 2, ' 收藏 '), at('車位', 'property', 3, '車位')]);
  assert.deepEqual([own.top.map((/** @type {any} */ c) => [c.name, c.value]), own.page.map((/** @type {any} */ c) => [c.name, c.value])], [[['現金', 1], ['房產', 3], ['其他', 2]], [['房產', 3], [' 收藏 ', 2], ['現金', 1]]]);
});

test('持股的債券、黃金、股票，總覽跟資產配置頁各放在同一類', () => {
  const at = (/** @type {string} */ symbol, /** @type {string} */ layer, /** @type {number} */ price) => ({ symbol, layer, currency: 'TWD', price, quantity: 1, avgCost: 1 });
  const s = summaryOf(ledger({ holdings: [at('0050', 'core', 70), at('00719B', 'bond', 20), at('IAU', 'gold', 10)] })), want = { 股票: ['0050', 70], 債券: ['00719B', 20], 黃金: ['IAU', 10] };
  assert.deepEqual(Object.fromEntries(s.overview.classes.filter((/** @type {any} */ c) => c.value).map((/** @type {any} */ c) => [c.name, c.inside[0]])), want);
  assert.deepEqual(Object.fromEntries(s.allocation.rows.map((/** @type {any} */ row) => [row.class, row.inside[0]])), want);
});

test('同一個帳戶在總覽的資產配置、現金餘額、資產配置頁、投資組合頁的現金與黃金都算在同一類；負債與負餘額哪一類都不算', () => {
  // 一列是打的字，後面依序是存款（連種類都沒有的也是）、房產、別的資產各算在哪一類
  const SAYS = [['', '現金', '房產', '其他'], ['　 ', '現金', '房產', '其他'], ['定存', '現金', '房產', '定存'], ['美元', '現金', '房產', '美元'], ['cash', '現金', '房產', 'cash'], ['車位', '現金', '房產', '車位'],
    ['黃金存摺', '黃金', '房產', '黃金'], ['實體黃金 ', '黃金', '房產', '黃金'], ...['股票', '現金', '債券', '房產', '黃金'].flatMap(name => [name, ` ${name}　`].map(said => [said, name, name === '現金' ? '房產' : name, name]))];
  const TYPES = [['cash', undefined, null, ''], ['property'], ['investment', 'insurance-cv', 'other']], FIVE = ['股票', '現金', '債券', '房產', '黃金'];
  let seen = 0;
  for (const [said, ...classes] of SAYS) for (const [i, want] of classes.entries()) for (const type of TYPES[i]) {
    const where = `種類 ${type}、打「${said}」`, only = (/** @type {string} */ name) => want === name ? 7_000 : 0;
    const read = (/** @type {any} */ more) => {
      const accounts = [{ id: 'a', name: '甲', type, class: said, balance: 7_000, ...more }], s = summaryOf(ledger({ accounts })), model = buildPortfolioModel([], accounts, { usdTwd: 30 });
      return { card: s.overview.classes.filter((/** @type {any} */ c) => c.value).map((/** @type {any} */ c) => [c.name, c.value]), cash: s.overview.cash.total, page: s.allocation.rows.map((/** @type {any} */ row) => [row.class, row.value]), portfolio: [model.cashV, model.goldAll], debt: s.liabilities };
    };
    assert.deepEqual(read({}), { card: [[FIVE.includes(want) ? want : '其他', 7_000]], cash: only('現金'), page: [[want, 7_000]], portfolio: [only('現金'), only('黃金')], debt: 0 }, where);
    const aimed = summaryOf(ledger({ accounts: [{ id: 'a', name: '甲', type, class: said, balance: 7_000 }], assetTargets: [{ class: '現金', targetPct: 100 }] })).allocation.rows.filter((/** @type {any} */ row) => row.value);
    assert.deepEqual(aimed.map((/** @type {any} */ row) => row.class), [want], `${where}，現金有設目標也一樣`);
    for (const owed of [{ balance: -7_000 }, { type: 'loan' }, { type: 'creditcard', balance: -7_000 }]) assert.deepEqual(read(owed), { card: [], cash: 0, page: [], portfolio: [0, 0], debt: 7_000 }, `${where}，欠的 ${JSON.stringify(owed)}`);
    seen++;
  }
  assert.equal(seen, SAYS.length * TYPES.flat().length);
});

test('自己打的類別有設目標，資產配置頁就自成一類；總覽與現金餘額不跟著目標變。打的字前後多了空白也對得上，沒設目標的同名帳戶照樣併進去', () => {
  const at = (/** @type {string} */ name, /** @type {string} */ type, /** @type {number} */ balance, /** @type {any} */ cls) => ({ name, type, balance, class: cls });
  const accounts = [at('甲銀行', 'cash', 40_000, '現金'), at('乙定存', 'cash', 30_000, '定存'), at('丙定存', 'cash', 10_000, ' 定存　'), at('丁外幣', 'cash', 5_000, '美元'), at('車位', 'property', 15_000, '車位')];
  const read = (/** @type {any[]} */ assetTargets) => { const s = summaryOf(ledger({ accounts, assetTargets })); return { page: Object.fromEntries(s.allocation.rows.map((/** @type {any} */ row) => [row.class, [row.value, row.targetPct]])), card: s.overview.classes.filter((/** @type {any} */ c) => c.value).map((/** @type {any} */ c) => [c.name, c.value]), cash: s.overview.cash.total }; };
  const same = { card: [['現金', 85_000], ['房產', 15_000]], cash: 85_000 };
  assert.deepEqual(read([]), { page: { 現金: [85_000, 0], 房產: [15_000, 0] }, ...same });
  assert.deepEqual(read([{ class: '現金', targetPct: 60 }, { class: '定存', targetPct: 40 }]), { page: { 現金: [45_000, 60], 定存: [40_000, 40], 房產: [15_000, 0] }, ...same });
  assert.deepEqual(read([{ class: '現金', targetPct: 60 }, { class: ' 定存　', targetPct: 40 }]), { page: { 現金: [75_000, 60], ' 定存　': [10_000, 40], 房產: [15_000, 0] }, ...same }, '目標存的是哪個字，就認哪個字');
  for (const twice of [[], [{ class: '定存', targetPct: 40 }]]) assert.deepEqual(read([...twice, { class: '現金', targetPct: 100 }, { class: '定存', targetPct: 0 }]), { page: { 現金: [85_000, 100], 房產: [15_000, 0] }, ...same }, '目標是 0 跟沒設一樣；存了兩筆同名的，以後面那筆為準');
});

test('黃金存摺登記在銀行帳戶頁、手邊的現金登記在資產配置頁：現金餘額、可支應生活、預備金提醒都照類別算', () => {
  const transactions = [1, 2, 3, 4, 5, 6].map(n => tx(n, 'expense', 100_000)), bank = { name: '活存', type: 'cash', class: '現金', balance: 500_000 };
  const read = (/** @type {any[]} */ more) => { const s = summaryOf(ledger({ transactions, accounts: [bank, ...more] })); return { months: monthsLink(overviewTopHtml(s, deps)), cash: screen('cash', s, { local: true }).said, low: s.reminders.filter((/** @type {any} */ r) => r.key === 'emergency-fund-low').map((/** @type {any} */ r) => r.detail) }; };
  const only = read([]), gold = read([{ name: '黃金存摺', type: 'cash', class: '黃金', balance: 700_000 }]), purse = read([{ name: '家裡的現金', type: 'other', class: '現金', balance: 200_000 }]);
  assert.deepEqual([only.months, only.low], ['可支應生活： 5 個月', ['目前所有現金（含外幣）約可支撐 5.0 個月，低於目標 6 個月。']]);
  assert.deepEqual(gold, only, '多了黃金存摺，月數、明細、提醒都不變');
  assert.deepEqual(read([{ name: '自住', type: 'property', class: '現金', balance: 10_000_000 }]), only, '存款改登記成房產、類別還寫著現金：房子不是能花的錢');
  assert.deepEqual([purse.months, purse.low], ['可支應生活： 7 個月', []]);
  assert.match(purse.cash, /帳戶明細 活存 50 萬 家裡的現金 20 萬 /);
  assert.match(only.cash, /^50 萬 銀行、券商和手邊的現金，已換算成台幣。 .*黃金存摺的資產類別填「黃金」，就不算在這裡；家裡的現金填「現金」，就算在這裡。/);
});

/** 三筆錢的六種先後。 */
const ORDERS = [[0, 1, 2], [0, 2, 1], [1, 0, 2], [1, 2, 0], [2, 0, 1], [2, 1, 0]];

test('金額加起來，先加後加都是同一個數字，幾十億的也一樣；美元記到分、匯率四位小數的，金額一點都不變', () => {
  const plain = (/** @type {number[]} */ values) => values.reduce((sum, value) => sum + value, 0), six = (/** @type {number} */ n) => Math.round(n * 1e6) / 1e6;
  /** 這三筆的六種先後，照這種加法會加出幾個不一樣的數字。 @param {number[]} values @param {(values: number[]) => number} add */
  const answers = (values, add) => [...new Set(ORDERS.map(order => add(order.map(i => values[i]))))];
  const usd = [274 * 31.2, 727 * 31.2, 5_249 * 31.2], half = [70, .7000005, 70.7], big = [.03, .03, 4_600_004_999.94], huge = [2 ** 53 / 1e6, .000001, .000001];
  assert.deepEqual(answers(usd, plain).map(sum => sum < 195_000).sort(), [false, true], '前提：直接加，有的先後會比 195,000 少一點點');
  assert.equal(answers(half, values => six(plain(values))).length, 2, '前提：全部加完才取六位，剛好在一半的會跟著先後變');
  assert.equal(answers(big, values => values.reduce((sum, value) => six(sum + six(value)), 0)).length, 2, '前提：每加一筆取一次六位，金額大的還是會變');
  assert.equal(answers(huge, values => values.reduce((sum, value) => sum + Math.round(value * 1e6), 0)).length, 2, '前提：換成整數再加，一般的數字記不住那麼多位，還是會變');
  for (const [values, want] of /** @type {[number[], number][]} */ ([[usd, 195_000], [half, 141.400001], [big, 4_600_005_000], [huge, (2 ** 53 + 2) / 1e6]])) assert.deepEqual(answers(values, addUp), [want]);
  assert.deepEqual([170 * 32.05, .1 + .2].map(tidy), [5_448.5, .3], '算出來的尾數收掉');
  assert.deepEqual([tidy(.01 * 32.4175), addUp([1_234.567891, .000001])], [.324175, 1_234.567892], '1 美分乘四位小數的匯率，一位都不少');
  assert.deepEqual([.0000005, -.0000005, -.0000004, 1.5e-7].map(tidy).concat(addUp([])), [.000001, -.000001, 0, 0, 0], '剛好一半的，正的負的都往外進；不留下 −0');
});

test('兩個日子差多少，先相減再取到分：剛好差半分的，金額多大都一樣，多的少的也一樣', () => {
  for (const base of [10_000, 20_000, 777_777.77, 4_600_000_000]) assert.deepEqual([changeOf(base + .005, base), changeOf(base, base + .005), changeOf(base + .0049, base), changeOf(base, base)], [.01, -.01, 0, 0], String(base));
  assert.deepEqual([changeOf(707_001.4, 700_000.7 + 7_000.7), changeOf(-20_000.005, -20_000)], [0, -.01]);
  assert.deepEqual([changeOf(10_000.004, 9_999.996), changeOf(10_000.004, 10_000.006)], [.01, 0], '各自先取到分再減，會變成 0 和 −.01');
});

test('兩串相除：剛好的就是剛好，差一點點的一定在該在的那一邊，除不盡的是最接近的那個數字；除以 0、壞掉的數字照一般的算', () => {
  const less = [3_900_000_000.000009, 3_000_000_000.000007], more = [3_900_000_000.000004, 3_000_000_000.000003];   // 比 1.3 倍少一點點、多一點點
  const nearest = (/** @type {number[]} */ [top, bottom]) => Number(`${BigInt(Math.round(top * 1e6)) * 10n ** 40n / BigInt(Math.round(bottom * 1e6))}e-40`);
  assert.deepEqual([1_028.61 / 935.1 < 1.1, nearest(less), nearest(more)], [true, 1.3, 1.3], '前提：直接除，剛好 1.1 倍的會少一點點；跟 1.3 倍差一點點的，最接近的數字就是 1.3');
  assert.deepEqual([fraction([[1_028.61]], [[935.1]]), fraction([[7.07, 100], [7.07, 30, -1]], [[7.07, 50]])], [1.1, 1.4]);
  assert.deepEqual([fraction([[less[0]]], [[less[1]]]) < 1.3, fraction([[more[0]]], [[more[1]]]) > 1.3, fraction([[-more[0]]], [[more[1]]]) < -1.3, fraction([[-more[0]]], [[-more[1]]]) > 1.3], Array(4).fill(true));
  assert.deepEqual([[4, 3], [-7, 3], [22, 7], [1, 7_000_000_000]].map(([a, b]) => fraction([[a]], [[b]])), [4 / 3, -7 / 3, 22 / 7, 1 / 7_000_000_000]);
  assert.deepEqual([fraction([[3]], [[0]]), fraction([[-3]], [[0]]), fraction([[7]], [[Infinity]]), fraction([[NaN]], [[7]]), amountOf([[NaN, 1]])], [Infinity, -Infinity, 0, NaN, NaN]);
  assert.deepEqual([fraction([[1e308]], [[.1]]), fraction([[-1e308]], [[.1]]), fraction([[7]], [[5e-324]])], [Infinity, -Infinity, Infinity], '除出來大到裝不下的是無限大，不可以出錯');
  for (const order of ORDERS) assert.equal(amountOf(order.map(i => [[3_680.16, 31.25], [-8.125, 230.01, 31.25], [-7.875, 230.01, 31.25]][i])), 0, `先扣再乘匯率，剛好扣完就是 0：${order}`);
});

test('餘額存成壞掉的數字、大得離譜的數字：總覽照樣讀得到，總資產不會因此寫成一個看起來正常的數字', () => {
  const spent = [1, 2, 3].map(n => tx(n, 'expense', 7_000)), read = (/** @type {any} */ balance) => summaryOf(ledger({ settings: { ibConcentrationPct: 5 }, transactions: spent, accounts: [{ name: '甲', type: 'cash', class: '現金', balance }, { name: '乙', type: 'loan', balance: 700 }], holdings: [{ symbol: 'TSLA', layer: 'stock', currency: 'TWD', price: 7, quantity: 1, avgCost: 1 }] }));
  for (const [balance, assets, liabilities] of /** @type {[any, number, number][]} */ ([['七萬', NaN, 700], ['1e999', Infinity, 700], [1e22, 1e22, 700], [-1e22, 7, 1e22], ['1.5e-7', 7, 700]])) {
    const s = read(balance);
    assert.deepEqual([s.assets, s.liabilities], [assets, liabilities], String(balance));
  }
  const owes = summaryOf(ledger({ settings: { ib: { lastEquity: { stock: .1, cash: -1e306, currency: 'USD', date: '2026-12-19' } } } }));
  assert.deepEqual([owes.ib.leverage, owes.ib.mcDist, screen('leverage', owes).said.includes('無法計算槓桿')], [null, 0, true], '欠款大得離譜：斷頭距離是 0，視窗照樣打得開');
  assert.equal(stress({ market: 1e308, equity: .00001, cap: 1.3 }, 0).before, Infinity);
  assert.deepEqual([addUp([NaN, 1]), addUp([Infinity, 1]), changeOf(NaN, 1), monthsOf(NaN, 7), monthsOf(7, Infinity), monthsOf(7, 0)], [NaN, Infinity, NaN, NaN, 0, Infinity]);
});

test('同一筆現金，帳戶換個先後，總資產、配置卡、現金卡、現金餘額的視窗、資產配置頁、投資組合頁都寫同一個數字；剛好撐滿目標月數的，卡片與視窗都寫滿，也不提醒預備金不足', () => {
  const at = (/** @type {string} */ name, /** @type {number} */ balance, more = {}) => ({ name, type: 'cash', class: '現金', currency: 'USD', balance, ...more });
  const read = (/** @type {any[]} */ accounts, /** @type {number[]} */ spent) => {
    const s = summaryOf(ledger({ settings: { usdTwd: 31.2 }, accounts, transactions: spent.map((amount, i) => tx(i + 1, 'expense', amount)) })), top = overviewTopHtml(s, look), said = screen('cash', s).said;
    return { total: words(top).match(/總資產 (\S+ 萬)/)?.[1], card: words(top).match(/現金餘額 (\S+ 萬)/)?.[1], alloc: words(allocationHtml(s.overview.classes, s.assets, look)).match(/ 現金 (\S+ 萬)/)?.[1], window: said.match(/^\S+ 萬/)?.[0], foreign: said.match(/外幣折合台幣 (\S+ 萬)/)?.[1],
      page: look.wan(s.allocation.rows[0].value), portfolio: look.wan(buildPortfolioModel([], accounts, { usdTwd: 31.2 }).cashV), months: monthsLink(top), info: info('months', s).value, low: s.reminders.some((/** @type {any} */ r) => r.key === 'emergency-fund-low') };
  };
  const three = [at('甲', 274), at('家裡的美元', 727, { type: 'other' }), at('乙', 5_249)], twenty = '20 萬';
  const big = [at('甲', .03, { currency: 'TWD' }), at('家裡的', .03, { currency: 'TWD', type: 'other' }), at('乙', 4_600_004_999.94, { currency: 'TWD' })], much = '460,001 萬';
  for (const order of ORDERS) {
    assert.deepEqual(read(order.map(i => three[i]), Array(6).fill(32_500)), { total: twenty, card: twenty, alloc: twenty, window: twenty, foreign: twenty, page: twenty, portfolio: twenty, months: '可支應生活： 6 個月', info: '6 個月', low: false }, String(order));
    const { total, card, alloc, window, page, portfolio } = read(order.map(i => big[i]), [32_500]);
    assert.deepEqual([total, card, alloc, window, page, portfolio], Array(6).fill(much), `46 億，${order}`);
  }
});

test('同一批持股，換個先後：總覽的總資產、資產配置、投資組合視窗，和投資組合頁的總市值、那一類的合計，都是同一個數字', () => {
  const three = [['GLD', 797, 'USD'], ['SGLD', 4_723.2, 'TWD'], ['IAU', 2_417, 'USD']], each = three.map(([, price, currency]) => Number((Number(price) * (currency === 'USD' ? 31.2 : 1)).toFixed(6)));
  assert.equal(new Set(ORDERS.map(order => order.reduce((sum, i) => sum + each[i], 0))).size, 2, '前提：每一檔先取過六位，直接加還是會跟著先後變');
  for (const [layer, cls, key] of /** @type {[string, string, 'eqV' | 'bondV' | 'goldV'][]} */ ([['core', '股票', 'eqV'], ['bond', '債券', 'bondV'], ['satellite', '黃金', 'goldV']])) for (const order of ORDERS) {
    const holdings = order.map(i => ({ symbol: key === 'goldV' ? String(three[i][0]) : `甲${i}`, layer, price: Number(three[i][1]), currency: String(three[i][2]), quantity: 1, avgCost: 1 })), settings = { usdTwd: 31.2 };
    const s = summaryOf(ledger({ settings, holdings })), m = buildPortfolioModel(holdings, [], settings);
    assert.deepEqual([s.assets, s.byClass[cls], s.ib.totalValue, m.total, m[key]], Array(5).fill(105_000), `${cls} ${order}`);
  }
});

test('融資槓桿的股票市值、借款、自有資金，跟「投資組合」「負債」寫的是同一筆錢：有沒有報表、報表有沒有逐檔紀錄都一樣', () => {
  const usd = (/** @type {any[][]} */ ...rows) => rows.map(([symbol, price, quantity]) => ({ symbol, layer: 'core', source: 'ib', currency: 'USD', price, quantity, avgCost: 1 }));
  const report = (/** @type {number} */ stock, /** @type {number} */ loan, /** @type {any[][]} */ ...rows) => ({ ib: { lastEquity: { stock, cash: -loan, currency: 'USD', date: '2026-12-19', ...(rows.length ? { positions: rows.map(([symbol, quantity, value]) => ({ symbol, quantity, value })) } : {}) } } });
  const read = (/** @type {number} */ usdTwd, /** @type {any[]} */ holdings, /** @type {number[]} */ owed, more = {}) => {
    const db = ledger({ settings: { usdTwd, ...more }, holdings, accounts: owed.map((balance, i) => ({ name: `IB ${i}`, type: 'cash', class: '現金', currency: 'USD', balance: -balance, ibCashCur: 'USD' })) });
    const s = summaryOf(db), { broker } = s.overview, page = buildPortfolioModel(db.holdings, db.accounts, db.settings), said = screen('leverage', s).said;
    assert.deepEqual([page.ibValTwd, page.loanTwd], [broker.value, broker.loan], '投資組合頁跟總覽是同一份');
    return { from: broker.basis.stockBy, stock: [broker.value, s.ib.totalValue, page.total], loan: [broker.loan, s.liabilities], own: page.netEquity, said: ['股票市值', '自有資金'].map(name => said.split(`${name} `)[1].split(' ').slice(0, 2).join(' ')) };
  };
  for (const [raw, whole] of [[147.2 * 25 * 31.25, 115_000], [16.08 * 31.25, 502.5], [100_000 * 32.05, 3_205_000], [170 * 32.05, 5_448.5], [131_319.3 - 26_319.3, 105_000]]) assert.ok(raw < whole, `前提：直接乘、直接減，會比 ${whole} 少一點點`);
  assert.deepEqual(read(31.25, usd(['TSLA', 147.2, 25]), [16.08]), { from: 'table', stock: Array(3).fill(115_000), loan: [502.5, 502.5], own: 114_497.5, said: ['12 萬', '11 萬'] }, '沒有報表：照持股表、照帳戶餘額加');
  assert.deepEqual(read(32.05, usd(['TSLA', 1_000, 100]), [170], report(100_000, 170)), { from: 'old', stock: Array(3).fill(3_205_000), loan: [5_448.5, 5_448.5], own: 3_199_551.5, said: ['321 萬', '320 萬'] }, '報表只有總額');
  assert.deepEqual(read(32.05, usd(['TSLA', 1_000, 50], ['AAPL', 500, 100]), [170], report(97_001.47, 170, ['TSLA', 50, 70_000.77], ['AAPL', 100, 27_000.7])), { from: 'marks', stock: Array(3).fill(3_205_000), loan: [5_448.5, 5_448.5], own: 3_199_551.5, said: ['321 萬', '320 萬'] }, '報表有逐檔紀錄：那天以後一檔跌、一檔漲');
  assert.deepEqual(read(30, usd(['TSLA', 4_377.31, 1]), [877.31], report(4_377.31, 877.31)), { from: 'old', stock: Array(3).fill(131_319.3), loan: [26_319.3, 26_319.3], own: 105_000, said: ['13 萬', '11 萬'] }, '自有資金剛好 10.5 萬');
  for (const order of ORDERS) assert.deepEqual(read(31.2, usd(['TSLA', 1_000, 1]), order.map(i => [7.7, 70.7, 7.07][i])).loan, [2_666.664, 2_666.664], `借款分三筆 ${order}`);
});

test('能撐幾個月、夠不夠目標：卡片、說明視窗、預備金提醒同一個答案。剛好夠的算夠，差一分、差百萬分之一元都不算；目標帶小數、每月平均除不盡也一樣', () => {
  const read = (/** @type {number} */ cash, /** @type {number[]} */ spent, /** @type {number} */ goal) => {
    const s = summaryOf(ledger({ settings: { emergencyFundMonths: goal }, accounts: [{ name: '甲', type: 'cash', class: '現金', balance: cash }], transactions: spent.map((amount, i) => tx(i + 1, 'expense', amount)) }));
    const card = overviewTopHtml(s, { ...look, icon: () => '' }), window = info('months', s);
    const enough = [card.includes('fund-ok.svg') && !card.includes('fund-low.svg'), !/可支應生活：<b class="neg">/.test(card), window.live.includes('<span class="good"><small>可支應時間'), !s.reminders.some((/** @type {any} */ r) => r.key === 'emergency-fund-low')];
    assert.equal(new Set(enough).size, 1, `四個地方說的一樣：${cash} ${spent} ${goal} ${enough}`);
    const boxes = [.../class="oi-months"[^>]*>(.*?)<\/div>/s.exec(window.live)?.[1].matchAll(/<i class="(\w*)">/g) ?? []].map(each => each[1]), whole = parseInt(window.value, 10), empty = boxes.filter(each => each === 'lack').length;
    assert.equal(boxes.length - empty, whole, '滿幾個月就有幾格是實的');
    if (Number.isInteger(goal)) assert.equal(empty, Math.max(0, goal - whole), '不夠的，少的那幾格是空的');
    return [monthsLink(card), window.value, window.said.match(/(還差|比目標多) \S+ 個月/)?.[0], enough[0]];
  };
  const six = (/** @type {number} */ each) => Array(6).fill(each), third = [33_333, 33_333, 33_334];
  assert.ok(105_002.4 / 17_500.4 < 6, '前提：直接除，會比 6 少一點點');
  assert.deepEqual([monthsOf(200_000, 100_000 / 3) >= 6, monthsOf(199_999.999999, 100_000 / 3) >= 6, monthsOf(2, 1.00000025) >= 2], [true, false, false], '三個月花 10 萬，20 萬剛好是 6 個月');
  assert.deepEqual([monthsOf(0, 499), monthsOf(0, .0000001), monthsOf(.0000004, 1) > 0, monthsOf(-700, 100)], [0, 0, false, -7], '沒有錢就是 0 個月，每個月花得再少也一樣');
  for (const [cash, spent, goal, months, rest, enough] of /** @type {[number, number[], number, string, string, boolean][]} */ ([
    [105_002.4, [17_500, 17_500, 17_500, 17_500, 17_502], 6, '6 個月', '比目標多 0 個月', true], [105_000, six(17_500), 6, '6 個月', '比目標多 0 個月', true],
    [104_999.999999, six(17_500), 6, '5 個月', '還差 1 個月', false], [104_999.99, six(17_500), 6, '5 個月', '還差 1 個月', false],
    [200_000, third, 6, '6 個月', '比目標多 0 個月', true], [199_999.99, third, 6, '5 個月', '還差 1 個月', false],
    [52_500, six(10_000), 5.25, '5 個月', '比目標多 0 個月', true], [55_000, six(10_000), 5.5, '5 個月', '比目標多 0 個月', true], [54_999.99, six(10_000), 5.5, '5 個月', '還差 1 個月', false],
    [70_000, six(10_000), 5.3, '7 個月', '比目標多 1.7 個月', true], [34_000, six(10_000), 4.4, '3 個月', '還差 1 個月', false],
    [0, six(7), 6, '0 個月', '還差 6 個月', false], [0, six(.0000001), 4, '0 個月', '還差 4 個月', false], [.000001, six(.0000001), 12, '10 個月', '還差 2 個月', false],
  ])) assert.deepEqual(read(cash, spent, goal), [`可支應生活： ${months}`, months, rest, enough], `${cash} ÷ ${spent}，目標 ${goal}`);
});

test('比小數第六位還小的先取掉再加：總資產、總負債、每一類、現金餘額、資產配置頁、投資組合頁的現金與黃金，帳戶與持股換個先後都是同一個數字；一個帳戶、一檔持股自己換成台幣的尾數也收掉', () => {
  const money = [70, .7000005, 70.7], owe = [7.7, .77, 17.7], at = (/** @type {string} */ type, /** @type {number} */ balance, more = {}) => ({ name: '甲', type, class: '現金', balance, ...more }), hold = (/** @type {string} */ symbol, /** @type {string} */ layer, /** @type {number} */ price) => ({ symbol, layer, currency: 'TWD', price, quantity: 1, avgCost: 1 });
  assert.equal(new Set(ORDERS.map(order => tidy(order.map(i => money[i]).reduce((sum, value) => sum + value, 0)))).size, 2, '前提：全部加完才收，還是會跟著先後變');
  for (const order of ORDERS) {
    const [a, b, c] = order.map(i => money[i]), [x, y, z] = order.map(i => owe[i]), accounts = [at('cash', a), at('other', b), at('cash', c), at('loan', x), at('cash', -y), at('mortgage', z), at('cash', a, { class: '黃金' })], holdings = [hold('0050', 'core', a), hold('0056', 'core', b), hold('2330', 'core', c), hold('GLD', 'gold', b), hold('IAU', 'gold', c)];
    const s = summaryOf(ledger({ accounts, holdings })), model = buildPortfolioModel(holdings, accounts, { usdTwd: 30 }), each = 141.400001, kinds = { 股票: each, 現金: each, 黃金: each };
    assert.deepEqual([s.assets, s.liabilities, s.netWorth, s.overview.cash.total, s.overview.cash.twd, model.cashV, model.goldAll], [424.200003, 26.17, 398.030003, each, each, each, each], String(order));
    assert.deepEqual([Object.fromEntries(s.overview.classes.filter((/** @type {any} */ c) => c.value).map((/** @type {any} */ c) => [c.name, c.value])), Object.fromEntries(s.allocation.rows.map((/** @type {any} */ row) => [row.class, row.value]))], [kinds, kinds], String(order));
  }
  const usd = at('cash', 170, { currency: 'USD' }), settings = { usdTwd: 32.05 };
  assert.ok(170 * 32.05 < 5_448.5, '前提：剛好 5,448.5 元，直接乘會少一點點');
  assert.match(screen('cash', summaryOf(ledger({ settings, accounts: [usd] })), { foreign: true }).said, / 甲 USD 5,449 元 /);
  const stock = { symbol: 'TSLA', layer: 'theme', currency: 'USD', price: 1, quantity: 170, avgCost: 1 }, held = summaryOf(ledger({ settings, holdings: [stock] })), model = buildPortfolioModel([stock], [usd], settings);
  assert.deepEqual([screen('alloc', held, { pick: '股票' }).said.match(/股票明細 TSLA ([\d,]+ 元)/)?.[1], screen('detail', held).said.match(/ TSLA ([\d,]+ 元)/)?.[1], screen('holdings', held).said.match(/^[\d,]+ 元/)?.[0]], ['5,449 元', '5,449 元', '5,449 元']);
  assert.deepEqual([model.cashAccounts[0].valueTwd, model.rows[0].valueTwd, summarizeStockPosition('TSLA', model.rows).valueTwd], [5_448.5, 5_448.5, 5_448.5]);
});

test('同一類資產的百分比，滿 1% 的，總覽的卡片、視窗跟資產配置頁寫的一樣；小數一樣大、多出來的 1% 給誰都行的時候也是', () => {
  const names = ['股票', '現金', '債券', '房產', '黃金'], type = /** @type {Record<string, string>} */ ({ 現金: 'cash', 房產: 'property' });
  for (const values of [[14_500, 85_500], [12_500, 37_500, 50_000], [10_500, 20_500, 30_500, 38_500], [15_500, 16_500, 17_500, 21_500, 29_000]]) for (const turn of names.keys()) for (const list of [values, values.toReversed()]) {
    const accounts = list.map((balance, i) => names[(i + turn) % 5]).map((name, i) => ({ name, type: type[name] ?? 'investment', class: name, balance: list[i] })), s = summaryOf(ledger({ accounts })), want = Object.fromEntries(assetsModel(s.allocation, 5).rows.map(row => [row.name, actualText(row)]));
    const seen = (/** @type {string} */ html) => Object.fromEntries([...words(html).matchAll(/(股票|現金|債券|房產|黃金) [\d.]+ 萬 (\d+%)/g)].map(m => [m[1], m[2]]));
    assert.deepEqual([seen(allocationHtml(s.overview.classes, s.assets, look)), seen(screen('alloc', s).html)], [want, want], JSON.stringify(accounts.map(each => [each.name, each.balance])));
    assert.equal(Object.keys(want).length, list.length);
  }
});

test('名字存成了不能轉成文字的東西：照樣算得出來，名字留空', () => {
  const name = JSON.parse('{"toString":null}');
  const s = summaryOf(ledger({ assetTargets: [{ class: name, targetPct: 60 }, { class: ['股票'], targetPct: 40 }], accounts: [{ name, type: 'cash', class: name, balance: 900 }, { name, type: 'property', balance: 500 }, { name, type: 'liability', balance: -100 }],
    holdings: [{ symbol: 'VT', name, currency: 'TWD', price: 10, quantity: 2, avgCost: 1 }], subscriptions: [{ name, amount: 10, cycle: name, since: '2026-01' }], transactions: [tx(1, 'expense', 30, { summary: '', category: name })] }));
  assert.deepEqual(s.overview.classes.map((/** @type {any} */ c) => c.inside), [[['VT', 20]], [['', 900]], [], [['', 500]], []]);
  assert.deepEqual([s.overview.debts, s.overview.cash.accounts[0].name, s.overview.flow.items[0].name], [[['', 100, false]], '', '（沒有摘要）']);
  assert.deepEqual(s.allocation.rows.map((/** @type {any} */ row) => [row.class, row.targetPct]), [['現金', 0], ['房產', 0], ['股票', 40], ['', 60]], '類別寫不成文字的：帳戶照帳戶型別歸，目標留成沒有名字的一列；存成清單的照寫得出來的字歸');
  assert.match(screen('debt', s).said, /（未命名）/);
  assert.deepEqual([s.ib.items[0].name, s.subscriptions.items[0].name, s.subscriptions.items[0].cycle], ['', '', ''], '投資組合、固定訂閱的清單也不會因為名字整頁算不出來');
  assert.match(screen('subs', s).said, /（未命名）/);
});

test('類別存成數字、空的清單：跟寫成文字的歸在同一類，目標對得上，不多跳偏離提醒', () => {
  const s = summaryOf(ledger({ assetTargets: [{ class: 0, targetPct: 60 }, { class: [], targetPct: 30 }, { class: 7, targetPct: 10 }],
    accounts: [{ name: '甲', type: 'property', class: '0', balance: 600 }, { name: '乙', type: 'property', class: [], balance: 300 }, { name: '丙', type: 'property', class: 7, balance: 100 }] }));
  assert.deepEqual(s.allocation.rows.map((/** @type {any} */ row) => [row.class, row.value, row.targetPct, row.diff]).sort((/** @type {any} */ a, /** @type {any} */ b) => b[1] - a[1]), [['0', 600, 60, 0], ['', 300, 30, 0], ['7', 100, 10, 0]]);
  assert.deepEqual(s.reminders.filter((/** @type {any} */ r) => r.key.startsWith('alloc-drift-')), []);
});

test('前月現金流：只列前月的銀行收入與支出，刷卡、自己轉帳、別的月份都不列；一次性列得到、合計不算', () => {
  const house = tx(1, 'income', 9000, { oneOff: true, summary: '賣車', remark: '舊車' });
  const s = summaryOf(ledger({ transactions: [tx(1, 'income', 500, { summary: '薪水' }), house, tx(1, 'expense', 300, { summary: '水電' }), tx(1, 'expense', 80, { ledger: 'card' }), tx(1, 'transfer', 70), tx(0, 'expense', 60), tx(2, 'income', 50), tx(1, 'expense', 400, { summary: '', category: '居住' })] }));
  const { flow } = s.overview;
  assert.equal(flow.month, on(1).slice(0, 7));
  assert.deepEqual(flow.items.map((/** @type {any} */ i) => [i.type, i.name, i.amount, i.oneOff]), [['income', '賣車・舊車', 9000, true], ['income', '薪水', 500, false], ['expense', '居住', 400, false], ['expense', '水電', 300, false]]);
  assert.deepEqual([flow.income, flow.expense, flow.net], [500, 700, -200]);
  assert.deepEqual([flow.oneOff.count, flow.oneOff.net], [1, 9000]);

  // 退款比花的多：大筆的退款照大小排在前面；柱子不會長到格子外
  const refund = summaryOf(ledger({ transactions: [...Array.from({ length: 7 }, (_, i) => tx(1, 'expense', 100 + i)), tx(1, 'expense', -50_000, { summary: '大筆退款' }), tx(1, 'income', -10)] }));
  assert.equal(refund.overview.flow.items[0].name, '大筆退款');
  assert.match(screen('edit', refund, { draft: new Map(), income: false }).said, /交易明細 只有「日常」計入淨額 大筆退款 \+50,000 元/, '退款寫成正的、排在最前面');
  const heights = [...overviewTopHtml(refund, deps).matchAll(/--h:([\d.-]+)/g)].map(m => Number(m[1]));
  assert.equal(heights.length, 2);
  for (const h of heights) assert.ok(h > 0 && h <= 1, String(h));
});

test('「比平常大很多」：超過平常一整個月的兩倍才提醒；前面不到三個月有紀錄就不提醒；標過一次性的月份不墊高「平常」', () => {
  const odd = (/** @type {any[]} */ ...list) => summaryOf(ledger({ transactions: list })).overview.flow.items.map((/** @type {any} */ i) => i.odd);
  const usual = [tx(2, 'expense', 100), tx(3, 'expense', 120), tx(4, 'expense', 80)];
  assert.deepEqual(odd(...usual, tx(1, 'expense', 201)), [true]);
  assert.deepEqual(odd(...usual, tx(1, 'expense', 200)), [false]);
  assert.deepEqual(odd(...usual.slice(1), tx(1, 'expense', 999)), [false]);
  assert.deepEqual(odd(...usual, tx(1, 'income', 999)), [false], '收入跟收入比，不拿支出的平常來比');
  assert.deepEqual(odd(...usual, tx(2, 'expense', 5000, { oneOff: true }), tx(3, 'expense', 5000, { oneOff: true }), tx(1, 'expense', 201)), [true]);
  assert.deepEqual(odd(...usual, tx(5, 'expense', 1000), tx(1, 'expense', 230)), [true], '四個月取中間兩個的平均＝110');
});

test('百分比加起來剛好 100；很小的一類也可以是 0', () => {
  assert.deepEqual(shares([1, 1, 1], 3), [34, 33, 33]);
  assert.deepEqual(shares([995, 4, 1], 1000), [100, 0, 0]);
  assert.ok(.1 + .2 > .3);
  assert.deepEqual(shares([.3, .1 + .2, .3], .9), [34, 33, 33], '一樣多、只是加起來的尾數不同：多出來的 1% 照樣給第一個');
  assert.ok(14_500 / 100_000 * 100 < 14.5);
  assert.deepEqual([shares([14_500, 85_500], 100_000), shares([85_500, 14_500], 100_000)], [[14, 86], [86, 14]], '小數一樣大、只是除出來的尾數不同：給金額大的，不看誰在前面');
  assert.deepEqual(shares([282, 95, 58, 620, 8], 1063), [27, 9, 5, 58, 1], '先看小數，不是先看金額：占 58.3% 的還是 58');
});

test('最上面那幾格：欠得比有的多、沒有資產、沒有支出紀錄、沒有前月紀錄，都有話說，不會寫出 NaN 或 Infinity', () => {
  const deep = summaryOf(ledger({ accounts: [{ name: 'a', type: 'cash', balance: 1_000_000 }, { name: 'b', type: 'liability', balance: -2_500_000 }] }));
  const top = words(overviewTopHtml(deep, deps));
  assert.match(top, /總資產 100\.0 萬 2026\/12\/20（日） 淨資產 −150\.0 萬 總負債 250\.0 萬 0% 250% 本月淨資產變動 尚無上月基準/);
  assert.match(overviewTopHtml(deep, deps), /class="own" style="[^"]*flex:0\.0"><\/b><b class="debt" style="[^"]*flex:100\.0"/, '長條整條都是負債');
  assert.equal(monthsLink(overviewTopHtml(deep, deps)), '可支應生活： —');
  assert.match(top, /無融資 自訂上限： 1\.30×/);
  assert.match(top, /前月現金流 尚未記帳 \d{4} 年 \d{1,2} 月$/);
  const none = summaryOf(ledger());
  assert.doesNotMatch(overviewTopHtml(none, deps), /ov-share|ov-ring|NaN|Infinity/);
  assert.match(words(allocationHtml(none.overview.classes, 0, deps)), /還沒有資產資料/);
  const down = { amount: -50_000, pct: -1.25, current: { date: on(0), netWorth: 1 }, previous: { date: on(1), netWorth: 2 } };
  const since = (/** @type {string} */ date) => screen('change', { ...none, change: { ...down, currentMonth: '2026-12', amount: -50_000, current: { date: '2026-12-19', netWorth: 950_000 }, previous: { date, netWorth: 1_000_000 } } });
  assert.match(since('2026-11-30').said, /^−5\.0 萬 截至 12 月 19 日，淨資產比上月底減少約 5\.0%。 11\/30 · 上月底 100 萬 12\/19 · 現在 95 萬 /);
  assert.match(since('2026-11-05').said, /^−5\.0 萬 截至 12 月 19 日，淨資產比 11 月 5 日減少約 5\.0%。 11\/5 · 上月最後一次紀錄 100 萬 12\/19 · 現在 95 萬 /, '月底那天沒開 App：寫真正比的那一天');
  assert.match(since('').said, /淨資產比上個月最後一次紀錄減少約 5\.0%。 上月最後一次紀錄 100 萬 12\/19 · 現在 95 萬 /, '舊資料沒有記是哪一天');
  assert.match(since('2026-11-30').html, /class="fd-amount fd-neg"/, '少了是紅的');
  assert.match(screen('change', { ...none, change: NO_CHANGE }).said, /^缺少上個月的快照，暫時無法比較。$/);
  const tile = (/** @type {number} */ amount, /** @type {number|null} */ pct) => overviewTopHtml({ ...none, change: { ...down, amount, pct } }, { ...deps, icon: name => `(${name})` }).match(/本月淨資產變動.*?<p class="(.*?)<\/p>/)?.[1];
  assert.equal(tile(-50_000, -1.25), 'ov-v neg">−5.0<small>萬</small><em class="down">(trending)−1.3%</em>');
  assert.equal(tile(50_000, 1.25), 'ov-v pos">+5.0<small>萬</small><em>(trending)+1.3%</em>');
  assert.equal(tile(0, 0), 'ov-v ">0.0<small>萬</small><em>0.0%</em>', '沒有變就沒有箭頭');
  assert.equal(tile(50_000, null), 'ov-v pos">+5.0<small>萬</small>', '上個月是 0，除不出增減率');
});

test('以前記錯的月份：有才在本月淨資產變動的視窗多一行；清單寫得出哪幾個月、從多少改成多少；寫成萬對不上差多少的，整列寫到元', () => {
  const clean = summaryOf(ledger());
  const compared = { currentMonth: '2026-12', amount: 390_000, pct: 9.4, current: { month: '2026-12', date: '2026-12-23', netWorth: 4_518_299 }, previous: { month: '2026-11', date: '2026-11-27', netWorth: 4_128_299 } };
  assert.doesNotMatch(screen('change', { ...clean, change: compared }).html, /fixes/);
  const s = { ...clean, monthFixes: [{ month: '2026-10', date: '2026-10-31', changes: [['淨資產', 4_276_394, 4_206_394]] },
    { month: '2026-11', date: '2026-11-27', changes: [['淨資產', 4_128_299, 4_248_299], ['投資組合市值', 3_277_777, 3_277_000], ['投資組合投入', 700, 770]] }] };
  for (const change of [compared, NO_CHANGE]) assert.match(screen('change', { ...s, change }).said, /有 2 個月記的不是那個月最後的數字。 看清單$/);
  const list = screen('fixes', s);
  assert.deepEqual(rowsOf(list.html, '<tr[^>]*>([\\s\\S]*?)</tr>'), ['月份 原本記的 改成 差多少', '2026 年 10 月 10/31 淨資產 428 萬 421 萬 −7.0 萬', '2026 年 11 月 11/27 淨資產 413 萬 425 萬 +12 萬', '投資組合市值 3,277,777 元 3,277,000 元 −777 元', '投資組合投入 700 元 770 元 +70 元']);
  assert.match(list.html, /<td title="4,276,394 元">428 萬<\/td><td title="4,206,394 元">421 萬<\/td><td class="fd-neg" title="−70,000 元">/, '滑過去看得到完整的數字；變少的是紅的');
  assert.match(list.said, /^App 每個月留一筆數字.*以前的版本.*下面這幾個月.*帳戶、持股和每天的紀錄都不會動。 改了沒有「復原」可以按。 先不改 照清單改正$/);
  assert.match(list.html, /role="alert" hidden><\/p>/);
  const again = screen('fixes', { ...s, monthFixes: [{ ...s.monthFixes[0], month: '<i>' }] }, { alert: '沒有改成：<b>' });
  assert.match(again.html, /role="alert">沒有改成：&lt;b/);
  assert.match(again.html, /<b>&lt;i>/, '月份是帳本裡的字');
  assert.match(screen('fixes', s, { busy: true }).html, /data-act="fix-months"[^>]* disabled>改正中…</);
});

test('以前記錯的月份：清單上每一列的三個數字，要嘛都寫萬、要嘛都寫元；「改成」減掉「原本記的」就是「差多少」', () => {
  const clean = summaryOf(ledger()), read = (/** @type {string} */ text) => Number(text.replace(/[^\d.−]/g, '').replace('−', '-')) * (text.endsWith('萬') ? 10_000 : 1);
  /** @type {[string, number, number][]} */ const changes = [];
  // 大的、十萬上下、零、負的；一次走 500 元才踩得到剛好半萬的。差多少從幾百元到幾百萬，正負都有
  for (const start of [7_000_000, 85_000, 0, -5_000, -105_000, -7_010_000]) for (let from = start; from <= start + 20_000; from += 500) {
    for (const by of [700, 7_700, 10_000, 10_001, 11_000, 17_000, 70_000, 124_000, 7_777_000]) changes.push(['淨資產', from, from + by], ['淨資產', from, from - by]);
  }
  const cells = rowsOf(screen('fixes', { ...clean, monthFixes: [{ month: '2026-11', date: '2026-11-27', changes }] }).html, '<td[^>]*>([^<]*)</td>'), wrong = [], units = { 萬: 0, 元: 0 };
  assert.equal(cells.length, changes.length * 3);
  for (let i = 0; i < cells.length; i += 3) {
    const row = cells.slice(i, i + 3), [was, now, gap] = row.map(read), unit = /** @type {'萬'|'元'} */ (row[0].at(-1));
    units[unit]++;
    // 不到一萬的寫成 0.7 萬、0.0 萬也不行：別的地方都寫元
    if (row.some(cell => !cell.endsWith(` ${unit}`) || /^[+−]?0\.\d 萬/.test(cell)) || Math.round(now - was - gap)) wrong.push(row.join(' '));
  }
  assert.deepEqual(wrong, []);
  // 對得上的照樣寫萬，不是全部退成元；負的也是
  assert.ok(units.萬 > 700 && units.元 > 700, JSON.stringify(units));
  assert.deepEqual(rowsOf(screen('fixes', { ...clean, monthFixes: [{ month: '2026-11', date: '2026-11-27', changes: [['淨資產', -777_000, -707_000]] }] }).html, '<td[^>]*>([^<]*)</td>'), ['−78 萬', '−71 萬', '+7.0 萬']);
});

/** 對帳單匯入的一列，備註印著對方帳號。 @param {number} n 往前第幾個月 @param {number} amount */
const wired = (n, amount, more = {}) => tx(n, 'expense', amount, { source: 'bank', dir: 'out', account: '台新', category: '其他', subcategory: '未分類', summary: '跨行轉出', bankSummary: '跨行轉出', bankNote: '006-90020001****7702', ...more });

test('這是你登記的帳戶嗎：一個對方帳號一題，寫得出是哪幾筆、現在算成什麼、登記的是哪一個；另外有幾筆不動；兩個選項各會改什麼，照沒認出來的和已經算成內轉的各幾筆寫', () => {
  const twins = [{ id: 'a', name: '合庫<i>', type: 'cash', balance: 7, accountNo: '90020001237702' }, { id: 'b', name: '舊的', type: 'cash', balance: 7, accountNo: '7702' }];
  const s = summaryOf(ledger({ accounts: twins, transactions: [wired(1, 70_000), wired(2, 700, { type: 'income', dir: 'in', subcategory: '其他收入', summary: '', account: '台新<b>' }), wired(3, 7, { type: 'transfer', category: '內轉', subcategory: '內轉出', summary: '轉帳<u>' }), wired(4, 27_000, { category: '居住<i>', subcategory: '房貸' })] }));
  const day = (/** @type {number} */ n) => on(n).replaceAll('-', '/'), it = screen('own', s);
  assert.equal(it.title, '這是你登記的帳戶嗎？');
  assert.match(it.html, /<legend>對方帳號 006-90020001\*\*\*\*7702，就是你登記的「合庫&lt;i>」或「舊的」嗎？<\/legend>/);
  assert.deepEqual(rowsOf(it.html, '<li>([\\s\\S]*?)</li>'), [`${day(1)} 跨行轉出 台新 −70,000 元`, `${day(2)} （沒有摘要） 台新&lt;b> +700 元`, `${day(4)} 跨行轉出 台新 居住&lt;i>・房貸 −27,000 元`, `${day(3)} 轉帳&lt;u> 台新 內轉 −7 元`]);
  assert.deepEqual([...it.html.matchAll(/<b class="([\w-]*)">[−+]/g)].map(m => m[1]), ['fd-neg', 'fd-pos', 'fd-neg', 'in'], '支出紅、收入綠、內轉灰');
  assert.doesNotMatch(it.html, /<i>|<u>|<b>>/, '帳戶名稱和摘要是帳本裡的字，不會變成網頁元素');
  const options = (/** @type {any} */ asks = s.ownTransfers) => rowsOf(screen('own', s, {}, { asks }).html, '<label[^>]*>([\\s\\S]*?)</label>'), [q] = s.ownTransfers;
  assert.deepEqual(options(), ['是，同一個帳戶 其他 3 筆也改成內轉，以後匯入的也是。', '不是，剛好像 1 筆「內轉」改回支出或收入，不再問。']);
  assert.deepEqual(options([{ ...q, rows: q.rows.slice(0, 2) }]), ['是，同一個帳戶 這 2 筆改成內轉，以後匯入的也是。', '不是，剛好像 照舊算支出或收入，不再問。']);
  assert.deepEqual(options([{ ...q, rows: q.rows.slice(3) }]), ['是，同一個帳戶 照舊算內轉，以後匯入的也是。', '不是，剛好像 1 筆「內轉」改回支出或收入，不再問。']);
  assert.match(screen('own', s, {}, { asks: [{ ...q, acct: '"<b>', rows: [] }] }).html, /<legend>對方帳號 &quot;&lt;b>，[\s\S]*data-acct="&quot;&lt;b>"/);
  assert.doesNotMatch(it.said, /另外 \d+ 筆/);
  assert.match(screen('own', s, {}, { asks: [{ ...q, kept: 7, names: [] }] }).said, /對方帳號 006-90020001\*\*\*\*7702，是你自己的帳戶嗎？ .* 同一個帳號另外 7 筆已經分過類別，不動。 是，同一個帳戶/, '那個帳戶已經刪掉了，沒有名字可以寫');
});

test('這是你登記的帳戶嗎：沒選不能存，選了就能；存的時候都停住；說得出沒改成的原因。剛改的那一筆跟之前的回答相反時，換一種說法', () => {
  const s = summaryOf(ledger({ accounts: [{ name: '合庫', type: 'cash', balance: 7, accountNo: '7702' }], transactions: [wired(1, 7)] })), acct = '006-90020001****7702';
  const button = (/** @type {any} */ state) => screen('own', s, state).html.match(/<button[^>]*data-act="own-save"[^>]*>[^<]*/)?.[0].replace(/^<button[^>]*?( disabled)?>/, '$1|'), checked = (/** @type {any} */ state) => [...screen('own', s, state).html.matchAll(/value="(true|false)"[^>]* checked/g)].map(m => m[1]);
  assert.deepEqual([button({}), checked({})], [' disabled|儲存答案', []], '不先幫他選好');
  for (const pick of [true, false]) assert.deepEqual([button({ picks: new Map([[acct, pick]]) }), checked({ picks: new Map([[acct, pick]]) })], ['|儲存答案', [String(pick)]]);
  const busy = screen('own', s, { picks: new Map([[acct, true]]), busy: true }).html;
  assert.equal(button({ picks: new Map([[acct, true]]), busy: true }), ' disabled|儲存中…');
  assert.match(busy, /<fieldset class="bk-ask" disabled>[\s\S]*data-act="back"[^>]* disabled>/);
  assert.match(screen('own', s).html, /role="alert" hidden><\/p>/);
  assert.match(screen('own', s, { alert: '沒有改成：<b>' }).html, /role="alert">沒有改成：&lt;b/);
  const first = screen('own', s).said, again = screen('own', s, {}, { asks: s.ownTransfers, again: true }).said;
  assert.match(first, /^對方帳號的最後幾碼，跟你登記的帳戶一樣，也可能只是剛好像，所以請你選。.*帳戶餘額不會動。 選錯了 到「銀行收支」找其中一筆，按「編輯」改過來，.*要先按「內轉」才看得到。 之後再說 儲存答案$/);
  assert.match(again, /^你剛改的那一筆，跟你之前的回答不一樣，所以 其餘的再問你一次 。 .*先不改 儲存答案$/);
});

test('前月現金流：有幾筆可能是在他登記的帳戶之間轉的，就多一行；別的月份、標成一次性的、已經算成內轉的都不算在那一行裡', () => {
  const accounts = [{ name: '合庫', type: 'cash', balance: 7, accountNo: '7702' }], said = (/** @type {any[]} */ ...transactions) => screen('flow', summaryOf(ledger({ accounts, transactions: [tx(1, 'income', 77_000), ...transactions] }))).said;
  assert.match(said(wired(1, 7), wired(1, 70, { id: 700 }), wired(2, 700), wired(1, 1, { oneOff: true }), wired(1, 2, { type: 'transfer', category: '內轉', subcategory: '內轉出' })), /有 2 筆可能是在你登記的帳戶之間轉的，現在算在裡面。 看清單/);
  for (const row of [wired(2, 7), wired(1, 7, { oneOff: true }), wired(1, 7, { bankNote: '房租' })]) assert.doesNotMatch(said(row), /看清單/, row.bankNote);
});

test('融資槓桿：沒借款、借款中、超過上限、賠光都寫得對；指針不會跑出儀表', () => {
  const lev = (/** @type {number} */ stock, /** @type {number} */ cash, /** @type {number} */ levCapPct = 1.3) => summaryOf(ledger({ settings: { levCapPct, ib: { lastEquity: { stock, cash } } } }));
  const tile = (/** @type {any} */ s) => words(overviewTopHtml(s, deps)).replace(/.*(融資槓桿.*) 前月現金流.*/, '$1');
  assert.match(tile(lev(1200, -200)), /^融資槓桿 1\.20× 自訂上限： 1\.30× 1\.00 1\.30$/);
  assert.match(tile(lev(1500, -500)), /^融資槓桿 1\.50× 超過上限，停借新錢/);
  assert.match(tile(lev(1070, -70, 1.05)), /^融資槓桿 1\.07× 超過上限，停借新錢/, '上限訂得比 1.1 倍低，超過了一樣要講');
  assert.match(tile(lev(500, -600)), /^融資槓桿 淨值為負 借款比股票還多，請確認 IBKR/);
  const tip = (/** @type {number} */ v, /** @type {number} */ cap) => /<path d="M0 0 L([\d.-]+) ([\d.-]+)"/.exec(gauge(v, cap))?.slice(1).map(n => Math.abs(Number(n)) < .05 ? 0 : Number(n));
  assert.deepEqual(tip(1, 1.3), [-45, 0]);
  assert.deepEqual(tip(Infinity, 1.3), [45, 0]);
  assert.deepEqual(tip(1, 1), [-45, 0], '上限設成 1 倍時不可以除以 0');
  for (const [v, cap] of [[1, 1], [1.2, 1], [Infinity, 1.3]]) assert.doesNotMatch(gauge(v, cap), /NaN|Infinity/);
});

test('資產配置：沒有的類別也列出來但不佔位子；點一類看裡面全部列出；名字裡的標籤不會變成網頁元素', () => {
  const s = summaryOf(ledger({ accounts: [...Array.from({ length: 8 }, (_, i) => ({ name: i ? `帳戶${i}` : '<img src=x>', type: 'cash', class: '現金', balance: 100_000 * (8 - i) })), { name: '屋', type: 'property', class: '房產', balance: 3_600_000 }] }));
  const html = allocationHtml(s.overview.classes, s.assets, deps);
  assert.match(words(html), /現金 360\.0 萬 50% 房產 360\.0 萬 50% 股票 — — 債券 — — 黃金 — —$/, '一樣多的照原本的類別順序，沒有的排最後');
  assert.equal(html.match(/<circle data-c=/g)?.length, 2);
  const shut = screen('alloc', s);
  assert.match(shut.said, /^總資產 720 萬 類別 金額 占比 現金 360 萬 50% 房產 360 萬 50% 股票 — — 債券 — — 黃金 — — 占比怎麼算/);
  assert.equal(shut.html.match(/data-act="pick"/g)?.length, 2, '沒有的類別點不開');
  const cash = screen('alloc', s, { pick: '現金' });
  assert.match(cash.said, /現金明細 &lt;img src=x> 80 萬 帳戶1 70 萬 帳戶2 60 萬 帳戶3 50 萬 帳戶4 40 萬 帳戶5 30 萬 帳戶6 20 萬 帳戶7 10 萬 占比怎麼算/, '八筆全部列出');
  assert.doesNotMatch(cash.html, /<img src=x/);
  assert.match(screen('assets', s).said, /^720 萬 名下所有資產的台幣總值，還沒扣掉負債。 現金 銀行、券商和手邊的現金 360 萬 房產 360 萬 借款列在負債/);
});

test('資產配置：清單由金額大排到小，圓環從十二點鐘順時鐘也是同一個順序', () => {
  const classes = [['股票', 77_000], ['現金', 370_000], ['債券', 0], ['房產', 1_700_000], ['黃金', 7_000]].map(([name, value]) => ({ name, value }));
  const html = allocationHtml(/** @type {any} */ (classes), 2_154_000, deps);
  const order = ['房產', '現金', '股票', '黃金'];
  assert.deepEqual([...html.matchAll(/<li data-c="([^"]+)"/g)].map(m => m[1]), order);
  assert.match(html, /<li class="none"><i><\/i><b>債券<\/b>[\s\S]*<\/ul>/, '沒有金額的排在最後');
  // 圓環每一段的起點（dashoffset 是負的已畫長度）照順序越來越遠，十二點鐘起算（rotate(-90)）
  const arcs = [...html.matchAll(/<circle data-c="([^"]+)"[^>]*stroke-dashoffset="([-\d.]+)"/g)].map(m => [m[1], -Number(m[2])]);
  assert.deepEqual(arcs.map(a => a[0]), order);
  assert.ok(arcs.every((a, i) => i === 0 || a[1] > arcs[i - 1][1]));
  assert.equal(classes[0].name, '股票', '不改到傳進來的陣列');
  // 一樣多的照傳進來的順序（不另外照名字排）：同一組換個順序傳，兩次都要照傳進來的
  const tie = (/** @type {string[]} */ names) => [...allocationHtml(/** @type {any} */ (names.map(name => ({ name, value: 70_000 }))), 140_000, deps).matchAll(/<li data-c="([^"]+)"/g)].map(m => m[1]);
  assert.deepEqual([tie(['現金', '房產']), tie(['房產', '現金'])], [['現金', '房產'], ['房產', '現金']]);
});

test('可支應生活：所有現金除以平常支出，拉動支出、收入、外幣會跟著算；跟卡片與提醒用同一個數字', () => {
  const s = summaryOf(ledger({ accounts: [{ name: '台幣', type: 'cash', balance: 150_000 }, { name: '美元', type: 'cash', currency: 'USD', balance: 1000 }], transactions: [1, 2, 3].map(n => tx(n, 'expense', 50_000)) }));
  assert.equal(monthsLink(overviewTopHtml(s, deps)), '可支應生活： 3 個月', '整行都在連結裡，不是只有「可支應生活」四個字');
  const red = (/** @type {number} */ emergencyFundMonths) => /data-ov="months">可支應生活：<b class="neg">/.test(overviewTopHtml({ ...s, overview: { ...s.overview, living: { ...s.overview.living, goal: emergencyFundMonths } } }, deps));
  assert.deepEqual([red(6), red(3)], [true, false], '不到目標才標紅');
  assert.ok(s.reminders.some((/** @type {any} */ r) => r.key === 'emergency-fund-low' && /3\.6 個月/.test(r.detail)));
  const base = info('months', s);
  assert.equal(base.value, '3 個月');
  assert.match(base.said, /^所有現金 18\.0 萬 ÷ 平均每月支出 5 萬 ＝ 可支應時間 3 個月 目標 6 個月 還差 3 個月 5 萬 沒有收入$/);
  assert.match(base.controls, /data-toggle="foreign"/);
  assert.equal(info('months', s, { foreign: false }).value, '3 個月');
  assert.match(info('months', s, { foreign: false }).said, /^台幣現金 15\.0 萬/);
  assert.equal(info('months', s, { spend: 3 }).value, '6 個月');
  assert.equal(info('months', s, { income: 3 }).value, '9 個月');
  assert.equal(info('months', s, { income: 5 }).value, '用不完');
  assert.doesNotMatch(base.notes, /可能偏高/);
  const none = info('months', summaryOf(ledger({ accounts: [{ name: '台幣', type: 'cash', balance: 1 }] })));
  assert.equal(none.value, '—');
  assert.equal(none.controls.includes('data-toggle'), false, '沒有外幣就不放那個開關');
  const cardOnly = summaryOf(ledger({ accounts: [{ name: '台幣', type: 'cash', balance: 1 }], transactions: [1, 2, 3].map(n => tx(n, 'expense', 900, { ledger: 'card' })) }));
  assert.match(info('months', cardOnly).notes, /可能偏高：信用卡花的比銀行支出還多/);
});

test('可支應生活：目標月數打 0，視窗只說能撐多久，不提目標、不分紅綠；格子一個月一格', () => {
  const s = summaryOf(ledger({ settings: { emergencyFundMonths: 0 }, accounts: [{ name: '台幣', type: 'cash', balance: 350_000 }], transactions: [1, 2, 3].map(n => tx(n, 'expense', 50_000)) }));
  const boxes = (/** @type {string} */ html) => html.match(/<div class="oi-months" aria-hidden="true">(.*?)<\/div>/)?.[1], seen = info('months', s);
  assert.equal(seen.value, '7 個月');
  assert.equal(seen.said, '所有現金 35.0 萬 ÷ 平均每月支出 5 萬 ＝ 可支應時間 7 個月 5 萬 沒有收入');
  assert.match(seen.live, /<span class=""><small>可支應時間/);
  assert.equal(boxes(seen.live), '<i class=""></i>'.repeat(7));
  const plenty = info('months', s, { income: 7 });
  assert.equal(plenty.said, '所有現金 35.0 萬 ÷ 每月不夠的 沒有不夠 ＝ 可支應時間 用不完 收入比支出多，現金不會變少 5 萬 7 萬');
  assert.equal(boxes(plenty.live), '<i class=""></i>'.repeat(36));
});

test('可支應生活：剛好整除時，卡片、視窗、提醒都算成同一個月數；每月只花幾百元時寫元，不寫 0 萬', () => {
  for (const [spend, goal, label] of /** @type {[number, number, string][]} */ ([[32_000, 6, '6 個月'], [49_000, 3, '3 個月'], [57_000, 12, '1 年']])) {
    const s = summaryOf(ledger({ settings: { emergencyFundMonths: goal }, accounts: [{ name: '台幣', type: 'cash', balance: spend * goal }], transactions: [1, 2, 3].map(n => tx(n, 'expense', spend)) }));
    const top = overviewTopHtml(s, deps), shown = info('months', s);
    assert.equal(monthsLink(top), `可支應生活： ${label}`, String(spend));
    assert.equal(shown.value, label);
    assert.doesNotMatch(shown.live + top, /class="bad"|：<b class="neg"/);
    assert.equal(s.reminders.some((/** @type {any} */ r) => r.key === 'emergency-fund-low'), false);
    assert.equal(info('months', s, { spend: spend / 10_000 }).value, label, '拉桿停在同一個數字');
  }
  const small = summaryOf(ledger({ accounts: [{ name: '台幣', type: 'cash', balance: 100_000 }], subscriptions: [{ name: '影音', amount: 390, cycle: 'monthly', status: 'active' }] }));
  const shown = info('months', small);
  assert.equal(shown.value, '21 年 4 個月');
  assert.equal(shown.lead, '假設從今天起沒有收入，每月仍支出 390 元。');
  assert.match(shown.said, /÷ 平均每月支出 390 元 ＝/);
  assert.doesNotMatch(shown.lead + shown.said, / 0 萬/);
});

test('融資槓桿寫明借款是哪天同步的：卡片一句、視窗標題與說明各一句；超過上限時卡片那句讓給警告', () => {
  const year = NOW.getFullYear() - 1, lastSync = new Date(year, 10, 20, 9).toISOString();   // 用去年：今年還沒到的日子，算式會當成時鐘錯了、不採用
  const lev = (/** @type {number} */ cash, more = {}) => summaryOf(ledger({ settings: { ib: { lastSync, lastEquity: { stock: 1200, cash, date: `${year}1119`, positions: [{ symbol: '<B>X</B>', quantity: 7, value: 700 }, { symbol: 'Y', quantity: 5, value: 500 }] }, ...more } },
    holdings: [['<b>X</b>', 7], ['Y', 5, new Date(year, 11, 7, 9).toISOString()]].map(([symbol, quantity, priceAt]) => ({ symbol, name: 'X', currency: 'USD', price: 100, quantity, avgCost: 1, source: 'ib', quoteSymbol: 'Q', ...(priceAt && { priceAt }) })) }));
  const sub = (/** @type {any} */ s) => words(/<h2[^>]*>(?:(?!<h2)[\s\S])*融資槓桿[\s\S]*?<p class="ov-sub[^"]*">([\s\S]*?)<\/p>/.exec(overviewTopHtml(s, deps))?.[1] ?? '');
  assert.equal(sub(lev(-200)), `借款是 ${year}/11/20 同步的`);
  assert.equal(sub(lev(-600)), '超過上限，停借新錢');
  assert.equal(sub(lev(0)), '自訂上限： 1.30×', '沒有借款就沒有哪天借的');
  assert.equal(sub(lev(-200, { lastSync: null })), '自訂上限： 1.30×', '不知道日期就不寫');
  const shown = screen('leverage', lev(-200));
  assert.equal(shown.date, `IBKR 帳戶・借款 ${year}/11/20 同步`);
  assert.ok(shown.said.includes(`股票市值 ${year}/11/20 同步的股數，乘最近的股價（到 ${year}/12/7 09:00；休市時是收盤價）。&lt;b>X&lt;/b> 還是舊的股價：到「投資組合」按「更新報價」再抓一次；還是不行，就檢查報價代號（那一國正好放假的話不用管）。 借款 ${year}/11/20 同步的金額（報表到 ${year}/11/19）。還款或買賣之後，等隔天 IBKR 出了報表，再按一次「IBKR 同步」才會換。`), shown.said);
  const none = screen('leverage', lev(0));
  assert.deepEqual([none.date, /同步|報價代號/.test(none.said)], ['IBKR 帳戶', false], '沒有借款就不用說明哪天的');
  const undated = screen('leverage', lev(-200, { lastSync: null }));
  assert.equal(undated.date, 'IBKR 帳戶');
  assert.match(undated.said, /股票市值 上次同步的股數，乘最近的股價（到 \d+\/12\/7 09:00；休市時是收盤價）。.* 借款 上次同步的金額（報表到 \d+\/11\/19）。還款或買賣之後/, '沒記到是哪天同步的，數字還是報表的');
  const byCash = screen('leverage', summaryOf(ledger({ holdings: [{ symbol: 'X', name: 'X', currency: 'USD', price: 100, quantity: 12, avgCost: 1, source: 'ib', quoteSymbol: 'X' }],
    accounts: [{ id: 'cash', name: 'IBKR 現金', type: 'cash', class: '現金', currency: 'USD', ibCashCur: 'USD', balance: -200 }] })));
  assert.match(byCash.said, /股票市值 IBKR 持股的股數，乘投資組合上的現價。.* 借款 IBKR 現金帳戶裡的負餘額。(?!還款)/, '沒有報表可用：等隔天的報表也不會換，不要叫人等');
});

test('融資槓桿的試算：跌多少會碰到自訂上限、拉桿每一格的槓桿與判斷；沒有股票、賠光都說算不出來', () => {
  const s = summaryOf(ledger({ settings: { ib: { lastEquity: { stock: 1200, cash: -200 } } } }));
  const shown = screen('leverage', s);
  assert.match(shown.said, /^1\.20 × 每 100 元自有資金，約持有 120 元股票。 股票市值 3\.6 萬 自有資金 3\.0 萬 自訂上限 1\.30×/);
  assert.match(shown.said, /約跌 28% 達上限/, '(1.3×3 萬 − 3.6 萬) ÷ (3.6 萬 × 0.3)＝27.8%');
  const at = (/** @type {number} */ drop) => { const p = shown.patch({ drop }); return [p.ratio.text, p.verdict.text, p.outcome.attr['data-state']]; };
  assert.deepEqual(at(20), ['1.26×', '低於自訂上限', 'under']);
  assert.deepEqual(at(30), ['1.31×', '高於自訂上限', 'over']);
  assert.match(shown.patch({ drop: 30 })['drop-input'].attr['aria-valuetext'], /^股價下跌 30%，試算槓桿 1\.31×，高於自訂上限$/, '報讀的跟畫面上同一句');
  assert.match(screen('leverage', s, { cap: 1.5 }).said, /自訂上限 1\.50×/, '試算上限只換這一個畫面');
  assert.equal(s.overview.broker.cap, 1.3, '不改到總覽的資料');
  for (const none of [summaryOf(ledger()), summaryOf(ledger({ settings: { ib: { lastEquity: { stock: 0, cash: -600 } } } }))]) {
    const it = screen('leverage', none);
    assert.match(it.said, /^目前沒有股票市值，或自有資金不足，無法計算槓桿。$/);
    assert.equal(it.live, undefined, '沒有拉桿');
  }
});

test('淨資產的試算：用現金還債，兩邊一起變少、淨資產不變；還清後負債是零、長條只剩淨資產', () => {
  const s = summaryOf(ledger({ accounts: [{ name: 'a', type: 'cash', balance: 500_000 }, { name: 'b', type: 'liability', balance: -200_000 }] }));
  const shown = screen('net', s), max = Number(/id="fd-pay"[^>]*max="(\d+)"/.exec(shown.html)?.[1]);
  assert.equal(max, 200, '20 萬一格 1,000 元，最後一格剛好還清');
  assert.match(shown.said, /0 元 還清 20 萬/);
  const paid = shown.patch({ pay: max });
  assert.deepEqual([paid.paid.text, paid['assets-after'].text, paid['debt-after'].text, paid['net-after'].text], ['20 萬', '30 萬', '0 元', '30 萬']);
  assert.deepEqual([paid['net-share'].text, paid['debt-share'].text, paid['debt-bar'].hidden, paid['net-bar'].hidden], ['100%', '0%', true, false], '還清後');
  assert.match(paid['pay-input'].attr['aria-valuetext'], /^還款 20 萬，剩餘負債 0 元，淨資產 100%，負債 0%$/);
  const start = shown.patch({ pay: 0 });
  assert.deepEqual([start['net-share'].text, start['debt-share'].text, start['debt-after'].text], ['60%', '40%', '20 萬'], '沒動拉桿時是現在的比例');
});

test('淨資產的試算：沒有負債時拉桿關著；現金不夠還清時最多還到現金用完，兩端寫「可用現金」；欠得比有的多時不畫比例', () => {
  const free = screen('net', summaryOf(ledger({ accounts: [{ name: 'a', type: 'cash', balance: 500_000 }] })));
  assert.match(free.html, /id="fd-pay"[^>]*max="0"[^>]*disabled/, '沒有負債');
  assert.match(free.said, /0 元 無負債/);
  assert.deepEqual([free.patch({ pay: 0 })['net-share'].text, free.patch({ pay: 0 })['debt-bar'].hidden], ['100%', true]);
  const short = summaryOf(ledger({ accounts: [{ name: 'a', type: 'cash', balance: 77_000 }, { name: '屋', type: 'property', balance: 7_000_000 }, { name: 'b', type: 'liability', balance: -1_700_000 }] }));
  const it = screen('net', short), steps = Number(/id="fd-pay"[^>]*max="(\d+)"/.exec(it.html)?.[1]);
  assert.match(it.said, /0 元 可用現金 77,000 元/, '現金不足');
  assert.equal(steps, 770, '7.7 萬一格 100 元');
  assert.deepEqual([it.patch({ pay: steps }).paid.text, it.patch({ pay: steps })['debt-after'].text], ['77,000 元', '162 萬'], '最多還到現金用完');
  const deep = screen('net', summaryOf(ledger({ accounts: [{ name: 'a', type: 'cash', balance: 100_000 }, { name: 'b', type: 'liability', balance: -250_000 }] })));
  const p = deep.patch({ pay: 0 });
  assert.deepEqual([p.graph.hidden, p.unavailable.hidden, p.unavailable.text], [true, false, '負債高於總資產，請看下方金額。']);
  assert.match(deep.html, /class="fd-amount fd-neg"/);
});

test('調整收支分類：收入、支出分開列，一頁四筆、一筆兩個選擇，一次性先選好；名字會跳脫；草稿只改這個畫面的數字', () => {
  const s = summaryOf(ledger({ transactions: [tx(1, 'income', 90_000, { summary: '<b>賣車', oneOff: true }), ...Array.from({ length: 8 }, (_, i) => tx(1, 'expense', 10_000 * (i + 1)))] }));
  const out = screen('edit', s, { draft: new Map(), income: false });
  assert.match(out.said, /^調整後的日常淨額 −360,000 元 尚未調整 收入 1 筆 支出 8 筆 /);
  assert.equal(out.html.match(/class="fd-editrow/g)?.length, 4);
  assert.match(out.said, /1 \/ 2 頁/);
  assert.equal(screen('edit', s, { draft: new Map(), income: false, page: 1 }).html.match(/class="fd-editrow/g)?.length, 4, '第二頁');
  const inc = screen('edit', s, { draft: new Map(), income: true });
  assert.match(inc.html, /data-act="choice"[^>]*data-once="true"[^>]*aria-pressed="true"/, '標過一次性的先選好');
  assert.ok(!inc.html.includes('<b>賣車') && inc.html.includes('&lt;b>賣車'), '名字要跳脫');
  const id = s.overview.flow.items.find((/** @type {any} */ each) => each.type === 'income').id;
  const moved = screen('edit', s, { draft: new Map([[id, false]]), income: true });
  assert.match(moved.said, /^調整後的日常淨額 −270,000 元 調整 1 筆 · 淨額 \+90,000 元/);
  assert.match(screen('flow', s).said, /^−360,000 元/, '沒存之前前月現金流照舊');
  assert.match(screen('flow', summaryOf(ledger())).said, /還沒有銀行收支紀錄/);
});

test('前月每一筆都標成一次性：卡片與視窗都說沒有平常收支，不寫 +0；開關還在，標錯了打得回來', () => {
  const s = summaryOf(ledger({ transactions: [tx(1, 'income', 90_000, { oneOff: true }), tx(1, 'expense', 20_000, { oneOff: true })] }));
  const top = overviewTopHtml(s, deps), shown = screen('flow', s);
  assert.match(words(top), /前月現金流 沒有平常收支 \d{4} 年 \d{1,2} 月$/);
  assert.doesNotMatch(top, /ov-bars/);
  assert.match(shown.said, /^0 元 目前沒有列入日常收支的交易。 收入 0 元 支出 0 元 未計入的一次性收支 · 2 筆 \+70,000 元/);
  assert.doesNotMatch(shown.said, /\+0/);
  assert.match(shown.html, /data-go="edit"/, '標錯了打得回來');
  // 對照組：有一筆平常的就照算
  const mixed = summaryOf(ledger({ transactions: [tx(1, 'income', 90_000, { oneOff: true }), tx(1, 'expense', 20_000)] }));
  assert.match(overviewTopHtml(mixed, deps), /ov-bars/);
  assert.doesNotMatch(words(overviewTopHtml(mixed, deps)), /一次性/, '卡片上不寫一次性，點開的說明才列');
  assert.match(screen('flow', mixed).said, /^−20,000 元 這個月沒有列入日常的收入。 收入 0 元 支出 20,000 元 未計入的一次性收支 · 1 筆 \+90,000 元/);
});

test('前月現金流的卡片、它的說明視窗、日常收支走勢用同一個圖示；總覽用到的圖示都畫得出來', () => {
  const s = summaryOf(ledger()), named = { ...deps, icon: (/** @type {string} */ name) => `<svg data-icon="${name}"></svg>` };
  const html = overviewTopHtml(s, named) + allocationHtml(s.overview.classes, s.assets, named) + trendsHtml({ worth: { '1y': { daily: false, rows: [] } }, flow: [] }, 0, named);
  const before = (/** @type {string} */ title) => html.match(new RegExp(`data-icon="([^"]+)"></svg>(?:<[^>]+>)*${title}`))?.[1];
  const shown = screen('flow', s).icon;
  assert.deepEqual([before('前月現金流'), before('日常收支走勢')], [shown, shown]);
  const names = [...html.matchAll(/data-icon="([^"]+)"/g)].map(m => m[1]);
  assert.ok(names.length >= 6);
  for (const name of names) assert.match(icon(name), /<path|<rect|<circle|<ellipse/, name);
});

test('可支應生活滿一年就寫幾年幾個月：卡片跟說明視窗寫成同一個字', () => {
  assert.deepEqual([0, 1, 11, 12, 13, 24, 37].map(monthsLabel), ['0 個月', '1 個月', '11 個月', '1 年', '1 年 1 個月', '2 年', '3 年 1 個月']);
  const s = summaryOf(ledger({ accounts: [{ name: '台幣', type: 'cash', balance: 37 * 50_000 }], transactions: [1, 2, 3].map(n => tx(n, 'expense', 50_000)) }));
  assert.equal(monthsLink(overviewTopHtml(s, deps)), '可支應生活： 3 年 1 個月');
  assert.equal(info('months', s).value, '3 年 1 個月');
  assert.match(info('months', s).said, /＝ 可支應時間 3 年 1 個月/);
});

test('現金餘額旁的預備金勳章：到目標是綠的「充足」、不到是紅的「不足」、算不出月數就不放；不再放占總資產的圓環', () => {
  const at = (/** @type {number} */ months, goal = 6) => overviewTopHtml(summaryOf(ledger({ settings: { emergencyFundMonths: goal }, accounts: [{ name: '台幣', type: 'cash', balance: months * 50_000 }], transactions: [1, 2, 3].map(n => tx(n, 'expense', 50_000)) })), deps);
  const badge = (/** @type {string} */ html) => html.match(/<img class="ov-badge" src="([^"]+)" alt="([^"]+)">/)?.slice(1);
  assert.deepEqual(badge(at(6)), ['assets/fund-ok.svg', '預備金充足'], '剛好到目標算充足，跟數字不標紅同一條線');
  assert.deepEqual(badge(at(5)), ['assets/fund-low.svg', '預備金不足']);
  assert.deepEqual(badge(at(5, 3)), ['assets/fund-ok.svg', '預備金充足'], '看的是自己設的目標');
  assert.match(at(5), /data-ov="months">可支應生活：<b class="neg">/, '勳章紅的時候，月數也是紅的');
  const noSpend = overviewTopHtml(summaryOf(ledger({ accounts: [{ name: '台幣', type: 'cash', balance: 100_000 }] })), deps);
  assert.equal(monthsLink(noSpend), '可支應生活： —');
  assert.equal(badge(noSpend), undefined, '沒有支出紀錄就不亮綠的');
  assert.doesNotMatch(at(6) + at(5), /ov-ring|占總資產/);
  for (const months of [0, 5]) {
    assert.equal(badge(at(months, 0)), undefined, '目標打 0：不提醒，也不說夠不夠');
    assert.match(at(months, 0), /data-ov="months">可支應生活：<b>/, '月數也不標紅');
  }
});

test('「無融資」跟「尚未記帳」、「淨值為負」用同一級字', () => {
  const s = summaryOf(ledger({ accounts: [{ name: '台幣', type: 'cash', balance: 100_000 }] }));
  const html = overviewTopHtml(s, deps), cls = (/** @type {string} */ text) => html.match(new RegExp(`<p class="([^"]+)">${text}</p>`))?.[1];
  assert.equal(cls('無融資'), 'ov-v mid words');
  assert.equal(cls('尚未記帳'), 'ov-v mid words');
});

test('現金餘額、融資槓桿的卡片跟各自的說明視窗用同一個圖示；導覽列的銀行收支不跟著換', () => {
  const s = summaryOf(ledger({ accounts: [{ name: '台幣', type: 'cash', balance: 100_000 }] }));
  const html = overviewTopHtml(s, { ...deps, icon: (/** @type {string} */ name) => `<svg data-icon="${name}"></svg>` });
  const before = (/** @type {string} */ title) => html.match(new RegExp(`data-icon="([^"]+)"></svg>(?:<[^>]+>)*${title}`))?.[1];
  assert.deepEqual([before('現金餘額'), before('融資槓桿')], ['lucide-wallet', 'seesaw']);
  assert.deepEqual([screen('cash', s).icon, screen('leverage', summaryOf(ledger({ settings: { ib: { lastEquity: { stock: 1200, cash: -200 } } } }))).icon], ['lucide-wallet', 'seesaw']);
  assert.notEqual(icon('lucide-wallet'), icon('wallet'));
});

test('資產配置底下一列：投資組合幾檔可以點開、未實現損益照正負上色；0 檔、總資產是零都照放，沒給持股資料才不放。每一類帶著滑過時圓環中間要寫的金額', () => {
  const holdings = Array.from({ length: 8 }, (_, i) => ({ symbol: `S${i}`, name: i === 0 ? '<b>壞名字</b>' : `第 ${i} 檔`, quantity: 1, price: (i + 1) * 10_000, cost: (i + 1) * 12_000 }));
  const s = summaryOf(ledger({ accounts: [{ name: '台幣', type: 'cash', balance: 100_000 }], holdings }));
  const html = allocationHtml(s.overview.classes, s.assets, deps, s.ib);
  assert.match(html, /<div class="ov-foot"><button type="button" class="ov-term" data-ov="holdings">投資組合 <b>8<\/b> 檔<\/button><span>未實現損益 <b class="neg">−7\.2<small>萬<\/small><\/b><\/span><\/div>/);
  assert.match(html, /<li data-c="現金" data-v="10\.0" /);
  const up = summaryOf(ledger({ accounts: [{ name: '台幣', type: 'cash', balance: 100_000 }], holdings: [{ symbol: 'A', quantity: 1, price: 30_000, cost: 10_000 }] }));
  assert.match(allocationHtml(up.overview.classes, up.assets, deps, up.ib), /未實現損益 <b class="pos">\+2\.0<small>萬/);
  const none = summaryOf(ledger({ accounts: [{ name: '台幣', type: 'cash', balance: 100_000 }] }));
  assert.match(allocationHtml(none.overview.classes, none.assets, deps, none.ib), /投資組合 <b>0<\/b> 檔/, '沒有持股也照放，跟原本那排一樣');
  assert.doesNotMatch(allocationHtml(s.overview.classes, s.assets, deps), /ov-foot/, '沒給持股資料才不放');
  // 持股市值是零、又沒有別的資產：圓環畫不出來（還沒有資產資料），底下那一列照樣要有
  const zero = summaryOf(ledger({ holdings: [{ symbol: 'VT', name: 'Zero', quantity: 1, price: 0, cost: 30_000 }] }));
  assert.equal(zero.assets, 0);
  assert.match(allocationHtml(zero.overview.classes, zero.assets, deps, zero.ib), /還沒有資產資料。<\/p><div class="ov-foot"><button type="button" class="ov-term" data-ov="holdings">投資組合 <b>1<\/b> 檔<\/button><span>未實現損益 <b class="neg">−3\.0/);

  const shown = screen('holdings', s);
  assert.match(shown.said, /^36 萬 共 8 檔，前 3 檔合計占 58% 。/);
  const top = rowsOf(shown.html, '<tr(?: class="fd-pf-group")?>(.*?)</tr>').slice(1);
  assert.deepEqual([top.length, top[0], top.at(-1)], [6, 'S7 第 7 檔 22% 8.0 萬', '其餘 3 檔 17% 6.0 萬'], '前五大，其餘收成一列');
  const detail = screen('detail', s), rows = rowsOf(detail.html, '<tr>(.*?)</tr>').slice(1);
  assert.equal(rows.length, 8, '持股明細全部列出');
  assert.deepEqual([rows[0], rows.at(-1)], ['S7 第 7 檔 8.0 萬 22.2% 22%', 'S0 &lt;b>壞名字&lt;/b> 1.0 萬 2.8% 100%']);
  assert.ok(!detail.html.includes('<b>壞名字') && !shown.html.includes('<b>壞名字'), '名字要跳脫');
  assert.match(detail.said, /^前 3 檔 21 萬 前 5 檔 30 萬 全部 8 檔 36 萬/);
  assert.equal(s.ib.items.length, s.ib.count);
});

test('投資組合的兩個視窗：前 3 檔、累計占比、「其餘幾檔」跟總市值用同一種加法，全部加完是 100%，最後一檔寫的金額也一樣', () => {
  const sum = (/** @type {number[]} */ list) => list.reduce((a, b) => a + b, 0), last = (/** @type {any} */ s, /** @type {string} */ key, /** @type {string} */ pattern) => rowsOf(screen(key, s).html, pattern).at(-1);
  const three = summaryOf(ledger({ settings: { usdTwd: 31.1759 }, holdings: [['VOO', 29.45, 136], ['QQQM', 552.67, 6], ['VT', 363.88, 154]].map(([symbol, price, quantity]) => ({ symbol, layer: 'core', currency: 'USD', price, quantity, avgCost: 1 })) }));
  assert.ok(sum(three.ib.items.map((/** @type {any} */ each) => each.value).sort((/** @type {number} */ a, /** @type {number} */ b) => b - a)) < three.ib.totalValue, '前提：直接加會少一點點');
  assert.match(screen('holdings', three).said, / 共 3 檔，前 3 檔合計占 100% 。/);
  assert.equal(last(three, 'detail', '<tr>(.*?)</tr>'), 'QQQM 10 萬 5.2% 100%');
  const hold = (/** @type {number[]} */ values) => summaryOf(ledger({ holdings: values.map((price, i) => ({ symbol: `甲${i}`, layer: 'core', currency: 'TWD', price, quantity: 1, avgCost: 1 })) }));
  const values = [40_191.8, 30_211.3, 27_082.4, 24_684.8, 7_788.5, 5_448.5], six = hold(values);
  assert.ok(six.ib.totalValue - sum(values.slice(0, 5)) < 5_448.5 && six.ib.totalValue - addUp(values.slice(0, 5)) < 5_448.5, '前提：總市值直接減前 5 檔會少一點點');
  assert.deepEqual([last(six, 'holdings', '<tr(?: class="fd-pf-group")?>(.*?)</tr>'), last(six, 'detail', '<tr>(.*?)</tr>')], ['其餘 1 檔 4% 5,449 元', '甲5 5,449 元 4.0% 100%']);
  const more = hold([8_700_000_000.00007, 70_000_000.000068, 6_999_999.999862]), small = [2_700.1, 2_385.7, 2_362.7], rest = hold([7_700_000_000, 770_000_000.000742, 70_000_000.00099, 42_929_999.998612, 7_000_000, ...small]);
  assert.ok(more.ib.items.reduce((/** @type {number} */ total, /** @type {any} */ each) => addUp([total, each.value]), 0) < 8_777_000_000 && addUp([rest.ib.totalValue, -addUp(rest.ib.items.slice(0, 5).map((/** @type {any} */ each) => each.value))]) < 7_448.5 && sum(small) < 7_448.5, '前提：超過 85 億元時，一檔一檔加、或拿兩個合計相減，會少一點點；直接加也會');
  assert.equal(last(more, 'detail', '<tr>(.*?)</tr>'), '甲2 700 萬 0.1% 100%');
  assert.match(String(last(rest, 'holdings', '<tr(?: class="fd-pf-group")?>(.*?)</tr>')), /^其餘 3 檔 .*7,449 元$/);
});

test('這個月才停用、停用前幾天還攤到錢的訂閱：合計照算，清單也列出來並標「這個月停用」，清單加起來等於合計；項數只算還在用的；只剩它時底下那一列照樣放', async () => {
  const { upcomingPaymentsHtml } = await import('../public/modules/upcoming-payments.js');
  // 停用日放在這個月 1 號：今天不管是幾號都已經停了，攤提照天數算還有 1 天的錢
  const ended = { name: '年繳停了', amount: 3720, cycle: 'yearly', since: on(12).slice(0, 7), status: 'ended', endsOn: on(0, 1) };
  const only = summaryOf(ledger({ subscriptions: [ended] }));
  assert.equal(only.subscriptions.count, 0);
  assert.ok(only.subscriptions.monthly > 0);
  assert.equal(only.subscriptions.items.reduce((sum, each) => sum + each.monthly, 0), only.subscriptions.monthly);
  assert.match(upcomingPaymentsHtml({ horizonDays: 30, items: [] }, { esc: String, money: String }, only.subscriptions), /ov-foot/, '還有錢要算就要看得到');
  const both = summaryOf(ledger({ subscriptions: [ended, { name: '月繳', amount: 100, cycle: 'monthly', since: '2026-01' }, { name: '早就停了', amount: 999, cycle: 'yearly', since: on(12).slice(0, 7), status: 'ended', endsOn: on(2, 1) }] }));
  assert.equal(both.subscriptions.count, 1);
  assert.equal(both.subscriptions.items.reduce((sum, each) => sum + each.monthly, 0), both.subscriptions.monthly, '清單加起來等於合計');
  assert.deepEqual(both.subscriptions.items.map((/** @type {any} */ each) => [each.name, each.note]), [['月繳', ''], ['年繳停了', 'ending']], '這個月沒攤到錢的停用訂閱不列');
  const shown = screen('subs', both);
  assert.match(shown.said, /^[\d,]+ 元 ／月 共 1 項訂閱，/);
  assert.match(shown.said, /年繳停了 年繳 3,720 元・這個月停用 /);
  assert.match(shown.said, /不含買斷項目。年繳、季繳這類，停用那個月只算停用前的天數。已停用的 1 項不算進項數。 查看訂閱追蹤$/, '列 2 項、項數 1：差在哪寫出來');
  assert.doesNotMatch(screen('tracking', both).said, /年繳停了/, '追蹤看往後每個月，這個月就停的不列');
  // 寫入端收得下負的金額；負的也照算進合計，清單跟底下那一列就要跟著列，不能只認大於零的
  const minus = { ...ended, name: '負的停了', amount: -3720 };
  const mixed = summaryOf(ledger({ subscriptions: [minus, { name: '月繳', amount: 100, cycle: 'monthly', since: '2026-01' }] }));
  assert.equal(mixed.subscriptions.items.reduce((sum, each) => sum + each.monthly, 0), mixed.subscriptions.monthly);
  assert.match(screen('subs', mixed).said, /負的停了 年繳 −3,720 元・這個月停用 [^ ]+ (?:約 )?−[\d,]+ 元/, '負的也寫這個月多少，用 − 不用連字號');
  const alone = summaryOf(ledger({ subscriptions: [minus] }));
  assert.ok(alone.subscriptions.monthly < 0 && alone.subscriptions.count === 0);
  assert.match(upcomingPaymentsHtml({ horizonDays: 30, items: [] }, { esc: String, money: String }, alone.subscriptions), /ov-foot/, '只剩負的也要看得到');
  assert.doesNotMatch(screen('subs', summaryOf(ledger({ subscriptions: [{ name: '月繳', amount: 100, cycle: 'monthly', since: '2026-01' }] }))).said, /停用/);
});

test('固定訂閱清單：這個月稍後才停用、還沒開始的也標原因並寫這個月多少，清單加起來等於合計；說明照週期分開寫；週期查表不撈原型、空的週期不留空白；沒有東西就不畫空表', (t) => {
  // 時鐘釘在月中：「稍後才停用」要今天在停用日之前；停用日當天的情況在本題最後另外驗
  t.mock.timers.enable({ apis: ['Date'], now: new Date(2026, 11, 15, 12) });
  const since = '2026-01';
  const subs = [
    { name: '月底停月繳', amount: 390, cycle: 'monthly', since, status: 'ending', endsOn: '2026-12-31' },
    { name: '月底停年繳', amount: 3720, cycle: 'yearly', since, status: 'ending', endsOn: '2026-12-31' },
    { name: '下個月才開始', amount: 200, cycle: 'monthly', since: '2027-01' },
    { name: '怪週期', amount: 50, cycle: JSON.parse('"toString"'), since },
    { name: '沒週期', amount: 60, cycle: '', since }];
  const s = summaryOf(ledger({ subscriptions: [
    ...subs] }));
  const items = s.subscriptions.items;
  assert.equal(items.reduce((sum, each) => sum + each.monthly, 0), s.subscriptions.monthly, '清單加起來等於合計');
  const shown = screen('subs', s);
  const rows = Object.fromEntries(rowsOf(shown.html, '<tr><th scope="row">([\\s\\S]*?)</tr>').map(w => [w.split(' ')[0], w]));
  assert.equal(rows['月底停月繳'], '月底停月繳 月繳・這個月停用 0% 0 元');
  assert.equal(rows['月底停年繳'], '月底停年繳 年繳 3,720 元・這個月停用 74% 310 元', '停在月底＝這個月整月都算，跟平常一樣');
  assert.equal(rows['下個月才開始'], '下個月才開始 月繳・還沒開始 0% 0 元');
  assert.match(rows['怪週期'], /^怪週期 toString 50 元 /, '不撈原型上的函式');
  assert.match(rows['沒週期'], /^沒週期 60 元 /, '空的週期不留空白');
  assert.match(shown.said, /不含買斷項目。月繳的，停用那個月不算。年繳、季繳這類，停用那個月只算停用前的天數。還沒開始的，這個月不算。 查看訂閱追蹤$/, '月繳跟年繳停用那個月的算法不一樣，說明分開寫');
  assert.doesNotMatch(screen('subs', s, { year: true }).said, /停用那個月/, '全年是照目前費率估，不寫這個月的算法');
  const onlyMonthly = summaryOf(ledger({ subscriptions: [subs[0], { name: '月繳', amount: 100, cycle: 'monthly', since }] }));
  assert.match(screen('subs', onlyMonthly).said, /不含買斷項目。月繳的，停用那個月不算。 查看訂閱追蹤$/, '只有月繳停用時不寫按天數');
  assert.match(screen('tracking', s).said, /其他 · 1 項 沒週期/, '空的週期在追蹤裡歸「其他」');
  const none = summaryOf(ledger({}));
  assert.doesNotMatch(screen('subs', none).html + screen('holdings', none).html, /<table/, '沒有東西就不畫空表');
  assert.deepEqual([screen('subs', none).said, screen('holdings', none).said], ['0 元／月 目前沒有固定訂閱。', '0 元 目前沒有持股。']);
  // 停用日當天：月繳已經停了、這個月又不算錢，就不列；年繳停在月底，這個月整月都算，照列
  t.mock.timers.setTime(new Date(2026, 11, 31, 12).getTime());
  const last = summaryOf(ledger({ subscriptions: subs.slice(0, 2) })).subscriptions.items.map((/** @type {any} */ each) => each.name);
  assert.deepEqual(last, ['月底停年繳']);
});

test('固定訂閱視窗：全部列出每一項多少錢、多久一次；不是月繳的另寫換成每月多少；項數跟卡片同一個篩選、合計跟每月平均同一個算法', () => {
  const sub = (/** @type {string} */ name, /** @type {number} */ amount, /** @type {string} */ cycle, more = {}) => ({ name, amount, cycle, since: '2026-01', ...more });
  const subscriptions = [sub('月繳', 300, 'monthly'), sub('年繳', 1200, 'yearly'), sub('季繳', 900, 'quarterly'), sub('<i>壞</i>', 100, 'monthly'), sub('停了', 999, 'monthly', { status: 'ended' }), ...Array.from({ length: 4 }, (_, i) => sub(`其他${i}`, 50, 'monthly'))];
  const s = summaryOf(ledger({ subscriptions }));
  const shown = screen('subs', s);
  assert.equal(s.subscriptions.count, 8);
  assert.equal(s.subscriptions.items.length, 8, '停掉的不列，跟項數一樣');
  assert.equal(s.subscriptions.items.reduce((sum, each) => sum + each.monthly, 0), s.subscriptions.monthly);
  assert.match(shown.said, /^1,000 元 ／月 共 8 項訂閱，全年合計 12,000 元。/);
  const rows = rowsOf(shown.html, '<tr><th scope="row">([\\s\\S]*?)</tr>');
  assert.equal(rows.length, 8, '全部列出，不收成「其他幾項」');
  assert.deepEqual(rows.slice(0, 3), ['月繳 月繳 30% 300 元', '季繳 季繳 900 元 30% 300 元', '年繳 年繳 1,200 元 10% 100 元'], '每月多的排前面；不是月繳的另寫一期多少');
  assert.ok(!shown.html.includes('<i>壞') && shown.html.includes('&lt;i'), '名字要跳脫');
  const year = rowsOf(screen('subs', s, { year: true }).html, '<tr><th scope="row">([\\s\\S]*?)</tr>');
  assert.deepEqual(year.slice(0, 3), ['月繳 月繳 300 元 30% 3,600 元', '季繳 季繳 900 元 30% 3,600 元', '年繳 年繳 10% 1,200 元'], '訂閱全年：每一項乘 12，年繳的不另寫');
  assert.match(screen('subs', s, { year: true }).said, /^12,000 元 ／年 共 8 項訂閱，平均每月約 1,000 元。/);
  assert.match(screen('tracking', s).said, /^每月固定扣款 600 元 平均每月 1,000 元 月繳 · 6 項 /);
});

test('總負債視窗的「券商借款」：全部是券商借款時開頭那一句照講、那一列名字旁標小字；混著房貸就講筆數，只有券商那一列標', () => {
  const ib = { name: 'IBKR', type: 'cash', ibCashCur: 'USD', currency: 'USD', balance: -100 };
  const only = summaryOf(ledger({ accounts: [ib] }));
  assert.deepEqual(only.overview.debts, [['IBKR', 3000, true]], '第三格：IBKR 現金帳戶是負的');
  const alone = screen('debt', only);
  assert.match(alone.said, /目前的負債全部來自券商借款。/);
  assert.match(alone.html, /<b>IBKR<\/b><small>券商借款<\/small>/);
  const mixed = summaryOf(ledger({ accounts: [ib, { name: '房貸', type: 'liability', class: '房貸', balance: -200_000 }] }));
  assert.deepEqual(mixed.overview.debts, [['房貸', 200_000, false], ['IBKR', 3000, true]]);
  const both = screen('debt', mixed);
  assert.match(both.said, /目前有 2 筆尚未償還的負債。/);
  assert.match(both.html, /<b>IBKR<\/b><small>券商借款<\/small>/);
  assert.match(both.html, /<b>房貸<\/b><\/div>/, '房貸那一列不標');
});

test('總負債視窗的「券商借款」照帳戶認、不照名字：券商帳戶跟一般貸款同名時只標券商那一筆；明細合計照樣等於總負債', () => {
  const ib = { name: '貸款', type: 'cash', ibCashCur: 'USD', currency: 'USD', balance: -100 };
  const loan = { name: '貸款', type: 'liability', class: '房貸', balance: -200_000 };
  const odd = { name: '外幣貸', type: 'liability', currency: 'XYZ', balance: -700 };   // 不支援的幣別：整份算的不計入，明細也不能列
  const s = summaryOf(ledger({ accounts: [ib, loan, odd] }));
  assert.deepEqual(s.overview.debts, [['貸款', 200_000, false], ['貸款', 3000, true]]);
  assert.equal(s.overview.debts.reduce((sum, d) => sum + d[1], 0), s.liabilities);
  const { said } = screen('debt', s);
  assert.match(said, /目前有 2 筆尚未償還的負債。/);
  assert.doesNotMatch(said, /全部來自券商借款/);
});

test('總負債視窗的負債名稱會跳脫：只有一筆（只寫名稱）、多筆（帶金額）兩種列都是', () => {
  const bad = { name: '<img src=x onerror=1>', type: 'liability', class: '房貸', balance: -500 };
  for (const accounts of [[bad], [bad, { name: '信貸', type: 'liability', balance: -900 }]]) {
    const { html } = screen('debt', summaryOf(ledger({ accounts })));
    assert.ok(!html.includes('<img src=x') && html.includes('&lt;img src=x'), `負債名稱要跳脫（${accounts.length} 筆）`);
  }
});

test('固定訂閱有買斷、或有這個月才停用還攤到錢的：項數跟卡片同一個數，差在哪寫出來；只有買斷時付款時程的「訂閱」不做成按鈕', (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: new Date(2026, 11, 20, 12) });
  const sub = (/** @type {string} */ name, /** @type {number} */ amount, /** @type {string} */ cycle, more = {}) => ({ name, amount, cycle, since: '2026-01', ...more });
  const rows = (/** @type {string} */ html) => rowsOf(html, '<tr><th scope="row">([\\s\\S]*?)</tr>');

  const mixed = summaryOf(ledger({ subscriptions: [sub('影音', 300, 'monthly'), sub('軟體', 3000, 'lifetime')] }));
  assert.equal(mixed.subscriptions.count, 2, '前提：卡片的項數連買斷一起算');
  const month = screen('subs', mixed);
  assert.match(month.said, /共 2 項訂閱/);
  assert.deepEqual(rows(month.html), ['影音 月繳 100% 300 元'], '清單只列定期扣款的');
  assert.match(month.said, /不含 1 項買斷。/, '2 項、列 1 項：差的那一項寫出來');
  assert.match(screen('subs', mixed, { year: true }).said, /不含 1 項買斷。/);
  assert.match(screen('pay', mixed).html, /data-go="subs"/);

  const lifetime = summaryOf(ledger({ subscriptions: [sub('軟體', 3000, 'lifetime')] }));
  assert.equal(lifetime.subscriptions.count, 1);
  assert.match(screen('subs', lifetime).said, /目前沒有定期扣款的訂閱，只有 1 項買斷。/);
  assert.doesNotMatch(screen('pay', lifetime).html, /data-go="subs"/, '點進去沒有東西可看，就不做成按鈕');

  // 這個月 10 日停用的年繳：已經不算項數，這個月還攤到停用前那幾天的錢，清單照列
  const stoppedYearly = sub('停了的年繳', 3650, 'yearly', { endsOn: '2026-12-10' });
  const gone = summaryOf(ledger({ subscriptions: [stoppedYearly] }));
  assert.deepEqual([gone.subscriptions.count, gone.subscriptions.items.length, gone.subscriptions.monthly > 0], [0, 1, true], '前提：項數 0、清單 1 列、這個月有錢');
  const only = screen('subs', gone);
  assert.match(only.said, /目前沒有使用中的訂閱，下面是這個月停用、還攤到錢的。/);
  assert.doesNotMatch(only.said, /共 0 項/);
  assert.equal(rows(only.html).length, 1);
  const withMonthly = screen('subs', summaryOf(ledger({ subscriptions: [sub('影音', 300, 'monthly'), stoppedYearly] })));
  assert.match(withMonthly.said, /共 1 項訂閱/);
  assert.equal(rows(withMonthly.html).length, 2);
  assert.match(withMonthly.said, /已停用的 1 項不算進項數。/);
  assert.match(screen('subs', summaryOf(ledger({ subscriptions: [sub('影音', 300, 'monthly'), stoppedYearly] })), { year: true }).said, /不含買斷項目。已停用的 1 項不算進項數。/, '換成全年也一樣寫');
  const lifetimeAndStopped = screen('subs', summaryOf(ledger({ subscriptions: [sub('軟體', 3000, 'lifetime'), stoppedYearly] })), { year: true });
  assert.match(lifetimeAndStopped.said, /共 1 項訂閱.*不含 1 項買斷。已停用的 1 項不算進項數。/, '1 項是買斷、列出來的那 1 列已停用：兩個都寫');
});

test('前月現金流底下那一句：退款比支出多、收入被退回、一收一退剛好抵銷、只有一次性的，各講各的，不說成「沒有支出」', () => {
  const said = (/** @type {any[]} */ transactions) => screen('flow', summaryOf(ledger({ transactions }))).said;
  assert.match(said([tx(1, 'income', 50_000), tx(1, 'expense', -10_000, { summary: '退款' })]), /這個月的退款比日常支出還多。/);
  assert.match(said([tx(1, 'income', -3000), tx(1, 'expense', 1000)]), /這個月退回的錢比日常收入還多。/);
  assert.match(said([tx(1, 'expense', 5000), tx(1, 'expense', -5000, { summary: '退款' })]), /這個月的日常交易互相抵銷，收入和支出都是 0。/);
  assert.match(said([tx(1, 'expense', 5000, { oneOff: true })]), /目前沒有列入日常收支的交易。/, '有交易、但全是一次性的');
  assert.match(said([tx(1, 'income', 5000)]), /這個月沒有列入日常的支出。/);
  const s = summaryOf(ledger({}));
  const daily = (/** @type {number} */ dailyCount) => screen('daily', s, {}, { daily: { income: 0, expense: 0, net: 0, dailyCount, oneOff: { count: 1, net: 100 }, label: '12月' } }).said;
  assert.match(daily(2), /這個月的日常交易互相抵銷/, '銀行收支頁的日常也一樣看筆數');
  assert.match(daily(0), /目前沒有列入日常收支的交易。/);
});

test('跳窗裡的金額都走全站的格式器：把 money 換掉，訂閱、訂閱追蹤、融資槓桿的數字也跟著換；淨資產試算剛好整萬的也是', () => {
  const fmt = { ...look, money: (/** @type {number} */ n) => `FMT${Math.round(n)} 元` };
  const s = summaryOf(ledger({ subscriptions: [{ name: '影音', amount: 300, cycle: 'monthly', since: '2026-01' }, { name: '雲端', amount: 1200, cycle: 'yearly', since: '2026-01' }],
    accounts: [{ name: 'IBKR', type: 'cash', ibCashCur: 'USD', currency: 'USD', balance: -1000 }], holdings: [{ symbol: 'VT', name: '全球', currency: 'USD', price: 100, quantity: 100, avgCost: 90, source: 'ib' }] }));
  for (const key of ['subs', 'tracking', 'leverage']) {
    const it = dialogScreen(key, s, {}, fmt, {});
    assert.ok(it, key);
    assert.match(it.html, /FMT\d/, key);
    assert.doesNotMatch(it.html, /\d,\d{3}/, `${key}：不另外自己寫千分位`);
  }
  const net = dialogScreen('net', summaryOf(ledger({ accounts: [{ name: 'a', type: 'cash', balance: 27_000_000 }, { name: 'b', type: 'liability', balance: -17_000_000 }] })), {}, fmt, {});
  assert.ok(net);
  const all = net.live?.({ pay: 9999 }) ?? {};
  assert.match(net.html, /還清 FMT1700 萬/);
  assert.equal(all.paid.text, 'FMT1700 萬');
  assert.match(String(all['pay-input'].attr?.['aria-valuetext']), /^還款 FMT1700 萬，剩餘負債 FMT0 元/);
});

test('現金視窗展開的帳戶明細會跳脫：帳戶名稱與幣別都不會變成網頁元素', () => {
  const s = summaryOf(ledger()), bad = '<img src=x onerror=alert(1)>';
  s.overview.cash.accounts = [{ name: bad, currency: 'TWD', value: 7 }, { name: bad, currency: '<b>美元</b>', value: 9 }];
  const { html } = screen('cash', s, { local: true, foreign: true });
  assert.doesNotMatch(html, /<img src=x|<b>美元/);
  assert.deepEqual([html.split('&lt;img').length - 1, html.includes('&lt;b>美元')], [2, true], '對照：兩份明細與幣別都真的畫了');
});

test('每一個視窗在空帳本都講得出話；沒有這個視窗就回空', () => {
  const s = { ...summaryOf(ledger()), upcomingPayments: { horizonDays: 30, items: [] } };
  for (const key of [...DIALOGS, 'edit', 'tracking', 'detail']) {
    const it = screen(key, s, key === 'edit' ? { draft: new Map() } : {});
    assert.ok(it.title && it.said, key);
    assert.doesNotMatch(it.html + JSON.stringify(it.patch({})), /NaN|Infinity|undefined/, key);
  }
  assert.ok(overviewInfo('months', s, deps));
  for (const key of ['toString', '__proto__', 'months']) assert.equal(dialogScreen(key, s, {}, look, {}), null, key);
  assert.equal(overviewInfo('toString', s, deps), null);
});

test('還款拉桿停在哪一格：帳本的數字換了，金額照舊；拉到底的還是在底；還不了那麼多就到底', () => {
  const s = (/** @type {number} */ cash, /** @type {number} */ debt) => /** @type {any} */ ({ overview: { cash: { total: cash } }, liabilities: debt }), was = s(7_000_000, 170_000);
  assert.equal(samePayment(70, was, s(7_000_000, 1_700_000)), 7, '七萬：一格從一千變成一萬');
  assert.equal(samePayment(170, was, s(7_000_000, 2_700_000)), 270);
  assert.equal(samePayment(70, was, s(7_000_000, 50_000)), 500);
  assert.equal(samePayment(70, was, s(-7, 170_000)), 0, '沒有現金可以還');
});

test('還款試算的純函式：拉桿一格多少錢、最後一格剛好落在上限；還款後兩邊一起少、淨資產不變；比例沒意義時回 —', () => {
  const range = (/** @type {number} */ most) => { const r = paymentRange(most); return [r.steps, r.at(1), r.at(r.steps)]; };
  assert.deepEqual(range(0), [0, 0, 0]);
  assert.deepEqual(range(-7), [0, 0, 0], '負的當成沒有');
  assert.deepEqual(range(7), [7, 1, 7]);
  assert.deepEqual(range(77_000), [770, 100, 77_000]);
  assert.deepEqual(range(170_007), [171, 1000, 170_007], '最後一格不到一千也還得到');
  assert.deepEqual(range(1_700_000), [170, 10_000, 1_700_000]);
  assert.equal(paymentRange(77_000).at(9999), 77_000, '超過格數也不會還超過上限');
  const pick = (/** @type {ReturnType<typeof repay>} */ x) => [x.assets, x.debt, x.net, x.debtText, x.netText];
  assert.deepEqual(pick(repay({ debt: 200_000, net: 300_000 }, 0)), [500_000, 200_000, 300_000, '40%', '60%']);
  assert.deepEqual(pick(repay({ debt: 200_000, net: 300_000 }, 200_000)), [300_000, 0, 300_000, '0%', '100%'], '還清後');
  assert.deepEqual(pick(repay({ debt: 7_000, net: 6_993_000 }, 0)).slice(3), ['<1%', '>99%'], '有一點點負債不寫 0%');
  assert.deepEqual(pick(repay({ debt: 6_997_000, net: 3_000 }, 0)).slice(3), ['>99%', '<1%']);
  assert.deepEqual(pick(repay({ debt: 250_000, net: -150_000 }, 0)).slice(3), ['—', '—'], '欠得比有的多');
  assert.deepEqual(pick(repay({ debt: 77_000, net: 0 }, 77_000)), [0, 0, 0, '—', '—'], '還完什麼都不剩');
  assert.deepEqual([7_701.4 + .7 < 7_702.1, 7_000.7 - 7_000 < .7], [true, true], '前提：直接加、直接減都會少一點點');
  assert.deepEqual(pick(repay({ debt: 7_000.7, net: 7_701.4 }, 7_000)).slice(0, 3), [7_702.1, .7, 7_701.4], '資產剛好是淨資產加上還沒還的');
});

test('淨資產的視窗：還多少，「還款後」的淨資產都跟「現在」、跟最上面那個大數字一樣，剛好在四捨五入的邊上也是；還到底，剩下的資產或負債也是同一個數字', () => {
  const at = (/** @type {number[]} */ list, /** @type {string} */ name, /** @type {string} */ type) => list.map((balance, i) => ({ name: `${name}${i}`, type, class: name, balance }));
  for (const [cash, loans, want, left] of /** @type {[number[], number[], string, string[]][]} */ ([[[177_678.8], [72_678.8], '11 萬', ['11 萬', '0 元']], [[2_157_678.8], [72_678.8], '209 萬', ['209 萬', '0 元']], [[72_678.8], [177_678.8], '−11 萬', ['0 元', '11 萬']],
    [[8_590_007_000, .427102], [8_589_902_000, .427102], '11 萬', ['11 萬', '0 元']]])) {
    const s = summaryOf(ledger({ accounts: [...at(cash, '現金', 'cash'), ...at(loans, '房貸', 'mortgage')] })), net = screen('net', s), { steps } = paymentRange(Math.min(s.assets, s.liabilities)), stops = [0, ...Array.from({ length: Math.min(steps, 777) }, (_, i) => steps - i)];
    assert.notEqual(s.assets - s.liabilities, s.netWorth, '前提：拿兩個總數直接減會差一點點');
    assert.deepEqual([net.said.slice(0, want.length), /淨資產<\/th><td[^>]*>([^<]+)</.exec(net.html)?.[1]], [want, want]);
    assert.deepEqual([...new Set(stops.map(pay => JSON.stringify(net.patch({ pay })['net-after'])))], [JSON.stringify({ text: want, attr: { title: look.money(s.netWorth) } })], `${stops.length} 格都一樣`);
    assert.deepEqual(['assets-after', 'debt-after'].map(key => net.patch({ pay: steps })[key].text), left, '還到底');
  }
});

test('融資槓桿的純函式：跌多少剛好碰到上限、現在就超過、沒借錢跌光也碰不到、自有資金賠光', () => {
  const x = stress({ market: 36_000, equity: 30_000, cap: 1.3 }, 0);
  assert.deepEqual([x.before, x.ratio, x.state], [1.2, 1.2, 'under']);
  assert.ok(Math.abs(Number(x.threshold) - 27.777) < .01, String(x.threshold));
  assert.deepEqual([stress({ market: 2, equity: 1, cap: 3 }, 0).threshold, stress({ market: 2, equity: 1, cap: 3 }, 25).state], [25, 'near'], '剛好碰到算「達到」');
  assert.equal(stress({ market: 2, equity: 1, cap: 3 }, 26).state, 'over');
  assert.equal(stress({ market: 36_000, equity: 30_000, cap: 1.1 }, 0).threshold, 0, '現在就超過');
  assert.equal(stress({ market: 77_000, equity: 77_000, cap: 1.3 }, 0).threshold, null, '沒借錢，跌光也碰不到');
  assert.deepEqual([stress({ market: 2, equity: 1, cap: 3 }, 50).ratio, stress({ market: 2, equity: 1, cap: 3 }, 50).state], [null, 'missing'], '跌一半，自有資金剛好賠光');
  assert.deepEqual([stress({ market: 600, equity: -100, cap: 1.3 }, 0).before, stress({ market: 0, equity: 0, cap: 1.3 }, 0).before], [null, null]);
});

test('融資槓桿剛好在邊上：卡片、投資組合頁、視窗上面的倍數、跌 0% 的試算印同一個數字；跌到剛好碰到上限才是「達到」，差百萬分之一元就不是', () => {
  assert.deepEqual([508.248 / 451.776, 508.248 * 100 / 100 / 451.776, 8.424 / 7.488].map(each => each.toFixed(2)), ['1.13', '1.12', '1.12'], '前提：都剛好是 1.125 倍，直接除有的印 1.13、有的印 1.12');
  for (const [stock, loan] of [[16.29, 1.81], [.27, .03]]) {
    const db = ledger({ settings: { usdTwd: 31.2, ib: { lastEquity: { stock, cash: -loan } } } }), s = summaryOf(db), window = screen('leverage', s);
    assert.deepEqual([words(overviewTopHtml(s, deps)).match(/融資槓桿 (\S+)/)?.[1], buildPortfolioModel(db.holdings, db.accounts, db.settings).leverage.toFixed(2), window.said.match(/^(\S+) ×/)?.[1], window.patch({ drop: 0 }).ratio.text], ['1.13×', '1.13', '1.13', '1.13×'], `股票 ${stock}、借 ${loan}`);
  }
  for (const [raw, whole] of [[77.77 * 35 / 100, 27.2195], [100 * (1.3 * 726.25 - 910) / (910 * (1.3 - 1)), 12.5]]) assert.ok(raw < whole, `前提：直接算，會比 ${whole} 少一點點：賠光的看起來還有剩，剛好跌 12.5% 到上限的會印成 12%`);
  assert.deepEqual([stress({ market: 77.77, equity: 27.2195, cap: 3 }, 35).state, stress({ market: 910, equity: 726.25, cap: 1.3 }, 0).threshold], ['missing', 12.5]);
  for (const equity of [7, 77.07, 700_000, 70_000_000]) {
    const state = (/** @type {number} */ more) => stress({ market: Number((2 * equity + more).toFixed(6)), equity, cap: 3 }, 25).state;
    assert.deepEqual([state(-1e-6), state(0), state(1e-6)], ['under', 'near', 'over'], `自有資金 ${equity}`);
  }
});

test('調整收支分類的純函式：草稿只加減改到的那幾筆、退款照原方向；送出去的只有跟帳本不一樣的', () => {
  const flow = /** @type {any} */ ({ income: 0, expense: 15_000, oneOff: { count: 1, net: 90_000 },
    items: [{ id: 'a', type: 'income', amount: 90_000, oneOff: true }, { id: 'b', type: 'expense', amount: 20_000, oneOff: false }, { id: 'c', type: 'expense', amount: -5000, oneOff: false }] });
  assert.deepEqual(flowTotals(flow), { income: 0, expense: 15_000, net: -15_000, onceCount: 1, onceNet: 90_000, dailyCount: 2 }, '沒改就是卡片上的數字；日常 2 筆（退款也算一筆）');
  assert.deepEqual(flowTotals(flow, new Map([['a', false]])), { income: 90_000, expense: 15_000, net: 75_000, onceCount: 0, onceNet: 0, dailyCount: 3 });
  assert.deepEqual(flowTotals(flow, new Map([['c', true]])), { income: 0, expense: 20_000, net: -20_000, onceCount: 2, onceNet: 95_000, dailyCount: 1 }, '退款移出日常，支出反而變多');
  assert.deepEqual(flowTotals(flow, new Map([['a', true], ['b', false]])), flowTotals(flow), '選回原本的等於沒改');
  assert.deepEqual(changeSetOf(flow, new Map([['a', true], ['b', true], ['z', true]])), [{ id: 'b', from: false, to: true }], '只送改到的；帳本裡沒有的不送');
  assert.deepEqual(changeSetOf(flow, new Map()), []);
});

test('其他純函式：百分比的 <1%／>99%、圓環上點到哪一段', () => {
  assert.deepEqual([percentText(0, 0), percentText(1, 1000), percentText(999, 1000), percentText(1000, 1000), percentText(0, 100), percentText(333, 1000)], ['—', '<1%', '>99%', '100%', '0%', '33%']);
  assert.deepEqual([0, .25, .5, .99, 1, -.25].map(f => segmentAt([1, 1, 2], f)), [0, 1, 2, 2, 0, 2]);
});

test('圓環中間那層蓋在整個圓環上：凡是滑圓環那一段會有反應的圓環，中間那層都放掉滑鼠，不然真瀏覽器滑不到底下那一段', () => {
  const css = readFileSync(new URL('../public/overview.css', import.meta.url), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
  // 有滑過反應的三個圓環：總覽資產配置（overview-windows.js）、消費回顧、資產配置頁
  for (const scope of ['.ov-alloc', '.ov-rv', '.as-ring']) {
    assert.match(css, new RegExp(`^${scope.replace('.', '\\.')} \\.ov-ring > div \\{ pointer-events: none; \\}$`, 'm'), scope);
  }
});
