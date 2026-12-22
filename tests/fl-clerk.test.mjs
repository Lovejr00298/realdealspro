import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {deflateRawSync} from 'node:zlib';
import * as fl from '../fl-clerk-core.mjs';

const TODAY = '2026-12-20';
const read = name => fl.parseDelimited(readFileSync(new URL('./fixtures/' + name, import.meta.url), 'utf8'));

test('67 Florida counties with the nine pinned counties first', () => {
  assert.equal(new Set(fl.FL_COUNTY_ORDER).size, 67);
  assert.deepEqual(fl.FL_COUNTY_ORDER.slice(0, 9), ['Polk', 'Leon', 'Hillsborough', 'Orange', 'Osceola', 'Lake', 'Duval', 'Pasco', 'Pinellas']);
});

test('header aliases map to canonical fields', () => {
  const cases = {
    certificate_number: ['Certificate Number', 'Tax Deed Number', 'TD #', 'TD Number', 'File #', 'Case #'],
    parcel_number: ['Parcel Number', 'Parcel ID', 'PIN', 'Strap', 'Account #'],
    previous_owner: ['Previous Owner Name', 'Former Owner', 'Titleholder', 'Owner of Record', 'Assessed Name'],
    legal_address: ['Legal Address', 'Property Address', 'Situs Address', 'Location Address'],
    mailing_address: ['Mailing Address', 'Owner Mailing Address', 'Notice Address'],
    legal_description: ['Legal Description', 'Legal', 'Subdivision'],
    surplus_balance: ['Remaining Surplus Balance', 'Surplus Balance', 'Surplus Amount', 'Overbid', 'Excess Proceeds', 'Balance'],
    auction_date: ['Auction Date', 'Sale Date', 'Tax Deed Sale Date'],
    escheat_deadline: ['State Notification Date', 'Escheat Date', 'Deadline', 'Remittance Date'],
  };
  for (const [field, headers] of Object.entries(cases)) for (const h of headers) assert.equal(fl.mapHeaders(['x', h.toUpperCase()])[field], 1, `${h} → ${field}`);
  const both = fl.mapHeaders(['Tax Deed Number', 'Certificate Number', 'Legal Address', 'Legal Description']);
  assert.equal(both.certificate_number, 1);
  assert.equal(both.legal_address, 2);
  assert.equal(both.legal_description, 3);
});

test('Leon 49-row list: title row skipped, statuses, stated deadlines', () => {
  const {records, headerRow, skipped} = fl.normalizeRows(read('leon-clerk-surplus-49.csv'), 'Leon', TODAY);
  assert.equal(headerRow, 2);
  assert.equal(records.length, 49);
  assert.equal(skipped.length, 0);
  const first = records[0];
  assert.equal(first.certificate_number, '2021-3000');
  assert.equal(first.surplus_balance, 48210.55);
  assert.equal(first.escheat_deadline, '2027-07-18');
  assert.equal(first.escheat_estimated, false);
  assert.ok(records.some(r => r.escheat_estimated), 'blank State Notification Date falls back to an estimate');
  const statuses = new Set(records.map(r => fl.triage(r, TODAY).status));
  assert.deepEqual([...statuses].sort(), ['ACTIVE_COUNTY', 'ESCHEATED_TO_STATE', 'URGENT_COUNTY']);
});

test('Central Florida alternate headers estimate deadline = sale date + 365 days', () => {
  const {records, map} = fl.normalizeRows(read('central-fl-alt-headers.csv'), 'Orange', TODAY);
  assert.ok(!('escheat_deadline' in map));
  assert.equal(records.length, 5);
  const r = records.find(x => x.certificate_number === '2025-TD-0414');
  assert.equal(r.auction_date, '2026-02-03');
  assert.equal(r.escheat_deadline, '2027-02-03');
  assert.equal(r.escheat_estimated, true);
  assert.equal(fl.triage(r, TODAY).status, 'URGENT_COUNTY');
  assert.equal(fl.triage(records.find(x => x.certificate_number === '2024-TD-0990'), TODAY).status, 'ESCHEATED_TO_STATE');
  assert.equal(r.entity_type, 'ESTATE');
  assert.deepEqual(r.probate_cases, ['19-CP-2211']);
});

