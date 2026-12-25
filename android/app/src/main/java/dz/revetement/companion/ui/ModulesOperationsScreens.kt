package dz.revetement.companion.ui

import androidx.activity.compose.BackHandler
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import dz.revetement.companion.R
import dz.revetement.companion.data.*
import kotlinx.coroutines.launch
import java.time.LocalDate
import java.time.temporal.ChronoUnit

private fun contractCountdownLabel(endDate: String, status: String): Pair<String, androidx.compose.ui.graphics.Color>? {
    if (status == "TERMINATED" || status == "RENEWED") return null
    val parsed = runCatching { LocalDate.parse(endDate.take(10)) }.getOrNull() ?: return null
    val days = ChronoUnit.DAYS.between(LocalDate.now(), parsed)
    return when {
        days < 0 -> "Expiré (${-days} j)" to RvtDanger
        days == 0L -> "Expire aujourd’hui" to RvtDanger
        days <= 30 -> "J-$days" to RvtWarning
        else -> null
    }
}

private fun approvalKindFr(kind: String): String = when (kind.uppercase()) {
    "PURCHASE_ORDER" -> "Bon de commande"
    "EXPENSE" -> "Dépense"
    "QUOTE" -> "Devis"
    "LEAVE" -> "Congé"
    "PROJECT_CHANGE" -> "Avenant chantier"
    else -> kind
}

