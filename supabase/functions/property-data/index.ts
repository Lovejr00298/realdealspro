// Paid per-property mortgage, lien and equity lookup through BatchData. The provider key lives only in Supabase secrets.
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

export type Place = { street: string; city: string; state: string; zip?: string };
type Obj = Record<string, unknown>;
const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : null);
const str = (v: unknown) => (typeof v === 'string' ? v : '');
const obj = (v: unknown): Obj => (v && typeof v === 'object' && !Array.isArray(v) ? v as Obj : {});

export function validatePlace(p: Place): string | null {
  if (!p || ![p.street, p.city, p.state].every(v => typeof v === 'string' && v.trim())) return 'A street, city and state are required.';
  if (!/^[A-Za-z]{2}$/.test(p.state.trim()) || (p.zip && !/^\d{5}(-?\d{4})?$/.test(String(p.zip).trim()))) return 'Enter a valid state and ZIP code.';
  if ([p.street, p.city].some(v => v.length > 200)) return 'Address is too long.';
  return null;
}

export const placeKey = (p: Place) =>
  'PROPERTY|' + [p.street, p.city, p.state, String(p.zip ?? '').slice(0, 5)].map(v => v.trim().toUpperCase().replace(/\s+/g, ' ')).join('|');

export function summarize(data: unknown) {
  const p = obj((obj(obj(data).results).properties as unknown[] | undefined)?.[0]);
  if (!Object.keys(p).length) return null;
  const v = obj(p.valuation), o = obj(p.openLien), last = obj(obj(p.sale).lastSale);
  return {
    value: num(v.estimatedValue), low: num(v.priceRangeMin), high: num(v.priceRangeMax), confidence: num(v.confidenceScore),
    equity: num(v.equityCurrentEstimatedBalance), equityPercent: num(v.equityPercent), ltv: num(v.ltv),
    openLoans: num(o.totalOpenLienCount), openBalance: num(o.totalOpenLienBalance),
    loans: (Array.isArray(o.mortgages) ? o.mortgages : []).slice(0, 5).map(m => {
      const l = obj(m);
      return { lender: str(l.lenderName), type: str(l.loanType), recorded: str(l.recordingDate).slice(0, 10), amount: num(l.loanAmount),
        balance: num(l.currentEstimatedBalance), rate: num(l.currentEstimatedInterestRate), payment: num(l.estimatedPaymentAmount) };
    }),
    lastSalePrice: num(last.price), lastSaleDate: str(last.saleDate).slice(0, 10),
    involuntaryLiens: Object.keys(obj(p.involuntaryLien)).length > 0,
    foreclosure: Object.keys(obj(p.foreclosure)).length > 0,
    salePropensity: str(obj(p.intel).salePropensityCategory),
  };
}

if (import.meta.main) Deno.serve(async req => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors });
  if (req.method !== 'POST') return reply(405, { error: 'POST only.' });
  const db = createClient(env('SUPABASE_URL'), env('SUPABASE_ANON_KEY'), { global: { headers: { Authorization: req.headers.get('Authorization') ?? '' } } });
  const { data: { user } } = await db.auth.getUser();
  if (!user) return reply(401, { error: 'Sign in to look up property data.' });
  if (!env('BATCHDATA_API_KEY')) return reply(503, { error: "Property data isn't connected. Add your BatchData API key in Supabase secrets as BATCHDATA_API_KEY." });

  let p: Place;
  try { p = await req.json(); } catch { return reply(400, { error: 'Invalid request.' }); }
  const problem = validatePlace(p);
  if (problem) return reply(400, { error: problem });
  const gate=await featureAccess(db,user,'open_liens');if(gate)return reply(403,{error:gate});
  const key = placeKey(p);
  const { data: cached } = await db.from('skip_trace_lookups').select('result').eq('query_key', key).order('created_at', { ascending: false }).limit(1).maybeSingle();
  if (cached?.result?.summary) return reply(200, { ...cached.result, cached: true });
  const since = new Date(Date.now() - 86400000).toISOString();
  const { count } = await db.from('skip_trace_lookups').select('id', { count: 'exact', head: true }).like('query_key', 'PROPERTY|%').gte('created_at', since);
  if ((count ?? 0) >= Number(env('PROPERTY_DATA_DAILY_LIMIT') || 50)) return reply(429, { error: 'Daily property lookup limit reached.' });

  const address = { street: p.street.trim(), city: p.city.trim(), state: p.state.trim().toUpperCase(), ...(p.zip ? { zip: String(p.zip).trim().slice(0, 5) } : {}) };
  const reservation=await reserveLookup(db,user,'property',key);
  if(reservation.error)return reply(403,{error:reservation.error});
  try{
  const r = await fetch('https://api.batchdata.com/api/v1/property/lookup/all-attributes', {
    method: 'POST',
    headers: { Authorization: 'Bearer ' + env('BATCHDATA_API_KEY'), 'Content-Type': 'application/json', Accept: 'application/json' },
    body: JSON.stringify({ requests: [{ address }] }),
  });
  const data = await r.json().catch(() => ({}));
  const code = Number(data?.status?.code ?? r.status);
  if (!r.ok || code >= 400) {await finishLookup(db,reservation.id,'failed');return reply(502, { error: 'BatchData rejected the lookup: ' + (data?.status?.message ?? data?.status?.text ?? r.status) });}
  const result = { summary: summarize(data) };
  if (result.summary) await db.from('skip_trace_lookups').insert({ query_key: key, result });
  await finishLookup(db,reservation.id,'completed');
  return reply(200, result);
  }catch{await finishLookup(db,reservation.id,'failed');return reply(502,{error:'Provider request failed. The attempt was recorded; no automatic paid retry was made.'});}

});
