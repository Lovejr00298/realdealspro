// Who may run paid BatchData lookups: the app owner (OUTREACH_ALLOWED_EMAILS) without a monthly cap, and subscribers within a monthly allowance.
type Db = { from: (t: string) => any; rpc: (fn: string, args?: Record<string, unknown>) => any };
type Kind = 'skip' | 'property';
const env = (k: string) => Deno.env.get(k) ?? '';
const NAMES: Record<Kind, string> = { skip: 'owner phone and email lookups', property: 'mortgage and equity lookups' };

// Monthly lookups by tier; plan keys look like 'starter_monthly'. Legacy monthly/yearly/comp keep 50/10.
export const TIER_LOOKUPS: Record<string, [number, number]> = { partner: [25, 5], starter: [100, 10], growth: [350, 50], agency: [750, 100] };
export const tierOf = (plan?: string | null) => String(plan ?? '').split('_')[0];

export function monthlyAllowance(status: string | undefined, kind: Kind, get = env, plan?: string | null): number {
  const n = (k: string, d: number) => { const v = Number(get(k)); return get(k) !== '' && Number.isFinite(v) ? v : d; };
  const tier = tierOf(plan);
  if (status === 'active' && TIER_LOOKUPS[tier]) return n(`${tier.toUpperCase()}_${kind === 'skip' ? 'SKIP' : 'PROPERTY'}_LOOKUPS`, TIER_LOOKUPS[tier][kind === 'skip' ? 0 : 1]);
  if (status === 'trialing') return kind === 'skip' ? n('TRIAL_SKIP_LOOKUPS', 10) : n('TRIAL_PROPERTY_LOOKUPS', 2);
  if (status === 'active') return kind === 'skip' ? n('PLAN_SKIP_LOOKUPS', 50) : n('PLAN_PROPERTY_LOOKUPS', 10);
  return 0;
}

export const monthStart = (now = new Date()) => new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1)).toISOString();

// Returns an error message, or null when the lookup may run. `db` is the caller's RLS-scoped client.
// Over the monthly allowance, a purchased credit is used (and recorded) if the balance allows.
export async function lookupAccess(db: Db, user: { id: string; email?: string }, kind: Kind): Promise<string | null> {
  const owners = env('OUTREACH_ALLOWED_EMAILS').split(',').map(s => s.trim().toLowerCase()).filter(Boolean);
  if (owners.includes(String(user.email).toLowerCase())) return null;
  const { data: plans } = await db.rpc('my_plan');
  const sub = Array.isArray(plans) ? plans[0] : null;
  const allowance = monthlyAllowance(sub?.status, kind, env, sub?.plan);
  let used = 0;
  if (sub?.shared || tierOf(sub?.plan) === 'agency') {
    const { data } = await db.rpc('tenant_lookup_count', { property: kind === 'property', since: monthStart() });
    used = Number(data ?? 0);
  } else {
    let q = db.from('skip_trace_lookups').select('id', { count: 'exact', head: true }).eq('user_id', user.id).gte('created_at', monthStart());
    q = kind === 'property' ? q.like('query_key', 'PROPERTY|%') : q.not('query_key', 'like', 'PROPERTY|%');
    used = (await q).count ?? 0;
  }
  if (allowance && used < allowance) return null;
  const { data: balance } = await db.rpc('credit_balance');
  if (Number(balance ?? 0) > 0) {
    const { error } = await db.from('lookup_credit_uses').insert({ user_id: user.id, kind });
    if (!error) return null;
  }
  if (!allowance) return `Paid ${NAMES[kind]} come with a RealDealsPro plan or a lookup credit pack. See Settings → Subscription & billing.`;
  return `You've used all ${allowance} ${NAMES[kind]} included this month. They reset on the 1st, or buy a credit pack in Settings → Subscription & billing.`;
}
