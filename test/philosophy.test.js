// @ts-check
// 投資哲學：一則怎麼清、入口怎麼存（舊的想法要留著、兩個視窗不能互蓋）、投資組合頁上的那一塊與視窗。
// 畫面那幾題載入真的 app.js，/api/philosophy 走真的路由與隔離的帳本，其他櫃檯是假的。不可與別的考題合檔。
// 守不到：真瀏覽器的排版；雲端模式。
/* global document, location */
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { once } from 'node:events';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import express from 'express';
import { JSDOM } from 'jsdom';

const STORE_DIR = mkdtempSync(join(tmpdir(), 'philosophy-'));
process.env.STORE_FILE = join(STORE_DIR, 'store.db');
const { cleanPhilosophy } = await import('../lib/philosophy.js');
const { philosophyRoutes } = await import('../lib/routes/philosophy.js');
const { crudRoutes } = await import('../lib/routes/crud.js');
const { getDb, replaceCollection } = await import('../lib/repo.js');
const { philosophyMark } = await import('../public/modules/investment-philosophy.js');
const { sanitizeDbForWrite, validateImportItem } = await import('../lib/schema.js');
const { installJsonBodyParsers } = await import('../lib/http-body.js');

const realFetch = globalThis.fetch;
const host = express();
installJsonBodyParsers(host);   // 用正式的請求大小上限：太長的存不進去要在這裡看得到
const server = host.use(crudRoutes).use(philosophyRoutes).listen(0, '127.0.0.1'); await once(server, 'listening');
after(() => { server.close(); rmSync(STORE_DIR, { recursive: true, force: true }); });
/** @returns {Promise<[number, any]>} */
const send = async (/** @type {string} */ method, /** @type {string} */ path, /** @type {any} */ body) => {
  const res = await realFetch(`http://127.0.0.1:${/** @type {any} */ (server.address()).port}/api/philosophy${path}`, { method, headers: { 'Content-Type': 'application/json' }, body: body && JSON.stringify(body) });
  return [res.status, await res.json()];
};
const ledger = async () => /** @type {any[]} */ ((await getDb()).philosophy);
const V1 = { date: '2026-03-01', view: '先觀察', why: '還看不懂' }, V2 = { date: '2026-09-01', view: '慢慢買', why: '看懂了', goal: '占一成', note: '讀完年報' };
const topic = (/** @type {string} */ id, /** @type {any[]} */ ...versions) => ({ id, title: `主題${id}`, versions });

test('清一則：頭尾空白與沒填的格子不留，認不得的欄位不收；錯在哪裡用中文講', () => {
  const dirty = JSON.parse('{"id":"a","title":" 日本股市 ","extra":1,"__proto__":{"x":1},"versions":[{"date":"2026-09-01","view":" 慢慢買\\n不追高 ","why":" ","how":null,"extra":1,"__proto__":{"view":"y"}}]}');
  assert.deepEqual(cleanPhilosophy(dirty), { item: { id: 'a', title: '日本股市', versions: [{ date: '2026-09-01', view: '慢慢買\n不追高' }] }, errors: [] });
  const errorsOf = (/** @type {any} */ title, /** @type {any} */ versions) => cleanPhilosophy({ title, versions }, { limited: true }).errors.join('；');
  assert.equal(errorsOf(' ', [V1]), '主題沒有填');
  assert.equal(errorsOf('甲', [{ date: '2026-02-30', view: ' ' }]), '日期不對；看法沒有填');
  assert.equal(errorsOf('甲', [{ ...V1, how: 3 }]), '做法不是文字');
  assert.equal(errorsOf('字'.repeat(201), [{ ...V1, why: '字'.repeat(20_001) }]), '主題太長（最多 200 字，現在 201 字）；理由太長（最多 20,000 字，現在 20,001 字）');
  for (const none of [[], undefined, 'x']) assert.equal(errorsOf('甲', none), '沒有想法的內容');
});

