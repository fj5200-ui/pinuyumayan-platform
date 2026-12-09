# Android 正式宿主整合來源

這是 `apps/android` 的同一產品 Application／Activity 與 Gradle 入口，直接組合既有 `language-core`、私人訊息元件及已保留來源的原生 PDS。正式規劃的首頁／學習／社群／探索／我的與其餘 Android 路由仍保留於 `docs/design-v29/routes.json`；本次只完成可獨立驗證的搜尋、詞典、訊息入口與外觀設定整合，不改計分清冊，不把本輪切片當成完整 App 驗收。

## 可執行的來源

- applicationId：`tw.pinuyumayan.platform`；debug 加 `.debug`，不覆寫其他已安裝 App。
- `PlatformApplication` 建立 `PlatformGraph`；一般啟動使用真實 `HttpsSearchTransport`、`HttpsDictionaryTransport`、`CommunicationHttpsTransport`。
- API／Web 固定為目前核定 Beta origin；外部 Intent 無法換 origin、帶入 bearer、accountId 或 Cookie。沒有 HTTP fallback、憑證例外、WebView 或自造登入。
- 搜尋與詞典直接使用原有元件／parser／錯誤處理；非族語搜尋目標只開既有且核對路徑的公開 Web 頁面。
- 公開畫面使用 saveable state 保存草稿、查詢與位置；私人訊息不進入 SaveableStateProvider，帳號／session 改變會重建獨立 controller，既有加密 outbox 仍依 issuer／account 隔離。
- 訊息路由在顯示前啟用 `FLAG_SECURE`，離開後等待公開畫面 frame commit，再核對導航世代才清除；API 33 以上同時關閉最近使用畫面的截圖。這是裝置端防護，不宣稱能防止外部相機或所有裝置廠商行為。
- 外觀可選跟隨系統／淺色／深色；系統列圖示同步，減少動態同時尊重系統動畫開關。此設定只保存於本機非敏感偏好檔。

## 原生登入的真實界線

正式 graph 使用 `SignedOutNativeSessions`。既有 SessionManager 只接受 validationOnly 收據，SsoBridge 也沒有可信原生 session 發行能力，因此本次沒有將它們包裝成正式登入。

未登入的訊息頁會明示前往網站登入並使用訊息，且網站登入不會自動帶回 App。網站開啟失敗有可理解的錯誤與關閉動作。`NativeSessionProvider` 是未來在驗證 issuer／account／token／session／expiry 後的程序內接點，並無對外 Intent／Cookie／URL 採用入口。正式 native session 發行、撤銷、網站返回 App 授權及 Passkey 真人註冊仍未完成。`clear()` 僅處理本機失效；回前景時立即重驗時間與 session，指定原 session 的清除採 compare-and-clear，避免清掉剛切換的新帳號，不假稱已執行伺服器登出。

## PDS 來源

`pds-native/SOURCE.json` 記錄從既有 `eng-29-build/pds-native` 逐 byte 採用的 18 檔。它與上一輪已驗證 bundle 的 aggregate SHA-256 相同：`e7b72b23b9218cf424e0acd095e073c6b2f7e69ec0151dc2c3186b8176aaa72b`。未製作替代 stub，也未虛構 PDS Git 版本。

V2.9／PDS 2.24.0-rc.1 仍是正式設計目標。本輪沒有將該歷史原生 bundle 改稱成完整目標版本；全量原生 PDS 視覺與 92 個 Android 路由的驗收繼續保留。

## 建置與驗證

工具版本沿用既有可用版本：Gradle 8.13、AGP 8.13.2、Kotlin 2.3.0、JDK 17、compile/target SDK 36、min SDK 29、Compose BOM 2026.01.00。設定 `ANDROID_HOME` 或本機 `local.properties`，再從本目錄建置。`PDS_RD_MAVEN` 為可選的既有離線 Maven 路徑；一般環境使用 Google Maven／Maven Central。

```sh
gradle --no-daemon --max-workers=1 :app:testDebugUnitTest :app:assembleDebug
```

本輪裝置支架在 `app/src/debug/`，僅明示啟動 `HostProofRunner` 才以程序內 fixture 替換 graph；一般 debug 啟動與 release 均使用正式 graph。測試類別不進入 release APK。fixture 不連網、不使用真實帳號，也不計真實 API／登入驗收。

收據、固定來源及 APK 雜湊、首次建置失敗與修正、實際 emulator 操作結果保存在 `docs/verification/20261209-android-host/`。本輪未重新跑上一輪 202 項 JVM 或 10 項私訊流程，也未新增 emulator。

平台 API 依據：[FLAG_SECURE](https://developer.android.com/reference/android/view/WindowManager.LayoutParams#FLAG_SECURE)、[最近使用畫面](https://developer.android.com/reference/android/app/Activity#setRecentsScreenshotEnabled(boolean))、[frame commit callback](https://developer.android.com/reference/android/view/ViewTreeObserver#registerFrameCommitCallback(java.lang.Runnable))。frame commit 表示已提交 swap chain，未擴稱所有裝置、顯示時序或截圖途徑的獨立驗收。
