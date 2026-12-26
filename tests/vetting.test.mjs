import test from 'node:test'; import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process'; import {writeFileSync, mkdtempSync} from 'node:fs'; import {tmpdir} from 'node:os'; import {join} from 'node:path';
import {normalizeStreet, sameStreet, skipTraceRoute, isPlaceholderOwner, mergeRecords, recommendedApproach} from '../fl-clerk-core.mjs';
import {portalLinks, nameVariants, deadlineAlert, scanRecordLines, scanPlan, scanSummary, zipFiles, crc32, packetName, packetEntryName, clerkAddressProblem} from '../vetting-rules.mjs';

test('street suffixes normalize before the property-address credit lock compares addresses', () => {
  for (const [a, b] of [['123 MAIN STREET', '123 Main St.'], ['10 OAK LANE', '10 Oak Ln, Tampa, FL 33602'], ['1 AVENUE A', '1 Ave A'], ['44 Lake Drive', '44 LAKE DR'], ['12 First Street', '12 1st St'], ['5 Elm Str', '5 ELM STREET'], ['44 Lake Drive Apt 2', '44 LAKE DR #2'], ['9 Pine Avenue', '9 PINE AVE UNIT 4']])
    assert.ok(sameStreet(a, b), `${a} = ${b}`);
  for (const [a, b] of [['111-A YOUNG ST', '204 YOUNG ST'], ['44 Lake Drive Apt 2', '44 LAKE DR UNIT 3'], ['10 Oak Ln', '10 Elm Ln']]) assert.ok(!sameStreet(a, b), `${a} ≠ ${b}`);
  assert.equal(normalizeStreet('123 North Main Street, Tampa'), '123 N MAIN ST');
  const base = {county: 'Polk', certificate_number: 'T1', previous_owner: 'ROSA K LIND', surplus_balance: 40000};
  for (const [legal, mail] of [['123 MAIN STREET', '123 Main St, Bartow, FL 33830'], ['10 OAK LANE', '10 OAK LN, BARTOW, FL 33830'], ['7 PALM AVENUE', '7 Palm Ave., Bartow, FL 33830'], ['4 BAY DRIVE', '4 Bay Dr, Bartow, FL 33830']])
    assert.equal(skipTraceRoute({...base, legal_address: legal, mailing_address: mail}).locked, true, `${legal} vs ${mail} stays locked`);
  assert.equal(skipTraceRoute({...base, legal_address: '123 MAIN STREET', mailing_address: '9 Lake Dr, Ocala, FL 34470'}).via, 'offsite_mailing');
});

test('placeholder owners are recognized and a re-import never overwrites a scanned owner with the placeholder', () => {
  for (const n of ['VERIFY ON COMPTROLLER PARTIES TAB', 'Unknown', '', 'N/A', 'SEE PARTIES TAB']) assert.ok(isPlaceholderOwner(n), n);
  for (const n of ['JOHN SMITH', 'ESTATE OF MARY JONES', 'BFI REAL ESTATE 1 LLC']) assert.ok(!isPlaceholderOwner(n), n);
  const prior = {county: 'Orange', certificate_number: '2023-1', previous_owner: 'DEWAYNE R MCDONALD', deceased: true, surplus_balance: 5};
  const {records} = mergeRecords([prior], [{county: 'Orange', certificate_number: '2023-1', previous_owner: 'VERIFY ON COMPTROLLER PARTIES TAB', surplus_balance: 6}]);
  assert.equal(records[0].previous_owner, 'DEWAYNE R MCDONALD'); assert.equal(records[0].deceased, true); assert.equal(records[0].surplus_balance, 6);
});

test('county portals split tax-deed case search from Official Records', () => {
  assert.deepEqual(portalLinks('Orange'), {taxDeed: {url: 'https://or.occompt.com/', web: false}, records: {url: 'https://officialrecords.occompt.com/', web: false}});
  const ga = portalLinks('Cobb, GA');
  assert.ok(ga.taxDeed.web && ga.records.web && ga.records.url.includes('Georgia'));
  assert.ok(portalLinks('Polk').records.web && !portalLinks('Polk').taxDeed.web);
});

test('spelling-variant chips cover middle names and phonetic first/last names', () => {
  const v = nameVariants('DEWAYNE R MCDONALD').map(x => x.text);
  assert.ok(v.includes('MCDONALD DEWAYNE R') && v.includes('MCDONALD DWAYNE') && v.includes('MACDONALD DEWAYNE'));
  assert.ok(nameVariants('DWAYNE SMITH').map(x => x.text).includes('SMITH DEWAYNE'));
  assert.ok(nameVariants('JAMES DEWAYNE SMITH').some(x => x.text === 'SMITH JAMES DEWAYNE' && x.why === 'With middle name'));
  assert.ok(!nameVariants('MARY SMITH').some(x => x.text === 'SMITH MARY'));
  assert.deepEqual(nameVariants('VERIFY ON COMPTROLLER PARTIES TAB'), []);
});

