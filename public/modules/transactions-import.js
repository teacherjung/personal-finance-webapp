// @ts-check
// 信用卡帳單匯入工作流（系統優化階段二①，2026-07-24 從 transactions.js 搬出、搬家不裝修）：
// 上傳 PDF/XLSX → 後端解密解析分類 → 預覽確認（可改卡/改分類/勾選）→ 寫入記帳 → 匯入完成摘要，
// 加上「匯入紀錄」批次管理（改期別/整批改卡/整批刪除）。transactions.js 只留頁面本體（列表/編輯/店家檔案）。
// 接線方式＝與 transactions.js 相同的直接 import（**不採 portfolio-*-actions 的 deps 工廠**：那要把
// 每一行 api/esc/money 改寫成 deps.xxx，textual churn 違反搬家不裝修；本檔為逐字搬移＋三個最小接縫）。
// 循環 import 安全：本檔 ↔ transactions.js ↔ app.js 成環，所有 import 綁定一律只在函式內取用
//（勿在檔案頂層取用＝TDZ 陷阱，見 theme.js 註記）；transactions.js 的三個接縫
//（renderTransactions／expenseParents／setMonthFilter）皆為呼叫時取用。
import { api, byId, money, esc, monthKey, openForm, toast, currentNavSeq, watchModalRoot } from '../app.js';
import { icon } from './icons.js';
import { asText, nameOrBlank } from './html-escape.js';
import { cardLastFourSuffix } from './card-last-four.js';   // 卡側末四碼標籤的行為本體：{toString:null} 炸彈值炸不出＝不顯示（Codex #541 r4/r5）
import { fileToBase64 } from './file-util.js';
import { openModalShell } from './modal-shell.js';
import { importFeesHtml, previewFeeTagHtml } from './card-fees-view.js';   // 帳單費用點名（功能候選 6-6）：匯入完成窗點出這期的費用
import { renderTransactions, expenseParents, setMonthFilter } from './transactions.js';
import { gateSummaryHtml, unknownIssuerNoticeHtml, aiUnknownCardNoticeHtml, recipeUnknownCardNoticeHtml } from './reconcile-summary.js';
import { birthText } from './recipe-birth-text.js';   // 出生失敗原因的白話字典（單一住所）
import { shouldOfferAi, shouldAskBeforeSend, runAiFallback, snapshotUpload, aiConsentBodyHtml, aiErrorText, aiCardPreviewBadgeHtml, recipePreviewBadgeHtml, AI_CONSENT_TITLE, AI_CONSENT_SUBMIT_LABEL, AI_CONSENT_BUSY_LABEL_CARD } from './ai-consent.js';   // 批二：卡片 AI 同意路線（判準與文案同一個家）
// 密碼窗文案與開窗編排借銀行那套（單一住所 cashflow-model.js；P0.5＝兩條匯入線同一種體驗、同一份句子與時序防線）
import { REMEMBER_PW_LABEL, runCardUpload, bankUploadGate, openWhenOnPage } from './cashflow-model.js';
import { defaultWithTimeout, MODE_TIMEOUT_MS } from './backup-export.js';

// 卡片上傳的連點鎖＝模組層級（不掛按鈕元素，同銀行 #438 r3 教訓：重繪換掉按鈕鎖會蒸發）
let cardUploadBusy = false;

// ---- 信用卡帳單匯入（上傳 PDF → 後端解密解析分類 → 預覽確認 → 寫入記帳）----
// fileToBase64 已歸戶 file-util.js（系統優化 U1）
export async function openStatementUpload() {
  // 開窗前時序（連點鎖／載卡片時切頁作廢／finally 解鎖）收進 runCardUpload（cashflow-model.js，行為題可直測）
  const result = await runCardUpload({
    busy: { get: () => cardUploadBusy, set: (v) => { cardUploadBusy = v; } },
    navSeq: currentNavSeq,
    watchModal: watchModalRoot,   // r16：載卡片期間使用者開了別的窗＝這一窗不可蓋掉它
    loadCards: async () => (await api('/cards')).filter((/** @type {any} */ c) => (c.type || 'credit') === 'credit'),
    openUploadForm: (cards) => openCardUploadForm(cards),
  });
  if (result === 'nocards') toast('請先到「卡片追蹤」新增一張信用卡', true);
}

