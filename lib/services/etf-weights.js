// @ts-check
// ETF 國家比重的自動更新：查 SEC 有沒有新的基金申報，有就抓下來算，通過檢查才換。怎麼算在 lib/etf-weights.js。
//
// 為什麼在背景做：第一次與每季有新申報時要抓二十幾 MB，開 App 等不了那麼久；結果下次打開畫面就看得到。
// 為什麼雲端不跑：背景工作沒有「這是誰的資料」可以寫回去，每個帳號各抓一份也太浪費；雲端版照用內建表。

import { getDb, updateEtfWeights } from '../repo.js';
import { isHosted } from '../hosted.js';
import { NEEDED, SOURCES, TARGETS, applyFilings, decideBlocked, parseFiling } from '../etf-weights.js';
import { fetchSecDocument } from './stock-fundamentals.js';

const DAY = 24 * 60 * 60 * 1000;
export const CHECK_EVERY_MS = 7 * DAY;
/** 沒查成功的話隔多久再試：同一天重開好幾次 App，不要每次都去打擾 SEC。 */
export const RETRY_AFTER_MS = DAY;
const BUDGET_MS = 5 * 60 * 1000;
const FILE_TIMEOUT_MS = 60 * 1000;

/** @typedef {import('../etf-weights.js').SourceTicker} SourceTicker */
/** @typedef {{ accession: string, url: string }} LatestFiling */

const sinceMs = (/** @type {string|undefined} */ iso, /** @type {number} */ now) => iso && Number.isFinite(Date.parse(iso)) ? now - Date.parse(iso) : Infinity;

/** 現在該不該去查。電腦時鐘被往回調過時，上次的時間會在未來：照樣去查，不要一直等到那一天。 @param {Partial<import('../etf-weights.js').EtfWeightsState>|undefined} state @param {number} now */
export function shouldCheck(state, now) {
  const recent = (/** @type {number} */ ms, /** @type {number} */ limit) => ms >= 0 && ms < limit;
  return !recent(sinceMs(state?.checkedAt, now), CHECK_EVERY_MS) && !recent(sinceMs(state?.attemptedAt, now), RETRY_AFTER_MS);
}

/** 從 SEC 的申報清單挑最新一份。網址自己用數字組，不照抄清單裡的連結。 @param {string} atom @returns {LatestFiling} */
export function latestFiling(atom) {
  const found = [...atom.matchAll(/<entry>[\s\S]*?<\/entry>/g)].map(([entry]) => ({
    type: /<filing-type>([^<]*)</.exec(entry)?.[1], date: /<filing-date>(\d{4}-\d{2}-\d{2})</.exec(entry)?.[1] ?? '',
    accession: /<accession-number>(\d{10}-\d{2}-\d{6})</.exec(entry)?.[1] ?? '', cik: /\/Archives\/edgar\/data\/(\d{1,10})\//.exec(entry)?.[1] ?? ''
  })).filter(row => row.type === 'NPORT-P' && row.date && row.accession && row.cik).sort((a, b) => b.date.localeCompare(a.date))[0];
  if (!found) throw new Error('SEC 的申報清單裡找不到這檔基金');
  return { accession: found.accession, url: `https://www.sec.gov/Archives/edgar/data/${found.cik}/${found.accession.replaceAll('-', '')}/primary_doc.xml` };
}

/** @type {Promise<void>|null} */
let running = null;

/** 該查就在背景開始查，馬上回來；同時只跑一個。 @param {{ now?: () => number }} [opts] */
export async function startEtfWeightsRefresh(opts = {}) {
  if (isHosted()) return { started: false, reason: 'hosted' };
  if (running) return { started: false, reason: 'running' };
  const now = opts.now ?? Date.now;
  if (!shouldCheck((await getDb()).etfWeights, now())) return { started: false, reason: 'recent' };
  if (running) return { started: false, reason: 'running' };   // 等帳本的時候，另一個請求可能已經開始了
  running = refreshEtfWeights({ now }).finally(() => { running = null; });
  return { started: true };
}

