// @ts-check
// 設定頁：整頁重畫讀資料的途中有這個分頁送出的設定存檔時，畫出來的要等於存檔，不改字再按一次儲存也不會把舊值寫回去（FIN-143）。
// 兩次重畫疊在一起時，較晚那次畫好之後，較早那次讀不到也不可以動畫面。
// 做法同 test/daily-numbers-ui.test.js：jsdom 給全域、fetch 假櫃檯、真的 import 整張 app.js。不可與別的考題合檔。
// 假櫃檯的檢查與投影用後端真的 sanitizeSettings、projectSettings；合併照 lib/repo.js 的 updateSettings 仿寫。
// 守不到：真瀏覽器的排版與它自己的排隊；別的瀏覽器分頁或裝置的寫入，與送出後超過 5 秒才有結果的存檔會不會寫回舊值（待辦 FIN-144）。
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
    allocation: { rows: [{ class: '現金', value: 0, targetPct: 100, diff: 0 }], total: 0 }, ib: { totalPnl: 0, totalValue: 0, count: 0, hasLoan: false }, subscriptions: { monthly: 0, count: 0, yearly: 0 }, netWorth: 0, assets: 0, liabilities: 0, byClass: {}, defaultFx: [], missingFx: [] },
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
/** 下一次該類請求要等誰放行；照先後各扣一個。before＝寫入（或取值）之前，after＝之後、回應之前。put／get＝設定，clear＝清除密碼，auto＝開機自動更新。tx＝記錄、cat＝支出分類：這兩種扣住時值已經取好，只用來讓那次讀取晚到或失敗。 */
const hold = { putBefore: /** @type {Promise<void>[]} */ ([]), putAfter: /** @type {Promise<void>[]} */ ([]), getBefore: /** @type {Promise<void>[]} */ ([]), getAfter: /** @type {Promise<void>[]} */ ([]), clearBefore: /** @type {Promise<void>[]} */ ([]), autoBefore: /** @type {Promise<void>[]} */ ([]),
  txBefore: /** @type {Promise<void>[]} */ ([]), catBefore: /** @type {Promise<void>[]} */ ([]) };
/** 下一次 PUT：fail＝失敗、沒有寫入；lost＝已經寫入、回應沒回來。 @type {''|'fail'|'lost'} */
let badPut = '';
/** 設了就讓下一次設定讀取失敗。 */
let failGet = false;
/** 前端讀了幾次設定、抓了幾次報價。 */
let reads = 0, quotes = 0;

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
    const path = String(url).split('?')[0], method = String(init?.method || 'GET').toUpperCase();   // 轉大寫：真的 fetch 對 get、head、post、put、delete 就是這樣送
    if (path === '/api/quotes') quotes++;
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
    } else if (path === '/api/db') {
      body = { accounts: [], settings: structuredClone(projectSettings(store)) };
    } else if (path === '/api/statement/password/clear') {
      await hold.clearBefore.shift();
      store = { ...store, rememberedStatementPasswords: '' };
      body = { ok: true, count: 0 };
    } else if (path === '/api/quotes/refresh-auto') {
      await hold.autoBefore.shift();
    } else if (path === '/api/transactions') {
      await hold.txBefore.shift();
    } else if (path === '/api/categories' && method === 'GET') {
      await hold.catBefore.shift();
    }
    return new Response(JSON.stringify(body), { status: 200, headers: { 'Content-Type': 'application/json' } });
  } });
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
    assert.equal(await early, '合成斷線');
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
    assert.equal(await later, '合成斷線', '前提：較晚那次也讀不到');
    first.release();
    assert.equal(await early, '合成斷線');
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
