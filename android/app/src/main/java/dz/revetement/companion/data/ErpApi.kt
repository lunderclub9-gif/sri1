package dz.revetement.companion.data

import org.json.JSONArray
import org.json.JSONObject

/**
 * Typed native REST API extensions for all REVÊTEMENT ERP modules.
 * Reuses ApiClient's authenticated OkHttp client, Bearer header, and 401 expiry handling.
 */
suspend fun ApiClient.fetchContracts(): List<ContractDto> {
    val arr = JSONArray(getJson("/api/contracts"))
    return buildList {
        for (i in 0 until arr.length()) {
            val o = arr.getJSONObject(i)
            add(
                ContractDto(
                    id = o.optString("id"),
                    reference = o.optString("reference"),
                    title = o.optString("title"),
                    kind = o.optString("kind", "OTHER"),
                    partnerId = o.optString("partnerId").ifBlank { null },
                    partnerName = o.optString("partnerName").ifBlank { null },
                    projectId = o.optString("projectId").ifBlank { null },
                    projectName = o.optString("projectName").ifBlank { null },
                    status = o.optString("status", "ACTIVE"),
                    startDate = o.optString("startDate"),
                    endDate = o.optString("endDate"),
                    renewalNoticeDays = o.optInt("renewalNoticeDays", 30),
                    autoRenew = o.optBoolean("autoRenew", false),
                    valueMinor = o.optLong("valueMinor", 0L),
                    notes = o.optString("notes"),
                    documentCount = o.optInt("documentCount", 0)
                )
            )
        }
    }
}

suspend fun ApiClient.createContract(
    title: String,
    kind: String,
    startDate: String,
    endDate: String,
    valueMinor: Long,
    notes: String
) {
    val payload = JSONObject()
        .put("title", title.trim())
        .put("kind", kind)
        .put("status", "ACTIVE")
        .put("startDate", startDate)
        .put("endDate", endDate)
        .put("valueMinor", valueMinor.coerceAtLeast(0L))
        .put("notes", notes.trim())
    sendJson("POST", "/api/contracts", payload.toString())
}

suspend fun ApiClient.updateContractStatus(id: String, status: String) {
    sendJson("PATCH", "/api/contracts/$id", JSONObject().put("status", status).toString())
}

suspend fun ApiClient.renewContract(id: String) {
    sendJson("POST", "/api/contracts/$id/renew", "{}")
}

suspend fun ApiClient.deleteContract(id: String) {
    sendJson("DELETE", "/api/contracts/$id", "{}")
}

// --- CRM Partners ---
suspend fun ApiClient.fetchPartners(): List<PartnerDto> {
    val arr = JSONArray(getJson("/api/partners"))
    return buildList {
        for (i in 0 until arr.length()) {
            val o = arr.getJSONObject(i)
            add(
                PartnerDto(
                    id = o.optString("id"),
                    kind = o.optString("kind", "CUSTOMER"),
                    code = o.optString("code"),
                    name = o.optString("name"),
                    sector = o.optString("sector"),
                    contactName = o.optString("contactName"),
                    email = o.optString("email"),
                    phone = o.optString("phone"),
                    address = o.optString("address"),
                    taxId = o.optString("taxId"),
                    notes = o.optString("notes"),
                    totalVolumeMinor = o.optLong("totalVolumeMinor", 0L),
                    balanceMinor = o.optLong("balanceMinor", 0L)
                )
            )
        }
    }
}

suspend fun ApiClient.createPartner(
    kind: String,
    name: String,
    contactName: String,
    phone: String,
    email: String,
    address: String
) {
    val payload = JSONObject()
        .put("kind", kind)
        .put("name", name.trim())
        .put("contactName", contactName.trim())
        .put("phone", phone.trim())
        .put("email", email.trim())
        .put("address", address.trim())
    sendJson("POST", "/api/partners", payload.toString())
}

suspend fun ApiClient.updatePartner(
    id: String,
    name: String,
    contactName: String,
    phone: String,
    email: String,
    address: String
) {
    val payload = JSONObject()
        .put("name", name.trim())
        .put("contactName", contactName.trim())
        .put("phone", phone.trim())
        .put("email", email.trim())
        .put("address", address.trim())
    sendJson("PATCH", "/api/partners/$id", payload.toString())
}

suspend fun ApiClient.deletePartner(id: String) {
    sendJson("DELETE", "/api/partners/$id", "{}")
}

// --- Approvals ---
suspend fun ApiClient.fetchApprovals(): List<ApprovalDto> {
    val arr = JSONArray(getJson("/api/approvals"))
    return buildList {
        for (i in 0 until arr.length()) {
            val o = arr.getJSONObject(i)
            add(
                ApprovalDto(
                    id = o.optString("id"),
                    reference = o.optString("reference"),
                    kind = o.optString("kind"),
                    title = o.optString("title"),
                    context = o.optString("context"),
                    amountMinor = o.optLong("amountMinor", 0L),
                    requestedBy = o.optString("requestedBy"),
                    status = o.optString("status", "PENDING"),
                    decisionBy = o.optString("decisionBy").ifBlank { null },
                    decisionReason = o.optString("decisionReason").ifBlank { null },
                    decisionAt = o.optString("decisionAt").ifBlank { null },
                    createdAt = o.optString("createdAt")
                )
            )
        }
    }
}

