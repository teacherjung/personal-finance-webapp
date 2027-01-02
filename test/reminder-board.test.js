// @ts-check
// 總覽「小森森提醒」的排版（純字串）：那張卡寫哪一件、數字怎麼算、兩個視窗各放什麼、明細怎麼分三張卡，以及後端給的日期與占比。
// 守不到：真瀏覽器的排版；按鈕真的開得出視窗（在 test/daily-numbers-ui.test.js、test/etf-check-ui.test.js）。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { investReminderHtml, reminderCardHtml, reminderDetailHtml } from '../public/modules/reminder-board.js';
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
const TODAY = '2026-12-19', cardSays = (/** @type {Reminder[]} */ list, /** @type {any} */ ins = seen) => words(reminderCardHtml(list, ins, TODAY, deps));
const detailOf = (/** @type {Reminder[]} */ list, /** @type {any} */ ins = seen, day = TODAY) => reminderDetailHtml(list, ins, day, deps);
const withNew = (/** @type {string[]} */ ...keys) => ({ ...seen, reminders: { ...seen.reminders, new: keys.map(key => ({ key })) } });

test('卡上寫最急的那一件：強制平倉的風險先於保險漏繳，保險先於別的；同一種先看日期', () => {
  const sub = make('sub-overdue-s', 'danger', '訂閱'), lev = make('ib-leverage', 'danger', '投資');
  assert.equal(cardSays([sub, insurance, card]), '小森森提醒 優先處理 2026/12/19 先確認示範醫療險是否已繳費 原繳費日為 12/16（三），已過 3 天。 持續追蹤 3 項 保險追蹤');
  assert.equal(cardSays([sub, insurance, lev]), '小森森提醒 優先處理 2026/12/19 ib-leverage 的標題 ib-leverage 的說明 持續追蹤 3 項 投資組合');
  const older = make('ins-pay-p2', 'danger', '保險', { due: due({ kind: 'insurance', name: 'XYZ', date: '2026-12-10', days: -9 }) });
  assert.match(cardSays([insurance, older]), /先確認 XYZ 是否已繳費/, '英文名字前後空一格');
  assert.match(cardSays([make('ins-pay-p3', 'danger', '保險', { due: due({ kind: 'insurance', name: '壽險', days: 0 }) })]), /ins-pay-p3 的標題/, '還沒過期就不寫已過幾天');
  const lastYear = make('ins-pay-p4', 'danger', '保險', { due: due({ kind: 'insurance', name: '壽險', date: '2025-12-16', days: -368 }) });
  assert.match(cardSays([lastYear]), /原繳費日為 2025\/12\/16（二），已過 368 天。/, '過了一年多，要看得出是哪一年');
});

test('沒有「高」的時候：三天內要付的錢寫在最上面、有按鈕；更遠的、停用日、已過期的都不上去，只講整體狀況', () => {
  assert.equal(cardSays([card, drift]), '小森森提醒 2026/12/19 2 天後是甲銀行的繳款日 這裡不知道你繳了沒，已經繳了就不用理它。 持續追蹤 2 項 查看帳單');
  const at = (/** @type {number} */ days, more = {}) => cardSays([make('k', 'info', '訂閱', { due: due({ kind: 'subscription', name: '合成影音', days, ...more }) })]);
  assert.match(at(3), /3 天後要繳合成影音訂閱費 持續追蹤/, '不是卡費，就不說不知道繳了沒');
  for (const said of [at(4), at(1, { what: 'end' }), at(-1)]) assert.equal(said, '小森森提醒 2026/12/19 今天可以從容檢查 持續追蹤 1 項');
  const near = make('card-due-k2', 'warn', '卡片', { due: due({ name: '乙銀行', days: 1, date: '2026-12-20' }) });
  assert.match(cardSays([card, near]), /明天是乙銀行的繳款日 /, '先到的在前');
  assert.equal(cardSays([make('a', 'warn', '收支')]), '小森森提醒 2026/12/19 有幾件事值得留意 持續追蹤 1 項');
  assert.equal(cardSays([]), '小森森提醒 2026/12/19 今天可以從容檢查 目前沒有要追蹤的');
});

