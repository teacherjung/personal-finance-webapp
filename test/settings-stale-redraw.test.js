// @ts-check
// 設定頁：整頁重畫讀資料的途中有這一頁的存檔時，畫出來的要等於存檔，不改字再按一次儲存也不會把舊值寫回去（FIN-143）。
// 做法同 test/daily-numbers-ui.test.js：jsdom 給全域、fetch 假櫃檯、真的 import 整張 app.js。不可與別的考題合檔。
// 假櫃檯的檢查與投影用後端真的 sanitizeSettings、projectSettings；合併照 lib/repo.js 的 updateSettings 仿寫。
// 守不到：真瀏覽器的排版；這一頁以外的寫入（別的分頁或裝置、別頁、開機自動更新，待辦 FIN-144）。
/* global document, location */   // boot() 把 jsdom 的 document 定到 globalThis（node --test 每檔一個行程）
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';
import { sanitizeSettings } from '../lib/schema.js';
import { projectSettings } from '../lib/secret-fields.js';
import { fakeOverview } from './helpers/overview-fake.js';

/** @type {Record<string, any>} */
const API = {
  '/api/summary': { cashflow: { month: '2026-08', income: 0, expense: 0, net: 0 }, overview: fakeOverview(), cashflowHistory: [], snapshots: [], goalTrack: null, reminders: [],
    ib: { totalPnl: 0, totalValue: 0, count: 0, hasLoan: false }, subscriptions: { monthly: 0, count: 0, yearly: 0 }, netWorth: 0, assets: 0, liabilities: 0, byClass: {}, defaultFx: [], missingFx: [] },
  '/api/insights': { seenAt: null, prevSeenAt: null, calm: true, reminders: { new: [], ongoing: [], cleared: [] }, tierChanges: [], windows: {}, sinceLast: null },
  '/api/accounts': [], '/api/cards': [], '/api/transactions': [], '/api/subscriptions': [], '/api/history': [],
  '/api/categories': { 飲食: ['超市'], 其他: [] }, '/api/income-categories': {}, '/api/transfer-subcategories': [],
  '/api/statement/health': { items: [], dismissed: 0 }, '/api/statement/rules': { rules: null }, '/api/statement/learned/orphans': { items: [], total: 0 },
};
const SETTINGS0 = () => ({
  emergencyFundMonths: 6, netWorthTarget: 7000000, allocationDriftPct: 5,
  ibConcentrationPct: 5, equityCapPct: 90, countryCapPct: 15, chinaCapPct: 15, levCapPct: 1.3, ibMaintenancePct: 25,
  usdTwd: 32.5, fxTwd: { GBP: 40.1, JPY: 0.21 }, ibIdleCashAlert: 1000, fxHigh: 32, fxLow: 28,
  ib: { flexQueryId: '700001', flexToken: '' }, taishinSecPdfPassword: '', aiApiKey: '',
  rememberedStatementPasswords: JSON.stringify(['合成甲', '合成乙']),
  aiDualRead: true, aiAskBeforeSend: false, aiCapPerBill: 6, aiCapPerDay: 20,
});
/** 假存檔（含機密原文）；只有投影後的那一份會回給前端。 @type {any} */
let store = SETTINGS0();
/** 下一次該類請求要等誰放行；照先後各扣一個。before＝寫入（或取值）之前，after＝之後、回應之前。 */
const hold = { putBefore: /** @type {Promise<void>[]} */ ([]), putAfter: /** @type {Promise<void>[]} */ ([]), getBefore: /** @type {Promise<void>[]} */ ([]), getAfter: /** @type {Promise<void>[]} */ ([]), clearBefore: /** @type {Promise<void>[]} */ ([]) };
/** 下一次 PUT：fail＝失敗、沒有寫入；lost＝已經寫入、回應沒回來。 @type {''|'fail'|'lost'} */
let badPut = '';
/** 設了就讓下一次設定讀取失敗（開關失敗後向存檔核對的那一次）。 */
let failGet = false;
/** 前端讀了幾次設定。 */
let reads = 0;

