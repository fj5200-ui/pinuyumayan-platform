# R25 收尾｜服務與支援知識中心

日期：2026-12-07（Asia/Taipei）。本輪依使用者「先收尾」停止擴充，整理已實作、測試、來源整合與尚未驗收項目。本文件不宣告整站或整個服務與支援模組完成。

## 來源與採用

- 接續主線：`4ab233d80080d39d2672e7fd405710c47bc5243a`（R24）。
- Web 實作：`f84a4c11a68b0629a4be2f26d97144540ab7fc91`；查詢型別修正：`3bb5763a806088666d1704ca7c2424996c7e2173`。
- API／資料層：`4c9cb2e988ce6fd718de7c1a7115d0ac920e212e`；證據：`1c5b167a3c7425e156f3871fa421a76c9870b118`。
- Android：`fdb44b4f5f7c1f0d4ef7c4e3df1eeb8e91cd2440`；收尾：`fba2519dbbdfbc43f18e301c71d48f8df80773b1`。
- 瀏覽器測試腳本：`35360d95c95ff4568a2a9831d18bcf43793dd18f`（包含前兩筆交付）；本輪尚未執行。
- 正式規劃依據：服務與支援第 3、9 章，CMS20 共用內容治理，全站 SEARCH 的服務與支援搜尋範圍，V2.9 既有 help／FAQ／article 版型。
- 完整範圍清冊與 313 設計路由保留，整項 productStatus 沒有調升。未另建網站、CMS、後端或 App。

## 已實作

說明文章與 FAQ 共用既有 platform_content 引擎：草稿、修訂、預覽、歷史版本、三人分權審核、發布、排程及下架。新增 12 分類、功能、問題類型、中文／族語關鍵字與同義詞、適用版本、公開關聯及持久段落錨點。

Web 路由為 /support/help、/support/faq、/support/help/[slug]、/cms/knowledge。前台提供防抖查詢、取消過期請求、輸入法組字保護、篩選與分頁、搜尋詞建議、命中標示、FAQ 展開、文章目錄、回饋與問題回報入口。CMS 沿用五步編輯器，增刪移動段落時同步保存錨點；可預覽歷史快照、比較內容及讀取各版本回饋總計。

回饋使用既有會員認證，綁定會員、文章及目前公開版本，支援讀回、版本衝突保護、相同請求去重及撤回。知識 CMS／回饋使用 session context；Web 綁定開啟時的身分，身分失效會清除未送出的內容。訪客須登入後回到原文章回饋。

全站搜尋增加 knowledge，並接入既有收藏與內容協作通知。SearchResult／RelatedResult 為 1.1.0 六類；Content／Knowledge 為 1.0.0，通知維持 1.1.0。Android 新解析器接受 1.1.0 六類並明確相容 1.0.0 五類，使用嚴格 HTTPS transport；私網設定只存在 debug source set。

## 實測結果與界線

| 項目 | 結果 |
|---|---|
| 整合單元及 HTTP 契約 | 170/170 PASS，包含 API 的 165 項與 5 項閱讀錨點測試 |
| API TypeScript | PASS |
| Web 離線依賴安裝與最終建置 | PASS；首次建置的 nullable query identifier 型別問題已修正，原失敗 log 保留 |
| 全新 PostGIS 001–020 | PASS |
| 知識資料層與原消息／活動生命週期 | 33 個 PASS 斷言 |
| 原 content／member 回歸 | 16／13 個 PASS 斷言 |
| 舊帳號、grants、通知偏好升級保留 | 1 個 PASS 斷言 |
| 實際 API handler 產生的公開 SQL | 3 條以公開角色 PREPARE／EXECUTE 成功；不是瀏覽器或外網 HTTP 驗收 |
| Android Debug／Release JVM | 33／32 通過；Debug 另 1 項 opt-in live diagnostic 跳過 |
| Android AAR／來源比對 | 兩 variant 建置成功；19 個輸入 SHA 一致；Release 不含私網 factory 或私網位址 |
| R25 真實瀏覽器／Android Emulator | 未執行，測試腳本與既有 lab 保留；不得套用 R24 測試結果認列 |

SQL 實測發現舊 migration008 的 note=note 欄位與局部變數歧義。020 將局部變數改為 action_note，保留原 migration，並實際回歸 news／events 的建立、提交、核准、發布、修訂、儲存及下架。另修正知識格式 null 的 SQL 三值邏輯、中文功能名稱搜尋及原消息／活動的 session 活動更新語義。

170 項測試來源為 `64f9537433ded5823b92855f32e2e9376a7a0c14`；最終 Web 建置來源為 `3bb5763a806088666d1704ca7c2424996c7e2173`。收尾再比對相關測試、API、契約與原生來源，確保後續只有相應 Web 型別修正及證據／路由映射變更。

## 同步與驗證站實況

W1／GitHub R24 主線原本一致，這輪沒有 SSH 或 Git 推送權限不足的證據。另確認共享 validation Web／API 仍為較早的 R05（Web 166113c、API 969c32a），並未包含目前的新搜尋路由。

Android VPS 的真正 Kotlin JVM transport 在本輪觀察到：production 搜尋 404、beta 搜尋 502，既有私網搜尋／辭典 404。這些是當時的實際回應，不能把先前 Python urllib 的 Cloudflare 403 直接推論成 Android 存取限制，也不能將 404／502 計入成功接線。

## 備份還原與收尾

已將既有共享 validation 資料庫完整備份並還原到隔離候選副本，帳號 5 筆、內容 0、案件 0、通知狀態 0、發布 0 均核對一致。原庫沒有套用 019／020，也沒有寫入本輪合成知識資料。

首次還原遇到 PostgreSQL 初始化臨時伺服器關閉；改以最終 TCP listener 判定後，查到 PostGIS 預設資料庫已建 topology。最後以 template0 建立空目標庫，完整還原成功。這是實際備份還原驗證，尚不是新舊 Web/API/DB 配對切換或回滾驗收。

依「先收尾」，候選 pinu-rebuild-db-r25 已停止，備份及已還原資料卷保留。API 專項建立的兩組臨時容器／網路／資料卷／秘密檔已核對標籤後清理；本輪未啟動 Android Emulator。W1 建置容器自動移除。現行正式與共享 validation 服務、S3 音檔保全與排程保持原狀。

## 下次接續點

1. 從本輪已同步來源啟動隔離 Web→BFF→API→DB fixture，執行已提交的 R25 真瀏覽器腳本；先處理任何真實失敗，不能重算語法檢查或建置為操作成功。
2. 完成 Android 真裝置／Emulator 的新契約與成功 API 接線驗證；目前原生完整宿主、knowledge 實際點擊與完整 V2.9 視覺仍未驗收。
3. 以同一來源及既有備份副本準備 Web／API／019／020 配對升級、回復演練，再按原有條件切換共享 validation；不得將來源同步寫成已部署。
4. 繼續保留第 18 章訪客驗證、私人附件、政策／敏感權益、分派等未完成義務，及全站其餘正式規劃；不因本輪知識內容已實作而刪減。

工程收據見 R25-CLOSEOUT-RECEIPT.json；API 完整證據位於 ../20261207-knowledge-r25/api/；Android 位於 ../20261207-native-api-r25/。
