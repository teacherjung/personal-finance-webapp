// 總覽定案的樣式（字體、顏色、積木）給其他分頁照著用：名字對得上、值只寫一份。
// 守不到：畫面好不好看、別的分頁有沒有照著用；styles.css 自己讀的變數；變數在那個位置讀不讀得到（例如 --u 只在 .ov-board 裡面有）；
// 說明視窗自己的長條色與月數格（overview-info.js 的 OWN、FOREIGN，.oi-months、.oi-cap）跟資產類別同色，意思不同，各寫各的。
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import * as theme from '../public/modules/theme.js';
import * as cards from '../public/modules/overview-cards.js';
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

test('共用的值只寫一份：總覽的樣式檔、卡片與走勢圖的程式都讀共用的，不另外手寫；數字的圓體有宣告', () => {
  assert.ok(shared.length > 10, '在 public/styles.css 找不到「總覽定案的樣式」那一組');
  const copies = shared.flatMap(([name, value]) => [value, ...(value.match(/#[0-9a-f]{6}/gi) ?? [])].filter(v => overview.toLowerCase().includes(v.toLowerCase())).map(v => `${v} 要改讀 ${name}`));
  assert.deepEqual(copies, []);
  const round = /@font-face \{[^}]*font-family:\s*"ov-round"/g;
  assert.equal(noComment(styles).match(round)?.length, 1, '數字的圓體要在 public/styles.css 宣告一次，少了會靜靜換成別的字體');
  assert.match(shared.find(([name]) => name === '--num')?.[1] ?? '', /^"ov-round"/, '--num 要先用圓體');
  assert.doesNotMatch(overview, /@font-face/, '圓體不要在總覽再宣告一次');
  assert.equal(cards.CLASSES, theme.ASSET_CLASSES, '資產類別的順序與顏色要讀 public/modules/theme.js');
  const fills = [...theme.ASSET_CLASSES.map(([, color]) => color), theme.FILL_GOOD, theme.FILL_BAD, theme.TRACK, theme.LINE_NET], code = (read('public/modules/overview-cards.js') + read('public/modules/overview-trends.js')).toLowerCase();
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
// 縮寫要拆開來看：padding: 0 14px 會改到 padding-left，font: … 會改到 font-size；同一條裡後寫的蓋前寫的
function sourcesFor(prop) {
  const side = prop.match(/^padding-(top|right|bottom|left)$/)?.[1];
  if (side) {
    const at = { top: 0, right: 1, bottom: 2, left: 3 }[side];
    const four = value => { if (CSS_WIDE.test(value)) return value; const [t, r = t, b = t, l = r] = tokens(value); return [t, r, b, l][at]; };
    const inline = value => { if (CSS_WIDE.test(value)) return value; const [start, end = start] = tokens(value); return side === 'left' ? start : side === 'right' ? end : undefined; };
    return [[prop, value => value], ['padding', four], ['padding-inline', inline]];
  }
  if (prop === 'font-size') {
    const fromFont = value => (CSS_WIDE.test(value) ? value : tokens(value).map(t => t.split('/')[0]).find(t => /^(\d*\.?\d+(px|em|rem|%|pt)|(x{0,2}-)?(small|large)|medium|larger|smaller|(calc|max|min|clamp)\(.*\))$/.test(t)));
    return [[prop, value => value], ['font', fromFont]];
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
    ['#ovTrend', 'min-height', '0'], ['#ovRv', 'min-height', '0'], ['#rbGo', 'min-height', '0'], ['#asCash', 'min-height', '0'],
    ['#catName', 'min-height', '0'], ['#subName', 'min-height', '0'], ['#ruleInput', 'min-height', '0'], ['#ruleSel', 'min-height', '0'],
    ['#plain', 'min-height', '（沒套）'], ['#multi', 'min-height', '（沒套）'], ['#check', 'min-height', '（沒套）'],
    ['#file', 'min-height', '（沒套）'], ['#sideBtn', 'min-height', '（沒套）'],   // 側欄有自己的一把尺
  ]);
  assert.deepEqual(got, want, '電腦版每一種控制項拿到的大小');

  // 按鈕類選擇器（寫明 button、btn、input、select、.chip 的）不另外寫死 30–44px 的高度；元件自己命名的按鈕不在這個掃描裡
  const hard = [];
  for (const file of readdirSync(new URL('../public/', import.meta.url)).filter(name => name.endsWith('.css'))) {
    for (const [, selector, body] of noComment(read(`public/${file}`)).matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
      if (!/button|btn|input|select|\.chip/.test(selector)) continue;   // btn 不加點：.icon-btn 這種也算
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
