// @ts-check
// 每日洞察引擎（差異引擎，D3）：把「現在的狀態」接上時間維度，回答「自從上次看，投組變了什麼、app 又給了什麼新見解」。
// 設計原則（docs/daily-insights-engine-plan.md）：解讀優先於價格、平靜日不造噪音、報喜也報憂、教育不建議、失敗靜默降級。
//
// ⚠️ **書籤更新時機**：`GET /api/insights` 被讀取＝視為「看過了」，當下更新書籤（insightState）。只有總覽會呼叫它。
// ⚠️ **read-await-write**：先 await 外部資料（CAPE/實質利率，market-data 快取、失敗靜默 null），**外部 IO 都完成之後
//    才 getDb→算→saveDb**（中間不夾外部 IO await；C4a 後 getDb/saveDb 本身是 await，但 LOCAL 下只隔 microtask、
//    不讓出事件圈給別的請求，見 repo.js 檔頭）——避免整包 db 跨外部 IO 被別的寫入覆蓋（同 D1 refreshQuotesIfStale / syncIb r3#1）。
import { getDb, saveDb } from '../repo.js';
import { buildSummary, dateInDays, lastMonthFlow } from '../derive.js';
import { clockWentBackwards } from '../today-record.js';
import { getCape, getRealYield } from './market-data.js';
import { computeSignalTiers, ecyOf } from '../../public/modules/signal-tiers.js';
import { companySymbols } from '../../public/modules/portfolio-companies.js';
import { aimedClasses, allocationClass, classText } from '../../public/modules/accounts-model.js';
import { resolveFxTable } from '../../public/modules/fx-rates.js';   // 書籤記「實際採用」的匯率（丙）
import { reminderLimits, turnedOff } from '../../public/modules/reminder-limits.js';

const TIER_MARKETS = /** @type {const} */ (['us', 'china', 'japan', 'korea', 'taiwan']);
const CALM_PCT_THRESHOLD = 0.3;   // |今日 Δ%| 低於此且無 🆕/✓/跳檔 → 平靜（施工時可調）

/** YYYY-MM-DD 加減天數（UTC 純日算術，DST 安全）。 @param {string} dateStr @param {number} delta @returns {string} */
function addDaysStr(dateStr, delta) {
  const d = new Date(dateStr + 'T00:00:00Z');
  d.setUTCDate(d.getUTCDate() + delta);
  return d.toISOString().slice(0, 10);
}

/** 排序後的日線列裡，找 date ≤ target 中最接近的一列（沒有回 null）。 @param {any[]} rows @param {string} target */
function closestOnOrBefore(rows, target) {
  let best = null;
  for (const r of rows) { if (r.date <= target) best = r; else break; }   // rows 升冪
  return best;
}

/**
 * 固定窗 Δ（今天／本週），從日線集合算。舊資料沒日線就找「最接近的既有日」比；資料不足就不顯示該窗（不硬算）。
 * @param {any[]} daily @returns {{today: any|null, week: any|null}}
 */
function computeWindows(daily) {
  const rows = (daily || [])
    .filter(d => d && typeof d.date === 'string' && Number.isFinite(d.netWorth))   // Number.isFinite：擋 NaN/Infinity 混進來算出假 Δ（D3 自審）
    .sort((a, b) => a.date.localeCompare(b.date));
  if (rows.length < 2) return { today: null, week: null };
  const latest = rows[rows.length - 1];
  // 用 **abs(基期)** 當分母（D3 自審#4）：淨值為負時（如融資淨值轉負）若用帶號基期，-1000→-500（變好 +500）會算成 -50%，
  // 方向與事實相反。基期 0 → 回 null（無限%，由呼叫端/平靜判定另外處理 delta）。
  const pctOf = (from) => (from && from.netWorth) ? (latest.netWorth - from.netWorth) / Math.abs(from.netWorth) * 100 : null;
  const win = (from) => (from && from.date !== latest.date)
    ? { fromDate: from.date, toDate: latest.date, delta: latest.netWorth - from.netWorth, pct: pctOf(from) }
    : null;
  const today = win(rows[rows.length - 2]);                              // 最近一個既有日（昨天或更早）
  const week = win(closestOnOrBefore(rows, addDaysStr(latest.date, -7))); // 約 7 天前的既有日
  return { today, week };
}

