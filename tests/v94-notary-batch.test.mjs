import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync, readdirSync} from 'node:fs';
import {formatMailing, titleCaseName, defaultLetter} from '../letter-rules.mjs';
import {clerkCheckEmail, CLERK_EMAILS, KNOWN_CLERK_ADDRESSES} from '../vetting-rules.mjs';
import {notaryWorksheetHtml, approvedNotaryLines} from '../notary-rules.mjs';

test('formatMailing normalizes clerk-list addresses to Street, City, ST ZIP', () => {
  assert.equal(formatMailing('8412 MONTE LN TALLAHASSEE FL 32305'), '8412 Monte Ln, Tallahassee, FL 32305');
  assert.equal(formatMailing('8412 Monte Ln, Tallahassee, FL 32305'), '8412 Monte Ln, Tallahassee, FL 32305');
  assert.equal(formatMailing('8412  monte   ln,  tallahassee, fl 32305'), '8412 Monte Ln, Tallahassee, FL 32305');
  assert.equal(formatMailing(''), '');
});

test('titleCaseName cleans owner names without truncating co-owner names', () => {
  assert.equal(titleCaseName('CHRISTOPHER MARKEITH COLEMAN'), 'Christopher Markeith Coleman');
  assert.equal(titleCaseName('COLEMAN CHRISTOPHER MARKEITH'), 'Coleman Christopher Markeith');
  assert.ok(titleCaseName('CHRISTOPHER MARKEITH COLEMAN').length > 20, 'no clipping to initials');
  assert.equal(titleCaseName("O'BRIEN-SMITH MARY"), "O'Brien-Smith Mary");
  assert.equal(titleCaseName(''), '');
});

test('letter salutation uses the full title-cased name', () => {
  const letter = defaultLetter({name: 'CHRISTOPHER MARKEITH COLEMAN', brand: {}});
  assert.match(letter, /^Dear Christopher Markeith Coleman,/);
});

test('clerk check email lists certificates, parcels and sale dates for the county clerk', () => {
  const email = clerkCheckEmail('Leon', [
    {certificate_number: '2023-001', parcel_number: '11-22-33', auction_date: '2025-01-15'},
    {certificate_number: '2023-002', parcel_number: '44-55-66', auction_date: '2025-01-15'}
  ]);
  assert.match(email, /^To: Clerk_TaxDeedAdmin@leoncountyfl\.gov/);
  assert.match(email, /2023-001 · Parcel ID 11-22-33 · Sale date 2025-01-15/);
  assert.match(email, /2023-002 · Parcel ID 44-55-66/);
  assert.match(email, /whether a surplus balance is still held/);
  assert.equal(CLERK_EMAILS.Leon, 'Clerk_TaxDeedAdmin@leoncountyfl.gov');
  assert.match(clerkCheckEmail('Polk', []), /^To: \n/, 'unknown counties never guess an address');
});

test('clerk addresses still pre-fill for the verified counties', () => {
  assert.match(KNOWN_CLERK_ADDRESSES.Orange, /P\. O\. Box 38/);
  assert.match(KNOWN_CLERK_ADDRESSES.Polk, /255 North Broadway/);
  assert.match(KNOWN_CLERK_ADDRESSES.Leon, /301 S\. Monroe St/);
});

test('notary worksheet carries case facts plus approved wording, zero prices', () => {
  const html = notaryWorksheetHtml({
    county: 'Polk', clerkAddress: KNOWN_CLERK_ADDRESSES.Polk, owner: 'Christopher Markeith Coleman',
    mailing: '8412 Monte Ln, Tallahassee, FL 32305', caseNo: '2024-CT-001', parcel: '22-33-44',
    saleDate: '2025-06-01', surplus: '$12,400.00'
  });
  for (const s of ['Claim Worksheet', 'Polk County Clerk of the Circuit Court', 'Christopher Markeith Coleman', '8412 Monte Ln, Tallahassee, FL 32305', '2024-CT-001', '22-33-44', '2025-06-01', '$12,400.00', 'Wet signatures in person required', 'Independent Notary Option: TIP Notary Specialists']) {
    assert.ok(html.includes(s), s);
  }
  const notaryPart = html.slice(html.indexOf('Independent Notary Option'));
  assert.doesNotMatch(notaryPart, /\$\d/, 'no prices in the notary block');
  assert.ok(html.includes('contenteditable'), 'editable before printing');
  const leon = notaryWorksheetHtml({county: 'Leon'});
  assert.match(leon, /Mobile or RON where accepted by the county clerk/);
  assert.doesNotMatch(leon, /Wet signatures/);
});

test('zero private fee quotes, mailing addresses or attorney details in static frontend assets', () => {
  const forbidden = [/kyleandkylelaw/i, /bridgette/i, /877-595-3529/, /2,000 contingency/i, /volume discounts negotiable/i, /\+15 extra notarization/i, /\$75 \(1 signer/i, /\$105 \(1/i, /\$45 \(1 signer/i, /\$85 \(1/i, /planning rates/i, /KBA check/i, /\$35 per additional witness/i, /bulk discounts available/i];
  const assets = readdirSync('.').filter(f => /\.(js|mjs|html)$/.test(f));
  for (const f of assets) {
    const text = readFileSync(f, 'utf8');
    for (const pattern of forbidden) {
      assert.ok(!pattern.test(text), `${f} must not contain ${pattern}`);
    }
  }
});

test('approved notary lines match the required wording verbatim', () => {
  assert.deepEqual(approvedNotaryLines({}), [
    'Independent Notary Option: TIP Notary Specialists',
    'Contact: Latasha Murphy | 863-220-1187 | info@tipnotaryspecialists.com',
    'Website: https://tipnotaryspecialists.com',
    'Services: Mobile notary and Remote Online Notarization (where accepted). Please contact TIP Notary Specialists directly for a quote and availability.',
    'Notes: Independent, impartial notary, separate from SQPR Field Solutions LLC. Cannot give legal advice, prepare documents, or advise on how to complete forms. You are free to use any notary you choose.'
  ]);
});
