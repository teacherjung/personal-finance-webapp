// @ts-check
// 總覽「小森森提醒」的分組與排版（純字串）：哪一件放最前面、哪些列在外面、上限合成一列、明細怎麼分三張卡，以及後端給的日期與占比。
// 守不到：真瀏覽器的排版；按鈕真的開得出視窗（在 test/daily-numbers-ui.test.js、test/etf-check-ui.test.js）。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { reminderBoardHtml, reminderDetailHtml, reminderLeadHtml } from '../public/modules/reminder-board.js';
import { buildSummary } from '../lib/derive.js';

/** @typedef {import('../lib/types.js').Reminder} Reminder */
const deps = { esc: (/** @type {any} */ v) => String(v).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/"/g, '&quot;'), icon: () => '' };
const words = (/** @type {string} */ html) => html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
const rowsOf = (/** @type {string} */ html) => [...html.matchAll(/<li class="rb-row[^>]*>(.*?)<\/li>/gs)].map(m => words(m[1]));

/** @param {string} key @param {Reminder['level']} level @param {string} module @param {Partial<Reminder>} [more] @returns {Reminder} */
const make = (key, level, module, more = {}) => ({ key, level, module, title: `${key} 的標題`, detail: `${key} 的說明`, ...more });
const due = (/** @type {any} */ over) => ({ kind: 'card', what: 'pay', name: '甲銀行', date: '2026-12-21', days: 2, ...over });
const limit = (/** @type {any} */ scope, /** @type {string} */ name, /** @type {number} */ pct, /** @type {number} */ cap, more = {}) => ({ scope, name, pct, cap, ...more });

const insurance = make('ins-pay-p1', 'danger', '保險', { due: due({ kind: 'insurance', name: '示範醫療險', date: '2026-12-16', days: -3 }) });
const card = make('card-due-k1', 'warn', '卡片', { due: due({ statementDay: 5 }) });
const drift = make('alloc-drift', 'info', '資產配置');
const caps = [
  make('conc-stock-GOOGL', 'warn', '投資', { limit: limit('stock', 'GOOGL', 5.2, 5) }),
  make('conc-stock-AAPL', 'warn', '投資', { limit: limit('stock', 'AAPL', 9.449, 5) }),
  make('conc-equity-total', 'warn', '投資', { limit: limit('total', '股票總曝險', 163.6, 90) }),
  make('conc-country-日本', 'warn', '投資', { limit: limit('country', '日本', 18.1, 15, { throughEtf: true }) }),
];
const etf = make('etf-weights-blocked:EIMI', 'info', '投資', { etfCheck: /** @type {any} */ ({ symbol: 'EIMI', from: 'IEMG', withoutUs: false, asOf: '2026-12-15', nowAsOf: '2026-11-30', gap: { country: '台灣', now: 0.267, next: 0.401 }, rows: [], url: '' }) });
const seen = { calm: true, reminders: { new: [], ongoing: [], cleared: [] }, tierChanges: [] };
const withNew = (/** @type {string[]} */ ...keys) => ({ ...seen, reminders: { ...seen.reminders, new: keys.map(key => ({ key })) } });

test('最上面放最急的那一件：強制平倉的風險先於保險漏繳，保險先於別的；同一種先看日期', () => {
  const lead = (/** @type {Reminder[]} */ ...list) => words(reminderLeadHtml(list, deps));
  const sub = make('sub-overdue-s', 'danger', '訂閱'), lev = make('ib-leverage', 'danger', '投資');
  assert.match(lead(sub, insurance, card), /^小森森提醒 優先處理 先確認示範醫療險是否已繳費 原繳費日為 12\/16（三），已過 3 天。 已繳請更新下次繳費日，未繳請盡快處理。 3 件要注意 保險追蹤$/);
  assert.match(lead(sub, insurance, lev), /優先處理 ib-leverage 的標題 ib-leverage 的說明 3 件要注意 投資組合$/);
  const older = make('ins-pay-p2', 'danger', '保險', { due: due({ kind: 'insurance', name: 'XYZ', date: '2026-12-10', days: -9 }) });
  assert.match(lead(insurance, older), /先確認 XYZ 是否已繳費/, '英文名字前後空一格');
  assert.match(lead(make('ins-pay-p3', 'danger', '保險', { due: due({ kind: 'insurance', name: '壽險', days: 0 }) })), /ins-pay-p3 的標題/, '還沒過期就不寫已過幾天');
});

test('沒有「高」的時候不寫優先處理，也沒有按鈕；右上角只寫有的那幾種數字', () => {
  assert.match(words(reminderLeadHtml([card, drift, etf], deps)), /1 件要注意 1 件待確認$/);
  assert.doesNotMatch(reminderLeadHtml([card], deps), /優先處理|data-rb-go|待確認/);
  assert.doesNotMatch(reminderLeadHtml([drift], deps), /rb-counts/, '一般提示不算進「要注意」');
});

test('持續追蹤：外面只列要注意的，最急那一件不重複列；超過上限的合成一列、照整體、國家、個股的順序，同一類超出多的在前', () => {
  const html = reminderBoardHtml([drift, ...caps, card, insurance], seen, deps);
  assert.deepEqual(rowsOf(html), ['2 天後 甲銀行信用卡繳款 12/21（一）到期，每月 5 日結帳。 查看帳單', '超出上限 4 項投資凍結加碼 股票總曝險、日本曝險、AAPL 和 GOOGL。 查看明細']);
  assert.match(words(html), /持續追蹤 7 項 查看全部/, '數字是全部，外面沒列的也算');
  assert.doesNotMatch(html, /投資提醒/, '沒有要核對的就沒有那一段');
  assert.match(words(reminderBoardHtml([drift], seen, deps)), /持續追蹤 1 項 查看全部 這 1 項都不急，有空再看。$/);
  assert.match(words(reminderBoardHtml([insurance, drift], seen, deps)), /持續追蹤 2 項 查看全部 其餘 1 項都不急，有空再看。$/, '最急的那一件已經在上面，這裡講的是剩下的');
  assert.equal(words(reminderBoardHtml([insurance], seen, deps)), '', '只有一件而且已經在最上面');
});

test('明細的「超出」跟同一列看到的兩個數字對得起來：先進位再相減', () => {
  const row = (/** @type {number} */ pct, /** @type {number} */ cap) => words(/<tbody>(.*?)<\/tbody>/s.exec(reminderDetailHtml([make('conc-stock-X', 'warn', '投資', { limit: limit('stock', 'X', pct, cap) })], '2026-12-19', deps))?.[1] ?? '');
  assert.match(row(5.14, 5.05), /X 5\.1% 5\.1% 不到 0\.1$/);
  assert.match(row(5.26, 5.04), /X 5\.3% 5\.0% \+0\.3$/);
});

test('剛出現的標「新」並且列出來，一般提示也列；洞察還沒到、抓不到、第一次打開時不標，也不說沒有新提醒', () => {
  const list = [drift, card, etf, ...caps];
  assert.deepEqual(rowsOf(reminderBoardHtml(list, withNew('alloc-drift', 'conc-stock-AAPL'), deps)).map(r => [/ 新 /.test(r), r.split(' ')[0]]),
    [[false, '2'], [true, '超出上限'], [true, '參考']], '上限那一列排在一般提示前面');
  assert.match(words(reminderBoardHtml(list, withNew('etf-weights-blocked:EIMI', 'alloc-drift'), deps)), /^投資提醒 上次查看後新增 1 項 EIMI 台灣比重 待確認 參考值尚未套用 目前採用 26\.7% 2026\/11\/30 /, '這個數字只算這一段的');
  assert.match(words(reminderBoardHtml(list, seen, deps)), /^投資提醒 沒有新提醒 EIMI 台灣比重 待確認 目前採用 26\.7% IEMG 參考值 40\.1% 差異 \+13\.4 個百分點 核對資料/, '看過之後縮成一行、不寫日期');
  for (const ins of [null, { error: 'x' }, { ...withNew('alloc-drift'), firstRun: true }]) {
    const html = reminderBoardHtml(list, ins, deps);
    assert.doesNotMatch(html, /rb-new|沒有新提醒|新增/);
    assert.equal(rowsOf(html).length, 2);
  }
});

test('估值跳檔跟要核對的放同一段；解除的寫一行；什麼都沒有時說沒有', () => {
  const ins = { ...seen, tierChanges: [{ market: 'us', from: 1, to: 0 }], reminders: { ...seen.reminders, cleared: [{ key: 'x', title: '舊的<b>那件' }] } };
  const html = reminderBoardHtml([card], ins, deps);
  assert.match(words(html), /^投資提醒 上次查看後新增 1 項 美股估值：\S+ → \S+ 看說明 持續追蹤/);
  assert.match(html, /已解除：舊的&lt;b>那件/);
  assert.equal(words(reminderBoardHtml([], seen, deps)), '目前沒有要追蹤的提醒。');
  assert.match(words(reminderBoardHtml([], { ...seen, tierChanges: [{ market: '__proto__', from: 0, to: 1 }] }, deps)), /__proto__估值/, '沒見過的市場照原字寫');
});

test('明細分三張卡，最急的那一類排最前面；占比與上限用看得到的數字相減', () => {
  const html = reminderDetailHtml([drift, ...caps, card, insurance, etf], '2026-12-19', deps);
  assert.deepEqual([...html.matchAll(/<h3>(.*?)<\/h3>/g)].map(m => m[1]), ['繳費與到期', '投資上限', '其他提醒']);
  assert.match(words(html), /今天 2026\/12\/19 已過 3 天 12\/16（三） 示範醫療險保費繳款日已過 已繳請更新下次繳費日，未繳請盡快處理。 保險追蹤 2 天後 12\/21（一） 甲銀行信用卡繳款 每月 5 日結帳。 查看帳單/);
  assert.match(words(html), /4 項凍結加碼 查看規則 .*整體 股票總曝險 163\.6% 90\.0% \+73\.6 國家 日本 （含 ETF 持股） 18\.1% 15\.0% \+3\.1 個股 AAPL 9\.4% 5\.0% \+4\.4 個股 GOOGL 5\.2% 5\.0% \+0\.2 凍結加碼＝/);
  assert.match(words(html), /股票總曝險只有在重壓訊號期，才可以接近上限。/);
  assert.doesNotMatch(html, /EIMI/, '等著核對的在外面那張卡，不在明細');
  const only = reminderDetailHtml([make('c', 'warn', '投資', { limit: limit('stock', 'MSFT', 5.04, 5) }), make('lev', 'danger', '投資')], '2026-12-19', deps);
  assert.deepEqual([...only.matchAll(/<h3>(.*?)<\/h3>/g)].map(m => m[1]), ['其他提醒', '投資上限']);
  assert.match(words(only), /MSFT 5\.0% 5\.0% 不到 0\.1/, '看起來一樣時不寫 +0.0');
  assert.doesNotMatch(only, /重壓訊號期/, '沒有股票總曝險那一列就不講它');
});

test('各種到期的說法：續費、停用、今天、逾期；名字空白也讀得通；名字裡有「卡」就不再寫信用卡', () => {
  const said = (/** @type {any} */ d, /** @type {Partial<Reminder>} */ more = {}) => rowsOf(reminderDetailHtml([make('k', 'warn', '訂閱', { due: due(d), ...more })], '2026-12-19', deps))[0];
  assert.equal(said({ kind: 'subscription', name: 'Netflix' }), '2 天後 12/21（一） Netflix 續費 訂閱追蹤');
  assert.equal(said({ kind: 'subscription', what: 'end', name: '合成影音', days: 0, date: '2026-12-19' }), '今天 12/19（六） 合成影音停用 訂閱追蹤');
  assert.equal(said({ kind: 'subscription', name: '合成影音', days: -1, date: '2026-12-18' }), '已過 1 天 12/18（五） 合成影音續費日已過 多半已自動扣款，請把下次續費日更新到下一期。 訂閱追蹤');
  assert.equal(said({ kind: 'insurance', what: 'end', name: '' }, { module: '保險' }), '2 天後 12/21（一） （未命名）保障停用 保險追蹤');
  assert.equal(said({ kind: 'insurance', name: '壽險' }, { module: '保險', detail: '保費 1,000 / 年繳' }), '2 天後 12/21（一） 壽險繳保費 保費 1,000 / 年繳。 保險追蹤');
  assert.equal(said({ name: '聯名卡' }, { module: '卡片' }), '2 天後 12/21（一） 聯名卡繳款 查看帳單');
  assert.equal(said({ name: 'A' }, { module: 'toString' }), '2 天後 12/21（一） A 信用卡繳款', '沒有對應頁面就沒有按鈕');
});

test('使用者填的文字不會變成網頁標籤：名字、標題、說明、國家、代號', () => {
  const bad = '<img src=x>';
  const list = [make('a', 'danger', '投資', { title: bad, detail: bad }), make('b', 'warn', '訂閱', { due: due({ kind: 'subscription', name: bad }) }), make('c', 'warn', '投資', { limit: limit('stock', bad, 6, 5) }),
    make('d', 'warn', '收支', { title: bad, detail: bad }), make('e', 'danger', '保險', { due: due({ kind: 'insurance', name: bad, days: -3 }) })];
  for (const html of [reminderLeadHtml([list[0]], deps), reminderLeadHtml([list[4]], deps), reminderBoardHtml(list, withNew('b', 'c', 'd'), deps), reminderDetailHtml(list, bad, deps)]) {
    assert.match(html, /&lt;img src=x>/);
    assert.doesNotMatch(html, /<img src=x>/);
  }
});

test('後端給的日期與占比：繳費、停用、逾期帶日期與天數，超過上限的帶占比與上限', () => {
  const iso = (/** @type {number} */ n) => { const d = new Date(); d.setDate(d.getDate() + n); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
  const today = new Date(), inTwo = new Date(today.getFullYear(), today.getMonth(), today.getDate() + 2);
  const db = /** @type {any} */ ({ settings: { usdTwd: 1, ibConcentrationPct: 5, countryCapPct: 15, equityCapPct: 90 }, accounts: [], transactions: [],
    holdings: [{ id: 'h', symbol: 'TSLA', layer: 'stock', currency: 'TWD', quantity: 1, price: 100, source: 'ib' }, { id: 't', symbol: 'ZZZ1', country: '台灣', layer: 'stock', currency: 'TWD', quantity: 1, price: 100, source: 'ib' }],
    cards: [{ id: 'k1', name: '甲銀行', type: 'credit', dueDay: inTwo.getDate(), statementDay: 5 }],
    insurance: [{ id: 'p1', policyName: '壽險', nextPayment: iso(-3), premium: 1, premiumCycle: 'yearly' }, { id: 'p2', policyName: '醫療', nextPayment: iso(5), premium: 1, premiumCycle: 'yearly', endDate: iso(20) }],
    subscriptions: [{ id: 's1', name: '影音', cycle: 'monthly', amount: 1, nextCharge: iso(1), status: 'active' }, { id: 's2', name: '音樂', cycle: 'monthly', amount: 1, nextCharge: iso(-2), status: 'active' }, { id: 's3', name: '雜誌', cycle: 'monthly', amount: 1, endsOn: iso(3), nextCharge: iso(3), status: 'ending' }] });
  const reminders = buildSummary(db).reminders;
  const dues = Object.fromEntries(reminders.flatMap(r => r.due ? [[r.key, [r.due.kind, r.due.what, r.due.name, r.due.date, r.due.days]]] : []));
  const at = (/** @type {RegExp} */ re) => Object.entries(dues).find(([key]) => re.test(key))?.[1];
  assert.deepEqual(at(/^card-due-k1/), ['card', 'pay', '甲銀行', iso(2), 2]);
  assert.equal(reminders.find(r => r.key.startsWith('card-due-k1'))?.due?.statementDay, 5);
  assert.deepEqual(at(/^ins-pay-p1/), ['insurance', 'pay', '壽險', iso(-3), -3]);
  assert.deepEqual(at(/^ins-pay-p2/), ['insurance', 'pay', '醫療', iso(5), 5]);
  assert.deepEqual(at(/^ins-ending-p2/), ['insurance', 'end', '醫療', iso(20), 20]);
  assert.deepEqual(at(/s1/), ['subscription', 'pay', '影音', iso(1), 1]);
  assert.deepEqual(at(/s2/), ['subscription', 'pay', '音樂', iso(-2), -2]);
  assert.deepEqual(at(/s3/), ['subscription', 'end', '雜誌', iso(3), 3]);
  const limits = Object.fromEntries(reminders.flatMap(r => r.limit ? [[r.key, r.limit]] : []));
  assert.deepEqual(limits['conc-equity-total'], { scope: 'total', name: '股票總曝險', pct: 100, cap: 90 });
  assert.deepEqual(limits['conc-stock-TSLA'], { scope: 'stock', name: 'TSLA', pct: 50, cap: 5 });
  assert.deepEqual(limits['conc-country-台灣'], { scope: 'country', name: '台灣', pct: 50, cap: 15, throughEtf: true });
});
