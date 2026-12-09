# W1 固定封裝映像與 Z1 私有資料副本配對驗證

日期：2026-12-09，Asia/Taipei。實跑時間：12:15:09–12:15:30。

## 結果與可採用範圍

背景工作 `6l7y3ulbfq` 結束碼 0，**41／41 項 HTTP 檢查通過**。W1 已封裝的 Web 與 API 映像直接載入 Z1，使用已完成結構與權限收斂的私有 PostgreSQL 副本，實際執行健康檢查、公開資料篩選、身分與 CMS、私人訊息及 native Bearer 接線。

應用容器沒有掛載主機原始碼；測試沒有重建或替換 W1 映像。容器位於內部網路，沒有發布主機埠。資料庫擁有者憑證僅供隔離測試探針建立臨時帳號與檢查交易結果；API 使用各自的低權限執行帳號。完成後資料庫、Web、API、探針容器、內部網路與臨時秘密均已移除；保留原有不可公開的輸入 dump 與操作證據。

本次是 Node HTTP 用戶端操作真正封裝服務的整合驗證。Cookie 由測試程式擷取並手動帶回，沒有瀏覽器自動化；不能據此宣稱瀏覽器 cookie 行為、真人登入、真人 Email、Passkey 註冊或正式營運驗收完成。

## 可追溯版本

| 項目 | 固定版本／識別 |
| --- | --- |
| 世代 | `rebuild-20261206-1820` |
| 配對 runner 與探針實測來源 | `41931496ede35c3763ae0b78a7eef8986d93b9d2` |
| W1 Web／API 封裝來源 | `926b948d05625a2d784ef32c81da0e5b6a44bb98` |
| Z1 結構收斂實測來源 | `3ee49719854168dd0287e716bef4d29c2f04bc97` |
| API image ID | `sha256:8df9a2de59ab3092d683fbc80038361a00ec0c119fad91e39fdaee59b760eb2e` |
| Web image ID | `sha256:d42570836b9be145a7c835d1cf477c1603566b62713ed00f1fa59b4be06b1345` |
| 私有 dump SHA-256 | `e49ff54f4edca1e0e9f93cdaa10a8ca5491f350cf0ec557c111e3d5fc3938fc0` |
| Canonical schema SHA-256 | `10213396ac90d74b7055e7cfa423cb789cf87e34335a2022b7e180cbbbaf1601` |
| Schema 範圍 | 001–041＋045，共 42 份 migration；明確 through 045 |

API 產品內容採用與原基線一致的版本；W1 封裝另外包含既有 CMS 編譯頁面與執行時資源修正。這裡以固定 release commit 與 image ID 為驗證單位，不把 runner 的新提交誤稱為已封裝產品版本。

046 佇列變更在 S3 的完整 43 份 migration 隔離流程另有驗證，**沒有套入這份 through 045 私有配對資料庫**。本次報告不將兩份不同 schema 的結果混稱為同一個部署。

## 實際通過的產品流程

| 類別 | 本次實際結果 |
| --- | --- |
| 健康與 Web／API 接線 | API 與 Web 回報相同世代且 ready；Web status BFF 讀到真實 API；API 將此 Web 的 operational 觀測寫回副本 |
| 公開內容 | 已還原 public config 與 home API 回應 200；資料庫保留 13,000 筆 language entries、3,605 筆 rights records；公開語料 projection 為 0，API total 與 view 一致；validation 語料路由停用並回 404 |
| 未登入邊界 | API identity 無可信 BFF key 回 403；只有 BFF key、沒有 session 回 401；Web 與 native 私人訊息未登入均回 401；跨來源登入回 403 |
| 私人頁面 | `/messages`、`/cms/collaboration`、`/cms/system` 均實際產生 Next streaming 200 登入導向；檢查確切同源 `/login`、`next` 等於原路徑、`no-store`、Next redirect marker，且沒有輸出私人 workspace 標記 |
| 測試身分 | 在一次性副本新增 2 個 member 與 1 個有測試 TOTP 的管理帳號；三者由真正 Web BFF 密碼登入；身分符合契約且 validationOnly；回應 body 不含 token，session 位於 HttpOnly、Secure、SameSite=Lax 的 host cookie |
| CMS | 測試強驗證身分成功讀取 collaboration／system 概覽 API；兩個真正已編譯 Web CMS 頁面回 200，包含該測試管理身分，沒有導向登入 |
| 私人訊息 | 真正 Web BFF 讀取設定、更新偏好、建立邀請、接受邀請、發送訊息；同一 client UUID 重試回相同 messageSeq，只有 1 列訊息與 1 筆新增交易 audit |
| Native／Web 共用身分 | Native Bearer 讀到 Web 發出的同一筆訊息；帶 ambient browser cookie 回 403；Web 登出後同一 Bearer 回 401 |
| 低權限資料庫接線 | 兩個 runtime 角色均通過實際 TCP／SCRAM 登入；錯誤密碼遭拒、直接讀私人訊息表遭拒、不可讀 migration ledger；只有 identity runtime 可執行 communication RPC |

