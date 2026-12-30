package dz.revetement.companion.ui

import android.Manifest
import android.app.DownloadManager
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.net.Uri
import android.os.Build
import android.util.Base64
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyRow
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.foundation.horizontalScroll
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.input.PasswordVisualTransformation
import androidx.compose.ui.text.input.VisualTransformation
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.core.content.ContextCompat
import androidx.core.content.FileProvider
import dz.revetement.companion.R
import dz.revetement.companion.data.*
import dz.revetement.companion.notify.NotificationScheduler
import dz.revetement.companion.update.AndroidUpdateInfo
import dz.revetement.companion.update.AndroidUpdateManager
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.delay
import kotlinx.coroutines.withContext
import org.json.JSONObject
import java.io.ByteArrayOutputStream
import java.io.File
import java.time.LocalDate
import java.time.format.DateTimeFormatter
import java.util.Locale

internal val RvtCanvas = Color(0xFF07060A)
internal val RvtNav = Color(0xFF0E0B13)
internal val RvtPanel = Color(0xFF15101B)
internal val RvtPanelElevated = Color(0xFF1F1727)
internal val RvtBorder = Color(0xFF362435)
internal val RvtAccent = Color(0xFFA21F56)
internal val RvtAccentBright = Color(0xFFBE2968)
internal val RvtAccentSoft = Color(0x36A21F56)
internal val RvtAccentText = Color(0xFFF3A2C4)
internal val RvtTextPrimary = Color(0xFFF8F2F5)
internal val RvtTextSecondary = Color(0xFFB7A5B1)
internal val RvtGold = Color(0xFFD9B87E)
internal val RvtSuccess = Color(0xFF5EC492)
internal val RvtWarning = Color(0xFFE5AA62)
internal val RvtDanger = Color(0xFFEC6F86)
internal val RvtGlassTop = Color(0xFF2C1B2D)
internal val RvtGlassBottom = Color(0xFF120E18)

private val RevetementColorScheme = darkColorScheme(
    primary = RvtAccent,
    onPrimary = RvtTextPrimary,
    primaryContainer = Color(0xFF4D1029),
    onPrimaryContainer = RvtAccentText,
    secondary = RvtGold,
    onSecondary = Color(0xFF1E140B),
    background = RvtCanvas,
    onBackground = RvtTextPrimary,
    surface = RvtPanel,
    onSurface = RvtTextPrimary,
    surfaceVariant = RvtPanelElevated,
    onSurfaceVariant = RvtTextSecondary,
    outline = RvtBorder,
    error = RvtDanger,
    onError = Color(0xFF1D070A)
)

private enum class MainTab(val label: String, val iconRes: Int) {
    HOME("Accueil", R.drawable.ic_nav_home),
    PROJECTS("Projets", R.drawable.ic_nav_projects),
    TASKS("Tâches", R.drawable.ic_nav_tasks),
    ALERTS("Alertes", R.drawable.ic_nav_alerts),
    MODULES("Modules", R.drawable.ic_nav_modules),
    PROFILE("Profil", R.drawable.ic_nav_profile)
}

private fun roleLabelFr(role: String): String = when (role.uppercase()) {
    "OWNER" -> "Direction"
    "ADMIN" -> "Administrateur"
    "MANAGER" -> "Responsable"
    "SUPERVISOR" -> "Chef de chantier"
    "ACCOUNTANT" -> "Comptable"
    "EMPLOYEE" -> "Collaborateur"
    else -> role
}

private fun projectStatusFr(status: String): String = when (status) {
    "DRAFT" -> "Brouillon"
    "QUOTED" -> "Devis envoyé"
    "APPROVED" -> "Approuvé"
    "PLANNED" -> "Planifié"
    "IN_PROGRESS" -> "En cours"
    "QUALITY_CHECK" -> "Contrôle qualité"
    "COMPLETED" -> "Terminé"
    "ARCHIVED" -> "Archivé"
    else -> status
}

private fun taskStatusFr(status: String): String = when (status) {
    "TODO" -> "À faire"
    "IN_PROGRESS" -> "En cours"
    "BLOCKED" -> "Bloquée"
    "DONE" -> "Terminée"
    else -> status
}

private fun allowedNextTaskStatuses(current: String): List<String> = when (current) {
    "TODO" -> listOf("IN_PROGRESS", "BLOCKED", "DONE")
    "IN_PROGRESS" -> listOf("DONE", "BLOCKED", "TODO")
    "BLOCKED" -> listOf("IN_PROGRESS", "TODO")
    "DONE" -> listOf("IN_PROGRESS")
    else -> emptyList()
}


private suspend fun uploadPhotoOrQueue(
    api: ApiClient,
    queue: PhotoUploadQueue,
    prepared: Triple<String, String, String>,
    title: String,
    projectId: String,
    projectLabel: String
): Boolean {
    val (fileName, mimeType, base64) = prepared
    val clientDocumentId = "doc-mobile-${java.util.UUID.randomUUID()}"
    try {
        api.uploadPhotoDocument(
            title = title,
            fileName = fileName,
            mimeType = mimeType,
            contentBase64 = base64,
            projectId = projectId,
            projectLabel = projectLabel,
            clientDocumentId = clientDocumentId
        )
        return false
    } catch (error: Exception) {
        val message = error.message.orEmpty()
        val retryable = message.contains("Connexion au service indisponible", ignoreCase = true) ||
            message.contains("Impossible de contacter le service", ignoreCase = true) ||
            message.contains("met trop de temps", ignoreCase = true) ||
            message.contains("Connexion sécurisée impossible", ignoreCase = true) ||
            Regex("HTTP 5[0-9]{2}").containsMatchIn(message)
        if (!retryable) throw error

        val bytes = Base64.decode(base64, Base64.DEFAULT)
        queue.enqueue(
            jpegBytes = bytes,
            title = title,
            fileName = fileName,
            mimeType = mimeType,
            projectId = projectId,
            projectLabel = projectLabel,
            clientDocumentId = clientDocumentId
        )
        return true
    }
}

private fun formatPhotoPayload(bitmap: Bitmap): Triple<String, String, String>? {
    val output = ByteArrayOutputStream()
    if (!bitmap.compress(Bitmap.CompressFormat.JPEG, 86, output)) return null
    val bytes = output.toByteArray()
    if (bytes.isEmpty() || bytes.size > 8 * 1024 * 1024) return null
    val base64 = Base64.encodeToString(bytes, Base64.NO_WRAP)
    val fileName = "photo_chantier_${System.currentTimeMillis()}_camera.jpg"
    return Triple(fileName, "image/jpeg", base64)
}

private fun formatPhotoPayload(context: Context, uri: Uri): Triple<String, String, String>? {
    val bounds = BitmapFactory.Options().apply { inJustDecodeBounds = true }
    val boundsStream = context.contentResolver.openInputStream(uri) ?: return null
    boundsStream.use { BitmapFactory.decodeStream(it, null, bounds) }
    if (bounds.outWidth <= 0 || bounds.outHeight <= 0) return null
    var sampleSize = 1
    while (maxOf(bounds.outWidth, bounds.outHeight) / sampleSize > 2560) sampleSize *= 2
    val bitmap = context.contentResolver.openInputStream(uri)?.use {
        BitmapFactory.decodeStream(it, null, BitmapFactory.Options().apply { inSampleSize = sampleSize })
    } ?: return null
    return try {
        var encoded: ByteArray? = null
        for (quality in listOf(86, 80, 74, 68, 62)) {
            val output = ByteArrayOutputStream()
            if (!bitmap.compress(Bitmap.CompressFormat.JPEG, quality, output)) return null
            val candidate = output.toByteArray()
            if (candidate.isNotEmpty() && candidate.size <= 7 * 1024 * 1024) {
                encoded = candidate
                break
            }
        }
        val bytes = encoded ?: return null
        val base64 = Base64.encodeToString(bytes, Base64.NO_WRAP)
        val fileName = "photo_chantier_${System.currentTimeMillis()}_optimized.jpg"
        Triple(fileName, "image/jpeg", base64)
    } finally {
        bitmap.recycle()
    }
}

@Composable
fun RevetementCompanionApp(
    store: SessionStore,
    api: ApiClient,
    outbox: OfflineOutbox,
    pendingDeepLinkModule: String? = null,
    onDeepLinkConsumed: () -> Unit = {}
) {
    val scope = rememberCoroutineScope()
    val context = LocalContext.current
    val notificationPermissionLauncher = rememberLauncherForActivityResult(
        ActivityResultContracts.RequestPermission()
    ) { granted ->
        if (granted) {
            NotificationScheduler.enqueueCatchUp(context)
        }
    }

    var loggedIn by remember { mutableStateOf(false) }
    var setupRequired by remember { mutableStateOf(false) }
    var startupChecking by remember { mutableStateOf(true) }
    var startupError by remember { mutableStateOf("") }
    var authSubmitting by remember { mutableStateOf(false) }
    var statusMsg by remember { mutableStateOf("") }
    var statusIsError by remember { mutableStateOf(false) }
    var offlineBanner by remember { mutableStateOf("") }
    var showServerDialog by remember { mutableStateOf(false) }

    val canManageServer = store.userRole.uppercase() in setOf("OWNER", "ADMIN")

    suspend fun runStartupCheck() {
        startupChecking = true
        startupError = ""
        val hadToken = store.sessionToken.isNotBlank()
        when (val result = api.fetchAuthStatus()) {
            is AuthStatusResult.Ready -> {
                setupRequired = result.setupRequired
                if (result.authenticated) {
                    loggedIn = true
                    offlineBanner = ""
                    statusMsg = ""
                    statusIsError = false
                } else {
                    loggedIn = false
                    offlineBanner = ""
                    if (result.sessionExpired) {
                        statusMsg = "Votre session a expiré ou a été révoquée. Veuillez vous reconnecter."
                        statusIsError = true
                    } else {
                        statusMsg = ""
                        statusIsError = false
                    }
                }
            }
            is AuthStatusResult.NetworkError -> {
                if (hadToken) {
                    // Allow field employees with a saved session to keep viewing and queueing offline work.
                    loggedIn = true
                    setupRequired = false
                    offlineBanner = result.message
                    startupError = ""
                } else {
                    loggedIn = false
                    setupRequired = false
                    startupError = result.message
                }
            }
        }
        startupChecking = false
    }

    LaunchedEffect(loggedIn) {
        if (loggedIn &&
            Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU &&
            ContextCompat.checkSelfPermission(context, Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED
        ) {
            notificationPermissionLauncher.launch(Manifest.permission.POST_NOTIFICATIONS)
        }
    }

    LaunchedEffect(Unit) {
        // A clean Android install has no server URL yet. Do not call the API with
        // an empty base URL; show the required connection setup first.
        if (store.serverUrl.isBlank()) {
            startupChecking = false
            showServerDialog = true
        } else {
            runStartupCheck()
        }
    }

    MaterialTheme(
        colorScheme = RevetementColorScheme,
        typography = Typography(
            displayLarge = MaterialTheme.typography.displayLarge.copy(fontWeight = FontWeight.Bold, letterSpacing = (-0.8).sp),
            headlineLarge = MaterialTheme.typography.headlineLarge.copy(fontWeight = FontWeight.Bold, letterSpacing = (-0.45).sp),
            headlineMedium = MaterialTheme.typography.headlineMedium.copy(fontWeight = FontWeight.SemiBold),
            titleLarge = MaterialTheme.typography.titleLarge.copy(fontWeight = FontWeight.Bold),
            titleMedium = MaterialTheme.typography.titleMedium.copy(fontWeight = FontWeight.SemiBold),
            bodyLarge = MaterialTheme.typography.bodyLarge.copy(letterSpacing = 0.05.sp),
            bodyMedium = MaterialTheme.typography.bodyMedium.copy(letterSpacing = 0.05.sp),
            labelLarge = MaterialTheme.typography.labelLarge.copy(fontWeight = FontWeight.SemiBold)
        ),
        shapes = Shapes(
            extraSmall = RoundedCornerShape(9.dp),
            small = RoundedCornerShape(13.dp),
            medium = RoundedCornerShape(23.dp),
            large = RoundedCornerShape(24.dp),
            extraLarge = RoundedCornerShape(30.dp)
        )
    ) {
        Surface(modifier = Modifier.fillMaxSize(), color = RvtCanvas) {
            when {
                startupChecking -> StartupSplashScreen()
                !loggedIn && startupError.isNotBlank() -> ConnectionRetryScreen(
                    message = startupError,
                    onRetry = { scope.launch { runStartupCheck() } },
                    onConfigureServer = { showServerDialog = true }
                )
                !loggedIn -> AuthFlowScreen(
                    setupRequired = setupRequired,
                    statusMsg = statusMsg,
                    statusIsError = statusIsError,
                    submitting = authSubmitting,
                    onClearStatus = {
                        statusMsg = ""
                        statusIsError = false
                    },
                    onLogin = { identifier, password ->
                        if (authSubmitting) return@AuthFlowScreen
                        scope.launch {
                            authSubmitting = true
                            statusMsg = "Connexion en cours…"
                            statusIsError = false
                            runCatching {
                                api.login(identifier, password, Build.MODEL ?: "Android")
                            }.onSuccess {
                                loggedIn = true
                                setupRequired = false
                                statusMsg = ""
                                statusIsError = false
                                offlineBanner = ""
                            }.onFailure {
                                statusMsg = it.message ?: "Échec de connexion."
                                statusIsError = true
                            }
                            authSubmitting = false
                        }
                    },
                    onRegister = { fullName, username, email, password, onRegistered ->
                        if (authSubmitting) return@AuthFlowScreen
                        scope.launch {
                            authSubmitting = true
                            statusMsg = if (setupRequired) "Création du compte Propriétaire…" else "Envoi de votre demande…"
                            statusIsError = false
                            if (setupRequired) {
                                runCatching {
                                    api.setupOwner(fullName, email, password, Build.MODEL ?: "Android", username)
                                }.onSuccess {
                                    setupRequired = false
                                    loggedIn = true
                                    statusMsg = ""
                                    statusIsError = false
                                    offlineBanner = ""
                                }.onFailure {
                                    statusMsg = it.message ?: "Impossible de créer le compte."
                                    statusIsError = true
                                }
                            } else {
                                runCatching {
                                    api.requestAccount(fullName, username, email, password)
                                }.onSuccess { message ->
                                    statusMsg = message
                                    statusIsError = false
                                    onRegistered(username.ifBlank { email })
                                }.onFailure {
                                    statusMsg = it.message ?: "Impossible de créer le compte."
                                    statusIsError = true
                                }
                            }
                            authSubmitting = false
                        }
                    },
                    onRecover = { identifier ->
                        if (authSubmitting) return@AuthFlowScreen
                        scope.launch {
                            authSubmitting = true
                            statusMsg = "Traitement en cours…"
                            statusIsError = false
                            runCatching {
                                api.requestPasswordRecovery(identifier)
                            }.onSuccess { message ->
                                statusMsg = message
                                statusIsError = false
                            }.onFailure {
                                statusMsg = it.message ?: "Impossible de traiter la demande."
                                statusIsError = true
                            }
                            authSubmitting = false
                        }
                    }
                )
                else -> MainShell(
                    userName = store.userName,
                    userRole = store.userRole,
                    serverUrl = store.serverUrl,
                    sessionToken = store.sessionToken,
                    offlineBanner = offlineBanner,
                    api = api,
                    outbox = outbox,
                    canManageServer = canManageServer,
                    pendingDeepLinkModule = pendingDeepLinkModule,
                    onDeepLinkConsumed = onDeepLinkConsumed,
                    onOpenServerSettings = {
                        if (canManageServer) showServerDialog = true
                    },
                    onSessionExpired = {
                        clearErpWebViewCookies()
                        loggedIn = false
                        offlineBanner = ""
                        statusMsg = "Votre session a expiré. Veuillez vous reconnecter."
                        statusIsError = true
                    },
                    onLogout = {
                        scope.launch {
                            clearErpWebViewCookies()
                            api.logout()
                            loggedIn = false
                            offlineBanner = ""
                            statusMsg = ""
                            statusIsError = false
                        }
                    }
                )
            }

            if (showServerDialog && (!loggedIn || canManageServer)) {
                ServerSetupDialog(
                    initialUrl = store.serverUrl,
                    pendingOutboxCount = outbox.pendingCount,
                    required = !loggedIn,
                    onDismiss = { showServerDialog = false },
                    onSave = { candidate, onResult ->
                        scope.launch {
                            val check = api.probeHealth(candidate)
                            if (check.ok) {
                                val normalized = candidate.trim().trimEnd('/')
                                val changed = normalized != store.serverUrl.trim().trimEnd('/')
                                store.serverUrl = normalized
                                if (changed) {
                                    store.clearSession()
                                    loggedIn = false
                                    offlineBanner = ""
                                    statusMsg = "Adresse serveur mise à jour. Veuillez vous reconnecter."
                                    statusIsError = false
                                    showServerDialog = false
                                    runStartupCheck()
                                } else {
                                    showServerDialog = false
                                }
                            } else {
                                onResult(check.error ?: "Service inaccessible.")
                            }
                        }
                    }
                )
            }
        }
    }
}

@Composable
private fun StartupSplashScreen() {
    AmbientBackdrop {
        Column(
            modifier = Modifier
                .fillMaxSize()
                .padding(32.dp),
            horizontalAlignment = Alignment.CenterHorizontally,
            verticalArrangement = Arrangement.Center
        ) {
            Box(
                modifier = Modifier
                    .size(92.dp)
                    .clip(RoundedCornerShape(28.dp))
                    .background(Brush.linearGradient(listOf(Color(0xFF3A162C), Color(0xFF1B1221))))
                    .border(
                        1.dp,
                        Brush.linearGradient(listOf(RvtAccentText.copy(alpha = 0.55f), RvtBorder)),
                        RoundedCornerShape(28.dp)
                    ),
                contentAlignment = Alignment.Center
            ) {
                Image(
                    painter = painterResource(id = R.drawable.ic_brand_mark),
                    contentDescription = "REVÊTEMENT",
                    modifier = Modifier.size(54.dp)
                )
            }
            Spacer(Modifier.height(22.dp))
            Text(
                text = "REVÊTEMENT",
                color = RvtTextPrimary,
                fontSize = 26.sp,
                fontWeight = FontWeight.Bold,
                letterSpacing = 3.2.sp
            )
            Spacer(Modifier.height(6.dp))
            Text(
                text = stringResource(id = R.string.brand_tagline),
                color = RvtAccentText,
                fontSize = 11.sp,
                fontWeight = FontWeight.Medium,
                letterSpacing = 1.4.sp
            )
            Spacer(Modifier.height(34.dp))
            CircularProgressIndicator(
                color = RvtAccentText,
                trackColor = RvtAccentSoft,
                strokeWidth = 2.5.dp,
                modifier = Modifier.size(28.dp)
            )
        }
    }
}

@Composable
private fun ConnectionRetryScreen(
    message: String,
    onRetry: () -> Unit,
    onConfigureServer: () -> Unit
) {
    AmbientBackdrop {
        Box(
            modifier = Modifier
                .fillMaxSize()
                .padding(24.dp),
            contentAlignment = Alignment.Center
        ) {
            GlassCard(elevated = true, accentBorder = true, shapeRadius = 26.dp) {
                Column(
                    modifier = Modifier.padding(26.dp),
                    horizontalAlignment = Alignment.CenterHorizontally,
                    verticalArrangement = Arrangement.spacedBy(14.dp)
                ) {
                    AccentIconBox(
                        iconRes = R.drawable.ic_warning,
                        tint = RvtDanger,
                        size = 56.dp,
                        iconSize = 26.dp,
                        cornerRadius = 18.dp
                    )
                    Text(
                        text = "Connexion indisponible",
                        color = RvtTextPrimary,
                        fontSize = 19.sp,
                        fontWeight = FontWeight.Bold,
                        textAlign = TextAlign.Center
                    )
                    Text(
                        text = message.ifBlank { "Impossible de joindre le service pour le moment. Vérifiez votre connexion Internet." },
                        color = RvtTextSecondary,
                        fontSize = 13.sp,
                        lineHeight = 19.sp,
                        textAlign = TextAlign.Center
                    )
                    Spacer(Modifier.height(4.dp))
                    GradientPrimaryButton(
                        text = "Réessayer la connexion",
                        onClick = onRetry,
                        leadingIcon = R.drawable.ic_sync,
                        modifier = Modifier.fillMaxWidth()
                    )
                    TextButton(
                        onClick = onConfigureServer,
                        modifier = Modifier.fillMaxWidth()
                    ) {
                        Text("Configurer l’adresse du serveur", color = RvtAccentText)
                    }
                }
            }
        }
    }
}

@Composable
private fun ServerSetupDialog(
    initialUrl: String,
    pendingOutboxCount: Int,
    required: Boolean,
    onDismiss: () -> Unit,
    onSave: (String, (String) -> Unit) -> Unit
) {
    var url by remember { mutableStateOf(initialUrl.ifBlank { "https://" }) }
    var errorMsg by remember { mutableStateOf("") }
    var testing by remember { mutableStateOf(false) }

    AlertDialog(
        onDismissRequest = { if (!testing && !required) onDismiss() },
        containerColor = RvtNav,
        shape = RoundedCornerShape(22.dp),
        title = {
            Text(
                if (required) "Connexion au serveur" else "Administration avancée",
                color = RvtTextPrimary,
                fontWeight = FontWeight.Bold
            )
        },
        text = {
            Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
                Text(
                    if (required) {
                        "Saisissez l’adresse HTTPS de votre serveur REVÊTEMENT ERP. L’adresse sera vérifiée avant l’enregistrement."
                    } else {
                        "Réservé à la direction ou à l’administrateur autorisé. Modifier l’adresse ferme la session en cours."
                    },
                    color = RvtTextSecondary,
                    style = MaterialTheme.typography.bodySmall
                )
                if (pendingOutboxCount > 0) {
                    Text(
                        "Attention : $pendingOutboxCount opération(s) en attente resteront conservées localement jusqu’à leur synchronisation.",
                        color = RvtWarning,
                        style = MaterialTheme.typography.bodySmall
                    )
                }
                OutlinedTextField(
                    value = url,
                    onValueChange = {
                        url = it
                        errorMsg = ""
                    },
                    label = { Text("Adresse HTTPS") },
                    singleLine = true,
                    enabled = !testing,
                    shape = RoundedCornerShape(14.dp),
                    modifier = Modifier.fillMaxWidth(),
                    colors = rvtInputColors()
                )
                if (errorMsg.isNotBlank()) {
                    Text(errorMsg, color = RvtDanger, style = MaterialTheme.typography.bodySmall)
                }
            }
        },
        confirmButton = {
            Button(
                enabled = !testing && url.isNotBlank(),
                onClick = {
                    testing = true
                    errorMsg = ""
                    onSave(url) { err ->
                        testing = false
                        errorMsg = err
                    }
                },
                shape = RoundedCornerShape(12.dp),
                colors = ButtonDefaults.buttonColors(containerColor = RvtAccent, contentColor = RvtTextPrimary)
            ) {
                Text(
                    when {
                        testing -> "Vérification…"
                        required -> "Vérifier et connecter"
                        else -> "Vérifier et enregistrer"
                    },
                    fontWeight = FontWeight.SemiBold
                )
            }
        },
        dismissButton = {
            if (!required) {
                TextButton(enabled = !testing, onClick = onDismiss) {
                    Text("Fermer", color = RvtTextSecondary)
                }
            }
        }
    )
}

