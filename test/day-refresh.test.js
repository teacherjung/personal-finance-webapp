// @ts-check
// 分頁一直開著時的背景更新：什麼時候要做、照什麼順序、請頁面重畫幾次、沒做成的什麼時候再試。時鐘、視窗的事件與伺服器都是假的。
// 守不到：真的瀏覽器從睡眠醒來時會送哪幾個事件；頁面真的換成新的數字（test/day-refresh-ui.test.js）。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createDayRefresh } from '../public/modules/day-refresh.js';

const MIN = 60_000;
const QUOTES = '/quotes/refresh-auto', SNAPSHOT = '/snapshot/auto', BACKUP = '/backup/daily', SETTINGS = '/settings';
/** 2026 年 12 月的某一天幾點；用本地時間造，考題不綁時區。 */
const at = (/** @type {number} */ day, hour = 9, minute = 0) => new Date(2026, 11, day, hour, minute).getTime();
const flush = async () => { for (let i = 0; i < 8; i++) await new Promise(r => setImmediate(r)); };

/**
 * 打開 App，然後讓時間過去。server 裡的每一支要回什麼都可以中途換；回 Promise 就是先扣著。
 * @param {import('node:test').TestContext} t
 * @param {{ now?: number, boot?: any, recorded?: boolean, pricedAt?: number|null, heard?: number, onRedraw?: (tab: any) => void, settle?: boolean }} [opts] recorded、pricedAt、heard＝打開 App 那一次有沒有記成今天、伺服器記著股價是幾點開始抓的（null＝沒讀到）、這個分頁幾點收到
 */
async function open(t, { now = at(23), boot = { refreshed: true, updated: 7, skipped: 0 }, recorded = true, pricedAt = now, heard = now, onRedraw, settle = true } = {}) {
  t.mock.timers.enable({ apis: ['Date', 'setTimeout', 'setInterval'], now });
  const win = new EventTarget(), doc = Object.assign(new EventTarget(), { visibilityState: 'visible' });
  /** @type {string[]} */ let asked = [];
  /** @type {any[]} */ const redrawn = [];
  /** @type {any[]} */ const backups = [];
  /** @type {any[]} */ const reports = [];
  let priceAt = pricedAt === null ? null : new Date(pricedAt).toISOString();   // 伺服器記著的「上次抓到股價」
  /** @type {Record<string, () => any>} */
  const server = {
    [QUOTES]: () => { priceAt = new Date().toISOString(); return { refreshed: true, updated: 7, skipped: 0 }; },
    [SNAPSHOT]: () => ({ recorded: true, subsRolled: [] }), [BACKUP]: () => ({ created: true }), [SETTINGS]: () => ({ quotesLastAt: priceAt }),
  };
  /** @type {(report: any) => void} */ let bootDone = () => {};
  const settled = new Promise(r => { bootDone = r; });
  const day = createDayRefresh({
    api: async path => { asked.push(path); return server[path](); }, settled: () => settled, timeoutMs: 30_000,
    redraw: change => { redrawn.push(change); onRedraw?.(tab); }, showBackup: status => { backups.push(status); },
  });
  day.onReport(report => { reports.push(report); });
  const tab = {
    day, win, doc, server, redrawn, backups, reports,
    /** 開機那一串跑完了。 */
    settle: async () => {
      bootDone({ at: new Date(now).toISOString(), quotesAt: new Date(heard).toISOString(), stamps: { quotesLastAt: priceAt }, results: { quotes: { ok: true, value: boot }, snapshot: recorded ? { ok: true, value: {} } : { ok: false, error: new Error('沒記成') }, accounts: { ok: true, value: { changed: 7 } } } });
      await flush();
    },
    /** 從上次看到現在，送出去過哪幾個請求。 */
    sent: async () => { await flush(); const list = asked; asked = []; return list; },
    /** 時鐘跳到這個時候，計時器不動。 */
    jump: (/** @type {number} */ to) => t.mock.timers.setTime(to),
    /** 開著看，過幾分鐘。 */
    pass: async (/** @type {number} */ minutes) => { for (let i = 0; i < minutes; i++) { t.mock.timers.tick(MIN); await flush(); } },
    back: () => win.dispatchEvent(new Event('focus')),
  };
  day.watch(/** @type {any} */ (win), /** @type {any} */ (doc));
  await flush();
  if (settle) await tab.settle();
  return tab;
}
/** 先扣著不回；叫它才放行。 */
const held = () => { /** @type {(answer: any) => void} */ let go = () => {}; const wait = new Promise(r => { go = r; }); return { reply: () => wait, go }; };
const NO_DATA = () => ({ refreshed: false, updated: 0, reason: 'no-data' }), FRESH = { refreshed: false, updated: 0, reason: 'fresh' };
const fail = () => { throw new TypeError('Failed to fetch'); };
const FIRST = [QUOTES, SNAPSHOT, BACKUP, SETTINGS], AGAIN = [QUOTES, SNAPSHOT, SETTINGS];

/** 他回來的每一種樣子。 @type {[string, (tab: any) => unknown][]} */
const RETURNS = [
  ['換頁', tab => tab.win.dispatchEvent(new Event('hashchange'))], ['切回這個視窗', tab => tab.back()], ['按上一頁回到這個網站', tab => tab.win.dispatchEvent(new Event('pageshow'))],
  ['切回這個分頁', tab => tab.doc.dispatchEvent(new Event('visibilitychange'))], ['網路剛通', tab => tab.win.dispatchEvent(new Event('online'))], ['一直開著看，過了半夜', tab => tab.pass(1)],
];

test('隔天：他回來的每一種樣子都會更新一次；分頁藏在後面時都不動，回來才做', async (t) => {
  for (const [how, come] of RETURNS) await t.test(how, async (t) => {
    const tab = await open(t);
    tab.jump(at(24, 0, 1));
    tab.doc.visibilityState = 'hidden';
    await come(tab);
    assert.deepEqual(await tab.sent(), [], '藏著的時候不動');
    tab.doc.visibilityState = 'visible';
    await come(tab);
    assert.deepEqual(await tab.sent(), FIRST);
    await come(tab);
    assert.deepEqual(await tab.sent(), [], '同一天不重做');
  });
});

test('打開 App 那一串還沒跑完：過了一天、換頁、開始畫，都不另外更新，也不叫頁面等', async (t) => {
  const tab = await open(t, { settle: false });
  tab.jump(at(24));
  for (const [, come] of RETURNS) await come(tab);
  assert.deepEqual([tab.day.wait(() => true), tab.day.latest(), await tab.sent()], [undefined, undefined, []]);
  await tab.settle();
  tab.back();
  assert.deepEqual(await tab.sent(), FIRST, '跑完之後就照看');
});

