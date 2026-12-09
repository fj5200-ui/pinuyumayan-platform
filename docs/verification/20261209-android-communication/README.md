# Android 私人訊息接手與跨機驗證收據

日期：2026-12-09，所有下列時間為 Asia/Taipei。

## 版本與範圍

- 基線：`8104438a77ea4ddf10acdbb4c509c0bbd1b53d94`。
- 功能程式：`ba30c7df8956a88e9d7cb7a4599230d3a960648d`。
- 固定裝置測試支架：`c3d3e632a0385cedf1c64d5df9ab799357a1aeed`。
- 原生 API 相依：`4de6814de495efe936da43fb5d7573822518f7b9`，沿用 communication JSON 契約、資料表、會員 Session、封鎖與聊天同意政策；不是 Z.ai 的另一套 /dm 資料層。
- 人工視覺複核後的最小修正：`7505bcbfab27b131f8c38af22eec921eb04a17f3`，僅新增 Surface 的 background/onBackground 與 safeDrawing padding。以下真實 API 裝置功能證據屬於前一功能版本；視覺修正的獨立裝置證據見本文件末節與 visual-artifact-manifest.json，不能把前一版深色截圖宣稱合格。

Android VPS：`vps3628187`。工作分支：
`main-takeover/20261209-android-communication`；
工作區：`/srv/pinuyumayan/worktrees/main-takeover-android-communication`。
保留原始 main 與 Z.ai `dev/android` 工作區，沒有覆寫其成果或正式部署。

## 已實作

原生收件清單、公開帳號搜尋、邀請／未讀篩選、對話／歷史分頁、邀請接受與婉拒、文字傳送、可視訊息明確已讀、封鎖與解除封鎖，使用同一套正式 communication client/controller/Compose 元件。訊息時間為 Asia/Taipei。

傳送前先寫入既有 Android Keystore 加密原子日誌。重試保留原 clientId，收到同 context／對話／動作的有效收據後才移除。記憶體草稿按對話保存，Session 關閉時清除。補上「落盤期間返回再開啟」競態與「重新整理跨過整頁新訊息」歷史游標缺口，均有真正回歸個案。

正式 HTTPS transport 限核定 origin／原生路徑、不跟隨重新導向、不快取私人回覆、有大小與 UTF-8/MIME 檢查，不含 BFF 秘密或 HTTP fallback。本次跨機實測明確注入受控測試 transport，因此不把它算成公開 TLS 已驗收。

## JVM 與實際 HTTP／PostgreSQL

| 收據 | 結果 | 證據 |
| --- | --- | --- |
| jmhcfsuzmh，09:50 起 | 202／202 JVM；180 既有＋22 私訊回歸 | jvm-and-live-history.log |
| 同一 job 的原生跨機 probe | 7／7 真實 native HTTP/PG | 同上 |
| sl010s28jg，09:45 起 | 201／201＋7／7，加入 enqueue/back 競態後 | jvm-and-live-reviewed.log |
| r05eganm8j，09:41 起 | 200／200＋7／7 | jvm-and-live-complete.log |

7 項包括：收件型別、同 Session context 的對話、相同 UUID 重試取得同一儲存序號、對方只見一筆、已讀收據、無權對話不可取得、全部轉送使用 native route 且沒有 BFF。

保留初期失敗：`ga1b8g9uvv` 的測試方法回傳型別不是 JUnit 所需 void（jvm-initial.log），及 `9rlno13ibd` 的測試局部變數 journal 被誤寫成呼叫（jvm-and-live-final.log）。修正的是測試支架；後續成功 job 與日誌獨立保存，未拿早期 exit 1 當成功。

## 固定 APK 與裝置操作

最終功能 APK 建置 job：`m7oe6pm8ox`，10:08 起，55 秒完成、exit 0。
裝置 job：`9qdecebo0e`，10:10 起，exit 0。
API 36 的既有 `emulator-5554`，1080×2340；只使用一個 emulator 與一個 Gradle worker。

APK SHA-256：
`bc427f0638e83aeaaa64765d42b832eb8e64eb15b1bcdf3c655868cc420dfb79`。

