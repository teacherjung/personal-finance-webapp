// @ts-check
// 使用說明書那一頁：翻頁、拉桿、看完打勾、記得看到哪一步，還有「帶我去…」真的指得到那個東西、而且照亮的時候底下整頁不能操作。
// 做法：jsdom 用真的 index.html 載入整張 app.js，假櫃檯拿一份記憶體帳本算 /summary。不可與別的考題合檔。
// 守不到：真瀏覽器的排版與顏色（變暗的那一層好不好看、亮框對不對得準）；說明的內容（test/manual.test.js）。
/* global document, history, innerHeight, innerWidth, location, KeyboardEvent */
import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { JSDOM } from 'jsdom';
import { buildSummary } from '../lib/derive.js';
import { buildOverview } from '../lib/overview.js';
import { ENTRIES } from '../public/modules/manual-entries.js';

const TODAY = new Date(), LAST = new Date(TODAY.getFullYear(), TODAY.getMonth() - 1, 7), [THIS_MONTH, LAST_MONTH] = [TODAY, LAST].map(each => `${each.getFullYear()}-${String(each.getMonth() + 1).padStart(2, '0')}`);
/** @type {any} */
const DB = { settings: { usdTwd: 32, levCapPct: 1.3 }, subscriptions: [], cards: [], insurance: [],
  transactions: [['income', 100_000, '薪資'], ['expense', 170_000, '整修房子']].map(([type, amount, summary]) => ({ id: `t-${type}`, date: `${LAST_MONTH}-07`, type, amount, summary, category: '其他', account: '測試銀行' }))   // 上個月支出比收入多：才看得到那個提醒
    .concat(/** @type {any} */ ({ id: 't-once', date: `${LAST_MONTH}-07`, type: 'expense', amount: 7_000, summary: '標錯的那一筆', category: '其他', account: '測試銀行', oneOff: true }))
    .concat(/** @type {any} */ ({ id: 't-now', date: `${THIS_MONTH}-01`, type: 'expense', amount: 7_000, summary: '這個月的那一筆', category: '其他', account: '測試銀行' })),   // 這個月也有帳：「銀行收支」平常打開的是這個月，看得出網址上的月份有沒有用到
  snapshots: [{ month: '2026-10', date: '2026-10-07', netWorth: 700_000, assets: 700_000, liabilities: 0 }],   // 那天後來是 77 萬：有記錯的月份，才看得到「看清單」
  dailyValues: [{ date: '2026-10-07', netWorth: 770_000, assets: 770_000, liabilities: 0, pfCost: 0, pfValue: 0 }],
  holdings: [{ id: 'h1', symbol: 'TST', name: '合成持股', layer: 'core', currency: 'TWD', quantity: 100, price: 12_700, avgCost: 10_000, source: 'ib' }],
  accounts: [{ id: 'a1', name: 'IBKR 現金', type: 'cash', class: '現金', currency: 'TWD', ibCashCur: 'TWD', balance: -270_000 }] };
/** 櫃檯收到的寫入：說明書自己不該寫任何東西。 @type {string[]} */
const writes = [];
/** 設了就讓 GET /summary 等它放行才回應。 @type {Promise<void>|null} */
let holdSummary = null;
const settle = async (rounds = 40) => { for (let i = 0; i < rounds; i++) await new Promise(r => setTimeout(r, 1)); };
/** 等到找得到為止（「帶我去…」是每隔一小段時間找一次）。 @param {() => any} find */
const until = async (find) => { for (let i = 0; i < 200 && !find(); i++) await new Promise(r => setTimeout(r, 10)); return find(); };
const el = (/** @type {string} */ sel) => /** @type {any} */ (document.querySelector(sel));
const text = (/** @type {string} */ sel) => String(el(sel)?.textContent ?? '').replace(/\s+/g, ' ').trim();
const flip = (/** @type {number} */ by) => el(`[data-flip="${by}"]`).click();
const press = (/** @type {string} */ key, shiftKey = false) => { const e = new KeyboardEvent('keydown', { key, shiftKey, bubbles: true, cancelable: true }); document.dispatchEvent(e); return e; };
/** 把時鐘往後撥，不用真的等。 */
let ahead = 0;
const clock = Date.now, later = (/** @type {number} */ ms) => { ahead += ms; };
Date.now = () => clock() + ahead;
/** 捲到哪些東西過。 @type {any[]} */
const scrolled = [];
/** 有「帶我去…」、指到總覽那一格的那一步。 */
const TILE = '#manual?q=leverage-card&step=1';
const entryOf = (/** @type {string} */ id) => /** @type {import('../public/modules/manual-entries.js').Entry} */ (ENTRIES.find(each => each.id === id));
/** 按「帶我去…」，等到照亮；剛照亮的那一下不算數，所以往後撥一點。 */
const goLook = async () => { el('[data-go]').click(); const spot = await until(() => el('.mn-spot')); later(500); return spot; };

