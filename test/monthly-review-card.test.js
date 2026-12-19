import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  MONTHLY_REVIEW_INFO,
  monthlyReviewCardHtml,
  monthlyReviewChartConfig,
  monthlyReviewMonthLabel,
  monthlyReviewSummary,
  unmatchedRefundInfoHtml,
  rewardInfoHtml,
} from '../public/modules/monthly-review-card.js';

const esc = (v) => String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const money = (v) => `${Number(v) < 0 ? '−' : ''}${Math.abs(Number(v)).toLocaleString('en-US')} 元`;
const wan = (v) => `${(Number(v) / 10000).toFixed(1)} 萬`;
const pct = (v) => `${Number(v).toFixed(1)}%`;
const fmt = { esc, money, wan, pct };
const review = {
  months: [
    { month: '2026-04', total: 10000, hasData: true, possiblyIncomplete: false },
    { month: '2026-05', total: 0, hasData: false, possiblyIncomplete: true },
    { month: '2026-06', total: 16000, hasData: true, possiblyIncomplete: false },
  ],
  selectedMonth: '2026-06',
  selected: {
    total: 16000,
    categories: [
      { name: '<飲食>', amount: 12000, pct: 75, subcategories: [{ name: '餐廳', amount: 12000, pct: 100 }] },
      { name: '生活', amount: 4000, pct: 25, subcategories: [{ name: '（未分子類）', amount: 4000, pct: 100 }] },
    ],
    cashflow: { income: 10000, expense: 18000, net: -8000, overdraft: true, overdraftAmount: 8000 },
  },
  unmatchedRefunds: { count: 1, total: 300, items: [{ date: '2026-07-01', store: '<退款店>', amount: 300 }] },
  rewards: { count: 1, total: 365, items: [{ date: '2025-09-14', store: '<回饋店>', amount: 365 }] },
};

test('月度回顧卡片：白話入口每一把鑰匙都長出按鈕、使用者文字跳脫、兩種尺與退款／回饋註記齊全', () => {
  const html = monthlyReviewCardHtml(review, fmt);
  assert.match(html, /月度回顧/);
  assert.match(html, /<details class="mr-category">/);
  assert.doesNotMatch(html, /<details class="mr-category" open/);
  assert.match(html, /&lt;飲食&gt;/, '使用者分類必須跳脫');
  // ⚠️ **兩層都要**：字面清單是「有哪幾把鑰匙」的存在性下限（加減鑰匙都被迫回來改這行），
  //    迴圈則保證每一把都真的長出按鈕。只留迴圈＝鑰匙與按鈕同進同退，整把 ⓘ 一起刪也全綠（本 repo 已記載過的盲區）。
  assert.deepEqual(Object.keys(MONTHLY_REVIEW_INFO).sort(), ['cashback', 'incomplete', 'lens', 'overdraft', 'refund', 'settled']);
  for (const key of Object.keys(MONTHLY_REVIEW_INFO)) assert.match(html, new RegExp(`data-mr-info="${key}"`), `${key} 這把 ⓘ 沒有長出按鈕`);
  assert.match(html, /<div class="mr-overdraft"><span>當月透支<\/span>/, '這張卡選的是已結束的月份，不是本月');
  assert.doesNotMatch(html, /本月透支/);
  assert.match(MONTHLY_REVIEW_INFO.cashback.html, /目前記錄裡總共折抵了多少<\/b>（不分月份）/);
  assert.match(html, /另有 1 筆退款/);
  assert.match(html, /另有 1 筆回饋/);
  assert.match(html, /資料可能未齊/);
});

test('月度回顧摘要：跳過空月比較最近有消費月份，分類與現金流仍使用選定月', () => {
  const text = monthlyReviewSummary(review, fmt);
  assert.equal(text, '6 月花了 1.6 萬，比 4 月多 6,000 元；最大宗是 &lt;飲食&gt; 75.0%；當月透支 −8,000 元。');
  assert.equal(monthlyReviewMonthLabel('2026-06', true), '2026 年 6 月');
});

test('月度回顧摘要：沒有更早的實際消費月份時不捏造增減比較', () => {
  const firstMonth = {
    ...review,
    months: [
      { month: '2026-05', total: 0, hasData: false, possiblyIncomplete: true },
      { month: '2026-06', total: 16000, hasData: true, possiblyIncomplete: false },
    ],
  };
  const text = monthlyReviewSummary(firstMonth, fmt);
  assert.doesNotMatch(text, /比 \d+ 月/);
  assert.match(text, /^6 月花了 1\.6 萬；最大宗是/);
});

test('月度回顧圖：本月不在資料中、點長條切月，未齊月份 tooltip 會提醒', () => {
  const selected = [];
  const config = monthlyReviewChartConfig(review, { money, onSelect: month => selected.push(month) });
  assert.deepEqual(config.data.labels, ['4 月', '5 月', '6 月']);
  assert.deepEqual(config.data.datasets[0].data, [10000, 0, 16000]);
  assert.equal(config.data.datasets[0].backgroundColor[1], '#A3937C');
  config.options.onClick({}, [{ index: 0 }]);
  config.options.onClick({}, [{ index: 2 }]);
  assert.deepEqual(selected, ['2026-04'], '目前月份不可重抓，其他長條才切換');
  assert.match(config.options.plugins.tooltip.callbacks.afterLabel({ dataIndex: 1 }), /資料可能未齊/);
  assert.equal(config.options.scales.y.ticks.callback(15000), '1.5萬', '半萬刻度不可四捨五入成和整萬相同的標籤');
});

