// @ts-check
// 定存分開列管（William 2026-08-18 裁示：外幣與台幣定存每筆各自一個帳戶）的行為卷。
// 背景＝真實形（合成假值重現）：台新綜合對帳單「外幣帳戶概要區」把同一帳戶印成多列——活存一列＋
// 每筆定存各一列；「存單號碼」欄**空白**、兩筆定存可完全同值（期間/利率/金額全同）＝沒有現成唯一鍵。
// 身分鍵＝機構|末碼|幣別|起迄日|金額|#序（金額進身分＝不同額不吃列印順序；同值才靠序、互換無感）。
// 假資料鐵則：帳號一律 900100/900200/900300 前綴合成值。
import { test } from 'node:test';
import assert from 'node:assert/strict';

// 2026-08-18（#488 r1#1）：到期歸零只吃**確定性解析**（內建範本）——本卷量的就是模板路線，一律帶旗標。
// 機率性路線（AI／配方）一律不歸零，承重在 test/ai-time-deposit.test.js。
const DET = { deterministic: true };

const { parseBankSummary } = await import('../lib/bank-statement.js');
const { applyBalancesToDb, previewBalancesForDb } = await import('../lib/services/bank-import.js');
const { reconcileBankStatement } = await import('../lib/statement-reconcile.js');
const { cpuMs } = await import('./helpers/cpu-ms.js');

const L = (/** @type {any[][]} */ pairs) => ({ y: 0, cells: pairs.map((p) => ({ x: p[0], s: p[1] })) });
/** 概要（外幣定存三筆：101.88＋兩筆同值 50.94；活存 JPY/USD）＋台幣區含定存列。 */
const summaryLines = () => [
  L([[47, '新臺幣帳戶概要區'], [452, '現值參考日:2026/01/31']]),
  L([[78, '帳號類別'], [163, '帳戶號碼'], [300, '定存/專案起迄日'], [433, '帳戶餘額'], [509, '備註']]),
  L([[50, '新臺幣活存'], [150, '900100****3301'], [473, '$9,000']]),
  L([[50, '新臺幣定存'], [150, '900100****3301'], [300, '2026/01/10~2026/07/10'], [380, '1.600%'], [473, '$20,000']]),
  L([[47, '合計'], [445, '$29,000']]),
  L([[47, '外幣帳戶概要區'], [452, '現值參考日:2026/01/31']]),
  L([[367, 'JPY']]),
  L([[56, '外幣活存'], [108, '900300****162'], [436, '$0'], [491, '$0'], [513, 'Richart']]),
  L([[366, 'USD']]),
  L([[56, '外幣活存'], [108, '900300****162'], [436, '$0.02'], [491, '$1'], [513, 'Richart']]),
  L([[56, '外幣定存'], [108, '900300****162'], [250, '2026/01/25~2026/04/25'], [330, '1.850%'], [436, '$101.88'], [491, '$3,207'], [513, 'Richart']]),
  L([[56, '外幣定存'], [108, '900300****162'], [250, '2026/01/25~2026/04/25'], [330, '1.850%'], [436, '$50.94'], [491, '$1,603'], [513, 'Richart']]),
  L([[56, '外幣定存'], [108, '900300****162'], [250, '2026/01/25~2026/04/25'], [330, '1.850%'], [436, '$50.94'], [491, '$1,603'], [513, 'Richart']]),
  L([[47, '合計'], [490, '0']]),
];
const parsedOf = (/** @type {string|null} */ ref = '2026-01-31') => {
  const r = parseBankSummary(summaryLines());
  return { bank: '台新', referenceDate: ref ?? r.referenceDate, accounts: r.accounts, accountCurrency: r.accountCurrency };
};
const dbOf = (/** @type {any[]} */ accounts = []) => ({ accounts });

test('解析｜定存列結構化：kind=time＋period 抓到；同值兩筆各自保留（不塌列）', () => {
  const r = parseBankSummary(summaryLines());
  const cds = r.accounts.filter((a) => a.kind === 'time');
  assert.equal(cds.length, 4, '台幣 1＋外幣 3（含同值兩筆）');
  assert.equal(cds[0].period, '2026/01/10~2026/07/10', '台幣定存期間');
  assert.deepEqual(cds.slice(1).map((a) => a.period), Array(3).fill('2026/01/25~2026/04/25'));
  assert.deepEqual(cds.slice(1).map((a) => a.balance), [101.88, 50.94, 50.94], '★同值兩筆都在（分開列管的前提）');
  const demand = r.accounts.filter((a) => a.kind === 'demand');
  assert.ok(demand.every((a) => a.period === ''), '活存列無期間');
});

test('套用｜每筆定存各自建帳戶：同值兩筆＝第1筆/第2筆；不同額自成一戶不帶序；活存照舊', () => {
  const db = dbOf();
  const r = applyBalancesToDb(db, /** @type {any} */ (parsedOf()), DET);
  assert.equal(r.created, 7, '台幣活存＋台幣定存＋JPY 活存＋USD 活存＋三筆 USD 定存（JPY 0 也建＝既有行為）');
  const names = db.accounts.map((a) => a.name);
  assert.ok(names.includes('台新 USD 定存 2026/01/25〜2026/04/25・$101.88'), `不同額＝不帶序（實得 ${JSON.stringify(names)}）`);
  assert.ok(names.includes('台新 USD 定存 2026/01/25〜2026/04/25・$50.94（第1筆）'), '★同值第 1 筆');
  assert.ok(names.includes('台新 USD 定存 2026/01/25〜2026/04/25・$50.94（第2筆）'), '★同值第 2 筆（舊版被 first-wins 吃掉的那筆）');
  assert.ok(names.includes('台新 定存 2026/01/10〜2026/07/10・$20000'), '台幣定存也分開列管');
  const cdAccs = db.accounts.filter((a) => a.cdKey);
  assert.equal(cdAccs.length, 4);
  assert.ok(cdAccs.every((a) => a.type === 'cash' && a.balanceAsOf === '2026-01-31'), '定存＝cash 型（緊急預備金分子「活存定存都算」＝derive 既有語意）');
});

