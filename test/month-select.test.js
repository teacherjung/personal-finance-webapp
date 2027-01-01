// 月份選單共用件考題（系統優化 U4）：transactions/cashflow 兩頁歸戶後的單一真相。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  deriveMonths,
  deriveYears,
  fallbackMonth,
  followMonth,
  monthInHash,
  monthNumbersForYear,
  monthNumberOptionsHtml,
  monthOptionsHtml,
  yearOptionsHtml,
} from '../public/modules/month-select.js';

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c] || c));

test('deriveMonths：去重、新→舊、缺日期／非字串／不合格月份跳過', () => {
  assert.deepEqual(deriveMonths([
    { date: '2026-06-15' }, { date: '2026-07-01' }, { date: '2026-06-02' },
    { date: '2026-13-01' }, { date: '2026-00-20' }, { date: '壞日期' },
    { date: null }, {}, { date: 123 },
  ]), ['2026-07', '2026-06']);
  assert.deepEqual(deriveMonths([]), []);
  assert.deepEqual(deriveMonths(null), []);
});

test('fallbackMonth：在清單保留原值；不在→回退最新月；清單空→保留原值（原兩頁行為原樣）', () => {
  assert.equal(fallbackMonth('2026-06', ['2026-07', '2026-06']), '2026-06');
  assert.equal(fallbackMonth('2025-01', ['2026-07', '2026-06']), '2026-07');
  assert.equal(fallbackMonth('2026-05', []), '2026-05');
});

test('monthInHash：網址寫了月份才算；沒寫、寫的不是月份、別的字，都當沒寫', () => {
  for (const [hash, want] of [['#cashflow?month=2026-12', '2026-12'], ['#cashflow?a=1&month=2027-01', '2027-01'], ['#cashflow', ''], ['', ''], ['#cashflow?', ''], ['#cashflow?month=', ''], ['#cashflow?month=2026-13', ''],
    ['#cashflow?month=2026-1', ''], ['#cashflow?month=<b>', ''], ['#cashflow?tab=2026-12', ''], ['#cashflow?month=2026-12-25', ''], ['#cashflow?month=2026-12&tab=1', '2026-12']]) assert.equal(monthInHash(hash), want, hash);
});

test('followMonth：走進來沒選過就照今天走，今天那個月還沒有資料就看已經到了的最新那個；還在這一頁上的留在正在看的；選過的留著，選的剛好是會自己走到的那一個、或已經沒有資料的，不算選過', () => {
  const months = ['2026-12', '2026-11', '2026-10'];
  for (const [why, picked, shown, now, want] of /** @type {[string, string, string, string, any][]} */ ([
    ['沒選過', '', '', '2026-11', ['2026-11', '']], ['沒選過，這個月還沒有資料', '', '', '2027-01', ['2026-12', '']], ['選了別的月份', '2026-10', '', '2026-12', ['2026-10', '2026-10']], ['選了別的月份，換了月也留著', '2026-10', '', '2027-01', ['2026-10', '2026-10']],
    ['選的就是這個月', '2026-12', '', '2026-12', ['2026-12', '']], ['選的就是最新的', '2026-12', '', '2027-01', ['2026-12', '']], ['這個月有資料，選的是比較新的', '2026-12', '', '2026-11', ['2026-12', '2026-12']], ['選的那個月沒有資料了', '2026-09', '', '2026-12', ['2026-12', '']],
    ['全都是還沒到的月份，看最新的', '', '', '2026-09', ['2026-12', '']], ['已經到了的裡面最新的', '', '', '2026-10', ['2026-10', '']],
    ['還在這一頁上，過了月也留著，不算他選的', '', '2026-11', '2026-12', ['2026-11', '']], ['還在這一頁上，換選別的', '2026-10', '2026-11', '2026-12', ['2026-10', '2026-10']], ['還在這一頁上，選回這個月', '2026-12', '2026-11', '2026-12', ['2026-12', '']], ['正在看的那個月刪光了', '', '2026-09', '2026-11', ['2026-11', '']],
  ])) assert.deepEqual(Object.values(followMonth(picked, shown, months, now)), want, why);
  assert.deepEqual(followMonth('', '', ['2027-02', '2026-10'], '2026-12'), { month: '2026-10', picked: '' }, '記了未來日期的帳，不會帶去還沒到的月份');
  for (const [why, picked, shown, want] of /** @type {[string, string, string, any][]} */ ([
    ['選的留著', '2026-10', '', ['2026-10', '2026-10']], ['正在看的留著', '', '2026-10', ['2026-10', '']], ['都沒有就是這個月', '', '', ['2027-01', '']],
  ])) assert.deepEqual(Object.values(followMonth(picked, shown, [], '2027-01')), want, `一筆都沒有：${why}`);
});

test('monthOptionsHtml：selected 只掛目前月；清單空顯示目前值唯一選項；值有 esc', () => {
  const html = monthOptionsHtml(['2026-07', '2026-06'], '2026-06', esc);
  assert.match(html, /<option value="2026-06" selected>2026-06<\/option>/);
  assert.doesNotMatch(html, /value="2026-07" selected/);
  assert.equal(monthOptionsHtml([], '2026-05', esc), '<option>2026-05</option>');
  assert.match(monthOptionsHtml(['<x>'], '<x>', esc), /&lt;x&gt;/);
});

test('年／月拆分：年份新到舊、月份只取所選年並保留兩位數', () => {
  const months = ['2026-08', '2026-03', '2025-12', '2025-01'];
  assert.deepEqual(deriveYears(months), ['2026', '2025']);
  assert.deepEqual(monthNumbersForYear(months, '2026'), ['08', '03']);
  assert.deepEqual(monthNumbersForYear(months, '2024'), []);
});

test('年／月 options：顯示中文單位、selected 唯一，空清單保留目前值', () => {
  const years = yearOptionsHtml(['2026', '2025'], '2025', esc);
  assert.match(years, /<option value="2025" selected>2025 年<\/option>/);
  assert.doesNotMatch(years, /value="2026" selected/);
  assert.equal(yearOptionsHtml([], '2026', esc), '<option value="2026" selected>2026 年</option>');

  const months = monthNumberOptionsHtml(['08', '03'], '03', esc);
  assert.match(months, /<option value="03" selected>3 月<\/option>/);
  assert.doesNotMatch(months, /value="08" selected/);
  assert.equal(monthNumberOptionsHtml([], '08', esc), '<option value="08" selected>8 月</option>');
});
