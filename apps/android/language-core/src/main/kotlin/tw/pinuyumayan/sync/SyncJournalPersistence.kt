package tw.pinuyumayan.sync

import tw.pinuyumayan.identity.KeyBox
import java.io.ByteArrayInputStream
import java.io.ByteArrayOutputStream
import java.io.DataInputStream
import java.io.DataOutputStream
import java.security.MessageDigest

/** An atomic snapshot includes the high-water sequence, even when the queue is empty. */
data class SyncJournalSnapshot(val highWater: Long, val pending: List<SyncOp>)

interface SyncJournalPersistence {
    fun load(): SyncJournalSnapshot?
    fun save(snapshot: SyncJournalSnapshot)
}

/** Implementations must compare and replace under one exclusive lock, or throw.
 * A null expected value means the file must not exist. Never silently reset a corrupt file.
 */
interface AtomicJournalBytes {
    fun read(): ByteArray?
    fun replace(expected: ByteArray?, replacement: () -> ByteArray): ByteArray
}

/** Account-scoped encrypted persistence. The authenticated caller supplies a stable
 * issuer/account scope (not a bearer token). Neither the raw scope nor payloads are filenames.
 * One persistence instance belongs to one opened journal.
 */
class EncryptedSyncJournalPersistence(
    accountScope: String,
    private val keyBox: KeyBox,
    private val storage: AtomicJournalBytes,
) : SyncJournalPersistence {
    private val scope = scopeId(accountScope)
    private val alias = "pinu-sync-journal-v1-" + scope
    private var loaded = false
    private var expected: ByteArray? = null

    override fun load(): SyncJournalSnapshot? {
        check(!loaded) { "journal persistence already opened" }
        val bytes = storage.read()
        val snapshot = if (bytes == null) null else {
            require(bytes.size in 28..MAX_BYTES) { "invalid journal size" }
            decode(keyBox.open(alias, bytes))
        }
        expected = bytes?.copyOf()
        loaded = true
        return snapshot
    }

    override fun save(snapshot: SyncJournalSnapshot) {
        check(loaded) { "journal not opened" }
        val plain = encode(snapshot)
        val committed = storage.replace(expected) {
            // Key creation and sealing occur only after the storage CAS under its lock.
            // A concurrent first writer cannot replace the key of an existing snapshot.
            if (expected != null) check(keyBox.exists(alias)) { "journal key missing" }
            keyBox.seal(alias, plain).also {
                require(it.size in 28..MAX_BYTES) { "journal size exceeds limit" }
            }
        }
        expected = committed.copyOf()
    }

    private fun encode(snapshot: SyncJournalSnapshot): ByteArray {
        require(snapshot.highWater >= 0 && snapshot.pending.size <= MAX_OPERATIONS)
        val raw = ByteArrayOutputStream()
        DataOutputStream(raw).use { out ->
            out.writeInt(1)
            out.writeUTF(scope)
            out.writeLong(snapshot.highWater)
            out.writeInt(snapshot.pending.size)
            snapshot.pending.forEach { op ->
                out.writeUTF(op.opId)
                out.writeUTF(op.kind)
                out.writeLong(op.seq)
                out.writeLong(op.clientAtMs)
                out.writeUTF(op.payloadJson)
            }
        }
        return raw.toByteArray().also { require(it.size <= MAX_BYTES - 28) }
    }

    private fun decode(bytes: ByteArray): SyncJournalSnapshot {
        require(bytes.size <= MAX_BYTES - 28) { "invalid journal plaintext size" }
        return DataInputStream(ByteArrayInputStream(bytes)).use { input ->
            require(input.readInt() == 1 && input.readUTF() == scope) { "journal version or scope mismatch" }
            val highWater = input.readLong()
            val count = input.readInt()
            require(highWater >= 0 && count in 0..MAX_OPERATIONS) { "invalid journal header" }
            val pending = List(count) {
                SyncOp(input.readUTF(), input.readUTF(), input.readLong(), input.readLong(), input.readUTF())
            }
            require(input.read() == -1) { "trailing journal data" }
            SyncJournalSnapshot(highWater, pending)
        }
    }

    companion object {
        const val MAX_OPERATIONS = 512
        const val MAX_BYTES = 16 * 1024 * 1024
        fun scopeId(accountScope: String): String {
            require(accountScope.isNotBlank() && accountScope.length <= 512) { "account scope required" }
            return MessageDigest.getInstance("SHA-256")
                .digest(accountScope.toByteArray(Charsets.UTF_8))
                .joinToString("") { "%02x".format(it.toInt() and 0xff) }
        }
    }
}
