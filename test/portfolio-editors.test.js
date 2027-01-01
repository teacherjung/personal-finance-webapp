import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createPortfolioEditors } from '../public/modules/portfolio-editors.js';
import { portfolioCaps, portfolioFreeze } from '../public/modules/portfolio-risk.js';

const LAYERS = { core: { label: '核心' }, stock: { label: '個股' } };
const ORDER = ['core', 'stock'];

function setup(overrides = {}) {
  const calls = [];
  const notices = [];
  let form = null;
  let renders = 0;
  const editors = createPortfolioEditors({
    api: async (path, options) => { calls.push({ path, options }); },
    openForm: config => { form = config; },
    toast: message => { notices.push(message); },
    rerender: () => { renders += 1; },
    confirmFreeze: () => true,
    getFreeze: () => ({ symbols: new Set(), regions: new Set(), equity: false }),
    getHoldings: () => [],
    layers: LAYERS,
    layerOrder: ORDER,
    ...overrides
  });
  return { editors, calls, notices, getForm: () => form, getRenders: () => renders };
}

test('投資編輯流程｜新增持股整理金額後只送一次 POST，成功才提示並重畫', async () => {
  const state = setup();
  state.editors.openHolding(null);
  const form = state.getForm();

  assert.equal(form.title, '新增持股');
  await form.onSubmit({ symbol: ' cspx ', layer: 'core', quantity: 3, avgCost: 10.126, price: 12.345 });

  assert.deepEqual(state.calls, [{
    path: '/holdings',
    options: {
      method: 'POST',
      body: { symbol: 'CSPX', layer: 'core', quantity: 3, avgCost: 10.13, price: 12.35, cost: 30.39 }
    }
  }]);
  assert.deepEqual(state.notices, ['已儲存']);
  assert.equal(state.getRenders(), 1);
});

test('投資編輯流程｜凍結持股取消加碼時不寫入、不提示也不重畫', async () => {
  let warning = '';
  let freeze = { symbols: new Set(), regions: new Set(), equity: false };
  const state = setup({
    confirmFreeze: message => { warning = message; return false; },
    getFreeze: () => freeze
  });
  state.editors.openHolding({ id: 'h1', symbol: 'AAPL', quantity: 1, layer: 'stock' });
  const form = state.getForm();
  freeze = { symbols: new Set(['AAPL']), regions: new Set(), equity: false };

  await assert.rejects(
    form.onSubmit({ symbol: 'aapl', layer: 'stock', quantity: 2, avgCost: 100, price: 110 }),
    /已取消：該標的凍結加碼中/
  );
  assert.match(warning, /AAPL 目前凍結加碼（超過：單一個股上限）/);
  assert.deepEqual(state.calls, []);
  assert.deepEqual(state.notices, []);
  assert.equal(state.getRenders(), 0);
});

test('投資編輯流程｜改層又補國家：照按下儲存那一刻的凍結名單問，兩件事都講；按取消不存，按確定才存', async () => {
  /** @type {string[]} */
  const warnings = [];
  let agree = false, freeze = { symbols: new Set(), regions: new Set(), equity: false };
  const state = setup({ confirmFreeze: message => { warnings.push(message); return agree; }, getFreeze: () => freeze });
  state.editors.openHolding({ id: 'h1', symbol: 'ZZZ', quantity: 2, layer: 'core', currency: 'USD', country: '' });
  const save = () => state.getForm().onSubmit({ symbol: 'ZZZ', layer: 'stock', currency: 'USD', country: '英國', quantity: 2, avgCost: 1, price: 1 });
  freeze = { symbols: new Set(['ZZZ']), regions: new Set(['英國']), equity: true };

  await assert.rejects(save(), /已取消：該標的凍結加碼中/);
  assert.match(warnings[0], /ZZZ 目前凍結加碼（超過：單一個股上限、英國上限）。/);
  assert.deepEqual([state.calls, state.notices, state.getRenders()], [[], [], 0]);

  agree = true;
  await save();
  assert.deepEqual([warnings.length, state.calls.map(call => [call.path, call.options.body.layer, call.options.body.country])], [2, [['/holdings/h1', 'stock', '英國']]]);

  freeze = { symbols: new Set(), regions: new Set(), equity: true };
  await save();
  assert.deepEqual([warnings.length, state.calls.length], [2, 2], '按下儲存時已經解凍、股票總曝險又是本來就算在裡面的：不問，直接存');
});

