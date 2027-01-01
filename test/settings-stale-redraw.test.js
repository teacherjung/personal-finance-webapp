// @ts-check
// 設定頁：整頁重畫讀資料的途中有這個分頁送出的設定存檔時，畫出來的要等於存檔，不改字再按一次儲存也不會把舊值寫回去（FIN-143）。
// 兩次重畫疊在一起時，較晚那次畫好之後，較早那次讀不到也不可以動畫面。
// IB Token 與證券密碼存好就照存檔換（FIN-162）；存好之後的重畫讀不到，不可以說成沒存好（FIN-163）；改店名、還原店名與體檢窗的動作（FIN-004），等結果時換頁、關窗、開別的窗、連按。
// 做法同 test/daily-numbers-ui.test.js：jsdom 給全域、fetch 假櫃檯、真的 import 整張 app.js。不可與別的考題合檔。
// 假櫃檯的檢查與投影用後端真的 sanitizeSettings、projectSettings；合併照 lib/repo.js 的 updateSettings 仿寫。
// 別的瀏覽器分頁或裝置改過設定，這一頁不會知道：按儲存只送這一頁動過的格子，存好照存檔換（FIN-144）。
// 一定要有數字的格子空著時，整張卡不送、說是哪一格。
// 匯率卡超過 5 秒才有結果，等的時候「現在用」那一行又換過了：最後跟存檔一樣，不換回舊的，存過的手填匯率也不再送一次。
// 守不到：真瀏覽器的排版與它自己的排隊；別的分頁改了、這一頁還沒按儲存也沒重開時，畫面仍是舊的。
/* global document, location */   // boot() 把 jsdom 的 document 定到 globalThis（node --test 每檔一個行程）
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';
import { buildSummary } from '../lib/derive.js';
import { buildOverview } from '../lib/overview.js';
import { sanitizeSettings } from '../lib/schema.js';
import { projectSettings } from '../lib/secret-fields.js';
import { fakeOverview } from './helpers/overview-fake.js';

