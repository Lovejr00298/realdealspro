import {test} from 'node:test';
import assert from 'node:assert/strict';
import {DEFAULT_NOTARY, POLK_SIGNING_RULE, RON_SIGNING_RULE, POLK_SERVICES, normalizeCounty, signingRule, servicesLine, mergeNotary, notarySectionHtml, notarySectionText, approvedNotaryLines} from '../notary-rules.mjs';

test('approved public notary wording is exact, with zero prices and zero street address', () => {
  const lines = approvedNotaryLines({});
  assert.deepEqual(lines, [
    'Independent Notary Option: TIP Notary Specialists',
    'Contact: Latasha Murphy | 863-220-1187 | info@tipnotaryspecialists.com',
    'Website: https://tipnotaryspecialists.com',
    'Services: Mobile notary and Remote Online Notarization (where accepted). Please contact TIP Notary Specialists directly for a quote and availability.',
    'Notes: Independent, impartial notary, separate from SQPR Field Solutions LLC. Cannot give legal advice, prepare documents, or advise on how to complete forms. You are free to use any notary you choose.'
  ]);
  const all = lines.join(' ') + ' ' + DEFAULT_NOTARY.notes + ' ' + DEFAULT_NOTARY.services;
  assert.doesNotMatch(all, /\$\d/, 'no dollar figures anywhere in the public wording');
  assert.doesNotMatch(all, /\d+\s+\w+\s+(St|Street|Ave|Avenue|Rd|Road|Ln|Lane|Blvd|Drive|Dr)\b/i, 'no street address');
  assert.doesNotMatch(all, /witnesses available|bulk discounts/i, 'old priced wording is gone');
});

test('county normalization strips state suffix and the word county', () => {
  assert.equal(normalizeCounty('Polk'), 'polk');
  assert.equal(normalizeCounty('polk county'), 'polk');
  assert.equal(normalizeCounty('Polk, FL'), 'polk');
  assert.equal(normalizeCounty(' Orange , fl '), 'orange');
  assert.equal(normalizeCounty(''), '');
});

test('Polk requires wet signatures in person; other counties mobile or RON where accepted', () => {
  assert.equal(signingRule('Polk'), POLK_SIGNING_RULE);
  assert.equal(signingRule('Polk County, FL'), POLK_SIGNING_RULE);
  assert.equal(POLK_SIGNING_RULE, 'The Polk County Clerk of Court does not accept remote online notarization (RON) for the "Claim to Surplus Proceeds of a Tax Deed Sale" form. Wet signatures are required; the document must be signed in person before a notary.');
  assert.equal(signingRule('Orange'), RON_SIGNING_RULE);
  assert.equal(signingRule(''), RON_SIGNING_RULE);
  assert.equal(RON_SIGNING_RULE, 'Mobile or RON where accepted by the county clerk.');
});

test('mergeNotary keeps defaults when overrides are empty and applies edits', () => {
  assert.deepEqual(mergeNotary({}), DEFAULT_NOTARY);
  assert.deepEqual(mergeNotary(null), DEFAULT_NOTARY);
  const merged = mergeNotary({phone: '555-0100', notes: '  '});
  assert.equal(merged.phone, '555-0100');
  assert.equal(merged.notes, DEFAULT_NOTARY.notes);
  assert.equal(merged.company, 'TIP Notary Specialists');
});

test('notarySectionHtml prints the approved block, rule banner and editability', () => {
  const polk = notarySectionHtml({}, 'Polk');
  assert.match(polk, /contenteditable="true"/);
  assert.match(polk, /Independent Notary Option: TIP Notary Specialists/);
  assert.match(polk, /Latasha Murphy \| 863-220-1187 \| info@tipnotaryspecialists\.com/);
  assert.match(polk, /href="https:\/\/tipnotaryspecialists\.com"/);
  assert.match(polk, /free to use any notary you choose/);
  assert.match(polk, /Wet signatures are required/);
  assert.doesNotMatch(polk, /\$\d/, 'no prices print');
  const orange = notarySectionHtml({}, 'Orange');
  assert.match(orange, /Mobile or RON where accepted by the county clerk/);
  assert.doesNotMatch(orange, /Wet signatures/);
  const custom = notarySectionHtml({company: 'Acme <b>Notary</b>'}, 'Orange');
  assert.match(custom, /Acme &lt;b&gt;Notary&lt;\/b&gt;/);
  assert.doesNotMatch(custom, /<b>Notary<\/b>/);
});

test('notarySectionText is the plain-text bundle version with the same approved lines', () => {
  const text = notarySectionText({}, 'Leon');
  assert.match(text, /Independent Notary Option: TIP Notary Specialists/);
  assert.match(text, /Mobile or RON where accepted by the county clerk/);
  assert.doesNotMatch(text, /\$\d/);
  assert.match(notarySectionText({}, 'Polk'), /Wet signatures are required/);
});

test('county-aware Services line: Polk drops RON, other counties keep it, overrides win', () => {
  assert.equal(servicesLine({}, 'Polk'), POLK_SERVICES);
  assert.equal(POLK_SERVICES, 'Mobile notary (in person). Please contact TIP Notary Specialists directly for a quote and availability.');
  assert.equal(servicesLine({}, 'Polk County, FL'), POLK_SERVICES);
  assert.equal(servicesLine({}, 'Leon'), DEFAULT_NOTARY.services);
  assert.equal(servicesLine({}, ''), DEFAULT_NOTARY.services);
  assert.equal(servicesLine({services: 'Custom services text'}, 'Polk'), 'Custom services text');
  assert.equal(servicesLine({services: DEFAULT_NOTARY.services}, 'Polk'), POLK_SERVICES, 'the default text is not treated as an override');
  const polkLines = approvedNotaryLines({}, 'Polk');
  assert.equal(polkLines[3], 'Services: ' + POLK_SERVICES);
  assert.doesNotMatch(polkLines[3], /Remote Online Notarization/);
  const leonLines = approvedNotaryLines({}, 'Leon');
  assert.equal(leonLines[3], 'Services: ' + DEFAULT_NOTARY.services);
});

test('website links directly with no redirect wrapper', () => {
  assert.equal(DEFAULT_NOTARY.website, 'https://tipnotaryspecialists.com');
  const html = notarySectionHtml({}, 'Leon');
  assert.match(html, /href="https:\/\/tipnotaryspecialists\.com"/);
  assert.doesNotMatch(html, /redirect|url=|target=.*blank.*tipnotary/i && /redir/);
});