test('triage boundaries and default sort', () => {
  const at = d => ({escheat_deadline: d});
  assert.equal(fl.triage(at('2026-12-19'), TODAY).status, 'ESCHEATED_TO_STATE');
  assert.equal(fl.triage(at('2026-12-20'), TODAY).status, 'URGENT_COUNTY');
  assert.equal(fl.triage(at('2027-03-20'), TODAY).status, 'URGENT_COUNTY');
  assert.equal(fl.triage(at('2027-03-21'), TODAY).status, 'ACTIVE_COUNTY');
  const recs = [
    {county: 'Leon', certificate_number: 'a', surplus_balance: 5000, escheat_deadline: '2027-09-01'},
    {county: 'Leon', certificate_number: 'b', surplus_balance: 90000, escheat_deadline: '2026-01-01'},
    {county: 'Leon', certificate_number: 'c', surplus_balance: 20000, escheat_deadline: '2027-01-10'},
    {county: 'Polk', certificate_number: 'd', surplus_balance: 15000, escheat_deadline: '2027-10-01'},
  ];
  assert.deepEqual(fl.sortDeals(recs, {today: TODAY}).map(r => r.certificate_number), ['c', 'd', 'a']);
  assert.deepEqual(fl.sortDeals(recs, {today: TODAY, showEscheated: true}).map(r => r.certificate_number), ['c', 'd', 'a', 'b']);
  assert.deepEqual(fl.sortDeals(recs, {today: TODAY, county: 'Polk'}).map(r => r.certificate_number), ['d']);
});

test('entity, probate, Book/Page and Last-First parsing', () => {
  assert.equal(fl.entityType('CARRIEMAE G MARQUESS'), 'INDIVIDUAL');
  assert.equal(fl.entityType('GAINES FAMILY REVOCABLE TRUST'), 'TRUST');
  assert.equal(fl.entityType('ESTATE OF LUCILLE B HARRELL'), 'ESTATE');
  assert.equal(fl.entityType('BLUE HERON HOLDINGS LLC'), 'LLC_CORP');
  assert.equal(fl.entityType('HEIRS OF ROOSEVELT T GAINES'), 'MULTI_HEIR');
  assert.equal(fl.entityType('JOHN & MARY ADEYEMI'), 'MULTI_HEIR');
  assert.deepEqual(fl.probateCases('LOT 7 #10-CP-113; 96-269PR; #00-464PR; 2024-CP-0918'), ['10-CP-113', '2024-CP-0918', '96-269PR', '00-464PR']);
  assert.deepEqual(fl.bookPages('OR 1081/440 DB 157/361 O.R. BOOK 2210 PAGE 1855').map(b => b.label), ['OR 1081/440', 'DB 157/361', 'OR 2210/1855']);
  assert.equal(fl.lastFirstName('CARRIEMAE G MARQUESS'), 'MARQUESS CARRIEMAE');
  assert.equal(fl.lastFirstName('ESTATE OF LUCILLE B HARRELL'), 'HARRELL LUCILLE');
  assert.equal(fl.lastFirstName('MARQUESS, CARRIEMAE G'), 'MARQUESS CARRIEMAE');
  assert.equal(fl.lastFirstName('JAMES R WALKER JR'), 'WALKER JAMES');
});