private enum class AuthFlowMode {
    WELCOME,
    LOGIN,
    REGISTER,
    RECOVER
}

private val ANDROID_USERNAME_REGEX = Regex("^[a-zA-Z0-9][a-zA-Z0-9._-]{2,39}$")

@Composable
private fun AuthFlowScreen(
    setupRequired: Boolean,
    statusMsg: String,
    statusIsError: Boolean,
    submitting: Boolean,
    onClearStatus: () -> Unit,
    onLogin: (String, String) -> Unit,
    onRegister: (String, String, String, String, (String) -> Unit) -> Unit,
    onRecover: (String) -> Unit
) {
    var mode by remember { mutableStateOf(AuthFlowMode.WELCOME) }
    var fullName by remember { mutableStateOf("") }
    var username by remember { mutableStateOf("") }
    var email by remember { mutableStateOf("") }
    var identifier by remember { mutableStateOf("") }
    var password by remember { mutableStateOf("") }
    var confirmPassword by remember { mutableStateOf("") }
    var passwordVisible by remember { mutableStateOf(false) }
    var confirmPasswordVisible by remember { mutableStateOf(false) }
    var localError by remember { mutableStateOf("") }
    var registrationComplete by remember { mutableStateOf(false) }
    val scrollState = rememberScrollState()

    fun switchMode(next: AuthFlowMode, keepStatus: Boolean = false) {
        mode = next
        localError = ""
        registrationComplete = false
        password = ""
        confirmPassword = ""
        passwordVisible = false
        confirmPasswordVisible = false
        if (!keepStatus) onClearStatus()
    }

    AmbientBackdrop(modifier = Modifier.imePadding()) {
        Column(
            modifier = Modifier
                .fillMaxSize()
                .verticalScroll(scrollState)
                .statusBarsPadding()
                .navigationBarsPadding()
                .padding(horizontal = 22.dp, vertical = 28.dp),
            verticalArrangement = Arrangement.Center,
            horizontalAlignment = Alignment.CenterHorizontally
        ) {
            BrandPillBadge("Espace professionnel ERP")
            Spacer(Modifier.height(20.dp))
            Box(
                modifier = Modifier
                    .size(78.dp)
                    .clip(RoundedCornerShape(24.dp))
                    .background(Brush.linearGradient(listOf(Color(0xFF3A162C), Color(0xFF1A1120))))
                    .border(
                        1.dp,
                        Brush.linearGradient(listOf(RvtAccentText.copy(alpha = 0.55f), RvtBorder)),
                        RoundedCornerShape(24.dp)
                    ),
                contentAlignment = Alignment.Center
            ) {
                Image(
                    painter = painterResource(id = R.drawable.ic_brand_mark),
                    contentDescription = "Logo REVÊTEMENT",
                    modifier = Modifier.size(46.dp)
                )
            }
            Spacer(Modifier.height(16.dp))
            Text(
                text = "REVÊTEMENT",
                color = RvtTextPrimary,
                fontSize = 26.sp,
                fontWeight = FontWeight.Bold,
                letterSpacing = 3.sp
            )
            Spacer(Modifier.height(5.dp))
            Text(
                text = stringResource(id = R.string.brand_tagline),
                color = RvtAccentText,
                fontSize = 11.sp,
                fontWeight = FontWeight.Medium,
                letterSpacing = 1.3.sp
            )
            Spacer(Modifier.height(26.dp))

            GlassCard(elevated = true, accentBorder = true, shapeRadius = 24.dp) {
                Column(modifier = Modifier.padding(22.dp), verticalArrangement = Arrangement.spacedBy(13.dp)) {
                    Column(verticalArrangement = Arrangement.spacedBy(4.dp)) {
                        Text(
                            text = when (mode) {
                                AuthFlowMode.WELCOME -> "Bienvenue sur REVÊTEMENT"
                                AuthFlowMode.LOGIN -> "Se connecter"
                                AuthFlowMode.REGISTER -> "Créer un compte"
                                AuthFlowMode.RECOVER -> "Mot de passe oublié ?"
                            },
                            color = RvtTextPrimary,
                            fontSize = 20.sp,
                            fontWeight = FontWeight.Bold
                        )
                        Text(
                            text = when (mode) {
                                AuthFlowMode.WELCOME -> "Connectez-vous à votre espace existant ou créez un nouveau compte pour démarrer."
                                AuthFlowMode.LOGIN -> "Accédez à votre espace avec votre adresse e-mail ou votre nom d'utilisateur."
                                AuthFlowMode.REGISTER -> if (setupRequired) {
                                    "Initialisez l’espace entreprise en créant le premier compte Propriétaire."
                                } else {
                                    "Créez votre profil. Votre accès sera activé dès validation par l’administrateur."
                                }
                                AuthFlowMode.RECOVER -> "Indiquez votre identifiant pour consulter la procédure de réinitialisation sécurisée."
                            },
                            color = RvtTextSecondary,
                            fontSize = 12.5.sp,
                            lineHeight = 18.sp
                        )
                    }

                    val shownMessage = localError.ifBlank { statusMsg }
                    val shownIsError = localError.isNotBlank() || statusIsError

                    when (mode) {
                        AuthFlowMode.WELCOME -> {
                            if (shownMessage.isNotBlank()) {
                                Surface(
                                    color = if (shownIsError) Color(0xFF2B111A) else RvtAccentSoft,
                                    shape = RoundedCornerShape(12.dp),
                                    border = BorderStroke(
                                        1.dp,
                                        if (shownIsError) RvtDanger.copy(alpha = 0.45f) else RvtAccent.copy(alpha = 0.35f)
                                    )
                                ) {
                                    Text(
                                        shownMessage,
                                        modifier = Modifier.padding(horizontal = 12.dp, vertical = 9.dp),
                                        color = if (shownIsError) RvtDanger else RvtTextPrimary,
                                        fontSize = 12.sp
                                    )
                                }
                            }
                            Spacer(Modifier.height(2.dp))
                            GradientPrimaryButton(
                                text = "Se connecter",
                                leadingIcon = R.drawable.ic_shield,
                                onClick = { switchMode(AuthFlowMode.LOGIN) },
                                modifier = Modifier.fillMaxWidth()
                            )
                            OutlinedButton(
                                onClick = { switchMode(AuthFlowMode.REGISTER) },
                                shape = RoundedCornerShape(14.dp),
                                border = BorderStroke(1.dp, RvtAccentText.copy(alpha = 0.45f)),
                                colors = ButtonDefaults.outlinedButtonColors(
                                    containerColor = Color(0xFF1A1221),
                                    contentColor = RvtTextPrimary
                                ),
                                modifier = Modifier
                                    .fillMaxWidth()
                                    .height(50.dp)
                            ) {
                                Text(
                                    "Créer un compte",
                                    fontSize = 14.sp,
                                    fontWeight = FontWeight.SemiBold
                                )
                            }
                            Text(
                                "Compte unifié compatible Android, Windows et Web.",
                                color = RvtTextSecondary.copy(alpha = 0.72f),
                                fontSize = 11.sp,
                                textAlign = TextAlign.Center,
                                modifier = Modifier.fillMaxWidth()
                            )
                        }

                        AuthFlowMode.LOGIN -> {
                            OutlinedTextField(
                                value = identifier,
                                onValueChange = {
                                    identifier = it
                                    localError = ""
                                },
                                label = { Text("Adresse e-mail / Nom d'utilisateur") },
                                singleLine = true,
                                enabled = !submitting,
                                shape = RoundedCornerShape(14.dp),
                                keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Email),
                                modifier = Modifier.fillMaxWidth(),
                                colors = rvtInputColors()
                            )
                            OutlinedTextField(
                                value = password,
                                onValueChange = {
                                    password = it
                                    localError = ""
                                },
                                label = { Text("Mot de passe") },
                                visualTransformation = if (passwordVisible) VisualTransformation.None else PasswordVisualTransformation(),
                                singleLine = true,
                                enabled = !submitting,
                                shape = RoundedCornerShape(14.dp),
                                keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Password),
                                trailingIcon = {
                                    IconButton(onClick = { passwordVisible = !passwordVisible }) {
                                        Icon(
                                            painter = painterResource(
                                                id = if (passwordVisible) R.drawable.ic_visibility_off else R.drawable.ic_visibility
                                            ),
                                            contentDescription = if (passwordVisible) "Masquer" else "Afficher",
                                            tint = RvtTextSecondary,
                                            modifier = Modifier.size(20.dp)
                                        )
                                    }
                                },
                                modifier = Modifier.fillMaxWidth(),
                                colors = rvtInputColors()
                            )
                            if (shownMessage.isNotBlank()) {
                                Surface(
                                    color = if (shownIsError) Color(0xFF2B111A) else RvtAccentSoft,
                                    shape = RoundedCornerShape(12.dp),
                                    border = BorderStroke(
                                        1.dp,
                                        if (shownIsError) RvtDanger.copy(alpha = 0.45f) else RvtSuccess.copy(alpha = 0.4f)
                                    )
                                ) {
                                    Text(
                                        shownMessage,
                                        modifier = Modifier.padding(horizontal = 12.dp, vertical = 9.dp),
                                        color = if (shownIsError) RvtDanger else RvtSuccess,
                                        fontSize = 12.sp
                                    )
                                }
                            }
                            GradientPrimaryButton(
                                text = if (submitting) "Connexion en cours…" else "Se connecter",
                                leadingIcon = R.drawable.ic_shield,
                                enabled = !submitting,
                                onClick = {
                                    when {
                                        identifier.isBlank() -> localError = "Veuillez saisir votre adresse e-mail ou votre nom d'utilisateur."
                                        password.isBlank() -> localError = "Veuillez saisir votre mot de passe."
                                        else -> onLogin(identifier.trim(), password)
                                    }
                                },
                                modifier = Modifier.fillMaxWidth()
                            )
                            Row(
                                modifier = Modifier.fillMaxWidth(),
                                horizontalArrangement = Arrangement.SpaceBetween,
                                verticalAlignment = Alignment.CenterVertically
                            ) {
                                TextButton(onClick = { switchMode(AuthFlowMode.WELCOME) }) {
                                    Text("Accueil", color = RvtTextSecondary, fontSize = 12.sp)
                                }
                                TextButton(onClick = { switchMode(AuthFlowMode.RECOVER) }) {
                                    Text("Mot de passe oublié ?", color = RvtAccentText, fontSize = 12.sp)
                                }
                            }
                            TextButton(
                                onClick = { switchMode(AuthFlowMode.REGISTER) },
                                modifier = Modifier.align(Alignment.CenterHorizontally)
                            ) {
                                Text("Créer un compte", color = RvtAccentText, fontSize = 12.5.sp, fontWeight = FontWeight.SemiBold)
                            }
                        }

                        AuthFlowMode.REGISTER -> {
                            OutlinedTextField(
                                value = fullName,
                                onValueChange = {
                                    fullName = it
                                    localError = ""
                                },
                                label = { Text("Nom complet") },
                                singleLine = true,
                                enabled = !submitting && !registrationComplete,
                                shape = RoundedCornerShape(14.dp),
                                modifier = Modifier.fillMaxWidth(),
                                colors = rvtInputColors()
                            )
                            OutlinedTextField(
                                value = username,
                                onValueChange = {
                                    username = it
                                    localError = ""
                                },
                                label = { Text("Nom d'utilisateur") },
                                singleLine = true,
                                enabled = !submitting && !registrationComplete,
                                shape = RoundedCornerShape(14.dp),
                                modifier = Modifier.fillMaxWidth(),
                                colors = rvtInputColors()
                            )
                            OutlinedTextField(
                                value = email,
                                onValueChange = {
                                    email = it
                                    localError = ""
                                },
                                label = { Text("Adresse e-mail") },
                                singleLine = true,
                                enabled = !submitting && !registrationComplete,
                                shape = RoundedCornerShape(14.dp),
                                keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Email),
                                modifier = Modifier.fillMaxWidth(),
                                colors = rvtInputColors()
                            )
                            OutlinedTextField(
                                value = password,
                                onValueChange = {
                                    password = it
                                    localError = ""
                                },
                                label = { Text("Mot de passe") },
                                visualTransformation = if (passwordVisible) VisualTransformation.None else PasswordVisualTransformation(),
                                singleLine = true,
                                enabled = !submitting && !registrationComplete,
                                shape = RoundedCornerShape(14.dp),
                                keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Password),
                                trailingIcon = {
                                    IconButton(onClick = { passwordVisible = !passwordVisible }) {
                                        Icon(
                                            painter = painterResource(
                                                id = if (passwordVisible) R.drawable.ic_visibility_off else R.drawable.ic_visibility
                                            ),
                                            contentDescription = if (passwordVisible) "Masquer" else "Afficher",
                                            tint = RvtTextSecondary,
                                            modifier = Modifier.size(20.dp)
                                        )
                                    }
                                },
                                modifier = Modifier.fillMaxWidth(),
                                colors = rvtInputColors()
                            )
                            OutlinedTextField(
                                value = confirmPassword,
                                onValueChange = {
                                    confirmPassword = it
                                    localError = ""
                                },
                                label = { Text("Confirmer le mot de passe") },
                                visualTransformation = if (confirmPasswordVisible) VisualTransformation.None else PasswordVisualTransformation(),
                                singleLine = true,
                                enabled = !submitting && !registrationComplete,
                                shape = RoundedCornerShape(14.dp),
                                keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Password),
                                trailingIcon = {
                                    IconButton(onClick = { confirmPasswordVisible = !confirmPasswordVisible }) {
                                        Icon(
                                            painter = painterResource(
                                                id = if (confirmPasswordVisible) R.drawable.ic_visibility_off else R.drawable.ic_visibility
                                            ),
                                            contentDescription = if (confirmPasswordVisible) "Masquer" else "Afficher",
                                            tint = RvtTextSecondary,
                                            modifier = Modifier.size(20.dp)
                                        )
                                    }
                                },
                                modifier = Modifier.fillMaxWidth(),
                                colors = rvtInputColors()
                            )
                            if (shownMessage.isNotBlank()) {
                                Surface(
                                    color = if (shownIsError) Color(0xFF2B111A) else Color(0xFF102A20),
                                    shape = RoundedCornerShape(12.dp),
                                    border = BorderStroke(
                                        1.dp,
                                        if (shownIsError) RvtDanger.copy(alpha = 0.45f) else RvtSuccess.copy(alpha = 0.45f)
                                    )
                                ) {
                                    Text(
                                        shownMessage,
                                        modifier = Modifier.padding(horizontal = 12.dp, vertical = 9.dp),
                                        color = if (shownIsError) RvtDanger else RvtSuccess,
                                        fontSize = 12.sp
                                    )
                                }
                            }
                            if (registrationComplete) {
                                GradientPrimaryButton(
                                    text = "Se connecter",
                                    leadingIcon = R.drawable.ic_shield,
                                    onClick = { switchMode(AuthFlowMode.LOGIN, keepStatus = true) },
                                    modifier = Modifier.fillMaxWidth()
                                )
                            } else {
                                GradientPrimaryButton(
                                    text = if (submitting) "Création en cours…" else "Créer un compte",
                                    leadingIcon = R.drawable.ic_shield,
                                    enabled = !submitting,
                                    onClick = {
                                        val cleanName = fullName.trim()
                                        val cleanUser = username.trim().lowercase()
                                        val cleanEmail = email.trim().lowercase()
                                        when {
                                            cleanName.length < 2 -> localError = "Veuillez saisir votre nom complet (min. 2 caractères)."
                                            !ANDROID_USERNAME_REGEX.matches(cleanUser) -> localError = "Le nom d'utilisateur doit contenir entre 3 et 40 caractères (lettres, chiffres, point, tiret ou souligné)."
                                            !cleanEmail.contains("@") || !cleanEmail.contains(".") -> localError = "Veuillez saisir une adresse e-mail valide."
                                            password.length < 8 -> localError = "Le mot de passe doit contenir au moins 8 caractères."
                                            password != confirmPassword -> localError = "Les deux mots de passe ne correspondent pas."
                                            else -> onRegister(cleanName, cleanUser, cleanEmail, password) { savedId ->
                                                identifier = savedId
                                                registrationComplete = true
                                                password = ""
                                                confirmPassword = ""
                                            }
                                        }
                                    },
                                    modifier = Modifier.fillMaxWidth()
                                )
                            }
                            Row(
                                modifier = Modifier.fillMaxWidth(),
                                horizontalArrangement = Arrangement.SpaceBetween,
                                verticalAlignment = Alignment.CenterVertically
                            ) {
                                TextButton(onClick = { switchMode(AuthFlowMode.WELCOME) }) {
                                    Text("Accueil", color = RvtTextSecondary, fontSize = 12.sp)
                                }
                                TextButton(onClick = { switchMode(AuthFlowMode.LOGIN) }) {
                                    Text("Se connecter", color = RvtAccentText, fontSize = 12.sp)
                                }
                            }
                        }

                        AuthFlowMode.RECOVER -> {
                            OutlinedTextField(
                                value = identifier,
                                onValueChange = {
                                    identifier = it
                                    localError = ""
                                },
                                label = { Text("Adresse e-mail / Nom d'utilisateur") },
                                singleLine = true,
                                enabled = !submitting,
                                shape = RoundedCornerShape(14.dp),
                                keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Email),
                                modifier = Modifier.fillMaxWidth(),
                                colors = rvtInputColors()
                            )
                            if (shownMessage.isNotBlank()) {
                                Surface(
                                    color = if (shownIsError) Color(0xFF2B111A) else Color(0xFF102A20),
                                    shape = RoundedCornerShape(12.dp),
                                    border = BorderStroke(
                                        1.dp,
                                        if (shownIsError) RvtDanger.copy(alpha = 0.45f) else RvtSuccess.copy(alpha = 0.45f)
                                    )
                                ) {
                                    Text(
                                        shownMessage,
                                        modifier = Modifier.padding(horizontal = 12.dp, vertical = 9.dp),
                                        color = if (shownIsError) RvtDanger else RvtSuccess,
                                        fontSize = 12.sp
                                    )
                                }
                            }
                            GradientPrimaryButton(
                                text = if (submitting) "Traitement…" else "Obtenir la procédure",
                                leadingIcon = R.drawable.ic_shield,
                                enabled = !submitting,
                                onClick = {
                                    if (identifier.isBlank()) {
                                        localError = "Veuillez saisir votre adresse e-mail ou votre nom d'utilisateur."
                                    } else {
                                        onRecover(identifier.trim())
                                    }
                                },
                                modifier = Modifier.fillMaxWidth()
                            )
                            Row(
                                modifier = Modifier.fillMaxWidth(),
                                horizontalArrangement = Arrangement.SpaceBetween,
                                verticalAlignment = Alignment.CenterVertically
                            ) {
                                TextButton(onClick = { switchMode(AuthFlowMode.WELCOME) }) {
                                    Text("Accueil", color = RvtTextSecondary, fontSize = 12.sp)
                                }
                                TextButton(onClick = { switchMode(AuthFlowMode.LOGIN) }) {
                                    Text("Se connecter", color = RvtAccentText, fontSize = 12.sp)
                                }
                            }
                        }
                    }
                }
            }
            Spacer(Modifier.height(20.dp))
            Row(
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(8.dp)
            ) {
                Icon(
                    painter = painterResource(id = R.drawable.ic_shield),
                    contentDescription = null,
                    tint = RvtGold,
                    modifier = Modifier.size(14.dp)
                )
                Text(
                    "Connexion chiffrée & révocable · Sync hors ligne",
                    color = RvtTextSecondary.copy(alpha = 0.78f),
                    fontSize = 11.sp
                )
            }
        }
    }
}