`artifact-manifest.json` 記錄 APK、來源提交、job 與圖／JSON hash。`final-build-inputs.json` 記錄 93 份 Kotlin、資源與建置輸入；完成裝置操作後逐檔重算，全部未變。`pds-dependency.json` 記錄實際既有 PDS 18 份來源，與 `eng-29-build/pds-native` 完全相同，aggregate SHA-256 為
`e7b72b23b9218cf424e0acd095e073c6b2f7e69ec0151dc2c3186b8176aaa72b`。
沒有用測試 stub 取代 PDS；該既有 PDS bundle 以檔案 hash 追溯，沒有虛構其 Git 版本。

10 項裝置操作全部通過：

1. 從真實收件資料開啟已授權對話。
2. 輸入草稿後返回、重新進入，草稿保留。
3. 待確認訊息寫入真正 Android Keystore 加密日誌，檔案不含訊息明文。
4. 重建 Activity 與 controller 後回復待確認訊息。
5. 服務端已真實提交而回覆被切斷，UI 重試沿用 UUID；對方只見一筆該輪唯一訊息。
6. 對方透過真 API 新增 22 筆；重新整理、操作較早訊息並實際呈現當輪第一筆。測試最多走 8 頁，不假設一次載完所有舊歷史。
7. 以畫面可見訊息序號操作已讀並收到服務端收據。
8. 深淺色切換可執行並取得截圖。**此項只證明切換／渲染，不等於原版視覺品質合格，見下節。**
9. 封鎖後 UI 與服務端均禁止傳送。
10. 解除封鎖後依既有同意政策保持 closed，不擅自重開對話。

`communication-runtime.json`、`device-instrumentation.log` 保存結果；
`relay-summary.json` 的 40 次原生請求全部核對實際 client generation header，沒有 BFF，且有一次服務端 200 提交後故意切斷回覆。摘要不含 token／訊息本文／帳號 ID。

## 保留的裝置失敗與人工視覺發現

- `72wi8xuqm8`：既有 emulator 的「System UI isn't responding」彈窗擋住畫面；API inbox 已回 200。保存 device-initial-system-ui-anr.json/log。在兩把既有裝置鎖內選擇 Wait，保留 emulator 資料，僅移除本輪驗證包；沒有 wipe 或另開 emulator。
- `0v3tfd8gdp`：已通過收件與草稿返回；服務端只收到一次 send 200，proxy 確實丟回覆，UI 已出現連線中斷及 pending 說明，但 UiAutomation 讀到舊按鈕文字。保存 device-stale-accessibility.json/log 及 relay-before-fresh-accessibility.json。改為 SDK 36 的 clearCache 再取新 root，並使用每輪唯一合成文字後，同一產品程式完成全部操作。
- 原始 communication-dark.png 人工複核發現正文黑字、畫面底仍白，以及底部系統列與按鈕重疊。原 10 項操作成功不能抵銷這個視覺缺口。已追加上述 Surface／insets 修正並通過下列獨立視覺重驗；原 PNG 保留供前後比對。視覺重驗使用明確的合成 transport，不混入真 HTTP/DB 次數。
- communication-pending.png 拍攝於 pending label 出現時，當下仍可見 busy 狀態；它證明新 label 已渲染，不單憑此張圖聲稱按鈕當時可按。真正同 UUID 重試由後續 UI 操作與伺服器唯一性檢查證明。

## 安全傳輸與清理

App 只使用 synthetic-actor-0/1 placeholder。Android loopback adapter 經 W1 已授權 SSH 轉送至 Z1 隔離 API/PG；真正合成 bearer 留在 Z1，native route 不讀／注入 BFF。未開對外公開 port，沒有繞過正式 HTTPS、Cookie／Origin 保護或 SSH host-key 校驗。

裝置成功後已移除唯一驗證 package 與自己的 adb reverse。Android proxy `4i11atdikn` 在 10:12 收到 complete 後 exit 0，root／Z1 已收到可提前清理通知。既有 emulator 保留。沒有發布正式 App 或部署正式 API。

## 尚未完成的正式整合

已核對原始 `dev/android` 的 `6bd5d275b24c90767113306c99c2f9a149ebdf94`：僅有 library manifest／Gradle，無已接好的 Application、Activity、NavHost。SessionManager 的採用條件仍是 validationOnly；SsoBridge 只是注入 CookieJar 的字串介面。因此本輪不能宣稱已完成正式 App 導航、真實原生登入／SSO／Passkey。

