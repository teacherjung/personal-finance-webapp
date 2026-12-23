// ETF 國家比重自動更新：申報怎麼讀、一檔股票算哪一國、什麼時候換、什麼時候不換，以及抓檔那一段。
// 守不到：SEC 真的改版面（這裡的申報是照真檔形狀縮小做的）；門檻數字合不合適。
import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { once } from 'node:events';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const STORE_DIR = mkdtempSync(join(tmpdir(), 'etf-weights-'));
process.env.STORE_FILE = join(STORE_DIR, 'store.db');
after(() => rmSync(STORE_DIR, { recursive: true, force: true }));

const E = await import('../lib/etf-weights.js');
const { startEtfWeightsRefresh, refreshEtfWeights, decideEtfWeights, shouldCheck, latestFiling, CHECK_EVERY_MS, RETRY_AFTER_MS } = await import('../lib/services/etf-weights.js');
const { setStockFundamentalsOptionsForTest } = await import('../lib/services/stock-fundamentals.js');
const { getDb, updateEtfWeights } = await import('../lib/repo.js');
const { buildSummary } = await import('../lib/derive.js');
const { compOf, useUpdatedWeights, heldEtfSplits, COMPOSITION, COMPOSITION_AS_OF } = await import('../public/modules/portfolio-exposure.js');
const { regionInfoHtml } = await import('../public/modules/portfolio-info.js');
const { etfCheckBodyHtml, etfCheckCardHtml, OFFICIAL_PAGES } = await import('../public/modules/etf-weight-check.js');
const { etfWeightsRoutes } = await import('../lib/routes/etf-weights.js');
const { default: express } = await import('express');
const { sanitizeDbForWrite } = await import('../lib/schema.js');

/** 一檔股票；第三格起＝註冊國、佔比、ISIN、LEI、類別（OTHER 要帶說明）。 */
const stock = (currency, country, pct, { isin = '', lei = 'N/A', cat = 'EC', desc = '' } = {}) => `<invstOrSec><name>x</name><lei>${lei}</lei><cusip>000000000</cusip>
  <identifiers>${isin ? `<isin value="${isin}"/>` : '<other otherDesc="x" value="1"/>'}</identifiers><balance>1</balance>
  ${currency === 'USD' ? `<curCd>USD</curCd>` : `<currencyConditional curCd="${currency}" exchangeRt="1.0"/>`}<valUSD>1</valUSD><pctVal>${pct}</pctVal>
  ${desc ? `<assetConditional desc="${desc}" assetCat="OTHER"/>` : `<assetCat>${cat}</assetCat>`}<invCountry>${country}</invCountry></invstOrSec>`;
const filing = (series, asOf, rows) => `<?xml version="1.0"?><edgarSubmission><formData><genInfo><seriesId>${series}</seriesId><repPdEnd>2099-12-31</repPdEnd><repPdDate>${asOf}</repPdDate></genInfo>
<invstOrSecs>${rows.join('')}</invstOrSecs></formData></edgarSubmission>`;
const read = (fund, asOf, rows) => E.parseFiling(filing(E.SOURCES[fund], asOf, rows), E.SOURCES[fund]);

/** 內建表那一檔的比重，換成申報裡的股票（每國一檔）。多給的 shift 把幾個百分點從一國搬到另一國。 */
const CURRENCY = { 美國: ['USD', 'US'], 日本: ['JPY', 'JP'], 台灣: ['TWD', 'TW'], 英國: ['GBP', 'GB'], 加拿大: ['CAD', 'CA'], 韓國: ['KRW', 'KR'], 瑞士: ['CHF', 'CH'], 印度: ['INR', 'IN'], 澳洲: ['AUD', 'AU'],
  法國: ['EUR', 'FR'], 德國: ['EUR', 'DE'], 荷蘭: ['EUR', 'NL'], 中國: ['CNY', 'CN'], 其他: ['SEK', 'SE'] };
const rowsLike = (symbol, shift = []) => {
  const parts = { ...COMPOSITION[symbol].regions };
  for (const [from, to, points] of shift) { parts[from] -= points / 100; parts[to] = (parts[to] ?? 0) + points / 100; }
  return Object.entries(parts).map(([country, weight]) => stock(...CURRENCY[country], weight * 99.5));
};
const NEW = '2026-12-31';
const usual = (asOf = NEW) => ({
  MCHI: read('MCHI', asOf, [stock('HKD', 'KY', 60, { isin: 'KYG875721634', lei: 'TENCENTLEI' }), stock('CNY', 'CN', 39.5, { isin: 'CNE000000001' })]),
  VWO: read('VWO', asOf, rowsLike('VWO')), VT: read('VT', asOf, rowsLike('VT'))
});
const withFund = (fund, shift, asOf = NEW) => ({ ...usual(), [fund]: read(fund, asOf, rowsLike(fund === 'URTH' ? 'IWDA' : fund, shift)) });
const empty = { accessions: {}, weights: {}, files: {}, blocked: {} };

test('讀申報：股票、特別股、寫成 OTHER 的存託憑證都算；現金、期貨不算；資料日看 repPdDate', () => {
  const f = read('QQQM', '2026-11-30', [stock('USD', 'US', 60), stock('USD', 'US', 5, { cat: 'EP' }), stock('USD', 'BR', 3, { desc: 'ADR' }), stock('USD', 'US', 2, { desc: 'SWAP' }), stock('USD', 'US', 9, { cat: 'STIV' })]);
  assert.equal(f.asOf, '2026-11-30');
  assert.deepEqual(f.equities.map(row => row.pct), [60, 5, 3]);
  assert.equal(f.equities[0].lei, '', 'N/A 不是身分代碼：留著會把所有沒代碼的股票當成同一家');
});