after(async () => { press('Escape'); location.hash = '#insurance'; await settle(); });   // 還亮著、還在等的都收掉，不然計時器一直跑，這支考題紅了也不會結束

/** @type {any} */ let app;
/** 從頭開始：沒看過任何一則，打開說明書。 */
async function open(hash = '#manual') {
  if (!app) {
    const html = readFileSync(new URL('../public/index.html', import.meta.url), 'utf8').replace(/<script[\s\S]*?<\/script>|<link[^>]*>/g, '');
    const win = /** @type {any} */ (new JSDOM(html, { url: 'http://localhost/#manual', pretendToBeVisual: true }).window);
    for (const k of ['document', 'window', 'location', 'history', 'localStorage', 'HTMLElement', 'Element', 'Node', 'Event', 'MouseEvent', 'KeyboardEvent', 'CustomEvent', 'MutationObserver', 'requestAnimationFrame', 'getComputedStyle', 'innerWidth', 'innerHeight'])
      Object.defineProperty(globalThis, k, { value: k === 'window' ? win : win[k], configurable: true, writable: true });
    for (const k of ['addEventListener', 'removeEventListener']) Object.defineProperty(globalThis, k, { value: win[k].bind(win), configurable: true, writable: true });
    win.Element.prototype.scrollIntoView = /** @this {any} */ function () { scrolled.push(this); };
    Object.defineProperty(globalThis, 'matchMedia', { configurable: true, writable: true, value: () => ({ matches: false }) });
    Object.defineProperty(globalThis, 'Chart', { configurable: true, writable: true, value: class { destroy() {} } });
    Object.defineProperty(globalThis, 'fetch', { configurable: true, writable: true, value: async (/** @type {string} */ url, /** @type {any} */ init) => {
      const path = String(url).split('?')[0].replace('/api', '');
      if (init?.method && init.method !== 'GET') writes.push(`${init.method} ${path}`);
      if (path === '/summary' && holdSummary) await holdSummary;
      const s = path === '/summary' ? buildSummary(DB) : null;
      const body = s ? { ...s, overview: buildOverview(DB, s.reminders) } : path === '/settings' ? DB.settings
        : ({ '/holdings': DB.holdings, '/accounts': DB.accounts, '/transactions': DB.transactions, '/categories': {}, '/statement/rules': { rules: null }, '/statement/health': { items: [], dismissed: 0 }, '/statement/learned/orphans': { items: [], total: 0 }, '/quotes': {}, '/monthly-review': {}, '/insights': { calm: true, reminders: { new: [], ongoing: [], cleared: [] }, tierChanges: [], windows: {} } })[path]
        ?? (/^\/(settings|ib|ai)/.test(path) ? {} : []);
      return new Response(JSON.stringify(body), { status: 200, headers: { 'Content-Type': 'application/json' } });
    } });
    app = await import('../public/app.js');
    await app.bootSettled;
  }
  localStorage.removeItem('manual_read');
  holdSummary = null;
  writes.length = 0;
  press('Escape');
  location.hash = hash;
  await settle();
  await app.router();
  await settle();
}