test('同一天：隔不到一小時回來不動，滿一小時才重抓，不再備份一次；沒有離開過就不抓', async (t) => {
  const tab = await open(t);
  tab.jump(at(23, 9, 59));
  tab.back();
  assert.deepEqual(await tab.sent(), []);
  tab.jump(at(23, 10));
  tab.back();
  assert.deepEqual([await tab.sent(), tab.redrawn, tab.day.turn], [AGAIN, [{ newDay: false, rolled: false }], 0]);
  await tab.pass(3 * 60);
  tab.win.dispatchEvent(new Event('online'));
  assert.deepEqual(await tab.sent(), [], '一直看著，過了三小時；網路斷了又通也一樣，股價本來就拿到了');
  tab.back();
  assert.deepEqual(await tab.sent(), AGAIN);
});

test('電腦睡過：醒來時沒有任何事件，也當成他剛回來', async (t) => {
  const tab = await open(t);
  tab.jump(at(23, 14));   // 睡著的時候計時器停著，醒來時鐘已經往前跳了
  await tab.pass(1);
  assert.deepEqual(await tab.sent(), AGAIN);
});

test('電腦的時鐘往回調過：回來就重抓，不必等時鐘追上原來的時間', async (t) => {
  const tab = await open(t, { now: at(23, 14) });
  tab.jump(at(23, 9));
  tab.back();
  assert.deepEqual(await tab.sent(), AGAIN);
});

test('電腦的時鐘往回調過，回來又沒抓到：照樣寫沒抓到，過十分鐘再試', async (t) => {
  const tab = await open(t, { now: at(23, 14) });
  tab.server[QUOTES] = NO_DATA;
  tab.jump(at(23, 9));
  tab.back();
  assert.deepEqual([await tab.sent(), tab.day.report?.results.quotes.value.reason], [AGAIN, 'no-data']);
  tab.jump(at(23, 9, 10));
  tab.back();
  assert.deepEqual(await tab.sent(), AGAIN);
});

test('一件一件來：股價有結果才記今天，兩件都好了才請頁面重畫，再備份、再讀時間；做到一半又回來幾次，還是只有這一次', async (t) => {
  const tab = await open(t), steps = { [QUOTES]: held(), [SNAPSHOT]: held(), [BACKUP]: held(), [SETTINGS]: held() };
  for (const [path, step] of Object.entries(steps)) tab.server[path] = step.reply;
  tab.jump(at(24));
  tab.back();
  for (const [i, path] of FIRST.entries()) {
    for (const [, come] of RETURNS.slice(0, 5)) await come(tab);
    assert.deepEqual(await tab.sent(), [path], `第 ${i + 1} 件還沒有結果，下一件不可以先送`);
    assert.deepEqual([tab.redrawn.length, tab.backups.length, tab.reports.length], [i > 1 ? 1 : 0, i > 2 ? 1 : 0, 0], path);
    steps[path].go({ refreshed: true, recorded: true, created: true });
  }
  await flush();
  assert.deepEqual([await tab.sent(), tab.redrawn, tab.backups, tab.reports.length], [[], [{ newDay: true, rolled: false }], [{ refreshed: true, recorded: true, created: true }], 1]);
});

test('股價一直沒有回應：等到上限就當成沒抓到，今天照樣記', async (t) => {
  const tab = await open(t);
  tab.server[QUOTES] = held().reply;
  tab.jump(at(24));
  tab.back();
  assert.deepEqual(await tab.sent(), [QUOTES]);
  t.mock.timers.tick(30_000);
  assert.deepEqual([await tab.sent(), tab.day.note()], [[SNAPSHOT, BACKUP, SETTINGS], '報價 12/23']);
});

test('隔天股價沒抓到：今天照記；十分鐘內不再試，滿十分鐘再試，網路剛通馬上試；抓到了就恢復', async (t) => {
  for (const [why, miss] of /** @type {[string, () => any][]} */ ([['伺服器說沒抓到', NO_DATA], ['匯率有、股價一檔都沒有', () => ({ refreshed: true, updated: 0, skipped: 7, reason: 'no-prices' })], ['斷線', fail]])) await t.test(why, async (t) => {
    const tab = await open(t);
    tab.server[QUOTES] = miss;
    tab.jump(at(24));
    tab.back();
    assert.deepEqual([await tab.sent(), tab.day.note(), tab.day.turn], [FIRST, '報價 12/23', 1]);
    await tab.pass(9);
    tab.back();
    assert.deepEqual(await tab.sent(), [], '九分鐘');
    await tab.pass(1);
    assert.deepEqual(await tab.sent(), AGAIN, '十分鐘；今天的備份做過了');
    tab.win.dispatchEvent(new Event('online'));
    assert.deepEqual(await tab.sent(), AGAIN, '網路剛通');
    tab.server[QUOTES] = () => ({ refreshed: true, updated: 7, skipped: 0 });
    tab.win.dispatchEvent(new Event('online'));
    assert.deepEqual([await tab.sent(), tab.day.note()], [AGAIN, '']);
    await tab.pass(20);
    tab.back();
    assert.deepEqual(await tab.sent(), [], '抓到了，回到一小時才抓一次');
  });
});

test('今天沒記成：不說換了一天、不備份；十分鐘後再試，他換頁馬上再試，記成了才算', async (t) => {
  const tab = await open(t);
  tab.server[SNAPSHOT] = fail;
  tab.jump(at(24));
  await tab.pass(1);
  assert.deepEqual([await tab.sent(), tab.redrawn, tab.day.turn, tab.backups], [AGAIN, [{ newDay: false, rolled: false }], 0, []]);
  await tab.pass(9);
  assert.deepEqual(await tab.sent(), []);
  await tab.pass(1);
  assert.deepEqual(await tab.sent(), AGAIN);
  tab.server[SNAPSHOT] = () => ({ recorded: true });
  tab.win.dispatchEvent(new Event('hashchange'));
  assert.deepEqual([await tab.sent(), tab.redrawn.at(-1), tab.day.turn, tab.backups.length], [FIRST, { newDay: true, rolled: false }, 1, 1]);
});

test('伺服器回了，說這次沒有記（日期比記過的還早、算不出正常的數字）：再試也一樣，不再試', async (t) => {
  for (const reply of [{ recorded: false, daily: null, skipped: '2026-12-31' }, { recorded: false, daily: null }]) await t.test(reply.skipped ?? '算不出來', async (t) => {
    const tab = await open(t);
    tab.server[SNAPSHOT] = () => reply;
    tab.jump(at(24));
    tab.back();
    assert.deepEqual([await tab.sent(), tab.day.turn], [FIRST, 1]);
    await tab.pass(20);
    tab.back();
    assert.deepEqual(await tab.sent(), []);
  });
});

