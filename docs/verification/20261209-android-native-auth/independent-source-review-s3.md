# Android native identity 獨立原始碼審查
審查者：MAIN / S3 整合線。時間：2026-12-09 14:48（Asia/Taipei）。初始固定版 c5335a9bc8ee16c414e72eccb4ae5fe8faf46f12；最終固定版 6b5814fcd1de28da39829ca0930d95e3a3327fc6。

方法與範圍：以 Termalin 唯讀 git show / git diff 檢查 NativeIdentityClient.kt、ManagedNativeSessions.kt、NativeSessionVault.kt、HostSessions.kt 與新增單元案例，並追蹤 PlatformGraph/PlatformApplication、PlatformHost/CommunicationController 的會話傳遞、debug instrumentation、主/除錯 manifest 與 Gradle source set。沒有寫入程式、啟動建置、呼叫登入 API 或重新執行測試。

已協調修正：
1. 登出意圖最初只有 AtomicFile 的 .new 時，舊版僅查 base/.bak 可能在程序中斷後重新採用尚未撤銷的 active token。最終版明確將 logout.intent 的 base/.bak/.new 任一存在視為登出意圖，且不將未提交 session 密文用於認證。
2. AtomicFile.finishWrite 可能只記錄 sync/close/rename 失敗而正常返回；最終版先 fd.sync，再核對 base 密文相同與 .new/.bak 均消失，最後 fsync 目錄；刪除同樣核對三種檔案皆無。Os.open 只用 public SDK 的 O_RDONLY，fstat/S_ISDIR 核對目錄後 fsync。
3. Android 自查的初始讀取失敗會覆寫未讀憑證問題，同輪已由 storageReadBlocked 修正：active 與 revocations 均成功讀回前，不以空集合覆寫或清除 active。已讀新增失敗注入案例；本審查未執行該案例。
4. 已核對先持久登出意圖、再待撤銷憑證、再清 active，以及撤銷 queue 不依本地時鐘移除、server ACK 後才移除的既有修正。遲到取消的登入 receipt 走撤銷/保留恢復憑證，沒有重新向 UI 採用。

其他結論：已讀範圍沒有再找到具體跨帳號或 stale async 採用問題；epoch/expected-session 與 key(session) 重建、舊 controller.close 共同阻止舊畫面回應寫入替代帳號。正式 graph 使用固定 HTTPS API；私有 TLS bridge / instrumentation application 僅位於 src/debug，主 manifest 仍採 PlatformApplication；審查沒有發現 DEBUG bridge 被正式 source set 引入。Keystore/AES-GCM 與 noBackupFilesDir、allowBackup=false 依原碼成立；本審查沒有做硬體 KeyStore 認證或 release APK 內容掃描。

限制與判定：以上是有界原始碼修正審查，不能取代裝置、斷電檔案系統或正式登入驗收。原生 identity 仍是 validationOnly 契約，公開 Beta native 路徑是否啟用須以部署證據另判。審查時 build/device job 1fvl160u8r 尚執行中；由 Android 線提供最終建置與跨程序 .new 案例原始證據，不把本次審查列為第二次測試通過。

AtomicFile 依據：Android 35 官方原始碼，blob 36800eac254d79cfce7f52604029024f1c6e8649，https://android.googlesource.com/platform/prebuilts/fullsdk/sources/+/refs/heads/androidx-constraintlayout-release/android-35/android/util/AtomicFile.java 。