/** 查一輪並存檔。出錯不往外丟：記在帳本裡，拖太久會變成提醒。 @param {{ now?: () => number }} [opts] */
export async function refreshEtfWeights(opts = {}) {
  const now = opts.now ?? Date.now;
  try {
    const started = now();
    const before = (await getDb()).etfWeights;
    const deadlineAt = started + BUDGET_MS;
    /** @type {Record<string, LatestFiling>} */
    const latest = {};
    for (const [fund, series] of Object.entries(SOURCES)) {
      latest[fund] = latestFiling(await fetchSecDocument(
        `https://www.sec.gov/cgi-bin/browse-edgar?action=getcompany&CIK=${series}&type=NPORT-P&dateb=&owner=include&count=10&output=atom`, { stage: 'etf-list', deadlineAt, now }));
    }
    const used = new Set(Object.values(TARGETS).map(target => target.source));
    const isNew = (/** @type {SourceTicker} */ fund) => before?.accessions?.[fund] !== latest[fund].accession;
    // 上次因為申報不完整而算不出來的（沒有 regions），可能是認國家要用的那三檔害的：它們換新時要一起重算，不然會卡到自己的下一季。
    const unfinished = new Set(NEEDED.some(isNew) ? Object.entries(TARGETS).filter(([symbol]) => before?.blocked?.[symbol] && !before.blocked[symbol].regions).map(([, target]) => target.source) : []);
    const changed = /** @type {SourceTicker[]} */ (Object.keys(SOURCES)).filter(fund => used.has(fund) && (isNew(fund) || unfinished.has(fund)));
    /** @type {Record<string, import('../etf-weights.js').Filing>} */
    const filings = {};
    for (const fund of changed.length ? new Set([...NEEDED, ...changed]) : []) {
      filings[fund] = parseFiling(await fetchSecDocument(latest[fund].url, { stage: 'etf-filing', deadlineAt, now, timeoutMs: FILE_TIMEOUT_MS }), SOURCES[fund]);
    }
    const at = new Date(now()).toISOString();
    await updateEtfWeights((state) => ({
      ...(changed.length ? applyFilings(state, filings, changed) : { weights: state?.weights, blocked: state?.blocked }),
      files: state?.files,
      accessions: Object.fromEntries(Object.entries(latest).map(([fund, filing]) => [fund, filing.accession])),
      checkedAt: at, attemptedAt: at
    }));
  } catch (error) {
    const reason = error instanceof Error && /^(SEC|申報檔)/.test(error.message) ? error.message : '程式出錯';
    console.warn('[ETF 比重] 這次沒有更新：', reason);
    const failedAt = now(), at = new Date(failedAt).toISOString();
    // 從第一次失敗算起；記下的時間在未來（電腦時鐘往回調過）就重新起算，不然滿 14 天的提醒永遠等不到
    const since = (/** @type {string|undefined} */ saved) => saved && Date.parse(saved) <= failedAt ? saved : at;
    await updateEtfWeights((state) => ({ ...state, attemptedAt: at, failingSince: since(state?.failingSince), error: reason }))
      .catch(() => console.warn('[ETF 比重] 連「沒有更新」都沒存成'));
  }
}

/** 擁有者核對過之後的決定：改用新的，或維持原本。 @param {any} body */
export async function decideEtfWeights(body) {
  const { symbol, asOf, use } = body ?? {};
  if (typeof symbol !== 'string' || typeof asOf !== 'string' || typeof use !== 'boolean') throw Object.assign(new Error('要寫明是哪一檔、哪一天的資料、要不要改用'), { status: 400 });
  await updateEtfWeights((state) => {
    const decided = decideBlocked(state, symbol, asOf, use);
    if (!decided) throw Object.assign(new Error('這筆資料已經更新或決定過，請重新整理再看一次'), { status: 409 });
    return { ...state, ...decided };
  });
  return { ok: true };
}
