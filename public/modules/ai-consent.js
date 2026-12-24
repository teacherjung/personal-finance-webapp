// @ts-check
// AI 解析路線的**前端判準與文案唯一住所**（P1b-2）。純函式、零 DOM、零 app.js——
// `cashflow.js` 頂層 import `app.js`（node 載不動整頁），把判準留在那裡就永遠只能靠形狀掃描；
// 抽到這裡才有真正的行為考題（`test/ai-consent.test.js`）。只 import `esc`（鐵則 3 的承重點）。
//
// 四條硬性前提（拍板／契約，改這個檔前先讀 docs/contracts/income-expense.md「AI 解析路線 P1b」節）：
// 1. **旗標只由呼叫端明給**＝`previewBody` 只在呼叫端明給 `useAi === true` 時才放旗標；
//    本模組**不持有任何狀態**（無模組層變數、無 storage）。
//    ⚠️ 「要不要先問」是**設定**（`aiAskBeforeSend`），不是本模組的前提：William 2026-08-13
//    把預設翻成**不問、直接送**（取代 2026-08-12 的「每次都問」）。判準在 `shouldAskBeforeSend`，
//    讀不到設定時當成「要問」（fail-closed）。
// 2. **AI 入口只給「範本認不得」**（封閉列舉 `bank_unrecognized`＋`card_unrecognized`，批二加卡片入口）
//    ——對帳閘紅（★6 禁止匯入）刻意無 code，
//    `shouldOfferAi` 必須對它回 false，否則 UI 會在「數字對不上」的畫面上請 AI 重試一次。
// 3. **票只活在單次預覽的閉包**：`applyBody` 從 preview 回應讀 `aiTicket`，本模組不存、呼叫端也不許存
//    （A 帳單的票被 B 帳單的 apply 撿去用＝後端完全不看你送的檔案，把 A 的數字寫進去還回 200）。
// 4. **文案不得誇大、且必須模式中立**（r1#2）：不寫「不會上傳／已限速／保證正確」；費用一律講級距並
//    註明不是報價。⚠️ 同意窗在雲端版**也會開**（停止線是按下去之後才擋），所以窗裡**一個字都不可以
//    假設資料落在使用者自己的電腦上**——「留在你這台電腦的資料庫裡」在雲端版是假的。
import { esc } from './html-escape.js';

/** 同意窗的標題／送出鈕／供應商標籤／費用級距（文案單一住所）。 */
/** 送 AI 之前要不要先跳確認窗？
 *
 * ⚠️ **預設不問**（William 2026-08-13 拍板，取代 2026-08-12 的「每次都問」）：他的方向是
 * 「介面簡單、好用、好理解」，而這條路用的是他自己的鑰匙、自己的資料、單機自用。
 * 設定頁留一個開關可以打開——**能力沒有被拿掉，只是預設翻面**（多人版要恢復詢問時有現成的地方）。
 *
 * ⚠️ **欄位讀不到 vs 讀不到設定，是兩件事**：
 * ・欄位不存在（舊資料庫還沒有這個欄）＝照新預設「不問」。
 * ・**整包設定拿不到**＝當成「問」——那時我們**不知道**使用者選了什麼，
 *   而猜錯的代價是「沒問就把帳單送出去、還花了錢」。不知道的時候往保守那邊倒。
 *
 * ⚠️ **兩層都守**（2026-08-14）：原本只有呼叫端 `askBeforeSendAi` 的 `catch` 在守，
 * 那擋得住「API 丟例外」，擋不住「API 好端端地回了 `null`／回了不是物件的東西」——
 * 那時 `settings?.x === true` 是 `false`＝直接送。兩種都是「不知道使用者選了什麼」，
 * 應該同一個答案，所以判準自己也 fail-closed。
 * @param {any} settings
 */
export function shouldAskBeforeSend(settings) {
  // 不是物件＝根本沒拿到設定（null／undefined／字串／數字）⇒ 保守：問。
  if (settings === null || typeof settings !== 'object' || Array.isArray(settings)) return true;
  const v = settings.aiAskBeforeSend;
  // ⚠️ 三分法（r1#2）：欄位**缺席**＝還沒改過設定＝新預設（不問）；明確 false＝不問；
  //    明確 true＝問；**欄位在、卻不是布林**＝資料壞了、不知道使用者要什麼 ⇒ 保守：問。
  //    上一版把「壞型別」與「缺席」混成同一個 false——壞資料變成「直接外送」，方向錯。
  if (v === undefined) return false;
  if (v === true) return true;
  if (v === false) return false;
  return true;
}

/** 開關存檔**失敗後**，畫面該顯示什麼（#455 r5#1）。
 *
 * ⚠️ 不可用「!want」推定資料庫還是舊值：後端是先寫入再回應——寫入可能已成功、
 * 只是回應沒回來。唯一誠實的做法＝**向後端重新核對**。
 *
 * ⚠️ 方向與 `shouldAskBeforeSend` **相反、而且應該相反**：送出路徑的保守＝「問」
 * （保住錢）；**顯示路徑的保守＝「不宣稱受保護」**（checked=false）——畫面寫著
 * 「會先問你」而資料庫其實不會問，是最糟的假保證。核對不到（再度失敗）＝顯示 false。
 * @param {() => Promise<any>} fetchSettings
 * @returns {Promise<boolean>} checkbox 該顯示的狀態
 */
