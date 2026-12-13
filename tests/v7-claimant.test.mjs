import test from 'node:test';import assert from 'node:assert/strict';import fs from 'node:fs';import{PGlite}from'@electric-sql/pglite';
import{caseKey,currentCase,enrollmentError,sendWindow,updateMessage}from'../supabase/functions/_shared/claimant-rules.ts';
import{caseKey as browserKey}from'../claimant-rules.mjs';
import{runClaimantUpdates}from'../supabase/functions/_shared/claimant-worker.ts';
import{deliverUpdate}from'../supabase/functions/_shared/claimant-provider.ts';
const row={a:'Test property',c:'Polk',caseNo:'TEST-ONLY',claimStage:'Researching'};
test('identity remains exact, duplicate cases fail closed, and permission is explicit',()=>{
 assert.equal(caseKey(row),browserKey(row));assert.equal(currentCase({surplus:[row,row]},caseKey(row)),null);
 assert.equal(currentCase({surplus:[row]},caseKey(row)),row);
 const p={case_key:caseKey(row),channel:'email',to:'test@example.invalid',consent:true,consent_source:'Written permission'};
 assert.equal(enrollmentError(p),null);assert(enrollmentError({...p,consent:false}));assert(enrollmentError({...p,consent_source:''}));assert(enrollmentError({...p,channel:'sms',to:'555'}));
});
test('quiet hours use Eastern time across daylight saving, and messages never promise recovery',()=>{
 assert(!sendWindow(new Date('2026-12-13T13:59:00Z')));assert(sendWindow(new Date('2026-12-13T14:00:00Z')));assert(!sendWindow(new Date('2026-12-14T01:00:00Z')));
 assert(sendWindow(new Date('2026-07-13T13:00:00Z')));
 assert.match(updateMessage('Paid','TEST','sms',''),/Reply STOP/);assert.match(updateMessage('Court approved','TEST','email','https://example.invalid/stop'),/Payment timing must still be confirmed/);
 assert.throws(()=>updateMessage('Unverified approval','TEST','sms',''));
});
test('provider requests are isolated, called once, and STOP/uncertain responses do not become accepted',async()=>{
 let calls=0;const get=k=>k==='BREVO_API_KEY'?'stub':k==='BREVO_FROM_EMAIL'?'test@example.invalid':'';
 const result=await deliverUpdate('email','test@example.invalid','TEST',get,async()=>{calls++;return Response.json({messageId:'MOCK-ONLY'},{status:201});});assert.equal(result.status,'accepted');assert.equal(calls,1);
 const unknown=await deliverUpdate('email','test@example.invalid','TEST',get,async()=>{calls++;return new Response('',{status:503});});assert.equal(unknown.status,'unknown');assert.equal(calls,2);
 await assert.rejects(deliverUpdate('email','test@example.invalid','TEST',get,async()=>{calls++;throw Error('network uncertain');}));assert.equal(calls,3);
 const stop=await deliverUpdate('sms','5555550100','TEST',()=>'',async()=>Response.json({code:21610},{status:400}));assert.equal(stop.status,'blocked');
});
const db=new PGlite(),uid='00000000-0000-0000-0000-000000000001';
await db.exec(`create role anon;create role authenticated;create role service_role bypassrls;create schema auth;create table auth.users(id uuid primary key);insert into auth.users values('${uid}');create table workspaces(user_id uuid primary key,data jsonb,version integer);`);
await db.query('insert into workspaces values($1,$2,6)',[uid,JSON.stringify({surplus:[row]})]);
const before=JSON.stringify((await db.query('select * from workspaces')).rows);
await db.exec(fs.readFileSync('supabase/migrations/20261213104508_v7_claimant_updates.sql','utf8').split('-- HOSTED SCHEDULER')[0]);
let sid;
test('additive notification schema preserves cloud data/version and denies browser queue writes',async()=>{
 assert.equal(JSON.stringify((await db.query('select * from workspaces')).rows),before);
 await db.exec('set role authenticated');await assert.rejects(db.query('select * from claimant_update_settings'));await assert.rejects(db.query('select public.v7_reserve_claimant_job(gen_random_uuid())'));await db.exec('reset role');
 sid=(await db.query(`insert into claimant_update_settings(user_id,case_key,channel,contact,consent_source,enabled,last_stage)values($1,$2,'email','test@example.invalid','Explicit test consent',true,'Researching') returning id`,[uid,caseKey(row)])).rows[0].id;
});
test('stage transition queues once, stale observations cannot requeue, reservation cannot run twice',async()=>{
 await db.query('select public.v7_queue_claimant_stage($1,$2,$3)',[sid,'Researching','Claim filed']);
 await db.query('select public.v7_queue_claimant_stage($1,$2,$3)',[sid,'Researching','Claim filed']);
 const jobs=(await db.query('select * from claimant_update_jobs')).rows;assert.equal(jobs.length,1);
 assert.equal((await db.query('select public.v7_reserve_claimant_job($1) ok',[jobs[0].id])).rows[0].ok,true);
 assert.equal((await db.query('select public.v7_reserve_claimant_job($1) ok',[jobs[0].id])).rows[0].ok,false);
 await db.query("update claimant_update_jobs set status='unknown' where id=$1",[jobs[0].id]);assert.equal((await db.query('select public.v7_reserve_claimant_job($1) ok',[jobs[0].id])).rows[0].ok,false);
});
test('withdrawn stages cancel queued messages and disabled recipients cannot queue',async()=>{
 await db.query('select public.v7_queue_claimant_stage($1,$2,$3)',[sid,'Claim filed','Court approved']);
 await db.query('select public.v7_queue_claimant_stage($1,$2,$3)',[sid,'Court approved','Researching']);
 assert.equal((await db.query("select status from claimant_update_jobs where stage='Court approved'")).rows[0].status,'cancelled');
 await db.query('update claimant_update_settings set enabled=false where id=$1',[sid]);await db.query('select public.v7_queue_claimant_stage($1,$2,$3)',[sid,'Researching','Paid']);assert.equal((await db.query("select count(*)::int n from claimant_update_jobs where stage='Paid'")).rows[0].n,0);

});
// Run the actual worker against the real migration in PGlite, with network calls stubbed.
await db.exec('create table outreach_suppression(user_id uuid,contact text,reason text,primary key(user_id,contact));');
class Query {
 constructor(table){this.table=table;this.filters=[];this.args=[];this.columns='*';this.sort='';this.slice='';}
 select(columns){this.columns=columns;return this;}
 update(values){this.values=values;return this;}
 eq(key,value){this.args.push(value);this.filters.push(`"${key}"=$${this.args.length}`);return this;}
 lt(key,value){this.args.push(value);this.filters.push(`"${key}"<$${this.args.length}`);return this;}
 order(key){this.sort=` order by "${key}"`;return this;}
 range(start,end){this.slice=` limit ${end-start+1} offset ${start}`;return this;}
 limit(n){this.slice=` limit ${n}`;return this;}
 upsert(values){this.insert=values;return this;}
 async execute(single=false){try{
  let sql;
  if(this.insert){const keys=Object.keys(this.insert);this.args=keys.map(k=>this.insert[k]);sql=`insert into ${this.table}(${keys.join(',')}) values(${keys.map((_,i)=>'$'+(i+1)).join(',')}) on conflict(user_id,contact) do update set reason=excluded.reason returning *`;}
  else if(this.values){const sets=Object.entries(this.values).map(([k,v])=>{this.args.push(v);return `"${k}"=$${this.args.length}`;});sql=`update ${this.table} set ${sets.join(',')}`;}
  else sql=`select ${this.columns} from ${this.table}`;
  if(this.filters.length)sql+=' where '+this.filters.join(' and ');
  sql+=this.sort+this.slice;
  const rows=(await db.query(sql,this.args)).rows;return {data:single?rows[0]||null:rows,error:null};
 }catch(error){return {data:null,error};}}
 maybeSingle(){return this.execute(true);}
 then(resolve,reject){return this.execute().then(resolve,reject);}
}
const adapter={from:table=>new Query(table),rpc:async(name,p)=>{try{const values=name==='v7_queue_claimant_stage'?[p.p_setting,p.p_previous,p.p_stage]:[p.p_job];const data=(await db.query(`select public.${name}(${values.map((_,i)=>'$'+(i+1)).join(',')}) result`,values)).rows[0].result;return {data,error:null};}catch(error){return {error,data:null};}}};
const options={get:k=>k==='BREVO_API_KEY'?'MOCK':k==='BREVO_FROM_EMAIL'?'test@example.invalid':k==='SUPABASE_URL'?'https://example.invalid':'',allowed:async()=>true,now:()=>new Date('2026-12-13T15:00:00Z')};
async function freshWorker(channel='email'){
 await db.exec('delete from claimant_update_jobs;delete from claimant_update_settings;delete from outreach_suppression;');
 await db.query('update workspaces set data=$1',[JSON.stringify({surplus:[row]})]);
 return (await db.query(`insert into claimant_update_settings(user_id,case_key,channel,contact,consent_source,enabled,last_stage)values($1,$2,$3,$4,'Explicit test-only permission',true,'Researching')returning id`,[uid,caseKey(row),channel,channel==='email'?'test@example.invalid':'5555550100'])).rows[0].id;
}
const syncStage=stage=>db.query('update workspaces set data=$1',[JSON.stringify({surplus:[{...row,claimStage:stage}]})]);
test('offline changes wait for cloud sync; actual worker sends once and never retries uncertain outcomes',async()=>{
 await freshWorker();let calls=0;const opts={...options,send:async()=>{calls++;return {status:'accepted',provider_id:'MOCK-ONLY'};}};
 await runClaimantUpdates(adapter,opts);assert.equal(calls,0); // local-only changes have not touched the cloud workspace
 await syncStage('Claim filed');await runClaimantUpdates(adapter,opts);await runClaimantUpdates(adapter,opts);assert.equal(calls,1);
 await syncStage('Court approved');const uncertain={...opts,send:async()=>{calls++;throw Error('network uncertain');}};await runClaimantUpdates(adapter,uncertain);await runClaimantUpdates(adapter,uncertain);assert.equal(calls,2);
 assert.equal((await db.query("select status from claimant_update_jobs where stage='Court approved'")).rows[0].status,'unknown');
});
test('worker honors quiet hours, inactive plans, revoked permission and STOP',async()=>{
 const id=await freshWorker('sms');await syncStage('Claim filed');let calls=0;
 const opts={...options,get:k=>k.startsWith('TWILIO_')?'MOCK':options.get(k),send:async()=>{calls++;return {status:'blocked',detail:'MOCK STOP'};}};
 await runClaimantUpdates(adapter,{...opts,now:()=>new Date('2026-12-13T13:00:00Z')});assert.equal(calls,0);
 await runClaimantUpdates(adapter,{...opts,allowed:async()=>false});assert.equal(calls,0);
 await db.query('insert into outreach_suppression values($1,$2,$3)',[uid,'5555550100','Explicit test stop']);await runClaimantUpdates(adapter,opts);assert.equal(calls,0);
 await db.exec('delete from outreach_suppression;delete from claimant_update_jobs;');await db.query("update claimant_update_settings set last_stage='Researching' where id=$1",[id]);await runClaimantUpdates(adapter,opts);assert.equal(calls,1);
 assert.equal((await db.query('select enabled from claimant_update_settings where id=$1',[id])).rows[0].enabled,false);
 await runClaimantUpdates(adapter,opts);assert.equal(calls,1);
 await db.close();
});
