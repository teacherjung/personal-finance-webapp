// IBKR 報表裡的成交怎麼記進查帳（lib/services/trade-match.js）。純函式：不碰資料庫、不連線，全部是合成資料。
// 守的是「一份接一份」：#854 以前讀不懂、會略過的列，現在收了，之後它怎麼再出現，帳都不可以比以前更離譜；分不清的整份停下。
// 從報表的文字一路走到帳本（帳本不動、一次都不存檔、舊格式的鍵）由 test/ib-sync-integrity.test.js 守。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cpuMs } from './helpers/cpu-ms.js';

const { planTrades, writeTrades } = await import('../lib/services/trade-match.js');
const { baseRef, isOfficialRef, normalizeIbTrade, reconcileFingerprintRows } = await import('../lib/services/security-trades.js');

/** 每一筆成交平常寫的格子。 @type {Record<string, any>} */
const USUAL = { accountId: 'U7', symbol: 'CSPX', description: '合成', tradeDate: '20261102', buySell: 'BUY', quantity: '1', tradePrice: '1200', tradeMoney: '1200', netCash: '1199', ibCommission: '1', currency: 'USD' };
/**
 * 一份報表。一列寫成 `B2,nd`：B 這一筆、第二版的內容；逗號＝價格寫 `1,200`（#854 以前這一列會略過）；n、d、x＝勾了 transactionID、tradeID、ibExecID，沒寫＝都沒勾。內容裡自己寫了編號的，以內容為準。
 * A 的編號是 7001、8001、9001，B 是 7002、8002、9002，照字母排下去。
 * @param {string} text @param {Record<string, Record<string, any>>} cells 哪一筆的哪一版，哪幾格跟平常不一樣
 */
const paper = (text, cells) => text.split(' ').filter(Boolean).map(one => {
  const [, version, who, comma, ids] = /** @type {RegExpExecArray} */ (/^(([A-Z])\d?)(,?)([ndx]*)$/.exec(one)), no = who.charCodeAt(0) - 64;
  return { ...USUAL, ...Object.fromEntries([...ids].map(id => [{ n: 'transactionID', d: 'tradeID', x: 'ibExecID' }[id], String({ n: 7000, d: 8000, x: 9000 }[/** @type {'n'} */ (id)] + no)])), ...cells[version], ...(comma && { '&': { tradePrice: '1,200' } }) };
});
/** 收下這一份：回新的帳；分不清就回 null。 @param {any[]} rows @param {any[]} raws */
const take = (rows, raws) => {
  const next = rows.map(row => ({ ...row })), was = JSON.stringify(next), plan = planTrades(next, raws);
  assert.equal(JSON.stringify(next), was, '還在算的時候，帳不可以動');
  return plan && (writeTrades(next, plan, { id: () => `r${next.length}`, importBatch: `b${next.length}`, importedAt: `t${next.length}` }), next);
};
/** #854 以前怎麼記：讀不懂的那幾列略過；有官方編號的照鍵換，沒有的靠內容認、按數量加。 @param {any[]} rows @param {any[]} raws */
const before = (rows, raws) => {
  const next = [...rows], read = raws.map(raw => normalizeIbTrade({ ...raw, ...raw['&'] })).filter(t => t && !t.flags.missingCore && t.currency !== 'EUR').map(t => /** @type {any} */ (t));
  for (const t of read.filter(t => isOfficialRef(t.sourceRef))) { const at = next.findIndex((/** @type {any} */ row) => row.sourceRef === t.sourceRef); if (at < 0) next.push(t); else next[at] = t; }
  const bare = read.filter(t => !isOfficialRef(t.sourceRef)), { insertRefs } = reconcileFingerprintRows(next, bare);
  bare.forEach((t, n) => { if (insertRefs[n]) next.push({ ...t, sourceRef: insertRefs[n] }); });
  return next;
};
/** 一份一份抵掉：還有這個就用掉一份，回 true。 @param {number[]} list */
const stock = list => { const left = [...list]; return (/** @type {number} */ n) => { const at = left.indexOf(n); if (at >= 0) left.splice(at, 1); return at >= 0; }; };
/** 帳上的一筆：哪一種編號、號碼、應收付、手續費；後面有逗號＝還記著是多收的。 @param {any} row */
const line = row => { const [, kind, , id] = row.sourceRef.split('|'); return `${kind === 'fp' ? '沒有編號' : `${kind} ${id}`} ${row.netSettlement} ${row.commission ?? '－'}${row.readLate ? ',' : ''}`; };
const lines = (/** @type {any[]} */ rows) => rows.map(line).sort();

