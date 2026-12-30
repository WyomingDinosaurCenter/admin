create schema if not exists private;
create function private.mark_new_specimen_on_loan()
returns trigger language plpgsql security definer set search_path = pg_catalog, public, pg_temp as $$
begin
  if auth.uid() is null or not exists (
    select 1 from public.profiles where id=auth.uid() and role in ('admin','researcher')
  ) then raise exception 'Loans access required'; end if;
  update public.occurrences set collection_code='ON_LOAN'
    where id=new.occurrence_id and collection_code is distinct from 'ON_LOAN';
  return null;
end $$;
revoke all on function private.mark_new_specimen_on_loan() from public, anon, authenticated;
-- Let the save function check the original specimen timestamp before changing the stage.
create constraint trigger mark_new_specimen_on_loan
after insert on public.specimen_loans deferrable initially deferred
for each row execute function private.mark_new_specimen_on_loan();
