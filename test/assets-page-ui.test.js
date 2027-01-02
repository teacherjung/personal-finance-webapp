// @ts-check
// 資產配置頁真的跑起來：照真的路由進這一頁，看畫面上的數字、顏色、操作、說明視窗與三個存檔的動作。
// jsdom 給全域、fetch 假櫃檯（會照收到的寫入改帳本）、真的 import 整張 app.js；數字由真的 buildSummary 算。不可與別的考題合檔。
// 守不到：真瀏覽器的排版、字寬與顏色看不看得清楚；設定目標存檔中途換頁、開別的視窗（test/asset-target-save.test.js）。
/* global document, window, location, MouseEvent, KeyboardEvent, MutationObserver */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';
import { readFileSync } from 'node:fs';
import { buildSummary, cashOnHand } from '../lib/derive.js';
import { buildOverview } from '../lib/overview.js';
import { ownTransfers } from '../lib/own-transfers.js';
import { projectAccount } from '../lib/secret-fields.js';
import { ASSET_CLASSES, SPEND_COLORS } from '../public/modules/theme.js';
import { afterSaving, assetsModel, gapText } from '../public/modules/assets-cards.js';
import { addUp } from '../public/modules/money-math.js';

/** @param {any} over @returns {any} */
const ledger = over => structuredClone({ settings: { usdTwd: 30, allocationDriftPct: 5 }, accounts: [], holdings: [], transactions: [], cards: [], insurance: [], subscriptions: [], snapshots: [], assetTargets: [], ...over });
const cash = (/** @type {number} */ balance) => ({ id: 'a1', name: '甲銀行', type: 'cash', class: '現金', balance });
const stock = (/** @type {number} */ price) => ({ symbol: 'VT', name: '全球', currency: 'TWD', price, quantity: 1, avgCost: 1 });
const goals = (/** @type {Record<string, number>} */ each) => Object.entries(each).map(([name, targetPct]) => ({ class: name, targetPct }));
const FULL = () => ledger({
  accounts: [cash(200_000), { id: 'a2', name: '<b>自住</b>', type: 'property', class: '房產', balance: 500_000 }, { id: 'a3', name: '保單', type: 'other', class: '<i>保單</i>', balance: 90_000 },
    { id: 'a4', name: '字畫', type: 'other', class: '收藏', balance: 10_000 }, { id: 'a5', name: '房貸', type: 'liability', class: '房貸', balance: 300_000 }, { id: 'a6', name: '信貸', type: 'liability', balance: -20_000 }],
  holdings: [stock(180_000), { symbol: 'GLD', name: '黃金', currency: 'TWD', price: 300, quantity: 1, avgCost: 1 }],
  assetTargets: goals({ 股票: 30, 現金: 20, 債券: 10 }),
});

/** @type {any} */ let db = FULL();
/** @type {{ method: string, path: string, body: any }[]} */ let writes = [];
/** @type {Map<string, string>} */ const broken = new Map();
/** @type {Promise<void>|null} */ let holdSummary = null;
/** 下一筆寫入先扣住，放行才回應；只扣一筆。 @type {Promise<void>|null} */ let holdWrite = null;
/** @type {Promise<void>|null} */ let holdOwn = null;
/** 這幾個寫入存進去了，回音卻沒收到；各一次。 @type {Set<string>} */ const lost = new Set();
/** @type {any} */ let app;
const settle = async () => { for (let i = 0; i < 30; i++) await new Promise(r => setTimeout(r, 1)); };
/** 假櫃檯只收這一頁會做的幾種寫入，別的一律算錯；存帳戶的回存好的那一個。 @param {string} method @param {string} path @param {any} body */
function write(method, path, body) {
  const id = decodeURIComponent(path.split('/')[3] ?? '');   // 跟真的後端一樣：網址上的編號先解回原樣再找
  if (path === '/api/assetTargets/replace') db.assetTargets = body.targets;
  else if (method === 'PUT' && path === '/api/settings') Object.assign(db.settings, body);
  else if (method === 'POST' && path === '/api/accounts') db.accounts.push({ id: 'new', ...body });
  else if (method === 'PUT' && path.startsWith('/api/accounts/')) Object.assign(db.accounts.find((/** @type {any} */ each) => each.id === id), body);
  else if (method === 'DELETE' && path.startsWith('/api/accounts/')) db.accounts = db.accounts.filter((/** @type {any} */ each) => each.id !== id);
  else throw new Error(`沒想到會寫 ${method} ${path}`);
  return method === 'POST' ? db.accounts.at(-1) : db.accounts.find((/** @type {any} */ each) => each.id === id);
}
const BOOT = /^\/api\/(quotes|snapshot|backup|statement|etf-weights|accounts\/reconcile-names)/;
/** 換一本帳，從總覽重新走進資產配置頁。 @param {any} next */
const go = async next => {
  db = next;
  if (!app) {
    const win = /** @type {any} */ (new JSDOM('<!doctype html><html><body><nav id="nav"></nav><button id="snapshotBtn"></button><main id="view"></main><div id="modal-root"></div><div id="toast-root"></div></body></html>', { url: 'http://localhost/#assets', pretendToBeVisual: true })).window;
    win.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {} });
    win.HTMLElement.prototype.getClientRects = function () { return this.isConnected ? [{ width: 1, height: 1 }] : []; };
    for (const k of ['document', 'window', 'location', 'localStorage', 'HTMLElement', 'Element', 'Node', 'Event', 'CustomEvent', 'MouseEvent', 'KeyboardEvent', 'MutationObserver', 'requestAnimationFrame', 'getComputedStyle']) Object.defineProperty(globalThis, k, { configurable: true, writable: true, value: win[k] });
    Object.defineProperty(globalThis, 'fetch', { configurable: true, writable: true, value: async (/** @type {string} */ url, /** @type {any} */ init = {}) => {
      const path = String(url).split('?')[0], method = init.method ?? 'GET', reply = (/** @type {any} */ data, status = 200) => new Response(JSON.stringify(data), { status, headers: { 'Content-Type': 'application/json' } });
      if (method !== 'GET' && !BOOT.test(path)) {
        const body = init.body ? JSON.parse(init.body) : undefined;
        writes.push({ method, path, body });
        const wait = holdWrite;
        holdWrite = null;
        if (wait) await wait;
        if (broken.has(path)) return reply({ error: broken.get(path) }, 500);
        const saved = write(method, path, body) ?? {};
        if (lost.delete(path)) throw new TypeError('Failed to fetch');
        return reply(saved);
      }
      if (path === '/api/summary' && holdSummary) await holdSummary;
      if (broken.has(`GET ${path}`)) return reply({ error: broken.get(`GET ${path}`) }, 500);
      if (path === '/api/own-transfers') { if (holdOwn) await holdOwn; return reply(ownTransfers(db)); }
      const s = buildSummary(db);
      return reply(path === '/api/db' ? { ...db, accounts: db.accounts.map((/** @type {any} */ each) => (each.accountNo ? projectAccount(each) : each)) } : path === '/api/summary' ? { ...s, overview: buildOverview(db, s.reminders) } : path === '/api/settings' ? db.settings : {});
    } });
    app = await import('../public/app.js');
    await app.bootSettled;
  } else {
    for (const hash of ['#settings', '#assets']) { location.hash = hash; await settle(); }
  }
  await settle();
  writes = [];
  assert.equal(one('#view h1').textContent, '資產配置');
};
const all = (/** @type {string} */ sel) => /** @type {any[]} */ ([...document.querySelectorAll(sel)]);
const one = (/** @type {string} */ sel) => { const el = all(sel)[0]; assert.ok(el, sel); return el; };
const words = (/** @type {Element} */ el) => String(el.textContent).replace(/\s+/g, ' ').trim();
const say = (/** @type {string} */ sel) => words(one(sel));
const colorOf = (/** @type {any} */ el) => el.style.getPropertyValue('--c');
const key = (/** @type {any} */ el, /** @type {string} */ name) => el.dispatchEvent(new KeyboardEvent('keydown', { key: name, bubbles: true }));
const type = (/** @type {any} */ el, /** @type {string|number} */ value) => { el.value = String(value); el.dispatchEvent(new Event('input', { bubbles: true })); };
/** 右邊的一列一列，不含欄名那一列。 */
const rows = () => all('.as-right .as-row:not(.as-cols)').map(el => ({ el, name: words(el.querySelector('.as-name')), now: words(el.querySelector('.as-now')), aim: words(el.querySelector('.as-aim')), gap: words(el.querySelector('.as-gap')), over: el.querySelector('.as-gap').classList.contains('over') }));
const row = (/** @type {string} */ name) => { const found = rows().filter(each => each.name === name); assert.equal(found.length, 1, `${name} 要剛好一列`); return found[0]; };
const legend = () => all('.as-legend button').map(el => [words(el.querySelector('span')), words(el.querySelector('b'))]);
const toasts = () => say('#toast-root');

test('圓環、圖例、右邊一列一列、下面的清單用同一組顏色與順序：五類跟總覽一樣，自己打的類別排在後面、各有各的', async () => {
  await go(FULL());
  const order = ['股票', '現金', '債券', '房產', '黃金', '<i>保單</i>', '收藏'];
  assert.deepEqual([legend().map(([name]) => name), rows().map(each => each.name)], [order, order], '有目標、還沒有資產的也列在兩邊');
  const colors = new Map(rows().map(each => [each.name, colorOf(each.el)]));
  for (const button of all('.as-legend button')) {
    const name = words(button.querySelector('span'));
    assert.equal(colorOf(button), colors.get(name), name);
    if (name !== '債券') assert.equal(one(`.ov-ring circle[data-c="${button.dataset.c}"]`).getAttribute('stroke'), colors.get(name), name);
  }
  for (const [name, color] of ASSET_CLASSES) assert.equal(colors.get(String(name)), color);
  assert.deepEqual([colors.get('<i>保單</i>'), colors.get('收藏')], SPEND_COLORS.slice(6, 8));
  assert.equal(new Set(colors.values()).size, colors.size, '每一類的顏色都不同');
  for (const kind of all('.as-table .as-kind:not(.debt)')) assert.equal(colorOf(kind), colors.get(words(kind)), words(kind));
  assert.equal(document.querySelector('.as-legend span i, .as-name b i, .as-table td > b'), null, '使用者打的字有跳脫');
});

test('數字：占比加起來剛好 100%、跟總覽同一種取法；太小的寫 <1%、沒有的寫 —；差距＝畫面上的實際減目標', async () => {
  await go(FULL());
  const { byClass, assets, netWorth, liabilities } = buildSummary(db), plain = (/** @type {string} */ text) => text.replace(/[ ,元]/g, '');
  const top = plain(say('.as-top'));
  for (const each of [assets, netWorth, liabilities]) assert.ok(top.includes(plain(app.wan(each))), `${top} 要有 ${app.wan(each)}`);
  const shown = new Map(/** @type {[string, string][]} */ (legend()));
  assert.equal(shown.get('債券'), '—');
  shown.delete('債券');
  assert.equal([...shown.values()].reduce((sum, text) => sum + (text === '<1%' ? 0 : parseInt(text, 10)), 0), 100);
  for (const [name, text] of shown) assert.ok(text === '<1%' ? byClass[name] / assets < .01 : Math.abs(parseInt(text, 10) - byClass[name] / assets * 100) < 1, `${name} ${text}`);
  assert.equal(shown.get('黃金'), '<1%');
  assert.deepEqual(['股票', '債券', '現金', '房產', '黃金'].map(name => { const { now, aim, gap, over } = row(name); return [name, now, aim, gap, over]; }),
    [['股票', '18%', '30%', '−12%', true], ['債券', '—', '10%', '−10%', true], ['現金', '21%', '20%', '+1%', false], ['房產', '51%', '0%', '+51%', true], ['黃金', '<1%', '0%', '0%', false]]);
});

test('標出來的類別跟總覽的提醒一模一樣：剛好差 5% 要標、差 4.9% 不標，少的、一張都沒買的也要標，門檻讀設定，舊帳本裡有負的目標也一樣；畫完之後也不會自己消失', async () => {
  const half = (/** @type {Record<string, number>} */ targets, allocationDriftPct = 5) => ledger({ settings: { usdTwd: 30, allocationDriftPct }, accounts: [cash(50_000)], holdings: [stock(50_000)], assetTargets: goals(targets) });
  for (const [book, expected] of /** @type {[any, Record<string, string>][]} */ ([
    [half({ 現金: 45, 股票: 55, 債券: 20 }), { 現金: '+5%', 股票: '−5%', 債券: '−20%' }],
    [half({ 現金: 45.1, 股票: 54.9 }), {}],
    [half({ 現金: 45, 股票: 55 }, 6), {}],
    [half({ 現金: 45, 現金等價物: 10, 股票: 45 }), { 現金: '+5%', 股票: '+5%', 現金等價物: '−10%' }],
    [FULL(), { 股票: '−12%', 債券: '−10%', 房產: '+51%', '<i>保單</i>': '+9%' }],
    [ledger({ accounts: [{ ...cash(100_000), class: '定存' }], assetTargets: goals({ 現金: 100, 定存: -10 }) }), {}],
    [half({ 現金: 110, 股票: -10 }), { 現金: '−60%', 股票: '+60%' }],
  ])) {
    await go(book);
    const marked = () => Object.fromEntries(rows().filter(each => each.over).map(each => [each.name, each.gap])), told = buildSummary(db).reminders.map((/** @type {any} */ each) => String(each.key)).filter(each => each.startsWith('alloc-drift-')).map(each => each.slice('alloc-drift-'.length));
    assert.deepEqual(marked(), expected);
    assert.deepEqual(Object.keys(expected).sort(), told.sort(), '跟總覽的提醒是同一批');
    const limit = `${db.settings.allocationDriftPct}%`, count = Object.keys(expected).length;
    assert.equal(say('.as-right .ov-count'), count ? `${count} 項差 ${limit} 以上` : `都差不到 ${limit}`);
    for (const each of rows()) assert.equal(String(each.el.getAttribute('aria-label')).endsWith(`差 ${limit} 以上`), each.over, '用聽的也知道');
    const before = one('#view').innerHTML;
    await settle();
    assert.equal(one('#view').innerHTML, before);
  }
});

test('「差多少就提醒我」打 0：存得進去；一類都不標、標題旁不寫幾項，差多少照樣寫；說明說現在不提醒，總覽也沒有那幾則', async () => {
  const drifts = () => buildSummary(db).reminders.filter((/** @type {any} */ each) => String(each.key).startsWith('alloc-drift-')).length;
  await go(ledger({ accounts: [cash(50_000)], holdings: [stock(50_000)], assetTargets: goals({ 現金: 38, 股票: 62 }) }));
  assert.deepEqual([rows().map(each => [each.gap, each.over]), say('.as-right .ov-count'), drifts()], [[['−12%', true], ['+12%', true]], '2 項差 5% 以上', 2], '前提：現在有標、有提醒');
  one('#editTargets').click();
  assert.match(say('.as-limit'), /總覽也會提醒。打 0＝不提醒。/);
  for (const typed of ['', '-1', '100.1']) {
    type(one('#tLimit'), typed);
    assert.deepEqual([say('#tSum'), one('#saveT').disabled], ['「差多少就提醒我」要填 0 到 100。', true], typed || '空白不當成 0');
  }
  type(one('#tLimit'), 0);
  assert.deepEqual([say('#tSum'), one('#saveT').disabled], ['合計 100%', false]);
  one('#saveT').click(); await settle();
  assert.deepEqual(writes.map(each => [each.path, each.body]), [['/api/settings', { allocationDriftPct: 0 }]], '目標沒有動過就不送');
  assert.deepEqual([rows().map(each => [each.gap, each.over]), all('.as-right .ov-count').length, drifts()], [[['−12%', false], ['+12%', false]], 0, 0]);
  for (const each of rows()) assert.match(String(each.el.getAttribute('aria-label')), /差距 [+−]12%$/);
  one('#view [data-ov="check"]').click();
  assert.match(say('#modal-root .oi'), /^最多差 12%現在不提醒，也不標橘色。.*提醒「差多少就提醒我」是 0，所以不提醒。要改，按「設定目標」。/);
  assert.equal(all('#modal-root .oi-eq .good, #modal-root .oi-eq .warn').length, 0, '差多少不分好壞的顏色');
  one('#modal-root .x-close').click();
  one('#editTargets').click();
  assert.equal(one('#tLimit').value, '0', '再打開還是他打的 0');
  one('#modal-root .x-close').click();
});

