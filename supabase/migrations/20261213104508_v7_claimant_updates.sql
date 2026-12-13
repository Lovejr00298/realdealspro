-- Additive only: no workspace, case, contact, stage or existing send is rewritten.
create table public.claimant_update_settings (
 id uuid primary key default gen_random_uuid(),
 user_id uuid not null references auth.users(id) on delete cascade,
 case_key text not null check(length(case_key)<=2000),
 channel text not null check(channel in ('email','sms')),
 contact text not null check(length(contact)<=254),
 consent_source text not null check(length(consent_source) between 5 and 1000),
 consent_at timestamptz not null default now(),
 enabled boolean not null default false,
 last_stage text not null default '',
 unsubscribe_token uuid not null default gen_random_uuid() unique,
 updated_at timestamptz not null default now(),
 unique(user_id,case_key,channel)
);
create table public.claimant_update_jobs (
 id uuid primary key default gen_random_uuid(),
 setting_id uuid not null references public.claimant_update_settings(id) on delete cascade,
 user_id uuid not null references auth.users(id) on delete cascade,
 stage text not null check(stage in ('Claim filed','Court approved','Paid')),
 status text not null default 'queued' check(status in ('queued','sending','accepted','failed','unknown','cancelled','blocked')),
 provider_id text,detail text,
 created_at timestamptz not null default now(),attempted_at timestamptz,
 unique(setting_id,stage)
);
alter table public.claimant_update_settings enable row level security;
alter table public.claimant_update_jobs enable row level security;
revoke all on public.claimant_update_settings,public.claimant_update_jobs from public,anon,authenticated;
-- Settings, consent tokens and queue writes are only available through the authenticated Edge API.
grant select,insert,update,delete on public.claimant_update_settings,public.claimant_update_jobs to service_role;
create index claimant_updates_enabled on public.claimant_update_settings(id) where enabled;
create index claimant_jobs_queue on public.claimant_update_jobs(created_at) where status='queued';
create function public.v7_queue_claimant_stage(p_setting uuid,p_previous text,p_stage text)
returns void language plpgsql set search_path='' as $$
begin
 perform 1 from public.claimant_update_settings where id=p_setting and enabled and last_stage=p_previous for update;
 if not found then return;end if;
 update public.claimant_update_jobs set status='cancelled',detail='Superseded by the latest synced stage.' where setting_id=p_setting and status='queued';
 if p_stage in ('Claim filed','Court approved','Paid') then
  insert into public.claimant_update_jobs(setting_id,user_id,stage)
  select id,user_id,p_stage from public.claimant_update_settings where id=p_setting
  on conflict(setting_id,stage) do nothing;
 end if;
 update public.claimant_update_settings set last_stage=p_stage where id=p_setting;
end;$$;
create function public.v7_reserve_claimant_job(p_job uuid)
returns boolean language plpgsql set search_path='' as $$
begin
 perform pg_advisory_xact_lock(72131050);
 if (select count(*) from public.claimant_update_jobs where attempted_at>=date_trunc('day',now()))>=200 then return false;end if;
 update public.claimant_update_jobs set status='sending',attempted_at=now()
 where id=p_job and status='queued';
 return found;
end;$$;
revoke all on function public.v7_queue_claimant_stage(uuid,text,text),public.v7_reserve_claimant_job(uuid) from public,anon,authenticated;
grant execute on function public.v7_queue_claimant_stage(uuid,text,text),public.v7_reserve_claimant_job(uuid) to service_role;

-- HOSTED SCHEDULER (not part of local PGlite tests). Reuses the existing private cron credential in-place.
select cron.schedule('realdealspro-claimant-updates','*/5 * * * *', $job$
 select net.http_post(
  url := 'https://jfmedjpcvbwmkytdjbmm.supabase.co/functions/v1/claimant-updates',
  headers := jsonb_build_object('Content-Type','application/json','x-cron',(select token from public.alert_cron limit 1)),
  body := '{}'::jsonb, timeout_milliseconds := 100000
 );
$job$);
