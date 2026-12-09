package tw.pinuyumayan.app

import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalFocusManager
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.input.PasswordVisualTransformation
import androidx.compose.ui.unit.dp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import tw.pinuyumayan.pds.*

private fun authMessage(code: String?) = when (code) {
    "INVALID_CREDENTIALS" -> "帳號、密碼或驗證碼不正確，請重新輸入。"
    "INVALID_INPUT" -> "請輸入有效的 Email、12 至 128 字密碼；驗證碼如有填寫須為 6 位數。"
    "AUTH_REQUIRED", "SESSION_CHANGED" -> "登入已失效，請重新登入。"
    "TRY_LATER" -> "嘗試次數較多，請稍後再登入。"
    "NETWORK_UNAVAILABLE" -> "目前無法連線，請確認網路後重試。"
    "FORBIDDEN", "GENERATION_MISMATCH", "AUTH_UNAVAILABLE" -> "目前尚無法使用 App 登入，請稍後再試。"
    "STORAGE_UNAVAILABLE", "REVOCATION_QUEUE_FULL" -> "無法安全保存登入狀態，請稍後重試。"
    "INVALID_RESPONSE" -> "無法確認登入回應，請稍後重試。"
    else -> null
}

@Composable
fun NativeSignIn(sessions: ManagedNativeSessions, onWebsite: () -> Unit) {
    val state by sessions.status.collectAsStateWithLifecycle()
    // Credentials deliberately never enter rememberSaveable, saved state, preferences or intents.
    var identifier by remember { mutableStateOf("") }
    var password by remember { mutableStateOf("") }
    var otp by remember { mutableStateOf("") }
    val focus = LocalFocusManager.current
    Column(Modifier.fillMaxSize().verticalScroll(rememberScrollState()).imePadding().padding(16.dp),
        verticalArrangement = Arrangement.spacedBy(12.dp)) {
        Text("私人訊息",style=MaterialTheme.typography.headlineMedium)
        if (state.phase == NativeAuthPhase.LogoutPending) {
            PdsStatus("登出尚未完成", "無法保存登出要求。登入內容已隱藏，請重新連線並重試；完成前請保留此 App。",
                actionLabel="重試登出",onAction={sessions.retryLogout()})
        } else if (state.phase == NativeAuthPhase.Checking) {
            PdsSkeleton(loadingLabel="確認登入狀態")
            Text("正在確認登入狀態…",Modifier.semantics { liveRegion=LiveRegionMode.Polite })
            PdsButton("取消登入", { password=""; otp=""; sessions.logout() },kind=PdsButtonKind.Secondary)
        } else if (state.phase == NativeAuthPhase.Offline) {
            PdsStatus("尚無法確認登入",authMessage(state.code) ?: "請重新連線後再試。",
                actionLabel="重新確認",onAction={sessions.foreground()})
            PdsButton("在這部裝置登出",{sessions.logout()},kind=PdsButtonKind.Secondary)
        } else {
            Text("登入卑南族文化",style=MaterialTheme.typography.titleLarge)
            Text("Beta 驗證環境目前僅支援已配置的驗證帳號。",color=LocalPds.current.muted)
            OutlinedTextField(identifier,{if(it.length<=120)identifier=it},label={Text("Email")},
                singleLine=true,modifier=Modifier.fillMaxWidth(),
                keyboardOptions=KeyboardOptions(keyboardType=KeyboardType.Email,imeAction=ImeAction.Next))
            OutlinedTextField(password,{if(it.length<=128)password=it},label={Text("密碼")},
                singleLine=true,modifier=Modifier.fillMaxWidth(),visualTransformation=PasswordVisualTransformation(),
                keyboardOptions=KeyboardOptions(keyboardType=KeyboardType.Password,imeAction=ImeAction.Next))
            OutlinedTextField(otp,{if(it.length<=6 && it.all(Char::isDigit))otp=it},label={Text("驗證碼（選填）")},
                supportingText={Text("已啟用雙因素驗證的帳號，請輸入驗證器的 6 位數代碼。")},
                singleLine=true,modifier=Modifier.fillMaxWidth(),visualTransformation=PasswordVisualTransformation(),
                keyboardOptions=KeyboardOptions(keyboardType=KeyboardType.NumberPassword,imeAction=ImeAction.Done))
            authMessage(state.code)?.let {
                Text(it,Modifier.semantics { liveRegion=LiveRegionMode.Polite },color=MaterialTheme.colorScheme.error)
            }
            PdsButton("登入",{
                focus.clearFocus()
                val entered=password; val enteredOtp=otp.takeIf { it.isNotEmpty() }
                password=""; otp=""
                sessions.login(identifier.trim(),entered,enteredOtp)
            },enabled=NativeIdentityContract.validLogin(identifier.trim(),password,otp.takeIf { it.isNotEmpty() }))
            PdsButton("前往網站訊息",onWebsite,kind=PdsButtonKind.Secondary)
        }
        if (state.pendingRevocation && state.phase != NativeAuthPhase.LogoutPending) {
            Text("此裝置已移除先前登入。伺服器撤銷尚未完成，重新連線或下次開啟 App 時會再嘗試。",
                color=LocalPds.current.muted,modifier=Modifier.semantics { liveRegion=LiveRegionMode.Polite })
        }
    }
}
