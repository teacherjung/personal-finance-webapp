# 進度回報的寫法、給他看的樣子與發出前的核對（本文 J1）

回報只有這一套規矩：內容一律照七段寫，差別只在怎麼給 **擁有者** 看（**擁有者** 2027-01-02）。這一支做完、又有看得到的改變，就把前六段畫成圖，`要你裁示的` 在圖下面用字再寫一遍；其他時候用字。

七段的標籤、順序、空段寫什麼，以本文 J1 為準；最後一行「進度摘要」怎麼寫、摘要怎麼維護，以本文 J5 為準。這裡只放本文沒寫的細節與發出前的核對，不複述。

## 寫什麼（用字、畫成圖都一樣）

- 被問進度（「好了沒」「做到哪」）也算進度回報，照七段寫；不是進度的解釋、確認、選項，直接答
- 七個標籤各自一行，用【】框起來（例如【目標】），不加圖示，照 J1 的順序；段與段之間空一行
- 每一段的內容一律寫成清單（`- `），只有一條也是；子項目縮排成第二層（畫面上是空心圓點）。例外兩個：`要你裁示的` 的題目與選項（寫法在下面那一條）、最後一行「進度摘要」（照 J5），都不加清單符號
- 寫短（**擁有者** 2026-12-23）：一條只講一件事，講不完就拆成幾條；一句盡量在 30 個字以內（實作者訂的參考值，不是原話）
- 前六段裡，已經隱含的不寫：寫了「已合併」，就不再寫複審通過、沒有發現、雲端全過；只有沒過、沒做、或要他知道的才寫。`附件` 照 J1，結論留言的連結照放
- 被攔截器擋下過（照 J1）：複審者、掃描者、助手被擋的，由回報的那一方代寫；不照七段的回覆，結尾也補一句
- 合併指令如果紅過：在 `要你注意的` 寫第幾趟、紅在哪一道（不另貼留言）
- `達成了沒有`：寫實際做到哪一步；還沒達成，第一句寫 `還沒`，標籤不換；下一步在等誰、做什麼，也寫在這一段
- `要你裁示的`：題目、選項、建議全寫在這一段底下；不寫「見最後一段」，也不把問題另外放到回報結尾（**擁有者** 2026-12-19）
- 要 **裁示者** 決定的問題：題目用 `①`、`②`… 開頭，選項用 `a）`、`b）`… 開頭，各自一行，前面不加清單符號；題目跟第一層圓點對齊，選項跟第二層空心圓點對齊（**擁有者** 2026-12-24）。選項之後空一行，再把「量到的」「推論的」寫成清單。不只一題時，下一題之前也空一行。每一題的形狀照 I1，要附的留言網址見 `templates/ruling-record.md`
- 審查點用編號清單（`- ①`、`- ②`…）
- 前六段裡的審查點只寫一句白話判定（逐條對帳照 J1 放 `附件`）
- 一次報好幾件事：在同一套七段裡按主題歸類，每件講它對 **裁示者** 有什麼用；其餘細節他問才講（J2 要照報的照報）
- 用字寫的每個連結、留言編號（`附件` 裡的、接在題目後面的都算），發出前實際打開查一次；查不到照 J4 寫 `沒量過`，不憑印象寫

## 怎麼給擁有者看

- 做完的回報（已合併的那一次），這一支有看得到的改變（畫面、字、操作步驟）：前六段畫成圖；圖後面用字接三樣，照這個順序：`要你裁示的`（整段再寫一遍）、`附件`、最後一行「進度摘要」
- 其他回報（還沒做完、被問進度、只改規矩、工具、考題）：七段都用字
- 該畫成圖卻做不出圖：七段都用字，在 `要你注意的` 寫沒有圖和原因；他看過圖之後才改的地方，照樣在那一段用字寫出來：哪裡、他上次看的是什麼、做好的是什麼（這一點是實作者補的，不是原話）

用字的時候：

- 標籤不加粗體
- 【要你裁示的】這個標籤、題目、選項的行尾都留兩個半形空格，畫面才會各自一行
- 題目前面放一個全形空格，選項前面放三個全形空格加一個半形空格，才對得齊。全形空格不能換成半形（行首的半形空格，畫面會吃掉）。太長而換行時，第二行會回到最左邊，所以題目與選項寫短，細節放下面的清單

畫成圖的時候：