/** @type {any} */ let app;
async function boot() {
  if (app) return;
  const dom = new JSDOM('<!doctype html><html><body><nav id="nav"></nav><button id="snapshotBtn"></button><main id="view"></main><div id="modal-root"></div><div id="toast-root"></div></body></html>',
    { url: 'http://localhost/#dashboard', pretendToBeVisual: true });
  const win = /** @type {any} */ (dom.window);
  for (const k of ['document', 'window', 'location', 'localStorage', 'HTMLElement', 'Element', 'Node', 'Event', 'CustomEvent', 'MutationObserver', 'requestAnimationFrame', 'getComputedStyle']) {
    Object.defineProperty(globalThis, k, { value: k === 'window' ? win : win[k], configurable: true, writable: true });
  }
  Object.defineProperty(globalThis, 'Chart', { configurable: true, writable: true, value: class { destroy() {} } });
  Object.defineProperty(globalThis, 'fetch', { configurable: true, writable: true, value: async (/** @type {string} */ url, /** @type {any} */ init) => {
    const path = String(url).split('?')[0], method = init?.method || 'GET';
    let body = method === 'GET' && Object.hasOwn(API, path) ? API[path] : {};
    if (path === '/api/settings' && method === 'PUT') {
      const patch = sanitizeSettings(JSON.parse(String(init.body)));
      await hold.putBefore.shift();
      const bad = badPut; badPut = '';
      if (bad === 'fail') return new Response(JSON.stringify({ error: '合成失敗' }), { status: 500, headers: { 'Content-Type': 'application/json' } });
      store = { ...store, ...patch, ib: { ...store.ib, ...(patch.ib || {}) }, fxTwd: { ...store.fxTwd, ...(patch.fxTwd || {}) } };
      body = structuredClone(projectSettings(store));
      await hold.putAfter.shift();
      if (bad === 'lost') throw new TypeError('合成斷線');
    } else if (path === '/api/settings') {
      reads++;
      if (failGet) { failGet = false; throw new TypeError('合成斷線'); }
      await hold.getBefore.shift();
      body = structuredClone(projectSettings(store));
      await hold.getAfter.shift();
    } else if (path === '/api/statement/password/clear') {
      await hold.clearBefore.shift();
      store = { ...store, rememberedStatementPasswords: '' };
      body = { ok: true, count: 0 };
    }
    return new Response(JSON.stringify(body), { status: 200, headers: { 'Content-Type': 'application/json' } });
  } });
  app = await import('../public/app.js');
  await app.bootSettled;
  await settle();
}
const realTimeout = globalThis.setTimeout;   // 題名關鍵字「存檔一直沒有結果」會換掉計時器，等畫面靜下來要用真的那一個
const settle = async () => { for (let i = 0; i < 30; i++) await new Promise(r => realTimeout(r, 1)); };
const deferred = () => { let release = () => {}; const promise = /** @type {Promise<void>} */ (new Promise(r => { release = () => r(undefined); })); return { promise, release }; };
const el = (/** @type {string} */ id) => /** @type {any} */ (document.getElementById(id));
const go = async (/** @type {string} */ hash) => { location.hash = hash; await app.router(); await settle(); };
/** 畫面上那一格現在是什麼：勾選框看有沒有勾、密碼欄看提示字（值永遠是空的）、輸入格看值、其他看文字。 @param {string} id */
const look = (id) => {
  const n = el(id);
  if (!n) return null;
  if (n.type === 'checkbox') return n.checked;
  if (n.type === 'password') return n.placeholder;
  return 'value' in n && n.tagName !== 'BUTTON' ? n.value : String(n.textContent).trim();
};
const looks = (/** @type {Record<string, any>} */ want) => Object.fromEntries(Object.keys(want).map(id => [id, look(id)]));
const stored = (/** @type {Record<string, any>} */ want) => Object.fromEntries(Object.keys(want).map(k => [k, store[k]]));
const type = (/** @type {string} */ id, /** @type {any} */ v) => { const n = el(id); n.value = String(v); n.dispatchEvent(new /** @type {any} */ (globalThis).Event('input', { bubbles: true })); };
const change = (/** @type {string} */ id, /** @type {any} */ v) => { type(id, v); el(id).dispatchEvent(new /** @type {any} */ (globalThis).Event('change', { bubbles: true })); };
const click = (/** @type {string} */ id) => el(id).click();