test('照報表記成交｜兩筆成交、兩份報表的每一種寫法都走一遍：收下的，每一筆的份數、內容都不比 #854 以前離譜；沒有記號的那幾筆，就是以前會有的那幾筆', () => {
  const ALL = ['', 'n', 'd', 'nd'], fee = (/** @type {number} */ n, more = {}) => ({ ibCommission: String(n), ...more });
  // 手續費的十位數是哪一筆、個位數是第幾版：帳上的一筆是哪一筆真的成交、內容新不新，看手續費就知道。X 是現在也收不進來的一列
  // 最後一格＝同一份裡，兩筆的編號有沒有可以各寫各的；沒寫就是整份一樣
  for (const [world, cells, accepted, each] of /** @type {[string, Record<string, Record<string, any>>, number, string[]?][]} */ ([
    ['手續費更正過', { A: fee(10), A2: fee(11), B: fee(20), B2: fee(21) }, 7380],
    ['應收付也更正過，有的報表多一列收不進來的', { A: fee(10), A2: fee(11, { netCash: '1198' }), B: fee(20), B2: fee(21, { netCash: '1198' }), X: { currency: 'EUR' } }, 11124],
    ['一筆的應收付更正過，另一筆的手續費收英鎊', { A: fee(10), A2: fee(11, { netCash: '1198' }), B: fee(20, { ibCommissionCurrency: 'GBP' }), B2: fee(21, { ibCommissionCurrency: 'GBP' }) }, 7020],
    ['兩筆的應收付本來就不一樣', { A: fee(10), A2: fee(11), B: fee(20, { netCash: '1190' }), B2: fee(21, { netCash: '1190' }) }, 7316],
    ['兩筆一模一樣', { A: fee(10), B: fee(10) }, 680],
    ['兩筆一模一樣、都更正過，有的有編號、有的沒有', { A: fee(10), A2: fee(11, { netCash: '1198' }), B: fee(10), B2: fee(11, { netCash: '1198' }) }, 4760, ['', 'n']],
  ])) {
    const [one, two] = ['A', 'B'].map(who => Object.keys(cells).filter(version => version[0] === who));
    /** 每一份報表：列哪幾筆、哪一版、什麼順序、有沒有逗號、寫了哪幾種編號。 */
    const reports = (each ? each.flatMap(ids => each.map(and => [ids, and])) : ALL.map(ids => [ids, ids])).flatMap(([ids, and]) => {
      const [a, b] = [[one, ids], [two, and]].map(([list, id]) => /** @type {string[]} */ (list).flatMap(version => [`${version}${id}`, `${version},${id}`])), some = [...a, ...b, ...a.flatMap(x => b.map(y => `${x} ${y}`))];
      return [...some, ...a.flatMap(x => b.map(y => `${y} ${x}`)), ...(cells.X ? some.map(each => `${each} X${ids}`) : [])];
    });
    const papers = new Map(reports.map(text => [text, paper(text, cells)]));
    let took = 0, seen = new Map([['', { path: '', was: /** @type {any[]} */ ([]), own: /** @type {any[]} */ ([]), real: /** @type {Record<string, string>} */ ({}) }]]);
    for (const step of [1, 2]) {
      const next = new Map();
      for (const from of seen.values()) for (const [text, raws] of papers) {
        const own = take(from.own, raws);
        if (!own) continue;
        took++;
        const was = before(from.was, raws), real = { ...from.real }, wrong = [];
        for (const each of text.split(' ')) { const [version] = /** @type {RegExpExecArray} */ (/^[A-Z]\d?/.exec(each)); if (version !== 'X') real[version[0]] = version; }
        const fees = Object.values(real).map(version => Number(cells[version].ibCommission)), who = (/** @type {number} */ n) => Math.floor(n / 10);
        /** 真的那幾筆，有幾筆在帳上找不到內容一樣的。 @param {any[]} rows @param {number[]} want */
        const missed = (rows, want) => { const have = stock(rows.map(row => row.commission)); return want.filter(n => !have(n)).length; };
        for (const trade of new Set(fees.map(who))) {
          const [now, then] = [own, was].map(rows => rows.filter(row => who(row.commission) === trade)), want = fees.filter(n => who(n) === trade), many = want.length;
          if (Math.abs(now.length - many) > Math.abs(then.length - many)) wrong.push(`第 ${trade} 筆：真的 ${many} 份，以前 ${then.length} 份，現在 ${now.length} 份`);
          else if (now.length === then.length && missed(now, want) > missed(then, want)) wrong.push(`第 ${trade} 筆：現在是舊的內容`);
        }
        /** 沒有記號的那幾筆。 @param {any[]} rows */
        const plain = rows => rows.filter(r => !r.readLate).map(r => (isOfficialRef(r.sourceRef) ? r.sourceRef : `${baseRef(r.sourceRef)} ${r.commission}`)).sort().join();
        if (plain(own) !== plain(was)) wrong.push('沒有記號的，不是以前會有的那幾筆');
        if (new Set(own.map(r => r.sourceRef)).size < own.length) wrong.push('同一個鍵有兩筆');
        if (wrong.length) assert.fail(`${wrong.join('、')}：${world}｜${from.path} ｜ ${text}\n以前 ${lines(was).join('；')}\n現在 ${lines(own).join('；')}`);
        if (step === 1) next.set(JSON.stringify([was.map(line), own.map(line), Object.entries(real).sort()]), { path: text, was, own, real });
      }
      seen = next;
    }
    assert.equal(took, accepted, `${world}：收下幾份。少了＝多停了正常的，多了＝有分不清的收進去了`);
  }
});