/** 個股上限一家公司一把鑰匙（stockExposureByCompany 的 id），以前照手上的代號記（TSM、GOOG）：換成那家公司的那一把再比，不然還超過上限的那一則會寫「已解除」。本來就是那一把的不變，所以每次都過。 @param {any} r */
const byCompany = (r) => {
  const stock = /^conc-stock-(.+)$/.exec(String(r.key))?.[1];
  return stock ? { ...r, key: `conc-stock-${companySymbols({ symbol: stock })[0]}` } : r;
};

/** 「偏離目標」那幾則的名字，是照哪一版的分法寫的。書籤存著它：跟這裡不一樣，就是分法換過以前存的，要先過 asNow() 再比。分法再換就加一，換法補進 asNow()。 */
const CLASS_RULE = 1;

/**
 * 分法換過以前存的書籤：「偏離目標」的鑰匙是類別的名字，補上現在的名字再比。不補的話，只是換了名字、還在提醒的那一則，更新後第一次打開會寫「已解除」，新名字又標「新」。
 * 只有那一次才補。平常照名字比：他自己加目標、拿掉目標、改帳戶上的字，舊的那一列不見了就是解除了，新的那一列就是新的。書籤只記有提醒的那幾類，每次都猜是不是同一筆錢，會猜錯（#872 第二輪複審）。
 * 沒有 classRule 的是 #872 以前存的：帳戶上打什麼字就叫什麼，沒填類別的拿種類的英文（cash；#871 以前）。書籤寫比目標多的，看以前叫那個名字的帳戶現在算在哪幾類，正在提醒的那幾類都算看過了；
 * 有這種的，舊名字就不算解除。帳戶只看算進資產、還有錢的（lib/derive.js computeAssets 的 accounts）：錢花光的、變成負債的，是真的沒有了（#871 第三輪複審）。
 * 比目標少的照名字比：那一類有設目標，目標還在，名字就還在；也可能是替英文類別訂過的目標，那一列沒有帳戶（#871 第一輪複審與掃描）。
 * 分不出來的：自己打的字剛好是種類的英文、同一種類又有沒填類別的帳戶，都算看過了；種類和類別都沒有的，#871 以前算「其他」，跟真的「其他」一樣，不補。
 * @param {any[]} seen 書籤裡的 @param {Map<string, any>} now 現在的提醒，照鑰匙查 @param {import('../types.js').Db['assetTargets']} targets @param {{ class: any, type: any }[]} accounts
 */
function asNow(seen, now, targets, accounts) {
  const aimed = aimedClasses(targets);
  return seen.flatMap(r => {
    const name = /^alloc-drift-(.+)$/.exec(String(r.key))?.[1], over = String(r.title).startsWith(`${name} 偏離目標 +`);
    const moved = (over ? accounts : []).filter(x => classText(x.class || x.type || '', x.type) === name).map(x => ({ ...r, key: `alloc-drift-${allocationClass(x, aimed)}` })).filter(each => now.has(each.key));
    return moved.length && !now.has(r.key) ? moved : [r, ...moved];
  });
}

/** 把一條提醒壓成書籤要存的輕量快照（key＋顯示所需最小欄位＋until）。 @param {any} r */
const snapshot = (r) => ({ key: String(r.key || ''), title: String(r.title || ''), module: String(r.module || ''), level: String(r.level || ''), until: r.until ? String(r.until) : null });