test('備份連不上：不當成備份壞了，後面照做', async (t) => {
  const tab = await open(t);
  tab.server[BACKUP] = fail;
  tab.jump(at(24));
  tab.back();
  assert.deepEqual([await tab.sent(), tab.backups, tab.reports.length], [FIRST, [], 1]);
});

test('同一天再更新一次，畫面要不要重畫：有新的股價、今天的數字變了、續費日往後推了、或日期旁邊那幾個字要換，才重畫', async (t) => {
  const got = () => ({ refreshed: true, updated: 7, skipped: 0 }), same = () => ({ recorded: false, subsRolled: [] });
  for (const [why, boot, quotes, snapshot, want] of /** @type {[string, any, () => any, () => any, any[]][]} */ ([
    ['有新的股價', got(), got, same, [{ newDay: false, rolled: false }]],
    ['伺服器說一小時內抓過：可能是別的分頁抓的，這一頁還是舊的', got(), () => FRESH, same, [{ newDay: false, rolled: false }]],
    ['上次有、這次沒抓到：要寫是哪一天的', got(), NO_DATA, same, [{ newDay: false, rolled: false }]],
    ['上次沒抓到，這次伺服器說一小時內抓過：別的分頁抓到了', NO_DATA(), () => FRESH, same, [{ newDay: false, rolled: false }]],
    ['上次、這次都沒抓到，也沒有別的變', NO_DATA(), NO_DATA, same, []],
    ['都沒抓到，今天的數字變了', NO_DATA(), NO_DATA, () => ({ recorded: true }), [{ newDay: false, rolled: false }]],
    ['股價都沒有、匯率換了新的：伺服器存匯率的時候就記好今天了，後面那一步會說沒有要記的', NO_DATA(), () => ({ refreshed: true, updated: 0, skipped: 7, reason: 'no-prices' }), same, [{ newDay: false, rolled: false }]],
    ['都沒抓到，續費日往後推了', NO_DATA(), NO_DATA, () => ({ recorded: false, subsRolled: [{ id: 's1' }] }), [{ newDay: false, rolled: true }]],
  ])) await t.test(why, async (t) => {
    const tab = await open(t, { boot });
    tab.redrawn.length = 0;
    tab.server[QUOTES] = quotes; tab.server[SNAPSHOT] = snapshot;
    tab.jump(at(23, 11));
    tab.back();
    assert.deepEqual([await tab.sent(), tab.redrawn], [AGAIN, want]);
  });
});

test('換了一天，股價上次、這次都沒抓到，今天的數字也沒有變：還是要重畫，日期跟「還有幾天」都換了', async (t) => {
  const tab = await open(t, { boot: NO_DATA() });
  tab.redrawn.length = 0;
  tab.server[QUOTES] = NO_DATA; tab.server[SNAPSHOT] = () => ({ recorded: false, subsRolled: [] });
  tab.jump(at(24));
  tab.back();
  assert.deepEqual([await tab.sent(), tab.redrawn], [FIRST, [{ newDay: true, rolled: false }]]);
});

test('換日後的第一次畫要等新的數字：好了才放行，不另外請頁面重畫；同一天、或已經有結果了就不用等', async (t) => {
  const tab = await open(t), prices = held(), backup = held();
  assert.equal(tab.day.wait(() => true), undefined);
  tab.server[QUOTES] = prices.reply; tab.server[BACKUP] = backup.reply;
  tab.jump(at(24));
  let drawn = 0;
  const first = tab.day.wait(() => true)?.then(() => { drawn++; }), second = tab.day.wait(() => true)?.then(() => { drawn++; });
  assert.ok(first && second);
  assert.deepEqual([await tab.sent(), drawn], [[QUOTES], 0], '同時畫兩次也只更新一次');
  prices.go({ refreshed: true });
  assert.deepEqual([await tab.sent(), drawn, tab.redrawn], [[SNAPSHOT, BACKUP], 2, []], '數字有了就畫，不用等到備份好');
  assert.equal(tab.day.wait(() => true), undefined);
  backup.go({ created: true });
  assert.deepEqual(await tab.sent(), [SETTINGS]);
  tab.server[QUOTES] = held().reply;
  tab.jump(at(24, 11));
  tab.back();
  assert.deepEqual([await tab.sent(), tab.day.wait(() => true)], [[QUOTES], undefined], '同一天正在更新：畫面上的字都還對，不用等');
});

test('在等的那一次畫已經不算數、或等了五秒先畫了：數字到了要請頁面重畫，不然停在昨天的', async (t) => {
  await t.test('不算數了', async (t) => {
    const tab = await open(t);
    tab.jump(at(24));
    void tab.day.wait(() => false);
    assert.deepEqual([await tab.sent(), tab.redrawn], [FIRST, [{ newDay: true, rolled: false }]]);
  });
  await t.test('等了五秒', async (t) => {
    const tab = await open(t), prices = held();
    tab.server[QUOTES] = prices.reply;
    tab.jump(at(24));
    let drawn = 0;
    void tab.day.wait(() => true)?.then(() => { drawn++; });
    t.mock.timers.tick(4_999); await flush();
    assert.equal(drawn, 0);
    t.mock.timers.tick(1); await flush();
    assert.deepEqual([drawn, tab.day.note()], [1, '報價 12/23'], '先畫出來，寫上是哪一天的股價');
    prices.go({ refreshed: true });
    await flush();
    assert.deepEqual(tab.redrawn, [{ newDay: true, rolled: false }]);
  });
});

test('幾次畫共用同一段等待：等到一半換頁，只等剩下的；等過五秒之後再換頁就不等了；隔天重新算', async (t) => {
  const tab = await open(t);
  for (const day of [24, 25]) {
    const prices = held(), /** @type {string[]} */ drawn = [];
    tab.server[QUOTES] = prices.reply;
    tab.jump(at(day));
    void tab.day.wait(() => false)?.then(() => { drawn.push('第一頁'); });
    t.mock.timers.tick(3_000); await flush();
    void tab.day.wait(() => true)?.then(() => { drawn.push('第二頁'); });
    t.mock.timers.tick(1_999); await flush();
    assert.deepEqual(drawn, []);
    t.mock.timers.tick(1); await flush();
    assert.deepEqual([drawn, tab.day.wait(() => true)], [['第一頁', '第二頁'], undefined]);
    prices.go({ refreshed: true });
    await flush();
    assert.deepEqual(tab.redrawn.splice(0), [{ newDay: true, rolled: false }]);
  }
});