- 抄最下面的底稿改，不另外設計：每張 16:10（截圖單獨一張的那種例外）、深灰底、淺灰字，字同一種字體、同一種大小；標籤用粗體，每一處那一句不用；截圖外面一圈細黑線
- `有什麼改變` 一處一句，寫成 `[第一處] …`、`[第二處] …`；沒有圖的改變也編號，同一份回報裡號碼不重複；有圖的那一處，前後對照接在那一句下面
- 一張放不下就多一張，不縮小字；同一處的字和圖放在同一張（截圖放不下的那一處照下一條）；同一段接到下一張時，標籤後面加「（續）」
- 截圖也不縮小（**擁有者** 2027-01-02）。先裁到只剩要看的那一塊；裁完放進去還是放不下、或會變小的（例如整個手機畫面、寬的電腦畫面），前後對照單獨一張，照閱讀順序接在後面：
  - 那一處（或那一題）的字寫完，最後一條寫「圖示在下一張」，就換張；下一張就是它的前後對照
  - 單獨那張多高多寬照截圖；上面只寫 `[第一處]` 與左右兩邊的標籤，不重複那一句
  - 其餘的字從再下一張接著寫
- 題目與選項照樣畫在圖裡。題目只要畫進圖裡，圖下面就用字把 `要你裁示的` 整段再寫一遍（**擁有者** 2027-01-02：他常要選取、複製那一段的字，圖裡的字選不到）：
  - 圖照舊，不因為下面有字就少畫；下面的字跟圖上一樣（只有下面這兩點不同），排法照上面「用字的時候」
  - 前後對照不再放一次；圖上寫「圖示在下一張」的，下面改寫成是第幾張圖（例如「圖示在第 5 張」）
  - 圖裡的連結點不開，所以題目留痕的連結接在下面用字的題目後面
  - 沒有要裁示的，下面也寫 `沒有`（這一點是實作者補的，不是原話）
- 圖和圖中間不夾字，也不另外加說明字；圖只在對話裡給，不貼到PR
- 傳之前，在同一步把整份圖全部打開看過：字有沒有被切掉、內容對不對。在Claude的桌面程式裡，這些圖會排成一排，他點開能用鍵盤左右換張（他 2027-01-02 試過）。傳的時候也一次一起傳

## 前後對照怎麼畫（請他決定、做完的回報，同一種畫法）

- 都用最下面那一份底稿；左邊「現在」、右邊「改成」：同一個畫面、同一份假資料，不放真資料（畫法是實作者整理的，不是原話）
- 「改成」那邊，新的地方用框圈起來；每一處上面一句短標題（`[第一處] …`、`[第二處] …`）
- 截圖不縮小，放不下就單獨一張（寫法在上面「畫成圖的時候」）。前面沒有寫那一處的圖時（例如題目用字寫、只附對照圖），那一句短標題直接寫在單獨那張上面（這一句是實作者補的，不是原話）
- 請 **擁有者** 決定看得到的改變時（畫面、字、操作步驟），題目附前後對照圖（**擁有者** 2026-12-30）：圖跟題目同一次給；題目用字寫，照圖的順序一處一處問，每一處寫現在怎樣、改成怎樣、選項、好處與代價；圖只在對話裡給，貼在PR上的「待裁」留言只寫字。跟畫成圖的完工回報在同一則時，這一題的題目、選項與對照圖也照前六段畫進圖裡，圖下面照樣用字再寫一遍（這一句是實作者補的，不是原話）
- 做完的回報：「改成」那邊拍做好的畫面（合併的那一版、假資料），不拿示意圖代替
- 他看過圖之後才改的那一處：左邊改放他上次看的、標「你上次看的」（不標「現在」），右邊放做好的、標「做好的」，不一樣的地方用綠色虛線框標出來；`要你注意的` 寫是第幾處

## 用字的樣子（內容是編的，只看長短與排法；【要你裁示的】、題目、選項的行尾有兩個半形空格）

```text
【目標】
- 你決定「擋下時寄信通知」不做。
- 這一支把它從待辦清單收掉。

【達成了沒有】
- 達成了，已合併。

【有什麼改變】
- 那一條移到「不做」，原文保留。
- 待辦剩 24 條，沒有一條在等你。

【要你注意的】
- 沒有

【要你動手的】
- 沒有

【要你裁示的】  
　① 清單要不要每個月整理一次？（題目留痕的連結）  
　　　 a）要，每月一次（建議）  
　　　 b）不要，有需要再說  

- 量到的：上個月多了 6 條，過期 2 條。
- 推論的：每月一次，過期的不會放太久。

【附件】
- 合併的變更（連結）
- 複審結論（連結）

進度摘要：已更新（10/06 10:56）
```

