# S3 持久轉檔佇列接線驗證

- 基線：`65f59dba12c78168985031efd3b64915c116a005`（主線 R73）。
- 實際受測來源：`644cb91ae3092e222d537b4b5371fc0283516f6f`。
- S3 驗證作業：`ehv59nmo51`，exit 0。
- 開始／結束：2026-12-09T11:51:10.180083+08:00 至 2026-12-09T11:51:57.168172+08:00（Asia/Taipei）。
- 工作包 `eng-30-04`、`eng-30-06` 的局部工程接線；`completedWorkItems` 空陣列，不增加正式完成權重。

## 實際交付

沿用 `platform_jobs.queue`，新增 migration 046 擴充持久 lease/token、冪等入列、可接管的到期工作、有限重試與原子 delivery／done。producer 與 worker 為獨立最小權限角色；其他工作種類及既有舊版 transcode 列可沿用原函式。新的受保護工作不允許舊函式或 identity runtime 直接改寫。

S3 worker 從固定私人來源根取一筆已校驗快照，用每次 attempt 的 UUID 目錄執行既有 AAC／Opus worker。續租失敗會取消 FFmpeg；完成前重新核對雙產物及 receipt 的權限、大小、雜湊及來源，並同步目錄項目，才向 DB 提交。只有資料庫 done 的 delivery 可被佇列消費端採用。全部仍為 `publishAllowed:false`。

## 最終驗證結果

- **26／26** 邊界與回歸測試通過，0 失敗、0 跳過。
- **23／23** 實際 PostgreSQL／FFmpeg 整合測試通過，其中新佇列 14 項、原單檔 worker 9 項，0 失敗、0 跳過。
- 實際驗證兩個獨立 DB worker 競爭同一工作、來源冪等與衝突、角色權限、舊工作種類相容、完整雙輸出限制、過期 token 拒絕、第二編碼器失敗後新 CLI 程序重試。
- 實際 SIGKILL 已完成私人 receipt、尚未提交 DB 的程序；到期後新 worker 成功接管。舊產物保持不變，舊 token 無法提交。
- 實際讓 FFmpeg 子程序等待，接管 lease 後確認舊 worker 偵測失敗、中止子程序，不能記為成功。
- 真實 DB 提交後模擬回覆遺失：runner 回報 completion-unconfirmed，查詢仍是 done，再執行不重複轉檔。這一項是回覆遺失注入，不宣稱真正網路斷線測試。
- 改寫衍生檔、來源根外路徑、符號連結、寬鬆目錄權限、重試耗盡皆拒絕完成。

`verification.json` 保存所有受測原始碼 SHA-256、依賴版本、migration 雜湊與 sourceInputsUnchanged；開始至結束 HEAD 與受測輸入一致。`unit.log`、`e2e.log` 為最終結果，`log-provenance.json` 同時記錄原始與提交日誌雜湊。

## 已保留的前次結果

首次隔離 PostgreSQL 啟動時，pg_isready 誤將 Docker 初始化期間的暫時 server 視為正式資料庫 ready；目標資料庫尚未建立即失敗。fixture 已清理，改為對最終 TCP server 與指定資料庫執行 SELECT 1 後重試。此為測試啟動順序修正，沒有修改或放寬產品判斷。原始錯誤見 initial-readiness-failure.log／json。

中間版本為 26 單元、22 整合通過；之後增加目錄持久化與提交回覆遺失覆蓋，最終凍結來源重驗為 26／23。數量不累加。

## 範圍與清理

整合使用本機既有 PostGIS 測試映像、獨立限量容器、loopback port、臨時角色與合成 WAV。SQL 使用真正的 migration 030 與 046；030 非佇列前置表為明示最小 fixture，因此尚需 MAIN 於完整 001–046 副本確認整體 schema／ACL 相容。

測試容器、暫時登入憑證、node_modules 暫時連結及合成音訊已移除。S3 原正式桶、真人錄音、音檔驗證資料、舊 dev/s3 與既有服務沒有改動。本輪沒有部署排程或常駐 worker，也沒有接正式上傳事件；具權利媒體的入桶／公開交付及撤權仍待後續驗收。私人 abandoned attempt 保留給稽核，不由重試程序自動刪除。