/**
 * 下面幾題用的內容。A、T 一模一樣；A2、T2 手續費 2，A3 應收付更正過，A4 沒寫手續費，A5 多了交割日，A7 手續費和應收付都更正過，A8 改成隔一天。
 * J1、J2 的 ibExecID 只差最後一段，J3 差在中間那一段，J4 是別檔；K1、K2 是別種編號、只差最後一段。T3 應收付更正過。
 * X0〜X5 是現在也收不進來的。N 的編號字面就像編號寫法；P、Q、R 是 #854 以前原樣存進帳上的：帳戶、代號、編號寫成編號的；V、W 跟 Q 同一檔。 @type {Record<string, Record<string, any>>}
 */
const CELLS = { A: {}, T: {}, A2: { ibCommission: '2' }, T2: { ibCommission: '2' }, A3: { netCash: '1198' }, A4: { ibCommission: '' }, A5: { settleDateTarget: '20261104' }, A7: { netCash: '1198', ibCommission: '2' }, A8: { tradeDate: '20261103' }, A9: { netCash: '1190' },
  B: { ibCommission: '5' }, B3: { netCash: '1190' }, B4: { netCash: '1190', transactionID: '1&#50;34' }, B6: { netCash: '1180', transactionID: '1&#50;34' }, B8: { ibCommission: '7', transactionID: '1&#50;34' }, B5: { ibCommission: '5', settleDateTarget: '20261104' }, B7: { ibCommissionCurrency: 'GBP' },
  C: { tradeDate: '20261103' }, D: { buySell: 'SELL' }, E: { symbol: 'VT' }, F: { accountId: 'U8' }, G: { accountId: 'U8', netCash: '700' }, S: { accountId: 'U8', netCash: '700', transactionID: '7001' }, H: { netCash: '1196' }, I: { netCash: '1190', tradeID: '8001' },
  T3: { netCash: '1198' }, J1: { ibExecID: '00c5.7.01.01' }, J2: { ibExecID: '00c5.7.01.02', netCash: '1198' }, J3: { ibExecID: '00c5.7.02.01', netCash: '1198' }, J4: { ibExecID: '00c5.7.01.02', netCash: '1198', symbol: 'VT' }, K1: { transactionID: '7.01' }, K2: { transactionID: '7.02', netCash: '1198' },
  X0: { currency: 'EUR' }, X1: { currency: '' }, X2: { netCash: '' }, X3: { ibCommissionCurrency: 'EUR' }, X4: { buySell: 'BUY (Ca.)' }, X5: { quantity: '0' },
  N: { transactionID: '1&#50;34' }, Z: { transactionID: '1234' }, P: { accountId: 'U&#55;', tradeID: '8001' }, Q: { symbol: 'CSP&#88;' }, Q2: { symbol: 'CSP&#88;', ibCommission: '2' }, Q5: { symbol: 'CSP&#88;', ibCommission: '5' }, R: { tradeID: '800&#49;' }, V3: { symbol: 'CSP&#88;', netCash: '1198' }, W3: { symbol: 'CSP&#88;', netCash: '1190' } };