@Composable
private fun MainShell(
    userName: String,
    userRole: String,
    serverUrl: String,
    sessionToken: String,
    offlineBanner: String,
    api: ApiClient,
    outbox: OfflineOutbox,
    canManageServer: Boolean,
    pendingDeepLinkModule: String? = null,
    onDeepLinkConsumed: () -> Unit = {},
    onOpenServerSettings: () -> Unit,
    onSessionExpired: () -> Unit,
    onLogout: () -> Unit
) {
    val scope = rememberCoroutineScope()
    val context = LocalContext.current
    var activeTab by remember { mutableStateOf(MainTab.HOME) }
    var projects by remember { mutableStateOf<List<ProjectSummaryDto>>(emptyList()) }
    var selectedProject by remember { mutableStateOf<ProjectDetailDto?>(null) }
    var showNotesScreen by remember { mutableStateOf(false) }
    var activeNativeModule by remember { mutableStateOf<NativeModuleRoute?>(null) }
    var tasks by remember { mutableStateOf<List<TaskItemDto>>(emptyList()) }
    var notifications by remember { mutableStateOf<List<NotificationItemDto>>(emptyList()) }
    var notifPrefs by remember { mutableStateOf<NotificationPrefsDto?>(null) }
    var checkingAlerts by remember { mutableStateOf(false) }
    var outboxSnapshot by remember { mutableStateOf(outbox.snapshot()) }
    var isSyncing by remember { mutableStateOf(false) }
    var feedback by remember { mutableStateOf("") }

    fun navigateToLinkedModule(moduleKey: String) {
        selectedProject = null
        showNotesScreen = false
        when (moduleKey.lowercase(Locale.ROOT)) {
            "projects" -> {
                activeNativeModule = null
                activeTab = MainTab.PROJECTS
            }
            "planning" -> {
                activeNativeModule = null
                activeTab = MainTab.TASKS
            }
            "notifications", "alerts" -> {
                activeNativeModule = null
                activeTab = MainTab.ALERTS
            }
            "contracts" -> activeNativeModule = NativeModuleRoute.CONTRACTS
            "crm" -> activeNativeModule = NativeModuleRoute.CRM
            "approvals" -> activeNativeModule = NativeModuleRoute.APPROVALS
            "calendar" -> activeNativeModule = NativeModuleRoute.CALENDAR
            "finance" -> activeNativeModule = NativeModuleRoute.FINANCE
            "stock" -> activeNativeModule = NativeModuleRoute.STOCK
            "hr" -> activeNativeModule = NativeModuleRoute.HR
            "assets" -> activeNativeModule = NativeModuleRoute.ASSETS
            "documents" -> activeNativeModule = NativeModuleRoute.DOCUMENTS
            "reports" -> activeNativeModule = NativeModuleRoute.REPORTS
            "admin" -> activeNativeModule = NativeModuleRoute.ADMIN
            else -> {
                activeNativeModule = null
                activeTab = MainTab.ALERTS
            }
        }
    }

    LaunchedEffect(pendingDeepLinkModule) {
        if (!pendingDeepLinkModule.isNullOrBlank()) {
            navigateToLinkedModule(pendingDeepLinkModule)
            onDeepLinkConsumed()
        }
    }

    fun handleError(err: Throwable) {
        val msg = err.message ?: "Mode hors ligne — erreur réseau."
        if (msg.contains("Session expirée", ignoreCase = true)) {
            onSessionExpired()
        } else {
            feedback = msg
        }
    }

    fun refreshAll() {
        if (isSyncing) return
        scope.launch {
            isSyncing = true
            try {
                val synced = outbox.flushDetailed { item ->
                    api.postWithIdempotencyResult(item.path, item.payloadJson, item.idempotencyKey)
                }
                outboxSnapshot = outbox.snapshot()
                if (synced > 0) {
                    feedback = "$synced opération(s) synchronisée(s)."
                }
                runCatching { projects = api.fetchProjects() }.onFailure { handleError(it) }
                runCatching { tasks = api.fetchTasks() }.onFailure { handleError(it) }
                runCatching { notifications = api.fetchNotifications() }.onFailure { handleError(it) }
                runCatching { notifPrefs = api.fetchNotificationPreferences() }
            } finally {
                isSyncing = false
            }
        }
    }

    LaunchedEffect(Unit) { refreshAll() }

    val unreadCount = notifications.count { !it.isRead }
    val bannerState = outbox.bannerState(isSyncing)

    AmbientBackdrop {
        Scaffold(
            modifier = Modifier.fillMaxSize(),
            containerColor = Color.Transparent,
            bottomBar = {
                Column(
                    modifier = Modifier
                        .fillMaxWidth()
                        .background(RvtNav.copy(alpha = 0.96f))
                ) {
                    Box(
                        modifier = Modifier
                            .fillMaxWidth()
                            .height(1.dp)
                            .background(
                                Brush.horizontalGradient(
                                    listOf(
                                        Color.Transparent,
                                        RvtAccentBright.copy(alpha = 0.48f),
                                        RvtGold.copy(alpha = 0.28f),
                                        Color.Transparent
                                    )
                                )
                            )
                    )
                    NavigationBar(
                        containerColor = Color.Transparent,
                        tonalElevation = 0.dp,
                        windowInsets = NavigationBarDefaults.windowInsets
                    ) {
                        listOf(MainTab.HOME, MainTab.PROJECTS, MainTab.TASKS, MainTab.ALERTS, MainTab.MODULES).forEach { tab ->
                            val selected = activeTab == tab || (tab == MainTab.MODULES && (showNotesScreen || activeNativeModule != null || activeTab == MainTab.PROFILE))
                            NavigationBarItem(
                                selected = selected,
                                onClick = {
                                    selectedProject = null
                                    showNotesScreen = false
                                    activeNativeModule = null
                                    activeTab = tab
                                },
                                icon = {
                                    BadgedBox(
                                        badge = {
                                            if (tab == MainTab.ALERTS && unreadCount > 0) {
                                                Badge(
                                                    containerColor = RvtAccentBright,
                                                    contentColor = RvtTextPrimary
                                                ) {
                                                    Text(
                                                        if (unreadCount > 9) "9+" else "$unreadCount",
                                                        fontSize = 9.sp,
                                                        fontWeight = FontWeight.Bold
                                                    )
                                                }
                                            }
                                        }
                                    ) {
                                        Icon(
                                            painter = painterResource(id = tab.iconRes),
                                            contentDescription = tab.label,
                                            modifier = Modifier.size(21.dp)
                                        )
                                    }
                                },
                                label = {
                                    Text(
                                        tab.label,
                                        fontSize = 10.5.sp,
                                        fontWeight = if (selected) FontWeight.SemiBold else FontWeight.Medium,
                                        maxLines = 1
                                    )
                                },
                                colors = NavigationBarItemDefaults.colors(
                                    selectedIconColor = RvtAccentText,
                                    selectedTextColor = RvtAccentText,
                                    indicatorColor = RvtAccent.copy(alpha = 0.26f),
                                    unselectedIconColor = RvtTextSecondary.copy(alpha = 0.85f),
                                    unselectedTextColor = RvtTextSecondary.copy(alpha = 0.85f)
                                )
                            )
                        }
                    }
                }
            }
        ) { padding ->
        Box(
            modifier = Modifier
                .fillMaxSize()
                .padding(padding)
        ) {
            when {
                activeNativeModule == NativeModuleRoute.CONTRACTS -> ContractsScreen(
                    api = api,
                    onBack = { activeNativeModule = null },
                    onError = { handleError(it) },
                    onMessage = { feedback = it }
                )
                activeNativeModule == NativeModuleRoute.CRM -> CrmScreen(
                    api = api,
                    onBack = { activeNativeModule = null },
                    onError = { handleError(it) },
                    onMessage = { feedback = it }
                )
                activeNativeModule == NativeModuleRoute.APPROVALS -> ApprovalsScreen(
                    api = api,
                    onBack = { activeNativeModule = null },
                    onError = { handleError(it) },
                    onMessage = { feedback = it }
                )
                activeNativeModule == NativeModuleRoute.CALENDAR -> CalendarEventsScreen(
                    api = api,
                    onBack = { activeNativeModule = null },
                    onQueueEvent = { title, startAt, location, description ->
                        val payload = JSONObject()
                            .put("title", title)
                            .put("startAt", startAt)
                            .put("location", location)
                            .put("description", description)
                            .toString()
                        outbox.enqueue("/api/calendar", payload)
                        outboxSnapshot = outbox.snapshot()
                        feedback = "Événement enregistré — synchronisation en cours…"
                        refreshAll()
                    },
                    onError = { handleError(it) },
                    onMessage = { feedback = it }
                )
                activeNativeModule == NativeModuleRoute.FINANCE -> FinanceScreen(
                    api = api,
                    onBack = { activeNativeModule = null },
                    onError = { handleError(it) },
                    onMessage = { feedback = it }
                )
                activeNativeModule == NativeModuleRoute.STOCK -> StockScreen(
                    api = api,
                    onBack = { activeNativeModule = null },
                    onError = { handleError(it) },
                    onMessage = { feedback = it }
                )
                activeNativeModule == NativeModuleRoute.HR -> HrScreen(
                    api = api,
                    onBack = { activeNativeModule = null },
                    onError = { handleError(it) },
                    onMessage = { feedback = it }
                )
                activeNativeModule == NativeModuleRoute.ASSETS -> AssetsScreen(
                    api = api,
                    onBack = { activeNativeModule = null },
                    onError = { handleError(it) },
                    onMessage = { feedback = it }
                )
                activeNativeModule == NativeModuleRoute.DOCUMENTS -> DocumentsScreen(
                    api = api,
                    onBack = { activeNativeModule = null },
                    onError = { handleError(it) },
                    onMessage = { feedback = it }
                )
                activeNativeModule == NativeModuleRoute.REPORTS -> ReportsScreen(
                    api = api,
                    onBack = { activeNativeModule = null },
                    onError = { handleError(it) }
                )
                activeNativeModule == NativeModuleRoute.ADMIN -> AdminScreen(
                    api = api,
                    onBack = { activeNativeModule = null },
                    onError = { handleError(it) },
                    onMessage = { feedback = it }
                )
                showNotesScreen -> NotesScreen(
                    api = api,
                    onBack = { showNotesScreen = false },
                    onQueueNote = { title, body, visibility ->
                        val payload = JSONObject()
                            .put("title", title)
                            .put("body", body)
                            .put("visibility", visibility)
                            .toString()
                        outbox.enqueue("/api/notes", payload)
                        outboxSnapshot = outbox.snapshot()
                        feedback = "Note enregistrée — synchronisation en cours…"
                        refreshAll()
                    },
                    onError = { handleError(it) },
                    onMessage = { feedback = it }
                )
                activeTab == MainTab.HOME -> HomeTab(
                    userName = userName,
                    userRole = userRole,
                    projects = projects,
                    tasks = tasks,
                    unreadAlerts = unreadCount,
                    bannerState = bannerState,
                    outboxCount = outboxSnapshot.size,
                    offlineBanner = offlineBanner,
                    feedback = feedback,
                    onRefresh = { refreshAll() },
                    onNavigate = { tab ->
                        selectedProject = null
                        activeTab = tab
                    },
                    onOpenProject = { proj ->
                        scope.launch {
                            runCatching {
                                selectedProject = api.fetchProjectDetail(proj.id)
                                activeTab = MainTab.PROJECTS
                            }.onFailure { handleError(it) }
                        }
                    },
                    onOpenNativeModule = { route ->
                        activeNativeModule = route
                    },
                    onSaveNote = { text ->
                        val payload = JSONObject()
                            .put("title", "Note terrain")
                            .put("body", text.trim())
                            .put("visibility", "SHARED")
                            .toString()
                        outbox.enqueue("/api/notes", payload)
                        outboxSnapshot = outbox.snapshot()
                        feedback = "Note enregistrée — synchronisation en cours…"
                        refreshAll()
                    }
                )
                activeTab == MainTab.PROJECTS && selectedProject != null -> ProjectDetailScreen(
                    detail = selectedProject!!,
                    api = api,
                    onBack = {
                        selectedProject = null
                        refreshAll()
                    },
                    onRefreshDetail = { id ->
                        scope.launch {
                            runCatching { selectedProject = api.fetchProjectDetail(id) }
                                .onFailure { handleError(it) }
                        }
                    },
                    onError = { handleError(it) },
                    onMessage = { feedback = it }
                )
                activeTab == MainTab.PROJECTS -> ProjectsTab(
                    projects = projects,
                    onRefresh = { refreshAll() },
                    onSelectProject = { proj ->
                        scope.launch {
                            runCatching { selectedProject = api.fetchProjectDetail(proj.id) }
                                .onFailure { handleError(it) }
                        }
                    }
                )
                activeTab == MainTab.TASKS -> TasksTab(
                    tasks = tasks,
                    onRefresh = { refreshAll() },
                    onTransition = { taskId, nextStatus ->
                        scope.launch {
                            runCatching {
                                api.updateTaskStatus(
                                    taskId = taskId,
                                    status = nextStatus,
                                    blockerReason = if (nextStatus == "BLOCKED") "Blocage signalé depuis l’application mobile." else null
                                )
                                tasks = api.fetchTasks()
                                feedback = "Tâche mise à jour (${taskStatusFr(nextStatus)})."
                            }.onFailure { handleError(it) }
                        }
                    }
                )
                activeTab == MainTab.ALERTS -> AlertsTab(
                    notifications = notifications,
                    prefs = notifPrefs,
                    checking = checkingAlerts,
                    hasSystemPermission = NotificationScheduler.hasSystemPermission(context),
                    onRefresh = { refreshAll() },
                    onRunChecks = {
                        if (checkingAlerts) return@AlertsTab
                        scope.launch {
                            checkingAlerts = true
                            runCatching {
                                val (created, scanned) = api.runMonitoringChecks()
                                notifications = api.fetchNotifications()
                                feedback = "Contrôle terminé : $created alerte(s) sur $scanned vérifiée(s)."
                            }.onFailure { handleError(it) }
                            checkingAlerts = false
                        }
                    },
                    onOpenModule = { moduleKey -> navigateToLinkedModule(moduleKey) },
                    onSavePrefs = { updated ->
                        scope.launch {
                            runCatching {
                                api.saveNotificationPreferences(updated)
                                notifPrefs = updated
                                feedback = "Préférences de notification enregistrées."
                            }.onFailure { handleError(it) }
                        }
                    },
                    onMarkRead = { id ->
                        scope.launch {
                            runCatching {
                                api.markNotificationRead(id)
                                notifications = api.fetchNotifications()
                            }.onFailure { handleError(it) }
                        }
                    },
                    onMarkAllRead = {
                        scope.launch {
                            runCatching {
                                api.markAllNotificationsRead()
                                notifications = api.fetchNotifications()
                            }.onFailure { handleError(it) }
                        }
                    }
                )
                activeTab == MainTab.MODULES -> ModulesTab(
                    onOpenNativeProjects = {
                        selectedProject = null
                        activeTab = MainTab.PROJECTS
                    },
                    onOpenNativeNotes = { showNotesScreen = true },
                    onOpenNativeModule = { route ->
                        activeNativeModule = route
                    },
                    onOpenProfile = { activeTab = MainTab.PROFILE }
                )
                activeTab == MainTab.PROFILE -> ProfileTab(
                    userName = userName,
                    userRole = userRole,
                    bannerState = bannerState,
                    outboxItems = outboxSnapshot,
                    feedback = feedback,
                    onSyncAll = { refreshAll() },
                    onRetryItem = { id ->
                        scope.launch {
                            isSyncing = true
                            val result = outbox.retrySingle(id) { item ->
                                api.postWithIdempotencyResult(item.path, item.payloadJson, item.idempotencyKey)
                            }
                            outboxSnapshot = outbox.snapshot()
                            feedback = if (result.ok) "Opération synchronisée." else (result.error ?: "Échec de l’envoi.")
                            isSyncing = false
                        }
                    },
                    onRemoveItem = { id ->
                        outbox.remove(id)
                        outboxSnapshot = outbox.snapshot()
                        feedback = "Élément retiré de la file locale."
                    },
                    canManageServer = canManageServer,
                    onChangePassword = { currentPwd, newPwd ->
                        api.changePassword(currentPwd, newPwd)
                    },
                    onOpenServerSettings = onOpenServerSettings,
                    onLogout = onLogout
                )
            }
        }
    }
    }
}

