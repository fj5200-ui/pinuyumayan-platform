# MAIN 接手｜既有私人訊息交易與稽核

- 日期：2026-12-09（Asia/Taipei）；Z1 實際開發與隔離測試。
- 基線：`8104438a77ea4ddf10acdbb4c509c0bbd1b53d94`。
- 程式來源：`65245bc8c1db8496463e58b883dc76446e77b8ec`。
- 範圍：既有 `platform_communication`／`/api/v1/identity/member/communication`；未另建私訊產品。
- 原計畫對應：eng-17-02 私人訊息的授權、狀態一致性與操作稽核；部分功能驗證，`completedWorkItems=[]`。

## 實際修改

POST 使用同一 PostgreSQL 連線，依序執行 BEGIN、既有授權與 mutation 程序、回覆契約驗證、操作稽核與 COMMIT。契約或稽核失敗時 ROLLBACK，避免私訊已保存但必要稽核失敗。相同 clientId 重試沿用既有冪等語意，沒有狀態變更時不重複記錄操作稽核。

稽核僅保留固定操作事件、本人帳號／Session、Request ID 與既有時間，不記錄訊息本文、對方識別名稱、Token 或 BFF Key。事件涵蓋隱私偏好、追蹤／取消追蹤、封鎖／解除、開始／接受／拒絕邀請、保存訊息、更新已讀。

045 migration 僅擴充既有 identity.audit 白名單，保留原事件與權限。未採用 Z.ai dev/z1 的 042–044：該候選另建 platform_dm，未共用現有封鎖／隱私／冪等規則；候選原始提交保全於既有 dev/z1，未刪除、覆寫或部署。045 不依賴該三份候選；本次實際套用為 001–041 加 045，共 42 份。

## 驗證證據

| 驗證 | 結果 | 檔案 |
|---|---|---|
| 原主線的新交易回歸案例 | 0/4，預期失敗，沒有交易內稽核與回覆拒絕回滾 | before.log |
| 修改後 communication 專項 | 13/13，0 skipped | node.log |
| 真實 HTTP + PostgreSQL runtime | 66/66 | http.log |
| 原生聯測治具重跑 | 79/79＝上述66項加13項合成帳號與對話準備，不與66相加 | http-interop.log |
| API TypeScript | exit 0 | typecheck-final.log |
| 隔離空庫完整 migration 鏈 | 42/42 | migrations.log |
| 045 重複套用 | exit 0 | migration-idempotence.log |
| 預設 HTTP 治具清理 | exit 0 | http-cleanup.txt |

真實 HTTP 涵蓋 BFF、登入與 Session context、邀請與同意、第三方讀寫拒絕、封鎖與解除後不自動重開、closed mode、已讀同意、歷史／清單分頁、同一 clientId 重試與並發提交只保存一次。故意使隔離 DB 的 audit INSERT 失敗，確認 HTTP 503、訊息數與 conversation 更新時間均不改變；恢復 audit 後原請求可重試成功。另使用真正 pinu_identity_runtime 連線驗證異帳號 Session、撤權 Session 與直接私有資料表寫入均被拒絕。

## 保留失敗與修復過程

初始依賴快取不完整：main 的快取缺 WebAuthn；R67 執行快取缺 tsc／Node 型別。typecheck.log、typecheck-direct.log 保留後兩次失敗。改採 dev/z1 既有完整快取，package-lock SHA-256 均為 `34d6469022542316c7b9b6a2a7c449904bb71d541a3cd9eac38d843caaa808f8`，最終 API 型別檢查通過，未修改共享依賴。

第一次原生 interop 啟動因執行中腳本同時補上清理語句，shell 後續讀取位移造成 EOF；該次清理 exit 2、無留下容器。interop-initial.log 保留錯誤。固定腳本、先通過 bash -n 後重啟成功。預設 disposable 模式較早已通過完整66項。

## 重現與限制

在相同 lockfile 已安裝依賴、具有本機固定 Node/PostGIS Docker 映像的隔離工作區執行：

```sh
node --test tests/communication.test.mjs tests/communication-transaction.test.mjs
npm --workspace apps/api run typecheck
bash scripts/communication-http-isolated.sh
```

`PINU_COMMUNICATION_INTEROP=1` 僅供明確啟動的短期跨端驗證：容器只有 internal Docker 網路，合成帳號資訊寫入0600受限檔案，最多20分鐘或收到 interop.complete 後清理。預設模式不保留服務；不新增常駐執行器。

本證據是合成帳號與資料的隔離服務實測，不是正式資料庫遷移、正式會員、真人 Email、公開服務部署或正式產品全量驗收。原生 UI／裝置流程的結果由 Android 工作線另交，不把治具準備算成 App 完成。未變更全站權重、進度百分比、排程或正式環境。

部署順序：先套用045，再部署新API。回復舊API可保留事件白名單超集合，無需刪除資料或重寫歷史遷移。私訊、群組、附件、正式即時事件與完整營運驗收仍依原工作清冊完成。

原始日誌完整保留於Z1；before.log與typecheck-final.log僅清除行尾空白後納Git，雙雜湊與規則記於log-normalization.json。