test('30d / 14d / 7d deadline alerts at exact boundaries; nothing past the window', () => {
  assert.equal(deadlineAlert(31), null); assert.equal(deadlineAlert(30).tier, 30); assert.equal(deadlineAlert(15).tier, 30);
  assert.equal(deadlineAlert(14).tier, 14); assert.equal(deadlineAlert(8).tier, 14); assert.equal(deadlineAlert(7).tier, 7); assert.equal(deadlineAlert(0).tier, 7);
  assert.equal(deadlineAlert(-1), null); assert.equal(deadlineAlert(null), null);
  assert.match(deadlineAlert(1).label, /^7d ALERT · 1 day left$/);
});

const EXTRACT = {document_types: ['tax_deed_parties', 'overbid', 'official_records'], remaining_balance: 151737.58, original_overbid: 160000, payouts: [{payee_type: 'government', payee: 'Tax Collector', amount: 3262.42, date: '2024-05-01'}, {payee_type: 'lienholder', payee: 'City of Orlando', amount: 5000, date: ''}],
  parties: [{name: 'DEWAYNE R MCDONALD', role: 'Titleholder'}, {name: 'ACME TAX DEED LLC', role: 'Buyer'}], former_owners: ['DEWAYNE R MCDONALD'], probate_cases: ['2023-CP-001234'], deceased_estate: true,
  records: [{doc: 'MTG', recorded: '2015-03-02', book: '1100', page: '22', instrument: '', amount: 267750, party: 'WELLS FARGO BANK NA', releases_book: '', releases_page: '', releases_instrument: ''},
    {doc: 'MTG', recorded: '2010-01-05', book: '900', page: '10', instrument: '', amount: 98000, party: 'SUNTRUST MORTGAGE', releases_book: '', releases_page: '', releases_instrument: ''},
    {doc: 'REL', recorded: '2014-06-01', book: '1050', page: '5', instrument: '', amount: null, party: 'SUNTRUST MORTGAGE', releases_book: '900', releases_page: '10', releases_instrument: ''},
    {doc: 'JUD', recorded: '2019-02-02', book: '', page: '', instrument: '20190012345', amount: 1200, party: 'CAPITAL ONE', releases_book: '', releases_page: '', releases_instrument: ''},
    {doc: 'DEED', recorded: '2005-01-01', book: '700', page: '3', instrument: '', amount: null, party: 'MCDONALD', releases_book: '', releases_page: '', releases_instrument: ''}], notes: ''};

test('scanner records become audit lines; releases pair with the mortgage they satisfy', () => {
  const lines = scanRecordLines(EXTRACT.records);
  assert.equal(lines.length, 4);
  assert.equal(lines[2], 'REL 06/01/2014 OR 1050/5 SUNTRUST MORTGAGE OF OR 900/10');
});

test('scan plan replaces placeholder owners, switches probate to ATTORNEY-ASSISTED and audits liens — review only', () => {
  const row = {c: 'Orange', caseNo: '2023-1', owner: 'VERIFY ON COMPTROLLER PARTIES TAB', sale: 160000, debt: 0};
  const before = JSON.stringify(row);
  const plan = scanPlan(row, EXTRACT, {});
  assert.equal(JSON.stringify(row), before, 'planning never mutates the case');
  const by = Object.fromEntries(plan.changes.map(c => [c.id, c]));
  assert.equal(by.owner.to, 'DEWAYNE R MCDONALD');
  assert.equal(by.balance.value, 151737.58);
  assert.match(by.probate.to, /2023-CP-001234/); assert.equal(by.probate.route, 'ATTORNEY-ASSISTED');
  assert.equal(by.liens.audit.open.length, 2); assert.equal(by.liens.audit.total_unsatisfied_senior_liens, 268950);
  assert.ok(by.liens.audit.items.find(c => c.ref === 'OR 900/10').satisfied_by);
  assert.deepEqual(plan.deeds, ['OR 700/3']); assert.equal(plan.paid.government, 3262.42); assert.equal(plan.paid.lienholder, 5000);
  const s = scanSummary(plan, ['owner', 'balance', 'probate'], 2);
  assert.match(s, /^2 files scanned · Former owner: DEWAYNE R MCDONALD/); assert.match(s, /not applied: Recorded mortgages/); assert.match(s, /government \$3,262\.42/);
  const named = scanPlan({...row, owner: 'JANE DOE'}, EXTRACT, {});
  assert.ok(!named.changes.some(c => c.id === 'owner')); assert.ok(named.notes.some(n => /owner on file \(JANE DOE\) is kept/.test(n)));
});

