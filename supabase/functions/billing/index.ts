// Stripe Checkout (free trial) and Customer Portal for SQPR EquitySurplusPro subscriptions. The Stripe key lives only in Supabase secrets.
import { createClient } from 'npm:@supabase/supabase-js@2.49.4';

const env = (k: string) => Deno.env.get(k) ?? '';
const APP = 'https://realdeals.proverifyfield.com';
const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};
const reply = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors, 'Content-Type': 'application/json' } });

export type Plan = { name: string; cents: number; interval: 'month' | 'year'; setup: number };
import { plans } from '../_shared/founder-prices.ts';
export { plans } from '../_shared/founder-prices.ts';
export const TOPUPS: Record<string, { cents: number; credits: number }> = { topup_100: { cents: 4500, credits: 100 }, topup_500: { cents: 17500, credits: 500 } };
export const BASE_STATES = ['FL', 'GA', 'NC', 'SC'];
export const ADDONS: Record<string, { addon: 'state_pack' | 'all_states'; name: string; cents: number }> = {
  addon_state_pack: { addon: 'state_pack', name: 'SQPR EquitySurplusPro™ Extra Active State Pack', cents: 3900 },
  addon_all_states: { addon: 'all_states', name: 'SQPR EquitySurplusPro™ All Active Expansion States Pass', cents: 9700 },
};
type ExpansionState = { code: string; name: string };
type OwnedAddon = { addon: string; state_code: string | null; status: string };
const LIVE = ['active', 'trialing', 'past_due'];
export const expansionOnly = (rows: ExpansionState[]) => rows.filter(s => /^[A-Z]{2}$/.test(s.code) && !BASE_STATES.includes(s.code));

// Add-ons stay unavailable until a state outside FL, GA, NC and SC has an ACTIVE county, and they attach to a live base plan.
export function addonProblem(key: string, state: string, active: ExpansionState[], sub: { status?: string } | null, owned: OwnedAddon[]) {
  const a = ADDONS[key];
  if (!a) return { status: 400, error: 'Unknown add-on.' };
  const live = expansionOnly(active);
  if (!live.length) return { status: 403, error: 'Expansion add-ons unlock once a state outside FL, GA, NC and SC is active.' };
  if (!LIVE.includes(sub?.status ?? '')) return { status: 403, error: 'Start a base plan first. Add-ons attach to an active subscription.' };
  const mine = owned.filter(o => LIVE.includes(o.status));
  if (mine.some(o => o.addon === 'all_states')) return { status: 409, error: 'Your All Active Expansion States Pass already covers every active expansion state.' };
  if (a.addon === 'state_pack') {
    if (!live.some(s => s.code === state)) return { status: 400, error: 'Pick an active expansion state.' };
    if (mine.some(o => o.addon === 'state_pack' && o.state_code === state)) return { status: 409, error: 'You already have a State Pack for that state.' };
  }
  return null;
}

export function addonParams(key: string, state: string, active: ExpansionState[], user: { id: string; email?: string }, customer: string | null) {
  const a = ADDONS[key];
  const live = expansionOnly(active);
  const label = a.addon === 'state_pack' ? `${a.name}: ${live.find(s => s.code === state)?.name ?? state}` : a.name;
  const metadata = { user_id: user.id, addon: a.addon, addon_state: a.addon === 'state_pack' ? state : '', consent_version: CONSENT_VERSION };
  return {
    mode: 'subscription', client_reference_id: user.id, customer: customer ?? undefined, customer_email: customer ? undefined : user.email,
    line_items: [{ quantity: 1, price_data: { currency: 'usd', unit_amount: a.cents, recurring: { interval: 'month' }, product_data: { name: label } } }],
    metadata, subscription_data: { metadata },
    success_url: `${APP}/?billing=success`, cancel_url: `${APP}/?billing=addons`,
  };
}
export const trialDays = () => Math.max(0, Number(env('TRIAL_DAYS') || 0));
export const CONSENT_VERSION = '2026-12-16';
export const CONSENT_TEXT = 'I agree to the SQPR EquitySurplusPro™ (operated by SQPR FIELD SOLUTIONS LLC) Terms of Service, the displayed recurring price and applicable one-time Setup & Activation Fee for monthly plans. Annual plans waive the setup fee and include 2 months free. Setup fees and consumed lookup credits are non-refundable upon activation, subject to applicable law. I may cancel before the next renewal date to stop future charges.';
export const checkConsent = (b: { agree_terms?: unknown; consent_version?: unknown }) =>
  b.agree_terms === true && b.consent_version === CONSENT_VERSION ? null : 'Check the box to agree to the setup fee and subscription terms before checkout.';

