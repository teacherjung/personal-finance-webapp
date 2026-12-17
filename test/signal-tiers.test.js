// 估值訊號檔位單一真相（D3 抽出，前後端共用）——門檻鎖在這裡（改門檻＝改一處，這些考題跟著動）。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { regionTier, taiwanTier, ecyOf, computeSignalTiers, TIER_LABELS, TIER_RANGE_TEXT, US_RATIO } from '../public/modules/signal-tiers.js';

/** 把門檻文字讀回判斷式；認不得的寫法直接丟錯，免得換了寫法之後題目什麼都沒比。 @param {string} text @returns {(v:number) => boolean} */
function rangeOf(text) {
  const num = String.raw`(\d+(?:\.\d+)?)%?`;
  /** @type {[string, (a:number, b:number) => (v:number) => boolean][]} */
  const forms = [
    [`低於 ${num}`, a => v => v < a],
    [`高於 ${num}`, a => v => v > a],
    [`${num} 以上`, a => v => v >= a],
    [`${num} 以下`, a => v => v <= a],
    [`${num} 以上、未滿 ${num}`, (a, b) => v => v >= a && v < b],
    [`${num}–${num}`, (a, b) => v => v >= a && v <= b],
  ];
  for (const [pattern, make] of forms) {
    const m = text.match(new RegExp(`^${pattern}$`));
    if (m) return make(Number(m[1]), Number(m[2]));
  }
  throw new Error(`認不得的門檻寫法：${text}`);
}

test('TIER_RANGE_TEXT｜美中日韓：畫面門檻文字與 regionTier 逐值相同，每個值剛好落在一檔', () => {
  for (const key of /** @type {const} */ (['us', 'china', 'japan', 'korea'])) {
    const ranges = TIER_RANGE_TEXT[key].map(rangeOf);
    const seen = new Set();
    for (let i = 0; i <= 2000; i++) {
      const v = i / 100;
      const hit = ranges.flatMap((inRange, tier) => inRange(v) ? [tier] : []);
      assert.deepEqual(hit, [regionTier(key, v)], `${key} ${v}`);
      seen.add(hit[0]);
    }
    assert.equal(seen.size, 3, `${key} 三檔都要掃到`);
  }
});

test('TIER_RANGE_TEXT｜台股：兩個數字都填、只填一個、都沒填，文字與 taiwanTier 逐值相同（重疊取重壓）', () => {
  const [normal, ...rest] = TIER_RANGE_TEXT.taiwan;
  assert.equal(normal, '有填的數字都沒到加碼', '常態要涵蓋只填一項的情況');
  /** 沒填的那一項不成立任何條件。 @type {((p:number|null, y:number|null) => boolean)[]} */
  const ranges = rest.map(text => {
    const m = text.match(/^本益比(.+?)或殖利率(.+)$/);
    assert.ok(m, `認不得的台股寫法：${text}`);
    const pe = rangeOf(m[1].trim()), yld = rangeOf(m[2].trim());
    return (p, y) => (p != null && pe(p)) || (y != null && yld(y));
  });
  const seen = new Set();
  /** @type {(number|null)[]} */
  const pes = [null], yields = [null];
  for (let p = 50; p <= 200; p++) pes.push(p / 10);
  for (let y = 10; y <= 80; y++) yields.push(y / 10);
  for (const p of pes) for (const y of yields) {
    const expected = p == null && y == null ? null : ranges[1](p, y) ? 2 : ranges[0](p, y) ? 1 : 0;
    assert.equal(taiwanTier(p ?? '', y ?? ''), expected, `本益比 ${p}、殖利率 ${y}`);
    seen.add(expected);
  }
  assert.equal(seen.size, 4, '沒填與三檔都要掃到');
});

test('regionTier｜美股 ECY：<3 常態(0)、3–5 加碼(1)、>5 重壓(2)', () => {
  assert.equal(regionTier('us', 2.9), 0);
  assert.equal(regionTier('us', 3), 1);
  assert.equal(regionTier('us', 5), 1);
  assert.equal(regionTier('us', 5.01), 2);
  assert.equal(regionTier('us', null), null);
  assert.equal(regionTier('us', ''), null);
});

test('regionTier｜中股 PE / 日股 P/B / 韓股 P/B 門檻', () => {
  assert.equal(regionTier('china', 13), 0);
  assert.equal(regionTier('china', 11.5), 1);
  assert.equal(regionTier('china', 9.9), 2);
  assert.equal(regionTier('japan', 1.25), 0);
  assert.equal(regionTier('japan', 1.2), 1);
  assert.equal(regionTier('japan', 0.99), 2);
  assert.equal(regionTier('korea', 0.95), 0);
  assert.equal(regionTier('korea', 0.85), 1);
  assert.equal(regionTier('korea', 0.79), 2);
});

test('taiwanTier｜PE／殖利率任一達標即算；都沒有→null', () => {
  assert.equal(taiwanTier('', ''), null);
  assert.equal(taiwanTier(17, ''), 0);
  assert.equal(taiwanTier(12.9, ''), 1);      // PE<13
  assert.equal(taiwanTier(10.9, ''), 2);      // PE<11
  assert.equal(taiwanTier('', 4.6), 1);       // 殖利率>4.5
  assert.equal(taiwanTier('', 5.6), 2);       // 殖利率>5.5
});

test('ecyOf｜1/CAPE−實質利率（%）；缺任一或 CAPE≤0→null', () => {
  assert.equal(ecyOf(20, 1), 4);              // 100/20 − 1 = 4
  assert.equal(ecyOf(25, 0), 4);              // 100/25 − 0 = 4
  assert.equal(ecyOf(null, 1), null);
  assert.equal(ecyOf(20, null), null);
  assert.equal(ecyOf(20, ''), null);
  assert.equal(ecyOf(0, 1), null);
});

test('computeSignalTiers｜五市場物件；ecy=null→us=null', () => {
  const t = computeSignalTiers({ signals: { china: 11, japan: 1.25, korea: 0.85, taiwanPE: 12 }, ecy: 4 });
  assert.deepEqual(t, { us: 1, china: 1, japan: 0, korea: 1, taiwan: 1 });
  assert.equal(computeSignalTiers({ signals: {}, ecy: null }).us, null);
});

test('常數｜TIER_LABELS 與 US_RATIO 三檔對齊', () => {
  assert.deepEqual(TIER_LABELS, ['常態', '加碼', '重壓']);
  assert.deepEqual(US_RATIO, ['70 : 30', '80 : 20', '90 : 10']);
});
