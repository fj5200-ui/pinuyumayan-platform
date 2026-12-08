package tw.pinuyumayan.sync

import org.junit.Assert.*
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder
import tw.pinuyumayan.identity.AesGcmKeyBox
import java.io.File
import java.io.IOException
import java.nio.file.Files
import java.nio.file.StandardCopyOption

class SyncJournalPersistenceTest {
    @get:Rule val folder = TemporaryFolder()

    /** Real disk round trips and atomic replace on JVM; not Android AtomicFile or hardware Keystore. */
    private class Disk(private val file: File) : AtomicJournalBytes {
        var failBeforeReplace = false
        override fun read(): ByteArray? = if (file.exists()) file.readBytes() else null
        override fun replace(expected: ByteArray?, replacement: () -> ByteArray): ByteArray {
            val actual = read()
            check(if (expected == null) actual == null else actual != null && actual.contentEquals(expected))
            if (failBeforeReplace) throw IOException("injected precommit failure")
            val bytes = replacement()
            val tmp = File.createTempFile("journal-", ".tmp", file.parentFile)
            try {
                tmp.outputStream().use { it.write(bytes); it.fd.sync() }
                Files.move(tmp.toPath(), file.toPath(), StandardCopyOption.ATOMIC_MOVE, StandardCopyOption.REPLACE_EXISTING)
            } finally { tmp.delete() }
            return bytes
        }
    }

    private fun op(id: String, seq: Long) = SyncOp(id, "learning.progress", seq, 1234L, "{\"private\":\"test-payload\"}")
    private fun reopen(key: AesGcmKeyBox, disk: Disk, scope: String = "test-issuer:account-a", capacity: Int = 3) =
        SyncJournal(capacity, EncryptedSyncJournalPersistence(scope, key, disk))

    private inline fun rejects(block: () -> Unit) {
        try { block(); fail("expected rejection") } catch (_: Exception) {}
    }

    @Test fun diskReopenPreservesUnconfirmedAndHighWaterAfterAck() {
        val key = AesGcmKeyBox()
        val disk = Disk(folder.newFile("journal").also { it.delete() })
        val first = reopen(key, disk)
        first.push(op("first", 7))
        first.push(op("second", 9))
        assertFalse(String(disk.read()!!, Charsets.ISO_8859_1).contains("test-payload"))
        val second = reopen(key, disk)
        assertEquals(listOf("first", "second"), second.replay().map { it.opId })
        assertEquals(1, second.ack(listOf("first")))
        val third = reopen(key, disk)
        assertEquals(listOf("second"), third.replay().map { it.opId })
        assertEquals(1, third.ack(listOf("second")))
        val fourth = reopen(key, disk)
        assertEquals(0, fourth.size())
        assertEquals(9L, fourth.lastSeq())
    }

    @Test fun staleWriterCannotOverwriteCommittedSnapshot() {
        val key = AesGcmKeyBox()
        val disk = Disk(folder.newFile("journal").also { it.delete() })
        val a = reopen(key, disk)
        val b = reopen(key, disk)
        a.push(op("a", 1))
        rejects { b.push(op("b", 2)) }
        rejects { b.ack(listOf("a")) }
        val restored = reopen(key, disk)
        assertEquals(listOf("a"), restored.replay().map { it.opId })
    }

    @Test fun failedAckPreservesUnconfirmedDiskAndRequiresReopen() {
        val key = AesGcmKeyBox()
        val disk = Disk(folder.newFile("journal").also { it.delete() })
        val a = reopen(key, disk)
        a.push(op("a", 1))
        disk.failBeforeReplace = true
        rejects { a.ack(listOf("a")) }
        rejects { a.push(op("b", 2)) }
        disk.failBeforeReplace = false
        assertEquals(listOf("a"), reopen(key, disk).replay().map { it.opId })
    }

    @Test fun failedPushCannotRemoveExistingPending() {
        val key = AesGcmKeyBox()
        val disk = Disk(folder.newFile("journal").also { it.delete() })
        val a = reopen(key, disk)
        a.push(op("a", 1))
        disk.failBeforeReplace = true
        rejects { a.push(op("b", 2)) }
        disk.failBeforeReplace = false
        val restored = reopen(key, disk)
        assertEquals(listOf("a"), restored.replay().map { it.opId })
        assertEquals(1L, restored.lastSeq())
    }

    @Test fun wrongAccountAndMissingKeyFailClosedWithoutErasure() {
        val key = AesGcmKeyBox()
        val disk = Disk(folder.newFile("journal").also { it.delete() })
        reopen(key, disk).push(op("a", 1))
        val bytes = disk.read()!!
        rejects { reopen(key, disk, "test-issuer:account-b") }
        rejects { reopen(AesGcmKeyBox(), disk) }
        assertArrayEquals(bytes, disk.read())
    }

    @Test fun tamperedCiphertextCannotBecomeEmptyJournal() {
        val key = AesGcmKeyBox()
        val file = folder.newFile("journal").also { it.delete() }
        val disk = Disk(file)
        reopen(key, disk).push(op("a", 1))
        val bytes = disk.read()!!
        bytes[bytes.lastIndex] = (bytes.last().toInt() xor 1).toByte()
        file.writeBytes(bytes)
        rejects { reopen(key, disk) }
        assertArrayEquals(bytes, file.readBytes())
    }

    @Test fun restoredCapacityNeverDiscardsPending() {
        val key = AesGcmKeyBox()
        val disk = Disk(folder.newFile("journal").also { it.delete() })
        val a = reopen(key, disk, capacity = 2)
        a.push(op("a", 1)); a.push(op("b", 2))
        rejects { reopen(key, disk, capacity = 1) }
        val b = reopen(key, disk, capacity = 2)
        rejects { b.push(op("c", 3)) }
        assertEquals(listOf("a", "b"), reopen(key, disk, capacity = 2).replay().map { it.opId })
    }

    @Test fun invalidRestoredSequenceAndDuplicateIdsAreRejected() {
        fun invalid(snapshot: SyncJournalSnapshot) = object : SyncJournalPersistence {
            override fun load() = snapshot
            override fun save(snapshot: SyncJournalSnapshot) { fail("must not write invalid state") }
        }
        rejects { SyncJournal(3, invalid(SyncJournalSnapshot(0, listOf(op("a", 1))))) }
        rejects { SyncJournal(3, invalid(SyncJournalSnapshot(2, listOf(op("a", 1), op("a", 2))))) }
    }
}