test('還原備份與寫進帳本：壞的那一版點名或拿掉，好的留著；以前寫的再長也收', () => {
  const long = topic('a', { ...V1, why: '字'.repeat(30_000) });
  assert.deepEqual(validateImportItem('philosophy', long), { item: long, errors: [] });
  assert.match(validateImportItem('philosophy', topic('a', { view: '沒有日期' })).errors.join(), /日期不對/);
  // 編號不是文字：畫面轉字串時會丟錯，整個投資組合頁都打不開
  for (const id of [{ toString: 17 }, 7, null, '', undefined]) {
    assert.match(validateImportItem('philosophy', { ...topic('a', V1), id }).errors.join(), /id/, JSON.stringify(id));
  }
  const save = (/** @type {any} */ item, /** @type {'throw'|'strip'} */ mode) => sanitizeDbForWrite({ settings: {}, philosophy: [item] }, { mode }).philosophy;
  assert.deepEqual(save(topic('a', V2, V1), 'throw'), [topic('a', V2, V1)]);
  assert.throws(() => save(topic('a', V2, { view: '沒有日期' }), 'throw'), /philosophy\[0\].*日期不對/);
  assert.deepEqual(save(topic('a', V2, { view: '沒有日期' }), 'strip'), [topic('a', V2)]);
  for (const broken of [topic('a'), { ...topic('a', V1), title: '' }, { ...topic('a', V1), id: { toString: 17 } }]) assert.deepEqual(save(broken, 'strip'), []);
});

test('入口：新增、更新留著舊的、改錯字不多留、刪除，都真的寫進帳本', async () => {
  await replaceCollection('philosophy', []);
  const [status, first] = await send('POST', '', { title: '日本股市', version: V1 });
  assert.equal(status, 200);
  assert.deepEqual(await send('GET', '', undefined), [200, [{ id: first.id, title: '日本股市', versions: [V1] }]]);
  const [, second] = await send('PUT', `/${first.id}`, { title: '日股', version: V2, seen: philosophyMark(first) });
  assert.deepEqual(second, { id: first.id, title: '日股', versions: [V2, V1] });
  const [, fixed] = await send('PUT', `/${first.id}`, { title: '日股', version: { ...V2, view: '慢慢買進' }, fix: true, seen: philosophyMark(second) });
  assert.deepEqual(fixed.versions, [{ ...V2, view: '慢慢買進' }, V1]);
  assert.deepEqual(await ledger(), [fixed]);
  // 開關只認 true：'false'、1 當成要改掉的話，原本那一版就不見了
  let seen = fixed;
  for (const fix of ['false', 'true', 1, {}]) {
    const [, more] = await send('PUT', `/${first.id}`, { title: '日股', version: V2, fix, seen: philosophyMark(seen) });
    assert.deepEqual(more.versions, [V2, ...seen.versions]);
    seen = more;
  }
  assert.deepEqual(await send('DELETE', `/${first.id}`, undefined), [200, { ok: true }]);
  assert.deepEqual(await ledger(), []);
});

test('入口：看到的不是最新的就不存、講清楚；缺欄位、找不到也不動帳本', async () => {
  const now = topic('a', V2, V1);
  await replaceCollection('philosophy', [now]);
  const put = (/** @type {any} */ body, id = 'a') => send('PUT', `/${id}`, { title: '新', version: V2, ...body });
  // 只看到舊的那一版時新增：長得跟「改錯字」一樣，V2 會不見
  for (const seen of [...[topic('a', V1), { ...now, title: '舊主題' }, topic('a', V2, { ...V1, why: '還看不憧' })].map(philosophyMark), now, undefined]) for (const fix of [false, true]) {
    assert.deepEqual(await put({ seen, fix }), [409, { error: '這一則在別的視窗改過了。請先複製打好的字，重新整理後再改一次' }]);
  }
  assert.deepEqual(await put({ seen: philosophyMark(now), version: { date: '2026-09-01' } }), [400, { error: '看法沒有填' }]);
  assert.deepEqual(await put({ seen: philosophyMark(now), title: '' }), [400, { error: '主題沒有填' }]);
  assert.deepEqual(await put({ seen: philosophyMark(now) }, 'b'), [404, { error: '這一則已經刪掉了，請重新整理' }]);
  for (const bad of [{}, { title: '甲' }, { version: V1 }, { title: '字'.repeat(201), version: V1 }]) assert.equal((await send('POST', '', bad))[0], 400);
  assert.deepEqual(await ledger(), [now]);
});

test('指紋：格子的先後不算不同；少一版、動到任何一格、換主題都不同', () => {
  const now = topic('a', V2, V1), same = topic('a', Object.fromEntries(Object.entries(V2).reverse()), V1);
  assert.equal(philosophyMark(/** @type {any} */ (same)), philosophyMark(now));
  const others = [topic('a', V2), topic('a', V1, V2), { ...now, title: '主題b' }, topic('a', { ...V2, note: '' }, V1),
    ...Object.keys(V2).map(key => topic('a', { ...V2, [key]: '換' }, V1)), ...Object.keys(V1).map(key => topic('a', V2, { ...V1, [key]: '換' }))];
  assert.equal(new Set([now, ...others].map(philosophyMark)).size, others.length + 1);
});

