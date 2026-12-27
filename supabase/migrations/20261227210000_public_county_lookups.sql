-- Shared public-record lookup cache for multi-subscriber worker fan-out. Public county
-- data is keyed by (county, certificate_number) so one browser lookup per 7-day window
-- serves every subscriber; access is service-role only (the worker), never subscribers.
create table if not exists public.public_county_lookups (
    county text not null,
    certificate_number text not null,
    checked_at timestamptz not null,
    captcha boolean not null default false,
    extract jsonb,
    sunbiz jsonb,
    notes text,
    source_url text,
    worker_name text,
    primary key (county, certificate_number)
);
alter table public.public_county_lookups enable row level security;
-- No authenticated policies: subscribers never read the shared cache directly; results
-- reach them only through their own isolated worker-enrich staging rows.