/** 卡片上傳的表單本體（onSubmit 流程與密碼窗都住這裡；時序防線在 runCardUpload）。 @param {any[]} cards */
function openCardUploadForm(cards) {
  let file = null;
  // ⚠️ preview／remember 都有 await，回來時可能已切頁（r3#2）——存開窗當下的路由序號，
  //   每個後續窗（選卡/預覽/密碼窗）開啟前都核對；序號變了＝一個都不開。
  const seq0 = currentNavSeq();
  const onPage = () => seq0 === currentNavSeq();   // 整條卡片匯入流程共用（含選卡/改卡重解析）——r4 逐條路都要守
  // 第二窗（P0.5）：已存密碼池（各卡＋記住的）全敗＝後端回 code:'pdf_password' 才開。
  // 告知句依模式分流（借銀行同一份挑句；問不到＝保守當雲端講）、勾「記住」預設不勾。
  // typedPw＝使用者這次輸入的密碼，往後選卡/改卡重解析要沿用（r1#3：沒勾記住時正確密碼不在任何池裡）。
  const openPasswordWindow = async (/** @type {string} */ b64, /** @type {string} */ fileName = '') => {
    // 挑句＋切頁作廢都走 bankUploadGate（r2#2：問 /mode 期間切頁＝不開密碼窗，補上這條非同步縫；
    // 挑句判準與保守方向沿用同一份，不另抄）。
    const modalOk = watchModalRoot();   // r16：問 /mode 之前先看一眼共用彈窗格（唯讀，不可用 claim——那會搶走現在那個窗的擁有權）
    const g = await bankUploadGate({ fetchMode: () => api('/mode'), withTimeout: defaultWithTimeout, timeoutMs: MODE_TIMEOUT_MS, navSeq: currentNavSeq });
    // 等 /mode（或更早的 preview）時切了頁、或**別人接管了 #modal-root**（使用者關掉上傳窗、改開別的窗）
    // ＝這一窗不屬於眼前畫面，開下去會蓋掉後開的窗並毀掉未存輸入（r16）
    if (g.stale || !onPage() || !modalOk()) return;
    openForm({
      title: '這份帳單需要密碼',
      fields: [
        { key: 'password', label: g.label, type: 'password', full: true, placeholder: '通常是身分證字號' },
        { key: 'remember', label: REMEMBER_PW_LABEL, type: 'checkbox', full: true },
      ],
      onSubmit: async (/** @type {any} */ data, /** @type {any} */ ctx) => {
        // r18/r21：排下一窗的判準＝還在同一頁**且**（還沒關窗／或這次是送出成功的交棒）——
        //   使用者按取消也是「自己關的」，但那是撤銷、不放行。
        const canOpenNext = () => onPage() && ctx.owns.handoff();
        const pw = data.password || '';
        // 「記住密碼」抽成一支：模板成功路與 AI 後備路**都要記**（Codex r5#3——card_unrecognized
        // 代表 PDF 已被這組密碼打開、只是版面認不得；勾了記住卻只在模板路記＝下次上傳又要再問）。
        const rememberPw = async () => {
          if (!(data.remember && pw)) return;
          try { await api('/statement/password/remember', { method: 'POST', body: { password: pw } }); }
          catch { if (onPage()) toast('密碼記不進去（匯入不受影響），可稍後再試', true); }
        };
        /** @type {any} */ let r;
        try {
          r = await api('/statement/preview', { method: 'POST', body: { data: b64, password: pw } });
        } catch (e) {
          // 批二：密碼對了、但版面認不得 ⇒ 同一套 AI 後備（pw 必須一路帶——AI 路自己會再抽一次字）
          if (!shouldOfferAi(e)) throw e;
          await rememberPw();
          if (await askBeforeSendAi()) {
            // fileName 從上傳窗一路帶進來（Codex r1#3 附帶）：這裡本來丟 ''，同意窗會顯示「未命名」
            if (runAiFallback({ err: e, canOpenNext, openConsent: () => openAiConsentWindow(b64, pw, fileName) }) === 'rethrow') throw e;
            return;
          }
          await sendCardToAi(b64, pw, canOpenNext);
          return;
        }
        await rememberPw();
        openWhenOnPage(canOpenNext, () => handlePreviewResult(r, b64, cards, pw, onPage));   // 切頁／被接管都作廢（排程＋執行兩次核對）
      },
    });
  };
  openForm({
    title: '上傳信用卡帳單',
    fields: [
      { key: 'file', label: '帳單檔案（PDF 或 XLSX；系統自動辨識銀行與卡片，認不出才會請你選）', type: 'file', full: true }
    ],
    onMount: (/** @type {any} */ root) => {
      const inp = root.querySelector('#f_file');
      if (inp) { inp.accept = '.pdf,.xlsx,application/pdf,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'; inp.onchange = () => { file = inp.files?.[0] || null; }; }
    },
    onSubmit: async (/** @type {any} */ _data, /** @type {any} */ ctx) => {
      // ⚠️ 第一個 await 之前先凍快照（Codex r1#3；同銀行線 cashflow.js 的 r1#1）：`file` 是 onchange
      //   會改寫的外層變數——選 A 按送出、請求在途時改選 B，晚讀的 `file?.name` 會變成 B 的名字，
      //   同意窗於是顯示 B、實際送出的卻是 A ＝ 對錯的帳單取得同意。之後所有路只認 snap。
      const snap = snapshotUpload(file);
      if (!snap) throw new Error('請先選擇帳單檔案（PDF 或 XLSX）');
      const canOpenNext = () => onPage() && ctx.owns.handoff();   // r18：同上
      const b64 = await fileToBase64(snap.file);
      try {
        const r = await api('/statement/preview', { method: 'POST', body: { data: b64 } });
        // openForm 送出後會清空 #modal-root，後續彈窗也在 #modal-root，故延到關閉之後再畫（切頁作廢）
        openWhenOnPage(canOpenNext, () => handlePreviewResult(r, b64, cards, '', onPage));
      } catch (e) {
        if (/** @type {any} */ (e).code === 'pdf_password') { openWhenOnPage(canOpenNext, () => openPasswordWindow(b64, snap.fileName)); return; }   // 池全敗＝跳密碼窗
        // 批二：內建範本認不得＝提供 AI 入口（判準與競態防線同銀行線 runAiFallback；不吐原紅字——
        // 同意窗第一行已講「認不出版面」，William 2026-08-12 的裁示在卡片線同樣適用）。
        if (!shouldOfferAi(e)) throw e;
        if (await askBeforeSendAi()) {
          if (runAiFallback({ err: e, canOpenNext, openConsent: () => openAiConsentWindow(b64, '', snap.fileName) }) === 'rethrow') throw e;
          return;
        }
        await sendCardToAi(b64, '', canOpenNext);
      }
    }
  });

  /** 送 AI 之前要不要先問？（同銀行線：設定讀不到＝當「要問」——猜錯的代價是沒問就把帳單送出去） */
  async function askBeforeSendAi() {
    try { return shouldAskBeforeSend(await api('/settings')); } catch { return true; }
  }
  /** 直接送 AI 解讀（不開同意窗；askBeforeSend 關閉時）。⚠️ 第一行就驗 canOpenNext——
   *  await 設定期間使用者可能已關窗/切頁，那時連請求都不可以發（發了＝帳單出門＋花錢）。 */
  async function sendCardToAi(/** @type {string} */ b64, /** @type {string} */ pw, /** @type {() => boolean} */ canOpenNext) {
    if (!canOpenNext()) return;
    try {
      const r = await api('/statement/preview', { method: 'POST', body: { data: b64, ...(pw ? { password: pw } : {}), useAi: true } });
      openWhenOnPage(canOpenNext, () => handlePreviewResult(r, b64, cards, pw, onPage));
    } catch (e) {
      throw new Error(aiErrorText(/** @type {any} */ (e).code, /** @type {any} */ (e).message), { cause: e });
    }
  }
  /** AI 同意窗（卡片版文案＝aiConsentBodyHtml 的 kind:'card' 變體）。 */
  function openAiConsentWindow(/** @type {string} */ b64, /** @type {string} */ pw, /** @type {string} */ fileName) {
    openForm({
      title: AI_CONSENT_TITLE,
      fields: [],
      bodyHtml: aiConsentBodyHtml({ fileName, kind: 'card' }),
      submitLabel: AI_CONSENT_SUBMIT_LABEL,
      busyLabel: AI_CONSENT_BUSY_LABEL_CARD,   // r1#5：卡片單讀、沒有仲裁，不借銀行那句
      onSubmit: async (/** @type {any} */ _data, /** @type {any} */ ctx) => {
        const canOpenNext = () => onPage() && ctx.owns.handoff();
        await sendCardToAi(b64, pw, canOpenNext);
      },
    });
  }
}

