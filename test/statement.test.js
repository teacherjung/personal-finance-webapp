// 帳單解析器的「自動考試」：把消費分類與店名清理的規則鎖住，改壞任何一條都會考不過。
// 跑法：npm test（用 Node 內建測試工具，零相依）。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { categorize, cleanStore, normalizeDesc, storeKeyOf, storeKeyOfName, origFromStmtRef, isPlatformArtifactName, applyDisplayLabels, stripDisplayLabels, refundPairKeyOf, refundPairKeyOfStoreKey, extractStatementMonth, extractStatementDue } from '../lib/statement.js';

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
  const rows = '06/21 全聯 700\n'.repeat(200);
  assert.equal(extractStatementMonth(`${rows.slice(0, 1500)}帳單結帳日：115/06/21`), null, '前 1500 字之外不看');
  assert.equal(extractStatementMonth(`${rows.slice(0, 1480)}帳單結帳日：115/06/21`), '2026-06', '對照：還在前 1500 字裡');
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
  assert.equal(extractStatementDue(xlsx), 23456, '「新臺幣」前綴在 14 字窗內，同行版面直接讀');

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

test('自主體檢｜extractStatementMonth：「上期／下次結帳日」不可劫持期別', () => {
  assert.equal(extractStatementMonth('上期結帳日：115/01/04 本期結帳日：115/02/04'), '2026-02', '要取本期、不是最早出現的那個');
  assert.equal(extractStatementMonth('下次結帳日 115/03/05 本期結帳日 115/02/04'), '2026-02');
  assert.equal(extractStatementMonth('結帳日 2026/02/02'), '2026-02', '裸「結帳日」照常可用');
  assert.equal(extractStatementMonth('上期結帳日：115/01/04 繳款截止日'), null, '只有上期＝寧可讀不到（退推估），不可標成上一期');
});

test('extractStatementMonth：別期字和結帳日標籤之間隔著空白、標點、括號、「帳單」、換行，都不算這一期；後面的年月規則也不撿回來', () => {
  const others = ['下期帳單結帳日', '下期 結帳日', '下期 帳單 結帳日', '下 期 結帳日', '上期帳單結帳日', '次期\u3000結帳日', '下期帳單日期',
    '下期：帳單結帳日', '（下期）帳單結帳日', '【下期】結帳日', '下期-帳單結帳日', '下期／結帳日', '下期 | 帳單結帳日', '下期（11月）帳單結帳日',
    '下期帳單（11月）結帳日', '下一期帳單結帳日', '下次帳單結帳日', '下個月帳單結帳日', '次月結帳日', '帳單結帳日（下期）', '結帳日 下期',
    '前期帳單結帳日', '前次 結帳日', '您的下期結帳日', '預計下期帳單結帳日', '下期預計結帳日', '下期帳單預估結帳日', '帳單結帳日（下期預定）', '下期\n帳單結帳日', '【下期】\n 結帳日', '感謝您。下期：帳單結帳日'];
  for (const label of others) for (const date of ['115/11/04', '115年11月04日', '2026.11.04', '115年11月']) {
    const field = `${label}：${date}`;
    assert.equal(extractStatementMonth(field), null, `${field}｜單獨出現＝讀不到，不是標成那一期`);
    assert.equal(extractStatementMonth(`${field}\n帳單結帳日：115/10/04`), '2026-10', `${field}｜後面那個才是這一期`);
    assert.equal(extractStatementMonth(`帳單結帳日：115/10/04\n${field}`), '2026-10', `${field}｜印在後面也一樣`);
    assert.equal(extractStatementMonth(`${field}\n2026/10 信用卡明細`), '2026-10', `${field}｜標題的年月照用`);
  }
  // 帳單年月欄、標題那兩條規則也一樣：剔掉的日期不可以從旁邊的字撿回來
  for (const text of ['帳單期別 下期結帳日：115/11/04', '下期結帳日：115/11 帳單']) assert.equal(extractStatementMonth(text), null, text);
  for (const text of ['帳單期別 115/11/04', '結帳：115/11 帳單']) assert.equal(extractStatementMonth(text), '2026-11', `${text}｜對照：沒有別期字，這兩條規則讀得到`);
  // 技術裁示給的反例：多一個冒號就把下一期讀成這一期
  assert.equal(extractStatementMonth('下期：帳單結帳日：115年11月04日\n本期結帳日：115/10/04\n繳款截止日：115/10/20'), '2026-10');
});

