// Stripe Checkout (free trial) and Customer Portal for RealDealsPro subscriptions. The Stripe key lives only in Supabase secrets.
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

export type Plan = { name: string; cents: number; interval: 'month' | 'year' };
export const plans = (): Record<string, Plan> => ({
  monthly: { name: 'RealDealsPro Monthly', cents: Number(env('PLAN_MONTHLY_CENTS')) || 6900, interval: 'month' },
  yearly: { name: 'RealDealsPro Yearly', cents: Number(env('PLAN_YEARLY_CENTS')) || 69000, interval: 'year' },
});
export const trialDays = () => Math.max(0, Number(env('TRIAL_DAYS') || 7));

// Stripe's API takes form-encoded nested keys, e.g. line_items[0][price_data][currency]=usd.
export function form(data: Record<string, unknown>, prefix = ''): string[] {
  return Object.entries(data).flatMap(([k, v]) => {
    const key = prefix ? `${prefix}[${k}]` : k;
    if (v === undefined || v === null) return [];
    if (typeof v === 'object') return form(v as Record<string, unknown>, key);
    return [`${encodeURIComponent(key)}=${encodeURIComponent(String(v))}`];
  });
}

export function checkoutParams(plan: Plan, planKey: string, user: { id: string; email?: string }, customer: string | null, trial: number) {
  return {
    mode: 'subscription',
    client_reference_id: user.id,
    customer: customer ?? undefined,
    customer_email: customer ? undefined : user.email,
    line_items: [{ quantity: 1, price_data: { currency: 'usd', unit_amount: plan.cents, recurring: { interval: plan.interval }, product_data: { name: plan.name } } }],
    subscription_data: { metadata: { user_id: user.id, plan: planKey }, ...(trial ? { trial_period_days: trial } : {}) },
    allow_promotion_codes: 'true',
    success_url: `${APP}/?billing=success`,
    cancel_url: `${APP}/pricing.html`,
  };
}

export async function stripe(path: string, body: Record<string, unknown>) {
  const r = await fetch('https://api.stripe.com/v1/' + path, {
    method: 'POST',
    headers: { Authorization: 'Bearer ' + env('STRIPE_SECRET_KEY'), 'Content-Type': 'application/x-www-form-urlencoded' },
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
  let body: { action?: string; plan?: string };
  try { body = await req.json(); } catch { return reply(400, { error: 'Invalid request.' }); }
  const db = createClient(env('SUPABASE_URL'), env('SUPABASE_SERVICE_ROLE_KEY'));
  const { data: sub } = await db.from('subscriptions').select('stripe_customer_id,status,plan').eq('user_id', user.id).maybeSingle();
  try {
    if (body.action === 'portal') {
      if (!sub?.stripe_customer_id) return reply(400, { error: 'No subscription yet. Start a free trial first.' });
      const s = await stripe('billing_portal/sessions', { customer: sub.stripe_customer_id, return_url: `${APP}/` });
      return reply(200, { url: s.url });
    }
    const plan = plans()[body.plan ?? 'monthly'];
    if (!plan) return reply(400, { error: 'Unknown plan.' });
    if (['active', 'trialing', 'past_due'].includes(sub?.status ?? '') && !['comp', 'partner'].includes(sub?.plan ?? '')) return reply(409, { error: 'You already have a subscription. Use Manage billing.' });
    const s = await stripe('checkout/sessions', checkoutParams(plan, body.plan ?? 'monthly', user, sub?.stripe_customer_id ?? null, sub?.stripe_customer_id ? 0 : trialDays()));
    return reply(200, { url: s.url });
  } catch (e) {
    return reply(502, { error: (e as Error).message });
  }
});