test('讀申報：截斷的檔、別檔基金、沒有日期、佔比讀不出來，都要丟錯', () => {
  const good = filing(E.SOURCES.QQQM, '2026-11-30', [stock('USD', 'US', 99)]);
  assert.throws(() => E.parseFiling(good.slice(0, -30), E.SOURCES.QQQM), /不完整/);
  assert.throws(() => E.parseFiling(good, E.SOURCES.VT), /不是這檔基金/);
  assert.throws(() => E.parseFiling(good.replace('2026-11-30', '2026-02-30'), E.SOURCES.QQQM), /資料日期/);
  assert.throws(() => E.parseFiling(good.replace('<pctVal>99<', '<pctVal><'), E.SOURCES.QQQM), /沒有佔比/);
});

test('一檔股票算哪一國：照裁示的判法逐條對', () => {
  const filings = { ...usual(), VT: read('VT', NEW, [stock('EUR', 'DE', 1, { isin: 'NL0000235190' })]),
    VWO: read('VWO', NEW, [stock('HKD', 'KY', 1, { lei: 'ONLYINVWO' }), stock('USD', 'BR', 1, { lei: 'BRAZIL' })]) };
  const world = E.countryRule(filings, 'URTH'), emerging = E.countryRule(filings, 'IEMG'), outside = E.countryRule(filings, 'VXUS');
  const row = (currency, country, isin = '', lei = '') => ({ currency, country, isin, lei, pct: 1 });
  for (const [rule, stockRow, want, why] of [
    [world, row('USD', 'KY', 'US88032Q1094', 'TENCENTLEI'), '中國', '在中國基金裡出現過的公司，用美元掛牌也是中國'],
    [world, row('USD', 'KY', '', 'ONLYINVWO'), '中國', '中國基金沒有、VWO 用港幣掛牌的'],
    [world, row('USD', 'BR', '', 'BRAZIL'), '其他', 'VWO 裡不是港幣、人民幣的不算中國'],
    [world, row('TWD', 'KY'), '台灣', '幣別只有一國在用'],
    [world, row('HKD', 'HK'), '其他', '已開發市場的港股是香港'],
    [emerging, row('HKD', 'KY'), '中國', '新興市場的港股是中國'],
    [world, row('USD', 'IE', 'IE00B4BNMY34'), '美國', '總部設在愛爾蘭的美國公司'],
    [world, row('USD', 'NL', 'NL0009805522'), '荷蘭', '註冊在荷蘭'],
    [world, row('USD', 'BR'), '其他', '表上沒有巴西'],
    [world, row('USD', 'KY', 'US0000000001'), '其他', '存託憑證不是美國公司'],
    [emerging, row('USD', 'KY'), '其他', '新興市場基金裡的美元股票不會是美國'],
    [emerging, row('USD', 'CN'), '中國', ''],
    [outside, row('USD', 'US'), '其他', '不含美國的基金，美元股票不是美國'],
    [outside, row('USD', 'SG'), '其他', '註冊在新加坡的也一樣'],
    [outside, row('USD', 'NL'), '荷蘭', '看得出是哪一國的照算'],
    [world, row('EUR', 'NL', 'NL0000235190'), '德國', '歐元股票先看 VT 怎麼寫那一檔'],
    [world, row('EUR', 'ES'), '其他', '表上沒有西班牙'],
    [world, row('SEK', 'SE'), '其他', '']
  ]) assert.equal(rule(stockRow), want, `${JSON.stringify(stockRow)} ${why}`);
  assert.equal(E.countryRule(filings, 'VEA')(row('USD', 'US')), '其他', 'VEA 也不含美國');
  // 身分是空的不可以互相配對到
  const noId = { ...usual(), MCHI: read('MCHI', NEW, [stock('HKD', 'KY', 99)]) };
  assert.equal(E.countryRule(noId, 'URTH')(row('USD', 'US')), '美國');
});

test('算出來的比重合計剛好 1；「美國以外」的要扣掉美國再放大', () => {
  const filings = withFund('URTH', []);
  const all = E.weightsFromFilings(filings, 'IWDA'), rest = E.weightsFromFilings(filings, 'XUSE');
  for (const { regions } of [all, rest]) assert.equal(Math.round(Object.values(regions).reduce((a, b) => a + b, 0) * 1e6), 1e6);
  assert.deepEqual(all.regions, COMPOSITION.IWDA.regions);
  assert.equal(rest.regions.美國, undefined);
  assert.equal(rest.regions.日本, Math.round(0.057 / (1 - 0.729) * 1000) / 1000);
});

test('換不換：資料日比較新、差距小就換，同一檔申報的幾個代號一起換', () => {
  const next = E.applyFilings(empty, withFund('IEMG', [['台灣', '韓國', 2]]), ['IEMG']);
  assert.deepEqual(next.blocked, {});
  assert.deepEqual(Object.keys(next.weights).sort(), ['EIMI', 'IEMG']);
  assert.equal(next.weights.EIMI.asOf, NEW);
  assert.equal(next.weights.EIMI.regions.韓國, 0.197);
  assert.equal(E.currentWeights(next, ' eimi ')?.source, 'sec');
  assert.equal(E.currentWeights(next, 'VT')?.source, 'builtin', '沒有新申報的不動');
});

