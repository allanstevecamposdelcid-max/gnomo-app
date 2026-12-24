-- Nueva tabla aislada; no modificar ni registrar ventas/inventario.
-- Aplicar primero en un proyecto de prueba, luego en producción tras aprobación.
BEGIN;
CREATE TABLE IF NOT EXISTS public.packing_checks (
  sale_id uuid PRIMARY KEY REFERENCES public.sales(id) ON DELETE CASCADE,
  fingerprint text NOT NULL,
  version uuid NOT NULL DEFAULT gen_random_uuid(),
  counts jsonb NOT NULL DEFAULT '{}'::jsonb CHECK (jsonb_typeof(counts)='object'),
  packed_at timestamptz,
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid
);
ALTER TABLE public.packing_checks ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.packing_checks FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE ON public.packing_checks TO service_role;
COMMIT;
