// @ts-check
// 背景更新完，整頁換成新的數字：先記住他停在哪一顆、哪幾格打到一半，換完再放回去。零依賴。
// 他沒有按任何東西，字卻不見了、鍵盤掉回頁首，會以為是網頁壞掉。

/** 重畫前後是兩個不同的元素：標籤、id、說明、data- 都一樣，就當成同一顆；什麼記號都沒有的認不出來，回空的。 @param {Element|null} el */
export function markOf(el) {
  const marks = [...el?.attributes ?? []].filter(({ name }) => name === 'id' || name === 'aria-label' || name.startsWith('data-')).map(({ name, value }) => `${name}=${value}`);
  return el && marks.length ? [el.tagName, ...marks].join('\n') : '';
}

/** @param {ParentNode} root @param {string} mark @returns {any[]} */
const allMarked = (root, mark) => mark ? [...root.querySelectorAll(mark.split('\n', 1)[0])].filter(el => markOf(el) === mark) : [];
/** @param {ParentNode} root @param {string} mark @returns {any} */
export const findMarked = (root, mark) => allMarked(root, mark)[0];

/** 換掉內容的前一刻叫；換完之後，叫它回傳的那一個。 @param {HTMLElement} root @returns {() => void} */
export function holdPlace(root) {
  const at = /** @type {any} */ (document.activeElement), mark = root.contains(at) ? markOf(at) : '';
  const nth = allMarked(root, mark).indexOf(at);   // 記號一樣的有好幾顆時（一列一列後面的連結），記得是第幾顆
  const caret = mark && typeof at.selectionStart === 'number' ? [at.selectionStart, at.selectionEnd] : null;
  // 拉桿不算打的字：金額的範圍換了，同一個金額會落在另一格，由它自己那個畫面算
  const typed = /** @type {HTMLInputElement[]} */ ([...root.querySelectorAll('input:not([type="range"])')]).filter(el => el.value !== el.defaultValue).map(({ id, value }) => ({ id, value }));
  return () => {
    for (const { id, value } of typed) {
      const el = /** @type {HTMLInputElement|null} */ (document.getElementById(id));
      if (!el) continue;
      el.value = value;
      el.dispatchEvent(new Event('input', { bubbles: true }));   // 旁邊有跟著算的（股息換算），要一起算回來
    }
    if (document.activeElement && document.activeElement !== document.body) return;   // 等的時候他自己點了別的地方
    const twins = allMarked(root, mark), same = twins[nth] ?? twins.at(-1);
    same?.focus({ preventScroll: true });
    if (same && caret) same.setSelectionRange(...caret);
    // 數字格讀不到、也設不了游標，停在最前面的話，打到「12」接著按「3」會變成「312」：換成文字格把游標放到最後面，再換回來
    else if (same?.type === 'number') { same.type = 'text'; same.setSelectionRange(same.value.length, same.value.length); same.type = 'number'; }
  };
}