const PW_SET = '已設定，留空＝不變更';
/**
 * 可以改的格子一張卡一列，密碼類在 SECRETS。from／to＝畫面上那幾格改之前與存好之後的樣子；kept＝存檔裡的新值；
 * again＝不改任何字再按一次儲存（開關與上限沒有另外的儲存鍵，就沒有這一步）。
 * @type {{ name: string, edit: () => void, save: () => void, again?: () => void, from: Record<string, any>, to: Record<string, any>, kept: Record<string, any>, seed?: any }[]}
 */
const CARDS = [
  { name: '緊急預備金', edit: () => type('emergencyFundMonths', 9), save: () => click('saveEfund'), again: () => click('saveEfund'),
    from: { emergencyFundMonths: '6' }, to: { emergencyFundMonths: '9' }, kept: { emergencyFundMonths: 9 } },
  { name: '淨值目標', edit: () => type('netWorthTargetWan', 1700), save: () => click('saveGoal'), again: () => click('saveGoal'),
    from: { netWorthTargetWan: '700', netWorthTargetPreview: '換算為完整金額：7,000,000 元' },
    to: { netWorthTargetWan: '1700', netWorthTargetPreview: '換算為完整金額：17,000,000 元' }, kept: { netWorthTarget: 17000000 } },
  { name: '淨值目標（清空）', edit: () => type('netWorthTargetWan', ''), save: () => click('saveGoal'), again: () => click('saveGoal'),
    from: { netWorthTargetWan: '700' }, to: { netWorthTargetWan: '', netWorthTargetPreview: '留空後儲存，就會停止顯示目標追蹤。' }, kept: { netWorthTarget: null } },
  { name: '配置偏離提醒', edit: () => type('allocationDriftPct', 7), save: () => click('saveAlloc'), again: () => click('saveAlloc'),
    from: { allocationDriftPct: '5' }, to: { allocationDriftPct: '7' }, kept: { allocationDriftPct: 7 } },
  { name: '投資原則', save: () => click('savePrinciples'), again: () => click('savePrinciples'),
    edit: () => { type('ibConcentrationPct', 7); type('equityCapPct', 87); type('countryCapPct', 17); type('chinaCapPct', 7.5); type('levCapPct', 1.7); type('ibMaintenancePct', 27); },
    from: { ibConcentrationPct: '5', equityCapPct: '90', countryCapPct: '15', chinaCapPct: '15', levCapPct: '1.3', ibMaintenancePct: '25' },
    to: { ibConcentrationPct: '7', equityCapPct: '87', countryCapPct: '17', chinaCapPct: '7.5', levCapPct: '1.7', ibMaintenancePct: '27' },
    kept: { ibConcentrationPct: 7, equityCapPct: 87, countryCapPct: 17, chinaCapPct: 7.5, levCapPct: 1.7, ibMaintenancePct: 27 } },
  { name: '匯率與現金提醒（換匯區間與閒置現金）', save: () => click('saveFxCash'), again: () => click('saveFxCash'),
    edit: () => { type('ibIdleCashAlert', 1700); type('fxHigh', 33); type('fxLow', 27); },
    from: { ibIdleCashAlert: '1000', fxHigh: '32', fxLow: '28' }, to: { ibIdleCashAlert: '1700', fxHigh: '33', fxLow: '27' }, kept: { ibIdleCashAlert: 1700, fxHigh: 33, fxLow: 27 } },
  { name: 'IBKR 連線的 Query ID', edit: () => type('flexQueryId', '700777'), save: () => click('saveIb'), again: () => click('saveIb'),
    from: { flexQueryId: '700001' }, to: { flexQueryId: '700777' }, kept: { ib: { flexQueryId: '700777', flexToken: '' } } },
  { name: 'AI 雙讀開關', edit: () => {}, save: () => click('aiDualRead'), from: { aiDualRead: true }, to: { aiDualRead: false }, kept: { aiDualRead: false } },
  { name: 'AI 先問開關（打開）', edit: () => {}, save: () => click('aiAskBeforeSend'), from: { aiAskBeforeSend: false }, to: { aiAskBeforeSend: true }, kept: { aiAskBeforeSend: true } },
  { name: 'AI 先問開關（關掉）', seed: { aiAskBeforeSend: true }, edit: () => {}, save: () => click('aiAskBeforeSend'), from: { aiAskBeforeSend: true }, to: { aiAskBeforeSend: false }, kept: { aiAskBeforeSend: false } },
  { name: '單張上限', edit: () => {}, save: () => change('aiCapPerBill', 7), from: { aiCapPerBill: '6' }, to: { aiCapPerBill: '7' }, kept: { aiCapPerBill: 7 } },
  { name: '單日上限', edit: () => {}, save: () => change('aiCapPerDay', 27), from: { aiCapPerDay: '20' }, to: { aiCapPerDay: '27' }, kept: { aiCapPerDay: 27 } },
];
const card = (/** @type {string} */ name) => { const c = CARDS.find(x => x.name === name); assert.ok(c, name); return c; };

