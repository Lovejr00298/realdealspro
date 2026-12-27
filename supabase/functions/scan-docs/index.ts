// Reads county portal screenshots / PDFs with gpt-5.4-mini into reviewable JSON. Nothing is saved here; the app applies changes only after the user reviews them.
import { createClient } from 'npm:@supabase/supabase-js@2.49.4';
import { scanDocuments } from '../_shared/scan-rules.ts';

const env = (k: string) => Deno.env.get(k) ?? '';
const cors = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': 'authorization, apikey, content-type', 'Access-Control-Allow-Methods': 'POST, OPTIONS' };
const reply = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { ...cors, 'Content-Type': 'application/json' } });

Deno.serve(async req => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors });
  if (req.method !== 'POST') return reply(405, { error: 'POST only.' });
  const db = createClient(env('SUPABASE_URL'), env('SUPABASE_ANON_KEY'), { global: { headers: { Authorization: req.headers.get('Authorization') ?? '' } } });
  const { data: { user } } = await db.auth.getUser();
  if (!user) return reply(401, { error: 'Sign in to scan documents.' });
  let body: any;
  try { body = await req.json(); } catch { return reply(400, { error: 'Invalid request.' }); }
  if (body?.action === 'status') return reply(200, { configured: !!env('OPENAI_API_KEY') });
  // Pooled platform OPENAI_API_KEY is metered per plan tier; the spend is recorded before the
  // provider call so a crash can never exceed the cap, and never retried automatically.
  const { data: meter, error: meterError } = await db.rpc('v7_use_feature', { p_kind: 'scan' });
  if (meterError) return reply(403, { error: 'Usage meter unavailable. Try again shortly.', code: 'meter_unavailable' });
  if (!meter?.allowed) return reply(402, { error: meter?.error || 'Monthly AI scan allowance reached.', code: 'scan_cap', upgrade: true, usage: meter });
  const out = await scanDocuments(body, env('OPENAI_API_KEY'));
  if (out.status >= 500) console.error('scan-docs', out.status, out.body.code || out.body.error);
  return reply(out.status, out.body);
});
