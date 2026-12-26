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

import {caseEmails, allEmailsBounced, markEmailBounced, emailEntry} from '../v7-ui-rules.mjs';

test('legacy string emails normalize to objects with webhook-ready status fields', () => {
  const entries = caseEmails({contactDetails: {emails: ['a@example.com']}});
  assert.equal(entries.length, 1);
  assert.equal(entries[0].email, 'a@example.com');
  assert.equal(entries[0].status, 'unknown');
  assert.equal(entries[0].bounced, false);
  assert.equal(allEmailsBounced({contactDetails: {emails: ['a@example.com']}}), false);
  assert.equal(allEmailsBounced({contactDetails: {emails: []}}), false, 'no emails is not all-bounced');
});

test('all-bounced detection and ownerContact skips bounced addresses', () => {
  const row = {contactDetails: {at: 't', phones: [], emails: [{email: 'dead@example.com', status: 'bounced', bounced: true}, 'live@example.com']}};
  assert.equal(allEmailsBounced(row), false);
  assert.equal(ownerContact(row).email, 'live@example.com');
  const all = {contactDetails: {at: 't', phones: [], emails: [{email: 'dead@example.com', status: 'bounced'}]}, email: 'dead@example.com'};
  assert.equal(allEmailsBounced(all), true, 'manual copy inherits the contact bounce status');
  assert.equal(ownerContact(all).email, '', 'no active email remains for prefill');
});

test('markEmailBounced records audit fields and toggles both ways', () => {
  const on = markEmailBounced(emailEntry('x@example.com'), true, '2026-12-26T00:00:00Z');
  assert.equal(on.status, 'bounced');
  assert.equal(on.bounced, true);
  assert.equal(on.bounced_at, '2026-12-26T00:00:00Z');
  assert.equal(on.status_source, 'manual');
  assert.equal(on.status_updated_at, '2026-12-26T00:00:00Z');
  const off = markEmailBounced(on, false, '2026-12-27T00:00:00Z');
  assert.equal(off.status, 'unknown');
  assert.equal(off.bounced, false);
  assert.equal(off.bounced_at, '');
});
