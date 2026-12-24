// 帳單匯入「整條管線」考題（2026-07-19，使用者實測回報應繳金額永遠空白後補）。
//
// 為什麼要有這一檔：#126/#127 做了帳單年月與應繳金額，兩端的考題都很紮實——
// `extractStatementMonth`／`extractStatementDue`（純解析）十幾題、`importRows`（給定明確參數）也有題。
// **但沒有任何一題測「預覽有沒有把解析到的值交給匯入」**，而前端正是從預覽的回應讀這兩個值再送回去的。
// 結果 previewAuto/previewForCard 只挑了 bank/lastFour/transactions，期別與應繳金額在中間被默默丟掉：
// 每一批都退回「推估」年月、應繳金額永遠是「—」。兩端各自都對，斷在中間那條線上。
//
// 所以這裡測的是**跨模組的交接**：解析 → 預覽 → 匯入 → 批次列表，四棒都要把值傳下去。
// 隔離：STORE_FILE 指向 os 暫存檔（同 server.test.js 規矩），絕不碰真實 data/。
// ⚠️ 安全宣告（AGENTS 鐵則 11）：題名關鍵字「被 Git 忽略的不列」那題會 `git init` 一個倉庫，只在 mkdtempSync 的暫存目錄裡跑、
//    跑完或失敗都刪掉；環境從零組，只給 PATH 與 HOME，不是 process.env 扣掉幾個，繼承到的 GIT_* 才帶不進去。
import { test, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { execFileSync } from 'node:child_process';
import { ROOT } from './helpers/repo-root.js';
import { gitEnv } from '../lib/git-env.js';
import { injectDirtyGitEnv, assertChildGitEnvClean } from './helpers/dirty-git-env.js';
import { rmSync, readFileSync, mkdtempSync, mkdirSync, writeFileSync } from 'node:fs';
import * as XLSX from 'xlsx';

const TEST_STORE = join(tmpdir(), `finance-pipeline-${process.pid}.db`);
process.env.STORE_FILE = TEST_STORE;

const store = await import('../lib/store.js');
const { previewAuto, previewForCard, importRows, importRowsToDb, listBatches, setBatchMonth, cardMatchesBank, deleteBatch, reassignBatch } = await import('../lib/services/statement-import.js');
const { validateImportItem } = await import('../lib/schema.js');
const { cjkPdf } = await import('./helpers/build-pdf.js');
const { computeUpcomingPayments } = await import('../lib/derive.js');

after(() => {
  for (const suf of ['', '.bak', '.pre-ledger-migration.bak', '-wal', '-shm', '.json']) { try { rmSync(TEST_STORE + suf); } catch { /* 可能不存在 */ } }
});

/**
 * 合成一份「台新官網下載」格式的 XLSX（走真正的解析器，不是假資料注入）。
 * 表頭放結帳日與本期應繳總金額，明細列＝[消費日, 入帳日, 說明, , 金額, , , 外幣]。
 */
function taishinXlsxB64() {
  const aoa = [
    ['台新銀行 2026/02 信用卡明細'],
    ['帳單結帳日：115/01/04', '', '繳款截止日：115/01/20'],
    ['本期應繳總金額', '', 'NT$46,299'],
    ['卡號末四碼 1234'],
    ['消費日', '入帳日', '說明', '', '金額', '', '', '外幣'],
    ['2026/01/02', '2026/01/03', '星巴克', '', '150', '', '', ''],
    ['2026/01/05', '2026/01/06', '全聯', '', '300', '', '', '']
  ];
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(aoa), 'Sheet1');
  return Buffer.from(new Uint8Array(XLSX.write(wb, { type: 'array', bookType: 'xlsx' }))).toString('base64');
}

beforeEach(() => {
  store.save({ ...store.emptyDb(),
    cards: [{ id: 'card1', name: '台新Richart卡', type: 'credit', issuer: '台新銀行', lastFour: '1234' }] });
});

test('預覽要把「帳單年月」與「應繳金額」交出來（前端就是從預覽回應讀這兩個值再送回匯入的）', async () => {
  const r = await previewForCard('card1', taishinXlsxB64());
  assert.equal(r.statementMonth, '2026-01', '結帳日 115/01/04 → 帳單年月 2026-01（以結帳日當月為準）');
  assert.equal(r.statementDue, 46299, '應繳金額要讀自帳單表頭的「本期應繳總金額」');
  assert.ok(r.transactions.length >= 2, '明細照樣要解析得出來');
});

test('免選卡預覽（自動歸卡那條路）也要交出這兩個值', async () => {
  const r = await previewAuto(taishinXlsxB64());
  assert.ok(r.resolvedCard, '末四碼唯一命中＋機構認得出來＋那張卡的發卡行對得上→自動歸卡');
  assert.equal(r.statementMonth, '2026-01');
  assert.equal(r.statementDue, 46299);
});

test('對卡判定（階段三缺口 M4）：同末四碼兩張卡→不自動選、回候選；末四碼沒中且唯一同行卡登記另一組→衝突退手選', async () => {
  // 補發卡情境：兩張卡同末四碼。若回歸成「自動選第一張」＝帳單匯錯卡、跨卡去重失效、同筆消費重複計入分析。
  store.save({ ...store.emptyDb(), cards: [
    { id: 'c1', name: '台新舊卡', type: 'credit', issuer: '台新銀行', lastFour: '1234' },
    { id: 'c2', name: '台新補發卡', type: 'credit', issuer: '台新銀行', lastFour: '1234' },
  ] });
  const r = await previewAuto(taishinXlsxB64());
  assert.equal(r.resolvedCard, null, '同末四碼多卡＝系統不可硬猜');
  assert.deepEqual(r.candidates.map((/** @type {any} */ c) => c.id).sort(), ['c1', 'c2'], '兩張都要進候選讓使用者選');
  // ⚠️ 這裡原本釘著「帳單末四碼 1234 對不到 9999、但該銀行只有這一張 → 自動歸它」——
  //    那正是 Grok 複審後掃 2026-08-28 抓到的缺口（帳單自己印的數字與卡片登記的數字明顯
  //    衝突、卻照樣自動），已改成衝突退手選（守門與取捨＝previewAuto 的末四碼衝突註解；
  //    主考題＝題名關鍵字「帳單印的末四碼庫裡誰都對不上」一族），本題後半跟著改口。
  store.save({ ...store.emptyDb(), cards: [
    { id: 'c9', name: '台新唯一卡', type: 'credit', issuer: '台新銀行', lastFour: '9999' },
  ] });
  const r2 = await previewAuto(taishinXlsxB64());
  assert.equal(r2.resolvedCard, null, '帳單印 1234、唯一同行卡登記 9999＝衝突 ⇒ 退手選');
  assert.deepEqual(r2.candidates.map((/** @type {any} */ c) => c.id), ['c9'], '那張同行卡要進候選');
});

test('整條管線：解析 → 預覽 → 匯入 → 批次列表，四棒都要把值傳下去', async () => {
  // 完全照前端的做法：從預覽的回應拿值，再回送給匯入
  const pre = await previewForCard('card1', taishinXlsxB64());
  await importRows('card1', pre.transactions, pre.statementMonth || '', pre.statementDue ?? null);

  const batches = await listBatches();
  assert.equal(batches.length, 1);
  assert.equal(batches[0].stmtMonth, '2026-01', '批次列表要顯示真正的帳單年月，不是退回「推估」');
  assert.equal(batches[0].stmtDue, 46299, '批次列表要顯示應繳金額，不是「—」');
  assert.equal(batches[0].count, 2);

  // 而且要真的存進每一筆交易（listBatches 是從交易聚合出來的）
  const txs = store.load().transactions || [];
  assert.ok(txs.every(t => t.stmtMonth === '2026-01'), '每一筆都要帶帳單期別');
  assert.ok(txs.every(t => t.stmtDue === 46299), '每一筆都要帶應繳金額');
});

test('繳款截止日也要四棒傳下去：解析 → 預覽 → 匯入 → 批次列表（總覽付款時間軸靠它對卡片的繳款日）', async () => {
  // 試算表那條路（parseStatementFromXlsx）：表頭「繳款截止日：115/01/20」
  const pre = await previewForCard('card1', taishinXlsxB64());
  assert.equal(pre.statementDueDate, '2026-01-20', '指定卡片的預覽要交出截止日');
  const auto = await previewAuto(taishinXlsxB64());
  assert.equal(auto.statementDueDate, '2026-01-20', '免選卡預覽也要交出截止日');
  // 完全照前端的做法：從預覽的回應拿值，再回送給匯入
  await importRows('card1', pre.transactions, pre.statementMonth || '', pre.statementDue ?? null, { statementDueDate: pre.statementDueDate });
  const txs = store.load().transactions || [];
  assert.ok(txs.length >= 2 && txs.every(t => t.stmtDueDate === '2026-01-20'), '每一筆都要帶截止日');
  assert.equal((await listBatches())[0].stmtDueDate, '2026-01-20', '匯入紀錄要列出截止日');
});

test('繳款截止日｜PDF 那條路（parseStatementFromLines）也交得出來；讀不到＝空字串、不寫欄位', async () => {
  const pdf = (/** @type {string[][]} */ head) => Buffer.from(cjkPdf([['台新國際商業銀行 信用卡消費明細'], ...head,
    ['115/10/05', '115/10/07', '星巴克南港店', '320']], { fontSize: 8, colGap: 24 })).toString('base64');
  const withDue = await previewForCard('card1', pdf([['帳單結帳日：115/10/04 繳款截止日：115/10/20']]));
  assert.equal(withDue.statementDueDate, '2026-10-20');
  const noDue = await previewForCard('card1', pdf([['帳單結帳日：115/10/04']]));
  assert.equal(noDue.statementDueDate, '', '讀不到＝空字串（匯入紀錄顯示「—」）');
  await importRows('card1', noDue.transactions, noDue.statementMonth || '', noDue.statementDue ?? null, { statementDueDate: noDue.statementDueDate });
  const t = (store.load().transactions || [])[0];
  assert.ok(t && !('stmtDueDate' in t), '讀不到就不寫欄位，不要塞空字串進資料');
});

test('繳款截止日｜PDF 同一列分格：「下期」跟標籤分在兩格、截止日空著旁邊格是結帳日，預覽都交空字串', async () => {
  const pdf = (/** @type {string[][]} */ head) => Buffer.from(cjkPdf([['台新國際商業銀行 信用卡消費明細'], ...head,
    ['115/10/05', '115/10/07', '星巴克南港店', '320']], { fontSize: 8, colGap: 24 })).toString('base64');
  const control = await previewForCard('card1', pdf([['帳單結帳日：115/10/04', '繳款截止日：115/10/20']]));
  assert.equal(control.statementDueDate, '2026-10-20', '對照：同一列分兩格、本期的截止日照讀');
  const nextPeriod = await previewForCard('card1', pdf([['帳單結帳日：115/10/04', '下期', '繳款截止日：115/11/20']]));
  assert.equal(nextPeriod.statementDueDate, '', '「下期」在另一格也要認得');
  const empty = await previewForCard('card1', pdf([['繳款截止日：--', '結帳日 115/10/20']]));
  assert.equal(empty.statementDueDate, '', '截止日空著時不借旁邊格的日期');
});

test('繳款截止日｜Codex r2 兩種寫法（括號裡的「下期」、「下期（11月）」開頭）：PDF 與試算表都讀不到，時間軸寫「查看帳單」；同一個日期寫成一般標籤照掛', async () => {
  // 結帳日 115/10/25 → 截止日 115/11/20 只隔 26 天，結帳日天數檢查放行：這一題擋下來的只能是前文與括號的判準
  const head = (/** @type {string} */ label) => [['帳單結帳日：115/10/25'], [label], ['本期應繳總金額：320']];
  const pdf = (/** @type {string} */ label) => Buffer.from(cjkPdf([['台新國際商業銀行 信用卡消費明細'], ...head(label),
    ['115/10/05', '115/10/07', '星巴克南港店', '320']], { fontSize: 8, colGap: 24 })).toString('base64');
  const xlsx = (/** @type {string} */ label) => {
    const aoa = [['台新銀行 2026/10 信用卡明細'], ...head(label), ['卡號末四碼 1234'], ['消費日', '入帳日', '說明', '', '金額', '', '', '外幣'],
      ['2026/10/05', '2026/10/07', '星巴克', '', '320', '', '', '']];
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(aoa), 'Sheet1');
    return Buffer.from(new Uint8Array(XLSX.write(wb, { type: 'array', bookType: 'xlsx' }))).toString('base64');
  };
  const run = async (/** @type {string} */ b64) => {
    store.save({ ...store.emptyDb(),
      cards: [{ id: 'card1', name: '台新Richart卡', type: 'credit', issuer: '台新銀行', lastFour: '1234', dueDay: 20 }] });
    const pre = await previewForCard('card1', b64);
    await importRows('card1', pre.transactions, pre.statementMonth || '', pre.statementDue ?? null, { statementDueDate: pre.statementDueDate });
    const card = computeUpcomingPayments(store.load(), new Date(2026, 10, 10)).items.find(i => i.kind === 'card');
    return { dueDate: pre.statementDueDate, due: pre.statementDue, date: card?.date, amount: card?.amount };
  };
  for (const [name, build] of /** @type {const} */ ([['PDF', pdf], ['試算表', xlsx]])) {
    const control = await run(build('繳款截止日：115/11/20'));
    assert.deepEqual(control, { dueDate: '2026-11-20', due: 320, date: '2026-11-20', amount: 320 }, `${name}｜對照：一般標籤讀得到、時間軸掛上 320`);
    for (const label of ['繳款截止日（下期）115/11/20', '下期（11月）繳款截止日：115/11/20']) {
      const r = await run(build(label));
      assert.equal(r.dueDate, '', `${name}｜${label}：預覽交空字串`);
      assert.equal(r.date, '2026-11-20', `${name}｜${label}：卡片照樣排在 11/20`);
      assert.equal(r.amount, null, `${name}｜${label}：查看帳單`);
    }
  }
});

