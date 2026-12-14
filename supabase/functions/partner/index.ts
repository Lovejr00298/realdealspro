// Partner plan: accept the partner agreement (unlocks free access), report fees collected on Paid cases, and bill the owner's share through Stripe.
import { createClient } from 'npm:@supabase/supabase-js@2.49.4';
import { stripe } from '../billing/index.ts';
import { AGREEMENT_VERSION, amountDue, sharePct } from '../_shared/partner.ts';

const env = (k: string) => Deno.env.get(k) ?? '';
const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};
const reply = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors, 'Content-Type': 'application/json' } });
const PAID = ['active', 'trialing', 'past_due'];

export const caseKey = (county: unknown, caseNo: unknown) => `${String(county ?? '').trim()}|${String(caseNo ?? '').trim()}`.toUpperCase();

export function checkAcceptance(body: { full_name?: unknown; version?: unknown; agree?: unknown }) {
  if (body.version !== AGREEMENT_VERSION) return 'The partner agreement was updated. Reload the app and read the current version.';
  if (body.agree !== true) return 'Check the box to accept the partner agreement.';
  const name = String(body.full_name ?? '').trim();
  if (name.length < 2 || name.length > 200) return 'Type your full legal name to sign.';
  return null;
}

type Db = { from: (t: string) => any };
async function invoice(db: Db, user: { id: string; email?: string }, row: { id: number; case_key: string; share_pct: number; amount_due: number }) {
  if (!env('STRIPE_SECRET_KEY') || row.amount_due <= 0) return null;
  const { data: sub } = await db.from('subscriptions').select('stripe_customer_id').eq('user_id', user.id).maybeSingle();
  let customer = sub?.stripe_customer_id as string | undefined;
  if (!customer) {
    customer = (await stripe('customers', { email: user.email, metadata: { user_id: user.id } })).id as string;
    await db.from('subscriptions').update({ stripe_customer_id: customer }).eq('user_id', user.id);
  }
  await stripe('invoiceitems', { customer, currency: 'usd', amount: Math.round(row.amount_due * 100), description: `SQPR EquitySurplusPro partner share (${row.share_pct}%) of your fee on case ${row.case_key}` });
  const inv = await stripe('invoices', { customer, collection_method: 'send_invoice', days_until_due: 14, pending_invoice_items_behavior: 'include', metadata: { partner_fee_id: row.id, user_id: user.id } });
  await stripe(`invoices/${inv.id}/send`, {});
  return inv.id as string;
}

if (import.meta.main) Deno.serve(async req => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors });
  if (req.method !== 'POST') return reply(405, { error: 'POST only.' });
  const auth = createClient(env('SUPABASE_URL'), env('SUPABASE_ANON_KEY'), { global: { headers: { Authorization: req.headers.get('Authorization') ?? '' } } });
  const { data: { user } } = await auth.auth.getUser();
  if (!user) return reply(401, { error: 'Sign in first.' });
  let body: Record<string, unknown>;
  try { body = await req.json(); } catch { return reply(400, { error: 'Invalid request.' }); }
  const db = createClient(env('SUPABASE_URL'), env('SUPABASE_SERVICE_ROLE_KEY'));
  const share = sharePct();
  const { data: sub } = await db.from('subscriptions').select('status,plan').eq('user_id', user.id).maybeSingle();

  if (body.action === 'accept') {
    const problem = checkAcceptance(body);
    if (problem) return reply(400, { error: problem });
    if (sub && PAID.includes(sub.status) && !['comp', 'partner'].includes(sub.plan ?? '')) return reply(409, { error: 'You already have a paid plan. Cancel it under Manage billing before switching to the partner plan.' });
    const { error: e1 } = await db.from('partner_agreements').insert({
      user_id: user.id, email: user.email ?? null, version: AGREEMENT_VERSION, full_name: String(body.full_name).trim(), share_pct: share,
      ip: (req.headers.get('x-forwarded-for') ?? '').split(',')[0].trim() || null, user_agent: (req.headers.get('user-agent') ?? '').slice(0, 300),
    });
    if (e1) return reply(502, { error: e1.message });
    const { error: e2 } = await db.from('subscriptions').upsert({ user_id: user.id, status: 'active', plan: 'partner', updated_at: new Date().toISOString() }, { onConflict: 'user_id' });
    if (e2) return reply(502, { error: e2.message });
    const { data: starter } = await db.from('lookup_credits').select('id').eq('user_id', user.id).eq('source', 'partner_starter').maybeSingle();
    if (!starter) await db.from('lookup_credits').insert({ user_id: user.id, credits: 5, source: 'partner_starter' });
    return reply(200, { message: `Welcome, partner. Your access is unlocked, with 5 free starter reveals. You'll share ${share}% of each fee you collect.` });
  }

  if (body.action === 'report') {
    if (sub?.plan !== 'partner') return reply(200, { skipped: true });
    const fee = Number(body.fee_collected);
    if (!Number.isFinite(fee) || fee < 0 || fee > 10_000_000) return reply(400, { error: 'Enter the fee you collected, in dollars.' });
    const key = caseKey(body.county, body.case_no);
    if (key === '|') return reply(400, { error: 'Missing case number.' });
    const { data: prior } = await db.from('partner_fees').select('status').eq('user_id', user.id).eq('case_key', key).maybeSingle();
    if (prior && prior.status !== 'due') return reply(409, { error: 'This case was already reported and billed.' });
    const row = { user_id: user.id, case_key: key, county: String(body.county ?? '').slice(0, 100), owner_name: String(body.owner ?? '').slice(0, 200), fee_collected: fee, share_pct: share, amount_due: amountDue(fee, share), status: 'due' };
    const { data: saved, error } = await db.from('partner_fees').upsert(row, { onConflict: 'user_id,case_key' }).select('id,case_key,share_pct,amount_due').single();
    if (error) return reply(502, { error: error.message });
    try {
      const id = await invoice(db, user, saved);
      if (id) await db.from('partner_fees').update({ status: 'invoiced', stripe_invoice_id: id }).eq('id', saved.id);
      return reply(200, { amount_due: saved.amount_due, invoiced: !!id, message: `Recorded. Partner share: $${saved.amount_due.toFixed(2)} (${share}% of $${fee.toFixed(2)}).` + (id ? ' An invoice was emailed to you.' : " You'll receive an invoice by email.") });
    } catch (e) {
      return reply(200, { amount_due: saved.amount_due, invoiced: false, message: `Recorded. Partner share: $${saved.amount_due.toFixed(2)}. Invoice will follow (${(e as Error).message}).` });
    }
  }

  const [{ data: agreement }, { data: fees }] = await Promise.all([
    db.from('partner_agreements').select('version,full_name,email,ip,share_pct,accepted_at').eq('user_id', user.id).order('accepted_at', { ascending: false }).limit(1).maybeSingle(),
    db.from('partner_fees').select('case_key,fee_collected,share_pct,amount_due,status,created_at').eq('user_id', user.id).order('created_at', { ascending: false }),
  ]);
  return reply(200, { version: AGREEMENT_VERSION, share, plan: sub?.plan ?? null, status: sub?.status ?? 'none', agreement, fees: fees ?? [] });
});