private enum class NativeModuleRoute {
    CONTRACTS, CRM, APPROVALS, CALENDAR, FINANCE, STOCK, HR, ASSETS, DOCUMENTS, REPORTS, ADMIN
}

private data class ModuleDirectoryEntry(
    val title: String,
    val subtitle: String,
    val iconRes: Int,
    val tint: Color,
    val route: NativeModuleRoute? = null,
    val isNativeProjects: Boolean = false,
    val isNativeNotes: Boolean = false
)

@Composable
private fun ModulesTab(
    onOpenNativeProjects: () -> Unit,
    onOpenNativeNotes: () -> Unit,
    onOpenNativeModule: (NativeModuleRoute) -> Unit,
    onOpenProfile: () -> Unit
) {
    var query by remember { mutableStateOf("") }
    val allGroups = remember {
        listOf(
            "OPÉRATIONS & TERRAIN" to listOf(
                ModuleDirectoryEntry("Chantiers", "Phases, qualité & photos", R.drawable.ic_nav_projects, RvtAccentText, isNativeProjects = true),
                ModuleDirectoryEntry("Agenda", "Visites & planning", R.drawable.ic_mod_calendar, RvtGold, route = NativeModuleRoute.CALENDAR),
                ModuleDirectoryEntry("Contrats", "Accords & échéances", R.drawable.ic_mod_contracts, RvtAccentText, route = NativeModuleRoute.CONTRACTS),
                ModuleDirectoryEntry("Clients & CRM", "Clients & fournisseurs", R.drawable.ic_mod_crm, RvtSuccess, route = NativeModuleRoute.CRM),
                ModuleDirectoryEntry("Approbations", "Validations en direct", R.drawable.ic_mod_approvals, RvtWarning, route = NativeModuleRoute.APPROVALS),
                ModuleDirectoryEntry("Notes terrain", "Observations hors ligne", R.drawable.ic_mod_notes, RvtGold, isNativeNotes = true)
            ),
            "GESTION & RESSOURCES" to listOf(
                ModuleDirectoryEntry("Finance", "Devis, factures & caisse", R.drawable.ic_mod_finance, RvtGold, route = NativeModuleRoute.FINANCE),
                ModuleDirectoryEntry("Stock & Achats", "Articles & mouvements", R.drawable.ic_mod_stock, RvtWarning, route = NativeModuleRoute.STOCK),
                ModuleDirectoryEntry("RH & Congés", "Équipes & absences", R.drawable.ic_mod_hr, RvtSuccess, route = NativeModuleRoute.HR),
                ModuleDirectoryEntry("Parc matériel", "Véhicules & entretien", R.drawable.ic_mod_assets, RvtAccentText, route = NativeModuleRoute.ASSETS),
                ModuleDirectoryEntry("Documents", "Dossiers & archives", R.drawable.ic_mod_documents, RvtGold, route = NativeModuleRoute.DOCUMENTS)
            ),
            "PILOTAGE & SYSTÈME" to listOf(
                ModuleDirectoryEntry("Rapports", "Rentabilité & KPI", R.drawable.ic_mod_reports, RvtSuccess, route = NativeModuleRoute.REPORTS),
                ModuleDirectoryEntry("Administration", "Accès, audit & backup", R.drawable.ic_mod_admin, RvtAccentText, route = NativeModuleRoute.ADMIN)
            )
        )
    }

    val normalized = query.trim().lowercase(Locale.FRENCH)
    val visibleGroups = remember(allGroups, normalized) {
        if (normalized.isBlank()) allGroups
        else allGroups.mapNotNull { (title, items) ->
            val matched = items.filter {
                it.title.lowercase(Locale.FRENCH).contains(normalized) ||
                    it.subtitle.lowercase(Locale.FRENCH).contains(normalized)
            }
            if (matched.isEmpty()) null else title to matched
        }
    }

    LazyColumn(
        modifier = Modifier
            .fillMaxSize()
            .padding(horizontal = 16.dp),
        contentPadding = PaddingValues(top = 18.dp, bottom = 26.dp),
        verticalArrangement = Arrangement.spacedBy(14.dp)
    ) {
        item {
            Row(
                modifier = Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.SpaceBetween,
                verticalAlignment = Alignment.CenterVertically
            ) {
                Column(modifier = Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(3.dp)) {
                    Text(
                        "SUITE ENTREPRISE",
                        color = RvtAccentText,
                        fontSize = 9.5.sp,
                        fontWeight = FontWeight.Bold,
                        letterSpacing = 1.6.sp
                    )
                    Text(
                        "Modules ERP",
                        color = RvtTextPrimary,
                        fontSize = 25.sp,
                        fontWeight = FontWeight.Bold,
                        letterSpacing = (-0.5).sp
                    )
                    Text(
                        "13 modules opérationnels connectés à votre société.",
                        color = RvtTextSecondary,
                        fontSize = 12.sp
                    )
                }
                Box(
                    modifier = Modifier
                        .size(44.dp)
                        .clip(RoundedCornerShape(14.dp))
                        .background(Color(0xFF1E1526))
                        .border(1.dp, RvtBorder, RoundedCornerShape(14.dp))
                        .clickable(onClick = onOpenProfile),
                    contentAlignment = Alignment.Center
                ) {
                    Icon(
                        painter = painterResource(id = R.drawable.ic_settings),
                        contentDescription = "Profil et paramètres",
                        tint = RvtAccentText,
                        modifier = Modifier.size(21.dp)
                    )
                }
            }
        }

        item {
            ModuleSearchField(
                query = query,
                onQueryChange = { query = it },
                placeholder = "Rechercher un module (finance, stock, RH…)"
            )
        }

        if (visibleGroups.isEmpty()) {
            item {
                EmptyStateCard(
                    title = "Aucun module trouvé",
                    subtitle = "Essayez un autre mot-clé comme finance, chantier ou stock."
                )
            }
        } else {
            visibleGroups.forEach { (groupTitle, modules) ->
                item(key = "hdr_$groupTitle") {
                    SectionHeader(
                        eyebrow = "DOMAINE",
                        title = groupTitle.lowercase(Locale.FRENCH).replaceFirstChar { it.uppercase() }
                            .replace("crm", "CRM")
                            .replace("rh", "RH"),
                        modifier = Modifier.padding(top = 6.dp)
                    )
                }
                val rows = modules.chunked(2)
                items(rows, key = { row -> row.joinToString("_") { it.title } }) { pair ->
                    Row(
                        modifier = Modifier.fillMaxWidth(),
                        horizontalArrangement = Arrangement.spacedBy(10.dp)
                    ) {
                        pair.forEach { entry ->
                            ModuleGridTile(
                                entry = entry,
                                modifier = Modifier.weight(1f),
                                onClick = {
                                    when {
                                        entry.isNativeProjects -> onOpenNativeProjects()
                                        entry.isNativeNotes -> onOpenNativeNotes()
                                        entry.route != null -> onOpenNativeModule(entry.route)
                                    }
                                }
                            )
                        }
                        if (pair.size == 1) {
                            Spacer(modifier = Modifier.weight(1f))
                        }
                    }
                }
            }
        }

        item {
            Spacer(Modifier.height(4.dp))
            GlassCard(elevated = true, onClick = onOpenProfile, shapeRadius = 18.dp) {
                Row(
                    modifier = Modifier
                        .fillMaxWidth()
                        .padding(horizontal = 16.dp, vertical = 14.dp),
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(12.dp)
                ) {
                    AccentIconBox(
                        iconRes = R.drawable.ic_nav_profile,
                        tint = RvtGold,
                        size = 40.dp,
                        iconSize = 20.dp
                    )
                    Column(modifier = Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(2.dp)) {
                        Text("Compte & Synchronisation", color = RvtTextPrimary, fontSize = 13.5.sp, fontWeight = FontWeight.SemiBold)
                        Text("Mot de passe, file hors ligne et paramètres", color = RvtTextSecondary, fontSize = 11.5.sp)
                    }
                    Icon(
                        painter = painterResource(id = R.drawable.ic_chevron_right),
                        contentDescription = null,
                        tint = RvtTextSecondary,
                        modifier = Modifier.size(20.dp)
                    )
                }
            }
        }
    }
}

@Composable
private fun ModuleGridTile(
    entry: ModuleDirectoryEntry,
    modifier: Modifier = Modifier,
    onClick: () -> Unit
) {
    GlassCard(
        modifier = modifier,
        elevated = true,
        shapeRadius = 18.dp,
        onClick = onClick
    ) {
        Column(
            modifier = Modifier
                .fillMaxWidth()
                .padding(14.dp),
            verticalArrangement = Arrangement.spacedBy(10.dp)
        ) {
            Row(
                modifier = Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.SpaceBetween,
                verticalAlignment = Alignment.Top
            ) {
                AccentIconBox(
                    iconRes = entry.iconRes,
                    tint = entry.tint,
                    size = 40.dp,
                    iconSize = 20.dp,
                    cornerRadius = 12.dp
                )
                Icon(
                    painter = painterResource(id = R.drawable.ic_chevron_right),
                    contentDescription = null,
                    tint = RvtTextSecondary.copy(alpha = 0.65f),
                    modifier = Modifier.size(18.dp)
                )
            }
            Column(verticalArrangement = Arrangement.spacedBy(2.dp)) {
                Text(
                    entry.title,
                    color = RvtTextPrimary,
                    fontSize = 14.sp,
                    fontWeight = FontWeight.SemiBold,
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis
                )
                Text(
                    entry.subtitle,
                    color = RvtTextSecondary,
                    fontSize = 11.sp,
                    maxLines = 2,
                    lineHeight = 14.sp,
                    overflow = TextOverflow.Ellipsis
                )
            }
        }
    }
}

@Composable
private fun SyncStatusStrip(state: SyncBannerState, pendingCount: Int, onClick: () -> Unit) {
    val (label, color) = when (state) {
        SyncBannerState.SYNCED -> "Synchronisé en direct" to RvtSuccess
        SyncBannerState.SYNCING -> "Synchronisation en cours…" to RvtAccentText
        SyncBannerState.PENDING -> "$pendingCount opération(s) en attente d’envoi" to RvtWarning
        SyncBannerState.CONFLICT -> "Conflit détecté ($pendingCount)" to RvtDanger
        SyncBannerState.FAILED -> "Échec de synchronisation ($pendingCount)" to RvtDanger
    }
    GlassCard(onClick = onClick, shapeRadius = 14.dp) {
        Row(
            modifier = Modifier
                .fillMaxWidth()
                .padding(horizontal = 14.dp, vertical = 10.dp),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.SpaceBetween
        ) {
            Row(
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(9.dp)
            ) {
                Box(
                    modifier = Modifier
                        .size(8.dp)
                        .clip(CircleShape)
                        .background(color)
                )
                Text(label, color = RvtTextPrimary, fontSize = 12.sp, fontWeight = FontWeight.Medium)
            }
            Icon(
                painter = painterResource(id = R.drawable.ic_sync),
                contentDescription = "Synchroniser",
                tint = color,
                modifier = Modifier.size(16.dp)
            )
        }
    }
}

