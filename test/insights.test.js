// 每日洞察引擎 D3：差異引擎五情境（首次/🆕新出現/✓已解除/跳檔/平靜）＋固定窗Δ＋自上次Δ＋書籤更新＋sanitizer。
// 報價來源用「必失敗 fetchImpl」→ getCape/getRealYield 走 settings 手動值/ null 退路（不打真 API、不污染模組快取）。
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { rmSync } from 'node:fs';
import { ASSET_TYPES, allocationClass } from '../public/modules/accounts-model.js';

const TEST_STORE = join(tmpdir(), `finance-insights-${process.pid}.db`);
process.env.STORE_FILE = TEST_STORE;

const store = await import('../lib/store.js');
const { getDb, saveDb } = await import('../lib/repo.js');
const { getInsights } = await import('../lib/services/insights.js');
const { rollDueSubscriptions } = await import('../lib/services/subscriptions.js');
const { takeSnapshotIfDue } = await import('../lib/services/snapshot.js');
const { sanitizeInsightState } = await import('../lib/schema.js');

const failFetch = () => Promise.reject(new Error('offline'));
const NOW = new Date('2026-07-22T10:00:00.000Z');
const run = () => getInsights({ fetchImpl: failFetch, now: NOW });

after(() => { for (const suf of ['', '.bak', '.pre-ledger-migration.bak', '-wal', '-shm']) { try { rmSync(TEST_STORE + suf); } catch { /* 可能不存在 */ } } });

/** 重置：控制當前提醒（用匯率門檻，最乾淨）、書籤、日線、估值訊號。直接放進資料庫：經過櫃檯的話，存檔時會替真正的今天多記一列，日線就不是這裡擺的那幾天。 */
async function reset({ usdTwd = 30, signals = {}, insightState = {}, dailyValues = [], accounts = [], assetTargets = [], netWorthTarget = null } = {}) {
  const db = store.load();
  db.settings = { ...db.settings, usdTwd, fxHigh: 32, fxLow: 28, signals, netWorthTarget };
  db.accounts = accounts; db.holdings = []; db.transactions = []; db.subscriptions = []; db.cards = []; db.insurance = []; db.snapshots = []; db.portfolioSnapshots = [];
  db.assetTargets = assetTargets;   // 沒給就清掉種子的配置目標，免 alloc-drift 提醒混進來（要乾淨控制當前提醒集合）
  db.dailyValues = dailyValues;
  db.insightState = insightState;
  store.save(db);
}
const bmSeed = (over) => ({ lastSeenAt: '2026-07-15T09:00:00.000Z', netWorth: 0, pfValue: 0, reminders: [], tiers: { us: null, china: null, japan: null, korea: null, taiwan: null }, usdTwd: 30, ...over });

// ---------- 情境 1：首次執行（沒書籤）----------
test('D3 首次執行：無書籤 → 全當持續中、不標 🆕、sinceLast=null；並寫下書籤', async () => {
  await reset({ usdTwd: 33, insightState: {} });   // usdTwd 33 ≥ fxHigh 32 → 當前有 fx-usd-high 提醒
  const r = await run();
  assert.equal(r.firstRun, true);
  assert.equal(r.reminders.new.length, 0, '首次不標 🆕（避免假新鮮洪水）');
  assert.ok(r.reminders.ongoing.some(x => x.key === 'fx-usd-high'), '全部當持續中');
  assert.equal(r.sinceLast, null, '首次不顯示自上次 Δ');
  // 書籤已寫下（讀取＝看過了）
  const bm = (await getDb()).insightState;
  assert.equal(bm.lastSeenAt, NOW.toISOString());
  assert.ok(bm.reminders.some(x => x.key === 'fx-usd-high'));
});

// ---------- 情境 2：🆕 新出現 ----------
test('D3 🆕 新出現：書籤沒有的 key 現在出現 → 標為 new', async () => {
  await reset({ usdTwd: 33, insightState: bmSeed({ reminders: [] }) });   // 書籤空提醒、但有 lastSeenAt（非首次）
  const r = await run();
  assert.equal(r.firstRun, false);
  assert.deepEqual(r.reminders.new.map(x => x.key), ['fx-usd-high'], 'fx-usd-high 是新出現');
});

// ---------- 情境 3：✓ 已解除（報喜，留 title 供顯示）----------
test('D3 ✓ 已解除：書籤有、現在沒有 → cleared（帶 title 供「已解除：…」顯示）', async () => {
  await reset({ usdTwd: 30, insightState: bmSeed({ reminders: [{ key: 'fx-usd-high', title: '美元/台幣 33 已達 32 以上', module: '匯率', level: 'info', until: null }] }) });
  const r = await run();   // usdTwd 30 在區間內 → 當前無 fx 提醒
  assert.equal(r.reminders.cleared.length, 1);
  assert.equal(r.reminders.cleared[0].key, 'fx-usd-high');
  assert.match(r.reminders.cleared[0].title, /已達 32/, '保留上次 title 供顯示');
  assert.ok(!r.reminders.all.some(x => x.key === 'fx-usd-high'), '當前確實沒有這條');
});

/** 本地時間的那一天。 @param {number} days 從現在起第幾天 */
const dayFromNow = (days) => { const d = new Date(); d.setHours(12, 0, 0, 0); d.setDate(d.getDate() + days); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };

test('不見了的那一則：日子過了才不見的，他可能什麼都沒做，不寫「已解除」；日子還沒到、或本來就跟日子無關的才寫。以前存的書籤分不出來，也不寫', async () => {
  for (const [why, until, want] of /** @type {[string, any, number][]} */ ([
    ['跟日子無關', null, 1], ['日子還沒到', dayFromNow(1), 1], ['就是今天', dayFromNow(0), 1], ['昨天就過了', dayFromNow(-1), 0], ['以前存的書籤', undefined, 0],
  ])) {
    await reset({ insightState: bmSeed({ reminders: [{ key: 'card-due-c', title: '測試卡 今天是繳款日', module: '卡片', level: 'warn', ...(until === undefined ? {} : { until }) }] }) });
    assert.equal((await run()).reminders.cleared.length, want, why);
  }
});

test('什麼都沒動，每天打開一次：日子過了會自己不見的每一種都遇過，一則都不寫「已解除」', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: new Date(2026, 11, 3, 9).getTime() });
  const past = (/** @type {number} */ n) => dayFromNow(-n * 31);
  const db = store.load();
  db.settings = { ...db.settings, usdTwd: 30, fxHigh: 32, fxLow: 28, signals: {}, netWorthTarget: null }; db.holdings = []; db.assetTargets = []; db.dailyValues = []; db.insightState = {};
  db.accounts = [{ id: 'a', name: '測試銀行', type: 'cash', class: '現金', currency: 'TWD', balance: 2700 }];   // 照支出算不到四個月；半年沒有新的支出，改照訂閱算就夠了
  db.cards = [{ id: 'c', name: '測試卡', type: 'credit', dueDay: 7, statementDay: 17 }];
  db.subscriptions = [{ id: 's1', name: '每月扣的', amount: 270, currency: 'TWD', cycle: 'monthly', nextCharge: dayFromNow(5), status: 'active', active: true },
    { id: 's2', name: '要停的', amount: 270, currency: 'TWD', cycle: 'monthly', nextCharge: dayFromNow(9), endsOn: dayFromNow(9), status: 'ending', active: true }];
  db.insurance = [{ id: 'i1', policyName: '要繳費的', premium: 7000, premiumCycle: 'yearly', nextPayment: dayFromNow(17) }, { id: 'i2', policyName: '要到期的', premium: 7000, premiumCycle: 'yearly', endDate: dayFromNow(27) }];
  db.transactions = [
    ...[0, 1, 2].map((n) => ({ id: `t${n}`, date: n ? past(n) : dayFromNow(-2), amount: 700, type: 'expense', category: '其他', account: '測試銀行', ledger: 'cashflow' })),
    ...[1, 2].map((n) => ({ id: `k${n}`, date: past(n), amount: 7000, type: 'expense', category: '其他', account: '測試卡', ledger: 'card' })),
  ];
  store.save(db);
  /** @type {Set<string>} */ let before = new Set(); const gone = new Set(); let overdue = 0;
  for (let day = 0; day < 220; day++) {
    if (day % 2) await rollDueSubscriptions(dayFromNow(0));   // 續費日有時在讀提醒之前推好，有時在之後
    const { all, cleared } = (await run()).reminders, now = new Set(all.map((/** @type {any} */ r) => r.key));
    await rollDueSubscriptions(dayFromNow(0));
    if (all.some((/** @type {any} */ r) => /續費日已過/.test(r.title))) overdue++;
    assert.deepEqual(cleared.map((/** @type {any} */ r) => r.title), [], dayFromNow(0));
    for (const key of before) if (!now.has(key)) gone.add(key);
    before = now; t.mock.timers.setTime(Date.now() + 86400000);
  }
  assert.deepEqual([...gone].sort(), ['card-due-c', 'cashflow-negative-2026-11', 'cashflow-negative-2026-12', 'emergency-fund-low', 'emergency-fund-optimistic', 'sub-charge-s1', 'sub-ending-s2'], '會自己不見的都不見過');
  assert.ok(overdue, '也遇過續費日已過、還沒推的那一天');
  assert.ok(before.has('ins-pay-i1') && before.has('ins-ending-i2'), '保單沒有人處理，不可以自己安靜下來');
});

