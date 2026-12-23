// @ts-check
// 假的 Supabase（C4b 考題共用）：**考題絕不打真的 Supabase**（比照 STORE_FILE 的隔離慣例）。
//
// ⚠️ 為什麼放在 `test-doubles/` 而不是 `test/`：`node --test` 會把 `test/` 底下**任何** `.js`
// 都當成測試檔載入執行（實測會多出一筆 test 計數）。共用工具放進去就會變成一個假的「測試」。
//
// **假的只准假「外部世界的回應」，自家管線一律走真程式**（Codex #301 的教訓：假 client 自己
// append Set-Cookie ＝繞過正式 serializer，旗標考題根本考不到真程式）。所以這裡刻意做成
// 一顆**有行為的假 Postgres**，而不是「回傳預先寫好的答案」：
//   - RLS 在**資料層**強制（`selectAs`／`saveAs` 只認 uid），不是在查詢層。
//     於是「app 故意不寫 where 條件」這件事，在這裡會**如實地**被 RLS 擋住——
//     考題因此測得到真正想測的東西：隔離不依賴 app 記得加條件。
//   - `kv_save` 的 compare-and-swap 與 `db/supabase-schema.sql` 裡的 plpgsql 同一套語意
//     （版本不合＝整批不寫＋丟 40001）。**改 SQL 要同步改這裡**，否則考題會綠、正式環境會壞。
//
// 誠實劃界：這是**行為模擬**，證明的是「我們的程式在正確的資料庫語意下是對的」。
// 真正的 RLS 政策是否寫對，只有打到真 Postgres 才算數＝C6 部署後的對抗審查。

const KEY_SEP = '\0';

/**
 * 每次查詢都回**全新的**一份（含 `data` 的深拷貝）。
 * ⚠️ 這不只是防禦性寫法，是**保真度**：真的 PostgREST 每次回應都是重新 parse 出來的 JSON，
 * 呼叫端怎麼改都動不到資料庫裡那一份。第一版只做淺拷貝，結果 `store-pg.js` 的「就地解密」
 * 把假資料庫裡存的密文改成了明文——考題於是量到「資料庫裡是明文」，而正式環境根本不會這樣
 *（C5 施工時實際踩到，除錯了一輪）。
 * @param {{user_id: string, key: string, data: any, version: number}} r
 */
function cloneRow(r) { return { ...r, data: r.data === undefined ? r.data : asJsonb(JSON.parse(JSON.stringify(r.data))) }; }

/** 真的 jsonb 不保留欄位的先後，短的名字排前面。假的也照這樣排，才抓得到靠先後比對的程式。 @param {any} value @returns {any} */
function asJsonb(value) {
  if (Array.isArray(value)) return value.map(asJsonb);
  if (!value || typeof value !== 'object') return value;
  return Object.fromEntries(Object.keys(value).sort((a, b) => a.length - b.length || (a < b ? -1 : 1)).map((key) => [key, asJsonb(value[key])]));
}

/**
 * 一顆假的 Postgres（多租戶共用一張 kv 表）。
 * @returns {{
 *   raw: Map<string, {user_id: string, key: string, data: any, version: number}>,
 *   seed: (userId: string, key: string, data: any, version?: number) => void,
 *   allRows: () => {user_id: string, key: string, data: any, version: number}[],
 *   selectAs: (uid: string|null) => {user_id: string, key: string, data: any, version: number}[],
 *   saveAs: (uid: string|null, pRows: Record<string, any>, pExpected: Record<string, any>) => {versions: Record<string, number>},
 *   calls: {select: any[], rpc: any[], filters: string[]},
 * }}
 */
export function createFakePostgres() {
  /** @type {Map<string, {user_id: string, key: string, data: any, version: number}>} */
  const raw = new Map();
  const calls = { select: /** @type {any[]} */ ([]), rpc: /** @type {any[]} */ ([]), filters: /** @type {string[]} */ ([]) };
  const k = (/** @type {string} */ u, /** @type {string} */ key) => `${u}${KEY_SEP}${key}`;

  return {
    raw,
    calls,
    /** 後門：模擬「別人的資料本來就在表裡」（或 psql 直連塞資料）。**不套 RLS**——考題的佈景用。 */
    seed(userId, key, data, version = 1) {
      raw.set(k(userId, key), { user_id: userId, key, data: JSON.parse(JSON.stringify(data)), version });
    },
    /** 全表（不套 RLS）——考題用來證明「B 的列確實存在，只是 A 看不到」。 */
    allRows() { return [...raw.values()].map(cloneRow); },

    /** ⚠️ RLS：不管查詢怎麼寫（有沒有 where、寫錯 where），**只回 uid 自己的列**。 */
    selectAs(uid) {
      if (!uid) return [];   // auth.uid() 為 null＝匿名，RLS 政策 `to authenticated` 不放行
      return [...raw.values()].filter(r => r.user_id === uid).map(cloneRow);
    },

    /**
     * `public.kv_save` 的 JS 版：整批 compare-and-swap，**全有或全無**。
     * 版本不合就 throw 一個帶 `code:'40001'` 的錯（＝plpgsql 的 `errcode 40001`）。
     */
    saveAs(uid, pRows, pExpected) {
      if (!uid) throw Object.assign(new Error('未登入，無法寫入'), { code: '28000' });
      const entries = Object.entries(pRows || {});
      // 先全部檢查版本（模擬單一交易：任何一列不合＝一列都不寫）
      for (const [key] of entries) {
        const cur = raw.get(k(uid, key));
        const expectedRaw = pExpected ? pExpected[key] : null;
        const expected = typeof expectedRaw === 'number' ? expectedRaw : null;
        const curVer = cur ? cur.version : null;
        if (expected !== curVer) {
          throw Object.assign(new Error(`資料在你操作期間被另一個裝置改過（${key}）`), { code: '40001' });
        }
      }
      /** @type {Record<string, number>} */
      const versions = {};
      for (const [key, value] of entries) {
        const cur = raw.get(k(uid, key));
        const version = cur ? cur.version + 1 : 1;
        // 走一趟 JSON：與真的 JSONB 一樣，存進去的是「序列化後再讀回來」的值
        raw.set(k(uid, key), { user_id: uid, key, data: JSON.parse(JSON.stringify(value ?? null)), version });
        versions[key] = version;
      }
      return { versions };
    },
  };
}

