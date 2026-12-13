import { assertEquals } from 'jsr:@std/assert@1';
import { extractContacts } from './index.ts';

Deno.test('skip trace keeps phones/emails and adds owner, deceased and relative names without marking them verified', () => {
  const v3 = { result: { data: [{ persons: [
    { propertyOwner: true, deceased: true, name: { full: 'John Doe' }, phoneNumbers: [{ number: '8635550101', type: 'Mobile', dnc: false }], emails: [{ email: 'john@example.com' }] },
    { propertyOwner: false, deceased: false, name: { first: 'Mary', last: 'Doe' }, relatives: [{ name: { full: 'Sam Doe' }, relationship: 'son' }] },
  ] }] } };
  const r = extractContacts(v3);
  assertEquals(r.phones.map(p => p.number), ['8635550101']);
  assertEquals(r.emails, ['john@example.com']);
  assertEquals(r.people, [
    { name: 'JOHN DOE', owner: true, deceased: true },
    { name: 'MARY DOE', owner: false, deceased: false },
    { name: 'SAM DOE', owner: false, relation: 'son' },
  ]);
  const v1 = extractContacts({ results: { persons: [{ name: { first: 'Ann', last: 'Lee' }, phoneNumbers: [{ number: '8635550102' }] }] } });
  assertEquals(v1.people, [{ name: 'ANN LEE', owner: true, deceased: false }]);
});