test('卡費跟保費、訂閱同一天：「已經繳了就不用理它」只對卡費成立，不可以接在保費後面；兩邊分開講、各數各的', () => {
  const also = (/** @type {string} */ key, /** @type {string} */ module, /** @type {any} */ over) => make(key, 'warn', module, { due: due(over) });
  const policy = also('ins-pay-p', '保險', { kind: 'insurance', name: '壽險' }), sub = also('sub-charge-s', '訂閱', { kind: 'subscription', name: '合成影音' }), other = also('card-due-k2', '卡片', { name: '乙銀行' });
  assert.equal(cardSays([card, policy]), '小森森提醒 2026/12/19 2 天後要繳壽險保費 2 天後是甲銀行的繳款日，這裡不知道你繳了沒。 持續追蹤 2 項 保險追蹤');
  assert.match(cardSays([card, other, policy, sub]), / 2 天後要繳壽險保費等 2 筆 2 天後是甲銀行等 2 筆的繳款日，這裡不知道你繳了沒。 /);
  assert.match(cardSays([card, also('ins-pay-p', '保險', { kind: 'insurance', name: '壽險', days: 3, date: '2026-12-22' })]), / 2 天後是甲銀行的繳款日 這裡不知道你繳了沒，已經繳了就不用理它。 .*查看帳單$/, '不同天就只講先到的');
});