export async function askToggleDisplayAfterSaveFailure(fetchSettings) {
  try { return (await fetchSettings())?.aiAskBeforeSend === true; }
  catch { return false; }
}

export const AI_CONSENT_TITLE = '要請 AI 幫忙讀這份帳單嗎？';
export const AI_CONSENT_SUBMIT_LABEL = '同意，送出去讀';
/** 送出後鈕上的字（AI 解析實測要 5–6 秒；只把鈕變灰看起來像當掉）。 */
export const AI_CONSENT_BUSY_LABEL = '正在送出…（需要 AI 讀取時通常一分鐘內，遇到仲裁會再久一點）';   // r1#2：未來式——HOSTED 停止線/未設鑰匙的路零 AI 呼叫，「AI 讀取中」＝#455 那型假進度；G21：雙模式皆真
/** 卡片線自己的送出中字樣（Codex r1#5）：信用卡刻意單讀、沒有仲裁——借銀行那句會宣稱不存在的流程。 */
export const AI_CONSENT_BUSY_LABEL_CARD = '正在送出…（需要 AI 讀取時通常一分鐘內，第一讀不順會換更強的模型再讀、會再久一點）';
export const AI_PROVIDER_LABEL = 'Anthropic（做 Claude 的 AI 公司）';
/** ⚠️ 費用級距的唯一住所。出處＝`docs/parser-generalization-plan.md` §六 的計算基礎（該處自己標
 * 「正式數字待 ★3 實測」）。⏰ 絆線：**真的用 AI 跑過幾份帳單、看到 Anthropic 帳單上的實際金額之後**，回頭校準這句。⚠️ P1b-3（攔截率）**不是**那個實測——它是零成本的故障注入，一個 token 都沒花，校準不了費用。
 * 不寫「每百萬 token 幾美元」「模型名」「至多兩發」——那些常數不回前端（鐵則 10：寫死的數字自己會漂）。 */
export const AI_COST_HINT = '費用記在你自己的 Anthropic 帳戶裡（實際金額以他們的帳單為準）';
/** 預覽窗過期／已用過時的白話（票是一次性＋短效）。 */
export const AI_PREVIEW_LOST_TEXT = '這份 AI 預覽已經過期或已經匯入過了——請重新上傳預覽一次，確認內容無誤再匯入。';

/**
 * **上傳檔案的不可變快照**（r1#1）。`cashflow.js` 的 `file` 是 onchange 會改寫的外層變數：
 * 選了 A 按預覽、**請求在途時改選 B**，b64 已經綁定 A，但之後任何 `file?.name` 讀到的是 B——
 * 同意窗於是顯示「送出 B」、按下去送的卻是 A。使用者從未對「把 A 送出去」表示同意。
 * 修法＝在第一次 await **之前**把「檔案物件＋檔名」一起凍進同一個快照，之後三條路只認它。
 * @param {any} fileLike @returns {{file:any, fileName:string}|null}
 */
export function snapshotUpload(fileLike) {
  if (!fileLike) return null;
  return Object.freeze({ file: fileLike, fileName: String(fileLike.name || '') });
}

/**
 * 這個錯誤可不可以提供「請 AI 讀一次」的入口？
 * ⚠️ **封閉列舉 `bank_unrecognized`＋`card_unrecognized`**（前提 2；批二加卡片入口）：
 * 對帳閘紅是 400 **無 code**，寫成 `!err.code` 或
 * `err.code !== 'pdf_password'` 都會讓「數字對不上」的帳單長出 AI 入口＝違反 ★6。
 * ⚠️ `Object.hasOwn`＝只認自有屬性（鐵則 3.5，同 `bankPasswordLabel`／`exportNotice` 前例）。
 * @param {any} err @returns {boolean}
 */
export function shouldOfferAi(err) {
  if (!err || typeof err !== 'object') return false;
  // 批二起兩個入口：銀行對帳單（bank_unrecognized）與信用卡帳單（card_unrecognized）。
  // 仍是封閉列舉——**不是**「所有 *_unrecognized」的樣式比對（那會把未來新增的碼靜靜放進 AI 路）。
  return Object.hasOwn(err, 'code') && (err.code === 'bank_unrecognized' || err.code === 'card_unrecognized');
}

/**
 * 預覽請求的 body。**`useAi` 嚴格布林**：只有呼叫端明給 `true` 才放這個 key——
 * 寫成 `{ useAi: !!useAi }` 會讓每一次上傳都帶旗標（後端只認 `=== true`，但那時「有沒有同意」
 * 就變成後端在判、前端的確認窗形同虛設）。缺席＝零 AI 呼叫。
 * `password` 只要是字串就放（**含空字串**＝完全複製 P0.5 的既有行為，不趁機改判準）。
 * @param {{data:string, password?:string, useAi?:boolean}} o
 */
