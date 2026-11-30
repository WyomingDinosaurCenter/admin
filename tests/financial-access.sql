BEGIN;
SET LOCAL search_path = public, extensions;
SELECT set_config('request.jwt.claim.sub', '00000000-0000-4000-8000-00000000a101', true);
INSERT INTO auth.users (id, email, raw_user_meta_data)
VALUES ('00000000-0000-4000-8000-00000000a101', 'staging-smoke@example.invalid', '{"full_name":"Staging smoke test"}');
DO $$ BEGIN
  IF (SELECT role::text FROM public.profiles WHERE id='00000000-0000-4000-8000-00000000a101') <> 'intern' THEN
    RAISE EXCEPTION 'New-user profile trigger did not assign the expected role';
  END IF;
END $$;
UPDATE public.profiles SET role='admin' WHERE id=auth.uid();
INSERT INTO public.occurrences(id,"catalogNumber","eventDate","recordedBy",created_by) VALUES ('00000000-0000-4000-8000-00000000a103','FINANCIAL-TEST',current_date,'Test',auth.uid());
SET LOCAL ROLE authenticated;
INSERT INTO public.occurrence_financials VALUES ('00000000-0000-4000-8000-00000000a103',123.45,0,'Private notes');
DO $$ BEGIN
 IF (SELECT appraisal_usd FROM public.occurrence_financials WHERE occurrence_id='00000000-0000-4000-8000-00000000a103') IS DISTINCT FROM 123.45::numeric THEN RAISE EXCEPTION 'Admin read failed'; END IF;
END $$;
RESET ROLE;
DO $$ DECLARE r public.user_role; BEGIN
 FOREACH r IN ARRAY enum_range(NULL::public.user_role) LOOP
 IF r='admin' THEN CONTINUE; END IF;
 UPDATE public.profiles SET role=r WHERE id=auth.uid();
 SET LOCAL ROLE authenticated;
 IF EXISTS(SELECT 1 FROM public.occurrence_financials) THEN RAISE EXCEPTION 'Non-admin read leaked'; END IF;
 BEGIN
 INSERT INTO public.occurrence_financials VALUES ('00000000-0000-4000-8000-00000000a103',1,1,'Forbidden') ON CONFLICT(occurrence_id) DO UPDATE SET notes='Forbidden';
 RAISE EXCEPTION 'Non-admin write allowed';
 EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 RESET ROLE;
 END LOOP;
END $$;
ROLLBACK;
SELECT 'Admin read/write and all non-admin role isolation passed; fixtures rolled back' AS result;