@Composable
private fun HomeTab(
    userName: String,
    userRole: String,
    projects: List<ProjectSummaryDto>,
    tasks: List<TaskItemDto>,
    unreadAlerts: Int,
    bannerState: SyncBannerState,
    outboxCount: Int,
    offlineBanner: String,
    feedback: String,
    onRefresh: () -> Unit,
    onNavigate: (MainTab) -> Unit,
    onOpenProject: (ProjectSummaryDto) -> Unit,
    onOpenNativeModule: (NativeModuleRoute) -> Unit,
    onSaveNote: (String) -> Unit
) {
    var noteText by remember { mutableStateOf("") }
    val firstName = remember(userName) {
        userName.trim().split(Regex("\\s+")).firstOrNull()?.takeIf { it.isNotBlank() } ?: "Équipe"
    }
    val todayLabel = remember {
        LocalDate.now()
            .format(DateTimeFormatter.ofPattern("EEEE d MMMM", Locale.FRENCH))
            .replaceFirstChar { it.uppercase() }
    }
    val openTasksCount = tasks.count { it.status != "DONE" }
    val blockedTasksCount = tasks.count { it.status == "BLOCKED" }
    val activeProjects = projects.filter { it.status == "IN_PROGRESS" || it.status == "QUALITY_CHECK" }
    val avgProgress = if (activeProjects.isNotEmpty()) {
        activeProjects.map { it.progressPercent.coerceIn(0, 100) }.average().toInt()
    } else if (projects.isNotEmpty()) {
        projects.map { it.progressPercent.coerceIn(0, 100) }.average().toInt()
    } else 0

    LazyColumn(
        modifier = Modifier
            .fillMaxSize()
            .padding(horizontal = 16.dp),
        contentPadding = PaddingValues(top = 16.dp, bottom = 24.dp),
        verticalArrangement = Arrangement.spacedBy(15.dp)
    ) {
        item {
            Row(
                modifier = Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.SpaceBetween,
                verticalAlignment = Alignment.CenterVertically
            ) {
                Row(
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(10.dp),
                    modifier = Modifier.weight(1f)
                ) {
                    Image(
                        painter = painterResource(id = R.drawable.ic_brand_mark),
                        contentDescription = "REVÊTEMENT",
                        modifier = Modifier.size(34.dp)
                    )
                    Column(verticalArrangement = Arrangement.spacedBy(1.dp)) {
                        Text(
                            text = "Bonjour, $firstName",
                            color = RvtTextPrimary,
                            fontSize = 19.sp,
                            fontWeight = FontWeight.Bold,
                            maxLines = 1,
                            overflow = TextOverflow.Ellipsis
                        )
                        Text(
                            text = "${roleLabelFr(userRole)} · $todayLabel",
                            color = RvtTextSecondary,
                            fontSize = 11.5.sp,
                            maxLines = 1,
                            overflow = TextOverflow.Ellipsis
                        )
                    }
                }
                UserInitialsAvatar(
                    name = userName,
                    size = 42.dp,
                    onClick = { onNavigate(MainTab.PROFILE) }
                )
            }
        }

        item {
            val heroShape = RoundedCornerShape(24.dp)
            Box(
                modifier = Modifier
                    .fillMaxWidth()
                    .clip(heroShape)
                    .background(
                        Brush.linearGradient(
                            listOf(Color(0xFF421730), Color(0xFF231526), Color(0xFF130F1B))
                        )
                    )
                    .border(
                        1.dp,
                        Brush.linearGradient(
                            listOf(RvtAccentText.copy(alpha = 0.45f), RvtBorder.copy(alpha = 0.6f), RvtGold.copy(alpha = 0.3f))
                        ),
                        heroShape
                    )
                    .padding(20.dp)
            ) {
                Row(
                    modifier = Modifier.fillMaxWidth(),
                    horizontalArrangement = Arrangement.SpaceBetween,
                    verticalAlignment = Alignment.CenterVertically
                ) {
                    Column(
                        modifier = Modifier.weight(1f),
                        verticalArrangement = Arrangement.spacedBy(8.dp)
                    ) {
                        BrandPillBadge("Pilotage global")
                        Text(
                            text = "${activeProjects.size} chantier${if (activeProjects.size > 1) "s" else ""} en cours",
                            color = RvtTextPrimary,
                            fontSize = 20.sp,
                            fontWeight = FontWeight.Bold,
                            letterSpacing = (-0.3).sp
                        )
                        Text(
                            text = when {
                                blockedTasksCount > 0 -> "$blockedTasksCount tâche(s) bloquée(s) à débloquer"
                                openTasksCount > 0 -> "$openTasksCount tâche(s) active(s) sur ${projects.size} dossier(s)"
                                else -> "Toutes les tâches prioritaires sont à jour"
                            },
                            color = if (blockedTasksCount > 0) RvtWarning else RvtTextSecondary,
                            fontSize = 12.sp,
                            lineHeight = 16.sp
                        )
                    }
                    Spacer(Modifier.width(12.dp))
                    ProgressRingIndicator(
                        percent = avgProgress,
                        size = 76.dp,
                        strokeWidth = 7.dp
                    )
                }
            }
        }

        if (offlineBanner.isNotBlank()) {
            item {
                Card(
                    modifier = Modifier.fillMaxWidth(),
                    shape = RoundedCornerShape(14.dp),
                    colors = CardDefaults.cardColors(containerColor = Color(0xFF2B111A)),
                    border = BorderStroke(1.dp, RvtDanger.copy(alpha = 0.55f))
                ) {
                    Row(
                        modifier = Modifier.padding(12.dp),
                        verticalAlignment = Alignment.CenterVertically,
                        horizontalArrangement = Arrangement.spacedBy(10.dp)
                    ) {
                        Icon(
                            painter = painterResource(id = R.drawable.ic_warning),
                            contentDescription = null,
                            tint = RvtDanger,
                            modifier = Modifier.size(18.dp)
                        )
                        Text(offlineBanner, color = RvtTextPrimary, fontSize = 12.sp, modifier = Modifier.weight(1f))
                    }
                }
            }
        }

        item {
            SyncStatusStrip(state = bannerState, pendingCount = outboxCount, onClick = onRefresh)
        }

        item {
            Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
                Row(modifier = Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                    KpiCard(
                        label = "Chantiers actifs",
                        value = "${activeProjects.size}",
                        accent = RvtAccentText,
                        iconRes = R.drawable.ic_nav_projects,
                        modifier = Modifier.weight(1f)
                    ) { onNavigate(MainTab.PROJECTS) }
                    KpiCard(
                        label = "Tâches ouvertes",
                        value = "$openTasksCount",
                        accent = RvtGold,
                        iconRes = R.drawable.ic_nav_tasks,
                        modifier = Modifier.weight(1f)
                    ) { onNavigate(MainTab.TASKS) }
                }
                Row(modifier = Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                    KpiCard(
                        label = "Alertes non lues",
                        value = "$unreadAlerts",
                        accent = if (unreadAlerts > 0) RvtWarning else RvtSuccess,
                        iconRes = R.drawable.ic_nav_alerts,
                        modifier = Modifier.weight(1f)
                    ) { onNavigate(MainTab.ALERTS) }
                    KpiCard(
                        label = "File hors ligne",
                        value = "$outboxCount",
                        accent = if (outboxCount > 0) RvtWarning else RvtSuccess,
                        iconRes = R.drawable.ic_sync,
                        modifier = Modifier.weight(1f)
                    ) { onNavigate(MainTab.PROFILE) }
                }
            }
        }

        item {
            Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
                SectionHeader(
                    eyebrow = "RACCOURCIS",
                    title = "Accès rapides",
                    actionLabel = "Tous",
                    onAction = { onNavigate(MainTab.MODULES) }
                )
                Row(
                    modifier = Modifier.fillMaxWidth(),
                    horizontalArrangement = Arrangement.spacedBy(8.dp)
                ) {
                    val shortcuts = listOf(
                        Triple("Finance", R.drawable.ic_mod_finance, NativeModuleRoute.FINANCE),
                        Triple("Valider", R.drawable.ic_mod_approvals, NativeModuleRoute.APPROVALS),
                        Triple("Agenda", R.drawable.ic_mod_calendar, NativeModuleRoute.CALENDAR),
                        Triple("Archive", R.drawable.ic_mod_documents, NativeModuleRoute.DOCUMENTS)
                    )
                    shortcuts.forEach { (label, iconRes, route) ->
                        GlassCard(
                            modifier = Modifier.weight(1f),
                            elevated = false,
                            shapeRadius = 15.dp,
                            onClick = { onOpenNativeModule(route) }
                        ) {
                            Column(
                                modifier = Modifier
                                    .fillMaxWidth()
                                    .padding(vertical = 12.dp, horizontal = 6.dp),
                                horizontalAlignment = Alignment.CenterHorizontally,
                                verticalArrangement = Arrangement.spacedBy(6.dp)
                            ) {
                                AccentIconBox(
                                    iconRes = iconRes,
                                    tint = RvtAccentText,
                                    size = 34.dp,
                                    iconSize = 17.dp,
                                    cornerRadius = 10.dp
                                )
                                Text(
                                    label,
                                    color = RvtTextPrimary,
                                    fontSize = 11.sp,
                                    fontWeight = FontWeight.Medium,
                                    maxLines = 1,
                                    overflow = TextOverflow.Ellipsis
                                )
                            }
                        }
                    }
                }
            }
        }

        if (activeProjects.isNotEmpty()) {
            item {
                Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
                    SectionHeader(
                        eyebrow = "PORTFOLIO",
                        title = "Chantiers en cours",
                        actionLabel = "Voir tout",
                        onAction = { onNavigate(MainTab.PROJECTS) }
                    )
                    LazyRow(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                        items(activeProjects.take(5), key = { it.id }) { proj ->
                            GlassCard(
                                modifier = Modifier.width(248.dp),
                                elevated = true,
                                shapeRadius = 18.dp,
                                onClick = { onOpenProject(proj) }
                            ) {
                                Column(
                                    modifier = Modifier.padding(15.dp),
                                    verticalArrangement = Arrangement.spacedBy(9.dp)
                                ) {
                                    Row(
                                        modifier = Modifier.fillMaxWidth(),
                                        horizontalArrangement = Arrangement.SpaceBetween,
                                        verticalAlignment = Alignment.CenterVertically
                                    ) {
                                        Text(
                                            proj.reference,
                                            color = RvtAccentText,
                                            fontSize = 10.5.sp,
                                            fontWeight = FontWeight.Bold
                                        )
                                        Text(
                                            "${proj.progressPercent.coerceIn(0, 100)}%",
                                            color = RvtGold,
                                            fontSize = 12.5.sp,
                                            fontWeight = FontWeight.Bold,
                                            style = MaterialTheme.typography.labelLarge.copy(fontFeatureSettings = "tnum")
                                        )
                                    }
                                    Column(verticalArrangement = Arrangement.spacedBy(2.dp)) {
                                        Text(
                                            proj.name,
                                            color = RvtTextPrimary,
                                            fontSize = 14.sp,
                                            fontWeight = FontWeight.SemiBold,
                                            maxLines = 1,
                                            overflow = TextOverflow.Ellipsis
                                        )
                                        Text(
                                            proj.customerName,
                                            color = RvtTextSecondary,
                                            fontSize = 11.5.sp,
                                            maxLines = 1,
                                            overflow = TextOverflow.Ellipsis
                                        )
                                    }
                                    GradientProgressBar(percent = proj.progressPercent, height = 6.dp)
                                    Text(
                                        "Échéance ${proj.dueDate}",
                                        color = RvtTextSecondary,
                                        fontSize = 10.5.sp
                                    )
                                }
                            }
                        }
                    }
                }
            }
        }

        item {
            SectionHeader(
                eyebrow = "PRIORITÉS",
                title = "Tâches à suivre",
                actionLabel = "Ouvrir",
                onAction = { onNavigate(MainTab.TASKS) }
            )
        }

        val topTasks = tasks.filter { it.status != "DONE" }.take(3)
        if (topTasks.isEmpty()) {
            item {
                EmptyStateCard(
                    title = "Aucune tâche en attente",
                    subtitle = "Toutes les interventions actives sont terminées."
                )
            }
        } else {
            items(topTasks, key = { it.id }) { t ->
                val stripeColor = when (t.status) {
                    "BLOCKED" -> RvtDanger
                    "IN_PROGRESS" -> RvtAccentBright
                    else -> RvtGold
                }
                GlassCard(
                    onClick = { onNavigate(MainTab.TASKS) },
                    shapeRadius = 16.dp
                ) {
                    Row(
                        modifier = Modifier
                            .fillMaxWidth()
                            .height(IntrinsicSize.Min),
                        verticalAlignment = Alignment.CenterVertically
                    ) {
                        Box(
                            modifier = Modifier
                                .width(4.dp)
                                .fillMaxHeight()
                                .background(stripeColor)
                        )
                        Column(
                            modifier = Modifier
                                .weight(1f)
                                .padding(horizontal = 14.dp, vertical = 12.dp),
                            verticalArrangement = Arrangement.spacedBy(3.dp)
                        ) {
                            Text(
                                t.title,
                                color = RvtTextPrimary,
                                fontWeight = FontWeight.SemiBold,
                                fontSize = 13.5.sp,
                                maxLines = 1,
                                overflow = TextOverflow.Ellipsis
                            )
                            Text(
                                "${taskStatusFr(t.status)} · ${t.dueDate}" +
                                    if (!t.projectName.isNullOrBlank()) " · ${t.projectName}" else "",
                                color = RvtTextSecondary,
                                fontSize = 11.5.sp,
                                maxLines = 1,
                                overflow = TextOverflow.Ellipsis
                            )
                        }
                        Icon(
                            painter = painterResource(id = R.drawable.ic_chevron_right),
                            contentDescription = null,
                            tint = RvtTextSecondary.copy(alpha = 0.7f),
                            modifier = Modifier
                                .padding(end = 12.dp)
                                .size(18.dp)
                        )
                    }
                }
            }
        }

        item {
            GlassCard(elevated = false, shapeRadius = 20.dp) {
                Column(modifier = Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
                    Row(
                        verticalAlignment = Alignment.CenterVertically,
                        horizontalArrangement = Arrangement.spacedBy(8.dp)
                    ) {
                        AccentIconBox(
                            iconRes = R.drawable.ic_mod_notes,
                            tint = RvtGold,
                            size = 30.dp,
                            iconSize = 15.dp,
                            cornerRadius = 9.dp
                        )
                        Text(
                            "Note terrain rapide",
                            color = RvtTextPrimary,
                            fontSize = 14.sp,
                            fontWeight = FontWeight.SemiBold
                        )
                    }
                    OutlinedTextField(
                        value = noteText,
                        onValueChange = { noteText = it },
                        placeholder = { Text("Ex. Support sec, début primaire zone A…", fontSize = 12.5.sp) },
                        minLines = 2,
                        shape = RoundedCornerShape(13.dp),
                        modifier = Modifier.fillMaxWidth(),
                        colors = rvtInputColors()
                    )
                    Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                        GradientPrimaryButton(
                            text = "Enregistrer",
                            enabled = noteText.isNotBlank(),
                            height = 42.dp,
                            onClick = {
                                if (noteText.isNotBlank()) {
                                    onSaveNote(noteText)
                                    noteText = ""
                                }
                            },
                            modifier = Modifier.weight(1f)
                        )
                        OutlinedButton(
                            onClick = onRefresh,
                            shape = RoundedCornerShape(13.dp),
                            border = BorderStroke(1.dp, RvtBorder),
                            modifier = Modifier.height(42.dp)
                        ) {
                            Text("Actualiser", color = RvtTextPrimary, fontSize = 12.5.sp)
                        }
                    }
                    if (feedback.isNotBlank()) {
                        Text(feedback, color = RvtAccentText, fontSize = 11.5.sp)
                    }
                }
            }
        }
    }
}

@Composable
private fun KpiCard(
    label: String,
    value: String,
    accent: Color,
    iconRes: Int,
    modifier: Modifier = Modifier,
    onClick: () -> Unit
) {
    GlassCard(
        modifier = modifier,
        elevated = true,
        shapeRadius = 20.dp,
        onClick = onClick
    ) {
        Column(
            modifier = Modifier.padding(horizontal = 15.dp, vertical = 14.dp),
            verticalArrangement = Arrangement.spacedBy(9.dp)
        ) {
            Row(
                modifier = Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.SpaceBetween,
                verticalAlignment = Alignment.CenterVertically
            ) {
                AccentIconBox(
                    iconRes = iconRes,
                    tint = accent,
                    size = 34.dp,
                    iconSize = 17.dp,
                    cornerRadius = 11.dp
                )
                Box(
                    Modifier
                        .width(20.dp)
                        .height(3.dp)
                        .clip(RoundedCornerShape(4.dp))
                        .background(Brush.horizontalGradient(listOf(accent, accent.copy(alpha = 0.12f))))
                )
            }
            Column(verticalArrangement = Arrangement.spacedBy(2.dp)) {
                Text(
                    value,
                    color = RvtTextPrimary,
                    fontSize = 27.sp,
                    fontWeight = FontWeight.Bold,
                    letterSpacing = (-0.6).sp,
                    style = MaterialTheme.typography.headlineMedium.copy(fontFeatureSettings = "tnum")
                )
                Text(
                    label,
                    color = RvtTextSecondary,
                    fontSize = 11.sp,
                    fontWeight = FontWeight.Medium,
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis
                )
            }
        }
    }
}

@Composable
private fun ProjectsTab(
    projects: List<ProjectSummaryDto>,
    onRefresh: () -> Unit,
    onSelectProject: (ProjectSummaryDto) -> Unit
) {
    var query by remember { mutableStateOf("") }
    var statusFilter by remember { mutableStateOf("ALL") }
    val normalizedQuery = query.trim()
    val filteredProjects = remember(projects, normalizedQuery, statusFilter) {
        projects.filter { project ->
            val matchesStatus = when (statusFilter) {
                "ACTIVE" -> project.status == "IN_PROGRESS" || project.status == "QUALITY_CHECK"
                "PLANNED" -> project.status == "PLANNED" || project.status == "APPROVED" || project.status == "QUOTED"
                "DONE" -> project.status == "COMPLETED" || project.status == "ARCHIVED"
                else -> true
            }
            matchesStatus && (normalizedQuery.isBlank() ||
                listOf(project.reference, project.name, project.customerName, project.siteAddress)
                    .any { it.contains(normalizedQuery, ignoreCase = true) })
        }
    }
    val activeCount = projects.count { it.status == "IN_PROGRESS" || it.status == "QUALITY_CHECK" }
    val doneCount = projects.count { it.status == "COMPLETED" }

    LazyColumn(
        modifier = Modifier
            .fillMaxSize()
            .padding(horizontal = 16.dp),
        contentPadding = PaddingValues(top = 18.dp, bottom = 24.dp),
        verticalArrangement = Arrangement.spacedBy(12.dp)
    ) {
        item {
            Row(
                modifier = Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.SpaceBetween,
                verticalAlignment = Alignment.CenterVertically
            ) {
                Column(verticalArrangement = Arrangement.spacedBy(3.dp)) {
                    Text("PORTFOLIO TERRAIN", color = RvtAccentText, fontSize = 9.5.sp, fontWeight = FontWeight.Bold, letterSpacing = 1.6.sp)
                    Text("Chantiers", color = RvtTextPrimary, fontSize = 25.sp, fontWeight = FontWeight.Bold, letterSpacing = (-0.5).sp)
                    Text(
                        "${filteredProjects.size} affiché(s) sur ${projects.size} dossier(s)",
                        color = RvtTextSecondary,
                        fontSize = 12.sp
                    )
                }
                Box(
                    modifier = Modifier
                        .size(42.dp)
                        .clip(RoundedCornerShape(13.dp))
                        .background(Color(0xFF1D1524))
                        .border(1.dp, RvtBorder, RoundedCornerShape(13.dp))
                        .clickable(onClick = onRefresh),
                    contentAlignment = Alignment.Center
                ) {
                    Icon(
                        painter = painterResource(id = R.drawable.ic_sync),
                        contentDescription = "Actualiser les chantiers",
                        tint = RvtAccentText,
                        modifier = Modifier.size(20.dp)
                    )
                }
            }
        }
        item {
            Row(modifier = Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                KpiMiniTile("Total dossiers", "${projects.size}", Modifier.weight(1f), RvtTextPrimary)
                KpiMiniTile("En cours", "$activeCount", Modifier.weight(1f), RvtAccentText)
                KpiMiniTile("Terminés", "$doneCount", Modifier.weight(1f), RvtSuccess)
            }
        }
        item {
            ModuleSearchField(
                query = query,
                onQueryChange = { query = it },
                placeholder = "Référence, client, chantier ou adresse…"
            )
        }
        item {
            ModuleFilterChips(
                options = listOf(
                    "ALL" to "Tous",
                    "ACTIVE" to "En cours",
                    "PLANNED" to "Planifiés",
                    "DONE" to "Terminés"
                ),
                selected = statusFilter,
                onSelect = { statusFilter = it }
            )
        }
        if (filteredProjects.isEmpty()) {
            item {
                EmptyStateCard(
                    title = if (projects.isEmpty()) "Aucun chantier disponible" else "Aucun résultat",
                    subtitle = if (projects.isEmpty()) "Les chantiers créés sur le serveur apparaîtront ici."
                    else "Modifiez votre recherche ou vos filtres de statut."
                )
            }
        } else {
            items(filteredProjects, key = { it.id }) { p ->
                val statusColor = when (p.status) {
                    "IN_PROGRESS", "QUALITY_CHECK" -> RvtAccentText
                    "COMPLETED" -> RvtSuccess
                    "ARCHIVED" -> RvtTextSecondary
                    else -> RvtGold
                }
                GlassCard(
                    elevated = true,
                    shapeRadius = 20.dp,
                    onClick = { onSelectProject(p) }
                ) {
                    Column(modifier = Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
                        Row(
                            modifier = Modifier.fillMaxWidth(),
                            horizontalArrangement = Arrangement.SpaceBetween,
                            verticalAlignment = Alignment.CenterVertically
                        ) {
                            Text(p.reference, color = RvtAccentText, fontSize = 11.sp, fontWeight = FontWeight.Bold, letterSpacing = 0.6.sp)
                            StatusBadge(projectStatusFr(p.status), statusColor)
                        }
                        Row(
                            modifier = Modifier.fillMaxWidth(),
                            horizontalArrangement = Arrangement.SpaceBetween,
                            verticalAlignment = Alignment.CenterVertically
                        ) {
                            Column(modifier = Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(2.dp)) {
                                Text(p.name, color = RvtTextPrimary, fontSize = 15.5.sp, fontWeight = FontWeight.SemiBold, maxLines = 1, overflow = TextOverflow.Ellipsis)
                                Text("${p.customerName} · ${p.surfaceM2.toInt()} m²", color = RvtTextSecondary, fontSize = 12.sp, maxLines = 1, overflow = TextOverflow.Ellipsis)
                            }
                            Spacer(Modifier.width(10.dp))
                            Text(
                                "${p.progressPercent.coerceIn(0, 100)}%",
                                color = RvtGold,
                                fontSize = 14.sp,
                                fontWeight = FontWeight.Bold,
                                style = MaterialTheme.typography.titleSmall.copy(fontFeatureSettings = "tnum")
                            )
                        }
                        GradientProgressBar(percent = p.progressPercent, height = 7.dp)
                        Row(
                            modifier = Modifier.fillMaxWidth(),
                            horizontalArrangement = Arrangement.SpaceBetween,
                            verticalAlignment = Alignment.CenterVertically
                        ) {
                            Text(
                                if (p.siteAddress.isNotBlank()) p.siteAddress else "Échéance ${p.dueDate}",
                                color = RvtTextSecondary,
                                fontSize = 11.sp,
                                maxLines = 1,
                                overflow = TextOverflow.Ellipsis,
                                modifier = Modifier.weight(1f)
                            )
                            Text("Éch. ${p.dueDate}", color = RvtTextSecondary.copy(alpha = 0.85f), fontSize = 11.sp)
                        }
                    }
                }
            }
        }
    }
}

