// @ts-check
// 使用說明書那一頁：翻頁、拉桿、看完打勾、記得看到哪一步，還有「帶我去看」真的指得到那個東西、而且照亮的時候按不到它。
// 做法：jsdom 用真的 index.html 載入整張 app.js，假櫃檯拿一份記憶體帳本算 /summary。不可與別的考題合檔。
// 守不到：真瀏覽器的排版與顏色、照亮的框有沒有對準；說明的內容（test/manual.test.js）。
/* global document, location, KeyboardEvent */
import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { JSDOM } from 'jsdom';
import { buildSummary } from '../lib/derive.js';
import { buildOverview } from '../lib/overview.js';
import { ENTRIES } from '../public/modules/manual-entries.js';

/** @type {any} */
const DB = { settings: { usdTwd: 32, levCapPct: 1.3 }, transactions: [], subscriptions: [], cards: [], insurance: [], snapshots: [],
  holdings: [{ id: 'h1', symbol: 'TST', name: '合成持股', layer: 'core', currency: 'TWD', quantity: 100, price: 12_700, avgCost: 10_000, source: 'ib' }],
  accounts: [{ id: 'a1', name: 'IBKR 現金', type: 'cash', class: '現金', currency: 'TWD', ibCashCur: 'TWD', balance: -270_000 }] };
/** 櫃檯收到的寫入：說明書自己不該寫任何東西。 @type {string[]} */
const writes = [];
/** 設了就讓 GET /summary 等它放行才回應。 @type {Promise<void>|null} */
let holdSummary = null;
const settle = async (rounds = 40) => { for (let i = 0; i < rounds; i++) await new Promise(r => setTimeout(r, 1)); };
/** 等到找得到為止（帶我去看是每隔一小段時間找一次）。 @param {() => any} find */
const until = async (find) => { for (let i = 0; i < 200 && !find(); i++) await new Promise(r => setTimeout(r, 10)); return find(); };
const el = (/** @type {string} */ sel) => /** @type {any} */ (document.querySelector(sel));
const text = (/** @type {string} */ sel) => String(el(sel)?.textContent ?? '').replace(/\s+/g, ' ').trim();
const flip = (/** @type {number} */ by) => el(`[data-flip="${by}"]`).click();

const dismiss = () => document.querySelectorAll('.mn-spot').forEach(each => /** @type {any} */ (each).click());
after(dismiss);   // 照亮的時候一直在量位置，沒關掉的話這支考題不會結束

/** @type {any} */ let app;
/** 從頭開始：沒看過任何一則，打開說明書。 */
async function open(hash = '#manual') {
  if (!app) {
    const html = readFileSync(new URL('../public/index.html', import.meta.url), 'utf8').replace(/<script[\s\S]*?<\/script>|<link[^>]*>/g, '');
    const win = /** @type {any} */ (new JSDOM(html, { url: 'http://localhost/#manual', pretendToBeVisual: true }).window);
    for (const k of ['document', 'window', 'location', 'history', 'localStorage', 'HTMLElement', 'Element', 'Node', 'Event', 'MouseEvent', 'KeyboardEvent', 'CustomEvent', 'MutationObserver', 'requestAnimationFrame', 'getComputedStyle', 'innerWidth', 'innerHeight'])
      Object.defineProperty(globalThis, k, { value: k === 'window' ? win : win[k], configurable: true, writable: true });
    for (const k of ['addEventListener', 'removeEventListener']) Object.defineProperty(globalThis, k, { value: win[k].bind(win), configurable: true, writable: true });
    win.Element.prototype.scrollIntoView = () => {};
    Object.defineProperty(globalThis, 'matchMedia', { configurable: true, writable: true, value: () => ({ matches: false }) });
    Object.defineProperty(globalThis, 'Chart', { configurable: true, writable: true, value: class { destroy() {} } });
    Object.defineProperty(globalThis, 'fetch', { configurable: true, writable: true, value: async (/** @type {string} */ url, /** @type {any} */ init) => {
      const path = String(url).split('?')[0].replace('/api', '');
      if (init?.method && init.method !== 'GET') writes.push(`${init.method} ${path}`);
      if (path === '/summary' && holdSummary) await holdSummary;
      const s = path === '/summary' ? buildSummary(DB) : null;
      const body = s ? { ...s, overview: buildOverview(DB, s.reminders) } : path === '/settings' ? DB.settings
        : ({ '/holdings': DB.holdings, '/accounts': DB.accounts, '/categories': {}, '/statement/rules': { rules: null }, '/statement/health': { items: [], dismissed: 0 }, '/statement/learned/orphans': { items: [], total: 0 }, '/quotes': {}, '/monthly-review': {}, '/insights': { calm: true, reminders: { new: [], ongoing: [], cleared: [] }, tierChanges: [], windows: {} } })[path]
        ?? (/^\/(settings|ib|ai)/.test(path) ? {} : []);
      return new Response(JSON.stringify(body), { status: 200, headers: { 'Content-Type': 'application/json' } });
    } });
    app = await import('../public/app.js');
    await app.bootSettled;
  }
  localStorage.removeItem('manual_read');
  holdSummary = null;
  writes.length = 0;
  dismiss();
  location.hash = hash;
  await settle();
  await app.router();
  await settle();
}

