export type RoleKey = 'OWNER' | 'ADMIN' | 'MANAGER' | 'SUPERVISOR' | 'ACCOUNTANT' | 'EMPLOYEE';

export type PermissionAction =
  | 'view'
  | 'create'
  | 'edit'
  | 'delete'
  | 'archive'
  | 'approve'
  | 'export'
  | 'manage';

export type ModuleResource =
  | 'dashboard'
  | 'projects'
  | 'crm'
  | 'finance'
  | 'stock'
  | 'planning'
  | 'hr'
  | 'assets'
  | 'documents'
  | 'reports'
  | 'admin'
  | 'activities'
  | 'approvals'
  | 'notifications'
  | 'notes'
  | 'calendar'
  | 'contracts';

export type ProjectStatus =
  | 'DRAFT'
  | 'QUOTED'
  | 'APPROVED'
  | 'PLANNED'
  | 'IN_PROGRESS'
  | 'QUALITY_CHECK'
  | 'COMPLETED'
  | 'ARCHIVED';

export type TaskStatus = 'TODO' | 'IN_PROGRESS' | 'BLOCKED' | 'DONE';
export type PriorityLevel = 'LOW' | 'MEDIUM' | 'HIGH' | 'URGENT';
export type InvoiceType = 'QUOTE' | 'INVOICE';
export type InvoiceStatus = 'DRAFT' | 'SENT' | 'APPROVED' | 'CONVERTED' | 'PARTIAL' | 'PAID' | 'OVERDUE' | 'CANCELLED';
export type ApprovalStatus = 'PENDING' | 'APPROVED' | 'REJECTED' | 'MORE_INFO';
export type SyncState = 'SYNCED' | 'PENDING' | 'SYNCING' | 'FAILED' | 'CONFLICT';
export type LanguageCode = 'fr' | 'en';

export interface UserProfile {
  id: string;
  email: string;
  username?: string;
  fullName: string;
  role: RoleKey;
  title: string;
  phone: string;
  avatarInitials: string;
  isActive: boolean;
  lastLoginAt: string | null;
  createdAt: string;
}

export interface DeviceSession {
  id: string;
  userId: string;
  userName: string;
  deviceName: string;
  platform: 'WINDOWS_ERP' | 'ANDROID_COMPANION' | 'WEB';
  ipAddress: string;
  createdAt: string;
  lastActiveAt: string;
  revokedAt: string | null;
  isCurrent?: boolean;
}

export interface Activity {
  id: string;
  activityKey: string;
  displayName: string;
  description: string;
  colorHex: string;
  iconTag: string;
  isActive: boolean;
  isArchived: boolean;
  sortOrder: number;
  createdAt: string;
  updatedAt: string;
}

export interface ProjectActivityLink {
  id: string;
  projectId: string;
  activityId: string;
  activityKey: string;
  displayName: string;
  colorHex: string;
  sequenceOrder: number;
  allocationPercent: number;
  surfaceM2: number;
  estimatedCostMinor: number;
  actualCostMinor: number;
  status: 'PENDING' | 'IN_PROGRESS' | 'DONE';
}

export interface ProjectPhase {
  id: string;
  projectId: string;
  activityId: string | null;
  title: string;
  sequenceOrder: number;
  startDate: string | null;
  endDate: string | null;
  progressPercent: number;
  status: 'TODO' | 'IN_PROGRESS' | 'DONE';
}

export interface WorkLog {
  id: string;
  projectId: string;
  authorName: string;
  logDate: string;
  summary: string;
  hoursWorked: number;
  photoUrl: string | null;
  createdAt: string;
}

export interface InspectionItem {
  id: string;
  projectId: string;
  category: 'SUBSTRATE' | 'PREPARATION' | 'APPLICATION' | 'ENVIRONMENT' | 'FINAL';
  label: string;
  status: 'PENDING' | 'PASS' | 'FAIL';
  notes: string;
  inspectorName: string;
  checkedAt: string | null;
}