正式宿主仍需供應已驗證 issuer／account ID／token／session、登出與重新登入、正式導航，以及截圖／最近使用畫面隱私政策；公開 TLS 路徑、正式帳號、正式發布、完整無障礙／裝置矩陣與 FPS 也未在本收據驗收。搜尋與邀請控制已實作，但不把本輪已接受對話的裝置流程擴稱涵蓋所有邀請／搜尋操作。

## Surface／安全區修正後的裝置視覺結果

產品程式 `7505bcbfab27b131f8c38af22eec921eb04a17f3`；最後視覺 fixture `718b01cfe518a4bb2072113dce87e696b4be979b`。最後建置 `x02hs2lk5u` exit 0；裝置 `x3j6txabpb` 於10:30開始、exit 0，`communication-visual-runtime.json` 為 PASS。

這次只用明示記憶體 visual transport，沒有網路、真實帳號或新的 API/PG 次數。同一正式 Composable、PDS、Android Keystore 與既有 emulator 完成：

| 檢查 | 實測 |
| --- | --- |
| 明色背景／正文 | 實際像素背景 `#F1F3F8`；正文區4331個深色前景像素 |
| 深色背景／正文 | 實際像素背景 `#15151B`；正文區4738個亮色前景像素 |
| 非空草稿傳送按鈕 | enabled，兩色 bounds 均為 `[44,2024,1036,2156]` |
| 系統列避讓 | 畫面高2340px，bottom inset132px，系統列上緣2208px；按鈕底2156px，保留52px |
| 真實座標點擊 | Touchscreen `(540,2090)` down/up；本機 fixture 接受一次 send、畫面顯示收據且 Activity 保持焦點 |

已人工檢視 `communication-visual-light.png` 與 `communication-visual-dark.png`：正文與背景跟隨 PDS；enabled 傳送按鈕完整位於系統列上方。`communication-visual-tap.png` 保存點擊後畫面。這是本畫面顏色與幾何的驗證，未擴稱正式宿主、系統列圖示樣式、所有字級／裝置矩陣或完整無障礙驗收。

視覺支架早期兩次 FAIL 也保存：`mahgo9v1hj` 與 `0h32guhvy9`。真正原因是本機 mock 把 POST 請求的 `id` 誤讀成 `conversationId`；實際座標點擊已觸發 pending，正式 client 正確拒絕錯誤回覆。`SOURCE_TOUCHSCREEN` 的追加只是明確指定事件來源，不是這兩次逾時的根因。修正只改 mock 讀 `id`，回覆的 `conversationId`／`messageSeq` 保持原正確契約，沒有放寬正式 client。失敗資料分別為 `visual-initial-mock-field.*`、`visual-mock-request-field.*`，以及各自 build input manifest。

94份視覺建置輸入在建置至裝置結束期間保持完全不變；全部正式私訊 Kotlin 檔也與工作區逐byte一致。`visual-artifact-manifest.json` 保存來源、APK與證據hash。三份新視覺 Gradle log 只正規化行尾空白，原始VPS路徑／原始SHA／版本庫SHA見 `visual-log-provenance.json`，不因日誌格式重新建置。

功能APK已封存：
`/srv/pinuyumayan-validation/takeover-android-communication-20261209/artifacts/communication-native-ba30c7d.apk`
，重新校驗仍為 `bc427f0638e83aeaaa64765d42b832eb8e64eb15b1bcdf3c655868cc420dfb79`。原 `artifact-manifest.json` 已改指向此固定檔案。

視覺APK另封存：
`/srv/pinuyumayan-validation/takeover-android-communication-20261209/artifacts/communication-visual-7505bcb-718b01c.apk`
，SHA-256 `a3fd5b3e1b47df4be5d76013f271193ecd3e0106cdfdfb71336b31e5cb1b452c`。不把可被後續build覆寫的輸出路徑當唯一產物。

最終再次確認測試package、adb reverse、19717/18792 listener均已移除；原main及dev/android工作區乾淨。保留單一既有emulator、來源worktree與可重現證據。