test('credit-safe routing: offsite mailing vs locked property address', () => {
  const offsite = fl.skipTraceRoute({previous_owner: 'CARRIEMAE G MARQUESS', legal_address: '204 YOUNG ST', mailing_address: '111-A YOUNG ST, TALLAHASSEE, FL 32301'});
  assert.deepEqual([offsite.locked, offsite.via, offsite.target], [false, 'offsite_mailing', '111-A YOUNG ST, TALLAHASSEE, FL 32301']);
  const same = {previous_owner: 'LINDA K OKAFOR', legal_address: '930 KALEY AVE', mailing_address: '930 KALEY AVENUE, ORLANDO, FL 32806'};
  const locked = fl.skipTraceRoute(same, {currentOwner: 'SUNSHINE HOMES LLC'});
  assert.equal(locked.locked, true);
  assert.equal(locked.strictNameAllowed, true);
  assert.equal(fl.skipTraceRoute(same).locked, true, 'unknown buyer stays locked');
  assert.equal(fl.skipTraceRoute(same, {currentOwner: 'OKAFOR LINDA K'}).locked, false, 'former owner still on title');
  assert.equal(fl.skipTraceRoute({...same, previous_owner: 'MARCUS TOLLIVER'}).strictNameAllowed, false);
  const rep = fl.skipTraceRoute({...same, alt_route: {via: 'probate_rep', address: '1 MAIN ST, ORLANDO, FL 32801', name: 'ANNE OKAFOR'}});
  assert.deepEqual([rep.locked, rep.via, rep.name], [false, 'probate_rep', 'ANNE OKAFOR']);
  assert.equal(fl.enrich(same).has_offsite_mailing, false);
});

test('re-import upserts on (FL, county, certificate) and keeps skip-trace state', () => {
  const {records} = fl.normalizeRows(read('leon-clerk-surplus-49.csv'), 'Leon', TODAY);
  const first = fl.mergeRecords([], records);
  assert.equal(first.added, 49);
  first.records[0].skip_traced = true;
  first.records[0].contacts = {phones: [{number: '8505550100'}]};
  const updatedList = records.map(r => ({...r, surplus_balance: r.surplus_balance - 100}));
  const second = fl.mergeRecords(first.records, updatedList);
  assert.deepEqual([second.added, second.updated, second.records.length], [0, 49, 49]);
  const again = second.records.find(r => r.certificate_number === records[0].certificate_number);
  assert.equal(again.surplus_balance, 48110.55);
  assert.equal(again.skip_traced, true);
  assert.equal(again.contacts.phones[0].number, '8505550100');
  assert.equal(fl.mergeRecords(first.records, [{...records[0], county: 'Polk'}]).added, 1, 'different county is a different record');
});

test('Sheets payload: only new $10,000+ active/urgent deals, not yet sent', () => {
  const {records} = fl.normalizeRows(read('leon-clerk-surplus-49.csv'), 'Leon', TODAY);
  const payload = fl.sheetsPayload(records, TODAY);
  assert.ok(payload.length > 0);
  assert.ok(payload.every(d => d.surplus_balance >= 10000 && ['ACTIVE_COUNTY', 'URGENT_COUNTY'].includes(d.status)));
  assert.ok(!payload.some(d => d.certificate_number === '2022-3044'), 'escheated BLUE HERON excluded');
  assert.equal(fl.sheetsPayload(records.map(r => ({...r, sheets_sent_at: 'x'})), TODAY).length, 0);
});

test('money and date parsing', () => {
  assert.equal(fl.parseMoney('$1,234.50'), 1234.5);
  assert.equal(fl.parseMoney('(200.00)'), -200);
  assert.ok(Number.isNaN(fl.parseMoney('')));
  assert.equal(fl.parseDate('3/14/2026'), '2026-03-14');
  assert.equal(fl.parseDate('2026-03-14'), '2026-03-14');
  assert.equal(fl.parseDate('03-14-26'), '2026-03-14');
  assert.equal(fl.parseDate('46095'), '2026-03-14');
  assert.equal(fl.parseDate('2/30/2026'), '');
});

