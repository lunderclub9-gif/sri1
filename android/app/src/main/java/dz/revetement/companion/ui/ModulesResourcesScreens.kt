package dz.revetement.companion.ui

import androidx.activity.compose.BackHandler
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import dz.revetement.companion.R
import dz.revetement.companion.data.*
import dz.revetement.companion.util.PdfDocumentExporter
import kotlinx.coroutines.launch
import java.time.LocalDate

private fun leaveTypeFr(type: String): String = when (type.uppercase()) {
    "ANNUAL" -> "Congé annuel"
    "SICK" -> "Arrêt maladie"
    "UNPAID" -> "Sans solde"
    else -> type
}

@Composable
internal fun FinanceScreen(
    api: ApiClient,
    onBack: () -> Unit,
    onError: (Throwable) -> Unit,
    onMessage: (String) -> Unit
) {
    val scope = rememberCoroutineScope()
    val context = LocalContext.current
    var summary by remember { mutableStateOf<FinanceSummaryDto?>(null) }
    var customers by remember { mutableStateOf<List<PartnerDto>>(emptyList()) }
    var supplierBalances by remember { mutableStateOf<List<SupplierBalanceDto>>(emptyList()) }
    var loading by remember { mutableStateOf(true) }
    var loadError by remember { mutableStateOf("") }
    var tab by remember { mutableStateOf("INVOICES") }
    var query by remember { mutableStateOf("") }
    var showExpenseModal by remember { mutableStateOf(false) }
    var showInvoiceModal by remember { mutableStateOf(false) }
    var payInvoiceTarget by remember { mutableStateOf<InvoiceDto?>(null) }
    var paySupplierTarget by remember { mutableStateOf<SupplierBalanceDto?>(null) }
    var cancelInvoiceTarget by remember { mutableStateOf<InvoiceDto?>(null) }
    var deleteInvoiceTarget by remember { mutableStateOf<InvoiceDto?>(null) }
    var deleteExpenseTarget by remember { mutableStateOf<ExpenseDto?>(null) }
    var busy by remember { mutableStateOf(false) }

    fun load() {
        scope.launch {
            loading = true
            loadError = ""
            runCatching { api.fetchFinanceSummary() }
                .onSuccess { summary = it }
                .onFailure {
                    loadError = it.message ?: "Impossible de charger la finance."
                    onError(it)
                }
            runCatching { api.fetchPartners() }
                .onSuccess { list -> customers = list.filter { it.kind == "CUSTOMER" || it.kind == "BOTH" } }
            runCatching { api.fetchSupplierBalances() }
                .onSuccess { supplierBalances = it }
            loading = false
        }
    }

    LaunchedEffect(Unit) { load() }
    BackHandler { onBack() }

    val data = summary
    val totalBilled = data?.invoices?.filter { it.type == "INVOICE" && it.status != "CANCELLED" }?.sumOf { it.totalTtcMinor } ?: 0L
    val totalPaid = data?.invoices?.filter { it.type == "INVOICE" }?.sumOf { it.paidMinor } ?: 0L
    val totalCash = data?.accounts?.sumOf { it.balanceMinor } ?: 0L
    val collectionRate = if (totalBilled > 0L) ((totalPaid * 100L) / totalBilled).toInt().coerceIn(0, 100) else 0

    LazyColumn(
        modifier = Modifier.fillMaxSize().padding(horizontal = 16.dp),
        contentPadding = PaddingValues(top = 16.dp, bottom = 26.dp),
        verticalArrangement = Arrangement.spacedBy(12.dp)
    ) {
        item {
            ModuleTopBar(
                groupLabel = "GESTION & RESSOURCES",
                title = "Finance & Facturation",
                onBack = onBack,
                onRefresh = { load() },
                onAdd = { if (tab == "INVOICES") showInvoiceModal = true else showExpenseModal = true },
                addLabel = if (tab == "INVOICES") "Devis / Facture" else "Dépense"
            )
        }
        if (data != null) {
            item {
                Row(horizontalArrangement = Arrangement.spacedBy(10.dp), modifier = Modifier.fillMaxWidth()) {
                    KpiMiniTile("Facturé TTC", formatDzd(totalBilled), Modifier.weight(1f))
                    KpiMiniTile("Encaissé", formatDzd(totalPaid), Modifier.weight(1f), RvtSuccess)
                }
            }
            item {
                Row(horizontalArrangement = Arrangement.spacedBy(10.dp), modifier = Modifier.fillMaxWidth()) {
                    KpiMiniTile("À recouvrer", formatDzd((totalBilled - totalPaid).coerceAtLeast(0L)), Modifier.weight(1f), RvtWarning)
                    KpiMiniTile("Trésorerie", formatDzd(totalCash), Modifier.weight(1f), RvtGold)
                }
            }
            item {
                GlassCard(elevated = true, shapeRadius = 16.dp) {
                    Column(modifier = Modifier.padding(14.dp), verticalArrangement = Arrangement.spacedBy(7.dp)) {
                        Row(modifier = Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween, verticalAlignment = Alignment.CenterVertically) {
                            Text("Taux de recouvrement", color = RvtTextSecondary, fontSize = 11.5.sp, fontWeight = FontWeight.Medium)
                            Text(
                                "$collectionRate%",
                                color = if (collectionRate >= 70) RvtSuccess else RvtGold,
                                fontSize = 13.sp,
                                fontWeight = FontWeight.Bold,
                                style = MaterialTheme.typography.labelLarge.copy(fontFeatureSettings = "tnum")
                            )
                        }
                        GradientProgressBar(percent = collectionRate, height = 7.dp, startColor = RvtSuccess, endColor = RvtGold)
                    }
                }
            }
        }
        item {
            ModuleFilterChips(
                options = listOf(
                    "INVOICES" to "Factures",
                    "EXPENSES" to "Dépenses",
                    "SUPPLIERS" to "Fournisseurs",
                    "ACCOUNTS" to "Comptes"
                ),
                selected = tab,
                onSelect = { tab = it }
            )
        }
        item { ModuleSearchField(query, { query = it }, "Numéro, client, libellé…") }

        when {
            loading -> item { LoadingStateBox() }
            loadError.isNotBlank() && data == null -> item { ErrorStateCard(loadError) { load() } }
            data != null && tab == "INVOICES" -> {
                val filtered = data.invoices.filter { matchesQuery(query, it.number, it.customerName, it.projectName) }
                if (filtered.isEmpty()) item {
                    EmptyStateCard("Aucune pièce", "Aucun devis ou facture ne correspond.", R.drawable.ic_mod_finance)
                } else items(filtered, key = { it.id }) { inv ->
                    val tone = when (inv.status) {
                        "PAID" -> RvtSuccess
                        "OVERDUE", "CANCELLED" -> RvtDanger
                        "PARTIAL" -> RvtWarning
                        else -> RvtAccentText
                    }
                    AccentStripeCard(stripeColor = tone, accentBorder = inv.status == "OVERDUE") {
                        Row(modifier = Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween, verticalAlignment = Alignment.CenterVertically) {
                            Text("${inv.number} · ${if (inv.type == "QUOTE") "Devis" else "Facture"}", color = RvtAccentText, fontSize = 11.5.sp, fontWeight = FontWeight.Bold)
                            StatusBadge(invoiceStatusFr(inv.status), tone)
                        }
                        Text(inv.customerName, color = RvtTextPrimary, fontSize = 15.sp, fontWeight = FontWeight.Bold)
                        Text(
                            "TTC : ${formatDzd(inv.totalTtcMinor)} · Payé : ${formatDzd(inv.paidMinor)}",
                            color = RvtGold,
                            fontSize = 12.5.sp,
                            fontWeight = FontWeight.SemiBold,
                            style = MaterialTheme.typography.labelLarge.copy(fontFeatureSettings = "tnum")
                        )
                        Text("Échéance : ${inv.dueDate}", color = if (inv.status == "OVERDUE") RvtDanger else RvtTextSecondary, fontSize = 11.5.sp)
                        Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                            if (inv.type == "INVOICE" && inv.status != "CANCELLED" && inv.paidMinor < inv.totalTtcMinor) {
                                OutlinedButton(
                                    onClick = { payInvoiceTarget = inv },
                                    shape = RoundedCornerShape(10.dp),
                                    border = BorderStroke(1.dp, RvtSuccess.copy(alpha = 0.65f)),
                                    contentPadding = PaddingValues(horizontal = 12.dp, vertical = 4.dp)
                                ) { Text("Encaisser", color = RvtSuccess, fontSize = 11.5.sp, fontWeight = FontWeight.SemiBold) }
                            }
                            if (inv.type == "QUOTE" && inv.status != "CANCELLED" && inv.status != "CONVERTED") {
                                OutlinedButton(
                                    onClick = {
                                        scope.launch {
                                            runCatching { api.convertQuoteToInvoice(inv.id) }
                                                .onSuccess { onMessage("Devis ${inv.number} converti en facture."); load() }
                                                .onFailure { onError(it) }
                                        }
                                    },
                                    shape = RoundedCornerShape(10.dp),
                                    border = BorderStroke(1.dp, RvtAccent.copy(alpha = 0.55f)),
                                    contentPadding = PaddingValues(horizontal = 12.dp, vertical = 4.dp)
                                ) { Text("Convertir", color = RvtAccentText, fontSize = 11.5.sp, fontWeight = FontWeight.SemiBold) }
                            }
                            if (inv.status != "CANCELLED" && inv.paidMinor == 0L && inv.status != "CONVERTED") {
                                TextButton(onClick = { cancelInvoiceTarget = inv }) {
                                    Text("Annuler", color = RvtWarning, fontSize = 11.5.sp)
                                }
                            }
                            TextButton(
                                onClick = {
                                    runCatching { PdfDocumentExporter.exportAndShareInvoicePdf(context, inv) }
                                        .onFailure { onError(it) }
                                }
                            ) {
                                Text("PDF", color = RvtGold, fontSize = 11.5.sp, fontWeight = FontWeight.SemiBold)
                            }
                            TextButton(onClick = { deleteInvoiceTarget = inv }) {
                                Text("Supprimer", color = RvtDanger, fontSize = 11.5.sp)
                            }
                        }
                    }
                }
            }
            data != null && tab == "EXPENSES" -> {
                val filtered = data.expenses.filter { matchesQuery(query, it.reference, it.category, it.description, it.projectName) }
                if (filtered.isEmpty()) item {
                    EmptyStateCard("Aucune dépense", "Ajoutez une dépense pour déclencher son suivi.", R.drawable.ic_mod_finance)
                } else items(filtered, key = { it.id }) { exp ->
                    val expTone = if (exp.status == "APPROVED") RvtSuccess else if (exp.status == "REJECTED") RvtDanger else RvtWarning
                    AccentStripeCard(stripeColor = expTone) {
                        Row(modifier = Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween, verticalAlignment = Alignment.CenterVertically) {
                            Text("${exp.reference} · ${exp.category}", color = RvtAccentText, fontSize = 11.sp, fontWeight = FontWeight.Bold)
                            StatusBadge(approvalStatusFr(exp.status), expTone)
                        }
                        Text(exp.description, color = RvtTextPrimary, fontSize = 14.5.sp, fontWeight = FontWeight.SemiBold)
                        Row(modifier = Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween, verticalAlignment = Alignment.CenterVertically) {
                            Text(
                                "${formatDzd(exp.amountTtcMinor)} · ${exp.expenseDate}",
                                color = RvtGold,
                                fontSize = 12.5.sp,
                                fontWeight = FontWeight.SemiBold,
                                style = MaterialTheme.typography.labelLarge.copy(fontFeatureSettings = "tnum")
                            )
                            TextButton(onClick = { deleteExpenseTarget = exp }) { Text("Supprimer", color = RvtDanger, fontSize = 11.5.sp) }
                        }
                    }
                }
            }
            data != null && tab == "SUPPLIERS" -> {
                val filtered = supplierBalances.filter { matchesQuery(query, it.supplierName, it.contactName, it.phone) }
                if (filtered.isEmpty()) item {
                    EmptyStateCard("Aucun solde fournisseur", "Les commandes réceptionnées et dépenses liées apparaîtront ici.", R.drawable.ic_mod_finance)
                } else items(filtered, key = { it.supplierId }) { sup ->
                    val dueTone = if (sup.remainingDueMinor > 0L) RvtWarning else RvtSuccess
                    AccentStripeCard(stripeColor = dueTone, accentBorder = sup.remainingDueMinor > 0L) {
                        Row(modifier = Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween, verticalAlignment = Alignment.CenterVertically) {
                            Text(sup.supplierName, color = RvtTextPrimary, fontSize = 15.sp, fontWeight = FontWeight.Bold, modifier = Modifier.weight(1f))
                            StatusBadge(if (sup.remainingDueMinor > 0L) "Solde dû" else "Soldé", dueTone)
                        }
                        if (sup.contactName.isNotBlank() || sup.phone.isNotBlank()) {
                            Text(
                                listOf(sup.contactName, sup.phone).filter { it.isNotBlank() }.joinToString(" · "),
                                color = RvtTextSecondary,
                                fontSize = 11.5.sp
                            )
                        }
                        Text(
                            "Facturé : ${formatDzd(sup.totalInvoicedMinor)} · Payé : ${formatDzd(sup.totalPaidMinor)}",
                            color = RvtTextSecondary,
                            fontSize = 12.sp,
                            style = MaterialTheme.typography.labelLarge.copy(fontFeatureSettings = "tnum")
                        )
                        Row(modifier = Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween, verticalAlignment = Alignment.CenterVertically) {
                            Text(
                                "Reste : ${formatDzd(sup.remainingDueMinor)}",
                                color = dueTone,
                                fontSize = 13.sp,
                                fontWeight = FontWeight.Bold,
                                style = MaterialTheme.typography.labelLarge.copy(fontFeatureSettings = "tnum")
                            )
                            if (sup.remainingDueMinor > 0L) {
                                OutlinedButton(
                                    onClick = { paySupplierTarget = sup },
                                    shape = RoundedCornerShape(10.dp),
                                    border = BorderStroke(1.dp, RvtAccent.copy(alpha = 0.65f)),
                                    contentPadding = PaddingValues(horizontal = 12.dp, vertical = 4.dp)
                                ) { Text("Régler", color = RvtAccentText, fontSize = 11.5.sp, fontWeight = FontWeight.SemiBold) }
                            }
                        }
                    }
                }
            }
            data != null && tab == "ACCOUNTS" -> {
                val filtered = data.accounts.filter { matchesQuery(query, it.name, it.kind, it.iban) }
                if (filtered.isEmpty()) item {
                    EmptyStateCard("Aucun compte", "Aucun compte bancaire ou caisse.", R.drawable.ic_mod_finance)
                } else items(filtered, key = { it.id }) { acc ->
                    AccentStripeCard(stripeColor = RvtSuccess, elevated = true) {
                        Text(if (acc.kind == "BANK") "COMPTE BANCAIRE" else "CAISSE ESPÈCES", color = RvtAccentText, fontSize = 10.sp, fontWeight = FontWeight.Bold, letterSpacing = 1.sp)
                        Text(acc.name, color = RvtTextPrimary, fontSize = 15.5.sp, fontWeight = FontWeight.Bold)
                        Text(
                            formatDzd(acc.balanceMinor, acc.currency),
                            color = RvtSuccess,
                            fontSize = 17.sp,
                            fontWeight = FontWeight.Bold,
                            style = MaterialTheme.typography.titleMedium.copy(fontFeatureSettings = "tnum")
                        )
                        if (acc.iban.isNotBlank()) Text(acc.iban, color = RvtTextSecondary, fontSize = 11.sp)
                    }
                }
            }
        }
    }

    if (showExpenseModal) {
        var category by remember { mutableStateOf("Matériaux") }
        var desc by remember { mutableStateOf("") }
        var amountDzd by remember { mutableStateOf("") }
        var tvaText by remember { mutableStateOf("") }
        var formError by remember { mutableStateOf("") }
        FormDialogShell(
            title = "Nouvelle dépense",
            subtitle = "Soumise au flux de validation interne.",
            confirmLabel = if (busy) "Envoi…" else "Enregistrer",
            confirmEnabled = desc.trim().length >= 2 && (amountDzd.replace(',', '.').toDoubleOrNull() ?: 0.0) > 0 && ((tvaText.replace(',', '.').toDoubleOrNull() ?: -1.0) in 0.0..100.0),
            busy = busy,
            onConfirm = {
                val minor = ((amountDzd.replace(',', '.').toDoubleOrNull() ?: 0.0) * 100.0).toLong()
                val tvaBps = (((tvaText.replace(',', '.').toDoubleOrNull() ?: -1.0) * 100.0).toInt()).coerceIn(0, 10000)
                busy = true
                scope.launch {
                    runCatching { api.createExpense(category, desc, minor, LocalDate.now().toString(), tvaBps) }
                        .onSuccess { showExpenseModal = false; onMessage("Dépense enregistrée."); load() }
                        .onFailure { formError = it.message ?: "Erreur d’enregistrement." }
                    busy = false
                }
            },
            onDismiss = { showExpenseModal = false }
        ) {
            OutlinedTextField(value = category, onValueChange = { category = it }, label = { Text("Catégorie") }, singleLine = true, modifier = Modifier.fillMaxWidth(), colors = rvtInputColors())
            OutlinedTextField(value = desc, onValueChange = { desc = it; formError = "" }, label = { Text("Description") }, singleLine = true, modifier = Modifier.fillMaxWidth(), colors = rvtInputColors())
            OutlinedTextField(value = tvaText, onValueChange = { tvaText = it }, label = { Text("TVA % (à confirmer)") }, keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Decimal), singleLine = true, modifier = Modifier.fillMaxWidth(), colors = rvtInputColors())
            OutlinedTextField(
                value = amountDzd,
                onValueChange = { amountDzd = it },
                label = { Text("Montant HT (DZD)") },
                keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Decimal),
                singleLine = true,
                modifier = Modifier.fillMaxWidth(),
                colors = rvtInputColors()
            )
            if (formError.isNotBlank()) Text(formError, color = RvtDanger, fontSize = 11.5.sp)
        }
    }

    if (showInvoiceModal) {
        var docType by remember { mutableStateOf("INVOICE") }
        var selectedCustomerId by remember(customers) { mutableStateOf(customers.firstOrNull()?.id ?: "") }
        var desc by remember { mutableStateOf("") }
        var qtyText by remember { mutableStateOf("1") }
        var unitPriceDzd by remember { mutableStateOf("") }
        var tvaText by remember { mutableStateOf("") }
        var formError by remember { mutableStateOf("") }
        val today = LocalDate.now()
        FormDialogShell(
            title = if (docType == "QUOTE") "Nouveau devis" else "Nouvelle facture",
            subtitle = "Calcul HT / TVA / TTC effectué côté serveur.",
            confirmLabel = if (busy) "Création…" else "Créer",
            confirmEnabled = selectedCustomerId.isNotBlank() && desc.trim().length >= 2 && (unitPriceDzd.replace(',', '.').toDoubleOrNull() ?: 0.0) > 0 && ((tvaText.replace(',', '.').toDoubleOrNull() ?: -1.0) in 0.0..100.0),
            busy = busy,
            onConfirm = {
                val qty = (qtyText.replace(',', '.').toDoubleOrNull() ?: 1.0).coerceAtLeast(0.01)
                val unitMinor = ((unitPriceDzd.replace(',', '.').toDoubleOrNull() ?: 0.0) * 100.0).toLong()
                val tvaBps = ((tvaText.replace(',', '.').toDoubleOrNull() ?: -1.0) * 100.0).toInt().coerceIn(0, 10000)
                busy = true
                scope.launch {
                    runCatching {
                        api.createInvoiceOrQuote(
                            type = docType,
                            customerId = selectedCustomerId,
                            issueDate = today.toString(),
                            dueDate = today.plusDays(30).toString(),
                            description = desc,
                            quantity = qty,
                            unit = "m²",
                            unitPriceMinor = unitMinor,
                            tvaRateBps = tvaBps
                        )
                    }
                        .onSuccess { showInvoiceModal = false; onMessage("Pièce comptable créée."); load() }
                        .onFailure { formError = it.message ?: "Impossible de créer la pièce." }
                    busy = false
                }
            },
            onDismiss = { showInvoiceModal = false }
        ) {
            ModuleFilterChips(
                options = listOf("INVOICE" to "Facture", "QUOTE" to "Devis"),
                selected = docType,
                onSelect = { docType = it }
            )
            if (customers.isEmpty()) {
                Text("Aucun client enregistré. Créez d’abord un client dans CRM & Partenaires.", color = RvtWarning, fontSize = 11.5.sp)
            } else {
                ModuleFilterChips(
                    options = customers.take(4).map { it.id to it.name.take(16) },
                    selected = selectedCustomerId,
                    onSelect = { selectedCustomerId = it }
                )
            }
            OutlinedTextField(value = desc, onValueChange = { desc = it; formError = "" }, label = { Text("Prestation / Désignation") }, singleLine = true, modifier = Modifier.fillMaxWidth(), colors = rvtInputColors())
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp), modifier = Modifier.fillMaxWidth()) {
                OutlinedTextField(value = qtyText, onValueChange = { qtyText = it }, label = { Text("Qté") }, keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Decimal), singleLine = true, modifier = Modifier.weight(1f), colors = rvtInputColors())
                OutlinedTextField(value = tvaText, onValueChange = { tvaText = it }, label = { Text("TVA %") }, keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Decimal), singleLine = true, modifier = Modifier.weight(1f), colors = rvtInputColors())
            }
            OutlinedTextField(value = unitPriceDzd, onValueChange = { unitPriceDzd = it }, label = { Text("Prix unitaire HT (DZD)") }, keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Decimal), singleLine = true, modifier = Modifier.fillMaxWidth(), colors = rvtInputColors())
            if (formError.isNotBlank()) Text(formError, color = RvtDanger, fontSize = 11.5.sp)
        }
    }

    payInvoiceTarget?.let { inv ->
        val remaining = (inv.totalTtcMinor - inv.paidMinor).coerceAtLeast(0L)
        val accounts = data?.accounts.orEmpty()
        var accountId by remember(inv.id) { mutableStateOf(accounts.firstOrNull()?.id ?: "") }
        var amountDzd by remember(inv.id) { mutableStateOf(String.format(java.util.Locale.US, "%.2f", remaining / 100.0)) }
        var method by remember(inv.id) { mutableStateOf("BANK_TRANSFER") }
        var reference by remember(inv.id) { mutableStateOf("") }
        var formError by remember(inv.id) { mutableStateOf("") }
        FormDialogShell(
            title = "Encaisser ${inv.number}",
            subtitle = "Solde restant dû : ${formatDzd(remaining)}",
            confirmLabel = if (busy) "Validation…" else "Encaisser",
            confirmEnabled = accountId.isNotBlank() && (amountDzd.replace(',', '.').toDoubleOrNull() ?: 0.0) > 0,
            busy = busy,
            onConfirm = {
                val amountMinor = ((amountDzd.replace(',', '.').toDoubleOrNull() ?: 0.0) * 100.0).toLong()
                busy = true
                scope.launch {
                    runCatching {
                        api.recordPayment(
                            invoiceId = inv.id,
                            accountId = accountId,
                            amountMinor = amountMinor,
                            paymentDate = LocalDate.now().toString(),
                            method = method,
                            reference = reference
                        )
                    }
                        .onSuccess { payInvoiceTarget = null; onMessage("Encaissement enregistré."); load() }
                        .onFailure { formError = it.message ?: "Impossible d’enregistrer le paiement." }
                    busy = false
                }
            },
            onDismiss = { payInvoiceTarget = null }
        ) {
            if (accounts.isEmpty()) {
                Text("Aucun compte bancaire ou caisse disponible.", color = RvtWarning, fontSize = 11.5.sp)
            } else {
                ModuleFilterChips(
                    options = accounts.map { it.id to it.name.take(16) },
                    selected = accountId,
                    onSelect = { accountId = it }
                )
            }
            ModuleFilterChips(
                options = listOf("BANK_TRANSFER" to "Virement", "CASH" to "Espèces", "CHECK" to "Chèque"),
                selected = method,
                onSelect = { method = it }
            )
            OutlinedTextField(value = amountDzd, onValueChange = { amountDzd = it }, label = { Text("Montant encaissé (DZD)") }, keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Decimal), singleLine = true, modifier = Modifier.fillMaxWidth(), colors = rvtInputColors())
            OutlinedTextField(value = reference, onValueChange = { reference = it }, label = { Text("Référence (optionnel)") }, singleLine = true, modifier = Modifier.fillMaxWidth(), colors = rvtInputColors())
            if (formError.isNotBlank()) Text(formError, color = RvtDanger, fontSize = 11.5.sp)
        }
    }

    paySupplierTarget?.let { sup ->
        val accounts = data?.accounts.orEmpty()
        var accountId by remember(sup.supplierId) { mutableStateOf(accounts.firstOrNull()?.id ?: "") }
        var amountDzd by remember(sup.supplierId) { mutableStateOf(String.format(java.util.Locale.US, "%.2f", sup.remainingDueMinor / 100.0)) }
        var method by remember(sup.supplierId) { mutableStateOf("BANK_TRANSFER") }
        var reference by remember(sup.supplierId) { mutableStateOf("") }
        var formError by remember(sup.supplierId) { mutableStateOf("") }
        FormDialogShell(
            title = "Régler ${sup.supplierName}",
            subtitle = "Solde fournisseur dû : ${formatDzd(sup.remainingDueMinor)}",
            confirmLabel = if (busy) "Règlement…" else "Régler",
            confirmEnabled = accountId.isNotBlank() && (amountDzd.replace(',', '.').toDoubleOrNull() ?: 0.0) > 0,
            busy = busy,
            onConfirm = {
                val amountMinor = ((amountDzd.replace(',', '.').toDoubleOrNull() ?: 0.0) * 100.0).toLong()
                busy = true
                scope.launch {
                    runCatching {
                        api.recordSupplierPayment(
                            supplierId = sup.supplierId,
                            accountId = accountId,
                            amountMinor = amountMinor,
                            paymentDate = LocalDate.now().toString(),
                            method = method,
                            reference = reference
                        )
                    }
                        .onSuccess { paySupplierTarget = null; onMessage("Paiement fournisseur enregistré."); load() }
                        .onFailure { formError = it.message ?: "Impossible d’enregistrer le règlement." }
                    busy = false
                }
            },
            onDismiss = { paySupplierTarget = null }
        ) {
            if (accounts.isEmpty()) {
                Text("Aucun compte bancaire ou caisse disponible.", color = RvtWarning, fontSize = 11.5.sp)
            } else {
                ModuleFilterChips(
                    options = accounts.map { it.id to it.name.take(16) },
                    selected = accountId,
                    onSelect = { accountId = it }
                )
            }
            ModuleFilterChips(
                options = listOf("BANK_TRANSFER" to "Virement", "CASH" to "Espèces", "CHECK" to "Chèque"),
                selected = method,
                onSelect = { method = it }
            )
            OutlinedTextField(value = amountDzd, onValueChange = { amountDzd = it }, label = { Text("Montant réglé (DZD)") }, keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Decimal), singleLine = true, modifier = Modifier.fillMaxWidth(), colors = rvtInputColors())
            OutlinedTextField(value = reference, onValueChange = { reference = it }, label = { Text("Référence (optionnel)") }, singleLine = true, modifier = Modifier.fillMaxWidth(), colors = rvtInputColors())
            if (formError.isNotBlank()) Text(formError, color = RvtDanger, fontSize = 11.5.sp)
        }
    }

    cancelInvoiceTarget?.let { inv ->
        var reason by remember(inv.id) { mutableStateOf("") }
        var formError by remember(inv.id) { mutableStateOf("") }
        FormDialogShell(
            title = "Annuler ${inv.number}",
            subtitle = "Annulation contrôlée conservée dans l’historique d’audit.",
            confirmLabel = if (busy) "Annulation…" else "Confirmer l’annulation",
            confirmEnabled = reason.trim().length >= 3,
            busy = busy,
            onConfirm = {
                busy = true
                scope.launch {
                    runCatching { api.cancelInvoice(inv.id, reason) }
                        .onSuccess { cancelInvoiceTarget = null; onMessage("Pièce ${inv.number} annulée."); load() }
                        .onFailure { formError = it.message ?: "Impossible d’annuler cette pièce." }
                    busy = false
                }
            },
            onDismiss = { cancelInvoiceTarget = null }
        ) {
            OutlinedTextField(value = reason, onValueChange = { reason = it; formError = "" }, label = { Text("Motif d’annulation (obligatoire)") }, singleLine = false, modifier = Modifier.fillMaxWidth(), colors = rvtInputColors())
            if (formError.isNotBlank()) Text(formError, color = RvtDanger, fontSize = 11.5.sp)
        }
    }

    deleteInvoiceTarget?.let { inv ->
        ConfirmDeleteDialog("Supprimer la pièce ?", "« ${inv.number} » sera supprimée définitivement.", busy, {
            busy = true
            scope.launch {
                runCatching { api.deleteInvoice(inv.id) }
                    .onSuccess { deleteInvoiceTarget = null; onMessage("Pièce supprimée."); load() }
                    .onFailure { onError(it) }
                busy = false
            }
        }, { deleteInvoiceTarget = null })
    }

    deleteExpenseTarget?.let { exp ->
        ConfirmDeleteDialog("Supprimer la dépense ?", "« ${exp.reference} » sera supprimée définitivement.", busy, {
            busy = true
            scope.launch {
                runCatching { api.deleteExpense(exp.id) }
                    .onSuccess { deleteExpenseTarget = null; onMessage("Dépense supprimée."); load() }
                    .onFailure { onError(it) }
                busy = false
            }
        }, { deleteExpenseTarget = null })
    }
}