/**
 * 假的 Supabase client 工廠（給 `setSupabaseFactoryForTest` 用）。
 * @param {{
 *   pg: ReturnType<typeof createFakePostgres>,
 *   users: Record<string, {id: string, email: string}>,
 *   state?: {failLogin?: boolean, throwGetUser?: boolean},
 *   cookieAdapterFor: (req: any, res: any) => any,
 * }} opts
 * @returns {(req: any, res: any) => any}
 */
export function makeFakeSupabaseFactory({ pg, users, state = {}, cookieAdapterFor }) {
  /** cookie 值 → 使用者（登入時寫進去；getUser 據此判斷「這個請求是誰」）。 */
  const tokenToUser = new Map(Object.entries(users).map(([token, u]) => [token, u]));

  return (req, res) => {
    // 假 client **必須走真的 cookieAdapterFor→serializeCookie**（Codex #301 阻擋#2）
    const cookies = cookieAdapterFor(req, res);
    /** 這個請求帶的是誰的 session？（＝真 Supabase 的 auth.uid() 來源） */
    const whoami = () => {
      const rawCookie = String(req.headers?.cookie || '');
      for (const [token, u] of tokenToUser) if (rawCookie.includes(`sb-test-auth-token=${token}`)) return u;
      return null;
    };

    return {
      auth: {
        signInWithPassword: async (/** @type {any} */ creds) => {
          if (state.failLogin) return { data: {}, error: { message: 'invalid' } };
          const hit = [...tokenToUser.entries()].find(([, u]) => u.email === creds?.email);
          if (!hit) return { data: {}, error: { message: 'invalid' } };
          cookies.setAll([{ name: 'sb-test-auth-token', value: hit[0] }]);
          return { data: { user: hit[1] }, error: null };
        },
        signOut: async () => {
          cookies.setAll([{ name: 'sb-test-auth-token', value: '', options: { maxAge: 0 } }]);
          return { error: null };
        },
        getUser: async () => {
          if (state.throwGetUser) throw new Error('supabase down');
          const u = whoami();
          return u ? { data: { user: u } } : { data: { user: null } };
        },
        verifyOtp: async (/** @type {any} */ { token_hash }) => (token_hash === 'good'
          ? { data: { user: [...tokenToUser.values()][0] }, error: null }
          : { data: {}, error: { message: 'expired' } }),
        updateUser: async () => ({ error: null }),
      },

      /** PostgREST 的查詢建構器（只做我們真的會用到的那一小片）。 */
      from: (/** @type {string} */ table) => {
        const builder = {
          select: (/** @type {string} */ cols) => {
            pg.calls.select.push({ table, cols });
            const run = async () => {
              if (table !== 'kv') return { data: null, error: { message: `unknown table ${table}`, code: '42P01' } };
              // ⚠️ 這裡**完全不看 builder 上掛過的任何過濾條件**——RLS 在資料層。
              return { data: pg.selectAs(whoami()?.id || null), error: null };
            };
            return Object.assign(
              { then: (/** @type {any} */ ok, /** @type {any} */ err) => run().then(ok, err) },
              {
                // 記錄 app 有沒有自己加 where（考題會斷言「一次都沒有」）
                eq: (/** @type {string} */ col, /** @type {any} */ val) => { pg.calls.filters.push(`${col}=${val}`); return builder.select(cols); },
              });
          },
        };
        return builder;
      },

      rpc: (/** @type {string} */ fn, /** @type {any} */ args) => {
        pg.calls.rpc.push({ fn, args });
        const run = async () => {
          if (fn !== 'kv_save') return { data: null, error: { message: `unknown function ${fn}`, code: '42883' } };
          try {
            const out = pg.saveAs(whoami()?.id || null, args?.p_rows, args?.p_expected);
            return { data: { ok: true, versions: out.versions }, error: null };
          } catch (e) {
            const err = /** @type {any} */ (e);
            return { data: null, error: { message: String(err?.message || err), code: err?.code || 'XX000' } };
          }
        };
        return { then: (/** @type {any} */ ok, /** @type {any} */ errCb) => run().then(ok, errCb) };
      },
    };
  };
}
