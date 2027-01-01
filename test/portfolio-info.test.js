import { test } from 'node:test';
import assert from 'node:assert/strict';
import { disciplineInfoHtml, regionInfoHtml, totalValueInfoHtml } from '../public/modules/portfolio-info.js';

const formatMoney = value => `${value / 10_000} 萬`;

test('投資說明｜總市值列出股債金，並明說不含現金與融資', () => {
  const html = totalValueInfoHtml({
    total: 4_000_000,
    equity: 2_000_000,
    bond: 1_500_000,
    gold: 500_000
  }, { formatMoney });

  assert.match(html, /總市值 ＝ 股票市值 \+ 債券市值 \+ 黃金市值/);
  assert.match(html, /400 萬 ＝ 股票 200 萬 \+ 債券 150 萬 \+ 黃金 50 萬/);
  assert.match(html, /不包含現金，也不扣除融資/);
});

test('投資說明｜持股曝險講得出怎麼拆、門檻、資料日期；沒有 ETF 就不放空清單', () => {
  const escapeHtml = (/** @type {any} */ value) => String(value).replaceAll('<', '&lt;');
  const html = regionInfoHtml([{ symbol: 'A<B', note: '', split: '美國 71.1%、其他 28.9%', asOf: '2026-10-30' }, { symbol: 'CC', note: '倫敦', split: '日本', asOf: '' }], 5, { escapeHtml });
  assert.match(html, /佔股票部位 5% 以上的/);
  assert.match(html, /<b>A&lt;B<\/b>：美國 71\.1%、其他 28\.9%<span class="muted">（2026\/10\/30 的資料）/);
  assert.match(html, /<b>CC<\/b>（倫敦）：日本<\/li>/, '沒有日期就不寫日期，不留空括號；同代號的講明是哪一檔');
  assert.doesNotMatch(regionInfoHtml([], 5, { escapeHtml }), /你手上的 ETF 怎麼拆/);
});

test('投資說明｜紀律檢查維持淨資產、穿透、軟上限與生存優先口徑', () => {
  const html = disciplineInfoHtml({
    stock: 5,
    equity: 90,
    country: 15,
    china: 12,
    lev: 1.3,
    maint: 25
  });

  assert.match(html, /% 淨資產/);
  assert.match(html, /國家曝險採<b>穿透<\/b>計算/);
  assert.match(html, /還沒選國家的持股沒算進去/);
  assert.match(html, /認不得的公司，層要選「個股」才算/);
  assert.match(html, /系統認得是同一家公司的兩個代號（例如 GOOG 和 GOOGL），合起來算；認不得的，各算各的/);
  assert.match(html, /軟上限/);
  assert.match(html, /單一個股 5%・股票總曝險 90%・單一國家 15%（中國 12%）・IB 融資槓桿 1\.3x/);
  assert.match(html, /維持保證金率（25%/);
  assert.match(html, /即時自動強制平倉，不打電話、無寬限期/);
  assert.match(html, /要一個在所有環境都活著的系統/);
});
