// @ts-check
// 資產配置頁真的跑起來：圓環、清單與「實際配置 vs 目標」的顏色、順序、數字對得起來，說明視窗打得開。
// jsdom 給全域、fetch 假櫃檯、真的 import 整張 app.js；數字由真的 buildSummary 算。不可與別的考題合檔。
// 守不到：真瀏覽器的排版與字寬；手機看到的那張圖是圖表套件畫的，這裡只核有沒有照樣交給它。
/* global document, location, MouseEvent */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { JSDOM } from 'jsdom';
import { buildSummary } from '../lib/derive.js';
import { buildOverview } from '../lib/overview.js';
import { ASSET_CLASSES } from '../public/modules/theme.js';

/** @param {any} over @returns {any} */
const ledger = over => ({ settings: { usdTwd: 30, allocationDriftPct: 5 }, accounts: [], holdings: [], transactions: [], cards: [], insurance: [], subscriptions: [], snapshots: [], assetTargets: [], ...over });
const FULL = ledger({
  accounts: [{ id: 'a1', name: '甲銀行', type: 'cash', class: '現金', balance: 200_000 }, { id: 'a2', name: '<b>自住</b>', type: 'property', class: '房產', balance: 500_000 },
    { id: 'a3', name: '保單', type: 'other', class: '<i>保單</i>', balance: 90_000 }, { id: 'a4', name: '字畫', type: 'other', class: '收藏', balance: 10_000 }, { id: 'a5', name: '房貸', type: 'liability', class: '房貸', balance: -300_000 }],
  holdings: [{ symbol: 'VT', name: '全球', currency: 'USD', price: 100, quantity: 60, avgCost: 1 }, { symbol: 'GLD', name: '黃金', currency: 'USD', price: 10, quantity: 1, avgCost: 1 }],
  assetTargets: [{ class: '股票', targetPct: 30 }, { class: '現金', targetPct: 20 }, { class: '債券', targetPct: 10 }],
});
/** @type {any} */ let db = FULL;
/** @type {any[]} */ const charts = [];
/** @type {any} */ let app;
const settle = async () => { for (let i = 0; i < 30; i++) await new Promise(r => setTimeout(r, 1)); };
const go = async (/** @type {any} */ next) => {
  db = next;
  if (!app) {
    const win = /** @type {any} */ (new JSDOM('<!doctype html><html><body><nav id="nav"></nav><button id="snapshotBtn"></button><main id="view"></main><div id="modal-root"></div><div id="toast-root"></div></body></html>', { url: 'http://localhost/#assets', pretendToBeVisual: true }).window);
    win.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {} });
    for (const k of ['document', 'window', 'location', 'localStorage', 'HTMLElement', 'Element', 'Node', 'Event', 'CustomEvent', 'MouseEvent', 'MutationObserver', 'requestAnimationFrame', 'getComputedStyle']) Object.defineProperty(globalThis, k, { value: k === 'window' ? win : win[k], configurable: true, writable: true });
    Object.defineProperty(globalThis, 'Chart', { configurable: true, writable: true, value: class { constructor(/** @type {any} */ _, /** @type {any} */ config) { charts.push(config); } destroy() {} } });
    Object.defineProperty(globalThis, 'fetch', { configurable: true, writable: true, value: async (/** @type {string} */ url) => {
      const path = String(url).split('?')[0], s = buildSummary(db);
      return new Response(JSON.stringify(path === '/api/db' ? db : path === '/api/summary' ? { ...s, overview: buildOverview(db, s.reminders) } : path === '/api/settings' ? db.settings : {}), { status: 200, headers: { 'Content-Type': 'application/json' } });
    } });
    app = await import('../public/app.js');
    await app.bootSettled;
  } else await app.router();
  await settle();
};
const all = (/** @type {string} */ sel) => /** @type {HTMLElement[]} */ ([...document.querySelectorAll(sel)]);
const one = (/** @type {string} */ sel) => { const el = all(sel)[0]; assert.ok(el, sel); return el; };
const words = (/** @type {Element} */ el) => String(el.textContent).replace(/\s+/g, ' ').trim();
const colorOf = (/** @type {HTMLElement} */ el) => el.style.getPropertyValue('--c');

