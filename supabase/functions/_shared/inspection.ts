// ProVerifyField inspection handoff: validates and sends a structured request, and applies signed status callbacks.
type Db = {from: (t: string) => any};
type Get = (k: string) => string;
type Fetch = typeof fetch;

export const CHECKLIST: Record<string, string> = {
  exterior_photos: 'Timestamped photos of every side of the structure',
  roof: 'Roof condition and visible damage',
  exterior_condition: 'Siding, windows, doors and foundation condition',
  occupancy: 'Occupancy signs (vehicles, lights, mail, utilities)',
  vacancy: 'Vacancy signs (boarded openings, overgrowth, notices)',
  notices: 'Posted code-violation, condemnation or utility notices',
  access: 'Access, gates, fencing and safety hazards',
  neighborhood: 'Street view and neighboring property conditions',
};
export const OWNER_STATUS = ['owner_occupied', 'absentee', 'vacant', 'deceased_estate', 'unknown'] as const;
export const STATUSES = ['queued', 'sent', 'scheduled', 'in_progress', 'completed', 'cancelled', 'failed'] as const;
const OPEN = ['queued', 'sent', 'scheduled', 'in_progress'];
const COLUMNS = 'id,deal_ref,address,parcel_id,county,owner_status,checklist,status,external_id,report_url,detail,created_at,updated_at';
export type InspectionRequest = {deal_ref: string; address: string; parcel_id?: string; county: string; state?: string; owner_status: string; checklist: string[]; notes?: string};

const clean = (v: unknown, max: number) => String(v ?? '').replace(/[\u0000-\u001f]+/g, ' ').trim().slice(0, max);
export const inspectionReady = (get: Get) => /^https:\/\//.test(get('PROVERIFYFIELD_INSPECTION_URL')) && Boolean(get('PROVERIFYFIELD_API_KEY') && get('PROVERIFYFIELD_WEBHOOK_SECRET'));

export function inspectionProblem(p: InspectionRequest): string | null {
  if (!p || typeof p !== 'object') return 'Invalid request.';
  if (!clean(p.deal_ref, 400) || !clean(p.address, 300) || !clean(p.county, 80)) return 'Address, county and deal reference are required.';
  if (!(OWNER_STATUS as readonly string[]).includes(p.owner_status)) return 'Choose the owner status.';
  if (!Array.isArray(p.checklist) || !p.checklist.length || p.checklist.length > 20 || p.checklist.some(k => !CHECKLIST[k])) return 'Choose at least one checklist item.';
  if (p.state && !/^[A-Z]{2}$/.test(p.state)) return 'State must be a two-letter code.';
  return null;
}

export function inspectionPayload(id: string, p: InspectionRequest, callbackUrl: string, now: Date) {
  return {
    schema: 'rdp.inspection-request.v2', request_id: id, created_at: now.toISOString(), callback_url: callbackUrl,
    deal_reference: clean(p.deal_ref, 400),
    property: {address: clean(p.address, 300), parcel_id: clean(p.parcel_id, 80) || null, county: clean(p.county, 80), state: p.state || null},
    owner_status: p.owner_status,
    checklist: [...new Set(p.checklist)].map(key => ({key, label: CHECKLIST[key]})),
    requested_evidence: ['GPS position and accuracy', 'Timestamped site photos', 'Observed condition notes'],
    notes: clean(p.notes, 1000) || null,
  };
}

const hex = (b: ArrayBuffer) => [...new Uint8Array(b)].map(x => x.toString(16).padStart(2, '0')).join('');
export async function signBody(secret: string, body: string) {
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(secret), {name: 'HMAC', hash: 'SHA-256'}, false, ['sign']);
  return 'sha256=' + hex(await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(body)));
}
export async function verifySignature(secret: string, body: string, header: string | null) {
  if (!secret || !header) return false;
  const expected = await signBody(secret, body);
  if (expected.length !== header.length) return false;
  let diff = 0;
  for (let i = 0; i < expected.length; i++) diff |= expected.charCodeAt(i) ^ header.charCodeAt(i);
  return diff === 0;
}

export function receiverStatus(value: unknown): string | null {
  const s = String(value ?? '').toLowerCase().replace(/[\s-]+/g, '_');
  const map: Record<string, string> = {received: 'sent', accepted: 'sent', pending: 'sent', sent: 'sent', assigned: 'scheduled', scheduled: 'scheduled',
    in_progress: 'in_progress', started: 'in_progress', en_route: 'in_progress', completed: 'completed', complete: 'completed', done: 'completed',
    cancelled: 'cancelled', canceled: 'cancelled', rejected: 'failed', failed: 'failed'};
  return map[s] ?? null;
}