// ---- 畫面 ----

/** @type {Record<string, any>} */
const API = { '/api/summary': { netWorth: 1_000_000, reminders: [], defaultFx: [], missingFx: [] }, '/api/settings': {}, '/api/cards': [], '/api/subscriptions': [], '/api/history': [],
  '/api/holdings': [{ id: 'h1', symbol: 'CSPX', layer: 'core', currency: 'USD', quantity: 1, price: 100, cost: 100 }], '/api/watchlist': [], '/api/research': [], '/api/portfolioSnapshots': [], '/api/accounts': [], '/api/ibTrades': [] };
/** @type {string[]} */ const calls = [];
/** 扣住重讀清單的那幾次，由考題決定誰先回來。 @type {((value?: any) => void)[] | null} */ let held = null;
/** @type {string[]} */ const asked = [];
let answer = true;
/** @type {any} */ let app;
const settle = async () => { for (let i = 0; i < 40; i++) await new Promise(r => setTimeout(r, 1)); };
const el = (/** @type {string} */ sel) => /** @type {any} */ (document.querySelector(sel));
const all = (/** @type {string} */ sel) => /** @type {any[]} */ ([...document.querySelectorAll(sel)]);
const text = (/** @type {any} */ node) => String((typeof node === 'string' ? el(node) : node)?.textContent ?? '').replace(/\s+/g, ' ').trim();
const go = async (/** @type {string} */ hash) => { location.hash = hash; await app.router(); await settle(); };
async function open(/** @type {any[]} */ ...topics) {
  held = null;   // 上一題中途失敗時可能還扣著，不放開的話這裡會一直等
  await replaceCollection('philosophy', topics);
  if (!app) {
    const win = /** @type {any} */ (new JSDOM('<!doctype html><html><body><nav id="nav"></nav><button id="snapshotBtn"></button><main id="view"></main><div id="modal-root"></div><div id="toast-root"></div></body></html>', { url: 'http://localhost/#ib', pretendToBeVisual: true }).window);
    win.confirm = (/** @type {string} */ message) => { asked.push(message); return answer; };
    for (const k of ['document', 'window', 'location', 'localStorage', 'HTMLElement', 'Element', 'Node', 'Event', 'CustomEvent', 'MutationObserver', 'requestAnimationFrame', 'getComputedStyle']) {
      Object.defineProperty(globalThis, k, { value: k === 'window' ? win : win[k], configurable: true, writable: true });
    }
    Object.defineProperty(globalThis, 'matchMedia', { configurable: true, writable: true, value: () => ({ matches: false }) });
    Object.defineProperty(globalThis, 'Chart', { configurable: true, writable: true, value: class { destroy() {} } });
    Object.defineProperty(globalThis, 'fetch', { configurable: true, writable: true, value: async (/** @type {string} */ url, /** @type {any} */ init) => {
      const path = String(url).split('?')[0], method = init?.method || 'GET';
      calls.push(`${method} ${path}`);
      const reply = (/** @type {any} */ body, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
      if (!path.startsWith('/api/philosophy')) return reply(method === 'GET' && Object.hasOwn(API, path) ? API[path] : {});
      const [status, body] = await send(method, path.slice('/api/philosophy'.length), init?.body && JSON.parse(init.body));
      if (method === 'GET' && held) { const waiting = held; const fail = await new Promise(resolve => waiting.push(resolve)); if (fail) return reply({ error: '合成的讀取失敗' }, 500); }
      return reply(body, status);
    } });
    app = await import('../public/app.js');
    await app.bootSettled;
  }
  el('#modal-root').replaceChildren(); el('#toast-root').replaceChildren();
  await go('#ib');
  calls.length = 0; asked.length = 0; answer = true;
}
const type = (/** @type {Record<string, string>} */ values) => {
  for (const [name, value] of Object.entries(values)) {
    const field = el(`.ph-form [name="${name}"]`);
    field.value = value;
    field.dispatchEvent(new /** @type {any} */ (globalThis).Event('input', { bubbles: true }));
  }
};
const submit = async () => { el('.ph-form button[type="submit"]').click(); await settle(); };
const opened = () => all('.ph-topic[open]').map(node => text(node.querySelector('b')));
const toast = () => text('#toast-root');

test('頁面上：在三張卡下面、紀律檢查上面；最近更新的在前並攤開，使用者寫的字不會變成標籤', async () => {
  await open(topic('a', V2, V1), { id: 'b"<i>', title: '<b>粗</b>', versions: [{ date: '2026-12-01', view: '<img src=x>', how: 'a&b' }] }, topic('c', { ...V2, note: undefined }));
  assert.deepEqual(all('.ph-topic summary b').map(text), ['<b>粗</b>', '主題c', '主題a'], '同一天的後加的在前');
  assert.deepEqual(opened(), ['<b>粗</b>']);
  assert.equal(el('.ph-topic img[src="x"]'), null);
  assert.match(text('.ph-topic'), /2026\/12\/01<img src=x> 做法a&b 更新想法$/, '只有一版的沒有「以前的想法」');
  assert.equal(text(all('.ph-topic')[2].querySelector('[data-ph-old]')), '以前的想法 1 則');
  const blocks = all('#view > *'), at = blocks.findIndex(node => node.id === 'philosophyBlock');
  assert.ok(blocks.findIndex(node => node.matches('.cards')) < at);
  assert.match(text(blocks[at + 1].querySelector('h3')), /^紀律檢查/);
  await open();
  assert.match(text('.ph'), /^投資哲學新增想法 把你對市場的看法寫下來/);
});

test('新增：主題、日期、看法沒填不送；存好只重畫這一塊，攤開新的那一則、焦點在它的「更新想法」', async () => {
  await open(topic('a', { ...V1, date: '2027-01-01' }));
  const others = el('#view .cards');
  el('[data-ph-add]').click();
  assert.equal(text('#modal-root h2'), '新增想法');
  assert.equal(el('[data-ph-fix]'), null);
  for (const missing of [{ title: '', view: '看法' }, { title: '黃金', view: '' }]) { type(missing); await submit(); }
  assert.deepEqual(calls, []);
  type({ title: ' 黃金 ', date: '2026-12-19', view: '留一點就好', goal: '5%' });
  el('.ph-form button[type="submit"]').click(); el('.ph-form button[type="submit"]').click();
  await settle();
  assert.deepEqual(calls, ['POST /api/philosophy', 'GET /api/philosophy'], '連按只送一次；別的資料不重抓');
  assert.equal(text('#modal-root'), '');
  assert.equal(toast(), '「黃金」已經存好');
  assert.deepEqual(opened(), ['黃金'], '日期比較舊、排在後面，也是攤開它');
  assert.equal(document.activeElement, el('.ph-topic[open] [data-ph-edit]'));
  assert.equal(el('#view .cards'), others, '頁面其他地方沒有重畫');
});

test('更新：沒改內容不多留一版；改了就把之前的留著，「以前的想法」標出改了哪幾格', async () => {
  await open(topic('a', V1));
  el('[data-ph-edit]').click();
  assert.deepEqual(['title', 'view', 'why', 'how', 'goal', 'note'].map(name => el(`.ph-form [name="${name}"]`).value), ['主題a', '先觀察', '還看不懂', '', '', '']);
  type({ title: '改了主題', date: '2026-09-01' });
  await submit();
  assert.deepEqual(calls, []);
  assert.match(toast(), /想法沒有改/);
  type({ ...V2, why: '' });
  await submit();
  assert.deepEqual((await ledger())[0], { id: 'a', title: '改了主題', versions: [{ date: '2026-09-01', view: '慢慢買', goal: '占一成', note: '讀完年報' }, V1] });
  el('[data-ph-old]').click();
  assert.equal(text('#modal-root h2'), '改了主題：以前的想法');
  assert.deepEqual(all('.ph-history li').map(text), ['2026/09/01現在的想法 為什麼改：讀完年報 慢慢買 改了 理由 拿掉還看不懂長期目標 新加占一成', '2026/03/01 先觀察 理由還看不懂']);
});

test('只改錯字：不多留一版；沒動日期就留著原本那一天，「為什麼改」沒重寫就留著原本那一句', async () => {
  await open(topic('a', V2, V1));
  el('[data-ph-edit]').click();
  type({ view: '' });
  el('[data-ph-fix]').click(); await settle();
  assert.deepEqual(calls, [], '看法清空了一樣不送');
  type({ title: '日股', view: '慢慢買進' });
  el('[data-ph-fix]').click(); await settle();
  assert.deepEqual(await ledger(), [{ id: 'a', title: '日股', versions: [{ ...V2, view: '慢慢買進' }, V1] }]);
  assert.match(toast(), /「日股」已經改好，沒有多留一版；日期留著原本的 2026\/09\/01$/);
  el('[data-ph-edit]').click();
  type({ date: '2026-08-31', note: '讀完兩份年報' });
  el('[data-ph-fix]').click(); await settle();
  assert.deepEqual((await ledger())[0].versions[0], { ...V2, view: '慢慢買進', date: '2026-08-31', note: '讀完兩份年報' });
  assert.match(toast(), /沒有多留一版$/);
});

test('只改錯字：特地把日期選成今天就改成今天；什麼都沒動就不送，也不說改好了', async () => {
  await open(topic('a', V1));
  el('[data-ph-edit]').click();
  const today = el('.ph-form [name="date"]').value;
  assert.notEqual(today, V1.date);
  el('[data-ph-fix]').click(); await settle();
  assert.deepEqual(calls, []);
  assert.equal(toast(), '沒有改到東西，日期留著原本的 2026/03/01');
  type({ date: '2026-08-31' }); type({ date: today });
  el('[data-ph-fix]').click(); await settle();
  assert.deepEqual((await ledger())[0].versions, [{ ...V1, date: today }]);
});

test('別的視窗改過了：講清楚、視窗與打好的字留著、可以再按；帳本不動', async () => {
  await open(topic('a', V1));
  el('[data-ph-edit]').click();
  type({ view: '我剛打的' });
  const newer = topic('a', V2, V1);
  await replaceCollection('philosophy', [newer]);
  await submit();
  assert.match(toast(), /沒有存成：這一則在別的視窗改過了/);
  assert.equal(el('.ph-form [name="view"]').value, '我剛打的');
  await submit();
  assert.deepEqual(calls, ['PUT /api/philosophy/a', 'PUT /api/philosophy/a']);
  assert.deepEqual(await ledger(), [newer]);
});

test('關視窗：打了字要先問，沒打字直接關；點到外面不會關', async () => {
  await open(topic('a', V1));
  const press = () => el('#modal-root .x-close').click();
  el('[data-ph-edit]').click(); press();
  assert.deepEqual([text('#modal-root'), asked.length], ['', 0]);
  el('[data-ph-edit]').click();
  type({ why: '打到一半' });
  const outside = el('#modal-root .modal-bg');
  for (const name of ['mousedown', 'mouseup', 'click']) outside.dispatchEvent(new /** @type {any} */ (globalThis).window.MouseEvent(name, { bubbles: true }));
  assert.ok(el('.ph-form'));
  answer = false; press();
  assert.deepEqual([el('.ph-form [name="why"]').value, asked], ['打到一半', ['打好的字還沒存，確定要關掉嗎？']]);
  answer = true; press();
  assert.equal(text('#modal-root'), '');
});

test('視窗開著換到別頁再存：存得進去，不會畫到那一頁上', async () => {
  await open(topic('a', V1));
  el('[data-ph-edit]').click();
  await go('#subscriptions');
  const page = text('#view');
  type({ view: '換頁之後存的' });
  await submit();
  assert.equal((await ledger())[0].versions.length, 2);
  assert.equal(text('#view'), page);
  await go('#ib');
  assert.match(text('.ph-topic'), /換頁之後存的/);
});

test('每一格都寫到上限、已經存了很多版：照樣能更新、能改錯字', async () => {
  const full = '字'.repeat(20_000), long = (/** @type {number} */ year) => ({ date: `${year}-01-01`, view: full, why: full, how: full, goal: full, note: full });
  await open(topic('a', long(2025), long(2024), long(2023), long(2022)));
  for (const [button, key] of [['button[type="submit"]', 'view'], ['[data-ph-fix]', 'why']]) {
    el('[data-ph-edit]').click();
    type({ [key]: `改${full.slice(1)}`, note: full });
    el(`.ph-form ${button}`).click(); await settle();
    assert.doesNotMatch(toast(), /沒有存成/);
    const { versions } = (await ledger())[0];
    assert.deepEqual([versions.length, versions[0][key][0]], [5, '改']);
  }
});

test('整頁還在重新載入時存好一則：先發的那一份晚回來，畫面還是剛存的', async () => {
  for (const order of [[1, 0], [0, 1]]) {
    await open(topic('a', V1));
    el('[data-ph-edit]').click();
    held = [];
    const loading = app.router(); await settle();
    type({ view: '剛存的' }); await submit();
    const waiting = held; held = null;
    assert.equal(waiting.length, 2);
    for (const i of order) { waiting[i](); await settle(); }
    await loading;
    assert.match(text('.ph-topic'), /剛存的/, `回來的順序 ${order}`);
  }
});

test('連存兩則：先存的那次重讀比較晚回來，不會把畫面蓋回舊的；重讀失敗要說', async () => {
  await open(topic('a', V1), topic('b', V2));
  const save = async (/** @type {string} */ id, /** @type {string} */ view) => { el(`[data-ph-edit="${id}"]`).click(); type({ view }); await submit(); };
  held = [];
  await save('a', '第一次'); await save('b', '第二次');
  const [first, second] = held;
  second(); await settle();
  assert.deepEqual(opened(), ['主題b']);
  first(); await settle();
  assert.deepEqual(opened(), ['主題b']);
  el('#toast-root').replaceChildren(); held = [];
  await save('a', '第三次');
  held[0]('fail'); held = null; await settle();
  assert.match(toast(), /已經更新.*存好了，但畫面沒有更新，請重新整理：合成的讀取失敗/);
  assert.match(text('.ph'), /第二次/, '原本的畫面留著');
  await go('#ib');   // 上一次沒有重畫成功，要先重讀才能再改同一則
  el('#toast-root').replaceChildren(); held = [];
  await save('a', '第四次'); await save('b', '第五次');
  const [broken, good] = held; held = null;
  broken('fail'); await settle(); good(); await settle();
  assert.doesNotMatch(toast(), /畫面沒有更新/, '比較新的那一次還在路上，會畫');
  assert.match(text('.ph'), /第五次/);
});

test('存好正在重讀時，開了別的視窗或移到頁面別處：重讀回來不搶焦點', async () => {
  await open(topic('a', V1));
  const late = async (/** @type {() => any} */ meanwhile) => {
    held = [];
    el('[data-ph-edit]').focus(); el('[data-ph-edit]').click(); type({ view: `第 ${calls.length} 次` }); await submit();
    await meanwhile();
    held[0](); held = null; await settle();
  };
  await late(async () => { el('[data-ph-add]').click(); await settle(); el('.ph-form [name="title"]').focus(); });
  assert.equal(document.activeElement, el('.ph-form [name="title"]'));
  el('#modal-root .x-close').click();
  await late(async () => { el('[data-ph-add]').click(); await settle(); /** @type {any} */ (document.activeElement).blur(); });
  assert.equal(document.activeElement, document.body, '點到視窗的空白處，焦點在 body，也不能跳到後面');
  el('#modal-root .x-close').click();
  const elsewhere = all('#view button').find(button => !button.closest('#philosophyBlock'));
  await late(() => elsewhere.focus());
  assert.equal(document.activeElement, elsewhere);
  await late(() => {});
  assert.equal(document.activeElement, el('.ph-topic[open] [data-ph-edit]'));
});

test('存好正在重讀時，又刪掉別的一則：先前那次重讀不會把它畫回來', async () => {
  await open(topic('a', V1), topic('b', V2));
  held = [];
  el('[data-ph-edit="a"]').click(); type({ view: '改過' }); await submit();
  const [late] = held;
  held = null;
  el('[data-ph-del="b"]').click(); await settle();
  assert.deepEqual(all('.ph-topic').length, 1);
  late(); await settle();
  assert.deepEqual(all('.ph-topic').length, 1);
});

test('刪除：先問，講明連以前的也會刪；按取消不動', async () => {
  await open(topic('a', V2, V1), topic('b', V1));
  answer = false;
  el('[data-ph-del="a"]').click(); await settle();
  assert.deepEqual([asked, (await ledger()).length], [['確定要刪除「主題a（連同以前的 1 則想法）」嗎？此動作無法復原。'], 2]);
  answer = true;
  el('[data-ph-del="b"]').click(); await settle();
  assert.equal(asked[1], '確定要刪除「主題b」嗎？此動作無法復原。');
  assert.deepEqual((await ledger()).map(each => each.id), ['a']);
  assert.deepEqual(all('.ph-topic').length, 1);
});