@Composable
internal fun ContractsScreen(
    api: ApiClient,
    onBack: () -> Unit,
    onError: (Throwable) -> Unit,
    onMessage: (String) -> Unit
) {
    val scope = rememberCoroutineScope()
    var itemsList by remember { mutableStateOf<List<ContractDto>>(emptyList()) }
    var loading by remember { mutableStateOf(true) }
    var loadError by remember { mutableStateOf("") }
    var query by remember { mutableStateOf("") }
    var statusFilter by remember { mutableStateOf("ALL") }
    var showCreate by remember { mutableStateOf(false) }
    var deleteTarget by remember { mutableStateOf<ContractDto?>(null) }
    var busy by remember { mutableStateOf(false) }

    fun load() {
        scope.launch {
            loading = true
            loadError = ""
            runCatching { api.fetchContracts() }
                .onSuccess { itemsList = it }
                .onFailure {
                    loadError = it.message ?: "Impossible de charger les contrats."
                    onError(it)
                }
            loading = false
        }
    }

    LaunchedEffect(Unit) { load() }
    BackHandler { onBack() }

    val activeCount = itemsList.count { it.status == "ACTIVE" || it.status == "RENEWED" }
    val expiredCount = itemsList.count { it.status == "EXPIRED" }
    val activeValue = itemsList.filter { it.status == "ACTIVE" }.sumOf { it.valueMinor }

    val filtered = remember(itemsList, query, statusFilter) {
        itemsList.filter { c ->
            (statusFilter == "ALL" || c.status == statusFilter) &&
                matchesQuery(query, c.reference, c.title, c.partnerName, c.projectName, c.notes)
        }
    }

    LazyColumn(
        modifier = Modifier.fillMaxSize().padding(horizontal = 16.dp),
        contentPadding = PaddingValues(top = 16.dp, bottom = 26.dp),
        verticalArrangement = Arrangement.spacedBy(12.dp)
    ) {
        item {
            ModuleTopBar(
                groupLabel = "OPÉRATIONS & TERRAIN",
                title = "Contrats & Accords",
                onBack = onBack,
                onRefresh = { load() },
                onAdd = { showCreate = true },
                addLabel = "Contrat"
            )
        }
        if (itemsList.isNotEmpty()) {
            item {
                Row(horizontalArrangement = Arrangement.spacedBy(10.dp), modifier = Modifier.fillMaxWidth()) {
                    KpiMiniTile("Actifs", "$activeCount", Modifier.weight(1f), RvtSuccess)
                    KpiMiniTile("Expirés", "$expiredCount", Modifier.weight(1f), if (expiredCount > 0) RvtDanger else RvtTextSecondary)
                    KpiMiniTile("Engagé", formatDzd(activeValue), Modifier.weight(1.4f), RvtGold)
                }
            }
        }
        item { ModuleSearchField(query, { query = it }, "Référence, titre, partenaire…") }
        item {
            ModuleFilterChips(
                options = listOf("ALL" to "Tous", "ACTIVE" to "Actifs", "DRAFT" to "Brouillons", "EXPIRED" to "Expirés", "RENEWED" to "Renouvelés"),
                selected = statusFilter,
                onSelect = { statusFilter = it }
            )
        }
        when {
            loading -> item { LoadingStateBox() }
            loadError.isNotBlank() && itemsList.isEmpty() -> item { ErrorStateCard(loadError) { load() } }
            filtered.isEmpty() -> item {
                EmptyStateCard(
                    title = "Aucun contrat affiché",
                    subtitle = if (itemsList.isEmpty()) "Créez votre premier contrat ou accord." else "Modifiez vos filtres de recherche.",
                    iconRes = R.drawable.ic_mod_contracts
                )
            }
            else -> items(filtered, key = { it.id }) { c ->
                val tone = when (c.status) {
                    "ACTIVE", "RENEWED" -> RvtSuccess
                    "EXPIRED", "TERMINATED" -> RvtDanger
                    else -> RvtWarning
                }
                val countdown = contractCountdownLabel(c.endDate, c.status)
                AccentStripeCard(
                    stripeColor = tone,
                    elevated = c.status == "ACTIVE",
                    accentBorder = countdown?.second == RvtDanger
                ) {
                    Row(
                        modifier = Modifier.fillMaxWidth(),
                        horizontalArrangement = Arrangement.SpaceBetween,
                        verticalAlignment = Alignment.CenterVertically
                    ) {
                        Text(
                            "${c.reference} · ${contractKindFr(c.kind)}",
                            color = RvtAccentText,
                            fontSize = 11.sp,
                            fontWeight = FontWeight.SemiBold,
                            modifier = Modifier.weight(1f),
                            maxLines = 1,
                            overflow = TextOverflow.Ellipsis
                        )
                        StatusBadge(contractStatusFr(c.status), tone)
                    }
                    Text(c.title, color = RvtTextPrimary, fontSize = 15.sp, fontWeight = FontWeight.Bold)
                    if (!c.partnerName.isNullOrBlank()) {
                        Text("Partenaire : ${c.partnerName}", color = RvtTextSecondary, fontSize = 12.sp)
                    }
                    Row(
                        modifier = Modifier.fillMaxWidth(),
                        horizontalArrangement = Arrangement.SpaceBetween,
                        verticalAlignment = Alignment.CenterVertically
                    ) {
                        Text("Du ${c.startDate} au ${c.endDate}", color = RvtTextSecondary, fontSize = 11.5.sp)
                        countdown?.let { (label, color) -> StatusBadge(label, color) }
                    }
                    if (c.valueMinor > 0L) {
                        Text(
                            formatDzd(c.valueMinor),
                            color = RvtGold,
                            fontSize = 13.5.sp,
                            fontWeight = FontWeight.Bold,
                            style = MaterialTheme.typography.titleSmall.copy(fontFeatureSettings = "tnum")
                        )
                    }
                    HorizontalDivider(color = RvtBorder.copy(alpha = 0.55f))
                    Row(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalAlignment = Alignment.CenterVertically) {
                        if (c.status == "ACTIVE" || c.status == "EXPIRED") {
                            OutlinedButton(
                                onClick = {
                                    scope.launch {
                                        runCatching { api.renewContract(c.id) }
                                            .onSuccess {
                                                onMessage("Contrat ${c.reference} renouvelé.")
                                                load()
                                            }
                                            .onFailure { onError(it) }
                                    }
                                },
                                shape = RoundedCornerShape(10.dp),
                                border = BorderStroke(1.dp, RvtAccent.copy(alpha = 0.55f)),
                                contentPadding = PaddingValues(horizontal = 12.dp, vertical = 4.dp)
                            ) { Text("Renouveler", color = RvtAccentText, fontSize = 11.5.sp, fontWeight = FontWeight.SemiBold) }
                        }
                        TextButton(onClick = { deleteTarget = c }) {
                            Text("Supprimer", color = RvtDanger, fontSize = 11.5.sp)
                        }
                    }
                }
            }
        }
    }

    if (showCreate) {
        var title by remember { mutableStateOf("") }
        var kind by remember { mutableStateOf("CLIENT_CONTRACT") }
        var startDate by remember { mutableStateOf(LocalDate.now().toString()) }
        var endDate by remember { mutableStateOf(LocalDate.now().plusYears(1).toString()) }
        var valueDzd by remember { mutableStateOf("") }
        var notes by remember { mutableStateOf("") }
        var formError by remember { mutableStateOf("") }

        FormDialogShell(
            title = "Nouveau contrat",
            subtitle = "Les échéances déclenchent automatiquement des rappels.",
            confirmLabel = if (busy) "Enregistrement…" else "Créer",
            confirmEnabled = title.trim().length >= 2,
            busy = busy,
            onConfirm = {
                val minor = ((valueDzd.replace(',', '.').toDoubleOrNull() ?: 0.0) * 100.0).toLong()
                busy = true
                scope.launch {
                    runCatching { api.createContract(title, kind, startDate.trim(), endDate.trim(), minor, notes) }
                        .onSuccess {
                            showCreate = false
                            onMessage("Contrat créé.")
                            load()
                        }
                        .onFailure { formError = it.message ?: "Création impossible." }
                    busy = false
                }
            },
            onDismiss = { showCreate = false }
        ) {
            OutlinedTextField(value = title, onValueChange = { title = it; formError = "" }, label = { Text("Intitulé") }, singleLine = true, modifier = Modifier.fillMaxWidth(), colors = rvtInputColors())
            ModuleFilterChips(
                options = listOf("CLIENT_CONTRACT" to "Client", "SUPPLIER_CONTRACT" to "Fourn.", "INSURANCE" to "Assur.", "MAINTENANCE_AGREEMENT" to "Maint."),
                selected = kind,
                onSelect = { kind = it }
            )
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                RvtDatePickerField(value = startDate, onValueChange = { startDate = it }, label = "Début", modifier = Modifier.weight(1f))
                RvtDatePickerField(value = endDate, onValueChange = { endDate = it }, label = "Fin", modifier = Modifier.weight(1f))
            }
            OutlinedTextField(
                value = valueDzd,
                onValueChange = { valueDzd = it },
                label = { Text("Valeur (DZD)") },
                keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Decimal),
                singleLine = true,
                modifier = Modifier.fillMaxWidth(),
                colors = rvtInputColors()
            )
            OutlinedTextField(value = notes, onValueChange = { notes = it }, label = { Text("Notes") }, maxLines = 3, modifier = Modifier.fillMaxWidth(), colors = rvtInputColors())
            if (formError.isNotBlank()) Text(formError, color = RvtDanger, fontSize = 11.5.sp)
        }
    }

    deleteTarget?.let { target ->
        ConfirmDeleteDialog(
            title = "Supprimer le contrat ?",
            description = "« ${target.reference} — ${target.title} » sera supprimé définitivement.",
            busy = busy,
            onConfirm = {
                busy = true
                scope.launch {
                    runCatching { api.deleteContract(target.id) }
                        .onSuccess {
                            deleteTarget = null
                            onMessage("Contrat supprimé.")
                            load()
                        }
                        .onFailure { onError(it) }
                    busy = false
                }
            },
            onDismiss = { deleteTarget = null }
        )
    }
}