test('明細每一列的按鈕：講的是某一個月的，直接開那個月；沒有月份的開那一頁；沒有頁可以去的，不放按鈕', () => {
  const html = detailOf([make('a', 'warn', '收支', { month: '2026-12' }), make('b', 'warn', '收支'), make('c', 'info', '資產配置'), make('d', 'info', '別的', { month: '2026-12' })]);
  assert.deepEqual([...html.matchAll(/data-rb-go="(.)" href="([^"]*)">([^<]*)</g)].map(m => m.slice(1)), [['a', '#cashflow?month=2026-12', '銀行收支'], ['b', '#cashflow', '銀行收支'], ['c', '#assets', '資產配置']]);
});

test('明細的「超出」跟同一列看到的兩個數字對得起來：先進位再相減', () => {
  const row = (/** @type {number} */ pct, /** @type {number} */ cap) => words(/<tbody>(.*?)<\/tbody>/s.exec(detailOf([make('conc-stock-X', 'warn', '投資', { limit: limit('stock', 'X', pct, cap) })]))?.[1] ?? '');
  assert.match(row(5.14, 5.05), /X 5\.1% 5\.1% 不到 0\.1$/);
  assert.match(row(5.26, 5.04), /X 5\.3% 5\.0% \+0\.3$/);
});

test('數字分兩種：要核對的 ETF 與估值換檔算「投資提醒」，其他都算「持續追蹤」；剛出現的標新幾件', () => {
  const list = [drift, card, etf, ...caps], tiers = { ...withNew('etf-weights-blocked:EIMI', 'alloc-drift', 'conc-stock-AAPL'), tierChanges: [{ market: 'us', from: 1, to: 0 }] };
  assert.match(cardSays(list), /投資提醒 1 項 持續追蹤 6 項 查看帳單$/);
  assert.match(cardSays(list, tiers), /投資提醒 2 項 新 2 持續追蹤 6 項 新 2 查看帳單$/);
  const invest = (/** @type {any} */ ins) => words(investReminderHtml(list, ins, deps));
  assert.match(invest(tiers), /^上次查看後新增 2 項 EIMI 台灣比重 待確認 參考值尚未套用 目前採用 26\.7% 2026\/11\/30 .*美股估值：\S+ → \S+ 看說明$/);
  assert.match(invest(seen), /^沒有新提醒 EIMI 台灣比重 待確認 目前採用 26\.7% IEMG 參考值 40\.1% 差異 \+13\.4 個百分點 核對資料$/, '看過之後縮成一行、不寫日期');
  assert.deepEqual(rowsOf(detailOf(list, tiers)).map(r => / 新 /.test(r)), [false, true], '上限另外在表格裡');
  assert.match(words(detailOf(list, tiers)), /AAPL 新 9\.4%/);
  assert.match(words(investReminderHtml([], { ...seen, tierChanges: [{ market: '__proto__', from: 0, to: 1 }] }, deps)), /__proto__估值/, '沒見過的市場照原字寫');
});

test('洞察還沒到、抓不到、第一次打開時：不標新，也不說沒有新提醒', () => {
  const list = [drift, card, etf];
  for (const ins of [null, { error: 'x' }, { ...withNew('alloc-drift', 'etf-weights-blocked:EIMI'), firstRun: true, tierChanges: [{ market: 'us', from: 1, to: 0 }] }]) {
    assert.match(cardSays(list, ins), /投資提醒 1 項 持續追蹤 2 項/);
    for (const html of [reminderCardHtml(list, ins, TODAY, deps), investReminderHtml(list, ins, deps), detailOf(list, ins)]) assert.doesNotMatch(html, /rb-new|沒有新提醒|新增|美股/);
  }
});

test('上次之後解除的寫在持續追蹤最下面', () => {
  const ins = { ...seen, reminders: { ...seen.reminders, cleared: [{ key: 'x', title: '舊的<b>那件' }] } };
  assert.match(words(detailOf([card], ins)), /已解除：舊的&lt;b>那件 你處理好了，或數字自己回到範圍內，才寫「已解除」；只是日期過了的，不會寫。$/, '要說清楚什麼才算');
  assert.doesNotMatch(detailOf([card]), /已解除/);
  // 卡上也要看得到：全部解除那天沒有「持續追蹤」可以按
  assert.match(cardSays([], ins), /目前沒有要追蹤的 已解除 1 項$/);
  assert.match(reminderCardHtml([], ins, TODAY, deps), /data-rb-open="cleared"/);
  assert.match(cardSays([card], ins), /持續追蹤 1 項 已解除 1 項/);
  assert.doesNotMatch(cardSays([card]), /已解除/);
});

test('一項都沒有時，兩個視窗都回空的：開著的那一個才知道不可以拿它去換', () => {
  assert.equal(detailOf([]), '');
  assert.equal(detailOf([etf]), '', '要核對的 ETF 在投資提醒，不在這裡');
  for (const ins of [null, { error: 'x' }]) assert.equal(investReminderHtml([card], ins, deps), '');
  assert.notEqual(investReminderHtml([card], seen, deps), '', '洞察到了，就說沒有新提醒');
});

test('洞察一天看一次：早上寫解除了、後來又出現的那一項，現在還在清單裡就不寫已解除；ETF 要核對的那一種也一樣', () => {
  const cleared = (/** @type {string[]} */ ...keys) => ({ ...seen, reminders: { ...seen.reminders, cleared: keys.map(key => ({ key, title: `${key} 的標題` })) } });
  for (const back of [caps[0], etf]) {
    for (const said of [cardSays([card, back], cleared(back.key)), words(detailOf([card, back], cleared(back.key)))]) assert.doesNotMatch(said, /已解除/, back.key);
    assert.match(cardSays([card, back], cleared(back.key, 'x')), /已解除 1 項 查看帳單$/);
    assert.match(words(detailOf([card, back], cleared(back.key, 'x'))), /[^：]已解除：x 的標題 你處理好了，或數字自己回到範圍內，才寫「已解除」；只是日期過了的，不會寫。$/);
  }
});

test('早上寫解除了，同一天借款又超過持股市值：槓桿和佔比算不出來了，投資的不寫「已解除」，別的照樣寫', () => {
  const under = make('ib-underwater', 'danger', '投資');
  const ins = { ...seen, reminders: { ...seen.reminders, cleared: [{ key: 'ib-leverage', title: '融資槓桿', module: '投資' }, { key: 'x', title: '繳好的保費', module: '保險' }] } };
  assert.match(cardSays([card], ins), /已解除 2 項/);
  assert.match(cardSays([under, card], ins), /已解除 1 項/);
  const said = words(detailOf([under, card], ins));
  assert.match(said, /已解除：繳好的保費 你處理好了/);
  assert.doesNotMatch(said, /融資槓桿/);
});

test('明細分三張卡，最急的那一類排最前面；占比與上限用看得到的數字相減', () => {
  const html = detailOf([drift, ...caps, card, insurance]);
  assert.deepEqual([...html.matchAll(/<h3>(.*?)<\/h3>/g)].map(m => m[1]), ['繳費與到期', '投資上限', '其他提醒']);
  assert.match(words(html), /今天 2026\/12\/19 已過 3 天 12\/16（三） 示範醫療險保費繳款日已過 已繳請更新下次繳費日，不用再繳的就清空；未繳請盡快處理。 保險追蹤 2 天後 12\/21（一） 甲銀行信用卡繳款日 每月 5 日結帳。 查看帳單 信用卡只看繳款日：這裡不知道你繳了沒，已經繳了就不用理它。過了那天，就換成下一期。/);
  assert.match(words(html), /4 項凍結加碼 查看規則 .*整體 股票總曝險 163\.6% 90\.0% \+73\.6 國家 日本 （含 ETF 持股） 18\.1% 15\.0% \+3\.1 個股 AAPL 9\.4% 5\.0% \+4\.4 個股 GOOGL 5\.2% 5\.0% \+0\.2 凍結加碼＝/);
  assert.match(words(html), /股票總曝險只有在重壓訊號期，才可以接近上限。/);
  const only = detailOf([make('c', 'warn', '投資', { limit: limit('stock', 'MSFT', 5.04, 5) }), make('lev', 'danger', '投資')]);
  assert.deepEqual([...only.matchAll(/<h3>(.*?)<\/h3>/g)].map(m => m[1]), ['其他提醒', '投資上限']);
  assert.match(words(only), /MSFT 5\.0% 5\.0% 不到 0\.1/, '看起來一樣時不寫 +0.0');
  assert.doesNotMatch(only, /重壓訊號期/, '沒有股票總曝險那一列就不講它');
  assert.doesNotMatch(detailOf([insurance]), /信用卡/, '沒有卡費那一列就不講它');
});

test('個股剛好在上限邊上：等於上限就沒有「投資上限」那張卡；超過不到 0.1 照樣講得出來，兩個數字不會看起來反而比上限小；解除之後那一句寫「剛超過」', () => {
  /** 淨資產 100 元、只有一檔 TSLA 時後端給的提醒。 @param {number} price @param {number} cap */
  const from = (price, cap) => buildSummary(/** @type {any} */ ({ settings: { usdTwd: 31, ibConcentrationPct: cap }, transactions: [], subscriptions: [],
    accounts: [{ id: 'c', type: 'cash', class: '現金', currency: 'TWD', balance: 100 - price }], holdings: [{ id: 'h', symbol: 'TSLA', layer: 'stock', price, quantity: 1 }] })).reminders;
  assert.doesNotMatch(detailOf(from(7, 7)), /投資上限|TSLA/);
  for (const cap of [5, 5.03]) assert.match(words(detailOf(from(5.04, cap))), /1 項凍結加碼 .*個股 TSLA 5\.0% 5\.0% 不到 0\.1 凍結加碼＝/, `上限 ${cap}%`);
  const cleared = from(5.04, 5).filter(r => r.key === 'conc-stock-TSLA');
  assert.match(words(detailOf(from(5, 5), { ...seen, reminders: { ...seen.reminders, cleared } })), /已解除：TSLA 5\.0%（剛超過個股上限 5%，凍結加碼）/);
});

test('各種到期的說法：續費、停用、今天、逾期；名字空白也讀得通；名字裡有「卡」就不再寫信用卡', () => {
  const said = (/** @type {any} */ d, /** @type {Partial<Reminder>} */ more = {}) => rowsOf(detailOf([make('k', 'warn', '訂閱', { due: due(d), ...more })]))[0];
  assert.equal(said({ kind: 'subscription', name: 'Netflix' }), '2 天後 12/21（一） Netflix 續費 訂閱追蹤');
  assert.equal(said({ kind: 'subscription', what: 'end', name: '合成影音', days: 0, date: '2026-12-19' }), '今天 12/19（六） 合成影音停用 訂閱追蹤');
  assert.equal(said({ kind: 'subscription', name: '合成影音', days: -1, date: '2026-12-18' }), '已過 1 天 12/18（五） 合成影音續費日已過 多半已自動扣款，請把下次續費日更新到下一期。 訂閱追蹤');
  assert.equal(said({ kind: 'subscription', name: '合成影音', days: -368, date: '2025-12-16' }), '已過 368 天 2025/12/16（二） 合成影音續費日已過 多半已自動扣款，請把下次續費日更新到下一期。 訂閱追蹤', '過了一年多，要看得出是哪一年');
  assert.equal(said({ kind: 'subscription', name: '合成影音', days: 17, date: '2027-01-05' }), '17 天後 01/05（二） 合成影音續費 訂閱追蹤', '還沒到的跨了年也不用寫年份');
  assert.equal(said({ kind: 'insurance', what: 'end', name: '' }, { module: '保險' }), '2 天後 12/21（一） （未命名）保障停用 保險追蹤');
  assert.equal(said({ kind: 'insurance', what: 'end', name: '壽險', days: -3, date: '2026-12-16' }, { module: '保險' }), '已過 3 天 12/16（三） 壽險保障已停用 續保了請更新保障迄日；不續保，請刪掉這張保單。 保險追蹤');
  assert.equal(said({ kind: 'insurance', name: '壽險' }, { module: '保險', detail: '保費 1,000 / 年繳' }), '2 天後 12/21（一） 壽險繳保費 保費 1,000 / 年繳。 保險追蹤');
  assert.equal(said({ name: '聯名卡' }, { module: '卡片' }), '2 天後 12/21（一） 聯名卡繳款日 查看帳單');
  assert.equal(said({ name: 'A' }, { module: 'toString' }), '2 天後 12/21（一） A 信用卡繳款日', '沒有對應頁面就沒有按鈕');
});

test('使用者填的文字不會變成網頁標籤：名字、標題、說明、國家、代號', () => {
  const bad = '<img src=x>';
  const list = [make('a', 'danger', '投資', { title: bad, detail: bad }), make('b', 'warn', '訂閱', { due: due({ kind: 'subscription', name: bad }) }), make('c', 'warn', '投資', { limit: limit('stock', bad, 6, 5) }),
    make('d', 'warn', '收支', { title: bad, detail: bad }), make('e', 'danger', '保險', { due: due({ kind: 'insurance', name: bad, days: -3 }) })];
  for (const html of [reminderCardHtml([list[0]], seen, bad, deps), reminderCardHtml([list[4]], seen, TODAY, deps), reminderCardHtml([{ ...list[1], level: 'info' }], seen, TODAY, deps), detailOf(list, withNew('b', 'c', 'd'), bad)]) {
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
