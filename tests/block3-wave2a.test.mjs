import test from 'node:test';import assert from 'node:assert/strict';import fs from 'node:fs';import{PGlite}from'@electric-sql/pglite';

const db=new PGlite();
await db.exec(`create role anon;create role authenticated;
create table public.us_states_ref(code text primary key,name text not null,scraper_status text not null default 'COMING_SOON',statute_note text,fee_cap_pct numeric);
create table public.us_counties_ref(fips text primary key,state_code text not null references public.us_states_ref(code),county_name text not null,scraper_status text not null default 'COMING_SOON');
insert into public.us_states_ref(code,name,scraper_status) values('FL','Florida','ACTIVE'),('OH','Ohio','COMING_SOON'),('TN','Tennessee','COMING_SOON');
insert into public.us_counties_ref values('12001','FL','Alachua','ACTIVE'),('39035','OH','Cuyahoga','COMING_SOON'),('47037','TN','Davidson','COMING_SOON');
create table public.signature_requests(id serial primary key,title text,document_html text,document_kind text,jurisdiction text,sale_type text,recovery_fee_pct numeric);`);
await db.exec(fs.readFileSync('supabase/migrations/20261214120000_block3_wave2a.sql','utf8'));
await db.exec(`create trigger v7_signature_fee_guard before insert or update of document_kind,jurisdiction,sale_type,recovery_fee_pct,document_html on public.signature_requests for each row execute function public.v7_signature_fee_guard();`);
const sign=(j,s,f)=>db.query(`insert into public.signature_requests(title,document_kind,jurisdiction,sale_type,recovery_fee_pct) values('x','surplusAgreement',$1,$2,$3)`,[j,s,f]);

test('Ohio and Tennessee statute notes reach the state and every county row, without activating either state',async()=>{
 const rows=(await db.query(`select c.state_code,c.statute_note,c.scraper_status from public.us_counties_ref c order by 1`)).rows;
 assert.equal(rows[0].statute_note,null);
 assert.match(rows[1].statute_note,/^Ohio Rev\. Code 2329\.44: .*Clerk of Courts.*former owner \(judgment debtor\)/);
 assert.match(rows[2].statute_note,/^Tenn\. Code Ann\. 67-5-2702: .*Chancery Court.*redemption/);
 assert.deepEqual(rows.map(r=>r.scraper_status),['ACTIVE','COMING_SOON','COMING_SOON']);
 assert.match((await db.query(`select statute_note from public.us_states_ref where code='TN'`)).rows[0].statute_note,/67-5-2702/);
});

test('recovery agreements route FL, OH and TN; other states still need attorney review',async()=>{
 await sign('OH','mortgage',30);await sign('TN','taxdeed',25);await sign('FL','mortgage',12);
 await assert.rejects(sign('FL','mortgage',13),/12 percent/);
 await assert.rejects(sign('TN','mortgage',10),/tax sale excess proceeds only/);
 await assert.rejects(sign('GA','tax-deed',10),/Attorney review/);
 await assert.rejects(sign(null,'tax-deed',10),/Attorney review/);
 await assert.rejects(sign('OH','unknown',10),/sale type/);
 await assert.rejects(sign('OH','mortgage',101),/Invalid recovery fee/);
});