function zip(files) {
  const parts = [], central = []; let offset = 0;
  for (const [name, text] of Object.entries(files)) {
    const data = deflateRawSync(Buffer.from(text)), n = Buffer.from(name);
    const local = Buffer.alloc(30); local.writeUInt32LE(0x04034b50, 0); local.writeUInt16LE(8, 8); local.writeUInt32LE(data.length, 18); local.writeUInt32LE(text.length, 22); local.writeUInt16LE(n.length, 26);
    const c = Buffer.alloc(46); c.writeUInt32LE(0x02014b50, 0); c.writeUInt16LE(8, 10); c.writeUInt32LE(data.length, 20); c.writeUInt32LE(text.length, 24); c.writeUInt16LE(n.length, 28); c.writeUInt32LE(offset, 42);
    parts.push(local, n, data); central.push(c, n); offset += 30 + n.length + data.length;
  }
  const cd = Buffer.concat(central), end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(central.length / 2, 8); end.writeUInt16LE(central.length / 2, 10); end.writeUInt32LE(cd.length, 12); end.writeUInt32LE(offset, 16);
  return Buffer.concat([...parts, cd, end]);
}

test('.xlsx workbook with shared strings, inline strings and date serials', async () => {
  const buf = zip({
    'xl/workbook.xml': '<workbook><sheets><sheet name="Surplus" sheetId="1" r:id="rId1"/></sheets></workbook>',
    'xl/_rels/workbook.xml.rels': '<Relationships><Relationship Id="rId1" Target="worksheets/sheet1.xml"/></Relationships>',
    'xl/sharedStrings.xml': '<sst><si><t>TD Number</t></si><si><t>Owner of Record</t></si><si><t>Excess Proceeds</t></si><si><t>Tax Deed Sale Date</t></si><si><t>Property Address</t></si><si><r><t>SMITH </t></r><r><t>&amp; JONES LLC</t></r></si></sst>',
    'xl/worksheets/sheet1.xml': '<worksheet><sheetData><row r="1"><c r="A1" t="s"><v>0</v></c><c r="B1" t="s"><v>1</v></c><c r="C1" t="s"><v>2</v></c><c r="D1" t="s"><v>3</v></c><c r="E1" t="s"><v>4</v></c></row><row r="2"><c r="A2" t="inlineStr"><is><t>2025-77</t></is></c><c r="B2" t="s"><v>5</v></c><c r="C2"><v>15250.5</v></c><c r="D2"><v>46095</v></c><c r="F2" t="inlineStr"><is><t>ignored</t></is></c></row></sheetData></worksheet>',
  });
  const rows = await fl.parseXlsx(buf);
  const {records} = fl.normalizeRows(rows, 'Polk', TODAY);
  assert.equal(records.length, 1);
  assert.deepEqual([records[0].certificate_number, records[0].previous_owner, records[0].surplus_balance, records[0].auction_date, records[0].escheat_deadline, records[0].entity_type], ['2025-77', 'SMITH & JONES LLC', 15250.5, '2026-03-14', '2027-03-14', 'LLC_CORP']);
});

