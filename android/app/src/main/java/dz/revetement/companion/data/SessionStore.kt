package dz.revetement.companion.data

import android.content.Context
import dz.revetement.companion.BuildConfig
import androidx.security.crypto.EncryptedSharedPreferences
import androidx.security.crypto.MasterKey

/**
 * Stores server address, session token, and user role securely using Android Keystore encryption.
 * Never persists passwords or server secrets on disk.
 */
class SessionStore(context: Context) {
    companion object {
        // Release builds receive their deployment URL through REVETEMENT_DEFAULT_SERVER_URL.
        // Local development builds keep the existing first-run server setup when it is blank.
        const val DEFAULT_SERVER_URL = BuildConfig.DEFAULT_SERVER_URL
    }
    private val masterKey = MasterKey.Builder(context)
        .setKeyScheme(MasterKey.KeyScheme.AES256_GCM)
        .build()

    private val prefs = EncryptedSharedPreferences.create(
        context,
        "revetement_secure_prefs",
        masterKey,
        EncryptedSharedPreferences.PrefKeyEncryptionScheme.AES256_SIV,
        EncryptedSharedPreferences.PrefValueEncryptionScheme.AES256_GCM
    )

    var serverUrl: String
        get() = prefs.getString("server_url", DEFAULT_SERVER_URL) ?: DEFAULT_SERVER_URL
        set(value) = prefs.edit().putString("server_url", value.trim().trimEnd('/')).apply()

    var sessionToken: String
        get() = prefs.getString("session_token", "") ?: ""
        set(value) = prefs.edit().putString("session_token", value).apply()

    var userName: String
        get() = prefs.getString("user_name", "") ?: ""
        set(value) = prefs.edit().putString("user_name", value).apply()

    var userRole: String
        get() = prefs.getString("user_role", "") ?: ""
        set(value) = prefs.edit().putString("user_role", value).apply()

    fun clearSession() {
        prefs.edit()
            .remove("session_token")
            .remove("user_name")
            .remove("user_role")
            .apply()
    }
}
