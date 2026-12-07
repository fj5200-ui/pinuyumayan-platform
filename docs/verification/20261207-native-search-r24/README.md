# R24 Android 搜尋狀態與最近搜尋驗證

本輪來源版本：`6b6305b70701ca728dbb375bddc3ac14cccca4e7`，基線 `9733fe1f737e0582a8e5d9fd8306a14d2ea8b18a`。既有原生 PDS 來源 `c5521506cbc0c8825b1588c5c3e2ad6cfb9bba23`。本目錄保留程式輸入雜湊、原始建置及 instrumentation 記錄、裝置內 APK 雜湊、截圖與清理證據。

## 實作與結果

正式搜尋規劃 SEARCH-27／33／34／36／110／137 對應到同一 language-core 的搜尋流程。未送出的輸入與已執行查詢分開；旋轉與詞彙詳情往返保留頁碼和位置，重新取得並驗證公開結果。最近搜尋明確啟用後才收集，最多十筆，過期三十天記錄在下次開啟或更新時移除；可單筆刪除、全清除或停用即刪除，置於 Android 不備份目錄。

- JVM：21 項通過，0 failure／error；其中新增 state/history 10 項。
- 既有 PDS lab APK 實際安裝至 KVM API 36 Emulator；輸入與裝置內 APK SHA-256 一致。
- 原生操作：13 項全部通過。觸控與 Android 返回鍵經 InputDispatcher；文字輸入與清單位置前置設定使用 Compose semantics。
- 實際檢查涵蓋 opt-in、AtomicFile 中斷備份恢復、未送 draft 不發 API、旋轉、第二頁與捲動復原、既有辭典詳情、系統返回、單筆刪除、全部清除、停用刪檔、錯誤重試與取消舊查詢。
- 本輪工作 `bywc3u5oq5` 結束碼 0，`NATIVE_SEARCH_RUNTIME_OK`，`CLEANUP_OK`；冷開機實測 274 秒。

## 明確限制

截圖與 Emulator 使用隔離合成 transport，沒有網路權限；畫面中的 Native fixture 不是文化教材或正式發布內容。Android 主機直接只讀正式／beta API 的公開搜尋端點都得到 HTTP 403，精確 URL 保留於 `native-receipt.json`，未繞過存取控制。這次不計為外網 API 接線或完整產品 App 驗收。

本輪沿用原生 PDS R2，僅把 app-search 排列維持一個分類 Tabs 與一條搜尋列；不宣稱 V2.9 完整視覺、GPU／FPS、全站無障礙、簽署發布或正式營運驗收。其他類型搜尋目標仍交回既有產品宿主處理。

首輪測試腳本啟動時受到更新時序影響，出現 shell parse error，尚未進行產品操作；原始失敗與清理記錄保留在 `initial-harness-job-status.txt`。後續改用固定獨立腳本，先通過語法檢查再完成以上實際操作驗證。
