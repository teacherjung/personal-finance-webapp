// @ts-check
// Stage 5b：金融卡帳單在兩本帳裡的列互為條件——走正式 HTTP 的單筆 DELETE 也要擋（Codex #503 r2#1），改分類的「同類一起改」也不能讓兩邊都算或都不算。
// 隔離暫存 DB；合成資料。
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { rmSync } from 'node:fs';
import { once } from 'node:events';

const TEST_STORE = join(tmpdir(), `finance-debit-http-${process.pid}.db`);
process.env.STORE_FILE = TEST_STORE;

const { app } = await import('../server.js');
const { applyBankStatement, listLearnedBank } = await import('../lib/services/bank-import.js');
const { getDb, saveDb } = await import('../lib/repo.js');
const { consumptionByMonth } = await import('../lib/derive.js');
const server = app.listen(0, '127.0.0.1');
await once(server, 'listening');
const port = /** @type {any} */ (server.address()).port;
const base = `http://127.0.0.1:${port}/api`;
const DEL = (/** @type {string} */ p) => fetch(base + p, { method: 'DELETE' });
const PUT = (/** @type {string} */ p, /** @type {any} */ body) => fetch(base + p, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });

after(() => { server.close(); for (const suf of ['', '.bak', '.pre-ledger-migration.bak', '-wal', '-shm', '.json']) { try { rmSync(TEST_STORE + suf); } catch { /* 可能不存在 */ } } });

const MASKED = '**********8791';
const parsed = () => ({
  bank: '台新', referenceDate: '2026-01-31',
  accounts: [{ suffix: '8791', masked: MASKED, balance: 9695, currency: 'TWD', label: '簽帳金融卡', note: '', kind: 'demand', period: '', suffixOnly: true, balanceFromDetail: true }],
  accountCurrency: { [MASKED]: 'TWD' },
  transactions: [{ acctSuffix: '8791', acctMasked: MASKED, date: '2026-01-28', summary: '刷卡消費', direction: 'out', amount: 305, balance: 9695, note: '合成商店Ａ' }],
  cardRows: [{ postDate: '2026-01-28', date: '2026-01-27', amount: 305, fee: 0, lastFour: '8808', desc: '合成商店Ａ', region: 'TW', extra: '' }],
});

test('★正式 HTTP DELETE /api/transactions/:id：卡片帳本那筆與帳戶那筆都不准單筆刪（兩本帳互為條件），其他交易照刪', async () => {
  const db0 = await getDb(); db0.accounts = []; db0.transactions = [{ id: 'manual', date: '2026-01-01', type: 'expense', category: '生活', amount: 1, account: '手打' }]; db0.cards = []; await saveDb(db0);
  await applyBankStatement('QUJD', '', async () => parsed());
  const db = await getDb();
  const cardRow = db.transactions.find((/** @type {any} */ t) => t.ledger === 'card');
  const bankRow = db.transactions.find((/** @type {any} */ t) => t.source === 'bank');
  const r1 = await DEL(`/transactions/${cardRow.id}`);
  assert.equal(r1.status, 400, '★卡片帳本那筆不准單筆刪（刪了＝帳戶那筆留空、消費少算）');
  assert.match((await r1.json()).error, /匯入紀錄/, '白話告訴使用者去哪裡整批刪');
  const r2 = await DEL(`/transactions/${bankRow.id}`);
  assert.equal(r2.status, 400, '★帳戶那筆也不准（逐筆刪光＝銀行批次從匯入紀錄消失、卡片列變孤兒）');
  const r3 = await DEL('/transactions/manual');
  assert.equal(r3.status, 200, '無關的交易照刪');
  const after_ = await getDb();
  assert.equal(after_.transactions.length, 2, '兩筆都還在');
});

/** 刷金融卡的帳單，一個月一筆。綜合對帳單只印帳戶那一區，金融卡的帳單才多了買什麼的那一區（detail）。 */
const month = (/** @type {string} */ mm, /** @type {number} */ amount, detail = false, back = false) => applyBankStatement('QUJD', '', async () => ({ ...parsed(), referenceDate: `2026-${mm}-28`,
  transactions: [{ ...parsed().transactions[0], ...(back ? { summary: '刷卡退貨', direction: 'in' } : {}), date: `2026-${mm}-07`, amount }],
  cardRows: detail ? [{ ...parsed().cardRows[0], postDate: `2026-${mm}-07`, date: `2026-${mm}-06`, amount: back ? -amount : amount }] : [] }));
