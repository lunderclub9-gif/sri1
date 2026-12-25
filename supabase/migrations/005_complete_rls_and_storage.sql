-- REVÊTEMENT v1.2 — Complete RLS Policies & Private Storage Hardening (Migration 005)
-- Enforces strict tenant isolation and RBAC directly at the PostgreSQL layer.
-- Fully idempotent: safe to re-run after reviewing or repairing permissions.

-- Harden SECURITY DEFINER helpers from 002 with an explicit search_path
CREATE OR REPLACE FUNCTION public.current_company_id()
RETURNS uuid LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT company_id FROM public.profiles WHERE id = auth.uid() AND is_active = true
$$;

CREATE OR REPLACE FUNCTION public.current_role()
RETURNS text LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT role FROM public.profiles WHERE id = auth.uid() AND is_active = true
$$;

-- Enable RLS on all tables added in migration 004 + sync_operations
ALTER TABLE public.project_phases ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.work_logs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.inspections ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.bank_accounts ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.expenses ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.stock_products ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.stock_movements ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.purchase_orders ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.task_comments ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.calendar_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.employees ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.leave_requests ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.assets ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.maintenance_records ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.contracts ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.documents ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.document_versions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.notifications ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.notification_rules ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.user_preferences ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.backup_records ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.sync_operations ENABLE ROW LEVEL SECURITY;

-- Base tenant tables missing policies in 002
DROP POLICY IF EXISTS "companies_read_own" ON public.companies;
CREATE POLICY "companies_read_own" ON public.companies
  FOR SELECT USING (id = public.current_company_id());

DROP POLICY IF EXISTS "companies_admin_update" ON public.companies;
CREATE POLICY "companies_admin_update" ON public.companies
  FOR UPDATE USING (id = public.current_company_id() AND public.current_role() IN ('OWNER','ADMIN'))
  WITH CHECK (id = public.current_company_id() AND public.current_role() IN ('OWNER','ADMIN'));

DROP POLICY IF EXISTS "profiles_read_tenant" ON public.profiles;
CREATE POLICY "profiles_read_tenant" ON public.profiles
  FOR SELECT USING (company_id = public.current_company_id());

DROP POLICY IF EXISTS "profiles_admin_manage" ON public.profiles;
CREATE POLICY "profiles_admin_manage" ON public.profiles
  FOR ALL USING (company_id = public.current_company_id() AND public.current_role() IN ('OWNER','ADMIN'))
  WITH CHECK (company_id = public.current_company_id() AND public.current_role() IN ('OWNER','ADMIN'));

DROP POLICY IF EXISTS "activities_tenant_read" ON public.activities;
CREATE POLICY "activities_tenant_read" ON public.activities
  FOR SELECT USING (company_id = public.current_company_id());

DROP POLICY IF EXISTS "activities_admin_write" ON public.activities;
CREATE POLICY "activities_admin_write" ON public.activities
  FOR ALL USING (company_id = public.current_company_id() AND public.current_role() IN ('OWNER','ADMIN','MANAGER'))
  WITH CHECK (company_id = public.current_company_id() AND public.current_role() IN ('OWNER','ADMIN','MANAGER'));

DROP POLICY IF EXISTS "partners_tenant_read" ON public.partners;
CREATE POLICY "partners_tenant_read" ON public.partners
  FOR SELECT USING (company_id = public.current_company_id());

DROP POLICY IF EXISTS "partners_write_ops" ON public.partners;
CREATE POLICY "partners_write_ops" ON public.partners
  FOR ALL USING (company_id = public.current_company_id() AND public.current_role() IN ('OWNER','ADMIN','MANAGER','ACCOUNTANT'))
  WITH CHECK (company_id = public.current_company_id() AND public.current_role() IN ('OWNER','ADMIN','MANAGER','ACCOUNTANT'));