/** 記住現在這一版畫面，之後才分得出有沒有整頁重畫過（「載入中」不算畫好）。 */
const mark = () => { const old = el('saveEfund'); return { painted: () => Boolean(el('saveEfund')) && el('saveEfund') !== old }; };
/**
 * 發出整頁重畫，不等它畫完。gate 有給時，重畫那次設定讀取扣在 where（getAfter＝先取存檔值再扣住回應；getBefore＝還沒取值就扣住）。
 * @param {string} way @param {Promise<void>|null} gate @param {'getAfter'|'getBefore'} [where]
 */
async function startRerender(way, gate, where = 'getAfter') {
  if (way === 'away-back') {
    location.hash = '#dashboard'; await app.router(); await settle();
    if (gate) hold[where].push(gate);
    location.hash = '#settings';   // 交給 hashchange 那一次 router，只發一次設定讀取
  } else {
    if (gate) hold[where].push(gate);
    if (way === 'direct') { const { renderSettings } = await import('../public/modules/settings.js'); renderSettings(); }
    else app.router();
  }
  await settle();
}
const reset = () => { for (const q of Object.values(hold)) q.length = 0; badPut = ''; failGet = false; store = SETTINGS0(); };
/** 起點：存檔是舊值、重開設定頁、畫面也是舊值。 @param {{ from: Record<string, any>, seed?: any }} c */
async function openAt(c) {
  await boot();
  reset();
  Object.assign(store, c.seed || {});
  await go('#settings');
  assert.deepEqual(looks(c.from), c.from, '起始畫面');
}
/** 終點：畫面等於存檔、不改字再按一次也不會寫回舊值、重開設定頁還是新值。 @param {typeof CARDS[number]} c */
async function assertKept(c) {
  assert.deepEqual(looks(c.to), c.to, '畫面要等於存檔');
  assert.deepEqual(stored(c.kept), c.kept, '前提：存檔是新值');
  if (c.again) { c.again(); await settle(); assert.deepEqual(stored(c.kept), c.kept, '不改字再按一次儲存，不可以把舊值寫回去'); }
  await go('#dashboard'); await go('#settings');
  assert.deepEqual(looks(c.to), c.to, '重開設定頁還是新值');
}

const WAY_NAME = /** @type {Record<string,string>} */ ({ direct: '直接重畫', router: 'router 同頁重繪', 'away-back': '離頁再回來' });
// 每張卡都跑「直接重畫」的先後；其他重畫方式走的是同一個 renderSettings，由緊急預備金那張代表。
const CELLS = CARDS.flatMap(c => (c.name === '緊急預備金' ? ['direct', 'router', 'away-back'] : ['direct']).map(way => ({ c, way })));