export function previewBody({ data, password, useAi }) {
  /** @type {Record<string, any>} */
  const body = { data };
  if (typeof password === 'string') body.password = password;
  if (useAi === true) body.useAi = true;
  return body;
}

/**
 * 套用請求的 body。兩條路刻意不同：
 * - **AI 路線**（preview 回 `engine:'ai'`）＝送 `{useAi:true, aiTicket}` 和畫面上選的，**不送 data、不送 password**
 *   （後端憑票取回 preview 那份已驗收答案，不解析檔案也不碰密碼池——契約字面在前端也要成立）。
 *   票不見＝回 `null`，呼叫端要引導重新預覽，**絕不可退回「送 data 讓它自己再解一次」**。
 * - **配方路線**（preview 回 `engine:'recipe'`，P2-2）＝送 `{aiTicket}` 和畫面上選的：同 AI 的「所見即所得」
 *   紀律（憑票取回 preview 那份答案與選版）；票不見＝回 `null` 引導重新預覽。不送 useAi。
 * - **模板路線**＝照舊 `{data, password}`，且**不得出現 `aiTicket` 這個 key**：
 *   `String(undefined)==='undefined'` 是 truthy，後端 `opts.aiTicket && !ticket` 會把正常匯入 400 擋死。
 * `skipSimilar`＝「這次跳過疑似重複」（William 2026-08-14）：**嚴格 true 才放 key**——
 * 同 useAi 的紀律，undefined/'true' 這類值一律不出現在 body（後端也只認 === true，雙層嚴格）。
 * `accountAnswers`＝「先確認帳戶」的回答。三條路都要帶：漏帶，後端當成沒有回答、整份不匯入。
 * @param {any} preview 預覽回應 @param {{data:string, password?:string, skipSimilar?:boolean, accountAnswers?:any[]}} o
 * @returns {Record<string, any>|null}
 */
export function applyBody(preview, { data, password, skipSimilar, accountAnswers }) {
  const asked = accountAnswers?.length ? { accountAnswers } : {};   // 「是不是你已經有的帳戶」的回答；沒有要問的就不放這個 key
  if (preview && preview.engine === 'ai') {
    const ticket = preview.aiTicket;
    if (typeof ticket !== 'string' || !ticket) return null;
    /** @type {Record<string, any>} */
    const ai = { useAi: true, aiTicket: ticket, ...asked };
    if (skipSimilar === true) ai.skipSimilar = true;
    return ai;
  }
  // 配方路線（P2-2 預審 G2）：帶票＝「所見即所得」對配方同樣成立（後端憑票取回 preview 那份
  // parsed 與選版，不重跑選版）。票不見＝回 null 引導重新預覽（與 AI 路線同紀律；配方雖零元，
  // 重解可能因 db 已變而選到**另一版**——那正是票要擋的病）。不帶 useAi（沒有要同意 AI 的事）。
  if (preview && preview.engine === 'recipe') {
    const ticket = preview.aiTicket;
    if (typeof ticket !== 'string' || !ticket) return null;
    /** @type {Record<string, any>} */
    const body = { aiTicket: ticket, ...asked };
    if (skipSimilar === true) body.skipSimilar = true;
    return body;
  }
  /** @type {Record<string, any>} */
  const body = { data, ...asked };
  if (typeof password === 'string') body.password = password;
  if (skipSimilar === true) body.skipSimilar = true;
  return body;
}

/** 這個錯誤碼代表「這份預覽已經沒救了」＝套用鈕不可解鎖（解鎖只會讓使用者再撞一次同樣的牆）。
 * @param {any} code */
export function isAiTicketDeadCode(code) {
  return code === 'ai_ticket_invalid' || code === 'ai_ticket_required';
}

/**
 * 同意窗的內文。⚠️ 彈窗裡**絕不可放 `.info-link`**（`#modal-root` 只有一格，開說明窗會把同意窗
 * 整個蓋掉）——要展開的細節一律用 `<details>`。`fileName` 是使用者的檔名＝必經 `esc`。
 * @param {{fileName?: string, kind?: 'bank'|'card'}} o kind＝哪條線的變體（預設 bank）
 */
