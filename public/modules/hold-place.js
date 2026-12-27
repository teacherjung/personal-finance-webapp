// @ts-check
// 背景更新完，整頁換成新的數字：先記住他停在哪一顆、哪幾格打到一半、展開了哪幾塊、表格捲到哪裡，換完再放回去；開著的視窗也一起換；好幾次畫同時在路上時，用 pageDraws 問誰算數。零依賴。
// 他沒有按任何東西，字卻不見了、鍵盤掉回頁首，會以為是網頁壞掉。

/** @param {Element} el @param {(name: string) => boolean} wanted */
const attrs = (el, wanted) => [...el.attributes].filter(({ name }) => wanted(name)).map(({ name, value }) => `${name}=${value}`);
/**
 * 重畫前後是兩個不同的元素：標籤和記號（id、data-）都一樣，就當成同一顆。沒有記號的看說明（aria-label）或連到哪裡，都沒有的認不出來，回空的。
 * 有記號就不看說明：說明裡寫著百分比的，數字一變就認不回來。可以展開的那一行自己沒有記號，看它外面那一塊的。
 * @param {Element|null} el
 */
export function markOf(el) {
  const from = el?.tagName === 'SUMMARY' ? el.parentElement : el;
  if (!el || !from) return '';
  const own = attrs(from, name => name === 'id' || name.startsWith('data-')), marks = own.length ? own : attrs(from, name => name === 'aria-label' || name === 'href');
  return marks.length ? [el.tagName, ...marks].join('\n') : '';
}

/** @param {ParentNode} root @param {string} mark @returns {any[]} */
const allMarked = (root, mark) => mark ? [...root.querySelectorAll(mark.split('\n', 1)[0])].filter(el => markOf(el) === mark) : [];
/** @param {ParentNode} root @param {string} mark @returns {any} */
export const findMarked = (root, mark) => allMarked(root, mark)[0];
/** 記號一樣的有好幾顆時（一列一列後面的連結），還要記得是第幾顆。 @param {ParentNode} root @param {Element|null} el */
const spotOf = (root, el) => { const mark = markOf(el); return { mark, nth: allMarked(root, mark).findIndex(each => each === el) }; };
/** @param {ParentNode} root @param {{ mark: string, nth: number }} spot @returns {any} 那一列不見了就是最後一顆 */
const atSpot = (root, { mark, nth }) => { const twins = allMarked(root, mark); return twins[nth] ?? twins.at(-1); };

/** 正在用注音之類的輸入法打字、還沒選好字的那一格。 @type {EventTarget|null} */
let composing = null;
/** 頁面載入時叫一次。 @param {Document} doc */
export function watchTyping(doc) {
  doc.addEventListener('compositionstart', (e) => { composing = e.target; });
  doc.addEventListener('compositionend', () => { composing = null; });
}
/** 裡面有一格的字還沒選好就等他選好：這時候換掉那一格，打到一半的注音會不見。 @param {HTMLElement} root */
export async function typedOut(root) {
  while (composing && composing === document.activeElement && root.contains(document.activeElement)) {
    const at = composing;
    await new Promise(done => at.addEventListener('compositionend', () => setTimeout(done), { once: true }));   // 晚一輪：有的瀏覽器先說選好了，字才放進去
  }
}

/** 換掉內容的前一刻叫；換完之後，叫它回傳的那一個。 @param {HTMLElement} root @returns {() => void} */
export function holdPlace(root) {
  const at = /** @type {any} */ (document.activeElement), spot = spotOf(root, root.contains(at) ? at : null);
  const caret = spot.mark && typeof at.selectionStart === 'number' ? [at.selectionStart, at.selectionEnd] : null;
  // 拉桿不算打的字：金額的範圍換了，同一個金額會落在另一格，由它自己那個畫面算
  const typed = /** @type {HTMLInputElement[]} */ ([...root.querySelectorAll('input:not([type="range"])')]).filter(el => el.value !== el.defaultValue).map(({ id, value }) => ({ id, value }));
  const folds = [...root.querySelectorAll('details')].map(el => ({ at: spotOf(root, el), open: el.open }));
  const scrolled = [...root.querySelectorAll('[class]')].filter(el => el.scrollLeft || el.scrollTop)   // 裡面自己會捲的那幾塊：照樣式名稱、第幾塊認
    .map(el => ({ name: el.className, nth: [...root.getElementsByClassName(el.className)].indexOf(el), left: el.scrollLeft, top: el.scrollTop }));
  return () => {
    for (const { id, value } of typed) {
      const el = /** @type {HTMLInputElement|null} */ (document.getElementById(id));
      if (!el) continue;
      el.value = value;
      el.dispatchEvent(new Event('input', { bubbles: true }));   // 旁邊有跟著算的（股息換算），要一起算回來
    }
    for (const { at, open } of folds) { const el = atSpot(root, at); if (el) el.open = open; }
    for (const { name, nth, left, top } of scrolled) { const el = root.getElementsByClassName(name)[nth]; if (el) Object.assign(el, { scrollLeft: left, scrollTop: top }); }
    if (document.activeElement && document.activeElement !== document.body) return;   // 等的時候他自己點了別的地方
    const same = atSpot(root, spot);
    same?.focus({ preventScroll: true });
    if (same && caret) same.setSelectionRange(...caret);
    // 數字格讀不到、也設不了游標，停在最前面的話，打到「12」接著按「3」會變成「312」：換成文字格把游標放到最後面，再換回來
    else if (same?.type === 'number') { same.type = 'text'; same.setSelectionRange(same.value.length, same.value.length); same.type = 'number'; }
  };
}