test('門檻是 0：說明視窗的「最多差」跟旁邊那幾列對得起來，挑的是寫出來差最多的那一類；以前存進去的負數，整頁跟 0 畫得一樣', async () => {
  const book = (/** @type {number} */ allocationDriftPct) => ledger({ settings: { usdTwd: 30, allocationDriftPct }, accounts: [cash(504), { ...cash(300), id: 'x', name: '畫', type: 'other', class: '收藏' }], holdings: [stock(196)], assetTargets: goals({ 現金: 50, 收藏: 30.2, 股票: 19.8 }) });
  const open = () => { one('#view [data-ov="check"]').click(); const said = [say('#modal-root .oi-value'), say('#modal-root .oi-live')]; one('#modal-root .x-close').click(); return said; };
  await go(book(0));
  assert.deepEqual(rows().map(each => [each.name, each.gap]), [['股票', '+0.2%'], ['現金', '0%'], ['收藏', '−0.2%']], '前提：沒取整數的差最多的是現金，寫出來的不是');
  assert.deepEqual(open(), ['最多差 0.2%', '實際20%−目標19.8%＝差距+0.2%用差最多的「股票」來算。']);
  const page = one('#view').innerHTML;
  await go(book(-100));
  assert.equal(one('#view').innerHTML, page, '長條也照樣長');
  one('#editTargets').click();
  assert.deepEqual([one('#tLimit').value, say('#tSum'), one('#saveT').disabled], ['0', '合計 100%', false]);
  one('#modal-root .x-close').click();
});

test('設定目標：只改門檻就只存門檻，別的分頁剛存好的目標不會被這裡看到的舊目標蓋掉；門檻沒存成，不說目標存好了', async () => {
  await go(ledger({ accounts: [cash(100)], assetTargets: goals({ 現金: 60, 股票: 40 }) }));
  one('#editTargets').click();
  db.assetTargets = goals({ 現金: 70, 股票: 30 });
  type(one('#tLimit'), 0);
  broken.set('/api/settings', '櫃檯忙'); one('#toast-root').replaceChildren();
  one('#saveT').click(); await settle();
  assert.match(toasts(), /^「差多少就提醒我」沒有存成：櫃檯忙/);
  broken.clear();
  one('#saveT').click(); await settle();
  assert.deepEqual(writes.map(each => [each.path, each.body]), [['/api/settings', { allocationDriftPct: 0 }], ['/api/settings', { allocationDriftPct: 0 }]]);
  assert.deepEqual([db.assetTargets, row('現金').aim, row('股票').aim], [goals({ 現金: 70, 股票: 30 }), '70%', '30%']);
});

test('設定目標：目標沒有存成、或存好了卻沒收到回音，同一份再按一次還會送', async () => {
  const path = '/api/assetTargets/replace', put = (/** @type {string} */ name, /** @type {number} */ pct) => type(one(`#tRows [data-name="${name}"] [data-k="targetPct"]`), pct);
  for (const fail of [() => broken.set(path, '櫃檯忙'), () => lost.add(path)]) {
    await go(ledger({ accounts: [cash(100)], assetTargets: goals({ 現金: 60, 股票: 40 }) }));
    one('#editTargets').click();
    put('現金', 40); put('股票', 60);   // 兩類對調：只看數字的話像沒動過
    fail(); one('#saveT').click(); await settle();
    broken.clear();
    assert.deepEqual([all('#modal-root .modal').length, one('#saveT').disabled], [1, false], '視窗留著，可以再按一次');
    one('#saveT').click(); await settle();
    assert.deepEqual(writes.map(each => [each.path, each.body.targets]), [[path, goals({ 股票: 60, 現金: 40 })], [path, goals({ 股票: 60, 現金: 40 })]]);
    assert.equal(all('#modal-root .modal').length, 0);
  }
});

test('取整數之後也不會自相矛盾：寫「差 5%」的一定有標，沒標的一定寫不到 5%', () => {
  let seed = 20261221;
  const roll = (/** @type {number} */ n) => { seed = (seed * 48271) % 2147483647; return seed % n; };
  for (let run = 0; run < 2000; run++) {
    const values = [roll(5000), roll(500), roll(50), roll(5)], total = values.reduce((sum, each) => sum + each, 0) || 1, limit = roll(2) ? 1 + roll(80) / 10 : (1 + roll(90_000)) / 10_000;
    const { rows: list } = assetsModel({ total, rows: values.map((value, i) => { const actualPct = value / total * 100, targetPct = roll(1000) / 10; return { class: `第${i}類`, value, actualPct, targetPct, diff: actualPct - targetPct }; }) }, limit);
    for (const each of list) {
      const text = gapText(each, limit), shown = Math.abs(Number(text.replace('−', '-').replace('%', '')));
      assert.equal(shown >= limit, each.over, `門檻 ${limit}、差 ${each.diff}：寫成 ${text}`);
      assert.match(gapText({ ...each, over: false }, 0), /^(?:[+−]\d+(?:\.\d)?|0)%$/, '門檻是 0：沒有要跨過的那條線，不用多寫小數');
    }
  }
});

test('門檻填到幾位小數都照寫，差距寫到看得出在門檻的哪一邊；很小的目標不會寫成 0%', async () => {
  const told = (/** @type {number} */ diff, /** @type {number} */ limit) => gapText({ name: '', color: '', aim: 0, value: 1, actual: 50, target: 50, diff, over: Math.abs(diff) >= limit }, limit);
  assert.deepEqual([[.25, .25], [-.25, .25], [.2599, .255], [.29, .29], [-.2499, .25], [.0002, .0001], [3, 5]].map(([diff, limit]) => told(diff, limit)), ['+0.25%', '−0.25%', '+0.259%', '+0.29%', '0%', '+0.0002%', '0%']);
  assert.equal(told(.1 + .2, .3), '+0.3%', '算式的尾數不會跑出來');
  assert.equal(told(-.1234567890123, .1234567890123), '−0.1234567890123%');
  assert.equal(gapText({ name: '', color: '', aim: 0, value: 1, actual: 20, target: 12.25, diff: 7.75, over: true }, 5), '+7.7%', '目標寫 12.3%，差距就照 12.3% 減，一列看過去才對得起來');
  await go(ledger({ settings: { usdTwd: 30, allocationDriftPct: .25 }, accounts: [cash(94_750)], holdings: [stock(5_250)], assetTargets: goals({ 股票: 5, 現金: 94.96, 債券: .04 }) }));
  assert.deepEqual(rows().map(({ name, aim, gap, over }) => [name, aim, gap, over]), [['股票', '5%', '+0.25%', true], ['現金', '95%', '0%', false], ['債券', '<0.1%', '0%', false]]);
  assert.equal(say('.as-right .ov-count'), '1 項差 0.25% 以上');
  assert.match(row('股票').el.getAttribute('aria-label'), /差距 \+0\.25%，差 0\.25% 以上$/);
  assert.deepEqual(dimmed(), [[], []], '有設目標的不變灰');
  one('[data-side="target"]').click();
  assert.deepEqual(legend().at(-1), ['債券', '<0.1%']);
  one('#view [data-ov="check"]').click();
  assert.match(say('#modal-root .oi'), /1 項.*跟目標差 0\.25% 以上.*差 0\.25% 以上就標成橘色/);
  one('#modal-root .x-close').click();
});

test('類別不是字串（匯入的資料）也列得出裡面有什麼', async () => {
  const at = (/** @type {string} */ id, /** @type {any} */ cls, /** @type {number} */ balance, type = 'property') => ({ id, name: `${id}甲`, type, class: cls, balance });
  await go(ledger({ accounts: [at('數字', 7, 100_000, 'other'), at('陣列', ['房產'], 200_000, 'other'), at('字串', '房產', 300_000)] }));
  assert.deepEqual(legend().map(([name]) => name), ['房產', '7']);
  one('#view [data-ov="alloc"]').click();
  const row = (/** @type {string} */ name) => all('#modal-root [data-act="pick"]').find(each => words(each).startsWith(name));
  const inside = (/** @type {string} */ name) => { row(name).click(); const list = all('#modal-root .fd-detail .fd-line').map(each => words(each)); row(name).click(); return list; };
  assert.deepEqual(inside('房產'), ['字串甲30 萬', '陣列甲20 萬']);
  assert.deepEqual(inside('7'), ['數字甲10 萬']);
  one('#modal-root .x-close').click();
});

test('長條的方向跟寫出來的差距一致：加號往右、減號往左、0% 沒有長條', async () => {
  const book = (/** @type {number} */ a, /** @type {number} */ b, /** @type {number} */ c, /** @type {Record<string, number>} */ targets) => ledger({ accounts: [cash(b), { id: 'g', name: '金條', type: 'other', class: '黃金', balance: c }], holdings: [stock(a)], assetTargets: goals(targets) });
  /** @type {Set<string>} */ const seen = new Set();
  for (const next of [book(50_400, 49_600, 0, { 股票: 50.2, 現金: 49.8 }), book(50_300, 30_300, 19_400, { 股票: 50, 現金: 30, 黃金: 20 }), FULL()]) {
    await go(next);
    for (const { el, name, gap } of rows()) {
      const bar = el.querySelector('.as-track i').style, left = parseFloat(bar.left), width = parseFloat(bar.width), sign = gap === '0%' ? '0' : gap[0];
      seen.add(sign);
      assert.equal(width === 0 ? '0' : left < 50 ? '−' : '+', sign, `${name} 寫 ${gap}`);
    }
  }
  assert.deepEqual([...seen].sort(), ['+', '0', '−'], '三種都有走到');
});

/** 變灰的類別：左邊圖例、右邊一列一列。 */
const dimmed = () => [all('.as-legend .off').map(each => words(each.querySelector('span'))), rows().filter(each => each.el.classList.contains('off')).map(each => each.name)];

test('滑過去先看、點了固定、再點一次或按 Esc 放開；圓環跟右邊一起亮；背景重畫還停在那一類，離開再回來從頭', async () => {
  await go(FULL());
  const lit = () => [...new Set(all('.as-main button.on').map(each => Number(each.dataset.c)))], center = () => say('.ov-ring > div'), faded = () => all('.ov-ring circle.fade').length;
  const house = () => rows().findIndex(each => each.name === '房產'), total = center();
  assert.match(total, /^總資產.*萬元$/);
  row('房產').el.dispatchEvent(new MouseEvent('mouseenter'));
  assert.deepEqual([lit(), faded()], [[house()], all('.ov-ring circle[data-c]').length - 1]);
  assert.match(center(), /^房產51%約 50/);
  row('房產').el.dispatchEvent(new MouseEvent('mouseleave'));
  assert.deepEqual([lit(), faded(), center()], [[], 0, total]);
  one(`.as-legend [data-c="${house()}"]`).click();
  row('股票').el.dispatchEvent(new MouseEvent('mouseenter'));
  row('股票').el.dispatchEvent(new MouseEvent('mouseleave'));
  assert.deepEqual([lit(), row('房產').el.getAttribute('aria-pressed')], [[house()], 'true'], '看完別類回到固定的那一類');
  await app.router(); await settle();
  assert.match(center(), /^房產/);
  key(row('股票').el, 'Escape');
  assert.equal(center(), total);
  row('房產').el.click(); row('房產').el.click();
  assert.equal(center(), total);
  row('債券').el.click();
  assert.match(center(), /^債券—目前沒有/);
  await go(FULL());
  assert.equal(center(), total);
});

test('圓環可以換成看目標：圖例與中間的字跟著換，金額是總資產的那個百分比，不是試算只算有設目標的那一部分；沒設目標的不畫、名稱變灰，但兩邊列的類別一樣多', async () => {
  await go(FULL());
  const none = ['房產', '黃金', '<i>保單</i>', '收藏'], actual = legend();
  assert.deepEqual(dimmed(), [none, none]);
  one('[data-side="target"]').click();
  assert.deepEqual(legend(), [['股票', '30%'], ['現金', '20%'], ['債券', '10%'], ...none.map(name => [name, '0%'])]);
  assert.deepEqual(dimmed(), [none, none]);
  assert.equal(all('.ov-ring circle[data-c]').length, 3);
  assert.equal(document.activeElement, one('[data-side="target"]'), '焦點留在剛按的那一顆');
  row('股票').el.click();
  assert.equal(say('.ov-ring > div'), `股票30%約 ${app.wan(buildSummary(db).assets * .3)}`);
  row('房產').el.click();
  assert.match(say('.ov-ring > div'), /^房產0%沒有設目標/);
  one('#rebalBtn').click();
  assert.equal(row('股票').aim, app.wan((180_000 + 200_000) * 30 / 60), '試算只分有設目標的那幾類');
  one('[data-side="actual"]').click();
  assert.deepEqual(legend(), actual);
});

test('再平衡試算：右上的鈕切過去切回來，賣的跟買的一樣多；只買不賣照投入的錢分；打字時那一格不重畫；什麼都沒有寫進帳本', async () => {
  await go(ledger({ accounts: [cash(500_000)], holdings: [stock(500_000)], assetTargets: goals({ 股票: 60, 現金: 30, 債券: 10 }) }));
  assert.equal(say('#rebalBtn'), '再平衡試算');
  one('#rebalBtn').click();
  assert.deepEqual([say('#rebalBtn'), say('.as-right .ov-line [data-ov]')], ['回到配置檢查', '再平衡試算']);
  const told = () => rows().map(({ name, now, aim, gap }) => [name, now, aim, gap].map(each => each.replace(/\s/g, '')));
  assert.deepEqual(told(), [['股票', '50萬', '60萬', '+10萬'], ['現金', '50萬', '30萬', '−20萬'], ['債券', '—', '10萬', '+10萬']]);
  assert.deepEqual(rows().map(({ el }) => parseFloat(el.querySelector('.as-track i').style.left) < 50), [false, true, false], '要賣的往左長、要買的往右長');
  one('[data-way="buy"]').click();
  assert.equal(document.activeElement, one('#asCash'));
  assert.match(say('.as-note'), /先填這次要投入多少錢/);
  assert.deepEqual(rows().map(each => each.gap), ['—', '—', '—']);
  const box = one('#asCash');
  type(box, 20);
  assert.equal(one('#asCash'), box);
  assert.deepEqual(told().map(each => each[3]), ['+13萬', '不用動', '+7.1萬']);
  await app.router(); await settle();
  assert.deepEqual([one('#asCash').value, told().map(each => each[3])], ['20', ['+13萬', '不用動', '+7.1萬']], '開 App 的背景更新重畫整頁，填過的還在');
  type(one('#asCash'), -5);
  assert.deepEqual(rows().map(each => each.gap), ['—', '—', '—']);
  one('#asCash').dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, isComposing: true }));
  assert.equal(say('#rebalBtn'), '回到配置檢查', '輸入法還在選字，Esc 是給它的');
  key(one('#asCash'), 'Escape');
  assert.deepEqual([say('#rebalBtn'), rows()[0].gap], ['再平衡試算', '−10%']);
  assert.deepEqual(writes, []);
});