test('一步一步往下翻，翻到最後接下一則；看到最後一步那一則才打勾', async () => {
  await open();
  assert.equal(el('[data-flip="-1"]').disabled, true, '第一步沒有上一步');
  const ticks = () => [...document.querySelectorAll('.mn-toc [data-read]')].map(each => /** @type {any} */ (each).dataset.entry);
  const ids = ENTRIES.map(({ id }) => id);
  assert.deepEqual([...document.querySelectorAll('.mn-toc h2')].map(each => each.textContent), [...new Set(ENTRIES.map(({ page }) => page))]);
  const looks = (/** @type {import('../public/modules/manual-entries.js').Step[]} */ steps, /** @type {number} */ i) => assert.deepEqual(
    [el('.mn-dots [aria-current]').dataset.step, el('[data-go]').hidden, el('.mn-pull').hidden], [String(i), !steps[i].go, !steps[i].pull], `「${steps[i].title}」：亮的圓點、有沒有「帶我去…」、有沒有拉桿`);
  for (const [n, { id, ask, steps }] of ENTRIES.entries()) {
    looks(steps, 0);
    assert.deepEqual([text('#mn-ask'), text('.mn-count'), el('.mn-toc [aria-current]').dataset.entry], [ask, `1 / ${steps.length}`, id], n ? '最後一步再按就是下一則，目錄標的也跟著換' : '剛打開，從第一則開始');
    for (let i = 1; i < steps.length; i++) {
      assert.deepEqual(ticks(), ids.slice(0, n), `${id} 才看到第 ${i} 步，不算看完`);
      flip(1);
      assert.equal(text('.mn-bubble h3'), steps[i].title);
      looks(steps, i);
    }
    assert.deepEqual(ticks(), ids.slice(0, n + 1), `${id} 看到最後一步`);
    assert.equal(text('[data-flip="1"]'), n < ENTRIES.length - 1 ? '下一則' : '再看一次', '全部看完，最後一顆是重看這一則');
    if (n < ENTRIES.length - 1) flip(1);
  }
  flip(1);
  assert.deepEqual([text('.mn-count').slice(0, 1), el('.mn-toc [aria-current]').dataset.entry], ['1', ids.at(-1)]);
  assert.deepEqual(writes, [], '看說明書不會寫進帳本');
});

test('拉桿一拉，圖、說明、右邊的數字一起換；沒有拉桿的那一步收起來；每一步的拉桿，頭尾和一格多大都是那一步自己的', async () => {
  for (const { id, steps } of ENTRIES) for (const [i, { pull }] of steps.entries()) if (pull) {
    await open(`#manual?q=${id}&step=${i + 1}`);
    const { min, max, step, value } = el('#mn-range');
    assert.deepEqual([text('.mn-pull label'), min, max, step, value], [pull.label, pull.min, pull.max, pull.step, pull.start].map(String), `${id} 第 ${i + 1} 步`);
  }
  await open('#manual?q=leverage-price');
  const { pull } = entryOf('leverage-price').steps[0], range = el('#mn-range');
  const before = [text('.mn-show'), text('.mn-bubble ul'), text('.mn-pull output')];
  range.value = '15'; range.dispatchEvent(new Event('input', { bubbles: true }));
  const after = [text('.mn-show'), text('.mn-bubble ul'), text('.mn-pull output')];
  for (const [i, name] of ['圖', '說明', '右邊的數字'].entries()) assert.notEqual(after[i], before[i], `${name}沒有跟著換`);
  assert.match(after[0], /1\.33 倍/, '股票 127 萬跌 15%＝107.95 萬，扣掉借的 27 萬剩 80.95 萬');
  assert.deepEqual([range.getAttribute('aria-valuetext'), range.style.getPropertyValue('--at')], ['15%', '50%'], '0% 到 30% 的正中間');
  flip(1);
  assert.equal(el('.mn-pull').hidden, true);
  flip(-1);
  assert.equal(el('.mn-pull').hidden, false);
  assert.equal(range.value, String(pull?.start), '離開再回來，從頭拉起');
});

test('左邊的目錄、下面的小圓點都能直接跳；翻頁不多一筆上一頁；按到不能再按時，焦點換到還能按的那一顆', async () => {
  const [, second] = ENTRIES;
  await open();
  const pages = history.length;
  el(`[data-entry="${second.id}"]`).click();
  assert.deepEqual([text('#mn-ask'), text('.mn-count')], [second.ask, `1 / ${second.steps.length}`]);
  el('[data-step="2"]').click();
  assert.deepEqual([text('.mn-bubble h3'), text('.mn-count')], [second.steps[2].title, `3 / ${second.steps.length}`]);
  assert.equal(/** @type {any} */ (document.activeElement).dataset.step, '2', '圓點重畫過，焦點要放回按的那一顆');
  flip(-1);
  const back = el('[data-flip="-1"]');
  back.focus(); back.click();
  assert.equal(text('.mn-count'), `1 / ${second.steps.length}`);
  assert.equal(document.activeElement, el('[data-flip="1"]'));
  assert.equal(history.length, pages);
});

