-- ProVerifyField field-inspection requests and their receiver-reported status. Additive only.
-- Rows are written only by the inspection-request and inspection-webhook functions (service role).
create table public.inspection_requests (
    id uuid primary key default gen_random_uuid(),
    user_id uuid not null references auth.users(id) on delete cascade,
    deal_ref text not null check (length(deal_ref) between 1 and 400),
    address text not null check (length(address) between 1 and 300),
    parcel_id text check (length(parcel_id) <= 80),
    county text not null check (length(county) between 1 and 80),
    owner_status text not null check (owner_status in ('owner_occupied', 'absentee', 'vacant', 'deceased_estate', 'unknown')),
    checklist text[] not null check (cardinality(checklist) between 1 and 20),
    status text not null default 'queued' check (status in ('queued', 'sent', 'scheduled', 'in_progress', 'completed', 'cancelled', 'failed')),
    external_id text check (length(external_id) <= 200),
    report_url text check (report_url ~ '^https://' and length(report_url) <= 500),
    detail text check (length(detail) <= 500),
    created_at timestamptz not null default now(),
    updated_at timestamptz not null default now()
);
-- One open inspection per property per user; a failed, cancelled or completed request may be followed by a new one.
create unique index inspection_requests_open on public.inspection_requests (user_id, deal_ref)
    where status in ('queued', 'sent', 'scheduled', 'in_progress');
create index inspection_requests_user_deal on public.inspection_requests (user_id, deal_ref, created_at desc);
alter table public.inspection_requests enable row level security;
revoke all on public.inspection_requests from public, anon, authenticated;
grant select on public.inspection_requests to authenticated;
grant select, insert, update on public.inspection_requests to service_role;
create policy inspection_requests_owner_read on public.inspection_requests
    for select to authenticated using ((select auth.uid()) = user_id);
