import { test } from 'node:test';
import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';
import {
  companiesSection,
  disciplineSection,
  fxSection,
  holdingsDonut,
  layerSection,
  LAYERS,
  LAYER_ORDER,
  regionSection
} from '../public/modules/portfolio-visuals.js';

const escapeHtml = (value) => String(value ?? '').replace(/[&<>"']/g, char => ({
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
}[char] || char));
const formatters = {
  escapeHtml,
  formatMoney: value => `${Number(value).toFixed(0)} 元`,
  formatPercent: (value, digits = 1) => `${Number(value).toFixed(digits)}%`
};

/** 國家金額 → 紀律檢查要的形狀（每一國的來源寫成同一檔 ETF）。 @param {Record<string, number>} map */
const sourcesOf = (map) => Object.fromEntries(Object.entries(map).map(([region, v]) => [region, { v, src: { ETF: v } }]));
/** 每一列滑過的明細：列名 → 一行一個字串（「哪一檔＝多少錢」，小標題照原文）。 @param {string} html */
const tipsOf = (html) => {
  const { document } = new JSDOM(html).window;
  return Object.fromEntries([...document.querySelectorAll('.rrow')].map(row => {
    assert.equal(row.getAttribute('tabindex'), '0', '鍵盤也要停得到');
    assert.ok(row.classList.contains('tip-row'), '樣式靠這個 class 認出是哪一列的明細');
    assert.ok(!row.hasAttribute('title'), '不跟瀏覽器自己的提示疊在一起');
    const name = row.querySelector('.rlabel, .nowrap').textContent.trim();
    return [name, row.querySelector('.bar-tip') && [...row.querySelectorAll('.bar-tip > *')].map(node => [...node.children].map(c => c.textContent).join('＝') || node.textContent)];
  }));
};

const cssRules = [...new JSDOM(`<style>${readFileSync(new URL('../public/styles.css', import.meta.url), 'utf8')}</style>`).window.document.styleSheets[0].cssRules];
/**
 * 拿 styles.css 裡真正的選擇器算：滑鼠停在 target 上（或鍵盤停在它上面）時，那一列的明細開不開。
 * jsdom 沒有滑鼠位置，所以把 `:hover`／`:focus-visible` 換成記號屬性；真瀏覽器裡 `:hover` 會連祖先一起算，這裡照做。
 * @param {Element} row @param {Element} target @param {'hover'|'focus-visible'} how
 */
const tipOpens = (row, target, how) => {
  const doc = row.ownerDocument;
  const openers = cssRules.filter(rule => rule.style?.display && rule.style.display !== 'none' && /\.bar-tip(?![\w-])/.test(rule.selectorText));
  assert.ok(openers.length, '樣式裡找得到打開明細的規則');
  for (let node = target; node; node = how === 'hover' ? node.parentElement : null) node.setAttribute(`data-${how}`, '');
  const open = openers.some(rule => [...doc.querySelectorAll(rule.selectorText.replace(/:(hover|focus-visible)/g, '[data-$1]'))].includes(row.querySelector('.bar-tip')));
  doc.querySelectorAll(`[data-${how}]`).forEach(node => node.removeAttribute(`data-${how}`));
  return open;
};

test('投資視覺｜明細只在滑鼠停在長條填色的那一段才跳出；文字、數字、沒填色的底都不跳，鍵盤停在那一列照樣看得到', () => {
  const caps = { equity: 50, stock: 5, china: 0, country: 15, lev: 1.3, maint: 25 };
  const rows = [{ symbol: 'AAPL', layer: 'stock', currency: 'USD', valueTwd: 60 }, { symbol: 'CSPX', layer: 'core', currency: 'USD', valueTwd: 300 }];
  const regions = { 美國: { v: 300, src: { CSPX: 300 } }, 中國: { v: 60, src: { AAPL: 60 } } };
  const cards = {
    紀律檢查: disciplineSection(rows, regions, 360, 600, 1.4, caps, 500, 80, formatters),
    幣別曝險: fxSection(rows, [{ name: '貸款', type: 'loan', currency: 'TWD', balance: 90 }], { USD: 1, TWD: 1 }, formatters),
    持股曝險: regionSection(regions, 360, formatters),
    持股公司: companiesSection(rows, 360, formatters)
  };
  for (const [card, html] of Object.entries(cards)) {
    const { document } = new JSDOM(html).window;
    const list = [...document.querySelectorAll('.tip-row')];
    assert.ok(list.length >= 2, `${card}有列可以測`);
    for (const row of list) {
      const where = `${card}｜${row.firstElementChild.textContent.trim()}`;
      const bar = row.querySelector('.rbar, .cap-bar');
      const filled = [...bar.children].filter(node => !node.classList.contains('cb-mark'));
      assert.ok(filled.length && filled.every(node => parseFloat(node.style.width) > 0), `${where}：有填色的段落`);
      filled.forEach(node => assert.equal(tipOpens(row, node, 'hover'), true, `${where}：停在填色上要跳`));
      [row, ...row.querySelectorAll('*')].filter(node => !filled.includes(node) && !node.closest('.bar-tip'))
        .forEach(node => assert.equal(tipOpens(row, node, 'hover'), false, `${where}：停在「${node.className || node.tagName}」不該跳`));
      assert.equal(tipOpens(row, row, 'focus-visible'), true, `${where}：鍵盤停在那一列要看得到`);
    }
  }
  // 滑鼠實際打到哪個元素，jsdom 算不出來：超過上限時黑線疊在顏色上，要靠這一條讓滑鼠穿過去。
  assert.equal(cssRules.find(rule => rule.selectorText === '.cap-bar .cb-mark')?.style.getPropertyValue('pointer-events'), 'none');
});

