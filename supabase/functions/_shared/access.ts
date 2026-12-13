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
  const {data,error}=await db.rpc('v7_lookup_usage');
  if(error)return 'Lookup credit service unavailable. No provider request was made.';
  return Number(data?.remaining)>0||Number(data?.credits)>0||data?.plan==='partner' ? null : 'No lookup credits remain. Upgrade or add credits in Settings → Subscription & billing.';
}

// V7 reservations are obtained only after request validation/cache checks and directly before the provider call.
export async function reserveLookup(db: Db,user: {id:string;email?:string},kind: Kind,key: string) {
  if(env('OUTREACH_ALLOWED_EMAILS').split(',').map(s=>s.trim().toLowerCase()).includes(String(user.email).toLowerCase()))return {id:null,error:null};
  const {data,error}=await db.rpc('v7_reserve_lookup',{p_kind:kind,p_key:key});
  return {id:data?.reservation_id??null,error:error?'Lookup credit service unavailable; no provider request was made.':data?.allowed?null:data?.error||'Lookup allowance exhausted.'};
}
export async function finishLookup(db: Db,id: string|null,status: 'completed'|'failed') {if(id)await db.rpc('v7_finish_lookup',{p_id:id,p_status:status});}
export async function featureAccess(db: Db,user: {email?:string},feature: string): Promise<string|null> {
  if(env('OUTREACH_ALLOWED_EMAILS').split(',').map(s=>s.trim().toLowerCase()).includes(String(user.email).toLowerCase()))return null;
  const {data,error}=await db.rpc('my_plan');const plan=Array.isArray(data)?data[0]:null;
  const ranks:Record<string,number>={partner:0,starter:1,growth:2,agency:3,comp:1};const needed=feature==='inspection_bridge'?3:feature==='digest'||feature==='claim_packet'?1:2;
  return !error&&plan?.status==='active'&&(ranks[tierOf(plan.plan)]??-1)>=needed?null:'This feature requires '+(needed===3?'Agency':needed===2?'Growth / Dialer Pro':'Starter Pro')+' or higher.';
}