/** @type {Record<string, any>} */
const API = {
  '/api/summary': { cashflow: { month: '2026-08', income: 0, expense: 0, net: 0 }, overview: fakeOverview(), cashflowHistory: [], snapshots: [], goalTrack: null, reminders: [],
    allocation: { rows: [{ class: '現金', value: 0, targetPct: 100, diff: 0 }], total: 0, accounts: [] }, ib: { totalPnl: 0, totalValue: 0, count: 0, hasLoan: false }, subscriptions: { monthly: 0, count: 0, yearly: 0 }, netWorth: 0, assets: 0, liabilities: 0, byClass: {}, defaultFx: [], missingFx: [] },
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
/** 下一次該類請求要等誰放行；照先後各扣一個。before＝寫入（或取值）之前，after＝之後、回應之前。put／get＝設定，clear＝清除密碼，auto＝開機自動更新，act＝改店名、還原店名、體檢窗裡的動作。tx＝記錄、cat＝支出分類、health＝體檢清單：這三種扣住時值已經取好，只用來讓那次讀取晚到或失敗。 */
const hold = { putBefore: /** @type {Promise<void>[]} */ ([]), putAfter: /** @type {Promise<void>[]} */ ([]), getBefore: /** @type {Promise<void>[]} */ ([]), getAfter: /** @type {Promise<void>[]} */ ([]), clearBefore: /** @type {Promise<void>[]} */ ([]), autoBefore: /** @type {Promise<void>[]} */ ([]),
  txBefore: /** @type {Promise<void>[]} */ ([]), catBefore: /** @type {Promise<void>[]} */ ([]), actBefore: /** @type {Promise<void>[]} */ ([]), healthBefore: /** @type {Promise<void>[]} */ ([]), orphansBefore: /** @type {Promise<void>[]} */ ([]) };
/** 改店名、體檢窗那幾個動作，下一次的回應另外帶什麼。 @type {any[]} */
const actSays = [];
/** 下一次 PUT：fail＝失敗、沒有寫入；lost＝已經寫入、回應沒回來。 @type {''|'fail'|'lost'} */
let badPut = '';
/** 設了就讓下一次設定讀取失敗。 */
let failGet = false;
/** 前端讀了幾次設定、抓了幾次報價。 */
let reads = 0, quotes = 0;
/** 前端送出的寫入，照先後：puts＝存設定的內容（後端檢查之前的），acts＝act 那幾種的 [方法, 路徑, 內容]。 @type {any[]} */
let puts = [], acts = [];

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
  /** 扣著的那幾個被拒絕時：TypeError＝連線斷了，照瀏覽器那樣往外丟；別的＝伺服器回的失敗。 @param {string} url @param {any} init */
  const serve = async (url, init) => {
    const path = String(url).split('?')[0], method = String(init?.method || 'GET').toUpperCase();   // 轉大寫：真的 fetch 對 get、head、post、put、delete 就是這樣送
    if (path === '/api/quotes') quotes++;
    let body = method === 'GET' && Object.hasOwn(API, path) ? API[path] : {};
    if (path === '/api/settings' && method === 'PUT') {
      const raw = JSON.parse(String(init.body)), patch = sanitizeSettings(raw);
      puts.push(raw);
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
    } else if (path === '/api/db') {
      body = { accounts: [], settings: structuredClone(projectSettings(store)) };
    } else if (path === '/api/statement/password/clear' && method === 'POST') {
      await hold.clearBefore.shift();
      store = { ...store, rememberedStatementPasswords: '' };
      body = { ok: true, count: 0 };
    } else if (path === '/api/quotes/refresh-auto') {
      await hold.autoBefore.shift();
    } else if (path === '/api/statement/health' && method === 'GET') {
      await hold.healthBefore.shift();
    } else if (path === '/api/statement/learned/orphans') {
      await hold.orphansBefore.shift();
    } else if (['/api/statement/rename-store', '/api/statement/health/dismiss', '/api/statement/apply-category', '/api/learned/delete'].includes(path)) {
      acts.push([method, path, JSON.parse(String(init.body))]);
      await hold.actBefore.shift();
      body = { changed: 1, ...actSays.shift() };
    } else if (path === '/api/transactions') {
      await hold.txBefore.shift();
    } else if (path === '/api/categories' && method === 'GET') {
      await hold.catBefore.shift();
    }
    return new Response(JSON.stringify(body), { status: 200, headers: { 'Content-Type': 'application/json' } });
  };
  Object.defineProperty(globalThis, 'fetch', { configurable: true, writable: true, value: (/** @type {string} */ url, /** @type {any} */ init) => serve(url, init).catch((e) => {
    if (e instanceof TypeError) throw e;
    return new Response(JSON.stringify({ error: e.message }), { status: 500, headers: { 'Content-Type': 'application/json' } });
  }) });
  app = await import('../public/app.js');
  await app.bootSettled;
  await settle();
}
const realTimeout = globalThis.setTimeout;   // 有的題會換掉計時器，等畫面靜下來要用真的那一個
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
 * 可以改的格子一張卡一列；密碼類在 SECRETS，手填匯率在 test/daily-numbers-ui.test.js 的匯率十二格。from／to＝畫面上那幾格改之前與存好之後的樣子；kept＝存檔裡的新值；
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
const reset = () => { for (const q of Object.values(hold)) q.length = 0; badPut = ''; failGet = false; puts = []; acts = []; store = SETTINGS0(); };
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
  test(`存檔先有結果、重畫才讀完｜${c.name}×${WAY_NAME[way]}`, async () => {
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

test('重畫先發出、讀的途中才按儲存、讀完時存檔還沒有結果：等到有結果才畫', async () => {
  const get = deferred(), put = deferred();
  const c = card('緊急預備金');
  try {
    await openAt(c);
    const page = mark();
    await startRerender('direct', get.promise);
    hold.putBefore.push(put.promise);
    c.edit(); c.save(); await settle();
    get.release(); await settle();
    assert.equal(page.painted(), false, '存檔還沒有結果就先畫，畫出來的是舊值');
    put.release(); await settle();
    assert.equal(page.painted(), true, '存檔有結果就要畫');
    await assertKept(c);
  } finally { get.release(); put.release(); await settle(); reset(); }
});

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
for (const c of SECRETS) for (const saveFirst of [true, false]) test(`${saveFirst ? '存檔先有結果、重畫才讀完' : '重畫讀完了、存檔還沒有結果'}｜${c.name}×${WAY_NAME[c.way]}`, async () => {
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

test('兩張卡前後存、回應倒著到：等到兩次都有結果才畫', async () => {
  const one = deferred(), two = deferred();
  const a = card('緊急預備金'), b = card('配置偏離提醒');
  try {
    await openAt(a);
    const page = mark();
    hold.putAfter.push(one.promise, two.promise);
    a.edit(); a.save(); await settle();
    b.edit(); b.save(); await settle();
    await startRerender('direct', null);
    two.release(); await settle();
    assert.equal(page.painted(), false, '前一次還沒有結果');
    one.release(); await settle();
    assert.equal(page.painted(), true, '前提：真的整頁重畫過');
    assert.deepEqual(looks({ ...a.to, ...b.to }), { ...a.to, ...b.to });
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

for (const done of [true, false]) test(`重讀設定的途中又存了另一張卡（重讀回來時${done ? '已經有' : '還沒有'}結果）：還要再讀一次才畫`, async () => {
  const first = deferred(), again = deferred(), put = deferred();
  const a = card('緊急預備金'), b = card('配置偏離提醒');
  try {
    await openAt(a);
    const page = mark();
    await startRerender('direct', first.promise);
    a.edit(); a.save(); await settle();
    hold.getAfter.push(again.promise);
    first.release(); await settle();   // 這次重讀取到的值，比下面那張卡的存檔早
    if (!done) hold.putBefore.push(put.promise);
    b.edit(); b.save(); await settle();
    assert.equal(page.painted(), false, '前提：還在重讀');
    again.release(); await settle();
    if (!done) { assert.equal(page.painted(), false, '後一張還沒有結果'); put.release(); await settle(); }
    assert.equal(page.painted(), true, '前提：真的整頁重畫過');
    assert.deepEqual(looks({ ...a.to, ...b.to }), { ...a.to, ...b.to });
  } finally { first.release(); again.release(); put.release(); await settle(); reset(); }
});

test('資產配置頁改的提醒門檻還在路上就切到設定頁：等它有結果才畫，不改字再按一次儲存也不寫回舊值', async () => {
  const put = deferred();
  const c = card('配置偏離提醒');
  try {
    await openAt(c);
    await go('#assets');
    click('editTargets');
    type('tLimit', c.to.allocationDriftPct);
    hold.putBefore.push(put.promise);
    click('saveT'); await settle();
    assert.deepEqual([hold.putBefore.length, store.allocationDriftPct], [0, 5], '前提：存檔送出了、還沒寫進去');
    location.hash = '#settings'; await settle();
    assert.equal(el('saveAlloc'), null, '存檔還沒有結果就先畫，畫出來的是舊值');
    put.release(); await settle();
    await assertKept(c);
  } finally { put.release(); await settle(); el('modal-root').replaceChildren(); reset(); }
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

test('重讀設定失敗：照載入失敗處理，不可以拿存檔前讀到的那一份畫', async () => {
  const put = deferred();
  const c = card('緊急預備金');
  try {
    await openAt(c);
    const page = mark();
    hold.putBefore.push(put.promise);
    c.edit(); c.save(); await settle();
    await startRerender('router', null);
    failGet = true;
    put.release(); await settle();
    assert.equal(failGet, false, '前提：重讀那一次真的失敗了');
    assert.equal(page.painted(), false);
    assert.match(viewText(), /載入失敗/);
  } finally { put.release(); await settle(); reset(); }
});

test('存檔還沒有結果、第一次讀取就失敗：照樣說載入失敗，不等那次存檔', async () => {
  const put = deferred();
  const c = card('緊急預備金');
  try {
    await openAt(c);
    hold.putBefore.push(put.promise);
    c.edit(); c.save(); await settle();
    assert.equal(hold.putBefore.length, 0, '前提：存檔送出了，還沒有結果');
    failGet = true;
    app.router(); await settle();
    assert.equal(failGet, false, '前提：這次讀取真的失敗了');
    assert.match(viewText(), /載入失敗/);
  } finally { put.release(); await settle(); reset(); }
});

/** 扣住一次讀取，放行時失敗。 */
const lateFail = () => { const d = deferred(); const gate = d.promise.then(() => { throw new TypeError('合成斷線'); }); gate.catch(() => {}); return { release: d.release, gate }; };
/** 較早那次重畫會讀不到的地方：等到存檔之後的重讀，與第一次要讀的那幾份。 @type {[string, 'getBefore'|'txBefore'|'catBefore', boolean][]} */
const EARLY_FAILS = [['重讀', 'getBefore', true], ['第一次讀取（設定）', 'getBefore', false], ['第一次讀取（記錄）', 'txBefore', false], ['第一次讀取（支出分類）', 'catBefore', false]];
for (const [which, queue, again] of EARLY_FAILS) test(`較早那次重畫的${which}晚到又失敗，較晚那次已經畫好：畫面與打到一半的字都不動`, async () => {
  const put = deferred(), late = lateFail();
  const c = card('緊急預備金');
  let early = '還在路上';
  try {
    await openAt(c);
    if (again) { hold.putBefore.push(put.promise); c.edit(); c.save(); await settle(); }
    else hold[queue].push(late.gate);
    app.router().then(() => { early = '有結果了'; }); await settle();
    assert.match(viewText(), /載入中/, '前提：較早那次還在讀或在等');
    if (again) { hold[queue].push(late.gate); put.release(); await settle(); }
    await startRerender('direct', null);
    assert.ok(el('saveEfund'), '前提：較晚那次畫好了');
    assert.deepEqual([early, hold[queue].length], ['還在路上', 0], '前提：較早那次扣在會失敗的那一次讀取上');
    type('allocationDriftPct', 77);
    late.release(); await settle();
    assert.equal(early, '有結果了', '前提：較早那次真的有結果了');
    await assert.rejects(late.gate, /合成斷線/, '前提：而且是失敗');
    assert.equal(look('allocationDriftPct'), '77', '畫面變成：' + viewText().slice(0, 40));
  } finally { put.release(); late.release(); await settle(); reset(); }
});

test('三次重畫：中間那次已經畫好、最晚那次還在讀，最早那次這時失敗：畫面與打到一半的字都不動', async () => {
  const first = lateFail(), last = deferred();
  try {
    await openAt(card('緊急預備金'));
    hold.getBefore.push(first.gate);
    app.router(); await settle();
    assert.match(viewText(), /載入中/, '前提：最早那次還在讀');
    await startRerender('direct', null);
    assert.ok(el('saveEfund'), '前提：中間那次畫好了');
    type('allocationDriftPct', 77);
    await startRerender('direct', last.promise, 'getBefore');
    assert.equal(hold.getBefore.length, 0, '前提：最晚那次在讀');
    first.release(); await settle();
    await assert.rejects(first.gate, /合成斷線/, '前提：最早那次真的失敗');
    assert.equal(look('allocationDriftPct'), '77', '畫面變成：' + viewText().slice(0, 40));
  } finally { first.release(); last.release(); await settle(); reset(); }
});

test('三次重畫：中間那次讀到了但已被取代、最晚那次讀不到，最早那次最後才失敗：畫面要說載入失敗', async () => {
  const first = lateFail(), mid = deferred(), last = lateFail();
  try {
    await openAt(card('緊急預備金'));
    hold.getBefore.push(first.gate, mid.promise, last.gate);
    app.router(); await settle();
    const { renderSettings } = await import('../public/modules/settings.js');
    const middle = renderSettings().then(() => '沒丟錯', () => '失敗');
    await settle();
    const latest = renderSettings().catch(() => '失敗');
    await settle();
    mid.release(); await settle();
    assert.equal(await middle, '沒丟錯', '前提：中間那次讀到了');
    assert.match(viewText(), /載入中/, '前提：中間那次已被取代，沒有畫');
    last.release(); await settle();
    assert.equal(await latest, '失敗', '前提：最晚那次讀不到');
    first.release(); await settle();
    assert.match(viewText(), /載入失敗/, '畫面變成：' + viewText().slice(0, 40));
  } finally { first.release(); mid.release(); last.release(); await settle(); reset(); }
});

for (const again of [false, true]) test(`兩次重畫都讀不到（${again ? '等到存檔之後的重讀' : '第一次讀取'}）：畫面要說載入失敗，不可以停在「載入中」`, async () => {
  const put = deferred(), slow = deferred(), first = lateFail(), second = lateFail();
  const c = card('緊急預備金');
  try {
    await openAt(c);
    if (again) { hold.putBefore.push(put.promise); c.edit(); c.save(); await settle(); hold.getBefore.push(slow.promise); }   // 較早那次還沒讀完就被取代，之後才輪到它等存檔
    else hold.getBefore.push(first.gate, second.gate);
    app.router(); await settle();
    const { renderSettings } = await import('../public/modules/settings.js');
    const later = renderSettings().catch(() => '失敗');
    await settle();
    if (again) { slow.release(); await settle(); hold.getBefore.push(first.gate, second.gate); put.release(); await settle(); }
    first.release(); await settle();
    second.release(); await settle();
    assert.equal(await later, '失敗', '前提：較晚那次也讀不到');
    assert.match(viewText(), /載入失敗/);
  } finally { put.release(); slow.release(); first.release(); second.release(); await settle(); reset(); }
});

test('較晚那次讀到了、但照規則不畫，較早那次才失敗：錯誤照樣丟給發出它的人', async () => {
  const first = lateFail();
  let asked = 0;
  try {
    await openAt(card('緊急預備金'));
    const page = mark();
    hold.getBefore.push(first.gate);
    const { renderSettings } = await import('../public/modules/settings.js');
    const early = renderSettings().then(() => '沒丟錯', e => e.message); await settle();
    await renderSettings(() => ++asked === 1);   // 仿存分類之後的那次：發出時可以畫，讀完再問才說不畫
    assert.equal(asked, 2, '前提：讀完又問了一次');
    assert.deepEqual([hold.getBefore.length, page.painted()], [0, false], '前提：較早那次在讀、較晚那次沒有畫');
    first.release();
    assert.equal(await early, app.OFFLINE);
  } finally { first.release(); await settle(); reset(); }
});

test('兩次都是直接重畫、都讀不到：較早那次照樣把錯誤丟給發出它的人', async () => {
  const first = lateFail(), second = lateFail();
  const end = (/** @type {Promise<any>} */ p) => p.then(() => '沒丟錯', e => e.message);
  try {
    await openAt(card('緊急預備金'));
    hold.getBefore.push(first.gate, second.gate);
    const { renderSettings } = await import('../public/modules/settings.js');
    const early = end(renderSettings()); await settle();
    const later = end(renderSettings()); await settle();
    assert.equal(hold.getBefore.length, 0, '前提：兩次都扣在讀取上');
    second.release();
    assert.equal(await later, app.OFFLINE, '前提：較晚那次也讀不到');
    first.release();
    assert.equal(await early, app.OFFLINE);
  } finally { first.release(); second.release(); await settle(); reset(); }
});

test('匯率卡沒存成（儲存失敗、三種匯率都抓不到）：「現在用」那行照舊', async () => {
  try {
    await openAt(card('匯率與現金提醒（換匯區間與閒置現金）'));
    badPut = 'fail';
    el('toast-root').replaceChildren();
    click('saveFxCash'); await settle();
    assert.match(String(el('toast-root').textContent), /儲存失敗/, '前提：這次真的失敗');
    assert.equal(look('usdTwdNow'), '現在用 32.5');
    el('toast-root').replaceChildren();
    click('refreshFx'); await settle();   // 假櫃檯沒有報價
    assert.match(String(el('toast-root').textContent), /抓不到匯率/, '前提：三種都沒抓到');
    assert.equal(look('usdTwdNow'), '現在用 32.5');
  } finally { reset(); }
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
    t.mock.timers.tick(4_999); await settle();
    assert.equal(page.painted(), false, '還沒到 5 秒就放棄，慢一點的存檔會被畫回舊值');
    t.mock.timers.tick(1); await settle();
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

test('5 秒從存檔送出算起：存檔卡了 3 秒才重畫，再過 2 秒就畫', async (t) => {
  const put = deferred();
  const c = card('緊急預備金');
  try {
    await openAt(c);
    t.mock.timers.enable({ apis: ['setTimeout'] });
    hold.putBefore.push(put.promise);
    c.edit(); c.save(); await settle();
    t.mock.timers.tick(3_000); await settle();
    const page = mark();
    await startRerender('router', null);
    t.mock.timers.tick(1_999); await settle();
    assert.equal(page.painted(), false, '送出後還沒滿 5 秒');
    t.mock.timers.tick(1); await settle();
    assert.equal(page.painted(), true, '送出後滿 5 秒就要畫，不可以從重畫那一刻重新起算');
  } finally { t.mock.timers.reset(); put.release(); await settle(); reset(); }
});

test('一張卡一直沒有結果、等的途中又存了兩張：畫出來的是那兩張的新值', async (t) => {
  const stuck = deferred(), late = deferred();
  const a = card('緊急預備金'), b = card('配置偏離提醒'), c = card('單日上限');
  try {
    await openAt(a);
    t.mock.timers.enable({ apis: ['setTimeout'] });
    const page = mark();
    hold.putBefore.push(stuck.promise);
    a.edit(); a.save(); await settle();
    await startRerender('direct', null);
    b.edit(); b.save(); await settle();
    t.mock.timers.tick(1_000); await settle();
    hold.putBefore.push(late.promise);
    c.edit(); c.save(); await settle();
    t.mock.timers.tick(4_000); await settle();
    assert.equal(page.painted(), false, '放棄的只有等滿 5 秒的那一張');
    late.release(); await settle();
    assert.equal(page.painted(), true, '前提：真的整頁重畫過');
    assert.deepEqual(looks({ ...a.from, ...b.to, ...c.to }), { ...a.from, ...b.to, ...c.to });
  } finally { t.mock.timers.reset(); stuck.release(); late.release(); await settle(); reset(); }
});

test('匯率儲存超過 5 秒才有結果：先換上的新畫面，按鈕也鎖著；結果到了，那行字與手填欄跟著換', async (t) => {
  const put = deferred();
  const c = { from: { usdTwdNow: '還沒抓到，暫用預設 31', usdTwd: '' }, seed: { usdTwd: null } };
  try {
    await openAt(c);
    t.mock.timers.enable({ apis: ['setTimeout'] });
    const page = mark();
    hold.putBefore.push(put.promise);
    const oldRefresh = el('refreshFx');
    type('usdTwd', 31.7); click('saveFxCash'); await settle();
    assert.equal(oldRefresh.disabled, true, '前提：儲存還沒有結果，舊按鈕鎖著');
    await startRerender('direct', null);
    t.mock.timers.tick(5_000); await settle();
    assert.equal(page.painted(), true, '前提：真的整頁重畫過');
    assert.notEqual(el('refreshFx'), oldRefresh, '前提：換上了新按鈕');
    assert.deepEqual(looks(c.from), c.from, '前提：存檔還沒有結果');
    assert.deepEqual([el('refreshFx').disabled, el('saveFxCash').disabled], [true, true], '新按鈕沒鎖，晚到的回應會把那行字換回較舊的');
    const before = quotes;
    el('refreshFx').onclick(); await settle();
    assert.equal(quotes, before, '鎖著的時候不可以又去抓一次匯率');
    put.release(); await settle();
    assert.equal(look('usdTwdNow'), '現在用 31.7');
    assert.equal(el('usdTwd'), null, '存檔有匯率了，手填欄不在');
    assert.equal(store.usdTwd, 31.7);
    assert.deepEqual([el('refreshFx').disabled, el('saveFxCash').disabled], [false, false]);
    assert.equal(look('refreshFx'), '立即更新', '鎖著時被叫到，不可以留下「更新中…」');
  } finally { t.mock.timers.reset(); put.release(); await settle(); reset(); }
});

/** 匯率卡的三種寫入：從哪裡開始、按什麼、它自己寫進去的匯率（沒有就是這次沒寫匯率）。 @type {{ name: string, seed: any, press: () => void, writes?: number }[]} */
const RATE_WRITES = [
  { name: '手填的匯率', seed: { usdTwd: null }, press: () => { type('usdTwd', 30.2); click('saveFxCash'); }, writes: 30.2 },
  { name: '立即更新', seed: {}, press: () => click('refreshFx'), writes: 30.2 },
  { name: '只改提醒金額', seed: {}, press: () => { type('ibIdleCashAlert', 1700); click('saveFxCash'); } },
];
const redrawFxRate = async () => (await import('../public/modules/settings.js')).redrawFxRate();
/** 照讀到的設定換「現在用」那一行的兩種。 @type {Record<string, () => Promise<any>>} */
const REDRAWS = { 整頁重畫: () => startRerender('direct', null), 背景更新: async () => { redrawFxRate(); await settle(); } };
/**
 * 匯率卡送出一次寫入，超過 5 秒沒有結果；等的時候別處寫了 33.5，那一行也照它換了。回傳的那一個放行，才有結果。
 * @param {import('node:test').TestContext} t @param {typeof RATE_WRITES[number]} write @param {() => Promise<any>} redraw @param {'putBefore'|'putAfter'} where 卡在寫進去之前，還是寫進去之後、回應之前
 */
async function lateRate(t, write, redraw, where) {
  const put = deferred();
  await openAt({ from: {}, seed: write.seed });
  API['/api/quotes'] = { 'TWD=X': { price: 30.2 } };
  t.mock.timers.enable({ apis: ['setTimeout'] });
  hold[where].push(put.promise);
  write.press(); await settle();
  store.usdTwd = 33.5;
  await redraw();
  t.mock.timers.tick(5_000); await settle();
  assert.deepEqual([look('usdTwdNow'), puts.length], ['現在用 33.5', 1], '前提：還沒有結果，那一行換成別處寫的');
  return put;
}
const tidyRate = async (/** @type {import('node:test').TestContext} */ t, /** @type {{ release: () => void }[]} */ ...held) => { t.mock.timers.reset(); for (const each of held) each?.release(); await settle(); delete API['/api/quotes']; reset(); };

for (const write of RATE_WRITES) for (const [way, redraw] of Object.entries(REDRAWS)) for (const [where, when] of /** @type {const} */ ([['putAfter', '寫進去了、回應晚到'], ['putBefore', '更晚才寫進去']])) {
  test(`匯率卡超過 5 秒才有結果，等的時候別處寫了新的匯率、那一行也換過了：最後跟存檔一樣，不換回舊的｜${write.name}×${way}×${when}`, async (t) => {
    /** @type {any} */ let put;
    try {
      put = await lateRate(t, write, redraw, where);
      put.release(); await settle();
      assert.equal(store.usdTwd, where === 'putBefore' && write.writes || 33.5, '前提');
      assert.deepEqual([look('usdTwdNow'), look('usdTwd'), el('refreshFx').disabled, el('saveFxCash').disabled], [`現在用 ${store.usdTwd}`, null, false, false]);
    } finally { await tidyRate(t, put); }
  });
}

test('匯率卡存好後要重讀、卻讀不到：那一行留著，說畫面沒有更新，不說成沒存好；有結果之前或之後換頁了、等的時候那一行換成更新的了，就不出聲；又按了一次、可是沒有換成，照樣說', async (t) => {
  const stay = async () => {}, leave = () => go('#dashboard'), failed = '畫面更新失敗：連不到理財中心，請看看它是不是關掉了';
  const again = () => { type('ibIdleCashAlert', 1700); click('saveFxCash'); };
  for (const [before, after, line, says] of /** @type {[() => Promise<any>, () => Promise<any>, string|null, string[]][]} */ ([
    [stay, stay, '現在用 33.5', ['已儲存', failed]],
    [leave, stay, null, ['已儲存']],
    [stay, leave, null, ['已儲存']],
    [stay, async () => { store.usdTwd = 33.7; await redrawFxRate(); }, '現在用 33.7', ['已儲存']],
    [stay, async () => { API['/api/quotes'] = { 'TWD=X': { price: 33.7 }, 'GBPTWD=X': { price: 40.7 }, 'JPYTWD=X': { price: 0.27 } }; click('refreshFx'); }, '現在用 33.7', ['已儲存', '匯率已更新']],
    [stay, async () => { store.usdTwd = 33.7; again(); }, '現在用 33.7', ['已儲存', '已儲存']],
    [stay, async () => { store.usdTwd = 33.7; badPut = 'fail'; again(); }, '現在用 33.5', ['已儲存', '儲存失敗：合成失敗', failed]],
  ])) {
    /** @type {any} */ let put;
    const read = deferred(), cut = read.promise.then(() => { throw new TypeError('合成斷線'); });
    cut.catch(() => {});   // 先接住：沒有人來讀的話，會被當成沒人接的失敗，連後面的題一起紅
    try {
      put = await lateRate(t, RATE_WRITES[0], REDRAWS.背景更新, 'putAfter');
      el('toast-root').replaceChildren();
      await before(); await settle();
      hold.getBefore.push(cut);
      put.release(); await settle();
      if (before === stay) assert.deepEqual([el('refreshFx').disabled, el('saveFxCash').disabled], [false, false], '還在重讀，那兩顆就可以按了');
      else assert.equal(hold.getBefore.length, 1, '人在別頁就不必重讀：回來那一次自己會讀');
      await after(); await settle();
      read.release(); await settle();
      assert.equal(look('usdTwdNow'), line);
      assert.deepEqual([...el('toast-root').children].map(each => each.textContent), says);
    } finally { await tidyRate(t, put, read); }
  }
});

test('別處寫了新的匯率、要換那一行卻讀不到：他之後才按的那一次已經換成更新的，就不算失敗；先按的那一次這時才有結果，可能比較舊，照樣算', async (t) => {
  for (const pressed of ['之後', '之前']) {
    const put = deferred(), read = deferred(), cut = read.promise.then(() => { throw new TypeError('合成斷線'); });
    cut.catch(() => {});
    try {
      await openAt({ from: { usdTwdNow: '現在用 32.5' } });
      API['/api/quotes'] = { 'TWD=X': { price: 30.2 } };
      t.mock.timers.enable({ apis: ['setTimeout'] });
      if (pressed === '之前') { hold.putAfter.push(put.promise); click('refreshFx'); await settle(); }
      store.usdTwd = 33.5;
      hold.getBefore.push(cut);
      const redrawn = redrawFxRate().then(() => '換好了', () => '讀不到');
      await settle(); t.mock.timers.tick(5_000); await settle();
      assert.equal(hold.getBefore.length, 0, '前提：讀的那一次送出去了');
      if (pressed === '之後') click('refreshFx');
      put.release(); await settle();
      assert.equal(look('usdTwdNow'), '現在用 30.2', '前提：照存檔的回應換了');
      read.release(); await settle();
      assert.equal(await redrawn, pressed === '之後' ? '換好了' : '讀不到', `他按在${pressed}`);
    } finally { await tidyRate(t, put, read); }
  }
});

test('匯率卡存好後的重讀一直沒有結果：從頭算 30 秒就說畫面沒有更新；晚來的不換那一行、不收走手填的那一格，也不再說一次；等的時候換成更新的了、或人在別頁，就不說', async (t) => {
  const failed = '畫面更新失敗：等超過 30 秒沒有回應', said = () => [...el('toast-root').children].map(each => each.textContent);
  await openAt({ from: {}, seed: { usdTwd: null } });
  type('usdTwd', 33.5); click('saveFxCash'); await settle();   // 他以前填過 33.5：背景更新換成這個數字，手填的那一格才會留著
  for (const [why, during, line, says] of /** @type {[string, () => Promise<any>, string|null, string[]][]} */ ([
    ['晚來的讀到了', async () => {}, '現在用 33.5', [failed]],
    ['晚來的讀不到', async () => {}, '現在用 33.5', [failed]],
    ['途中存了別張卡，又讀了一次', async () => { hold.getBefore.push(deferred().promise); type('emergencyFundMonths', 9); click('saveEfund'); await settle(); }, '現在用 33.5', [failed]],
    ['途中又按立即更新', async () => { API['/api/quotes'] = { 'TWD=X': { price: 33.7 } }; click('refreshFx'); }, '現在用 33.7', []],
    ['途中到別頁', () => go('#dashboard'), null, []],
    ['途中離頁再回來', async () => { await go('#dashboard'); await go('#settings'); }, '現在用 33.9', []],
  ])) {
    /** @type {any} */ let put;
    const read = deferred(), slow = why === '晚來的讀不到' ? read.promise.then(() => { throw new TypeError('合成斷線'); }) : read.promise;
    slow.catch(() => {});
    try {
      put = await lateRate(t, RATE_WRITES[0], REDRAWS.背景更新, 'putAfter');
      el('toast-root').replaceChildren();
      hold.getAfter.push(slow);
      store.usdTwd = 33.9;   // 重讀拿到的是這個，不是他填過的：照它換，手填的那一格就收走了
      put.release(); await settle();
      assert.deepEqual([hold.getAfter.length, el('refreshFx').disabled], [0, false], `${why}：前提：重讀送出去了，按鈕可以按`);
      type('usdTwd', 29.7);
      t.mock.timers.tick(20_000); await settle();
      await during(); await settle();
      if (why.startsWith('途中存了別張卡')) { read.release(); await settle(); assert.equal(hold.getBefore.length, 0, '前提：又讀了一次'); }
      t.mock.timers.tick(9_999); await settle();
      assert.equal(said().includes(failed), false, `${why}：還沒有 30 秒`);
      const box = el('usdTwd');
      t.mock.timers.tick(1); await settle();
      assert.deepEqual([look('usdTwdNow'), said().filter(each => each.startsWith('畫面更新失敗'))], [line, says], why);
      read.release(); await settle();
      assert.deepEqual([look('usdTwdNow'), said().filter(each => each.startsWith('畫面更新失敗')), el('usdTwd') === box], [line, says, true], `${why}：晚來的`);
    } finally { await tidyRate(t, put, read); }
  }
});

/** 重讀的途中那一行又換了。 @type {Record<string, () => Promise<any>>} */
const NEWER = {
  離頁再回來: async () => { store.usdTwd = 33.7; await go('#dashboard'); await go('#settings'); },
  背景更新: async () => { store.usdTwd = 33.7; await redrawFxRate(); await settle(); },
  又按立即更新: async () => { API['/api/quotes'] = { 'TWD=X': { price: 33.7 } }; click('refreshFx'); await settle(); },
};
for (const [way, newer] of Object.entries(NEWER)) test(`匯率卡存好後的重讀拿到 33.5 之後才慢下來，途中那一行換成更新的 33.7：晚到的不可以換回去｜${way}`, async (t) => {
  /** @type {any} */ let put;
  const read = deferred();
  try {
    put = await lateRate(t, RATE_WRITES[0], REDRAWS.整頁重畫, 'putAfter');
    t.mock.timers.reset();
    hold.getAfter.push(read.promise);
    put.release(); await settle();
    assert.equal(hold.getAfter.length, 0, '前提：重讀已經送出去了');
    await newer();
    assert.deepEqual([look('usdTwdNow'), store.usdTwd], ['現在用 33.7', 33.7], '前提');
    read.release(); await settle();
    assert.equal(look('usdTwdNow'), '現在用 33.7');
  } finally { await tidyRate(t, put, read); }
});

test('背景更新疊了兩次、一起在等別張卡存好，讀到的一舊一新：不管哪一次先回來，那一行最後都是新的', async (t) => {
  for (const newFirst of [false, true]) {
    const save = deferred(), old = deferred(), fresh = deferred();
    try {
      await openAt({ from: { usdTwdNow: '現在用 32.5' } });
      hold.putBefore.push(save.promise);
      type('emergencyFundMonths', 9); click('saveEfund'); await settle();
      redrawFxRate(); redrawFxRate(); await settle();
      hold.getBefore.push(Promise.resolve(), fresh.promise); hold.getAfter.push(old.promise);
      save.release(); await settle();
      assert.deepEqual([hold.getBefore.length, hold.getAfter.length], [0, 0], '前提：兩次都送出去了，先送的已經拿到舊的');
      store.usdTwd = 33.7;
      for (const each of newFirst ? [fresh, old] : [old, fresh]) { each.release(); await settle(); }
      assert.equal(look('usdTwdNow'), '現在用 33.7', newFirst ? '新的先回來' : '舊的先回來');
    } finally { await tidyRate(t, save, old, fresh); }
  }
});

test('背景更新讀到舊的，別頁送出的新匯率還在路上：等它有結果再讀，那一行是新的', async (t) => {
  const read = deferred(), put = deferred();
  try {
    await openAt({ from: { usdTwdNow: '現在用 32.5' } });
    hold.getAfter.push(read.promise);
    redrawFxRate(); await settle();
    hold.putBefore.push(put.promise);
    app.api('/settings', { method: 'PUT', body: { usdTwd: 33.7 } });   // 投資組合的「更新報價」就是這樣存，存好了不會回頭換這一行
    read.release(); await settle();
    assert.equal(look('usdTwdNow'), '現在用 32.5', '前提：還沒有結果');
    put.release(); await settle();
    assert.equal(look('usdTwdNow'), '現在用 33.7');
  } finally { await tidyRate(t, read, put); }
});

test('整頁重畫讀到的比較舊、還沒換上去，那一行已經照背景更新換成新的：換上去的那一頁也是新的', async (t) => {
  const line = deferred(), whole = deferred();
  try {
    await openAt({ from: { usdTwdNow: '現在用 32.5' } });
    hold.getBefore.push(line.promise);
    redrawFxRate(); await settle();
    hold.getAfter.push(whole.promise);
    const page = mark();
    await startRerender('direct', null);
    store.usdTwd = 33.7;
    line.release(); await settle();
    assert.deepEqual([look('usdTwdNow'), page.painted()], ['現在用 33.7', false], '前提：舊的那一頁上，那一行換過了');
    whole.release(); await settle();
    assert.deepEqual([look('usdTwdNow'), page.painted()], ['現在用 33.7', true]);
  } finally { await tidyRate(t, line, whole); }
});

test('手填的匯率存好就不再送：別處後來寫的剛好是他以前填過的數字，那一格也收起來，淨資產照別處寫的算；等的時候寫成 30.20 的是同一個數字，重讀不到也一樣；另外打的新數字留著、照送', async (t) => {
  const worth = () => buildSummary(/** @type {any} */ ({ settings: store, holdings: [], transactions: [], accounts: [{ id: 'a', name: '合成美元', type: 'cash', class: '現金', currency: 'USD', balance: 7_000 }] })).netWorth;
  for (const [other, left] of [['', null], ['30.20', null], ['29.7', '29.7']]) for (const fails of [false, true]) {
    const slow = deferred(), first = deferred(), why = `「${other}」${fails ? '，重讀不到' : ''}`;
    try {
      await openAt({ from: {}, seed: { usdTwd: null } });
      hold.putAfter.push(first.promise);
      type('usdTwd', 33.5); click('saveFxCash'); await settle();
      type('usdTwd', 30.2); first.release(); await settle();
      assert.deepEqual([look('usdTwdNow'), look('usdTwd')], ['現在用 33.5', '30.2'], '前提：等的時候又打的，還沒有送');
      t.mock.timers.enable({ apis: ['setTimeout'] });
      hold.putAfter.push(slow.promise);
      click('saveFxCash'); await settle();
      store.usdTwd = 33.5;
      redrawFxRate(); await settle();
      t.mock.timers.tick(5_000); await settle();
      assert.deepEqual([look('usdTwdNow'), look('usdTwd')], ['現在用 33.5', '30.2'], '前提：背景更新換過了，那一格還在');
      if (other) type('usdTwd', other);
      failGet = fails;
      slow.release(); await settle();
      assert.equal(failGet, false, '前提：重讀過了');
      assert.deepEqual([look('usdTwdNow'), look('usdTwd')], ['現在用 33.5', left ?? (fails ? '' : null)], why);
      puts.length = 0; type('ibIdleCashAlert', 1700); click('saveFxCash'); await settle();
      assert.deepEqual(puts, [{ ...(left ? { usdTwd: 29.7 } : {}), ibIdleCashAlert: 1700 }], why);
      assert.deepEqual([store.usdTwd, worth()], left ? [29.7, 207_900] : [33.5, 234_500], why);
    } finally { await tidyRate(t, slow, first); }
  }
});

test('整頁重畫在等手填的匯率存好：設定總共讀兩次，跟存別張卡一樣', async (t) => {
  const put = deferred();
  try {
    await openAt({ from: {}, seed: { usdTwd: null } });
    hold.putBefore.push(put.promise);
    type('usdTwd', 30.2); click('saveFxCash'); await settle();
    const page = mark();
    reads = 0;
    await startRerender('direct', null);
    put.release(); await settle();
    assert.deepEqual([page.painted(), look('usdTwdNow'), reads], [true, '現在用 30.2', 2]);
  } finally { await tidyRate(t, put); }
});

test('設定存檔失敗、送出的人忘了接：照樣冒出「沒人接的錯誤」，不可以被登記吃掉', async () => {
  await boot(); reset();
  const runner = process.listeners('unhandledRejection');   // 考題執行器自己也在聽，聽到就算這一題失敗：先換成只記下來
  /** @type {string[]} */ const seen = [];
  const note = (/** @type {any} */ e) => { seen.push(String(e?.message || e)); };
  process.removeAllListeners('unhandledRejection');
  process.on('unhandledRejection', note);
  try {
    badPut = 'fail';
    app.api('/settings', { method: 'PUT', body: { emergencyFundMonths: 9 } });
    await settle();
    assert.deepEqual(seen, ['合成失敗']);
  } finally {
    process.off('unhandledRejection', note);
    for (const each of runner) process.on('unhandledRejection', each);
    reset();
  }
});

test('讀的途中沒有存檔，設定只讀一次；存了一次，只多讀一次', async () => {
  const get = deferred(), put = deferred();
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
    assert.equal(reads, 3, '存檔先有結果');
    hold.putBefore.push(put.promise);
    c.save(); await settle();
    reads = 0;
    await startRerender('direct', null);
    put.release(); await settle();
    assert.equal(reads, 2, '重畫先讀完');
  } finally { get.release(); put.release(); await settle(); reset(); }
});

for (const method of ['GET', 'HEAD', 'get', 'head']) test(`明寫 ${method} 去讀設定不是存檔：不登記，設定頁不等它`, async () => {
  const slow = deferred();
  try {
    await openAt(card('緊急預備金'));
    hold.getBefore.push(slow.promise);
    const read = app.api('/settings', { method }); await settle();
    assert.equal(hold.getBefore.length, 0, '前提：送出了、還沒有結果');
    assert.equal(app.settingsSaves.onWay.size, 0, '登記了');
    const page = mark();
    await startRerender('direct', null);
    assert.equal(page.painted(), true, '設定頁不可以等一次讀取');
    slow.release(); await read;
  } finally { slow.release(); await settle(); reset(); }
});

for (const [method, path, gate, body] of /** @type {[string, string, 'putBefore'|'clearBefore', any][]} */ ([
  ['put', '/settings', 'putBefore', { emergencyFundMonths: 9 }],
  ['post', '/statement/password/clear', 'clearBefore', {}],
])) test(`方法寫成小寫的 ${method} 也是存檔：設定頁等它有結果才畫，畫出來等於存檔`, async () => {
  const slow = deferred();
  try {
    await openAt(card('緊急預備金'));
    hold[gate].push(slow.promise);
    const save = app.api(path, { method, body }); await settle();
    assert.equal(hold[gate].length, 0, '前提：送出了、還沒有結果');
    const page = mark();
    await startRerender('direct', null);
    assert.equal(page.painted(), false, '還沒有結果就畫了');
    slow.release(); await save; await settle();
    assert.equal(page.painted(), true, '有結果就畫');
    assert.equal(look('emergencyFundMonths'), String(store.emergencyFundMonths));
    assert.equal(document.body.textContent?.includes('目前記住 2 組'), Boolean(store.rememberedStatementPasswords));
  } finally { slow.release(); await settle(); reset(); }
});

test('不相干的寫入（開機自動更新報價）還在路上：設定頁不等它', async () => {
  const slow = deferred();
  try {
    await openAt(card('緊急預備金'));
    await go('#dashboard');
    hold.autoBefore.push(slow.promise);
    app.api('/quotes/refresh-auto', { method: 'POST', body: {} });
    await settle();
    assert.equal(hold.autoBefore.length, 0, '前提：送出了、還沒有結果');
    location.hash = '#settings'; await settle();
    assert.ok(el('saveEfund'), '設定頁不可以停在「載入中」');
  } finally { slow.release(); await settle(); reset(); }
});

for (const typed of [true, false]) test(`存分類之後的重畫在等存檔，途中${typed ? '在別格打了字：不畫，打的字還在' : '沒有打字：有結果就畫'}`, async () => {
  const put = deferred();
  const c = card('緊急預備金');
  try {
    await openAt(c);
    hold.putBefore.push(put.promise);
    c.save(); await settle();
    click('manageCatsBtn'); await settle();
    el('toast-root').replaceChildren();
    click('catSave'); await settle();
    assert.match(String(el('toast-root').textContent), /分類已儲存/, '前提：分類存好了');
    const page = mark();
    if (typed) type('allocationDriftPct', 77);
    put.release(); await settle();
    assert.equal(page.painted(), !typed);
    assert.equal(look('allocationDriftPct'), typed ? '77' : '5');
  } finally { put.release(); await settle(); el('modal-root').replaceChildren(); reset(); }
});

test('兩次重畫在等同一次存檔，較早那次重讀得比較慢：畫面留在較晚那次讀到的店名規則', async () => {
  const put = deferred(), again = deferred();
  const c = card('緊急預備金'), rules = API['/api/statement/rules'];
  try {
    await openAt(c);
    hold.putBefore.push(put.promise);
    c.save(); await settle();
    await startRerender('direct', null);
    API['/api/statement/rules'] = { rules: { brand: [{}, {}, {}, {}, {}, {}, {}] } };
    await startRerender('direct', null);
    hold.getAfter.push(again.promise);
    put.release(); await settle();
    assert.match(viewText(), /店名規則（自己加規則） ?7 條/, '前提：較晚那次畫好了');
    again.release(); await settle();
    assert.match(viewText(), /店名規則（自己加規則） ?7 條/);
  } finally { put.release(); again.release(); await settle(); API['/api/statement/rules'] = rules; reset(); }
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

for (const [what, open, save] of [['支出分類', 'manageCatsBtn', 'catSave'], ['內轉分類', 'manageTransferSubsBtn', 'tsubSave']]) test(`存好${what}之後的那次重畫已被取代、較晚那次還在讀，它才失敗：不提示`, async () => {
  const first = lateFail(), second = deferred(), subs = API['/api/transfer-subcategories'];
  API['/api/transfer-subcategories'] = [{ label: '合成轉出', role: 'out' }];   // 內轉的窗至少要有一項才存得了
  try {
    await openAt(card('緊急預備金'));
    click(open); await settle();
    el('toast-root').replaceChildren();
    hold.getBefore.push(first.gate, second.promise);
    click(save); await settle();
    assert.match(String(el('toast-root').textContent), /分類已儲存/, '前提：分類存好了');
    assert.equal(hold.getBefore.length, 1, '前提：存分類的那次重畫在讀');
    await startRerender('direct', null);
    assert.equal(hold.getBefore.length, 0, '前提：較晚那次也在讀');
    el('toast-root').replaceChildren();
    first.release(); await settle();
    await assert.rejects(first.gate, /合成斷線/, '前提：存分類的那次真的失敗');
    assert.equal(String(el('toast-root').textContent), '');
  } finally { first.release(); second.release(); await settle(); el('modal-root').replaceChildren(); API['/api/transfer-subcategories'] = subs; reset(); }
});

const toasts = () => String(el('toast-root').textContent);
const NEW_SECRET = { flexToken: '貼上 token', taishinSecPw: '通常是身分證字號' };
const OLD_SECRETS = { ib: { flexQueryId: '700001', flexToken: 'synthetic-old' }, taishinSecPdfPassword: 'synthetic-old' };
test('三個「清除已存的…」排得跟同一頁的 AI 開關一樣：共用的輸入框樣式是整列寬，照一般的 label 排，小方塊會把字擠到最右邊', async () => {
  try {
    await openAt({ from: { flexToken: PW_SET }, seed: { ...OLD_SECRETS, aiApiKey: 'synthetic-old' } });
    assert.deepEqual(['aiAskBeforeSend', 'clearFlexToken', 'clearTaishinSecPw', 'clearAiApiKey'].map(id => el(id).closest('label').className), Array(4).fill('inline-check'));
  } finally { await settle(); reset(); }
});
for (const [name, id, clearId, save, kept, says] of /** @type {[string, 'flexToken'|'taishinSecPw', string, string, () => any, string][]} */ ([
  ['IBKR 連線的 Token', 'flexToken', 'clearFlexToken', 'saveIb', () => store.ib.flexToken, '清除已存的 Token（改回未設定）'],
  ['台新證券密碼', 'taishinSecPw', 'clearTaishinSecPw', 'saveTaishinSecPw', () => store.taishinSecPdfPassword, '清除已存的密碼（改回每次輸入）'],
])) {
  test(`存好就照存檔換提示字與清除勾選框，別格打到一半的字還在｜${name}`, async () => {
    try {
      await openAt({ from: { [id]: NEW_SECRET[id], [clearId]: null } });
      type('allocationDriftPct', 77);
      type(id, 'synthetic-7'); click(save); await settle();
      assert.deepEqual([look(id), el(id).value, look(clearId), el(clearId).closest('label').textContent], [PW_SET, '', false, says], '存好');
      click(clearId); click(save); await settle();
      assert.deepEqual([look(id), el(id).value, look(clearId)], [NEW_SECRET[id], '', null], '清除');
      type(id, 'synthetic-9'); click(save); await settle();
      assert.equal(kept(), 'synthetic-9', '清除之後接著貼新的：要真的存進去，不可以又送出一次清除');
      assert.deepEqual([look(id), look(clearId), look('allocationDriftPct')], [PW_SET, false, '77']);
    } finally { await settle(); reset(); }
  });

  test(`儲存還沒有結果之前不能再按；沒存成，打的、勾的都留著，再按照送｜${name}`, async () => {
    const one = deferred();
    try {
      await openAt({ from: { [id]: PW_SET }, seed: OLD_SECRETS });
      hold.putBefore.push(one.promise); badPut = 'fail';
      type(id, 'synthetic-7'); click(save); await settle();
      click(clearId); click(save); await settle();
      assert.equal(puts.length, 1, '兩次同時在路上，先按的可能晚寫進去');
      one.release(); await settle();
      assert.deepEqual([look(id), el(id).value, look(clearId)], [PW_SET, 'synthetic-7', true]);
      click(save); await settle();
      assert.deepEqual([kept(), look(id), look(clearId)], ['', NEW_SECRET[id], null]);
    } finally { one.release(); await settle(); reset(); }
  });

  test(`存檔超過 5 秒才有結果、畫面早就重畫過：新畫面上的字和提示都不動，重開就看得到｜${name}`, async (t) => {
    const slow = deferred();
    try {
      await openAt({ from: { [id]: NEW_SECRET[id] } });
      t.mock.timers.enable({ apis: ['setTimeout'] });
      hold.putBefore.push(slow.promise);
      type(id, 'synthetic-7'); click(save); await settle();
      const page = mark();
      await startRerender('direct', null);
      t.mock.timers.tick(5_000); await settle();
      assert.equal(page.painted(), true, '前提：等滿 5 秒，已經照讀到的畫');
      type(id, 'synthetic-7');   // 新畫面上又打了一樣的，還沒按儲存
      slow.release(); await settle();
      assert.deepEqual([kept(), el(id).value, look(id), look(clearId)], ['synthetic-7', 'synthetic-7', NEW_SECRET[id], null]);
      t.mock.timers.reset();
      await go('#dashboard'); await go('#settings');
      assert.deepEqual([look(id), look(clearId)], [PW_SET, false]);
    } finally { t.mock.timers.reset(); slow.release(); await settle(); reset(); }
  });

  test(`清除超過 5 秒才有結果、畫面早就重畫過：新畫面上的「清除」還在，重開才不見｜${name}`, async (t) => {
    const slow = deferred();
    try {
      await openAt({ from: { [id]: PW_SET }, seed: OLD_SECRETS });
      t.mock.timers.enable({ apis: ['setTimeout'] });
      hold.putBefore.push(slow.promise);
      click(clearId); click(save); await settle();
      const page = mark();
      await startRerender('direct', null);
      t.mock.timers.tick(5_000); await settle();
      assert.equal(page.painted(), true, '前提：等滿 5 秒，已經照讀到的畫');
      slow.release(); await settle();
      assert.deepEqual([kept(), look(id), look(clearId)], ['', PW_SET, false]);
      t.mock.timers.reset();
      await go('#dashboard'); await go('#settings');
      assert.deepEqual([look(id), look(clearId)], [NEW_SECRET[id], null]);
    } finally { t.mock.timers.reset(); slow.release(); await settle(); reset(); }
  });

  test(`等的時候又打的字、又勾的清除都留著，游標也還在那一格｜${name}`, async () => {
    const gate = deferred();
    try {
      await openAt({ from: { [id]: PW_SET }, seed: OLD_SECRETS });
      hold.putAfter.push(gate.promise);
      type(id, 'synthetic-7'); click(save); await settle();
      const box = el(id); type(id, 'synthetic-8'); click(clearId);
      gate.release(); await settle();
      assert.ok(el(id) === box, '不可以整格換掉：正在打字的人，游標會不見');
      assert.deepEqual([kept(), el(id).value, look(clearId)], ['synthetic-7', 'synthetic-8', true]);
      click(clearId); click(save); await settle();
      assert.deepEqual([kept(), el(id).value], ['synthetic-8', ''], '再按一次，存的是後來打的');
    } finally { gate.release(); await settle(); reset(); }
  });

  test(`勾了清除又打了新的：這次只清除，打的字沒有送，要留在格子裡｜${name}`, async () => {
    try {
      await openAt({ from: { [id]: PW_SET }, seed: OLD_SECRETS });
      type(id, 'synthetic-7'); click(clearId); click(save); await settle();
      assert.deepEqual([kept(), look(id), el(id).value], ['', NEW_SECRET[id], 'synthetic-7']);
      click(save); await settle();
      assert.deepEqual([kept(), look(id), el(id).value], ['synthetic-7', PW_SET, '']);
    } finally { await settle(); reset(); }
  });

  test(`沒存成：剛打的字留著，可以再按一次｜${name}`, async () => {
    try {
      await openAt({ from: { [id]: NEW_SECRET[id] } });
      badPut = 'fail';
      type(id, 'synthetic-7'); click(save); await settle();
      assert.equal(badPut, '', '前提：真的送了，而且失敗');
      assert.deepEqual([look(id), el(id).value, look(clearId)], [NEW_SECRET[id], 'synthetic-7', null]);
    } finally { await settle(); reset(); }
  });
}

test('AI 解析鑰匙還沒有結果之前不能再按；沒存成，後來打的字留著，再按照送', async () => {
  const slow = deferred();
  try {
    await openAt({ from: {} });
    hold.putBefore.push(slow.promise); badPut = 'fail';
    type('aiApiKey', 'synthetic-7'); click('saveAiApiKey'); await settle();
    type('aiApiKey', 'synthetic-8'); click('saveAiApiKey'); await settle();
    assert.equal(puts.length, 1, '兩次同時在路上，先按的可能晚寫進去');
    slow.release(); await settle();
    assert.equal(el('aiApiKey').value, 'synthetic-8');
    click('saveAiApiKey'); await settle();
    assert.equal(store.aiApiKey, 'synthetic-8');
  } finally { slow.release(); await settle(); reset(); }
});

/** 存好了、接著的重畫讀不到。 @type {[string, () => void, 'clearBefore'|'putBefore', RegExp][]} */
const SAVE_THEN_REDRAW = [
  ['全部清除記住的密碼', () => click('clearStmtPws'), 'clearBefore', /已清除記住的帳單密碼/],
  ['存 AI 解析鑰匙', () => { type('aiApiKey', 'synthetic-7'); click('saveAiApiKey'); }, 'putBefore', /AI 解析鑰匙已儲存/],
];
for (const [name, act, queue, done] of SAVE_THEN_REDRAW) for (const redrawn of [false, true]) test(`${name}之後的重畫讀不到${redrawn ? '，等的時候開 App 那一串剛好把整頁重畫' : ''}：不說成沒存好，也不停在「載入中」`, async () => {
  const slow = deferred(), bad = lateFail();
  try {
    await openAt({ from: {} });
    el('toast-root').replaceChildren();
    hold[queue].push(slow.promise);
    act(); await settle();
    if (redrawn) { app.router(); await settle(); assert.match(viewText(), /^\s*載入中/, '前提：路由那次在等存檔'); hold.getBefore.push(Promise.resolve()); }
    hold.getBefore.push(bad.gate);
    slow.release(); bad.release(); await settle();
    assert.equal(hold.getBefore.length, 0, '前提：真的讀了，而且讀不到');
    assert.match(toasts(), done);
    assert.doesNotMatch(toasts(), /清除失敗|儲存失敗/);
    if (redrawn) assert.match(viewText(), /載入失敗：連不到理財中心/);
    else { assert.ok(el('saveEfund'), '舊畫面留著'); assert.match(toasts(), /畫面更新失敗：連不到理財中心/); }
  } finally { slow.release(); bad.release(); await settle(); reset(); }
});

for (const [name, act] of SAVE_THEN_REDRAW) test(`${name}真的沒成：照舊說失敗，不說畫面的事`, async () => {
  try {
    await openAt({ from: {} });
    el('toast-root').replaceChildren();
    if (name === '存 AI 解析鑰匙') badPut = 'fail'; else hold.clearBefore.push(Promise.reject(new Error('合成失敗')));
    act(); await settle();
    assert.match(toasts(), /^(清除|儲存)失敗：合成失敗$/);
  } finally { await settle(); reset(); }
});

for (const [name, act, queue] of SAVE_THEN_REDRAW) test(`${name}還沒有結果就換到別頁，後來沒成：不在別頁上說失敗`, async () => {
  const bad = lateFail();
  try {
    await openAt({ from: {} });
    hold[queue].push(bad.gate);
    act(); await settle();
    assert.equal(hold[queue].length, 0, '前提：送出去了，扣著');
    await go('#cards');
    el('toast-root').replaceChildren();
    bad.release(); await settle();
    assert.equal(toasts(), '');
  } finally { bad.release(); await settle(); reset(); }
});

for (const [name, id, clearId, save, kept, gone] of [
  ['台新證券密碼', 'taishinSecPw', 'clearTaishinSecPw', 'saveTaishinSecPw', '證券對帳單密碼已儲存', '已清除證券對帳單密碼'],
  ['AI 解析鑰匙', 'aiApiKey', 'clearAiApiKey', 'saveAiApiKey', 'AI 解析鑰匙已儲存', '已清除 AI 解析鑰匙'],
]) test(`打了新的說存好了，勾清除說清掉了｜${name}`, async () => {
  try {
    await openAt({ from: { [clearId]: null } });
    for (const [act, says] of /** @type {[() => void, string][]} */ ([[() => type(id, 'synthetic-7'), kept], [() => click(clearId), gone]])) {
      el('toast-root').replaceChildren();
      act(); click(save); await settle();
      assert.equal(toasts(), says);
    }
  } finally { await settle(); reset(); }
});

for (const [name, act, queue, look0, look1] of /** @type {[string, () => void, 'clearBefore'|'putBefore', RegExp, RegExp][]} */ ([
  ['全部清除記住的密碼', SAVE_THEN_REDRAW[0][1], 'clearBefore', PW_COUNT(2), PW_COUNT(0)],
  ['存 AI 解析鑰匙', SAVE_THEN_REDRAW[1][1], 'putBefore', /^貼上 API key/, /^已設定/],
])) test(`${name}還沒有結果就離開、再回來，等滿 5 秒才有結果：換頁了不出聲，畫面照樣換`, async (t) => {
  const slow = deferred(), shown = () => name.includes('鑰匙') ? look('aiApiKey') : viewText();
  try {
    await openAt({ from: {} });
    t.mock.timers.enable({ apis: ['setTimeout'] });
    hold[queue].push(slow.promise);
    act(); await settle();
    await go('#cards');
    location.hash = '#settings'; await settle();
    t.mock.timers.tick(5_000); await settle();
    assert.match(shown(), look0, '前提：等滿 5 秒，照存檔前的樣子畫了');
    el('toast-root').replaceChildren();
    slow.release(); await settle();
    assert.equal(toasts(), '');
    assert.match(shown(), look1);
  } finally { t.mock.timers.reset(); slow.release(); await settle(); reset(); }
});

test('存好之後的重畫讀不到、但較晚還有一次在畫：不出聲，由那一次畫好', async () => {
  const mine = lateFail(), later = deferred();
  try {
    await openAt({ from: {} });
    el('toast-root').replaceChildren();
    hold.getBefore.push(mine.gate, later.promise);
    click('clearStmtPws'); await settle();
    app.router(); await settle();
    assert.equal(hold.getBefore.length, 0, '前提：兩次都在讀');
    mine.release(); await settle();
    assert.doesNotMatch(toasts() + viewText(), /失敗/);
    later.release(); await settle();
    assert.match(viewText(), PW_COUNT(0));
  } finally { mine.release(); later.release(); await settle(); reset(); }
});

test('存好之後的重畫讀不到時，人已經在別頁：不出聲', async () => {
  const mine = lateFail();
  try {
    await openAt({ from: {} });
    hold.getBefore.push(mine.gate);
    click('clearStmtPws'); await settle();
    assert.equal(hold.getBefore.length, 0, '前提：重畫在讀');
    await go('#cards');
    el('toast-root').replaceChildren();
    mine.release(); await settle();
    assert.equal(toasts(), '');
    assert.doesNotMatch(viewText(), /失敗/);
  } finally { mine.release(); await settle(); reset(); }
});

/** 店名表格有一列，打開它的編輯窗。改店名＝改個名字按儲存；還原＝按「還原自動判斷」。 */
const STORE_ACTS = [['改店名', /已更新 1 筆記錄/, () => { type('f_name', '合成新店名'); modalButton('儲存').click(); }], ['還原店名', /已還原 1 筆/, () => modalButton('還原自動判斷').click()]];
const modalButton = (/** @type {string} */ text) => { const b = [...document.querySelectorAll('#modal-root button')].find(x => x.textContent === text); assert.ok(b, text); return /** @type {any} */ (b); };
const storeTest = (/** @type {string} */ name, /** @type {() => Promise<void>} */ run) => test(name, async () => {
  const before = API['/api/transactions'], ask = globalThis.confirm;
  API['/api/transactions'] = [{ id: 't7', date: '2026-08-07', type: 'expense', category: '飲食', subcategory: '', amount: 77, source: 'stmt', stmtRef: 'c7|2026-08-07|77|合成店', storeKey: '合成店', note: '合成店' }];
  globalThis.confirm = () => true;
  try {
    await openAt({ from: {} });
    /** @type {any} */ (document.querySelector('[data-editstore]')).click(); await settle();
    el('toast-root').replaceChildren();
    await run();
  } finally { await settle(); el('modal-root').replaceChildren(); API['/api/transactions'] = before; globalThis.confirm = ask; reset(); }
});
for (const [how, done, act] of /** @type {[string, RegExp, () => void][]} */ (STORE_ACTS)) {
  storeTest(`${how}之後的重畫讀不到：跳提示，不可以沒有聲音`, async () => {
    failGet = true;
    act(); await settle();
    assert.equal(failGet, false, '前提：重畫真的讀不到');
    assert.match(toasts(), done, '前提：存好了');
    assert.match(toasts(), /畫面更新失敗：連不到理財中心/);
    assert.doesNotMatch(toasts(), /還原失敗|儲存失敗/);
  });

  storeTest(`${how}還沒有結果就換到別頁：有結果後不可以把設定頁畫到那一頁上`, async () => {
    const gate = deferred();
    hold.actBefore.push(gate.promise);
    act(); await settle();
    await go('#cards');
    const there = viewText();
    gate.release(); await settle();
    assert.match(toasts(), done, '前提：有結果了');
    assert.equal(el('saveEfund'), null, '畫面變成：' + viewText().slice(0, 40));
    assert.equal(viewText(), there);
  });

  for (const other of [false, true]) storeTest(`${how}還沒有結果就關掉窗${other ? '、改開別的窗' : ''}：照說好了、照樣重畫${other ? '，別的窗留著' : ''}`, async () => {
    const gate = deferred(), page = mark();
    hold.actBefore.push(gate.promise);
    act(); await settle();
    /** @type {any} */ (document.querySelector('#modal-root .x-close')).click();
    if (other) app.openInfo('合成的別窗', '<p>在看別的</p>');
    gate.release(); await settle();
    assert.match(toasts(), done);
    assert.doesNotMatch(toasts(), /失敗/);
    assert.equal(page.painted(), true, '店名改了，表格要跟著換');
    assert.equal(document.querySelector('#modal-root h2')?.textContent, other ? '合成的別窗' : undefined);
  });

  storeTest(`${how}的窗留過「上一頁」「下一頁」才按：照樣重畫，不可以留著舊的那一列（再編輯會把舊名字寫回去）`, async () => {
    await go('#cards'); await go('#settings');
    const page = mark();
    act(); await settle();
    assert.match(toasts(), done, '前提：存好了');
    assert.equal(page.painted(), true);
  });

  storeTest(`${how}還沒有結果就離開、又回到設定頁：有結果後再畫一次，回來那次讀到的是存之前的`, async () => {
    const gate = deferred();
    hold.actBefore.push(gate.promise);
    act(); await settle();
    await go('#cards'); await go('#settings');
    const page = mark();
    gate.release(); await settle();
    assert.match(toasts(), done, '前提：有結果了');
    assert.equal(page.painted(), true);
  });

  storeTest(`${how}的窗還開著、人已經在別頁才按：存好、說一聲，不把設定頁畫到那一頁上`, async () => {
    await go('#cards');
    const there = viewText();
    act(); await settle();
    assert.equal(acts.length, 1);
    assert.match(toasts(), done);
    assert.equal(viewText(), there);
  });

  storeTest(`${how}存好了、重畫還在讀：窗先關，不等它`, async () => {
    const slow = deferred(), page = mark();
    hold.txBefore.push(slow.promise);
    act(); await settle();
    assert.deepEqual([hold.txBefore.length, page.painted()], [0, false], '前提：重畫還在讀');
    assert.equal(document.querySelector('#modal-root h2'), null);
    slow.release(); await settle();
    assert.equal(page.painted(), true);
  });

  storeTest(`${how}連按兩下：只送一次`, async () => {
    const gate = deferred();
    hold.actBefore.push(gate.promise);
    act(); act(); await settle();
    gate.release(); await settle();
    assert.equal(acts.length, 1);
    assert.doesNotMatch(toasts(), /失敗/);
    assert.equal(document.querySelector('#modal-root h2'), null, '有結果就關窗');
  });
}

for (const [i, [how, , act]] of STORE_ACTS.entries()) storeTest(`${how}還沒有結果就按另一個：不送，不然後寫進去的蓋掉先寫的；沒成，另一個就能按`, async () => {
  const slow = lateFail(), other = STORE_ACTS[1 - i][2];
  hold.actBefore.push(slow.gate);
  act(); await settle();
  other(); await settle();
  assert.equal(acts.length, 1);
  slow.release(); await settle();
  assert.match(toasts(), /連不到理財中心/, '前提：沒成');
  other(); await settle();
  assert.equal(acts.length, 2);
});

storeTest('還原店名做好了，同品牌規則那一次沒清掉：分開說，不說成還原失敗；窗關了，整頁照樣重畫', async () => {
  actSays.push({ brandRule: { key: '合成品牌', sharedCount: 7 } });
  const slow = lateFail(), before = reads;
  hold.actBefore.push(Promise.resolve(), slow.gate);
  modalButton('還原自動判斷').click(); await settle();
  assert.deepEqual([acts.map(each => each[2].clearBrand), toasts(), dialog(), reads], [[undefined, true], '已還原 1 筆', null, before], '前提：第二次還沒有結果');
  slow.release(); await settle();
  assert.deepEqual([toasts(), reads], ['已還原 1 筆同品牌分類規則沒有清除：連不到理財中心，請看看它是不是關掉了', before + 1]);
});

storeTest('還原店名做好了，同品牌規則也清掉了：各說一句，整頁重畫', async () => {
  actSays.push({ brandRule: { key: '合成品牌', sharedCount: 7 } });
  const before = reads;
  modalButton('還原自動判斷').click(); await settle();
  assert.deepEqual([acts.length, toasts(), reads], [2, '已還原 1 筆已一併清除同品牌分類規則', before + 1]);
});

storeTest('還原店名沒成：說失敗、窗留著，可以再按一次', async () => {
  hold.actBefore.push(Promise.reject(new Error('合成失敗')));
  modalButton('還原自動判斷').click(); await settle();
  assert.match(toasts(), /還原失敗：合成失敗/);
  modalButton('還原自動判斷').click(); await settle();
  assert.equal(acts.length, 2);
  assert.match(toasts(), /已還原 1 筆/);
});

// 帳務體檢窗：按了動作、還沒有結果或清單還在重讀的時候，窗可能已經不是使用者在看的那一個。初次讀取在 test/settings-manager-entry.test.js。
const HEALTH = { dismissed: 7, items: [
  { id: 'D5|合成店甲', type: 'uncategorized', chip: '未分類', severity: 2, desc: '「合成店甲」有 7 筆', data: { key: '合成店甲', count: 7 } },
  { id: 'D4|合成店乙', type: 'cat-drift', chip: '分類不同', severity: 1, desc: '「合成店乙」', data: { orig: '合成店乙', note: '合成店乙的名字', count: 7, auto: { category: '飲食', subcategory: '超市' }, current: { category: '其他', subcategory: '' } } }] };
/** 會寫入的動作：按哪一顆、存好說什麼、沒存成說什麼、送出什麼。 @type {[string, string, RegExp, RegExp, string, any][]} */
const HEALTH_ACTS = [
  ['略過', '[data-hskip]', /^已略過（同一狀況不再提醒）/, /^略過失敗：/, 'health/dismiss', { id: 'D5|合成店甲' }],
  ['套用', '[data-hfix]', /^已把「合成店甲」1 筆歸到 飲食，以後也自動歸/, /^套用失敗：/, 'apply-category', { storeKey: '合成店甲', category: '飲食', subcategory: '' }],
  ['改成自動', '[data-hauto]', /^已改成 飲食·超市（7 筆）/, /^處理失敗：/, 'rename-store', { orig: '合成店乙', name: '合成店乙的名字', category: '飲食', subcategory: '超市' }],
  ['保留現值', '[data-hkeep]', /^已把現在的分類學起來，之後不再提醒/, /^處理失敗：/, 'rename-store', { orig: '合成店乙', name: '合成店乙的名字', category: '其他', subcategory: '' }],
  ['重新顯示', '[data-hreset]', /^已重新顯示全部項目/, /^處理失敗：/, 'health/dismiss', { clearAll: true }],
];
const inModal = (/** @type {string} */ sel) => { const n = document.querySelector('#modal-root ' + sel); assert.ok(n, sel); return /** @type {any} */ (n); };
const dialog = () => document.querySelector('#modal-root .modal');
const healthTest = (/** @type {string} */ name, /** @type {() => Promise<void>} */ run) => test(name, async () => {
  const before = API['/api/statement/health'];
  API['/api/statement/health'] = HEALTH;
  try {
    await openAt({ from: {} });
    click('healthBtn'); await settle();
    assert.equal(inModal('h2').textContent, '帳務體檢（2 件待確認）', '前提：窗開著');
    el('toast-root').replaceChildren();
    await run();
  } finally { for (const q of Object.values(hold)) q.length = 0; await settle(); el('modal-root').replaceChildren(); API['/api/statement/health'] = before; reset(); }
});
for (const [name, sel, done, failed, path, body] of HEALTH_ACTS) {
  healthTest(`體檢窗的「${name}」做好了：說一聲，重讀清單、換上新的一窗`, async () => {
    const old = dialog();
    API['/api/statement/health'] = { items: [], dismissed: 0 };
    inModal(sel).click(); await settle();
    assert.deepEqual(acts, [['POST', '/api/statement/' + path, body]]);
    assert.match(toasts(), done);
    assert.notEqual(dialog(), old);
    assert.match(inModal('.modal-body').textContent, /目前一切乾淨/);
  });

  healthTest(`體檢窗的「${name}」做好了，後面那張卡的件數跟著換，別的格子打到一半的字留著`, async () => {
    const card = () => el('healthBtn').closest('.card').textContent.replace(/\s+/g, ' ');
    type('emergencyFundMonths', '7.7');
    assert.match(card(), /帳務體檢 2 件待確認.*（已略過 7 件）。/);
    API['/api/statement/health'] = { items: [HEALTH.items[1]], dismissed: 8 };
    inModal(sel).click(); await settle();
    assert.match(card(), /帳務體檢 1 件待確認.*（已略過 8 件）。/);
    API['/api/statement/health'] = { items: [], dismissed: 0 };
    inModal(sel === '[data-hreset]' ? sel : '[data-hkeep]').click(); await settle();
    assert.match(card(), /帳務體檢 ✅ 目前乾淨.*同一狀況略過後不再出現。/);
    assert.equal(look('emergencyFundMonths'), '7.7');
  });

  healthTest(`體檢窗留過「上一頁」「下一頁」才按「${name}」：照樣說、照樣換上新的一窗，不可以寫進去了卻不出聲`, async () => {
    const old = dialog();
    await go('#cards'); await go('#settings');
    assert.equal(dialog(), old, '前提：窗還在');
    inModal(sel).click(); await settle();
    assert.equal(acts.length, 1);
    assert.match(toasts(), done);
    assert.notEqual(dialog(), old);
  });

  healthTest(`體檢窗的「${name}」還沒有結果就關掉窗：不出聲、不再打開`, async () => {
    const slow = deferred();
    hold.actBefore.push(slow.promise);
    inModal(sel).click(); await settle();
    inModal('[data-close]').click();
    slow.release(); await settle();
    assert.equal(acts.length, 1, '前提：寫入送出去了');
    assert.deepEqual([toasts(), dialog()], ['', null]);
  });

  healthTest(`體檢窗的「${name}」沒做成：說失敗，${name === '略過' ? '重讀清單（多半是資料變了）' : '窗與選好的分類留著'}，可以再按`, async () => {
    const old = dialog();
    inModal('[data-hcat]').value = '其他';
    hold.actBefore.push(Promise.reject(new Error('合成失敗')));
    inModal(sel).click(); await settle();
    assert.match(toasts(), failed);
    assert.equal(dialog() === old, name !== '略過');
    if (name !== '略過') assert.equal(inModal('[data-hcat]').value, '其他');
    el('toast-root').replaceChildren();
    inModal('[data-hcat]').value = '飲食';
    inModal(sel).click(); await settle();
    assert.equal(acts.length, 2);
    assert.match(toasts(), done);
  });

  healthTest(`體檢窗的「${name}」做好了、清單讀不到：說畫面沒更新，不說成沒做成；窗留著，可以再按`, async () => {
    const bad = lateFail(), old = dialog(); bad.release();
    hold.healthBefore.push(bad.gate);
    inModal(sel).click(); await settle();
    assert.match(toasts(), done);
    assert.match(toasts(), /畫面更新失敗：連不到理財中心，請看看它是不是關掉了$/);
    assert.doesNotMatch(toasts(), /略過失敗|套用失敗|處理失敗/);
    assert.equal(dialog(), old);
    inModal(sel).click(); await settle();
    assert.equal(acts.length, 2);
  });

  healthTest(`體檢窗的「${name}」連按兩下、又按別的：只送第一次`, async () => {
    const slow = deferred();
    hold.actBefore.push(slow.promise);
    inModal(sel).click(); inModal(sel).click();
    for (const [, other] of HEALTH_ACTS) inModal(other).click();
    await settle();
    slow.release(); await settle();
    assert.equal(acts.length, 1);
    assert.match(toasts(), done);
  });
}
/** 等的時候發生這些事之後，那個體檢窗就不可以再動畫面。 @type {[string, () => any][]} */
const HEALTH_GONE = [
  ['關掉窗', () => inModal('.x-close').click()],
  ['改開別的窗、打到一半', () => { inModal('.x-close').click(); app.openForm({ title: '合成的別窗', fields: [{ key: 'x', label: '字' }], onSubmit() {} }); type('f_x', '打到一半'); }],
  ['換到別頁', () => go('#cards')],
  ['網址已經變了、換頁還沒處理', () => { /** @type {any} */ (globalThis).window.history.replaceState(null, '', '#cards'); }],
  ['按了別的管理入口、還在讀', async () => { hold.catBefore.push(deferred().promise); click('manageCatsBtn'); await settle(); assert.equal(hold.catBefore.length, 0, '前提：別的入口在讀了'); }],
];
// 窗留過「上一頁」「下一頁」的，關掉它走的是另一條路（modal-ownership.js 的 release 不再蓋章），另外考
for (const [what, happen] of HEALTH_GONE) for (const stayed of what === '關掉窗' ? [false, true] : [false]) for (const [when, queue, bad] of /** @type {[string, 'actBefore'|'healthBefore', boolean][]} */ ([
  ['寫入還沒有結果', 'actBefore', false], ['寫入還沒有結果、後來沒寫成', 'actBefore', true], ['寫好了、清單還在讀', 'healthBefore', false], ['寫好了、清單後來讀不到', 'healthBefore', true],
])) healthTest(`體檢窗${stayed ? '留過「上一頁」「下一頁」才按，' : ''}${when}，這時${what}：晚到的結果不出聲、不換窗`, async () => {
  const slow = bad ? lateFail() : deferred();
  if (stayed) { await go('#cards'); await go('#settings'); }
  hold[queue].push('gate' in slow ? slow.gate : slow.promise);
  inModal('[data-hskip]').click(); await settle();
  assert.deepEqual([acts.length, hold[queue].length], [1, 0], '前提：寫入送出去了，扣在要扣的地方');
  if (queue === 'actBefore') hold.healthBefore.push(deferred().promise);   // 誰再來讀清單，就會把這一個拿走
  await happen();
  const now = dialog();
  el('toast-root').replaceChildren();
  slow.release(); await settle();
  assert.equal(toasts(), '');
  assert.equal(dialog(), now);
  assert.equal(hold.healthBefore.length, queue === 'actBefore' ? 1 : 0, '人已經走了，不必再讀清單');
  if (what.startsWith('改開別的窗')) assert.equal(el('f_x').value, '打到一半');
});

for (const [name, sel, done] of HEALTH_ACTS) for (const bad of [false, true]) healthTest(`體檢窗的「${name}」還沒有結果就按「上一頁」「下一頁」、窗還在：${bad ? '後來沒做成' : '有結果'}也不出聲，鍵又能按`, async () => {
  const slow = bad ? lateFail() : deferred(), old = dialog();
  hold.actBefore.push('gate' in slow ? slow.gate : slow.promise);
  inModal(sel).click(); await settle();
  await go('#cards'); await go('#settings');
  slow.release(); await settle();
  assert.deepEqual([toasts(), dialog() === old], ['', true]);
  inModal(sel).click(); await settle();
  assert.equal(acts.length, 2);
  assert.match(toasts(), done);
});

healthTest('體檢窗還沒有結果就關掉、重新打開又按：舊窗的結果到了，不可以解開新窗的鎖', async () => {
  const one = deferred(), two = deferred();
  hold.actBefore.push(one.promise, two.promise);
  inModal('[data-hskip]').click(); await settle();
  inModal('[data-close]').click();
  click('healthBtn'); await settle();
  inModal('[data-hskip]').click(); await settle();
  one.release(); await settle();
  inModal('[data-hskip]').click(); await settle();
  assert.equal(acts.length, 2, '新窗那一次還沒有結果');
  two.release(); await settle();
});

healthTest('體檢窗等結果的時候，背景把設定頁重畫過：窗還是使用者在看的那一個，照樣說、照樣換', async () => {
  const slow = deferred(), page = mark(), old = dialog();
  hold.actBefore.push(slow.promise);
  inModal('[data-hskip]').click(); await settle();
  await startRerender('router', null);
  assert.equal(page.painted(), true, '前提：真的整頁重畫過');
  slow.release(); await settle();
  assert.match(toasts(), /^已略過/);
  assert.notEqual(dialog(), old);
});

// 「沒對到記錄的學習規則」的窗跟體檢窗走同一支 sendAndReopen：什麼時候不可以重開，上面逐種考過；這裡考刪除這一顆真的走那一條。
const ORPHANS = { items: [{ key: '合成店甲', name: '甲的名字', category: '飲食', subcategory: '' }, { key: '合成店乙', name: '', category: '其他', subcategory: '' }], total: 2 };
const orphanTest = (/** @type {string} */ name, /** @type {(ask: { yes: boolean, said: string[] }) => Promise<void>} */ run) => test(name, async () => {
  const before = API['/api/statement/learned/orphans'], real = globalThis.confirm, ask = { yes: true, said: /** @type {string[]} */ ([]) };
  API['/api/statement/learned/orphans'] = ORPHANS;
  globalThis.confirm = (text) => { ask.said.push(String(text)); return ask.yes; };
  try {
    await openAt({ from: {} });
    click('orphanBtn'); await settle();
    assert.equal(inModal('h2').textContent, '沒對到記錄的學習規則（2）', '前提：窗開著');
    el('toast-root').replaceChildren();
    await run(ask);
  } finally { for (const q of Object.values(hold)) q.length = 0; await settle(); el('modal-root').replaceChildren(); API['/api/statement/learned/orphans'] = before; globalThis.confirm = real; reset(); }
});
const DELETED = [['POST', '/api/learned/delete', { key: '合成店甲' }]];
/** 開 App 那一串剛好把整頁換掉、還沒畫好：設定頁那兩張卡都不在。 */
const redrawing = () => { el('view').innerHTML = '<div class="loading">載入中…</div>'; };

healthTest('體檢窗的「略過」沒做成、清單也讀不到：只說沒做成那一句，窗留著，可以再按', async () => {
  const old = dialog(), [act, list] = [lateFail(), lateFail()]; act.release(); list.release();
  hold.actBefore.push(act.gate); hold.healthBefore.push(list.gate);
  inModal('[data-hskip]').click(); await settle();
  assert.deepEqual([toasts(), dialog() === old, hold.healthBefore.length], ['略過失敗：連不到理財中心，請看看它是不是關掉了', true, 0]);
  inModal('[data-hskip]').click(); await settle();
  assert.match(toasts(), /已略過/);
});

healthTest('體檢窗的動作還沒有結果，後面的整頁正在重畫：照樣說、照樣換上新的一窗', async () => {
  const slow = deferred(), old = dialog();
  hold.actBefore.push(slow.promise);
  inModal('[data-hskip]').click(); await settle();
  redrawing(); slow.release(); await settle();
  assert.deepEqual([/^已略過/.test(toasts()), toasts().includes('失敗'), dialog() === old, inModal('h2').textContent], [true, false, false, '帳務體檢（2 件待確認）']);
});

orphanTest('刪學習規則還沒有結果，後面的整頁正在重畫：照樣說、照樣換上重讀的清單', async () => {
  const slow = deferred(), old = dialog();
  hold.actBefore.push(slow.promise);
  inModal('[data-dellearn]').click(); await settle();
  redrawing(); slow.release(); await settle();
  assert.deepEqual([toasts(), dialog() === old, inModal('h2').textContent], ['已刪除', false, '沒對到記錄的學習規則（2）']);
});

orphanTest('刪一條沒對到記錄的學習規則：先問，按取消不送；按確定只刪那一條，說已刪除，換上重讀的清單', async (ask) => {
  const old = dialog();
  ask.yes = false; inModal('[data-dellearn]').click(); await settle();
  assert.deepEqual([acts, toasts(), dialog() === old], [[], '', true]);
  assert.match(ask.said.join(), /^刪除「合成店甲」這條學習規則？/);
  ask.yes = true; API['/api/statement/learned/orphans'] = { items: [ORPHANS.items[1]], total: 1 };
  inModal('[data-dellearn]').click(); await settle();
  assert.deepEqual([acts, toasts()], [DELETED, '已刪除']);
  assert.equal(inModal('h2').textContent, '沒對到記錄的學習規則（1）');
  assert.match(inModal('tbody').textContent, /合成店乙/);
  assert.deepEqual([look('orphanLine').startsWith('另有 1 條'), el('orphanLine').hidden], [true, false], '後面那一行也換');
  API['/api/statement/learned/orphans'] = { items: [], total: 0 };
  inModal('[data-dellearn]').click(); await settle();
  assert.deepEqual([inModal('h2').textContent, el('orphanLine').hidden], ['沒對到記錄的學習規則（0）', true]);
});

orphanTest('刪學習規則還沒有結果，連按兩下、又按別條：只問一次、只送第一條', async (ask) => {
  const slow = deferred();
  hold.actBefore.push(slow.promise);
  for (const b of [...document.querySelectorAll('#modal-root [data-dellearn]')].flatMap(x => [x, x])) /** @type {any} */ (b).click();
  await settle(); slow.release(); await settle();
  assert.deepEqual([acts, ask.said.length], [DELETED, 1]);
});

for (const [when, queue, bad] of /** @type {[string, 'actBefore'|'orphansBefore', boolean][]} */ ([
  ['還沒有結果', 'actBefore', false], ['還沒有結果、後來沒刪成', 'actBefore', true], ['刪好了、清單還在讀', 'orphansBefore', false], ['刪好了、清單後來讀不到', 'orphansBefore', true],
])) for (const [what, happen] of HEALTH_GONE.slice(0, 3)) orphanTest(`刪學習規則${when}，這時${what}：窗不可以自己跳出來，刪了沒有照樣說一次`, async () => {
  const slow = bad ? lateFail() : deferred();
  hold[queue].push('gate' in slow ? slow.gate : slow.promise);
  inModal('[data-dellearn]').click(); await settle();
  assert.deepEqual([acts, hold[queue].length], [DELETED, 0], '前提：送出去了，扣在要扣的地方');
  await happen();
  const now = dialog(), said = queue === 'orphansBefore' ? '已刪除' : '';
  assert.equal(toasts(), said, '前提：刪好的先說了');
  slow.release(); await settle();
  assert.deepEqual([toasts(), dialog() === now], [said || (bad ? '刪除失敗：連不到理財中心，請看看它是不是關掉了' : '已刪除'), true]);
});

orphanTest('刪好一條、關掉窗，再按「查看／清理」：清單是新讀的，後面那一行的條數不跳回去；讀不到就說，不開窗', async () => {
  API['/api/statement/learned/orphans'] = { items: [ORPHANS.items[1]], total: 1 };
  inModal('[data-dellearn]').click(); await settle();
  inModal('.x-close').click();
  assert.equal(dialog(), null, '前提：窗關了');
  click('orphanBtn'); await settle();
  assert.deepEqual([inModal('h2').textContent, look('orphanLine').startsWith('另有 1 條')], ['沒對到記錄的學習規則（1）', true]);
  inModal('.x-close').click(); el('toast-root').replaceChildren();
  const bad = lateFail(); bad.release(); hold.orphansBefore.push(bad.gate);
  click('orphanBtn'); await settle();
  assert.deepEqual([toasts(), dialog()], ['讀取學習規則失敗：連不到理財中心，請看看它是不是關掉了', null]);
});

orphanTest('學習規則刪好了、清單讀不到：說畫面沒更新，不說成刪除失敗；真的沒刪成才說刪除失敗，窗留著、可以再按', async () => {
  const old = dialog();
  hold.orphansBefore.push(Promise.reject(new TypeError('合成斷線')));
  inModal('[data-dellearn]').click(); await settle();
  assert.deepEqual([toasts(), dialog() === old], ['已刪除畫面更新失敗：連不到理財中心，請看看它是不是關掉了', true]);
  el('toast-root').replaceChildren();
  hold.actBefore.push(Promise.reject(new Error('合成失敗')));
  inModal('[data-dellearn]').click(); await settle();
  assert.deepEqual([toasts(), dialog() === old], ['刪除失敗：合成失敗', true]);
  inModal('[data-dellearn]').click(); await settle();
  assert.equal(acts.length, 3);
});

// 別的瀏覽器分頁存的設定，這一頁不會知道、也不會重畫。下面直接改假存檔，當作別的分頁剛存好。
const SAVE_CARDS = CARDS.filter(x => x.again);
for (const c of SAVE_CARDS) {
  test(`別的分頁改過、這一頁沒有動：按儲存不寫回舊值，那幾格換成存檔的樣子｜${c.name}`, async () => {
    try {
      await openAt(c);
      Object.assign(store, structuredClone(c.kept));
      c.save(); await settle();
      assert.equal(puts.length, 1, '前提：真的送了');
      assert.deepEqual(stored(c.kept), c.kept, '沒動過的格子不可以送');
      assert.deepEqual(looks(c.to), c.to, '說了已儲存，畫面就要跟存檔一樣');
    } finally { await settle(); reset(); }
  });

  test(`等結果的時候換到別頁：照樣存好、說一聲，別頁不動｜${c.name}`, async () => {
    const put = deferred();
    try {
      await openAt(c);
      c.edit(); c.save(); await settle();
      hold.putAfter.push(put.promise);
      c.save(); await settle();   // 這一次沒有動過的格子
      await go('#cards');
      const there = viewText();
      el('toast-root').replaceChildren();
      put.release(); await settle();
      assert.deepEqual(stored(c.kept), c.kept);
      assert.match(toasts(), /已(儲存|清除)/);
      assert.equal(viewText(), there);
    } finally { put.release(); await settle(); reset(); }
  });
}

/** 一張卡只動一格，別的分頁剛改過同一張卡的另一格。 @type {[string, () => void, string, any, any, () => any][]} */
const ONE_OF_CARD = [
  ['投資原則', () => { type('levCapPct', 1.7); click('savePrinciples'); }, 'equityCapPct', 77, { levCapPct: 1.7 }, () => store.equityCapPct],
  ['匯率與現金提醒', () => { type('fxHigh', 33); click('saveFxCash'); }, 'ibIdleCashAlert', 1700, { fxHigh: 33 }, () => store.ibIdleCashAlert],
  ['IBKR 連線（只貼新的 Token）', () => { type('flexToken', 'synthetic-7'); click('saveIb'); }, 'flexQueryId', '700777', { ib: { flexToken: 'synthetic-7' } }, () => store.ib.flexQueryId],
];
for (const [name, act, other, value, sent, kept] of ONE_OF_CARD) test(`同一張卡只動了一格：只送那一格，別的分頁改過的另一格留著、也換上來｜${name}`, async () => {
  try {
    await openAt({ from: {} });
    if (other === 'flexQueryId') store.ib.flexQueryId = value; else store[other] = value;
    act(); await settle();
    assert.deepEqual(puts, [sent]);
    assert.deepEqual([kept(), look(other)], [value, String(value)]);
  } finally { await settle(); reset(); }
});

test('存檔裡沒有的格子：畫面寫算的時候真正用的數字；按儲存不送，別的分頁剛設的留著', async () => {
  const gone = { emergencyFundMonths: undefined, allocationDriftPct: undefined, ibIdleCashAlert: undefined, fxHigh: undefined, fxLow: undefined,
    ibConcentrationPct: undefined, equityCapPct: undefined, chinaCapPct: undefined, levCapPct: undefined, ibMaintenancePct: undefined };
  try {
    await openAt({ seed: { ...gone, countryCapPct: 17 }, from: { emergencyFundMonths: '6', allocationDriftPct: '5', ibIdleCashAlert: '5000', fxHigh: '32', fxLow: '28',
      ibConcentrationPct: '5', equityCapPct: '90', countryCapPct: '17', chinaCapPct: '17', levCapPct: '1.3', ibMaintenancePct: '25' } });   // 中國沒設就跟單一國家
    store.chinaCapPct = 23;
    type('levCapPct', 1.7); click('savePrinciples'); await settle();
    assert.deepEqual(puts, [{ levCapPct: 1.7 }]);
    assert.deepEqual([store.chinaCapPct, look('chinaCapPct')], [23, '23']);
    for (const id of ['saveEfund', 'saveAlloc', 'saveFxCash']) { click(id); await settle(); }
    assert.deepEqual(puts.slice(1), [{}, {}, {}]);
  } finally { await settle(); reset(); }
});

test('存檔裡沒有的格子：畫面上寫的數字，填進去算出來的提醒與總覽的目標月數跟沒填的時候一樣，差一點就不一樣', async () => {
  const gone = { emergencyFundMonths: undefined, allocationDriftPct: undefined, ibIdleCashAlert: undefined, fxHigh: undefined, fxLow: undefined };
  const last = new Date(new Date().getFullYear(), new Date().getMonth() - 1, 7).toLocaleDateString('sv');
  /** 每一格配一本帳：那一格的內建數字差一點，提醒就會不同。 @type {[string, any][]} */
  const books = [
    ['emergencyFundMonths', { accounts: [{ id: 'a', name: '合成活存', class: '現金', balance: 700 }], transactions: [{ id: 't', date: last, type: 'expense', category: '其他', amount: 700 }] }],
    ['allocationDriftPct', { accounts: [['現金', 45], ['房產', 34.97], ['其他', 20.03]].map(([name, balance]) => ({ id: name, name, class: name, balance })), assetTargets: [['現金', 50], ['房產', 30], ['其他', 20]].map(([name, targetPct]) => ({ class: name, targetPct })) }],   // 差 5 與 4.97
    ['ibIdleCashAlert', { accounts: [{ id: 'a', name: '合成券商', class: '現金', currency: 'USD', balance: 5_000, ibCashCur: 'USD' }] }],
    ['fxHigh', { settings: { usdTwd: 32 } }],
    ['fxLow', { settings: { usdTwd: 28 } }],
  ];
  try {
    await openAt({ seed: gone, from: {} });
    for (const [id, book] of books) {
      const said = (/** @type {any} */ value) => {
        const db = /** @type {any} */ ({ holdings: [], accounts: [], transactions: [], ...book, settings: { ...book.settings, ...(value === undefined ? {} : { [id]: value }) } }), { reminders } = buildSummary(db);
        return [...reminders.map(r => r.title + r.detail), buildOverview(db, reminders).living.goal];
      };
      const shown = Number(look(id));
      assert.deepEqual(said(shown), said(undefined), `${id}：畫面寫 ${shown}`);
      for (const near of [shown * 0.99, shown * 1.01]) assert.notDeepEqual(said(near), said(undefined), `對照：這本帳分得出 ${id} 是 ${shown} 還是 ${near}`);
    }
  } finally { await settle(); reset(); }
});

test('存檔裡還沒有中國上限：只改國家上限，中國那一格跟著換，也不會多存一個中國上限', async () => {
  try {
    await openAt({ from: { chinaCapPct: '15', countryCapPct: '15' }, seed: { chinaCapPct: undefined } });
    type('countryCapPct', 20); click('savePrinciples'); await settle();
    assert.deepEqual(puts, [{ countryCapPct: 20 }]);
    assert.deepEqual([store.chinaCapPct, look('chinaCapPct')], [undefined, '20']);
  } finally { await settle(); reset(); }
});

test('改了又改回畫面原本的數字：這是使用者打的，照送', async () => {
  try {
    await openAt(card('緊急預備金'));
    store.emergencyFundMonths = 17;
    type('emergencyFundMonths', 9); type('emergencyFundMonths', 6); click('saveEfund'); await settle();
    assert.equal(store.emergencyFundMonths, 6);
  } finally { await settle(); reset(); }
});

for (const bad of /** @type {const} */ (['fail', 'lost'])) test(`沒存成（${bad === 'fail' ? '沒寫進去' : '寫進去了、回應沒回來'}）：打的字留著，再按一次照送`, async () => {
  try {
    await openAt(card('緊急預備金'));
    badPut = bad;
    type('emergencyFundMonths', 9); click('saveEfund'); await settle();
    assert.deepEqual([badPut, look('emergencyFundMonths')], ['', '9']);
    store.emergencyFundMonths = 17;
    click('saveEfund'); await settle();
    assert.equal(store.emergencyFundMonths, 9);
  } finally { await settle(); reset(); }
});

test('存好之後別的分頁又改：再按一次儲存，留的是別的分頁那個', async () => {
  try {
    await openAt(card('緊急預備金'));
    type('emergencyFundMonths', 9); click('saveEfund'); await settle();
    assert.equal(store.emergencyFundMonths, 9, '前提：第一次存好了');
    store.emergencyFundMonths = 17;
    click('saveEfund'); await settle();
    assert.deepEqual([store.emergencyFundMonths, look('emergencyFundMonths')], [17, '17']);
  } finally { await settle(); reset(); }
});

test('存的途中又改了同一格：有結果後打的字留著，再按一次照送', async () => {
  const put = deferred();
  try {
    await openAt(card('緊急預備金'));
    hold.putBefore.push(put.promise);
    type('emergencyFundMonths', 9); click('saveEfund'); await settle();
    type('emergencyFundMonths', 11); put.release(); await settle();
    assert.deepEqual([store.emergencyFundMonths, look('emergencyFundMonths')], [9, '11']);
    click('saveEfund'); await settle();
    assert.equal(store.emergencyFundMonths, 11);
  } finally { put.release(); await settle(); reset(); }
});

for (const c of SAVE_CARDS) for (const bad of /** @type {const} */ (['', 'fail', 'lost'])) test(`儲存還沒有結果之前不能再按，${bad ? `沒存成（${bad === 'fail' ? '沒寫進去' : '寫進去了、回應沒回來'}）` : '存好'}之後照常｜${c.name}`, async () => {
  const slow = deferred();
  try {
    await openAt(c);
    hold.putBefore.push(slow.promise); badPut = bad;
    c.edit(); c.save(); await settle();
    c.save(); c.save(); await settle();
    assert.equal(puts.length, 1, '兩次同時在路上，先按的可能晚寫進去');
    slow.release(); await settle();
    assert.deepEqual(looks(c.to), c.to);
    c.save(); await settle();
    assert.equal(puts.length, 2, '有結果了，又能按');
    assert.deepEqual(stored(c.kept), c.kept);
  } finally { slow.release(); await settle(); reset(); }
});

test('存檔卡住超過 5 秒：離開再回來又能存。接受的限制：卡住的那一次這時才寫進去，存檔變回先按的，重開才看得到', async (t) => {
  const stuck = deferred();
  try {
    await openAt(card('緊急預備金'));
    t.mock.timers.enable({ apis: ['setTimeout'] });
    hold.putBefore.push(stuck.promise);
    type('emergencyFundMonths', 9); click('saveEfund'); await settle();
    await startRerender('router', null);
    t.mock.timers.tick(5_000); await settle();
    type('emergencyFundMonths', 11); click('saveEfund'); await settle();
    assert.deepEqual([puts.length, store.emergencyFundMonths, look('emergencyFundMonths')], [2, 11, '11']);
    stuck.release(); await settle();
    assert.deepEqual([store.emergencyFundMonths, look('emergencyFundMonths')], [9, '11']);
  } finally { t.mock.timers.reset(); stuck.release(); await settle(); reset(); }
});

test('存檔寫進去了、回應超過 5 秒才到，中間在別頁改了同一格：重開的設定頁留著後來改的，再按一次儲存也不寫回去', async (t) => {
  const slow = deferred();
  try {
    await openAt(card('配置偏離提醒'));
    t.mock.timers.enable({ apis: ['setTimeout'] });
    hold.putAfter.push(slow.promise);
    type('allocationDriftPct', 9); click('saveAlloc'); await settle();
    await app.api('/settings', { method: 'PUT', body: { allocationDriftPct: 7 } });   // 資產配置頁的「差多少就提醒我」就是這樣存
    await startRerender('router', null);
    t.mock.timers.tick(5_000); await settle();
    assert.equal(look('allocationDriftPct'), '7', '前提：重開的畫面是後來改的');
    slow.release(); await settle();
    assert.equal(look('allocationDriftPct'), '7');
    click('saveAlloc'); await settle();
    assert.equal(store.allocationDriftPct, 7);
  } finally { t.mock.timers.reset(); slow.release(); await settle(); reset(); }
});

for (const [id, press, says] of [['netWorthTargetWan', 'saveGoal', '淨值目標請輸入大於 0 的數字，或留空關閉。'], ['usdTwd', 'saveFxCash', '美元匯率請填大於 0 的數字，或留空']]) test(`「${id}」打了不算數字的字（例如 1e，瀏覽器給的是空白）：不送，不可以當成留空`, async () => {
  try {
    await openAt({ seed: { netWorthTarget: 17_000_000, usdTwd: undefined }, from: {} });
    Object.defineProperty(el(id), 'validity', { configurable: true, value: { badInput: true } });
    type(id, '');
    el('toast-root').replaceChildren();
    click(press); await settle();
    assert.equal(toasts(), says);
    assert.deepEqual([puts, store.netWorthTarget], [[], 17_000_000]);
    Object.defineProperty(el(id), 'validity', { configurable: true, value: { badInput: false } });
    click(press); await settle();
    assert.equal(puts.length, 1, '對照：真的留空就照送');
  } finally { await settle(); reset(); }
});

test('淨值目標清空、按了儲存，還在存就打了不算數字的字（例如 1e，瀏覽器給的是空白）：他打的留著，再按會說要填什麼', async () => {
  const slow = deferred();
  try {
    await openAt({ seed: { netWorthTarget: 17_000_000 }, from: { netWorthTargetWan: '1700' } });
    type('netWorthTargetWan', ''); hold.putAfter.push(slow.promise);
    click('saveGoal'); await settle();
    const box = el('netWorthTargetWan'), written = /** @type {any[]} */ ([]);
    // jsdom 沒有「看得到字、拿到的是空白」這種格子：改看程式有沒有往那一格寫字，寫了，真的瀏覽器就把 1e 洗掉
    Object.defineProperty(box, 'value', { configurable: true, get: () => '', set: v => { written.push(v); } });
    Object.defineProperty(box, 'validity', { configurable: true, value: { badInput: true } });
    box.dispatchEvent(new /** @type {any} */ (globalThis).Event('input', { bubbles: true }));
    slow.release(); await settle();
    assert.equal(store.netWorthTarget, null, '前提：清空的那一次存好了');
    assert.deepEqual(written, []);
    el('toast-root').replaceChildren();
    click('saveGoal'); await settle();
    assert.deepEqual([toasts(), puts.length], ['淨值目標請輸入大於 0 的數字，或留空關閉。', 1]);
  } finally { slow.release(); await settle(); reset(); }
});

for (const typed of [0, -7]) test(`淨值目標打 ${typed}：不送，說要填大於 0 的數字，原本的目標留著`, async () => {
  try {
    await openAt({ seed: { netWorthTarget: 17_000_000 }, from: { netWorthTargetWan: '1700' } });
    el('toast-root').replaceChildren();
    type('netWorthTargetWan', typed); click('saveGoal'); await settle();
    assert.equal(toasts(), '淨值目標請輸入大於 0 的數字，或留空關閉。');
    assert.deepEqual([puts, store.netWorthTarget], [[], 17_000_000]);
  } finally { await settle(); reset(); }
});

for (const id of ['aiCapPerBill', 'aiCapPerDay']) for (const typed of ['', 0]) test(`AI 發數上限「${id === 'aiCapPerBill' ? '單張' : '單日'}」${typed === '' ? '清空' : '打 0'}：不送，說要填什麼`, async () => {
  try {
    await openAt({ from: {} });
    const before = store[id];
    el('toast-root').replaceChildren();
    change(id, typed); await settle();
    assert.equal(toasts(), '上限要是至少 1 的整數');
    assert.deepEqual([puts, store[id]], [[], before]);
  } finally { await settle(); reset(); }
});

test('存一張卡：別張卡打到一半的字不動，也還算動過', async () => {
  try {
    await openAt(card('配置偏離提醒'));
    type('allocationDriftPct', 7);
    type('emergencyFundMonths', 9); click('saveEfund'); await settle();
    assert.deepEqual([look('emergencyFundMonths'), look('allocationDriftPct'), store.allocationDriftPct], ['9', '7', 5]);
    click('saveAlloc'); await settle();
    assert.equal(store.allocationDriftPct, 7);
  } finally { await settle(); reset(); }
});

test('淨值目標：打字的時候，換算的字就跟著變，還沒有存', async () => {
  try {
    await openAt(card('淨值目標'));
    type('netWorthTargetWan', 1700);
    assert.match(look('netWorthTargetPreview'), /17,000,000/);
    assert.equal(puts.length, 0);
  } finally { await settle(); reset(); }
});

for (const [was, now, says, box] of /** @type {[number|null, number|null, RegExp, string][]} */ ([
  [null, 17000000, /^淨值目標已儲存/, '1700'], [7000000, null, /^淨值目標已清除/, ''],
])) test(`淨值目標沒有動，別的分頁${now ? '設了' : '清掉了'}：提示照存檔說，那一格與換算的字也換`, async () => {
  try {
    await openAt({ seed: { netWorthTarget: was }, from: { netWorthTargetWan: was ? '700' : '' } });
    el('toast-root').replaceChildren();
    store.netWorthTarget = now;
    click('saveGoal'); await settle();
    assert.match(toasts(), says);
    assert.deepEqual([store.netWorthTarget, look('netWorthTargetWan')], [now, box]);
    assert.match(look('netWorthTargetPreview'), now ? /17,000,000/ : /留空後儲存/);
  } finally { await settle(); reset(); }
});

for (const c of SAVE_CARDS) test(`存檔超過 5 秒才有結果、畫面早就重畫過：新畫面不動，重開就看得到｜${c.name}`, async (t) => {
  const put = deferred();
  try {
    await openAt(c);
    t.mock.timers.enable({ apis: ['setTimeout'] });
    hold.putBefore.push(put.promise);
    c.edit(); c.save(); await settle();
    const page = mark();
    await startRerender('direct', null);
    t.mock.timers.tick(5_000); await settle();
    assert.equal(page.painted(), true, '前提：等滿 5 秒，已經照讀到的畫');
    put.release(); await settle();
    assert.deepEqual(stored(c.kept), c.kept, '前提：存檔有結果了');
    assert.deepEqual(looks(c.from), c.from);
    t.mock.timers.reset();
    await go('#dashboard'); await go('#settings');
    assert.deepEqual(looks(c.to), c.to);
  } finally { t.mock.timers.reset(); put.release(); await settle(); reset(); }
});

test('存檔超過 5 秒才有結果、畫面早就重畫過：在新畫面上打的字都留著，再按儲存照送；同一格又改、改同一張卡的另一格都一樣', async (t) => {
  const slow = deferred();
  try {
    await openAt(card('投資原則'));
    t.mock.timers.enable({ apis: ['setTimeout'] });
    hold.putBefore.push(slow.promise);
    type('levCapPct', 1.7); click('savePrinciples'); await settle();
    const page = mark();
    await startRerender('direct', null);
    t.mock.timers.tick(5_000); await settle();
    assert.equal(page.painted(), true, '前提：等滿 5 秒，已經照讀到的畫');
    type('levCapPct', 1.7); type('chinaCapPct', 17);   // 又打了一次跟剛才送出去的一樣的
    slow.release(); await settle();
    assert.deepEqual([look('levCapPct'), look('chinaCapPct')], ['1.7', '17']);
    puts.length = 0; click('savePrinciples'); await settle();
    assert.deepEqual(puts, [{ levCapPct: 1.7, chinaCapPct: 17 }]);
  } finally { t.mock.timers.reset(); slow.release(); await settle(); reset(); }
});

/** 一定要有數字的格子：id（跟存檔欄位同名）、畫面上的名字、它那張卡的儲存鍵、同一張卡的另一格。 @type {[string, string, string, string|null][]} */
const MUST_FILL = [
  ['emergencyFundMonths', '緊急預備金目標', 'saveEfund', null],
  ['allocationDriftPct', '資產配置偏離提醒', 'saveAlloc', null],
  ['ibConcentrationPct', '單一個股上限', 'savePrinciples', 'levCapPct'],
  ['equityCapPct', '股票總曝險上限', 'savePrinciples', 'levCapPct'],
  ['countryCapPct', '單一國家上限', 'savePrinciples', 'levCapPct'],
  ['chinaCapPct', '中國上限', 'savePrinciples', 'levCapPct'],
  ['levCapPct', '融資槓桿上限', 'savePrinciples', 'chinaCapPct'],
  ['ibMaintenancePct', 'IB 維持保證金率', 'savePrinciples', 'levCapPct'],
  ['ibIdleCashAlert', 'IB 閒置現金提醒門檻', 'saveFxCash', 'fxHigh'],
  ['fxHigh', '換匯區間：美元→台幣', 'saveFxCash', 'fxLow'],
  ['fxLow', '換匯區間：台幣→美元', 'saveFxCash', 'fxHigh'],
];
for (const [id, name, save, other] of MUST_FILL) test(`清空「${name}」按儲存：說是哪一格，整張卡不送，打的字都留著；補好再按就存`, async () => {
  try {
    await openAt({ from: {} });
    const before = structuredClone(store);
    if (other) type(other, 77);
    type(id, ''); el('toast-root').replaceChildren();
    click(save); await settle();
    assert.equal(toasts(), `「${name}」沒有填數字，這次沒有存`);
    assert.deepEqual([puts, store], [[], before]);
    assert.deepEqual([look(id), other && look(other)], ['', other && '77']);
    el('toast-root').replaceChildren();
    type(id, 27); click(save); await settle();
    assert.deepEqual(puts, [{ [id]: 27, ...(other ? { [other]: 77 } : {}) }]);
    assert.match(toasts(), /已儲存/);
    assert.deepEqual([store[id], look(id)], [27, '27']);
  } finally { await settle(); reset(); }
});

test('同一張卡兩格都空著：兩格都說', async () => {
  try {
    await openAt({ from: {} });
    type('levCapPct', ''); type('ibConcentrationPct', '');
    el('toast-root').replaceChildren();
    click('savePrinciples'); await settle();
    assert.equal(toasts(), '「單一個股上限」「融資槓桿上限」沒有填數字，這次沒有存');
    assert.equal(puts.length, 0);
  } finally { await settle(); reset(); }
});

for (const [id, name, save] of MUST_FILL) test(`「${name}」明確打 0：照送，不當成空白`, async () => {
  try {
    await openAt({ from: {} });
    type(id, 0); el('toast-root').replaceChildren();
    click(save); await settle();
    assert.deepEqual(puts, [{ [id]: 0 }]);
    assert.match(toasts(), /已儲存/);
    assert.deepEqual([store[id], look(id)], [0, '0']);
  } finally { await settle(); reset(); }
});

test('打負數：說是哪一格，整張卡不送，打的字都留著；改好再按就存', async () => {
  try {
    await openAt({ from: {} });
    for (const [id, name, save] of MUST_FILL) {
      puts.length = 0; type(id, -7); el('toast-root').replaceChildren();
      click(save); await settle();
      assert.deepEqual([toasts(), puts, look(id)], [`「${name}」不能是負數，這次沒有存`, [], '-7']);
      type(id, 7); click(save); await settle();
      assert.deepEqual([puts, store[id]], [[{ [id]: 7 }], 7]);
    }
    puts.length = 0; type('fxHigh', -1); type('fxLow', ''); el('toast-root').replaceChildren();
    click('saveFxCash'); await settle();
    assert.deepEqual([toasts(), puts], ['「換匯區間：台幣→美元」沒有填數字，這次沒有存', []], '又有空的又有負的：先說空的');
  } finally { await settle(); reset(); }
});

test('五個提醒門檻旁邊寫著「打 0＝不提醒」，別的格子沒有', async () => {
  try {
    await openAt({ from: {} });
    const said = [...el('view').querySelectorAll('label')].filter(each => each.textContent.includes('打 0＝不提醒')).map(each => [each.nextElementSibling?.id, each.textContent.split('——')[0]]);
    assert.deepEqual(said, [
      ['emergencyFundMonths', '緊急預備金目標（月；打 0＝不提醒）'],
      ['allocationDriftPct', '資產配置偏離提醒（%；打 0＝不提醒）'],
      ['ibIdleCashAlert', 'IB 閒置現金提醒門檻（美元 USD；打 0＝不提醒）'],
      ['fxHigh', '換匯區間：美元→台幣（≥ 此值提醒分批換台幣；打 0＝不提醒）'],
      ['fxLow', '換匯區間：台幣→美元（≤ 此值提醒分批換美元；打 0＝不提醒）'],
    ]);
  } finally { await settle(); reset(); }
});

test('留空有意義的 Query ID：清空照存', async () => {
  try {
    await openAt(card('IBKR 連線的 Query ID'));
    type('flexQueryId', ''); click('saveIb'); await settle();
    assert.deepEqual(puts, [{ ib: { flexQueryId: '' } }]);
    assert.equal(store.ib.flexQueryId, '');
  } finally { await settle(); reset(); }
});

test('存檔裡從來沒有 Query ID（舊備份還原的）：只貼 Token 存好之後，那一格還是空的', async () => {
  try {
    await openAt({ seed: { ib: {} }, from: { flexQueryId: '' } });
    type('flexToken', 'synthetic-7'); click('saveIb'); await settle();
    assert.deepEqual([store.ib, look('flexQueryId')], [{ flexToken: 'synthetic-7' }, '']);
  } finally { await settle(); reset(); }
});
