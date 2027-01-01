// 帳單解析器的「自動考試」：把消費分類與店名清理的規則鎖住，改壞任何一條都會考不過。
// 跑法：npm test（用 Node 內建測試工具，零相依）。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { categorize, cleanStore, normalizeDesc, storeKeyOf, storeKeyOfName, origFromStmtRef, isPlatformArtifactName, applyDisplayLabels, stripDisplayLabels, refundPairKeyOf, refundPairKeyOfStoreKey, extractStatementMonth, extractStatementDue } from '../lib/statement.js';
import { cpuMs } from './helpers/cpu-ms.js';

test('categorize：消費說明 → 正確的分類/子類', () => {
  const cases = [
    ['星巴克', ['飲食', '飲料／咖啡']],
    ['World Gym 台北', ['健康', '健身房']],
    ['大樹藥局', ['健康', '醫藥']],
    ['牙醫診所', ['健康', '牙科']],
    ['迪卡儂運動用品', ['健康', '運動用品']],
    ['摩斯漢堡', ['飲食', '餐廳']],
    ['涮乃葉新店店', ['飲食', '餐廳']],
    ['馬可先生麵包', ['飲食', '早餐／便當']],
    ['地價稅 114年', ['居住', '']],
    ['房屋稅 114年', ['居住', '']],
    ['ROBLOX', ['娛樂', '遊戲']],
    ['友邦人壽保費', ['保險', '壽險']],
    ['OMGYES.COM', ['健康', '']],
    ['悠遊卡自動加值', ['生活', '其他生活雜支']],   // 「自動加值」要排在「悠遊卡→交通」之前
    ['TAPPAY_台灣國際開發', ['交通', '停車費']],
    ['ＦＰ－石二鍋', ['飲食', '餐廳']],              // 外送前綴不影響：石二鍋仍→餐廳
    ['某不存在的神秘小店', ['其他', '未分類']],       // 認不出→其他/未分類
  ];
  for (const [desc, expected] of cases) {
    assert.deepEqual(categorize(normalizeDesc(desc)), expected, `categorize(${desc})`);
  }
});

test('cleanStore：帳單店名清理（涵蓋使用者指定的 14 條規則）', () => {
  const cases = [
    ['Apple Xinyi A第03/12期/TW', 'Apple（信義）第03/12期'],   // 定位碼被期數擠成的「A」併回品牌（2026-07-19）；顯示改（信義）＝鑰匙併進 Apple（使用者定 2026-07-27）
    ['連加*阜爾運通股份有限Taipei', '阜爾運通'],
    ['21PLUS、21O2732 Taipei', '21PLUS'],
    ['摩斯漢堡Mos BO2732 Taipei', '摩斯漢堡'],
    ['OMGYESA2716 OMGYES', 'OMGYES'],
    // eTag 停車（使用者定 2026-07-18）：身分鑰匙只到品牌（所有場站＝同一家）；場站名屬顯示層（applyDisplayLabels ③）
    ['eTag停車3087-H8:救國團林口運動中心', 'eTag 停車'],
    ['eTag停車3087-H8:?亭新店行政園區', 'eTag 停車'],
    ['eTag停車3087-H8', 'eTag 停車'],
    // 健身工廠（使用者定 2026-07-18）：進 BRANCH_CHAINS 白名單 → 無分隔符也切分店
    ['連加*連加*健身工廠林口廠', '健身工廠（林口廠）'],
    ['悠遊卡自動加值-正好停—正好停— /TW', '悠遊卡自動加值'],
    ['柑園加油站有限公司林口二站TAIPEI', '加油站（林口二）'],   // 加油站顯示名（使用者定 2026-07-26）：加油站（分店）
    ['foodpanda-ECO2732 Taipei', 'foodpanda'],
    ['騰加數位*馬可先生新莊店', '馬可先生'],
    ['五桐號WooTEA0145 Taipei', '五桐號'],
    ['順康資產管理顧問有限公司', '順康資產管理顧問'],
    ['六必居潮州一品沙A0145', '六必居'],
    ['FP-石二鍋(林口家樂O2732 Taipei', '石二鍋'],   // cleanStore 砍掉 FP 前綴＝乾淨身分；「（FP）」標記在顯示層
    // 額外：OPENAI* 不當金流前綴、外幣註記保留、截斷只能到某處
    ['OPENAI* CHATGPT CREDITOPENAI', 'OpenAI'],
    ['COURSERA.ORGO5190 COURSE（USD/17.00）', 'COURSERA.ORGO5190 COURSE（USD/17.00）'],
    ['TAPPAY_台灣國際開A2716 TAIPEI', '台灣國際開發'],   // 銀行截斷併回完整名（使用者定 2026-07-26）
    // 停車三案（使用者回報 2026-07-18）：聯信＝收單方前綴要砍、公司字尾截斷殘尾要修、「?亭」＝俥亭缺字
    ['聯信-台灣普客二四股份有A0145 TAIPEI', '台灣普客二四'],   // 聯信-＋股份有（截斷）都是雜訊
    ['聯信-台灣普客二四股份有A0145 NEW TA', '台灣普客二四'],
    ['連加*?亭停車事業股份Taipei', '俥亭停車'],               // ?＝「俥」超出 Big5 的銀行缺字；事業股份＝截斷殘尾
    ['聯信-%Arabica象A0145 TAIPEI', '%Arabica'],              // 2026-07-27 一步到位（自訂規則入內建）：「象」＝象山店截斷殘，一併收掉
    // 金流前綴疊兩層（使用者回報 2026-07-18）：連加*連加*… 要剔到乾淨，不可遺留一個
    ['連加*連加*摩斯漢堡APP', '摩斯漢堡'],
    // 國外交易服務費（使用者定 2026-07-18）：帶出對應簽帳金額 →（-金額）；台新/富邦兩種寫法；無金額不變
    ['國外交易服務費(簽帳15,925 )', '國外交易服務費（-15,925）'],
    ['國外交易服務費-3781.00', '國外交易服務費（-3,781）'],
    ['國外交易服務費', '國外交易服務費'],
    // 路易莎（使用者定 2026-07-27，更新 2026-07-18 舊裁決）：顯示只到品牌、不帶門市
    ['LOUISA COFFEA0145 NEW TA', '路易莎咖啡'],
  ];
  for (const [raw, expected] of cases) {
    assert.equal(cleanStore(raw), expected, `cleanStore(${raw})`);
  }
});

test('categorize：優步（Uber）叫車 vs 外送（使用者定 2026-07-18）', () => {
  // 「優步」不再當叫車關鍵字（會把外送全判成交通）；叫車認「車隊/Taxi」，認不出店家才走檔尾保底
  assert.deepEqual(categorize('優步-好麥永和豆漿店'), ['飲食', '早餐／便當']);
  assert.deepEqual(categorize('優步-傳承永和豆漿大王林口店'), ['飲食', '早餐／便當']);
  assert.deepEqual(categorize('優步-皇冠大車隊'), ['交通', '計程車／Uber']);
  assert.deepEqual(categorize('優步-Yoxi車隊'), ['交通', '計程車／Uber']);
  assert.deepEqual(categorize('優步福爾摩沙股份有公司'), ['交通', '計程車／Uber'], '保底：認不出店家＝叫車');
});

test('categorize：佳音林口文化二路＝停車場，不可誤傷佳音美語（使用者確認 2026-07-27）', () => {
  // 內建判成補習 → 鑰匙（只認內建分類、不看使用者改過的分類）就併不進「停車費」那把。
  // ⚠️ 關鍵字必須是完整字樣：只寫「佳音」會把補習費一起判成停車費。
  assert.deepEqual(categorize('連加*佳音林口文化二路Taipei'), ['交通', '停車費']);
  assert.equal(storeKeyOf('連加*佳音林口文化二路Taipei'), '停車費', '鑰匙要併進停車聚合');
  // 顯示名＝地點優先（使用者定 2026-07-27：要短的那個，與同路的台灣普客二四同一個寫法）——
  // 靠 BRAND_CANON 把「佳音林口文化二路」切成 佳音（林口文化二路），停車包裝才拿得到地點。
  assert.equal(cleanStore('連加*佳音林口文化二路Taipei'), '佳音（林口文化二路）');
  assert.equal(applyDisplayLabels(cleanStore('連加*佳音林口文化二路Taipei'),
    { desc: '連加*佳音林口文化二路Taipei', subcategory: '停車費' }), '停車費（林口文化二路）');
  // 補習班不受影響（這條規則最需要防的誤傷）：分類不被搶走、名字也不可被切成 佳音（美語林口分校）
  assert.deepEqual(categorize('佳音美語林口分校'), ['養育', '補習／才藝']);
  assert.deepEqual(categorize('佳音英語A0145 TAIPEI'), ['養育', '補習／才藝']);
  assert.equal(cleanStore('佳音美語林口分校'), '佳音美語林口分校', '前瞻限定這條路名＝別的佳音不被切分店');
  assert.equal(cleanStore('佳音林口分校'), '佳音林口分校');
  assert.equal(storeKeyOf('連加*佳音鋼琴教室Taipei'), '佳音鋼琴教室');
  // 退款配對仍用細身分（彙總鑰匙抓不到的那一層），不會配到別家停車場
  assert.equal(refundPairKeyOf('連加*佳音林口文化二路Taipei'), '佳音（林口文化二路）');
});

test('categorize：詮營＝停車場（使用者確認 2026-07-27）', () => {
  // 名字看不出是停車 → 內建判「其他/未分類」→ 鑰匙併不進停車聚合（同 佳音林口文化二路 的病）。
  // 另一半是名字：公司字尾後的「新」是被銀行截斷的分店開頭，救不回也不是店家身分 → STORE_CANON 收成「詮營」。
  const raw = '聯信-詮營股份有限公司新A0145 NEW TA';
  assert.deepEqual(categorize(raw), ['交通', '停車費']);
  assert.equal(cleanStore(raw), '詮營', '截斷殘尾「新」不可留在店名裡（會變成詮營新）');
  assert.equal(storeKeyOf(raw), '停車費');
  assert.equal(applyDisplayLabels(cleanStore(raw), { desc: raw, subcategory: '停車費' }), '停車費（詮營）');
  assert.equal(cleanStore('詮營新'), '詮營', '舊資料的「詮營新」再整理一次也要收斂到同一家');
  assert.equal(refundPairKeyOf(raw), '詮營', '退款配對用細身分，不會配到別家停車場');
});