export async function requestInspection(admin: Db, userId: string, p: InspectionRequest, {get, fetcher = fetch, now = new Date()}: {get: Get; fetcher?: Fetch; now?: Date}) {
  const problem = inspectionProblem(p);
  if (problem) return {status: 400, body: {error: problem}};
  if (!inspectionReady(get)) return {status: 400, body: {error: "ProVerifyField isn't connected yet. Download the request and send it to your inspector."}};
  const row = {user_id: userId, deal_ref: clean(p.deal_ref, 400), address: clean(p.address, 300), parcel_id: clean(p.parcel_id, 80) || null, county: clean(p.county, 80),
    owner_status: p.owner_status, checklist: [...new Set(p.checklist)], status: 'queued'};
  const {data: queued, error} = await admin.from('inspection_requests').insert(row).select(COLUMNS).single();
  if (error) return error.code === '23505' ? {status: 409, body: {error: 'An inspection is already open for this property.'}} : {status: 503, body: {error: 'Inspection log unavailable. Nothing was sent.'}};
  const body = JSON.stringify(inspectionPayload(queued.id, p, get('SUPABASE_URL').replace(/\/$/, '') + '/functions/v1/inspection-webhook', now));
  let update: Record<string, unknown>, status = 200, message = '';
  try {
    const r = await fetcher(get('PROVERIFYFIELD_INSPECTION_URL'), {method: 'POST', signal: AbortSignal.timeout(15000), headers: {
      Authorization: 'Bearer ' + get('PROVERIFYFIELD_API_KEY'), 'Content-Type': 'application/json', 'Idempotency-Key': queued.id,
      'X-RealDealsPro-Signature': await signBody(get('PROVERIFYFIELD_WEBHOOK_SECRET'), body)}, body});
    const data = await r.json().catch(() => ({})) as Record<string, unknown>;
    if (!r.ok) throw Error('ProVerifyField rejected the request (' + r.status + ')' + (data.error ? ': ' + clean(data.error, 160) : '.'));
    const external = clean(data.inspection_id ?? data.id, 200);
    update = {status: receiverStatus(data.status) ?? 'sent', external_id: external || null, report_url: /^https:\/\//.test(String(data.report_url ?? '')) ? clean(data.report_url, 500) : null,
      detail: 'Received by ProVerifyField' + (external ? ' (' + external + ')' : '') + '.'};
  } catch (e) {
    message = e instanceof Error && e.message.startsWith('ProVerifyField') ? e.message : 'ProVerifyField did not confirm the request. Check with them before sending again.';
    update = {status: 'failed', detail: message.slice(0, 500)};
    status = 502;
  }
  const {data: saved} = await admin.from('inspection_requests').update({...update, updated_at: now.toISOString()}).eq('id', queued.id).eq('status', 'queued').select(COLUMNS).single();
  const inspection = saved || {...queued, ...update};
  return {status, body: status === 200 ? {ok: true, inspection} : {error: message, inspection}};
}

// Signed receiver callback: {request_id, status, detail?, report_url?, inspection_id?}. Closed requests never reopen.
export async function applyCallback(admin: Db, raw: string, signature: string | null, {get, now = new Date()}: {get: Get; now?: Date}) {
  if (!(await verifySignature(get('PROVERIFYFIELD_WEBHOOK_SECRET'), raw, signature))) return {status: 401, body: {error: 'Bad signature.'}};
  let p: Record<string, unknown>;
  try { p = JSON.parse(raw); } catch { return {status: 400, body: {error: 'Invalid JSON.'}}; }
  const id = String(p.request_id ?? ''), next = receiverStatus(p.status);
  if (!/^[0-9a-f-]{36}$/i.test(id) || !next) return {status: 400, body: {error: 'request_id and a known status are required.'}};
  const update: Record<string, unknown> = {status: next, updated_at: now.toISOString(), detail: clean(p.detail, 500) || 'ProVerifyField status: ' + next.replace('_', ' ') + '.'};
  if (/^https:\/\//.test(String(p.report_url ?? ''))) update.report_url = clean(p.report_url, 500);
  if (p.inspection_id) update.external_id = clean(p.inspection_id, 200);
  const {data, error} = await admin.from('inspection_requests').update(update).eq('id', id).in('status', OPEN).select('id,status').maybeSingle();
  if (error) return {status: 503, body: {error: 'Update failed.'}};
  return data ? {status: 200, body: {ok: true, status: data.status}} : {status: 404, body: {error: 'No open request with that id.'}};
}

export async function listInspections(admin: Db, userId: string, dealRef: string) {
  const {data, error} = await admin.from('inspection_requests').select(COLUMNS).eq('user_id', userId).eq('deal_ref', dealRef).order('created_at', {ascending: false}).limit(20);
  if (error) throw error;
  return data || [];
}
