// @ts-check
// 總覽上半部：後端往下拆的明細（lib/overview.js）對得起總數，前端排版（overview-cards.js）與說明視窗（overview-info.js）在各種情況都寫得對。
// 守不到：真瀏覽器的排版；視窗真的開得起來、標「一次性」整條路（在 test/overview-ui.test.js）。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { buildSummary } from '../lib/derive.js';
import { buildOverview } from '../lib/overview.js';
import { allocationHtml, gauge, monthsLabel, overviewTopHtml, shares } from '../public/modules/overview-cards.js';
import { overviewInfo } from '../public/modules/overview-info.js';
import { trendsHtml } from '../public/modules/overview-trends.js';
import { icon } from '../public/modules/icons.js';

const deps = { esc: (/** @type {any} */ v) => String(v).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/"/g, '&quot;'), wan: (/** @type {number} */ n) => `${(n / 10000).toFixed(1).replace('-', '−')} 萬`, money: String, icon: () => '' };
const words = (/** @type {string} */ html) => html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
const NOW = new Date();
/** 往前第 n 個月的某一天。 @param {number} n @param {number} day */
const on = (n, day = 10) => { const d = new Date(NOW.getFullYear(), NOW.getMonth() - n, day); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
let seq = 0;
const tx = (/** @type {number} */ n, /** @type {string} */ type, /** @type {number} */ amount, more = {}) => ({ id: `t${++seq}`, date: on(n), type, amount, summary: `第 ${seq} 筆`, ...more });
/** @param {any} [over] @returns {any} */
const ledger = (over = {}) => ({ settings: { usdTwd: 30, ...over.settings }, accounts: [], holdings: [], transactions: [], cards: [], insurance: [], subscriptions: [], snapshots: [], ...over, ...(over.settings ? { settings: { usdTwd: 30, ...over.settings } } : {}) });
const NO_CHANGE = { status: 'missing-previous', amount: null, pct: null, current: null, previous: null };
/** 跟 /api/summary 給前端的一樣。 @param {any} db @param {any} [change] @returns {any} */
const summaryOf = (db, change = NO_CHANGE) => { const s = buildSummary(db); return { ...s, overview: buildOverview(db, s.reminders), change, today: '2026-12-20' }; };
const info = (/** @type {string} */ key, /** @type {any} */ s, v = {}) => { const it = overviewInfo(key, s, deps); assert.ok(it); const shown = it.show({ ...it.start, ...v }); return { ...shown, said: words(shown.live), notes: it.notes.map(n => n.join('：')).join('\n'), controls: it.controls ?? '' }; };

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
  assert.deepEqual(debts, [['房貸', 2000], ['融資', 600]]);
  assert.equal(sum(debts.map((/** @type {any} */ d) => d[1])), s.liabilities);
  assert.deepEqual([cash.total, cash.twd, cash.accounts.map((/** @type {any} */ a) => a.name)], [1300, 1000, ['甲銀行', '美元']]);

  const odd = summaryOf(ledger({ accounts: [{ name: '畫', type: 'other', class: 'toString', balance: 300 }, { name: '車', type: 'other', class: '__proto__', balance: 700 }] }));
  assert.deepEqual(odd.overview.classes.at(-1), { name: '其他', value: 1000, inside: [['車', 700], ['畫', 300]] });
  assert.equal(odd.assets, 1000);
});