DROP POLICY IF EXISTS "project_activities_read" ON public.project_activities;
CREATE POLICY "project_activities_read" ON public.project_activities
  FOR SELECT USING (EXISTS (SELECT 1 FROM public.projects p WHERE p.id = project_id AND p.company_id = public.current_company_id()));

DROP POLICY IF EXISTS "project_activities_write" ON public.project_activities;
CREATE POLICY "project_activities_write" ON public.project_activities
  FOR ALL USING (
    EXISTS (SELECT 1 FROM public.projects p WHERE p.id = project_id AND p.company_id = public.current_company_id())
    AND public.current_role() IN ('OWNER','ADMIN','MANAGER')
  )
  WITH CHECK (
    EXISTS (SELECT 1 FROM public.projects p WHERE p.id = project_id AND p.company_id = public.current_company_id())
    AND public.current_role() IN ('OWNER','ADMIN','MANAGER')
  );

DROP POLICY IF EXISTS "invoice_lines_finance" ON public.invoice_lines;
CREATE POLICY "invoice_lines_finance" ON public.invoice_lines
  FOR ALL USING (
    EXISTS (
      SELECT 1 FROM public.invoices i
      WHERE i.id = invoice_id AND i.company_id = public.current_company_id()
    ) AND public.current_role() IN ('OWNER','ADMIN','MANAGER','ACCOUNTANT')
  )
  WITH CHECK (
    EXISTS (
      SELECT 1 FROM public.invoices i
      WHERE i.id = invoice_id AND i.company_id = public.current_company_id()
    ) AND public.current_role() IN ('OWNER','ADMIN','MANAGER','ACCOUNTANT')
  );

DROP POLICY IF EXISTS "payments_finance" ON public.payments;
CREATE POLICY "payments_finance" ON public.payments
  FOR ALL USING (company_id = public.current_company_id() AND public.current_role() IN ('OWNER','ADMIN','MANAGER','ACCOUNTANT'))
  WITH CHECK (company_id = public.current_company_id() AND public.current_role() IN ('OWNER','ADMIN','MANAGER','ACCOUNTANT'));

-- Project execution
DROP POLICY IF EXISTS "project_phases_read" ON public.project_phases;
CREATE POLICY "project_phases_read" ON public.project_phases FOR SELECT USING (company_id = public.current_company_id());
DROP POLICY IF EXISTS "project_phases_write" ON public.project_phases;
CREATE POLICY "project_phases_write" ON public.project_phases FOR ALL
  USING (company_id = public.current_company_id() AND public.current_role() IN ('OWNER','ADMIN','MANAGER','SUPERVISOR'))
  WITH CHECK (company_id = public.current_company_id() AND public.current_role() IN ('OWNER','ADMIN','MANAGER','SUPERVISOR'));

DROP POLICY IF EXISTS "work_logs_read" ON public.work_logs;
CREATE POLICY "work_logs_read" ON public.work_logs FOR SELECT USING (company_id = public.current_company_id());
DROP POLICY IF EXISTS "work_logs_insert" ON public.work_logs;
CREATE POLICY "work_logs_insert" ON public.work_logs FOR INSERT WITH CHECK (company_id = public.current_company_id());

DROP POLICY IF EXISTS "inspections_read" ON public.inspections;
CREATE POLICY "inspections_read" ON public.inspections FOR SELECT USING (company_id = public.current_company_id());
DROP POLICY IF EXISTS "inspections_write" ON public.inspections;
CREATE POLICY "inspections_write" ON public.inspections FOR ALL
  USING (company_id = public.current_company_id() AND public.current_role() IN ('OWNER','ADMIN','MANAGER','SUPERVISOR'))
  WITH CHECK (company_id = public.current_company_id() AND public.current_role() IN ('OWNER','ADMIN','MANAGER','SUPERVISOR'));

