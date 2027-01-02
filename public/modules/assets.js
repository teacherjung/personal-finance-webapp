// @ts-check
import { api, view, byId, wan, money, moneyCur, esc, openForm, openInfo, confirmDelete, toast, todayStr, currentNavSeq, currentRouteSeq, dayRefresh, watchModalRoot } from '../app.js';
import { actualText, afterSaving, assetsInfo, assetsModel, composing, goal, heading, mainCardHtml, mountMain } from './assets-cards.js';
import { fxFactHtml, wireFxInfo } from './dashboard.js';
import { openModalShell } from './modal-shell.js';
import { worthHtml } from './overview-cards.js';
import { followPage, handNumbers, pageDraws } from './hold-place.js';
import { fillPlainInfo, openOverviewDialog, openOverviewInfo, openPlainInfo } from './overview-windows.js';
import { ASSET_CLASSES, TRACK } from './theme.js';
import { icon } from './icons.js';
import { reminderLimits } from './reminder-limits.js';
// 型別選項、幣別選項與「算不算負債」一律走 accounts-model（#409 r8）：本檔原本各自手抄一份，
// 型別選項漏了 liability／creditcard（合法值選不到 ⇒ 打開那種帳戶按儲存就靜靜變 cash，
// 50 萬負債變 50 萬資產），負債判準漏了 creditcard（信用卡帳戶被畫成藍標籤、餘額不標紅）。
// 這些手抄清單零考題看著；理由、後果與「新增型別還要改哪裡」全寫在 accounts-model.js 檔頭。
import { accountClass, accountTypeOptions, aimedClasses, allocationClass, isLiabilityAccount, ownText, ACCOUNT_CURRENCIES, balanceAsOfNote } from './accounts-model.js';
/** 使用者在主卡上選了什麼；同一頁重畫時留著，換頁再回來就從頭。 @type {import('./assets-cards.js').Kept & { nav?: number }} */
let kept = {};
const draws = pageDraws();

/** @param {() => boolean} [canCommit] 儲存接續另須核對彈窗生命週期；一般路由只用重繪世代。 @param {() => void} [beforeDraw] 只是數字換新的那一次才給：資料到了、還沒換掉舊畫面時呼叫一次 */
export async function renderAssets(canCommit = () => true, beforeDraw) {
  const seq = currentRouteSeq(), draw = draws(Boolean(beforeDraw));
  const isCurrent = () => seq === currentRouteSeq() && draw.counts();
  const update = dayRefresh.wait(isCurrent, Boolean(view().querySelector('.assets-page')));   // 換日後的第一次畫：先等新的股價，總資產才不會是昨天的錢配今天的日期
  if (update) {
    await update;
    if (!isCurrent()) return;   // 等的時候離開了、或又重畫了一次：不用再讀
  }
  let db, s;
  try { [db, s] = await Promise.all([api('/db'), api('/summary')]); }
  catch (e) {
    if (!isCurrent()) return;   // 已經被後面那次取代：丟出去的話，新畫好的這一頁會被換成「載入失敗」
    throw e;
  }
  if (!isCurrent()) return;   // 期間切走了頁就別動 DOM/圖表（Codex r10#6）
  if (!canCommit()) return;
  draw.show();
  beforeDraw?.();
  if (kept.nav !== currentNavSeq()) kept = { nav: currentNavSeq() };
  const accounts = db.accounts || [], listed = accounts.filter(x => (x.type || 'cash') !== 'cash');   // 銀行/現金帳戶獨立到「銀行帳戶」頁（使用者定 2026-07-21）
  const limit = reminderLimits(db.settings).allocationDriftPct, model = assetsModel(s.allocation, limit), cards = { esc, wan, money, icon }, fxFacts = fxFactHtml(s.defaultFx, s.missingFx), ready = model.targets > 0;
  const colors = new Map(model.rows.map(row => [row.name, row.color])), aimed = aimedClasses(db.assetTargets);

  view().innerHTML = `
    <div class="assets-page ov">
      <div class="page-head as-head">
        <div><h1>資產配置</h1><button type="button" class="as-source" data-ov="source">資料來源</button></div>
        <div class="page-actions"><button type="button" class="btn-ghost" id="editTargets">設定目標</button>${ready ? `<button type="button" class="btn" id="rebalBtn"></button>` : ''}</div>
      </div>
      <div class="ov-board" style="--track:${TRACK}">
        <div class="ov-top as-top">${worthHtml({ ...s, today: todayStr(), quoted: dayRefresh.note() }, cards)}</div>
        ${fxFacts ? `<div class="forest-fx-facts">${fxFacts}</div>` : ''}
        ${mainCardHtml(model, kept, cards)}
        <section class="ov-card as-more" aria-label="其他資產與負債">
          <div class="ov-line">${heading('其他資產與負債')}<button type="button" class="btn-ghost" id="addAcc">新增帳戶</button></div>
          ${listed.length ? `<div class="tbl-wrap"><table class="as-table"><thead><tr><th>帳戶</th><th>種類</th><th class="num">金額</th><th aria-label="動作"></th></tr></thead>
          <tbody>${[...listed.filter(x => !isLiabilityAccount(x)), ...listed.filter(isLiabilityAccount)].map(x => accRow(x, colors, aimed)).join('')}</tbody></table></div>` : '<p class="ov-empty">還沒有登記。房產、實體黃金、保單現值或貸款，可以從這裡加進來。</p>'}
        </section>
      </div>
    </div>
  `;

  const page = /** @type {any} */ (view().querySelector('.assets-page'));
  // 總覽只有五類加「其他」；這一頁自成一類的都列，視窗也要照這一頁的分法，同一類的百分比才會一樣
  const classes = model.rows.filter(row => row.value > 0).map(row => ({ ...row, inside: row.inside ?? [], text: actualText(row) }));
  const mine = { ...s, overview: { ...s.overview, classes }, infoOf: (/** @type {string} */ key) => assetsInfo(key, model, cards) };
  handNumbers(mine);
  const info = (/** @type {string} */ key) => {
    const own = mine.infoOf(key);
    if (own) { const box = openPlainInfo(own); followPage(box, (next) => fillPlainInfo(box, next.infoOf(key))); }
    else if (!openOverviewDialog(key, mine, () => {}, { plain: true, ordered: true, title: '資產分布' })) openOverviewInfo(key, mine, { icon: undefined });
  };
  for (const each of /** @type {HTMLElement[]} */ ([...page.querySelectorAll('[data-ov]')])) each.onclick = () => info(String(each.dataset.ov));
  wireFxInfo();
  const editGoal = () => openTargets(model, limit, db.assetTargets || [], s.allocation.accounts), plan = byId('rebalBtn');
  byId('editTargets').onclick = editGoal;
  const main = mountMain(/** @type {HTMLElement} */ (page.querySelector('.as-main')), model, kept, cards, { onInfo: info, onGoal: editGoal, onView: () => label() });
  const label = () => { if (plan) plan.textContent = kept.view === 'plan' ? '回到配置檢查' : '再平衡試算'; };
  label();
  if (plan) plan.onclick = main.toggle;
  byId('addAcc').onclick = () => openOtherForm();
  page.querySelectorAll('[data-edit]').forEach(b => b.onclick = () => openOtherForm(accounts.find(x => x.id === b.dataset.edit)));
  page.querySelectorAll('[data-del]').forEach(b => b.onclick = () => {
    const x = accounts.find(y => y.id === b.dataset.del);
    confirmDelete(x.name, () => api('/accounts/' + x.id, { method: 'DELETE' }));
  });
}

