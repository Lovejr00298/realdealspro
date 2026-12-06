-- State statute notes, tenants (agency seats, branding), pricing tiers (consents, lookup credits), app roles.

-- 1. Restricted and fee-capped states (statute text checked 2026-12-06).
alter table public.us_states_ref drop constraint us_states_ref_scraper_status_check;
alter table public.us_states_ref add constraint us_states_ref_scraper_status_check check (scraper_status in ('ACTIVE', 'COMING_SOON', 'ATTORNEY_ONLY', 'RESTRICTED'));
alter table public.us_counties_ref drop constraint us_counties_ref_scraper_status_check;
alter table public.us_counties_ref add constraint us_counties_ref_scraper_status_check check (scraper_status in ('ACTIVE', 'COMING_SOON', 'ATTORNEY_ONLY', 'RESTRICTED'));
alter table public.us_states_ref add column statute_note text, add column fee_cap_pct numeric;
update public.us_states_ref set scraper_status = 'ATTORNEY_ONLY', fee_cap_pct = 25, statute_note =
  'Tex. Tax Code 34.04(i): a person who is not an attorney may not charge a fee to obtain excess proceeds; an attorney''s fee is capped at the lesser of 25% or $1,000. 34.04(j): an assignee may recover at most 125% of what it paid. Assignments must be taken 36+ days after deposit, pay at least 80% of the claim, and may not result from in-person or phone solicitation.' where code = 'TX';
update public.us_states_ref set scraper_status = 'ATTORNEY_ONLY', statute_note =
  'C.R.S. 38-38-111(2.5)(c): an agreement to pay compensation to recover an amount due to the borrower from the public trustee is not enforceable, and inducing someone to enter one is a class 2 misdemeanor.' where code = 'CO';
update public.us_states_ref set scraper_status = 'RESTRICTED', fee_cap_pct = 5, statute_note =
  'RCW 84.64.080(10): tax-foreclosure excess is paid to the record owner as of the certificate of delinquency; later assignments or deeds do not affect payment. RCW 63.30.790(2): locator agreements for property held by the state unclaimed-property program are unenforceable above 5%.' where code = 'WA';
update public.us_states_ref set scraper_status = 'RESTRICTED', fee_cap_pct = 10, statute_note =
  'Ind. Code 6-1.1-24-7.5: an agreement to recover money in the tax sale surplus fund is valid only if compensation is no more than 10% (unless $50 or less), it is in writing, signed by the owner, and states the amount on deposit and the owner''s share.' where code = 'IN';
update public.us_states_ref set scraper_status = 'RESTRICTED', statute_note =
  'Cal. Rev. & Tax. Code 4675: claims are due within one year after the tax collector''s deed is recorded and are paid no sooner than one year after recording. After the sale, the right may be assigned only by a dated written instrument with full disclosure of value; anyone acting for the owner must prove the owner was told the amount and of the right to claim directly at no cost.' where code = 'CA';
update public.us_states_ref set fee_cap_pct = 12, statute_note = 'Fla. Stat. 45.033(3)(d): mortgage-foreclosure surplus assignments are capped at 12%. Fla. Stat. 197.582: tax-deed surplus claims within 120 days of the clerk''s notice. Fla. Stat. 717.135: 30% cap once funds go to the state.' where code = 'FL';
update public.us_states_ref set statute_note = 'O.C.G.A. 48-4-5: notice within 30 days of the sale; unclaimed excess goes to the Department of Revenue after 5 years. Some counties (DeKalb, Chatham) refuse powers of attorney.' where code = 'GA';
update public.us_states_ref set statute_note = 'N.C.G.S. 105-374(q)(6) and 1-339.71: disputed surplus is held by the clerk until a special proceeding decides who is entitled.' where code = 'NC';
update public.us_states_ref set statute_note = 'S.C. Code 12-51-130: overage belongs to the owner of record, payable 90 days after the tax deed; escheats after 5 years.' where code = 'SC';
update public.us_counties_ref c set scraper_status = s.scraper_status from public.us_states_ref s where s.code = c.state_code;

-- 2. App roles: server-side owner checks, in addition to OUTREACH_ALLOWED_EMAILS. No client access.
create table public.app_roles (user_id uuid primary key references auth.users(id) on delete cascade, role text not null check (role in ('owner')));
alter table public.app_roles enable row level security;
revoke all on public.app_roles from public, anon, authenticated;

