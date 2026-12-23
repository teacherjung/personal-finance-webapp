// @ts-check
// 使用說明書的內容（public/modules/manual-entries.js）：說明裡用「」引的字，畫面的程式裡要找得到；範例裡的提醒，要跟後端產生的一字不差。
// 守不到：道理講得對不對、好不好懂；字還在、但按了之後做的事已經不一樣。改了某個功能的規則，要自己回頭看說明書有沒有講到它。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { buildSummary } from '../lib/derive.js';
import { emptyDb } from '../lib/store.js';
import { leverageNote } from '../public/modules/dashboard-forest.js';
import { icon } from '../public/modules/icons.js';
import { ENTRIES, SAMPLE_CAP, sampleReminder } from '../public/modules/manual-entries.js';
import { gauge } from '../public/modules/overview-cards.js';
import { portfolioCaps } from '../public/modules/portfolio-risk.js';

const read = (/** @type {string} */ path) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');

/** 每一則、每一步、拉桿的每一格，畫面上會出現的全部的字。 */
const shots = ENTRIES.flatMap(entry => entry.steps.flatMap((step, i) => {
  const { min, max, step: by, unit } = step.pull ?? { min: 0, max: 0, step: 1, unit: () => '' };
  return Array.from({ length: Math.round((max - min) / by) + 1 }, (_, tick) => {
    const v = Number((min + tick * by).toFixed(2));
    return { where: `${entry.id} 第 ${i + 1} 步、拉桿 ${v}`, text: [entry.ask, step.title, unit(v), ...step.say(v), step.show(v, { icon }), step.go?.label ?? '', step.go?.say ?? ''].join('\n').replace(/<[^>]*>/g, ' ') };
  });
}));

test('說明裡用「」引的字，畫面的程式裡都找得到：按鈕改了名字，說明書要跟著改', () => {
  const app = ['public/index.html', 'public/app.js', 'lib/derive.js', ...readdirSync(new URL('../public/modules', import.meta.url)).filter(name => name.endsWith('.js') && !name.startsWith('manual')).map(name => `public/modules/${name}`)]
    .map(read).join('\n').replace(/\/\*[\s\S]*?\*\/|<!--[\s\S]*?-->|(?<=^|\s)\/\/.*$/gm, '');   // 只剩註解還提到的不算
  const quoted = new Set(shots.flatMap(({ text }) => [...text.matchAll(/「([^「」]+)」/g)].map(found => found[1])));
  assert.ok(quoted.size > 5, '沒有抓到說明書引的字，這一題等於沒比');
  assert.deepEqual([...quoted].filter(words => !app.includes(words)), []);
});

test('拉桿拉到哪一格，圖和說明都沒有算壞的數字；一開始停的位置也在格子上', () => {
  assert.deepEqual(shots.filter(({ text }) => /undefined|NaN|Infinity|\[object|null/.test(text)).map(({ where }) => where), []);
  for (const { id, steps } of ENTRIES) for (const { title, pull } of steps) if (pull) {
    const ticks = (pull.start - pull.min) / pull.step;
    assert.ok(pull.start >= pull.min && pull.start <= pull.max && Math.abs(ticks - Math.round(ticks)) < 1e-6, `${id}「${title}」一開始停在 ${pull.start}，瀏覽器會自己跳到最近的一格`);
  }
});

test('範例裡的提醒跟後端產生的一樣：同一個倍數、同一個上限，標題與輕重都對得上', () => {
  for (const lev of [1.1, 1.27, 1.3, 1.31, 1.35, 1.5]) {
    const loan = Math.round((lev - 1) * 1_000_000), { key, level, title } = sampleReminder(lev, SAMPLE_CAP);
    const { reminders } = buildSummary(/** @type {any} */ ({
      settings: { usdTwd: 32, levCapPct: SAMPLE_CAP }, transactions: [], subscriptions: [], cards: [], insurance: [],
      holdings: [{ symbol: 'TST', currency: 'TWD', quantity: 1, price: 1_000_000 + loan, source: 'ib' }],
      accounts: [{ name: 'IBKR 現金', type: 'cash', class: '現金', currency: 'TWD', ibCashCur: 'TWD', balance: -loan }],
    }));
    const real = reminders.find((/** @type {any} */ each) => each.key === key);
    assert.deepEqual({ level: real?.level, title: real?.title }, { level, title }, `${lev} 倍`);
  }
});

test('目錄：每一則的代號不重複、放在選單上真的有的那一頁底下，圖示跟選單同一個', () => {
  const ids = ENTRIES.map(({ id }) => id);
  assert.deepEqual(ids.filter((id, i) => ids.indexOf(id) !== i || !/^[a-z-]+$/.test(id)), [], '代號會寫進網址，只用小寫英文與連字號');
  const menu = new Map([...read('public/index.html').matchAll(/data-icon="([^"]+)"><\/span>([^<]+)<\/a>/g)].map(([, name, label]) => [label, name]));
  assert.ok(menu.size > 5, '沒有抓到選單，這一題等於沒比');
  for (const { id, page, icon: name } of ENTRIES) assert.equal(menu.get(page), name, `${id} 放在「${page}」`);
});

test('範例圖算得對：倍數、儀表、超過上限時的小字，跟總覽真的在用的函式一樣；範例的上限就是沒改過設定的那個數字', () => {
  const [limit, price] = ENTRIES.map(({ steps }) => (/** @type {number} */ i, /** @type {number} */ v) => steps[i].show(v, { icon }));
  for (const [v, shown] of /** @type {[number, string][]} */ ([[0, '1.00'], [27, '1.27'], [50, '1.50']])) assert.ok(limit(0, v).includes(`<b>${shown} 倍</b>`), `自己 100 萬、借 ${v} 萬`);
  for (const [v, shown] of /** @type {[number, string][]} */ ([[0, '1.27'], [15, '1.33'], [30, '1.44']])) assert.ok(price(0, v).includes(`>${shown} 倍</b>`), `127 萬的股票跌 ${v}%、借的 27 萬不變`);
  for (const cap of [1, 1.3, 1.7]) assert.ok(limit(1, cap).includes(gauge(1.27, cap)), `上限拉到 ${cap}，儀表跟著換`);
  for (const lev of [1.1, 1.3, 1.31, 1.5]) assert.ok(limit(2, lev).includes(gauge(lev, SAMPLE_CAP)), `現在 ${lev} 倍的儀表`);
  assert.ok(limit(2, 1.31).includes(leverageNote([sampleReminder(1.31, SAMPLE_CAP)], 0)));
  assert.deepEqual([emptyDb().settings.levCapPct, portfolioCaps({}).lev], [SAMPLE_CAP, SAMPLE_CAP], '「沒改過的話」那一句要對得上');
});
