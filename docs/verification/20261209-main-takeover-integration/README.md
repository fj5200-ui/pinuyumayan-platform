# MAIN R71：四機接手與跨端私訊整合

日期：2026-12-09，Asia/Taipei。世代沿用 `rebuild-20261206-1820`。
接手基線為 `8104438a77ea4ddf10acdbb4c509c0bbd1b53d94`。

本輪交付包含程式、隔離功能驗證、跨機 API／資料庫操作及來源證據。
正式發布與全站驗收仍依原有品質條件辦理；本收據的
`completedWorkItems` 為空，不把部分功能或測試筆數轉成全站完成度。

## 採用與整合

| 工作線 | 本輪實際成果 | 原始來源 |
| --- | --- | --- |
| W1 | 私訊按對話保留當頁草稿與不確定傳送的重試編號；返回列表與重新開啟同對話可續編輯；會話更換清除私有記憶體；較早訊息使用明確捲動補償 | 035b3624f8ab |
| Z1 | 既有 communication 業務、收據驗證與無本文稽核同交易；migration 045；原生 Bearer 資源入口共用既有 actor、Session、SQL、同意與封鎖規則 | 65245bc8c1db、4de6814de495 |
| S3 | 單一明確 WAV 來源的私有轉碼 worker：來源 SHA、AAC／Opus 真實編碼、ffprobe／輸出 SHA、資源限制與獨占輸出 | bee2f6fd614e、a7029741d63d |
| Android | 型別 client、限核定 HTTPS transport、Compose 私訊、既有 Keystore 日誌保存待確認訊息；導航落盤競態與跨整頁刷新游標回歸；Surface／系統列留白修正 | ba30c7df8956、7505bcbfab27 |

使用隔離 worktree，原 `dev/w1`、`dev/z1`、`dev/s3`、`dev/android` 保留。
Web、API、Android 沿用 `platform_communication`。Z.ai 的獨立 DM 候選及
migrations 042–044 留在原分支，未採入本輪；該候選另建資料層，沒有沿用
目前通訊的隱私、封鎖與冪等路徑。045 直接接現有 001–041，沒有偷偷套用 042–044。

原始提交與整合提交不同時，以 `source-parity.json` 的路徑與位元組比對追溯。
整合建置記錄的來源為 `cec1a7663e0beb3d425caefc16771c2dd13048d9`；
其後 Android 測試支架及 Surface 修正分別有自己的裝置建置與來源證據。
Web／API／儲存及 Android 業務核心的變更範圍另做來源比對，沒有把不同版本的結果混成一次完整驗收。

## 驗證結果與邊界

| 驗證 | 實際結果 | 範圍 |
| --- | --- | --- |
| 整合 Node | 383／383，無失敗、無跳過 | 本 repo 主測試套件 |
| API TypeScript | exit 0 | 整合 API 程式 |
| Web production build | exit 0 | 本輪 Web 最終程式，包含初次建置後的小型競態修正 |
| 進度收據 Python | 8／8 | 既有收據與證據驗證機制 |
| Web Chromium | 7／7；舊版基線 2 過、5 失敗 | 真實 React 元件與 hook，隔離 HTTP fixture；未冒充完整登入／BFF／公開 API E2E |
| Z1 native HTTP＋PostgreSQL | 78／78 | 真實隔離資料庫、授權、同意、封鎖、冪等、稽核故障回滾；42 個 migrations 成功 |
| S3 | 23／23 單元／邊界；9／9 真 FFmpeg E2E | 私有合成 WAV，無正式物件寫入或公開發布 |
| Android JVM | 202／202 | 180 既有＋22 私訊回歸 |
| Android 跨機 client | 7／7 | 真實 Z1 native API／PostgreSQL，無 BFF；經受控測試轉接 |
| Android 裝置功能 | 10／10 | API 36 單一既有 emulator；真控制操作、Keystore、Activity 重建、不重複傳送、22 筆歷史、已讀、封鎖 |
| Android 視覺修正 | PASS | 實際明暗背景與正文、按鈕安全區及座標點擊；使用明示本機 fixture，與真實 API 次數分開 |

各套件有重疊，不能相加作為獨立測試總量。Z1 的 78 項包含先前 66 項流程；
Android 的歷次 197／200／201／202 是版本演進，不能累加。