test('快續費那一則列著的時候就填了「訂閱停用日」的，不見了不寫「已解除」：可能是訂閱追蹤頁自己改的，分不出來；沒填的，他停掉就寫', async () => {
  await reset();
  const open = async (/** @type {any} */ more) => {
    const db = store.load(); db.subscriptions = [{ id: 's', name: '測試訂閱', amount: 270, cycle: 'monthly', status: 'active', ...more }]; store.save(db);
    const { all, cleared } = (await run()).reminders; return [all, cleared].map((list) => list.map((/** @type {any} */ r) => r.key).filter((/** @type {string} */ key) => key.startsWith('sub-')));
  };
  const soon = { nextCharge: dayFromNow(3) }, stops = dayFromNow(20);
  assert.deepEqual(await open({ ...soon, expiryDate: stops }), [['sub-charge-s'], []]);
  assert.deepEqual(await open({ ...soon, expiryDate: stops, status: 'ending', endsOn: stops }), [[], []], '訂閱追蹤頁改成即將停用，那一筆還沒扣');
  assert.deepEqual(await open({ ...soon, expiryDate: stops }), [['sub-charge-s'], []]);
  assert.deepEqual(await open({ ...soon, expiryDate: stops, status: 'ended', active: false }), [[], []], '他自己停掉的，也分不出來');
  assert.deepEqual(await open(soon), [['sub-charge-s'], []]);
  assert.deepEqual(await open({ ...soon, status: 'ended', active: false }), [[], ['sub-charge-s']]);
});

test('「訂閱停用日」比停用日早：過了那一天，訂閱追蹤頁會自己改成已停用，不寫「已解除」；那一天以前他停掉的照樣寫', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: 0 });
  const open = async (/** @type {number} */ day, /** @type {any[]} */ subscriptions) => {
    t.mock.timers.setTime(new Date(2026, 11, day, 9).getTime());
    const db = store.load(); db.subscriptions = subscriptions; store.save(db);
    const { all, cleared } = (await getInsights({ fetchImpl: failFetch })).reminders; return [all, cleared].map((list) => list.map((/** @type {any} */ r) => r.key));
  };
  const sub = { id: 's', name: '測試訂閱', amount: 270, cycle: 'monthly', status: 'ending', active: true, nextCharge: '2026-12-31', endsOn: '2026-12-31', expiryDate: '2026-12-28' };
  for (const [why, day, now, cleared] of /** @type {[string, number, any[], string[]][]} */ ([
    ['頁面自己改的', 29, [{ ...sub, status: 'ended', active: false, endsOn: '2026-12-28' }], []], ['當天他自己停掉的', 28, [], ['sub-ending-s']],
  ])) {
    await reset(); assert.deepEqual(await open(28, [sub]), [['sub-ending-s'], []]);
    assert.deepEqual(await open(day, now), [[], cleared], why);
  }
});

/** 在台灣或別的時區跑一段，跑完把電腦原本的時區放回去。 @param {(zone: (name: string) => void) => Promise<void>} run */
async function zoned(run) {
  const before = process.env.TZ;
  try { process.env.TZ = 'Asia/Taipei'; await run((name) => { process.env.TZ = name; }); } finally { if (before === undefined) delete process.env.TZ; else process.env.TZ = before; }
}

test('今天比上次看的那天還早（時間往回調過、飛到西邊的時區）：還沒到日子才不見的，不寫「已解除」；下一次照常', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: 0 });
  await reset();
  const open = async (/** @type {string} */ at, /** @type {string} */ payOn) => {
    t.mock.timers.setTime(new Date(at).getTime());
    const db = store.load(); db.cards = [{ id: 'c', name: '測試卡', type: 'credit', dueDay: 4 }];
    db.insurance = [{ id: 'i', policyName: '測試保單', premium: 7000, premiumCycle: 'yearly', nextPayment: payOn, endDate: payOn }]; store.save(db);
    const { all, cleared } = (await getInsights({ fetchImpl: failFetch })).reminders; return [all, cleared].map((list) => list.map((/** @type {any} */ r) => r.key).sort());
  };
  await zoned(async (zone) => {
    const both = ['ins-ending-i', 'ins-pay-i'];
    assert.deepEqual(await open('2026-12-28T09:00:00', '2026-12-27'), [['card-due-c', ...both], []]);
    assert.deepEqual(await open('2026-11-07T09:00:00', '2026-12-27'), [['ins-ending-i'], []], '時間往回調：繳費日還沒到才不見的');
    assert.deepEqual(await open('2026-11-08T09:00:00', '2027-12-27'), [[], ['ins-ending-i']], '帳本裡還記著 12/28，這一次處理好的照樣寫');
    assert.deepEqual(await open('2026-11-08T10:00:00', '2026-12-08'), [both, []]);
    assert.deepEqual(await open('2026-11-07T09:00:00', '2026-12-08'), [['ins-ending-i'], []], '那時候又往回一天');
    assert.deepEqual(await open('2026-12-28T09:00:00', '2026-12-27'), [['card-due-c', ...both], []]);
    zone('America/Los_Angeles');
    assert.deepEqual(await open('2026-12-28T01:10:00Z', '2026-12-27'), [both, []], '飛到西邊：過了十分鐘，那裡還是前一天');
    zone('Asia/Taipei');
    assert.deepEqual(await open('2026-12-28T10:00:00', '2027-12-27'), [['card-due-c'], both], '過期、停用以後才處理好的，照樣寫');
  });
});

test('時間往回調了一小時，還是同一天：滿 14 天才出現的那一則因此不見，不寫「已解除」；真的查到了才寫', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: 0 });
  await reset();
  const open = async (/** @type {number} */ hour, /** @type {string|null} */ failingSince) => {
    t.mock.timers.setTime(new Date(2026, 11, 28, hour).getTime());
    const db = store.load(); db.holdings = [{ id: 'h', symbol: 'VT', name: 'VT', layer: 'core', currency: 'TWD', quantity: 1, price: 70 }];
    db.etfWeights = { weights: {}, blocked: {}, files: {}, accessions: {}, failingSince, error: '逾時' }; store.save(db);
    const { all, cleared } = (await getInsights({ fetchImpl: failFetch })).reminders; return [all, cleared].map((list) => list.map((/** @type {any} */ r) => r.key).filter((/** @type {string} */ key) => key.startsWith('etf-')));
  };
  const since = new Date(2026, 11, 14, 9, 30).toISOString(), failing = ['etf-weights-failing'];
  assert.deepEqual(await open(10, since), [failing, []]);
  assert.deepEqual(await open(9, since), [[], []], '往回一小時');
  assert.deepEqual(await open(10, since), [failing, []]);
  assert.deepEqual(await open(11, null), [[], failing], '查到了');
});

test('帳本記著比今天還晚的日子（電腦日期跑到前面過）：續費日可能是那時候被推走的，訂閱的不寫「已解除」，別的處理好了照樣寫；過了那一天，訂閱的也照常', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: 0 });
  await reset();
  const at = (/** @type {string} */ when) => t.mock.timers.setTime(new Date(`${when}T09:00:00`).getTime());
  const open = async (/** @type {string} */ when, /** @type {any} */ change) => {
    at(when);
    const db = store.load(); Object.assign(db, change); store.save(db);
    const { all, cleared } = (await getInsights({ fetchImpl: failFetch })).reminders; return [all, cleared].map((list) => list.map((/** @type {any} */ r) => r.key).filter((/** @type {string} */ key) => /^(ins|sub)-/.test(key)).sort());
  };
  const sub = (/** @type {string} */ nextCharge) => ({ id: 's', name: '測試訂閱', amount: 270, cycle: 'monthly', status: 'active', active: true, nextCharge });
  const policy = { id: 'i', policyName: '測試保單', premium: 7000, premiumCycle: 'yearly', nextPayment: '2026-12-27' };
  for (const round of ['第一次', '又跑到同一天']) {
    assert.deepEqual(await open('2026-12-28', { subscriptions: [sub('2026-12-30')], insurance: [policy] }), [['ins-pay-i', 'sub-charge-s'], []], round);
    at('2027-01-17'); await takeSnapshotIfDue();   // 打開 App 就會做的那一步；那時只開了別的頁
    assert.equal(store.load().subscriptions[0].nextCharge, '2027-01-30', '前提：那時候真的推走了');
    assert.deepEqual(await open('2026-12-28', { insurance: [] }), [[], ['ins-pay-i']], `${round}　調回來`);
  }
  assert.deepEqual(await open('2026-12-28', { subscriptions: [sub('2026-12-30')] }), [['sub-charge-s'], []]);
  assert.deepEqual(await open('2026-12-29', { subscriptions: [] }), [[], []], '這段時間他自己停掉的也分不出來');
  assert.deepEqual(await open('2027-01-17', { subscriptions: [sub('2027-01-20')] }), [['sub-charge-s'], []]);
  assert.deepEqual(await open('2027-01-17', { subscriptions: [] }), [[], ['sub-charge-s']], '過了那一天');
});