test('投資編輯流程｜剛好等於上限直接存；多一分錢就問，按取消不寫入；改成已經超過的那一檔也問；第一次補國家直接存', async () => {
  let extra = 0;
  /** @type {string[]} */
  const asked = [];
  // 淨資產 100 元：TSLA 7 元、英國 14 元，各自剛好等於上限；extra＝每一種再多幾元。
  const state = setup({
    confirmFreeze: message => { asked.push(message); return false; },
    getFreeze: () => portfolioFreeze([{ symbol: 'TSLA', layer: 'stock', valueTwd: 7 + extra }], { 英國: 14 + extra }, 0, 100, portfolioCaps({ ibConcentrationPct: 7, countryCapPct: 14 }))
  });
  const save = (/** @type {any} */ holding, /** @type {any} */ change) => { state.editors.openHolding(holding); return state.getForm().onSubmit({ ...holding, ...change, avgCost: 1, price: 1 }); };
  const holding = (/** @type {string} */ id, /** @type {string} */ symbol) => ({ id, symbol, layer: 'core', currency: 'USD', quantity: 1, country: '' });
  const written = () => state.calls.map(call => call.path);

  await save(holding('h1', 'TSLA'), { quantity: 2 });
  assert.deepEqual([asked, written()], [[], ['/holdings/h1']], '剛好 7%');

  extra = 0.01;
  await assert.rejects(save(holding('h1', 'TSLA'), { quantity: 2 }), /已取消：該標的凍結加碼中/);
  await assert.rejects(save(holding('h2', 'AAPL'), { symbol: 'TSLA' }), /已取消：該標的凍結加碼中/);
  assert.deepEqual(asked.map(message => message.split('\n')[0]), Array(2).fill('⚠️ TSLA 目前凍結加碼（超過：單一個股上限）。'));
  assert.deepEqual([written(), state.notices.length, state.getRenders()], [['/holdings/h1'], 1, 1], '兩次都按取消：沒有多寫、沒有提示、也沒有重畫');

  await save(holding('h3', 'ZZZ'), { country: '英國' });
  assert.deepEqual([asked.length, written()], [2, ['/holdings/h1', '/holdings/h3']], '英國已經超過，補上國家照樣直接存');
});

test('投資編輯流程｜編輯願望清單沿用原資料並只送 PUT', async () => {
  const state = setup();
  state.editors.openWatch({ id: 'w1', symbol: 'QQQM', currency: 'USD' });
  const form = state.getForm();

  assert.equal(form.title, '編輯願望清單');
  assert.equal(form.values.symbol, 'QQQM');
  const body = { symbol: 'QQQM', currency: 'USD', targetPrice: 180 };
  await form.onSubmit(body);

  assert.deepEqual(state.calls, [{ path: '/watchlist/w1', options: { method: 'PUT', body } }]);
  assert.deepEqual(state.notices, ['已儲存']);
  assert.equal(state.getRenders(), 1);
});

test('投資編輯流程｜新增願望清單只送 POST', async () => {
  const state = setup();
  state.editors.openWatch(null);
  const form = state.getForm();

  assert.equal(form.title, '新增願望清單');
  const body = { symbol: 'KWEB', currency: 'USD', targetPrice: 25 };
  await form.onSubmit(body);

  assert.deepEqual(state.calls, [{ path: '/watchlist', options: { method: 'POST', body } }]);
  assert.deepEqual(state.notices, ['已儲存']);
  assert.equal(state.getRenders(), 1);
});

test('投資編輯流程｜分批新增同一檔、國家留空：帶著現有持股去查，存成已選過的國家', async () => {
  const held = [{ id: 'h1', symbol: 'ZZZ', layer: 'stock', currency: 'USD', country: '丹麥' }];
  const flow = setup({ getHoldings: () => held });
  flow.editors.openHolding(null);
  await flow.getForm().onSubmit({ symbol: 'zzz', layer: 'stock', currency: 'USD', country: '', quantity: 1, avgCost: 1, price: 1 });
  assert.equal(flow.calls[0].options.body.country, '丹麥');
});
