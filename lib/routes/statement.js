// @ts-check
// 帳單匯入路由（B2）：邏輯在 lib/services/statement-import.js，這裡只做 HTTP 轉接與錯誤轉換。
import { Router } from 'express';
import {
  previewAuto, previewForCard, importRows, listBatches, listCardFees, reassignBatch, deleteBatch,
  getLearned, deleteLearned, normalizeBranches, renameStoreDisplay, normalizeIfRulesChanged, applyCategoryToStore, setBatchMonth,
  rememberStatementPassword, clearStatementPasswords
} from '../services/statement-import.js';
import { runHealthCheck, dismissHealthItem } from '../services/health-check.js';
import { getStoreRules, previewStoreRules, saveStoreRules, listOrphanLearned } from '../services/store-rules.js';
import { previewBankStatement, applyBankStatement, applyOptsFromBody, listBankBatches, deleteBankBatch, listLearnedBank, deleteLearnedBank, applyLearnedBankToExisting, listOwnTransfers, answerOwnTransfers, listParseRecipes, deleteParseRecipe } from '../services/bank-import.js';
import { makeAnthropicBankEngine, makeAnthropicCardEngine } from '../ai-transport.js';   // P1b-1 真引擎唯一組裝點（本檔全靜態路徑＝外連登記閘可審計）；批二加卡片引擎（同一條傳輸）
import { makeAiBudget } from '../ai-budget.js';   // 成本護欄 C1：每個請求一份預算，engine 工廠閉包它＝每一發先過 take()
import { updateAiUsage, deleteCashflowTextRule } from '../repo.js';   // 單日發數的原子櫃檯（settings.aiUsage，server-owned）
import { nowLocal } from '../services/snapshot.js';   // 本地日曆日（UTC 會讓台北早上的「今天」早一天）
import { wrapRoute as wrap, streamNdjson } from './route-helpers.js';   // 錯誤口徑歸戶（系統優化 U2）；語意同原本地 wrap；串流＝上傳進度（2026-08-18）

export const statementRoutes = Router();

// 自動預覽（免選卡）／指定卡片預覽／匯入。password 可選（P0.5）：留白＝自動試統一密碼池
// 批二 AI 路（規矩同銀行端點）：`useAi` 嚴格布林、真引擎在這裡組裝注入、成本護欄每請求一份。
const cardAiWiring = () => {
  const budget = makeAiBudget({ updateUsage: updateAiUsage, today: () => nowLocal().date });
  return { aiEngineFactory: (/** @type {string} */ key) => makeAnthropicCardEngine(key, budget), aiBudget: budget };
};
statementRoutes.post('/api/statement/preview', wrap(async (req, res) => res.json(await previewAuto(req.body.data, req.body.password, { useAi: req.body.useAi === true, ...cardAiWiring() }))));
// 匯入密碼池（P0.5）：記住一組（前端在預覽成功＋勾「記住」後呼叫）／全部清除（設定頁）。
// 密碼只在 body 進來、存進 settings 機密欄（LOCAL 明文/HOSTED 加密、投影剝除）；回應絕不含明文。
statementRoutes.post('/api/statement/password/remember', wrap(async (req, res) => res.json(await rememberStatementPassword(req.body?.password))));
statementRoutes.post('/api/statement/password/clear', wrap(async (req, res) => res.json(await clearStatementPasswords())));
statementRoutes.post('/api/cards/:id/statement/preview', wrap(async (req, res) => res.json(await previewForCard(req.params.id, req.body.data, req.body.password, undefined, { aiTicket: typeof req.body.aiTicket === 'string' ? req.body.aiTicket : undefined }))));
// 帳單費用點名（6-6）：卡片頁「最近 12 個月被收了哪些費用」——唯讀，判準在 lib/card-fees.js
statementRoutes.get('/api/card-fees', wrap(async (_req, res) => res.json(await listCardFees())));
statementRoutes.post('/api/cards/:id/statement/import', wrap(async (req, res) =>
  // 批四：aiTicket 選配——AI 票＝匯入成功後學規則卡（Opus 一發、走同一份成本護欄）；
  // 規則卡票＝畢業/疑似過期計數。票缺席＝照舊匯入、只是這期不學。
  res.json(await importRows(req.params.id, req.body.transactions, req.body.statementMonth, req.body.statementDue,
    { aiTicket: typeof req.body.aiTicket === 'string' ? req.body.aiTicket : undefined,
      statementDueDate: typeof req.body.statementDueDate === 'string' ? req.body.statementDueDate : '', ...cardAiWiring() }))));