-- Finance extensions (strictly hidden from EMPLOYEE / SUPERVISOR)
DROP POLICY IF EXISTS "bank_accounts_finance" ON public.bank_accounts;
CREATE POLICY "bank_accounts_finance" ON public.bank_accounts FOR ALL
  USING (company_id = public.current_company_id() AND public.current_role() IN ('OWNER','ADMIN','ACCOUNTANT'))
  WITH CHECK (company_id = public.current_company_id() AND public.current_role() IN ('OWNER','ADMIN','ACCOUNTANT'));

DROP POLICY IF EXISTS "expenses_finance" ON public.expenses;
CREATE POLICY "expenses_finance" ON public.expenses FOR ALL
  USING (company_id = public.current_company_id() AND public.current_role() IN ('OWNER','ADMIN','MANAGER','ACCOUNTANT'))
  WITH CHECK (company_id = public.current_company_id() AND public.current_role() IN ('OWNER','ADMIN','MANAGER','ACCOUNTANT'));

-- Stock & procurement
DROP POLICY IF EXISTS "stock_products_read" ON public.stock_products;
CREATE POLICY "stock_products_read" ON public.stock_products FOR SELECT USING (company_id = public.current_company_id());
DROP POLICY IF EXISTS "stock_products_write" ON public.stock_products;
CREATE POLICY "stock_products_write" ON public.stock_products FOR ALL
  USING (company_id = public.current_company_id() AND public.current_role() IN ('OWNER','ADMIN','MANAGER','SUPERVISOR'))
  WITH CHECK (company_id = public.current_company_id() AND public.current_role() IN ('OWNER','ADMIN','MANAGER','SUPERVISOR'));

DROP POLICY IF EXISTS "stock_movements_read" ON public.stock_movements;
CREATE POLICY "stock_movements_read" ON public.stock_movements FOR SELECT USING (company_id = public.current_company_id());
DROP POLICY IF EXISTS "stock_movements_insert" ON public.stock_movements;
CREATE POLICY "stock_movements_insert" ON public.stock_movements FOR INSERT WITH CHECK (company_id = public.current_company_id());

DROP POLICY IF EXISTS "po_read_write" ON public.purchase_orders;
CREATE POLICY "po_read_write" ON public.purchase_orders FOR ALL
  USING (company_id = public.current_company_id() AND public.current_role() IN ('OWNER','ADMIN','MANAGER','ACCOUNTANT'))
  WITH CHECK (company_id = public.current_company_id() AND public.current_role() IN ('OWNER','ADMIN','MANAGER','ACCOUNTANT'));

-- Tasks, comments, calendar
DROP POLICY IF EXISTS "tasks_read" ON public.tasks;
CREATE POLICY "tasks_read" ON public.tasks FOR SELECT USING (company_id = public.current_company_id());
DROP POLICY IF EXISTS "tasks_write" ON public.tasks;
CREATE POLICY "tasks_write" ON public.tasks FOR ALL
  USING (
    company_id = public.current_company_id()
    AND (public.current_role() IN ('OWNER','ADMIN','MANAGER','SUPERVISOR') OR assignee_id = auth.uid())
  )
  WITH CHECK (
    company_id = public.current_company_id()
    AND (public.current_role() IN ('OWNER','ADMIN','MANAGER','SUPERVISOR') OR assignee_id = auth.uid())
  );

DROP POLICY IF EXISTS "task_comments_rw" ON public.task_comments;
CREATE POLICY "task_comments_rw" ON public.task_comments FOR ALL
  USING (company_id = public.current_company_id())
  WITH CHECK (company_id = public.current_company_id());

DROP POLICY IF EXISTS "calendar_events_rw" ON public.calendar_events;
CREATE POLICY "calendar_events_rw" ON public.calendar_events FOR ALL
  USING (company_id = public.current_company_id())
  WITH CHECK (company_id = public.current_company_id());