/** 一份帳單裡好幾筆：日、金額、有沒有明細。 */
const several = (/** @type {string} */ mm, /** @type {[string, number, boolean?][]} */ ...rows) => { let balance = rows.reduce((sum, [, amount]) => sum + amount, 9695); return applyBankStatement('QUJD', '', async () => ({ ...parsed(), referenceDate: `2026-${mm}-28`,
  transactions: rows.map(([day, amount]) => ({ ...parsed().transactions[0], date: `2026-${mm}-${day}`, amount, balance: balance -= amount })),
  cardRows: rows.filter(([, , detail]) => detail).map(([day, amount]) => ({ ...parsed().cardRows[0], postDate: `2026-${mm}-${day}`, date: `2026-${mm}-${day}`, amount })) })); };
const fresh = async (learnedBank = {}) => { const db = await getDb(); Object.assign(db, { accounts: [], transactions: [], cards: [], learnedBank }); await saveDb(db); };
/** 每個月的消費，和帳戶這邊每一筆分到哪裡；不是支出的，前面寫金流。 */
const look = async () => {
  const db = await getDb(), bank = db.transactions.filter((/** @type {any} */ t) => t.source === 'bank');
  return { spent: Object.values(consumptionByMonth(db).byMonth).map(each => Object.values(each).reduce((sum, { total }) => sum + total, 0)),
    sorts: bank.map((/** @type {any} */ t) => (t.type === 'expense' ? '' : `${t.type}/`) + t.category), ids: bank.map((/** @type {any} */ t) => t.id) };
};
/** 只改這一筆。 */
const edit = async (/** @type {string} */ id, /** @type {any} */ body) => { const r = await PUT(`/transactions/${id}`, body); assert.equal(r.status, 200); return r.json(); };
/** 整家店一起改。只有一部分的店才會有的那幾個數，是 0 就不列。 */
const save = async (/** @type {string} */ id, /** @type {string} */ category, /** @type {string} */ subcategory, type = 'expense') => {
  const { changed, skipped, kept, back, unsure, still } = (await edit(id, { type, category, subcategory, applyAll: true })).applied, { spent, sorts } = await look();
  return { changed, skipped, kept, ...Object.fromEntries(Object.entries({ back, unsure, still }).filter(([, count]) => count !== 0)), spent, sorts };
};

test('★刷金融卡的同一家店一起改：明細記在「信用卡費」頁的才沒有分類，其他的消費只記在帳戶這邊；換哪一類，每個月的消費都一樣', async () => {
  await fresh(); await month('05', 500); await month('06', 700, true); await month('07', 900);
  const { ids: [may, june], ...before } = await look();
  assert.deepEqual(before, { spent: [500, 700, 900], sorts: ['其他', '', '其他'] }, '先確認：六月的明細記在卡片那一本，帳戶這邊沒有分類');
  assert.deepEqual(await save(june, '', ''), { changed: 0, skipped: 0, kept: 2, spent: [500, 700, 900], sorts: ['其他', '', '其他'] }, '沒有明細的不跟著變成沒有分類');
  assert.deepEqual(await save(june, '生活', '其他生活雜支'), { changed: 2, skipped: 0, kept: 0, spent: [500, 1400, 900], sorts: ['生活', '生活', '生活'] }, '先確認：有明細的又選了分類，那個月算兩次');
  assert.deepEqual(await save(june, '', ''), { changed: 0, skipped: 0, kept: 2, spent: [500, 700, 900], sorts: ['生活', '', '生活'] }, '改回來，只動有明細的');
  await month('08', 1100);
  assert.deepEqual((await look()).sorts, ['生活', '', '生活', '生活'], '沒有分類說的是那一筆，不是這家店：他教過的分類還在');
  assert.deepEqual(await save(may, '居住', '房貸'), { changed: 2, skipped: 0, kept: 1, spent: [500, 700, 900, 1100], sorts: ['居住', '', '居住', '居住'] }, '有明細的不跟著變成有分類');
  await edit(may, { type: 'expense', category: '飲食', subcategory: '餐廳' }); await edit(june, { type: 'expense', category: '生活', subcategory: '其他生活雜支' });
  assert.deepEqual((await save(june, '', '')).sorts, ['飲食', '', '居住', '居住'], '沒有改成這一類的，留著他一筆一筆選的');
});

