import {claimSignal,propertyScore,surplusScore,netSpread,verifiedDeadline} from './v7-rules.ts';
const APP='https://realdeals.proverifyfield.com';
export type Item = { key: string; kind: 'surplus' | 'foreclosure'; county: string; label: string; amount: number; source: string; score?:number; spread?:number|null; deadline?:string; claimStatus?:string };
export type Setting = { counties: string[]; min_surplus: number; foreclosures: boolean };
type Obj = Record<string, unknown>;
const s = (v: unknown) => (v == null ? '' : String(v)).trim();

export function collectItems(discovery: unknown): Item[] {
  const d = (discovery ?? {}) as Obj, items: Item[] = [];
  for (const [county, v] of Object.entries((d.counties ?? {}) as Obj)) {
    if ((v as Obj)?.stale || (v as Obj)?.status !== 'ok') continue;
    for (const r of ((v as Obj)?.records ?? []) as Obj[]) {
      const id = s(r.taxDeedId) || s(r.caseNo) || s(r.parcelId);
      if (!id) continue;
      const amount = Number(r.reportedBalance) || 0;
      items.push({ key: ['S', county, id, s(r.parcelId)].join('|'), kind: 'surplus', county, amount, source: s(r.source),score:surplusScore(r),spread:null,claimStatus:claimSignal(r).claim_status,
        label: `${county} surplus ${id}${r.parcelId ? ' (parcel ' + s(r.parcelId) + ')' : ''}: $${Math.round(amount).toLocaleString('en-US')}` });
    }
  }
  for (const [county, v] of Object.entries((d.foreclosureSales ?? {}) as Obj)) {
    if ((v as Obj)?.stale || (v as Obj)?.status !== 'ok') continue;
    for (const r of ((v as Obj)?.records ?? []) as Obj[]) {
      if (!s(r.caseNo)) continue;
      const amount = Number(r.judgment) || 0;
      items.push({ key: ['F', county, s(r.caseNo), s(r.saleDate)].join('|'), kind: 'foreclosure', county, amount, source: s(r.source),score:propertyScore(r),spread:netSpread(r),claimStatus:claimSignal(r).claim_status,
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
  const eligible=items.filter(i=>i.claimStatus!=='already_claimed_or_active');
  const ranked=[...eligible].sort((a,b)=>(b.score??0)-(a.score??0)).slice(0,10);
  const safe=(url:string)=>{try{return new URL(url).protocol==='https:'?url:''}catch{return ''}};
  const list=(rows:Item[])=>rows.length?'<ul>'+rows.map(i=>`<li>${esc(i.label)} · Score ${i.score??0}/100 · ${i.spread===null||i.spread===undefined?'Spread not verified':'Estimated spread $'+Math.round(i.spread).toLocaleString('en-US')}${i.deadline?' · Verified deadline '+esc(i.deadline):''} · <a href="${APP}/?deal=${encodeURIComponent(i.key)}">Open lead</a>${safe(i.source)?` · <a href="${esc(safe(i.source))}">Official source</a>`:''}</li>`).join('')+'</ul>':'<p>No qualifying new records.</p>';
  const deadlines=eligible.filter(i=>i.deadline&&Number.isFinite(Date.parse(i.deadline))).sort((a,b)=>Date.parse(a.deadline!)-Date.parse(b.deadline!));
  return `<h2>Smart Morning Digest · Top 10</h2><h3>Hot Deals (80+)</h3>${list(ranked.filter(i=>(i.score??0)>=80))}<h3>Warm Watchlist (50–79)</h3>${list(ranked.filter(i=>(i.score??0)>=50&&(i.score??0)<80))}<h3>Statutory Deadline Alerts</h3>${deadlines.length?list(deadlines.slice(0,10)):'<p>No source-verified deadlines supplied. Check the clerk docket; dates are not inferred from auction dates.</p>'}<p>${items.length} new records scanned; ${items.length-eligible.length} flagged for claim/disbursement review. Only sourced amounts are shown. Verify funds, liens and entitlement before acting. <a href="${APP}">Open RealDealsPro</a>. Change or stop alerts in Settings → Email alerts.</p>`;
}
export function savedItems(data: Record<string,any>): Item[] {
 const rows: Item[]=[];
 for(const [kind,values]of [['foreclosure',data.leads],['surplus',data.surplus]] as const)for(const r of Array.isArray(values)?values:[]){
  if(r.test===true||/^(test|sample)/i.test(String(r.caseNo||r.owner||'')))continue;
  const deadline=verifiedDeadline(r);const scored={...r,deadline,deadlineVerified:Boolean(deadline)};
  const key=kind==='surplus'?['SAVED-S',r.c,r.caseNo].join('|'):['SAVED-P',r.a].join('|');
  rows.push({key,kind,county:r.c||'',label:kind==='surplus'?`Case ${r.caseNo||'unverified'} · ${r.a||''}`:String(r.a||'Property'),amount:kind==='surplus'?Math.max(0,Number(r.sale||0)-Number(r.debt||0)):Number(r.debt||0),source:String(r.source||''),score:kind==='surplus'?surplusScore(scored):propertyScore(scored),spread:netSpread(r,kind==='surplus'),claimStatus:r.claim_status||claimSignal(r).claim_status,deadline});
 }
 return rows;
}
