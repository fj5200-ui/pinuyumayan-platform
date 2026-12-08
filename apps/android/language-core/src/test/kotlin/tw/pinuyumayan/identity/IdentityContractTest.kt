package tw.pinuyumayan.identity
import org.junit.Assert.*;import org.junit.Test
class IdentityContractTest {
 @Test fun emailContract() { assertTrue(IdentityContract.isEmail("a.b+c@sub.pinuyumayan.tw")); assertFalse(IdentityContract.isEmail("bad")); assertFalse(IdentityContract.isEmail("x@y")) }
 @Test fun tokenContract() { assertTrue(IdentityContract.isToken("a".repeat(43))); assertFalse(IdentityContract.isToken("a".repeat(42))); assertFalse(IdentityContract.isToken("a".repeat(44))); assertFalse(IdentityContract.isToken("卑".repeat(43))); assertFalse(IdentityContract.isToken("has space".let { "a".repeat(40)+it })) }
 @Test fun otpAndLabelAndPurpose() { assertTrue(IdentityContract.isOtp("123456")); assertFalse(IdentityContract.isOtp("12345")); assertFalse(IdentityContract.isOtp("12345a")); assertTrue(IdentityContract.isDeviceLabel("辦公室桌機")); assertFalse(IdentityContract.isDeviceLabel("")); assertTrue(IdentityContract.isStepUpPurpose("device-approve")); assertFalse(IdentityContract.isStepUpPurpose("sudo")) }
 @Test fun endpointPaths() { assertEquals("/member/devices/d1/approve", IdentityContract.deviceApprove("d1")); assertEquals("/member/devices/d1/revoke", IdentityContract.deviceRevoke("d1")); assertEquals("/register/resend", IdentityContract.REGISTER_RESEND) }
}