test('名字存成了不能轉成文字的東西：照樣算得出來，名字留空', () => {
  const name = JSON.parse('{"toString":null}');
  const s = summaryOf(ledger({ accounts: [{ name, type: 'cash', balance: 900 }, { name, type: 'property', balance: 500 }, { name, type: 'liability', balance: -100 }],
    holdings: [{ symbol: 'VT', name, currency: 'TWD', price: 10, quantity: 2, avgCost: 1 }], subscriptions: [{ name, amount: 10, cycle: name, since: '2026-01' }], transactions: [tx(1, 'expense', 30, { summary: '', category: name })] }));
  assert.deepEqual(s.overview.classes.map((/** @type {any} */ c) => c.inside), [[['VT', 20]], [['', 900]], [], [['', 500]], []]);
  assert.deepEqual([s.overview.debts, s.overview.cash.accounts[0].name, s.overview.flow.items[0].name], [[['', 100]], '', '（沒有摘要）']);
  assert.match(info('debt', s).said, /（未命名）/);
  assert.deepEqual([s.ib.items[0].name, s.subscriptions.items[0].name, s.subscriptions.items[0].cycle], ['', '', ''], '投資組合、固定訂閱的清單也不會因為名字整頁算不出來');
  assert.match(info('subs', s).live, /（未命名）/);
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
  assert.match(info('flow', refund).said, /支出 大筆退款 −5\.0 萬/);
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
  assert.deepEqual(shares([282, 95, 58, 620, 8], 1063).reduce((a, b) => a + b, 0), 100);
});