test('金額很小也照寫，不會說成不用動或 0.0 萬：不到一千元寫元；一元都不差才是不用動', async () => {
  const told = () => rows().map(({ el, name, now, aim, gap }) => [name, now, aim, gap, parseFloat(el.querySelector('.as-track i').style.width) > 0]);
  await go(ledger({ assetTargets: goals({ 股票: 50, 現金: 50 }) }));
  one('#rebalBtn').click();
  for (const [cash, each] of /** @type {[number, string][]} */ ([[.0002, '1 元'], [.05, '250 元'], [.0998, '499 元'], [.1, '500 元'], [.1998, '999 元'], [.2, '0.1 萬']])) {
    type(one('#asCash'), cash);
    assert.deepEqual(told(), ['股票', '現金'].map(name => [name, '—', each, `+${each}`, true]), `投入 ${cash} 萬`);
  }
  const even = (/** @type {Record<string, number>} */ targets) => ledger({ accounts: [cash(5000)], holdings: [stock(5000)], assetTargets: goals(targets) });
  const info = () => { one('[data-ov="plan"]').click(); const text = say('#modal-root .oi'); one('#modal-root .x-close').click(); return text; };
  await go(even({ 股票: 51, 現金: 49 }));
  one('#rebalBtn').click();
  assert.deepEqual(told().map(each => each.slice(3)), [['+100 元', true], ['−100 元', true]]);
  assert.match(row('現金').el.getAttribute('aria-label'), /−100 元$/);
  assert.match(info(), /^\+100元拿變動最多的「股票」來說，要回到目標大約要增加這麼多。 有買有賣/, '兩邊寫成萬都是 0.5 萬，就不列一條看起來不用增減的算式');
  for (const [half, tail] of [[5000, 0], [5000, .2], [105_000, -.4]]) {   // 最後一組：一邊寫成萬會進位、一邊不會
    await go(ledger({ accounts: [cash(half - tail)], holdings: [stock(half + tail)], assetTargets: goals({ 股票: 50, 現金: 50 }) }));
    one('#rebalBtn').click();
    assert.deepEqual(told().map(each => each.slice(3)), [['不用動', false], ['不用動', false]]);
    assert.match(info(), /^不用動每一類都剛好在目標上。 有買有賣/);
  }
  await go(ledger({ accounts: [cash(100_000)], assetTargets: goals({ 股票: 60, 現金: 40 }) }));
  one('#rebalBtn').click();
  assert.match(info(), /目標金額6\.0 萬−現在0 元＝要增減\+6\.0 萬/, '現在沒有的，算式裡寫 0 元');
  await go(even({ 股票: 60, 現金: 40 }));
  one('#rebalBtn').click();
  assert.match(info(), /^\+0\.1萬.*目標金額0\.6 萬−現在0\.5 萬＝要增減\+0\.1 萬/);
  await go(ledger({ accounts: [cash(99_700)], holdings: [stock(300)], assetTargets: goals({ 股票: .2, 現金: 99.8 }) }));
  row('股票').el.click();
  assert.equal(say('.ov-ring > div'), '股票<1%約 300 元');
  one('[data-side="target"]').click();
  assert.equal(say('.ov-ring > div'), '股票0.2%約 200 元');
  await go(ledger({ accounts: [cash(1000)], assetTargets: goals({ 股票: .04, 現金: 99.96 }) }));
  one('[data-side="target"]').click();
  row('股票').el.click();
  assert.equal(say('.ov-ring > div'), '股票<0.1%不到 1 元');
});

test('有設目標的類別都還沒有錢：沒有東西可以賣，直接問這次投入多少，不會說成都剛好在目標上', async () => {
  await go(ledger({ accounts: [{ id: 'h', name: '自住', type: 'property', class: '房產', balance: 5_000_000 }], assetTargets: goals({ 股票: 60, 現金: 40 }) }));
  one('#rebalBtn').click();
  assert.deepEqual([all('[data-way]').length, rows().map(each => each.gap)], [0, ['—', '—']]);
  type(one('#asCash'), 10);
  assert.deepEqual(rows().map(({ name, aim, gap }) => [name, aim, gap]), [['股票', '6.0 萬', '+6.0 萬'], ['現金', '4.0 萬', '+4.0 萬']]);
  one('[data-ov="plan"]').click();
  const text = say('#modal-root .oi');
  assert.match(text, /^還不能算有設目標的類別都還沒有資產，只能算新的錢怎麼分。/);
  assert.doesNotMatch(text, /剛好在目標上|不用動/);
  one('#modal-root .x-close').click();
});

test('試算說清楚哪些沒算進去：沒設目標的類別、目標加起來不是 100%', async () => {
  await go(FULL());
  one('#rebalBtn').click();
  assert.deepEqual(rows().map(each => each.name), ['股票', '現金', '債券']);
  const note = say('.as-note');
  for (const part of ['沒有設目標的不算進來：房產、黃金、<i>保單</i>、收藏。', '目標加起來是 60%，先照比例換算成 100%。', '不會下單', '沒有算稅和手續費']) assert.ok(note.includes(part), `${note} 要有「${part}」`);
  assert.equal(document.querySelector('.as-note i'), null);
  await go(ledger({ accounts: [cash(100_000)], assetTargets: goals({ 股票: 33.3, 現金: 33.3, 債券: 33.33 }) }));
  one('#rebalBtn').click();
  assert.match(say('.as-note'), /目標加起來是 99\.93%，/);
});

test('點得開的字都有說明：標題對、有內容、沒有 NaN；資料來源裡的連結會關窗再過去', async () => {
  await go(FULL());
  const open = (/** @type {string} */ name) => { one(`#view [data-ov="${name}"]`).click(); const text = [say('#modal-root h2'), say('#modal-root :is(.oi, .fd-screen)')]; assert.doesNotMatch(text[1], /NaN|undefined|Infinity/); assert.ok(!all('#modal-root :is(.oi, .fd-screen) :is(i, b)').some(each => words(each) === '保單' || words(each) === '自住'), '使用者打的字有跳脫'); return text; };
  const shut = () => { one('#modal-root .x-close').click(); assert.equal(all('#modal-root .modal').length, 0); };
  for (const [name, title, part] of [['assets', '總資產', ''], ['net', '淨資產', ''], ['debt', '總負債', ''], ['alloc', '資產分布', ''], ['check', '配置檢查', '差 5% 以上就標成橘色']]) {
    const [head, body] = open(name);
    assert.equal(head, title); assert.ok(body.includes(part), body);
    assert.equal(all('#modal-root a[href="#assets"]').length, 0, '已經在這一頁，不用再叫人過去');
    shut();
  }
  assert.match(open('check')[1], /4 項.*實際 ?51%.*目標 ?0%.*差距 ?\+51%.*用差最多的「房產」來算/);
  shut();
  one('#rebalBtn').click();
  assert.match(open('plan')[1], /只買不賣.*不會下單/);
  shut();
  assert.match(open('source')[1], /投資組合.*銀行帳戶.*這一頁/);
  const link = one('#modal-root a[href="#bank"]');
  link.click(); location.hash = '#bank';   // jsdom 點連結不會換網址
  await settle();
  assert.deepEqual([all('#modal-root .modal').length, say('#view h1')], [0, '銀行帳戶']);
});

test('資產分布的說明跟卡片同一種分法：類別、百分比、顏色都一樣，點了看得到那一類裡面有什麼；總資產也照這一頁的類別列', async () => {
  const other = (/** @type {string} */ id, /** @type {string} */ name, /** @type {number} */ balance) => ({ id, name: `${name}甲`, type: 'other', class: name, balance });
  await go(ledger({ accounts: [other('p', '保單', 24_700), other('q', 'a:b"<i>', 24_700)], holdings: [stock(50_500), { symbol: 'GLD', name: '黃金', currency: 'TWD', price: 100, quantity: 1, avgCost: 1 }] }));
  const card = legend(), colors = all('.as-legend button').map(colorOf);
  assert.deepEqual(card.map(([name]) => name), ['股票', '黃金', 'a:b"<i>', '保單'], '一樣多的照名稱排');
  one('#view [data-ov="alloc"]').click();
  const parts = () => all('#modal-root [data-act="pick"]');
  assert.deepEqual(parts().map(each => words(each.querySelector('span'))), card.map(([name]) => name));
  assert.deepEqual(parts().map(each => words(each.querySelector('b'))), card.map(([, text]) => text), '百分比跟卡片一樣（黃金不到 1% 也一樣寫）');
  const paint = document.createElement('i');
  assert.deepEqual(parts().map(each => each.querySelector('.fd-dot').style.background), colors.map(each => { paint.style.background = each; return paint.style.background; }));
  parts()[2].click();
  assert.match(say('#modal-root .fd-detail'), /^a:b"<i>明細 ?a:b"<i>甲/);
  assert.deepEqual(parts().map(each => each.getAttribute('aria-expanded')), ['false', 'false', 'true', 'false']);
  one('#modal-root .x-close').click();
  one('#view [data-ov="assets"]').click();
  assert.deepEqual(all('#modal-root .fd-source b').map(words), card.map(([name]) => name), '總資產也照這一頁自己打的類別列');
  one('#modal-root [data-go="alloc"]').click();
  assert.deepEqual([say('#modal-root h2'), say('#modal-root .fd-return')], ['資產分布', '返回'], '從總資產跳過去也叫資產分布；返回寫成字');
  one('#modal-root .x-close').click();
});

test('設定目標：加起來剛好 100% 才能存，哪裡不對就寫哪裡；自己的類別可以加；門檻有改才另外存；存完畫面跟著換', async () => {
  await go(FULL());
  one('#editTargets').click();
  const names = all('#tRows .as-t').map(each => each.dataset.name), cell = (/** @type {string} */ name) => all('#tRows .as-t')[names.indexOf(name)].querySelector('[data-k="targetPct"]');
  assert.deepEqual(names, ['股票', '現金', '債券', '房產', '黃金', '<i>保單</i>', '收藏'], '五類都在，不用自己打');
  const state = () => [say('#tSum'), one('#saveT').disabled];
  assert.deepEqual(state(), ['合計 60%，還差 40%', true]);
  type(cell('房產'), 50);
  assert.deepEqual(state(), ['合計 110%，多了 10%', true]);
  type(cell('房產'), -1);
  assert.deepEqual(state(), ['每一格要填 0 到 100。', true]);
  type(cell('房產'), 35.5);
  one('#addRow').click();
  const added = one('#tRows .as-t:last-child');
  type(added.querySelector('[data-k="targetPct"]'), 4.5);
  assert.deepEqual(state(), ['自己加的類別要有名稱。', true]);
  type(added.querySelector('[data-k="class"]'), ' 股票 ');
  assert.deepEqual(state(), ['有兩個同名的類別。', true]);
  type(added.querySelector('[data-k="class"]'), 'constructor<u>');
  assert.deepEqual(state(), ['合計 100%', false]);
  type(one('#tLimit'), 101);
  assert.deepEqual(state(), ['「差多少就提醒我」要填 0 到 100。', true]);
  key(one('#tLimit'), 'Enter'); await settle();
  assert.deepEqual(writes, [], '不能存的時候按 Enter 也不會送出去');
  type(one('#tLimit'), 5);
  one('#saveT').click(); await settle();
  assert.deepEqual(writes, [{ method: 'POST', path: '/api/assetTargets/replace', body: { targets: goals({ 股票: 30, 現金: 20, 債券: 10, 房產: 35.5, 'constructor<u>': 4.5 }) } }], '門檻沒動就不碰設定');
  assert.deepEqual([all('#modal-root .modal').length, row('房產').aim, row('constructor<u>').aim], [0, '35.5%', '4.5%']);
  one('#editTargets').click();
  type(one('#tLimit'), 11); key(one('#tLimit'), 'Enter'); await settle();
  assert.deepEqual(writes.slice(1).map(each => [each.path, each.body]), [['/api/settings', { allocationDriftPct: 11 }]], '目標沒動就不碰目標');
  assert.equal(say('.as-right .ov-count'), '2 項差 11% 以上');
});

test('設定目標：移除還有資產的，變成 0%、灰字留著；已經沒有資產的整列拿掉；五類可以再加回來，顏色還是原本的；存了才算數', async () => {
  await go(FULL());
  one('#editTargets').click();
  const line = (/** @type {string} */ name) => all('#tRows .as-t').find(each => (each.dataset.name ?? each.querySelector('[data-k="class"]').value) === name);
  const grey = () => all('#tRows .as-t.off').map(each => each.dataset.name), pct = (/** @type {string} */ name) => line(name).querySelector('[data-k="targetPct"]'), drop = (/** @type {string} */ name) => line(name).querySelector('[data-remove]').click();
  assert.deepEqual(grey(), ['房產', '黃金', '<i>保單</i>', '收藏'], '0% 的名稱是灰的');
  assert.match(say('.as-goal .oi-hint'), /會變灰色留著。$/, '沒有哪一類會併進別類，就不多講');
  drop('現金');
  assert.deepEqual([pct('現金').value, grey()[0], document.activeElement === pct('現金')], ['', '現金', true], '這一列還在，鍵盤留在這一列');
  drop('債券');
  assert.deepEqual([line('債券'), document.activeElement === pct('房產')], [undefined, true], '鍵盤接著走到下一列');
  assert.equal(say('#tSum'), '合計 30%，還差 70%');
  type(pct('房產'), 70);
  assert.ok(!grey().includes('房產'));

  one('#addRow').click();
  assert.deepEqual(all('#tNames option').map(each => each.value), ['債券'], '移除過的可以直接選');
  type(one('#tRows .as-t:last-child [data-k="class"]'), '債券');
  assert.equal(colorOf(line('債券')), String(ASSET_CLASSES.find(([name]) => name === '債券')?.[1]));
  drop('債券');
  assert.equal(all('#tRows .as-t').length, 6);
  assert.equal(document.activeElement, pct('收藏'), '拿掉最後一列，鍵盤回到上一列');
  assert.deepEqual([writes, db.assetTargets.length], [[], 3]);

  one('#saveT').click(); await settle();
  assert.deepEqual(writes[0].body.targets, goals({ 股票: 30, 房產: 70 }));
  assert.deepEqual([rows().map(each => each.name), dimmed()[1]], [['股票', '現金', '房產', '黃金', '<i>保單</i>', '收藏'], ['現金', '黃金', '<i>保單</i>', '收藏']]);
  one('#editTargets').click();
  assert.equal(line('債券'), undefined, '移除過、也沒有資產的，下次打開不會又冒出來');
});

test('設定目標：原本的類別名稱前後有空白，照原字存，不會跟資產拆成兩類；自己新打的才去掉空白', async () => {
  const odd = { id: 'o', name: '畫', type: 'other', class: ' 收藏 ', balance: 100_000 };
  await go(ledger({ accounts: [odd, { ...odd, id: 'p', class: '收藏' }, { ...odd, id: 'q', class: ' 玉 ' }], assetTargets: goals({ ' 收藏 ': 60, 收藏: 40 }) }));
  const before = rows().map(({ name, aim, gap }) => [name, aim, gap]), state = () => [say('#tSum'), one('#saveT').disabled];
  one('#editTargets').click();
  assert.deepEqual(state(), ['合計 100%', false], '帳本裡本來就有的兩類，不說成同名');
  one('#addRow').click();
  for (const name of ['收藏 ', '玉']) {
    type(one('#tRows .as-t:last-child [data-k="class"]'), name);
    assert.deepEqual(state(), ['有兩個同名的類別。', true], name);
  }
  type(one('#tRows .as-t:last-child [data-k="class"]'), ' 古董 ');
  one('#saveT').click(); await settle();
  assert.deepEqual(writes, [], '多出來的那一列沒有填百分比，目標等於沒有動');
  assert.deepEqual(rows().map(({ name, aim, gap }) => [name, aim, gap]), before);
  one('#editTargets').click(); one('#addRow').click();
  type(all('#tRows [data-k="targetPct"]')[0], 50);
  type(one('#tRows .as-t:last-child [data-k="class"]'), ' 古董 '); type(one('#tRows .as-t:last-child [data-k="targetPct"]'), 10);
  one('#saveT').click(); await settle();
  assert.deepEqual(writes.map(each => each.body.targets), [goals({ ' 收藏 ': 50, 收藏: 40, 古董: 10 })]);
});