test('換不換：資料日沒有比較新就不動，也不算被擋；同一天用內建表', () => {
  const day = COMPOSITION_AS_OF.IEMG;
  for (const asOf of ['2026-08-31', day]) {
    const next = E.applyFilings(empty, withFund('IEMG', [['台灣', '韓國', 20]], asOf), ['IEMG']);
    assert.deepEqual([next.weights, next.blocked], [{}, {}], asOf);
  }
  assert.equal(E.currentWeights({ weights: { IEMG: { asOf: day, regions: { 台灣: 1 } } } }, 'IEMG')?.source, 'builtin');
});

test('三個來源：資料日新的贏；同一天是自己匯入的檔、內建表、SEC 這個順序', () => {
  const day = COMPOSITION_AS_OF.IEMG, only = (country, asOf) => ({ IEMG: { asOf, regions: { [country]: 1 } } });
  const pick = (file, sec) => E.currentWeights({ files: file ? only('台灣', file) : {}, weights: sec ? only('韓國', sec) : {} }, 'IEMG')?.source;
  for (const [file, sec, want, why] of [
    [day, '', 'file', '同一天：匯入的檔贏內建表'], ['', day, 'builtin', '同一天：內建表贏 SEC'], [NEW, NEW, 'file', '同一天：匯入的檔贏 SEC'],
    [day, NEW, 'sec', 'SEC 比較新'], [NEW, day, 'file', '匯入的檔比較新'], ['2026-01-31', '2026-01-31', 'builtin', '內建表比較新']
  ]) assert.equal(pick(file, sec), want, why);

  // 自動更新沒有涵蓋的代號，也能用匯入的檔；SEC 那一格寫了它也不認
  const smh = { SMH: { asOf: NEW, regions: { 台灣: 1 } } };
  assert.deepEqual(E.updatedWeights({ files: smh }), { SMH: { ...smh.SMH, source: 'file' } });
  assert.deepEqual(E.updatedWeights({ weights: smh }), {});
  assert.ok(COMPOSITION.AAPL && !COMPOSITION_AS_OF.AAPL, '對照：表上有個股，沒有資料日');
  assert.equal(E.currentWeights({ files: { AAPL: smh.SMH } }, 'AAPL')?.source, 'builtin', '個股不能被匯入的檔改掉');
  // 同一天的新申報不蓋掉匯入的檔
  assert.deepEqual(E.applyFilings({ ...empty, files: only('台灣', NEW) }, withFund('IEMG', []), ['IEMG']).weights.IEMG, undefined);
  useUpdatedWeights(E.updatedWeights({ files: smh }));
  try { assert.equal(heldEtfSplits(/** @type {any} */ ([{ symbol: 'SMH', valueTwd: 1 }]))[0].fromSec, false, '匯入的檔不能標自動更新'); } finally { useUpdatedWeights(undefined); }
});

test('不換：有一國差超過 8 個百分點，或中國差一半以上；說得出是哪一國', () => {
  const big = E.applyFilings(empty, withFund('IEMG', [['台灣', '韓國', 8.5]]), ['IEMG']);
  assert.deepEqual(big.weights, {});
  assert.match(big.blocked.EIMI.why, /韓國 17\.7% → 26\.2%|台灣 26\.7% → 18\.2%/);
  assert.equal(big.blocked.EIMI.regions?.韓國, 0.262, '沒換上的那一份要留著，擁有者核對後才能改用');
  assert.equal(E.tooDifferent({ 台灣: 0.2, 韓國: 0.3 }, { 台灣: 0.29, 韓國: 0.1 }), '韓國 30% → 10%', '講差最多的那一國');
  assert.equal(E.tooDifferent({ 台灣: 0.3, 韓國: 0.2 }, { 台灣: 0.1, 韓國: 0.29 }), '台灣 30% → 10%', '反過來也是');
  assert.equal(E.tooDifferent({ 台灣: 0.2 }, { 台灣: 0.28 }), '', '剛好 8 個百分點還可以');
  assert.match(E.tooDifferent({ 中國: 0.026 }, { 中國: 0.013 }), /^中國 2\.6% → 1\.3%$/);
  assert.equal(E.tooDifferent({ 中國: 0.026 }, { 中國: 0.014 }), '');
  assert.equal(E.tooDifferent({ 中國: 0.002 }, { 中國: 0.009 }), '', '兩邊都不到 1% 不看');
  assert.equal(E.tooDifferent({ 其他: 0.1 }, { 其他: 0.5 }), '', '「其他」不比');
});

test('不換：要用到的任何一份，股票合計不像滿倉', () => {
  for (const fund of ['IEMG', 'MCHI', 'VWO', 'VT']) {
    const filings = withFund('IEMG', []);
    filings[fund] = { ...filings[fund], equities: filings[fund].equities.map(row => ({ ...row, pct: row.pct * 0.9 })) };
    const next = E.applyFilings(empty, filings, ['IEMG']);
    assert.deepEqual(next.weights, {}, fund);
    assert.match(next.blocked.IEMG.why, new RegExp(`^${fund} 的申報裡，股票合計是`));
    assert.equal(next.blocked.IEMG.regions, undefined, '檔案不完整，算出來的不能拿來改用');
  }
});

test('被擋下之後，下一份正常的申報進來就換上並收掉記錄', () => {
  const before = { ...empty, blocked: { IEMG: { asOf: '2026-12-15', why: 'x' }, EIMI: { asOf: '2026-12-15', why: 'x' } } };
  const next = E.applyFilings(before, withFund('IEMG', []), ['IEMG']);
  assert.deepEqual(next.blocked, {});
  assert.equal(next.weights.IEMG.asOf, NEW);
});

