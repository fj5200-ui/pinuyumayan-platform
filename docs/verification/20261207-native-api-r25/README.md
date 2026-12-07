# R25 原生搜尋 API 接線與 knowledge 契約

## 範圍與來源

- MAIN 基線：`4ab233d80080d39d2672e7fd405710c47bc5243a`。
- W1 隔離 worktree：`/srv/pinuyumayan-validation/main-rebuild-20261207-v29-native-api-r25`。
- Android 隔離建置目錄：同名路徑的 `candidate`，沿用既有 PDS lab 與 PDS 來源 `c5521506cbc0c8825b1588c5c3e2ad6cfb9bba23`。
- 修改僅既有 `apps/android/language-core` 與本輪驗證文件；未建立另一套產品 App，未修改 main、公開內容、Caddy、firewall、排程或既有容器。
- 對應正式 SEARCH 規劃「服務與支援 FAQ／操作說明」全站搜尋範圍，保留 V2.9 單一搜尋工具列／分類 Tabs，沿用 R24 狀態與歷史機制。

## 實作

1. 搜尋版本 1.1.0 接受六種分類，新增 `knowledge`。新版 knowledge 要求 UUID、既有 slug、12 類 category、null dialect 及非 null UTC publishedAt；明確保留 1.0.0 原五種分類分支，拒絕版本與 facet 混用。generation 維持 `rebuild-20261206-1820`，已與 API 線確認。
2. 搜尋與字典共用有大小上限、嚴格 UTF-8／JSON、取消檢查的 HTTP 讀取。Release factory 只接受既有 API hosts、HTTPS、標準埠、root origin；公開路徑逐一檢查。維持平台預設 User-Agent、TLS 憑證驗證，不跟隨轉址，不自動切往私網。
3. `PrivateValidationApi` 僅存在 debug source set，精確限制既有 WireGuard peer `http://10.77.64.12:4281`，沿用同一公開契約解析器。Android debug 宿主另需正常 INTERNET 權限及僅此 peer 的 debug network security 設定；本輪未放寬 release manifest。
4. knowledge 預設以 typed `SearchTarget` 交宿主。可選 `knowledgeWebOrigin`／`onOpenExternal` 相容擴充，僅允許已由現場 Caddy 證明的 `https://beta.pinuyumayan.tw`，映射 `/support/help/<slug>`。這是明確配置能力，不代表舊 beta 已部署新 help 頁，也不推測 production canonical。

## 先前 403 的根因界線

先前 Python urllib 對公開 API 的 403 回應含 Cloudflare error 1010、`browser_signature_banned`、`access_denied`，表示該請求的 signature 被邊緣規則拒絕。這份 Python 結果不能當成 Kotlin／Android 已失敗的證據。本輪未更動 Cloudflare、偽裝瀏覽器或繞過該控制。

本輪用真正產品 Kotlin HTTP transport、Java 17 平台預設 User-Agent 在 Android VPS 執行，觀察結果如下。它是 **JVM 程式，不是 Android Emulator**；執行完成只證明診斷完成，不代表 API 功能通過。

| 端點 | 實測 HTTP | 契約狀態 |
| --- | --- | --- |
| `https://api.pinuyumayan.tw/api/v1/search/public?...` | 404 JSON | 不接受為搜尋結果 |
| `https://beta-api.pinuyumayan.tw/api/v1/search/public?...` | 502 text/plain | 不接受為搜尋結果；此單次結果不推斷所有下游根因 |
| `http://10.77.64.12:4281/api/v1/search/public?...kind=all...` | 404 `NOT_FOUND` | 舊 validation 無該路由 |
| 同私網 `kind=knowledge` | 404 `NOT_FOUND` | 舊 validation 無該路由 |
| 同私網 `/api/v1/language/public?...` | 404 JSON | 舊 validation 無該路由 |