test('背景更新完再畫一次，說明書不動：拉到一半的拉桿還是同一條、焦點還在；也不算換頁', async () => {
  await open('#manual?q=leverage-limit&step=2');
  const range = el('#mn-range'), nav = app.currentNavSeq();
  range.focus(); range.value = '1.45'; range.dispatchEvent(new Event('input', { bubbles: true }));
  await app.router();
  assert.equal(el('#mn-range'), range, '換成新的一條，正在拉的那一下就斷了');
  assert.deepEqual([range.value, document.activeElement === range], ['1.45', true]);
  flip(1);
  await app.router();
  assert.equal(app.currentNavSeq(), nav, '翻頁會改網址，但人還在同一頁');
  await open('#insurance');
  assert.ok(app.currentNavSeq() > nav, '真的換頁才算');
});

test('瀏覽器裡記的東西壞了、或根本不讓網頁記：說明書照樣能看，只是不打勾', async () => {
  const last = async () => { location.hash = '#manual?q=leverage-card&step=2'; await settle(); return [text('.mn-count'), document.querySelectorAll('.mn-toc [data-read]').length]; };
  for (const kept of ['{寫到一半', '{"leverage-card":true}', 'null']) {
    await open('#insurance');
    localStorage.setItem('manual_read', kept);
    assert.deepEqual(await last(), ['2 / 2', 1], `記成 ${kept}：當作沒記過，重新記`);
  }
  await open('#insurance');
  const real = localStorage;
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, get() { throw new Error('不讓網頁記'); } });
  try {
    assert.deepEqual(await last(), ['2 / 2', 0]);
    flip(1);
    assert.equal(text('.mn-count').slice(0, 1), '1', '還能翻到下一則');
  } finally { Object.defineProperty(globalThis, 'localStorage', { value: real, configurable: true, writable: true }); }
});

test('從捲到一半的別頁按過來，從最上面看起；看到一半背景更新完，不會被捲回去', async () => {
  await open('#insurance');
  const page = document.documentElement;
  page.scrollTop = 700;
  location.hash = '#manual';
  await settle();
  assert.equal(page.scrollTop, 0, '停在原來捲到的地方，標題會在畫面外');
  page.scrollTop = 70;
  await app.router();
  assert.equal(page.scrollTop, 70);
});

test('網址記得看到哪一則、第幾步：重新整理留在原地，從選單回來也是（拉桿也停在原處）；網址寫錯也看得到東西', async () => {
  await open('#manual?q=leverage-price&step=3');
  assert.equal(text('.mn-count'), '3 / 4');
  flip(1);
  assert.equal(location.hash, '#manual?q=leverage-price&step=4');
  await open('#insurance');
  await open('#manual');
  assert.deepEqual([text('.mn-count'), location.hash], ['4 / 4', '#manual?q=leverage-price&step=4'], '選單的網址沒寫哪一步，接著剛才看到的地方');
  await open('#manual?q=leverage-limit&step=2');
  const range = el('#mn-range');
  range.value = '1.45'; range.dispatchEvent(new Event('input', { bubbles: true }));
  await open('#insurance');
  await open('#manual');
  assert.deepEqual([text('.mn-count'), el('#mn-range').value, text('.mn-pull output')], ['2 / 3', '1.45', '1.45 倍']);
  for (const [hash, id, shown] of [['#manual?q=toString', ENTRIES[0].id, '1 / '], ['#manual?q=leverage-price&step=99', 'leverage-price', '4 / 4'], ['#manual?q=leverage-price&step=-7', 'leverage-price', '1 / 4'], ['#manual?q=leverage-price&step=abc', 'leverage-price', '1 / 4']]) {
    await open(hash);
    assert.deepEqual([text('#mn-ask'), text('.mn-count').slice(0, shown.length)], [entryOf(id).ask, shown], hash);
  }
});

