-- REVÊTEMENT v1.2 — Complete ERP PostgreSQL / Supabase Schema (Additive Migration 004)
-- Adds all missing ERP tables matching SQLite schema, using BIGINT minor units (centimes) for money.
-- Preserves compatibility with migrations 001–003.

-- 1. Additional columns on existing tables
ALTER TABLE public.companies
  ADD COLUMN IF NOT EXISTS offline_note_drafts boolean NOT NULL DEFAULT true,
  ADD COLUMN IF NOT EXISTS auto_backup_enabled boolean NOT NULL DEFAULT true,
  ADD COLUMN IF NOT EXISTS auto_backup_interval_hours integer NOT NULL DEFAULT 24 CHECK (auto_backup_interval_hours BETWEEN 1 AND 168);

ALTER TABLE public.profiles
  ADD COLUMN IF NOT EXISTS avatar_initials text NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS last_login_at timestamptz,
  ADD COLUMN IF NOT EXISTS legacy_id text;

ALTER TABLE public.projects
  ADD COLUMN IF NOT EXISTS cover_image text,
  ADD COLUMN IF NOT EXISTS legacy_id text;

ALTER TABLE public.partners
  ADD COLUMN IF NOT EXISTS legacy_id text;

ALTER TABLE public.activities
  ADD COLUMN IF NOT EXISTS icon_tag text NOT NULL DEFAULT 'Layers',
  ADD COLUMN IF NOT EXISTS legacy_id text;