// 銀行對帳單（三層重構 stage 2）：預覽概要區帳戶餘額變動／套用（更新+自動建帳戶）。
// 密碼在 body、**預設只供本次使用**（用完即丟）；只有使用者勾「記住」才依 LOCAL/HOSTED 機密規則儲存（P0.5，見匯入密碼池節）；永不寫 log。
// P1b-1 AI 路線：①**AI 要求旗標**＝只解讀 body 的 `useAi`（布林 true 才算；前端在要求 AI 解讀時帶上
// ——aiAskBeforeSend 打開＝先經確認窗按「同意」，2026-08-13 起預設不問直接帶）＋ apply 另收 `aiTicket`（字串才算＝preview 回的確認票，r4#1：apply 憑票寫入同一份答案、
// 不重跑模型）②真引擎在**這裡**組裝注入（本檔全靜態路徑＝外連登記閘可審計；服務層與 crud.js 拿不到 fetch）
// ③測試接縫（aiExtract 等）不在這裡組裝＝HTTP 端塞什麼都注入不了。
// 進度串流（2026-08-18）：**同一條路徑**、由 body 的 `stream === true` 切換回應形態——刻意不新開端點，
// 因為新路徑要同時登記 body 上限白名單（http-body）、外連登記三張表、限速表與 HOSTED 入場管制，
// 漏登任一處就是機械閘紅或 413；同路徑＝那四處全部沿用既有登記。
// 不帶 stream 的呼叫端（既有考題、外部）行為**一格未動**：照舊一發 JSON。
// 成本護欄（C1，William 2026-08-26 拍板：單張 6 發／單日 20 發／超限擋下白話說明）：**每個請求一份**
// 預算物件，engine 工廠閉包它＝transport 每一發先過 take()；同一份也交給服務層（aiBudget）——
// preview 發票時把已用發數寫進票、apply 兌票後續數，「單張」才橫跨兩個請求數得齊。
const aiWiring = () => {
  const budget = makeAiBudget({ updateUsage: updateAiUsage, today: () => nowLocal().date });   // 函式＝每發取當下日（r3#1）
  return { aiEngineFactory: (/** @type {string} */ key) => makeAnthropicBankEngine(key, budget), aiBudget: budget };
};
statementRoutes.post('/api/bank-statement/preview', wrap(async (req, res) => {
  const opts = { useAi: req.body.useAi === true, ...aiWiring() };
  if (req.body.stream === true) return streamNdjson(res, (onStage) => previewBankStatement(req.body.data, req.body.password, undefined, { ...opts, onStage }));
  return res.json(await previewBankStatement(req.body.data, req.body.password, undefined, opts));
}));
statementRoutes.post('/api/bank-statement/apply', wrap(async (req, res) => res.json(await applyBankStatement(req.body.data, req.body.password, undefined, { ...applyOptsFromBody(req.body), ...aiWiring() }))));
// 銀行對帳單匯入紀錄（stage 3+）：列出每次上傳的批次／整批刪除重匯（比照信用卡帳單的匯入紀錄）。純資料操作、無密碼。
statementRoutes.get('/api/bank-statement/batches', wrap(async (req, res) => res.json(await listBankBatches())));
statementRoutes.post('/api/bank-statement/batch/delete', wrap(async (req, res) => res.json(await deleteBankBatch(req.body?.batchId))));
// 銀行收支「真·學習」已學規則：檢視／刪除（設定頁「銀行收支學習」用；教錯的救援）
statementRoutes.get('/api/bank-learned', wrap(async (req, res) => res.json(await listLearnedBank())));
statementRoutes.get('/api/parse-recipes', wrap(async (req, res) => res.json(await listParseRecipes())));   // 規則卡管理：只有身分與統計投影（配方內容不外送）
statementRoutes.post('/api/parse-recipes/delete', wrap(async (req, res) => res.json(await deleteParseRecipe(req.body?.id))));
statementRoutes.post('/api/bank-learned/delete', wrap(async (req, res) => res.json(await deleteLearnedBank(req.body?.key))));
// 可能是跟他登記的另一個帳戶之間轉的那幾筆：列出來問、照他的回答改
statementRoutes.get('/api/own-transfers', wrap(async (req, res) => res.json(await listOwnTransfers())));
statementRoutes.post('/api/own-transfers/answer', wrap(async (req, res) => res.json(await answerOwnTransfers(req.body?.answers))));
statementRoutes.post('/api/cashflow-text-rules/delete', wrap(async (req, res) => {
  const { part, key } = req.body || {};
  if (!['summary', 'remark'].includes(part) || typeof key !== 'string' || !key) return res.status(400).json({ error: '請指定摘要或備註，以及要刪除的原文' });
  return res.json(await deleteCashflowTextRule(part, key));
}));
// 同類一起改（Q2乙）：把某 bankKey 學過的規則套用到所有既有同鑰匙的銀行交易（編輯時勾「同時套用」）
statementRoutes.post('/api/bank-tx/apply-learned', wrap(async (req, res) => res.json(await applyLearnedBankToExisting(req.body?.bankKey))));
// 手動修正整批的帳單年月（表頭讀不出期別／讀錯時的退路）
statementRoutes.post('/api/statement/batch/month', wrap(async (req, res) =>
  res.json(await setBatchMonth(req.body?.batchId, req.body?.month))));