// Stripe's API takes form-encoded nested keys, e.g. line_items[0][price_data][currency]=usd.
export function form(data: Record<string, unknown>, prefix = ''): string[] {
  return Object.entries(data).flatMap(([k, v]) => {
    const key = prefix ? `${prefix}[${k}]` : k;
    if (v === undefined || v === null) return [];
    if (typeof v === 'object') return form(v as Record<string, unknown>, key);
    return [`${encodeURIComponent(key)}=${encodeURIComponent(String(v))}`];
  });
}

export function checkoutParams(plan: Plan, planKey: string, user: { id: string; email?: string }, customer: string | null, trial: number, reservation?: {id:string; rate:string; expires_at:number}) {
  return {
    mode: 'subscription',
    client_reference_id: user.id,
    customer: customer ?? undefined,
    customer_email: customer ? undefined : user.email,
    line_items: [
      { quantity: 1, price_data: { currency: 'usd', unit_amount: plan.cents, recurring: { interval: plan.interval }, product_data: { name: plan.name } } },
      ...(plan.setup ? [{ quantity: 1, price_data: { currency: 'usd', unit_amount: plan.setup, product_data: { name: 'SQPR FIELD SOLUTIONS LLC — Setup & Activation Fee (one-time, non-refundable)' } } }] : []),
    ],
    metadata: { user_id: user.id, plan: planKey, consent_version: CONSENT_VERSION, ...(reservation ? { founder_reservation:reservation.id, rate:reservation.rate } : {}) },
    subscription_data: { metadata: { user_id: user.id, plan: planKey, consent_version: CONSENT_VERSION, ...(reservation ? { founder_reservation:reservation.id, rate:reservation.rate } : {}) }, ...(trial ? { trial_period_days: trial } : {}) },
    ...(reservation ? { expires_at:reservation.expires_at } : {allow_promotion_codes:'true'}),
    success_url: `${APP}/?billing=success`,
    cancel_url: `${APP}/pricing.html`,
  };
}

export function topupParams(key: string, user: { id: string; email?: string }, customer: string | null) {
  const t = TOPUPS[key];
  return {
    mode: 'payment', client_reference_id: user.id, customer: customer ?? undefined, customer_email: customer ? undefined : user.email,
    line_items: [{ quantity: 1, price_data: { currency: 'usd', unit_amount: t.cents, product_data: { name: `SQPR EquitySurplusPro™ lookup credits (${t.credits})` } } }],
    metadata: { user_id: user.id, topup_credits: String(t.credits) },
    success_url: `${APP}/?billing=success`, cancel_url: `${APP}/pricing.html`,
  };
}

export async function stripe(path: string, body: Record<string, unknown>, idempotency?:string) {
  const r = await fetch('https://api.stripe.com/v1/' + path, {
    method: 'POST',
    headers: { Authorization: 'Bearer ' + env('STRIPE_SECRET_KEY'), 'Content-Type': 'application/x-www-form-urlencoded', ...(idempotency?{'Idempotency-Key':idempotency}:{}) },
    body: form(body).join('&'),
  });
  const data = await r.json();
  if (!r.ok) throw Error(data?.error?.message || 'Stripe request failed.');
  return data;
}

