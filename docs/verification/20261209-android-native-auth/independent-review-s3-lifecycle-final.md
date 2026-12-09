# Android native identity 獨立審查增量

審查時間：2026-12-09 15:00（Asia/Taipei）。最終產品來源：7087a1d4f1f3d06bc2db3474b3a5171171a5fb29。API 來源：a494cfe40d18b8e652999e2bf2973da7f42c91f5。APK SHA-256：7d54068a169a483c3798cff760be39b06728ecaf8b37f0433d22f3217fb277da。

本增量保留前份 6b5814f source review；僅以唯讀 git diff、現有 JSON/XML/log 與 proof 原碼複核，沒有修改程式、啟動建置、重新執行測試或再呼叫驗證 API。本檔僅為審查紀錄。

## 生命週期缺陷與修正

device-final-01/login.json 實際出現一次 login 200 與 36 次 me 200，畫面無法完成登入。NativeMemberSurface 的 DisposableEffect 將 provided 當 key，登入驗證產生新 session 後重掛已 RESUMED 的 observer；補送 ON_RESUME 又觸發 foreground/me，構成回授。7087a1d 將 observer key 固定為 lifecycle/graph，now 由 remember(graph) 持有並在 LaunchedEffect(provided) 更新；真正 resume 與 expiry 清理仍保留。已核對這個增量原碼。

官方事件語義依據：https://developer.android.com/reference/kotlin/androidx/lifecycle/LifecycleRegistry 。

## 獨立讀回的最終證據

stage/device-final-02 的 login、restore、revoke、intent、recover 分別為 8、4、3、1、2 checks，合計 18，五份 status 均 PASS；PID 分別為 5045、5120、5183、5243、5307，確認五個不同程序。provenance 的 18 是同一合計，不另重複計數。

intent 原碼實際呼叫 AtomicFile.startWrite、同步後留下只有 .new 的標記；recover 先確認不同 PID/.new 存在，斷言 current 不被採用、沒有成功 me，然後讀到真 API logout 200 與舊 token me 401，最後意圖與私人憑證清除。

## /me 限量證據

proof 每次 login 都要求 /me 增量 ≤3，同時須真正會員 inbox 200 與驗證帳號 UI。最終 login phase 包含兩次登入、Activity 重建及離線後重試，整個 phase 合計 me 200 四次與故意撤銷後 me 401 兩次；這不是單次 login 的次數。沒有另宣稱 FPS 或連續穩定秒數。

## 建置與清理佐證

build-lifecycle-fixed.log 顯示 BUILD SUCCESSFUL；現有 JUnit XML 為 HostPolicy 7、ManagedNativeSessions 14、NativeIdentityClient 10，共 31，failures/errors/skipped 皆 0。本審查是讀回這些產物，不是第二輪測試。

provenance 宣告 debug package 已卸載、此測試 adb reverse 已移除、既有 emulator 保留；產品 HEAD 讀回為 7087a1d，worktree clean。此處清理敘述為產物記錄的結果，未另啟動清理或服務檢測。

## 判定與界線

所檢查修正與五程序證據相符，未再發現這一範圍的具體阻塞。執行設備是 emulator-5554；測試經 debug 專用受信 CA 與標準 hostname 驗證的 TLS 通道連接隔離真 API/PG、使用私人 validation fixture。

這不表示真人 Email/Passkey、公開 Beta native identity 或實體手機正式驗收已完成，也不將程序中斷案例等同於硬體斷電保證。