test('套用｜次月同帳單重匯＝精確更新既有定存帳戶、不重複建；到期（列消失＋過迄日）＝歸零加註「已到期」（William 2026-08-18 裁示 b 改版）', () => {
  const db = dbOf();
  applyBalancesToDb(db, /** @type {any} */ (parsedOf('2026-01-31')), DET);
  const afterFirst = db.accounts.length;
  const r2 = applyBalancesToDb(db, /** @type {any} */ (parsedOf('2026-02-28')), DET);
  assert.equal(db.accounts.length, afterFirst, '★同批定存全部配回原帳戶（cdKey 精確配對）——重建＝配對壞了');
  assert.equal(r2.created, 0);
  assert.ok(db.accounts.filter((a) => a.cdKey).every((a) => a.balanceAsOf === '2026-02-28'), '每筆定存的餘額更新日都跟上');
  // 到期：帳單不再印定存列（只剩活存）＋現值參考日已過迄日（外幣定存迄日 2026/04/25、台幣 2026/07/10）
  const noCd = /** @type {any} */ (parsedOf('2026-05-31'));
  noCd.accounts = noCd.accounts.filter((/** @type {any} */ a) => a.kind !== 'time');
  const r3 = applyBalancesToDb(db, noCd, DET);
  const cds = db.accounts.filter((a) => a.cdKey);
  assert.equal(cds.length, 4, '★到期不刪（帳戶留著＝歷史與掛名不斷線）');
  const usd = cds.filter((a) => a.currency === 'USD');
  assert.equal(r3.matured, 3, '★三筆外幣定存過了迄日＝歸零（裁示 b）');
  assert.ok(usd.every((a) => a.balance === 0 && /（已到期）/.test(String(a.name))), '★歸零＋名稱加「已到期」');
  assert.ok(usd.every((a) => a.balanceAsOf === '2026-05-31'), '歸零那一刻的參考日');
  const twd = cds.find((a) => a.currency === 'TWD');
  assert.equal(twd?.balance, 20000, '★台幣定存迄日 2026/07/10 還沒到＝不動（只有過了迄日才歸零）');
  assert.ok(!/（已到期）/.test(String(twd?.name)), '沒到期不加註');
});

test('到期歸零｜三個條件缺一不可：別家帳單／這期還印著／迄日未到／讀不出迄日＝一律不歸零（不誤歸零）', () => {
  const base = () => [{ id: 'x', name: '台新 USD 定存 A', type: 'cash', bank: '台新', currency: 'USD', balance: 100,
    accountNo: '900300****162', cdKey: '台新|162|USD|2026/01/25~2026/04/25|100|#1', balanceAsOf: '2026-01-31' }];
  const noCdParsed = (/** @type {string} */ ref, /** @type {any} */ over = {}) => {
    const p = /** @type {any} */ (parsedOf(ref));
    p.accounts = p.accounts.filter((/** @type {any} */ a) => a.kind !== 'time');
    return { ...p, ...over };
  };
  // ①別家帳單（機構不同）＝不判它死活
  const d1 = dbOf(base());
  applyBalancesToDb(d1, /** @type {any} */ ({ ...noCdParsed('2026-05-31'), bank: '一銀' }), DET);
  assert.equal(d1.accounts[0].balance, 100, '★別家帳單不得歸零本行定存');
  // ②這張帳單沒涵蓋這個末碼＝不判（帳號集合裡沒有 162）
  const d2 = dbOf(base());
  const p2 = noCdParsed('2026-05-31');
  p2.accounts = p2.accounts.filter((/** @type {any} */ a) => a.suffix !== '162');
  p2.accountCurrency = Object.fromEntries(Object.entries(p2.accountCurrency).filter(([k]) => !k.endsWith('162')));
  applyBalancesToDb(d2, /** @type {any} */ (p2), DET);
  assert.equal(d2.accounts[0].balance, 100, '★帳單沒涵蓋該帳號＝不判死活');
  // ③迄日未到
  const d3 = dbOf(base());
  applyBalancesToDb(d3, /** @type {any} */ (noCdParsed('2026-03-31')), DET);
  assert.equal(d3.accounts[0].balance, 100, '★迄日 4/25 未到＝不歸零');
  // ④讀不出迄日（舊帳戶 cdKey 無期間）＝fail-safe 不歸零
  const d4 = dbOf([{ ...base()[0], cdKey: '台新|162|USD||100|#1' }]);
  applyBalancesToDb(d4, /** @type {any} */ (noCdParsed('2026-05-31')), DET);
  assert.equal(d4.accounts[0].balance, 100, '★讀不出迄日＝不歸零（fail-safe）');
  // ⑤這期還印著（正常在存）＝不歸零：帳戶的 cdKey 用**帳單真的會產生**的那把（金額 101.88），
  //   餘額先設成舊值 1 來驗「有被更新、沒被歸零」。
  const d5 = dbOf([{ id: 'y', name: '台新 USD 定存 B', type: 'cash', bank: '台新', currency: 'USD', balance: 1,
    accountNo: '900300****162', cdKey: '台新|162|USD|2026/01/25~2026/04/25|101.88|#1', balanceAsOf: '2026-01-31' }]);
  applyBalancesToDb(d5, /** @type {any} */ (parsedOf('2026-05-31')), DET);
  const still = d5.accounts.find((a) => a.cdKey === '台新|162|USD|2026/01/25~2026/04/25|101.88|#1');
  assert.equal(still?.balance, 101.88, '★這期還印著＝照常更新、不歸零（雖然過了迄日）');
  assert.ok(!/（已到期）/.test(String(still?.name)), '還印著就不加註');
});

/** 帳號那一格寫了什麼，五月的對帳單印了哪一個，那張到期的定存剩多少；預覽和寫入要說得一樣 @param {any} accountNo @param {any} parsed */
const leftAfter = (accountNo, parsed) => {
  const db = dbOf([{ id: 'x', name: '台新 USD 定存 A', type: 'cash', bank: '台新', currency: 'USD', balance: 100, accountNo, cdKey: '台新|162|USD|2026/01/25~2026/04/25|100|#1', balanceAsOf: '2026-01-31' }]);
  const said = previewBalancesForDb(/** @type {any} */ (db), parsed, DET).rows.some(r => r.action === 'mature-zero');
  applyBalancesToDb(db, parsed, DET);
  assert.equal(said, db.accounts[0].balance === 0, `${JSON.stringify(accountNo)?.slice(0, 40)}：預覽說的跟寫進去的不一樣`);
  return db.accounts[0].balance;
};
/** 五月的對帳單，概要區只印了這一個 162 的活存 @param {string} masked */
const mayOf = (masked) => /** @type {any} */ ({ ...parsedOf('2026-05-31'), accountCurrency: { [masked]: 'USD' }, accounts: [masked, '900700****707'].map(no => ({ masked: no, suffix: no.slice(-3), kind: 'demand', period: '', currency: 'USD', balance: 7 })) });