@Composable
internal fun StockScreen(
    api: ApiClient,
    onBack: () -> Unit,
    onError: (Throwable) -> Unit,
    onMessage: (String) -> Unit
) {
    val scope = rememberCoroutineScope()
    var summary by remember { mutableStateOf<StockSummaryDto?>(null) }
    var suppliers by remember { mutableStateOf<List<PartnerDto>>(emptyList()) }
    var loading by remember { mutableStateOf(true) }
    var loadError by remember { mutableStateOf("") }
    var tab by remember { mutableStateOf("PRODUCTS") }
    var query by remember { mutableStateOf("") }
    var stockFilter by remember { mutableStateOf("ALL") }
    var moveTarget by remember { mutableStateOf<StockProductDto?>(null) }
    var transferTarget by remember { mutableStateOf<StockProductDto?>(null) }
    var showCreatePo by remember { mutableStateOf(false) }
    var deleteProductTarget by remember { mutableStateOf<StockProductDto?>(null) }
    var deletePoTarget by remember { mutableStateOf<PurchaseOrderDto?>(null) }
    var busy by remember { mutableStateOf(false) }

    fun load() {
        scope.launch {
            loading = true
            loadError = ""
            runCatching { api.fetchStockSummary() }
                .onSuccess { summary = it }
                .onFailure {
                    loadError = it.message ?: "Impossible de charger le stock."
                    onError(it)
                }
            runCatching { api.fetchPartners() }
                .onSuccess { list -> suppliers = list.filter { it.kind == "SUPPLIER" || it.kind == "BOTH" } }
            loading = false
        }
    }

    LaunchedEffect(Unit) { load() }
    BackHandler { onBack() }

    val data = summary
    val outCount = data?.products?.count { it.availableQty <= 0.0 } ?: 0
    val lowCount = data?.products?.count { it.availableQty > 0.0 && it.availableQty <= it.minQty } ?: 0

    LazyColumn(
        modifier = Modifier.fillMaxSize().padding(horizontal = 16.dp),
        contentPadding = PaddingValues(top = 16.dp, bottom = 26.dp),
        verticalArrangement = Arrangement.spacedBy(12.dp)
    ) {
        item {
            ModuleTopBar(
                groupLabel = "GESTION & RESSOURCES",
                title = "Stock & Achats",
                onBack = onBack,
                onRefresh = { load() },
                onAdd = { showCreatePo = true },
                addLabel = "Commande"
            )
        }
        if (data != null && data.products.isNotEmpty()) {
            item {
                Row(horizontalArrangement = Arrangement.spacedBy(10.dp), modifier = Modifier.fillMaxWidth()) {
                    KpiMiniTile("Articles", "${data.products.size}", Modifier.weight(1f))
                    KpiMiniTile("Ruptures", "$outCount", Modifier.weight(1f), if (outCount > 0) RvtDanger else RvtSuccess)
                    KpiMiniTile("Stock bas", "$lowCount", Modifier.weight(1f), if (lowCount > 0) RvtWarning else RvtSuccess)
                }
            }
        }
        item {
            ModuleFilterChips(
                options = listOf("PRODUCTS" to "Articles", "MOVEMENTS" to "Mouvements", "PO" to "Commandes"),
                selected = tab,
                onSelect = { tab = it }
            )
        }
        item { ModuleSearchField(query, { query = it }, "Article, SKU, entrepôt, fournisseur…") }
        if (tab == "PRODUCTS") {
            item {
                ModuleFilterChips(
                    options = listOf("ALL" to "Tous", "OUT" to "Ruptures ($outCount)", "LOW" to "Stock bas ($lowCount)"),
                    selected = stockFilter,
                    onSelect = { stockFilter = it }
                )
            }
        }
        when {
            loading -> item { LoadingStateBox() }
            loadError.isNotBlank() && data == null -> item { ErrorStateCard(loadError) { load() } }
            data != null && tab == "PRODUCTS" -> {
                val filtered = data.products.filter { p ->
                    val matchesState = when (stockFilter) {
                        "OUT" -> p.availableQty <= 0.0
                        "LOW" -> p.availableQty > 0.0 && p.availableQty <= p.minQty
                        else -> true
                    }
                    matchesState && matchesQuery(query, p.sku, p.name, p.category, p.warehouse, p.supplierName)
                }
                if (filtered.isEmpty()) item {
                    EmptyStateCard("Aucun article", "Aucun produit ne correspond aux filtres sélectionnés.", R.drawable.ic_mod_stock)
                } else items(filtered, key = { it.id }) { p ->
                    val isOut = p.availableQty <= 0.0
                    val isLow = !isOut && p.availableQty <= p.minQty
                    val tone = when {
                        isOut -> RvtDanger
                        isLow -> RvtWarning
                        else -> RvtSuccess
                    }
                    val label = when {
                        isOut -> "Rupture"
                        isLow -> "Stock bas"
                        else -> "OK"
                    }
                    val targetCap = (p.minQty * 2.0).coerceAtLeast(1.0)
                    val gaugePct = ((p.availableQty / targetCap) * 100.0).toInt().coerceIn(0, 100)

                    AccentStripeCard(stripeColor = tone, accentBorder = isOut) {
                        Row(modifier = Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween, verticalAlignment = Alignment.CenterVertically) {
                            Text("${p.sku} · ${p.warehouse}", color = RvtAccentText, fontSize = 11.sp, fontWeight = FontWeight.Bold)
                            StatusBadge(label, tone)
                        }
                        Text(p.name, color = RvtTextPrimary, fontSize = 15.sp, fontWeight = FontWeight.Bold)
                        if (p.warehouseBalances.isNotEmpty()) {
                            Text(
                                p.warehouseBalances.joinToString(" · ") { "${it.warehouse}: ${it.availableQty} ${p.unit}" },
                                color = RvtTextSecondary,
                                fontSize = 10.sp
                            )
                        }
                        Text(
                            "Dispo : ${p.availableQty} ${p.unit} (seuil ${p.minQty}) · ${formatDzd(p.unitCostMinor)}",
                            color = RvtTextSecondary,
                            fontSize = 12.sp
                        )
                        GradientProgressBar(
                            percent = gaugePct,
                            height = 6.dp,
                            startColor = tone,
                            endColor = if (isOut) RvtDanger else RvtGold
                        )
                        Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                            OutlinedButton(
                                onClick = { moveTarget = p },
                                shape = RoundedCornerShape(10.dp),
                                border = BorderStroke(1.dp, RvtAccent.copy(alpha = 0.55f)),
                                contentPadding = PaddingValues(horizontal = 12.dp, vertical = 4.dp)
                            ) { Text("Mouvement", color = RvtAccentText, fontSize = 11.5.sp, fontWeight = FontWeight.SemiBold) }
                            OutlinedButton(
                                onClick = { transferTarget = p },
                                shape = RoundedCornerShape(10.dp),
                                border = BorderStroke(1.dp, RvtGold.copy(alpha = 0.55f)),
                                contentPadding = PaddingValues(horizontal = 12.dp, vertical = 4.dp)
                            ) { Text("Transfert", color = RvtGold, fontSize = 11.5.sp, fontWeight = FontWeight.SemiBold) }
                            TextButton(onClick = { deleteProductTarget = p }) { Text("Supprimer", color = RvtDanger, fontSize = 11.5.sp) }
                        }
                    }
                }
            }
            data != null && tab == "MOVEMENTS" -> {
                val filtered = data.movements.filter { matchesQuery(query, it.productName, it.reason, it.createdBy) }
                if (filtered.isEmpty()) item {
                    EmptyStateCard("Aucun mouvement", "L’historique des mouvements est vide.", R.drawable.ic_mod_stock)
                } else items(filtered, key = { it.id }) { m ->
                    val tone = if (m.kind == "IN") RvtSuccess else RvtWarning
                    AccentStripeCard(stripeColor = tone) {
                        Row(modifier = Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween, verticalAlignment = Alignment.CenterVertically) {
                            Text(m.productName, color = RvtTextPrimary, fontSize = 14.sp, fontWeight = FontWeight.Bold, modifier = Modifier.weight(1f))
                            StatusBadge("${moveKindFr(m.kind)} (${m.quantity})", tone)
                        }
                        Text("Entrepôt : ${m.warehouse ?: "—"}", color = RvtTextSecondary, fontSize = 11.sp)
                        Text(m.reason, color = RvtTextSecondary, fontSize = 12.sp)
                        Text("${m.createdBy} · ${m.createdAt.take(10)}", color = RvtTextSecondary, fontSize = 11.sp)
                    }
                }
            }
            data != null && tab == "PO" -> {
                val filtered = data.purchaseOrders.filter { matchesQuery(query, it.number, it.supplierName, it.itemsSummary) }
                if (filtered.isEmpty()) item {
                    EmptyStateCard("Aucun bon de commande", "Aucune commande fournisseur trouvée.", R.drawable.ic_mod_stock)
                } else items(filtered, key = { it.id }) { po ->
                    val tone = if (po.status == "RECEIVED") RvtSuccess else RvtWarning
                    AccentStripeCard(stripeColor = tone) {
                        Row(modifier = Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween, verticalAlignment = Alignment.CenterVertically) {
                            Text(po.number, color = RvtAccentText, fontSize = 11.5.sp, fontWeight = FontWeight.Bold)
                            StatusBadge(poStatusFr(po.status), tone)
                        }
                        Text(po.supplierName, color = RvtTextPrimary, fontSize = 15.sp, fontWeight = FontWeight.Bold)
                        Text("${po.itemsSummary} · ${formatDzd(po.totalTtcMinor)}", color = RvtGold, fontSize = 12.sp)
                        Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                            if (po.status == "ORDERED") {
                                OutlinedButton(
                                    onClick = {
                                        scope.launch {
                                            runCatching { api.receivePurchaseOrder(po.id) }
                                                .onSuccess { onMessage("Commande ${po.number} réceptionnée."); load() }
                                                .onFailure { onError(it) }
                                        }
                                    },
                                    shape = RoundedCornerShape(10.dp),
                                    border = BorderStroke(1.dp, RvtSuccess.copy(alpha = 0.6f)),
                                    contentPadding = PaddingValues(horizontal = 12.dp, vertical = 4.dp)
                                ) { Text("Réceptionner", color = RvtSuccess, fontSize = 11.5.sp, fontWeight = FontWeight.SemiBold) }
                            }
                            TextButton(onClick = { deletePoTarget = po }) { Text("Supprimer", color = RvtDanger, fontSize = 11.5.sp) }
                        }
                    }
                }
            }
        }
    }

    moveTarget?.let { prod ->
        val movementWarehouses = prod.warehouseBalances.map { it.warehouse }.ifEmpty { listOf(prod.warehouse) }
        var warehouse by remember(prod.id) { mutableStateOf(movementWarehouses.firstOrNull() ?: prod.warehouse) }
        var kind by remember(prod.id) { mutableStateOf("OUT") }
        var qty by remember(prod.id) { mutableStateOf("1") }
        var reason by remember(prod.id) { mutableStateOf("") }
        val selectedWarehouseQty = prod.warehouseBalances.firstOrNull { it.warehouse == warehouse }?.availableQty ?: prod.availableQty
        FormDialogShell(
            title = "Mouvement de stock",
            subtitle = "${prod.name} — $warehouse ($selectedWarehouseQty ${prod.unit} dispo)",
            confirmLabel = if (busy) "Validation…" else "Valider",
            confirmEnabled = (qty.replace(',', '.').toDoubleOrNull() ?: 0.0) > 0 && reason.trim().length >= 2 && (kind == "IN" || (qty.replace(',', '.').toDoubleOrNull() ?: 0.0) <= selectedWarehouseQty),
            busy = busy,
            onConfirm = {
                busy = true
                scope.launch {
                    runCatching { api.createStockMovement(prod.id, warehouse, kind, qty.replace(',', '.').toDouble(), reason) }
                        .onSuccess { moveTarget = null; onMessage("Mouvement enregistré."); load() }
                        .onFailure { onError(it) }
                    busy = false
                }
            },
            onDismiss = { moveTarget = null }
        ) {
            Text("Entrepôt concerné", color = RvtTextSecondary, fontSize = 11.sp)
            ModuleFilterChips(movementWarehouses.map { it to it }, warehouse) { warehouse = it }
            ModuleFilterChips(listOf("IN" to "Entrée", "OUT" to "Sortie", "RESERVE" to "Réserver"), kind) { kind = it }
            OutlinedTextField(
                value = qty,
                onValueChange = { qty = it },
                label = { Text("Quantité (${prod.unit})") },
                keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Decimal),
                singleLine = true,
                modifier = Modifier.fillMaxWidth(),
                colors = rvtInputColors()
            )
            OutlinedTextField(value = reason, onValueChange = { reason = it }, label = { Text("Motif") }, singleLine = true, modifier = Modifier.fillMaxWidth(), colors = rvtInputColors())
        }
    }

    transferTarget?.let { prod ->
        val sourceWarehouses = prod.warehouseBalances.filter { it.availableQty > 0.0 }.map { it.warehouse }.ifEmpty { listOf(prod.warehouse) }
        var fromWarehouse by remember(prod.id) { mutableStateOf(sourceWarehouses.firstOrNull() ?: prod.warehouse) }
        var toWarehouse by remember(prod.id) { mutableStateOf("") }
        var qty by remember(prod.id) { mutableStateOf("1") }
        var reason by remember(prod.id) { mutableStateOf("Transfert entre dépôts") }
        var formError by remember(prod.id) { mutableStateOf("") }
        val sourceAvailable = prod.warehouseBalances.firstOrNull { it.warehouse == fromWarehouse }?.availableQty ?: prod.availableQty
        FormDialogShell(
            title = "Transférer — ${prod.name}",
            subtitle = "Origine : $fromWarehouse ($sourceAvailable ${prod.unit})",
            confirmLabel = if (busy) "Transfert…" else "Transférer",
            confirmEnabled = toWarehouse.trim().length >= 2 && toWarehouse.trim().lowercase() != fromWarehouse.lowercase() && (qty.replace(',', '.').toDoubleOrNull() ?: 0.0) > 0 && (qty.replace(',', '.').toDoubleOrNull() ?: 0.0) <= sourceAvailable,
            busy = busy,
            onConfirm = {
                busy = true
                scope.launch {
                    runCatching { api.createStockTransfer(prod.id, fromWarehouse, toWarehouse, qty.replace(',', '.').toDouble(), reason) }
                        .onSuccess { transferTarget = null; onMessage("Transfert enregistré."); load() }
                        .onFailure { formError = it.message ?: "Impossible d’effectuer le transfert." }
                    busy = false
                }
            },
            onDismiss = { transferTarget = null }
        ) {
            Text("Entrepôt d’origine", color = RvtTextSecondary, fontSize = 11.sp)
            ModuleFilterChips(sourceWarehouses.map { it to it }, fromWarehouse) { fromWarehouse = it; formError = "" }
            OutlinedTextField(value = toWarehouse, onValueChange = { toWarehouse = it; formError = "" }, label = { Text("Dépôt / entrepôt de destination") }, singleLine = true, modifier = Modifier.fillMaxWidth(), colors = rvtInputColors())
            OutlinedTextField(value = qty, onValueChange = { qty = it }, label = { Text("Quantité (${prod.unit})") }, keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Decimal), singleLine = true, modifier = Modifier.fillMaxWidth(), colors = rvtInputColors())
            OutlinedTextField(value = reason, onValueChange = { reason = it }, label = { Text("Motif") }, singleLine = true, modifier = Modifier.fillMaxWidth(), colors = rvtInputColors())
            if (formError.isNotBlank()) Text(formError, color = RvtDanger, fontSize = 11.5.sp)
        }
    }

    if (showCreatePo) {
        val products = data?.products.orEmpty()
        var supplierId by remember(suppliers) { mutableStateOf(suppliers.firstOrNull()?.id ?: "") }
        var productId by remember(products) { mutableStateOf(products.firstOrNull()?.id ?: "") }
        var qty by remember { mutableStateOf("10") }
        var unitCostDzd by remember { mutableStateOf("") }
        var tvaText by remember { mutableStateOf("") }
        var formError by remember { mutableStateOf("") }
        val expected = LocalDate.now().plusDays(7).toString()
        FormDialogShell(
            title = "Nouveau bon de commande",
            subtitle = "La réception alimentera automatiquement le stock et les dépenses.",
            confirmLabel = if (busy) "Création…" else "Créer la commande",
            confirmEnabled = supplierId.isNotBlank() && productId.isNotBlank() && (qty.replace(',', '.').toDoubleOrNull() ?: 0.0) > 0 && (unitCostDzd.replace(',', '.').toDoubleOrNull() ?: 0.0) >= 0 && ((tvaText.replace(',', '.').toDoubleOrNull() ?: -1.0) in 0.0..100.0),
            busy = busy,
            onConfirm = {
                val unitMinor = ((unitCostDzd.replace(',', '.').toDoubleOrNull() ?: 0.0) * 100.0).toLong()
                val tvaBps = ((tvaText.replace(',', '.').toDoubleOrNull() ?: -1.0) * 100.0).toInt().coerceIn(0, 10000)
                busy = true
                scope.launch {
                    runCatching {
                        api.createPurchaseOrder(
                            supplierId = supplierId,
                            productId = productId,
                            quantity = qty.replace(',', '.').toDouble(),
                            unitCostMinor = unitMinor,
                            expectedDate = expected,
                            tvaRateBps = tvaBps
                        )
                    }
                        .onSuccess { showCreatePo = false; onMessage("Bon de commande créé."); load() }
                        .onFailure { formError = it.message ?: "Impossible de créer la commande." }
                    busy = false
                }
            },
            onDismiss = { showCreatePo = false }
        ) {
            if (suppliers.isEmpty()) {
                Text("Créez d’abord un fournisseur dans CRM & Partenaires.", color = RvtWarning, fontSize = 11.5.sp)
            } else {
                ModuleFilterChips(suppliers.take(4).map { it.id to it.name.take(15) }, supplierId) { supplierId = it }
            }
            if (products.isEmpty()) {
                Text("Aucun article en catalogue.", color = RvtWarning, fontSize = 11.5.sp)
            } else {
                ModuleFilterChips(products.take(4).map { it.id to it.name.take(15) }, productId) { productId = it }
            }
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp), modifier = Modifier.fillMaxWidth()) {
                OutlinedTextField(value = qty, onValueChange = { qty = it }, label = { Text("Quantité") }, keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Decimal), singleLine = true, modifier = Modifier.weight(1f), colors = rvtInputColors())
                OutlinedTextField(value = unitCostDzd, onValueChange = { unitCostDzd = it }, label = { Text("PU HT (DZD)") }, keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Decimal), singleLine = true, modifier = Modifier.weight(1f), colors = rvtInputColors())
            }
            OutlinedTextField(value = tvaText, onValueChange = { tvaText = it }, label = { Text("TVA % (à confirmer)") }, keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Decimal), singleLine = true, modifier = Modifier.fillMaxWidth(), colors = rvtInputColors())
            if (formError.isNotBlank()) Text(formError, color = RvtDanger, fontSize = 11.5.sp)
        }
    }

    deleteProductTarget?.let { p ->
        ConfirmDeleteDialog("Supprimer l’article ?", "« ${p.name} » sera supprimé du stock.", busy, {
            busy = true
            scope.launch {
                runCatching { api.deleteStockProduct(p.id) }
                    .onSuccess { deleteProductTarget = null; onMessage("Article supprimé."); load() }
                    .onFailure { onError(it) }
                busy = false
            }
        }, { deleteProductTarget = null })
    }

    deletePoTarget?.let { po ->
        ConfirmDeleteDialog("Supprimer la commande ?", "« ${po.number} » sera supprimée définitivement.", busy, {
            busy = true
            scope.launch {
                runCatching { api.deletePurchaseOrder(po.id) }
                    .onSuccess { deletePoTarget = null; onMessage("Commande supprimée."); load() }
                    .onFailure { onError(it) }
                busy = false
            }
        }, { deletePoTarget = null })
    }
}