test('說明書叫他去按、去看的那幾樣，真的在它說的那一頁（或那個視窗）上，字也一樣', async () => {
  /** 有沒有哪一個東西，寫的字就是這樣開頭（圖示與空白不算）。 @param {string} within @param {string} words */
  const shown = (within, words) => [...document.querySelectorAll(`${within} :is(button, a, th, h1, h2, h3, h4, b, span, label)`)].some(each => String(each.textContent).replace(/\s+/g, ' ').trim().startsWith(words));
  const missing = [];
  for (const [page, press, within, words] of /** @type {[string, string, string, string[]][]} */ ([
    ['dashboard', '', '#view', ['融資槓桿', '小森森提醒', '持續追蹤', '淨資產走勢', '本月淨資產變動']],
    ['dashboard', '[data-rb-open="track"]', '.modal', ['要注意', '銀行收支']],
    ['cashflow', '', '#view', ['銀行收支', '上傳對帳單', '一次性收支', '金額（元）']],
    [`cashflow?month=${LAST_MONTH}`, '[data-edit="t-expense"]', '.modal', ['一次性嗎？', '儲存']],
    ['dashboard', '.ov-hit [data-ov="leverage"]', '.modal', ['融資槓桿', '自訂上限']],
    ['dashboard', '.ov-hit [data-ov="change"]', '.modal', ['本月淨資產變動', '看清單']],
    ['dashboard', '.ov-hit [data-ov="change"] → [data-go="fixes"]', '.modal', ['以前記錯的月份', '照清單改正', '先不改']],
    ['settings', '', '#view', ['設定', '投資原則', '融資槓桿上限', '儲存投資原則']],
    ['ib', '', '#view', ['投資組合', 'IBKR 同步', '更新報價']],
    ['ib', '', '#view td', ['手動']],
    ['ib', '[data-edit-h]', '.modal', ['Yahoo 報價代號', '儲存']],
  ])) {
    await open(`#${page}`);
    const [first, inside] = press.split(' → ');   // 箭頭後面＝視窗打開後，再按裡面的哪一顆
    if (press) { el(`#view ${first}`).click(); assert.ok(await until(() => el('.modal')), `#${page} 的 ${first} 要打得開視窗`); }
    if (inside) el(`.modal ${inside}`).click();
    missing.push(...words.filter(each => !shown(within, each)).map(each => `#${page} ${within}：${each}`));
    for (let layer = press.split(' → ').length; press && layer > 0; layer--) { /** @type {any} */ (document.activeElement).dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })); await settle(); }   // Esc 一次退一層
    assert.equal(el('.modal'), null, '關掉視窗再看下一頁');
  }
  assert.deepEqual(missing, []);
});

test('說明書教的「按那一則右邊的「銀行收支」」照著按走得到：在「持續追蹤」裡找到「支出比收入多」那一則，按右邊那一顆，打開的是它講的那個月；再按月份兩邊的箭頭，換得到別的月份', async () => {
  const month = () => [el('#monthPick').value, el('#monthPick').selectedOptions[0].textContent.trim()];   // 選中的那一個；整個選單的字會把每個月都串在一起
  await open('#cashflow');
  el('#monthPick').value = THIS_MONTH;
  el('#monthPick').dispatchEvent(new Event('change', { bubbles: true }));
  await settle();
  assert.equal(month()[0], THIS_MONTH, '先停在這個月，等一下換成上個月就是那顆按鈕帶的');

  await open('#dashboard');
  el('[data-rb-open="track"]').click();
  const told = await until(() => [...document.querySelectorAll('.modal .rb-row')].find(each => each.textContent?.includes('支出比收入多')));
  assert.equal(told.lastElementChild.textContent.trim(), '銀行收支');
  told.lastElementChild.click();
  await until(() => el('#monthPick'));
  assert.deepEqual([...month(), el('.modal')], [LAST_MONTH, `${LAST.getFullYear()} 年 ${LAST.getMonth() + 1} 月`, null]);

  const turned = [];
  for (const arrow of ['lastElementChild', 'firstElementChild']) { el('.cf-month')[arrow].click(); await settle(); turned.push(month()[0]); }
  assert.deepEqual(turned, [THIS_MONTH, LAST_MONTH], '先按右邊的，再按左邊的');
});

