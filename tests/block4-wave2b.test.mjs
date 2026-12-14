import test from 'node:test';import assert from 'node:assert/strict';import fs from 'node:fs';import{PGlite}from'@electric-sql/pglite';

const db=new PGlite(),uid='00000000-0000-0000-0000-000000000001',other='00000000-0000-0000-0000-000000000002',boss='00000000-0000-0000-0000-000000000003';
await db.exec(`create role anon;create role authenticated;create role service_role bypassrls;create schema auth;
create function auth.uid() returns uuid language sql as $$select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid$$;
create table auth.users(id uuid primary key);insert into auth.users values('${uid}'),('${other}'),('${boss}');
create table public.us_states_ref(code text primary key,name text not null,scraper_status text not null default 'COMING_SOON',statute_note text,fee_cap_pct numeric);
create table public.us_counties_ref(fips text primary key,state_code text not null references public.us_states_ref(code),county_name text not null,scraper_status text not null default 'COMING_SOON',statute_note text);
insert into public.us_states_ref(code,name,scraper_status) values('FL','Florida','ACTIVE'),('OH','Ohio','ACTIVE'),('IN','Indiana','RESTRICTED'),('AL','Alabama','COMING_SOON');
insert into public.us_counties_ref values('12001','FL','Alachua','ACTIVE',null),('39035','OH','Cuyahoga','ACTIVE',null),('18097','IN','Marion','COMING_SOON',null),('01073','AL','Jefferson','COMING_SOON',null);
create table public.app_roles(user_id uuid primary key,role text not null);insert into public.app_roles values('${boss}','owner');
create table public.subscription_addons(user_id uuid,addon text,state_code text,status text);
create table public.signature_requests(id serial primary key,owner_id uuid not null default auth.uid(),title text,document_html text,document_kind text,jurisdiction text,sale_type text,recovery_fee_pct numeric);
grant usage on schema public to anon,authenticated,service_role;grant select,insert on public.signature_requests to authenticated;grant usage on sequence public.signature_requests_id_seq to authenticated;`);
await db.exec(fs.readFileSync('supabase/migrations/20261215120000_block4_wave2b.sql','utf8'));
await db.exec(`create trigger v7_signature_fee_guard before insert or update of document_kind,jurisdiction,sale_type,recovery_fee_pct,document_html on public.signature_requests for each row execute function public.v7_signature_fee_guard();`);
const IN_HTML='<p>IND. CODE § 6-1.1-24-7.5 disclosure</p>';
const sign=(owner,j,s,f,html='x')=>db.query(`insert into public.signature_requests(owner_id,title,document_html,document_kind,jurisdiction,sale_type,recovery_fee_pct) values($1,'x',$2,'surplusAgreement',$3,$4,$5)`,[owner,html,j,s,f]);

test('Indiana and Alabama statute notes reach the state and every county row without activating either state',async()=>{
 const rows=(await db.query(`select state_code,statute_note,scraper_status from public.us_counties_ref order by fips`)).rows;
 const by=Object.fromEntries(rows.map(r=>[r.state_code,r]));
 assert.equal(by.FL.statute_note,null);assert.equal(by.OH.statute_note,null);
 assert.match(by.IN.statute_note,/^Ind\. Code 6-1\.1-24-7\.5: .*no more than 10%.*in writing, signed by the owner.*amount deposited.*after compensation/);
 assert.match(by.AL.statute_note,/^Ala\. Code 40-10-28: .*within three years after the tax sale.*circuit court order/);
 assert.deepEqual([by.IN.scraper_status,by.AL.scraper_status],['COMING_SOON','COMING_SOON']);
 assert.equal(Number((await db.query(`select fee_cap_pct from public.us_states_ref where code='IN'`)).rows[0].fee_cap_pct),10);
});

test('expansion-state contracts need a live add-on; base states and app owners do not',async()=>{
 await sign(uid,'FL','mortgage',12);
 await assert.rejects(sign(uid,'OH','mortgage',20),/Expansion state add-on required.*OH/);
 await assert.rejects(sign(uid,'IN','taxdeed',10,IN_HTML),/Expansion state add-on required.*IN/);
 await sign(boss,'IN','taxdeed',10,IN_HTML);await sign(boss,'AL','tax',25);
 await db.query(`insert into public.subscription_addons values('${uid}','state_pack','IN','active'),('${uid}','state_pack','AL','canceled'),('${other}','all_states',null,'trialing')`);
 await sign(uid,'IN','taxdeed',10,IN_HTML);
 await assert.rejects(sign(uid,'AL','tax',10),/add-on required.*AL/);
 await sign(other,'AL','tax',10);await sign(other,'OH','mortgage',30);await sign(other,'TN','taxdeed',30);
});

test('Indiana: 10% cap, tax sale only, statutory disclosure; Alabama: tax sale only',async()=>{
 await assert.rejects(sign(boss,'IN','taxdeed',10.5,IN_HTML),/cannot exceed 10 percent/);
 await assert.rejects(sign(boss,'IN','mortgage',5,IN_HTML),/tax sale surplus only/);
 await assert.rejects(sign(boss,'IN','taxdeed',10,'<p>no notice</p>'),/6-1\.1-24-7\.5 disclosure/);
 await assert.rejects(sign(boss,'AL','mortgage',10),/40-10-28/);
 await assert.rejects(sign(boss,'GA','tax-deed',10),/Attorney review/);
 await assert.rejects(sign(boss,'TN','mortgage',10),/tax sale excess proceeds only/);
});

test('signed-in users cannot probe other accounts add-ons, and cannot sign as someone else',async()=>{
 await db.exec(`set request.jwt.claim.sub='${uid}'`);await db.exec('set role authenticated');
 assert.equal((await db.query(`select public.expansion_state_unlocked('AL','${other}') as ok`)).rows[0].ok,false);
 assert.equal((await db.query(`select public.expansion_state_unlocked('IN','${uid}') as ok`)).rows[0].ok,true);
 await db.query(`insert into public.signature_requests(title,document_html,document_kind,jurisdiction,sale_type,recovery_fee_pct) values('x',$1,'surplusAgreement','IN','taxdeed',10)`,[IN_HTML]);
 await assert.rejects(db.query(`insert into public.signature_requests(owner_id,title,document_html,document_kind,jurisdiction,sale_type,recovery_fee_pct) values('${other}','x','x','surplusAgreement','AL','tax',10)`),/add-on required/);
 await db.exec('reset role');await db.exec(`reset request.jwt.claim.sub`);
 await db.exec('set role anon');await assert.rejects(db.query(`select public.expansion_state_unlocked('FL','${uid}')`));await db.exec('reset role');
});
