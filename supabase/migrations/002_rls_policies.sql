-- REVÊTEMENT v1.1 — Row Level Security Policies (Spec Section 6)
-- All tenant isolation and RBAC checks are enforced at the database layer.

ALTER TABLE public.companies ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.profiles ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.devices ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.activities ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.partners ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.projects ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.project_activities ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.invoices ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.invoice_lines ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.payments ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.approvals ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.tasks ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.notes ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.audit_events ENABLE ROW LEVEL SECURITY;

CREATE OR REPLACE FUNCTION public.current_company_id()
RETURNS uuid LANGUAGE sql STABLE SECURITY DEFINER AS $$
  SELECT company_id FROM public.profiles WHERE id = auth.uid() AND is_active = true
$$;

CREATE OR REPLACE FUNCTION public.current_role()
RETURNS text LANGUAGE sql STABLE SECURITY DEFINER AS $$
  SELECT role FROM public.profiles WHERE id = auth.uid() AND is_active = true
$$;

-- Company scoped read for projects & activities
CREATE POLICY "projects_tenant_read" ON public.projects
  FOR SELECT USING (company_id = public.current_company_id());

CREATE POLICY "projects_write_managers" ON public.projects
  FOR ALL USING (
    company_id = public.current_company_id()
    AND public.current_role() IN ('OWNER','ADMIN','MANAGER')
  );

-- Finance strictly restricted away from EMPLOYEE / SUPERVISOR
CREATE POLICY "invoices_finance_read" ON public.invoices
  FOR SELECT USING (
    company_id = public.current_company_id()
    AND public.current_role() IN ('OWNER','ADMIN','MANAGER','ACCOUNTANT')
  );

CREATE POLICY "invoices_finance_write" ON public.invoices
  FOR ALL USING (
    company_id = public.current_company_id()
    AND public.current_role() IN ('OWNER','ADMIN','MANAGER','ACCOUNTANT')
  );

-- Notes: private visible only to author; shared visible to company
CREATE POLICY "notes_visibility" ON public.notes
  FOR SELECT USING (
    company_id = public.current_company_id()
    AND (visibility = 'SHARED' OR author_id = auth.uid())
  );

-- Approvals: only authorized roles can approve/reject
CREATE POLICY "approvals_read" ON public.approvals
  FOR SELECT USING (
    company_id = public.current_company_id()
    AND public.current_role() IN ('OWNER','ADMIN','MANAGER','SUPERVISOR','ACCOUNTANT')
  );

CREATE POLICY "approvals_decide" ON public.approvals
  FOR UPDATE USING (
    company_id = public.current_company_id()
    AND public.current_role() IN ('OWNER','ADMIN','MANAGER','ACCOUNTANT')
  );

-- Devices: users see & revoke their own; OWNER/ADMIN manage all
CREATE POLICY "devices_own_or_admin" ON public.devices
  FOR ALL USING (
    company_id = public.current_company_id()
    AND (user_id = auth.uid() OR public.current_role() IN ('OWNER','ADMIN'))
  );

-- Audit log: append-only for authenticated backend, read restricted to OWNER/ADMIN
CREATE POLICY "audit_admin_read" ON public.audit_events
  FOR SELECT USING (
    company_id = public.current_company_id()
    AND public.current_role() IN ('OWNER','ADMIN')
  );
