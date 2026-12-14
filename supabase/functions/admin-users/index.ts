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

export function validFounder(cap: unknown,remaining: unknown):boolean {
 return typeof cap==='number'&&Number.isInteger(cap)&&cap>=0&&cap<=10000&&(remaining===null||typeof remaining==='number'&&Number.isInteger(remaining)&&remaining>=0&&remaining<=cap);
}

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
export const STATUSES = ['ACTIVE', 'COMING_SOON', 'ATTORNEY_ONLY', 'RESTRICTED'];
export const KINDS = ['attorney', 'title', 'notary'];

type PartnerEntry = { kind?: unknown; name?: unknown; states?: unknown; phone?: unknown; email?: unknown; website?: unknown; notes?: unknown; state?: unknown; firm_name?: unknown; counties_served?: unknown; flat_fee_review_accepted?: unknown; vetted?: unknown };
export function checkPartner(p: PartnerEntry): string | null {
  if (!KINDS.includes(String(p.kind))) return 'Pick attorney, title company or notary.';
  const name = String(p.name ?? '').trim();
  if (name.length < 2 || name.length > 200) return 'Enter the name.';
  if (p.vetted === true && (!String(p.notes??'').trim() || !/^[A-Z]{2}$/.test(String(p.state??'')) || !Array.isArray(p.counties_served) || !p.counties_served.length)) return 'Vetted entries need a state, county coverage and verification notes.';
  if (p.counties_served !== undefined && (!Array.isArray(p.counties_served) || p.counties_served.length > 100 || p.counties_served.some(c=>typeof c!=='string'||!c.trim()||c.length>100))) return 'Provide up to 100 county names.';
  if (p.website && !/^https:\/\//.test(String(p.website))) return 'The website must start with https://';
  return null;
}

export const liveEmailHtml = (state: string) =>
  `<p>Good news: <b>${state}</b>, the state you voted for, is now live in SQPR EquitySurplusPro.</p>` +
  `<p>Surplus cases and foreclosure lists for ${state} now load automatically where counties publish them. Open the app to pick your counties and turn on email alerts.</p>` +
  `<p><a href="https://realdeals.proverifyfield.com/">Open SQPR EquitySurplusPro</a></p>`;


if (import.meta.main) Deno.serve(async req => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors });
  if (req.method !== 'POST') return reply(405, { error: 'POST only.' });
  const auth = createClient(env('SUPABASE_URL'), env('SUPABASE_ANON_KEY'), { global: { headers: { Authorization: req.headers.get('Authorization') ?? '' } } });
  const { data: { user } } = await auth.auth.getUser();
  if (!user) return reply(401, { error: 'Sign in first.' });
  let body: { action?: string; email?: string; [k: string]: unknown };
  try { body = await req.json(); } catch { return reply(400, { error: 'Invalid request.' }); }
  const db = createClient(env('SUPABASE_URL'), env('SUPABASE_SERVICE_ROLE_KEY'));
  const { data: role } = await db.from('app_roles').select('role').eq('user_id', user.id).maybeSingle();
  if (!isOwner(user.email) && role?.role !== 'owner') return body.action === 'probe' ? reply(200, { owner: false }) : reply(403, { error: 'Only the app owner can manage users.' });

  if(body.action==='founder_settings_get'){
    const {data,error}=await db.rpc('v7_founder_settings');
    return error?reply(502,{error:'Founder settings unavailable.'}):reply(200,data);
  }
  if(body.action==='founder_settings'){
    if(!validFounder(body.cap,body.remaining_override))return reply(400,{error:'Enter a whole-number cap and remaining count between zero and the cap.'});
    const {data,error}=await db.rpc('v7_set_founder_settings',{p_cap:body.cap,p_remaining_override:body.remaining_override});
    return error?reply(502,{error:'Founder settings could not be saved.'}):reply(200,data);
  }

  if (body.action === 'state_status') {
    const { state, status } = body as { state?: string; status?: string };
    if (!STATUSES.includes(String(status))) return reply(400, { error: 'Unknown status.' });
    const { data: prev } = await db.from('us_states_ref').select('code,name,scraper_status').eq('code', String(state ?? '')).maybeSingle();
    if (!prev) return reply(404, { error: 'Unknown state.' });
    const { error: e1 } = await db.from('us_states_ref').update({ scraper_status: status, activated_at: status === 'ACTIVE' ? new Date().toISOString() : null }).eq('code', prev.code);
    const { error: e2 } = await db.from('us_counties_ref').update({ scraper_status: status }).eq('state_code', prev.code);
    if (e1 || e2) return reply(502, { error: (e1 ?? e2)!.message });
    let emailed = 0;
    if (status === 'ACTIVE' && prev.scraper_status !== 'ACTIVE' && env('BREVO_API_KEY') && env('BREVO_FROM_EMAIL')) {
      const { data: voters } = await db.from('state_expansion_votes').select('user_id').eq('state_code', prev.code);
      for (const v of voters ?? []) {
        const { data: u } = await db.auth.admin.getUserById(v.user_id);
        if (!u?.user?.email) continue;
        const sent = await fetch('https://api.brevo.com/v3/smtp/email', {
          method: 'POST',
          headers: { 'api-key': env('BREVO_API_KEY'), 'Content-Type': 'application/json', Accept: 'application/json' },
          body: JSON.stringify({ sender: { email: env('BREVO_FROM_EMAIL'), name: 'SQPR EquitySurplusPro' }, to: [{ email: u.user.email }],
            subject: 'Your Voted State Is Now Live!', htmlContent: liveEmailHtml(prev.name) }),
        });
        if (sent.ok) emailed++;
      }
    }
    return reply(200, { message: `${prev.name} is now ${String(status).replace('_', ' ').toLowerCase()}.` + (emailed ? ` Emailed ${emailed} voter${emailed > 1 ? 's' : ''}.` : '') });
  }

  if (body.action === 'partner_add') {
    const p = (body as { partner?: PartnerEntry }).partner ?? {};
    const invalid = checkPartner(p);
    if (invalid) return reply(400, { error: invalid });
    const clip = (v: unknown, n: number) => (String(v ?? '').trim().slice(0, n)) || null;
    const { error: e } = await db.from('partner_directory').insert({ kind: p.kind, name: clip(p.name, 200), states: clip(p.states, 200) ?? '', phone: clip(p.phone, 40), email: clip(p.email, 200), website: clip(p.website, 500), notes: clip(p.notes, 1000), state: clip(p.state,2), firm_name: clip(p.firm_name,200), counties_served: Array.isArray(p.counties_served)?p.counties_served.map(c=>String(c).trim()):[], flat_fee_review_accepted:p.flat_fee_review_accepted===true,vetted:p.vetted===true });
    if (e) return reply(502, { error: e.message });
    return reply(200, { message: 'Partner added.' });
  }

  if (body.action === 'partner_remove') {
    const { error: e } = await db.from('partner_directory').delete().eq('id', Number((body as { id?: unknown }).id));
    if (e) return reply(502, { error: e.message });
    return reply(200, { message: 'Partner removed.' });
  }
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
  if (!partners.length) return reply(200, { owner:true, users: rows });
  const [{ data: fees }, { data: spaces }, discovery] = await Promise.all([
    db.from('partner_fees').select('user_id,amount_due,status').in('user_id', partners),
    db.from('workspaces').select('user_id,data').in('user_id', partners),
    fetch('https://realdeals.proverifyfield.com/county-discovery.json').then(r => r.json()).catch(() => ({})),
  ]);
  return reply(200, { owner:true, users: rows.map(r => r.plan !== 'partner' ? r : {
    ...r,
    partner_due: (fees ?? []).filter(f => f.user_id === r.id && ['due', 'invoiced'].includes(f.status)).reduce((t, f) => t + Number(f.amount_due), 0),
    partner_paid: (fees ?? []).filter(f => f.user_id === r.id && f.status === 'paid').reduce((t, f) => t + Number(f.amount_due), 0),
    flags: unreported((spaces ?? []).find(w => w.user_id === r.id)?.data?.surplus ?? [], discovery),
  }) });
});