suspend fun ApiClient.decideApproval(id: String, decision: String, reason: String) {
    val payload = JSONObject()
        .put("decision", decision)
        .put("reason", reason.trim())
    sendJson("POST", "/api/approvals/$id/decide", payload.toString())
}

// --- Calendar ---
suspend fun ApiClient.fetchCalendarEvents(): List<CalendarEventDto> {
    val arr = JSONArray(getJson("/api/calendar"))
    return buildList {
        for (i in 0 until arr.length()) {
            val o = arr.getJSONObject(i)
            add(
                CalendarEventDto(
                    id = o.optString("id"),
                    title = o.optString("title"),
                    description = o.optString("description"),
                    startAt = o.optString("startAt"),
                    endAt = o.optString("endAt"),
                    location = o.optString("location"),
                    projectName = o.optString("projectName").ifBlank { null },
                    participants = o.optString("participants"),
                    reminderMinutes = o.optInt("reminderMinutes", 30)
                )
            )
        }
    }
}

suspend fun ApiClient.deleteCalendarEvent(id: String) {
    sendJson("DELETE", "/api/calendar/$id", "{}")
}

// --- Tasks (create & delete) & Notifications (delete & run checks) ---
suspend fun ApiClient.deleteTask(id: String) {
    sendJson("DELETE", "/api/tasks/$id", "{}")
}

suspend fun ApiClient.deleteNotification(id: String) {
    sendJson("DELETE", "/api/notifications/$id", "{}")
}

suspend fun ApiClient.runNotificationChecks() {
    sendJson("POST", "/api/notifications/run-checks", "{}")
}

// --- Finance ---
suspend fun ApiClient.fetchFinanceSummary(): FinanceSummaryDto {
    val root = JSONObject(getJson("/api/finance/summary"))
    val invArr = root.optJSONArray("invoices") ?: JSONArray()
    val payArr = root.optJSONArray("payments") ?: JSONArray()
    val expArr = root.optJSONArray("expenses") ?: JSONArray()
    val accArr = root.optJSONArray("accounts") ?: JSONArray()

    return FinanceSummaryDto(
        invoices = buildList {
            for (i in 0 until invArr.length()) {
                val o = invArr.getJSONObject(i)
                add(
                    InvoiceDto(
                        id = o.optString("id"),
                        type = o.optString("type", "INVOICE"),
                        number = o.optString("number"),
                        customerId = o.optString("customerId"),
                        customerName = o.optString("customerName"),
                        projectName = o.optString("projectName").ifBlank { null },
                        status = o.optString("status", "DRAFT"),
                        issueDate = o.optString("issueDate"),
                        dueDate = o.optString("dueDate"),
                        totalHtMinor = o.optLong("totalHtMinor", 0L),
                        totalTvaMinor = o.optLong("totalTvaMinor", 0L),
                        totalTtcMinor = o.optLong("totalTtcMinor", 0L),
                        paidMinor = o.optLong("paidMinor", 0L),
                        notes = o.optString("notes"),
                        lines = buildList {
                            val lineArray = o.optJSONArray("lines") ?: JSONArray()
                            for (j in 0 until lineArray.length()) {
                                val line = lineArray.getJSONObject(j)
                                add(
                                    InvoiceLineDto(
                                        description = line.optString("description"),
                                        quantity = line.optDouble("quantity", 0.0),
                                        unit = line.optString("unit"),
                                        unitPriceMinor = line.optLong("unitPriceMinor", 0L),
                                        tvaRateBps = line.optInt("tvaRateBps", 0),
                                        lineHtMinor = line.optLong("lineHtMinor", 0L),
                                        lineTvaMinor = line.optLong("lineTvaMinor", 0L),
                                        lineTtcMinor = line.optLong("lineTtcMinor", 0L)
                                    )
                                )
                            }
                        }
                    )
                )
            }
        },
        payments = buildList {
            for (i in 0 until payArr.length()) {
                val o = payArr.getJSONObject(i)
                add(
                    PaymentDto(
                        id = o.optString("id"),
                        invoiceNumber = o.optString("invoiceNumber"),
                        amountMinor = o.optLong("amountMinor", 0L),
                        paymentDate = o.optString("paymentDate"),
                        method = o.optString("method"),
                        reference = o.optString("reference")
                    )
                )
            }
        },
        expenses = buildList {
            for (i in 0 until expArr.length()) {
                val o = expArr.getJSONObject(i)
                add(
                    ExpenseDto(
                        id = o.optString("id"),
                        reference = o.optString("reference"),
                        category = o.optString("category"),
                        description = o.optString("description"),
                        projectName = o.optString("projectName").ifBlank { null },
                        amountHtMinor = o.optLong("amountHtMinor", 0L),
                        amountTvaMinor = o.optLong("amountTvaMinor", 0L),
                        amountTtcMinor = o.optLong("amountTtcMinor", 0L),
                        expenseDate = o.optString("expenseDate"),
                        status = o.optString("status", "PENDING")
                    )
                )
            }
        },
        accounts = buildList {
            for (i in 0 until accArr.length()) {
                val o = accArr.getJSONObject(i)
                add(
                    BankAccountDto(
                        id = o.optString("id"),
                        name = o.optString("name"),
                        kind = o.optString("kind", "BANK"),
                        iban = o.optString("iban"),
                        currency = o.optString("currency", "DZD"),
                        balanceMinor = o.optLong("balanceMinor", 0L)
                    )
                )
            }
        }
    )
}

