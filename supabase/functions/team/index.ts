// Agency seats: the owner of an Agency White-Label tenant adds or removes agent accounts by email.
// Agents share the agency's branding and lookup pool; each agent's own cases stay private to that agent.
import { createClient } from 'npm:@supabase/supabase-js@2.49.4';

const env = (k: string) => Deno.env.get(k) ?? '';
const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};
const reply = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors, 'Content-Type': 'application/json' } });
const TENANT_TABLES = ['workspaces', 'skip_trace_lookups', 'signature_requests', 'signature_uploads'];
const OWNER_COLUMN: Record<string, string> = { workspaces: 'user_id', skip_trace_lookups: 'user_id', signature_requests: 'owner_id', signature_uploads: 'owner_id' };

export function seatProblem(action: string, seatLimit: number, agents: number, target: { id: string; tenantRole?: string } | null, ownerId: string): string | null {
  if (!target) return 'No account with that email. Ask them to create one in Settings → Storage & Connections first.';
  if (target.id === ownerId) return 'That is your own account.';
  if (action === 'add') {
    if (seatLimit <= 1) return 'Agent seats come with the Agency White-Label plan.';
    if (agents >= seatLimit - 1) return `All ${seatLimit - 1} agent seats are in use.`;
    if (target.tenantRole === 'agent') return 'That account is already an agent on a team.';
  }
  return null;
}

if (import.meta.main) Deno.serve(async req => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors });
  if (req.method !== 'POST') return reply(405, { error: 'POST only.' });
  const auth = createClient(env('SUPABASE_URL'), env('SUPABASE_ANON_KEY'), { global: { headers: { Authorization: req.headers.get('Authorization') ?? '' } } });
  const { data: { user } } = await auth.auth.getUser();
  if (!user) return reply(401, { error: 'Sign in first.' });
  let body: { action?: string; email?: string };
  try { body = await req.json(); } catch { return reply(400, { error: 'Invalid request.' }); }
  const db = createClient(env('SUPABASE_URL'), env('SUPABASE_SERVICE_ROLE_KEY'));
  const { data: tenant } = await db.from('tenants').select('id,seat_limit,name').eq('owner_id', user.id).maybeSingle();
  if (!tenant) return reply(403, { error: 'Only a team owner can manage seats.' });
  const { data: members } = await db.from('tenant_members').select('user_id,role').eq('tenant_id', tenant.id).eq('role', 'agent');
  const agents = members ?? [];
  const { data: list } = await db.auth.admin.listUsers({ perPage: 1000 });
  const users = list?.users ?? [];
  if (body.action === 'list') {
    return reply(200, { seat_limit: tenant.seat_limit, agents: agents.map(a => ({ id: a.user_id, email: users.find(u => u.id === a.user_id)?.email ?? '' })) });
  }
  if (body.action !== 'add' && body.action !== 'remove') return reply(400, { error: 'Unknown action.' });
  const found = users.find(u => (u.email ?? '').toLowerCase() === String(body.email ?? '').trim().toLowerCase());
  const { data: membership } = found ? await db.from('tenant_members').select('tenant_id,role').eq('user_id', found.id).maybeSingle() : { data: null };
  const problem = seatProblem(body.action, tenant.seat_limit, agents.length, found ? { id: found.id, tenantRole: membership?.role } : null, user.id);
  if (problem) return reply(400, { error: problem });
  let target = tenant.id;
  if (body.action === 'remove') {
    if (membership?.tenant_id !== tenant.id) return reply(400, { error: 'That account is not on your team.' });
    const { data: own } = await db.from('tenants').select('id').eq('owner_id', found!.id).maybeSingle();
    target = own?.id;
    if (!target) return reply(500, { error: 'Their own account space is missing.' });
  }
  const { error } = await db.from('tenant_members').update({ tenant_id: target, role: body.action === 'add' ? 'agent' : 'owner' }).eq('user_id', found!.id);
  if (error) return reply(502, { error: error.message });
  for (const t of TENANT_TABLES) await db.from(t).update({ tenant_id: target }).eq(OWNER_COLUMN[t], found!.id);
  return reply(200, { message: body.action === 'add' ? `${found!.email} is now an agent on your team.` : `${found!.email} was removed from your team.` });
});