test('categorize：自動加值排在交通之前（帳務體檢 D2 回報，2026-07-19）', () => {
  // 使用者定「自動加值歸生活」——但加值可能在停車場/車隊觸發，規則排後面會被停車關鍵字搶走
  assert.deepEqual(categorize('悠遊卡自動加值-和雲行動服和雲行動服'), ['生活', '其他生活雜支'], '和雲觸發的加值也是加值');
  assert.deepEqual(categorize('悠遊卡自動加值-太古食品1110 /TW'), ['生活', '其他生活雜支']);
  assert.deepEqual(categorize('悠遊卡自動加值-正好停—正好停— /TW'), ['生活', '其他生活雜支'], '正好停觸發的也是');
  assert.deepEqual(categorize('eTag自動儲值3087-H8'), ['交通', '停車費'], 'eTag自動儲值＝「儲值」字樣，維持停車費（明確關鍵字）');
  assert.deepEqual(categorize('和雲行動服務'), ['交通', '停車費'], '真的和雲停車不受影響');
});

test('categorize：場所保底層（使用者定 2026-07-19「具體店家 > 場所」）', () => {
  // 認得出店家 → 店家規則先接走（在百貨裡也一樣）
  assert.deepEqual(categorize('FP-八方雲集(林口三井店)'), ['飲食', '麵食'], '百貨裡的麵店＝麵店');
  assert.deepEqual(categorize('FP-八方雲集(新店中A0145 Taipei'), ['飲食', '麵食'], '同店各分店同分類（D2 異質消失）');
  assert.deepEqual(categorize('石二鍋林口三井店'), ['飲食', '餐廳'], '曾被「三井」搶走');
  assert.deepEqual(categorize('小北百貨'), ['生活', '日用品'], '曾被「百貨」蓋死的專屬關鍵字，救活');
  // 認不出是哪家店 → 才落到場所層
  assert.deepEqual(categorize('新光三越'), ['娛樂', '興趣用品']);
  assert.deepEqual(categorize('誠品生活新店'), ['娛樂', '興趣用品']);
  assert.deepEqual(categorize('三井OUTLET'), ['娛樂', '興趣用品']);
  // 比場所層更高的專屬規則不受影響
  assert.deepEqual(categorize('誠品書店'), ['學習', '書籍']);
});

test('cleanStore：分類仍用原始說明、不受清理影響', () => {
  // FP-石二鍋 清成身分名「石二鍋」（「（FP）」是顯示層標記），分類仍用原始字串判斷 → 飲食/餐廳
  assert.equal(cleanStore('FP-石二鍋(林口家樂O2732 Taipei'), '石二鍋');
  assert.deepEqual(categorize('FP-石二鍋(林口家樂O2732 Taipei'), ['飲食', '餐廳']);
});

test('normalizeDesc：全形英數→半形、去 CJK 間多餘空白', () => {
  assert.equal(normalizeDesc('ＡＢＣ１２３'), 'ABC123');
  assert.equal(normalizeDesc('台  北  富  邦'), '台北富邦');
});

test('身分鑰匙 storeKeyOf：品牌層（不含分店）＋加油站聚合（使用者定 2026-07-18）', () => {
  // 顯示名帶分店、鑰匙只到品牌——兩者分工
  const cases = [
    ['統一超商-百福A2716 TAIPEI', '統一超商（百福）', '統一超商'],
    ['全家便利商店-三重新陽店A0145 TAIPEI', '全家商店（三重新陽店）', '全家商店'],
    ['八方雲集林口遠雄A0145 TAIPEI', '八方雲集（林口遠雄）', '八方雲集'],
    ['少年家宵夜食堂新北林口A0145 TAIPEI', '少年家宵夜食堂（新北林口）', '少年家宵夜食堂'],
    ['石二鍋林口家樂福A0145 TAIPEI', '石二鍋（林口家樂福）', '石二鍋'],
    ['三顧茅廬-林口文O2732 Taipei', '三顧茅廬（林口文）', '三顧茅廬'],
    ['無老鍋-台北永康店A0145 TAIPEI', '無老鍋（台北永康店）', '無老鍋'],
    ['台北101-室內觀景台A0145 TAIPEI', '台北101（室內觀景台）', '台北101'],
    ['LOUISA COFFEA0145 NEW TA', '路易莎咖啡', '路易莎咖啡'],   // 2026-07-27：顯示不再帶門市（舊裁決「全部＝林口文三門市」作廢）
    ['台灣麥當勞MOP-056', '麥當勞', '麥當勞'],
    ['紅陽科技六本木', '六松今苑壽喜燒', '六松今苑壽喜燒'],
    // 加油站（使用者定 2026-07-26 改版）：顯示名一律「**加油站（XXX）**」——認得出分店放分店、
    // 認不出放品牌；鑰匙照舊一律「加油站」（2026-07-18：所有加油站算同一件事）。
    // 頭兩筆＝使用者拍板當天給的驗收例（泰山／新店）。
    ['中油-泰山站(D2158)TAIPEI', '加油站（泰山）', '加油站'],
    ['統一精工-新店站TAIPEI', '加油站（新店）', '加油站'],
    ['中油-林口工三站A0145 TAIPEI', '加油站（林口工三）', '加油站'],
    ['台亞林口中山站', '加油站（林口中山）', '加油站'],
    ['車容坊加油站-文二站A0145 TAIPEI', '加油站（文二）', '加油站'],
    ['柑園加油站有限公司林口二站TAIPEI', '加油站（林口二）', '加油站'],
    ['世新加油站A0145 TAIPEI', '加油站（世新）', '加油站'],   // 品牌名本身含「加油站」＝拆出品牌當標籤
    ['台塑-新店站(D9901)TAIPEI', '加油站（新店）', '加油站'],   // 台塑窄關鍵字（2026-07-25；D9901＝合成代碼）
    // 無分隔符無括號（Codex 複審 2026-07-26）：品牌前綴切；切不出分店＝標籤放品牌，不留原樣
    ['中油A123 TAIPEI', '加油站（中油）', '加油站'],
    ['統一精工', '加油站（統一精工）', '加油站'],
    ['台塑石油股份有限公司', '加油站（台塑）', '加油站'],
    ['台塑石油新店站', '加油站（新店）', '加油站'],
    // 設施／服務詞、純編號都不是分店名 → 標籤放品牌（使用者定 2026-07-26）
    ['中油自助洗車站A1', '加油站（中油）', '加油站'],
    ['中油2號站', '加油站（中油）', '加油站'],
    // 好市多（使用者定 2026-07-18）：無分隔符連鎖白名單
    ['好市多中和店A0145 TAIPEI', '好市多（中和店）', '好市多'],
    ['好市多北投店A0145 TAIPEI', '好市多（北投店）', '好市多'],
    // 標準名（使用者定 2026-07-18）：銀行截斷／英文原名 → 看得懂的名字，鑰匙同值
    ['肯德基KFC炸雞漢A0145 TAIPEI', '肯德基', '肯德基'],
    ['STARBUCKSA0145 TAIPEI', '星巴克', '星巴克'],
    ['星巴克MITSUI門市A0145 TAIPEI', '星巴克', '星巴克'],
    ['DECATHLON TAIWATaichu', 'DECATHLON', 'DECATHLON'],
    ['DECATHLON迪卡儂A0145 TAIPEI', 'DECATHLON', 'DECATHLON'],
    ['長庚醫療財團法人林口長庚紀念醫', '林口長庚醫院', '林口長庚醫院'],
    // 林口長庚收窄（體檢 D2 抓到，2026-07-19）：泊車區＝停車、涮涮鍋分店名帶林口長庚＝火鍋店，都不可被吞成醫院
    ['林口長庚泊車區A2716 TAOYUA', '林口長庚泊車區', '停車費'],   // 顯示名不含標記（標記由 applyDisplayLabels 加）；鑰匙＝停車聚合
    ['FP-錢都日式涮涮鍋(林口長庚店)', '錢都日式涮涮鍋', '錢都日式涮涮鍋'],
    // 綠界科技＝金流商前綴（體檢 D2 抓到，2026-07-19）：真正的店家要浮出來
    ['綠界科技-思維槓桿股份有A2716 TAIPEI', '思維槓桿', '思維槓桿'],
    ['綠界科技-林口四維路第2A0145 TAIPEI', '林口四維路第2', '停車費'],   // 路名＝顯示名的地點；鑰匙＝停車聚合（2026-07-26）
    ['綠界科技-Oddle線上A0145 TAIPEI', 'Oddle線上', 'Oddle線上'],
    // 體檢佇列批次（使用者定 2026-07-19）：長短寫法併回／尾端缺字／夾缺字的殘留英文／LINE Pay 不明店家
    // 札伊卡 2026-07-27 改一步到位（使用者自訂顯示名入內建）：兩種寫法同收「札伊卡印度咖哩風味餐館」
    ['Zaika札伊卡印度咖哩風味A0145 TAIPEI', '札伊卡印度咖哩風味餐館', '札伊卡印度咖哩風味餐館'],
    ['Zaika札伊卡A0145 TAIPEI', '札伊卡印度咖哩風味餐館', '札伊卡印度咖哩風味餐館'],
    ['潮味決.湯滷專門店A0145 TAIPEI', '潮味決', '潮味決'],
    ['潮味決O2732 Taipei', '潮味決', '潮味決'],
    ['連加*俥亭停車事業股份?', '俥亭停車', '停車費'],   // 尾端缺字符號剝掉，殘尾規則才接得上；鑰匙＝停車聚合（2026-07-26）
    ['LINEPAY*noneTaipei', 'LINE Pay', 'LINE Pay'],
    ['LINEPAY*NONE', 'LINE Pay', 'LINE Pay'],
    ['FP-達卡印度廚房?Dhaka In', '達卡印度廚房', '達卡印度廚房'],   // 中英之間夾缺字符號也要清
    // 分期（使用者定 2026-07-19，體檢 D7）：期數留顯示名、不進鑰匙——一筆分期 N 期＝同一把鑰匙
    // Apple 信義（體檢回報 2026-07-19）：定位碼被期數擠成單一個「A」→ 與沒分期的那筆併回同一把鑰匙；
    // 期數屬「單筆註記」，品牌正規化時先摘下再接回（同外幣註記），顯示名照樣看得到第幾期
    // 2026-07-27：顯示改 Apple（信義）＝stripBranch 後鑰匙與 APPLE.COM 訂閱同一把 Apple（使用者定「所有含 Apple 皆為 Apple」）
    ['Apple Xinyi A2716 Taipei', 'Apple（信義）', 'Apple'],
    ['Apple Xinyi A第03/12期/TW', 'Apple（信義）第03/12期', 'Apple'],
    ['Apple Xinyi A第07/12期/TW', 'Apple（信義）第07/12期', 'Apple'],
    ['誠品傢俱第1/6期A0145 TAIPEI', '誠品傢俱第1/6期', '誠品傢俱'],   // 中文分期同理
    // 林口三井（使用者定 2026-07-26）：**館別留顯示名、不進鑰匙**——一館二館分辨得出來，但統計是同一個地方。
    // 兩個坑：公司登記名把館號插在中間（二館＝三新二奧特萊斯，二館曾漏網）；館別本身在字尾。
    ['三新奧特萊斯林口I館A0145 TAIPEI', '林口三井（I館）', '林口三井'],
    ['三新二奧特萊斯林口II館A0145 TAIPEI', '林口三井（II館）', '林口三井'],
    ['三新奧特萊斯林口II館', '林口三井（II館）', '林口三井'],
    ['三新奧特萊斯林口一館', '林口三井（一館）', '林口三井'],   // 中文數字館別
    ['三井Outlet林口', '林口三井', '林口三井'],                 // 讀不到館別＝只回品牌，不硬編館別
    // ⚠️ 只放行「三新＋館號＋奧特萊斯」：同樣以「三新」開頭的別家店不可被吸走
    ['三新電子股份有限公司', '三新電子', '三新電子'],
    ['三新美容工作室A0145 TAIPEI', '三新美容工作室', '三新美容工作室'],
    ['卡哇依A0145 TAIPEI', '兒童新樂園', '兒童新樂園'],
    // 威秀影城＝分店白名單（顯示留分店、鑰匙只到品牌）
    ['威秀影城信義分A0145 TAIPEI', '威秀影城（信義）', '威秀影城'],   // 2026-07-27：「分」＝分公司截斷殘（COMPANY_TAIL），不再進分店名
    ['威秀影城新店A0145 TAIPEI', '威秀影城（新店）', '威秀影城'],
    // 金流／平台前綴（使用者定 2026-07-18）：藍新＝金流商、點點付＝金流商、優步＝Uber 平台
    ['藍新-聲島咖啡BeingCa', '聲島咖啡', '聲島咖啡'],
    ['點點付-水灣餐廳_碧潭店A2716 TAIPEI', '水灣餐廳（碧潭店）', '水灣餐廳'],   // 底線也切分店
    ['蘋果電腦-台灣-ECA0145 Taipei', 'Apple', 'Apple'],   // 2026-07-27：蘋果電腦併入 Apple（使用者定「所有含 Apple 或蘋果電腦皆為 Apple」）
    // 優步＝Uber：底下混著叫車與外送，平台名不可當店家（否則全部共用一把鑰匙）
    ['優步-皇冠大車隊', 'Uber（皇冠大車隊）', 'Uber'],           // 叫車＝店家是 Uber，車隊當分店
    ['優步-Q2 Taxi車隊Taipei', 'Uber（Q2 Taxi車隊）', 'Uber'],
    ['優步福爾摩沙股份有公司', 'Uber', 'Uber'],                    // 只有平台名（沒帶店家）
    ['優步-好麥永和豆漿店', '好麥永和豆漿店', '好麥永和豆漿店'],   // 外送＝店家是餐廳
    // 優食（Uber Eats）只有平台名、沒帶餐廳＝店家就是平台本身（使用者定 2026-07-26）
    ['優食台灣股份有限公司', 'Uber Eats', 'Uber Eats'],
    ['優食台灣A2716 Taipei', 'Uber Eats', 'Uber Eats'],
    ['優食', 'Uber Eats', 'Uber Eats'],
    // ⚠️ 帶餐廳的不可被平台名吃掉（否則所有外送併成同一家店）
    ['優食-好麥永和豆漿店', '好麥永和豆漿店', '好麥永和豆漿店'],
    ['優食-12MINI', '12MINI', '12MINI'],
    // TIMELEFT（使用者定 2026-07-26）：海外刷卡，結尾是「定位碼＋PARIS」——城市白名單只認台灣城市，
    // 整串救不回來 → 用標準名一步到位（同 OMGYES）
    ['TIMELEFT SUBSCRIPTIONA0145 PARIS', 'TIMELEFT', 'TIMELEFT'],
    ['TIMELEFT SUBSCRIPTION', 'TIMELEFT', 'TIMELEFT'],
    // SD髮藝造型（使用者定 2026-07-26）：無分隔符的品牌＋分店，鑰匙只到品牌；
    // 分店「盈篆店」被銀行截掉「店」字（BRAND_RENAME 補回，只補這一家分店）
    ['連加*SD髮藝造型盈篆Taipei', 'SD髮藝造型（盈篆店）', 'SD髮藝造型'],
    ['SD髮藝造型', 'SD髮藝造型', 'SD髮藝造型'],                       // 無分店＝只回品牌
    ['SD髮藝造型-林口店', 'SD髮藝造型（林口店）', 'SD髮藝造型'],       // 其他分店照原樣（不硬加「店」）
    // XSOLLA＝遊戲金流商，真正的店家是 ROBLOX（使用者定 2026-07-26）
    ['XSOLLA /ROBLOXH.XSOL', 'ROBLOX', 'ROBLOX'],
    ['XSOLLA /OTHERGAME', 'XSOLLA /OTHERGAME', 'XSOLLA /OTHERGAME'],   // 認 ROBLOX 而非砍 XSOLLA：別款遊戲不可被併成同一家
    // 銀行截斷版併回完整名（使用者定 2026-07-18）：截斷與完整寫法要同一把鑰匙，統計才不會拆開
    ['優步福爾摩沙股份有公司-傳承永和豆漿', '傳承永和豆漿大王', '傳承永和豆漿大王'],
    ['優步福爾摩沙股份有公司-好麥永和豆漿', '好麥永和豆漿店', '好麥永和豆漿店'],
    ['傳承永和豆漿大王林口店A0145 TAIPEI', '傳承永和豆漿大王（林口店）', '傳承永和豆漿大王'],   // 併回不吃掉分店
    ['優步-傳承永和豆漿大王林口店', '傳承永和豆漿大王（林口店）', '傳承永和豆漿大王'],
  ];
  for (const [raw, display, key] of cases) {
    assert.equal(cleanStore(raw), display, `顯示名(${raw})`);
    assert.equal(storeKeyOf(raw), key, `身分鑰匙(${raw})`);
  }
  // 外幣註記＝這一筆的金額，不是店家身分 → 鑰匙要脫掉（Codex#6；顯示名照舊保留幣別）
  assert.equal(storeKeyOfName('品田牧場（USD/9.99）'), '品田牧場');
  assert.equal(storeKeyOf('APPLE.COM/BILL（USD/9.99）'), storeKeyOf('APPLE.COM/BILL（USD/19.99）'),
    '同一家店不可因為每筆金額不同而裂成兩把鑰匙');
  // 沒有分店的名字＝原樣
  assert.equal(storeKeyOfName('石二鍋'), '石二鍋');
  assert.equal(storeKeyOf('eTag停車3087-H8:救國團林口運動中心'), '停車費', '場站屬顯示層；鑰匙＝停車聚合（使用者定 2026-07-26，取代原本的品牌層 eTag 停車）');
});