test('extractStatementMonth：結帳日後面緊接的括號寫著別期才剔掉；括號裡另外講下一期的日期不影響前面那個', () => {
  for (const field of ['帳單結帳日：115/11/04（下期）', '帳單結帳日：115年11月04日【下期帳單】', '結帳日 115/11/04 (下期)', '帳單結帳日：115/11/04（下期預定）',
    '帳單結帳日：115/11/04（下期，供參考）', '結帳日：115/11/04（下期結帳日）']) {
    assert.equal(extractStatementMonth(field), null, field);
    assert.equal(extractStatementMonth(`${field}\n結帳日：115/10/04`), '2026-10', field);
  }
  assert.equal(extractStatementMonth('帳單結帳日：115/10/04（下期：115/11/04）'), '2026-10');
  assert.equal(extractStatementMonth('帳單結帳日：115/10/04（下期結帳日 115/11/04）'), '2026-10');
  // 括號裡有「次月」「上期」，講的是別的事：日期照收
  for (const note of ['繳款日為次月', '繳款日為次月10日', '上期帳單已繳清', '不含上期帳單']) assert.equal(extractStatementMonth(`帳單結帳日：115/10/04（${note}）`), '2026-10', note);
});

test('extractStatementMonth：同一行印好幾欄，「（上期）」只貼著前面的日期就是前面的，只貼著後面的標籤就是後面的', () => {
  for (const [word, day] of [['上期', '115/09/04'], ['下期', '115年11月04日']]) for (const own of ['帳單結帳日：115/10/04', '結帳日：115年10月04日', '帳單日期 115/10/04']) {
    for (const text of [`結帳日：${day}（${word}） ${own}`, `結帳日：${day}【${word}】\u3000${own}`, `${own} （${word}）結帳日：${day}`, `${own}\u3000【${word}】帳單結帳日：${day}`]) {
      assert.equal(extractStatementMonth(`繳款截止日：115年11月02日\n${text}`), '2026-10', text);
    }
  }
  assert.equal(extractStatementMonth('結帳日：115/08/04（前期） 結帳日：115/09/04（上期） 帳單結帳日：115/10/04'), '2026-10', '前面有兩欄都帶括號');
  assert.equal(extractStatementMonth('帳單結帳日：115/10/04 （下期）帳單日期：115/11/04'), '2026-10');
  for (const gap of ['、', '｜', '，', ' / ']) assert.equal(extractStatementMonth(`結帳日：115/09/04（上期）${gap}帳單結帳日：115/10/04`), '2026-10', gap);
  // 兩邊都貼著、兩邊都隔開：分不出是誰的，兩欄都不收
  for (const text of ['結帳日：115/09/04（上期）帳單結帳日：115/10/04', '結帳日：115/09/04 （上期） 帳單結帳日：115/10/04']) assert.equal(extractStatementMonth(text), null, text);
});

test('extractStatementMonth：剔掉別期不可以連累正常表頭', () => {
  for (const text of ['本期 結帳日：115/10/04', '上期 本期結帳日：115/10/04', '上期應繳 1,200 帳單結帳日：115/10/04', '已繳清上期帳單。帳單結帳日：115/10/04',
    '已繳清上期帳單，帳單結帳日：115/10/04', '繳款日為次月，結帳日：115/10/04', '繳款日為次月 結帳日：115/10/04', '上期\n本期結帳日：115/10/04', '上期應繳 1,200\n帳單結帳日：115/10/04', '上期\n持卡人 帳單結帳日：115/10/04',
    '上期結帳日：115/09/04 帳單結帳日：115/10/04', '下期結帳日 115年11月04日 結帳日 115年10月04日', '本期結帳日 下期結帳日\n115/10/04 115/11/04',
    '帳單結帳日 繳款截止日\n115/10/04 115/10/20', '帳單結帳日\n115/10/04', '帳單結帳日 115 / 10 / 04', '115年09月 消費明細\n帳單結帳日：115年10月04日',
    '結帳日：115/09/04 帳單結帳日：115/10/04', '當期結帳日：115年10月04日', '當期帳單結帳日：115/10/04']) assert.equal(extractStatementMonth(text), '2026-10', text);
  assert.equal(extractStatementMonth('分期結帳日：115/08/04\n2026/10 信用卡明細'), '2026-10', '「分期結帳日」這類不是帳單的結帳日');
  assert.equal(extractStatementMonth('帳單結帳日：115/13/04\n2026/10 信用卡明細'), '2026-10', '月份不合理就換下一條規則');
  // 兩個標籤疊在一起、日期在下一行：後面那個是「帳單結帳日」這一類時照它算，排在後面別處印的前面
  for (const first of ['結帳日 ', '結帳日\n', '分期結帳日\n']) for (const [second, later] of [['帳單結帳日', '帳單日期'], ['本期結帳日', '帳單日期'], ['帳單日期', '帳單結帳日']])
    assert.equal(extractStatementMonth(`${first}${second}\n115/10/04\n${later}：115/11/02`), '2026-10', `${first}${second}`);
  // 前一個標籤空著：日期是後面那個標籤的，不可以借
  for (const gap of [' ', '\n']) {
    assert.equal(extractStatementMonth(`結帳日${gap}下期結帳日：115/11/04`), null);
    assert.equal(extractStatementMonth(`下期結帳日${gap}帳單結帳日：115/10/04`), '2026-10');
  }
});

