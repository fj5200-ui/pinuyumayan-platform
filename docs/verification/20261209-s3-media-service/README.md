# S3 常駐私人轉檔服務與跨機持久接線

觀測與驗證時間：2026-12-09 14:12–14:33（Asia/Taipei）。

## 來源、採用與實際狀態

- 基線：`6f2ada127d008e0edd4a6cd1149b0a403d321010`（R75）。
- 受測及現場部署的程式來源：`98b5db36093421f6a95f2094e92daa9449c7942e`。後續提交只補文件／證據，不重標現場 runtime 來源。
- 同一 `apps/storage-pipeline` 新增 daemon 與 systemd 配置，沿用現有 migration 046、`runTranscodeQueueOnce`、租約、續租、FFmpeg 及私人交付收據，沒有第二套 queue。
- S3 現場 `pinuyumayan-media-worker.service` 為專用非 root 帳號，已啟動並 enabled；CPU 上限35%、低I/O、512MiB、64 tasks、ProtectSystem=strict。這是已接線服務生命週期，沒有新增／恢復 ChatGPT 排程。
- `/opt/pinuyumayan/media-worker/releases/98b5db36093421f6a95f2094e92daa9449c7942e` 的159份runtime／dependency檔與實測副本逐SHA一致。現有儲存與Caddy容器的啟動時間未改；沒有掃描、改寫或公開既有媒體。
- 憑證經現有安全通道保存於root私人目錄，systemd LoadCredential提供服務專屬只讀副本；沒有把值放入unit、config、argv、Git或日誌。

## 新增驗證

| 範圍 | 實際結果 | 證據 |
|---|---|---|
| 設定、私人憑證、目錄及健康邊界 | 4/4單元通過 | `unit.log` |
| Unit配置與差異檢查 | exit0 | `systemd-verify.log`、`diff-check.log` |
| 真systemd／非root／PostgreSQL／FFmpeg生命週期 | 11/11檢查通過，Job `3ntrvl30xn` exit0 | `lifecycle-verification.json`、`service-journal.log` |
| S3→Z1既有WireGuard真SCRAM與權限邊界 | 10/10檢查通過 | `cross-host-connect.json`、`verify-cross-host.mjs` |
| 真跨機持久queue與私人輸出 | 唯一指定合成來源job13，done／attempt1 | `cross-host-job.json` |
| 現場服務重啟 | MainPID2159997→2160575，idle／ready；unit enabled | `live-service-state.json`、`live-service-journal.log` |

生命週期測試使用固定 PostGIS映像 `sha256:01a6a70e41e6c4467c8f55f6063555ed72db2d6662cd0d571040d42eadaeb6f6`、明示的030前置fixture及真030/046。它測的是新daemon的停止、重啟、SIGKILL後租約恢復、真DB失聯／重新連線、consumer互斥、越權憑證拒絕、來源保留與日誌去敏；**不是再跑或冒充完整43份schema驗證**。當中的兩筆音訊亦為合成fixture。測試單位、容器與臨時憑證均清理；原私人測試成果保留。

## 真正跨機接線

Z1持久candidate只在WireGuard `10.77.64.12:5433`接收S3來源 `10.77.64.13` 的專用media子角色。兩角色均用真TCP/SCRAM登入；錯誤密碼得到28P01；私人accounts與queue直接讀取被42501拒絕；producer不能claim。worker啟動額外拒絕producer／identity成員、表直接權限及高權限角色。現場既有pinu0路由及握手亦已確認。

14:28:20完成的job13，來源為**明示合成的1秒WAV**，96,044 bytes，來源SHA：

`0a8f76d89c709043814cb74f331a4578d17ff61256303bd0019a263d053f86e8`

資料庫done／attempt1與兩個實際FFmpeg輸出一致；輸出由UID995持有、0600，`keepOriginal=true`、`publishAllowed=false`。收據SHA：

`44bb55c6b813c1033f661d93589843722b05c5581873eb49ed60f9289b6d603b`

