import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  capeBodyHtml,
  capeInfoOf,
  capePercentile,
  fxGaugeHtml,
  signalsBodyHtml,
  SIGNALS_INFO_HTML
} from '../public/modules/portfolio-valuation.js';
import { TIER_LABELS, TIER_RANGE_TEXT, US_RATIO } from '../public/modules/signal-tiers.js';

const escapeHtml = (value) => String(value ?? '').replace(/[&<>"']/g, char => ({
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
})[char]);
const formatPercent = (value, digits = 1) => (Number(value) || 0).toFixed(digits) + '%';
const formatters = { escapeHtml, formatPercent };

test('投資估值｜休眠匯率儀表維持區間、色票、標記與調整入口', () => {
  const html = fxGaugeHtml({ USD: 30.5 }, { fxLow: 28, fxHigh: 32 });

  assert.match(html, /美元／台幣/);
  assert.match(html, />30\.50<\/span>/);
  assert.match(html, /width:25\.0%;background:#5A8FD3/);
  assert.match(html, /width:50\.0%;background:#bdb8ab/);
  assert.match(html, /width:25\.0%;background:#6FA75F/);
  assert.match(html, /gauge-marker" style="left:56\.3%"/);
  assert.match(html, /id="fxBandEdit">區間調整/);
  assert.match(html, /（換美元區）/);
  assert.match(html, /（換台幣區）/);
});

test('投資估值｜休眠匯率儀表超出 26–34 時，標記夾在軸的兩端', () => {
  assert.match(fxGaugeHtml({ USD: 20 }, {}), /gauge-marker" style="left:0\.0%"/);
  assert.match(fxGaugeHtml({ USD: 40 }, {}), /gauge-marker" style="left:100\.0%"/);
});

test('投資估值｜CAPE 分位、規則帶與列印摘要共用同一口徑', () => {
  assert.equal(capePercentile(4.8), 0);
  assert.equal(capePercentile(16.9), 50);
  assert.equal(capePercentile(44.2), 100);
  assert.equal(capePercentile(60), 100);

  const info = capeInfoOf({ value: 30 });
  assert.equal(info?.value, 30);
  assert.equal(Math.round(info?.percentile || 0), 92);
  assert.equal(info?.label, '偏高—節制 QQQM，新資金以 CSPX／債券為主');
  assert.equal(capeInfoOf({ value: 0 }), null);
  assert.equal(capeInfoOf(null), null);
});

test('投資估值｜五市場摘要維持美股股債比、區域加碼與重壓順序', () => {
  const html = signalsBodyHtml({ signals: {
    china: 9.9,
    japan: 1.1,
    korea: 0.95,
    taiwanYield: 4.6
  } }, { value: 20 }, { value: 1 }, formatters);

  assert.match(html, /建議股債比 80 : 20/); // ECY = 100/20 − 1 = 4 → 加碼
  assert.match(html, /美股 加碼/);
  assert.match(html, /重壓：中股/);
  assert.match(html, /加碼：日股、台股/);
  assert.match(html, /韓股（P\/B）[\s\S]*常態/);
  assert.match(html, /ECY <b>4\.0%<\/b>（CAPE 20\.0・實質利率 1\.00%）/);
});

test('投資估值｜缺 CAPE/利率誠實顯示退路，手動訊號不可注入 HTML', () => {
  const html = signalsBodyHtml({ signals: {
    china: '<img src=x onerror=alert(1)>'
  } }, null, null, formatters);

  assert.match(html, /美股 ECY 暫時無法計算/);
  assert.match(html, /CAPE 在下方估值儀表按「手動設定」填；實質利率按「更新區域數值」填/, '兩個缺的值要各指到填得到的地方');
  assert.match(html, /&lt;img src=x onerror=alert\(1\)&gt;/);
  assert.doesNotMatch(html, /<img /);
  assert.match(html, /未輸入/);
});

test('投資估值｜說明窗與儀表印出五個市場的三檔門檻，數字都來自 TIER_RANGE_TEXT', () => {
  const gauge = signalsBodyHtml({ signals: {} }, null, null, formatters);
  // 每個市場的門檻要寫在自己那一行，三檔的順序也要對
  const rows = { us: '美股（ECY）', china: '中股（', japan: '日股（', korea: '韓股（', taiwan: '台股（' };
  for (const [key, label] of Object.entries(rows)) {
    const row = gauge.split('<div class="rrow').find(part => part.includes(label)) || '';
    assert.ok(row.includes(`門檻 ${TIER_RANGE_TEXT[key].join('／')}`), `${label} 儀表：${row}`);
  }
  TIER_RANGE_TEXT.us.forEach((text, i) => assert.ok(SIGNALS_INFO_HTML.includes(`<b>${text}</b> ${TIER_LABELS[i]}（股債 ${US_RATIO[i]}）`), text));
  const names = { china: '中股本益比', japan: '日股 P/B', korea: '韓股 P/B', taiwan: '台股' };
  for (const [key, name] of Object.entries(names)) assert.ok(SIGNALS_INFO_HTML.includes(`${name} ${TIER_RANGE_TEXT[key].join('／')}`), `${name} 說明窗`);
  assert.ok(SIGNALS_INFO_HTML.includes(`依序是${TIER_LABELS.join('／')}`));
});

test('投資估值｜台股只填一項也判得出常態，旁邊的門檻不可要求兩項都有', () => {
  for (const signals of [{ taiwanPE: null, taiwanYield: 4 }, { taiwanPE: 17, taiwanYield: null }]) {
    const row = signalsBodyHtml({ signals }, null, null, formatters).split('<div class="rrow').find(part => part.includes('台股（')) || '';
    assert.match(row, /常態/);
    assert.match(row, /門檻 有填的數字都沒到加碼／/);
    assert.doesNotMatch(row, /以上且/);
  }
});

test('投資估值｜CAPE 儀表維持分位、標記位置、QQQM 超限與來源消毒', () => {
  const html = capeBodyHtml({ value: 30, source: '<img src=x onerror=alert(1)>' }, 31, 30, formatters);

  assert.match(html, />30\.00<\/span>/);
  assert.match(html, /歷史分位 ~92%/);
  assert.match(html, /gauge-marker" style="left:62\.5%"/);
  assert.match(html, /目前規則帶：<\/b>偏高—節制 QQQM/);
  assert.match(html, /QQQM 佔美股核心[\s\S]*31\.0%[\s\S]*上限 30%[\s\S]*已超限/);
  assert.match(html, /&lt;img src=x onerror=alert\(1\)&gt;/);
  assert.doesNotMatch(html, /<img /);

  const empty = capeBodyHtml(null, 0, 30, formatters);
  assert.match(empty, /無法自動取得 CAPE/);
  assert.match(empty, /id="capeManualBtn"/);
});
