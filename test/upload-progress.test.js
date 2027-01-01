// @ts-check
// 上傳進度即時顯示（2026-08-18；William：「停頓太久像當掉，能不能即時寫出背景在跑什麼」）的行為卷。
//
// 三條設計鐵則各自有題：
// ①**零插值**（機密機械化）：後端只推封閉列舉的階段代碼＋（唯一例外）已在徽章揭露過的模型顯示名；
//   絕不推帳單欄值／密碼池大小／規則卡張數。→ 用「全掃 frame 內容」的行為題，不是靠人自律。
// ②**只在事情真的發生後才推**（#455 假進度那課的正解方向）：HOSTED 停止線／未設鑰匙那條零 AI 呼叫
//   的路，一個 ai_* 階段都不准出現。
// ③**階段序列由資料決定**（有無規則卡、雙讀開關、要不要仲裁都不同）：四條路各自斷言真實序列。
// 另：串流與非串流兩種回應形態的**結果與錯誤契約完全相同**（code 通道不得被串流吃掉）。
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { readFileSync, rmSync } from 'node:fs';

const TEST_STORE = join(tmpdir(), `finance-progress-${process.pid}.db`);
process.env.STORE_FILE = TEST_STORE;
after(() => { for (const suf of ['', '.bak', '.pre-ledger-migration.bak', '-wal', '-shm']) rmSync(TEST_STORE + suf, { force: true }); });

const { previewBankStatement } = await import('../lib/services/bank-import.js');
const { getDb, saveDb } = await import('../lib/repo.js');
const { clearAiTicketsForTest } = await import('../lib/ai-confirm-ticket.js');
const { STAGES, stageFrame, makeStageSink } = await import('../lib/progress-stages.js');
const { AI_BANK_MODELS, AI_ARBITER_MODEL } = await import('../lib/ai-parse.js');
const { progressText, progressTextCodes } = await import('../public/modules/progress-text.js');
const { streamNdjson } = await import('../lib/routes/route-helpers.js');

const ROOT = join(import.meta.dirname, '..');
const L = (/** @type {number} */ y, /** @type {any[]} */ pairs) => ({ y, cells: pairs.map((p) => ({ x: p[0], s: p[1] })) });
const linesA = () => [
  L(10, [[40, '一銀活期帳戶明細']]),
  L(30, [[40, '900200****1234'], [200, 'TWD'], [320, '5,500']]),
  L(50, [[40, '2026/07/01'], [140, '超商繳費'], [240, '100'], [320, '4,900']]),
  L(55, [[40, '2026/07/02'], [140, '薪資入帳'], [280, '600'], [320, '5,500']]),
];
const extractA = async () => linesA();
// ⚠️ 照**真實解析器**的形狀：認不得會帶 code:'bank_unrecognized'（AI 入口的判準也是它）——
// 夾具漏了這個碼，就測不到「只有真的判定版面不符才說範本認不得」那條（Codex r1#1）。
const notRecognized = async () => { throw Object.assign(new Error('這份 PDF 看起來不是台新銀行綜合對帳單'), { status: 400, code: 'bank_unrecognized' }); };
/** 壞檔／資源上限：不是「版面不符」——畫面不得說成範本認不得。 */
const brokenPdf = async () => { throw Object.assign(new Error('PDF 無法開啟：Invalid PDF structure'), { status: 400 }); };
const goodAnswer = (/** @type {any} */ over = {}) => ({
  bank: '第一銀行', referenceDate: '2026-07-31',
  accountCurrencies: [{ masked: '900200****1234', currency: 'TWD' }],
  totals: { txCount: null, totalOut: null, totalIn: null },
  accounts: [{ masked: '900200****1234', balance: 5500, currency: 'TWD', label: '活期', note: '' }],
  transactions: [
    { acctMasked: '900200****1234', date: '2026-07-01', direction: 'out', amount: 100, balance: 4900, summary: '超商繳費', note: '' },
    { acctMasked: '900200****1234', date: '2026-07-02', direction: 'in', amount: 600, balance: 5500, summary: '薪資入帳', note: '' },
  ],
  ...over,
});
const engineOf = (/** @type {Record<string, any>} */ byModel) => () => ({
  models: AI_BANK_MODELS,
  parseOnce: async (/** @type {string} */ _t, /** @type {string} */ m) => {
    const a = byModel[m];
    if (a === undefined) throw new Error(`夾具缺 ${m}`);
    if (typeof a === 'function') throw a();
    return structuredClone(a);
  },
});
async function seedDb(/** @type {any} */ over = {}) {
  clearAiTicketsForTest();
  const db = await getDb();
  db.accounts = []; db.transactions = [];
  db.settings.aiApiKey = 'sk-ant-synthetic-test-key';
  delete (/** @type {any} */ (db.settings)).aiDualRead;
  Object.assign(db.settings, over);
  await saveDb(db);
}
/** 收集一次 preview 的所有 frame。 */
async function stagesOf(/** @type {any} */ opts, /** @type {any} */ parse = notRecognized) {
  /** @type {any[]} */ const frames = [];
  const r = await previewBankStatement('QUFBQQ==', undefined, parse, { ...opts, onStage: (f) => frames.push(f) }).catch((e) => ({ __err: e }));
  return { frames, codes: frames.map((f) => f.s), r };
}

// ---- ① 零插值＝機密機械化 ----
test('機密｜frame 只有代碼與（唯一例外）模型顯示名——帳單欄值／池大小／張數一律推不出去', async () => {
  await seedDb();
  const { frames } = await stagesOf({ useAi: true, aiEngineFactory: engineOf({ [AI_BANK_MODELS.primary]: goodAnswer(), [AI_BANK_MODELS.escalation]: goodAnswer() }), aiExtract: extractA });
  assert.ok(frames.length > 0, '要有進度');
  for (const f of frames) {
    assert.deepEqual(f, stageFrame(f.s, { model: f.model }), `★逐格對 stageFrame 標準輸出（多餘欄位／不合白名單的 model 都現形）：${JSON.stringify(f)}`);
    const blob = JSON.stringify(f);
    assert.doesNotMatch(blob, /900200|1234|5,?500|4,?900|超商|薪資|sk-ant/, '★絕不回聲帳單內容或鑰匙');
  }
});

