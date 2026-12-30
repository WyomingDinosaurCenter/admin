-- my_role() resolves profiles through the caller's search path.
alter function public.save_specimen_loan(uuid,integer,jsonb,jsonb,timestamptz,text) set search_path=pg_catalog,public,pg_temp;
