import {createClient} from 'npm:@supabase/supabase-js@2.49.4';
import {featureAccess} from '../_shared/access.ts';
import {caseKey,currentCase,enrollmentError,normalizeContact,sendWindow,updateMessage} from '../_shared/claimant-rules.ts';
import {deliverUpdate,providerReady} from '../_shared/claimant-provider.ts';
const env=(key:string)=>Deno.env.get(key)||'';
const cors={'Access-Control-Allow-Origin':'*','Access-Control-Allow-Headers':'authorization,apikey,content-type','Access-Control-Allow-Methods':'POST,OPTIONS'};
const reply=(status:number,data:unknown)=>Response.json(data,{status,headers:cors});
const check=(r:any)=>{if(r.error)throw Error('Update service unavailable. No new send was authorized.');return r.data;};
const admin=()=>createClient(env('SUPABASE_URL'),env('SUPABASE_SERVICE_ROLE_KEY'));
async function allowed(db:any,userId:string){
 const result=await db.auth.admin.getUserById(userId);if(result.error||!result.data?.user)return false;
 const owners=env('OUTREACH_ALLOWED_EMAILS').split(',').map(x=>x.trim().toLowerCase());
 if(owners.includes(String(result.data.user.email).toLowerCase()))return true;
 const sub=check(await db.from('subscriptions').select('status,plan').eq('user_id',userId).maybeSingle());
 return sub?.status==='active'&&['growth','agency'].includes(String(sub.plan).split('_')[0]);
}
async function suppressed(db:any,s:any){return !!check(await db.from('outreach_suppression').select('contact').eq('user_id',s.user_id).eq('contact',s.contact).maybeSingle());}
async function run(db:any){
 if(!sendWindow())return {quietHours:true,attempted:0};
 // A crashed or uncertain attempt must never be retried automatically.
 check(await db.from('claimant_update_jobs').update({status:'unknown',detail:'No confirmed provider result. Review before contacting the recipient.'}).eq('status','sending').lt('attempted_at',new Date(Date.now()-300000).toISOString()));
 const workspaces=new Map<string,any>(),permissions=new Map<string,boolean>();
 const workspace=async(uid:string)=>{if(!workspaces.has(uid))workspaces.set(uid,check(await db.from('workspaces').select('data').eq('user_id',uid).maybeSingle())?.data);return workspaces.get(uid);};
 const permission=async(uid:string)=>{if(!permissions.has(uid))permissions.set(uid,await allowed(db,uid));return permissions.get(uid);};
 for(let offset=0;;offset+=200){
  const settings=check(await db.from('claimant_update_settings').select('*').eq('enabled',true).order('id').range(offset,offset+199));
  for(const s of settings){
   if(!await permission(s.user_id))continue;
   const row=currentCase(await workspace(s.user_id),s.case_key);
   const stage=row?String(row.claimStage||'Researching'):'';
   if(stage!==s.last_stage)check(await db.rpc('v7_queue_claimant_stage',{p_setting:s.id,p_previous:s.last_stage,p_stage:stage}));
  }
  if(settings.length<200)break;
 }
 const jobs=check(await db.from('claimant_update_jobs').select('*').eq('status','queued').order('created_at').limit(5));let attempted=0;
 for(const job of jobs){
  if(!sendWindow())break;
  const s=check(await db.from('claimant_update_settings').select('*').eq('id',job.setting_id).maybeSingle());
  // Fetch the current workspace again at dispatch; a withdrawn or superseded stage is not sent.
  const data=s?check(await db.from('workspaces').select('data').eq('user_id',s.user_id).maybeSingle())?.data:null;
  const row=s?currentCase(data,s.case_key):null;
  if(!s?.enabled||!row||row.claimStage!==job.stage||await suppressed(db,s)){
   check(await db.from('claimant_update_jobs').update({status:'cancelled',detail:'Updates stopped, recipient suppressed or case stage changed.'}).eq('id',job.id).eq('status','queued'));continue;
  }
  if(!providerReady(s.channel,env)||!await allowed(db,s.user_id)){check(await db.from('claimant_update_jobs').update({status:'cancelled',detail:'Sender unavailable or account no longer eligible. No request sent.'}).eq('id',job.id).eq('status','queued'));continue;}
  const body=updateMessage(job.stage,String(row.caseNo||row.a||'Saved case'),s.channel,env('SUPABASE_URL')+'/functions/v1/claimant-updates?unsubscribe='+s.unsubscribe_token);
  if(!check(await db.rpc('v7_reserve_claimant_job',{p_job:job.id})))continue;
  attempted++;
  let result:any;
  try{result=await deliverUpdate(s.channel,s.contact,body,env);}catch{result={status:'unknown',detail:'Provider result uncertain. No automatic retry.'};}
  // A failure to record a provider response leaves sending -> unknown, never queued again.
  check(await db.from('claimant_update_jobs').update(result).eq('id',job.id).eq('status','sending'));
  if(result.status==='blocked'){
   check(await db.from('claimant_update_settings').update({enabled:false}).eq('id',s.id));
   check(await db.from('outreach_suppression').upsert({user_id:s.user_id,contact:s.contact,reason:'Claimant update STOP'},{onConflict:'user_id,contact'}));
  }
 }
 return {quietHours:false,attempted};
}
if(import.meta.main)Deno.serve(async req=>{
 if(req.method==='OPTIONS')return new Response('ok',{headers:cors});
 const url=new URL(req.url),token=url.searchParams.get('unsubscribe');
 try{
  const db=admin();
  if(token){
   if(!/^[0-9a-f-]{36}$/i.test(token))return new Response('Invalid link.',{status:400});
   // GET only displays confirmation so automated email scanners cannot opt recipients out.
   if(req.method==='GET')return new Response('<!doctype html><meta name="viewport" content="width=device-width"><title>Stop case updates</title><main><h1>Stop these case updates?</h1><p>This stops future automated updates for this recipient and case. Messages already accepted by a provider cannot be recalled.</p><form method="post"><button>Stop updates</button></form></main>',{headers:{'Content-Type':'text/html; charset=utf-8','Cache-Control':'no-store','Referrer-Policy':'no-referrer'}});
   if(req.method!=='POST')return new Response('POST required.',{status:405});
   const s=check(await db.from('claimant_update_settings').select('*').eq('unsubscribe_token',token).maybeSingle());
   if(s){check(await db.from('claimant_update_settings').update({enabled:false,updated_at:new Date().toISOString()}).eq('id',s.id));check(await db.from('outreach_suppression').upsert({user_id:s.user_id,contact:s.contact,reason:'Recipient stopped claimant updates'},{onConflict:'user_id,contact'}));}
   return new Response('Future case updates have been stopped.',{headers:{'Cache-Control':'no-store'}});
  }
  if(req.method!=='POST')return reply(405,{error:'POST required.'});
  if(req.headers.has('x-cron')){
   const cron=check(await db.from('alert_cron').select('token').limit(1).maybeSingle());
   if(!cron?.token||req.headers.get('x-cron')!==cron.token)return reply(403,{error:'Forbidden.'});
   return reply(200,await run(db));
  }
  const caller=createClient(env('SUPABASE_URL'),env('SUPABASE_ANON_KEY'),{global:{headers:{Authorization:req.headers.get('Authorization')||''}}});
  const {data:{user},error}=await caller.auth.getUser();if(error||!user)return reply(401,{error:'Sign in first.'});
  const p=await req.json();if(typeof p.case_key!=='string'||p.case_key.length>2000)return reply(400,{error:'Reopen the saved case.'});
  if(p.action==='enable'){
   const gate=await featureAccess(caller,user,'claimant_updates');if(gate)return reply(403,{error:gate});
   const problem=enrollmentError(p);if(problem)return reply(400,{error:problem});
   const row=currentCase(check(await db.from('workspaces').select('data').eq('user_id',user.id).maybeSingle())?.data,p.case_key);
   if(!row)return reply(409,{error:'Save and sync one uniquely identified surplus case before enabling updates.'});
   if(!providerReady(p.channel,env))return reply(409,{error:'This sender has not been configured. No updates were enabled.'});
   const contact=normalizeContact(p.channel,p.to);
   if(await suppressed(db,{user_id:user.id,contact}))return reply(409,{error:'This recipient opted out. Updates were not enabled.'});
   const now=new Date().toISOString();
   const s=check(await db.from('claimant_update_settings').upsert({user_id:user.id,case_key:caseKey(row),channel:p.channel,contact,consent_source:p.consent_source.trim(),consent_at:now,enabled:true,last_stage:String(row.claimStage||'Researching'),unsubscribe_token:crypto.randomUUID(),updated_at:now},{onConflict:'user_id,case_key,channel'}).select('id').single());
   check(await db.from('claimant_update_jobs').update({status:'cancelled',detail:'Recipient settings changed; no historical updates sent.'}).eq('setting_id',s.id).eq('status','queued'));
  }else if(p.action==='disable'){
   check(await db.from('claimant_update_settings').update({enabled:false,updated_at:new Date().toISOString()}).eq('user_id',user.id).eq('case_key',p.case_key));
  }else if(p.action!=='status')return reply(400,{error:'Unknown action.'});
  const settings=check(await db.from('claimant_update_settings').select('id,channel,contact,consent_source,enabled,updated_at').eq('user_id',user.id).eq('case_key',p.case_key));
  const jobs=settings.length?check(await db.from('claimant_update_jobs').select('stage,status,detail,created_at').eq('user_id',user.id).in('setting_id',settings.map((s:any)=>s.id)).order('created_at',{ascending:false}).limit(20)):[];
  return reply(200,{settings,jobs,configured:{email:providerReady('email',env),sms:providerReady('sms',env)}});
 }catch{return reply(503,{error:'Update service unavailable. Refresh its status before trying again; do not assume a message was sent.'});}
});
