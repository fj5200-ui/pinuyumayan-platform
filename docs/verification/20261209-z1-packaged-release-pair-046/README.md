# 046 佇列權限變更後的同庫封裝配對驗證

## 實測結果

**41／41 項 HTTP 檢查通過，046 新增的同庫相容風險已完成本輪驗證。** 工作 `5niigx88gf` 結束碼 0；台灣時間 2026-12-09T12:23:35.432074+08:00 至 2026-12-09T12:24:28.241992+08:00，12:24:29 完成清理。沒有新增失敗試跑。

| 項目 | 本次證據 |
| --- | --- |
| Runner 實測來源 | `2bfbc1153348ab26211ac58ea4a59e042d3fe543` |
| 固定 Web／API release | `926b948d05625a2d784ef32c81da0e5b6a44bb98` |
| 先驗 canonical 範圍 | through `045`，完整相等 |
| 045 canonical SHA-256 | `10213396ac90d74b7055e7cfa423cb789cf87e34335a2022b7e180cbbbaf1601` |
| 配對 schema 範圍 | through `046`：原045＋固定046 |
| 套用046後 catalog 觀測 SHA-256 | `b4b424e1a811f69b2969f3e2cce018aab29a7a9de30f39e8c1b4a7884b2ff937` |
| 套用前後原欄位保留 | 61 表、31,301 列，逐表 multiset 指紋完全相等 |
| 原 sequence 保留 | 15 個 last_value／is_called 完全相等 |
| 帳號／授權 | 5 個既有 validation 帳號、11 筆 grants 均不變；沒有計為正式會員 |
| 權利與語料 | 3,605 rights records、13,000 language entries、公開 projection 0，均不變 |
| Identity queue 直接 DML | SELECT／INSERT／UPDATE／DELETE 全部由 true 轉為 false；原5個RPC的 EXECUTE 全部維持 true |
| Identity sequence | 套用前已無 USAGE／SELECT／UPDATE；套用後仍無 |

完整檢查見 `verification.json`、`applied-migration-046.json` 與 `http-checks.log`。原41個檢查的名稱與HTTP狀態、測試程式的完整位元組、兩個映像皆與前輪一致，對照證據見 `fixed-scope-provenance.json`。容器、網路與秘密清理後另查其實際不存在，見 `cleanup-independent-observation.json`。

私有操作 stage：`/srv/pinuyumayan-validation/release-database.tifx0zuv`。輸入 dump 與原045證據保持原狀；本目錄沒有秘密、身分識別值、資料列內容或私有dump。

本輪處理單一整合風險：migration 046 撤回 `pinu_identity_runtime` 對 `platform_jobs.queue` 的直接 DML 與 sequence 權限後，既有固定封裝 Web／API 是否仍能在同一份資料庫上完成原有 41 項 HTTP 流程。

## 執行界線

先還原原 through 045 私有候選 dump，執行原有受限的 restore 修正，要求全 catalog 與既有 canonical SHA 完全一致，並驗證兩個低權限 runtime 的實際 TCP／SCRAM 邊界。其後才套用固定來源的單一 046；不重跑資料收斂，不重建映像，不改寫原 dump 或持久資料庫。

046 的來源固定為 `d4d1e9f3a1763c93d05c6cfc07d96c4522fbed90:apps/api/migrations/046-private-transcode-queue.sql`，SHA-256 為 `5a8037cb9cdcb6c72403496bb4d4a9be039475e04c57030c81e5777b288862f7`。新增 `--apply-046` 開關只允許這一份 Git blob；沒有接受任意 migration 路徑、外部 SQL 或未固定版本的入口。

既有 045 成功證據完整保留於 `../20261209-z1-packaged-release-pair/`。本次 `baseCanonicalThrough=045`、`applied046.sourceCommit/sha256` 與 `pairedSchemaThrough=046` 分別記錄；套用後的 catalog SHA 是本次副本的觀測結果，沒有宣稱取得從零重建的 046 canonical 比對結果。S3 先前已完成的完整 43 份 migration／FFmpeg 佇列驗證另行沿用。

## 套用前後的資料與權限檢查

在任何 HTTP 測試帳號、TOTP、訊息或狀態觀測寫入之前，使用相同的原欄位清單，逐表比較列數與保留重複列的 multiset SHA-256；另外比較所有既有 sequence 的 last_value／is_called。帳號、validation 帳號、角色授權、rights records、語料與公開語料 projection 的數量亦單獨核對。

新增的五個 queue 欄位必須在套用前不存在、套用後可為 NULL 且無 default；所有既有 queue 列的新欄位維持 NULL，沒有被自動轉成 managed transcode job。檢查新增狀態 constraint 與兩個有效 index。

權限檢查要求 identity runtime 對 queue 的 SELECT／INSERT／UPDATE／DELETE，以及 sequence 的 USAGE／SELECT／UPDATE 全部撤回；原 enqueue／claim／complete／fail／stats RPC 的 EXECUTE 保留。兩個 media 角色皆 NOLOGIN，沒有超管、建庫、建角色、複寫或略過 RLS 權限；有 DB CONNECT 與 schema USAGE，沒有直接 queue／sequence 權限。六個 scoped function 的 EXECUTE 依 producer／worker 精確分工，identity runtime 與 PUBLIC 均無權。

資料保留檢查完成後，使用與前輪完全相同的 HTTP 探針及固定 `926b948d05625a2d784ef32c81da0e5b6a44bb98` Web／API 映像，執行原有 41 項流程；後段新增的三個測試身分僅存在於這次隔離副本。

## 重現

```bash
python3 scripts/verify-private-release-database.py \
  --schema-verification /srv/pinuyumayan-validation/reconcile.3ralhuz3/verification.json \
  --release-dir /srv/pinuyumayan-validation/main-release-import-926b948d0562 \
  --output-parent /srv/pinuyumayan-validation \
  --apply-046
```

需使用具備上述固定 Git commit 與本機映像的乾淨 checkout。產生全新一次性副本與臨時秘密，沒有發布主機埠，結束後清理自身容器與內部網路。所有 private dump、密碼、帳號識別值與測試 session 均不提交。

## 解讀限制

這是同一個 046 副本上的實際封裝 HTTP 相容驗證。沒有加入新的 FFmpeg 測試、瀏覽器自動化、真人認證、原正式資料映射或公開切換；原 045 canonical 與既有發布限制仍保留。成功關閉的是已知 queue ACL 改動對固定 Web／API 流程的整合風險，不能擴張解讀為全部正式營運條件已滿足。
