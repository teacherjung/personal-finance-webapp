import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createPortfolioRemoteActions } from '../public/modules/portfolio-remote-actions.js';

function setup(overrides = {}) {
  const calls = [];
  const notices = [];
  let renders = 0;
  const priced = [];   // 每說一次股價的結果：拿到了、幾檔沒更新到，或為什麼沒拿到
  const actions = createPortfolioRemoteActions({
    api: async (path, options) => { calls.push({ path, options }); return {}; },
    getElement: () => null,
    toast: (message, error = false) => { notices.push({ message, error }); },
    redraw: () => { renders += 1; },
    priced: quotes => { priced.push(quotes); },
    today: () => '2026-07-22',
    formatOriginalMoney: (amount, currency) => `${amount} ${currency}`,
    confirmMissing: () => false,
    ...overrides
  });
  return { actions, calls, notices, getRenders: () => renders, getPriced: () => priced };
}

test('投資遠端操作｜更新報價依序寫匯率、持股、願望清單，成功後才提示與重畫', async () => {
  const calls = [];
  const state = setup({
    api: async (path, options) => {
      calls.push({ path, options });
      if (path.startsWith('/quotes?')) {
        return {
          AAPL: { price: 201.126, currency: 'USD' },
          QQQM: { price: 299.995 },
          'TWD=X': { price: 32.1236 }
        };
      }
      return {};
    }
  });
  const button = { disabled: false, textContent: '', innerHTML: '' };

  await state.actions.refreshQuotes(
    button,
    [{ id: 'h1', quoteSymbol: 'AAPL', currency: 'USD' }],
    [{ id: 'w1', quoteSymbol: 'QQQM' }]
  );

  assert.deepEqual([button.disabled, button.textContent, button.innerHTML.replace(/<svg.*<\/svg>/, '')], [false, '更新中…', '更新報價'], '跑完就放回來：接著重畫要是讀不到，畫面上的還是這一顆');
  assert.deepEqual(calls.map(call => [call.path, call.options?.method]), [
    ['/quotes?symbols=AAPL%2CQQQM%2CTWD%3DX%2CGBPTWD%3DX%2CJPYTWD%3DX', undefined],
    ['/settings', 'PUT'],
    ['/holdings/h1', 'PUT'],
    ['/watchlist/w1', 'PUT']
  ]);
  assert.deepEqual(calls[1].options.body, { usdTwd: 32.124 });
  assert.deepEqual(calls[2].options.body, { price: 201.13 });
  assert.deepEqual(calls[3].options.body, { lastPrice: 300, lastAt: '2026-07-22' });
  assert.deepEqual(state.notices, [{ message: '已更新 1 檔報價，部分匯率沒有抓到（英鎊、日圓）', error: false }]);
  assert.equal(state.getRenders(), 1);
});

// 畫哪一頁由 app.js 看他現在在哪裡：舊的投資頁不會被畫回來，由 test/day-refresh-ui.test.js 守
test('投資遠端操作｜更新報價期間切頁仍完成寫入，跑完只請正在看的那一頁換一次', async () => {
  const pressed = { disabled: false, textContent: '', innerHTML: '' };
  /** @type {string[]} */ const paths = [];
  const state = setup({
    api: async (path) => {
      paths.push(path.split('?')[0]);
      return path.startsWith('/quotes?') ? { 'TWD=X': { price: 32 }, 'GBPTWD=X': { price: 41 }, 'JPYTWD=X': { price: 0.21 } } : {};
    }
  });

  await state.actions.refreshQuotes(pressed, [], []);

  assert.deepEqual([paths, state.getRenders()], [['/quotes', '/settings'], 1]);
  assert.deepEqual(state.notices, [{ message: '已更新 0 檔報價與匯率', error: false }]);
});

test('投資遠端操作｜三個匯率都沒抓到時，成功訊息要說匯率沒有抓到，也不寫匯率', async () => {
  /** @type {string[]} */
  const paths = [];
  const state = setup({ api: async (path) => {
    paths.push(path);
    return path.startsWith('/quotes?') ? { AAPL: { price: 200, currency: 'USD' } } : {};
  } });
  await state.actions.refreshQuotes({ disabled: false, textContent: '', innerHTML: '' },
    [{ id: 'h1', quoteSymbol: 'AAPL', currency: 'USD' }], []);
  assert.ok(!paths.includes('/settings'));
  assert.deepEqual(state.notices, [{ message: '已更新 1 檔報價，匯率沒有抓到', error: false }]);
});

