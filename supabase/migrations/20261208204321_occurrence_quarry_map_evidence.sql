alter table public.occurrences
  add column if not exists quarry_map_evidence jsonb;
