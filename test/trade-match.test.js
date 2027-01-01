// IBKR 報表裡的成交怎麼記進查帳（lib/services/trade-match.js）。純函式：不碰資料庫、不連線，全部是合成資料。
// 守的是「一份接一份」：#854 以前讀不懂、會略過的列，現在收了，之後它怎麼再出現，帳都不可以比以前更離譜；分不清的那幾列照舊略過、照實說幾筆，連哪一列都說不出來的整份停下。
// 從報表的文字一路走到帳本（帳本不動、一次都不存檔、舊格式的鍵）由 test/ib-sync-integrity.test.js 守。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cpuMs } from './helpers/cpu-ms.js';

const { planTrades, writeTrades } = await import('../lib/services/trade-match.js');
const { baseRef, isOfficialRef, normalizeIbTrade, reconcileFingerprintRows } = await import('../lib/services/security-trades.js');
const { validateImportItem } = await import('../lib/schema.js');

/** 每一筆成交平常寫的格子。 @type {Record<string, any>} */
const USUAL = { accountId: 'U7', symbol: 'CSPX', description: '合成', tradeDate: '20261102', buySell: 'BUY', quantity: '1', tradePrice: '1200', tradeMoney: '1200', netCash: '1199', ibCommission: '1', currency: 'USD' };
/**
 * 一份報表。一列寫成 `B2,nd`：B 這一筆、第二版的內容；逗號＝價格寫 `1,200`（#854 以前這一列會略過）；n、d、x＝勾了 transactionID、tradeID、ibExecID，沒寫＝都沒勾。內容裡自己寫了編號的，以內容為準。
 * 最後面的 `!` 是考題要的答案：這一列分不清，要先不收、算進略過的筆數。
 * A 的編號是 7001、8001、9001，B 是 7002、8002、9002，照字母排下去。
 * @param {string} text @param {Record<string, Record<string, any>>} cells 哪一筆的哪一版，哪幾格跟平常不一樣
 */
