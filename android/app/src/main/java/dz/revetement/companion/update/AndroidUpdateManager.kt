package dz.revetement.companion.update

import android.app.DownloadManager
import android.content.Context
import android.content.Intent
import android.content.pm.PackageInfo
import android.content.pm.PackageManager
import android.os.Build
import android.provider.Settings
import android.net.Uri
import android.os.Environment
import androidx.core.content.FileProvider
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import okhttp3.OkHttpClient
import okhttp3.Request
import org.json.JSONObject
import java.io.File
import java.util.concurrent.TimeUnit

data class AndroidUpdateInfo(
    val version: String,
    val downloadUrl: String,
    val releaseNotes: String
)

object AndroidUpdateManager {
    private const val RELEASE_API = "https://api.github.com/repos/lunderclub9-gif/revatemnt/releases/latest"
    private val client = OkHttpClient.Builder()
        .connectTimeout(12, TimeUnit.SECONDS)
        .readTimeout(20, TimeUnit.SECONDS)
        .callTimeout(30, TimeUnit.SECONDS)
        .build()

    suspend fun check(currentVersion: String): AndroidUpdateInfo? = withContext(Dispatchers.IO) {
        val request = Request.Builder()
            .url(RELEASE_API)
            .header("Accept", "application/vnd.github+json")
            .header("X-GitHub-Api-Version", "2022-11-28")
            .build()
        client.newCall(request).execute().use { response ->
            if (!response.isSuccessful) error("Vérification impossible (HTTP ${response.code}).")
            val body = response.body?.string() ?: error("Réponse de mise à jour vide.")
            val json = JSONObject(body)
            val latest = json.optString("tag_name").removePrefix("v")
            if (!isNewerVersion(latest, currentVersion)) return@withContext null
            val assets = json.optJSONArray("assets") ?: error("Aucun fichier de mise à jour publié.")
            var apkUrl: String? = null
            for (index in 0 until assets.length()) {
                val asset = assets.optJSONObject(index) ?: continue
                if (asset.optString("name") == "Revetement-Android-${latest}.apk") {
                    apkUrl = asset.optString("browser_download_url")
                    break
                }
            }
            val url = apkUrl ?: error("Le fichier Android de la version ${latest} est introuvable.")
            AndroidUpdateInfo(latest, url, json.optString("body").take(1200))
        }
    }

    fun downloadAndInstall(context: Context, update: AndroidUpdateInfo): Long {
        val request = DownloadManager.Request(Uri.parse(update.downloadUrl))
            .setTitle("REVÊTEMENT ${update.version}")
            .setDescription("Téléchargement de la mise à jour Android")
            .setNotificationVisibility(DownloadManager.Request.VISIBILITY_VISIBLE_NOTIFY_COMPLETED)
            .setAllowedOverMetered(true)
            .setAllowedOverRoaming(false)
            .setDestinationInExternalFilesDir(context, Environment.DIRECTORY_DOWNLOADS, "Revetement-Android-${update.version}.apk")
        val manager = context.getSystemService(Context.DOWNLOAD_SERVICE) as DownloadManager
        return manager.enqueue(request)
    }

    fun openDownloadedApk(context: Context, file: File) {
        require(file.isFile && file.length() > 1024 * 1024) { "Le fichier APK est absent ou incomplet." }
        verifyInstalledSigningCertificate(context, file)
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O && !context.packageManager.canRequestPackageInstalls()) {
            val settingsIntent = Intent(
                Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES,
                Uri.parse("package:${context.packageName}")
            ).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
            context.startActivity(settingsIntent)
            error("Autorisez REVÊTEMENT à installer les mises à jour, puis relancez l'installation.")
        }
        val uri = FileProvider.getUriForFile(context, "${context.packageName}.fileprovider", file)
        val intent = Intent(Intent.ACTION_VIEW).apply {
            setDataAndType(uri, "application/vnd.android.package-archive")
            addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION or Intent.FLAG_ACTIVITY_NEW_TASK)
        }
        context.startActivity(intent)
    }

    @Suppress("DEPRECATION")
    private fun verifyInstalledSigningCertificate(context: Context, apk: File) {
        val flags = PackageManager.GET_SIGNING_CERTIFICATES
        val installed = context.packageManager.getPackageInfo(context.packageName, flags)
        val candidate = context.packageManager.getPackageArchiveInfo(apk.absolutePath, flags)
            ?: error("Le fichier téléchargé n'est pas un APK Android valide.")
        val installedSigners = signerCertificates(installed)
        val candidateSigners = signerCertificates(candidate)
        require(installedSigners.isNotEmpty() && installedSigners == candidateSigners) {
            "Signature différente : cette mise à jour ne provient pas du certificat de l'application installée."
        }
    }

    @Suppress("DEPRECATION")
    private fun signerCertificates(info: PackageInfo): Set<String> {
        val signatures = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
            info.signingInfo?.apkContentsSigners
        } else {
            info.signatures
        } ?: return emptySet()
        return signatures.map { signature ->
            java.security.MessageDigest.getInstance("SHA-256")
                .digest(signature.toByteArray())
                .joinToString("") { byte -> "%02x".format(byte) }
        }.toSet()
    }

    internal fun isNewerVersion(candidate: String, current: String): Boolean {
        fun parts(value: String) = value.substringBefore("-").split(".").map { it.toIntOrNull() ?: 0 }
        val a = parts(candidate)
        val b = parts(current)
        for (index in 0 until maxOf(a.size, b.size)) {
            val left = a.getOrElse(index) { 0 }
            val right = b.getOrElse(index) { 0 }
            if (left != right) return left > right
        }
        return false
    }
}
