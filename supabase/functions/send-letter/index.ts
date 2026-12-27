// Sends one reviewed letter through Lob's Print & Mail API. LOB_API_KEY (test_ or live_) lives only in Supabase secrets.
// Each call makes at most one Lob request; failures are logged and never retried automatically.
import { createClient } from 'npm:@supabase/supabase-js@2.49.4';

const env = (k: string) => Deno.env.get(k) ?? '';
const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};
const reply = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors, 'Content-Type': 'application/json' } });

export const FIRST_CLASS = 1.066, CERTIFIED_ADD = 6.95;
export type MailClass = 'first_class' | 'certified';
export type Send = { name: string; address: string; body: string; mailClass: MailClass; caseKey: string; idempotencyKey: string; fromName?: string; fromAddress?: string };
type Lob = { id: string; expected_delivery_date?: string; send_date?: string; url?: string; tracking_number?: string | null; tracking_events?: { name?: string; time?: string }[]; deleted?: boolean };

export const letterCost = (c: MailClass) => c === 'certified' ? Math.round((FIRST_CLASS + CERTIFIED_ADD) * 1000) / 1000 : FIRST_CLASS;
export const keyMode = (key: string) => !key ? null : key.startsWith('test_') ? 'test' : 'live';

export function parseAddress(text: string) {
  const m = String(text || '').trim().match(/^(.+?),\s*([^,]+?),\s*([A-Za-z]{2})\s+(\d{5}(?:-\d{4})?)$/);
  if (!m) return null;
  return { address_line1: m[1], address_city: m[2], address_state: m[3].toUpperCase(), address_zip: m[4] };
}

export function sender(p: Partial<Send>) {
  return { name: (env('LOB_FROM_NAME') || p.fromName || '').trim(), address: (env('LOB_FROM_ADDRESS') || p.fromAddress || '').trim() };
}

export function validate(p: Send): string | null {
  if (!p || typeof p !== 'object') return 'Invalid request.';
  if (!String(p.name || '').trim() || String(p.name).trim().length > 40) return 'Recipient name is required (40 characters max).';
  if (!parseAddress(p.address)) return 'Mailing address must look like "123 Main St, Tampa, FL 33602".';
  if (!['first_class', 'certified'].includes(p.mailClass)) return 'Choose First-Class or Certified Mail.';
  if (!String(p.body || '').trim() || String(p.body).length > 6000) return 'Letter text is required (6,000 characters max).';
  if (/guarantee|government|official notice|final notice|you are owed/i.test(p.body)) return 'Letter wording implies a guarantee or government notice.';
  if (!p.caseKey || String(p.caseKey).length > 300) return 'Case is required.';
  if (!/^[A-Za-z0-9-]{16,64}$/.test(String(p.idempotencyKey || ''))) return 'Missing request key.';
  const from = sender(p);
  if (!from.name) return 'Business name is required (Branding or LOB_FROM_NAME).';
  if (!parseAddress(from.address)) return 'Business return address must look like "123 Main St, Tampa, FL 33602" (Branding or LOB_FROM_ADDRESS).';
  return null;
}

const escapeHtml = (s: string) => s.replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);
export const letterHtml = (body: string) =>
  `<html><body style="font-family:Georgia,serif;font-size:12pt;padding-top:3.5in">${escapeHtml(body).replace(/\n/g, '<br>')}</body></html>`;

export function lobPayload(p: Send) {
  const from = sender(p);
  return {
    description: ('SQPR letter ' + p.caseKey).slice(0, 255),
    to: { name: p.name.trim().slice(0, 40), ...parseAddress(p.address) },
    from: { name: from.name.slice(0, 40), ...parseAddress(from.address) },
    file: letterHtml(p.body),
    color: false,
    mail_type: 'usps_first_class',
    extra_service: p.mailClass === 'certified' ? 'certified' : null,
    use_type: 'marketing',
    metadata: { case_key: String(p.caseKey).slice(0, 500) },
  };
}

export const trackingStatus = (l: Lob) => l.deleted ? 'Canceled' : l.tracking_events?.length ? String(l.tracking_events[l.tracking_events.length - 1].name || 'In Transit') : 'Created';
const summary = (l: Lob) => ({ id: l.id, expectedDeliveryDate: l.expected_delivery_date ?? null, sendDate: l.send_date ?? null, trackingNumber: l.tracking_number ?? null, status: trackingStatus(l), url: l.url ?? null });
const auth = () => ({ Authorization: 'Basic ' + btoa(env('LOB_API_KEY') + ':') });

