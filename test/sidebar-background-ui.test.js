import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

// 先去掉註解：註解裡留著舊規則時，不能被當成生效的那一條
const readCss = name => readFileSync(new URL(`../public/${name}`, import.meta.url), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
const css = readCss('styles.css');
const html = readFileSync(new URL('../public/index.html', import.meta.url), 'utf8');
const app = readFileSync(new URL('../public/app.js', import.meta.url), 'utf8');

function ruleBodies(selector) {
  const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return [...css.matchAll(new RegExp(`${escaped}\\s*\\{([^}]*)\\}`, 'g'))].map(match => match[1]);
}

test('側邊導覽只使用奶油紙白專用底色，舊色票不外溢', () => {
  assert.match(css, /--sidebar-bg:\s*#fff8e5;/);
  assert.match(css, /--bg-2:\s*#eadb9c;/, '不可改動仍由唯讀分類欄使用的共用色票');
  assert.ok(ruleBodies('.sidebar').some(body => /background:\s*var\(--sidebar-bg\)/.test(body)));
  assert.ok(ruleBodies('.nav-more').some(body => /background:\s*var\(--sidebar-bg\)/.test(body)),
    '手機導覽右緣提示條要與側欄同色');
  assert.ok(ruleBodies('.cat-name[readonly]').some(body => /background:\s*var\(--bg-2\)/.test(body)),
    '唯讀分類欄仍應使用原本的共用底色');
});

test('側欄的字跟總覽用同一把尺（視窗窄於 1268 時停在最小尺寸）：版面寬度改了，換算的數字要一起改', () => {
  const overview = readCss('overview.css');
  // 抓不到就當場紅：兩邊都抓不到時 NaN 等於 NaN，會變成什麼都沒比就過關
  const num = (text, re) => { const found = text.match(re)?.[1]; assert.ok(found, `樣式檔裡找不到 ${re}`); return Number(found); };
  const base = num(overview, /\.ov-board \{ --u: clamp\([^,]+, calc\(100cqw \/ (\d+)\)/);
  const label = num(overview, /\.ov-lab \{[^}]*font-size: max\([^,]+, calc\(([\d.]+) \* var\(--u\)\)\)/);
  const side = num(css, /\.sidebar \{[^}]*?\n\s*width: (\d+)px/);
  const pad = num(css, /\nmain \{[^}]*padding: \d+px (\d+)px/);
  const max = num(css, /\nmain \{[^}]*max-width: (\d+)px/);
  const [, floor, gutter, divisor, cap] = css.match(/\.sidebar \{\s*--u: clamp\(([\d.]+)px, calc\(\(100vw - (\d+)px\) \/ (\d+)\), ([\d.]+)px\)/) || [];
  assert.equal(Number(divisor), base, '除數要跟總覽的 --u 一樣');
  assert.equal(Number(gutter), side + 2 * pad, '扣掉的寬度＝側欄＋主畫面左右留白');
  assert.equal(Number(cap), (max - 2 * pad) / base, '上限＝主畫面最寬時的內容寬 ÷ 除數');
  assert.equal(floor * divisor + Number(gutter), 1268, '側欄停住的視窗寬度變了：樣式註解、題名與 docs/ui-conventions.md 的 1268 要一起改');
  assert.ok(num(overview, /\.ov-board \{ --u: clamp\(([\d.]+)px/) < floor, '總覽的下限要比側欄小，「窄視窗時總覽會再縮」那句說明才成立');
  const title = num(overview, /\.ov-alloc \.ov-h, \.ov-payments \.ov-h \{ font-size: calc\(([\d.]+) \* var\(--u\)\)/);
  const nav = num(css, /#nav a \{[^}]*font-size: calc\(([\d.]+) \* var\(--u\)\)/);
  assert.ok(nav > label && nav < title, `選單的字（${nav}）要比卡片標籤（${label}）大、比卡片標題（${title}）小`);
  assert.equal(num(css, /#nav a \.ic \{ width: calc\(([\d.]+) \* var\(--u\)\); height: calc\(\1 \* var\(--u\)\)/), num(overview, /\.ov-alloc \.ov-h \.ic, \.ov-payments \.ov-h \.ic \{ width: calc\(([\d.]+) \* var\(--u\)\); height: calc\(\1 \* var\(--u\)\)/), '選單圖示跟卡片標題的圖示同一個倍數');
  assert.ok(num(css, /\.brand-title \{[^}]*font-size: calc\(([\d.]+) \* var\(--u\)\)/) > title, '「理財中心」要比卡片標題大');
});

test('視窗高度不到 780 時，選單每一列少 4px，最下面的快照鈕才留得住', () => {
  const pad = (/** @type {RegExp} */ rule) => Number(css.match(rule)?.[1]);
  const normal = pad(/#nav a \{[^}]*padding: calc\(([\d.]+)px - \.8em\)/), short = pad(/@media \(min-width: 821px\) and \(max-height: 779px\) \{ #nav a \{ padding-block: calc\(([\d.]+)px - \.8em\); \} \}/);
  assert.equal(2 * (normal - short), 4, `平常上下各 ${normal}、矮視窗 ${short}`);
});

test('視窗高度不到 780、側欄還是放不下時，側欄自己捲得動；夠高的視窗與手機版照舊', () => {
  // 不守「真的捲得到底」：考題沒有真瀏覽器，這裡只守那一條還在，條件跟每列少 4px 的那一條一樣
  assert.match(css, /@media \(min-width: 821px\) and \(max-height: 779px\) \{ \.sidebar \{ overflow-y: auto; \} \}/);
  assert.equal(ruleBodies('.sidebar').filter(body => /overflow/.test(body)).length, 1, '別處再寫一次，夠高的視窗也會變成捲得動');
});

test('側邊導覽選取標籤維持原有卡片樣式', () => {
  assert.ok(ruleBodies('#nav a').some(body => /text-decoration:\s*none/.test(body)),
    '真正的導覽連結仍要維持原本無底線的側欄樣式');
  const active = ruleBodies('#nav a.active');
  assert.equal(active.length, 1);
  assert.match(active[0], /background:\s*var\(--card\)/);
  assert.match(active[0], /color:\s*var\(--accent-ink\)/);
  assert.match(active[0], /border-color:\s*var\(--frame\)/);
  assert.match(active[0], /box-shadow:\s*3px 3px 0 rgba\(126, 101, 43, \.28\)/);
  assert.doesNotMatch(active[0], /var\(--action(?:-hover)?\)/, '側欄選取是品牌橘色，不是主要按鈕綠');
});

test('彈出的視窗接到初始焦點時不畫外框', () => {
  const focused = ruleBodies('.modal:focus');
  assert.equal(focused.length, 1);
  assert.match(focused[0], /outline:\s*none/);
});

test('側邊導覽是可由鍵盤直接啟用的真正連結，並標出目前頁面', () => {
  assert.match(html, /<nav id="nav" aria-label="主要功能">/);
  const links = [...html.matchAll(/<a href="#([a-z]+)" data-route="([a-z]+)"([^>]*)>/g)];
  assert.equal(links.length, 12, '十二個主導覽項目都要有 href，不能只靠滑鼠 click 事件');
  for (const [, href, route] of links) assert.equal(href, route, `#${route} 的 href 要與 data-route 相同`);
  assert.match(links.find(([, , route]) => route === 'dashboard')?.[3] || '', /aria-current="page"/,
    '靜態首屏的總覽要先標成目前頁，避免路由尚未完成時語意空白');
});

test('接線｜路由有 active、aria-current 與手機可視化呼叫；完整行為另由真 DOM 題守', () => {
  assert.match(app, /a\.setAttribute\('aria-current', 'page'\)/, '目前頁要同步 aria-current=page');
  assert.match(app, /a\.removeAttribute\('aria-current'\)/, '離開的頁面要移除 aria-current');
  assert.equal((app.match(/keepActiveNavVisible\(activeNav\)/g) || []).length, 2,
    'keepActiveNavVisible 應宣告一次、由路由呼叫一次；只剩宣告不算有接線');
  assert.doesNotMatch(app, /document\.querySelectorAll\('#nav a'\)[\s\S]{0,180}?addEventListener\('click'/,
    '導覽應交給原生連結，不再以只處理滑鼠的 click 接線冒充連結');
});