test('舊的那一頁還在畫面上就不等：照樣開始更新，先寫上是哪一天的股價，數字到了再畫一次', async (t) => {
  const tab = await open(t), prices = held();
  tab.server[QUOTES] = prices.reply;
  tab.jump(at(24));
  assert.equal(tab.day.wait(() => true, true), undefined);
  assert.deepEqual([await tab.sent(), tab.day.note()], [[QUOTES], '報價 12/23']);
  prices.go({ refreshed: true });
  await flush();
  assert.deepEqual([tab.redrawn, tab.day.note()], [[{ newDay: true, rolled: false }], '']);
});

test('網路恢復的那一刻剛好不能試：更新到一半的，跑完馬上再試；分頁藏著的，他一回來就試；拿到了就不用再試', async (t) => {
  const works = () => ({ refreshed: true, updated: 7, skipped: 0 }), online = (/** @type {any} */ tab) => tab.win.dispatchEvent(new Event('online'));
  for (const [how, hidden, answer, after, back] of /** @type {[string, boolean, any, string[], string[]][]} */ ([
    ['更新到一半', false, NO_DATA(), [SNAPSHOT, BACKUP, SETTINGS, ...AGAIN], []], ['更新到一半，分頁又藏起來', true, NO_DATA(), [SNAPSHOT, BACKUP, SETTINGS], AGAIN], ['更新到一半，這一次就拿到了', false, works(), [SNAPSHOT, BACKUP, SETTINGS], []],
  ])) await t.test(how, async (t) => {
    const tab = await open(t), prices = held();
    tab.server[QUOTES] = prices.reply;
    tab.jump(at(24));
    tab.back();
    assert.deepEqual(await tab.sent(), [QUOTES]);
    if (hidden) tab.doc.visibilityState = 'hidden';
    online(tab);
    tab.server[QUOTES] = works;
    prices.go(answer);
    assert.deepEqual(await tab.sent(), after);
    tab.doc.visibilityState = 'visible';
    tab.back();
    assert.deepEqual([await tab.sent(), tab.day.note()], [back, '']);
  });
  await t.test('打開 App 那一串還沒跑完', async (t) => {
    const tab = await open(t, { boot: NO_DATA(), settle: false });
    online(tab);
    assert.deepEqual(await tab.sent(), []);
    await tab.settle();
    assert.deepEqual([await tab.sent(), tab.day.note()], [AGAIN, '']);
  });
  await t.test('上一次沒拿到、分頁藏著', async (t) => {
    const tab = await open(t);
    tab.server[QUOTES] = NO_DATA;
    tab.jump(at(24));
    tab.back();
    assert.deepEqual(await tab.sent(), FIRST);
    tab.doc.visibilityState = 'hidden';
    online(tab);
    await tab.pass(3);
    tab.doc.visibilityState = 'visible';
    assert.deepEqual(await tab.sent(), []);
    tab.back();
    assert.deepEqual(await tab.sent(), AGAIN, '不用等滿十分鐘');
  });
  await t.test('通的時候不缺什麼，後來他自己按了沒拿到：照樣隔十分鐘', async (t) => {
    const tab = await open(t);
    online(tab);
    tab.jump(at(23, 9, 40)); tab.day.priced({ reason: 'no-prices' });
    await tab.pass(9);
    assert.deepEqual(await tab.sent(), []);
    await tab.pass(1);
    assert.deepEqual(await tab.sent(), AGAIN);
  });
});

test('股價有了、今天的數字卻沒記成：同一天的、打開 App 那一次的，都是十分鐘後再試；記成了就不再試', async (t) => {
  for (const [when, recorded, stamp] of /** @type {[string, boolean, number?][]} */ ([['隔一小時多回來的那一次', true], ['伺服器說一小時內抓過的那一次', true, at(23, 10, 50)], ['打開 App 那一次', false]])) await t.test(when, async (t) => {
    const tab = await open(t, { recorded });
    if (stamp) { tab.server[QUOTES] = () => FRESH; tab.server[SETTINGS] = () => ({ quotesLastAt: new Date(stamp).toISOString() }); }
    if (recorded) {
      tab.server[SNAPSHOT] = fail;
      tab.jump(at(23, 11));
      tab.back();
      assert.deepEqual(await tab.sent(), AGAIN);
    }
    tab.server[SNAPSHOT] = () => ({ recorded: true });
    await tab.pass(9);
    assert.deepEqual(await tab.sent(), []);
    await tab.pass(1);
    assert.deepEqual(await tab.sent(), AGAIN);
    await tab.pass(30);
    assert.deepEqual(await tab.sent(), []);
  });
});

test('請頁面重畫時，頁面又問要不要等：今天一直記不成也不可以再叫出一次更新，不然會停不下來', async (t) => {
  /** @type {any[]} */ const waits = [];
  const tab = await open(t, { onRedraw: each => { waits.push(each.day.wait(() => true)); } });
  tab.server[SNAPSHOT] = fail;
  tab.jump(at(24));
  tab.back();
  assert.deepEqual([await tab.sent(), waits], [AGAIN, [undefined]]);
});

test('日期旁邊寫的字：股價不是今天的才寫是哪一天的；不知道是哪一天就說沒更新；他自己按更新拿到了就拿掉。記錄快照時說得更細，連幾點一起說，今天稍早的也說', async (t) => {
  const lastYear = new Date(2025, 11, 31, 9).getTime();
  for (const [why, opened, stamp, want, exact] of /** @type {[string, any, number|null, string, string][]} */ ([
    ['昨天的，別的分頁抓的', {}, at(23, 13, 40), '報價 12/23', '報價 12/23 13:40'], ['去年的要寫年份', { boot: NO_DATA(), pricedAt: lastYear }, lastYear, '報價 2025/12/31', '報價 2025/12/31 09:00'],
    ['今天稍早抓過的不用寫', {}, at(24, 0, 30), '', '報價 12/24 00:30'],
    ['這次沒讀到，打開 App 那一次知道', {}, null, '報價 12/23', '報價 12/23 09:00'], ['兩次都沒讀到', { pricedAt: null }, null, '報價沒更新', '報價沒更新'],
  ])) await t.test(why, async (t) => {
    const tab = await open(t, opened), said = () => [tab.day.note(), tab.day.note(true)];
    if (!opened.boot) assert.deepEqual(said(), ['', '']);
    tab.server[QUOTES] = NO_DATA;
    tab.server[SETTINGS] = () => ({ quotesLastAt: stamp && new Date(stamp).toISOString() });
    tab.jump(at(24));
    tab.back();
    await flush();
    assert.deepEqual(said(), [want, exact]);
    tab.day.priced({ skipped: 0 });
    assert.deepEqual(said(), ['', '']);
  });
});

