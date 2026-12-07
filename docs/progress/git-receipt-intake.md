# MAIN 進度收據接入

MAIN 以 Git 主分支審核並交付同世代收據。既有 W1 正式收據仍由原清冊程式與匯出程式讀取。新增收據可隨版本保存於 `docs/progress/receipts/`，保留工作包 ID、驗證結果及固定來源。

- 檔名等於收據 ID 加 `.json`。收據使用 `schema` 1，帶入 `generation`、`receiptId`、含時區的實際 `verifiedAt`、40 位 `sourceCommit` 與 `evidenceCommit`。
- `evidenceFiles` 存放 `docs/verification/<批次>/<檔名>` 及 SHA-256。驗證讀取證據提交中該路徑的位元組。來源須為證據提交的祖先，證據也須屬於本次 MAIN 來源。
- `completedWorkItems` 填已完成的既有工作 ID，並在 `rebuild-scope-v1.json` 的對應工作項目指定收據 ID。兩邊須完全相符才計分。隔離實作與部分驗證使用空陣列，仍可顯示在活動區。`testCounts` 可提供成對的通過數及總數。
- `acceptedScopeItems` 可核定既有 `plan-*`、`view-*` 或 `PAI-V2-*` 項目，鍵為既有工作 ID，值為對應 Git 收據 ID。沒有核定的項目延續原狀態。規劃群組的收據須驗收整組檢核項目，原權重及分母沿用清冊。

在已讀回 GitHub `main`、工作區乾淨的 W1 MAIN 來源執行以下唯讀命令。兩份輸出供既有限權驗證與發布流程使用。

```bash
set -euo pipefail
stage=$(mktemp -d)
python3 scripts/build-progress-manifest.py > "$stage/progress.json"
python3 /opt/pinu-upgrade-progress/export_current_receipts.py |
  python3 scripts/merge-progress-activity.py > "$stage/activity.json"
```

L1 原有 `publish.py --validate` 與 `publish_activity.py --validate-only` 可先核對兩份候選，再依既有程序依序發布加權清冊與活動。活動摘要沿用既有公開欄位、分類、測試數字與來源時間，歷史收據的格式及驗證沿用原程式。關聯維護交接見 [Issue #12](https://github.com/fj5200-ui/pinuyumayan-platform/issues/12)。

既有 L1 維護流程若只執行舊活動匯出程式，輸出只含既有交接目錄的收據。每次發布活動時使用上述合併輸出，才能同時保留 Git 與原交接來源的證據。
