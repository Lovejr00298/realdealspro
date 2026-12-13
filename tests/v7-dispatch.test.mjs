import test from 'node:test';import assert from 'node:assert/strict';import fs from 'node:fs';import{PGlite}from'@electric-sql/pglite';
import{dispatchProblem,composeMessage,twilioOutcome,brevoOutcome,normalizeContact}from'../supabase/functions/_shared/dispatch-rules.ts';
import{sendDispatch,refreshDispatches,listDispatches}from'../supabase/functions/_shared/dispatch-worker.ts';
import{recipientChannels,smsText}from'../deal-dispatch.mjs';
const noon=new Date('2026-12-13T17:00:00Z'),night=new Date('2026-12-14T02:00:00Z'),early=new Date('2026-07-13T12:59:00Z');
const email={recipient_kind:'buyer',channel:'email',to:'buyer@company.biz',name:'QA Buyer',deal_ref:'lead:1 oak st',subject:'Property opportunity: 1 Oak St',summary:'Investor LLC\n1 Oak St\nPolk\nAsking price: $100,000'};
const sms={...email,channel:'sms',to:'(863) 777-1212',summary:'Investor LLC · 1 Oak St',consent_source:'Signed buyer intake form 2026-12-01'};
test('SMS needs consent and 9 AM-8 PM Eastern; email needs subject and valid address; wording is screened',()=>{
 assert.equal(dispatchProblem(email,night),null,'email is not limited by SMS quiet hours');assert.equal(dispatchProblem(sms,noon),null);
 assert.match(dispatchProblem(sms,night),/Quiet hours/);assert.match(dispatchProblem(sms,early),/Quiet hours/);assert.match(dispatchProblem({...sms,consent_source:''},noon),/consent/);
 assert.match(dispatchProblem({...sms,to:'555'},noon),/10-digit/);assert.match(dispatchProblem({...email,subject:''}),/subject/);assert.match(dispatchProblem({...email,to:'nope'}),/Invalid email/);
 assert.match(dispatchProblem({...email,summary:'Guaranteed profit'}),/guarantee/);assert.match(dispatchProblem({...email,recipient_kind:'owner'}),/buyer or vetted partner/);assert.match(dispatchProblem({...email,deal_ref:''}),/Deal reference/);
 assert.match(composeMessage('email','Deal'),/unsubscribe/i);assert.match(composeMessage('sms','Deal'),/Reply STOP to opt out/);assert.equal(normalizeContact('+1 (863) 777-1212'),'8637771212');
});
test('provider results map to verified delivery states',()=>{
 assert.equal(twilioOutcome('delivered'),'delivered');assert.equal(twilioOutcome('undelivered'),'failed');assert.equal(twilioOutcome('sent'),'provider_accepted');assert.equal(twilioOutcome('queued'),'provider_accepted');
 assert.equal(brevoOutcome([{event:'requests'},{event:'softBounces'},{event:'delivered'}]),'delivered');assert.equal(brevoOutcome([{event:'requests'},{event:'hardBounces'}]),'failed');assert.equal(brevoOutcome([{event:'requests'},{event:'deferred'}]),'provider_accepted');
});
test('browser channel choices respect do-not-contact, consent and quiet hours',()=>{
 const r={name:'QA',email:'qa@buyer.biz',phone:'8637771212'};const base={suppressed:()=>false,consent:()=>({source:'form'}),hour:12};
 assert.deepEqual(Object.values(recipientChannels(r,base)).map(c=>c.ok),[true,true]);
 assert.match(recipientChannels(r,{...base,consent:()=>null}).sms.why,/consent/);assert.match(recipientChannels(r,{...base,hour:21}).sms.why,/9 AM/);
 const dnc=recipientChannels(r,{...base,suppressed:c=>c==='qa@buyer.biz'||c==='8637771212'});assert(!dnc.email.ok&&!dnc.sms.ok);
 assert.equal(smsText('A\n\nB\n C '),'A · B · C');assert(smsText('x'.repeat(900)).length<=450);
});