// 匯入批次：清單／整批改卡片／刪除整批
// ⚠️ C4a：service 全 async——res.json 收到沒 await 的 Promise 會**默默序列化成 {}**（不報錯），一律 await。
statementRoutes.get('/api/statement/batches', wrap(async (req, res) => res.json(await listBatches())));
statementRoutes.post('/api/statement/reassign', wrap(async (req, res) => res.json(await reassignBatch(req.body.batchId, req.body.toCardId))));
statementRoutes.post('/api/statement/batch/delete', wrap(async (req, res) => res.json(await deleteBatch(req.body.batchId))));

// 帳單分類自動學習：檢視／刪除（設定頁用）
statementRoutes.get('/api/learned', wrap(async (req, res) => res.json(await getLearned())));
statementRoutes.post('/api/learned/delete', wrap(async (req, res) => res.json(await deleteLearned(req.body.key))));

// 店名格式整理（可重複執行）：dryRun 預覽 note 的 before→after；正式套用寫檔（含 storeKey/學習表對齊）。
// ⚠️ **UI 入口已於 2026-07-19 移除**（使用者定）：整理現在全自動——規則變動由 `normalize-auto` 觸發、
// 改分類由 `learnFromStmtEdit` 當場重算顯示名，使用者沒有需要手動按的時機了。
// 端點**刻意保留**為維護用途（Claude/Codex 排查時可 curl 呼叫），非死碼，勿刪。
// ⚠️ 正式套用需明確帶 force:true（Codex r5#8 裁定）：這條路**不經** #141 的確認閘門，
// 會直接合併有衝突的學習資料（不可逆）。維護後門可以留，但繞過閘門必須是「明說的」——
// 不帶 force 的誤呼叫（忘了帶 dryRun 之類）不可默默動資料。
statementRoutes.post('/api/statement/normalize-branches', wrap(async (req, res) => {
  if (req.body?.dryRun === true) return res.json(await normalizeBranches(true));
  if (req.body?.force !== true) {
    return res.status(400).json({ error: '維護端點需明確帶 force:true 才會套用（不經確認閘門、學習衝突會直接合併且不可逆）；預覽請帶 dryRun:true。' });
  }
  res.json(await normalizeBranches(false));
}));
// 帳務體檢（第二帖）：唯讀偵測器＋略過持久化；修正動作走既有的 rename-store / apply-category
statementRoutes.get('/api/statement/health', wrap(async (req, res) => res.json(await runHealthCheck())));
statementRoutes.post('/api/statement/health/dismiss', wrap(async (req, res) =>
  res.json(await dismissHealthItem(req.body?.id, req.body?.clearAll === true))));
// 規則更新後自動整理（開 app 呼叫，同一版規則只跑一次）——「忘了按套用」的解藥，比照 /snapshot/auto
// `force`＝使用者已確認「學習表會被蓋掉」。⚠️ 不可以在這裡接「備份沒存成也要繼續」那一類旗標：
// 不可逆操作前的自動備份是本專案刻意不做的（理由見 lib/services/backup.js 的設計註解），
// test/vault-and-backup-integrity.test.js 的〈裁決〉那一題釘著這條路不得長出它。
statementRoutes.post('/api/statement/normalize-auto', wrap(async (req, res) => res.json(
  await normalizeIfRulesChanged(req.body?.force === true))));
// 店名規則自助管理（第三帖）：讀取／全庫影響預覽／存檔並立即套用；孤兒學習條目清單（唯讀）
statementRoutes.get('/api/statement/rules', wrap(async (req, res) => res.json(await getStoreRules())));
statementRoutes.post('/api/statement/rules/preview', wrap(async (req, res) => res.json(await previewStoreRules(req.body?.rules))));
statementRoutes.post('/api/statement/rules', wrap(async (req, res) => res.json(
  await saveStoreRules(req.body?.rules))));
statementRoutes.get('/api/statement/learned/orphans', wrap(async (req, res) => res.json(await listOrphanLearned())));

// 同店整批改分類（收支列表編輯時勾「同時套用到這家店的其他 N 筆」）
statementRoutes.post('/api/statement/apply-category', wrap(async (req, res) =>
  res.json(await applyCategoryToStore(req.body?.storeKey, req.body?.category, req.body?.subcategory))));

// 帳單說明／分類學習（合併卡）編輯：以「帳單原文」為準改顯示名＋分類（同原文整批改＋記學習，
// 未來匯入沿用；不同分店可各自取名）。reset=true＝整列還原自動判斷並清除學習。
statementRoutes.post('/api/statement/rename-store', wrap(async (req, res) =>
  res.json(await renameStoreDisplay(req.body?.orig, req.body?.name, req.body?.category, req.body?.subcategory, req.body?.reset === true, req.body?.clearBrand === true, req.body?.applyAll === true))));
