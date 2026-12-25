package dz.revetement.companion.data

import java.text.DecimalFormat
import java.text.DecimalFormatSymbols
import java.text.Normalizer
import java.util.Locale

data class ContractDto(
    val id: String,
    val reference: String,
    val title: String,
    val kind: String,
    val partnerId: String?,
    val partnerName: String?,
    val projectId: String?,
    val projectName: String?,
    val status: String,
    val startDate: String,
    val endDate: String,
    val renewalNoticeDays: Int,
    val autoRenew: Boolean,
    val valueMinor: Long,
    val notes: String,
    val documentCount: Int
)

data class PartnerDto(
    val id: String,
    val kind: String,
    val code: String,
    val name: String,
    val sector: String,
    val contactName: String,
    val email: String,
    val phone: String,
    val address: String,
    val taxId: String,
    val notes: String,
    val totalVolumeMinor: Long,
    val balanceMinor: Long
)

data class ApprovalDto(
    val id: String,
    val reference: String,
    val kind: String,
    val title: String,
    val context: String,
    val amountMinor: Long,
    val requestedBy: String,
    val status: String,
    val decisionBy: String?,
    val decisionReason: String?,
    val decisionAt: String?,
    val createdAt: String
)

data class CalendarEventDto(
    val id: String,
    val title: String,
    val description: String,
    val startAt: String,
    val endAt: String,
    val location: String,
    val projectName: String?,
    val participants: String,
    val reminderMinutes: Int
)

data class InvoiceLineDto(
    val description: String,
    val quantity: Double,
    val unit: String,
    val unitPriceMinor: Long,
    val tvaRateBps: Int,
    val lineHtMinor: Long,
    val lineTvaMinor: Long,
    val lineTtcMinor: Long
)

data class InvoiceDto(
    val id: String,
    val type: String,
    val number: String,
    val customerId: String,
    val customerName: String,
    val projectName: String?,
    val status: String,
    val issueDate: String,
    val dueDate: String,
    val totalHtMinor: Long,
    val totalTvaMinor: Long,
    val totalTtcMinor: Long,
    val paidMinor: Long,
    val notes: String,
    val lines: List<InvoiceLineDto> = emptyList()
)

data class ExpenseDto(
    val id: String,
    val reference: String,
    val category: String,
    val description: String,
    val projectName: String?,
    val amountHtMinor: Long,
    val amountTvaMinor: Long,
    val amountTtcMinor: Long,
    val expenseDate: String,
    val status: String
)

data class BankAccountDto(
    val id: String,
    val name: String,
    val kind: String,
    val iban: String,
    val currency: String,
    val balanceMinor: Long
)

data class PaymentDto(
    val id: String,
    val invoiceNumber: String,
    val amountMinor: Long,
    val paymentDate: String,
    val method: String,
    val reference: String
)

data class FinanceSummaryDto(
    val invoices: List<InvoiceDto>,
    val payments: List<PaymentDto>,
    val expenses: List<ExpenseDto>,
    val accounts: List<BankAccountDto>
)

data class StockWarehouseBalanceDto(
    val warehouse: String,
    val availableQty: Double,
    val reservedQty: Double
)

data class StockProductDto(
    val id: String,
    val sku: String,
    val name: String,
    val category: String,
    val unit: String,
    val warehouse: String,
    val availableQty: Double,
    val reservedQty: Double,
    val minQty: Double,
    val unitCostMinor: Long,
    val supplierName: String?,
    val warehouseBalances: List<StockWarehouseBalanceDto> = emptyList()
)

data class StockMovementDto(
    val id: String,
    val productId: String,
    val productName: String,
    val kind: String,
    val quantity: Double,
    val warehouse: String? = null,
    val reason: String,
    val createdBy: String,
    val createdAt: String
)

data class PurchaseOrderDto(
    val id: String,
    val number: String,
    val supplierId: String,
    val supplierName: String,
    val status: String,
    val totalTtcMinor: Long,
    val orderDate: String,
    val expectedDate: String,
    val itemsSummary: String
)

data class StockSummaryDto(
    val products: List<StockProductDto>,
    val movements: List<StockMovementDto>,
    val purchaseOrders: List<PurchaseOrderDto>
)

data class EmployeeDto(
    val id: String,
    val employeeCode: String,
    val fullName: String,
    val roleTitle: String,
    val department: String,
    val contractType: String,
    val phone: String,
    val email: String,
    val hireDate: String,
    val contractEndDate: String?,
    val status: String,
    val skills: String,
    val assignedProject: String?,
    val attendanceRate: Int
)

data class LeaveRequestDto(
    val id: String,
    val employeeId: String,
    val employeeName: String,
    val leaveType: String,
    val startDate: String,
    val endDate: String,
    val status: String,
    val reason: String
)

data class HrSummaryDto(
    val employees: List<EmployeeDto>,
    val leaves: List<LeaveRequestDto>
)

