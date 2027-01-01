// @ts-check
// 使用說明書的內容（public/modules/manual-entries.js）：說明裡用「」引的字，畫面的程式裡要找得到；範例裡的提醒，要跟後端產生的一字不差；範例的算式、長條、標籤要對得起來。
// 守不到：道理講得對不對、好不好懂；別處也有同樣的字，改了名字看不出來（叫他去按的那幾樣，由 test/manual-ui.test.js 打開那一頁找）；字還在、但按了之後做的事已經不一樣。改了某個功能的規則，要自己回頭看說明書有沒有講到它。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { buildSummary, computeCashflow } from '../lib/derive.js';
import { emptyDb } from '../lib/store.js';
import { leverageNote } from '../public/modules/dashboard-forest.js';
import { icon } from '../public/modules/icons.js';
import { ENTRIES, SAMPLE_CAP, SAMPLE_OVERSPEND, sampleReminder } from '../public/modules/manual-entries.js';
import { gauge } from '../public/modules/overview-cards.js';
import { dialogScreen } from '../public/modules/overview-dialogs.js';
import { portfolioCaps } from '../public/modules/portfolio-risk.js';
import { reminderDetailHtml } from '../public/modules/reminder-board.js';
import { FILL_BAD, FILL_GOOD, SPEND_REST } from '../public/modules/theme.js';

const read = (/** @type {string} */ path) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');

/** 拉桿停得到的每一格；沒有拉桿就只有一格。 @param {import('../public/modules/manual-entries.js').Pull} [pull] */
const stops = ({ min, max, step } = /** @type {any} */ ({ min: 0, max: 0, step: 1 })) => Array.from({ length: Math.round((max - min) / step) + 1 }, (_, tick) => Number((min + tick * step).toFixed(2)));

/** 每一則、每一步、拉桿的每一格，畫面上會出現的全部的字。 */
const shots = ENTRIES.flatMap(entry => entry.steps.flatMap((step, i) => {
  const unit = step.pull?.unit ?? (() => '');
  return stops(step.pull).map(v => {
    return { where: `${entry.id} 第 ${i + 1} 步、拉桿 ${v}`, text: [entry.ask, step.title, unit(v), ...step.say(v), step.show(v, { icon }), step.go?.label ?? '', step.go?.say ?? ''].join('\n').replace(/<[^>]*>/g, ' ') };
  });
}));

