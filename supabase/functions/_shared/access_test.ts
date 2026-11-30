import { assertEquals } from 'jsr:@std/assert@1';
import { monthlyAllowance, monthStart } from './access.ts';

Deno.test('allowance depends on subscription status and env overrides', () => {
  const none = () => '';
  assertEquals(monthlyAllowance('active', 'skip', none), 50);
  assertEquals(monthlyAllowance('active', 'property', none), 10);
  assertEquals(monthlyAllowance('trialing', 'skip', none), 10);
  assertEquals(monthlyAllowance('trialing', 'property', none), 2);
  assertEquals(monthlyAllowance('past_due', 'skip', none), 0);
  assertEquals(monthlyAllowance(undefined, 'skip', none), 0);
  assertEquals(monthlyAllowance('active', 'property', k => (k === 'PLAN_PROPERTY_LOOKUPS' ? '25' : '')), 25);
  assertEquals(monthlyAllowance('trialing', 'property', k => (k === 'TRIAL_PROPERTY_LOOKUPS' ? '0' : '')), 0);
  assertEquals(monthlyAllowance('active', 'skip', none, 'partner'), 25);
  assertEquals(monthlyAllowance('active', 'property', none, 'partner'), 5);
  assertEquals(monthlyAllowance('active', 'skip', none, 'comp'), 50);
});

Deno.test('monthStart is the first of the UTC month', () => {
  assertEquals(monthStart(new Date('2026-12-17T15:00:00Z')), '2026-12-01T00:00:00.000Z');
});