test('自己打的「定存」平常算在現金裡：想分開看，在設定目標加回來、給它一個目標就自成一類；目標拿掉又算回現金', async () => {
  const at = (/** @type {string} */ id, /** @type {string} */ cls, /** @type {number} */ balance, type = 'cash') => ({ id, name: `${id}甲`, type, class: cls, balance });
  await go(ledger({ accounts: [at('a', '現金', 60_000), at('b', '定存', 30_000), at('c', '"><i>美元', 9_000), at('d', '定存', 5, 'loan'), at('e', ' 定存 ', 700), at('f', ' ', 300), at('g', '黃金質借', 5, 'loan')], assetTargets: goals({ 現金: 100 }) }));
  assert.deepEqual(rows().map(each => [each.name, each.now, each.gap]), [['現金', '100%', '0%']]);
  const now = () => all('#tRows .as-t').map(el => [el.dataset.name ?? el.querySelector('[data-k="class"]').value, words(el.querySelector('span')), el.classList.contains('off')]);
  one('#editTargets').click(); one('#addRow').click();
  assert.equal(say('.as-goal .oi-hint'), '灰色是 0%，不設目標。還有資產的類別移除後，會變灰色留著。有些自己打的類別不設目標，就不分開算：「定存」「"><i>美元」算進現金。');
  assert.equal(document.querySelector('.as-goal .oi-hint i'), null, '使用者打的字有跳脫');
  assert.deepEqual(all('#tNames option').map(each => each.value), ['股票', '債券', '房產', '黃金', '定存', '"><i>美元'], '五類之外，帳戶上打過的也可以直接選');
  type(one('#tRows [data-k="targetPct"]'), 70);
  assert.deepEqual(now(), [['現金', '現在 100%', false], ['', '', true]]);
  type(one('#tRows .as-t:last-child [data-k="class"]'), '定存');
  assert.deepEqual(now(), [['現金', '現在 100%', false], ['定存', '現在 —', true]], '還沒給目標，錢還算在現金裡');
  type(one('#tRows .as-t:last-child [data-k="targetPct"]'), 30);
  assert.deepEqual(now(), [['現金', '現在 69%', false], ['定存', '現在 31%', false]], '給了目標，兩邊的「現在」馬上跟著換');
  one('#saveT').click(); await settle();
  assert.deepEqual(rows().map(each => [each.name, each.now, each.aim]), [['現金', '69%', '70%'], ['定存', '31%', '30%']]);
  one('#editTargets').click();
  type(one('#tRows .as-t[data-name="現金"] [data-k="targetPct"]'), 100);
  assert.deepEqual(now(), [['現金', '現在 69%', false], ['定存', '現在 31%', false]]);
  one('#tRows .as-t[data-name="定存"] [data-remove]').click();
  assert.deepEqual(now(), [['現金', '現在 100%', false]], '沒有自己的錢了，整列拿掉；現金變多看得到');
  one('#addRow').click();
  assert.ok(all('#tNames option').some(each => each.value === '定存'), '拿掉的可以再選回來');
  one('#tRows .as-t:last-child [data-remove]').click();
  one('#saveT').click(); await settle();
  assert.deepEqual([writes.at(-1)?.body.targets, rows().map(each => [each.name, each.now])], [goals({ 現金: 100 }), [['現金', '100%']]]);
});

test('設定目標：存款全都自己打「定存」、又有設目標時，現金那一列也列出來、移除不掉，定存拿掉目標之後錢才有地方去；同一個字也用在別的資產上，那一列就留著', async () => {
  const at = (/** @type {string} */ id, /** @type {string} */ kindOf, /** @type {string} */ cls, /** @type {number} */ balance) => ({ id, name: `${id}甲`, type: kindOf, class: cls, balance });
  await go(ledger({ accounts: [at('a', 'cash', '定存', 30_000), at('b', 'cash', '備用', 40_000), at('c', 'other', '備用', 20_000), at('d', 'property', '車位', 10_000), at('e', 'property', '店面', 0), at('f', 'cash', '黃金存摺', 0)], assetTargets: goals({ 定存: 50, 備用: 50 }) }));
  assert.deepEqual(rows().map(each => [each.name, each.now]), [['房產', '10%'], ['備用', '60%'], ['定存', '30%']]);
  one('#editTargets').click();
  const line = (/** @type {string} */ name) => one(`#tRows .as-t[data-name="${name}"]`), now = () => all('#tRows .as-t').map(el => `${el.dataset.name} ${words(el.querySelector('span'))}`);
  assert.deepEqual(now(), ['現金 現在 —', '房產 現在 10%', '備用 現在 60%', '定存 現在 30%'], '黃金沒有目標，存摺裡也沒有錢，不會自己再列出來');
  assert.match(say('.as-goal .oi-hint'), /就不分開算：「定存」算進現金，「車位」算進房產。$/, '「備用」不設目標，也還有自己的一列；0 元的「店面」「黃金存摺」沒有錢可以算進哪裡');
  type(line('現金').querySelector('[data-k="targetPct"]'), 5);
  line('現金').querySelector('[data-remove]').click();
  assert.deepEqual([now()[0], line('現金').classList.contains('off')], ['現金 現在 —', true], '按移除只清掉目標，這一列還在');
  line('定存').querySelector('[data-remove]').click();
  assert.deepEqual(now(), ['現金 現在 30%', '房產 現在 10%', '備用 現在 60%']);
  line('備用').querySelector('[data-remove]').click();
  assert.deepEqual(now(), ['現金 現在 70%', '房產 現在 10%', '備用 現在 20%'], '存款的那 4 萬算回現金，別的資產那 2 萬還是備用');
  type(line('現金').querySelector('[data-k="targetPct"]'), 100);
  one('#saveT').click(); await settle();
  assert.deepEqual(rows().map(each => [each.name, each.now, each.aim]), [['現金', '70%', '100%'], ['房產', '10%', '0%'], ['備用', '20%', '0%']]);
  await go(ledger({ accounts: [at('h', 'property', '現金', 10_000), at('p', 'other', ' 字畫 ', 10_000), at('s', 'investment', '股票', 80_000)], assetTargets: goals({ 股票: 100 }) }));
  one('#editTargets').click();
  assert.deepEqual([now(), say('.as-goal .oi-hint')], [['股票 現在 80%', '房產 現在 10%', ' 字畫  現在 10%'], '灰色是 0%，不設目標。還有資產的類別移除後，會變灰色留著。'], '只有房子寫著「現金」：不能說現金算進房產；「字畫」只是前後多了空白，沒有算進別類');
});

test('設定目標：拿掉目標以後，錢算回帳戶上原本打的字；窗上沒有那個字（只差前後的空白），就補一列灰的寫現在多少。目標填回去，那一列就收掉；在那一列按移除，錢還在的清掉目標留著，錢不在那裡的一次就收掉', async () => {
  const book = () => ledger({ accounts: [{ id: 'p', name: '畫', type: 'other', class: ' 收藏 ', balance: 60_000 }, cash(40_000)], assetTargets: goals({ 收藏: 60, 現金: 40 }) });
  const line = (/** @type {string} */ name) => one(`#tRows .as-t[data-name="${name}"]`), cell = (/** @type {string} */ name) => line(name).querySelector('[data-k="targetPct"]');
  const now = () => all('#tRows .as-t').map(el => [el.dataset.name, words(el.querySelector('span')), el.classList.contains('off')]), rest = [['現金', '現在 40%', false]];
  await go(book());
  one('#editTargets').click();
  assert.deepEqual(now(), [...rest, ['收藏', '現在 60%', false]], '錢在「收藏」那裡，不先列出另一個看起來同名的');
  type(cell('收藏'), '');
  assert.deepEqual(now(), [...rest, ['收藏', '現在 —', true], [' 收藏 ', '現在 60%', true]], '清空');
  type(cell('收藏'), 60);
  assert.deepEqual(now(), [...rest, ['收藏', '現在 60%', false]], '填回去');
  line('收藏').querySelector('[data-remove]').click();
  const gone = [...rest, [' 收藏 ', '現在 60%', true]];
  assert.deepEqual(now(), gone, '按移除');
  const kept = line(' 收藏 ');
  type(cell('現金'), 41);
  assert.equal(line(' 收藏 '), kept, '別列打字的時候不重畫');
  type(cell('現金'), 40); type(cell(' 收藏 '), 7);
  assert.deepEqual([now()[1][2], say('#tSum')], [false, '合計 47%，還差 53%'], '補的那一列也填得進目標');
  line(' 收藏 ').querySelector('[data-remove]').click();
  assert.deepEqual([now(), cell(' 收藏 ').value], [gone, '']);
  type(cell('現金'), 100);
  one('#saveT').click(); await settle();
  assert.deepEqual([writes.at(-1)?.body.targets, rows().map(each => [each.name, each.now])], [goals({ 現金: 100 }), [['現金', '40%'], ['收藏', '60%']]], '存好之後，跟窗上寫的一樣');
  await go(book());
  one('#editTargets').click();
  type(cell('收藏'), 0);
  type(cell(' 收藏 '), 10); type(cell('收藏'), 50);
  const both = () => now().slice(1).map(each => each.slice(0, 2)), two = [['收藏', '現在 —'], [' 收藏 ', '現在 60%']];
  assert.deepEqual(both(), two, '補的那一列有填目標，錢就在那裡');
  const away = [['收藏', '現在 60%'], [' 收藏 ', '現在 —']];
  type(cell(' 收藏 '), -5);
  assert.deepEqual([both(), say('#tSum')], [away, '每一格要填 0 到 100。'], '填錯的不收掉，才看得到錯在哪');
  cell(' 收藏 ').focus();
  type(cell(' 收藏 '), '');
  assert.deepEqual(both(), away, '刪掉數字要重打，那一列還在');
  cell('收藏').focus();
  type(cell('收藏'), 60);
  assert.deepEqual(both(), away.slice(0, 1), '去打別的了，才收掉');
  type(cell('收藏'), 0); type(cell(' 收藏 '), 10); type(cell('收藏'), 50);
  cell(' 收藏 ').focus();
  line(' 收藏 ').querySelector('[data-remove]').click();
  assert.deepEqual([both(), /** @type {any} */ (document.activeElement).closest('.as-t')?.dataset.name], [[['收藏', '現在 60%']], '收藏'], '錢算在有目標的那一列，按移除就收掉，游標到別列');
  type(cell('收藏'), 0);
  Object.defineProperty(cell(' 收藏 '), 'validity', { configurable: true, value: { badInput: true } });   // 真瀏覽器打「1-」這種不成數字的字：value 是空的
  type(cell('收藏'), 60);
  assert.deepEqual([both(), say('#tSum')], [away, '每一格要填 0 到 100。'], '打成不是數字的也不收掉');
});

test('一樣多的類別照名稱排，加起來的尾數不同也算一樣多', () => {
  const at = (/** @type {string} */ id, /** @type {string} */ cls, /** @type {number} */ balance) => ({ id, name: id, type: 'other', class: cls, balance }), one = at('a', '收藏', 300_000.3), two = [at('b', '車位', 100_000.1), at('c', '車位', 200_000.2)];
  assert.ok(two[0].balance + two[1].balance > one.balance);
  for (const accounts of [[one, ...two], [...two, one]]) assert.deepEqual(assetsModel(buildSummary(ledger({ accounts })).allocation, 5).rows.map(row => row.name), ['收藏', '車位']);
  const { allocation } = buildSummary(ledger({ accounts: [one, ...two.map(each => ({ ...each, type: 'property' }))] }));
  assert.deepEqual(afterSaving(assetsModel(allocation, 5), allocation.accounts, goals({ 車位: 100 })).rows.map(({ name, value, actual }) => [name, value, actual]), [['收藏', 300_000.3, 50], ['車位', 300_000.3, 50]], '設定目標的視窗把錢搬過去之後也一樣；搬空的房產不留著');
});

test('設定目標的視窗把錢搬過去，搬空的那一類剛好是 0：幾十億元的外幣也不會剩一點點、當成還有錢', () => {
  const accounts = [127_296_259.29, 70_398_995.93].map((balance, i) => ({ id: `a${i}`, name: `甲${i}`, type: 'cash', class: '定存', currency: 'USD', balance })), { allocation } = buildSummary(ledger({ settings: { usdTwd: 31.1943 }, accounts, assetTargets: goals({ 定存: 100 }) }));
  const six = (/** @type {number} */ n) => Math.round(n * 1e6) / 1e6, [first, second] = allocation.accounts.map(each => each.value);
  assert.notEqual(six(six(allocation.total - first) - second), 0, '前提：每減一次取一次六位，會剩一點點');
  assert.deepEqual(afterSaving(assetsModel(allocation, 5), allocation.accounts, goals({ 現金: 100 })).rows.map(({ name, value }) => [name, value]), [['現金', 6_166_965_099.909246]]);
  const big = [8_700_000_000.00007, 70_000_000.000068, 6_999_999.999862];   // 合計超過 85 億元：加減一筆就換回一般的數字，第六位小數會掉
  assert.ok(big.reduce((sum, value) => addUp([sum, value]), 0) < 8_777_000_000, '前提：一筆一筆加會少一點點');
  for (const order of [[0, 1, 2], [0, 2, 1], [1, 0, 2], [1, 2, 0], [2, 0, 1], [2, 1, 0]]) {
    const { allocation: book } = buildSummary(ledger({ accounts: order.map(i => ({ id: `b${i}`, name: `乙${i}`, type: 'cash', class: '定存', balance: big[i] })), assetTargets: goals({ 定存: 100 }) }));
    assert.deepEqual(afterSaving(assetsModel(book, 5), book.accounts, goals({ 現金: 100 })).rows.map(({ name, value }) => [name, value]), [['現金', 8_777_000_000]], `先後 ${order}`);
  }
});