test('★刷金融卡的整家店改成內轉，再改回來：每一筆都回到支出，每個月的消費跟原來一樣；下一份帳單也不會又變成內轉', async () => {
  await fresh(); await month('05', 500); await month('06', 700, true); await month('07', 900);
  const { ids: [may, june] } = await look(), all = { changed: 2, skipped: 0, kept: 0, spent: [700], sorts: Array(3).fill('transfer/內轉') };
  assert.deepEqual(await save(may, '內轉', '內轉出', 'transfer'), all, '改成內轉的，不看有沒有明細');
  assert.deepEqual(await save(may, '居住', '房貸'), { changed: 1, skipped: 0, kept: 1, back: 1, spent: [500, 700, 900], sorts: ['居住', '', '居住'] }, '從沒有明細的改回來：有明細的也不留在內轉');
  assert.deepEqual(await save(june, '內轉', '內轉出', 'transfer'), all);
  assert.deepEqual(await save(june, '', ''), { changed: 0, skipped: 0, kept: 2, back: 2, spent: [500, 700, 900], sorts: ['其他', '', '其他'] }, '從有明細的改回來：沒有明細的跟剛匯進來一樣，要有分類');
  await month('08', 1100);
  assert.deepEqual((await look()).sorts, ['其他', '', '其他', '其他']);
  await save(may, '內轉', '內轉出', 'transfer'); await edit(june, { note: '加值' }); await month('09', 1300);
  assert.deepEqual((await look()).sorts, Array(5).fill('transfer/內轉'), '只改說明，不算改回來');
});

test('★刷卡明細的金額後來改過，還是同一筆：整家店一起改，不會又算一次；國外交易服務費是另外記的，不是明細', async () => {
  await fresh(); await month('05', 700, true); await month('06', 900);
  const { ids: [, june] } = await look(), { id } = (await getDb()).transactions.find((/** @type {any} */ t) => t.bankBatch);
  await edit(id, { amount: 70 });   // 在「信用卡費」頁改成自己那一份
  assert.deepEqual(await save(june, '飲食', '餐廳'), { changed: 0, skipped: 0, kept: 1, spent: [70, 900], sorts: ['', '飲食'] });
  await fresh();   // 7,000 那一筆有明細，另外收 70 的服務費；70 那一筆沒有明細
  await applyBankStatement('QUJD', '', async () => ({ ...parsed(), transactions: [[7000, 9765], [70, 9695]].map(([amount, balance], i) => ({ ...parsed().transactions[0], date: `2026-01-1${i}`, amount, balance })),
    cardRows: [{ ...parsed().cardRows[0], postDate: '2026-01-10', date: '2026-01-09', amount: 7000, fee: 70 }] }));
  const { ids: [big], ...before } = await look();
  assert.deepEqual(before, { spent: [7140], sorts: ['', '其他'] });
  assert.deepEqual(await save(big, '', ''), { changed: 0, skipped: 0, kept: 1, ...before });
});

test('★帳戶那一筆的金額後來改過（跟別人分攤）：明細照帳單印的金額找，不會認到別筆的，也不會找不到自己的', async () => {
  await fresh(); await several('05', ['07', 100, true], ['14', 180], ['21', 220, true]);
  const { ids: [first, second, third] } = await look();
  await edit(first, { amount: 90 }); await edit(second, { amount: 100 });
  const now = { spent: [420], sorts: ['', '其他', ''] };
  assert.deepEqual(await save(third, '', ''), { changed: 0, skipped: 0, kept: 1, ...now }, '第二筆改成 100，第一筆的明細不是它的：不會變成沒有分類');
  assert.deepEqual(await save(second, '飲食', '餐廳'), { changed: 0, skipped: 0, kept: 2, ...now, sorts: ['', '飲食', ''] }, '第一筆改成 90，明細還是它的：不會又給分類');
});

