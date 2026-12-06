import { assert, assertEquals } from 'jsr:@std/assert@1';
import { checkConsent, checkoutParams, CONSENT_VERSION, form, plans, topupParams } from './index.ts';

Deno.test('form encodes nested Stripe params', () => {
  assertEquals(form({ a: { b: [1, { c: 'x y' }] } }), ['a%5Bb%5D%5B0%5D=1', 'a%5Bb%5D%5B1%5D%5Bc%5D=x%20y']);
});

Deno.test('monthly tiers add a one-time setup fee; yearly tiers waive it', () => {
  const m = checkoutParams(plans().growth_monthly, 'growth_monthly', { id: 'u1', email: 'a@b.co' }, null, 0);
  assertEquals(m.line_items.length, 2);
  assertEquals(m.line_items[1].price_data.unit_amount, 24900);
  assertEquals(m.subscription_data.metadata.plan, 'growth_monthly');
  const y = checkoutParams(plans().agency_yearly, 'agency_yearly', { id: 'u1' }, 'cus_1', 0);
  assertEquals(y.line_items.length, 1);
  assertEquals([y.customer, y.line_items[0].price_data.unit_amount], ['cus_1', 697000]);
  assertEquals([plans().starter_monthly.cents, plans().starter_monthly.setup, plans().agency_monthly.setup], [12700, 14900, 79900]);
});

Deno.test('consent box and version are required', () => {
  assertEquals(checkConsent({ agree_terms: true, consent_version: CONSENT_VERSION }), null);
  assert(checkConsent({ agree_terms: 'true', consent_version: CONSENT_VERSION }));
  assert(checkConsent({ agree_terms: true, consent_version: 'old' }));
});

Deno.test('top-up packs are one-time payments carrying credits', () => {
  const t = topupParams('topup_500', { id: 'u1', email: 'a@b.co' }, null);
  assertEquals([t.mode, t.metadata.topup_credits, t.line_items[0].price_data.unit_amount], ['payment', '500', 17500]);
});
