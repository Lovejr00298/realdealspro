// Emails each subscriber the surplus cases and foreclosure sales that appeared since the last run.
import {autoEnrichSaved} from '../_shared/auto-enrich.ts';
import {claimSignal,propertyScore,surplusScore,netSpread,permitsFeature} from '../_shared/v7-rules.ts';
import { createClient } from 'npm:@supabase/supabase-js@2.49.4';

const env = (k: string) => Deno.env.get(k) ?? '';
const DISCOVERY = 'https://realdeals.proverifyfield.com/county-discovery.json';
const APP = 'https://realdeals.proverifyfield.com';

import {collectItems,pickForUser,digestHtml,savedItems,type Setting} from '../_shared/digest.ts';
export {collectItems,pickForUser,digestHtml,savedItems} from '../_shared/digest.ts';

if (import.meta.main) Deno.serve(async req => {
  if (req.method !== 'POST') return new Response('POST only', { status: 405 });
  const db = createClient(env('SUPABASE_URL'), env('SUPABASE_SERVICE_ROLE_KEY'));
  const { data: cron } = await db.from('alert_cron').select('token').limit(1).maybeSingle();
  if (!cron?.token || req.headers.get('x-cron') !== cron.token) return new Response('Forbidden', { status: 403 });

  const r = await fetch(DISCOVERY + '?t=' + Date.now(), { headers: { 'User-Agent': 'Mozilla/5.0 RealDealsPro alerts' } });
  if (!r.ok) return Response.json({ error: 'discovery ' + r.status }, { status: 502 });
  const items = collectItems(await r.json());

  const seen = new Set<string>();
  for (let from = 0; ; from += 1000) {
    const { data, error } = await db.from('alert_seen').select('item_key').range(from, from + 999);
    if (error) return Response.json({ error: error.message }, { status: 500 });
    data.forEach(row => seen.add(row.item_key));
    if (data.length < 1000) break;
  }
  const fresh = [...new Map(items.filter(i => !seen.has(i.key)).map(i => [i.key, i])).values()];
  const firstRun = seen.size === 0;
  let emailed = 0;
  if (!firstRun && fresh.length && env('BREVO_API_KEY') && env('BREVO_FROM_EMAIL')) {
    const { data: settings } = await db.from('alert_settings').select('user_id,counties,min_surplus,foreclosures,auto_enrich_hot').eq('enabled', true);
    const { data: subs } = await db.from('subscriptions').select('user_id,status,plan').in('status', ['active', 'trialing']);
    const subscribed = new Set((subs ?? []).map(r => r.user_id));
    const owners = env('OUTREACH_ALLOWED_EMAILS').split(',').map(e => e.trim().toLowerCase()).filter(Boolean);
    for (const st of settings ?? []) {
      const {data:workspace}=await db.from('workspaces').select('data').eq('user_id',st.user_id).maybeSingle();
      const saved=savedItems(workspace?.data??{});
      const mine = pickForUser([...fresh,...saved], st as Setting);
      const subscription=(subs??[]).find(p=>p.user_id===st.user_id);
      if(!permitsFeature(subscription?.plan??'',subscription?.status??'','digest')){const {data:u}=await db.auth.admin.getUserById(st.user_id);if(!owners.includes(String(u?.user?.email??'').toLowerCase()))continue;}
      if (!mine.length) continue;
      const { data: u } = await db.auth.admin.getUserById(st.user_id);
      if (!u?.user?.email || !(subscribed.has(st.user_id) || owners.includes(u.user.email.toLowerCase()))) continue;
      if(st.auto_enrich_hot===true&&permitsFeature(subscription?.plan??'',subscription?.status??'','auto_reveal'))await autoEnrichSaved(db,st.user_id,workspace?.data??{},env('BATCHDATA_API_KEY'));
      const sent = await fetch('https://api.brevo.com/v3/smtp/email', {
        method: 'POST',
        headers: { 'api-key': env('BREVO_API_KEY'), 'Content-Type': 'application/json', Accept: 'application/json' },
        body: JSON.stringify({ sender: { email: env('BREVO_FROM_EMAIL'), name: 'RealDealsPro alerts' }, to: [{ email: u.user.email }],
          subject: `RealDealsPro: ${mine.length} new lead${mine.length > 1 ? 's' : ''} in your counties`, htmlContent: digestHtml(mine) }),
      });
      if (sent.ok) emailed++;
    }
  }
  for (let i = 0; i < fresh.length; i += 500) {
    await db.from('alert_seen').upsert(fresh.slice(i, i + 500).map(f => ({ item_key: f.key })), { onConflict: 'item_key', ignoreDuplicates: true });
  }
  return Response.json({ items: items.length, fresh: fresh.length, firstRun, emailed });
});
