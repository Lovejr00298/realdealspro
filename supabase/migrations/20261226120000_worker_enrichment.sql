-- Read-only county worker enrichment. Results are staged for Review & Apply; no surplus/owner/lien case fields are written by the worker.
alter table public.fl_surplus_records
  add column if not exists worker_checked_at timestamptz,
  add column if not exists worker_status text,
  add column if not exists sunbiz jsonb;

alter table public.fl_surplus_records
  drop constraint if exists fl_surplus_worker_status_check,
  add constraint fl_surplus_worker_status_check check (worker_status is null or worker_status in ('staged', 'needs_screenshot', 'applied')),
  drop constraint if exists fl_surplus_sunbiz_object_check,
  add constraint fl_surplus_sunbiz_object_check check (sunbiz is null or jsonb_typeof(sunbiz) = 'object');

create table if not exists public.fl_worker_enrichments (
    id uuid primary key default gen_random_uuid(),
    owner_id uuid not null references auth.users(id) on delete cascade,
    fl_record_id bigint not null references public.fl_surplus_records(id) on delete cascade,
    state text not null default 'FL' check (state = 'FL'),
    county text not null check (length(county) between 2 and 40),
    certificate_number text not null check (length(certificate_number) between 1 and 80),
    status text not null check (status in ('staged', 'captcha', 'applied', 'dismissed')),
    extract jsonb not null default '{}'::jsonb check (jsonb_typeof(extract) = 'object'),
    sunbiz jsonb check (sunbiz is null or jsonb_typeof(sunbiz) = 'object'),
    captcha boolean not null default false,
    proof_path text,
    source_url text,
    notes text,
    worker_name text,
    run_id text,
    checked_at timestamptz not null default now(),
    applied_at timestamptz,
    created_at timestamptz not null default now(),
    updated_at timestamptz not null default now(),
    unique (fl_record_id)
);

create or replace function public.fl_worker_enrichments_touch()
returns trigger language plpgsql set search_path = '' as $$
begin
    new.updated_at := now();
    return new;
end;
$$;
drop trigger if exists fl_worker_enrichments_touch on public.fl_worker_enrichments;
create trigger fl_worker_enrichments_touch before update on public.fl_worker_enrichments
    for each row execute function public.fl_worker_enrichments_touch();

alter table public.fl_worker_enrichments enable row level security;
revoke all on public.fl_worker_enrichments from public, anon, authenticated;
grant select, update on public.fl_worker_enrichments to authenticated;

create policy fl_worker_enrichments_select_own on public.fl_worker_enrichments for select to authenticated using ((select auth.uid()) = owner_id);
create policy fl_worker_enrichments_update_own on public.fl_worker_enrichments for update to authenticated using ((select auth.uid()) = owner_id) with check ((select auth.uid()) = owner_id);

create index if not exists fl_worker_enrichments_owner_status on public.fl_worker_enrichments (owner_id, status, checked_at desc);
create index if not exists fl_surplus_records_worker_check on public.fl_surplus_records (owner_id, worker_checked_at);

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('county-worker-proofs', 'county-worker-proofs', false, 4194304, array['image/jpeg', 'image/png', 'image/webp'])
on conflict (id) do nothing;
create policy county_worker_proofs_owner_read on storage.objects for select to authenticated
    using (bucket_id = 'county-worker-proofs' and (storage.foldername(name))[1] = (select auth.uid())::text);