test('★帳戶那一筆的金額、日期後來改過，再匯印著明細的那一份帳單：認得出是同一筆，不會又記一次', async () => {
  for (const [change, spent] of /** @type {[any, number][]} */ ([[{ amount: 250 }, 250], [{ date: '2026-05-08' }, 500]])) {
    await fresh(); await month('05', 500); await edit((await look()).ids[0], change); await month('05', 500, true);
    const { ids, ...now } = await look();
    assert.deepEqual([ids.length, now], [1, { spent: [spent], sorts: ['其他'] }], JSON.stringify(change));
  }
});

test('備份裡分類只有空白的，也是沒有分類：再匯印著明細的帳單，明細照記；分不出來的，整家店一起改還是留空', async () => {
  const blankOut = async () => { const db = await getDb(); db.transactions[0].category = ' '; await saveDb(db); };
  await fresh(); await month('05', 500); await blankOut(); await month('05', 500, true);
  assert.deepEqual((await look()).spent, [500], '那一筆算消費時跳過，明細沒記就兩本都沒算到');
  await fresh(); await several('05', ['07', 700, true], ['14', 700]); await month('06', 900); await blankOut();
  assert.deepEqual(await save((await look()).ids[2], '飲食', '餐廳'), { changed: 1, skipped: 0, kept: 0, unsure: 1, spent: [1400, 900], sorts: [' ', '飲食', '飲食'] });
});

test('★帳單印的讀不出來（備份壞掉）：不拿現在的金額猜，留空的還是留空，同一筆消費不會算兩次', async () => {
  await fresh(); await several('05', ['07', 100, true], ['14', 200]);
  const { ids: [first, second] } = await look(), db = await getDb();
  delete db.transactions.find((/** @type {any} */ t) => t.id === first)?.bankRef; await saveDb(db);
  assert.deepEqual(await save(second, '飲食', '餐廳'), { changed: 0, skipped: 0, kept: 0, unsure: 1, spent: [300], sorts: ['', '飲食'] });
});

test('★一份帳單刷了兩筆一樣的錢、明細只有一筆，分不出是哪一筆的：整家店一起改，留空的還是留空，有分類的也不會變成沒有分類；在內轉的留在內轉，等他一筆一筆改', async () => {
  await fresh(); await several('05', ['07', 700, true], ['14', 700]); await month('06', 900);
  const { ids: [blank, sorted, june], ...before } = await look();
  assert.deepEqual(before, { spent: [1400, 900], sorts: ['', '其他', '其他'] }, '先確認：匯入的時候照入帳日對，知道是哪一筆的');
  assert.deepEqual(await save(june, '飲食', '餐廳'), { changed: 1, skipped: 0, kept: 0, unsure: 1, spent: [1400, 900], sorts: ['', '飲食', '飲食'] });
  assert.deepEqual(await save(sorted, '居住', '房貸'), { changed: 1, skipped: 0, kept: 0, unsure: 1, spent: [1400, 900], sorts: ['', '居住', '居住'] });
  assert.deepEqual(await save(blank, '', ''), { changed: 0, skipped: 0, kept: 1, unsure: 1, spent: [1400, 900], sorts: ['', '居住', '居住'] });
  const moved = 'transfer/內轉';
  for (const [category, subcategory, spent] of /** @type {[string, string, number[]][]} */ ([['飲食', '餐廳', [700, 900]], ['', '', [700]]])) {
    assert.deepEqual((await save(june, '內轉', '內轉出', 'transfer')).sorts, Array(3).fill(moved));
    assert.deepEqual(await save(june, category, subcategory), { changed: 0, skipped: 0, kept: 0, unsure: 2, still: 2, spent, sorts: [moved, moved, category] }, '內轉的看不出原來有沒有分類');
  }
  await save(blank, '內轉', '內轉出', 'transfer');
  assert.deepEqual(await save(sorted, '飲食', '餐廳'), { changed: 1, skipped: 0, kept: 0, unsure: 1, still: 1, spent: [1400, 900], sorts: [moved, '飲食', '飲食'] }, '從分不出來的那一筆改：照他選的，另一筆不動，不會算成三筆');
  await edit(blank, { type: 'expense', category: '', subcategory: '' });
  assert.deepEqual(await look().then(({ spent, sorts }) => ({ spent, sorts })), { spent: [1400, 900], sorts: ['', '飲食', '飲食'] }, '另一筆也改回來，跟剛匯進來一樣');
});

