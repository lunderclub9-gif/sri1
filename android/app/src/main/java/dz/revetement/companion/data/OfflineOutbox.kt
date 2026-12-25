package dz.revetement.companion.data

import android.content.Context
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import org.json.JSONArray
import org.json.JSONObject
import java.io.File
import java.util.UUID

enum class OutboxMethod { POST, PATCH }

enum class OutboxItemStatus {
    PENDING,
    SYNCING,
    FAILED,
    CONFLICT
}

enum class SyncBannerState {
    SYNCED,
    SYNCING,
    PENDING,
    CONFLICT,
    FAILED
}

data class OutboxItem(
    val id: String = UUID.randomUUID().toString(),
    val path: String,
    val payloadJson: String,
    val idempotencyKey: String = "android-${UUID.randomUUID()}",
    val method: OutboxMethod = OutboxMethod.POST,
    val createdAtEpochMs: Long = System.currentTimeMillis(),
    val status: OutboxItemStatus = OutboxItemStatus.PENDING,
    val attempts: Int = 0,
    val lastError: String? = null,
    val expectedVersion: Int? = null,
    val nextRetryAtEpochMs: Long = 0L,
    val deviceId: String? = null
)

data class SendAttemptResult(
    val ok: Boolean,
    val conflict: Boolean = false,
    val error: String? = null
)

/**
 * Maps internal API paths to clear French business labels for the user interface.
 */
fun friendlyOutboxLabel(path: String): String = when {
    path.startsWith("/api/notes") -> "Note terrain"
    path.startsWith("/api/tasks") -> "Mise à jour de tâche"
    path.startsWith("/api/calendar") -> "Événement planning"
    path.startsWith("/api/hr/employees") -> "Fiche collaborateur"
    path.startsWith("/api/projects") -> "Chantier"
    else -> "Opération en attente"
}

/**
 * Capped exponential backoff matching the web client (2s, 4s, 8s... capped at 5 min).
 */
fun computeOutboxRetryDelayMs(attempts: Int): Long {
    val safe = attempts.coerceIn(0, 10)
    if (safe == 0) return 0L
    return (2_000L shl (safe - 1)).coerceAtMost(300_000L)
}

/**
 * Persistent, thread-safe, crash-safe idempotent offline queue matching the ERP server's
 * Idempotency-Key contract. Writes atomically via a temporary file and rename.
 */
class OfflineOutbox(private val storageFile: File? = null) {
    private val stateLock = Any()
    private val flushMutex = Mutex()
    private val queue = ArrayDeque<OutboxItem>()

    init {
        loadFromDisk()
    }

    val pendingCount: Int
        get() = synchronized(stateLock) { queue.size }

    val failedCount: Int
        get() = synchronized(stateLock) { queue.count { it.status == OutboxItemStatus.FAILED } }

    val conflictCount: Int
        get() = synchronized(stateLock) { queue.count { it.status == OutboxItemStatus.CONFLICT } }

    fun bannerState(isSyncing: Boolean = false): SyncBannerState = synchronized(stateLock) {
        when {
            isSyncing -> SyncBannerState.SYNCING
            queue.any { it.status == OutboxItemStatus.CONFLICT } -> SyncBannerState.CONFLICT
            queue.any { it.status == OutboxItemStatus.FAILED } -> SyncBannerState.FAILED
            queue.isNotEmpty() -> SyncBannerState.PENDING
            else -> SyncBannerState.SYNCED
        }
    }

    fun enqueue(
        path: String,
        payloadJson: String,
        method: OutboxMethod = OutboxMethod.POST,
        expectedVersion: Int? = null,
        deviceId: String? = null
    ): OutboxItem {
        // Server enforces online confirmation for approvals, payments, payroll, and stock moves.
        require(ALLOWED_OFFLINE_PATHS.any { path.startsWith(it) }) {
            "Cette opération nécessite une confirmation serveur en ligne."
        }
        val item = OutboxItem(
            path = path,
            payloadJson = payloadJson,
            method = method,
            expectedVersion = expectedVersion,
            deviceId = deviceId
        )
        synchronized(stateLock) {
            queue.addLast(item)
            saveToDiskLocked()
        }
        return item
    }