test('最後還在的那一天：當天早上處理好的要寫「已解除」；什麼都沒做、隔天早上才打開的不寫', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: 0 });
  const sub = { id: 's', name: '測試訂閱', amount: 270, cycle: 'monthly', status: 'active', active: true }, spent = { id: 't', date: '2026-12-17', amount: 700, type: 'expense', category: '其他', account: '測試銀行', ledger: 'cashflow' }, old = { ...spent, date: '2026-06-17' };   // old＝過去六個月裡最早的那個月，換了月就不算它
  const cash = (/** @type {number} */ balance) => [{ id: 'a', name: '測試銀行', type: 'cash', class: '現金', currency: 'TWD', balance }];
  const open = async (/** @type {string} */ day, /** @type {any} */ change) => {
    t.mock.timers.setTime(new Date(`${day}T07:00:00`).getTime());   // 台灣早上八點以前，世界標準時間還是前一天
    await rollDueSubscriptions(day);
    const db = store.load(); Object.assign(db, change); store.save(db);
    return (await getInsights({ fetchImpl: failFetch })).reminders;
  };
  await zoned(async () => {
    for (const [key, day, next, has, done] of /** @type {[string, string, string, any, any][]} */ ([
      ['card-due-c', '2026-12-28', '2026-12-29', { cards: [{ id: 'c', name: '測試卡', type: 'credit', dueDay: 28 }] }, { cards: [] }],
      ['sub-charge-s', '2026-12-28', '2026-12-29', { subscriptions: [{ ...sub, nextCharge: '2026-12-28' }] }, { subscriptions: [] }],
      ['sub-ending-s', '2026-12-28', '2026-12-29', { subscriptions: [{ ...sub, status: 'ending', nextCharge: '2026-12-29', endsOn: '2026-12-29' }] }, { subscriptions: [] }],
      ['cashflow-negative-2026-12', '2027-01-31', '2027-02-01', { transactions: [spent] }, { transactions: [spent, { ...spent, id: 'u', type: 'income', amount: 7000 }] }],
      ['emergency-fund-low', '2026-12-31', '2027-01-01', { accounts: cash(2700), transactions: [old] }, { accounts: cash(7000) }],
      ['emergency-fund-optimistic', '2026-12-31', '2027-01-01', { transactions: [{ ...old, ledger: 'card' }] }, { transactions: [{ ...old, ledger: 'card' }, { ...old, id: 'u' }] }],
    ])) {
      const of = (/** @type {any} */ { all, cleared }) => [all, cleared].map((list) => list.some((/** @type {any} */ r) => r.key === key));
      await reset(); assert.deepEqual(of(await open(day, has)), [true, false], key);
      assert.deepEqual(of(await open(day, done)), [false, true], `${key}　當天處理好的`);
      await reset(); await open(day, has);
      assert.deepEqual(of(await open(next, {})), [false, false], `${key}　隔天`);
    }
  });
});

test('支出比收入多的那一則：下一個月又是，要標「新」，不可以當成還是上次那一件；以前存的那一則看的是還沒過完的月份，不見了不寫「已解除」', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: 0 });
  const spent = (/** @type {string} */ date) => ({ id: date, date, amount: 700, type: 'expense', category: '其他', account: '測試銀行', ledger: 'cashflow' });
  const open = async (/** @type {string} */ day, /** @type {string[]} */ ...dates) => {
    t.mock.timers.setTime(new Date(`${day}T09:00:00`).getTime());
    const db = store.load(); db.transactions = dates.map(spent); store.save(db);
    const { reminders } = await getInsights({ fetchImpl: failFetch });
    return [reminders.new, reminders.ongoing, reminders.cleared].map((list) => list.map((/** @type {any} */ r) => r.key).filter((/** @type {string} */ key) => key.startsWith('cashflow-negative')));
  };
  await reset();
  assert.deepEqual(await open('2027-01-17', '2026-12-17'), [[], ['cashflow-negative-2026-12'], []], '前提：第一次打開');
  assert.deepEqual(await open('2027-01-27', '2026-12-17'), [[], ['cashflow-negative-2026-12'], []]);
  assert.deepEqual(await open('2027-02-03', '2026-12-17', '2027-01-17'), [['cashflow-negative-2027-01'], [], []]);
  await reset({ insightState: bmSeed({ lastSeenAt: '2027-01-17T01:00:00.000Z', reminders: [{ key: 'cashflow-negative', title: '本月現金流為負', module: '收支', level: 'warn', until: '2027-01-31' }] }) });
  assert.deepEqual(await open('2027-01-17', '2027-01-07'), [[], [], []]);
});

test('支出比收入多的那一則：平常都有匯、那個月的銀行對帳單現在沒有，是先收起來、不是好了，不寫「已解除」；同一類的別則處理好了照樣寫', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: 0 });
  const row = (/** @type {string} */ date, /** @type {string} */ type, /** @type {number} */ amount, more = {}) => ({ id: `${date}${type}`, date, type, amount, category: '其他', account: '測試銀行', ledger: 'cashflow', ...more });
  const bank = (/** @type {string} */ month, /** @type {number} */ spent) => [row(`${month}-05`, 'income', 70000, { source: 'bank' }), row(`${month}-07`, 'expense', spent, { source: 'bank' })];
  const cash = row('2026-12-27', 'expense', 700), others = [...bank('2026-10', 27000), ...bank('2026-11', 27000)], key = 'cashflow-negative-2026-12';
  const open = async (/** @type {string} */ day, /** @type {number} */ balance, /** @type {any[]} */ ...transactions) => {
    t.mock.timers.setTime(new Date(`${day}T09:00:00`).getTime());
    const db = store.load(); Object.assign(db, { transactions, accounts: [{ id: 'a', name: '測試銀行', type: 'cash', class: '現金', currency: 'TWD', balance }] }); store.save(db);
    const { all, cleared } = (await getInsights({ fetchImpl: failFetch })).reminders;
    return [all, cleared].map((list) => list.map((/** @type {any} */ r) => r.key).filter((/** @type {string} */ k) => /^(cashflow-negative|emergency-fund-low)/.test(k)).sort());
  };
  await reset();
  assert.deepEqual(await open('2027-01-03', 700, cash), [[key, 'emergency-fund-low'], []], '前提：只有自己記的一筆');
  assert.deepEqual(await open('2027-01-04', 7000000, cash, ...others), [[], ['emergency-fund-low']], '補匯 10、11 月，才看得出平常有匯');
  assert.deepEqual(await open('2027-01-05', 7000000, cash, ...others, ...bank('2026-12', 77000)), [[key], []], '12 月匯進來還是多花');
  assert.deepEqual(await open('2027-01-06', 7000000, cash, ...others), [[], []], '12 月整批刪掉');
  assert.deepEqual(await open('2027-01-07', 7000000, cash, ...others, ...bank('2026-12', 77000)), [[key], []]);
  assert.deepEqual(await open('2027-01-08', 7000000, cash, ...others, ...bank('2026-12', 27000)), [[], [key]], '真的不再多花才寫');
});

