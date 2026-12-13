import { assertEquals } from 'jsr:@std/assert@1';
import { batchError, extractContacts, lookupKey, skipTraceRequest, validateLookup } from './index.ts';

Deno.test('extracts unique phones and emails from nested results', () => {
  const data = { results: { persons: [{ name: { first: 'Ellen', last: 'Walker' }, phoneNumbers: [{ number: '(813) 555-0101', type: 'Mobile', dnc: true }, { number: '18135550101' }, { number: '555' }],
    emails: [{ email: 'Owner@Example.com' }, 'bad'] }, { phoneNumbers: [{ number: '7275550199', type: 'Land Line' }], emails: ['two@example.com'] }] } };
  assertEquals(extractContacts(data), {
    names: ['ELLEN WALKER'],
    phones: [{ number: '8135550101', type: 'Mobile', dnc: true }, { number: '7275550199', type: 'Land Line', dnc: false }],
    emails: ['owner@example.com', 'two@example.com'],
    people: [{ name: 'ELLEN WALKER', owner: true, deceased: false }],
  });
});

Deno.test('validates lookup address and normalizes cache key', () => {
  assertEquals(validateLookup({ street: '1 Main St', city: 'Tampa', state: 'FL', zip: '33602' }), null);
  assertEquals(validateLookup({ street: '', city: 'Tampa', state: 'FL', zip: '33602' }), 'A full mailing address is required.');
  assertEquals(validateLookup({ street: '1 Main', city: 'Tampa', state: 'Florida', zip: '33602' }), 'Enter a valid state and ZIP code.');
  assertEquals(lookupKey({ street: ' 1  main st', city: 'tampa', state: 'fl', zip: '33602-1234' }), '1 MAIN ST|TAMPA|FL|33602');
});

Deno.test('reports BatchData errors returned with HTTP 200', () => {
  assertEquals(batchError({ status: { code: 403, text: 'Insufficient balance' } }), 'BatchData rejected the lookup: Insufficient balance');
  assertEquals(batchError({ status: { code: 200, text: 'OK' }, results: {} }), null);
});

Deno.test('sends the former owner name with the address when given', () => {
  const where = { street: '119 Harolyn Park', city: 'Lafayette', state: 'la', zip: '70503' };
  assertEquals(skipTraceRequest(where), { propertyAddress: { street: '119 Harolyn Park', city: 'Lafayette', state: 'LA', zip: '70503' } });
  assertEquals(skipTraceRequest({ ...where, first: 'Miguel', last: 'Soto-Samayoa' }).name, { first: 'Miguel', last: 'Soto-Samayoa' });
  assertEquals(lookupKey({ ...where, first: 'Miguel', last: 'Soto-Samayoa' }), '119 HAROLYN PARK|LAFAYETTE|LA|70503|MIGUEL|SOTO-SAMAYOA');
  assertEquals(validateLookup({ ...where, first: 'x'.repeat(61), last: 'Soto' }), 'Lookup details are too long.');
});