test('他自己按更新拿到了股價：最下面那一塊照他按的那一次寫，自動的本來就有抓到也一樣，按了兩次照後面那一次；之後自動的又抓不到，日期旁邊照比較晚的那一次寫，不會寫回更早的那一天', async (t) => {
  const tab = await open(t), works = tab.server[QUOTES];
  const nextDay = async (/** @type {number} */ day) => { tab.jump(at(day)); tab.back(); await flush(); return tab.day.note(); };
  const stamp = () => tab.day.report?.stamps.quotesLastAt;
  for (const [minute, skipped] of [[20, 2], [30, 0]]) {
    tab.jump(at(23, 9, minute));
    tab.day.priced({ skipped });
    assert.deepEqual([stamp(), tab.day.report?.results.quotes], [new Date(at(23, 9, minute)).toISOString(), { ok: true, value: { refreshed: true, skipped } }]);
  }
  tab.server[QUOTES] = NO_DATA;
  assert.equal(await nextDay(24), '報價 12/23');
  tab.jump(at(24) + 7_000);
  tab.day.priced({ skipped: 0 });
  assert.deepEqual([stamp(), tab.day.report?.results.quotes], [new Date(at(24) + 7_000).toISOString(), { ok: true, value: { refreshed: true, skipped: 0 } }], '最下面那一塊也說更新好了，寫的是剛才那一次');
  await tab.sent();
  await tab.pass(10);
  assert.deepEqual([await tab.sent(), tab.day.note()], [AGAIN, ''], '十分鐘後自動再試，還是沒有；他今天按過了');
  assert.equal(tab.day.report?.results.quotes.value.reason, 'no-data', '那是在他按之後才試的，不可以說成更新好了');
  assert.deepEqual([await nextDay(25), stamp()], ['報價 12/24', new Date(at(24) + 7_000).toISOString()]);
  tab.server[QUOTES] = works;
  assert.equal(await nextDay(26), '');
  tab.server[QUOTES] = NO_DATA;
  assert.equal(await nextDay(27), '報價 12/26', '自動的又抓到過一次，那次比較晚');
});

test('他按了更新就去別頁：跑完時請他正在看的那一頁重畫，只說數字換新；說成換了一天的話，寫著「還有幾天」的那幾頁也會重來', async (t) => {
  const tab = await open(t);
  tab.day.redraw();
  assert.deepEqual(tab.redrawn, [{ newDay: false, rolled: false, asked: true }]);
});

test('自動的那一次還在跑、或打開 App 那一串還沒跑完，他自己先按更新拿到了：自動的沒抓到，就算拿到了、不用再試，寫的是他按的時間；自動的也抓到了，幾點、有幾檔沒更新到都照比較晚的那一次說', async (t) => {
  const GOT = { refreshed: true, updated: 7, skipped: 0 }, HIS = { refreshed: true, skipped: 2 };
  /** @param {any} tab @param {any} quotes @param {number} by */
  const right = async (tab, quotes, by) => {
    assert.deepEqual([tab.day.note(), tab.day.report?.stamps.quotesLastAt, tab.day.report?.results.quotes], ['', new Date(by).toISOString(), { ok: true, value: quotes }]);
    await tab.sent();
    await tab.pass(11);
    assert.deepEqual(await tab.sent(), []);
  };
  for (const [why, reply, replied, quotes, by, other] of /** @type {[string, any, number, any, number, boolean?][]} */ ([
    ['沒抓到', NO_DATA(), 8, HIS, 7], ['沒抓到，別的分頁同時抓到了', NO_DATA(), 8, HIS, 8, true], ['比他晚抓到', GOT, 8, GOT, 8], ['比他早抓到，今天的數字還在記', GOT, 5, HIS, 7],
  ])) await t.test(`隔天的，${why}`, async (t) => {
    const tab = await open(t), prices = held(), recorded = held(), works = tab.server[QUOTES];
    if (other) tab.server[SETTINGS] = () => ({ quotesLastAt: new Date(at(24) + 8_000).toISOString() });
    tab.server[QUOTES] = async () => { const answer = await prices.reply(); return answer === GOT ? works() : answer; };
    tab.server[SNAPSHOT] = recorded.reply;
    tab.jump(at(24)); tab.back(); await flush();
    const his = async () => { tab.jump(at(24) + 7_000); tab.day.priced({ skipped: 2 }); }, answered = async () => { tab.jump(at(24) + replied * 1000); prices.go(reply); await flush(); };
    for (const step of replied > 7 ? [his, answered] : [answered, his]) await step();
    tab.jump(at(24) + 9_000); recorded.go({ recorded: true }); await flush();
    await right(tab, quotes, at(24) + by * 1000);
  });
  const began = at(23) + 1_000;   // 伺服器記的是它開始抓的時間
  for (const [why, boot, pricedAt, heard, quotes] of /** @type {[string, any, number, number, any][]} */ ([
    ['沒抓到', NO_DATA(), at(21), 8, HIS], ['說一小時內抓過', FRESH, at(23, 8, 30), 8, HIS], ['比他早抓到', GOT, began, 5, HIS], ['比他晚抓到', GOT, began, 8, GOT],
  ])) await t.test(`打開 App 那一次，${why}`, async (t) => {
    const tab = await open(t, { settle: false, boot, pricedAt, heard: at(23) + heard * 1000 });
    tab.jump(at(23) + 7_000); tab.day.priced({ skipped: 2 });
    tab.jump(at(23) + 9_000); await tab.settle();
    assert.deepEqual([tab.redrawn, tab.reports], [[], quotes === HIS ? [tab.day.report] : []], '日期旁邊沒有字要寫，不用再畫一次；最下面那一塊已經照打開 App 的結果畫了，照他按的寫才要換');
    await right(tab, quotes, at(23) + 7_000);
  });
});