data class AssetDto(
    val id: String,
    val code: String,
    val name: String,
    val kind: String,
    val category: String,
    val registrationNumber: String,
    val conditionState: String,
    val assignedTo: String,
    val usageHoursOrKm: Double,
    val usageUnit: String,
    val nextMaintenanceDate: String,
    val technicalInspectionDate: String?,
    val insuranceExpiry: String?,
    val totalCostMinor: Long,
    val notes: String
)

data class MaintenanceDto(
    val id: String,
    val assetId: String,
    val assetName: String,
    val serviceDate: String,
    val kind: String,
    val description: String,
    val costMinor: Long,
    val provider: String
)

data class AssetsSummaryDto(
    val assets: List<AssetDto>,
    val maintenance: List<MaintenanceDto>
)

data class DocumentDto(
    val id: String,
    val title: String,
    val category: String,
    val fileName: String,
    val mimeType: String,
    val sizeBytes: Long,
    val linkedType: String,
    val linkedLabel: String?,
    val version: Int,
    val uploadedBy: String,
    val accessLevel: String,
    val isTrashed: Boolean,
    val expiresAt: String?,
    val description: String,
    val tags: String,
    val updatedAt: String
)

data class MonthlyCashflowDto(
    val month: String,
    val revenueMinor: Long,
    val expensesMinor: Long,
    val netMinor: Long
)

data class ReportsTotalsDto(
    val totalProjects: Int,
    val totalSurfaceM2: Double,
    val totalRevenueMinor: Long,
    val totalCostMinor: Long,
    val totalMarginMinor: Long,
    val stockValuationMinor: Long,
    val fleetCostMinor: Long
)

data class ReportsAnalyticsDto(
    val totals: ReportsTotalsDto,
    val monthlyCashflow: List<MonthlyCashflowDto>
)

data class AdminCompanyDto(
    val companyName: String,
    val legalForm: String,
    val taxId: String,
    val address: String,
    val phone: String,
    val email: String,
    val currency: String,
    val defaultTvaBps: Int,
    val autoBackupEnabled: Boolean,
    val autoBackupIntervalHours: Int
)

data class AdminUserDto(
    val id: String,
    val fullName: String,
    val email: String,
    val role: String,
    val jobTitle: String,
    val isActive: Boolean,
    val phone: String = ""
)

data class AuditEventDto(
    val id: String,
    val actorName: String,
    val action: String,
    val summary: String,
    val createdAt: String,
    val actorRole: String = ""
)

data class BackupRecordDto(
    val fileName: String,
    val sizeBytes: Long,
    val createdAt: String,
    val sha256: String = ""
)

data class BackupVerifyDto(
    val valid: Boolean,
    val projectCount: Int,
    val uploadedFilesChecked: Int,
    val missingCount: Int
)

data class AdminOverviewDto(
    val company: AdminCompanyDto,
    val users: List<AdminUserDto>,
    val auditEvents: List<AuditEventDto>,
    val backups: List<BackupRecordDto>
)

data class ActivityDto(
    val id: String,
    val displayName: String,
    val description: String,
    val colorHex: String,
    val isActive: Boolean
)

data class DeviceSessionDto(
    val id: String,
    val userName: String,
    val deviceName: String,
    val platform: String,
    val lastActiveAt: String,
    val revokedAt: String?,
    val isCurrent: Boolean
)

data class SystemHealthDto(
    val status: String,
    val uptimeSeconds: Long,
    val dbSizeBytes: Long,
    val uploadCount: Int,
    val uploadSizeBytes: Long,
    val backupCount: Int,
    val autoBackupEnabled: Boolean,
    val autoBackupIntervalHours: Int,
    val activeSessionsCount: Int,
    val latestBackupAt: String?,
    val timestamp: String
)

data class GuideSummaryDto(
    val id: String,
    val title: String,
    val subtitle: String,
    val audience: String,
    val updatedAt: String
)

data class GuideSectionDto(
    val heading: String,
    val paragraphs: List<String>,
    val bullets: List<String>
)

data class GuideDetailDto(
    val id: String,
    val title: String,
    val subtitle: String,
    val audience: String,
    val updatedAt: String,
    val sections: List<GuideSectionDto>
)

/** Accent-insensitive search helper for French ERP records. */
fun normalizeFr(value: String): String =
    Normalizer.normalize(value, Normalizer.Form.NFD)
        .replace(Regex("\\p{InCombiningDiacriticalMarks}+"), "")
        .lowercase(Locale.ROOT)
        .trim()

fun matchesQuery(query: String, vararg fields: String?): Boolean {
    val needle = normalizeFr(query)
    if (needle.isEmpty()) return true
    return fields.any { field -> !field.isNullOrBlank() && normalizeFr(field).contains(needle) }
}

