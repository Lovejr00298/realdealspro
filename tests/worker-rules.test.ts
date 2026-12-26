import test from 'node:test'; import assert from 'node:assert/strict';
import {validatePayload, normalizeRows, guardrail, proofProblem, sanitizeSunbiz, sunbizProblem, MAX_ROWS, RECHECK_MS} from '../supabase/functions/_shared/worker-rules.ts';

const owner = '123e4567-e89b-42d3-a456-426614174000';
const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 1, 2]).toString('base64');
const row = {county: 'Orange', certificate_number: '2023-1', extract: {former_owners: ['A LLC']}, proof: {type: 'image/png', data: png}};
const payload = (rows: unknown[] = [row]) => ({owner_id: owner, rows});

test('webhook payload validation is strict', () => {
  assert.equal(validatePayload(payload()), null);
  assert.match(String(validatePayload({})), /owner_id/);
  assert.match(String(validatePayload({owner_id: owner, rows: []})), /at least one/);
  assert.match(String(validatePayload(payload(Array(MAX_ROWS + 1).fill(row)))), new RegExp(`at most ${MAX_ROWS}`));
  assert.match(String(validatePayload(payload([{...row, county: 'Orange%'}]))), /county/);
  assert.match(String(validatePayload(payload([{...row, certificate_number: '2023%'}]))), /certificate_number/);
  assert.match(String(validatePayload(payload([{...row, source_url: 'http://example.com'}]))), /HTTPS/);
  assert.match(String(validatePayload(payload([{...row, checked_at: 'not-a-date'}]))), /checked_at/);
});

test('proof screenshots are type, size and magic-byte checked', () => {
  assert.equal(proofProblem(null), null);
  assert.equal(proofProblem(row.proof), null);
  assert.match(String(proofProblem({type: 'application/pdf', data: png})), /PNG, JPG or WEBP/);
  assert.match(String(proofProblem({type: 'image/png', data: Buffer.from('not a png').toString('base64')})), /does not match/);
  assert.match(String(proofProblem({type: 'image/png', data: 'bad!'})), /base64/);
});

test('normalization keeps structured evidence bounded and Sunbiz managers structured', () => {
  const [r] = normalizeRows(payload([{...row, notes: '  hello   <b>world</b>  ', sunbiz: {searched: true, matched: true, status: 'active', registered_agent: 'Agent', principal_address: '1 Main', managers: ['JANE — MGR', {name: 'BOB', title: 'Manager'}]}}]));
  assert.equal(r.notes, 'hello bworld/b');
  assert.equal(r.proof.name, 'proof');
  const sb = sanitizeSunbiz({searched: true, matched: true, status: 'active', registered_agent: 'Agent', principal_address: '1 Main', managers: ['JANE — MGR', {name: 'BOB', title: 'Manager'}]});
  assert.equal(sb?.status, 'ACTIVE');
  assert.deepEqual(sb?.managers[1], {name: 'BOB', title: 'Manager'});
});

test('entity Sunbiz is required only for LLC, INC or CORP owners', () => {
  assert.equal(sunbizProblem('MARY SMITH', null), null);
  assert.match(String(sunbizProblem('BFI REAL ESTATE 1 LLC', null)), /required/);
  assert.equal(sunbizProblem('BFI REAL ESTATE 1 LLC', {searched: true, matched: false}), null);
  assert.match(String(sunbizProblem('BFI REAL ESTATE 1 LLC', {searched: true, matched: true, status: 'ACTIVE'})), /Registered Agent/);
});

test('guardrail boundaries: strict floor and exactly seven days is outside the recent window', () => {
  const now = new Date('2026-12-26T12:00:00Z');
  assert.equal(guardrail({surplus_balance: 10000}, 10000, now).action, 'skip');
  assert.equal(guardrail({surplus_balance: 10000.01}, 10000, now).action, 'accept');
  assert.equal(guardrail({surplus_balance: 20000, worker_checked_at: new Date(now.getTime() - RECHECK_MS + 1000).toISOString()}, 0, now).action, 'skip');
  assert.equal(guardrail({surplus_balance: 20000, worker_checked_at: new Date(now.getTime() - RECHECK_MS).toISOString()}, 0, now).action, 'accept');
});