/** 存好之後重畫。重讀錯誤不能冒充保存失敗，也不能在換頁或新操作之後冒出提示。 @param {() => boolean} [canCommit] */
async function redraw(canCommit = () => true) {
  const seq = currentRouteSeq();
  try { await renderAssets(canCommit); }
  catch (err) { if (seq === currentRouteSeq() && canCommit()) toast('畫面更新失敗：' + (/** @type {any} */ (err).message || ''), true); }
}

/** 負債一律寫成減的：有人登記欠款時填正數，後端照樣算成負債（lib/derive.js computeAssets）。
 *  種類寫它算在哪一類；自己打的字不一樣時寫在後面的括號裡，才找得到自己登記的那一筆。沒填、算進「其他」的，括號裡寫種類，才看得出是保單還是投資。 @param {any} x @param {Map<string, string>} colors @param {Set<string>} aimed */
function accRow(x, colors, aimed) {
  const debt = isLiabilityAccount(x), cur = x.currency || 'TWD', name = allocationClass(x, aimed), own = ownText(x.class).trim() || (name === '其他' && x.type !== 'other' ? typeLabel(x.type) : '');
  return `<tr>
    <td>${esc(x.name)}</td>
    <td>${debt ? `<span class="as-kind debt">${esc(typeLabel(x.type).replace('（負債）', ''))}</span>` : `<span class="as-kind" style="--c:${colors.get(name) ?? 'var(--line)'}"><i></i>${esc(name)}${own && own !== name.trim() ? `（${esc(own)}）` : ''}</span>`}</td>
    <td class="num${debt ? ' neg' : ''}">${moneyCur(debt ? -Math.abs(Number(x.balance) || 0) : x.balance, cur)}</td>
    <td><div class="row-actions"><button type="button" class="as-do" data-edit="${esc(x.id)}" aria-label="編輯 ${esc(x.name)}">編輯</button><button type="button" class="as-do" data-del="${esc(x.id)}" aria-label="刪除 ${esc(x.name)}">刪除</button></div></td>
  </tr>`;
}
function typeLabel(t) { return (accountTypeOptions().find(a => a.value === t) || {}).label || t; }

/** 編輯窗打開時要比的那一筆。帳本裡沒寫類別、幣別的，先照窗上顯示的填好：沒寫就是空白、台幣，不然什麼都沒動也會當成他改過。
 *  沒寫種類的不填，按儲存就照窗上補好。 @param {any} acc */
const shownAccount = acc => ({ ...acc, class: acc.class ?? '', currency: acc.currency || 'TWD' });
/** 種類（是資產還是負債）、類別、幣別、金額，合起來才說得出這筆錢算在哪裡、是多少。動了哪一格都一樣，四格照窗上的一起送：窗開著的時候別處也改過的話，只送那一格，會配出兩邊都沒有打過的一筆
 *  （他只把台幣改成美元，別處剛匯進來的台幣餘額就變成美元；他只把種類改成房產，別處剛改的類別「黃金」留著，房子就算進黃金）。 @param {any} shown 打開時的那一筆 @param {any} body */
const withUnit = ({ type, class: cls, currency, balance }, body) => (['type', 'class', 'currency', 'balance'].some(key => key in body) ? { type, class: cls, currency, balance, ...body } : body);

