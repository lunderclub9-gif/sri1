package dz.revetement.companion.data

import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import okhttp3.HttpUrl.Companion.toHttpUrlOrNull
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import org.json.JSONArray
import org.json.JSONObject
import java.net.ConnectException
import java.net.SocketTimeoutException
import java.net.UnknownHostException
import java.util.concurrent.TimeUnit
import javax.net.ssl.SSLException

data class HealthResult(val ok: Boolean, val mode: String = "", val error: String? = null)
data class AuthResult(val token: String, val fullName: String, val role: String)

data class ProjectSummaryDto(
    val id: String,
    val reference: String,
    val name: String,
    val customerName: String,
    val status: String,
    val progressPercent: Int,
    val surfaceM2: Double,
    val dueDate: String,
    val siteAddress: String
)

data class ProjectPhaseDto(
    val id: String,
    val title: String,
    val sequenceOrder: Int,
    val progressPercent: Int,
    val status: String
)

data class ProjectWorkLogDto(
    val id: String,
    val authorName: String,
    val logDate: String,
    val summary: String,
    val hoursWorked: Double
)

data class ProjectDetailDto(
    val summary: ProjectSummaryDto,
    val substrate: String,
    val managerName: String,
    val notes: String,
    val phases: List<ProjectPhaseDto>,
    val workLogs: List<ProjectWorkLogDto>
)

data class TaskItemDto(
    val id: String,
    val title: String,
    val description: String,
    val projectName: String?,
    val assigneeName: String,
    val priority: String,
    val status: String,
    val dueDate: String,
    val blockerReason: String?
)

data class NotificationItemDto(
    val id: String,
    val title: String,
    val summary: String,
    val priority: String,
    val category: String = "GENERAL",
    val linkedModule: String = "notifications",
    val linkedId: String? = null,
    val dueDate: String? = null,
    val intervalDays: Int? = null,
    val isRead: Boolean,
    val snoozedUntil: String? = null,
    val completedAt: String? = null,
    val createdAt: String
)

data class NotificationPrefsDto(
    val desktopEnabled: Boolean = true,
    val mobileEnabled: Boolean = true,
    val soundEnabled: Boolean = true,
    val repeatOverdueEnabled: Boolean = true,
    val minPriority: String = "LOW",
    val quietHoursEnabled: Boolean = false,
    val quietStartHour: Int = 22,
    val quietEndHour: Int = 7,
    val categories: Map<String, Boolean> = mapOf(
        "URGENT" to true,
        "DEADLINE" to true,
        "STOCK" to true,
        "FINANCE" to true,
        "HR" to true,
        "GENERAL" to true
    )
)

data class NoteItemDto(
    val id: String,
    val title: String,
    val body: String,
    val visibility: String,
    val authorId: String,
    val authorName: String,
    val linkedLabel: String?,
    val updatedAt: String
)

sealed interface SessionCheckResult {
    data class Valid(val fullName: String, val role: String) : SessionCheckResult
    data object Unauthorized : SessionCheckResult
    data class NetworkError(val message: String) : SessionCheckResult
}

sealed interface AuthStatusResult {
    data class Ready(
        val setupRequired: Boolean,
        val authenticated: Boolean,
        val sessionExpired: Boolean,
        val fullName: String = "",
        val role: String = ""
    ) : AuthStatusResult
    data class NetworkError(val message: String) : AuthStatusResult
}

class ApiClient(private val sessionStore: SessionStore) {
    private val jsonMedia = "application/json; charset=utf-8".toMediaType()
    private val client = OkHttpClient.Builder()
        // Non-interactive API clients must explicitly bypass the free zrok interstitial.
        // The policy adds this header only for *.zrok.io hosts; normal company domains are unchanged.
        .addInterceptor { chain ->
            chain.proceed(ZrokRequestPolicy.addInterstitialBypass(chain.request()))
        }
        .connectTimeout(10, TimeUnit.SECONDS)
        .readTimeout(25, TimeUnit.SECONDS)
        .writeTimeout(25, TimeUnit.SECONDS)
        .retryOnConnectionFailure(true)
        .build()

    private fun baseUrl(): String = sessionStore.serverUrl.trim().trimEnd('/')

    private fun isLocalLoopbackHost(host: String): Boolean {
        val h = host.lowercase()
        return h == "localhost" || h == "127.0.0.1" || h == "10.0.2.2"
    }

