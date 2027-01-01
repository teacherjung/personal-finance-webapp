// @ts-check
// 總覽上那些可以點的字：開哪個視窗、視窗裡怎麼拉怎麼點。內容在 overview-dialogs.js（可支應生活在 overview-info.js），這裡只接事件。
import { api, bindBackdropClose, esc, money, toast, todayStr, wan } from '../app.js';
import { dashboardNetWorthChange, withThisMonth } from './dashboard-forest.js';
import { openModalShell } from './modal-shell.js';
import { icon } from './icons.js';
import { big } from './overview-cards.js';
import { applyPatch, changeSetOf, DIALOGS, dialogScreen, samePayment, segmentAt } from './overview-dialogs.js';
import { overviewInfo, overviewInfoHtml } from './overview-info.js';
import { followPage, holdPlace } from './hold-place.js';

/** @typedef {import('./overview-cards.js').Summary} Summary */
const deps = () => ({ esc, wan, money, icon });   // 用到才取：本檔頂層碰 app.js 的東西會整站白屏（循環 import，鐵則 2）

let yearly = false;   // 付款時程底下的每月／年化：總覽重畫後照上次選的

/** 圓環與清單互相對得到：滑到哪一類，其他類變淡，圓環中間換成那一類的名字與金額；離開就換回總資產。
    名字可能是使用者自己打的類別，所以用 textContent 放，不組 HTML。 @param {HTMLElement} root */
export function pairRing(root) {
  const parts = /** @type {HTMLElement[]} */ ([...root.querySelectorAll('.ov-alloc [data-c]')]);
  const center = /** @type {HTMLElement|null} */ (root.querySelector('.ov-alloc .ov-ring > div')), base = center?.innerHTML ?? '';
  for (const part of parts) {
    part.onmouseenter = () => {
      for (const each of parts) each.classList.toggle('fade', each.dataset.c !== part.dataset.c);
      const row = parts.find(each => each.tagName === 'LI' && each.dataset.c === part.dataset.c);
      if (!center || !row) return;
      center.replaceChildren(...[['span', String(row.dataset.c)], ['b', String(row.dataset.v)], ['span', '萬元']].map(([tag, text]) => Object.assign(document.createElement(tag), { textContent: text })));
    };
    part.onmouseleave = () => { for (const each of parts) each.classList.remove('fade'); if (center) center.innerHTML = base; };
  }
  const cycle = /** @type {HTMLElement|null} */ (root.querySelector('.ov-cycle'));
  if (cycle) {
    cycle.setAttribute('aria-pressed', String(yearly));
    cycle.onclick = () => { yearly = !yearly; cycle.setAttribute('aria-pressed', String(yearly)); };
  }
}

/** 開一個說明視窗：有給圖示才放在標題前面，沒給的話裡面也不放；按鈕要去的就是這一頁時不放；點了連結先關窗，換頁不會自己關。 @param {import('./overview-info.js').Info} info */
function openShell(info) {
  const { root, close } = openModalShell({ title: info.title, bodyHtml: overviewInfoHtml(info.go?.[0] === location.hash ? { ...info, go: undefined } : info, info.icon ? icon : () => '') });
  if (info.icon) root.querySelector('.modal-head h2').insertAdjacentHTML('afterbegin', icon(info.icon, 26));
  const box = /** @type {HTMLElement} */ (root.querySelector('.oi'));
  for (const link of /** @type {HTMLElement[]} */ ([...box.querySelectorAll('a[href^="#"]')])) link.onclick = close;
  return box;
}

/** 只有說明、沒有東西可以拉或點的視窗。 @param {import('./overview-info.js').Info} info */
export function openPlainInfo(info) {
  const box = openShell(info);
  fillPlainInfo(box, info);
  return box;
}
/** @param {HTMLElement} box @param {import('./overview-info.js').Info} info */
export function fillPlainInfo(box, info) {
  const { value, lead, live } = info.show({}), put = (/** @type {string} */ sel, /** @type {string} */ html) => { /** @type {HTMLElement} */ (box.querySelector(sel)).innerHTML = html; };
  put('.oi-value', big(value));
  /** @type {HTMLElement} */ (box.querySelector('.oi-say')).textContent = lead;
  put('.oi-live', live);
}

