// @ts-check
// 通用 CRUD 路由（B2）：所有集合的增查改刪，一律走 repo 櫃檯＋schema 欄位白名單。
import { isDeepStrictEqual } from 'node:util';
import { Router } from 'express';
import { isCardTx } from '../../public/modules/categories.js';
import { dayOfMonth } from '../../public/modules/subscriptions-model.js';   // 續費日錨點：使用者改日期時要重設（Codex 複審 2026-07-26）
import { COLLECTIONS, READONLY_COLLECTIONS, REQUIRED_FIELDS, pickWritable, researchSymbolExists } from '../schema.js';
import { getCollection, addItem, updateItem, deleteItem, replaceCollection, uid } from '../repo.js';
import { asText, nameText } from '../../public/modules/html-escape.js';
import { projectCard, projectAccount } from '../secret-fields.js';
import { sameBank } from '../bank-alias.js';   // 兩個沒有名稱的帳戶，說過「算在裡面」的是不是同一家銀行
import { learnFromStmtEdit, applyCardNoteEdit } from '../services/learning.js';
import { blankTxFollows, learnFromBankEdit, reconcileBankTxAccountNames, reconcileAccountNamesAuto, applyLearnedBankToDb, dropTransferMark } from '../services/bank-import.js';
import { applyCategoryToStoreDb, categoryWillRepeat } from '../services/statement-import.js';
import { bankLinkedStatementRow } from '../services/bank-import.js';
import { applySameCashflowTextToDb } from '../services/cashflow-text.js';
import { isServiceFee } from '../statement.js';
import { trustedNowIso } from '../services/snapshot.js';   // 「上次對齊」的時間：時鐘倒退時不記（#653 r4 #1）
import { isProtoKey } from '../safe-map.js';
import { forgetAsked, ownAgain } from '../own-transfers.js';   // 他說過某個對方帳號是不是他登記的帳戶：編輯又改成相反的，其餘的再問一次；帳戶換了帳號、換了種類或刪掉，那個回答說的就不是它了
import { forgetStatement, fromBank, knownByName } from '../services/account-questions.js';   // 帳號清掉或換了：忘掉它是對帳單的哪一個；哪些帳戶的銀行交易只能靠名字認
import { stampManualBalance } from '../services/manual-balance.js';   // 手動改餘額蓋手動章：日期＝今天、來源＝手動（William 2026-12-16 選 a）
import { stampPrice, stampQuote } from '../services/price-time.js';   // 現價是哪一刻的：IBKR 同步與抓報價拿它比新舊
import { asyncRoute } from './route-helpers.js';   // C4a：repo 改 async 後 handler 全 async——Express 4 不接 async 拋錯，包這層維持「錯誤走全域中介」的原行為

export const crudRoutes = Router();

// 編輯交易 → 自動學習：信用卡帳單走 learnFromStmtEdit（source:'stmt'）、銀行收支走 learnFromBankEdit（source:'bank'）。
// 兩者各自認自己的 source、非自己的直接返回，故一律都呼叫、由各自把關（同一次寫檔內完成）。
const learnFromTxEdit = (/** @type {any} */ db, /** @type {any} */ item, /** @type {any} */ prev, /** @type {boolean} */ chose) => {
  learnFromStmtEdit(db, item, prev);
  learnFromBankEdit(db, item, chose);
};