suspend fun ApiClient.createExpense(
    category: String,
    description: String,
    amountHtMinor: Long,
    expenseDate: String,
    tvaRateBps: Int
) {
    val payload = JSONObject()
        .put("category", category.trim().ifBlank { "Chantier" })
        .put("description", description.trim())
        .put("amountHtMinor", amountHtMinor.coerceAtLeast(0L))
        .put("tvaRateBps", tvaRateBps)
        .put("expenseDate", expenseDate)
    sendJson("POST", "/api/finance/expenses", payload.toString())
}

suspend fun ApiClient.recordPayment(
    invoiceId: String,
    accountId: String,
    amountMinor: Long,
    paymentDate: String,
    method: String,
    reference: String
) {
    val payload = JSONObject()
        .put("invoiceId", invoiceId)
        .put("accountId", accountId)
        .put("amountMinor", amountMinor)
        .put("paymentDate", paymentDate)
        .put("method", method)
        .put("reference", reference.trim())
    sendJson("POST", "/api/finance/payments", payload.toString())
}

suspend fun ApiClient.convertQuoteToInvoice(id: String) {
    sendJson("POST", "/api/finance/invoices/$id/convert", JSONObject().put("target", "INVOICE").toString())
}

suspend fun ApiClient.deleteInvoice(id: String) {
    sendJson("DELETE", "/api/finance/invoices/$id", "{}")
}

suspend fun ApiClient.deleteExpense(id: String) {
    sendJson("DELETE", "/api/finance/expenses/$id", "{}")
}

// --- Stock ---
suspend fun ApiClient.fetchStockSummary(): StockSummaryDto {
    val root = JSONObject(getJson("/api/stock"))
    val pArr = root.optJSONArray("products") ?: JSONArray()
    val mArr = root.optJSONArray("movements") ?: JSONArray()
    val poArr = root.optJSONArray("purchaseOrders") ?: JSONArray()

    return StockSummaryDto(
        products = buildList {
            for (i in 0 until pArr.length()) {
                val o = pArr.getJSONObject(i)
                add(
                    StockProductDto(
                        id = o.optString("id"),
                        sku = o.optString("sku"),
                        name = o.optString("name"),
                        category = o.optString("category"),
                        unit = o.optString("unit"),
                        warehouse = o.optString("warehouse"),
                        availableQty = o.optDouble("availableQty", 0.0),
                        reservedQty = o.optDouble("reservedQty", 0.0),
                        minQty = o.optDouble("minQty", 0.0),
                        unitCostMinor = o.optLong("unitCostMinor", 0L),
                        supplierName = o.optString("supplierName").ifBlank { null },
                        warehouseBalances = buildList {
                            val balances = o.optJSONArray("warehouseBalances") ?: JSONArray()
                            for (j in 0 until balances.length()) {
                                val balance = balances.getJSONObject(j)
                                add(
                                    StockWarehouseBalanceDto(
                                        warehouse = balance.optString("warehouse"),
                                        availableQty = balance.optDouble("availableQty", 0.0),
                                        reservedQty = balance.optDouble("reservedQty", 0.0)
                                    )
                                )
                            }
                        }
                    )
                )
            }
        },
        movements = buildList {
            for (i in 0 until mArr.length()) {
                val o = mArr.getJSONObject(i)
                add(
                    StockMovementDto(
                        id = o.optString("id"),
                        productId = o.optString("productId"),
                        productName = o.optString("productName"),
                        kind = o.optString("kind"),
                        quantity = o.optDouble("quantity", 0.0),
                        warehouse = o.optString("warehouse").ifBlank { null },
                        reason = o.optString("reason"),
                        createdBy = o.optString("createdBy"),
                        createdAt = o.optString("createdAt")
                    )
                )
            }
        },
        purchaseOrders = buildList {
            for (i in 0 until poArr.length()) {
                val o = poArr.getJSONObject(i)
                add(
                    PurchaseOrderDto(
                        id = o.optString("id"),
                        number = o.optString("number"),
                        supplierId = o.optString("supplierId"),
                        supplierName = o.optString("supplierName"),
                        status = o.optString("status"),
                        totalTtcMinor = o.optLong("totalTtcMinor", 0L),
                        orderDate = o.optString("orderDate"),
                        expectedDate = o.optString("expectedDate"),
                        itemsSummary = o.optString("itemsSummary")
                    )
                )
            }
        }
    )
}

suspend fun ApiClient.createStockMovement(productId: String, warehouse: String, kind: String, quantity: Double, reason: String) {
    val payload = JSONObject()
        .put("productId", productId)
        .put("warehouse", warehouse.trim())
        .put("kind", kind)
        .put("quantity", quantity)
        .put("reason", reason.trim())
    sendJson("POST", "/api/stock/movements", payload.toString())
}

suspend fun ApiClient.receivePurchaseOrder(id: String) {
    sendJson("POST", "/api/stock/purchase-orders/$id/receive", "{}")
}

suspend fun ApiClient.deleteStockProduct(id: String) {
    sendJson("DELETE", "/api/stock/products/$id", "{}")
}

suspend fun ApiClient.deletePurchaseOrder(id: String) {
    sendJson("DELETE", "/api/stock/purchase-orders/$id", "{}")
}