/** 選了種類就先幫他填好資產類別；自己改過的不動。 @type {Record<string, string>} */
const CLASS_OF_TYPE = { cash: '現金', property: '房產', 'insurance-cv': '保單', investment: '股票' };
/** 這個種類先填什麼；沒有的（其他資產、負債）是空白。 @param {unknown} type */
const classToFill = (type) => Object.hasOwn(CLASS_OF_TYPE, String(type)) ? CLASS_OF_TYPE[String(type)] : '';
/** 換種類時，先填好的類別跟著換，自己打的不動。這一次打的要記著，不能比對名稱：自己打的「現金」跟先填好的一模一樣。清空了就當沒打過，換種類再填。
 *  改舊帳戶時分不出那個字當初是誰填的：跟原本那個種類先填的一字不差，才當成先填好的。代價是上次自己打的字剛好一樣時也會跟著換，
 *  換了馬上看得到，存檔前改得回來。換成負債時留著原本存的字：負債那一格看不到，不可以趁這時候清掉。
 *  換回打開時的種類，就回到打開時的字，空白的還是空白：不然他沒有改，類別卻算改過，四格一起送會蓋掉別處剛更新的餘額（withUnit；#871 掃描）。
 *  @param {HTMLElement} root @param {any=} acc 改哪一個；新增的不給 */
function followType(root, acc) {
  const type = /** @type {HTMLSelectElement} */ (root.querySelector('#f_type')), cls = /** @type {HTMLInputElement} */ (root.querySelector('#f_class'));
  const first = type.value, stored = acc ? cls.value : '';
  let typed = Boolean(stored.trim()) && stored !== classToFill(first), touched = !acc;
  cls.addEventListener('input', () => { touched = true; typed = Boolean(cls.value.trim()); });
  type.addEventListener('change', () => {
    if (!typed) cls.value = !touched && (type.value === first || isLiabilityAccount({ type: type.value })) ? stored : classToFill(type.value);
  });
}
/** 這一頁登記的帳戶：新增的不是銀行，所以不問帳號；負債不分資產類別，那一格收起來。
 *  編輯時還是可以改回銀行帳戶、清掉存過的帳號：在銀行帳戶頁改成別的種類之後，只剩這裡改得到它。 @param {any=} acc */
function openOtherForm(acc) {
  const opened = currentNavSeq(), shown = acc && shownAccount(acc);
  openForm({
    title: acc ? '編輯帳戶' : '新增帳戶', onlyChanged: Boolean(acc),
    fields: [
      { key: 'name', label: '名稱', type: 'text', required: true, placeholder: '例：自住房屋、房屋貸款', full: true },
      { key: 'type', label: '種類', type: 'select', options: acc ? accountTypeOptions() : accountTypeOptions().filter(each => each.value !== 'cash') },
      { key: 'class', label: '算在哪一類資產', type: 'text', placeholder: '例：房產、黃金、保單', note: '家裡的現金請填「現金」，才會算進現金餘額。' },
      { key: 'balance', label: '金額', type: 'number', required: true, note: '負債直接填欠多少。' },
      { key: 'currency', label: '幣別', type: 'select', options: ACCOUNT_CURRENCIES },
      ...(acc?.accountNoSet ? [{ key: 'clearAccountNo', label: `清除已存的帳號（末四碼 ${acc.accountNoLast4 || '****'}）`, type: 'checkbox', full: true }] : []),
    ],
    values: shown || { currency: 'TWD', type: 'property', class: classToFill('property') },
    onMount: root => {
      const type = /** @type {any} */ (root.querySelector('#f_type')), cls = /** @type {any} */ (root.querySelector('#f_class'));
      const fit = () => { cls.parentElement.hidden = isLiabilityAccount({ type: type.value }); };
      followType(root, acc);
      // 新增時種類先填好房產，而房產寫「現金」還是算房產（accounts-model.js 的 accountClass）：只照類別下面那行字填，錢不會進現金餘額。
      // 打完離開那一格才換，打到一半不動；換了在窗上看得到，再選回房產也可以。類別又改成別的字，就換回房產：種類不是他選的，不換回去，改一改又改回原樣的房子，會變成別的資產存進去。
      let moved = false;
      type.onchange = () => { moved = false; fit(); };
      cls.onchange = () => {
        const cash = cls.value.trim() === '現金';
        if (cash && type.value === 'property') { type.value = 'other'; moved = true; }
        else if (!cash && moved) type.value = 'property';
      };
      fit();
    },
    onSubmit: async (data) => {
      const { clearAccountNo, ...body } = data;
      if (clearAccountNo) body.accountNo = '';   // 送空字串＝清掉；沒勾就不送，原本存的帳號留著
      if (acc) await api('/accounts/' + acc.id, { method: 'PUT', body: withUnit(shown, body) });
      else await api('/accounts', { method: 'POST', body });
      if (opened !== currentNavSeq()) return;   // 等的時候換頁了：不可以把這一頁蓋到別頁上
      toast('已儲存'); redraw();
    }
  });
}