test('繳款截止日｜日期後面另一格是巢狀括號（Antigravity #781 掃描第 2 條）：PDF 與試算表都讀不到，時間軸寫「查看帳單」', async () => {
  // 日期一格、括號另一格：併成同一行時兩格之間多出空白，判準要跳過空白再看括號。結帳日 115/10/04 → 10/20 在天數窗口內
  const pdf = (/** @type {string[][]} */ head) => Buffer.from(cjkPdf([['台新國際商業銀行 信用卡消費明細'], ['帳單結帳日：115/10/04'], ...head,
    ['本期應繳總金額：320'], ['115/10/05', '115/10/07', '星巴克南港店', '320']], { fontSize: 8, colGap: 24 })).toString('base64');
  const xlsx = (/** @type {string[][]} */ head) => {
    const aoa = [['台新銀行 2026/10 信用卡明細'], ['帳單結帳日：115/10/04'], ...head, ['本期應繳總金額：320'], ['卡號末四碼 1234'],
      ['消費日', '入帳日', '說明', '', '金額', '', '', '外幣'], ['2026/10/05', '2026/10/07', '星巴克', '', '320', '', '', '']];
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(aoa), 'Sheet1');
    return Buffer.from(new Uint8Array(XLSX.write(wb, { type: 'array', bookType: 'xlsx' }))).toString('base64');
  };
  const run = async (/** @type {string} */ b64) => {
    store.save({ ...store.emptyDb(),
      cards: [{ id: 'card1', name: '台新Richart卡', type: 'credit', issuer: '台新銀行', lastFour: '1234', dueDay: 20 }] });
    const pre = await previewForCard('card1', b64);
    await importRows('card1', pre.transactions, pre.statementMonth || '', pre.statementDue ?? null, { statementDueDate: pre.statementDueDate });
    const r = computeUpcomingPayments(store.load(), new Date(2026, 9, 10));
    const card = r.items.find(i => i.kind === 'card');
    return { dueDate: pre.statementDueDate, due: pre.statementDue, date: card?.date, amount: card?.amount, total: r.total };
  };
  for (const [name, build] of /** @type {const} */ ([['PDF', pdf], ['試算表', xlsx]])) {
    assert.deepEqual(await run(build([['繳款截止日：115/10/20', '（星期二）']])), { dueDate: '2026-10-20', due: 320, date: '2026-10-20', amount: 320, total: 320 },
      `${name}｜對照：另一格是星期照掛`);
    assert.deepEqual(await run(build([['繳款截止日：115/10/20', '（下期（11月））']])), { dueDate: '', due: 320, date: '2026-10-20', amount: null, total: 0 },
      `${name}｜另一格是巢狀括號：預覽交空字串、查看帳單`);
  }
});

test('繳款截止日｜Codex r3 兩種寫法（日期拆在兩行、兩處都能定的日期不同）：PDF 與試算表都讀不到，時間軸寫「查看帳單」', async () => {
  // 結帳日 115/10/04 → 截止日 10/20、10/21 都在天數窗口內：擋下來的只能是「同一行」與「恰好一個」兩條
  const pdf = (/** @type {string[][]} */ head) => Buffer.from(cjkPdf([['台新國際商業銀行 信用卡消費明細'], ['帳單結帳日：115/10/04'], ...head,
    ['本期應繳總金額：320'], ['115/10/05', '115/10/07', '星巴克南港店', '320']], { fontSize: 8, colGap: 24 })).toString('base64');
  const xlsx = (/** @type {string[][]} */ head) => {
    const aoa = [['台新銀行 2026/10 信用卡明細'], ['帳單結帳日：115/10/04'], ...head, ['本期應繳總金額：320'], ['卡號末四碼 1234'],
      ['消費日', '入帳日', '說明', '', '金額', '', '', '外幣'], ['2026/10/05', '2026/10/07', '星巴克', '', '320', '', '', '']];
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(aoa), 'Sheet1');
    return Buffer.from(new Uint8Array(XLSX.write(wb, { type: 'array', bookType: 'xlsx' }))).toString('base64');
  };
  const run = async (/** @type {string} */ b64) => {
    store.save({ ...store.emptyDb(),
      cards: [{ id: 'card1', name: '台新Richart卡', type: 'credit', issuer: '台新銀行', lastFour: '1234', dueDay: 20 }] });
    const pre = await previewForCard('card1', b64);
    await importRows('card1', pre.transactions, pre.statementMonth || '', pre.statementDue ?? null, { statementDueDate: pre.statementDueDate });
    const r = computeUpcomingPayments(store.load(), new Date(2026, 9, 10));
    const card = r.items.find(i => i.kind === 'card');
    return { dueDate: pre.statementDueDate, due: pre.statementDue, date: card?.date, amount: card?.amount, total: r.total };
  };
  for (const [name, build] of /** @type {const} */ ([['PDF', pdf], ['試算表', xlsx]])) {
    assert.deepEqual(await run(build([['繳款截止日：115/10/20']])), { dueDate: '2026-10-20', due: 320, date: '2026-10-20', amount: 320, total: 320 },
      `${name}｜對照：同一行的完整日期讀得到、時間軸掛上 320`);
    assert.deepEqual(await run(build([['繳款截止日：115/10/20'], ['本期繳款截止日：115/10/20']])), { dueDate: '2026-10-20', due: 320, date: '2026-10-20', amount: 320, total: 320 },
      `${name}｜對照：兩處都能定、日期相同照掛`);
    for (const [label, head] of /** @type {const} */ ([
      ['日期拆在兩行（下一行是紅利點數）', [['繳款截止日：115/10/'], ['20 點紅利待兌換']]],
      ['兩處都能定、日期不同', [['繳款截止日：115/10/20'], ['本期繳款截止日：115/10/21']]],
    ])) {
      const r = await run(build(head.map(row => [...row])));
      assert.equal(r.dueDate, '', `${name}｜${label}：預覽交空字串`);
      assert.equal(r.date, '2026-10-20', `${name}｜${label}：卡片照樣排在 10/20`);
      assert.equal(r.amount, null, `${name}｜${label}：查看帳單`);
      assert.equal(r.total, 0, `${name}｜${label}：合計不含它`);
    }
  }
});

test('繳款截止日｜同一張卡先匯原版、再匯退款後的更正版（應繳變負數）：時間軸不可只剩舊的正數', async () => {
  const xlsx = (/** @type {string} */ due, /** @type {string[][]} */ rows) => {
    const aoa = [['台新銀行 2026/12 信用卡明細'], ['帳單結帳日：115/12/04', '', '繳款截止日：115/12/20'], ['本期應繳總金額', '', due],
      ['卡號末四碼 1234'], ['消費日', '入帳日', '說明', '', '金額', '', '', '外幣'], ...rows];
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(aoa), 'Sheet1');
    return Buffer.from(new Uint8Array(XLSX.write(wb, { type: 'array', bookType: 'xlsx' }))).toString('base64');
  };
  const buys = [['2026/11/22', '2026/11/23', '家電行', '', '10000', '', '', ''], ['2026/11/25', '2026/11/26', '電腦行', '', '13456', '', '', '']];
  store.save({ ...store.emptyDb(),
    cards: [{ id: 'card1', name: '台新Richart卡', type: 'credit', issuer: '台新銀行', lastFour: '1234', dueDay: 20 }] });
  const send = async (/** @type {string} */ b64) => {
    const pre = await previewForCard('card1', b64);
    assert.equal(pre.statementDueDate, '2026-12-20');
    return importRows('card1', pre.transactions, pre.statementMonth || '', pre.statementDue ?? null, { statementDueDate: pre.statementDueDate });
  };
  await send(xlsx('NT$23,456', buys));
  const now = new Date(2026, 11, 10);
  assert.equal(computeUpcomingPayments(store.load(), now).items.find(i => i.kind === 'card')?.amount, 23456, '對照：只有原版時掛上原版的應繳金額');
  await send(xlsx('-500', [...buys, ['2026/12/01', '2026/12/02', '電腦行退款', '', '-23956', '', '', '']]));
  const dues = new Set((store.load().transactions || []).map(t => t.stmtDue));
  assert.ok(dues.has(23456) && dues.has(-500), '對照：原版的列被當成重複跳過，帳上同時留著兩份應繳金額');
  const card = computeUpcomingPayments(store.load(), now).items.find(i => i.kind === 'card');
  assert.equal(card?.amount, null, '兩份應繳金額不同（一正一負）＝不知道哪個對，寫「查看帳單」');
});

// 更正版帳單（stmtDueAlt）：Fable 裁示 https://github.com/teacherjung/personal-finance-webapp/pull/781#issuecomment-7793888046
// 夾具＝合成的台新官網 XLSX，同卡同一個截止日，明細兩筆（10000＋13456），應繳金額依題目換。
const BUYS = [['2026/11/22', '2026/11/23', '家電行', '', '10000', '', '', ''], ['2026/11/25', '2026/11/26', '電腦行', '', '13456', '', '', '']];
const dueXlsx = (/** @type {string} */ due, /** @type {string[][]} */ rows = BUYS, /** @type {string} */ dueDate = '115/12/20', /** @type {string} */ closing = '115/12/04') => {
  const aoa = [['台新銀行 2026/12 信用卡明細'], [`帳單結帳日：${closing}`, '', `繳款截止日：${dueDate}`], ['本期應繳總金額', '', due],
    ['卡號末四碼 1234'], ['消費日', '入帳日', '說明', '', '金額', '', '', '外幣'], ...rows];
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(aoa), 'Sheet1');
  return Buffer.from(new Uint8Array(XLSX.write(wb, { type: 'array', bookType: 'xlsx' }))).toString('base64');
};
const NOW_DEC = new Date(2026, 11, 10);
const resetCards = () => store.save({ ...store.emptyDb(), cards: [
  { id: 'card1', name: '台新Richart卡', type: 'credit', issuer: '台新銀行', lastFour: '1234', dueDay: 20 },
  { id: 'card2', name: '另一張卡', type: 'credit', issuer: '台新銀行', lastFour: '5678' },
  { id: 'card3', name: '第三張卡', type: 'credit', issuer: '台新銀行', lastFour: '9012' }] });
/** 照前端的做法：用要匯入的那張卡預覽 → 把預覽的列（含已存在的列，等於使用者手動勾了）送去匯入。 */
const sendDue = async (/** @type {string} */ b64, /** @type {string} */ cardId = 'card1', /** @type {any} */ over = {}) => {
  const pre = await previewForCard(cardId, b64);
  return importRows(cardId, pre.transactions, pre.statementMonth || '', 'statementDue' in over ? over.statementDue : (pre.statementDue ?? null),
    { statementDueDate: 'statementDueDate' in over ? over.statementDueDate : pre.statementDueDate });
};
const cardItem = () => computeUpcomingPayments(store.load(), NOW_DEC).items.find(i => i.kind === 'card' && i.id === 'card1');
const txsOf = (/** @type {string} */ cardId) => (store.load().transactions || []).filter(t => String(t.stmtRef || '').startsWith(`${cardId}|`));

test('繳款截止日｜更正版的明細全部重複（0 筆寫入）、應繳金額不同：既有明細記下 stmtDueAlt，時間軸寫「查看帳單」；stmtDue 與匯入紀錄不變', async () => {
  for (const [label, corrected, value] of /** @type {const} */ ([['正數', 'NT$33,456', 33456], ['負數', '-500', -500]])) {
    resetCards();
    const first = await sendDue(dueXlsx('NT$23,456'));
    assert.equal(first.imported, 2);
    assert.equal(cardItem()?.amount, 23456, `${label}｜對照：只有原版時掛上原版的應繳金額`);
    const batchesBefore = JSON.stringify(await listBatches());
    const before = computeUpcomingPayments(store.load(), NOW_DEC);
    const again = await sendDue(dueXlsx(corrected));
    assert.deepEqual([again.imported, again.skipped], [0, 2], `${label}｜明細全部判成重複`);
    assert.ok(txsOf('card1').every(t => t.stmtDue === 23456 && t.stmtDueAlt === value), `${label}｜每一筆都記下新金額、stmtDue 不動`);
    const r = computeUpcomingPayments(store.load(), NOW_DEC);
    assert.equal(cardItem()?.amount, null, `${label}｜查看帳單`);
    assert.equal(r.unknownAmountCount, before.unknownAmountCount + 1, `${label}｜多一筆「查看帳單」`);
    assert.equal(r.total, before.total - 23456, `${label}｜合計不含它`);
    assert.equal(JSON.stringify(await listBatches()), batchesBefore, `${label}｜匯入紀錄照舊顯示原金額`);
  }
});

