# 四機持久服務與原生認證整合

本批沿用同一份產品原始碼，完成 Beta Web／API 的持久配對部署、S3 非 root 常駐媒體工作服務，以及 Android 原生認證與登出恢復。公開服務、隔離驗證與正式驗收分別記錄。

## 已部署的版本

| 範圍 | 實際來源與狀態 | 證據 |
|---|---|---|
| W1 Beta Web | a494cfe；14:33:43 切換完成，保留既有 Web 作回滾 | [部署與回復](../20261209-w1-persistent-web/README.md) |
| Z1 Beta API | a494cfe；14:31:51 同來源配對完成，公開 API 由 502 恢復 200 | [持久資料、代理及帳號隔離](../20261209-z1-persistent-beta/README.md) |
| S3 常駐 worker | 98b5db3；非 root、單一租約消費者、受資源限制，接 Z1 WireGuard／SCRAM | [服務與私有 job13](../20261209-s3-media-service/README.md) |
| Native API | a494cfe；共用既有身份／稽核／撤銷契約，公開 Beta native opt-in 關閉 | [實際 HTTP／PostgreSQL 驗證](../20261209-native-identity-api/README.md) |

Web 映像為 eceb0126eaf268c9f1356f45005c7fc1e5570d03b42f65bac40002e5f0c733f9；API 映像為 050da71a92abd7b637cba020dbaaf8100bf5b85604f72b8039e2e3a7775f1b54。標籤仍保留實際 a494cfe 來源，沒有重標為後續整合提交。

345 個封裝輸入與整合版本逐 SHA 相同，Web／API、契約、PDS、路由、package／lockfile 沒有差異，沿用該版本已成功的乾淨 production build。新增部署操作檔與產品 runtime 分開列在 source-parity.json。

## 整體驗證

實際 Node／API／Python gate 來源為 a551593941dc2305138057a1dca064aba95ad325：

- Node 411／411，失敗、取消、跳過為 0。
- API TypeScript 型別檢查通過。
- 收據測試 8／8；封裝守門測試 11／11。
- 原始 job x2zmr4ux44 的 exit1 發生在最後 whitespace 檢查：兩份原樣擷取的編譯輸出包含尾端空白／空白行。前四組測試均已 exit0。
- 保留所有原始日誌與首次結果；僅將這兩份 raw log 排除於原始碼格式檢查，再檢查得到 exit0。沒有改寫 raw log，也沒有重跑已通過測試。
- Node 日誌實際使用 ℹ 摘要，驗證結果解析器已支援該格式，修正不涉及產品行為。

後續 Android 的 lifecycle 修正與裝置測試三檔差異，明列於 android-delta-adoption.json。Node、API、Python gate 及所有 Web／API 發布輸入不受影響。Native interop shell 收尾修正另以同一組 23 HTTP 檢查及真正 loopback 啟閉完成回歸，不累加數量。

## Android 最終來源與裝置驗證

最終程式 7087a1d4f1f3d06bc2db3474b3a5171171a5fb29，已採用 S3 的獨立來源審查。原生登入／TOTP、Keystore 密文保存、前景與冷啟動驗證、離線登出待撤銷、儲存失敗保持保護狀態均在同一 App 中實作。

實際裝置發現 Lifecycle observer 在 session 更新後重掛並反覆 /me，已修正；原始失敗留存。修正後 job ze42hj178l 於14:58:12 exit0：31／31 JUnit、debug／unsigned release 建置完成，API36 模擬器以五個不同程序完成18／18檢查（8+4+3+1+2）。涵蓋真登入與私訊畫面、程序重啟、離線登出、AtomicFile .new 中斷及再次啟動撤銷；每次登入 /me 增量≤3。

傳輸使用專屬臨時 CA 與正常 hostname 驗證，連接 W1 私有真 API／PostgreSQL；沒有關閉 TLS 驗證。release 的 DEX 沒有五個 debug bridge／fixture 標記，manifest 沒有 instrumentation，allowBackup／cleartext均false。debug APK SHA為7d54068a169a483c3798cff760be39b06728ecaf8b37f0433d22f3217fb277da；unsigned release為05f1d2045f0ca220cd1d611021beeffed301f66202d4d230fe6cfcf28a8e4bff。

測試 App、adb reverse、TLS bridge、臨時CA／私鑰／fixture均已清除，既有emulator保留。這些是 Emulator／隔離身份驗證，不代表真人Email／Passkey或實體手機正式驗收。詳見 [Android逐檔來源、五階段與清理證據](../20261209-android-native-auth/README.md)。

根節點另核對 Android 131／131 建置輸入與 37／37 證據副本 SHA，見 android-final-adoption.json。Native HTTP 的23項包含22個功能／權限群組與1個私有裝置交接檢查，不計為23個正式產品功能。

## 持久資料與公開邊界

Z1 使用新的固定備份／獨立 volume；補齊缺少 migrations，再套固定 046，原有 48 表、31,665 列及 11 序列保全，046 後的 61 表／15 序列再經真實 PostgreSQL 重啟核對。五個 validation 帳號只在此候選停用；原 R01 及正式資料庫維持分離。有效密碼與正確 TOTP 的五帳號拒絕檢查已完成。

API 代理採固定 GET／HEAD allowlist，編碼、路徑正規化、方法及未授權邊界 46／46 通過；完整外部 HTTPS 九項與 W1 十二項各自保留原測試記錄。這些不同範圍不合併成單一產品完工數字。

S3 實際合成 job13 完成一次嘗試、兩個私有輸出，source 與 receipt SHA 可追溯。原 queue 是零列、sequence 原值 12，沒有將 sequence 值誤稱為十二個歷史工作。publishAllowed=false；沒有公開原始或未授權文化媒體。

## 現場讀回與可回復性

14:54 的獨立 HTTPS 讀回：Beta Web／Web health／API health 均 200，匿名 Web identity 401、native 公開入口 404。TLS 與 hostname 檢查保持啟用，使用既有 MAIN-Integration-Verify 監測 User-Agent。Media 仍為 525。

Web 曾因 Python 預設 User-Agent 被既有 Cloudflare 規則拒絕而觸發自動回復；舊、新來源同樣出現該現象。確認既有監測請求可正常通過後，完成重新切換，未修改 Cloudflare 規則。Caddy 僅改對應 Beta upstream；正式容器的 ID、映像與啟動時間保留。

舊 Web 仍運行；Z1 舊 4282 candidate 已停止並保留，其容器／映像／秘密與回復資訊仍在。現行 W1 API origin 為 10.77.64.12:4283。不得在未先啟動回滾 candidate 時將 Web 指回 4282。

Media 問題已精確定位為 Cloudflare 目前指向 L1，但 L1 沒有 media host／相應憑證；已在既有 Issue 2 交接。沒有把 S3 bucket 或未核定內容直接公開。

## 保留的正式條件

正式歷史身份來源／映射、真人 Email／Passkey、公開原生登入、核定文化與族語內容、正式媒體授權／撤權、實體手機與全產品驗收仍需完成。原有 R76 的來源血緣、私人文化審閱清冊及證據已保留；沒有重跑已完成的來源備份或把權利存在旗標視為公開許可。

completedWorkItems 維持空陣列，既有 30 模組、570 列與 31／1110 加權值不因本批工程驗證而改變。工作沒有另開產品、恢復停用排程或啟用新費用。