    private fun describeNetworkError(e: Exception): String = when (e) {
        is SSLException -> "Connexion sécurisée impossible pour le moment. Réessayez plus tard."
        is UnknownHostException -> "Connexion au service indisponible. Vérifiez votre connexion Internet et réessayez."
        is SocketTimeoutException -> "Le service met trop de temps à répondre. Vérifiez votre connexion et réessayez."
        is ConnectException -> "Impossible de contacter le service pour le moment."
        else -> "Connexion au service indisponible. Vérifiez votre connexion Internet et réessayez."
    }

    suspend fun probeHealth(candidateUrl: String): HealthResult = withContext(Dispatchers.IO) {
        val url = candidateUrl.trim().trimEnd('/')
        val parsed = url.toHttpUrlOrNull()
            ?: return@withContext HealthResult(false, error = "Adresse invalide (utilisez https://domaine.exemple).")

        if (parsed.scheme == "http" && !isLocalLoopbackHost(parsed.host)) {
            return@withContext HealthResult(
                false,
                error = "Par sécurité, utilisez https:// pour vous connecter au serveur distant."
            )
        }
        try {
            val req = Request.Builder().url("$url/api/health").get().build()
            client.newCall(req).execute().use { res ->
                if (!res.isSuccessful) return@withContext HealthResult(false, error = "Réponse serveur HTTP ${res.code}")
                val body = JSONObject(res.body?.string().orEmpty())
                val ok = body.optString("service") == "revetement-erp" && body.optString("status") == "ok"
                if (ok) HealthResult(true, mode = body.optString("databaseMode", body.optString("mode", "production")))
                else HealthResult(false, error = "Ce serveur ne correspond pas à REVÊTEMENT ERP.")
            }
        } catch (e: Exception) {
            HealthResult(false, error = describeNetworkError(e))
        }
    }

    suspend fun verifySession(): SessionCheckResult = withContext(Dispatchers.IO) {
        val token = sessionStore.sessionToken
        if (token.isBlank()) return@withContext SessionCheckResult.Unauthorized
        try {
            val req = Request.Builder()
                .url("${baseUrl()}/api/auth/me")
                .header("Authorization", "Bearer $token")
                .get()
                .build()
            client.newCall(req).execute().use { res ->
                if (res.code == 401) {
                    sessionStore.clearSession()
                    return@withContext SessionCheckResult.Unauthorized
                }
                if (!res.isSuccessful) {
                    return@withContext SessionCheckResult.NetworkError("Erreur serveur HTTP ${res.code}")
                }
                val body = JSONObject(res.body?.string().orEmpty().ifBlank { "{}" })
                val user = body.optJSONObject("user")
                val name = user?.optString("fullName").orEmpty().ifBlank { sessionStore.userName }
                val role = user?.optString("role").orEmpty().ifBlank { sessionStore.userRole }
                sessionStore.userName = name
                sessionStore.userRole = role
                SessionCheckResult.Valid(fullName = name, role = role)
            }
        } catch (e: Exception) {
            SessionCheckResult.NetworkError(describeNetworkError(e))
        }
    }

    suspend fun fetchAuthStatus(): AuthStatusResult = withContext(Dispatchers.IO) {
        val token = sessionStore.sessionToken
        val builder = Request.Builder()
            .url("${baseUrl()}/api/auth/status")
            .get()
        if (token.isNotBlank()) {
            builder.header("Authorization", "Bearer $token")
        }
        try {
            client.newCall(builder.build()).execute().use { res ->
                if (!res.isSuccessful) {
                    return@withContext AuthStatusResult.NetworkError("Impossible de contacter le service pour le moment.")
                }
                val body = JSONObject(res.body?.string().orEmpty().ifBlank { "{}" })
                val setupRequired = body.optBoolean("setupRequired", false)
                val authenticated = body.optBoolean("authenticated", false)
                val sessionExpired = body.optBoolean("sessionExpired", false)
                val user = body.optJSONObject("user")
                if (authenticated && user != null) {
                    val name = user.optString("fullName").ifBlank { sessionStore.userName }
                    val role = user.optString("role").ifBlank { sessionStore.userRole }
                    sessionStore.userName = name
                    sessionStore.userRole = role
                    return@withContext AuthStatusResult.Ready(
                        setupRequired = false,
                        authenticated = true,
                        sessionExpired = false,
                        fullName = name,
                        role = role
                    )
                }
                val hadToken = token.isNotBlank()
                if (hadToken) {
                    sessionStore.clearSession()
                }
                AuthStatusResult.Ready(
                    setupRequired = setupRequired,
                    authenticated = false,
                    sessionExpired = sessionExpired || hadToken
                )
            }
        } catch (e: Exception) {
            AuthStatusResult.NetworkError(describeNetworkError(e))
        }
    }