// 自動預覽結果：判得出卡片就直接預覽；認不出就請使用者從候選（或全部卡）選一張。
// typedPw＝使用者這次在密碼窗輸入的密碼（免選卡失敗才有值）；選卡/改卡重解析要沿用（r1#3）。
// onPage＝整條流程共用的切頁作廢判準（r4：選卡/改卡那條 await 也要守，不只前段）；未傳＝恆 true（相容）。
function handlePreviewResult(r, b64, cards, typedPw = '', onPage = () => true) {
  if (r.resolvedCard) return openStatementPreview(r.resolvedCard.id, r, b64, cards, typedPw, onPage);
  openCardChoice(r, b64, cards, typedPw, onPage);
}

// 認不出卡片時請使用者選（候選優先，無候選則列全部信用卡），選後用該卡重新解析預覽。
function openCardChoice(r, b64, cards, typedPw = '', onPage = () => true) {
  const pick = (r.candidates && r.candidates.length) ? r.candidates : cards;
  // AI 路：抄回的機構名只當顯示（不參與歸卡——#518 的判準不給 AI 投票權），幫使用者辨認是哪家的帳單
  // 規則卡（engine:'recipe'）這一次沒有請 AI：末四碼是程式照學過的版面讀的，不可說成 AI 讀到／AI 抄的。
  const byRecipe = r.engine === 'recipe';
  // 這串字會當欄位標籤交給 openForm，由外殼跳脫一次；這裡再 esc 一次，名字裡的 & 會變成 &amp; 給人看到。
  const who = r.aiIssuer ? `${byRecipe ? '這份看起來是' : 'AI 讀到'}「${r.aiIssuer}」的帳單` : (r.bank ? r.bank + '帳單' : '這份帳單');
  // AI 路（Grok 掃#2）：機構名與末四碼**都是 AI 抄的、都可能有誤**——候選清單是照這組末四碼篩的，
  // 抄錯會把使用者往錯的卡推一把；就地講清楚，選卡的最後把關是人。
  const detail = `${who}${r.lastFour ? `（末四碼 ${r.lastFour}）` : ''}${r.aiIssuer ? `——${byRecipe ? '這是用學過的版面讀的' : '機構名與末四碼都是 AI 抄的'}、可能有誤，請對照帳單原本選卡` : ''}`;
  openForm({
    title: '選擇要記到哪張卡片',
    size: 'sm',
    fields: [
      { key: 'cardId', label: `${detail}，系統無法確定是哪張卡，請選：`, type: 'select',
        // 卡側末四碼過安全網（Codex #541 r4）：pick 的 fallback＝/api/cards 原始資料，
        // {toString:null} 這族裸插值會讓選卡窗整個 TypeError——伺服器回應安全了、這裡也要。
        options: pick.map(c => ({ value: c.id, label: asText(c.name) + cardLastFourSuffix(c.lastFour) })) }
    ],
    onSubmit: async (data, /** @type {any} */ ctx) => {
      // 沿用使用者輸入的密碼（r1#3）：後端 previewForCard 會把它排在池最前；不帶＝沒勾記住時又失敗
      const canOpenNext = () => onPage() && ctx.owns.handoff();   // r18：同上
      // AI 路憑票（批二）：帶 aiTicket＝後端取回同一份已驗收＋已過閘的答案，不重跑模型也不再抽字
      const pr = await api(`/cards/${data.cardId}/statement/preview`, { method: 'POST', body: { data: b64, password: typedPw, ...(r.aiTicket ? { aiTicket: r.aiTicket } : {}) } });
      openWhenOnPage(canOpenNext, () => openStatementPreview(data.cardId, pr, b64, cards, typedPw, onPage));   // r4：重解析期間切頁／被接管＝不開
    }
  });
}

