// 未來付款時間軸（功能候選 1-4）：後端收錄判準＋前端純呈現層。
// 「今天」一律由考題帶入固定日期，不受跨月與時區影響（2026-08-01 假紅事故的教訓，見 test/derive-reminders.test.js 檔頭）。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { computeUpcomingPayments, buildSummary } from '../lib/derive.js';
import { upcomingPaymentsHtml, upcomingDateLabel, upcomingDaysLabel } from '../public/modules/upcoming-payments.js';
import { esc } from '../public/modules/html-escape.js';

const NOW = new Date(2026, 11, 14, 15, 30);   // 2026-12-14 下午：時分不可影響天數
const money = (n) => `${Math.round(n).toLocaleString('en-US')} 元`;
const run = (db) => computeUpcomingPayments({ subscriptions: [], cards: [], insurance: [], ...db }, NOW);

test('時間軸｜三種款項都收、照天數排序，同一天卡費排在保費、訂閱前面', () => {
  const r = run({
    // 名稱刻意讓字母序跟種類序相反（訂閱 A 開頭、卡片 Z 開頭），才分得出是照種類排的
    subscriptions: [{ id: 's1', name: 'A 串流', amount: 390, cycle: 'monthly', nextCharge: '2026-12-20' }],
    cards: [{ id: 'c1', name: 'Z 卡', type: 'credit', dueDay: 20 }],
    insurance: [{ id: 'p1', policyName: '醫療險', premium: 12000, premiumCycle: 'yearly', nextPayment: '2026-12-16' }],
  });
  assert.deepEqual(r.items.map(i => [i.kind, i.date, i.days]), [
    ['insurance', '2026-12-16', 2],
    ['card', '2026-12-20', 6],
    ['subscription', '2026-12-20', 6],
  ]);
  assert.equal(r.horizonDays, 30);
});

test('時間軸｜卡費不帶金額、合計只加有金額的項目，並數出沒金額的筆數', () => {
  const r = run({
    subscriptions: [{ id: 's1', name: 'Spotify', amount: 149, cycle: 'monthly', nextCharge: '2026-12-15' }],
    cards: [{ id: 'c1', name: 'A 卡', type: 'credit', dueDay: 25 }],
    insurance: [{ id: 'p1', policyName: '壽險', premium: 5000, premiumCycle: 'yearly', nextPayment: '2026-12-31' }],
  });
  const card = r.items.find(i => i.kind === 'card');
  assert.equal(card.amount, null);
  assert.equal(r.total, 5149);
  assert.equal(r.unknownAmountCount, 1);
});

test('時間軸｜視窗邊界：今天算、第 30 天算、第 31 天與昨天不算', () => {
  const sub = (id, nextCharge) => ({ id, name: id, amount: 1, cycle: 'monthly', nextCharge });
  const r = run({ subscriptions: [sub('today', '2026-12-14'), sub('d30', '2027-01-13'), sub('d31', '2027-01-14'), sub('past', '2026-12-13')] });
  assert.deepEqual(r.items.map(i => i.id), ['today', 'd30']);
  assert.equal(r.items[0].days, 0);
});

test('時間軸｜訂閱收錄判準與提醒牆同口徑：停用、即將停用、終身、沒填日期都不收', () => {
  const base = { amount: 100, cycle: 'monthly', nextCharge: '2026-12-20' };
  const r = run({ subscriptions: [
    { id: 'ok', name: 'ok', ...base },
    { id: 'ended', name: 'ended', ...base, status: 'ended' },
    { id: 'inactive', name: 'inactive', ...base, active: false },
    { id: 'ending', name: 'ending', ...base, status: 'ending', endsOn: '2026-12-25' },
    { id: 'endsOn', name: 'endsOn', ...base, endsOn: '2026-12-25' },
    { id: 'life', name: 'life', ...base, cycle: 'lifetime' },
    { id: 'nodate', name: 'nodate', amount: 100, cycle: 'monthly' },
  ] });
  assert.deepEqual(r.items.map(i => i.id), ['ok']);
});

test('時間軸｜卡片只收有繳款日的信用卡；繳款日已過就排到下個月，31 號在小月收到月底', () => {
  const r = run({ cards: [
    { id: 'passed', name: 'passed', type: 'credit', dueDay: 10 },     // 12/10 已過 → 1/10（27 天後）
    { id: 'eom', name: 'eom', dueDay: 31 },                            // 沒寫 type＝credit；12/31
    { id: 'debit', name: 'debit', type: 'debit', dueDay: 20 },
    { id: 'member', name: 'member', type: 'membership', dueDay: 20 },
    { id: 'none', name: 'none', type: 'credit' },
    { id: 'bad', name: 'bad', type: 'credit', dueDay: 32 },
  ] });
  assert.deepEqual(r.items.map(i => [i.id, i.date, i.days]), [['eom', '2026-12-31', 17], ['passed', '2027-01-10', 27]]);
  const feb = computeUpcomingPayments({ cards: [{ id: 'c', name: 'c', type: 'credit', dueDay: 31 }] }, new Date(2027, 1, 3));
  assert.equal(feb.items[0].date, '2027-02-28');
});