test('到期歸零｜末幾碼一樣、看得到的前幾碼不一樣，是別的帳戶：帳單上只有那一個，定存留著，預覽也不說到期', () => {
  const MINE = '900300****162', OTHER = '900200****162';
  /** 五月的帳單，末碼 162 的帳號：概要區印了哪幾個活存、幣別表有哪幾個（沒有餘額的只在那裡） @param {string[]} rows @param {string[]} table */
  const may = (rows, table) => /** @type {any} */ ({ ...parsedOf('2026-05-31'), accountCurrency: Object.fromEntries(table.map(no => [no, 'USD'])),
    accounts: [...rows, '900700****707'].map(masked => ({ masked, suffix: masked.slice(-3), kind: 'demand', period: '', currency: 'USD', balance: 7 })) });
  for (const [why, accountNo, rows, table, left] of /** @type {[string, any, string[], string[], number][]} */ ([
    ['只印了別的帳戶', MINE, [OTHER], [OTHER], 100], ['別的帳戶沒有餘額', MINE, [], [OTHER], 100], ['他填了完整的帳號', '900300880162', [OTHER], [OTHER], 100], ['一樣，中間有橫線', '9003008801-62', [OTHER], [OTHER], 100],
    ['印了它', MINE, [MINE], [MINE], 0], ['印了它，沒有餘額', MINE, [], [MINE], 0], ['印了它，幣別表沒有', MINE, [MINE], [], 0], ['兩個都印了', MINE, [OTHER, MINE], [OTHER, MINE], 0], ['兩個都印了，它在前面', MINE, [MINE, OTHER], [MINE, OTHER], 0],
    ['印了它，他填的是完整的帳號', '900300880162', [MINE], [MINE], 0],
    ['他填的是存單自己的號碼', '770077', [MINE], [MINE], 0], ['只知道末幾碼', '****162', [MINE], [MINE], 0], ['帳號清掉了', '', [MINE], [MINE], 0],
    // 他自己改過寫法：印的就是它，照樣歸零；不歸零，回到活存的錢會多算一次
    ['只填末幾碼', '162', [MINE], [MINE], 0], ['末四碼', '0162', [MINE], [MINE], 0], ['前面加了銀行代碼', '812-900300****162', [MINE], [MINE], 0], ['前面加了銀行代碼，完整的', '(812) 9003-0088-0162', [MINE], [MINE], 0],
    ['銀行代碼跟帳號連著', '812900300880162', [MINE], [MINE], 0], ['前面補了零', '00900300880162', [MINE], [MINE], 0], ['後面寫了字', '900300880162（定存）', [MINE], [MINE], 0], ['看得見的比較少', '9003****162', [MINE], [MINE], 0],
    ['加了銀行代碼，印的是別的帳戶', '812-900300****162', [OTHER], [OTHER], 100], ['後面寫了字，印的是別的帳戶', '900300880162（定存）', [OTHER], [OTHER], 100], ['用 x 遮住、後面寫了字', '9003xxxx162（定存）', [MINE], [MINE], 0], ['用 x 遮住、後面寫了字，印的是別的帳戶', '9003xxxx162（定存）', [OTHER], [OTHER], 100], ['前幾碼看得見的不多，印的是別的帳戶', '9003****162', [OTHER], [OTHER], 100], ['只看得見前三碼，印的是別的帳戶', '903****162', [OTHER], [OTHER], 100],
    ['只填末幾碼，看不出印的是不是別的帳戶', '162', [OTHER], [OTHER], 0],
  ])) {
    assert.equal(leftAfter(accountNo, may(rows, table)), left, why);
  }
});

test('到期歸零｜帳號那一格是他自己寫的：前後的字、編號、銀行代碼、補的零都不影響，印的是它就歸零；印的是別的帳戶，看得出來就留著', () => {
  const MINE = '900300****162', OTHERS = ['900200****162', '300200****162'];
  /** @param {any} accountNo @param {string[]} papers */
  const left = (accountNo, papers) => papers.map(masked => leftAfter(accountNo, mayOf(masked)));
  for (const typed of ['USD 900300****162', 'Richart 900300****162', '台新 USD 900300****162', 'TSB-900300****162', 'CD 900300880162', '#1 900300****162', 'No.2 900300880162', '0001-900300****162', '0001-9003****162', 'Tax900300****162',
    '900300****162 USD', '900300880162 CD', '900300****162（*主戶）', '900300****162（2026/04/25 到期）', '900300****707 900300****162', '555555****707 900300880162', '2026-04-25 900300****162', '900300880162 2 900300****162',
    '812-900300****162', '812 00900300880162', '812-00900300880162', '812900300****162', '81200900300880162', '812-9003-0088-0162', '8120012-900300880162', '0012900300880162', '8120012900300****162', '00900300****162', '009003****162',
    '9003008162', '9003xx162（定存）', '900300●●●●162（定存）', '900300••••162（定存）', '900300××××162（定存）', '900300ＸＸＸＸ１６２', '900300 **** 162', '900300-****-162'])
    assert.deepEqual([left(typed, [MINE]), left(typed, OTHERS)], [[0], [100, 100]], typed);
  // 前面看得到的不到三碼，或中間不是遮住的：看不出印的是不是別的帳戶，跟只填末幾碼一樣歸零。留著的話，錢回到活存之後會多算一次
  for (const typed of ['812-90****162', '81290****162', '812-****162', '#1 ****162', '#1 812-****162', '00****162', '300880162', '900300x162', '900300...162', '900300****162 1', '900300****162、900200****162', JSON.parse('{"toString":null}')])
    assert.deepEqual(left(typed, [MINE, OTHERS[0]]), [0, 0], JSON.stringify(typed));
  // 橫線前面的三碼，可能是帳號的開頭，也可能是另外加的
  assert.deepEqual(left('900-300****162', [MINE, ...OTHERS]), [0, 100, 0]);
  // 對帳單自己印的就有零：零是帳號的一部分，不是補上去的
  for (const printed of ['0000****162', '009003****162']) assert.deepEqual(left(printed, [printed, ...OTHERS]), [0, 100, 100], printed);
  for (const [typed, printed] of [['00900300880162', '009003****162'], ['0000123****162', '000012****162']]) assert.deepEqual(left(typed, [printed, ...OTHERS]), [0, 100, 100], typed);
  // 反過來，零是對帳單印的，他寫的沒有；還有帳號自己就是 812 開頭的
  for (const [typed, printed] of [['900300880162', '009003****162'], ['812-900300880162', '009003****162'], ['900300****162', '009003****162'], ['812-000-900300162', '812000****162']]) assert.deepEqual(left(typed, [printed, ...OTHERS]), [0, 100, 100], typed);
});