/** @param {any=} acc @param {{defaultType?:string, onDone?:()=>any}=} opts 新增預設類型／存檔後重繪哪一頁（銀行帳戶頁共用此表單） */
function openAccForm(acc, opts = {}) {
  const done = opts.onDone || renderAssets, shown = acc && shownAccount(acc);
  openForm({
    title: acc ? '編輯帳戶' : '新增帳戶', onlyChanged: Boolean(acc),
    fields: [
      { key: 'name', label: '帳戶名稱', type: 'text', required: true, placeholder: '例：台新銀行 活存' },
      { key: 'type', label: '帳戶類型', type: 'select', options: accountTypeOptions() },
      { key: 'currency', label: '幣別', type: 'select', options: ACCOUNT_CURRENCIES },
      { key: 'class', label: '資產類別', type: 'text', placeholder: '例：現金、黃金', full: true, note: '黃金存摺請改成「黃金」，才不會算成能花的現金。' },
      { key: 'balance', label: '目前餘額（原幣，負債請填負數）', type: 'number', required: true },
      // 完整帳號不投影到瀏覽器，GET 只回是否已設定與末四碼；供銀行對帳單匯入辨識帳戶。
      { key: 'accountNo', label: '完整帳號（選填，用於辨識對帳單）', type: 'text', full: true,
        placeholder: acc?.accountNoSet ? `已設定（末四碼 ${acc.accountNoLast4 || '****'}），留空＝不變更` : '例：9001001234 53301（銀行對帳單匯入時用來對到這個帳戶）',
        note: acc?.accountNoSet ? '' : '存款帳戶沒填的話，轉過去的錢可能會被算成支出。定存不用填。' },
      ...(acc?.accountNoSet ? [{ key: 'clearAccountNo', label: '清除已存的帳號（改回未設定）', type: 'checkbox', full: true }] : []),
    ],
    values: shown || { currency: 'TWD', ...(opts.defaultType ? { type: opts.defaultType, class: classToFill(opts.defaultType) } : {}) },
    onMount: root => followType(root, acc),
    onSubmit: async (data, ctx) => {
      const { clearAccountNo, ...typed } = data, body = acc ? withUnit(shown, typed) : typed;
      // 勾「清除」→ 送空字串清空；否則留空＝不變更（PUT 部分合併保留舊帳號，同 pdfPassword 慣例）
      if (acc && clearAccountNo) body.accountNo = '';
      else if (acc && (body.accountNo == null || body.accountNo === '')) delete body.accountNo;
      // 改過的備份裡，編號可能有「/」「?」，也可能是數字：放進網址前要編碼；是數字的，連打開時看到的整筆一起送，後端才認得出是不是它
      const saved = acc ? await api('/accounts/' + encodeURIComponent(acc.id), { method: 'PUT', body: typeof acc.id === 'string' ? body : { ...body, seen: acc } })
        : await api('/accounts', { method: 'POST', body });
      toast('已儲存'); done();
      if (body.accountNo) askOwnTransfers(saved?.name, ctx?.owns);   // 不等它：表單先關，查到有才開下一個視窗
    }
  });
}

/** 剛填好帳號的這個帳戶，以前有沒有錢轉過去、轉回來：有就接著問是不是同一個，沒有就什麼都不做。答案改的是收支，銀行帳戶頁的數字不會跟著變，不用重畫。
 * @param {string} name @param {any} owns 帳戶表單的擁有權把手 */
async function askOwnTransfers(name, owns) {
  const all = /** @type {{names:string[]}[]} */ (await api('/own-transfers').catch(() => []));
  const asks = /** @type {any} */ (all.filter(q => q.names.includes(name)));
  if (asks.length && owns?.handoff()) openOverviewDialog('own', /** @type {any} */ ({}), () => {}, { asks });
}

// ---- 銀行帳戶頁（獨立自資產配置，使用者定 2026-07-21）：只列現金/銀行帳戶（type:'cash'），管理餘額＋對帳單末碼。----
// 配置圓餅圖與淨資產仍含現金（在資產配置頁）；這裡只是把「銀行帳戶的管理」搬出來獨立一頁。
function bankAccountSummary(accounts) {
  return {
    accountCount: accounts.length,
    suffixCount: accounts.filter(x => x.accountNoSet || x.accountNoLast4).length,
    currencies: [...new Set(accounts.map(x => x.currency || 'TWD'))],
  };
}

function bankAccountNoticeHtml(message) {
  if (!message) return '';
  return `<div class="bank-account-notice" role="status" aria-live="polite">
    <span>${icon('check', 17)}</span><strong>${esc(message)}</strong>
  </div>`;
}

function bankAccountLoadErrorHtml(message) {
  return `<div class="bank-accounts-page">
    <div class="page-head bank-accounts-head">
      <div><h1>銀行帳戶</h1><p>管理現金帳戶、原幣餘額與對帳單辨識資訊</p></div>
    </div>
    <section class="bank-account-error" role="alert" aria-labelledby="bankAccountErrorTitle">
      <span class="bank-error-icon">${icon('alert', 28)}</span>
      <div class="bank-error-copy">
        <span>載入未完成</span>
        <h2 id="bankAccountErrorTitle">銀行帳戶暫時載入失敗</h2>
        <p>這次是讀取失敗。若你剛完成新增、修改或刪除，該操作可能已經成功；請先重新載入確認。</p>
      </div>
      <button class="btn-ghost" id="retryBankAccounts">${icon('refresh', 16)}重新載入</button>
      <details><summary>查看錯誤訊息</summary><code>${esc(message || '無法連線')}</code></details>
    </section>
  </div>`;
}

/** 存檔時指得到它：編號是文字或數字，沒有別的帳戶用同一個，放得進網址（空的、「.」「..」會指到別的地方）。 @param {any[]} accounts @param {any} acc */
const reachable = (accounts, acc) => ['string', 'number'].includes(typeof acc.id) && !/^\.{0,2}$/.test(String(acc.id)) && accounts.filter(each => each.id === acc.id).length === 1;

