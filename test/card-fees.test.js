// 帳單費用點名（功能候選 6-6）：判準（lib/card-fees.js）、匯入回應帶出的 fees、卡片頁與匯入完成窗的呈現層。
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { feeKindOf, txFeeKind, summarizeCardFees, feesInImport } from '../lib/card-fees.js';
import { cardFeesPanelHtml, importFeesHtml, previewFeeTagHtml, CARD_FEES_INFO, FEE_LIST_LIMIT } from '../public/modules/card-fees-view.js';

// lib/store.js 只在第一次載入時讀 STORE_FILE，所以整檔在這裡設一次；會載到它的模組一律在題目裡動態 import。
const storeDir = fs.mkdtempSync(join(tmpdir(), 'card-fees-'));
process.env.STORE_FILE = join(storeDir, 'synthetic.db');
after(() => fs.rmSync(storeDir, { recursive: true, force: true }));

const esc = (v) => String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const money = (v) => `${Number(v) < 0 ? '−' : ''}${Math.abs(Number(v)).toLocaleString('en-US')} 元`;
const fmt = { esc, money };

/** 卡片帳本的一筆（stmtRef＝卡id|消費日|金額|原文，與匯入端同格式） */
const cardTx = (date, desc, amount, extra = {}) => ({
  id: `t-${date}-${desc}`, date, amount, type: 'expense', ledger: 'card', source: 'stmt',
  account: '台新', note: desc, stmtRef: `c1|${date}|${amount}|${desc}`, ...extra,
});

test('判準：這些寫法認得出種類（沒有量過各家銀行的實際寫法）', () => {
  const cases = [
    ['循環信用利息', 'interest'],
    ['循環利息', 'interest'],
    ['循環息', 'interest'],
    ['分期利息', 'otherInterest'],   // 分期利息照契約逐期收、準時繳清也不會消失（Fable 裁示，PR #777）
    ['帳單分期利息', 'otherInterest'],
    ['預借現金利息', 'otherInterest'],
    ['利息', 'otherInterest'],       // 只寫「利息」分不出是哪一種：往安靜那一邊錯
    ['違約金', 'late'],
    ['滯納金', 'late'],
    ['逾期手續費', 'late'],
    ['國外交易服務費(簽帳16,633 )', 'foreign'],
    ['國外交易服務費-1288.00', 'foreign'],
    ['國外交易服務費（-1,288）', 'foreign'],
    ['海外交易手續費', 'foreign'],
    ['外幣交易手續費', 'foreign'],
    ['年費', 'annual'],
    ['正卡年費', 'annual'],
    ['預借現金手續費', 'other'],
    ['掛失手續費', 'other'],
  ];
  for (const [desc, kind] of cases) assert.equal(feeKindOf(desc), kind, desc);
});

test('判準：一般消費與「免年費」這類權益字樣不算費用（正數或沒給金額時）', () => {
  for (const desc of ['星巴克', '全家便利商店', '預借現金', '免年費', '首年免年費', '年費優惠', '', null, undefined, 42]) {
    assert.equal(feeKindOf(desc), null, String(desc));
  }
  for (const desc of ['免年費', '首年免年費', '年費優惠']) assert.equal(feeKindOf(desc, 1800), null, `${desc} 正數`);
  assert.equal(feeKindOf('星巴克', -150), null, '負數的一般退款不是費用');
  assert.equal(feeKindOf('首年免', -500), null, '負數、只有排除字樣沒有費用字樣＝不是費用');
});

test('判準：負數的列（銀行退回）不套「免年費」排除規則，照年費算', () => {
  for (const desc of ['減免年費', '豁免年費', '首年免年費', '年費優惠減免']) assert.equal(feeKindOf(desc, -1800), 'annual', desc);
  assert.equal(feeKindOf('減免年費', '-1800'), 'annual', '金額是字串也照數值看');
});

test('判準：「循環」後面要緊接利息或息才算循環利息', () => {
  assert.equal(feeKindOf('循環轉分期利息'), 'otherInterest', '「循環」與「利息」沒有緊接');
  assert.equal(feeKindOf('分期手續費'), 'other');
  assert.equal(feeKindOf('分期零利率'), null);
});

test('判準：違約金優先於手續費（逾期手續費不是「其他手續費」）', () => {
  assert.equal(feeKindOf('逾期手續費'), 'late');
});

test('交易：只看卡片帳本，且以帳單原文為準（改過顯示名也抓得到）', () => {
  // 使用者把顯示名改成「機票手續費」：原文仍是國外交易服務費
  assert.equal(txFeeKind(cardTx('2026-11-03', '國外交易服務費-1288.00', 19, { note: '機票的' })), 'foreign');
  // 現金流帳本裡的「利息」是收入，不是卡費
  assert.equal(txFeeKind({ date: '2026-11-03', amount: 30, ledger: 'cashflow', note: '活存利息' }), null);
  assert.equal(txFeeKind({ date: '2026-11-03', amount: 30, note: '活存利息' }), null);
  // 讀不到原文（手動記的卡帳）才退回顯示名
  assert.equal(txFeeKind({ date: '2026-11-03', amount: 300, ledger: 'card', note: '違約金' }), 'late');
  assert.equal(txFeeKind(null), null);
});

test('交易：沒有帳本記號的舊帳單列也算卡片帳本；手動記的、現金流的不算', () => {
  const old = cardTx('2026-12-01', '年費', 1800);
  delete old.ledger;
  assert.equal(txFeeKind(old), 'annual');
  assert.equal(summarizeCardFees([old], '2026-12-14').total, 1800);
  assert.equal(txFeeKind({ ...old, source: 'manual' }), null);
  assert.equal(txFeeKind({ ...old, ledger: 'cashflow' }), null);
});

