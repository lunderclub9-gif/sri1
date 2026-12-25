package dz.revetement.companion.ui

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
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import dz.revetement.companion.R
import dz.revetement.companion.data.*
import kotlinx.coroutines.launch

@Composable
internal fun ReportsScreen(
    api: ApiClient,
    onBack: () -> Unit,
    onError: (Throwable) -> Unit
) {
    val scope = rememberCoroutineScope()
    var analytics by remember { mutableStateOf<ReportsAnalyticsDto?>(null) }
    var loading by remember { mutableStateOf(true) }
    var loadError by remember { mutableStateOf("") }

    fun load() {
        scope.launch {
            loading = true
            loadError = ""
            runCatching { api.fetchReportsAnalytics() }
                .onSuccess { analytics = it }
                .onFailure {
                    loadError = it.message ?: "Impossible de charger les rapports."
                    onError(it)
                }
            loading = false
        }
    }

    LaunchedEffect(Unit) { load() }
    BackHandler { onBack() }

    val data = analytics
    LazyColumn(
        modifier = Modifier.fillMaxSize().padding(horizontal = 16.dp),
        contentPadding = PaddingValues(top = 16.dp, bottom = 26.dp),
        verticalArrangement = Arrangement.spacedBy(12.dp)
    ) {
        item { ModuleTopBar("PILOTAGE & SYSTÈME", "Rapports & Synthèse", onBack, { load() }) }
        when {
            loading -> item { LoadingStateBox() }
            loadError.isNotBlank() && data == null -> item { ErrorStateCard(loadError) { load() } }
            data != null -> {
                item {
                    Row(horizontalArrangement = Arrangement.spacedBy(10.dp), modifier = Modifier.fillMaxWidth()) {
                        KpiMiniTile("Chantiers", "${data.totals.totalProjects}", Modifier.weight(1f))
                        KpiMiniTile("Surface", "${data.totals.totalSurfaceM2.toInt()} m²", Modifier.weight(1f), RvtAccentText)
                    }
                }
                item {
                    Row(horizontalArrangement = Arrangement.spacedBy(10.dp), modifier = Modifier.fillMaxWidth()) {
                        KpiMiniTile("Revenus", formatDzd(data.totals.totalRevenueMinor), Modifier.weight(1f), RvtSuccess)
                        KpiMiniTile(
                            "Marge nette",
                            formatDzd(data.totals.totalMarginMinor),
                            Modifier.weight(1f),
                            if (data.totals.totalMarginMinor >= 0L) RvtGold else RvtDanger
                        )
                    }
                }
                item {
                    Row(horizontalArrangement = Arrangement.spacedBy(10.dp), modifier = Modifier.fillMaxWidth()) {
                        KpiMiniTile("Valeur stock", formatDzd(data.totals.stockValuationMinor), Modifier.weight(1f))
                        KpiMiniTile("Coût parc", formatDzd(data.totals.fleetCostMinor), Modifier.weight(1f))
                    }
                }
                if (data.monthlyCashflow.isNotEmpty()) {
                    item {
                        GlassCard(elevated = true, accentBorder = true, shapeRadius = 20.dp) {
                            Column(modifier = Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
                                Text(
                                    "FLUX DE TRÉSORERIE (6 MOIS)",
                                    color = RvtAccentText,
                                    fontSize = 10.sp,
                                    fontWeight = FontWeight.Bold,
                                    letterSpacing = 1.4.sp
                                )
                                CashflowMiniChart(
                                    labels = data.monthlyCashflow.map { it.month },
                                    revenues = data.monthlyCashflow.map { it.revenueMinor },
                                    expenses = data.monthlyCashflow.map { it.expensesMinor }
                                )
                            }
                        }
                    }
                }
                item {
                    SectionHeader(eyebrow = "DÉTAIL MENSUEL", title = "Soldes par mois")
                }
                items(data.monthlyCashflow, key = { it.month }) { m ->
                    val netColor = if (m.netMinor >= 0L) RvtSuccess else RvtDanger
                    AccentStripeCard(stripeColor = netColor) {
                        Row(modifier = Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween, verticalAlignment = Alignment.CenterVertically) {
                            Text(m.month, color = RvtTextPrimary, fontSize = 14.5.sp, fontWeight = FontWeight.Bold)
                            StatusBadge(formatDzd(m.netMinor), netColor)
                        }
                        Row(modifier = Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween) {
                            Text("Revenus : ${formatDzd(m.revenueMinor)}", color = RvtTextSecondary, fontSize = 11.5.sp)
                            Text("Dépenses : ${formatDzd(m.expensesMinor)}", color = RvtTextSecondary, fontSize = 11.5.sp)
                        }
                    }
                }
            }
        }
    }
}

private enum class AdminSectionKey(val groupId: String, val label: String) {
    COMPANY("org", "Configuration"),
    ACTIVITIES("org", "Activités"),
    APPROVALS("org", "Approbations"),
    USERS("security", "Utilisateurs & rôles"),
    DEVICES("security", "Appareils & sessions"),
    AUDIT("security", "Journal d’audit"),
    BACKUPS("continuity", "Sauvegardes"),
    DOCS("continuity", "Guides d’utilisation"),
    DIAGNOSTICS("continuity", "État du système")
}

private data class AdminNavGroup(val id: String, val label: String, val items: List<AdminSectionKey>)

private fun adminRoleLabelFr(role: String): String = when (role.uppercase()) {
    "OWNER" -> "Propriétaire"
    "ADMIN" -> "Administrateur"
    "MANAGER" -> "Responsable"
    "SUPERVISOR" -> "Chef de chantier"
    "ACCOUNTANT" -> "Comptable"
    "EMPLOYEE" -> "Collaborateur"
    else -> role
}

private fun formatUptimeFr(seconds: Long): String {
    val days = seconds / 86400
    val hours = (seconds % 86400) / 3600
    val minutes = (seconds % 3600) / 60
    return when {
        days > 0 -> "${days} j ${hours} h"
        hours > 0 -> "${hours} h ${minutes} min"
        else -> "${minutes.coerceAtLeast(1)} min"
    }
}

private fun platformLabelFr(platform: String): String = when (platform.uppercase()) {
    "WINDOWS_ERP" -> "Poste Windows"
    "ANDROID_COMPANION" -> "Application Android"
    "WEB" -> "Navigateur Web"
    else -> platform
}