前六段畫成圖時，圖後面接的字就長得像上面從【要你裁示的】到最後一行那一段。

## 畫成圖的底稿與拍法（這次沒有圖要畫就不用看）

1. 把下面整塊抄到倉庫外的暫存資料夾，存成一個網頁檔，再改字；不要直接改這一份
2. 一個 `<section>` 就是一張圖；放不下就多開一個 `<section>`
3. 截圖：刪掉 `.shot` 裡編的字，換成 `<img srcset="截圖檔 2x">`。`2x` 是拍截圖時的放大倍數（手機畫面常是 `3x`），要照實寫，底稿靠它看截圖有沒有變小；檔名不要有空格。只裁要看的那一塊，左右兩張裁一樣的範圍；不改截圖的顏色
4. 單獨一張的用 `<section class="solo">`，照下面第三處的排法
5. 框用 `<i>`，四個數字是它在那張截圖裡的位置（從左、從上、寬、高，都用百分比）：`new` 是橘框（新的地方），`later` 是綠色虛線框（他看過圖之後才改的地方）
6. 一張一張拍，網址最後的 `#p1`、`#p2` 是第幾張：`<Chrome 的執行檔> --headless=new --hide-scrollbars --window-size=1280,800 --force-device-scale-factor=2 --screenshot=1.png 'file:///<暫存資料夾>/report.html#p1'`。單獨那張先照樣拍，紅條會寫視窗要多大，改 `--window-size` 再拍一次
7. 拍出來最上面有紅條＝放不下、截圖變小、字超出去、截圖沒讀到或還沒換上、網址的張數不存在，或視窗大小不對（紅條會寫要多大）：修好再拍，不要傳出去。紅條看不出內容寫錯，圖還是要自己看過

