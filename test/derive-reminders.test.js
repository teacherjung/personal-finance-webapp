// 「錢的大腦」深度考題：每一條總覽提醒規則、槓桿/斷頭距離邊角、多幣別資產、投組權重。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildMonthlyReview, buildSummary, computeAssets, computeIb, computeLeverage, monthKey } from '../lib/derive.js';

// 動態日期（2026-08-01 假紅事故）：「本月／近月」語意的 fixture 不可寫死年月——寫死 2026-07 的
// 「本月」考題在跨月瞬間全 repo 假紅（pre-push 與 CI 全被擋）；要指定月份的，連今天一起換成假的。
// 「近月窗口」（avgMonthlyExpense＝不含本月的前 1–6 個月）用上個月＝永遠在窗內。
const prevMonthDay = (dd) => { const n = new Date(); return `${monthKey(new Date(n.getFullYear(), n.getMonth() - 1, 1))}-${dd}`; };

const base = { settings: { usdTwd: 32, emergencyFundMonths: 6, allocationDriftPct: 5 }, accounts: [], holdings: [], transactions: [], subscriptions: [] };
const remind = (over) => buildSummary({ ...base, ...over, settings: { ...base.settings, ...(over.settings || {}) } }).reminders;
const hasTitle = (over, re) => remind(over).some(r => re.test(r.title));

const row = (/** @type {string} */ date, /** @type {string} */ type, /** @type {number} */ amount, more = {}) => ({ id: `${date}${type}${amount}`, date, type, amount, category: '其他', account: '測試銀行', ...more });
const flowSays = (/** @type {any[]} */ transactions) => remind({ transactions }).filter(r => r.key.startsWith('cashflow-negative'));

test('提醒｜過完的那個月支出比收入多：寫是哪個月、多幾元，下個月整個月都在；還沒過完的這個月不看；一次性、信用卡明細、內轉不算', (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: 0 });
  const on = (/** @type {string} */ day, /** @type {any[]} */ transactions) => { t.mock.timers.setTime(new Date(`${day}T09:00:00`).getTime()); return flowSays(transactions); };
  const pay = row('2026-12-05', 'income', 70000), spent = row('2026-12-17', 'expense', 77000);
  const want = { key: 'cashflow-negative-2026-12', level: 'warn', module: '收支', month: '2026-12', title: '12 月支出比收入多 7,000 元',
    detail: '看看錢花在哪。整修房子這種支出，標成「一次性」就不算進來。', until: '2027-01-31' };
  for (const day of ['2027-01-01', '2027-01-17', '2027-01-31']) assert.deepEqual(on(day, [pay, spent]), [want], day);
  assert.deepEqual(on('2027-02-28', [row('2027-01-07', 'expense', 700)]).map(r => [r.key, r.title, r.until]), [['cashflow-negative-2027-01', '1 月支出比收入多 700 元', '2027-02-28']]);
  assert.deepEqual(on('2027-01-03', [pay, { ...spent, amount: 70000.5 }]).map(r => r.title), ['12 月支出比收入多 1 元'], '剛好半元：印出來是 1 元，就要寫');
  for (const [why, day, transactions] of /** @type {[string, string, any[]][]} */ ([
    ['12 月還沒過完', '2026-12-31', [pay, spent]], ['已經是 2 月', '2027-02-01', [pay, spent]], ['1 月剛付房租', '2027-01-03', [row('2027-01-02', 'expense', 27000)]], ['更早的月份', '2027-01-03', [row('2026-11-17', 'expense', 77000)]],
    ['一樣多', '2027-01-03', [pay, { ...spent, amount: 70000 }]], ['多不到半元', '2027-01-03', [pay, { ...spent, amount: 70000.4 }]], ['一筆都沒有', '2027-01-03', []],
    ['多的是一次性的', '2027-01-03', [pay, { ...spent, oneOff: true }]], ['信用卡明細', '2027-01-03', [pay, { ...spent, ledger: 'card' }]], ['內轉', '2027-01-03', [pay, { ...spent, type: 'transfer' }]],
  ])) assert.deepEqual(on(day, transactions), [], why);
});

test('提醒｜平常都有匯銀行對帳單、那個月還沒匯，只有自己記的幾筆：先不提醒，匯了才寫；本來就不匯的照樣寫。跟消費回顧說的「銀行對帳單還沒匯」同一個答案', (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: new Date(2027, 0, 3, 9) });
  const bank = { source: 'bank' }, cash = row('2026-12-27', 'expense', 700), arrived = [row('2026-12-05', 'income', 70000, bank), row('2026-12-17', 'expense', 77000, bank)];
  /** 7 月到 11 月，每個月有剩；b 是匯進來的，m 是自己記的，c 是信用卡明細，o 是一次性的，空白是沒有紀錄。 */
  const kinds = /** @type {Record<string, any>} */ ({ b: bank, m: {}, c: { ledger: 'card' }, o: { oneOff: true } });
  const past = (/** @type {string} */ from) => [...from].flatMap((kind, i) => kind === ' ' ? [] : [row(`2026-${String(7 + i).padStart(2, '0')}-05`, 'income', 77000, kinds[kind]), row(`2026-${String(7 + i).padStart(2, '0')}-07`, 'expense', 57000, kinds[kind])]);
  for (const [why, transactions, want] of /** @type {[string, any[], string[]][]} */ ([
    ['每個月都有匯', [...past('bbbbb'), cash], []], ['匯進來了', [...past('bbbbb'), cash, ...arrived], ['12 月支出比收入多 7,700 元']], ['剛用兩個月，都有匯', [...past('   bb'), cash], []], ['漏匯過一個月', [...past('bbbbm'), cash], []],
    ['缺的是別的月份，12 月匯了', [...past('bbbbm'), cash, ...arrived], ['12 月支出比收入多 7,700 元']],
    ['開始記帳以前，只有轉帳和外幣的月份不算', [row('2026-07-07', 'transfer', 700, bank), row('2026-08-07', 'expense', 700, { currency: 'USD' }), ...past('   bb'), cash], []],
    ['半年裡只匯過一半', [...past('bbbmm'), cash], ['12 月支出比收入多 700 元']], ['從來不匯', [...past('mmmmm'), cash], ['12 月支出比收入多 700 元']], ['第一個月，自己記的', [cash], ['12 月支出比收入多 700 元']],
    ['10 月才開始匯：以前是自己記的', [...past('mmmbb'), cash], ['12 月支出比收入多 700 元']], ['10 月才開始匯：以前只有信用卡明細', [...past('cccbb'), cash], ['12 月支出比收入多 700 元']], ['10 月才開始匯：以前只有一次性的', [...past('ooobb'), cash], ['12 月支出比收入多 700 元']],
  ])) {
    assert.deepEqual(flowSays(transactions).map(r => r.title), want, why);
    assert.equal(Boolean(buildMonthlyReview({ ...base, transactions }).months.find(m => m.month === '2026-12')?.lacking?.bank), !want.length, `${why}：消費回顧`);
  }
  // 缺的是信用卡帳單（月初都還沒結帳）：卡費照扣款那天算進現金流，差多少不受影響
  const bills = ['08', '09', '10', '11', '12'].map(month => row(`2026-${month}-03`, 'expense', 700, { ledger: 'card', source: 'stmt', account: '測試卡', stmtRef: `c|2026-${month}-03|700|測試店`, stmtMonth: `2026-${month}`, stmtDue: 700 }));
  const db = { cards: [{ id: 'c', name: '測試卡', issuer: '測試銀行', type: 'credit', statementDay: 5 }], transactions: [...past('bbbbb'), ...arrived, ...bills] };
  const { lacking } = /** @type {any} */ (buildMonthlyReview({ ...base, ...db }).months.find(m => m.month === '2026-12'));
  assert.deepEqual([lacking.cards.length, lacking.bank], [1, false], '前提：只缺信用卡的');
  assert.deepEqual(remind(db).filter(r => r.key.startsWith('cashflow-negative')).map(r => r.title), ['12 月支出比收入多 7,000 元']);
});