test('繳款截止日｜順序反過來（先 33456 再 23456）一樣查看帳單；同金額重匯不記、照掛', async () => {
  resetCards();
  await sendDue(dueXlsx('NT$33,456'));
  await sendDue(dueXlsx('NT$23,456'));
  assert.ok(txsOf('card1').every(t => t.stmtDue === 33456 && t.stmtDueAlt === 23456));
  assert.equal(cardItem()?.amount, null);
  resetCards();
  await sendDue(dueXlsx('NT$23,456'));
  const again = await sendDue(dueXlsx('NT$23,456'));
  assert.equal(again.imported, 0);
  assert.ok(txsOf('card1').every(t => !('stmtDueAlt' in t)), '同金額重匯不記');
  assert.equal(cardItem()?.amount, 23456, '對照：照掛');
});

test('繳款截止日｜界線：這次沒帶應繳金額、截止日不是真日子、截止日跟原來不同，都不記（時間軸照舊顯示原金額）；更正版有新增明細但截止日沒讀到也照舊；一筆明細都沒有的帳單應繳金額沒地方存', async () => {
  for (const [label, xlsx, over] of /** @type {const} */ ([
    ['沒帶應繳金額', dueXlsx('NT$33,456'), { statementDue: null }],
    ['截止日不是真日子', dueXlsx('NT$33,456'), { statementDueDate: '2026-12-32' }],
    ['截止日跟原來不同', dueXlsx('NT$33,456', BUYS, '115/12/21'), {}],
  ])) {
    resetCards();
    await sendDue(dueXlsx('NT$23,456'));
    const r = await sendDue(xlsx, 'card1', over);
    assert.equal(r.imported, 0, `${label}｜前提：明細全部重複`);
    assert.ok(txsOf('card1').every(t => !('stmtDueAlt' in t)), `${label}｜不記`);
    assert.equal(cardItem()?.amount, 23456, `${label}｜時間軸照舊顯示原金額（界線，寫在契約）`);
  }
  // 更正版有新增明細、但截止日沒讀到：新明細不參與時間軸，照舊顯示原金額
  resetCards();
  await sendDue(dueXlsx('NT$23,456'));
  const withNew = await sendDue(dueXlsx('NT$33,456', [...BUYS, ['2026/12/01', '2026/12/02', '雜貨店', '', '10000', '', '', '']]), 'card1', { statementDueDate: '' });
  assert.equal(withNew.imported, 1, '前提：有新增明細');
  assert.equal(cardItem()?.amount, 23456, '更正版截止日沒讀到＝照舊顯示原金額（界線）');
  // 一筆明細都沒有、卡上也沒有同截止日明細：應繳金額沒有地方存（界線）
  resetCards();
  const empty = await importRows('card1', [], '2026-11', 23456, { statementDueDate: '2026-12-20' });
  assert.equal(empty.imported, 0);
  assert.equal(cardItem()?.amount, null, '沒有明細可帶應繳金額＝查看帳單');
});

/** 同卡上一期的帳單：結帳日 115/11/04、截止日 115/11/20、應繳 12,345，一筆書店（Codex #781 r5#1：結帳日沒跟著換的話，11/20 會被天數檢查擋掉、根本沒存進去）。 */
const prevPeriodXlsx = () => dueXlsx('NT$12,345', [['2026/10/22', '2026/10/23', '書店', '', '500', '', '', '']], '115/11/20', '115/11/04');
/** 卡 1 上一期那一筆：先確認真的存進去、帶著自己的截止日與應繳金額，比對才不會落在空集合上。 */
const prevRowsOf = (/** @type {any[]} */ all) => all.filter(t => String(t.stmtRef).startsWith('card1|') && t.stmtDueDate === '2026-11-20');
const assertPrevIntact = (/** @type {any[]} */ all, /** @type {string} */ what) => {
  const rows = prevRowsOf(all);
  assert.equal(rows.length, 1, `${what}｜上一期那一筆在、截止日是 2026-11-20`);
  assert.equal(rows[0].stmtDue, 12345, `${what}｜應繳金額是原值`);
  assert.ok(!('stmtDueAlt' in rows[0]), `${what}｜沒有被記上 stmtDueAlt`);
};

test('繳款截止日｜只記同一張卡、同一個截止日的明細：別張卡、同卡別的截止日都不動', async () => {
  resetCards();
  await sendDue(dueXlsx('NT$23,456'));
  assert.equal((await sendDue(prevPeriodXlsx())).imported, 1, '前提：同卡上一期匯進一筆');
  assertPrevIntact(store.load().transactions || [], '前提');
  await sendDue(dueXlsx('NT$23,456'), 'card2');               // 別張卡、同一個截止日
  const r = await sendDue(dueXlsx('NT$33,456'));
  assert.equal(r.imported, 0);
  const all = store.load().transactions || [];
  const cur = all.filter(t => String(t.stmtRef).startsWith('card1|') && t.stmtDueDate === '2026-12-20');
  assert.ok(cur.length === 2 && cur.every(t => t.stmtDueAlt === 33456), '前提：這一期記了');
  assertPrevIntact(all, '同卡別的截止日不動');
  assert.ok(all.filter(t => String(t.stmtRef).startsWith('card2|')).length === 2 && all.filter(t => String(t.stmtRef).startsWith('card2|')).every(t => !('stmtDueAlt' in t)), '別張卡不動');
});

test('繳款截止日｜這次有新增明細時不記 stmtDueAlt（衝突由新明細自己的應繳金額帶著）；刪掉原批再重匯更正版＝顯示更正後的金額', async () => {
  resetCards();
  await sendDue(dueXlsx('NT$23,456'));
  const withNew = await sendDue(dueXlsx('NT$33,456', [...BUYS, ['2026/12/01', '2026/12/02', '雜貨店', '', '10000', '', '', '']]));
  assert.equal(withNew.imported, 1);
  assert.ok((store.load().transactions || []).every(t => !('stmtDueAlt' in t)), '有新增明細＝不記');
  assert.equal(cardItem()?.amount, null, '對照：兩批應繳金額不同照樣衝突');
  // 復原路：原版的那份匯入紀錄刪掉、再把更正版匯一次
  resetCards();
  const orig = await sendDue(dueXlsx('NT$23,456'));
  await sendDue(dueXlsx('NT$33,456'));
  assert.equal(cardItem()?.amount, null, '前提：記號留著時查看帳單');
  await deleteBatch(orig.batchId);
  const redo = await sendDue(dueXlsx('NT$33,456'));
  assert.equal(redo.imported, 2);
  assert.equal(cardItem()?.amount, 33456, '刪掉原批再重匯＝顯示更正後的金額');
  assert.ok(txsOf('card1').every(t => !('stmtDueAlt' in t)));
});

// 整批改卡（reassignBatch）撞到重複列：Fable 裁示 https://github.com/teacherjung/personal-finance-webapp/pull/781#issuecomment-7795739881
/** 手做的帳單明細（改卡考題要的「同一批各列帶不同值」「舊明細沒有截止日」正常匯入做不出來）。over 裡給 undefined＝拿掉那個欄位。 */
const billRow = (/** @type {string} */ cardId, /** @type {string} */ date, /** @type {number} */ amount, /** @type {string} */ desc, /** @type {any} */ over = {}) => {
  /** @type {any} */
  const t = { id: `t-${cardId}-${date}-${amount}-${desc}`, date, type: 'expense', category: '購物', amount, account: cardId, ledger: 'card', source: 'stmt',
    stmtRef: `${cardId}|${date}|${amount}|${desc}`, importBatch: 'bOld', stmtMonth: '2026-11', stmtDue: 23456, stmtDueDate: '2026-12-20', ...over };
  for (const k of Object.keys(t)) if (t[k] === undefined) delete t[k];
  return t;
};
const seedRows = (/** @type {any[]} */ rows) => { const db = store.load(); db.transactions = rows; store.save(db); };
const batchOf = async (/** @type {string} */ id) => JSON.stringify((await listBatches()).find(b => b.batchId === id));

test('卡名存成一轉字串就拋錯的物件：整批改到那張卡、匯入紀錄都拿到空的卡名，不把那個物件寫進明細', async () => {
  const bomb = JSON.parse('{"toString":null}');   // 經 API 或備份存得進來
  store.save({ ...store.emptyDb(), cards: [{ id: 'card1', name: bomb, type: 'credit' }] });
  seedRows([billRow('card2', '2026-11-05', 70, '合成店', { importBatch: 'bMove' }), billRow('card2', '2026-11-06', 77, '合成店', { importBatch: 'bOld', account: bomb })]);
  assert.deepEqual((await listBatches()).map(b => [b.batchId, b.cardName]).sort(), [['bMove', 'card2'], ['bOld', '']], '前提：讀得到卡名的照寫；讀不出來的留空');
  const r = await reassignBatch('bMove', 'card1');
  assert.deepEqual([r.moved, r.cardName, store.load().transactions.find((/** @type {any} */ t) => t.importBatch === 'bMove').account], [1, '', '']);
});

test('匯入、整批改到那張卡、匯入紀錄寫的都是畫面上的卡名，卡名存成清單、數字或是非值（備份裡才會有）也一樣；存成物件的看不出是哪一張，留空白', async () => {
  for (const [name, text] of /** @type {[any, string][]} */ ([['甲卡', '甲卡'], [['甲卡'], '甲卡'], [7, '7'], [true, 'true'], [{ label: '甲卡' }, ''], [[{ label: '甲卡' }], '']])) {
    store.save({ ...store.emptyDb(), cards: [{ id: 'card1', name, type: 'credit' }] });
    // 後一筆：備份裡的明細，帳戶名本來就存成那樣
    seedRows([billRow('card2', '2026-11-05', 70, '合成店', { importBatch: 'bMove' }), billRow('card1', '2026-11-06', 77, '合成店', { importBatch: 'bOld', account: name })]);
    const db = store.load(), done = importRowsToDb(db, db.cards[0], [{ date: '2026-11-07', desc: '合成店', amount: 7, category: '其他', stmtRef: 'card1|2026-11-07|7|合成店' }], '2026-11', null);
    store.save(db);
    const moved = await reassignBatch('bMove', 'card1');
    assert.deepEqual([done.imported, done.cardName, moved.moved, moved.cardName], [1, text, 1, text]);
    assert.deepEqual([store.load().transactions.map((/** @type {any} */ t) => t.account), (await listBatches()).map(b => b.cardName)], [[text, name, text], [text, text, text]]);
  }
});

test('匯入紀錄帶著現在是哪一張卡（兩張卡同名才分得出來），整批改卡之後跟著換；卡片改過名稱的，整批改到同一張，就換成新的卡名', async () => {
  store.save({ ...store.emptyDb(), cards: [{ id: 'card1', name: '甲卡', type: 'credit' }, { id: 'card2', name: '甲卡', type: 'credit' }] });
  seedRows([billRow('card2', '2026-11-05', 70, '合成店', { account: '改名前的卡' })]);
  const now = async () => (await listBatches()).map(b => [b.cardId, b.cardName]);
  assert.deepEqual(await now(), [['card2', '改名前的卡']]);
  assert.equal((await reassignBatch('bOld', 'card2')).moved, 1);
  assert.deepEqual(await now(), [['card2', '甲卡']]);
  await reassignBatch('bOld', 'card1');
  assert.deepEqual(await now(), [['card1', '甲卡']]);
});

test('繳款截止日｜整批改卡時明細全撞重複（Codex r3#2）：被丟掉的那幾筆帶的不同應繳金額記在原卡明細的 stmtDueAlt，時間軸寫「查看帳單」；stmtDue、匯入紀錄、回傳值不變', async () => {
  for (const corrected of [33456, -500]) {
    resetCards();
    const orig = await sendDue(dueXlsx('NT$23,456'));
    const wrong = await sendDue(dueXlsx(corrected < 0 ? '-500' : 'NT$33,456'), 'card2');   // 更正版誤匯到別張卡
    assert.equal(wrong.imported, 2, '前提：誤匯到別張卡時兩筆都寫進去');
    const before = computeUpcomingPayments(store.load(), NOW_DEC);
    assert.equal(cardItem()?.amount, 23456, `${corrected}｜對照：改卡之前原卡只看得到原版的金額`);
    const batchBefore = await batchOf(orig.batchId);
    const r = await reassignBatch(wrong.batchId, 'card1');
    assert.deepEqual(Object.keys(r).sort(), ['cardName', 'dropped', 'moved', 'ok'], '回傳值不加欄位');
    assert.equal(r.cardName, '台新Richart卡', '讀得到的卡名照原樣回');
    assert.deepEqual([r.moved, r.dropped], [0, 2], '前提：兩筆都撞到原卡的重複列');
    const rows = txsOf('card1');
    assert.equal(rows.length, 2, '筆數不變');
    assert.ok(rows.every(t => t.stmtDue === 23456 && t.stmtDueAlt === corrected && t.stmtDueDate === '2026-12-20'),
      `${corrected}｜原卡每一筆 stmtDue、截止日不動，stmtDueAlt 是更正版的金額`);
    const after = computeUpcomingPayments(store.load(), NOW_DEC);
    assert.equal(cardItem()?.amount, null, `${corrected}｜查看帳單`);
    assert.equal(after.unknownAmountCount, before.unknownAmountCount + 1, '多一筆「查看帳單」');
    assert.equal(after.total, before.total - 23456, '合計不含它');
    assert.equal(await batchOf(orig.batchId), batchBefore, '原卡那一批的匯入紀錄不變');
  }
  // 被丟掉的那幾筆身上帶的是 stmtDueAlt（誤匯的卡上先匯了原版、又匯了全部重複的更正版）
  resetCards();
  await sendDue(dueXlsx('NT$23,456'));
  const wrong2 = await sendDue(dueXlsx('NT$23,456'), 'card2');
  await sendDue(dueXlsx('NT$33,456'), 'card2');
  assert.ok(txsOf('card2').every(t => t.stmtDueAlt === 33456), '前提：誤匯的卡上記著更正版的金額');
  const r2 = await reassignBatch(wrong2.batchId, 'card1');
  assert.deepEqual([r2.moved, r2.dropped], [0, 2]);
  assert.ok(txsOf('card1').every(t => t.stmtDue === 23456 && t.stmtDueAlt === 33456), '被丟掉的那幾筆記著的不同金額也要留下');
  assert.equal(cardItem()?.amount, null);
  // 對照：被丟掉的那幾筆金額一樣＝沒有衝突，照掛、不記
  resetCards();
  await sendDue(dueXlsx('NT$23,456'));
  const same = await sendDue(dueXlsx('NT$23,456'), 'card2');
  await reassignBatch(same.batchId, 'card1');
  assert.equal(cardItem()?.amount, 23456, '金額一樣＝照掛');
  assert.ok(txsOf('card1').every(t => !('stmtDueAlt' in t)), '金額一樣不記');
});