test('說明書教的「標成一次性」照著按走得到：最右邊的三個點打開那一筆，裡面有「編輯」，視窗裡選得到「是」和「否」；標過的在上面的「一次性收支」；按「金額（元）」，按得到大筆的在最前面', async () => {
  await open(`#cashflow?month=${LAST_MONTH}`);
  const first = () => el('.cf-led-body [data-more]').dataset.more, seen = [first()];
  for (let i = 0; i < 3; i++) { el('th[data-sort="amount"]').click(); await settle(); seen.push(first()); }
  assert.deepEqual(seen, ['t-income', 't-expense', 't-income', 't-expense'], '再按一次會反過來，所以說明寫的是「按到」');
  const dots = el('[data-more="t-expense"]'), inside = () => el('#cf-more-t-expense');
  assert.equal(dots.closest('tr').lastElementChild, dots.parentElement, '三個點在那一列的最右邊');
  assert.equal(inside().hidden, true, '平常收著');
  dots.click();
  assert.equal(inside().hidden, false);
  [...inside().querySelectorAll('button')].find(each => each.textContent.trim() === '編輯').click();
  await until(() => el('.modal #f_oneOff'));
  assert.deepEqual([...el('#f_oneOff').options].map(each => each.textContent), ['是', '否']);
  /** @type {any} */ (document.activeElement).dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
  await settle();
  assert.deepEqual([el('.modal'), writes], [null, []]);

  assert.equal(el('[data-more="t-once"]'), null, '標過的不在平常的清單裡');
  el('.cf-sum [data-flow="once"]').click();
  assert.ok(await until(() => el('[data-more="t-once"]')), '標過的那一筆在這裡');
  assert.equal(el('[data-more="t-expense"]'), null);
});

const under = () => [...document.querySelectorAll('.sidebar, #view')].map(each => each.hasAttribute('inert'));
/** 亮著的那個東西上，看得到哪幾個字（空白不算）。指到隔壁那一格，畫面照樣會亮，只有這個分得出來。 @type {Record<string, string>} */
const SIGN = { 'month-reminder 2': '小森森提醒', 'month-reminder 3': '交易明細', 'month-reminder 4': '上傳對帳單', 'wrong-months 4': '本月淨資產變動', 'leverage-card 1': '融資槓桿', 'leverage-limit 2': '小森森提醒', 'leverage-limit 3': '融資槓桿上限', 'leverage-price 3': '持股明細', 'leverage-price 4': 'IBKR同步' };

for (const { id, steps } of ENTRIES) for (const [i, { go }] of steps.entries()) if (go) {
  test(`帶我去…：${id} 第 ${i + 1} 步，換到 #${go.page}、指得到那個東西；照亮的時候底下整頁不能操作，點了只會關掉`, async () => {
    await open(`#manual?q=${id}&step=${i + 1}`);
    assert.equal(text('[data-go]'), go.label);
    const spot = await goLook(), target = el(`#view ${go.spot}`), field = target?.querySelector('input');
    assert.ok(spot, `在 #${go.page} 找不到 ${go.spot}`);
    const sign = SIGN[`${id} ${i + 1}`];
    assert.ok(sign, '新的「帶我去…」：在 SIGN 寫下它指到的東西上有哪幾個字');
    assert.ok(target.textContent.replace(/\s+/g, '').includes(sign), `指到的是「${target.textContent.trim().slice(0, 30)}」`);
    assert.equal(scrolled.at(-1), target, '要捲到看得見的地方');
    assert.equal(location.hash, `#${go.page}`);
    assert.equal(text('#mn-tip-say'), go.say);
    assert.equal(/** @type {any} */ (document.activeElement).textContent, '知道了');
    assert.deepEqual(under(), [true, true], '選單與那一頁都設成不能操作');
    spot.click();
    assert.equal(el('.mn-spot'), null, '點哪裡都是關掉');
    assert.deepEqual(under(), [false, false], '關掉之後要能用');
    assert.equal(location.hash, `#${go.page}`, '關掉之後留在那一頁');
    assert.equal(document.activeElement, field ?? el('#view h1'), '要改的是一格數字就直接能打；不然放在頁首，不放在那顆按鈕上：多按一下 Enter 會真的按下去');
    assert.deepEqual(writes, [], '看說明不會觸發那一頁的動作');
  });
}

