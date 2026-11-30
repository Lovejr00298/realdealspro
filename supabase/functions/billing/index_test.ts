import { assertEquals } from 'jsr:@std/assert@1';
import { checkoutParams, form, plans } from './index.ts';

Deno.test('form encodes nested Stripe params', () => {
  assertEquals(form({ a: 1, b: { c: 'x y', d: [{ e: 2 }] }, skip: undefined }), ['a=1', 'b%5Bc%5D=x%20y', 'b%5Bd%5D%5B0%5D%5Be%5D=2']);
});

Deno.test('checkout uses trial only for new customers and carries user metadata', () => {
  const p = plans().monthly;
  const fresh = checkoutParams(p, 'monthly', { id: 'u1', email: 'a@b.co' }, null, 7);
  assertEquals(fresh.customer_email, 'a@b.co');
  assertEquals(fresh.subscription_data, { metadata: { user_id: 'u1', plan: 'monthly' }, trial_period_days: 7 });
  assertEquals(fresh.line_items[0].price_data.unit_amount, 4900);
  const back = checkoutParams(p, 'monthly', { id: 'u1' }, 'cus_1', 0);
  assertEquals(back.customer, 'cus_1');
  assertEquals('trial_period_days' in back.subscription_data, false);
});