test('投資遠端操作｜匯率的報價回來了、數值卻無效：當成沒抓到，不送；有效的那幾種照送，提示點名的就是沒送的', async () => {
  for (const [usd, gbp, jpy, sent, said] of /** @type {[any, any, any, any[], string][]} */ ([
    [0, 'N/A', 1e-9, [], '匯率沒有抓到'],
    [0, 'N/A', 0.2177, [{ fxTwd: { JPY: 0.2177 } }], '部分匯率沒有抓到（美元、英鎊）'],
    [0, 37.7, 1e-9, [{ fxTwd: { GBP: 37.7 } }], '部分匯率沒有抓到（美元、日圓）'],
  ])) {
    const quotes = { 'TWD=X': { price: usd }, 'GBPTWD=X': { price: gbp }, 'JPYTWD=X': { price: jpy } };
    const state = setup({ api: async (path, options) => { state.calls.push({ path, options }); return path.startsWith('/quotes?') ? quotes : {}; } });
    await state.actions.refreshQuotes({ disabled: false, textContent: '', innerHTML: '' }, [], []);
    assert.deepEqual(state.calls.slice(1).map(call => [call.path, call.options.method, call.options.body]), sent.map(body => ['/settings', 'PUT', body]), said);
    assert.deepEqual(state.notices, [{ message: `已更新 0 檔報價，${said}`, error: false }]);
    assert.equal(state.getRenders(), 1);
  }
});

test('投資遠端操作｜報價抓到了、匯率卻存不進去：停在這裡說更新失敗，後面的持股不寫、不重畫，按鈕可以再按', async () => {
  const state = setup({ api: async (path, options) => {
    state.calls.push({ path, options });
    if (path === '/settings') throw new Error('存不進去');
    return path.startsWith('/quotes?') ? { AAPL: { price: 207, currency: 'USD' }, 'TWD=X': { price: 32.7 } } : {};
  } });
  const button = { disabled: false, textContent: '', innerHTML: '' };
  await state.actions.refreshQuotes(button, [{ id: 'h1', quoteSymbol: 'AAPL', currency: 'USD' }], []);
  assert.deepEqual(state.calls.map(call => call.path.split('?')[0]), ['/quotes', '/settings']);
  assert.deepEqual(state.notices, [{ message: '更新失敗：存不進去', error: true }]);
  assert.equal(state.getRenders(), 0);
  assert.equal(button.disabled, false);
});

/** 這麼多檔持股、這麼多檔願望清單，每一檔的報價代號都不一樣。 @param {number} held @param {number} [wished] */
const many = (held, wished = 0) => /** @type {[any[], any[]]} */ ([
  Array.from({ length: held }, (_, i) => ({ id: 'h' + i, quoteSymbol: 'H' + i, currency: 'USD' })), Array.from({ length: wished }, (_, i) => ({ id: 'w' + i, quoteSymbol: 'W' + i }))]);

test('投資遠端操作｜代號超過 40 個：一批回來才問下一批，持股、願望清單、匯率一個都不漏', async () => {
  for (const [held, wished, groups] of [[30, 7, 1], [30, 8, 2], [41, 3, 2], [300, 197, 13]]) {   // 加上三種匯率是 40、41、47、500 個代號
    let live = 0;
    const state = setup({ api: async (path, options) => {
      state.calls.push({ path, options });
      if (options) return {};
      assert.equal(++live, 1, '上一批還沒回來就問了下一批');
      await null; live--;
      // 後端一個請求只答前 40 個（test/market-data.test.js 守那一端）
      return Object.fromEntries(decodeURIComponent(path.split('symbols=')[1]).split(',').slice(0, 40).map(code => [code, { price: 7, currency: code.startsWith('H') ? 'USD' : '' }]));
    } });
    await state.actions.refreshQuotes({ disabled: false, textContent: '', innerHTML: '' }, ...many(held, wished));
    assert.deepEqual(state.notices, [{ message: `已更新 ${held} 檔報價與匯率`, error: false }], `${held} 檔持股、${wished} 檔願望清單`);
    const written = [...many(held, wished)[0].map(each => '/holdings/' + each.id), ...many(held, wished)[1].map(each => '/watchlist/' + each.id)];
    assert.deepEqual([state.calls.filter(call => !call.options).length, state.calls.filter(call => call.options).map(call => call.path)], [groups, ['/settings', ...written]]);
  }
});