test('帶我去找那一筆：打開的是上個月，在那一頁留著的篩選也放掉，要標的那一筆看得到', async () => {
  const choose = async (/** @type {string} */ sel, /** @type {string} */ value) => { el(sel).value = value; el(sel).dispatchEvent(new Event('change', { bubbles: true })); await settle(); };
  for (const was of [LAST_MONTH, THIS_MONTH]) {
    await open('#cashflow');
    await choose('#monthPick', was);
    await choose('#cfScope', 'income');
    assert.deepEqual([el('#monthPick').value, el('#cfScope').value, el('[data-more="t-expense"]')], [was, 'income', null], '前提：只看收入，那一筆被篩掉了');
    await open('#manual?q=month-reminder&step=3');
    (await goLook()).click();
    assert.deepEqual([el('#monthPick').value, el('#cfScope').value], [LAST_MONTH, 'daily'], `本來停在 ${was}`);
    assert.ok(el('[data-more="t-expense"]'));
  }
});

test('帶我去…：連按兩下，不會蓋兩層，第二下也不算是要關掉；點說明本身不會關', async () => {
  await open(TILE);
  const go = el('[data-go]');
  go.click(); go.click();   // 那一頁還沒換過去，兩下都按在同一顆上
  await until(() => el('.mn-spot'));
  await new Promise(r => setTimeout(r, 150));
  assert.equal(document.querySelectorAll('.mn-spot').length, 1);
  later(500);
  el('.mn-tip .btn-ghost').click();
  await settle();
  assert.equal(location.hash, TILE, '第一下已經把網址換成那一頁了，「回說明書」還是要回到說明書');

  el('[data-go]').click();
  const spot = await until(() => el('.mn-spot'));
  spot.click();
  assert.equal(el('.mn-spot'), spot, '第二下落在剛蓋上來的那一層');
  later(500);
  el('#mn-tip-say').click();
  assert.equal(el('.mn-spot'), spot, '點說明本身');
  spot.click();
  assert.equal(el('.mn-spot'), null);
});

test('帶我去…：照亮的時候那一頁重畫了，亮框找到新的那一個、再捲過去；說明不會跑到畫面外、也不會蓋住要看的東西', async () => {
  await open(TILE);
  const { spot } = /** @type {import('../public/modules/manual-entries.js').Go} */ (entryOf('leverage-card').steps[0].go);
  await goLook();
  const old = el(`#view ${spot}`);
  await app.router();
  await until(() => el(`#view ${spot}`) !== old && scrolled.at(-1) !== old);
  const fresh = el(`#view ${spot}`);
  assert.notEqual(fresh, old, '這一題要真的重畫過');
  assert.equal(scrolled.at(-1), fresh, '重畫會讓捲動位置歸零，要再捲過去');
  const tip = el('.mn-tip'), HIGH = 50, TIP = { offsetWidth: 300, offsetHeight: 100 };   // jsdom 不排版，大小都是 0，要自己給
  for (const [k, value] of Object.entries(TIP)) Object.defineProperty(tip, k, { value });
  for (const [name, top, left, width] of /** @type {[string, number, number, number][]} */ ([['往下跑', 5000, 100, 200], ['往上跑', -5000, 100, 200], ['中間', 300, 400, 200], ['貼著右下角', innerHeight - 70, innerWidth - 130, 120], ['很寬的一條', 200, 100, 800]])) {
    fresh.getBoundingClientRect = () => ({ top, left, width, height: HIGH });
    /** @type {any} */ (globalThis).window.dispatchEvent(new Event('scroll'));   // 捲動時馬上跟，不等下一次檢查
    const hole = el('.mn-spot > i').style;
    assert.deepEqual([hole.top, hole.left, hole.width, hole.height], [top - 8, left - 8, width + 16, HIGH + 16].map(n => `${n}px`), `${name}：亮框跟著東西走`);
    const y = parseFloat(tip.style.top), x = parseFloat(tip.style.left);
    assert.ok(y >= 0 && y + TIP.offsetHeight <= innerHeight && x >= 0 && x + TIP.offsetWidth <= innerWidth, `${name}：兩顆按鈕要留在畫面上，現在在 ${x}, ${y}`);
    if (top > 0 && top < innerHeight) assert.ok(y >= top + HIGH + 8 || y + TIP.offsetHeight <= top - 8, `${name}：說明蓋住了要看的東西，現在在 ${y}`);
    if (width > 2 * TIP.offsetWidth) assert.equal(x + TIP.offsetWidth, left + width + 8, `${name}：說明靠右，左邊那一欄才看得到`);
  }
});