test('最上面那幾格：欠得比有的多、沒有資產、沒有支出紀錄、沒有前月紀錄，都有話說，不會寫出 NaN 或 Infinity', () => {
  const deep = summaryOf(ledger({ accounts: [{ name: 'a', type: 'cash', balance: 1_000_000 }, { name: 'b', type: 'liability', balance: -2_500_000 }] }));
  const top = words(overviewTopHtml(deep, deps));
  assert.match(top, /總資產 100\.0 萬 2026\/12\/20（日） 淨資產 −150\.0 萬 總負債 250\.0 萬 0% 250% 本月淨資產變動 尚無上月基準/);
  assert.match(overviewTopHtml(deep, deps), /class="own" style="[^"]*flex:0\.0"><\/b><b class="debt" style="[^"]*flex:100\.0"/, '長條整條都是負債');
  assert.match(top, /可支應生活 ： — /);
  assert.match(top, /無融資 自訂上限： 1\.30×/);
  assert.match(top, /前月現金流 尚未記帳 \d{4} 年 \d{1,2} 月$/);
  const none = summaryOf(ledger());
  assert.doesNotMatch(overviewTopHtml(none, deps), /ov-share|ov-ring|NaN|Infinity/);
  assert.match(words(allocationHtml(none.overview.classes, 0, deps)), /還沒有資產資料/);
  assert.match(words(overviewTopHtml({ ...none, change: { ...NO_CHANGE, status: 'missing-current' } }, deps)), /尚待本月快照/);
  const down = { status: 'ready', amount: -50_000, pct: -1.25, current: { date: on(0), netWorth: 1 }, previous: { date: on(1), netWorth: 2 } };
  const shown = info('change', { ...none, change: { ...down, amount: -50_000, current: { date: '2026-12-19', netWorth: 950_000 }, previous: { date: '2026-11-30', netWorth: 1_000_000 } } });
  assert.deepEqual([shown.value, shown.said], ['−5.0 萬', '12/19 95.0 萬 − 11/30 100.0 萬 ＝ 變動 −5.0 萬']);
  assert.match(shown.live, /class="bad"/);
  const tile = (/** @type {number} */ amount, /** @type {number|null} */ pct) => overviewTopHtml({ ...none, change: { ...down, amount, pct } }, { ...deps, icon: name => `(${name})` }).match(/本月淨資產變動.*?<p class="(.*?)<\/p>/)?.[1];
  assert.equal(tile(-50_000, -1.25), 'ov-v neg">−5.0<small>萬</small><em class="down">(trending)−1.3%</em>');
  assert.equal(tile(50_000, 1.25), 'ov-v pos">+5.0<small>萬</small><em>(trending)+1.3%</em>');
  assert.equal(tile(0, 0), 'ov-v ">0.0<small>萬</small><em>0.0%</em>', '沒有變就沒有箭頭');
  assert.equal(tile(50_000, null), 'ov-v pos">+5.0<small>萬</small>', '上個月是 0，除不出增減率');
});

test('融資槓桿：沒借款、借款中、超過上限、賠光都寫得對；指針不會跑出儀表', () => {
  const lev = (/** @type {number} */ stock, /** @type {number} */ cash) => summaryOf(ledger({ settings: { ib: { lastEquity: { stock, cash } } } }));
  const tile = (/** @type {any} */ s) => words(overviewTopHtml(s, deps)).replace(/.*(融資槓桿.*) 前月現金流.*/, '$1');
  assert.match(tile(lev(1200, -200)), /^融資槓桿 1\.20× 自訂上限： 1\.30× 1\.00 1\.30$/);
  assert.match(tile(lev(1500, -500)), /^融資槓桿 1\.50× 超過上限，停借新錢/);
  assert.match(tile(lev(500, -600)), /^融資槓桿 淨值為負 借款比股票還多，請確認 IBKR/);
  const tip = (/** @type {number} */ v, /** @type {number} */ cap) => /<path d="M0 0 L([\d.-]+) ([\d.-]+)"/.exec(gauge(v, cap))?.slice(1).map(n => Math.abs(Number(n)) < .05 ? 0 : Number(n));
  assert.deepEqual(tip(1, 1.3), [-45, 0]);
  assert.deepEqual(tip(Infinity, 1.3), [45, 0]);
  assert.deepEqual(tip(1, 1), [-45, 0], '上限設成 1 倍時不可以除以 0');
  for (const [v, cap] of [[1, 1], [1.2, 1], [Infinity, 1.3]]) assert.doesNotMatch(gauge(v, cap), /NaN|Infinity/);
});

test('資產配置：沒有的類別也列出來但不佔位子；點圖例看裡面，超過六項收成一列；名字裡的標籤不會變成網頁元素', () => {
  const s = summaryOf(ledger({ accounts: [...Array.from({ length: 8 }, (_, i) => ({ name: i ? `帳戶${i}` : '<img src=x>', type: 'cash', class: '現金', balance: 100_000 * (8 - i) })), { name: '屋', type: 'property', class: '房產', balance: 3_600_000 }] }));
  const html = allocationHtml(s.overview.classes, s.assets, deps);
  assert.match(words(html), /現金 360\.0 萬 50% 房產 360\.0 萬 50% 股票 — — 債券 — — 黃金 — —$/, '一樣多的照原本的類別順序，沒有的排最後');
  assert.equal(html.match(/<circle data-c=/g)?.length, 2);
  for (const key of ['assets', 'alloc']) {
    assert.match(info(key, s).said, /點上面的顏色，看那一類裡面有什麼/);
    const cash = info(key, s, { pick: '現金' });
    assert.match(cash.said, /&lt;img src=x> 80\.0 萬 帳戶1 70\.0 萬 .* 帳戶5 30\.0 萬 其他 2 項 30\.0 萬$/);
    assert.doesNotMatch(cash.live, /<img/);
  }
  assert.equal(info('alloc', s, { pick: '現金' }).value, '50%');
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
  assert.match(words(overviewTopHtml(s, deps)), /可支應生活 ： 3 個月/);
  const red = (/** @type {number} */ emergencyFundMonths) => /可支應生活<\/button>：<b class="neg">/.test(overviewTopHtml({ ...s, overview: { ...s.overview, living: { ...s.overview.living, goal: emergencyFundMonths } } }, deps));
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

test('可支應生活：剛好整除時，卡片、視窗、提醒都算成同一個月數；每月只花幾百元時寫元，不寫 0 萬', () => {
  for (const [spend, goal, label] of /** @type {[number, number, string][]} */ ([[32_000, 6, '6 個月'], [49_000, 3, '3 個月'], [57_000, 12, '1 年']])) {
    const s = summaryOf(ledger({ settings: { emergencyFundMonths: goal }, accounts: [{ name: '台幣', type: 'cash', balance: spend * goal }], transactions: [1, 2, 3].map(n => tx(n, 'expense', spend)) }));
    const top = overviewTopHtml(s, deps), shown = info('months', s);
    assert.ok(words(top).includes(`可支應生活 ： ${label}`), String(spend));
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

test('融資槓桿的試算：跌多少會超過上限、跌到哪裡可能被強制賣出，跟後端的斷頭距離是同一個數字', () => {
  const s = summaryOf(ledger({ settings: { ib: { lastEquity: { stock: 1200, cash: -200 } }, ibMaintenancePct: 35 } }));
  const line = Math.round(s.ib.mcDist);
  const at = (/** @type {number} */ fall) => info('leverage', s, { fall });
  assert.equal(at(0).value, '1.20×');
  assert.match(at(0).said, /^股票市值 3\.6 萬 ÷ 自有資金 3\.0 萬 ＝ 融資槓桿 1\.20× .*目前低於你的上限 1\.30×/);
  assert.match(at(30).said, /超過你的上限 1\.30×/);
  assert.match(at(line + 1).said, /可能已經被券商強制賣出/);
  assert.doesNotMatch(at(line - 1).said, /強制賣出/);
  assert.ok(at(0).notes.includes(`若維持保證金率為 35%，持股市值跌約 ${line}% 時可能被平倉`), '用他設定的保證金率，不是預設的 25%');
  const free = info('leverage', summaryOf(ledger()));
  assert.equal(free.value, '1.00×');
  assert.equal(free.controls, '');
  const wiped = info('leverage', summaryOf(ledger({ settings: { ib: { lastEquity: { stock: 0, cash: -600 } } } })));
  assert.equal(wiped.value, '淨值為負');
  assert.doesNotMatch(wiped.said, /NaN|Infinity/);
});

test('淨資產的試算：用現金還債，兩邊一起變少、淨資產不變；沒有現金或沒有負債就不放那一條', () => {
  const s = summaryOf(ledger({ accounts: [{ name: 'a', type: 'cash', balance: 500_000 }, { name: 'b', type: 'liability', balance: -200_000 }] }));
  assert.match(info('net', s, { pay: 20 }).said, /^總資產 30\.0 萬 − 總負債 0\.0 萬 ＝ 淨資產 30\.0 萬/);
  assert.match(info('net', s).controls, /max="20"/, '最多還到沒有負債');
  assert.equal(info('net', summaryOf(ledger({ accounts: [{ name: 'a', type: 'cash', balance: 500_000 }] }))).controls, '');
});

test('前月現金流視窗：一筆一顆開關、一次性是關的、名字會跳脫；超過六筆收起來、按了才攤開', () => {
  const s = summaryOf(ledger({ transactions: [tx(1, 'income', 90_000, { summary: '<b>賣車' , oneOff: true }), ...Array.from({ length: 8 }, (_, i) => tx(1, 'expense', 10_000 * (i + 1)))] }));
  const shut = info('flow', s), on8 = info('flow', s, { more: 'expense' });
  assert.equal(shut.live.match(/role="switch"/g)?.length, 1 + 6);
  assert.match(shut.said, /其他 2 筆，共 3\.0 萬/);
  assert.equal(on8.live.match(/role="switch"/g)?.length, 1 + 8);
  assert.match(shut.live, /aria-checked="false"><i><\/i><span>&lt;b>賣車/);
  assert.match(shut.said, /另外列出：一次性 1 筆，合計 \+9\.0 萬$/);
  assert.equal(info('flow', summaryOf(ledger())).value, '尚未記帳');
});

test('前月每一筆都標成一次性：卡片與視窗都說沒有平常收支，不寫 +0；開關還在，標錯了打得回來', () => {
  const s = summaryOf(ledger({ transactions: [tx(1, 'income', 90_000, { oneOff: true }), tx(1, 'expense', 20_000, { oneOff: true })] }));
  const top = overviewTopHtml(s, deps), shown = info('flow', s);
  assert.match(words(top), /前月現金流 沒有平常收支 \d{4} 年 \d{1,2} 月$/);
  assert.doesNotMatch(top, /ov-bars/);
  assert.equal(shown.value, '沒有平常收支');
  assert.match(String(shown.lead), /每一筆都標成了一次性/);
  assert.doesNotMatch(shown.live, /oi-eq/);
  assert.equal(shown.live.match(/role="switch"/g)?.length, 2);
  // 對照組：有一筆平常的就照算
  const mixed = summaryOf(ledger({ transactions: [tx(1, 'income', 90_000, { oneOff: true }), tx(1, 'expense', 20_000)] }));
  assert.match(overviewTopHtml(mixed, deps), /ov-bars/);
  assert.doesNotMatch(words(overviewTopHtml(mixed, deps)), /一次性/, '卡片上不寫一次性，點開的說明才列');
  assert.match(info('flow', mixed).live, /另外列出：一次性 1 筆/);
  assert.match(info('flow', mixed).live, /oi-eq/);
});

test('前月現金流的卡片、它的說明視窗、日常收支走勢用同一個圖示；總覽用到的圖示都畫得出來', () => {
  const s = summaryOf(ledger()), named = { ...deps, icon: (/** @type {string} */ name) => `<svg data-icon="${name}"></svg>` };
  const html = overviewTopHtml(s, named) + allocationHtml(s.overview.classes, s.assets, named) + trendsHtml({ worth: { '1y': { daily: false, rows: [] } }, flow: [] }, 0, named);
  const before = (/** @type {string} */ title) => html.match(new RegExp(`data-icon="([^"]+)"></svg>(?:<[^>]+>)*${title}`))?.[1];
  const shown = overviewInfo('flow', s, deps)?.icon;
  assert.deepEqual([before('前月現金流'), before('日常收支走勢')], [shown, shown]);
  const names = [...html.matchAll(/data-icon="([^"]+)"/g)].map(m => m[1]);
  assert.ok(names.length >= 6);
  for (const name of names) assert.match(icon(name), /<path|<rect|<circle|<ellipse/, name);
});

test('可支應生活滿一年就寫幾年幾個月：卡片跟說明視窗寫成同一個字', () => {
  assert.deepEqual([0, 1, 11, 12, 13, 24, 37].map(monthsLabel), ['0 個月', '1 個月', '11 個月', '1 年', '1 年 1 個月', '2 年', '3 年 1 個月']);
  const s = summaryOf(ledger({ accounts: [{ name: '台幣', type: 'cash', balance: 37 * 50_000 }], transactions: [1, 2, 3].map(n => tx(n, 'expense', 50_000)) }));
  assert.match(words(overviewTopHtml(s, deps)), /可支應生活 ： 3 年 1 個月 /);
  assert.equal(info('months', s).value, '3 年 1 個月');
  assert.match(info('months', s).said, /＝ 可支應時間 3 年 1 個月/);
});

test('現金餘額旁的預備金勳章：到目標是綠的「充足」、不到是紅的「不足」、算不出月數就不放；不再放占總資產的圓環', () => {
  const at = (/** @type {number} */ months, goal = 6) => overviewTopHtml(summaryOf(ledger({ settings: { emergencyFundMonths: goal }, accounts: [{ name: '台幣', type: 'cash', balance: months * 50_000 }], transactions: [1, 2, 3].map(n => tx(n, 'expense', 50_000)) })), deps);
  const badge = (/** @type {string} */ html) => html.match(/<img class="ov-badge" src="([^"]+)" alt="([^"]+)">/)?.slice(1);
  assert.deepEqual(badge(at(6)), ['assets/fund-ok.svg', '預備金充足'], '剛好到目標算充足，跟數字不標紅同一條線');
  assert.deepEqual(badge(at(5)), ['assets/fund-low.svg', '預備金不足']);
  assert.deepEqual(badge(at(5, 3)), ['assets/fund-ok.svg', '預備金充足'], '看的是自己設的目標');
  assert.match(at(5), /可支應生活<\/button>：<b class="neg">/, '勳章紅的時候，月數也是紅的');
  const noSpend = overviewTopHtml(summaryOf(ledger({ accounts: [{ name: '台幣', type: 'cash', balance: 100_000 }] })), deps);
  assert.match(words(noSpend), /可支應生活 ： — /);
  assert.equal(badge(noSpend), undefined, '沒有支出紀錄就不亮綠的');
  assert.doesNotMatch(at(6) + at(5), /ov-ring|占總資產/);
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
  assert.deepEqual([overviewInfo('cash', s, deps)?.icon, overviewInfo('leverage', s, deps)?.icon], ['lucide-wallet', 'seesaw']);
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

  const shown = info('holdings', s);
  assert.equal(shown.value, '36.0 萬');
  assert.equal(shown.lead, '8 檔，照市值由大到小。');
  const rows = [...shown.live.matchAll(/<li>(.*?)<\/li>/g)].map(m => words(m[1]));
  assert.equal(rows.length, 8, '全部列出，不收成「其他幾項」');
  assert.equal(rows[0], 'S7 第 7 檔 8.0 萬 22.2%');
  assert.ok(!shown.live.includes('<b>壞名字'), '名字要跳脫');
  assert.equal(s.ib.items.length, s.ib.count);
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
  const shown = info('subs', both);
  assert.match(shown.lead, /^1 項，平均每月要付的錢。年繳、季繳這類，停用那個月只算停用前的天數。$/);
  assert.match(shown.live, /年繳停了 <small>這個月停用<\/small>/);
  // 寫入端收得下負的金額；負的也照算進合計，清單跟底下那一列就要跟著列，不能只認大於零的
  const minus = { ...ended, name: '負的停了', amount: -3720 };
  const mixed = summaryOf(ledger({ subscriptions: [minus, { name: '月繳', amount: 100, cycle: 'monthly', since: '2026-01' }] }));
  assert.equal(mixed.subscriptions.items.reduce((sum, each) => sum + each.monthly, 0), mixed.subscriptions.monthly);
  assert.match(info('subs', mixed).live, /負的停了 <small>這個月停用<\/small><\/span><b>-3720<small>／年（這個月 -[\d.]+）/, '負的也寫這個月多少');
  const alone = summaryOf(ledger({ subscriptions: [minus] }));
  assert.ok(alone.subscriptions.monthly < 0 && alone.subscriptions.count === 0);
  assert.match(upcomingPaymentsHtml({ horizonDays: 30, items: [] }, { esc: String, money: String }, alone.subscriptions), /ov-foot/, '只剩負的也要看得到');
  assert.doesNotMatch(info('subs', summaryOf(ledger({ subscriptions: [{ name: '月繳', amount: 100, cycle: 'monthly', since: '2026-01' }] }))).lead + info('subs', summaryOf(ledger({ subscriptions: [{ name: '月繳', amount: 100, cycle: 'monthly', since: '2026-01' }] }))).live, /停用/);
});

test('固定訂閱清單：這個月稍後才停用、還沒開始的也標原因並寫這個月多少，清單加起來等於合計；說明照週期分開寫；週期查表不撈原型、空的不寫斜線；沒有東西就不畫空框', (t) => {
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
  const shown = info('subs', s);
  const rows = Object.fromEntries([...shown.live.matchAll(/<li>(.*?)<\/li>/g)].map(m => { const w = words(m[1]); return [w.split(' ')[0], w]; }));
  assert.equal(rows['月底停月繳'], '月底停月繳 這個月停用 390 ／月（這個月 0）');
  assert.equal(rows['月底停年繳'], '月底停年繳 這個月停用 3720 ／年（每月 310）', '停在月底＝這個月整月都算，跟平常一樣就寫每月');
  assert.equal(rows['下個月才開始'], '下個月才開始 還沒開始 200 ／月（這個月 0）');
  assert.equal(rows['怪週期'], '怪週期 50 ／toString', '不撈原型上的函式');
  assert.equal(rows['沒週期'], '沒週期 60', '空的週期不寫斜線');
  assert.match(shown.lead, /月繳的，停用那個月不算。年繳、季繳這類，停用那個月只算停用前的天數。還沒開始的，這個月不算。$/, '月繳跟年繳停用那個月的算法不一樣，說明分開寫');
  const onlyMonthly = summaryOf(ledger({ subscriptions: [subs[0], { name: '月繳', amount: 100, cycle: 'monthly', since }] }));
  assert.match(info('subs', onlyMonthly).lead, /^2 項，平均每月要付的錢。月繳的，停用那個月不算。$/, '只有月繳停用時不寫按天數');
  const none = summaryOf(ledger({}));
  assert.equal(info('subs', none).live + info('holdings', none).live, '', '沒有東西就不畫空框');
  // 停用日當天：月繳已經停了、這個月又不算錢，就不列；年繳停在月底，這個月整月都算，照列
  t.mock.timers.setTime(new Date(2026, 11, 31, 12).getTime());
  const last = summaryOf(ledger({ subscriptions: subs.slice(0, 2) })).subscriptions.items.map((/** @type {any} */ each) => each.name);
  assert.deepEqual(last, ['月底停年繳']);
});

test('固定訂閱視窗：全部列出每一項多少錢、多久一次；不是月繳的另寫換成每月多少；項數跟卡片同一個篩選、合計跟每月平均同一個算法', () => {
  const sub = (/** @type {string} */ name, /** @type {number} */ amount, /** @type {string} */ cycle, more = {}) => ({ name, amount, cycle, since: '2026-01', ...more });
  const subscriptions = [sub('月繳', 300, 'monthly'), sub('年繳', 1200, 'yearly'), sub('季繳', 900, 'quarterly'), sub('<i>壞</i>', 100, 'monthly'), sub('停了', 999, 'monthly', { status: 'ended' }), ...Array.from({ length: 4 }, (_, i) => sub(`其他${i}`, 50, 'monthly'))];
  const s = summaryOf(ledger({ subscriptions }));
  const shown = info('subs', s);
  assert.equal(s.subscriptions.count, 8);
  assert.equal(s.subscriptions.items.length, 8, '停掉的不列，跟項數一樣');
  assert.equal(s.subscriptions.items.reduce((sum, each) => sum + each.monthly, 0), s.subscriptions.monthly);
  assert.equal(shown.value, '1000');
  assert.equal(shown.lead, '8 項，平均每月要付的錢。');
  const rows = [...shown.live.matchAll(/<li>(.*?)<\/li>/g)].map(m => words(m[1]));
  assert.equal(rows.length, 8, '全部列出，不收成「其他幾項」');
  assert.deepEqual(rows.slice(0, 2), ['月繳 300 ／月', '季繳 900 ／季（每月 300）'], '每月多的排前面');
  assert.ok(rows.includes('年繳 1200 ／年（每月 100）'));
  assert.ok(!shown.live.includes('<i>壞') && shown.live.includes('&lt;i'), '名字要跳脫');
});

test('每一個說明都講得出話；沒有這個說明就回空', () => {
  const s = summaryOf(ledger());
  for (const key of ['assets', 'net', 'debt', 'change', 'cash', 'months', 'leverage', 'flow', 'alloc', 'pay']) {
    const it = info(key, s);
    assert.ok(it.value && it.lead && it.notes, key);
    assert.doesNotMatch(it.value + it.live, /NaN|Infinity|undefined/, key);
  }
  assert.equal(overviewInfo('toString', s, deps), null);
});

test('圓環中間那層蓋在整個圓環上：凡是滑圓環那一段會有反應的圓環，中間那層都放掉滑鼠，不然真瀏覽器滑不到底下那一段', () => {
  const css = readFileSync(new URL('../public/overview.css', import.meta.url), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
  // 有滑過反應的三個圓環：總覽資產配置（overview-windows.js）、消費回顧、資產配置頁
  for (const scope of ['.ov-alloc', '.ov-rv', '.as-ring']) {
    assert.match(css, new RegExp(`^${scope.replace('.', '\\.')} \\.ov-ring > div \\{ pointer-events: none; \\}$`, 'm'), scope);
  }
});
