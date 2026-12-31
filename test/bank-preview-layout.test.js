// 銀行對帳單預覽窗的**排版順序**（William 2026-08-13 第⑤項：說明區移到最下面）。
//
// 為什麼需要這一題：那項要求原本**零考題**——把說明區搬回頂端，1997 題照樣全綠。
// 而它不是體感問題：William 要的是「窗一打開先看到帳戶餘額與交易明細」，
// 搬回去等於這項交辦被靜靜撤銷。2026-08-14 我在解 #453 的衝突時，
// 這一整塊正好落在衝突區裡、必須手工重放——沒有考題的話，放錯了不會有人知道。
//
// 這題**跑真的樣板**（把 showBankPreview 裡 `const body = ` 那段原封不動抽出來執行），
// 驗的是**產出的 HTML 裡各區塊的先後**，不是原始碼長相：
// 只要渲染結果的順序對，怎麼寫都行；順序錯了，怎麼寫都紅。
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { bankPreviewFootnote, bankBlockedWarningHtml, bankSimilarWarningHtml, bankSimilarTagHtml, bankCardLedgerNote, cashflowCategory, cashflowDateLabel, cashflowDescriptionLines } from '../public/modules/cashflow-model.js';
import { aiPreviewBadgeHtml, recipePreviewBadgeHtml } from '../public/modules/ai-consent.js';
import { accountQuestionsHtml, accountCountText, leftDepositsHtml } from '../public/modules/bank-account-questions.js';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const read = (/** @type {string} */ p) => readFileSync(join(ROOT, p), 'utf8');

/**
 * 抽出 `showBankPreview` 由區域變數到 body 樣板結束的那一段，當成函式跑。
 * ⚠️ 刻意**不抄一份樣板**：抄了就是在驗抄本，實作搬走了考題也不會知道。
 */
function renderPreviewBody(/** @type {any} */ r) {
  const src = read('public/modules/cashflow.js');
  const start = src.indexOf('function showBankPreview(');
  assert.ok(start >= 0, '找不到 showBankPreview——實作改名了就要改這題（不是刪掉它）');
  const bodyStart = src.indexOf('const rows = r.rows || [];', start);
  const bodyEnd = src.indexOf('\n`;\n', bodyStart);
  assert.ok(bodyStart > 0 && bodyEnd > bodyStart, '找不到 body 樣板的起訖');
  const chunk = src.slice(bodyStart, bodyEnd + 3);

  const esc = (/** @type {any} */ v) => String(v).replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;');
  const money = (/** @type {any} */ n) => String(n);
  // ACTION_LABEL 從正式檔抽（stub 複本會漂：Stage 1 加 ambiguous 時 stub 沒跟上＝行為題測不到正式標籤）
  const labelLine = src.match(/const ACTION_LABEL = \{[^\n]*\};/);
  assert.ok(labelLine, '抓得到 cashflow.js 的 ACTION_LABEL（改名＝這裡跟著改）');
  const ACTION_LABEL = Function(`${labelLine[0]} return ACTION_LABEL;`)();
  const gateSummaryHtml = () => '<div data-stub="gate">對帳結果</div>';
  return Function('r', 'esc', 'money', 'ACTION_LABEL', 'gateSummaryHtml',
    'bankBlockedWarningHtml', 'bankSimilarWarningHtml', 'bankSimilarTagHtml',
    'bankPreviewFootnote', 'aiPreviewBadgeHtml', 'recipePreviewBadgeHtml', 'bankCardLedgerNote',
    'cashflowCategory', 'cashflowDateLabel', 'cashflowDescriptionLines', 'accountQuestionsHtml', 'accountCountText', 'leftDepositsHtml', 'moneyCur',
    `${chunk}\n return body;`)(
    r, esc, money, ACTION_LABEL, gateSummaryHtml,
    bankBlockedWarningHtml, bankSimilarWarningHtml, bankSimilarTagHtml,
    bankPreviewFootnote, aiPreviewBadgeHtml, recipePreviewBadgeHtml, bankCardLedgerNote,
    cashflowCategory, cashflowDateLabel, cashflowDescriptionLines, accountQuestionsHtml, accountCountText, leftDepositsHtml, (/** @type {any} */ n, cur = 'TWD') => `${n} ${cur}`);
}