export function aiConsentBodyHtml({ fileName = '', kind = /** @type {'bank'|'card'} */ ('bank') } = {}) {
  const name = esc(String(fileName || '（未命名檔案）'));
  const card = kind === 'card';
  return `
<p>本 app 認不出這份帳單的版面，你想請 AI 幫忙讀讀看嗎？</p>
<ul style="margin:10px 0 12px;padding-left:18px;line-height:1.9">
  <li><b>送出內容</b>：${name}（抽出來的文字，不是 PDF 檔本身）</li>
  <li><b>送去哪裡</b>：${AI_PROVIDER_LABEL}</li>
  <li><b>大概多少</b>：${AI_COST_HINT}</li>
</ul>
<details>
  <summary>這到底送出去什麼？會留多久？</summary>
  <ul style="margin:8px 0 0;padding-left:18px;line-height:1.9">
    <li>送出去的是：
      <ul style="margin:4px 0 0;padding-left:18px">
        <li>整份帳單抽出來的文字，不只交易明細——帳單上印的姓名、地址也可能包括在內</li>
        ${card ? `<li>卡號末四碼（帳單印出整個卡號的話，就是整個卡號）</li>
        <li>每一筆消費的日期／店名／金額，與帳單的摘要金額</li>` : `<li>帳單裡的帳號末碼（帳單印出完整帳號的話，就是完整帳號）</li>
        <li>每一筆的日期／金額／摘要／餘額</li>`}
      </ul>
      <div style="margin:4px 0 0">等於把對帳單影印一份、寄去請人幫忙看——內容就是你帳單上本來就有的那些。</div>
    </li>
    <li>不會送出：
      <ul style="margin:4px 0 0;padding-left:18px">
        <li>PDF 檔本身</li>
        <li>帳單密碼</li>
        <li>這個 app 裡的任何其他資料</li>
      </ul>
    </li>
    <li>依供應商目前的<b>商用 API 預設政策</b>：送過去的內容不會被拿去訓練模型，也會在一段時間後刪除。</li>
    <li>⚠️ 但這是<b>預設值、不是我們能保證的事</b>——這條路用的是<b>你自己的 API 帳戶</b>，如果那個帳戶另外同意過資料使用、或有另外的合約條款，實際情形可能不一樣。以你自己的帳戶設定與供應商官方公告為準。</li>
    <li>讀出來的結果會<b>先回到畫面上讓你核對</b>；那份暫時放在伺服器的記憶體裡（程式重開就沒了），要等你按下匯入，才寫進這個 app 自己的資料裡。</li>
    ${card
    ? `<li>信用卡帳單走<b>單讀</b>：先讀一次，讀不好才換更強的模型再讀一次（讀取費用一發起跳、最多兩發）。讀出來的每一筆會先跟帳單自己印的合計<b>逐筆驗算</b>，對不上就整份不收。匯入成功後會<b>再花一發</b>、把同一份文字再送一次，試著把這個版面學成規則卡——學成之後，下期同版面會<b>先免費試讀</b>（讀得動就不花錢、不外送；版面改版或讀不動時才會再用 AI）；沒學成會告訴你。</li>`
    : `<li>預設會讓<b>兩個 AI 各自獨立讀一遍</b>互相核對（費用兩發起跳；讀出來不一致會再請第三個 AI 仲裁、多一發）。在設定頁關掉「雙讀」的話則是先讀一次、讀不好才換更強的模型再讀一次。匯入成功後會<b>再花一發</b>、把同一份文字再送一次，試著把這個版面學成規則卡。</li>`}
    <li>這個問句只確認<b>這一次</b>——同意只算這一次，不會被記住。之後每次上傳要不要先問，由設定裡的「送給 AI 之前先問我一次」決定（<b>沒打開＝之後直接送、不再問</b>）。</li>
    <li>不同意完全沒關係：${card ? '這份不匯入就好' : '這份改成手動記帳就好'}，其他功能一切照常。</li>
  </ul>
</details>`;
}

/**
 * 預覽窗頂端的「這份是 AI 讀的」徽章。模板路線回空字串（形狀不對／缺席也回空，不炸畫面）。
 * ⚠️ **盲點清單（「驗不到什麼」）目前就在 `<details>` 收合區裡**（William 2026-08-13：介面少字、
 * 想知道再點開）。⚠️ 但**「這一份是 AI 讀的」與「請確認哪幾欄」必須留在收合區外**——那兩句是
 * 「要不要相信這份預覽」的前提，藏起來等於沒講。盲點清單則是細節，收起來合理。
 */
/** 模型代號 → 人看得懂的名字（畫面只給人看；代號留在後端與 log）。查不到就原樣顯示。 @param {string} id */
export function modelDisplayName(id) {
  const raw = String(id || '');
  if (!raw) return '';
  const m = raw.match(/^claude-(haiku|sonnet|opus)-(\d+)(?:-(\d+))?/);
  if (!m) return raw;
  const family = { haiku: 'Haiku', sonnet: 'Sonnet', opus: 'Opus' }[m[1]] || m[1];
  return `Claude ${family} ${m[2]}${m[3] ? `.${m[3]}` : ''}`;
}

/** 配方徽章（P2-3）：engine:'recipe' 的預覽——講「誰讀的、為什麼免費、驗算照跑」。
 * 與 AI 徽章互斥（engine 只會是一種）；文案鐵則同 AI（不得出現保證正確/免費以外的誇大）。
 * @param {any} preview */