test('到期歸零｜看得到前六碼的、或寫了整串的，跟印的不一樣就留著，帳號裡面剛好有 812、有零、有跟印的一樣的幾碼也是；812 或零開頭、後面接得上的除外', () => {
  for (const typed of ['90812****162', '0900300162', '0090030162', '000900300162', '000090030162', '00000900300162', '812900300162', '812000123162', '908120088162', '981200088162',
    '90-0300-880-162', '90-0300-880162', '90-1300-88162', '01-234567162', '20-0101-000162', '812-000900300162', '00-0900300162', '09-0030-088162'])
    for (const printed of ['555555****162', '900200****162']) assert.equal(leftAfter(typed, mayOf(printed)), 100, `${typed}：印的是 ${printed}`);
  for (const [typed, printed] of [['900300****162', '162****162'], ['900300****162', '300****162'], ['900300****162', '00300****162'], ['900300880162', '300880****162'], ['900300880162', '008801****162'], ['900300880162', '880162****162'], ['90812300****162', '300200****162']])
    assert.equal(leftAfter(typed, mayOf(printed)), 100, `${typed}：印的是 ${printed}`);
  // 對帳單自己建的就是前六碼。812 或零開頭、後面剛好接得上的，分不出前面是不是另外加的，跟只填末幾碼一樣歸零
  const three = Array.from({ length: 1000 }, (_, n) => String(n).padStart(3, '0')), heads = three.flatMap(n => [`812${n}`, `000${n}`, `00${n}2`, `0${n}20`, `${n}812`, `${n[0]}812${n.slice(1)}`]);
  for (const [printed, unclear] of [['900200', ['000900', '009002', '090020', '812900']], ['555552', ['000555', '812555']]])
    assert.deepEqual([...new Set(heads)].filter(head => leftAfter(`${head}****162`, mayOf(`${printed}****162`)) === 0).sort(), unclear, printed);
});

test('到期歸零｜帳號那一格寫得很長的，對帳單照樣匯得進來，也不多燒 CPU', () => {
  // 量到的是 3 毫秒以內。壞法：不只看最後幾段，兩萬段的那一種要五千毫秒以上。這裡是純計算，沒有等檔案或網路；等待的時間這把尺量不到
  for (const typed of ['*1'.repeat(20_000) + '62', '9'.repeat(30_000) + '162', '1 '.repeat(20_000) + '900300****162']) {
    const spent = cpuMs(() => assert.equal(leftAfter(typed, mayOf('900300****162')), 0, typed.slice(0, 20)));
    assert.ok(spent < 700, `${typed.slice(0, 20)}：用了 ${Math.round(spent)} 毫秒的 CPU`);
  }
});

test('到期歸零｜末幾碼一樣的另一個帳戶：從匯入走一次，它的對帳單匯進來，原來那張到期的定存還在，合計沒有少', () => {
  /** @param {string} masked @param {string} ref @param {any[]} rows */
  const paper = (masked, ref, rows) => /** @type {any} */ ({ bank: '台新', referenceDate: ref, accountCurrency: { [masked]: 'TWD' }, accounts: rows.map(row => ({ masked, suffix: '3301', currency: 'TWD', kind: 'demand', period: '', ...row })) });
  const db = dbOf(), total = () => db.accounts.reduce((sum, a) => sum + a.balance, 0);
  applyBalancesToDb(db, paper('900100****3301', '2026-11-30', [{ balance: 200000 }, { kind: 'time', period: '2026/06/07~2026/12/07', balance: 170000 }]), DET);
  assert.equal(total(), 370000, '前提：活存和定存都建起來了');
  applyBalancesToDb(db, paper('900200****3301', '2026-12-31', [{ balance: 80000 }]), DET);
  assert.deepEqual([db.accounts.length, total()], [3, 450000]);
  applyBalancesToDb(db, paper('900100****3301', '2026-12-31', [{ balance: 370700 }]), DET);   // 它自己的對帳單不再印那一張：到期，錢回到活存
  assert.deepEqual([db.accounts.length, total()], [3, 450700]);
});

test('到期歸零｜預覽就看得到（所見即所得）＋完成提示會講；已歸零的不重複動', async () => {
  const { bankApplyDoneText } = await import('../public/modules/cashflow-model.js');
  const db = dbOf([{ id: 'x', name: '台新 USD 定存 A', type: 'cash', bank: '台新', currency: 'USD', balance: 100,
    accountNo: '900300****162', cdKey: '台新|162|USD|2026/01/25~2026/04/25|100|#1', balanceAsOf: '2026-01-31' }]);
  const p = /** @type {any} */ (parsedOf('2026-05-31'));
  p.accounts = p.accounts.filter((/** @type {any} */ a) => a.kind !== 'time');
  const pv = previewBalancesForDb(db, p, DET);
  const row = pv.rows.find((r) => r.action === 'mature-zero');
  assert.ok(row, '★預覽要列出到期歸零那一列（不能匯入後才發現餘額被清成 0）');
  assert.equal(row.balance, 0);
  assert.equal(row.oldBalance, 100);
  assert.match(String(row.label), /（已到期）/);
  const r = applyBalancesToDb(db, p, DET);
  assert.equal(r.matured, 1);
  assert.match(bankApplyDoneText(/** @type {any} */ (r), /** @type {any} */ ({ imported: 0 })), /1 筆定存已到期歸零/, '★完成提示要講（餘額被清了卻不說＝畫面說謊）');
  const again = applyBalancesToDb(db, /** @type {any} */ ({ ...p, referenceDate: '2026-06-30' }), DET);
  assert.equal(again.matured, undefined, '★已歸零的不重複動（不重寫日期、不重複加註）');
  assert.equal(db.accounts[0].name.match(/（已到期）/g)?.length, 1, '「已到期」只加一次');
});