const db=new PGlite(),uid='00000000-0000-0000-0000-000000000001',other='00000000-0000-0000-0000-000000000009';
await db.exec(`create role anon;create role authenticated;create role service_role bypassrls;create schema auth;create function auth.uid() returns uuid language sql as $$select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid$$;create table auth.users(id uuid primary key);insert into auth.users values('${uid}'),('${other}');create table outreach_suppression(user_id uuid,contact text,reason text,primary key(user_id,contact));create table workspaces(user_id uuid primary key,data jsonb);insert into workspaces values('${uid}','{"leads":[{"a":"1 Oak St"}]}');`);
const before=JSON.stringify((await db.query('select * from workspaces')).rows);
await db.exec(fs.readFileSync('supabase/migrations/20261213160000_v7_deal_dispatches.sql','utf8'));
class Query{
 constructor(table){Object.assign(this,{table,filters:[],args:[],columns:'*',sort:'',slice:'',count:false});}
 arg(v){this.args.push(v);return '$'+this.args.length;}
 select(columns,opts={}){if(this.mode)this.returning=columns;else{this.mode='select';this.columns=columns;this.count=!!opts.count;}return this;}
 insert(values){this.mode='insert';this.values=values;return this;}
 update(values){this.mode='update';this.values=values;return this;}
 eq(k,v){this.filters.push(`"${k}"=${this.arg(v)}`);return this;}neq(k,v){this.filters.push(`"${k}"<>${this.arg(v)}`);return this;}gte(k,v){this.filters.push(`"${k}">=${this.arg(v)}`);return this;}
 order(k,o={}){this.sort=` order by "${k}" ${o.ascending===false?'desc':'asc'}`;return this;}limit(n){this.slice=` limit ${n}`;return this;}
 async execute(single){try{let sql;const where=()=>this.filters.length?' where '+this.filters.join(' and '):'';
  if(this.mode==='insert'){const keys=Object.keys(this.values);sql=`insert into ${this.table}(${keys.join(',')}) values(${keys.map(k=>this.arg(this.values[k])).join(',')}) returning ${this.returning||'*'}`;}
  else if(this.mode==='update'){const sets=Object.entries(this.values).map(([k,v])=>`"${k}"=${this.arg(v)}`);const w=where();sql=`update ${this.table} set ${sets.join(',')}${w} returning ${this.returning||'*'}`;}
  else if(this.count)sql=`select count(*)::int n from ${this.table}${where()}`;else sql=`select ${this.columns} from ${this.table}${where()}${this.sort}${this.slice}`;
  const rows=(await db.query(sql,this.args)).rows;if(this.count)return {count:rows[0].n,error:null};return {data:single?rows[0]||null:rows,error:null};
 }catch(error){return {data:null,error};}}
 single(){return this.execute(true);}maybeSingle(){return this.execute(true);}then(a,b){return this.execute(false).then(a,b);}
}
const admin={from:t=>new Query(t)};
const keys={BREVO_API_KEY:'MOCK',BREVO_FROM_EMAIL:'sender@example.invalid',TWILIO_ACCOUNT_SID:'AC1',TWILIO_AUTH_TOKEN:'T',TWILIO_MESSAGING_SERVICE_SID:'MG1'};
const get=k=>keys[k]||'';
function provider(handler){const calls=[];const fetcher=async(url,init={})=>{calls.push({url:String(url),init});return handler(String(url),init);};return {calls,fetcher};}
const json=(body,status=200)=>new Response(JSON.stringify(body),{status,headers:{'Content-Type':'application/json'}});
test('migration is additive and browser accounts can only read their own delivery rows',async()=>{
 assert.equal(JSON.stringify((await db.query('select * from workspaces')).rows),before);
 await db.query(`insert into deal_dispatches(user_id,recipient_kind,channel,contact,deal_ref,summary_hash,status)values($1,'buyer','email','x@y.biz','lead:other',repeat('a',64),'provider_accepted')`,[other]);
 await db.exec(`set role authenticated;set request.jwt.claim.sub='${uid}'`);
 assert.equal((await db.query('select count(*)::int n from deal_dispatches')).rows[0].n,0);
 await assert.rejects(db.query(`insert into deal_dispatches(user_id,recipient_kind,channel,contact,deal_ref,summary_hash,status)values('${uid}','buyer','email','x@y.biz','lead:x',repeat('a',64),'delivered')`));
 await assert.rejects(db.query(`update deal_dispatches set status='delivered'`));await assert.rejects(db.query('delete from deal_dispatches'));
 await db.exec('reset role');await db.query('delete from deal_dispatches');
});
test('email send records queued then provider_accepted, includes unsubscribe, and is sent once per summary',async()=>{
 const p=provider(()=>json({messageId:'<m1@brevo>'},201));
 const r=await sendDispatch(admin,uid,email,{get,fetcher:p.fetcher,now:noon,fromName:'Investor LLC'});
 assert.equal(r.status,200);assert.equal(r.body.dispatch.status,'provider_accepted');assert.equal(p.calls.length,1);
 const sent=JSON.parse(p.calls[0].init.body);assert.match(sent.textContent,/unsubscribe/i);assert.equal(sent.to[0].email,'buyer@company.biz');assert.equal(sent.sender.name,'Investor LLC');
 const dup=await sendDispatch(admin,uid,email,{get,fetcher:p.fetcher,now:noon});assert.equal(dup.status,409);assert(dup.body.alreadySent);assert.equal(p.calls.length,1,'no second provider call');
 const row=(await db.query('select status,provider,provider_id,contact from deal_dispatches')).rows;assert.deepEqual(row,[{status:'provider_accepted',provider:'brevo',provider_id:'<m1@brevo>',contact:'buyer@company.biz'}]);
});
test('do-not-contact and quiet hours block before any provider call',async()=>{
 await db.query(`insert into outreach_suppression values($1,'8637771212','Manual')`,[uid]);
 const p=provider(()=>json({sid:'SM1',status:'queued'},201));
 const blocked=await sendDispatch(admin,uid,sms,{get,fetcher:p.fetcher,now:noon});assert.equal(blocked.status,409);assert(blocked.body.optedOut);assert.equal(blocked.body.dispatch.status,'blocked');
 await db.query('delete from outreach_suppression');
 const quiet=await sendDispatch(admin,uid,sms,{get,fetcher:p.fetcher,now:night});assert.equal(quiet.status,400);assert.match(quiet.body.error,/Quiet hours/);
 assert.equal(p.calls.length,0);
});
test('SMS send, STOP rejection adds suppression, provider failure is recorded as failed and may be retried',async()=>{
 const ok=provider(()=>json({sid:'SM1',status:'queued'},201));
 const r=await sendDispatch(admin,uid,sms,{get,fetcher:ok.fetcher,now:noon});assert.equal(r.body.dispatch.status,'provider_accepted');
 assert.match(new URLSearchParams(ok.calls[0].init.body).get('Body'),/Reply STOP to opt out/);assert.equal(new URLSearchParams(ok.calls[0].init.body).get('To'),'+18637771212');
 const stop=provider(()=>json({code:21610},400));const s=await sendDispatch(admin,uid,{...sms,to:'8135550000'.replace('555','556'),summary:'Other deal'},{get,fetcher:stop.fetcher,now:noon});
 assert.equal(s.status,409);assert.equal(s.body.dispatch.status,'blocked');assert.equal((await db.query('select count(*)::int n from outreach_suppression')).rows[0].n,1);
 const down=provider(()=>{throw Error('network');});const f=await sendDispatch(admin,uid,{...email,to:'second@company.biz'},{get,fetcher:down.fetcher,now:noon});
 assert.equal(f.status,502);assert.equal(f.body.dispatch.status,'failed');
 const retry=await sendDispatch(admin,uid,{...email,to:'second@company.biz'},{get,fetcher:provider(()=>json({messageId:'<m2@brevo>'},201)).fetcher,now:noon});assert.equal(retry.body.dispatch.status,'provider_accepted');
});
test('refresh asks Brevo and Twilio and stores delivered or failed results only for the caller',async()=>{
 await db.query(`insert into deal_dispatches(user_id,recipient_kind,channel,contact,deal_ref,summary_hash,status,provider,provider_id)values($1,'buyer','email','z@y.biz','lead:1 oak st',repeat('b',64),'provider_accepted','brevo','<other@brevo>')`,[other]);
 const p=provider(url=>url.includes('brevo')?json({events:url.includes('m1')?[{event:'requests'},{event:'delivered'}]:[{event:'hardBounces',reason:'mailbox missing'}]}):json({status:'delivered'}));
 const checked=await refreshDispatches(admin,uid,'lead:1 oak st',{get,fetcher:p.fetcher,now:noon});assert.equal(checked,3);
 const rows=await listDispatches(admin,uid,'lead:1 oak st');const by=Object.fromEntries(rows.filter(r=>r.status!=='blocked').map(r=>[r.contact,r.status]));
 assert.deepEqual(by,{'buyer@company.biz':'delivered','8637771212':'delivered','second@company.biz':'failed'});
 assert(rows.find(r=>r.contact==='second@company.biz'&&r.status==='failed'&&/mailbox missing/.test(r.detail)));
 assert(!p.calls.some(c=>c.url.includes('other')),'other users are not checked');assert.equal((await db.query(`select status from deal_dispatches where user_id=$1`,[other])).rows[0].status,'provider_accepted');
});
test('unconfigured services and invalid requests never write a row',async()=>{
 const n=(await db.query('select count(*)::int n from deal_dispatches')).rows[0].n;
 assert.equal((await sendDispatch(admin,uid,email,{get:()=>'',fetcher:()=>{throw Error('no')},now:noon})).status,400);
 assert.equal((await sendDispatch(admin,uid,{...email,to:'bad'},{get,now:noon})).status,400);
 assert.equal((await db.query('select count(*)::int n from deal_dispatches')).rows[0].n,n);
});
