# R24 客服通知：實際瀏覽器整合驗證

這支測試只對本輪一次性 PostgreSQL、API、Web 環境執行。它使用 Chromium、真實登入表單、實際 BFF/API 回應與資料庫狀態；沒有攔截路由、模擬登入、手動放入 Session Cookie 或模擬通知回執。

## 執行前提

- 候選版本必須合併 R24 通知契約 1.1.0、migration 019、Web 通知及登入返回查詢修正。
- 已完成同版本 npm ci、API 建置、Web 建置與 001–019 資料庫遷移。
- 由 tests/r24-support-seed.mjs 生成 /fixture-secrets/browser-accounts.json，權限僅供測試程序讀取。內容包含 member.identifier/password、staff.identifier/password/seed 及 caseId。
- 案件保持可由承辦人員讀取，已有至少 21 筆對會員公開的客服回覆，以及目前認領之後至少一筆會員補充。內部備註不計入通知。
- 瀏覽器容器需與一次性 Web 容器共用網路命名空間，讓 http://127.0.0.1:3281 直接抵達 Web。真實登入沿用 __Host-pinu_session Cookie；不要為測試停用 Cookie 安全條件。
- Chromium 預設路徑為既有測試映像的 /ms-playwright/chromium_headless_shell-1255/chrome-headless-shell-linux64/chrome-headless-shell。測試透過 Node 原生 WebSocket/CDP 控制瀏覽器，不需要下載另一套 Playwright。

在已準備好相依套件的同版本原始碼根目錄執行：

    R24_WEB_ORIGIN=http://127.0.0.1:3281 \
    R24_SOURCE_COMMIT=<candidate-commit> \
    node --experimental-strip-types tests/r24-support-browser.mjs

可用環境變數 R24_BROWSER_ACCOUNTS、R24_BROWSER_OUTPUT、R24_CHROME_BIN、R24_CDP_PORT 調整既有檔案、輸出及瀏覽器位置；來源網址限制為 loopback，避免誤測正式站。結果預設寫入 /out/r24-support-browser-results.json，失敗回傳非零退出碼。每次執行建立並移除獨立瀏覽器設定目錄，不保留登入 Cookie。

## 具體覆蓋

1. 未登入時的客服通知篩選及第二頁游標返回網址；實際登入後抵達原查詢。
2. 密碼會員登入、TOTP 承辦登入與腳本無法讀取 Session Cookie。
3. 會員通知只含通用事件資料，未含案件主旨、訊息本文、內部備註或帳號欄位。
4. 實際通知分頁、會員與承辦深層連結、瀏覽器返回後保留查詢。
5. UI 已讀／未讀、隱藏、復原及全部已讀；再讀實際 API 確認狀態。
6. 獨立的客服提醒偏好、伺服器版本增加、另一個瀏覽器 Session 讀回、還原原選擇，以及偏好不刪除站內收件。
7. 320、390、768、1440 寬度，淺／深色與減少動態模式下的通知、偏好、案件詳情三頁布局。
8. 瀏覽器未捕捉例外與實際登入／通知／偏好／案件 BFF 流量。

輸出僅包含測試結果、布局數值與必要錯誤摘要。帳號識別、密碼、TOTP seed 與產生的驗證碼均遮蔽；不產生登入頁、憑證或案件內容截圖。測試帳號與案件是隔離資料，通過結果不代表真人註冊、正式郵件／推播、文化內容公開、全站無障礙或正式營運驗收。