@Composable
internal fun CrmScreen(
    api: ApiClient,
    onBack: () -> Unit,
    onError: (Throwable) -> Unit,
    onMessage: (String) -> Unit
) {
    val scope = rememberCoroutineScope()
    var partners by remember { mutableStateOf<List<PartnerDto>>(emptyList()) }
    var loading by remember { mutableStateOf(true) }
    var loadError by remember { mutableStateOf("") }
    var query by remember { mutableStateOf("") }
    var kindTab by remember { mutableStateOf("ALL") }
    var editing by remember { mutableStateOf<PartnerDto?>(null) }
    var showForm by remember { mutableStateOf(false) }
    var deleteTarget by remember { mutableStateOf<PartnerDto?>(null) }
    var busy by remember { mutableStateOf(false) }

    fun load() {
        scope.launch {
            loading = true
            loadError = ""
            runCatching { api.fetchPartners() }
                .onSuccess { partners = it }
                .onFailure {
                    loadError = it.message ?: "Impossible de charger le répertoire."
                    onError(it)
                }
            loading = false
        }
    }

    LaunchedEffect(Unit) { load() }
    BackHandler { onBack() }

    val customerCount = partners.count { it.kind == "CUSTOMER" }
    val supplierCount = partners.count { it.kind == "SUPPLIER" }
    val filtered = remember(partners, query, kindTab) {
        partners.filter { p ->
            (kindTab == "ALL" || p.kind == kindTab) &&
                matchesQuery(query, p.code, p.name, p.contactName, p.phone, p.email, p.sector)
        }
    }

    LazyColumn(
        modifier = Modifier.fillMaxSize().padding(horizontal = 16.dp),
        contentPadding = PaddingValues(top = 16.dp, bottom = 26.dp),
        verticalArrangement = Arrangement.spacedBy(12.dp)
    ) {
        item {
            ModuleTopBar(
                groupLabel = "OPÉRATIONS & TERRAIN",
                title = "Clients & Fournisseurs",
                onBack = onBack,
                onRefresh = { load() },
                onAdd = {
                    editing = null
                    showForm = true
                },
                addLabel = "Fiche"
            )
        }
        if (partners.isNotEmpty()) {
            item {
                Row(horizontalArrangement = Arrangement.spacedBy(10.dp), modifier = Modifier.fillMaxWidth()) {
                    KpiMiniTile("Total", "${partners.size}", Modifier.weight(1f))
                    KpiMiniTile("Clients", "$customerCount", Modifier.weight(1f), RvtSuccess)
                    KpiMiniTile("Fournisseurs", "$supplierCount", Modifier.weight(1f), RvtGold)
                }
            }
        }
        item { ModuleSearchField(query, { query = it }, "Nom, code, contact, téléphone…") }
        item {
            ModuleFilterChips(
                options = listOf("ALL" to "Tous (${partners.size})", "CUSTOMER" to "Clients", "SUPPLIER" to "Fournisseurs"),
                selected = kindTab,
                onSelect = { kindTab = it }
            )
        }
        when {
            loading -> item { LoadingStateBox() }
            loadError.isNotBlank() && partners.isEmpty() -> item { ErrorStateCard(loadError) { load() } }
            filtered.isEmpty() -> item {
                EmptyStateCard(
                    title = "Aucun partenaire trouvé",
                    subtitle = "Ajustez la recherche ou créez une nouvelle fiche client / fournisseur.",
                    iconRes = R.drawable.ic_mod_crm
                )
            }
            else -> items(filtered, key = { it.id }) { p ->
                val isCustomer = p.kind == "CUSTOMER"
                AccentStripeCard(stripeColor = if (isCustomer) RvtSuccess else RvtGold) {
                    Row(
                        modifier = Modifier.fillMaxWidth(),
                        verticalAlignment = Alignment.CenterVertically,
                        horizontalArrangement = Arrangement.spacedBy(12.dp)
                    ) {
                        UserInitialsAvatar(name = p.name, size = 42.dp)
                        Column(modifier = Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(2.dp)) {
                            Text(p.code, color = RvtAccentText, fontSize = 10.5.sp, fontWeight = FontWeight.Bold)
                            Text(p.name, color = RvtTextPrimary, fontSize = 15.sp, fontWeight = FontWeight.Bold, maxLines = 1, overflow = TextOverflow.Ellipsis)
                        }
                        StatusBadge(if (isCustomer) "Client" else "Fournisseur", if (isCustomer) RvtSuccess else RvtGold)
                    }
                    if (p.contactName.isNotBlank() || p.phone.isNotBlank()) {
                        Text(
                            listOfNotNull(p.contactName.ifBlank { null }, p.phone.ifBlank { null }).joinToString(" · "),
                            color = RvtTextSecondary,
                            fontSize = 12.sp
                        )
                    }
                    if (p.email.isNotBlank()) {
                        Text(p.email, color = RvtTextSecondary, fontSize = 11.5.sp, maxLines = 1, overflow = TextOverflow.Ellipsis)
                    }
                    if (p.totalVolumeMinor > 0L) {
                        Text(
                            "Volume : ${formatDzd(p.totalVolumeMinor)}",
                            color = RvtGold,
                            fontSize = 12.5.sp,
                            fontWeight = FontWeight.SemiBold,
                            style = MaterialTheme.typography.labelLarge.copy(fontFeatureSettings = "tnum")
                        )
                    }
                    HorizontalDivider(color = RvtBorder.copy(alpha = 0.55f))
                    Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                        OutlinedButton(
                            onClick = { editing = p; showForm = true },
                            shape = RoundedCornerShape(10.dp),
                            border = BorderStroke(1.dp, RvtBorder),
                            contentPadding = PaddingValues(horizontal = 12.dp, vertical = 4.dp)
                        ) { Text("Modifier", color = RvtAccentText, fontSize = 11.5.sp, fontWeight = FontWeight.SemiBold) }
                        TextButton(onClick = { deleteTarget = p }) {
                            Text("Supprimer", color = RvtDanger, fontSize = 11.5.sp)
                        }
                    }
                }
            }
        }
    }

    if (showForm) {
        val current = editing
        var kind by remember(current) { mutableStateOf(current?.kind ?: "CUSTOMER") }
        var name by remember(current) { mutableStateOf(current?.name.orEmpty()) }
        var contact by remember(current) { mutableStateOf(current?.contactName.orEmpty()) }
        var phone by remember(current) { mutableStateOf(current?.phone.orEmpty()) }
        var email by remember(current) { mutableStateOf(current?.email.orEmpty()) }
        var address by remember(current) { mutableStateOf(current?.address.orEmpty()) }
        var formError by remember { mutableStateOf("") }

        FormDialogShell(
            title = if (current == null) "Nouveau partenaire" else "Modifier ${current.code}",
            confirmLabel = if (busy) "Enregistrement…" else "Enregistrer",
            confirmEnabled = name.trim().length >= 2,
            busy = busy,
            onConfirm = {
                busy = true
                scope.launch {
                    runCatching {
                        if (current == null) api.createPartner(kind, name, contact, phone, email, address)
                        else api.updatePartner(current.id, name, contact, phone, email, address)
                    }.onSuccess {
                        showForm = false
                        onMessage(if (current == null) "Fiche créée." else "Fiche mise à jour.")
                        load()
                    }.onFailure { formError = it.message ?: "Erreur d’enregistrement." }
                    busy = false
                }
            },
            onDismiss = { showForm = false }
        ) {
            if (current == null) {
                ModuleFilterChips(listOf("CUSTOMER" to "Client", "SUPPLIER" to "Fournisseur"), kind) { kind = it }
            }
            OutlinedTextField(value = name, onValueChange = { name = it; formError = "" }, label = { Text("Raison sociale") }, singleLine = true, modifier = Modifier.fillMaxWidth(), colors = rvtInputColors())
            OutlinedTextField(value = contact, onValueChange = { contact = it }, label = { Text("Contact") }, singleLine = true, modifier = Modifier.fillMaxWidth(), colors = rvtInputColors())
            OutlinedTextField(
                value = phone,
                onValueChange = { phone = it },
                label = { Text("Téléphone") },
                keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Phone),
                singleLine = true,
                modifier = Modifier.fillMaxWidth(),
                colors = rvtInputColors()
            )
            OutlinedTextField(
                value = email,
                onValueChange = { email = it },
                label = { Text("E-mail") },
                keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Email),
                singleLine = true,
                modifier = Modifier.fillMaxWidth(),
                colors = rvtInputColors()
            )
            OutlinedTextField(value = address, onValueChange = { address = it }, label = { Text("Adresse") }, singleLine = true, modifier = Modifier.fillMaxWidth(), colors = rvtInputColors())
            if (formError.isNotBlank()) Text(formError, color = RvtDanger, fontSize = 11.5.sp)
        }
    }

    deleteTarget?.let { target ->
        ConfirmDeleteDialog(
            title = "Supprimer cette fiche ?",
            description = "« ${target.name} » (${target.code}) sera supprimé définitivement.",
            busy = busy,
            onConfirm = {
                busy = true
                scope.launch {
                    runCatching { api.deletePartner(target.id) }
                        .onSuccess {
                            deleteTarget = null
                            onMessage("Partenaire supprimé.")
                            load()
                        }
                        .onFailure { onError(it) }
                    busy = false
                }
            },
            onDismiss = { deleteTarget = null }
        )
    }
}

