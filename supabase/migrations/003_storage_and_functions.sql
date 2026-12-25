-- REVÊTEMENT v1.1 — Storage Buckets & Transactional Functions

INSERT INTO storage.buckets (id, name, public)
VALUES ('revetement-documents', 'revetement-documents', false)
ON CONFLICT (id) DO NOTHING;

-- Private bucket: authenticated access only via signed URLs after RBAC validation
CREATE POLICY "docs_authenticated_read" ON storage.objects
  FOR SELECT USING (
    bucket_id = 'revetement-documents'
    AND auth.role() = 'authenticated'
  );

-- Exact integer minor-unit half-up rounding helper matching src/domain/finance.ts
CREATE OR REPLACE FUNCTION public.round_half_up(num bigint, den bigint)
RETURNS bigint LANGUAGE plpgsql IMMUTABLE AS $$
BEGIN
  IF den = 0 THEN RAISE EXCEPTION 'Division par zéro'; END IF;
  RETURN (CASE WHEN num < 0 THEN -1 ELSE 1 END) * ((abs(num) * 2 + abs(den)) / (abs(den) * 2));
END;
$$;
