package dz.revetement.companion.notify

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent

/**
 * Re-registers WorkManager background monitoring after device reboot or app update.
 * Note: Android still suppresses background execution if the user explicitly force-stops the app.
 */
class BootReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent?) {
        val action = intent?.action ?: return
        if (action == Intent.ACTION_BOOT_COMPLETED || action == Intent.ACTION_MY_PACKAGE_REPLACED) {
            NotificationScheduler.ensureScheduled(context.applicationContext)
        }
    }
}
