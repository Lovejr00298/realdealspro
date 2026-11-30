// Partner plan rules shared by the partner, admin-users and stripe-webhook functions.
export const AGREEMENT_VERSION = '2026-12-01';
export const sharePct = (get = (k: string) => Deno.env.get(k) ?? '') => {
  const v = Number(get('PARTNER_SHARE_PCT'));
  return get('PARTNER_SHARE_PCT') !== '' && Number.isFinite(v) && v >= 0 && v <= 100 ? v : 20;
};
export const amountDue = (fee: number, pct: number) => Math.round(Math.max(0, fee) * pct) / 100;

type Case = { c?: string; caseNo?: string; claimStage?: string; owner?: string; sale?: number; debt?: number };
type Discovery = { counties?: Record<string, { status?: string; stale?: boolean; records?: { taxDeedId?: string }[] }> };
const key = (s: unknown) => String(s ?? '').trim().toUpperCase();

// Cases a partner signed or filed in an automatic county that no longer appear on that county's list, but weren't marked Paid.
export function unreported(cases: Case[], discovery: Discovery) {
  return cases.filter(s => {
    if (!['Agreement signed', 'Claim filed'].includes(String(s.claimStage))) return false;
    const county = discovery.counties?.[String(s.c)];
    if (county?.status !== 'ok' || county.stale || !county.records?.length) return false;
    return !county.records.some(r => key(r.taxDeedId) === key(s.caseNo));
  }).map(s => ({ county: s.c, caseNo: s.caseNo, owner: s.owner, stage: s.claimStage, amount: Math.max(0, Number(s.sale) - Number(s.debt || 0)) }));
}