test('lien & docket audit, encumbered and claimed locks, recommended approach', async () => {
  const T = '2026-12-20';
  const csv = (await import('node:fs')).readFileSync(new URL('./fixtures/polk-audit-sample.csv', import.meta.url), 'utf8');
  const {records, map} = fl.normalizeRows(fl.parseDelimited(csv), 'Polk', T);
  assert.ok('open_liens_reported' in map && 'claim_status_reported' in map);
  const by = n => records.find(r => r.previous_owner.includes(n));
  const trust = by('DELANEY'), hal = by('HALVORSEN'), wren = by('WREN'), llc = by('SUNCOAST'), pratt = by('PRATT');
  assert.equal(fl.lienAudit(trust).estimated_net_surplus, 74535.18);
  assert.equal(fl.lienAudit(trust).audited, true);
  assert.equal(fl.recommendedApproach(trust, T).badge, 'DIRECT · YOU + INDEPENDENT NOTARY');
  assert.match(fl.recommendedApproach(trust, T).reason, /^Certification of Trust packet, no probate/);
  assert.match(fl.recommendedApproach(trust, T).handler, /You \(SQPR coordinator\) are the lead handler.*§ 117\.107\(12\)/);
  assert.deepEqual(fl.recommendedApproach(trust, T).checklist.map(i => i.label).slice(0, 6), ['Contingency Agreement (signed by the trustee)', 'Certification of Trust (Fla. Stat. § 736.1017)', 'Settlor Death Certificate (if applicable)', '2 forms of trustee ID', 'IRS Form W-9', 'Clerk Surplus Affidavit / claim form']);
  assert.equal(fl.lienAudit(hal).audited, false);
  assert.equal(fl.skipTraceRoute(hal).locked, false);
  hal.liens = fl.parseRecordsIndex('MTG 06/02/2009 OR 2001/455 $98,000.00 SUNTRUST MORTGAGE INC\nSAT 08/15/2016 OR 3320/88 SAT OF OR 2001/455 SUNTRUST\nMTG 03/14/2019 OR 4410/1123 $267,750.00 WELLS FARGO BANK NA\nLN 09/01/2026 OR 5000/1 $5,000.00 CITY OF LAKELAND\nASGN 04/01/2020 OR 4500/10 WELLS FARGO');
  assert.equal(hal.liens.length, 4);
  const a = fl.lienAudit(hal);
  assert.equal(a.total_unsatisfied_senior_liens, 267750);
  assert.equal(a.estimated_net_surplus, -116012.42);
  assert.equal(a.encumbered, true);
  assert.equal(a.items.find(i => i.ref === 'OR 2001/455').satisfied_by, 'OR 3320/88');
  assert.equal(a.items.find(i => i.ref === 'OR 5000/1').after_sale, true);
  assert.equal(fl.skipTraceRoute(hal).kind, 'encumbered');
  assert.equal(fl.recommendedApproach(hal, T).id, 'encumbered');
  assert.equal(fl.skipTraceRoute({...hal, override_encumbered: true}).locked, false);
  assert.equal(fl.docketStatus(wren).claimed, true);
  assert.equal(fl.skipTraceRoute(wren).kind, 'claimed');
  assert.equal(fl.recommendedApproach(wren, T).id, 'claimed');
  assert.equal(fl.docketStatus(trust).claimed, false);
  assert.equal(fl.recommendedApproach(llc, T).title, 'Expedited Filing Priority');
  assert.equal(fl.recommendedApproach(pratt, T).title, 'Direct County Surplus Claim (Fla. Stat. § 197.582)');
  assert.equal(fl.recommendedApproach({...pratt, escheat_deadline: '2026-11-01'}, T).title, 'FLTreasureHunt.gov State Claim (Ch. 717 Fee Rules)');
  assert.equal(fl.recommendedApproach({...pratt, surplus_balance: 6000}, T).id, 'small');
  const order = fl.sortDeals([trust, hal, wren, llc, pratt], {today: T}).map(r => r.previous_owner.split(' ')[1]);
  assert.deepEqual(order, ['A', 'M', 'HOLDINGS', 'J', 'P']);
  const sent = fl.sheetsPayload([trust, hal, wren, llc, pratt], T).map(d => d.certificate_number);
  assert.deepEqual(sent.sort(), ['2025-0711', '2025-0714', '2025-0715']);
  for (const [text, kind] of [['Order disbursing surplus entered 10/1/2026', 'disbursement'], ['Notice of interpleader filed', 'interpleader'], ['Competing claim received from heir', 'claim'], ['No claim filed. Not disbursed', null]]) assert.equal(fl.classifyDocket(text).activity, kind, text);
  assert.equal(fl.docketStatus({docket: [{kind: 'interpleader', filed: T}]}).claimed, true);
  assert.equal(fl.docketStatus({docket: [{kind: 'clear'}]}).claimed, false);
  const merged = fl.mergeRecords([{...hal, override_encumbered: true, audited_at: 'x'}], [{...hal, liens: undefined, surplus_balance: 150000}]).records[0];
  assert.equal(merged.liens.length, 4); assert.equal(merged.override_encumbered, true); assert.equal(merged.surplus_balance, 150000);
});