這證明同一產品S3 daemon與Z1持久candidate接線，**不能算真人錄音、文化權利、上傳事件、公開媒體或正式營運驗收**。依Z1獨立讀回，原queue是空表；既有sequence=12延續得到id13。不存在「原12筆legacy任務」的證據，早期訊息中的這個推測已撤回。

## 實際發現及修正的問題

1. 初次Job `iyarxya13p`失敗：systemd255的LoadCredential在只讀tmpfs中以root0440＋服務ACL提供檔案，原先「必須同UID／0600」判定拒絕真實服務。修正只接受精確 `/run/credentials/<unit>` 的只讀tmpfs／ramfs、root所有且無寫入／其他人權限的單一檔案；普通group-readable文件仍拒絕。原失敗log及清理狀態保留。
2. 測試harness原使用queue回傳`state`而非正式`status`，已依既有SQL契約修正，不改SQL；第一次測試尚未走到這個斷言。
3. 首份跨機檢查將PostgreSQL `inet::text`的`10.77.64.13/32`和裸IP比較，因此passed=false；真登入及權限實際已成功。改用`host(inet_client_addr())`後重新實測10/10，不把前一份算成功；`cross-host-connect-first.json`保留。
4. 現場服務重啟瞬間RuntimeDirectory按systemd正常清除，第一次讀health碰到FileNotFound；改為等新程序產生health後讀回，沒有重跑已通過的整套生命週期。

## Media 525：已校正到真正origin

14:31–14:32透過Cloudflare API唯讀核對：

- media.pinuyumayan.tw唯一A紀錄是 `202.6.204.191`、proxied=true；此IP經主機讀回確屬 **L1**，不是S3。
- 沒有zone的http_request_origin入口規則（API404）；Worker routes、active Page Rules及Load Balancers均空。
- L1目前Caddy適配後host集合只有主站、www、api、cms、beta，沒有media；本機443指定media SNI也實得`TLSV1_ALERT_INTERNAL_ERROR`。
- L1 Caddy資料中的已查公開憑證SAN為beta、cms、www、api、主站及auth，沒有media。這是已查範圍的證據，不代表全機任意位置都不存在憑證。
- S3本身亦沒有media vhost、既有alias cert僅storage SAN，但這**不是Cloudflare當前origin的定位依據**。

因此目前可定位的525阻塞是L1對media hostname缺少可用TLS站點。要完成新版公開媒體仍需把核定資產／存取權／撤權與cache失效接到明確的media gateway。此版新pipeline只完成私人queue，`/api/v1/media/validation`是明確受開關控制的驗證catalog，不能當公開權利gateway；沒有把舊L1服務整體判成不可用，也沒有將全桶代理或合成輸出公開。此輪DNS、TLS、Caddy及儲存ACL均未更改。

## 後續與復原

現有worker已idle待核定上游提交明確來源。下一步是授權後的上傳事件→私人快照→producer入列、交付採用／撤權；沒有因文化內容待核定而停掉工程。

停止：`systemctl stop pinuyumayan-media-worker.service`。程式回滾需先停止服務，再將current切回已驗證版本；保留incoming／derived與資料庫queue，不倒回或清空資料來配合程式回滾。這是首次部署daemon，尚無上一個daemon runtime可直接切回；停服務就是本次新增consumer的安全回退，既有儲存與API不需一起停。

## Z1公開讀投影的獨立小範圍複核

14:35由S3線唯讀核對Z1實際Caddy檔SHA、執行中API映像及固定證據；確認GET／HEAD精確路徑允許、預設404、移除Authorization／Cookie／BFF／Generation／Proxy-Authorization，未開native／identity／validation／會員公開檔案。五個validation帳號active5→0的其他欄位指紋檔逐位元一致。46項路由與5次正確密碼拒絕是Z1線實測，本次只複核原證據，沒有重跑或增加登入attempt。

從S3用既有監測識別User-Agent: MAIN-Integration-Verify實際讀回3項：healthz200／ready=true、language/public200／scope=public且total0、identity/me404，全為no-store。此獨立讀回與現場設定相符；沒有把這3項視作完整正式驗收。原queue空表與唯一新增合成job13的Z1獨立回執也已讀回，收據及來源SHA與S3實檔相同。詳見z1-independent-review.json。