test('投資視覺｜很短的長條至少畫成小圓點（滑鼠才對得準），金額是零的不畫', () => {
  const caps = { equity: 90, stock: 5, china: 15, country: 15, lev: 1.3, maint: 25 };
  const rows = [{ symbol: 'CSPX', layer: 'core', currency: 'USD', valueTwd: 1e7 }, { symbol: 'SMALLCO', layer: 'stock', currency: 'USD', valueTwd: 30 },   // ETF 成分表沒有的代號，加總後才真的是小金額
    ...[0.1, 0.2, -0.3].map(valueTwd => ({ symbol: 'NVO', layer: 'stock', currency: 'USD', valueTwd })), { symbol: 'OVERCO', layer: 'stock', currency: 'USD', valueTwd: 510000 }];   // NVO 加起來是極小的浮點尾差，不是剛好零
  const region = (/** @type {number} */ v) => ({ v, src: { CSPX: v } });
  const accounts = [{ name: '英鎊戶', type: 'cash', currency: 'GBP', balance: 30 }, { name: '日圓戶', type: 'cash', currency: 'JPY', balance: 0.1 }, { name: '日圓戶二', type: 'cash', currency: 'JPY', balance: 0.2 }, { name: '日圓借款', type: 'loan', currency: 'JPY', balance: 0.3 }];
  assert.notEqual(0.1 + 0.2 - 0.3, 0, '對照：這組數字相抵後真的留下尾差');
  const fillOf = (/** @type {string} */ html, /** @type {string} */ name, selector = '.tip-fill') => {
    const { document } = new JSDOM(html).window;
    const row = [...document.querySelectorAll('.tip-row')].find(item => item.firstElementChild.textContent.replace(/^\d+/, '').trim() === name);
    assert.ok(row, `找得到「${name}」那一列`);
    const fill = row.querySelector(selector);
    return fill && cssRules.filter(rule => rule.style?.getPropertyValue('min-width') && [...document.querySelectorAll(rule.selectorText)].includes(fill)).map(rule => rule.style.getPropertyValue('min-width')).join();
  };
  const fxCard = fxSection(rows, accounts, { USD: 1, GBP: 1, JPY: 1, TWD: 1 }, formatters);
  const discipline = disciplineSection(rows, {}, 1e7, 1e7, 1, caps, 0, 0, formatters);
  assert.equal(fillOf(fxCard, 'GBP'), '8px');
  assert.equal(fillOf(fxCard, 'JPY'), null, '存款跟借款相抵成零');
  assert.equal(fillOf(regionSection({ 美國: region(1e7), 中國: region(30) }, 1e7, formatters), '中國'), '8px');
  assert.equal(fillOf(companiesSection(rows, 1e7, formatters), 'SMALLCO'), '8px');
  assert.equal(fillOf(discipline, 'SMALLCO'), '8px');
  assert.equal(fillOf(discipline, 'NVO'), null, '買進跟放空相抵成零');
  assert.equal(fillOf(discipline, 'OVERCO', '.cb-over'), '', '超過上限的紅段不給最短寬度：撐寬會把超過多少畫大');
});