test('投資遠端操作｜分批問、後面那一批問不到：一筆都不寫，說更新失敗，按鈕可以再按', async () => {
  const state = setup({ api: async (path, options) => {
    if (state.calls.push({ path, options }) > 1) throw new Error('網路中斷');
    return { H0: { price: 7, currency: 'USD' } };
  } });
  const button = { disabled: false, textContent: '', innerHTML: '' };
  await state.actions.refreshQuotes(button, ...many(41));
  assert.deepEqual(state.calls.map(call => [call.path.split('?')[0], call.options]), [['/quotes', undefined], ['/quotes', undefined]]);
  assert.deepEqual(state.notices, [{ message: '更新失敗：網路中斷', error: true }]);
  assert.equal(state.getRenders(), 0);
  assert.equal(button.disabled, false);
});

test('投資遠端操作｜分批問、後面那一批的代號來源都沒給價：不算失敗，前面那一批照寫', async () => {
  const state = setup({ api: async (path, options) => state.calls.push({ path, options }) > 1 ? {} : { H0: { price: 7, currency: 'USD' } } });
  await state.actions.refreshQuotes({ disabled: false, textContent: '', innerHTML: '' }, ...many(41));
  assert.deepEqual(state.calls.map(call => call.path.split('?')[0]), ['/quotes', '/quotes', '/holdings/h0']);
  assert.deepEqual(state.notices, [{ message: '已更新 1 檔報價，匯率沒有抓到，40 檔略過（無資料、幣別不符，或抓到的比報表舊）', error: false }]);
});

test('投資遠端操作｜分批問、代號叫 __proto__、toString 這類物件天生就有的名字：抓到的寫自己的價格，沒抓到的略過', async () => {
  const answers = ['{"__proto__":{"price":7,"currency":"USD"}}', '{"constructor":{"price":8,"currency":"USD"}}'];   // 物件字面量寫 __proto__ 是設原型，造不出這個鍵
  const state = setup({ api: async (path, options) => {
    state.calls.push({ path, options });
    return options ? {} : JSON.parse(answers.shift());
  } });
  const named = code => ({ id: 'id-' + code, quoteSymbol: code, currency: 'USD' });
  const held = [named('__proto__'), named('toString'), ...many(38)[0], named('constructor'), named('valueOf')];
  // 天生的那些東西都沒有 price，讀到它們也只是略過、看不出讀錯；先在原型上放一個假的，讀錯了就會寫進持股
  Object.defineProperty(Object.prototype, 'price', { value: 999, writable: true, configurable: true });
  try { await state.actions.refreshQuotes({ disabled: false, textContent: '', innerHTML: '' }, held, []); } finally { delete Object.prototype.price; }

  const asked = state.calls.filter(call => !call.options).map(call => decodeURIComponent(call.path.split('symbols=')[1]).split(','));
  assert.deepEqual(asked.map(codes => codes.filter(code => code in {})), [['__proto__', 'toString'], ['constructor', 'valueOf']], '兩批都要問到這種名字');
  assert.deepEqual(state.calls.filter(call => call.options).map(call => [call.path, call.options.body]), [['/holdings/id-__proto__', { price: 7 }], ['/holdings/id-constructor', { price: 8 }]]);
  assert.deepEqual(state.notices, [{ message: '已更新 2 檔報價，匯率沒有抓到，40 檔略過（無資料、幣別不符，或抓到的比報表舊）', error: false }]);
});