-- 2. Project execution tables
CREATE TABLE IF NOT EXISTS public.project_phases (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id uuid NOT NULL REFERENCES public.companies(id),
  project_id uuid NOT NULL REFERENCES public.projects(id) ON DELETE CASCADE,
  activity_id uuid REFERENCES public.activities(id) ON DELETE SET NULL,
  title text NOT NULL,
  sequence_order integer NOT NULL DEFAULT 1,
  start_date date,
  end_date date,
  progress_percent integer NOT NULL DEFAULT 0 CHECK (progress_percent BETWEEN 0 AND 100),
  status text NOT NULL DEFAULT 'TODO' CHECK (status IN ('TODO','IN_PROGRESS','DONE')),
  legacy_id text,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.work_logs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id uuid NOT NULL REFERENCES public.companies(id),
  project_id uuid NOT NULL REFERENCES public.projects(id) ON DELETE CASCADE,
  author_name text NOT NULL,
  log_date date NOT NULL,
  summary text NOT NULL,
  hours_worked numeric(6,2) NOT NULL DEFAULT 0 CHECK (hours_worked >= 0),
  photo_url text,
  legacy_id text,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.inspections (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id uuid NOT NULL REFERENCES public.companies(id),
  project_id uuid NOT NULL REFERENCES public.projects(id) ON DELETE CASCADE,
  category text NOT NULL,
  label text NOT NULL,
  status text NOT NULL DEFAULT 'PENDING' CHECK (status IN ('PENDING','PASS','FAIL')),
  notes text NOT NULL DEFAULT '',
  inspector_name text NOT NULL DEFAULT '',
  checked_at date,
  legacy_id text
);

-- 3. Finance extensions
CREATE TABLE IF NOT EXISTS public.bank_accounts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id uuid NOT NULL REFERENCES public.companies(id),
  name text NOT NULL,
  kind text NOT NULL CHECK (kind IN ('BANK','CASH')),
  iban text NOT NULL DEFAULT '',
  currency text NOT NULL DEFAULT 'DZD',
  balance_minor bigint NOT NULL DEFAULT 0,
  legacy_id text,
  created_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.payments
  ADD COLUMN IF NOT EXISTS account_id uuid REFERENCES public.bank_accounts(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS notes text NOT NULL DEFAULT '';

CREATE TABLE IF NOT EXISTS public.expenses (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id uuid NOT NULL REFERENCES public.companies(id),
  reference text NOT NULL,
  category text NOT NULL,
  description text NOT NULL,
  project_id uuid REFERENCES public.projects(id) ON DELETE SET NULL,
  supplier_id uuid REFERENCES public.partners(id) ON DELETE SET NULL,
  amount_ht_minor bigint NOT NULL CHECK (amount_ht_minor >= 0),
  tva_rate_bps integer NOT NULL DEFAULT 1900 CHECK (tva_rate_bps BETWEEN 0 AND 10000),
  amount_tva_minor bigint NOT NULL CHECK (amount_tva_minor >= 0),
  amount_ttc_minor bigint NOT NULL CHECK (amount_ttc_minor >= 0),
  expense_date date NOT NULL,
  status text NOT NULL DEFAULT 'PENDING' CHECK (status IN ('PENDING','APPROVED','REJECTED','PAID')),
  created_by text NOT NULL,
  legacy_id text,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (company_id, reference)
);

-- 4. Stock & Procurement
CREATE TABLE IF NOT EXISTS public.stock_products (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id uuid NOT NULL REFERENCES public.companies(id),
  sku text NOT NULL,
  name text NOT NULL,
  category text NOT NULL,
  unit text NOT NULL,
  warehouse text NOT NULL,
  available_qty numeric(14,3) NOT NULL DEFAULT 0,
  reserved_qty numeric(14,3) NOT NULL DEFAULT 0,
  min_qty numeric(14,3) NOT NULL DEFAULT 0,
  unit_cost_minor bigint NOT NULL DEFAULT 0 CHECK (unit_cost_minor >= 0),
  consumption_per_m2 numeric(10,4) NOT NULL DEFAULT 0,
  coats_default integer NOT NULL DEFAULT 1 CHECK (coats_default >= 1),
  supplier_id uuid REFERENCES public.partners(id) ON DELETE SET NULL,
  legacy_id text,
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (company_id, sku)
);

CREATE TABLE IF NOT EXISTS public.stock_movements (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id uuid NOT NULL REFERENCES public.companies(id),
  product_id uuid NOT NULL REFERENCES public.stock_products(id) ON DELETE CASCADE,
  kind text NOT NULL CHECK (kind IN ('IN','OUT','RESERVE','ADJUST')),
  quantity numeric(14,3) NOT NULL CHECK (quantity > 0),
  project_id uuid REFERENCES public.projects(id) ON DELETE SET NULL,
  reason text NOT NULL,
  created_by text NOT NULL,
  legacy_id text,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.purchase_orders (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id uuid NOT NULL REFERENCES public.companies(id),
  number text NOT NULL,
  supplier_id uuid NOT NULL REFERENCES public.partners(id),
  project_id uuid REFERENCES public.projects(id) ON DELETE SET NULL,
  status text NOT NULL DEFAULT 'REQUESTED' CHECK (status IN ('REQUESTED','ORDERED','RECEIVED','CANCELLED')),
  total_ht_minor bigint NOT NULL DEFAULT 0,
  total_tva_minor bigint NOT NULL DEFAULT 0,
  total_ttc_minor bigint NOT NULL DEFAULT 0,
  order_date date NOT NULL,
  expected_date date NOT NULL,
  items_summary text NOT NULL,
  items_json jsonb NOT NULL DEFAULT '[]'::jsonb,
  legacy_id text,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (company_id, number)
);

-- 5. Planning & Calendar
CREATE TABLE IF NOT EXISTS public.task_comments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id uuid NOT NULL REFERENCES public.companies(id),
  task_id uuid NOT NULL REFERENCES public.tasks(id) ON DELETE CASCADE,
  author_name text NOT NULL,
  body text NOT NULL,
  legacy_id text,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.calendar_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id uuid NOT NULL REFERENCES public.companies(id),
  title text NOT NULL,
  description text NOT NULL DEFAULT '',
  start_at timestamptz NOT NULL,
  end_at timestamptz NOT NULL,
  location text NOT NULL DEFAULT '',
  project_id uuid REFERENCES public.projects(id) ON DELETE SET NULL,
  participants text NOT NULL DEFAULT '',
  reminder_minutes integer NOT NULL DEFAULT 30 CHECK (reminder_minutes BETWEEN 0 AND 1440),
  created_by text NOT NULL,
  legacy_id text,
  created_at timestamptz NOT NULL DEFAULT now()
);

-- 6. Human Resources
CREATE TABLE IF NOT EXISTS public.employees (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id uuid NOT NULL REFERENCES public.companies(id),
  employee_code text NOT NULL,
  full_name text NOT NULL,
  role_title text NOT NULL,
  department text NOT NULL,
  contract_type text NOT NULL,
  contract_end_date date,
  phone text NOT NULL DEFAULT '',
  email text NOT NULL DEFAULT '',
  hire_date date NOT NULL,
  status text NOT NULL DEFAULT 'ACTIVE' CHECK (status IN ('ACTIVE','ON_LEAVE','INACTIVE')),
  skills text NOT NULL DEFAULT '',
  assigned_project text,
  attendance_rate integer NOT NULL DEFAULT 96 CHECK (attendance_rate BETWEEN 0 AND 100),
  legacy_id text,
  UNIQUE (company_id, employee_code)
);

CREATE TABLE IF NOT EXISTS public.leave_requests (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id uuid NOT NULL REFERENCES public.companies(id),
  employee_id uuid NOT NULL REFERENCES public.employees(id) ON DELETE CASCADE,
  leave_type text NOT NULL,
  start_date date NOT NULL,
  end_date date NOT NULL,
  status text NOT NULL DEFAULT 'PENDING' CHECK (status IN ('PENDING','APPROVED','REJECTED')),
  reason text NOT NULL DEFAULT '',
  legacy_id text,
  created_at timestamptz NOT NULL DEFAULT now()
);

-- 7. Fleet & Equipment
CREATE TABLE IF NOT EXISTS public.assets (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id uuid NOT NULL REFERENCES public.companies(id),
  code text NOT NULL,
  name text NOT NULL,
  kind text NOT NULL CHECK (kind IN ('VEHICLE','EQUIPMENT')),
  category text NOT NULL,
  registration_number text NOT NULL DEFAULT '',
  condition_state text NOT NULL,
  assigned_to text NOT NULL DEFAULT '',
  usage_hours_or_km numeric(12,2) NOT NULL DEFAULT 0,
  usage_unit text NOT NULL,
  next_maintenance_date date NOT NULL,
  technical_inspection_date date,
  insurance_expiry date,
  total_cost_minor bigint NOT NULL DEFAULT 0,
  notes text NOT NULL DEFAULT '',
  legacy_id text,
  UNIQUE (company_id, code)
);

CREATE TABLE IF NOT EXISTS public.maintenance_records (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id uuid NOT NULL REFERENCES public.companies(id),
  asset_id uuid NOT NULL REFERENCES public.assets(id) ON DELETE CASCADE,
  service_date date NOT NULL,
  kind text NOT NULL CHECK (kind IN ('PREVENTIVE','REPAIR','INSPECTION')),
  description text NOT NULL,
  cost_minor bigint NOT NULL DEFAULT 0,
  provider text NOT NULL DEFAULT '',
  legacy_id text,
  created_at timestamptz NOT NULL DEFAULT now()
);

-- 8. Contracts
CREATE TABLE IF NOT EXISTS public.contracts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id uuid NOT NULL REFERENCES public.companies(id),
  reference text NOT NULL,
  title text NOT NULL,
  kind text NOT NULL CHECK (kind IN ('CLIENT_CONTRACT','SUPPLIER_CONTRACT','INSURANCE','MAINTENANCE_AGREEMENT','LEASE','SUBCONTRACT','OTHER')),
  partner_id uuid REFERENCES public.partners(id) ON DELETE SET NULL,
  project_id uuid REFERENCES public.projects(id) ON DELETE SET NULL,
  status text NOT NULL DEFAULT 'ACTIVE' CHECK (status IN ('DRAFT','ACTIVE','EXPIRED','TERMINATED','RENEWED')),
  start_date date NOT NULL,
  end_date date NOT NULL,
  renewal_notice_days integer NOT NULL DEFAULT 30 CHECK (renewal_notice_days BETWEEN 0 AND 365),
  auto_renew boolean NOT NULL DEFAULT false,
  value_minor bigint NOT NULL DEFAULT 0,
  notes text NOT NULL DEFAULT '',
  legacy_id text,
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (company_id, reference)
);

-- 9. Documents & Immutable Version History (stored privately in Supabase Storage)
CREATE TABLE IF NOT EXISTS public.documents (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id uuid NOT NULL REFERENCES public.companies(id),
  title text NOT NULL,
  category text NOT NULL CHECK (category IN ('CONTRACT','TECHNICAL_SHEET','SITE_PHOTO','INVOICE_PDF','HR_RESTRICTED','SAFETY','OTHER')),
  file_name text NOT NULL,
  storage_path text,
  mime_type text NOT NULL,
  size_bytes bigint NOT NULL DEFAULT 0 CHECK (size_bytes >= 0),
  linked_type text NOT NULL DEFAULT 'GENERAL',
  linked_id text,
  linked_label text,
  version integer NOT NULL DEFAULT 1,
  uploaded_by text NOT NULL,
  access_level text NOT NULL DEFAULT 'COMPANY' CHECK (access_level IN ('COMPANY','MANAGEMENT','RESTRICTED_HR')),
  is_archived boolean NOT NULL DEFAULT false,
  is_trashed boolean NOT NULL DEFAULT false,
  expires_at date,
  description text NOT NULL DEFAULT '',
  tags text NOT NULL DEFAULT '',
  legacy_id text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.document_versions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id uuid NOT NULL REFERENCES public.companies(id),
  document_id uuid NOT NULL REFERENCES public.documents(id) ON DELETE CASCADE,
  version integer NOT NULL,
  file_name text NOT NULL,
  storage_path text,
  mime_type text NOT NULL,
  size_bytes bigint NOT NULL DEFAULT 0,
  uploaded_by text NOT NULL,
  change_note text NOT NULL DEFAULT '',
  legacy_id text,
  created_at timestamptz NOT NULL DEFAULT now()
);

-- 10. Notifications, Rules, User Preferences & Backup Metadata
CREATE TABLE IF NOT EXISTS public.notifications (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id uuid NOT NULL REFERENCES public.companies(id),
  dedupe_key text NOT NULL,
  recipient_role text NOT NULL DEFAULT 'ALL',
  title text NOT NULL,
  summary text NOT NULL,
  priority text NOT NULL DEFAULT 'MEDIUM' CHECK (priority IN ('LOW','MEDIUM','HIGH','URGENT')),
  is_read boolean NOT NULL DEFAULT false,
  is_archived boolean NOT NULL DEFAULT false,
  sensitive boolean NOT NULL DEFAULT false,
  linked_module text NOT NULL,
  linked_id text,
  legacy_id text,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (company_id, dedupe_key)
);

CREATE TABLE IF NOT EXISTS public.notification_rules (
  company_id uuid NOT NULL REFERENCES public.companies(id),
  rule_key text NOT NULL,
  label text NOT NULL,
  description text NOT NULL,
  days_ahead integer NOT NULL DEFAULT 30,
  priority text NOT NULL DEFAULT 'HIGH',
  enabled boolean NOT NULL DEFAULT true,
  repeat_interval_hours integer NOT NULL DEFAULT 24,
  last_run_at timestamptz,
  PRIMARY KEY (company_id, rule_key)
);

CREATE TABLE IF NOT EXISTS public.user_preferences (
  user_id uuid PRIMARY KEY REFERENCES public.profiles(id) ON DELETE CASCADE,
  dashboard_widgets_json jsonb NOT NULL DEFAULT '[]'::jsonb,
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.backup_records (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id uuid NOT NULL REFERENCES public.companies(id),
  file_name text NOT NULL,
  size_bytes bigint NOT NULL,
  sha256 text NOT NULL,
  uploaded_file_count integer NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (company_id, file_name)
);

-- Helpful performance indexes
CREATE INDEX IF NOT EXISTS idx_projects_company_status ON public.projects(company_id, status);
CREATE INDEX IF NOT EXISTS idx_invoices_company_due ON public.invoices(company_id, due_date);
CREATE INDEX IF NOT EXISTS idx_tasks_company_status ON public.tasks(company_id, status);
CREATE INDEX IF NOT EXISTS idx_documents_company_linked ON public.documents(company_id, linked_type, linked_id) WHERE NOT is_trashed;
CREATE INDEX IF NOT EXISTS idx_contracts_company_end ON public.contracts(company_id, end_date);
CREATE INDEX IF NOT EXISTS idx_notifications_company_unread ON public.notifications(company_id, is_read) WHERE NOT is_archived;
CREATE INDEX IF NOT EXISTS idx_audit_company_created ON public.audit_events(company_id, created_at DESC);