@Composable
private fun ProjectDetailScreen(
    detail: ProjectDetailDto,
    api: ApiClient,
    onBack: () -> Unit,
    onRefreshDetail: (String) -> Unit,
    onError: (Throwable) -> Unit,
    onMessage: (String) -> Unit
) {
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    val photoQueue = remember { PhotoUploadQueue.shared(context) }
    var logSummary by remember { mutableStateOf("") }
    var logHours by remember { mutableStateOf("4") }
    var savingWorkLog by remember { mutableStateOf(false) }
    var workLogError by remember { mutableStateOf("") }
    var uploadingPhoto by remember { mutableStateOf(false) }

    var cameraPhotoFile by remember { mutableStateOf<File?>(null) }
    val cameraCapture = rememberLauncherForActivityResult(ActivityResultContracts.TakePicture()) { captured ->
        val photoFile = cameraPhotoFile
        cameraPhotoFile = null
        if (!captured || photoFile == null) {
            photoFile?.delete()
            return@rememberLauncherForActivityResult
        }
        scope.launch {
            uploadingPhoto = true
            try {
                val photoUri = FileProvider.getUriForFile(context, context.packageName + ".fileprovider", photoFile)
                val prepared = withContext(Dispatchers.IO) { formatPhotoPayload(context, photoUri) }
                if (prepared == null) {
                    onMessage("Photo invalide ou supérieure à 8 Mo.")
                    return@launch
                }
                val (fileName, mimeType, base64) = prepared
                val queued = uploadPhotoOrQueue(
                    api = api,
                    queue = photoQueue,
                    prepared = prepared,
                    title = "Photo ${detail.summary.reference}",
                    projectId = detail.summary.id,
                    projectLabel = "${detail.summary.reference} — ${detail.summary.name}"
                )
                onMessage(
                    if (queued) "Photo enregistrée hors ligne. Envoi automatique dès le retour d'Internet."
                    else "Photo haute résolution ajoutée au dossier chantier."
                )
            } catch (err: Exception) {
                onError(err)
            } finally {
                photoFile.delete()
                uploadingPhoto = false
            }
        }
    }

    val photoPicker = rememberLauncherForActivityResult(ActivityResultContracts.GetContent()) { uri: Uri? ->
        if (uri == null) return@rememberLauncherForActivityResult
        scope.launch {
            uploadingPhoto = true
            try {
                val prepared = withContext(Dispatchers.IO) { formatPhotoPayload(context, uri) }
                if (prepared == null) {
                    onMessage("Photo invalide ou supérieure à 8 Mo.")
                    return@launch
                }
                val (fileName, mimeType, base64) = prepared
                val queued = uploadPhotoOrQueue(
                    api = api,
                    queue = photoQueue,
                    prepared = prepared,
                    title = "Photo ${detail.summary.reference}",
                    projectId = detail.summary.id,
                    projectLabel = "${detail.summary.reference} — ${detail.summary.name}"
                )
                onMessage(
                    if (queued) "Photo enregistrée hors ligne. Envoi automatique dès le retour d'Internet."
                    else "Photo ajoutée au dossier chantier."
                )
            } catch (err: Exception) {
                onError(err)
            } finally {
                uploadingPhoto = false
            }
        }
    }

    LazyColumn(
        modifier = Modifier
            .fillMaxSize()
            .padding(horizontal = 16.dp),
        contentPadding = PaddingValues(vertical = 16.dp),
        verticalArrangement = Arrangement.spacedBy(12.dp)
    ) {
        item {
            ModuleTopBar(
                groupLabel = detail.summary.reference,
                title = detail.summary.name,
                onBack = onBack,
                onRefresh = { onRefreshDetail(detail.summary.id) }
            )
        }

        item {
            GlassCard(elevated = true, accentBorder = true, shapeRadius = 22.dp) {
                Column(modifier = Modifier.padding(18.dp), verticalArrangement = Arrangement.spacedBy(14.dp)) {
                    Row(
                        modifier = Modifier.fillMaxWidth(),
                        horizontalArrangement = Arrangement.SpaceBetween,
                        verticalAlignment = Alignment.CenterVertically
                    ) {
                        Column(modifier = Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(4.dp)) {
                            StatusBadge(projectStatusFr(detail.summary.status), RvtAccentText)
                            Text(detail.summary.customerName, color = RvtTextPrimary, fontSize = 15.sp, fontWeight = FontWeight.SemiBold)
                            Text(
                                "${detail.substrate} · ${detail.summary.surfaceM2.toInt()} m²",
                                color = RvtTextSecondary,
                                fontSize = 12.sp
                            )
                            if (detail.summary.siteAddress.isNotBlank()) {
                                Text(detail.summary.siteAddress, color = RvtTextSecondary, fontSize = 11.5.sp)
                            }
                        }
                        Spacer(Modifier.width(12.dp))
                        ProgressRingIndicator(percent = detail.summary.progressPercent, size = 72.dp, strokeWidth = 6.5.dp)
                    }
                    Row(modifier = Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                        GradientPrimaryButton(
                            text = if (uploadingPhoto) "Envoi…" else "Prendre photo",
                            leadingIcon = R.drawable.ic_camera,
                            enabled = !uploadingPhoto,
                            height = 44.dp,
                            onClick = {
                                try {
                                    val cameraDirectory = File(context.cacheDir, "camera").apply { mkdirs() }
                                    val photoFile = File.createTempFile("revetement_site_", ".jpg", cameraDirectory)
                                    cameraPhotoFile = photoFile
                                    val photoUri = FileProvider.getUriForFile(context, context.packageName + ".fileprovider", photoFile)
                                    cameraCapture.launch(photoUri)
                                } catch (err: Exception) {
                                    cameraPhotoFile?.delete()
                                    cameraPhotoFile = null
                                    onError(err)
                                }
                            },
                            modifier = Modifier.weight(1f)
                        )
                        OutlinedButton(
                            onClick = { photoPicker.launch("image/*") },
                            enabled = !uploadingPhoto,
                            shape = RoundedCornerShape(14.dp),
                            border = BorderStroke(1.dp, RvtBorder),
                            modifier = Modifier
                                .weight(1f)
                                .height(44.dp)
                        ) {
                            Icon(
                                painter = painterResource(id = R.drawable.ic_mod_documents),
                                contentDescription = null,
                                modifier = Modifier.size(16.dp),
                                tint = RvtAccentText
                            )
                            Spacer(Modifier.width(6.dp))
                            Text(if (uploadingPhoto) "Envoi…" else "Galerie", color = RvtTextPrimary, fontSize = 13.sp, fontWeight = FontWeight.SemiBold)
                        }
                    }
                }
            }
        }

        if (detail.phases.isNotEmpty()) {
            item {
                Text("Avancement des phases", color = RvtTextPrimary, style = MaterialTheme.typography.titleSmall, fontWeight = FontWeight.SemiBold)
            }
            items(detail.phases, key = { it.id }) { phase ->
                var sliderVal by remember(phase.id, phase.progressPercent) { mutableStateOf(phase.progressPercent.toFloat()) }
                Card(
                    modifier = Modifier.fillMaxWidth(),
                    shape = RoundedCornerShape(14.dp),
                    colors = CardDefaults.cardColors(containerColor = RvtPanel),
                    border = BorderStroke(1.dp, RvtBorder.copy(alpha = 0.82f))
                ) {
                    Column(modifier = Modifier.padding(14.dp), verticalArrangement = Arrangement.spacedBy(4.dp)) {
                        Row(modifier = Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween) {
                            Text("${phase.sequenceOrder}. ${phase.title}", color = RvtTextPrimary, fontSize = 13.sp, fontWeight = FontWeight.Medium)
                            Text("${sliderVal.toInt()}%", color = RvtAccentText, fontSize = 12.sp, fontWeight = FontWeight.SemiBold)
                        }
                        Slider(
                            value = sliderVal,
                            onValueChange = { sliderVal = it },
                            onValueChangeFinished = {
                                scope.launch {
                                    runCatching {
                                        api.updateProjectPhase(detail.summary.id, phase.id, sliderVal.toInt())
                                        onRefreshDetail(detail.summary.id)
                                        onMessage("Phase mise à jour (${sliderVal.toInt()}%).")
                                    }.onFailure { onError(it) }
                                }
                            },
                            valueRange = 0f..100f,
                            steps = 19,
                            colors = SliderDefaults.colors(
                                thumbColor = RvtAccentText,
                                activeTrackColor = RvtAccent,
                                inactiveTrackColor = RvtPanelElevated
                            )
                        )
                    }
                }
            }
        }

        item {
            GlassCard(elevated = true, shapeRadius = 20.dp) {
                Column(modifier = Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
                    Text("Ajouter une entrée au journal", color = RvtTextPrimary, fontSize = 14.5.sp, fontWeight = FontWeight.SemiBold)
                    OutlinedTextField(
                        value = logSummary,
                        onValueChange = { logSummary = it },
                        placeholder = { Text("Ex. Sablage zone Nord terminé…") },
                        minLines = 2,
                        shape = RoundedCornerShape(13.dp),
                        modifier = Modifier.fillMaxWidth(),
                        colors = rvtInputColors()
                    )
                    OutlinedTextField(
                        value = logHours,
                        onValueChange = {
                            logHours = it
                            workLogError = ""
                        },
                        label = { Text("Heures travaillées") },
                        keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Decimal),
                        singleLine = true,
                        enabled = !savingWorkLog,
                        shape = RoundedCornerShape(13.dp),
                        modifier = Modifier.fillMaxWidth(),
                        colors = rvtInputColors()
                    )
                    if (workLogError.isNotBlank()) {
                        Text(workLogError, color = RvtDanger, fontSize = 12.sp)
                    }
                    GradientPrimaryButton(
                        text = if (savingWorkLog) "Enregistrement…" else "Enregistrer dans le journal",
                        enabled = !savingWorkLog,
                        height = 44.dp,
                        onClick = {
                            val hours = logHours.trim().replace(",", ".").toDoubleOrNull()
                            when {
                                logSummary.trim().length < 3 -> workLogError = "Ajoutez une description d’au moins 3 caractères."
                                hours == null || hours <= 0.0 || hours > 24.0 -> workLogError = "Indiquez une durée valide entre 0 et 24 heures."
                                else -> {
                                    savingWorkLog = true
                                    workLogError = ""
                                    scope.launch {
                                        runCatching {
                                            api.addWorkLog(detail.summary.id, logSummary.trim(), hours, LocalDate.now().toString())
                                            logSummary = ""
                                            onRefreshDetail(detail.summary.id)
                                            onMessage("Entrée ajoutée au journal de chantier.")
                                        }.onFailure { onError(it) }
                                        savingWorkLog = false
                                    }
                                }
                            }
                        },
                        modifier = Modifier.fillMaxWidth()
                    )
                }
            }
        }

        item {
            Text("Historique du journal", color = RvtTextPrimary, style = MaterialTheme.typography.titleSmall, fontWeight = FontWeight.SemiBold)
        }
        if (detail.workLogs.isEmpty()) {
            item {
                Card(
                    modifier = Modifier.fillMaxWidth(),
                    shape = RoundedCornerShape(21.dp),
                    colors = CardDefaults.cardColors(containerColor = RvtPanelElevated),
                    border = BorderStroke(1.dp, RvtBorder.copy(alpha = 0.94f))
                ) {
                    Text(
                        "Aucune entrée de journal pour ce chantier.",
                        modifier = Modifier.padding(14.dp),
                        color = RvtTextSecondary,
                        fontSize = 12.sp
                    )
                }
            }
        } else {
            items(detail.workLogs, key = { it.id }) { log ->
                Card(
                    modifier = Modifier.fillMaxWidth(),
                    shape = RoundedCornerShape(18.dp),
                    colors = CardDefaults.cardColors(containerColor = RvtPanel),
                    border = BorderStroke(1.dp, RvtBorder.copy(alpha = 0.82f))
                ) {
                    Column(modifier = Modifier.padding(12.dp), verticalArrangement = Arrangement.spacedBy(3.dp)) {
                        Text("${log.authorName} · ${log.logDate} · ${log.hoursWorked} h", color = RvtTextSecondary, fontSize = 11.sp)
                        Text(log.summary, color = RvtTextPrimary, fontSize = 13.sp)
                    }
                }
            }
        }
    }
}