    suspend fun setupOwner(
        fullName: String,
        email: String,
        password: String,
        deviceName: String,
        username: String = ""
    ): AuthResult = withContext(Dispatchers.IO) {
        val payload = JSONObject()
            .put("fullName", fullName.trim())
            .put("email", email.trim())
            .put("password", password)
            .put("deviceName", deviceName)
            .put("platform", "ANDROID_COMPANION")
        if (username.isNotBlank()) {
            payload.put("username", username.trim().lowercase())
        }

        val req = Request.Builder()
            .url("${baseUrl()}/api/auth/setup")
            .post(payload.toString().toRequestBody(jsonMedia))
            .build()

        try {
            client.newCall(req).execute().use { res ->
                val raw = res.body?.string().orEmpty()
                val body = runCatching { JSONObject(raw.ifBlank { "{}" }) }.getOrDefault(JSONObject())
                if (!res.isSuccessful) {
                    throw IllegalStateException(
                        body.optString("error", "Impossible d’activer le compte Propriétaire pour le moment.")
                    )
                }
                val user = body.getJSONObject("user")
                val result = AuthResult(
                    token = body.getString("token"),
                    fullName = user.getString("fullName"),
                    role = user.getString("role")
                )
                sessionStore.sessionToken = result.token
                sessionStore.userName = result.fullName
                sessionStore.userRole = result.role
                result
            }
        } catch (e: IllegalStateException) {
            throw e
        } catch (e: Exception) {
            throw IllegalStateException(describeNetworkError(e))
        }
    }

    suspend fun requestAccount(
        fullName: String,
        username: String,
        email: String,
        password: String
    ): String = withContext(Dispatchers.IO) {
        val payload = JSONObject()
            .put("fullName", fullName.trim())
            .put("username", username.trim().lowercase())
            .put("email", email.trim().lowercase())
            .put("password", password)

        val req = Request.Builder()
            .url("${baseUrl()}/api/auth/request-account")
            .post(payload.toString().toRequestBody(jsonMedia))
            .build()

        try {
            client.newCall(req).execute().use { res ->
                val raw = res.body?.string().orEmpty()
                val body = runCatching { JSONObject(raw.ifBlank { "{}" }) }.getOrDefault(JSONObject())
                if (!res.isSuccessful) {
                    throw IllegalStateException(
                        body.optString("error", "Impossible de créer le compte pour le moment.")
                    )
                }
                body.optString(
                    "message",
                    "Demande enregistrée avec succès. Votre compte sera activé dès sa validation par l’administrateur."
                )
            }
        } catch (e: IllegalStateException) {
            throw e
        } catch (e: Exception) {
            throw IllegalStateException(describeNetworkError(e))
        }
    }

    suspend fun requestPasswordRecovery(identifier: String): String = withContext(Dispatchers.IO) {
        val trimmed = identifier.trim()
        val payload = JSONObject()
            .put("identifier", trimmed)
            .put("email", trimmed)

        val req = Request.Builder()
            .url("${baseUrl()}/api/auth/recover")
            .post(payload.toString().toRequestBody(jsonMedia))
            .build()

        try {
            client.newCall(req).execute().use { res ->
                val raw = res.body?.string().orEmpty()
                val body = runCatching { JSONObject(raw.ifBlank { "{}" }) }.getOrDefault(JSONObject())
                if (!res.isSuccessful) {
                    throw IllegalStateException(
                        body.optString("error", "Impossible de traiter votre demande pour le moment.")
                    )
                }
                body.optString(
                    "message",
                    "Aucun e-mail automatique n’est envoyé depuis ce serveur. Contactez votre administrateur pour réinitialiser votre mot de passe."
                )
            }
        } catch (e: IllegalStateException) {
            throw e
        } catch (e: Exception) {
            throw IllegalStateException(describeNetworkError(e))
        }
    }

