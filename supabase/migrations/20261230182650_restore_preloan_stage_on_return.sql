alter table public.specimen_loans add column previous_stage text;

create function private.capture_previous_loan_stage()
returns trigger language plpgsql security invoker set search_path=pg_catalog,public,pg_temp as $$
begin
  if tg_op='INSERT' then
    select nullif(coalesce(o.collection_code,'FIELD'),'ON_LOAN') into new.previous_stage
      from public.occurrences o where o.id=new.occurrence_id;
  else
    if new.occurrence_id is distinct from old.occurrence_id then
      raise exception 'Cannot move a loan to a different specimen';
    end if;
    new.previous_stage := old.previous_stage;
  end if;
  return new;
end $$;
revoke all on function private.capture_previous_loan_stage() from public,anon,authenticated;
create trigger capture_previous_loan_stage before insert or update on public.specimen_loans
for each row execute function private.capture_previous_loan_stage();

-- Run after any simultaneous edits to shared specimen fields have passed permission checks.
create or replace function private.mark_new_specimen_on_loan()
returns trigger language plpgsql security definer set search_path=pg_catalog,public,pg_temp as $$
begin
  if auth.uid() is null or not exists (
    select 1 from public.profiles where id=auth.uid() and role in ('admin','researcher')
  ) then raise exception 'Loans access required'; end if;
  if nullif(trim(new.details->>'returned'),'') is not null then
    if tg_op='UPDATE' and nullif(trim(old.details->>'returned'),'') is null
       and new.previous_stage is not null then
      update public.occurrences set collection_code=new.previous_stage
        where id=new.occurrence_id and collection_code='ON_LOAN';
    end if;
  elsif tg_op='INSERT' then
    update public.occurrences set collection_code='ON_LOAN'
      where id=new.occurrence_id and collection_code is distinct from 'ON_LOAN';
  end if;
  return null;
end $$;
create constraint trigger restore_returned_specimen_stage
after update on public.specimen_loans deferrable initially deferred
for each row when (nullif(trim(old.details->>'returned'),'') is null and nullif(trim(new.details->>'returned'),'') is not null)
execute function private.mark_new_specimen_on_loan();
notify pgrst,'reload schema';