export function recipePreviewBadgeHtml(preview) {
  if (!preview || typeof preview !== 'object' || preview.engine !== 'recipe') return '';
  return `
<div class="card" style="margin-bottom:12px;padding:12px 14px">
  <p style="margin:0 0 6px"><b>這一份是「版面規則卡」讀出來的帳單預覽。</b>（這個版面之前用 AI 讀過一次、規則卡是那次順手學下來的——本次<b>零費用、內容零外送</b>）</p>
  <p class="muted" style="margin:0;font-size:12px;line-height:1.8">驗算照跑、標準與 AI 讀的一樣嚴（整份數學軋不平就不會給你看）。規則卡若跟不上版面改版，會自動退回上一版重讀；都讀不動才會再請 AI。</p>
</div>`;
}

export function aiPreviewBadgeHtml(preview) {
  if (!preview || typeof preview !== 'object' || preview.engine !== 'ai') return '';
  const model = esc(modelDisplayName(preview.aiModel));
  // P2-4 雙讀徽章句（裁示⑦）：只講事實、不加保證——「一致」只代表兩份獨立答案在錢欄位上相同，
  // 驗算照跑；仲裁＝兩讀不一致、由第三讀決定採用哪份。
  const dual = preview.dualRead === 'agree'
    ? '<p class="muted" style="margin:0 0 6px;font-size:12px">🔁 雙讀一致：兩個 AI 各自獨立讀了一遍，會影響錢的欄位全部相同。</p>'
    : preview.dualRead === 'arbitrated'
      ? '<p class="muted" style="margin:0 0 6px;font-size:12px">🔁 三讀仲裁：前兩讀不一致，第三個 AI 獨立讀後，<b>會影響錢的欄位</b>與這一份完全一致（文字欄寫法可能仍不同，見下）——仍請你照上面兩張表核對一次。</p>'
      : preview.dualRead === 'attested'
        ? '<p class="muted" style="margin:0 0 6px;font-size:12px">🔁 三讀仲裁：其中一讀沒讀出合法答案，第三個 AI 獨立讀後，<b>會影響錢的欄位</b>與這一份完全一致——仍請你照上面兩張表核對一次。</p>'
        : '';
  // P2-4b（William 2026-08-17 裁示）：文字欄寫法差異不觸發仲裁、採中選那份（一致路＝Opus、仲裁路可能＝Sonnet
  //  ——寫死「採 Opus」＝r2#2 的畫面說謊）——要誠實註明（列欄位不列值、動態模型名）
  // 仲裁差異欄名現形（2026-08-18）：兩份初讀在錢欄位差在哪幾欄——這是「請特別核對哪幾處」的素材，
  // 依家規放收合區外。只列欄名不列值（後端 diffs 本來就只帶欄位路徑）；仲裁已裁定＝訊息是「請核對」
  // 不是「有錯」。attested 不會有這個欄位（沒有第二份答案可比）。
  // ⚠️ 畫面自己也守（Grok r0）：①只在 dualRead==='arbitrated' 才畫——句子講的是「兩份初讀不一致、
  //   第三讀裁定」，來源若誤把 diffs 掛到 agree/attested，沒有這道閘畫面就跟著說謊；②非字串濾掉
  //   （join 會把物件唸成 [object Object] 的怪句）；③單一欄名截長（esc 只賭了逃逸、沒賭長度——
  //   後端理論上只給短白名單欄名，畫面不賭這件事）。
  const ddList = preview.dualRead === 'arbitrated' && Array.isArray(preview.dualReadDiffs)
    ? [...new Set(preview.dualReadDiffs.filter((/** @type {any} */ x) => typeof x === 'string' && x))].map((x) => x.length > 24 ? `${x.slice(0, 24)}⋯` : x)
    : [];
  const dd = ddList.length
    ? `<p class="muted" style="margin:0 0 6px;font-size:12px">⚠️ 兩份初讀不一致的欄位：<b>${esc(ddList.slice(0, 6).join('、'))}</b>${ddList.length > 6 ? `⋯等 ${ddList.length} 處` : ''}——第三讀已裁定採用這一份，請拿帳單<b>特別核對這幾處</b>（「現值參考日」寫在下面；其他的看上面的表，表上沒有的要直接看帳單）。</p>`
    : '';
  const tv = Array.isArray(preview.dualReadTextVariance) && preview.dualReadTextVariance.length
    ? `<p class="muted" style="margin:0 0 6px;font-size:12px">✏️ 兩讀在文字欄寫法不同（${esc([...new Set(preview.dualReadTextVariance)].slice(0, 5).join('、'))}${preview.dualReadTextVariance.length > 5 ? '⋯' : ''}）——不影響金額核對，已採用${esc(modelDisplayName(preview.aiModel) || '中選那份')}的寫法。</p>`
    : '';
  return `
<div class="card" style="margin-bottom:12px;padding:12px 14px">
  <p style="margin:0 0 6px"><b>這一份是 AI 幫你讀出來的帳單預覽。</b>${model ? `（使用的模型：${model}）` : ''}</p>
  ${dual}${dd}${tv}
  <p class="muted" style="margin:0;font-size:12px;line-height:1.8">請確認「機構名」、「帳號」、「日期」、「摘要」有沒有讀錯。</p>
  <details style="margin-top:8px">
    <summary style="font-size:12px">AI 讀的，跟平常讀的差在哪？</summary>
    <ul class="muted" style="margin:8px 0 0;padding-left:18px;font-size:12px;line-height:1.9">
      <li>一樣要通過驗算才准匯入：拿<b>台幣帳戶</b>的明細，把相鄰兩筆的餘額扣起來看接不接得上；帳單上如果也印了那個帳戶的概要餘額，最後一筆會再跟它對一次。對不上就整份退回。</li>
      <li>⚠️ <b>這道驗算看不到的（不只這些）</b>——不過現在多了兩道幫手（<b>接地檢查</b>＝答案上的每個<b>金額、餘額、合計</b>數字都要在帳單上找得到（日期刻意不查——帳單印的日期格式（例如民國年）轉成標準寫法後字面就不同了，逐字對不起來）；<b>合計交叉驗證</b>＝AI 抄回來的筆數與出入合計，要跟它自己逐筆算的對得上——⚠️ <b>這一道不是每份帳單都跑得起來</b>：帳單<b>同時有台幣與外幣</b>時整道關閉（合計涵蓋哪一段判不出來，硬比會誤擋正確答案）、沒讀到合計欄時也沒得對；<b>而且它比的是「AI 抄的合計」與「AI 自己逐筆算的」——兩邊都出自同一份答案，整組一起抄錯它看不出來</b>（那一型見④）；<b>這一份到底比到了什麼，寫在下面「帳單數學驗算」那一段</b>），哪幾種擋得住、什麼情況仍看不到，寫在各條後面：①每個帳戶的<b>第一筆</b>——驗算是拿它的<b>餘額</b>去比下一筆，它的<b>金額與方向</b>都沒有被驗到（方向讀反＝<b>收入被記成支出</b>）；<b>整筆漏掉也一樣</b>→<b>金額</b>抄錯：錯的數字不在帳單上＝接地擋；合計那道<b>要比到「同一個方向」的合計</b>才擋得住（抄錯的是支出，就要比到支出合計）；<b>整筆漏掉</b>：要比到<b>筆數</b>或<b>那一筆方向</b>的合計（漏掉一筆收入時，只比支出合計是看不到的）；<b>方向讀反</b>：要比到<b>出入合計</b>——只比到筆數＝仍看不到（方向對調不會改變筆數） ②<b>外幣</b>明細（本來就不計入台幣收支；外幣帳戶餘額仍會照帳單更新）→金額抄錯、錯的數字不在帳單上＝會被接地擋下 ③<b>這期沒有往來的帳戶</b>（只出現在概要、沒有明細可驗，但餘額仍會更新或新建帳戶）→概要餘額抄錯、錯的數字不在帳單上＝會被接地擋下 ④金額和餘額<b>一起</b>被抄成剛好自洽的另一組數字→湊出來的數字不在帳單上＝接地擋下；<b>恰好都是帳單他處印過的數字、而且合計那道沒跑（沒讀到、或混幣關閉）或合計也被一起抄成自洽＝仍看不到</b> ⑤某筆金額抄錯、<b>而且同一筆的餘額是空白</b>→同④ ⑥一筆支出和一筆收入被<b>併成一筆淨額</b>（餘額照樣接得上，但收入與支出的總額都錯了）→要嘛淨額數字不在帳單上（接地擋）、要嘛合計那道比得到（併成一筆會讓<b>筆數與兩側合計都變</b>）才擋得住；兩個都不成立＝仍看不到 ⑦<b>整個帳戶被漏讀</b>（沒讀到的東西沒有數字可以驗）→要比到<b>筆數</b>、或那個帳戶動到的<b>那一側</b>合計才擋得住；沒跑（沒讀到合計、或台幣外幣混合）＝仍看不到 ⑧台幣與外幣<b>互相認錯</b>——認成外幣＝那個帳戶的交易<b>一筆都不會進帳</b>；認成台幣＝<b>外幣數字被當成台幣入帳</b>。兩種畫面都會說驗算通過，<b>三道防線都看不到＝最重的已知盲點</b> ⑨<b>摘要或日期讀錯</b>——金額是對的，但那兩欄是「這筆有沒有匯過」的辨識依據，<b>下次重匯同一份帳單時會被當成新的一筆再記一次</b>；開著「雙讀」時兩個 AI 讀得不一樣會被比對器抓到，<b>兩個都錯得一模一樣才會漏過去</b>。<br>⚠️ <b>這份清單不保證完整</b>——⑤～⑧是 2026-08-13 覆審時才發現的，往後可能還有。所以上面兩張表還是請你自己看一眼，尤其是「帳戶餘額」那張。</li>
      <li>台幣帳戶如果<b>有明細卻整組驗不動</b>（例如帳單上根本沒印每一筆的餘額），這一份也不收。這點比內建範本更嚴：內建範本驗不到會照舊放行，AI 讀的驗不到就整份退回。</li>
      <li>你現在看到的這一份，就是按下確認會寫進去的那一份——不會再讀一次、也不會換成別份。這份預覽擺太久、或已經按過一次確認，就會失效；那時請重新上傳預覽一次，數字會重新算。</li>
    </ul>
  </details>
</div>`;
}