test('借款超過持股市值：槓桿、佔比都算不出來才不見的，不寫「已解除」，別的處理好了照樣寫；漲回來，淨值不再是負的才寫', async () => {
  const priceIs = async (/** @type {number} */ price, /** @type {number} */ paidTo) => {
    const db = store.load(); db.insurance = [{ id: 'i', policyName: '測試保單', premium: 7000, premiumCycle: 'yearly', nextPayment: dayFromNow(paidTo) }];
    db.holdings = [{ id: 'h', symbol: 'VT', name: 'VT', layer: 'core', source: 'ib', region: '全球', currency: 'USD', quantity: 100, avgCost: 100, price }]; store.save(db);
    const { all, cleared } = (await run()).reminders; return [all, cleared].map((list) => list.map((/** @type {any} */ r) => r.key));
  };
  for (const [why, spare, gone] of /** @type {[string, number, string[]][]} */ ([['全部就這些', 0, ['ib-leverage', 'conc-equity-total']], ['別處還有錢，淨資產是正的', 700000, ['ib-leverage']]])) {
    await reset({ accounts: [{ id: 'loan', name: '測試借款', type: 'cash', class: '現金', currency: 'USD', balance: -7000, ibCashCur: 'USD' }, { id: 'a', name: '測試銀行', type: 'cash', class: '現金', currency: 'TWD', balance: spare }] });
    const [first] = await priceIs(100, -3);
    for (const key of [...gone, 'ins-pay-i']) assert.ok(first.includes(key), `${why}　${key}：${first.join('、')}`);
    const [now, cleared] = await priceIs(60, 300);
    assert.ok(now.includes('ib-underwater') && !gone.some((key) => now.includes(key)), `${why}　${now.join('、')}`);
    assert.deepEqual(cleared, ['ins-pay-i'], why);
    assert.deepEqual((await priceIs(100, 300))[1], ['ib-underwater'], why);
  }
});

test('淨資產變成負的：佔比算不出來才不見的，不寫「已解除」；借款還沒超過持股，不會有淨值為負的那一則來擋', async () => {
  await reset();
  const conc = ['conc-country-台灣', 'conc-equity-total', 'conc-stock-2330'];
  const owe = async (/** @type {number} */ balance, /** @type {number} */ quantity) => {
    const db = store.load(); db.accounts = [{ id: 'm', name: '測試房貸', type: 'mortgage', class: '負債', currency: 'TWD', balance }, { id: 'a', name: '測試銀行', type: 'cash', class: '現金', currency: 'TWD', balance: 70000 }];
    db.holdings = [{ id: 'h', symbol: 'TSM', name: '台積電', layer: 'stock', region: '台灣', currency: 'USD', quantity, avgCost: 70, price: 70 }]; store.save(db);
    const { all, cleared } = (await run()).reminders; return [all, cleared].map((list) => list.map((/** @type {any} */ r) => r.key).filter((/** @type {string} */ key) => key.startsWith('conc-') || key === 'ib-underwater').sort());
  };
  assert.deepEqual(await owe(-7000, 1000), [conc, []]);
  assert.deepEqual(await owe(-7000000, 1000), [[], []], '不見了，可是不是好了');
  assert.deepEqual(await owe(-7000, 1000), [conc, []]);
  assert.deepEqual(await owe(-2170000, 1000), [[], []], '剛好 0 元也算不出佔比');
  assert.deepEqual(await owe(-7000, 1000), [conc, []]);
  assert.deepEqual(await owe(-7000, 0), [[], conc], '真的賣掉了才寫');
});

test('多空相抵，持股總值變成負的、淨資產還是正的：超過上限的照樣列著，不可以寫「已解除」', async () => {
  await reset({ accounts: [{ id: 'a', name: '測試銀行', type: 'cash', class: '現金', currency: 'TWD', balance: 1000 }] });
  const shortAt = async (/** @type {number} */ price) => {
    const db = store.load(), stock = { name: '測試', layer: 'stock', country: '美國', currency: 'TWD' };
    db.holdings = [{ ...stock, id: 'h', symbol: 'ZZLONG', quantity: 1, price: 100 }, { ...stock, id: 's', symbol: 'ZZSHORT', quantity: -1, price }]; store.save(db);
    const { reminders: { all, cleared }, netWorth, pfValue } = await run(); return [netWorth, pfValue, ...[all, cleared].map((list) => list.map((/** @type {any} */ r) => r.key).filter((/** @type {string} */ key) => key.startsWith('conc-')))];
  };
  assert.deepEqual(await shortAt(70), [1030, 30, ['conc-stock-ZZLONG'], []]);
  assert.deepEqual(await shortAt(170), [930, -70, ['conc-stock-ZZLONG'], []]);
});

test('個股上限的舊書籤照手上的代號記：還超過上限的是同一則，不寫「已解除」、也不標「新」；真的賣掉了照樣寫', async () => {
  for (const codes of [['TSM'], ['GOOG'], ['GOOGL', 'GOOG'], ['ZZOTHER']]) for (const mark of [{}, { classRule: 1 }]) {   // 書籤有沒有 classRule 都要換：那一格只管「偏離目標」
    const look = async (/** @type {string[]} */ held) => {
      const reminders = codes.map(code => ({ key: `conc-stock-${code}`, title: code, module: '投資', level: 'warn', until: null }));
      await reset({ accounts: [{ id: 'a', name: '測試銀行', type: 'cash', class: '現金', currency: 'TWD', balance: 700000 }], insightState: bmSeed({ reminders, ...mark }) });
      const db = store.load(); db.holdings = held.map((symbol, i) => ({ id: `h${i}`, symbol, name: '測試', layer: 'stock', currency: 'USD', quantity: 100, avgCost: 70, price: 70 })); store.save(db);
      const { reminders: said } = await run();
      return [said.new, said.cleared, said.ongoing].map(list => list.filter((/** @type {any} */ r) => r.key.startsWith('conc-stock-')).map((/** @type {any} */ r) => r.title.split(' ')[0]));
    };
    assert.deepEqual(await look(codes), [[], [], [codes.join('＋')]]);
    assert.deepEqual(await look([]), [[], codes, []]);
  }
});

test('沒填類別的帳戶，舊書籤拿種類的英文（只打空白的拿那段空白）當類別：還偏離目標的是同一則，不寫「已解除」、也不標「新」；回到範圍內的照樣寫；別的類別照原字認', async () => {
  const look = async (/** @type {string} */ was, /** @type {any} */ account, /** @type {any[]} */ targets, gap = '+100.0%') => {
    await reset({ accounts: [{ id: 'a', name: '測試帳戶', currency: 'TWD', balance: 700000, ...account }], insightState: bmSeed({ reminders: [{ key: `alloc-drift-${was}`, title: `${was} 偏離目標 ${gap}`, module: '資產配置', level: 'info', until: null }] }) });
    const db = store.load(); db.assetTargets = targets.map((each, i) => ({ id: `t${i}`, ...each })); store.save(db);
    const { reminders: said } = await run();
    return [said.new, said.cleared, said.ongoing].map(list => list.map((/** @type {any} */ r) => r.key.replace('alloc-drift-', '')).filter(name => name !== '股票'));   // 看鑰匙：已解除的要留著原來那一把
  };
  const off = { class: '股票', targetPct: 100 };   // 一定差很多，這一則不列在下面
  for (const [type, now] of [['cash', '現金'], ['property', '房產'], ['investment', '其他'], ['other', '其他'], ['insurance-cv', '其他']]) {
    assert.deepEqual(await look(type, { type }, [off]), [[], [], [now]], type);
    assert.deepEqual(await look(type, { type }, [{ class: now, targetPct: 100 }]), [[], [type], []], `${type}：在目標上`);
    assert.deepEqual(await look('\u3000', { type, class: '\u3000' }, [off]), [[], [], [now]], `${type}：只打空白`);
    assert.deepEqual(await look(type, { type }, [off], '-50.0%'), [[now], [type], []], `${type}：低於目標的只可能是訂過的目標，不是帳戶`);
  }
  assert.deepEqual(await look('收藏', { type: 'cash' }, [off]), [['現金'], ['收藏'], []], '別的類別');
});