@Composable
internal fun AdminScreen(
    api: ApiClient,
    onBack: () -> Unit,
    onError: (Throwable) -> Unit,
    onMessage: (String) -> Unit
) {
    val scope = rememberCoroutineScope()
    var activeSection by remember { mutableStateOf(AdminSectionKey.COMPANY) }
    var navExpanded by remember { mutableStateOf(false) }
    var collapsedGroups by remember { mutableStateOf(setOf<String>()) }

    var overview by remember { mutableStateOf<AdminOverviewDto?>(null) }
    var activities by remember { mutableStateOf<List<ActivityDto>>(emptyList()) }
    var approvals by remember { mutableStateOf<List<ApprovalDto>>(emptyList()) }
    var sessions by remember { mutableStateOf<List<DeviceSessionDto>>(emptyList()) }
    var health by remember { mutableStateOf<SystemHealthDto?>(null) }
    var guides by remember { mutableStateOf<List<GuideSummaryDto>>(emptyList()) }
    var activeGuide by remember { mutableStateOf<GuideDetailDto?>(null) }

    var loading by remember { mutableStateOf(true) }
    var loadError by remember { mutableStateOf("") }
    var backingUp by remember { mutableStateOf(false) }
    var verifyingBackup by remember { mutableStateOf<String?>(null) }
    var verifyResults by remember { mutableStateOf<Map<String, Pair<Boolean, String>>>(emptyMap()) }
    var canAccessFullAdmin by remember { mutableStateOf(true) }

    // Search / filters
    var userSearch by remember { mutableStateOf("") }
    var auditSearch by remember { mutableStateOf("") }
    var sessionSearch by remember { mutableStateOf("") }
    var activitySearch by remember { mutableStateOf("") }

    // Modals & confirmations
    var editCompanyOpen by remember { mutableStateOf(false) }
    var userDialogTarget by remember { mutableStateOf<AdminUserDto?>(null) }
    var createUserOpen by remember { mutableStateOf(false) }
    var resetPasswordTarget by remember { mutableStateOf<AdminUserDto?>(null) }
    var deleteUserTarget by remember { mutableStateOf<AdminUserDto?>(null) }
    var suspendUserTarget by remember { mutableStateOf<AdminUserDto?>(null) }

    var createActivityOpen by remember { mutableStateOf(false) }
    var editActivityTarget by remember { mutableStateOf<ActivityDto?>(null) }
    var deleteActivityTarget by remember { mutableStateOf<ActivityDto?>(null) }

    var revokeSessionTarget by remember { mutableStateOf<DeviceSessionDto?>(null) }
    var rejectApprovalTarget by remember { mutableStateOf<ApprovalDto?>(null) }
    var restoreBackupTarget by remember { mutableStateOf<BackupRecordDto?>(null) }
    var deleteBackupTarget by remember { mutableStateOf<BackupRecordDto?>(null) }

    fun loadAll() {
        scope.launch {
            loading = true
            loadError = ""
            val ovRes = runCatching { api.fetchAdminOverview() }
            if (ovRes.isSuccess) {
                overview = ovRes.getOrNull()
                canAccessFullAdmin = true
                runCatching { api.fetchAdminGuides() }.onSuccess { guides = it }
            } else {
                val err = ovRes.exceptionOrNull()
                if (err != null && err.message?.contains("403") == true) {
                    canAccessFullAdmin = false
                    if (activeSection in setOf(AdminSectionKey.COMPANY, AdminSectionKey.USERS, AdminSectionKey.BACKUPS, AdminSectionKey.AUDIT, AdminSectionKey.DOCS, AdminSectionKey.DIAGNOSTICS)) {
                        activeSection = AdminSectionKey.ACTIVITIES
                    }
                } else if (err != null) {
                    loadError = err.message ?: "Impossible de charger l’administration."
                    onError(err)
                }
            }
            runCatching { api.fetchActivities() }.onSuccess { activities = it }
            runCatching { api.fetchApprovals() }.onSuccess { approvals = it }
            runCatching { api.fetchDeviceSessions() }.onSuccess { sessions = it }
            if (canAccessFullAdmin && activeSection == AdminSectionKey.DIAGNOSTICS) {
                runCatching { api.fetchAdminDiagnostics() }.onSuccess { health = it }
            }
            loading = false
        }
    }

    LaunchedEffect(Unit) { loadAll() }
    LaunchedEffect(activeSection) {
        if (activeSection == AdminSectionKey.DIAGNOSTICS && canAccessFullAdmin && health == null) {
            runCatching { api.fetchAdminDiagnostics() }.onSuccess { health = it }.onFailure { onError(it) }
        }
        if (activeSection == AdminSectionKey.DOCS && canAccessFullAdmin && activeGuide == null && guides.isNotEmpty()) {
            runCatching { api.fetchAdminGuideDetail(guides.first().id) }.onSuccess { activeGuide = it }
        }
    }
    BackHandler {
        if (navExpanded) navExpanded = false else onBack()
    }

    val navGroups = remember(canAccessFullAdmin) {
        buildList {
            add(
                AdminNavGroup(
                    id = "org",
                    label = "Organisation",
                    items = buildList {
                        if (canAccessFullAdmin) add(AdminSectionKey.COMPANY)
                        add(AdminSectionKey.ACTIVITIES)
                        add(AdminSectionKey.APPROVALS)
                    }
                )
            )
            add(
                AdminNavGroup(
                    id = "security",
                    label = "Sécurité & accès",
                    items = buildList {
                        if (canAccessFullAdmin) add(AdminSectionKey.USERS)
                        add(AdminSectionKey.DEVICES)
                        if (canAccessFullAdmin) add(AdminSectionKey.AUDIT)
                    }
                )
            )
            if (canAccessFullAdmin) {
                add(
                    AdminNavGroup(
                        id = "continuity",
                        label = "Continuité & aide",
                        items = listOf(AdminSectionKey.BACKUPS, AdminSectionKey.DOCS, AdminSectionKey.DIAGNOSTICS)
                    )
                )
            }
        }
    }

    val data = overview
    val pendingApprovalsCount = approvals.count { it.status == "PENDING" }

    LazyColumn(
        modifier = Modifier.fillMaxSize().padding(horizontal = 16.dp),
        contentPadding = PaddingValues(top = 16.dp, bottom = 30.dp),
        verticalArrangement = Arrangement.spacedBy(12.dp)
    ) {
        item {
            ModuleTopBar(
                groupLabel = "PILOTAGE & SYSTÈME",
                title = if (canAccessFullAdmin) "Administration" else "Activités & approbations",
                onBack = onBack,
                onRefresh = { loadAll() }
            )
        }

        // One-handed vertical collapsible grouped section navigation (zero horizontal overflow)
        item {
            GlassCard(elevated = true, accentBorder = navExpanded, shapeRadius = 18.dp) {
                Column(modifier = Modifier.padding(14.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
                    Row(
                        modifier = Modifier.fillMaxWidth(),
                        horizontalArrangement = Arrangement.SpaceBetween,
                        verticalAlignment = Alignment.CenterVertically
                    ) {
                        Column(modifier = Modifier.weight(1f)) {
                            Text(
                                "SECTION ACTIVE",
                                color = RvtTextSecondary,
                                fontSize = 9.5.sp,
                                fontWeight = FontWeight.Bold,
                                letterSpacing = 1.1.sp
                            )
                            Text(
                                activeSection.label,
                                color = RvtTextPrimary,
                                fontSize = 15.sp,
                                fontWeight = FontWeight.Bold
                            )
                        }
                        OutlinedButton(
                            onClick = { navExpanded = !navExpanded },
                            shape = RoundedCornerShape(10.dp),
                            border = BorderStroke(1.dp, RvtAccentBright.copy(alpha = 0.45f)),
                            contentPadding = PaddingValues(horizontal = 12.dp, vertical = 6.dp)
                        ) {
                            Text(
                                if (navExpanded) "Fermer" else "Sections",
                                color = RvtAccentText,
                                fontSize = 12.sp,
                                fontWeight = FontWeight.SemiBold
                            )
                        }
                    }

                    if (navExpanded) {
                        HorizontalDivider(color = RvtBorder.copy(alpha = 0.55f))
                        navGroups.forEach { group ->
                            val isCollapsed = collapsedGroups.contains(group.id)
                            Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
                                TextButton(
                                    onClick = {
                                        collapsedGroups = if (isCollapsed) collapsedGroups - group.id else collapsedGroups + group.id
                                    },
                                    modifier = Modifier.fillMaxWidth(),
                                    contentPadding = PaddingValues(horizontal = 4.dp, vertical = 2.dp)
                                ) {
                                    Row(
                                        modifier = Modifier.fillMaxWidth(),
                                        horizontalArrangement = Arrangement.SpaceBetween,
                                        verticalAlignment = Alignment.CenterVertically
                                    ) {
                                        Text(
                                            group.label.uppercase(),
                                            color = RvtTextSecondary,
                                            fontSize = 10.5.sp,
                                            fontWeight = FontWeight.Bold,
                                            letterSpacing = 1.sp
                                        )
                                        Text(
                                            if (isCollapsed) "+" else "−",
                                            color = RvtAccentText,
                                            fontSize = 14.sp,
                                            fontWeight = FontWeight.Bold
                                        )
                                    }
                                }
                                if (!isCollapsed) {
                                    group.items.forEach { section ->
                                        val selected = section == activeSection
                                        Surface(
                                            onClick = {
                                                activeSection = section
                                                navExpanded = false
                                            },
                                            shape = RoundedCornerShape(12.dp),
                                            color = if (selected) RvtAccentSoft else androidx.compose.ui.graphics.Color.Transparent,
                                            border = if (selected) BorderStroke(1.dp, RvtAccentBright.copy(alpha = 0.45f)) else null,
                                            modifier = Modifier.fillMaxWidth()
                                        ) {
                                            Row(
                                                modifier = Modifier.fillMaxWidth().padding(horizontal = 12.dp, vertical = 10.dp),
                                                horizontalArrangement = Arrangement.SpaceBetween,
                                                verticalAlignment = Alignment.CenterVertically
                                            ) {
                                                Text(
                                                    section.label,
                                                    color = if (selected) RvtAccentText else RvtTextPrimary,
                                                    fontSize = 13.5.sp,
                                                    fontWeight = if (selected) FontWeight.Bold else FontWeight.Medium
                                                )
                                                if (section == AdminSectionKey.APPROVALS && pendingApprovalsCount > 0) {
                                                    StatusBadge("$pendingApprovalsCount", RvtWarning)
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
        }

        when {
            loading -> item { LoadingStateBox() }
            loadError.isNotBlank() && data == null && canAccessFullAdmin -> item { ErrorStateCard(loadError) { loadAll() } }

            // 1. Configuration
            activeSection == AdminSectionKey.COMPANY && data != null -> item {
                GlassCard(elevated = true, accentBorder = true, shapeRadius = 20.dp) {
                    Column(modifier = Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
                        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                            AccentIconBox(iconRes = R.drawable.ic_mod_admin, tint = RvtGold, size = 44.dp, iconSize = 20.dp)
                            Column(modifier = Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(2.dp)) {
                                Text(data.company.companyName.ifBlank { "REVÊTEMENT" }, color = RvtTextPrimary, fontSize = 17.sp, fontWeight = FontWeight.Bold)
                                Text(data.company.legalForm.ifBlank { "Identité entreprise" }, color = RvtAccentText, fontSize = 11.5.sp)
                            }
                        }
                        HorizontalDivider(color = RvtBorder.copy(alpha = 0.55f))
                        if (data.company.taxId.isNotBlank()) Text("NIF / Fiscal : ${data.company.taxId}", color = RvtTextSecondary, fontSize = 12.5.sp)
                        if (data.company.address.isNotBlank()) Text("Adresse : ${data.company.address}", color = RvtTextSecondary, fontSize = 12.5.sp)
                        if (data.company.phone.isNotBlank()) Text("Tél : ${data.company.phone}", color = RvtTextSecondary, fontSize = 12.5.sp)
                        if (data.company.email.isNotBlank()) Text("E-mail : ${data.company.email}", color = RvtTextSecondary, fontSize = 12.5.sp)
                        Text("Devise : ${data.company.currency} · TVA : ${data.company.defaultTvaBps / 100.0}%", color = RvtGold, fontSize = 12.sp, fontWeight = FontWeight.SemiBold)
                        StatusBadge(
                            if (data.company.autoBackupEnabled) "Sauvegarde auto (${data.company.autoBackupIntervalHours} h)" else "Sauvegarde manuelle",
                            if (data.company.autoBackupEnabled) RvtSuccess else RvtWarning
                        )
                        GradientPrimaryButton(
                            text = "Modifier la configuration",
                            onClick = { editCompanyOpen = true },
                            modifier = Modifier.fillMaxWidth()
                        )
                    }
                }
            }

            // 2. Activities
            activeSection == AdminSectionKey.ACTIVITIES -> {
                item {
                    OutlinedTextField(
                        value = activitySearch,
                        onValueChange = { activitySearch = it },
                        placeholder = { Text("Rechercher une activité…") },
                        singleLine = true,
                        colors = rvtInputColors(),
                        modifier = Modifier.fillMaxWidth()
                    )
                }
                item {
                    GradientPrimaryButton(
                        text = "Nouvelle activité",
                        onClick = { createActivityOpen = true },
                        modifier = Modifier.fillMaxWidth()
                    )
                }
                val filtered = activities.filter { matchesQuery(activitySearch, it.displayName, it.description) }
                if (filtered.isEmpty()) item {
                    EmptyStateCard("Aucune activité", "Ajoutez ou modifiez vos métiers industriels.", R.drawable.ic_mod_admin)
                } else items(filtered, key = { it.id }) { a ->
                    GlassCard {
                        Column(modifier = Modifier.padding(14.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                            Row(modifier = Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween, verticalAlignment = Alignment.CenterVertically) {
                                Column(modifier = Modifier.weight(1f)) {
                                    Text(a.displayName, color = RvtTextPrimary, fontSize = 14.5.sp, fontWeight = FontWeight.Bold)
                                    Text(a.description.ifBlank { "Aucune description." }, color = RvtTextSecondary, fontSize = 11.5.sp, maxLines = 2, overflow = TextOverflow.Ellipsis)
                                }
                                StatusBadge(if (a.isActive) "Active" else "Désactivée", if (a.isActive) RvtSuccess else RvtTextSecondary)
                            }
                            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                                OutlinedButton(onClick = { editActivityTarget = a }, shape = RoundedCornerShape(10.dp), contentPadding = PaddingValues(horizontal = 10.dp, vertical = 4.dp)) {
                                    Text("Modifier", fontSize = 11.sp, color = RvtTextPrimary)
                                }
                                OutlinedButton(
                                    onClick = {
                                        scope.launch {
                                            runCatching { api.toggleActivity(a.id, !a.isActive) }
                                                .onSuccess { onMessage(if (a.isActive) "Activité désactivée." else "Activité réactivée."); loadAll() }
                                                .onFailure { onError(it) }
                                        }
                                    },
                                    shape = RoundedCornerShape(10.dp),
                                    contentPadding = PaddingValues(horizontal = 10.dp, vertical = 4.dp)
                                ) {
                                    Text(if (a.isActive) "Désactiver" else "Réactiver", fontSize = 11.sp, color = RvtAccentText)
                                }
                                TextButton(onClick = { deleteActivityTarget = a }) {
                                    Text("Supprimer", fontSize = 11.sp, color = RvtDanger)
                                }
                            }
                        }
                    }
                }
            }

            // 3. Approvals
            activeSection == AdminSectionKey.APPROVALS -> {
                if (approvals.isEmpty()) item {
                    EmptyStateCard("Aucune approbation", "Les demandes soumises par les équipes s’afficheront ici.", R.drawable.ic_shield)
                } else items(approvals, key = { it.id }) { a ->
                    GlassCard {
                        Column(modifier = Modifier.padding(14.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
                            Row(modifier = Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween) {
                                Text("${a.reference} · ${a.requestedBy}", color = RvtTextSecondary, fontSize = 11.sp)
                                StatusBadge(a.status, if (a.status == "APPROVED") RvtSuccess else if (a.status == "REJECTED") RvtDanger else RvtWarning)
                            }
                            Text(a.title, color = RvtTextPrimary, fontSize = 14.sp, fontWeight = FontWeight.Bold)
                            Text(formatDzd(a.amountMinor), color = RvtGold, fontSize = 13.sp, fontWeight = FontWeight.SemiBold)
                            if (a.status == "PENDING") {
                                Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                                    GradientPrimaryButton(
                                        text = "Approuver",
                                        onClick = {
                                            scope.launch {
                                                runCatching { api.decideApproval(a.id, "APPROVED", "") }
                                                    .onSuccess { onMessage("Demande approuvée."); loadAll() }
                                                    .onFailure { onError(it) }
                                            }
                                        },
                                        height = 38.dp,
                                        modifier = Modifier.weight(1f)
                                    )
                                    OutlinedButton(
                                        onClick = { rejectApprovalTarget = a },
                                        border = BorderStroke(1.dp, RvtDanger.copy(alpha = 0.6f)),
                                        shape = RoundedCornerShape(12.dp),
                                        modifier = Modifier.weight(1f)
                                    ) {
                                        Text("Rejeter", color = RvtDanger, fontSize = 12.sp)
                                    }
                                }
                            }
                        }
                    }
                }
            }

            // 4. Users & Roles
            activeSection == AdminSectionKey.USERS && data != null -> {
                item {
                    OutlinedTextField(
                        value = userSearch,
                        onValueChange = { userSearch = it },
                        placeholder = { Text("Rechercher nom, e-mail, rôle…") },
                        singleLine = true,
                        colors = rvtInputColors(),
                        modifier = Modifier.fillMaxWidth()
                    )
                }
                item {
                    GradientPrimaryButton(
                        text = "Nouveau compte",
                        onClick = { createUserOpen = true },
                        modifier = Modifier.fillMaxWidth()
                    )
                }
                val filtered = data.users.filter { matchesQuery(userSearch, it.fullName, it.email, it.jobTitle, adminRoleLabelFr(it.role)) }
                items(filtered, key = { it.id }) { u ->
                    GlassCard {
                        Column(modifier = Modifier.padding(14.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
                            Row(horizontalArrangement = Arrangement.spacedBy(12.dp), verticalAlignment = Alignment.CenterVertically) {
                                UserInitialsAvatar(name = u.fullName, size = 40.dp)
                                Column(modifier = Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(2.dp)) {
                                    Text(u.fullName, color = RvtTextPrimary, fontSize = 14.5.sp, fontWeight = FontWeight.Bold, maxLines = 1, overflow = TextOverflow.Ellipsis)
                                    Text("${u.email} · ${adminRoleLabelFr(u.role)}", color = RvtTextSecondary, fontSize = 11.sp, maxLines = 1, overflow = TextOverflow.Ellipsis)
                                    if (u.jobTitle.isNotBlank()) Text(u.jobTitle, color = RvtAccentText, fontSize = 11.sp)
                                }
                                StatusBadge(if (u.isActive) "Actif" else "Suspendu", if (u.isActive) RvtSuccess else RvtDanger)
                            }
                            if (u.role != "OWNER") {
                                Row(horizontalArrangement = Arrangement.spacedBy(6.dp), modifier = Modifier.fillMaxWidth()) {
                                    OutlinedButton(onClick = { userDialogTarget = u }, shape = RoundedCornerShape(10.dp), contentPadding = PaddingValues(horizontal = 8.dp, vertical = 4.dp)) {
                                        Text("Modifier", fontSize = 11.sp, color = RvtTextPrimary)
                                    }
                                    OutlinedButton(onClick = { resetPasswordTarget = u }, shape = RoundedCornerShape(10.dp), contentPadding = PaddingValues(horizontal = 8.dp, vertical = 4.dp)) {
                                        Text("Mot de passe", fontSize = 11.sp, color = RvtAccentText)
                                    }
                                    OutlinedButton(
                                        onClick = {
                                            if (u.isActive) suspendUserTarget = u
                                            else scope.launch {
                                                runCatching { api.toggleAdminUser(u.id) }
                                                    .onSuccess { onMessage("Compte réactivé."); loadAll() }
                                                    .onFailure { onError(it) }
                                            }
                                        },
                                        shape = RoundedCornerShape(10.dp),
                                        contentPadding = PaddingValues(horizontal = 8.dp, vertical = 4.dp)
                                    ) {
                                        Text(if (u.isActive) "Suspendre" else "Réactiver", fontSize = 11.sp, color = if (u.isActive) RvtWarning else RvtSuccess)
                                    }
                                    TextButton(onClick = { deleteUserTarget = u }) {
                                        Text("Suppr.", fontSize = 11.sp, color = RvtDanger)
                                    }
                                }
                            }
                        }
                    }
                }
            }

            // 5. Devices & Sessions
            activeSection == AdminSectionKey.DEVICES -> {
                item {
                    OutlinedTextField(
                        value = sessionSearch,
                        onValueChange = { sessionSearch = it },
                        placeholder = { Text("Rechercher un appareil ou utilisateur…") },
                        singleLine = true,
                        colors = rvtInputColors(),
                        modifier = Modifier.fillMaxWidth()
                    )
                }
                val filtered = sessions.filter { matchesQuery(sessionSearch, it.deviceName, it.userName, it.platform) }
                if (filtered.isEmpty()) item {
                    EmptyStateCard("Aucune session", "Aucun appareil ne correspond à votre filtre.", R.drawable.ic_shield)
                } else items(filtered, key = { it.id }) { s ->
                    GlassCard {
                        Row(
                            modifier = Modifier.fillMaxWidth().padding(14.dp),
                            horizontalArrangement = Arrangement.SpaceBetween,
                            verticalAlignment = Alignment.CenterVertically
                        ) {
                            Column(modifier = Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(2.dp)) {
                                Text(
                                    if (s.isCurrent) "${s.deviceName} · actuelle" else s.deviceName,
                                    color = RvtTextPrimary, fontSize = 13.5.sp, fontWeight = FontWeight.Bold
                                )
                                Text("${s.userName} · ${platformLabelFr(s.platform)}", color = RvtTextSecondary, fontSize = 11.sp)
                                Text("Actif : ${s.lastActiveAt.replace("T", " ").take(16)}", color = RvtTextSecondary, fontSize = 10.5.sp)
                            }
                            if (!s.revokedAt.isNullOrBlank()) {
                                StatusBadge("Révoqué", RvtDanger)
                            } else {
                                OutlinedButton(
                                    onClick = { revokeSessionTarget = s },
                                    border = BorderStroke(1.dp, RvtDanger.copy(alpha = 0.6f)),
                                    shape = RoundedCornerShape(10.dp),
                                    contentPadding = PaddingValues(horizontal = 10.dp, vertical = 4.dp)
                                ) {
                                    Text("Révoquer", color = RvtDanger, fontSize = 11.sp)
                                }
                            }
                        }
                    }
                }
            }

            // 6. Audit Log
            activeSection == AdminSectionKey.AUDIT && data != null -> {
                item {
                    OutlinedTextField(
                        value = auditSearch,
                        onValueChange = { auditSearch = it },
                        placeholder = { Text("Filtrer collaborateur, action, résumé…") },
                        singleLine = true,
                        colors = rvtInputColors(),
                        modifier = Modifier.fillMaxWidth()
                    )
                }
                val filtered = data.auditEvents.filter { matchesQuery(auditSearch, it.actorName, it.action, it.summary, adminRoleLabelFr(it.actorRole)) }
                if (filtered.isEmpty()) item {
                    EmptyStateCard("Aucun événement", "Modifiez votre filtre d’audit.", R.drawable.ic_shield)
                } else items(filtered, key = { it.id }) { ev ->
                    AccentStripeCard(stripeColor = RvtAccentText) {
                        Row(modifier = Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween) {
                            Text("${ev.actorName} · ${ev.action}", color = RvtAccentText, fontSize = 11.sp, fontWeight = FontWeight.Bold)
                            Text(ev.createdAt.replace("T", " ").take(16), color = RvtTextSecondary, fontSize = 10.5.sp)
                        }
                        Text(ev.summary, color = RvtTextPrimary, fontSize = 12.5.sp)
                    }
                }
            }

            // 7. Backups
            activeSection == AdminSectionKey.BACKUPS && data != null -> {
                item {
                    GradientPrimaryButton(
                        text = if (backingUp) "Sauvegarde en cours…" else "Créer une sauvegarde maintenant",
                        onClick = {
                            backingUp = true
                            scope.launch {
                                runCatching { api.triggerBackup() }
                                    .onSuccess { onMessage("Sauvegarde créée avec succès."); loadAll() }
                                    .onFailure { onError(it) }
                                backingUp = false
                            }
                        },
                        enabled = !backingUp,
                        modifier = Modifier.fillMaxWidth(),
                        leadingIcon = R.drawable.ic_shield
                    )
                }
                if (data.backups.isEmpty()) item {
                    EmptyStateCard("Aucune sauvegarde", "Déclenchez une première sauvegarde sécurisée.", R.drawable.ic_shield)
                } else items(data.backups, key = { it.fileName }) { b ->
                    val check = verifyResults[b.fileName]
                    GlassCard {
                        Column(modifier = Modifier.padding(14.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                                AccentIconBox(iconRes = R.drawable.ic_shield, tint = RvtSuccess, size = 36.dp, iconSize = 16.dp)
                                Column(modifier = Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(2.dp)) {
                                    Text(b.fileName, color = RvtTextPrimary, fontSize = 12.5.sp, fontWeight = FontWeight.SemiBold, maxLines = 1, overflow = TextOverflow.Ellipsis)
                                    Text("${b.createdAt.replace("T", " ").take(16)} · ${formatFileSize(b.sizeBytes)}", color = RvtTextSecondary, fontSize = 11.sp)
                                }
                            }
                            if (check != null) {
                                Text(check.second, color = if (check.first) RvtSuccess else RvtDanger, fontSize = 11.sp, fontWeight = FontWeight.SemiBold)
                            }
                            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                                OutlinedButton(
                                    onClick = {
                                        verifyingBackup = b.fileName
                                        scope.launch {
                                            runCatching { api.verifyBackup(b.fileName) }
                                                .onSuccess { r ->
                                                    val msg = if (r.valid) "Intégrité OK (${r.projectCount} chantier(s), ${r.uploadedFilesChecked} doc(s))"
                                                    else "Alerte : ${r.missingCount} fichier(s) manquant(s)"
                                                    verifyResults = verifyResults + (b.fileName to (r.valid to msg))
                                                    onMessage(msg)
                                                }
                                                .onFailure { onError(it) }
                                            verifyingBackup = null
                                        }
                                    },
                                    enabled = verifyingBackup != b.fileName,
                                    shape = RoundedCornerShape(10.dp),
                                    contentPadding = PaddingValues(horizontal = 10.dp, vertical = 4.dp)
                                ) {
                                    Text(if (verifyingBackup == b.fileName) "Vérif…" else "Vérifier", fontSize = 11.sp, color = RvtTextPrimary)
                                }
                                OutlinedButton(
                                    onClick = { restoreBackupTarget = b },
                                    border = BorderStroke(1.dp, RvtWarning.copy(alpha = 0.6f)),
                                    shape = RoundedCornerShape(10.dp),
                                    contentPadding = PaddingValues(horizontal = 10.dp, vertical = 4.dp)
                                ) {
                                    Text("Restaurer", fontSize = 11.sp, color = RvtWarning)
                                }
                                TextButton(onClick = { deleteBackupTarget = b }) {
                                    Text("Supprimer", fontSize = 11.sp, color = RvtDanger)
                                }
                            }
                        }
                    }
                }
            }

            // 8. Guides d'utilisation
            activeSection == AdminSectionKey.DOCS -> {
                if (guides.isEmpty()) item {
                    EmptyStateCard("Aucun guide", "Aucun guide pratique n’est disponible pour le moment.", R.drawable.ic_mod_admin)
                } else {
                    items(guides, key = { it.id }) { g ->
                        val selected = activeGuide?.id == g.id
                        GlassCard(
                            accentBorder = selected,
                            onClick = {
                                scope.launch {
                                    runCatching { api.fetchAdminGuideDetail(g.id) }
                                        .onSuccess { activeGuide = it }
                                        .onFailure { onError(it) }
                                }
                            }
                        ) {
                            Column(modifier = Modifier.padding(14.dp), verticalArrangement = Arrangement.spacedBy(2.dp)) {
                                Text(g.title, color = if (selected) RvtAccentText else RvtTextPrimary, fontSize = 13.5.sp, fontWeight = FontWeight.Bold)
                                Text(g.audience, color = RvtTextSecondary, fontSize = 11.sp)
                            }
                        }
                    }
                    val detail = activeGuide
                    if (detail != null) item {
                        GlassCard(elevated = true, accentBorder = true, shapeRadius = 20.dp) {
                            Column(modifier = Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
                                Text(detail.title, color = RvtTextPrimary, fontSize = 16.sp, fontWeight = FontWeight.Bold)
                                Text(detail.subtitle, color = RvtTextSecondary, fontSize = 12.sp)
                                HorizontalDivider(color = RvtBorder.copy(alpha = 0.55f))
                                detail.sections.forEach { sec ->
                                    Text(sec.heading, color = RvtAccentText, fontSize = 13.sp, fontWeight = FontWeight.Bold)
                                    sec.paragraphs.forEach { p -> Text(p, color = RvtTextSecondary, fontSize = 12.sp) }
                                    sec.bullets.forEach { b -> Text("• $b", color = RvtTextPrimary, fontSize = 12.sp) }
                                }
                            }
                        }
                    }
                }
            }

            // 9. Diagnostics / System Health
            activeSection == AdminSectionKey.DIAGNOSTICS -> {
                val h = health
                if (h == null) item { LoadingStateBox() } else {
                    item {
                        Row(horizontalArrangement = Arrangement.spacedBy(10.dp), modifier = Modifier.fillMaxWidth()) {
                            KpiMiniTile("Disponibilité", if (h.status == "ok") "Opérationnel" else "À vérifier", Modifier.weight(1f), if (h.status == "ok") RvtSuccess else RvtWarning)
                            KpiMiniTile("Actif depuis", formatUptimeFr(h.uptimeSeconds), Modifier.weight(1f), RvtAccentText)
                        }
                    }
                    item {
                        Row(horizontalArrangement = Arrangement.spacedBy(10.dp), modifier = Modifier.fillMaxWidth()) {
                            KpiMiniTile("Base de données", formatFileSize(h.dbSizeBytes), Modifier.weight(1f))
                            KpiMiniTile("Sessions", "${h.activeSessionsCount}", Modifier.weight(1f), RvtGold)
                        }
                    }
                    item {
                        GlassCard {
                            Column(modifier = Modifier.padding(14.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
                                Text("Documents joints : ${h.uploadCount} (${formatFileSize(h.uploadSizeBytes)})", color = RvtTextPrimary, fontSize = 12.5.sp)
                                Text("Sauvegardes : ${h.backupCount}", color = RvtTextPrimary, fontSize = 12.5.sp)
                                Text(
                                    if (h.autoBackupEnabled) "Sauvegarde auto : Active (${h.autoBackupIntervalHours} h)" else "Sauvegarde auto : Désactivée",
                                    color = if (h.autoBackupEnabled) RvtSuccess else RvtWarning,
                                    fontSize = 12.5.sp,
                                    fontWeight = FontWeight.SemiBold
                                )
                                Text("Dernière vérif. : ${h.timestamp.replace("T", " ").take(19)}", color = RvtTextSecondary, fontSize = 11.sp)
                            }
                        }
                    }
                }
            }
        }
    }

    // --- Interactive Dialogs with in-dialog validation & error preservation ---
    if (editCompanyOpen && data != null) {
        var cName by remember(data.company) { mutableStateOf(data.company.companyName) }
        var cLegal by remember(data.company) { mutableStateOf(data.company.legalForm) }
        var cTax by remember(data.company) { mutableStateOf(data.company.taxId) }
        var cAddr by remember(data.company) { mutableStateOf(data.company.address) }
        var cPhone by remember(data.company) { mutableStateOf(data.company.phone) }
        var cEmail by remember(data.company) { mutableStateOf(data.company.email) }
        var cTva by remember(data.company) { mutableStateOf(if (data.company.defaultTvaBps > 0) (data.company.defaultTvaBps / 100.0).toString() else "") }
        var cAuto by remember(data.company) { mutableStateOf(data.company.autoBackupEnabled) }
        var cHours by remember(data.company) { mutableStateOf(data.company.autoBackupIntervalHours.toString()) }
        var dialogError by remember { mutableStateOf("") }
        var saving by remember { mutableStateOf(false) }

        AlertDialog(
            onDismissRequest = { editCompanyOpen = false },
            containerColor = RvtPanelElevated,
            title = { Text("Modifier la configuration", color = RvtTextPrimary, fontWeight = FontWeight.Bold) },
            text = {
                Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                    if (dialogError.isNotBlank()) Text(dialogError, color = RvtDanger, fontSize = 12.sp)
                    OutlinedTextField(cName, { cName = it }, label = { Text("Raison sociale") }, singleLine = true, colors = rvtInputColors())
                    OutlinedTextField(cLegal, { cLegal = it }, label = { Text("Forme juridique") }, singleLine = true, colors = rvtInputColors())
                    OutlinedTextField(cTax, { cTax = it }, label = { Text("NIF / Identifiant fiscal") }, singleLine = true, colors = rvtInputColors())
                    OutlinedTextField(cTva, { cTva = it }, label = { Text("TVA par défaut (%)") }, singleLine = true, colors = rvtInputColors())
                    OutlinedTextField(cPhone, { cPhone = it }, label = { Text("Téléphone") }, singleLine = true, colors = rvtInputColors())
                    OutlinedTextField(cEmail, { cEmail = it }, label = { Text("E-mail officiel") }, singleLine = true, colors = rvtInputColors())
                    OutlinedTextField(cAddr, { cAddr = it }, label = { Text("Adresse") }, singleLine = true, colors = rvtInputColors())
                    Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.SpaceBetween, modifier = Modifier.fillMaxWidth()) {
                        Text("Sauvegarde auto", color = RvtTextPrimary, fontSize = 13.sp)
                        Switch(checked = cAuto, onCheckedChange = { cAuto = it })
                    }
                    OutlinedTextField(cHours, { cHours = it }, label = { Text("Intervalle (heures)") }, singleLine = true, colors = rvtInputColors(), enabled = cAuto)
                }
            },
            confirmButton = {
                TextButton(enabled = !saving, onClick = {
                    if (cName.trim().length < 2) { dialogError = "Raison sociale requise (2 car. min)."; return@TextButton }
                    saving = true; dialogError = ""
                    scope.launch {
                        runCatching {
                            api.updateAdminCompany(
                                cName, cLegal, cTax, cAddr, cPhone, cEmail,
                                ((cTva.toDoubleOrNull() ?: 0.0) * 100).toInt(),
                                cAuto, cHours.toIntOrNull() ?: 24
                            )
                        }.onSuccess { editCompanyOpen = false; onMessage("Configuration mise à jour."); loadAll() }
                            .onFailure { dialogError = it.message ?: "Échec de l’enregistrement." }
                        saving = false
                    }
                }) { Text(if (saving) "Enreg…" else "Enregistrer", color = RvtAccentText, fontWeight = FontWeight.Bold) }
            },
            dismissButton = { TextButton(onClick = { editCompanyOpen = false }) { Text("Annuler", color = RvtTextSecondary) } }
        )
    }

    if (createUserOpen || userDialogTarget != null) {
        val editing = userDialogTarget
        var fName by remember(editing) { mutableStateOf(editing?.fullName ?: "") }
        var fEmail by remember(editing) { mutableStateOf(editing?.email ?: "") }
        var fRole by remember(editing) { mutableStateOf(editing?.role ?: "EMPLOYEE") }
        var fTitle by remember(editing) { mutableStateOf(editing?.jobTitle ?: "") }
        var fPhone by remember(editing) { mutableStateOf(editing?.phone ?: "") }
        var fPassword by remember(editing) { mutableStateOf("") }
        var dialogError by remember { mutableStateOf("") }
        var saving by remember { mutableStateOf(false) }

        AlertDialog(
            onDismissRequest = { createUserOpen = false; userDialogTarget = null },
            containerColor = RvtPanelElevated,
            title = { Text(if (editing != null) "Modifier le compte" else "Nouveau compte", color = RvtTextPrimary, fontWeight = FontWeight.Bold) },
            text = {
                Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                    if (dialogError.isNotBlank()) Text(dialogError, color = RvtDanger, fontSize = 12.sp)
                    OutlinedTextField(fName, { fName = it }, label = { Text("Nom complet") }, singleLine = true, colors = rvtInputColors())
                    OutlinedTextField(fEmail, { fEmail = it }, label = { Text("E-mail") }, singleLine = true, colors = rvtInputColors())
                    OutlinedTextField(fTitle, { fTitle = it }, label = { Text("Fonction") }, singleLine = true, colors = rvtInputColors())
                    OutlinedTextField(fPhone, { fPhone = it }, label = { Text("Téléphone") }, singleLine = true, colors = rvtInputColors())
                    OutlinedTextField(fRole, { fRole = it.uppercase() }, label = { Text("Rôle (ADMIN/MANAGER/SUPERVISOR/ACCOUNTANT/EMPLOYEE)") }, singleLine = true, colors = rvtInputColors())
                    if (editing == null) {
                        OutlinedTextField(fPassword, { fPassword = it }, label = { Text("Mot de passe (8 car. min)") }, singleLine = true, colors = rvtInputColors())
                    }
                }
            },
            confirmButton = {
                TextButton(enabled = !saving, onClick = {
                    if (fName.trim().length < 2 || fTitle.trim().length < 2) { dialogError = "Nom et fonction requis."; return@TextButton }
                    if (editing == null && fPassword.length < 8) { dialogError = "Mot de passe de 8 caractères minimum."; return@TextButton }
                    saving = true; dialogError = ""
                    scope.launch {
                        runCatching {
                            if (editing != null) api.updateAdminUser(editing.id, fName, fEmail, fRole, fTitle, fPhone)
                            else api.createAdminUser(fName, fEmail, fRole, fTitle, fPhone, fPassword)
                        }.onSuccess {
                            createUserOpen = false; userDialogTarget = null
                            onMessage(if (editing != null) "Compte mis à jour." else "Compte créé."); loadAll()
                        }.onFailure { dialogError = it.message ?: "Échec de l’opération." }
                        saving = false
                    }
                }) { Text(if (saving) "Enreg…" else "Valider", color = RvtAccentText, fontWeight = FontWeight.Bold) }
            },
            dismissButton = { TextButton(onClick = { createUserOpen = false; userDialogTarget = null }) { Text("Annuler", color = RvtTextSecondary) } }
        )
    }

    if (resetPasswordTarget != null) {
        val target = resetPasswordTarget!!
        var newPass by remember(target) { mutableStateOf("") }
        var dialogError by remember { mutableStateOf("") }
        var saving by remember { mutableStateOf(false) }
        AlertDialog(
            onDismissRequest = { resetPasswordTarget = null },
            containerColor = RvtPanelElevated,
            title = { Text("Mot de passe — ${target.fullName}", color = RvtTextPrimary, fontWeight = FontWeight.Bold) },
            text = {
                Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                    if (dialogError.isNotBlank()) Text(dialogError, color = RvtDanger, fontSize = 12.sp)
                    OutlinedTextField(newPass, { newPass = it }, label = { Text("Nouveau mot de passe (8 car. min)") }, singleLine = true, colors = rvtInputColors())
                }
            },
            confirmButton = {
                TextButton(enabled = !saving, onClick = {
                    if (newPass.length < 8) { dialogError = "8 caractères minimum."; return@TextButton }
                    saving = true; dialogError = ""
                    scope.launch {
                        runCatching { api.resetAdminUserPassword(target.id, newPass) }
                            .onSuccess { resetPasswordTarget = null; onMessage("Mot de passe réinitialisé."); loadAll() }
                            .onFailure { dialogError = it.message ?: "Échec." }
                        saving = false
                    }
                }) { Text("Réinitialiser", color = RvtAccentText, fontWeight = FontWeight.Bold) }
            },
            dismissButton = { TextButton(onClick = { resetPasswordTarget = null }) { Text("Annuler", color = RvtTextSecondary) } }
        )
    }

    if (createActivityOpen || editActivityTarget != null) {
        val editing = editActivityTarget
        var aName by remember(editing) { mutableStateOf(editing?.displayName ?: "") }
        var aDesc by remember(editing) { mutableStateOf(editing?.description ?: "") }
        var dialogError by remember { mutableStateOf("") }
        var saving by remember { mutableStateOf(false) }
        AlertDialog(
            onDismissRequest = { createActivityOpen = false; editActivityTarget = null },
            containerColor = RvtPanelElevated,
            title = { Text(if (editing != null) "Modifier l’activité" else "Nouvelle activité", color = RvtTextPrimary, fontWeight = FontWeight.Bold) },
            text = {
                Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                    if (dialogError.isNotBlank()) Text(dialogError, color = RvtDanger, fontSize = 12.sp)
                    OutlinedTextField(aName, { aName = it }, label = { Text("Nom affiché") }, singleLine = true, colors = rvtInputColors())
                    OutlinedTextField(aDesc, { aDesc = it }, label = { Text("Description") }, colors = rvtInputColors())
                }
            },
            confirmButton = {
                TextButton(enabled = !saving, onClick = {
                    if (aName.trim().length < 2) { dialogError = "Nom requis (2 car. min)."; return@TextButton }
                    saving = true; dialogError = ""
                    scope.launch {
                        runCatching {
                            if (editing != null) api.updateActivity(editing.id, aName, aDesc, editing.colorHex)
                            else api.createActivity(aName, aDesc, "#A51E50")
                        }.onSuccess {
                            createActivityOpen = false; editActivityTarget = null
                            onMessage("Activité enregistrée."); loadAll()
                        }.onFailure { dialogError = it.message ?: "Échec." }
                        saving = false
                    }
                }) { Text("Valider", color = RvtAccentText, fontWeight = FontWeight.Bold) }
            },
            dismissButton = { TextButton(onClick = { createActivityOpen = false; editActivityTarget = null }) { Text("Annuler", color = RvtTextSecondary) } }
        )
    }

    if (rejectApprovalTarget != null) {
        val target = rejectApprovalTarget!!
        var reason by remember(target) { mutableStateOf("") }
        var dialogError by remember { mutableStateOf("") }
        AlertDialog(
            onDismissRequest = { rejectApprovalTarget = null },
            containerColor = RvtPanelElevated,
            title = { Text("Rejeter ${target.reference}", color = RvtTextPrimary, fontWeight = FontWeight.Bold) },
            text = {
                Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                    if (dialogError.isNotBlank()) Text(dialogError, color = RvtDanger, fontSize = 12.sp)
                    OutlinedTextField(reason, { reason = it }, label = { Text("Motif obligatoire") }, colors = rvtInputColors())
                }
            },
            confirmButton = {
                TextButton(onClick = {
                    if (reason.isBlank()) { dialogError = "Motif requis."; return@TextButton }
                    scope.launch {
                        runCatching { api.decideApproval(target.id, "REJECTED", reason.trim()) }
                            .onSuccess { rejectApprovalTarget = null; onMessage("Demande rejetée."); loadAll() }
                            .onFailure { dialogError = it.message ?: "Échec." }
                    }
                }) { Text("Confirmer le rejet", color = RvtDanger, fontWeight = FontWeight.Bold) }
            },
            dismissButton = { TextButton(onClick = { rejectApprovalTarget = null }) { Text("Annuler", color = RvtTextSecondary) } }
        )
    }

    // Destructive confirmation dialogs
    if (suspendUserTarget != null) {
        val target = suspendUserTarget!!
        AlertDialog(
            onDismissRequest = { suspendUserTarget = null },
            containerColor = RvtPanelElevated,
            title = { Text("Suspendre ${target.fullName} ?", color = RvtTextPrimary, fontWeight = FontWeight.Bold) },
            text = { Text("Ses sessions actives seront immédiatement révoquées.", color = RvtTextSecondary, fontSize = 13.sp) },
            confirmButton = {
                TextButton(onClick = {
                    scope.launch {
                        runCatching { api.toggleAdminUser(target.id) }
                            .onSuccess { suspendUserTarget = null; onMessage("Compte suspendu."); loadAll() }
                            .onFailure { onError(it) }
                    }
                }) { Text("Confirmer", color = RvtDanger, fontWeight = FontWeight.Bold) }
            },
            dismissButton = { TextButton(onClick = { suspendUserTarget = null }) { Text("Annuler", color = RvtTextSecondary) } }
        )
    }

    if (deleteUserTarget != null) {
        val target = deleteUserTarget!!
        AlertDialog(
            onDismissRequest = { deleteUserTarget = null },
            containerColor = RvtPanelElevated,
            title = { Text("Supprimer ${target.fullName} ?", color = RvtTextPrimary, fontWeight = FontWeight.Bold) },
            text = { Text("Action irréversible. Préférez « Suspendre » si le compte possède un historique.", color = RvtTextSecondary, fontSize = 13.sp) },
            confirmButton = {
                TextButton(onClick = {
                    scope.launch {
                        runCatching { api.deleteAdminUser(target.id) }
                            .onSuccess { deleteUserTarget = null; onMessage("Compte supprimé."); loadAll() }
                            .onFailure { onError(it) }
                    }
                }) { Text("Supprimer", color = RvtDanger, fontWeight = FontWeight.Bold) }
            },
            dismissButton = { TextButton(onClick = { deleteUserTarget = null }) { Text("Annuler", color = RvtTextSecondary) } }
        )
    }

    if (deleteActivityTarget != null) {
        val target = deleteActivityTarget!!
        AlertDialog(
            onDismissRequest = { deleteActivityTarget = null },
            containerColor = RvtPanelElevated,
            title = { Text("Supprimer ${target.displayName} ?", color = RvtTextPrimary, fontWeight = FontWeight.Bold) },
            text = { Text("Les activités liées à des chantiers doivent être désactivées plutôt que supprimées.", color = RvtTextSecondary, fontSize = 13.sp) },
            confirmButton = {
                TextButton(onClick = {
                    scope.launch {
                        runCatching { api.deleteActivity(target.id) }
                            .onSuccess { deleteActivityTarget = null; onMessage("Activité supprimée."); loadAll() }
                            .onFailure { onError(it) }
                    }
                }) { Text("Supprimer", color = RvtDanger, fontWeight = FontWeight.Bold) }
            },
            dismissButton = { TextButton(onClick = { deleteActivityTarget = null }) { Text("Annuler", color = RvtTextSecondary) } }
        )
    }

    if (revokeSessionTarget != null) {
        val target = revokeSessionTarget!!
        AlertDialog(
            onDismissRequest = { revokeSessionTarget = null },
            containerColor = RvtPanelElevated,
            title = { Text("Révoquer ${target.deviceName} ?", color = RvtTextPrimary, fontWeight = FontWeight.Bold) },
            text = { Text("L’accès de cet appareil sera coupé immédiatement.", color = RvtTextSecondary, fontSize = 13.sp) },
            confirmButton = {
                TextButton(onClick = {
                    scope.launch {
                        runCatching { api.revokeDeviceSession(target.id) }
                            .onSuccess { revokeSessionTarget = null; onMessage("Session révoquée."); loadAll() }
                            .onFailure { onError(it) }
                    }
                }) { Text("Révoquer", color = RvtDanger, fontWeight = FontWeight.Bold) }
            },
            dismissButton = { TextButton(onClick = { revokeSessionTarget = null }) { Text("Annuler", color = RvtTextSecondary) } }
        )
    }

    if (restoreBackupTarget != null) {
        val target = restoreBackupTarget!!
        AlertDialog(
            onDismissRequest = { restoreBackupTarget = null },
            containerColor = RvtPanelElevated,
            title = { Text("Restaurer cette sauvegarde ?", color = RvtTextPrimary, fontWeight = FontWeight.Bold) },
            text = { Text("Les données postérieures à ${target.fileName} seront remplacées (un instantané de sécurité est créé avant).", color = RvtTextSecondary, fontSize = 13.sp) },
            confirmButton = {
                TextButton(onClick = {
                    scope.launch {
                        runCatching { api.restoreBackup(target.fileName) }
                            .onSuccess { restoreBackupTarget = null; onMessage("Sauvegarde restaurée."); loadAll() }
                            .onFailure { onError(it) }
                    }
                }) { Text("Confirmer", color = RvtWarning, fontWeight = FontWeight.Bold) }
            },
            dismissButton = { TextButton(onClick = { restoreBackupTarget = null }) { Text("Annuler", color = RvtTextSecondary) } }
        )
    }

    if (deleteBackupTarget != null) {
        val target = deleteBackupTarget!!
        AlertDialog(
            onDismissRequest = { deleteBackupTarget = null },
            containerColor = RvtPanelElevated,
            title = { Text("Supprimer ${target.fileName} ?", color = RvtTextPrimary, fontWeight = FontWeight.Bold) },
            text = { Text("Action irréversible. La dernière sauvegarde valide reste protégée par le serveur.", color = RvtTextSecondary, fontSize = 13.sp) },
            confirmButton = {
                TextButton(onClick = {
                    scope.launch {
                        runCatching { api.deleteBackup(target.fileName) }
                            .onSuccess { deleteBackupTarget = null; onMessage("Sauvegarde supprimée."); loadAll() }
                            .onFailure { onError(it) }
                    }
                }) { Text("Supprimer", color = RvtDanger, fontWeight = FontWeight.Bold) }
            },
            dismissButton = { TextButton(onClick = { deleteBackupTarget = null }) { Text("Annuler", color = RvtTextSecondary) } }
        )
    }
}