test('提醒｜緊急預備金不足（現金撐不到目標月數）', () => {
  assert.ok(hasTitle({
    accounts: [{ id: 'c', type: 'cash', class: '現金', currency: 'TWD', balance: 1000 }],
    transactions: [{ date: prevMonthDay('05'), type: 'expense', amount: 2000 }],
  }, /緊急預備金不足/));
});

test('提醒｜單一個股超過上限（凍結加碼）', () => {
  const db = { settings: { usdTwd: 1, ibConcentrationPct: 5 }, accounts: [], holdings: [{ id: 'h', symbol: 'TSLA', layer: 'stock', currency: 'TWD', quantity: 1, price: 100, source: 'ib' }], transactions: [], subscriptions: [] };
  assert.ok(buildSummary(db).reminders.some(r => /TSLA.*個股上限/.test(r.title)));
});

/**
 * 一份台幣帳本的提醒：持股之外的錢都是現金，淨資產固定 worth 元；沒寫到的上限放到 100%。
 * @param {[string, number, any?][]} held 代號、市值、其他欄位 @param {any} caps @param {number} [worth]
 */
const nearLimit = (held, caps, worth = 100) => buildSummary({
  settings: { usdTwd: 31, ibConcentrationPct: 100, equityCapPct: 100, countryCapPct: 100, chinaCapPct: 100, ...caps }, transactions: [], subscriptions: [],
  accounts: [{ id: 'c', type: 'cash', class: '現金', currency: 'TWD', balance: Number((worth - held.reduce((sum, [, value]) => sum + value, 0)).toFixed(6)) }],
  holdings: held.map(([symbol, price, over], i) => ({ id: `h${i}`, symbol, price, quantity: 1, layer: 'stock', ...over })),
}).reminders;
/** 超過上限的那幾則的標題。 @param {Parameters<typeof nearLimit>} args */
const overTitles = (...args) => nearLimit(...args).filter(r => r.key.startsWith('conc-')).map(r => r.title);

test('提醒｜剛好等於投資上限不算超過：個股、股票總曝險、國家（含 ETF 裡的）、中國自己的上限都一樣，拆成幾筆也一樣', () => {
  for (let cap = 1; cap <= 100; cap++) assert.deepEqual(overTitles([['TSLA', cap]], { ibConcentrationPct: cap }), [], `剛好 ${cap}%`);
  assert.deepEqual(overTitles([['TSLA', 1.1], ['TSLA', 3.2], ['TSLA', 0.7]], { ibConcentrationPct: 5 }), []);
  assert.deepEqual(overTitles([['CSPX', 20.9], ['VWRA', 33.3], ['SMH', 35.8]], { equityCapPct: 90 }), []);
  assert.deepEqual(overTitles([['EIMI', 50], ['2330', 1.65]], { countryCapPct: 15 }), [], 'EIMI 裡的台灣 13.35 元，加直接持有的 1.65 元');
  assert.deepEqual(overTitles([['EIMI', 10], ['BABA', 5.11]], { chinaCapPct: 7 }), [], 'EIMI 裡的中國 1.89 元，加直接持有的 5.11 元');
  assert.deepEqual(overTitles([['TSLA', 500_000.06]], { ibConcentrationPct: 5.0000006 }, 10_000_000), [], '上限與實際都是 5.0000006%');
});

test('提醒｜只超過投資上限一點點、印出來是同一個數字時寫「剛超過」；印一位會比上限小就多印幾位；其他照舊', () => {
  const tsla = (/** @type {number} */ value, /** @type {number} */ cap, worth = 100) => overTitles([['TSLA', value]], { ibConcentrationPct: cap }, worth).join();
  assert.equal(tsla(5.04, 5), 'TSLA 5.0%（剛超過個股上限 5%，凍結加碼）');
  assert.equal(tsla(5.04, 5.03), 'TSLA 5.04%（超過個股上限 5.03%，凍結加碼）', '不可以寫成 5.0% 超過 5.03%');
  assert.equal(tsla(5.07, 5), 'TSLA 5.1%（超過個股上限 5%，凍結加碼）', '看得出差別的，照舊');
  assert.equal(tsla(500_000.01, 5, 10_000_000), 'TSLA 5.0%（剛超過個股上限 5%，凍結加碼）', '一千萬裡多一分錢也是超過');
  assert.equal(tsla(0.01, 0, 10_000_000), 'TSLA 0.0%（剛超過個股上限 0%，凍結加碼）', '上限 0：一分錢也算');
  assert.deepEqual(overTitles([['CSPX', 90.04]], { equityCapPct: 90 }), ['股票總曝險 90.0%（剛超過上限 90%，凍結加碼）']);
  assert.deepEqual(overTitles([['2330', 15.04]], { countryCapPct: 15 }), ['台灣 15.0%（剛超過國家上限 15%，凍結加碼）']);
  assert.deepEqual(overTitles([['BABA', 7.04]], { chinaCapPct: 7.03 }), ['中國 7.04%（超過國家上限 7.03%，凍結加碼）']);
});

