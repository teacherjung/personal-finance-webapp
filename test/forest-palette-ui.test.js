import test from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { JSDOM } from 'jsdom';

const styles = readFileSync(new URL('../public/styles.css', import.meta.url), 'utf8');
const tabs = readFileSync(new URL('../public/workspace-tabs.css', import.meta.url), 'utf8');
const stockResearch = readFileSync(new URL('../public/stock-research.css', import.meta.url), 'utf8');
const bankAccounts = readFileSync(new URL('../public/bank-accounts.css', import.meta.url), 'utf8');
const cards = readFileSync(new URL('../public/cards.css', import.meta.url), 'utf8');
const insurance = readFileSync(new URL('../public/insurance.css', import.meta.url), 'utf8');
const subscriptionsCss = readFileSync(new URL('../public/subscriptions.css', import.meta.url), 'utf8');
const securitiesCss = readFileSync(new URL('../public/securities.css', import.meta.url), 'utf8');
const subscriptions = readFileSync(new URL('../public/modules/subscriptions.js', import.meta.url), 'utf8');
const lowContrastAccentText = /(?:^|[;{])\s*color:\s*var\(--accent\)(?:\s*!important)?\s*;/m;

function ruleBody(css, selector) {
  const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const match = new RegExp(`^\\s*${escaped}\\s*\\{([^}]*)\\}`, 'm').exec(css);
  assert.ok(match, `missing CSS selector: ${selector}`);
  return match[1];
}

function token(name) {
  const match = new RegExp(`--${name}:\\s*(#[0-9a-f]{6});`, 'i').exec(styles);
  assert.ok(match, `missing hex token --${name}`);
  return match[1];
}

function luminance(hex) {
  const values = hex.slice(1).match(/../g).map(part => Number.parseInt(part, 16) / 255);
  const [r, g, b] = values.map(value => value <= 0.04045
    ? value / 12.92
    : ((value + 0.055) / 1.055) ** 2.4);
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function contrast(foreground, background) {
  const first = luminance(foreground);
  const second = luminance(background);
  return (Math.max(first, second) + 0.05) / (Math.min(first, second) + 0.05);
}

test('UI5 暖米橘色票：紙張底不偏綠，品牌互動與主要按鈕拆成兩組', () => {
  assert.equal(token('bg').toLowerCase(), '#fbf2dc');
  assert.equal(token('card').toLowerCase(), '#fffdf6');
  assert.equal(token('card-2').toLowerCase(), '#f5ead1');
  assert.equal(token('accent').toLowerCase(), '#dc5818');
  assert.equal(token('accent-ink').toLowerCase(), '#b2430c');
  assert.equal(token('accent-hover').toLowerCase(), '#8f3106');
  assert.equal(token('accent-soft').toLowerCase(), '#fce7c5');
  assert.equal(token('action').toLowerCase(), '#557f3c');
  assert.equal(token('action-hover').toLowerCase(), '#456c32');
  assert.equal(token('pos-soft').toLowerCase(), '#e3edcf');
});

test('UI5 暖米橘色票：綠色只供主要按鈕，導覽、排序與提示走品牌橘', () => {
  assert.match(ruleBody(styles, '.btn'), /background:\s*var\(--action\)/);
  assert.match(ruleBody(styles, '.btn:hover'), /background:\s*var\(--action-hover\)/);
  assert.doesNotMatch(ruleBody(styles, '.btn'), /var\(--accent\)/);
  assert.match(ruleBody(styles, '#nav a.active'), /color:\s*var\(--accent-ink\)/);
  assert.match(ruleBody(styles, '.sort-tri.active'), /color:\s*var\(--accent\)/);
  assert.match(ruleBody(styles, '.hint'), /background:\s*var\(--accent-soft\)/);
  assert.match(ruleBody(styles, 'button:focus-visible, a:focus-visible, #nav a:focus-visible'), /outline:\s*2px dashed var\(--frame\)/);
  assert.match(ruleBody(styles, '.rb-done'), /color:\s*var\(--pos\)/);
  assert.match(tabs, /--workspace-tabs-accent:\s*var\(--accent\)/);
  assert.match(tabs, /--workspace-tabs-active-text:\s*var\(--accent-ink\)/);
  assert.equal((styles.match(/var\(--action\)/g) || []).length, 1, 'green action color only belongs to .btn');
  assert.equal((styles.match(/var\(--action-hover\)/g) || []).length, 1, 'green hover color only belongs to .btn:hover');
  assert.doesNotMatch(styles, /var\(--action-soft\)/, 'green soft state must not leak into selection effects');
  assert.doesNotMatch(bankAccounts, /var\(--(?:action|action-hover|action-soft|pos|pos-soft)\)/,
    'bank account containers and selection effects must stay in the warm beige-orange palette');
  assert.doesNotMatch(cards, /var\(--(?:action|action-hover|action-soft|pos|pos-soft)\)/,
    'card tracking containers and selection effects must stay in the warm beige-orange palette');
  assert.doesNotMatch(insurance, /var\(--(?:action|action-hover|action-soft|pos|pos-soft)\)/,
    'insurance containers and status effects must stay in the warm beige-orange palette');
  const subscriptionPositiveText = /color:\s*var\(--pos\)\s*;/g;
  assert.equal((subscriptionsCss.match(subscriptionPositiveText) || []).length, 1,
    'subscription CSS only uses green once, for the cheaper-next-month text');
  assert.doesNotMatch(subscriptionsCss.replace(subscriptionPositiveText, ''),
    /var\(--(?:action|action-hover|action-soft|pos|pos-soft)\)/,
    'subscription containers and selection effects must stay in the warm beige-orange palette');
  const securitiesPositiveText = /color:\s*var\(--pos\)\s*;/g;
  assert.equal((securitiesCss.match(securitiesPositiveText) || []).length, 1,
    'securities CSS only uses green once, for positive financial text');
  assert.doesNotMatch(securitiesCss.replace(securitiesPositiveText, ''),
    /var\(--(?:action|action-hover|action-soft|pos|pos-soft)\)/,
    'securities containers and selection effects must stay in the warm beige-orange palette');
});

test('10 種代表性表單欄位的 jsdom 計算值符合單線焦點設計', () => {
  // 輸入明列目前 8 份 CSS，並用測試 class 模擬 :focus 與 :focus-visible。
  // 這題只斷言下列測試 DOM 的 getComputedStyle 結果；未建模的偽類、條件規則、
  // jsdom 與瀏覽器不同的 cascade 或繪製行為一律不在保證範圍。
  const testCss = [
    styles, bankAccounts, cards, insurance, subscriptionsCss, securitiesCss, tabs, stockResearch,
  ].join('\n')
    .replaceAll(':focus-visible', '.__test_focus_visible')
    .replace(/:focus(?![-\w])/g, '.__test_focus')
    .replaceAll('var(--frame)', token('frame'));
  const dom = new JSDOM(`
    <style>${testCss}</style>
    <input id="plain" class="__test_focus __test_focus_visible">
    <input id="file" class="__test_focus __test_focus_visible" type="file">
    <select id="select" class="__test_focus __test_focus_visible"><option>全部</option></select>
    <textarea id="textarea" class="__test_focus __test_focus_visible"></textarea>
    <div class="securities-filter-section"><div class="sec-toolbar">
      <input id="security-input" class="__test_focus __test_focus_visible">
      <select id="security-select" class="__test_focus __test_focus_visible"><option>全部</option></select>
    </div></div>
    <div class="rule-row">
      <input id="rule-input" class="__test_focus __test_focus_visible">
      <select id="rule-select" class="__test_focus __test_focus_visible"><option>包含</option></select>
    </div>
    <input id="sub-name" class="sub-name __test_focus __test_focus_visible">
    <input id="checkbox" class="__test_focus __test_focus_visible" type="checkbox">
  `);
  const frame = token('frame').toLowerCase();

  for (const id of [
    'plain', 'file', 'select', 'textarea', 'security-input', 'security-select',
    'rule-input', 'rule-select', 'sub-name', 'checkbox',
  ]) {
    const control = dom.window.document.getElementById(id);
    const computed = dom.window.getComputedStyle(control);
    assert.equal(computed.outline.toLowerCase(), `2px solid ${frame}`, `${id} focus line`);
    assert.equal(computed.outlineOffset, '-2px', `${id} focus line must replace, not stack outside, its border`);
    assert.equal(computed.boxShadow, 'none', `${id} must not regain the pale orange glow`);
  }

  assert.ok(contrast(token('frame'), token('card')) >= 3,
    'single dark focus line must remain visible on form controls');
});

test('UI5 暖米橘色票：橘色文字、鍵盤焦點的深色虛線與綠色按鈕維持可讀對比', () => {
  for (const background of ['bg', 'card', 'card-2']) {
    assert.ok(contrast(token('accent-ink'), token(background)) >= 4.5,
      `--accent-ink must keep 4.5:1 contrast on --${background}`);
  }
  assert.ok(contrast(token('accent-ink'), token('accent-soft')) >= 4.5,
    '--accent-ink must keep 4.5:1 contrast on orange soft state');
  assert.ok(contrast('#ffffff', token('action')) >= 4.5, 'primary button text contrast');
  assert.ok(contrast('#ffffff', token('action-hover')) >= 4.5, 'hovered primary button text contrast');
  assert.ok(contrast(token('accent'), token('bg')) >= 3, 'coin orange effect contrast on page');
  for (const background of ['bg', 'card', 'accent-soft']) assert.ok(contrast(token('frame'), token(background)) >= 3, `鍵盤焦點的虛線在 --${background} 上要看得出來`);
});

test('UI5 暖米橘色票：個股研究與訂閱的小字使用可讀深橘，裝飾保留錢幣原色', () => {
  for (const selector of [
    '.stock-kicker,\n.stock-eyebrow',
    '.stock-score-total',
    '.stock-fact-source a,\n.stock-derived-inputs a',
    '.stock-timeline-date span',
    '.stock-source-list a:hover',
  ]) {
    assert.match(ruleBody(stockResearch, selector), /color:\s*var\(--accent-ink\)/,
      `${selector} must use the readable coin-orange ink`);
  }

  assert.match(ruleBody(stockResearch, '.stock-fact-popover'), /border-left:\s*2px solid var\(--accent\)/);
  assert.match(ruleBody(stockResearch, '.stock-valuation-row.base'), /box-shadow:\s*inset 3px 0 0 var\(--accent\)/);
  assert.match(ruleBody(stockResearch, '.stock-timeline li::before'), /background:\s*var\(--accent\)/);
  assert.doesNotMatch(stockResearch, lowContrastAccentText,
    'small stock-research text must not fall back to the lower-contrast coin orange');
  assert.doesNotMatch(bankAccounts, lowContrastAccentText,
    'small bank-account text must use the readable coin-orange ink');
  assert.doesNotMatch(cards, lowContrastAccentText,
    'small card-tracking text must use the readable coin-orange ink');
  assert.doesNotMatch(insurance, lowContrastAccentText,
    'small insurance text must use the readable coin-orange ink');
  assert.doesNotMatch(subscriptionsCss, lowContrastAccentText,
    'small subscription text must use the readable coin-orange ink');
  assert.doesNotMatch(securitiesCss, lowContrastAccentText,
    'small securities text must use the readable coin-orange ink');
  assert.match(subscriptions, /st === 'ending' \? 'color:var\(--accent-ink\)'/);
  assert.doesNotMatch(subscriptions, /color:var\(--accent\)/,
    'subscription inline text must use the readable coin-orange ink');
});

test('全站沒有橘色的外框線：彈出的視窗、按鈕、連結、頁籤都一樣（擁有者 2026-12-20）', () => {
  const dir = new URL('../public/', import.meta.url), files = readdirSync(dir).filter(name => name.endsWith('.css'));
  const outlines = files.flatMap(name => (readFileSync(new URL(name, dir), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '').match(/outline(?:-color)?:[^;}]*/g) ?? []).map(rule => `${name}：${rule}`));
  assert.ok(outlines.length > 5, '沒有抓到外框的寫法，這一題等於沒比');
  assert.deepEqual(outlines.filter(rule => /accent|#dc5818|#b2430c|#8f3106|orange/i.test(rule)), []);
});