/** 一份一份收下去。帳上先有的，寫成 `[P]`：照 #854 以前那樣存。 @param {string} why @param {string[]} reports */
const after = (why, reports) => reports.reduce((rows, text) => { const next = text[0] === '[' ? before(rows, paper(text.slice(1, -1), CELLS)) : take(rows, paper(text, CELLS)); assert.ok(next, `${why}：「${text}」要收得進去（${reports.join(' ｜ ')}）`); return next; }, /** @type {any[]} */ ([]));
/** 最後那一份要停下，前面的都收得進去。 @param {string} why @param {...string} reports */
const stops = (why, ...reports) => assert.equal(take(after(why, reports.slice(0, -1)), paper(/** @type {string} */ (reports.at(-1)), CELLS)), null, `${why}：${reports.join(' ｜ ')} 要停下`);
/** 每一份都收得下，最後帳上是這幾筆。 @param {string} why @param {string[]} want @param {...string} reports */
const takes = (why, want, ...reports) => { const rows = after(why, reports); assert.deepEqual(lines(rows), [...want].sort(), `${why}：${reports.join(' ｜ ')}`); return rows; };

test('照報表記成交｜多收的那一筆，換一種編號、或變成沒有編號又出現（同一份裡也算），分不清是不是同一筆：停下', () => {
  const KINDS = ['', 'n', 'd', 'x'];
  for (const one of KINDS) for (const other of KINDS.filter(kind => kind !== one)) {
    stops('先多收，再出現直接寫的', `A,${one}`, `A${other}`);
    stops('先有直接寫的，再多收', `A${one}`, `A,${other}`);
    stops('兩次都是多收的', `A,${one}`, `A,${other}`);
    for (const both of [`A,${one} T${other}`, `T${other} A,${one}`, `A,${one} T,${other}`]) stops('同一份裡', both);
  }
  // 一列帶著兩種編號，另一列只帶其中一種、號碼一樣
  for (const both of ['A,nd Ad', 'Ad A,nd', 'A,dx Ax', 'A2,nd Ad', 'Ad A3,nd', 'And A,d']) stops('同一個號碼', both);
  stops('兩筆一模一樣，一筆直接寫、一筆多收；只來多收的那一筆，換成有編號的', 'A T,', 'A T,', 'Tn');
});

test('照報表記成交｜沒有編號、同一個指紋，可是說不出該留哪一種內容的：停下', () => {
  stops('多收的那一次沒寫手續費，之後直接寫、有手續費', 'A4,', 'A');
  stops('帳上有一筆，這次兩筆內容都跟它不一樣', 'A', 'B5, A5');
  stops('帳上有一筆，這次兩筆內容都跟它不一樣', 'A', 'A5 B5,');
  stops('多收的那一筆，之後直接寫、手續費不一樣', 'A,', 'A2');
});

