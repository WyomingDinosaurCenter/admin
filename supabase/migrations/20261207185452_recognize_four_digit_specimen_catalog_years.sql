create or replace function public.catalog_specimen_type_order(public.occurrences)
returns integer
language sql
immutable
security invoker
set search_path = ''
as $$
  select case
    when ($1)."catalogNumber" ~* '-F([0-9]{2}|[0-9]{4})-[0-9]+$' then 1
    when ($1)."catalogNumber" ~* '-T([0-9]{2}|[0-9]{4})-[0-9]+$' then 2
    when ($1)."catalogNumber" ~* '-MS([0-9]{2}|[0-9]{4})-[0-9]+$' then 3
    when ($1)."catalogNumber" ~* '-[0-9]{4}-Block-[0-9]+$' then 4
    else 0
  end;
$$;

revoke execute on function public.catalog_specimen_type_order(public.occurrences) from public, anon;
grant execute on function public.catalog_specimen_type_order(public.occurrences) to authenticated;
notify pgrst, 'reload schema';
