// Claimant uploads (government photo ID, signed W-9) from the public signing page into the private case-vault bucket.
import { createClient } from 'npm:@supabase/supabase-js@2.49.4';

const env = (k: string) => Deno.env.get(k) ?? '';
const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};
const reply = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors, 'Content-Type': 'application/json' } });

export const TYPES: Record<string, string> = {
  'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp', 'image/heic': 'heic', 'application/pdf': 'pdf',
};
export const MAX_BYTES = 10 * 1024 * 1024;
export const MAX_PER_REQUEST = 10;

export type Upload = { request_id?: unknown; kind?: unknown; content_type?: unknown; data?: unknown };

export function checkUpload(body: Upload): string | null {
  if (typeof body.request_id !== 'string' || !/^[0-9a-f-]{36}$/i.test(body.request_id)) return 'This signing link is incomplete.';
  if (body.kind !== 'photo_id' && body.kind !== 'w9') return 'Choose Photo ID or W-9.';
  if (typeof body.content_type !== 'string' || !TYPES[body.content_type]) return 'Upload a photo (JPG, PNG, WEBP, HEIC) or a PDF.';
  if (typeof body.data !== 'string' || !body.data) return 'Choose a file to upload.';
  if (body.data.length * 3 / 4 > MAX_BYTES) return 'The file is larger than 10 MB. Take a smaller photo or scan.';
  return null;
}

export const decode = (b64: string) => Uint8Array.from(atob(b64), c => c.charCodeAt(0));

if (import.meta.main) Deno.serve(async req => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors });
  if (req.method !== 'POST') return reply(405, { error: 'POST only.' });
  let body: Upload;
  try { body = await req.json(); } catch { return reply(400, { error: 'Invalid request.' }); }
  const invalid = checkUpload(body);
  if (invalid) return reply(400, { error: invalid });
  const db = createClient(env('SUPABASE_URL'), env('SUPABASE_SERVICE_ROLE_KEY'));
  const { data: request } = await db.from('signature_requests').select('id,owner_id,status,tenant_id').eq('id', body.request_id).maybeSingle();
  if (!request || request.status === 'void') return reply(404, { error: 'This signing link has expired or been withdrawn.' });
  const { count } = await db.from('signature_uploads').select('id', { count: 'exact', head: true }).eq('request_id', request.id);
  if ((count ?? 0) >= MAX_PER_REQUEST) return reply(429, { error: 'Upload limit reached for this document. Contact the sender.' });
  let bytes: Uint8Array;
  try { bytes = decode(body.data as string); } catch { return reply(400, { error: 'The file could not be read.' }); }
  if (bytes.length > MAX_BYTES) return reply(400, { error: 'The file is larger than 10 MB.' });
  const type = body.content_type as string;
  const path = `${request.owner_id}/${request.id}/${body.kind}-${Date.now()}.${TYPES[type]}`;
  const { error: up } = await db.storage.from('case-vault').upload(path, bytes, { contentType: type, upsert: false });
  if (up) return reply(502, { error: 'Upload failed. Try again.' });
  const { error: row } = await db.from('signature_uploads').insert({ request_id: request.id, owner_id: request.owner_id, tenant_id: request.tenant_id, kind: body.kind, path, content_type: type, size_bytes: bytes.length });
  if (row) return reply(502, { error: 'Upload failed. Try again.' });
  return reply(200, { message: body.kind === 'w9' ? 'W-9 uploaded.' : 'Photo ID uploaded.' });
});