test('文字欄存成物件：費用照樣點名與加總，讀不出來的那一格留空，不可整塊拋錯', () => {
  const bomb = JSON.parse('{"toString":null}');   // 經 API 或備份存得進來；直接轉字串會拋錯
  for (const field of ['account', 'note', 'id', 'stmtRef']) {
    const s = summarizeCardFees([cardTx('2026-12-01', '年費', 1800, { [field]: bomb })], '2026-12-14');
    assert.equal(s.total, 1800, field);
  }
  // 種類名是「循環利息」、原文是「循環信用利息」：說明讀不出來時退回的是原文，不是種類名
  for (const [field, key, want] of [['account', 'card', ''], ['id', 'id', ''], ['note', 'name', '循環信用利息']]) {
    assert.equal(summarizeCardFees([cardTx('2026-12-01', '循環信用利息', 120, { [field]: bomb })], '2026-12-14').items[0][key], want, field);
  }
  for (const extra of [{}, { bankBatch: 'bk1' }]) assert.equal(txFeeKind(cardTx('2026-12-01', '年費', 1800, { note: bomb, stmtRef: '', ...extra })), null, '原文與說明都讀不出來＝不是費用');
  assert.equal(feeKindOf(bomb), null);
  const noDate = cardTx('2026-12-01', '年費', 1800, { date: bomb });
  assert.equal(summarizeCardFees([noDate, cardTx('2026-12-02', '年費', 70)], '2026-12-14').total, 70, '日期讀不出來＝不知道在不在 12 個月裡，不算進卡片頁');
  assert.equal(feesInImport([noDate])[0].date, '');
});

test('匯入：卡片名稱存成物件時，含費用的帳單照樣匯得進去，完成窗與明細拿到的卡名是空的，不是那個物件', async () => {
  const { importRowsToDb } = await import('../lib/services/statement-import.js');
  const db = { transactions: [], learnedCategories: {}, settings: {} };
  const r = importRowsToDb(db, { id: 'c1', name: JSON.parse('{"toString":null}'), type: 'credit' },
    [{ date: '2026-11-04', desc: '循環信用利息', amount: 120, category: '其他', stmtRef: 'c1|2026-11-04|120|循環信用利息' }], '2026-11', null);
  assert.deepEqual([r.imported, r.fees.map(f => [f.kind, f.card])], [1, [['interest', '']]]);
  assert.deepEqual([r.cardName, db.transactions.map(t => t.account)], ['', ['']]);
});

test('合計：小數相加收在分（0.1＋0.2＝0.3），卡片頁與匯入完成窗都是', () => {
  const list = [cardTx('2026-12-01', '國外交易服務費-1', 0.1), cardTx('2026-12-02', '國外交易服務費-2', 0.2)];
  const s = summarizeCardFees(list, '2026-12-14');
  assert.equal(s.total, 0.3);
  assert.equal(s.kinds[0].amount, 0.3);
  // 格式器照原數字印：用本檔的 money 會先收到三位小數，看不出合計有沒有多出尾數
  assert.match(importFeesHtml(feesInImport(list), { esc, money: v => `${v} 元` }), /共 0\.3 元/);
});

test('卡片頁彙總：12 個月窗口、退回的費用抵掉、可避免的另外加總', () => {
  const txs = [
    cardTx('2026-12-14', '循環信用利息', 120),
    cardTx('2026-11-20', '違約金', 300),
    cardTx('2026-10-05', '國外交易服務費-1288.00', 19),
    cardTx('2026-10-06', '國外交易服務費-1288.00', -19),   // 銀行退回
    cardTx('2026-03-01', '年費', 1800),
    cardTx('2025-12-15', '海外交易手續費', 50),             // 窗口第一天（今天往前一年的隔天）
    cardTx('2025-12-14', '循環信用利息', 999),              // 剛好一年前＝不算
    cardTx('2026-12-15', '循環信用利息', 999),              // 未來日＝不算
    cardTx('2026-11-01', '星巴克', 150),
  ];
  const s = summarizeCardFees(txs, '2026-12-14');
  assert.equal(s.since, '2025-12-14');
  assert.equal(s.count, 6);
  assert.equal(s.total, 120 + 300 + 19 - 19 + 1800 + 50);
  assert.equal(s.avoidableTotal, 420);
  assert.deepEqual(s.kinds.map(k => [k.kind, k.count, k.amount]), [
    ['late', 1, 300], ['interest', 1, 120], ['foreign', 3, 50], ['annual', 1, 1800],
  ]);
  assert.equal(s.items[0].date, '2026-12-14', '新的在前');
  assert.equal(s.items[0].card, '台新');
});

test('卡片頁彙總：退回的年費（減免年費）抵掉原本的年費', () => {
  const s = summarizeCardFees([cardTx('2026-12-01', '年費', 1800), cardTx('2026-12-02', '減免年費', -1800), cardTx('2026-12-03', '違約金', 300)], '2026-12-14');
  assert.equal(s.total, 300);
  assert.deepEqual(s.kinds.map(k => [k.kind, k.count, k.amount]), [['late', 1, 300], ['annual', 2, 0]]);
});

test('卡片頁彙總：循環利息可避免、其他利息不可避免，三類分開', () => {
  const s = summarizeCardFees([cardTx('2026-12-01', '循環信用利息', 120), cardTx('2026-12-02', '分期利息', 50), cardTx('2026-12-03', '違約金', 300)], '2026-12-14');
  assert.equal(s.total, 470);
  assert.equal(s.avoidableTotal, 420);
  assert.deepEqual(s.kinds.map(k => [k.kind, k.label, k.avoidable, k.amount]),
    [['late', '違約金', true, 300], ['interest', '循環利息', true, 120], ['otherInterest', '其他利息', false, 50]]);
});