test('停車費：鑰匙全併「停車費」、顯示名地點優先（使用者定 2026-07-26）', () => {
  // 顯示名的規則（使用者原話）：有地點或路名優先，沒有就用品牌，都沒有就「停車費」。
  // 退費另一種前綴；儲值／加值是例外（鑰匙與顯示名都留自己）。
  const note = (desc) => applyDisplayLabels(cleanStore(desc), { desc, subcategory: categorize(desc)[1] });
  const cases = [
    // [帳單原文, 顯示名, 鑰匙]
    ['TAPPAY_台灣國際開A2716 TAIPEI', '停車費（台灣國際開發）', '停車費'],   // 品牌（銀行截斷已併回完整名）
    ['聯信-台灣普客二四股份有A0145 TAIPEI', '停車費（台灣普客二四）', '停車費'],
    ['連加*?亭停車事業股份Taipei', '停車費（俥亭停車）', '停車費'],
    ['綠界科技-林口四維路第2A0145 TAIPEI', '停車費（林口四維路第2）', '停車費'],   // 路名
    ['嘟嘟房-台北101', '停車費（台北101）', '停車費'],                      // 地點優先於品牌
    ['台灣普客二四-林口文化二路', '停車費（林口文化二路）', '停車費'],            // 路名優先於品牌
    ['eTag停車3087-H8:救國團林口運動中心', '停車費（救國團林口運動中心）', '停車費'],   // 場站＝地點（2026-07-26 起不再是特例）
    ['林口長庚泊車區A2716 TAOYUA', '停車費（林口長庚泊車區）', '停車費'],
    ['新北市停車費退費C-30***H8 -40011', '停車費退費（新北市）', '停車費'],   // 退費：地點在「停車費退費」之前，後面全是雜訊
    // 繳費說明句同型（使用者定 2026-07-27）：設備碼與金額每筆不同，整串當店名會裂成無數家店
    ['繳交新北市停車費C-30***H8 -10142', '停車費（新北市）', '停車費'],
    ['繳納台北市停車費A123', '停車費（台北市）', '停車費'],
  ];
  for (const [desc, display, key] of cases) {
    assert.equal(note(desc), display, `顯示名(${desc})`);
    assert.equal(storeKeyOf(desc), key, `鑰匙(${desc})`);
  }
  // 例外（使用者定 2026-07-26）：儲值／加值不是在某停車場繳費 → 鑰匙與顯示名都留自己
  assert.equal(note('eTag自動儲值3087-H8'), 'eTag自動儲值');
  assert.equal(storeKeyOf('eTag自動儲值3087-H8'), 'eTag自動儲值');
  assert.equal(storeKeyOfName('eTag自動儲值'), 'eTag自動儲值', '手動記帳回推也不可被併走');
  assert.equal(storeKeyOf('悠遊卡自動加值-正好停'), '悠遊卡自動加值');
  // 顯示名跟著分類走（2026-07-19 裁決）：改成別的子類就不再包停車標記
  assert.equal(applyDisplayLabels(cleanStore('嘟嘟房-台北101'), { desc: '嘟嘟房-台北101', subcategory: '其他' }), '嘟嘟房（台北101）');
  // 冪等：同一筆再貼一次標記不變（匯入、整理都會重跑）
  const once = note('新北市停車費退費C-30***H8 -40011');
  assert.equal(applyDisplayLabels(once, { desc: '新北市停車費退費C-30***H8 -40011', subcategory: '停車費' }), once);
  // ⚠️ 手動記帳（沒有帳單原文）整理一輪不可把退費降級成消費——拆標記時「停車費退費（）」整包保留
  assert.equal(applyDisplayLabels(stripDisplayLabels('停車費退費（新北市）'), { subcategory: '停車費' }), '停車費退費（新北市）');
  assert.equal(applyDisplayLabels(stripDisplayLabels('停車費（台北101）'), { subcategory: '停車費' }), '停車費（台北101）');
  // 繳費說明句：冪等（匯入、整理都會重跑）＋拆再包不變＋沒有地點時退回光桿「停車費」
  const paid = note('繳交新北市停車費C-30***H8 -10142');
  assert.equal(applyDisplayLabels(paid, { desc: '繳交新北市停車費C-30***H8 -10142', subcategory: '停車費' }), paid);
  assert.equal(applyDisplayLabels(stripDisplayLabels(paid), { subcategory: '停車費' }), '停車費（新北市）');
  assert.equal(applyDisplayLabels('繳交停車費A123', { subcategory: '停車費' }), '停車費', '只有動詞沒有地點＝不硬造地點');
  // ⚠️ 有分店括號的正常店名不可被說明句這條攔走（地點優先的既有判準必須贏）
  assert.equal(applyDisplayLabels('嘟嘟房停車費（台北101）', { subcategory: '停車費' }), '停車費（台北101）');
  // 非停車類不受影響
  assert.equal(storeKeyOf('統一超商-百福A2716 TAIPEI'), '統一超商');
  assert.equal(storeKeyOf('中油-泰山站(D2158)TAIPEI'), '加油站');
});

