// Looks up owner phone numbers and emails through BatchData. The provider key lives only in Supabase secrets.
import { createClient } from 'npm:@supabase/supabase-js@2.49.4';
import { lookupAccess, reserveLookup, finishLookup, featureAccess } from '../_shared/access.ts';

const env = (k: string) => Deno.env.get(k) ?? '';
const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};
const reply = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors, 'Content-Type': 'application/json' } });

export type Lookup = { name?: string; first?: string; last?: string; street: string; city: string; state: string; zip: string };
type Phone = { number: string; type: string; dnc: boolean };

export function validateLookup(p: Lookup): string | null {
  if (!p || ![p.street, p.city, p.state, p.zip].every(v => typeof v === 'string' && v.trim())) return 'A full mailing address is required.';
  if (!/^[A-Za-z]{2}$/.test(p.state.trim()) || !/^\d{5}(-?\d{4})?$/.test(p.zip.trim())) return 'Enter a valid state and ZIP code.';
  if ([p.name ?? '', p.street, p.city].some(v => v.length > 200)) return 'Lookup details are too long.';
  if ([p.first, p.last].some(v => v !== undefined && (typeof v !== 'string' || v.length > 60))) return 'Lookup details are too long.';
  return null;
}

const hasPerson = (p: Lookup) => Boolean(p.first?.trim() && p.last?.trim());

export const lookupKey = (p: Lookup) =>
  [p.street, p.city, p.state, p.zip.slice(0, 5), ...(hasPerson(p) ? [p.first!, p.last!] : [])].map(v => v.trim().toUpperCase().replace(/\s+/g, ' ')).join('|');

// Sending the person's name asks BatchData for that person at the address instead of whoever lives there now.
export function skipTraceRequest(p: Lookup) {
  return {
    propertyAddress: { street: p.street.trim(), city: p.city.trim(), state: p.state.trim().toUpperCase(), zip: p.zip.trim().slice(0, 5) },
    ...(hasPerson(p) ? { name: { first: p.first!.trim(), last: p.last!.trim() } } : {}),
  };
}

type Person = { name: string; owner: boolean; deceased?: boolean; relation?: string };
const fullName = (n: unknown) => {
  if (typeof n === 'string') return n.trim().toUpperCase();
  const o = (n && typeof n === 'object' ? n : {}) as Record<string, unknown>;
  return String(o.full ?? [o.first, o.middle, o.last].filter(Boolean).join(' ')).trim().toUpperCase();
};

export function extractContacts(data: unknown) {
  const phones = new Map<string, Phone>();
  const emails = new Set<string>();
  const names = new Set<string>();
  const people = new Map<string, Person>();
  const person = (p: Person) => { const key = p.name + '|' + (p.relation ?? ''); if (p.name && !people.has(key)) people.set(key, p); };
  const walk = (value: unknown, depth: number) => {
    if (depth > 8 || value === null || typeof value !== 'object') return;
    if (Array.isArray(value)) return value.forEach(item => walk(item, depth + 1));
    const o = value as Record<string, unknown>;
    if (Array.isArray(o.phoneNumbers)) for (const p of o.phoneNumbers as Record<string, unknown>[]) {
      const number = String(p?.number ?? '').replace(/\D/g, '').replace(/^1(?=\d{10}$)/, '');
      if (number.length === 10 && !phones.has(number)) phones.set(number, { number, type: String(p.type ?? ''), dnc: Boolean(p.dnc) });
    }
    const name = o.name as Record<string, unknown> | undefined;
    if (name && typeof name === 'object' && !Array.isArray(name)) {
      const full = String(name.full ?? [name.first, name.middle, name.last].filter(Boolean).join(' ')).trim().toUpperCase();
      if (full) names.add(full);
    }
    if (Array.isArray(o.emails)) for (const e of o.emails as unknown[]) {
      const email = String(typeof e === 'string' ? e : (e as Record<string, unknown>)?.email ?? '').trim().toLowerCase();
      if (/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) emails.add(email);
    }
    // V1 returns one person (the owner match); V3 marks each person with propertyOwner and deceased.
    if (Array.isArray(o.persons)) for (const p of o.persons as Record<string, unknown>[]) {
      const death = (p?.death && typeof p.death === 'object' ? p.death : {}) as Record<string, unknown>;
      person({ name: fullName(p?.name), owner: p?.propertyOwner !== false, deceased: p?.deceased === true || death.deceased === true });
    }
    for (const key of ['relatives', 'associates']) if (Array.isArray(o[key])) for (const r of o[key] as Record<string, unknown>[]) {
      person({ name: fullName(r?.name ?? r), owner: false, relation: String(r?.relationship ?? r?.relation ?? r?.type ?? (key === 'relatives' ? 'relative' : 'associate')).slice(0, 60) });
    }
    for (const [key, item] of Object.entries(o)) if (key !== 'phoneNumbers' && key !== 'emails') walk(item, depth + 1);
  };
  walk(data, 0);
  return { names: [...names].slice(0, 5), phones: [...phones.values()].slice(0, 10), emails: [...emails].slice(0, 10), people: [...people.values()].slice(0, 12) };
}