test('投資遠端操作｜股價有結果了都要說（總覽日期旁邊的「報價 ○/○」和最下面那一塊靠它）。更新報價：拿到的，連同幾檔沒更新到，比報表舊而沒寫進去的不算；一檔都沒換、又有沒抓到的，說沒拿到；只有匯率的話，沒有一檔要抓的才算拿到；每一檔都比報表舊的不說。IBKR 同步：照伺服器回的說，同步自己沒成的不說', async () => {
  const button = () => ({ disabled: false, textContent: '', innerHTML: '' }), held = [{ id: 'h1', quoteSymbol: 'AAPL', currency: 'USD' }, { id: 'h2', quoteSymbol: 'MSFT', currency: 'USD' }];
  const both = { AAPL: { price: 207, currency: 'USD' }, MSFT: { price: 377, currency: 'USD' }, 'TWD=X': { price: 32.7 } };
  const rate = { 'TWD=X': { price: 32.7 } }, unlisted = [{ id: 'h1', currency: 'TWD' }], got = (/** @type {number} */ skipped) => [{ skipped }], none = [{ reason: 'no-prices' }];
  for (const [why, quotes, refused, said, holdings = held] of /** @type {[string, any, string[], any[], any[]?][]} */ ([
    ['兩檔都寫進去', both, [], got(0)], ['一檔寫進去、一檔比報表舊', both, ['h1'], got(0)], ['一檔寫進去、一檔沒有回來', { ...both, MSFT: undefined }, [], got(1)], ['兩檔都比報表舊', both, ['h1', 'h2'], []],
    ['一檔比報表舊、一檔沒有回來', { ...both, MSFT: undefined }, ['h1'], none], ['只抓到匯率', rate, [], none], ['全部沒抓到', {}, [], none],
    ['沒有持股，抓到匯率', rate, [], got(0), []], ['持股都沒填報價代號，抓到匯率', rate, [], got(0), unlisted], ['持股都沒填報價代號，匯率也沒抓到', {}, [], none, unlisted],
  ])) {
    const state = setup({ api: async path => path.startsWith('/quotes?') ? quotes : refused.includes(path.split('/')[2]) ? { quoteRefused: true } : {} });
    await state.actions.refreshQuotes(button(), holdings, [{ id: 'w1', quoteSymbol: 'QQQM' }]);
    assert.deepEqual(state.getPriced(), said, why);
  }
  const cut = () => { throw new Error('網路中斷'); };
  for (const [why, api] of /** @type {[string, (path: string) => any][]} */ ([['問的時候斷線', cut], ['抓到了、存的時候斷線', path => path.startsWith('/quotes?') ? both : cut()]])) {
    const state = setup({ api: async path => api(path) });
    await state.actions.refreshQuotes(button(), held, []);
    assert.deepEqual(state.getPriced(), [{ reason: 'failed' }], why);
  }
  for (const [why, quotes] of /** @type {[string, any][]} */ ([
    ['同步完抓到了', { refreshed: true, updated: 7, skipped: 0 }], ['同步完有兩檔沒抓到', { refreshed: true, updated: 5, skipped: 2 }],
    ['同步完股價一檔都沒回來', { refreshed: true, updated: 0, skipped: 7, reason: 'no-prices' }], ['同步完全部沒抓到', { refreshed: false, updated: 0, reason: 'no-data' }],
  ])) {
    const state = setup({ api: async path => path === '/quotes/refresh-auto' ? quotes : { updated: 2, created: 0 } });
    await state.actions.syncIb(button());
    assert.deepEqual(state.getPriced(), [quotes], why);
  }
  const failed = setup({ api: async () => cut() });
  await failed.actions.syncIb(button());
  assert.deepEqual(failed.getPriced(), [], '同步自己沒成，股價還沒去抓');
});

test('投資遠端操作｜跑到一半頁面換了一組新按鈕：新的那一顆也停用、寫著正在跑，再按不會再送一次；跑完了、沒跑成，都可以再按', async () => {
  const fresh = () => ({ disabled: false, textContent: '', innerHTML: '' }), look = (/** @type {any} */ button) => [button.disabled, button.textContent, button.innerHTML.replace(/<svg.*<\/svg>/, '')];
  for (const [id, busy, idle] of /** @type {['ibSync'|'refreshQuotes', string, string][]} */ ([['ibSync', 'IBKR 同步中…（有時要等一分鐘左右）', 'IBKR 同步'], ['refreshQuotes', '更新中…', '更新報價']])) for (const fails of [false, true]) {
    let shown = fresh(), go = () => {};
    /** 每畫一次這一頁，就換一組按鈕、一組處理函式。 */
    const draw = () => {
      shown = fresh();
      const page = setup({ getElement: (/** @type {string} */ name) => name === id ? shown : null, api: async (/** @type {string} */ path) => {
        page.calls.push(path);
        if (path === '/ib/sync' || path.startsWith('/quotes?')) await new Promise(r => { go = () => r(undefined); });
        if (fails) throw new Error('網路中斷');
        return {};
      } });
      page.actions.paint();
      return { ...page, press: () => id === 'ibSync' ? page.actions.syncIb(shown) : page.actions.refreshQuotes(shown, [], []) };
    };
    const first = draw();
    assert.deepEqual(look(shown), [false, '', ''], `${id}：沒有在跑的照頁面寫的`);
    const running = first.press(), second = draw();
    assert.deepEqual(look(shown), [true, busy, ''], id);
    await second.press();
    assert.deepEqual([second.calls, first.calls.length], [[], 1], `${id}：不再送一次`);
    go(); await running;
    assert.deepEqual([first.getRenders(), look(shown)], [fails ? 0 : 1, [false, busy, idle]], `${id}：跑成了才換成新的數字；放回來的是新的那一顆，不等畫面換好`);
    const third = draw();
    assert.deepEqual(look(shown), [false, '', ''], id);
    void third.press();
    assert.equal(third.calls.length, 1, `${id}：可以再按`);
    go(); await new Promise(r => setImmediate(r));
  }
});