test('照報表記成交｜同一天、同一檔、同一個方向，帳上有一筆這次的報表沒有指明，又多出一筆內容不同的，其中有多收的：說不定是更正過，停下。兩筆都列出來的、同一種編號而號碼不同的，照收', () => {
  const NAMES = /** @type {Record<string, string>} */ ({ '': '沒有編號', n: 'txn 700', d: 'trd 800', x: 'exe 900' }), name = (/** @type {string} */ ids, /** @type {number} */ no) => NAMES[ids] + (ids && no);
  for (const [one, other] of [['', ''], ['n', ''], ['', 'n'], ['n', 'd'], ['x', 'd']]) {
    stops('多收的，更正過又出現', `A,${one}`, `A3${other}`);
    stops('直接寫的，更正過、這次多收', `A${one}`, `A3,${other}`);
    takes('兩筆都列在同一份裡', [`${name(one, 1)} 1199 1`, `${name(other, 2)} 1190 1,`], `A${one}`, `A${one} B3,${other}`);
    takes('兩筆都列在同一份裡', [`${name(one, 1)} 1199 1,`, `${name(other, 2)} 1190 1`], `A,${one}`, `B3${other} A,${one}`);
    // 略過的那一列說不定是任何一筆，不能當成帳上那一筆有列出來
    for (const skip of ['X0', 'X1', 'X2', 'X3', 'X4', 'X5']) for (const next of [`A3,${other} ${skip}${one}`, `${skip}${one} A3,${other}`]) stops('多一列收不進來的', `A${one}`, next);
  }
  for (const next of ['A7 B7,', 'B7, A7']) stops('指紋一樣、內容不一樣，只靠數量抵掉，不算有列出來', 'A,', next);
  takes('指紋一樣、只差手續費：抵掉一筆、多一筆', ['沒有編號 1199 1', '沒有編號 1199 2,'], 'A', 'A2 T2,');
  // 同一個編號列了好幾次，帳上留的是最後那一列：跟它比
  stops('最後那一列是同一天', 'A,', 'A8n A3n');
  takes('最後那一列是隔一天', ['沒有編號 1199 1,', 'txn 7001 1199 1'], 'A,', 'A3n A8n');
  takes('同一種編號、號碼不同', ['txn 7001 1199 1', 'txn 7002 1199 5,'], 'An', 'B,n');
  takes('同一種編號、號碼不同', ['txn 7001 1199 1,', 'txn 7002 1199 5'], 'A,n', 'Bn');
  takes('列出來的那一筆是另一種編號', ['trd 8002 1190 1,', 'txn 7001 1199 1', 'txn 7008 1196 1'], 'An B3,d', 'B3,d Hn');
  takes('同一個編號更正過，內容變成跟另一筆一樣：本來就分得清的兩筆', ['txn 7001 1190 1', '沒有編號 1190 1,'], 'An B3,', 'A9n');
  takes('兩筆都直接寫、看起來一樣，以前就是各記一筆：不因為那裡另有一筆多收的就停下', ['沒有編號 1199 1', 'txn 7020 1199 1', 'txn 7002 1190 1,'], 'A Tn B3,n');
  // 同一種編號、號碼不同的照收，有一個例外：這次在那裡還列了一筆沒有編號的
  for (const next of ['A T3,n', 'T3,n A']) for (const first of ['An T', 'An']) stops('沒有編號的那一筆說不定是有編號的那一筆，多收的才是原來沒有編號的那一筆', first, next);
  stops('這次加的是沒有編號的那一筆', 'An', 'A5 T3,n');
  takes('都是直接寫的，照以前那樣收', ['txn 7001 1199 1', '沒有編號 1199 1', 'txn 7020 1198 1'], 'An T', 'A T3n');
  takes('沒有編號的那一筆是隔一天的', ['txn 7001 1199 1', '沒有編號 1199 1', 'txn 7020 1198 1,'], 'An', 'C T3,n');
  takes('有編號的那一筆也列出來了', ['txn 7001 1199 1', '沒有編號 1199 5', 'txn 7020 1198 1,'], 'An', 'An B T3,n');
  for (const other of ['C', 'D', 'E', 'G']) takes('別天、別的方向、別檔、別的帳戶', ['沒有編號 1199 1', `沒有編號 ${CELLS[other].netCash ?? 1199} 1,`], 'A', `${other},`);
});