// 帳戶儲存 → 連動更新既有交易的顯示帳戶名（denormalized 字串）：使用者定 2026-07-21「改一次、處處同步」。同一次寫檔完成。
// ⚠️**銀行交易靠身分比對**（reconcileBankTxAccountNames：遮罩帳號→現有帳戶現名），不靠可能過期的顯示字串——
//   否則「匯入時叫台新 8791、之後改名」的舊交易永遠對不上（實測回報）。整批對齊在每一次編輯帳戶時都跑一次（順手修好其他帳戶的既有 stale）。
//   靠名字連動的有兩種：手動記帳沒有 bankRef；匯入時選了「已經算在裡面」的帳戶沒有記下帳號，它的銀行交易認不出身分。
//   先照舊名改成新名、再對齊：還叫舊名，就看不出那幾筆是他選的，會被末幾碼一樣的帳戶拿走。
//   照舊名改銀行交易多兩個條件，不然可能是別人的：這個帳戶改之前就是「已經算在裡面」的那一種（別的帳戶，帳號對不上、又叫舊名的，可能是以前刪掉的同名帳戶留下的；
//   看改之前的：同一次把幣別改了，以前的交易還是它的）；別的台幣現金帳戶沒有用這個舊名（舊名是空白的另外看，見 sift）。
const onAccountSave = (/** @type {any} */ db, /** @type {any} */ item, /** @type {any} */ prev) => {
  stampManualBalance(item, prev);
  forgetStatement(item, prev);
  const from = asText(prev?.name), old = nameText(prev?.name), to = nameText(item?.name);
  let aligned = 0;
  const holds = (/** @type {any} */ a) => (a.type || 'cash') === 'cash' && (a.currency || 'TWD') === 'TWD';   // 銀行匯入的只有台幣交易，所以只看台幣現金帳戶
  const accounts = db.accounts || [], twins = accounts.filter((/** @type {any} */ a) => nameText(a.name) === old && holds(a));   // 這一筆已經是新名字了，還叫舊名的是別的帳戶
  const mine = old !== undefined && knownByName(prev) && !twins.length;
  // 舊名是空白的，逐筆看帳號（blankTxFollows）。別的空白帳戶沒說過「算在裡面」（例如皮夾），就不靠名字認交易：為了它一筆都不改，那幾筆沒有人認，
  // 他照提示取了名，別家銀行轉給自己的錢反而變成支出（裁示 https://github.com/teacherjung/personal-finance-webapp/pull/846#issuecomment-8049687768 ）。
  // 說過的是別家銀行，也不擋：先取名的只改自己那一家的，剩下的留給最後取名的。說過同一家的，分不出是誰的，先取名的一筆都不改
  const sift = old?.trim() === '' && knownByName(prev) && (!twins.length || (Boolean(to?.trim()) && !twins.some((/** @type {any} */ a) => sameBank(a.askBank, prev.askBank))));
  // 卡片明細一律不動：它多半寫卡名，卡片可能已經改名或刪掉，看不出那幾個字當初指的是卡片還是帳戶；改錯了，退款會抵到別張卡的消費。
  // 代價：編輯消費時改選了銀行帳戶的那幾筆停在舊名，要自己改（裁示 https://github.com/teacherjung/personal-finance-webapp/pull/846#issuecomment-8045301404 ）
  // 舊名或新名是空白的，只改真的從對帳單匯進來的：手動記帳那一格空白，看不出是沒選帳戶、還是記在它名下；改成空白的，之後取了名也認不回來
  const its = sift ? blankTxFollows(accounts, item, prev.askBank, !twins.length) : () => mine;
  const follows = (/** @type {any} */ t) => from.trim() && to?.trim() ? !isCardTx(t) && (!t.bankRef || mine) : fromBank(t) && its(t);
  if (to !== undefined && from !== to) for (const t of db.transactions || []) if (nameText(t.account) === from && follows(t)) { t.account = to; aligned++; }
  aligned += reconcileBankTxAccountNames(db, { acc: item, from: old, prev });   // 銀行交易：認得出身分的對齊到現名（修這次改名＋既有 stale）
  forgetAsked(db, item, prev);   // 排在改名後面：沒有記下帳號的帳戶，要照交易上的名字才知道是哪一個號碼
  // 真的對齊了交易才記時間（依據＝#653 留言 5905965930「開始記錄」）；同一次寫檔。開 app 自動對齊（bank-import.js）也寫同一個欄位。
  const at = aligned ? trustedNowIso(db) : null;   // 時鐘倒退時不記（交易照樣對齊）
  if (at) db.settings = { ...db.settings, accountNamesLastAlignedAt: at };
};