test('他自己按更新卻沒拿到：最下面那一塊寫他按的這一次，時間是上次拿到的；從他按的時候算，隔十分鐘再試，網路剛通、按「記錄本月快照」就馬上試；說一小時內抓過的，不是他這一次抓的，不算', async (t) => {
  const NONE = { ok: true, value: { refreshed: false, reason: 'no-prices' } }, stamp = new Date(at(23)).toISOString();
  /** @type {[string, (tab: any) => unknown][]} */
  const ways = [
    ['過十分鐘', async tab => { await tab.pass(9); tab.back(); assert.deepEqual(await tab.sent(), [], '九分鐘'); await tab.pass(1); }],
    ['網路剛通', tab => tab.win.dispatchEvent(new Event('online'))], ['按「記錄本月快照」', tab => assert.ok(tab.day.latest(), '要等它')],
  ];
  for (const [how, come] of ways) await t.test(how, async (t) => {
    const tab = await open(t), before = tab.day.report;
    tab.jump(at(23, 9, 40));
    tab.day.priced({ reason: 'fresh' });
    assert.deepEqual([tab.day.report === before, tab.reports], [true, []]);
    tab.day.priced({ reason: 'no-prices' });
    assert.deepEqual([tab.day.report?.results.quotes, tab.day.report?.stamps.quotesLastAt, tab.day.note(), tab.day.note(true)], [NONE, stamp, '', '報價 12/23 09:00']);
    assert.deepEqual(tab.reports, [tab.day.report], '他可能已經走到總覽了，那一塊要馬上換');
    await come(tab);
    assert.deepEqual([await tab.sent(), tab.day.report?.results.quotes.value.updated, tab.day.note(true)], [AGAIN, 7, '']);
    await tab.pass(20);
    assert.deepEqual(await tab.sent(), [], '拿到了，不再試');
  });
});

test('他自己按了沒拿到，再試的時候伺服器說一小時內抓過：是他按之前抓的、或沒讀到幾點，還是算沒拿到，隔十分鐘再試到真的抓到；是別的分頁後來抓的，就照伺服器說的，不用再試', async (t) => {
  for (const [why, stamp, want, clock] of /** @type {[string, number|null, string, number?][]} */ ([
    ['他按之前抓的', at(23), 'no-prices'], ['別的分頁在他按之前抓的', at(23, 9, 20), 'no-prices'], ['沒讀到幾點', null, 'no-prices'], ['別的分頁後來抓的', at(23, 9, 45), 'fresh'], ['電腦的時鐘又往回調過', at(23), 'no-prices', at(23, 9, 20)],
  ])) await t.test(why, async (t) => {
    const tab = await open(t);
    tab.jump(at(23, 9, 40)); tab.day.priced({ reason: 'no-prices' });
    if (clock) tab.jump(clock);
    const got = tab.server[QUOTES], missed = want !== 'fresh';
    tab.server[QUOTES] = () => FRESH;
    tab.server[SNAPSHOT] = () => ({ recorded: false, subsRolled: [] });
    tab.server[SETTINGS] = () => ({ quotesLastAt: stamp && new Date(stamp).toISOString() });
    await tab.pass(10);
    assert.deepEqual([await tab.sent(), tab.redrawn, tab.day.report?.results.quotes.value.reason, tab.day.note(true) !== ''], [AGAIN, [{ newDay: false, rolled: false }], want, missed], '別的分頁可能抓過，頁面還是要換');
    tab.server[QUOTES] = got;
    await tab.pass(10);
    assert.deepEqual([await tab.sent(), tab.day.note(true)], [missed ? AGAIN : [], '']);
    await tab.pass(20);
    assert.deepEqual(await tab.sent(), [], '拿到了，不再試');
  });
});

test('過了半夜才按、沒拿到：再問的時候伺服器說一小時內抓過，抓的是昨天晚上的，日期旁邊照樣寫是哪一天的，到真的抓到才拿掉', async (t) => {
  /** @type {string[]} */ const notes = [];
  const late = at(23, 23, 40), tab = await open(t, { now: late, onRedraw: each => { notes.push(each.day.note()); } }), got = tab.server[QUOTES];
  tab.server[QUOTES] = () => FRESH;
  tab.jump(at(24, 0, 10)); tab.back(); await tab.sent();
  assert.deepEqual(notes, [''], '前提：半小時前的還算新的');
  tab.day.priced({ reason: 'failed' });
  await tab.pass(10);
  assert.deepEqual([await tab.sent(), notes], [AGAIN, ['', '報價 12/23', '報價 12/23']]);
  tab.server[QUOTES] = got;
  await tab.pass(10);
  assert.deepEqual([await tab.sent(), notes.slice(3), tab.day.report?.results.quotes.value.reason], [AGAIN, [''], undefined]);
});

test('滿一小時從真的抓到股價的那一刻算起：伺服器說一小時內抓過的，照它記的時間，不是問它的那一刻；沒讀到幾點，下次就再問', async (t) => {
  /** @type {[string, (tab: any) => unknown][]} */
  const ways = [['剛回來', tab => tab.back()], ['按「記錄本月快照」', tab => { tab.day.latest(); }]];
  for (const [when, now, boot, asked, stamp, due] of /** @type {[string, number, any, number|null, number|null, number][]} */ ([
    ['打開 App 那一次就這樣說', at(23), FRESH, null, at(23, 8, 10), at(23, 9, 10)], ['過了半夜問的', at(23, 23, 40), undefined, at(24, 0, 10), at(23, 23, 40), at(24, 0, 40)],
    ['別的分頁抓的', at(23), undefined, at(23, 10, 5), at(23, 9, 50), at(23, 10, 50)], ['沒讀到幾點', at(23), undefined, at(23, 10, 5), null, at(23, 10, 6)],
  ])) for (const [how, come] of ways) await t.test(`${when}，${how}`, async (t) => {
    const tab = await open(t, { now, boot, ...(asked === null && { pricedAt: stamp }) });
    if (asked !== null) {
      tab.server[QUOTES] = () => FRESH;
      tab.server[SETTINGS] = () => ({ quotesLastAt: stamp && new Date(stamp).toISOString() });
      tab.jump(asked); tab.back(); assert.equal((await tab.sent())[0], QUOTES, '前提：問過一次');
    }
    if (stamp !== null) { tab.jump(due - MIN); come(tab); assert.deepEqual(await tab.sent(), [], '還差一分鐘'); }
    tab.jump(due); come(tab);
    assert.deepEqual(await tab.sent(), AGAIN);
  });
});

