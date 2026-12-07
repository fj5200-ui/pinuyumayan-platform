# R25 服務與支援知識中心：API / 資料層收尾證據

日期：2026-12-07（Asia/Taipei）

## 版本與範圍

- 開發基底：`4ab233d80080d39d2672e7fd405710c47bc5243a`。
- 功能提交：`4c9cb2e988ce6fd718de7c1a7115d0ac920e212e`。
- 開發工作區：W1 `/srv/pinuyumayan-validation/main-rebuild-20261207-v29-knowledge-api-r25`。
- 遷移：`apps/api/migrations/020-knowledge-center.sql`。
- 遷移 SHA-256：`b3162d8a06de1843ee6b8f645e731d6ae2fc031fd77e96e9e4761b6f61e421a0`。
- 遵循第 18 章 §3 與 CMS20：延伸既有 `platform_content` 模型及三人分權，不建立另一套知識後端。未加入任何正式公開內容。

本文件證明 API、共用契約與隔離 PostgreSQL 的工程驗證。依使用者「先收尾」指示，本輪不新啟動瀏覽器整合環境、不切換既有 validation 或正式服務。完整 Web/BFF/登入/MFA/真瀏覽器跨分頁測試另由 MAIN 記錄；本文件不將它們列為已完成。

## 已提交實作

### 同一內容模型

`knowledge` 為既有內容 kind，操作說明 `guide` 與常見問題 `faq` 使用同一個 payload、草稿、修訂、審核、發布、排程、撤回及歷史模型。沿用 `content-editor`、`content-reviewer`、`content-publisher` 的資源範圍與強驗證規則。作者不能自審，審核者不能發布其審核的內容。發布仍要求來源、授權與文化審核證據；操作說明可以標示可核查的內部操作手冊來源。

知識中繼資料包含 12 分類、17 個相關功能、6 個問題類型、關鍵字、同義詞、適用版本、最多 8 個關聯文章，以及與正文一一對應的固定段落 ID。ID 符合 `^section-[a-z0-9][a-z0-9-]{0,79}$`，不隨標題文字或段落順序變動。原消息／活動的嚴格 payload 欄位保持原形狀。

公開投影只讀目前有效且未下架的發布版本；編輯中的新修訂保留原公開版本。下架後不會復活更早發布版。公開 payload 的關聯 ID 會即時排除已不可見的目標，不公開審核證據、作者帳號、內部歷史或回饋者身分。

### API 與搜尋

| 路由 | 用途 |
| --- | --- |
| `GET /api/v1/content/knowledge` | 已發布知識列表；分類、格式、功能、問題類型、關鍵字篩選及分頁 |
| `GET /api/v1/content/knowledge/:slug` | 已發布單篇知識 |
| `GET /api/v1/knowledge/suggestions` | 目前公開文章的標題、關鍵字、同義詞與正式功能名稱建議 |
| `GET /api/v1/knowledge/:slug/related` | 明確關聯優先，其次同分類／共用功能；只回公開文章 |
| `GET/POST /api/v1/identity/content/knowledge` | 沿用既有內容協作流程 |
| `GET /api/v1/identity/content/knowledge/history` | 沿用原內容授權，回讀不可變的實際修訂 payload 與回饋總計 |
| `GET/POST /api/v1/identity/member/knowledge-feedback` | 會員對目前公開修訂的有用／無用／撤回回饋 |

知識搜尋採字面比對與 NFC 正規化，包含正文、中繼資料與「服務與支援」等正式中文功能名稱。全站搜尋沿用既有公開投影及搜尋函式，新增 `knowledge`，固定 6 個 facets；其安全路徑為 `/support/help/<slug>`。既有收藏函式同步接受知識 UUID，文章下架後保留收藏的不可用狀態，不快取私人標題。

- generation 保持 `rebuild-20261206-1820`。
- Content 與 Knowledge DTO：`1.0.0`；`knowledge` 為新的嚴格變體。
- SearchResult / RelatedResult：`1.1.0`，必須與 6 類客戶端配對。舊 5 類回應不可靜默當成新版。
- 既有 notification `1.1.0` 加入知識工作台目標；同樣須與新 target guard 的客戶端配對，不能假定舊嚴格解析器會接受。

### 表單身分及回饋

知識 CMS GET 回傳現有 `communicationContext`，知識 mutation 必須帶該 context。API 先以不延長 session 的身分讀取核對，錯配即回 `409 SESSION_CHANGED`，不進內容 SQL；再次驗證同一身分後才寫入。原消息／活動 POST 保留 session 活動更新語義。這項檢查涵蓋建立草稿，不能只依賴既有 owner 權限遮掩跨帳號問題。