完整 41 個檢查名稱與狀態見 `verification.json` 及 `http-checks.log`。公開投影為 0 是此副本權利狀態的實際結果，不能將 13,000 筆候選語料計為已獲授權公開。

原來源中的 5 個合成身分未被當作正式會員資料。本次新增的 3 個測試身分、測試 TOTP 與訊息只存在於被清理的一次性資料庫，不進入候選 dump、Git 或公開服務。

## 還原差異與三次失敗

第一輪在還原後嚴格 schema hash assertion 停止，沒有進入應用驗證。該版本沒有保存逐項差異；第二輪補上差異證據，確認唯一差異為 `platform_geo.audit_id_seq` 的 owner ACL：還原結果只有 `pinu_owner USAGE`，canonical 額外具有 `pinu_owner SELECT` 與 `UPDATE`。

修正只允許以下完整前置條件成立時在一次性副本補回該兩項權限：差異種類僅 ACL、缺少的正好是這兩項、沒有額外權限、物件為該唯一序列且擁有者為 `pinu_owner`、完整原 ACL 與 canonical ACL 分別精確相符。任何其他差異繼續停止。修正後重新擷取所有 catalog，要求與已驗證 canonical hash 完全一致；最終 `catalog-differences.json` 為空。

這是本次 restore 路徑觀測到的 ACL 表達差異；沒有據此宣稱所有 PostgreSQL dump 均有相同問題。先前已審核的搜尋 alias CHECK 條件在 dump／reparse 後的括號結構復原也照既有精確 guard 執行。

第三輪通過 catalog 與 runtime 連線，停在 Docker 拒絕讓 `none` 模式容器直接同時連到另一個網路。修正為先移除本次自建資料庫的 `none` endpoint，再連到本次自建的 internal network；過程沒有發布主機埠或連入正式網路。第四輪 41 項 HTTP 全部通過。

| 工作 | 程式版本 | 結果與根因 |
| --- | --- | --- |
| `yp8x2gyj7l` | `7f814db3463beb8c2faeccf0a2190464a5e21855` | exit 1；還原後 schema hash assertion，該輪未保存逐項 diff |
| `vnumdjzphs` | `359e692` | exit 1；診斷重跑保存唯一序列 owner ACL 差異 |
| `b9s7hy70kt` | `ebabea9` | exit 1；catalog 與 runtime 已通過，Docker none 網路與新 internal network 衝突 |
| `6l7y3ulbfq` | `41931496ede35c3763ae0b78a7eef8986d93b9d2` | exit 0；41 項 HTTP、嚴格 catalog、runtime TCP 全通過 |

各輪均清理自身資源。首次失敗紀錄與根因釐清保留在 `trial-history.json`，沒有刪除或改寫失敗成果。

## 證據位置與重現

Z1 成功 stage：`/srv/pinuyumayan-validation/release-database.ckupdthj`。原始私有輸入：`/srv/pinuyumayan-validation/reconcile.3ralhuz3/reconciled.private.dump`。W1 封裝傳輸目錄：`/srv/pinuyumayan-validation/main-release-import-926b948d0562`。

在可存取這些既有私有輸入、具有 Docker 權限的 Z1 執行；checkout 須為乾淨且已提交的版本：

```bash
python3 scripts/verify-private-release-database.py \
  --schema-verification /srv/pinuyumayan-validation/reconcile.3ralhuz3/verification.json \
  --release-dir /srv/pinuyumayan-validation/main-release-import-926b948d0562 \
  --output-parent /srv/pinuyumayan-validation
```

命令會核對 private dump、兩份 image archive、manifest、transfer receipt、已載入 image ID／revision label 與固定 canonical catalog，建立全新副本及新秘密，並在結束時清理自身資源。輸入目錄不應公開或另行打包進交付檔。

本目錄僅提交不含秘密與資料列內容的 receipt、catalog 差異摘要、PASS 檢查與 cleanup 證據。`http-checks.log` 僅取原始 probe log 的 PASS／結果行；原始與提交檔 SHA-256 的對應見 `log-provenance.json`。

## 尚未涵蓋

舊資料庫的 235 表正式資料映射、真人身分／真人外部授權、完整瀏覽器操作、046 與這兩個固定映像的同庫配對、正式流量負載及新一輪基底映像 CVE 掃描，均不在這 41 項 HTTP 結果內。正式資料庫、Beta Caddy upstream 與公開入口沒有由本工作切換；MAIN 可據此採用同版私有配對結果，繼續處理實際發布條件。