私網 validation API 實際 image source 為 `969c32ab7bdd2eb0534aac0791ccaaf22b4470c6`；`git ls-tree` 確認該來源無新 `apps/api/src/search.ts` 及搜尋契約。其 Web source 為 `166113c5f840691b52efbc1f612455bc0d181d0a`。這是舊配對環境，不可用它的 404 評判 R25 新契約。MAIN 原規劃依既有鎖、備份與回復演練更新該非正式環境；收尾時依使用者最新要求，本輪保留 R05 現況，原生線沒有自行切服務。

## 現場路由來源（唯讀）

- W1：`/srv/pinuyumayan-next-20261204/infra/next-beta/Caddyfile.w1` 的 Web site 為 `beta.pinuyumayan.tw`，一般路徑 reverse proxy `web:3100`。此檔是目前唯一被現場證明的 Web host；repository 沒有可據以指定 production canonical 的 metadataBase。
- Z1：`/srv/pinuyumayan-next-beta-infra/Caddyfile.z1` 的 `beta-api.pinuyumayan.tw` 指向 `api:4100`，`api.pinuyumayan.tw` 指向 `production-api:4100`。公開 hosts 與 private validation 4281 並非同一服務。
- 既有 validation 鎖：`/run/lock/pinu-main-v29-status-r01.lock`。此輪原生建置鎖另為 `/run/lock/pinu-main-native-r25-build.lock`；未建立全站等待機制。

## 已完成驗證

- Android VPS Gradle 8.13／Java 17／Kotlin 2.3.0／AGP 8.13.2，offline cache、`--no-daemon --max-workers=1`。
- Debug：33 個一般 JVM 測試通過，另 1 個 opt-in live diagnostic 依設計跳過。Release：32 個 JVM 測試通過，0 失敗。涵蓋舊字典、舊搜尋／狀態、版本相容、knowledge metadata、origin/path 限制及知識頁導航。
- Debug 與 release AAR 建置成功。Release `classes.jar` 無 `PrivateValidationApi` class，亦無 `10.77.64.12` 字面值；debug 才含該 factory。
- 真實 Kotlin JVM 網路診斷另以 opt-in 執行一次，狀態見 `jvm-live-before.json`，JUnit 僅代表診斷完成；`requiresCurrentValidationContract=false`，沒有把 HTTP 錯誤算成接線成功。
- 每個實際建置輸入 SHA-256 與 AAR SHA-256 記錄於 `native-build-receipt.json`；一般測試逐 suite 統計見 `native-test-summary.json`。

## 尚未驗收

此階段沒有啟動 AVD。若後續另輪完成新版 private validation 配對更新，才以同一真 Kotlin transport 在實際 KVM Emulator 回測 1.1.0 搜尋、knowledge、字典及對應操作。本輪依使用者「先收尾」要求停止等待及擴充，沒有啟動 Emulator。R24 的 13 項真 Emulator 操作使用合成 transport，仍只作原先狀態／歷史／UI 的證據，不能轉算為本輪真 API。

空公開資料集的正確 200／empty 可以驗證契約與空結果操作，但不能代替真實已核准文化內容、授權音檔、knowledge 真內容點擊及完整 App／V2.9 視覺、GPU、發布與正式營運驗收。上述項目持續保留。

## 本輪收尾

- 功能來源 commit：`fdb44b4f5f7c1f0d4ef7c4e3df1eeb8e91cd2440`；MAIN 已接收整合，原生線未自行合併 main 或 push。
- W1 隔離 worktree 已提交且無未提交變更；本節為後續收尾文件紀錄。
- Android 三個 R25 jobs `8f5yw2m1p2`、`61sc6zt6yv`、`5olofvje59` 均完成 exit 0；最後唯讀確認無 Gradle／Emulator process。
- 原生 build lock、既有 R&D emulator lock、recovery lock 全部未持有；本輪沒有建立 AVD output。
- `candidate`、debug/release AAR 與 JVM 診斷保留在 Android 隔離目錄，供下輪從既有成果續接。
- R25 Android 真裝置／Emulator 的新契約回測、成功 live API 搜尋及 knowledge 內容點擊仍未驗證；本輪的實際 HTTP 404／502 已如實保留，沒有算成功能通過。
