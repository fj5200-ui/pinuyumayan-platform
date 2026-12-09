# 原生登入 API 實作與驗證
2026-12-09，Asia/Taipei。

固定產品來源 a494cfe40d18b8e652999e2bf2973da7f42c91f5。三個原生入口 login/me/logout 共用原來的密碼、TOTP、in-flight、global/account限流、Session、DB稽核與撤銷。Web BFF回應及secret邊界維持；原生只收password/TOTP，不註冊recovery/Passkey/CMS。入口需額外generation opt-in，公開持久Beta未啟用。

新增9項契約與Fastify邊界單元；全Node407/407包含這9項，不相加。真HTTP/PostgreSQL共23項檢查，其中22項為功能/安全群組、1項為裝置私人credential handoff建立。43 migrations均在自己建立的internal network與暫存庫套用，沒有真會員、正式資料或實寄Email。實際測過audit failure時login/session與logout/revocation交易回滾、TOTP重放、同一rate limit以及Web/native互相撤銷。取消opt-in的真DB-backed註冊另驗404。

首次unit預期null注入的錯誤code不符，修正測試預期為實際定義的INVALID_INPUT；400拒絕條件維持。初次完整Node指令錯傳tests目錄，MODULE_NOT_FOUND退出，改用既有*.test.mjs清單後407全過。失敗紀錄保留，未計入成功。

Android首次連線遇Docker internal network未建立port listener，修正測試接線為有界loopback TCP bridge至核對過的容器IP，再用既有SSH key及嚴格核對hostkey的reverse連線。沒有開公網、取消TLS或新增SSH key。測試支援修正commit7a042d6不影響已封裝產品來源。裝置採自己的臨時CA、標準hostname驗證與真API；詳見Android線證據，不能把此處的HTTP檢查當裝置驗收。

## 最終跨機驗證與清理

Android 7087a1d 已在同一私有真 API／PostgreSQL 上完成五個不同程序、18 項裝置檢查。該 API 沒有公開到網際網路。原 interop 長任務的23項已先通過；收尾時因執行期間支援修正改到同一 shell 檔，未讀尾段出現 EOF、job exit2，原始失敗保留。EXIT trap 仍已移除所有自有容器、網路與秘密；獨立 loopback／SSH bridge jobs 均 exit0，兩端4285已無 listener。

已在97b1764把整段 main 與呼叫先解析，再開始長任務，避免同類尾段變更。針對這個實際失敗重驗一次相同23項與實際 loopback 啟閉，job na27flnpsr exit0、fixture_exit=0，自有容器／網路／秘密／listener全數清除。這是同組檢查的收尾回歸，不累加成46項。