-- Notes: keep SELECT strictly on 002's "notes_visibility" (private notes remain author-only)
DROP POLICY IF EXISTS "notes_write_own" ON public.notes;
DROP POLICY IF EXISTS "notes_insert_own" ON public.notes;
DROP POLICY IF EXISTS "notes_update_own" ON public.notes;
DROP POLICY IF EXISTS "notes_delete_own_or_admin" ON public.notes;
CREATE POLICY "notes_insert_own" ON public.notes FOR INSERT
  WITH CHECK (company_id = public.current_company_id() AND author_id = auth.uid());
CREATE POLICY "notes_update_own" ON public.notes FOR UPDATE
  USING (company_id = public.current_company_id() AND author_id = auth.uid())
  WITH CHECK (company_id = public.current_company_id() AND author_id = auth.uid());
CREATE POLICY "notes_delete_own_or_admin" ON public.notes FOR DELETE
  USING (company_id = public.current_company_id() AND (author_id = auth.uid() OR public.current_role() IN ('OWNER','ADMIN')));

-- HR (restricted from EMPLOYEE)
DROP POLICY IF EXISTS "employees_hr_access" ON public.employees;
CREATE POLICY "employees_hr_access" ON public.employees FOR ALL
  USING (company_id = public.current_company_id() AND public.current_role() IN ('OWNER','ADMIN','MANAGER','ACCOUNTANT'))
  WITH CHECK (company_id = public.current_company_id() AND public.current_role() IN ('OWNER','ADMIN','MANAGER'));

DROP POLICY IF EXISTS "leaves_hr_access" ON public.leave_requests;
CREATE POLICY "leaves_hr_access" ON public.leave_requests FOR ALL
  USING (company_id = public.current_company_id() AND public.current_role() IN ('OWNER','ADMIN','MANAGER','SUPERVISOR'))
  WITH CHECK (company_id = public.current_company_id() AND public.current_role() IN ('OWNER','ADMIN','MANAGER','SUPERVISOR'));

-- Assets & Maintenance
DROP POLICY IF EXISTS "assets_read" ON public.assets;
CREATE POLICY "assets_read" ON public.assets FOR SELECT USING (company_id = public.current_company_id());
DROP POLICY IF EXISTS "assets_write" ON public.assets;
CREATE POLICY "assets_write" ON public.assets FOR ALL
  USING (company_id = public.current_company_id() AND public.current_role() IN ('OWNER','ADMIN','MANAGER','SUPERVISOR'))
  WITH CHECK (company_id = public.current_company_id() AND public.current_role() IN ('OWNER','ADMIN','MANAGER','SUPERVISOR'));

DROP POLICY IF EXISTS "maintenance_read" ON public.maintenance_records;
CREATE POLICY "maintenance_read" ON public.maintenance_records FOR SELECT USING (company_id = public.current_company_id());
DROP POLICY IF EXISTS "maintenance_write" ON public.maintenance_records;
CREATE POLICY "maintenance_write" ON public.maintenance_records FOR ALL
  USING (company_id = public.current_company_id() AND public.current_role() IN ('OWNER','ADMIN','MANAGER','SUPERVISOR'))
  WITH CHECK (company_id = public.current_company_id() AND public.current_role() IN ('OWNER','ADMIN','MANAGER','SUPERVISOR'));

-- Contracts
DROP POLICY IF EXISTS "contracts_read" ON public.contracts;
CREATE POLICY "contracts_read" ON public.contracts FOR SELECT
  USING (company_id = public.current_company_id() AND public.current_role() IN ('OWNER','ADMIN','MANAGER','ACCOUNTANT'));
DROP POLICY IF EXISTS "contracts_write" ON public.contracts;
CREATE POLICY "contracts_write" ON public.contracts FOR ALL
  USING (company_id = public.current_company_id() AND public.current_role() IN ('OWNER','ADMIN','MANAGER'))
  WITH CHECK (company_id = public.current_company_id() AND public.current_role() IN ('OWNER','ADMIN','MANAGER'));