/** 帳戶存檔，寫下去之前再認一次（跟寫入同一次讀改寫）：編號只有它在用；有 seen 的，內容也要跟他打開時看到的一字不差。
 * 編號重複就認不出要改哪一個。編號不是文字的不是程式發的，換一份備份，同一個號碼可能是另一個帳戶，所以連內容一起比。
 * @param {any} db @param {any} item @param {any} prev @param {any} seen 打開編輯窗時看到的那一筆，編號不是文字的才送 */
const sameAccount = (db, item, prev, seen) => {
  const refuse = (/** @type {string} */ message) => Object.assign(new Error(message), { status: 409 });
  if (db.accounts.some((/** @type {any} */ a) => a !== item && a.id === item.id)) throw refuse('這個帳戶的編號壞了，這裡改不了。請到「設定」匯入一份沒有壞的備份。');
  if (seen !== undefined && !isDeepStrictEqual(projectAccount(prev), seen)) throw refuse('帳戶資料跟打開的時候不一樣，這次沒有存。請重新整理頁面，再改一次。');
};

// 枚舉/布林非法值→400（剝掉會落到危險預設，如 cycle→月繳、accounts.type→資產）
const badReq = (res, errors) => res.status(400).json({ error: `欄位值不合法：${errors.join(', ')}` });
const researchConflict = (symbol) => `「${String(symbol || '').trim().toUpperCase()}」已有研究資料，請改用編輯原有研究`;
// 讀寫端剝機密（自主體檢）：cards 剝 pdfPassword、accounts 剝 accountNo（都是 PII，通用清單/下拉不需要）
const TRANSFER_ONE_OFF = '內轉不能標成一次性；只有收入與支出可以。';
const project = (/** @type {string} */ col, /** @type {any} */ x) => col === 'cards' ? projectCard(x) : col === 'accounts' ? projectAccount(x) : x;
for (const col of COLLECTIONS) {
  // cards 讀取端剝機密（自主體檢）：pdfPassword＝身分證字號只有卡片編輯窗需要，通用清單/下拉不需要
  crudRoutes.get(`/api/${col}`, asyncRoute(async (req, res) => res.json((await getCollection(col)).map(x => project(col, x)))));
  crudRoutes.post(`/api/${col}`, asyncRoute(async (req, res) => {
    const { value, errors } = pickWritable(col, req.body);
    if (errors.length) return badReq(res, errors);
    // 缺必填（Codex#11-1）：在路由層給乾淨 400，不讓它撞到櫃檯 tripwire 變 500
    const miss = (REQUIRED_FIELDS[col] || []).filter(f => !(f in value) || value[f] === '' || value[f] == null);
    if (miss.length) return res.status(400).json({ error: `缺少必填欄位：${miss.join('、')}` });
    if (col === 'transactions' && value.oneOff === true && value.type === 'transfer') return res.status(400).json({ error: TRANSFER_ONE_OFF });
    if (col === 'research' && researchSymbolExists(await getCollection('research'), value.symbol)) {
      return res.status(400).json({ error: researchConflict(value.symbol) });
    }
    // 一個月份一筆：兩個視窗同時補記上個月的訂閱費，後到的不收。收了的話畫面只看得到一筆，刪掉又冒出另一筆
    if (col === 'history' && (await getCollection(col)).some(each => each.month === value.month)) {
      return res.status(409).json({ error: '資料在你操作期間被另一個裝置或分頁改過，請重新整理後再存一次' });
    }
    const created = await addItem(col, value, col === 'accounts' ? (_db, item) => stampManualBalance(item) : col === 'holdings' ? (_db, item) => stampPrice(item) : undefined);
    res.json(project(col, created));   // 寫入端也剝機密（Codex r10#2）
  }));
  crudRoutes.put(`/api/${col}/:id`, asyncRoute(async (req, res) => {
    // 「同類/同店一起改」原子化（護欄 G3，2026-07-22）：勾了 applyAll → 單筆編輯（含學習）＋傳播到同鑰匙其他筆
    // **一次寫檔**完成，取代前端「PUT 再另呼 apply」兩次寫（中途失敗＝半套用、且 transactions.js/settings.js
    // 原本沒接錯誤）。傳播丟 apiError（保留字/找不到目標）＝整筆編輯一起 rollback（updateItem 還沒 save）。
    // applyAll 是控制旗標、**非可寫欄位**：先讀出、再從送進白名單的 body 摘掉（免 pickWritable 誤報未知欄位、
    // 也確保它不會被當資料寫進交易）。
    const applyAll = col === 'transactions' && req.body?.applyAll === true;
    const applySameSummary = col === 'transactions' && req.body?.applySameSummary === true;
    const applySameRemark = col === 'transactions' && req.body?.applySameRemark === true;
    const applySameNote = col === 'transactions' && req.body?.applySameNote === true;
    const body = (req.body && typeof req.body === 'object') ? { ...req.body } : {};
    delete body.applyAll;
    delete body.applySameSummary;
    delete body.applySameRemark;
    delete body.applySameNote;
    delete body.expectedNote;
    // 網址只放得下文字。帳戶的編號是數字的，前端把打開時看到的那一筆放在 seen 送回來，數字的 7 跟文字的 "7" 才分得開
    const seen = col === 'accounts' ? body.seen : undefined, id = typeof seen?.id === 'number' && String(seen.id) === req.params.id ? seen.id : req.params.id;
    if (col === 'accounts') delete body.seen;
    const { value, errors } = pickWritable(col, body);
    if (errors.length) return badReq(res, errors);
    /** @type {any} */ let applied = null;
    /** @type {{changed:number,learned:number}|null} */ let appliedNote = null;
    /** @type {{summary:number,remark:number}|null} */ let appliedText = null;
    /** @type {import('../own-transfers.js').OwnQuestion|null} */ let ownAsk = null;
    let quoteRefused = false, categoryLearned = false;
    // 帳單交易改分類 → 自動學習；帳戶改名 → 連動交易顯示名（都在 beforeSave、同一次寫檔）
    const beforeSave = col === 'transactions'
      ? (/** @type {any} */ db, /** @type {any} */ item, /** @type {any} */ prev) => {
          if (Object.hasOwn(value, 'oneOff') && isCardTx(item)) throw Object.assign(new Error('信用卡消費不能標成一次性；請標銀行帳上的那一筆。'), { status: 400 });
          if (value.oneOff === true && item.type === 'transfer') throw Object.assign(new Error(TRANSFER_ONE_OFF), { status: 400 });
          dropTransferMark(item);
          // 只標一次性、只改備註，不是在教分類；勾了同類一起改，就是拿這一筆現在的分類去教
          const chose = applyAll || ['type', 'category', 'subcategory'].some(key => Object.hasOwn(value, key));
          appliedNote = applyCardNoteEdit(db, item, prev, applySameNote, req.body?.expectedNote);
          learnFromTxEdit(db, item, prev, chose);
          if (applySameSummary || applySameRemark) appliedText = applySameCashflowTextToDb(db, item, prev,
            { summary: applySameSummary, remark: applySameRemark });
          if (applyAll) {   // 照本筆現在的分類；鑰匙來自已存的 bankKey/storeKey（服務層擁有、不隨 patch 動）
            if (item.source === 'bank' && item.bankKey) applied = applyLearnedBankToDb(db, String(item.bankKey), item);
            // 帳單傳播只在**滿足 applyCategoryToStoreDb 全部前提**時跑（G3 對抗審查兩輪 confirmed）：
            // worker 對「服務費(不支援整批改)／空分類／保留字 storeKey」都會 throw，而傳播與本筆編輯同一次寫檔，
            // throw 會連本筆編輯一起 rollback（使用者的單筆修改無聲丟失）。這些都是「傳播不適用」而非暫時失敗，
            // 故**在此鏡射 worker 的前提、不適用就略過傳播**（本筆編輯照常存）。前端也不對服務費列顯示勾選框。
            else if (item.source === 'stmt' && item.storeKey && item.category && !isServiceFee(item.storeKey) && !isProtoKey(item.storeKey)) applied = applyCategoryToStoreDb(db, String(item.storeKey), item.category, item.subcategory || '');
          }
          ownAsk = ownAgain(db, item, prev, applied?.turned);   // 同類一起改完才找：剩下的才要問
          categoryLearned = categoryWillRepeat(db, item);   // 存檔提示要不要說「以後會自動歸到」，照這個回報
        }
      : col === 'subscriptions'
        // 續費日錨點（Codex 複審 2026-07-26）：**使用者一改 nextCharge，錨點就跟著換成新號數**。
        // 不能只靠「錨點對不對得上現在的日期」推斷——1/31 的錨點 31 遇到使用者手動改成 4/30 時，
        // min(31,30)=30 剛好對得上，舊錨點會復活、下個月變成 5/31（實測；使用者選的是 30 號）。
        // 這裡是唯一知道「使用者這次真的動了日期」的地方：清空日期就一併清掉錨點。
        // `chargeAnchorDay` 不在 CRUD 白名單，前端送不進來，只由此處與自動推進服務寫。
        ? (/** @type {any} */ db, /** @type {any} */ item, /** @type {any} */ prev) => {
            // ⚠️ 比對**新舊值**、不是「請求有沒有帶這個欄位」（Codex 複審 2026-07-26 第二輪抓到）：
            // 日期未變仍可能隨更新送出；只看欄位存在會把其他欄位的編輯誤當成改期，
            // 將月底錨點重設成當次日期的號數（31 → 28），所以下個月也會縮成 28 號。
            if (!Object.hasOwn(value, 'nextCharge')) return;              // 沒送＝不處理
            const next = String(item.nextCharge || '');
            if (next === String(prev?.nextCharge || '')) return;          // 送了但沒變＝保留既有錨點
            const day = dayOfMonth(next);
            if (day) item.chargeAnchorDay = day; else delete item.chargeAnchorDay;   // 真的改了／清空了
          }
      : col === 'accounts' ? (/** @type {any} */ db, /** @type {any} */ item, /** @type {any} */ prev) => { sameAccount(db, item, prev, seen); onAccountSave(db, item, prev); }
      : col === 'holdings' ? (/** @type {any} */ db, /** @type {any} */ item, /** @type {any} */ prev) => { if (Object.keys(value).join() === 'price') quoteRefused = !stampQuote(item, prev, db.settings); else stampPrice(item, prev); }
      : col === 'research'
        ? (/** @type {any} */ db, /** @type {any} */ item) => {
            if (researchSymbolExists(db.research, item.symbol, item.id)) {
              throw Object.assign(new Error(researchConflict(item.symbol)), { status: 400 });
            }
          }
        : undefined;
    let item;
    try { item = await updateItem(col, id, value, beforeSave); }
    catch (e) { const err = /** @type {any} */ (e); if (err?.status) return res.status(err.status).json({ error: String(err.message || err) }); throw e; }
    if (!item) return res.status(404).json({ error: 'not found' });
    // 寫入端也剝機密（Codex r10#2）——PUT 只改別的欄位也別把存的 PII 吐回。applyAll 時附上傳播計數給前端報數。
    res.json({ ...project(col, item), ...(applied ? { applied } : {}), ...(appliedText ? { appliedText } : {}), ...(appliedNote ? { appliedNote } : {}), ...(ownAsk ? { ownAsk } : {}), ...(quoteRefused ? { quoteRefused } : {}), ...(categoryLearned ? { categoryLearned } : {}) });
  }));
  crudRoutes.delete(`/api/${col}/:id`, asyncRoute(async (req, res) => {
    if (col === 'transactions') {
      // 簽帳金融卡明細（Stage 5b）：那份帳單在兩本帳裡的列互為條件（卡片帳本那筆記了、帳戶那筆才留空）——
      // 單筆刪任一邊都會讓另一邊說謊（刪卡片列＝消費少算；逐筆刪光帳戶列＝銀行批次從匯入紀錄消失、卡片列變孤兒）。
      // 整份帳單是一個單位：要拿掉請從收支頁「匯入紀錄」刪那份帳單（連帶兩本帳一起）。Codex #503 r2#1。
      const list = await getCollection('transactions');
      const t = (list || []).find((/** @type {any} */ x) => x.id === req.params.id);
      if (t && bankLinkedStatementRow(list, t)) {
        return res.status(400).json({ error: '這筆是金融卡帳單自動記的（帳戶明細與刷卡消費明細互相對應）——要移除請到「銀行收支」頁的「匯入紀錄」刪那份帳單，兩本帳會一起拿掉；不能單筆刪。' });
      }
    }
    await deleteItem(col, req.params.id, col === 'accounts' ? (db, gone) => forgetAsked(db, null, gone) : undefined);
    res.json({ ok: true });
  }));
}
// 資產配置目標「整批取代」（護欄 G1，Codex #2）：取代前端「GET→逐筆 DELETE→逐筆 POST」的破壞性流程——
// 中途失敗會把目標半刪半建、救不回。改成一次呼叫、後端**單次寫檔**（replaceCollection 原子）。逐筆驗證＝與單筆
// POST 同一把尺（pickWritable+REQUIRED_FIELDS）；**任一筆壞＝整批 400、什麼都不動**（先全驗完才寫）。
crudRoutes.post('/api/assetTargets/replace', asyncRoute(async (req, res) => {
  const list = req.body?.targets;
  if (!Array.isArray(list)) return res.status(400).json({ error: '需要 targets 陣列' });
  const items = [];
  for (let i = 0; i < list.length; i++) {
    const { value, errors } = pickWritable('assetTargets', list[i]);
    if (errors.length) return badReq(res, errors.map(e => `targets[${i}]：${e}`));
    // assetTargets 不在 REQUIRED_FIELDS，這裡明確要求 class＋targetPct（整批取代不留半殘目標）——pickWritable
    // 對壞數字是「安全剝掉」（value 少了 targetPct）、對 class 是自由字串，故在此顯式驗，任一筆壞＝整批 400。
    if (!value.class || typeof value.class !== 'string') return res.status(400).json({ error: `targets[${i}] 缺類別名稱` });
    if (typeof value.targetPct !== 'number') return res.status(400).json({ error: `targets[${i}] 目標 % 需為數字` });
    items.push({ id: uid(), ...value });
  }
  res.json(await replaceCollection('assetTargets', items));
}));

// 開 app 自動對齊帳戶名（護欄式同步，使用者定 2026-07-21）：修「帳戶改名後既有交易顯示名沒跟上」的舊資料，
// 比照 /snapshot/auto、/normalize-auto——零操作、僅有變動時寫檔。前端在開機序列呼叫一次。
crudRoutes.post('/api/accounts/reconcile-names', asyncRoute(async (req, res) => res.json(await reconcileAccountNamesAuto())));

// 只由後端自己寫入，前端唯讀 → 僅提供 GET。
// securityTrades／stockFundamentals 都有專屬 GET（回應契約與權限語意不同），不可再開裸集合端點。
for (const col of READONLY_COLLECTIONS) {
  if (col === 'securityTrades' || col === 'stockFundamentals' || col === 'parseRecipes') continue;   // parseRecipes：內部快取、P2-3 才有前端徽章需求，不開裸端點
  crudRoutes.get(`/api/${col}`, asyncRoute(async (req, res) => res.json(await getCollection(col))));
}
