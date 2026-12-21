// 總覽定案的樣式（字體、顏色、積木）給其他分頁照著用：名字對得上、值只寫一份。
// 守不到：畫面好不好看、別的分頁有沒有照著用；styles.css 自己讀的變數；變數在那個位置讀不讀得到（例如 --u 只在 .ov-board 裡面有）；
// 說明視窗自己的長條色與月數格（overview-info.js 的 OWN、FOREIGN，.oi-months、.oi-cap）跟資產類別同色，意思不同，各寫各的。
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import * as theme from '../public/modules/theme.js';
import * as cards from '../public/modules/overview-cards.js';

const read = name => readFileSync(new URL(`../${name}`, import.meta.url), 'utf8');
const noComment = text => text.replace(/\/\*[\s\S]*?\*\//g, '');
const styles = read('public/styles.css'), overview = noComment(read('public/overview.css'));
const names = (text, re) => new Set([...text.matchAll(re)].map(m => m[1]));
const root = names(noComment(styles).match(/:root \{([^}]*)\}/)?.[1] ?? '', /(--[a-z0-9-]+)\s*:/g);
const shared = [...noComment('/*' + (styles.split('總覽定案的樣式')[1] ?? '').split('}')[0]).matchAll(/(--[a-z0-9-]+)\s*:\s*([^;]+);/g)].map(m => [m[1], m[2]]);
const guide = read('docs/ui-conventions.md').split('### 照總覽更新其他分頁')[1]?.split(/\n#{1,3} /)[0] ?? '';

test('總覽的樣式檔（overview.css）讀的變數都有人定義：名字打錯，瀏覽器不會報錯，顏色或字體會靜靜消失', () => {
  const defined = new Set([...root, ...names(overview, /(--[a-z0-9-]+):/g), ...['overview-cards.js', 'monthly-review-card.js', 'assets.js', 'assets-cards.js'].flatMap(file => [...names(read(`public/modules/${file}`), /style="(--[a-z0-9-]+):/g)])]);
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
  'styles.css｜.icon-btn｜height: 38px',   // 900px 以下原本的大小（C32）；電腦版由檔尾的 .icon-btn 改成 --ctl-lg
  'styles.css｜.sidebar-foot .btn-ghost｜height: 40px',   // 側欄有自己的一把尺
  'styles.css｜.portfolio-holdings-workspace .portfolio-holdings-table .row-actions button｜height: 30px',   // 900px 以下的緊湊列；電腦版由 .btn-sm 的最低高度撐到 --ctl-sm
];

test('按鈕與欄位的固定格式：三級高度寫在 :root、電腦版套到全站的按鈕與欄位，各頁樣式不另外寫死控制項的高度', () => {
  const css = noComment(styles);
  const rootBody = css.match(/:root \{([^}]*)\}/)?.[1] ?? '';
  for (const [name, px] of [['--ctl-lg', 40], ['--ctl-md', 38], ['--ctl-sm', 32]]) assert.match(rootBody, new RegExp(`${name}: ${px}px;`), `${name} 要寫在 :root`);
  const desktop = css.split('@media (min-width: 901px) {').find(part => part.includes(':root { --ctl-lg: 42px; }')) ?? '';
  assert.ok(desktop, '電腦版要把大的那一級改成 42');
  assert.match(desktop, /\.btn-ghost \{[^}]*min-height: var\(--ctl-lg\)/, '動作鈕讀大的那一級');
  assert.match(desktop, /\.btn-sm \{[^}]*min-height: var\(--ctl-sm\)/, '小按鈕讀小的那一級');
  assert.match(desktop, /\.icon-btn \{[^}]*width: var\(--ctl-lg\)/, '只有圖示的按鈕要正方形，不然左右留白會把圖示擠掉');
  assert.match(desktop, /\.btn-upload \{[^}]*padding: 0/, '上傳鈕自己定了寬度，電腦版的左右留白會把字擠成兩行');
  assert.match(desktop, /select:not\(\[multiple\]\)[^{]*\{\s*min-height: var\(--ctl-md\)/, '下拉與輸入框讀中的那一級');

  const hard = [];
  for (const file of readdirSync(new URL('../public/', import.meta.url)).filter(name => name.endsWith('.css'))) {
    for (const [, selector, body] of noComment(read(`public/${file}`)).matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
      if (!/button|btn|input|select|\.chip/.test(selector)) continue;   // btn 不加點：.icon-btn 這種也算
      for (const [decl, px] of body.matchAll(/(?:min-)?height:\s*(\d+(?:\.\d+)?)px/g)) {
        if (Number(px) >= 30 && Number(px) <= 44) hard.push(`${file}｜${selector.trim().replace(/\s+/g, ' ')}｜${decl}`);
      }
    }
  }
  assert.ok(hard.length >= KEEP_HEIGHT.length, '掃描沒有抓到已知的例外，這一題等於沒比');
  assert.deepEqual(hard.sort(), [...KEEP_HEIGHT].sort(), '這些控制項把高度寫成數字：改讀 var(--ctl-lg／md／sm)，真的要例外就寫進 KEEP_HEIGHT 並說明為什麼');

  assert.match(guide, /\*\*按鈕與欄位的固定格式\*\*/, 'docs/ui-conventions.md 要寫怎麼用');
  for (const name of ['--ctl-lg', '--ctl-md', '--ctl-sm']) assert.ok(guide.includes(`\`${name}\``), `${name} 要寫在「按鈕與欄位的固定格式」`);
});