test('說明裡用「」引的字，畫面的程式裡都找得到', () => {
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

test('樣式：說明書的樣式檔有載入；收起來的拉桿與按鈕真的看不到，看完的勾才看得到', () => {
  assert.match(read('public/index.html'), /<link rel="stylesheet" href="manual\.css" \/>/);
  const css = read('public/manual.css').replace(/\/\*[\s\S]*?\*\//g, '');
  for (const rule of ['.mn-pull[hidden] { display: none; }', '.mn-stage [data-go][hidden] { display: none; }']) assert.ok(css.includes(rule), `少了 ${rule}：它平常有自己的 display，只寫 hidden 收不起來`);
  assert.match(css, /\.mn-toc button \.ic \{[^}]*visibility: hidden/);
  assert.ok(css.includes('.mn-toc button[data-read] .ic { visibility: visible; }'));
});

test('「帶我去…」圍住東西的框是錢幣橘，旁邊的說明框是黑色：整理全站邊線的時候不要一起改掉', () => {
  const css = read('public/manual.css').replace(/\/\*[\s\S]*?\*\//g, '');
  const borders = (/** @type {string} */ name) => css.split(`${name} {`).slice(1).flatMap(rest => rest.split('}')[0].match(/border(-color)?:[^;]+/g) ?? []);
  assert.deepEqual([borders('.mn-spot > i'), borders('.mn-tip')], [['border: 3px solid var(--accent)'], ['border: 2px solid var(--frame)']]);
});

const stepOf = (/** @type {string} */ id, /** @type {number} */ step) => /** @type {import('../public/modules/manual-entries.js').Step} */ (ENTRIES.find(each => each.id === id)?.steps[step - 1]);
/** 某一則的第幾步（從 1 數）、拉桿在 v 時的那張圖。 @param {string} id @param {number} step @param {number} [v] */
const picture = (id, step, v = 0) => stepOf(id, step).show(v, { icon });
/** 一張圖裡的每一條，一段一段：名字、萬、寬度 %、顏色、上面寫的字。 @param {string} html */
const bars = html => html.split('class="mn-strip"').slice(1).map(row => [...row.matchAll(/<i title="([^"]+) ([\d.]+) 萬" style="width:calc\(([\d.]+)%[^"]*background:([^"]+)">(.*?)<\/i>/g)]
  .map(([, name, value, width, color, words]) => ({ name, value: Number(value), width: Number(width), color, words: words.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim() })));

// 7% 是在瀏覽器量的（視窗寬 1100、1280、1440、1920）：6.7% 的「10 萬」會被切到，7.3% 的「11 萬」放得下。字改大、圖改窄，要重量。
test('長條上的字：放得下才寫，寫了就是完整的名字和數字；一開始停的那一格，每一段都有字', () => {
  let looked = 0;
  for (const { id, steps } of ENTRIES) for (const [i, { pull, show }] of steps.entries()) for (const v of stops(pull)) for (const { name, value, width, words } of bars(show(v, { icon })).flat()) {
    assert.equal(words, width < 7 ? '' : `${name} ${value} 萬`, `${id} 第 ${i + 1} 步拉到 ${v}，寬 ${width}%`);
    if (!pull || v === pull.start) assert.ok(words, `${id} 第 ${i + 1} 步一開始，「${name}」就沒有字`);
    looked++;
  }
  assert.ok(looked > 100, '沒有抓到長條，這一題等於沒比');
});

test('長條和底下的算式是同一組數字：長度照萬數畫、拉到最長快要填滿；借的那一段，只有拉「借多少」才會變', () => {
  const total = (/** @type {{ value: number }[]} */ row) => row.reduce((sum, { value }) => sum + value, 0);
  for (const [id, step, loanAt] of /** @type {[string, number, (v: number) => number][]} */ ([['leverage-card', 2, v => v], ['leverage-price', 1, () => 27]])) {
    const widest = [];
    for (const v of stops(stepOf(id, step).pull)) {
      const rows = bars(picture(id, step, v)), parts = rows.flat(), where = `${id} 拉到 ${v}`;
      const own = parts.find(({ name }) => name.startsWith('自己的')), loan = parts.find(({ name }) => name.startsWith('借的'));
      assert.deepEqual([rows.length, loan?.value ?? 0, own?.color, loan?.color ?? FILL_BAD], [2, loanAt(v), FILL_GOOD, FILL_BAD], where);
      assert.ok(own && Math.abs(total(rows[0]) - total(rows[1])) < .11, `${where}：兩條要一樣長`);
      const [stock, mine, times] = (/股票 ([\d.]+) 萬 ÷ 自己的 ([\d.]+) 萬 ＝ <b[^>]*>([\d.]+) 倍/.exec(picture(id, step, v)) ?? []).slice(1);
      assert.ok(Math.abs(Number(stock) - total(rows[0])) < .11 && Number(mine) === own.value && Math.abs(Number(times) - Number(stock) / own.value) < .006, `${where}：算式寫 ${stock} ÷ ${mine} ＝ ${times}`);
      const per = parts.map(({ width, value }) => width / value);
      assert.ok(Math.max(...per) - Math.min(...per) < .005, `${where}：每一段的長度要用同一把尺`);
      widest.push(parts.filter(({ name }) => rows[0].some(each => each.name === name)).reduce((sum, { width }) => sum + width, 0));
    }
    assert.ok(Math.max(...widest) <= 100 && Math.max(...widest) > 95, `${id}：最長的時候佔 ${Math.max(...widest)}%`);
  }
});

test('範例圖算得對：倍數、儀表、超過上限時的小字，跟總覽真的在用的函式一樣；範例的上限就是沒改過設定的那個數字', () => {
  for (const [v, shown] of /** @type {[number, string][]} */ ([[0, '1.00'], [27, '1.27'], [50, '1.50']])) assert.ok(picture('leverage-card', 2, v).includes(`<b>${shown} 倍</b>`), `自己 100 萬、借 ${v} 萬`);
  for (const [v, shown] of /** @type {[number, string][]} */ ([[0, '1.27'], [15, '1.33'], [30, '1.44']])) assert.ok(picture('leverage-price', 1, v).includes(`>${shown} 倍</b>`), `127 萬的股票跌 ${v}%、借的 27 萬不變`);
  for (const cap of [1, 1.3, 1.7]) assert.ok(picture('leverage-limit', 1, cap).includes(gauge(1.07, cap)), `上限拉到 ${cap}，儀表跟著換`);
  for (const lev of [1.1, 1.3, 1.31, 1.5]) assert.ok(picture('leverage-limit', 2, lev).includes(gauge(lev, SAMPLE_CAP)), `現在 ${lev} 倍的儀表`);
  assert.ok(picture('leverage-limit', 2, 1.31).includes(leverageNote([sampleReminder(1.31, SAMPLE_CAP)], 0)));
  const says = (/** @type {string} */ id, /** @type {number} */ step, /** @type {number} */ v) => stepOf(id, step).say(v).join('');
  for (const [id, step, v, words] of /** @type {[string, number, number, string][]} */ ([
    ['leverage-card', 2, 27, '再借 27 萬，買到 127 萬的股票'], ['leverage-limit', 1, 1, '一毛都不借'], ['leverage-limit', 1, 1.05, '最多借 5 萬'], ['leverage-limit', 1, 1.7, '最多借 70 萬'],
    ['leverage-limit', 2, 1.29, '還沒超過'], ['leverage-limit', 2, 1.3, '剛好等於上限，不算超過'], ['leverage-limit', 2, 1.31, '超過就會提醒'],
  ])) assert.ok(says(id, step, v).includes(words), `${id} 第 ${step} 步拉到 ${v}：${says(id, step, v)}`);
  assert.deepEqual([5, 10].map(v => picture('leverage-price', 1, v).includes('超過 1.30 了')), [false, true], '跌 5% 是 1.29 倍，跌 10% 是 1.31 倍');
  const card = read('public/modules/overview-cards.js');
  for (const copied of ['`借款是 ${day} 同步的`', '`${lev.toFixed(2)}×`', "head('seesaw', term('leverage'"]) assert.ok(card.includes(copied), `範例卡片上的這一樣是照總覽抄的，總覽改了寫法，範例和標籤要跟著改：${copied}`);
  assert.deepEqual([emptyDb().settings.levCapPct, portfolioCaps({}).lev], [SAMPLE_CAP, SAMPLE_CAP], '「沒改過的話」那一句要對得上');
});

test('「以前記錯的月份」：四步是同一個例子，差多少每一步都算得對；那張清單跟真的視窗一字不差', () => {
  const FIRST = 70, MORE = 7, NOW = 87, id = 'wrong-months', plain = (/** @type {string} */ html) => html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
  assert.match(plain(picture(id, 1)), new RegExp(`11 月 那個月最後的數字 ${FIRST + MORE} 萬 12 月 現在 ${NOW} 萬 現在 ${NOW} 萬 − 上個月 ${FIRST + MORE} 萬 ＝ \\+${NOW - FIRST - MORE} 萬$`));
  for (const v of stops(stepOf(id, 2).pull)) {
    const html = picture(id, 2, v), rows = bars(html).map(row => row.map(({ name, value }) => `${name} ${value}`)), names = [...html.matchAll(/class="mn-strip"><span>([^<]+)/g)].map(([, name]) => name);
    assert.deepEqual([names, rows], [['實際', '記到的'], [[`早上的 ${FIRST}`, ...(v ? [`多的 ${v}`] : [])], [`早上的 ${FIRST}`]]], `拉到 ${v}：記到的那一條不會跟著變`);
    assert.equal(plain(html.split('<p class="mn-sum">')[1]), `11 月記到 ${FIRST} 萬，實際 ${FIRST + v} 萬${v ? ` 少記了 ${v} 萬` : ''}`);
    assert.equal(stepOf(id, 2).say(v).join('').includes('記錯了'), v > 0, `拉到 ${v}：後來沒有再變，就不算記錯`);
  }
  assert.equal(plain(picture(id, 3)), `上個月記到 ${FIRST} 萬 ${NOW} − ${FIRST} ＝ +${NOW - FIRST} 萬 多算了 ${MORE} 萬 × 記錯的時候 上個月改成 ${FIRST + MORE} 萬 ${NOW} − ${FIRST + MORE} ＝ +${NOW - FIRST - MORE} 萬 實際多了這些 ✓ 改正以後`);
  /** 照網頁上的寫法（app.js 的 wan）：十萬以上不寫小數。 */
  const wan = (/** @type {number} */ n) => `${n >= 100_000 ? Math.round(n / 10_000) : (n / 10_000).toFixed(1)} 萬`;
  const real = dialogScreen('fixes', /** @type {any} */ ({ monthFixes: [{ month: '2026-11', date: '2026-11-27', changes: [['淨資產', FIRST * 10_000, (FIRST + MORE) * 10_000]] }] }), {}, /** @type {any} */ ({ esc: String, money: String, wan, icon: () => '' }));
  const table = (/** @type {string} */ html) => plain(/<table[\s\S]*<\/table>/.exec(html)?.[0] ?? ''), shown = picture(id, 4);
  assert.ok(real && table(real.html).length > 20, '沒有拿到真的那張清單，這一題等於沒比');
  assert.equal(table(shown), table(real.html));
  assert.equal(plain(shown), `${real.title} ${table(real.html)} ${plain(/<div class="fd-end">[\s\S]*$/.exec(real.html)?.[0] ?? '')}`, '標題與兩顆按鈕');
});

test('「支出比收入多」：拉到哪一天，講的是哪個月、每個月的數字都跟後端算的一樣；標了一次性、對帳單還沒匯，後端真的不提醒', (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: 0 });
  const id = 'month-reminder', plain = (/** @type {string} */ html) => html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
  const row = (/** @type {string} */ date, /** @type {string} */ type, /** @type {number} */ wan, more = {}) => ({ id: `${date}${type}${wan}`, date, type, amount: wan * 10_000, category: '其他', account: '測試銀行', ...more });
  const HOUSE = row('2026-12-17', 'expense', 8), rows = [row('2026-12-05', 'income', 10), row('2026-12-07', 'expense', 9), HOUSE, row('2027-01-01', 'expense', 2.7), row('2027-01-05', 'income', 10),
    ...Array.from({ length: 28 }, (_, i) => row(`2027-01-${String(i + 4).padStart(2, '0')}`, 'expense', 8 / 28))];
  const db = (/** @type {any[]} */ transactions) => /** @type {any} */ ({ settings: {}, accounts: [], holdings: [], subscriptions: [], cards: [], insurance: [], transactions });
  const told = (/** @type {any[]} */ transactions) => buildSummary(db(transactions)).reminders.filter((/** @type {any} */ each) => each.key.startsWith('cashflow-negative'));
  const said = (/** @type {any[]} */ transactions) => told(transactions).map((/** @type {any} */ each) => each.title), by = (/** @type {any[]} */ all, more = { source: 'bank' }) => all.map(each => ({ ...each, ...more }));
  const stop = stops(stepOf(id, 1).pull);
  assert.deepEqual([stop.length, stepOf(id, 1).pull?.unit(31), stepOf(id, 1).pull?.unit(32)], [35, '1 月 31 日', '2 月 1 日'], '要拉得到跨月的那兩天');
  for (const v of stop) {
    const now = new Date(2027, 0, v, 9), day = `2027-${v > 31 ? '02' : '01'}-${String(v > 31 ? v - 31 : v).padStart(2, '0')}`, sofar = rows.filter(({ date }) => date <= day);
    t.mock.timers.setTime(now.getTime());
    const cards = picture(id, 1, v).split('<figure>').slice(1).map(card => ({ month: /<h4>(\d+) 月/.exec(card)?.[1], yes: card.includes('class="yes"'), tone: /<b class="(neg|pos)">/.exec(card)?.[1], text: plain(card) }));
    const [asked, ...others] = told(sofar).map((/** @type {any} */ r) => String(Number(r.month.slice(5))));
    assert.deepEqual([cards.filter(({ yes }) => yes).map(({ month }) => month), others], [[asked], []], `${day}：打勾的那個月`);
    for (const { month, yes, tone, text } of cards) {
      const over = month === '12' || v > 31;
      assert.ok(text.startsWith(`${month} 月 ${over ? '過完了' : `第 ${v} 天`} `), `${day}，${month} 月過到哪了：${text}`);
      assert.deepEqual([/[✓×]/.exec(text)?.[0], text.includes('提醒講這個月'), text.includes('還沒過完')], [yes ? '✓' : '×', yes, !over], `${day}，${month} 月講不講：${text}`);
      const { income, expense } = computeCashflow(db(sofar), month === '12' ? '2026-12' : '2027-01'), one = (/** @type {number} */ n) => Number((n / 10_000).toFixed(1));
      assert.ok(text.includes(`${income ? `收入 ${one(income)} 萬` : '薪水還沒進來'}，支出 ${one(expense)} 萬`), `${day}，${month} 月：${text}`);
      assert.ok(text.includes(`${expense > income ? '多花' : '還剩'} ${one(Math.abs(one(income) - one(expense)) * 10_000)} 萬`), `${day}，${month} 月：${text}`);
      assert.equal(tone, expense > income ? 'neg' : 'pos', `${day}，${month} 月：多花是紅的，還剩是綠的`);
    }
    assert.match(stepOf(id, 1).say(v).join(''), v > 31 ? new RegExp(`從 ${stepOf(id, 1).pull?.unit(32)}起，換成講 ${asked} 月`) : new RegExp(`整個 1 月，提醒講的都是 ${asked} 月`), day);
  }
  t.mock.timers.setTime(new Date(2027, 0, 3, 9).getTime());
  const now = rows.filter(({ date }) => date <= '2027-01-03'), [real] = told(now), deps = /** @type {any} */ ({ esc: String, icon: () => '' });
  assert.deepEqual({ level: real.level, title: real.title, detail: real.detail }, SAMPLE_OVERSPEND);
  const line = plain(reminderDetailHtml([real], null, '2027-01-03', deps)).replace(/^其他提醒 /, ''), shown = stepOf(id, 2).show(0, deps);
  assert.ok(line.startsWith('要注意 12 月'), line);
  assert.equal(plain(shown.split('class="ov-card mn-page"')[0].replace(/<strong>.*?<\/strong>/g, '')).replace(/ <div$/, ''), line, '那一列跟「持續追蹤」視窗裡的一字不差');
  assert.match(plain(shown), /銀行收支 2026 年 12 月/, '打開的是提醒講的那個月');

  const house = picture(id, 3), strips = bars(house), per = strips.flat().map(({ width, value }) => width / value);
  assert.deepEqual([...house.matchAll(/class="mn-strip"><span>([^<]+)/g)].map(([, name]) => name), ['收入', '沒有標', '標了']);
  assert.ok(Math.max(...per) - Math.min(...per) < .005, '三條要用同一把尺');
  assert.deepEqual(strips.map(each => each.map(({ name, value, color }) => [name, value, color])), [[['薪水', 10, FILL_GOOD]], [['平常的支出', 9, FILL_BAD], ['整修房子', 8, FILL_BAD]], [['平常的支出', 9, FILL_BAD], ['一次性：另外算', 8, SPEND_REST]]]);
  const daily = now.filter(each => each !== HOUSE), marked = [...daily, { ...HOUSE, oneOff: true }], rest = computeCashflow(db(marked), '2026-12');
  assert.equal(plain(house.split('<p class="mn-sum">')[1]), `標了以後：支出 ${rest.expense / 10_000} 萬，收入 ${rest.income / 10_000} 萬， 沒有多花`);
  assert.deepEqual(said(marked), [], '標了一次性');
  const swiped = [...daily, { ...HOUSE, ledger: 'card', oneOff: true }];   // 刷信用卡付的，還在刷卡那一筆標了一次性
  assert.deepEqual([said(swiped), said([...swiped, row('2026-12-27', 'expense', 8)])], [[], [real.title]], '刷的時候不算；銀行扣了整筆卡費才算，標在刷卡那一筆沒有用');
  const bank = ['07', '08', '09', '10', '11'].flatMap(m => [row(`2026-${m}-05`, 'income', 10, { source: 'bank' }), row(`2026-${m}-07`, 'expense', 9, { source: 'bank' })]);
  assert.deepEqual([said([...bank, ...now]), said([...bank, ...now, row('2026-12-07', 'transfer', 7, { source: 'bank' })]), said([...bank, ...by(now)])], [[], [], [real.title]], '平常都有匯，那個月還沒匯、匯的那一家只有轉帳，都先不講；匯了收支才講');
  const other = { source: 'bank', account: '另一家銀行' }, two = bank.map(each => each.type === 'expense' ? { ...each, ...other } : each), spent = row('2026-12-07', 'expense', 9, other), paid = row('2026-12-05', 'income', 10, { source: 'bank' });
  assert.deepEqual([said([...two, spent]), said([...two, spent, paid])], [['12 月支出比收入多 90,000 元'], []], '兩家只匯了一家就開始算；兩家都匯了，才知道其實沒有多花');
  t.mock.timers.setTime(new Date(2027, 1, 1, 9).getTime());
  const before = [...bank, ...by(rows.slice(0, 3))], january = [row('2027-01-05', 'income', 10), row('2027-01-07', 'expense', 10.7)], over = ['1 月支出比收入多 7,000 元'];
  assert.deepEqual([said([...before, ...january]), said([...before, ...by(january)]), said([...by(before, { source: '' }), ...january])], [[], over, over], '平常都有匯，1 月的也匯入才會講；從來不匯的，照他自己記的講');
  assert.deepEqual(said([...swiped, row('2027-01-05', 'income', 10), row('2027-01-07', 'expense', 8)]), over, '12 月刷、1 月才扣卡費的，算在 1 月');
});

test('圖上的標籤框對地方、跟著拉桿換：超過上限才標成提醒，剛好等於不算；標上限的那個框，框得到儀表上的那個數字', () => {
  const label = (/** @type {string} */ html, /** @type {string} */ tone) => [...html.matchAll(new RegExp(`class="mn-part ${tone}">[\\s\\S]*?<strong>([^<]+)</strong>`, 'g'))].map(found => found[1]);
  for (const [cap, red] of /** @type {[number, string[]][]} */ ([[1, ['這行變成紅字']], [1.05, ['這行變成紅字']], [1.07, []], [1.3, []]])) {
    const shown = picture('leverage-limit', 1, cap);
    assert.deepEqual(label(shown, 'red'), red, `上限 ${cap}、現在 1.07 倍`);
    assert.deepEqual(label(shown, 'blue'), [cap === SAMPLE_CAP ? '上限：你自己訂的' : `上限改成 ${cap.toFixed(2)}`]);
    assert.equal(/** @type {any} */ (ENTRIES.find(each => each.id === 'leverage-limit')).steps[0].say(cap).join('').includes('超過了'), red.length > 0, `上限 ${cap}：下面那句話跟標籤說的要一樣`);
  }
  for (const [lev, tone] of /** @type {[number, string][]} */ ([[1.1, 'gray'], [1.3, 'gray'], [1.31, 'red'], [1.5, 'red']])) {
    const shown = picture('leverage-limit', 2, lev);
    assert.deepEqual([label(shown, 'red').length, label(shown, 'gray').length], tone === 'red' ? [2, 0] : [0, 2], `現在 ${lev} 倍`);
    assert.deepEqual(label(shown, 'red').map(words => words.slice(0, 5)), tone === 'red' ? ['提醒 1：', '提醒 2：'] : []);
    assert.equal(shown.includes('ov-sub neg'), tone === 'red', `現在 ${lev} 倍：卡片自己的那行字，紅不紅要跟標籤說的一樣`);
  }
  const framed = (/** @type {string} */ html) => [...html.matchAll(/class="mn-part (\w+)">([\s\S]*?)<strong>([^<]+)<\/strong>/g)].map(([, tone, part, words]) => [tone, part.replace(/<[^>]*>/g, ''), words]);   // [顏色, 框住的字, 標籤]
  assert.deepEqual(framed(picture('leverage-card', 1)), [['blue', '1.27×', '現在幾倍'], ['blue', '借款是 12/17 同步的', '借款是哪天更新的'], ['blue', '', '上限：你自己訂的']]);
  assert.deepEqual(framed(picture('leverage-price', 4)), [['blue', '借款是 12/17 同步的', '說的是借款，不是股價']]);
  assert.deepEqual(framed(picture('month-reminder', 2)), [['blue', '銀行收支', '按這裡'], ['blue', '2026 年 12 月', '打開的就是 12 月']]);
  const svg = gauge(1.27, SAMPLE_CAP), [left, top, width, height] = (/viewBox="([^"]+)"/.exec(svg)?.[1] ?? '').split(' ').map(Number);
  const [, x, y] = /<text x="([\d.-]+)" y="([\d.-]+)"[^>]*>1\.30</.exec(svg) ?? [], [, w, h] = /\.mn-gauge \.mn-part \{[^}]*right: 0; bottom: 0; width: (\d+)%; height: (\d+)%/.exec(read('public/manual.css').replace(/\/\*[\s\S]*?\*\//g, '')) ?? [];
  const at = [(left + width - Number(x)) / width * 100, (top + height - Number(y)) / height * 100];   // 那個數字（底線的正中間）離儀表右邊、下面多遠
  const half = 14 / width * 100, tall = 10 / height * 100;   // 四個字寬的一半、字的高度，照 13px 的字量的：框要包住整個數字，不是只碰到它
  assert.ok(at[0] > 0 && at[0] + half < Number(w) && at[1] > 0 && at[1] + tall < Number(h), `數字離右邊 ${at[0].toFixed(1)}%、離下面 ${at[1].toFixed(1)}%，框只有 ${w}%、${h}%`);
});