test('帳本裡壞掉的狀態只丟掉那一格；存檔真的會過這一關', () => {
  const good = { asOf: NEW, regions: { 美國: 0.9, 其他: 0.1 } };
  const dirty = { weights: { VT: good, VWO: { asOf: NEW, regions: { 火星: 1 } }, IEMG: { asOf: NEW, regions: { 台灣: 0.5 } }, QQQ: { asOf: '2026-13-01', regions: { 美國: 1 } }, AAPL: good },
    files: { SMH: good, AAPL: good, VT: { asOf: NEW, regions: { 美國: -1, 其他: 2 } } },
    blocked: { EIMI: { asOf: NEW, why: '' }, VT: { asOf: NEW, why: 'x', regions: { 火星: 1 }, kept: 'yes' }, VEA: { ...good, why: 'x', kept: true, more: 1 } }, accessions: { VT: '0000857489-26-000275', VWO: '../x', VEA: ['0000857489-26-000275'] }, checkedAt: 5, attemptedAt: ['2026-12-31'], failingSince: 'not-a-date', error: 'e' };
  const clean = E.cleanEtfWeights(dirty);
  assert.deepEqual(clean, { accessions: { VT: '0000857489-26-000275' }, weights: { VT: good }, files: { SMH: good }, blocked: { VT: { asOf: NEW, why: 'x' }, VEA: { ...good, why: 'x', kept: true } }, error: 'e' });
  assert.deepEqual(sanitizeDbForWrite({ settings: {}, etfWeights: dirty }).etfWeights, clean);
  const times = { checkedAt: '2026-12-31T03:00:00.000Z', attemptedAt: '2026-12-31T03:00:00.000Z', failingSince: '2026-12-30T03:00:00.000Z' };
  assert.deepEqual(E.cleanEtfWeights(times), { ...empty, ...times });
  for (const bad of [null, 'x', [], JSON.parse('{"weights":{"__proto__":{"asOf":"2026-12-31","regions":{"美國":1}}}}')]) assert.deepEqual(E.cleanEtfWeights(bad), empty);
});

// ---- 畫面與國家上限用的是同一份 ----

test('換過的比重：後端國家上限與投資組合頁用同一份，說明窗寫得出是自動更新的', async () => {
  const db = await getDb();
  db.holdings = [{ id: 'h1', symbol: 'VWO', layer: '衛星', currency: 'TWD', price: 100, quantity: 1000, avgCost: 100 }];
  db.accounts = [{ id: 'a1', name: '現金', type: 'cash', currency: 'TWD', balance: 0 }];
  Object.assign(db.settings, { countryCapPct: 33, chinaCapPct: 100 });
  db.etfWeights = /** @type {any} */ ({});
  const before = buildSummary(db);
  assert.ok(before.reminders.some(r => r.key === 'conc-country-台灣'), '內建表：台灣 35.1% 超過 33%');
  db.etfWeights = /** @type {any} */ ({ weights: { VWO: { asOf: NEW, regions: { 台灣: 0.3, 中國: 0.3, 其他: 0.4 } } }, checkedAt: '2026-12-31T03:00:00.000Z' });
  const after = buildSummary(db);
  assert.ok(!after.reminders.some(r => r.key === 'conc-country-台灣'), '換過之後 30%，沒有超過');
  assert.ok(!after.reminders.some(r => r.key.startsWith('etf-weights')), '換成功不提醒');
  const stopped = buildSummary({ ...db, etfWeights: /** @type {any} */ ({ blocked: { VWO: { asOf: NEW, why: '台灣 35.1% → 50%', regions: { 台灣: 0.5, 中國: 0.2, 印度: 0.16, 其他: 0.14 } } } }) }).reminders.find(r => r.key === 'etf-weights-blocked:VWO');
  assert.deepEqual([stopped?.level, stopped?.module, stopped?.etfCheck?.gap], ['info', '投資', { country: '台灣', now: 0.351, next: 0.5 }]);
  try {
    useUpdatedWeights(after.etfWeights.updated);
    assert.deepEqual(compOf({ symbol: 'vwo' }), { type: 'equity', regions: { 台灣: 0.3, 中國: 0.3, 其他: 0.4 } });
    assert.deepEqual(compOf({ symbol: 'VT' }), COMPOSITION.VT);
    const html = regionInfoHtml(heldEtfSplits(/** @type {any} */ ([{ symbol: 'VWO', valueTwd: 1 }, { symbol: 'VT', valueTwd: 1 }])), 5, { escapeHtml: String, checkedAt: after.etfWeights.checkedAt });
    for (const never of ['not-a-date', null, undefined]) assert.doesNotMatch(regionInfoHtml([], 5, { escapeHtml: String, checkedAt: never }), /上次查是|NaN/);
    assert.match(html, /VWO<\/b>：台灣 30%、中國 30%、其他 40%<span class="muted">（2026\/12\/31 的資料，自動更新）/);
    assert.match(html, /VT<\/b>：[^<]*<span class="muted">（2026\/09\/30 的資料）/);
    assert.match(html, /上次查是 12\/31。/);
  } finally { useUpdatedWeights(undefined); }
  assert.deepEqual(compOf({ symbol: 'VWO' }), COMPOSITION.VWO);
});