test('繳款截止日｜整批改卡部分重複（更正版多一筆新消費）：搬過去的那一筆帶著更正後的金額，原卡舊明細不記；刪掉搬過去那一批就回到原金額', async () => {
  resetCards();
  await sendDue(dueXlsx('NT$23,456'));
  const wrong = await sendDue(dueXlsx('NT$33,456', [...BUYS, ['2026/12/01', '2026/12/02', '雜貨店', '', '10000', '', '', '']]), 'card2');
  const r = await reassignBatch(wrong.batchId, 'card1');
  assert.deepEqual([r.moved, r.dropped], [1, 2], '前提：一筆搬過去、兩筆撞重複');
  assert.equal(cardItem()?.amount, null, '搬過去的那一筆帶著 33456：查看帳單');
  assert.ok(txsOf('card1').filter(t => t.importBatch !== wrong.batchId).every(t => !('stmtDueAlt' in t)), '證據有明細帶著＝原卡舊明細不記');
  await deleteBatch(wrong.batchId);
  assert.equal(cardItem()?.amount, 23456, '刪掉搬過去那一批＝回到原金額（跟匯入有新增明細時一樣）');
});

test('繳款截止日｜整批改卡、同一批各列帶的金額不同（手做資料）：看被丟掉的那幾筆帶的金額有沒有被搬過去的列帶著，不看有沒有搬過去任何一筆', async () => {
  // 一：原卡有同截止日的舊明細；被丟的那一筆帶 33456，搬過去的那一筆帶 23456
  resetCards();
  seedRows([billRow('card1', '2026-11-22', 10000, '家電行'),
    billRow('card2', '2026-11-22', 10000, '家電行', { importBatch: 'bX', stmtDue: 33456 }),
    billRow('card2', '2026-12-01', 500, '雜貨店', { importBatch: 'bX' })]);
  let r = await reassignBatch('bX', 'card1');
  assert.deepEqual([r.moved, r.dropped], [1, 1]);
  assert.equal(cardItem()?.amount, null, '33456 沒被搬過去的列帶著＝要記');
  assert.ok(txsOf('card1').every(t => t.stmtDueAlt === 33456), '原卡舊明細與剛搬過去的那一筆都記');
  // 二：原卡的重複列是舊資料、沒有截止日：同截止日的只有剛搬過去的那一筆，它要被記上（先換掉帳再記）
  resetCards();
  seedRows([billRow('card1', '2026-11-22', 10000, '家電行', { stmtDue: undefined, stmtDueDate: undefined }),
    billRow('card2', '2026-11-22', 10000, '家電行', { importBatch: 'bX', stmtDue: 33456 }),
    billRow('card2', '2026-12-01', 500, '雜貨店', { importBatch: 'bX' })]);
  r = await reassignBatch('bX', 'card1');
  assert.deepEqual([r.moved, r.dropped], [1, 1]);
  const moved = txsOf('card1').find(t => t.importBatch === 'bX');
  assert.equal(moved?.stmtDueAlt, 33456, '剛搬過去的那一筆要記');
  assert.equal(cardItem()?.amount, null);
});

test('繳款截止日｜界線：整批改卡時原卡沒有同截止日、帶應繳金額的明細（舊資料沒有截止日）＝沒地方記，那幾筆一個欄位都沒多', async () => {
  resetCards();
  seedRows([billRow('card1', '2026-11-22', 10000, '家電行', { stmtDue: undefined, stmtDueDate: undefined }),
    billRow('card2', '2026-11-22', 10000, '家電行', { importBatch: 'bX', stmtDue: 33456 })]);
  const before = JSON.stringify(txsOf('card1'));
  const r = await reassignBatch('bX', 'card1');
  assert.deepEqual([r.moved, r.dropped], [0, 1]);
  assert.equal(JSON.stringify(txsOf('card1')), before);
  assert.equal(cardItem()?.amount, null, '原本就讀不到金額');
});

test('繳款截止日｜界線：整批改卡時被丟掉的那幾筆截止日跟原卡不同，不記，照舊顯示原金額', async () => {
  resetCards();
  await sendDue(dueXlsx('NT$23,456'));
  const wrong = await sendDue(dueXlsx('NT$33,456', BUYS, '115/12/21'), 'card2');
  const r = await reassignBatch(wrong.batchId, 'card1');
  assert.deepEqual([r.moved, r.dropped], [0, 2], '前提：明細全撞重複');
  assert.ok(txsOf('card1').every(t => !('stmtDueAlt' in t)));
  assert.equal(cardItem()?.amount, 23456);
});

test('繳款截止日｜界線：被丟掉的那幾筆讀不出應繳金額（只有 stmtDueAlt、沒有截止日），不記', async () => {
  // stmtDue 是文字的那種走不到這裡：存檔時轉得成數字就轉、轉不成就剝掉（lib/schema.js 的 sanitizeDbForWrite）；billDueOf 不轉型那一條由
  // test/upcoming-payments.test.js 的文字金額那格守
  for (const [label, over] of /** @type {const} */ ([
    ['只有 stmtDueAlt', { stmtDue: undefined, stmtDueAlt: 33456 }],
    ['沒有截止日', { stmtDue: 33456, stmtDueDate: undefined }],
  ])) {
    resetCards();
    seedRows([billRow('card1', '2026-11-22', 10000, '家電行'), billRow('card2', '2026-11-22', 10000, '家電行', { importBatch: 'bX', ...over })]);
    const r = await reassignBatch('bX', 'card1');
    assert.deepEqual([r.moved, r.dropped], [0, 1], `${label}｜前提`);
    assert.ok(txsOf('card1').every(t => !('stmtDueAlt' in t)), `${label}｜不記`);
    assert.equal(cardItem()?.amount, 23456, `${label}｜照舊顯示原金額`);
  }
});

test('繳款截止日｜界線：兩邊的截止日都是空字串（schema 的「未設」，備份還原帶得進來），整批改卡撞重複不記', async () => {
  // Antigravity #781 掃描第 4 條：空字串彼此相等，沒擋的話目標卡所有沒有截止日的明細（不分期別）都會被記上 stmtDueAlt
  resetCards();
  seedRows([billRow('card1', '2026-10-22', 500, '書店', { stmtDueDate: '', stmtMonth: '2026-10' }),
    billRow('card1', '2026-11-22', 10000, '家電行', { stmtDueDate: '' }),
    billRow('card2', '2026-11-22', 10000, '家電行', { importBatch: 'bX', stmtDueDate: '', stmtDue: 33456 })]);
  const saved = store.load().transactions || [];
  assert.deepEqual(saved.map(t => t.stmtDueDate), ['', '', ''], '前提：空字串存得進去、沒被剝掉');
  const r = await reassignBatch('bX', 'card1');
  assert.deepEqual([r.moved, r.dropped], [0, 1], '前提：撞重複、丟掉一筆');
  assert.equal(txsOf('card1').length, 2, '前提：目標卡兩筆都在');
  assert.ok(txsOf('card1').every(t => !('stmtDueAlt' in t)), '不記');
});

test('繳款截止日｜整批改卡只記目標卡同截止日的明細：目標卡別的截止日、別張卡同截止日、來源卡留下的其他批都不動', async () => {
  resetCards();
  await sendDue(dueXlsx('NT$23,456'));
  assert.equal((await sendDue(prevPeriodXlsx())).imported, 1, '前提：卡 1 上一期匯進一筆');
  assertPrevIntact(store.load().transactions || [], '前提');
  await sendDue(dueXlsx('NT$23,456'), 'card3');                                                                      // 別張卡同截止日
  await sendDue(dueXlsx('NT$23,456', [['2026/11/28', '2026/11/29', '花店', '', '800', '', '', '']]), 'card2');      // 來源卡的另一批
  const wrong = await sendDue(dueXlsx('NT$33,456'), 'card2');
  assert.equal(wrong.imported, 2);
  await reassignBatch(wrong.batchId, 'card1');
  const all = store.load().transactions || [];
  const on = (/** @type {string} */ c) => all.filter(t => String(t.stmtRef).startsWith(`${c}|`));
  const cur = on('card1').filter(t => t.stmtDueDate === '2026-12-20');
  assert.ok(cur.length === 2 && cur.every(t => t.stmtDueAlt === 33456), '前提：目標卡這一期記了');
  assertPrevIntact(all, '目標卡別的截止日不動');
  assert.ok(on('card3').length === 2 && on('card3').every(t => !('stmtDueAlt' in t)), '別張卡同截止日不動');
  assert.ok(on('card2').length === 1 && on('card2').every(t => !('stmtDueAlt' in t)), '來源卡留下的另一批不動');
});

test('繳款截止日｜對照：整批改卡沒有撞到重複時，搬過去的明細原本帶著的 stmtDueAlt 跟著走', async () => {
  resetCards();
  const orig = await sendDue(dueXlsx('NT$23,456'), 'card2');
  await sendDue(dueXlsx('NT$33,456'), 'card2');
  assert.ok(txsOf('card2').every(t => t.stmtDueAlt === 33456), '前提');
  const r = await reassignBatch(orig.batchId, 'card1');
  assert.deepEqual([r.moved, r.dropped], [2, 0]);
  assert.ok(txsOf('card1').every(t => t.stmtDue === 23456 && t.stmtDueAlt === 33456), '記號跟著明細走');
  assert.equal(cardItem()?.amount, null);
});

/** 正式程式碼的檔案清單（給下面那題掃）。問 git、不自己走訪：被 Git 忽略的副本不該算進來。
 *  擋不住的：考題在 lib/ 放一下就刪、Git 又沒忽略的檔案，一樣會讀到一半不見，所以考題不要往 lib/ 寫東西。
 *  core.quotePath=false：中文檔名才照原樣印，不然認不出 .js。env: gitEnv() 不可省，理由在 lib/git-env.js。
 *  root：考題換成暫存倉庫用。 @param {string} [root] @returns {string[]} */
function libFiles(root = ROOT) {
  const out = execFileSync('git', ['-c', 'core.quotePath=false', 'ls-files', '--cached', '--others', '--exclude-standard', 'lib', 'server.js'], { encoding: 'utf8', cwd: root, env: gitEnv() });
  return out.split('\n').filter(f => f.endsWith('.js')).sort();
}

test('架構題的檔案清單｜向 git 要，繼承到的 GIT_* 帶不去別棵樹', () => {
  const restore = injectDirtyGitEnv();
  try {
    const files = libFiles();
    assert.ok(files.includes('lib/services/statement-import.js') && files.includes('server.js') && files.length > 20, `清單不對（${files.length} 支），架構題會掃到別棵樹、或什麼都沒掃：查 libFiles()，再跑 node --test test/statement-pipeline.test.js`);
  } finally { restore(); }
  assertChildGitEnvClean(assert, 'statement-pipeline 的 libFiles()', () => libFiles());
});

test('架構題的檔案清單｜被 Git 忽略的不列，中文檔名的照列', () => {
  // 誘餌放暫存倉庫：往真的 lib/ 放檔案，會絆倒同時在跑的考題
  const box = mkdtempSync(join(tmpdir(), 'finance-lib-files-'));
  const env = { PATH: process.env.PATH ?? '', HOME: process.env.HOME ?? '' };   // 從零組，理由在檔頭的安全宣告
  const git = (/** @type {string[]} */ ...args) => execFileSync('git', args, { cwd: box, env });
  try {
    git('init', '-q');
    git('config', 'core.quotePath', 'true');   // 電腦自己的 git 設定可能關掉了它，那樣少帶旗標也看不出來
    git('config', 'core.excludesFile', '/dev/null');   // 電腦自己的忽略清單可能剛好寫著 lib/，那樣沒有壞也會紅
    mkdirSync(join(box, 'lib'));
    for (const name of ['plain.js', '中文檔名.js', 'ignored.js']) writeFileSync(join(box, 'lib', name), '');
    writeFileSync(join(box, '.gitignore'), 'ignored.js\n');
    assert.deepEqual(libFiles(box), ['lib/plain.js', 'lib/中文檔名.js']);
  } finally { rmSync(box, { recursive: true, force: true }); }
});

