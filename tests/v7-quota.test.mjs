import test from 'node:test';import assert from 'node:assert/strict';import fs from 'node:fs';
import {PGlite} from '@electric-sql/pglite';
const id='00000000-0000-0000-0000-000000000001',other='00000000-0000-0000-0000-000000000002';
const db=new PGlite();
await db.exec(`create role anon;create role authenticated;create role service_role;create schema auth;create table auth.users(id uuid primary key);insert into auth.users values('${id}'),('${other}');create function auth.uid()returns uuid language sql stable as $$select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid$$;grant usage on schema auth to authenticated;
create table public.subscriptions(user_id uuid primary key,status text,plan text);
create table public.tenants(id uuid primary key,owner_id uuid);create table public.tenant_members(user_id uuid,tenant_id uuid,role text);
create table public.skip_trace_lookups(id bigint generated always as identity,user_id uuid,tenant_id uuid,query_key text,created_at timestamptz default now());
create table public.lookup_credits(id bigint generated always as identity,user_id uuid,credits integer,source text,stripe_session_id text unique);
create table public.lookup_credit_uses(id bigint generated always as identity primary key,user_id uuid,kind text);alter table public.lookup_credit_uses enable row level security;create policy credit_uses_own_insert on public.lookup_credit_uses for insert to authenticated with check(true);
create table public.alert_settings(user_id uuid primary key);create table public.signature_requests(id uuid primary key,title text,document_html text);`);
// Seed representative pre-upgrade records before applying the real migration.
const legacy={leads:[{id:'saved-deal',a:'Existing property',notes:'Keep notes',custom:{source:'manual'}}],surplus:[{case:'OLD-CASE',claim_status:'unverified'}],buyers:[{name:'Saved buyer'}],draft:{stage:'hold'},unknownFutureField:{retain:true}};
await db.exec(`create table public.workspaces(user_id uuid primary key,data jsonb,version bigint);`);
await db.query('insert into workspaces values($1,$2::jsonb,7)',[id,JSON.stringify(legacy)]);
await db.exec(`insert into signature_requests values('${id}','Surplus Recovery Agreement','Existing signed document');insert into alert_settings(user_id)values('${id}');insert into skip_trace_lookups(user_id,query_key,created_at)values('${id}','OLD-CACHED-RESULT',now()-interval '1 second');`);
const beforeUpgrade=JSON.stringify((await db.query('select * from workspaces')).rows);
await db.exec(fs.readFileSync('supabase/migrations/20261212232857_v7_sprint1_controls.sql','utf8'));
test('migration preserves existing workspace JSON, versions, signed documents and lookup history',async()=>{
 assert.equal(JSON.stringify((await db.query('select * from workspaces')).rows),beforeUpgrade);
 assert.equal((await db.query('select document_html from signature_requests where id=$1',[id])).rows[0].document_html,'Existing signed document');
 assert.equal((await db.query('select query_key from skip_trace_lookups')).rows[0].query_key,'OLD-CACHED-RESULT');
 assert.equal((await db.query('select auto_enrich_hot from alert_settings where user_id=$1',[id])).rows[0].auto_enrich_hot,false);
});

await db.exec(`set request.jwt.claim.sub='${id}';set request.jwt.claims='{"role":"authenticated"}';insert into subscriptions values('${id}','active','starter_monthly');`);
const reserve=async key=>(await db.query(`select public.v7_reserve_lookup('skip',$1) as result`,[key])).rows[0].result;
test('monthly budget stops at the actual plan boundary with serialized concurrent requests',async()=>{const results=await Promise.all(Array.from({length:102},(_,i)=>reserve('SIM-'+i)));assert.equal(results.filter(r=>r.allowed).length,99);assert.equal(results.filter(r=>!r.allowed).length,3);const usage=(await db.query('select public.v7_lookup_usage() as u')).rows[0].u;assert.equal(usage.used,100);});
test('same in-flight lookup does not reserve twice',async()=>{await db.exec(`update subscriptions set plan='growth_monthly'`);const a=await reserve('DUPLICATE'),b=await reserve('DUPLICATE');assert(a.allowed);assert(!b.allowed);});
test('quota cannot be reserved for another user by changing the user argument',async()=>{await assert.rejects(db.query(`select public.v7_reserve_lookup('skip','ATTACK',$1::uuid)`,[other]),/Unauthorized/);});
test('inactive plan cannot spend a monthly allowance',async()=>{await db.exec(`update subscriptions set status='past_due'`);assert(!(await reserve('PAST-DUE')).allowed);});
test('Florida recovery assignment metadata rejects over-cap and missing fields server-side',async()=>{await assert.rejects(db.exec(`insert into signature_requests(id,title,document_html,document_kind,jurisdiction,sale_type,recovery_fee_pct)values(gen_random_uuid(),'Surplus Recovery Agreement','draft','surplusAgreement','FL','mortgage',20)`),/12 percent/);await db.exec(`insert into signature_requests(id,title,document_html,document_kind,jurisdiction,sale_type,recovery_fee_pct)values(gen_random_uuid(),'Surplus Recovery Agreement','draft','surplusAgreement','FL','mortgage',12)`);});
test('lower tier cannot turn on paid automatic enrichment',async()=>{await assert.rejects(db.exec(`insert into alert_settings(user_id,auto_enrich_hot)values('${id}',true)`),/Growth or Agency/);});
test('private reservation tables are not readable through an authenticated role',async()=>{await db.exec('set role authenticated');await assert.rejects(db.query('select * from rdp_private.lookup_reservations'),/permission denied/);await db.exec('reset role');});
test('Partner receives five one-time starter credits and cannot exceed 25 plus five',async()=>{await db.exec(`set request.jwt.claim.sub='${other}';insert into subscriptions values('${other}','active','partner')`);const results=await Promise.all(Array.from({length:31},(_,i)=>reserve('PARTNER-'+i)));assert.equal(results.filter(r=>r.allowed).length,30);assert.equal((await db.query(`select count(*)::int as n from lookup_credits where user_id='${other}' and source='v7_starter'`)).rows[0].n,1);});
test('Agency agents debit the same owner allowance',async()=>{const agent='00000000-0000-0000-0000-000000000003',tenant='10000000-0000-0000-0000-000000000001';await db.exec(`insert into auth.users values('${agent}');update subscriptions set plan='agency_monthly',status='active' where user_id='${id}';insert into tenants values('${tenant}','${id}');insert into tenant_members values('${agent}','${tenant}','agent');set request.jwt.claim.sub='${agent}'`);const before=(await db.query('select v7_lookup_usage()as u')).rows[0].u;assert.equal(before.limit,750);assert.equal(before.account_id,id);assert((await reserve('AGENT-SIM')).allowed);await db.exec(`set request.jwt.claim.sub='${id}'`);const after=(await db.query('select v7_lookup_usage()as u')).rows[0].u;assert.equal(after.used,before.used+1);});