test('卡片頁彙總：閏日往前一年收在 2/28', () => {
  assert.equal(summarizeCardFees([], '2028-02-29').since, '2027-02-28');
});

test('匯入：feesInImport 只點這次寫進去的費用', () => {
  const fees = feesInImport([cardTx('2026-11-20', '違約金', 300), cardTx('2026-11-21', '星巴克', 150)]);
  assert.deepEqual(fees.map(f => [f.kind, f.kindLabel, f.avoidable, f.amount]), [['late', '違約金', true, 300]]);
});

test('匯入：importRowsToDb 的回應帶 fees，重複略過的列不再點名', async () => {
  const { importRowsToDb } = await import('../lib/services/statement-import.js');
  const card = { id: 'c1', name: '台新', type: 'credit' };
  const db = { transactions: [], learnedCategories: {}, settings: {} };
  const rows = [
    { date: '2026-11-03', desc: '國外交易服務費-1288.00', amount: 19, category: '交通', stmtRef: 'c1|2026-11-03|19|國外交易服務費-1288.00' },
    { date: '2026-11-04', desc: '循環信用利息', amount: 120, category: '其他', stmtRef: 'c1|2026-11-04|120|循環信用利息' },
    { date: '2026-11-05', desc: '星巴克', amount: 150, category: '飲食', stmtRef: 'c1|2026-11-05|150|星巴克' },
  ];
  const first = importRowsToDb(db, card, rows, '2026-11', null);
  assert.equal(first.imported, 3);
  assert.equal(first.cardName, '台新', '讀得到的卡名照原樣回');
  assert.deepEqual(first.fees.map(f => f.kind), ['foreign', 'interest']);
  assert.deepEqual(first.newStores, ['星巴克'], '費用列不算「第一次見到的店」');
  const again = importRowsToDb(db, card, rows, '2026-11', null);
  assert.equal(again.imported, 0);
  assert.deepEqual(again.fees, []);
});

test('匯入：退回的年費也點名、不算第一次見到的店；分期利息是其他利息', async () => {
  const { importRowsToDb } = await import('../lib/services/statement-import.js');
  const card = { id: 'c1', name: '台新', type: 'credit' };
  const db = { transactions: [], learnedCategories: {}, settings: {} };
  const row = (date, desc, amount) => ({ date, desc, amount, category: '其他', stmtRef: `c1|${date}|${amount}|${desc}` });
  const r = importRowsToDb(db, card, [row('2026-11-01', '年費', 1800), row('2026-11-02', '減免年費', -1800), row('2026-11-03', '分期利息', 50), row('2026-11-05', '星巴克', 150)], '2026-11', null);
  assert.equal(r.imported, 4);
  assert.deepEqual(r.fees.map(f => [f.kind, f.kindLabel, f.avoidable, f.amount]),
    [['annual', '年費', false, 1800], ['annual', '年費', false, -1800], ['otherInterest', '其他利息', false, 50]]);
  assert.deepEqual(r.newStores, ['星巴克']);
});

test('預覽：退回的年費帶年費標記；分期利息標其他利息、不紅，循環信用利息紅', async () => {
  const { previewRowsForCard } = await import('../lib/services/statement-import.js');
  const { finalize } = await import('../lib/statement.js');
  const db = { transactions: [], learnedCategories: {}, settings: {} };
  const rows = previewRowsForCard(db, 'c1', finalize([
    { date: '2026-11-02', desc: '減免年費', amount: -1800 },
    { date: '2026-11-03', desc: '分期利息', amount: 50 },
    { date: '2026-11-04', desc: '循環信用利息', amount: 120 },
  ], '').transactions);
  assert.deepEqual(rows.map(r => [r.desc, r.feeKind, r.feeLabel, r.feeAvoidable]), [
    ['減免年費', 'annual', '年費', false], ['分期利息', 'otherInterest', '其他利息', false], ['循環信用利息', 'interest', '循環利息', true],
  ]);
  assert.match(previewFeeTagHtml(rows[1], { esc }), /class="tag amber">費用・其他利息/);
  assert.match(previewFeeTagHtml(rows[2], { esc }), /class="tag red">費用・循環利息/);
});

test('預覽：繳款列不標費用（它不會匯入）；同樣的字在一般列照標', async () => {
  const { previewRowsForCard } = await import('../lib/services/statement-import.js');
  const { finalize } = await import('../lib/statement.js');
  const rows = previewRowsForCard({ transactions: [], learnedCategories: {}, settings: {} }, 'c1', finalize([
    { date: '2026-11-02', desc: '自動扣繳 年費', amount: -1800 }, { date: '2026-11-03', desc: '自動扣繳 年費', amount: 1800 },
  ], '').transactions);
  assert.deepEqual(rows.map(r => [r.isPayment, r.feeKind]), [[true, undefined], [false, 'annual']]);
});