// --- HR ---
suspend fun ApiClient.fetchHrSummary(): HrSummaryDto {
    val root = JSONObject(getJson("/api/hr"))
    val eArr = root.optJSONArray("employees") ?: JSONArray()
    val lArr = root.optJSONArray("leaves") ?: JSONArray()
    return HrSummaryDto(
        employees = buildList {
            for (i in 0 until eArr.length()) {
                val o = eArr.getJSONObject(i)
                add(
                    EmployeeDto(
                        id = o.optString("id"),
                        employeeCode = o.optString("employeeCode"),
                        fullName = o.optString("fullName"),
                        roleTitle = o.optString("roleTitle"),
                        department = o.optString("department"),
                        contractType = o.optString("contractType", "CDI"),
                        phone = o.optString("phone"),
                        email = o.optString("email"),
                        hireDate = o.optString("hireDate"),
                        contractEndDate = o.optString("contractEndDate").ifBlank { null },
                        status = o.optString("status", "ACTIVE"),
                        skills = o.optString("skills"),
                        assignedProject = o.optString("assignedProject").ifBlank { null },
                        attendanceRate = o.optInt("attendanceRate", 100)
                    )
                )
            }
        },
        leaves = buildList {
            for (i in 0 until lArr.length()) {
                val o = lArr.getJSONObject(i)
                add(
                    LeaveRequestDto(
                        id = o.optString("id"),
                        employeeId = o.optString("employeeId"),
                        employeeName = o.optString("employeeName"),
                        leaveType = o.optString("leaveType"),
                        startDate = o.optString("startDate"),
                        endDate = o.optString("endDate"),
                        status = o.optString("status", "PENDING"),
                        reason = o.optString("reason")
                    )
                )
            }
        }
    )
}

suspend fun ApiClient.createEmployee(
    fullName: String,
    roleTitle: String,
    department: String,
    contractType: String,
    phone: String
) {
    val payload = JSONObject()
        .put("fullName", fullName.trim())
        .put("roleTitle", roleTitle.trim())
        .put("department", department.trim().ifBlank { "Chantiers" })
        .put("contractType", contractType)
        .put("phone", phone.trim())
    sendJson("POST", "/api/hr/employees", payload.toString())
}

suspend fun ApiClient.updateLeaveStatus(id: String, status: String) {
    sendJson("PATCH", "/api/hr/leaves/$id", JSONObject().put("status", status).toString())
}

suspend fun ApiClient.deleteEmployee(id: String) {
    sendJson("DELETE", "/api/hr/employees/$id", "{}")
}

suspend fun ApiClient.deleteLeave(id: String) {
    sendJson("DELETE", "/api/hr/leaves/$id", "{}")
}

// --- Assets ---
suspend fun ApiClient.fetchAssetsSummary(): AssetsSummaryDto {
    val root = JSONObject(getJson("/api/assets"))
    val aArr = root.optJSONArray("assets") ?: JSONArray()
    val mArr = root.optJSONArray("maintenance") ?: JSONArray()
    return AssetsSummaryDto(
        assets = buildList {
            for (i in 0 until aArr.length()) {
                val o = aArr.getJSONObject(i)
                add(
                    AssetDto(
                        id = o.optString("id"),
                        code = o.optString("code"),
                        name = o.optString("name"),
                        kind = o.optString("kind", "EQUIPMENT"),
                        category = o.optString("category"),
                        registrationNumber = o.optString("registrationNumber"),
                        conditionState = o.optString("conditionState", "GOOD"),
                        assignedTo = o.optString("assignedTo"),
                        usageHoursOrKm = o.optDouble("usageHoursOrKm", 0.0),
                        usageUnit = o.optString("usageUnit", "h"),
                        nextMaintenanceDate = o.optString("nextMaintenanceDate"),
                        technicalInspectionDate = o.optString("technicalInspectionDate").ifBlank { null },
                        insuranceExpiry = o.optString("insuranceExpiry").ifBlank { null },
                        totalCostMinor = o.optLong("totalCostMinor", 0L),
                        notes = o.optString("notes")
                    )
                )
            }
        },
        maintenance = buildList {
            for (i in 0 until mArr.length()) {
                val o = mArr.getJSONObject(i)
                add(
                    MaintenanceDto(
                        id = o.optString("id"),
                        assetId = o.optString("assetId"),
                        assetName = o.optString("assetName"),
                        serviceDate = o.optString("serviceDate"),
                        kind = o.optString("kind"),
                        description = o.optString("description"),
                        costMinor = o.optLong("costMinor", 0L),
                        provider = o.optString("provider")
                    )
                )
            }
        }
    )
}

suspend fun ApiClient.createAsset(
    name: String,
    kind: String,
    category: String,
    registrationNumber: String,
    assignedTo: String,
    nextMaintenanceDate: String
) {
    val payload = JSONObject()
        .put("name", name.trim())
        .put("kind", kind)
        .put("category", category.trim().ifBlank { if (kind == "VEHICLE") "Véhicule" else "Équipement" })
        .put("registrationNumber", registrationNumber.trim())
        .put("assignedTo", assignedTo.trim())
        .put("nextMaintenanceDate", nextMaintenanceDate)
    sendJson("POST", "/api/assets", payload.toString())
}