test('投資視覺｜紀律檢查鎖住上限、斷頭距離、零上限與文字消毒', () => {
  const rows = [
    { symbol: '<AAPL>', layer: 'stock', valueTwd: 20 },
    { symbol: 'CSPX', layer: 'core', valueTwd: 60 }
  ];
  const caps = { equity: 90, stock: 5, china: 0, country: 15, lev: 1.3, maint: 25 };
  const html = disciplineSection(rows, sourcesOf({ 美國: 60, 中國: 10 }), 80, 100, 1.4, caps, 100, 30, formatters);

  assert.match(html, /股票總曝險[\s\S]*80\.0%[\s\S]*90%/);
  assert.match(html, /&lt;AAPL&gt;[\s\S]*20\.0%[\s\S]*5%[\s\S]*凍結/);
  assert.match(html, /中國（穿透）[\s\S]*cb-over[\s\S]*10\.0%[\s\S]*0%/);
  assert.match(html, /IB 融資槓桿[\s\S]*1\.40x[\s\S]*1\.3x[\s\S]*停借/);
  assert.match(html, /再跌\s*<b[^>]*>60%<\/b>/);
  assert.match(html, /維持率到 35%，距離縮到 54%/);
  assert.doesNotMatch(html, /<AAPL>/);
  assert.equal(disciplineSection(rows, {}, 80, 0, 1, caps, 0, 0, formatters), '');
});

test('投資視覺｜紀律檢查：上限設成 0 的時候，長條紅不紅跟標籤一樣；淨值為負的槓桿寫停借，也是紅的', () => {
  const caps = { equity: 90, stock: 5, china: 0, country: 15, lev: 0, maint: 25 };
  const read = (/** @type {number} */ china, /** @type {number} */ leverage) => {
    const { document } = new JSDOM(disciplineSection([], sourcesOf({ 中國: china }), 0, 100_000, leverage, caps, 0, 30, formatters)).window;
    return ['中國（穿透）', 'IB 融資槓桿'].map(name => { const row = document.querySelector(`.rrow[data-bar="${name}"]`); return [row?.querySelector('.rv-val')?.textContent, row?.querySelector('.rv-tag')?.textContent, Boolean(row?.querySelector('.cb-over'))]; });
  };
  assert.deepEqual(read(104.4 + 202.8 - 307.2, Infinity), [['0.0%', '✓', false], ['∞', '停借', true]]);
  assert.deepEqual(read(7_000, 1), [['7.0%', '凍結', true], ['1.00x', '停借', true]]);
});

test('投資視覺｜斷頭距離旁邊寫明股票與借款各是哪天的；沒有借款就沒有這一句', () => {
  const caps = { equity: 90, stock: 5, china: 0, country: 15, lev: 1.3, maint: 25 }, basis = '股票照最近一次抓到的股價算，借款是 11/20 同步的。';
  const said = loan => disciplineSection([], {}, 80, 100, 1.4, caps, 100, loan, formatters, basis);
  assert.match(said(30), /會觸及強平線[\s\S]*股票照最近一次抓到的股價算，借款是 11\/20 同步的。若 IB 危機時/);
  assert.doesNotMatch(said(0), /同步/);
});

test('投資視覺｜已經低於強平線就直說，不可以寫成「再跌 0% 會觸及」', () => {
  const caps = { equity: 90, stock: 5, china: 0, country: 15, lev: 1.3, maint: 25 };
  const said = loan => disciplineSection([], {}, 80, 100, 4, caps, 100, loan, formatters).replace(/<[^>]+>/g, '').replace(/\s+/g, ' ');
  assert.match(said(74), /市值再跌 1% 會觸及強平線（維持率 25%）/, '前提：淨值還有 26%');
  assert.match(said(76), /斷頭距離：已經低於強平線（維持率 25%），隨時會被自動強制賣出，請馬上登入 IBKR 確認。/);
  assert.doesNotMatch(said(76), /再跌|距離縮到/);
});

test('投資視覺｜斷頭距離的評語跟括號裡的 −57% 對得上：未滿 57% 不可說有餘裕，四捨五入印成 57% 也一樣', () => {
  const caps = { equity: 90, stock: 5, china: 15, country: 15, lev: 5, maint: 25 };
  const block = (/** @type {number} */ loan) => disciplineSection([{ symbol: 'CSPX', layer: 'core', valueTwd: 100 }], {}, 100, 100, 1.5, caps, 100, loan, formatters);
  assert.match(block(38), /49%<\/b>[\s\S]*偏緊：撐不過 2008 級回檔/);
  assert.match(block(33), /56%<\/b>[\s\S]*還有一段距離，但撐不過 2008 級回檔（−57%）/);
  assert.doesNotMatch(block(33), /尚有餘裕/);
  assert.match(block(32.7), /56%<\/b>[\s\S]*還有一段距離/);   // 56.4%
  assert.match(block(32.4), /57%<\/b>[\s\S]*還有一段距離，但撐不過/, '真的跌 57% 時已經碰到強平線');   // 56.8%
  assert.match(block(32), /尚有餘裕（2008 級回檔 −57%）/);   // 57.3%
});