test('保護｜活存列絕不配到定存帳戶（cdKey 帳戶不進泛用比對）——同末碼同幣別也不行', () => {
  const db = dbOf([{ id: 'cd1', name: '台新 定存', type: 'cash', bank: '台新', currency: 'TWD', balance: 20000, accountNo: '900100****3301', cdKey: '台新|3301|TWD|2026/01/10~2026/07/10|20000|#1', balanceAsOf: '2025-12-31' }]);
  const parsed = /** @type {any} */ (parsedOf());
  parsed.accounts = parsed.accounts.filter((/** @type {any} */ a) => a.kind === 'demand' && a.currency === 'TWD');
  const r = applyBalancesToDb(db, parsed, DET);
  assert.equal(db.accounts.find((a) => a.id === 'cd1')?.balance, 20000, '★活存 9,000 不可蓋進定存帳戶（matchAccount 的 cdKey 護欄）');
  assert.equal(r.created, 1, '活存自己新建一戶');
});

test('預覽＝套用：定存列各自成列（含名稱）、去重與套用同一套（舊版 preview 不去重＝所見≠所得的縫）', () => {
  const db = dbOf();
  const pv = previewBalancesForDb(db, /** @type {any} */ (parsedOf()), DET);
  const apply = applyBalancesToDb(dbOf(), /** @type {any} */ (parsedOf()), DET);
  const actionable = pv.rows.filter((r) => r.action === 'create').length;
  assert.equal(actionable, apply.created, `★預覽 create 筆數＝套用 created（實得 ${actionable} vs ${apply.created}）`);
  const cdLabels = pv.rows.map((r) => r.label).filter((l) => /定存/.test(String(l)));
  assert.ok(cdLabels.includes('台新 USD 定存 2026/01/25〜2026/04/25・$50.94（第2筆）'), '預覽就看得到「第2筆」＝所見即所得');
  // 同批重複活存列（同遮罩同幣別）＝預覽也去重（與套用一致）
  const dup = /** @type {any} */ (parsedOf());
  dup.accounts = [...dup.accounts, dup.accounts.find((/** @type {any} */ a) => a.kind === 'demand' && a.currency === 'TWD')];
  const pv2 = previewBalancesForDb(dbOf(), dup, DET);
  const apply2 = applyBalancesToDb(dbOf(), dup, DET);
  assert.equal(pv2.rows.length, pv.rows.length, '★重複列在預覽就被去掉');
  assert.equal(apply2.created, apply.created);
});

test('對帳閘｜台幣定存列不進「末筆對概要」（定存沒有明細；同遮罩會拿活存末筆去對定存金額＝合法帳單整份誤擋）', () => {
  const parsed = /** @type {any} */ (parsedOf());
  // 活存明細：末筆餘額 9,000＝對得上活存概要；若定存列也被拿去對＝9,000 vs 20,000 必炸
  parsed.transactions = [
    { acctSuffix: '3301', acctMasked: '900100****3301', date: '2026-01-05', summary: '存入', direction: 'in', amount: 100, balance: 8900, note: '' },
    { acctSuffix: '3301', acctMasked: '900100****3301', date: '2026-01-06', summary: '存入', direction: 'in', amount: 100, balance: 9000, note: '' },
  ];
  const rec = reconcileBankStatement(parsed);
  assert.ok(!rec.problems.some((/** @type {any} */ p) => p.code === 'bank-end-balance'), `★定存列要跳過末筆對概要（實得 ${JSON.stringify(rec.problems.map((/** @type {any} */ p) => p.code))}）`);
  // 活存概要本身仍被守著：把活存概要改錯＝照樣紅（skip 只限定存列、不是把整道拆了）
  const bad = /** @type {any} */ (parsedOf());
  bad.transactions = parsed.transactions;
  const twd = bad.accounts.find((/** @type {any} */ a) => a.kind === 'demand' && a.currency === 'TWD');
  twd.balance = 7777;
  const rec2 = reconcileBankStatement(bad);
  assert.ok(rec2.problems.some((/** @type {any} */ p) => p.code === 'bank-end-balance'), '★活存列照樣進末筆對概要');
});

test('Grok 補強｜kind 負向：「定期定額」不當定存；period 分隔符變體（〜/至/-）都抓得到', () => {
  const lines = [
    L([[47, '新臺幣帳戶概要區'], [452, '現值參考日:2026/01/31']]),
    L([[50, '定期定額'], [150, '900100****3301'], [473, '$5,000']]),
    L([[50, '新臺幣定存'], [150, '900100****3301'], [300, '2026/01/10〜2026/07/10'], [473, '$1,000']]),
    L([[50, '新臺幣定存'], [150, '900100****3301'], [300, '2026/01/10至2026/07/10'], [473, '$2,000']]),
    L([[50, '定期存款'], [150, '900100****3301'], [300, '2026/01/10-2026/07/10'], [473, '$3,000']]),
  ];
  const r = parseBankSummary(lines);
  assert.equal(r.accounts[0].kind, 'demand', '★「定期定額」是投資申購、誤中＝建假定存戶＋末筆閘卸甲');
  assert.deepEqual(r.accounts.slice(1).map((a) => a.kind), ['time', 'time', 'time']);
  assert.ok(r.accounts.slice(1).every((a) => a.period === '2026/01/10~2026/07/10'), `★三種分隔符都抓到**且正規化成同一表示**（r1#1：原樣入鍵＝換分隔符就裂戶；實得 ${JSON.stringify(r.accounts.map((a) => a.period))}）`);
});

test('Grok 補強｜次月列印順序打亂＝異值定存照樣精確配回（金額進身分的承重；同值互換＝無感）', () => {
  const db = dbOf();
  applyBalancesToDb(db, /** @type {any} */ (parsedOf('2026-01-31')), DET);
  const n = db.accounts.length;
  const m2 = /** @type {any} */ (parsedOf('2026-02-28'));
  const cds = m2.accounts.filter((/** @type {any} */ a) => a.kind === 'time');
  m2.accounts = [...m2.accounts.filter((/** @type {any} */ a) => a.kind !== 'time'), ...cds.reverse()];   // 101.88 移到最後
  const r = applyBalancesToDb(db, m2, DET);
  assert.equal(r.created, 0, '★順序打亂不得裂戶（金額在身分裡）');
  assert.equal(db.accounts.length, n);
  const big = db.accounts.find((a) => /101\.88/.test(String(a.name)));
  assert.equal(big?.balanceAsOf, '2026-02-28', '101.88 那顆真的被更新到');
});