suspend fun ApiClient.logAssetMaintenance(assetId: String, serviceDate: String, kind: String, description: String, costMinor: Long) {
    val payload = JSONObject()
        .put("serviceDate", serviceDate)
        .put("kind", kind)
        .put("description", description.trim())
        .put("costMinor", costMinor.coerceAtLeast(0L))
    sendJson("POST", "/api/assets/$assetId/maintenance", payload.toString())
}

suspend fun ApiClient.deleteAsset(id: String) {
    sendJson("DELETE", "/api/assets/$id", "{}")
}

// --- Documents ---
suspend fun ApiClient.fetchDocuments(trashed: Boolean = false): List<DocumentDto> {
    val path = if (trashed) "/api/documents?trashed=true" else "/api/documents"
    val arr = JSONArray(getJson(path))
    return buildList {
        for (i in 0 until arr.length()) {
            val o = arr.getJSONObject(i)
            add(
                DocumentDto(
                    id = o.optString("id"),
                    title = o.optString("title"),
                    category = o.optString("category", "OTHER"),
                    fileName = o.optString("fileName"),
                    mimeType = o.optString("mimeType"),
                    sizeBytes = o.optLong("sizeBytes", 0L),
                    linkedType = o.optString("linkedType", "GENERAL"),
                    linkedLabel = o.optString("linkedLabel").ifBlank { null },
                    version = o.optInt("version", 1),
                    uploadedBy = o.optString("uploadedBy"),
                    accessLevel = o.optString("accessLevel", "COMPANY"),
                    isTrashed = o.optBoolean("isTrashed", false),
                    expiresAt = o.optString("expiresAt").ifBlank { null },
                    description = o.optString("description"),
                    tags = o.optString("tags"),
                    updatedAt = o.optString("updatedAt")
                )
            )
        }
    }
}

suspend fun ApiClient.setDocumentTrashed(id: String, trashed: Boolean) {
    sendJson("PATCH", "/api/documents/$id/trash", JSONObject().put("trashed", trashed).toString())
}

suspend fun ApiClient.deleteDocumentPermanently(id: String) {
    sendJson("DELETE", "/api/documents/$id", "{}")
}

// --- Reports ---
suspend fun ApiClient.fetchReportsAnalytics(): ReportsAnalyticsDto {
    val root = JSONObject(getJson("/api/reports/analytics"))
    val t = root.optJSONObject("totals") ?: JSONObject()
    val cfArr = root.optJSONArray("monthlyCashflow") ?: JSONArray()
    return ReportsAnalyticsDto(
        totals = ReportsTotalsDto(
            totalProjects = t.optInt("totalProjects", 0),
            totalSurfaceM2 = t.optDouble("totalSurfaceM2", 0.0),
            totalRevenueMinor = t.optLong("totalRevenueMinor", 0L),
            totalCostMinor = t.optLong("totalCostMinor", 0L),
            totalMarginMinor = t.optLong("totalMarginMinor", 0L),
            stockValuationMinor = t.optLong("stockValuationMinor", 0L),
            fleetCostMinor = t.optLong("fleetCostMinor", 0L)
        ),
        monthlyCashflow = buildList {
            for (i in 0 until cfArr.length()) {
                val o = cfArr.getJSONObject(i)
                add(
                    MonthlyCashflowDto(
                        month = o.optString("month"),
                        revenueMinor = o.optLong("revenueMinor", 0L),
                        expensesMinor = o.optLong("expensesMinor", 0L),
                        netMinor = o.optLong("netMinor", 0L)
                    )
                )
            }
        }
    )
}

// --- Admin ---
suspend fun ApiClient.fetchAdminOverview(): AdminOverviewDto {
    val root = JSONObject(getJson("/api/admin/overview"))
    val c = root.optJSONObject("company") ?: JSONObject()
    val uArr = root.optJSONArray("users") ?: JSONArray()
    val aArr = root.optJSONArray("auditEvents") ?: JSONArray()
    val bArr = root.optJSONArray("backups") ?: JSONArray()
    return AdminOverviewDto(
        company = AdminCompanyDto(
            companyName = c.optString("companyName"),
            legalForm = c.optString("legalForm"),
            taxId = c.optString("taxId"),
            address = c.optString("address"),
            phone = c.optString("phone"),
            email = c.optString("email"),
            currency = c.optString("currency", "DZD"),
            defaultTvaBps = c.optInt("defaultTvaBps", 0),
            autoBackupEnabled = c.optBoolean("autoBackupEnabled", true),
            autoBackupIntervalHours = c.optInt("autoBackupIntervalHours", 24)
        ),
        users = buildList {
            for (i in 0 until uArr.length()) {
                val o = uArr.getJSONObject(i)
                add(
                    AdminUserDto(
                        id = o.optString("id"),
                        fullName = o.optString("fullName"),
                        email = o.optString("email"),
                        role = o.optString("role"),
                        jobTitle = o.optString("title").ifBlank { o.optString("jobTitle") },
                        isActive = o.optBoolean("isActive", true),
                        phone = o.optString("phone")
                    )
                )
            }
        },
        auditEvents = buildList {
            for (i in 0 until aArr.length()) {
                val o = aArr.getJSONObject(i)
                add(
                    AuditEventDto(
                        id = o.optString("id"),
                        actorName = o.optString("actorName"),
                        action = o.optString("action"),
                        summary = o.optString("summary"),
                        createdAt = o.optString("createdAt"),
                        actorRole = o.optString("actorRole")
                    )
                )
            }
        },
        backups = buildList {
            for (i in 0 until bArr.length()) {
                val o = bArr.getJSONObject(i)
                add(
                    BackupRecordDto(
                        fileName = o.optString("fileName"),
                        sizeBytes = o.optLong("sizeBytes", 0L),
                        createdAt = o.optString("createdAt"),
                        sha256 = o.optString("sha256")
                    )
                )
            }
        }
    )
}

