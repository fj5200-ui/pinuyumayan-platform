# R25 知識中心真實瀏覽器回歸

`r25-knowledge-browser.mjs` 使用真正的 Chromium、候選 Web／BFF、API 與可拋棄 PostgreSQL。測試不攔截或替換 API、不手動設定登入 cookie、不截取帳密畫面，也不把憑證或文章私人內容寫入證據。

## 需求與既有產品對應

- 正式（18）服務與支援 §3：一般說明與 FAQ 共用模型、12 分類、中文與族語／功能名稱／關鍵詞／同義詞搜尋、分類／功能／問題類型篩選、章節目錄與深連結、關聯、適用版本、有用性及內容生命週期。
- 正式 CMS20 §5–6、§12：共用編輯與預覽、三人分權、版本、衝突、權限與敏感內容隔離。
- 正式 SEARCH 搜尋範圍：已發布說明與 FAQ 必須出現在全站搜尋，草稿與下架內容不得出現。
- V2.9 `web-help`、`web-faq`、`web-help-article` 對應 `/support/help`、`/support/faq`、`/support/help/[slug]`；知識管理沿用既有 CMS 編輯器 `/cms/knowledge`。

## 必要環境

先將候選版本建置並啟動於隔離網路，再執行 `tests/r25-knowledge-seed.mjs`。每次完整回歸需要全新 fixture，因為測試會對 fixture 草稿完成儲存、審核、發布、修訂、下架、會員回饋及建立／封存新草稿。

測試容器應以 `--network container:<候選 Web 容器>` 共用 Web 的網路命名空間，使用 `http://127.0.0.1:<port>`。這讓既有 Secure `__Host-` session cookie 在 loopback 正常運作；不得降低 cookie 安全設定。

必要輸入：

| 輸入 | 內容 |
|---|---|
| `R25_SOURCE_COMMIT` | 實際整合候選的完整 40 字元 commit；必填 |
| `R25_WEB_ORIGIN` | 候選 Web loopback origin；預設 `http://127.0.0.1:3281` |
| `R25_BROWSER_ACCOUNTS` | 預設 `/fixture-secrets/browser-accounts.json`，唯讀掛載 |
| `R25_BROWSER_OUTPUT` | 預設 `/out/r25-knowledge-browser-results.json` |
| `R25_CHROME_BIN` | 預設 Playwright image 內 Chromium headless shell 1255 |
| `R25_CDP_PORT` | 預設 `19355`，僅容器內測試程序使用 |

Fixture JSON 由 seeder 產生，不可提交 Git。帳號鍵為 `editor`、`reviewer`、`publisher`、`otherEditor`、`member`、`otherMember`；每個帳號包含 `identifier`、`password`，CMS 帳號另有 `seed`。前三個 CMS 帳號各具知識內容三種角色，用來驗證有角色仍不可自審／自發；`otherEditor` 僅具編輯角色。`knowledge` 包含 `publishedHelp`、`publishedFaq`、`draft`、`withdrawn`，每項包含 `id`、`slug`、`payload`。測試不接受生產帳號或生產資料。

若 seeder 剛使用過同一個 TOTP 時間區間，測試僅在真正登入收到 401 時等待下一個時間區間重試一次，不改時鐘、不繞過強驗證。

在候選原始碼根目錄執行：

```sh
node tests/r25-knowledge-browser.mjs
```

呼叫端需先以環境變數提供本輪版本、origin 與證據輸出位置。

## 驗證範圍

1. 12 分類及單一 help／FAQ 公開模型；一般與複合篩選、中文／族語／功能名稱／關鍵詞／同義詞、搜尋建議、即時搜尋和高亮、空結果聯絡入口。
2. FAQ 展開內容；文章日期、適用版本、自動目錄、持久章節 ID、發布內容關聯；全站 `knowledge` 與 `all` 搜尋回同一篇文章。
3. 草稿及下架內容不可從公開列表、搜尋、建議、直接文章、匿名 CMS 或歷史版本取得；公開資料無 CMS 內部備註、審核證據、擁有者或 session 欄位。
4. 真正登入後返回原文章；會員有用性寫入與回讀、重送去重、CAS 衝突、會員隔離、撤回，以及舊版本／下架版本拒絕回饋。
5. CMS 帳號缺 TOTP 無法登入、一般會員無法進入 CMS；三個具完整角色的不同人完成編輯／核准／發布；擁有者不可自審，審核者不可自發。
6. 真正五步編輯器預覽、儲存、提交、核准、發布、修訂、持久章節移動、歷史比較與分頁、撤稿即時失效；另從空白五步表單建立與封存新草稿。
7. 舊 CMS 版本寫入遭 CAS 拒絕；同一 browser context 真正登出 A 再登入 B 後，舊 context 的建立與舊表單儲存遭 `409 SESSION_CHANGED`，B 與 A 的資料都不變，UI 清除私人草稿並可重新開啟目前帳號工作區。
8. 沿用既有通知及收藏契約：knowledge 發布事件可讀，收藏隨新公開版本更新，撤稿後不保留舊標題快照。
9. 320／390／768／1440 各深淺色、減少動作下，使用說明、FAQ、公開文章、全站知識搜尋與 CMS 預覽不造成橫向頁面溢出。

## 證據與限度

輸出 JSON 以固定測試名稱記錄通過／失敗、實際候選 commit、UTC 時間及未捕捉瀏覽器錯誤；憑證與私人 fixture 文本會遮罩，檔案權限為 `0600`。任一失敗會得到非零 exit code。工具建立的暫時 Chrome profile 與 browser contexts 於結束時清理。

這份回歸驗證 R25 對應知識功能與跨層接線。通過不代表全站、所有 CMS 通用功能、所有內容研究、文化授權、正式上線、硬體 FPS 或真實營運資料已驗收。
