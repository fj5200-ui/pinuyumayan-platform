# 完整 schema 的 S3 轉檔佇列相容驗證

- 主機：Z1，與其他資料庫 reconciliation 使用不同工作區、容器及 internal network。
- 最終受測來源：`63884899e6dffdfa0532c7e388830208c86d4289`。
- 服務角色 CONNECT 修正：`506be3f64a9c9d5f40bd5a638170794be12ff0b1`。
- 作業 `satqmhtcur`，exit 0。
- 時間：2026-12-09T12:05:40.610149+08:00 至 2026-12-09T12:06:17.084604+08:00（Asia/Taipei）。

## 已消除的缺口

先前 S3 驗證使用實際 030＋046 及最小非佇列前置表。此輪改用完全空白資料庫，順序執行正式 `001–041`、`045`、`046` 共 **43 份 migration**，角色、schema、表、函式與權限皆來自完整 migration，沒有前置表替代，也沒有匯入既有會員或文化資料。

完整前置顯示 migration 002 已撤回 `pinu_status` 的 PUBLIC CONNECT，原 046 的新 producer／worker 角色欠缺這項連線權限。已在 046 明確授予目前資料庫 CONNECT 給兩個 NOLOGIN 服務角色，由實際 LOGIN 服務帳號繼承。

實測在 PUBLIC CONNECT 為 false 的資料庫，producer 與 worker LOGIN 子角色成功連線、入列／處理。`pinu_identity_runtime` 對 queue 的 SELECT／INSERT／UPDATE／DELETE 均為 false，但既有其他 job kind 與舊版 transcode 列仍可透過原函式運作。

## 最終結果

- **43／43 migration** 成功。
- 原 `tests/geo-search-jobs-database.sql` **6／6** PASS：PostGIS、KNN、trigram、舊 queue 領取／完成、失敗重試及無效參數拒絕。
- **26／26** 邊界與回歸測試通過。
- **23／23** 真實 PostgreSQL／FFmpeg 整合通過，包含 14 項佇列與 9 項原 worker，0 失敗、0 跳過。
- 實際重新驗證角色隔離、兩 worker 競爭、過期 token、重試、新程序恢復、SIGKILL 後接管、取消 FFmpeg 子程序、真實提交後回覆遺失注入與私人產物完整性。
- 測試期間 HEAD 與 **65 份來源檔案** SHA-256 不變；全部 migration 雜湊、映像 ID、Node 執行檔雜湊及 pg 版本保留在 verification.json。

此輪已完成先前待辦的「完整空白 schema 001–046 與佇列相容」工程門檻。不同來源版本的測試數不相加；正式資料匯入、公開 API 部署與媒體公開權利仍有各自驗收條件。

## 保留的初輪失敗

初輪同樣成功套用 43 份 migration，舊 030 六項 SQL 檢查與 26 單元通過；整合 20／23，三個故障注入案例失敗。原因為 Docker 工具容器 `/tmp` 的預設 `noexec`，測試生成的 FFmpeg 替身無法執行；獨立檢查觀察到 `noexec` 及 `Permission denied`／exit 126。

僅將這個隔離測試容器 tmpfs 明確設為 `exec,nosuid,nodev` 以執行合成故障注入腳本，沒有放寬正式 worker、SQL 或測試斷言。最終全部通過。失敗紀錄見 initial-e2e.log、initial-verification.json。

## 隔離與清理

使用釘定 SHA-256 的既有 PostgreSQL／PostGIS 與含 FFmpeg 工具映像；工具容器非 root、read-only、cap-drop ALL、no-new-privileges、限定 CPU／RAM，僅在獨立 internal network 連到自己的 DB，未公開任何 port。Node 執行檔及既有固定 pg 相依以唯讀方式掛載，沒有安裝主機套件。

容器、網路、暫時登入憑證及 dependency symlink 已清理。沒有接觸其他同工的 reconciliation stage、持久來源 DB、真人錄音、原始桶或正式服務。佇列輸出仍 `publishAllowed:false`，沒有常駐 worker 或排程部署；completedWorkItems 維持空陣列。