export interface Project {
  id: string;
  reference: string;
  name: string;
  customerId: string;
  customerName: string;
  siteAddress: string;
  substrate: string;
  surfaceM2: number;
  managerId: string;
  managerName: string;
  status: ProjectStatus;
  progressPercent: number;
  budgetMinor: number;
  actualCostMinor: number;
  revenueMinor: number;
  startDate: string;
  dueDate: string;
  coverImage: string | null;
  notes: string;
  activities: ProjectActivityLink[];
  phases?: ProjectPhase[];
  workLogs?: WorkLog[];
  inspections?: InspectionItem[];
  updatedAt: string;
}

export interface Partner {
  id: string;
  kind: 'CUSTOMER' | 'SUPPLIER';
  code: string;
  name: string;
  sector: string;
  contactName: string;
  email: string;
  phone: string;
  address: string;
  taxId: string;
  notes: string;
  totalVolumeMinor: number;
  balanceMinor: number;
  isArchived: boolean;
  createdAt: string;
}

export interface InvoiceLine {
  id: string;
  description: string;
  quantity: number; // integer or milli-units handled cleanly in math helper
  unit: string;
  unitPriceMinor: number;
  tvaRateBps: number; // basis points: 1900 = 19%, 900 = 9%, 0 = 0%
  lineHtMinor: number;
  lineTvaMinor: number;
  lineTtcMinor: number;
}

export interface Invoice {
  id: string;
  type: InvoiceType;
  number: string;
  customerId: string;
  customerName: string;
  projectId: string | null;
  projectName: string | null;
  status: InvoiceStatus;
  issueDate: string;
  dueDate: string;
  currency: string;
  totalHtMinor: number;
  totalTvaMinor: number;
  totalTtcMinor: number;
  paidMinor: number;
  notes: string;
  lines: InvoiceLine[];
  updatedAt: string;
}

export interface Payment {
  id: string;
  invoiceId: string;
  invoiceNumber: string;
  amountMinor: number;
  paymentDate: string;
  method: 'BANK_TRANSFER' | 'CHECK' | 'CASH' | 'CARD';
  accountId: string;
  reference: string;
  notes: string;
  createdBy: string;
  createdAt: string;
}

export interface Expense {
  id: string;
  reference: string;
  category: string;
  description: string;
  projectId: string | null;
  projectName: string | null;
  supplierId: string | null;
  amountHtMinor: number;
  tvaRateBps: number;
  amountTvaMinor: number;
  amountTtcMinor: number;
  expenseDate: string;
  status: 'PENDING' | 'APPROVED' | 'PAID';
  createdBy: string;
}

export interface BankAccount {
  id: string;
  name: string;
  kind: 'BANK' | 'CASH';
  iban: string;
  currency: string;
  balanceMinor: number;
}

export interface StockProduct {
  id: string;
  sku: string;
  name: string;
  category: string;
  unit: string;
  warehouse: string;
  availableQty: number;
  reservedQty: number;
  minQty: number;
  unitCostMinor: number;
  consumptionPerM2: number; // configurable per product, never hardcoded rules
  coatsDefault: number;
  supplierId: string | null;
  supplierName: string | null;
  warehouseBalances?: Array<{ warehouse: string; availableQty: number; reservedQty: number }>;
}

export interface StockMovement {
  id: string;
  productId: string;
  productName: string;
  kind: 'IN' | 'OUT' | 'RESERVE' | 'ADJUST';
  warehouse?: string | null;
  quantity: number;
  projectId: string | null;
  projectName: string | null;
  reason: string;
  createdBy: string;
  createdAt: string;
}

export interface PurchaseOrder {
  id: string;
  number: string;
  supplierId: string;
  supplierName: string;
  projectId: string | null;
  projectName: string | null;
  status: 'REQUESTED' | 'ORDERED' | 'RECEIVED' | 'CANCELLED';
  totalHtMinor: number;
  totalTvaMinor: number;
  totalTtcMinor: number;
  orderDate: string;
  expectedDate: string;
  itemsSummary: string;
  items?: Array<{ productId: string; productName: string; quantity: number; unitCostMinor: number }>;
}