-- 3. Tenants: every account is its own tenant; an agency owner can add agents to theirs.
create table public.tenants (
    id uuid primary key default gen_random_uuid(),
    owner_id uuid not null unique references auth.users(id) on delete cascade,
    name text check (length(name) <= 200),
    brand jsonb not null default '{}'::jsonb check (length(brand::text) <= 600000),
    custom_domain text check (custom_domain is null or custom_domain ~ '^[a-z0-9.-]+\.[a-z]{2,}$'),
    seat_limit integer not null default 1,
    created_at timestamptz not null default now()
);
create table public.tenant_members (
    user_id uuid primary key references auth.users(id) on delete cascade,
    tenant_id uuid not null references public.tenants(id) on delete cascade,
    role text not null check (role in ('owner', 'agent')),
    created_at timestamptz not null default now()
);
insert into public.tenants (owner_id) select id from auth.users on conflict do nothing;
insert into public.tenant_members (user_id, tenant_id, role) select owner_id, id, 'owner' from public.tenants on conflict do nothing;

create function public.my_tenant() returns uuid language sql stable security definer set search_path = '' as $$
    select tenant_id from public.tenant_members where user_id = auth.uid()
$$;
revoke all on function public.my_tenant() from public;
grant execute on function public.my_tenant() to authenticated;

create function public.handle_new_user_tenant() returns trigger language plpgsql security definer set search_path = '' as $$
declare t uuid;
begin
    insert into public.tenants (owner_id) values (new.id) returning id into t;
    insert into public.tenant_members (user_id, tenant_id, role) values (new.id, t, 'owner');
    return new;
end
$$;
create trigger on_auth_user_created_tenant after insert on auth.users for each row execute function public.handle_new_user_tenant();

alter table public.tenants enable row level security;
alter table public.tenant_members enable row level security;
revoke all on public.tenants, public.tenant_members from public, anon, authenticated;
grant select on public.tenants, public.tenant_members to authenticated;
grant update (name, brand) on public.tenants to authenticated;
create policy tenants_member_read on public.tenants for select to authenticated using (id = (select public.my_tenant()));
create policy tenants_owner_update on public.tenants for update to authenticated using (owner_id = (select auth.uid())) with check (owner_id = (select auth.uid()));
create policy tenant_members_read on public.tenant_members for select to authenticated using (tenant_id = (select public.my_tenant()));

-- tenant_id on every per-user table; RLS requires the row's tenant to match the caller's.
do $$
declare t text;
begin
    foreach t in array array['workspaces', 'skip_trace_lookups'] loop
        execute format('alter table public.%I add column tenant_id uuid references public.tenants(id) on delete cascade', t);
        execute format('update public.%I x set tenant_id = m.tenant_id from public.tenant_members m where m.user_id = x.user_id', t);
        execute format('alter table public.%I alter column tenant_id set default public.my_tenant()', t);
        execute format('alter table public.%I alter column tenant_id set not null', t);
    end loop;
    foreach t in array array['signature_requests', 'signature_uploads'] loop
        execute format('alter table public.%I add column tenant_id uuid references public.tenants(id) on delete cascade', t);
        execute format('update public.%I x set tenant_id = m.tenant_id from public.tenant_members m where m.user_id = x.owner_id', t);
        execute format('alter table public.%I alter column tenant_id set not null', t);
    end loop;
end $$;
alter table public.signature_requests alter column tenant_id set default public.my_tenant();


drop policy workspaces_select_own on public.workspaces;
drop policy workspaces_insert_own on public.workspaces;
drop policy workspaces_update_own on public.workspaces;
create policy workspaces_select_own on public.workspaces for select to authenticated using ((select auth.uid()) = user_id and tenant_id = (select public.my_tenant()));
create policy workspaces_insert_own on public.workspaces for insert to authenticated with check ((select auth.uid()) = user_id and tenant_id = (select public.my_tenant()));
create policy workspaces_update_own on public.workspaces for update to authenticated using ((select auth.uid()) = user_id and tenant_id = (select public.my_tenant())) with check ((select auth.uid()) = user_id and tenant_id = (select public.my_tenant()));

drop policy skip_trace_lookups_select on public.skip_trace_lookups;
drop policy skip_trace_lookups_insert on public.skip_trace_lookups;
create policy skip_trace_lookups_select on public.skip_trace_lookups for select to authenticated using ((select auth.uid()) = user_id and tenant_id = (select public.my_tenant()));
create policy skip_trace_lookups_insert on public.skip_trace_lookups for insert to authenticated with check ((select auth.uid()) = user_id and tenant_id = (select public.my_tenant()));

