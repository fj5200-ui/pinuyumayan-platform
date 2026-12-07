# R24｜客服通知、帳號切換保護與 Android 搜尋

本輪接續 2026-12-03 正式規劃與 V2.9 Adaptive PDS 2.24。功能來源已整合至 MAIN `00d56f23a0d620920e58258bbc12f056c54d9a8d`，並實際推送、讀回 GitHub main 同一 SHA。後續文件提交只補工程證據與既有設計映射。

完整範圍維持 **30 模組、570 工作包、313 個設計路由**；本輪更新四個既有路由的接線與證據，保留整項未驗收狀態，不以局部通過推算全產品完成率。

## 實際完成的功能

| 項目 | 結果 |
|---|---|
| 客服案件 → 站內通知 | 從既有不可變案件歷程產生事件；客服公開回覆、等待補充、解決與結案通知案件本人。 |
| 會員 → 承辦通知 | 會員補充、確認結案、重開與撤回通知目前受派客服；每次讀取仍檢查有效權限與強驗證會話。 |
| 私人資料隔離 | 認領、內部備註及本人自通知不進公開給會員的通知投影；通知摘要不包含案件主旨、本文、內部備註或帳號識別資料。 |
| Web 通知操作 | 客服分類、會員／承辦深層連結、已讀／未讀、隱藏／復原、全部已讀；篩選與分頁在登入及瀏覽器返回後保留。 |
| 通知偏好 | 客服提醒動效與內容協作分開設定，共用台灣時區勿擾；關閉提醒不刪除站內通知或改變未讀狀態。 |
| 跨分頁帳號切換 | 偏好草稿綁定伺服器工作階段 context；舊會話草稿收到 409 SESSION_CHANGED，寫入前拒絕，前端清除舊草稿並要求重新取得。 |
| Android 搜尋 | 已執行查詢與未送出文字分開；旋轉、分頁、捲動與既有辭典詳情往返保留狀態，取消舊請求。 |
| Android 最近搜尋 | 預設停用、明確啟用、單筆刪除、全部清除、停用並刪除；最多十筆、三十天到期於讀取／更新移除，不保存結果或身分資料；使用 noBackupFilesDir 與 AtomicFile。 |

Android 對應 SEARCH-27、33、34、36、110、137。搜尋語詞復用既有辭典詳細頁，沒有建立第二套 App 或內容介面。單一分類 Tabs、方言與排序選單沿用現有 PDS 控制。

## 最終驗證

| 驗證 | 結果 | 證據 |
|---|---:|---|
| 整合單元與 HTTP 契約 | 141／141 | [unit-contract-tests.txt](final/unit-contract-tests.txt) |
| API TypeScript | PASS | [api-typecheck.txt](final/api-typecheck.txt) |
| 固定依賴離線 Web 建置 | PASS | [web-build.txt](final/web-build.txt) |
| 全新 PostGIS 資料庫遷移 | 001–019 全部完成 | [database-migrations.txt](final/database-migrations.txt) |
| 客服 SQL 回歸 | 13 項 PASS | [support-regression.txt](../20261207-support-notifications-r24/support-regression.txt) |
| 新客服通知 SQL | 13 項 PASS | [support-notifications.txt](../20261207-support-notifications-r24/support-notifications.txt) |
| 舊偏好升級保留 | 1 項 PASS | [upgrade-preferences.txt](../20261207-support-notifications-r24/upgrade-preferences.txt) |
| 真實多會話併發 | 3 項 PASS | [concurrency.txt](../20261207-support-notifications-r24/concurrency.txt) |
| 真實登入 Web → BFF → API → DB | 48／48 | [browser-results.json](final/browser-results.json) |
| 真實雙分頁帳號切換回歸 | 12／12 | [session-after-results.json](final/session-after-results.json) |
| Android JVM | 21／21 | [native-receipt.json](../20261207-native-search-r24/native-receipt.json) |
| Android API 36 KVM 原生操作 | 13／13 | [instrumentation.log](../20261207-native-search-r24/instrumentation.log) |
| Android 來源輸入 | 11／11 SHA 相符 | [native-receipt.json](../20261207-native-search-r24/native-receipt.json) |