test('未對應退款說明：列出日期、店家、金額且跳脫使用者文字', () => {
  const html = unmatchedRefundInfoHtml(review, { esc, money });
  assert.match(html, /退款會自動尋找/);
  assert.match(html, /2026-07-01/);
  assert.match(html, /&lt;退款店&gt;/);
  assert.match(html, /300 元/);
});

test('回饋說明：列出折抵日、帳單說明、金額且跳脫使用者文字（孿生的未對應退款函式有這題，這支原本沒有）', () => {
  const html = rewardInfoHtml(review, { esc, money });
  assert.match(html, /點數折抵/);
  assert.match(html, /2025-09-14/);
  assert.match(html, /&lt;回饋店&gt;/, '帳單說明必須跳脫');
  assert.match(html, /365 元/);
});

test('回饋為 0 時那一行與 ⓘ 都不出現（不可長出「另有 0 筆回饋」）', () => {
  const html = monthlyReviewCardHtml({ ...review, rewards: { count: 0, total: 0, items: [] } }, fmt);
  assert.doesNotMatch(html, /筆回饋/);
  assert.doesNotMatch(html, /data-mr-info="cashback"/);
});

test('月度回顧空狀態與載入失敗不讓總覽崩潰', () => {
  assert.match(monthlyReviewCardHtml(null, fmt), /暫時無法載入/);
  assert.match(monthlyReviewCardHtml({ months: [], selectedMonth: null }, fmt), /尚無已結清月份/);
  assert.equal(MONTHLY_REVIEW_INFO.lens.title, '「消費」和「現金流支出」差在哪？');
});

test('這個月有一次性收支才多一行，收入、支出分開寫；沒有就不出現', () => {
  const note = (/** @type {any} */ oneOff) => monthlyReviewCardHtml({ ...review, selected: { ...review.selected, oneOff } }, fmt);
  assert.match(note({ count: 2, income: 680000, expense: 145000 }), /另有 2 筆一次性收支（收入 680,000 元、支出 145,000 元），不算在上面/);
  assert.doesNotMatch(note({ count: 0, income: 0, expense: 0 }), /一次性/);
  assert.doesNotMatch(note(undefined), /一次性/);
});

test('現金流那一排：沒有透支是三格排三欄，有透支才四欄（多出來的空格會露出底色）', () => {
  const row = (/** @type {any} */ cashflow) => {
    const html = monthlyReviewCardHtml({ ...review, selected: { ...review.selected, cashflow } }, fmt);
    const [, cls, cells] = /<div class="(mr-cf-values[^"]*)">([\s\S]*?)<\/b><\/div><\/div>/.exec(html) || [];
    return { cls, cells: (`${cells}</b>`.match(/<span>/g) || []).length };
  };
  assert.deepEqual(row({ income: 82000, expense: 48390, net: 33610 }), { cls: 'mr-cf-values mr-cf-three', cells: 3 });
  assert.deepEqual(row(review.selected.cashflow), { cls: 'mr-cf-values', cells: 4 });
  const css = readFileSync(new URL('../public/styles.css', import.meta.url), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
  const at = (/** @type {string} */ rule) => { const i = css.indexOf(rule); assert.ok(i >= 0, `樣式裡找不到 ${rule}`); return i; };
  const four = at('.mr-cf-values { display: grid; grid-template-columns: repeat(4,');
  const three = at('.mr-cf-three { grid-template-columns: repeat(3,');
  const phone = at('.mr-cf-values { grid-template-columns: repeat(2,');
  assert.ok(four < three && three < phone, '三欄那條要蓋過四欄、又不能蓋過窄螢幕的兩欄');
});

test('總覽的 ⓘ 接線：cashback 這把鑰匙必須走 rewardInfoHtml，不能只吐 info.html', () => {
  // ⚠️ **這是原始碼形狀掃描，不是行為考題**——`public/modules/dashboard.js` 頂層 import `app.js`，
  //    node 載不動整頁模組（本 repo 既有劃界，同款先例＝test/dashboard-forest.test.js 的接線題）。
  //    它擋得住的：有人把 `key === 'cashback' ? rewardInfoHtml(...)` 那條三元拿掉。
  //    它擋不住的：接線還在但傳錯參數、或 rewardInfoHtml 自己壞掉（那由本檔上面的行為題守）。
  //    為什麼需要它：Grok 掃描 2026-08-23 第 4 條——拿掉那條三元，ⓘ 只剩固定文案、折抵列表整張消失，
  //    而當時三個考題檔**全綠**（它們都只測純函式，沒人測那條接線）。
  const source = readFileSync(new URL('../public/modules/dashboard.js', import.meta.url), 'utf8');
  assert.match(source, /rewardInfoHtml/, 'dashboard 沒有 import／呼叫 rewardInfoHtml');
  assert.match(source, /key === 'cashback'\s*\?\s*rewardInfoHtml\(/, 'cashback 這把鑰匙沒有接到 rewardInfoHtml');
  assert.match(source, /key === 'refund'\s*\?\s*unmatchedRefundInfoHtml\(/, '孿生的退款接線也要在（一起改壞才不會靜靜通過）');
});
