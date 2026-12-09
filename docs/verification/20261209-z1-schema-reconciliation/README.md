# Z1 完整資料副本 Schema／ACL reconciliation

2026-12-09 11:58:43–11:59:50（Asia/Taipei）。來源 `3ee49719854168dd0287e716bef4d29c2f04bc97`，實際 job `dzexvwzgra` exit 0。採用 R73 已固定的私有 pg_dump，沒有連線或寫入原資料庫，也沒有切換 Beta／正式站。

## 已完成

- 以既有固定 PostGIS 映像建立兩個 `network=none` 容器：從零 reference 與保留 OWNER／ACL 的資料副本。
- 明確目標 `--through 045`：reference 執行 001–041、045 共 **42** 份；副本補齊已審查的 019–041、045 共 **24** 份。042–044 仍不是本主線的一部分。
- **17 個 schema、91 個 relation、644 個 column、415 個 constraint、133 個 index、120 個 function、17 個 trigger、15 個 sequence 定義、952 個 ACL 條目**逐項精確相同。函式預設參數、language、parallel、owner、安全屬性、欄位／資料庫 ACL 均納入；policy、自訂 domain/enum/range、default ACL 與 role membership 在此基線皆為 0。
- 原 **48 張表、31,301 列**的全部原欄位值以完整 row multiset SHA-256 比對，包含重複列計數；migration 前後與功能測試回滾後完全相同。包含 13,000 族語列、3,605 權利紀錄與 8,500 PostGIS 參照列，不能把合計全部稱為文化資料。
- 原 **11 個 sequence**的 last_value／is_called 保持不變。候選 dump 在功能測試前固定，避免測試造成不回滾的 sequence 間隔進入候選。
- **兩個 runtime**以實際 TCP／SCRAM 認證登入；錯誤密碼與直接讀取私人訊息表皆確實拒絕。runtime 沒有 migration ledger 讀權，身分 runtime 保留 communication procedure 執行權，status runtime 沒有。
- **7 份功能 SQL**通過，共 78 個 PASS notice，涵蓋 FK／資料完整性、Passkey 登入與註冊交易、裝置撤銷、管理者交易授權、支援通知、私人訊息。另 **3 個 FK 回歸案例**通過，包含預期失敗的真正孤兒及 MATCH FULL 混合 NULL；預期 exit 3 代表該反例正確被拒絕。

## 修正的實際根因

來源副本殘留 `platform_identity_admin.revoke_role(uuid,uuid,uuid,uuid,text)`，目前 API 與 028／032 已使用 bigint grant ID。032 已收回舊 overload 的 runtime／PUBLIC 權限，本次以精確 body SHA-256 前置檢查及 `DROP ... RESTRICT` 移除副本中的舊函式；遇到不同內容或依賴即失敗。

另一個差異是 `reviewed_aliases_alias_check` 經 pg_dump／重新解析後，等價 AND 運算樹的括號不同。本次只對已確認的這一個定義，以 010 原始 BETWEEN 寫法重建並驗證，保留嚴格 catalog 比對。

此外，既有 `tests/data-consistency.sql` 用任一 FK 欄位非 NULL 的 OR 判斷，會把 040 合法保留的四筆未綁 Passkey 舊 session 誤報為孤兒。已改為 PostgreSQL MATCH SIMPLE／FULL 正確規則，並用 NOT EXISTS 按列計數，修復 EXCEPT 去重造成的孤兒數低估。未刪 session、未猜測 credential。

## 可重現執行

```sh
python3 scripts/reconcile-validation-database.py \
  --backup /srv/pinuyumayan-validation/main-r73-acl.9o6wlwuq/current.dump \
  --backup-sha256 1f0f3fef1776fcc5340c947ec309ab64753c01956666f3e440acd8b7792d4980 \
  --output-parent /srv/pinuyumayan-validation \
  --through 045
```

程式要求乾淨且已提交的來源，啟動與結束核對 Git 及 migration bytes，拒絕與既定缺口不同的資料庫。較晚 migration 會明列 `excludedLaterMigrations`；不把 045 驗證宣稱為後續版本驗證。

`verification.json` 記錄私人候選 dump 路徑、SHA-256 與大小；實際資料只保存在 Z1 私有目錄，未進 Git。候選有 42 筆 owner-only ledger，區分當輪實際執行與當前結構等價，未宣稱還原前的歷史 migration 曾經執行。

## 證據與界線

完整原始紀錄在 Z1 `/srv/pinuyumayan-validation/reconcile.3ralhuz3/`。公開提交只含 schema／雜湊／計數／測試結果。`trial-history.json` 保留所有失敗與修正，沒有把早期失敗改成成功；`log-provenance.json` 記錄行尾空白正規化前後 SHA。

此來源仍是現有 validation/status 資料副本，五個既有帳號屬明示驗證資料。舊 Beta 235 表的完整 legacy→MAIN 映射、權利核定、真人登入、SMTP 實寄、公開入口及正式發布仍不在本收據完成範圍。後續 046 需另外追加驗證；本次沒有計入完成權重。兩個臨時容器與自有秘密已清理，固定私有候選 dump 保留供 MAIN 同版 API 配對。
