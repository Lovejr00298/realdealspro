-- Partner plan: free access after accepting the partner agreement; the app owner earns a share of each fee the partner collects.
create table public.partner_agreements (
    id bigint generated always as identity primary key,
    user_id uuid not null references auth.users(id) on delete cascade,
    version text not null,
    full_name text not null check (length(full_name) between 2 and 200),
    share_pct numeric not null,
    ip text,
    user_agent text,
    accepted_at timestamptz not null default now()
);
create index partner_agreements_user on public.partner_agreements (user_id, accepted_at desc);
alter table public.partner_agreements enable row level security;
revoke all on public.partner_agreements from public, anon, authenticated;
grant select on public.partner_agreements to authenticated;
create policy partner_agreements_select on public.partner_agreements
    for select to authenticated using ((select auth.uid()) = user_id);

create table public.partner_fees (
    id bigint generated always as identity primary key,
    user_id uuid not null references auth.users(id) on delete cascade,
    case_key text not null check (length(case_key) <= 300),
    county text,
    owner_name text,
    fee_collected numeric not null check (fee_collected >= 0),
    share_pct numeric not null,
    amount_due numeric not null check (amount_due >= 0),
    status text not null default 'due' check (status in ('due', 'invoiced', 'paid', 'waived')),
    stripe_invoice_id text,
    created_at timestamptz not null default now(),
    unique (user_id, case_key)
);
alter table public.partner_fees enable row level security;
revoke all on public.partner_fees from public, anon, authenticated;
grant select on public.partner_fees to authenticated;
create policy partner_fees_select on public.partner_fees
    for select to authenticated using ((select auth.uid()) = user_id);
