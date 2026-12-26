-- Official Claim Form library: private per-user PDF uploads in the claim-forms bucket
-- (<user id>/<state>/<county>/<claim_type>.pdf) plus seeded reference rows (owner_id null)
-- that tell every user where each jurisdiction's form or process lives.

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('claim-forms', 'claim-forms', false, 10485760, array['application/pdf', 'image/jpeg', 'image/png', 'image/webp'])
on conflict (id) do nothing;

create policy claim_forms_owner_insert on storage.objects for insert to authenticated
    with check (bucket_id = 'claim-forms' and (storage.foldername(name))[1] = (select auth.uid())::text);
create policy claim_forms_owner_read on storage.objects for select to authenticated
    using (bucket_id = 'claim-forms' and (storage.foldername(name))[1] = (select auth.uid())::text);
create policy claim_forms_owner_update on storage.objects for update to authenticated
    using (bucket_id = 'claim-forms' and (storage.foldername(name))[1] = (select auth.uid())::text);
create policy claim_forms_owner_delete on storage.objects for delete to authenticated
    using (bucket_id = 'claim-forms' and (storage.foldername(name))[1] = (select auth.uid())::text);

create table public.claim_form_library (
    id bigint generated always as identity primary key,
    owner_id uuid references auth.users(id) on delete cascade,
    state text not null check (state ~ '^[A-Z]{2}$'),
    county text not null,
    claim_type text not null check (claim_type in ('tax_deed', 'foreclosure', 'state_unclaimed')),
    path text,
    source_url text check (source_url is null or source_url ~ '^https://'),
    last_verified date,
    note text,
    uploaded_at timestamptz,
    created_at timestamptz not null default now()
);
create unique index claim_form_library_slot on public.claim_form_library (coalesce(owner_id, '00000000-0000-0000-0000-000000000000'::uuid), state, county, claim_type);
alter table public.claim_form_library enable row level security;
revoke all on public.claim_form_library from public, anon;
grant select, insert, update, delete on public.claim_form_library to authenticated;
create policy claim_form_library_read on public.claim_form_library for select to authenticated
    using (owner_id is null or (select auth.uid()) = owner_id);
create policy claim_form_library_insert on public.claim_form_library for insert to authenticated
    with check ((select auth.uid()) = owner_id);
create policy claim_form_library_update on public.claim_form_library for update to authenticated
    using ((select auth.uid()) = owner_id);
create policy claim_form_library_delete on public.claim_form_library for delete to authenticated
    using ((select auth.uid()) = owner_id);

insert into public.claim_form_library (owner_id, state, county, claim_type, source_url, note) values
    (null, 'FL', 'Leon', 'tax_deed', 'https://www.leonclerk.com', 'Leon County Clerk tax deed surplus — download or upload the current claim form here.'),
    (null, 'FL', 'Polk', 'tax_deed', 'https://www.polkcountyclerk.net', 'Polk County Clerk tax deed surplus — DR-513 instructions and claim paperwork.'),
    (null, 'FL', 'Orange', 'tax_deed', 'https://www.occompt.com', 'Orange does not publish a blank county-wide surplus claim form: the Comptroller''s case-specific notice packet controls. Upload the notice PDF for the case here if you save one.'),
    (null, 'GA', 'Fulton', 'tax_deed', 'https://www.fultoncountyga.gov', 'Georgia excess-funds claim under O.C.G.A. § 48-4-5 — the record owner files directly with the county.'),
    (null, 'GA', 'DeKalb', 'tax_deed', 'https://www.dekalbcountyga.gov', 'Georgia excess-funds claim under O.C.G.A. § 48-4-5 — the record owner files directly with the county.'),
    (null, 'SC', 'Greenville', 'tax_deed', 'https://www.greenvillecounty.org', 'South Carolina tax sale surplus claim form for Greenville County.'),
    (null, 'SC', 'Charleston', 'tax_deed', 'https://www.charlestoncounty.org', 'South Carolina tax sale surplus claim form for Charleston County.'),
    (null, 'SC', 'York', 'tax_deed', 'https://www.yorkcountygov.com', 'York County SC publishes a claim template — upload the current version here once saved.'),
    (null, 'AL', 'STATEWIDE', 'tax_deed', 'https://www.revenue.alabama.gov', 'Alabama statewide excess-proceeds form ADV-LD-PR (Ala. Code § 40-10-28) — used when no county-specific form is uploaded.'),
    (null, 'AL', 'Jefferson', 'tax_deed', 'https://www.jccal.org', 'Jefferson County AL excess proceeds — falls back to statewide ADV-LD-PR when no county PDF is uploaded.'),
    (null, 'AL', 'Mobile', 'tax_deed', 'https://www.mobilecountyal.gov', 'Mobile County AL excess proceeds — falls back to statewide ADV-LD-PR when no county PDF is uploaded.'),
    (null, 'NC', 'STATEWIDE', 'foreclosure', 'https://www.nccourts.gov', 'North Carolina has no blank county surplus form: surplus is claimed through an attorney-filed Superior Court special proceeding (N.C.G.S. § 45-21.32 / § 105-374).')
on conflict do nothing;
