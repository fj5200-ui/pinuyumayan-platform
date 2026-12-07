# R24 通知偏好：跨分頁帳號切換回歸

這是已識別帳號切換風險的獨立回歸；不取代或重跑先前 48 項通知流程測試。

測試使用同一個瀏覽器 Context 的兩個分頁。A 分頁載入會員 A 的偏好並保留未送出草稿；第二分頁透過真實「登出」按鈕及會員 B 的登入表單更換共享 Cookie，再回 A 分頁提交舊草稿。另有獨立 Context 僅用於準備 B 的隔離測試資料。

## 避免一般版本衝突掩蓋缺陷

測試先以兩名 fixture 會員的真實登入與合法偏好 API 儲存，使兩者偏好版本相同，才記錄 B 的基線並建立 A 的草稿。若沒有這一步，原有 CAS 可能因版本不同而回 409，造成錯誤的安全通過。

不接受任意 409 作為通過，必須同時成立：

1. 舊 A 草稿的實際 POST 回 409，錯誤代碼為 SESSION_CHANGED。
2. B 的偏好版本與內容完全不變。
3. 舊分頁移除整個偏好表單、清空草稿，顯示「重新確認登入身分」及重新取得提示。
4. 按「重新取得」後，載入目前會員 B 的設定，仍未被 A 的草稿修改。

## 執行

沿用主測試的一次性 Web/API/PostgreSQL 與 Chromium 映像。瀏覽器容器共用一次性 Web 的網路命名空間，從 loopback 存取真實 Web，保留 Secure HttpOnly Cookie 行為。

帳號檔預設 /fixture-secrets/browser-accounts.json，必須包含 member 與 other 兩個 password 會員的 identifier/password。禁止使用正式帳號。版本對齊會合法改動這兩個隔離帳號的偏好，因此前後比較應使用獨立新 fixture。

    R24_WEB_ORIGIN=http://127.0.0.1:3281 \
    R24_SOURCE_COMMIT=<candidate-commit> \
    node tests/r24-preferences-session-browser.mjs

預設輸出 /out/r24-preferences-session-browser-results.json，CDP port 為 19354。可設定 R24_SESSION_BROWSER_OUTPUT、R24_SESSION_CDP_PORT；其他瀏覽器與帳號檔變數沿用主測試。

在修正前的候選執行，應明確失敗並保留實際 HTTP 代碼、錯誤代碼及 B 是否被改動的判斷；失敗不計為驗收通過。修正後以新 fixture 執行，應全部通過。腳本不模擬回應、不手工放入 Cookie、不截圖或輸出帳號、密碼及 Session context。
