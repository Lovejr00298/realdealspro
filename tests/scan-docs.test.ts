import test from 'node:test'; import assert from 'node:assert/strict';
import {scanDocuments, validateFiles, openaiRequest, sanitizeExtract, SCAN_MODEL, SCAN_SCHEMA} from '../supabase/functions/_shared/scan-rules.ts';

const png = {name: 'parties.png', type: 'image/png', data: Buffer.from('fakepng').toString('base64')};
const pdf = {name: 'dr513.pdf', type: 'application/pdf', data: Buffer.from('%PDF-1.4').toString('base64')};
const KEY = 'sk-test-secret-value';
const ok = (body: unknown) => new Response(JSON.stringify(body), {status: 200, headers: {'Content-Type': 'application/json'}});
const extract = {document_types: ['overbid', 'bogus'], remaining_balance: 151737.58, original_overbid: null, payouts: [{payee_type: 'government', payee: 'Tax Collector', amount: 100.456, date: '2024-01-02'}, {payee_type: 'weird', payee: '', amount: null, date: 'x'}],
  parties: [{name: ' DEWAYNE  MCDONALD ', role: 'Titleholder'}], former_owners: ['dewayne mcdonald', 'DEWAYNE MCDONALD'], probate_cases: ['2023-cp-1'], deceased_estate: true,
  records: [{doc: 'MTG', recorded: '03/02/2015', book: 'BK 1100', page: '22', instrument: '', amount: -5, party: 'WELLS', releases_book: '', releases_page: '', releases_instrument: ''}], notes: 'ok'};

test('rejects missing key, wrong types, too many and oversized files before calling OpenAI', async () => {
  let calls = 0; const f = async () => { calls++; return ok({}); };
  assert.equal((await scanDocuments({files: [png]}, '', f)).body.code, 'not_configured');
  assert.match(String((await scanDocuments({files: []}, KEY, f)).body.error), /at least one/);
  assert.match(String((await scanDocuments({files: [{name: 'a.heic', type: 'image/heic', data: 'AAAA'}]}, KEY, f)).body.error), /not a PNG/);
  assert.match(String((await scanDocuments({files: Array(7).fill(png)}, KEY, f)).body.error), /up to 6/);
  assert.match(String(validateFiles([{...pdf, data: 'A'.repeat(12 * 1024 * 1024)}])), /over 8 MB/);
  assert.match(String(validateFiles([{...png, data: 'not base64!'}])), /could not be read/);
  assert.equal(calls, 0);
});

test('sends images and PDFs to gpt-5.4-mini with a strict JSON schema; key only in the Authorization header', async () => {
  let sent: any, headers: any;
  const f = async (url: string, init: RequestInit) => { assert.equal(url, 'https://api.openai.com/v1/responses'); headers = init.headers; sent = JSON.parse(String(init.body));
    return ok({output: [{type: 'message', content: [{type: 'output_text', text: JSON.stringify(extract)}]}]}); };
  const out = await scanDocuments({files: [png, pdf], context: {county: 'Orange', caseNo: '2023-1', owner: 'VERIFY ON COMPTROLLER PARTIES TAB'}}, KEY, f);
  assert.equal(out.status, 200);
  assert.equal(sent.model, SCAN_MODEL); assert.equal(SCAN_MODEL, 'gpt-5.4-mini');
  assert.equal(sent.text.format.type, 'json_schema'); assert.equal(sent.text.format.strict, true);
  const parts = sent.input[1].content; assert.equal(parts[1].type, 'input_image'); assert.match(parts[1].image_url, /^data:image\/png;base64,/);
  assert.equal(parts[2].type, 'input_file'); assert.match(parts[2].file_data, /^data:application\/pdf;base64,/);
  assert.equal(headers.Authorization, 'Bearer ' + KEY); assert.ok(!JSON.stringify(sent).includes(KEY)); assert.ok(!JSON.stringify(out.body).includes(KEY));
  const x: any = out.body.extract;
  assert.deepEqual(x.document_types, ['overbid']); assert.equal(x.remaining_balance, 151737.58); assert.equal(x.payouts.length, 1); assert.equal(x.payouts[0].amount, 100.46);
  assert.deepEqual(x.former_owners, ['DEWAYNE MCDONALD']); assert.deepEqual(x.probate_cases, ['2023-CP-1']); assert.equal(x.parties[0].name, 'DEWAYNE MCDONALD');
  assert.equal(x.records[0].book, '1100'); assert.equal(x.records[0].recorded, ''); assert.equal(x.records[0].amount, null);
});

test('every schema object is strict (all keys required, no extras)', () => {
  const walk = (s: any) => { if (s?.type === 'object') { assert.equal(s.additionalProperties, false); assert.deepEqual(s.required, Object.keys(s.properties)); Object.values(s.properties).forEach(walk); } if (s?.items) walk(s.items); };
  walk(SCAN_SCHEMA); assert.equal(openaiRequest([png]).text.format.name, 'county_document_scan');
});

test('OpenAI errors, refusals, bad JSON and timeouts are reported without retry or secrets', async () => {
  let calls = 0;
  const err = await scanDocuments({files: [png]}, KEY, async () => { calls++; return new Response(JSON.stringify({error: {code: 'model_not_found', message: 'secret ' + KEY}}), {status: 404}); });
  assert.equal(err.status, 502); assert.match(String(err.body.error), /\(model_not_found\)/); assert.ok(!JSON.stringify(err.body).includes(KEY)); assert.equal(calls, 1);
  const refusal = await scanDocuments({files: [png]}, KEY, async () => ok({output: [{content: [{type: 'refusal', refusal: 'no'}]}]}));
  assert.match(String(refusal.body.error), /declined/);
  const bad = await scanDocuments({files: [png]}, KEY, async () => ok({output_text: 'not json'}));
  assert.equal(bad.status, 502);
  const slow = await scanDocuments({files: [png]}, KEY, async () => { throw Object.assign(new Error('t'), {name: 'TimeoutError'}); });
  assert.equal(slow.status, 504); assert.match(String(slow.body.error), /timed out/);
  assert.throws(() => sanitizeExtract([]), /structured/);
});