test('投資視覺｜同一個股拆成多列時只顯示一列合計曝險，與凍結判斷一致', () => {
  const html = disciplineSection([
    { symbol: 'AAPL', layer: 'stock', valueTwd: 3 },
    { symbol: ' aapl ', layer: 'stock', valueTwd: 3 }
  ], {}, 6, 100, 1, { equity: 90, stock: 5, china: 15, country: 15, lev: 1.3, maint: 25 }, 0, 0, formatters);

  assert.deepEqual(tipsOf(html).AAPL, ['直接持有', 'AAPL＝6 元']);
  assert.equal([...new JSDOM(html).window.document.querySelectorAll('.cap-row > .nowrap')].filter(n => n.textContent === 'AAPL').length, 1);
  assert.match(html, /AAPL[\s\S]*6\.0%[\s\S]*5%[\s\S]*凍結/);
});

test('投資視覺｜紀律檢查把同一家公司的兩個代號合成一列，滑過看得到各多少錢；打得跟稱呼一樣的代號、撞名的另一家都自己一列', () => {
  const html = (/** @type {any[]} */ rows, stock = 5) => disciplineSection(rows, {}, 0, 100, 1, { equity: 90, stock, china: 15, country: 15, lev: 1.3, maint: 25 }, 0, 0, formatters);
  /** 每一列：[稱呼, 佔比, 標籤, 滑過看到的]。 */
  const stocksIn = (/** @type {string} */ card) => card.split('<div class="rrow cap-row ').slice(2, -1).map(cell => [
    /<span class="nowrap">([^<]*)</.exec(cell)?.[1], /rv-val">([^<]*)</.exec(cell)?.[1], /rv-tag">([^<]*)</.exec(cell)?.[1],
    [...cell.matchAll(/bar-tip-line"><span>([^<]*)<\/span><span class="nowrap">([^<]*)</g)].map(m => `${m[1]} ${m[2]}`).join('、')]);
  const own = (/** @type {string} */ symbol, /** @type {number} */ valueTwd, over = {}) => ({ symbol, layer: 'stock', currency: 'USD', valueTwd, ...over });
  assert.deepEqual(stocksIn(html([own('GOOG', 3), own('GOOGL', 5), own('GOOGL＋GOOG', 1), own('TSM', 2.5), own('2330', 2.5, { currency: 'TWD' }), own('TSM', 0.5, { currency: 'GBP' })])), [
    ['GOOGL＋GOOG', '8.0%', '凍結', 'GOOGL 5 元、GOOG 3 元'],
    ['2330＋TSM', '5.0%', '✓', 'TSM 3 元、2330 3 元'],
    ['GOOGL＋GOOG', '1.0%', '✓', 'GOOGL＋GOOG 1 元'],
    ['TSM（GBP）', '0.5%', '✓', 'TSM（GBP） 1 元']
  ]);
  assert.deepEqual(stocksIn(html([own('GOOG', 1), own('GOOGL', 1)], 0)).map(row => row[2]), ['凍結'], '上限 0：有部位就算');
});

test('投資視覺｜幣別曝險維持底層資產拆解、負債方向與排序', () => {
  const rows = [
    { symbol: 'AAPL', layer: 'stock', currency: 'USD', valueTwd: 100 },
    { symbol: 'GLD', layer: 'gold', currency: 'USD', valueTwd: 20 }
  ];
  const accounts = [
    { type: 'cash', currency: 'USD', balance: 10 },
    { type: 'loan', currency: 'TWD', balance: 50 }
  ];
  const html = fxSection(rows, accounts, { USD: 2, TWD: 1 }, formatters);

  assert.ok(html.indexOf('USD') < html.indexOf('黃金'));
  assert.ok(html.indexOf('黃金') < html.indexOf('TWD'));
  assert.match(html, /120 元 ＝ 股票 100 元 ＋ 現金 20 元/);
  assert.match(html, /20 元 ＝ 黃金 20 元/);
  assert.match(html, /rval neg[\s\S]*-55\.6%/);
  assert.match(html, /註解：換算匯率＝上次抓到的（Yahoo，抓不到退備援 API）或預設值/);
});

test('投資視覺｜區域曝險依金額排序，沒有專屬色的國家不跟「其他」同色', () => {
  const html = regionSection(sourcesOf({ 美國: 60, 中國: 25, 印度: 15 }), 100, formatters);

  assert.ok(html.indexOf('美國') < html.indexOf('中國'));
  assert.ok(html.indexOf('中國') < html.indexOf('印度'));
  assert.match(html, /美國[\s\S]*60\.0%[\s\S]*60 元/);
  assert.match(html, /還沒選國家的放在「其他」/);
  const colorsOf = (region) => [...regionSection(sourcesOf({ [region]: 1 }), 1, formatters).matchAll(/background:([^";]+)"/g)].map(m => m[1]);
  assert.equal(colorsOf('荷蘭').length, 2, '圓點與長條各一個顏色');
  assert.equal(new Set(colorsOf('荷蘭')).size, 1, '圓點與長條同色');
  assert.notEqual(colorsOf('荷蘭')[0], colorsOf('其他')[0]);
});

test('投資視覺｜每一國的那一列帶著「哪幾檔、各多少錢」；「其他」講得出裡面有哪些國家', () => {
  const html = regionSection({
    美國: { v: 900, src: { CSPX: 700, '<b>X</b>': 200 } },
    荷蘭: { v: 30, src: { '<i>Y</i>': 10, XUSE: 20 } },
    其他: { v: 70, src: { EIMI: 70 } }
  }, 1000, formatters);
  const tips = tipsOf(html);
  assert.deepEqual(Object.keys(tips), ['美國', '其他']);
  assert.deepEqual(tips.美國, ['美國來自', 'CSPX＝700 元', '<b>X</b>＝200 元'], '代號是使用者打的字，只能當文字顯示');
  assert.deepEqual(tips.其他, ['不到 5% 的國家', '荷蘭 XUSE、<i>Y</i>＝30 元', '沒拆出國家的部分', 'EIMI＝70 元'], '小國也寫得出是哪幾檔，金額大的在前');
  assert.match(html, /其他<\/span>[\s\S]*10\.0%/);
});

test('投資視覺｜紀律檢查、幣別曝險、持股公司 Top 20 的每一列，滑過都講得出是哪幾檔、各多少錢', () => {
  const caps = { equity: 90, stock: 5, china: 15, country: 15, lev: 1.3, maint: 25 };
  const rows = [
    { symbol: '<b>X</b>', layer: 'stock', currency: 'USD', country: '丹麥', valueTwd: 60 },
    { symbol: 'CSPX', layer: 'core', currency: 'USD', valueTwd: 300 },
    { symbol: 'cspx', layer: 'core', currency: 'USD', valueTwd: 100 },
    { symbol: '00719B', layer: 'bond', currency: 'TWD', valueTwd: 70 },
    { symbol: 'IAU', layer: 'gold', currency: 'USD', valueTwd: 30 }
  ];
  const discipline = tipsOf(disciplineSection(rows, { 美國: { v: 400, src: { CSPX: 400 } }, 丹麥: { v: 60, src: { '<b>X</b>': 60 } } }, 460, 1000, 1.2, caps, 500, 80, formatters));
  assert.deepEqual(discipline, {
    股票總曝險: ['股票來自', 'CSPX＝400 元', '<B>X</B>＝60 元'],
    '<B>X</B>': ['直接持有', '<B>X</B>＝60 元'],
    '丹麥（直接持有）': ['丹麥來自', '<b>X</b>＝60 元'],
    'IB 融資槓桿': ['IB 帳戶', '持股＝500 元', '借款＝80 元']
  });
  const accounts = [{ name: '<i>活存</i>', type: 'cash', currency: 'TWD', balance: 40 }, { name: '房貸', type: 'loan', currency: 'TWD', balance: 90 }, { name: '零元戶', type: 'cash', currency: 'TWD', balance: 0 }, { name: '美元戶', type: 'cash', currency: 'USD', balance: 5 }];
  assert.deepEqual(tipsOf(fxSection(rows, accounts, { USD: 2, TWD: 1 }, formatters)), {
    USD: ['持股', 'CSPX＝400 元', '00719B＝70 元', '<B>X</B>＝60 元', '帳戶', '美元戶＝10 元'],
    黃金: ['持股', 'IAU＝30 元'],
    TWD: ['帳戶', '<i>活存</i>＝40 元', '房貸＝-90 元']
  }, '美元債 ETF 算在美元；負債是負數、零元的不列');
  assert.deepEqual(tipsOf(companiesSection([{ symbol: 'AAPL', layer: 'stock', currency: 'USD', valueTwd: 100 }, { symbol: 'CSPX', layer: 'core', valueTwd: 100 }], 200, formatters))['1蘋果'], ['蘋果來自', 'AAPL＝100 元', 'CSPX＝8 元']);
  assert.deepEqual(tipsOf(companiesSection(rows, 460, formatters))['1<B>X</B>'], ['<B>X</B>來自', '<B>X</B>＝60 元'], '小標題裡也可能有使用者打的字');
  assert.deepEqual(tipsOf(disciplineSection([], {}, 0, 1000, 1, caps, 0, 0, formatters)), { 股票總曝險: null, 'IB 融資槓桿': null }, '沒有東西可列就不出現空卡片');
});

test('投資視覺｜紀律檢查：小國收成一句；超過上限的再小也有自己的一行，中國固定有一行', () => {
  const caps = { equity: 90, stock: 50, china: 15, country: 15, lev: 1.3, maint: 25 };
  const map = { 美國: 900, 日本: 60, 中國: 3, 英國: 22, 丹麥: 15 };
  const labels = (/** @type {string} */ html) => [...new JSDOM(html).window.document.querySelectorAll('.cap-row .nowrap')].map(n => n.textContent.trim()).filter(t => t.includes('（'));
  const html = disciplineSection([], sourcesOf(map), 1000, 1000, 1, caps, 0, 0, formatters);
  assert.deepEqual(labels(html).map(t => t.split('（')[0]), ['日本', '中國']);
  assert.match(html, /英國 2\.2%、丹麥 1\.5%：佔比小，都在上限內。/);
  const tight = disciplineSection([], sourcesOf(map), 1000, 1000, 1, { ...caps, country: 2 }, 0, 0, formatters);
  assert.deepEqual(labels(tight).map(t => t.split('（')[0]), ['日本', '英國', '中國'], '2.2% 超過 2% 的上限，不可以收進「都在上限內」');
  assert.doesNotMatch(disciplineSection([], sourcesOf({ 美國: 900, 日本: 60 }), 960, 1000, 1, caps, 0, 0, formatters), /都在上限內/);
  assert.ok(20.79 / 630 * 100 > 3.3, '前提：直接除成百分比，剛好 3.3% 的會多一點點');
  assert.match(disciplineSection([], sourcesOf({ 美國: 600, 英國: 20.79 }), 620.79, 630, 1, { ...caps, country: 3.3 }, 0, 0, formatters), /英國 3\.3%：佔比小，都在上限內。/, '剛好等於上限的，也還在上限內');
});

/** 紀律檢查的每一列：列名 → [占比/上限, 標籤, 有沒有紅色那一段]。 @param {string} html */
const capRows = (html) => Object.fromEntries([...new JSDOM(html).window.document.querySelectorAll('.cap-row')].map(row => {
  const text = (/** @type {string} */ selector) => row.querySelector(selector).textContent.trim();
  return [text('.nowrap').split('（')[0], [`${text('.rv-val')}/${text('.rv-cap')}`, text('.rv-tag'), Boolean(row.querySelector('.cb-over'))]];
}));

test('投資視覺｜紀律檢查：剛好等於上限是 ✓、沒有紅色那一段；多一點點、印出來是同一個數字就標「剛超過」、有紅色', () => {
  /** 淨資產 100 元；四種上限都剛好用滿，再多 extra 元；槓桿一直剛好在上限。 @param {number} extra */
  const card = (extra) => {
    const { 'IB 融資槓桿': leverage, ...rows } = capRows(disciplineSection([{ symbol: 'TSLA', layer: 'stock', valueTwd: 7 + extra }], sourcesOf({ 美國: 7, 台灣: 14 + extra, 中國: 28 + extra }), 55 + extra, 100, 1,
      { equity: 55, stock: 7, china: 28, country: 14, lev: 1, maint: 25 }, 0, 0, formatters));
    assert.deepEqual(leverage, ['1.00x/1x', '✓', false]);
    return rows;
  };
  assert.deepEqual(card(0), { 股票總曝險: ['55.0%/55%', '✓', false], TSLA: ['7.0%/7%', '✓', false], 中國: ['28.0%/28%', '✓', false], 台灣: ['14.0%/14%', '✓', false] });
  assert.deepEqual(card(0.04), { 股票總曝險: ['55.0%/55%', '剛超過', true], TSLA: ['7.0%/7%', '剛超過', true], 中國: ['28.0%/28%', '剛超過', true], 台灣: ['14.0%/14%', '剛超過', true] });
  assert.deepEqual(card(0.07), { 股票總曝險: ['55.1%/55%', '凍結', true], TSLA: ['7.1%/7%', '凍結', true], 中國: ['28.1%/28%', '凍結', true], 台灣: ['14.1%/14%', '凍結', true] }, '看得出差別的照舊');
});

test('投資視覺｜紀律檢查：印一位小數會比上限小就多印幾位；沒超過的照印一位；上限 0 時一分錢也標「剛超過」', () => {
  const tsla = (/** @type {number} */ valueTwd, /** @type {number} */ stock, netWorth = 100) => capRows(disciplineSection([{ symbol: 'TSLA', layer: 'stock', valueTwd }], {}, 0, netWorth, 1,
    { equity: 90, stock, china: 15, country: 15, lev: 1.3, maint: 25 }, 0, 0, formatters)).TSLA;
  assert.deepEqual(tsla(5.04, 5.03), ['5.04%/5.03%', '凍結', true], '不可以寫成 5.0% 超過 5.03%');
  assert.deepEqual(tsla(5.0349, 5.03), ['5.03%/5.03%', '剛超過', true]);
  assert.deepEqual(tsla(5.02, 5.03), ['5.0%/5.03%', '✓', false]);
  assert.deepEqual(tsla(500_000.01, 5, 10_000_000), ['5.0%/5%', '剛超過', true], '一千萬裡多一分錢也是超過');
  assert.deepEqual([tsla(0.01, 0, 10_000_000), tsla(0, 0, 10_000_000)], [['0.0%/0%', '剛超過', true], ['0.0%/0%', '✓', false]]);
});

test('投資視覺｜紀律檢查：超過的那一段紅色照超過幾成畫，最多畫到底', () => {
  const red = (/** @type {number} */ valueTwd) => /class="cb-over tip-fill" style="width:([\d.]+)%"/.exec(disciplineSection([{ symbol: 'TSLA', layer: 'stock', valueTwd }], {}, 0, 100, 1,
    { equity: 90, stock: 10, china: 15, country: 15, lev: 1.3, maint: 25 }, 0, 0, formatters))?.[1];
  assert.deepEqual([red(10), red(11), red(14), red(70)], [undefined, '7.0', '28.0', '30.0']);
  const borrowed = disciplineSection([], {}, 0, 100, Infinity, { equity: 90, stock: 10, china: 15, country: 15, lev: 1.3, maint: 25 }, 100, 100, formatters);
  assert.equal(/class="cb-over tip-fill" style="width:([\d.]+)%"/.exec(borrowed)?.[1], '30.0', '借款跟市值一樣多、算不出倍數：也畫到底');
});

test('投資視覺｜紀律檢查：小國剛好等於上限，照樣收進「都在上限內」那一句；多一分錢就自己一行', () => {
  /** 淨資產 1,000 元，丹麥的上限 1.4%。 @param {number} value */
  const denmark = (value) => {
    const html = disciplineSection([], sourcesOf({ 美國: 900, 丹麥: value }), 1000, 1000, 1, { equity: 100, stock: 5, china: 15, country: 1.4, lev: 1.3, maint: 25 }, 0, 0, formatters);
    return [capRows(html).丹麥, /<p class="muted small"[^>]*>([^<]*都在上限內。)/.exec(html)?.[1]];
  };
  assert.deepEqual(denmark(14), [undefined, '丹麥 1.4%：佔比小，都在上限內。']);
  assert.deepEqual(denmark(14.01), [['1.4%/1.4%', '剛超過', true], undefined]);
});

test('投資視覺｜公司穿透維持來源、排行、涵蓋率與空狀態', () => {
  const rows = [
    { symbol: 'AAPL', layer: 'stock', valueTwd: 100 },
    { symbol: 'CSPX', layer: 'core', valueTwd: 100 }
  ];
  const html = companiesSection(rows, 200, formatters);

  assert.match(html, /持股公司 Top 20/);
  assert.ok(html.indexOf('蘋果') < html.indexOf('輝達'));
  assert.match(html, /Top 20 合計約佔股票部位 68\.0%/);
  assert.equal(companiesSection(rows, 0, formatters), '');
  assert.equal(companiesSection([{ symbol: 'XUSE', valueTwd: 100 }], 100, formatters), '');
});

test('投資視覺｜分層設定、顯示順序與高低狀態維持原口徑', () => {
  const html = layerSection({ core: 50, satellite: 25, stock: 10, bond: 15, gold: 0 }, 100, formatters);

  assert.deepEqual(LAYER_ORDER, ['core', 'satellite', 'stock', 'bond', 'gold']);
  assert.equal(LAYERS.core.label, '核心（美股）');
  const body = html.slice(html.indexOf('<tbody>'));
  assert.ok(body.indexOf('核心（美股）') < body.indexOf('衛星'));
  assert.ok(body.indexOf('衛星') < body.indexOf('個股'));
  assert.match(html, /核心（美股）[\s\S]*50\.0%[\s\S]*45–65%[\s\S]*符合/);
  assert.match(html, /衛星[\s\S]*25\.0%[\s\S]*8–20%[\s\S]*偏高/);
  assert.match(html, /黃金[\s\S]*0\.0%[\s\S]*0–10%[\s\S]*符合/);
});

test('投資視覺｜持股圓環依市值排序、保留總額且代號不可成為 HTML', () => {
  assert.equal(holdingsDonut([], 0, formatters), '');
  const html = holdingsDonut([
    { symbol: '<img src=x onerror=alert(1)>', valueTwd: 25 },
    { symbol: 'CSPX', valueTwd: 75 }
  ], 100, formatters);

  assert.match(html, /aria-label="持股佔比圓環圖"/);
  assert.ok(html.indexOf('CSPX') < html.indexOf('&lt;img src=x onerror=alert(1)&gt;'));
  assert.match(html, /CSPX\s+75 元（75\.0%）/);
  assert.match(html, />100 元<\/text>[\s\S]*>總市值<\/text>/);
  assert.doesNotMatch(html, /<img /);
});

// 逐列讀 rv-tag：跨列的 [\s\S]* 正規式只驗得到「超標列有凍結」，驗不到「上限內是 ✓」與邊界（等於上限不算超過）。
test('紀律檢查：逐列判讀——在上限內顯示 ✓、剛好等於上限不算超過、只有超過才凍結／停借', () => {
  // 淨值 200、金額與百分比刻意不同數：分得出「值÷淨值×100 再比上限」與「拿原值直接比上限」（淨值 100 時兩者同數、分不出）
  const NET = 200;
  const rows = [
    { symbol: 'AAPL', layer: 'stock', valueTwd: 40 },   // 40/200＝20% > 5% → 凍結
    { symbol: 'MSFT', layer: 'stock', valueTwd: 10 },   // 10/200＝5% = 5% → ✓（邊界；拿原值比會變凍結）
    { symbol: 'NVDA', layer: 'stock', valueTwd: 4 },    // 4/200＝2% < 5% → ✓
    { symbol: 'CSPX', layer: 'core', valueTwd: 120 }
  ];
  const caps = { equity: 90, stock: 5, china: 15, country: 15, lev: 1.3, maint: 25 };
  const tagsOf = (html) => {
    const cells = html.split('<div class="rrow cap-row ').slice(1);
    return (label) => {
      const r = cells.find((c) => c.includes(`<span class="nowrap">${label}</span>`));
      assert.ok(r, `找不到「${label}」那一列`);
      return (/rv-tag">([^<]*)</.exec(r) || [])[1];
    };
  };
  const tag = tagsOf(disciplineSection(rows, sourcesOf({ 美國: 120, 中國: 20 }), 174, NET, 1.2, caps, 200, 60, formatters));
  assert.equal(tag('股票總曝險'), '✓', '174/200＝87% < 90% 不可凍結（拿原值 174 比 90 會變凍結）');
  assert.equal(tag('AAPL'), '凍結', '20% > 5% 要凍結');
  assert.equal(tag('MSFT'), '✓', '剛好等於上限（5% / 5%）不算超過');
  assert.equal(tag('NVDA'), '✓', '2% < 5% 不可凍結');
  assert.equal(tag('中國（穿透）'), '✓', '10% < 15% 不可凍結');
  assert.equal(tag('IB 融資槓桿'), '✓', '1.2x < 1.3x 不可停借');
  // 反向：同一份資料、把上限壓低／槓桿拉高 ⇒ 該列要翻成凍結／停借（證明判斷真的看 caps）
  const tag2 = tagsOf(disciplineSection(rows, sourcesOf({ 美國: 120, 中國: 20 }), 174, NET, 1.4, { ...caps, china: 5 }, 200, 60, formatters));
  assert.equal(tag2('中國（穿透）'), '凍結', '10% > 5% 要凍結');
  assert.equal(tag2('IB 融資槓桿'), '停借', '1.4x > 1.3x 要停借');
  assert.equal(tag2('股票總曝險'), '✓', '沒動到的列不受影響');
  const near = (/** @type {number} */ leverage) => tagsOf(disciplineSection(rows, sourcesOf({ 美國: 120, 中國: 20 }), 174, NET, leverage, caps, 200, 60, formatters))('IB 融資槓桿');
  assert.deepEqual([near(1.2999), near(1.3), near(1.3003), near(1.31), near(Infinity)], ['✓', '✓', '剛超過', '停借', '停借'], '剛好 1.3x 不算超過；印出來跟上限同一個數字、實際超過一點點的，標「剛超過」');
  assert.match(disciplineSection(rows, sourcesOf({ 美國: 120, 中國: 20 }), 174, NET, Infinity, caps, 200, 200, formatters), /<span class="rv-val">∞<\/span>/, '借款跟市值一樣多：不可以印成 Infinityx');
});