test('他自己打的英文類別有設目標，就不是「現金」那一則：還偏離目標的照舊，改掉了寫「已解除」、換成「現金」的標「新」；同時還有沒填類別的存款也一樣', async () => {
  const own = { id: 'own', type: 'cash', class: 'cash', balance: 200000 }, stock = { id: 'stock', type: 'investment', class: '股票', balance: 500000 }, cash = { id: 'cash', type: 'cash', class: '現金', balance: 300000 }, sold = { ...own, class: '股票' };
  /** 打開總覽一次；書籤是上一次打開時程式自己存的。自己打的類別要有設目標才自成一類，帳戶改掉的那一次，目標也拿掉了。 @param {any[]} accounts @param {Record<string, number>} targets */
  const open = async (accounts, targets) => {
    const db = store.load(); db.accounts = accounts.map(each => ({ name: '測試帳戶', currency: 'TWD', ...each })); db.assetTargets = Object.entries({ ...targets, ...Object.fromEntries(accounts.filter(each => ['cash', 'loan'].includes(each.class)).map(each => [each.class, 7])) }).map(([cls, targetPct], i) => ({ id: `t${i}`, class: cls, targetPct })); store.save(db);
    const { reminders: said } = await run();
    return [said.new, said.cleared, said.ongoing].map(list => list.filter((/** @type {any} */ r) => r.key.startsWith('alloc-drift-')).map((/** @type {any} */ r) => r.title.split(' ')[0]).sort());
  };
  const other = { id: 'other', type: 'other', class: '其他', balance: 300000 }, loan = { id: 'loan', type: 'loan', balance: 7000 };
  const half = { 現金: 50, 股票: 50 }, rest = (/** @type {any} */ over) => [cash, stock, { id: 'rest', type: 'cash', balance: 7000, ...over }];
  for (const [why, before, after, want, targets = half] of /** @type {[string, any[], any[], string[][], any?][]} */ ([
    ['沒有動', [own, cash, stock], [own, cash, stock], [[], [], ['cash', '現金']]],
    ['改成股票，「現金」還偏著', [own, cash, stock], [sold, cash, stock], [['股票'], ['cash'], ['現金']]],
    ['改成「現金」', [own, stock], [{ ...own, class: '現金' }, stock], [['現金'], ['cash'], ['股票']], { 股票: 100 }],
    ['沒填類別的是透支的帳戶，那是負債', [own, ...rest({ balance: -7000 })], [sold, ...rest({ balance: -7000 })], [['股票'], ['cash'], ['現金']]],
    ['沒填類別的存款是 0 元，那一類不是它變多的', [own, ...rest({ balance: 0 })], [sold, ...rest({ balance: 0 })], [['股票'], ['cash'], ['現金']]],
    ['他自己打的類別叫 loan，另外真的有一筆貸款', [{ ...own, class: 'loan' }, stock, other, loan], [sold, stock, other, loan], [['股票'], ['loan'], ['其他', '現金']]],
    ['沒填類別的是別的種類', [own, ...rest({ type: 'property' })], [sold, ...rest({ type: 'property' })], [['股票'], ['cash'], ['現金']]],
    ['還有沒填類別的存款，兩種都沒有動', [own, ...rest({})], [own, ...rest({})], [[], [], ['cash', '現金']]],
    ['還有沒填類別的存款，排在他自己打的前面，兩種都沒有動', [...rest({}), own], [...rest({}), own], [[], [], ['cash', '現金']]],
    ['還有沒填類別的存款', [own, ...rest({})], [sold, ...rest({})], [['股票'], ['cash'], ['現金']]],
  ])) {
    await reset(); await open(before, targets);
    assert.deepEqual(await open(after, targets), want, why);
  }
});

test('替英文類別訂過的目標拿掉了：那一則寫「已解除」、多出來的「現金」標「新」，沒填類別的存款還在也一樣；已解除的那一則留著原來的鑰匙，同一天訂回來，總覽才認得出是同一則', async () => {
  await reset({ accounts: [{ id: 'a', name: '測試銀行', type: 'cash', currency: 'TWD', balance: 70000 }, { id: 's', name: '測試股票', type: 'investment', class: '股票', currency: 'TWD', balance: 70000 }] });
  const aim = async (/** @type {Record<string, number>} */ targets) => {
    const db = store.load(); db.assetTargets = Object.entries(targets).map(([cls, targetPct], i) => ({ id: `t${i}`, class: cls, targetPct })); store.save(db);
    const { reminders: said } = await run();
    return [said.new, said.cleared, said.ongoing].map(list => list.map((/** @type {any} */ r) => `${r.key}｜${r.title}`).sort());
  };
  const CASH = 'alloc-drift-cash｜cash 偏離目標 -50.0%', OVER = 'alloc-drift-現金｜現金 偏離目標 +50.0%', STOCK = 'alloc-drift-股票｜股票 偏離目標 ';
  assert.deepEqual((await aim({ 現金: 50, cash: 50 }))[2], [CASH, STOCK + '+50.0%'], '前提');
  assert.deepEqual(await aim({ 股票: 100 }), [[OVER], [CASH], [STOCK + '-50.0%']]);
  assert.deepEqual(await aim({ 現金: 50, cash: 50 }), [[CASH], [OVER], [STOCK + '+50.0%']]);
  assert.deepEqual(await aim({ 現金: 50, 股票: 50 }), [[], [CASH, STOCK + '+50.0%'], []]);
});

test('有一個帳戶連種類也沒寫：別種提醒處理好了照樣寫「已解除」，不會被當成「現金」那一則', async () => {
  const drift = ['alloc-drift-現金', 'alloc-drift-股票'];
  await reset({ usdTwd: 33, accounts: [{ id: 'a', name: '測試帳戶', currency: 'TWD', balance: 700000 }], assetTargets: [{ class: '股票', targetPct: 100 }] });
  const keys = (/** @type {any[]} */ list) => list.map(r => r.key).sort();
  assert.deepEqual(keys((await run()).reminders.all), [...drift, 'fx-usd-high'], '前提：都列著');
  const db = store.load(); db.settings = { ...db.settings, usdTwd: 30 }; store.save(db);
  const { all, cleared } = (await run()).reminders;
  assert.deepEqual([keys(all), keys(cleared)], [drift, ['fx-usd-high']]);
});

test('沒有抓到的匯率：到了換匯區間沒有，算不出來，不寫「已解除」；抓到了、真的回到範圍內才寫', async () => {
  const rateIs = async (/** @type {number|null} */ usdTwd) => {
    const db = store.load(); db.settings = { ...db.settings, usdTwd }; store.save(db);
    const { all, cleared } = (await run()).reminders; return [all, cleared].map((list) => list.map((/** @type {any} */ r) => r.key));
  };
  for (const [key, out] of /** @type {[string, number][]} */ ([['fx-usd-high', 33], ['fx-usd-low', 27]])) {
    await reset(); assert.deepEqual(await rateIs(out), [[key], []]);
    assert.deepEqual(await rateIs(null), [[], []], key);
    assert.deepEqual(await rateIs(out), [[key], []]);
    assert.deepEqual(await rateIs(30), [[], [key]]);
  }
});

test('「偏離目標」不見了：真的回到範圍內才寫「已解除」；目標全部拿掉、還沒有資產可以比的不寫；自己打的類別拿掉目標，那一列不見了，也寫', async () => {
  const at = (/** @type {string} */ cls, /** @type {number} */ balance) => ({ id: cls, name: cls, type: 'cash', class: cls, balance }), goals = (/** @type {Record<string, number>} */ each) => Object.entries(each).map(([name, targetPct]) => ({ class: name, targetPct }));
  const accounts = [at('現金', 60_000), at('定存', 40_000)], assetTargets = goals({ 現金: 90, 定存: 10 });
  const said = async (/** @type {any} */ next) => {
    await reset({ accounts, assetTargets });
    const first = await run();
    assert.deepEqual(first.reminders.ongoing.map((/** @type {any} */ r) => r.title).sort(), ['定存 偏離目標 +30.0%', '現金 偏離目標 -30.0%'], '看第一次時兩則都列著');
    store.save(Object.assign(store.load(), next));
    return (await run()).reminders.cleared.map((/** @type {any} */ r) => r.title).sort();
  };
  assert.deepEqual(await said({ accounts: [at('現金', 90_000), at('定存', 10_000)] }), ['定存 偏離目標 +30.0%', '現金 偏離目標 -30.0%'], '錢搬到目標的比例');
  for (const none of [[], goals({ 現金: 0 })]) assert.deepEqual(await said({ assetTargets: none }), [], '沒有目標可以比');
  assert.deepEqual(await said({ accounts: [] }), [], '沒有資產可以比');
  for (const aim of [{}, { 定存: 0 }]) {
    assert.deepEqual(await said({ assetTargets: goals({ 現金: 100, ...aim }) }), ['定存 偏離目標 +30.0%', '現金 偏離目標 -30.0%'], '定存沒有目標了，錢算進現金，現金在目標上');
    assert.deepEqual(await said({ assetTargets: goals({ 現金: 70, 股票: 30, ...aim }) }), ['定存 偏離目標 +30.0%'], '錢算進現金，變成現金多了 30%：現金那一則還在');
  }
});

