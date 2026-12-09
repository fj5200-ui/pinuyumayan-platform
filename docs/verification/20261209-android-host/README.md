# Android 宿主整合與裝置驗證收據

日期：2026-12-09，Asia/Taipei。來源分支 main-takeover/20261209-android-host。

## 本輪交付與固定來源

同一 apps/android 產品首次具備 Application／MainActivity／Gradle application 入口，採用既有搜尋、詞典、私人訊息元件與真正原生 PDS bundle。完成搜尋、詞典、訊息與設定四個宿主入口、公開狀態保存、受限深連結與外連、外觀設定、可信程序內 session 接點與未登入說明。

- 來源基線：65f59dba12c78168985031efd3b64915c116a005。
- 受測來源：5085ed50bcf2e6719531d3479d7dd1448bd6680f。收據 commit 只加入本目錄，未改受測原始碼。
- 123 個 tracked Android／proof 輸入在建置前固定 SHA-256，建置後及收據前逐一一致，見 [final-build-inputs.json](final-build-inputs.json)。
- 真 PDS 採用 18 檔，來源及逐檔雜湊在 [SOURCE.json](../../../apps/android/pds-native/SOURCE.json)。aggregate SHA-256 為 e7b72b23b9218cf424e0acd095e073c6b2f7e69ec0151dc2c3186b8176aaa72b。
- 此歷史 bundle 沒有宣稱成 PDS 2.24.0-rc.1 全量原生驗收；V2.9、92 路由、五大正式目的地與其餘產品需求仍保留。

## 實際驗證

最終建置 job abtu2661t5 exit 0。執行 app:testDebugUnitTest、app:assembleDebug、app:assembleRelease，沿用 Gradle 8.13／JDK 17／AGP 8.13.2／Kotlin 2.3.0／SDK 36，offline、單 worker，保留適用的增量快取。

宿主新增單元測試 7／7 通過，涵蓋同源深連結、惡意輸入與憑證拒絕、安全公開路由、保存目的地、session 時間與形狀、敏感值遮蔽、正式 provider 維持未登入。沒有把重跑次數累加成測試項目；沒有重跑上一輪 202 項 JVM 或 10 項私訊流程。

裝置 job ba3mdm3s1e exit 0。在既有 emulator-5554／API 36 上安裝本輪固定 debug APK，以真 MainActivity、Compose、PDS、觸碰、Home／Back 鍵及 Activity 重建操作；11／11 宿主流程通過。程式內明示 fixture 僅替代 API／session 來源，沒有將 fixture 算成真實 API 或登入驗收。

1. 實際產品 MainActivity 啟動，session provider 保持未登入且無會員請求。
2. 公開搜尋／詞典切換保留搜尋草稿，並顯示既有詞典錯誤狀態。
3. 既有搜尋 client parser 驗證並顯示明示的隔離測試結果。
4. 淺／深模式改變實際像素與狀態列、導覽列圖示模式。
5. Activity 重建保留設定路由、深色與減少動態偏好。
6. 系統返回鍵回到保留草稿的公開搜尋頁。
7. 未登入訊息頁不發會員請求，且私人畫面擷取為黑色。
8. 實際背景／回前景操作使過期 provider 清除，未等待週期計時器。
9. 前往網站訊息及返回後維持原生未登入，不採用瀏覽器 Cookie。
10. 拒絕惡意 URL 與憑證 extras；公開畫面提交後才解除私人擷取限制。
11. 核准詞彙深連結可開啟，系統返回依序回詞典清單與全站搜尋。

### 背景過期與擷取邊界

從私訊空收件匣按 Home，將 fixture clock 前移 600 秒，重新打開同一 Activity。provider 被清除，回到未登入畫面耗時 2723 ms，未等待 30 秒週期計時器。MainActivity 在 super.onResume 前重驗；組件 ON_RESUME 同步更新時間並按原 session compare-and-clear，避免清除後來切換的帳號。本輪沒有改系統時間或伺服器 session。

訊息頁實測擷取結果為 application-area-black。進入訊息前設定 FLAG_SECURE；離開後等公開畫面提交 frame，再核對導航世代才清除。此收據證明所測模擬器流程與程式邊界，未宣稱所有 OEM、真機、顯示時序或擷取競態全面驗收。API 33 以上另停用最近使用畫面截圖。

### 外觀與可及性修正

第一輪 proof 錯用 Android widget 類別；第二輪又把子節點標籤誤當同一個可點擊節點。兩輪均只完成前 4 項，保留失敗收據與原始 XML，沒有改記成功。實際 XML 顯示可勾選父節點和具標籤子節點分開。