for (const { c, way } of CELLS) {
  test(`重畫先發出、存檔先有結果｜${c.name}×${WAY_NAME[way]}`, async () => {
    const get = deferred(), put = deferred();
    try {
      await openAt(c);
      const page = mark();
      if (way === 'direct') {   // 重畫還在路上時畫面沒變，使用者照樣改字、存檔
        await startRerender(way, get.promise);
        c.edit(); c.save(); await settle();
      } else {                  // 其他方式一開始重畫，畫面就換掉了：儲存只能先按、在路上
        hold.putBefore.push(put.promise);
        c.edit(); c.save(); await settle();
        await startRerender(way, get.promise);
        put.release(); await settle();
      }
      assert.deepEqual(stored(c.kept), c.kept, '前提：存檔已是新值');
      assert.equal(page.painted(), false, '前提：重畫還扣著');
      get.release(); await settle();
      assert.equal(page.painted(), true, '前提：真的整頁重畫過');
      await assertKept(c);
    } finally { get.release(); put.release(); await settle(); reset(); }
  });

  test(`重畫讀完了、存檔還沒有結果｜${c.name}×${WAY_NAME[way]}`, async () => {
    const put = deferred();
    try {
      await openAt(c);
      const page = mark();
      hold.putBefore.push(put.promise);
      c.edit(); c.save(); await settle();
      await startRerender(way, null);
      assert.equal(page.painted(), false, '存檔還沒有結果就先畫，畫出來的是舊值');
      put.release(); await settle();
      assert.equal(page.painted(), true, '存檔有結果就要畫');
      await assertKept(c);
    } finally { put.release(); await settle(); reset(); }
  });
}

// 密碼類的卡：畫面只看得到「有沒有設」。
const SECRETS = [
  { name: 'IBKR 連線的 Token', way: 'direct', act: () => { type('flexToken', 'synthetic-token-7'); click('saveIb'); },
    from: { flexToken: '貼上 token', clearFlexToken: null }, to: { flexToken: PW_SET, clearFlexToken: false } },
  { name: '台新證券密碼', way: 'direct', act: () => { type('taishinSecPw', 'synthetic-pw-7'); click('saveTaishinSecPw'); },
    from: { taishinSecPw: '通常是身分證字號', clearTaishinSecPw: null }, to: { taishinSecPw: PW_SET, clearTaishinSecPw: false } },
  { name: '台新證券密碼（清除）', way: 'direct', seed: { taishinSecPdfPassword: 'synthetic-pw-7' }, act: () => { click('clearTaishinSecPw'); click('saveTaishinSecPw'); },
    from: { taishinSecPw: PW_SET, clearTaishinSecPw: false }, to: { taishinSecPw: '通常是身分證字號', clearTaishinSecPw: null } },
  // 鑰匙存好會自己重畫一次；只有離開這一頁再回來時不會，才輪到在途的那次重畫決定畫面。
  { name: 'AI 解析鑰匙', way: 'away-back', act: () => { type('aiApiKey', 'synthetic-key-7'); click('saveAiApiKey'); },
    from: { aiApiKey: '貼上 API key（sk-ant- 開頭）', clearAiApiKey: null }, to: { aiApiKey: PW_SET, clearAiApiKey: false } },
];
for (const c of SECRETS) for (const saveFirst of [true, false]) test(`${saveFirst ? '重畫先發出、存檔先有結果' : '重畫讀完了、存檔還沒有結果'}｜${c.name}×${WAY_NAME[c.way]}`, async () => {
  const get = deferred(), put = deferred();
  try {
    await openAt(c);
    const page = mark();
    hold.putBefore.push(put.promise);
    c.act(); await settle();
    await startRerender(c.way, saveFirst ? get.promise : null);
    put.release(); await settle();
    get.release(); await settle();
    assert.equal(page.painted(), true, '前提：真的整頁重畫過');
    assert.deepEqual(looks(c.to), c.to, '畫面要等於存檔');
  } finally { get.release(); put.release(); await settle(); reset(); }
});