test('設定目標視窗裡的「現在」就是存好之後這一頁的數字：帳戶怎麼打、金額一樣多、原本與新的目標怎麼配都一樣', () => {
  let seed = 20261229, moved = 0;
  const roll = (/** @type {number} */ n) => { seed = (seed * 48271) % 2147483647; return seed % n; };
  const SAID = ['現金', ' 現金 ', '股票', ' 黃金', '定存', ' 定存 ', '美元', '車位', '黃金存摺', '收藏', ' 收藏 ', '', undefined], TYPES = ['cash', 'property', 'other', undefined, 'loan'], NAMES = ['現金', ' 現金 ', '股票', '房產', '黃金', ' 黃金', '定存', ' 定存 ', '美元', '車位', '黃金存摺', '收藏', ' 收藏 ', '沒有錢的'];
  const some = () => NAMES.filter(() => !roll(3)).map(name => ({ class: name, targetPct: 1 + roll(50) })), seen = (/** @type {import('../public/modules/assets-cards.js').Model} */ model) => model.rows.map(({ name, value, actual, target, over }) => [name, Math.round(value), actual, target, over]).sort();
  for (let run = 0; run < 2000; run++) {
    const accounts = Array.from({ length: 1 + roll(6) }, (_, i) => ({ id: `a${i}`, name: `甲${i}`, type: TYPES[roll(TYPES.length)], class: SAID[roll(SAID.length)], currency: roll(3) ? 'TWD' : 'USD', balance: roll(2) ? 100_000 * roll(4) : roll(900_000) / 7 })), before = some();
    if (before.length && !roll(4)) before.push({ ...before[roll(before.length)], targetPct: roll(2) && roll(50) });   // 手改過的備份：同名的目標有兩筆
    const book = ledger({ settings: { usdTwd: roll(2) ? 31.973 : 30, allocationDriftPct: 5 }, accounts, assetTargets: before }), { allocation } = buildSummary(book), model = assetsModel(allocation, 5);
    // 視窗給得出來的目標：原本就在的那幾列照原字；新打的會去掉空白，跟留著的一列只差空白就不讓人加
    const stay = afterSaving(model, allocation.accounts, []).rows.map(row => row.name), next = some().filter(({ class: name }) => name === name.trim() ? !stay.some(each => each !== name && each.trim() === name) : model.rows.some(row => row.name === name));
    const saved = assetsModel(buildSummary({ ...book, assetTargets: next }).allocation, 5);
    assert.deepEqual(seen(afterSaving(model, allocation.accounts, next)), seen(saved), JSON.stringify([accounts, book.assetTargets, next]));
    if (String(seen(model).map(each => each.slice(0, 3))) !== String(seen(saved).map(each => each.slice(0, 3)))) moved++;
  }
  assert.ok(moved > 500, `錢真的有在類別之間搬的要夠多（${moved}）`);
});

test('設定目標：不到 1% 的類別，視窗寫的跟圖例一樣是「<1%」', async () => {
  await go(ledger({ accounts: [cash(1_000_000), { id: 'g', name: '金飾', type: 'other', class: '黃金', balance: 5_000 }, { id: 'z', name: '零錢', type: 'other', class: '零錢', balance: .005 }], assetTargets: goals({ 現金: 100 }) }));
  assert.deepEqual(legend(), [['現金', '100%'], ['黃金', '<1%'], ['零錢', '<1%']]);
  one('#editTargets').click();
  assert.deepEqual(all('#tRows .as-t').map(el => [el.dataset.name, words(el.querySelector('span'))]), [['現金', '現在 100%'], ['黃金', '現在 <1%'], ['零錢', '現在 <1%']]);
});

test('設定目標：差一點點不到 100%，寫得出差多少，不會寫成還差 0% 卻不能存', async () => {
  await go(ledger({ accounts: [cash(100)], assetTargets: goals({ 股票: 33.33, 現金: 33.33, 債券: 33.33 }) }));
  one('#editTargets').click();
  const state = () => [say('#tSum'), one('#saveT').disabled], first = all('#tRows [data-k="targetPct"]')[0];
  assert.deepEqual(state(), ['合計 99.99%，還差 0.01%', true]);
  type(first, 33.35);
  assert.deepEqual(state(), ['合計 100.01%，多了 0.01%', true]);
  type(first, 33.334);
  assert.deepEqual(state(), ['合計 99.994%，還差 0.006%', true]);
  type(first, 33.337);
  assert.deepEqual(state(), ['合計 100%', false]);
});

test('設定目標：輸入法還在選字時按 Enter 不會送出；選完再按才會', async () => {
  await go(ledger({ accounts: [cash(100)], assetTargets: goals({ 現金: 100 }) }));
  one('#editTargets').click(); one('#addRow').click();
  const box = one('#tRows .as-t:last-child [data-k="class"]');
  type(one('#tLimit'), 7); type(box, 'ㄅㄠ');
  for (const init of [{ isComposing: true }, { keyCode: 229 }]) box.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, ...init }));
  await settle();
  assert.deepEqual([writes, all('#modal-root .modal').length], [[], 1]);
  key(box, 'Enter'); await settle();
  assert.equal(writes.length, 1);
});

test('設定目標：打成不是數字的要說出來，不會當成 0% 存掉；帳本裡沒有名稱的目標打得開、移除得掉', async () => {
  await go(ledger({ accounts: [cash(100)], assetTargets: goals({ 現金: 100, 股票: 20 }) }));
  one('#editTargets').click();
  const state = () => [say('#tSum'), one('#saveT').disabled], cell = () => all('#tRows [data-k="targetPct"]')[0];
  Object.defineProperty(cell(), 'validity', { configurable: true, value: { badInput: true } });   // 真瀏覽器打「10..5」：value 是空的，只有這裡看得出來
  type(cell(), '');
  assert.deepEqual(state(), ['每一格要填 0 到 100。', true]);
  one('[data-cancel]').click();
  await go(ledger({ accounts: [cash(100)], assetTargets: goals({ '': 10, 現金: 90 }) }));
  one('#editTargets').click();
  assert.deepEqual([all('#tRows .as-t > b').map(words), state()], [['現金', '（沒有名稱）'], ['有一個類別沒有名稱，請移除它。', true]]);
  one('#tRows .as-t:last-child [data-remove]').click();
  assert.deepEqual(state(), ['合計 90%，還差 10%', true]);
  type(cell(), 100);
  one('#saveT').click(); await settle();
  assert.deepEqual(writes[0].body.targets, goals({ 現金: 100 }));
});

test('設定目標：帳本裡不合法的舊目標（沒有名稱、名稱不是文字、負的），移除或清空以後按儲存，真的從帳本拿掉，剩下的跟原本一樣也要送；窗上沒有列出來的也是', async () => {
  const notText = [{ class: JSON.parse('{"toString":null}'), targetPct: 10 }];   // 備份還原得進來，程式一把它當文字用就丟例外
  for (const [before, bad, left] of /** @type {[any[], string | null, Record<string, number>][]} */ ([
    [goals({ '': 100 }), '', {}], [goals({ '': 10, 現金: 100 }), '', { 現金: 100 }], [notText.concat(goals({ 現金: 100 })), '', { 現金: 100 }], [goals({ 現金: 100, 股票: -10 }), '股票', { 現金: 100 }], [goals({ 現金: 100, 收藏: -10 }), null, { 現金: 100 }],
  ])) {
    await go(ledger({ accounts: [cash(100)], holdings: [stock(100)], assetTargets: before }));
    one('#editTargets').click();
    const line = all('#tRows .as-t').find(each => each.dataset.name === bad);
    assert.deepEqual([Boolean(line), one('#saveT').disabled], [bad !== null, bad !== null], '前提：列出來了就不能存；負的、那一類又沒有資產，窗上沒有它');
    line?.querySelector('[data-remove]').click();
    assert.equal(one('#saveT').disabled, false, say('#tSum'));
    one('#saveT').click(); await settle();
    assert.deepEqual([writes.map(each => each.path), db.assetTargets], [['/api/assetTargets/replace'], goals(left)], JSON.stringify(before));
  }
});

test('這一頁與它開的視窗都不放圖示', async () => {
  await go(FULL());
  one('#rebalBtn').click();
  const icons = () => all('#view svg.ic, #modal-root svg.ic').length;
  assert.equal(icons(), 0);
  for (const name of ['assets', 'net', 'debt', 'alloc', 'plan', 'source']) {
    one(`#view [data-ov="${name}"]`).click();
    assert.deepEqual([icons(), all('#modal-root :is(.oi, .fd-screen)').length, all('#modal-root .fd-glyph').length], [0, 1, 0], name);
    one('#modal-root .x-close').click();
  }
  one('#editTargets').click();
  assert.equal(icons(), 0);
});

// 圖示是拿掉的、不是藏起來：格子的欄數沒跟著少，金額會被排進中間那一格、貼在名稱旁邊、上下對不齊。
// jsdom 不排版、量不到位置，所以量「欄數＝那一列實際有幾格東西」：對得上，金額才落在最後那一條靠右的軌道
test('不放圖示的視窗，一列一列的金額還是排在最右邊：格子的欄數跟那一列實際有的東西一樣多', async () => {
  await go(FULL());
  one('#rebalBtn').click();   // 試算那一面才有「試算」那個入口
  const style = Object.assign(document.createElement('style'), { textContent: readFileSync(new URL('../public/overview-dialogs.css', import.meta.url), 'utf8') });
  document.head.append(style);
  try {
    const amounts = new Set();
    const check = (/** @type {string} */ where) => {
      for (const row of all('#modal-root .fd-source')) {
        const tracks = globalThis.getComputedStyle(row).gridTemplateColumns.trim().split(/\s+/);
        assert.equal(tracks.length, row.children.length, `${where}：「${row.textContent.trim().slice(0, 12)}」那一列有 ${row.children.length} 格東西，卻排了 ${tracks.length} 條軌道（${tracks.join(' ')}）`);
        if (row.lastElementChild?.tagName === 'STRONG') amounts.add(where);
      }
    };
    for (const name of ['assets', 'net', 'debt', 'alloc', 'plan', 'source']) {
      one(`#view [data-ov="${name}"]`).click();
      check(name);
      for (const to of all('#modal-root [data-act="go"]').map(each => each.dataset.go)) {
        one(`#modal-root [data-act="go"][data-go="${to}"]`).click();
        check(`${name} → ${to}`);
        one('#modal-root [data-act="back"]').click();
      }
      one('#modal-root .x-close').click();
    }
    assert.ok(amounts.has('assets') && amounts.has('debt'), `前提：總資產與總負債那兩個視窗都要有帶金額的列（有的：${[...amounts].join('、')}）`);
    // 只有一筆負債時，那一列只寫名稱、不重複金額（金額已經是上面的大字），只剩一格東西
    await go(ledger({ accounts: [cash(200_000), { id: 'a5', name: '房貸', type: 'liability', class: '房貸', balance: 300_000 }] }));
    one('#view [data-ov="debt"]').click();
    assert.equal(all('#modal-root .fd-source-quiet').length, 1, '前提：只有一筆負債時是只寫名稱的那一種列');
    check('debt（一筆）');
    one('#modal-root .x-close').click();
  } finally { style.remove(); }
});

test('設定目標：全部清掉＝不設目標；目標存好、門檻沒存成要照實說，再按一次會補上', async () => {
  await go(FULL());
  broken.set('/api/settings', '櫃檯忙');
  one('#editTargets').click();
  for (const each of all('#tRows [data-k="targetPct"]')) type(each, '');
  assert.deepEqual([say('#tSum'), one('#saveT').disabled], ['合計 0%，存了就是不設目標', false]);
  type(one('#tLimit'), 8);
  one('#saveT').click(); await settle();
  assert.match(toasts(), /目標存好了，但「差多少就提醒我」沒有存成：櫃檯忙/);
  assert.deepEqual([all('#modal-root .modal').length, one('#saveT').disabled, one('#tLimit').value], [1, false, '8'], '視窗留著，可以再按一次');
  assert.match(say('.as-right'), /還沒有設定目標/);
  broken.clear();
  one('#saveT').click(); await settle();
  assert.deepEqual([all('#modal-root .modal').length, db.settings.allocationDriftPct, db.assetTargets], [0, 8, []]);
  assert.deepEqual(writes.map(each => each.path), ['/api/assetTargets/replace', '/api/settings', '/api/settings'], '存好的目標不用再送一次');
  assert.equal(all('#rebalBtn').length, 0, '沒有目標就沒有東西可以試算');
  one('[data-goal]').click();
  assert.deepEqual([say('#tSum'), one('#saveT').disabled], ['合計 0%，還差 100%', true], '本來就沒有，不能再存一次沒有');
});

test('卡片上的按鍵：只有 Esc 會放開點住的那一類；沒點住、也不在試算時，Esc 不會打開試算', async () => {
  await go(FULL());
  row('股票').el.click();
  for (const name of ['Tab', 'a', 'Enter']) key(row('股票').el, name);
  assert.equal(row('股票').el.getAttribute('aria-pressed'), 'true', '別的鍵不放開');
  key(row('股票').el, 'Escape');
  assert.equal(row('股票').el.getAttribute('aria-pressed'), 'false');
  key(row('股票').el, 'Escape');
  assert.deepEqual([say('#rebalBtn'), all('#asPlan').length], ['再平衡試算', 0]);
});

test('在試算時把目標全部拿掉：右邊回到還沒設目標的樣子，不會留下一個空的試算', async () => {
  await go(FULL());
  one('#rebalBtn').click();
  assert.equal(all('#asPlan').length, 1);
  one('#editTargets').click();
  for (const each of all('#tRows [data-k="targetPct"]')) type(each, '');
  one('#saveT').click(); await settle();
  assert.deepEqual(writes.map(each => [each.path, each.body.targets]), [['/api/assetTargets/replace', []]]);
  assert.deepEqual([all('#asPlan').length, say('.as-right .as-start p')], [0, '還沒有設定目標。設好之後，這裡會告訴你哪一類太多、哪一類太少。']);
});

test('新增帳戶：把「算在哪一類」清空再換種類，會照種類補上；自己打的不會被換掉', async () => {
  await go(FULL());
  one('#addAcc').click();
  const field = (/** @type {string} */ name) => one(`#f_${name}`);
  const pick = (/** @type {string} */ value) => { field('type').value = value; field('type').dispatchEvent(new Event('change', { bubbles: true })); };
  type(field('class'), '');
  pick('investment');
  assert.equal(field('class').value, '股票');
  type(field('class'), '收藏');
  pick('property');
  assert.equal(field('class').value, '收藏');
  one('#modal-root .x-close').click();
});

/** 帳戶視窗裡的一格；換種類；按儲存。 */
const field = (/** @type {string} */ name) => one(`#modal-root #f_${name}`);
const kind = (/** @type {string} */ value) => { field('type').value = value; field('type').dispatchEvent(new Event('change', { bubbles: true })); return field('class').value; };
const store = async () => { one('#modal-root form').dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })); await settle(); };
const bank = async () => { location.hash = '#bank'; await settle(); };

test('新增銀行帳戶：兩個入口打開都先填好「現金」；類別不動就存，資產配置頁還是只有現金一類、沒有偏離', async () => {
  for (const [accounts, button] of /** @type {[any[], string][]} */ ([[[cash(80_000)], '#addBankAcc'], [[], '#addBankAccEmpty']])) {
    await go(ledger({ accounts, assetTargets: goals({ 現金: 100 }) }));
    await bank();
    one(button).click();
    assert.deepEqual([field('type').value, field('class').value], ['cash', '現金'], button);
    type(field('name'), '乙銀行'); type(field('balance'), 20_000);
    await store();
    assert.deepEqual(writes.map(({ method, path, body }) => [method, path, body.name, body.type, body.class, body.balance]), [['POST', '/api/accounts', '乙銀行', 'cash', '現金', 20_000]], button);
    location.hash = '#assets'; await settle();
    assert.deepEqual([legend(), rows().map(each => [each.name, each.now, each.gap]), say('.as-right .ov-count')], [[['現金', '100%']], [['現金', '100%', '0%']], '都差不到 5%'], button);
  }
});

test('銀行帳戶的視窗提醒黃金存摺要改成黃金：新增、編輯都看得到', async () => {
  await go(ledger({ accounts: [cash(80_000)] }));
  await bank();
  for (const open of ['#addBankAcc', '[data-edit="a1"]']) {
    one(open).click();
    const box = field('class').parentElement;
    assert.deepEqual([words(box.querySelector('label')), words(box).endsWith('黃金存摺請改成「黃金」，才不會算成能花的現金。')], ['資產類別', true], `${open}：總覽的現金餘額說明叫人改「資產類別」，這一格就要叫這個名字`);
    one('#modal-root .x-close').click();
  }
});

