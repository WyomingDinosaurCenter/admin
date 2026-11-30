BEGIN;
CREATE TABLE public.occurrence_financials (
 occurrence_id uuid PRIMARY KEY REFERENCES public.occurrences(id) ON DELETE CASCADE,
 appraisal_usd numeric(14,2) CHECK (appraisal_usd >= 0 AND appraisal_usd <> 'NaN'::numeric),
 valuation_usd numeric(14,2) CHECK (valuation_usd >= 0 AND valuation_usd <> 'NaN'::numeric),
 notes text
);
ALTER TABLE public.occurrence_financials ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.occurrence_financials FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.occurrence_financials TO authenticated;
GRANT ALL ON public.occurrence_financials TO service_role;
CREATE POLICY admin_only ON public.occurrence_financials FOR ALL TO authenticated
 USING (public.my_role() = 'admin'::public.user_role)
 WITH CHECK (public.my_role() = 'admin'::public.user_role);
NOTIFY pgrst, 'reload schema';
COMMIT;