/** 合成資料——**刻意不用任何真實帳單內容**（PII 鐵則）。 */
const RESULT = Object.freeze({
  bank: '合成銀行',
  referenceDate: '2026-05-31',
  reconcile: { level: 'strong', ok: true },
  engine: 'ai',                                  // ⚠️ aiPreviewBadgeHtml 只認 engine==='ai'
  aiModel: 'claude-haiku-4-5-20251001',          //    形狀寫錯＝徽章渲染成空字串、順序斷言變空包彈
  rows: [{ name: '合成帳戶', currency: 'TWD', balance: 1000, oldBalance: 900, action: 'update' }],
  transactions: {
    counts: { income: 1, expense: 2, transfer: 0, duplicate: 0, foreign: 0 },
    rows: [{ date: '2026-05-02', account: '合成帳戶', desc: '合成明細', type: 'expense', amount: 100, category: '飲食' }],
  },
});

/** 回傳每個標記在 HTML 裡的位置；找不到就直接讓考題失敗（不可回 -1 讓比較恆真＝空包彈） */
function positions(html, marks) {
  const out = {};
  for (const [key, needle] of Object.entries(marks)) {
    const i = html.indexOf(needle);
    assert.ok(i >= 0, `預覽窗裡找不到「${key}」（${needle}）——這題比的是先後，找不到就沒得比`);
    out[key] = i;
  }
  return out;
}

test('預覽窗排版｜說明區在最下面：先帳戶餘額與交易明細，「誰讀的／驗到什麼程度」在核對之後', () => {
  const html = renderPreviewBody(RESULT);
  const p = positions(html, {
    帳戶餘額: '帳戶餘額',
    交易明細: '交易明細',
    腳註: '按下確認會匯入的全部內容',                 // bankPreviewFootnote 的產出
    說明區: 'border-top:1px solid var(--line)',    // 說明區的分隔線容器
    徽章: '這一份是 AI 幫你讀出來的帳單預覽',
    對帳結果: 'data-stub="gate"',
  });
  assert.ok(p.帳戶餘額 < p.交易明細, '帳戶餘額要在交易明細之前');
  assert.ok(p.交易明細 < p.說明區, '★交易明細必須在說明區**之前**（William 2026-08-13：窗一打開先看到數字）');
  assert.ok(p.說明區 < p.徽章 && p.徽章 < p.對帳結果, '★說明區容器內依序是徽章、參考日、對帳結果');
  assert.match(html, /請確認「機構名」/u,
    '★徽章要真的渲染出內容——形狀寫錯會渲染成空字串，那時上面那些順序斷言全是空包彈');
  assert.ok(p.徽章 > p.交易明細,
    '★AI 徽章不可以回到頂端——它那句「請確認有沒有讀錯」是 William 明示要放在核對之後的');
});

test('預覽窗排版｜「餘額這次不更新」是警告不是說明，要留在最上面', () => {
  const html = renderPreviewBody({ ...RESULT, blocked: true });
  const p = positions(html, {
    警告: '這次不會更新',              // bankBlockedWarningHtml 的產出
    帳戶餘額: '帳戶餘額',
    說明區: 'border-top:1px solid var(--line)',
  });
  assert.ok(p.警告 < p.帳戶餘額,
    '★這是「你的餘額不會被更新」的警告，不是背景說明——被搬到最下面就等於沒講');
  assert.ok(p.警告 < p.說明區);
  assert.doesNotMatch(renderPreviewBody(RESULT), /這次不會更新/u,
    '沒 blocked 的帳單不可以出現這句（恆顯示＝這題其實沒在驗 blocked）');
});