/**
 * 換整頁用：整頁捲到哪裡也放回去。換掉的那一刻可能變矮，展開、收起改回來時上面也會變高變矮，瀏覽器都會自己捲一段。
 * 只換一塊的不可以用：那一塊在他看的地方上面、又變高了，瀏覽器會自己跟著捲，寫回原來的反而會跳。 @param {HTMLElement} root @returns {() => void}
 */
export function holdPage(root) {
  const page = document.documentElement, y = page.scrollTop, back = holdPlace(root);
  return () => { back(); page.scrollTop = y; };
}

/**
 * 有幾塊的資料比頁面晚到：換完先擺舊的那一塊，新的到了再換。空著等的話頁面會先變矮，他正在看的地方就跑掉了。
 * 用法跟上面一樣：換之前叫，換完叫它回傳的。要在一次接一整排的按鈕（編輯、刪除）接好之後、把新資料填進去之前：早了，裡面記號一樣的會被接成別的；晚了，新的會填進已經拿掉的那一格。
 * @param {HTMLElement} root @param {string[]} late 認得出那幾塊的選擇器
 */
export function holdLate(root, ...late) {
  const kept = late.map(sel => root.querySelector(sel));
  return () => { for (const [i, el] of kept.entries()) if (el) root.querySelector(late[i])?.replaceWith(el); };
}

/** 只換一塊的內容，焦點停在裡面的留在原來那一顆。 @param {HTMLElement} root @param {string} html */
export function swap(root, html) { const back = holdPlace(root); root.innerHTML = html; back(); }

/**
 * 同一頁可能有好幾次畫同時在路上，回來的先後不一定：每次都編號，問得出自己還算不算數。
 * 他換頁、存好、換排序的那一次一開始，比它早的就都不算數。只是數字換新的（fresh）要等畫上去了才算：一開始就取代的話，它自己又讀不到，他剛存好的東西就不會出現，也沒有人說。
 */
export function pageDraws() {
  let begun = 0, his = 0, shown = 0;
  return (/** @type {boolean} */ fresh) => {
    const mine = ++begun;
    if (!fresh) his = mine;
    return {
      /** 畫上去之前問：還算不算數。 */
      counts: () => mine >= his && mine > shown,
      /** 換掉舊畫面的那一刻叫。回傳：他存好的那一次還沒畫上去，由這一次代替。 */
      show() { const instead = his > shown && his < mine; shown = mine; return instead; },
      /** 畫上去之後問：畫面上的還是不是這一次畫的。比頁面晚到的那幾塊照這個填：後面那一次才開始讀、或讀不到，畫面上的還是這一次。 */
      shown: () => mine === shown,
    };
  };
}

/** 現在開著、會跟著後面那一頁換數字的視窗；在哪一頁開的一起記：別頁的分法不一樣，不可以拿來換。 @type {{ hash: string, box: HTMLElement, take: (next: any) => void }|null} */
let following = null;
/** 後面那一頁換成新的數字時，視窗裡的也一起換：同一個名字不可以在卡片上是一個數字、點開又是另一個。 @param {HTMLElement} box 視窗裡的一塊，不在畫面上就不再給 @param {(next: any) => void} take */
export const followPage = (box, take) => { following = { hash: location.hash, box, take }; };
/** 那一頁每次畫好都叫。 @param {any} next 跟開窗時給的同一種 */
export const handNumbers = (next) => { if (following?.box.isConnected && following.hash === location.hash) following.take(next); };
