package dz.revetement.companion.notify

import android.Manifest
import android.app.NotificationChannel
import android.app.NotificationManager
import android.content.Context
import android.content.pm.PackageManager
import android.os.Build
import androidx.core.app.NotificationManagerCompat
import androidx.core.content.ContextCompat
import androidx.work.Constraints
import androidx.work.ExistingPeriodicWorkPolicy
import androidx.work.ExistingWorkPolicy
import androidx.work.NetworkType
import androidx.work.OneTimeWorkRequestBuilder
import androidx.work.PeriodicWorkRequestBuilder
import androidx.work.WorkManager
import java.util.concurrent.TimeUnit

object NotificationScheduler {
    const val WORK_NAME = "revetement_reminders_poll"
    const val OFFLINE_WORK_NAME = "revetement_offline_reminders_check"
    const val CATCH_UP_WORK_NAME = "revetement_reminders_catchup"

    const val CHANNEL_URGENT = "rvt_urgent"
    const val CHANNEL_DEADLINES = "rvt_deadlines"
    const val CHANNEL_STOCK = "rvt_stock"
    const val CHANNEL_FINANCE = "rvt_finance"
    const val CHANNEL_GENERAL = "rvt_general"

    const val EXTRA_LINKED_MODULE = "extra_linked_module"
    const val EXTRA_LINKED_ID = "extra_linked_id"
    const val EXTRA_NOTIFICATION_ID = "extra_notification_id"

    fun ensureChannels(context: Context) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return
        val mgr = context.getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
        val channels = listOf(
            NotificationChannel(
                CHANNEL_URGENT,
                "Alertes urgentes & expirées",
                NotificationManager.IMPORTANCE_HIGH
            ).apply {
                description = "Contrats expirés, assurances échues, ruptures de stock et factures en retard."
            },
            NotificationChannel(
                CHANNEL_DEADLINES,
                "Échéances & rappels métier",
                NotificationManager.IMPORTANCE_DEFAULT
            ).apply {
                description = "Rappels programmés J-30, J-15, J-7, J-3 et Jour J (maintenance, documents, chantiers, agenda)."
            },
            NotificationChannel(
                CHANNEL_STOCK,
                "Stock & ruptures",
                NotificationManager.IMPORTANCE_HIGH
            ).apply {
                description = "Seuils minimums atteints et ruptures de matériaux."
            },
            NotificationChannel(
                CHANNEL_FINANCE,
                "Finance & paiements",
                NotificationManager.IMPORTANCE_HIGH
            ).apply {
                description = "Factures impayées et échéances de règlement clients."
            },
            NotificationChannel(
                CHANNEL_GENERAL,
                "Informations générales",
                NotificationManager.IMPORTANCE_LOW
            ).apply {
                description = "Validations, congés et notifications de suivi interne."
            }
        )
        channels.forEach { mgr.createNotificationChannel(it) }
    }

    fun channelFor(category: String, priority: String): String {
        if (priority.equals("URGENT", ignoreCase = true) || category.equals("URGENT", ignoreCase = true)) {
            return CHANNEL_URGENT
        }
        return when (category.uppercase()) {
            "STOCK" -> CHANNEL_STOCK
            "FINANCE" -> CHANNEL_FINANCE
            "DEADLINE" -> CHANNEL_DEADLINES
            else -> CHANNEL_GENERAL
        }
    }

    fun hasSystemPermission(context: Context): Boolean {
        if (!NotificationManagerCompat.from(context).areNotificationsEnabled()) {
            return false
        }
        return if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            ContextCompat.checkSelfPermission(
                context,
                Manifest.permission.POST_NOTIFICATIONS
            ) == PackageManager.PERMISSION_GRANTED
        } else {
            true
        }
    }

    fun enqueueCatchUp(context: Context) {
        val onlineConstraints = Constraints.Builder()
            .setRequiredNetworkType(NetworkType.CONNECTED)
            .build()
        val request = OneTimeWorkRequestBuilder<ReminderWorker>()
            .setConstraints(onlineConstraints)
            .build()
        WorkManager.getInstance(context).enqueueUniqueWork(
            CATCH_UP_WORK_NAME,
            ExistingWorkPolicy.KEEP,
            request
        )
    }

    fun ensureScheduled(context: Context) {
        ensureChannels(context)
        val onlineConstraints = Constraints.Builder()
            .setRequiredNetworkType(NetworkType.CONNECTED)
            .build()
        val offlineConstraints = Constraints.Builder()
            .setRequiredNetworkType(NetworkType.NOT_REQUIRED)
            .build()
        // 15 minutes is the minimum periodic interval allowed by Android WorkManager.
        val onlineRequest = PeriodicWorkRequestBuilder<ReminderWorker>(15, TimeUnit.MINUTES)
            .setConstraints(onlineConstraints)
            .build()
        val offlineRequest = PeriodicWorkRequestBuilder<LocalReminderWorker>(15, TimeUnit.MINUTES)
            .setConstraints(offlineConstraints)
            .build()
        val wm = WorkManager.getInstance(context)
        wm.enqueueUniquePeriodicWork(
            WORK_NAME,
            ExistingPeriodicWorkPolicy.KEEP,
            onlineRequest
        )
        wm.enqueueUniquePeriodicWork(
            OFFLINE_WORK_NAME,
            ExistingPeriodicWorkPolicy.KEEP,
            offlineRequest
        )

        // Run a network catch-up as soon as the app opens or is restored after reboot.
        enqueueCatchUp(context)
    }
}