test('提醒：只提手上有的；被擋的說哪一檔差在哪；查不到滿 14 天才說；內建表更新過就不再提', () => {
  const now = new Date('2027-01-20T00:00:00Z');
  const state = { ...empty, blocked: { EIMI: { asOf: NEW, why: '台灣 26.7% → 40%' }, VT: { asOf: NEW, why: 'x' } } };
  const [stopped, ...rest] = E.etfWeightReminders(state, ['eimi', 'AAPL'], now);
  assert.deepEqual(rest, []);
  assert.equal(stopped.key, 'etf-weights-blocked:EIMI');
  assert.equal(stopped.etfCheck, undefined, '算不出比重的那種只有文字，沒有卡');
  assert.deepEqual(E.etfWeightReminders(state, ['VT', 'EIMI', 'VT'], now).map(r => r.key).sort(), ['etf-weights-blocked:EIMI', 'etf-weights-blocked:VT'], '一檔一則；同一檔分兩筆持股不重複');
  assert.match(stopped.title, /^EIMI 的國家比重有新資料/);
  assert.match(stopped.detail, /^台灣 26\.7% → 40%（2026-12-31 的資料）/);
  assert.deepEqual(E.etfWeightReminders({ ...empty, blocked: { EIMI: { asOf: '2026-10-31', why: 'x' } } }, ['EIMI'], now), [], '內建表 11/30 比它新');
  const failing = (/** @type {string} */ since) => E.etfWeightReminders({ ...empty, failingSince: since, error: 'SEC 官方資料請求逾時' }, ['VT'], now);
  assert.deepEqual(failing('2027-01-07T00:00:00Z'), []);
  assert.match(failing('2027-01-06T00:00:00Z')[0].title, /已經 14 天查不到/);
  assert.match(failing('2027-01-06T00:00:00Z')[0].detail, /SEC 官方資料請求逾時/);
  assert.deepEqual(E.etfWeightReminders({ ...empty, failingSince: '2026-12-01T00:00:00Z' }, ['AAPL'], now), [], '沒有會自動更新的 ETF 就不用說');
});

// ---- 擁有者核對 ----

const NEXT = { 台灣: 0.401, 中國: 0.164, 韓國: 0.131, 印度: 0.118, 其他: 0.186 };
const stoppedAt = (/** @type {string} */ symbol, /** @type {any} */ regions = NEXT) => ({ ...empty, blocked: { [symbol]: { asOf: NEW, why: 'x', regions } } });
const plain = { esc: (/** @type {any} */ v) => String(v).replace(/</g, '&lt;'), icon: () => '' };
const words = (/** @type {string} */ html) => html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();

test('核對卡與視窗：數字跟兩份比重一致，差最多的那一國上卡片；每一國都列、「其他」放最後；代算的要說是哪一檔', () => {
  const [{ etfCheck }] = E.etfWeightReminders(stoppedAt('EIMI'), ['EIMI'], new Date('2027-01-20T00:00:00Z'));
  assert.ok(etfCheck);
  assert.deepEqual([etfCheck.symbol, etfCheck.from, etfCheck.asOf, etfCheck.nowAsOf], ['EIMI', 'IEMG', NEW, COMPOSITION_AS_OF.EIMI]);
  assert.equal(words(etfCheckCardHtml(etfCheck, true, plain)), `EIMI 台灣比重 待確認 參考值尚未套用 目前採用 26.7% ${COMPOSITION_AS_OF.EIMI.replaceAll('-', '/')} IEMG 參考值 40.1% 2026/12/31 差異 +13.4 個百分點 核對資料`);
  assert.equal(words(etfCheckCardHtml(etfCheck, false, plain)), 'EIMI 台灣比重 待確認 目前採用 26.7% IEMG 參考值 40.1% 差異 +13.4 個百分點 核對資料');
  assert.deepEqual(etfCheck.rows.map(row => row.country), ['台灣', '中國', '韓國', '印度', '其他']);
  for (const row of etfCheck.rows) assert.deepEqual([row.now, row.next], [COMPOSITION.EIMI.regions[row.country], NEXT[/** @type {keyof typeof NEXT} */ (row.country)]], row.country);
  const body = words(etfCheckBodyHtml(etfCheck, plain));
  assert.match(body, /^台灣比重相差 13\.4 個百分點 EIMI 沒有向美國證管會（SEC）申報，參考值由追蹤同一個指數的 IEMG 申報的持股估算。/);
  assert.match(body, /中國 18\.9% 16\.4% −2\.5 韓國/);
  assert.match(body, /核對來源 EIMI 官方資料 IEMG 的 SEC 申報 /);
  const own = E.etfWeightReminders(stoppedAt('VWO', { 台灣: 0.5, 中國: 0.2, 其他: 0.3 }), ['VWO'], new Date())[0].etfCheck;
  assert.ok(own);
  assert.match(words(etfCheckBodyHtml(own, plain)), /參考值由 VWO 向美國證管會（SEC）申報的持股估算。.* SEC 參考值 .* VWO 官方資料 VWO 的 SEC 申報 /);
  assert.match(own.url, new RegExp(`^https://www\\.sec\\.gov/cgi-bin/browse-edgar\\?action=getcompany&CIK=${E.SOURCES.VWO}&type=NPORT-P&`));
});

test('核對視窗：中國差距不大、是差一半以上才停的，要講出這個原因', () => {
  const said = (/** @type {number} */ now, /** @type {number} */ next) => words(etfCheckBodyHtml({ symbol: 'VT', from: '', withoutUs: false, asOf: NEW, nowAsOf: NEW, gap: { country: '中國', now, next }, rows: [], url: '' }, plain));
  assert.match(said(0.026, 0.013), /^中國比重相差 1\.3 個百分點，少了一半以上 /);
  assert.match(said(0.026, 0.053), /^中國比重相差 2\.7 個百分點，變成兩倍以上 /);
  assert.match(said(0.189, 0.289), /^中國比重相差 10\.0 個百分點 /);
});

