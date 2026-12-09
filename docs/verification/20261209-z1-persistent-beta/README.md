# Z1 持久資料與 Beta API 公開接線

2026-12-09，Asia/Taipei。此交付將 Beta API 的持續 502 修復為真實服務回應，並保留舊資料庫與正式 API。公開身分仍關閉；完整正式資料／身分映射尚未完成。

## 實際運行版本

公開入口為 `https://beta-api.pinuyumayan.tw`。最後一次監測讀回是 **14:34:33**，九個外部 HTTPS 檢查全部符合預期：根路徑、health、公開 config/home/language/search 為 200；identity/native/validation 為 404。

| 項目 | 版本或位置 |
| --- | --- |
| Web／API 產品共同來源 | `a494cfe40d18b8e652999e2bf2973da7f42c91f5` |
| API image | `sha256:050da71a92abd7b637cba020dbaaf8100bf5b85604f72b8039e2e3a7775f1b54` |
| 目前 API | `pinu-rebuild-beta-a494cfe-api` |
| W1 私有連線 | `http://10.77.64.12:4283`，僅既有 WireGuard 位址 |
| 持久資料庫 | `pinu-rebuild-beta-20261209t1414-db` |
| 資料 volume | `pinu-rebuild-beta-20261209t1414-pgdata` |
| 回滾 API | `pinu-rebuild-beta-20261209t1414-api`，926b948d 來源、4282，已停止但保留 |
| 現行 Caddy SHA-256 | `ed2ab060865b9d5219704023f4a681916335cd29d9db7960dc70c47de1ef445d` |

新 API 為非 root、唯讀檔案系統、撤除 capabilities、無原始碼 bind mount；秘密只有原有授權檔案的唯讀掛載。持久庫與 API 設定為 `unless-stopped`。真正資料 volume 的重啟保存已實測，不以 tmpfs 測試替代。

## 新鮮備份、補遷移與資料保存

來源是持續運作的新版 `pinu-rebuild-status-db-r01`，並非舊正式產品的不同 schema。14:14 建立新 `pg_dump`：1,808,631 bytes，SHA-256 `edf340eae6e23e277318bb1dc177964d144e32c576b6c1152d87c17844b7bc51`，另有私有 roles 備份。原庫沒有工程寫入，仍自行記錄正常監測事件。

沿用已採用的 reconciliation 實作，在新副本補 24 個缺少的 migration，與 001–041＋045 的 42 個 canonical migrations 全 catalog 比對相同。**48 原表、31,665 列、11 原序列**保留，canonical SHA-256 仍為 `10213396ac90d74b7055e7cfa423cb789cf87e34335a2022b7e180cbbbaf1601`。此輪新備份內容與上一輪不同，因此重做的是實際部署來源的還原與校驗。

固定 046 套在該候選副本；**61 表所有既有欄位指紋、31,665 列、15 序列**均保持。接著重啟持久 PostgreSQL，重新比對同一批指紋與序列完全一致。through-045 canonical 與 046 增量證據分開，不將原 canonical 雜湊冒稱已涵蓋 046。

## 身分隔離與公開邊界

單靠公開 API edge 封鎖無法阻止 Web BFF 轉送測試身分。因此在持久副本完成資料保存驗證後，另以五個精確帳號 ID、全列 SHA、表鎖及交易內筆數 guard，將 **5 個 validation 帳號的 active 從 true 改為 false**。所有其他欄位、grants、歷史及其他表均逐指紋不變，來源原庫的五個帳號仍維持原狀。

HTTP 證據逐個確認五個既有密碼仍匹配原 password hash，並為四個需要 TOTP 的帳號確認當下 OTP 有效且符合原 counter，再使用真實 BFF key 呼叫 login，**5／5 為 401、未發出 token**。測試不輸出密碼、token、帳號識別或金鑰。新 native login flag 沒有設定，直接 private API 也回 404。

