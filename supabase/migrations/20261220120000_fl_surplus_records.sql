-- Florida clerk tax-deed surplus imports (Fla. Stat. § 197.582). One row per account per (state, county, certificate_number).
create table if not exists public.fl_surplus_records (
    id bigint generated always as identity primary key,
    owner_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
    state text not null default 'FL' check (state = 'FL'),
    county text not null check (length(county) between 2 and 40),
    certificate_number text not null check (length(certificate_number) between 1 and 80),
    parcel_number text,
    previous_owner text,
    legal_address text,
    mailing_address text,
    legal_description text,
    surplus_balance numeric(14, 2),
    auction_date date,
    escheat_deadline date,
    escheat_estimated boolean not null default false,
    entity_type text check (entity_type in ('INDIVIDUAL', 'TRUST', 'ESTATE', 'LLC_CORP', 'MULTI_HEIR')),
    probate_cases text[] not null default '{}',
    book_pages jsonb not null default '[]'::jsonb check (jsonb_typeof(book_pages) = 'array'),
    has_offsite_mailing boolean not null default false,
    skip_trace_lock boolean not null default true,
    skip_traced boolean not null default false,
    contacts jsonb,
    alt_route jsonb,
    sheets_sent_at timestamptz,
    source_file text,
    imported_at timestamptz not null default now(),
    updated_at timestamptz not null default now(),
    unique (owner_id, state, county, certificate_number)
);

create or replace function public.fl_surplus_touch()
returns trigger language plpgsql set search_path = '' as $$
begin
    new.updated_at := now();
    new.owner_id := old.owner_id;
    -- A completed skip trace is never undone by a later list re-import.
    new.skip_traced := old.skip_traced or new.skip_traced;
    new.contacts := coalesce(new.contacts, old.contacts);
    return new;
end;
$$;
create trigger fl_surplus_records_touch before update on public.fl_surplus_records
    for each row execute function public.fl_surplus_touch();

alter table public.fl_surplus_records enable row level security;
revoke all on public.fl_surplus_records from public, anon, authenticated;
grant select, insert, update, delete on public.fl_surplus_records to authenticated;
grant usage on sequence public.fl_surplus_records_id_seq to authenticated;

create policy fl_surplus_select_own on public.fl_surplus_records for select to authenticated using ((select auth.uid()) = owner_id);
create policy fl_surplus_insert_own on public.fl_surplus_records for insert to authenticated with check ((select auth.uid()) = owner_id);
create policy fl_surplus_update_own on public.fl_surplus_records for update to authenticated using ((select auth.uid()) = owner_id) with check ((select auth.uid()) = owner_id);
create policy fl_surplus_delete_own on public.fl_surplus_records for delete to authenticated using ((select auth.uid()) = owner_id);

create index if not exists fl_surplus_records_owner_county on public.fl_surplus_records (owner_id, county, escheat_deadline);
