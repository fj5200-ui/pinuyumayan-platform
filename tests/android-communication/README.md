# Android 私人訊息隔離驗證

此目錄是既有 Kotlin/Compose 私訊模組的測試支架，不是第二套正式 App。正式程式在 `apps/android/language-core/src/main/kotlin/tw/pinuyumayan/communication/`。原生 API 依賴 Z1 提交 `4de6814de495efe936da43fb5d7573822518f7b9`，共用既有 communication 資料表、會話權限及同意／封鎖政策。

## 傳輸邊界

正式 `CommunicationHttpsTransport` 只接受核定 HTTPS API origin 與 `/api/v1/native/member/communication`。測試明確注入 `LocalValidationTransport`：

1. 驗證 APK 使用無權限的 `synthetic-actor-0/1` placeholder。
2. `adb reverse` 將裝置 loopback 19717 接至 Android VPS 的 `loopback-proxy.py`。
3. proxy 嚴格核對 client 實際送出的 generation header，拒絕 BFF header、Cookie、Origin，保留 method、路徑、body。
4. root 的 W1 relay 使用既有已授權 SSH、嚴格主機公鑰核對，轉送至 Z1 的隔離 API/PG。
5. 真正合成 bearer 只由 Z1 relay 讀取，沒有傳到 App、Android VPS、Git 或測試日誌。原生請求不注入 BFF 秘密。
6. proxy 記錄不含本文、帳號 ID 或 token 的狀態摘要。`drop-next-send` 僅在服務端真實提交成功後切斷該次回覆，用來驗證相同 clientId 的重試。

這證明原生 Kotlin/Compose 與實際 API/資料庫契約的互通；不代表公開 TLS、正式原生登入／SSO／Passkey、正式 App 導航或正式發布已完成。

## 本機及跨機檢查

- `scripts/jvm-regression.sh`：現有離線 JVM 回歸，含本輪私訊 parser、session、receipt、重試、加密 outbox 介接、導航競態及歷史分頁回歸。
- `run-native-probe.sh`：同一整套 JVM，再由 `CommunicationLiveProbe.kt` 驗證七項實際 native HTTP/PG 互通。
- `validation-app/`：隔離驗證 Application/Activity/Instrumentation；只允許 127.0.0.1 測試 cleartext，正式模組不允許。
- `run-device-proof.sh`：非阻塞取得現有裝置鎖，只用既有 emulator-5554。唯一驗證 package 若已存在即停止；不覆蓋其他 App。操作後保存 JSON／合成資料截圖並刪除自己的 adb reverse；成功後移除測試 package。

裝置 runner 透過 Android accessibility 的真實 Compose 控制操作，不直接呼叫畫面的 onClick。API 直接呼叫只用於對方帳號送入分頁測資及獨立核對結果。測試含 Activity/controller 重建、真實 Android Keystore 日誌、丟失已提交回覆、同 UUID 重試、對方 22 筆新訊息、歷史游標、可視訊息已讀及封鎖／解除政策。

## 建置環境

本輪沿用 Android VPS 的既有驗證支架與 PDS 模組：
`/srv/pinuyumayan-validation/eng-29-build`，隔離複本為
`/srv/pinuyumayan-validation/takeover-android-communication-20261209`。

將本版本 `apps/android/language-core` 放入隔離複本的 `language-core`；以本目錄 `validation-app` 取代該複本的 `lab`。沿用 PDS source 與本地 Maven，不改正式 App build。依賴版本：Gradle 8.13、AGP 8.13.2、Kotlin 2.3.0、compile/target SDK 36、min SDK 29、Compose BOM 2026.01.00、JDK 17。使用 `--offline --no-daemon --max-workers=1 :lab:assembleDebug`，避免同時啟動第二個 emulator 或 Gradle build。

本輪的 PDS 來源、工具版本、APK SHA-256、完整建置／測試結果及歷次失敗原因記錄在 `docs/verification/20261209-android-communication/`。這個驗證支架依賴既有 VPS 的 SDK/Maven/PDS；沒有宣稱新增完整可獨立發布的 Gradle App 專案。

## 私人內容與剩餘整合

正式宿主須供應經驗證的 issuer/account/token/session、實際返回及重新登入動作，並套用宿主的截圖／最近使用畫面隱私政策。合成資料截圖不構成正式私人畫面防擷取驗收。尚未送出的編輯草稿只在當前 controller 記憶體保留；已按傳送的待確認訊息在既有 Android Keystore 加密日誌保全。所有 fixture、relay 與帳號均有有限期限，驗證完成會提前清理。

## 獨立視覺驗證

人工檢視真實 API 流程截圖後，另以 `CommunicationVisualProof.kt` 的明示記憶體 transport 驗證 Surface 與系統列避讓修正。此 transport 不連網、不使用真帳號；只能用來核對同一正式 `MemberCommunicationHost` 的呈現與點擊幾何，不計入真實 API/PG 次數。

`run-visual-proof.sh` 在同一既有 emulator 安裝相同唯一驗證 package，透過獨立 `CommunicationVisualRunner`：

- 輸入非空草稿，確保傳送按鈕 enabled。
- 從真實 screenshot 像素核對明暗底色與正文前景，不以切換函式有被呼叫代替。
- 比對按鈕 accessibility bounds、實際畫面高度與 Android system-bars bottom inset。
- 使用按鈕實測中心座標注入實際 down/up tap，確認畫面仍有焦點、本機視覺 transport 僅收到一次 send 並顯示收據。
- 保存獨立 communication-visual-*.png/json，不覆蓋原真 API 流程或視覺修正前圖片；完成後移除測試 package。

這一輪沒有重新開啟 W1/Z1 API fixture 或任何 SSH relay。
