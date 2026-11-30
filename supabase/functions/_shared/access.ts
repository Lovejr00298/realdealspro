// Who may run paid BatchData lookups: the app owner (OUTREACH_ALLOWED_EMAILS) without a monthly cap, and subscribers within a monthly allowance.
type Db = { from: (t: string) => any };
type Kind = 'skip' | 'property';
const env = (k: string) => Deno.env.get(k) ?? '';
const NAMES: Record<Kind, string> = { skip: 'owner phone and email lookups', property: 'mortgage and equity lookups' };

export function monthlyAllowance(status: string | undefined, kind: Kind, get = env, plan?: string | null): number {
  const n = (k: string, d: number) => { const v = Number(get(k)); return get(k) !== '' && Number.isFinite(v) ? v : d; };
  if (status === 'active' && plan === 'partner') return kind === 'skip' ? n('PARTNER_SKIP_LOOKUPS', 25) : n('PARTNER_PROPERTY_LOOKUPS', 5);
  if (status === 'trialing') return kind === 'skip' ? n('TRIAL_SKIP_LOOKUPS', 10) : n('TRIAL_PROPERTY_LOOKUPS', 2);
  if (status === 'active') return kind === 'skip' ? n('PLAN_SKIP_LOOKUPS', 50) : n('PLAN_PROPERTY_LOOKUPS', 10);
  return 0;
}

export const monthStart = (now = new Date()) => new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1)).toISOString();

// Returns an error message, or null when the lookup may run. `db` is the caller's RLS-scoped client.
export async function lookupAccess(db: Db, user: { id: string; email?: string }, kind: Kind): Promise<string | null> {
  const owners = env('OUTREACH_ALLOWED_EMAILS').split(',').map(s => s.trim().toLowerCase()).filter(Boolean);
  if (owners.includes(String(user.email).toLowerCase())) return null;
  const { data: sub } = await db.from('subscriptions').select('status,plan').eq('user_id', user.id).maybeSingle();
  const allowance = monthlyAllowance(sub?.status, kind, env, sub?.plan);
  if (!allowance) return `Paid ${NAMES[kind]} come with a RealDealsPro subscription. Start your free trial in Settings → Subscription & billing.`;
  let q = db.from('skip_trace_lookups').select('id', { count: 'exact', head: true }).eq('user_id', user.id).gte('created_at', monthStart());
  q = kind === 'property' ? q.like('query_key', 'PROPERTY|%') : q.not('query_key', 'like', 'PROPERTY|%');
  const { count } = await q;
  if ((count ?? 0) >= allowance) return `You've used all ${allowance} ${NAMES[kind]} included this month. They reset on the 1st.`;
  return null;
}
