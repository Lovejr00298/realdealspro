-- Shared read-only public claim form catalog: owner-marked blank government PDFs
-- (is_global_catalog) are readable by every authenticated subscriber; subscriber
-- uploads stay strictly inside their own per-user storage folder and library rows.
alter table public.claim_form_library add column if not exists is_global_catalog boolean not null default false;

create table if not exists public.catalog_admins (user_id uuid primary key references auth.users(id) on delete cascade);
alter table public.catalog_admins enable row level security;
create policy catalog_admins_read on public.catalog_admins for select to authenticated using (true);
insert into public.catalog_admins (user_id) values ('d50d7a04-4721-4e16-9e3f-ce3265474101') on conflict do nothing;

create or replace function public.is_catalog_admin() returns boolean language sql stable security definer set search_path = public as
$$ select exists(select 1 from public.catalog_admins where user_id = (select auth.uid())) $$;

drop policy if exists claim_form_library_read on public.claim_form_library;
create policy claim_form_library_read on public.claim_form_library for select to authenticated
    using (owner_id is null or is_global_catalog or (select auth.uid()) = owner_id);

drop policy if exists claim_form_library_insert on public.claim_form_library;
create policy claim_form_library_insert on public.claim_form_library for insert to authenticated
    with check ((select auth.uid()) = owner_id and (not is_global_catalog or public.is_catalog_admin()));

drop policy if exists claim_form_library_update on public.claim_form_library;
create policy claim_form_library_update on public.claim_form_library for update to authenticated
    using ((select auth.uid()) = owner_id)
    with check ((select auth.uid()) = owner_id and (not is_global_catalog or public.is_catalog_admin()));

-- Catalog objects physically live in the owner's folder; this policy opens read access
-- to exactly the objects referenced by a global-catalog library row, nothing else.
create policy claim_forms_catalog_read on storage.objects for select to authenticated
    using (bucket_id = 'claim-forms' and exists (select 1 from public.claim_form_library l where l.is_global_catalog and l.path = storage.objects.name));
