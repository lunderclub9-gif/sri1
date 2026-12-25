package dz.revetement.companion.data

import android.content.Context
import org.json.JSONArray
import org.json.JSONObject
import java.io.File
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale
import java.util.TimeZone

/**
 * Durable local snapshot store for offline viewing and offline due-date reminder evaluation.
 * Uses atomic temp-file writes to avoid corruption after abrupt shutdowns or battery loss.
 */
class LocalSnapshotStore(private val storageFile: File) {
    private val lock = Any()

    fun saveRawPullResponse(rawJson: String) {
        synchronized(lock) {
            runCatching {
                val parent = storageFile.parentFile
                if (parent != null && !parent.exists()) parent.mkdirs()
                val tmp = File(parent ?: File("."), "${storageFile.name}.tmp")
                tmp.writeText(rawJson)
                if (!tmp.renameTo(storageFile)) {
                    tmp.copyTo(storageFile, overwrite = true)
                    tmp.delete()
                }
            }
        }
    }

    fun lastSyncTime(): String? = synchronized(lock) {
        runCatching {
            if (!storageFile.exists()) return@runCatching null
            val root = JSONObject(storageFile.readText())
            root.optString("serverTime").ifBlank { null }
        }.getOrNull()
    }

    /**
     * Evaluates due dates on cached tasks, projects, assets, contracts, employees, documents,
     * and low-stock products without requiring any internet or server connection.
     */
    fun evaluateLocalDueAlerts(todayIso: String = currentTodayIso()): List<NotificationItemDto> =
        synchronized(lock) {
            if (!storageFile.exists()) return@synchronized emptyList()
            val results = mutableListOf<NotificationItemDto>()
            runCatching {
                val root = JSONObject(storageFile.readText())
                val changes = root.optJSONObject("changes") ?: return@runCatching

                checkDueArray(
                    changes.optJSONArray("tasks"),
                    todayIso,
                    maxDays = 3,
                    skipStatuses = setOf("DONE"),
                    idPrefix = "local-TASK",
                    module = "planning",
                    dateField = "dueDate",
                    titleBuilder = { obj, diff ->
                        val title = obj.optString("title", "Tâche")
                        if (diff < 0) "Tâche en retard : $title" else "Tâche à échéance : $title"
                    },
                    results = results
                )

                checkDueArray(
                    changes.optJSONArray("projects"),
                    todayIso,
                    maxDays = 7,
                    skipStatuses = setOf("COMPLETED", "CANCELLED", "ARCHIVED"),
                    idPrefix = "local-PROJECT",
                    module = "projects",
                    dateField = "dueDate",
                    titleBuilder = { obj, diff ->
                        val ref = obj.optString("reference", obj.optString("name", "Chantier"))
                        if (diff < 0) "Chantier en retard : $ref" else "Échéance chantier : $ref"
                    },
                    results = results
                )

                checkDueArray(
                    changes.optJSONArray("contracts"),
                    todayIso,
                    maxDays = 30,
                    skipStatuses = setOf("TERMINATED", "RENEWED"),
                    idPrefix = "local-CONTRACT",
                    module = "contracts",
                    dateField = "endDate",
                    titleBuilder = { obj, diff ->
                        val ref = obj.optString("reference", "Contrat")
                        if (diff < 0) "Contrat expiré : $ref" else "Contrat à renouveler : $ref"
                    },
                    results = results
                )

                checkDueArray(
                    changes.optJSONArray("documents"),
                    todayIso,
                    maxDays = 30,
                    skipStatuses = emptySet(),
                    idPrefix = "local-DOC",
                    module = "documents",
                    dateField = "expiresAt",
                    titleBuilder = { obj, diff ->
                        val title = obj.optString("title", "Document")
                        if (diff < 0) "Document expiré : $title" else "Document à renouveler : $title"
                    },
                    results = results
                )

                val stock = changes.optJSONArray("stockProducts")
                if (stock != null) {
                    for (i in 0 until stock.length()) {
                        val p = stock.optJSONObject(i) ?: continue
                        val qty = p.optDouble("availableQty", 1.0)
                        val minQty = p.optDouble("minQty", 0.0)
                        if (qty <= minQty) {
                            val id = p.optString("id", "$i")
                            val name = p.optString("name", "Produit")
                            val isOut = qty <= 0.0
                            results.add(
                                NotificationItemDto(
                                    id = "local-STOCK-$id-$todayIso",
                                    title = if (isOut) "Rupture de stock : $name" else "Stock bas : $name",
                                    summary = "$qty ${p.optString("unit", "u")} disponible (seuil $minQty) — rappel hors ligne.",
                                    priority = if (isOut) "URGENT" else "HIGH",
                                    category = "STOCK",
                                    linkedModule = "stock",
                                    linkedId = id,
                                    dueDate = todayIso,
                                    isRead = false,
                                    createdAt = "${todayIso}T08:00:00Z"
                                )
                            )
                        }
                    }
                }
            }
            results
        }