第三輪已通過 8 項，保留背景過期回前景 2718 ms；第四輪通過 10 項，另量得 801 ms。第四輪 stacktrace 與截圖定位到詞彙深連結的 Back 被宿主直接導回搜尋。既有詞典元件將頂層 detail 返回交給宿主，本次只修宿主返回詞典清單再回搜尋，未修改既有元件。外開測試也實際記到空的 window package；修正為等待非空外部 package 與焦點，避免把過渡空視窗當已開瀏覽器。所有部分成功仍記為失敗，不列成全流程通過。

設定列改成單一 toggleable Switch 語義，視覺 thumb 不產生第二個焦點。實測只有一個可勾選節點，觸碰後 checked 與持久偏好同時改變。舊版關閉樣式落定後仍偏淡，因此只在此宿主 Switch 使用既有 PDS muted／secondarySurface／action 色彩，未修改 PDS bundle。

淺／深色截圖均等連續三張像素一致才保存，並驗證實際背景像素與系統列圖示模式。截圖：[淺色](device/host-light.png)、[深色](device/host-dark.png)、[重建後設定](device/host-dark-recreated.png)。

## APK 與 release 邊界

| 產物 | Bytes | SHA-256 |
| --- | ---: | --- |
| debug | 31722026 | 330ebfbdd23aa11f1cddfdfb1a25b763813147895ec75bdff5d674e5ad076602 |
| release-unsigned | 23592838 | 40e499f0a5e48106effc0a5b74b022246dc995418917c30f5f6f1569fe27170b |

完整固定檔案路徑見 [artifact-manifest.json](artifact-manifest.json)。APK 保留 Android VPS 驗證目錄；不把大型 binary 混入 Git。

對 release DEX 與 merged manifest 實際檢查：HostProofRunner、HostProofApplication、fixture 標記與 instrumentation 均不在 release；debug 具有明示支架。release 關閉 cleartext 與 backup。release 目前未簽章、未安裝、未發布。

一般 debug 啟動與 release 使用真 HTTPS 搜尋／詞典 client。正式 graph 維持 SignedOutNativeSessions，沒有把 website Cookie、Intent extras、URL token 或 validationOnly 收據變成 native session。網站訊息動作實測開啟既有 org.chromium.webview_shell，確認非空外部視窗與 App 失去焦點後操作返回；回 App 仍為未登入。未登入網站，沒有把此項列為實際登入驗收。

## 現場保全與紀錄

沿用既有單一 emulator，建置使用原有鎖與單 worker，裝置流程使用既有 smoke／recovery 鎖。結束後僅解除安裝本輪獨立 debug package，沒有覆寫既有 App。本線只寫隔離 worktree；收尾時原 main 工作區已從初始 65f59db 前推至 3a370ef，dev/android 仍為 6bd5d27，兩者皆乾淨。本線未更新或回退原工作區。初始與收尾觀察分開保存在 [workspace-observations.json](workspace-observations.json)，裝置清理見 [closure.json](closure.json)。

首次建置失敗是 emulator-only SDK 不含 compile SDK 36；改用原已安裝編譯 SDK 後成功，沒有下載新 SDK、略過驗證或改動原元件來湊結果。所有建置及裝置嘗試見 [history.json](history.json)。

文本收據僅移除行尾空白並統一最後一個換行，PNG 完全相同；[copies.json](copies.json) 同時保存 VPS 原檔路徑、原 SHA-256 與提交副本 SHA-256。原始日誌仍留 VPS。可選的失敗截圖在未產生時，adb exec-out 仍可能回傳缺檔文字；本次以 PNG signature 核對，將這兩份取回錯誤明確保存為 host-failure-read-error.txt，沒有當成截圖或驗收畫面。

## 未完成的正式條件

本輪可採用的是宿主整合切片。正式 native session 發行／撤銷、網站登入返回 App、真人 Passkey／Email 驗證、完整首頁／社群／探索／我的目的地、其餘 Android 路由、完整 PDS 對照、真機與正式簽章發佈仍需後續實作或驗收。本輪未把它們標為已完成，也沒有部署 Beta API／Web 或改計分清冊。

重現入口為 [run-device-proof.sh](../../../tests/android-host/run-device-proof.sh)，需固定 debug APK、既有 emulator 與可用鎖；該腳本拒絕覆寫既存同 package App，結束會移除自己安裝的驗證 package。
