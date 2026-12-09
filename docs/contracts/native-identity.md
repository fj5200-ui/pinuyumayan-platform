# 原生密碼登入與 Session 契約

2026-12-09，Asia/Taipei。沿用同一 identity 服務、密碼/TOTP 驗證、資料表、撤銷、稽核與限流；Android 不含 BFF 密鑰，不採用 Web Cookie 或 URL 令牌。

## 啟用條件與範圍

API 必須已符合既有 IDENTITY_VALIDATION_GENERATION，且明確設定 IDENTITY_NATIVE_LOGIN_GENERATION 為 rebuild-20261206-1820 才註冊下列三個原生身分端點。未設定或不符時不提供端點。本設定只是部署開關，generation header 只是相容性檢查，都不是使用者驗證。

現行 actor 與 Identity 契約仍要求 validationOnly=true。正式身分映射尚未完成；公開 Beta 的驗證帳號必須隔離，不能把私人合成帳號與工程測試計入正式登入驗收。正式公開部署不得因加入此端點自動啟用私人帳號登入。

| Method | Path | 成功內容 |
| --- | --- | --- |
| POST | /api/v1/native/identity/login | schemaVersion、generation、identity、sessionId、token |
| GET | /api/v1/native/identity/me | schemaVersion、generation、identity、sessionId |
| POST | /api/v1/native/identity/logout | {"ok":true} |

schemaVersion 固定1.0.0，generation 固定rebuild-20261206-1820。identity 完整沿用 packages/platform-contract/identity.ts；sessionId 為 UUID，token 為43字元不透明base64url。只有登入回傳token；me不回傳token。

登入 body 僅允許 identifier、password，以及可選的六位數otp。沿用12–128字元密碼及既有帳號格式；禁止 recoveryCode、角色、accountId 等其他欄位。登出 body 必須為空JSON物件。兩個POST的HTTP body上限8192 bytes。

三個端點都要求 x-pinu-generation。me及logout另要求 Authorization: Bearer token；login拒絕Authorization。Cookie、Origin、Sec-Fetch-Site、Sec-Fetch-Dest、Sec-Fetch-User、x-pinu-bff-key一律拒絕。Sec-Fetch-Mode單獨出現可接受，因原生/伺服器Fetch可能帶此欄位。任何query string拒絕；不允許CORS、不設定Cookie，回應private/no-store。

## 錯誤

| HTTP | code | 情況 |
| --- | --- | --- |
| 400 | INVALID_INPUT / INVALID_QUERY | 不合法body、登入夾帶bearer、query |
| 401 | INVALID_CREDENTIALS | 帳密、TOTP、帳號狀態不符 |
| 401 | AUTH_REQUIRED | Session未知、撤銷、過期、idle或權限撤銷 |
| 403 | FORBIDDEN | 瀏覽器ambient credentials或BFF key |
| 409 | GENERATION_MISMATCH | generation缺少或不符 |
| 413 | PAYLOAD_TOO_LARGE | 超過HTTP body限制 |
| 429 | TRY_LATER | 與Web共用限流，帶Retry-After |
| 503 | STATUS_UNAVAILABLE | 依既有全域錯誤處理，不能洩漏SQL或內部異常 |

所有錯誤只含code及伺服器產生的requestId。未知帳號及錯誤密碼使用相同回應。

## 共用安全行為

原生與Web使用同一in-flight上限、global/account bucket、scrypt密碼、TOTP step防重放及稽核transaction。登入稽核失敗須連同Session INSERT回滾；登出稽核失敗須連同撤銷回滾，不能回報成功。任一路徑登出後，相同Session在另一端亦不可使用。

原生只能取得已授權會員Session；此adapter不新增註冊、復原、CMS、Passkey或OAuth端點。Android須經me確認後顯示私有資料，保留既有FLAG_SECURE與撤銷處理。

## 工程驗證

tests/native-identity.test.mjs 驗證契約及HTTP邊界。scripts/native-identity-http-isolated.sh 在自己建立的internal Docker network、暫存PostgreSQL與合成帳號中執行真HTTP/SQL測試；不寄信、不接正式資料。可明確啟用PINU_NATIVE_IDENTITY_INTEROP=1，僅將API綁127.0.0.1:4285供受控原生裝置實驗。受保護handoff檔不得提交或輸出，其生命週期由腳本清理。裝置實驗完成建立stage/interop.complete即可清理所屬容器、網路與秘密；最長一小時到期。