@Composable
internal fun ApprovalsScreen(
    api: ApiClient,
    onBack: () -> Unit,
    onError: (Throwable) -> Unit,
    onMessage: (String) -> Unit
) {
    val scope = rememberCoroutineScope()
    var approvals by remember { mutableStateOf<List<ApprovalDto>>(emptyList()) }
    var loading by remember { mutableStateOf(true) }
    var loadError by remember { mutableStateOf("") }
    var filter by remember { mutableStateOf("PENDING") }
    var decisionTarget by remember { mutableStateOf<Pair<ApprovalDto, String>?>(null) }
    var reason by remember { mutableStateOf("") }
    var busy by remember { mutableStateOf(false) }

    fun load() {
        scope.launch {
            loading = true
            loadError = ""
            runCatching { api.fetchApprovals() }
                .onSuccess { approvals = it }
                .onFailure {
                    loadError = it.message ?: "Impossible de charger les approbations."
                    onError(it)
                }
            loading = false
        }
    }

    LaunchedEffect(Unit) { load() }
    BackHandler { onBack() }

    val pendingCount = approvals.count { it.status == "PENDING" || it.status == "MORE_INFO" }
    val approvedCount = approvals.count { it.status == "APPROVED" }
    val pendingVolume = approvals.filter { it.status == "PENDING" }.sumOf { it.amountMinor }

    val filtered = remember(approvals, filter) {
        if (filter == "ALL") approvals else approvals.filter { it.status == filter }
    }

    LazyColumn(
        modifier = Modifier.fillMaxSize().padding(horizontal = 16.dp),
        contentPadding = PaddingValues(top = 16.dp, bottom = 26.dp),
        verticalArrangement = Arrangement.spacedBy(12.dp)
    ) {
        item {
            ModuleTopBar(
                groupLabel = "OPÉRATIONS & TERRAIN",
                title = "Approbations",
                onBack = onBack,
                onRefresh = { load() }
            )
        }
        if (approvals.isNotEmpty()) {
            item {
                Row(horizontalArrangement = Arrangement.spacedBy(10.dp), modifier = Modifier.fillMaxWidth()) {
                    KpiMiniTile("En attente", "$pendingCount", Modifier.weight(1f), if (pendingCount > 0) RvtWarning else RvtSuccess)
                    KpiMiniTile("Approuvées", "$approvedCount", Modifier.weight(1f), RvtSuccess)
                    KpiMiniTile("Montant att.", formatDzd(pendingVolume), Modifier.weight(1.4f), RvtGold)
                }
            }
        }
        item {
            ModuleFilterChips(
                options = listOf("PENDING" to "En attente", "ALL" to "Toutes", "APPROVED" to "Approuvées", "REJECTED" to "Rejetées"),
                selected = filter,
                onSelect = { filter = it }
            )
        }
        when {
            loading -> item { LoadingStateBox() }
            loadError.isNotBlank() && approvals.isEmpty() -> item { ErrorStateCard(loadError) { load() } }
            filtered.isEmpty() -> item {
                EmptyStateCard(
                    title = "Aucune demande",
                    subtitle = "Toutes les validations de ce filtre sont traitées.",
                    iconRes = R.drawable.ic_mod_approvals
                )
            }
            else -> items(filtered, key = { it.id }) { a ->
                val tone = when (a.status) {
                    "APPROVED" -> RvtSuccess
                    "REJECTED" -> RvtDanger
                    else -> RvtWarning
                }
                val isPending = a.status == "PENDING" || a.status == "MORE_INFO"
                AccentStripeCard(
                    stripeColor = tone,
                    elevated = isPending,
                    accentBorder = isPending
                ) {
                    Row(
                        modifier = Modifier.fillMaxWidth(),
                        horizontalArrangement = Arrangement.SpaceBetween,
                        verticalAlignment = Alignment.CenterVertically
                    ) {
                        Text("${a.reference} · ${approvalKindFr(a.kind)}", color = RvtAccentText, fontSize = 11.sp, fontWeight = FontWeight.Bold)
                        StatusBadge(approvalStatusFr(a.status), tone)
                    }
                    Text(a.title, color = RvtTextPrimary, fontSize = 15.sp, fontWeight = FontWeight.Bold)
                    if (a.context.isNotBlank()) Text(a.context, color = RvtTextSecondary, fontSize = 12.sp)
                    Row(modifier = Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween, verticalAlignment = Alignment.CenterVertically) {
                        Text("Demandeur : ${a.requestedBy}", color = RvtTextSecondary, fontSize = 11.5.sp)
                        if (a.amountMinor > 0L) {
                            Text(
                                formatDzd(a.amountMinor),
                                color = RvtGold,
                                fontSize = 13.sp,
                                fontWeight = FontWeight.Bold,
                                style = MaterialTheme.typography.labelLarge.copy(fontFeatureSettings = "tnum")
                            )
                        }
                    }
                    if (!a.decisionReason.isNullOrBlank()) {
                        Text("Motif : ${a.decisionReason}", color = RvtTextSecondary, fontSize = 11.5.sp)
                    }
                    if (isPending) {
                        HorizontalDivider(color = RvtBorder.copy(alpha = 0.55f))
                        Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                            GradientPrimaryButton(
                                text = "Approuver",
                                onClick = { reason = ""; decisionTarget = a to "APPROVED" },
                                height = 38.dp,
                                modifier = Modifier.weight(1f)
                            )
                            OutlinedButton(
                                onClick = { reason = ""; decisionTarget = a to "REJECTED" },
                                shape = RoundedCornerShape(12.dp),
                                border = BorderStroke(1.dp, RvtDanger.copy(alpha = 0.7f)),
                                modifier = Modifier.height(38.dp)
                            ) { Text("Rejeter", color = RvtDanger, fontSize = 12.sp, fontWeight = FontWeight.SemiBold) }
                        }
                    }
                }
            }
        }
    }

    decisionTarget?.let { (approval, decision) ->
        val needsReason = decision == "REJECTED"
        FormDialogShell(
            title = if (needsReason) "Rejeter ${approval.reference} ?" else "Approuver ${approval.reference} ?",
            subtitle = approval.title,
            confirmLabel = if (busy) "Validation…" else "Confirmer",
            confirmEnabled = !needsReason || reason.trim().length >= 3,
            busy = busy,
            destructive = needsReason,
            onConfirm = {
                busy = true
                scope.launch {
                    runCatching { api.decideApproval(approval.id, decision, reason) }
                        .onSuccess {
                            decisionTarget = null
                            onMessage("Décision enregistrée (${approvalStatusFr(decision)}).")
                            load()
                        }
                        .onFailure { onError(it) }
                    busy = false
                }
            },
            onDismiss = { decisionTarget = null }
        ) {
            OutlinedTextField(
                value = reason,
                onValueChange = { reason = it },
                label = { Text(if (needsReason) "Motif obligatoire" else "Commentaire (optionnel)") },
                minLines = 3,
                modifier = Modifier.fillMaxWidth(),
                colors = rvtInputColors()
            )
        }
    }
}

