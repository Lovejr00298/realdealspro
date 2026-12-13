// ProVerifyField status callbacks, authenticated by an HMAC signature over the raw body (X-ProVerifyField-Signature: sha256=<hex>).
import {createClient} from 'npm:@supabase/supabase-js@2.49.4';
import {applyCallback} from '../_shared/inspection.ts';

const env = (k: string) => Deno.env.get(k) ?? '';

if (import.meta.main) Deno.serve(async req => {
  if (req.method !== 'POST') return new Response(JSON.stringify({error: 'POST only.'}), {status: 405});
  const raw = await req.text();
  if (raw.length > 20000) return new Response(JSON.stringify({error: 'Too large.'}), {status: 413});
  const admin = createClient(env('SUPABASE_URL'), env('SUPABASE_SERVICE_ROLE_KEY'), {auth: {persistSession: false}});
  const result = await applyCallback(admin, raw, req.headers.get('X-ProVerifyField-Signature'), {get: env});
  return new Response(JSON.stringify(result.body), {status: result.status, headers: {'Content-Type': 'application/json'}});
});