suspend fun ApiClient.updateAdminCompany(
    companyName: String,
    legalForm: String,
    taxId: String,
    address: String,
    phone: String,
    email: String,
    defaultTvaBps: Int,
    autoBackupEnabled: Boolean,
    autoBackupIntervalHours: Int
) {
    val payload = JSONObject()
        .put("companyName", companyName.trim())
        .put("legalForm", legalForm.trim())
        .put("taxId", taxId.trim())
        .put("address", address.trim())
        .put("phone", phone.trim())
        .put("email", email.trim())
        .put("defaultTvaBps", defaultTvaBps)
        .put("autoBackupEnabled", autoBackupEnabled)
        .put("autoBackupIntervalHours", autoBackupIntervalHours.coerceIn(1, 168))
    sendJson("PATCH", "/api/admin/company", payload.toString())
}

suspend fun ApiClient.createAdminUser(
    fullName: String,
    email: String,
    role: String,
    title: String,
    phone: String,
    password: String
) {
    val payload = JSONObject()
        .put("fullName", fullName.trim())
        .put("email", email.trim())
        .put("role", role)
        .put("title", title.trim())
        .put("phone", phone.trim())
        .put("password", password)
    sendJson("POST", "/api/admin/users", payload.toString())
}

suspend fun ApiClient.updateAdminUser(
    id: String,
    fullName: String,
    email: String,
    role: String,
    title: String,
    phone: String
) {
    val payload = JSONObject()
        .put("fullName", fullName.trim())
        .put("email", email.trim())
        .put("role", role)
        .put("title", title.trim())
        .put("phone", phone.trim())
    sendJson("PATCH", "/api/admin/users/$id", payload.toString())
}

suspend fun ApiClient.toggleAdminUser(id: String) {
    sendJson("PATCH", "/api/admin/users/$id/toggle", "{}")
}

suspend fun ApiClient.resetAdminUserPassword(id: String, newPassword: String) {
    sendJson("POST", "/api/admin/users/$id/reset-password", JSONObject().put("newPassword", newPassword).toString())
}

suspend fun ApiClient.deleteAdminUser(id: String) {
    sendJson("DELETE", "/api/admin/users/$id", "{}")
}

suspend fun ApiClient.fetchActivities(): List<ActivityDto> {
    val arr = JSONArray(getJson("/api/activities"))
    return buildList {
        for (i in 0 until arr.length()) {
            val o = arr.getJSONObject(i)
            add(
                ActivityDto(
                    id = o.optString("id"),
                    displayName = o.optString("displayName"),
                    description = o.optString("description"),
                    colorHex = o.optString("colorHex", "#A51E50"),
                    isActive = o.optBoolean("isActive", true)
                )
            )
        }
    }
}

suspend fun ApiClient.createActivity(displayName: String, description: String, colorHex: String) {
    val payload = JSONObject()
        .put("displayName", displayName.trim())
        .put("description", description.trim())
        .put("colorHex", colorHex.ifBlank { "#A51E50" })
    sendJson("POST", "/api/activities", payload.toString())
}

suspend fun ApiClient.updateActivity(id: String, displayName: String, description: String, colorHex: String) {
    val payload = JSONObject()
        .put("displayName", displayName.trim())
        .put("description", description.trim())
        .put("colorHex", colorHex.ifBlank { "#A51E50" })
    sendJson("PATCH", "/api/activities/$id", payload.toString())
}

suspend fun ApiClient.toggleActivity(id: String, isActive: Boolean) {
    sendJson("PATCH", "/api/activities/$id", JSONObject().put("isActive", isActive).toString())
}

suspend fun ApiClient.deleteActivity(id: String) {
    sendJson("DELETE", "/api/activities/$id", "{}")
}

suspend fun ApiClient.fetchDeviceSessions(): List<DeviceSessionDto> {
    val arr = JSONArray(getJson("/api/auth/sessions"))
    return buildList {
        for (i in 0 until arr.length()) {
            val o = arr.getJSONObject(i)
            add(
                DeviceSessionDto(
                    id = o.optString("id"),
                    userName = o.optString("userName"),
                    deviceName = o.optString("deviceName"),
                    platform = o.optString("platform"),
                    lastActiveAt = o.optString("lastActiveAt"),
                    revokedAt = o.optString("revokedAt").ifBlank { null },
                    isCurrent = o.optBoolean("isCurrent", false)
                )
            )
        }
    }
}

suspend fun ApiClient.revokeDeviceSession(id: String) {
    sendJson("POST", "/api/auth/sessions/$id/revoke", "{}")
}

suspend fun ApiClient.triggerBackup() {
    sendJson("POST", "/api/admin/backups", "{}")
}