test('GET /api/card-fees：經本機的真伺服器，回的是帳本裡的費用', async (t) => {
  const repo = await import('../lib/repo.js');
  const { app } = await import('../server.js');
  const server = app.listen(0, '127.0.0.1');
  await new Promise(r => server.once('listening', r));
  t.after(() => { server.closeAllConnections(); server.close(); });
  const d = new Date(), pad = (n) => String(n).padStart(2, '0');
  const today = `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;   // 路由用本機的今天往前算 12 個月
  await repo.saveDb({ ...repo.emptyDb(), transactions: [cardTx(today, '循環信用利息', 120), cardTx(today, '星巴克', 150)] });
  const res = await fetch(`http://127.0.0.1:${server.address().port}/api/card-fees`);
  const body = await res.json();
  assert.equal(res.status, 200);
  assert.deepEqual([body.count, body.total, body.avoidableTotal, body.items?.map(i => i.name)], [1, 120, 120, ['循環信用利息']]);
});

test('預覽標籤：紅不紅只看後端給的 feeAvoidable，不用種類名稱另判', () => {
  assert.match(previewFeeTagHtml({ feeKind: 'interest', feeLabel: '循環利息' }, { esc }), /tag amber/);
  assert.match(previewFeeTagHtml({ feeKind: 'otherInterest', feeLabel: '其他利息', feeAvoidable: true }, { esc }), /tag red/);
  assert.equal(previewFeeTagHtml({ desc: '星巴克' }, { esc }), '');
  assert.doesNotMatch(previewFeeTagHtml({ feeLabel: '<b>', feeAvoidable: false }, { esc }), /<b>/);
});

test('卡片頁呈現：有循環利息就紅框、金額走傳進來的 money、使用者文字過 esc', () => {
  const s = summarizeCardFees([
    cardTx('2026-12-01', '循環信用利息', 120, { account: '<b>卡</b>' }),
    cardTx('2026-11-01', '國外交易服務費-1288.00', 19, { note: '<img>' }),
  ], '2026-12-14');
  const html = cardFeesPanelHtml(s, fmt);
  assert.match(html, /card-fees-loud/);
  assert.match(html, /銀行從你的卡收走 139 元/);
  assert.match(html, /其中 <strong>120 元<\/strong> 是循環利息或違約金/);
  assert.match(html, /&lt;b&gt;卡&lt;\/b&gt;/);
  assert.match(html, /&lt;img&gt;/);
  assert.doesNotMatch(html, /<img>|<b>卡/);
  assert.match(html, /id="cardFeesInfo"/);
});

test('卡片頁呈現：只有其他利息時不紅、不講準時繳清；跟循環利息並存時紅字只算循環那一筆', () => {
  const only = cardFeesPanelHtml(summarizeCardFees([cardTx('2026-12-01', '分期利息', 50)], '2026-12-14'), fmt);
  assert.doesNotMatch(only, /card-fees-loud|card-fees-warn|準時繳清/);
  assert.match(only, /<span class="tag amber">其他利息<\/span>/);
  const both = cardFeesPanelHtml(summarizeCardFees([cardTx('2026-12-01', '分期利息', 50), cardTx('2026-12-02', '循環信用利息', 120)], '2026-12-14'), fmt);
  assert.match(both, /其中 <strong>120 元<\/strong> 是循環利息或違約金/);
});

test('卡片頁呈現：只有手續費年費時不講「可避免」那句', () => {
  const html = cardFeesPanelHtml(summarizeCardFees([cardTx('2026-12-01', '年費', 1800)], '2026-12-14'), fmt);
  assert.doesNotMatch(html, /card-fees-loud|card-fees-warn/);
});

test('卡片頁呈現：金額全經呼叫端的 money，不自己排數字', () => {
  const masked = { esc, money: () => '＊ 元' };   // 替身格式器：畫面上還看得到原數字＝有一處沒經 money
  const s = summarizeCardFees([cardTx('2026-12-01', '循環信用利息', 4321), cardTx('2026-11-01', '年費', 1765)], '2026-12-14');
  const html = cardFeesPanelHtml(s, masked) + importFeesHtml(feesInImport([cardTx('2026-12-01', '循環信用利息', 4321)]), masked);
  assert.doesNotMatch(html, /4,?321|1,?765|6,?086/);
});

test('卡片頁呈現：沒費用＝安靜的一行；讀取失敗＝只說這一塊讀不到', () => {
  assert.match(cardFeesPanelHtml(summarizeCardFees([], '2026-12-14'), fmt), /card-fees-clean[\s\S]*沒有被收利息、違約金或手續費/);
  assert.match(cardFeesPanelHtml(null, fmt), /帳單費用點名暫時讀不到/);
});

test('卡片頁呈現：明細超過上限只講還有幾筆', () => {
  const txs = Array.from({ length: FEE_LIST_LIMIT + 2 }, (_, i) => cardTx(`2026-11-${String(i + 1).padStart(2, '0')}`, '年費', 100));
  const html = cardFeesPanelHtml(summarizeCardFees(txs, '2026-12-14'), fmt);
  assert.equal((html.match(/<tr>/g) || []).length - 1, FEE_LIST_LIMIT);
  assert.match(html, /還有 2 筆較早的費用/);
});

test('匯入完成窗：只有其他利息時不是紅框、不講準時繳清；加一筆循環利息才有', () => {
  const only = importFeesHtml(feesInImport([cardTx('2026-11-04', '分期利息', 50)]), fmt);
  assert.doesNotMatch(only, /is-loud|準時繳清/);
  const both = importFeesHtml(feesInImport([cardTx('2026-11-04', '分期利息', 50), cardTx('2026-11-05', '循環利息', 120)]), fmt);
  assert.match(both, /is-loud/);
  assert.match(both, /下期準時繳清就不會再出現/);
});

