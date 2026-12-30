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