test('預覽窗排版｜對帳單上沒有核對到的定存：那一句在帳戶餘額的下面、交易明細的上面，金額跟著幣別寫', () => {
  const html = renderPreviewBody({ ...RESULT, left: [{ id: 'cd', name: '合成定存', balance: 7000, currency: 'USD' }] });
  const p = positions(html, { 帳戶餘額: '帳戶餘額', 提醒: '這份對帳單上沒有看到「合成定存」（7000 USD）', 交易明細: '交易明細' });
  assert.ok(p.帳戶餘額 < p.提醒 && p.提醒 < p.交易明細);
  assert.doesNotMatch(renderPreviewBody(RESULT), /沒有看到/u, '沒有這種定存就不寫');
});

test('P2-3｜配方預覽的徽章真的接上：engine recipe 的 body 含「版面規則卡」（只塞 harness 參數＝假綠）', () => {
  const html = renderPreviewBody({ ...RESULT, engine: 'recipe', recipeId: 'rcp-1' });
  assert.ok(html.includes('版面規則卡'), '★徽章要真的出現在預覽 body（cashflow.js 的插值被刪＝這裡紅）');
  const aiHtml = renderPreviewBody({ ...RESULT, engine: 'ai' });
  assert.equal(aiHtml.includes('版面規則卡'), false, '互斥：AI 預覽不畫配方徽章');
});

test('預覽窗行為｜Stage 1：金融卡帳戶列照常出現在表格；ambiguous 動作有白話標籤', () => {
  // #492 時代的 noAccountReason（金融卡不建戶）已由 Stage 1 取代：金融卡有帳戶列了，
  // 表格恆顯；「同末碼撞多顆」的列 action='ambiguous'，要有人話標籤、不可吐代碼。
  const html = renderPreviewBody({ ...RESULT, rows: [{ name: '', label: '簽帳金融卡', suffix: '8791', currency: 'TWD', balance: 175105, oldBalance: null, action: 'ambiguous' }] });
  assert.match(html, /認不出是哪一個/, '★ambiguous 要有白話標籤（吐代碼＝使用者看不懂）');
  assert.doesNotMatch(html, />ambiguous</, '★不可把代碼原樣印出來');
  const normal = renderPreviewBody(RESULT);
  assert.match(normal, /將更新 1 個、新建 0 個/, '正常路線照舊出統計句');
});

test('預覽窗的餘額跟著幣別寫：美元帳戶的兩個餘額都不可以寫成「元」；動作那一欄字多的時候，數字也不斷成兩行', () => {
  const html = renderPreviewBody({ ...RESULT, rows: [{ suffix: '7702', label: '外幣活存', currency: 'USD', balance: 2700, oldBalance: 1700, action: 'update' }] });
  assert.match(html, /<td class="num nowrap">2700 USD<\/td>/);
  assert.match(html, /<td class="num muted nowrap" data-bk-old="[^"]*">1700 USD<\/td>/);
});

test('預覽窗文字顯示實際會入帳的摘要與備註，而非尚未套用規則的帳單原文', () => {
  const html = renderPreviewBody({ ...RESULT, transactions: {
    counts: { income: 0, expense: 1, transfer: 0, duplicate: 0, foreign: 0 },
    rows: [{ date: '2026-05-02', account: '合成帳戶', type: 'expense', amount: 100,
      category: '其他', bankSummary: '帳單原摘要', bankNote: '帳單原備註',
      summary: '規則後摘要', remark: '規則後備註', note: '舊相容說明' }],
  } });
  assert.match(html, /<span class="cf-note-summary">規則後摘要<\/span><span class="cf-note-remark">規則後備註<\/span>/);
  assert.doesNotMatch(html, /cf-note-summary">帳單原摘要/);
  assert.doesNotMatch(html, /cf-note-remark">帳單原備註/);
});
