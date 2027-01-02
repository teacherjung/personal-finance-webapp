// 總覽定案的樣式（字體、顏色、積木）給其他分頁照著用：名字對得上、值只寫一份。
// 守不到：畫面好不好看、別的分頁有沒有照著用；變數在那個位置讀不讀得到（例如 --u 只在 .ov-board 裡面有）；
// 可支應生活視窗自己的月數格（.oi-months、.oi-cap）跟資產類別同色，意思不同，各寫各的。
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import * as theme from '../public/modules/theme.js';
import * as cards from '../public/modules/overview-cards.js';
import { trendsHtml } from '../public/modules/overview-trends.js';
import { wrapSelects } from '../public/modules/select-arrow.js';
import { JSDOM } from 'jsdom';

const read = name => readFileSync(new URL(`../${name}`, import.meta.url), 'utf8');
const noComment = text => text.replace(/\/\*[\s\S]*?\*\//g, '');
const styles = read('public/styles.css'), overview = noComment(read('public/overview.css'));
const names = (text, re) => new Set([...text.matchAll(re)].map(m => m[1]));
const root = names(noComment(styles).match(/:root \{([^}]*)\}/)?.[1] ?? '', /(--[a-z0-9-]+)\s*:/g);
const shared = [...noComment('/*' + (styles.split('總覽定案的樣式')[1] ?? '').split('}')[0]).matchAll(/(--[a-z0-9-]+)\s*:\s*([^;]+);/g)].map(m => [m[1], m[2]]);
const guide = read('docs/ui-conventions.md').split('### 照總覽更新其他分頁')[1]?.split(/\n#{1,3} /)[0] ?? '';

test('總覽的樣式檔（overview.css）讀的變數都有人定義：名字打錯，瀏覽器不會報錯，顏色或字體會靜靜消失', () => {
  const defined = new Set([...root, ...names(overview, /(--[a-z0-9-]+):/g), ...['overview-cards.js', 'monthly-review-card.js', 'assets.js', 'assets-cards.js', 'cashflow.js'].flatMap(file => [...names(read(`public/modules/${file}`), /style="(--[a-z0-9-]+):/g)])]);
  const used = names(overview, /var\((--[a-z0-9-]+)\)/g);
  assert.ok(used.size > 20, '沒有抓到總覽用的變數，這一題等於沒比');
  assert.deepEqual([...used].filter(name => !defined.has(name)), [], '這些變數沒有定義：去 public/styles.css 的 :root 補，或改對名字');
});

test('public/styles.css 自己讀的變數也都有人定義：沒有定義的灰字會靜靜照外層的深色字顯示', () => {
  const text = noComment(styles);
  const inline = readdirSync(new URL('../public/modules/', import.meta.url)).filter(file => file.endsWith('.js')).flatMap(file => [...names(read(`public/modules/${file}`), /[";\s](--[a-z0-9-]+):/g)]);
  const defined = new Set([...names(text, /(--[a-z0-9-]+)\s*:/g), ...inline]), used = names(text, /var\((--[a-z0-9-]+)\)/g);
  assert.ok(used.size > 20, '沒有抓到變數，這一題等於沒比');
  assert.deepEqual([...used].filter(name => !defined.has(name)), []);
});

test('共用的值只寫一份：總覽的樣式檔、卡片與走勢圖的程式都讀共用的，不另外手寫；數字的圓體有宣告', () => {
  assert.ok(shared.length > 10, '在 public/styles.css 找不到「總覽定案的樣式」那一組');
  const copies = shared.flatMap(([name, value]) => [value, ...(value.match(/#[0-9a-f]{6}/gi) ?? [])].filter(v => overview.toLowerCase().includes(v.toLowerCase())).map(v => `${v} 要改讀 ${name}`));
  assert.deepEqual(copies, []);
  const round = /@font-face \{[^}]*font-family:\s*"ov-round"/g;
  assert.equal(noComment(styles).match(round)?.length, 1, '數字的圓體要在 public/styles.css 宣告一次，少了會靜靜換成別的字體');
  assert.match(shared.find(([name]) => name === '--num')?.[1] ?? '', /^"ov-round"/, '--num 要先用圓體');
  assert.doesNotMatch(overview, /@font-face/, '圓體不要在總覽再宣告一次');
  assert.equal(cards.CLASSES, theme.ASSET_CLASSES, '資產類別的順序與顏色要讀 public/modules/theme.js');
  const fills = [...theme.ASSET_CLASSES.map(([, color]) => color), theme.FILL_GOOD, theme.FILL_BAD, theme.TRACK, theme.GRID, theme.LINE_NET], code = (read('public/modules/overview-cards.js') + read('public/modules/overview-trends.js')).toLowerCase();
  assert.deepEqual(fills.filter(color => code.includes(color.toLowerCase())), [], '這些圖色要從 public/modules/theme.js 讀');
});

test('「照總覽更新其他分頁」那一節：共用的每一個都寫了用在哪，寫到的名字都真的有', () => {
  assert.ok(guide, 'docs/ui-conventions.md 找不到那一節');
  const told = names(guide, /`(--[a-z0-9-]+)`/g);
  assert.deepEqual(shared.map(([name]) => name).filter(name => !told.has(name)), [], '這些有定義、沒寫用在哪');
  assert.deepEqual([...told].filter(name => !root.has(name)), [], '這些寫了、public/styles.css 沒有');
  const classes = [...names(guide, /`\.((?:ov|oi)[a-z-]*)`/g)], made = [...names(guide, /`([a-z]+)\(\)`/g)].filter(name => name !== 'max'), colors = [...names(guide, /`([A-Z_]{4,})`/g)];
  assert.ok(classes.length > 8 && made.length > 4 && colors.length > 3, '沒有抓到那一節寫的積木或圖色，這一題等於沒比');
  assert.deepEqual(classes.filter(name => !new RegExp(`\\.${name}[ ,.:{>]`).test(overview)), [], '這些積木 public/overview.css 沒有');
  assert.deepEqual(made.filter(name => typeof cards[name] !== 'function'), [], '這些函式 public/modules/overview-cards.js 沒有');
  assert.deepEqual(colors.filter(name => !Object.hasOwn(theme, name)), [], '這些圖色 public/modules/theme.js 沒有');
});

// 刻意不讀 --ctl-* 的控制項高度：每一條都要說得出為什麼；新寫的請改讀變數，不要加進來
const KEEP_HEIGHT = [
  'overview.css｜.as-main .as-legend button｜height: 34px',   // 資產配置頁圓環旁的圖例，不是按鈕格式裡的那三種
  'overview-dialogs.css｜.fd :is(.fd-jump,.fd-confirm,.fd-text,.fd-changebuttons button,.fd-switch button,.fd-paging button,.fd-slider input)｜min-height:44px',   // 說明視窗在觸控螢幕上的點擊目標（參考包 finance-dialogs 的規格），不是按鈕格式裡的那三種
  'styles.css｜.cashflow-period-selects .cashflow-select select｜height: 43px',   // 銀行收支與信用卡費頁的年月選單在 821–900px 的大小（C32）；電腦版另一條改成 --ctl-lg
  'styles.css｜.icon-btn｜height: 38px',   // 900px 以下原本的大小（C32）；電腦版由按鈕格式那段的 .icon-btn 改成 --ctl-lg
  'styles.css｜.sidebar-foot .btn-ghost｜height: 40px',   // 側欄有自己的一把尺
  'styles.css｜.portfolio-holdings-workspace .portfolio-holdings-table .row-actions button｜height: 30px',   // 900px 以下的緊湊列；電腦版由 .btn-sm 的最低高度撐到 --ctl-sm
];

// 選擇器只在括號外的逗號斷開：:where(main, .modal-bg) 裡的逗號不算
function splitSelectors(text) {
  const out = [];
  let depth = 0, cur = '';
  for (const ch of text) {
    if (ch === '(') depth += 1;
    if (ch === ')') depth -= 1;
    if (ch === ',' && depth === 0) { out.push(cur.trim()); cur = ''; } else cur += ch;
  }
  out.push(cur.trim());
  return out.filter(Boolean);
}
// 一段 CSS 拆成規則：每條是選擇器清單加上「屬性 → 值」（屬性名是樣式檔裡的字，不是使用者打的字）
function rulesOf(text) {
  return [...noComment(text).matchAll(/([^{}]+)\{([^{}]*)\}/g)].map(([, selector, body]) => ({
    selectors: splitSelectors(selector.trim()),
    decls: new Map(body.split(';').map(d => d.trim()).filter(Boolean).map(d => [d.slice(0, d.indexOf(':')).trim(), d.slice(d.indexOf(':') + 1).trim()])),
  }));
}
// 每個 @media 的條件與內容，照大括號配對取，不靠字串切（切法會一路讀進下一個區塊）
function mediaBlocks(text) {
  const css = noComment(text), blocks = [];
  for (let at = css.indexOf('@media'); at >= 0; at = css.indexOf('@media', at + 1)) {
    const open = css.indexOf('{', at);
    let depth = 0;
    for (let i = open; i < css.length; i += 1) {
      if (css[i] === '{') depth += 1;
      else if (css[i] === '}' && (depth -= 1) === 0) { blocks.push({ at, end: i + 1, query: css.slice(at, open).trim(), body: css.slice(open + 1, i) }); break; }
    }
  }
  return blocks;
}
// 只認寬度條件；列印、指標、動畫偏好這類一律當不成立
const mediaMatches = (query, width) => {
  const conds = [...query.matchAll(/\((min|max)-width:\s*(\d+)px\)/g)];
  if (!conds.length || /print|hover|pointer|prefers|orientation|height/.test(query)) return false;
  return conds.every(([, kind, px]) => (kind === 'min' ? width >= Number(px) : width <= Number(px)));
};
// 某個寬度下真的會套的規則，照檔案裡的先後排好
function rulesAt(text, width) {
  const css = noComment(text), out = [];
  let pos = 0;
  for (const b of mediaBlocks(text)) {
    out.push(...rulesOf(css.slice(pos, b.at)));
    if (mediaMatches(b.query, width)) out.push(...rulesOf(b.body));
    pos = b.end;
  }
  return [...out, ...rulesOf(css.slice(pos))];
}
const compare = (x, y) => x[0] - y[0] || x[1] - y[1] || x[2] - y[2];
// 選擇器的權重（id, class／屬性／偽類, 元素）：:where() 算 0，:is()／:not()／:has() 取裡面最重的一個
function specificity(selector) {
  const sum = [0, 0, 0];
  let rest = '';
  for (let i = 0; i < selector.length; i += 1) {
    const fn = selector.slice(i).match(/^:(where|is|not|has)\(/);
    if (!fn) { rest += selector[i]; continue; }
    let depth = 0, j = i + fn[0].length - 1;
    for (; j < selector.length; j += 1) { if (selector[j] === '(') depth += 1; else if (selector[j] === ')' && (depth -= 1) === 0) break; }
    if (fn[1] !== 'where') {
      const inner = splitSelectors(selector.slice(i + fn[0].length, j)).map(specificity).reduce((m, x) => (compare(x, m) > 0 ? x : m), [0, 0, 0]);
      inner.forEach((n, k) => { sum[k] += n; });
    }
    rest += ' ';
    i = j;
  }
  const count = (re, k) => { rest = rest.replace(re, () => { sum[k] += 1; return ' '; }); };
  count(/\[[^\]]*\]/g, 1);
  count(/::[\w-]+/g, 2);
  count(/#[\w-]+/g, 0);
  count(/\.[\w-]+/g, 1);
  count(/:[\w-]+(\([^)]*\))?/g, 1);
  count(/(^|[\s>+~])[a-zA-Z][\w-]*/g, 2);
  return sum;
}
const safeMatches = (el, selector) => { try { return el.matches(selector); } catch { return false; } };
// 空白斷開，但括號裡的不斷（max(13px, calc(…)) 算一個）
function tokens(value) {
  const out = [];
  let depth = 0, cur = '';
  for (const ch of value.trim()) {
    if (ch === '(') depth += 1;
    if (ch === ')') depth -= 1;
    if (/\s/.test(ch) && depth === 0) { if (cur) out.push(cur); cur = ''; } else cur += ch;
  }
  if (cur) out.push(cur);
  return out;
}
const CSS_WIDE = /^(inherit|initial|unset|revert)$/;
// 四邊一起寫的縮寫，拿其中一邊：兩個值是上下、左右，三個值是上、左右、下
const sideOf = (value, side) => { if (CSS_WIDE.test(value)) return value; const [top, right = top, bottom = top, left = right] = tokens(value); return { top, right, bottom, left }[side]; };
// 縮寫要拆開來看：padding: 0 14px 會改到 padding-left，font: … 會改到 font-size；同一條裡後寫的蓋前寫的
function sourcesFor(prop) {
  const [, box, side] = prop.match(/^(padding|margin)-(top|right|bottom|left)$/) ?? [];
  if (side) {
    const inline = value => { if (CSS_WIDE.test(value)) return value; const [start, end = start] = tokens(value); return side === 'left' ? start : side === 'right' ? end : undefined; };
    return [[prop, value => value], [box, value => sideOf(value, side)], [`${box}-inline`, inline]];
  }
  // background 縮寫會把沒寫到的分項重設：圖拿縮寫裡的 url()／漸層，沒有就是 none；其他分項不細拆，標出來讓比對看得到。
  // background-position 縮寫同時蓋掉 -x 與 -y
  if (/^background-(image|position|position-x|position-y|size|repeat|origin)$/.test(prop)) {
    const fromShorthand = value => (CSS_WIDE.test(value) ? value : prop === 'background-image'
      ? tokens(value).find(t => /^(url|(repeating-)?(linear|radial|conic)-gradient)\(/.test(t)) ?? 'none'
      : '（被 background 縮寫重設）');
    const axis = /-[xy]$/.test(prop) ? [['background-position', value => (CSS_WIDE.test(value) ? value : '（被 background-position 縮寫蓋過）')]] : [];
    return [[prop, value => value], ['background', fromShorthand], ...axis];
  }
  if (prop === 'font-size') {
    const fromFont = value => (CSS_WIDE.test(value) ? value : tokens(value).map(t => t.split('/')[0]).find(t => /^(\d*\.?\d+(px|em|rem|%|pt)|(x{0,2}-)?(small|large)|medium|larger|smaller|(calc|max|min|clamp)\(.*\))$/.test(t)));
    return [[prop, value => value], ['font', fromFont]];
  }
  // 某一邊邊線的顏色：border-color、border-top、border 都寫得到；縮寫裡除了粗細與樣式，剩下的就是顏色
  const edge = prop.match(/^border-(top|right|bottom|left)-color$/)?.[1];
  if (edge) {
    const notColor = /^(\d*\.?\d+\w*|thin|medium|thick|none|hidden|solid|dashed|dotted|double|groove|ridge|inset|outset|(calc|max|min|clamp)\(.*\))$/;
    const fromBorder = value => (CSS_WIDE.test(value) ? value : tokens(value).find(t => !notColor.test(t)) ?? '（沒寫顏色）');
    return [[prop, value => value], ['border-color', value => sideOf(value, edge)], [`border-${edge}`, fromBorder], ['border', fromBorder]];
  }
  return [[prop, value => value]];
}
// 照瀏覽器的規矩挑出贏的那一條：!important 先、權重高的先、一樣重時後寫的贏
function resolve(el, prop, rules) {
  const sources = new Map(sourcesFor(prop));
  let best = null;
  for (const rule of rules) {
    const hits = rule.selectors.filter(sel => safeMatches(el, sel));
    if (!hits.length) continue;
    const spec = hits.map(specificity).reduce((m, x) => (compare(x, m) > 0 ? x : m));
    for (const [name, raw] of rule.decls) {
      if (!sources.has(name)) continue;
      const important = /!important$/.test(raw), value = sources.get(name)(raw.replace(/\s*!important$/, ''));
      if (value === undefined) continue;
      if (!best || important > best.important || (important === best.important && compare(spec, best.spec) >= 0)) best = { spec, important, value };
    }
  }
  return best?.value ?? '（沒套）';
}
// 頁面用到的兩張樣式表（index.html 先載 styles.css、再載 overview.css），在某個寬度下會套的全部規則
const pageRules = width => [...rulesAt(styles, width), ...rulesAt(read('public/overview.css'), width)];
// 代表元素：照各頁真正的標記排，讓頁面自己的規則有機會蓋過共用格式
const sampleDoc = () => new JSDOM(`<main>
  <div class="page-head as-head"><div class="page-actions"><button id="asHead" class="btn-ghost">設定目標</button></div></div>
  <button id="btn" class="btn">新增持股</button><button id="ghost" class="btn-ghost">匯入紀錄</button>
  <button id="sm" class="btn-link btn-sm">編輯</button><button id="ghostSm" class="btn-ghost btn-sm">更新</button>
  <button id="iconGhost" class="btn-ghost icon-btn">i</button><button id="iconOnly" class="icon-btn">i</button>
  <button id="eq" class="btn btn-eq">記一筆</button><button id="upload" class="btn btn-upload">上傳</button>
  <button id="plain">x</button><select id="sel"></select><select id="multi" multiple></select>
  <input id="bare"><input id="check" type="checkbox"><input id="file" type="file">
  ${['text', 'search', 'number', 'date', 'month', 'email', 'password', 'url', 'tel'].map(type => `<input id="t-${type}" type="${type}">`).join('')}
  <div class="page-head"><select id="headSel"></select></div>
  <div class="cashflow-period-selects"><div class="cashflow-select"><select id="cardPick"></select></div></div>
  <div class="ph-head"><button id="phAdd" class="btn-ghost ph-add">新增想法</button></div>
  <div class="ph-actions"><button id="phEdit" class="btn-ghost">更新想法</button></div>
  <div class="ov-trend"><select id="ovTrend"></select></div><div class="ov-rv"><select id="ovRv"></select></div>
  <p class="ov-guide-foot"><a id="rbGo" class="btn-ghost rb-go">查看帳單</a></p>
  <div class="as-tools"><label>這次投入<input id="asCash" type="number"></label></div>
</main>
<div class="modal-bg"><button id="modalBtn" class="btn">儲存</button><input id="modalInput" type="text">
  <input id="catName" class="cat-name"><span class="sub-chip"><input id="subName" class="sub-name"></span>
  <div class="rule-row"><input id="ruleInput"><select id="ruleSel"></select></div></div>
<aside class="sidebar"><button id="sideBtn" class="btn-ghost">記錄本月快照</button></aside>`).window.document;
const lookup = (doc, rules, want) => [
  want.map(([sel, prop]) => `${sel} ${prop}: ${resolve(doc.querySelector(sel), prop, rules)}`),
  want.map(([sel, prop, value]) => `${sel} ${prop}: ${value}`),
];

test('按鈕與欄位的固定格式：三級高度寫在 :root、電腦版套到全站的按鈕與欄位，頁面自己的寫法仍然算數', () => {
  const css = noComment(styles);
  const rootBody = css.match(/:root \{([^}]*)\}/)?.[1] ?? '';
  for (const [name, px] of [['--ctl-lg', 40], ['--ctl-md', 38], ['--ctl-sm', 32]]) assert.match(rootBody, new RegExp(`${name}: ${px}px;`), `${name} 要寫在 :root`);

  // 格式那段：從它的標題註解之後的第一個 @media 開始，取到配對的大括號為止
  const from = styles.indexOf('/* 按鈕與欄位的固定高度（電腦版）');
  assert.ok(from >= 0, 'styles.css 要有「按鈕與欄位的固定高度（電腦版）」那段');
  assert.equal(mediaBlocks(styles.slice(from))[0]?.query, '@media (min-width: 901px)', '固定格式只在電腦版生效；900px 以下維持原樣（C32）');

  // 1440 寬時，兩張樣式表一起照瀏覽器的規矩疊，看每個代表元素最後拿到什麼
  const [got, want] = lookup(sampleDoc(), pageRules(1440), [
    ['html', '--ctl-lg', '42px'],
    ['#btn', 'min-height', 'var(--ctl-lg)'], ['#btn', 'padding-left', '14px'], ['#btn', 'padding-right', '14px'], ['#btn', 'font-size', '15px'],
    ['#ghost', 'min-height', 'var(--ctl-lg)'], ['#modalBtn', 'min-height', 'var(--ctl-lg)'], ['#asHead', 'font-size', '15px'],
    ['#sm', 'min-height', 'var(--ctl-sm)'], ['#ghostSm', 'min-height', 'var(--ctl-sm)'],
    // 只有圖示的按鈕要正方形，不能靠同時掛 .btn-ghost 才撐高
    ['#iconGhost', 'width', 'var(--ctl-lg)'], ['#iconGhost', 'height', 'var(--ctl-lg)'], ['#iconOnly', 'height', 'var(--ctl-lg)'], ['#iconOnly', 'padding-left', '0'], ['#iconOnly', 'padding-right', '0'],
    // 頁面定了寬度的兩種，左右再留白會把字擠成兩行
    ['#eq', 'padding-left', '0'], ['#eq', 'padding-right', '0'], ['#upload', 'padding-left', '0'], ['#upload', 'padding-right', '0'], ['#upload', 'min-height', 'var(--ctl-lg)'],
    ['#sel', 'min-height', 'var(--ctl-md)'], ['#bare', 'min-height', 'var(--ctl-md)'], ['#modalInput', 'min-height', 'var(--ctl-md)'],
    ...['text', 'search', 'number', 'date', 'month', 'email', 'password', 'url', 'tel'].map(type => [`#t-${type}`, 'min-height', 'var(--ctl-md)']),
    ['#headSel', 'min-height', 'var(--ctl-lg)'], ['#cardPick', 'height', 'var(--ctl-lg)'],
    // 頁面自己同樣權重的寫法寫在後面，要蓋得過共用格式：投資哲學那一區兩顆鈕同字級
    ['#phAdd', 'font-size', '13px'], ['#phEdit', 'font-size', '13px'],
    // 卡片與清單裡的小東西不吃最低高度
    ['#ovRv', 'min-height', '0'], ['#rbGo', 'min-height', '0'], ['#asCash', 'min-height', '0'],
    ['#catName', 'min-height', '0'], ['#subName', 'min-height', '0'], ['#ruleInput', 'min-height', '0'], ['#ruleSel', 'min-height', '0'],
    ['#plain', 'min-height', '（沒套）'], ['#multi', 'min-height', '（沒套）'], ['#check', 'min-height', '（沒套）'],
    ['#file', 'min-height', '（沒套）'], ['#sideBtn', 'min-height', '（沒套）'],   // 側欄有自己的一把尺
  ]);
  assert.deepEqual(got, want, '電腦版每一種控制項拿到的大小');

  // 按鈕類選擇器（寫明 button、btn、input、select、.chip 的，加上總覽跳窗自己命名的動作鈕與試算上限欄）不另外寫死 30–44px 的高度；
  // 其他元件自己命名的按鈕不在這個掃描裡
  const hard = [];
  for (const file of readdirSync(new URL('../public/', import.meta.url)).filter(name => name.endsWith('.css'))) {
    for (const [, selector, body] of noComment(read(`public/${file}`)).matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
      if (!/button|btn|input|select|\.chip|\.fd-(?:jump|text|confirm)\b|#fd-cap\b/.test(selector)) continue;   // btn 不加點：.icon-btn 這種也算
      for (const [decl, px] of body.matchAll(/(?<![\w-])(?:min-)?height:\s*(\d+(?:\.\d+)?)px/g)) {
        if (Number(px) >= 30 && Number(px) <= 44) hard.push(`${file}｜${selector.trim().replace(/\s+/g, ' ')}｜${decl}`);
      }
    }
  }
  assert.ok(hard.length >= KEEP_HEIGHT.length, '掃描沒有抓到已知的例外，這一題等於沒比');
  assert.deepEqual(hard.sort(), [...KEEP_HEIGHT].sort(), '這些控制項把高度寫成數字：改讀 var(--ctl-lg／md／sm)，真的要例外就寫進 KEEP_HEIGHT 並說明為什麼');

  assert.match(guide, /\*\*按鈕與欄位的固定格式\*\*/, 'docs/ui-conventions.md 要寫怎麼用');
  for (const name of ['--ctl-lg', '--ctl-md', '--ctl-sm']) assert.ok(guide.includes(`\`${name}\``), `${name} 要寫在「按鈕與欄位的固定格式」`);
});

test('按鈕與欄位的固定格式：900px 以下維持各頁原本的大小（C32），電腦版才換', () => {
  const doc = sampleDoc();
  for (const width of [860, 390]) {
    const [got, want] = lookup(doc, pageRules(width), [
      ['html', '--ctl-lg', '40px'],
      ['#asHead', 'font-size', '14.5px'],   // 資產配置頁頁首按鈕保留原本的字級，不退回共用 button 的 13px
      ['#btn', 'padding-left', '16px'], ['#btn', 'min-height', '（沒套）'], ['#sel', 'min-height', '（沒套）'],
      ['#ovTrend', 'min-height', '（沒套）'], ['#ovRv', 'min-height', '（沒套）'], ['#rbGo', 'min-height', '（沒套）'], ['#asCash', 'min-height', '（沒套）'],
      ['#catName', 'min-height', '（沒套）'], ['#subName', 'min-height', '（沒套）'], ['#ruleInput', 'min-height', '（沒套）'],
    ]);
    assert.deepEqual(got, want, `${width}px 寬時的大小`);
  }
  assert.equal(resolve(doc.querySelector('#cardPick'), 'height', pageRules(860)), '43px', '銀行收支與信用卡費頁的年月選單在 821–900px 保留原本的 43');
});

test('樣式解析器：縮寫寫在權重高的那條時，分項跟著縮寫走', () => {
  const doc = new JSDOM('<div class="a b"><i id="x"></i></div>').window.document, el = doc.querySelector('.a');
  const rules = rulesOf('.a { background-image: url(x.svg); margin-right: 6px } .a.b { background: none; margin: 0 4px }');
  assert.equal(resolve(el, 'background-image', rules), 'none', 'background: none 把圖拿掉');
  assert.equal(resolve(el, 'background-position', rules), '（被 background 縮寫重設）');
  assert.equal(resolve(el, 'background-position-x', rulesOf('.a.b { background-position: 0 0 } .a { background-position-x: right 3px }')), '（被 background-position 縮寫蓋過）');
  assert.equal(resolve(el, 'margin-right', rules), '4px', 'margin: 0 4px 的右邊是 4px');
  assert.equal(resolve(el, 'margin-right', rulesOf('.a.b { margin-inline: 2px 8px } .a { margin-right: 6px }')), '8px', 'margin-inline 的第二個值是右邊');
  const edges = css => ['top', 'right', 'bottom', 'left'].map(side => resolve(el, `border-${side}-color`, rulesOf(css)));
  assert.deepEqual(edges('.a.b { border: calc(2 * var(--u)) solid var(--x) } .a { border-top-color: red }'), Array(4).fill('var(--x)'), '縮寫裡的顏色');
  assert.deepEqual(edges('.a { border: 2px solid red; border-color: red blue; border-top: 1px solid green }'), ['green', 'blue', 'red', 'blue'], 'border-color 的第二個值是左右；後寫的那一邊贏');
  assert.deepEqual(edges('.a { border: 2px solid red } .a.b { border: none }'), Array(4).fill('（沒寫顏色）'), '邊線拿掉了，不算還有顏色');
});

test('使用說明書的「帶我去…」：圍住東西的那一圈是錢幣橘，旁邊的說明框是黑色；整理全站邊線的時候不要一起改掉', () => {
  const doc = new JSDOM('<div class="mn-spot"><i></i><div class="mn-tip" role="dialog" aria-modal="true"></div></div>').window.document;   // 照 public/modules/spotlight.js 的樣子；守不到：那裡直接寫在元素上的樣式
  const sheets = [...read('public/index.html').matchAll(/<link rel="stylesheet" href="([^"]+)"/g)].map(([, name]) => read(`public/${name}`));   // 照載入的先後：寫在別支、寫得比較重的，也會蓋過來
  for (const width of [1440, 800]) {
    const rules = sheets.flatMap(text => rulesAt(text, width));
    const edges = sel => [...new Set(['top', 'right', 'bottom', 'left'].map(side => resolve(doc.querySelector(sel), `border-${side}-color`, rules)))];
    assert.deepEqual([edges('.mn-spot > i'), edges('.mn-tip')], [['var(--accent)'], ['var(--frame)']], `視窗寬 ${width}`);
  }
});

// 銀行收支頁的標記：照 public/modules/cashflow.js 的樣子挑會被共用 button .ic 影響的幾種；#icBtn 是有字的對照組
const cashflowDoc = () => new JSDOM(`<main>
  <div class="cf-title"><div class="cf-month"><button class="cf-step"><svg class="ic" id="icStep"></svg></button><span class="sel" id="monthSel"><select id="monthPick"></select><span class="sel-arrow" id="monthArrow"><svg class="ic" id="icMonth"></svg></span></span></div></div>
  <div class="page-actions"><button class="cf-quiet"><svg class="ic" id="icQuiet"></svg>匯入紀錄</button><button class="btn"><svg class="ic" id="icBtn"></svg>記一筆</button></div>
  <div class="cf-sum">
    <h2 class="ov-lab">日常淨現金流<button class="cf-info"><svg class="ic" id="icInfo"></svg></button></h2>
    <button class="cf-bar income"><span class="cf-dot"><svg class="ic" id="icDot"></svg></span><b>收入</b></button>
    <div class="cf-sum-foot"><button class="cf-cell"><b>內轉</b><svg class="ic" id="icCell"></svg></button></div>
  </div>
  <div class="cf-filters"><span class="sel" id="scopeSel"><select id="cfScope"></select><span class="sel-arrow" id="scopeArrow"><svg class="ic" id="icScope"></svg></span></span></div>
  <table class="cf-table"><tbody><tr><td class="cf-act"><button class="cf-more"><svg class="ic" id="icMore"></svg></button></td></tr></tbody></table>
  <div class="cf-pager"><nav><button data-page="0"><svg class="ic" id="icPager"></svg></button></nav></div>
  <div class="cashflow-select"><select id="wrapped"></select><span class="cashflow-select-arrow" id="wrapArrow"><svg class="ic" id="icWrap"></svg></span></div>
  <div class="cashflow-period-selects" id="period"><div class="cashflow-select"><select id="periodSel"></select><span class="cashflow-select-arrow" id="periodArrow"></span></div></div>
  <div class="ov-trend"><span class="sel"><select id="trendPick"></select><span class="sel-arrow"></span></span></div>
  <div class="ov-rv-top"><div><span class="sel" id="labSel"><select class="ov-lab" id="labPick"></select><span class="sel-arrow"></span></span></div></div>
  <div class="rule-row"><input><span class="sel" id="ruleSel"><select id="rulePick"></select><span class="sel-arrow"></span></span></div>
</main>`).window.document;
const px = value => Number(String(value).match(/^(-?\d*\.?\d+)px$/)?.[1] ?? NaN);

test('銀行收支頁只有圖示的按鈕：電腦版圖示右邊不留空、置中，有字的按鈕照舊留 6；900px 以下照舊（C32）', () => {
  const doc = cashflowDoc(), icons = ['#icStep', '#icInfo', '#icDot', '#icMore', '#icPager', '#icCell', '#icQuiet'];
  const [got, want] = lookup(doc, pageRules(1440), [...icons.map(sel => [sel, 'margin-right', '0']), ['#icBtn', 'margin-right', '6px']]);
  assert.deepEqual(got, want, '1440 寬時圖示的右邊距');
  for (const width of [860, 390]) {
    const [was, keep] = lookup(doc, pageRules(width), [...icons, '#icBtn'].map(sel => [sel, 'margin-right', '6px']));
    assert.deepEqual(was, keep, `${width}px 寬時照舊`);
  }
  // 範例標記要跟頁面一樣：這幾種在 cashflow.js 裡，圖示是按鈕（或圓圈）裡的最後一樣東西，「匯入紀錄」是圖示在前、字在後
  const js = read('public/modules/cashflow.js');
  for (const re of [
    /class="cf-step"[^\n]*?>\$\{icon\(ic, \d+\)\}<\/button>/, /class="cf-info"[^\n]*?>\$\{icon\('info', \d+\)\}<\/button>/,
    /<span class="cf-dot">\$\{icon\(ic, \d+\)\}<\/span>/, /class="cf-more"[^\n]*?>\$\{icon\([^\n]*?\)\}<\/button>/,
    /class="cf-pager"[\s\S]*?aria-label="上一頁"[^>\n]*>\$\{icon\('chevron-left', \d+\)\}<\/button>/,
    /class="cf-cell"[^\n]*?\$\{icon\('chevron-right', \d+\)\}<\/button>/, /class="cf-quiet"[^>\n]*>\$\{icon\('history', \d+\)\}匯入紀錄<\/button>/,
  ]) assert.match(js, re, '範例標記跟 cashflow.js 對不上，這一題就沒在比真的頁面');
});

test('下拉箭頭：電腦版每個單選下拉都用圖示庫的 chevron-down 18px，跟信用卡費頁年、月下拉一樣離右邊 14px、上下置中、顏色是 --text；900px 以下照舊（C32）', () => {
  const doc = cashflowDoc(), rules = pageRules(1440), at = (sel, prop, r = rules) => resolve(doc.querySelector(sel), prop, r);
  assert.doesNotMatch(noComment(styles), /\burl\s*\(/, '樣式檔不載圖（test/bank-accounts-asof-ui.test.js）');
  // 包裝（public/modules/select-arrow.js 包的 .sel）：撐開成一格、箭頭疊在下拉右邊
  const [got, want] = lookup(doc, rules, [
    ['#scopeSel', 'display', 'grid'], ['#scopeSel', 'position', 'relative'],
    ['#cfScope', 'appearance', 'none'], ['#cfScope', 'padding-right', '42px'],
    ['#scopeArrow', 'display', 'flex'], ['#scopeArrow', 'position', 'absolute'], ['#scopeArrow', 'top', '50%'],
    ['#scopeArrow', 'transform', 'translateY(-50%)'], ['#scopeArrow', 'right', '14px'], ['#scopeArrow', 'color', 'var(--text)'],
    ['#scopeArrow', 'pointer-events', 'none'], ['#icScope', 'width', '18px'], ['#icScope', 'height', '18px'],
  ]);
  assert.deepEqual(got, want, '1440 寬時的包裝與箭頭');
  assert.doesNotMatch(at('#cfScope', 'background-image'), /gradient|url/, '箭頭是圖示，下拉本身不再畫背景箭頭');
  // 頁面樣式寫在下拉上的 padding 縮寫（public/overview.css 的 .ov-rv-top select.ov-lab，比共用樣式晚載入、權重也高）不可吃掉留給箭頭的位置
  assert.equal(at('#labPick', 'padding-right'), '42px', '消費回顧的下拉右邊仍留 42px 給箭頭');
  // 跟信用卡費頁的包裝同一套：同樣大、同樣離右邊、同樣的顏色
  for (const [mine, theirs] of [['#scopeArrow', '#wrapArrow'], ['#icScope', '#icWrap']]) {
    for (const prop of ['right', 'width', 'height', 'color', 'top', 'transform']) {
      if (prop === 'right' && mine !== '#scopeArrow') continue;
      if (['width', 'height'].includes(prop) && mine === '#scopeArrow') continue;
      assert.equal(at(mine, prop), at(theirs, prop), `${mine} 的 ${prop} 跟信用卡費頁的箭頭一樣`);
    }
  }
  // 900px 以下：這一層不佔位置、箭頭不顯示，下拉維持瀏覽器自己的樣子
  for (const width of [860, 390]) {
    const narrow = pageRules(width);
    assert.deepEqual(['#scopeSel display', '#scopeArrow display', '#cfScope appearance'].map(k => at(...k.split(' '), narrow)),
      ['contents', 'none', '（沒套）'], `${width}px 寬時照舊`);
    assert.notEqual(at('#cfScope', 'padding-right', narrow), '42px', `${width}px 寬時右邊不留箭頭的位置`);
  }
});

test('銀行收支的月份框：電腦版跟信用卡費頁的年、月下拉同一套框線、圓角、字級與字型，箭頭貼著月份字；900px 以下照舊（C32）', () => {
  const doc = cashflowDoc(), rules = pageRules(1440), at = (sel, prop, r = rules) => resolve(doc.querySelector(sel), prop, r);
  for (const [mine, theirs, props] of [
    ['.cf-month', '#periodSel', ['border', 'border-radius']],
    ['#monthPick', '#periodSel', ['font-size', 'font-family']],
  ]) for (const prop of props) assert.equal(at(mine, prop), at(theirs, prop), `月份框的 ${prop} 跟信用卡費頁一樣`);
  assert.equal(at('#monthSel', 'height'), '100%', '包裝撐滿月份框的高度，下拉才會上下置中');
  const right = px(at('#monthArrow', 'right')), room = px(at('#monthPick', 'padding-right'));
  assert.ok(right + 18 < room, `箭頭（右 ${right}、寬 18）要在月份字右邊留的 ${room}px 以內，才不會壓到字`);
  assert.ok(room < 42, '月份框的箭頭貼著字，不用共用的 42px');
  const narrow = pageRules(860);
  assert.deepEqual(['.cf-month border', '.cf-month border-radius', '#monthPick font-size', '#monthPick padding-right'].map(k => at(...k.split(' '), narrow)),
    ['1.5px solid var(--divider)', '10px', '14px', '24px'], '900px 以下照舊');
});

test('下拉在版面上的寬度與位置：電腦版包了一層之後，原本寫在下拉上的負邊距、不縮、只跟字一樣寬搬到包裝上；900px 以下仍寫在下拉上', () => {
  const doc = cashflowDoc(), at = (sel, prop, width = 1440) => resolve(doc.querySelector(sel), prop, pageRules(width));
  assert.deepEqual(
    ['#labSel width', '#labSel margin-left', '#labPick margin-left', '#ruleSel flex-shrink'].map(k => at(...k.split(' '))),
    ['fit-content', '-7px', '0', '0'], '1440 寬時');
  assert.deepEqual(['#trendPick margin-right', '#labPick margin-left'].map(k => at(...k.split(' '), 860)), ['-10px', '-11px'], '860 寬時照舊寫在下拉上（月份比較那格 900px 以下另有 -11px）');
  // 信用卡費頁年、月照 3:2 分，月份要放得下「12 月」；本題不量字寬，只守電腦版的下限
  assert.equal(at('#period', 'width'), 'max(224px, calc(25% - 14px))');
  assert.equal(at('#period', 'width', 860), 'max(202px, calc(25% - 14px))', '821–900px 照舊');
});

test('走勢圖右上角的年月：電腦版只寫字、不是按鈕，選單連同箭頭藏起來，標題列跟消費回顧那張一樣高；900px 以下照舊是看起來像字的選單、不多一行字（C32）', () => {
  const rows = [{ month: '2026-03', line: 1 }];
  const doc = new JSDOM(`<main class="ov">${trendsHtml({ worth: { '1y': { daily: false, rows } }, flow: rows }, 0, { icon: () => '', wan: String })}<div class="ov-rv"><div class="ov-line ov-rv-head"><div class="ov-rv-when"><select></select></div></div></div></main>`).window.document;
  wrapSelects(doc);
  assert.match(read('public/modules/monthly-review-card.js'), /<div class="ov-line ov-rv-head"><h2[\s\S]*?<div class="ov-rv-when">\$\{pickMonth\}/, '範例標記跟消費回顧那張卡對不上，下面就沒在比真的標題列');
  const theirs = doc.querySelector('.ov-rv-head'), pick = theirs.querySelector('select');
  const heads = [...doc.querySelectorAll('.ov-trend > .ov-line:first-child')];
  assert.equal(heads.length, 2, '淨資產、日常收支兩張都要有');
  for (const head of heads) {
    const word = head.querySelector('.ov-trend-when'), box = head.querySelector('.sel'), menu = head.querySelector('select');
    assert.ok(box.contains(menu) && box.querySelector('.sel-arrow'), '前提：選單跟頁面上一樣包了箭頭那一層');
    const shows = (/** @type {number} */ width) => [word, box, menu].map(el => resolve(el, 'display', pageRules(width)));
    for (const width of [1440, 901]) assert.deepEqual(shows(width), ['block', 'none', '（沒套）'], `${width} 寬：字、選單那一層、選單`);
    for (const width of [900, 390]) {
      assert.deepEqual(shows(width), ['none', 'contents', '（沒套）'], `${width} 寬：字、選單那一層、選單`);
      assert.deepEqual(['width', 'border-color', 'background-color'].map(prop => resolve(menu, prop, pageRules(width))), ['auto', 'transparent', 'transparent'], `${width} 寬：選單看起來像字`);
    }
    const rules = pageRules(1440), at = (/** @type {Element} */ el, /** @type {string} */ prop) => resolve(el, prop, rules);
    assert.deepEqual([word.previousElementSibling.localName, word.nextElementSibling, at(head, 'justify-content'), word.matches('button, a, [tabindex], [role]')], ['h2', box, 'space-between', false], '標題在左、年月在右，而且只是字');
    // 消費回顧的標題列是它的下拉撐高的：內距、框線、一行字（行高是瀏覽器給下拉的，約 1.2 倍字級；不寫的話，字會吃到 body 的 1.6）
    for (const prop of ['min-height', 'padding-bottom', 'border-bottom']) assert.equal(at(head, prop), at(theirs, prop), `標題列的 ${prop}`);
    const room = `${px(at(pick, 'padding-top')) + px(at(pick, 'border').split(' ')[0])}px`;
    assert.deepEqual([...['padding-top', 'padding-bottom', 'font-size', 'line-height'].map(prop => at(word, prop)), at(pick, 'min-height')], [room, room, at(pick, 'font-size'), '1.2', '0'], '年月那一行跟消費回顧的月份下拉一樣高');
  }
});

test('淨資產與總負債那張卡：電腦版左右各一半是一整格，滑到哪一半就整半邊填淺底，長條只留那一邊的顏色、另一邊的百分比變灰；用鍵盤移到時長條與百分比也一樣；900px 以下不變（C32）', () => {
  const doc = new JSDOM(`<main class="ov"><div class="ov-top">${cards.worthHtml({ assets: 1000, liabilities: 250, netWorth: 750, today: '2026-12-21' }, { wan: String })}</div></main>`).window.document;
  const split = doc.querySelector('.ov-split'), [own, debt] = doc.querySelectorAll('.ov-share b'), [ownPct, debtPct] = doc.querySelectorAll('.ov-share span');
  const cells = [...split.querySelectorAll(':scope > .ov-hit')], terms = cells.map(cell => cell.querySelector('.ov-lab .ov-term'));
  assert.deepEqual(terms.map(term => term.textContent), ['淨資產', '總負債'], '左邊淨資產、右邊總負債');
  assert.deepEqual([ownPct.className, debtPct.className], ['pos', 'neg']);
  // 顏色寫在變數裡、不寫死 background，樣式檔才換得掉
  assert.deepEqual([own, debt].map(seg => [seg.style.getPropertyValue('--seg'), seg.style.getPropertyValue('background')]), [[theme.FILL_GOOD, ''], [theme.FILL_BAD, '']]);
  assert.equal(doc.querySelector('.ov-share').style.getPropertyValue('--seg-off'), theme.GRID);
  // jsdom 沒有滑鼠、鍵盤焦點與 ::after：把樣式裡的 :hover、:focus-visible、::after 換成記號，再把記號加到要模擬的元素上
  const marked = width => [styles, read('public/overview.css')].flatMap(text => rulesAt(text.replace(/:hover\b/g, '.t-hover').replace(/:focus-visible\b/g, '.t-focus').replace(/::after\b/g, '.t-after'), width));
  const look = (width, index, how) => {
    for (const term of terms) term.classList.remove('t-hover', 't-focus', 't-after');
    if (index !== undefined) terms[index].classList.add(how);
    const rules = marked(width);
    return { bar: [own, debt].map(seg => resolve(seg, 'background', rules)), pct: [ownPct, debtPct].map(span => resolve(span, 'color', rules)), fill: resolve(split, 'background', rules), cells: cells.map(cell => resolve(cell, 'background', rules)) };
  };
  const plain = { bar: ['var(--seg)', 'var(--seg)'], pct: ['var(--good)', 'var(--neg)'], fill: 'var(--card)', cells: ['（沒套）', '（沒套）'] };
  assert.deepEqual(look(1440), plain, '沒滑過時照平常');
  const ownFill = 'linear-gradient(to right, var(--cell-hover) 50%, var(--card) 50%)', debtFill = 'linear-gradient(to right, var(--card) 50%, var(--cell-hover) 50%)';
  assert.deepEqual(look(1440, 0, 't-hover'), { bar: ['var(--seg)', 'var(--seg-off)'], pct: ['var(--good)', 'var(--text-dim)'], fill: ownFill, cells: ['none', '（沒套）'] }, '滑到淨資產那一半');
  assert.deepEqual(look(1440, 1, 't-hover'), { bar: ['var(--seg-off)', 'var(--seg)'], pct: ['var(--text-dim)', 'var(--neg)'], fill: debtFill, cells: ['（沒套）', 'none'] }, '滑到總負債那一半');
  // 鍵盤移到：長條與百分比照滑過的樣子，底色不填（焦點另有外框）
  assert.deepEqual(look(1440, 0, 't-focus'), { ...plain, bar: ['var(--seg)', 'var(--seg-off)'], pct: ['var(--good)', 'var(--text-dim)'] }, '鍵盤移到淨資產');
  assert.deepEqual(look(1440, 1, 't-focus'), { ...plain, bar: ['var(--seg-off)', 'var(--seg)'], pct: ['var(--text-dim)', 'var(--neg)'] }, '鍵盤移到總負債');
  for (const how of ['t-hover', 't-focus']) for (const index of [0, 1]) {
    const narrow = look(860, index, how);
    assert.deepEqual([narrow.bar, narrow.pct, narrow.fill], [plain.bar, plain.pct, plain.fill], `${how}：900px 以下長條、百分比、整半邊的底都不變`);
  }
  assert.deepEqual(look(860, 0, 't-hover').cells, ['var(--cell-hover)', '（沒套）'], '900px 以下照舊只填那一格');
  // 點得到、滑得到的範圍：字的 ::after 對整張卡定位，左右各占一半（長條那一列也在裡面）
  const area = width => terms.map((term, index) => { look(width, index, 't-after'); return resolve(term, 'inset', marked(width)); });
  assert.deepEqual(area(1440), ['0 50% 0 0', '0 0 0 50%']);
  assert.deepEqual(area(860), ['0', '0'], '900px 以下照舊只蓋那一格');
  const rules = pageRules(1440);
  assert.deepEqual([resolve(split, 'position', rules), ...cells.map(cell => resolve(cell, 'position', rules))], ['relative', 'static', 'static']);
  // 50% 要剛好落在分隔線上：兩欄一樣寬、卡片左右內距一樣、分隔線是右邊那格的左框
  assert.equal(resolve(split, 'grid-template-columns', rules), '1fr 1fr');
  assert.equal(resolve(split, 'padding-left', rules), resolve(split, 'padding-right', rules));
  assert.match(resolve(cells[1], 'border-left', rules), /^1px solid /);
});

test('現金餘額、融資槓桿、前月現金流那張卡：電腦版三格一樣寬、左右留白一樣，右邊的圖靠右、跟數字到左邊線一樣遠；滑過時淺底填到卡片上下緣；手機寬度不變（C32）', () => {
  const cell = pic => `<div class="ov-hit"><div><h2 class="ov-h"><button class="ov-term">字</button></h2></div>${pic}</div>`;
  const doc = new JSDOM(`<main class="ov"><div class="ov-board"><section class="ov-card ov-three">${cell('<img class="ov-badge">')}${cell('<svg class="ov-gauge"></svg>')}${cell('<div class="ov-bars"></div>')}</section></div></main>`).window.document;
  const card = doc.querySelector('.ov-three'), cells = [...card.children], pics = cells.map(c => c.lastElementChild), terms = cells.map(c => c.querySelector('.ov-term'));
  // 本檔的 rulesAt 不認 @container，會把裡面的規則當成一律套用；這裡把它當成同寬的 @media（總覽比頁面窄，同一個頁寬下真正套到的 @container 只會更多）
  const marked = width => [styles, read('public/overview.css')].flatMap(text => rulesAt(text.replace(/@container\b/g, '@media').replace(/:hover\b/g, '.t-hover').replace(/::after\b/g, '.t-after'), width));
  const look = width => {
    const rules = marked(width), sides = el => ['top', 'right', 'bottom', 'left'].map(side => resolve(el, `padding-${side}`, rules));
    return {
      columns: resolve(card, 'grid-template-columns', rules), card: sides(card), overflow: resolve(card, 'overflow', rules),
      cells: cells.map(sides), pics: pics.map(pic => [resolve(pic, 'margin-left', rules), resolve(pic, 'margin-right', rules)]),
    };
  };
  const pad = n => `calc(${n} * var(--u))`;
  assert.deepEqual(look(1440), {
    columns: '1fr 1fr 1fr', card: ['0', '0', '0', '0'], overflow: 'hidden',
    cells: cells.map(() => [pad(15), pad(24), pad(15), pad(24)]), pics: pics.map(() => ['auto', '0']),
  }, '1440 寬時');
  // 收入、支出兩根靠近一點（William 要的是靠近、不是拉開）：這條要寫得比基本的 .ov-bars 重，不然會被它蓋掉
  assert.equal(resolve(pics[2], 'width', marked(1440)), pad(100));
  assert.deepEqual(look(860), {
    columns: '1fr 1fr 1fr', card: ['0', '0', '0', '0'], overflow: 'hidden',
    cells: cells.map(() => [pad(15), '14px', pad(15), '14px']), pics: pics.map(() => ['auto', '0']),
  }, '821–900px 也是電腦版，只有左右留白照原本窄版的 14px');
  const phone = look(800);
  assert.deepEqual([phone.columns, phone.card, phone.overflow], ['300fr 296fr 363fr', [pad(15), '0', pad(15), '0'], '（沒套）'], '820px 以下（手機）照舊');
  assert.ok(phone.cells.every(([top, right, bottom, left]) => top === bottom && top !== pad(15) && right === '14px' && left === '14px'), '手機：格子上下不加留白');
  assert.ok(phone.pics.every(([left]) => left !== 'auto'), '手機：右邊的圖不另外推到右邊');
  // 滑過：整格（含上下留白）填淺底；點得到的範圍是字的 ::after 蓋滿整格，不留圓角，才不會在卡片邊緣露出缺角
  terms[0].classList.add('t-hover', 't-after');
  const rules = marked(1440);
  assert.deepEqual(cells.map(c => resolve(c, 'background', rules)), ['var(--cell-hover)', '（沒套）', '（沒套）']);
  assert.deepEqual([resolve(terms[0], 'inset', rules), resolve(terms[0], 'border-radius', rules)], ['0', '0']);
});

test('跳窗的拉桿有焦點時不框整條（全站輸入欄的深色實線不套上去）；用鍵盤移過來改在圓鈕外面加一圈', () => {
  const doc = new JSDOM('<div class="modal fd"><div class="fd-slider"><input id="slide" type="range"></div><input id="field"></div>').window.document;
  // jsdom 沒有焦點：把 :focus 換成記號再加到元素上（先換 :focus-visible，免得被吃掉一半）
  const rules = [styles, read('public/overview-dialogs.css')].flatMap(text => rulesAt(text.replace(/:focus-visible\b/g, '.t-fv').replace(/:focus\b/g, '.t-focus'), 1440));
  const outline = (/** @type {string} */ id) => { const el = doc.getElementById(id); el.classList.add('t-focus'); return resolve(el, 'outline', rules); };
  assert.equal(outline('field'), '2px solid var(--frame)', '對照：跳窗裡一般的輸入欄有焦點照樣是深色實線，這一題讀得到全站那一條');
  assert.equal(outline('slide'), 'none', '拉桿有焦點不框');
  const ring = rulesOf(read('public/overview-dialogs.css')).filter(rule => rule.selectors.some(sel => /\.fd-slider input:focus-visible::-(webkit-slider|moz-range)-thumb$/.test(sel)) && /var\(--frame\)/.test(rule.decls.get('box-shadow') ?? ''));
  assert.equal(ring.length, 2, '用鍵盤移過來時圓鈕外面那一圈：Chrome、Firefox 各一條');
});
