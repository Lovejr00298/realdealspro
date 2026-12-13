-- Aggregate availability only; no subscriber identities are exposed.
create table rdp_private.founder_settings (
 singleton boolean primary key default true check(singleton),
 cap integer not null default 15 check(cap between 0 and 10000),
 remaining_override integer check(remaining_override between 0 and cap),
 updated_at timestamptz not null default now()
);
insert into rdp_private.founder_settings default values;
alter table rdp_private.founder_settings enable row level security;
revoke all on rdp_private.founder_settings from public,anon,authenticated;
create function public.v7_founder_availability() returns jsonb language sql stable security definer set search_path='' as $$
 select jsonb_build_object('cap',f.cap,'remaining',coalesce(f.remaining_override,greatest(0,f.cap-(select count(*)::integer from public.subscriptions s where s.status='active' and s.plan ~ '^(starter|growth|agency)(_|$)' and s.stripe_subscription_id is not null))), 'override',f.remaining_override is not null)
 from rdp_private.founder_settings f
$$;
revoke all on function public.v7_founder_availability() from public;
grant execute on function public.v7_founder_availability() to anon,authenticated,service_role;
create function public.v7_founder_settings() returns jsonb language sql stable security definer set search_path='' as $$select to_jsonb(f)-'singleton' from rdp_private.founder_settings f$$;
revoke all on function public.v7_founder_settings() from public,anon,authenticated;
grant execute on function public.v7_founder_settings() to service_role;
create function public.v7_set_founder_settings(p_cap integer,p_remaining_override integer default null) returns jsonb language plpgsql security definer set search_path='' as $$
begin
 if p_cap is null or p_cap not between 0 and 10000 or (p_remaining_override is not null and p_remaining_override not between 0 and p_cap) then raise exception 'Invalid founder availability';end if;
 update rdp_private.founder_settings set cap=p_cap,remaining_override=p_remaining_override,updated_at=now();
 return public.v7_founder_settings();
end $$;
revoke all on function public.v7_set_founder_settings(integer,integer) from public,anon,authenticated;
grant execute on function public.v7_set_founder_settings(integer,integer) to service_role;