test('提醒｜超過投資上限的那幾則：都是警告、歸在投資，也說得出該怎麼做', () => {
  const said = nearLimit([['TSLA', 20], ['2330', 20], ['CSPX', 55, { layer: 'core' }]], { ibConcentrationPct: 5, equityCapPct: 90, countryCapPct: 15 }).filter(r => r.key.startsWith('conc-'));
  assert.deepEqual(said.map(r => [r.key, r.level, r.module]).sort(), ['conc-country-台灣', 'conc-equity-total', 'conc-stock-2330', 'conc-stock-TSLA'].map(key => [key, 'warn', '投資']));
  for (const { key, detail } of said) assert.match(detail, /軟上限/, key);
});

test('提醒｜放空的比買進的多、持股總額是負的：單獨超過上限的那一家、還沒選國家的，照樣提醒', () => {
  const held = /** @type {[string, number, any?][]} */ ([['TSLA', 20], ['ZZA', 3], ['QQQM', -30, { price: 30, quantity: -1 }]]);
  assert.deepEqual(nearLimit(held, { ibConcentrationPct: 5 }).map(r => [r.key, r.title]).filter(([key]) => /^conc-|^holding-/.test(key)),
    [['conc-stock-TSLA', 'TSLA 20.0%（超過個股上限 5%，凍結加碼）'], ['holding-no-country', '有 1 檔持股還沒選國家（佔淨資產 3.0%），沒算進國家上限']]);
});

test('提醒｜還沒選國家的持股：合計剛好等於國家與中國上限裡比較小的那個，是通知；多一分錢才是警告', () => {
  const said = (/** @type {number} */ value) => { const r = nearLimit([['ZZA', value - 3], ['ZZB', 3]], { countryCapPct: 15, chinaCapPct: 7 }).find(({ key }) => key === 'holding-no-country'); return [r?.level, r?.module]; };
  assert.deepEqual([said(7), said(7.01)], [['info', '投資'], ['warn', '投資']]);
});

test('提醒｜IB 融資槓桿超上限', () => {
  const db = { settings: { usdTwd: 1, ib: { lastEquity: { stock: 100, cash: -60 } }, levCapPct: 1.3, ibMaintenancePct: 25 }, accounts: [], holdings: [], transactions: [], subscriptions: [] };
  assert.ok(buildSummary(db).reminders.some(r => /融資槓桿.*超過上限/.test(r.title)));
  const detail = (/** @type {number} */ cash) => buildSummary({ ...db, settings: { ...db.settings, ib: { lastEquity: { stock: 100, cash } } } }).reminders.find(r => r.key === 'ib-leverage')?.detail;
  assert.match(detail(-74), /斷頭距離約 1%（市場再跌這麼多會觸及 IB 強平線，維持率 25%）/);
  assert.match(detail(-76), /。已經低於 IB 強平線（維持率 25%），隨時會被自動強制賣出，請馬上登入 IBKR 確認。借款是/);
  assert.doesNotMatch(detail(-76), /再跌/, '已經低於強平線：不可以寫成「約 0%，再跌這麼多會觸及」');
});

test('提醒｜融資槓桿跟著自己訂的上限：超過就出聲，上限訂得比 1.1 倍低也一樣；沒超過又借得少就不列', () => {
  /** 淨值固定 100，所以借 7 元＝1.07 倍。 @param {number} loan @param {number} [levCapPct] 不給＝還沒設定過 */
  const row = (loan, levCapPct) => buildSummary({ settings: { usdTwd: 1, levCapPct, ib: { lastEquity: { stock: 100 + loan, cash: -loan } } }, accounts: [], holdings: [], transactions: [], subscriptions: [] })
    .reminders.find(r => r.key === 'ib-leverage');
  const over = row(7, 1.05);
  assert.deepEqual([over?.level, over?.title], ['warn', 'IB 融資槓桿 1.07x（超過上限 1.05x，停借新錢）']);
  assert.match(over.detail, /直到回到 1\.05x 內/);
  assert.equal(row(5, 1.05), undefined, '剛好等於上限不算超過');
  assert.equal(row(9), undefined, '沒超過上限、又不到 1.1 倍：不列');
  assert.equal(row(10)?.level, 'info', '1.1 倍起列出來，但不是警告');
  assert.equal(row(1, 1)?.level, 'warn', '上限訂成 1 倍＝一塊錢都不想借');
  assert.equal(row(0, 1), undefined, '沒有借款就沒有這則');
});

test('提醒｜融資倍數、斷頭距離剛好在門檻上的，照那個分數判斷，帳戶放大縮小都一樣：剛好 1.1 倍要列、剛好等於上限不警告、剛好 40% 不是危險、剛好在強平線上的說已經低於', () => {
  const USD = 31.17, KS = [3, 5, 6, 10, 11, 12, 20, 22, 44, 53], six = (/** @type {number} */ n) => Number(n.toFixed(6));
  /** 股票、借款各幾美元 → 提醒的等級、倍數、斷頭距離、有沒有說已經低於強平線。 @param {number} stock @param {number} loan */
  const at = (stock, loan) => {
    const s = buildSummary({ settings: { usdTwd: USD, levCapPct: 1.3, ibMaintenancePct: 25, ib: { lastEquity: { stock, cash: -loan } } }, accounts: [], holdings: [], transactions: [], subscriptions: [] }), said = s.reminders.find(r => r.key === 'ib-leverage');
    return { level: said?.level, lev: s.ib.leverage, far: s.ib.mcDist, below: /已經低於 IB 強平線/.test(said?.detail ?? '') };
  };
  const times = (/** @type {number} */ stock, /** @type {number} */ loan) => stock / six(stock - loan), far = (/** @type {number} */ stock, /** @type {number} */ loan) => Math.max(0, 1 - loan / (.75 * stock)) * 100;
  for (const [why, a, b, cent, want, next, slips] of /** @type {[string, number, number, number, Record<string, any>, Record<string, any>, (stock: number, loan: number) => boolean][]} */ ([
    ['1.1 倍', 11, 1, -.01, { level: 'info', lev: 1.1 }, { level: undefined }, (s, l) => times(s, l) < 1.1],
    ['剛好等於上限', 13, 3, .01, { level: 'info', lev: 1.3 }, { level: 'warn' }, (s, l) => times(s, l) > 1.3],
    ['40%', 20, 9, .01, { level: 'warn', far: 40 }, { level: 'danger' }, (s, l) => far(s, l) < 40],
    ['在強平線上', 4, 3, -.01, { level: 'danger', far: 0, below: true }, { below: false }, (s, l) => far(s, l) > 0],
  ])) {
    assert.ok(KS.some(k => slips(six(a * k * USD), six(b * k * USD))), `前提：直接除，這幾組裡有說錯的（${why}）`);
    const pick = (/** @type {ReturnType<typeof at>} */ got, /** @type {Record<string, any>} */ like) => Object.fromEntries(Object.keys(like).map(key => [key, /** @type {any} */ (got)[key]]));
    for (const k of KS) {
      assert.deepEqual(pick(at(a * k, b * k), want), want, `${why} × ${k}`);
      assert.deepEqual(pick(at(a * k, b * k + cent), next), next, `${why} × ${k}，借款${cent > 0 ? '多' : '少'}一分`);
    }
  }
});