const paper = (text, cells) => text.split(' ').filter(Boolean).map(one => {
  const [, version, who, comma, ids] = /** @type {RegExpExecArray} */ (/^(([A-Z])\d?)(,?)([ndx]*)!?$/.exec(one)), no = who.charCodeAt(0) - 64;
  return { ...USUAL, ...Object.fromEntries([...ids].map(id => [{ n: 'transactionID', d: 'tradeID', x: 'ibExecID' }[id], String({ n: 7000, d: 8000, x: 9000 }[/** @type {'n'} */ (id)] + no)])), ...cells[version], ...(comma && { '&': { ...cells[version]?.['&'], tradePrice: '1,200' } }) };
});
/** 上一次收下的那一份，分不清、先不收的有幾列；整份停下是 null。 @type {number | null} */
let told = null;
/** 帳 → 取消過的編號：同步記在設定裡，跟著那本帳走。 @type {WeakMap<any[], string[]>} */
const CANCELLED = new WeakMap();
/** 收下這一份：回新的帳；連先不收哪一列都說不出來的，回 null。 @param {any[]} rows @param {any[]} raws */
const take = (rows, raws) => {
  const next = rows.map(row => ({ ...row })), was = JSON.stringify(next), plan = planTrades(next, raws, CANCELLED.get(rows));
  assert.equal(JSON.stringify(next), was, '還在算的時候，帳不可以動');
  told = plan && plan.skipped.unsure; CANCELLED.set(next, plan?.cancelled ?? []);
  return plan && (writeTrades(next, plan, { id: () => `r${next.length}`, importBatch: `b${next.length}`, importedAt: `t${next.length}` }), next);
};
/** 考題自己貼在「以前記的那一筆」上的：報表上真的寫多少手續費。以前讀不懂的記成沒有，光看帳上分不出是哪一筆。 */
const FEE = Symbol('報表上的手續費');
/** 考題自己貼的：帳上這一筆是哪一筆真的成交。 */
const WHO = Symbol('哪一筆成交');
/** #854 以前怎麼記：讀不懂的那幾列略過；有官方編號的照鍵換，沒有的靠內容認、按數量加。 @param {any[]} rows @param {any[]} raws */
const before = (rows, raws) => {
  const next = [...rows], read = raws.map(raw => /** @type {any} */ ({ ...normalizeIbTrade({ ...raw, ...raw['&'] }), [FEE]: Number(raw.ibCommission) })).filter(t => t.sourceRef && !t.flags.missingCore && t.currency !== 'EUR');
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

test('照報表記成交｜兩筆成交、兩份報表的每一種寫法都走一遍（更正過又改回去的走三份）：收下的，每一筆的份數、內容都不比 #854 以前離譜；沒有記號的筆數就是以前會有的那麼多；多收的沒收進去幾列，就說幾列', () => {
  const ALL = ['', 'n', 'd', 'nd'], fee = (/** @type {number} */ n, more = {}) => ({ ibCommission: String(n), ...more }), comma = (/** @type {number} */ n) => fee(n, { '&': { ibCommission: n.toLocaleString('en-US') } });
  // 手續費的十位數是哪一筆、個位數是第幾版：帳上的一筆是哪一筆真的成交、內容新不新，看手續費就知道。X 是現在也收不進來的一列
  // 後面兩格＝同一份裡，兩筆的編號可以各寫各的，是哪幾種（沒寫就是整份一樣）；走幾份（沒寫就是兩份）
  // 手續費寫 `1,010` 的，以前收得進來、讀成沒有手續費；這一種再多走一遍：第一份是以前收的
  for (const [world, cells, counts, each, steps = 2] of /** @type {[string, Record<string, Record<string, any>>, number[], string[]?, number?][]} */ ([
    ['手續費有的直接寫、有的有逗號', { A: fee(1010), A2: comma(1010), B: fee(1020), B2: comma(1020) }, [36232, 13480]],
    ['手續費更正過', { A: fee(10), A2: fee(11), B: fee(20), B2: fee(21) }, [18052, 6920]],
    ['應收付也更正過，有的報表多一列收不進來的', { A: fee(10), A2: fee(11, { netCash: '1198' }), B: fee(20), B2: fee(21, { netCash: '1198' }), X: { currency: 'EUR' } }, [28928, 11128]],
    ['一筆的應收付更正過，另一筆的手續費收英鎊', { A: fee(10), A2: fee(11, { netCash: '1198' }), B: fee(20, { ibCommissionCurrency: 'GBP' }), B2: fee(21, { ibCommissionCurrency: 'GBP' }) }, [17976, 6904]],
    ['兩筆的應收付本來就不一樣', { A: fee(10), A2: fee(11), B: fee(20, { netCash: '1190' }), B2: fee(21, { netCash: '1190' }) }, [17988, 6888]],
    ['兩筆一模一樣', { A: fee(10), B: fee(10) }, [1748, 528]],
    ['更正過又改回去，有的有編號、有的沒有', { A: fee(10), A2: fee(11), B: fee(20) }, [23202, 9700], ['', 'n'], 3],
    ['兩筆一模一樣、都更正過，有的有編號、有的沒有', { A: fee(10), A2: fee(11, { netCash: '1198' }), B: fee(10), B2: fee(11, { netCash: '1198' }) }, [12568, 6280], ['', 'n']],
    ['兩筆一模一樣、更正過兩次，都沒有編號', { A: fee(10), A2: fee(11), A3: fee(11, { netCash: '1198' }), B: fee(10), B2: fee(11), B3: fee(11, { netCash: '1198' }) }, [5508, 2752], ['']],
    ['兩筆一模一樣、手續費更正過兩次，都沒有編號', { A: fee(10), A2: fee(11), A3: fee(12), B: fee(10), B2: fee(11), B3: fee(12) }, [5940, 2880], ['']],
  ])) {
    const [one, two] = ['A', 'B'].map(who => Object.keys(cells).filter(version => version[0] === who));
    /** 每一份報表：列哪幾筆、哪一版、什麼順序、有沒有逗號、寫了哪幾種編號。 */
    const reports = (each ? each.flatMap(ids => each.map(and => [ids, and])) : ALL.map(ids => [ids, ids])).flatMap(([ids, and]) => {
      const [a, b] = [[one, ids], [two, and]].map(([list, id]) => /** @type {string[]} */ (list).flatMap(version => [`${version}${id}`, `${version},${id}`])), some = [...a, ...b, ...a.flatMap(x => b.map(y => `${x} ${y}`))];
      return [...some, ...a.flatMap(x => b.map(y => `${y} ${x}`)), ...(cells.X ? some.map(each => `${each} X${ids}`) : [])];
    });
    const papers = new Map(reports.map(text => [text, paper(text, cells)]));
    let took = 0, skipped = 0, seen = new Map([['', { path: '', was: /** @type {any[]} */ ([]), own: /** @type {any[]} */ ([]), real: /** @type {Record<string, string>} */ ({}) }]]);
    /** 這一份列了哪幾筆、哪一版。 @param {string} text */ const listed = text => Object.fromEntries(text.split(' ').map(each => /** @type {RegExpExecArray} */ (/^([A-Z])\d?/.exec(each))).filter(([version]) => version !== 'X').map(([version, who]) => [who, version]));
    /** 這次新記的、換過內容的，貼上是哪一筆真的成交：有編號的看號碼，沒有的看內容（內容一樣的隨便配）。 @param {any[] | null} rows @param {string} text */
    const named = (rows, text) => {
      const left = Object.entries(listed(text));
      for (const row of rows ?? []) {
        if (isOfficialRef(row.sourceRef)) row[WHO] = String.fromCharCode(64 + Number(row.sourceRef.split('|')[3]) % 1000);
        else row[WHO] ??= left.splice(left.findIndex(([, version]) => Number(cells[version].ibCommission) === (row[FEE] ?? row.commission) && Number(cells[version].netCash ?? USUAL.netCash) === row.netSettlement), 1)[0][0];
      }
      return rows;
    };
    /** 照真的是哪一筆來看，記錯多少：漏一筆、多一筆各算 2，內容是舊的算 1。 @param {any[]} rows @param {Record<string, string>} real */
    const astray = (rows, real) => Object.entries(real).reduce((sum, [who, version]) => { const mine = rows.filter(row => row[WHO] === who); return sum + 2 * Math.abs(mine.length - 1) + Number(mine.length > 0 && !mine.some(row => row.commission === Number(cells[version].ibCommission))); }, 0);
    for (let step = 1; step <= steps; step++) {
      const next = new Map();
      if (step === 1 && cells.A2?.['&']) for (const [text, raws] of papers) { const was = named(before([], raws), text); if (was.length) next.set(`以前 ${text}`, { path: `[${text}]`, was, own: was, real: listed(text) }); }
      for (const from of seen.values()) for (const [text, raws] of papers) {
        const own = named(take(from.own, raws), text);
        if (!own) {
          // 整份停下，是拿掉這一份裡多收的那幾列也分不清的時候：帳上多收的那一筆才是
          const some = raws.filter((/** @type {any} */ raw) => raw['&']?.tradePrice), usual = raws.filter((/** @type {any} */ raw) => !some.includes(raw));
          for (const rest of [usual, ...(some.length > 1 ? some.map((/** @type {any} */ one) => raws.filter((/** @type {any} */ raw) => raw !== one)) : [])]) assert.equal(take(from.own, rest), null, `${world}｜${from.path} ｜ ${text}：有的多收的先不收就可以，不必整份停下`);
          continue;
        }
        took++;
        const left = Number(told); if (left) skipped++;
        const was = named(before(from.was, raws), text), real = { ...from.real, ...listed(text) }, wrong = [];
        const fees = Object.values(real).map(version => Number(cells[version].ibCommission)), who = (/** @type {number} */ n) => Math.floor(n / 10);
        /** 真的那幾筆，有幾筆在帳上找不到內容一樣的。 @param {any[]} rows @param {number[]} want */
        const missed = (rows, want) => { const have = stock(rows.map(row => row.commission)); return want.filter(n => !have(n)).length; };
        for (const trade of new Set(fees.map(who))) {
          const [now, then] = [own, was].map(rows => rows.filter(row => who(row[FEE] ?? row.commission) === trade)), want = fees.filter(n => who(n) === trade), many = want.length;
          if (many > 1 && astray(own, real) < astray(was, real)) continue;   // 內容一樣過的兩筆，以前這筆多記、那筆漏記，湊起來會剛好對
          if (Math.abs(now.length - many) > Math.abs(then.length - many)) wrong.push(`第 ${trade} 筆：真的 ${many} 份，以前 ${then.length} 份，現在 ${now.length} 份`);
          // 改回去的那一列有逗號：以前也會略過，這次說了沒收，停在更正過的那一版（准的：https://github.com/teacherjung/personal-finance-webapp/pull/854#issuecomment-8261133995 ）
          else if (now.length === then.length && missed(now, want) > missed(then, want) && !(left && text.split(' ').some(one => one.includes(',') && one.charCodeAt(0) - 64 === trade))) wrong.push(`第 ${trade} 筆：現在是舊的內容`);
        }
        /** 拿掉有記號的，照帳上另外記著的（`readOld`）換回去。有官方編號的，手續費以前讀成沒有的不另外記，不比那一格。 @param {any[]} rows */
        const plain = rows => rows.filter(r => !r.readLate).map(r => ({ ...r, ...r.readOld })).map(r => (isOfficialRef(r.sourceRef) ? [r.sourceRef, cells.A2?.['&'] ? '' : r.commission] : [baseRef(r.sourceRef), r.commission]).concat(r.netSettlement, r.commissionCurrency).join(' ')).sort().join('；');
        if (plain(own) !== plain(was)) wrong.push(`沒有記號的，換回去不是以前會有的那本帳：${plain(own)}`);
        // 多收的那幾列，帳上找不到的有幾列：要剛好是說的那麼多。有編號的，帳上要有一筆帶著同一個號碼、手續費也一樣；
        // 沒有編號的照指紋看，手續費對不上的有幾列，或列的比帳上多幾列（直接寫的那一列說不定是按數量抵掉的），看哪一個多
        const ours = (/** @type {any} */ raw) => [['txn', 'transactionID'], ['trd', 'tradeID'], ['exe', 'ibExecID']].filter(([, cell]) => raw[cell]).map(([kind, cell]) => `${kind}|${raw[cell]}`), [kept, loose] = [true, false].map(yes => own.filter(r => isOfficialRef(r.sourceRef) === yes));
        const given = raws.filter((/** @type {any} */ raw) => raw.currency !== 'EUR').map((/** @type {any} */ raw) => ({ late: Boolean(raw['&']?.tradePrice), t: /** @type {any} */ (normalizeIbTrade(raw)), ids: ours(raw) })), bare = given.filter(({ ids }) => !ids.length);
        const known = kept.flatMap(r => [r.sourceRef.replace(/^ib\||(?<=\|)[\da-f]{12}\|/g, ''), ...(r.otherIds ?? [])].map(id => `${id} ${r.commission}`));
        const lost = given.filter(({ late, t, ids }) => late && ids.length && !ids.some(id => known.includes(`${id} ${t.commission}`))).length + [...new Set(bare.map(({ t }) => t.sourceRef))].reduce((sum, ref) => {
          const some = bare.filter(({ t }) => t.sourceRef === ref), here = loose.filter(r => baseRef(r.sourceRef) === ref).map(r => r.commission), have = stock(here);
          return sum + Math.max(some.sort((a, b) => Number(a.late) - Number(b.late)).filter(({ late, t }) => !have(t.commission) && late).length, some.length - here.length);
        }, 0);
        if (lost !== left) wrong.push(`多收的有 ${lost} 列沒收進去，說了 ${left} 列`);
        if (!cells.A2?.['&'] && !text.includes(',') && !from.path.includes(',') && JSON.stringify(lines(own)) !== JSON.stringify(lines(was))) wrong.push('整串都直接寫的，帳要跟以前一樣');
        if (new Set(own.map(r => r.sourceRef)).size < own.length) wrong.push('同一個鍵有兩筆');
        if (wrong.length) assert.fail(`${wrong.join('、')}：${world}｜${from.path} ｜ ${text}\n以前 ${lines(was).join('；')}\n現在 ${lines(own).join('；')}`);
        if (step < steps) next.set(JSON.stringify([was, own].map(rows => rows.map((/** @type {any} */ row) => `${line(row)}${row[WHO]}${row.otherIds ?? ''}${JSON.stringify(row.readOld)}`)).concat(Object.entries(real).sort().map(String))), { path: [from.path, text].filter(Boolean).join(' ｜ '), was, own, real });
      }
      seen = next;
    }
    assert.deepEqual([took, skipped], counts, `${world}：收下幾份、其中幾份有先不收的。變了＝多停了、多略過了正常的，或有分不清的收進去了`);
  }
});

/**
 * 下面幾題用的內容。A、T 一模一樣；A1 換了名稱、T1 沒寫名稱、T4 多寫了交易所；A2、T2 手續費 2，A3 應收付更正過，A4 沒寫手續費，A5、T5 多了交割日（T6 晚一天），A7 手續費和應收付都更正過，A8 改成隔一天。C 是隔一天的另一筆，C2 是它改成跟 A 同一天。
 * Y 有稅，Y2 手續費和稅都沒寫，Y3 都寫 0，Y4 只有手續費沒寫，Y5 都換成別的，Y6 只有稅沒寫，Y7 改成隔一天；U 手續費 7，B9 手續費明寫美元。
 * L、M、O 以前也收得進來，只是有一格讀成別的：L 的手續費寫 `1,777`（讀成沒有），M 的名稱、O 的交割日有一個字寫成編號（名稱照字面留著，交割日讀成沒有）。L2 是 L 直接寫的，L3 手續費更正成 2。
 * J1、J2 的 ibExecID 只差最後一段，J3 差在中間那一段，J4 是別檔；J5、J6 跟 J2、J3 一樣，只是另外帶著 transactionID，J7 跟 J2 一樣，只是代號寫成小寫、前面多一格，J8 比 J1 少一段；K1、K2 是別種編號、只差最後一段。T3 應收付更正過。
 * A0、A6、B2、I2 的編號是湊起來的：A6 跟 A 同一個 transactionID、別的 tradeID（A0 寫的是 B 的），I2 反過來，I3 連方向都換了，I4 只有 I2 的 transactionID、手續費 5；B2 的 transactionID 是 B 的、tradeID 是 A 的，應收付也更正過。
 * X0〜X5 是現在也收不進來的；X6〜X8 是取消列，數量寫 0、空白、沒有寫。Z1〜Z9 是取消 A 的那一列（有 A 的編號）：Z1、Z2 各寫一種，Z3 賣出，Z4 是 J1 的 ibExecID，Z5 沒有日期，Z6 沒有數量，Z7、Z8 買賣別空白、看不懂（不是取消），Z9 是別的帳戶；Z0 也取消 A，可是沒寫帳戶。
 * B0 應收付 1190、手續費 2；F2 是 F 手續費更正過。N 的編號字面就像編號寫法；P、Q、R 是 #854 以前原樣存進帳上的：帳戶、代號、編號寫成編號的（Q3 換出來是小寫，Q4 前面多一格）；V、W 跟 Q 同一檔。 @type {Record<string, Record<string, any>>}
 */
const CELLS = { A: {}, T: {}, A1: { description: '別名' }, T1: { description: '' }, T4: { listingExchange: 'LSE' }, T5: { settleDateTarget: '20261104' }, T6: { settleDateTarget: '20261105' }, A2: { ibCommission: '2' }, T2: { ibCommission: '2' }, A3: { netCash: '1198' }, A4: { ibCommission: '' }, A5: { settleDateTarget: '20261104' }, A7: { netCash: '1198', ibCommission: '2' }, A8: { tradeDate: '20261103' }, A9: { netCash: '1190' },
  B: { ibCommission: '5' }, B0: { netCash: '1190', ibCommission: '2' }, B3: { netCash: '1190' }, B4: { netCash: '1190', transactionID: '1&#50;34' }, B6: { netCash: '1180', transactionID: '1&#50;34' }, B8: { ibCommission: '7', transactionID: '1&#50;34' }, B5: { ibCommission: '5', settleDateTarget: '20261104' }, B7: { ibCommissionCurrency: 'GBP' },
  B9: { ibCommission: '5', ibCommissionCurrency: 'USD' }, U: { ibCommission: '7' }, Y: { taxes: '3' }, Y2: { ibCommission: '' }, Y3: { ibCommission: '0', taxes: '0' }, Y4: { ibCommission: '', taxes: '3' }, Y5: { ibCommission: '2', taxes: '4' }, Y6: { ibCommission: '2' }, Y7: { tradeDate: '20261103' },
  C: { tradeDate: '20261103' }, C2: {}, D: { buySell: 'SELL' }, E: { symbol: 'VT' }, F: { accountId: 'U8' }, F2: { accountId: 'U8', ibCommission: '2' }, G: { accountId: 'U8', netCash: '700' }, S: { accountId: 'U8', netCash: '700', transactionID: '7001' }, H: { netCash: '1196' }, I: { netCash: '1190', tradeID: '8001' },
  L: { ibCommission: '1777', '&': { ibCommission: '1,777' } }, L2: { ibCommission: '1777' }, L3: { ibCommission: '2' }, M: { ibCommission: '3', description: '合成C', '&': { description: '合成&#67;' } }, O: { ibCommission: '4', settleDateTarget: '20261104', '&': { settleDateTarget: '2026110&#52;' } },
  T3: { netCash: '1198' }, J1: { ibExecID: '00c5.7.01.01' }, J2: { ibExecID: '00c5.7.01.02', netCash: '1198' }, J3: { ibExecID: '00c5.7.02.01', netCash: '1198' }, J4: { ibExecID: '00c5.7.01.02', netCash: '1198', symbol: 'VT' }, J5: { transactionID: '7099', ibExecID: '00c5.7.01.02', netCash: '1198' }, J6: { transactionID: '7099', ibExecID: '00c5.7.02.01', netCash: '1198' }, J7: { ibExecID: '00c5.7.01.02', netCash: '1198', symbol: ' cspx' }, J8: { ibExecID: '00c5.7.01', netCash: '1198' }, K1: { transactionID: '7.01' }, K2: { transactionID: '7.02', netCash: '1198' },
  X0: { currency: 'EUR' }, X1: { currency: '' }, X2: { netCash: '' }, X3: { ibCommissionCurrency: 'EUR' }, X4: { buySell: 'BUY (Ca.)' }, X5: { quantity: '0' }, X6: { buySell: 'BUY (Ca.)', quantity: '0' }, X7: { buySell: 'BUY (Ca.)', quantity: '' }, X8: { buySell: 'BUY (Ca.)', quantity: undefined },
  A0: { transactionID: '7001', tradeID: '8002' }, A6: { transactionID: '7001', tradeID: '8099' }, I4: { transactionID: '7009', ibCommission: '5' }, B2: { transactionID: '7002', tradeID: '8001', netCash: '1202' }, I2: { transactionID: '7009', tradeID: '8001' }, I3: { transactionID: '7009', tradeID: '8001', buySell: 'SELL' },
  Z1: { buySell: 'BUY (Ca.)', transactionID: '7001' }, Z2: { buySell: 'BUY (Ca.)', tradeID: '8001' }, Z3: { buySell: 'SELL (Ca.)', transactionID: '7004' }, Z4: { buySell: 'BUY (Ca.)', ibExecID: '00c5.7.01.01' }, Z5: { buySell: 'BUY (Ca.)', transactionID: '7001', tradeDate: '' },
  Z6: { buySell: 'BUY (Ca.)', transactionID: '7001', quantity: undefined }, Z7: { buySell: '', transactionID: '7001' }, Z8: { buySell: 'XYZ', transactionID: '7001' }, Z9: { buySell: 'BUY (Ca.)', accountId: 'U8', transactionID: '7001' }, Z0: { buySell: 'BUY (Ca.)', accountId: '', transactionID: '7001' },
  N: { transactionID: '1&#50;34' }, Z: { transactionID: '1234' }, P: { accountId: 'U&#55;', tradeID: '8001' }, Q: { symbol: 'CSP&#88;' }, Q3: { symbol: 'CSP&#120;' }, Q4: { symbol: '&#32;CSPX' }, Q2: { symbol: 'CSP&#88;', ibCommission: '2' }, Q5: { symbol: 'CSP&#88;', ibCommission: '5' }, R: { tradeID: '800&#49;' }, V3: { symbol: 'CSP&#88;', netCash: '1198' }, W3: { symbol: 'CSP&#88;', netCash: '1190' } };
/** 收下寫成文字的一份。寫了 `!` 的那幾列要先不收：說的筆數剛好是那幾列，帳跟報表裡沒有它們的時候一樣。同一份再送一次，帳和說的筆數都一樣。 @param {string} why @param {any[]} rows @param {string} text */
const sync = (why, rows, text) => {
  const raws = paper(text, CELLS), left = text.split(' ').filter(one => one.endsWith('!')).length, rest = paper(text.split(' ').filter(one => !one.endsWith('!')).join(' '), CELLS);
  const next = take(rows, raws); assert.ok(next, `${why}：「${text}」要收得進去`);
  assert.equal(told, left, `${why}：「${text}」先不收的有幾列`);
  assert.deepEqual(next, take(rows, rest), `${why}：「${text}」跟沒有那幾列的時候一樣`);
  assert.deepEqual([take(next, raws), told], [next, left], `${why}：「${text}」再送一次`);
  return next;
};
/** 一份一份收下去。帳上先有的，寫成 `[P]`：照 #854 以前那樣存。 @param {string} why @param {string[]} reports */
const after = (why, reports) => reports.reduce((rows, text) => (text[0] === '[' ? before(rows, paper(text.slice(1, -1), CELLS)) : sync(`${why}（${reports.join(' ｜ ')}）`, rows, text)), /** @type {any[]} */ ([]));
/** 最後那一份要停下，前面的都收得進去。 @param {string} why @param {...string} reports */
const stops = (why, ...reports) => assert.equal(take(after(why, reports.slice(0, -1)), paper(/** @type {string} */ (reports.at(-1)), CELLS)), null, `${why}：${reports.join(' ｜ ')} 要停下`);
/** 最後那一份收得下，只有寫了 `!` 的那幾列先不收。 @param {string} why @param {...string} reports */
const leaves = (why, ...reports) => { assert.match(/** @type {string} */ (reports.at(-1)), /!/); after(why, reports); };
/** 每一份都收得下，最後帳上是這幾筆。 @param {string} why @param {string[]} want @param {...string} reports */
const takes = (why, want, ...reports) => { const rows = after(why, reports); assert.deepEqual(lines(rows), [...want].sort(), `${why}：${reports.join(' ｜ ')}`); return rows; };

test('照報表記成交｜多收的那一筆，換一種編號、或變成沒有編號又出現（同一份裡也算），分不清是不是同一筆：這一份裡多收的先不收；帳上那一筆才是多收的，停下', () => {
  const KINDS = ['', 'n', 'd', 'x'];
  for (const one of KINDS) for (const other of KINDS.filter(kind => kind !== one)) {
    stops('先多收，再出現直接寫的', `A,${one}`, `A${other}`);
    leaves('先有直接寫的，再多收', `A${one}`, `A,${other}!`);
    leaves('兩次都是多收的', `A,${one}`, `A,${other}!`);
    for (const both of [`A,${one}! T${other}`, `T${other} A,${one}!`, `A,${one}! T,${other}!`]) leaves('同一份裡', both);
  }
  // 一列帶著兩種編號，另一列只帶其中一種、號碼一樣
  for (const both of ['A,nd! Ad', 'Ad A,nd!', 'A,dx! Ax', 'A2,nd! Ad', 'Ad A3,nd!', 'And A,d!']) leaves('同一個號碼', both);
  leaves('帳上那一筆三種編號都有，這次沒有編號', 'Andx', 'A,!'); leaves('帳上那一筆三種編號都有，這次沒有編號、應收付也更正過', 'Andx', 'A3,!'); stops('帳上多收的那一筆三種編號都有，這次沒有編號', 'A,ndx', 'A3');
  for (const both of ['A2,nd! A3,d!', 'A3,d! A2,nd!', 'A2,n! A3,n!']) for (const first of [[], ['An'], ['A,n']]) leaves('同一個號碼、兩種內容，都是多收的：不知道哪一種才對，帳上那一筆不換', ...first, both);
  for (const both of ['A,n A2,n!', 'A2,n! A,n']) leaves('其中一種跟帳上的一樣，不算沒收', 'An', both);
  for (const both of ['A,n A2,n! Hd', 'Hd A2,n! A,n']) leaves('其中一種跟帳上多收的那一筆一樣：只有另一種先不收，不必整份停下', 'A,n', both);
  for (const both of ['A,nd! A2,n! T,x', 'T,x A2,n! A,nd!']) leaves('先拿掉看不出哪一種才對的那兩列，再看別的：剩下的這一列沒有別的跟它像', both);
  stops('兩筆一模一樣，一筆直接寫、一筆多收；只來多收的那一筆，換成有編號的', 'A T,', 'A T,', 'Tn');
});

test('照報表記成交｜沒有編號、同一個指紋，可是說不出該留哪一種內容的：停下。帳上多收的那一筆，以前的程式不會因為這一份就有它的，記號留著', () => {
  stops('多收的那一次沒寫手續費，之後直接寫、有手續費', 'A4,', 'A');
  stops('多收的那一筆，之後直接寫、手續費不一樣', 'A,', 'A2');
  // 帳上 A 是平常的、B 是多收的。這次只列出 B，直接寫：以前會拿它去抵掉 A，帳上還是沒有 B，所以記號留著。不留的話，之後它換了編號再來就會多一份
  takes('以前會拿它去抵別筆', ['沒有編號 1199 1', '沒有編號 1199 5,'], 'A B,', 'B'); stops('之後換了編號', 'A B,', 'B', 'Bn'); leaves('之後換了編號，又是多收的', 'A B,', 'B', 'B,n!');
  for (const [other, fee] of [['A2', '2'], ['U', '7'], ['A4', '－']]) {
    // 後面又多一列。說不定是 A 更正過，照加才對；也說不定是 A 更正成 B 原來的樣子、B 自己也更正過，照加就多一份
    stops('以前會拿先列的 B 去抵掉 A，加後面那一筆', 'A B,', `B ${other}`); stops('記號留著的也一樣', 'A B,', 'B', `B ${other}`);
    takes('先列的是別筆，以前加的就是它', ['沒有編號 1199 1', '沒有編號 1199 5'], 'A B,', `${other} B`); takes('三筆都列出來了', ['沒有編號 1199 1', '沒有編號 1199 5', `沒有編號 1199 ${fee}`], 'A B,', `B A ${other}`);
  }
  leaves('後面那一列是多收的：先不收它就好', 'A B,', 'B A2,!'); takes('兩筆都跟帳上一樣', ['沒有編號 1199 1', '沒有編號 1199 5', '沒有編號 1199 7'], 'A B,', 'B A U');
});

test('照報表記成交｜沒有編號、同一個指紋，多收的跟帳上那一筆內容不一樣：不可以悄悄按數量抵掉，先不收、照實說', () => {
  for (const next of ['A2,!', 'B7,!', 'A4,!', 'B5,! A5', 'A5 B5,!', 'A2 T2,!']) leaves('帳上那一筆這次沒有列出來', 'A', next);
  takes('內容一模一樣的重送，不算沒收', ['沒有編號 1199 1'], 'A', 'A,', 'A, X0');
  takes('分不清、先拿掉的那一列，帳上本來就有一樣的，不算沒收', ['沒有編號 1199 1', '沒有編號 1199 5,'], 'A B,', 'A, U');
  for (const [first, next] of [['A', 'A,! A2 X4'], ['A', 'X4 A2 A,!'], ['A Tn', 'A,! A2'], ['A Tn', 'A2 A,!']]) leaves('帳上有一樣的，可是直接寫的那一列照以前那樣按數量抵掉了它：真的少了一筆，要說', first, next);
  takes('帳上兩筆一樣，抵掉一筆還有一筆', ['沒有編號 1199 1', '沒有編號 1199 1'], 'A T', 'A, A2 X4');
  for (const next of ['A,! B U', 'B U A,!']) leaves('哪一列都沒有先拿掉，可是列了三筆、帳上還是兩筆：也要說', 'A T', next);
  for (const next of ['A,! B U X4', 'X4 A,! B U']) leaves('先拿掉的只有多收的那一列，直接寫的照以前那樣收', 'A', next);
  takes('更正過，又改回第一次的內容、換成沒有編號', ['txn 7001 1198 1', '沒有編號 1199 2'], 'An', 'A3,n T2', 'A,!');
  takes('帳上每一筆都列出來了，多的就是另一筆', ['沒有編號 1199 1', '沒有編號 1199 2,'], 'A', 'A T2,');
  takes('只差交易所的，以前就當成一樣：帳上兩筆都認得出來，都不用再記著，多的照加', ['沒有編號 1199 1', '沒有編號 1199 1', '沒有編號 1199 7'], 'A', 'A A,', 'T4 A U');
  // 以前比內容，不看交易所、手續費的幣別：A 抵掉帳上的 T4（或 B7），再加一筆一樣的。要加的裡面沒有它，多收的先不收，才會跟以前一樣
  for (const [first, next] of [['T4', 'A U,! T4'], ['B7', 'A U,! B7']]) {
    leaves('以前會加的那一列，這次要加的裡面沒有', first, next);
    const cells = (/** @type {any[]} */ rows) => rows.map(row => [row.commission, row.market, row.commissionCurrency]);
    assert.deepEqual(cells(after('跟以前一樣', [first, next])), cells(before(before([], paper(first, CELLS)), paper(next, CELLS))), next);
  }
  // 幾種原因混在一起，各算各的；一列只算一次
  assert.deepEqual(planTrades(after('', ['A', 'Bn']), paper('A2, X0 X2 B3,d X4 A5', CELLS))?.skipped, { badRow: 0, cancelOrUnknown: 1, missingAccount: 0, missingCurrency: 0, missingCore: 1, unsupportedCurrency: 1, unsupportedFeeCurrency: 0, unsure: 2 });
});

test('照報表記成交｜同一天、同一檔、同一個方向，帳上有一筆這次的報表沒有指明，又多出一筆內容不同的，其中有多收的：說不定是更正過，多收的先不收。兩筆都列出來的、同一種編號而號碼不同的，照收', () => {
  const NAMES = /** @type {Record<string, string>} */ ({ '': '沒有編號', n: 'txn 700', d: 'trd 800', x: 'exe 900' }), name = (/** @type {string} */ ids, /** @type {number} */ no) => NAMES[ids] + (ids && no);
  for (const [one, other] of [['', ''], ['n', ''], ['', 'n'], ['n', 'd'], ['x', 'd']]) {
    stops('多收的，更正過又出現', `A,${one}`, `A3${other}`);
    leaves('直接寫的，更正過、這次多收', `A${one}`, `A3,${other}!`);
    takes('兩筆都列在同一份裡', [`${name(one, 1)} 1199 1`, `${name(other, 2)} 1190 1,`], `A${one}`, `A${one} B3,${other}`);
    takes('兩筆都列在同一份裡', [`${name(one, 1)} 1199 1,`, `${name(other, 2)} 1190 1`], `A,${one}`, `B3${other} A,${one}`);
    // 略過的那一列說不定是任何一筆，不能當成帳上那一筆有列出來
    for (const skip of ['X0', 'X1', 'X2', 'X3', 'X4', 'X5']) for (const next of [`A3,${other}! ${skip}${one}`, `${skip}${one} A3,${other}!`]) leaves('多一列收不進來的', `A${one}`, next);
  }
  // 帳上多收的那一筆，報表裡有一列跟它一模一樣，可是那裡另一筆沒有列出來、又多一筆：那一列說不定是另一筆更正成這樣，多的這一筆才是它
  for (const next of ['A3 B3,', 'B3, A3']) stops('一模一樣也不一定是它', 'A B3,', next);
  for (const [first, next] of [['A', 'A3 B3,!'], ['An', 'A3 B3,!'], ['A', 'A3n B3,!']]) leaves('多收的是這一份才來的：先不收它，平常的那一筆照收', first, next);
  takes('另一筆也列出來了，多的就是新的', ['沒有編號 1190 1,', '沒有編號 1198 1', '沒有編號 1199 1'], 'A B3,', 'A B3, A3');
  takes('有編號的看號碼', ['txn 7001 1198 1', 'txn 7002 1190 1,'], 'An B3,n', 'A3n B3,n');
  takes('對不上的只有同一個指紋的那一組，照數量抵掉、跟以前一樣：別組多收的那一筆這次列出來了，不必停下', ['沒有編號 1190 1', '沒有編號 1190 2', '沒有編號 1199 1,'], 'B3 A,', 'B0 B0 A,');
  for (const next of ['A7 B7,', 'B7, A7']) stops('指紋一樣、內容不一樣，只靠數量抵掉，不算有列出來', 'A,', next);
  // 同一個編號列了好幾次，帳上留的是最後那一列：跟它比
  stops('最後那一列是同一天', 'A,', 'A8n A3n');
  takes('最後那一列是隔一天', ['沒有編號 1199 1,', 'txn 7001 1199 1'], 'A,', 'A3n A8n');
  takes('同一種編號、號碼不同', ['txn 7001 1199 1', 'txn 7002 1199 5,'], 'An', 'B,n');
  takes('同一種編號、號碼不同', ['txn 7001 1199 1,', 'txn 7002 1199 5'], 'A,n', 'Bn');
  // 沒有編號的那一筆換成有編號的再來，以前就會留兩份；那時漏了 B，筆數剛好對。漏的現在有了，留兩份的照舊
  assert.deepEqual(lines(before(before([], paper('A B3,n', CELLS)), paper('An B3,n', CELLS))), ['txn 7001 1199 1', '沒有編號 1199 1'], '前提：以前的兩個錯剛好抵掉');
  takes('以前的兩個錯剛好抵掉', ['沒有編號 1199 1', 'txn 7001 1199 1', 'txn 7002 1190 1,'], 'A B3,n', 'An B3,n');
  takes('列出來的那一筆是另一種編號', ['trd 8002 1190 1,', 'txn 7001 1199 1', 'txn 7008 1196 1'], 'An B3,d', 'B3,d Hn');
  takes('同一個編號更正過，內容變成跟另一筆一樣：本來就分得清的兩筆', ['txn 7001 1190 1', '沒有編號 1190 1,'], 'An B3,', 'A9n');
  takes('兩筆都直接寫、看起來一樣，以前就是各記一筆：不因為那裡另有一筆多收的就停下', ['沒有編號 1199 1', 'txn 7020 1199 1', 'txn 7002 1190 1,'], 'A Tn B3,n');
  // 同一種編號、號碼不同的照收，有一個例外：這次在那裡還列了一筆沒有編號的
  for (const next of ['A T3,n!', 'T3,n! A']) for (const first of ['An T', 'An']) leaves('沒有編號的那一筆說不定是有編號的那一筆，多收的才是原來沒有編號的那一筆', first, next);
  leaves('這次加的是沒有編號的那一筆', 'An', 'A5 T3,n!'); leaves('沒有編號的那一筆也是多收的：兩列都先不收', 'An', 'B3,! U,n!');
  takes('都是直接寫的，照以前那樣收', ['txn 7001 1199 1', '沒有編號 1199 1', 'txn 7020 1198 1'], 'An T', 'A T3n');
  takes('沒有編號的那一筆是隔一天的', ['txn 7001 1199 1', '沒有編號 1199 1', 'txn 7020 1198 1,'], 'An', 'C T3,n');
  takes('有編號的那一筆也列出來了', ['txn 7001 1199 1', '沒有編號 1199 5', 'txn 7020 1198 1,'], 'An', 'An B T3,n');
  // 帳上多收的那一筆，這次的更正連日期都換了，剛好換到跟另一筆直接寫的一模一樣的地方：不收這次的更正就好，它還留在原來那一天
  for (const next of ['A8,n! Cd', 'Cd A8,n!', 'C A8,n!']) leaves('更正到另一筆的地方', 'A,n', next); leaves('另一筆帳上也有', 'A,n Cd', 'A8,n! Cd');
  // 反過來，更正到帳上多收的那一筆的地方，看起來就是它：多收的更正先不收，直接寫的停下
  stops('更正到帳上多收的那一筆的地方', 'A, A8n', 'An'); leaves('更正到帳上多收的那一筆的地方，更正也是多收的', 'A, A8n', 'A,n!');
  leaves('先不收的只有要加的那一列；帳上那一筆還是列出來了，平常的照收', 'B,', 'B, A2,! X4 T3n');
  stops('日期沒有換，不收這次的更正，一樣分不清', 'A,n', 'A3,n T3d'); takes('更正到別的地方', ['txn 7001 1199 1,', 'trd 8004 1199 1'], 'A,n', 'A8,n Dd');
  for (const other of ['C', 'D', 'E', 'G']) takes('別天、別的方向、別檔、別的帳戶', ['沒有編號 1199 1', `沒有編號 ${CELLS[other].netCash ?? 1199} 1,`], 'A', `${other},`);
});

test('照報表記成交｜帳上一種編號記一個：這次寫了的換上去，沒寫的留著；同一份把同一筆拆成兩列、各寫一種，合起來', () => {
  const others = (/** @type {string[]} */ ...reports) => after('別種編號', reports).map(row => row.otherIds), both = ['trd|8001', 'exe|9001'];
  assert.deepEqual(others('Andx'), [both]); assert.deepEqual(others('Ad'), [undefined]); assert.deepEqual(others('A'), [undefined]);
  for (const reports of [['And', 'Anx'], ['Andx', 'An'], ['Andx', 'And'], ['And Anx'], ['Anx And'], ['An', 'And Anx'], ['And', 'A3n', 'Anx']]) assert.deepEqual(others(...reports), [both], reports.join(' ｜ '));
  assert.deepEqual(others('Andx', 'A6'), [['trd|8099', 'exe|9001']], '同一種的換成這次的');
  for (const two of ['And A6', 'A6 And', 'And A6 And']) assert.deepEqual(others(two), [undefined], `${two}：同一種寫了兩個，不靠最後一列決定`);
  assert.deepEqual(others('Andx', 'And A6'), [['exe|9001']], '別種不受影響');
  for (const two of ['And A6,', 'A6, And']) assert.deepEqual(others(two), [['trd|8001']], `${two}：多收的那一列不算，內容一樣、本來就在帳上，也不用說沒收`);
  assert.deepEqual([others('An', 'A,nd X4'), others('An A,nd X4')], [[['trd|8001']], [['trd|8001']]], '內容沒變、或另外有直接寫的那一列：那一天有取消列，多收的那一列帶來的編號照記');
  assert.deepEqual(others('[And In]', 'And I,n'), [['trd|8001'], undefined], '內容沒變、只多帶了編號來，可是那個編號是別筆的：不記');
  const bare = after('', ['An']); assert.deepEqual([take(bare, paper('A2,nd A6,', CELLS)), told], [bare, 1], '兩種內容、兩個 tradeID：內容跟帳上一樣的那一列，tradeID 也看不出對不對，不記');
  leaves('兩列都是多收的，不知道哪一種才對', 'A,nd! A6,!'); leaves('兩列都是多收的，不知道哪一種才對', 'A6,! A,nd!');
});

test('照報表記成交｜同一個編號，直接寫的和多收的各列一次：內容照直接寫的，多收的那一列只多帶了編號來', () => {
  for (const both of ['A2n A,n!', 'A,n! A2n']) leaves('跟帳上一模一樣的那一列也不留：內容要照直接寫的', 'An', both);
  // Y 有稅、手續費 1，Y6 手續費 2、沒寫稅：直接寫的那一列本來就會把稅清掉，多收的那一列也沒寫，不算它清的
  for (const both of ['Y6,dx Y6d', 'Y6d Y6,dx']) {
    assert.deepEqual(takes('多帶來的編號記下來', ['trd 8025 1199 2'], 'Yd', both).map(row => row.otherIds), [['exe|9025']]);
    takes('多帶來的編號是帳上多收的那一筆的：先不收帶它來的那一列，不必整份停下', ['trd 8025 1199 2', 'exe 9025 1199 1,'], 'Yd', 'Y7,x', both);
  }
});

test('照報表記成交｜認帳的那一種編號換了號碼、別種沒換（ibExecID 只差最後一段的也算）：說不定是同一筆更正過。帳上記著別種編號，才認得出來', () => {
  // I 是 tradeID 8001、別的 transactionID；金額也不一樣
  leaves('tradeID 沒換', 'And', 'I,n!'); leaves('tradeID 沒換，連方向都更正過', 'And', 'I3,!'); leaves('中間有一份沒寫 tradeID', 'And', 'An', 'I,n!'); leaves('中間有一份只寫了別的', 'And', 'Anx', 'I,n!'); leaves('帳上那一筆也是多收的', 'A,nd', 'I,n!'); leaves('ibExecID 只差最後一段', 'J1n', 'J5,!');
  stops('這次的以前就收得進來，帳上那一筆是多收的', 'A,nd', 'In'); stops('ibExecID 只差最後一段', 'J1,n', 'J5');
  takes('都是以前就收得進來的，以前就是各記一筆', ['txn 7001 1199 1', 'txn 7009 1190 1'], 'And', 'In');
  takes('ibExecID 差在中間那一段，是另一筆', ['txn 7010 1199 1', 'txn 7099 1198 1,'], 'J1n', 'J6,');
  // 兩列一起列出來，內容一不一樣都算：同一個 tradeID 的說不定是同一筆
  for (const one of ['I,n', 'I2,']) { for (const next of [`And ${one}!`, `${one}! And`, `A,nd ${one}!`]) leaves('兩筆都列出來了，tradeID 一樣', 'And', next); leaves('同一份裡都是多收的', `A,nd! ${one}!`); }
  for (const one of ['In', 'I2']) { for (const next of [one, `A,nd ${one}`]) stops('帳上多收的那一筆，tradeID 一樣', 'A,nd', next); leaves('多收的是這一份才來的', `A,nd! ${one}`); }
  takes('兩筆都列出來了，都是直接寫的，照以前那樣', ['txn 7001 1199 1', 'txn 7009 1199 1'], 'And I2');
  takes('帳上多收的那一筆，這次的那一列寫了別筆的 tradeID：先不收那一列就分得清', ['txn 7001 1199 1,', 'txn 7002 1199 5'], 'A,nd', 'A0, Bnd');
  takes('原樣再列一次的不用比：帳上它本來就跟另一筆同一個 tradeID，不影響別列', ['txn 7001 1199 1', 'txn 7009 1199 1', 'trd 8002 1190 1,'], 'And I2', 'A,n I2 B3,d');
  takes('原樣再列一次的不用比，也不會先拿掉它：拿掉的話，帳上那一筆變成沒有列出來，別列就分不清了', ['txn 7001 1199 1', 'txn 7009 1199 1', 'exe 9002 1190 1,'], 'And I2', 'A,n I2 B3,x');
  // transactionID 是一筆的、tradeID 是另一筆的：照哪一個換都可能蓋錯
  // 代號照多收的那一列更正過、ibExecID 也換了最後一段：又改回原來的代號，還認得出來
  leaves('ibExecID 只差最後一段，代號又改回去', 'J1n', 'J4,n', 'J1,!'); stops('ibExecID 只差最後一段，代號又改回去，直接寫的', 'J1n', 'J4,n', 'J1');
  takes('帳上有一模一樣的，只是這次多勾了一種編號：不換，也不算沒收', ['trd 8001 1199 1'], 'Ad', 'A,nd'); takes('一模一樣的兩筆，多勾了一種編號', ['trd 8001 1199 1', 'trd 8020 1199 1'], 'Ad Td', 'A,nd T,nd');
  // 帳上的一筆只抵報表的一列：照自己的鍵認出來的先抵，拆開來列的另一列就不算有著落
  for (const both of ['A,n A,d!', 'A,d! A,n']) leaves('同一筆拆成兩列，帳上只有一筆', 'And', both);
  leaves('照鍵認得出來、內容不一樣的，沒有用掉帳上那一筆：另一列還是它', 'Adx', 'A2,d! X4 A,x');
  for (const both of ['A6, A,d', 'A,d A6,']) { assert.ok(take(after('', ['And']), paper(both, CELLS))); assert.equal(told, 1, '兩列都分不清：照鍵認得出來的那一列有著落，另一列沒有'); }
  leaves('兩種編號指的不是同一筆', 'And Bnd', 'B2,!'); leaves('都列出來了也一樣', 'And Bnd', 'And B2,!'); stops('直接寫的，其中一筆是多收的', 'A,nd Bnd', 'B2');
  takes('直接寫的、帳上也沒有多收的，照以前那樣換', ['txn 7001 1199 1', 'txn 7002 1202 1'], 'And Bnd', 'B2');
  takes('自己的編號，照常更正', ['txn 7001 1199 1', 'txn 7002 1190 1'], 'And Bnd', 'B3,nd');
  // 有一種編號帳上那一筆沒有記著、這次也沒列出來：沒有得比，別種不一樣也不算分得清
  for (const [first, next] of [['An', 'B,nd!'], ['And', 'B,nx!'], ['And', 'B,ndx!'], ['A,nd', 'B,nx!'], ['Anx', 'B,nd!']]) leaves('有一種沒有得比', first, next);
  for (const [first, next] of [['Andx', 'B,ndx'], ['Andx', 'B,nx'], ['And', 'B,n'], ['An', 'B,n']]) takes('每一種都比過、都不一樣，就是兩筆', ['txn 7001 1199 1', 'txn 7002 1199 5,'], first, next);
  takes('列出來了，就不用比', ['txn 7001 1199 1', 'txn 7002 1199 5,'], 'And', 'And B,nx');
  // 認帳的不是同一種，可是有一種兩筆都有、號碼不一樣，也是兩筆：在 IBKR 少勾、或多勾一種編號以後，新的一筆就長這樣
  for (const [first, next, ...want] of [['A,nd', 'Bd', 'txn 7001 1199 1,', 'trd 8002 1199 5'], ['A,d', 'Bnd', 'trd 8001 1199 1,', 'txn 7002 1199 5'], ['And', 'B,d', 'txn 7001 1199 1', 'trd 8002 1199 5,'], ['A,nd', 'B,d', 'txn 7001 1199 1,', 'trd 8002 1199 5,']]) takes('別種有得比', want, first, next);
  for (const reports of [['A,nd', 'Td'], ['A,nd Td'], ['Td A,nd'], ['Td', 'Td A,nd']]) takes('別種有得比，內容一模一樣也是兩筆', ['txn 7001 1199 1,', 'trd 8020 1199 1'], ...reports);
  takes('別種有得比，改到跟它同一天、內容一模一樣，也是兩筆', ['txn 7001 1199 1,', 'trd 8003 1199 1'], 'A,nd Cd', 'C2d'); stops('沒有一種有得比', 'A,n Cd', 'C2d');
  // 同一筆在一份裡列了兩次、帶的編號不一樣多：只是多帶了編號的那一列留著，另一列先不收。兩列都拿掉的話，帳上那一筆就變成沒有列出來，整份停下
  leaves('只多帶了編號的那一列留著', 'A,n', 'A,nx A,x! Tx'); leaves('只多帶了編號的那一列留著', 'An', 'A,x! A,nx');
  // 同一筆照兩種編號各記過一筆，這次又列了兩次：兩列都有著落。編號寫得多的那一列先認的話，會用掉另一列唯一認得的那一筆，多說一筆沒收
  for (const had of [['Ad', 'Ax'], ['Ax', 'Ad']]) for (const both of ['A,ndx A,nx', 'A,nx A,ndx', 'A,ndx A,nd', 'A,nd A,ndx']) takes('各認一筆', ['trd 8001 1199 1', 'exe 9001 1199 1'], ...had, both);
  // 會把帳上記著的號碼換掉的不算：換了，下一次就認不出另外那一列
  const kept = after('', ['A,nd']); assert.deepEqual([take(kept, paper('A6, I,', CELLS)), told], [kept, 1], '帳上記著的號碼，不照分不清的那一列換掉');
  leaves('多收的這一列另外還有一種沒有得比', 'Ad', 'B,nd!'); stops('那裡還列了一筆沒有編號的', 'A,nd', 'Bd U'); leaves('多收的要加，那裡還列了一筆沒有編號的', 'And', 'B,d! U');
  // #854 以前存的只留認帳的那一種：這次的帶著別種編號，沒有得比；這次的也只有一種，就照號碼認
  leaves('帳上那一筆是以前存的', '[And]', 'I,n!'); leaves('帳上那一筆是以前存的，ibExecID 只差最後一段', '[J1n]', 'J5,!');
  takes('帳上那一筆是以前存的，這次的也只有一種編號', ['txn 7001 1199 1', 'txn 7002 1199 5,'], '[And]', 'B,n');
  takes('帳上那一筆是以前存的，這次列出來了', ['txn 7001 1199 1', 'txn 7002 1199 5,'], '[And]', 'And B,nd');
});

test('照報表記成交｜那一天有取消列（`BUY (Ca.)`）：它取消的是哪一筆看不出來，多收的先不收，不可以多出一筆已經取消的、也不可以照它更正帳上的。以前就收得進來的照舊', () => {
  for (const none of ['X4', 'X6', 'X7', 'X8']) {
    for (const next of [`A,! ${none}`, `${none} A,!`, `A,n! ${none}n B3,n!`, `A,! ${none} B3`, `D,! ${none}`]) leaves('同一天、同一檔；買賣別看不懂，兩個方向都算；數量沒寫也一樣', next);
    leaves('先有的那一筆不動，這次的先不收', 'An', `An ${none} B3,n!`);
    for (const next of [`A2,n! ${none}`, `${none} A3,n!`, `A2,n! Tn ${none}`]) leaves('照編號來更正的，也先不收', 'An', next);
    takes('原樣再列一次的照常認得', ['txn 7001 1199 1'], 'An', `A,n ${none}`); takes('原樣再列一次的照常認得', ['沒有編號 1199 1'], 'A', `${none} A,`);
    takes('別天、別檔的照收', ['沒有編號 1199 1,', '沒有編號 1199 1,'], `C, ${none} E,`);
    takes('直接寫的照收，跟以前一樣', ['沒有編號 1199 1'], `A ${none}`); takes('直接寫的照收，跟以前一樣', ['txn 7001 1199 2'], 'An', `A2n ${none}`);
  }
  takes('先收了，後來才有取消列：帳上那一筆還在（准的，FIN-277）', ['沒有編號 1199 1,'], 'A,', 'A, X4');
  // 兩列各算一次：取消列照原來的原因（數量讀不出來的是缺日期、代號或數量），分不清的那一列另外算
  assert.deepEqual([['A, X4', 1, 0], ['A, X6', 0, 1], ['A, X8 X4', 1, 1]].map(([text]) => { const said = planTrades([], paper(String(text), CELLS))?.skipped; return [text, said?.cancelOrUnknown, said?.badRow, said?.unsure]; }), [['A, X4', 1, 0, 1], ['A, X6', 0, 1, 1], ['A, X8 X4', 1, 1, 1]]);
});

test('照報表記成交｜取消列有編號的記下來：原來那一筆說不定比取消列晚到、或只剩它再來一次。同一個帳戶、同一種、同一號的，多收的先不收；別的不受影響', () => {
  for (const none of ['Z1', 'Z5', 'Z6']) for (const next of ['A,n!', 'A,nd!', 'A2,n!', 'A8,n!']) { leaves('取消列先來', none, next); leaves('中間隔了一份', none, 'C', next); }
  for (const both of ['A,n! Z1', 'Z1 A,n!', 'A,n! Z6', 'Z6 A,n!']) leaves('一起來過，又只剩原來那一筆', both, 'A,n! B,n');
  leaves('沒有日期，同一份裡靠編號也認得', 'A,n! Z5'); leaves('賣出', 'Z3', 'D,n!'); leaves('排在第二的編號', 'Z2', 'A,nd!'); leaves('ibExecID 只差最後一段', 'Z4', 'J2,!'); leaves('ibExecID 只差最後一段，代號也不一樣', 'Z4', 'J4,!');
  takes('先收了、後來才取消：原樣再列一次的照常認得，帳上那一筆還在（准的，FIN-277）', ['txn 7001 1199 1,'], 'A,n', 'A,n Z1', 'A,n'); leaves('取消過的，再來更正它', 'A,n', 'A,n Z1', 'A2,n!'); leaves('帳上是直接寫的', 'An', 'An Z1', 'A2,n!');
  for (const [next, want] of [['An', 'txn 7001 1199 1'], ['A,', '沒有編號 1199 1,'], ['B,n', 'txn 7002 1199 5,'], ['S,', 'txn 7001 700 1,'], ['A,d', 'trd 8001 1199 1,']]) takes('直接寫的照舊；沒有編號、別號、別的帳戶、別種編號的，看不出是它', [want], 'Z1', next);
  for (const other of ['Z7', 'Z8']) takes('買賣別空白、看不懂的不是取消：不可以從此都不收', ['txn 7001 1199 1,'], other, 'A,n'); takes('別的帳戶取消的', ['txn 7001 1199 1,'], 'Z9', 'A,n');
  const list = ['Z1', 'Z1 Z2', 'A', 'Z0'].reduce((/** @type {string[]} */ known, text) => /** @type {string[]} */ (planTrades([], paper(text, CELLS), known)?.cancelled), []);
  assert.deepEqual(list.map(each => each.replace(/^[\da-f]{12}/, '帳戶')), ['帳戶|txn|7001', '帳戶|trd|8001'], '一個記一次，以前記的留著；沒寫帳戶的不記');
});

test('照報表記成交｜同一個官方編號，價格寫了逗號的那一列沒寫手續費、稅或手續費的幣別：以前會略過、帳上的費用還在，不可以因為讀得懂就清掉。先不收、照實說', () => {
  for (const ids of ['n', 'd', 'x']) {
    for (const next of ['Y2', 'Y4']) leaves('手續費沒寫', `Y${ids}`, `${next},${ids}!`);
    leaves('稅沒寫', `Y${ids}`, `Y6,${ids}!`); leaves('手續費的幣別沒寫', `B7${ids}`, `B,${ids}!`);
    for (const next of ['Y3', 'Y5']) { const [row] = after('明寫的照換', [`Y${ids}`, `${next},${ids}`]); assert.deepEqual([row.commission, row.tax], [Number(CELLS[next].ibCommission), Number(CELLS[next].taxes)]); }
    assert.deepEqual(after('幣別明寫的照換', [`B7${ids}`, `B9,${ids}`]).map(row => [row.commission, row.commissionCurrency]), [[5, undefined]]);
    assert.deepEqual(after('直接寫的照鍵整列換，跟以前一樣', [`Y${ids}`, `Y2${ids}`]).map(row => [row.commission, row.tax]), [[undefined, undefined]]);
  }
  leaves('沒有編號的，內容不一樣就先不收', 'Y', 'Y2,!');
  assert.deepEqual(after('別格沒寫的照整列換，跟直接寫的一樣；以前的記著', ['A5n', 'A,n']).map(row => [row.settlementDate, row.readOld]), [[undefined, { settlementDate: '2026-11-04' }]]);
});

test('照報表記成交｜這次的一列帶著好幾種編號，每一種都拿去跟帳上記著的那一種比；ibExecID 只差最後一段的，是同一筆更正過；帳上的帳戶、代號、編號是以前原樣存的，看不出當時怎麼讀的', () => {
  stops('ibExecID 只差最後一段', 'J1,', 'J2');
  for (const reports of [['J1', 'J2,!'], ['J1,', 'J2,!'], ['J1 J2,!'], ['J2,! J1'], ['J1,! J2,!']]) leaves('ibExecID 只差最後一段', ...reports);
  takes('都是直接寫的，照以前那樣各記一筆', ['exe 00c5.7.01.01 1199 1', 'exe 00c5.7.01.02 1198 1'], 'J1', 'J2');
  leaves('代號的大小寫、前後空白不算，還是同一檔', 'J1', 'J7,!');
  takes('差在中間那一段，是兩筆', ['exe 00c5.7.01.01 1199 1', 'exe 00c5.7.02.01 1198 1,'], 'J1', 'J3,');
  leaves('ibExecID 只差最後一段，連代號都更正過', 'J1', 'J4,!'); stops('ibExecID 只差最後一段，連代號都更正過', 'J1,', 'J4'); takes('少一段的是別筆', ['exe 00c5.7.01.01 1199 1', 'exe 00c5.7.01 1198 1,'], 'J1', 'J8,');
  takes('別種編號沒有這個規則', ['txn 7.01 1199 1', 'txn 7.02 1198 1,'], 'K1', 'K2,');
  leaves('排在第二的編號一樣，連日期都更正過', 'Ad', 'A8,nd!');
  stops('排在第二的編號一樣，直接寫、改了日期', 'A,d', 'A8nd');
  leaves('帳上那一筆這次多帶了一種編號，跟多收的那一筆一樣', 'An', 'And I,d!');
  leaves('帳上同一筆有兩份（以前換過編號種類）：帶著兩種編號的一列，只算列出了一份', 'An', 'Ad', 'And B3,x!');
  leaves('帳戶是編號寫法，排在第二的編號一樣', '[P]', 'A3,nd!');
  takes('帳戶是編號寫法、應收付更正過、沒有一樣的編號：分不出來，照收（守不到，FIN-269）', ['trd 8001 1199 1', 'txn 7001 1198 1,'], '[P]', 'A3,n');
  leaves('代號是編號寫法，應收付更正過', '[Q]', 'A3,n!'); for (const was of ['[Q3n]', '[Q4n]']) leaves('代號是編號寫法，換出來是小寫、或前面多一格，還是同一檔', was, 'A,d!');
  // 代號的字面就像編號寫法：帳上的照換好的比，這次的照字面記，兩邊看起來不一樣，還是同一個地方
  leaves('沒有編號，應收付更正過', '[Q]', 'V3,!');
  leaves('同一種編號、號碼不同，可是這次在那裡還列了一筆沒有編號的', '[Qn]', 'Qn V3,', 'V3 W3,n!');
  leaves('同一份裡兩列一模一樣', '[Qd]', 'Qd Q,n!');
  leaves('編號是編號寫法', '[Rd]', 'A8,nd!');
  leaves('排在第二的編號，字面跟帳上的一樣：看不出是不是同一個，不能當成列出來了', '[Rd]', 'Rn A3,!');
  // 鍵的字面就像編號寫法：帳上那一筆說不定是別的成交，這次照鍵換掉，換上來的說不定是另一筆多收的
  stops('換上來的是帳上多收的那一筆', '[Nn]', 'Nn B3,d', 'B4nd');
  stops('換上來的說不定是帳上多收的那一筆，應收付更正過', '[Nn]', 'Nn B3,d', 'B6n');
  stops('換上來的說不定是帳上多收的那一筆，更正過以後只差手續費', '[Nn]', 'Nn B3,d', 'B8n'); stops('同一個編號列了兩次，換上來的是後面那一列', '[Nn]', 'Nn B3,d', 'Nn B6n');
  takes('換上來的是同一天的另一筆，多收的那一筆也列出來了', ['txn 1&#50;34 1180 1', 'trd 8002 1190 1,'], '[Nn]', 'Nn B3,d', 'B6n B3,d');
  takes('內容一模一樣，沒有換', ['txn 1&#50;34 1199 1', 'trd 8002 1190 1,'], '[Nn]', 'Nn B3,d', 'Nn');
  assert.deepEqual(after('內容一模一樣，這次多寫了一種編號', ['[Nn]', 'N,nd']).map(row => row.otherIds), [['trd|8014']], '內容一模一樣，就是它：這次多寫的編號照記');
  takes('多收的那一筆，讀的時候就分清楚了，編號真的是那幾個字：跟換好才一樣的是兩筆', ['txn 1&#50;34 1199 1,', 'txn 1234 1199 1'], 'N,n', 'Zn');
  const literal = ['Q2,', 'Q2, Q'].reduce((rows, text) => take(rows, paper(text, CELLS)), /** @type {any[]} */ ([]));
  sync('帳上有以前存的、代號就像編號寫法：同一個指紋的，多收的不加', literal, 'Q Q2 Q2,!');
  assert.deepEqual(lines(sync('同一個指紋的，以前也會加的照加', literal, 'Q2 Q Q5')), ['沒有編號 1199 1', '沒有編號 1199 2', '沒有編號 1199 5']);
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
  // 確認過的就是平常的一筆：後來另一筆換了別種編號，照以前那樣收成兩筆
  takes('同一個編號，直接寫過、又寫了逗號；另一筆是別種編號', ['txn 7001 1199 1', 'trd 8002 1199 5'], 'An', 'A,n', 'Bd');
});

test('照報表記成交｜照多收的那一列更正過、又改回去：以前的程式停在更正前，剛好是對的。帳上記著更正前的內容，才認得出來；多收的先不收，直接寫的停下，不可以悄悄按數量抵掉', () => {
  // A2 只有手續費不一樣，A7 連應收付，A8 換了日期，A5 多了交割日，A4 沒寫手續費；B、U 是同一個指紋的另一筆
  for (const fixed of ['A2', 'A5', 'A7', 'A8', 'A9']) {
    for (const first of [`B ${fixed},n`, `${fixed},n B`, `${fixed},n`]) { stops('改回去的那一次沒有編號', 'An', first, 'A'); leaves('改回去的那一次沒有編號，又是多收的', 'An', first, 'A,!'); stops('手續費這次沒寫，看不出是哪一版', 'An', first, 'A4'); }
    stops('改回去的那一次換了一種編號', 'An', `${fixed},n`, 'Ad'); leaves('改回去的那一次換了一種編號，又是多收的', 'An', `${fixed},n`, 'A,d!');
    stops('排在第二的編號一樣', 'And', `${fixed},nd`, 'Ad'); stops('更正過兩次', 'An', `${fixed},n`, 'A3,n', 'A'); stops('另一筆也列出來了', 'An', `B ${fixed},n`, 'B A');
    for (const both of [`${fixed} A,!`, `A,! ${fixed}`]) leaves('跟更正過的內容一模一樣的那一列沒有編號：說不定是另一筆，不能證明它沒有改回去', 'An', `${fixed},n`, both);
    takes('用自己的編號改回去', ['txn 7001 1199 1'], 'An', `${fixed},n`, 'An'); takes('用自己的編號改回去，又是多收的', ['txn 7001 1199 1'], 'An', `${fixed},n`, 'A,n');
  }
  for (const next of ['T2n A', 'A T2n']) { stops('跟更正過的內容一模一樣的那一列有自己的編號，是另一筆', 'An', 'A2,n', next); stops('那一筆帳上也有', 'An T2n', 'A2,n T2n', next); }
  for (const next of ['A2 A', 'A A2']) assert.equal(takes('更正過的那一筆也列出來了，另一列就是另一筆', ['txn 7001 1199 2', '沒有編號 1199 1', '沒有編號 1199 2'], 'An', 'A2,n', next).length, 3);
  stops('名稱這次沒寫，看不出是哪一版', 'An', 'A1,n', 'T1'); stops('兩筆更正成一模一樣，這次只列出一筆：另一筆說不定改回去了', 'An Tn', 'A2,n T2,n', 'A2 A'); stops('兩筆更正的是不同的格子，各跟各的更正前比', 'An Tn', 'A2,n T5,n', 'T6');
  // 只比換過的那幾格：改回去的那一次，別的格子說不定也更正了。T5 換的是交割日，這一列沒寫交割日、手續費是另外的
  stops('只比換過的那幾格', 'An', 'A5,n', 'B'); stops('兩筆換的格子不一樣，各比各的那幾格', 'An Tn', 'A2,n T5,n', 'B');
  stops('兩筆的編號種類不一樣，各比各的那一種', 'An Td', 'A2,n T2,d', 'Tn'); stops('同一份裡有的寫了手續費、有的沒寫，各比各有寫的', 'An', 'A2,n', 'U A4');
  assert.equal(take(after('帳戶', ['An', 'A2,n']).map(row => ({ ...row, sourceAccountId: undefined })), paper('A', CELLS)), null, '帳上那一筆沒有另外記帳戶，看鍵裡面的');
  // 手續費寫 `1,777` 的，以前讀成沒有：更正前記的是哪一種，就照那一種比
  for (const first of ['[Ln]', 'L2n']) stops('手續費兩種讀法，有一種跟更正前的一樣', first, 'L3,n', 'L'); for (const first of ['[Lnd]', 'L2nd']) stops('手續費兩種讀法，有一種跟更正前的一樣；換了一種編號', first, 'L3,nd', 'Ld');
  takes('內容不是更正前的', ['txn 7001 1199 2', '沒有編號 1199 1777'], 'An', 'A2,n', 'L'); takes('內容不是更正前的', ['txn 7001 1199 2', '沒有編號 1199 7'], 'An', 'A2,n', 'U'); takes('同一種編號、號碼不同，是另一筆', ['txn 7001 1199 2', 'txn 7020 1199 1'], 'An', 'A2,n', 'Tn');
  takes('排在第二的編號一樣，內容不是更正前的：照以前那樣各記一筆', ['txn 7001 1199 2', 'trd 8001 1190 1'], 'And', 'A2,nd', 'A9d'); takes('排在第二的編號一樣，內容是更正後的', ['txn 7001 1199 2', 'trd 8001 1199 2'], 'And', 'A2,nd', 'A2d');
  takes('別的帳戶也照多收的那一列更正過：這裡列出來的不是它', ['txn 7001 1199 2', 'txn 7006 1199 2', '沒有編號 1199 1', '沒有編號 1199 2'], 'Fn', 'F2,n', 'An', 'A2,n', 'A2 A');
  takes('它照另一種編號列出來了，另一列就是另一筆', ['txn 7001 1199 2', 'trd 8001 1199 2', '沒有編號 1199 1'], 'And', 'A2,nd', 'A2d A');
  // 內容跟更正前的一樣，可是照編號是帳上別的那一筆
  takes('照它自己的編號又列出來一次', ['txn 7001 1199 2', 'trd 8020 1199 1'], 'An Td', 'A2,n Td', 'Td'); takes('照它排在第二的編號列出來，跟以前一樣各記一筆', ['txn 7001 1199 2', 'exe 9020 1199 1', 'trd 8020 1199 1'], 'An Tx', 'A2,n Tx', 'Tdx');
  takes('自己的編號是別的那一筆，排在第二的才是它的：照自己的編號換，跟以前一樣', ['txn 7001 1199 2', 'txn 7009 1199 1'], 'And I4', 'A2,nd I4', 'I2');
  takes('更正那一次以前就收得進來，跟以前一樣', ['txn 7001 1199 2', '沒有編號 1199 1'], 'An', 'A2n', 'A'); takes('多收的更正以後，直接寫的來確認過', ['txn 7001 1199 2', '沒有編號 1199 1'], 'An', 'A2,n', 'A2n', 'A');
  const old = (/** @type {string[]} */ ...reports) => after('更正前的內容', reports).map(row => row.readOld);
  assert.deepEqual([old('An', 'A2,n'), old('An', 'A7,n'), old('An', 'A5,n'), old('An', 'A2,n', 'A3,n'), old('An', 'A2,n', 'A2,n')], [[{ commission: 1 }], [{ commission: 1, netSettlement: 1199 }], [{ settlementDate: null }], [{ netSettlement: 1199 }], [{ commission: 1 }]]);
  for (const reports of [['An', 'A2n'], ['An', 'A2,n', 'A2n'], ['An', 'A2,n', 'A,n'], ['A,n'], ['A,n', 'A2,n'], ['An', 'A,n']]) assert.deepEqual(old(...reports), [undefined], `${reports.join(' ｜ ')}：跟以前會有的一樣、或以前沒有那一筆，不用記`);
});

test('照報表記成交｜更正前的內容，每一格都要記得住：只有一格更正過、又改回去，也認得出來；沒有編號的，以前會加的是另一筆時，每一格不一樣的都記在加的那一筆上', () => {
  // 每一格換成別的，名字是帳上那一格叫什麼
  const OTHER = { name: { description: '別名' }, settlementDate: { settleDateTarget: '20261105' }, grossAmount: { tradeMoney: '1201' }, commission: { ibCommission: '2' }, tax: { taxes: '3' }, currency: { currency: 'GBP' }, market: { listingExchange: 'LSE' }, commissionCurrency: { ibCommissionCurrency: 'GBP' } };
  const KEYED = { ...OTHER, tradeDate: { tradeDate: '20261103' }, symbol: { symbol: 'VT' }, side: { buySell: 'SELL' }, quantity: { quantity: '2' }, price: { tradePrice: '1201' }, netSettlement: { netCash: '1198' } };
  const one = { ...USUAL, transactionID: '7001' }, LATE = { '&': { tradePrice: '1,200' } };
  for (const [cell, change] of Object.entries(KEYED)) {
    const first = /** @type {any[]} */ (take([], [one])), fixed = take(first, [{ ...one, ...change, ...LATE }]), [row] = /** @type {any[]} */ (fixed);
    assert.ok(cell in row.readOld, `${cell}：記著更正前的`);
    const back = { ...row, ...row.readOld }; delete back.readOld;
    for (const each of Object.keys(back)) if (back[each] === null) delete back[each];
    assert.deepEqual(back, first[0], `${cell}：照記著的換回去，每一格都是更正前的`);
    assert.equal(validateImportItem('securityTrades', row).errors.length, 0, `${cell}：這樣記，存得進去`);
    assert.equal(take(/** @type {any[]} */ (fixed), [USUAL]), null, `${cell}：改回去的那一列沒有編號，停下`);
    assert.equal(take(/** @type {any[]} */ (fixed), [{ ...USUAL, ...change }])?.length, 2, `${cell}：跟更正過的一樣，不是改回去，照以前記成另一筆`);
    const torn = /** @type {any[]} */ (take([], [one, { ...one, ...change, ...LATE }]));
    assert.deepEqual([told, torn.length, torn[0][cell]], [1, 1, first[0][cell]], `${cell}：同一份裡同一個編號寫了兩種內容，只差這一格也看得出來，多收的先不收`);
  }
  // 帳上那一筆的手續費以前讀成沒有。這次都直接寫、別筆排在前面：以前拿別筆去抵它、加後面那一列
  const fee = { ...USUAL, ibCommission: '1777', '&': { ibCommission: '1,777' } }, plain = { ...USUAL, ibCommission: '1777' };
  for (const [cell, change] of Object.entries(OTHER)) {
    const other = { ...USUAL, ...change }, own = /** @type {any[]} */ (take(/** @type {any[]} */ (take([], [fee])), [other, plain])), was = before(before([], [fee]), [other, plain]), cells = Object.keys(OTHER);
    const look = (/** @type {any[]} */ rows) => rows.map(row => ({ ...row, ...row.readOld })).map(row => cells.map(each => row[each] ?? null));
    assert.deepEqual(look(own), look(was), `${cell}：照記著的換回去，就是以前會有的`);
    assert.deepEqual(own.map(row => validateImportItem('securityTrades', row).errors), [[], []], `${cell}：這樣記，存得進去`);
    assert.deepEqual(look(/** @type {any[]} */ (take(/** @type {any[]} */ (take([], [USUAL])), [other, USUAL]))), look(before(before([], [USUAL]), [other, USUAL])), `${cell}：每一格以前都讀得對的，加的就是以前會加的那一筆`);
  }
});

test('照報表記成交｜以前也收得進來、只是有一格讀成別的（手續費寫 `1,777` 讀成沒有）：帳上存現在讀的，下次照以前讀的去認。不會同一筆多一份、另一筆不見', () => {
  // 三種都一樣：以前存的、現在存的、多收過才確認的，再跟另一筆指紋一樣的一起來。左邊是這一筆，右邊是帳上印出來的手續費
  for (const [who, fee, then] of [['L', '1777', '－'], ['M', '3', '3'], ['O', '4', '4']]) for (const next of [`B ${who}`, `${who} B`]) {
    takes('帳上那一筆是以前存的', [`沒有編號 1199 ${then}`, '沒有編號 1199 5'], `[${who}]`, next);
    takes('帳上那一筆是現在存的', [`沒有編號 1199 ${fee}`, '沒有編號 1199 5'], who, next);
    takes('先多收、後來確認的', [`沒有編號 1199 ${fee}`, '沒有編號 1199 5'], `${who},`, who, next);
    takes('跟多收的另一筆一起確認的', [`沒有編號 1199 ${fee}`, '沒有編號 1199 1', '沒有編號 1199 5'], 'A,', `A ${who}`, `A ${next}`);
  }
  for (const [who, old] of /** @type {[string, object | undefined][]} */ ([['L', { commission: null }], ['M', { name: '合成&#67;' }], ['O', { settlementDate: null }], ['L2', undefined]])) for (const reports of [[who], [`${who},`, who], ['A,', `${who} A`]]) {
    const rows = after('帳上記著以前讀成什麼', reports);
    assert.deepEqual(rows.filter(row => row.commission !== 1).map(row => [row.readOld, 'readOld' in row]), [[old, Boolean(old)]], reports.join(' ｜ '));
  }
  assert.ok(!('readOld' in after('有官方編號的照鍵換，不用記', ['Ln'])[0]) && !('readOld' in after('還是多收的，以前沒有那一筆', ['L,'])[0]));
  takes('跟以前一樣，按數量抵：這次直接寫了，帳上那一筆還是以前存的', ['沒有編號 1199 －', '沒有編號 1199 1777'], '[L]', 'B L2');
  leaves('帳上那一筆讀成沒有，說不定就是這次多收的那一筆', '[L]', 'L T,!');
  // 換了寫法（這次直接寫 `1777`），又來一筆沒寫手續費的：照以前讀的會認成後面這一筆，兩筆的費用都記成 1,777
  for (const next of ['L2 A4', 'A4 L2']) takes('換了寫法', ['沒有編號 1199 1777', '沒有編號 1199 －'], 'L', next, next);
  stops('說不出該加哪一筆，又沒有多收的可以先不收', 'L B', 'U L2 A4');
  // 兩筆都直接寫、另一筆排在前面：以前拿前面那一筆去抵帳上的，加的是後面那一筆。現在加認得出來的那一筆，以前會加的記在它身上；怎麼再送都不變
  const fees = (/** @type {string[]} */ ...reports) => after('以前的內容', reports).map(row => [row.commission, row.readOld?.commission]);
  for (const again of [[], ['B L2'], ['L2 B'], ['L B'], ['B L', 'L2 B']]) assert.deepEqual(fees('L', 'B L2', ...again), [[1777, null], [5, 1777]], again.join(' ｜ '));
  for (const again of [[], ['L2 L2'], ['L L2'], ['L2 L']]) assert.deepEqual(fees('L', 'L2 L2', ...again), [[1777, null], [1777, undefined]], again.join(' ｜ '));
  assert.deepEqual(fees('L', 'L2 B L'), [[1777, null], [5, undefined], [1777, undefined]], '同一筆兩種寫法、又有另一筆：以前加的是直接寫的那一筆和另一筆，各記各的');
  assert.deepEqual([fees('L', 'L2 B'), fees('L', 'A4 L2'), fees('L,', 'B L2')], [[[1777, null], [5, undefined]], [[1777, undefined], [undefined, undefined]], [[1777, undefined], [5, undefined]]], '跟以前會有的剛好一樣，就不用記');
  takes('之後換成有編號的，以前也多一份，多的是另一筆（FIN-269）', ['沒有編號 1199 1777', '沒有編號 1199 5', 'txn 7002 1199 5'], 'L', 'B L2', 'Bn');
});

test('照報表記成交｜兩個帳戶、號碼剛好一樣：以前就收得進來的照收，不因為同一份裡有別檔多收的就停下；帳上以前存的那一筆，跟這次多收的認不出是不是同一個帳戶，多收的先不收', () => {
  takes('兩筆都是直接寫的', ['txn 7001 1199 1', 'txn 7001 700 1', 'txn 7005 1199 1,'], 'An', 'An E,n S');
  takes('同一份裡的兩個帳戶，分得清', ['txn 7001 1199 1', 'txn 7001 700 1,'], 'An S,');
  takes('多收的那一筆，帳戶讀得清楚', ['txn 7001 1199 1', 'txn 7001 700 1,'], 'S,', 'An');
  takes('兩筆都是多收的，帳戶都讀得清楚', ['txn 7001 1199 1,', 'txn 7001 700 1,'], 'A,n', 'S,');
  takes('帳上那一筆，這次的報表用自己的帳戶列出來了', ['txn 7001 1199 1', 'txn 7001 700 1,'], 'An', 'An S,');
  leaves('帳上是以前存的', 'An', 'S,!');
  leaves('帳上是以前存的，沒有編號、內容一樣', 'A', 'F,!');
  // 更早存的，連帳戶的指紋都沒有
  for (const none of [undefined, '']) for (const [was, now] of [['A', 'A,n'], ['An', 'A,'], ['Ad', 'A3,nd']]) {
    take(before([], paper(was, CELLS)).map(row => ({ ...row, sourceAccountId: none })), paper(now, CELLS)); assert.equal(told, 1, `帳上那一筆的帳戶是 ${none ?? '沒寫'}：${was} ｜ ${now} 先不收`);
  }
  for (const none of [undefined, '']) {
    const [row] = before([], paper('A', CELLS)), old = [{ ...row, sourceAccountId: none, sourceAccountLabel: none }];
    assert.deepEqual([take(old, paper('A,', CELLS)), told], [old, 0], '帳上那一筆沒有另外記帳戶，鍵裡面有：同一筆再列一次，照常認得');
    const [keyed] = before([], paper('An', CELLS)); take([{ ...keyed, sourceRef: 'ib|txn|7001', sourceAccountId: none, sourceAccountLabel: none }], paper('A3,d', CELLS));
    assert.equal(told, 1, '哪裡都沒有帳戶的，說不定就是這個帳戶的：先不收');
    const both = take([{ ...keyed, sourceRef: 'ib|txn|7001', sourceAccountId: none, sourceAccountLabel: none }], paper('B3,n', CELLS));
    assert.deepEqual([both?.length, told], [2, 0], '哪裡都沒有帳戶的，編號還是看得出來：同一種編號、號碼不同，是兩筆');
  }
  const [apart] = before([], paper('An', CELLS)); take([{ ...apart, sourceRef: 'ib|txn|7001' }], paper('A,n X4', CELLS));
  assert.equal(told, 0, '鍵裡沒有帳戶、另外記著的，就是那個帳戶的：同一筆原樣再列一次，那一天有取消列也沒有動到它');
  takes('同一份裡的兩個帳戶，沒有編號、內容一樣', ['沒有編號 1199 1', '沒有編號 1199 1,'], 'A F,');
});

test('照報表記成交｜報表再大也是一次走完：一萬六千列一模一樣、編號種類混著，帳上也有一樣多，不多燒 CPU', () => {
  const rows = (/** @type {string} */ mark) => Array.from({ length: 16_000 }, (_, n) => ({ ...USUAL, [n % 2 ? 'transactionID' : 'tradeID']: `${mark}${n}` }));
  const booked = take([], rows('a')); assert.equal(booked?.length, 16_000);
  // 這個大小燒 0.7 秒；「叫同一個名字的存成一串、逐一比過去」的寫法燒 35 秒。純計算，沒有等待
  /** @type {any} */ let next; const ms = cpuMs(() => { next = planTrades(/** @type {any[]} */ (booked), [...rows('a'), ...rows('b'), { ...USUAL, tradeDate: '20261103', '&': { tradePrice: '1,200' } }]); });
  assert.deepEqual([next?.official.length, next?.added.length], [32_000, 1]);
  assert.ok(ms < 4_000, `燒了 ${Math.round(ms)} 毫秒`);
  // 先不收的要一批一批拿掉：八千筆這次少了手續費，不收它們以後，另外八千筆換了編號種類的才變得分不清。燒 0.7 秒；一次只拿掉一列，要重算一萬六千次
  const some = (/** @type {string} */ id, /** @type {(n: number) => object} */ more) => Array.from({ length: 8_000 }, (_, n) => ({ ...USUAL, [id]: `c${n}`, ...more(n) })), LATE = { '&': { tradePrice: '1,200' } };
  const old = take([], some('transactionID', () => ({}))), again = [...some('transactionID', () => ({ ibCommission: '', ...LATE })), ...some('tradeID', n => ({ netCash: String(1000 + n), ...LATE }))];
  const more = cpuMs(() => { next = planTrades(/** @type {any[]} */ (old), again); });
  assert.deepEqual([next?.skipped.unsure, next?.official.length], [16_000, 0]);
  assert.ok(more < 4_000, `燒了 ${Math.round(more)} 毫秒`);
  // 照多收的更正過的八千筆，又來八千列沒有編號的：每一列都看是不是哪一筆改回去了。燒 0.3 秒；一筆一筆比過去，要比六千四百萬次
  const fixed = take(/** @type {any[]} */ (old), some('transactionID', n => ({ ibCommission: String(100 + n), ...LATE })));
  const back = cpuMs(() => { next = planTrades(/** @type {any[]} */ (fixed), some('', n => ({ ibCommission: String(50_000 + n) }))); });
  assert.deepEqual([fixed?.filter(row => row.readOld).length, next?.added.length], [8_000, 8_000]);
  assert.ok(back < 4_000, `燒了 ${Math.round(back)} 毫秒`);
});

test('照報表記成交｜一筆牽動一筆、同一個編號列很多次、每一筆更正的格子都不一樣：要算的份量跟著列數走，不會乘起來，不多燒 CPU', () => {
  const some = (/** @type {number} */ count, /** @type {(n: number) => object} */ more) => Array.from({ length: count }, (_, n) => ({ ...USUAL, ...more(n) })), LATE = { '&': { tradePrice: '1,200' } };
  /** @type {any} */ let plan; const cost = (/** @type {any[] | null} */ rows, /** @type {any[]} */ raws) => cpuMs(() => { plan = planTrades(/** @type {any[]} */ (rows), raws); });
  // 每一筆都更正到前一筆原來的地方，第一筆要去的地方有取消列：先不收第一筆，它留在原地，第二筆才變得分不清……。燒 0.6 秒；一筆一次、從頭算兩千次，要 31 秒
  const id = (/** @type {number} */ n) => ({ [n % 2 ? 'tradeID' : 'transactionID']: `k${n}` }), line = take([], some(2_000, n => ({ symbol: `S${n}`, ...id(n), ...LATE })));
  const chain = cost(line, [{ ...USUAL, symbol: 'S-1', buySell: 'BUY (Ca.)' }, ...some(2_000, n => ({ symbol: `S${n - 1}`, ...id(n), ...LATE })), { ...USUAL, symbol: 'VT', transactionID: '7' }]);
  assert.deepEqual([plan?.skipped.unsure, plan?.official.length], [2_000, 1], '更正的一筆都沒有動，每一筆都說；跟它們無關、直接寫的那一筆照收');
  assert.ok(chain < 5_000, `一筆牽動一筆，燒了 ${Math.round(chain)} 毫秒`);
  // 同一個編號一模一樣列四千次。燒 0.1 秒；每一次的編號都留著、互相比，要 6 秒
  const same = cost([], some(4_000, () => ({ transactionID: '7', tradeID: '8', ibExecID: '9.7.1', ...LATE })));
  assert.equal(plan?.skipped.unsure, 0); assert.ok(same < 2_000, `同一個編號列很多次，燒了 ${Math.round(same)} 毫秒`);
  // 帳上一萬六千筆同一個 tradeID、各有各的 transactionID；這次一萬六千列多收的也是，transactionID 換了：每一列都要找帳上有沒有它。燒 0.7 秒；一筆一筆比過去，要 23 秒
  const share = (/** @type {string} */ mark, more = {}) => some(16_000, n => ({ transactionID: `${mark}${n}`, tradeID: '8', ...more })), many = cost(take([], share('m')), share('n', LATE));
  assert.equal(plan?.skipped.unsure, 16_000); assert.ok(many < 5_000, `很多筆同一個 tradeID，燒了 ${Math.round(many)} 毫秒`);
  // 帳上多收的那一筆沒有列出來；這次一萬六千列多收的沒有編號，一萬六千列直接寫的都說不定是它。燒 1 秒；每一列直接寫的都把多收的整份列一次，要 6.5 秒
  const bare = cost(take([], some(1, () => ({ transactionID: 'old', netCash: '1190', ...LATE }))), [...some(16_000, n => ({ ibCommission: String(100 + n), ...LATE })), ...some(16_000, n => ({ transactionID: `b${n}`, netCash: '1190' }))]);
  assert.deepEqual([plan?.skipped.unsure, plan?.official.length], [16_000, 16_000]); assert.ok(bare < 5_000, `互相分不清的很多列，燒了 ${Math.round(bare)} 毫秒`);
  // 四千筆各更正了不一樣的幾格（十二格的每一種組合），又來四千列沒有編號的。燒 1.1 秒；大樣那幾格也拿來分組，要 27 秒
  const FULL = { settleDateTarget: '20261104', taxes: '1', listingExchange: 'A' };
  const MORE = [['settleDateTarget', '20261105'], ['taxes', '2'], ['listingExchange', 'B'], ['description', '別名'], ['tradeMoney', '1201'], ['currency', 'GBP'], ['ibCommission', '2'], ['ibCommissionCurrency', 'JPY'], ['tradeDate', '20261103'], ['netCash', '1198'], ['buySell', 'SELL'], ['symbol', 'VT']];
  const fixed = take(/** @type {any[]} */ (take([], some(4_096, n => ({ transactionID: `a${n}`, ...FULL })))), some(4_096, n => ({ transactionID: `a${n}`, ...FULL, ...Object.fromEntries(MORE.filter((_, k) => n >> k & 1)), ...LATE })));
  const cells = cost(fixed, some(4_000, n => ({ ...FULL, ibCommission: String(50_000 + n) })));
  assert.equal(plan, null, '沒有更正過手續費的那幾筆，說不定是改回去了'); assert.ok(cells < 5_000, `每一筆更正的格子都不一樣，燒了 ${Math.round(cells)} 毫秒`);
});
