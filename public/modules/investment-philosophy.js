// @ts-check
// 投資組合的「投資哲學」：每個主題一則想法，更新時舊的那一版留著。只組 HTML，不打 API。

/** @typedef {{ date: string, view: string, why?: string, how?: string, goal?: string, note?: string }} Version  note＝這次為什麼改 */
/** @typedef {{ id: string, title: string, versions: Version[] }} Topic  versions 新的在前 */
/** @typedef {{ esc: (text: any) => string, icon: (name: string, size?: number) => string }} Deps */

/** 看法以外的三格；看法單獨放大。 @type {readonly (readonly ['why'|'how'|'goal', string])[]} */
const PARTS = [['why', '理由'], ['how', '做法'], ['goal', '長期目標']];
const slashed = (/** @type {string} */ date) => date.replaceAll('-', '/');

/** 跟前一版比，這一格要標什麼；沒有前一版就不標。 @param {Version|undefined} before @param {Version} now @param {'view'|'why'|'how'|'goal'} key */
function changeHtml(before, now, key) {
  if (!before || (before[key] || '') === (now[key] || '')) return '';
  return ` <i class="ph-changed">${!before[key] ? '新加' : now[key] ? '改了' : '拿掉'}</i>`;
}

/** @param {Version} version @param {Version|undefined} before 前一版；有給就標出這次動了哪幾格 @param {Deps['esc']} esc */
const partsHtml = (version, before, esc) => PARTS.filter(([key]) => version[key] || before?.[key]).map(([key, label]) =>
  `<div><dt>${label}${changeHtml(before, version, key)}</dt><dd>${version[key] ? esc(version[key]) : `<s>${esc(before?.[key])}</s>`}</dd></div>`).join('');

/**
 * 一則的指紋：主題與每一版都算進去，改任何一處就不一樣。更新時只送這個，
 * 把以前的版本整份送回去比對的話，長文存幾版就超過一般請求的 1 MB、再也存不進去。
 * 只用來發現「別的視窗改過了」，不是防偽造。
 * @param {Pick<Topic, 'title'|'versions'>} topic
 */
export function philosophyMark({ title, versions }) {
  const text = JSON.stringify([title, versions.map(version => Object.entries(version).sort())]);   // 排過序：格子的先後不算不同
  let a = 0, b = 1;
  for (let i = 0; i < text.length; i++) {
    a = Math.imul(a ^ text.charCodeAt(i), 2654435761);
    b = Math.imul(b ^ text.charCodeAt(i), 1597334677);
  }
  return [versions.length, text.length, a >>> 0, b >>> 0].join('-');
}

/** 頁面上的那一塊：最近更新的排前面，同一天的後加的在前。 @param {Topic[]} topics @param {Deps} deps @param {string} [openId] 要攤開哪一則；找不到就第一則 */
export function philosophySectionHtml(topics, { esc, icon }, openId) {
  const sorted = [...topics].reverse().sort((a, b) => b.versions[0].date.localeCompare(a.versions[0].date));
  const opened = sorted.find(({ id }) => id === openId) ?? sorted[0];
  const rows = sorted.map(({ id, title, versions: [now, ...old] }) => `<details class="ph-topic" data-ph="${esc(id)}"${id === opened.id ? ' open' : ''}>
      <summary>${icon('chevron-right', 17)}<b>${esc(title)}</b><time>${esc(slashed(now.date))}</time><span class="ph-say"><img src="assets/guide-return-positive.webp" alt=""><span class="ph-view">${esc(now.view)}</span></span></summary>
      <dl class="ph-parts">${partsHtml(now, undefined, esc)}</dl>
      <div class="ph-actions"><button type="button" class="btn-ghost" data-ph-edit="${esc(id)}">${icon('edit', 15)}更新想法</button>${old.length ? `<button type="button" class="rb-side" data-ph-old="${esc(id)}">${icon('history', 16)}以前的想法 ${old.length} 則</button>` : ''}<button type="button" class="btn-icon danger" data-ph-del="${esc(id)}" title="刪除這一則" aria-label="刪除「${esc(title)}」">${icon('trash', 15)}</button></div>
    </details>`).join('');
  return `<section class="chart-card ph">
      <div class="rb-h">${icon('bulb', 20)}<h3>投資哲學</h3>${topics.length ? `<span class="rb-count">${topics.length} 則</span>` : ''}<button type="button" class="btn-ghost ph-add" data-ph-add>${icon('plus', 15)}新增想法</button></div>
      ${rows || '<p class="rb-quiet">把你對市場的看法寫下來，以後回頭看自己當時怎麼想。</p>'}
    </section>`;
}

/** 「以前的想法」視窗：由新到舊，標出每一次改了哪幾格。 @param {Topic} topic @param {Deps} deps */
export function philosophyHistoryHtml({ versions }, { esc }) {
  return `<ol class="ph-history">${versions.map((version, i) => {
    const before = versions[i + 1], tag = i ? '' : '<span class="rb-pill warn">現在的想法</span>';
    return `<li${i ? '' : ' class="now"'}><p class="ph-when"><time>${esc(slashed(version.date))}</time>${tag}</p>
        ${version.note ? `<p class="ph-note">為什麼改：${esc(version.note)}</p>` : ''}
        <p class="ph-view">${esc(version.view)}${changeHtml(before, version, 'view')}</p>
        <dl class="ph-parts">${partsHtml(version, before, esc)}</dl></li>`;
  }).join('')}</ol>`;
}

/** 新增或更新的視窗。 @param {Topic|null} topic @param {string} today @param {Deps} deps */
export function philosophyFormHtml(topic, today, { esc, icon }) {
  const now = topic?.versions[0];
  const area = (/** @type {string} */ key, /** @type {string} */ label, /** @type {string} */ hint, /** @type {string|undefined} */ value, rows = 2) =>
    `<label class="ph-field"><b>${label}</b><textarea name="${key}" rows="${rows}" placeholder="${hint}"${key === 'view' ? ' required' : ''}>${esc(value || '')}</textarea></label>`;
  return `<form class="ph-form">
      <div class="ph-top"><label class="ph-field"><b>主題</b><input name="title" value="${esc(topic?.title || '')}" placeholder="例如：美國股市" required></label>
        <label class="ph-field"><b>日期</b><input name="date" type="date" value="${esc(today)}" required></label></div>
      ${area('view', '看法', '一句話：你怎麼看？', now?.view)}
      ${area('why', '理由', '為什麼這樣想？', now?.why)}
      <div class="ph-two">${area('how', '做法', '所以你打算怎麼做？', now?.how)}${area('goal', '長期目標', '例如：10 年內佔比多少', now?.goal)}</div>
      ${topic ? `${area('note', '這次為什麼改', '可以不寫；以後回頭看會很有用', '', 1)}
      <p class="rb-foot">${icon('history', 18)}<span>存成新的想法後，${esc(slashed(now?.date || ''))} 那一版會留在「以前的想法」。</span></p>` : ''}
      <div class="ph-foot">${topic ? '<button type="button" class="btn-ghost" data-ph-fix>只改錯字，不留舊版</button>' : ''}<button type="submit" class="btn">${topic ? '存成新的想法' : '儲存'}</button></div>
    </form>`;
}
