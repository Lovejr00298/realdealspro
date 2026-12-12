-- V7 Sprint 1: additive controls. Existing lookup logs and workspaces are retained.
create schema if not exists rdp_private;
revoke all on schema rdp_private from public, anon, authenticated;
create table rdp_private.v7_control (
 singleton boolean primary key default true check(singleton), installed_at timestamptz not null default now()
);
insert into rdp_private.v7_control default values;
create table rdp_private.lookup_reservations (
 id uuid primary key default gen_random_uuid(), user_id uuid not null references auth.users(id),
 account_id uuid not null references auth.users(id), kind text not null check(kind in ('skip','property')),
 query_key text not null check(length(query_key) between 1 and 700), created_at timestamptz not null default now(),
 status text not null default 'reserved' check(status in ('reserved','completed','failed')), credit_use_id bigint references public.lookup_credit_uses(id)
);
create index lookup_reservations_account_time on rdp_private.lookup_reservations(account_id,created_at);
alter table rdp_private.v7_control enable row level security;
alter table rdp_private.lookup_reservations enable row level security;
revoke all on all tables in schema rdp_private from public,anon,authenticated;
alter table public.alert_settings add column auto_enrich_hot boolean not null default false;

create function rdp_private.lookup_budget(target uuid) returns jsonb language plpgsql volatile security definer set search_path='' as $$
declare account uuid:=target; p public.subscriptions%rowtype; used bigint; cap integer; bonus bigint; start_at timestamptz:=date_trunc('month',now() at time zone 'UTC') at time zone 'UTC'; installed timestamptz;
begin
 select * into p from public.subscriptions where user_id=target and status in ('active','trialing','past_due');
 if p.user_id is null then
  select s.* into p from public.tenant_members m join public.tenants t on t.id=m.tenant_id join public.subscriptions s on s.user_id=t.owner_id where m.user_id=target and m.role='agent' and s.plan like 'agency%' and s.status in ('active','trialing');
 end if;
 if split_part(coalesce(p.plan,''),'_',1)='agency' then account:=p.user_id; end if;
 cap:=case when p.status='active' then case split_part(p.plan,'_',1) when 'partner' then 25 when 'starter' then 100 when 'growth' then 350 when 'agency' then 750 when 'comp' then 60 else 60 end when p.status='trialing' then 12 else 0 end;
 select installed_at into installed from rdp_private.v7_control;
 select count(*) into used from rdp_private.lookup_reservations r where r.account_id=account and r.created_at>=start_at and r.credit_use_id is null;
 used:=used+(select count(*) from public.skip_trace_lookups l where l.created_at>=start_at and l.created_at<installed and (l.user_id=account or (split_part(coalesce(p.plan,''),'_',1)='agency' and l.tenant_id=(select id from public.tenants where owner_id=account))));
 select coalesce(sum(credits),0) into bonus from public.lookup_credits where user_id=account;
 bonus:=bonus-(select count(*) from public.lookup_credit_uses where user_id=account);
 return jsonb_build_object('account_id',account,'plan',coalesce(p.plan,''),'status',coalesce(p.status,'none'),'used',used,'limit',cap,'credits',greatest(0,bonus),'remaining',greatest(0,cap-used));
end $$;
revoke all on function rdp_private.lookup_budget(uuid) from public,anon,authenticated;

create function public.v7_lookup_usage() returns jsonb language plpgsql security definer set search_path='' as $$
begin
 if auth.uid() is null then raise exception 'Sign in required';end if;
 return rdp_private.lookup_budget(auth.uid());
end $$;
revoke all on function public.v7_lookup_usage() from public,anon;
grant execute on function public.v7_lookup_usage() to authenticated;

