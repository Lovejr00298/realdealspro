import test from 'node:test';import assert from 'node:assert/strict';import fs from 'node:fs';import{PGlite}from'@electric-sql/pglite';
import{BASE_STATES,PASS_NOTE,WAVE_GOAL,addonOffers,expansionStates,waveProgress}from'../expansion-addons.mjs';

test('add-on offers stay hidden until a state outside FL, GA, NC and SC is active',()=>{
 assert.deepEqual(BASE_STATES,['FL','GA','NC','SC']);
 assert.equal(addonOffers([]),null);
 assert.equal(addonOffers([{code:'FL',name:'Florida',counties:67},{code:'GA',name:'Georgia',counties:159}]),null);
 assert.equal(addonOffers(null),null);
 const o=addonOffers([{code:'TN',name:'Tennessee',counties:3},{code:'OH',name:'Ohio',counties:88},{code:'NC',name:'North Carolina',counties:100}]);
 assert.deepEqual(o.states.map(s=>s.code),['OH','TN']);assert.equal(o.pass,false);assert.deepEqual(o.packChoices.map(s=>s.code),['OH','TN']);
});

test('owned add-ons narrow the choices; the pass covers every active expansion state',()=>{
 const rows=[{code:'OH',name:'Ohio',counties:88},{code:'TN',name:'Tennessee',counties:95}];
 const pack=addonOffers(rows,[{addon:'state_pack',state_code:'OH',status:'active'},{addon:'state_pack',state_code:'TN',status:'canceled'}]);
 assert.deepEqual(pack.packs.map(s=>s.code),['OH']);assert.deepEqual(pack.packChoices.map(s=>s.code),['TN']);
 const pass=addonOffers(rows,[{addon:'all_states',state_code:null,status:'trialing'}]);
 assert.equal(pass.pass,true);assert.deepEqual(pass.packChoices,[]);
 assert.match(PASS_NOTE,/^Future community-voted states unlock automatically at no extra monthly fee, while nationwide BatchData skip-tracing, Twilio outreach, mobile e-signs, and Smart CSV imports remain included in all base plans\.$/);
 assert.deepEqual(expansionStates([{state_code:'oh',counties:2},{code:'OH',name:'Ohio',counties:3},{code:'X1'}]),[{code:'OH',name:'Ohio',counties:5}]);
});

test('free vote progress counts votes for states that are not active yet',()=>{
 const p=waveProgress([{code:'OH',name:'Ohio',status:'COMING_SOON',votes:12},{code:'TN',name:'Tennessee',status:'COMING_SOON',votes:5},{code:'FL',name:'Florida',status:'ACTIVE',votes:40}]);
 assert.deepEqual([p.votes,p.goal,p.pct,p.reached,p.leader.code],[17,WAVE_GOAL,17,false,'OH']);
 assert.equal(p.label,'17 of 100 votes toward next Wave unlock');
 const full=waveProgress([{code:'OH',name:'Ohio',status:'COMING_SOON',votes:130}]);
 assert.equal(full.pct,100);assert.equal(full.reached,true);
 assert.equal(waveProgress([]).leader,null);assert.equal(waveProgress([]).pct,0);
});

const db=new PGlite(),uid='00000000-0000-0000-0000-000000000001',other='00000000-0000-0000-0000-000000000009';
await db.exec(`create role anon;create role authenticated;create role service_role bypassrls;create schema auth;create function auth.uid() returns uuid language sql as $$select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid$$;create table auth.users(id uuid primary key);insert into auth.users values('${uid}'),('${other}');
create table public.us_states_ref(code text primary key,name text not null,scraper_status text not null default 'COMING_SOON');
create table public.us_counties_ref(fips text primary key,state_code text not null references public.us_states_ref(code),county_name text not null,scraper_status text not null default 'COMING_SOON');
grant usage on schema public to anon,authenticated,service_role;grant select on public.us_states_ref,public.us_counties_ref to anon,authenticated,service_role;
insert into public.us_states_ref values('FL','Florida','ACTIVE'),('OH','Ohio','COMING_SOON'),('TN','Tennessee','COMING_SOON');
insert into public.us_counties_ref values('12001','FL','Alachua','ACTIVE'),('39001','OH','Adams','COMING_SOON'),('39003','OH','Allen','COMING_SOON'),('47001','TN','Anderson','COMING_SOON');`);
await db.exec(fs.readFileSync('supabase/migrations/20261213180000_block2_expansion_addons.sql','utf8'));

test('active_expansion_states ignores FL, GA, NC and SC and lists only ACTIVE expansion counties',async()=>{
 await db.exec('set role anon');
 assert.deepEqual((await db.query('select * from public.active_expansion_states()')).rows,[]);
 await db.exec('reset role');await db.exec(`update public.us_counties_ref set scraper_status='ACTIVE' where state_code='OH'`);await db.exec('set role anon');
 assert.deepEqual((await db.query('select code,name,counties::int as counties from public.active_expansion_states()')).rows,[{code:'OH',name:'Ohio',counties:2}]);
 await db.exec('reset role');
});

test('subscription_addons: owners read only their own rows and cannot write; a State Pack needs a state',async()=>{
 await db.exec('set role service_role');
 await db.query(`insert into public.subscription_addons(stripe_subscription_id,user_id,addon,state_code,status) values('sub_a','${uid}','state_pack','OH','active'),('sub_b','${other}','all_states',null,'active')`);
 await assert.rejects(db.query(`insert into public.subscription_addons(stripe_subscription_id,user_id,addon,status) values('sub_c','${uid}','state_pack','active')`));
 await assert.rejects(db.query(`insert into public.subscription_addons(stripe_subscription_id,user_id,addon,state_code,status) values('sub_d','${uid}','all_states','OH','active')`));
 await db.exec('reset role');await db.exec(`set request.jwt.claim.sub='${uid}'`);await db.exec('set role authenticated');
 assert.deepEqual((await db.query('select stripe_subscription_id from public.subscription_addons')).rows,[{stripe_subscription_id:'sub_a'}]);
 await assert.rejects(db.query(`insert into public.subscription_addons(stripe_subscription_id,user_id,addon,status) values('sub_e','${uid}','all_states','active')`));
 await assert.rejects(db.query(`update public.subscription_addons set status='active'`));
 await db.exec('set role anon');await assert.rejects(db.query('select * from public.subscription_addons'));
 await db.exec('reset role');
});