const PW_COUNT = (/** @type {number} */ n) => new RegExp(`目前記住 ${n} 組`);
const viewText = () => String(el('view').textContent).replace(/\s+/g, ' ');
for (const clearFirst of [true, false]) test(`清除記住的密碼還在路上時離頁再回來：不可以又畫出清掉的組數（${clearFirst ? '清除先有結果' : '重畫先讀完'}）`, async () => {
  const get = deferred(), clear = deferred();
  try {
    await openAt(card('緊急預備金'));
    assert.match(viewText(), PW_COUNT(2), '前提：本來記了兩組');
    hold.clearBefore.push(clear.promise);
    click('clearStmtPws'); await settle();
    await startRerender('away-back', clearFirst ? get.promise : null);
    clear.release(); await settle();
    get.release(); await settle();
    assert.match(viewText(), PW_COUNT(0));
    assert.equal(el('clearStmtPws'), null, '沒有可以清的，按鈕就不在');
  } finally { get.release(); clear.release(); await settle(); reset(); }
});

for (const [what, second] of /** @type {[string, typeof CARDS[number]][]} */ ([
  ['兩張卡前後存', card('配置偏離提醒')],
  ['同一張卡連存兩次', { ...card('緊急預備金'), edit: () => type('emergencyFundMonths', 12), to: { emergencyFundMonths: '12' }, kept: { emergencyFundMonths: 12 } }],
])) test(`${what}、回應倒著到：等到兩次都有結果才畫`, async () => {
  const one = deferred(), two = deferred();
  const a = card('緊急預備金');
  try {
    await openAt(a);
    const page = mark();
    hold.putAfter.push(one.promise, two.promise);
    a.edit(); a.save(); await settle();
    second.edit(); second.save(); await settle();
    await startRerender('direct', null);
    two.release(); await settle();
    assert.equal(page.painted(), false, '前一次還沒有結果');
    one.release(); await settle();
    assert.equal(page.painted(), true, '前提：真的整頁重畫過');
    assert.deepEqual(looks({ ...a.to, ...second.to }), { ...a.to, ...second.to });
  } finally { one.release(); two.release(); await settle(); reset(); }
});

test('兩張卡都還在存、其中一張先失敗：還要等另一張有結果才畫', async () => {
  const one = deferred(), two = deferred();
  const a = card('緊急預備金'), b = card('配置偏離提醒');
  try {
    await openAt(a);
    const page = mark();
    hold.putBefore.push(one.promise, two.promise);
    a.edit(); a.save(); await settle();
    b.edit(); b.save(); await settle();
    await startRerender('direct', null);
    badPut = 'fail';
    two.release(); await settle();
    assert.equal(badPut, '', '前提：後一張真的失敗了');
    assert.equal(page.painted(), false, '前一張還沒有結果');
    one.release(); await settle();
    assert.equal(page.painted(), true, '前提：真的整頁重畫過');
    assert.deepEqual(looks({ ...a.to, ...b.from }), { ...a.to, ...b.from });
  } finally { one.release(); two.release(); await settle(); reset(); }
});

test('重讀設定的途中又存了另一張卡：還要再讀一次才畫', async () => {
  const first = deferred(), again = deferred();
  const a = card('緊急預備金'), b = card('配置偏離提醒');
  try {
    await openAt(a);
    const page = mark();
    await startRerender('direct', first.promise);
    a.edit(); a.save(); await settle();
    hold.getAfter.push(again.promise);
    first.release(); await settle();   // 這次重讀取到的值，比下面那張卡的存檔早
    b.edit(); b.save(); await settle();
    assert.equal(page.painted(), false, '前提：還在重讀');
    again.release(); await settle();
    assert.equal(page.painted(), true, '前提：真的整頁重畫過');
    assert.deepEqual(looks({ ...a.to, ...b.to }), { ...a.to, ...b.to });
  } finally { first.release(); again.release(); await settle(); reset(); }
});

// 失敗分兩種，畫面都要照存檔：沒寫進去＝舊值；寫進去了、只是回應沒回來＝新值。
for (const name of ['緊急預備金', '匯率與現金提醒（換匯區間與閒置現金）']) for (const bad of /** @type {const} */ (['fail', 'lost'])) for (const saveFirst of [true, false]) test(`儲存失敗（${bad === 'fail' ? '沒寫進去' : '寫進去了、回應沒回來'}）｜${name}：${saveFirst ? '重畫後讀完' : '重畫先讀完'}，畫面照存檔`, async () => {
  const get = deferred(), put = deferred();
  const c = card(name), want = bad === 'fail' ? c.from : c.to;
  try {
    await openAt(c);
    const page = mark();
    hold.putBefore.push(put.promise);
    badPut = bad;
    el('toast-root').replaceChildren();
    c.edit(); c.save(); await settle();
    await startRerender('direct', saveFirst ? get.promise : null);
    put.release(); await settle();
    assert.match(String(el('toast-root').textContent), /儲存失敗/, '前提：這次真的失敗');
    get.release(); await settle();
    assert.equal(page.painted(), true, '前提：真的整頁重畫過');
    assert.deepEqual(looks(want), want);
  } finally { get.release(); put.release(); await settle(); reset(); }
});