有用性回饋以「會員＋文章＋公開修訂」唯一儲存。更新使用 expectedVersion；相同重送不重複建立，過期且不同選擇拒絕，`null` 可撤回。回饋 POST 同樣檢查 session context。歷史 API 只顯示每版 `helpful` / `unhelpful` 總數，沒有回饋者身分。訪客由前台登入後回原文章；本輪沒有建立匿名驗證系統。

## 已完成驗證

| 項目 | 結果與證據 |
| --- | --- |
| 完整現有加新增 Node tests | 165 / 165 PASS；`api-unit-typecheck.txt` |
| API TypeScript | `tsc --noEmit` PASS；同上 |
| 知識資料層及原消息／活動實際 mutation | 33 個 PASS 斷言；`knowledge-database.txt` |
| 原 content 資料層回歸 | 16 個 PASS 斷言；`content-regression.txt` |
| 原 member 資料層回歸 | 13 個 PASS 斷言；`member-regression.txt` |
| 舊資料保留 | 1 個 PASS：隔離既有帳號、grants、通知偏好逐值保留；`upgrade-preservation.txt` |
| 公開 API 的實際 SQL | 由註冊 handler 產生 3 條查詢，以 `status_reader_writer` PREPARE / EXECUTE 成功；`public-query-proof.txt` |
| 最終遷移 | 全新隔離 PostGIS 執行 001–020 成功；與 W1 功能提交的 020 SHA-256 相同 |
| 公開內容 | 交易測試全部 ROLLBACK；清理前兩組 fixture 的 documents=0、feedback=0 |

資料層斷言包含：草稿隔離、強驗證與作用域、禁止自審／自發、獨立發布、中文功能名稱與同義詞搜尋、固定錨點、真實版本歷史分頁、回饋重送去重／衝突／撤回、已取代修訂拒絕回饋、下架時搜尋與關聯同步消失，以及公開角色不能讀取回饋表。

上述公開 API SQL 檢查在空的公開資料集上確認實際 SQL 的語法、權限與回應查詢可執行；它不取代有內容的真 HTTP 或瀏覽器整合。回饋同交易、依序重試及 expectedVersion 衝突已驗證；本輪收尾沒有另起雙連線併發壓力演練。會員串行沿用 migration014 的既有 `require_self` 帳號列鎖。

最後的 CMS workspace admission 另補入 `knowledge` scope，讓僅有知識角色的會員能進入協作工作台；MAIN 的 combined build / 整合檢查負責包含這個入口的最終配對版本。MAIN 已回報 combined 170 tests PASS，後續結果以 MAIN 收尾證據為準。

## 實際發現與修正

既有 migration008 的 `apply_document` 宣告局部 `note`，更新時使用 `note=note`，PostgreSQL 在 submit 等實際 mutation 報欄位歧義。保留失敗片段於 `legacy-workflow-before-fix.txt`。020 重定義原函式時將局部變數改為 `action_note`；沒有修改歷史 migration008。

修正後用真正資料庫執行 news / events 的 create → submit → approve → publish → revise → save → withdraw，確認審核、發布、歷史與 note 寫入皆正確。這不是只以知識文章成功推論原模組正常。

獨立審查另指出 SQL 三值邏輯會接受 `format:null`，已以明確 coalesce 判斷修正並加入資料層回歸；搜尋加入正式功能中文名稱及 NFC，消息／活動 session touch 語義也已回歸。

首次 Node HTTP 測試 fixture 的 async onRequest 隱式回傳 FastifyReply 造成測試停住；只終止本輪有精確標籤的 build container，修成無回傳 hook 後重測成功。該 exit 137 是人工停止測試容器，沒有作為產品記憶體不足的證據。唯一 TS unknown narrowing 錯誤也已修正後通過。

## 配對更新與回復條件

020 擴充既有 grants 約束、內容 kind、公開投影與 workflow，新增知識回饋表／函式，以及搜尋、收藏的 kind 接受範圍。它沒有刪除或改寫舊內容、帳號、grants、通知偏好、支援案件。

新版 Web / API / 共用契約 / Android search parser 必須成套使用。舊 API 的嚴格 kind 或 facet 驗證無法保證在 020 已產生知識資料後仍正常；不能將保留舊資料誤稱為可任意單端降版。

本輪沒有執行共享資料庫升級或服務切換。未來切換前應保存配對版本與可恢復備份，記錄舊資料數量及必要校驗。若需回復，以切換前的整套服務與相應資料庫快照配對恢復；若已接收新寫入，必須先保全新寫入，不能直接還原舊快照造成資料遺失。沒有提供會刪掉知識內容／回饋的自動 down migration，也不應在已有知識 revisions / publications / bookmarks / notifications 後直接恢復舊 kind 約束。

隔離 fixtures 的標籤、名稱、清理前零公開內容／零回饋、container / network / volume 移除及測試秘密檔移除，均記錄於 `fixture-cleanup.json`。其他主機服務、原 validation 與正式資料庫未由此 API 工作修改。
