// Emails each subscriber the surplus cases and foreclosure sales that appeared since the last run.
import { createClient } from 'npm:@supabase/supabase-js@2.49.4';

const env = (k: string) => Deno.env.get(k) ?? '';
const DISCOVERY = 'https://realdeals.proverifyfield.com/county-discovery.json';
const APP = 'https://realdeals.proverifyfield.com';

export type Item = { key: string; kind: 'surplus' | 'foreclosure'; county: string; label: string; amount: number; source: string };
export type Setting = { counties: string[]; min_surplus: number; foreclosures: boolean };
type Obj = Record<string, unknown>;
const s = (v: unknown) => (v == null ? '' : String(v)).trim();

export function collectItems(discovery: unknown): Item[] {
  const d = (discovery ?? {}) as Obj, items: Item[] = [];
  for (const [county, v] of Object.entries((d.counties ?? {}) as Obj)) {
    for (const r of ((v as Obj)?.records ?? []) as Obj[]) {
      const id = s(r.taxDeedId) || s(r.caseNo) || s(r.parcelId);
      if (!id) continue;
      const amount = Number(r.reportedBalance) || 0;
      items.push({ key: ['S', county, id, s(r.parcelId)].join('|'), kind: 'surplus', county, amount, source: s(r.source),
        label: `${county} surplus ${id}${r.parcelId ? ' (parcel ' + s(r.parcelId) + ')' : ''}: $${Math.round(amount).toLocaleString('en-US')}` });
    }
  }
  for (const [county, v] of Object.entries((d.foreclosureSales ?? {}) as Obj)) {
    for (const r of ((v as Obj)?.records ?? []) as Obj[]) {
      if (!s(r.caseNo)) continue;
      const amount = Number(r.judgment) || 0;
      items.push({ key: ['F', county, s(r.caseNo), s(r.saleDate)].join('|'), kind: 'foreclosure', county, amount, source: s(r.source),
        label: `${s(r.county) || county} foreclosure sale ${s(r.saleDate)}: case ${s(r.caseNo)}${r.address ? ', ' + s(r.address) : ''}${amount ? ', judgment $' + Math.round(amount).toLocaleString('en-US') : ''}` });
    }
  }
  return items;
}

export const pickForUser = (items: Item[], st: Setting) =>
  items.filter(i => (!st.counties?.length || st.counties.includes(i.county)) &&
    (i.kind === 'surplus' ? i.amount >= (Number(st.min_surplus) || 0) : st.foreclosures));

const esc = (t: string) => t.replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]!));

export function digestHtml(items: Item[]) {
  const surplus = items.filter(i => i.kind === 'surplus').sort((a, b) => b.amount - a.amount);
  const sales = items.filter(i => i.kind === 'foreclosure');
  const list = (rows: Item[]) => '<ul>' + rows.slice(0, 40).map(i => `<li>${esc(i.label)}${i.source ? ` — <a href="${esc(i.source)}">official source</a>` : ''}</li>`).join('') +
    (rows.length > 40 ? `<li>…and ${rows.length - 40} more in the app</li>` : '') + '</ul>';
  return `<p>New in your RealDealsPro counties since the last check:</p>` +
    (surplus.length ? `<h3>${surplus.length} new surplus case${surplus.length > 1 ? 's' : ''}</h3>${list(surplus)}` : '') +
    (sales.length ? `<h3>${sales.length} new foreclosure sale${sales.length > 1 ? 's' : ''}</h3>${list(sales)}` : '') +
    `<p><a href="${APP}">Open RealDealsPro</a>. Verify every amount with the clerk before contacting anyone. Change or stop these alerts in Settings → Email alerts.</p>`;
}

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
    const { data: settings } = await db.from('alert_settings').select('user_id,counties,min_surplus,foreclosures').eq('enabled', true);
    const { data: subs } = await db.from('subscriptions').select('user_id').in('status', ['active', 'trialing']);
    const subscribed = new Set((subs ?? []).map(r => r.user_id));
    const owners = env('OUTREACH_ALLOWED_EMAILS').split(',').map(e => e.trim().toLowerCase()).filter(Boolean);
    for (const st of settings ?? []) {
      const mine = pickForUser(fresh, st as Setting);
      if (!mine.length) continue;
      const { data: u } = await db.auth.admin.getUserById(st.user_id);
      if (!u?.user?.email || !(subscribed.has(st.user_id) || owners.includes(u.user.email.toLowerCase()))) continue;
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