test('圓環、清單、實際配置用同一組顏色：五類跟總覽一樣，自己打的類別各有各的；順序也一樣', async () => {
  await go(FULL);
  const list = all('.assets-ring li'), rows = all('.asset-allocation-row');
  assert.deepEqual(list.map(li => words(li.querySelector('b') ?? li)), ['股票', '現金', '黃金', '房產', '<i>保單</i>', '收藏']);
  assert.deepEqual(rows.map(row => words(row.querySelector('strong') ?? row)), ['股票', '債券', '現金', '黃金', '房產', '<i>保單</i>', '收藏'], '有目標、還沒有資產的也列在右邊');
  const right = new Map(rows.map(row => [words(row.querySelector('strong') ?? row), colorOf(row)]));
  for (const li of list) {
    const name = words(li.querySelector('b') ?? li);
    assert.equal(colorOf(li), right.get(name), name);
    assert.equal(document.querySelector(`.assets-ring circle[data-c="${li.dataset.c}"]`)?.getAttribute('stroke'), colorOf(li), name);
  }
  for (const [name, color] of ASSET_CLASSES) assert.equal(right.get(name) ?? color, color);
  assert.equal(new Set(right.values()).size, rows.length, '每一類的顏色都不同');
  assert.equal(document.querySelector('#view i:not(li > i), #view td b'), null, '使用者打的字有跳脫');
});

test('數字跟後端算的一樣：清單的金額與占比、實際與目標、超過門檻才標偏離，負號用全形長度的', async () => {
  await go(FULL);
  const { byClass, assets, allocation } = buildSummary(db);
  assert.deepEqual(all('.assets-ring li').map(words).slice(0, 2), [`股票${app.wan(byClass['股票'])}${app.pct(byClass['股票'] / assets * 100)}`, `現金${app.wan(byClass['現金'])}${app.pct(byClass['現金'] / assets * 100)}`]);
  for (const row of allocation.rows) {
    const shown = all('.asset-allocation-row').find(each => words(each.querySelector('strong') ?? each) === row.class);
    if (!shown) { assert.ok(!(row.value > 0) && !(row.targetPct > 0), row.class); continue; }
    const text = words(shown);
    assert.ok(text.includes(`${row.actualPct.toFixed(1)}%`) && text.includes(`目標 ${row.targetPct}%`), text);
    assert.equal(/偏離 [+−]\d/.test(text), Math.abs(row.diff) >= 5, text);
  }
  assert.ok(all('.asset-allocation-row').some(row => words(row).includes('偏離 −10.0%')));
});

test('滑到圓環或清單的一類，其他類變淡；移開就恢復', async () => {
  await go(FULL);
  const faded = () => all('.assets-ring .fade').length, total = all('.assets-ring [data-c]').length;
  one('.assets-ring li').dispatchEvent(new MouseEvent('mouseenter'));
  assert.equal(faded(), total - 2);
  one('.assets-ring li').dispatchEvent(new MouseEvent('mouseleave'));
  assert.equal(faded(), 0);
});

test('「數字從哪裡來？」打得開，點裡面的銀行帳戶會關窗再過去', async () => {
  await go(FULL);
  one('#assetScope').click();
  assert.match(words(one('#modal-root .modal')), /股票與債券由「投資組合」的持股自動換算併入/);
  const link = one('#modal-root .info-body a');
  assert.equal(link.getAttribute('href'), '#bank');
  link.click();
  assert.equal(all('#modal-root .modal').length, 0);
  await settle();
  assert.equal(location.hash, '#bank');
  location.hash = '#assets';
  await settle();
});

test('空帳本、只有負債：有話可說，不會寫出 NaN；手機那張圖照樣交給圖表套件', async () => {
  for (const empty of [ledger({}), ledger({ accounts: [{ id: 'x', name: '信貸', type: 'liability', class: '信貸', balance: -5 }] })]) {
    await go(empty);
    assert.match(words(one('.assets-ring')), /尚無資產資料/);
    assert.match(words(one('.asset-allocation-list')), /尚未設定目標配置/);
    assert.doesNotMatch(words(one('#view')), /NaN|undefined|Infinity/);
  }
  charts.length = 0;
  await go(FULL);
  assert.deepEqual([charts.length, charts[0]?.type], [1, 'doughnut']);
});

test('寬螢幕看圓環與說明的入口，手機照舊是原本的圖與那段說明（C32）', () => {
  const file = readFileSync(new URL('../public/overview.css', import.meta.url), 'utf8'), from = file.indexOf('資產配置頁照總覽更新的樣子');
  assert.ok(from > 0);
  const css = file.slice(file.indexOf('*/', from) + 2), at = css.indexOf('@media (min-width: 821px)'), base = css.slice(0, at), wide = css.slice(at);
  const hidden = (/** @type {string} */ block) => [...block.matchAll(/([^{}]+)\{ display: none; \}/g)].flatMap(m => m[1].replace(/\/\*[\s\S]*?\*\//g, '').split(',').map(each => each.trim()));
  for (const each of ['#assetScope', '.assets-ring']) assert.ok(hidden(base).includes(each), `${each} 手機不顯示`);
  for (const each of ['.assets-scope-note', '.asset-chart-box']) assert.ok(hidden(wide).includes(each) && !hidden(base).includes(each), `${each} 只有手機顯示`);
});