test('開關寫進去了但回應沒回來、連核對都讀不到：在途的重畫重讀之後照存檔畫，不停在「關」', async () => {
  const get = deferred();
  try {
    await openAt({ seed: { aiDualRead: false }, from: { aiDualRead: false } });
    await startRerender('direct', get.promise);
    badPut = 'lost'; failGet = true;
    click('aiDualRead'); await settle();
    assert.equal(look('aiDualRead'), false, '前提：核對不到先顯示關');
    get.release(); await settle();
    assert.equal(store.aiDualRead, true, '前提：其實寫進去了');
    assert.equal(look('aiDualRead'), true);
  } finally { get.release(); await settle(); reset(); }
});

test('存好之後、重畫取值之前，別處改了另一張卡：照讀到的畫，不拿存檔回應蓋過去', async () => {
  const get = deferred();
  const a = card('緊急預備金');
  try {
    await openAt(a);
    await startRerender('direct', get.promise, 'getBefore');
    a.edit(); a.save(); await settle();
    store.allocationDriftPct = 8;
    get.release(); await settle();
    assert.deepEqual(looks({ ...a.to, allocationDriftPct: '8' }), { ...a.to, allocationDriftPct: '8' });
  } finally { get.release(); await settle(); reset(); }
});

test('存檔一直沒有結果：設定頁等 5 秒就照讀到的畫，之後重畫不用再等；晚來的結果重開就看得到', async (t) => {
  const put = deferred();
  const c = card('緊急預備金');
  try {
    await openAt(c);
    t.mock.timers.enable({ apis: ['setTimeout'] });
    hold.putBefore.push(put.promise);
    c.edit(); c.save(); await settle();
    const page = mark();
    await startRerender('router', null);   // 不用「離頁再回來」：jsdom 的換頁通知也靠計時器，換掉就不會來
    assert.equal(page.painted(), false, '前提：在等存檔');
    t.mock.timers.tick(5_000); await settle();
    assert.equal(page.painted(), true, '不可以一直停在「載入中」');
    const next = mark();
    await startRerender('router', null);
    assert.equal(next.painted(), true, '等過一次的不再等');
    t.mock.timers.reset();
    put.release(); await settle();
    await go('#dashboard'); await go('#settings');
    assert.deepEqual(looks(c.to), c.to);
  } finally { t.mock.timers.reset(); put.release(); await settle(); reset(); }
});

test('讀的途中沒有存檔，設定只讀一次；存了一次，只多讀一次', async () => {
  const get = deferred();
  const c = card('緊急預備金');
  try {
    await openAt(c);
    c.edit(); c.save(); await settle();   // 重畫之前就有結果的存檔不算
    reads = 0;
    await startRerender('direct', null);
    assert.equal(reads, 1);
    await startRerender('direct', get.promise);
    c.save(); await settle();
    get.release(); await settle();
    assert.equal(reads, 3);
  } finally { get.release(); await settle(); reset(); }
});

test('等存檔的途中離開設定頁：存檔有結果之後，別頁不動', async () => {
  const put = deferred();
  const c = card('緊急預備金');
  try {
    await openAt(c);
    hold.putBefore.push(put.promise);
    c.edit(); c.save(); await settle();
    await startRerender('router', null);
    await go('#dashboard');
    const html = el('view').innerHTML;
    put.release(); await settle();
    assert.equal(store.emergencyFundMonths, 9, '前提：存檔有結果了');
    assert.equal(el('view').innerHTML, html);
  } finally { put.release(); await settle(); reset(); }
});
