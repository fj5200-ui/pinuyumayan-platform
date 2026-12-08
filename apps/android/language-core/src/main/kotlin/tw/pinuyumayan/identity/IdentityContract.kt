// 契約對齊（eng-29-03）：端點常量與輸入驗證，對齊 packages/platform-contract/identity.ts
package tw.pinuyumayan.identity
object IdentityContract {
 const val REGISTER = "/register"
 const val REGISTER_RESEND = "/register/resend"
 const val REGISTER_VERIFY = "/register/verify"
 const val LOGIN_PASSKEY_OPTIONS = "/login/passkey/options"
 const val LOGIN_PASSKEY = "/login/passkey"
 const val STEP_UP = "/member/step-up"
 const val RECOVERY_CODES = "/member/recovery-codes"
 const val DEVICES = "/member/devices"
 fun deviceApprove(id: String) = "/member/devices/$id/approve"
 fun deviceRevoke(id: String) = "/member/devices/$id/revoke"
 private val EMAIL = Regex("^[a-z0-9][a-z0-9._+-]*@[a-z0-9.-]+\\.[a-z]{2,}$")
 fun isEmail(v: String): Boolean = v.length in 3..254 && EMAIL.matches(v)
 fun isToken(v: String): Boolean = v.length in 43..256 && v.all { it.isLetterOrDigit() || it == '-' || it == '_' }
 fun isOtp(v: String): Boolean = v.length == 6 && v.all { it.isDigit() }
 fun isDeviceLabel(v: String): Boolean = v.length in 1..120
 fun isStepUpPurpose(v: String): Boolean = v in setOf("device-approve", "profile-privacy", "passkey-manage", "recovery-view")
}
data class RegisterInput(val identifier: String, val displayName: String, val password: String)
data class OtpResendInput(val pendingId: String)
data class OtpVerifyInput(val pendingId: String, val code: String)
data class PasskeyLoginInput(val identifier: String, val credential: Map<String, Any>)
data class StepUpInput(val password: String, val purpose: String)
data class DeviceRequestInput(val label: String)
data class DeviceActionInput(val stepUpToken: String)