if (import.meta.main) Deno.serve(async req => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors });
  if (req.method !== 'POST') return reply(405, { error: 'POST only.' });
  const db = createClient(env('SUPABASE_URL'), env('SUPABASE_ANON_KEY'), { global: { headers: { Authorization: req.headers.get('Authorization') ?? '' } } });
  const { data: { user } } = await db.auth.getUser();
  if (!user) return reply(401, { error: 'Sign in to send letters.' });
  const allowed = env('OUTREACH_ALLOWED_EMAILS').split(',').map(s => s.trim().toLowerCase()).filter(Boolean).includes(String(user.email).toLowerCase());
  let p: Send & { action?: string; id?: string };
  try { p = await req.json(); } catch { return reply(400, { error: 'Invalid request.' }); }
  const mode = keyMode(env('LOB_API_KEY'));
  if (p?.action === 'status') return reply(200, { configured: Boolean(mode), mode, allowed, fromConfigured: Boolean(env('LOB_FROM_ADDRESS')) });
  if (!allowed) return reply(403, { error: 'This account is not allowed to send letters.' });
  if (!mode) return reply(400, { error: 'Lob isn’t connected yet. Add LOB_API_KEY in Supabase → Edge Functions → Secrets.' });

  if (p?.action === 'track') {
    if (!/^ltr_[A-Za-z0-9]+$/.test(String(p.id || ''))) return reply(400, { error: 'Invalid letter ID.' });
    const { data: mine } = await db.from('outreach_sends').select('id').eq('provider_id', p.id).eq('channel', 'mail').maybeSingle();
    if (!mine) return reply(404, { error: 'Letter not found for this account.' });
    const r = await fetch('https://api.lob.com/v1/letters/' + p.id, { headers: auth() });
    const data = await r.json().catch(() => ({}));
    if (!r.ok) return reply(502, { error: 'Lob tracking lookup failed: ' + (data.error?.message ?? r.status) });
    return reply(200, { ...summary(data), mode });
  }

  if (p?.action !== 'send') return reply(400, { error: 'Unknown action.' });
  const problem = validate(p);
  if (problem) return reply(400, { error: problem });
  const contact = p.address.trim().toLowerCase();
  const { data: blocked } = await db.from('outreach_suppression').select('contact').eq('contact', contact).maybeSingle();
  if (blocked) return reply(409, { error: 'This address is on your do-not-contact list.' });
  const campaignKey = 'letter:' + p.caseKey + ':' + p.idempotencyKey, cost = letterCost(p.mailClass);
  // Plan-tier monthly letter allowance: the spend is recorded before the Lob call so a crash
  // can never exceed the cap. Lob idempotency still protects against double-sends.
  const { data: meter, error: meterError } = await db.rpc('v7_use_feature', { p_kind: 'letter' });
  if (meterError) return reply(503, { error: 'Usage meter unavailable. Try again shortly; nothing was sent.' });
  if (!meter?.allowed) return reply(402, { error: meter?.error || 'Monthly letter allowance reached.', code: 'letter_cap', upgrade: true, usage: meter });
  let r: Response, data: Lob & { error?: { message?: string } };
  try {
    r = await fetch('https://api.lob.com/v1/letters', {
      method: 'POST',
      headers: { ...auth(), 'Content-Type': 'application/json', 'Idempotency-Key': p.idempotencyKey },
      body: JSON.stringify(lobPayload(p)),
    });
    data = await r.json().catch(() => ({} as Lob));
  } catch {
    const error = 'Lob didn’t respond. Check your Lob dashboard before sending again; nothing was retried.';
    await db.from('outreach_sends').insert({ channel: 'mail', contact, campaign_key: campaignKey, status: 'failed', detail: error });
    return reply(502, { error });
  }
  if (!r.ok || !data.id) {
    const error = 'Lob rejected the letter: ' + (data.error?.message ?? r.status) + '. Nothing was retried.';
    await db.from('outreach_sends').insert({ channel: 'mail', contact, campaign_key: campaignKey, status: 'failed', detail: error });
    return reply(502, { error });
  }
  await db.from('outreach_sends').insert({ channel: 'mail', contact, campaign_key: campaignKey, provider_id: data.id, status: 'sent', detail: JSON.stringify({ mode, mailClass: p.mailClass, cost }) });
  return reply(200, { ...summary(data), mode, mailClass: p.mailClass, cost });
});
