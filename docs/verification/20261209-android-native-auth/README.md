# Android 原生認證與真 API 裝置接線

## 結果與版本

2026-12-09，Asia/Taipei。產品受測來源 **7087a1d4f1f3d06bc2db3474b3a5171171a5fb29**；隔離真 API／PostgreSQL 來源 **a494cfe40d18b8e652999e2bf2973da7f42c91f5**。同一 `apps/android` 原生宿主已接入 native identity，完成密碼登入、獨立 `/me` 驗證、會員私訊 inbox、Android Keystore 加密持久化、冷啟動／前景重新驗證、撤銷與失敗復原。

**最終建置與單元測試成功；31／31 JUnit，錯誤、失敗、跳過均為 0。既有 API 36 模擬器上，五個不同程序合計 18／18 操作檢查通過。** 最終 Job `ze42hj178l` Exit 0；建置 14:56:46 完成；裝置驗證 14:56:47–14:58:12。先前建置與失敗案例不重複計入數量。

## 實作

- `NativeIdentityClient` 使用固定 Beta HTTPS origin、嚴格 native 身分回應契約、16 KiB 回應界線、禁止重新導向及環境 Cookie。登入後必須再次 `/me` 驗證相同帳號、session、驗證層級及效期，再交給畫面。8 小時效期用收到回應時的時間驗證，避免把網路時間算成過長 session。
- `ManagedNativeSessions` 使磁碟資料、Intent、網址及瀏覽器 Cookie 無法自行成立登入。前景重新驗證會先隱藏舊私有畫面；401、時鐘回撥、過期、跨 session 回應及過時非同步結果均受控。取消後晚到的登入收據會進入撤銷流程。
- `AndroidNativeSessionVault` 使用 Android Keystore 的 AES-GCM，資料存於 `noBackupFilesDir`。登出順序為持久意圖、加密撤銷紀錄、清 active。若 pending 寫入失敗，保留意圖及可復原憑證，畫面明示「登出尚未完成」；下次程序不會把留下的 active 重新當作登入。初始讀取失敗時，兩份存活紀錄未讀回前不覆寫為空資料。
- 撤銷佇列不因裝置時間回撥或本地效期判斷而丟棄 token；待真 API 成功或 401 後才移除。AtomicFile 的 `.new` 登出意圖也會阻擋重新登入。寫入包含顯式 `fd.sync`、已提交檔案逐 byte 讀回、`.new/.bak` 殘留檢查及目錄 `fsync`；刪除同樣核對三種檔案皆無。
- 同一 PDS 私訊頁新增登入、選填 TOTP 與登出；密碼／OTP 不進入 `rememberSaveable`、設定、網址、Intent 或日誌。既有私有畫面 `FLAG_SECURE`、前景驗證及到期計時保留。

## 驗證範圍

| 證據 | 結果 | 實際範圍 |
|---|---:|---|
| `unit-native-client.xml` | 10／10 | 固定端點、header、OTP、回應契約、不同帳號／session、過期、TTL、失敗碼 |
| `unit-managed-sessions.xml` | 14／14 | 冷啟／前景、過時回應、寫入與讀取失敗、撤銷復原、時鐘回撥及取消順序 |
| `unit-host-policy.xml` | 7／7 | 同次執行的既有宿主政策；不是新增七項產品能力 |
| `device-login.json` | 8 checks | 真 UI 密碼登入、真 API me／私訊 inbox、Keystore 密文、Activity 重建、離線重試及 server 撤銷 |
| `device-restore.json` | 4 checks | 新程序不自行採用磁碟 token；server 驗證後恢復；線上／離線登出 |
| `device-revoke.json` | 3 checks | 再次新程序自動撤銷；舊 token 真 API 401；移除私有憑證 |
| `device-intent.json` | 1 check | 真正呼叫 AtomicFile.startWrite，留下同步過的未完成 `.new`，接著終止程序 |
| `device-recover.json` | 2 checks | 新程序看到 `.new` 只撤銷、不登入，舊 token 401 後清意圖 |

