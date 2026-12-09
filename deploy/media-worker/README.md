# S3 私人媒體 worker 服務

這是既有 `apps/storage-pipeline` 與 migration 046 的常駐執行入口。每個服務一次只處理一筆工作，沿用原本 SQL lease、heartbeat、FFmpeg、私人收據與完成確認規則。服務不掃描桶、不註冊公開網址、不自行核定文化或權利。

## 部署契約

1. 發布已驗證的相同 Git commit 與固定 `pg` 相依套件至 `/opt/pinuyumayan/media-worker/releases/<commit>`，檢查來源與產物清冊後切 `current`。沿用已安裝的 Node 24、FFmpeg／FFprobe；不在啟動時下載套件。
2. 使用專用系統帳號 `pinuyumayan-media`。source／output／state 三個目錄須各自獨立、0700、由服務 UID 持有，不能是符號連結。systemd 配置建立 state／derived；上游經授權後將明確檔案快照送至 incoming，服務只讀來源。
3. 真正資料庫登入子角色只繼承 `pinu_media_worker`。啟動時確認沒有 producer／identity 成員資格、直接佇列 DML 或超級／建庫／建角色／複寫／BYPASSRLS 能力。此檢查是額外保護，046 的函式權限仍是資料邊界。
4. 將 DSN 經既有安全機制保存至 `/opt/pinuyumayan/secrets/media-worker/database-url`，root 0600。使用既有安全內網／WireGuard 或完整驗證伺服器的 TLS，不將 PostgreSQL 暴露到公網。DSN 不放在 unit、config、命令列或日誌；systemd `LoadCredential` 在每次服務啟動時提供服務專屬的私人檔案。systemd255的root0440＋服務ACL只在精確的只讀credential tmpfs／ramfs中接受；普通group-readable檔案仍拒絕。憑證輪替後重啟服務才會重新載入。
5. 依現場配置建立 `/etc/pinuyumayan/media-worker.json`，範本沒有秘密。先 `systemd-analyze verify`、驗證實際服務角色、私人來源及回滾位置，再安裝／啟動既有授權服務；不要因為放入範本就自動啟用排程或公開媒體。

`pinuyumayan-media-worker.service` 使用 `flock --no-fork` 保證同一 runtime 目錄只有一個程序；systemd 的 MainPID 為 Node，可以正確傳遞 SIGTERM。CPU 35%、Nice 15、idle I/O、512 MiB、64 tasks，維持 S3 音檔驗證優先。部署後仍須依實際 PSI／I/O 調整，而不是把資源上限當效能驗收。

## 健康、停止與恢復

服務將 `health.json` 原子寫到私人 runtime 目錄。每 5 秒更新，只有最近 20 秒且處於連線中的 idle／working 才是 ready。這表示 worker 程序與目前連線狀態，不表示已有公開媒體或整站驗收。

```sh
sudo -u pinuyumayan-media /usr/local/bin/node /opt/pinuyumayan/media-worker/current/apps/storage-pipeline/scripts/transcode-service.mjs health /etc/pinuyumayan/media-worker.json
systemctl status pinuyumayan-media-worker.service --no-pager
```

DB 連線／查詢錯誤會輸出去敏錯誤代碼、離開目前連線，按設定退避再連線。憑證或連線字串不寫入 health 或 journal。worker 角色越權會以 78 結束，避免服務反覆以錯誤權限工作。

SIGTERM 停止領取新工作，取消目前轉碼，讓既有邏輯用持有的 token 記錄失敗；不能連線時由 lease 到期恢復。systemd 等待最多 30 秒，再清理該服務 cgroup。SIGKILL／主機重啟後仍由資料庫 lease 決定是否可重領；私人舊 attempt 不會被服務自動刪除，也不視為成功交付。

回滾服務程式時先停止服務，保留 incoming／derived 及資料庫，切回已驗證版本的 `current` 再啟動。不要回滾或覆蓋 queue 資料來配合程式回滾。停止部署不代表可刪除已交付私人衍生檔。

## 驗證範圍

`tests/storage-service.test.mjs` 驗證設定、私人憑證、目錄與健康狀態邊界。生命週期驗證需另外使用實際 PostgreSQL、FFmpeg、非 root systemd 單位，檢查首次領取、停止、重啟、強制終止恢復與資料庫失聯。合成音訊證據必須明示 fixture；不得算真音檔授權、公開交付或正式營運完成。
