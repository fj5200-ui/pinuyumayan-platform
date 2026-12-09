package tw.pinuyumayan.app

import android.content.Context
import android.util.AtomicFile
import com.google.gson.JsonArray
import com.google.gson.JsonObject
import com.google.gson.JsonParser
import tw.pinuyumayan.identity.AndroidKeystoreBox
import tw.pinuyumayan.identity.KeyBox
import java.io.File

interface NativeSessionVault {
    fun logoutMarked(): Boolean
    fun markLogout()
    fun clearLogoutMark()
    fun readActive(): NativeSession?
    fun writeActive(session: NativeSession)
    fun clearActive()
    fun readRevocations(): List<NativeSession>
    fun writeRevocations(sessions: List<NativeSession>)
}

/** AES-GCM ciphertext only, under noBackupFilesDir, with a non-exported Android Keystore key.
 * Process recreation cannot expose this session until the API has revalidated it. */
class AndroidNativeSessionVault(context: Context, private val box: KeyBox = AndroidKeystoreBox()) : NativeSessionVault {
    private val directory = File(context.noBackupFilesDir,"native-identity").apply {
        check(isDirectory || mkdirs()) { "identity storage unavailable" }
    }
    private val active = AtomicFile(File(directory,"session.sealed"))
    private val revocations = AtomicFile(File(directory,"revocations.sealed"))
    // No identity or token: durable intent survives a failed encrypted queue write.
    private val logoutIntent = AtomicFile(File(directory,"logout.intent"))
    private val alias = "pinu.native.identity.v1." + NativeIdentityContract.GENERATION

    private fun encode(session: NativeSession) = JsonObject().apply {
        addProperty("issuer",session.issuer); addProperty("accountId",session.accountId)
        addProperty("sessionId",session.sessionKey); addProperty("token",session.bearer)
        addProperty("expires",session.expiresAtEpochSec); addProperty("verified",session.verifiedAtEpochSec)
        addProperty("displayName",session.displayName); addProperty("level",session.level)
    }
    private fun decode(obj: JsonObject): NativeSession {
        require(obj.keySet() == setOf("issuer","accountId","sessionId","token","expires","verified","displayName","level"))
        fun string(key: String): String { require(obj[key].isJsonPrimitive && obj[key].asJsonPrimitive.isString); return obj[key].asString }
        fun number(key: String): Long {
            require(obj[key].isJsonPrimitive && obj[key].asJsonPrimitive.isNumber)
            return obj[key].asBigDecimal.longValueExact()
        }
        return NativeSession(string("accountId"),string("sessionId"),string("token"),number("expires"),
            number("verified"),string("issuer"),string("displayName"),string("level"),true)
    }
    private fun read(file: AtomicFile, purpose: String): JsonArray? {
        if (!file.baseFile.exists() && !File(file.baseFile.path + ".bak").exists()) return null
        val bytes = file.openRead().use { stream ->
            val output = java.io.ByteArrayOutputStream()
            val buffer = ByteArray(4096)
            while (true) {
                val count = stream.read(buffer); if (count < 0) break
                require(output.size() + count <= 32_768); output.write(buffer,0,count)
            }
            output.toByteArray()
        }
        val plain = box.open(alias,bytes)
        try {
            val obj = JsonParser.parseString(plain.toString(Charsets.UTF_8)).asJsonObject
            require(obj.keySet() == setOf("generation","purpose","sessions") &&
                obj["generation"].asString == NativeIdentityContract.GENERATION && obj["purpose"].asString == purpose)
            return obj.getAsJsonArray("sessions").also { require(it.size() <= 8) }
        } finally { plain.fill(0) }
    }
    private fun write(file: AtomicFile, purpose: String, sessions: List<NativeSession>) {
        require(sessions.size <= 8)
        val obj = JsonObject().apply {
            addProperty("generation",NativeIdentityContract.GENERATION); addProperty("purpose",purpose)
            add("sessions",JsonArray().also { array -> sessions.forEach { array.add(encode(it)) } })
        }
        val plain = obj.toString().toByteArray(Charsets.UTF_8)
        val cipher = try { box.seal(alias,plain) } finally { plain.fill(0) }
        require(cipher.size <= 32_768)
        val output = file.startWrite()
        try { output.write(cipher); file.finishWrite(output) }
        catch (failure: Exception) { file.failWrite(output); throw failure }
    }
    @Synchronized override fun logoutMarked() =
        logoutIntent.baseFile.exists() || File(logoutIntent.baseFile.path + ".bak").exists()
    @Synchronized override fun markLogout() {
        if (logoutMarked()) return
        val output=logoutIntent.startWrite()
        try { output.write(byteArrayOf(1)); logoutIntent.finishWrite(output) }
        catch (failure: Exception) { logoutIntent.failWrite(output); throw failure }
    }
    @Synchronized override fun clearLogoutMark() {
        logoutIntent.delete()
        check(!logoutMarked()) { "logout intent clear failed" }
    }
    @Synchronized override fun readActive(): NativeSession? {
        val array = read(active,"active") ?: return null
        require(array.size() == 1)
        return decode(array[0].asJsonObject)
    }
    @Synchronized override fun writeActive(session: NativeSession) = write(active,"active",listOf(session))
    @Synchronized override fun clearActive() {
        active.delete()
        check(!active.baseFile.exists() && !File(active.baseFile.path + ".bak").exists()) { "identity clear failed" }
    }
    @Synchronized override fun readRevocations(): List<NativeSession> =
        read(revocations,"revocations")?.map { decode(it.asJsonObject) } ?: emptyList()
    @Synchronized override fun writeRevocations(sessions: List<NativeSession>) {
        if (sessions.isEmpty()) {
            revocations.delete()
            check(!revocations.baseFile.exists() && !File(revocations.baseFile.path + ".bak").exists())
        } else write(revocations,"revocations",sessions)
    }
}