    suspend fun changePassword(currentPassword: String, newPassword: String) {
        val payload = JSONObject()
            .put("currentPassword", currentPassword)
            .put("newPassword", newPassword)
            .toString()
        sendJson("POST", "/api/auth/change-password", payload)
    }

    suspend fun login(identifier: String, password: String, deviceName: String): AuthResult = withContext(Dispatchers.IO) {
        val trimmed = identifier.trim()
        val payload = JSONObject()
            .put("identifier", trimmed)
            .put("email", trimmed)
            .put("password", password)
            .put("deviceName", deviceName)
            .put("platform", "ANDROID_COMPANION")

        val req = Request.Builder()
            .url("${baseUrl()}/api/auth/login")
            .post(payload.toString().toRequestBody(jsonMedia))
            .build()

        try {
            client.newCall(req).execute().use { res ->
                val raw = res.body?.string().orEmpty()
                val body = runCatching { JSONObject(raw.ifBlank { "{}" }) }.getOrDefault(JSONObject())
                if (!res.isSuccessful) {
                    throw IllegalStateException(body.optString("error", "Identifiant ou mot de passe incorrect."))
                }
                val user = body.getJSONObject("user")
                val result = AuthResult(
                    token = body.getString("token"),
                    fullName = user.getString("fullName"),
                    role = user.getString("role")
                )
                sessionStore.sessionToken = result.token
                sessionStore.userName = result.fullName
                sessionStore.userRole = result.role
                result
            }
        } catch (e: IllegalStateException) {
            throw e
        } catch (e: Exception) {
            throw IllegalStateException(describeNetworkError(e))
        }
    }

    suspend fun logout() = withContext(Dispatchers.IO) {
        try {
            val req = Request.Builder()
                .url("${baseUrl()}/api/auth/logout")
                .header("Authorization", "Bearer ${sessionStore.sessionToken}")
                .post("{}".toRequestBody(jsonMedia))
                .build()
            client.newCall(req).execute().close()
        } catch (_: Exception) {
            // Still clear local encrypted session cleanly
        } finally {
            sessionStore.clearSession()
        }
    }

    suspend fun getJson(path: String): String = withContext(Dispatchers.IO) {
        val req = Request.Builder()
            .url("${baseUrl()}$path")
            .header("Authorization", "Bearer ${sessionStore.sessionToken}")
            .get()
            .build()
        try {
            client.newCall(req).execute().use { res ->
                val raw = res.body?.string().orEmpty()
                if (res.code == 401) {
                    sessionStore.clearSession()
                    throw IllegalStateException("Session expirée. Veuillez vous reconnecter.")
                }
                if (!res.isSuccessful) {
                    val msg = runCatching { JSONObject(raw).optString("error") }.getOrDefault("")
                    throw IllegalStateException(msg.ifBlank { "Erreur serveur HTTP ${res.code}" })
                }
                raw
            }
        } catch (e: IllegalStateException) {
            throw e
        } catch (e: Exception) {
            throw IllegalStateException(describeNetworkError(e))
        }
    }

    internal suspend fun sendJson(method: String, path: String, jsonBody: String, idempotencyKey: String? = null): String =
        withContext(Dispatchers.IO) {
            val builder = Request.Builder()
                .url("${baseUrl()}$path")
                .header("Authorization", "Bearer ${sessionStore.sessionToken}")
            if (!idempotencyKey.isNullOrBlank()) {
                builder.header("Idempotency-Key", idempotencyKey)
            }
            val body = jsonBody.toRequestBody(jsonMedia)
            val req = when (method) {
                "PATCH" -> builder.patch(body).build()
                "PUT" -> builder.put(body).build()
                "DELETE" -> builder.delete().build()
                else -> builder.post(body).build()
            }
            try {
                client.newCall(req).execute().use { res ->
                    val raw = res.body?.string().orEmpty()
                    if (res.code == 401) {
                        sessionStore.clearSession()
                        throw IllegalStateException("Session expirée. Veuillez vous reconnecter.")
                    }
                    if (!res.isSuccessful) {
                        val msg = runCatching { JSONObject(raw).optString("error") }.getOrDefault("")
                        throw IllegalStateException(msg.ifBlank { "Erreur serveur HTTP ${res.code}" })
                    }
                    raw
                }
            } catch (e: IllegalStateException) {
                throw e
            } catch (e: Exception) {
                throw IllegalStateException(describeNetworkError(e))
            }
        }

