package dz.revetement.companion

import dz.revetement.companion.data.PhotoUploadQueue
import dz.revetement.companion.data.SendAttemptResult
import kotlinx.coroutines.runBlocking
import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.File

class PhotoUploadQueueTest {
    private val clientId = "doc-mobile-12345678-1234-1234-1234-123456789abc"

    @Test
    fun persistsBinaryPhotoAndRetriesItInOrder() = runBlocking {
        val directory = kotlin.io.path.createTempDirectory("photo-outbox-").toFile()
        try {
            val original = byteArrayOf(0xFF.toByte(), 0xD8.toByte(), 0x11, 0x22, 0xFF.toByte())
            val queue = PhotoUploadQueue(directory)
            queue.enqueue(
                jpegBytes = original,
                title = "Photo chantier",
                fileName = "site.jpg",
                mimeType = "image/jpeg",
                projectId = "project-1",
                projectLabel = "PRJ-001 — Chantier",
                clientDocumentId = clientId
            )

            assertEquals(1, queue.pendingCount)
            val indexText = File(directory, "queue.json").readText()
            assertFalse(indexText.contains("base64"))
            assertFalse(indexText.contains("FF D8"))

            val restored = PhotoUploadQueue(directory)
            assertEquals(1, restored.pendingCount)
            var sentId = ""
            val sent = restored.flush { item, bytes ->
                sentId = item.clientDocumentId
                assertArrayEquals(original, bytes)
                SendAttemptResult(ok = true)
            }

            assertEquals(1, sent)
            assertEquals(clientId, sentId)
            assertEquals(0, restored.pendingCount)
        } finally {
            directory.deleteRecursively()
        }
    }

    @Test
    fun keepsPhotoWhenUploadFails() = runBlocking {
        val directory = kotlin.io.path.createTempDirectory("photo-outbox-fail-").toFile()
        try {
            val queue = PhotoUploadQueue(directory)
            queue.enqueue(
                jpegBytes = byteArrayOf(1, 2, 3),
                title = "Photo chantier",
                fileName = "site.jpg",
                mimeType = "image/jpeg",
                projectId = "project-1",
                projectLabel = "PRJ-001",
                clientDocumentId = clientId
            )

            val sent = queue.flush { _, _ ->
                SendAttemptResult(ok = false, error = "Réseau indisponible")
            }

            assertEquals(0, sent)
            assertEquals(1, queue.pendingCount)
            assertEquals(1, queue.failedCount)
            assertTrue(File(directory, "queue.json").exists())
        } finally {
            directory.deleteRecursively()
        }
    }

    @Test(expected = IllegalArgumentException::class)
    fun rejectsNonJpegPhotos() {
        val directory = kotlin.io.path.createTempDirectory("photo-outbox-type-").toFile()
        try {
            PhotoUploadQueue(directory).enqueue(
                jpegBytes = byteArrayOf(1, 2, 3),
                title = "Photo",
                fileName = "photo.png",
                mimeType = "image/png",
                projectId = "project-1",
                projectLabel = "PRJ-001",
                clientDocumentId = clientId
            )
        } finally {
            directory.deleteRecursively()
        }
    }
}
