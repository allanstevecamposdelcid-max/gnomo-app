-- Execute only after creating the owner's individual Supabase Auth user.
-- Replace the example UUID with that user ID; never publish actual user IDs.
BEGIN;
GRANT SELECT, INSERT, UPDATE ON public.packing_checks TO authenticated;
CREATE POLICY packing_owner_select ON public.packing_checks FOR SELECT TO authenticated
USING ((SELECT auth.uid()) = '00000000-0000-0000-0000-000000000000'::uuid);
CREATE POLICY packing_owner_insert ON public.packing_checks FOR INSERT TO authenticated
WITH CHECK ((SELECT auth.uid()) = '00000000-0000-0000-0000-000000000000'::uuid AND updated_by = (SELECT auth.uid()));
CREATE POLICY packing_owner_update ON public.packing_checks FOR UPDATE TO authenticated
USING ((SELECT auth.uid()) = '00000000-0000-0000-0000-000000000000'::uuid)
WITH CHECK ((SELECT auth.uid()) = '00000000-0000-0000-0000-000000000000'::uuid AND updated_by = (SELECT auth.uid()));
COMMIT;
