import {currentCase,sendWindow,updateMessage} from './claimant-rules.ts';
import {deliverUpdate,providerReady} from './claimant-provider.ts';
const check=(r:any)=>{if(r.error)throw Error('Update service unavailable. No new send was authorized.');return r.data;};
async function suppressed(db:any,s:any){return !!check(await db.from('outreach_suppression').select('contact').eq('user_id',s.user_id).eq('contact',s.contact).maybeSingle());}
export async function runClaimantUpdates(db:any,options:{get:(key:string)=>string,allowed:(db:any,id:string)=>Promise<boolean>,send?:typeof deliverUpdate,now?:()=>Date}){
 const {get,allowed}=options,send=options.send||deliverUpdate,now=options.now||(()=>new Date());
 if(!sendWindow(now()))return {quietHours:true,attempted:0};
 // A crashed or uncertain attempt must never be retried automatically.
 check(await db.from('claimant_update_jobs').update({status:'unknown',detail:'No confirmed provider result. Review before contacting the recipient.'}).eq('status','sending').lt('attempted_at',new Date(now().getTime()-300000).toISOString()));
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
  if(!sendWindow(now()))break;
  const s=check(await db.from('claimant_update_settings').select('*').eq('id',job.setting_id).maybeSingle());
  // Fetch the current workspace again at dispatch; a withdrawn or superseded stage is not sent.
  const data=s?check(await db.from('workspaces').select('data').eq('user_id',s.user_id).maybeSingle())?.data:null;
  const row=s?currentCase(data,s.case_key):null;
  if(!s?.enabled||!row||row.claimStage!==job.stage||await suppressed(db,s)){
   check(await db.from('claimant_update_jobs').update({status:'cancelled',detail:'Updates stopped, recipient suppressed or case stage changed.'}).eq('id',job.id).eq('status','queued'));continue;
  }
  if(!providerReady(s.channel,get)||!await allowed(db,s.user_id)){check(await db.from('claimant_update_jobs').update({status:'cancelled',detail:'Sender unavailable or account no longer eligible. No request sent.'}).eq('id',job.id).eq('status','queued'));continue;}
  const body=updateMessage(job.stage,String(row.caseNo||row.a||'Saved case'),s.channel,get('SUPABASE_URL')+'/functions/v1/claimant-updates?unsubscribe='+s.unsubscribe_token);
  if(!check(await db.rpc('v7_reserve_claimant_job',{p_job:job.id})))continue;
  attempted++;
  let result:any;
  try{result=await send(s.channel,s.contact,body,get);}catch{result={status:'unknown',detail:'Provider result uncertain. No automatic retry.'};}
  // A failure to record a provider response leaves sending -> unknown, never queued again.
  check(await db.from('claimant_update_jobs').update(result).eq('id',job.id).eq('status','sending'));
  if(result.status==='blocked'){
   check(await db.from('claimant_update_settings').update({enabled:false}).eq('id',s.id));
   check(await db.from('outreach_suppression').upsert({user_id:s.user_id,contact:s.contact,reason:'Claimant update STOP'},{onConflict:'user_id,contact'}));
  }
 }
 return {quietHours:false,attempted};
}