// 預覽確認：頂部可改「記到哪張卡」（改了就用該卡重新解析＝重算重複標記）；只選「分類」（子類自動判斷用）；
// 可勾選；重複預設不勾、真正繳款不可匯入、退款可匯入。b64=原始檔（改卡重新解析用）、cards=所有信用卡。
function openStatementPreview(cardId, r, b64, cards, typedPw = '', onPage = () => true) {
  const root = byId('modal-root');
  let curCard = cardId, curR = r, previewSort = 'none';   // 'none'（原始順序）｜'asc'｜'desc'（依店名）
  let busy = false, finished = false;
  const hash = window.location.hash, nav = currentNavSeq();
  const samePage = () => onPage() && currentNavSeq() === nav && window.location.hash === hash;
  const detected = `${curR.bank ? curR.bank : (curR.aiIssuer ? `${curR.engine === 'recipe' ? '看起來是' : 'AI 讀到'}「${curR.aiIssuer}」` : '未知')}${curR.lastFour ? ` · 末四碼 ${curR.lastFour}` : ''}`;   // 原文即可——標題由外殼負責 esc（防雙重跳脫）
  // 重繪前把目前的勾選與分類選擇存回資料，排序後不遺失
  const syncEdits = () => curR.transactions.forEach((t, i) => {
    const cb = root.querySelector(`input[data-row="${i}"]`);
    if (cb) t._checked = cb.checked;
    const cat = /** @type {any} */ (root.querySelector(`select[data-cat="${i}"]`));
    // data-autocat/autosub 是「這筆的原始自動判斷」＝固定基準，不可被使用者選值覆蓋（自主體檢）：
    // 選回原分類時，子類要能還原成原本的 autosub（存 t._autoSub 一次、往後都拿它比）
    if (cat) {
      if (t._autoCat === undefined) { t._autoCat = cat.dataset.autocat; t._autoSub = cat.dataset.autosub || ''; }
      t.category = cat.value;
      t.subcategory = (cat.value === t._autoCat) ? t._autoSub : '';
    }
  });
  const applyPreviewSort = () => {
    const key = (t) => (t.store || t.desc || '');
    if (previewSort === 'asc') curR.transactions.sort((a, b) => key(a).localeCompare(key(b), 'zh-Hant'));
    else if (previewSort === 'desc') curR.transactions.sort((a, b) => key(b).localeCompare(key(a), 'zh-Hant'));
    else curR.transactions.sort((a, b) => (a._ord || 0) - (b._ord || 0));   // 還原原始順序
  };
  const catSelHtml = (i, cat, sub) => `<select data-cat="${i}" data-autocat="${esc(cat)}" data-autosub="${esc(sub || '')}">${expenseParents().map(c =>
    `<option value="${esc(c)}" ${c === cat ? 'selected' : ''}>${esc(c)}</option>`).join('')}</select>`;
  // 卡側末四碼過安全網（Codex #541 r4：cards＝/api/cards 原始資料，裸 String() 對炸彈值丟 TypeError）
  const cardOpts = () => cards.map(c => `<option value="${esc(c.id)}" ${c.id === curCard ? 'selected' : ''}>${esc(c.name)}${cardLastFourSuffix(c.lastFour, esc)}</option>`).join('');

  const doImport = async (valid, close, setBusy) => {
    if (busy || finished || !valid()) return;
    const picked = [];
    root.querySelectorAll('input[data-row]:checked').forEach(cb => {
      const i = cb.dataset.row;
      const t = curR.transactions[Number(i)];
      const cat = root.querySelector(`select[data-cat="${i}"]`);
      const category = cat ? cat.value : t.category;
      // 分類沒改→沿用自動子類；改了→子類清空（原子類不屬於新分類）
      const subcategory = cat ? (cat.value === cat.dataset.autocat ? cat.dataset.autosub : '') : t.subcategory;
      picked.push({ ...t, category, subcategory });
    });
    if (!picked.length) return toast('沒有勾選任何項目', true);
    setBusy(true);
    let out;
    try {
      // 帳單期別由後端從帳單表頭讀出（curR.statementMonth），跟著匯入一起存進每一筆（使用者定 2026-07-19）
      // 批四：票一併送——AI 讀的＝匯入後學規則卡（下期免費）；規則卡讀的＝畢業計數。沒有票＝照舊。
      out = await api(`/cards/${curCard}/statement/import`, { method: 'POST', body: { transactions: picked, statementMonth: curR.statementMonth || '', statementDue: curR.statementDue ?? null, statementDueDate: curR.statementDueDate || '', ...(typeof curR.aiTicket === 'string' ? { aiTicket: curR.aiTicket } : {}) } });
    } catch (e) {
      if (valid()) { setBusy(false); toast('匯入失敗：' + e.message, true); }
      return;
    }
    // 後端成功便終止這份預覽的保存入口；列表更新失敗不能讓同一份請求重送。
    finished = true;
    if (!valid()) return;
    let canCommit = valid;
    try {
      if (!onPage()) return;   // r5#1：匯入（含寫入）完成後切頁＝不動月份、不開完成窗、不重繪舊頁（資料已存）
      // 批四 r6#4→r7#2：出生結果不可靜默、且不可過度承諾——規則卡只保證「下期先免費試讀」，
      // 對不上/驗算紅照樣退 AI；失敗要講卡在哪一關（白話字典＝recipe-birth-text 同一份）。
      if (out && out.recipeBirth) {
        if (out.recipeBirth.saved) toast('已把這個版面學成規則卡——下期同版面會先免費試讀，讀不動才會再用 AI');
        else toast(`這期沒學成規則卡（帳單照樣匯好了）：${birthText(out.recipeBirth.reason)}。下期照舊會先試已有的規則卡、不行再用 AI`, true);
      }
      // 匯入後跳到「筆數最多」的月份：信用卡帳單主體常落在前一個月，避免停在幾乎空的最新月
      const mc = {};
      picked.forEach(t => { const m = (t.date || '').slice(0, 7); if (m) mc[m] = (mc[m] || 0) + 1; });
      const topMonth = Object.entries(mc).sort((a, b) => b[1] - a[1])[0];
      if (topMonth) setMonthFilter(topMonth[0]);
      let modalOk;
      if (out.imported > 0) modalOk = openImportDone(out, samePage);
      else { close(); toast(`沒有新增任何項目${out.skipped ? `（略過 ${out.skipped} 筆重複或不可匯入）` : ''}`); modalOk = watchModalRoot(); }
      canCommit = () => samePage() && modalOk();
      await renderTransactions(canCommit);
    } catch (e) { if (canCommit()) toast('畫面更新失敗：' + e.message, true); }
  };

  const draw = () => {
    curR.transactions.forEach((t, i) => { if (t._ord === undefined) t._ord = i; });   // 記原始順序（供「取消排序」還原）
    const sortInd = previewSort === 'asc' ? '▲' : previewSort === 'desc' ? '▼' : '⇅';
    const rowsHtml = curR.transactions.map((t, i) => {
      const dis = t.isPayment;                       // 只有真正繳款不可匯入；退款是要保留的消費抵減
      const isRefund = t.isRefund || (Number(t.amount) < 0 && !t.isPayment);
      const checked = t._checked !== undefined ? t._checked : (!dis && !t.duplicate);   // 沿用使用者勾選，否則重複預設不勾
      // 調整列自己的標籤（Grok 掃#6）：負的回饋金/折抵標成「退款」會誤導成店家退款——
      // 它是帳單層級的具名調整（利息/年費/回饋），照實標「調整」（文案草稿、William 可改）
      const status = t.isPayment ? '<span class="tag">繳款</span>'
        : t.duplicate ? '<span class="tag amber">已存在</span>'
          : t.isAdjustment ? '<span class="tag amber">調整</span>'
            : isRefund ? '<span class="tag amber">退款</span>' : '<span class="tag green">新</span>';
      // 帳單費用點名（6-6）：後端預覽標的種類；紅不紅照後端給的 feeAvoidable（循環利息、違約金＝準時繳清就不會有）
      const feeTag = previewFeeTagHtml(t, { esc });
      return `<tr class="${dis ? 'muted' : ''}">
        <td><input type="checkbox" data-row="${i}" ${checked ? 'checked' : ''} ${dis ? 'disabled' : ''}></td>
        <td class="nowrap">${esc(t.date || '')}</td>
        <td title="${esc(t.desc)}">${esc(t.store || t.desc)}</td>
        <td>${dis ? '—' : catSelHtml(i, t.category, t.subcategory)}</td>
        <td class="num ${isRefund ? 'pos' : ''}">${isRefund ? '+' : ''}${money(Math.abs(t.amount))}</td>
        <td>${status}${feeTag}</td>
      </tr>`;
    }).join('');
    // 外殼歸戶（U3 擴大②）：backdrop:false＝保留原「無背景點擊關閉」語意——這窗滿是勾選與
    // 分類編輯，背景誤點不可毀掉編輯（同 openRulePreview 級的保護，原程式本來就沒掛）
    const { close } = openModalShell({
      title: `帳單預覽（${detected}）`, size: 'xl', backdrop: false,
      bodyHtml: `
        <div style="display:flex;gap:14px;align-items:center;flex-wrap:wrap;margin-bottom:10px">
          <label style="margin:0;display:flex;align-items:center;gap:8px">記到卡片
            <select id="previewCard">${cardOpts()}</select></label>
          <span class="muted" style="font-size:12.5px">共 ${curR.transactions.length} 筆。判斷錯了可在此改卡片；分類可逐筆改；「已存在」＝之前匯過（預設不重記）；真正繳款不匯入，退款會保留為消費抵減。</span>
        </div>
        ${curR.engine === 'recipe' ? recipePreviewBadgeHtml(curR) : aiCardPreviewBadgeHtml(curR)}
        ${curR.engine === 'ai' ? aiUnknownCardNoticeHtml() : curR.engine === 'recipe' ? recipeUnknownCardNoticeHtml() : unknownIssuerNoticeHtml(curR.bankEvidence)}
        ${gateSummaryHtml(curR.reconcile, 'card')}
        <div class="tbl-wrap" style="max-height:48vh;overflow-y:auto">
          <table><thead><tr><th></th><th>消費日</th><th id="pvSortNote" style="cursor:pointer;user-select:none" title="依店名排序">說明 <span class="muted">${sortInd}</span></th><th>分類</th><th class="num">金額</th><th>狀態</th></tr></thead>
          <tbody>${rowsHtml}</tbody></table>
        </div>
        <div class="form-actions"><button type="button" class="btn-ghost" data-cancel>取消</button>
          <button type="button" class="btn" id="doImport">匯入勾選項目</button></div>`,
    });
    const dialog = root.querySelector('.modal'), modalOk = watchModalRoot();
    const valid = () => samePage() && modalOk() && root.querySelector('.modal') === dialog;
    const saveBtn = root.querySelector('#doImport'), cardSelect = root.querySelector('#previewCard');
    const setBusy = (value) => { busy = value; saveBtn.disabled = value; cardSelect.disabled = value; };
    root.querySelector('[data-cancel]').onclick = close;
    saveBtn.onclick = () => doImport(valid, close, setBusy);
    root.querySelector('#pvSortNote').onclick = () => {   // 說明欄排序：原始 → 店名 A→Z → Z→A → 原始
      if (busy || finished || !valid()) return;
      syncEdits();
      previewSort = previewSort === 'asc' ? 'desc' : previewSort === 'desc' ? 'none' : 'asc';
      applyPreviewSort();
      draw();
    };
    cardSelect.onchange = async (e) => {
      if (busy || finished || !valid()) return;
      const newId = e.target.value;
      setBusy(true);
      try {
        // 沿用使用者輸入的密碼（r1#3）：改卡重解析時 typedPw 排在池最前，沒勾記住也開得了
        const pr = await api(`/cards/${newId}/statement/preview`, { method: 'POST', body: { data: b64, password: typedPw, ...(curR.aiTicket ? { aiTicket: curR.aiTicket } : {}) } });
        if (!onPage()) return;   // r4：改卡重解析 await 期間切頁＝不重建舊預覽窗
        if (!valid()) return;
        busy = false;
        curCard = newId; curR = pr; previewSort = 'none'; draw();   // 換卡＝重算重複標記、排序回原始
      } catch (err) {
        if (!valid()) return;
        setBusy(false); toast('改卡片重新解析失敗：' + err.message, true); cardSelect.value = curCard;
      }
    };
  };

  draw();
}