test('加油站顯示名（使用者定 2026-07-26）：台塑判準＋新格式冪等＋顯示名回推鑰匙', () => {
  // 台塑＝油錢；同集團「台塑生醫」（日用品門市）由前置例外先攔（先中先贏），不可誤判成加油。
  // 判準不可改成「台塑-」窄關鍵字：顯示名判準看的是清理後的名字（台塑（新店站）已沒有連字號）。
  assert.equal(categorize('台塑-新店站(D9901)TAIPEI')[1], '油錢');
  assert.equal(categorize('台塑石油股份有限公司')[1], '油錢');
  assert.equal(categorize('台塑（新店站）')[1], '油錢', '清理後的名字也要判得到（顯示名判準的基礎）');
  assert.deepEqual(categorize('台塑生醫股份有限公司'), ['生活', '日用品'], '台塑生醫＝日用品，不是加油');
  assert.notEqual(storeKeyOf('台塑生醫股份有限公司'), '加油站');
  // 窄關鍵字的存在理由（自審B#3）：同集團非加油業態不可被吸進加油站
  assert.notEqual(categorize('台塑牛排（林口店）')[1], '油錢', '台塑牛排＝餐廳');
  assert.notEqual(storeKeyOf('台塑牛排（林口店）'), '加油站');
  assert.equal(categorize('台塑大樓停車場')[1], '停車費', '停車的還是停車');
  assert.notEqual(categorize('台塑汽車貨運')[1], '油錢');
  // 帳單原文 → 新格式；舊格式（2026-07-25 版的「泰山加油站」）再整理也收斂到新格式
  assert.equal(cleanStore('中油-泰山站(D2158)TAIPEI'), '加油站（泰山）');
  assert.equal(cleanStore('泰山加油站'), '加油站（泰山）', '舊格式資料收斂');
  // ⚠️ 新格式的冪等要在 normalizeStoreDisplay 那層驗（見 statement-parsers.test.js）：
  // cleanStore 吃的是**帳單原文**，它的「截斷括號分店」規則本來就會把帶括號的顯示名截掉
  //（`統一超商（百福）`→`統一超商` 也一樣，既有行為）——整理路徑走的是 normalizeStoreDisplay，不是它。
  assert.equal(cleanStore('統一超商（百福）'), '統一超商', '（對照）括號截斷是 cleanStore 的既有行為，不是加油站專屬');
  // 手動記帳（無帳單原文）只有顯示名可回推——名字含「加油站」字樣，鑰匙照樣聚合
  assert.equal(storeKeyOfName('加油站（泰山）'), '加油站');
  assert.equal(storeKeyOfName('加油站（新店）'), '加油站');
  assert.equal(storeKeyOfName('泰山加油站'), '加油站', '舊格式的舊資料也回得到同一把鑰匙');
});

test('origFromStmtRef：從 stmtRef 取回帳單原文（原文可含「|」）', () => {
  assert.equal(origFromStmtRef('c1|2026-07-15|55|統一超商-百福A2716'), '統一超商-百福A2716');
  assert.equal(origFromStmtRef('c1|2026-07-15|55|A|B'), 'A|B');
  assert.equal(origFromStmtRef('c1|2026-07-15|55'), '');
  assert.equal(origFromStmtRef(''), '');
  assert.equal(origFromStmtRef(undefined), '');
});

test('假自訂名 isPlatformArtifactName（使用者定 2026-07-18）：平台被當店名時留下的殘骸', () => {
  assert.equal(isPlatformArtifactName('優食（UE）'), true, '店名被外送規則吃掉、只剩平台＋標記');
  assert.equal(isPlatformArtifactName('優食（永和豆漿大王林口店）'), true, '舊版把平台當主體時使用者跟著取的名字');
  assert.equal(isPlatformArtifactName('優步（皇冠大車隊）'), true);
  assert.equal(isPlatformArtifactName('優食'), true);
  assert.equal(isPlatformArtifactName('好麥永和豆漿店'), false, '真的自訂名不可誤判');
  assert.equal(isPlatformArtifactName('Uber Eats'), false);
  assert.equal(isPlatformArtifactName('優食堂'), false, '店名剛好以平台名開頭但不是「平台（…）」格式');
  assert.equal(isPlatformArtifactName(''), false);
  assert.equal(isPlatformArtifactName(undefined), false);
});

test('Codex#1｜優步分類與顯示標記同口徑：認不出店家的一律當外送', () => {
  // 顯示標記說（UE）＝外送，分類就不能說「交通/計程車」——兩邊必須同一判準
  assert.deepEqual(categorize('優步-XYZ商行'), ['飲食', '外送'], '非車隊店家＝外送');
  assert.equal(applyDisplayLabels(cleanStore('優步-XYZ商行'), { desc: '優步-XYZ商行' }), 'XYZ商行（UE）');
  assert.deepEqual(categorize('優步-皇冠大車隊'), ['交通', '計程車／Uber'], '車隊＝叫車（回歸）');
  assert.deepEqual(categorize('優步福爾摩沙股份有公司'), ['交通', '計程車／Uber'], '只有平台名＝叫車（回歸）');
  assert.deepEqual(categorize('星巴克'), ['飲食', '飲料／咖啡'], '一般店家不受影響');
});

test('extractStatementMonth：從帳單表頭讀期別，以結帳日為準（使用者定 2026-07-19）', () => {
  // ①結帳日最優先，**一律算結帳日當月**（不論月初月尾——使用者原說月初算上月，後更正）
  assert.equal(extractStatementMonth('台新 帳單結帳日：2026/02/02 繳款截止日'), '2026-02', '使用者原例');
  assert.equal(extractStatementMonth('台新 帳單結帳日：115/01/04 繳款截止日 115/01/20'), '2026-01', '月初也算當月');
  assert.equal(extractStatementMonth('富邦 結帳日115/06/21 本期應繳'), '2026-06');
  // 衝突時以結帳日為準（標題說 2026/02、結帳日說 115/01）
  assert.equal(extractStatementMonth('台新銀行 2026/02 信用卡明細 帳單結帳日：115/01/04'), '2026-01', '結帳日優先於標題');
  // ②富邦明寫的期別欄位 ③年月寫法 ④台新標題型
  assert.equal(extractStatementMonth('富邦銀行 帳單年月：115/01 本期應繳'), '2026-01');
  assert.equal(extractStatementMonth('台北富邦 115年06月份 帳單'), '2026-06');
  assert.equal(extractStatementMonth('民國 115 年 1 月 帳單'), '2026-01');
  assert.equal(extractStatementMonth('台新銀行 2026/02 信用卡明細'), '2026-02');
  // 不可誤抓消費明細裡的交易日（只掃表頭區）
  assert.equal(extractStatementMonth('消費明細\n2026-06-21 星巴克 150\n2026-06-22 全聯 300'), null);
  assert.equal(extractStatementMonth('115年13月'), null, '不合法月份不採用');
  assert.equal(extractStatementMonth(''), null);
});
test('extractStatementDue：抓帳單自己印的應繳金額（使用者定 2026-07-19）', () => {
  // 台新兩個欄位並存 → 以「本期應繳總金額」為主
  assert.equal(extractStatementDue('台新 本期應繳總金額 NT$46,299 本期累計應繳金額 50,000'), 46299);
  assert.equal(extractStatementDue('富邦 本期應繳總額：12,345 元'), 12345, '富邦寫法');
  assert.equal(extractStatementDue('台新 本期累計應繳金額 8,888'), 8888, '只有累計欄位時退而用它');
  assert.equal(extractStatementDue('本期應繳總金額 -1,200'), -1200, '溢繳（負數）也要讀得到');
  assert.equal(extractStatementDue('本期應繳總金額 46,299.50'), 46299.5);
  assert.equal(extractStatementDue('沒有這個欄位的帳單'), null);
  assert.equal(extractStatementDue(''), null);
});

