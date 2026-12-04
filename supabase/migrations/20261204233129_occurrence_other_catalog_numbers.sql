alter table public.occurrences
  add column if not exists other_catalog_numbers text;