// 匯入完成：確認記到哪張卡，選錯可當場整批改（其餘晚點也能從「匯入紀錄」改）。
// 匯入完成摘要（使用者定 2026-07-19）：把「這批有什麼需要你看一眼」講出來——第一次見到的店家
// （名字/分類可能還沒學好）與落在「其他」的筆數。非阻斷：只是提示，不擋匯入流程。
/** @param {any} out */
function importSummaryHtml(out) {
  const news = Array.isArray(out.newStores) ? out.newStores : [];
  const un = Number(out.uncategorized || 0);
  if (!news.length && !un) return '';
  const shown = news.slice(0, 6).map(s => esc(s)).join('、');
  return `<div class="hint" style="margin:10px 0 0">
    ${news.length ? `<div>🆕 第一次見到 <b>${news.length}</b> 家店：${shown}${news.length > 6 ? ` 等${news.length}家` : ''}<br>
      <span style="font-size:11.5px">名字或分類不對的話，到「設定 → 帳單說明／分類學習」改一次，以後就記住了。</span></div>` : ''}
    ${un ? `<div style="${news.length ? 'margin-top:8px' : ''}">📂 有 <b>${un}</b> 筆落在「其他／未分類」——在「信用卡費」點該筆的編輯改分類；同一家店還有其他筆時，「同時套用「分類」「子分類」到其他相同的店家」選「是」就會一起改。</div>` : ''}
  </div>`;
}