test('a scanned deceased owner routes the linked Florida record through the unchanged v80 engine', () => {
  const r = {county: 'Orange', certificate_number: '2023-1', previous_owner: 'DEWAYNE R MCDONALD', surplus_balance: 74535.18, escheat_deadline: '2027-09-01', auction_date: '2026-09-01', liens: [], audited_at: '2026-12-01'};
  assert.equal(recommendedApproach(r, '2026-12-22').badge, 'DIRECT · YOU + INDEPENDENT NOTARY');
  assert.equal(recommendedApproach({...r, deceased: true}, '2026-12-22').badge, 'ATTORNEY-ASSISTED');
});

test('worker Sunbiz evidence is a reviewable attachment, never a silent overwrite', () => {
  const row = {c: 'Orange', caseNo: '2023-1', owner: 'VERIFY ON COMPTROLLER PARTIES TAB', sale: 30000, debt: 0};
  const x = {...EXTRACT, remaining_balance: 25000, payouts: [], parties: [{name: 'BFI REAL ESTATE 1 LLC', role: 'Titleholder'}], former_owners: ['BFI REAL ESTATE 1 LLC'], probate_cases: [], deceased_estate: false, records: [],
    sunbiz: {matched: true, status: 'ACTIVE', registered_agent: 'REGISTERED AGENT INC', principal_address: '100 Main St, Orlando, FL 32801', managers: [{name: 'JANE MANAGER', title: 'MGR'}]}};
  const before = JSON.stringify(row), plan = scanPlan(row, x, {record: {previous_owner: row.owner, surplus_balance: 30000, liens: []}});
  assert.equal(JSON.stringify(row), before);
  const sb = plan.changes.find(c => c.id === 'sunbiz');
  assert.ok(sb); assert.match(sb.to, /ACTIVE · Registered Agent REGISTERED AGENT INC/); assert.match(sb.to, /JANE MANAGER \(MGR\)/);
  assert.equal(sb.sunbiz.principal_address, '100 Main St, Orlando, FL 32801');
  assert.match(scanSummary(plan, ['owner', 'balance', 'sunbiz'], 0, 'worker'), /^County worker findings reviewed · Former owner/);
  const person = scanPlan(row, {...x, former_owners: ['MARY SMITH'], parties: [{name: 'MARY SMITH', role: 'Titleholder'}]}, {record: {previous_owner: row.owner, surplus_balance: 30000, liens: []}});
  assert.ok(!person.changes.some(c => c.id === 'sunbiz'), 'Sunbiz is not attached to non-entity owners');
});

test('claim packet ZIP is a valid archive named by county', () => {
  assert.equal(packetName('Orange', '2023-1'), 'Orange-County-2023-1-Claim-Packet.zip');
  assert.equal(packetName('Cobb, GA', 'EF 22/1'), 'Cobb-County-EF-22-1-Claim-Packet.zip');
  assert.equal(packetEntryName(3, 'id', 'Driver License.JPG'), '03-id-Driver-License.jpg');
  assert.equal(crc32(new TextEncoder().encode('123456789')), 0xCBF43926);
  const zip = zipFiles([{name: '00-Clerk.txt', data: 'Orange County Comptroller\r\n109 E Church St, Orlando, FL 32801'}, {name: '02-id-license.bin', data: new Uint8Array([0, 1, 2, 255])}]);
  const dir = mkdtempSync(join(tmpdir(), 'zip-')), file = join(dir, 'p.zip'); writeFileSync(file, zip);
  const out = execFileSync('python3', ['-c', 'import sys,zipfile;z=zipfile.ZipFile(sys.argv[1]);assert z.testzip() is None;print("|".join(z.namelist()));print(z.read("00-Clerk.txt").decode())', file]).toString();
  assert.match(out, /^00-Clerk\.txt\|02-id-license\.bin/); assert.match(out, /Orlando, FL 32801/);
  assert.match(clerkAddressProblem(''), /mailing address first/); assert.match(clerkAddressProblem('Orange County Clerk'), /ZIP/);
  assert.equal(clerkAddressProblem('Orange County Comptroller\nP.O. Box 38, Orlando, FL 32802'), null);
});