test('照報表記成交｜這次的一列帶著好幾種編號，每一種都拿去跟帳上記著的那一種比；ibExecID 只差最後一段的，是同一筆更正過；帳上的帳戶、代號、編號是以前原樣存的，看不出當時怎麼讀的', () => {
  for (const reports of [['J1,', 'J2'], ['J1', 'J2,'], ['J1,', 'J2,'], ['J1 J2,'], ['J2, J1']]) stops('ibExecID 只差最後一段', ...reports);
  takes('都是直接寫的，照以前那樣各記一筆', ['exe 00c5.7.01.01 1199 1', 'exe 00c5.7.01.02 1198 1'], 'J1', 'J2');
  takes('差在中間那一段，是兩筆', ['exe 00c5.7.01.01 1199 1', 'exe 00c5.7.02.01 1198 1,'], 'J1', 'J3,');
  takes('別檔的，是組合單的另一腿', ['exe 00c5.7.01.01 1199 1', 'exe 00c5.7.01.02 1198 1,'], 'J1', 'J4,');
  takes('別種編號沒有這個規則', ['txn 7.01 1199 1', 'txn 7.02 1198 1,'], 'K1', 'K2,');
  stops('排在第二的編號一樣，連日期都更正過', 'Ad', 'A8,nd');
  stops('排在第二的編號一樣，直接寫、改了日期', 'A,d', 'A8nd');
  takes('兩列用同一種編號、號碼不同，排在第二的剛好一樣：是兩筆', ['txn 7001 1199 1', 'txn 7009 1190 1,'], 'And', 'And I,nd');
  stops('帳上那一筆這次多帶了一種編號，跟多收的那一筆一樣', 'An', 'And I,d');
  stops('帳戶是編號寫法，排在第二的編號一樣', '[P]', 'A3,nd');
  takes('帳戶是編號寫法、應收付更正過、沒有一樣的編號：分不出來，照收（守不到，FIN-269）', ['trd 8001 1199 1', 'txn 7001 1198 1,'], '[P]', 'A3,n');
  stops('代號是編號寫法，應收付更正過', '[Q]', 'A3,n');
  // 代號的字面就像編號寫法：帳上的照換好的比，這次的照字面記，兩邊看起來不一樣，還是同一個地方
  stops('沒有編號，應收付更正過', '[Q]', 'V3,');
  stops('同一種編號、號碼不同，可是這次在那裡還列了一筆沒有編號的', '[Qn]', 'Qn V3,', 'V3 W3,n');
  stops('編號是編號寫法', '[Rd]', 'A8,nd');
  // 鍵的字面就像編號寫法：帳上那一筆說不定是別的成交，這次照鍵換掉，換上來的說不定是另一筆多收的
  stops('換上來的是帳上多收的那一筆', '[Nn]', 'Nn B3,d', 'B4nd');
  stops('換上來的說不定是帳上多收的那一筆，應收付更正過', '[Nn]', 'Nn B3,d', 'B6n');
  stops('換上來的說不定是帳上多收的那一筆，更正過以後只差手續費', '[Nn]', 'Nn B3,d', 'B8n');
  takes('換上來的是同一天的另一筆，多收的那一筆也列出來了', ['txn 1&#50;34 1180 1', 'trd 8002 1190 1,'], '[Nn]', 'Nn B3,d', 'B6n B3,d');
  takes('內容一模一樣，沒有換', ['txn 1&#50;34 1199 1', 'trd 8002 1190 1,'], '[Nn]', 'Nn B3,d', 'Nn');
  takes('多收的那一筆，讀的時候就分清楚了，編號真的是那幾個字：跟換好才一樣的是兩筆', ['txn 1&#50;34 1199 1,', 'txn 1234 1199 1'], 'N,n', 'Zn');
  stops('帳上有以前存的、代號就像編號寫法：同一個指紋的，多收的不加', 'Q2,', 'Q2, Q', 'Q Q2 Q2,');
  takes('同一個指紋的，以前也會加的照加', ['沒有編號 1199 1', '沒有編號 1199 2', '沒有編號 1199 5'], 'Q2,', 'Q2, Q', 'Q2 Q Q5');
});

