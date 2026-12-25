package dz.revetement.companion.notify

import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.util.Base64
import androidx.core.app.NotificationCompat
import androidx.work.CoroutineWorker
import androidx.work.WorkerParameters
import dz.revetement.companion.MainActivity
import dz.revetement.companion.R
import dz.revetement.companion.data.ApiClient
import dz.revetement.companion.data.LocalSnapshotStore
import dz.revetement.companion.data.NotificationItemDto
import dz.revetement.companion.data.NotificationPrefsDto
import dz.revetement.companion.data.OfflineOutbox
import dz.revetement.companion.data.PhotoUploadQueue
import dz.revetement.companion.data.SendAttemptResult
import dz.revetement.companion.data.SessionStore
import kotlin.math.abs

class ReminderWorker(
    appContext: Context,
    params: WorkerParameters
) : CoroutineWorker(appContext, params) {

    override suspend fun doWork(): Result {
        val store = SessionStore(applicationContext)
        if (store.serverUrl.isBlank() || store.sessionToken.isBlank()) {
            return Result.success()
        }
        return try {
            val api = ApiClient(store)

            val outbox = OfflineOutbox.shared(applicationContext)
            if (outbox.pendingCount > 0) {
                outbox.flushDetailed { item ->
                    api.sendWithIdempotencyResult(
                        method = item.method.name,
                        path = item.path,
                        jsonBody = item.payloadJson,
                        idempotencyKey = item.idempotencyKey
                    )
                }
            }

            val photoQueue = PhotoUploadQueue.shared(applicationContext)
            if (photoQueue.pendingCount > 0) {
                photoQueue.flush { item, bytes ->
                    runCatching {
                        api.uploadPhotoDocument(
                            title = item.title,
                            fileName = item.fileName,
                            mimeType = item.mimeType,
                            contentBase64 = Base64.encodeToString(bytes, Base64.NO_WRAP),
                            projectId = item.projectId,
                            projectLabel = item.projectLabel,
                            clientDocumentId = item.clientDocumentId
                        )
                        SendAttemptResult(ok = true)
                    }.getOrElse { error ->
                        SendAttemptResult(
                            ok = false,
                            error = error.message ?: "Téléversement photo différé."
                        )
                    }
                }
            }

            // Refresh durable offline snapshot so LocalReminderWorker stays accurate without network
            val snapshotStore = LocalSnapshotStore.shared(applicationContext)
            val pullJson = api.pullSyncSnapshot(sinceIso = null)
            if (!pullJson.isNullOrBlank()) {
                snapshotStore.saveRawPullResponse(pullJson)
            }

            // Generate due business reminders on the server before fetching the inbox.
            // This uses the same monitoring operation exposed by the Alerts screen.
            runCatching { api.runMonitoringChecks() }

            val prefs = runCatching { api.fetchNotificationPreferences() }.getOrNull()
            val notifications = api.fetchNotifications()
            dispatchOsNotifications(applicationContext, api, notifications, prefs)

            Result.success()
        } catch (_: Exception) {
            if (runAttemptCount < 3) Result.retry() else Result.failure()
        }
    }

    companion object {
        internal const val PREFS_NAME = "rvt_notif_history"
        internal const val KEY_NOTIFIED_IDS = "notified_ids"
        private const val GROUP_KEY = "dz.revetement.ALERTS_GROUP"
        private const val SUMMARY_NOTIF_ID = 1000
        private const val MAX_INDIVIDUAL_NOTIFS = 4

        internal suspend fun dispatchOsNotifications(
            context: Context,
            api: ApiClient?,
            allItems: List<NotificationItemDto>,
            prefs: NotificationPrefsDto?
        ) {
            if (prefs != null && !prefs.mobileEnabled) return

            val cache = context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
            val notifiedSet = cache.getStringSet(KEY_NOTIFIED_IDS, emptySet())?.toMutableSet() ?: mutableSetOf()
            val nowMs = System.currentTimeMillis()

            // Remove persistent OS alerts only after the user has acknowledged or snoozed them.
            val notificationManager = context.getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
            allItems.filter { item ->
                item.isRead || !item.completedAt.isNullOrBlank() ||
                    (item.snoozedUntil?.let { parseIsoMillis(it) }?.let { it > nowMs } == true)
            }.forEach { item ->
                notificationManager.cancel(abs(item.id.hashCode()))
                notifiedSet.remove(item.id)
            }
            val unreadNew = allItems.filter { item ->
                if (item.isRead || !item.completedAt.isNullOrBlank() || notifiedSet.contains(item.id)) return@filter false
                val snoozeMs = item.snoozedUntil?.let { parseIsoMillis(it) }
                if (snoozeMs != null && snoozeMs > nowMs) return@filter false
                true
            }
            if (unreadNew.isEmpty()) return

            if (!NotificationScheduler.hasSystemPermission(context)) {
                // Do not mark alerts as delivered when Android permission is denied.
                // Keeping them pending allows the next WorkManager pass to publish them
                // as soon as the user grants notification permission.
                if (api != null) {
                    unreadNew.take(MAX_INDIVIDUAL_NOTIFS).forEach { item ->
                        runCatching {
                            api.reportNotificationDelivery(
                                notificationId = item.id,
                                status = "PERMISSION_DENIED",
                                detail = "Autorisation de notification Android désactivée. L'alerte reste en attente."
                            )
                        }
                    }
                }
                return
            }

            NotificationScheduler.ensureChannels(context)
            val mgr = context.getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager

            val eligible = unreadNew.filter { item ->
                if (prefs == null) return@filter true
                if (priorityRank(item.priority) < priorityRank(prefs.minPriority)) return@filter false
                prefs.categories[item.category.uppercase()] != false
            }

            val silent = prefs?.soundEnabled == false
            var shown = 0
            for (item in eligible.take(MAX_INDIVIDUAL_NOTIFS)) {
                val channelId = NotificationScheduler.channelFor(item.category, item.priority)
                val intent = Intent(context, MainActivity::class.java).apply {
                    flags = Intent.FLAG_ACTIVITY_SINGLE_TOP or Intent.FLAG_ACTIVITY_CLEAR_TOP
                    putExtra(NotificationScheduler.EXTRA_LINKED_MODULE, item.linkedModule)
                    putExtra(NotificationScheduler.EXTRA_LINKED_ID, item.linkedId ?: "")
                    putExtra(NotificationScheduler.EXTRA_NOTIFICATION_ID, item.id)
                }
                val requestCode = abs(item.id.hashCode())
                val pendingIntent = PendingIntent.getActivity(
                    context,
                    requestCode,
                    intent,
                    PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
                )

                val compatPriority = when (item.priority.uppercase()) {
                    "URGENT" -> NotificationCompat.PRIORITY_HIGH
                    "HIGH" -> NotificationCompat.PRIORITY_HIGH
                    "LOW" -> NotificationCompat.PRIORITY_LOW
                    else -> NotificationCompat.PRIORITY_DEFAULT
                }

                val requiresAcknowledgement = item.priority.equals("URGENT", ignoreCase = true) ||
                    item.priority.equals("HIGH", ignoreCase = true)
                val notif = NotificationCompat.Builder(context, channelId)
                    .setSmallIcon(R.drawable.ic_stat_revetement)
                    .setColor(0xFFA21F56.toInt())
                    .setContentTitle(item.title)
                    .setContentText(item.summary)
                    .setStyle(NotificationCompat.BigTextStyle().bigText(item.summary))
                    .setPriority(compatPriority)
                    .setSilent(silent)
                    .setCategory(
                        if (item.priority.equals("URGENT", ignoreCase = true))
                            NotificationCompat.CATEGORY_ALARM
                        else
                            NotificationCompat.CATEGORY_REMINDER
                    )
                    .setGroup(GROUP_KEY)
                    .setAutoCancel(!requiresAcknowledgement)
                    .setOngoing(requiresAcknowledgement)
                    .setContentIntent(pendingIntent)
                    .build()

                try {
                    mgr.notify(requestCode, notif)
                    notifiedSet.add(item.id)
                    shown += 1
                    if (api != null) {
                        runCatching {
                            api.reportNotificationDelivery(
                                notificationId = item.id,
                                status = "DELIVERED",
                                detail = "Notification Android publiée ($channelId, ${item.priority})."
                            )
                        }
                    }
                } catch (e: SecurityException) {
                    if (api != null) {
                        runCatching {
                            api.reportNotificationDelivery(
                                notificationId = item.id,
                                status = "PERMISSION_DENIED",
                                detail = e.message ?: "SecurityException Android"
                            )
                        }
                    }
                } catch (e: Exception) {
                    if (api != null) {
                        runCatching {
                            api.reportNotificationDelivery(
                                notificationId = item.id,
                                status = "ERROR",
                                detail = e.message ?: "Erreur publication Android"
                            )
                        }
                    }
                }
            }

            if (shown >= 2 || eligible.size > MAX_INDIVIDUAL_NOTIFS) {
                val summaryIntent = Intent(context, MainActivity::class.java).apply {
                    flags = Intent.FLAG_ACTIVITY_SINGLE_TOP or Intent.FLAG_ACTIVITY_CLEAR_TOP
                    putExtra(NotificationScheduler.EXTRA_LINKED_MODULE, "notifications")
                }
                val summaryPending = PendingIntent.getActivity(
                    context,
                    SUMMARY_NOTIF_ID,
                    summaryIntent,
                    PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
                )
                val summaryNotif = NotificationCompat.Builder(context, NotificationScheduler.CHANNEL_DEADLINES)
                    .setSmallIcon(R.drawable.ic_stat_revetement)
                    .setColor(0xFFA21F56.toInt())
                    .setContentTitle("REVÊTEMENT — Alertes actives")
                    .setContentText("${eligible.size} nouvelle(s) alerte(s) à consulter")
                    .setSilent(silent)
                    .setGroup(GROUP_KEY)
                    .setGroupSummary(true)
                    .setAutoCancel(true)
                    .setContentIntent(summaryPending)
                    .build()
                mgr.notify(SUMMARY_NOTIF_ID, summaryNotif)
            }

            saveNotifiedIds(cache, notifiedSet)
        }

        private fun priorityRank(priority: String): Int = when (priority.uppercase()) {
            "URGENT" -> 4
            "HIGH" -> 3
            "MEDIUM" -> 2
            else -> 1
        }

        private fun parseIsoMillis(iso: String): Long? = runCatching {
            val clean = iso.replace("Z", "+0000")
            val pattern = if (clean.contains(".")) "yyyy-MM-dd'T'HH:mm:ss.SSSZ" else "yyyy-MM-dd'T'HH:mm:ssZ"
            java.text.SimpleDateFormat(pattern, java.util.Locale.US).parse(clean)?.time
        }.getOrNull()

        private fun saveNotifiedIds(
            prefs: android.content.SharedPreferences,
            ids: Set<String>
        ) {
            val trimmed = if (ids.size > 300) ids.toList().takeLast(300).toSet() else ids
            prefs.edit().putStringSet(KEY_NOTIFIED_IDS, trimmed).apply()
        }
    }
}

/**
 * Offline-capable WorkManager worker (NetworkType.NOT_REQUIRED) that evaluates cached
 * due dates locally so critical alerts fire even without internet or server access.
 */
class LocalReminderWorker(
    appContext: Context,
    params: WorkerParameters
) : CoroutineWorker(appContext, params) {

    override suspend fun doWork(): Result {
        val localAlerts = LocalSnapshotStore.shared(applicationContext).evaluateLocalDueAlerts()
        if (localAlerts.isNotEmpty()) {
            ReminderWorker.dispatchOsNotifications(
                context = applicationContext,
                api = null,
                allItems = localAlerts,
                prefs = null
            )
        }
        return Result.success()
    }
}