test('匯入完成窗：沒有費用不出現；有循環利息時加講怎麼避免', () => {
  assert.equal(importFeesHtml([], fmt), '');
  assert.equal(importFeesHtml(undefined, fmt), '');
  const html = importFeesHtml(feesInImport([cardTx('2026-11-04', '循環信用利息', 120), cardTx('2026-11-03', '國外交易服務費-1288.00', 19)]), fmt);
  assert.match(html, /這期帳單有 2 筆費用，共 139 元/);
  assert.match(html, /is-loud/);
  assert.match(html, /下期準時繳清就不會再出現/);
});

test('匯入完成窗：超過 8 筆只講還有幾筆、合計已算進去，不承諾別處看得到全部', () => {
  const ten = Array.from({ length: 10 }, (_, i) => cardTx(`2026-11-${String(i + 1).padStart(2, '0')}`, '年費', 100 + i));
  const html = importFeesHtml(feesInImport(ten), fmt);
  assert.match(html, /這期帳單有 10 筆費用，共 1,045 元/);
  assert.equal(html.match(/<li>/g)?.length, 8);
  assert.match(html, /還有 2 筆沒有列在這裡，上面的合計已經算進去。/);
  assert.doesNotMatch(html, /看全部/, '卡片頁只列 ' + FEE_LIST_LIMIT + ' 筆、沒有展開的地方');
});

test('就地說明：講清楚分類裡為什麼找不到、時間範圍與會漏的情況（鐵則 12）', () => {
  assert.match(CARD_FEES_INFO.html, /跟著它所屬的那筆消費歸類/);
  assert.match(CARD_FEES_INFO.html, /往前算 12 個月/);
  assert.match(CARD_FEES_INFO.html, /會被漏掉/);
  assert.match(CARD_FEES_INFO.html, /<strong>其他利息<\/strong>/);
  assert.match(CARD_FEES_INFO.html, /帳單只寫「利息」的也放在這裡——程式分不出它是哪一種/);
  assert.ok(CARD_FEES_INFO.html.indexOf('其他利息') > CARD_FEES_INFO.html.indexOf('違約金'), '放在循環利息、違約金之後，「前兩種標成紅色」才成立');
});

// ---------- 提前清償違約金（Codex #777 r3#1；Fable 裁示 https://github.com/teacherjung/personal-finance-webapp/pull/777#issuecomment-7746137685） ----------

test('判準：原文同時有「提前」和「違約金」歸其他手續費（不列舉動詞、不管先後、不管正負）', () => {
  for (const d of ['提前清償違約金', '分期提前清償違約金', '提前還款違約金', '提前結清違約金', '提前繳清違約金', '違約金(提前清償)']) assert.equal(feeKindOf(d, 300), 'other', d);
  assert.equal(feeKindOf('提前清償違約金'), 'other', '沒給金額');
  assert.equal(feeKindOf('提前清償違約金', -300), 'other', '退回的也照同一套文字歸類');
});

test('判準反向：沒有「提前」的違約金照舊；有「提前」但沒有費用字樣的不是費用；只有違約金這個字樣受影響', () => {
  for (const d of ['違約金', '逾期違約金', '延滯違約金', '滯納金', '逾期手續費']) assert.equal(feeKindOf(d, 300), 'late', d);
  assert.equal(feeKindOf('分期提前清償', 12000), null, '提前還的本金不是費用');
  assert.equal(feeKindOf('提前清償本金', 12000), null);
  assert.equal(feeKindOf('提前清償手續費', 300), 'other', '本來就是其他手續費');
  assert.equal(feeKindOf('滯納金(提前出帳)', 300), 'late', '「提前」只影響違約金這個字樣，不可讓別的費用掉出去');
});

test('卡片頁彙總：提前清償違約金算進合計、不算進可避免；其他手續費只有一組', () => {
  const s = summarizeCardFees([cardTx('2026-12-01', '違約金', 300), cardTx('2026-12-02', '提前清償違約金', 500), cardTx('2026-12-03', '循環信用利息', 120), cardTx('2026-12-04', '掛失手續費', 200)], '2026-12-14');
  assert.equal(s.total, 1120);
  assert.equal(s.avoidableTotal, 420);
  assert.deepEqual(s.kinds.map(k => [k.kind, k.label, k.avoidable, k.count, k.amount]),
    [['late', '違約金', true, 1, 300], ['interest', '循環利息', true, 1, 120], ['other', '其他手續費', false, 2, 700]]);
});

test('匯入：提前清償違約金點名成其他手續費、不可避免，不算第一次見到的店', async () => {
  const { importRowsToDb } = await import('../lib/services/statement-import.js');
  const card = { id: 'c1', name: '台新', type: 'credit' };
  const db = { transactions: [], learnedCategories: {}, settings: {} };
  const row = (date, desc, amount) => ({ date, desc, amount, category: '其他', stmtRef: `c1|${date}|${amount}|${desc}` });
  const r = importRowsToDb(db, card, [row('2026-12-16', '提前清償違約金', 300), row('2026-12-15', '星巴克', 150)], '2026-12', null);
  assert.equal(r.imported, 2);
  assert.deepEqual(r.fees.map(f => [f.kind, f.kindLabel, f.avoidable, f.amount]), [['other', '其他手續費', false, 300]]);
  assert.deepEqual(r.newStores, ['星巴克']);
});

test('卡片頁呈現：只有提前清償違約金時不紅、不講準時繳清；跟真的違約金並存時紅字只算那一筆', () => {
  const only = cardFeesPanelHtml(summarizeCardFees([cardTx('2026-12-01', '提前清償違約金', 500)], '2026-12-14'), fmt);
  assert.doesNotMatch(only, /card-fees-loud|card-fees-warn|準時繳清/);
  assert.match(only, /<span class="tag amber">其他手續費<\/span>/);
  assert.match(only, /銀行從你的卡收走 500 元/);
  const both = cardFeesPanelHtml(summarizeCardFees([cardTx('2026-12-01', '提前清償違約金', 500), cardTx('2026-12-02', '違約金', 300)], '2026-12-14'), fmt);
  assert.match(both, /其中 <strong>300 元<\/strong> 是循環利息或違約金/);
});

