import test from 'node:test';
import assert from 'node:assert/strict';
import {defaultLetter, fmtCost, letterCost, letterDetail, letterProblem, parseMailing} from '../letter-rules.mjs';

const brand = {company: 'SQPR Field Solutions', agent: 'E. Love', phone: '(813) 555-0100', email: 'team@example.com', address: '1 Main St, Tampa, FL 33602'};

test('exact letter prices', () => {
  assert.equal(fmtCost(letterCost('first_class')), '$1.066');
  assert.equal(fmtCost(letterCost('certified')), '$8.016');
});

test('default letter omits property street and case number until verified', () => {
  const base = {kind: 'surplus', name: 'Leona M Pratt', brand, address: '204 Young St', caseNo: '2025-0712'};
  const draft = defaultLetter(base);
  assert.ok(!draft.includes('204 Young St') && !draft.includes('2025-0712'));
  assert.match(draft, /^Dear Leona M Pratt,/);
  assert.match(draft, /To stop receiving mail/);
  const verified = defaultLetter({...base, verified: true});
  assert.match(verified, /Property: 204 Young St · Case 2025-0712/);
  assert.equal(letterProblem({name: 'Leona M Pratt', address: '111-A Young St, Bartow, FL 33830', body: draft, fromAddress: brand.address, mailClass: 'first_class'}), null);
  assert.equal(letterProblem({name: 'Leona M Pratt', address: '111-A Young St, Bartow, FL 33830', body: defaultLetter({...base, kind: 'lead'}), fromAddress: brand.address, mailClass: 'certified'}), null);
});

test('letter checks', () => {
  const ok = {name: 'A B', address: '1 Oak St, Bartow, FL 33830', body: 'Hello', fromAddress: brand.address, mailClass: 'first_class'};
  assert.match(letterProblem({...ok, address: '1 Oak St'}), /Mailing address/);
  assert.match(letterProblem({...ok, fromAddress: ''}), /Branding/);
  assert.equal(letterProblem({...ok, fromAddress: '', fromConfigured: true}), null);
  assert.match(letterProblem({...ok, body: 'You are owed money'}), /guarantee/);
  assert.match(letterProblem({...ok, mailClass: 'x'}), /Certified/);
  assert.deepEqual(parseMailing('111-A Young St, Bartow, fl 33830'), {line1: '111-A Young St', city: 'Bartow', state: 'FL', zip: '33830'});
});

test('history line carries Lob ID, delivery date and tracking status', () => {
  const line = letterDetail({id: 'ltr_123', mailClass: 'certified', cost: 8.016, expectedDeliveryDate: '2026-12-29', status: 'Mailed', trackingNumber: '9407', mode: 'live'});
  assert.equal(line, 'ltr_123 · Certified Mail (First-Class B&W + certified) $8.016 · expected delivery 2026-12-29 · status Mailed · tracking 9407 · Lob live key');
});