test('核對視窗：扣掉美國才算出來的要講明；沒有確認過官方頁的代號不給那個連結', () => {
  const urth = withFund('URTH', [['美國', '日本', 8.5]]);
  const said = (/** @type {string} */ symbol) => {
    const [{ etfCheck }] = E.etfWeightReminders({ ...empty, ...urth, blocked: { [symbol]: { asOf: NEW, why: 'x', regions: { 日本: 0.4, 其他: 0.6 } } } }, [symbol], new Date('2027-01-20T00:00:00Z'));
    assert.ok(etfCheck, symbol);
    return words(etfCheckBodyHtml(etfCheck, plain));
  };
  assert.match(said('XUSE'), /XUSE 沒有向美國證管會（SEC）申報，參考值是拿 URTH 申報的持股，扣掉美國再估算。/);
  assert.match(said('XUSE'), /XUSE 官方資料/);
  assert.match(said('IWDA'), /參考值由追蹤同一個指數的 URTH 申報的持股估算。/);
  assert.doesNotMatch(said('EXUS'), /EXUS 官方資料/);
  for (const [symbol, href] of Object.entries(OFFICIAL_PAGES)) {
    assert.ok(Object.hasOwn(COMPOSITION, symbol), symbol);
    assert.match(new URL(href).host, /^(www\.ishares\.com|fund-docs\.vanguard\.com|www\.invesco\.com)$/, symbol);
  }
});

test('核對後的決定：改用就換上、維持就不再提，下一份新申報重新比；日期對不上或算不出比重的不能改用', () => {
  const used = E.decideBlocked(stoppedAt('EIMI'), 'EIMI', NEW, true);
  assert.deepEqual(used, { weights: { EIMI: { asOf: NEW, regions: NEXT } }, blocked: {} });
  assert.deepEqual(E.currentWeights({ ...empty, ...used }, 'EIMI')?.regions, NEXT, '真的變成現在用的那一份');
  const kept = { ...empty, ...E.decideBlocked(stoppedAt('EIMI'), 'EIMI', NEW, false) };
  assert.deepEqual(kept.weights, {});
  assert.deepEqual(E.etfWeightReminders(kept, ['EIMI'], new Date()), []);
  assert.deepEqual(E.cleanEtfWeights(kept).blocked, kept.blocked, '存檔後還記得已經決定過');
  const later = E.applyFilings(kept, withFund('IEMG', [['台灣', '韓國', 8.5]], '2027-03-31'), ['IEMG']);
  assert.deepEqual([later.blocked.EIMI.asOf, later.blocked.EIMI.kept], ['2027-03-31', undefined], '下一份重新問');
  for (const use of [true, false]) assert.equal(E.decideBlocked(kept, 'EIMI', NEW, use), null, '已經選了保留：另一個分頁的舊視窗不能再改');
  assert.equal(E.decideBlocked(stoppedAt('EIMI'), 'EIMI', '2026-12-30', true), null);
  assert.equal(E.decideBlocked(stoppedAt('EIMI'), 'VT', NEW, true), null);
  assert.equal(E.decideBlocked(stoppedAt('EIMI'), '__proto__', NEW, true), null);
  assert.equal(E.decideBlocked({ ...empty, blocked: { EIMI: { asOf: NEW, why: 'x' } } }, 'EIMI', NEW, true), null);
});

