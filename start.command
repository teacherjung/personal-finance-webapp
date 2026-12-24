#!/bin/bash
# 雙擊這個檔案就能啟動「個人理財中心」
cd "$(dirname "$0")"

pause_if_interactive() {
  if [ -t 0 ]; then
    printf "\n按 Enter 鍵關閉這個視窗…"
    read -r _
  fi
}

fail_start() {
  printf "\n無法啟動：%s\n" "$1"
  pause_if_interactive
  exit 1
}

command -v node >/dev/null 2>&1 || fail_start "找不到 Node.js。請先到 https://nodejs.org 安裝目前的 LTS 版本。"
node scripts/check-node-version.js || { pause_if_interactive; exit 1; }
command -v npm >/dev/null 2>&1 || fail_start "找不到 npm。請重新安裝 Node.js 後再試一次。"

# 真實資料放在倉庫外時，主目錄樹根有一個不進版控的本機檔 .store-file.local，只寫一行：資料檔的絕對路徑。
# 有這個檔就用它的位置帶 STORE_FILE 啟動（蓋過呼叫端帶進來的 STORE_FILE：這台的位置以這個檔為準）。
# 位置只在 npm start 那一行帶進去（FIN-060）：安裝（含相依套件的安裝腳本）與開瀏覽器的子行程收不到指向倉庫外真實資料的路徑。
# 檔寫壞、資料檔不在、所在的資料夾進不去、是空的（只有 1 位元組也算）、它或旁邊已有的 -wal、-shm 讀寫權限不對就不啟動，在 npm 之前說清楚是哪一種壞法，連 npm install 與開瀏覽器都不跑。
# 網頁本身在有這個檔時也會拒絕開庫（lib/store.js 的 bindingProblem）；沒有這個檔的樹，網頁找不到資料檔時會自己長出一本示範帳本。
# 「有沒有這個檔」用 -e 或 -L 判：讀不到、是資料夾、是斷掉的連結都算有，寫壞才不會被當成沒有而照舊啟動。
# 沒有這個檔的樹（新複本、工作樹）不做這些檢查；呼叫端自己帶了 STORE_FILE 的話，一樣只帶給 npm start（FIN-086）。
# set +a：呼叫端匯出的 SHELLOPTS 含 allexport 時，bash 會把後面每一次賦值都自動匯出，先 unset 也擋不住（FIN-087）。
set +a
# STORE_PATH、REAL_PATH 先清掉：呼叫端環境裡帶著同名變數時，bash 會把它當成已匯出的變數，下面決定的位置就會跟著傳給安裝與開瀏覽器。
unset STORE_PATH REAL_PATH
if [ -e .store-file.local ] || [ -L .store-file.local ]; then
  { [ -f .store-file.local ] && [ -r .store-file.local ]; } || fail_start ".store-file.local 不是可以讀的一般檔案。為了不讓網頁開成示範帳本，這次不啟動。"
  STORE_PATH=""
  IFS= read -r STORE_PATH < .store-file.local || true
  STORE_PATH="${STORE_PATH%$'\r'}"
  # 第二行以後還有字＝寫壞（例如搬家時用 >> 追加了新位置）：分不出要用哪一個，只讀第一行會靜靜開到舊帳本。空行不算。
  if tail -n +2 .store-file.local | grep -q '[^[:space:]]'; then
    fail_start ".store-file.local 只能寫一行資料檔的絕對路徑，第二行以後還有字，分不出要用哪一個位置。這次不啟動。"
  fi
  case "$STORE_PATH" in
    /*) ;;
    *) fail_start ".store-file.local 的第一行要是資料檔的絕對路徑。為了不讓網頁開成示範帳本，這次不啟動。" ;;
  esac
  # REAL_PATH＝解開符號連結後的真檔位置：SQLite 把 -wal、-shm 放在真檔旁邊，下面查它們要照這個位置。
  # 資料夾進不去時（FIN-083）-f 也不成立，看起來跟「檔不在」一樣；node 分得出來，所以先問它，不說成找不到檔。
  # 進不去時印的是連結指到的地方：連結自己的資料夾沒有問題，印它的話，照著去看找不到毛病。不是連結就照寫的位置印。
  REAL_PATH="$(node -e 'const fs = require("node:fs"), path = require("node:path"), at = process.argv[1];
    try { console.log(fs.realpathSync(at)); } catch (e) {
      process.exitCode = e.code === "EACCES" || e.code === "EPERM" ? 3 : 1;
      if (process.exitCode === 3) try { console.log(path.resolve(path.dirname(at), fs.readlinkSync(at))); } catch { console.log(at); }
    }' "$STORE_PATH")"
  [ $? -ne 3 ] || fail_start "資料檔所在的資料夾進不去（權限不對），看不到資料檔在不在：$REAL_PATH
這次不啟動。請查看那個資料夾的權限，交給協作者檢查。"
  # REAL_PATH 也要判：node 自己失敗時它是空的，一樣停在這裡，不會當成旁邊沒有 -wal、-shm。
  # STORE_PATH 照判：檔名後面多打一個斜線時 node 照樣解得開，但那個位置打不開。
  { [ -f "$STORE_PATH" ] && [ -f "$REAL_PATH" ] && [ -s "$REAL_PATH" ]; } || fail_start "找不到 .store-file.local 指的資料檔，或它是空的：$STORE_PATH
為了不讓網頁開成示範帳本，這次不啟動。"
  # 只有 1 位元組的資料檔跟空檔一樣不能開（SQLite 把它當成空檔，FIN-068 r1 量過）。
  # 用 find 只看檔案資訊、不開檔：先前用 wc 讀檔量大小，讀不到或讀檔出錯都會落到「1 位元組」那句（#770 掃描第 1 條）。不讀檔，才能跟網頁（lib/store.js 的 bindingProblem）一樣排在權限那一道之前。
  # find 自己失敗時沒有輸出，跟「不是 1 位元組」長得一樣，所以退出碼要另外接住（FIN-085）。
  ONE_BYTE="$(find -L "$STORE_PATH" -prune -size 1c 2>/dev/null)" || fail_start "量不到資料檔的大小（find 指令失敗）：$STORE_PATH
這次不啟動。請把這段訊息交給協作者檢查。"
  [ -z "$ONE_BYTE" ] || fail_start "資料檔只有 1 個位元組，跟空檔一樣不能開：$STORE_PATH
為了不讓網頁開成示範帳本，這次不啟動。"
  # 讀寫權限：資料夾能不能寫不在這一道（FIN-061）。
  { [ -r "$STORE_PATH" ] && [ -w "$STORE_PATH" ]; } || fail_start "資料檔要能讀也要能寫，現在的權限不行：$STORE_PATH
網頁會開到一半才失敗，所以這次不啟動。請查看這個檔的權限，交給協作者檢查。"
  # 旁邊已有的 -wal、-shm 也一樣（FIN-084）：它們唯讀時網頁開得起來，第一次存檔才失敗。
  # 沒有這兩個檔是正常的，但要確認真的不在才略過：斷掉的連結也算在，所以 -e 之外還要看 -L。
  for SIDE in -wal -shm; do
    { [ -r "$REAL_PATH$SIDE" ] && [ -w "$REAL_PATH$SIDE" ]; } || { [ ! -e "$REAL_PATH$SIDE" ] && [ ! -L "$REAL_PATH$SIDE" ]; } || fail_start "資料檔旁邊的 $SIDE 檔要能讀也要能寫，現在的權限不行：$REAL_PATH$SIDE
網頁會打不開，或第一次存檔就失敗，所以這次不啟動。請查看這個檔的權限，交給協作者檢查。"
  done
else
  # 帶空字串當作沒帶，跟 lib/store.js 的判法一樣。
  STORE_PATH="${STORE_FILE-}"
fi
# 呼叫端帶進來的 STORE_FILE 在這裡拿掉：不然安裝與開瀏覽器會收到它；啟動那一步用的是上面決定的位置。
unset STORE_FILE

if [ ! -d node_modules ]; then
  echo "第一次啟動，正在安裝必要元件…"
  npm install || fail_start "必要元件安裝失敗。請確認網路連線後再試一次。"
fi
# 啟動後自動打開瀏覽器
( sleep 1.5; open "http://localhost:4321" ) &
if [ -n "${STORE_PATH-}" ]; then
  STORE_FILE="$STORE_PATH" npm start
else
  npm start
fi
STATUS=$?
if [ "$STATUS" -ne 0 ] && [ "$STATUS" -ne 130 ]; then
  printf "\n程式啟動失敗，請保留上方訊息以便檢查。\n"
  pause_if_interactive
fi
exit "$STATUS"