    suspend fun postWithIdempotency(path: String, jsonBody: String, idempotencyKey: String): Boolean =
        sendWithIdempotencyResult("POST", path, jsonBody, idempotencyKey).ok

    suspend fun postWithIdempotencyResult(path: String, jsonBody: String, idempotencyKey: String): SendAttemptResult =
        sendWithIdempotencyResult("POST", path, jsonBody, idempotencyKey)

    suspend fun sendWithIdempotencyResult(
        method: String,
        path: String,
        jsonBody: String,
        idempotencyKey: String
    ): SendAttemptResult = withContext(Dispatchers.IO) {
        val body = jsonBody.toRequestBody(jsonMedia)
        val builder = Request.Builder()
            .url("${baseUrl()}$path")
            .header("Authorization", "Bearer ${sessionStore.sessionToken}")
            .header("Idempotency-Key", idempotencyKey)
        val req = when (method.uppercase()) {
            "PATCH" -> builder.patch(body).build()
            "PUT" -> builder.put(body).build()
            else -> builder.post(body).build()
        }
        try {
            client.newCall(req).execute().use { res ->
                val raw = res.body?.string().orEmpty()
                if (res.code == 401) {
                    sessionStore.clearSession()
                    return@use SendAttemptResult(ok = false, error = "Session expirée. Reconnectez-vous.")
                }
                if (res.code == 409) {
                    val msg = runCatching { JSONObject(raw).optString("error") }.getOrDefault("")
                    return@use SendAttemptResult(
                        ok = false,
                        conflict = true,
                        error = msg.ifBlank { "Conflit détecté par le serveur (HTTP 409)." }
                    )
                }
                if (!res.isSuccessful) {
                    val msg = runCatching { JSONObject(raw).optString("error") }.getOrDefault("")
                    return@use SendAttemptResult(
                        ok = false,
                        error = msg.ifBlank { "Erreur serveur HTTP ${res.code}" }
                    )
                }
                SendAttemptResult(ok = true)
            }
        } catch (e: Exception) {
            SendAttemptResult(ok = false, error = describeNetworkError(e))
        }
    }

    suspend fun pullSyncSnapshot(sinceIso: String? = null): String? = runCatching {
        val query = if (!sinceIso.isNullOrBlank()) "?since=${java.net.URLEncoder.encode(sinceIso, "UTF-8")}" else ""
        getJson("/api/sync/pull$query")
    }.getOrNull()

    suspend fun fetchProjects(): List<ProjectSummaryDto> {
        val raw = getJson("/api/projects")
        val arr = JSONArray(raw)
        return buildList {
            for (i in 0 until arr.length()) {
                val obj = arr.getJSONObject(i)
                add(
                    ProjectSummaryDto(
                        id = obj.optString("id"),
                        reference = obj.optString("reference"),
                        name = obj.optString("name"),
                        customerName = obj.optString("customerName"),
                        status = obj.optString("status"),
                        progressPercent = obj.optInt("progressPercent", 0),
                        surfaceM2 = obj.optDouble("surfaceM2", 0.0),
                        dueDate = obj.optString("dueDate"),
                        siteAddress = obj.optString("siteAddress")
                    )
                )
            }
        }
    }

    suspend fun fetchProjectDetail(projectId: String): ProjectDetailDto {
        val raw = getJson("/api/projects/$projectId")
        val obj = JSONObject(raw)
        val phasesArr = obj.optJSONArray("phases") ?: JSONArray()
        val logsArr = obj.optJSONArray("workLogs") ?: JSONArray()
        val phases = buildList {
            for (i in 0 until phasesArr.length()) {
                val p = phasesArr.getJSONObject(i)
                add(
                    ProjectPhaseDto(
                        id = p.optString("id"),
                        title = p.optString("title"),
                        sequenceOrder = p.optInt("sequenceOrder", i + 1),
                        progressPercent = p.optInt("progressPercent", 0),
                        status = p.optString("status")
                    )
                )
            }
        }
        val logs = buildList {
            for (i in 0 until logsArr.length()) {
                val w = logsArr.getJSONObject(i)
                add(
                    ProjectWorkLogDto(
                        id = w.optString("id"),
                        authorName = w.optString("authorName"),
                        logDate = w.optString("logDate"),
                        summary = w.optString("summary"),
                        hoursWorked = w.optDouble("hoursWorked", 0.0)
                    )
                )
            }
        }
        return ProjectDetailDto(
            summary = ProjectSummaryDto(
                id = obj.optString("id"),
                reference = obj.optString("reference"),
                name = obj.optString("name"),
                customerName = obj.optString("customerName"),
                status = obj.optString("status"),
                progressPercent = obj.optInt("progressPercent", 0),
                surfaceM2 = obj.optDouble("surfaceM2", 0.0),
                dueDate = obj.optString("dueDate"),
                siteAddress = obj.optString("siteAddress")
            ),
            substrate = obj.optString("substrate"),
            managerName = obj.optString("managerName"),
            notes = obj.optString("notes"),
            phases = phases,
            workLogs = logs
        )
    }

