import { assert, assertEquals } from 'jsr:@std/assert@1';
import { addonParams, addonProblem, ADDONS, checkConsent, checkoutParams, CONSENT_VERSION, form, plans, topupParams } from './index.ts';

Deno.test('form encodes nested Stripe params', () => {
  assertEquals(form({ a: { b: [1, { c: 'x y' }] } }), ['a%5Bb%5D%5B0%5D=1', 'a%5Bb%5D%5B1%5D%5Bc%5D=x%20y']);
});

Deno.test('monthly tiers add a one-time setup fee; yearly tiers waive it', () => {
  const m = checkoutParams(plans().growth_monthly, 'growth_monthly', { id: 'u1', email: 'a@b.co' }, null, 0);
  assertEquals(m.line_items.length, 2);
  assertEquals(m.line_items[1].price_data.unit_amount, 39900);
  assertEquals(m.subscription_data.metadata.plan, 'growth_monthly');
  const y = checkoutParams(plans().agency_yearly, 'agency_yearly', { id: 'u1' }, 'cus_1', 0);
  assertEquals(y.line_items.length, 1);
  assertEquals([y.customer, y.line_items[0].price_data.unit_amount], ['cus_1', 997000]);
  assertEquals([plans().starter_monthly.cents, plans().starter_monthly.setup, plans().agency_monthly.setup], [29700, 24900, 99900]);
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

const OH = { code: 'OH', name: 'Ohio' };
Deno.test('expansion add-ons are refused until a state outside FL, GA, NC and SC is active', () => {
  const sub = { status: 'active' };
  assertEquals(addonProblem('addon_all_states', '', [], sub, [])?.status, 403);
  assertEquals(addonProblem('addon_all_states', '', [{ code: 'FL', name: 'Florida' }, { code: 'SC', name: 'South Carolina' }], sub, [])?.status, 403);
  assertEquals(addonProblem('addon_state_pack', 'FL', [{ code: 'FL', name: 'Florida' }], sub, [])?.status, 403);
  assertEquals(addonProblem('addon_bogus', '', [OH], sub, [])?.status, 400);
  assertEquals(addonProblem('addon_all_states', '', [OH], sub, []), null);
  assertEquals(addonProblem('addon_state_pack', 'OH', [OH], sub, []), null);
});

Deno.test('add-ons need a live base plan, a valid state and no overlapping add-on', () => {
  assertEquals(addonProblem('addon_all_states', '', [OH], null, [])?.status, 403);
  assertEquals(addonProblem('addon_all_states', '', [OH], { status: 'canceled' }, [])?.status, 403);
  assertEquals(addonProblem('addon_state_pack', 'TN', [OH], { status: 'trialing' }, [])?.status, 400);
  assertEquals(addonProblem('addon_state_pack', 'OH', [OH], { status: 'active' }, [{ addon: 'state_pack', state_code: 'OH', status: 'active' }])?.status, 409);
  assertEquals(addonProblem('addon_state_pack', 'OH', [OH], { status: 'active' }, [{ addon: 'state_pack', state_code: 'OH', status: 'canceled' }]), null);
  assertEquals(addonProblem('addon_state_pack', 'OH', [OH], { status: 'active' }, [{ addon: 'all_states', state_code: null, status: 'active' }])?.status, 409);
});

Deno.test('add-on checkout is a $39 or $97 monthly subscription with no setup fee or trial', () => {
  const pack = addonParams('addon_state_pack', 'OH', [OH], { id: 'u1', email: 'a@b.co' }, null);
  assertEquals([pack.mode, pack.line_items.length, pack.line_items[0].price_data.unit_amount, pack.line_items[0].price_data.recurring.interval], ['subscription', 1, 3900, 'month']);
  assertEquals(pack.line_items[0].price_data.product_data.name, 'SQPR EquitySurplusPro™ Extra Active State Pack: Ohio');
  assertEquals([pack.subscription_data.metadata.addon, pack.subscription_data.metadata.addon_state], ['state_pack', 'OH']);
  assert(!('trial_period_days' in pack.subscription_data));
  const pass = addonParams('addon_all_states', '', [OH], { id: 'u1' }, 'cus_1');
  assertEquals([pass.customer, pass.line_items[0].price_data.unit_amount, pass.metadata.addon, pass.metadata.addon_state], ['cus_1', 9700, 'all_states', '']);
  assertEquals([ADDONS.addon_state_pack.cents, ADDONS.addon_all_states.cents], [3900, 9700]);
});

Deno.test('all founder and retail checkout amounts and legal entity match the final catalog', () => {
  const tiers = [
    ['starter', 29700, 50000, 24900],
    ['growth', 49700, 75000, 39900],
    ['agency', 99700, 149700, 99900],
  ] as const;
  for (const rate of ['founder', 'retail'] as const) {
    for (const [key, founder, retail, setup] of tiers) {
      const amount = rate === 'founder' ? founder : retail;
      for (const [period, interval] of [['monthly', 'month'], ['yearly', 'year']] as const) {
        const planKey = key + '_' + period;
        const plan = plans(rate)[planKey];
        const p = checkoutParams(plan, planKey, { id: 'mock-user' }, null, 0, {id:'mock-reservation',rate,expires_at:9999999999});
        const items = p.line_items;
        assertEquals(items[0].price_data.unit_amount, amount * (interval === 'year' ? 10 : 1));
        assertEquals(items[0].price_data.recurring?.interval, interval);
        assert(items[0].price_data.product_data.name.includes('SQPR EquitySurplusPro™'));
        assert(items[0].price_data.product_data.name.includes('SQPR FIELD SOLUTIONS LLC'));
        assertEquals(items.length, interval === 'year' ? 1 : 2);
        if (interval === 'month') {
          assertEquals(items[1].price_data.unit_amount, setup);
          assert(!('recurring' in items[1].price_data));
          assert(items[1].price_data.product_data.name.includes('SQPR FIELD SOLUTIONS LLC'));
        }
        assertEquals(p.metadata.rate, rate);
        assertEquals(p.subscription_data.metadata.plan, planKey);
        assertEquals(p.metadata.consent_version, '2026-12-16');
        assert(!('trial_period_days' in p.subscription_data));
      }
    }
  }
  assert(checkConsent({agree_terms:true,consent_version:'2026-12-15'}), 'stale price consent must fail');
  assert(!plans('founder').partner, 'free partner access must not create Stripe checkout');
});