test('分法換過以前存的書籤：「偏離目標」那一則的錢還在、只是換了名字、還是偏離的，不寫「已解除」。沒填類別的，記的是種類的英文；自己打的字，記的是原字。換了名字、在目標上的，錢真的沒了的，照寫', async () => {
  /** @param {string} name @param {any[]} accounts @param {Record<string, number>} targets */
  const cleared = async (name, accounts, targets) => {
    const { stray, ...rest } = accounts[0], first = stray ? rest : { type: 'cash', ...rest };   // stray＝連種類都沒有
    await reset({ accounts: [first, ...accounts.slice(1).map(each => ({ type: 'cash', ...each }))].map((each, i) => ({ id: `a${i}`, name: '帳戶', balance: 100_000, ...each })), assetTargets: Object.entries(targets).map(([cls, targetPct]) => ({ class: cls, targetPct })),
      insightState: bmSeed({ reminders: [{ key: `alloc-drift-${name}`, title: `${name} 偏離目標 +50.0%`, module: '資產配置', level: 'info', until: null }] }) });
    return (await run()).reminders.cleared.map((/** @type {any} */ r) => r.key);
  };
  for (const { value: type } of ASSET_TYPES) for (const blank of [undefined, null, '']) assert.deepEqual(await cleared(type, [{ type, class: blank }], { 現金: 50, 房產: 50 }), [], `${type}，類別 ${JSON.stringify(blank)}`);
  for (const [name, cls] of [['  ', '  '], ['定存', '定存'], [' 定存 ', ' 定存 '], [' 現金 ', ' 現金 ']]) {
    assert.deepEqual(await cleared(name, [{ class: cls }], { 股票: 100 }), [], JSON.stringify([name, cls]));
    assert.deepEqual(await cleared(name, [{ class: cls }], { 現金: 100 }), [`alloc-drift-${name}`], `${JSON.stringify([name, cls])}，在目標上`);
  }
  assert.deepEqual(await cleared('其他', [{ stray: true }], { 股票: 100 }), ['alloc-drift-其他'], '連種類都沒有的，跟真的「其他」分不出來');
  for (const was of ['自住', '現金']) assert.deepEqual(await cleared(was, [{ type: 'property', class: was, balance: 700_000 }, { type: 'investment', class: '股票', balance: 300_000 }], { 股票: 100 }), [], `房子寫著${was}，算房產`);
  assert.deepEqual(await cleared('cash', [{ class: JSON.parse('{"toString":null}') }], { 股票: 100 }), [], '類別寫不成文字的帳戶，洞察照樣讀得到');
  assert.deepEqual(await cleared('cash', [{ class: 'cash' }, {}], { cash: 50, 現金: 50 }), ['alloc-drift-cash'], '自己打的類別剛好叫 cash，有設目標');
  assert.deepEqual(await cleared('cash', [{ class: '定存' }], { 股票: 100 }), ['alloc-drift-cash'], '打了別的字的存款，以前不叫 cash');
  assert.deepEqual(await cleared('定存', [{ class: ' 定存 ' }], { 股票: 100 }), ['alloc-drift-定存'], '前後多打了空白的，以前是另一個名字');
  assert.deepEqual(await cleared('cash', [{ type: 'investment', class: '股票' }, {}], { 股票: 100 }), [], '自己打的 cash 改成股票了，還有一筆沒填類別的存款：看不出那時候記的是哪一筆，當成同一則');
  assert.deepEqual(await cleared('備用', [{ class: '備用', balance: 1_000 }, { type: 'other', class: '備用', balance: 1_000 }, {}], { 現金: 100 }), ['alloc-drift-備用'], '存款那一筆算進現金，另一筆還叫備用、不到 5%');
  for (const name of ['黃金', '定存']) assert.deepEqual(await cleared(name, [{ class: name, balance: 0 }, {}], { 現金: 100 }), [`alloc-drift-${name}`], '帳戶還在、錢已經是 0');
  assert.deepEqual(await cleared('保單', [{ type: 'loan', class: '保單' }, {}], { 現金: 100 }), ['alloc-drift-保單'], '改成負債了，不是資產');
  assert.deepEqual(await cleared('定存', [{ class: '定存', balance: -100_000 }, {}], { 股票: 100 }), ['alloc-drift-定存'], '提超過了、變成欠款：不是換了名字');
  const both = [{ class: '備用' }, { type: 'property', class: '備用', balance: 300_000 }];   // 同一個字打在存款和房子上，沒有自己的目標：存款在目標上，房子還是多
  for (const accounts of [both, [...both].reverse()]) assert.deepEqual(await cleared('備用', accounts, { 現金: 25, 股票: 75 }), [], `還有一類是偏離的，${accounts[0].type ? '房子' : '存款'}那一筆在前`);
  assert.deepEqual(await cleared('現金', [{ class: '定存', balance: 170_000 }, { type: 'investment', class: '股票', balance: 800_000 }, { balance: 30_000 }], { 股票: 70, 定存: 30 }), ['alloc-drift-現金'], '活存花了大半，剩的不到 5%：沒有目標的也算回到範圍內');
  assert.deepEqual(await cleared('現金', [{ class: '定存', balance: 170_000 }, { type: 'investment', class: '股票', balance: 830_000 }], { 股票: 70, 定存: 27, 現金: 3 }), ['alloc-drift-現金'], '活存花光了：現金有設目標，還列在資產配置頁，差不到 5%');
});

test('分法換過以前存的書籤：只是換了名字的那一則「偏離目標」，不標「新」；真的新出現的照標', async () => {
  /** @param {string[]} before 上次看到的 @param {any[]} accounts @param {Record<string, number>} targets @param {{ classRule?: number }} [rule] */
  const seen = async (before, accounts, targets, rule = {}) => {
    await reset({ accounts: accounts.map((each, i) => ({ id: `a${i}`, name: '帳戶', type: 'cash', balance: 100_000, ...each })), assetTargets: Object.entries(targets).map(([cls, targetPct]) => ({ class: cls, targetPct })),
      insightState: bmSeed({ reminders: before.map(name => ({ key: `alloc-drift-${name}`, title: `${name} 偏離目標 +50.0%`, module: '資產配置', level: 'info', until: null })), ...rule }) });
    const { reminders } = await run(), names = (/** @type {any[]} */ list) => list.map(r => String(r.key)).filter(key => key.startsWith('alloc-drift-')).map(key => key.slice(12)).sort();
    return [names(reminders.new), names(reminders.ongoing), names(reminders.cleared)];
  };
  const house = { type: 'property', class: '自住' }, stock = { type: 'investment', class: '股票' };
  assert.deepEqual(await seen(['cash', '股票'], [{}, stock], { 股票: 100 }), [[], ['現金', '股票'], []], '沒填類別的，以前記的是種類的英文');
  for (const rule of [{}, { classRule: -1 }]) assert.deepEqual(await seen(['定存', '股票'], [{ class: '定存' }, stock], { 股票: 100 }, rule), [[], ['現金', '股票'], []], `自己打的字沒有目標，算回現金；書籤${JSON.stringify(rule)}`);
  assert.deepEqual(await seen([' 定存 ', '股票'], [{ class: ' 定存 ' }, stock], { 股票: 90, 定存: 10 }), [[], ['定存', '股票'], []], '前後多打了空白，現在跟目標對得上');
  assert.deepEqual(await seen(['備用', '股票'], [{ class: '備用' }, { ...house, class: '備用' }, stock], { 股票: 100 }), [[], ['房產', '現金', '股票'], []], '同一個字打在存款和房子上，現在分成兩則，都看過了');
  assert.deepEqual(await seen(['現金', '股票'], [{}, { ...house, class: '現金' }, stock], { 股票: 100 }), [[], ['房產', '現金', '股票'], []], '房子以前寫現金就算現金，現在自己一則；現金那一則也還在');
  assert.deepEqual(await seen(['定存', '現金'], [{ class: '定存' }], { 現金: 50, 定存: -10 }), [[], ['現金'], []], '舊帳本裡有負的目標：錢算回現金，定存沒有自己的一列，也就沒有那一則');
  assert.deepEqual(await seen(['股票'], [{}, stock], { 股票: 100 }), [['現金'], ['股票'], []], '上次沒有這一則');
  assert.deepEqual(await seen(['定存'], [{ class: '定存' }, house, stock], { 股票: 100 }), [['房產', '股票'], ['現金'], []], '別的類別不能跟著說看過了');
  assert.deepEqual(await seen(['定存', '股票'], [{ class: '定存', balance: 0 }, {}, stock], { 股票: 100 }), [['現金'], ['股票'], ['定存']], '定存的錢沒了，現金是另一筆');
});