test('匯入完成窗：只有提前清償違約金時有列出來、不是紅框、不講準時繳清', () => {
  const only = importFeesHtml(feesInImport([cardTx('2026-12-01', '提前清償違約金', 500)]), fmt);
  assert.match(only, /<span class="tag amber">其他手續費<\/span>/);
  assert.doesNotMatch(only, /is-loud|準時繳清/);
});

test('預覽：提前清償違約金標其他手續費、不紅；同一批的違約金照舊紅', async () => {
  const { previewRowsForCard } = await import('../lib/services/statement-import.js');
  const { finalize } = await import('../lib/statement.js');
  const rows = previewRowsForCard({ transactions: [], learnedCategories: {}, settings: {} }, 'c1', finalize([{ date: '2026-12-16', desc: '提前清償違約金', amount: 300 }, { date: '2026-12-15', desc: '違約金', amount: 300 }], '').transactions);
  assert.deepEqual(rows.map(r => [r.desc, r.feeKind, r.feeLabel, r.feeAvoidable]), [['提前清償違約金', 'other', '其他手續費', false], ['違約金', 'late', '違約金', true]]);
  assert.match(previewFeeTagHtml(rows[0], { esc }), /class="tag amber">費用・其他手續費/);
  assert.match(previewFeeTagHtml(rows[1], { esc }), /class="tag red">費用・違約金/);
});

test('就地說明：其他手續費那一條講到提前清償違約金；會漏、會放錯種類都講', () => {
  const html = CARD_FEES_INFO.html;
  const at = html.indexOf('<strong>其他手續費</strong>');
  assert.ok(at > 0 && html.indexOf('提前清償違約金', at) > at, '寫在其他手續費那一條裡');
  assert.match(html, /那不是晚繳造成的，所以不標紅色/);
  assert.match(html, /會被漏掉，或被放到不對的種類/);
});

// ---------- 簽帳金融卡（帶 bankBatch 的列）只認另記的國外交易服務費（Fable 裁示 https://github.com/teacherjung/personal-finance-webapp/pull/777#issuecomment-7749657183） ----------
// 走正式銀行匯入的幾題在 test/debit-card-ledger.test.js；這裡直測判準與畫面的字。
test('判準：帶 bankBatch 的列只認「國外交易服務費」那一筆；同樣的字不帶 bankBatch 照原本的種類', () => {
  const B = { bankBatch: 'bk1' };
  for (const d of ['合成違約金代收', '循環信用利息', '年費', '掛失手續費', '分期利息', '提前清償違約金']) assert.equal(txFeeKind(cardTx('2026-11-27', d, 300, B)), null, `簽帳金融卡主筆 ${d}`);
  for (const d of ['合成商店Ａ 國外交易服務費', '合成違約金代收 國外交易服務費', '免年費合成店 國外交易服務費']) {
    assert.equal(txFeeKind(cardTx('2026-11-27', d, 30, B)), 'foreign', d);
    assert.equal(txFeeKind(cardTx('2026-11-27', d, -30, B)), 'foreign', `${d} 負數`);
  }
  // 對照：同樣的字、不帶 bankBatch（信用卡帳單的列），證明變因是那個記號
  assert.equal(txFeeKind(cardTx('2026-11-27', '循環信用利息', 120)), 'interest');
  assert.equal(txFeeKind(cardTx('2026-11-27', '年費', 1800)), 'annual');
  assert.equal(txFeeKind(cardTx('2026-11-27', '合成違約金代收', 300)), 'late');
  assert.equal(txFeeKind(cardTx('2026-11-27', '合成違約金代收 國外交易服務費', 30)), 'late');
});

test('畫面：小字那一行與說明窗講到簽帳金融卡只看國外交易服務費、外幣列讀不出', () => {
  const empty = cardFeesPanelHtml(summarizeCardFees([], '2026-12-16'), fmt);
  assert.match(empty, /只看已匯入的信用卡帳單，和金融卡帳單上讀得到的國外交易服務費/);
  const html = CARD_FEES_INFO.html;
  assert.match(html, /簽帳金融卡只看一種<\/strong>：金融卡帳單上「國外交易服務費」那一欄有金額的，會列成國外手續費/);
  assert.match(html, /印了外幣金額的那幾筆，程式目前還讀不出它的服務費/);
});

