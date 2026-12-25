package dz.revetement.companion

import dz.revetement.companion.data.OfflineOutbox
import dz.revetement.companion.data.OutboxItemStatus
import dz.revetement.companion.data.SendAttemptResult
import dz.revetement.companion.data.SyncBannerState
import dz.revetement.companion.data.friendlyOutboxLabel
import kotlinx.coroutines.async
import kotlinx.coroutines.awaitAll
import kotlinx.coroutines.delay
import kotlinx.coroutines.runBlocking
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import java.util.concurrent.atomic.AtomicInteger

class AuthAndOutboxTest {
    @Test
    fun mapsInternalPathsToFrenchBusinessLabels() {
        assertEquals("Note terrain", friendlyOutboxLabel("/api/notes"))
        assertEquals("Mise à jour de tâche", friendlyOutboxLabel("/api/tasks/123"))
        assertEquals("Événement planning", friendlyOutboxLabel("/api/calendar"))
        assertEquals("Opération en attente", friendlyOutboxLabel("/api/unknown"))
    }

    @Test
    fun recoversSyncingItemsToPendingAfterCrashRestart() {
        val tempFile = kotlin.io.path.createTempFile("outbox-crash-", ".json").toFile()
        try {
            tempFile.writeText(
                """[{"id":"item-1","path":"/api/notes","payloadJson":"{\"title\":\"A\"}","idempotencyKey":"k-1","status":"SYNCING","attempts":1}]"""
            )
            val reloaded = OfflineOutbox(tempFile)
            assertEquals(1, reloaded.pendingCount)
            assertEquals(OutboxItemStatus.PENDING, reloaded.snapshot().first().status)
            assertEquals(SyncBannerState.PENDING, reloaded.bannerState())
        } finally {
            tempFile.delete()
        }
    }

    @Test
    fun mutexPreventsDuplicateDeliveryDuringConcurrentFlushes() = runBlocking {
        val tempFile = kotlin.io.path.createTempFile("outbox-mutex-", ".json").toFile()
        try {
            val outbox = OfflineOutbox(tempFile)
            outbox.enqueue("/api/notes", """{"title":"Unique","body":"Test"}""")
            val sendCount = AtomicInteger(0)

            val results = listOf(
                async {
                    outbox.flushDetailed {
                        sendCount.incrementAndGet()
                        delay(40)
                        SendAttemptResult(ok = true)
                    }
                },
                async {
                    outbox.flushDetailed {
                        sendCount.incrementAndGet()
                        delay(40)
                        SendAttemptResult(ok = true)
                    }
                }
            ).awaitAll()

            assertEquals(1, sendCount.get())
            assertEquals(1, results.sum())
            assertEquals(0, outbox.pendingCount)
            assertEquals(SyncBannerState.SYNCED, outbox.bannerState())
        } finally {
            tempFile.delete()
        }
    }

    @Test
    fun recordsConflictAndStopsSequentialFlushOnTransportFailure() = runBlocking {
        val tempFile = kotlin.io.path.createTempFile("outbox-states-", ".json").toFile()
        try {
            val outbox = OfflineOutbox(tempFile)
            val first = outbox.enqueue("/api/notes", """{"title":"Conflict"}""")
            val second = outbox.enqueue("/api/tasks", """{"status":"DONE"}""")
            val third = outbox.enqueue("/api/calendar", """{"title":"Later"}""")

            val visited = mutableListOf<String>()
            outbox.flushDetailed { item ->
                visited.add(item.id)
                when (item.id) {
                    first.id -> SendAttemptResult(ok = false, conflict = true, error = "Conflit HTTP 409")
                    second.id -> SendAttemptResult(ok = false, conflict = false, error = "Réseau coupé")
                    else -> SendAttemptResult(ok = true)
                }
            }

            assertEquals(listOf(first.id, second.id), visited)
            val snap = outbox.snapshot().associateBy { it.id }
            assertEquals(OutboxItemStatus.CONFLICT, snap[first.id]?.status)
            assertEquals(OutboxItemStatus.FAILED, snap[second.id]?.status)
            assertEquals(OutboxItemStatus.PENDING, snap[third.id]?.status)
            assertEquals(SyncBannerState.CONFLICT, outbox.bannerState())

            val retryResult = outbox.retrySingle(first.id) { SendAttemptResult(ok = true) }
            assertTrue(retryResult.ok)
            assertFalse(outbox.snapshot().any { it.id == first.id })
            assertEquals(SyncBannerState.FAILED, outbox.bannerState())
        } finally {
            tempFile.delete()
        }
    }
}