test('提醒｜融資槓桿只超過上限一點點、印出來是同一個數字時，寫「剛超過上限」', () => {
  /** 淨值固定 100，所以借 30 元剛好是預設上限 1.3 倍。 @param {number} loan */
  const title = (loan) => buildSummary({ settings: { usdTwd: 1, ib: { lastEquity: { stock: 100 + loan, cash: -loan } } }, accounts: [], holdings: [], transactions: [], subscriptions: [] })
    .reminders.find(r => r.key === 'ib-leverage')?.title;
  assert.equal(title(30.4), 'IB 融資槓桿 1.30x（剛超過上限 1.3x，停借新錢）', '實際 1.304 倍');
  assert.equal(title(31), 'IB 融資槓桿 1.31x（超過上限 1.3x，停借新錢）', '兩個數字看得出差別的，照舊');
  assert.equal(title(29.99), 'IB 融資槓桿 1.30x（借款 30 元）', '印出來一樣、實際沒超過：不可以寫成超過');
});

test('提醒｜斷頭距離不到 40%：借很少、也沒超過上限，照樣列成危險；剛好 40% 不算', () => {
  /** @param {number} stock @param {number} loan @param {number} maint 維持率（%） */
  const row = (stock, loan, maint) => buildSummary({ settings: { usdTwd: 1, ibMaintenancePct: maint, ib: { lastEquity: { stock, cash: -loan } } }, accounts: [], holdings: [], transactions: [], subscriptions: [] })
    .reminders.find(r => r.key === 'ib-leverage');
  const near = row(107, 7, 90);
  assert.deepEqual([near?.level, near?.title], ['danger', 'IB 融資槓桿 1.07x（借款 7 元）']);
  assert.match(near.detail, /斷頭距離約 35%/);
  assert.equal(row(107, 7, 89), undefined, '40.53%：不算危險，又借得少，就不列');
  assert.equal(row(100, 6, 90), undefined, '剛好 40%：一樣不列');
  assert.equal(row(100, 12, 80)?.level, 'info', '1.1 倍以上、剛好 40%：列出來，但不是危險');
  assert.equal(row(100, 12.1, 80)?.level, 'danger', '39.5%');
  assert.deepEqual([row(100, 45, 25)?.level, row(100, 50, 25)?.level], ['warn', 'danger'], '超過上限：剛好 40% 是警告，33% 是危險');
});

test('提醒｜匯率進入分批區（高/低各一）', () => {
  assert.ok(hasTitle({ settings: { usdTwd: 33, fxHigh: 32, fxLow: 28 } }, /美元\/台幣.*已達/));
  assert.ok(hasTitle({ settings: { usdTwd: 27, fxHigh: 32, fxLow: 28 } }, /美元\/台幣.*已到 28 以下/));
});

test('提醒｜正常狀態（現金充足、無投資、平衡）→ 不亂報', () => {
  const rs = remind({ accounts: [{ id: 'c', type: 'cash', class: '現金', currency: 'TWD', balance: 5_000_000 }] });
  assert.ok(!rs.some(r => /緊急預備金|支出比收入多|槓桿/.test(r.title)), '不該有緊急/現金流/槓桿提醒');
});

test('computeLeverage｜斷頭距離：借款越多、距離越近', () => {
  const mk = (cash) => computeLeverage({ settings: { usdTwd: 1, ib: { lastEquity: { stock: 100, cash } }, ibMaintenancePct: 25 }, holdings: [], accounts: [] });
  const light = mk(-30), heavy = mk(-60);
  assert.ok(heavy.mcDist < light.mcDist, '借更多→斷頭距離更近');
  assert.ok(light.mcDist > 0 && light.mcDist <= 100);
});

test('computeLeverage｜淨值≤0（跌破本金）→ leverage=Infinity、mcDist=0（前端須同步顯示危險）', () => {
  const db = { settings: { usdTwd: 1, ib: { lastEquity: { stock: 100, cash: -150 } }, ibMaintenancePct: 25 }, holdings: [], accounts: [] };
  const lev = computeLeverage(db);
  assert.equal(lev.leverage, Infinity, '有借款且淨值≤0 不可算成有限值（更不可是 1）');
  assert.equal(lev.hasLoan, true);
  assert.equal(lev.mcDist, 0, '已在強平線上');
});

test('computeLeverage｜無融資時 leverage=1、hasLoan=false', () => {
  const lev = computeLeverage({ settings: { usdTwd: 1, ib: { lastEquity: { stock: 100, cash: 50 } } }, holdings: [], accounts: [] });
  assert.equal(lev.leverage, 1);
  assert.equal(lev.hasLoan, false);
  assert.ok(!(lev.loan > 0), '無融資時借款不為正');
});

test('computeLeverage｜無 lastEquity 時自算（source:ib 持倉 ÷ 淨值）', () => {
  const db = {
    settings: { usdTwd: 1, ibMaintenancePct: 25 },
    holdings: [{ symbol: 'CSPX', currency: 'TWD', quantity: 1, price: 100, source: 'ib' }],
    accounts: [{ id: 'x', ibCashCur: 'TWD', currency: 'TWD', balance: -50 }],
  };
  const lev = computeLeverage(db);
  assert.equal(lev.hasLoan, true);
  assert.equal(lev.loan, 50);
  assert.ok(Math.abs(lev.leverage - 2) < 1e-9, '100 ÷ (100−50) = 2');
});

