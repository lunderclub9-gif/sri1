package dz.revetement.companion.data

import android.content.Context
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import org.json.JSONArray
import org.json.JSONObject
import java.io.File
import java.util.UUID

data class PendingPhotoUpload(
    val id: String,
    val title: String,
    val fileName: String,
    val mimeType: String,
    val projectId: String,
    val projectLabel: String,
    val clientDocumentId: String,
    val createdAtEpochMs: Long,
    val attempts: Int = 0,
    val lastError: String? = null
)

/**
 * Durable photo queue. Binary JPEGs are stored as individual files; the JSON index
 * contains metadata only, never Base64 image content.
 */
class PhotoUploadQueue(private val storageDir: File) {
    private val lock = Any()
    private val flushMutex = Mutex()
    private val indexFile = File(storageDir, "queue.json")
    private val items = ArrayDeque<PendingPhotoUpload>()

    init {
        storageDir.mkdirs()
        load()
    }

    val pendingCount: Int
        get() = synchronized(lock) { items.size }

    val failedCount: Int
        get() = synchronized(lock) { items.count { !it.lastError.isNullOrBlank() } }

    fun snapshot(): List<PendingPhotoUpload> = synchronized(lock) { items.toList() }

    fun enqueue(
        jpegBytes: ByteArray,
        title: String,
        fileName: String,
        mimeType: String,
        projectId: String,
        projectLabel: String,
        clientDocumentId: String
    ): PendingPhotoUpload {
        require(mimeType.equals("image/jpeg", ignoreCase = true)) { "Seules les photos JPEG sont acceptées." }
        require(jpegBytes.isNotEmpty() && jpegBytes.size <= MAX_PHOTO_BYTES) {
            "La photo doit être comprise entre 1 octet et 7 Mo."
        }
        require(clientDocumentId.matches(Regex("^doc-mobile-[0-9a-fA-F-]{36}$"))) {
            "Identifiant de téléversement invalide."
        }

        synchronized(lock) {
            require(items.size < MAX_PENDING_PHOTOS) { "La file de photos est pleine (maximum 20 photos)." }
            val currentBytes = items.sumOf { photoFile(it.id).takeIf(File::exists)?.length() ?: 0L }
            require(currentBytes + jpegBytes.size <= MAX_QUEUE_BYTES) {
                "La file de photos dépasse la limite locale de 100 Mo."
            }

            val item = PendingPhotoUpload(
                id = UUID.randomUUID().toString(),
                title = title,
                fileName = fileName,
                mimeType = mimeType,
                projectId = projectId,
                projectLabel = projectLabel,
                clientDocumentId = clientDocumentId,
                createdAtEpochMs = System.currentTimeMillis()
            )
            val target = photoFile(item.id)
            val temp = File(storageDir, "${item.id}.tmp")
            temp.writeBytes(jpegBytes)
            if (!temp.renameTo(target)) {
                temp.delete()
                throw IllegalStateException("Impossible d'enregistrer la photo hors ligne.")
            }
            items.addLast(item)
            try {
                saveLocked()
            } catch (error: Exception) {
                items.removeLast()
                target.delete()
                throw error
            }
            return item
        }
    }

    suspend fun flush(sender: suspend (PendingPhotoUpload, ByteArray) -> SendAttemptResult): Int =
        flushMutex.withLock {
            var synced = 0
            val ids = synchronized(lock) { items.map { it.id } }
            for (id in ids) {
                val item = synchronized(lock) {
                    items.firstOrNull { it.id == id }?.also {
                        val index = items.indexOfFirst { queued -> queued.id == id }
                        if (index >= 0) {
                            items[index] = it.copy(attempts = it.attempts + 1, lastError = null)
                            saveLocked()
                        }
                    }
                } ?: continue

                val bytes = runCatching { photoFile(item.id).readBytes() }.getOrNull()
                if (bytes == null || bytes.isEmpty() || bytes.size > MAX_PHOTO_BYTES) {
                    synchronized(lock) {
                        val index = items.indexOfFirst { it.id == id }
                        if (index >= 0) {
                            items[index] = items[index].copy(lastError = "Fichier photo local absent ou invalide.")
                            saveLocked()
                        }
                    }
                    continue
                }

                val result = runCatching { sender(item, bytes) }
                    .getOrElse { SendAttemptResult(ok = false, error = "Échec temporaire du téléversement.") }

                synchronized(lock) {
                    val index = items.indexOfFirst { it.id == id }
                    if (index >= 0) {
                        if (result.ok) {
                            items.removeAt(index)
                            photoFile(id).delete()
                            synced += 1
                        } else {
                            items[index] = items[index].copy(
                                lastError = result.error ?: "Échec de synchronisation."
                            )
                        }
                        saveLocked()
                    }
                }
                if (!result.ok) break
            }
            synced
        }

    private fun photoFile(id: String): File {
        require(id.matches(Regex("^[0-9a-fA-F-]{36}$"))) { "Identifiant de photo invalide." }
        return File(storageDir, "$id.jpg")
    }

    private fun load() = synchronized(lock) {
        if (!indexFile.exists()) return@synchronized
        runCatching {
            val array = JSONArray(indexFile.readText())
            for (index in 0 until array.length()) {
                val value = array.getJSONObject(index)
                val id = value.getString("id")
                val item = PendingPhotoUpload(
                    id = id,
                    title = value.getString("title"),
                    fileName = value.getString("fileName"),
                    mimeType = value.getString("mimeType"),
                    projectId = value.getString("projectId"),
                    projectLabel = value.getString("projectLabel"),
                    clientDocumentId = value.getString("clientDocumentId"),
                    createdAtEpochMs = value.optLong("createdAtEpochMs", System.currentTimeMillis()),
                    attempts = value.optInt("attempts", 0),
                    lastError = value.optString("lastError").ifBlank { null }
                )
                if (photoFile(id).isFile && photoFile(id).length() in 1..MAX_PHOTO_BYTES.toLong()) {
                    items.addLast(item)
                }
            }
        }
    }

    private fun saveLocked() {
        val array = JSONArray()
        items.forEach { item ->
            val value = JSONObject()
                .put("id", item.id)
                .put("title", item.title)
                .put("fileName", item.fileName)
                .put("mimeType", item.mimeType)
                .put("projectId", item.projectId)
                .put("projectLabel", item.projectLabel)
                .put("clientDocumentId", item.clientDocumentId)
                .put("createdAtEpochMs", item.createdAtEpochMs)
                .put("attempts", item.attempts)
            if (!item.lastError.isNullOrBlank()) value.put("lastError", item.lastError)
            array.put(value)
        }
        val temp = File(storageDir, "queue.json.tmp")
        temp.writeText(array.toString())
        if (!temp.renameTo(indexFile)) {
            temp.copyTo(indexFile, overwrite = true)
            temp.delete()
        }
    }

    companion object {
        const val MAX_PHOTO_BYTES = 7 * 1024 * 1024
        private const val MAX_PENDING_PHOTOS = 20
        private const val MAX_QUEUE_BYTES = 100L * 1024 * 1024

        @Volatile
        private var sharedInstance: PhotoUploadQueue? = null

        fun shared(context: Context): PhotoUploadQueue {
            return sharedInstance ?: synchronized(this) {
                sharedInstance ?: PhotoUploadQueue(
                    File(context.applicationContext.filesDir, "photo_upload_queue")
                ).also { sharedInstance = it }
            }
        }
    }
}