@Composable
private fun TasksTab(
    tasks: List<TaskItemDto>,
    onRefresh: () -> Unit,
    onTransition: (String, String) -> Unit
) {
    var filter by remember { mutableStateOf("ALL") }
    var query by remember { mutableStateOf("") }
    val normalizedQuery = query.trim()
    val filtered = remember(tasks, filter, normalizedQuery) {
        tasks.filter { task ->
            (filter == "ALL" || task.status == filter) &&
                (normalizedQuery.isBlank() ||
                    listOfNotNull(task.title, task.description, task.projectName, task.assigneeName, task.blockerReason)
                        .any { it.contains(normalizedQuery, ignoreCase = true) })
        }
    }
    val todoCount = tasks.count { it.status == "TODO" }
    val inProgCount = tasks.count { it.status == "IN_PROGRESS" }
    val blockedCount = tasks.count { it.status == "BLOCKED" }

    LazyColumn(
        modifier = Modifier
            .fillMaxSize()
            .padding(horizontal = 16.dp),
        contentPadding = PaddingValues(top = 18.dp, bottom = 24.dp),
        verticalArrangement = Arrangement.spacedBy(12.dp)
    ) {
        item {
            Row(
                modifier = Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.SpaceBetween,
                verticalAlignment = Alignment.CenterVertically
            ) {
                Column(verticalArrangement = Arrangement.spacedBy(3.dp)) {
                    Text("EXÉCUTION & SUIVI", color = RvtAccentText, fontSize = 9.5.sp, fontWeight = FontWeight.Bold, letterSpacing = 1.6.sp)
                    Text("Tâches terrain", color = RvtTextPrimary, fontSize = 25.sp, fontWeight = FontWeight.Bold, letterSpacing = (-0.5).sp)
                    Text("${filtered.size} affichée(s) sur ${tasks.size}", color = RvtTextSecondary, fontSize = 12.sp)
                }
                Box(
                    modifier = Modifier
                        .size(42.dp)
                        .clip(RoundedCornerShape(13.dp))
                        .background(Color(0xFF1D1524))
                        .border(1.dp, RvtBorder, RoundedCornerShape(13.dp))
                        .clickable(onClick = onRefresh),
                    contentAlignment = Alignment.Center
                ) {
                    Icon(
                        painter = painterResource(id = R.drawable.ic_sync),
                        contentDescription = "Actualiser les tâches",
                        tint = RvtAccentText,
                        modifier = Modifier.size(20.dp)
                    )
                }
            }
        }
        item {
            Row(modifier = Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                KpiMiniTile("À faire", "$todoCount", Modifier.weight(1f), RvtGold)
                KpiMiniTile("En cours", "$inProgCount", Modifier.weight(1f), RvtAccentText)
                KpiMiniTile("Bloquées", "$blockedCount", Modifier.weight(1f), if (blockedCount > 0) RvtDanger else RvtSuccess)
            }
        }
        item {
            ModuleSearchField(
                query = query,
                onQueryChange = { query = it },
                placeholder = "Titre, chantier, responsable…"
            )
        }
        item {
            ModuleFilterChips(
                options = listOf(
                    "ALL" to "Toutes",
                    "TODO" to "À faire",
                    "IN_PROGRESS" to "En cours",
                    "BLOCKED" to "Bloquées",
                    "DONE" to "Terminées"
                ),
                selected = filter,
                onSelect = { filter = it }
            )
        }
        if (filtered.isEmpty()) {
            item {
                EmptyStateCard(
                    title = if (tasks.isEmpty()) "Aucune tâche disponible" else "Aucun résultat",
                    subtitle = if (tasks.isEmpty()) "Les tâches assignées apparaîtront ici."
                    else "Modifiez votre recherche ou le filtre de statut."
                )
            }
        } else {
            items(filtered, key = { it.id }) { t ->
                val statusColor = when (t.status) {
                    "DONE" -> RvtSuccess
                    "BLOCKED" -> RvtDanger
                    "IN_PROGRESS" -> RvtAccentBright
                    else -> RvtGold
                }
                GlassCard(
                    elevated = true,
                    accentBorder = t.status == "BLOCKED",
                    shapeRadius = 18.dp
                ) {
                    Row(modifier = Modifier.fillMaxWidth().height(IntrinsicSize.Min)) {
                        Box(
                            modifier = Modifier
                                .width(4.dp)
                                .fillMaxHeight()
                                .background(statusColor)
                        )
                        Column(modifier = Modifier.weight(1f).padding(15.dp), verticalArrangement = Arrangement.spacedBy(7.dp)) {
                            Row(
                                modifier = Modifier.fillMaxWidth(),
                                horizontalArrangement = Arrangement.SpaceBetween,
                                verticalAlignment = Alignment.CenterVertically
                            ) {
                                StatusBadge(taskStatusFr(t.status), statusColor)
                                Text("Éch. ${t.dueDate}", color = RvtTextSecondary, fontSize = 11.sp)
                            }
                            Text(t.title, color = RvtTextPrimary, fontSize = 15.sp, fontWeight = FontWeight.SemiBold)
                            if (!t.projectName.isNullOrBlank()) {
                                Text(t.projectName, color = RvtAccentText, fontSize = 12.sp, fontWeight = FontWeight.Medium)
                            }
                            if (t.assigneeName.isNotBlank()) {
                                Text("Responsable : ${t.assigneeName}", color = RvtTextSecondary, fontSize = 11.5.sp)
                            }
                            if (t.description.isNotBlank()) {
                                Text(t.description, color = RvtTextSecondary, fontSize = 12.sp, maxLines = 3, overflow = TextOverflow.Ellipsis)
                            }
                            if (!t.blockerReason.isNullOrBlank()) {
                                Surface(
                                    color = Color(0xFF2C111A),
                                    shape = RoundedCornerShape(10.dp),
                                    border = BorderStroke(1.dp, RvtDanger.copy(alpha = 0.4f))
                                ) {
                                    Text(
                                        "Blocage : ${t.blockerReason}",
                                        modifier = Modifier.padding(horizontal = 10.dp, vertical = 6.dp),
                                        color = RvtDanger,
                                        fontSize = 11.5.sp
                                    )
                                }
                            }
                            HorizontalDivider(color = RvtBorder.copy(alpha = 0.65f), thickness = 1.dp)
                            Row(
                                modifier = Modifier.horizontalScroll(rememberScrollState()),
                                horizontalArrangement = Arrangement.spacedBy(8.dp)
                            ) {
                                allowedNextTaskStatuses(t.status).forEach { next ->
                                    OutlinedButton(
                                        onClick = { onTransition(t.id, next) },
                                        shape = RoundedCornerShape(11.dp),
                                        border = BorderStroke(
                                            1.dp,
                                            if (next == "BLOCKED") RvtDanger.copy(alpha = 0.65f)
                                            else if (next == "DONE") RvtSuccess.copy(alpha = 0.6f)
                                            else RvtBorder
                                        ),
                                        contentPadding = PaddingValues(horizontal = 12.dp, vertical = 6.dp)
                                    ) {
                                        Text(
                                            taskStatusFr(next),
                                            color = when (next) {
                                                "BLOCKED" -> RvtDanger
                                                "DONE" -> RvtSuccess
                                                else -> RvtTextPrimary
                                            },
                                            fontSize = 11.sp,
                                            fontWeight = FontWeight.SemiBold
                                        )
                                    }
                                }
                            }
                        }
                    }
                }
            }
        }
    }
}

@Composable
private fun AlertsTab(
    notifications: List<NotificationItemDto>,
    prefs: NotificationPrefsDto?,
    checking: Boolean,
    hasSystemPermission: Boolean,
    onRefresh: () -> Unit,
    onRunChecks: () -> Unit,
    onOpenModule: (String) -> Unit,
    onSavePrefs: (NotificationPrefsDto) -> Unit,
    onMarkRead: (String) -> Unit,
    onMarkAllRead: () -> Unit
) {
    val context = LocalContext.current
    var query by remember { mutableStateOf("") }
    var filter by remember { mutableStateOf("UNREAD") }
    var showPrefsDialog by remember { mutableStateOf(false) }

    val unreadCount = notifications.count { !it.isRead }
    val filtered = remember(notifications, query, filter) {
        notifications.filter { item ->
            val cat = item.category.uppercase(Locale.ROOT)
            val matchesFilter = when (filter) {
                "ALL" -> true
                "UNREAD" -> !item.isRead
                "URGENT" -> item.priority.equals("URGENT", true) || item.priority.equals("HIGH", true) || cat == "URGENT"
                "DEADLINE" -> cat == "DEADLINE"
                "STOCK" -> cat == "STOCK" || item.linkedModule.equals("stock", true)
                "FINANCE" -> cat == "FINANCE" || item.linkedModule.equals("finance", true)
                "HR" -> cat == "HR" || item.linkedModule.equals("hr", true)
                else -> true
            }
            matchesFilter && (
                query.isBlank() ||
                    item.title.contains(query.trim(), ignoreCase = true) ||
                    item.summary.contains(query.trim(), ignoreCase = true) ||
                    item.linkedModule.contains(query.trim(), ignoreCase = true)
            )
        }
    }

    LazyColumn(
        modifier = Modifier
            .fillMaxSize()
            .padding(horizontal = 16.dp),
        contentPadding = PaddingValues(top = 18.dp, bottom = 26.dp),
        verticalArrangement = Arrangement.spacedBy(12.dp)
    ) {
        item {
            Row(
                modifier = Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.SpaceBetween,
                verticalAlignment = Alignment.CenterVertically
            ) {
                Column(modifier = Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(3.dp)) {
                    Text("SURVEILLANCE SYSTÈME", color = RvtAccentText, fontSize = 9.5.sp, fontWeight = FontWeight.Bold, letterSpacing = 1.6.sp)
                    Text("Alertes", color = RvtTextPrimary, fontSize = 25.sp, fontWeight = FontWeight.Bold, letterSpacing = (-0.5).sp)
                    Text("$unreadCount alerte(s) non lue(s)", color = RvtTextSecondary, fontSize = 12.sp)
                }
                Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                    Box(
                        modifier = Modifier
                            .size(38.dp)
                            .clip(RoundedCornerShape(12.dp))
                            .background(Color(0xFF1D1524))
                            .border(1.dp, RvtBorder, RoundedCornerShape(12.dp))
                            .clickable { showPrefsDialog = true },
                        contentAlignment = Alignment.Center
                    ) {
                        Icon(
                            painter = painterResource(id = R.drawable.ic_mod_admin),
                            contentDescription = "Préférences notifications",
                            tint = RvtGold,
                            modifier = Modifier.size(18.dp)
                        )
                    }
                    Box(
                        modifier = Modifier
                            .size(38.dp)
                            .clip(RoundedCornerShape(12.dp))
                            .background(Color(0xFF1D1524))
                            .border(1.dp, RvtBorder, RoundedCornerShape(12.dp))
                            .clickable(onClick = onRefresh),
                        contentAlignment = Alignment.Center
                    ) {
                        Icon(
                            painter = painterResource(id = R.drawable.ic_sync),
                            contentDescription = "Actualiser les alertes",
                            tint = RvtAccentText,
                            modifier = Modifier.size(18.dp)
                        )
                    }
                }
            }
        }
        if (!hasSystemPermission) {
            item {
                GlassCard(elevated = false, accentBorder = true, shapeRadius = 16.dp) {
                    Column(modifier = Modifier.padding(14.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                        Text(
                            "Notifications système Android désactivées",
                            color = RvtWarning,
                            fontSize = 13.sp,
                            fontWeight = FontWeight.SemiBold
                        )
                        Text(
                            "Activez l’autorisation dans les réglages Android pour recevoir les alertes d’échéance, de stock et de facture même hors de l’application (hors arrêt forcé par le système).",
                            color = RvtTextSecondary,
                            fontSize = 11.5.sp,
                            lineHeight = 16.sp
                        )
                        OutlinedButton(
                            onClick = {
                                val intent = Intent(android.provider.Settings.ACTION_APP_NOTIFICATION_SETTINGS).apply {
                                    putExtra(android.provider.Settings.EXTRA_APP_PACKAGE, context.packageName)
                                }
                                runCatching { context.startActivity(intent) }
                            },
                            shape = RoundedCornerShape(10.dp),
                            border = BorderStroke(1.dp, RvtWarning.copy(alpha = 0.6f))
                        ) {
                            Text("Ouvrir les réglages Android", color = RvtWarning, fontSize = 11.5.sp, fontWeight = FontWeight.SemiBold)
                        }
                    }
                }
            }
        }
        item {
            Row(
                modifier = Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.spacedBy(8.dp)
            ) {
                OutlinedButton(
                    onClick = onRunChecks,
                    enabled = !checking,
                    modifier = Modifier.weight(1f),
                    shape = RoundedCornerShape(12.dp),
                    border = BorderStroke(1.dp, RvtBorder)
                ) {
                    Text(
                        if (checking) "Analyse…" else "Contrôler échéances",
                        color = RvtTextPrimary,
                        fontSize = 12.sp,
                        fontWeight = FontWeight.SemiBold,
                        maxLines = 1,
                        overflow = TextOverflow.Ellipsis
                    )
                }
                if (unreadCount > 0) {
                    OutlinedButton(
                        onClick = onMarkAllRead,
                        shape = RoundedCornerShape(12.dp),
                        border = BorderStroke(1.dp, RvtAccent.copy(alpha = 0.55f))
                    ) {
                        Text("Tout lire", color = RvtAccentText, fontSize = 12.sp, fontWeight = FontWeight.SemiBold)
                    }
                }
            }
        }
        item {
            ModuleSearchField(
                query = query,
                onQueryChange = { query = it },
                placeholder = "Rechercher une alerte…"
            )
        }
        item {
            ModuleFilterChips(
                options = listOf(
                    "UNREAD" to "Non lues",
                    "ALL" to "Toutes",
                    "URGENT" to "Urgentes",
                    "DEADLINE" to "Échéances",
                    "STOCK" to "Stock",
                    "FINANCE" to "Finance",
                    "HR" to "RH"
                ),
                selected = filter,
                onSelect = { filter = it }
            )
        }
        if (filtered.isEmpty()) {
            item {
                EmptyStateCard(
                    title = if (notifications.isEmpty()) "Aucune alerte" else "Aucun résultat",
                    subtitle = "Les alertes d’échéances, de stock et de factures générées par le serveur apparaîtront ici."
                )
            }
        } else {
            items(filtered, key = { it.id }) { n ->
                val accentColor = when (n.priority.uppercase(Locale.ROOT)) {
                    "URGENT" -> RvtDanger
                    "HIGH" -> RvtWarning
                    "LOW" -> RvtTextSecondary
                    else -> RvtAccentText
                }
                val priorityLabel = when (n.priority.uppercase(Locale.ROOT)) {
                    "URGENT" -> "Urgente"
                    "HIGH" -> "Élevée"
                    "LOW" -> "Faible"
                    else -> "Normale"
                }
                GlassCard(
                    elevated = !n.isRead,
                    accentBorder = !n.isRead,
                    shapeRadius = 18.dp
                ) {
                    Row(modifier = Modifier.fillMaxWidth().height(IntrinsicSize.Min)) {
                        if (!n.isRead) {
                            Box(
                                modifier = Modifier
                                    .width(4.dp)
                                    .fillMaxHeight()
                                    .background(accentColor)
                            )
                        }
                        Column(modifier = Modifier.weight(1f).padding(15.dp), verticalArrangement = Arrangement.spacedBy(7.dp)) {
                            Row(
                                modifier = Modifier.fillMaxWidth(),
                                horizontalArrangement = Arrangement.SpaceBetween,
                                verticalAlignment = Alignment.CenterVertically
                            ) {
                                StatusBadge(priorityLabel, accentColor)
                                val metaText = buildString {
                                    if (!n.dueDate.isNullOrBlank()) {
                                        append("Éch. ${n.dueDate}")
                                    } else {
                                        append(n.createdAt.take(10))
                                    }
                                    if (n.intervalDays != null) {
                                        append(if (n.intervalDays == 0) " · Jour J" else " · J-${n.intervalDays}")
                                    }
                                }
                                Text(metaText, color = RvtTextSecondary, fontSize = 11.sp)
                            }
                            Text(
                                n.title,
                                color = RvtTextPrimary,
                                fontSize = 14.sp,
                                fontWeight = if (n.isRead) FontWeight.Medium else FontWeight.Bold
                            )
                            Text(n.summary, color = RvtTextSecondary, fontSize = 12.sp, lineHeight = 17.sp)
                            Row(
                                horizontalArrangement = Arrangement.spacedBy(8.dp),
                                verticalAlignment = Alignment.CenterVertically
                            ) {
                                OutlinedButton(
                                    onClick = { onOpenModule(n.linkedModule) },
                                    shape = RoundedCornerShape(10.dp),
                                    border = BorderStroke(1.dp, RvtBorder),
                                    contentPadding = PaddingValues(horizontal = 12.dp, vertical = 5.dp)
                                ) {
                                    Text("Ouvrir", color = RvtTextPrimary, fontSize = 11.sp, fontWeight = FontWeight.SemiBold)
                                }
                                if (!n.isRead) {
                                    OutlinedButton(
                                        onClick = { onMarkRead(n.id) },
                                        shape = RoundedCornerShape(10.dp),
                                        border = BorderStroke(1.dp, RvtAccent.copy(alpha = 0.55f)),
                                        contentPadding = PaddingValues(horizontal = 12.dp, vertical = 5.dp)
                                    ) {
                                        Text("Marquer lue", color = RvtAccentText, fontSize = 11.sp, fontWeight = FontWeight.SemiBold)
                                    }
                                }
                            }
                        }
                    }
                }
            }
        }
    }

    if (showPrefsDialog) {
        val base = prefs ?: NotificationPrefsDto()
        var mobileEnabled by remember(showPrefsDialog, prefs) { mutableStateOf(base.mobileEnabled) }
        var minPriority by remember(showPrefsDialog, prefs) { mutableStateOf(base.minPriority) }
        var cats by remember(showPrefsDialog, prefs) { mutableStateOf(base.categories.toMutableMap()) }
        val categoryRows = listOf(
            "URGENT" to "Urgentes & expirées",
            "DEADLINE" to "Échéances",
            "STOCK" to "Stock & ruptures",
            "FINANCE" to "Finance & paiements",
            "HR" to "RH & congés"
        )
        AlertDialog(
            onDismissRequest = { showPrefsDialog = false },
            containerColor = RvtNav,
            title = { Text("Préférences alertes Android", color = RvtTextPrimary, fontWeight = FontWeight.SemiBold) },
            text = {
                Column(verticalArrangement = Arrangement.spacedBy(10.dp), modifier = Modifier.verticalScroll(rememberScrollState())) {
                    Row(
                        modifier = Modifier.fillMaxWidth(),
                        horizontalArrangement = Arrangement.SpaceBetween,
                        verticalAlignment = Alignment.CenterVertically
                    ) {
                        Text("Notifications système", color = RvtTextPrimary, fontSize = 13.sp)
                        Switch(checked = mobileEnabled, onCheckedChange = { mobileEnabled = it })
                    }
                    Text("Priorité minimale", color = RvtTextSecondary, fontSize = 11.5.sp, fontWeight = FontWeight.Medium)
                    ModuleFilterChips(
                        options = listOf("LOW" to "Toutes", "MEDIUM" to "Normale+", "HIGH" to "Élevée+", "URGENT" to "Urgentes"),
                        selected = minPriority,
                        onSelect = { minPriority = it }
                    )
                    Text("Catégories actives", color = RvtTextSecondary, fontSize = 11.5.sp, fontWeight = FontWeight.Medium)
                    categoryRows.forEach { (key, label) ->
                        val enabled = cats[key] != false
                        Row(
                            modifier = Modifier.fillMaxWidth(),
                            horizontalArrangement = Arrangement.SpaceBetween,
                            verticalAlignment = Alignment.CenterVertically
                        ) {
                            Text(label, color = RvtTextPrimary, fontSize = 12.5.sp)
                            Switch(
                                checked = enabled,
                                onCheckedChange = { checked ->
                                    cats = cats.toMutableMap().apply { put(key, checked) }
                                }
                            )
                        }
                    }
                    Text(
                        "Les rappels fonctionnent en arrière-plan via Android WorkManager (cycles de 15 min) tant que l’app n’est pas arrêtée de force par le système.",
                        color = RvtTextSecondary,
                        fontSize = 11.sp,
                        lineHeight = 15.sp
                    )
                }
            },
            confirmButton = {
                Button(
                    onClick = {
                        onSavePrefs(
                            base.copy(
                                mobileEnabled = mobileEnabled,
                                minPriority = minPriority,
                                categories = cats.toMap()
                            )
                        )
                        showPrefsDialog = false
                    },
                    colors = ButtonDefaults.buttonColors(containerColor = RvtAccent)
                ) {
                    Text("Enregistrer", color = RvtTextPrimary)
                }
            },
            dismissButton = {
                TextButton(onClick = { showPrefsDialog = false }) {
                    Text("Fermer", color = RvtTextSecondary)
                }
            }
        )
    }
}

