// Sends a field-inspection request to ProVerifyField and lists its tracked status for the signed-in user.
import {createClient} from 'npm:@supabase/supabase-js@2.49.4';
import {featureAccess} from '../_shared/access.ts';
import {inspectionReady, listInspections, requestInspection} from '../_shared/inspection.ts';

const env = (k: string) => Deno.env.get(k) ?? '';
const cors = {'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': 'authorization, apikey, content-type', 'Access-Control-Allow-Methods': 'POST, OPTIONS'};
const reply = (status: number, body: unknown) => new Response(JSON.stringify(body), {status, headers: {...cors, 'Content-Type': 'application/json'}});

if (import.meta.main) Deno.serve(async req => {
  if (req.method === 'OPTIONS') return new Response('ok', {headers: cors});
  if (req.method !== 'POST') return reply(405, {error: 'POST only.'});
  try {
    const db = createClient(env('SUPABASE_URL'), env('SUPABASE_ANON_KEY'), {global: {headers: {Authorization: req.headers.get('Authorization') ?? ''}}});
    const {data: {user}, error} = await db.auth.getUser();
    if (error || !user) return reply(401, {error: 'Sign in to request inspections.'});
    const denied = await featureAccess(db, user, 'inspection_bridge');
    if (denied) return reply(403, {error: denied});
    const p = await req.json().catch(() => null);
    if (!p || typeof p !== 'object') return reply(400, {error: 'Invalid request.'});
    const admin = createClient(env('SUPABASE_URL'), env('SUPABASE_SERVICE_ROLE_KEY'), {auth: {persistSession: false}});
    if (p.action === 'status') {
      const dealRef = String(p.deal_ref || '').trim();
      if (!dealRef) return reply(400, {error: 'Deal reference is required.'});
      return reply(200, {configured: inspectionReady(env), inspections: await listInspections(admin, user.id, dealRef)});
    }
    if (p.action !== 'send') return reply(400, {error: 'Unknown action.'});
    const result = await requestInspection(admin, user.id, p, {get: env});
    return reply(result.status, result.body);
  } catch {
    return reply(503, {error: 'Inspection service unavailable. Check the inspection status before sending again.'});
  }
});