test('資產配置頁的帳戶視窗提醒家裡的現金要填現金：新增、編輯都看得到；照著填，現金餘額就多了那一筆', async () => {
  await go(ledger({ accounts: [cash(80_000), { id: 'm', name: '花瓶', type: 'other', class: '收藏', balance: 500 }] }));
  for (const open of ['[data-edit="m"]', '#addAcc']) {
    one(open).click();
    const box = field('class').parentElement;
    assert.deepEqual([words(box.querySelector('label')), words(box).endsWith('家裡的現金請填「現金」，才會算進現金餘額。')], ['算在哪一類資產', true], open);
    if (open !== '#addAcc') one('#modal-root .x-close').click();
  }
  type(field('name'), '家裡的現金'); kind('other'); type(field('class'), '現金'); type(field('balance'), 20_000);
  await store();
  assert.equal(cashOnHand(db).total, 100_000);
});

test('資產配置頁的帳戶視窗：種類先填好的是房產，照提示把類別打成「現金」，離開那一格種類就換成「其他資產」，存好算進現金餘額。打到一半不換；別的字、別的種類不換；換了還可以自己選回房產；類別又改成別的字，種類就換回房產，他自己選過的不動', async () => {
  const leave = () => field('class').dispatchEvent(new Event('change', { bubbles: true })), at = () => [field('type').value, field('class').value];
  for (const said of ['現金', ' 現金　']) {
    await go(ledger({ accounts: [cash(80_000)] }));
    one('#addAcc').click();
    type(field('name'), '家裡的現金'); type(field('class'), said);
    assert.deepEqual(at(), ['property', said], '還在打');
    leave();
    assert.deepEqual(at(), ['other', said], '打完');
    type(field('balance'), 20_000);
    await store();
    assert.deepEqual([sent(), cashOnHand(db).total, db.accounts.at(-1).type], [[['POST', '/api/accounts', 'other', said, 20_000]], 100_000, 'other']);
  }
  one('#addAcc').click();
  for (const [kindOf, said] of [['property', '現金存摺'], ['property', '車位'], ['investment', '現金'], ['insurance-cv', '現金']]) {
    kind(kindOf); type(field('class'), said); leave();
    assert.deepEqual(at(), [kindOf, said]);
  }
  kind('property'); type(field('class'), '現金'); leave(); kind('property');
  assert.deepEqual(at(), ['property', '現金'], '自己選回房產，照他的');
  for (const next of ['車位', '現金存摺', '']) {
    kind('investment'); kind('property'); type(field('class'), '現金'); leave(); type(field('class'), ' 現金'); leave();
    assert.deepEqual(at(), ['other', ' 現金'], '只多一個空白，還是現金');
    type(field('class'), next);
    assert.deepEqual(at(), ['other', next], '還在打');
    leave();
    assert.deepEqual(at(), ['property', next], `又改成「${next}」`);
  }
  type(field('class'), '現金'); leave(); kind('investment'); type(field('class'), '車位'); leave();
  assert.deepEqual(at(), ['investment', '車位'], '種類是他自己選的');
  shut();
  await edit(old('property', '房產'));
  type(field('class'), '現金'); leave();
  await store();
  assert.deepEqual([sent(), cashOnHand(db).total], [[['PUT', '/api/accounts/x', 'other', '現金', 500]], 80_500], '改舊帳戶也一樣');
  await edit(old('property', '房產'));
  type(field('class'), '現金'); leave(); type(field('class'), '房產'); leave(); type(field('name'), '改名');
  await store();
  assert.deepEqual(writes.map(({ body }) => body), [{ name: '改名' }], '類別改一改又改回來，種類也沒有變，只送名稱');
  await edit(old('property', '現金'));
  type(field('balance'), 700);
  await store();
  assert.equal(db.accounts[1].type, 'property', '原本就這樣存的，沒有動類別就照舊');
});

test('新增帳戶的兩個視窗：先填好的類別跟著種類換；自己打的不動，打的跟先填好的一模一樣也不動；清空或只剩空白，換種類會再填', async () => {
  await go(FULL());
  for (const [hash, button, same] of [['#assets', '#addAcc', '房產'], ['#bank', '#addBankAcc', '現金']]) {
    location.hash = hash; await settle();
    one(button).click();
    assert.equal(field('class').value, same, hash);
    assert.deepEqual(['insurance-cv', 'investment', 'other', 'liability', 'property'].map(kind), ['保單', '股票', '', '', '房產'], hash);
    for (const own of [same, '現金', '房產', ' 收藏 ']) {
      type(field('class'), own);
      assert.deepEqual(['investment', 'property', 'insurance-cv'].map(kind), [own, own, own], `${hash} 自己打「${own}」`);
    }
    for (const blank of ['', '  ', '\u3000']) {
      type(field('class'), '收藏'); type(field('class'), blank);
      assert.deepEqual(['investment', 'property'].map(kind), ['股票', '房產'], `${hash} 清成「${blank}」`);
    }
    one('#modal-root .x-close').click();
  }
});

/** 一筆舊帳戶。 @param {string|undefined} type @param {string|undefined} cls */
const old = (type, cls, balance = 500) => ({ id: 'x', name: '舊的', type, class: cls, currency: 'TWD', balance });
/** 在它出現的那一頁打開編輯視窗：存款在銀行帳戶頁，別的在資產配置頁。 @param {any} acc */
const edit = async acc => {
  await go(ledger({ accounts: [cash(80_000), acc] }));
  if ((acc.type || 'cash') === 'cash') await bank();
  one('[data-edit="x"]').click();
};
const shut = () => one('#modal-root .x-close').click();
const sent = () => writes.map(({ method, path, body }) => [method, path, body.type, body.class, body.balance]);

test('改舊帳戶：打開時什麼都不代填；只改金額，類別照原本存的送出去，沒填的還是沒填', async () => {
  for (const [type_, cls] of /** @type {[string, string|undefined][]} */ ([['cash', '現金'], ['cash', ''], ['cash', undefined], ['cash', 'cash'], ['property', '房產'], ['property', ''], ['other', '現金'], ['insurance-cv', ' 保單 '], ['loan', '現金']])) {
    await edit(old(type_, cls));
    assert.equal(field('class').value, cls ?? '', `${type_}「${cls}」打開`);
    type(field('balance'), 700);
    await store();
    assert.deepEqual(sent(), [['PUT', '/api/accounts/x', type_, cls ?? '', 700]], `${type_}「${cls}」存檔`);
  }
});

test('改舊帳戶換種類：原本空白、或跟原種類先填的一字不差，才跟著換，換回原種類就回到打開時的字；別的字，途中換到剛好對得上的種類也不動', async () => {
  const steps = ['cash', 'property', 'insurance-cv', 'investment', 'other', 'property'], follows = ['現金', '房產', '保單', '股票', '', '房產'];
  for (const [type_, cls] of /** @type {[string|undefined, string|undefined][]} */ ([['cash', '現金'], ['property', '房產'], ['insurance-cv', '保單'], ['investment', '股票'], ['cash', ''], ['property', undefined], ['other', '  '], [undefined, '現金'], ['', '現金'], [undefined, '']])) {
    await edit(old(type_, cls));
    assert.deepEqual(steps.map(kind), follows.map((fill, i) => (steps[i] === (type_ || 'cash') ? cls ?? '' : fill)), `${type_}「${cls}」`);
    shut();
  }
  for (const [type_, cls] of [['other', '現金'], ['property', '現金'], ['investment', '房產'], ['insurance-cv', '股票'], ['cash', '房產'], ['cash', 'cash'], ['cash', ' 現金 '], ['property', ' 房產'], ['investment', '收藏'], ['loan', '現金']]) {
    await edit(old(type_, cls));
    assert.deepEqual(steps.map(kind), steps.map(() => cls), `${type_}「${cls}」`);
    shut();
  }
});

test('改舊帳戶：換了種類又換回來，等於沒改，四格都不送；別處剛更新的餘額留著', async () => {
  for (const [type_, cls, other] of /** @type {[string, string|undefined, string][]} */ ([['cash', '', 'property'], ['cash', undefined, 'creditcard'], ['cash', '\u3000', 'investment'], ['cash', '現金', 'property'], ['property', '', 'loan'], ['loan', '', 'property'], ['loan', '現金', 'investment']])) {
    await edit(old(type_, cls, 1_000));
    Object.assign(db.accounts[1], { balance: 555_000, balanceAsOf: '2026-11-30', balanceSource: 'statement' });   // 另一個分頁匯了對帳單
    kind(other);
    assert.equal(kind(type_), cls ?? '', `${type_}「${cls}」→ ${other} → 換回來`);
    type(field('name'), '改名');
    await store();
    assert.deepEqual(writes.map(({ method, path, body }) => [method, path, body]), [['PUT', '/api/accounts/x', { name: '改名' }]], `${type_}「${cls}」`);
    assert.equal(db.accounts[1].balance, 555_000);
  }
});

test('改舊帳戶時這一次自己打的字，跟先填的一模一樣也不動；清空之後換種類再填，換回原種類也填', async () => {
  for (const [type_, cls] of [['cash', '現金'], ['property', '房產']]) {
    await edit(old(type_, cls));
    type(field('class'), cls);
    assert.deepEqual(['investment', 'insurance-cv', 'other'].map(kind), [cls, cls, cls], `自己打「${cls}」`);
    shut();
  }
  // 原本存的跟那個種類先填的不一樣，才分得出換回來是「填」還是「回到打開時的字」。
  for (const [type_, cls, fill] of [['cash', '現金', '現金'], ['cash', '', '現金'], ['cash', '收藏', '現金'], ['property', '房產', '房產'], ['property', '', '房產'], ['property', '收藏', '房產']]) {
    await edit(old(type_, cls));
    type(field('class'), '');
    assert.deepEqual(['investment', type_, 'loan', type_].map(kind), ['股票', fill, '', fill], `清空「${cls}」，${type_}`);
    shut();
  }
});

test('舊帳戶換成負債：類別留著原本存的字，途中換過別的種類也一樣；再換回資產才照種類填', async () => {
  for (const [type_, cls] of [['cash', '現金'], ['property', '房產'], ['investment', '收藏']]) {
    await edit(old(type_, cls));
    kind('insurance-cv');
    assert.deepEqual(['mortgage', 'creditcard'].map(kind), [cls, cls], cls);
    assert.equal(field('class').parentElement.hidden, type_ !== 'cash', '資產配置頁的視窗，負債不問類別');
    await store();
    assert.deepEqual(sent(), [['PUT', '/api/accounts/x', 'creditcard', cls, 500]], cls);
  }
  await edit(old('property', '房產'));
  assert.deepEqual(['loan', 'investment'].map(kind), ['房產', '股票']);
  shut();
});

test('舊的銀行帳戶改成房產：類別跟著換，存好後現金 100 萬、房產 400 萬，配置 20% 和 80%，總資產還是 500 萬，沒有偏離', async () => {
  await go(ledger({ accounts: [cash(1_000_000), old('cash', '現金', 4_000_000)], assetTargets: goals({ 現金: 20, 房產: 80 }) }));
  const total = () => say('.as-top').match(/^總資產(.+?)萬/)?.[1];
  assert.equal(total(), '500');
  await bank();
  one('[data-edit="x"]').click();
  assert.equal(kind('property'), '房產');
  await store();
  assert.deepEqual(sent(), [['PUT', '/api/accounts/x', 'property', '房產', 4_000_000]]);
  location.hash = '#assets'; await settle();
  assert.deepEqual([total(), new Map(legend()), say('.as-right .ov-count')], ['500', new Map([['現金', '20%'], ['房產', '80%']]), '都差不到 5%']);
});

test('其他資產與負債的清單：寫它算在哪一類，自己打的字不一樣時寫在括號裡，沒填、算進「其他」的寫種類；前面的色點跟上面圖例的同一類同一個顏色', async () => {
  const at = (/** @type {string} */ id, /** @type {string} */ kindOf, /** @type {number} */ balance, more = {}) => ({ id, name: id, type: kindOf, balance, ...more });
  await go(ledger({ accounts: [at('自住', 'property', 500_000), at('券商', 'investment', 100_000, { class: '' }), at('保單', 'insurance-cv', 60_000, { class: '  ' }), at('字畫', 'other', 40_000), at('英文', 'other', 30_000, { class: 'cash' }), at('花瓶', 'other', 20_000, { class: ' 收藏 ' }), at('車位', 'property', 8_000, { class: '<i>車位</i>' }), at('存摺', 'other', 7_000, { class: '黃金存摺' }), at('店面', 'property', 100_000, { class: '店面' }), at('房貸', 'mortgage', 9)], assetTargets: goals({ 房產: 90, 店面: 10 }) }));
  const colors = new Map(all('.as-legend button').map(el => [el.querySelector('span').textContent, colorOf(el)]));
  assert.deepEqual([[...colors.keys()], new Set(colors.values()).size], [['房產', '黃金', '其他', '店面', 'cash', ' 收藏 '], 6]);
  assert.deepEqual(all('.as-table tbody tr').map(tr => [words(tr.querySelector('td')), tr.querySelector('.as-kind').textContent, colorOf(tr.querySelector('.as-kind'))]),
    [...[['自住', '房產'], ['券商', '其他', '（證券 / 投資）'], ['保單', '其他', '（保單現值）'], ['字畫', '其他'], ['英文', 'cash'], ['花瓶', ' 收藏 ']].map(([name, cls, kindOf = '']) => [name, cls + kindOf, colors.get(cls)]), ['車位', '房產（<i>車位</i>）', colors.get('房產')], ['存摺', '黃金（黃金存摺）', colors.get('黃金')], ['店面', '店面', colors.get('店面')], ['房貸', '房貸', '']], '有設目標的自成一類，不用括號');
  assert.deepEqual(writes, [], '看一看不會把舊帳戶改掉');
});

test('設定目標視窗：合計那一行字沒變就不重寫（讀屏才不會一直重唸）；原本就有的自訂類別保留自己的顏色；點在格子上不會出錯', async () => {
  await go(FULL());
  const color = colorOf(row('收藏').el);
  one('#editTargets').click();
  /** @type {MutationRecord[]} */ const changes = [];
  new MutationObserver(list => changes.push(...list)).observe(one('#tSum'), { childList: true, characterData: true, subtree: true });
  type(one('#tLimit'), 7); type(one('#tLimit'), 8); await settle();
  assert.equal(changes.length, 0);
  assert.equal(colorOf(one('#tRows .as-t[data-name="收藏"]')), color);
  /** @type {string[]} */ const errors = [];
  const onError = (/** @type {any} */ e) => errors.push(String(e.message));
  window.addEventListener('error', onError);
  const before = all('#tRows .as-t').length;
  one('#tRows [data-k="targetPct"]').click();
  window.removeEventListener('error', onError);
  assert.deepEqual([all('#tRows .as-t').length, errors], [before, []]);
  one('[data-cancel]').click();
});

test('設定目標：只有在格子裡按 Enter 才會存；按別的鍵、或在「移除」上按 Enter 都不會', async () => {
  await go(ledger({ accounts: [cash(100)], assetTargets: goals({ 現金: 100 }) }));
  one('#editTargets').click();
  type(one('#tLimit'), 7);
  key(one('#tRows [data-k="targetPct"]'), 'a');
  key(one('#tRows [data-remove]'), 'Enter');
  await settle();
  assert.deepEqual(writes, []);
  key(one('#tRows [data-k="targetPct"]'), 'Enter'); await settle();
  assert.equal(writes.length, 1, '同一個視窗，在格子裡按 Enter 就存得到');
});

