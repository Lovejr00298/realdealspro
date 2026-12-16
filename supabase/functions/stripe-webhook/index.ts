// Receives Stripe subscription events and mirrors them into public.subscriptions, and marks partner-share invoices paid. Deployed without JWT checks; Stripe signs each request.
import { createClient } from 'npm:@supabase/supabase-js@2.49.4';

const env = (k: string) => Deno.env.get(k) ?? '';
// Preserve the documented name, while supporting the existing deployment's legacy setting.
export const configuredWebhookSecret = (get = env) => get('STRIPE_WEBHOOK_SECRET').trim() || get('STRIPE_WEBHOOK_KEY').trim();
const hex = (b: ArrayBuffer) => [...new Uint8Array(b)].map(x => x.toString(16).padStart(2, '0')).join('');

export async function verify(payload: string, header: string, secret: string, now = Date.now() / 1000, tolerance = 300) {
  const parts = Object.groupBy(header.split(',').map(p => p.split('=')), ([k]) => k);
  const t = Number(parts.t?.[0]?.[1]);
  const sigs = (parts.v1 ?? []).map(([, v]) => v);
  if (!t || !sigs.length || Math.abs(now - t) > tolerance) return false;
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const expected = hex(await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(`${t}.${payload}`)));
  return sigs.some(s => s.length === expected.length && [...s].every((c, i) => c === expected[i]));
}

type Obj = Record<string, any>;
const iso = (s: unknown) => (typeof s === 'number' && s > 0 ? new Date(s * 1000).toISOString() : null);

export function rowFromSubscription(s: Obj) {
  const userId = s.metadata?.user_id;
  if (!userId) return null;
  return {
    user_id: userId,
    stripe_customer_id: typeof s.customer === 'string' ? s.customer : s.customer?.id,
    stripe_subscription_id: s.id,
    status: s.status,
    plan: s.metadata?.plan ?? null,
    trial_end: iso(s.trial_end),
    current_period_end: iso(s.current_period_end ?? s.items?.data?.[0]?.current_period_end),
    cancel_at_period_end: Boolean(s.cancel_at_period_end),
    updated_at: new Date().toISOString(),
  };
}

// Expansion add-ons are separate Stripe subscriptions; they go to subscription_addons so they never overwrite the base plan row.
export function addonRowFromSubscription(s: Obj) {
  const addon = s.metadata?.addon;
  const userId = s.metadata?.user_id;
  if (!['state_pack', 'all_states'].includes(addon) || !userId) return null;
  const state = String(s.metadata?.addon_state ?? '');
  if (addon === 'state_pack' && !/^[A-Z]{2}$/.test(state)) return null;
  return {
    stripe_subscription_id: s.id,
    user_id: userId,
    addon,
    state_code: addon === 'state_pack' ? state : null,
    status: s.status,
    current_period_end: iso(s.current_period_end ?? s.items?.data?.[0]?.current_period_end),
    cancel_at_period_end: Boolean(s.cancel_at_period_end),
    updated_at: new Date().toISOString(),
  };
}

// Partner-share invoices carry metadata.partner_fee_id; invoice.paid marks the share paid.
export function topupCredits(event: Obj) {
  const s = event?.data?.object;
  const n = Number(s?.metadata?.topup_credits);
  return event?.type === 'checkout.session.completed' && s?.payment_status === 'paid' && s?.metadata?.user_id && [100, 500].includes(n)
    ? { user_id: s.metadata.user_id as string, credits: n, source: 'topup', stripe_session_id: s.id as string } : null;
}

export function partnerFeeId(event: Obj) {
  const id = Number(event?.data?.object?.metadata?.partner_fee_id);
  return event?.type === 'invoice.paid' && Number.isSafeInteger(id) && id > 0 ? id : null;
}

if (import.meta.main) Deno.serve(async req => {
  if (req.method !== 'POST') return new Response('POST only', { status: 405 });
  const payload = await req.text();
  const secret = configuredWebhookSecret();
  if (!secret || !(await verify(payload, req.headers.get('stripe-signature') ?? '', secret))) {
    return new Response('Bad signature', { status: 400 });
  }
  const event = JSON.parse(payload);
  const session=event.data?.object;
  const reservation=session?.metadata?.founder_reservation;
  if(reservation&&['checkout.session.completed','checkout.session.async_payment_succeeded','checkout.session.expired','checkout.session.async_payment_failed'].includes(event.type)){
    const state=event.type==='checkout.session.expired'||event.type==='checkout.session.async_payment_failed'?'expired':session.payment_status==='paid'?'paid':null;
    if(state){
      const db=createClient(env('SUPABASE_URL'),env('SUPABASE_SERVICE_ROLE_KEY'));
      const {error}=await db.rpc('v8_finish_checkout',{p_id:reservation,p_session:session.id,p_user:session.metadata.user_id,p_state:state});
      if(error)return Response.json({error:'Checkout reconciliation failed'},{status:500});
    }
    return Response.json({ok:true,checkout:state??'awaiting payment'});
  }
  const feeId = partnerFeeId(event);
  if (feeId) {
    const db = createClient(env('SUPABASE_URL'), env('SUPABASE_SERVICE_ROLE_KEY'));
    const { error } = await db.from('partner_fees').update({ status: 'paid' }).eq('id', feeId).eq('stripe_invoice_id', event.data.object.id);
    return error ? Response.json({ error: error.message }, { status: 500 }) : Response.json({ ok: true, partner_fee: feeId });
  }
  const topup = topupCredits(event);
  if (topup) {
    const db = createClient(env('SUPABASE_URL'), env('SUPABASE_SERVICE_ROLE_KEY'));
    const { error } = await db.from('lookup_credits').upsert(topup, { onConflict: 'stripe_session_id', ignoreDuplicates: true });
    return error ? Response.json({ error: error.message }, { status: 500 }) : Response.json({ ok: true, credits: topup.credits });
  }
  if (!String(event.type).startsWith('customer.subscription.')) return Response.json({ ignored: event.type });
  if (event.data.object?.metadata?.addon) {
    const addon = addonRowFromSubscription(event.data.object);
    if (!addon) return Response.json({ ignored: 'invalid add-on metadata' });
    const db = createClient(env('SUPABASE_URL'), env('SUPABASE_SERVICE_ROLE_KEY'));
    const { error } = await db.from('subscription_addons').upsert(addon, { onConflict: 'stripe_subscription_id' });
    return error ? Response.json({ error: error.message }, { status: 500 }) : Response.json({ ok: true, addon: addon.addon, status: addon.status });
  }
  const row = rowFromSubscription(event.data.object);
  if (!row) return Response.json({ ignored: 'no user_id metadata' });
  const db = createClient(env('SUPABASE_URL'), env('SUPABASE_SERVICE_ROLE_KEY'));
  const { error } = await db.from('subscriptions').upsert(row, { onConflict: 'user_id' });
  if (error) return Response.json({ error: error.message }, { status: 500 });
  const agency = String(row.plan ?? '').startsWith('agency') && ['active', 'trialing', 'past_due'].includes(row.status);
  await db.from('tenants').update({ seat_limit: agency ? 6 : 1 }).eq('owner_id', row.user_id);
  return Response.json({ ok: true, status: row.status });
});
