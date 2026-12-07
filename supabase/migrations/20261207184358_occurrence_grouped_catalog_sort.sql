create function public.catalog_natural_sort(public.occurrences)
returns text[]
language sql
immutable
security invoker
set search_path = ''
as $$
  select array_agg(
    case when part[1] ~ '^[0-9]+$' then
      '0' || lpad(length(ltrim(part[1], '0'))::text, 10, '0') || ltrim(part[1], '0')
    else '1' || part[1] end
    order by position
  )
  from regexp_matches(lower(nullif(($1)."catalogNumber", '')), '[0-9]+|[^0-9]+', 'g')
    with ordinality as tokens(part, position);
$$;

revoke execute on function public.catalog_natural_sort(public.occurrences) from public, anon;
grant execute on function public.catalog_natural_sort(public.occurrences) to authenticated;
create function public.catalog_specimen_type_order(public.occurrences)
returns integer
language sql
immutable
security invoker
set search_path = ''
as $$
  select case
    when ($1)."catalogNumber" ~* '-F[0-9]{2}-[0-9]+$' then 1
    when ($1)."catalogNumber" ~* '-T[0-9]{2}-[0-9]+$' then 2
    when ($1)."catalogNumber" ~* '-MS[0-9]{2}-[0-9]+$' then 3
    when ($1)."catalogNumber" ~* '-[0-9]{4}-Block-[0-9]+$' then 4
    else 0
  end;
$$;

revoke execute on function public.catalog_specimen_type_order(public.occurrences) from public, anon;
grant execute on function public.catalog_specimen_type_order(public.occurrences) to authenticated;
notify pgrst, 'reload schema';