export function batchError(data: any): string | null {
  const code = Number(data?.status?.code ?? 200);
  return code >= 400 ? 'BatchData rejected the lookup: ' + (data?.status?.text ?? data?.status?.message ?? code) : null;
}

if (import.meta.main) Deno.serve(async req => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors });
  if (req.method !== 'POST') return reply(405, { error: 'POST only.' });
  const db = createClient(env('SUPABASE_URL'), env('SUPABASE_ANON_KEY'), { global: { headers: { Authorization: req.headers.get('Authorization') ?? '' } } });
  const { data: { user } } = await db.auth.getUser();
  if (!user) return reply(401, { error: 'Sign in to look up owners.' });
  if (!env('BATCHDATA_API_KEY')) return reply(503, { error: "Phone and email lookup isn't connected yet. Add your BatchData API key in Supabase secrets as BATCHDATA_API_KEY." });

  let p: Lookup;
  try { p = await req.json(); } catch { return reply(400, { error: 'Invalid request.' }); }
  const problem = validateLookup(p);
  if (problem) return reply(400, { error: problem });
  const key = lookupKey(p);
  const { data: cached } = await db.from('skip_trace_lookups').select('result').eq('query_key', key).order('created_at', { ascending: false }).limit(1).maybeSingle();
  if (cached && (cached.result?.phones?.length || cached.result?.emails?.length)) return reply(200, { ...cached.result, cached: true });
  const since = new Date(Date.now() - 86400000).toISOString();
  const { count } = await db.from('skip_trace_lookups').select('id', { count: 'exact', head: true }).gte('created_at', since);
  if ((count ?? 0) >= Number(env('SKIP_TRACE_DAILY_LIMIT') || 50)) return reply(429, { error: 'Daily lookup limit reached.' });

  const reservation=await reserveLookup(db,user,'skip',key);
  if(reservation.error)return reply(403,{error:reservation.error});
  try{
  const r = await fetch('https://api.batchdata.com/api/v1/property/skip-trace', {
    method: 'POST',
    headers: { Authorization: 'Bearer ' + env('BATCHDATA_API_KEY'), 'Content-Type': 'application/json', Accept: 'application/json' },
    body: JSON.stringify({ requests: [skipTraceRequest(p)] }),
  });
  const data = await r.json().catch(() => ({}));
  if (!r.ok) {await finishLookup(db,reservation.id,'failed');return reply(502, { error: 'BatchData rejected the lookup: ' + (data?.status?.message ?? r.status) });}
  const failed = batchError(data);
  if (failed) {await finishLookup(db,reservation.id,'failed');return reply(502, { error: failed });}
  const result = { ...extractContacts(data), matched: data?.results?.meta?.results?.matchCount ?? null };
  await db.from('skip_trace_lookups').insert({ query_key: key, result });
  await finishLookup(db,reservation.id,'completed');
  return reply(200, result);
  }catch{await finishLookup(db,reservation.id,'failed');return reply(502,{error:'Provider request failed. The attempt was recorded; no automatic paid retry was made.'});}

});