suspend fun ApiClient.verifyBackup(fileName: String): BackupVerifyDto {
    val encoded = java.net.URLEncoder.encode(fileName, "UTF-8").replace("+", "%20")
    val o = JSONObject(sendJson("POST", "/api/admin/backups/$encoded/verify", "{}"))
    val missing = o.optJSONArray("missingOrCorruptFiles")
    return BackupVerifyDto(
        valid = o.optBoolean("valid", false),
        projectCount = o.optInt("projectCount", 0),
        uploadedFilesChecked = o.optInt("uploadedFilesChecked", 0),
        missingCount = missing?.length() ?: 0
    )
}

suspend fun ApiClient.restoreBackup(fileName: String) {
    val encoded = java.net.URLEncoder.encode(fileName, "UTF-8").replace("+", "%20")
    sendJson("POST", "/api/admin/backups/$encoded/restore", "{}")
}

suspend fun ApiClient.deleteBackup(fileName: String) {
    val encoded = java.net.URLEncoder.encode(fileName, "UTF-8").replace("+", "%20")
    sendJson("DELETE", "/api/admin/backups/$encoded", "{}")
}

suspend fun ApiClient.fetchAdminDiagnostics(): SystemHealthDto {
    val o = JSONObject(getJson("/api/admin/diagnostics"))
    val latest = o.optJSONObject("latestBackup")
    return SystemHealthDto(
        status = o.optString("status", "ok"),
        uptimeSeconds = o.optLong("uptimeSeconds", 0L),
        dbSizeBytes = o.optLong("dbSizeBytes", 0L),
        uploadCount = o.optInt("uploadCount", 0),
        uploadSizeBytes = o.optLong("uploadSizeBytes", 0L),
        backupCount = o.optInt("backupCount", 0),
        autoBackupEnabled = o.optBoolean("autoBackupEnabled", true),
        autoBackupIntervalHours = o.optInt("autoBackupIntervalHours", 24),
        activeSessionsCount = o.optInt("activeSessionsCount", 0),
        latestBackupAt = latest?.optString("createdAt")?.ifBlank { null },
        timestamp = o.optString("timestamp")
    )
}

suspend fun ApiClient.fetchAdminGuides(): List<GuideSummaryDto> {
    val arr = JSONArray(getJson("/api/admin/docs"))
    return buildList {
        for (i in 0 until arr.length()) {
            val o = arr.getJSONObject(i)
            add(
                GuideSummaryDto(
                    id = o.optString("id"),
                    title = o.optString("title"),
                    subtitle = o.optString("subtitle"),
                    audience = o.optString("audience"),
                    updatedAt = o.optString("updatedAt")
                )
            )
        }
    }
}

suspend fun ApiClient.fetchAdminGuideDetail(id: String): GuideDetailDto {
    val o = JSONObject(getJson("/api/admin/docs/$id"))
    val secArr = o.optJSONArray("sections") ?: JSONArray()
    return GuideDetailDto(
        id = o.optString("id"),
        title = o.optString("title"),
        subtitle = o.optString("subtitle"),
        audience = o.optString("audience"),
        updatedAt = o.optString("updatedAt"),
        sections = buildList {
            for (i in 0 until secArr.length()) {
                val s = secArr.getJSONObject(i)
                val pArr = s.optJSONArray("paragraphs") ?: JSONArray()
                val bArr = s.optJSONArray("bullets") ?: JSONArray()
                add(
                    GuideSectionDto(
                        heading = s.optString("heading"),
                        paragraphs = buildList { for (j in 0 until pArr.length()) add(pArr.optString(j)) },
                        bullets = buildList { for (j in 0 until bArr.length()) add(bArr.optString(j)) }
                    )
                )
            }
        }
    )
}

// --- v1.3.0 Integrated Finance, Supplier Payables & Payroll API ---
suspend fun ApiClient.createInvoiceOrQuote(
    type: String,
    customerId: String,
    issueDate: String,
    dueDate: String,
    description: String,
    quantity: Double,
    unit: String,
    unitPriceMinor: Long,
    tvaRateBps: Int,
    notes: String = ""
) {
    val line = JSONObject()
        .put("description", description.trim())
        .put("quantity", quantity)
        .put("unit", unit.trim().ifBlank { "m²" })
        .put("unitPriceMinor", unitPriceMinor.coerceAtLeast(0L))
        .put("tvaRateBps", tvaRateBps)
    val payload = JSONObject()
        .put("type", if (type == "QUOTE") "QUOTE" else "INVOICE")
        .put("customerId", customerId)
        .put("issueDate", issueDate)
        .put("dueDate", dueDate)
        .put("notes", notes.trim())
        .put("lines", JSONArray().put(line))
    sendJson("POST", "/api/finance/invoices", payload.toString())
}

suspend fun ApiClient.cancelInvoice(id: String, reason: String) {
    val payload = JSONObject().put("reason", reason.trim())
    sendJson("POST", "/api/finance/invoices/$id/cancel", payload.toString())
}

suspend fun ApiClient.fetchSupplierBalances(): List<SupplierBalanceDto> {
    val root = JSONObject(getJson("/api/finance/supplier-balances"))
    val arr = root.optJSONArray("balances") ?: JSONArray()
    return buildList {
        for (i in 0 until arr.length()) {
            val o = arr.getJSONObject(i)
            add(
                SupplierBalanceDto(
                    supplierId = o.optString("supplierId"),
                    supplierName = o.optString("supplierName"),
                    contactName = o.optString("contactName"),
                    phone = o.optString("phone"),
                    totalInvoicedMinor = o.optLong("totalInvoicedMinor", 0L),
                    totalPaidMinor = o.optLong("totalPaidMinor", 0L),
                    remainingDueMinor = o.optLong("remainingDueMinor", 0L)
                )
            )
        }
    }
}

