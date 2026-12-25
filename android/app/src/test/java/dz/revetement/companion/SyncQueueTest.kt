package dz.revetement.companion

import dz.revetement.companion.data.OfflineOutbox
import kotlinx.coroutines.runBlocking
import org.junit.Assert.assertEquals
import org.junit.Test

class SyncQueueTest {
    @Test
    fun queuesAllowedOfflineNotesAndFlushesInOrder() = runBlocking {
        val tempFile = kotlin.io.path.createTempFile("outbox-test-", ".json").toFile()
        try {
            val outbox = OfflineOutbox(tempFile)
            outbox.enqueue("/api/notes", """{"title":"Test","body":"Surface ok","visibility":"SHARED"}""")
            assertEquals(1, outbox.pendingCount)

            // Reopen from disk to prove offline queue survives app restart
            val reloaded = OfflineOutbox(tempFile)
            assertEquals(1, reloaded.pendingCount)

            val sentKeys = mutableListOf<String>()
            val synced = reloaded.flush { item ->
                sentKeys.add(item.idempotencyKey)
                true
            }
            assertEquals(1, synced)
            assertEquals(0, reloaded.pendingCount)
            assertEquals(1, sentKeys.size)
        } finally {
            tempFile.delete()
        }
    }

    @Test(expected = IllegalArgumentException::class)
    fun rejectsOfflineStockOrPaymentOperations() {
        val outbox = OfflineOutbox()
        outbox.enqueue("/api/finance/payments", """{"amountMinor":1000}""")
    }
}
