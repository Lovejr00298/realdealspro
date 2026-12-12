// Opt-in only. No paid call occurs for malformed, cached, flagged or lower-score records.
import {claimSignal,propertyScore} from './v7-rules.ts';
import {lookupKey,skipTraceRequest,extractContacts,batchError,validateLookup,type Lookup} from '../skip-trace/index.ts';
export async function autoEnrichSaved(db:any,userId:string,data:any,key:string,request=fetch) {
 if(!key)return {attempted:0};let attempted=0;
 for(const row of (Array.isArray(data.leads)?data.leads:[])){
  if(attempted>=10)break;
  if(propertyScore(row)<80||row.claim_status==='already_claimed_or_active'||claimSignal(row).claim_status==='already_claimed_or_active'||row.test===true||/^(test|sample)\b/i.test(String(row.owner||'')))continue;
  const parsed=String(row.mail||row.a||'').match(/^(.+?),\s*([^,]+),\s*([A-Za-z]{2})\s+(\d{5}(?:-\d{4})?)$/);
  const a=row.propertyAddress??row.addressParts??(parsed?{street:parsed[1],city:parsed[2],state:parsed[3],zip:parsed[4]}:{});
  const p:Lookup={street:a.street??row.street??'',city:a.city??row.city??'',state:a.state??row.state??'',zip:a.zip??row.zip??''};
  if(validateLookup(p))continue;
  const queryKey=lookupKey(p);
  const {data:cached}=await db.from('skip_trace_lookups').select('id').eq('user_id',userId).eq('query_key',queryKey).limit(1).maybeSingle();if(cached)continue;
  const {data:ticket,error}=await db.rpc('v7_reserve_lookup',{p_kind:'skip',p_key:queryKey,p_user_id:userId});if(error||!ticket?.allowed)break;
  attempted++;let status='failed';
  try{const response=await request('https://api.batchdata.com/api/v1/property/skip-trace',{method:'POST',headers:{Authorization:'Bearer '+key,'Content-Type':'application/json'},body:JSON.stringify({requests:[skipTraceRequest(p)]})});const result=await response.json();
   if(response.ok&&!batchError(result)){const contacts=extractContacts(result);const {error:saveError}=await db.from('skip_trace_lookups').insert({user_id:userId,query_key:queryKey,result:{...contacts,matched:result?.results?.meta?.results?.matchCount??null},tenant_id:(await db.from('tenant_members').select('tenant_id').eq('user_id',userId).maybeSingle()).data?.tenant_id});if(!saveError)status='completed';}
  }catch{/* Keep conservative attempt accounting; never automatically retry a paid request. */}
  await db.rpc('v7_finish_lookup',{p_id:ticket.reservation_id,p_status:status});
 }
 return {attempted};
}
