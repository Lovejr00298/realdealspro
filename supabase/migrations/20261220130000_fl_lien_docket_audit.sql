-- Lien & docket audit fields for Florida clerk-list surplus records.
alter table public.fl_surplus_records
  add column if not exists open_liens_reported numeric(14,2),
  add column if not exists claim_status_reported text,
  add column if not exists liens jsonb not null default '[]'::jsonb,
  add column if not exists docket jsonb not null default '[]'::jsonb,
  add column if not exists override_encumbered boolean not null default false,
  add column if not exists audited_at timestamptz;

alter table public.fl_surplus_records
  add constraint fl_surplus_liens_array check (jsonb_typeof(liens) = 'array' and jsonb_array_length(liens) <= 200),
  add constraint fl_surplus_docket_array check (jsonb_typeof(docket) = 'array' and jsonb_array_length(docket) <= 50);
