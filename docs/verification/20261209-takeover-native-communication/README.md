# 原生私人訊息入口驗證

日期：2026-12-09，Asia/Taipei。來源提交：
`4de6814de495efe936da43fb5d7573822518f7b9`。基底為本輪通訊交易修復及證據
`559a0a98d661c04c0f43dd923165edb2b88ecb60`。

## 實際改動

Android 可直接使用 `/api/v1/native/member/communication`，以已核發的有效
identity session bearer 存取同一 communication 服務。Web
`/api/v1/identity/member/communication` 的 BFF guard 不變。
兩個 Fastify sibling scope 共用 actor、session context、PostgreSQL
`require_self`、隱私規則、資料表及稽核交易，沒有第二套私訊 Schema。

Native 只註冊此資源 GET/POST。有效 Bearer 是授權依據；generation header
僅檢查相容性。拒絕 Cookie、Origin 及瀏覽器 Sec-Fetch-Site/Dest/User，
沒有 cookie 認證或 CORS 放行。Native request 不送 BFF key。
詳細協議見 `docs/contracts/native-communication.md`。

## 驗證結果

| 驗證 | 結果 | 證據 |
| --- | --- | --- |
| 真 HTTP + disposable PostgreSQL | 78/78 | http.log |
| 既有契約及交易回歸 | 13/13，零跳過 | node.log |
| API TypeScript | exit 0 | typecheck.log |
| 隔離資料庫 migrations | 42 個：001–041 及 045 | migrations.log |
| disposable fixture 清理 | exit 0 | cleanup.txt |

本次 78 項在 native bearer transport 上執行完整 consent、私隱、封鎖、
參與者、分頁、冪等重試、並行重試、讀取收據及稽核回滾流程，另驗證：

- 匿名、格式錯誤、未知及已撤銷 token 均被拒絕。
- 即使給 BFF header，沒有有效 Bearer 也不能使用 native 資源。
- generation 缺少或不符會失敗。
- Cookie、Origin、瀏覽器 Fetch Metadata 即使搭配有效 bearer 仍拒絕。
- Web 缺 BFF 仍回 403；同一 session 使用 Web 與 native 會得到一致私隱設定及 context。
- 強制 audit INSERT 失敗時，訊息及 conversation 更新回滾；修復後相同 clientId 可重試。

這 78 項包含原通訊流程，不能與前一份 66 項加總成獨立覆蓋量。
78 項 fixture job `zc1u808rb9` 已正常結束並清理；跨機 Android 的限時
interop fixture 是同一資料服務的另一個隔離測試實例，驗證證據由原生線另記。

首輪 native fixture 因過廣拒絕全部 Sec-Fetch header 而 403；Node 原生 fetch
自動附帶 Sec-Fetch-Mode。此 header 本身不作授權，改為只拒絕瀏覽器
provenance headers 後重新跑完整流程通過。初始失敗完整保留於
http-initial.log，沒有將失敗列為成功。

S3 線對上述 API 程式另做只讀安全 review，核對 sibling scope、Web BFF
保留、Bearer actor、SQL 撤權鎖、session context 及共用封鎖流程，未發現
本次新增授權漏洞。此為程式審查，不冒充獨立重跑的測試。

## 重跑

在有相同鎖定依賴與既有 Docker images 的隔離 worktree：

```sh
node --test tests/communication.test.mjs tests/communication-transaction.test.mjs
./node_modules/.bin/tsc -p apps/api/tsconfig.json --noEmit
PINU_COMMUNICATION_NATIVE=1 bash scripts/communication-http-isolated.sh
```

來源檔雜湊及摘要見 receipt.json。log-normalization.json 同時記錄原始及
清除行尾空白後的 SHA-256；原始紀錄留在 Z1 本輪 evidence/raw-logs。
未收入環境秘密、bearer、私有 API 日誌或 handoff 憑證。

## 限制與交付範圍

原生登入、session 發行／交換、Web cookie adoption、Passkey 與正式帳號
遷移沒有在本提交完成；既有 identity runtime 仍要求 validation_only。
測試帳號由原有受 BFF 保護的註冊／驗證／登入建立，限 disposable DB。
因此本結果證明原生資源接線及授權可用，不等於完整原生 SSO、真人信箱
驗證、正式營運或裝置畫面驗收。

本次沒有寫 main、沒有部署 Beta／正式服務、沒有外寄信件或公開監聽埠。
本資料不新增正式完成 work item；合併、發布與跨機 App 操作由 MAIN
以各自證據判定。