test('extractStatementDue：台新郵寄版「標籤行＋數值行」要依欄位序數對位（2026-07-20 實帳單抓錯）', () => {
  // 真實版面結構（數字改用合成值）：摘要一行標籤、下一行全是數字。
  // 舊寫法的 regex 跨行滑進數值行，「本期累計應繳金額」抓到第一個數字＝上期欄的值。
  const mailed = [
    '帳單結帳日：115/01/04 繳款截止日：115/01/19',
    '上期應款總額 - (已繳款金額+本期退款) + 本期新增款項 = 本期累計應繳金額 本期最低應繳金額',
    '13,577 13,577 64,821 64,821 9,999',
    '循環信用利率： 5.00%'
  ].join('\n');
  assert.equal(extractStatementDue(mailed), 64821,
    '要取「本期累計應繳金額」欄位序數對到的 64,821，不是數值行開頭的上期值 13,577');

  // 同行版面（富邦/台新官網版）優先且不受影響
  assert.equal(extractStatementDue('本期應繳總金額 NT$46,299\n上期 10,000'), 46299);

  // 單一標籤配數值行＝無歧義，直接取
  assert.equal(extractStatementDue('本期應繳總額\n12,345 元'), 12345);

  // 序數對不上（標籤 5 欄、數字只有 3 個）＝不硬猜，回 null（列表誠實顯示「—」）
  const mismatch = [
    '上期應款總額 - (已繳款金額+本期退款) + 本期新增款項 = 本期累計應繳金額 本期最低應繳金額',
    '13,577 13,577 64,821'
  ].join('\n');
  assert.equal(extractStatementDue(mismatch), null);

  // 鍵在行尾、下一行是「明細列」（含日期文字、非純數值行）＝不可誤觸序數對位
  assert.equal(extractStatementDue('說明含本期應繳金額字樣\n2026-01-02 星巴克 150'), null);
});

test('extractStatementDue：台新官網 XLSX 叫「本期帳單金額」（2026-07-20 使用者實測 2026-02 抓不到）', () => {
  // 真實版面結構（數字改用合成值）：XLSX 摘要區完全沒有「應繳」開頭的總額欄，
  // 只有「本期帳單金額」＋「最低應繳金額」，且金額前掛著「新臺幣」。
  const xlsx = [
    '台新銀行 -  2026',
    '2026/02 信用卡明細',
    '帳單結帳日 2026/2/2',
    '繳款截止日 2026/02/23',
    '本期帳單金額 新臺幣 23,456',
    '最低應繳金額 新臺幣 2,345'
  ].join('\n');
  assert.equal(extractStatementDue(xlsx), 23456, '「新臺幣」是幣別，同行版面直接讀');

  // 優先序：兩種叫法並存時，「應繳」系列（郵寄/PDF 版）優先於「本期帳單金額」
  assert.equal(extractStatementDue('本期帳單金額 新臺幣 23,456\n本期應繳總金額 46,299'), 46299);

  // 只有「最低應繳金額」（沒有任何總額欄）＝不可誤把最低繳款額當應繳總額
  assert.equal(extractStatementDue('最低應繳金額 新臺幣 2,345'), null);
});

test('extractStatementDue：標籤內部被 PDF 拆出空格 → 併回括號組對位（Codex r5#3 實測抓錯）', () => {
  // 同一張郵寄版摘要，但「(已繳款金額 + 本期退款)」被 PDF 抽字拆出內部空格：
  // 舊寫法把它算成兩個欄位 → 序數整體右移一格 → 抓到「本期最低應繳金額」的 9,999
  const spaced = [
    '上期應款總額 - (已繳款金額 + 本期退款) + 本期新增款項 = 本期累計應繳金額 本期最低應繳金額',
    '13,577 13,577 64,821 64,821 9,999'
  ].join('\n');
  assert.equal(extractStatementDue(spaced), 64821, '要併回括號組再對位，不可抓到隔壁欄的最低應繳');

  // 併完括號組仍對不齊（欄位 4 個、數字 5 個）＝不認得的版型 → 誠實回 null，不硬猜
  const misaligned = [
    '上期應款總額 本期新增款項 本期累計應繳金額 本期最低應繳金額',
    '1,000 2,000 3,000 4,000 5,000'
  ].join('\n');
  assert.equal(extractStatementDue(misaligned), null, '欄位數≠數字數時序數對位沒有意義');
});

// 帳單的說明也寫到欄位名（FIN-254）。D＝排在鍵組最前面的那一個：說明搶得贏別的欄位名，才測得出來。
const D = '本期應繳總金額';
const NOTES = [
  ...['10%', ' 10 ％ 加計費用', ' 2.5%', ' 100%', '2萬元以下者', '1億元以下', '1仟元以下', ' 1萬元可分 12 期', ' 3千元', ' 2 萬元以下', ' 2萬 元以下', ' 2萬以上', ' 2萬以下', ' 2萬 以內', ' 10萬（含）以下', ' 10萬(含)以下', '滿1萬', '滿1萬 請洽客服', ' 2億', ' 2千', ' 2仟', ' 2 萬 元以下', ' 2萬以內', ' 10 萬（ 含 ）以下', ...[...'，,、；;。：:）)'].map(mark => ` 2萬${mark}`)].map(part => D + part),
  ...['元時免繳', ' 元時免繳', ' 元者，應全額繳清', '元時，免繳', '元以上', '元以下', ' 元以內', '元以下 ，免收', '元(含)以下', '元（ 含 ）以上', '（含）以下', ' 或負數時', '元或負數', '~5,000 元', '～5,000元', ' 元至 5,000 元', '至 20 元', '元時', '元時 免繳',
    ...[...'，,、；;。：:）)本客持您貴自轉停暫優贈回繳僅只免不無得可將應須需請則就即始方才會恕以依按由另加收全仍均皆視享'].map(next => `元時${next}`)].map(tail => `${D} 1,000${tail}`),
  ...['者', '時，免收', '之消費', '的部分', '可分期', '得免繳', '免收', '不另收', '無須繳', '每期加收', '部分免收', '，免收', ',免收', '、未滿', '；未滿', ';未滿', '。', '）', ')'].map(tail => `${D} 1,000 元以上${tail}`),
  ...['115/02/05 前', '115.02.05', '2026-02-05', '115/12/5', '115/2/15', '115/1/31', '1/20 前', '1/13', '1/25', '12/31', '12/2026 帳單', '115 年 2 月 5 日', '2 月 5 日', '3 月底前', '3 月前', '5 日內', '5日止', '5 日以前', '1/5 日', '1/5止', '1/5 底', '1/5 前', '1/5內', '1/5 以前', '1/20', '1／20', '115／02／05 前', '1／5 前', '1/20, 請繳款', '1/20.', '115/02/05, 請繳款', '115.02.05.', '1/12', '1／12', '01/05', '1 / 12', '11/12, 請繳款', '1/12/2026', '1 / 12 / 2026', '2/2026 帳單', '1/12 7,777', '1/12 / 自動扣款', '115 / 02 / 05', '115 / 2 / 5, 請繳款', ...['日', '止', ' 底', ' 前', '內', ' 以前'].map(word => `12/5${word}`)].map(day => `${D} ${day}`),
  ...['/最低應繳金額請於 115/02/05 前繳納', '及最低應繳金額請於 1/12 前', '（NT$）請於 1/5 前繳納', '/最低應繳金額請於 2026-2-5 以前', '（NT$）請於 2 月 5 日', '（NT$）請於 1/12 扣款', '（NT$）將在 1/12 扣款', '/最低應繳金額將自 1/12 扣款',
    ...['將於 12/1 扣款', '自 1/12 起計收循環利息', '將在 7/7 扣款', '，截至 1/12 尚未繳清', '，延到 12/1 營業時間內'],   // 停在「於、自、在、至、到」的，後面寫什麼都是日期
    '最遲 12/5 前繳清', '應 1/12日前繳清', ' 繳款截止日：115/12/20', ' 繳款期限 115/02/05', '及繳款日：115/12/20 前繳清',
    ...['及最低應繳金額', '及逾期款', '及年費', '及利息', ' 請', ' 請務必', ' 應', ' 必須', ' 如需', ' 最遲', ' 最晚'].flatMap(left => [`${left} 12/5 前繳清`, `${left} 1/12日止`])].map(tail => D + tail),
  ...['1/12', '7 / 12', '2/2026', '115/12/20'].flatMap(day => ['', ' ', '，', ',', '。', '.', '；', ';', '、', '：', ':', '）', ')', '」', '』', '】', '〕', ' / 自動扣款', '／自動扣款', ' 7,777', ...'一二三四五六日'.split('').flatMap(d => [`（${d}）扣款`, `週${d}扣款`]), '(一)', '（週六）', '(周日)', ' 星期二 扣款', ' 上午扣款', '中午前', ' 下午三點', ' 凌晨', ...['繳款', '付款', '於', '在', '自'].map(next => ` 請${next}您的帳戶`), ...[...'於在自從由扣'].map(next => `將${next}您的帳戶扣款`), '由您的帳戶扣繳', ' 從您的帳戶扣繳', '自您的帳戶扣繳', ' 由本行扣款', ' 起計息',
    ...['扣款', '扣繳', '扣帳', '轉帳', '自動扣款', '自動扣繳', '自動轉帳', '繳款', '付款', '繳納', '繳清', '繳費', '入帳', '結帳', '到期', '截止', '帳單', '起'].flatMap(word => [` ${word}`, `${word}，謝謝`]), ...' ，,。.；;、：:）)」』】〕'.split('').flatMap(mark => [`扣款${mark}謝謝`, `日前${mark}謝謝`]),
    ...['日', '日前', '日以前', '日內', '日以內', '日止', '日底', '前', '以前', '內', '以內', '止', '底'].flatMap(word => [word, ` ${word} 繳款`, `${word}。`]), ...['起扣款', '繳款', '付清', '請繳款', '將扣款', '至分行', '到分行', '存入', '匯款', '完成', '全額', '扣款', '扣繳', '轉帳'].flatMap(next => [`日${next}`, `前${next}`])].map(tail => `${D} ${day}${tail}`)),
  ...['115/02/05', '115/12/05', '2026/1/05', '2026.02.15'].flatMap(day => [' 最低應繳金額 777', '王小明', ' 新臺幣 7,777'].map(tail => `${D} ${day}${tail}`)),   // 補了零的年月日，後面不用看
  ...['，', ',', '、', '：', ':', '」', '』', '】', '〕', '）', ')', '，請於', '將在', '，自', '，截至', '，繳款期限到 ', '，則 ', '，假設 ', '（扣款日', '，繳款日期： ', '，繳款日: ', '，繳款期限為 ', '，扣款日是', '，帳單月份 '].map(word => `${D}${word}1/12 扣款`),
  ...['未達', '未滿', '低於', '高於', '少於', '小於', '大於', '不足', '超過', '逾', '≦', '≤', '≧', '≥', '若為', '倘為', '如為', '之百分之', '者罰', '，違約金', '。違約金', '；違約金', '及年費利息，違約金', ' × 利率 × 天數', ' ÷ 利率 '].map(word => `${D}${word} 300 元免收`),
  ...['若', '倘您的', '如', '如果您', '假設貴客戶', '若貴客戶的', '，若', '（如', '若：', '若： ', '若:', '如：', '如:', '如果：', '若：您的', '若：您', '如：貴客戶的', '若：貴客戶', '倘若', '假如您', '假若', '※若', '* 如您', '例：', '例:', '例', '例如您的', '例如：', '例如:', '例如： ', '例如 ：', '假設：', '舉例說明：', '舉例說明：貴客戶的 ', '範例', '案例：', '（舉例）', '(舉例)', '【範例】'].map(before => `${before}${D} 10,000 元，最低應繳金額 1,000 元`),
  `以${D}50,000元、年利率15%試算，約需 94 個月`, `以您的${D} 20,000 元為例`, `以貴客戶${D}20,000元計算`,
  `${D}加上其他各項費用以及利息共≦300 元免收`, `若您的${D}\n0 元`, `${D}為\n0 元時免繳`, `${D}低於\n300 元免收`, `${D}\n，違約金 300`, `${D},違約金 300`, `1.繳清${D} 2.繳付最低應繳金額`, `9．繳清${D} 10．繳付最低應繳金額`, `10.繳清${D} 11.繳付最低應繳金額`,
];
const FIELDS = { 同一行: '本期帳單金額 新臺幣 7,777', 下一行: '本期應繳總額\n7,777 元', 對欄位: '上期應款總額 - (已繳款金額+本期退款) + 本期新增款項 = 本期累計應繳金額 本期最低應繳金額\n10,449 2,449 77 7,777 700' };

