# 持久 Beta API 操作說明

本流程接續同一新版產品與既有 WireGuard、Caddy、資料庫來源；不是舊正式庫自動轉換工具。已部署實際證據見 `docs/verification/20261209-z1-persistent-beta/README.md`。

## 工具次序

1. 對既有新版庫建立私有 pg_dump 與 roles 備份，核對 SHA；用 `scripts/reconcile-validation-database.py --through 045` 驗證新備份副本。
2. `scripts/stage-persistent-beta-api.py` 驗證輸入 archive、image source、canonical，建立有標籤的新持久 volume／DB，套固定 046、驗證重啟保存，對精確五個 validation 身分只變更 active。它不改原庫，也不切公開路由。
3. `scripts/connect-media-queue-wireguard.py` 將該 candidate 的已保留私有埠接到 Docker media network，設定既有 S3 peer 的精確 pg_hba 規則。資料埠仍只綁 WireGuard，不開公網或修改防火牆。
4. 先在無公開埠的 proof Caddy 使用 `deploy/release/beta-public-api.caddy` 執行 `tests/beta-public-edge.mjs`。敏感路由、任何未列舉路徑及寫入方法均必須在 edge 404。
5. `scripts/publish-beta-public-edge.py` 對固定原始設定 SHA、live JSON、正式 API route、TLS、admin 與完整候選驗證後，實做私有 reload／rollback，再切 Beta；失敗則還原既有 inode 與 active config。
6. 新產品版本用 `scripts/stage-beta-api-revision.py` 建立 blue/green API，共用現有 private DB／secret mount，重驗 health、native opt-out、公開 edge 與停用帳號。此 helper 由本輪實際成功命令整理，不能將語法檢查算成額外功能測試。
7. `scripts/promote-beta-api-canary.py` 只改兩個已核對的 upstream 位址，逐 JSON 證明其餘設定不變。W1 配對 Web 再改連該版本的 WireGuard API port。確認無引用後停止前一個候選 API，保留其容器與映像。

各腳本刻意釘定本次已觀察的位址、服務、來源與品質前置條件。若原始狀態改變，先看現場差異；不要刪 guard 或強行覆蓋。腳本不自動啟用 native login、公網帳號或文化素材發布。

## 當前回滾

最終產品來源為 `a494cfe40d18b8e652999e2bf2973da7f42c91f5`，API 私有來源 `http://10.77.64.12:4283`。前版 API `pinu-rebuild-beta-20261209t1414-api` 已停止但保留，來源 926b948d，私有4282。

回滾 API 程式時先確認前版容器 image、secret mount、同庫相容性及 health，再正常啟動該既有容器。以已保存 `caddy-before-same-source.private` 與現行設定比較，僅將兩個 upstream 回到前版；同步 W1 使用相容 Web／API 配對。此路徑共用同一持久資料庫，不覆蓋或還原任何資料。

最初 `caddy-before.private` 是修復前的 502 設定，只供完整撤回現場變更時追溯，並非健康的首選回滾。若要撤回整個持久資料副本，先停止其唯一媒體 consumer、保全當前新增資料，再決定資料來源；不能把 pg_dump 覆蓋現行庫視為一般程式回滾。

現行 Caddy SHA 為 `ed2ab060865b9d5219704023f4a681916335cd29d9db7960dc70c47de1ef445d`。任何新切換先讀最新 live JSON、檔案、工作鎖及各服務，避免覆蓋總管的新修正。原 R01 API／DB、舊正式 API／DB與舊 Beta DB持續保留。
