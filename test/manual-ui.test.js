// @ts-check
// 使用說明書那一頁：翻頁、拉桿、看完打勾、記得看到哪一步，還有「帶我去…」真的指得到那個東西、而且照亮的時候底下整頁不能操作。
// 做法：jsdom 用真的 index.html 載入整張 app.js，假櫃檯拿一份記憶體帳本算 /summary。不可與別的考題合檔。
// 守不到：真瀏覽器的排版與顏色（變暗的那一層好不好看、亮框對不對得準）；說明的內容（test/manual.test.js）。
/* global document, history, innerHeight, location, KeyboardEvent */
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
/** 等到找得到為止（「帶我去…」是每隔一小段時間找一次）。 @param {() => any} find */
const until = async (find) => { for (let i = 0; i < 200 && !find(); i++) await new Promise(r => setTimeout(r, 10)); return find(); };
const el = (/** @type {string} */ sel) => /** @type {any} */ (document.querySelector(sel));
const text = (/** @type {string} */ sel) => String(el(sel)?.textContent ?? '').replace(/\s+/g, ' ').trim();
const flip = (/** @type {number} */ by) => el(`[data-flip="${by}"]`).click();
const press = (/** @type {string} */ key) => { const e = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }); document.dispatchEvent(e); return e; };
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
  for (const [n, { id, ask, steps }] of ENTRIES.entries()) {
    assert.deepEqual([text('#mn-ask'), text('.mn-count'), el('.mn-toc [aria-current]').dataset.entry], [ask, `1 / ${steps.length}`, id], n ? '最後一步再按就是下一則，目錄標的也跟著換' : '剛打開，從第一則開始');
    for (let i = 1; i < steps.length; i++) {
      assert.deepEqual(ticks(), ids.slice(0, n), `${id} 才看到第 ${i} 步，不算看完`);
      flip(1);
      assert.equal(text('.mn-bubble h3'), steps[i].title);
    }
    assert.deepEqual(ticks(), ids.slice(0, n + 1), `${id} 看到最後一步`);
    if (n < ENTRIES.length - 1) flip(1);
  }
  assert.equal(text('[data-flip="1"]'), '再看一次', '全部看完，最後一顆是重看這一則');
  flip(1);
  assert.deepEqual([text('.mn-count').slice(0, 1), el('.mn-toc [aria-current]').dataset.entry], ['1', ids.at(-1)]);
  assert.deepEqual(writes, [], '看說明書不會寫進帳本');
});

test('拉桿一拉，圖、說明、右邊的數字一起換；沒有拉桿的那一步收起來', async () => {
  await open('#manual?q=leverage-price');
  const { pull } = entryOf('leverage-price').steps[0], range = el('#mn-range');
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

test('網址記得看到哪一則、第幾步：重新整理留在原地，從選單回來也是；寫錯的網址從頭開始', async () => {
  await open('#manual?q=leverage-price&step=3');
  assert.equal(text('.mn-count'), '3 / 4');
  flip(1);
  assert.equal(location.hash, '#manual?q=leverage-price&step=4');
  await open('#insurance');
  await open('#manual');
  assert.deepEqual([text('.mn-count'), location.hash], ['4 / 4', '#manual?q=leverage-price&step=4'], '選單的網址沒寫哪一步，接著剛才看到的地方');
  for (const [hash, id, shown] of [['#manual?q=toString', ENTRIES[0].id, '1 / '], ['#manual?q=leverage-price&step=99', 'leverage-price', '4 / 4'], ['#manual?q=leverage-price&step=abc', 'leverage-price', '1 / 4']]) {
    await open(hash);
    assert.deepEqual([text('#mn-ask'), text('.mn-count').slice(0, shown.length)], [entryOf(id).ask, shown], hash);
  }
});

const under = () => [...document.querySelectorAll('.sidebar, #view')].map(each => each.hasAttribute('inert'));
/** 亮著的那個東西上，看得到哪幾個字（空白不算）。指到隔壁那一格，畫面照樣會亮，只有這個分得出來。 @type {Record<string, string>} */
const SIGN = { 'leverage-card 1': '融資槓桿', 'leverage-limit 2': '小森森提醒', 'leverage-limit 3': '融資槓桿上限', 'leverage-price 3': '持股明細', 'leverage-price 4': 'IBKR同步' };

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

test('帶我去…：連按兩下，第二下不算是要關掉；點說明本身也不會關', async () => {
  await open(TILE);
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

test('帶我去…：照亮的時候那一頁重畫了，亮框找到新的那一個、再捲過去；說明不會跑到畫面外', async () => {
  await open(TILE);
  const { spot } = /** @type {import('../public/modules/manual-entries.js').Go} */ (entryOf('leverage-card').steps[0].go);
  await goLook();
  const old = el(`#view ${spot}`), frame = () => /** @type {any} */ (el('.mn-spot > i')).style.top;
  await app.router();
  await until(() => el(`#view ${spot}`) !== old && scrolled.at(-1) !== old);
  const fresh = el(`#view ${spot}`);
  assert.notEqual(fresh, old, '這一題要真的重畫過');
  assert.equal(scrolled.at(-1), fresh, '重畫會讓捲動位置歸零，要再捲過去');
  for (const [name, top] of /** @type {[string, number][]} */ ([['往下跑', 5000], ['往上跑', -5000]])) {
    fresh.getBoundingClientRect = () => ({ top, left: 100, width: 200, height: 50 });
    await until(() => frame() === `${top - 8}px`);
    assert.equal(frame(), `${top - 8}px`, `${name}：亮框跟著東西走`);
    const tip = parseFloat(el('.mn-tip').style.top);
    assert.ok(tip >= 0 && tip <= innerHeight, `${name}：兩顆按鈕要留在畫面上，現在 top＝${tip}`);
  }
});

test('帶我去…：按「回說明書」回到同一步、焦點放回剛才那顆；按 Esc 或換頁都會收掉，之後的 Esc 不歸它管', async () => {
  await open(TILE);
  await goLook();
  el('.mn-tip .btn-ghost').click();
  await settle();
  assert.deepEqual([location.hash, text('.mn-count'), el('.mn-spot')], [TILE, '1 / 2', null]);
  assert.equal(document.activeElement, el('[data-go]'));
  for (const [name, leave] of /** @type {[string, () => void][]} */ ([['Esc', () => { press('Escape'); }], ['換頁', () => { location.hash = '#insurance'; }]])) {
    await open(TILE);
    assert.ok(await goLook(), name);
    leave();
    await settle();
    assert.deepEqual([el('.mn-spot'), ...under()], [null, false, false], name);
    assert.equal(press('Escape').defaultPrevented, false, `${name}：已經關掉了，不要再攔按鍵`);
  }
});

test('帶我去…：那一頁資料還沒回來就先等；等的時候又換到別頁，就不要再跳出來；一直等不到就說一聲', async () => {
  const wait = () => new Promise(r => setTimeout(r, 200));
  let release = () => {};
  const hold = async () => { await open(TILE); holdSummary = new Promise(resolve => { release = resolve; }); el('[data-go]').click(); await wait(); };
  await hold();
  assert.equal(el('.mn-spot'), null, '資料還沒回來，沒有東西可以指');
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