Web 草稿只存在該頁記憶體，沒有宣稱跨裝置或重啟保存。
Web 會話變更的瀏覽器個案覆蓋多對話草稿及離頁警示，未另行驗證「未完成 retry
加延遲回覆」組合；原始測試名稱的 retry 字樣不應擴大解讀。
舊版捲動 anchoring 也通過該個案，因此這次是明確補償與回歸保護，沒有聲稱
重現原版捲動故障。

Android 功能操作中的深淺切換，只證明切換可執行。人工查看原 PNG 發現正文
黑字／白底及底部系統列重疊，故保留原圖並另修 Surface／insets。
修正後的合成視覺驗證、顏色、控制範圍及座標點擊結果另有來源，未混入 7 項真實 API 測試。

## 私人資料、來源與清理

原生資源為 `/api/v1/native/member/communication`，正式 client 不攜帶 BFF key；
Web 原 `/api/v1/identity` 的 BFF guard 保留。
原生入口沿用已核發 Session，尚未新增正式原生登入或 token 發行流程。

跨機 fixture 只使用隔離合成帳號。App 的 actor placeholder 經 Android loopback、
W1 已授權且核對主機公鑰的 SSH、Z1 本機 relay 接到真實 API；真正合成 Bearer
留在 Z1。此證據不等同公開 TLS 或正式身分驗收。
測試 API／DB 沒有公開埠，沒有外寄郵件。臨時資源清理結果記於
`cleanup.json`；既有 emulator、其他工作區與服務保留。

S3 worker receipt 固定 `publishAllowed:false`。上傳事件、持久佇列、
衍生檔上傳及撤權鏈仍待整合；未核定文化或私有媒體沒有因本輪驗證而公開。

## Beta 與持久資料的實際狀態

2026-12-09 09:53 的預設 curl HTTPS 探測：Beta Web 200、Beta API 502。
原始觀測記於 `public-entry-curl-observation.json`。
Python urllib 的另一份探測得到 403，亦獨立保留；不把不同客戶端結果混為一筆。
本輪沒有切換 Beta 或正式 API／Web 容器。

既有 R44／R46 包裝、R63 還原、R64 盤點成果已核對。
本輪 Schema／ACL 預檢確認舊 Beta 還原副本仍是舊 schema；
目前新版 validation DB 也缺 025–027 等基礎表、部分 019–036 功能物件及
037–041／045 的必要規則。沒有 migration ledger，物件存在不代表整份 SQL 已完整套用。

R63 的固定備份雜湊仍相符，archive 含 135 個 ACL entries；
舊還原程序的 `--no-owner --no-acl` 證據不能代替 ACL／角色還原驗證。
這些是明確的接線工程待辦，未寫原始資料庫，也未把不完整的副本接到公開入口。

## 接續工程

1. 沿既有備份與還原工具，在私有一致性副本核對完整依賴、函式、constraints、
   角色與欄位 ACL，處理目前 schema 差異，再驗證通知、Passkey／裝置及通訊交易。
   真實來源到目的資料映射與公開權利範圍需各自保留證據。
2. Android 接同一原生產品的正式宿主、導覽及已驗證 Session 發行流程。
   已核對 `dev/android`，目前沒有可直接採用的完整 Application／NavHost；
   驗證 Activity 不計作正式 App。
3. S3 接既有上傳事件及持久佇列，補衍生檔交付與撤權流程。
4. 同版 Web／API／持久資料與授權範圍通過後，再完成公開入口切換與獨立驗收。

## 分線證據

- [Web 草稿與重試](../20261209-takeover-web-messages/README.md)
- [通訊交易與稽核](../20261209-takeover-communication/README.md)
- [原生資源授權](../20261209-takeover-native-communication/README.md)
- [S3 真實轉碼](../20261209-main-takeover-s3-transcode/README.md)
- [Android JVM、跨機、裝置與視覺](../20261209-android-communication/README.md)
- [持久資料 Schema／ACL 預檢](../20261209-schema-acl-preflight/README.md)

原始失敗、修正後成功、raw／正規化 log hash 均按來源保留。工程提交、
Git 主線整合、公開進度發布、正式服務切換及獨立驗收是分開的狀態；
寫入交接不代表另一個對話或管理者已讀。

MAIN 另檢視修正前後的深色 PNG：新版本正文與背景已正確切換，傳送按鈕在系統列上方。裝置量測保留 52px，實際 Touchscreen 點擊得到一次本機 fixture 收據；本段不擴稱完整無障礙或實體手機驗收。