test('extractStatementDue：說明裡的數字不是應繳金額，只有說明就讀不到（FIN-254）', () => {
  for (const note of NOTES) assert.equal(extractStatementDue(note), null, note);
});

test('extractStatementDue：說明跟金額欄一起出現，拿的是金額欄；寫在前面、後面都一樣（FIN-254）', () => {
  for (const note of NOTES) for (const [where, field] of Object.entries(FIELDS)) {
    assert.equal(extractStatementDue(`${field}\n${note}`), 7777, `${where}，說明在後面：${note}`);
    assert.equal(extractStatementDue(`${note}\n${field}`), 7777, `${where}，說明在前面：${note}`);
  }
  for (const note of NOTES.filter(n => !n.includes('\n'))) assert.equal(extractStatementDue(`${note} ${D} 7,777`), 7777, `同一行，說明在前面：${note}`);
});

test('extractStatementDue：同一行寫到兩次欄位名，前一次附近沒有數字的，不拿後一次的數字（FIN-254）', () => {
  for (const tail of ['3,000元即可申請分期', '3,000元起可申請分期', '20,000 元', '為 20,000 元']) {
    const line = `請於繳款截止日前繳清${D}，以免產生循環信用利息。${D}${tail}`;
    assert.equal(extractStatementDue(line), null, line);
    for (const field of Object.values(FIELDS)) for (const text of [`${field}\n${line}`, `${line}\n${field}`]) assert.equal(extractStatementDue(text), 7777, text);
    assert.equal(extractStatementDue(`${D}總額 77、分期 12 期、${D}${tail}`), 77, '前一次就有數字的，拿前一次的');
  }
  // 隔壁那一欄剛好停在欄位名：後一次的數字離前一次 14 個字以內（中間的字、後一次的欄位名和它後面的空白都算），就拿後一次的
  for (const line of [`請繳清${D}，${D} 7,777`, `${D}超過 ${D} 7,777`, `${D} ${D} 7,777`, `${D}，請您儘速繳納${D}7,777`]) assert.equal(extractStatementDue(line), 7777, line);
  for (const line of [`${D}，請您儘速繳納${D} 7,777`, `${D}，${D} ${D} 7,777`]) assert.equal(extractStatementDue(line), null, `超過 14 個字的不看：${line}`);
});

test('extractStatementDue：認不準是不是說明的，看它像不像金額欄，決定讓不讓給上面那一格（FIN-254）', () => {
  // 句子裡、中間又夾了別的字的：上面有金額欄就讓
  for (const note of [`自動扣繳${D}可享回饋 500 元`, `自動扣繳${D}回饋上限為 500 元`, `${D}分期 12 期`, `${D}逾期第 1 個月收 300 元`, `${D}為計息基礎 500 元，請洽客服`, ...'，,。；;、'.split('').flatMap(mark => [`${D}回饋上限 500 元${mark}請洽客服`, `${D}回饋上限 500${mark}請洽客服`])]) {
    for (const field of Object.values(FIELDS)) assert.equal(extractStatementDue(`${field}\n${note}`), 7777, note);
    assert.equal(extractStatementDue(`本期帳單金額 7,777 元，請按時繳款\n${note}`), 7777, `上面那一格寫成一句話也一樣：${note}`);
  }
  // 其他的：計算範例和摘要都會這樣印，中間看得到「例、假設」才讓
  const UNSURE = [...['，', ',', '。', '；', ';', '、'].flatMap(mark => [`${D} 10,000 元${mark}最低應繳金額 1,000 元`, `${D} 10,000${mark}利率 15%`]), `${D} 10,000 元 ，最低應繳金額 1,000 元`, `繳足${D} 2.繳付最低應繳金額`, `繳足${D} 2．繳付最低應繳金額`, `${D} 1,000元以上收取 300 元`, `${D} 3,000元起可申請分期`, `${D} 3,000即可申請分期`, `${D} 3,000元整即可申請分期`, `${D}：10,000元，最低應繳金額：1,000元`,
    ...['為', '是', '共', '計', '約', '如下：'].map(word => `${D}${word} 10,000 元`), `${D}為\n10,000 元 計息`, `王先生的${D} 20,000 元`, `1/5帳單${D}：20,000元 最低應繳金額 2,000元`, `${D}回饋上限 500 元`, `${D} 小姐您好 500`, `${D}/最低應繳金額 7,000/1,000`, `${D}及最低應繳金額 7,000 1,000`];
  for (const note of UNSURE) for (const field of Object.values(FIELDS)) {
    for (const hint of ['循環利息計算範例', '（計算範例）', '舉例說明', '案例一', '例如三月份的帳單', '例：三月份', '例:三月份', '例 三月份', '假設三月份', '假如三月份', '假若三月份']) assert.equal(extractStatementDue(`${field}\n${hint}\n${note}`), 7777, `${hint}／${note}`);
    for (const hint of ['例如三月份的', '例 ', '範例 ']) assert.equal(extractStatementDue(`${field}\n${hint}${note}`), 7777, `寫在同一行：${hint}${note}`);
    assert.equal(extractStatementDue(`計算範例請見背面\n${field}\n例如三月份的帳單\n${note}`), 7777, `前面也提過範例：${note}`);
  }
  for (const mine of [`${D}：7,777元，最低應繳金額：777元`, `${D}: 7,777 元。`, `${D} 7,777 元，請按時繳款`, `您${D}為 7,777 元`, `您${D}，為新臺幣 7,777 元，最低應繳金額 777 元`, `${D},為 7,777 元，最低應繳金額 777 元`, `${D}為\n7,777 元`, `${D} Total Due 7,777`, `${D} 王小明 7,777 元`, `${D} 王小明 7,777 元 (註2)`, ...['是', '共', '計', '約', '如下：'].map(word => `${D}${word} 7,777 元，最低應繳金額 777 元`), `${D}/最低應繳金額 7,777/777`, `${D}及最低應繳金額 NT$7,777 NT$777`, `${D}總額 7,777 元整`, `${D}為 7,777 元（計算範例見背面）`, `${D}為 7,777 元（註2）（計算範例見背面）`, `${D}為 7,777 元 (舉例請見背面) 最低應繳金額 777 元`]) for (const other of ['本期應繳金額 2,500', '本期帳單金額 2,500 元，請按時繳款', '本期應繳總額為 2,500 元', '上期應款總額 本期累計應繳金額\n100 2,500']) {
    for (const text of [`${mine}\n${other}`, `${other}\n${mine}`, `計算範例請見背面\n${other}\n${mine}`, `${other}\n${mine}\n計算範例`, `${other}\n慣例\n${mine}`, `${other}\n最低應繳比例：10%\n${mine}`, `${other}\n比例如下\n${mine}`]) assert.equal(extractStatementDue(text), 7777, text);
  }
  for (const mine of [`${D} 7,777`, `${D}為 7,777 元`]) assert.equal(extractStatementDue(`本期應繳金額 2,500\n最 低 繳 款 比 例 ${mine}`), 7777, '「比 例」中間有空白也不是範例');
  assert.equal(extractStatementDue(`${D}：7,777元，本期應繳金額 2,500`), 7777, '寫在同一行的也一樣');
  assert.equal(extractStatementDue(`您的${D}為 7,777 元，${D} 2,500`), 7777, '同一行、同一個名稱的，拿第一個');
  assert.equal(extractStatementDue(`本期帳單金額 2,500 自動扣繳${D}持卡者 7,777`), 7777, '同一行的不算在上面');
  assert.equal(extractStatementDue(`自動扣繳本期帳單金額持卡者 2,500\n自動扣繳${D}持卡者 7,777`), 7777, '一樣像的，照鍵的先後');
  for (const day of ['115/01/20', '115年1月20日']) assert.equal(extractStatementDue(`本期帳單金額 2,500\n計算範例\n${D}\n${day} 7,777`), 7777, '數字那一行前面有日期的，也是金額欄');
  for (const field of Object.values(FIELDS)) assert.equal(extractStatementDue(`${field.replaceAll('7,777', '2,500')}\n計算範例\n${D}：7,777`), 7777, '都是金額欄的，照鍵的先後');
});

