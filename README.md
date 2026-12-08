# 零用記

離線優先的個人收支記帳，做成可以加到 iPhone 主畫面的網頁 App。沒有伺服器、沒有帳號，收支、分類和預算都存在這支手機的 IndexedDB。金額以新台幣元計算，只記整數，並顯示千分位。

適合學生記零用錢、獎學金、餐費、交通、學用品和專題開銷。介面是繁體中文（台灣用語）。

## 功能

- 新增、修改、刪除收入與支出。每一筆有金額、分類、日期、備註。
- 預設支出分類：餐飲、交通、學用品、專題／競賽、娛樂、其他。
- 預設收入分類：零用錢、獎學金、打工、其他。可以再新增自己的分類。
- 首頁顯示這個月的收入、支出、結餘，以及最近的紀錄。
- 月報表有支出分類比例和每日支出趨勢，可以用上個月、下個月切換。圖表是自己畫的 SVG，不依賴外部程式庫。
- 可以為每個月設定支出預算。用到 80% 會提醒，用完或超出會再明顯警告。
- 匯出、匯入 JSON 與 CSV。匯入會先檢查內容，格式不對就整份拒絕，不會改到手機上的資料。
- 支援深色模式（跟隨系統）、iPhone 安全區域，以及離線開啟。

從首頁記一筆，支出或收入都一樣：點右下角「新增紀錄」→ 輸入金額、點分類（收入的獎學金、打工或自訂分類也在同一頁）→ 點「儲存」。切換「收入」不必先多點一次。

## 在本機執行

需要 Python 3。請用靜態伺服器開，不要直接用 `file://` 開檔案，否則瀏覽器會擋住 Service Worker 和 ES modules。

```bash
python3 -m http.server 4173 --bind 127.0.0.1
```