    suspend fun updateProjectPhase(projectId: String, phaseId: String, progressPercent: Int) {
        val payload = JSONObject().put("progressPercent", progressPercent.coerceIn(0, 100)).toString()
        sendJson("PATCH", "/api/projects/$projectId/phases/$phaseId", payload)
    }

    suspend fun addWorkLog(projectId: String, summary: String, hoursWorked: Double, logDate: String) {
        val payload = JSONObject()
            .put("summary", summary.trim())
            .put("hoursWorked", hoursWorked.coerceAtLeast(0.0))
            .put("logDate", logDate)
            .toString()
        sendJson("POST", "/api/projects/$projectId/work-logs", payload)
    }

    suspend fun uploadPhotoDocument(
        title: String,
        fileName: String,
        mimeType: String,
        contentBase64: String,
        projectId: String,
        projectLabel: String,
        clientDocumentId: String? = null
    ) {
        val payload = JSONObject()
            .put("title", title.trim().ifBlank { "Photo chantier" })
            .put("category", "SITE_PHOTO")
            .put("fileName", fileName)
            .put("mimeType", mimeType)
            .put("contentBase64", contentBase64)
            .put("linkedType", "PROJECT")
            .put("linkedId", projectId)
            .put("linkedLabel", projectLabel)
            .put("accessLevel", "COMPANY")
        if (!clientDocumentId.isNullOrBlank()) {
            payload.put("clientDocumentId", clientDocumentId)
        }
        sendJson("POST", "/api/documents", payload.toString())
    }

    suspend fun fetchTasks(): List<TaskItemDto> {
        val raw = getJson("/api/tasks")
        val arr = JSONArray(raw)
        return buildList {
            for (i in 0 until arr.length()) {
                val obj = arr.getJSONObject(i)
                add(
                    TaskItemDto(
                        id = obj.optString("id"),
                        title = obj.optString("title"),
                        description = obj.optString("description"),
                        projectName = obj.optString("projectName").ifBlank { null },
                        assigneeName = obj.optString("assigneeName"),
                        priority = obj.optString("priority", "MEDIUM"),
                        status = obj.optString("status", "TODO"),
                        dueDate = obj.optString("dueDate"),
                        blockerReason = obj.optString("blockerReason").ifBlank { null }
                    )
                )
            }
        }
    }

    suspend fun updateTaskStatus(taskId: String, status: String, blockerReason: String? = null) {
        val payload = JSONObject().put("status", status)
        if (!blockerReason.isNullOrBlank()) {
            payload.put("blockerReason", blockerReason.trim())
        }
        sendJson("PATCH", "/api/tasks/$taskId", payload.toString())
    }

    suspend fun fetchNotifications(): List<NotificationItemDto> {
        val raw = getJson("/api/notifications")
        val arr = JSONArray(raw)
        return buildList {
            for (i in 0 until arr.length()) {
                val obj = arr.getJSONObject(i)
                add(
                    NotificationItemDto(
                        id = obj.optString("id"),
                        title = obj.optString("title"),
                        summary = obj.optString("summary"),
                        priority = obj.optString("priority", "MEDIUM"),
                        category = obj.optString("category", "GENERAL").ifBlank { "GENERAL" },
                        linkedModule = obj.optString("linkedModule", "notifications").ifBlank { "notifications" },
                        linkedId = obj.optString("linkedId").ifBlank { null },
                        dueDate = obj.optString("dueDate").ifBlank { null },
                        intervalDays = if (obj.has("intervalDays") && !obj.isNull("intervalDays")) obj.optInt("intervalDays") else null,
                        isRead = obj.optBoolean("isRead", true),
                        snoozedUntil = obj.optString("snoozedUntil").ifBlank { null },
                        completedAt = obj.optString("completedAt").ifBlank { null },
                        createdAt = obj.optString("createdAt")
                    )
                )
            }
        }
    }