test('computeIb｜權重加總 100%、依市值排序', () => {
  const ib = computeIb({ settings: { usdTwd: 1 }, holdings: [{ symbol: 'A', currency: 'TWD', quantity: 1, price: 40 }, { symbol: 'B', currency: 'TWD', quantity: 1, price: 60 }] });
  assert.equal(ib.positions[0].symbol, 'B');   // 市值大的在前
  assert.equal(Math.round(ib.positions.reduce((s, p) => s + p.weight, 0)), 100);
});

test('computeAssets｜多幣別換算台幣（USD/GBP）', () => {
  const r = computeAssets({
    settings: { usdTwd: 30, fxTwd: { GBP: 40 } },
    accounts: [
      { id: 'a', type: 'cash', class: '現金', currency: 'USD', balance: 10 },
      { id: 'b', type: 'cash', class: '現金', currency: 'GBP', balance: 10 },
    ],
    holdings: [],
  });
  assert.equal(r.assets, 700);   // 10×30 + 10×40
  assert.equal(r.netWorth, 700);
});

test('computeAssets｜負餘額帳戶算負債', () => {
  const r = computeAssets({ settings: { usdTwd: 32 }, accounts: [{ id: 'a', type: 'cash', class: '現金', currency: 'TWD', balance: 1000 }, { id: 'b', currency: 'TWD', balance: -400 }], holdings: [] });
  assert.equal(r.liabilities, 400);
  assert.equal(r.netWorth, 600);
});

test('computeAssets｜沒填資產類別的照種類歸：存款與沒有種類的算現金，房產算房產，投資、保單、別的都算其他；負債與負餘額哪一類都不算，合計不變', () => {
  const accounts = [['cash', 100], [undefined, 20], ['property', 3000], ['investment', 400], ['insurance-cv', 50], ['other', 6], ['mortgage', 700], ['creditcard', -9], ['cash', -10], ['property', -11]]
    .map(([type, balance], i) => ({ id: `a${i}`, name: `第${i}個`, type, currency: 'TWD', balance }));
  const sum = (each) => { const r = computeAssets({ settings: { usdTwd: 32 }, accounts: accounts.map(a => ({ ...a, ...each })), holdings: [] }); return { ...r, total: [r.assets, r.liabilities, r.netWorth] }; };
  const r = sum({});
  assert.deepEqual({ ...r.byClass }, { 現金: 120, 房產: 3000, 其他: 456 });
  assert.deepEqual(r.parts.map(part => [part.cls, part.value]), [['現金', 100], ['現金', 20], ['房產', 3000], ['其他', 400], ['其他', 50], ['其他', 6]], '逐項跟每一類的合計是同一個名字');
  assert.deepEqual(r.total, [3576, 730, 2846]);
  assert.deepEqual(sum({ class: '收藏' }).total, r.total, '類別怎麼寫，總資產、總負債、淨資產都一樣');
});

test('computeAssets｜給別處再分類的帳戶清單，只有算進資產、還有錢的：0 元、沒有餘額、負債、變成欠款、換不了匯率的都不在裡面；類別和種類照原本存的給', () => {
  const left = [{ type: 'cash', class: '黃金存摺', balance: 0 }, { type: 'cash', class: '定存' }, { type: 'loan', class: '定存', balance: 500 }, { type: 'cash', class: '定存', balance: -5 }, { type: 'cash', class: '定存', currency: 'EUR', balance: 1000 }];
  const counted = [{ type: 'cash', class: ' 定存 ', balance: 100 }, { balance: 20 }, { type: 'property', class: '', currency: 'USD', balance: 1 }];
  const r = computeAssets({ settings: { usdTwd: 32 }, accounts: [...left, ...counted].map((each, i) => ({ id: `a${i}`, name: `第${i}個`, ...each })), holdings: [] });
  assert.deepEqual(r.accounts, [{ class: ' 定存 ', type: 'cash', value: 100 }, { class: undefined, type: undefined, value: 20 }, { class: '', type: 'property', value: 32 }]);
  assert.equal(r.assets, 152, '加起來就是總資產');
});

test('提醒｜銀行帳戶沒填資產類別：八萬現金再加兩萬，現金就是十萬、占 100%、裡面兩筆，不會多一類，也不會說偏離目標', () => {
  const book = (own) => buildSummary({ ...base, assetTargets: [{ class: '現金', targetPct: 100 }], accounts: [
    { id: 'a', name: '甲銀行', type: 'cash', class: '現金', currency: 'TWD', balance: 80_000 }, { id: 'b', name: '乙銀行', type: 'cash', currency: 'TWD', balance: 20_000, ...own }] });
  const drift = (s) => s.reminders.filter(r => r.key.startsWith('alloc-drift-')).map(r => r.title);
  for (const blank of [{}, { class: null }, { class: '' }, { class: '  ' }, { class: '\u3000' }]) {
    const s = book(blank), said = JSON.stringify(blank);
    assert.deepEqual(s.allocation.rows, [{ class: '現金', value: 100_000, actualPct: 100, targetPct: 100, diff: 0, inside: [['甲銀行', 80_000], ['乙銀行', 20_000]] }], said);
    assert.deepEqual([drift(s), s.assets, s.netWorth], [[], 100_000, 100_000], said);
  }
  for (const own of ['cash', '定存', '美元']) assert.deepEqual(drift(book({ class: own })), [], `自己打「${own}」的存款也是現金`);
  assert.deepEqual(drift(book({ class: '黃金' })), ['現金 偏離目標 -20.0%', '黃金 偏離目標 +20.0%'], '打的是五類之一就照它：真的偏離，照樣提醒');
});

test('提醒｜一個配置目標都沒設、或還沒有資產，就沒有東西可以比，不說「偏離目標」；設了一類，每一類都照樣比', () => {
  const cash = { id: 'a', name: '甲銀行', type: 'cash', class: '現金', currency: 'TWD', balance: 80_000 }, home = { id: 'b', name: '自住', type: 'property', class: '房產', currency: 'TWD', balance: 20_000 };
  const drift = (assetTargets, accounts = [cash, home]) => buildSummary({ ...base, assetTargets, accounts })
    .reminders.filter(r => r.key.startsWith('alloc-drift-')).map(r => r.title);
  for (const none of [undefined, [], [{ class: '現金', targetPct: 0 }], [{ class: '現金', targetPct: null }, { class: '房產' }]]) assert.deepEqual(drift(none), [], String(JSON.stringify(none)));
  assert.deepEqual(drift([{ class: '現金', targetPct: 70 }]), ['現金 偏離目標 +10.0%', '房產 偏離目標 +20.0%']);
  for (const none of [[], [{ ...cash, balance: 0 }], [{ ...home, type: 'mortgage' }]]) assert.deepEqual(drift([{ class: '現金', targetPct: 70 }], none), [], '資產配置頁這時寫「還沒有資產可以比」');
  assert.deepEqual(drift([{ class: '現金', targetPct: 70 }], [cash]), ['現金 偏離目標 +30.0%']);
});

