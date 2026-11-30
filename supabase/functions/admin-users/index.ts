// App-owner user management: list accounts and give or remove free access (plan 'comp'). Owners are OUTREACH_ALLOWED_EMAILS.
import { createClient } from 'npm:@supabase/supabase-js@2.49.4';
import { monthStart } from '../_shared/access.ts';
import { unreported } from '../_shared/partner.ts';

const env = (k: string) => Deno.env.get(k) ?? '';
const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};
const reply = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors, 'Content-Type': 'application/json' } });

export const isOwner = (email: string | undefined, list = env('OUTREACH_ALLOWED_EMAILS')) =>
  list.split(',').map(s => s.trim().toLowerCase()).filter(Boolean).includes(String(email ?? '').toLowerCase());

type User = { id: string; email?: string; created_at?: string; email_confirmed_at?: string | null; last_sign_in_at?: string | null };
type Sub = { user_id: string; status: string; plan: string | null };

export function summarize(users: User[], subs: Sub[], lookups: { user_id: string; query_key: string }[], owners = env('OUTREACH_ALLOWED_EMAILS')) {
  const sub = new Map(subs.map(s => [s.user_id, s]));
  return users.map(u => {
    const mine = lookups.filter(l => l.user_id === u.id);
    const s = sub.get(u.id);
    return {
      id: u.id, email: u.email ?? '', joined: u.created_at ?? null, confirmed: !!u.email_confirmed_at, last_sign_in: u.last_sign_in_at ?? null,
      owner: isOwner(u.email, owners), status: s?.status ?? 'none', plan: s?.plan ?? null,
      property: mine.filter(l => l.query_key.startsWith('PROPERTY|')).length,
      skip: mine.filter(l => !l.query_key.startsWith('PROPERTY|')).length,
    };
  }).sort((a, b) => String(b.joined).localeCompare(String(a.joined)));
}

const PAID = ['active', 'trialing', 'past_due'];

if (import.meta.main) Deno.serve(async req => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors });
  if (req.method !== 'POST') return reply(405, { error: 'POST only.' });
  const auth = createClient(env('SUPABASE_URL'), env('SUPABASE_ANON_KEY'), { global: { headers: { Authorization: req.headers.get('Authorization') ?? '' } } });
  const { data: { user } } = await auth.auth.getUser();
  if (!user) return reply(401, { error: 'Sign in first.' });
  let body: { action?: string; email?: string };
  try { body = await req.json(); } catch { return reply(400, { error: 'Invalid request.' }); }
  if (!isOwner(user.email)) return body.action === 'probe' ? reply(200, { owner: false }) : reply(403, { error: 'Only the app owner can manage users.' });
  const db = createClient(env('SUPABASE_URL'), env('SUPABASE_SERVICE_ROLE_KEY'));
  const { data: list, error } = await db.auth.admin.listUsers({ page: 1, perPage: 1000 });
  if (error) return reply(502, { error: error.message });
  const users = list.users as User[];

  if (body.action === 'grant' || body.action === 'revoke') {
    const email = String(body.email ?? '').trim().toLowerCase();
    const target = users.find(u => u.email?.toLowerCase() === email);
    if (!target) return reply(404, { error: `No account for ${email || 'that email'} yet. Ask them to create one under Settings → Storage & Connections, then try again.` });
    const { data: sub } = await db.from('subscriptions').select('status,plan').eq('user_id', target.id).maybeSingle();
    if (body.action === 'grant') {
      if (sub && PAID.includes(sub.status) && sub.plan !== 'comp') return reply(409, { error: `${email} already has a paid subscription.` });
      const { error: e } = await db.from('subscriptions').upsert({ user_id: target.id, status: 'active', plan: 'comp', updated_at: new Date().toISOString() }, { onConflict: 'user_id' });
      if (e) return reply(502, { error: e.message });
      return reply(200, { message: `${email} now has free access.` });
    }
    if (sub?.plan !== 'comp') return reply(409, { error: `${email} doesn't have free access.` });
    const { error: e } = await db.from('subscriptions').update({ status: 'none', plan: null, updated_at: new Date().toISOString() }).eq('user_id', target.id);
    if (e) return reply(502, { error: e.message });
    return reply(200, { message: `Free access removed for ${email}.` });
  }

  const [{ data: subs }, { data: lookups }] = await Promise.all([
    db.from('subscriptions').select('user_id,status,plan'),
    db.from('skip_trace_lookups').select('user_id,query_key').gte('created_at', monthStart()).range(0, 9999),
  ]);
  const rows = summarize(users, subs ?? [], lookups ?? []);
  const partners = rows.filter(r => r.plan === 'partner').map(r => r.id);
  if (!partners.length) return reply(200, { users: rows });
  const [{ data: fees }, { data: spaces }, discovery] = await Promise.all([
    db.from('partner_fees').select('user_id,amount_due,status').in('user_id', partners),
    db.from('workspaces').select('user_id,data').in('user_id', partners),
    fetch('https://realdeals.proverifyfield.com/county-discovery.json').then(r => r.json()).catch(() => ({})),
  ]);
  return reply(200, { users: rows.map(r => r.plan !== 'partner' ? r : {
    ...r,
    partner_due: (fees ?? []).filter(f => f.user_id === r.id && ['due', 'invoiced'].includes(f.status)).reduce((t, f) => t + Number(f.amount_due), 0),
    partner_paid: (fees ?? []).filter(f => f.user_id === r.id && f.status === 'paid').reduce((t, f) => t + Number(f.amount_due), 0),
    flags: unreported((spaces ?? []).find(w => w.user_id === r.id)?.data?.surplus ?? [], discovery),
  }) });
});