test('決定的入口：存進帳本、其他記錄不動；更新過的回 409、少給欄位回 400，都不會改到帳本', async () => {
  const state = { ...stoppedAt('EIMI'), accessions: { VT: '0000857489-26-000275' }, checkedAt: '2026-12-31T03:00:00.000Z' };
  await updateEtfWeights(() => state);
  const server = express().use(express.json()).use(etfWeightsRoutes).listen(0, '127.0.0.1'); await once(server, 'listening');
  const send = async (/** @type {any} */ body) => {
    const res = await fetch(`http://127.0.0.1:${/** @type {any} */ (server.address()).port}/api/etf-weights/decide`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    return [res.status, await res.json()];
  };
  try {
    assert.equal((await send({ symbol: 'EIMI', asOf: '2026-12-30', use: true }))[0], 409);
    for (const bad of [{ asOf: NEW, use: true }, { symbol: 'EIMI', use: true }, { symbol: 'EIMI', asOf: NEW }, { symbol: 'EIMI', asOf: NEW, use: 'true' }]) assert.equal((await send(bad))[0], 400, JSON.stringify(bad));
    assert.deepEqual((await getDb()).etfWeights, { ...state, weights: {}, files: {} });
    assert.deepEqual(await send({ symbol: 'EIMI', asOf: NEW, use: true }), [200, { ok: true }]);
    const saved = /** @type {any} */ ((await getDb()).etfWeights);
    assert.deepEqual([saved.weights.EIMI.regions, saved.blocked, saved.accessions, saved.checkedAt], [NEXT, {}, state.accessions, state.checkedAt]);
    await assert.rejects(decideEtfWeights({ symbol: 'EIMI', asOf: NEW, use: false }), { status: 409 }, '決定過就沒有這一份了');
  } finally { server.close(); await updateEtfWeights(() => ({})); }
});

// ---- 抓檔 ----

const AGENT = 'Test App owner@example.test';
const CIK = '857489';
const atom = (rows) => `<feed>${rows.map(([type, date, accession]) => `<entry><content><accession-number>${accession}</accession-number><filing-date>${date}</filing-date>
  <filing-href>https://www.sec.gov/Archives/edgar/data/${CIK}/${accession.replaceAll('-', '')}/${accession}-index.htm</filing-href><filing-type>${type}</filing-type></content></entry>`).join('')}</feed>`;
/** 假的 SEC：每檔基金一份申報；可指定哪一檔換新申報（rounds）、抓不到（broken）、股票合計不完整（short）。 */
function fakeSec({ round = 1, rounds = {}, asOf = NEW, broken = '', short = '', shift = {} } = {}) {
  const funds = Object.entries(E.SOURCES), calls = [], inits = [];
  const accession = (index) => `0000000001-26-${String((rounds[funds[index][0]] ?? round) * 100 + index).padStart(6, '0')}`;
  const fetchImpl = async (url, init) => {
    calls.push(String(url)); inits.push(init);
    const list = funds.findIndex(([, series]) => String(url).includes(`CIK=${series}&`));
    if (list >= 0) return new Response(atom([['NPORT-P', '2026-06-29', '0000000001-26-000001'], ['NPORT-P', '2026-12-30', accession(list)], ['NPORT-P/A', '2026-12-31', '0000000001-26-000002']]));
    const index = funds.findIndex((_, i) => String(url).includes(accession(i).replaceAll('-', '')));
    const [fund, series] = funds[index];
    if (fund === broken) return new Response('壞掉', { status: 404 });
    const rows = fund === 'MCHI' ? [stock('HKD', 'KY', 99.5, { isin: 'KYG1' })] : rowsLike(fund === 'URTH' ? 'IWDA' : fund, shift[fund]);
    return new Response(filing(series, asOf, fund === short ? rows.slice(0, -1).concat(stock('JPY', 'JP', 1)) : rows));
  };
  return { fetchImpl: /** @type {any} */ (fetchImpl), calls, inits, files: () => calls.filter(url => url.endsWith('primary_doc.xml')).length };
}
const T0 = Date.parse('2027-01-05T00:00:00Z');
/** 一輪：清空狀態（或給定）→ 跑完 → 回帳本裡的狀態。 */
async function run(sec, { at = T0, state, userAgent = AGENT } = {}) {
  setStockFundamentalsOptionsForTest({ fetchImpl: sec.fetchImpl, sleep: async () => {}, minIntervalMs: 0, userAgent });
  try {
    if (state) await updateEtfWeights(() => state);
    await refreshEtfWeights({ now: () => at });
    return /** @type {any} */ ((await getDb()).etfWeights);
  } finally { setStockFundamentalsOptionsForTest(null); }
}

test('申報清單：挑最新一份 NPORT-P，不拿修正版；網址用數字自己組', () => {
  const got = latestFiling(atom([['NPORT-P', '2026-06-29', '0000000001-26-000001'], ['NPORT-P', '2026-09-28', '0000857489-26-000275'], ['NPORT-P/A', '2026-12-01', '0000000001-26-000009']]).replace('https://www.sec.gov/', 'https://evil.test/'));
  assert.deepEqual(got, { accession: '0000857489-26-000275', url: `https://www.sec.gov/Archives/edgar/data/${CIK}/000085748926000275/primary_doc.xml` });
  assert.throws(() => latestFiling('<feed></feed>'), /SEC 的申報清單裡找不到/);
});

test('第一輪全部抓、換上並記下申報；第二輪沒有新申報就一份檔都不抓；只有一檔換新就只抓它和認國家要用的三檔', async () => {
  const first = fakeSec();
  const state = await run(first, { state: {} });
  assert.equal(first.files(), Object.keys(E.SOURCES).length);
  assert.equal(state.weights.VT.asOf, NEW);
  assert.deepEqual(Object.keys(state.accessions).sort(), Object.keys(E.SOURCES).sort());
  assert.equal(state.checkedAt, new Date(T0).toISOString());
  const again = fakeSec();
  const same = await run(again, { at: T0 + 1000 });
  assert.equal(again.files(), 0);
  assert.deepEqual(same.weights, state.weights);
  assert.equal(same.checkedAt, new Date(T0 + 1000).toISOString());
  const files = { SMH: { asOf: NEW, regions: { 台灣: 1 } } };
  assert.deepEqual((await run(fakeSec(), { state: { files } })).files, files, '更新成功不能弄丟匯入的檔');
  const one = fakeSec();
  await run(one, { state: { ...state, accessions: { ...state.accessions, QQQM: '0000000001-25-000001' } } });
  assert.equal(one.files(), 4);
});

test('認國家要用的那三檔申報不完整：全部先不換；它補上正常的那天，卡住的一起重算，沒卡住的不重抓', async () => {
  for (const fund of E.NEEDED) {
    const stuck = await run(fakeSec({ short: fund }), { state: {} });
    assert.deepEqual([Object.keys(stuck.weights).length, Object.keys(stuck.blocked).length], [0, Object.keys(E.TARGETS).length], `對照：${fund} 不完整時全部卡住`);
    const idle = fakeSec();
    await run(idle, { at: T0 + CHECK_EVERY_MS });
    assert.equal(idle.files(), 0, '沒有新申報就不重抓，等它補上');
    const fixed = await run(fakeSec({ rounds: { [fund]: 2 } }), { at: T0 + 2 * CHECK_EVERY_MS });
    assert.deepEqual([fixed.blocked, Object.keys(fixed.weights).length], [{}, Object.keys(E.TARGETS).length], `${fund} 補上之後`);
  }
  // 因為差太多而停下來的（有比重可以核對）不算卡住：決定還沒做或已經做過，都不能被重算洗掉
  const state = await run(fakeSec({ shift: { QQQM: [['美國', '加拿大', 9]] } }), { state: {} });
  assert.ok(state.blocked.QQQM?.regions, '對照：QQQM 差太多');
  const other = fakeSec({ rounds: { MCHI: 2 } });
  const after = await run(other, { state: { ...state, blocked: { ...state.blocked, QQQM: { ...state.blocked.QQQM, kept: true } } } });
  assert.equal(other.files(), 0);
  assert.equal(after.blocked.QQQM.kept, true);
});

test('只連 www.sec.gov，而且不跟轉址：標頭帶著聯絡信箱', async () => {
  const sec = fakeSec();
  await run(sec, { state: {} });
  assert.ok(sec.calls.length > 0 && sec.calls.every(url => url.startsWith('https://www.sec.gov/')));
  assert.ok(sec.inits.every(init => init.redirect === 'error' && init.headers['User-Agent'] === AGENT));
});

test('算總時限只看呼叫端給的時鐘：今天是哪一天都一樣抓得到，也不會一開始就逾時', async (t) => {
  /** @type {string[]} */
  const warned = [];
  const listen = (/** @type {Error} */ warning) => warned.push(warning.name);
  process.on('warning', listen);
  t.after(() => process.off('warning', listen));
  for (const day of ['2020-01-01', '2060-01-01']) {
    const state = await run(fakeSec(), { state: {}, at: Date.parse(day) });
    assert.deepEqual([state.error, state.weights.VT?.asOf], [undefined, NEW], day);
  }
  await new Promise(resolve => setTimeout(resolve, 1));
  assert.deepEqual(warned, [], '等待時間超過計時器上限時，Node 會改成 1 毫秒並發警告');
});

test('有一檔抓不到：原本的比重與申報紀錄都不動，記下從什麼時候開始查不到；之後成功就清掉', async () => {
  const saved = { accessions: {}, weights: { VT: { asOf: '2026-12-01', regions: { 美國: 1 } } }, blocked: {} };
  const state = await run(fakeSec({ broken: 'QQQM' }), { state: saved });
  assert.deepEqual([state.accessions, state.weights], [{}, saved.weights]);
  assert.equal(state.failingSince, new Date(T0).toISOString());
  assert.match(state.error, /HTTP 404/);
  const later = await run(fakeSec({ broken: 'QQQM' }), { at: T0 + 2 * RETRY_AFTER_MS });
  assert.equal(later.failingSince, new Date(T0).toISOString(), '從第一次失敗算起');
  assert.equal(later.attemptedAt, new Date(T0 + 2 * RETRY_AFTER_MS).toISOString());
  const rewound = await run(fakeSec({ broken: 'QQQM' }), { at: T0 - RETRY_AFTER_MS });
  assert.equal(rewound.failingSince, new Date(T0 - RETRY_AFTER_MS).toISOString(), '時鐘往回調過：重新起算');
  const ok = await run(fakeSec(), { at: T0 + 3 * RETRY_AFTER_MS });
  assert.equal(ok.failingSince ?? ok.error, undefined);
});

test('沒有設定聯絡資訊：一個請求都不發，原因寫得出來，而且不含信箱', async () => {
  const sec = fakeSec();
  const state = await run(sec, { state: {}, userAgent: '' });
  assert.equal(sec.calls.length, 0);
  assert.match(state.error, /SEC_USER_AGENT 尚未設定/);
  assert.ok(!JSON.stringify(await run(fakeSec({ broken: 'VT' }), { state: {} })).includes('owner@'));
});

test('多久查一次：查成功隔 7 天、失敗隔 1 天；時鐘往回調過也不會卡住', () => {
  const at = (/** @type {number} */ ago) => new Date(T0 - ago).toISOString();
  assert.equal(shouldCheck({}, T0), true);
  assert.equal(shouldCheck({ checkedAt: at(CHECK_EVERY_MS - 1), attemptedAt: at(CHECK_EVERY_MS - 1) }, T0), false);
  assert.equal(shouldCheck({ checkedAt: at(CHECK_EVERY_MS), attemptedAt: at(CHECK_EVERY_MS) }, T0), true);
  assert.equal(shouldCheck({ attemptedAt: at(RETRY_AFTER_MS - 1) }, T0), false);
  assert.equal(shouldCheck({ attemptedAt: at(RETRY_AFTER_MS) }, T0), true);
  assert.equal(shouldCheck({ checkedAt: at(-RETRY_AFTER_MS), attemptedAt: at(-RETRY_AFTER_MS) }, T0), true);
});

test('開 App 叫一次：馬上回來、背景跑，同時叫兩次只跑一個；雲端模式不跑', async () => {
  await updateEtfWeights(() => ({}));
  const sec = fakeSec();
  /** @type {(value?: unknown) => void} */
  let open = () => {};
  const gate = new Promise(resolve => { open = resolve; });
  setStockFundamentalsOptionsForTest({ fetchImpl: async (url, init) => { await gate; return sec.fetchImpl(url, init); }, sleep: async () => {}, minIntervalMs: 0, userAgent: AGENT });
  try {
    const two = await Promise.all([startEtfWeightsRefresh({ now: () => T0 }), startEtfWeightsRefresh({ now: () => T0 })]);
    assert.deepEqual(two.map(result => result.started).sort(), [false, true]);
    open();
    for (let i = 0; i < 400 && !(await getDb()).etfWeights?.checkedAt; i += 1) await new Promise(resolve => setTimeout(resolve, 10));
    assert.equal(/** @type {any} */ ((await getDb()).etfWeights).weights.VT.asOf, NEW);
    assert.deepEqual(await startEtfWeightsRefresh({ now: () => T0 + 1 }), { started: false, reason: 'recent' });
    process.env.NOTEASY_HOSTED = '1';
    assert.deepEqual(await startEtfWeightsRefresh({ now: () => T0 + 99 * CHECK_EVERY_MS }), { started: false, reason: 'hosted' });
  } finally { delete process.env.NOTEASY_HOSTED; setStockFundamentalsOptionsForTest(null); }
});