test('刷金融卡的「沒有分類」不是規則：以前存下來的，匯入不照著分，設定頁也不列，照學過的一起改也不照它；教過的分類、別種摘要的照舊', async () => {
  const none = { type: 'expense', category: '', subcategory: '' }, key = '刷卡消費|合成商店Ａ';
  await fresh({ [key]: none, '刷卡退貨|合成商店Ａ': { ...none, type: 'income' }, [`${key}２`]: { ...none, category: '居住', subcategory: '房貸' }, '自動扣款|合成商店Ａ': none });
  assert.deepEqual((await listLearnedBank()).map(rule => rule.key), [`${key}２`, '自動扣款|合成商店Ａ']);
  await fresh({ [key]: none }); await month('05', 500); await month('06', 700, true);
  assert.deepEqual(await look().then(({ spent, sorts }) => ({ spent, sorts })), { spent: [500, 700], sorts: ['其他', ''] }, '沒有明細的還留空，那一筆兩本都沒算到');
  const again = async (/** @type {string} */ bankKey) => { const r = await fetch(`${base}/bank-tx/apply-learned`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ bankKey }) }); return [r.status, (await look()).sorts]; };
  const { ids: [may] } = await look(); await edit(may, { type: 'transfer', category: '內轉', subcategory: '內轉出' });
  const db = await getDb(); db.learnedBank = { [key]: none }; await saveDb(db);
  assert.deepEqual(await again(key), [404, ['transfer/內轉', '']], '他改成內轉的，不會又變回支出');
  await fresh({ [key]: { ...none, category: '居住', subcategory: '房貸' } }); await month('05', 500);
  assert.deepEqual((await look()).sorts, ['居住']);
  await fresh({ '自動扣款|合成商店Ａ': none });
  await applyBankStatement('QUJD', '', async () => ({ ...parsed(), transactions: [{ ...parsed().transactions[0], summary: '自動扣款' }], cardRows: [] }));
  assert.deepEqual((await look()).sorts, [''], '他說過是繳信用卡費的');
  await edit((await look()).ids[0], { type: 'expense', category: '居住', subcategory: '房貸' }); const db2 = await getDb(); db2.learnedBank = { '自動扣款|合成商店Ａ': none }; await saveDb(db2);
  assert.deepEqual(await again('自動扣款|合成商店Ａ'), [200, ['']]);
});

test('刷卡退貨的一起改：有明細的才沒有分類，不會變成「其他收入」；沒有明細的留著分類', async () => {
  await fresh(); await month('05', 500, true, true); await month('06', 700, true, true); await month('07', 900, false, true);
  const blank = 'income/', sorted = 'income/其他', { ids: [may, june], sorts } = await look();
  assert.deepEqual(sorts, [blank, blank, sorted]);
  const pick = async (/** @type {string[]} */ ...to) => { const { changed, kept, sorts: now } = await save(may, to[0], to[1], 'income'); return { changed, kept, now }; };
  assert.deepEqual(await pick('其他', '其他收入'), { changed: 0, kept: 1, now: [sorted, blank, sorted] });
  const db = await getDb(); Object.assign(db.transactions.find((/** @type {any} */ t) => t.id === june) || {}, { category: '其他', subcategory: '其他收入' }); await saveDb(db);
  assert.deepEqual(await pick('', ''), { changed: 1, kept: 1, now: [blank, blank, sorted] });
  await month('08', 1100, false, true);
  assert.equal((await look()).sorts.at(-1), sorted, '沒有分類說的是那幾筆，不是這家店的退貨');
});
