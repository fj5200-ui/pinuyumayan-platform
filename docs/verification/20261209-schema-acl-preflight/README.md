# 目前 MAIN Schema 與 ACL 只讀預檢

2026-12-09 09:51，Asia/Taipei。這是工程預檢；沒有還原、套用 migration、
修正原資料、發布內容或修復 Beta 502。

比對的遠端 main 為 `8104438a77ea4ddf10acdbb4c509c0bbd1b53d94`，
其 migrations 為 001–041；另列本輪待整合的
`045-communication-audit.sql`（來源 `65245bc8...`）。
不能將本報告視為之後 main 推進版本的自動驗收。

## 來源與方法

- 沿 R64 的舊 Beta 隔離還原副本
  `pinuyumayan-beta-api-restore-20261206-r01` 檢視系統 catalog；
  此容器 network=none，沒有公開埠。
- 檢視 R64 指向的 `pinu-rebuild-status-db-r01` 新版驗證資料庫，
  沒有公開埠；沒有讀取帳號、訊息、文化候選或私人資料的列內容。
- 兩邊都以 `default_transaction_read_only=on` 加 `BEGIN READ ONLY`，
  配合 8 秒 statement timeout、1 秒 lock timeout，最後 ROLLBACK。
- 使用原有 `scripts/restore-verify.sh`、R63 還原紀錄與固定備份的 SHA-256
  核對程序；本輪只讀取 backup archive 的 TOC，沒有啟動還原。
- migration-markers.json 逐一列出 SQL CREATE 物件是否存在。
  **物件存在不等於該 migration 完整套用**；新版資料庫沒有 migration ledger，
  所以不推測精確「已套用到第幾版」。

所有 SQL 在 inventory.sql，可重現；輸出只包含結構、授權、雜湊與布林值。

## 已確認的版本差異

### 舊 Beta 還原副本

235 張非系統／非 topology table，仍使用 pinu_identity、pinu_next、pinu_product
等舊版 schema。沒有新版 identity、platform_communication，也沒有新版
pinu_identity_runtime、status_reader_writer 角色。舊版 pinu_next.schema_migrations
不能當作新版 migration ledger。

因此它仍可作為隔離的舊資料來源；本輪沒有證明 legacy→MAIN 映射、
資料權利核定或正式會員遷移。不能直接在此舊結構上只追加 037–041。

### 目前新版 validation DB

下列 migrations 的必要 CREATE 物件確實缺少；完整物件名稱在
migration-markers.json：

| Migration | 缺少的功能物件 |
| --- | --- |
| 019 | 通知支援 cursor 的 valid_id 函式 |
| 020 | 知識回饋 table、驗證、歷史、詞彙等函式 |
| 021 | 首頁修訂查詢及還原草稿函式 |
| 022 | 文化地圖 viewport 查詢函式 |
| 024 | 搜尋治理摘要函式 |
| 025 | pending_registrations、mail_deliveries |
| 026 | recovery_codes、step_ups |
| 027 | passkey_credentials、passkey_challenges、device_requests |
| 031／034 | 部落／圖層／GIS audit table 與公開 GIS 讀取函式 |
| 032 | platform_identity_admin.require_admin |
| 033 | identity.complete_registration |
| 036 | 官方徽章與授予 table 及其服務函式 |
| 037／038 | Passkey 登入／註冊完成函式 |
| 039 | 裝置 actor、清單、申請及決策函式 |
| 040 | session credential 來源欄位、兩個 trigger 及其函式 |
| 041 | 現有 poll 尚未使用 support-aware valid_id cursor 規則 |
| 045 候選 | identity.audit 尚無十個 communication 事件 |

041 與 045 依實際函式／constraint marker 判斷，不只依 CREATE 名稱。
沒有在上表出現的 migration 也不能因部分同名物件存在就斷言完整套用。

