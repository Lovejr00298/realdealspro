import { assert, assertEquals } from 'jsr:@std/assert@1';
import { seatProblem } from './index.ts';

Deno.test('seat rules', () => {
  assert(seatProblem('add', 1, 0, { id: 'b' }, 'a')?.includes('Agency'));
  assertEquals(seatProblem('add', 6, 4, { id: 'b' }, 'a'), null);
  assert(seatProblem('add', 6, 5, { id: 'b' }, 'a')?.includes('5 agent seats'));
  assert(seatProblem('add', 6, 0, { id: 'b', tenantRole: 'agent' }, 'a'));
  assert(seatProblem('add', 6, 0, { id: 'a' }, 'a'));
  assert(seatProblem('remove', 6, 0, null, 'a'));
});
