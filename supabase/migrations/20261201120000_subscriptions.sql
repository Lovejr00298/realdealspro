-- Stripe subscription state per user. Written only by the stripe-webhook function (service role).
create table public.subscriptions (
    user_id uuid primary key references auth.users(id) on delete cascade,
    stripe_customer_id text unique,
    stripe_subscription_id text,
    status text not null default 'none',
    plan text,
    trial_end timestamptz,
    current_period_end timestamptz,
    cancel_at_period_end boolean not null default false,
    updated_at timestamptz not null default now()
);
alter table public.subscriptions enable row level security;
revoke all on public.subscriptions from public, anon, authenticated;
grant select on public.subscriptions to authenticated;
create policy subscriptions_select on public.subscriptions
    for select to authenticated using ((select auth.uid()) = user_id);
