// 總覽定案的樣式（字體、顏色、積木）給其他分頁照著用：名字對得上、值只寫一份。
// 守不到：畫面好不好看、別的分頁有沒有照著用；總覽裡只出現一次、留在原處的顏色。
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as theme from '../public/modules/theme.js';
import * as cards from '../public/modules/overview-cards.js';

const read = name => readFileSync(new URL(`../${name}`, import.meta.url), 'utf8');
const noComment = text => text.replace(/\/\*[\s\S]*?\*\//g, '');
const styles = read('public/styles.css'), overview = noComment(read('public/overview.css'));
const names = (text, re) => new Set([...text.matchAll(re)].map(m => m[1]));
const root = names(noComment(styles).match(/:root \{([^}]*)\}/)?.[1] ?? '', /(--[a-z0-9-]+):/g);
const shared = [...noComment('/*' + (styles.split('總覽定案的樣式')[1] ?? '').split('}')[0]).matchAll(/(--[a-z0-9-]+): ([^;]+);/g)].map(m => [m[1], m[2]]);
const guide = read('docs/ui-conventions.md').split('### 照總覽更新其他分頁')[1]?.split(/\n#{1,3} /)[0] ?? '';

test('總覽用到的變數都有人定義：名字打錯，瀏覽器不會報錯，顏色或字體會靜靜消失', () => {
  const defined = new Set([...root, ...names(overview, /(--[a-z0-9-]+):/g), ...names(read('public/modules/overview-cards.js'), /style="(--[a-z0-9-]+):/g)]);
  const used = names(overview, /var\((--[a-z0-9-]+)\)/g);
  assert.ok(used.size > 20, '沒有抓到總覽用的變數，這一題等於沒比');
  assert.deepEqual([...used].filter(name => !defined.has(name)), [], '這些變數沒有定義：去 public/styles.css 的 :root 補，或改對名字');
});

test('共用的值只寫一份：總覽不另外手寫同一個顏色或字體', () => {
  assert.ok(shared.length > 10, '在 public/styles.css 找不到「總覽定案的樣式」那一組');
  const copies = shared.flatMap(([name, value]) => [value, ...(value.match(/#[0-9a-f]{6}/gi) ?? [])].filter(v => overview.toLowerCase().includes(v.toLowerCase())).map(v => `${v} 要改讀 ${name}`));
  assert.deepEqual(copies, []);
});

test('「照總覽更新其他分頁」那一節：共用的每一個都寫了用在哪，寫到的名字都真的有', () => {
  assert.ok(guide, 'docs/ui-conventions.md 找不到那一節');
  const told = names(guide, /`(--[a-z0-9-]+)`/g);
  assert.deepEqual(shared.map(([name]) => name).filter(name => !told.has(name) && !told.has(name.replace(/-bg$/, ''))), [], '這些有定義、沒寫用在哪');
  assert.deepEqual([...told].filter(name => !root.has(name)), [], '這些寫了、public/styles.css 沒有');
  const classes = [...names(guide, /`\.((?:ov|oi)[a-z-]*)`/g)], made = [...names(guide, /`([a-z]+)\(\)`/g)].filter(name => name !== 'max'), colors = [...names(guide, /`([A-Z_]{4,})`/g)];
  assert.ok(classes.length > 8 && made.length > 4 && colors.length > 3, '沒有抓到那一節寫的積木或圖色，這一題等於沒比');
  assert.deepEqual(classes.filter(name => !new RegExp(`\\.${name}[ ,.:{>]`).test(overview)), [], '這些積木 public/overview.css 沒有');
  assert.deepEqual(made.filter(name => typeof cards[name] !== 'function'), [], '這些函式 public/modules/overview-cards.js 沒有');
  assert.deepEqual(colors.filter(name => !Object.hasOwn(theme, name)), [], '這些圖色 public/modules/theme.js 沒有');
});