@Composable
internal fun HrScreen(
    api: ApiClient,
    onBack: () -> Unit,
    onError: (Throwable) -> Unit,
    onMessage: (String) -> Unit
) {
    val scope = rememberCoroutineScope()
    var summary by remember { mutableStateOf<HrSummaryDto?>(null) }
    var payrollRuns by remember { mutableStateOf<List<PayrollRunDto>>(emptyList()) }
    var bankAccounts by remember { mutableStateOf<List<BankAccountDto>>(emptyList()) }
    var loading by remember { mutableStateOf(true) }
    var loadError by remember { mutableStateOf("") }
    var tab by remember { mutableStateOf("EMPLOYEES") }
    var query by remember { mutableStateOf("") }
    var showCreate by remember { mutableStateOf(false) }
    var attendanceTarget by remember { mutableStateOf<EmployeeDto?>(null) }
    var payPayrollTarget by remember { mutableStateOf<PayrollItemDto?>(null) }
    var deleteEmp by remember { mutableStateOf<EmployeeDto?>(null) }
    var busy by remember { mutableStateOf(false) }

    fun load() {
        scope.launch {
            loading = true
            loadError = ""
            runCatching { api.fetchHrSummary() }
                .onSuccess { summary = it }
                .onFailure {
                    loadError = it.message ?: "Impossible de charger les ressources humaines."
                    onError(it)
                }
            runCatching { api.fetchPayrollRuns() }
                .onSuccess { payrollRuns = it }
            runCatching { api.fetchFinanceSummary() }
                .onSuccess { bankAccounts = it.accounts }
            loading = false
        }
    }

    LaunchedEffect(Unit) { load() }
    BackHandler { onBack() }

    val data = summary
    val activeEmpCount = data?.employees?.count { it.status == "ACTIVE" } ?: 0
    val pendingLeavesCount = data?.leaves?.count { it.status == "PENDING" } ?: 0

    LazyColumn(
        modifier = Modifier.fillMaxSize().padding(horizontal = 16.dp),
        contentPadding = PaddingValues(top = 16.dp, bottom = 26.dp),
        verticalArrangement = Arrangement.spacedBy(12.dp)
    ) {
        item {
            ModuleTopBar("GESTION & RESSOURCES", "RH, Pointage & Paie", onBack, { load() }, { showCreate = true }, "Employé")
        }
        if (data != null) {
            item {
                Row(horizontalArrangement = Arrangement.spacedBy(10.dp), modifier = Modifier.fillMaxWidth()) {
                    KpiMiniTile("Effectif", "${data.employees.size}", Modifier.weight(1f))
                    KpiMiniTile("Actifs", "$activeEmpCount", Modifier.weight(1f), RvtSuccess)
                    KpiMiniTile("Congés att.", "$pendingLeavesCount", Modifier.weight(1f), if (pendingLeavesCount > 0) RvtWarning else RvtSuccess)
                }
            }
        }
        item {
            ModuleFilterChips(
                listOf(
                    "EMPLOYEES" to "Collaborateurs",
                    "LEAVES" to "Congés ($pendingLeavesCount)",
                    "PAYROLL" to "Paie (${payrollRuns.size})"
                ),
                tab
            ) { tab = it }
        }
        item { ModuleSearchField(query, { query = it }, "Nom, matricule, poste, service…") }
        when {
            loading -> item { LoadingStateBox() }
            loadError.isNotBlank() && data == null -> item { ErrorStateCard(loadError) { load() } }
            data != null && tab == "EMPLOYEES" -> {
                val filtered = data.employees.filter { matchesQuery(query, it.employeeCode, it.fullName, it.roleTitle, it.department, it.assignedProject) }
                if (filtered.isEmpty()) item {
                    EmptyStateCard("Aucun collaborateur", "Ajoutez un employé ou modifiez votre recherche.", R.drawable.ic_mod_hr)
                } else items(filtered, key = { it.id }) { e ->
                    val empTone = if (e.status == "ACTIVE") RvtSuccess else RvtWarning
                    AccentStripeCard(stripeColor = empTone) {
                        Row(
                            modifier = Modifier.fillMaxWidth(),
                            verticalAlignment = Alignment.CenterVertically,
                            horizontalArrangement = Arrangement.spacedBy(12.dp)
                        ) {
                            UserInitialsAvatar(name = e.fullName, size = 40.dp)
                            Column(modifier = Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(2.dp)) {
                                Text("${e.employeeCode} · ${e.contractType}", color = RvtAccentText, fontSize = 10.5.sp, fontWeight = FontWeight.Bold)
                                Text(e.fullName, color = RvtTextPrimary, fontSize = 15.sp, fontWeight = FontWeight.Bold)
                            }
                            StatusBadge(employeeStatusFr(e.status), empTone)
                        }
                        Text("${e.roleTitle} · ${e.department}", color = RvtTextSecondary, fontSize = 12.sp)
                        if (e.phone.isNotBlank()) Text(e.phone, color = RvtTextSecondary, fontSize = 11.5.sp)
                        Row(modifier = Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween, verticalAlignment = Alignment.CenterVertically) {
                            Text("Présence", color = RvtTextSecondary, fontSize = 11.sp)
                            Text("${e.attendanceRate}%", color = RvtGold, fontSize = 11.5.sp, fontWeight = FontWeight.Bold)
                        }
                        GradientProgressBar(percent = e.attendanceRate, height = 6.dp, startColor = RvtSuccess, endColor = RvtGold)
                        Row(modifier = Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(8.dp, Alignment.End), verticalAlignment = Alignment.CenterVertically) {
                            OutlinedButton(
                                onClick = { attendanceTarget = e },
                                shape = RoundedCornerShape(10.dp),
                                border = BorderStroke(1.dp, RvtAccent.copy(alpha = 0.6f)),
                                contentPadding = PaddingValues(horizontal = 12.dp, vertical = 4.dp)
                            ) { Text("Pointage", color = RvtAccentText, fontSize = 11.5.sp, fontWeight = FontWeight.SemiBold) }
                            TextButton(onClick = { deleteEmp = e }) { Text("Supprimer", color = RvtDanger, fontSize = 11.5.sp) }
                        }
                    }
                }
            }
            data != null && tab == "LEAVES" -> {
                val filtered = data.leaves.filter { matchesQuery(query, it.employeeName, it.leaveType, it.reason) }
                if (filtered.isEmpty()) item {
                    EmptyStateCard("Aucune demande de congé", "Toutes les absences apparaîtront ici.", R.drawable.ic_mod_hr)
                } else items(filtered, key = { it.id }) { l ->
                    val tone = if (l.status == "APPROVED") RvtSuccess else if (l.status == "REJECTED") RvtDanger else RvtWarning
                    AccentStripeCard(stripeColor = tone, accentBorder = l.status == "PENDING") {
                        Row(modifier = Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween, verticalAlignment = Alignment.CenterVertically) {
                            Text(l.employeeName, color = RvtTextPrimary, fontSize = 15.sp, fontWeight = FontWeight.Bold, modifier = Modifier.weight(1f))
                            StatusBadge(leaveStatusFr(l.status), tone)
                        }
                        Text("${leaveTypeFr(l.leaveType)} · Du ${l.startDate} au ${l.endDate}", color = RvtTextSecondary, fontSize = 12.sp)
                        if (l.reason.isNotBlank()) Text(l.reason, color = RvtTextSecondary, fontSize = 11.5.sp)
                        if (l.status == "PENDING") {
                            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                                GradientPrimaryButton(
                                    text = "Approuver",
                                    onClick = {
                                        scope.launch {
                                            runCatching { api.updateLeaveStatus(l.id, "APPROVED") }
                                                .onSuccess { onMessage("Congé approuvé."); load() }
                                                .onFailure { onError(it) }
                                        }
                                    },
                                    height = 36.dp,
                                    modifier = Modifier.weight(1f)
                                )
                                OutlinedButton(
                                    onClick = {
                                        scope.launch {
                                            runCatching { api.updateLeaveStatus(l.id, "REJECTED") }
                                                .onSuccess { onMessage("Congé refusé."); load() }
                                                .onFailure { onError(it) }
                                        }
                                    },
                                    shape = RoundedCornerShape(10.dp),
                                    border = BorderStroke(1.dp, RvtDanger.copy(alpha = 0.7f)),
                                    modifier = Modifier.height(36.dp)
                                ) { Text("Refuser", color = RvtDanger, fontSize = 11.5.sp, fontWeight = FontWeight.SemiBold) }
                            }
                        }
                    }
                }
            }
            data != null && tab == "PAYROLL" -> {
                if (payrollRuns.isEmpty()) item {
                    EmptyStateCard("Aucune période de paie", "Générez une paie depuis le portail web pour verser les salaires ici.", R.drawable.ic_mod_hr)
                } else {
                    item {
                        GlassCard(elevated = false, shapeRadius = 14.dp) {
                            Text(
                                "Retenues sociales et fiscales paramétrables — REQUIRES_PROFESSIONAL_VALIDATION avant clôture légale.",
                                color = RvtWarning,
                                fontSize = 11.sp,
                                modifier = Modifier.padding(12.dp)
                            )
                        }
                    }
                    payrollRuns.forEach { run ->
                        val filteredItems = run.items.filter { matchesQuery(query, run.periodKey, it.employeeCode, it.employeeName, it.roleTitle) }
                        if (filteredItems.isNotEmpty()) {
                            item(key = "run_${run.id}") {
                                GlassCard(elevated = true, shapeRadius = 16.dp) {
                                    Column(modifier = Modifier.padding(14.dp), verticalArrangement = Arrangement.spacedBy(4.dp)) {
                                        Row(modifier = Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween, verticalAlignment = Alignment.CenterVertically) {
                                            Text("Période ${run.periodKey}", color = RvtTextPrimary, fontSize = 14.5.sp, fontWeight = FontWeight.Bold)
                                            StatusBadge(run.status, if (run.totalRemainingMinor == 0L) RvtSuccess else RvtWarning)
                                        }
                                        Text(
                                            "Net : ${formatDzd(run.totalNetMinor)} · Payé : ${formatDzd(run.totalPaidMinor)} · Reste : ${formatDzd(run.totalRemainingMinor)}",
                                            color = RvtGold,
                                            fontSize = 11.5.sp,
                                            fontWeight = FontWeight.SemiBold,
                                            style = MaterialTheme.typography.labelLarge.copy(fontFeatureSettings = "tnum")
                                        )
                                    }
                                }
                            }
                            items(filteredItems, key = { it.id }) { pItem ->
                                val tone = when (pItem.status) {
                                    "PAID" -> RvtSuccess
                                    "PARTIAL" -> RvtWarning
                                    else -> RvtAccentText
                                }
                                AccentStripeCard(stripeColor = tone, accentBorder = pItem.remainingMinor > 0L) {
                                    Row(modifier = Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween, verticalAlignment = Alignment.CenterVertically) {
                                        Column(modifier = Modifier.weight(1f)) {
                                            Text(pItem.employeeName, color = RvtTextPrimary, fontSize = 14.5.sp, fontWeight = FontWeight.Bold)
                                            Text("${pItem.employeeCode} · ${pItem.roleTitle}", color = RvtTextSecondary, fontSize = 11.sp)
                                        }
                                        StatusBadge(if (pItem.status == "PAID") "Payé" else if (pItem.status == "PARTIAL") "Partiel" else "À payer", tone)
                                    }
                                    Text(
                                        "Brut : ${formatDzd(pItem.grossMinor)} · Net : ${formatDzd(pItem.netPayableMinor)}",
                                        color = RvtTextSecondary,
                                        fontSize = 11.5.sp,
                                        style = MaterialTheme.typography.labelLarge.copy(fontFeatureSettings = "tnum")
                                    )
                                    Row(modifier = Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween, verticalAlignment = Alignment.CenterVertically) {
                                        Text(
                                            "Reste : ${formatDzd(pItem.remainingMinor)}",
                                            color = tone,
                                            fontSize = 12.5.sp,
                                            fontWeight = FontWeight.Bold,
                                            style = MaterialTheme.typography.labelLarge.copy(fontFeatureSettings = "tnum")
                                        )
                                        if (pItem.remainingMinor > 0L) {
                                            OutlinedButton(
                                                onClick = { payPayrollTarget = pItem },
                                                shape = RoundedCornerShape(10.dp),
                                                border = BorderStroke(1.dp, RvtSuccess.copy(alpha = 0.65f)),
                                                contentPadding = PaddingValues(horizontal = 12.dp, vertical = 4.dp)
                                            ) { Text("Verser", color = RvtSuccess, fontSize = 11.5.sp, fontWeight = FontWeight.SemiBold) }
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

    if (showCreate) {
        var name by remember { mutableStateOf("") }
        var roleTitle by remember { mutableStateOf("") }
        var dept by remember { mutableStateOf("Chantiers") }
        var contract by remember { mutableStateOf("CDI") }
        var phone by remember { mutableStateOf("") }
        FormDialogShell(
            title = "Nouveau collaborateur",
            confirmLabel = if (busy) "Ajout…" else "Ajouter",
            confirmEnabled = name.trim().length >= 2 && roleTitle.trim().length >= 2,
            busy = busy,
            onConfirm = {
                busy = true
                scope.launch {
                    runCatching { api.createEmployee(name, roleTitle, dept, contract, phone) }
                        .onSuccess { showCreate = false; onMessage("Collaborateur ajouté."); load() }
                        .onFailure { onError(it) }
                    busy = false
                }
            },
            onDismiss = { showCreate = false }
        ) {
            OutlinedTextField(value = name, onValueChange = { name = it }, label = { Text("Nom complet") }, singleLine = true, modifier = Modifier.fillMaxWidth(), colors = rvtInputColors())
            OutlinedTextField(value = roleTitle, onValueChange = { roleTitle = it }, label = { Text("Poste") }, singleLine = true, modifier = Modifier.fillMaxWidth(), colors = rvtInputColors())
            OutlinedTextField(value = dept, onValueChange = { dept = it }, label = { Text("Service") }, singleLine = true, modifier = Modifier.fillMaxWidth(), colors = rvtInputColors())
            ModuleFilterChips(listOf("CDI" to "CDI", "CDD" to "CDD", "MISSION" to "Mission"), contract) { contract = it }
            OutlinedTextField(
                value = phone,
                onValueChange = { phone = it },
                label = { Text("Téléphone") },
                keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Phone),
                singleLine = true,
                modifier = Modifier.fillMaxWidth(),
                colors = rvtInputColors()
            )
        }
    }

    attendanceTarget?.let { e ->
        var status by remember(e.id) { mutableStateOf("PRESENT") }
        var hoursText by remember(e.id) { mutableStateOf("8") }
        var overtimeText by remember(e.id) { mutableStateOf("0") }
        var notes by remember(e.id) { mutableStateOf("") }
        var formError by remember(e.id) { mutableStateOf("") }
        FormDialogShell(
            title = "Pointage — ${e.fullName}",
            subtitle = "Date : ${LocalDate.now()}",
            confirmLabel = if (busy) "Envoi…" else "Enregistrer",
            confirmEnabled = true,
            busy = busy,
            onConfirm = {
                val hours = (hoursText.replace(',', '.').toDoubleOrNull() ?: 8.0).coerceAtLeast(0.0)
                val overtime = (overtimeText.replace(',', '.').toDoubleOrNull() ?: 0.0).coerceAtLeast(0.0)
                busy = true
                scope.launch {
                    runCatching {
                        api.recordAttendance(
                            employeeId = e.id,
                            workDate = LocalDate.now().toString(),
                            status = status,
                            hoursWorked = hours,
                            overtimeHours = overtime,
                            notes = notes
                        )
                    }
                        .onSuccess { attendanceTarget = null; onMessage("Pointage enregistré."); load() }
                        .onFailure { formError = it.message ?: "Impossible d’enregistrer le pointage." }
                    busy = false
                }
            },
            onDismiss = { attendanceTarget = null }
        ) {
            ModuleFilterChips(
                options = listOf("PRESENT" to "Présent", "ABSENT" to "Absent", "LATE" to "Retard", "LEAVE" to "Congé"),
                selected = status,
                onSelect = { status = it }
            )
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp), modifier = Modifier.fillMaxWidth()) {
                OutlinedTextField(value = hoursText, onValueChange = { hoursText = it }, label = { Text("Heures") }, keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Decimal), singleLine = true, modifier = Modifier.weight(1f), colors = rvtInputColors())
                OutlinedTextField(value = overtimeText, onValueChange = { overtimeText = it }, label = { Text("Heures sup.") }, keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Decimal), singleLine = true, modifier = Modifier.weight(1f), colors = rvtInputColors())
            }
            OutlinedTextField(value = notes, onValueChange = { notes = it }, label = { Text("Note (optionnel)") }, singleLine = true, modifier = Modifier.fillMaxWidth(), colors = rvtInputColors())
            if (formError.isNotBlank()) Text(formError, color = RvtDanger, fontSize = 11.5.sp)
        }
    }

    payPayrollTarget?.let { pItem ->
        var accountId by remember(pItem.id) { mutableStateOf(bankAccounts.firstOrNull()?.id ?: "") }
        var amountDzd by remember(pItem.id) { mutableStateOf(String.format(java.util.Locale.US, "%.2f", pItem.remainingMinor / 100.0)) }
        var method by remember(pItem.id) { mutableStateOf("BANK_TRANSFER") }
        var reference by remember(pItem.id) { mutableStateOf("") }
        var formError by remember(pItem.id) { mutableStateOf("") }
        FormDialogShell(
            title = "Verser — ${pItem.employeeName}",
            subtitle = "Net restant dû : ${formatDzd(pItem.remainingMinor)}",
            confirmLabel = if (busy) "Versement…" else "Verser",
            confirmEnabled = accountId.isNotBlank() && (amountDzd.replace(',', '.').toDoubleOrNull() ?: 0.0) > 0,
            busy = busy,
            onConfirm = {
                val amountMinor = ((amountDzd.replace(',', '.').toDoubleOrNull() ?: 0.0) * 100.0).toLong()
                busy = true
                scope.launch {
                    runCatching {
                        api.recordPayrollPayment(
                            itemId = pItem.id,
                            accountId = accountId,
                            amountMinor = amountMinor,
                            paymentDate = LocalDate.now().toString(),
                            method = method,
                            reference = reference
                        )
                    }
                        .onSuccess { payPayrollTarget = null; onMessage("Salaire versé et comptabilisé."); load() }
                        .onFailure { formError = it.message ?: "Impossible d’enregistrer le versement." }
                    busy = false
                }
            },
            onDismiss = { payPayrollTarget = null }
        ) {
            if (bankAccounts.isEmpty()) {
                Text("Aucun compte bancaire ou caisse disponible.", color = RvtWarning, fontSize = 11.5.sp)
            } else {
                ModuleFilterChips(
                    options = bankAccounts.map { it.id to it.name.take(16) },
                    selected = accountId,
                    onSelect = { accountId = it }
                )
            }
            ModuleFilterChips(
                options = listOf("BANK_TRANSFER" to "Virement", "CASH" to "Espèces", "CHECK" to "Chèque"),
                selected = method,
                onSelect = { method = it }
            )
            OutlinedTextField(value = amountDzd, onValueChange = { amountDzd = it }, label = { Text("Montant versé (DZD)") }, keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Decimal), singleLine = true, modifier = Modifier.fillMaxWidth(), colors = rvtInputColors())
            OutlinedTextField(value = reference, onValueChange = { reference = it }, label = { Text("Référence (optionnel)") }, singleLine = true, modifier = Modifier.fillMaxWidth(), colors = rvtInputColors())
            if (formError.isNotBlank()) Text(formError, color = RvtDanger, fontSize = 11.5.sp)
        }
    }

    deleteEmp?.let { e ->
        ConfirmDeleteDialog("Supprimer ce collaborateur ?", "« ${e.fullName} » sera supprimé.", busy, {
            busy = true
            scope.launch {
                runCatching { api.deleteEmployee(e.id) }
                    .onSuccess { deleteEmp = null; onMessage("Collaborateur supprimé."); load() }
                    .onFailure { onError(it) }
                busy = false
            }
        }, { deleteEmp = null })
    }
}

@Composable
internal fun AssetsScreen(
    api: ApiClient,
    onBack: () -> Unit,
    onError: (Throwable) -> Unit,
    onMessage: (String) -> Unit
) {
    val scope = rememberCoroutineScope()
    var summary by remember { mutableStateOf<AssetsSummaryDto?>(null) }
    var loading by remember { mutableStateOf(true) }
    var loadError by remember { mutableStateOf("") }
    var query by remember { mutableStateOf("") }
    var kindFilter by remember { mutableStateOf("ALL") }
    var showCreate by remember { mutableStateOf(false) }
    var deleteTarget by remember { mutableStateOf<AssetDto?>(null) }
    var busy by remember { mutableStateOf(false) }

    fun load() {
        scope.launch {
            loading = true
            loadError = ""
            runCatching { api.fetchAssetsSummary() }
                .onSuccess { summary = it }
                .onFailure {
                    loadError = it.message ?: "Impossible de charger le parc."
                    onError(it)
                }
            loading = false
        }
    }

    LaunchedEffect(Unit) { load() }
    BackHandler { onBack() }

    val allAssets = summary?.assets.orEmpty()
    val vehicleCount = allAssets.count { it.kind == "VEHICLE" }
    val maintCount = allAssets.count { it.conditionState == "MAINTENANCE" || it.conditionState == "OUT_OF_SERVICE" }
    val filtered = remember(allAssets, query, kindFilter) {
        allAssets.filter { a ->
            (kindFilter == "ALL" || a.kind == kindFilter) &&
                matchesQuery(query, a.code, a.name, a.category, a.registrationNumber, a.assignedTo)
        }
    }

    LazyColumn(
        modifier = Modifier.fillMaxSize().padding(horizontal = 16.dp),
        contentPadding = PaddingValues(top = 16.dp, bottom = 26.dp),
        verticalArrangement = Arrangement.spacedBy(12.dp)
    ) {
        item { ModuleTopBar("GESTION & RESSOURCES", "Parc & Matériel", onBack, { load() }, { showCreate = true }, "Ajouter") }
        if (allAssets.isNotEmpty()) {
            item {
                Row(horizontalArrangement = Arrangement.spacedBy(10.dp), modifier = Modifier.fillMaxWidth()) {
                    KpiMiniTile("Parc total", "${allAssets.size}", Modifier.weight(1f))
                    KpiMiniTile("Véhicules", "$vehicleCount", Modifier.weight(1f), RvtAccentText)
                    KpiMiniTile("Maintenance", "$maintCount", Modifier.weight(1f), if (maintCount > 0) RvtWarning else RvtSuccess)
                }
            }
        }
        item { ModuleSearchField(query, { query = it }, "Code, nom, immatriculation, affectation…") }
        item {
            ModuleFilterChips(listOf("ALL" to "Tous", "VEHICLE" to "Véhicules", "EQUIPMENT" to "Équipements"), kindFilter) { kindFilter = it }
        }
        when {
            loading -> item { LoadingStateBox() }
            loadError.isNotBlank() && summary == null -> item { ErrorStateCard(loadError) { load() } }
            filtered.isEmpty() -> item {
                EmptyStateCard("Aucun équipement trouvé", "Ajustez votre recherche ou ajoutez un véhicule/matériel.", R.drawable.ic_mod_assets)
            }
            else -> items(filtered, key = { it.id }) { a ->
                val tone = when (a.conditionState) {
                    "EXCELLENT", "GOOD" -> RvtSuccess
                    "MAINTENANCE" -> RvtWarning
                    else -> RvtDanger
                }
                AccentStripeCard(stripeColor = tone) {
                    Row(modifier = Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween, verticalAlignment = Alignment.CenterVertically) {
                        Text("${a.code} · ${if (a.kind == "VEHICLE") "Véhicule" else "Équipement"}", color = RvtAccentText, fontSize = 11.sp, fontWeight = FontWeight.Bold)
                        StatusBadge(assetConditionFr(a.conditionState), tone)
                    }
                    Text(a.name, color = RvtTextPrimary, fontSize = 15.sp, fontWeight = FontWeight.Bold)
                    Text("${a.usageHoursOrKm.toInt()} ${a.usageUnit} · Maintenance : ${a.nextMaintenanceDate}", color = RvtTextSecondary, fontSize = 12.sp)
                    if (a.assignedTo.isNotBlank()) Text("Affecté à : ${a.assignedTo}", color = RvtTextSecondary, fontSize = 11.5.sp)
                    Row(modifier = Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween, verticalAlignment = Alignment.CenterVertically) {
                        Text(
                            formatDzd(a.totalCostMinor),
                            color = RvtGold,
                            fontSize = 12.5.sp,
                            fontWeight = FontWeight.SemiBold,
                            style = MaterialTheme.typography.labelLarge.copy(fontFeatureSettings = "tnum")
                        )
                        TextButton(onClick = { deleteTarget = a }) { Text("Supprimer", color = RvtDanger, fontSize = 11.5.sp) }
                    }
                }
            }
        }
    }

    if (showCreate) {
        var name by remember { mutableStateOf("") }
        var kind by remember { mutableStateOf("VEHICLE") }
        var category by remember { mutableStateOf("") }
        var reg by remember { mutableStateOf("") }
        var assigned by remember { mutableStateOf("") }
        var nextMaint by remember { mutableStateOf(LocalDate.now().plusMonths(3).toString()) }
        FormDialogShell(
            title = "Ajouter au parc",
            confirmLabel = if (busy) "Enregistrement…" else "Enregistrer",
            confirmEnabled = name.trim().length >= 2,
            busy = busy,
            onConfirm = {
                busy = true
                scope.launch {
                    runCatching { api.createAsset(name, kind, category, reg, assigned, nextMaint.trim()) }
                        .onSuccess { showCreate = false; onMessage("Élément ajouté au parc."); load() }
                        .onFailure { onError(it) }
                    busy = false
                }
            },
            onDismiss = { showCreate = false }
        ) {
            ModuleFilterChips(listOf("VEHICLE" to "Véhicule", "EQUIPMENT" to "Équipement"), kind) { kind = it }
            OutlinedTextField(value = name, onValueChange = { name = it }, label = { Text("Nom") }, singleLine = true, modifier = Modifier.fillMaxWidth(), colors = rvtInputColors())
            OutlinedTextField(value = category, onValueChange = { category = it }, label = { Text("Catégorie") }, singleLine = true, modifier = Modifier.fillMaxWidth(), colors = rvtInputColors())
            OutlinedTextField(value = reg, onValueChange = { reg = it }, label = { Text("Immatriculation / Série") }, singleLine = true, modifier = Modifier.fillMaxWidth(), colors = rvtInputColors())
            OutlinedTextField(value = assigned, onValueChange = { assigned = it }, label = { Text("Affecté à") }, singleLine = true, modifier = Modifier.fillMaxWidth(), colors = rvtInputColors())
            RvtDatePickerField(value = nextMaint, onValueChange = { nextMaint = it }, label = "Prochaine maintenance", modifier = Modifier.fillMaxWidth())
        }
    }

    deleteTarget?.let { a ->
        ConfirmDeleteDialog("Supprimer cet équipement ?", "« ${a.name} » (${a.code}) sera supprimé.", busy, {
            busy = true
            scope.launch {
                runCatching { api.deleteAsset(a.id) }
                    .onSuccess { deleteTarget = null; onMessage("Élément supprimé."); load() }
                    .onFailure { onError(it) }
                busy = false
            }
        }, { deleteTarget = null })
    }
}

@Composable
internal fun DocumentsScreen(
    api: ApiClient,
    onBack: () -> Unit,
    onError: (Throwable) -> Unit,
    onMessage: (String) -> Unit
) {
    val scope = rememberCoroutineScope()
    var docs by remember { mutableStateOf<List<DocumentDto>>(emptyList()) }
    var loading by remember { mutableStateOf(true) }
    var loadError by remember { mutableStateOf("") }
    var showTrash by remember { mutableStateOf(false) }
    var query by remember { mutableStateOf("") }
    var deleteTarget by remember { mutableStateOf<DocumentDto?>(null) }
    var busy by remember { mutableStateOf(false) }

    fun load() {
        scope.launch {
            loading = true
            loadError = ""
            runCatching { api.fetchDocuments(trashed = showTrash) }
                .onSuccess { docs = it }
                .onFailure {
                    loadError = it.message ?: "Impossible de charger les documents."
                    onError(it)
                }
            loading = false
        }
    }

    LaunchedEffect(showTrash) { load() }
    BackHandler { onBack() }

    val totalBytes = docs.sumOf { it.sizeBytes }
    val filtered = remember(docs, query) {
        docs.filter { matchesQuery(query, it.title, it.fileName, it.linkedLabel, it.tags, it.uploadedBy) }
    }

    LazyColumn(
        modifier = Modifier.fillMaxSize().padding(horizontal = 16.dp),
        contentPadding = PaddingValues(top = 16.dp, bottom = 26.dp),
        verticalArrangement = Arrangement.spacedBy(12.dp)
    ) {
        item { ModuleTopBar("GESTION & RESSOURCES", "Documents & Archive", onBack, { load() }) }
        if (docs.isNotEmpty()) {
            item {
                Row(horizontalArrangement = Arrangement.spacedBy(10.dp), modifier = Modifier.fillMaxWidth()) {
                    KpiMiniTile(if (showTrash) "Corbeille" else "Documents", "${docs.size}", Modifier.weight(1f))
                    KpiMiniTile("Volume", formatFileSize(totalBytes), Modifier.weight(1f), RvtGold)
                }
            }
        }
        item {
            ModuleFilterChips(
                options = listOf("ACTIVE" to "Actifs", "TRASH" to "Corbeille"),
                selected = if (showTrash) "TRASH" else "ACTIVE",
                onSelect = { showTrash = it == "TRASH" }
            )
        }
        item { ModuleSearchField(query, { query = it }, "Titre, fichier, tag, chantier…") }
        when {
            loading -> item { LoadingStateBox() }
            loadError.isNotBlank() && docs.isEmpty() -> item { ErrorStateCard(loadError) { load() } }
            filtered.isEmpty() -> item {
                EmptyStateCard(
                    if (showTrash) "Corbeille vide" else "Aucun document",
                    "Les pièces et photos apparaîtront ici.",
                    R.drawable.ic_mod_documents
                )
            }
            else -> items(filtered, key = { it.id }) { doc ->
                val tint = if (doc.isTrashed) RvtWarning else RvtGold
                GlassCard {
                    Row(
                        modifier = Modifier.fillMaxWidth().padding(14.dp),
                        verticalAlignment = Alignment.Top,
                        horizontalArrangement = Arrangement.spacedBy(12.dp)
                    ) {
                        AccentIconBox(
                            iconRes = R.drawable.ic_mod_documents,
                            tint = tint,
                            size = 42.dp,
                            iconSize = 20.dp
                        )
                        Column(modifier = Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(4.dp)) {
                            Row(modifier = Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween, verticalAlignment = Alignment.CenterVertically) {
                                Text("${docCategoryFr(doc.category)} · v${doc.version}", color = RvtAccentText, fontSize = 11.sp, fontWeight = FontWeight.Bold)
                                Text(formatFileSize(doc.sizeBytes), color = RvtTextSecondary, fontSize = 11.sp)
                            }
                            Text(doc.title, color = RvtTextPrimary, fontSize = 14.5.sp, fontWeight = FontWeight.Bold, maxLines = 1, overflow = TextOverflow.Ellipsis)
                            Text(doc.fileName, color = RvtTextSecondary, fontSize = 11.5.sp, maxLines = 1, overflow = TextOverflow.Ellipsis)
                            if (!doc.linkedLabel.isNullOrBlank()) Text("Lié : ${doc.linkedLabel}", color = RvtGold, fontSize = 11.5.sp)
                            if (!doc.expiresAt.isNullOrBlank()) {
                                Text("Expiration : ${doc.expiresAt}", color = RvtWarning, fontSize = 11.sp, fontWeight = FontWeight.Medium)
                            }
                            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                                OutlinedButton(
                                    onClick = {
                                        scope.launch {
                                            runCatching { api.setDocumentTrashed(doc.id, !doc.isTrashed) }
                                                .onSuccess {
                                                    onMessage(if (doc.isTrashed) "Document restauré." else "Déplacé en corbeille.")
                                                    load()
                                                }
                                                .onFailure { onError(it) }
                                        }
                                    },
                                    shape = RoundedCornerShape(10.dp),
                                    border = BorderStroke(1.dp, RvtBorder),
                                    contentPadding = PaddingValues(horizontal = 12.dp, vertical = 4.dp)
                                ) { Text(if (doc.isTrashed) "Restaurer" else "Corbeille", color = RvtAccentText, fontSize = 11.5.sp) }
                                if (doc.isTrashed) {
                                    TextButton(onClick = { deleteTarget = doc }) { Text("Supprimer", color = RvtDanger, fontSize = 11.5.sp) }
                                }
                            }
                        }
                    }
                }
            }
        }
    }

    deleteTarget?.let { doc ->
        ConfirmDeleteDialog("Suppression définitive ?", "« ${doc.title} » sera effacé définitivement.", busy, {
            busy = true
            scope.launch {
                runCatching { api.deleteDocumentPermanently(doc.id) }
                    .onSuccess { deleteTarget = null; onMessage("Document supprimé."); load() }
                    .onFailure { onError(it) }
                busy = false
            }
        }, { deleteTarget = null })
    }
}