    suspend fun fetchNotificationPreferences(): NotificationPrefsDto {
        val raw = getJson("/api/notifications/preferences")
        val obj = JSONObject(raw)
        val catsObj = obj.optJSONObject("categories")
        val cats = mutableMapOf<String, Boolean>()
        listOf("URGENT", "DEADLINE", "STOCK", "FINANCE", "HR", "GENERAL").forEach { key ->
            cats[key] = catsObj?.optBoolean(key, true) ?: true
        }
        return NotificationPrefsDto(
            desktopEnabled = obj.optBoolean("desktopEnabled", true),
            mobileEnabled = obj.optBoolean("mobileEnabled", true),
            soundEnabled = obj.optBoolean("soundEnabled", true),
            repeatOverdueEnabled = obj.optBoolean("repeatOverdueEnabled", true),
            minPriority = obj.optString("minPriority", "LOW"),
            quietHoursEnabled = obj.optBoolean("quietHoursEnabled", false),
            quietStartHour = obj.optInt("quietStartHour", 22),
            quietEndHour = obj.optInt("quietEndHour", 7),
            categories = cats
        )
    }

    suspend fun saveNotificationPreferences(prefs: NotificationPrefsDto) {
        val catsJson = JSONObject()
        prefs.categories.forEach { (k, v) -> catsJson.put(k, v) }
        val payload = JSONObject()
            .put("desktopEnabled", prefs.desktopEnabled)
            .put("mobileEnabled", prefs.mobileEnabled)
            .put("soundEnabled", prefs.soundEnabled)
            .put("repeatOverdueEnabled", prefs.repeatOverdueEnabled)
            .put("minPriority", prefs.minPriority)
            .put("quietHoursEnabled", prefs.quietHoursEnabled)
            .put("quietStartHour", prefs.quietStartHour)
            .put("quietEndHour", prefs.quietEndHour)
            .put("categories", catsJson)
        sendJson("PUT", "/api/notifications/preferences", payload.toString())
    }

    suspend fun runMonitoringChecks(): Pair<Int, Int> {
        val raw = sendJson("POST", "/api/notifications/run-checks", "{}")
        val obj = JSONObject(raw)
        return obj.optInt("created", 0) to obj.optInt("scanned", 0)
    }

    suspend fun reportNotificationDelivery(
        notificationId: String,
        status: String,
        detail: String
    ) {
        val payload = JSONObject()
            .put("notificationId", notificationId)
            .put("channel", "ANDROID_PUSH")
            .put("status", status)
            .put("detail", detail.take(220))
        sendJson("POST", "/api/notifications/deliveries", payload.toString())
    }

    suspend fun markNotificationRead(id: String) {
        sendJson("PATCH", "/api/notifications/$id", JSONObject().put("isRead", true).toString())
    }

    suspend fun markAllNotificationsRead() {
        sendJson("POST", "/api/notifications/mark-all-read", "{}")
    }

    suspend fun fetchTasksSummary(): List<String> =
        fetchTasks().map { "[${it.status}] ${it.title}" }

    suspend fun fetchNotes(): List<NoteItemDto> {
        val raw = getJson("/api/notes")
        val arr = JSONArray(raw)
        return buildList {
            for (i in 0 until arr.length()) {
                val obj = arr.getJSONObject(i)
                add(
                    NoteItemDto(
                        id = obj.optString("id"),
                        title = obj.optString("title"),
                        body = obj.optString("body"),
                        visibility = obj.optString("visibility", "SHARED"),
                        authorId = obj.optString("authorId"),
                        authorName = obj.optString("authorName"),
                        linkedLabel = obj.optString("linkedLabel").ifBlank { null },
                        updatedAt = obj.optString("updatedAt")
                    )
                )
            }
        }
    }

    suspend fun deleteNote(noteId: String) {
        sendJson("DELETE", "/api/notes/$noteId", "{}")
    }

    suspend fun fetchNotesSummary(): List<String> =
        fetchNotes().map { "${it.title} — ${it.body}" }

    suspend fun fetchUnreadNotificationsCount(): Int =
        fetchNotifications().count { !it.isRead }
}