test('自動的那一次還在跑，他自己按了更新卻沒拿到：自動的比他晚抓到，就是拿到了；比他早抓到、還在記今天的數字，最下面那一塊寫他按的那一次，日期旁邊照自動抓到的時間；也沒抓到，就是沒拿到', async (t) => {
  const GOT = { refreshed: true, updated: 7, skipped: 0 };
  for (const [why, reply, replied, reason, note] of /** @type {[string, any, number, string|undefined, string][]} */ ([
    ['比他晚抓到', GOT, 8, undefined, ''], ['比他早抓到', GOT, 5, 'failed', '報價 12/24 09:00'], ['也沒抓到', NO_DATA(), 8, 'failed', '報價 12/23 09:00'],
  ])) await t.test(why, async (t) => {
    const tab = await open(t), prices = held(), recorded = held(), settings = held();
    tab.server[QUOTES] = prices.reply; tab.server[SNAPSHOT] = recorded.reply; tab.server[SETTINGS] = settings.reply;
    tab.jump(at(24)); tab.back(); await flush();
    const his = async () => { tab.jump(at(24) + 7_000); tab.day.priced({ reason: 'failed' }); }, answered = async () => { tab.jump(at(24) + replied * 1000); prices.go(reply); await flush(); };
    for (const step of replied > 7 ? [his, answered] : [answered, his]) await step();
    tab.jump(at(24) + 9_000); recorded.go({ recorded: true }); await flush();
    assert.deepEqual([tab.redrawn.length, tab.day.note(true)], [1, note], '伺服器記的時間還沒讀到，畫的就要對');
    settings.go({}); await flush();
    assert.deepEqual([tab.day.report?.results.quotes.value.reason, tab.day.note(true)], [reason, note]);
    await tab.sent();
    await tab.pass(10);
    assert.deepEqual(await tab.sent(), reason ? AGAIN : [], '沒拿到的，隔十分鐘再試');
  });
  for (const [why, heard, reason, boot, pricedAt, drawn] of /** @type {[string, number, string|undefined, any, number, string][]} */ ([
    ['比他晚抓到', 8, undefined, undefined, at(23), ''], ['比他早抓到', 5, 'failed', undefined, at(23), ''], ['也沒抓到', 8, 'failed', NO_DATA(), at(21), '報價 12/21'],
  ])) await t.test(`打開 App 那一次，${why}`, async (t) => {
    /** @type {string[]} */ const notes = [];
    const tab = await open(t, { settle: false, heard: at(23) + heard * 1000, boot, pricedAt, onRedraw: each => { notes.push(each.day.note()); } });
    tab.jump(at(23) + 7_000); tab.day.priced({ reason: 'failed' });
    tab.jump(at(23) + 9_000); await tab.settle();
    assert.deepEqual(notes, ['報價沒更新', drawn], '他按的那時候還不知道是哪一天的；跑完就知道了，頁面要再畫一次');
    assert.deepEqual([tab.day.report?.results.quotes.value.reason, tab.day.note(true)], [reason, !reason ? '' : drawn ? `${drawn} 09:00` : '報價 12/23 09:00']);
    await tab.sent();
    await tab.pass(10);
    assert.deepEqual(await tab.sent(), reason ? AGAIN : []);
  });
});

test('過了半夜，股價還算新的、日期旁邊沒有寫；他自己按更新沒拿到，就請頁面重畫一次，補上是哪一天的。本來就寫著了、或還是同一天，不用再畫', async (t) => {
  const tab = await open(t, { now: at(23, 23, 30) });
  tab.day.priced({ reason: 'failed' });
  assert.deepEqual([tab.redrawn, tab.day.note()], [[], '']);
  tab.day.priced({ skipped: 0 });
  tab.server[QUOTES] = () => FRESH;
  tab.jump(at(24, 0, 20)); tab.back(); await tab.sent();
  assert.deepEqual([tab.redrawn, tab.day.note()], [[{ newDay: true, rolled: false }], ''], '前提');
  for (const press of ['按了一次', '又按一次']) {
    tab.day.priced({ reason: 'failed' });
    assert.deepEqual([tab.redrawn.slice(1), tab.day.note()], [[{ newDay: false, rolled: false }], '報價 12/23'], press);
  }
  tab.day.priced({ skipped: 0 });
  assert.deepEqual([tab.redrawn.length, tab.day.note()], [2, ''], '拿到了的，跑完會自己請頁面重畫');
});

test('最近一次有幾檔沒更新到，一小時內又問了一次、伺服器說剛抓過：最下面那一塊照樣寫有幾檔，不可以變成都正常；是別的分頁後來抓的，就照伺服器說的', async (t) => {
  const minute = (/** @type {number} */ n) => at(23, 9, n);
  /** @param {any} tab @param {number} to @param {number|null} stamp 伺服器記著是幾點抓的 */
  const ask = async (tab, to, stamp) => {
    tab.server[QUOTES] = () => FRESH;
    tab.server[SETTINGS] = () => ({ quotesLastAt: stamp && new Date(stamp).toISOString() });
    tab.jump(to); tab.back();
    assert.deepEqual((await tab.sent()).slice(0, 2), [QUOTES, SNAPSHOT]);
    const { report } = tab.day;
    return [tab.day.note(), report.results.quotes.value, report.stamps.quotesLastAt && new Date(report.stamps.quotesLastAt).getTime()];
  };
  const MISSED = { refreshed: true, skipped: 2 };
  for (const [why, stamp, want] of /** @type {[string, number|null, any[]][]} */ ([
    ['伺服器只記得更早的', minute(0), ['', MISSED, minute(40)]], ['別的分頁後來抓的', minute(50), ['', FRESH, minute(50)]], ['沒讀到幾點，可能就是手上這一次', null, ['', MISSED, minute(40)]],
  ])) await t.test(why, async (t) => {
    const tab = await open(t);
    tab.jump(minute(40)); tab.day.priced({ skipped: 2 });
    assert.deepEqual(await ask(tab, minute(61), stamp), want);
  });
  await t.test('沒讀到幾點，手上那一次超過一小時了：一定是別的分頁抓的', async (t) => assert.deepEqual(await ask(await open(t), minute(61), null), ['', FRESH, null]));
  await t.test('自動的那一次，過了半夜再問', async (t) => {
    const boot = { refreshed: true, updated: 6, skipped: 1 }, late = at(23, 23, 30), tab = await open(t, { now: late, boot });
    assert.deepEqual(await ask(tab, at(24, 0, 5), late), ['', boot, late]);
  });
  await t.test('自動的那一次之後又沒抓到，再問的時候說剛抓過', async (t) => {
    const tab = await open(t);
    tab.server[QUOTES] = NO_DATA;
    tab.jump(minute(61)); tab.back(); await tab.sent();
    assert.deepEqual(await ask(tab, minute(72), minute(0)), ['', FRESH, minute(0)], '手上最近的那一次是沒抓到，不可以留著');
  });
});

test('別的分頁今天抓過股價、這一頁自己卻沒抓到：讀到伺服器記的時間，才再請頁面重畫一次，日期旁邊不會留著昨天的', async (t) => {
  for (const [stamp, times] of [[at(24, 8), 2], [at(23, 13), 1]]) await t.test(`記的是 ${new Date(stamp).toLocaleString()}`, async (t) => {
    /** @type {string[]} */ const notes = [];
    const tab = await open(t, { onRedraw: each => { notes.push(each.day.note()); } });
    tab.server[QUOTES] = NO_DATA;
    tab.server[SETTINGS] = () => ({ quotesLastAt: new Date(stamp).toISOString() });
    tab.jump(at(24));
    tab.back();
    await tab.sent();
    assert.deepEqual([notes, tab.redrawn], [['報價 12/23', ''].slice(0, times), [{ newDay: true, rolled: false }, { newDay: false, rolled: false }].slice(0, times)]);
  });
});