test('機密｜stageFrame 是唯一出口：非表列代碼一律丟掉（防未來有人推自由文字）', () => {
  assert.equal(stageFrame('read_db')?.s, 'read_db');
  assert.equal(stageFrame('帳戶 900200 餘額 5500'), null, '★自由文字推不出去');
  assert.equal(stageFrame('__proto__'), null);
  // sink 也吃同一條路：不合法代碼不呼叫 onStage
  /** @type {any[]} */ const got = [];
  const sink = makeStageSink((f) => got.push(f));
  sink('read_db'); sink('自由文字'); sink('open_pdf', { model: 'Claude Sonnet 5' });
  assert.deepEqual(got.map((f) => f.s), ['read_db', 'open_pdf']);
  assert.equal(got[1].model, 'Claude Sonnet 5', '模型顯示名是唯一容許的附帶值');
});

test('機密｜sink 爆掉不得影響主流程（進度是附屬品）', async () => {
  await seedDb();
  const r = await previewBankStatement('QUFBQQ==', undefined, notRecognized, {
    useAi: true, aiEngineFactory: engineOf({ [AI_BANK_MODELS.primary]: goodAnswer(), [AI_BANK_MODELS.escalation]: goodAnswer() }),
    aiExtract: extractA, onStage: () => { throw new Error('前端爆炸'); },
  });
  assert.equal(/** @type {any} */ (r).engine, 'ai', '★推進度失敗不得讓解析失敗');
});

// ---- ② 只在事情真的發生後才推 ----
test('誠實｜未設鑰匙＝零 AI 呼叫的路：一個 ai_* 階段都不准出現（#455 假進度同族）', async () => {
  await seedDb({ aiApiKey: '' });
  const { codes, r } = await stagesOf({ useAi: true, aiEngineFactory: engineOf({}), aiExtract: extractA });
  assert.equal(/** @type {any} */ (r).__err?.code, 'ai_no_key');
  assert.ok(!codes.some((c) => String(c).startsWith('ai_')), `★沒送出去就不准說在送（實得 ${JSON.stringify(codes)}）`);
  assert.ok(codes.includes(STAGES.TEMPLATE_MISS), '走到過的階段照樣要報');
});

// ---- ③ 階段序列由資料決定 ----
test('序列｜模板認得＝read_db→open_pdf→template_hit→verify→build_preview，且不含 ai/recipe 階段；每一格 frame 形狀合法、不夾私貨（Codex #512 r2：三路都要驗到形狀，行為保證才撐得住字面絆線的弱）', async () => {
  await seedDb();
  const parsedOk = async () => ({ bank: '台新', referenceDate: '2026-07-31', accounts: [], accountCurrency: {}, transactions: [] });
  const { codes, frames } = await stagesOf({}, parsedOk);
  assert.deepEqual(codes, [STAGES.READ_DB, STAGES.OPEN_PDF, STAGES.TEMPLATE_HIT, STAGES.VERIFY, STAGES.BUILD_PREVIEW]);
  for (const f of frames) {
    assert.deepEqual(f, stageFrame(f.s, { model: f.model }), `★逐格對 stageFrame 標準輸出（多餘欄位／不合白名單的 model 都現形）：${JSON.stringify(f)}`);
  }
});

test('序列｜**兩讀都有效但不一致**＝compare 之後才 arbitrate（仲裁真的發生了才報）', async () => {
  await seedDb();
  const good = goodAnswer();
  // ⚠️ 兩份都要真的通過驗收＋接地＋強閘，才算「兩讀不一致」——否則是「一讀掛掉」的另一型（掛羊頭：
  // 我第一版的 other 用了 5,000，但版面沒印過這個數字＝接地擋掉＝根本只有一讀有效）。
  // 這裡讓版面多一列雜訊（利率參考）印出 5,000，other 的自洽鏈才接得到地。
  const linesWithStray = async () => [...linesA(), L(70, [[40, '本期利率參考'], [140, '5,000']])];
  const other = goodAnswer({
    accounts: [{ masked: '900200****1234', balance: 5000, currency: 'TWD', label: '活期', note: '' }],
    transactions: [good.transactions[0], { ...good.transactions[1], amount: 100, balance: 5000 }],
  });
  const { codes, r } = await stagesOf({ useAi: true, aiEngineFactory: engineOf({ [AI_BANK_MODELS.primary]: other, [AI_BANK_MODELS.escalation]: good, [AI_ARBITER_MODEL]: good }), aiExtract: linesWithStray });
  // 兩讀有效但不一致：dual → compare（真的有兩份可比）→ arbitrate → 驗算（三路一致，A4：採納已各自過閘的那份時報）→ 整理
  assert.deepEqual(codes.slice(-5), [STAGES.AI_DUAL, STAGES.AI_COMPARE, STAGES.AI_ARBITRATE, STAGES.VERIFY, STAGES.BUILD_PREVIEW]);
  assert.equal(/** @type {any} */ (r).reconcile?.level, 'strong', '★仲裁採納那份的 reconcile＝VERIFY 當場重跑的裁決');
});

test('序列｜兩讀都掛＝不得說「兩份都讀完了正在比對」（P101 的承重：無條件推 compare 就會說謊）', async () => {
  await seedDb();
  const bad = () => Object.assign(new Error('壞答案'), { status: 400, code: 'ai_bad_answer' });
  const { codes, r } = await stagesOf({ useAi: true, aiEngineFactory: engineOf({ [AI_BANK_MODELS.primary]: bad, [AI_BANK_MODELS.escalation]: bad, [AI_ARBITER_MODEL]: bad }), aiExtract: extractA });
  assert.ok(/** @type {any} */ (r).__err, '兩讀都掛＝整份不收');
  assert.ok(codes.includes(STAGES.AI_DUAL), '雙讀真的發生過');
  assert.ok(!codes.includes(STAGES.AI_COMPARE), '★沒有兩份可比＝不准說在比對');
  assert.ok(!codes.includes(STAGES.BUILD_PREVIEW), '沒整理成預覽就不准說在整理');
});

