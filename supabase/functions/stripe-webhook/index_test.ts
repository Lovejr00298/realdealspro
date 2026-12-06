import { assert, assertEquals } from 'jsr:@std/assert@1';
import { topupCredits, partnerFeeId, rowFromSubscription, verify } from './index.ts';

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
