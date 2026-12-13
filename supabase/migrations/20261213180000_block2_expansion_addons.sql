-- Block 2: optional expansion-state add-ons. They are offered only once a state outside FL, GA, NC and SC has an ACTIVE county.
create function public.active_expansion_states()
returns table (code text, name text, counties bigint)
language sql stable set search_path = '' as $$
    select s.code, s.name, count(*)
    from public.us_counties_ref c join public.us_states_ref s on s.code = c.state_code
    where c.scraper_status = 'ACTIVE' and c.state_code not in ('FL', 'GA', 'NC', 'SC')
    group by s.code, s.name
    order by s.name
$$;
revoke all on function public.active_expansion_states() from public;
grant execute on function public.active_expansion_states() to anon, authenticated, service_role;

-- One row per Stripe add-on subscription, written only by the stripe-webhook function. The base plan stays in public.subscriptions.
create table public.subscription_addons (
    stripe_subscription_id text primary key,
    user_id uuid not null references auth.users(id) on delete cascade,
    addon text not null check (addon in ('state_pack', 'all_states')),
    state_code text references public.us_states_ref(code),
    status text not null,
    current_period_end timestamptz,
    cancel_at_period_end boolean not null default false,
    updated_at timestamptz not null default now(),
    check ((addon = 'state_pack') = (state_code is not null))
);
create index subscription_addons_user on public.subscription_addons (user_id);
alter table public.subscription_addons enable row level security;
revoke all on public.subscription_addons from public, anon, authenticated;
grant select on public.subscription_addons to authenticated;
grant select, insert, update on public.subscription_addons to service_role;
create policy subscription_addons_own on public.subscription_addons for select to authenticated using ((select auth.uid()) = user_id);
