import { test } from 'node:test';
import assert from 'node:assert/strict';
import { portfolioQuoteSymbols, portfolioQuoteWritePlan } from '../public/modules/portfolio-quotes.js';

test('投資報價｜請求代號去重，並固定保留三種換匯代號', () => {
  const symbols = portfolioQuoteSymbols(
    [{ quoteSymbol: 'CSPX.L' }, { quoteSymbol: 'CSPX.L' }, {}],
    [{ quoteSymbol: 'QQQM' }, { quoteSymbol: 'TWD=X' }]
  );
  assert.deepEqual(symbols, ['CSPX.L', 'QQQM', 'TWD=X', 'GBPTWD=X', 'JPYTWD=X']);
});

test('投資報價｜美元英鎊日圓匯率依原精度四捨五入', () => {
  const plan = portfolioQuoteWritePlan([], [], {
    'TWD=X': { price: 32.1236 },
    'GBPTWD=X': { price: 41.9876 },
    'JPYTWD=X': { price: 0.21876 }
  });
  assert.deepEqual(plan.fxBody, { usdTwd: 32.124, fxTwd: { GBP: 41.988, JPY: 0.2188 } });
  assert.equal(plan.saveFx, true);
});

test('投資報價｜三種匯率各自有沒有抓到，八種組合：要送的只有有效的，點名的剛好是其餘的，一種都沒有就不存', () => {
  /** 沒抓到的樣子：代號沒回、回 null、物件在但沒有價、數值無效、四捨五入後變 0 或溢位。 */
  const lost = [undefined, null, {}, { price: null }, { price: '' }, { price: 'N/A' }, { price: NaN }, { price: 0 }, { price: -7 }, { price: 1e-9 }, { price: 1e308 }];
  for (const bad of lost) {
    for (let got = 0; got < 8; got++) {
      const [usd, gbp, jpy] = [got & 1, got & 2, got & 4];
      const plan = portfolioQuoteWritePlan([], [], /** @type {any} */ ({ 'TWD=X': usd ? { price: 32.7 } : bad, 'GBPTWD=X': gbp ? { price: 37.7 } : bad, 'JPYTWD=X': jpy ? { price: 0.2177 } : bad }));
      const which = `沒抓到的是 ${JSON.stringify(bad)}${typeof bad?.price === 'number' ? `（${bad.price}）` : ''}，組合 ${got}`;
      const others = { ...(gbp ? { GBP: 37.7 } : {}), ...(jpy ? { JPY: 0.2177 } : {}) };
      assert.deepEqual(plan.fxBody, { ...(usd ? { usdTwd: 32.7 } : {}), ...(gbp || jpy ? { fxTwd: others } : {}) }, which);
      assert.deepEqual(plan.fxFailed, [!usd && '美元', !gbp && '英鎊', !jpy && '日圓'].filter(Boolean), which);
      assert.equal(plan.saveFx, got > 0, which);
    }
  }
});

test('投資報價｜持股缺幣別視為 TWD；幣別不符與缺報價都略過', () => {
  const plan = portfolioQuoteWritePlan([
    { id: 'tw', quoteSymbol: '0050.TW' },
    { id: 'gb', quoteSymbol: 'CSPX.L', currency: 'GBP' },
    { id: 'missing', quoteSymbol: 'NOPE', currency: 'USD' },
    { id: 'manual', currency: 'USD' }
  ], [], {
    '0050.TW': { price: 188.126, currency: 'TWD' },
    'CSPX.L': { price: 806.12, currency: 'USD' }
  });
  assert.deepEqual(plan.holdingWrites, [{ id: 'tw', body: { price: 188.13 } }]);
  assert.equal(plan.updatedHoldings, 1);
  assert.equal(plan.skippedHoldings, 2);
});

test('投資報價｜願望清單只收有效報價並四捨五入，不把缺資料算成持股略過', () => {
  const plan = portfolioQuoteWritePlan([], [
    { id: 'ok', quoteSymbol: 'QQQM' },
    { id: 'none', quoteSymbol: 'NOPE' },
    { id: 'manual' }
  ], {
    QQQM: { price: 291.995 },
    NOPE: { price: null }
  });
  assert.deepEqual(plan.watchWrites, [{ id: 'ok', body: { lastPrice: 292 } }]);
  assert.equal(plan.skippedHoldings, 0);
});

// 丙（Codex #556 r3）：null 現在是合法的「清除美元匯率」，所以壞報價絕不可算成 NaN 再變 null 送出去。
test('更新報價｜美元報價是壞值（非數字／0／負數）→ 不寫 usdTwd（省略該欄，不可變 null 清掉舊值）；同批的英鎊照寫、saveFx 仍為 true', async () => {
  const { portfolioQuoteWritePlan: plan } = await import('../public/modules/portfolio-quotes.js');
  for (const bad of ['not-a-rate', 0, -1, NaN, '']) {
    const p = plan([], [], /** @type {any} */ ({ 'TWD=X': { price: bad, currency: '' }, 'GBPTWD=X': { price: 41, currency: '' } }));
    assert.ok(!Object.hasOwn(p.fxBody, 'usdTwd'), `壞值 ${JSON.stringify(bad)} 不可出現在 fxBody（null 會清掉舊的美元匯率）`);
    assert.equal(p.fxBody.fxTwd.GBP, 41, '英鎊照寫');
    assert.equal(p.saveFx, true, '有任何一個匯率抓到就要存');
  }
  const ok = plan([], [], /** @type {any} */ ({ 'TWD=X': { price: '31.5', currency: '' } }));
  assert.equal(ok.fxBody.usdTwd, 31.5, '對照：數字字串照寫');
});

test('更新報價｜有限正數四捨五入後溢位（1e308→Infinity）或捨成 0（1e-9）→ 一樣不寫（驗證要在四捨五入之後；Codex #556 r4）', async () => {
  const { portfolioQuoteWritePlan: plan } = await import('../public/modules/portfolio-quotes.js');
  for (const bad of [1e308, 1e-9]) {
    const p = plan([], [], /** @type {any} */ ({ 'TWD=X': { price: bad, currency: '' }, 'GBPTWD=X': { price: 41, currency: '' } }));
    assert.ok(!Object.hasOwn(p.fxBody, 'usdTwd'), `${bad} 四捨五入後不是正數，不可寫（會變 null 清掉舊值）`);
    assert.equal(p.fxBody.fxTwd.GBP, 41);
  }
});