test('Grok 補強（釘現況）｜同值兩筆只到期一筆＝殘存列重編第1筆、第2筆停格——已知殘餘（無存單號機械無解）', () => {
  const db = dbOf();
  applyBalancesToDb(db, /** @type {any} */ (parsedOf('2026-01-31')), DET);
  const m2 = /** @type {any} */ (parsedOf('2026-02-28'));
  const c51 = m2.accounts.filter((/** @type {any} */ a) => a.kind === 'time' && a.balance === 50.94);
  m2.accounts = m2.accounts.filter((/** @type {any} */ a) => a !== c51[1]);   // 拿掉一筆 50.94
  const r = applyBalancesToDb(db, m2, DET);
  assert.equal(r.created, 0, '★不裂新戶');
  const first = db.accounts.find((a) => /50\.94（第1筆）/.test(String(a.name)));
  const second = db.accounts.find((a) => /50\.94（第2筆）/.test(String(a.name)));
  assert.equal(first?.balanceAsOf, '2026-02-28', '殘存那筆更新到 #1（同值互換無感＝可接受）');
  assert.equal(second?.balanceAsOf, '2026-01-31', '#2 停格（迄日 4/25 未到＝fail-safe 不歸零）');
  assert.equal(second?.balance, 50.94, '迄日前不歸零');
  // 過迄日之後：#2（被當成不再印的那顆）會歸零加註＝契約殘餘①現在的真行為（r1#3：原題只證迄日前）
  const m3 = /** @type {any} */ (parsedOf('2026-05-31'));
  const c51b = m3.accounts.filter((/** @type {any} */ a) => a.kind === 'time' && a.balance === 50.94);
  m3.accounts = m3.accounts.filter((/** @type {any} */ a) => a !== c51b[1]);
  applyBalancesToDb(db, m3, DET);
  const second2 = db.accounts.find((a) => /50\.94（第2筆）/.test(String(a.name)) || /50\.94（第2筆）（已到期）/.test(String(a.name)));
  assert.equal(second2?.balance, 0, '★過迄日＋這期不再印它＝歸零（契約殘餘①的新行為）');
  assert.match(String(second2?.name), /（已到期）/);
});

test('Grok 補強（釘現況）｜中途變額＝新鍵新戶、舊戶停格雙戶並列（可見不錯配；契約紅字殘餘②）', () => {
  const db = dbOf();
  applyBalancesToDb(db, /** @type {any} */ (parsedOf('2026-01-31')), DET);
  const n = db.accounts.length;
  const m2 = /** @type {any} */ (parsedOf('2026-02-28'));
  const big = m2.accounts.find((/** @type {any} */ a) => a.kind === 'time' && a.balance === 101.88);
  big.balance = 102.5;   // 本息合印＝金額變
  const r = applyBalancesToDb(db, m2, DET);
  assert.equal(r.created, 1, '★變額＝新戶（寧可雙戶可見、不錯配）');
  assert.equal(db.accounts.length, n + 1);
  assert.equal(db.accounts.find((a) => /101\.88/.test(String(a.name)))?.balanceAsOf, '2026-01-31', '舊戶停格（迄日 4/25 未到）');
  // 過迄日之後：舊鍵那顆歸零加註＝契約殘餘②的真行為
  const m3 = /** @type {any} */ (parsedOf('2026-05-31'));
  const big3 = m3.accounts.find((/** @type {any} */ a) => a.kind === 'time' && a.balance === 101.88);
  big3.balance = 102.5;
  applyBalancesToDb(db, m3, DET);
  const old101 = db.accounts.find((a) => /101\.88/.test(String(a.name)));
  assert.equal(old101?.balance, 0, '★過迄日的舊鍵戶歸零（不再是永久雙戶並列）');
  assert.match(String(old101?.name), /（已到期）/);
});

test('Grok 補強｜交易掛名繞開定存戶（accountNameForTx 直測；「轉入到」的承重在下一題）', async () => {
  const db = dbOf([
    { id: 'cd1', name: '台新 定存 X', type: 'cash', bank: '台新', currency: 'TWD', balance: 20000, accountNo: '900100****3301', cdKey: '台新|3301|TWD|p|20000|#1' },
    { id: 'demand1', name: '台新活儲', type: 'cash', bank: '台新', currency: 'TWD', balance: 9000, accountNo: '900100****3301' },
  ]);
  const parsed = /** @type {any} */ (parsedOf());
  const tx = { acctSuffix: '3301', acctMasked: '900100****3301', date: '2026-01-05', summary: 's', direction: 'in', amount: 1, balance: null, note: '' };
  const { accountNameForTxForTest } = await import('../lib/services/bank-import.js');
  assert.equal(accountNameForTxForTest(db, tx, parsed), '台新活儲', '★同末碼下交易掛名要挑活存戶、不可掛到定存戶');
});

test('帳戶名稱讀不出來（備份裡存成物件）、或存成清單和數字：帳單照樣匯得進來、到期照樣歸零；有字可寫的寫那幾個字，讀不出來、存成物件的掛名用帳單上的、「轉入到」不寫名字', async () => {
  const { accountNameForTxForTest, ownAccountNameByAcctForTest } = await import('../lib/services/bank-import.js'), { nameText } = await import('../public/modules/html-escape.js');
  for (const [name, shown, booked] of /** @type {[any, string, string][]} */ ([[JSON.parse('{"toString":null}'), '', '台新 3301（新臺幣活存）'], ['', '', ''], [['我的帳戶'], '我的帳戶', '我的帳戶'], [7, '7', '7'], [{ label: '我的帳戶' }, '', '台新 3301（新臺幣活存）']])) {
    const db = dbOf([
      { id: 'demand1', name, type: 'cash', bank: '台新', currency: 'TWD', balance: 9000, accountNo: '900100****3301' },
      { id: 'cd1', name, type: 'cash', bank: '台新', currency: 'USD', balance: 100, accountNo: '900300****162', cdKey: '台新|162|USD|2026/01/25~2026/04/25|100|#1', balanceAsOf: '2026-01-31' },
    ]);
    const p = /** @type {any} */ (parsedOf('2026-05-31'));
    p.accounts = p.accounts.filter((/** @type {any} */ a) => a.kind !== 'time');
    const tx = { acctSuffix: '3301', acctMasked: '900100****3301', date: '2026-01-05', summary: 's', direction: 'in', amount: 1, balance: null, note: '' };
    assert.equal(accountNameForTxForTest(db, tx, p), booked);
    assert.equal(ownAccountNameByAcctForTest(db, '900100****3301', '台新'), nameText(name) || null);
    assert.equal(previewBalancesForDb(db, p, DET).rows.find((r) => r.action === 'mature-zero')?.label, `${shown}（已到期）`);
    applyBalancesToDb(db, p, DET);
    const cd = db.accounts.find((a) => a.id === 'cd1');
    assert.deepEqual([cd?.balance, cd?.name], [0, `${shown}（已到期）`]);
  }
});