let bankAccountNotice = '';

function rerenderBankAccountsAfterSave(seq, message) {
  if (seq !== currentRouteSeq()) return;
  bankAccountNotice = message;
  return renderBankAccounts();
}

export async function renderBankAccounts() {
  const seq = currentRouteSeq();
  const notice = bankAccountNotice;
  bankAccountNotice = '';
  let db;
  try {
    db = await api('/db');
  } catch (error) {
    if (seq !== currentRouteSeq()) return;
    view().innerHTML = bankAccountLoadErrorHtml(error instanceof Error ? error.message : '無法連線');
    byId('retryBankAccounts').onclick = () => renderBankAccounts();
    return;
  }
  if (seq !== currentRouteSeq()) return;
  const accounts = (db.accounts || []).filter(x => (x.type || 'cash') === 'cash');
  const summary = bankAccountSummary(accounts);
  view().innerHTML = `
    <div class="bank-accounts-page">
      <div class="page-head bank-accounts-head">
        <div><h1>銀行帳戶</h1><p>管理現金帳戶、原幣餘額與對帳單辨識資訊</p></div>
        <div class="page-actions">
          <a class="btn-ghost" href="#cashflow">${icon('upload', 16)}匯入對帳單</a>
          <button class="btn" id="addBankAcc">${icon('plus', 16)}新增銀行帳戶</button>
        </div>
      </div>

      ${bankAccountNoticeHtml(notice)}

      <section class="bank-account-summary" aria-label="銀行帳戶摘要">
        <div class="bank-account-kpi"><span>帳戶數</span><strong>${summary.accountCount} 個</strong></div>
        <div class="bank-account-kpi"><span>已設定帳號末碼</span><strong>${summary.suffixCount} 個</strong></div>
        <div class="bank-account-kpi"><span>使用幣別</span><strong>${summary.currencies.length ? summary.currencies.map(esc).join('、') : '尚無'}</strong></div>
      </section>

      <aside class="bank-privacy-note" aria-label="帳號隱私說明">
        <span class="bank-privacy-icon">${icon('shield', 18)}</span>
        <div><strong>帳號只顯示末四碼</strong><p>完整帳號只用於辨識銀行對帳單、認出你自己帳戶之間轉的錢；編輯帳戶時留空，原本設定不會被清除。</p></div>
      </aside>

      <section class="bank-account-details">
        <div class="bank-account-section-head">
          <div><span>帳戶明細</span><h2>現金與銀行存款</h2></div>
          <p>餘額依各帳戶原幣顯示，不跨幣別加總<button type="button" class="info-link bank-asof-info" id="balanceAsOfInfo">餘額下面的日期是什麼？</button></p>
        </div>
        ${accounts.length ? `<div class="tbl-wrap bank-account-table-wrap">
          <table class="bank-acc-tbl bank-account-table"><thead><tr><th>銀行帳戶</th><th>帳戶末四碼</th><th>幣別</th><th class="num">餘額</th><th aria-label="動作"></th></tr></thead>
          <tbody>${accounts.map(a => bankAccRow(a)).join('')}</tbody></table>
        </div>` : `<div class="bank-account-empty">
          <span class="bank-empty-icon">${icon('bank', 28)}</span>
          <div><strong>尚無銀行帳戶</strong><p>先新增一個銀行帳戶，或由銀行收支匯入對帳單建立。</p></div>
          <div class="bank-empty-actions">
            <button class="btn" id="addBankAccEmpty">${icon('plus', 16)}新增第一個帳戶</button>
            <a class="btn-ghost" href="#cashflow">${icon('upload', 16)}匯入對帳單</a>
          </div>
        </div>`}
      </section>
    </div>
  `;
  byId('addBankAcc').onclick = () => openAccForm(null, {
    defaultType: 'cash', onDone: () => rerenderBankAccountsAfterSave(seq, '銀行帳戶已新增')
  });
  byId('balanceAsOfInfo').onclick = openBalanceAsOfInfo;   // 說明按鈕在 section head，帳戶數為 0 時照樣在（同 addBankAcc，不做 null 檢查）
  const emptyAdd = byId('addBankAccEmpty');
  if (emptyAdd) emptyAdd.onclick = () => openAccForm(null, {
    defaultType: 'cash', onDone: () => rerenderBankAccountsAfterSave(seq, '銀行帳戶已新增')
  });
  // 第幾支鉛筆就是第幾列，不拿編號回頭找：標籤上的編號一律是文字，數字的找不到（會開成「新增帳戶」）、或找到編號是文字的另一個
  view().querySelectorAll('[data-edit]').forEach((b, n) => b.onclick = () => {
    if (!reachable(db.accounts, accounts[n])) return toast('這個帳戶的編號壞了，這裡改不了。請到「設定」匯入一份沒有壞的備份。', true);
    openAccForm(accounts[n], {
      onDone: () => rerenderBankAccountsAfterSave(seq, '銀行帳戶資料已更新')
    });
  });
  view().querySelectorAll('[data-del]').forEach(b => b.onclick = () => {
    const x = accounts.find(y => y.id === b.dataset.del);
    confirmDelete(x.name, () => api('/accounts/' + x.id, { method: 'DELETE' }));   // confirmDelete 內建 router() 重繪目前頁（銀行帳戶）
  });
}
// 就地解釋（使用者鐵則）：這個日期不看說明就會被當成「餘額正確到這天」，那是**錯的**——
// 日期之後錢照樣會進出。文案本身的誠實由 `balanceAsOfNote` 的措辭撐住，這個窗補的是「為什麼」與「之後匯入對帳單會怎樣」。
function openBalanceAsOfInfo() {
  openInfo('餘額下面的日期是什麼？', `
    <p>那行小字是：<strong>這個帳戶的餘額最後一次是哪一天、從哪裡更新的</strong>。</p>
    <p>「由『對帳單』更新（日期）」＝最後一次是匯入銀行對帳單，括號裡是那份帳單算到的那一天。「由『手動』更新（日期）」＝最後一次是你在帳戶表單自己填餘額（新建帳戶也算），括號裡是填的那一天；只改名字不算。</p>
    <p>它<strong>不是</strong>「餘額今天一定是對的」：那天之後錢照樣會進出。</p>
    <p>之後匯入對帳單時，<strong>只有帳單的日期比這行的日期新</strong>，才會用帳單的數字蓋掉；同一天或比較舊的帳單不會動它，所以你手動填的數字不會被舊帳單蓋回去。</p>
    <p>寫著「未由對帳單更新過」的帳戶，代表 app 不知道這個餘額是哪一天的：可能是很早以前手動建立、之後沒再改過餘額的，也可能是那份帳單上讀不到「現值參考日」（讀不到時 app 寧可不更新餘額，也不拿不知新舊的數字去蓋掉你的）。</p>
    <p>寫著「由『IB同步』更新（日期）」的是<strong>券商同步來的現金帳戶</strong>（IBKR 不出這種對帳單，所以它們沒有對帳單可以匯）。括號裡是<strong>IB 同步真的拿到這個帳戶現金數字的那一天</strong>。</p>
    <p>如果那次同步沒拿到現金報表（IBKR 沒給、或幣別不支援），app 會保留原本的餘額，<strong>日期也停在上次真的更新的那天</strong>，不會因為又同步了一次就往前走。你自己在帳戶表單改過它的餘額，那行會變成「由『手動』更新」，等下次同步真的拿到數字再換回來。寫著「IB 現金帳戶（尚無更新日期）」的，代表 app 還沒記到它哪天由同步更新過；要等哪一次 IB 同步<strong>拿到它的現金數字</strong>才會出現日期，沒拿到現金報表的那幾次仍會寫這句。</p>
    <p>怎麼用它判斷：<strong>日期離今天越遠，這個餘額越可能已經跟實際數字對不上。</strong>對帳單類的帳戶，想更新就到「銀行收支」頁匯入一份最新的對帳單，或在帳戶表單直接改餘額；<strong>IB 那幾個則是再跑一次 IB 同步</strong>（叫它們去匯對帳單是白跑一趟）。</p>
  `, { size: 'md' });
}

