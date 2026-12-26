// Read-only county worker intake. Auth is x-worker-secret === WORKER_WEBHOOK_SECRET only; no user JWT fallback.
// Successful rows are staged in fl_worker_enrichments and only worker_checked_at/worker_status metadata is written on the case row.
import {createClient} from 'npm:@supabase/supabase-js@2.49.4';
import {validatePayload, normalizeRows, guardrail, sanitizeWorkerExtract, sunbizProblem, proofExtension, MAX_PROOF_BYTES, ENTITY_RE} from '../_shared/worker-rules.ts';

const env = (k: string) => Deno.env.get(k) ?? '';
const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'content-type, x-worker-secret',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};
const reply = (status: number, body: unknown) => new Response(JSON.stringify(body), {status, headers: {...cors, 'Content-Type': 'application/json'}});
const MAX_BODY_BYTES = 20 * 1024 * 1024;

async function sha256(text: string) {
  const bytes = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return [...new Uint8Array(bytes)].map(b => b.toString(16).padStart(2, '0')).join('');
}
export async function secretMatches(provided: string, expected: string) {
  if (!provided || !expected) return false;
  const a = await sha256(provided), b = await sha256(expected);
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}
const b64decode = (data: string) => Uint8Array.from(atob(data), c => c.charCodeAt(0));

type Db = any;
async function uploadProof(db: Db, owner: string, recordId: number, row: any) {
  if (!row.proof) return null;
  const bytes = b64decode(row.proof.data);
  if (bytes.length > MAX_PROOF_BYTES) throw Error('proof_too_large');
  const path = `${owner}/${recordId}/${crypto.randomUUID()}.${proofExtension(row.proof.type)}`;
  const {error} = await db.storage.from('county-worker-proofs').upload(path, bytes, {contentType: row.proof.type, upsert: false});
  if (error) throw Error('proof_upload_failed');
  return path;
}

export async function processRows(db: Db, body: any) {
  const rows = normalizeRows(body), owner = body.owner_id;
  const {data: setting, error: settingError} = await db.from('alert_settings').select('min_surplus').eq('user_id', owner).maybeSingle();
  if (settingError) throw Error('floor_lookup_failed');
  const floor = Math.max(0, Number(setting?.min_surplus) || 0);
  const results: any[] = [];
  let stopped = false;
  for (const row of rows) {
    const key = {county: row.county, certificate_number: row.certificate_number};
    if (stopped) {
      results.push({...key, status: 'skipped', reason: 'run_stopped_captcha'});
      continue;
    }
    const {data: recordData, error: lookupError} = await db.from('fl_surplus_records')
      .select('id,surplus_balance,previous_owner,audited_at,worker_checked_at,worker_status')
      .eq('owner_id', owner).eq('state', 'FL').ilike('county', row.county).ilike('certificate_number', row.certificate_number).maybeSingle();
    if (lookupError) throw Error('record_lookup_failed');
    const record: any = recordData;
    const gate = guardrail(record, floor);
    if (!record) {
      results.push({...key, status: 'skipped', reason: 'not_found'});
    } else if (gate.action === 'skip') {
      results.push({...key, status: 'skipped', reason: gate.reason, detail: gate.detail});
    } else {
      try {
        const extract = row.captcha ? {} : sanitizeWorkerExtract(row);
        const ownerName = extract.former_owners?.[0] || String(record.previous_owner || '');
        if (!row.captcha) {
          const sbProblem = sunbizProblem(ownerName, row.sunbiz);
          if (sbProblem) {
            results.push({...key, status: 'rejected', reason: 'sunbiz_incomplete', detail: sbProblem});
            if (row.captcha) stopped = true;
            continue;
          }
        }
        const proofPath = await uploadProof(db, owner, record.id, row);
        const enrichment = {
          owner_id: owner,
          fl_record_id: record.id,
          state: 'FL',
          county: row.county,
          certificate_number: row.certificate_number,
          status: row.captcha ? 'captcha' : 'staged',
          extract,
          sunbiz: row.captcha ? null : (ENTITY_RE.test(ownerName) ? row.sunbiz : null),
          captcha: row.captcha,
          proof_path: proofPath,
          source_url: row.source_url || null,
          notes: row.captcha ? (row.notes ? row.notes + ' ' : '') + 'CAPTCHA encountered; run stopped. Needs 1-tap screenshot.' : row.notes || null,
          worker_name: String(body.worker || 'read-only-playwright').slice(0, 120),
          run_id: String(body.run_id || '').slice(0, 120) || null,
          checked_at: row.checked_at,
          applied_at: null,
        };
        const {error: up} = await db.from('fl_worker_enrichments').upsert(enrichment, {onConflict: 'fl_record_id'});
        if (up) throw Error('stage_failed');
        const {error: meta} = await db.from('fl_surplus_records').update({worker_checked_at: row.checked_at, worker_status: row.captcha ? 'needs_screenshot' : 'staged'}).eq('id', record.id);
        if (meta) throw Error('tag_failed');
        results.push({...key, status: row.captcha ? 'captcha' : 'staged', proof: Boolean(proofPath), sunbiz: Boolean(enrichment.sunbiz?.matched)});
      } catch (e) {
        const reason = (e as Error).message || 'invalid_extract';
        results.push({...key, status: 'rejected', reason: reason === 'extract has no usable county facts' ? 'empty_extract' : reason});
      }
    }
    if (row.captcha) stopped = true;
  }
  return {floor, accepted: results.filter(r => r.status === 'staged').length, captcha: results.filter(r => r.status === 'captcha').length, skipped: results.filter(r => r.status === 'skipped').length, rejected: results.filter(r => r.status === 'rejected').length, results};
}

if (import.meta.main) Deno.serve(async req => {
  if (req.method === 'OPTIONS') return new Response('ok', {headers: cors});
  if (req.method !== 'POST') return reply(405, {error: 'POST only.'});
  const expected = env('WORKER_WEBHOOK_SECRET');
  if (!expected) return reply(503, {error: 'Worker webhook is not configured. Add WORKER_WEBHOOK_SECRET in Supabase → Edge Functions → Secrets.', code: 'not_configured'});
  if (!await secretMatches(req.headers.get('x-worker-secret') || '', expected)) return reply(401, {error: 'Invalid worker secret.'});
  const length = Number(req.headers.get('content-length') || 0);
  if (length > MAX_BODY_BYTES) return reply(413, {error: 'Payload is too large.'});
  let body: any;
  try { body = await req.json(); } catch { return reply(400, {error: 'Invalid JSON.'}); }
  const invalid = validatePayload(body);
  if (invalid) return reply(400, {error: invalid});
  try {
    const db = createClient(env('SUPABASE_URL'), env('SUPABASE_SERVICE_ROLE_KEY'));
    return reply(200, await processRows(db, body));
  } catch {
    return reply(502, {error: 'County worker results could not be staged. No case fields were changed.'});
  }
});
