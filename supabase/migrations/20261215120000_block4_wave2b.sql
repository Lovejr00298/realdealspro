-- Block 4 Wave 2B: Indiana and Alabama statute notes, IN/AL recovery agreements, and add-on entitlement for expansion-state contracts.
update public.us_states_ref set fee_cap_pct = 10, statute_note = 'Ind. Code 6-1.1-24-7.5: an agreement to recover money in the tax sale surplus fund is valid only if compensation is no more than 10% of the amount collected (unless $50 or less), it is in writing, signed by the owner, and clearly states the amount deposited in the surplus fund and the amount the owner receives after compensation. The owner may claim directly from the County Auditor; surplus is paid only after a tax deed issues.' where code = 'IN';
update public.us_states_ref set statute_note = 'Ala. Code 40-10-28: tax sale excess funds (what remains after the decree, costs and expenses) are paid to the person or entity that properly redeems. Proof of redemption goes to the County Commission within three years after the tax sale, and the county holds the funds in a separate treasury account meanwhile. After three years a claim needs a circuit court order or recorded proof (redemption, deed, or release/waiver) within the later statutory window (through 10 years for sales in 2016 or later); unclaimed funds then belong to the county.' where code = 'AL';
update public.us_counties_ref c set statute_note = s.statute_note from public.us_states_ref s where s.code = c.state_code and s.code in ('IN', 'AL');

-- True for base states, app owners, and live Extra Active State Pack / All Active Expansion States Pass holders.
create or replace function public.expansion_state_unlocked(p_state text, p_user uuid) returns boolean
language sql stable security definer set search_path = '' as $$
    select (p_user = auth.uid() or auth.uid() is null) and (
        upper(coalesce(p_state, '')) in ('FL', 'GA', 'NC', 'SC')
        or exists (select 1 from public.app_roles r where r.user_id = p_user and r.role = 'owner')
        or exists (select 1 from public.subscription_addons a where a.user_id = p_user
                   and a.status in ('active', 'trialing', 'past_due')
                   and (a.addon = 'all_states' or (a.addon = 'state_pack' and a.state_code = upper(p_state)))))
$$;
revoke all on function public.expansion_state_unlocked(text, uuid) from public, anon;
grant execute on function public.expansion_state_unlocked(text, uuid) to authenticated, service_role;

create or replace function public.v7_signature_fee_guard() returns trigger language plpgsql set search_path='' as $$
begin
 if new.jurisdiction is not null and upper(new.jurisdiction) not in ('FL','GA','NC','SC')
    and not public.expansion_state_unlocked(new.jurisdiction, new.owner_id) then
  raise exception 'Expansion state add-on required: add the Extra Active State Pack for % or the All Active Expansion States Pass', upper(new.jurisdiction);
 end if;
 if new.document_kind='surplusAgreement' or new.title ilike '%surplus%recovery%agreement%' then
  if new.jurisdiction is null or new.jurisdiction not in ('FL','OH','TN','IN','AL') then raise exception 'Attorney review required for this jurisdiction';end if;
  if new.sale_type is null or new.sale_type not in ('mortgage','tax-deed','taxdeed','tax') then raise exception 'Verify sale type';end if;
  if new.recovery_fee_pct is null or new.recovery_fee_pct<0 or new.recovery_fee_pct>100 then raise exception 'Invalid recovery fee';end if;
  if new.jurisdiction='FL' and new.sale_type='mortgage' and new.recovery_fee_pct>12 then raise exception 'Florida mortgage foreclosure assignment compensation cannot exceed 12 percent';end if;
  if new.jurisdiction='TN' and new.sale_type='mortgage' then raise exception 'Tennessee agreements cover delinquent tax sale excess proceeds only';end if;
  if new.jurisdiction='IN' and new.sale_type='mortgage' then raise exception 'Indiana agreements cover tax sale surplus only';end if;
  if new.jurisdiction='IN' and new.recovery_fee_pct>10 then raise exception 'Indiana tax sale surplus recovery compensation cannot exceed 10 percent (Ind. Code 6-1.1-24-7.5)';end if;
  if new.jurisdiction='IN' and coalesce(new.document_html,'') not like '%6-1.1-24-7.5%' then raise exception 'Indiana agreements must include the Ind. Code 6-1.1-24-7.5 disclosure';end if;
  if new.jurisdiction='AL' and new.sale_type='mortgage' then raise exception 'Alabama agreements cover tax sale excess funds only (Ala. Code 40-10-28)';end if;
 end if;
 return new;
end $$;
