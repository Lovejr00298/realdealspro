-- Owner-only private partner notes (internal planning rates, intake checklists, attorney
-- contacts). These rows are operational secrets: they must never appear in static frontend
-- assets or be readable by anon or subscriber accounts. The table lives in rdp_private with
-- zero direct grants; the only read path is the security-definer RPC below, which hard-fails
-- for every account except the verified owner (elove210964@gmail.com).

create table if not exists rdp_private.partner_notes (
    id bigint generated always as identity primary key,
    partner text not null,
    contact_name text,
    phone text,
    email text,
    category text not null default 'general',
    internal_only boolean not null default true,
    notes text not null,
    updated_at timestamptz not null default now()
);
revoke all on rdp_private.partner_notes from public, anon, authenticated;

-- Strict row-level security as a second layer even for future direct grants: no row is
-- visible or writable unless the caller is the owner account.
alter table rdp_private.partner_notes enable row level security;
create policy partner_notes_owner_only on rdp_private.partner_notes
  for all using ((select email from auth.users where id = auth.uid()) = 'elove210964@gmail.com')
  with check ((select email from auth.users where id = auth.uid()) = 'elove210964@gmail.com');

create or replace function public.v7_partner_notes() returns setof rdp_private.partner_notes
language plpgsql security definer set search_path = '' as $$
begin
  if auth.uid() is null then raise exception 'Sign in required'; end if;
  if (select email from auth.users where id = auth.uid()) <> 'elove210964@gmail.com' then
    raise exception 'Owner access only';
  end if;
  return query select * from rdp_private.partner_notes order by partner, id;
end $$;
revoke all on function public.v7_partner_notes() from public, anon;
grant execute on function public.v7_partner_notes() to authenticated;

-- Seed: TIP Notary Specialists internal planning rates (subject to change, confirmed before
-- each booking) and the Kyle & Kyle Law intake rule. internal_only = true — never printed.
insert into rdp_private.partner_notes (partner, contact_name, phone, email, category, internal_only, notes) values
('TIP Notary Specialists', 'Latasha Murphy', '863-220-1187', 'info@tipnotaryspecialists.com', 'notary', true,
 'INTERNAL PLANNING RATES ONLY — subject to change and confirmed before each booking; never printed on client-facing packets. Mobile: $75 (1 signer, up to 2 notarizations) / $105 (1-2 signers, up to 4 notarizations); travel included up to 10 miles, longer distances quoted before booking. RON: $45 (1 signer, 1 doc, 1 notarization; +$15 extra notarization / +$15 extra doc) / $85 (1-2 signers, up to 4 docs and 4 notarizations); requires valid government ID photo and independent KBA check. Witnesses extra if requested in advance. Volume discounts negotiable once recurring volume is established. Booking intake checklist: signer first/last names, phone per signer (plus email for RON), signing address, documents to notarize, and availability.'),
('Kyle & Kyle Law', 'Bridgette Hiler, Client Care Liaison', '877-595-3529', 'bridgette@kyleandkylelaw.com', 'attorney', true,
 'INTERNAL ONLY — never prints on client-facing packets. Submit only after a signed contract / assignment agreement is in place (no engagement letters or unsigned prospect reviews). $2,000 contingency attorney fee payable only on recovery. Florida mortgage foreclosure surplus assignments capped at 12% (separate rules for tax deeds, judgment sales, and judgment liens).')
on conflict do nothing;

-- Owner letter allowance exemption: the verified owner account bypasses the subscriber
-- monthly letter cap so test previews and owner-approved letters are never blocked. Usage
-- events are still recorded for accounting; only the cap check is skipped.
create or replace function rdp_private.is_owner_account(target uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select coalesce((select email from auth.users where id = target) = 'elove210964@gmail.com', false)
$$;
revoke all on function rdp_private.is_owner_account(uuid) from public, anon, authenticated;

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
 if not rdp_private.is_owner_account(auth.uid()) and (meter->>'remaining')::bigint<=0 then
   return usage||jsonb_build_object('allowed',false,'error','Monthly '||case when p_kind='scan' then 'AI scan' else 'letter' end||' allowance reached on your plan. Upgrade for more.');
 end if;
 insert into rdp_private.usage_events(user_id,kind) values ((usage->>'account_id')::uuid,p_kind);
 usage:=rdp_private.feature_usage(auth.uid());
 return usage||jsonb_build_object('allowed',true);
end $$;
revoke all on function public.v7_use_feature(text) from public,anon;
grant execute on function public.v7_use_feature(text) to authenticated;

-- The client-side meters read remaining allowances; report the owner as effectively
-- uncapped so the click guard never blocks what the server would allow.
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
 if rdp_private.is_owner_account(target) then
  caps:=jsonb_build_object('scan',1000000,'letter',1000000);
 end if;
 select count(*) into scans from rdp_private.usage_events e where e.user_id=account and e.kind='scan' and e.created_at>=start_at;
 select count(*) into letters from rdp_private.usage_events e where e.user_id=account and e.kind='letter' and e.created_at>=start_at;
 return jsonb_build_object(
   'scan',jsonb_build_object('used',scans,'limit',(caps->>'scan')::int,'remaining',greatest(0,(caps->>'scan')::int-scans)),
   'letter',jsonb_build_object('used',letters,'limit',(caps->>'letter')::int,'remaining',greatest(0,(caps->>'letter')::int-letters)),
   'plan',coalesce(p.plan,''),'status',coalesce(p.status,'none'),'account_id',account);
end $$;
revoke all on function rdp_private.feature_usage(uuid) from public,anon,authenticated;