test('平常照名字比「偏離目標」：他自己加目標、拿掉目標，舊的那一列寫「已解除」、新的那一列標「新」；什麼都沒動的，再打開一次還是一樣', async () => {
  const stock = { type: 'investment', class: '股票', balance: 500_000 }, save = { class: '定存', balance: 500_000 }, own = { class: ' 股票 ', balance: 500_000 }, bond = { ...stock, class: '債券' };
  const house = (/** @type {string} */ cls) => ({ type: 'property', class: cls, balance: 500_000 });
  /** @type {[string, any[], Record<string, number>, Record<string, number>, string[], string[], string[]][]} 帳戶、上次的目標、這次的目標 → 新、已解除、還在 */
  const flows = [
    ['替定存加目標', [save, stock], { 股票: 100 }, { 股票: 90, 定存: 10 }, ['定存'], ['現金'], ['股票']],
    ['拿掉定存的目標', [save, stock], { 股票: 90, 定存: 10 }, { 股票: 100 }, ['現金'], ['定存'], ['股票']],
    ['替房子加目標', [house('自住'), stock], { 股票: 100 }, { 股票: 90, 自住: 10 }, ['自住'], ['房產'], ['股票']],
    ['拿掉現金的目標，那一列本來就沒有錢，房子寫著現金不算數', [house('現金'), stock], { 房產: 50, 股票: 30, 現金: 20 }, { 股票: 100 }, ['房產'], ['現金'], ['股票']],
    ['拿掉股票的目標，存款上寫著「 股票 」的有自己的目標', [own, bond], { ' 股票 ': 10, 債券: 70, 股票: 20 }, { ' 股票 ': 10, 債券: 90 }, [], ['股票'], [' 股票 ', '債券']],
    ['什麼都沒動，舊帳本裡有一個負的目標', [save], { 現金: 50, 定存: -10 }, { 現金: 50, 定存: -10 }, [], [], ['現金']],
  ];
  for (const [why, accounts, before, after, ...want] of flows) {
    await reset({ accounts: accounts.map((each, i) => ({ id: `a${i}`, name: '帳戶', type: 'cash', ...each })) });
    const open = async (/** @type {Record<string, number>} */ targets) => {
      store.save(Object.assign(store.load(), { assetTargets: Object.entries(targets).map(([cls, targetPct]) => ({ class: cls, targetPct })) }));
      const { reminders } = await run(); return ['new', 'cleared', 'ongoing'].map(list => reminders[list].map((/** @type {any} */ r) => String(r.key).replace('alloc-drift-', '')).sort());
    };
    await open(before);
    assert.deepEqual(await open(after), want, why);
    assert.deepEqual(await open(after), [[], [], [...want[0], ...want[2]].sort()], `${why}，再打開一次`);
  }
});

test('分法換了，書籤的版次要跟著加：這張表不一樣了，insights.js 的 CLASS_RULE 加一，舊名字怎麼補寫進 asNow()，再改這張表', async () => {
  await reset(); await run();
  const words = ['', '現金', '定存', '黃金存摺', '房產', '股票'], aims = [[], ['定存']];
  const table = ['cash', 'property', 'investment'].map(type => [type, ...words.flatMap(cls => [...new Set(aims.map(aimed => allocationClass({ type, class: cls }, new Set(aimed))))].join('／'))]);
  assert.deepEqual([store.load().insightState?.classRule, ...table], [1,
    ['cash', '現金', '現金', '現金／定存', '黃金', '房產', '股票'],
    ['property', '房產', '房產', '房產／定存', '房產', '房產', '股票'],
    ['investment', '其他', '現金', '定存', '黃金', '房產', '股票'],
  ], '沒填、現金、定存（沒有目標／有目標）、黃金存摺、房產、股票');
});

// ---------- 情境 4：跳檔（估值檔位變動；null↔值 不算跳）----------
test('他把門檻打成 0，那一種提醒才不見的：不是處理好了，不寫「已解除」；沒有關的那幾種不見了照樣寫', async () => {
  /** @type {Record<string, string>} 提醒的 key → 管它的那一格 */
  const fieldOf = { 'emergency-fund-low': 'emergencyFundMonths', 'alloc-drift-現金': 'allocationDriftPct', 'ib-idle-cash': 'ibIdleCashAlert', 'fx-usd-high': 'fxHigh', 'fx-usd-low': 'fxLow' };
  const usual = { emergencyFundMonths: 6, allocationDriftPct: 5, ibIdleCashAlert: 5000, fxHigh: 32, fxLow: 28 };
  const seen = Object.keys(fieldOf).map(key => ({ key, title: key, module: '合成', level: 'info', until: null }));
  const put = async (/** @type {any} */ more) => { const db = await getDb(); Object.assign(db.settings, usual, more); await saveDb(db); };
  try {
    for (const off of ['', ...Object.values(fieldOf)]) {
      await reset({ insightState: bmSeed({ reminders: seen }) });
      await put(off ? { [off]: 0 } : {});
      const { reminders } = await run();
      assert.deepEqual(reminders.all, [], '前提：現在一則提醒都沒有');
      assert.deepEqual(reminders.cleared.map((/** @type {any} */ r) => r.key).sort(), Object.keys(fieldOf).filter(key => fieldOf[key] !== off).sort(), off || '一格都沒有關');
    }
  } finally { await put({}); }
});

test('D3 跳檔：中股檔位 0→1 記為跳檔；未輸入(null)→有值 不算跳檔', async () => {
  await reset({ usdTwd: 30, signals: { china: 11 }, insightState: bmSeed({ tiers: { us: null, china: 0, japan: null, korea: null, taiwan: null } }) });
  const r = await run();   // china PE 11 → tier 1；書籤 china=0 → 跳檔
  assert.deepEqual(r.tierChanges, [{ market: 'china', from: 0, to: 1 }]);
  // japan 書籤 null、現在也 null（沒填）→ 不在 tierChanges；us 同理
  assert.ok(!r.tierChanges.some(c => c.market === 'japan' || c.market === 'us'));

  // null→有值 不算跳檔：書籤 japan=null，現在填了 japan → 不報跳檔
  await reset({ usdTwd: 30, signals: { japan: 1.25 }, insightState: bmSeed({ tiers: { us: null, china: null, japan: null, korea: null, taiwan: null } }) });
  const r2 = await run();
  assert.equal(r2.tierChanges.length, 0, 'null→有值（資料剛填）不當跳檔');
});

// ---------- 情境 5：平靜（無 🆕/✓/跳檔、且今日 Δ 低於門檻）----------
test('D3 平靜：提醒與檔位都沒變、今日 Δ 微小 → calm=true', async () => {
  const bm = bmSeed({ reminders: [{ key: 'fx-usd-high', title: 't', module: '匯率', level: 'info', until: null }], tiers: { us: null, china: null, japan: null, korea: null, taiwan: null } });
  await reset({ usdTwd: 33, insightState: bm, dailyValues: [{ date: '2026-07-21', netWorth: 1000 }, { date: '2026-07-22', netWorth: 1001 }] });   // 今日 +0.1% < 0.3%
  const r = await run();
  assert.equal(r.reminders.new.length, 0);
  assert.equal(r.reminders.cleared.length, 0);
  assert.equal(r.tierChanges.length, 0);
  assert.equal(r.calm, true, '無新事件＋今日 Δ 微小 → 平靜');
});

test('D3 非平靜：今日 Δ 超過門檻（即使無新事件）→ calm=false', async () => {
  const bm = bmSeed({ reminders: [{ key: 'fx-usd-high', title: 't', module: '匯率', level: 'info', until: null }] });
  await reset({ usdTwd: 33, insightState: bm, dailyValues: [{ date: '2026-07-21', netWorth: 1000 }, { date: '2026-07-22', netWorth: 1050 }] });   // 今日 +5% ≥ 0.3%
  const r = await run();
  assert.equal(r.calm, false);
});

// ---------- 固定窗 Δ（今天/本週，從日線；找最接近既有日）----------
test('D3 固定窗：今日＝最近兩既有日、本週＝約 7 天前既有日；不足不顯示', async () => {
  await reset({ usdTwd: 30, dailyValues: [
    { date: '2026-07-15', netWorth: 100 }, { date: '2026-07-21', netWorth: 110 }, { date: '2026-07-22', netWorth: 121 },
  ] });
  const r = await run();
  assert.equal(r.windows.today.fromDate, '2026-07-21');
  assert.equal(r.windows.today.delta, 11);
  assert.ok(Math.abs(r.windows.today.pct - 10) < 1e-9);
  assert.equal(r.windows.week.fromDate, '2026-07-15', '7 天前找最接近既有日');
  assert.equal(r.windows.week.delta, 21);

  await reset({ usdTwd: 30, dailyValues: [{ date: '2026-07-22', netWorth: 100 }] });   // 只有一天
  const r2 = await run();
  assert.equal(r2.windows.today, null, '資料不足不硬算');
});

// ---------- 自上次 Δ ----------
test('D3 自上次 Δ：現值 − 書籤上次值', async () => {
  await reset({ usdTwd: 30, accounts: [{ id: 'a', type: 'cash', class: '現金', currency: 'TWD', balance: 1100 }],
    insightState: bmSeed({ netWorth: 1000, pfValue: 0 }) });
  const r = await run();
  assert.equal(r.sinceLast.netWorth, 100, '1100 − 1000');
});

