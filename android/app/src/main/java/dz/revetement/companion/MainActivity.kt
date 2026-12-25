package dz.revetement.companion

import android.content.Intent
import android.graphics.Color
import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.SystemBarStyle
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import androidx.compose.runtime.mutableStateOf
import dz.revetement.companion.data.ApiClient
import dz.revetement.companion.data.OfflineOutbox
import dz.revetement.companion.data.SessionStore
import dz.revetement.companion.notify.NotificationScheduler
import dz.revetement.companion.ui.RevetementCompanionApp

class MainActivity : ComponentActivity() {
    private val pendingDeepLinkModule = mutableStateOf<String?>(null)

    override fun onCreate(savedInstanceState: Bundle?) {
        enableEdgeToEdge(
            statusBarStyle = SystemBarStyle.dark(Color.TRANSPARENT),
            navigationBarStyle = SystemBarStyle.dark(Color.parseColor("#0E0B13"))
        )
        super.onCreate(savedInstanceState)

        val store = SessionStore(applicationContext)
        val api = ApiClient(store)
        val outbox = OfflineOutbox.shared(applicationContext)

        NotificationScheduler.ensureScheduled(applicationContext)
        extractDeepLink(intent)

        setContent {
            RevetementCompanionApp(
                store = store,
                api = api,
                outbox = outbox,
                pendingDeepLinkModule = pendingDeepLinkModule.value,
                onDeepLinkConsumed = { pendingDeepLinkModule.value = null }
            )
        }
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        setIntent(intent)
        extractDeepLink(intent)
    }

    private fun extractDeepLink(intent: Intent?) {
        val target = intent?.getStringExtra(NotificationScheduler.EXTRA_LINKED_MODULE)?.trim()
        if (!target.isNullOrBlank()) {
            pendingDeepLinkModule.value = target.lowercase()
            intent.removeExtra(NotificationScheduler.EXTRA_LINKED_MODULE)
        }
    }
}