/**
 * 不見了的那一則，可不可以寫「已解除」：他處理好了，或數字自己回到範圍內（匯率、佔比）。日期過了就會自己不見的（卡費、續費、換月），他可能什麼都沒做，不可以寫。
 * 沒有 until 這一格的是以前存的書籤：分不出是哪一種，也不寫。
 * 達成目標是好消息：不見了是又跌回去、或他改了目標，也不是處理好了。
 * cashflow-negative（後面沒有月份的）是以前存的：那時候看的是還沒過完的那個月，現在不看了才不見的。
 * @param {any} r @param {string} today @param {string[]} unsure 現在看不出來好了沒的那幾類，或那一則的 key
 */
const settled = (r, today, unsure) => !['goal-reached', 'cashflow-negative'].includes(r.key) && (r.until === null || (typeof r.until === 'string' && r.until >= today)) && !unsure.includes(r.module) && !unsure.includes(r.key);

/**
 * 取得洞察並更新書籤（GET /api/insights 服務層）。
 * @param {{fetchImpl?: typeof fetch, now?: Date}} [opts] fetchImpl＝注入報價來源（測試）；now＝本次讀取時間（測試可固定）
 * @returns {Promise<any>}
 */
export async function getInsights(opts = {}) {
  const { fetchImpl, now } = opts;
  const nowIso = (now || new Date()).toISOString();

  // 1) await 之前：只抓外部估值資料（CAPE／實質利率），算 ECY。失敗靜默降級成 null（原則5，不擋、不吵）。
  let ecy = null;
  try {
    const [cape, ry] = await Promise.all([getCape({ fetchImpl }), getRealYield({ fetchImpl })]);
    ecy = ecyOf(cape?.value, ry?.value);
  } catch { /* 失敗靜默降級：ecy 維持初始 null（原則5） */ }

  // 2) 外部 IO 都完成之後才取整包 db（避免跨外部 IO 覆蓋）；之後到 saveDb 為止不夾外部 IO await。
  const db = await getDb();
  const summary = buildSummary(db);
  const settings = db.settings || {};
  const tiers = computeSignalTiers({ signals: settings.signals || {}, ecy });
  const curReminders = (summary.reminders || []).map(snapshot);
  const curByKey = new Map(curReminders.map(r => [r.key, r]));
  const netWorth = summary.netWorth;
  const pfValue = summary.ib?.totalValue || 0;

  // 3) 讀書籤——**有效書籤需同時有 lastSeenAt(字串)＋reminders(陣列)**（D3 自審#2/#5）：
  //    只用 Object.keys 長度判會把「還原壞備份/手改 store」留下的殘缺書籤（有 tiers 卻缺 reminders 陣列）當成
  //    非首次，prevReminders 落空 → 把當下每一條提醒都謊報成 🆕（洪水）。缺任一＝退回首次執行（全當持續中、安全）。
  const bm = (db.insightState && typeof db.insightState.lastSeenAt === 'string' && Array.isArray(db.insightState.reminders)) ? db.insightState : null;
  const firstRun = !bm;
  const seen = (bm?.reminders ?? []).map(byCompany), prevReminders = bm?.classRule === CLASS_RULE ? seen : asNow(seen, curByKey, db.assetTargets, summary.allocation.accounts);
  const prevByKey = new Map(prevReminders.map((/** @type {any} */ r) => [r.key, r]));

  // 🆕 新出現 / ✓ 已解除 / 持續中（首次執行全當持續中、不標 🆕，避免假新鮮感洪水，見計畫§六）
  const newReminders = firstRun ? [] : curReminders.filter(r => !prevByKey.has(r.key));
  const today = dateInDays(0), fx = resolveFxTable(settings), limits = reminderLimits(settings);
  /** @type {string[]} */
  const unsure = [];
  if (curByKey.has('ib-underwater') || !(netWorth > 0)) unsure.push('投資');   // 借款超過持股市值、或淨資產不是正的：槓桿或佔比算不出來，不見了是更糟，不是好了
  if (fx.sources.USD !== 'live') unsure.push('匯率');                          // 沒有抓到的匯率：到了換匯區間沒有，算不出來
  if (clockWentBackwards(db, today)) unsure.push('訂閱');                      // 帳本記著比今天還晚的日子（電腦日期跑到前面過）：續費日可能是那時候被推走的
  const flow = lastMonthFlow(db);
  if (flow.waiting) unsure.push(`cashflow-negative-${flow.month}`);            // 那個月的對帳單現在沒有（補匯了別的月份才看得出平常有匯，或整批刪掉了）：提醒先收起來，不是好了
  if (!summary.allocation.comparable) unsure.push('資產配置');               // 沒設目標、或還沒有資產：沒有東西可以比，說不出差多少回來了沒
  // 比上次看的時候還早（時間往回調過），或今天比上次看的那天還早（飛到西邊的時區）：是還沒到時候才不見的，這一次一則都不寫
  const back = nowIso < (bm?.lastSeenAt || '') || today < (bm?.day || '');
  const clearedReminders = firstRun || back ? [] : prevReminders.filter((/** @type {any} */ r) => !curByKey.has(r.key) && !turnedOff(String(r.key), limits) && settled(r, today, unsure));
  const ongoingReminders = firstRun ? curReminders : curReminders.filter(r => prevByKey.has(r.key));

  // 跳檔（估值檔位變動）：兩邊都有值且不同才算——null↔值（資料剛填/剛清）不當跳檔（免假訊號）
  const tierChanges = [];
  if (!firstRun && bm?.tiers) {
    for (const m of TIER_MARKETS) {
      const before = bm.tiers[m], after = tiers[m];
      if (before != null && after != null && before !== after) tierChanges.push({ market: m, from: before, to: after });
    }
  }

  // 自上次 Δ（有書籤才算；首次不顯示，只顯示固定窗）。⚠️ 提醒差異與金額差異**分開驗**（Codex r14#3）：
  // 殘缺書籤可能有 reminders 卻缺 netWorth/pfValue——那時把上次值當 0 會謊報「自上次 +全部淨值」。
  // 只有上次值是 finite number 才算該項差額，否則該項回 null（null＝沒得比，不是 0）。
  const sinceLast = firstRun ? null : {
    netWorth: (typeof bm.netWorth === 'number' && Number.isFinite(bm.netWorth)) ? netWorth - bm.netWorth : null,
    pfValue: (typeof bm.pfValue === 'number' && Number.isFinite(bm.pfValue)) ? pfValue - bm.pfValue : null,
  };

  // 固定窗 Δ（今天／本週）
  const windows = computeWindows(db.dailyValues || []);

  // 平靜判定：無 🆕、無 ✓、無跳檔、且今日沒有「大變動」。**大變動**＝pct 超門檻，或 pct 算不出（基期 0）
  // 但確實有變動（delta≠0）——從 0 起跳是無限%，不可當平靜（D3 自審#3）。沒有今日窗（資料不足）＝不算大變動。
  const todayPct = windows.today?.pct;
  const todayDelta = windows.today?.delta;
  const bigMove = (todayPct != null && Math.abs(todayPct) >= CALM_PCT_THRESHOLD)
    || (todayPct == null && todayDelta != null && todayDelta !== 0);
  const calm = !newReminders.length && !clearedReminders.length && !tierChanges.length && !bigMove;

  // 4) 更新書籤（讀取＝看過了）：roll lastSeenAt→prevSeenAt，存目前快照。同一次寫檔（讀寫之間無外部 IO，db 未過期）。
  const prevSeenAt = bm?.lastSeenAt || null;
  db.insightState = {
    lastSeenAt: nowIso, prevSeenAt, day: today,
    netWorth, pfValue,
    reminders: curReminders, classRule: CLASS_RULE,
    tiers,
    usdTwd: fx.rates.USD,   // 上次看時實際採用的美元匯率（沒抓到＝預設值，不是 null；丙）
  };
  await saveDb(db);

  return {
    firstRun,
    seenAt: nowIso,
    prevSeenAt,
    netWorth, pfValue,
    sinceLast,
    windows,
    tiers, ecy,
    reminders: { new: newReminders, cleared: clearedReminders, ongoing: ongoingReminders, all: curReminders },
    tierChanges,
    calm,
  };
}