function bankAccRow(x) {
  const cur = x.currency || 'TWD';
  const neg = Number(x.balance) < 0;
  const suffix = x.accountNoLast4 ? `•••• ${esc(x.accountNoLast4)}` : '<span class="bank-account-unset">尚未設定</span>';
  const asOf = balanceAsOfNote(x);
  return `<tr>
    <td class="bank-account-name-cell"><div class="bank-account-name"><span class="bank-account-mark">${icon('bank', 17)}</span><span><strong>${esc(x.name)}</strong>${x.class && x.class !== '現金' ? `<small>${esc(x.class)}</small>` : ''}</span></div></td>
    <td data-label="帳戶末四碼"><span class="bank-account-suffix">${suffix}</span></td>
    <td data-label="幣別"><span class="bank-currency-tag">${esc(cur)}</span></td>
    <td data-label="餘額" class="num ${neg ? 'neg' : ''}">${moneyCur(x.balance, cur)}<small class="bank-balance-asof${asOf.has ? '' : ' bank-balance-asof-none'}">${esc(asOf.text)}</small></td>
    <td class="bank-account-actions"><div class="row-actions"><button class="btn-link btn-sm" data-edit="${esc(x.id)}" title="編輯" aria-label="編輯 ${esc(x.name)}">${icon('edit', 15)}</button><button class="btn-danger btn-sm" data-del="${esc(x.id)}" title="刪除" aria-label="刪除 ${esc(x.name)}">${icon('trash', 15)}</button></div></td>
  </tr>`;
}

/** 設定目標：列出有資產或有目標的類別，直接填百分比，加起來剛好 100 才能存；還沒設過就先把總覽的五類都列出來。
 *  「移除」＝不設目標：已經沒有資產的整列拿掉，還有資產的留著變灰字，因為它還在總資產裡。自己打的「定存」這種，不設目標就算進現金，所以也是整列拿掉；
 *  錢會搬過去的那一類（homes）一定列出來，才看得到它變多；搬過去的是窗上沒有的名稱（例如只差前後空白），等錢真的過去了才補一列（spare），先列出來會像兩個同名的。 @param {import('./assets-cards.js').Model} model @param {number} limit @param {{ class: string, targetPct: number }[]} saved 帳本裡現在的目標，原樣 @param {import('./assets-cards.js').Counted[]} accounts */