suspend fun ApiClient.recordSupplierPayment(
    supplierId: String,
    accountId: String,
    amountMinor: Long,
    paymentDate: String,
    method: String,
    reference: String = "",
    expenseId: String? = null,
    purchaseOrderId: String? = null
) {
    val payload = JSONObject()
        .put("supplierId", supplierId)
        .put("accountId", accountId)
        .put("amountMinor", amountMinor)
        .put("paymentDate", paymentDate)
        .put("method", method)
        .put("reference", reference.trim())
    if (!expenseId.isNullOrBlank()) payload.put("expenseId", expenseId)
    if (!purchaseOrderId.isNullOrBlank()) payload.put("purchaseOrderId", purchaseOrderId)
    sendJson("POST", "/api/finance/supplier-payments", payload.toString())
}

suspend fun ApiClient.fetchPayrollRuns(): List<PayrollRunDto> {
    val root = JSONObject(getJson("/api/hr/payroll/runs"))
    val rArr = root.optJSONArray("runs") ?: JSONArray()
    return buildList {
        for (i in 0 until rArr.length()) {
            val r = rArr.getJSONObject(i)
            val iArr = r.optJSONArray("items") ?: JSONArray()
            add(
                PayrollRunDto(
                    id = r.optString("id"),
                    periodKey = r.optString("periodKey"),
                    status = r.optString("status", "DRAFT"),
                    totalGrossMinor = r.optLong("totalGrossMinor", 0L),
                    totalDeductionsMinor = r.optLong("totalDeductionsMinor", 0L),
                    totalNetMinor = r.optLong("totalNetMinor", 0L),
                    totalPaidMinor = r.optLong("totalPaidMinor", 0L),
                    totalRemainingMinor = r.optLong("totalRemainingMinor", 0L),
                    validationStatus = r.optString("validationStatus", "REQUIRES_PROFESSIONAL_VALIDATION"),
                    items = buildList {
                        for (j in 0 until iArr.length()) {
                            val it = iArr.getJSONObject(j)
                            add(
                                PayrollItemDto(
                                    id = it.optString("id"),
                                    runId = it.optString("runId"),
                                    employeeId = it.optString("employeeId"),
                                    employeeCode = it.optString("employeeCode"),
                                    employeeName = it.optString("employeeName"),
                                    roleTitle = it.optString("roleTitle"),
                                    grossMinor = it.optLong("grossMinor", 0L),
                                    totalDeductionsMinor = it.optLong("totalDeductionsMinor", 0L),
                                    netPayableMinor = it.optLong("netPayableMinor", 0L),
                                    paidMinor = it.optLong("paidMinor", 0L),
                                    remainingMinor = it.optLong("remainingMinor", 0L),
                                    status = it.optString("status", "UNPAID")
                                )
                            )
                        }
                    }
                )
            )
        }
    }
}

suspend fun ApiClient.recordAttendance(
    employeeId: String,
    workDate: String,
    status: String,
    hoursWorked: Double = 8.0,
    overtimeHours: Double = 0.0,
    notes: String = ""
) {
    val payload = JSONObject()
        .put("employeeId", employeeId)
        .put("workDate", workDate)
        .put("status", status)
        .put("hoursWorked", hoursWorked)
        .put("overtimeHours", overtimeHours)
        .put("notes", notes.trim())
    sendJson("POST", "/api/hr/attendance", payload.toString())
}

suspend fun ApiClient.recordPayrollPayment(
    itemId: String,
    accountId: String,
    amountMinor: Long,
    paymentDate: String,
    method: String,
    reference: String = ""
) {
    val payload = JSONObject()
        .put("accountId", accountId)
        .put("amountMinor", amountMinor)
        .put("paymentDate", paymentDate)
        .put("method", method)
        .put("reference", reference.trim())
    sendJson("POST", "/api/hr/payroll/items/$itemId/pay", payload.toString())
}

suspend fun ApiClient.createPurchaseOrder(
    supplierId: String,
    productId: String,
    quantity: Double,
    unitCostMinor: Long,
    expectedDate: String,
    tvaRateBps: Int,
    projectId: String? = null
) {
    val payload = JSONObject()
        .put("supplierId", supplierId)
        .put("productId", productId)
        .put("quantity", quantity)
        .put("unitCostMinor", unitCostMinor.coerceAtLeast(0L))
        .put("tvaRateBps", tvaRateBps)
        .put("expectedDate", expectedDate)
    if (!projectId.isNullOrBlank()) payload.put("projectId", projectId)
    sendJson("POST", "/api/stock/purchase-orders", payload.toString())
}

suspend fun ApiClient.createStockTransfer(
    productId: String,
    fromWarehouse: String,
    toWarehouse: String,
    quantity: Double,
    reason: String
) {
    val payload = JSONObject()
        .put("productId", productId)
        .put("fromWarehouse", fromWarehouse.trim())
        .put("toWarehouse", toWarehouse.trim())
        .put("quantity", quantity)
        .put("reason", reason.trim())
    sendJson("POST", "/api/stock/transfers", payload.toString())
}