@Composable
internal fun CalendarEventsScreen(
    api: ApiClient,
    onBack: () -> Unit,
    onQueueEvent: (title: String, startAt: String, location: String, description: String) -> Unit,
    onError: (Throwable) -> Unit,
    onMessage: (String) -> Unit
) {
    val scope = rememberCoroutineScope()
    var events by remember { mutableStateOf<List<CalendarEventDto>>(emptyList()) }
    var loading by remember { mutableStateOf(true) }
    var loadError by remember { mutableStateOf("") }
    var query by remember { mutableStateOf("") }
    var showCreate by remember { mutableStateOf(false) }
    var deleteTarget by remember { mutableStateOf<CalendarEventDto?>(null) }
    var busy by remember { mutableStateOf(false) }

    fun load() {
        scope.launch {
            loading = true
            loadError = ""
            runCatching { api.fetchCalendarEvents() }
                .onSuccess { events = it }
                .onFailure {
                    loadError = it.message ?: "Impossible de charger l’agenda."
                    onError(it)
                }
            loading = false
        }
    }

    LaunchedEffect(Unit) { load() }
    BackHandler { onBack() }

    val filtered = remember(events, query) {
        events.filter { ev ->
            matchesQuery(query, ev.title, ev.location, ev.description, ev.projectName)
        }
    }

    LazyColumn(
        modifier = Modifier.fillMaxSize().padding(horizontal = 16.dp),
        contentPadding = PaddingValues(top = 16.dp, bottom = 26.dp),
        verticalArrangement = Arrangement.spacedBy(12.dp)
    ) {
        item {
            ModuleTopBar(
                groupLabel = "OPÉRATIONS & TERRAIN",
                title = "Agenda & Planning",
                onBack = onBack,
                onRefresh = { load() },
                onAdd = { showCreate = true },
                addLabel = "RDV"
            )
        }
        item { ModuleSearchField(query, { query = it }, "Réunion, visite, lieu, chantier…") }
        when {
            loading -> item { LoadingStateBox() }
            loadError.isNotBlank() && events.isEmpty() -> item { ErrorStateCard(loadError) { load() } }
            filtered.isEmpty() -> item {
                EmptyStateCard(
                    title = "Aucun événement planifié",
                    subtitle = "Ajoutez un rendez-vous, une réunion ou une visite chantier.",
                    iconRes = R.drawable.ic_mod_calendar
                )
            }
            else -> items(filtered, key = { it.id }) { ev ->
                val datePart = ev.startAt.take(10)
                val timePart = ev.startAt.drop(11).take(5).ifBlank { "—" }
                val dayNum = datePart.takeLast(2).ifBlank { "--" }
                val monthPart = datePart.drop(5).take(2).ifBlank { "--" }
                GlassCard(elevated = true) {
                    Row(
                        modifier = Modifier.fillMaxWidth().padding(14.dp),
                        verticalAlignment = Alignment.Top,
                        horizontalArrangement = Arrangement.spacedBy(12.dp)
                    ) {
                        Column(
                            modifier = Modifier
                                .width(52.dp)
                                .clip(RoundedCornerShape(13.dp))
                                .background(RvtAccentSoft)
                                .border(1.dp, RvtAccentBright.copy(alpha = 0.45f), RoundedCornerShape(13.dp))
                                .padding(vertical = 8.dp),
                            horizontalAlignment = Alignment.CenterHorizontally
                        ) {
                            Text(dayNum, color = RvtTextPrimary, fontSize = 18.sp, fontWeight = FontWeight.Bold)
                            Text("M$monthPart", color = RvtAccentText, fontSize = 9.5.sp, fontWeight = FontWeight.Bold)
                        }
                        Column(modifier = Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(4.dp)) {
                            Row(modifier = Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween, verticalAlignment = Alignment.CenterVertically) {
                                Text("$datePart · $timePart", color = RvtGold, fontSize = 11.sp, fontWeight = FontWeight.SemiBold)
                                TextButton(onClick = { deleteTarget = ev }, contentPadding = PaddingValues(horizontal = 6.dp, vertical = 0.dp)) {
                                    Text("Suppr.", color = RvtDanger, fontSize = 11.sp)
                                }
                            }
                            Text(ev.title, color = RvtTextPrimary, fontSize = 15.sp, fontWeight = FontWeight.Bold)
                            if (ev.location.isNotBlank()) Text("Lieu : ${ev.location}", color = RvtTextSecondary, fontSize = 12.sp)
                            if (!ev.projectName.isNullOrBlank()) Text("Chantier : ${ev.projectName}", color = RvtAccentText, fontSize = 11.5.sp)
                            if (ev.description.isNotBlank()) Text(ev.description, color = RvtTextSecondary, fontSize = 12.sp)
                        }
                    }
                }
            }
        }
    }

    if (showCreate) {
        var title by remember { mutableStateOf("") }
        var dateTime by remember { mutableStateOf("${LocalDate.now()}T09:00") }
        var location by remember { mutableStateOf("") }
        var desc by remember { mutableStateOf("") }
        FormDialogShell(
            title = "Nouvel événement",
            subtitle = "Disponible même hors ligne via la file de synchronisation.",
            confirmLabel = "Planifier",
            confirmEnabled = title.trim().length >= 2 && dateTime.trim().length >= 10,
            onConfirm = {
                onQueueEvent(title.trim(), dateTime.trim(), location.trim(), desc.trim())
                showCreate = false
                load()
            },
            onDismiss = { showCreate = false }
        ) {
            OutlinedTextField(value = title, onValueChange = { title = it }, label = { Text("Titre") }, singleLine = true, modifier = Modifier.fillMaxWidth(), colors = rvtInputColors())
            val selectedDate = dateTime.take(10)
            val selectedTime = dateTime.drop(11).take(5).ifBlank { "09:00" }
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                RvtDatePickerField(
                    value = selectedDate,
                    onValueChange = { dateTime = "${it}T${selectedTime}" },
                    label = "Date",
                    modifier = Modifier.weight(1.25f)
                )
                RvtTimePickerField(
                    value = selectedTime,
                    onValueChange = { dateTime = "${selectedDate}T${it}" },
                    label = "Heure",
                    modifier = Modifier.weight(0.85f)
                )
            }
            OutlinedTextField(value = location, onValueChange = { location = it }, label = { Text("Lieu") }, singleLine = true, modifier = Modifier.fillMaxWidth(), colors = rvtInputColors())
            OutlinedTextField(value = desc, onValueChange = { desc = it }, label = { Text("Description") }, maxLines = 3, modifier = Modifier.fillMaxWidth(), colors = rvtInputColors())
        }
    }

    deleteTarget?.let { target ->
        ConfirmDeleteDialog(
            title = "Supprimer l’événement ?",
            description = "« ${target.title} » sera retiré de l’agenda.",
            busy = busy,
            onConfirm = {
                busy = true
                scope.launch {
                    runCatching { api.deleteCalendarEvent(target.id) }
                        .onSuccess { deleteTarget = null; onMessage("Événement supprimé."); load() }
                        .onFailure { onError(it) }
                    busy = false
                }
            },
            onDismiss = { deleteTarget = null }
        )
    }
}