```html
<!doctype html>
<html lang="zh-Hant"><meta charset="utf-8"><title>進度回報</title>
<style>
*,*::before{box-sizing:border-box;margin:0;padding:0}
body{background:#2b2b2b;color:#d6d6d6;font:28px/1.5 "PingFang TC","Microsoft JhengHei","Noto Sans TC",sans-serif}
section{position:relative;width:1280px;height:800px;padding:30px 52px 0;overflow:hidden;background:#2b2b2b}
body:has(section:target) section:not(:target){display:none}
h2{font-size:28px;font-weight:600;margin:28px 0 8px -14px}
h2:first-child{margin-top:0}
p{position:relative;padding-left:32px;margin-top:10px}
h2+p{margin-top:0}
p::before{content:"";position:absolute;left:6px;top:17px;width:9px;height:9px;border-radius:50%;background:#d6d6d6}
p.sub{padding-left:68px;margin-top:8px}
p.sub::before{left:42px;top:16px;width:10px;height:10px;background:none;border:1.5px solid #d6d6d6}
p.ask{padding-left:0}
p.opt{padding-left:42px;margin-top:8px}
p.ask::before,p.opt::before{display:none}
.opt+p:not(.opt),p+p.ask{margin-top:24px}
.pair{display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1fr);gap:22px;margin:16px 0 22px 32px}
figcaption{margin-bottom:4px}
figure+figure figcaption{font-weight:600}
.shot{position:relative;min-height:120px;border:1.5px solid #000;background:#f9f4e7;color:#1d1a17}
.shot:has(img){min-height:0;background:none}
.shot img{display:block;width:100%}
.shot i{position:absolute;border-radius:10px}
.new{border:4px solid #e0561b}
.later{border:4px dashed #3f8a37}
.solo{width:max-content;min-width:1280px;height:auto;padding:26px 40px 64px}
.solo p{margin:0;padding:0}
.solo p::before{display:none}
.solo .pair{grid-template-columns:repeat(2,minmax(max-content,1fr));margin:12px 0 0}
footer{position:absolute;left:52px;right:52px;bottom:14px;display:flex;justify-content:space-between;color:#b4b4b4}
.solo footer{left:40px;right:40px}
.bad::after{content:attr(data-bad);position:absolute;inset:0 0 auto;padding:8px 52px;background:#c00;color:#fff}
</style>

<section>
  <h2>【目標】</h2>
  <p>定存快到期時，網頁會提醒你。</p>
  <h2>【達成了沒有】</h2>
  <p>做好了，已合併。</p>
  <h2>【有什麼改變】</h2>
  <p>[第一處] 總覽多一張「30 天內到期的定存」小卡。</p>
  <p class="sub">打開總覽就看得到，不用點進清單。</p>
  <div class="pair">
    <figure><figcaption>現在</figcaption><div class="shot">（合併前的截圖）</div></figure>
    <figure><figcaption>改成</figcaption><div class="shot">（做好的截圖）<i class="new" style="left:60%;top:10%;width:36%;height:80%"></i></div></figure>
  </div>
</section>

<section>
  <h2>【有什麼改變】（續）</h2>
  <p>[第二處] 點開那一筆，上面多一句到期提醒。</p>
  <p class="sub">綠框是你看過之後才改的。</p>
  <div class="pair">
    <figure><figcaption>你上次看的</figcaption><div class="shot">（上次給他看的圖）</div></figure>
    <figure><figcaption>做好的</figcaption><div class="shot">（做好的截圖）<i class="later" style="left:4%;top:45%;width:92%;height:45%"></i></div></figure>
  </div>
  <p>[第三處] 手機的總覽也多這張小卡。</p>
  <p class="sub">圖示在下一張。</p>
</section>

<section class="solo">
  <p>[第三處]</p>
  <div class="pair">
    <figure><figcaption>現在</figcaption><div class="shot">（合併前的手機畫面）</div></figure>
    <figure><figcaption>改成</figcaption><div class="shot">（做好的手機畫面）<i class="new" style="left:3%;top:45%;width:94%;height:14%"></i></div></figure>
  </div>
</section>

<section>
  <h2>【有什麼改變】（續）</h2>
  <p>[第四處] 提醒每天早上重算一次。</p>
  <h2>【要你注意的】</h2>
  <p>第二處的提醒，字跟你上次看的不一樣（圖上綠框）。</p>
  <h2>【要你動手的】</h2>
  <p>先重開網頁，再到總覽看有沒有那張小卡。</p>
  <h2>【要你裁示的】</h2>
  <p class="ask">① 到期前幾天開始提醒？</p>
  <p class="opt">a）30 天，照現在這樣（建議）</p>
  <p class="opt">b）改成 14 天</p>
  <p>量到的：30 天內到期的有 2 筆，14 天內的有 1 筆。</p>
  <p>推論的：30 天比較來得及先想好要不要續存。</p>
</section>

<script>
// 補每張的編號與頁尾；拍壞了就在最上面印紅條
document.querySelectorAll("section").forEach((s, i, all) => {
  s.id = `p${i + 1}`;
  s.insertAdjacentHTML("beforeend", `<footer><span>畫面裡都是假資料</span><span>${i + 1} / ${all.length}</span></footer>`);
});
if (location.hash) location.replace(location.hash);
const check = () => document.querySelectorAll("section").forEach((s) => {
  if (!s.offsetParent) return;
  const box = (e) => e.getBoundingClientRect();
  const foot = s.querySelector("footer");
  const imgs = [...s.querySelectorAll("img")];
  const bad = [];
  if (location.hash && !document.querySelector(":target")) bad.push("網址寫的這一張不存在");
  if ([...s.querySelectorAll(".shot")].some((e) => !e.querySelector("img") || e.textContent.trim())) bad.push("編的字還沒換成截圖");
  if ([...s.children].some((e) => e !== foot && box(e).bottom > box(foot).top)) bad.push("放不下：多開一張，截圖太高就單獨一張");
  // 有寫 srcset 的倍數，naturalWidth 就是原本畫面上的寬
  if (imgs.some((e) => box(e).width + 1 < e.naturalWidth)) bad.push("截圖變小了：裁小一點，或單獨一張");
  if ([...s.querySelectorAll("p,h2,figcaption,.shot")].some((e) => e.scrollWidth > e.clientWidth + 1)) bad.push("有字或截圖超出去");
  if (imgs.some((e) => !e.naturalWidth)) bad.push("截圖沒讀到");
  const [w, h] = [Math.ceil(box(s).width), Math.ceil(box(s).height)];
  if (innerWidth !== w || innerHeight !== h) bad.push(`視窗改成 ${w},${h} 再拍`);
  s.classList.toggle("bad", bad.length > 0);
  s.dataset.bad = bad.join("；");
});
// Chrome 拍之前會再調一次視窗大小，所以大小變了要重算
addEventListener("load", check);
addEventListener("resize", check);
</script>
</html>
```
