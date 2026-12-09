# 四線新版產品整合建置驗證

受測整合來源 `1261c9a03cb97a1b10ee5d62e065099f292039c7`，共同主線基線為 R73 `65f59dba12c78168985031efd3b64915c116a005`。本次沿用同一個 Web／API／媒體／Android 專案，保留各分支的原始提交與證據。

## 本次實測

W1 job `w9q5qrqkup`，2026-12-09 12:12:39–12:13:41（Asia/Taipei），exit 0。

- 全部 Node 測試 **398／398**，失敗、取消與跳過皆為 0。
- API TypeScript 型別檢查 exit 0。
- Web production build exit 0。
- 既有進度收據驗證 **8／8**，發布封裝邊界 **11／11**。
- Git whitespace 檢查通過，執行前後相同 HEAD，清除本輪依賴 symlink 後工作區乾淨。

使用 W1 同一 lockfile 已完成乾淨 offline npm ci 的建置依賴；執行前核對根目錄與 Web／API 四份 dependency manifests 的 SHA 相同。沒有重新安裝主機套件，也沒有從測試中寫入正式資料庫或公開路由。

## 採用來源

| 線別 | 採用提交 | 範圍 |
|---|---|---|
| W1 | `dafa2c1300c4968b5b80489978a872d15ca897f9` | 同來源 Web／API 封裝器、CMS 編譯路由 manifest、實際映像及傳輸證據 |
| Z1 | `a02a307d3765a863e7759f226469a81232db9adf` | 原有資料副本補齊到 045、Schema／ACL／逐列保全、外鍵 NULL 檢查修正 |
| S3 | `d4d1e9f3a1763c93d05c6cfc07d96c4522fbed90` | 私有轉檔佇列、租約與重試、完整 43 migrations 及 PostgreSQL／FFmpeg 驗證 |
| Android | `032b744888e90c337e75bee0b0b1a3de53384447` | 同一新版 App 宿主、既有 PDS、導航／偏好、前景 session 重驗與畫面保護 |

## 證據界線

398 是本次合併版本的 Node 測試總數，不與各線先前測試數相加。Web／API 固定映像的來源仍是 `926b948d05625a2d784ef32c81da0e5b6a44bb98`，沒有因合併而重標來源。Z1 資料副本驗證明確到 045；046 的完整相容驗證另列 S3 證據。封裝後 Web／API 真實配對與 Android 裝置操作的結果由各自後續證據保存，不以本份 build 通過替代。

本份記錄屬工程實作與整合驗證。公開服務切換、正式身份資料映射、核定媒體交付、真人登入與完整 App 發行仍依實際證據判定；`completedWorkItems` 維持空陣列。

## 合併保全與公開入口觀測

另一線以 Git 物件唯讀比對共同基線到四分支的變更：W1 37、Z1 24、S3 29、Android 40，合計 **130／130** 路徑的 type／mode／blob 全部保留在上述受測整合版本，分支間修改交集及額外修改均為 0。逐檔證據為 `merge-preservation.json`；這是來源保全核對，不替代功能驗證。

2026-12-09 12:20（Asia/Taipei）重新以驗證憑證的匿名 HTTPS GET 讀取公開入口：Beta Web 200、Beta API 502。本輪隔離配對成功不等於公開 502 已修復，沒有切換公開路由。