/**
 * **信用卡**AI 預覽徽章（批二；Codex r1#5）：不可借銀行的 `aiPreviewBadgeHtml`——那張講的是
 * 帳戶餘額鏈／概要餘額／雙讀仲裁，信用卡一項都沒跑，借來用＝讓使用者錯信不存在的防線。
 * 這張只講卡片線真的跑過的：等式閘＋加總閘＋接地檢查，以及它們看不到的（就地白話、照實劃界）。
 * @param {any} preview
 */
export function aiCardPreviewBadgeHtml(preview) {
  if (!preview || typeof preview !== 'object' || preview.engine !== 'ai') return '';
  const model = esc(modelDisplayName(preview.aiModel));
  // r2#3：帳單期別會寫進整批交易，但它是 AI 讀的、後端只驗格式**接不了地**（民國換算後字面不同）
  // ——唯一的防線是把值亮出來讓使用者核對。沒讀到＝照實說（那時整批靠各筆日期，不冒充有期別）。
  const month = typeof preview.statementMonth === 'string' && preview.statementMonth
    ? `<p class="muted" style="margin:0 0 6px;font-size:12px">帳單期別讀到 <b>${esc(preview.statementMonth)}</b>——這欄會跟著寫進每一筆，讀錯會整批歸到錯的月份，請對著帳單看一眼。</p>`
    : '<p class="muted" style="margin:0 0 6px;font-size:12px">AI 沒讀到帳單期別——這欄不會寫進交易，列表會改用各筆日期推估。</p>';
  return `
<div class="card" style="margin-bottom:12px;padding:12px 14px">
  <p style="margin:0 0 6px"><b>這一份是 AI 幫你讀出來的帳單預覽。</b>${model ? `（使用的模型：${model}）` : ''}</p>
  ${month}
  <p class="muted" style="margin:0;font-size:12px;line-height:1.8">請確認「發卡機構」、「卡號末四碼」、「帳單期別」、「日期」、「店名」有沒有讀錯。</p>
  <details style="margin-top:8px">
    <summary style="font-size:12px">AI 讀的，跟平常讀的差在哪？</summary>
    <ul class="muted" style="margin:8px 0 0;padding-left:18px;font-size:12px;line-height:1.9">
      <li>一樣要通過驗算才准匯入，卡片是兩道：①<b>應繳等式</b>——上期應繳 −已繳退款 ＋本期新增 ＋帳單上有名字的調整項（利息、年費…），要對得上本期應繳；②<b>逐筆加總</b>——明細加起來要對得上帳單自己印的摘要（退款折進「本期新增」或算進「已繳款退款」桶，兩種常見印法都認得；繳款列<b>有印出來時</b>另外對「已繳款」桶——只印在摘要的繳款對不了）。任何一道對不上就整份退回、分毫不差才收，比內建範本更嚴。帳單上有名字的調整項（利息、年費…）<b>會一併記進帳</b>（日期用該列印的日期；沒印用帳單期別的 1 號，連期別都沒讀到就用最近一筆明細的日期）——在下面清單裡照樣可勾選、可改分類。</li>
      <li>另有一道<b>接地檢查</b>：答案上的每個金額都要在帳單上找得到自己的位置，AI 自己算的、猜的數字進不來（日期與店名刻意不查——民國年換算後字面就不同了）。</li>
      <li>⚠️ <b>這些驗算看不到的（不只這些）</b>：①<b>日期或店名讀錯</b>——金額全對、驗算照過，但那兩欄是「這筆有沒有匯過」的辨識依據，下次重匯同一份帳單時可能被當成新的一筆再記一次 ②帳單用了我們沒看過的繳款字眼＝那筆會被當一般消費／退款算——多半讓驗算對不上而整份<b>誤擋</b>；但金額恰好與摘要對得齊時就變成⑤那型（會誤收、不是保證擋得住）③<b>兩筆正負剛好抵銷的交易一起漏抄</b>（例如 +100 的消費和 −100 的退款）——加總不變、等式照平，三道防線都看不到 ④摘要與明細<b>整組</b>被抄成帳單他處恰好印過、又剛好自洽的另一組數字——同樣看不到 ⑤<b>繳款和退款的身分抄錯</b>——負數列算哪種，是看 AI 抄回來的說明文字判定的。驗算擋得住其中一型（退款被抄成繳款、而退款原本折在「本期新增」裡＝金額立刻對不上）；<b>擋不住</b>另一型：繳款被抄成退款、金額又恰好等於「已繳款」合計（最常見的整筆繳卡款正是這樣）——算術上與真退款分不出來，會被當成消費抵減匯入。遇到這種形（明細沒有繳款列、卻有退款列）畫面會另外提醒；請看一眼負數的列：標「繳款」的要真的是繳款、大額退款要真的是退款 ⑥<b>「已繳款退款」桶裡的退款被漏抄</b>——繳款只印在摘要（明細沒有繳款列）時，那個合計沒有可對的列；桶裡若還有一筆退款、AI 漏抄了它，驗算全綠、帳本就少記那筆退款。所以上面那行「請確認」還是要請你自己看一眼。</li>
      <li>你現在看到的這一份，就是按下匯入會寫進去的內容——換卡重看也是同一份、不會再讀一次（重看用的是短效憑證，擺太久會過期；過期後請重新上傳預覽一次）。</li>
    </ul>
  </details>
</div>`;
}