drop policy signature_requests_select on public.signature_requests;
drop policy signature_requests_insert on public.signature_requests;
drop policy signature_requests_void on public.signature_requests;
drop policy signature_requests_delete on public.signature_requests;
create policy signature_requests_select on public.signature_requests for select to authenticated using ((select auth.uid()) = owner_id and tenant_id = (select public.my_tenant()));
create policy signature_requests_insert on public.signature_requests for insert to authenticated with check ((select auth.uid()) = owner_id and tenant_id = (select public.my_tenant()) and status = 'sent' and signature is null and signed_at is null);
create policy signature_requests_void on public.signature_requests for update to authenticated using ((select auth.uid()) = owner_id and tenant_id = (select public.my_tenant()) and status = 'sent') with check (status = 'void');
create policy signature_requests_delete on public.signature_requests for delete to authenticated using ((select auth.uid()) = owner_id and tenant_id = (select public.my_tenant()));

drop policy signature_uploads_own on public.signature_uploads;
drop policy signature_uploads_delete on public.signature_uploads;
create policy signature_uploads_own on public.signature_uploads for select to authenticated using ((select auth.uid()) = owner_id and tenant_id = (select public.my_tenant()));
create policy signature_uploads_delete on public.signature_uploads for delete to authenticated using ((select auth.uid()) = owner_id and tenant_id = (select public.my_tenant()));

-- 4. Pricing tiers: checkout consents, lookup credit packs, plan resolution for agency agents.
create table public.checkout_consents (
    id bigint generated always as identity primary key,
    user_id uuid not null references auth.users(id) on delete cascade,
    plan text not null,
    consent_version text not null,
    consent_text text not null,
    ip text,
    user_agent text,
    created_at timestamptz not null default now()
);
create table public.lookup_credits (
    id bigint generated always as identity primary key,
    user_id uuid not null references auth.users(id) on delete cascade,
    credits integer not null check (credits > 0),
    source text not null,
    stripe_session_id text unique,
    created_at timestamptz not null default now()
);
create table public.lookup_credit_uses (
    id bigint generated always as identity primary key,
    user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
    kind text not null check (kind in ('skip', 'property')),
    created_at timestamptz not null default now()
);
alter table public.checkout_consents enable row level security;
alter table public.lookup_credits enable row level security;
alter table public.lookup_credit_uses enable row level security;
revoke all on public.checkout_consents, public.lookup_credits, public.lookup_credit_uses from public, anon, authenticated;
grant select on public.checkout_consents, public.lookup_credits to authenticated;
grant select, insert on public.lookup_credit_uses to authenticated;
create policy consents_own on public.checkout_consents for select to authenticated using ((select auth.uid()) = user_id);
create policy credits_own on public.lookup_credits for select to authenticated using ((select auth.uid()) = user_id);
create policy credit_uses_own_read on public.lookup_credit_uses for select to authenticated using ((select auth.uid()) = user_id);
create policy credit_uses_own_insert on public.lookup_credit_uses for insert to authenticated with check ((select auth.uid()) = user_id);

create function public.my_plan() returns table (status text, plan text, shared boolean)
language sql stable security definer set search_path = '' as $$
    (select s.status, s.plan, false from public.subscriptions s where s.user_id = auth.uid() and s.status in ('active', 'trialing', 'past_due'))
    union all
    (select s.status, s.plan, true from public.tenant_members m join public.tenants t on t.id = m.tenant_id join public.subscriptions s on s.user_id = t.owner_id
      where m.user_id = auth.uid() and m.role = 'agent' and s.plan like 'agency%' and s.status in ('active', 'trialing'))
    limit 1
$$;
create function public.tenant_lookup_count(property boolean, since timestamptz) returns bigint
language sql stable security definer set search_path = '' as $$
    select count(*) from public.skip_trace_lookups l
     where l.tenant_id = public.my_tenant() and (l.query_key like 'PROPERTY|%') = property and l.created_at >= since
$$;
create function public.credit_balance() returns bigint
language sql stable security definer set search_path = '' as $$
    select coalesce((select sum(credits) from public.lookup_credits where user_id = auth.uid()), 0)
         - (select count(*) from public.lookup_credit_uses where user_id = auth.uid())
$$;
revoke all on function public.my_plan(), public.tenant_lookup_count(boolean, timestamptz), public.credit_balance() from public;
grant execute on function public.my_plan(), public.tenant_lookup_count(boolean, timestamptz), public.credit_balance() to authenticated;

-- 5. Partner agreement log: email alongside name, IP, version and UTC time.
alter table public.partner_agreements add column email text;