test('序列｜關掉雙讀＝ai_single（不得謊稱兩個 AI 在讀）；升級才報 ai_escalate', async () => {
  await seedDb({ aiDualRead: false });
  const bad = () => Object.assign(new Error('壞答案'), { status: 400, code: 'ai_bad_answer' });
  const { codes } = await stagesOf({ useAi: true, aiEngineFactory: engineOf({ [AI_BANK_MODELS.primary]: bad, [AI_BANK_MODELS.escalation]: goodAnswer() }), aiExtract: extractA });
  assert.ok(codes.includes(STAGES.AI_SINGLE) && codes.includes(STAGES.AI_ESCALATE), `★單讀階梯兩發各自報（實得 ${JSON.stringify(codes)}）`);
  assert.ok(!codes.includes(STAGES.AI_DUAL), '★關掉雙讀就不准說「兩個 AI 各自讀」');
});

// ---- 前端文案 ----
test('文案｜每個後端代碼都有句子（互扣：新增代碼沒補文案＝這裡紅）；未知代碼＝空字串不吐亂碼', () => {
  assert.deepEqual(progressTextCodes(), Object.values(STAGES).sort(), '★代碼表與文案表逐一對應');
  assert.match(progressText({ t: 'stage', s: STAGES.AI_DUAL }), /兩個 AI/);
  assert.equal(progressText({ t: 'stage', s: 'made_up' }), '', '未知代碼＝不畫（新後端配舊前端不吐亂碼）');
  // 原型鍵＝未知代碼裡最陰的一種（鐵則 3.5；Codex #490 r2#1 同族）：`TEXT['toString']` 撈到原型函式，
  // `|| ''` 擋不住它，畫面會印出 function 本體。自有 __proto__ 鍵只有 JSON.parse 造得出來。
  for (const k of ['toString', 'constructor', 'hasOwnProperty', '__proto__']) {
    assert.equal(progressText({ t: 'stage', s: k }), '', `★原型鍵 ${k} 不可撈到原型上的函式`);
  }
  assert.equal(progressText(JSON.parse('{"t":"stage","s":"__proto__"}')), '', '★JSON.parse 造的自有保留字鍵同樣不畫');
  assert.equal(progressText({ t: 'done', r: {} }), '');
  assert.equal(progressText(null), '');
  assert.match(progressText({ t: 'stage', s: STAGES.AI_SINGLE, model: 'Claude Sonnet 5' }), /（Claude Sonnet 5）/, '模型名附在句尾');
});

test('文案｜驗算那句不可無條件宣稱「合計」也驗了——那道對混幣帳單整道跳過（Codex #490 r1#2 抓到的假綠）', () => {
  // ⚠️ 這題守的是**同一族的畫面說謊**：混幣帳單的合計交叉驗證整道不跑（lib/services/bank-import.js
  //   的 assertAiBankReconciled），而使用者自己的帳單正是混幣——進度條卻在說「正在驗算（餘額鏈與合計）」。
  //   兩條斷言刻意一條鎖字面、一條鎖語意：只鎖字面守的是拼字，只鎖語意則對「完全不提合計」誤紅。
  const v = progressText({ t: 'stage', s: STAGES.VERIFY });
  assert.ok(v, '驗算階段要有句子');
  assert.doesNotMatch(v, /餘額鏈與合計|餘額鏈、合計|餘額鏈及合計/,
    '★不可把合計與餘額鏈並列成「都會驗」（退回 main 那句就是這樣寫的）');
  if (/合計/.test(v)) {
    // ⚠️ 條件要**點名混幣**（自審突變 M-progress-relapse）：原本只要求出現「要／才／不一定」，
    //    而「合計**只要**帳單印了就一起驗」四個字免費滿足它——條件只剩一半，正好吞掉這支
    //    PR 唯一在講的那一個（混幣＝整道關閉），而使用者的帳單就是混幣。同一顆假綠原地復活。
    assert.match(v, /混幣|外幣/,
      '★提到合計就要點名混幣那個條件——「只要帳單印了就驗」是假話（混幣時整道不跑）');
    assert.match(v, /要|才|不一定|未必|能.*的話/, '★而且要講成條件，不是斷言');
    // ⚠️ 主詞也要對（Codex #490 r6#1）：管線只知道「AI 有沒有交回那一欄」，證明不了帳單印了什麼
    //    （他實測：自洽錯值散放在原文別處、連合計標籤都沒有，全管線照樣 pass）。
    assert.doesNotMatch(v, /帳單印/, '★不可說「合計要帳單印得出來」——那是在替帳單斷言，我們只知道有沒有讀到那一欄');
  }
  // ⚠️ 這個階段碼是**兩條路線共用**的（r9#1）：模板命中後也會推 VERIFY（零 AI、內容不外送），
  //    句子若提 AI＝畫面先說「內建範本認得」再冒出 AI，與實際路徑和隱私語意都不符。
  assert.doesNotMatch(v, /AI/, '★驗算這句不可提 AI——模板路線（零 AI 呼叫）也會推這個階段碼');
});