48 項 Web 檢查包含會員密碼登入、客服 TOTP 登入、實際案件權限與通知操作，以及 320／390／768／1440 寬度 × 淺／深色 × 通知／偏好／案件三頁，共 24 組減少動態布局檢查。沒有注入 Session Cookie 或攔截模擬 API。測試帳號與案件仍是隔離資料，不能算正式會員或文化內容驗收。

三項併發檢查分別證明：相同版本偏好只有一個更新成功；十一個並行建案只有十個成功；同一操作重送只有一筆案件歷程。原有 migration 014 已具帳號列鎖，沒有額外建立第二套鎖。

## 本輪找到並修正的缺陷

登入返回位置原本只接受精確路徑，會丟失通知篩選與第二頁游標。現在僅接受共用解析器確認有效的同站通知查詢，拒絕外部路徑、重複參數及非法游標。

另一個問題是跨分頁切換帳號後，舊頁面草稿可能在版本相同時誤寫新帳號。修正前的真實瀏覽器回歸為 **8 PASS／3 FAIL**：實際回 200、新帳號偏好被改、舊草稿未清除。完整證據保留於 [修正前結果](initial/session-before-results.json)。加入工作階段綁定後，同一支測試完成 **12／12 PASS**，新帳號內容及版本保持不變，重新取得才能繼續編輯。

初始 135 項單元與 48 項一般瀏覽器檢查仍保留在 initial 目錄，其範圍與後續帳號切換回歸分開，不以最初通過掩蓋後來發現的缺陷。

## 來源與產物

完整來源與 SHA-256 見 [R24-INTEGRATION-RECEIPT.json](R24-INTEGRATION-RECEIPT.json)。

- Web/API 最終建置來源：`fa6b40a954b98c4cf265c89ce013a03ac80e6721`。
- 已核對該來源與 MAIN `00d56f2` 的 Web、API、共用契約、依賴清單完全相同；後續整合加入 Android 與工程證據。
- Android 功能來源：`6b6305b70701ca728dbb375bddc3ac14cccca4e7`；含原生證據提交：`129b0c9f2752fde6b15364086ca7bb11774a473f`。
- 通知與偏好契約：`1.1.0`；新增遷移：`019-support-notifications.sql`。
- AAR SHA-256：`4cb3e2b07a783ca814870982d0f0d30a2c1b5ada849436f8ae87709a4c2338e6`。
- lab APK SHA-256：`b482159ee0702961393b54f1280f53a4c1e8b5f1e8465513a78936b94d415518`，已核對裝置安裝產物。
- 原始文字日誌保留在驗證主機；Git 文字副本僅正規化換行與行尾空白，收據分別記錄原始及副本雜湊。

W1 的兩批一次性資料庫、API、Web、網路、資料卷及測試憑證已依精確標籤清理；Z1 本輪測試資源及 Android Emulator 亦已清理。原有服務、S3 保全與既有排程保持原狀。

## 尚未完成的完整規劃範圍

| 類別 | 後續工程與驗收 |
|---|---|
| 服務支援 | 知識中心／FAQ 的 CMS 發布與版本流程、訪客驗證、安全查詢、私人附件、轉派、敏感權益及資安案件專用權限等。 |
| 通知 | 其他正式來源、即時傳輸、外部投遞管道、排程、回執與完整通知治理。 |
| Android | 完整產品宿主、其他搜尋類型目的頁、外網 API 接線、完整 V2.9 原生視覺及正式簽署發布。 |
| 正式發布 | Web／API／019 配對切換、既有備份／復原與實質品質條件、獨立資安及正式營運驗收。 |

Android 操作驗證使用既有 PDS R2 lab 與隔離合成 transport，測試 APK 移除網路權限；這不是 V2.9 全視覺驗收或公開文化資料驗收。兩個實際公開搜尋 API origin 均回 403，未繞過存取控制，實際接線維持待處理。

本輪已完成來源實作、整合、同步與上述工程驗證；沒有替換正式運行服務，也沒有把 migration 019 單獨套進既有驗證資料庫。1.1.0 契約需與 Web/API 配對，回退相依說明見 [API-VALIDATION.md](../20261207-support-notifications-r24/API-VALIDATION.md)；降版演練尚未完成。
