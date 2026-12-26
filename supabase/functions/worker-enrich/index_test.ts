import {assertEquals} from 'jsr:@std/assert@1';
import {processRows, secretMatches} from './index.ts';

const owner = '123e4567-e89b-42d3-a456-426614174000';
const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 1, 2, 3]).toString('base64');
const extract = {
  document_types: ['tax_deed_parties'], remaining_balance: 25000, original_overbid: null, payouts: [],
  parties: [{name: 'BFI REAL ESTATE 1 LLC', role: 'Titleholder'}], former_owners: ['BFI REAL ESTATE 1 LLC'],
  probate_cases: [], deceased_estate: false, records: [], notes: '',
};
const sunbiz = {
  searched: true, matched: true, entity_name: 'BFI REAL ESTATE 1 LLC', status: 'ACTIVE', document_number: 'L230001',
  registered_agent: 'REGISTERED AGENT INC', principal_address: '100 Main St, Orlando, FL 32801',
  managers: [{name: 'JANE MANAGER', title: 'MGR'}],
};
function row(over: Record<string, unknown> = {}) {
  return {county: 'Orange', certificate_number: '2023-1', extract, sunbiz, proof: {type: 'image/png', data: png, name: 'proof'}, source_url: 'https://or.occompt.com/', ...over};
}
function payload(rows: unknown[]) {
  return {owner_id: owner, worker: 'test-worker', run_id: 'run-1', rows};
}
function fakeDb({record, floor = 0}: {record: any; floor?: number}) {
  const writes: any = {upserts: [], updates: [], uploads: []};
  const qb = (table: string) => {
    const q: any = {
      table, select: () => q,
      eq: () => q.terminal === 'update' ? {error: null} : q,
      ilike: () => q,
      maybeSingle: async () => ({data: table === 'alert_settings' ? (floor ? {min_surplus: floor} : null) : record, error: null}),
      update: (value: unknown) => {writes.updates.push({table, value}); q.terminal = 'update'; return q;},
      upsert: (value: unknown) => {writes.upserts.push({table, value}); return {error: null};},
    };
    return q;
  };
  return {
    writes,
    from: qb,
    storage: {from: () => ({upload: (path: string, bytes: Uint8Array, opts: unknown) => {writes.uploads.push({path, bytes, opts}); return {error: null};}})},
  };
}

Deno.test('worker secret comparison is exact', async () => {
  assertEquals(await secretMatches('secret-one', 'secret-one'), true);
  assertEquals(await secretMatches('secret-one ', 'secret-one'), false);
  assertEquals(await secretMatches('secret-two', 'secret-one'), false);
  assertEquals(await secretMatches('', 'secret-one'), false);
});

Deno.test('accepted entity row stages extract, Sunbiz and proof without overwriting case fields', async () => {
  const db = fakeDb({record: {id: 44, surplus_balance: 30000, previous_owner: 'VERIFY ON COMPTROLLER PARTIES TAB'}});
  const out = await processRows(db as never, payload([row()]));
  assertEquals(out.accepted, 1);
  assertEquals(out.results[0].status, 'staged');
  assertEquals(db.writes.uploads.length, 1);
  assertEquals(db.writes.upserts[0].table, 'fl_worker_enrichments');
  assertEquals(db.writes.upserts[0].value.status, 'staged');
  assertEquals(db.writes.upserts[0].value.extract.remaining_balance, 25000);
  assertEquals(db.writes.upserts[0].value.sunbiz.status, 'ACTIVE');
  assertEquals(db.writes.upserts[0].value.sunbiz.managers[0].name, 'JANE MANAGER');
  assertEquals(db.writes.updates, [{table: 'fl_surplus_records', value: {worker_checked_at: db.writes.updates[0].value.worker_checked_at, worker_status: 'staged'}}]);
  assertEquals(Object.keys(db.writes.updates[0].value).sort(), ['worker_checked_at', 'worker_status']);
});

Deno.test('guardrails enforce strict floor, unvetted rows and the 7-day recheck window', async () => {
  for (const [record, floor, reason] of [
    [{id: 1, surplus_balance: 10000}, 10000, 'below_floor'],
    [{id: 1, surplus_balance: 10001, audited_at: '2026-12-01T00:00:00Z'}, 10000, 'already_vetted'],
    [{id: 1, surplus_balance: 10001, worker_checked_at: new Date().toISOString()}, 10000, 'recently_checked'],
  ] as const) {
    const db = fakeDb({record, floor});
    const out = await processRows(db as never, payload([row()]));
    assertEquals(out.results[0].reason, reason);
    assertEquals(db.writes.upserts.length, 0);
    assertEquals(db.writes.updates.length, 0);
  }
});

Deno.test('CAPTCHA tags Needs 1-tap screenshot and stops later rows in the same run', async () => {
  const db = fakeDb({record: {id: 7, surplus_balance: 30000}});
  const out = await processRows(db as never, payload([row({captcha: true, extract: undefined, sunbiz: undefined}), row({certificate_number: '2023-2'})]));
  assertEquals(out.results[0].status, 'captcha');
  assertEquals(db.writes.updates[0].value.worker_status, 'needs_screenshot');
  assertEquals(db.writes.upserts[0].value.status, 'captcha');
  assertEquals(String(db.writes.upserts[0].value.notes).includes('Needs 1-tap screenshot'), true);
  assertEquals(out.results[1].reason, 'run_stopped_captcha');
  assertEquals(db.writes.upserts.length, 1);
});

Deno.test('LLC/INC/Corp rows require complete Sunbiz status, agent and principal address when matched', async () => {
  const missing = fakeDb({record: {id: 8, surplus_balance: 30000}});
  const noSunbiz = await processRows(missing as never, payload([row({sunbiz: undefined})]));
  assertEquals(noSunbiz.results[0].reason, 'sunbiz_incomplete');
  const incomplete = fakeDb({record: {id: 8, surplus_balance: 30000}});
  const bad = await processRows(incomplete as never, payload([row({sunbiz: {...sunbiz, registered_agent: ''}})]));
  assertEquals(bad.results[0].reason, 'sunbiz_incomplete');
  const clear = fakeDb({record: {id: 8, surplus_balance: 30000}});
  const noMatch = await processRows(clear as never, payload([row({sunbiz: {searched: true, matched: false}})]));
  assertEquals(noMatch.results[0].status, 'staged');
  assertEquals(noMatch.results[0].sunbiz, false);
});