test('文案｜不得出現預估時間／快好了／步數（假進度禁令的文字面）', () => {
  // 只掃**句子本體**（TEXT 表），不掃註解——註解本來就要能寫「不得出現預計…」這種禁令說明。
  const src = readFileSync(join(ROOT, 'public/modules/progress-text.js'), 'utf8');
  const table = src.slice(src.indexOf('const TEXT'), src.indexOf('});', src.indexOf('const TEXT')));
  assert.ok(table.length > 100, '抓得到 TEXT 表（抓不到＝這題空轉）');
  assert.doesNotMatch(table, /預計|大約還要|剩下|快好了|還有 ?\d+ ?步|第 ?\d+ ?\/ ?\d+ ?步/, '★ETA 與步數＝猜測＝同族假進度');
  for (const line of table.split('\n')) assert.doesNotMatch(line, /\$\{/, '★句子零插值（要帶模型名走 progressText 的既有那一條路）');
});

// ---- 串流傳輸層 ----
test('串流｜NDJSON 形狀：階段逐行、最後一行 done 帶結果；錯誤走 error frame 並保住 code 通道', async () => {
  /** @type {string[]} */ const written = [];
  const fakeRes = { status: () => fakeRes, set: () => fakeRes, write: (/** @type {string} */ s) => written.push(s), end: () => {} };
  await streamNdjson(fakeRes, async (onStage) => { onStage({ t: 'stage', s: 'read_db' }); return { ok: true }; });
  const lines = written.join('').trim().split('\n').map((l) => JSON.parse(l));
  assert.deepEqual(lines[0], { t: 'stage', s: 'read_db' });
  assert.deepEqual(lines[1], { t: 'done', r: { ok: true } });
  written.length = 0;
  await streamNdjson(fakeRes, async () => { throw Object.assign(new Error('這份 PDF 有加密'), { status: 400, code: 'pdf_password' }); });
  const err = JSON.parse(written.join('').trim());
  assert.deepEqual(err, { t: 'error', error: '這份 PDF 有加密', code: 'pdf_password' },
    '★code 必須跟著走（前端 e.code === "pdf_password" 才跳得出密碼窗）');
});

test('串流｜不帶 stream 旗標的呼叫端行為零位移（字面釘：只掃原始碼字串；兩形態的行為由同檔題名關鍵字「路由行為：同一路徑兩種形態」那題守）', () => {
  const src = readFileSync(join(ROOT, 'lib/routes/statement.js'), 'utf8');
  assert.match(src, /if \(req\.body\.stream === true\) return streamNdjson\(/, '★嚴格布林（跟 useAi 同款：字串 "true" 不算）');
  assert.match(src, /return res\.json\(await previewBankStatement\(/, '★沒帶旗標＝照舊一發 JSON');
});

test('接線｜前端：四條路徑走單一出口、出口帶 stream:true、進度只在收到 frame 時寫（字面釘：只掃原始碼字串；出口唯一性由同檔題名關鍵字「通往 /bank-statement/preview 端點的字面只有一處」那題守、apiStream 由同檔題名關鍵字「apiStream 行為」那題守）', () => {
  const src = readFileSync(join(ROOT, 'public/modules/cashflow.js'), 'utf8');
  assert.match(src, /apiStream\('\/bank-statement\/preview', \{ \.\.\.previewBody\(bodyArgs\), stream: true \}/, '★出口帶旗標');
  assert.match(src, /progressText\(f\); if \(t && setProgress\) setProgress\(t\)/, '★只有收到 frame 才寫字（沒有計時器）');
  assert.doesNotMatch(src, /setTimeout\([^)]*setProgress|setInterval\([^)]*setProgress/, '★禁止時間驅動的假動畫');
  const app = readFileSync(join(ROOT, 'public/app.js'), 'utf8');
  assert.match(app, /export async function apiStream/, 'apiStream 在 app.js（與 api 同一個家）');
  assert.match(app, /throw Object\.assign\(new Error\(msg\), code \? \{ code: String\(code\) \} : \{\}\)/, '非 200 也保 code 通道');
});

// ---- Grok r0 補強：客戶端還原層（apiStream）與唯一出口的機械保證 ----
test('G6｜串流協議解讀（純模組直測）：半行/壞行/error 帶 code/斷線不假裝成功/stage 交出去', async () => {
  const { makeNdjsonParser, reduceFrames, TRUNCATED } = await import('../public/modules/ndjson-stream.js');
  /** 餵任意分塊，回 {frames 收斂結果, 收到的 stage} */
  const feed = (/** @type {string[]} */ chunks) => {
    const p = makeNdjsonParser();
    /** @type {any[]} */ const seen = [];
    /** @type {any} */ let out = null;
    for (const c of chunks) out = reduceFrames(p.push(c), (f) => seen.push(f)) || out;
    out = reduceFrames(p.end(), (f) => seen.push(f)) || out;
    return { out: out || TRUNCATED, seen };
  };
  // ①半行：frame 被切在中間，拼回來要完整解讀
  const a = feed(['{"t":"stage","s":"read_', 'db"}\n{"t":"done","r":{"ok":1}}\n']);
  assert.deepEqual(a.seen.map((f) => f.s), ['read_db'], '★半行要拼回來');
  assert.deepEqual(a.out, { ok: true, result: { ok: 1 } });
  // ②壞行（代理雜訊）不毀整趟
  assert.deepEqual(feed(['<html>proxy junk</html>\n{"t":"done","r":{"ok":2}}\n']).out, { ok: true, result: { ok: 2 } });
  // ③error frame：訊息與 code 都要還原（密碼窗靠 code 才跳得出來）
  assert.deepEqual(feed(['{"t":"error","error":"這份 PDF 有加密","code":"pdf_password"}\n']).out,
    { ok: false, error: '這份 PDF 有加密', code: 'pdf_password' });
  // ④沒有換行結尾的最後一行也要收（end() 收尾）
  assert.deepEqual(feed(['{"t":"done","r":3}']).out, { ok: true, result: 3 });
  // ⑤斷線＝沒有終端 frame＝誠實報中斷，不得假裝成功
  const d = feed(['{"t":"stage","s":"read_db"}\n']);
  assert.equal(d.out.ok, false);
  assert.match(String(/** @type {any} */ (d.out).error), /連線中斷/);
  // ⑥onStage 爆掉不得影響結果
  const p2 = makeNdjsonParser();
  const r2 = reduceFrames(p2.push('{"t":"stage","s":"read_db"}\n{"t":"done","r":9}\n'), () => { throw new Error('前端爆炸'); });
  assert.deepEqual(r2, { ok: true, result: 9 });
});

test('G6b｜app.js 的 apiStream 走那支純模組、且兩條錯誤路都保住 code 自有屬性（字面釘：只掃原始碼字串；行為由同檔題名關鍵字「apiStream 行為」那題守）', () => {
  const app = readFileSync(join(ROOT, 'public/app.js'), 'utf8');
  assert.match(app, /import \{ makeNdjsonParser, reduceFrames, TRUNCATED \}/, '協議解讀集中在純模組（可直測）');
  assert.match(app, /const final = out \|\| TRUNCATED;/, '沒有終端 frame＝斷線結果（不假裝成功）');
  assert.match(app, /throw Object\.assign\(new Error\(final\.error\), final\.code \? \{ code: String\(final\.code\) \} : \{\}\)/, '★error frame 路：code 自有屬性');
  assert.match(app, /throw Object\.assign\(new Error\(msg\), code \? \{ code: String\(code\) \} : \{\}\)/, '★非 200 路：code 自有屬性');
});

test('G8｜onStage 直呼叫的**字面絆線**（誠實劃界：別名／解構／bind 掃不到——真正的保證是行為面 frame **形狀**全掃：模板序列題、①AI 路題、parse-recipe-store 的 recipe 命中題，三路每一格都驗 t/s(/model)）', () => {
  const src = readFileSync(join(ROOT, 'lib/services/bank-import.js'), 'utf8');
  const bad = src.split('\n').filter((l) => /\bonStage\s*(\?\.)?\(/.test(l) && !/makeStageSink|@param|opts\.onStage \}/.test(l));   // 可選鏈 onStage?.() 也算直接呼叫（A4 自查：字面掃描漏了這型）
  assert.deepEqual(bad, [], `★服務層不得直接呼叫 onStage（繞過 stageFrame 白名單＝自由物件上船）：${JSON.stringify(bad)}`);
  assert.match(src, /const stage = makeStageSink\(opts\.onStage\)/, 'preview 走 sink');
  assert.match(src, /const stage = makeStageSink\(seams\.onStage\)/, 'aiBankRoute 走 sink');
  assert.match(src, /recipeBankRoute\(b64, password, db, \{ extract: opts\.aiExtract, stage \}\)/, '配方路收的是 sink 本人（吃代碼、frame 由 sink 包）——不是裸 onStage');
});

test('G7｜model 白名單：只收 modelDisplayName 形狀，長字串／帳單內容一律丟掉', () => {
  assert.equal(stageFrame('ai_single', { model: 'Claude Sonnet 5' })?.model, 'Claude Sonnet 5');
  assert.equal(stageFrame('ai_single', { model: 'Claude Opus 4.6' })?.model, 'Claude Opus 4.6');
  assert.equal(stageFrame('ai_single', { model: '帳戶 900200****1234 餘額 5,500' })?.model, undefined, '★帳單內容塞進 model 也上不了船');
  assert.equal(stageFrame('ai_single', { model: 'x'.repeat(200) })?.model, undefined, '★長度上限');
  assert.equal(stageFrame('ai_single', { model: 'claude-sonnet-5' })?.model, undefined, '模型代號（非顯示名）不外送＝既有慣例');
});

test('G2｜文案不得預測下一步（recipe_miss 不可說「要送 AI」——此時還沒判 useAi／停止線／鑰匙）', () => {
  // 只掃**句子字面**（引號內），不掃行內註解——註解本來就要寫得出「不得說『要送 AI 讀』」這種禁令。
  const src = readFileSync(join(ROOT, 'public/modules/progress-text.js'), 'utf8');
  const table = src.slice(src.indexOf('const TEXT'), src.indexOf('});', src.indexOf('const TEXT')));
  const sentences = [...table.matchAll(/'([^']*)'/g)].map((m) => m[1]);
  assert.ok(sentences.length >= 10, `抓得到句子（實得 ${sentences.length} 句；抓不到＝這題空轉）`);
  for (const line of sentences) assert.doesNotMatch(line, /要送 ?AI|接下來會|再來會|預計|剩下/, `★預測下一步／ETA＝假進度同族：「${line}」`);
  assert.match(progressText({ t: 'stage', s: STAGES.RECIPE_MISS }), /沒有合用的版面規則卡/);
});

// ---- Codex r1 補強：失敗種類與「真的進了那一步」 ----
test('r1#1｜壞掉的 PDF（非版面不符）＝不得說「範本認不得」、也不得說在試規則卡', async () => {
  await seedDb();
  const { codes, r } = await stagesOf({}, brokenPdf);
  assert.ok(/** @type {any} */ (r).__err, '錯誤照樣往上丟');
  assert.ok(!codes.includes(STAGES.TEMPLATE_MISS), `★壞檔＝先報錯死因（實得 ${JSON.stringify(codes)}）`);
  assert.ok(!codes.includes(STAGES.RECIPE_TRY), '★沒進規則卡迴圈就不准說在試');
  assert.deepEqual(codes, [STAGES.READ_DB, STAGES.OPEN_PDF]);
});

test('r1#1b｜沒有任何規則卡＝不推 recipe_try/miss（recipeBankRoute 根本直接返回）', async () => {
  await seedDb();   // parseRecipes 空
  const { codes } = await stagesOf({ useAi: true, aiEngineFactory: engineOf({ [AI_BANK_MODELS.primary]: goodAnswer(), [AI_BANK_MODELS.escalation]: goodAnswer() }), aiExtract: extractA });
  assert.ok(!codes.includes(STAGES.RECIPE_TRY) && !codes.includes(STAGES.RECIPE_MISS),
    `★無卡＝那兩碼都不推（實得 ${JSON.stringify(codes)}）`);
  assert.deepEqual(codes, [STAGES.READ_DB, STAGES.OPEN_PDF, STAGES.TEMPLATE_MISS, STAGES.OPEN_PDF,
    STAGES.AI_START, STAGES.AI_DUAL, STAGES.AI_COMPARE, STAGES.VERIFY, STAGES.BUILD_PREVIEW]);
});

test('r1#1c｜有規則卡但都不合用＝recipe_try→recipe_miss（真的進了迴圈才報）', async () => {
  await seedDb();
  const db = await getDb();
  db.parseRecipes = [{ id: 'rcp-x', bank: '別家', current: { formatVersion: 1, bank: '別家', docAnchors: ['不會命中的錨點'], dateFormat: 'YYYY/MM/DD', refDate: { strategy: 'none', anchor: null }, summary: { sections: [], endAnchor: '合計', balancePick: 'first' }, detail: { rowIdent: 'date-first', headerOut: '支出', headerIn: '存入', headerBalance: '餘額', headerNote: null, headerIgnore: [] } }, graduateStreak: 0, rebirths: 0 }];
  await saveDb(db);
  const { codes } = await stagesOf({ useAi: true, aiEngineFactory: engineOf({ [AI_BANK_MODELS.primary]: goodAnswer(), [AI_BANK_MODELS.escalation]: goodAnswer() }), aiExtract: extractA });
  assert.ok(codes.includes(STAGES.RECIPE_TRY) && codes.includes(STAGES.RECIPE_MISS), `★有卡＝報試用與結果（實得 ${JSON.stringify(codes)}）`);
});

test('r1#2｜一讀掛掉走的是 ai_attest（不得用「兩份讀得不一樣」那句——#476 r1#1 同一課）', async () => {
  await seedDb();
  const bad = () => Object.assign(new Error('壞答案'), { status: 400, code: 'ai_bad_answer' });
  const { codes } = await stagesOf({ useAi: true, aiEngineFactory: engineOf({ [AI_BANK_MODELS.primary]: bad, [AI_BANK_MODELS.escalation]: goodAnswer(), [AI_ARBITER_MODEL]: goodAnswer() }), aiExtract: extractA });
  assert.ok(codes.includes(STAGES.AI_ATTEST), `★一讀掛掉＝attest（實得 ${JSON.stringify(codes)}）`);
  assert.ok(!codes.includes(STAGES.AI_ARBITRATE), '★不得報成「兩份不一致」');
  assert.match(progressText({ t: 'stage', s: STAGES.AI_ATTEST }), /其中一讀沒讀出合法答案/);
  assert.doesNotMatch(progressText({ t: 'stage', s: STAGES.AI_ATTEST }), /兩份讀得不一樣/);
});

test('★三路一致（A4）：單讀、仲裁、僅存一讀、配方——每條會入帳的路都報 verify（驗算真的發生在那條路上）', async () => {
  // 單讀階梯：第一發就過＝ai_single → verify → build_preview
  await seedDb();
  const db0 = await getDb();
  /** @type {any} */ (db0.settings).aiDualRead = false;
  await saveDb(db0);
  const one = await stagesOf({ useAi: true, aiEngineFactory: engineOf({ [AI_BANK_MODELS.primary]: goodAnswer(), [AI_BANK_MODELS.escalation]: goodAnswer() }), aiExtract: extractA });
  assert.deepEqual(one.codes.slice(-3), [STAGES.AI_SINGLE, STAGES.VERIFY, STAGES.BUILD_PREVIEW], `★單讀（實得 ${JSON.stringify(one.codes)}）`);
  assert.equal(/** @type {any} */ (one.r).reconcile?.level, 'strong', '★回傳的 reconcile 是 VERIFY 那一刻真跑出來的裁決（不是 undefined 或舊值）');
  // 僅存一讀（attest）：另一讀壞＝attest → verify → build_preview
  await seedDb();
  const bad = () => Object.assign(new Error('壞答案'), { status: 400, code: 'ai_bad_answer' });
  const att = await stagesOf({ useAi: true, aiEngineFactory: engineOf({ [AI_BANK_MODELS.primary]: bad, [AI_BANK_MODELS.escalation]: goodAnswer(), [AI_ARBITER_MODEL]: goodAnswer() }), aiExtract: extractA });
  assert.ok(att.codes.includes(STAGES.AI_ATTEST), `前提：走 attest（實得 ${JSON.stringify(att.codes)}）`);
  assert.deepEqual(att.codes.slice(-3), [STAGES.AI_ATTEST, STAGES.VERIFY, STAGES.BUILD_PREVIEW], '★僅存一讀');
  assert.equal(/** @type {any} */ (att.r).reconcile?.level, 'strong', '★attest 採納那份的 reconcile＝VERIFY 當場重跑的裁決（aiTryModel 刻意不回傳 reconcile——改用現成的＝這裡拿到 undefined）');
  // 模板路（對照）：本來就有 verify（既有序列考題），這裡只驗雙讀一致路仍有
  await seedDb();
  const agree = await stagesOf({ useAi: true, aiEngineFactory: engineOf({ [AI_BANK_MODELS.primary]: goodAnswer(), [AI_BANK_MODELS.escalation]: goodAnswer() }), aiExtract: extractA });
  assert.ok(agree.codes.includes(STAGES.VERIFY), '雙讀一致路照舊');
  assert.equal(/** @type {any} */ (agree.r).reconcile?.level, 'strong', '★雙讀一致同款：reconcile＝採納時當場重跑的裁決');
});

// ---- 釘行為，不釘字串（為什麼：`throw Object.assign(new Error(msg), code ? …)` 這種正規式會同時命中 apiStream() 與 api() 裡長得一樣的 throw 行，分不出是哪一支在守＝釘錯行）：
//      ①路由兩形態＝同一條服務層路徑（真起 server；不帶 data＝服務層 decode 就丟 400，read_db→open_pdf 兩個階段 frame 會先推、不進 pdf-isolate 子行程）②preview 路由兩枝傳同一份 opts（誠實劃界：原始碼形狀題，範圍縮到 preview 路由那一段）
//      ③cashflow.js 通往 preview 端點的字面只有一處且在 apiStream 裡 ④apiStream 本人：非 200（不管有沒有 body）走 JSON 錯誤路且 code 是自有屬性、最後一行沒換行也收得到、error frame 保住 code。
test('路由行為：同一路徑兩種形態——不帶 stream＝一發 JSON；stream:true＝NDJSON（階段 frame 序列＋error frame＝同一句服務層錯誤）；stream:"true" 字串不算旗標', async () => {
  await seedDb();
  { const db = await getDb(); db.parseRecipes = []; await saveDb(db); }   // 同檔前題可能種了規則卡；有卡會多推配方階段，這題要的是乾淨的階段序列
  const { app } = await import('../server.js');
  const { once } = await import('node:events');
  const server = app.listen(0, '127.0.0.1'); await once(server, 'listening');
  const base = `http://127.0.0.1:${/** @type {any} */ (server.address()).port}/api`;
  const post = (/** @type {any} */ body) => fetch(base + '/bank-statement/preview', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  try {
    const plain = await post({});   // 沒有 data ⇒ 服務層 decode 就丟 400（不進 pdf-isolate 子行程、結果確定）
    assert.equal(plain.status, 400);
    const plainBody = await plain.json();
    assert.equal(plainBody.error, '沒有收到檔案內容', 'JSON 枝的錯誤句＝服務層 decode 那句（「真的進服務層」由 NDJSON 枝的階段序列證明；路由那段的字面由同檔題名關鍵字「preview 路由那一段的原始碼字面」那題守）');
    const str = await post({ stream: 'true' });
    assert.equal(str.status, 400, '字串 "true" 不是旗標：照舊一發 JSON 400');
    assert.deepEqual(await str.json(), plainBody, '兩次 JSON 形態的錯誤一字不差');
    const s = await post({ stream: true });
    assert.equal(s.status, 200, '串流形態一律 200、錯誤走 frame');
    const frames = (await s.text()).trim().split('\n').map((l) => JSON.parse(l));
    assert.deepEqual(frames.map((f) => (f.t === 'stage' ? `stage:${f.s}` : f.t)), ['stage:read_db', 'stage:open_pdf', 'error'], '整條階段序列：read_db→open_pdf→error，多一格少一格都不行（乾淨庫、無規則卡）');
    const last = frames[frames.length - 1];
    assert.equal(last.error, plainBody.error, '同一句服務層錯誤');
    // 缺檔這條錯本來就沒有 code——兩邊都不得憑空長出來；code 有值時的轉送由同檔題名關鍵字「錯誤走 error frame 並保住 code 通道」那題守
    assert.ok(!('code' in plainBody) && !('code' in last), `缺檔錯誤不該帶 code：${JSON.stringify({ json: plainBody, frame: last })}`);
  } finally { /** @type {any} */ (server).closeAllConnections?.(); server.close(); await once(server, 'close'); }
});

test('preview 路由那一段的原始碼字面（去註解後）：`opts = {` 只出現一次、兩次呼叫的字面各一、沒有 `opts.<欄位> =`／`opts[`、沒有 `res.status(`／`res.json({`——字面釘；Object.assign／別名修改／抽到路由段外的 helper 都不在此題', () => {
  const src = readFileSync(join(ROOT, 'lib/routes/statement.js'), 'utf8');
  // 鐵則 9：形狀題先去註解——註解裡出現禁用拼法不該假紅、放進註解也不該矇混
  const noComments = src.replace(/\/\*[\s\S]*?\*\//g, '').split('\n').map((l) => l.replace(/(^|[^:'"`\\])\/\/.*$/, '$1')).join('\n');
  const route = /statementRoutes\.post\('\/api\/bank-statement\/preview'[\s\S]*?\n\}\)\);/.exec(noComments)?.[0] || '';
  assert.ok(route, '找不到 preview 路由');
  assert.match(route, /previewBankStatement\(req\.body\.data, req\.body\.password, undefined, \{ \.\.\.opts, onStage \}\)/, '串流枝：opts 全帶＋onStage');
  assert.match(route, /previewBankStatement\(req\.body\.data, req\.body\.password, undefined, opts\)/, 'JSON 枝：同一份 opts');
  assert.equal((route.match(/\bopts = \{/g) || []).length, 1, '字面：`opts = {` 只出現一次（兩枝各建一份同名物件這種寫法會多一次）');
  assert.doesNotMatch(route, /\bopts\s*\.\s*[A-Za-z_$][\w$]*\s*=[^=]|\bopts\s*\[/, '字面：沒有 `opts.<欄位> =`／`opts[`（Object.assign(opts, …)、先取別名再改、在路由段外改——這些拼法不在此題）');
  assert.doesNotMatch(route, /res\s*\.\s*status\s*\(|res\s*\.\s*json\s*\(\s*\{/, '字面：路由那一段沒有 `res.status(`／`res.json({`（抽成路由段外的 helper 去回錯誤這種寫法不在此題）');
});

test('cashflow.js 通往 /bank-statement/preview 端點的字面只有一處、且在 apiStream 裡（字串拼接與「有幾條路徑」不在此題）', () => {
  const src = readFileSync(join(ROOT, 'public/modules/cashflow.js'), 'utf8');
  const hits = [...src.matchAll(/bank-statement\/preview/g)].length;   // 不管用什麼引號、有沒有 /api 前綴，端點字面只准出現一次
  assert.equal(hits, 1, `端點字面出現 ${hits} 次——第二處就是繞過進度串流的旁門`);
  assert.match(src, /apiStream\(\s*['"`]\/bank-statement\/preview['"`]/, '那唯一一處必須是 apiStream 的出口');
});

test('apiStream 行為：非 200（有沒有 body 都一樣）走 JSON 錯誤路且 code 是自有屬性；串流最後一行沒換行也要收到；error frame 保住 code；連不上、讀到一半斷掉不丟出英文（釘的是 apiStream 本人；連不上那一句也釘 api）', async () => {
  const { TRUNCATED } = await import('../public/modules/ndjson-stream.js');
  const mk = () => new Proxy(function () {}, {
    get: (t, k) => (k === Symbol.toPrimitive || k === 'toString' || k === 'valueOf') ? () => '' : k === Symbol.iterator ? function* () {} : k === 'then' ? undefined : k === 'length' ? 0 : mk(),
    apply: () => mk(), construct: () => mk(), set: () => true, has: () => true, deleteProperty: () => true,
  });
  const g = /** @type {any} */ (globalThis);
  const storage = { getItem: () => null, setItem() {}, removeItem() {}, key: () => null, length: 0, clear() {} };
  // 用完要還原：記下原本就存在的全域（描述子）與本題新裝的鍵，finally 逐一復原／刪除——假 DOM 不可留給同行程的別題
  /** @type {Record<string, PropertyDescriptor|undefined>} */ const prev = {};
  /** @type {string[]} */ const added = [];
  const install = (/** @type {string} */ k, /** @type {any} */ v) => { if (k in g) prev[k] = Object.getOwnPropertyDescriptor(g, k); else added.push(k); g[k] = v; };
  install('localStorage', storage); install('sessionStorage', storage); install('window', globalThis);
  for (const k of ['document', 'location', 'history', 'matchMedia', 'requestAnimationFrame', 'cancelAnimationFrame', 'MutationObserver', 'ResizeObserver', 'IntersectionObserver', 'Node', 'HTMLElement', 'Element', 'getComputedStyle', 'alert', 'confirm', 'scrollTo', 'addEventListener', 'removeEventListener', 'dispatchEvent', 'Chart', 'innerWidth', 'innerHeight', 'screen']) if (!(k in g)) install(k, mk());
  const realFetch = g.fetch;
  try {
    g.fetch = async () => ({ ok: false, status: 599, statusText: 'stub', json: async () => ({}), text: async () => '', body: null });
    const app = await import('../public/app.js');
    const enc = new TextEncoder();
    const bodyOf = (/** @type {string[]} */ chunks) => ({ getReader: () => { let i = 0; return { read: async () => (i < chunks.length ? { value: enc.encode(chunks[i++]), done: false } : { value: undefined, done: true }) }; } });
    // ①非 200：訊息與 code 都要還原成自有屬性（限速／入場管制／413 那條路）
    g.fetch = async () => ({ ok: false, status: 429, statusText: 'Too Many Requests', json: async () => ({ error: '請稍後再試', code: 'rate_limited' }), body: null });
    await assert.rejects(app.apiStream('/bank-statement/preview', { stream: true }, () => {}), (/** @type {any} */ e) => e.message === '請稍後再試' && Object.hasOwn(e, 'code') && e.code === 'rate_limited');
    // ①'非 200 但有 body：仍走 JSON 錯誤路（不可因為有 body 就改讀 frame——限速／入場管制的回應可能帶 body）
    g.fetch = async () => ({ ok: false, status: 429, statusText: 'Too Many Requests', json: async () => ({ error: '請稍後再試', code: 'rate_limited' }), body: bodyOf(['{"t":"done","r":{"ok":1}}\n']) });
    await assert.rejects(app.apiStream('/x', {}, () => {}), (/** @type {any} */ e) => e.message === '請稍後再試' && e.code === 'rate_limited');
    // ②200 串流：半行拼回、最後一行沒有換行也要收（parser.end() 那一刀）
    g.fetch = async () => ({ ok: true, status: 200, body: bodyOf(['{"t":"stage","s":"read_', 'db"}\n{"t":"done","r":{"ok":1}}']) });
    /** @type {string[]} */ const seen = [];
    assert.deepEqual(await app.apiStream('/x', {}, (/** @type {any} */ f) => seen.push(f.s)), { ok: 1 });
    assert.deepEqual(seen, ['read_db']);
    // ③error frame：訊息與 code 都是自有屬性（密碼窗靠 e.code 才跳得出來）
    g.fetch = async () => ({ ok: true, status: 200, body: bodyOf(['{"t":"error","error":"這份 PDF 有加密","code":"pdf_password"}\n']) });
    await assert.rejects(app.apiStream('/x', {}, () => {}), (/** @type {any} */ e) => e.message === '這份 PDF 有加密' && Object.hasOwn(e, 'code') && e.code === 'pdf_password');
    // ④連不上：瀏覽器那句英文換成全站同一句；還是 TypeError（總覽的視窗靠它分「說沒做成」跟「沒有收到回應」）
    g.fetch = async () => { throw new TypeError('Failed to fetch'); };
    for (const ask of [() => app.apiStream('/x', {}, () => {}), () => app.api('/x'), () => app.api('/settings', { method: 'PUT', body: {} })])
      await assert.rejects(ask(), (/** @type {any} */ e) => e instanceof TypeError && e.message === app.OFFLINE && !/[a-z]/i.test(e.message));
    // ⑤讀到一半斷掉：跟沒有收到最後一行同一句；最後一行已經到了的，照樣算成功
    const cutAfter = (/** @type {string[]} */ ...chunks) => { const all = bodyOf(chunks).getReader(); return { getReader: () => ({ read: async () => { const part = await all.read(); if (part.done) throw new TypeError('network error'); return part; } }) }; };
    g.fetch = async () => ({ ok: true, status: 200, body: cutAfter('{"t":"stage","s":"read_db"}\n') });
    await assert.rejects(app.apiStream('/x', {}, () => {}), (/** @type {any} */ e) => e.message === TRUNCATED.error);
    g.fetch = async () => ({ ok: true, status: 200, body: cutAfter('{"t":"done","r":{"ok":1}}\n') });
    assert.deepEqual(await app.apiStream('/x', {}, () => {}), { ok: 1 });
    await new Promise((r) => setImmediate(r));   // 讓 app.js 開機序列對假 fetch 的鏈跑完，再拆假 DOM（否則晚到的 document 讀取會變成沒接的例外）
  } finally {
    g.fetch = realFetch;
    for (const k of added) delete g[k];
    for (const [k, d] of Object.entries(prev)) { if (d) Object.defineProperty(g, k, d); else delete g[k]; }
  }
  assert.ok(!('document' in globalThis) && !('window' in globalThis), '假 DOM 用完要拿掉（同行程的別題不可吃到）');
});

test('文案｜檢查階段不宣稱缺少餘額的帳單已完整驗算', () => {
  assert.equal(progressText({ t: 'stage', s: 'verify' }), '正在檢查可驗算的資料…');
  assert.equal(progressText({ t: 'stage', s: 'build_preview' }), '檢查完成，正在整理預覽…');
});
