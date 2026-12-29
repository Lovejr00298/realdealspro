import {test} from 'node:test';
import assert from 'node:assert/strict';
import {DEFAULT_NOTARY, POLK_SIGNING_RULE, RON_SIGNING_RULE, normalizeCounty, signingRule, mergeNotary, notarySectionHtml} from '../notary-rules.mjs';

test('default independent notary details are pre-populated exactly', () => {
  assert.equal(DEFAULT_NOTARY.company, 'TIP Notary Specialists');
  assert.equal(DEFAULT_NOTARY.contact, 'Latasha Murphy');
  assert.equal(DEFAULT_NOTARY.phone, '863-220-1187');
  assert.equal(DEFAULT_NOTARY.email, 'info@tipnotaryspecialists.com');
  assert.match(DEFAULT_NOTARY.notes, /Independent impartial notary \(separate from coordination role\)/);
  assert.match(DEFAULT_NOTARY.notes, /\$35 per additional witness/);
  assert.match(DEFAULT_NOTARY.notes, /bulk discounts available for repeat signings/);
  assert.match(DEFAULT_NOTARY.notes, /remote online notarization \(RON\) available where permitted/);
});

test('county normalization strips state suffix and the word county', () => {
  assert.equal(normalizeCounty('Polk'), 'polk');
  assert.equal(normalizeCounty('polk county'), 'polk');
  assert.equal(normalizeCounty('Polk, FL'), 'polk');
  assert.equal(normalizeCounty(' Orange , fl '), 'orange');
  assert.equal(normalizeCounty(''), '');
});

test('Polk County requires in-person mobile notary, other counties allow RON', () => {
  assert.equal(signingRule('Polk'), POLK_SIGNING_RULE);
  assert.equal(signingRule('Polk County, FL'), POLK_SIGNING_RULE);
  assert.equal(POLK_SIGNING_RULE, 'In-person mobile notary required — Polk County does not allow remote online notarization (RON).');
  assert.equal(signingRule('Orange'), RON_SIGNING_RULE);
  assert.equal(signingRule(''), RON_SIGNING_RULE);
  assert.equal(RON_SIGNING_RULE, 'In-person mobile or remote online notarization (RON) available (verify county clerk acceptance before scheduling).');
});

test('mergeNotary keeps defaults when overrides are empty and applies edits', () => {
  assert.deepEqual(mergeNotary({}), DEFAULT_NOTARY);
  assert.deepEqual(mergeNotary(null), DEFAULT_NOTARY);
  const merged = mergeNotary({phone: '555-0100', notes: '  '});
  assert.equal(merged.phone, '555-0100');
  assert.equal(merged.notes, DEFAULT_NOTARY.notes);
  assert.equal(merged.company, 'TIP Notary Specialists');
});

test('notarySectionHtml prints the rule banner, contact block and editability', () => {
  const polk = notarySectionHtml({}, 'Polk');
  assert.match(polk, /contenteditable="true"/);
  assert.match(polk, /TIP Notary Specialists/);
  assert.match(polk, /Latasha Murphy/);
  assert.match(polk, /863-220-1187/);
  assert.match(polk, /info@tipnotaryspecialists\.com/);
  assert.match(polk, /does not allow remote online notarization/);
  const orange = notarySectionHtml({}, 'Orange');
  assert.match(orange, /verify county clerk acceptance before scheduling/);
  assert.doesNotMatch(orange, /does not allow remote online notarization/);
  const custom = notarySectionHtml({company: 'Acme <b>Notary</b>'}, 'Orange');
  assert.match(custom, /Acme &lt;b&gt;Notary&lt;\/b&gt;/);
  assert.doesNotMatch(custom, /<b>Notary<\/b>/);
});
