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
# 網頁本身在有這個檔時也會拒絕開庫（lib/store.js 的 bindingProblem）；沒有這個檔的樹，網頁找不到資料檔、也確認旁邊沒有留下資料時，會自己長出一本示範帳本。
# 「有沒有這個檔」用 -e 或 -L 判：讀不到、是資料夾、是斷掉的連結都算有，寫壞才不會被當成沒有而照舊啟動。
# 沒有這個檔的樹（新複本、工作樹）不做這些檢查；呼叫端自己帶了 STORE_FILE 的話，一樣只帶給 npm start（FIN-086）。
# set +a：呼叫端匯出的 SHELLOPTS 含 allexport 時，bash 會把後面每一次賦值都自動匯出，先 unset 也擋不住（FIN-087）。
set +a
# STORE_PATH 先清掉：呼叫端環境裡帶著同名變數時，bash 會把它當成已匯出的變數，下面決定的位置就會跟著傳給安裝與開瀏覽器。
unset STORE_PATH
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
  # 資料檔的狀況交給 node 看，跟網頁（lib/store.js）問同一支：找不到、資料夾進不去（FIN-083）、是空的或只有 1 位元組、讀寫權限不對（FIN-061）、
  # 旁邊已有的 -wal、-shm 讀寫權限不對（FIN-084）。資料夾能不能寫不在這一道。位置整串交給它、不經過 shell 接回來：檔名最後是換行的，接回來會少一截。
  # 從標準輸入原樣給，不當參數：不是 UTF-8 的位元組，當參數到它手上已經換成 U+FFFD（�），看的是另一個檔名（#869 第六輪複審）。
  # 結束碼 3＝有問題，它已經說完了；其他的非零＝它自己壞掉，也不可以放行（FIN-085）。
  # 用 || 接住結束碼：呼叫端帶著 errexit 時，單獨一行失敗會整支直接結束、什麼都沒說。
  CHECKED=0
  printf '%s' "$STORE_PATH" | node lib/store-file-check.js || CHECKED=$?
  [ "$CHECKED" -ne 3 ] || { pause_if_interactive; exit 1; }
  [ "$CHECKED" -eq 0 ] || fail_start "資料檔的狀況查不出來（node 指令失敗）：$STORE_PATH
這次不啟動。請把這段訊息交給協作者檢查。"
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