test('時間軸｜保單沒填下次繳費日、日期不合法都不收', () => {
  const r = run({ insurance: [
    { id: 'a', policyName: 'a', premium: 1, nextPayment: '' },
    { id: 'b', policyName: 'b', premium: 1, nextPayment: '2026-02-30' },
    { id: 'c', policyName: 'c', premium: 1, nextPayment: '2026-12-20' },
  ] });
  assert.deepEqual(r.items.map(i => i.id), ['c']);
});

test('時間軸｜總覽 summary 帶出 upcomingPayments', () => {
  const s = buildSummary({ settings: { usdTwd: 32 }, accounts: [], holdings: [], transactions: [], subscriptions: [], cards: [], insurance: [] });
  assert.ok(s.upcomingPayments && Array.isArray(s.upcomingPayments.items));
});

test('時間軸｜訂閱、保單沒填金額算 0 元，「金額看帳單」與「另有幾筆卡費」只留給卡費', () => {
  const r = run({
    subscriptions: [{ id: 's-blank', name: '沒填金額的訂閱', cycle: 'monthly', nextCharge: '2026-12-18' }],
    cards: [{ id: 'c1', name: '台新', type: 'credit', dueDay: 23 }],
    insurance: [{ id: 'p-blank', policyName: '沒填保費的保單', nextPayment: '2026-12-20' }],
  });
  const byId = Object.fromEntries(r.items.map(it => [it.id, it]));
  assert.deepEqual(Object.keys(byId).sort(), ['c1', 'p-blank', 's-blank'], '三筆都要先收進來，後面的斷言才有意義');
  assert.equal(byId['s-blank'].amount, 0);
  assert.equal(byId['p-blank'].amount, 0);
  assert.equal(byId.c1.amount, null);
  assert.equal(r.unknownAmountCount, 1);
  const html = upcomingPaymentsHtml(r, { esc, money });
  assert.equal(html.match(/金額看帳單/g).length, 1, '只有卡費那一列寫「金額看帳單」');
  assert.ok(html.includes('另有 1 筆卡費請看帳單'));
});

test('時間軸｜名稱存成物件（不是文字）時不拋錯，那一列當未命名', () => {
  // 用 JSON.parse 造：物件字面量寫不出「自有的 toString 鍵」（鐵則 3.5 的考題寫法）
  const odd = () => JSON.parse('{"toString":null}');
  const r = run({
    subscriptions: [{ id: odd(), name: odd(), amount: 100, cycle: 'monthly', nextCharge: '2026-12-20' }],
    cards: [{ id: 'c1', name: odd(), type: 'credit', dueDay: 23 }],
    insurance: [{ id: 'p1', policyName: odd(), premium: 500, nextPayment: '2026-12-21' }],
  });
  assert.equal(r.items.length, 3, '三筆都要收進來，才證明三種名稱都走過轉換');
  assert.deepEqual(r.items.map(it => it.name), ['', '', '']);
  assert.equal(r.total, 600);
  const html = upcomingPaymentsHtml(r, { esc, money });
  assert.equal(html.match(/（未命名）/g).length, 3);
});

test('呈現層｜名稱一律跳脫、卡費寫「金額看帳單」、合計旁說明另有幾筆卡費', () => {
  const html = upcomingPaymentsHtml({
    horizonDays: 30, total: 390, unknownAmountCount: 1,
    items: [
      { kind: 'card', id: 'c', name: '<img src=x onerror=alert(1)>', date: '2026-12-15', days: 1, amount: null },
      { kind: 'subscription', id: 's', name: 'Netflix', date: '2026-12-15', days: 1, amount: 390 },
    ],
  }, { esc, money });
  assert.ok(!html.includes('<img'), '使用者文字不可原樣進 HTML');
  assert.ok(html.includes('金額看帳單'));
  assert.ok(html.includes('另有 1 筆卡費請看帳單'));
  assert.ok(html.includes('390 元'));
  assert.equal(html.match(/class="upc-day[" ]/g).length, 1, '同一天要合成一組');
  assert.ok(html.includes('id="upcomingInfo"'), '要有就地白話解釋入口（鐵則 12）');
  const classTokens = [...html.matchAll(/class="([^"]*)"/g)].flatMap(m => m[1].split(/\s+/));
  assert.ok(!classTokens.includes('card'), '列的 class 不可撞到全站的 .card（卡片外框樣式會套上去）');
});

test('呈現層｜沒有項目時顯示空狀態、不印合計', () => {
  const html = upcomingPaymentsHtml({ horizonDays: 30, items: [], total: 0, unknownAmountCount: 0 }, { esc, money });
  assert.ok(html.includes('未來 30 天內沒有登記的卡費、續費或保費'));
  assert.ok(!html.includes('upc-total'));
  assert.ok(upcomingPaymentsHtml(undefined, { esc, money }).includes('upc-empty'), '舊版 summary 沒帶欄位時不可炸');
});

test('呈現層｜日期與天數標籤', () => {
  assert.equal(upcomingDateLabel('2026-12-18'), '12/18（五）');
  assert.equal(upcomingDaysLabel(0), '今天');
  assert.equal(upcomingDaysLabel(1), '明天');
  assert.equal(upcomingDaysLabel(9), '9 天後');
});