/** 錯誤碼 → 前端要補的「下一步」。⚠️ 後端已經白話的句子**原句放行**（同一句寫兩份必漂）；
 * 這裡只補後端不該知道的東西（「去設定頁哪張卡」這種畫面知識）。 */
// 銀行與信用卡共用同一組錯誤碼，而「記一筆」只有銀行收支有：信用卡帳單照著手動補進去，
// 繳卡費那一筆又會再算一次支出。所以這句要點名「銀行對帳單」，不可寫成對所有帳單都成立。
const BANK_MANUAL_ADVICE = '銀行對帳單可以先手動記帳（「銀行收支」頁的「記一筆」）；信用卡帳單這份先不匯入就好。';
const AI_ADVICE = Object.freeze({
  ai_no_key: '請到「設定」頁的「AI 解析鑰匙」卡片貼上 API key，再重新上傳一次。',
  ai_auth: '這把鑰匙可能被停用或打錯了，請到「設定」頁的「AI 解析鑰匙」卡片換一把。',
  ai_hosted_off: BANK_MANUAL_ADVICE,
  ai_unavailable: '等幾分鐘再上傳一次；如果訊息說的是連不上，請先看看網路有沒有通。',
  ai_truncated: BANK_MANUAL_ADVICE,
  ai_refusal: `換更強的模型也一樣。${BANK_MANUAL_ADVICE}`,
  ai_disagree: '如果訊息有列欄位，那就是幾份答案對不上的地方（只列欄位、不會回聲你的帳單數字）。',
});
/** 這幾個 code 的後端訊息太技術，整句換成白話（其餘一律原句放行）。 */
const AI_REPLACE = Object.freeze({
  ai_bad_answer: `AI 交回來的內容沒通過檢查，這份沒有匯入（換更強的模型也一樣）。可以再上傳一次重試。${BANK_MANUAL_ADVICE}`,
  ai_engine_missing: 'AI 這條路沒有接好，這是程式的問題、不是你的操作——請回報給我。',
});