用瀏覽器打開 [http://127.0.0.1:4173/](http://127.0.0.1:4173/)。

手機和電腦在同一個網路時，把位址改成電腦的區網 IP，即可用 iPhone Safari 預覽。本機預覽若不是 HTTPS，iOS 仍可能限制部分 PWA 行為；正式使用請放在 HTTPS 靜態網站上。

## 執行測試

需要 Node.js 20 以上。

```bash
npm install
npx playwright install webkit
npm test
```

`npm test` 會先跑 `tests/backup-unit.mjs`（備份格式、金額、預算門檻），再跑 Playwright。瀏覽器預設是 WebKit，視窗 390×844、deviceScaleFactor 3，時區 Asia/Taipei。

若這台環境裝不起 WebKit，改用 Chromium，視窗設定相同：

```bash
npx playwright install chromium
PW_BROWSER=chromium npm test
```

測試會寫入：

- `docs/screenshots/`：首頁、新增紀錄、月報表、離線首頁，以及深色模式和超支預算
- `docs/test-results/playwright-report.json`：Playwright JSON 報告
- `docs/test-results/offline-evidence.json`：service worker 控制狀態、快取名稱與內容
- `docs/test-results/roundtrip.json`、`roundtrip.csv`：實際匯出的備份
- `docs/test-results/backup-roundtrip.json`：往返比對摘要

把終端機輸出留成紀錄：

```bash
mkdir -p docs/test-results
set -o pipefail
npm test 2>&1 | tee docs/test-results/playwright.log
```

安裝性檢查（需要已安裝的 Playwright Chromium，以及可下載 Lighthouse 的網路）：

```bash
npx playwright install chromium
npm run lighthouse
```

結果在 `docs/test-results/lighthouse-summary.txt` 與 `docs/test-results/installability.json`。Lighthouse 12 已拿掉 PWA 分類，所以這個指令會另外做本機安裝性檢查：manifest 的 `start_url`／`scope`、standalone、192／512／maskable 圖示實際像素、180×180 apple-touch-icon、`viewport-fit=cover`、Apple 狀態列 meta，以及 Service Worker 的版本化快取。若 Lighthouse 無法執行，Playwright 測試裡的 manifest、圖示尺寸、Service Worker 與安全區域檢查仍會跑。

圖示可用 `python3 tools/generate-icons.py` 重新產生（需要 Pillow 與文泉驛微米黑字型）。

## 部署

這是純靜態網站，所有路徑都是相對的，可以放在網域根目錄，也可以放在子路徑（例如 GitHub Pages 的 `/儲存庫名稱/`）。

### GitHub Pages

1. 把這個資料夾推上 GitHub 儲存庫。不要提交 `node_modules/`。
2. 儲存庫 Settings → Pages → Build and deployment 選 Deploy from a branch。
3. Branch 選 `main`，資料夾選 `/ (root)`。
4. 網站位址會是 `https://<帳號>.github.io/<儲存庫名稱>/`。
5. 用 iPhone Safari 打開該網址，再加入主畫面。第一次需要網路，讓 Service Worker 把畫面快取下來。

根目錄的 `.nojekyll` 讓 GitHub Pages 不要用 Jekyll 處理這個網站。更新程式時，請把 `sw.js` 裡的 `CACHE` 版本號加一（目前是 `lingyong-ji-v4`），使用者下次打開才會拿到新檔案。

### 其他靜態主機

把儲存庫根目錄的檔案原樣放到網站目錄即可。Service Worker 的範圍是 `sw.js` 所在的資料夾。網站需要 HTTPS（`localhost` 除外）。

## 加入主畫面（iPhone Safari）

1. 用 Safari 打開這個網站。第一次請保持網路連線，讓離線快取安裝完成。
2. 點畫面底部的分享按鈕（方框加上向上箭頭）。
3. 在分享表往下捲，點「加入主畫面」。
4. 名稱保持「零用記」，點右上角「加入」。
5. 之後從主畫面的圖示開啟。沒有網路也能記帳；請定期到「更多」匯出 JSON，存到「檔案」或 iCloud 雲碟。

## 備份

- **JSON** 是完整備份，含紀錄、分類和每月預算。換手機時用這個檔案匯入。
- **CSV** 是紀錄表（類型、金額、分類、日期、備註），方便用試算表查看。檔案開頭有 UTF-8 BOM，第一列是標記 `零用記,2`，第二列才是標題。CSV 不含預算；匯入時會依分類名稱對應，沒有的分類會新建，預算會被清掉。台灣 Excel 另存的 Big5 CSV 會自動轉成 UTF-8，並在確認匯入時說明。只有標題列、或 JSON 的 `records` 是空陣列時，會整份拒絕，不會清掉手機上的資料。2026-12-08 約 16:24–17:11 上線的版本（849cdc3）匯出的 CSV，匯入後以公式字元（= + - @）開頭的備註可能多一個單引號；建議改用 JSON 備份還原。
- 匯入前會先整份檢查。有任何一列不對，就不會寫入，畫面上會指出問題。
- 確認匯入後，會取代這支手機上的現有資料。

## 已知限制

- 資料只在這支手機。刪除主畫面 App，或在 Safari 清除網站資料，紀錄就會消失。App 沒有雲端同步，也沒有帳號。
- 依 WebKit 的儲存空間政策，**沒有加入主畫面**的網站，Safari 可能在大約七天沒有造訪後清掉 IndexedDB、Cache Storage 和 Service Worker。加入主畫面可避開這項七天清除。即便已加入主畫面，手機空間不足時，系統仍可能回收網站資料。請定期匯出 JSON。
- 備份檔沒有加密。JSON / CSV 要自己保管，不要傳給不信任的人。匯出 CSV 時，備註或分類若以 `=`、`+`、`-`、`@`、Tab 或 CR 開頭（或已經是單引號再接這些字元），會再加一個單引號，避免試算表把它當成公式。這個前綴只在檔案有第一列 `零用記,2` 時才會於匯入時拿掉，所以本 App 匯出的檔案往返後與原本相同。沒有這列的外部 CSV 不會被改寫：備註 `'=z`、分類 `'=Cat` 會原樣留下。金額是正整數，不會被加上這個前綴。
- 第一次安裝必須連上網路，Service Worker 才能快取畫面。之後離線可開啟、可記帳。
- iPhone 沒有自動的「安裝 App」提示，請用上面的「加入主畫面」步驟。`beforeinstallprompt` 在 iOS 上不可用。
- 無痕模式可能無法使用 IndexedDB。請改用一般分頁，或加入主畫面後再開。
- 安全區域（瀏海、底部橫條）在「加入主畫面」後、`viewport-fit=cover` 且狀態列為 `black-translucent` 時才會有實際內距。一般 Safari 分頁通常由瀏覽器自己讓出工具列，頁面讀到的 inset 常常是 0。
- iOS 上的 Service Worker 不會在背景長期執行。網站更新後，可能要完全關掉再從主畫面打開，才會載入新版本。
- 金額只支援 1 到 99,999,999 的整數元，不計角分。
- 在 Safari 下拉重新整理會重載頁面。已儲存的紀錄還在；還沒按儲存的表單會消失。

## 目錄

```
index.html          畫面
css/app.css         樣式、深色模式、安全區域
js/                 記帳、IndexedDB、備份、SVG 圖表
sw.js               版本化離線快取
manifest.json       Web App Manifest
icons/              180、192、512 與 maskable 圖示
tests/              單元測試與 Playwright
docs/screenshots/   測試截圖
docs/test-results/  測試紀錄
```