// ---------- 卡片頁：費用查詢不擋卡片（Codex #777 r1#3） ----------
// 開整個前端（app.js）在 jsdom 裡跑卡片頁；費用查詢由本題手動放行，量「還沒回來」「失敗」「晚到」三種時候畫面長怎樣。
// 這一段改了全域的 document／window／fetch：要用真 fetch 的那一題（題名關鍵字「經本機的真伺服器」）得排在這一段前面。
const json = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
const deferred = () => { /** @type {any} */ const d = {}; d.promise = new Promise((res, rej) => { d.resolve = res; d.reject = rej; }); return d; };
const settle = async () => { for (let n = 0; n < 6; n++) await new Promise(r => setTimeout(r, 0)); };
/** @type {Array<() => Promise<Response>>} */
let feesQueue = [];
/** 匯入窗那一題要的固定回應：路徑→內容 @type {Record<string, any>} */
const replies = {};
let pageApp;
async function bootCardsPage() {
  if (pageApp) return pageApp;
  const { JSDOM } = await import('jsdom');
  const win = new JSDOM('<!doctype html><nav id="nav"></nav><button id="snapshotBtn"></button><main id="view"></main><div id="modal-root"></div><div id="toast-root"></div>', { url: 'http://localhost/#cards' }).window;
  for (const key of ['document', 'window', 'location', 'localStorage', 'HTMLElement', 'Element', 'Node', 'Event', 'CustomEvent', 'MutationObserver', 'requestAnimationFrame', 'getComputedStyle', 'FileReader', 'File']) Object.defineProperty(globalThis, key, { value: win[key], configurable: true, writable: true });
  globalThis.fetch = async (url) => {
    const path = String(url).split('?')[0];
    if (Object.hasOwn(replies, path)) return json(replies[path]);
    if (path === '/api/mode') return json({ hosted: false });
    if (path === '/api/cards') return json([{ id: 'page-card', type: 'credit', name: '本題信用卡', lastFour: '4321' }]);
    if (path === '/api/card-fees') { const next = feesQueue.shift(); return next ? next() : json({ count: 0, total: 0, avoidableTotal: 0, kinds: [], items: [] }); }
    return json({});
  };
  pageApp = await import('../public/app.js');
  await pageApp.bootSettled;
  await settle();
  return pageApp;
}
const feeSummary = (total) => ({ count: 1, total, avoidableTotal: 0,
  kinds: [{ kind: 'annual', label: '年費', avoidable: false, count: 1, amount: total }],
  items: [{ date: '2026-12-01', card: '本題信用卡', name: '年費', kindLabel: '年費', avoidable: false, amount: total }] });
const $ = (sel) => globalThis.document.querySelector(sel);
async function openCards() { globalThis.window.location.hash = '#settings'; await settle(); globalThis.window.location.hash = '#cards'; await settle(); }

test('卡片頁：費用查詢還沒回來時，卡片清單照樣畫出來、能操作；回來後那一格換成費用點名', async () => {
  await bootCardsPage();
  const pending = deferred();
  feesQueue = [() => pending.promise];
  await openCards();
  assert.equal($('.card-tracker-loading'), null, '不可停在「正在讀取卡片資料」');
  assert.ok($('#addCard'), '新增卡片的按鈕要在');
  assert.match($('.cards-page').textContent, /本題信用卡/);
  assert.equal($('.card-fees[aria-busy]')?.textContent.trim(), '正在讀取帳單費用…');
  pending.resolve(json(feeSummary(1800)));
  await settle();
  assert.equal($('.card-fees[aria-busy]'), null, '讀取中那一格要整格換掉');
  assert.match($('section.card-fees h2').textContent, /最近 12 個月，銀行從你的卡收走/);
  $('#cardFeesInfo').click();
  assert.match($('#modal-root').textContent, /哪些算「帳單費用」？/, '說明窗要接上（鐵則 12）');
  $('#modal-root').replaceChildren();
});

test('卡片頁：費用查詢失敗時，只在那一格說讀不到，卡片照常', async () => {
  await bootCardsPage();
  feesQueue = [async () => json({ error: '本題費用查詢失敗' }, 503)];
  await openCards();
  assert.ok($('#addCard'));
  assert.match($('section.card-fees').textContent, /帳單費用點名暫時讀不到（卡片資料不受影響）/);
});

test('卡片頁：費用晚到時，切走了頁或這一頁已經重畫過，都不寫進新畫面', async () => {
  const app = await bootCardsPage();
  const late = deferred();
  feesQueue = [() => late.promise];
  await openCards();
  globalThis.window.location.hash = '#settings'; await settle();
  late.resolve(json(feeSummary(1800)));
  await settle();
  assert.equal($('section.card-fees'), null, '別的頁面不可冒出費用點名');

  const first = deferred(), second = deferred();
  feesQueue = [() => first.promise, () => second.promise];
  globalThis.window.location.hash = '#cards'; await settle();
  const { renderCards } = await import('../public/modules/cards.js');
  await renderCards(); await settle();   // 同一頁重畫（存檔後就是這樣重畫，世代不前進）
  first.resolve(json(feeSummary(1111)));
  await settle();
  assert.equal($('.card-fees[aria-busy]')?.textContent.trim(), '正在讀取帳單費用…', '第一次的結果不可填進重畫後的那一格');
  second.resolve(json(feeSummary(2222)));
  await settle();
  assert.match($('section.card-fees h2').textContent, /2,222 元/);
  assert.ok(app.currentRouteSeq() > 0);
});

test('卡片頁：名稱存成物件（不是文字）的卡不擋整頁——別張照舊、名稱空白；刪除問句過得去，編輯窗打得開，改好的名稱存得進去', async (t) => {
  await bootCardsPage();
  const types = ['credit', 'debit', 'membership'], sent = [], asked = [], desk = globalThis.fetch;
  globalThis.fetch = async (url, init) => { if (init?.method === 'PUT') sent.push([String(url), JSON.parse(String(init.body)).name]); return desk(url, init); };
  globalThis.window.confirm = (text) => { asked.push(text); return false; };
  t.after(() => { globalThis.fetch = desk; delete replies['/api/cards']; });
  const panel = (id) => $(`.card-tracker-item [data-edit="${id}"]`)?.closest('.card-tracker-item');
  await openCards();
  const usual = panel('page-card').outerHTML;

  // 用 JSON.parse 造：手改過或壞掉的備份檔就是這樣讀進來的
  const odd = (type) => ({ id: type, type, name: JSON.parse('{"toString":null}') });
  replies['/api/cards'] = [{ id: 'page-card', type: 'credit', name: '本題信用卡', lastFour: '4321' }, ...types.map(odd)];
  await openCards();
  assert.equal(panel('page-card')?.outerHTML, usual);
  for (const type of types) {
    assert.equal(panel(type)?.querySelector('h3').textContent, '', type);
    $(`[data-del="${type}"]`).click(); await settle();
    $(`[data-edit="${type}"]`).click(); await settle();
    assert.equal($('#f_name')?.value, '', type);
    $('#f_name').value = `補上的 ${type}`;
    $('#modalForm').dispatchEvent(new globalThis.Event('submit', { bubbles: true, cancelable: true })); await settle();
    $('#toast-root .toast')?.click();   // 點掉，不留給別題
  }
  assert.deepEqual(asked, types.map(() => '確定要刪除「」嗎？此動作無法復原。'));
  assert.deepEqual(sent, types.map(type => [`/api/cards/${type}`, `補上的 ${type}`]));
});

