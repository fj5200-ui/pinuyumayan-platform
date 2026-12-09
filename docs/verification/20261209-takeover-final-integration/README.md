# 四線接手最終整合驗證

受測來源 **`30503771da0b002ce4d9cec810faf5be9c3adb63`**。此版本已合併 W1 發布封裝與 CMS runtime 修正、Z1 完整副本 reconciliation 與 through-046 固定映像配對、S3 私有轉檔佇列及 Android 宿主的前景檢查、設定列與返回層級修正。

## 主線與來源保全

執行期間主線新增 R74 `3a370ef14fbb31f97b3b0c59009a16d69dc666e8`，已以正常 merge 保留。其四份外鍵 SQL 與本輪原採用 Z1 成果逐 blob 相同；新增 R74 證據與收據均保留，未重新製作或覆寫。

之前整合來源 `1261c9a0` 的四線 130／130 檔案保全，以及完整 Web production build，見 [前段整合驗證](../20261209-takeover-release-integration/README.md)。本輪再核對 Web 所有建置輸入、共用契約／PDS／路由清冊／lockfile 與該受測版本完全相同，沿用其成功 production build，沒有把未執行的重建列作新測試。

Web／API 實際固定映像仍標示來源 `926b948d05625a2d784ef32c81da0e5b6a44bb98`。最終主線與該來源的全部發布輸入差異只有 **046 migration**；Web／API runtime 原始碼一致，沒有重標映像來源。固定 046 的 SHA 為 `5a8037cb9cdcb6c72403496bb4d4a9be039475e04c57030c81e5777b288862f7`，已在同一個私有副本與固定 Web／API 上實跑通過，見 [046 同庫驗證](../20261209-z1-packaged-release-pair-046/README.md)。

## 最終受測版本

W1 job **`8muj404j7y`，exit 0**；開始於 2026-12-09 12:32:51（Asia/Taipei），精確結束時間記錄於 verification.json。

- 全部 Node 測試 **398／398**，失敗、取消、跳過均為 0。
- API TypeScript 型別檢查通過。
- 進度收據測試 **8／8**；封裝邊界 **11／11**。
- 自最新 R74 主線到本次受測提交的完整 committed diff whitespace 檢查通過。
- 測試前後相同 HEAD；依賴 symlink 清理後工作區乾淨。

Node、型別與 Python gate 對本次最終合併來源實跑。Web build 由精確輸入相等證據沿用。Android APK、宿主單元與裝置操作結果各自保留實際受測來源；本份 Node 測試不能代替裝置操作。

## 交付界線

本輪隔離 DB 不連來源資料庫；套用 046 前後保留 61 表、31,301 列原欄位指紋及 15 個 sequence 狀態；公開語料仍為 0。正式文化資料映射、真人認證、持久庫遷移與公開入口切換沒有因工程整合通過而自動完成。`completedWorkItems` 保留空陣列，不把此批測試計為全站正式驗收。