    private fun checkDueArray(
        arr: JSONArray?,
        todayIso: String,
        maxDays: Long,
        skipStatuses: Set<String>,
        idPrefix: String,
        module: String,
        dateField: String,
        titleBuilder: (JSONObject, Long) -> String,
        results: MutableList<NotificationItemDto>
    ) {
        if (arr == null) return
        for (i in 0 until arr.length()) {
            val obj = arr.optJSONObject(i) ?: continue
            val status = obj.optString("status", "")
            if (status in skipStatuses) continue
            val rawDate = obj.optString(dateField, "").take(10)
            if (rawDate.length < 10) continue
            val diff = daysBetweenIso(todayIso, rawDate) ?: continue
            if (diff <= maxDays) {
                val id = obj.optString("id", "$i")
                val priority = when {
                    diff < 0 -> "URGENT"
                    diff <= 3 -> "HIGH"
                    else -> "MEDIUM"
                }
                val suffix = when {
                    diff < 0 -> "Retard de ${-diff} jour(s) ($rawDate)"
                    diff == 0L -> "Échéance aujourd’hui ($rawDate)"
                    else -> "Dans $diff jour(s) ($rawDate)"
                }
                results.add(
                    NotificationItemDto(
                        id = "$idPrefix-$id-$todayIso",
                        title = titleBuilder(obj, diff),
                        summary = "$suffix — rappel local hors ligne.",
                        priority = priority,
                        category = if (diff < 0) "URGENT" else "DEADLINE",
                        linkedModule = module,
                        linkedId = id,
                        dueDate = rawDate,
                        isRead = false,
                        createdAt = "${todayIso}T08:00:00Z"
                    )
                )
            }
        }
    }

    private fun daysBetweenIso(fromIso: String, toIso: String): Long? = runCatching {
        val fmt = SimpleDateFormat("yyyy-MM-dd", Locale.US).apply {
            timeZone = TimeZone.getTimeZone("UTC")
        }
        val from = fmt.parse(fromIso.take(10))?.time ?: return null
        val to = fmt.parse(toIso.take(10))?.time ?: return null
        (to - from) / 86_400_000L
    }.getOrNull()

    private fun currentTodayIso(): String {
        val fmt = SimpleDateFormat("yyyy-MM-dd", Locale.US).apply {
            timeZone = TimeZone.getTimeZone("UTC")
        }
        return fmt.format(Date())
    }

    companion object {
        @Volatile
        private var sharedInstance: LocalSnapshotStore? = null

        fun shared(context: Context): LocalSnapshotStore {
            return sharedInstance ?: synchronized(this) {
                sharedInstance ?: LocalSnapshotStore(
                    File(context.applicationContext.filesDir, "local_sync_snapshot.json")
                ).also { sharedInstance = it }
            }
        }
    }
}
