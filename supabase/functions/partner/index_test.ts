import { assertEquals } from 'jsr:@std/assert@1';
import { caseKey, checkAcceptance } from './index.ts';
import { AGREEMENT_VERSION } from '../_shared/partner.ts';

Deno.test('caseKey normalizes county and case number', () => {
  assertEquals(caseKey(' Pasco ', '2023-0045a'), 'PASCO|2023-0045A');
});

Deno.test('checkAcceptance requires the current version, the box and a name', () => {
  assertEquals(checkAcceptance({ version: AGREEMENT_VERSION, agree: true, full_name: 'Jane Doe' }), null);
  assertEquals(checkAcceptance({ version: 'old', agree: true, full_name: 'Jane Doe' })?.includes('updated'), true);
  assertEquals(checkAcceptance({ version: AGREEMENT_VERSION, agree: 'yes', full_name: 'Jane Doe' })?.includes('box'), true);
  assertEquals(checkAcceptance({ version: AGREEMENT_VERSION, agree: true, full_name: ' ' })?.includes('name'), true);
});
