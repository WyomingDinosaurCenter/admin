create table public.specimen_loans (
 occurrence_id uuid primary key references public.occurrences(id) on delete cascade,
 details jsonb not null default '{}'::jsonb check(jsonb_typeof(details)='object'),
 revision integer not null default 1
);
alter table public.specimen_loans enable row level security;
revoke all on public.specimen_loans from public, anon, authenticated;
grant select,insert,update on public.specimen_loans to authenticated;
create policy loans_access on public.specimen_loans for all to authenticated
 using ((select public.my_role()) in ('admin','researcher'))
 with check ((select public.my_role()) in ('admin','researcher'));

create function public.save_specimen_loan(specimen uuid, expected_revision integer, details_input jsonb, changes jsonb, expected_update timestamptz, storage_input text)
returns void language plpgsql security invoker set search_path='' as $$
begin
 if (select public.my_role()) is null or (select public.my_role()) not in ('admin','researcher') then raise exception 'Loans access required'; end if;
 if expected_revision=0 then
   insert into public.specimen_loans(occurrence_id,details) values(specimen,details_input);
 else
   update public.specimen_loans set details=details_input,revision=revision+1 where occurrence_id=specimen and revision=expected_revision;
   if not found then raise exception 'Loan changed. Reopen it before saving.'; end if;
 end if;
 if changes <> '{}'::jsonb then
   if changes ? 'collection_code' and changes->>'collection_code' not in ('FIELD','BACK_COLLECTIONS','PREP','PC_TEMP_STORAGE','CATALOG','ON_LOAN','UNDER_RESEARCH','EXHIBIT') then raise exception 'Unknown stage'; end if;
   update public.occurrences o set
    "catalogNumber"=coalesce(nullif(trim(changes->>'catalogNumber'),''),o."catalogNumber"),
    other_catalog_numbers=case when changes ? 'other_catalog_numbers' then changes->>'other_catalog_numbers' else o.other_catalog_numbers end,
    institution_code=coalesce(changes->>'institution_code',o.institution_code),
    location_id=case when changes ? 'location_id' then (changes->>'location_id')::uuid else o.location_id end,
    temp_storage_location=case when changes ? 'temp_storage_location' then changes->>'temp_storage_location' else o.temp_storage_location end,
    collection_code=coalesce(changes->>'collection_code',o.collection_code)
    where o.id=specimen and o.updated_at is not distinct from expected_update;
   if not found then raise exception 'Specimen changed or you lack edit permission. Reopen it or contact an admin.'; end if;
 end if;
 if nullif(trim(storage_input),'') is not null then
   insert into public.custody_events(occurrence_id,event_type,location,created_by) values(specimen,'in_storage',trim(storage_input),auth.uid());
 end if;
end $$;
revoke all on function public.save_specimen_loan(uuid,integer,jsonb,jsonb,timestamptz,text) from public,anon;
grant execute on function public.save_specimen_loan(uuid,integer,jsonb,jsonb,timestamptz,text) to authenticated;
notify pgrst,'reload schema';

-- my_role() resolves profiles through the caller's search path.
alter function public.save_specimen_loan(uuid,integer,jsonb,jsonb,timestamptz,text) set search_path=pg_catalog,public,pg_temp;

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