test('提醒｜銀行帳戶改成房產、類別也跟著換之後：現金 100 萬、房產 400 萬，配置 20% 和 80%，總資產還是 500 萬，沒有偏離', () => {
  const book = (moved) => buildSummary({ ...base, assetTargets: [{ class: '現金', targetPct: 20 }, { class: '房產', targetPct: 80 }], accounts: [
    { id: 'a', name: '甲銀行', type: 'cash', class: '現金', currency: 'TWD', balance: 1_000_000 }, { id: 'b', name: '自住', currency: 'TWD', balance: 4_000_000, ...moved }] });
  const seen = (s) => [s.allocation.rows.map(row => [row.class, row.value, row.actualPct]), s.assets, s.reminders.filter(r => r.key.startsWith('alloc-drift-')).length];
  assert.deepEqual(seen(book({ type: 'cash', class: '現金' })), [[['現金', 5_000_000, 100], ['房產', 0, 0]], 5_000_000, 2], '改之前：兩類都偏離');
  assert.deepEqual(seen(book({ type: 'property', class: '房產' })), [[['房產', 4_000_000, 80], ['現金', 1_000_000, 20]], 5_000_000, 0]);
});

test('自己打的類別有設目標、或是別的資產，資產配置頁照原字自成一類，前後的空白也留著；同名的舊目標不合併、不刪，差多少照樣列出來；算的時候不改帳本', () => {
  const db = { ...base, assetTargets: [{ class: 'cash', targetPct: 30 }, { class: ' 收藏 ', targetPct: 70 }], accounts: [
    { id: 'a', name: '自己打的', type: 'cash', class: 'cash', balance: 100 }, { id: 'b', name: '沒填的', type: 'cash', balance: 200 },
    { id: 'c', name: '花瓶', type: 'other', class: ' 收藏 ', balance: 300 }, { id: 'd', name: '畫', type: 'other', class: '收藏', balance: 400 }] };
  const kept = structuredClone(db), rows = (book) => buildSummary(book).allocation.rows.map(row => [row.class, row.value, row.targetPct, Math.round(row.diff), ...row.inside.map(([name]) => name)]);
  assert.deepEqual(rows(db), [['收藏', 400, 0, 40, '畫'], [' 收藏 ', 300, 70, -40, '花瓶'], ['現金', 200, 0, 20, '沒填的'], ['cash', 100, 30, -20, '自己打的']]);
  assert.deepEqual(rows({ ...db, accounts: [db.accounts[1]], assetTargets: [{ class: 'cash', targetPct: 100 }] }), [['現金', 200, 0, 100, '沒填的'], ['cash', 0, 100, -100]], '目標當初訂在 cash 上：留著給本人自己改');
  assert.deepEqual(db, kept);
});

test('自審｜持股缺 currency 預設台幣、不被當美元灌 32 倍', () => {
  const usd = computeAssets({ settings: { usdTwd: 32 }, accounts: [], holdings: [{ symbol: 'CSPX', currency: 'USD', quantity: 1, price: 500 }] });
  assert.equal(usd.assets, 16000, '有標 USD → ×32');
  const noCur = computeAssets({ settings: { usdTwd: 32 }, accounts: [], holdings: [{ symbol: '0050', quantity: 1000, price: 180 }] });
  assert.equal(noCur.assets, 180000, '缺 currency → 台幣（非 5,760,000）');
});

test('自審｜緊急預備金：填了「現金」的與沒填資產類別的存款都要算', () => {
  const db = {
    settings: { usdTwd: 32 },
    accounts: [{ type: 'cash', class: '現金', currency: 'TWD', balance: 120000 }, { type: 'cash', currency: 'TWD', balance: 900000 }],
    holdings: [], subscriptions: [], transactions: [{ date: prevMonthDay('05'), type: 'expense', amount: 30000 }],
  };
  assert.ok(!buildSummary(db).reminders.some((x) => /緊急預備金/.test(x.title)), '總現金 102 萬≈34 個月，不該誤報不足');
});

test('自審｜沒有日期的交易不算進當月現金流', () => {
  const db = { settings: { usdTwd: 32 }, accounts: [], holdings: [], subscriptions: [], transactions: [{ type: 'expense', amount: 9999 }] };
  assert.equal(buildSummary(db).cashflow.expense, 0, '缺日期的支出不歸入當月');
});

test('自主體檢 Q2｜保險/訂閱繳費日已過未更新 → 出「已過期」提醒（不再無聲消失）', async () => {
  const { buildSummary } = await import('../lib/derive.js');
  const iso = (delta) => { const d = new Date(); d.setDate(d.getDate() + delta); return d.toISOString().slice(0, 10); };
  const db = /** @type {any} */ ({ settings: {},
    insurance: [{ id: 'p1', policyName: '壽險A', nextPayment: iso(-3), premium: 1000, premiumCycle: 'yearly' }],
    subscriptions: [{ id: 's1', name: 'Netflix', cycle: 'monthly', amount: 390, nextCharge: iso(-2), status: 'active' }] });
  const r = buildSummary(db).reminders;
  const ins = r.find(x => x.title.includes('壽險A') && x.title.includes('已過'));
  assert.ok(ins, '保險過期要出提醒');
  assert.equal(ins.level, 'danger');
  const sub = r.find(x => x.title.includes('Netflix') && x.title.includes('已過'));
  assert.ok(sub, '訂閱過期要出提醒');
  assert.equal(sub.level, 'warn');
  // 過期很久也不可以安靜下來：愈久沒處理，愈該看得到
  const old = /** @type {any} */ ({ settings: {},
    insurance: [{ id: 'p2', policyName: '壽險B', nextPayment: iso(-100), premium: 1, premiumCycle: 'yearly' }],
    subscriptions: [{ id: 's2', name: '舊訂閱', cycle: 'monthly', amount: 270, nextCharge: iso(-100), status: 'active' }] });
  for (const name of ['壽險B', '舊訂閱']) assert.ok(buildSummary(old).reminders.some(x => x.title.includes(name) && x.title.includes('已過')), name);
});

