// Validation and guardrails for the read-only county worker webhook. The worker may stage evidence, never overwrite case fields.
import {sanitizeExtract} from './scan-rules.ts';

export const MAX_ROWS = 25;
export const MAX_PROOF_BYTES = 4 * 1024 * 1024;
export const RECHECK_MS = 7 * 24 * 60 * 60 * 1000;
export const PROOF_TYPES: Record<string, string> = {'image/png': 'png', 'image/jpeg': 'jpg', 'image/webp': 'webp'};
export const ENTITY_RE = /\b(LLC|INC|CORP)\b/i;
export const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

const clip = (v: unknown, n = 160) => String(v ?? '').replace(/\s+/g, ' ').trim().slice(0, n);
const clean = (v: unknown, n = 160) => clip(v, n).replace(/[<>]/g, '');
const arr = (v: unknown, n = 30) => Array.isArray(v) ? v.slice(0, n) : [];
export const countyOk = (v: unknown) => /^[A-Za-z][A-Za-z .'-]{1,39}$/.test(String(v || '').trim()) && !/[%_]/.test(String(v || ''));

export function proofBytes(data: string): number {
  const s = String(data || '').replace(/\s/g, '');
  return Math.floor(s.length * 3 / 4) - (s.endsWith('==') ? 2 : s.endsWith('=') ? 1 : 0);
}
function bytesOf(data: string): Uint8Array | null {
  try { return Uint8Array.from(atob(String(data).replace(/\s/g, '')), c => c.charCodeAt(0)); } catch { return null; }
}
export function proofProblem(proof: any): string | null {
  if (proof == null) return null;
  if (!proof || typeof proof !== 'object' || Array.isArray(proof)) return 'Proof must be an object with type and base64 data.';
  if (!PROOF_TYPES[proof.type]) return 'Proof screenshot must be a PNG, JPG or WEBP image.';
  if (typeof proof.data !== 'string' || !/^[A-Za-z0-9+/=\s]+$/.test(proof.data) || !proof.data.trim()) return 'Proof screenshot could not be read as base64.';
  const n = proofBytes(proof.data);
  if (!n || n > MAX_PROOF_BYTES) return 'Proof screenshot must be 4 MB or smaller.';
  const b = bytesOf(proof.data);
  const magic = proof.type === 'image/png' ? b && b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47
    : proof.type === 'image/jpeg' ? b && b[0] === 0xff && b[1] === 0xd8
    : b && b.length > 12 && String.fromCharCode(...b.slice(0, 4)) === 'RIFF' && String.fromCharCode(...b.slice(8, 12)) === 'WEBP';
  return magic ? null : 'Proof screenshot content does not match its image type.';
}

export function sanitizeSunbiz(input: any) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) return null;
  const managers = arr(input.managers, 25).map((m: any) => typeof m === 'string'
    ? {name: clean(m, 120), title: ''}
    : {name: clean(m?.name, 120), title: clean(m?.title ?? m?.role, 80)}).filter(m => m.name);
  const out = {
    searched: input.searched !== false,
    matched: input.matched === true,
    entity_name: clean(input.entity_name, 160).toUpperCase(),
    status: clean(input.status, 60).toUpperCase(),
    document_number: clean(input.document_number, 40),
    registered_agent: clean(input.registered_agent, 160),
    principal_address: clean(input.principal_address, 240),
    managers,
  };
  return out.searched || out.matched ? out : null;
}
export function sunbizProblem(owner: string, sunbiz: any): string | null {
  if (!ENTITY_RE.test(owner)) return null;
  if (!sunbiz || sunbiz.searched !== true) return 'Sunbiz results are required for LLC, INC or CORP owners; send sunbiz.searched true even when no entity matches.';
  if (!sunbiz.matched) return null;
  if (!sunbiz.status || !sunbiz.registered_agent || !sunbiz.principal_address) return 'A matched Sunbiz entity needs status, Registered Agent and principal mailing address.';
  return null;
}