test('信用卡帳單認不出是哪張卡：有卡名讀不出來（備份裡存成物件）、或存成清單，請他選卡片的視窗照樣打得開、選得到，話裡只寫讀到的銀行與末四碼', async (t) => {
  await bootCardsPage();
  t.after(() => { delete replies['/api/cards']; delete replies['/api/statement/preview']; $('#modal-root').replaceChildren(); });
  const cards = [{ id: 'odd', type: 'credit', name: JSON.parse('{"toString":null}'), lastFour: '7777' }, { id: 'list', type: 'credit', name: ['甲卡'] }, { id: 'usual', type: 'credit', name: '乙卡', lastFour: '4321' }];
  replies['/api/cards'] = cards;
  const { openStatementUpload } = await import('../public/modules/transactions-import.js');
  for (const [candidates, bank, lastFour, says] of [[[], '本題銀行', null, '本題銀行帳單'], [cards, '', '4321', '這份帳單（末四碼 4321）']]) {
    replies['/api/statement/preview'] = { resolvedCard: null, candidates, bank, lastFour, transactions: [] };
    await openStatementUpload(); await settle();
    Object.defineProperty($('#f_file'), 'files', { value: [new globalThis.File(['x'], 'a.pdf')], configurable: true });
    $('#f_file').dispatchEvent(new globalThis.Event('change'));
    $('#modalForm').dispatchEvent(new globalThis.Event('submit', { bubbles: true, cancelable: true }));
    for (let n = 0; n < 50 && !$('#f_cardId'); n++) await settle();
    assert.equal($('#modal-root h2')?.textContent, '選擇要記到哪張卡片', candidates.length ? '後端列出候選' : '沒有候選，列全部');
    assert.equal($('#modalForm label').textContent, `${says}，系統無法確定是哪張卡，請選：`);
    assert.deepEqual([...$('#f_cardId').options].map(o => [o.value, o.textContent]), [['odd', '（7777）'], ['list', '甲卡'], ['usual', '乙卡（4321）']]);
    $('#modal-root').replaceChildren();
  }
});

test('匯入窗接線：預覽列掛上後端標的費用，完成窗點名匯入回應的 fees', async () => {
  await bootCardsPage();
  const row = (desc, extra = {}) => ({ date: '2026-12-01', desc, store: desc, storeKey: desc, amount: 120, category: '其他', subcategory: '', stmtRef: `page-card|2026-12-01|120|${desc}`, ...extra });
  replies['/api/statement/preview'] = { resolvedCard: { id: 'page-card' }, bank: '本題銀行', lastFour: '4321', bankEvidence: 'none', statementMonth: '2026-12', reconcile: { level: 'strong', advisories: [], stats: {} },
    transactions: [row('本題利息', { feeKind: 'interest', feeLabel: '循環利息', feeAvoidable: true }), row('本題咖啡')] };
  replies['/api/cards/page-card/statement/import'] = { ok: true, imported: 2, skipped: 0, batchId: 'b1', cardId: 'page-card', cardName: '本題信用卡', newStores: [], uncategorized: 0,
    fees: [{ kind: 'interest', kindLabel: '循環利息', avoidable: true, name: '本題利息', amount: 120 }] };
  // 匯入後會重讀列表：給得出形狀，不然會多跳一則「畫面更新失敗」
  Object.assign(replies, { '/api/transactions': [], '/api/accounts': [], '/api/categories': {}, '/api/refund-pairs': { pairs: [], unmatchedRefunds: [], rewards: [] } });
  const { openStatementUpload } = await import('../public/modules/transactions-import.js');
  await openStatementUpload(); await settle();
  Object.defineProperty($('#f_file'), 'files', { value: [new globalThis.File(['x'], 'a.pdf')], configurable: true });
  $('#f_file').dispatchEvent(new globalThis.Event('change'));
  $('#modalForm').dispatchEvent(new globalThis.Event('submit', { bubbles: true, cancelable: true }));
  for (let n = 0; n < 50 && !$('#doImport'); n++) await settle();
  assert.deepEqual([...globalThis.document.querySelectorAll('#modal-root tbody tr')].map(tr => tr.querySelector('.tag.red')?.textContent ?? ''), ['費用・循環利息', '']);
  $('#doImport').click();
  for (let n = 0; n < 50 && !$('.import-fees'); n++) await settle();
  assert.match($('.import-fees.is-loud strong').textContent, /這期帳單有 1 筆費用，共 /);
  assert.match($('.import-fees li').textContent, /循環利息[\s\S]*本題利息/);
  await settle();
  assert.equal($('#toast-root').textContent, '', '匯入這一路不該跳錯誤提示');
  $('#modal-root').replaceChildren();
});