test('extractStatementDue：金額欄的各種印法都讀得到，沒看過的版面照舊讓過 14 個字以內別的字', () => {
  // 上面有別的金額欄、中間又提到範例，還讀到 7,777，才表示這種印法跟金額欄一樣像
  for (const gap of ['：', ':', ' ', '\u3000', ' = ', ' ＝ ', ' NT$', ' nt$ ', ' NTD ', ' TWD ', ' $', ' ＄', ' 新臺幣 ', ' 新台幣', '台幣 ', ' 元 ', '合計 ', ' 共計 ', '總計：', '小計 ', '（新臺幣元）：', '(新臺幣元) ', '(註1) ', '：(註1) ', ':(註1) ', ' ：（註 1）：', '： (註1) ：(註2)', ' ( 註 2 ) ', '（註12）：', '（附註 3）：', '（注 1）(註2)', '（含前期未繳款項及各項費用）', '(含前期未繳款項) ', ' 合計新臺幣 ', ' '.repeat(14),
    ' Total Due ', ' New Balance: ', '】', '」 ', ' *** ', '……', ' | ', '／', ' → ', '︰', '﹕', ' ＮＴ＄', ' ￥', ' US$ ', '新 臺 幣 ', ' (', '（']) {
    assert.equal(extractStatementDue(`本期帳單金額 5,000\n計算範例\n${D}${gap}7,777 元`), 7777, `「${gap}」`);
  }
  for (const after of ['元', '元整', ' 元整', ' 最低應繳金額 777', ' 115/01/20 777']) assert.equal(extractStatementDue(`本期帳單金額 5,000\n計算範例\n${D} 7,777${after}`), 7777, `後面是「${after}」`);
  for (const before of ['您', '您的', '貴客戶', '貴客戶的', '■ ', '1. ', '【']) assert.equal(extractStatementDue(`本期帳單金額 5,000\n計算範例\n${before}${D} 7,777 元`), 7777, before);
  // 前後剛好有說明會用的字，還是金額
  for (const before of ['帳單摘要如下：', '請如期繳納', '請如數繳清', '範例銀行', '若有疑問請洽客服 ']) assert.equal(extractStatementDue(`${before}${D} 7,777 元`), 7777, before);
  for (const after of ['，共計新臺幣 7,777 元', '，NT$7,777', '如右 7,777', '如後 7,777', ' 7,777 以上資料僅供參考', ' 7,777 元 以上資料僅供參考', ' 7,777 元 者', ' 7,777 至 115/01/20 止', ' 7,777 ~ 2026-01-20', ' 7,777 至 1 月 20 日', '/最低：77/7', '/最低：7/777', '\n115/01/20 7,777', '\n1. 7,777']) {
    assert.equal(extractStatementDue(`${D}${after}`), after.startsWith('/') ? Number(/\d+/.exec(after)) : 7777, after);
  }
  for (const line of ['為 7,777 元整', ' 小姐您好 7,777', ' Total 7,777', '/最低應繳金額：7,777/777', '如下：7,777 元', ' 7,777 元 時間 10:20', ' 7,777 元 時免繳', ' 7,777 時，無須繳款', ' 7,777 元，請按時繳款', '（註 2）：7,777。', '\nNT$ 7,777', '為\n7,777 元', `${'字'.repeat(14)}7,777`]) {
    assert.equal(extractStatementDue(`${D}${line}`), 7777, line);
  }
  assert.equal(extractStatementDue(`${D} 0 115/02/05`), 0, '真的是 0，後面那一欄是日期');
  for (const line of [' 7.50', '為 7.50 元']) assert.equal(extractStatementDue(`${D}${line}`), 7.5, '小數點不是條列的編號');
  for (const line of ['(1,200)', '(1,200) 0', '（ 1,200 ）7']) assert.equal(extractStatementDue(`${D} ${line}`), 1200, `括號裡只有數字的不是附註：${line}`);
  assert.equal(extractStatementDue(`本期帳單金額 5,000\n${D} -1,200`), -1200, '溢繳的負數也是金額欄');
  for (const far of [' '.repeat(15), '字'.repeat(15)]) assert.equal(extractStatementDue(`${D}${far}7,777`), null, '隔了 15 個字的不猜');
});

test('extractStatementDue：短日期、沒補零的年月日，前後的字要認得才算日期：中文字一個一個試過，沒列進來的都照舊當金額（FIN-254）', () => {
  for (let code = 0x4e00; code <= 0x9fff; code++) {
    const word = String.fromCharCode(code), day = '前內底日止起'.includes(word), before = '於在自至到日期限份則設者逾'.includes(word);   // 「者、逾」本來就是說明的開頭，不是因為日期
    for (const [date, n] of /** @type {const} */ ([['7 / 12', 7], ['115/12/20', 115]])) {
      assert.equal(extractStatementDue(`${D} ${date} ${word}`), day ? null : n, `後面是「${word}」`);
      assert.equal(extractStatementDue(`${D} ${date}${word}甲乙`), n, `後面是「${word}」再接別的字`);
      assert.equal(extractStatementDue(`${D}${word}${date}`), before ? null : n, `前面是「${word}」`);
    }
    assert.equal(extractStatementDue(`${D}及甲${word} 7 / 12日`), '於在自至到額款費息請必應須需遲晚逾'.includes(word) ? null : 7, `第二欄的名字最後是「${word}」`);
  }
});

test('extractStatementDue：「1/12」這種短日期，「日」比「月」大的不當成金額，其餘照舊讀（FIN-254）', () => {
  const two = (/** @type {number} */ n) => String(n).padStart(2, '0');
  for (let m = 1; m <= 12; m++) for (let d = 1; d <= 31; d++) for (const day of [`${m}/${d}`, `${two(m)}/${two(d)}`, `${m} / ${d}`, `${m}／${d}`]) {
    for (const line of [`${D} ${day} 扣款`, `說明：${D}，${day}`]) assert.equal(extractStatementDue(line), d > m ? null : m, line);
    assert.equal(extractStatementDue(`${D}/紅利折抵金額：${day}`), m, `欄位名寫了第二欄是什麼：${day}`);
  }
  for (const line of ['0/5', '13/20', '0/2026']) assert.equal(extractStatementDue(`${D} ${line}`), Number(line.split('/')[0]), `沒有這個月份：${line}`);
});

test('extractStatementDue：用斜線連著印兩三個數字，看得出第一個是金額的，不當成日期（FIN-254）', () => {
  const more = '\n本期帳單金額 3,000 元起可申請分期';   // 沒讀到的話，會改拿這一句的 3,000
  for (const [want, forms] of /** @type {[number, string[]][]} */ ([
    // 欄位名寫了第二欄、第三欄是什麼
    [7, ['/紅利折抵金額：7 / 12', '／最低：7／12', '/繳款日：7 / 12', '／繳款日：7 / 12', '/自動扣繳日：7 / 12', '/繳款日：7 / 12日', '、繳款日：7 / 12', '及繳款日：7 / 12', '與繳款日：7 / 12', '和繳款日：7 / 12', '/繳款截止日：7 / 12/20', '/繳款年月：7 / 12/2026', '/帳單年度：7/2026', '、紅利折抵金額：7/12', '及紅利折抵金額 7/12', ' 紅利折抵金額 7/12', '(紅利折抵)：7/12']],
    [7, ['及繳款日：7 / 12日', '及 繳款日：7 / 12日', '、繳款截止日：7 / 12日前繳清', '與帳單週期：7 / 30日', '和自動扣繳：7 / 12日', '及計息天數 7 / 30日', '及繳款期限為 7 / 12日', ' 繳款日：7 / 12', ' 繳款日：7 / 12日']],
    [115, ['/最低/額度：115/12/7', '/最低/繳款截止日：115 / 12 / 20', ' 最低 額度 115/12/20', '及最低及額度 115/12/20', ...'及、與和'.split('').map(and => `${and}繳款期限：115/12/20`)]], [115.12, ['/最低/額度：115.12.7', ' 115.12.20.5']],
    // 有幣別
    [7, ['/繳款截止日：NT$7 / 12/20', '：NT$7 / 12日', '：NT$7/12', ' $7/12', ' ＄7/12', ' TWD 7/12', '（新臺幣）：7/12', '(元) 7/12', '（元）為 7/12', ' 7/12元', ' 7/12 元', ' 7/2026 元', ...['$', '＄', '￥', 'TWD', 'ＮＴＤ', '新臺幣', '元'].map(unit => `（${unit}）繳款日：7 / 12`)]], [115, [' NT$115/12/20', ' 115/12/20 元']],
    // 後一個數字有單位，或後面是別欄的字
    [7, [' 7 / 12 月 20 日', ' 7/12 月20日', ' 7 / 2026 年 1 月 5 日', ' 7 / 12 萬', ' 7/12萬', ' 7/12%', ' 7 / 12 點', ' 7 / 12 天', ' 7 / 12 個月', ' 7 / 12日圓', ' 7 / 12 日幣', ' 7 / 12 美元', ' 7 / 12 USD', ' 7/7 前次餘額 0', ' 7 / 12 前期餘額 0', ' 7 / 12 內扣費用', ' 7 / 12 王小明', ' 7 / 12 最低應繳金額 7', ' 7 / 12 繳款截止日 115/02/05', ' 7 / 12 結帳日 1/20', ' 7 / 12 扣款帳號', ' 7 / 12 自動扣繳帳號', ' 7 / 12 請款日', ' 7 / 12 起息日', ' 7 / 12 萬事達卡', ' 7 / 12（註1）', ' 7 / 12（含年費）']],
    [115, [' 115/12/20 萬', ' 115/12/20%', ' 115/12/20 點', ' 115/12/20期', ' 115 / 12 / 20 期', ' 115/12/20 前期餘額 0', ' 115/12/20 王小明']],
    // 後面還有數字：第三欄、千分位、小數，或後一個數字自己就是日期
    [7, [' 7 / 12/20', ' 7／12／20', '、繳款截止日：7 / 12/20', ' 7/12/20,000', ' 7/12/2026/5', ' 7 / 12月20日', ' 7 / 2026年1月5日', ' 7/12,345', ' 7/12.50', ' 7/2026.50']], [7, [' 7/7 前期餘額 0', ' 7/7 內含費用', ' 7/32', ' 7/1200', ' 7/1926', ' 7 / 12/2026', ' 7/12 / 2026', ' 7 / 12 期', ' 7/12期']], [777, [' 777/7/7']], [150, [' 150/10/5']], [99, [' 99/12/7']], [1926, [' 1926/2/5']], [115, [' 115/13/7', ' 115/0/7', ' 115/12/32', ' 115/12/0', ' 115 - 10 - 5', ' 115 - 10 - 5 = 100', ' 115 / 02/05', ' 115/02 / 05', ' 115 / 2/5', ' 115/12/20/5', ' 115/12/20 / 5', ' 115/12/20,000', ' 115/12/1,000', ' 115/12/20.50']],
    ...[0, 1, 15, 16, 17, 18, 40].map(n => [7, [` 7${' '.repeat(n)}/12,345`, ` 7${' '.repeat(n)}/12.50`, ` 7${' '.repeat(n)}/12${' '.repeat(n)}/20`, ` 7${' '.repeat(n)}/12${' '.repeat(n)}元`]]),
  ])) for (const form of forms) for (const tail of ['', more]) assert.equal(extractStatementDue(D + form + tail), want, form + tail);
});