test('一步一步往下翻，翻到最後接下一則；看到最後一步那一則才打勾', async () => {
  const [first, second] = ENTRIES;
  await open();
  assert.equal(text('#mn-ask'), first.ask, '剛打開，從第一則開始');
  assert.equal(text('.mn-count'), `1 / ${first.steps.length}`);
  assert.equal(el('[data-flip="-1"]').disabled, true, '第一步沒有上一步');
  const ticks = () => [...document.querySelectorAll('.mn-toc [data-read]')].map(each => /** @type {any} */ (each).dataset.entry);
  for (let i = 1; i < first.steps.length; i++) {
    assert.deepEqual(ticks(), [], `才看到第 ${i} 步，不算看完`);
    flip(1);
    assert.equal(text('.mn-bubble h3'), first.steps[i].title);
  }
  assert.deepEqual(ticks(), [first.id]);
  flip(1);
  assert.equal(text('#mn-ask'), second.ask, '最後一步再按就是下一則');
  assert.equal(el('.mn-toc [aria-current]').dataset.entry, second.id, '目錄標的也跟著換');
  for (let i = 1; i < second.steps.length; i++) flip(1);
  assert.equal(text('[data-flip="1"]'), '再看一次', '全部看完，最後一顆是重看這一則');
  flip(1);
  assert.equal(text('.mn-count'), `1 / ${second.steps.length}`);
  assert.deepEqual(writes, [], '看說明書不會寫進帳本');
});

test('拉桿一拉，圖、說明、右邊的數字一起換；沒有拉桿的那一步收起來', async () => {
  await open('#manual?q=leverage-price');
  const { pull } = ENTRIES[1].steps[0], range = el('#mn-range');
  assert.equal(range.value, String(pull?.start));
  const before = [text('.mn-show'), text('.mn-bubble ul'), text('.mn-pull output')];
  range.value = '15'; range.dispatchEvent(new Event('input', { bubbles: true }));
  const after = [text('.mn-show'), text('.mn-bubble ul'), text('.mn-pull output')];
  for (const [i, name] of ['圖', '說明', '右邊的數字'].entries()) assert.notEqual(after[i], before[i], `${name}沒有跟著換`);
  assert.match(after[0], /1\.33 倍/, '股票 127 萬跌 15%＝107.95 萬，扣掉借的 27 萬剩 80.95 萬');
  assert.equal(range.getAttribute('aria-valuetext'), '15%');
  flip(1);
  assert.equal(el('.mn-pull').hidden, true);
  flip(-1);
  assert.equal(el('.mn-pull').hidden, false);
  assert.equal(range.value, String(pull?.start), '離開再回來，從頭拉起');
});

