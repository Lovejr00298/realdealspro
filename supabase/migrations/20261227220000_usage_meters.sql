-- Per-plan monthly usage meters for AI scans (pooled platform OPENAI_API_KEY) and Lob letters.
-- Caps are enforced server-side inside scan-docs / send-letter before any provider call.
create table if not exists rdp_private.usage_events (
    id bigint generated always as identity primary key,
    user_id uuid not null references auth.users(id) on delete cascade,
    kind text not null check (kind in ('scan','letter')),
    created_at timestamptz not null default now()
);
create index if not exists usage_events_user_month on rdp_private.usage_events (user_id, kind, created_at);
revoke all on rdp_private.usage_events from public, anon, authenticated;

create or replace function rdp_private.feature_caps(p_plan text, p_status text) returns jsonb language plpgsql immutable as $$
begin
 if p_status='trialing' then return jsonb_build_object('scan',2,'letter',1); end if;
 if p_status not in ('active','past_due') then return jsonb_build_object('scan',0,'letter',0); end if;
 return case split_part(coalesce(p_plan,''),'_',1)
   when 'partner' then jsonb_build_object('scan',5,'letter',2)
   when 'starter' then jsonb_build_object('scan',25,'letter',10)
   when 'growth' then jsonb_build_object('scan',100,'letter',30)
   when 'agency' then jsonb_build_object('scan',300,'letter',100)
   when 'comp' then jsonb_build_object('scan',25,'letter',10)
   else jsonb_build_object('scan',0,'letter',0) end;
end $$;

create or replace function rdp_private.feature_usage(target uuid) returns jsonb language plpgsql volatile security definer set search_path='' as $$
declare p public.subscriptions%rowtype; account uuid:=target; caps jsonb;
  scans bigint; letters bigint;
  start_at timestamptz:=date_trunc('month',now() at time zone 'UTC') at time zone 'UTC';
begin
 select * into p from public.subscriptions where user_id=target and status in ('active','trialing','past_due');
 if p.user_id is null then
  select s.* into p from public.tenant_members m join public.tenants t on t.id=m.tenant_id join public.subscriptions s on s.user_id=t.owner_id where m.user_id=target and m.role='agent' and s.plan like 'agency%' and s.status in ('active','trialing');
 end if;
 if split_part(coalesce(p.plan,''),'_',1)='agency' then account:=p.user_id; end if;
 caps:=rdp_private.feature_caps(p.plan,p.status);
 select count(*) into scans from rdp_private.usage_events e where e.user_id=account and e.kind='scan' and e.created_at>=start_at;
 select count(*) into letters from rdp_private.usage_events e where e.user_id=account and e.kind='letter' and e.created_at>=start_at;
 return jsonb_build_object(
   'scan',jsonb_build_object('used',scans,'limit',(caps->>'scan')::int,'remaining',greatest(0,(caps->>'scan')::int-scans)),
   'letter',jsonb_build_object('used',letters,'limit',(caps->>'letter')::int,'remaining',greatest(0,(caps->>'letter')::int-letters)),
   'plan',coalesce(p.plan,''),'status',coalesce(p.status,'none'),'account_id',account);
end $$;
revoke all on function rdp_private.feature_usage(uuid) from public,anon,authenticated;

create or replace function public.v7_feature_usage() returns jsonb language plpgsql security definer set search_path='' as $$
begin
 if auth.uid() is null then raise exception 'Sign in required'; end if;
 return rdp_private.feature_usage(auth.uid());
end $$;
revoke all on function public.v7_feature_usage() from public,anon;
grant execute on function public.v7_feature_usage() to authenticated;

-- Serialized cap check + spend in one step; the edge functions call this before any provider call.
create or replace function public.v7_use_feature(p_kind text) returns jsonb language plpgsql security definer set search_path='' as $$
declare usage jsonb; meter jsonb; account uuid;
begin
 if auth.uid() is null then raise exception 'Sign in required'; end if;
 if p_kind not in ('scan','letter') then raise exception 'Invalid feature kind'; end if;
 usage:=rdp_private.feature_usage(auth.uid());
 account:=(usage->>'account_id')::uuid;
 perform pg_advisory_xact_lock(hashtextextended('feature:'||account::text,0));
 usage:=rdp_private.feature_usage(auth.uid());
 meter:=usage->p_kind;
 if (meter->>'remaining')::bigint<=0 then
   return usage||jsonb_build_object('allowed',false,'error','Monthly '||case when p_kind='scan' then 'AI scan' else 'letter' end||' allowance reached on your plan. Upgrade for more.');
 end if;
 insert into rdp_private.usage_events(user_id,kind) values ((usage->>'account_id')::uuid,p_kind);
 usage:=rdp_private.feature_usage(auth.uid());
 return usage||jsonb_build_object('allowed',true);
end $$;
revoke all on function public.v7_use_feature(text) from public,anon;
grant execute on function public.v7_use_feature(text) to authenticated;
