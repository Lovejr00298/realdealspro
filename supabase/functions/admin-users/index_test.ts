import { assert, assertEquals } from 'jsr:@std/assert@1';
import { checkPartner, isOwner, liveEmailHtml, summarize } from './index.ts';

Deno.test('isOwner matches the owner list case-insensitively', () => {
  assert(isOwner('Me@Example.com', ' me@example.com , other@x.com'));
  assert(!isOwner('someone@example.com', 'me@example.com'));
  assert(!isOwner(undefined, 'me@example.com'));
  assert(!isOwner('', ''));
});

Deno.test('summarize joins plans and counts this month\'s lookups per user', () => {
  const rows = summarize(
    [{ id: 'a', email: 'me@example.com', created_at: '2026-11-01' }, { id: 'b', email: 'kin@example.com', created_at: '2026-11-30', email_confirmed_at: '2026-11-30' }],
    [{ user_id: 'b', status: 'active', plan: 'comp' }],
    [{ user_id: 'b', query_key: 'PROPERTY|1' }, { user_id: 'b', query_key: 'NAME|x' }, { user_id: 'b', query_key: 'ADDR|y' }, { user_id: 'a', query_key: 'ADDR|z' }],
    'me@example.com',
  );
  assertEquals(rows.map(r => r.email), ['kin@example.com', 'me@example.com']);
  assertEquals([rows[0].plan, rows[0].status, rows[0].skip, rows[0].property, rows[0].confirmed], ['comp', 'active', 2, 1, true]);
  assertEquals([rows[1].owner, rows[1].status, rows[1].skip], [true, 'none', 1]);
});

Deno.test('checkPartner validates kind, name and https website', () => {
  assertEquals(checkPartner({ kind: 'attorney', name: 'Jane Law PA', website: 'https://janelaw.com' }), null);
  assertEquals(checkPartner({ kind: 'plumber', name: 'X Y' }), 'Pick attorney, title company or notary.');
  assertEquals(checkPartner({ kind: 'notary', name: 'A' }), 'Enter the name.');
  assertEquals(checkPartner({ kind: 'title', name: 'Title Co', website: 'http://x.com' }), 'The website must start with https://');
});

Deno.test('liveEmailHtml names the state', () => {
  assert(liveEmailHtml('Texas').includes('<b>Texas</b>'));
});