/**
 * 錯誤碼 → 給使用者看的訊息。三條紀律：
 * ①**未知 code／無 code ＝原句照丟**（絕不用「發生錯誤」吃掉訊息——對帳閘紅那句帶著使用者要核對的
 *   數字，吃掉它等於拆掉 ★6 的核對體驗）②後端白話句原句放行、只在後面補「下一步」
 * ③advice **不得**回聲任何帳單欄值（`ai_reconcile_failed` 與答案卷驗收刻意只講欄名與序號）。
 * @param {any} code @param {any} serverMessage
 */
export function aiErrorText(code, serverMessage) {
  const msg = String(serverMessage || '').trim();
  const key = typeof code === 'string' ? code : '';
  if (key && Object.hasOwn(AI_REPLACE, key)) return AI_REPLACE[/** @type {keyof typeof AI_REPLACE} */ (key)];
  const advice = key && Object.hasOwn(AI_ADVICE, key) ? AI_ADVICE[/** @type {keyof typeof AI_ADVICE} */ (key)] : '';
  if (!msg) return advice || '更新失敗';
  return advice ? `${msg}　${advice}` : msg;
}

/**
 * 「範本認不得 → 提供 AI 入口」的編排（相依全注入＝可直接考行為，形狀比照 `cashflow-model.js`
 * 的 `runBankUpload`）。回傳字串是考題的把手：
 * - `'rethrow'`＝不是可以走 AI 的錯（對帳閘紅／密碼錯／其他）⇒ 呼叫端原樣往上丟
 * - `'stale'`＝使用者已經切頁／彈窗換人 ⇒ 什麼都不做
 * - `'offered'`＝排程開同意窗；**排程前與 callback 內各驗一次 `canOpenNext()`**（#445 的兩顆競態：
 *   排程當下還在、執行時已切頁）。
 *
 * 同意窗負責說明範本認不得的情況；另吐一次錯誤提示會重複打斷使用者。
 * 按取消是使用者選擇不用 AI，不需要再補一則錯誤提示。
 * @param {{err:any, canOpenNext:() => boolean,
 *          openConsent:() => void, schedule?:(fn:() => void) => void}} o
 * @returns {'rethrow'|'stale'|'offered'}
 */
export function runAiFallback({ err, canOpenNext, openConsent, schedule = (fn) => setTimeout(fn, 0) }) {
  if (!shouldOfferAi(err)) return 'rethrow';
  if (!canOpenNext()) return 'stale';
  schedule(() => { if (canOpenNext()) openConsent(); });
  return 'offered';
}