test('自主體檢 Q4｜停用當月攤提用該月實際天數：2/28 滿月停用＝算滿月（不再打 93 折）', async () => {
  const { subCostForMonth } = await import('../lib/derive.js');
  const sub = { cycle: 'yearly', amount: 1200, since: '2020-01', status: 'active' };   // 年繳 1200 → 月攤 100
  // 2/28（二月最後一天）停用 → 滿月 100（舊寫死 30 天會算成 28/30≈93.3）
  assert.equal(subCostForMonth({ ...sub, endsOn: '2027-02-28' }, '2027-02'), 100, '滿月停用＝算滿額');
  assert.equal(subCostForMonth({ ...sub, endsOn: '2028-02-29' }, '2028-02'), 100, '閏年 2/29 滿月也算滿額');
  // 1/30（31 天的一月，少用最後一天）→ 30/31，略少於滿月（舊寫死 30 會誤算成滿月 100）
  const jan = subCostForMonth({ ...sub, endsOn: '2027-01-30' }, '2027-01');
  assert.ok(jan > 96 && jan < 100, `1/30 應為 30/31≈96.8，實得 ${jan}`);
  // 月中停用照常按比例
  assert.equal(subCostForMonth({ ...sub, endsOn: '2027-04-15' }, '2027-04'), 50, '4/15＝15/30 滿月半額');
});

// ---------- D2：提醒穩定鑰匙（每日洞察引擎差異引擎的地基）----------
// 一組會觸發多條「日期無關」提醒的狀態（免受測試當天日期影響）：股票超上限＋股票總曝險超上限＋
// 融資槓桿＋匯率高。key 必須穩定、含實體識別、同次互異，且**不隨標題金額變動**。
const keyDb = (over = {}) => ({
  settings: { usdTwd: 33, fxHigh: 32, fxLow: 28, ibConcentrationPct: 5, equityCapPct: 90, ibMaintenancePct: 25, ib: { lastEquity: { stock: 100, cash: -60 } }, ...over },
  accounts: [], transactions: [], subscriptions: [],
  holdings: [{ id: 'h', symbol: 'TSLA', layer: 'stock', currency: 'USD', quantity: 1, price: over.price || 100, source: 'ib' }],   // 跟報表的股票總額一樣是 100 美元：少了就是股價大跌，淨值會變負
});

test('D2 提醒 key｜每條都有非空字串 key，同一次計算內互異', () => {
  const rs = buildSummary(keyDb()).reminders;
  assert.ok(rs.length >= 3, '這組狀態要觸發多條提醒');
  for (const r of rs) assert.ok(typeof r.key === 'string' && r.key.length > 0, `每條提醒要有 key（${r.title}）`);
  const keys = rs.map(r => r.key);
  assert.equal(new Set(keys).size, keys.length, '同一次計算內 key 不可重複');
});

test('D2 提醒 key｜同狀態兩次計算 → key 集合完全相同（穩定、不漂移）', () => {
  const a = buildSummary(keyDb()).reminders.map(r => r.key).sort();
  const b = buildSummary(keyDb()).reminders.map(r => r.key).sort();
  assert.deepEqual(a, b, '同一份資料算兩次，key 必須一致');
  assert.ok(a.includes('conc-stock-TSLA'), 'key 含實體識別（個股用 symbol）');
  assert.ok(a.includes('fx-usd-high') && a.includes('ib-leverage'), '規則代號 key 就位');
});

test('D2 提醒 key｜不隨標題數字變動：同一底層狀況（匯率不同但都達區間）key 相同', () => {
  const k1 = buildSummary(keyDb({ usdTwd: 33 })).reminders.find(r => r.key === 'fx-usd-high');
  const k2 = buildSummary(keyDb({ usdTwd: 40 })).reminders.find(r => r.key === 'fx-usd-high');
  assert.ok(k1 && k2, '兩種匯率（都 ≥ fxHigh）都應觸發分批換匯提醒');
  assert.notEqual(k1.title, k2.title, '標題含匯率數字，確實不同（33 vs 40）');
  assert.equal(k1.key, k2.key, '但 key 不含數字 → 相同（差異引擎才能判「持續中」而非「新出現」）');
});

test('D2 提醒 key｜per-entity 用穩定 id：兩張卡的繳款提醒 key 各含卡 id', () => {
  // 用「今天」當繳款日 → daysUntilDayOfMonth=0，穩定觸發（不論測試當天幾號）
  const today = new Date();
  const dueDay = today.getDate();
  const db = { settings: {}, accounts: [], holdings: [], transactions: [], subscriptions: [],
    cards: [{ id: 'cardA', type: 'credit', name: '卡A', dueDay }, { id: 'cardB', type: 'credit', name: '卡B', dueDay }] };
  const keys = buildSummary(db).reminders.filter(r => r.module === '卡片').map(r => r.key);
  assert.ok(keys.includes('card-due-cardA') && keys.includes('card-due-cardB'), '每張卡的提醒 key 各含自己的 id');
});

// D2 自審修正：個股集中度按 symbol 彙總（同一檔多筆手動持股）
test('D2 提醒 key｜個股集中度按 symbol 彙總：同一檔多筆手動持股→單一提醒（key 唯一）＋彙總%', () => {
  const db = { settings: { usdTwd: 1, ibConcentrationPct: 5 }, accounts: [], transactions: [], subscriptions: [],
    holdings: [
      { id: 'h1', symbol: 'TSLA', layer: 'stock', currency: 'TWD', quantity: 1, price: 8, source: 'manual' },
      { id: 'h2', symbol: 'TSLA', layer: 'stock', currency: 'TWD', quantity: 1, price: 8, source: 'manual' },
    ] };
  const hits = buildSummary(db).reminders.filter(r => r.key === 'conc-stock-TSLA');
  assert.equal(hits.length, 1, '同 symbol 兩筆只出一則提醒（key 唯一、不撞）');
  assert.match(hits[0].title, /100\.0%/, '兩筆彙總＝100%（非各 50%）');
});