五個 PID 為 5045、5120、5183、5243、5307。18 是五階段的同一合計，不再加上 `device-result.json` 的 18。測試經 debug 專用 TLS bridge、標準 hostname 驗證及臨時專屬 CA，透過既有可信 SSH 連到隔離真 API／PG；沒有 mock API 回覆或正式真人帳號。預設信任鏈拒絕此私人 CA；只有明示測試 CA 可通過（`tls-boundary.json`）。

## 實際失敗與修正

1. 初版單元測試在新增登出復原後，仍要求 server 401 後 UI phase 必須 `Failed`。已改成直接核對私有 state 清除、active 移除及 server 撤銷呼叫，沒有放寬邊界；保留 `history-unit-phase-failure.xml` 與 `history-build-unit-failure.log`。
2. 顯式目錄同步首次使用了 public Android SDK 沒有的 `O_DIRECTORY`，兩次連續建置在同一位置失敗。對實際 android-36 SDK 的 public API 執行 `javap` 後，改為 `O_RDONLY` 開啟、`fstat/S_ISDIR` 確認目錄，再 `fsync/close`；原始兩份 log 保留。
3. 第一次真裝置登入顯示 login 200 與 36 次 me 200，但無法到達會員 inbox。原因是 session 作為 `DisposableEffect` key，反覆重掛已 RESUMED 的 observer，補發 `ON_RESUME` 又觸發重新驗證。7087a1d 固定 observer 的 lifecycle／graph key，並在 session 改變時更新穩定時鐘。最終每次登入 `/me` 增量 ≤3，且須出現真會員 inbox 200 及驗證帳號畫面。最終 login 階段含兩次登入、重建、離線重試，整階段 me 200 四次及故意撤銷後 me 401 兩次；不是單次登入的次數。原始失敗 JSON／log 與完整來源保留。

S3 線以唯讀方式獨立檢查原始碼、官方 AtomicFile／Lifecycle 語義與現有證據。兩份審查原文並存，**不算第二次執行測試或獨立實機驗收**。

## 產物與清理

Debug APK：31,999,038 bytes，SHA-256 `7d54068a169a483c3798cff760be39b06728ecaf8b37f0433d22f3217fb277da`。

Unsigned release APK：23,641,990 bytes，SHA-256 `05f1d2045f0ca220cd1d611021beeffed301f66202d4d230fe6cfcf28a8e4bff`。

實體路徑、來源及簽章狀態見 `artifact-manifest.json`。已讀實際 release APK：五個新 debug bridge／fixture marker 均不在 DEX；manifest 使用正式 PlatformApplication、沒有 instrumentation、`allowBackup=false`、`usesCleartextTraffic=false`。這不是正式簽章或發布。

15:00 Android 自有 TLS 28443、測試私鑰／CA／fixture、debug package 與 adb reverse 均已清理，原 emulator 保留。停止工具一度只收 wrapper，已依精確 `/proc` command 核對並終止此輪自有 TLS child；實際 loopback 關閉證據見 `cleanup.json`。W1 隔離 API／DB／SSH bridge 由 MAIN 依同輪交接收尾，請見整合收據。

## 尚未等同完成的範圍

目前 native identity 是 `validationOnly` 契約；公開 Beta native 入口維持部署管制。Android 這輪裝置測試採密碼 fixture；Email、真人 TOTP／Passkey、正式帳號映射、實體手機、正式簽章及商店發布仍未宣稱驗收。APK 的正式 transport 保持固定 Beta HTTPS 與平台信任鏈，測試 TLS bridge 不會進入 release。五個程序中斷／重新啟動案例不等同硬體斷電、所有 OEM 檔案系統或硬體 KeyStore 背書驗證。

所有新增功能沿用同一 App、API 與產品基線，未建立第二套身份系統，未公開未核定文化內容。

## 證據副本格式

Git 內四份 Gradle 日誌副本僅移除啟動提示的單一尾端空白，以通過差異格式檢查；未改寫結果或錯誤內容。原始 bytes 保留於 stage，原始與副本 SHA-256 及此轉換明列於 `copies.json`。