test('設定目標：舊視窗的儲存晚回來，不會把後來存好的「差多少就提醒我」蓋回去', async () => {
  await go(ledger({ accounts: [cash(100)], assetTargets: goals({ 現金: 60, 股票: 40 }) }));
  /** @type {() => void} */ let release = () => {};
  holdWrite = new Promise(resolve => { release = () => resolve(); });
  one('#editTargets').click();
  type(one('#tRows [data-name="現金"] [data-k="targetPct"]'), 70); type(one('#tRows [data-name="股票"] [data-k="targetPct"]'), 30);
  type(one('#tLimit'), 8); one('#saveT').click(); await settle();
  one('[data-cancel]').click();
  one('#editTargets').click();
  type(one('#tLimit'), 11); one('#saveT').click(); await settle();
  assert.equal(db.settings.allocationDriftPct, 11);
  release(); await settle();
  assert.deepEqual(writes.filter(each => each.path === '/api/settings').map(each => each.body.allocationDriftPct), [11], '舊的那一次只存目標，門檻不再送');
  assert.deepEqual([db.settings.allocationDriftPct, db.assetTargets], [11, goals({ 股票: 30, 現金: 70 })]);
});

test('銀行帳戶頁：「清除已存的帳號」選「是」、餘額改回原本的，一次就存好（銀行收支的匯入紀錄叫人這樣改）', async () => {
  await go(ledger({ accounts: [{ ...cash(370_000), currency: 'TWD', accountNoSet: true, accountNoLast4: '3301' }] }));
  location.hash = '#bank'; await settle();
  assert.equal(one('#view h1').textContent, '銀行帳戶');
  one('[data-edit="a1"]').click();
  const clear = one('#f_clearAccountNo');
  assert.match(say('#modal-root form'), /清除已存的帳號（改回未設定）/);
  assert.deepEqual([...clear.options].map(each => each.textContent), ['是', '否']);
  clear.value = 'true'; type(one('#f_balance'), 420_000);
  one('#modal-root form').dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })); await settle();
  assert.deepEqual(writes.map(({ method, path, body }) => [method, path, body.accountNo, body.balance]), [['PUT', '/api/accounts/a1', '', 420_000]]);
});

test('銀行帳戶頁：填好帳號存起來，就接著問以前轉到那裡的錢；沒填帳號的不問，別的帳戶的那一題不拿來問；同一頁在後面重畫照樣問，他換了頁、開了別的視窗就不打斷', async () => {
  const sent = (/** @type {string} */ id, /** @type {string} */ to) => ({ id, date: '2026-11-05', type: 'expense', amount: 70_000, source: 'bank', dir: 'out', category: '其他', subcategory: '未分類', bankSummary: '跨行轉出', bankNote: `006-90020001****${to}` });
  const at = async () => { await go(ledger({ accounts: [{ ...cash(7), name: '玉山', accountNo: '90040001237707' }], transactions: [sent('t1', '7702'), sent('t2', '7707')] })); location.hash = '#bank'; await settle(); };
  const save = async (/** @type {Record<string, any>} */ fields) => { for (const [name, value] of Object.entries(fields)) one(`#f_${name}`).value = value; one('#modal-root form').dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })); await settle(); };
  const add = { name: '合庫', balance: 7, accountNo: '90020001237702' }, asking = () => all('#modal-root h2').map(words).includes('這是你登記的帳戶嗎？'), note = /存款帳戶沒填的話，轉過去的錢可能會被算成支出。定存不用填。/;
  const hold = () => { /** @type {() => void} */ let go = () => {}; holdOwn = new Promise(resolve => { go = () => { holdOwn = null; resolve(); }; }); return async () => { go(); await settle(); }; };
  await at();
  one('[data-edit="a1"]').click();
  assert.doesNotMatch(say('#modal-root form'), note, '已經填過了');
  await save({ balance: 70 });
  assert.equal(asking(), false, '這次沒有填帳號');
  one('#addBankAcc').click();
  assert.match(say('#modal-root form'), note);
  await save({ name: '合庫', balance: 7 });
  assert.equal(all('#modal-root .modal').length, 0);
  one('[data-edit="new"]').click(); await save({ accountNo: '90070001233301' });
  assert.equal(all('#modal-root .modal').length, 0, '沒有轉到那裡的錢');
  one('[data-edit="new"]').click(); await save({ accountNo: add.accountNo });
  assert.equal(asking(), true);
  assert.deepEqual(all('#modal-root legend').map(words), ['對方帳號 006-90020001****7702，就是你登記的「合庫」嗎？']);
  one('#modal-root [data-act="back"]').click();
  assert.equal(all('#modal-root .modal').length, 0);

  await at(); let release = hold();
  one('#addBankAcc').click(); await save(add);
  await app.router(); await release();
  assert.equal(asking(), true, '同一頁在後面重畫過');
  await at(); release = hold();
  one('#addBankAcc').click(); await save(add);
  one('#addBankAcc').click(); await release();
  assert.deepEqual([asking(), all('#modal-root form').length], [false, 1], '正在填下一個');
  one('#modal-root .x-close').click();
  await at(); release = hold();
  one('#addBankAcc').click(); await save(add);
  location.hash = '#assets'; await settle(); await release();
  assert.equal(all('#modal-root .modal').length, 0, '已經在別頁了');
});

test('銀行帳戶在銀行帳戶頁改成別的種類之後，這裡改得回去，也清得掉存過的帳號；新增的照樣不能選銀行帳戶', async () => {
  await go(ledger({ accounts: [{ id: 'm', name: '舊活存', type: 'other', class: '現金', balance: 500, accountNoSet: true, accountNoLast4: '1234' }] }));
  one('[data-edit="m"]').click();
  const field = (/** @type {string} */ name) => one(`#f_${name}`);
  assert.match(say('#modal-root form'), /清除已存的帳號（末四碼 1234）/);
  field('type').value = 'cash'; field('type').dispatchEvent(new Event('change', { bubbles: true }));
  field('clearAccountNo').value = 'true';
  one('#modal-root form').dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })); await settle();
  assert.deepEqual(writes.map(({ method, path, body }) => [method, path, body.type, body.accountNo, 'clearAccountNo' in body]), [['PUT', '/api/accounts/m', 'cash', '', false]]);
  assert.equal(all('.as-table').length, 0, '變回銀行帳戶，就回到銀行帳戶頁');
  const kept = `本題帳號-${Date.now()}`;
  await go(ledger({ accounts: [{ id: 'm', name: '舊活存', type: 'other', class: '現金', balance: 500, accountNo: kept, accountNoSet: true, accountNoLast4: '1234' }] }));
  one('[data-edit="m"]').click();
  assert.equal(field('clearAccountNo').value, 'false');
  type(field('balance'), 600);
  one('#modal-root form').dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })); await settle();
  assert.deepEqual([writes.length, 'accountNo' in writes[0].body, db.accounts[0].balance, db.accounts[0].accountNo], [1, false, 600, kept], '有存過帳號、沒勾清除：餘額改了，帳號還在');
  await go(ledger({ accounts: [{ id: 'm', name: '花瓶', type: 'other', class: '收藏', balance: 500 }] }));
  one('[data-edit="m"]').click();
  assert.equal(all('#f_clearAccountNo').length, 0, '沒有存過帳號，就不問要不要清');
});

test('編輯帳戶只送改過的格子：窗開著的時候餘額在別處更新了，回來只改名稱，新的餘額留著；沒改就不帶任何一格，新增的照樣整張送', async () => {
  const save = async () => { one('#modal-root form').dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })); await settle(); return writes.splice(0).map(({ method, path, body }) => [method, path, body]); };
  await go(ledger({ accounts: [{ ...cash(1_000), currency: 'TWD' }] }));
  location.hash = '#bank'; await settle();
  one('[data-edit="a1"]').click();
  Object.assign(db.accounts[0], { balance: 555_000, balanceAsOf: '2026-11-30', balanceSource: 'statement' });   // 另一個分頁匯了對帳單
  type(one('#f_name'), '甲銀行活存');
  assert.deepEqual(await save(), [['PUT', '/api/accounts/a1', { name: '甲銀行活存' }]]);
  assert.deepEqual([db.accounts[0].name, db.accounts[0].balance], ['甲銀行活存', 555_000]);
  one('[data-edit="a1"]').click();
  assert.equal(one('#f_balance').value, '555000');
  type(one('#f_balance'), 7); type(one('#f_balance'), 555_000);
  assert.deepEqual(await save(), [['PUT', '/api/accounts/a1', {}]], '改了又改回來，跟沒改一樣');
  assert.equal(all('#modal-root .modal').length, 0, '照樣說存好了、關窗');
  one('[data-edit="a1"]').click(); type(one('#f_balance'), 0);
  assert.deepEqual(await save(), [['PUT', '/api/accounts/a1', { type: 'cash', class: '現金', currency: 'TWD', balance: 0 }]], '改成 0 也是改過；金額連著種類、類別和幣別一起送');
  one('[data-edit="a1"]').click(); type(one('#f_balance'), 7); one('#f_currency').value = 'USD';
  assert.deepEqual(await save(), [['PUT', '/api/accounts/a1', { type: 'cash', class: '現金', currency: 'USD', balance: 7 }]], '幣別也是他剛改的，就是他改的那個');
  one('#addBankAcc').click(); type(one('#f_name'), '乙銀行'); type(one('#f_balance'), 7);
  assert.deepEqual(await save(), [['POST', '/api/accounts', { name: '乙銀行', type: 'cash', currency: 'TWD', class: '現金', balance: 7, accountNo: '' }]], '新增的沒有舊的可以留；資產類別是先幫他填好的');

  await go(ledger({ accounts: [{ id: 'm', name: '花瓶', type: 'other', class: '', currency: 'TWD', balance: 500 }] }));
  one('[data-edit="m"]').click();
  db.accounts[0].balance = 700;
  one('#f_type').value = 'property'; one('#f_type').dispatchEvent(new Event('change', { bubbles: true }));
  assert.deepEqual(await save(), [['PUT', '/api/accounts/m', { type: 'property', currency: 'TWD', balance: 500, class: '房產' }]], '換了種類，程式幫他填的類別也要送；金額是他在窗上看到的那一個');
});

test('編輯帳戶：金額、幣別、種類、類別，動了哪一格都一樣，存進去的就是他在窗上看到的那一筆，不會跟別處剛改的配成另一筆；都沒動的，別處的新金額留著', async () => {
  const bank = { ...cash(1_000), currency: 'TWD' }, vase = { id: 'a1', name: '花瓶', type: 'other', class: '收藏', currency: 'TWD', balance: 1_000 };
  for (const [page, was, typed, over, want] of /** @type {[string, any, Record<string, any>, any, any[]][]} */ ([
    ['#bank', bank, { balance: 700 }, { currency: 'USD' }, ['cash', '現金', 'TWD', 700]],
    ['#assets', vase, { balance: 700 }, { type: 'loan', currency: 'USD' }, ['other', '收藏', 'TWD', 700]],
    ['#assets', vase, { balance: 700, type: 'property' }, { type: 'loan', currency: 'USD' }, ['property', '收藏', 'TWD', 700]],
    ['#bank', bank, { currency: 'USD' }, { balance: 555_000 }, ['cash', '現金', 'USD', 1_000]],
    ['#assets', vase, { currency: 'JPY' }, { type: 'loan', currency: 'USD', balance: 500 }, ['other', '收藏', 'JPY', 1_000]],
    ['#bank', { ...bank, currency: undefined }, { currency: 'USD' }, { balance: 555_000 }, ['cash', '現金', 'USD', 1_000]],
    ['#bank', bank, { type: 'creditcard' }, { balance: 555_000 }, ['creditcard', '現金', 'TWD', 1_000]],
    ['#assets', { ...vase, type: 'loan' }, { type: 'property' }, { currency: 'USD', balance: 555_000 }, ['property', '收藏', 'TWD', 1_000]],
    ['#assets', vase, { type: 'property' }, { currency: 'USD', balance: 555_000 }, ['property', '收藏', 'TWD', 1_000]],
    // 帳上是負的（融資、透支）：種類換了，金額也要是窗上那一個
    ['#bank', { ...bank, balance: -1_000 }, { type: 'creditcard' }, { balance: 555_000 }, ['creditcard', '現金', 'TWD', -1_000]],
    ['#assets', { ...vase, balance: -1_000 }, { type: 'property' }, { balance: 555_000 }, ['property', '收藏', 'TWD', -1_000]],
    // 帳本裡沒寫幣別的：動了照樣四格一起，沒動就都留著；沒寫種類的，按儲存就四格照窗上補好
    ['#bank', { ...bank, type: undefined, currency: undefined }, { balance: 700 }, { currency: 'USD' }, ['cash', '現金', 'TWD', 700]],
    ['#bank', { ...bank, currency: undefined }, { name: '乙銀行' }, { balance: 555_000 }, ['cash', '別處改的', undefined, 555_000]],
    ['#bank', { ...bank, type: undefined }, { name: '乙銀行' }, { balance: 555_000 }, ['cash', '現金', 'TWD', 1_000]],
    ['#assets', { ...vase, currency: undefined }, { name: '大花瓶' }, { balance: 555_000 }, ['other', '別處改的', undefined, 555_000]],
    ['#assets', { ...vase, currency: undefined }, { balance: 700 }, { currency: 'USD' }, ['other', '收藏', 'TWD', 700]],
    ['#bank', { ...bank, currency: 'USD' }, { balance: 700 }, {}, ['cash', '現金', 'USD', 700]],
    // 類別也算：換了類別，種類、金額都是窗上的；帳本裡沒寫類別的，窗上是空白
    ['#bank', bank, { class: '備用金' }, { type: 'loan', balance: 500 }, ['cash', '備用金', 'TWD', 1_000]],
    ['#assets', { ...vase, class: undefined }, { balance: 700 }, {}, ['other', '', 'TWD', 700]],
  ])) {
    await go(ledger({ accounts: [was] }));
    location.hash = page; await settle();
    one('[data-edit="a1"]').click();
    for (const [key, value] of Object.entries(typed)) type(one('#f_' + key), value);
    Object.assign(db.accounts[0], { class: '別處改的', ...over });
    one('#modal-root form').dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })); await settle();
    assert.deepEqual(['type', 'class', 'currency', 'balance'].map(key => db.accounts[0][key]), want, JSON.stringify([page, typed, over]));
  }
});

test('編輯帳戶：存進去了、回音卻沒收到，改回原來的再存一次，照樣送出去', async () => {
  const save = async () => { one('#modal-root form').dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })); await settle(); };
  await go(ledger({ accounts: [{ ...cash(1_000), currency: 'TWD' }] }));
  location.hash = '#bank'; await settle();
  one('[data-edit="a1"]').click(); type(one('#f_balance'), 7_000);
  lost.add('/api/accounts/a1');
  await save();
  assert.deepEqual([db.accounts[0].balance, all('#modal-root form').length], [7_000, 1], '前提：帳本已經換了，窗還開著');
  type(one('#f_balance'), 1_000); await save();
  assert.deepEqual([db.accounts[0].balance, all('#modal-root form').length], [1_000, 0]);
  // 只有送過的那幾格再送一次：別的格子他沒動過，這時候別處改的留著
  one('[data-edit="a1"]').click(); type(one('#f_balance'), 7_000);
  lost.add('/api/accounts/a1');
  await save();
  db.accounts[0].name = '別處改的名稱'; writes.length = 0;
  await save();
  assert.deepEqual([writes.map(({ body }) => body), db.accounts[0].name], [[{ type: 'cash', class: '現金', currency: 'TWD', balance: 7_000 }], '別處改的名稱']);
  // 幣別、資產還是負債也一樣：改回打開時的那一種再存，金額照窗上的，不拿別處的來配
  for (const [key, over, back] of [['currency', 'USD', 'TWD'], ['type', 'creditcard', 'cash']]) for (const was of ['TWD', undefined]) {
    await go(ledger({ accounts: [{ ...cash(1_000), currency: was, type: was && 'cash' }] }));
    location.hash = '#bank'; await settle();
    one('[data-edit="a1"]').click(); type(one('#f_' + key), over);
    lost.add('/api/accounts/a1');
    await save();
    assert.equal(db.accounts[0][key], over, '前提：帳本已經換了');
    db.accounts[0].balance = 555_000; type(one('#f_' + key), back);
    await save();
    assert.deepEqual([db.accounts[0].type, db.accounts[0].currency, db.accounts[0].balance], ['cash', 'TWD', 1_000], `${key}（帳本裡${was ? '有寫' : '沒寫'}）`);
  }
});