-- Documents with confidentiality tiers (RESTRICTED_HR strictly limited to OWNER/ADMIN/MANAGER)
DROP POLICY IF EXISTS "documents_read_scoped" ON public.documents;
CREATE POLICY "documents_read_scoped" ON public.documents FOR SELECT USING (
  company_id = public.current_company_id()
  AND (
    access_level = 'COMPANY'
    OR (access_level = 'MANAGEMENT' AND public.current_role() <> 'EMPLOYEE')
    OR (access_level = 'RESTRICTED_HR' AND public.current_role() IN ('OWNER','ADMIN','MANAGER'))
  )
);
DROP POLICY IF EXISTS "documents_write_scoped" ON public.documents;
CREATE POLICY "documents_write_scoped" ON public.documents FOR ALL
  USING (
    company_id = public.current_company_id()
    AND (access_level <> 'RESTRICTED_HR' OR public.current_role() IN ('OWNER','ADMIN','MANAGER'))
    AND public.current_role() IN ('OWNER','ADMIN','MANAGER','SUPERVISOR','ACCOUNTANT')
  )
  WITH CHECK (
    company_id = public.current_company_id()
    AND (access_level <> 'RESTRICTED_HR' OR public.current_role() IN ('OWNER','ADMIN','MANAGER'))
    AND public.current_role() IN ('OWNER','ADMIN','MANAGER','SUPERVISOR','ACCOUNTANT')
  );

DROP POLICY IF EXISTS "document_versions_read" ON public.document_versions;
CREATE POLICY "document_versions_read" ON public.document_versions FOR SELECT USING (
  company_id = public.current_company_id()
  AND EXISTS (
    SELECT 1 FROM public.documents d
    WHERE d.id = document_id
      AND d.company_id = public.current_company_id()
      AND (
        d.access_level = 'COMPANY'
        OR (d.access_level = 'MANAGEMENT' AND public.current_role() <> 'EMPLOYEE')
        OR (d.access_level = 'RESTRICTED_HR' AND public.current_role() IN ('OWNER','ADMIN','MANAGER'))
      )
  )
);

-- Notifications & rules
DROP POLICY IF EXISTS "notifications_read_role" ON public.notifications;
CREATE POLICY "notifications_read_role" ON public.notifications FOR SELECT USING (
  company_id = public.current_company_id()
  AND (recipient_role = 'ALL' OR recipient_role = public.current_role() OR public.current_role() IN ('OWNER','ADMIN'))
);
DROP POLICY IF EXISTS "notifications_update_role" ON public.notifications;
CREATE POLICY "notifications_update_role" ON public.notifications FOR UPDATE
  USING (
    company_id = public.current_company_id()
    AND (recipient_role = 'ALL' OR recipient_role = public.current_role() OR public.current_role() IN ('OWNER','ADMIN'))
  )
  WITH CHECK (
    company_id = public.current_company_id()
    AND (recipient_role = 'ALL' OR recipient_role = public.current_role() OR public.current_role() IN ('OWNER','ADMIN'))
  );
DROP POLICY IF EXISTS "notifications_delete_archived_admin" ON public.notifications;
CREATE POLICY "notifications_delete_archived_admin" ON public.notifications FOR DELETE USING (
  company_id = public.current_company_id()
  AND is_archived = true
  AND public.current_role() IN ('OWNER','ADMIN','MANAGER')
);
DROP POLICY IF EXISTS "notification_rules_read" ON public.notification_rules;
CREATE POLICY "notification_rules_read" ON public.notification_rules FOR SELECT USING (company_id = public.current_company_id());
DROP POLICY IF EXISTS "notification_rules_manage" ON public.notification_rules;
CREATE POLICY "notification_rules_manage" ON public.notification_rules FOR ALL
  USING (company_id = public.current_company_id() AND public.current_role() IN ('OWNER','ADMIN'))
  WITH CHECK (company_id = public.current_company_id() AND public.current_role() IN ('OWNER','ADMIN'));

-- User preferences, sync operations, and backups
DROP POLICY IF EXISTS "user_prefs_own" ON public.user_preferences;
CREATE POLICY "user_prefs_own" ON public.user_preferences FOR ALL
  USING (user_id = auth.uid()) WITH CHECK (user_id = auth.uid());