test('r1#1｜跨月只變分隔符（~→至）＝照樣配回原戶、不裂戶雙計（期間正規化的承重）', () => {
  const db = dbOf();
  applyBalancesToDb(db, /** @type {any} */ (parsedOf('2026-01-31')), DET);
  const n = db.accounts.length;
  const linesAlt = summaryLines().map((l) => ({ y: l.y, cells: l.cells.map((c) => ({ x: c.x, s: String(c.s).replace(/~/g, '至') })) }));
  const r2p = parseBankSummary(linesAlt);
  const r = applyBalancesToDb(db, /** @type {any} */ ({ bank: '台新', referenceDate: '2026-02-28', accounts: r2p.accounts, accountCurrency: r2p.accountCurrency }), DET);
  assert.equal(r.created, 0, '★分隔符變體不得裂戶（Codex r1#1 的探針形）');
  assert.equal(db.accounts.length, n);
});

test('r1#2｜掛名概要退路繞開定存列：定存列印在活存前＋db 無帳戶＝掛名不得取定存名', async () => {
  const { accountNameForTxForTest } = await import('../lib/services/bank-import.js');
  const parsed = /** @type {any} */ (parsedOf());
  // 把台幣定存列移到最前（版面順序對掛名退路的影響＝r1#2 的形）
  const cdRow = parsed.accounts.find((/** @type {any} */ a) => a.kind === 'time' && a.currency === 'TWD');
  parsed.accounts = [cdRow, ...parsed.accounts.filter((/** @type {any} */ a) => a !== cdRow)];
  const tx = { acctSuffix: '3301', acctMasked: '900100****3301', date: '2026-01-05', summary: 's', direction: 'in', amount: 1, balance: null, note: '' };
  const name = accountNameForTxForTest(/** @type {any} */ ({ accounts: [] }), tx, parsed);
  // ⚠️ 斷言要**精確等於活存列的命名**——首版只斷言「不含定存」＝假綠（定存列的 autoName 取 note
  //（期間＋利率）當 tag、名字裡根本沒有「定存」二字，拔掉繞開照樣過＝P77 第一刀實測沒咬）。
  assert.equal(String(name), '台新 3301（新臺幣活存）', `★退路必須取活存列（實得 ${name}——帶期間利率＝取到定存列）`);
});

test('r1#3｜「轉入到」顯示繞開定存戶（ownAccountNameByAcct 的承重——首版只考了掛名一讀端＝敘事綠）', async () => {
  const { ownAccountNameByAcctForTest } = await import('../lib/services/bank-import.js');
  const db = dbOf([
    { id: 'cd1', name: '台新 定存 X', type: 'cash', bank: '台新', currency: 'TWD', balance: 20000, accountNo: '900100****3301', cdKey: 'k#1' },
    { id: 'd1', name: '台新活儲', type: 'cash', bank: '台新', currency: 'TWD', balance: 9000, accountNo: '900100****3301' },
  ]);
  assert.equal(ownAccountNameByAcctForTest(db, '900100****3301', '台新'), '台新活儲', '★同末碼下「轉入到」要顯示活存名');
});

test('r2#1｜跨月只變日期補零印法（2026/01/10→2026/1/10）＝照樣配回原戶不裂戶（期間固定表示的承重）', () => {
  const db = dbOf();
  applyBalancesToDb(db, /** @type {any} */ (parsedOf('2026-01-31')), DET);
  const n = db.accounts.length;
  const linesAlt = summaryLines().map((l) => ({ y: l.y, cells: l.cells.map((c) => ({ x: c.x, s: String(c.s).replace(/2026\/01\/10/g, '2026/1/10').replace(/2026\/07\/10/g, '2026/7/10') })) }));
  const r2p = parseBankSummary(linesAlt);
  const r = applyBalancesToDb(db, /** @type {any} */ ({ bank: '台新', referenceDate: '2026-02-28', accounts: r2p.accounts, accountCurrency: r2p.accountCurrency }), DET);
  assert.equal(r.created, 0, '★同一天的兩種合法印法不得裂戶（Codex r2#1 合成重現的形）');
  assert.equal(db.accounts.length, n);
});

test('Grok 補強｜參考日非 ISO（2026/03/31）：正式路在上游就 blocked＝不歸零也不更新（誠實：Grok 那條「高」不可達）＋正規化縱深直測', async () => {
  const { maturedCdAccountsForTest } = await import('../lib/services/bank-import.js');
  const acc = () => [{ id: 'x', name: '台新 USD 定存 A', type: 'cash', bank: '台新', currency: 'USD', balance: 100,
    accountNo: '900300****162', cdKey: '台新|162|USD|2026/01/25~2026/04/25|100|#1', balanceAsOf: '2026-01-31' }];
  const noCd = (/** @type {string} */ ref) => {
    const p = /** @type {any} */ (parsedOf('2026-01-31'));
    p.accounts = p.accounts.filter((/** @type {any} */ a) => a.kind !== 'time');
    return { ...p, referenceDate: ref };
  };
  // ①正式路：非 ISO 參考日＝整份 balancesSkipped（既有行為）＝定存也不會被誤歸零
  const db = dbOf(acc());
  const r = applyBalancesToDb(db, /** @type {any} */ (noCd('2026/03/31')), DET);
  assert.equal(r.balancesSkipped, true, '★非 ISO 參考日在上游就擋（不是靠歸零這段防）');
  assert.equal(db.accounts[0].balance, 100);
  // ②縱深防禦直測：就算有呼叫端不先驗 ref，兩端正規化後也不得反向（迄日 4/25 未到＝不歸零）
  const early = maturedCdAccountsForTest(acc(), noCd('2026/03/31'), '台新', new Set(), '2026/03/31', true);
  assert.equal(early.length, 0, '★字串序陷阱（「/」>「-」）不得讓未到期定存進歸零名單');
  const late = maturedCdAccountsForTest(acc(), noCd('2026/05/31'), '台新', new Set(), '2026/05/31', true);
  assert.equal(late.length, 1, '★正規化後照樣認得出已過迄日');
});