// ---------- 同日第二次開：🆕 被上次讀取吸收 ----------
test('D3 同日第二次開：第一次讀吸收 🆕，第二次讀無新事件（平靜）', async () => {
  await reset({ usdTwd: 33, insightState: bmSeed({ reminders: [] }) });
  const first = await run();
  assert.deepEqual(first.reminders.new.map(x => x.key), ['fx-usd-high'], '第一次：新出現');
  const second = await run();   // 書籤已被第一次更新
  assert.equal(second.reminders.new.length, 0, '第二次：不再新（已吸收）');
  assert.equal(second.firstRun, false);
});

test('P3 達標報喜：未達標→達標只進 new 一次，第二次讀取改列 ongoing', async () => {
  await reset({
    netWorthTarget: 2_000,
    accounts: [{ id: 'cash', type: 'cash', class: '現金', currency: 'TWD', balance: 1_000 }],
    insightState: bmSeed({ netWorth: 1_000, reminders: [] }),
  });
  const before = await run();
  assert.ok(!before.reminders.all.some(x => x.key === 'goal-reached'), '未達標不能先報喜');

  const db = await getDb();
  db.settings.netWorthTarget = 500;
  await saveDb(db);
  const reached = await run();
  assert.deepEqual(reached.reminders.new.map(x => x.key), ['goal-reached'], '第一次達標要成為新聞牆新消息');

  const again = await run();
  assert.ok(!again.reminders.new.some(x => x.key === 'goal-reached'), '同一目標不可重播報喜');
  assert.ok(again.reminders.ongoing.some(x => x.key === 'goal-reached'), '已看過後收進持續中');

  const dropped = await getDb();
  dropped.accounts[0].balance = 100;
  await saveDb(dropped);
  const fell = await run();
  assert.ok(!fell.reminders.all.some(x => x.key === 'goal-reached'), '真的跌回目標下了，下一句才有意義');
  assert.deepEqual(fell.reminders.cleared, [], '又跌回去不是處理好了，不寫「已解除」');
});

// ---------- D3 自審修正 ----------
test('D3 自審#1：顧慮升級（將至→已過）同 key → 判持續中，不謊報 ✓已解除＋🆕（生存級）', async () => {
  const iso = (delta) => { const d = new Date(); d.setDate(d.getDate() + delta); return d.toISOString().slice(0, 10); };
  const db = await getDb();
  db.settings = { ...db.settings, usdTwd: 30, fxHigh: 32, fxLow: 28 };
  db.accounts = []; db.holdings = []; db.transactions = []; db.subscriptions = []; db.cards = []; db.assetTargets = []; db.dailyValues = [];
  db.insurance = [{ id: 'pol1', policyName: '壽險A', nextPayment: iso(-3), premium: 1000, premiumCycle: 'yearly' }];   // 已過 3 天＝danger，key=ins-pay-pol1
  db.insightState = bmSeed({ reminders: [{ key: 'ins-pay-pol1', title: '壽險A 5 天後繳費', module: '保險', level: 'warn', until: null }] });   // 上次看＝將至
  await saveDb(db);
  const r = await run();
  assert.ok(r.reminders.ongoing.some(x => x.key === 'ins-pay-pol1'), '升級後同 key → 持續中');
  assert.equal(r.reminders.cleared.length, 0, '不可謊報「已解除 👍」');
  assert.ok(!r.reminders.new.some(x => x.key === 'ins-pay-pol1'), '不是新出現');
});

test('D3 自審#2/#5：殘缺書籤（缺 reminders 陣列／缺 lastSeenAt）→ 退回首次執行，不洪水標 🆕', async () => {
  await reset({ usdTwd: 33, insightState: { lastSeenAt: '2026-07-15T00:00:00Z', netWorth: 1000, tiers: { us: null, china: null, japan: null, korea: null, taiwan: null } } });
  const r1 = await run();
  assert.equal(r1.firstRun, true, '缺 reminders 陣列＝當首次執行');
  assert.equal(r1.reminders.new.length, 0, '不洪水標 🆕');

  await reset({ usdTwd: 33, insightState: { reminders: [], netWorth: 1000 } });   // 缺 lastSeenAt
  const r2 = await run();
  assert.equal(r2.firstRun, true, '缺 lastSeenAt＝當首次執行');
  assert.equal(r2.reminders.new.length, 0);
});

test('D3 自審#3：基期 0 但有變動 → 不平靜（500k 從 0 起跳，pct 算不出也不可當平靜）', async () => {
  await reset({ usdTwd: 30, insightState: bmSeed({ reminders: [] }), dailyValues: [{ date: '2026-07-21', netWorth: 0 }, { date: '2026-07-22', netWorth: 500000 }] });
  const r = await run();
  assert.equal(r.windows.today.pct, null, '基期 0 → pct 算不出');
  assert.equal(r.windows.today.delta, 500000);
  assert.equal(r.calm, false, '有 500k 變動不可當平靜');
});

test('D3 自審#4：淨值為負時 Δ% 用 abs(基期)：-1000→-500（變好）＝+50%，不是 -50%', async () => {
  await reset({ usdTwd: 30, dailyValues: [{ date: '2026-07-21', netWorth: -1000 }, { date: '2026-07-22', netWorth: -500 }] });
  const r = await run();
  assert.equal(r.windows.today.delta, 500);
  assert.ok(Math.abs(r.windows.today.pct - 50) < 1e-9, '變好＝+50%（方向正確，不因負基期反轉）');
});

test('D3 自審 r14#3：殘缺書籤缺 netWorth → sinceLast.netWorth = null（不謊報「自上次 +全部淨值」）', async () => {
  await reset({ usdTwd: 30, accounts: [{ id: 'a', type: 'cash', class: '現金', currency: 'TWD', balance: 500000 }],
    insightState: { lastSeenAt: '2026-07-15T00:00:00Z', reminders: [], tiers: { us: null, china: null, japan: null, korea: null, taiwan: null } } });   // 有 lastSeenAt+reminders，但缺 netWorth/pfValue
  const r = await run();
  assert.equal(r.firstRun, false, '有 lastSeenAt+reminders → 非首次');
  assert.equal(r.sinceLast.netWorth, null, '缺上次淨值 → 差額 null（不當成 0 → 不謊報 +500000）');
  assert.equal(r.sinceLast.pfValue, null, '缺上次投組值同理 → null');
});

// ---------- sanitizer：壞形狀→安全 ----------
test('sanitizeInsightState：非物件→{}；壞欄位丟棄、保留合法形狀', () => {
  assert.deepEqual(sanitizeInsightState(null), {});
  assert.deepEqual(sanitizeInsightState('x'), {});
  const clean = sanitizeInsightState({
    lastSeenAt: '2026-07-22T00:00:00Z', prevSeenAt: 123, day: '2026-07-22', netWorth: 1000, pfValue: 'bad', usdTwd: 32, classRule: 1,
    reminders: [{ key: 'k1', title: 't', module: 'm', level: 'warn' }, { key: '', title: 'x' }, 'nope', { title: 'no-key' },
      ...[null, '2026-07-29', '2026-02-30', 7].map((until, i) => ({ key: `u${i}`, title: 't', module: 'm', level: 'info', until }))],
    tiers: { us: 1, china: 'bad', japan: null, korea: 0, taiwan: 2, extra: 9 },
  });
  assert.equal(clean.lastSeenAt, '2026-07-22T00:00:00Z');
  assert.ok(!('prevSeenAt' in clean), '非字串 prevSeenAt 丟棄');
  assert.equal(clean.day, '2026-07-22');
  assert.ok(!('day' in sanitizeInsightState({ day: '2026-02-30' })), '沒有那一天的 day 丟棄');
  assert.equal(clean.netWorth, 1000);
  assert.equal(clean.classRule, 1);
  assert.ok(!('classRule' in sanitizeInsightState({ classRule: '1' })), '不是數字的 classRule 丟棄：當成以前存的');
  assert.ok(!('pfValue' in clean), '非數字 pfValue 丟棄');
  const u = (/** @type {string} */ key, /** @type {object} */ more = {}) => ({ key, title: 't', module: 'm', level: 'info', ...more });
  assert.deepEqual(clean.reminders, [{ key: 'k1', title: 't', module: 'm', level: 'warn' }, u('u0', { until: null }), u('u1', { until: '2026-07-29' }), u('u2'), u('u3')], '空 key / 非物件 / 缺 key 都丟；沒有那一天、不是日子的 until 拿掉');
  assert.deepEqual(clean.tiers, { us: 1, china: null, japan: null, korea: 0, taiwan: 2 }, '壞 tier→null、只留五市場');
});