create function public.v7_reserve_lookup(p_kind text,p_key text,p_user_id uuid default null) returns jsonb language plpgsql security definer set search_path='' as $$
declare target uuid:=coalesce(p_user_id,auth.uid()); budget jsonb; account uuid; rid uuid; cid bigint; service boolean:=coalesce((nullif(current_setting('request.jwt.claims',true),'')::jsonb->>'role')='service_role',false);
begin
 if target is null or (not service and target is distinct from auth.uid()) then raise exception 'Unauthorized lookup account';end if;
 if p_kind not in ('skip','property') or p_key is null or length(p_key) not between 1 and 700 then raise exception 'Invalid lookup';end if;
 budget:=rdp_private.lookup_budget(target);account:=(budget->>'account_id')::uuid;
 perform pg_advisory_xact_lock(hashtextextended(account::text,0));
 -- Re-read after acquiring the account lock; agents share the owner's monthly pool.
 budget:=rdp_private.lookup_budget(target);
 if budget->>'plan'='partner' and budget->>'status'='active' then
  insert into public.lookup_credits(user_id,credits,source,stripe_session_id) values(account,5,'v7_starter','v7-starter:'||account::text) on conflict(stripe_session_id) do nothing;
  budget:=rdp_private.lookup_budget(target);
 end if;
 if exists(select 1 from rdp_private.lookup_reservations where account_id=account and query_key=p_key and status='reserved' and created_at>now()-interval '2 minutes') then return jsonb_build_object('allowed',false,'error','This lookup is already in progress.');end if;
 if (budget->>'remaining')::bigint<=0 then
  if (budget->>'credits')::bigint<=0 then return budget||jsonb_build_object('allowed',false,'error','Monthly lookup limit reached. Upgrade or add credits.');end if;
  insert into public.lookup_credit_uses(user_id,kind) values(account,p_kind) returning id into cid;
 end if;
 insert into rdp_private.lookup_reservations(user_id,account_id,kind,query_key,credit_use_id) values(target,account,p_kind,p_key,cid) returning id into rid;
 return jsonb_build_object('allowed',true,'reservation_id',rid,'credit_used',cid is not null);
end $$;
revoke all on function public.v7_reserve_lookup(text,text,uuid) from public,anon;
grant execute on function public.v7_reserve_lookup(text,text,uuid) to authenticated,service_role;

create function public.v7_finish_lookup(p_id uuid,p_status text) returns void language plpgsql security definer set search_path='' as $$
declare service boolean:=coalesce((nullif(current_setting('request.jwt.claims',true),'')::jsonb->>'role')='service_role',false);
begin
 if p_status not in ('completed','failed') then raise exception 'Invalid reservation status';end if;
 update rdp_private.lookup_reservations set status=p_status where id=p_id and status='reserved' and (user_id=auth.uid() or service);
end $$;
revoke all on function public.v7_finish_lookup(uuid,text) from public,anon;
grant execute on function public.v7_finish_lookup(uuid,text) to authenticated,service_role;
-- Reservations count provider attempts, including uncertain/failed responses; no silent retry spends.
-- Prevent legacy direct debit inserts from bypassing the serialized account budget.
drop policy if exists credit_uses_own_insert on public.lookup_credit_uses;
revoke insert on public.lookup_credit_uses from authenticated;

-- App-generated recovery agreements carry structured fee metadata for server validation.
alter table public.signature_requests add column document_kind text;
alter table public.signature_requests add column jurisdiction text;
alter table public.signature_requests add column sale_type text;
alter table public.signature_requests add column recovery_fee_pct numeric;
create function public.v7_signature_fee_guard() returns trigger language plpgsql set search_path='' as $$
begin
 if new.document_kind='surplusAgreement' or new.title ilike '%surplus%recovery%agreement%' then
  if new.jurisdiction is distinct from 'FL' then raise exception 'Attorney review required for this jurisdiction';end if;
  if new.sale_type is null or new.sale_type not in ('mortgage','tax-deed','taxdeed','tax') then raise exception 'Verify sale type';end if;
  if new.recovery_fee_pct is null or new.recovery_fee_pct<0 or new.recovery_fee_pct>100 then raise exception 'Invalid recovery fee';end if;
  if new.sale_type='mortgage' and new.recovery_fee_pct>12 then raise exception 'Florida mortgage foreclosure assignment compensation cannot exceed 12 percent';end if;
 end if;
 return new;
end $$;
revoke all on function public.v7_signature_fee_guard() from public,anon,authenticated;
create trigger v7_signature_fee_guard before insert or update of document_kind,jurisdiction,sale_type,recovery_fee_pct,document_html on public.signature_requests for each row execute function public.v7_signature_fee_guard();
create function public.v7_alert_tier_guard() returns trigger language plpgsql security definer set search_path='' as $$
declare b jsonb;
begin
 if new.auto_enrich_hot then b:=rdp_private.lookup_budget(new.user_id);if b->>'status'<>'active' or split_part(b->>'plan','_',1) not in ('growth','agency') then raise exception 'Auto-enrichment requires an active Growth or Agency plan';end if;end if;
 return new;
end $$;
revoke all on function public.v7_alert_tier_guard() from public,anon,authenticated;
create trigger v7_alert_tier_guard before insert or update of auto_enrich_hot on public.alert_settings for each row execute function public.v7_alert_tier_guard();
