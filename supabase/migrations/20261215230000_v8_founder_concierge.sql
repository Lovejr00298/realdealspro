-- Founder spots are allocated transactionally and never recycled after payment.
create table rdp_private.founder_members (
 user_id uuid primary key, tier text not null, paid_at timestamptz not null default now()
);
create table rdp_private.launch_checkouts (
 id uuid primary key default gen_random_uuid(), user_id uuid not null, plan text not null,
 rate text not null check(rate in ('founder','retail')), state text not null default 'pending' check(state in ('pending','paid','expired')),
 expires_at timestamptz not null default now()+interval '45 minutes', stripe_session text unique, url text
);
create unique index launch_single_pending on rdp_private.launch_checkouts(user_id) where state='pending';
alter table rdp_private.founder_members enable row level security;
alter table rdp_private.launch_checkouts enable row level security;
revoke all on rdp_private.founder_members,rdp_private.launch_checkouts from public,anon,authenticated;
insert into rdp_private.founder_members(user_id,tier)
 select user_id, split_part(plan,'_',1) from public.subscriptions where status='active' and stripe_subscription_id is not null and plan ~ '^(starter|growth|agency)(_|$)'
 on conflict do nothing;
create or replace function public.v7_founder_availability() returns jsonb language sql stable security definer set search_path='' as $$
 select jsonb_build_object('cap',15,'remaining',greatest(0,15-n.paid-n.held),
 'paid',n.paid,'held',n.held,'override',false)
 from rdp_private.founder_settings f cross join lateral (
 select (select count(*) from rdp_private.founder_members) as paid,
 (select count(*) from rdp_private.launch_checkouts c where c.state='pending' and c.rate='founder' and not exists(select 1 from rdp_private.founder_members m where m.user_id=c.user_id)) as held
 ) n;
$$;
-- Serialize across accounts; expiry comes from the signed Stripe event, not a browser clock.
create function public.v8_reserve_checkout(p_user uuid,p_plan text,p_rate text) returns jsonb language plpgsql security definer set search_path='' as $$
declare a jsonb; c rdp_private.launch_checkouts; member text;
begin
 if p_plan !~ '^(starter|growth|agency)_(monthly|yearly)$' or p_rate not in ('founder','retail') then raise exception 'Invalid offer';end if;
 perform pg_advisory_xact_lock(8081501);
 select * into c from rdp_private.launch_checkouts where user_id=p_user and state='pending';
 if found then
  if c.plan<>p_plan or c.rate<>p_rate then return jsonb_build_object('error','A checkout is already reserved. Complete it or wait for Stripe to expire it.');end if;
  if c.expires_at<=now()+interval '30 minutes' and c.url is null then return jsonb_build_object('error','Checkout reservation needs reconciliation. Contact support.');end if;
  return jsonb_build_object('id',c.id,'rate',c.rate,'expires_at',floor(extract(epoch from c.expires_at)),'url',c.url);
 end if;
 select tier into member from rdp_private.founder_members where user_id=p_user;
 a:=public.v7_founder_availability();
 if p_rate='founder' and coalesce(member,'')<>split_part(p_plan,'_',1) and (a->>'remaining')::int<=0 then
  return jsonb_build_object('error','Launch spots unavailable. Refresh pricing; no higher rate was charged.');
 end if;
 if p_rate='retail' and (a->>'paid')::int < (a->>'cap')::int then
  return jsonb_build_object('error','Founder launch is still open or spots are temporarily held. Refresh pricing.');
 end if;
 insert into rdp_private.launch_checkouts(user_id,plan,rate) values(p_user,p_plan,p_rate) returning * into c;
 return jsonb_build_object('id',c.id,'rate',c.rate,'expires_at',floor(extract(epoch from c.expires_at)),'url',c.url);
end $$;
create function public.v8_attach_checkout(p_id uuid,p_session text,p_url text) returns void language sql security definer set search_path='' as $$
 update rdp_private.launch_checkouts set stripe_session=p_session,url=p_url where id=p_id and state='pending' and (stripe_session is null or stripe_session=p_session)