test('Grok 補強｜迄日當天（ref === 迄日）＝仍算在存、不歸零；隔天才歸零（邊界釘死）', () => {
  const acc = () => [{ id: 'x', name: '台新 USD 定存 A', type: 'cash', bank: '台新', currency: 'USD', balance: 100,
    accountNo: '900300****162', cdKey: '台新|162|USD|2026/01/25~2026/04/25|100|#1', balanceAsOf: '2026-01-31' }];
  const noCd = (/** @type {string} */ ref) => {
    const p = /** @type {any} */ (parsedOf('2026-01-31'));
    p.accounts = p.accounts.filter((/** @type {any} */ a) => a.kind !== 'time');
    return { ...p, referenceDate: ref };
  };
  const sameDay = dbOf(acc());
  applyBalancesToDb(sameDay, /** @type {any} */ (noCd('2026-04-25')), DET);
  assert.equal(sameDay.accounts[0].balance, 100, '★迄日當天不歸零（當天才解約、錢可能還在）');
  const nextDay = dbOf(acc());
  assert.equal(applyBalancesToDb(nextDay, /** @type {any} */ (noCd('2026-04-26')), DET).matured, 1, '★隔天＝歸零');
});

test('Grok 補強｜沒有機構戳的定存戶＝不歸零（fail-safe；與 matchAccount 的「無戳寬鬆」刻意相反）', () => {
  const db = dbOf([{ id: 'x', name: '手動建的定存', type: 'cash', currency: 'USD', balance: 100,
    accountNo: '900300****162', cdKey: '台新|162|USD|2026/01/25~2026/04/25|100|#1', balanceAsOf: '2026-01-31' }]);
  const p = /** @type {any} */ (parsedOf('2026-05-31'));
  p.accounts = p.accounts.filter((/** @type {any} */ a) => a.kind !== 'time');
  applyBalancesToDb(db, p, DET);
  assert.equal(db.accounts[0].balance, 100, '★無戳＝不敢判它是不是這家的＝不歸零（猜錯就是把還在的定存清成 0）');
});

test('Grok 補強｜台幣定存過了迄日也會歸零（正向覆蓋，不是只有外幣）；多筆時預覽列數＝套用筆數', () => {
  const db = dbOf();
  applyBalancesToDb(db, /** @type {any} */ (parsedOf('2026-01-31')), DET);
  const late = /** @type {any} */ (parsedOf('2026-08-31'));   // 台幣迄日 2026/07/10、外幣 04/25 都過了
  late.accounts = late.accounts.filter((/** @type {any} */ a) => a.kind !== 'time');
  const pv = previewBalancesForDb(db, late, DET);
  const pvCount = pv.rows.filter((r) => r.action === 'mature-zero').length;
  const r = applyBalancesToDb(db, late, DET);
  assert.equal(r.matured, 4, '★台幣＋三筆外幣全部歸零');
  assert.equal(pvCount, r.matured, '★預覽列數＝實際歸零筆數（多筆時最容易漂）');
  assert.ok(db.accounts.filter((a) => a.cdKey).every((a) => a.balance === 0));
});

test('Grok 補強｜半形「(已到期)」也算已加註（手改過的名字不得被追加第二截）', () => {
  const db = dbOf([{ id: 'x', name: '台新 USD 定存 A(已到期)', type: 'cash', bank: '台新', currency: 'USD', balance: 100,
    accountNo: '900300****162', cdKey: '台新|162|USD|2026/01/25~2026/04/25|100|#1', balanceAsOf: '2026-01-31' }]);
  const p = /** @type {any} */ (parsedOf('2026-05-31'));
  p.accounts = p.accounts.filter((/** @type {any} */ a) => a.kind !== 'time');
  applyBalancesToDb(db, p, DET);
  assert.equal(db.accounts[0].name, '台新 USD 定存 A(已到期)', '★不重複加註（半形也認）');
  assert.equal(db.accounts[0].balance, 0, '照樣歸零');
});

test('r1#1｜**沒有 kind 欄的形狀**（配方路線／舊 AI 答案）＝不判定存死活：明明還印著的定存不得被歸零', () => {
  const db = dbOf([{ id: 'x', name: '台新 USD 定存 A', type: 'cash', bank: '台新', currency: 'USD', balance: 100,
    accountNo: '900300****162', cdKey: '台新|162|USD|2026/01/25~2026/04/25|100|#1', balanceAsOf: '2026-01-31' }]);
  // 沒有 kind/period 欄的形狀（配方路線／2026-08-18 之前的 AI 答案）：同銀行、同末碼、同餘額、參考日已過迄日
  const aiLike = { bank: '台新', referenceDate: '2026-05-31',
    accounts: [{ suffix: '162', masked: '900300****162', balance: 100, currency: 'USD', label: '外幣', note: '' }],
    accountCurrency: { '900300****162': 'USD' } };
  const pv = previewBalancesForDb(db, /** @type {any} */ (aiLike), DET);
  assert.ok(!pv.rows.some((r) => r.action === 'mature-zero'), '★無結構化欄位＝不判死活（預覽就不得出現歸零列）');
  const r = applyBalancesToDb(db, /** @type {any} */ (aiLike), DET);
  assert.equal(r.matured, undefined, '★沒有 kind 欄＝不判死活（第二道判準；路線那道是 deterministic）');
  assert.equal(db.accounts[0].balance, 100, '★還印著的定存不得被清成 0（審查者可達情境）');
});

test('r1#2｜倒序匯入：舊帳單不得把較新的定存餘額清成 0（到期分支也吃 stale guard）', () => {
  const db = dbOf([{ id: 'x', name: '台新 USD 定存 A', type: 'cash', bank: '台新', currency: 'USD', balance: 100,
    accountNo: '900300****162', cdKey: '台新|162|USD|2026/01/25~2026/04/25|100|#1', balanceAsOf: '2026-06-30' }]);
  const older = /** @type {any} */ (parsedOf('2026-05-31'));
  older.accounts = older.accounts.filter((/** @type {any} */ a) => a.kind !== 'time');
  const pv = previewBalancesForDb(db, older, DET);
  assert.ok(!pv.rows.some((r) => r.action === 'mature-zero'), '★預覽也不得顯示歸零（所見即所得）');
  const r = applyBalancesToDb(db, older, DET);
  assert.equal(r.matured, undefined);
  assert.equal(db.accounts[0].balance, 100, '★舊帳單不得覆蓋較新的餘額');
  assert.equal(db.accounts[0].balanceAsOf, '2026-06-30', '★日期不得倒退');
});
