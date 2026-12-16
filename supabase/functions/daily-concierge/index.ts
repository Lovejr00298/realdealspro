import {createClient} from 'npm:@supabase/supabase-js@2.49.4';
import {pickDeals,draftPacket,approvalTransition,dayEastern,isPractice} from '../_shared/concierge.mjs';
import {unlockedStates} from '../_shared/addon-access.ts';
import {lookupKey,skipTraceRequest,extractContacts,batchError,validateLookup,type Lookup} from '../skip-trace/index.ts';
const env=(k:string)=>Deno.env.get(k)??'';
const cors={'Access-Control-Allow-Origin':'*','Access-Control-Allow-Headers':'authorization, apikey, content-type','Access-Control-Allow-Methods':'POST, OPTIONS'};
const reply=(status:number,body:unknown)=>Response.json(body,{status,headers:cors});
const url='https://realdeals.proverifyfield.com/county-discovery.json';
async function entitled(db:any,user:string){
 const {data:s,error}=await db.from('subscriptions').select('plan,status').eq('user_id',user).maybeSingle();
 const {data:o}=await db.from('app_roles').select('role').eq('user_id',user).maybeSingle();
 return {ok:!error&&((s?.status==='active'&&/^(growth|agency)(_|$)/.test(s.plan??''))||o?.role==='owner'),owner:o?.role==='owner'};
}
export async function enrich(db:any,user:string,row:any,apiKey:string,request=fetch){
 if(isPractice(row))return {contacts:null,enrichment:'Practice record; no paid lookup'};
 if(!apiKey)return {contacts:null,enrichment:'Provider not connected'};
 const parsed=String(row.a||'').match(/^(.+?),\s*([^,]+),\s*([A-Za-z]{2})\s+(\d{5}(?:-\d{4})?)$/);
 const a=row.propertyAddress??row.addressParts??(parsed?{street:parsed[1],city:parsed[2],state:parsed[3],zip:parsed[4]}:{});
 const p:Lookup={street:a.street??row.street??'',city:a.city??row.city??'',state:a.state??row.state??'',zip:a.zip??row.zip??''};
 if(validateLookup(p))return {contacts:null,enrichment:'Full address not available; no paid lookup'};
 const key=lookupKey(p);
 const {data:cached,error:cacheError}=await db.from('skip_trace_lookups').select('result').eq('user_id',user).eq('query_key',key).order('created_at',{ascending:false}).limit(1).maybeSingle();
 if(cacheError)return {contacts:null,enrichment:'Contact cache unavailable'};
 if(cached)return {contacts:cached.result,enrichment:'Cached; verify match and relationship'};
 const {data:ticket,error}=await db.rpc('v7_reserve_lookup',{p_kind:'skip',p_key:key,p_user_id:user});
 if(error||!ticket?.allowed)return {contacts:null,enrichment:'Lookup budget unavailable or exhausted'};
 let status='failed';
 try{
  const r=await request('https://api.batchdata.com/api/v1/property/skip-trace',{method:'POST',headers:{Authorization:'Bearer '+apiKey,'Content-Type':'application/json'},body:JSON.stringify({requests:[skipTraceRequest(p)]}),signal:AbortSignal.timeout(12000)});
  const data=await r.json();if(!r.ok||batchError(data))throw Error('Provider rejected');
  const contacts=extractContacts(data);
  const {data:tenant}=await db.from('tenant_members').select('tenant_id').eq('user_id',user).maybeSingle();
  const {error:save}=await db.from('skip_trace_lookups').insert({user_id:user,query_key:key,result:contacts,tenant_id:tenant?.tenant_id});if(save)throw Error('Cache save failed');
  status='completed';return {contacts,enrichment:'Provider results; verify match, possible relatives and entitlement'};
 }catch{return {contacts:null,enrichment:'Lookup failed; no automatic retry'};}
 finally{await db.rpc('v7_finish_lookup',{p_id:ticket.reservation_id,p_status:status});}
}
export async function runUser(db:any,user:string,discovery:any){
 const access=await entitled(db,user);if(!access.ok)return {error:'Requires an active Growth / Concierge Pro or Agency subscription.'};
 const {data:st,error:se}=await db.from('concierge_settings').select('*').eq('user_id',user).maybeSingle();
 if(se)throw Error('Settings unavailable');if(!st||(!st.surplus_on&&!st.distressed_on))return {added:0,disabled:true};
 const {data:w,error:we}=await db.from('workspaces').select('data').eq('user_id',user).maybeSingle();
 const {data:old,error:oe}=await db.from('concierge_queue').select('deal_key,kind,day').eq('user_id',user);
 const {data:addons,error:ae}=await db.from('subscription_addons').select('addon,state_code,status').eq('user_id',user);
 if(we||oe||ae)throw Error('Workspace or access unavailable');
 const today=dayEastern(), counts=(kind:string)=>(old??[]).filter((q:any)=>q.day===today&&q.kind===kind).length;
 const caps={...st,surplus_cap:Math.max(0,st.surplus_cap-counts('surplus')),distressed_cap:Math.max(0,st.distressed_cap-counts('distressed'))};
 const selected=pickDeals(w?.data??{},discovery,caps,unlockedStates(addons,access.owner),(old??[]).map((q:any)=>q.deal_key));
 let added=0;
 for(const d of selected){
  const packet=draftPacket(d);
  const {data:id,error}=await db.rpc('v8_queue_deal',{p_user:user,p_kind:d.kind,p_key:d.key,p_packet:packet});if(error)throw Error('Queue reservation failed');if(!id)continue;
  added++;
  const result=await enrich(db,user,d.row,env('BATCHDATA_API_KEY'));
  const updated={...packet,...result};
  const {error:save}=await db.from('concierge_queue').update({packet:updated}).eq('id',id).eq('user_id',user);
  if(save)throw Error('Draft saved; enrichment status could not be recorded');
 }
 return {added};
}
async function discovery(){try{const r=await fetch(url,{signal:AbortSignal.timeout(10000)});return r.ok?await r.json():{};}catch{return {};}}
if(import.meta.main)Deno.serve(async req=>{
 if(req.method==='OPTIONS')return new Response('ok',{headers:cors});
 if(req.method!=='POST')return reply(405,{error:'POST only'});
 const db=createClient(env('SUPABASE_URL'),env('SUPABASE_SERVICE_ROLE_KEY'));
 try{
  const cronHeader=req.headers.get('x-cron');
  if(cronHeader){
   const {data:token}=await db.from('alert_cron').select('token').limit(1).maybeSingle();if(!token?.token||token.token!==cronHeader)return reply(403,{error:'Forbidden'});
   const {data:settings,error}=await db.from('concierge_settings').select('user_id').or('surplus_on.eq.true,distressed_on.eq.true');if(error)throw Error('Settings unavailable');
   const source=await discovery();let added=0,failed=0;
   for(const s of settings??[])try{const r=await runUser(db,s.user_id,source);added+=r.added??0;}catch{failed++;}
   return reply(200,{added,failed});
  }
  const auth=createClient(env('SUPABASE_URL'),env('SUPABASE_ANON_KEY'),{global:{headers:{Authorization:req.headers.get('Authorization')??''}}});
  const {data:{user}}=await auth.auth.getUser();if(!user)return reply(401,{error:'Sign in first'});
  const entitlement=await entitled(db,user.id);if(!entitlement.ok)return reply(403,{error:'Requires active Growth / Concierge Pro or Agency.'});
  const p=await req.json();
  if(p.action==='run'){const result=await runUser(db,user.id,await discovery());return reply(200,result);}
  if(['review','approve','archive'].includes(p.action)){
   const {data:q,error}=await db.from('concierge_queue').select('id,stage,packet').eq('id',p.id).eq('user_id',user.id).maybeSingle();if(error||!q)return reply(404,{error:'Queue card not found'});
   if(p.action!=='archive'&&isPractice(q.packet?.row??{}))return reply(400,{error:'Practice record: archive only.'});
   const stage=approvalTransition(q.stage,p.action,p.reviewed);
   const recipient=String(p.recipient??'').trim();
   if(p.action==='review'&&!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(recipient))return reply(400,{error:'Enter attorney/title email.'});
   const patch={stage,...(p.action==='review'?{review_at:new Date().toISOString(),recipient}:p.action==='approve'?{approved_at:new Date().toISOString()}:{})};
   const {data:updated,error:e}=await db.from('concierge_queue').update(patch).eq('id',q.id).eq('user_id',user.id).eq('stage',q.stage).select('id').maybeSingle();if(e||!updated)return reply(409,{error:'Card state changed; reload'});
   return reply(200,{stage});
  }
  return reply(400,{error:'Unknown action'});
 }catch(e){return reply(400,{error:(e as Error).message});}
});