@Composable
private fun ChangePasswordDialog(
    onDismiss: () -> Unit,
    onSubmit: suspend (String, String) -> Unit
) {
    val scope = rememberCoroutineScope()
    var currentPassword by remember { mutableStateOf("") }
    var newPassword by remember { mutableStateOf("") }
    var confirmPassword by remember { mutableStateOf("") }
    var showPasswords by remember { mutableStateOf(false) }
    var saving by remember { mutableStateOf(false) }
    var errorMsg by remember { mutableStateOf("") }

    AlertDialog(
        onDismissRequest = { if (!saving) onDismiss() },
        containerColor = RvtNav,
        title = {
            Text("Modifier mon mot de passe", color = RvtTextPrimary, fontWeight = FontWeight.SemiBold)
        },
        text = {
            Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
                Text(
                    "Par sécurité, les autres sessions ouvertes seront déconnectées après la modification.",
                    color = RvtTextSecondary,
                    style = MaterialTheme.typography.bodySmall
                )
                OutlinedTextField(
                    value = currentPassword,
                    onValueChange = {
                        currentPassword = it
                        errorMsg = ""
                    },
                    label = { Text("Mot de passe actuel") },
                    visualTransformation = if (showPasswords) VisualTransformation.None else PasswordVisualTransformation(),
                    singleLine = true,
                    enabled = !saving,
                    modifier = Modifier.fillMaxWidth(),
                    colors = OutlinedTextFieldDefaults.colors(
                        focusedBorderColor = RvtAccentText,
                        unfocusedBorderColor = RvtBorder,
                        focusedLabelColor = RvtAccentText,
                        cursorColor = RvtAccentText
                    )
                )
                OutlinedTextField(
                    value = newPassword,
                    onValueChange = {
                        newPassword = it
                        errorMsg = ""
                    },
                    label = { Text("Nouveau mot de passe (min. 8 caractères)") },
                    visualTransformation = if (showPasswords) VisualTransformation.None else PasswordVisualTransformation(),
                    singleLine = true,
                    enabled = !saving,
                    modifier = Modifier.fillMaxWidth(),
                    colors = OutlinedTextFieldDefaults.colors(
                        focusedBorderColor = RvtAccentText,
                        unfocusedBorderColor = RvtBorder,
                        focusedLabelColor = RvtAccentText,
                        cursorColor = RvtAccentText
                    )
                )
                OutlinedTextField(
                    value = confirmPassword,
                    onValueChange = {
                        confirmPassword = it
                        errorMsg = ""
                    },
                    label = { Text("Confirmer le nouveau mot de passe") },
                    visualTransformation = if (showPasswords) VisualTransformation.None else PasswordVisualTransformation(),
                    singleLine = true,
                    enabled = !saving,
                    modifier = Modifier.fillMaxWidth(),
                    colors = OutlinedTextFieldDefaults.colors(
                        focusedBorderColor = RvtAccentText,
                        unfocusedBorderColor = RvtBorder,
                        focusedLabelColor = RvtAccentText,
                        cursorColor = RvtAccentText
                    )
                )
                TextButton(
                    onClick = { showPasswords = !showPasswords },
                    contentPadding = PaddingValues(0.dp)
                ) {
                    Text(
                        if (showPasswords) "Masquer les mots de passe" else "Afficher les mots de passe",
                        color = RvtAccentText,
                        fontSize = 12.sp
                    )
                }
                if (errorMsg.isNotBlank()) {
                    Text(errorMsg, color = RvtDanger, style = MaterialTheme.typography.bodySmall)
                }
            }
        },
        confirmButton = {
            Button(
                enabled = !saving && currentPassword.isNotBlank() && newPassword.isNotBlank() && confirmPassword.isNotBlank(),
                onClick = {
                    when {
                        newPassword.length < 8 -> errorMsg = "Le nouveau mot de passe doit contenir au moins 8 caractères."
                        newPassword == currentPassword -> errorMsg = "Choisissez un mot de passe différent de l’actuel."
                        newPassword != confirmPassword -> errorMsg = "Les nouveaux mots de passe ne correspondent pas."
                        else -> {
                            saving = true
                            errorMsg = ""
                            scope.launch {
                                runCatching { onSubmit(currentPassword, newPassword) }
                                    .onSuccess {
                                        saving = false
                                        onDismiss()
                                    }
                                    .onFailure {
                                        saving = false
                                        errorMsg = it.message ?: "Impossible de modifier le mot de passe."
                                    }
                            }
                        }
                    }
                },
                colors = ButtonDefaults.buttonColors(containerColor = RvtAccent, contentColor = RvtTextPrimary)
            ) {
                Text(if (saving) "Enregistrement…" else "Mettre à jour")
            }
        },
        dismissButton = {
            TextButton(enabled = !saving, onClick = onDismiss) {
                Text("Annuler", color = RvtTextSecondary)
            }
        }
    )
}

@Composable
private fun ProfileTab(
    userName: String,
    userRole: String,
    bannerState: SyncBannerState,
    outboxItems: List<OutboxItem>,
    feedback: String,
    canManageServer: Boolean,
    onSyncAll: () -> Unit,
    onRetryItem: (String) -> Unit,
    onRemoveItem: (String) -> Unit,
    onChangePassword: suspend (String, String) -> Unit,
    onOpenServerSettings: () -> Unit,
    onLogout: () -> Unit
) {
    val context = LocalContext.current
    val appVersion = remember(context) {
        runCatching {
            context.packageManager.getPackageInfo(context.packageName, 0).versionName ?: "—"
        }.getOrDefault("—")
    }
    var showPasswordDialog by remember { mutableStateOf(false) }
    var passwordSuccess by remember { mutableStateOf("") }
    var pendingDiscardItem by remember { mutableStateOf<OutboxItem?>(null) }
    val updateScope = rememberCoroutineScope()
    var updateInfo by remember { mutableStateOf<AndroidUpdateInfo?>(null) }
    var updateStatus by remember { mutableStateOf("") }
    var updateChecking by remember { mutableStateOf(false) }
    var updateDownloading by remember { mutableStateOf(false) }

    LaunchedEffect(Unit) {
        updateChecking = true
        runCatching { AndroidUpdateManager.check(appVersion) }
            .onSuccess { found ->
                updateInfo = found
                updateStatus = if (found == null) "Votre application est à jour." else "Version ${found.version} disponible."
            }
            .onFailure { error -> updateStatus = error.message ?: "Vérification impossible." }
        updateChecking = false
    }

    if (updateInfo != null) {
        AlertDialog(
            onDismissRequest = { if (!updateDownloading) updateInfo = null },
            containerColor = RvtNav,
            title = { Text("Mise à jour disponible", color = RvtTextPrimary, fontWeight = FontWeight.Bold) },
            text = {
                Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                    Text("La version ${updateInfo!!.version} est prête à être téléchargée.", color = RvtTextSecondary)
                    if (updateInfo!!.releaseNotes.isNotBlank()) Text(updateInfo!!.releaseNotes, color = RvtTextSecondary, fontSize = 12.sp)
                    if (updateDownloading) LinearProgressIndicator(modifier = Modifier.fillMaxWidth(), color = RvtAccentText)
                }
            },
            confirmButton = {
                TextButton(enabled = !updateDownloading, onClick = {
                    val selected = updateInfo ?: return@TextButton
                    updateScope.launch {
                        updateDownloading = true
                        updateStatus = "Téléchargement de la mise à jour…"
                        runCatching {
                            val manager = context.getSystemService(Context.DOWNLOAD_SERVICE) as DownloadManager
                            val id = AndroidUpdateManager.downloadAndInstall(context, selected)
                            var completed = false
                            repeat(400) {
                                val query = DownloadManager.Query().setFilterById(id)
                                manager.query(query).use { cursor ->
                                    if (cursor.moveToFirst()) {
                                        val statusIndex = cursor.getColumnIndex(DownloadManager.COLUMN_STATUS)
                                        val status = cursor.getInt(statusIndex)
                                        if (status == DownloadManager.STATUS_SUCCESSFUL) completed = true
                                        if (status == DownloadManager.STATUS_FAILED) error("Échec du téléchargement (code ${cursor.getInt(cursor.getColumnIndexOrThrow(DownloadManager.COLUMN_REASON))}).")
                                    }
                                }
                                if (!completed) delay(1500)
                            }
                            if (!completed) error("Le téléchargement prend trop de temps. Vous pouvez réessayer.")
                            val apk = File(context.getExternalFilesDir(android.os.Environment.DIRECTORY_DOWNLOADS), "Revetement-Android-${selected.version}.apk")
                            if (!apk.isFile || apk.length() < 1024 * 1024) error("Le fichier téléchargé est incomplet.")
                            AndroidUpdateManager.openDownloadedApk(context, apk)
                        }.onSuccess {
                            updateStatus = "Téléchargement terminé. Confirmez l’installation Android."
                            updateInfo = null
                        }.onFailure { error ->
                            updateStatus = error.message ?: "Impossible de préparer l’installation."
                        }
                        updateDownloading = false
                    }
                }) { Text(if (updateDownloading) "Téléchargement…" else "Télécharger et installer") }
            },
            dismissButton = { TextButton(enabled = !updateDownloading, onClick = { updateInfo = null }) { Text("Plus tard") } }
        )
    }


    LazyColumn(
        modifier = Modifier
            .fillMaxSize()
            .padding(horizontal = 16.dp),
        contentPadding = PaddingValues(vertical = 16.dp),
        verticalArrangement = Arrangement.spacedBy(12.dp)
    ) {
        item {
            Column(verticalArrangement = Arrangement.spacedBy(3.dp)) {
                Text("COMPTE & APPAREIL", color = RvtAccentText, fontSize = 9.5.sp, fontWeight = FontWeight.Bold, letterSpacing = 1.6.sp)
                Text("Profil & Sync", color = RvtTextPrimary, fontSize = 25.sp, fontWeight = FontWeight.Bold, letterSpacing = (-0.5).sp)
            }
        }
        item {
            GlassCard(elevated = true, accentBorder = true, shapeRadius = 22.dp) {
                Column(modifier = Modifier.padding(18.dp), verticalArrangement = Arrangement.spacedBy(14.dp)) {
                    Row(
                        verticalAlignment = Alignment.CenterVertically,
                        horizontalArrangement = Arrangement.spacedBy(14.dp)
                    ) {
                        UserInitialsAvatar(name = userName, size = 56.dp)
                        Column(modifier = Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(4.dp)) {
                            Text(
                                userName.ifBlank { "Collaborateur" },
                                color = RvtTextPrimary,
                                fontSize = 18.sp,
                                fontWeight = FontWeight.Bold,
                                maxLines = 1,
                                overflow = TextOverflow.Ellipsis
                            )
                            Row(
                                verticalAlignment = Alignment.CenterVertically,
                                horizontalArrangement = Arrangement.spacedBy(6.dp)
                            ) {
                                StatusBadge(roleLabelFr(userRole), RvtGold)
                                StatusBadge("v$appVersion", RvtAccentText)
                            }
                        }
                    }
                    if (passwordSuccess.isNotBlank()) {
                        Surface(
                            color = RvtSuccess.copy(alpha = 0.14f),
                            shape = RoundedCornerShape(10.dp),
                            border = BorderStroke(1.dp, RvtSuccess.copy(alpha = 0.4f))
                        ) {
                            Text(
                                passwordSuccess,
                                modifier = Modifier.padding(horizontal = 11.dp, vertical = 7.dp),
                                color = RvtSuccess,
                                fontSize = 12.sp
                            )
                        }
                    }
                    Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                        OutlinedButton(
                            enabled = !updateChecking && !updateDownloading,
                            onClick = {
                                updateScope.launch {
                                    updateChecking = true
                                    updateStatus = "Recherche des mises à jour…"
                                    runCatching {
                                        AndroidUpdateManager.check(appVersion)
                                    }.onSuccess { found ->
                                        updateInfo = found
                                        updateStatus = if (found == null) "Votre application est à jour." else "Version ${found.version} disponible."
                                    }.onFailure { error ->
                                        updateStatus = error.message ?: "Vérification impossible."
                                    }
                                    updateChecking = false
                                }
                            },
                            modifier = Modifier.fillMaxWidth().height(44.dp),
                            shape = RoundedCornerShape(13.dp),
                            border = BorderStroke(1.dp, RvtBorder)
                        ) {
                            Text(if (updateChecking) "Vérification…" else "Rechercher une mise à jour", color = RvtTextPrimary, fontSize = 13.sp, fontWeight = FontWeight.Medium)
                        }
                        if (updateStatus.isNotBlank()) {
                            Text(updateStatus, color = RvtTextSecondary, fontSize = 11.sp)
                        }
                        OutlinedButton(
                            onClick = {
                                passwordSuccess = ""
                                showPasswordDialog = true
                            },
                            modifier = Modifier.fillMaxWidth().height(44.dp),
                            shape = RoundedCornerShape(13.dp),
                            border = BorderStroke(1.dp, RvtBorder)
                        ) {
                            Icon(
                                painter = painterResource(id = R.drawable.ic_shield),
                                contentDescription = null,
                                tint = RvtAccentText,
                                modifier = Modifier.size(16.dp)
                            )
                            Spacer(Modifier.width(8.dp))
                            Text("Modifier mon mot de passe", color = RvtTextPrimary, fontSize = 13.sp, fontWeight = FontWeight.Medium)
                        }
                        if (canManageServer) {
                            OutlinedButton(
                                onClick = onOpenServerSettings,
                                modifier = Modifier.fillMaxWidth().height(44.dp),
                                shape = RoundedCornerShape(13.dp),
                                border = BorderStroke(1.dp, RvtBorder)
                            ) {
                                Icon(
                                    painter = painterResource(id = R.drawable.ic_settings),
                                    contentDescription = null,
                                    tint = RvtGold,
                                    modifier = Modifier.size(16.dp)
                                )
                                Spacer(Modifier.width(8.dp))
                                Text("Administration avancée", color = RvtTextPrimary, fontSize = 13.sp, fontWeight = FontWeight.Medium)
                            }
                        }
                        Button(
                            onClick = onLogout,
                            modifier = Modifier.fillMaxWidth().height(44.dp),
                            shape = RoundedCornerShape(13.dp),
                            colors = ButtonDefaults.buttonColors(containerColor = Color(0xFF3A1320), contentColor = RvtDanger)
                        ) {
                            Icon(
                                painter = painterResource(id = R.drawable.ic_logout),
                                contentDescription = null,
                                modifier = Modifier.size(16.dp)
                            )
                            Spacer(Modifier.width(8.dp))
                            Text("Déconnexion", fontSize = 13.sp, fontWeight = FontWeight.SemiBold)
                        }
                    }
                }
            }
        }
        item {
            SyncStatusStrip(state = bannerState, pendingCount = outboxItems.size, onClick = onSyncAll)
        }
        if (feedback.isNotBlank()) {
            item {
                Text(feedback, color = RvtTextSecondary, fontSize = 12.sp)
            }
        }
        item {
            Row(modifier = Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween, verticalAlignment = Alignment.CenterVertically) {
                Text("File hors ligne (${outboxItems.size})", color = RvtTextPrimary, style = MaterialTheme.typography.titleSmall, fontWeight = FontWeight.SemiBold)
                if (outboxItems.isNotEmpty()) {
                    TextButton(onClick = onSyncAll) {
                        Text("Tout réessayer", color = RvtAccentText, fontSize = 12.sp)
                    }
                }
            }
        }
        if (outboxItems.isEmpty()) {
            item {
                EmptyStateCard(
                    title = "Synchronisation complète",
                    subtitle = "Toutes les opérations terrain sont enregistrées sur le serveur.",
                    iconRes = R.drawable.ic_sync
                )
            }
        } else {
            items(outboxItems, key = { it.id }) { item ->
                val stateColor = when (item.status) {
                    OutboxItemStatus.CONFLICT, OutboxItemStatus.FAILED -> RvtDanger
                    OutboxItemStatus.SYNCING -> RvtAccentText
                    OutboxItemStatus.PENDING -> RvtWarning
                }
                val stateLabel = when (item.status) {
                    OutboxItemStatus.CONFLICT -> "Conflit"
                    OutboxItemStatus.FAILED -> "Échec"
                    OutboxItemStatus.SYNCING -> "En cours"
                    OutboxItemStatus.PENDING -> "En attente"
                }
                val attemptLabel = if (item.attempts > 1) "${item.attempts} essais" else "${item.attempts} essai"
                AccentStripeCard(stripeColor = stateColor, elevated = true, shapeRadius = 16.dp) {
                    Row(
                        modifier = Modifier.fillMaxWidth(),
                        horizontalArrangement = Arrangement.SpaceBetween,
                        verticalAlignment = Alignment.CenterVertically
                    ) {
                        Text(
                            friendlyOutboxLabel(item.path),
                            color = RvtTextPrimary,
                            fontSize = 13.5.sp,
                            fontWeight = FontWeight.SemiBold,
                            modifier = Modifier.weight(1f),
                            maxLines = 1,
                            overflow = TextOverflow.Ellipsis
                        )
                        Spacer(Modifier.width(8.dp))
                        StatusBadge("$stateLabel · $attemptLabel", stateColor)
                    }
                    if (!item.lastError.isNullOrBlank()) {
                        Text(item.lastError, color = RvtDanger, fontSize = 11.5.sp)
                    }
                    Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                        Button(
                            onClick = { onRetryItem(item.id) },
                            shape = RoundedCornerShape(10.dp),
                            colors = ButtonDefaults.buttonColors(containerColor = RvtAccent, contentColor = RvtTextPrimary),
                            contentPadding = PaddingValues(horizontal = 12.dp, vertical = 4.dp)
                        ) {
                            Text("Réessayer", fontSize = 11.sp)
                        }
                        TextButton(onClick = { pendingDiscardItem = item }) {
                            Text("Retirer", color = RvtTextSecondary, fontSize = 11.sp)
                        }
                    }
                }
            }
        }
        item {
            Box(
                modifier = Modifier
                    .fillMaxWidth()
                    .padding(top = 6.dp, bottom = 12.dp),
                contentAlignment = Alignment.Center
            ) {
                Text(
                    "REVÊTEMENT ERP · Android v$appVersion",
                    color = RvtTextSecondary.copy(alpha = 0.72f),
                    fontSize = 11.sp,
                    letterSpacing = 0.6.sp
                )
            }
        }
    }

    if (showPasswordDialog) {
        ChangePasswordDialog(
            onDismiss = { showPasswordDialog = false },
            onSubmit = { currentPwd, newPwd ->
                onChangePassword(currentPwd, newPwd)
                passwordSuccess = "Mot de passe mis à jour avec succès."
            }
        )
    }

    val itemToDiscard = pendingDiscardItem
    if (itemToDiscard != null) {
        ConfirmDeleteDialog(
            title = "Retirer l’opération ?",
            description = "« ${friendlyOutboxLabel(itemToDiscard.path)} » sera supprimée définitivement de cet appareil sans être envoyée.",
            busy = false,
            onDismiss = { pendingDiscardItem = null },
            onConfirm = {
                onRemoveItem(itemToDiscard.id)
                pendingDiscardItem = null
            }
        )
    }
}

