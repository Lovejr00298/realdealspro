-- Daily email alerts for new surplus cases and foreclosure sales in the counties each user picks.
create table public.alert_settings (
    user_id uuid primary key default auth.uid() references auth.users(id) on delete cascade,
    counties text[] not null default '{}' check (cardinality(counties) <= 50),
    min_surplus numeric not null default 0 check (min_surplus >= 0),
    foreclosures boolean not null default true,
    enabled boolean not null default true,
    updated_at timestamptz not null default now()
);
alter table public.alert_settings enable row level security;
revoke all on public.alert_settings from public, anon, authenticated;
grant select, insert, update, delete on public.alert_settings to authenticated;
create policy alert_settings_own on public.alert_settings
    for all to authenticated using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);

-- Items already announced, so each case is emailed once. Service role only.
create table public.alert_seen (
    item_key text primary key check (length(item_key) <= 400),
    seen_at timestamptz not null default now()
);
alter table public.alert_seen enable row level security;
revoke all on public.alert_seen from public, anon, authenticated;

-- Token the scheduler sends to the alerts-digest function. Generated here, readable only by the service role.
create table public.alert_cron (token text not null);
alter table public.alert_cron enable row level security;
revoke all on public.alert_cron from public, anon, authenticated;
insert into public.alert_cron (token) values (encode(extensions.gen_random_bytes(24), 'hex'));

create extension if not exists pg_cron;
create extension if not exists pg_net with schema extensions;

-- Weekdays at 15:30 UTC, after the 14:17 UTC county discovery publish.
select cron.schedule('alerts-digest', '30 15 * * 1-5', $$
    select net.http_post(
        url := 'https://jfmedjpcvbwmkytdjbmm.supabase.co/functions/v1/alerts-digest',
        headers := jsonb_build_object('Content-Type', 'application/json', 'x-cron', (select token from public.alert_cron limit 1)),
        body := '{}'::jsonb,
        timeout_milliseconds := 60000
    )
$$);