/** @param {any} out @param {() => boolean} samePage */
function openImportDone(out, samePage) {
  // 外殼歸戶（U3 擴大②）：backdrop:false＝原程式本來就沒有背景點擊關閉（搬家不裝修）
  const { root, close } = openModalShell({
    title: '匯入完成', size: 'sm', backdrop: false,
    bodyHtml: `
      <p>已匯入 <b>${out.imported}</b> 筆到「<b>${esc(out.cardName || '')}</b>」${out.skipped ? `<span class="muted">，略過 ${out.skipped} 筆（重複或不可匯入）</span>` : ''}。</p>
      ${importFeesHtml(out.fees, { esc, money })}
      ${importSummaryHtml(out)}
      <p class="muted" style="font-size:12.5px;margin-top:6px">記錯卡片了嗎？可以現在整批改到別張卡（之後也能從右上「匯入紀錄」改）。</p>
      <div class="form-actions">
        <button type="button" class="btn-ghost" data-reassign>改到其他卡片</button>
        <button type="button" class="btn" data-done>完成</button>
      </div>`,
  });
  const dialog = root.querySelector('.modal');
  let modalOk = watchModalRoot();
  const dismiss = () => {
    const mayContinue = modalOk() && root.querySelector('.modal') === dialog;
    close();
    // 完成窗的正常關閉不撤回列表刷新；失效戳不能藉舊關閉事件復活。
    if (mayContinue && !root.firstElementChild) modalOk = watchModalRoot();
  };
  root.querySelector('[data-done]').onclick = dismiss;
  root.querySelector('.x-close').onclick = dismiss;
  let loadingCards = false;
  const canOpen = () => samePage() && modalOk() && root.querySelector('.modal') === dialog;
  root.querySelector('[data-reassign]').onclick = async () => {
    if (loadingCards || !canOpen()) return;
    loadingCards = true;
    try {
      await openReassignPicker({ batchId: out.batchId, fromCardId: out.cardId, cardName: out.cardName }, { canOpen, samePage });
    } finally { loadingCards = false; }
  };
  return () => modalOk();
}

// 匯入紀錄的改動（設年月／改卡片／刪除）跨窗共用這一份：送出去之後窗可以關掉再打開，那個改動還算數。
const batchState = {
  opening: 0,      // 最後一次要求開窗或重讀的序號
  pending: 0,      // 送出去還沒有結果的改動
  revision: 0,     // 每有一個改動寫好（或可能寫好）就加一：在那之前讀的清單算舊的
  note: '',        // 最近一個改動的結果怎麼說；重讀失敗時要一起講，讀到新清單就清掉
  behind: false,   // 後面那張列表還沒跟著重讀
  window: /** @type {{mine: () => boolean, lock: (text: string) => void, locked: boolean}|null} */ (null),   // 最後畫出來的那一窗
};
const ONLY_LOOK = '下面是之前讀到的內容，只能看。';

/** 一個改動的結果，三選一：done＝後端確認寫好（它的回應）；refused＝後端回話說不行（它的原話）；unsure＝不知道有沒有寫進去（要對人說的話）。
 * @typedef {{done: any, refused: string, unsure: string}} BatchOutcome */

/** 送出一個改動。斷線、或回來的東西看不懂都算 unsure：後端可能已經寫了，所以不重送，也不說成失敗。
 * @param {{what: string, path: string, body: any, known: (r: any) => boolean}} change known＝看得懂的成功回應長怎樣
 * @returns {Promise<BatchOutcome>} */
async function sendBatchChange({ what, path, body, known }) {
  const out = { done: /** @type {any} */ (null), refused: '', unsure: '' };
  batchState.pending++;
  try {
    const r = await api(path, { method: 'POST', body });
    if (r?.ok === true && known(r)) out.done = r;
  } catch (e) { if (e.answered) out.refused = e.message; }
  finally { batchState.pending--; }
  if (out.refused) return out;
  if (!out.done) out.unsure = `「${what}」的結果未確認：沒有收到完整的回應，資料可能已經改了。請重新讀取匯入紀錄核對，先不要再做一次。`;
  batchState.revision++;
  batchState.behind = true;
  batchState.note = out.unsure || '剛才的改動已經存好，但';
  return out;
}

/** 改動有結果了。還在送出時的那一頁：報結果、重畫後面的列表。眼前開著匯入紀錄（原來那一窗，或等待時關掉又打開的）：換成新的內容；結果未確認就寫在窗裡、鎖住，等人自己重讀。
 * @param {BatchOutcome} out @param {() => boolean} samePage
 * @param {(r: any) => string=} said 寫好了怎麼說；沒給＝只有結果未確認才說 @param {string=} failed 後端說不行時，加在它的話前面 */
async function settleBatchChange(out, samePage, said, failed = '') {
  const open = batchState.window;
  if (samePage()) {
    if (said && out.done) { toast(said(out.done)); refreshList(samePage); }
    else if (said && out.refused) toast(failed + out.refused, true);
    else if (out.unsure && !open?.mine()) toast(out.unsure, true);
  }
  if (!open?.mine()) return;
  if (out.unsure) open.lock(out.unsure + ONLY_LOOK);
  else if (out.done || open.locked) await openBatchManager();
}

/** 重畫後面的列表。 @param {() => boolean} canCommit */
function refreshList(canCommit) {
  batchState.behind = false;
  return renderTransactions(canCommit).catch(e => { if (canCommit()) toast('畫面更新失敗：' + e.message, true); });
}

