import test from 'node:test';import assert from 'node:assert/strict';import fs from 'node:fs';import{PGlite}from'@electric-sql/pglite';
import{caseKey,currentCase,enrollmentError,sendWindow,updateMessage}from'../supabase/functions/_shared/claimant-rules.ts';
import{caseKey as browserKey}from'../claimant-rules.mjs';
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
 await db.close();
});