test('帶我去…：按「回說明書」回到同一步、焦點放回剛才那顆；按 Esc 或換頁都會收掉，之後的 Esc 不歸它管', async () => {
  await open(TILE);
  await goLook();
  el('.mn-tip .btn-ghost').click();
  await settle();
  assert.deepEqual([location.hash, text('.mn-count'), el('.mn-spot')], [TILE, '1 / 2', null]);
  assert.equal(document.activeElement, el('[data-go]'));
  for (const [name, leave] of /** @type {[string, () => void][]} */ ([['Esc', () => { assert.equal(press('Escape').defaultPrevented, true); }], ['換頁', () => { location.hash = '#insurance'; }]])) {
    await open(TILE);
    assert.ok(await goLook(), name);
    leave();
    await settle();
    assert.deepEqual([el('.mn-spot'), ...under()], [null, false, false], name);
    assert.equal(press('Escape').defaultPrevented, false, `${name}：已經關掉了，不要再攔按鍵`);
  }
});

test('帶我去…：照亮的時候按 Tab、Shift+Tab，焦點只在說明的兩顆按鈕之間走；跑到別處也收得回來', async () => {
  await open(TILE);
  const [home, done] = (await goLook()).querySelectorAll('button'), HOME = '回說明書', DONE = '知道了';
  /** 從哪裡按，按完停在哪一顆（比按鈕上的字：deepEqual 會把兩顆不同的按鈕當成一樣）。 */
  const tab = (/** @type {boolean} */ back, /** @type {any} */ from) => {
    if (from) from.focus(); else { /** @type {any} */ (document.activeElement).blur(); assert.equal(document.activeElement, document.body, '這一題要真的讓焦點離開說明'); }
    assert.equal(press('Tab', back).defaultPrevented, true, '要自己攔下來，不然瀏覽器會再往外走一格');
    return document.activeElement?.textContent;
  };
  assert.deepEqual([done, home, null].map(from => tab(false, from)), [HOME, DONE, HOME], 'Tab');
  assert.deepEqual([home, done, null].map(from => tab(true, from)), [DONE, HOME, DONE], 'Shift+Tab');
  assert.equal(press('Enter').defaultPrevented, false, '別的鍵不可以攔，不然兩顆按鈕用鍵盤按不下去');
});

test('帶我去…：那一頁資料還沒回來就先等；等的時候又換到別頁，就不要再跳出來；一直等不到就說一聲', async () => {
  const wait = () => new Promise(r => setTimeout(r, 200));
  let release = () => {};
  const hold = async () => { await open(TILE); holdSummary = new Promise(resolve => { release = resolve; }); el('[data-go]').click(); await wait(); };
  await hold();
  later(7000);
  await wait();
  assert.deepEqual([el('.mn-spot'), text('#toast-root')], [null, ''], '資料還沒回來，沒有東西可以指；七秒還算正常，不要急著說等不到');
  release(); holdSummary = null;
  assert.ok(await until(() => el('.mn-spot')), '資料回來就指給你看');

  await hold();
  location.hash = '#insurance';
  await settle();
  release(); holdSummary = null;
  location.hash = '#dashboard';
  assert.ok(await until(() => el('.ov-hit [data-ov="leverage"]')), '自己走到總覽');
  await wait();
  assert.equal(el('.mn-spot'), null, '是自己走過去的，不是說明書帶的');

  await hold();
  later(9000);
  await until(() => text('#toast-root'));
  assert.match(text('#toast-root'), /那一頁還沒準備好/);
  release(); holdSummary = null;
  assert.ok(await until(() => el('.ov-hit [data-ov="leverage"]')));
  await wait();
  assert.equal(el('.mn-spot'), null, '已經說等不到了，之後就不要再突然跳出來');
});