test('編輯帳戶：備份裡壞掉的、沒寫種類的那一格，只改名稱按儲存，也照窗上顯示的補好；沒寫幣別、類別的不補，那就是台幣、空白', async () => {
  const UNIT = { type: 'cash', currency: 'TWD', balance: 1_000 };
  for (const [bad, fixed] of /** @type {[any, any][]} */ ([[{ class: { toString: null } }, { ...UNIT, class: '' }], [{ class: { label: '現金' } }, { ...UNIT, class: '' }], [{ class: 7 }, { ...UNIT, class: '7' }], [{ class: 0 }, { ...UNIT, class: '0' }], [{ class: false }, { ...UNIT, class: 'false' }], [{ currency: undefined }, {}], [{ type: undefined }, { ...UNIT, class: '現金' }], [{ balance: '1000' }, { type: 'cash', class: '現金', currency: 'TWD', balance: 1_000 }], [{}, {}], [{ class: undefined }, {}]])) {
    await go(ledger({ accounts: [{ ...cash(1_000), currency: 'TWD', ...bad }] }));
    location.hash = '#bank'; await settle();
    one('[data-edit="a1"]').click(); type(one('#f_name'), '甲銀行活存');
    one('#modal-root form').dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })); await settle();
    assert.deepEqual(writes.splice(0).map(({ body }) => body), [{ name: '甲銀行活存', ...fixed }], JSON.stringify(bad));
  }
});

test('編輯帳戶：種類、類別、幣別、餘額，存進去的四格一定是同一張窗上的，不會跟別處剛改的配成一筆兩邊都沒打過的；負債不會被算進投資組合的現金，沒寫種類的銀行帳戶改了類別、改了名稱都算進去', async () => {
  const { buildSummary } = await import('../lib/derive.js'), { buildPortfolioModel } = await import('../public/modules/portfolio-model.js');
  const numbers = () => [buildSummary(/** @type {any} */ (db)).liabilities, buildPortfolioModel(db.holdings, db.accounts, db.settings).cashV];
  const loan = { id: 'a1', name: '車貸', type: 'loan', class: '', currency: 'TWD', balance: 500 }, own = { type: 'cash', class: '現金', currency: 'TWD', balance: 1_000 };
  for (const [page, was, typed, over, want] of /** @type {[string, any, Record<string, any>, any, any[]][]} */ ([
    ['#assets', loan, { balance: 700 }, own, ['loan', '', 'TWD', 700, 700, 0]],
    ['#assets', { ...loan, class: undefined }, { balance: 700 }, own, ['loan', '', 'TWD', 700, 700, 0]],
    ['#bank', { ...own, id: 'a1', name: '甲' }, { class: '備用金' }, { type: 'loan', class: '', balance: 500 }, ['cash', '備用金', 'TWD', 1_000, 0, 1_000]],
    ['#bank', { ...own, id: 'a1', name: '甲', type: undefined }, { class: '備用金' }, {}, ['cash', '備用金', 'TWD', 1_000, 0, 1_000]],
    ['#bank', { ...own, id: 'a1', name: '甲', type: undefined, class: '備用金' }, { name: '乙' }, {}, ['cash', '備用金', 'TWD', 1_000, 0, 1_000]],
    ['#bank', { ...own, id: 'a1', name: '甲' }, { name: '乙' }, { type: 'loan', class: '', balance: 500 }, ['loan', '', 'TWD', 500, 500, 0]],
  ])) {
    await go(ledger({ accounts: [was] }));
    location.hash = page; await settle();
    one('[data-edit="a1"]').click();
    for (const [key, value] of Object.entries(typed)) type(one('#f_' + key), value);
    Object.assign(db.accounts[0], over);
    one('#modal-root form').dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })); await settle();
    const { type: kind, class: cls, currency, balance } = db.accounts[0];
    assert.deepEqual([kind, cls, currency, balance, ...numbers()], want, JSON.stringify([page, was, typed, over]));
  }
});

test('編輯帳戶：伺服器說不收的那一次沒有存進去，改回原來的那幾格不再送，別處剛更新的餘額留著；更早有一次沒收到回音的，照樣送', async () => {
  const save = async () => { one('#modal-root form').dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })); await settle(); return writes.splice(0).map(({ body }) => body); };
  await go(ledger({ accounts: [{ ...cash(1_000), currency: 'TWD' }] }));
  location.hash = '#bank'; await settle();
  one('[data-edit="a1"]').click(); type(one('#f_balance'), 7_000); type(one('#f_name'), '太長的名稱');
  broken.set('/api/accounts/a1', '欄位值不合法：name');
  await save(); broken.clear();
  assert.deepEqual([db.accounts[0].balance, all('#modal-root form').length], [1_000, 1], '前提：沒有存進去，窗還開著');
  db.accounts[0].balance = 555_000;
  type(one('#f_balance'), 1_000); type(one('#f_name'), '乙');
  assert.deepEqual([await save(), db.accounts[0].balance], [[{ name: '乙' }], 555_000]);
  // 先有一次沒收到回音，再有一次不收：沒收到回音的那一次可能存進去了，改回原來的還是要送
  one('[data-edit="a1"]').click(); type(one('#f_balance'), 7_000);
  lost.add('/api/accounts/a1'); await save();
  type(one('#f_name'), '太長的名稱'); broken.set('/api/accounts/a1', '欄位值不合法：name');
  await save(); broken.clear();
  type(one('#f_balance'), 555_000); type(one('#f_name'), '乙');
  assert.deepEqual([await save(), db.accounts[0].balance], [[{ type: 'cash', class: '現金', currency: 'TWD', balance: 555_000 }], 555_000]);
});

test('其他資產與負債：銀行帳戶不在這裡；欠款不管當初填正填負都寫成減的；新增、編輯、刪除都接得到', async () => {
  await go(FULL());
  const table = () => all('.as-table tbody tr').map(each => words(each.querySelector('td')));
  assert.deepEqual(table(), ['<b>自住</b>', '保單', '字畫', '房貸', '信貸'], '資產在前、負債在後');
  for (const [at, amount] of [[3, '300,000'], [4, '20,000']]) assert.match(words(all('.as-table tbody tr')[Number(at)]), new RegExp(`(−|-)[^\\d]*${amount}`));
  one('#addAcc').click();
  const field = (/** @type {string} */ name) => one(`#f_${name}`), hidden = () => field('class').parentElement.hidden, kind = (/** @type {string} */ value) => { field('type').value = value; field('type').dispatchEvent(new Event('change', { bubbles: true })); };
  assert.ok(![...field('type').options].some(each => each.value === 'cash') && !document.querySelector('#f_accountNo'), '銀行帳戶到銀行帳戶頁新增，這裡也不問帳號');
  assert.deepEqual([field('type').value, field('class').value, hidden()], ['property', '房產', false]);
  kind('insurance-cv');
  assert.equal(field('class').value, '保單');
  kind('liability');
  assert.equal(hidden(), true, '負債不分資產類別');
  kind('other');
  type(field('class'), '古董'); kind('property');
  assert.deepEqual([field('class').value, hidden()], ['古董', false], '自己打的不動它');
  type(field('name'), '花瓶'); type(field('balance'), 30_000);
  one('#modal-root form').dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })); await settle();
  assert.deepEqual(writes.map(({ method, path, body }) => [method, path, body.name, body.type, body.class, body.balance]), [['POST', '/api/accounts', '花瓶', 'property', '古董', 30_000]]);
  assert.ok(table().includes('花瓶'));
  one('[data-edit="a5"]').click();
  assert.deepEqual([field('name').value, field('type').value, hidden()], ['房貸', 'liability', true]);
  one('#modal-root .x-close').click();
  /** @type {string[]} */ const asked = [];
  /** @type {any} */ (window).confirm = (/** @type {string} */ text) => { asked.push(text); return asked.length > 1; };
  for (const left of [true, false]) { one('[data-del="a4"]').click(); await settle(); assert.equal(table().includes('字畫'), left, '先問過才刪'); }
  assert.match(asked[0], /字畫/);
  assert.deepEqual(writes.slice(1).map(each => [each.method, each.path]), [['DELETE', '/api/accounts/a4']]);
});

test('新增帳戶送出後換到別頁：存好了也不會把這一頁蓋回去、不跳提示；存好但重讀失敗，會說是畫面沒更新', async () => {
  const fill = () => { one('#addAcc').click(); type(one('#f_name'), '花瓶'); type(one('#f_balance'), 1000); one('#modal-root form').dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })); };
  await go(FULL());
  /** @type {() => void} */ let release = () => {};
  holdWrite = new Promise(resolve => { release = () => resolve(); });
  fill(); await settle();
  one('#toast-root').innerHTML = '';
  location.hash = '#bank'; await settle();
  release(); await settle();
  assert.deepEqual([writes.length, db.accounts.at(-1).name, say('#view h1'), all('.assets-page').length, toasts()], [1, '花瓶', '銀行帳戶', 0, '']);
  one('#modal-root').innerHTML = '';
  await go(FULL());
  broken.set('GET /api/summary', '讀不到');
  one('#toast-root').innerHTML = '';
  fill(); await settle();
  broken.clear();
  assert.match(toasts(), /已儲存.*畫面更新失敗：讀不到/);
  assert.deepEqual([writes.length, all('#modal-root .modal').length], [1, 0], '已經存好，表單照樣關掉');
});

test('名稱存成物件（不是文字）的帳戶：銀行帳戶頁照開、別筆照舊、那一筆名稱空白；刪除問句過得去，編輯窗打得開，改好的名稱存得進去', async () => {
  const names = () => all('.bank-account-name strong').map(words), first = () => all('.bank-account-table tbody tr')[0]?.outerHTML;
  await go(ledger({ accounts: [cash(200_000)] }));
  location.hash = '#bank'; await settle();
  const usual = first();
  assert.deepEqual(names(), ['甲銀行'], '對照');

  // 用 JSON.parse 造：手改過或壞掉的備份檔就是這樣讀進來的
  await go(ledger({ accounts: [cash(200_000), JSON.parse('{"id":"odd","name":{"toString":null},"type":"cash","balance":5}')] }));
  location.hash = '#bank'; await settle();
  assert.deepEqual([names(), first()], [['甲銀行', ''], usual]);
  /** @type {string[]} */ const asked = [];
  /** @type {any} */ (window).confirm = (/** @type {string} */ text) => { asked.push(text); return false; };
  one('[data-del="odd"]').click();
  assert.deepEqual(asked, ['確定要刪除「」嗎？此動作無法復原。']);
  one('[data-edit="odd"]').click();
  assert.equal(one('#f_name').value, '');
  type(one('#f_name'), '乙銀行');
  one('#modal-root form').dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })); await settle();
  assert.deepEqual(writes.map(({ method, path, body }) => [method, path, body.name]), [['PUT', '/api/accounts/odd', '乙銀行']]);
  assert.deepEqual(names(), ['甲銀行', '乙銀行']);

  // 匯入對帳單時會請他到這一頁取名（bank-account-questions.js）：編號帶符號的也要存得進去，不然那一份就一直匯不進來
  for (const id of ['a/b', 'a?b', 'a#b', '100%', '甲 乙']) {
    await go(ledger({ accounts: [cash(200_000), { id, type: 'cash', balance: 5 }] }));
    location.hash = '#bank'; await settle();
    all('.bank-account-table tbody tr')[1].querySelector('[data-edit]').click();
    type(one('#f_name'), '乙銀行');
    one('#modal-root form').dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })); await settle();
    assert.deepEqual([names(), db.accounts.map((/** @type {any} */ each) => each.name)], [['甲銀行', '乙銀行'], ['甲銀行', '乙銀行']], id);
  }
});

test('空帳本、只有負債、只有資產沒有目標：有話可說、有事可做，不會寫出 NaN', async () => {
  const debt = { id: 'x', name: '信貸', type: 'liability', balance: -5 };
  for (const accounts of [[], [debt]]) {
    await go(ledger({ accounts, assetTargets: goals({ 股票: 100 }) }));
    assert.match(say('.as-main'), /還沒有資產資料/);
    assert.doesNotMatch(say('#view'), /NaN|undefined|Infinity/);
    for (const name of ['source', 'check']) {
      one(`[data-ov="${name}"]`).click();
      assert.doesNotMatch(say('#modal-root'), /NaN|undefined|Infinity|還沒有設定目標/);
      one('#modal-root .x-close').click();
    }
  }
  await go(ledger({}));
  assert.deepEqual([all('.as-right').length, all('#rebalBtn').length], [0, 0], '什麼都還沒有，只講怎麼開始');
  await go(ledger({ accounts: [cash(100)] }));
  assert.match(say('.as-right'), /還沒有設定目標/);
  assert.deepEqual([all('[data-side]').length, all('#rebalBtn').length, legend(), dimmed()[0]], [0, 0, [['現金', '100%']], []], '一類都還沒設目標時，不會整排變灰');
  one('[data-ov="check"]').click();
  assert.match(say('#modal-root'), /還不能比/);
  one('#modal-root .x-close').click();
  one('[data-goal]').click();
  assert.equal(say('#modal-root h2'), '設定目標');
  assert.deepEqual(all('#tRows .as-t').map(each => each.dataset.name), ASSET_CLASSES.map(([name]) => name), '第一次設，五類都先列好');
  one('[data-cancel]').click();
});

test('還沒有資產、已經設好目標：算得出第一筆錢怎麼分，不問有買有賣', async () => {
  await go(ledger({ assetTargets: goals({ 股票: 50, 現金: 50 }) }));
  assert.match(say('.as-right'), /目標設好了，還沒有資產可以比/);
  one('[data-plan]').click();
  assert.deepEqual([document.activeElement === one('#asCash'), all('[data-way]').length, say('#rebalBtn')], [true, 0, '回到配置檢查']);
  assert.match(say('.as-note'), /先填這次要投入多少錢/);
  type(one('#asCash'), 10);
  assert.deepEqual(rows().map(({ name, now, gap }) => [name, now, gap.replace(/\s/g, '')]), [['股票', '—', '+5.0萬'], ['現金', '—', '+5.0萬']]);
  one('[data-ov="plan"]').click();
  assert.match(say('#modal-root .oi'), /還不能算.*還沒有資產，只能算新的錢怎麼分/);
  one('#modal-root .x-close').click();
  one('#rebalBtn').click();
  assert.match(say('.as-right'), /目標設好了，還沒有資產可以比/);
  one('#rebalBtn').click();
  assert.equal(all('#asCash').length, 1, '右上那一顆也過得去');
  assert.deepEqual(writes, []);
});

test('資料還沒回來就離開這一頁：晚到的不會蓋掉後來的頁', async () => {
  await go(FULL());
  /** @type {() => void} */ let release = () => {};
  holdSummary = new Promise(resolve => { release = () => resolve(); });
  const late = app.router();
  await settle();
  location.hash = '#bank'; await settle();
  holdSummary = null; release(); await late; await settle();
  assert.equal(say('#view h1'), '銀行帳戶');
  assert.equal(all('.assets-page').length, 0);
});