/**
 * 還沒換成 overview-dialogs.js 那一套的說明（可支應生活）：拉桿、開關只是試算，不寫回帳本。
 * @param {string} key 哪一個說明 @param {Summary} summary 目前畫面上的那一份
 * @param {Partial<import('./overview-info.js').Info>} [own] 別頁的卡片用另一個名字、或不要圖示時
 */
export function openOverviewInfo(key, summary, own) {
  let info = overviewInfo(key, summary, deps());
  if (!info) return;
  /** @type {Record<string, any>} */
  const v = { ...info.start };
  const box = openShell({ ...info, ...own }), find = (/** @type {string} */ sel) => /** @type {any} */ (box.querySelector(sel));

  const draw = () => {
    const { value, lead, live } = /** @type {import('./overview-info.js').Info} */ (info).show(v), at = document.activeElement?.closest?.('.oi-live') ? /** @type {HTMLElement} */ (document.activeElement).dataset : null;
    find('.oi-value').innerHTML = big(value).replace(/ (年|個月)(?= |$)/g, '<small>$1</small>');
    find('.oi-say').textContent = lead;
    find('.oi-live').innerHTML = live;
    for (const out of /** @type {HTMLElement[]} */ ([...box.querySelectorAll('.oi-out')])) { const show = find(`output[data-out="${out.dataset.for}"]`); if (show) show.textContent = out.textContent; }
    // 重畫會把按到的那顆換掉，焦點要放回同一顆，鍵盤才能接著按
    if (at?.toggle) [...find('.oi-live').querySelectorAll('button')].find(b => b.dataset.toggle === at.toggle)?.focus({ preventScroll: true });
  };
  box.oninput = (/** @type {Event} */ e) => { const at = /** @type {HTMLInputElement} */ (e.target); if (at.type === 'range') { v[at.name] = Number(at.value); draw(); } };
  box.onclick = (/** @type {Event} */ e) => {
    const flip = /** @type {HTMLElement|null} */ (/** @type {HTMLElement} */ (e.target).closest('[data-toggle]'));
    if (flip) { const name = String(flip.dataset.toggle); v[name] = !v[name]; flip.setAttribute('aria-checked', String(v[name])); draw(); }
  };
  draw();
  followPage(box, (next) => { info = overviewInfo(key, next, deps()); draw(); });   // 只換算出來的：拉桿、開關是他選的，留著
}

/**
 * 說明視窗（overview-dialogs.js 那一套）：一個視窗裡可以往下點到子畫面、按返回回來，只有一層遮罩。
 * 外殼（遮罩、焦點留在窗裡、Tab 轉圈、關窗後焦點回原處）用共用的 openModalShell；
 * Esc 與點背景是「返回上一層」，在最上層才關；存檔中不能關也不能返回。
 * 試算（拉桿、上限、展開、月年切換）只改畫面；會寫回帳本的是「調整收支分類」的「儲存分類」、「以前記錯的月份」的「照清單改正」、「這是你登記的帳戶嗎？」的「儲存答案」。
 * @param {string} key 哪一個入口（DIALOGS 裡的名字） @param {Summary} summary 目前畫面上的那一份
 * @param {() => void} onLedgerChange 帳本存好之後，請開窗的那一頁重畫
 * @param {{ title?: string, daily?: import('./overview-dialogs.js').Daily, notes?: [string, string][], plain?: boolean, ordered?: boolean, asks?: Summary['ownTransfers'], again?: boolean, reread?: () => void }} [own] title＝資產配置那個畫面在別頁的名字（從總資產跳過去也一樣）；銀行收支頁帶選好的期間與自己的口徑說明；
 *   plain＝不放圖示（資產配置頁：擁有者 2026-12-21 說這一頁與它開的視窗拿掉圖示看看，插圖不算圖示照放）；ordered＝類別照給的順序，不照金額重排；asks＝別頁直接開「這是你登記的帳戶嗎？」時要問的那幾題，again＝剛改的那一筆跟他之前的回答相反、所以再問；
 *   reread＝沒有改成時怎麼重讀後面那一頁（沒給就用 onLedgerChange）：那一頁存好會說「資料已儲存」的，要分開給
 * @returns {boolean} 有這個視窗、開了
 */