DROP POLICY IF EXISTS "sync_ops_own" ON public.sync_operations;
CREATE POLICY "sync_ops_own" ON public.sync_operations FOR ALL
  USING (user_id = auth.uid()) WITH CHECK (user_id = auth.uid());

DROP POLICY IF EXISTS "backups_admin_only" ON public.backup_records;
CREATE POLICY "backups_admin_only" ON public.backup_records FOR ALL
  USING (company_id = public.current_company_id() AND public.current_role() IN ('OWNER','ADMIN'))
  WITH CHECK (company_id = public.current_company_id() AND public.current_role() IN ('OWNER','ADMIN'));

-- Audit append-only policy
DROP POLICY IF EXISTS "audit_insert_auth" ON public.audit_events;
CREATE POLICY "audit_insert_auth" ON public.audit_events
  FOR INSERT WITH CHECK (company_id = public.current_company_id());

-- Harden private storage bucket policies (replace overly broad 003 policy)
-- Storage path format: <company_id>/<access_level>/<document_id>/<filename>
DROP POLICY IF EXISTS "docs_authenticated_read" ON storage.objects;
DROP POLICY IF EXISTS "docs_tenant_read" ON storage.objects;
DROP POLICY IF EXISTS "docs_tenant_write" ON storage.objects;
DROP POLICY IF EXISTS "docs_tenant_update" ON storage.objects;
DROP POLICY IF EXISTS "docs_tenant_delete" ON storage.objects;

CREATE POLICY "docs_tenant_read" ON storage.objects FOR SELECT USING (
  bucket_id = 'revetement-documents'
  AND (storage.foldername(name))[1] = public.current_company_id()::text
  AND (
    (storage.foldername(name))[2] = 'COMPANY'
    OR ((storage.foldername(name))[2] = 'MANAGEMENT' AND public.current_role() <> 'EMPLOYEE')
    OR ((storage.foldername(name))[2] = 'RESTRICTED_HR' AND public.current_role() IN ('OWNER','ADMIN','MANAGER'))
  )
);

CREATE POLICY "docs_tenant_write" ON storage.objects FOR INSERT WITH CHECK (
  bucket_id = 'revetement-documents'
  AND (storage.foldername(name))[1] = public.current_company_id()::text
  AND public.current_role() IN ('OWNER','ADMIN','MANAGER','SUPERVISOR','ACCOUNTANT')
  AND (
    (storage.foldername(name))[2] <> 'RESTRICTED_HR'
    OR public.current_role() IN ('OWNER','ADMIN','MANAGER')
  )
);

CREATE POLICY "docs_tenant_update" ON storage.objects FOR UPDATE
  USING (
    bucket_id = 'revetement-documents'
    AND (storage.foldername(name))[1] = public.current_company_id()::text
    AND public.current_role() IN ('OWNER','ADMIN','MANAGER','SUPERVISOR','ACCOUNTANT')
    AND (
      (storage.foldername(name))[2] <> 'RESTRICTED_HR'
      OR public.current_role() IN ('OWNER','ADMIN','MANAGER')
    )
  )
  WITH CHECK (
    bucket_id = 'revetement-documents'
    AND (storage.foldername(name))[1] = public.current_company_id()::text
    AND public.current_role() IN ('OWNER','ADMIN','MANAGER','SUPERVISOR','ACCOUNTANT')
    AND (
      (storage.foldername(name))[2] <> 'RESTRICTED_HR'
      OR public.current_role() IN ('OWNER','ADMIN','MANAGER')
    )
  );

CREATE POLICY "docs_tenant_delete" ON storage.objects FOR DELETE USING (
  bucket_id = 'revetement-documents'
  AND (storage.foldername(name))[1] = public.current_company_id()::text
  AND public.current_role() IN ('OWNER','ADMIN','MANAGER')
);
