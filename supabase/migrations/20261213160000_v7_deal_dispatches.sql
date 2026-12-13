-- Reviewed deal summaries sent to matched buyers and vetted partners, with provider-verified delivery status.
-- Additive only: no existing table or row is changed. Rows are written only by the deal-dispatch function (service role).
create table public.deal_dispatches (
    id uuid primary key default gen_random_uuid(),
    user_id uuid not null references auth.users(id) on delete cascade,
    recipient_kind text not null check (recipient_kind in ('buyer', 'partner')),
    recipient_name text check (length(recipient_name) <= 200),
    channel text not null check (channel in ('email', 'sms')),
    contact text not null check (length(contact) between 3 and 320),
    deal_ref text not null check (length(deal_ref) between 1 and 400),
    summary_hash text not null check (summary_hash ~ '^[0-9a-f]{64}$'),
    status text not null default 'queued' check (status in ('queued', 'provider_accepted', 'delivered', 'failed', 'blocked')),
    provider text check (provider in ('brevo', 'sendgrid', 'twilio')),
    provider_id text check (length(provider_id) <= 300),
    provider_status text check (length(provider_status) <= 200),
    detail text check (length(detail) <= 500),
    created_at timestamptz not null default now(),
    updated_at timestamptz not null default now(),
    delivered_at timestamptz,
    checked_at timestamptz
);
-- The same summary is sent to the same recipient once; a failed attempt may be retried.
create unique index deal_dispatches_once on public.deal_dispatches (user_id, deal_ref, channel, contact, summary_hash)
    where status in ('queued', 'provider_accepted', 'delivered');
create index deal_dispatches_user_deal on public.deal_dispatches (user_id, deal_ref, created_at desc);
alter table public.deal_dispatches enable row level security;
revoke all on public.deal_dispatches from public, anon, authenticated;
grant select on public.deal_dispatches to authenticated;
grant select, insert, update on public.deal_dispatches to service_role;
create policy deal_dispatches_owner_read on public.deal_dispatches
    for select to authenticated using ((select auth.uid()) = user_id);