import {caseFolder, attachmentPath, parseAttachmentPath, safeFileName, ATTACH_BUCKET} from '../vetting-rules.mjs';

test('cloud attachment paths are scoped to the user and case folder and round-trip', () => {
  assert.equal(ATTACH_BUCKET, 'claim-packet-files');
  const folder = caseFolder('user-1', 'Orange', 'surplus|Orange|2023-001');
  assert.ok(folder.startsWith('user-1/'), folder);
  assert.ok(folder.includes('Orange-2023-001'), folder);
  assert.notEqual(caseFolder('user-1', 'Orange', 'surplus|Orange|2023-001'), caseFolder('user-1', 'Orange', 'surplus|Orange|2023-002'), 'different cases get different folders');
  assert.equal(caseFolder('user-1', 'Orange', 'surplus|Orange|2023-001'), caseFolder('user-1', 'Orange', 'surplus|Orange|2023-001'), 'deterministic');
  const path = attachmentPath(folder, 'id', 'Driver License.jpg', 1700000000000, 'ab12');
  const parsed = parseAttachmentPath(path);
  assert.equal(parsed.item, 'id');
  assert.equal(parsed.name, 'Driver License.jpg');
  assert.equal(parsed.path, path);
  assert.equal(parseAttachmentPath('user-1/folder/random-file.txt'), null);
});

test('file names are sanitized for storage paths', () => {
  assert.equal(safeFileName('a/b\\c.jpg'), 'a-b-c.jpg');
  assert.equal(safeFileName(''), 'file');
  assert.equal(safeFileName('../../etc/passwd'), '..-..-etc-passwd');assert.ok(!safeFileName('../../etc/passwd').includes('/'), 'no path separators survive');
});

import {pickForm, mergeSlots, claimFormItemId, officialFormName, caseState, caseCounty} from '../claim-forms-rules.mjs';

test('pickForm prefers the exact county then falls back to STATEWIDE, and ignores slots without an uploaded PDF', () => {
  const rows = [
    {state: 'AL', county: 'STATEWIDE', claim_type: 'tax_deed', path: 'u/AL/STATEWIDE/tax_deed.pdf'},
    {state: 'AL', county: 'Jefferson', claim_type: 'tax_deed', path: null},
    {state: 'FL', county: 'Orange', claim_type: 'tax_deed', path: 'u/FL/Orange/tax_deed.pdf'},
  ];
  assert.equal(pickForm(rows, 'FL', 'Orange', 'tax_deed')?.path, 'u/FL/Orange/tax_deed.pdf');
  assert.equal(pickForm(rows, 'AL', 'Jefferson', 'tax_deed')?.county, 'STATEWIDE', 'no county PDF -> statewide fallback');
  assert.equal(pickForm(rows, 'AL', 'Mobile', 'tax_deed')?.county, 'STATEWIDE');
  assert.equal(pickForm(rows, 'GA', 'Fulton', 'tax_deed'), null);
  assert.equal(pickForm(rows, 'FL', 'Orange', 'foreclosure'), null, 'claim types do not cross');
});

test('mergeSlots keeps user rows over seed rows for the same slot', () => {
  const merged = mergeSlots([
    {id: 1, owner_id: null, state: 'FL', county: 'Leon', claim_type: 'tax_deed', path: null},
    {id: 2, owner_id: 'u1', state: 'FL', county: 'Leon', claim_type: 'tax_deed', path: 'u1/FL/Leon/tax_deed.pdf'},
  ]);
  assert.equal(merged.length, 1);
  assert.equal(merged[0].path, 'u1/FL/Leon/tax_deed.pdf');
});

test('claimFormItemId finds the affidavit or claim form slot', () => {
  assert.equal(claimFormItemId({checklist: [{id: 'id', label: 'x'}, {id: 'affidavit', label: 'Clerk Surplus Affidavit / claim form'}]}), 'affidavit');
  assert.equal(claimFormItemId({checklist: [{id: 'claim_form', label: 'Division of Unclaimed Property claim form'}]}), 'claim_form');
  assert.equal(claimFormItemId({checklist: [{id: 'id', label: 'Photo ID'}]}), null);
  assert.equal(officialFormName('FL', 'Orange'), 'Official-Claim-Form-Orange.pdf');
  assert.equal(officialFormName('AL', 'STATEWIDE'), 'Official-Claim-Form-AL-STATEWIDE.pdf');
  assert.equal(caseState({c: 'Fulton, GA'}), 'GA');
  assert.equal(caseCounty({c: 'Fulton, GA'}), 'Fulton');
});