test('extractStatementDue：金額旁邊的字剛好跟說明很像，還是照樣讀到金額（FIN-254）', () => {
  // 每一行＝要讀到的數字，和它印在欄位名後面的樣子
  for (const [want, forms] of /** @type {[number, string[]][]} */ ([
    [1200, ['：(NT$ 1,200) 100', '：(1,200元) 100', '：($1,200) 115/02/05', '（共 1,200 元）7']],
    [7777, ['，TWD 7,777', '，nt$ 7,777', '，合計 7,777', '，共計：7,777', '，應繳 7,777 元', '，含年費 7,777 元', '含違約金 7,777 元', '，含利息及違約金 7,777', '，違約金另計 7,777 元', ' 持卡者 7,777', '含逾期款 7,777', '之合計 7,777 元', '。7,777', '。。。7,777',
      '> 7,777', ' => 7,777', ' <7,777>', ' 陳若涵 小姐 7,777', ' 林怡如 7,777', ' 如意卡 7,777', '（不足者另計） 7,777', ' 7,777 元 至 20 日止', ' 7,777 ~ 20 日', ' 7,777 元至 1/20 止', ' 7,777元時間 10:20', ' 7,777元時段', ' 7,777時分', ' 7,777元時限 115/02/05', ' 7,777元時尚卡',
      ' 7,777元以上資料僅供參考', ' 7,777元以上 各項', ' 7,777元以下空白', ' 7,777 以上', ' 7,777. 最低應繳金額 777.', ' 7,777/777', ' 7,777 ％，加計費用', ' 7777 ％，加計費用', ' 7,777 元（計算方式見背面）', ' 7,777 萬事達卡', '\n未繳清者將計收循環利息。請準時繳款 7,777', '\n未繳清者將計收循環利息；請準時繳款 7,777', '\n新臺幣壹萬元整以內之應付金額 7,777', '\n,7,777', '\n, 7,777', '\n7,777 , 元', `${'字'.repeat(14)},7,777`]],
    [7, ['/最低：7/1,000', '/最低：7/7', '/最低：7/7 前期餘額 0', '/最低：7/7 內含費用', '/額度：7/20,000', '/額度：7/200', '/額度：7/20.50', '/最低/循環：7/7/7', ' 7.最低應繳金額 7', ' 7 元 2 月 5 日']],
    [777, ['/最低/循環：777/7/7', '/最低/循環：777/77/7']], [150, [' 150 - 10 - 5']], [777, [' 777 萬事達卡', ' 777萬事達卡', ' 777 千禧卡', ' 777 萬 事達']], [115, ['/最低/循環：115/13/7', '/最低/循環：115/12/77', '/最低/循環：115/12/0', '/最低/循環：115/12/100', '/最低/額度：115/12/20,000', '/最低/額度：115/12/1,000', '/最低/循環：115/12/20.50']], [2026, ['/最低/額度：2026/02/15,000']],
    [10, ['/最低：10/1,000', '/最低：10/10', '/最低：10/10 元']], [13, ['/最低：13/20']],
  ])) for (const form of forms) assert.equal(extractStatementDue(D + form), want, form);
  for (const before of ['林怡如 ', '林怡如', '林 怡 如 ', '陳 若 ', '林怡如您的', '親愛的林怡如您好，您的', ...'○◯●□OＯXＸ*＊'.split('').flatMap(mark => [`林${mark}如您`, `林${mark}如：`]), '張*若：', '歐○○如您的', '林 怡 如：', '林 怡 如: ', '陳 若：您的', '歐 ○○ 如：', '比例 ', '條例：', '最 低 繳 款 比 例 ', '最 低 繳 款 比 例：', '3.結帳 ', '6.結帳 ',
    ...['如您 ', '若您的 ', '倘 ', '倘若 ', '假設 ', '例如 ', '舉例說明 ', '範例 '].map(left => `帳單內容有疑問請洽客服。${left}`)]) assert.equal(extractStatementDue(`${before}${D} 7,777. 最低應繳金額 777`), 7777, `前面是「${before}」`);
  for (const line of [`以${D} 7,777 元繳納`, `以${D} 7,777 元繳納。計算方式見背面`, `以下是${D} 7,777 元，計算方式見背面`]) assert.equal(extractStatementDue(line), 7777, `不是拿來試算的：${line}`);
  assert.equal(extractStatementDue(`6.${D} 7 元`), 7, '上一號剛好是 6，後面不是條列的寫法');
});

test('extractStatementDue：不成數字的、大到不能算的，當作讀不到，不會變成別的值（FIN-254）', () => {
  const head = '上期應款總額 本期累計應繳金額\n100 ', huge = '9'.repeat(310);
  for (const text of [`${head}-,`, `${head},`, `${head}${huge}`, `${D}\n-,`, `${D}\n${huge}`, `${D} ${huge}`, `${D} -,`, `${D}, 請儘速繳納`]) assert.equal(extractStatementDue(text), null, text.slice(0, 40));
  assert.equal(extractStatementDue(`${head}7,777 ,`), null, '欄位與數字要一樣多：單獨一個逗點也佔一欄，多出來就不猜');
});

test('extractStatementDue：金額後面一長串空白，不燒 CPU（後面只看一小段）', () => {
  // 純計算、沒有 I/O。壞法＝整段都看：一萬五千個空白量到 746–772ms，門檻離它 7 倍；只看一小段的量到 11ms 以內
  assert.ok(cpuMs(() => extractStatementDue(`${D} 0${' '.repeat(15000)}x`)) < 100);
});

test('自主體檢｜extractStatementMonth：「上期／下次結帳日」不可劫持期別', () => {
  assert.equal(extractStatementMonth('上期結帳日：115/01/04 本期結帳日：115/02/04'), '2026-02', '要取本期、不是最早出現的那個');
  assert.equal(extractStatementMonth('下次結帳日 115/03/05 本期結帳日 115/02/04'), '2026-02');
  assert.equal(extractStatementMonth('結帳日 2026/02/02'), '2026-02', '裸「結帳日」照常可用');
  assert.equal(extractStatementMonth('上期結帳日：115/01/04 繳款截止日'), null, '只有上期＝寧可讀不到（退推估），不可標成上一期');
});

test('自主體檢｜rocToIso 真日曆驗證：假日期回 null，不流進交易毒死整批匯入', async () => {
  const { rocToIso } = await import('../lib/statement.js');
  assert.equal(rocToIso('115/13/45'), null, '13 月 45 日不存在');
  assert.equal(rocToIso('1150632'), null, '6 月 32 日不存在');
  assert.equal(rocToIso('115/06/02'), '2026-06-02', '真日期照常');
  assert.equal(rocToIso('1160229'), null, '2027 非閏年無 2/29');
});

test('自主體檢｜origFromStmtRef：剝掉同帳單重複消費的序號段 #N，原文正確', async () => {
  const { origFromStmtRef } = await import('../lib/statement.js');
  assert.equal(origFromStmtRef('c1|2026-07-01|100|星巴克'), '星巴克', '一般 4 段照舊');
  assert.equal(origFromStmtRef('c1|2026-07-01|100|星巴克|#2'), '星巴克', '第 2 筆的序號段要剝掉');
  assert.equal(origFromStmtRef('c1|2026-07-01|100|A|B|#3'), 'A|B', '原文本身含 | 時，只剝末段序號');
  assert.equal(origFromStmtRef('c1|2026-07-01|100|#2'), '#2', '4 段時末段是說明本身（不是序號），不可誤剝');
});

test('退款配對身分：彙總鑰匙（加油站／停車費）不可讓不同店家錯配（Codex 複審 2026-07-26）', () => {
  // 病根：退款配對用 [卡片, storeKey, 金額] 找「退款日前最近的同額消費」，而加油站／停車費是**彙總鑰匙**
  // → 退 6/1 嘟嘟房那筆，卻可能被算到 7/9 普客二四頭上。實測確認加油站的錯配在 main 上早就存在。
  // 修法：配對改用「清理後的顯示名」當細身分；同一站仍配得到，不同站配不上＝列未對應（無法證明就不猜）。
  const A = '嘟嘟房-台北101', B = '聯信-台灣普客二四股份有A0145 TAIPEI';
  assert.notEqual(refundPairKeyOf(A), refundPairKeyOf(B), '不同停車場不可共用配對身分');
  assert.equal(refundPairKeyOf(A), refundPairKeyOf('嘟嘟房-台北101'), '同一場＝同一把（同店退款仍配得到）');
  assert.notEqual(refundPairKeyOf('中油-泰山站(D2158)TAIPEI'), refundPairKeyOf('台亞林口中山站'), '不同加油站不可共用');
  assert.equal(refundPairKeyOf('中油-泰山站(D2158)TAIPEI'), refundPairKeyOf('中油-泰山站(D2158)TAIPEI'));
  // 彙總鑰匙本身（手動記帳或救不回原文）＝證明不了 → 不配對
  assert.equal(refundPairKeyOfStoreKey('加油站'), '');
  assert.equal(refundPairKeyOfStoreKey('停車費'), '');
  assert.equal(refundPairKeyOfStoreKey('統一超商'), '統一超商', '非彙總鑰匙照舊可配');
  // 非彙總店家維持原本的品牌鑰匙（Klook 這類退款照舊配得到）
  assert.equal(refundPairKeyOf('統一超商-百福A2716 TAIPEI'), '統一超商');
  assert.equal(refundPairKeyOf('KLOOK TRAVEL'), storeKeyOf('KLOOK TRAVEL'));
});

test('停車顯示名：付款方式／方案名不是地點（Codex 複審 2026-07-26）', () => {
  const note = (desc) => applyDisplayLabels(cleanStore(desc), { desc, subcategory: categorize(desc)[1] });
  // 判不出地點就退回品牌（同加油站「認不出分店就用品牌」的規矩）
  assert.equal(note('嘟嘟房-線上支付'), '停車費（嘟嘟房）');
  assert.equal(note('台灣普客二四-信用卡繳費'), '停車費（台灣普客二四）');
  assert.equal(note('俥亭停車-月租'), '停車費（俥亭停車）');
  // ⚠️ 真地點不可被誤殺
  assert.equal(note('嘟嘟房-台北101'), '停車費（台北101）');
  assert.equal(note('台灣普客二四-林口文化二路'), '停車費（林口文化二路）');
  assert.equal(note('嘟嘟房-信義威秀'), '停車費（信義威秀）');
});