test('守門補洞｜拆單逃避個股上限：TSLA 3%+3%=6%>5% 現在會被抓（per-position 曾各 3% 漏掉）', () => {
  const db = { settings: { usdTwd: 1, ibConcentrationPct: 5 }, transactions: [], subscriptions: [],
    accounts: [{ id: 'c', type: 'cash', class: '現金', currency: 'TWD', balance: 94 }],
    holdings: [
      { id: 'h1', symbol: 'TSLA', layer: 'stock', currency: 'TWD', quantity: 1, price: 3, source: 'manual' },
      { id: 'h2', symbol: 'TSLA', layer: 'stock', currency: 'TWD', quantity: 1, price: 3, source: 'manual' },
    ] };
  // netWorth = 94(現金) + 6(2×TSLA3) = 100；TSLA 合計 6% > 5% → 該抓（生存級守門，拆單不可逃）
  assert.ok(buildSummary(db).reminders.some(r => r.key === 'conc-stock-TSLA' && /6\.0%/.test(r.title)), '拆單合計超標要抓到');
});

test('投資原則同步｜同代號大小寫不同仍合併成一則個股提醒', () => {
  const db = { settings: { usdTwd: 1, ibConcentrationPct: 5 }, transactions: [], subscriptions: [],
    accounts: [{ id: 'c', type: 'cash', class: '現金', currency: 'TWD', balance: 94 }],
    holdings: [
      { id: 'h1', symbol: 'TSLA', layer: 'stock', currency: 'TWD', quantity: 1, price: 3 },
      { id: 'h2', symbol: ' tsla ', layer: 'stock', currency: 'TWD', quantity: 1, price: 3 },
    ] };
  const hits = buildSummary(db).reminders.filter(r => r.key === 'conc-stock-TSLA');
  assert.equal(hits.length, 1);
  assert.match(hits[0].title, /6\.0%/);
});

test('投資原則同步｜上限設為 0 就是零容忍，不被後端改回預設值', () => {
  const baseDb = { settings: { usdTwd: 1, ibConcentrationPct: 0, equityCapPct: 0, countryCapPct: 0 }, transactions: [], subscriptions: [],
    accounts: [{ id: 'c', type: 'cash', class: '現金', currency: 'TWD', balance: 99 }],
    holdings: [{ id: 'h', symbol: '0050', layer: 'stock', currency: 'TWD', quantity: 1, price: 1 }] };
  const keys = buildSummary(baseDb).reminders.map(r => r.key);
  assert.ok(keys.includes('conc-stock-0050'), '單一個股 0% 上限要生效');
  assert.ok(keys.includes('conc-equity-total'), '股票總曝險 0% 上限要生效');
  assert.ok(keys.includes('conc-country-台灣'), '國家 0% 上限要生效');

  const lev = buildSummary({ ...baseDb, settings: { usdTwd: 1, levCapPct: 0, ib: { lastEquity: { stock: 100, cash: -10 } } }, holdings: [] })
    .reminders.find(r => r.key === 'ib-leverage');
  assert.match(lev?.title || '', /超過上限 0x/, '槓桿 0x 上限要生效');
});

test('提醒｜名稱、編號、被保險人存成物件（不是文字）時不拋錯：總覽照樣讀得到，該提醒的一則都不少', () => {
  // 用 JSON.parse 造：備份檔就是這樣讀進來的
  const odd = () => JSON.parse('{"toString":null}');
  const on = (/** @type {number} */ n) => { const d = new Date(); d.setDate(d.getDate() + n); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
  const sub = (/** @type {any} */ over) => ({ id: odd(), name: odd(), amount: 100, cycle: 'monthly', status: 'active', ...over });
  const policy = (/** @type {any} */ over) => ({ id: odd(), policyName: odd(), insured: odd(), premium: 500, premiumCycle: 'yearly', ...over });
  const rs = remind({
    subscriptions: [sub({ nextCharge: on(3) }), sub({ nextCharge: on(-3) }), sub({ status: 'ending', nextCharge: on(4), endsOn: on(4) })],
    cards: [{ id: odd(), name: odd(), type: 'credit', dueDay: new Date().getDate() }],
    insurance: [policy({ nextPayment: on(3), endDate: on(30) }), policy({ nextPayment: on(-3) })],
  });
  assert.deepEqual(rs.filter(r => r.due).map(r => [r.key, r.due.what, r.due.days, r.due.name]).sort(), [
    ['card-due-', 'pay', 0, ''], ['ins-ending-', 'end', 30, ''], ['ins-pay-', 'pay', -3, ''], ['ins-pay-', 'pay', 3, ''],
    ['sub-charge-', 'pay', -3, ''], ['sub-charge-', 'pay', 3, ''], ['sub-ending-', 'end', 4, ''],
  ]);
  assert.match(String(rs.find(r => r.key === 'ins-pay-' && r.due.days === 3)?.detail), /，被保險人 —$/);
  assert.match(String(remind({ insurance: [policy({ nextPayment: on(3), insured: '小森' })] })[0].detail), /，被保險人 小森$/, '填了正常的字，照樣印出來');
});

// D3 自審#1：升級提醒（將至→已過）共用穩定 key（差異引擎才判「持續中」而非「已解除＋新出現」）
test('D3 自審#1｜訂閱/保險「已過」與「將至」共用 {base}-{id}，不用 -overdue- 另一把 key', () => {
  const iso = (delta) => { const d = new Date(); d.setDate(d.getDate() + delta); return d.toISOString().slice(0, 10); };
  const rs = buildSummary({ settings: {}, accounts: [], holdings: [], transactions: [],
    subscriptions: [{ id: 's9', name: 'X', cycle: 'monthly', amount: 100, nextCharge: iso(-2), status: 'active' }],
    insurance: [{ id: 'p9', policyName: 'Y', nextPayment: iso(-2), premium: 100, premiumCycle: 'yearly' }] }).reminders;
  assert.ok(rs.some(r => r.key === 'sub-charge-s9'), '訂閱已過用 sub-charge-{id}');
  assert.ok(rs.some(r => r.key === 'ins-pay-p9'), '保險已過用 ins-pay-{id}');
  assert.ok(!rs.some(r => /-overdue-/.test(r.key)), '不再有 -overdue- 分裂 key');
  // 指路要用側邊選單上的頁名
  assert.match(String(rs.find(r => r.key === 'sub-charge-s9')?.detail), /到「訂閱追蹤」頁/);
  assert.match(String(rs.find(r => r.key === 'ins-pay-p9')?.detail), /到「保險追蹤」頁/);
});