    fun snapshot(): List<OutboxItem> = synchronized(stateLock) { queue.toList() }

    fun remove(id: String): Boolean = synchronized(stateLock) {
        val removed = queue.removeAll { it.id == id }
        if (removed) saveToDiskLocked()
        removed
    }

    /**
     * Backward-compatible flush used by ReminderWorker and existing unit tests.
     */
    suspend fun flush(sender: suspend (OutboxItem) -> Boolean): Int {
        return flushDetailed { item ->
            val ok = runCatching { sender(item) }.getOrDefault(false)
            SendAttemptResult(ok = ok, error = if (ok) null else "Envoi différé (réseau ou service indisponible).")
        }
    }

    /**
     * Detailed mutex-protected flush recording explicit attempts, FAILED, and HTTP 409 CONFLICT states.
     */
    suspend fun flushDetailed(sender: suspend (OutboxItem) -> SendAttemptResult): Int = flushMutex.withLock {
        var synced = 0
        val currentIds = synchronized(stateLock) { queue.map { it.id } }
        for (itemId in currentIds) {
            val activeItem = synchronized(stateLock) {
                val idx = queue.indexOfFirst { it.id == itemId }
                if (idx < 0) null
                else {
                    val updated = queue[idx].copy(
                        status = OutboxItemStatus.SYNCING,
                        attempts = queue[idx].attempts + 1
                    )
                    queue[idx] = updated
                    saveToDiskLocked()
                    updated
                }
            } ?: continue

            val result = runCatching { sender(activeItem) }
                .getOrElse { SendAttemptResult(ok = false, error = "Service momentanément indisponible.") }

            var shouldBreak = false
            synchronized(stateLock) {
                val idx = queue.indexOfFirst { it.id == itemId }
                if (idx >= 0) {
                    if (result.ok) {
                        queue.removeAt(idx)
                        synced += 1
                    } else {
                        val nextAttempts = queue[idx].attempts
                        val backoffMs = if (result.conflict) 0L else computeOutboxRetryDelayMs(nextAttempts)
                        queue[idx] = queue[idx].copy(
                            status = if (result.conflict) OutboxItemStatus.CONFLICT else OutboxItemStatus.FAILED,
                            lastError = result.error ?: "Échec de synchronisation.",
                            nextRetryAtEpochMs = if (backoffMs > 0L) System.currentTimeMillis() + backoffMs else 0L
                        )
                        // Stop draining sequentially after a transport failure to preserve causal order.
                        if (!result.conflict) shouldBreak = true
                    }
                    saveToDiskLocked()
                }
            }
            if (shouldBreak) break
        }
        synced
    }

    suspend fun retrySingle(id: String, sender: suspend (OutboxItem) -> SendAttemptResult): SendAttemptResult =
        flushMutex.withLock {
            val activeItem = synchronized(stateLock) {
                val idx = queue.indexOfFirst { it.id == id }
                if (idx < 0) null
                else {
                    val updated = queue[idx].copy(
                        status = OutboxItemStatus.SYNCING,
                        attempts = queue[idx].attempts + 1
                    )
                    queue[idx] = updated
                    saveToDiskLocked()
                    updated
                }
            } ?: return@withLock SendAttemptResult(ok = false, error = "Élément introuvable dans la file.")

            val result = runCatching { sender(activeItem) }
                .getOrElse { SendAttemptResult(ok = false, error = "Service momentanément indisponible.") }

            synchronized(stateLock) {
                val idx = queue.indexOfFirst { it.id == id }
                if (idx >= 0) {
                    if (result.ok) {
                        queue.removeAt(idx)
                    } else {
                        queue[idx] = queue[idx].copy(
                            status = if (result.conflict) OutboxItemStatus.CONFLICT else OutboxItemStatus.FAILED,
                            lastError = result.error ?: "Échec de synchronisation."
                        )
                    }
                    saveToDiskLocked()
                }
            }
            result
        }

