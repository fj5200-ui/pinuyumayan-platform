# R71 四機接手成果與 R72 主線更新整合驗證

合併來源為 `4ed616dba796f66bf819a5ef6abe728434d07d64`。保留四線接手收據 `a5585cae97d69b8b572ecf0bff13bd378f2fc471`，並吸收執行期間主線新增的 R72 `b4394377887bd7162ff77c443e2517638d39fbc8`，沒有覆蓋較新的主線修改。

## 實際驗證

2026-12-09 10:42:19 至 10:42:56（Asia/Taipei），W1 job `h87mz8fpen` exit 0：

- 全部 Node 測試 **390／390**，失敗、取消與跳過皆為 0。
- API TypeScript 型別檢查 exit 0。
- Web production build exit 0。
- 進度收據測試 **8／8**。
- Git whitespace 檢查通過。

`verify-after-r72.sh` 是本次實際執行腳本；執行前後均核對相同 HEAD。原始日誌留在 W1 `/srv/pinuyumayan-validation/main-takeover-integrated-20261209/after-r72/`。`log-provenance.json` 記錄原始及提交版本 SHA-256，僅移除行尾空白與結尾多餘空白行。

## 合併完整性

`source-parity.json` 逐檔比對：R72 自原共同來源新增或修改的檔案，在整合版本中皆與 R72 主線逐 byte 相同；四線接手版本以外新增的變更也恰好為該組 R72 檔案。因此 Web 私訊、Z1 原生 communication 與稽核、S3 轉檔 worker、Android 私訊與其測試證據沒有被本次合併覆寫。

原四線成果、來源版本、實機與隔離驗證限制，見 [四線整合證據](../20261209-main-takeover-integration/README.md)。上游公開 JSON 串流大小限制的原始驗證保留於 [R72 證據](../20261209-r72-public-body/verification.json)。原 R71 與 R72 收據保留各自的 sourceCommit、evidenceCommit 與當時測試數；390 是本次合併後的完整 Node 測試數，不與舊數相加。

## 交付界線

這是同一產品主線的實作、建置與工程整合驗證。完整公開登入、真實正式會員資料、Web 與 API 全流程、S3 佇列／交付／撤權、Android 正式 App 宿主與發行，以及 Beta API 與正式站切換仍依各自實際條件執行。本次未遷移持久資料庫，也未切換公開服務。`completedWorkItems` 維持空陣列，不將局部測試當作整項正式驗收完成。