// 帳單批次管理：列出每次匯入（卡片／日期範圍／筆數／金額），可整批改卡片。
export async function openBatchManager() {
  // 開窗前要等兩份資料：這段期間人可能換了頁、關了窗或開了別的窗，晚到的這一窗不可以蓋上去。
  // 連按或重讀疊在一起時只認最後一次：後一次就算讀取失敗，前一次晚到也不開。
  const opening = ++batchState.opening, revision = batchState.revision;
  const hash = window.location.hash, nav = currentNavSeq(), untouched = watchModalRoot();
  const samePage = () => nav === currentNavSeq() && hash === window.location.hash;
  const canOpen = () => opening === batchState.opening && samePage() && untouched();
  let batches, cards;
  try { [batches, cards] = await Promise.all([api('/statement/batches'), api('/cards')]); }
  catch (e) {
    if (!canOpen()) return;
    const why = `${batchState.note}讀取匯入紀錄失敗：${e.message}`, open = batchState.window;
    batchState.behind = true;   // 後面的列表多半也沒讀到，等下一次讀成功再一起換
    if (open?.mine()) open.lock(`${why}。${ONLY_LOOK}`); else toast(why, true);
    return;
  }
  if (!canOpen()) return;
  if (revision !== batchState.revision) return openBatchManager();   // 讀的途中有改動寫好：這份可能是舊的
  batchState.note = '';
  if (batchState.behind) refreshList(samePage);
  const root = byId('modal-root');
  /** 畫這一窗。notice＝這份清單為什麼只能看（舊清單不可以再拿來改）；沒有就是可以改的。 */
  const render = (/** @type {any[]} */ list, notice = '') => {
    const rows = list.map(b => `<tr>
      <td>${esc(b.cardName || '—')}</td>
      <td class="nowrap" title="消費日範圍：${esc(b.minDate || '')} ~ ${esc(b.maxDate || '')}">
        <span ${notice ? '' : `class="store-open" data-setmonth="${esc(b.batchId)}" data-cur="${esc(b.stmtMonth || '')}" title="點擊修正帳單年月"`}>${esc(b.stmtMonth || monthKey(b.maxDate || ''))}</span>
        ${b.stmtMonth ? '' : '<span class="muted" style="font-size:11px" title="帳單表頭讀不出期別，這是用最後一筆消費日推估的；點左邊可修正">（推估）</span>'}</td>
      <td class="num">${b.count}</td>
      <td class="num">${money(b.amount)}</td>
      <td class="num" title="帳單自己印的「本期應繳總金額」。與匯入金額本就不同：應繳會含上期未繳、分期、年費與利息；匯入金額是本批消費扣掉本批退款後的淨額，不含真正繳款">${b.stmtDue != null ? money(b.stmtDue) : '<span class="muted">—</span>'}</td>
      <td class="nowrap" title="帳單上印的繳款截止日；讀不到顯示「—」">${b.stmtDueDate ? esc(b.stmtDueDate) : '<span class="muted">—</span>'}</td>
      <td>${notice ? '' : `<div class="row-actions">
        <button class="btn-link btn-sm" data-reassign="${esc(b.batchId)}">改卡片</button>
        <button class="btn-danger btn-sm" data-delbatch="${esc(b.batchId)}" title="刪除整批">${icon('trash', 15)}</button>
      </div>`}</td>
    </tr>`).join('');
    // 外殼歸戶（U3 擴大②）：backdrop:false＝原程式本來就沒有背景點擊關閉（搬家不裝修）
    const { close } = openModalShell({
      title: '匯入紀錄', size: 'lg', backdrop: false,
      bodyHtml: `
        <ul class="muted batch-help" style="font-size:12.5px;margin:0 0 12px 18px;line-height:1.9;padding:0">
          <li>每一列都代表<b class="hl">「一份帳單」</b>的匯入。</li>
          <li>帳單年月 → 由帳單<b class="hl">「結帳日」</b>決定；讀取失敗時會依<b class="hl">「最後一筆消費日」</b>推估。</li>
          <li>點擊<b class="hl">「帳單年月」</b>可手動修改<b class="hl">「年月」</b>。</li>
          <li>若有分期，消費紀錄會歸到<b class="hl">「消費日」</b>當月。</li>
          <li>匯入金額 ＝ 該帳單匯入的<b class="hl">「消費扣掉退款後的淨額」</b>，不含真正繳款。</li>
          <li>應繳金額 ＝ 帳單上的<b class="hl">「本期應繳總金額」</b>。<br>（可能包含上期未繳、分期、年費、利息，因此通常不會等於匯入金額。）</li>
          <li>繳款截止日 ＝ 帳單上印的<b class="hl">「繳款截止日」</b>，讀不到顯示「—」。<br>（總覽的付款時間軸要這個日期跟卡片的繳款日同一天，才會顯示這期的應繳金額。）</li>
          <li>若匯入時選錯信用卡，可按<b class="hl">「改卡片」</b>，一次將整批帳單移至正確的卡片。</li>
        </ul>
        ${notice ? `<div class="hint" role="alert" data-batch-notice><span>${esc(notice)}</span> <button type="button" class="btn-ghost" data-reread>重新讀取匯入紀錄</button></div>` : ''}
        <div class="tbl-wrap"><table>
          <thead><tr><th>卡片</th><th>帳單年月</th><th class="num">筆數</th><th class="num">匯入金額</th><th class="num">應繳金額</th><th>繳款截止日</th><th></th></tr></thead>
          <tbody>${rows || '<tr><td colspan="7" class="empty">尚無匯入批次。</td></tr>'}</tbody>
        </table></div>
        <div class="form-actions"><button type="button" class="btn" data-close>關閉</button></div>`,
    });
    const dialog = root.querySelector('.modal'), modalOk = watchModalRoot();
    const mine = () => samePage() && modalOk() && root.querySelector('.modal') === dialog;
    batchState.window = { mine, lock: (text) => render(list, text), locked: Boolean(notice) };
    // 一次只送一個改動，而且只認這份清單還新的時候：連按不重送，也不會改到還沒更新的舊清單。
    const usable = () => mine() && !batchState.pending && revision === batchState.revision;
    const change = async (/** @type {{what: string, path: string, body: any, known: (r: any) => boolean, said: (r: any) => string, failed?: string}} */ c) =>
      settleBatchChange(await sendBatchChange(c), samePage, c.said, c.failed);
    const reread = root.querySelector('[data-reread]');
    if (reread) reread.onclick = () => { if (!mine()) return; reread.disabled = true; return openBatchManager(); };
    root.querySelector('[data-close]').onclick = close;
    root.querySelectorAll('[data-setmonth]').forEach(el => el.addEventListener('click', () => {
      if (!usable()) return;
      const b = /** @type {HTMLElement} */ (el);
      const v = prompt('這份帳單是哪一期？請輸入年月（YYYY-MM，例：2026-01）。留白＝清除、退回用消費日推估。', b.dataset.cur || '');
      if (v === null) return;
      const month = v.trim();
      return change({ what: '設定帳單年月', path: '/statement/batch/month', body: { batchId: b.dataset.setmonth, month },
        known: r => r.stmtMonth === month, said: () => month ? `已設為 ${month}` : '已清除，退回推估值', failed: '設定失敗：' });
    }));
    root.querySelectorAll('[data-reassign]').forEach(btn => btn.onclick = () => {
      const b = list.find(x => x.batchId === btn.dataset.reassign);
      // 原來那張不列進候選，不會「改到同一張」做白工。名稱和編號都對得上才是它：兩張卡可能同名；
      // 改過名稱的照樣列，選它，這一批才換得成新的卡名
      const fromCardId = cards.find(c => nameOrBlank(c.name) === b.cardName && asText(c.id) === b.cardId)?.id;
      openReassignPicker({ batchId: b.batchId, fromCardId, cardName: b.cardName }, { canOpen: usable, samePage,
        reopen: out => out.unsure ? render(list, out.unsure + ONLY_LOOK) : openBatchManager() }, cards);
    });
    root.querySelectorAll('[data-delbatch]').forEach(btn => btn.onclick = () => {
      if (!usable()) return;
      const b = list.find(x => x.batchId === btn.dataset.delbatch);
      if (!window.confirm(`確定要刪除「整批 ${b.count} 筆（${b.cardName}，${b.minDate}~${b.maxDate}）」嗎？此動作無法復原。`)) return;
      return change({ what: '刪除整批', path: '/statement/batch/delete', body: { batchId: b.batchId },
        known: r => Number.isSafeInteger(r.removed), said: r => `已刪除 ${r.removed} 筆` });
    });
  };
  render(batches, batchState.pending ? '前一個改動還在等結果，等到了這裡會自己重新讀取。' + ONLY_LOOK : '');
}