function openTargets(model, limit, saved, accounts) {
  const originalHash = location.hash, had = model.targets > 0, colors = new Map(ASSET_CLASSES.map(([name, color]) => [String(name), String(color)])), listed = new Map(model.rows.map(row => [row.name, row]));
  const homes = new Set(accounts.map(accountClass)), held = new Set(afterSaving(model, accounts, []).rows.map(row => row.name));
  /** 帳戶上打過、不設目標就不會自己一列的字，跟它算進哪一類。同一個字也用在別的資產上的，還會有自己的一列，不能說它算進現金。 @type {[string, string][]} */
  const words = accounts.map(each => /** @type {[string, string]} */ ([ownText(each.class).trim(), accountClass(each)])).filter(([name, into]) => name && name !== into.trim() && !colors.has(name) && !held.has(name));
  const rows = [...[...colors].filter(([name]) => !had || listed.has(name) || homes.has(name)).map(([name, color]) => listed.get(name) ?? { name, color, target: 0 }), ...model.rows.filter(row => !colors.has(row.name))];
  const folds = [...new Set(words.map(([, into]) => into))].map(into => `${[...new Set(words.filter(each => each[1] === into).map(([name]) => `「${esc(name)}」`))].join('')}算進${into}`).join('，');
  const remove = (/** @type {string} */ name) => `<button type="button" class="as-do" data-remove aria-label="移除${name}">移除</button>`;
  const row = (/** @type {any} */ { name, color, target }, spare = '') => `<div class="as-t${held.has(name) ? ' held' : ''}"${spare} data-name="${esc(name)}" style="--c:${color}"><i></i><b>${esc(name) || '（沒有名稱）'}</b><span></span><label><input data-k="targetPct" type="number" min="0" max="100" step="any" inputmode="decimal" placeholder="0" value="${target ? Number(target) : ''}" aria-label="${esc(name)}的目標百分比">%</label>${remove(esc(name))}</div>`;
  const { root, close } = openModalShell({ title: '設定目標', backdrop: false, bodyHtml: `<div class="oi as-goal">
      <p class="oi-say">每一類想占總資產的多少？加起來要剛好 100%。</p>
      <div id="tRows">${rows.map(each => row(each)).join('')}</div>
      <button type="button" class="oi-more" id="addRow">加一個類別</button><datalist id="tNames"></datalist>
      <p class="oi-hint">灰色是 0%，不設目標。還有資產的類別移除後，會變灰色留著。${folds ? `有些自己打的類別不設目標，就不分開算：${folds}。` : ''}</p>
      <div class="as-sum"><div aria-hidden="true"></div><p id="tSum" aria-live="polite"></p></div>
      <label class="as-limit"><span>差多少就提醒我<small>實際跟目標差這麼多以上，這一頁會標成橘色，總覽也會提醒。打 0＝不提醒。</small></span><span><input id="tLimit" type="number" min="0" max="100" step="any" inputmode="decimal" value="${limit}" aria-label="差多少就提醒（百分比）">%</span></label>
      <div class="form-actions"><button type="button" class="btn-ghost" data-cancel>取消</button><button type="button" class="btn" id="saveT">儲存</button></div></div>` });
  const dialog = root.querySelector('.modal'), unowned = watchModalRoot(), saveBtn = /** @type {HTMLButtonElement} */ (root.querySelector('#saveT'));
  const isCurrent = () => unowned() && root.querySelector('.modal') === dialog && location.hash === originalHash;
  /** 原本就有的類別，名稱照帳本的原字（前後有空白也算）：它要跟資產對得上。只有新打的才去掉前後空白。 */
  const inputs = () => /** @type {any[]} */ ([...dialog.querySelectorAll('#tRows .as-t')]).map(el => {
    const added = el.dataset.name === undefined, pct = el.querySelector('[data-k="targetPct"]');
    return { el, added, name: added ? el.querySelector('[data-k="class"]').value.trim() : el.dataset.name, pct: pct.validity.badInput ? NaN : Number(pct.value || 0) };   // 打了不是數字的字，瀏覽器給的 value 是空的，不能當成 0% 存掉
  });
  const collect = () => inputs().filter(each => each.name && each.pct > 0).map(each => ({ class: each.name, targetPct: each.pct }));
  let saving = false;
  /** 邊填邊看：長條有多滿、還差多少、能不能存。 */
  const check = () => {
    const after = afterSaving(model, accounts, collect()).rows, now = new Map(after.map(each => [each.name, actualText(each)]));
    // 目標拿掉，錢就算回帳戶上原本打的字。窗上不一定有那個字（例如只比拿掉的名稱多了前後空白），錢會從「現在」裡不見，所以補一列灰的；錢又走了、也沒有填目標，就收掉。正在打的那一列不收，刪掉數字要重打的時候，它不可以不見
    for (const each of inputs()) if (each.el.dataset.spare !== undefined && each.pct === 0 && !now.has(each.name) && !each.el.contains(document.activeElement)) each.el.remove();
    const names = inputs().map(each => each.name);
    dialog.querySelector('#tRows').insertAdjacentHTML('beforeend', after.filter(each => !names.includes(each.name)).map(each => row(each, ' data-spare')).join(''));
    const list = inputs(), sum = list.reduce((total, each) => total + each.pct, 0), near = dialog.querySelector('#tLimit').value;
    const wrong = list.some(each => !(each.pct >= 0 && each.pct <= 100)) ? '每一格要填 0 到 100。' : list.some(each => each.added && !each.name && each.pct) ? '自己加的類別要有名稱。' : list.some(each => !each.name && each.pct) ? '有一個類別沒有名稱，請移除它。' : list.some(each => each.added && each.name && list.some(other => other !== each && other.name.trim() === each.name)) ? '有兩個同名的類別。' : !(near !== '' && Number(near) >= 0 && Number(near) <= 100) ? '「差多少就提醒我」要填 0 到 100。' : '';   // 空白不當成 0：0 是關掉提醒，要他自己打
    const full = Math.abs(sum - 100) < .005, none = !sum && had;
    const words = wrong || (full ? '合計 100%' : none ? '合計 0%，存了就是不設目標' : `合計 ${goal(sum, 3)}，${sum < 100 ? `還差 ${goal(100 - sum, 3)}` : `多了 ${goal(sum - 100, 3)}`}`), say = dialog.querySelector('#tSum');
    if (say.textContent !== words) say.textContent = words;
    say.className = wrong || !full ? 'warn' : 'good';
    for (const each of list) {
      each.el.querySelector('span').innerHTML = each.added && !each.name ? '' : `現在 ${now.get(each.name) ?? '—'}`;   // actualText 給的是寫進 HTML 的字（&lt;1%）
      each.el.classList.toggle('off', !each.pct);
      if (each.added) each.el.style.setProperty('--c', colors.get(each.name) ?? 'var(--text-dim)');   // 打的是五類之一，就用它原本的顏色
    }
    dialog.querySelector('.as-sum > div').innerHTML = list.filter(each => each.pct > 0).map(each => `<i style="flex:0 1 ${Math.min(100, each.pct)}%;background:${each.el.style.getPropertyValue('--c')}"></i>`).join('');
    saveBtn.disabled = saving || Boolean(wrong) || !(full || none);
  };
  root.querySelector('[data-cancel]').onclick = close;
  dialog.querySelector('#addRow').onclick = () => {
    const names = inputs().map(each => each.name);
    dialog.querySelector('#tNames').innerHTML = [...new Set([...colors.keys(), ...words.map(([name]) => name)])].filter(name => !names.includes(name)).map(name => `<option value="${esc(name)}">`).join('');   // 移除過的那幾類，可以直接選回來
    dialog.querySelector('#tRows').insertAdjacentHTML('beforeend', `<div class="as-t"><i></i><input data-k="class" list="tNames" placeholder="類別名稱" aria-label="類別名稱"><span></span><label><input data-k="targetPct" type="number" min="0" max="100" step="any" inputmode="decimal" placeholder="0" aria-label="這個類別的目標百分比">%</label>${remove('這個類別')}</div>`);
    dialog.querySelector('#tRows .as-t:last-child input').focus();
    check();
  };
  dialog.querySelector('#tRows').onclick = (/** @type {MouseEvent} */ e) => {
    const line = /** @type {any} */ (/** @type {HTMLElement} */ (e.target).closest('[data-remove]')?.closest('.as-t'));
    if (!line) return;
    const held = line.classList.contains('held'), next = held && line.dataset.spare === undefined ? line : line.nextElementSibling ?? line.previousElementSibling;   // 補的那一列要把游標放到別列：錢不在那裡了，check() 才會收掉它
    if (held) line.querySelector('[data-k="targetPct"]').value = ''; else line.remove();
    (next?.querySelector('input') ?? dialog.querySelector('#addRow')).focus();   // 按的那一顆不見了，鍵盤要有地方接著走
    check();
  };
  dialog.oninput = check;
  dialog.onkeydown = (/** @type {KeyboardEvent} */ e) => { if (e.key === 'Enter' && !composing(e) && /** @type {HTMLElement} */ (e.target).matches('input')) saveBtn.click(); };
  check();
  // 要存的跟帳本裡的一樣就不送：只想改門檻的人，不該把別的分頁剛存好的目標蓋回這裡看到的。跟帳本比，不跟窗上比：不合法的舊目標（沒有名稱、名稱不是文字、負的）窗上會濾掉、不一定列得出來，不送的話會寫著存好了、它還在
  // 一筆一筆先寫成字串再排：備份裡的名稱可能不是文字（`{"toString":null}`），直接拿去排會丟例外，「儲存」就按了沒反應
  const told = (/** @type {{ class: string, targetPct: number }[]} */ list) => JSON.stringify(list.map(each => JSON.stringify([each.class, each.targetPct])).sort());
  let saveSeq = 0, stored = told(saved);
  saveBtn.onclick = async () => {
    if (saveBtn.disabled || !isCurrent()) return;
    saveBtn.disabled = saving = true;
    const seq = ++saveSeq;
    const stillCurrent = () => seq === saveSeq && isCurrent();
    const next = collect(), moved = told(next) !== stored, near = Number(dialog.querySelector('#tLimit').value);
    let step = '儲存目標配置時發生錯誤';
    try {
      // 原子整批取代（護欄 G1）：一次呼叫、後端單次寫檔——不再 GET→逐筆 DELETE→逐筆 POST（中途失敗會半刪半建救不回）
      if (moved) { await api('/assetTargets/replace', { method: 'POST', body: { targets: next } }); stored = told(next); }
      if (near !== limit && stillCurrent()) { step = `${moved ? '目標存好了，但' : ''}「差多少就提醒我」沒有存成`; await api('/settings', { method: 'PUT', body: { allocationDriftPct: near } }); }
    } catch (err) {
      if (!stillCurrent()) return;
      saving = false; check();
      toast(step + '：' + (/** @type {any} */ (err).message || ''), true);
      await redraw(stillCurrent);
      return;
    }
    if (!stillCurrent()) return;
    toast('目標配置已更新'); close();
    // 成功關窗後以觀察戳接棒；即使新窗已開過又關掉，也不能讓舊重讀接管。
    const unchanged = watchModalRoot();
    await redraw(() => seq === saveSeq && unchanged() && location.hash === originalHash);
  };
}