test('entity order and collection path: LLC, living trust and life estate go direct; probate estate stays attorney-assisted', () => {
  const T = '2026-12-21', base = {county: 'Leon', surplus_balance: 46522.21, auction_date: '2026-06-01', escheat_deadline: '2027-06-01', open_liens_reported: '$0.00'};
  const cases = [['2332 of 2024', 'BFI REAL ESTATE 1 LLC', 'LLC_CORP', 'DIRECT · YOU + INDEPENDENT NOTARY', /^LLC authority \+ Sunbiz packet, no probate/],
    ['4369 of 2024', 'CARRIEMAE G. MARQUESS LIVING TRUST', 'TRUST', 'DIRECT · YOU + INDEPENDENT NOTARY', /^Certification of Trust packet, no probate/],
    ['2468 of 2024', 'PAMELA GAYLE DANIELS LIFE ESTATE', 'LIFE_ESTATE', 'DIRECT · YOU + INDEPENDENT NOTARY', /^Life estate remainderman \+ certified death certificate packet, no probate/],
    ['2024-17304', 'JOHANNA M SANCHO ESTATE', 'ESTATE', 'ATTORNEY-ASSISTED', /Letters of Administration through Formal Administration/]];
  for (const [cert, owner, et, badge, reason] of cases) {
    assert.equal(fl.entityType(owner), et, owner);
    const a = fl.recommendedApproach({...base, certificate_number: cert, previous_owner: owner, entity_type: 'ESTATE'}, T);
    assert.equal(a.badge, badge, owner); assert.match(a.reason, reason, owner); assert.ok(a.handler, owner);
  }
  const est = fl.recommendedApproach({...base, previous_owner: 'JOHANNA M SANCHO ESTATE'}, T);
  assert.equal(est.title, 'Attorney-Assisted Probate Claim'); assert.match(est.handler, /IOLTA disbursement coordination/); assert.match(est.handler, /attorney review/);
  assert.ok(est.checklist.some(i => i.id === 'letters'));
  const life = fl.recommendedApproach({...base, previous_owner: 'PAMELA GAYLE DANIELS LIFE ESTATE'}, T);
  assert.ok(life.checklist.some(i => /life tenant/.test(i.label)) && !life.checklist.some(i => i.id === 'attorney'));
  assert.match(fl.recommendedApproach({...base, previous_owner: 'BFI REAL ESTATE 1 LLC'}, T).handler, /financially disinterested notary .*never you/);
  assert.equal(fl.recommendedApproach({...base, previous_owner: 'LEONA M PRATT', docket: [{kind: 'interpleader'}]}, T).badge, 'ATTORNEY-ASSISTED');
  assert.equal(fl.skipTraceRoute({...base, previous_owner: 'LEONA M PRATT', docket: [{kind: 'interpleader'}]}).kind, 'claimed');
  assert.equal(fl.recommendedApproach({...base, previous_owner: 'LEONA M PRATT', liens: fl.parseRecordsIndex('MTG 03/14/2019 OR 4410/1123 $5,000.00 WELLS FARGO BANK NA')}, T).title, 'Attorney-Assisted Claim — Contested Liens');
  assert.equal(fl.recommendedApproach({...base, previous_owner: 'LEONA M PRATT', deceased: true}, T).badge, 'ATTORNEY-ASSISTED');
  assert.equal(fl.recommendedApproach({...base, previous_owner: 'MARGARET A DELANEY REVOCABLE TRUST', deceased: true}, T).badge, 'DIRECT · YOU + INDEPENDENT NOTARY');
});