export interface TaskItem {
  id: string;
  title: string;
  description: string;
  projectId: string | null;
  projectName: string | null;
  assigneeId: string;
  assigneeName: string;
  priority: PriorityLevel;
  status: TaskStatus;
  dueDate: string;
  blockerReason: string | null;
  commentsCount: number;
  updatedAt: string;
  syncState?: SyncState;
}

export interface TaskComment {
  id: string;
  taskId: string;
  authorName: string;
  body: string;
  createdAt: string;
}

export interface CalendarEvent {
  id: string;
  title: string;
  description: string;
  startAt: string;
  endAt: string;
  location: string;
  projectId: string | null;
  projectName: string | null;
  participants: string;
  reminderMinutes: number;
  createdBy: string;
  syncState?: SyncState;
}

export interface Employee {
  id: string;
  employeeCode: string;
  fullName: string;
  roleTitle: string;
  department: string;
  contractType: 'CDI' | 'CDD' | 'MISSION';
  contractEndDate?: string | null;
  phone: string;
  email: string;
  hireDate: string;
  status: 'ACTIVE' | 'ON_LEAVE' | 'INACTIVE';
  skills: string;
  assignedProject: string | null;
  attendanceRate: number;
  baseSalaryMinor?: number;
  hourlyRateMinor?: number;
  version?: number;
  updatedAt?: string;
  clientRecordId?: string | null;
  syncState?: SyncState;
}

export interface LeaveRequest {
  id: string;
  employeeId: string;
  employeeName: string;
  leaveType: 'ANNUAL' | 'SICK' | 'UNPAID';
  startDate: string;
  endDate: string;
  status: 'PENDING' | 'APPROVED' | 'REJECTED';
  reason: string;
}

export interface Asset {
  id: string;
  code: string;
  name: string;
  kind: 'VEHICLE' | 'EQUIPMENT';
  category: string;
  registrationNumber?: string;
  conditionState: 'EXCELLENT' | 'GOOD' | 'MAINTENANCE' | 'OUT_OF_SERVICE';
  assignedTo: string;
  usageHoursOrKm: number;
  usageUnit: string;
  nextMaintenanceDate: string;
  technicalInspectionDate?: string | null;
  insuranceExpiry: string | null;
  totalCostMinor: number;
  notes: string;
}

export interface MaintenanceRecord {
  id: string;
  assetId: string;
  assetName: string;
  serviceDate: string;
  kind: 'PREVENTIVE' | 'REPAIR' | 'INSPECTION';
  description: string;
  costMinor: number;
  provider: string;
}

export interface DocumentRecord {
  id: string;
  title: string;
  category: 'CONTRACT' | 'TECHNICAL_SHEET' | 'SITE_PHOTO' | 'INVOICE_PDF' | 'HR_RESTRICTED' | 'SAFETY' | 'OTHER';
  fileName: string;
  mimeType: string;
  sizeBytes: number;
  linkedType: 'PROJECT' | 'CUSTOMER' | 'ASSET' | 'INVOICE' | 'EMPLOYEE' | 'CONTRACT' | 'GENERAL';
  linkedId: string | null;
  linkedLabel: string | null;
  version: number;
  uploadedBy: string;
  accessLevel: 'COMPANY' | 'MANAGEMENT' | 'RESTRICTED_HR';
  isArchived: boolean;
  isTrashed: boolean;
  previewUrl: string | null;
  expiresAt?: string | null;
  description?: string;
  tags?: string;
  hasBinary?: boolean;
  createdAt: string;
  updatedAt?: string;
}

export interface DocumentVersion {
  id: string;
  documentId: string;
  version: number;
  fileName: string;
  mimeType: string;
  sizeBytes: number;
  uploadedBy: string;
  changeNote: string;
  createdAt: string;
}