test('網址記得看到哪一則、第幾步：重新整理、背景重畫都留在原地，從選單回來也是；寫錯的網址從頭開始', async () => {
  await open('#manual?q=leverage-limit&step=3');
  assert.equal(text('.mn-count'), '3 / 4');
  const range = el('#mn-range');
  range.value = '1.45'; range.dispatchEvent(new Event('input', { bubbles: true }));
  await app.router();
  assert.deepEqual([text('.mn-count'), el('#mn-range').value], ['3 / 4', '1.45'], '背景更新完會整頁重畫，拉到一半的不能跳回去');
  flip(1);
  assert.equal(location.hash, '#manual?q=leverage-limit&step=4');
  await open('#insurance');
  await open('#manual');
  assert.deepEqual([text('.mn-count'), location.hash], ['4 / 4', '#manual?q=leverage-limit&step=4'], '選單的網址沒寫哪一步，接著剛才看到的地方');
  for (const [hash, shown] of [['#manual?q=toString', '1 / 4'], ['#manual?q=leverage-limit&step=99', '4 / 4'], ['#manual?q=leverage-limit&step=abc', '1 / 4']]) {
    await open(hash);
    assert.deepEqual([text('#mn-ask'), text('.mn-count')], [ENTRIES[0].ask, shown], hash);
  }
});

for (const { id, steps } of ENTRIES) for (const [i, { go }] of steps.entries()) if (go) {
  test(`帶我去看：${id} 第 ${i + 1} 步，換到${go.name}頁、指得到那個東西；照亮的時候按不到它，只會關掉`, async () => {
    await open(`#manual?q=${id}&step=${i + 1}`);
    assert.match(text('[data-go]'), new RegExp(`帶我去${go.name}看`));
    el('[data-go]').click();
    const spot = await until(() => el('.mn-spot'));
    assert.ok(spot, `在 #${go.page} 找不到 ${go.spot}`);
    assert.equal(location.hash, `#${go.page}`);
    assert.equal(text('#mn-tip-say'), go.say);
    assert.equal(el('#nav [aria-current="page"]').textContent.trim(), go.name, '選單上的名字要跟說的一樣');
    assert.equal(/** @type {any} */ (document.activeElement).textContent, '知道了');
    spot.click();
    assert.equal(el('.mn-spot'), null, '點哪裡都是關掉');
    assert.equal(location.hash, `#${go.page}`, '關掉之後留在那一頁');
  });
}

test('帶我去看：按「回說明書」回到同一步；按 Esc 或換頁都會收掉，不留在畫面上', async () => {
  await open('#manual?q=leverage-limit&step=3');
  el('[data-go]').click();
  await until(() => el('.mn-spot'));
  el('.mn-tip .btn-ghost').click();
  await settle();
  assert.deepEqual([location.hash, text('.mn-count'), el('.mn-spot')], ['#manual?q=leverage-limit&step=3', '3 / 4', null]);
  for (const [name, leave] of /** @type {[string, () => void][]} */ ([
    ['Esc', () => document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }))],
    ['換頁', () => { location.hash = '#insurance'; }],
  ])) {
    await open('#manual?q=leverage-limit&step=3');
    el('[data-go]').click();
    assert.ok(await until(() => el('.mn-spot')), name);
    leave();
    await settle();
    assert.equal(el('.mn-spot'), null, name);
  }
});

test('帶我去看：那一頁資料還沒回來就先等；等的時候又換到別頁，就不要再跳出來', async () => {
  await open('#manual?q=leverage-limit&step=3');
  let release = () => {};
  holdSummary = new Promise(resolve => { release = resolve; });
  el('[data-go]').click();
  await new Promise(r => setTimeout(r, 200));
  assert.equal(el('.mn-spot'), null, '資料還沒回來，沒有東西可以指');
  release(); holdSummary = null;
  assert.ok(await until(() => el('.mn-spot')), '資料回來就指給你看');

  await open('#manual?q=leverage-limit&step=3');
  holdSummary = new Promise(resolve => { release = resolve; });
  el('[data-go]').click();
  await new Promise(r => setTimeout(r, 200));
  location.hash = '#insurance';
  await settle();
  release(); holdSummary = null;
  location.hash = '#dashboard';
  await until(() => el('.ov-hit [data-ov="leverage"]'));
  await new Promise(r => setTimeout(r, 200));
  assert.ok(el('.ov-hit [data-ov="leverage"]'), '自己走到總覽');
  assert.equal(el('.mn-spot'), null, '是自己走過去的，不是說明書帶的');
});