/** Formats exact integer centimes into Algerian Dinars (DZD) with spaces as thousand separators. */
fun formatDzd(minorUnits: Long, currency: String = "DZD"): String {
    val symbols = DecimalFormatSymbols(Locale.FRANCE).apply {
        groupingSeparator = ' '
        decimalSeparator = ','
    }
    val df = DecimalFormat("#,##0.00", symbols)
    return "${df.format(minorUnits / 100.0)} $currency"
}

fun formatFileSize(bytes: Long): String = when {
    bytes >= 1_048_576L -> String.format(Locale.FRANCE, "%.1f Mo", bytes / 1_048_576.0)
    bytes >= 1024L -> String.format(Locale.FRANCE, "%.0f Ko", bytes / 1024.0)
    else -> "$bytes o"
}

fun contractKindFr(kind: String): String = when (kind) {
    "CLIENT_CONTRACT" -> "Client"
    "SUPPLIER_CONTRACT" -> "Fournisseur"
    "INSURANCE" -> "Assurance"
    "MAINTENANCE_AGREEMENT" -> "Maintenance"
    "LEASE" -> "Bail"
    "SUBCONTRACT" -> "Sous-traitance"
    else -> "Autre"
}

fun contractStatusFr(status: String): String = when (status) {
    "DRAFT" -> "Brouillon"
    "ACTIVE" -> "Actif"
    "EXPIRED" -> "Expiré"
    "TERMINATED" -> "Résilié"
    "RENEWED" -> "Renouvelé"
    else -> status
}

fun approvalStatusFr(status: String): String = when (status) {
    "PENDING" -> "En attente"
    "APPROVED" -> "Approuvée"
    "REJECTED" -> "Rejetée"
    "MORE_INFO" -> "Infos requises"
    else -> status
}

fun invoiceStatusFr(status: String): String = when (status) {
    "DRAFT" -> "Brouillon"
    "SENT" -> "Envoyée"
    "PARTIAL" -> "Partielle"
    "PAID" -> "Payée"
    "OVERDUE" -> "En retard"
    "CANCELLED" -> "Annulée"
    else -> status
}

fun assetConditionFr(state: String): String = when (state) {
    "EXCELLENT" -> "Excellent"
    "GOOD" -> "Opérationnel"
    "MAINTENANCE" -> "Maintenance"
    "OUT_OF_SERVICE" -> "Hors service"
    else -> state
}

fun employeeStatusFr(status: String): String = when (status) {
    "ACTIVE" -> "Actif"
    "ON_LEAVE" -> "En congé"
    "INACTIVE" -> "Inactif"
    else -> status
}

fun leaveStatusFr(status: String): String = when (status) {
    "PENDING" -> "En attente"
    "APPROVED" -> "Approuvé"
    "REJECTED" -> "Refusé"
    else -> status
}

fun docCategoryFr(category: String): String = when (category) {
    "CONTRACT" -> "Contrat"
    "TECHNICAL_SHEET" -> "Fiche technique"
    "SITE_PHOTO" -> "Photo chantier"
    "INVOICE_PDF" -> "Facture"
    "HR_RESTRICTED" -> "RH"
    "SAFETY" -> "Sécurité"
    else -> "Autre"
}

fun poStatusFr(status: String): String = when (status) {
    "ORDERED" -> "Commandé"
    "RECEIVED" -> "Réceptionné"
    "CANCELLED" -> "Annulé"
    else -> status
}

fun moveKindFr(kind: String): String = when (kind) {
    "IN" -> "Entrée"
    "OUT" -> "Sortie"
    "RESERVE" -> "Réservation"
    "ADJUST" -> "Ajustement"
    else -> kind
}

// --- v1.3.0 Integrated ERP DTOs (Suppliers, Attendance & Payroll) ---
data class SupplierBalanceDto(
    val supplierId: String,
    val supplierName: String,
    val contactName: String,
    val phone: String,
    val totalInvoicedMinor: Long,
    val totalPaidMinor: Long,
    val remainingDueMinor: Long
)

data class AttendanceDto(
    val id: String,
    val employeeId: String,
    val employeeCode: String,
    val employeeName: String,
    val workDate: String,
    val status: String,
    val hoursWorked: Double,
    val overtimeHours: Double,
    val notes: String
)

data class PayrollItemDto(
    val id: String,
    val runId: String,
    val employeeId: String,
    val employeeCode: String,
    val employeeName: String,
    val roleTitle: String,
    val grossMinor: Long,
    val totalDeductionsMinor: Long,
    val netPayableMinor: Long,
    val paidMinor: Long,
    val remainingMinor: Long,
    val status: String
)

data class PayrollRunDto(
    val id: String,
    val periodKey: String,
    val status: String,
    val totalGrossMinor: Long,
    val totalDeductionsMinor: Long,
    val totalNetMinor: Long,
    val totalPaidMinor: Long,
    val totalRemainingMinor: Long,
    val validationStatus: String,
    val items: List<PayrollItemDto>
)