test('投資遠端操作｜更新報價失敗會復原按鈕並顯示錯誤，不重畫', async () => {
  const state = setup({ api: async () => { throw new Error('網路中斷'); } });
  const button = { disabled: false, textContent: '', innerHTML: '' };

  await state.actions.refreshQuotes(button, [], []);

  assert.equal(button.disabled, false);
  assert.match(button.innerHTML, /更新報價/);
  assert.deepEqual(state.notices, [{ message: '更新失敗：網路中斷', error: true }]);
  assert.equal(state.getRenders(), 0);
});

test('投資遠端操作｜IBKR 同步回報異常；拒絕移除可能出清持股時零刪除', async () => {
  let warning = '';
  const state = setup({
    api: async (path, options) => {
      state.calls.push({ path, options });
      if (path === '/quotes/refresh-auto') return { refreshed: true, updated: 7, skipped: 0 };
      return { updated: 2, created: 1, cashReportMissing: true, missing: [{ id: 'h1', symbol: 'AAPL' }] };
    },
    confirmMissing: message => { warning = message; return false; }
  });
  const button = { disabled: false, textContent: '', innerHTML: '' };

  await state.actions.syncIb(button);

  assert.deepEqual(state.calls.map(call => [call.path, call.options?.method]), [['/ib/sync', 'POST'], ['/quotes/refresh-auto', 'POST']], '同步完馬上再抓一次股價');
  assert.match(warning, /AAPL/);
  assert.deepEqual(state.notices.slice(0, 2), [
    { message: 'IBKR 同步完成：更新 2 檔、新增 1 檔', error: false },
    { message: '接著也抓了最近的股價（7 檔）', error: false }
  ]);
  assert.equal(state.notices[2].error, true);
  assert.equal(state.getRenders(), 1);
});

test('投資遠端操作｜確認出清後逐檔刪除；同步失敗則復原按鈕、不問移除、不抓股價', async () => {
  const calls = [];
  const success = setup({
    api: async (path, options) => {
      calls.push({ path, options });
      if (path === '/ib/sync') return { updated: 0, created: 0, missing: [{ id: 'h1', symbol: 'AAPL' }, { id: 'h2', symbol: 'MSFT' }] };
      return {};
    },
    confirmMissing: () => true
  });
  await success.actions.syncIb({ disabled: false, textContent: '', innerHTML: '' });
  assert.deepEqual(calls.map(call => [call.path, call.options?.method]), [
    ['/ib/sync', 'POST'],
    ['/quotes/refresh-auto', 'POST'],
    ['/holdings/h1', 'DELETE'],
    ['/holdings/h2', 'DELETE']
  ]);
  assert.equal(success.notices.at(-1).message, '已移除 2 檔已出清持股');

  /** @type {string[]} */ const asked = [];
  const failure = setup({
    api: async path => { asked.push(path); throw new Error('Flex 逾時'); },
    confirmMissing: () => { throw new Error('同步沒做成，不可以問要不要移除'); }
  });
  const button = { disabled: false, textContent: '', innerHTML: '' };
  await failure.actions.syncIb(button);
  assert.equal(button.disabled, false);
  assert.match(button.innerHTML, /IBKR 同步/);
  assert.deepEqual(failure.notices, [{ message: 'IBKR 同步失敗：Flex 逾時', error: true }]);
  assert.deepEqual(asked, ['/ib/sync'], '不接著抓股價，也不刪持股');
  assert.equal(failure.getRenders(), 0);
});

test('投資遠端操作｜同步成功、接著那次抓股價斷線：同步還是成功，照樣重畫，只多說一句股價沒抓到', async () => {
  const state = setup({
    api: async path => {
      if (path === '/quotes/refresh-auto') throw new Error('斷線');
      return { updated: 2, created: 0 };
    }
  });
  await state.actions.syncIb({ disabled: false, textContent: '', innerHTML: '' });
  assert.deepEqual(state.notices.map(notice => notice.error), [false, false], '不可以說成同步失敗');
  assert.equal(state.notices[0].message, 'IBKR 同步完成：更新 2 檔、新增 0 檔');
  assert.match(state.notices[1].message, /^提醒：這次沒抓到新的股價，先用原來的。/);
  assert.equal(state.getRenders(), 1);
});
