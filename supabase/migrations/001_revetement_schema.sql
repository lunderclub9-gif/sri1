-- REVÊTEMENT v1.1 — PostgreSQL / Supabase Core Schema Migration
-- Compatible with Supabase Cloud AND self-hosted Supabase Local (Docker).
-- Monetary amounts are stored strictly in BIGINT minor units (centimes) — never FLOAT.

CREATE EXTENSION IF NOT EXISTS "pgcrypto";

CREATE TABLE public.companies (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_name text NOT NULL,
  legal_form text NOT NULL DEFAULT 'SARL',
  tax_id text NOT NULL DEFAULT '',
  address text NOT NULL DEFAULT '',
  phone text NOT NULL DEFAULT '',
  email text NOT NULL DEFAULT '',
  currency text NOT NULL DEFAULT 'DZD',
  default_tva_bps integer NOT NULL DEFAULT 1900 CHECK (default_tva_bps BETWEEN 0 AND 10000),
  default_language text NOT NULL DEFAULT 'fr',
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE public.profiles (
  id uuid PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  company_id uuid NOT NULL REFERENCES public.companies(id),
  email text NOT NULL,
  full_name text NOT NULL,
  role text NOT NULL CHECK (role IN ('OWNER','ADMIN','MANAGER','SUPERVISOR','ACCOUNTANT','EMPLOYEE')),
  title text NOT NULL DEFAULT '',
  phone text NOT NULL DEFAULT '',
  is_active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE public.devices (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id uuid NOT NULL REFERENCES public.companies(id),
  user_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  device_name text NOT NULL,
  platform text NOT NULL CHECK (platform IN ('WINDOWS_ERP','ANDROID_COMPANION','WEB')),
  push_token text,
  revoked_at timestamptz,
  last_active_at timestamptz NOT NULL DEFAULT now(),
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE public.activities (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id uuid NOT NULL REFERENCES public.companies(id),
  activity_key text NOT NULL,
  display_name text NOT NULL,
  description text NOT NULL DEFAULT '',
  color_hex text NOT NULL DEFAULT '#38BDF8',
  is_active boolean NOT NULL DEFAULT true,
  is_archived boolean NOT NULL DEFAULT false,
  sort_order integer NOT NULL DEFAULT 10,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (company_id, activity_key)
);

CREATE TABLE public.partners (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id uuid NOT NULL REFERENCES public.companies(id),
  kind text NOT NULL CHECK (kind IN ('CUSTOMER','SUPPLIER')),
  code text NOT NULL,
  name text NOT NULL,
  sector text NOT NULL DEFAULT '',
  contact_name text NOT NULL DEFAULT '',
  email text NOT NULL DEFAULT '',
  phone text NOT NULL DEFAULT '',
  address text NOT NULL DEFAULT '',
  tax_id text NOT NULL DEFAULT '',
  notes text NOT NULL DEFAULT '',
  is_archived boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (company_id, code)
);

CREATE TABLE public.projects (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id uuid NOT NULL REFERENCES public.companies(id),
  reference text NOT NULL,
  name text NOT NULL,
  customer_id uuid NOT NULL REFERENCES public.partners(id),
  site_address text NOT NULL,
  substrate text NOT NULL DEFAULT 'Béton',
  surface_m2 numeric(12,2) NOT NULL DEFAULT 0,
  manager_id uuid NOT NULL REFERENCES public.profiles(id),
  status text NOT NULL CHECK (status IN ('DRAFT','QUOTED','APPROVED','PLANNED','IN_PROGRESS','QUALITY_CHECK','COMPLETED','ARCHIVED')),
  progress_percent integer NOT NULL DEFAULT 0 CHECK (progress_percent BETWEEN 0 AND 100),
  budget_minor bigint NOT NULL DEFAULT 0,
  actual_cost_minor bigint NOT NULL DEFAULT 0,
  revenue_minor bigint NOT NULL DEFAULT 0,
  start_date date NOT NULL,
  due_date date NOT NULL,
  notes text NOT NULL DEFAULT '',
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (company_id, reference)
);

CREATE TABLE public.project_activities (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  project_id uuid NOT NULL REFERENCES public.projects(id) ON DELETE CASCADE,
  activity_id uuid NOT NULL REFERENCES public.activities(id),
  sequence_order integer NOT NULL,
  allocation_percent numeric(5,2) NOT NULL CHECK (allocation_percent BETWEEN 0 AND 100),
  surface_m2 numeric(12,2) NOT NULL DEFAULT 0,
  estimated_cost_minor bigint NOT NULL DEFAULT 0,
  actual_cost_minor bigint NOT NULL DEFAULT 0,
  status text NOT NULL DEFAULT 'PENDING'
);

CREATE TABLE public.invoices (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id uuid NOT NULL REFERENCES public.companies(id),
  type text NOT NULL CHECK (type IN ('QUOTE','INVOICE')),
  number text NOT NULL,
  customer_id uuid NOT NULL REFERENCES public.partners(id),
  project_id uuid REFERENCES public.projects(id) ON DELETE SET NULL,
  status text NOT NULL,
  issue_date date NOT NULL,
  due_date date NOT NULL,
  currency text NOT NULL DEFAULT 'DZD',
  total_ht_minor bigint NOT NULL DEFAULT 0,
  total_tva_minor bigint NOT NULL DEFAULT 0,
  total_ttc_minor bigint NOT NULL DEFAULT 0,
  paid_minor bigint NOT NULL DEFAULT 0,
  notes text NOT NULL DEFAULT '',
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (company_id, number)
);

CREATE TABLE public.invoice_lines (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  invoice_id uuid NOT NULL REFERENCES public.invoices(id) ON DELETE CASCADE,
  description text NOT NULL,
  quantity numeric(12,3) NOT NULL CHECK (quantity > 0),
  unit text NOT NULL DEFAULT 'm²',
  unit_price_minor bigint NOT NULL CHECK (unit_price_minor >= 0),
  tva_rate_bps integer NOT NULL CHECK (tva_rate_bps BETWEEN 0 AND 10000),
  line_ht_minor bigint NOT NULL,
  line_tva_minor bigint NOT NULL,
  line_ttc_minor bigint NOT NULL
);

CREATE TABLE public.payments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id uuid NOT NULL REFERENCES public.companies(id),
  invoice_id uuid NOT NULL REFERENCES public.invoices(id) ON DELETE CASCADE,
  amount_minor bigint NOT NULL CHECK (amount_minor > 0),
  payment_date date NOT NULL,
  method text NOT NULL,
  reference text NOT NULL DEFAULT '',
  created_by uuid NOT NULL REFERENCES public.profiles(id),
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE public.approvals (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id uuid NOT NULL REFERENCES public.companies(id),
  reference text NOT NULL,
  kind text NOT NULL,
  title text NOT NULL,
  context text NOT NULL DEFAULT '',
  amount_minor bigint NOT NULL DEFAULT 0,
  requested_by uuid NOT NULL REFERENCES public.profiles(id),
  status text NOT NULL DEFAULT 'PENDING' CHECK (status IN ('PENDING','APPROVED','REJECTED','MORE_INFO')),
  decision_by uuid REFERENCES public.profiles(id),
  decision_reason text,
  decision_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE public.tasks (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id uuid NOT NULL REFERENCES public.companies(id),
  project_id uuid REFERENCES public.projects(id) ON DELETE SET NULL,
  assignee_id uuid NOT NULL REFERENCES public.profiles(id),
  title text NOT NULL,
  description text NOT NULL DEFAULT '',
  priority text NOT NULL DEFAULT 'MEDIUM',
  status text NOT NULL DEFAULT 'TODO' CHECK (status IN ('TODO','IN_PROGRESS','BLOCKED','DONE')),
  due_date date NOT NULL,
  blocker_reason text,
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE public.notes (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id uuid NOT NULL REFERENCES public.companies(id),
  author_id uuid NOT NULL REFERENCES public.profiles(id),
  title text NOT NULL,
  body text NOT NULL,
  visibility text NOT NULL CHECK (visibility IN ('PRIVATE','SHARED')),
  linked_type text NOT NULL DEFAULT 'NONE',
  linked_id uuid,
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE public.sync_operations (
  idempotency_key text PRIMARY KEY,
  user_id uuid NOT NULL REFERENCES public.profiles(id),
  endpoint text NOT NULL,
  status_code integer NOT NULL,
  response_json jsonb NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE public.audit_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id uuid NOT NULL REFERENCES public.companies(id),
  actor_id uuid REFERENCES public.profiles(id),
  action text NOT NULL,
  entity_type text NOT NULL,
  entity_id text NOT NULL,
  summary text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