export function meaningfulExtract(x: any): boolean {
  return !!(x && (x.remaining_balance != null || x.original_overbid != null || x.payouts?.length || x.parties?.length || x.former_owners?.length || x.probate_cases?.length || x.deceased_estate || x.records?.length));
}
export type WorkerRow = {
  county: string; certificate_number: string; captcha: boolean; extract: any; sunbiz: any; proof: any;
  source_url: string; notes: string; checked_at: string;
};
export function validatePayload(body: any): string | null {
  if (!body || typeof body !== 'object' || Array.isArray(body)) return 'Send a JSON object with owner_id and rows.';
  if (!UUID_RE.test(String(body.owner_id || ''))) return 'owner_id must be the workspace user UUID.';
  if (!Array.isArray(body.rows) || !body.rows.length) return 'Send at least one row.';
  if (body.rows.length > MAX_ROWS) return `Send at most ${MAX_ROWS} rows per run.`;
  for (const [i, raw] of body.rows.entries()) {
    const label = `Row ${i + 1}`;
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return `${label}: invalid row.`;
    if (!countyOk(raw.county)) return `${label}: county must be a Florida county name.`;
    const cert = raw.certificate_number ?? raw.case_number;
    if (typeof cert !== 'string' || !cert.trim() || cert.trim().length > 80 || /[%_]/.test(cert)) return `${label}: certificate_number is required (80 characters max).`;
    if (raw.captcha !== undefined && typeof raw.captcha !== 'boolean') return `${label}: captcha must be true or false.`;
    if (raw.checked_at !== undefined && !Number.isFinite(Date.parse(raw.checked_at))) return `${label}: checked_at is not a valid date.`;
    if (raw.source_url !== undefined && raw.source_url !== '' && !/^https:\/\//i.test(String(raw.source_url))) return `${label}: source_url must be HTTPS.`;
    if (proofProblem(raw.proof)) return `${label}: ${proofProblem(raw.proof)}`;
  }
  return null;
}
export function normalizeRows(body: any): WorkerRow[] {
  return body.rows.map((raw: any) => ({
    county: clean(raw.county, 40),
    certificate_number: clean(raw.certificate_number ?? raw.case_number, 80),
    captcha: raw.captcha === true,
    extract: raw.extract,
    sunbiz: sanitizeSunbiz(raw.sunbiz),
    proof: raw.proof ? {type: raw.proof.type, data: String(raw.proof.data).replace(/\s/g, ''), name: clean(raw.proof.name, 100) || 'proof'} : null,
    source_url: clean(raw.source_url, 500),
    notes: clean(raw.notes, 500),
    checked_at: Number.isFinite(Date.parse(raw.checked_at)) ? new Date(raw.checked_at).toISOString() : new Date().toISOString(),
  }));
}

export type ExistingRecord = {surplus_balance?: unknown; audited_at?: unknown; worker_checked_at?: unknown; worker_status?: unknown; previous_owner?: unknown};
export type Decision = {action: 'accept'} | {action: 'skip'; reason: 'below_floor' | 'already_vetted' | 'recently_checked'; detail: string};
/** Server-side run guardrails: strict dollar floor, unvetted rows only, and no recheck inside 7 days. */
export function guardrail(record: ExistingRecord | null, floor: number, now = new Date()): Decision {
  if (!record) return {action: 'skip', reason: 'already_vetted', detail: 'not_found'};
  const balance = Number(record.surplus_balance);
  if (!Number.isFinite(balance) || !(balance > floor)) return {action: 'skip', reason: 'below_floor', detail: `balance ${Number.isFinite(balance) ? balance : 'unknown'} is not above floor ${floor}`};
  if (record.audited_at || record.worker_status === 'applied') return {action: 'skip', reason: 'already_vetted', detail: 'row already has a completed vetting review'};
  const checked = Date.parse(String(record.worker_checked_at || ''));
  if (Number.isFinite(checked) && checked > now.getTime() - RECHECK_MS) return {action: 'skip', reason: 'recently_checked', detail: 'row was checked within the last 7 days'};
  return {action: 'accept'};
}

export function sanitizeWorkerExtract(row: WorkerRow): any {
  const x = sanitizeExtract(row.extract || {});
  if (!meaningfulExtract(x)) throw Error('extract has no usable county facts');
  return x;
}
export const proofExtension = (type: string) => PROOF_TYPES[type] || 'bin';