$$;
create function public.v8_finish_checkout(p_id uuid,p_session text,p_user uuid,p_state text) returns void language plpgsql security definer set search_path='' as $$
declare c rdp_private.launch_checkouts;
begin
 if p_state not in ('paid','expired') then raise exception 'Invalid checkout event';end if;
 perform pg_advisory_xact_lock(8081501);
 select * into c from rdp_private.launch_checkouts where id=p_id and user_id=p_user for update;
 if not found or (c.stripe_session is not null and c.stripe_session<>p_session) then raise exception 'Checkout reservation mismatch';end if;
 if c.state='paid' then return;end if;
 if p_state='paid' and c.state<>'pending' then raise exception 'Expired checkout reported paid; reconcile with Stripe';end if;
 update rdp_private.launch_checkouts set state=p_state,stripe_session=p_session,url=null where id=p_id;
 if p_state='paid' and c.rate='founder' then
  insert into rdp_private.founder_members(user_id,tier) values(p_user,split_part(c.plan,'_',1)) on conflict do nothing;
 end if;
end $$;
revoke all on function public.v8_reserve_checkout(uuid,text,text),public.v8_attach_checkout(uuid,text,text),public.v8_finish_checkout(uuid,text,uuid,text) from public,anon,authenticated;
grant execute on function public.v8_reserve_checkout(uuid,text,text),public.v8_attach_checkout(uuid,text,text),public.v8_finish_checkout(uuid,text,uuid,text) to service_role;

-- Separate queue storage: no mutation of user's existing versioned workspace or digest.
create table public.concierge_settings (
 user_id uuid primary key references auth.users(id) on delete cascade default auth.uid(),
 surplus_on boolean not null default false, distressed_on boolean not null default false,
 surplus_cap int not null default 3 check(surplus_cap between 1 and 3),
 distressed_cap int not null default 3 check(distressed_cap between 1 and 3),
 minimum_net numeric not null default 10000 check(minimum_net between 10000 and 100000000),
 minimum_score int not null default 70 check(minimum_score between 70 and 100)
);
create table public.concierge_queue (
 id uuid primary key default gen_random_uuid(), user_id uuid not null references auth.users(id) on delete cascade,
 day date not null, kind text not null check(kind in ('surplus','distressed')), deal_key text not null,
 packet jsonb not null, stage text not null default 'draft' check(stage in ('draft','review_requested','approved','archived')),
 review_at timestamptz, approved_at timestamptz, recipient text, created_at timestamptz not null default now(),
 unique(user_id,deal_key)
);
create index concierge_day_idx on public.concierge_queue(user_id,day,kind);
alter table public.concierge_settings enable row level security;
alter table public.concierge_queue enable row level security;
revoke all on public.concierge_settings,public.concierge_queue from public,anon,authenticated;
grant select,insert,update on public.concierge_settings to authenticated;
grant select on public.concierge_queue to authenticated;
grant all on public.concierge_settings,public.concierge_queue to service_role;
create policy concierge_settings_own on public.concierge_settings for all to authenticated using (user_id=(select auth.uid())) with check(user_id=(select auth.uid()));
create policy concierge_queue_own on public.concierge_queue for select to authenticated using (user_id=(select auth.uid()));
-- Serialize daily queue slot claims; reruns cannot exceed caps or repeat worked deals.
create function public.v8_queue_deal(p_user uuid,p_kind text,p_key text,p_packet jsonb) returns uuid language plpgsql security definer set search_path='' as $$
declare s public.concierge_settings; n int; target_day date:=(now() at time zone 'America/New_York')::date; result uuid;
begin
 perform pg_advisory_xact_lock(hashtextextended(p_user::text,8081502));
 select * into s from public.concierge_settings where user_id=p_user;
 if not found or (p_kind='surplus' and not s.surplus_on) or (p_kind='distressed' and not s.distressed_on) then return null;end if;
 select count(*) into n from public.concierge_queue where user_id=p_user and day=target_day and kind=p_kind;
 if n >= (case p_kind when 'surplus' then s.surplus_cap else s.distressed_cap end) then return null;end if;
 insert into public.concierge_queue(user_id,day,kind,deal_key,packet) values(p_user,target_day,p_kind,p_key,p_packet) on conflict(user_id,deal_key) do nothing returning id into result;
 return result;
end $$;
revoke all on function public.v8_queue_deal(uuid,text,text,jsonb) from public,anon,authenticated;
grant execute on function public.v8_queue_deal(uuid,text,text,jsonb) to service_role;
-- Daily 15:45 UTC (after weekday county publishing; runs on weekends too).
select cron.schedule('daily-concierge','45 15 * * *',$$
 select net.http_post(url:='https://jfmedjpcvbwmkytdjbmm.supabase.co/functions/v1/daily-concierge',
 headers:=jsonb_build_object('Content-Type','application/json','x-cron',(select token from public.alert_cron limit 1)),
 body:='{}'::jsonb,timeout_milliseconds:=60000)
$$);
