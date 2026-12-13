-- Block 3 Wave 2A: Ohio and Tennessee statute notes (state and county) and state-routed recovery agreements.
alter table public.us_counties_ref add column if not exists statute_note text;

update public.us_states_ref set statute_note = 'Ohio Rev. Code 2329.44: after a judicial foreclosure (sheriff) sale, the balance left after the writ, interest and costs goes to the Clerk of Courts within 45 days of confirmation. The Clerk holds it for the former owner (judgment debtor) and pays it on demand to the judgment debtor or legal representatives, after any notice costs. Balances unclaimed 90 days after the Clerk''s last notice are handled as county unclaimed money. Claims are filed in the foreclosure case; 2329.44 sets no fee cap.' where code = 'OH';
update public.us_states_ref set statute_note = 'Tenn. Code Ann. 67-5-2702: after the order confirming a delinquent tax sale, an interested person files a motion in Chancery Court to claim excess proceeds, served on all interested persons at least 30 days before the hearing. Ownership documents (deed, affidavit of heirship) must be recorded at least 30 days before the hearing. The court pays taxes, then liens, then the taxpayer defendant or heirs, and ends any remaining redemption period for the movant. Unclaimed proceeds go to state unclaimed property no sooner than one year after the redemption period ends; 67-5-2702 sets no fee cap.' where code = 'TN';
update public.us_counties_ref c set statute_note = s.statute_note from public.us_states_ref s where s.code = c.state_code and s.code in ('OH', 'TN');

create or replace function public.v7_signature_fee_guard() returns trigger language plpgsql set search_path='' as $$
begin
 if new.document_kind='surplusAgreement' or new.title ilike '%surplus%recovery%agreement%' then
  if new.jurisdiction is null or new.jurisdiction not in ('FL','OH','TN') then raise exception 'Attorney review required for this jurisdiction';end if;
  if new.sale_type is null or new.sale_type not in ('mortgage','tax-deed','taxdeed','tax') then raise exception 'Verify sale type';end if;
  if new.recovery_fee_pct is null or new.recovery_fee_pct<0 or new.recovery_fee_pct>100 then raise exception 'Invalid recovery fee';end if;
  if new.jurisdiction='FL' and new.sale_type='mortgage' and new.recovery_fee_pct>12 then raise exception 'Florida mortgage foreclosure assignment compensation cannot exceed 12 percent';end if;
  if new.jurisdiction='TN' and new.sale_type='mortgage' then raise exception 'Tennessee agreements cover delinquent tax sale excess proceeds only';end if;
 end if;
 return new;
end $$;
revoke all on function public.v7_signature_fee_guard() from public,anon,authenticated;