export type ContractKind =
  | 'CLIENT_CONTRACT'
  | 'SUPPLIER_CONTRACT'
  | 'INSURANCE'
  | 'MAINTENANCE_AGREEMENT'
  | 'LEASE'
  | 'SUBCONTRACT'
  | 'OTHER';

export type ContractStatus = 'DRAFT' | 'ACTIVE' | 'EXPIRED' | 'TERMINATED' | 'RENEWED';

export interface Contract {
  id: string;
  reference: string;
  title: string;
  kind: ContractKind;
  partnerId: string | null;
  partnerName: string | null;
  projectId: string | null;
  projectName: string | null;
  status: ContractStatus;
  startDate: string;
  endDate: string;
  renewalNoticeDays: number;
  autoRenew: boolean;
  valueMinor: number;
  notes: string;
  documentCount?: number;
  updatedAt: string;
}

export interface ApprovalItem {
  id: string;
  reference: string;
  kind: 'PURCHASE_ORDER' | 'EXPENSE' | 'QUOTE' | 'LEAVE' | 'PROJECT_CHANGE';
  title: string;
  context: string;
  amountMinor: number;
  requestedBy: string;
  status: ApprovalStatus;
  decisionBy: string | null;
  decisionReason: string | null;
  decisionAt: string | null;
  linkedType: string;
  linkedId: string | null;
  createdAt: string;
}

export type NotificationCategory = 'URGENT' | 'DEADLINE' | 'STOCK' | 'FINANCE' | 'HR' | 'GENERAL';

export type NotificationRuleKey =
  | 'ASSET_MAINTENANCE'
  | 'ASSET_INSPECTION'
  | 'ASSET_INSURANCE'
  | 'CONTRACT_EXPIRY'
  | 'EMPLOYEE_CONTRACT_EXPIRY'
  | 'DOCUMENT_EXPIRY'
  | 'STOCK_LOW'
  | 'STOCK_OUT'
  | 'INVOICE_DUE'
  | 'TASK_OVERDUE'
  | 'PROJECT_DEADLINE'
  | 'CALENDAR_EVENT'
  | 'LEAVE_REQUEST_PENDING';

export interface NotificationItem {
  id: string;
  dedupeKey: string;
  title: string;
  summary: string;
  priority: PriorityLevel;
  category?: NotificationCategory;
  ruleKey?: string | null;
  eventKey?: string | null;
  intervalDays?: number | null;
  dueDate?: string | null;
  isRead: boolean;
  isArchived: boolean;
  snoozedUntil?: string | null;
  completedAt?: string | null;
  sensitive: boolean;
  linkedModule: ModuleResource;
  linkedId: string | null;
  createdAt: string;
}

export interface NotificationRule {
  ruleKey: NotificationRuleKey;
  label: string;
  description: string;
  category?: NotificationCategory;
  daysAhead: number;
  intervalsDays?: number[];
  overdueEnabled?: boolean;
  priority: PriorityLevel;
  enabled: boolean;
  repeatIntervalHours: number;
  lastRunAt: string | null;
}

export interface UserNotificationPreferences {
  desktopEnabled: boolean;
  mobileEnabled: boolean;
  soundEnabled?: boolean;
  repeatOverdueEnabled?: boolean;
  minPriority: PriorityLevel;
  quietHoursEnabled: boolean;
  quietStartHour: number;
  quietEndHour: number;
  categories: Record<NotificationCategory, boolean>;
  updatedAt?: string;
}

export interface NotificationDeliveryLog {
  id: string;
  notificationId: string;
  notificationTitle?: string;
  userId: string;
  channel: 'IN_APP' | 'WINDOWS_DESKTOP' | 'ANDROID_PUSH';
  status: 'DELIVERED' | 'SKIPPED' | 'PERMISSION_DENIED' | 'ERROR';
  detail: string;
  attemptedAt: string;
}