// 改卡片選擇器：挑目標卡片 → 呼叫 reassign。cardsCache 可省一次請求。
/** @param {{batchId:string, fromCardId?:string, cardName?:string}} src 來源批次（fromCardId 有給才能從候選排除原卡）
 * @param {{canOpen: () => boolean, samePage: () => boolean, reopen?: (out: BatchOutcome) => any}} scope 開這個窗的窗（匯入完成窗／匯入紀錄）給的接續資格；reopen＝有結果之後要重開的窗。
 * @param {any[]=} cardsCache
 */
async function openReassignPicker({ batchId, fromCardId, cardName }, scope, cardsCache) {
  if (!scope.canOpen()) return;
  let cards;
  try { cards = (cardsCache || await api('/cards')).filter(c => (c.type || 'credit') === 'credit' && c.id !== fromCardId); }
  catch (e) { if (scope.canOpen()) toast(e.message, true); return; }
  if (!scope.canOpen()) return;
  if (!cards.length) return toast('沒有其他信用卡可改（請先到「卡片追蹤」新增）', true);
  let valid = () => true;
  const refresh = () => {
    const modalOk = watchModalRoot();
    return refreshList(() => scope.samePage() && modalOk());
  };
  openForm({
    title: '整批改到其他卡片',
    size: 'sm',
    fields: [
      { key: 'toCardId', label: `目前記在「${cardName || '—'}」，改到：`, type: 'select',
        options: cards.map(c => ({ value: c.id, label: c.name })) }
    ],
    onMount: (/** @type {any} */ root) => {
      const dialog = root.querySelector('.modal'), modalOk = watchModalRoot();
      const cancel = root.querySelector('[data-cancel]'), originalClose = cancel.onclick;
      valid = () => scope.samePage() && modalOk() && root.querySelector('.modal') === dialog;
      const dismiss = () => {
        if (root.querySelector('.modal') !== dialog) return;
        const mayRefresh = valid();
        originalClose();
        // 新讀取屬於這次取消，不替被改卡窗接管的原匯入 GET 恢復資格。
        if (mayRefresh && !root.firstElementChild) return refresh();
      };
      cancel.onclick = dismiss; root.querySelector('.x-close').onclick = dismiss;
      const bg = root.querySelector('.modal-bg');
      let downOnBg = false, upOnBg = false;
      bg.addEventListener('mousedown', e => { downOnBg = e.target === bg; }, true);
      bg.addEventListener('mouseup', e => { upOnBg = e.target === bg; }, true);
      // 共用背景 listener 已掛好；合法背景手勢先接管，避免舊 close 再清新窗。
      bg.addEventListener('click', e => { if (downOnBg && upOnBg) { e.stopImmediatePropagation(); dismiss(); } }, true);
    },
    onSubmit: async (data, ctx) => {
      const stale = () => {
        if (valid()) return false;
        // 局部 hash 已過期時，共用外殼的 nav 可能尚未推進；撤銷自身資格才能阻止後續自動關窗。
        ctx?.owns.release();
        return true;
      };
      if (stale()) return;
      const out = await sendBatchChange({ what: '改卡片', path: '/statement/reassign', body: { batchId, toCardId: data.toCardId },
        known: r => typeof r.cardName === 'string' && Number.isSafeInteger(r.moved) && Number.isSafeInteger(r.dropped) });
      const said = (/** @type {any} */ r) => `已改到「${r.cardName}」，${r.moved} 筆${r.dropped ? `（${r.dropped} 筆與該卡重複已略過）` : ''}`;
      // 這個窗已經不在眼前：從匯入紀錄進來的照樣報結果；匯入完成窗那條路取消之後，只有結果未確認才說
      if (stale()) return settleBatchChange(out, scope.samePage, scope.reopen && said);
      if (out.refused) throw new Error(out.refused);   // 後端說不行：窗留著，可以改選別張
      const r = out.done;
      if (r) toast(said(r));
      else if (!scope.reopen) toast(out.unsure, true);
      const owns = ctx?.owns;
      if (owns?.handoff()) setTimeout(() => {   // 待 openForm 關閉清空 modal-root 後再接下一步，避免被 close() 蓋掉
        if (!scope.samePage() || !owns.handoff()) return;
        if (!scope.reopen) return refresh();
        scope.reopen(out);
        if (r) refreshList(scope.samePage);   // 重開的窗會接管 #modal-root，列表只認「還在同一頁」
      }, 0);
    }
  });
}