    private fun loadFromDisk() {
        val file = storageFile ?: return
        if (!file.exists()) return
        synchronized(stateLock) {
            runCatching {
                val raw = file.readText()
                if (raw.isBlank()) return
                val arr = JSONArray(raw)
                queue.clear()
                for (i in 0 until arr.length()) {
                    val obj = arr.getJSONObject(i)
                    val statusName = obj.optString("status", OutboxItemStatus.PENDING.name)
                    val parsedStatus = runCatching { OutboxItemStatus.valueOf(statusName) }
                        .getOrDefault(OutboxItemStatus.PENDING)
                    val methodName = obj.optString("method", OutboxMethod.POST.name)
                    val parsedMethod = runCatching { OutboxMethod.valueOf(methodName) }
                        .getOrDefault(OutboxMethod.POST)
                    queue.addLast(
                        OutboxItem(
                            id = obj.getString("id"),
                            path = obj.getString("path"),
                            payloadJson = obj.getString("payloadJson"),
                            idempotencyKey = obj.getString("idempotencyKey"),
                            method = parsedMethod,
                            createdAtEpochMs = obj.optLong("createdAtEpochMs", System.currentTimeMillis()),
                            status = if (parsedStatus == OutboxItemStatus.SYNCING) OutboxItemStatus.PENDING else parsedStatus,
                            attempts = obj.optInt("attempts", 0),
                            lastError = obj.optString("lastError").ifBlank { null },
                            expectedVersion = if (obj.has("expectedVersion") && !obj.isNull("expectedVersion")) obj.optInt("expectedVersion") else null,
                            nextRetryAtEpochMs = obj.optLong("nextRetryAtEpochMs", 0L),
                            deviceId = obj.optString("deviceId").ifBlank { null }
                        )
                    )
                }
            }
        }
    }

    private fun saveToDiskLocked() {
        val file = storageFile ?: return
        runCatching {
            val arr = JSONArray()
            for (item in queue) {
                val obj = JSONObject()
                    .put("id", item.id)
                    .put("path", item.path)
                    .put("payloadJson", item.payloadJson)
                    .put("idempotencyKey", item.idempotencyKey)
                    .put("method", item.method.name)
                    .put("createdAtEpochMs", item.createdAtEpochMs)
                    .put("status", item.status.name)
                    .put("attempts", item.attempts)
                    .put("nextRetryAtEpochMs", item.nextRetryAtEpochMs)
                if (!item.lastError.isNullOrBlank()) {
                    obj.put("lastError", item.lastError)
                }
                if (item.expectedVersion != null) {
                    obj.put("expectedVersion", item.expectedVersion)
                }
                if (!item.deviceId.isNullOrBlank()) {
                    obj.put("deviceId", item.deviceId)
                }
                arr.put(obj)
            }
            val parent = file.parentFile
            if (parent != null && !parent.exists()) {
                parent.mkdirs()
            }
            val tmpFile = File(parent ?: File("."), "${file.name}.tmp")
            tmpFile.writeText(arr.toString())
            if (!tmpFile.renameTo(file)) {
                tmpFile.copyTo(file, overwrite = true)
                tmpFile.delete()
            }
        }
    }

    companion object {
        val ALLOWED_OFFLINE_PATHS = setOf(
            "/api/notes",
            "/api/tasks",
            "/api/calendar",
            "/api/hr/employees",
            "/api/projects"
        )

        @Volatile
        private var sharedInstance: OfflineOutbox? = null

        fun shared(context: Context): OfflineOutbox {
            return sharedInstance ?: synchronized(this) {
                sharedInstance ?: OfflineOutbox(File(context.applicationContext.filesDir, "outbox_queue.json"))
                    .also { sharedInstance = it }
            }
        }
    }
}
