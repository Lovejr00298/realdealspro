import test from 'node:test';
import assert from 'node:assert/strict';
import {ownerContact} from '../v7-ui-rules.mjs';

const unlocked = phones => ({skip_traced: true, contactDetails: {at: '2026-12-20T15:00:00Z', phones, emails: ['o@example.com']}});

test('manual phone and email win over unlocked contacts', () => {
  const c = ownerContact({...unlocked([{number: '8635550188', type: 'Mobile', dnc: false}]), phone: '813-555-0000', email: 'manual@example.com'});
  assert.deepEqual([c.phone, c.smsPhone, c.email, c.fromUnlocked], ['813-555-0000', '813-555-0000', 'manual@example.com', false]);
});

test('Call uses first non-DNC number, SMS prefers a non-DNC mobile, DNC is never chosen', () => {
  const c = ownerContact(unlocked([{number: '8135550101', type: 'Mobile', dnc: true}, {number: '8635550188', type: 'Land Line', dnc: false}, {number: '8635550199', type: 'Wireless', dnc: false}]));
  assert.deepEqual([c.phone, c.smsPhone, c.smsBlocked, c.email, c.fromUnlocked], ['(863) 555-0188', '(863) 555-0199', null, 'o@example.com', true]);
});

test('landline-only and DNC-only files', () => {
  const land = ownerContact(unlocked([{number: '8135550101', type: 'Mobile', dnc: true}, {number: '8635550122', type: 'Land Line', dnc: false}]));
  assert.deepEqual([land.phone, land.smsPhone, land.smsBlocked], ['(863) 555-0122', '', 'Landline only']);
  const dnc = ownerContact(unlocked([{number: '8135550101', type: 'Mobile', dnc: true}]));
  assert.deepEqual([dnc.phone, dnc.smsPhone, dnc.smsBlocked, dnc.dncOnly], ['', '', null, true]);
  assert.equal(ownerContact(unlocked(['8135550101'])).phone, '', 'legacy numbers without a DNC flag are not auto-selected');
  assert.equal(ownerContact({}).phone, '');
});