test('照報表記成交｜多收的記著，到以前就收得進來的列用同一個鍵、足夠的份數再出現為止；原本就收得進來的，更正那一次寫了逗號也不算多收', () => {
  for (const [ids, name] of [['', '沒有編號'], ['n', 'txn 7001'], ['d', 'trd 8001'], ['x', 'exe 9001']]) {
    takes('再送一次還是那一筆', [`${name} 1199 1,`], `A,${ids}`, `A,${ids}`);
    const rows = takes('直接寫的來了', [`${name} 1199 1`], `A,${ids}`, `A${ids}`);
    assert.deepEqual([rows[0].id, rows[0].importBatch, rows[0].importedAt, 'readLate' in rows[0]], ['r0', 'b0', 't0', false], '還是第一次的那一筆');
    if (ids) takes('更正那一次寫了逗號', [`${name} 1199 2`], `A${ids}`, `A2,${ids}`);
    if (ids) takes('多收的更正過，還是多收的', [`${name} 1198 1,`], `A,${ids}`, `A3,${ids}`);
  }
  takes('一模一樣的兩筆，只來一筆', ['沒有編號 1199 1', '沒有編號 1199 1,'], 'A, T,', 'A');
  takes('一模一樣的兩筆，兩筆都來了', ['沒有編號 1199 1', '沒有編號 1199 1'], 'A, T,', 'A', 'A T');
  takes('內容不一樣的兩筆，來的是後面那一筆', ['沒有編號 1199 1,', '沒有編號 1199 5'], 'A, B,', 'B');
  takes('原本就在的，多收的那一次也列到它', ['沒有編號 1199 1'], 'A', 'A,', 'A,');
  for (const both of ['An A,n', 'A,n An']) takes('同一個編號列了兩次，有一次沒寫逗號', ['txn 7001 1199 1'], both);
  const [last] = after('帳上只剩第二筆', ['A,']); last.sourceRef = last.sourceRef.replace('|#1', '|#2');
  assert.deepEqual(take([last], paper('A, T,', CELLS))?.map(row => /#\d+$/.exec(row.sourceRef)?.[0]), ['#2', '#3'], '新的那一筆接在最大的號碼後面，不會撞到');
  // 更正過又改回去，那一次沒有編號、帳上又有另一筆指紋一樣的：留在更正過的那一版。更正那一次不寫逗號，#854 以前也是這樣
  const kept = takes('更正過又改回去', ['沒有編號 1199 5', 'txn 7001 1199 2'], 'An', 'B A2,n', 'A');
  assert.deepEqual(lines(kept), lines(['An', 'B A2n', 'A'].reduce((rows, text) => before(rows, paper(text, CELLS)), /** @type {any[]} */ ([]))));
  // 確認過的就是平常的一筆：後來另一筆換了別種編號，照以前那樣收成兩筆
  takes('同一個編號，直接寫過、又寫了逗號；另一筆是別種編號', ['txn 7001 1199 1', 'trd 8002 1199 5'], 'An', 'A,n', 'Bd');
});

test('照報表記成交｜兩個帳戶、號碼剛好一樣：以前就收得進來的照收，不因為同一份裡有別檔多收的就停下；帳上以前存的那一筆，跟這次多收的認不出是不是同一個帳戶，停下', () => {
  takes('兩筆都是直接寫的', ['txn 7001 1199 1', 'txn 7001 700 1', 'txn 7005 1199 1,'], 'An', 'An E,n S');
  takes('同一份裡的兩個帳戶，分得清', ['txn 7001 1199 1', 'txn 7001 700 1,'], 'An S,');
  takes('多收的那一筆，帳戶讀得清楚', ['txn 7001 1199 1', 'txn 7001 700 1,'], 'S,', 'An');
  takes('兩筆都是多收的，帳戶都讀得清楚', ['txn 7001 1199 1,', 'txn 7001 700 1,'], 'A,n', 'S,');
  takes('帳上那一筆，這次的報表用自己的帳戶列出來了', ['txn 7001 1199 1', 'txn 7001 700 1,'], 'An', 'An S,');
  stops('帳上是以前存的', 'An', 'S,');
  stops('帳上是以前存的，沒有編號、內容一樣', 'A', 'F,');
  // 更早存的，連帳戶的指紋都沒有
  for (const none of [undefined, '']) for (const [was, now] of [['A', 'A,n'], ['An', 'A,'], ['Ad', 'A3,nd']]) {
    assert.equal(take(before([], paper(was, CELLS)).map(row => ({ ...row, sourceAccountId: none })), paper(now, CELLS)), null, `帳上那一筆的帳戶是 ${none ?? '沒寫'}：${was} ｜ ${now} 要停下`);
  }
  takes('同一份裡的兩個帳戶，沒有編號、內容一樣', ['沒有編號 1199 1', '沒有編號 1199 1,'], 'A F,');
});

test('照報表記成交｜報表再大也是一次走完：一萬六千列一模一樣、編號種類混著，帳上也有一樣多，不多燒 CPU', () => {
  const rows = (/** @type {string} */ mark) => Array.from({ length: 16_000 }, (_, n) => ({ ...USUAL, [n % 2 ? 'transactionID' : 'tradeID']: `${mark}${n}` }));
  const booked = take([], rows('a')); assert.equal(booked?.length, 16_000);
  // 這個大小現在燒 0.9 秒；「叫同一個名字的存成一串、逐一比過去」的寫法燒 35 秒。純計算，沒有等待
  /** @type {any} */ let next; const ms = cpuMs(() => { next = planTrades(/** @type {any[]} */ (booked), [...rows('a'), ...rows('b'), { ...USUAL, tradeDate: '20261103', '&': { tradePrice: '1,200' } }]); });
  assert.deepEqual([next?.official.length, next?.added.length], [32_000, 1]);
  assert.ok(ms < 4_000, `燒了 ${Math.round(ms)} 毫秒`);
});