test('extractStatementMonth：結帳日印成年月日，前後和中間沒有別的字才收；帳單自己印的年月優先', () => {
  // 前面那一行的 9 月是對照：沒收下結帳日的話，會讀成最前面出現的那個年月
  const early = '消費期間：115年09月05日至115年10月04日\n';
  assert.equal(extractStatementMonth(early), '2026-09', '對照');
  for (const field of ['帳單結帳日：115年10月04日', '結帳日 115年10月04日', '結帳日：民國115年10月4日', '結帳日：115年10月04日（五）', '結帳日：115年10月04日 (星期日)', '結帳日：115年10月04日，感謝您',
    '結帳日：115年10月04日 循環利率 15%', '結帳日：115年10月04日 繳款截止日：115年11月20日', '本期 結帳日：115年10月04日', '感謝您。結帳日：115年10月04日', '持卡人 本期結帳日：115年10月04日'])
    assert.equal(extractStatementMonth(early + field), '2026-10', field);
  // 有別的字就當沒看到。收下的話，帳單標題、帳單年月欄讀對的年月會被改成 11 月或隔年 2 月
  const odd = ['結帳日：\n繳款截止日：115年11月10日', '結帳日：繳款截止日：115年11月10日', '您的結帳日自116年02月01日起調整', '新的結帳日：116年02月01日', '結帳日：116年02月01日起改為每月1日', '結帳日：115年11月25日（預定）',
    '結帳日：115年11月25日 （下期另行通知）', '下下期結帳日：115年11月25日', '帳單日期：115年11月01日', '結帳日 繳款截止日\n115年11月10日 115年10月25日', '本期結帳日：115年11月25日（預定）'];
  for (const line of odd) {
    assert.equal(extractStatementMonth(`115年10月份 信用卡帳單\n${line}`), '2026-10', `${line}｜標題`);
    for (const month of ['帳單年月：115/10', '帳單月份：115年10月']) for (const text of [`${month}\n${line}`, `${line}\n${month}`]) assert.equal(extractStatementMonth(text), '2026-10', text);
  }
  // 不收的只是「結帳日」這個身分，那幾個字還在：表頭沒有別的年月時，後面的規則照樣讀得到
  for (const line of ['帳單日期：115年11月01日', '您的結帳日自115年11月01日起調整']) assert.equal(extractStatementMonth(line), '2026-11', line);
  assert.equal(extractStatementMonth('帳單結帳日：115年11月04日\n帳單年月：115/10'), '2026-10', '帳單年月欄排在年月日寫法的結帳日前面');
  assert.equal(extractStatementMonth('帳單結帳日：115/11/04\n帳單年月：115/10'), '2026-11', '對照：印成斜線的照舊以結帳日為準');
  assert.equal(extractStatementMonth('結帳日：115/10/04\n帳單結帳日：115年11月04日'), '2026-10', '兩種寫法都印：照舊用斜線那個');
});

test('extractStatementMonth：年、月、日的數字不跨行拼，四條規則都一樣', () => {
  for (const text of ['帳單結帳日：115/\n11/04 活動', '帳單結帳日：115/11/\r\n04 活動', '帳單結帳日：115年\n11月04日 活動', '帳單年月：115/\n11', '115年\n11月份 帳單',
    '115/\n11 信用卡明細']) {
    assert.equal(extractStatementMonth(text), null, text);
    assert.equal(extractStatementMonth(`${text}\n結帳日：115/10/04`), '2026-10', `${text}｜用下一個完整的`);
  }
  assert.equal(extractStatementMonth('帳單結帳日：115年10月\n04日'), '2026-10', '年和月在同一行就夠定期別');
  assert.equal(extractStatementMonth('115/結帳日（下期）：115/11/04 10 信用卡明細'), null, '剔掉中間那一處之後，前後的數字也不可以黏成一個年月');
});

test('extractStatementMonth：標題的年月不可以是完整日期的前兩段（月份兩位數時也一樣）', () => {
  for (const text of ['2026/11/04 帳單', '繳款截止日：115/10/20 帳單金額 700']) assert.equal(extractStatementMonth(text), null, text);
  assert.equal(extractStatementMonth('2026/11 帳單'), '2026-11');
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
