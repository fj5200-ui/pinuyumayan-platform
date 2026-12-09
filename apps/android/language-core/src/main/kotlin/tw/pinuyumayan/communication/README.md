# Android 私人訊息接線

本模組沿用 `packages/platform-contract/communication.ts`、`platform_communication` 及既有成員 Session。原生端呼叫 `/api/v1/native/member/communication`；伺服器相依提交為 `4de6814de495efe936da43fb5d7573822518f7b9`。Web 的 BFF 專用路徑保持原有保護，不把 BFF 服務秘密放入 App。

## 提供功能

- 以原生 PDS/Compose 呈現對話清單、公開帳號搜尋、收件邀請、未讀篩選和分頁。
- 接受／婉拒聊天邀請、傳送文字、載入歷史訊息、封鎖／解除封鎖。
- 畫面內已呈現的訊息才可被明確標記已讀；不自動把服務端最新序號標成已讀。
- 訊息送出前寫入既有加密原子日誌。網路中斷、失去回覆或 Activity 重建後保留原 `clientId`；只在同 Session/對話/動作的有效收據回來後才確認移除。
- 未送出的編輯草稿在同一畫面 Session 的各對話間保留；Session 變更／關閉清除記憶體中的私人內容。未送出草稿目前不持久化。
- 過期 Session、context 改變、重排／重複／越界頁面及不合契約回覆拒絕採用。
- 回到清單或 Session 關閉後，遲到及排隊中的舊回覆不能重新開啟先前對話。
- 解除封鎖遵守既有後端同意政策；既有 `closed` 對話不會因此自動恢復可傳送。

## 正式 App 整合

在既有 App 的 `app-messages` 導航入口：

1. 從已驗證登入狀態取得 issuer、account ID、bearer token 及 Session 識別。
2. 以 `AndroidCommunicationOutbox.open(applicationContext, issuer, verifiedAccountId)` 在 I/O 執行緒開啟既有 Android Keystore 加密日誌。不要使用 Token 或公開顯示名稱作為帳號範圍。
3. 傳入 `CommunicationApiClient(issuer)`、outbox、token、sessionKey 至 `MemberCommunicationHost`，並提供 App 原有返回與重新登入動作。
4. 依現有身分流程處理 Token 更新、Session 撤銷及帳號切換。不能將本模組測試用合成登入當成原生 SSO／Passkey 完成。

`CommunicationHttpsTransport` 僅接受核定 API HTTPS 主機與該私訊路徑，不跟隨重新導向，不快取私人回覆，限制回覆大小並嚴格解碼 UTF-8。正式程式沒有 HTTP fallback、憑證略過或 BFF 秘密。

## 驗證範圍

`tests/android-communication/` 只供隔離驗證。其 loopback adapter 經既有 SSH 轉送至 Z1 的真實 API/PostgreSQL 合成帳號，不是正式網路路徑。所有實際 bearer 與伺服器秘密留在 Z1；App 測試端只使用固定無權限 placeholder。

請分開核對 Kotlin/JVM、Gradle APK、模擬器操作、真實隔離 HTTP/DB、公開 TLS、正式登入與正式 App 導航發布。獨立驗證容器不能計入正式端點已部署或完整 Android 功能已驗收。