test('架構題｜會把交易明細拿掉的地方寫死：對 .transactions 重新指定的 3 處、deleteItem／replaceCollection 的 3 個呼叫點', () => {
  // 為什麼：同卡同截止日的不同應繳金額掛在明細上（stmtDueAlt），明細被系統丟掉時要照 markDueConflict 的規則記下來
  // （Fable 裁示 https://github.com/teacherjung/personal-finance-webapp/pull/781#issuecomment-7795739881 第二節第 7 點）。
  // 這題紅了＝多了一條會拿掉明細的路，怎麼分類寫在下面的失敗訊息裡。
  // 擋不住的：透過別名就地 splice、另組新物件再整包寫回。它防手滑，不防刻意。
  /** @type {string[]} */ const assigns = [];
  /** @type {string[]} */ const calls = [];
  for (const rel of libFiles()) {
    readFileSync(join(ROOT, rel), 'utf8').split('\n').forEach((line, i) => {
      const t = line.trim();
      if (t.startsWith('//') || t.startsWith('*') || t.startsWith('/*')) return;
      if (/\.transactions\s*=(?!=)/.test(line)) assigns.push(`${rel}:${i + 1}`);
      if (/\b(?:deleteItem|replaceCollection)\(/.test(line) && !/function\s+(?:deleteItem|replaceCollection)\(/.test(line)) calls.push(`${rel}:${i + 1}`);
    });
  }
  const fn = (/** @type {string[]} */ hits) => hits.map(h => h.replace(/:\d+$/, ''));
  const what = '先分類：使用者自己拿掉的（刪除、還原），加進這題的清單、收支契約「繳款截止日」那段補一行；系統自己丟列的（去重、合併、搬移時略過），'
    + '被丟的列用 lib/derive.js 的 billDueOf 讀、用 statement-import.js 的 markDueConflict 記到那些列原本要去的卡。判不出就算系統丟列。';
  assert.deepEqual(fn(assigns).sort(), ['lib/services/bank-import.js', 'lib/services/statement-import.js', 'lib/services/statement-import.js'],
    `對 .transactions 重新指定的地方變了（原本是 reassignBatch、deleteBatch、deleteBankBatch）：${assigns.join('、')}。${what}`);
  // lib/routes/philosophy.js 那一個把集合名寫死成 philosophy，碰不到交易明細。
  assert.deepEqual(fn(calls), ['lib/routes/crud.js', 'lib/routes/crud.js', 'lib/routes/philosophy.js'], `deleteItem／replaceCollection 的呼叫點變了（原本是 lib/routes/crud.js 的刪除與整包取代、lib/routes/philosophy.js 的刪除）：${calls.join('、')}。${what}`);
});

test('繳款截止日｜stmtDueAlt 備份還原時只留數字：轉不成數字的值剝掉', () => {
  const base = { id: 't1', date: '2026-11-22', type: 'expense', category: '購物', amount: 10000, stmtDue: 23456 };
  assert.equal(validateImportItem('transactions', { ...base, stmtDueAlt: 33456 }).item.stmtDueAlt, 33456);
  assert.equal(validateImportItem('transactions', { ...base, stmtDueAlt: '33456' }).item.stmtDueAlt, 33456, '數字字串照其他數字欄的規矩轉成數字');
  for (const bad of ['x', { toString: '1' }, true, [1]]) {
    assert.ok(!('stmtDueAlt' in validateImportItem('transactions', { ...base, stmtDueAlt: bad }).item), `${typeof bad} 剝掉`);
  }
});

test('繳款截止日｜匯入端的應繳金額只收數字型別：空字串、false、空陣列、true 都當沒帶（轉型會變成 0 或 1 被當成確定金額）', () => {
  const card = { id: 'card1', name: '台新Richart卡', type: 'credit' };
  const row = { date: '2026-11-22', amount: 100, desc: '某店', stmtRef: 'card1|2026-11-22|100|某店', category: '購物' };
  for (const bad of ['', false, [], true, '46299', null]) {
    const db = { ...store.emptyDb(), cards: [card] };
    importRowsToDb(db, card, [row], '2026-11', /** @type {any} */ (bad), '2026-12-20');
    assert.ok(!('stmtDue' in db.transactions[0]), `${JSON.stringify(bad)} 不寫應繳金額`);
  }
  const db = { ...store.emptyDb(), cards: [card] };
  importRowsToDb(db, card, [row], '2026-11', 46299, '2026-12-20');
  assert.equal(db.transactions[0].stmtDue, 46299, '對照：數字照寫');
});

test('繳款截止日｜匯入端只收真的日子：前端送來的值長得不對＝不寫（不毒整批、其他欄位照存）', async () => {
  const pre = await previewForCard('card1', taishinXlsxB64());
  await importRows('card1', pre.transactions, pre.statementMonth || '', pre.statementDue ?? null, { statementDueDate: '2026-02-30' });
  const txs = store.load().transactions || [];
  assert.ok(txs.length >= 2, '整批照樣匯進去');
  assert.ok(txs.every(t => !('stmtDueDate' in t)), '假日子不寫');
  assert.ok(txs.every(t => t.stmtDue === 46299), '應繳金額照存');
});

test('讀不到表頭時要誠實留空（退回推估），不可硬塞值', async () => {
  // 沒有結帳日、沒有應繳金額的極簡帳單
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([
    ['消費日', '入帳日', '說明', '', '金額'],
    ['2026/03/02', '2026/03/03', '星巴克', '', '150']
  ]), 'Sheet1');
  const b64 = Buffer.from(new Uint8Array(XLSX.write(wb, { type: 'array', bookType: 'xlsx' }))).toString('base64');

  const pre = await previewForCard('card1', b64);
  assert.equal(pre.statementMonth, '', '讀不到期別＝空字串（批次列表會標「推估」）');
  assert.equal(pre.statementDue, null, '讀不到應繳金額＝null（批次列表顯示「—」）');

  await importRows('card1', pre.transactions, pre.statementMonth || '', pre.statementDue ?? null);
  const t = (store.load().transactions || [])[0];
  assert.ok(!('stmtMonth' in t), '讀不到就不寫欄位，不要塞空字串進資料');
  assert.ok(!('stmtDue' in t), '同上');
});

// ---------- 日期／月份的真實日曆驗證（Codex r3#9）----------
// 長期以來只驗長相：2026-13、2026-99-99、2026-02-31 全都過得了關。
// 後果不是崩潰而是**默默算錯**——月份排序（localeCompare 把 2026-13 排在 2026-02 後面）、
// 提醒天數、費用攤提、日線的「找最接近的既有日」都會偏掉，而且畫面上看起來一切正常。

test('真實日曆驗證：月份要 01–12、日期要真的存在（Codex r3#9）', async () => {
  const { isRealMonth, isRealDate } = await import('../lib/schema.js');
  // 月份
  assert.equal(isRealMonth('2026-01'), true);
  assert.equal(isRealMonth('2026-12'), true);
  assert.equal(isRealMonth('2026-13'), false, '13 月不存在');
  assert.equal(isRealMonth('2026-00'), false);
  // 日期
  assert.equal(isRealDate('2026-02-28'), true);
  assert.equal(isRealDate('2028-02-29'), true, '2028 是閏年');
  assert.equal(isRealDate('2026-02-29'), false, '2026 不是閏年');
  assert.equal(isRealDate('2026-02-31'), false, '2 月沒有 31 號');
  assert.equal(isRealDate('2026-04-31'), false, '4 月只有 30 天');
  assert.equal(isRealDate('2026-99-99'), false);
  assert.equal(isRealDate('2026-13-01'), false);
});

test('櫃檯擋得住假日期：壞的月份/日期進不了資料庫', () => {
  const base = store.emptyDb();
  assert.throws(() => store.save({ ...base, history: [{ id: 'h', month: '2026-13', amount: 1 }] }), /month/,
    '13 月會讓 history 頁的排序與 slice 全部偏掉');
  assert.throws(() => store.save({ ...base, dailyValues: [{ date: '2026-02-31', netWorth: 1 }] }), /date/,
    '不存在的日子會讓差異引擎「找最接近的既有日」對錯');
  assert.throws(() => store.save({ ...base,
    transactions: [{ id: 't', date: '2026-04-31', type: 'expense', category: '飲食', amount: 1 }] }), /date/,
    '交易日期同理（壞日期會讓該筆默默不被計入月現金流）');
});

test('手動修正帳單年月也走同一套判準（不可只驗長相）', async () => {
  await assert.rejects(() => setBatchMonth('any', '2026-13'), /YYYY-MM/,
    'Codex 實測舊版會回成功、資料庫真的存下 2026-13');
});

test('自主體檢｜同帳單同店同日同額兩筆真消費：都匯入；重匯同帳單仍正確去重', async () => {
  const store = await import('../lib/store.js');
  const { previewForCard, importRows } = await import('../lib/services/statement-import.js');
  const { default: XLSX } = await import('xlsx');
  // 合成台新 XLSX：同一天、同店、同金額兩筆（真的買兩杯一樣的咖啡）
  const rows = [
    ['台新銀行'], ['2026/07 信用卡明細'], ['本期帳單金額', '新臺幣 500'],
    ['交易日', '入帳日', '說明', '', '金額', '', '', ''],
    ['2026/07/03', '2026/07/05', '星巴克', '', '150', '', '', ''],
    ['2026/07/03', '2026/07/05', '星巴克', '', '150', '', '', ''],
  ];
  const ws = XLSX.utils.aoa_to_sheet(rows);
  const wb = XLSX.utils.book_new(); XLSX.utils.book_append_sheet(wb, ws, 'Sheet1');
  const b64 = XLSX.write(wb, { type: 'base64', bookType: 'xlsx' });

  store.save({ ...store.emptyDb(), cards: [{ id: 'k1', name: '台新卡', type: 'credit', issuer: '台新' }] });
  const prev = await previewForCard('k1', b64);
  const coffees = prev.transactions.filter(t => t.desc === '星巴克');
  assert.equal(coffees.length, 2, '兩筆都在預覽');
  assert.notEqual(coffees[0].stmtRef, coffees[1].stmtRef, '兩筆的 stmtRef 要不同（第二筆帶 #2）');
  assert.ok(!coffees[0].duplicate && !coffees[1].duplicate, '同帳單內兩筆都不算重複');

  const r1 = await importRows('k1', prev.transactions);
  assert.equal(r1.imported, 2, '兩筆真消費都要進帳（修正前第二筆被吃掉）');

  // 重匯同一份帳單：序號依解析順序固定 → 兩筆都被判重複、都跳過（不會多出來）
  const prev2 = await previewForCard('k1', b64);
  assert.ok(prev2.transactions.filter(t => t.desc === '星巴克').every(t => t.duplicate), '重匯時兩筆都標重複');
  const r2 = await importRows('k1', prev2.transactions);
  assert.equal(r2.imported, 0, '重匯不可多出任何一筆');
  assert.equal(store.load().transactions.filter(t => String(t.note).includes('星巴克')).length, 2, '總數仍是 2');
});


// ── 認不出機構時的守門（2026-08-27）─────────────────────────────────────────────
// 背景：`String(issuer).includes('')` 恆真，所以解析器判不出是哪一家（`bank: ''`）時，
//   **每一張信用卡**都會算成「這家的卡」，於是「該銀行只有一張卡就自動歸」那條會把別家帳單
//   自動記到使用者唯一的那張卡上——錢記到錯的卡，畫面上沒有任何提示。

test('★J1 認不出機構（bank 空字串）時，不得有任何卡片算「這家的卡」', () => {
  assert.equal(cardMatchesBank({ issuer: '台新銀行' }, '台新'), true);
  assert.equal(cardMatchesBank({ issuer: '台新銀行' }, ''), false, '★空機構名不得恆真（includes(\'\') 的陷阱）');
  assert.equal(cardMatchesBank({ issuer: '' }, ''), false);
  assert.equal(cardMatchesBank({ issuer: null }, ''), false);
  assert.equal(cardMatchesBank(null, ''), false, '★連卡片都沒有也不可以炸');
  assert.equal(cardMatchesBank({ issuer: '玉山銀行' }, '台新'), false);
  // 代號那條路（2026-09-02）：吃的是**卡片**，所以代號一樣要被看見
  assert.equal(cardMatchesBank({ issuerId: 'taishin' }, '台新'), true, '★只有代號、沒有顯示名也要認得出來');
  assert.equal(cardMatchesBank({ issuerId: 'taishin', issuer: '台新銀行' }, '台新'), true, '兩欄一致');
  assert.equal(cardMatchesBank({ issuerId: 'fubon-taipei', issuer: '富邦' }, '富邦'), true,
    '★歧義寫法配上代號＝說得清楚（文字那條路判不出來）');
  assert.equal(cardMatchesBank({ issuerId: 'taishin', issuer: '我的某某卡' }, '台新'), false,
    '★顯示名沒有確認代號 ⇒ 說不清楚，不可以算成台新的卡');
  assert.equal(cardMatchesBank({ issuerId: 'esun', issuer: '台新銀行' }, '台新'), false,
    '★也不可以退回文字去算成台新（r2 第 3 條：退回文字會讓顯示名指定另一家）');
});

test('★J2 端到端：讀得到列但認不出機構的 PDF，即使只有一張卡也不准自動歸卡', async () => {
  store.save({ ...store.emptyDb(),
    cards: [{ id: 'only', name: '我唯一的卡', type: 'credit', issuer: '台新銀行', lastFour: '9999' }] });
  // 這份 PDF 讀得到兩筆交易，但**沒印任何機構名**，末四碼也對不上那張卡。
  const b64 = Buffer.from(cjkPdf([
    ['信用卡消費明細'],
    ['115/06/02', '115/06/04', '星巴克', '150'],
    ['115/06/05', '115/06/07', '全聯福利中心', '320'],
  ])).toString('base64');
  const r = await previewAuto(b64);
  assert.equal(r.bank, '', '前提：這份確實認不出機構');
  assert.equal(r.bankEvidence, 'none', '★證據種類要一路帶到回應（前端據它印警語）');
  assert.ok(r.transactions === undefined || r.transactions.length >= 0);
  assert.equal(r.resolvedCard, null, '★不准自動歸卡——即使他只有一張卡');
  assert.ok(Array.isArray(r.candidates) && r.candidates.length >= 1, '要回候選讓使用者自己選');
});

test('★J2b 對照：認得出機構時，「該銀行只有一張卡」那條照舊自動歸卡（沒有被誤殺）', async () => {
  store.save({ ...store.emptyDb(),
    cards: [{ id: 'only', name: '台新卡', type: 'credit', issuer: '台新銀行', lastFour: '9999' }] });
  const b64 = Buffer.from(cjkPdf([
    ['台新國際商業銀行 信用卡消費明細'],
    ['115/06/02', '115/06/04', '星巴克', '150'],
  ])).toString('base64');
  const r = await previewAuto(b64);
  assert.equal(r.bank, '台新', '前提：這份認得出機構');
  assert.equal(r.bankEvidence, 'header');
  assert.ok(r.resolvedCard, '★認得出機構＋該銀行唯一一張卡 ⇒ 仍然自動歸卡');
  assert.equal(r.resolvedCard.id, 'only');
});

test('★J3 認不出機構時，末四碼唯一命中也**只當候選**、不自動選（Codex #518 r1#2）', async () => {
  // 分支④說「禁止自動歸卡」，但 previewAuto 原本先用 lastFour 決定 resolvedCard ⇒ 整條分支被繞過。
  // 末四碼不是全域唯一，而「認不出機構」代表那些列可能是別家版面被硬讀出來的垃圾。
  store.save({ ...store.emptyDb(),
    cards: [{ id: 'c9', name: '某張卡', type: 'credit', issuer: '台新銀行', lastFour: '9999' }] });
  const b64 = Buffer.from(cjkPdf([
    ['信用卡消費明細'],                       // 沒有機構名
    ['卡號末四碼 9999'],
    ['115/06/02', '115/06/04', '星巴克', '150'],
  ])).toString('base64');
  const r = await previewAuto(b64);
  assert.equal(r.bank, '', '前提：這份確實認不出機構');
  assert.equal(r.lastFour, '9999', '前提：末四碼讀得到、而且只有一張卡對得上');
  assert.equal(r.resolvedCard, null, '★末四碼唯一命中也不准自動選——認不出機構時列本身就可疑');
  assert.deepEqual(r.candidates.map(c => c.id), ['c9'], '要把那張卡列成候選，讓使用者自己確認');
});

test('★J4 選卡／改卡之後，「認不出機構」的警語不得消失（Codex #518 r1#4）', async () => {
  // 前端選卡會改打 previewForCard 並用回應覆蓋 curR；那個端點原本沒回 bankEvidence，
  // 於是警語在**使用者最需要看到它的時刻**（正要決定記到哪張卡）消失＝畫面說謊。
  store.save({ ...store.emptyDb(),
    cards: [{ id: 'c9', name: '某張卡', type: 'credit', issuer: '台新銀行', lastFour: '9999' }] });
  const unknown = Buffer.from(cjkPdf([
    ['信用卡消費明細'],
    ['115/06/02', '115/06/04', '星巴克', '150'],
  ])).toString('base64');
  const r = await previewForCard('c9', unknown);
  assert.equal(r.bank, '');
  assert.equal(r.bankEvidence, 'none', '★指定卡片預覽也要交出證據種類，否則警語印不出來');
  // 對照：認得出機構時不得亂鳴
  const known = Buffer.from(cjkPdf([
    ['台新國際商業銀行 信用卡消費明細'],
    ['115/06/02', '115/06/04', '星巴克', '150'],
  ])).toString('base64');
  assert.equal((await previewForCard('c9', known)).bankEvidence, 'header');
});

test('★J5 已知機構＋末四碼指向別家的卡 ⇒ 兩個訊號打架就退人工選（Codex #518 r2#4）', async () => {
  // 實測：帳單清楚印「台新」、末四碼 1234，而資料庫裡唯一的 1234 是台北富邦卡
  // ⇒ 舊寫法照樣自動選中那張富邦卡＝交易寫到錯的卡。末四碼不是全域唯一。
  // ⚠️ 一定要**多放一張末四碼不同的同行卡**（Codex #520 r8#1）：只放 fb 一張時，把
  //    「candidates = hit」那行整個拿掉，fallback 找不到同行卡會退回全部卡片＝同樣只有 fb
  //    ⇒ 本題照樣綠、契約宣稱的「末四碼優先當線索」其實沒人釘。加了 ts 之後那個突變會紅
  //    （拿掉 hit 分支 ⇒ 台新單卡走分支②自動歸 ts，resolvedCard 不再是 null）。
  store.save({ ...store.emptyDb(), cards: [
    { id: 'fb', name: '富邦卡', type: 'credit', issuer: '台北富邦銀行', lastFour: '1234' },
    { id: 'ts', name: '台新卡', type: 'credit', issuer: '台新銀行', lastFour: '9999' },
  ] });
  const b64 = Buffer.from(cjkPdf([
    ['台新銀行 信用卡消費明細'],
    ['卡號末四碼 1234'],
    ['115/06/02', '115/06/04', '星巴克', '150'],
  ])).toString('base64');
  const r = await previewAuto(b64);
  assert.equal(r.bank, '台新', '前提：機構認得出來是台新');
  assert.equal(r.lastFour, '1234', '前提：末四碼讀得到、而且只有那張富邦卡對得上');
  assert.equal(r.resolvedCard, null, '★訊號打架就不自動選——即使同行的台新卡只有一張');
  assert.deepEqual(r.candidates.map(c => c.id), ['fb'],
    '★候選＝末四碼命中的那張、不進同行 fallback（末四碼優先當線索；契約決策樹③(a)）');
});

test('★J8 「判不出發卡行」的卡不可以靜靜出局——沒填發卡行的卡在庫，單卡自動歸要退手選', async () => {
  // 族群過濾＋唯一性判準的陷阱補完（William 2026-08-28 裁示「擋：不確定就問我」）：
  // #520 只補了「歧義寫法」這一個入口，「判不出身分」的卡（沒填是最常見的形狀）仍被無聲排除
  // ⇒ 那張卡如果就是帳單這家的（新建卡還沒填發卡行），帳單自動記到另一張有填的卡＝錢記錯。
  store.save({ ...store.emptyDb(), cards: [
    { id: 'ts', name: '台新卡', type: 'credit', issuer: '台新銀行' },
    { id: 'blank', name: '還沒填發卡行的卡', type: 'credit' },
  ] });
  const b64 = Buffer.from(cjkPdf([
    ['台新銀行 信用卡消費明細'],
    ['115/06/02', '115/06/04', '星巴克', '150'],
  ])).toString('base64');
  const r = await previewAuto(b64);
  assert.equal(r.bank, '台新', '前提：帳單認得出是台新');
  assert.equal(r.resolvedCard, null, '★沒填發卡行的卡「說不定就是台新的」⇒ 不可自動歸');
  assert.deepEqual((r.candidates || []).map((/** @type {any} */ c) => c.id), ['ts', 'blank'],
    '★候選要含那張沒填的卡（看得到才選得到、也才會想起去填發卡行）、照原卡片順序');
});

test('★J8b 「清單與樣式都認不出」的出局原因都擋——含壞型別 String() 後仍認不出的（真物件經櫃檯直達；攤平後認得出的陣列＝J8e 不擋）', async () => {
  for (const [label, issuer] of [
    ['清單外文字', '某某會員俱樂部'],
    ['壞型別字串化後的垃圾（字串形）', '[object Object]'],
    // ⚠️ 真非字串、經 store 櫃檯原樣落庫直達 previewAuto（Codex #522 r1 指定的第四格）：
    //    {} 字串化成 "[object Object]" ⇒ 判不出 ⇒ 擋。
    ['壞型別（真物件經櫃檯）', /** @type {any} */ ({ bad: true })],
  ]) {
    store.save({ ...store.emptyDb(), cards: [
      { id: 'ts', name: '台新卡', type: 'credit', issuer: '台新銀行' },
      { id: 'x', name: '判不出的卡', type: 'credit', issuer },
    ] });
    const b64 = Buffer.from(cjkPdf([
      ['台新銀行 信用卡消費明細'],
      ['115/06/02', '115/06/04', '星巴克', '150'],
    ])).toString('base64');
    // ★「經櫃檯直達」要有自己的釘子（Grok 複審後掃的補充）：櫃檯若日後把非字串 issuer 丟掉或改寫，
    //    這一格就不再是在考「真物件直達」——但沒填發卡行的 J8 也會擋，考題照樣綠＝題名大於斷言。
    if (typeof issuer === 'object') {
      const back = store.load().cards.find((/** @type {any} */ c) => c.id === 'x');
      // ⚠️ 不可用 `typeof === 'object'` 當釘子（Codex r4 抓到）：`typeof null === 'object'`——
      //    櫃檯把物件改寫成 null 時那個斷言照樣綠。deepEqual 才撐得起「原樣、未改寫」。
      assert.deepEqual(back.issuer, issuer, '★前提：物件真的原樣落庫直達（不是被櫃檯字串化、改寫成 null、或丟棄）');
    }
    const r = await previewAuto(b64);
    assert.equal(r.resolvedCard, null, `★${label}＝判不出 ⇒ 擋自動歸`);
    assert.ok((r.candidates || []).some((/** @type {any} */ c) => c.id === 'x'), `★${label}的卡要進候選`);
  }
});

test('★J8e documenting：壞型別 String() 後**剛好認得出**＝照字面判、不擋（#520 裁定「字串化的答案」）', async () => {
  // Codex #522 r1 的重現案例。這不是理想行為的背書，是**照實記載既有語意**：#520 已裁定並用考題釘住
  // 「壞型別的答案＝它字串化之後的答案＝與使用者直接打那串字同義」。要把「形狀壞」本身當不確定
  // ＝翻掉那個裁定，另案再議；在那之前，文件與守門的宣稱都以本題為準（「壞資料」限縮成
  // 「String() 後仍認不出的值」）。
  store.save({ ...store.emptyDb(), cards: [
    { id: 'ts', name: '台新卡', type: 'credit', issuer: '台新銀行' },
    { id: 'arr', name: '陣列發卡行的卡', type: 'credit', issuer: /** @type {any} */ (['玉山銀行']) },
  ] });
  const b64 = Buffer.from(cjkPdf([
    ['台新銀行 信用卡消費明細'],
    ['115/06/02', '115/06/04', '星巴克', '150'],
  ])).toString('base64');
  const r = await previewAuto(b64);
  assert.equal(r.resolvedCard?.id, 'ts',
    '★String(["玉山銀行"])＝"玉山銀行"＝確定別家 ⇒ 台新單卡照樣自動歸（documenting）');
});

test('★J8c 對照：清單認得的別家卡（含沒有內建範本的那些）**不**擋——「認得出但沒範本」不是「判不出」', async () => {
  // 沒有這一題，守門會被「乾脆把 issuerBank 回空的都擋」蒙混過去——那會讓 William 的遠東商銀卡
  // 擋掉他所有台新／富邦帳單的自動歸（過度 fail-closed，裁示時攤開過的邊界）。
  for (const other of ['遠東商銀', '玉山銀行', '台北富邦銀行']) {
    store.save({ ...store.emptyDb(), cards: [
      { id: 'ts', name: '台新卡', type: 'credit', issuer: '台新銀行' },
      { id: 'o', name: '別家卡', type: 'credit', issuer: other },
    ] });
    const b64 = Buffer.from(cjkPdf([
      ['台新銀行 信用卡消費明細'],
      ['115/06/02', '115/06/04', '星巴克', '150'],
    ])).toString('base64');
    const r = await previewAuto(b64);
    assert.equal(r.resolvedCard?.id, 'ts', `★「${other}」確定不是台新 ⇒ 台新單卡照樣自動歸`);
  }
});

test('★J8d 對照：歧義寫法但**都不是這家**（「富邦」卡 vs 台新帳單）不擋——歧義只擋歧義所含的那幾家', async () => {
  store.save({ ...store.emptyDb(), cards: [
    { id: 'ts', name: '台新卡', type: 'credit', issuer: '台新銀行' },
    { id: 'fb', name: '舊寫法富邦卡', type: 'credit', issuer: '富邦' },
  ] });
  const b64 = Buffer.from(cjkPdf([
    ['台新銀行 信用卡消費明細'],
    ['115/06/02', '115/06/04', '星巴克', '150'],
  ])).toString('base64');
  const r = await previewAuto(b64);
  assert.equal(r.resolvedCard?.id, 'ts',
    '★「富邦」不管是台北還是香港都不是台新 ⇒ 確定別家 ⇒ 台新單卡照樣自動歸');
});

test('★J5b 對照：機構與末四碼**一致**時仍然自動歸卡（沒有被誤殺）', async () => {
  store.save({ ...store.emptyDb(),
    cards: [{ id: 'ts', name: '台新卡', type: 'credit', issuer: '台新銀行', lastFour: '1234' }] });
  const b64 = Buffer.from(cjkPdf([
    ['台新銀行 信用卡消費明細'],
    ['卡號末四碼 1234'],
    ['115/06/02', '115/06/04', '星巴克', '150'],
  ])).toString('base64');
  const r = await previewAuto(b64);
  assert.ok(r.resolvedCard, '★兩個訊號一致 ⇒ 照舊自動歸卡');
  assert.equal(r.resolvedCard.id, 'ts');
});

test('★J6 台北富邦帳單＋同末四碼的**香港富邦**卡 ⇒ 不得自動歸卡（Codex #518 r3#2）', async () => {
  // `String(issuer).includes('富邦')` 對「富邦銀行（香港）有限公司」為真 ⇒ 舊寫法直接歸到香港卡。
  store.save({ ...store.emptyDb(),
    cards: [{ id: 'hk', name: '香港富邦卡', type: 'credit', issuer: '富邦銀行（香港）有限公司', lastFour: '1234' }] });
  const b64 = Buffer.from(cjkPdf([
    ['台北富邦銀行 信用卡帳單'],
    ['卡號末四碼 1234'],
    ['115/07/03', '一般商店', '115/07/05', '1,250'],
  ])).toString('base64');
  const r = await previewAuto(b64);
  assert.equal(r.bank, '富邦', '前提：帳單認得出是台北富邦');
  assert.equal(r.lastFour, '1234', '前提：末四碼讀得到、而且只有那張香港卡對得上');
  assert.equal(r.resolvedCard, null, '★香港富邦不是台北富邦 ⇒ 退人工選');
});

test('★★J7 歧義寫法的卡不可以靜靜出局，把「該問使用者」變成「自動歸卡」（工作流對抗驗證 2026-08-28）', async () => {
  // 這是**本支自己引入**的回歸，Codex 四輪都沒看到，工作流的對抗驗證抓到並實測重現。
  //   `bankCards` 是族群過濾、分支②是唯一性判準 ⇒ 把一張「說不定就是這家」的卡移出族群，
  //   會讓「兩張、有歧義、該問使用者」靜靜變成「只剩一張、自動歸卡」。
  // 情境：兩張台北富邦卡——舊那張的 issuer 是清單化之前的自由文字「富邦」（歧義寫法），
  //   新那張是清單上的正式寫法；帳單認得出機構，但**末四碼讀不出來**（所以只能靠分支②）。
  store.save({ ...store.emptyDb(), cards: [
    { id: 'old', name: '舊寫法的富邦卡', type: 'credit', issuer: '富邦' },
    { id: 'new', name: '清單挑的富邦卡', type: 'credit', issuer: '台北富邦銀行' },
  ] });
  const b64 = Buffer.from(cjkPdf([
    ['台北富邦銀行 信用卡帳單'],
    ['115/07/03', '一般商店', '115/07/05', '1,250'],
  ])).toString('base64');
  const r = await previewAuto(b64);
  assert.equal(r.bank, '富邦', '前提：帳單認得出是台北富邦');
  assert.ok(!r.lastFour, '前提：末四碼讀不出來 ⇒ 只能靠「該銀行單卡」那條分支');
  assert.equal(r.resolvedCard, null,
    '★不可自動歸卡——舊那張「富邦」說不定就是同一家，base 在這裡是問使用者的');
  // ⚠️ **直接驗正式回應的順序，不可先 sort 再比**（Codex #520 r5#1）：前端選卡 select 沒有
  //    空白提示項，第一項＝預設選中。sort 過的斷言看不到「守門把預選從舊卡偏向新卡」這種變更；
  //    base 的候選順序＝原卡片順序（old → new），守門後必須維持。
  const ids = (r.candidates || []).map((/** @type {any} */ c) => c.id);
  assert.deepEqual(ids, ['old', 'new'],
    '★兩張都要進候選、且照原卡片順序——串接順序會把預設選中靜靜換成新卡');
});

test('★J7b 對照：舊卡換成**別家**（不是歧義、是真的不同家）時，分支②照樣自動歸卡', async () => {
  // 沒有這一題，J7 會被「乾脆整個不自動歸卡」蒙混過去——那是把護欄做成恆真。
  store.save({ ...store.emptyDb(), cards: [
    { id: 'esun', name: '玉山卡', type: 'credit', issuer: '玉山銀行' },
    { id: 'new', name: '清單挑的富邦卡', type: 'credit', issuer: '台北富邦銀行' },
  ] });
  const b64 = Buffer.from(cjkPdf([
    ['台北富邦銀行 信用卡帳單'],
    ['115/07/03', '一般商店', '115/07/05', '1,250'],
  ])).toString('base64');
  const r = await previewAuto(b64);
  assert.equal(r.resolvedCard?.id, 'new', '★玉山不是「說不定的富邦」，它出局是對的 ⇒ 仍然只剩一張 ⇒ 自動歸');
});

test('★J6b 對照：同一份帳單配**台北富邦**卡時仍然自動歸卡', async () => {
  store.save({ ...store.emptyDb(),
    cards: [{ id: 'tp', name: '台北富邦卡', type: 'credit', issuer: '台北富邦銀行', lastFour: '1234' }] });
  const b64 = Buffer.from(cjkPdf([
    ['台北富邦銀行 信用卡帳單'],
    ['卡號末四碼 1234'],
    ['115/07/03', '一般商店', '115/07/05', '1,250'],
  ])).toString('base64');
  const r = await previewAuto(b64);
  assert.ok(r.resolvedCard, '★機構對得上就照舊自動歸卡（上一題不是「什麼都不歸」）');
  assert.equal(r.resolvedCard.id, 'tp');
});

// ── 機構代號（2026-09-02，William 裁示「照舊自動＋提示升級」）──────────────────────────
// 背景：#520 讓使用者從清單挑，但存進 DB 的仍是**顯示字串**，身分照樣靠文字算。
//   本節釘的是「有代號的卡以代號為準（顯示名只有確認的權力、不參與推導）」這件事真的接上了對卡那條路，
//   以及**沒有代號的卡零回歸**（裁示的另一半）。

test('★★J10 歧義寫法配上代號 ⇒ 那張卡確定出局，正確那張恢復自動歸卡', async () => {
  // 這是代號在錢的路徑上**真正買到**的那一格：「富邦」被兩家宣稱，文字那條路只能說「不確定」
  //   ⇒ 那張卡卡住整個富邦的單卡自動歸（#520 的 J7 就是這個情境）。配上代號就說得清楚了。
  // ⚠️ **誠實劃界**：這組卡**表單產不出來**——挑「富邦銀行（香港）」會同時把 `issuer` 寫成清單正式
  //    名稱，而那個名稱在 base 就判得出「不是台北富邦」。所以本題證明的是「代號真的接進了決策樹」，
  //    **不是**使用者今天會看到的差別（對表單產得出來的資料，代號今天不改變任何行為）。
  store.save({ ...store.emptyDb(), cards: [
    { id: 'hk', name: '香港富邦卡（舊寫法＋已挑過清單）', type: 'credit', issuer: '富邦', issuerId: 'fubon-hk' },
    { id: 'tp', name: '台北富邦卡', type: 'credit', issuer: '台北富邦銀行', issuerId: 'fubon-taipei' },
  ] });
  const b64 = Buffer.from(cjkPdf([
    ['台北富邦銀行 信用卡帳單'],
    ['115/07/03', '一般商店', '115/07/05', '1,250'],
  ])).toString('base64');
  const r = await previewAuto(b64);
  assert.equal(r.bank, '富邦', '前提：帳單認得出是台北富邦');
  assert.ok(!r.lastFour, '前提：末四碼讀不出來 ⇒ 只能靠分支②「該銀行單卡」');
  assert.equal(r.resolvedCard?.id, 'tp', '★代號說那張是香港富邦 ⇒ 確定別家、出局 ⇒ 只剩一張 ⇒ 自動歸對');
});

test('★J10b 對照：只把那張卡的**代號拿掉** ⇒ 「富邦」變回歧義 ⇒ 退手選（證明變因就是代號）', async () => {
  store.save({ ...store.emptyDb(), cards: [
    { id: 'hk', name: '香港富邦卡（只有舊寫法）', type: 'credit', issuer: '富邦' },
    { id: 'tp', name: '台北富邦卡', type: 'credit', issuer: '台北富邦銀行', issuerId: 'fubon-taipei' },
  ] });
  const b64 = Buffer.from(cjkPdf([
    ['台北富邦銀行 信用卡帳單'],
    ['115/07/03', '一般商店', '115/07/05', '1,250'],
  ])).toString('base64');
  const r = await previewAuto(b64);
  assert.equal(r.resolvedCard, null, '★沒有代號 ⇒ 「富邦」說不定就是台北富邦 ⇒ 不自動歸（#520 J7 的行為）');
  assert.deepEqual((r.candidates || []).map((/** @type {any} */ c) => c.id), ['hk', 'tp'], '兩張都要看得到');
});

test('★J11 代號在末四碼那條路上也算數——歧義顯示名配上代號 ⇒ 兩個訊號一致 ⇒ 自動歸', async () => {
  store.save({ ...store.emptyDb(),
    cards: [{ id: 'coded', name: '舊寫法＋已挑過清單的富邦卡', type: 'credit', issuer: '富邦', issuerId: 'fubon-taipei', lastFour: '1234' }] });
  const b64 = Buffer.from(cjkPdf([
    ['台北富邦銀行 信用卡帳單'],
    ['卡號末四碼 1234'],
    ['115/07/03', '一般商店', '115/07/05', '1,250'],
  ])).toString('base64');
  const r = await previewAuto(b64);
  assert.equal(r.bank, '富邦', '前提：帳單認得出是台北富邦');
  assert.equal(r.lastFour, '1234', '前提：末四碼唯一命中那張卡');
  assert.equal(r.resolvedCard?.id, 'coded', '★代號把歧義的顯示名說清楚了 ⇒ 機構對得上 ⇒ 自動歸');
});

test('★J11b 對照：同一張卡**拿掉代號** ⇒ 「富邦」判不出身分 ⇒ 只當候選（證明變因真的是代號）', async () => {
  store.save({ ...store.emptyDb(),
    cards: [{ id: 'coded', name: '只有舊寫法的富邦卡', type: 'credit', issuer: '富邦', lastFour: '1234' }] });
  const b64 = Buffer.from(cjkPdf([
    ['台北富邦銀行 信用卡帳單'],
    ['卡號末四碼 1234'],
    ['115/07/03', '一般商店', '115/07/05', '1,250'],
  ])).toString('base64');
  const r = await previewAuto(b64);
  assert.equal(r.resolvedCard, null, '★沒有代號 ⇒「富邦」判不出機構 ⇒ 不自動歸（分支①要求機構對得上）');
  assert.deepEqual((r.candidates || []).map((/** @type {any} */ c) => c.id), ['coded'], '末四碼命中 ⇒ 它是候選');
});

test('★J12 壞代號＝視同沒有代號、退回文字判準（零回歸；不是「一律擋」）', async () => {
  // 裁示的另一半：舊卡照舊自動。壞代號（備份匯入塞進來的非字串／不認得的字串）不可以
  // 讓那張卡從此判不出身分——那會連帶把整個銀行的單卡自動歸拖下水。
  for (const badId of [123, null, ['taishin'], '沒這個代號', '']) {
    store.save({ ...store.emptyDb(),
      cards: [{ id: 'only', name: '台新卡', type: 'credit', issuer: '台新銀行', issuerId: badId }] });
    const b64 = Buffer.from(cjkPdf([
      ['台新銀行 信用卡帳單'],
      ['115/07/03', '115/07/05', '一般商店', '1,250'],
    ])).toString('base64');
    const r = await previewAuto(b64);
    assert.equal(r.resolvedCard?.id, 'only', `★代號 ${JSON.stringify(badId)} 查不到 ⇒ 退回「台新銀行」這串字 ⇒ 照舊自動歸`);
  }
});

test('★★J13 兩欄矛盾的卡（畫面寫富邦、代號是台新）不可以出局——那會讓帳單自動歸到別張卡（Codex #547 r1 第 1 條）', async () => {
  // 病灶：`issuer` 與 `issuerId` 是同一個身分的兩半，但 PUT 是部分更新、repo 淺合併
  //   ⇒ **只送 issuer 的寫入會留下前一次的代號**。升級後沒重新整理的舊分頁就是這樣送的。
  //   無條件相信代號 ⇒ 卡 A 被判「確定不是富邦」而出局 ⇒ 卡 B 成了唯一同行卡 ⇒ 富邦帳單自動歸到 B。
  //   **帳單若其實是 A 的，錢就記到 B 上了。**
  store.save({ ...store.emptyDb(), cards: [
    { id: 'a', name: '被舊分頁改壞的卡', type: 'credit', issuer: '台北富邦銀行', issuerId: 'taishin' },
    { id: 'b', name: '正常的台北富邦卡', type: 'credit', issuer: '台北富邦銀行', issuerId: 'fubon-taipei' },
  ] });
  const b64 = Buffer.from(cjkPdf([
    ['台北富邦銀行 信用卡帳單'],
    ['115/07/03', '一般商店', '115/07/05', '1,250'],
  ])).toString('base64');
  const r = await previewAuto(b64);
  assert.equal(r.bank, '富邦', '前提：帳單認得出是台北富邦');
  assert.ok(!r.lastFour, '前提：末四碼讀不出來 ⇒ 只能靠分支②「該銀行單卡」');
  assert.equal(r.resolvedCard, null, '★兩欄矛盾＝不採信代號 ⇒ 兩張都算富邦 ⇒ 退手選（＝base 的行為）');
  assert.deepEqual((r.candidates || []).map((/** @type {any} */ c) => c.id), ['a', 'b'], '★兩張都要看得到');
});

test('★J13b 對照：卡 A 換成**代號真的在做事**的一張（歧義寫法＋代號）⇒ 分支②自動歸到 B', async () => {
  // ⚠️ 這一題 Codex #547 r2 第 2 條抓到過：第一版的卡 A 是「台新銀行＋taishin」，**光靠文字**
  //    就足以得到同樣答案 ⇒ 把 `cardCode` 整支改成永遠不採信代號，它照樣綠＝量不到變因。
  //    換成「富邦＋fubon-hk」：文字說歧義（＝不確定＝擋），代號說香港富邦（＝確定別家＝放行），
  //    兩者答案相反 ⇒ 這一題現在真的由代號決定。
  store.save({ ...store.emptyDb(), cards: [
    { id: 'a', name: '香港富邦卡（舊寫法＋已挑過清單）', type: 'credit', issuer: '富邦', issuerId: 'fubon-hk' },
    { id: 'b', name: '正常的台北富邦卡', type: 'credit', issuer: '台北富邦銀行', issuerId: 'fubon-taipei' },
  ] });
  const b64 = Buffer.from(cjkPdf([
    ['台北富邦銀行 信用卡帳單'],
    ['115/07/03', '一般商店', '115/07/05', '1,250'],
  ])).toString('base64');
  const r = await previewAuto(b64);
  assert.equal(r.resolvedCard?.id, 'b', '★代號讓卡 A 確定出局 ⇒ 仍然自動歸（J13 不是「一律不自動」）');
});

test('★J14 代號那條路只作用在信用卡——簽帳金融卡不進 previewAuto（升級提示不發給它的前提之一）', async () => {
  // ⚠️ 這是**行為**題，取代原本掃原始碼的正則（Codex #547 r1 第 2 條：正則數到了不相干的字串，
  //    而且改個等價寫法就繞得過）。前提變了這題就會紅，正好提醒回來重新決定提示範圍。
  store.save({ ...store.emptyDb(), cards: [
    { id: 'd', name: '台新簽帳金融卡 8808', type: 'debit', issuer: '台新銀行', issuerId: 'taishin', lastFour: '8808' },
  ] });
  const b64 = Buffer.from(cjkPdf([
    ['台新銀行 信用卡帳單'],
    ['卡號末四碼 8808'],
    ['115/07/03', '115/07/05', '一般商店', '1,250'],
  ])).toString('base64');
  const r = await previewAuto(b64);
  assert.equal(r.bank, '台新', '前提：帳單認得出是台新');
  assert.equal(r.lastFour, '8808', '前提：末四碼讀得到，而那張簽帳卡正好登記同一組');
  assert.equal(r.resolvedCard, null, '★簽帳卡根本不在候選族群裡（代號再正確也一樣）');
  assert.deepEqual(r.candidates, [], '★連候選都不是——庫裡沒有任何信用卡');
});

// ── 末四碼衝突守門（Grok 複審後掃 #520 2026-08-28 抓到；base 就有的缺口）─────────────────
// 帳單印了末四碼、庫裡沒有任何卡對得上時，原本不設 candidates、直接掉進「該銀行單卡自動歸」：
// 台新帳單印 5678、庫裡唯一台新卡登記 1234 ⇒ 自動歸到 1234 那張——帳單自己印的數字與卡片
// 明顯衝突。失敗劇本＝新辦同行第二張卡、還沒建進 app 就上傳新卡帳單 ⇒ 新卡消費全記到舊卡。
// 與 J5 同哲學：訊號打架退手選。J5 釘的是「末四碼命中**別家**卡」，這裡釘「誰都沒命中、
// 但唯一同行卡登記著另一組」。

test('★J9 帳單印的末四碼庫裡誰都對不上、唯一同行卡登記著另一組 ⇒ 衝突退手選', async () => {
  store.save({ ...store.emptyDb(),
    cards: [{ id: 'old', name: '舊台新卡', type: 'credit', issuer: '台新銀行', lastFour: '1234' }] });
  const b64 = Buffer.from(cjkPdf([
    ['台新銀行 信用卡消費明細'],
    ['卡號末四碼 5678'],
    ['115/06/02', '115/06/04', '星巴克', '150'],
  ])).toString('base64');
  const r = await previewAuto(b64);
  assert.equal(r.bank, '台新', '前提：帳單認得出是台新');
  assert.equal(r.lastFour, '5678', '前提：末四碼讀得到、而且庫裡沒有任何卡是 5678');
  assert.equal(r.resolvedCard, null, '★帳單印 5678、卡登記 1234＝兩個數字明顯衝突 ⇒ 不可自動歸');
  assert.deepEqual((r.candidates || []).map((/** @type {any} */ c) => c.id), ['old'],
    '候選＝那張同行卡（讓使用者自己確認，或想起要先把新卡建進 app）');
});

test('★J9b 對照：唯一同行卡「沒登記」末四碼 ⇒ 證明不了衝突，照舊自動歸（守門不是「整個不自動」）', async () => {
  // 判準取捨的理由攤在 previewAuto 的守門註解：沒登記＝只有單邊訊號、沒有東西可打架，
  // 與「帳單沒印末四碼」（題名關鍵字「照舊自動歸卡（沒有被誤殺）」那格，也照舊自動）
  // 同一個證據狀態；反過來擋的代價＝一張沒登記末四碼的卡讓那家銀行每期帳單都退手選。
  // ⚠️ 與題名關鍵字「帳單印的末四碼庫裡誰都對不上」那題的差異**只有 lastFour 一個變因**
  //    （Codex r1#3：對照組 id/name/PDF 全同，對照才量得準）。
  //    「沒登記」的三種形狀＝缺欄／空字串／null，都算沒登記。
  for (const [label, card] of /** @type {[string, any][]} */ ([
    ['缺欄', { id: 'old', name: '舊台新卡', type: 'credit', issuer: '台新銀行' }],
    ['空字串', { id: 'old', name: '舊台新卡', type: 'credit', issuer: '台新銀行', lastFour: '' }],
    ['null', { id: 'old', name: '舊台新卡', type: 'credit', issuer: '台新銀行', lastFour: null }],
  ])) {
    store.save({ ...store.emptyDb(), cards: [card] });
    const b64 = Buffer.from(cjkPdf([
      ['台新銀行 信用卡消費明細'],
      ['卡號末四碼 5678'],
      ['115/06/02', '115/06/04', '星巴克', '150'],
    ])).toString('base64');
    const r = await previewAuto(b64);
    assert.equal(r.lastFour, '5678', `前提（${label}）：帳單有印末四碼`);
    assert.equal(r.resolvedCard?.id, 'old', `★卡沒登記末四碼（${label}）＝證明不了衝突 ⇒ 照舊自動歸`);
  }
});

test('★J9c 登記著「壞型別／壞值」的末四碼＝登記了另一組 ⇒ 一樣衝突退手選（Codex r1#1）', async () => {
  // r1 實測抓到：原版守門用 truthiness 判「有沒有登記」，lastFour 存成 0／false 這類 falsy
  // 壞值會被靜靜當成「沒登記」⇒ 壞資料重新拿回自動歸卡＝與本支要修的缺口同一種結果。
  // 判準對齊 #520 的既有裁定「壞型別的答案＝字串化的答案」：String(0)='0'、String(false)='false'
  // ——都是「另一組」；只有缺欄／null／空字串算沒登記。
  // ⚠️ 陣列殼兩格（Codex r2#1 實測）：String([])＝String([''])＝''——「有沒有登記」若用字串化
  //    來判，這兩格會被當「沒登記」溜回自動歸卡；判準改成精確空字串比對後它們算「登記著壞值」。
  for (const [label, lastFour] of /** @type {[string, any][]} */ ([
    ['數字 0', 0],
    ['布林 false', false],
    ['字串形垃圾', '[object Object]'],
    ['空陣列', []],
    ['裝著空字串的陣列', ['']],
  ])) {
    store.save({ ...store.emptyDb(), cards: [
      { id: 'old', name: '舊台新卡', type: 'credit', issuer: '台新銀行', lastFour }] });
    // ★前提釘子（題名關鍵字「真物件經櫃檯直達」那題的前例）：壞值真的原樣落庫直達，
    //   不是被櫃檯改寫——改寫了本題就不再是在考壞型別。
    const back = store.load().cards.find((/** @type {any} */ c) => c.id === 'old');
    assert.deepEqual(back.lastFour, lastFour, `★前提（${label}）：值原樣落庫`);
    const b64 = Buffer.from(cjkPdf([
      ['台新銀行 信用卡消費明細'],
      ['卡號末四碼 5678'],
      ['115/06/02', '115/06/04', '星巴克', '150'],
    ])).toString('base64');
    const r = await previewAuto(b64);
    assert.equal(r.resolvedCard, null, `★登記著${label}＝「另一組」 ⇒ 衝突退手選`);
    assert.deepEqual((r.candidates || []).map((/** @type {any} */ c) => c.id), ['old'], `${label}：那張同行卡要進候選`);
  }
});
test('★J9d 連 String() 都炸的末四碼（{toString:null} 這族）不炸預覽——算登記著壞值，照樣走守門', async () => {
  // Codex r3#1 實測：cards.lastFour 在 CRUD 白名單、FIELD_SCHEMA 沒有它的型別收斂 ⇒
  // {toString:null} 可經櫃檯原樣落庫；對它 String() 丟 TypeError ⇒ 一張壞卡炸掉整份帳單
  // 預覽（500），根本走不到守門。修法＝字串化包安全網（lastFourText）：炸不出＝比不上任何
  // 訊號；「有沒有登記」判準不做原始值轉換、天然不炸 ⇒ 這族值＝登記著壞值。
  const toxic = JSON.parse('{"toString":null}');
  store.save({ ...store.emptyDb(), cards: [
    { id: 'old', name: '舊台新卡', type: 'credit', issuer: '台新銀行', lastFour: toxic }] });
  const back = store.load().cards.find((/** @type {any} */ c) => c.id === 'old');
  assert.deepEqual(back.lastFour, toxic, '★前提：炸彈值原樣落庫（不是被櫃檯改寫）');
  // 情境一：帳單印了末四碼 ⇒ 登記著壞值＝「另一組」＝衝突退手選（且回應不炸）
  const b64 = Buffer.from(cjkPdf([
    ['台新銀行 信用卡消費明細'],
    ['卡號末四碼 5678'],
    ['115/06/02', '115/06/04', '星巴克', '150'],
  ])).toString('base64');
  const r = await previewAuto(b64);
  assert.equal(r.resolvedCard, null, '★炸彈值＝登記著壞值 ⇒ 衝突退手選（而不是 500）');
  assert.equal(r.candidates?.[0]?.id, 'old', '那張同行卡要進候選');
  assert.equal(r.candidates?.[0]?.lastFour, null,
    '★回應裡的卡側末四碼只當顯示、炸不出字串＝null——原樣塞進 JSON 等於把炸彈轉嫁給前端模板字串');
  // 情境二：帳單沒印末四碼 ⇒ 單邊訊號、沒東西可打架 ⇒ 照舊自動（顯示欄同樣安全）
  const b64b = Buffer.from(cjkPdf([
    ['台新銀行 信用卡消費明細'],
    ['115/06/02', '115/06/04', '星巴克', '150'],
  ])).toString('base64');
  const r2 = await previewAuto(b64b);
  assert.equal(r2.resolvedCard?.id, 'old', '帳單沒印末四碼 ⇒ 炸彈卡照舊自動歸（衝突證明不了）');
  assert.equal(r2.resolvedCard?.lastFour, null, '★自動歸的回應顯示欄也要安全字串化');
});

test('★J9e documenting：登記 ["5678"] 而帳單印 5678 ⇒ 字串化相等＝分支①照樣自動命中', async () => {
  // #520 既有裁定「壞型別的答案＝字串化的答案」的正向面（Codex r3#2：契約寫了這句卻沒有
  // 考題釘住——把 hit 突變成嚴格相等全套照綠）。String(["5678"])＝"5678"＝與帳單相等 ⇒
  // 走分支①自動，不因「形狀壞」退手選；顯示欄回攤平後的字串。
  store.save({ ...store.emptyDb(), cards: [
    { id: 'old', name: '舊台新卡', type: 'credit', issuer: '台新銀行', lastFour: /** @type {any} */ (['5678']) }] });
  const back = store.load().cards.find((/** @type {any} */ c) => c.id === 'old');
  assert.deepEqual(back.lastFour, ['5678'], '★前提：陣列值原樣落庫');
  const b64 = Buffer.from(cjkPdf([
    ['台新銀行 信用卡消費明細'],
    ['卡號末四碼 5678'],
    ['115/06/02', '115/06/04', '星巴克', '150'],
  ])).toString('base64');
  const r = await previewAuto(b64);
  assert.equal(r.resolvedCard?.id, 'old', '★字串化相等＝末四碼命中＋同行 ⇒ 分支①自動');
  assert.equal(r.resolvedCard?.lastFour, '5678', '顯示欄＝攤平後的字串');
});

// ⚠️ 第三格對照「帳單**沒印**末四碼＋卡**有登記** ⇒ 照舊自動」＝上面題名關鍵字
//    「照舊自動歸卡（沒有被誤殺）」那題（卡登記 9999、帳單無末四碼列、自動歸）——
//    守門若被突變成「卡有登記就擋」，那題會紅，這裡不重抄一題。