if (import.meta.main) Deno.serve(async req => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors });
  if (req.method !== 'POST') return reply(405, { error: 'POST only.' });
  const auth = createClient(env('SUPABASE_URL'), env('SUPABASE_ANON_KEY'), { global: { headers: { Authorization: req.headers.get('Authorization') ?? '' } } });
  const { data: { user } } = await auth.auth.getUser();
  if (!user) return reply(401, { error: 'Sign in first.' });
  if (!env('STRIPE_SECRET_KEY')) return reply(503, { error: "Billing isn't connected yet. The app owner needs to add the Stripe key." });
  let body: { action?: string; plan?: string; state?: string; agree_terms?: unknown; consent_version?: unknown; rate?: string };
  try { body = await req.json(); } catch { return reply(400, { error: 'Invalid request.' }); }
  const db = createClient(env('SUPABASE_URL'), env('SUPABASE_SERVICE_ROLE_KEY'));
  const { data: sub } = await db.from('subscriptions').select('stripe_customer_id,status,plan').eq('user_id', user.id).maybeSingle();
  try {
    if (body.action === 'portal') {
      if (!sub?.stripe_customer_id) return reply(400, { error: 'No subscription yet. Start a free trial first.' });
      const s = await stripe('billing_portal/sessions', { customer: sub.stripe_customer_id, return_url: `${APP}/` });
      return reply(200, { url: s.url });
    }
    const legacy: Record<string, string> = { monthly: 'starter_monthly', yearly: 'starter_yearly' };
    const key = legacy[body.plan ?? ''] ?? body.plan ?? 'starter_monthly';
    const consent = checkConsent(body);
    if (consent) return reply(400, { error: consent });
    let active: ExpansionState[] = [];
    if (ADDONS[key]) {
      const { data: rows, error: e1 } = await db.rpc('active_expansion_states');
      const { data: owned, error: e2 } = await db.from('subscription_addons').select('addon,state_code,status').eq('user_id', user.id);
      if (e1 || e2) return reply(502, { error: (e1 ?? e2)!.message });
      active = rows ?? [];
      const problem = addonProblem(key, String(body.state ?? ''), active, sub, owned ?? []);
      if (problem) return reply(problem.status, { error: problem.error });
    }
    const { error: logged } = await db.from('checkout_consents').insert({ user_id: user.id, plan: key, consent_version: CONSENT_VERSION, consent_text: CONSENT_TEXT,
      ip: (req.headers.get('x-forwarded-for') ?? '').split(',')[0].trim() || null, user_agent: (req.headers.get('user-agent') ?? '').slice(0, 300) });
    if (logged) return reply(502, { error: logged.message });
    if (ADDONS[key]) {
      const s = await stripe('checkout/sessions', addonParams(key, String(body.state ?? ''), active, user, sub?.stripe_customer_id ?? null));
      return reply(200, { url: s.url });
    }
    if (TOPUPS[key]) {
      const s = await stripe('checkout/sessions', topupParams(key, user, sub?.stripe_customer_id ?? null));
      return reply(200, { url: s.url });
    }
    const plan = plans(body.rate==='retail'?'retail':'founder')[key];
    if (!plan) return reply(400, { error: 'Unknown plan.' });
    if (['active', 'trialing', 'past_due'].includes(sub?.status ?? '') && !['comp', 'partner'].includes(sub?.plan ?? '')) return reply(409, { error: 'You already have a subscription. Use Manage billing.' });
    if (!['founder','retail'].includes(body.rate??'')) return reply(409,{error:'Refresh pricing and select the displayed launch or retail rate.'});
    const {data:reservation,error:reserveError}=await db.rpc('v8_reserve_checkout',{p_user:user.id,p_plan:key,p_rate:body.rate});
    if(reserveError||!reservation?.id)return reply(409,{error:reserveError?.message||reservation?.error||'Checkout availability unavailable. Refresh pricing.'});
    if(reservation.url) return reply(200,{url:reservation.url});
    const s = await stripe('checkout/sessions', checkoutParams(plan, key, user, sub?.stripe_customer_id ?? null, 0, reservation),'rdp-launch-'+reservation.id);
    const {error:attach}=await db.rpc('v8_attach_checkout',{p_id:reservation.id,p_session:s.id,p_url:s.url});
    if(attach)throw Error('Checkout was reserved but could not be linked. Retry the same plan; no duplicate checkout will be created.');

    return reply(200, { url: s.url });
  } catch (e) {
    return reply(502, { error: (e as Error).message });
  }
});
