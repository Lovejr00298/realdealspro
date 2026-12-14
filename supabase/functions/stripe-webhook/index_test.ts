import { assert, assertEquals } from 'jsr:@std/assert@1';
import { configuredWebhookSecret, addonRowFromSubscription, topupCredits, partnerFeeId, rowFromSubscription, verify } from './index.ts';

async function sign(payload: string, secret: string, t: number) {
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const sig = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(`${t}.${payload}`));
  return [...new Uint8Array(sig)].map(x => x.toString(16).padStart(2, '0')).join('');
}

Deno.test('verify accepts a valid Stripe signature and rejects tampering or old timestamps', async () => {
  const t = 1_800_000_000, body = '{"id":"evt_1"}';
  const header = `t=${t},v1=${await sign(body, 'whsec_x', t)}`;
  assert(await verify(body, header, 'whsec_x', t));
  assert(!(await verify(body + ' ', header, 'whsec_x', t)));
  assert(!(await verify(body, header, 'whsec_y', t)));
  assert(!(await verify(body, header, 'whsec_x', t + 1000)));
});

Deno.test('rowFromSubscription maps status, dates and user', () => {
  const row = rowFromSubscription({ id: 'sub_1', customer: 'cus_1', status: 'trialing', metadata: { user_id: 'u1', plan: 'monthly' }, trial_end: 1_800_000_000, items: { data: [{ current_period_end: 1_800_000_000 }] } });
  assertEquals(row?.status, 'trialing');
  assertEquals(row?.trial_end, '2027-01-15T08:00:00.000Z');
  assertEquals(row?.current_period_end, '2027-01-15T08:00:00.000Z');
  assertEquals(rowFromSubscription({ id: 'sub_2', metadata: {} }), null);
});

Deno.test('partnerFeeId reads paid partner-share invoices only', () => {
  assertEquals(partnerFeeId({ type: 'invoice.paid', data: { object: { id: 'in_1', metadata: { partner_fee_id: '7' } } } }), 7);
  assertEquals(partnerFeeId({ type: 'invoice.created', data: { object: { metadata: { partner_fee_id: '7' } } } }), null);
  assertEquals(partnerFeeId({ type: 'invoice.paid', data: { object: { metadata: {} } } }), null);
});

Deno.test('topupCredits reads paid credit-pack sessions only', () => {
  const ev = (status: string, n: string) => ({ type: 'checkout.session.completed', data: { object: { id: 'cs_1', payment_status: status, metadata: { user_id: 'u1', topup_credits: n } } } });
  assertEquals(topupCredits(ev('paid', '100'))?.credits, 100);
  assertEquals(topupCredits(ev('unpaid', '100')), null);
  assertEquals(topupCredits(ev('paid', '7')), null);
});

Deno.test('addonRowFromSubscription keeps add-ons apart from the base plan row', () => {
  const pack = addonRowFromSubscription({ id: 'sub_9', status: 'active', cancel_at_period_end: true, metadata: { user_id: 'u1', addon: 'state_pack', addon_state: 'OH' }, items: { data: [{ current_period_end: 1_800_000_000 }] } });
  assertEquals([pack?.stripe_subscription_id, pack?.addon, pack?.state_code, pack?.status, pack?.cancel_at_period_end, pack?.current_period_end], ['sub_9', 'state_pack', 'OH', 'active', true, '2027-01-15T08:00:00.000Z']);
  assertEquals(addonRowFromSubscription({ id: 'sub_8', status: 'active', metadata: { user_id: 'u1', addon: 'all_states', addon_state: '' } })?.state_code, null);
  assertEquals(addonRowFromSubscription({ id: 'sub_7', status: 'active', metadata: { user_id: 'u1', addon: 'state_pack', addon_state: '' } }), null);
  assertEquals(addonRowFromSubscription({ id: 'sub_6', status: 'active', metadata: { user_id: 'u1', addon: 'other' } }), null);
  assertEquals(addonRowFromSubscription({ id: 'sub_5', status: 'active', metadata: { user_id: 'u1', plan: 'growth_monthly' } }), null);
});

Deno.test('legacy webhook setting validates signatures without bypassing a configured primary secret', async () => {
 const t=1_800_000_000,body='{"type":"diagnostic.noop"}';
 const legacyOnly=configuredWebhookSecret(k=>k==='STRIPE_WEBHOOK_KEY'?'  whsec_legacy  ':'');
 const header=`t=${t},v1=${await sign(body,'whsec_legacy',t)}`;
 assert(await verify(body,header,legacyOnly,t));
 const primary=configuredWebhookSecret(k=>k==='STRIPE_WEBHOOK_SECRET'?'whsec_primary':'whsec_legacy');
 assert(!(await verify(body,header,primary,t)));
 assert(!(await verify(body+' ',header,legacyOnly,t)));
 assertEquals(configuredWebhookSecret(()=>''),'');
});
