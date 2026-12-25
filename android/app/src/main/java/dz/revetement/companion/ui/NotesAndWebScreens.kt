package dz.revetement.companion.ui

import android.webkit.CookieManager
import androidx.activity.compose.BackHandler
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import dz.revetement.companion.R
import dz.revetement.companion.data.ApiClient
import dz.revetement.companion.data.NoteItemDto
import kotlinx.coroutines.launch

/**
 * Clears all WebView session cookies on logout or session expiry so
 * revoked credentials cannot linger inside any embedded browser storage.
 */
fun clearErpWebViewCookies() {
    runCatching {
        CookieManager.getInstance().apply {
            removeAllCookies(null)
            flush()
        }
    }
}

/**
 * Native offline-ready field notes screen (part of OPÉRATIONS & TERRAIN).
 * Creation queues through OfflineOutbox so field teams can write notes without network.
 */
@Composable
internal fun NotesScreen(
    api: ApiClient,
    onBack: () -> Unit,
    onQueueNote: (title: String, body: String, visibility: String) -> Unit,
    onError: (Throwable) -> Unit,
    onMessage: (String) -> Unit
) {
    val scope = rememberCoroutineScope()
    var notes by remember { mutableStateOf<List<NoteItemDto>>(emptyList()) }
    var loading by remember { mutableStateOf(true) }
    var query by remember { mutableStateOf("") }
    var visibilityFilter by remember { mutableStateOf("ALL") }
    var noteTitle by remember { mutableStateOf("") }
    var noteBody by remember { mutableStateOf("") }
    var visibility by remember { mutableStateOf("SHARED") }
    var loadError by remember { mutableStateOf("") }
    var pendingDelete by remember { mutableStateOf<NoteItemDto?>(null) }
    var deleting by remember { mutableStateOf(false) }

    fun loadNotes() {
        scope.launch {
            loading = true
            loadError = ""
            runCatching { api.fetchNotes() }
                .onSuccess { notes = it }
                .onFailure {
                    loadError = it.message ?: "Impossible de charger les notes terrain."
                    onError(it)
                }
            loading = false
        }
    }

    LaunchedEffect(Unit) { loadNotes() }
    BackHandler { onBack() }

    val sharedCount = remember(notes) { notes.count { it.visibility != "PRIVATE" } }
    val privateCount = remember(notes) { notes.count { it.visibility == "PRIVATE" } }

    val filtered = remember(notes, query, visibilityFilter) {
        val q = query.trim()
        notes.filter { n ->
            val matchesVis = when (visibilityFilter) {
                "SHARED" -> n.visibility != "PRIVATE"
                "PRIVATE" -> n.visibility == "PRIVATE"
                else -> true
            }
            val matchesQuery = q.isBlank() ||
                n.title.contains(q, ignoreCase = true) ||
                n.body.contains(q, ignoreCase = true) ||
                n.authorName.contains(q, ignoreCase = true)
            matchesVis && matchesQuery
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
                groupLabel = "OPÉRATIONS & TERRAIN",
                title = "Notes terrain",
                onBack = onBack,
                onRefresh = { loadNotes() }
            )
        }

        item {
            Row(
                modifier = Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.spacedBy(8.dp)
            ) {
                KpiMiniTile(
                    label = "Total",
                    value = notes.size.toString(),
                    modifier = Modifier.weight(1f),
                    valueColor = RvtTextPrimary
                )
                KpiMiniTile(
                    label = "Partagées",
                    value = sharedCount.toString(),
                    modifier = Modifier.weight(1f),
                    valueColor = RvtAccentText
                )
                KpiMiniTile(
                    label = "Privées",
                    value = privateCount.toString(),
                    modifier = Modifier.weight(1f),
                    valueColor = RvtGold
                )
            }
        }

        item {
            GlassCard(elevated = true, accentBorder = true, shapeRadius = 20.dp) {
                Column(
                    modifier = Modifier.padding(16.dp),
                    verticalArrangement = Arrangement.spacedBy(10.dp)
                ) {
                    Row(
                        verticalAlignment = Alignment.CenterVertically,
                        horizontalArrangement = Arrangement.spacedBy(10.dp)
                    ) {
                        AccentIconBox(
                            iconRes = R.drawable.ic_mod_notes,
                            tint = RvtAccentText,
                            size = 38.dp,
                            iconSize = 18.dp,
                            cornerRadius = 11.dp
                        )
                        Column(verticalArrangement = Arrangement.spacedBy(1.dp)) {
                            Text(
                                "Nouvelle note terrain",
                                color = RvtTextPrimary,
                                fontSize = 14.5.sp,
                                fontWeight = FontWeight.SemiBold
                            )
                            Text(
                                "Fonctionne hors ligne • envoi automatique",
                                color = RvtTextSecondary,
                                fontSize = 11.sp
                            )
                        }
                    }
                    OutlinedTextField(
                        value = noteTitle,
                        onValueChange = { noteTitle = it },
                        label = { Text("Titre") },
                        placeholder = { Text("Ex. Zone A — préparation support") },
                        singleLine = true,
                        modifier = Modifier.fillMaxWidth(),
                        shape = RoundedCornerShape(13.dp),
                        colors = rvtInputColors()
                    )
                    OutlinedTextField(
                        value = noteBody,
                        onValueChange = { noteBody = it },
                        label = { Text("Observation") },
                        placeholder = { Text("Détails, humidité, matériel requis…") },
                        minLines = 2,
                        modifier = Modifier.fillMaxWidth(),
                        shape = RoundedCornerShape(13.dp),
                        colors = rvtInputColors()
                    )
                    ModuleFilterChips(
                        options = listOf("SHARED" to "Partagée", "PRIVATE" to "Privée"),
                        selected = visibility,
                        onSelect = { visibility = it }
                    )
                    GradientPrimaryButton(
                        text = "Enregistrer la note",
                        enabled = noteBody.isNotBlank(),
                        height = 46.dp,
                        leadingIcon = R.drawable.ic_plus,
                        onClick = {
                            val cleanTitle = noteTitle.trim().ifBlank { "Note terrain" }
                            val cleanBody = noteBody.trim()
                            if (cleanBody.isNotEmpty()) {
                                onQueueNote(cleanTitle, cleanBody, visibility)
                                noteTitle = ""
                                noteBody = ""
                                loadNotes()
                            }
                        },
                        modifier = Modifier.fillMaxWidth()
                    )
                }
            }
        }

        item {
            ModuleSearchField(
                query = query,
                onQueryChange = { query = it },
                placeholder = "Rechercher par titre, contenu ou auteur…"
            )
        }

        item {
            ModuleFilterChips(
                options = listOf(
                    "ALL" to "Toutes",
                    "SHARED" to "Partagées",
                    "PRIVATE" to "Privées"
                ),
                selected = visibilityFilter,
                onSelect = { visibilityFilter = it }
            )
        }

        if (loading) {
            item { LoadingStateBox() }
        } else if (loadError.isNotBlank() && notes.isEmpty()) {
            item {
                ErrorStateCard(
                    message = loadError,
                    onRetry = { loadNotes() }
                )
            }
        } else if (filtered.isEmpty()) {
            item {
                EmptyStateCard(
                    title = if (notes.isEmpty()) "Aucune note terrain" else "Aucun résultat",
                    subtitle = if (notes.isEmpty()) {
                        "Ajoutez une observation de chantier ci-dessus. Elle sera synchronisée automatiquement."
                    } else {
                        "Modifiez votre recherche ou le filtre de visibilité."
                    },
                    iconRes = R.drawable.ic_mod_notes
                )
            }
        } else {
            items(filtered, key = { it.id }) { note ->
                val isPrivate = note.visibility == "PRIVATE"
                val stripeColor = if (isPrivate) RvtGold else RvtAccentBright
                AccentStripeCard(
                    stripeColor = stripeColor,
                    elevated = true,
                    shapeRadius = 18.dp
                ) {
                    Row(
                        modifier = Modifier.fillMaxWidth(),
                        horizontalArrangement = Arrangement.SpaceBetween,
                        verticalAlignment = Alignment.CenterVertically
                    ) {
                        Text(
                            note.title,
                            color = RvtTextPrimary,
                            fontSize = 14.5.sp,
                            fontWeight = FontWeight.SemiBold,
                            modifier = Modifier.weight(1f),
                            maxLines = 1,
                            overflow = TextOverflow.Ellipsis
                        )
                        Spacer(Modifier.width(8.dp))
                        StatusBadge(
                            label = if (isPrivate) "Privée" else "Partagée",
                            color = if (isPrivate) RvtGold else RvtAccentText
                        )
                    }
                    Text(
                        note.body,
                        color = RvtTextPrimary.copy(alpha = 0.9f),
                        fontSize = 13.sp,
                        lineHeight = 18.sp
                    )
                    Row(
                        modifier = Modifier.fillMaxWidth(),
                        horizontalArrangement = Arrangement.SpaceBetween,
                        verticalAlignment = Alignment.CenterVertically
                    ) {
                        Row(
                            verticalAlignment = Alignment.CenterVertically,
                            horizontalArrangement = Arrangement.spacedBy(8.dp),
                            modifier = Modifier.weight(1f)
                        ) {
                            UserInitialsAvatar(name = note.authorName, size = 26.dp)
                            Text(
                                "${note.authorName.ifBlank { "Équipe" }} · ${note.updatedAt.take(10)}",
                                color = RvtTextSecondary,
                                fontSize = 11.sp,
                                maxLines = 1,
                                overflow = TextOverflow.Ellipsis
                            )
                        }
                        TextButton(
                            onClick = { pendingDelete = note },
                            contentPadding = PaddingValues(horizontal = 8.dp, vertical = 2.dp)
                        ) {
                            Text("Supprimer", color = RvtDanger, fontSize = 11.5.sp, fontWeight = FontWeight.Medium)
                        }
                    }
                }
            }
        }
    }

    val target = pendingDelete
    if (target != null) {
        ConfirmDeleteDialog(
            title = "Supprimer la note ?",
            description = "« ${target.title} » sera supprimée définitivement.",
            busy = deleting,
            onDismiss = { if (!deleting) pendingDelete = null },
            onConfirm = {
                deleting = true
                scope.launch {
                    runCatching { api.deleteNote(target.id) }
                        .onSuccess {
                            onMessage("Note supprimée.")
                            pendingDelete = null
                            loadNotes()
                        }
                        .onFailure { err ->
                            pendingDelete = null
                            onError(err)
                        }
                    deleting = false
                }
            }
        )
    }
}