export interface MonitorRunSummary {
  id: string;
  triggerSource: 'boot' | 'interval' | 'manual' | 'catchup';
  startedAt: string;
  finishedAt: string;
  scannedCount: number;
  insertedCount: number;
  skippedDuplicates: number;
  errorCount: number;
  errorMessage: string | null;
  gapMinutes: number | null;
}

export interface DashboardWidgetConfig {
  id: 'kpis' | 'projects_chart' | 'cashflow_chart' | 'deadlines' | 'unpaid_invoices' | 'tasks' | 'audit';
  visible: boolean;
}

export interface UserPreferences {
  dashboardWidgets: DashboardWidgetConfig[];
  theme?: 'dark' | 'light';
  language?: LanguageCode;
}

export interface NoteItem {
  id: string;
  title: string;
  body: string;
  visibility: 'PRIVATE' | 'SHARED';
  linkedType: 'PROJECT' | 'TASK' | 'CUSTOMER' | 'ASSET' | 'NONE';
  linkedId: string | null;
  linkedLabel: string | null;
  imageUrl: string | null;
  authorId: string;
  authorName: string;
  updatedAt: string;
  syncState?: SyncState;
}

export interface AuditEvent {
  id: string;
  actorName: string;
  actorRole: string;
  action: string;
  entityType: string;
  entityId: string;
  summary: string;
  createdAt: string;
}

export type OutboxEntityType =
  | 'TASK_STATUS'
  | 'TASK_CREATE'
  | 'NOTE_CREATE'
  | 'CALENDAR_EVENT_CREATE'
  | 'TASK_COMMENT'
  | 'EMPLOYEE_CREATE'
  | 'EMPLOYEE_UPDATE'
  | 'PROJECT_CREATE'
  | 'DOCUMENT_UPLOAD';

export interface OutboxOperation {
  idempotencyKey: string;
  entityType: OutboxEntityType;
  method: 'POST' | 'PATCH' | 'PUT';
  endpoint: string;
  payload: Record<string, unknown>;
  label: string;
  state: SyncState;
  attempts: number;
  errorMessage: string | null;
  createdAt: string;
  deviceId?: string;
  actorId?: string;
  actorName?: string;
  clientRecordId?: string;
  expectedVersion?: number;
  baseSnapshot?: Record<string, unknown>;
  nextRetryAt?: string | null;
  conflictId?: string | null;
}

export interface SyncConflictRecord {
  id: string;
  entityType: string;
  entityId: string;
  recordLabel: string;
  deviceId: string | null;
  idempotencyKey: string | null;
  baseSnapshot: Record<string, unknown> | null;
  localSnapshot: Record<string, unknown>;
  serverSnapshot: Record<string, unknown>;
  conflictingFields: string[];
  status: 'OPEN' | 'RESOLVED_LOCAL' | 'RESOLVED_SERVER' | 'RESOLVED_MERGED';
  resolutionNote: string | null;
  resolvedBy: string | null;
  createdAt: string;
  resolvedAt: string | null;
}

export interface PendingPhotoItem {
  id: string;
  clientDocumentId: string;
  title: string;
  fileName: string;
  mimeType: string;
  sizeBytes: number;
  originalSizeBytes: number;
  contentBase64: string;
  linkedType: 'PROJECT' | 'CUSTOMER' | 'ASSET' | 'INVOICE' | 'EMPLOYEE' | 'CONTRACT' | 'GENERAL';
  linkedId: string | null;
  linkedLabel: string | null;
  category: DocumentRecord['category'];
  accessLevel: DocumentRecord['accessLevel'];
  expiresAt: string | null;
  description: string;
  tags: string;
  state: SyncState;
  attempts: number;
  errorMessage: string | null;
  createdAt: string;
}

export interface BackupEntry {
  fileName: string;
  sizeBytes: number;
  createdAt: string;
  sha256: string;
}

