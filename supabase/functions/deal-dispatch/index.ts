// Sends reviewed deal summaries to matched buyers and vetted partners, and records verified delivery status.
import {createClient} from 'npm:@supabase/supabase-js@2.49.4';
import {featureAccess} from '../_shared/access.ts';
import {listDispatches, providerReady, refreshDispatches, sendDispatch} from '../_shared/dispatch-worker.ts';

const env = (k: string) => Deno.env.get(k) ?? '';
const cors = {'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': 'authorization, apikey, content-type', 'Access-Control-Allow-Methods': 'POST, OPTIONS'};
const reply = (status: number, body: unknown) => new Response(JSON.stringify(body), {status, headers: {...cors, 'Content-Type': 'application/json'}});

if (import.meta.main) Deno.serve(async req => {
  if (req.method === 'OPTIONS') return new Response('ok', {headers: cors});
  if (req.method !== 'POST') return reply(405, {error: 'POST only.'});
  try {
    const db = createClient(env('SUPABASE_URL'), env('SUPABASE_ANON_KEY'), {global: {headers: {Authorization: req.headers.get('Authorization') ?? ''}}});
    const {data: {user}, error} = await db.auth.getUser();
    if (error || !user) return reply(401, {error: 'Sign in to send.'});
    const p = await req.json().catch(() => null);
    if (!p || typeof p !== 'object') return reply(400, {error: 'Invalid request.'});
    const kind = p.recipient_kind === 'partner' ? 'partner' : 'buyer';
    const denied = await featureAccess(db, user, kind === 'partner' ? 'partner_referral' : 'buyer_match');
    if (denied) return reply(403, {error: denied});
    const admin = createClient(env('SUPABASE_URL'), env('SUPABASE_SERVICE_ROLE_KEY'), {auth: {persistSession: false}});
    const dealRef = String(p.deal_ref || '').trim();
    if (p.action === 'status' || p.action === 'refresh') {
      if (!dealRef) return reply(400, {error: 'Deal reference is required.'});
      const checked = p.action === 'refresh' ? await refreshDispatches(admin, user.id, dealRef, {get: env}) : 0;
      return reply(200, {configured: {email: providerReady('email', env), sms: providerReady('sms', env)}, checked, dispatches: await listDispatches(admin, user.id, dealRef)});
    }
    if (p.action !== 'send') return reply(400, {error: 'Unknown action.'});
    const result = await sendDispatch(admin, user.id, {...p, recipient_kind: kind}, {get: env, fromName: String(p.from_name || '').slice(0, 80)});
    return reply(result.status, result.body);
  } catch {
    return reply(503, {error: 'Delivery service unavailable. Check the delivery log before resending.'});
  }
});
