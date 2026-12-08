package tw.pinuyumayan.sync

import android.content.Context
import android.util.AtomicFile
import tw.pinuyumayan.identity.AndroidKeystoreBox
import java.io.ByteArrayOutputStream
import java.io.File
import java.io.FileOutputStream
import java.io.IOException

/**
 * Open on the authenticated account's I/O worker, not the UI thread. Close/release
 * the caller's journal reference on logout. The caller must supply a stable
 * issuer/account scope from verified identity, never a token or display name.
 * Pending operations survive process death; a stale writer must reopen rather
 * than overwrite a newer snapshot. No plaintext journal is written to disk.
 */
object AndroidSyncJournalStore {
    fun open(context: Context, authenticatedAccountScope: String, capacity: Int = 512): SyncJournal {
        require(capacity in 1..EncryptedSyncJournalPersistence.MAX_OPERATIONS)
        val directory = context.applicationContext.noBackupFilesDir
        val scope = EncryptedSyncJournalPersistence.scopeId(authenticatedAccountScope)
        val base = File(directory, "sync-journal-v1-" + scope)
        return SyncJournal(capacity, EncryptedSyncJournalPersistence(
            authenticatedAccountScope, AndroidKeystoreBox(), AndroidJournalBytes(base)
        ))
    }
}

private class AndroidJournalBytes(private val base: File) : AtomicJournalBytes {
    private val file = AtomicFile(base)
    private val lockFile = File(base.path + ".lock")

    private fun <T> locked(block: () -> T): T = synchronized(processLock) {
        FileOutputStream(lockFile, true).use { stream ->
            stream.channel.lock().use { block() }
        }
    }

    private fun readUnlocked(): ByteArray? {
        if (!base.exists() && !File(base.path + ".bak").exists()) {
            // An interrupted first write is not equivalent to an empty journal.
            if (File(base.path + ".new").exists()) throw IOException("incomplete journal write")
            return null
        }
        return file.openRead().use { input ->
            val out = ByteArrayOutputStream()
            val buffer = ByteArray(8192)
            while (true) {
                val n = input.read(buffer)
                if (n < 0) break
                if (out.size() + n > EncryptedSyncJournalPersistence.MAX_BYTES)
                    throw IOException("journal exceeds size limit")
                out.write(buffer, 0, n)
            }
            out.toByteArray()
        }
    }

    override fun read(): ByteArray? = locked { readUnlocked() }

    override fun replace(expected: ByteArray?, replacement: () -> ByteArray): ByteArray = locked {
        val current = readUnlocked()
        check(if (expected == null) current == null else current != null && current.contentEquals(expected)) {
            "journal changed; reopen before retry"
        }
        val bytes = replacement()
        require(bytes.size in 28..EncryptedSyncJournalPersistence.MAX_BYTES)
        val stream = file.startWrite()
        try {
            stream.write(bytes)
            stream.fd.sync()
            file.finishWrite(stream)
        } catch (failure: Exception) {
            file.failWrite(stream)
            throw failure
        }
        val actual = readUnlocked()
        if (actual == null || !actual.contentEquals(bytes))
            throw IOException("journal commit could not be verified")
        actual
    }

    companion object {
        // Avoid overlapping JVM locks; the file lock also protects another process.
        private val processLock = Any()
    }
}