export function openOverviewDialog(key, summary, onLedgerChange, own = {}) {
  if (!DIALOGS.has(key)) return false;
  const { root, close: closeShell } = openModalShell({ title: '', bodyHtml: '<div class="fd-body"></div><div class="fd-announce" role="status" aria-live="polite"></div>', backdrop: false });
  const dialog = /** @type {HTMLElement} */ (root.querySelector('.modal')), head = /** @type {HTMLElement} */ (root.querySelector('.modal-head'));
  const title = /** @type {HTMLElement} */ (head.querySelector('h2')), x = /** @type {HTMLButtonElement} */ (head.querySelector('.x-close'));
  const body = /** @type {HTMLElement} */ (root.querySelector('.fd-body')), announce = /** @type {HTMLElement} */ (root.querySelector('.fd-announce'));
  // 標題列：左邊圖示（子畫面換成返回）＋標題，接著日期或月年切換，最右邊關閉。h2 與 × 沿用外殼那兩個，aria-labelledby、Esc 才對得到
  const left = Object.assign(document.createElement('div'), { className: 'fd-headleft' }), lead = Object.assign(document.createElement('span'), { className: 'fd-lead' });
  const date = Object.assign(document.createElement('span'), { className: 'fd-date' }), extra = Object.assign(document.createElement('span'), { className: 'fd-extra' });
  left.append(lead, title);
  head.prepend(left);
  x.before(date, extra);
  x.classList.add('fd-plain');
  x.setAttribute('aria-label', '關閉跳窗');
  if (!own.plain) x.innerHTML = icon('x', 20);
  dialog.classList.add('fd');
  // 不放圖示時，一列一列的格子少了最左邊那一格：樣式表照這個記號少排一條軌道，金額才留在最右邊（不然整排往左擠到名稱旁邊）
  if (own.plain) dialog.classList.add('fd-noglyph');
  const close = () => { closeShell(); document.removeEventListener('keydown', onEscape, true); letGo(); };   // 等 Esc、等放開的一起收：留著的話，關了窗還抓著這個視窗的資料

  let s = summary, busy = false, pressing = false;
  /** 後面那一頁換好的那一份，等著換進來；沒有就是 null。 @type {Summary|null} */
  let next = null;
  /** @type {{ id: string, state: Record<string, any>, from: string }[]} */
  const stack = [{ id: key, state: {}, from: '' }];
  /** @type {import('./overview-dialogs.js').Screen|null} */
  let screen = null;
  /** 資產配置滑到第幾類（null＝沒有）。 @type {number|null} */
  let hovered = null;
  const hoverAt = (/** @type {number|null} */ i) => { if (i === hovered || !screen?.hover) return; hovered = i; applyPatch(dialog, screen.hover(i)); };
  const top = () => stack[stack.length - 1];
  const say = (/** @type {string} */ text) => { announce.textContent = text; };
  const setBusy = (/** @type {boolean} */ on) => {
    busy = on;
    dialog.setAttribute('aria-busy', String(on));
    x.disabled = on;
    const back = /** @type {HTMLButtonElement|null} */ (lead.querySelector('button'));
    if (back) back.disabled = on;
  };

  /** @param {string} [focus] 畫好之後焦點放哪一顆（data-focus） @param {boolean} [fresh] 換了畫面：捲回最上面 */
  const draw = (focus = '', fresh = false) => {
    const at = top();
    screen = dialogScreen(at.id, s, at.state, own.plain ? { ...deps(), icon: () => '' } : deps(), own);
    if (!screen) return;
    lead.innerHTML = stack.length > 1
      ? `<button type="button" class="fd-plain fd-return" data-act="back" data-focus="back" aria-label="返回上一個畫面">${own.plain ? '返回' : icon('arrow-left', 20)}</button>`
      : own.plain ? '' : `<span class="fd-symbol" aria-hidden="true">${icon(screen.icon ?? 'info', 21)}</span>`;
    title.textContent = screen.title;
    date.textContent = screen.date ?? '';
    extra.innerHTML = screen.head ?? '';
    const kept = dialog.scrollTop, was = hovered;
    body.innerHTML = `<section class="fd-screen fd-${at.id}">${screen.html}</section>`;
    if (own.plain) for (const box of body.querySelectorAll('.fd-glyph')) box.remove();   // 圖示拿掉了，底色方塊也不留
    if (screen.live) applyPatch(dialog, screen.live(at.state));
    // 畫面整個重畫過：滑鼠還停在同一類上的話，淡掉的效果要再套一次（點一類展開明細時就是這樣）。
    // was 要在換掉內容之前記：被換掉的那一列有焦點時，瀏覽器會在換的當下送 focusout
    hovered = null;
    if (was !== null) hoverAt(was);
    setBusy(busy);
    // 編輯分類、改試算上限時按 × 是退一層（草稿、試算還在），讀出來也要說是返回
    x.setAttribute('aria-label', at.id === 'edit' || at.state.setting ? '返回上一層' : '關閉跳窗');
    dialog.scrollTop = fresh ? 0 : kept;
    const target = /** @type {HTMLButtonElement|null} */ (focus ? dialog.querySelector(`[data-focus="${focus}"]`) : null);
    if (target && !target.disabled) target.focus({ preventScroll: !fresh });
    // 按的那一顆重畫後不能按了（翻到最後一頁的「下一頁」）：焦點留在視窗上，不掉到窗外的頁面
    else if (focus && !dialog.contains(document.activeElement)) dialog.focus({ preventScroll: true });
    if (fresh) say(screen.title);
  };
  /** 等著的那一份換得進來就換，回傳有沒有換。現在不能換的先等著：滑鼠還按著（換掉的話拉桿會斷在那裡）；上限打到一半；停在要存的那幾種清單上，送出去的要跟他看著的一樣。 */
  const settle = () => {
    const at = top();
    if (!next || pressing || at.state.setting || ['edit', 'fixes', 'own'].includes(at.id)) return false;
    for (const { state } of stack) if (state.pay) state.pay = samePayment(state.pay, s, next);
    s = next; next = null;
    if (at.state.stale) { at.state.saved = savedText(at.state.stale); at.state.stale = 0; }   // 這一份就是新的數字，不用再請他重新整理
    return true;
  };
  const savedText = (/** @type {number} */ n) => `已更新 ${n} 筆的分類。`;
  /** 他沒有按任何東西的那一種重畫：焦點留在原來那一顆，沒有了就留在視窗上。 */
  const redraw = () => {
    const at = /** @type {HTMLElement|null} */ (document.activeElement), inside = dialog.contains(at), back = holdPlace(dialog);
    const name = inside && at?.dataset.act === 'pick' ? screen?.names?.[Number(at.dataset.pick)] : undefined;   // 停在哪一類、不是第幾列：金額一變，順序也會變
    draw();
    if (name !== undefined) /** @type {HTMLElement} */ (dialog.querySelector(`[data-pick="${screen?.names?.indexOf(name)}"]`) ?? dialog).focus({ preventScroll: true });
    back();
    if (inside && !dialog.contains(document.activeElement)) dialog.focus({ preventScroll: true });
  };
  followPage(dialog, (fresh) => { next = fresh; if (settle()) redraw(); });
  // 放開的地方不一定在視窗裡。等一下才換：緊接著的 click 還要落在原來那一顆上。來了一種，兩種都不用再等
  const UP = ['pointerup', 'pointercancel'], down = new Set();   // 按著的是哪幾根手指：先放開一根，另一根可能還拖著拉桿
  const letGo = () => { for (const type of UP) window.removeEventListener(type, release); };
  const release = (/** @type {any} */ e) => {
    down.delete(e.pointerId);
    if (down.size) return;
    letGo();
    setTimeout(() => { pressing = down.size > 0; if (dialog.isConnected && settle()) redraw(); });   // 按的是 × 的話，這時候已經關了
  };
  // 第一根手指按下去，前面的就都放開了：放開那一下沒有送到的，不可以一直當成還按著，不然數字會停在舊的，要關窗才會好
  dialog.addEventListener('pointerdown', (e) => { if (e.isPrimary) down.clear(); down.add(e.pointerId); pressing = true; for (const type of UP) window.addEventListener(type, release); });
  /** 往下一層：返回時焦點回到按的那一顆。 @param {string} id @param {string} from */
  const go = (id, from) => {
    if (busy) return;
    stack.push({ id, state: id === 'edit' ? { draft: new Map() } : {}, from });
    draw('back', true);
  };
  const back = () => {
    if (busy) return;
    const at = top();
    if (at.state.setting) { at.state.setting = false; settle(); draw('limit'); return; }
    if (stack.length > 1) { const gone = /** @type {typeof at} */ (stack.pop()); settle(); draw(gone.from, true); return; }
    close();
  };
  x.onclick = () => { if (top().id === 'edit' || top().state.setting) back(); else if (!busy) close(); };
  bindBackdropClose(root, back);
  // Esc 是返回上一層。掛在 document 的捕獲階段：點了窗裡的字、焦點掉回 body 時，事件不經過視窗，
  // 只掛在視窗上的話會由外殼（app.js 掛在 document 的 Esc）去點 ×，子畫面就整窗關掉。存檔中照樣接走、什麼都不做
  const onEscape = (/** @type {KeyboardEvent} */ e) => {
    if (!dialog.isConnected) { document.removeEventListener('keydown', onEscape, true); return; }   // 被別的視窗接手：沒有經過上面的 close
    if (e.key !== 'Escape' || e.isComposing || e.keyCode === 229) return;
    e.preventDefault(); e.stopPropagation();
    back();
  };
  document.addEventListener('keydown', onEscape, true);

  /** 重讀的 /summary 沒有今天與本月變動，那兩樣是前端算的。今天也重看一次：視窗可能從月底開到下個月，照開窗那天算的話，下個月的數字會拿去跟上上個月比。 @param {any} fresh @returns {Summary} */
  const keep = (fresh) => {
    const today = todayStr(), month = today.slice(0, 7);
    next = null;   // 剛讀到的才是最新的
    return { ...fresh, today, change: s.change && dashboardNetWorthChange(withThisMonth(fresh.snapshots, { month, date: today, netWorth: fresh.netWorth }), month) };
  };

  /** 照順序一筆一筆存；存之前先拿最新的一份核對每一筆原本的分類，被別處改過就停下來。 */
  const commit = async () => {
    const at = top(), flow = s.overview.flow;
    if (busy || at.id !== 'edit') return;
    const changes = changeSetOf(flow, at.state.draft);
    if (!changes.length) return;
    at.state.alert = ''; at.state.busy = true;
    setBusy(true); draw('save');
    let problem = '', saved = 0, stale = false;
    try {
      const latest = await api('/summary'), now = new Map(latest.overview.flow.items.map((/** @type {any} */ item) => [item.id, item.oneOff]));
      if (latest.overview.flow.month !== flow.month || changes.some(c => now.get(c.id) !== c.from)) {
        s = keep(latest);
        problem = '帳本在這段時間有變動，已重新讀取最新的分類。請再看一次，確認後再按儲存。';
      } else {
        for (const c of changes) {
          if (!dialog.isConnected) break;   // 視窗已經不在頁面上（被關掉或被別的視窗接手）：剩下的不再送
          const reply = await api(`/transactions/${encodeURIComponent(c.id)}`, { method: 'PUT', body: { oneOff: c.to } });
          if ((reply?.oneOff === true) !== c.to) throw new Error('伺服器沒有存進去');
          saved++;
        }
      }
    } catch (e) {
      problem = `有 ${changes.length - saved} 筆沒有存成（${/** @type {any} */ (e).message}）。已保留草稿，可以再按一次儲存。`;
    }
    if (saved) {
      next = null;   // 等著換進來的那一份是存之前讀的
      onLedgerChange();
      // 有存好的就重讀：存好的那幾筆變成帳本的樣子，草稿裡只剩還沒存的。一筆都沒存成就不必讀，畫面照舊
      try { s = keep(await api('/summary')); } catch {
        stale = true;
        if (problem) problem = '無法確認儲存結果。已保留草稿，請先核對帳本再重試。';
      }
    }
    at.state.busy = false;
    setBusy(false);
    if (!dialog.isConnected || top() !== at) return;
    if (problem) { at.state.alert = problem; draw('save'); return; }
    stack.pop();
    if (settle()) stale = false;   // 視窗自己沒讀到，後面那一頁讀到了
    // 存好了卻讀不到新數字：上一層的數字還是舊的，就不說「已更新」，要他整頁重新整理（只重開視窗拿到的也是舊的那一份）
    Object.assign(top().state, { stale: stale ? changes.length : 0, saved: stale ? `已經存好 ${changes.length} 筆，但數字沒有更新，請重新整理頁面。` : savedText(changes.length) });
    draw('go-edit', true);
    say('已更新日常收支分類');
  };

  /** 照他看過的這張清單改帳本：改好回到上一個畫面看新的數字，直接開的就關窗；後面的頁面也重畫。
   * @param {string} focus 按的那一顆 @param {string} path @param {any} body @param {(reply: any) => string} done 改好了說什麼 */
  const applyList = async (focus, path, body, done) => {
    const at = top();
    at.state.alert = ''; at.state.busy = true;
    setBusy(true); draw(focus);
    let fresh = null;
    try {
      toast(done(await api(path, { method: 'POST', body })));
      onLedgerChange();
      if (stack.length > 1) fresh = await api('/summary').catch(() => null);
    } catch (e) {
      const { name, message } = /** @type {any} */ (e);   // 伺服器回的錯誤（api 丟的 Error）才說得準沒改成；連線斷掉是 TypeError，那時可能已經改好了
      at.state.alert = name === 'Error' ? `沒有改成：${message}` : `沒有收到回應，不確定改了沒有。請重新整理頁面，${focus === 'fix' ? '再看一次清單' : own.again ? '到「銀行收支」看其餘那幾筆算成哪一類；沒改到，就再改其中一筆' : '到「銀行收支」再看一次'}。`;
      if (name === 'Error') (own.reread ?? onLedgerChange)();   // 多半是別的分頁改過了：後面那一頁也還是舊的，關掉視窗要看得到現在的
    }
    at.state.busy = false;
    setBusy(false);
    if (!dialog.isConnected) return;
    if (at.state.alert) draw(focus);
    else if (!fresh) close();   // 改好了卻讀不到新數字：窗裡剩的是舊的，不留著
    else { s = keep(fresh); stack.pop(); draw(at.from, true); }
  };

  /** 圓環上點到或滑到第幾類；點在中間的洞或圓環外面回 null。 @param {HTMLElement} wheel @param {MouseEvent} e */
  const wheelIndex = (wheel, e) => {
    const box = wheel.getBoundingClientRect(), dx = (e.clientX - box.left) / box.width - .5, dy = (e.clientY - box.top) / box.height - .5, r = Math.hypot(dx, dy);
    return r >= .35 && r <= .5 ? segmentAt(String(wheel.dataset.values).split(',').map(Number), Math.atan2(dx, -dy) / (2 * Math.PI)) : null;
  };
  // 資產配置：滑到哪一類（清單那一列或圓環那一段），其他類淡掉、圓環中間換成那一類，跟總覽卡片的 pairRing 同一種效果。
  // 手指點的不算：點一下是展開明細，淡掉的效果會黏在畫面上
  let byKey = false;   // 這一次是不是鍵盤移過去的：focusout 只收鍵盤開的，滑鼠點完焦點留在那一列不算
  dialog.addEventListener('pointermove', (e) => {
    if (e.pointerType === 'touch' || !screen?.hover) return;
    byKey = false;
    const target = /** @type {HTMLElement} */ (e.target), row = /** @type {HTMLElement|null} */ (target.closest('[data-act="pick"]'));
    const wheel = /** @type {HTMLElement|null} */ (target.closest('[data-act="wheel"]'));
    hoverAt(row ? Number(row.dataset.pick) : wheel ? wheelIndex(wheel, e) : null);
  });
  dialog.addEventListener('pointerleave', () => hoverAt(null));
  // 用鍵盤移到那一列也一樣；滑鼠點的不算（點完焦點留在那一列，移開滑鼠就該恢復）
  const byKeyboard = (/** @type {Element} */ el) => { try { return el.matches(':focus-visible'); } catch { return false; } };
  dialog.addEventListener('focusin', (e) => {
    const row = /** @type {HTMLElement|null} */ (/** @type {HTMLElement} */ (e.target).closest?.('[data-act="pick"]'));
    if (row && byKeyboard(row)) { byKey = true; hoverAt(Number(row.dataset.pick)); }
  });
  dialog.addEventListener('focusout', () => { if (byKey) { byKey = false; hoverAt(null); } });

  dialog.addEventListener('click', (e) => {
    if (e.detail > 1 && /** @type {HTMLElement} */ (e.target).closest('.bk-pick')) e.preventDefault();   // 連按兩下「看清單」，第二下會落在剛畫出來的選項上：不算他選的
    const el = /** @type {HTMLElement|null} */ (/** @type {HTMLElement} */ (e.target).closest('[data-act]'));
    if (!el || !dialog.contains(el) || /** @type {HTMLButtonElement} */ (el).disabled || busy) return;
    const at = top(), { act = '', focus = '' } = el.dataset;
    const pick = (/** @type {number} */ i) => { const name = screen?.names?.[i]; at.state.pick = at.state.pick === name ? undefined : name; draw(`pick-${i}`); };
    if (act === 'back') back();
    else if (act === 'go') go(String(el.dataset.go), focus);
    else if (act === 'pick') pick(Number(el.dataset.pick));
    else if (act === 'wheel') { const i = wheelIndex(el, e); if (i !== null) pick(i); }
    else if (act === 'open') { const which = el.dataset.open === 'foreign' ? 'foreign' : 'local'; at.state[which] = !at.state[which]; draw(focus); }
    else if (act === 'year') { at.state.year = el.dataset.year === 'true'; draw(focus); say(at.state.year ? '全年合計' : '每月平均'); }
    else if (act === 'limit') { at.state.setting = !at.state.setting; settle(); draw(at.state.setting ? 'cap' : 'limit'); }
    else if (act === 'tab') { at.state.income = el.dataset.side === 'true'; at.state.page = 0; draw(focus); }
    else if (act === 'choice') { at.state.draft.set(String(el.dataset.id), el.dataset.once === 'true'); at.state.alert = ''; draw(focus); }
    else if (act === 'page') { at.state.page = Number(at.state.page || 0) + Number(el.dataset.dir); draw(focus); }
    else if (act === 'save') commit();
    else if (act === 'own-save') applyList('own-save', '/own-transfers/answer', { answers: (own.asks ?? s.ownTransfers).filter(q => at.state.picks.has(q.acct)).map(q => ({ ...q, own: at.state.picks.get(q.acct) })) },
      ({ moved, back }) => { const did = [moved && `${moved} 筆改成內轉`, back && `${back} 筆改回支出或收入`].filter(Boolean); return did.length ? `已把 ${did.join('、')}。` : '記住了，不再問。'; });
    else if (act === 'fix-months' && e.detail < 2) applyList('fix', '/snapshot/fix-months', { list: s.monthFixes }, ({ fixed }) => `已改正 ${fixed} 個月。`);   // 連按兩下「看清單」，第二下會落在剛畫出來的這一顆上；改了沒有復原，要他看過清單再按
  });
  dialog.addEventListener('input', (e) => {
    const at = /** @type {HTMLInputElement} */ (e.target);
    if (at.type !== 'range' || !screen?.live) return;
    top().state[at.name] = Number(at.value);
    applyPatch(dialog, screen.live(top().state));
  });
  // 「這是你登記的帳戶嗎？」選了一個答案：不重畫，清單捲到哪裡、焦點在哪裡都留著
  dialog.addEventListener('change', (e) => {
    const at = /** @type {HTMLInputElement} */ (e.target), save = /** @type {HTMLButtonElement|null} */ (dialog.querySelector('[data-act="own-save"]'));
    if (at.type !== 'radio' || !save) return;
    (top().state.picks ??= new Map()).set(String(at.dataset.acct), at.value === 'true');
    save.disabled = false;
  });
  dialog.addEventListener('submit', (e) => {
    e.preventDefault();
    const form = /** @type {HTMLFormElement} */ (e.target), input = /** @type {HTMLInputElement|null} */ (form.querySelector('#fd-cap'));
    if (form.dataset.act !== 'cap' || !input) return;
    const value = Number(input.value);
    if (!Number.isFinite(value) || value < 1 || value > 10 || Math.abs(value * 100 - Math.round(value * 100)) > 1e-7) { input.reportValidity?.(); return; }
    Object.assign(top().state, { cap: value, setting: false });
    settle();
    draw('limit');
    say(`試算上限已改為 ${value.toFixed(2)} 倍`);
  });
  draw('', true);
  x.focus({ preventScroll: true });
  return true;
}