Caddy 僅允許明確列舉的公開 GET／HEAD 路由，移除 Authorization、Cookie、BFF key、generation 及 proxy authorization header。未列舉路徑與寫入方法一律在 edge 回 404；公開會員檔案在本階段也未開。涵蓋 URL encoding、double encoding、路徑跳脫、重複 slash、private query 切換等 **46／46 真 HTTP 檢查**，最終 a494 映像全部通過。

13,000 筆族語與 3,605 筆權利記錄保留，公開族語、內容、文化、GIS／搜尋投影維持核定條件；本次公開內容為空投影，沒有將候選文化資料公開。

## 公開切換、回滾與正式服務

先在沒有公開埠的 Caddy proof 中實做 graceful reload：舊上游 502 → 候選 200 → 回滾 502 → 候選 200。驗證完整 Caddy 設定後，14:27 修復公開 Beta；14:31:51 再將兩個 upstream 字串改到 a494 同版 API。最終 allowlist 完全相同，正式 `api.pinuyumayan.tw` route、TLS 與 admin JSON 逐物件保持不變。

舊正式 API／DB、舊 Beta DB、原 R01 API／DB 的容器 ID、image、StartedAt 均保留。正式 API 的 `/healthz` 原本是 404，本輪前後一致；這只證明該入口狀態未改，不宣稱正式功能驗收。

公開監測使用既有識別 `MAIN-Integration-Verify`，TLS 驗證保持啟用。Python 預設 User-Agent 曾被既有 Cloudflare 政策拒絕；原站也同樣被拒，沒有因此修改 Cloudflare 防護。最終九筆公開讀回已使用同一個明示監測識別。

W1 確認改連 4283 後，14:34:53 停止本輪 926b 舊 candidate，保留容器、映像與 secret 掛載供回滾；完成的無公開埠 Caddy proof 已清理。原 R01 與正式服務沒有停止。

## 真正 S3／Z1 私有佇列

046 的 producer／worker 使用各自 LOGIN 子角色，繼承既有最小權限 NOLOGIN 角色。PostgreSQL 僅綁 `10.77.64.12:5433`，`pg_hba` 僅允許既有 S3 WireGuard `10.77.64.13` 的兩個角色使用 SCRAM；其他 WireGuard 身分被拒。秘密以既有安全檔案方式傳送，沒有輸出到聊天或 Git。

S3 常駐服務的獨立交付記錄了真登入、錯誤密碼拒絕與私表拒絕。本線另外直接讀 Z1，確認合成素材 job **13／done／attempt 1**、兩個 FFmpeg 輸出回執及 SHA 一致，`publishAllowed=false`、`keepOriginal=true`。

原 queue 是 **0 列**，原 sequence 值是 12；不可把 sequence 誤報為 12 筆舊任務。排除唯一新增的合成 job13 後，原 queue 空表指紋與部署前相同。這證明跨機持久佇列運作，並非核定文化素材正式交付。

## 可追溯證據

`verification.json` 是結果總表；`evidence-inventory.json` 列出 27 份原始 JSON 的來源、bytes 與 SHA。四個背景工作均 exit 0：

- `vz2sqt7t2j`：新鮮備份 reconciliation。
- `3axyvsf53n`：持久庫、046、重啟保存與五帳號隔離。
- `jdfx0u0bui`：第一次公開切換與回滾驗證。
- `d2bx0vgj80`：固定同版 API archive 載入。

46 edge、5 identity、9 最終外部讀回及 4 reload transition 分別列示，不將重跑或不同單位加總成完成百分比。本線未聲稱 Web 瀏覽器、Android 裝置、真人 Email／Passkey 或正式帳號映射完成。

實際原始證據仍在 Z1 `/srv/pinuyumayan-validation/main-takeover-z1-persistent-20261209/`；持久 runtime、備份與安全檔案在 `/srv/pinuyumayan-runtime/rebuild-20261206-1820/beta-public-20261209-1414/`。Git 僅保存去敏 JSON 與工程實作，不保存 DB dump、帳號 fixture 或秘密。