test('打開 App 那一次就沒抓到股價：馬上請頁面重畫一次，寫上是哪一天的；抓到的不用', async (t) => {
  for (const [boot, want, said] of /** @type {[any, any[], string][]} */ ([[NO_DATA(), [{ newDay: false, rolled: false }], '報價 12/21'], [{ refreshed: false, reason: 'fresh' }, [], '']])) await t.test(boot.reason, async (t) => {
    const tab = await open(t, { boot, pricedAt: at(21) });
    assert.deepEqual([tab.redrawn, await tab.sent(), tab.day.note()], [want, [], said]);
  });
});

test('股價到了、請頁面重畫的那一刻，日期旁邊就不寫是哪一天的了；伺服器說別的分頁剛抓過，也一樣', async (t) => {
  for (const [who, other, boot] of /** @type {[string, boolean, any?][]} */ ([['這個分頁抓的', false], ['別的分頁剛抓過', true], ['打開 App 那一次沒抓到，別的分頁剛抓過', true, NO_DATA()]])) await t.test(who, async (t) => {
    /** @type {string[]} */ const notes = [];
    const tab = await open(t, { boot, onRedraw: each => { notes.push(each.day.note()); } });
    notes.length = 0;
    if (other) { tab.server[QUOTES] = () => FRESH; tab.server[SETTINGS] = () => ({ quotesLastAt: new Date(at(24, 8, 50)).toISOString() }); }
    tab.jump(at(24));
    tab.back();
    assert.deepEqual([await tab.sent(), notes], [FIRST, ['']]);
  });
});

test('按「記錄本月快照」：該更新的先更新、等股價與今天的數字有結果；同一天剛抓過的不用等', async (t) => {
  const tab = await open(t), prices = held(), settings = held();
  assert.deepEqual([tab.day.latest(), await tab.sent()], [undefined, []]);
  tab.server[QUOTES] = prices.reply; tab.server[SETTINGS] = settings.reply;
  tab.jump(at(23, 11));
  let ready = false;
  void tab.day.latest()?.then(() => { ready = true; });
  assert.deepEqual([await tab.sent(), ready], [[QUOTES], false]);
  assert.ok(tab.day.latest(), '已經在更新了，也要等它');
  prices.go({ refreshed: true });
  assert.deepEqual([await tab.sent(), ready, tab.day.latest()], [[SNAPSHOT, SETTINGS], true, undefined], '數字到了就好，不用等到整串跑完');
  settings.go({});
  await flush();
  assert.equal(tab.day.latest(), undefined);
});

test('按「記錄本月快照」，自動的那一次剛剛沒抓到：不用等滿十分鐘，馬上再抓一次', async (t) => {
  const tab = await open(t), works = tab.server[QUOTES];
  tab.server[QUOTES] = NO_DATA;
  tab.jump(at(24)); tab.back(); await tab.sent();
  await tab.pass(3);
  tab.server[QUOTES] = works;
  tab.back();
  assert.deepEqual([await tab.sent(), tab.day.note()], [[], '報價 12/23'], '前提：他只是回來，還不用再試');
  assert.ok(tab.day.latest(), '要等它');
  assert.deepEqual([await tab.sent(), tab.day.note(true)], [AGAIN, '']);
});

test('按「記錄本月快照」，自動的那一次沒抓到、還在備份：跑完馬上再抓一次，等到有新的數字；有抓到的不用等', async (t) => {
  for (const missed of [false, true]) await t.test(missed ? '沒抓到' : '有抓到', async (t) => {
    const tab = await open(t), backup = held(), prices = held();
    if (missed) tab.server[QUOTES] = NO_DATA;
    tab.server[BACKUP] = backup.reply;
    tab.jump(at(24)); tab.back();
    assert.deepEqual(await tab.sent(), [QUOTES, SNAPSHOT, BACKUP]);
    tab.server[QUOTES] = prices.reply;
    let ready = false;
    const numbers = tab.day.latest();
    void numbers?.then(() => { ready = true; });
    if (!missed) return assert.equal(numbers, undefined);
    assert.deepEqual([await tab.sent(), ready], [[], false]);
    backup.go({ created: true });
    assert.deepEqual([await tab.sent(), ready], [[SETTINGS, QUOTES], false], '再抓的那一次還沒有結果');
    prices.go({ refreshed: true });
    await flush();
    assert.deepEqual([ready, tab.day.note(true)], [true, '']);
  });
});

test('更新完交出結果：報價、快照、幾點換成這一次的，這一次沒有重做的留著打開 App 那一次的；伺服器記的時間讀不到，就寫這個分頁收到的時間', async (t) => {
  const tab = await open(t);
  assert.equal(tab.day.report?.results.accounts.ok, true);
  tab.jump(at(24));
  const settings = held();
  tab.server[SETTINGS] = settings.reply;
  tab.back();
  let done = false;
  void tab.day.done.then(() => { done = true; });
  await flush();
  assert.deepEqual([done, tab.reports.length], [false, 0], '讀完時間才算跑完');
  const stamp = new Date(at(24) + 7_000).toISOString();
  settings.go({ quotesLastAt: stamp, usdTwd: 32 });
  await flush();
  const [report] = tab.reports;
  assert.deepEqual([done, tab.day.report === report, report.at, report.openedAt, report.stamps.quotesLastAt], [true, true, new Date(at(24)).toISOString(), new Date(at(23)).toISOString(), stamp]);
  assert.deepEqual(report.results, { quotes: { ok: true, value: { refreshed: true, updated: 7, skipped: 0 } }, snapshot: { ok: true, value: { recorded: true, subsRolled: [] } }, accounts: { ok: true, value: { changed: 7 } } });
  tab.jump(at(24, 9, 30)); tab.day.priced({ skipped: 0 });
  tab.server[SETTINGS] = fail;
  tab.jump(at(24, 11));
  tab.back();
  await flush();
  assert.deepEqual([tab.reports.at(-1).stamps.quotesLastAt, tab.reports.at(-1).openedAt], [at(24, 11), at(23)].map(n => new Date(n).toISOString()), '不可以寫成他更早按的那一次；第二次更新之後，打開 App 還是那一天');
  await tab.day.done;   // 沒有在跑的時候問，馬上就好
});
