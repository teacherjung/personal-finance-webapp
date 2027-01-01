// @ts-check
// 「設定」的五個提醒門檻：沒填用內建的數字，打 0 就不再提醒那一種。
// 各頁怎麼寫在各自的考題：設定頁 test/settings-stale-redraw.test.js、總覽 test/overview.test.js、資產配置 test/assets-page-ui.test.js、印出來的報告 test/portfolio-report.test.js、「已解除」 test/insights.test.js。
import test from 'node:test';
import assert from 'node:assert/strict';
import { buildSummary } from '../lib/derive.js';
import { sanitizeDbForWrite, sanitizeSettings } from '../lib/schema.js';
import { reminderLimits, turnedOff } from '../public/modules/reminder-limits.js';

const lastMonth = new Date(new Date().getFullYear(), new Date().getMonth() - 1, 7).toLocaleDateString('sv');
/** 台幣活存、券商美元各一戶，上個月花 70,000，目標全放股票：預備金、偏離、閒置現金三種都會提醒。 @param {any} settings @returns {any} */
const book = settings => ({ settings, holdings: [], assetTargets: [{ class: '股票', targetPct: 100 }],
  accounts: [{ id: 'a', name: '合成活存', type: 'cash', class: '現金', balance: 700 }, { id: 'b', name: '合成券商', type: 'cash', class: '現金', currency: 'USD', balance: 7_000, ibCashCur: 'USD' }],
  transactions: [{ id: 't', date: lastMonth, type: 'expense', category: '其他', amount: 70_000 }] });

/** 存檔的欄位、沒填時用的數字、美元匯率、是不是那一種提醒。 @type {[string, number, number, (key: string) => boolean][]} */
const LIMITS = [
  ['emergencyFundMonths', 6, 30, key => key === 'emergency-fund-low'],
  ['allocationDriftPct', 5, 30, key => key.startsWith('alloc-drift-')],
  ['ibIdleCashAlert', 5000, 30, key => key === 'ib-idle-cash'],
  ['fxHigh', 32, 33, key => key === 'fx-usd-high'],
  ['fxLow', 28, 27, key => key === 'fx-usd-low'],
];
for (const [field, usual, usdTwd, mine] of LIMITS) test(`提醒門檻｜${field}：沒填用 ${usual}；打 0 只有那一種不見，別種照樣提醒；以前存進去的負數也當成關掉`, () => {
  const told = (/** @type {any} */ more) => buildSummary(book({ usdTwd, ...more })).reminders.map(each => String(each.key));
  const all = told({}), rest = all.filter(key => !mine(key));
  assert.ok(all.some(mine), `前提：沒填的時候這本帳會提醒：${all}`);
  assert.ok(rest.length, '前提：還有別種提醒');
  for (const same of [undefined, null, usual]) assert.deepEqual(told({ [field]: same }), all, String(same));
  for (const off of [0, -1]) assert.deepEqual(told({ [field]: off }), rest, String(off));
  for (const off of [0, -1, -100]) assert.equal(reminderLimits({ [field]: off })[/** @type {'fxHigh'} */ (field)], 0, String(off));
  // 洞察拿這一支分「他關掉的」和「真的處理好的」：關哪一格，就只認那一種
  for (const off of [0, -1]) assert.deepEqual(all.filter(key => turnedOff(key, reminderLimits({ [field]: off }))), all.filter(mine), String(off));
  assert.deepEqual(all.filter(key => turnedOff(key, reminderLimits({}))), []);
});

test('提醒門檻｜換匯區間收 0、不收負數；帳本裡存著負的門檻（以前的設定頁收過），之後存別的照樣存得進去', () => {
  assert.deepEqual(sanitizeSettings({ fxHigh: 0, fxLow: 0 }), { fxHigh: 0, fxLow: 0 });
  assert.deepEqual(sanitizeSettings({ fxHigh: -1, fxLow: -0.1 }), {});
  for (const field of ['emergencyFundMonths', 'allocationDriftPct', 'ibIdleCashAlert', 'ibConcentrationPct', 'equityCapPct', 'countryCapPct', 'chinaCapPct', 'levCapPct', 'ibMaintenancePct']) {
    const kept = sanitizeDbForWrite(/** @type {any} */ ({ settings: { [field]: -1 } }), { mode: 'throw' });   // 每一次存檔都走這一支，丟錯就是什麼都存不進去
    assert.equal(kept.settings[field], -1, field);
  }
});