**037–041 目前不能獨立安全補上：** 037 首先需要 027 的
identity.passkey_challenges／passkey_credentials，但這兩張表都不存在；
039 還依賴 026 的 step_ups。041 又依賴 019 的 valid_id。據此沒有執行
原先假設的「只補 037–041＋045」演練，避免產出表面成功而仍缺基礎規則的副本。

## ACL 結果

已具備：

- pinu_identity_runtime、status_reader_writer 均為非 superuser，
  沒有 create-role、create-db 或 bypass-RLS。
- identity runtime 有 identity、communication、notifications 的 schema usage。
- communication.read／mutate 只讓 identity runtime 執行；
  status_reader_writer 沒有執行權。
- 兩個 runtime 都不能直接 SELECT／INSERT／UPDATE／DELETE 通訊私有表；
  另以 has_any_column_privilege 核對沒有 SELECT／INSERT／UPDATE 欄位授權。
- identity runtime 僅具有 audit 的 event、account_id、session_id、request_id
  欄位 INSERT 權；status_reader_writer 沒有這些權限。

需要補齊或重新驗證：

- 現有 notifications.poll ACL 包含 `=X/pinu_owner`，即 PUBLIC EXECUTE；
  status_reader_writer 的 has_function_privilege 因此為 true。
  該角色對 notifications schema 的 USAGE 為 false，不能把單一函式 ACL
  差異直接說成已可繞過授權。041 已明確撤回這項 PUBLIC EXECUTE，
  還需要在完整副本驗證 runtime 保留與其他角色拒絕。
- 037–040 函式／基礎表不存在，不能宣稱其最小權限已配置。
- 045 所需 audit 欄位權限已有，但事件 CHECK 尚未允許新事件，
  因此新版稽核交易需先完成 migration。

## 備份與 R63 還原程序

固定備份 `pinu_status-20261208-154627.dump` 的 SHA-256 仍為：

`442036f8a8fc15fe4a92987a7702866094fa4f7bf6c834d5f9426bb197732071`

與 R63 receipt 相同。其 566 個 TOC entries 包含 **135 個 ACL entries**。
R63 50-table counts 的雜湊仍與當時 expectedCountsSha256 相符。
當時 R63 成功還原 50 張表並核對 68 個 FK，這些是既有證據，
不是本輪重跑；本輪非 topology table catalog 為 48，範圍不同。

R63 runner 使用 `--no-owner --no-acl`，故它證明資料與完整性還原，
**不能證明 135 個 ACL entries 或角色擁有權已還原**。不能把「backup
包含 ACL」和「以前已驗證 ACL restore」混為一談。

## 下一個可直接執行的非破壞性演練

1. 對目前 validation DB 取得一致性 pg_dump，留在 Z1 私有目錄，
   同步固定 table counts、catalog／ACL 與來源 SHA；原資料庫維持只讀。
2. 沿 R63 的固定映像、network=none、template0、新容器及 cleanup 保護建立副本。
   先準備無來源密碼的測試角色，再決定保留 ACL 的 restore 路徑；
   R63 既有 --no-acl 路徑只作完整性基準。
3. 依本次完整缺口建立依賴順序，先確認部分已存在物件的函式定義、
   constraints 與 grants，再補 019–036 的實際缺項，之後才執行 037–041、045。
   不能將全部 SQL 不加判斷重跑，也不能只看最大的 migration 編號。
4. 在該副本核對原 counts、FK、session 約束、runtime 正反向 ACL，
   再跑 Passkey／device、通知 cursor 與通訊 audit 故障回滾測試。
   輸出 public-safe receipt 後清理自己的容器。

這個前置差異盤點仍需完成，故本輪停在可證據的缺口，沒有對原資料硬修。
舊 Beta identity_users=0、驗證 DB 五個帳號是 R64 的既有觀測，本輪不讀身份列；
這些驗證帳號不能計作正式會員。

## 本輪未做

無資料庫寫入、無新 restore、無 migration、無公開切換、無外寄郵件，
沒有更動 Android 正在使用的 interop API／DB。另行管理其限時保留由
原有 interop keeper 處理，不屬本次 schema 預檢。
