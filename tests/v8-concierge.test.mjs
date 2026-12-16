import test from 'node:test';import assert from 'node:assert/strict';import fs from 'node:fs';import {PGlite}from '@electric-sql/pglite';
import {pickDeals,draftPacket,approvalTransition,mao,dayEastern,isPractice,officialProperty}from '../supabase/functions/_shared/concierge.mjs';import {plans}from '../supabase/functions/_shared/founder-prices.ts';
import {digestHtml}from '../supabase/functions/_shared/digest.ts';
const st={surplus_on:true,distressed_on:true,surplus_cap:3,distressed_cap:3,minimum_net:10000,minimum_score:70},access={all:false,states:[]};
const s=(id,net,extra={})=>({c:'Polk',caseNo:id,a:id,owner:'Synthetic Holdings LLC',sale:net,debt:0,saleType:'mortgage',claimStage:'Researching',...extra});
const p=(id,extra={})=>({c:'Polk',a:id,owner:'Synthetic Seller',equity:75,fore:1,tax:1,vacant:1,absentee:1,status:'Hot',deal:{arv:200000,repairs:20000,fee:10000},...extra});
const workspace={surplus:[s('S1',60000),s('S2',30000),s('S3',10000),s('LOW',9999),s('CLAIMED',90000,{claim_status:'already_claimed_or_active'}),s('UNKNOWN',90000,{owner:'Unknown'}),s('WORKED',80000,{claimStage:'Agreement signed'}),s('LIEN',100000,{lienAudit:JSON.stringify({items:[{creditor:'unknown'}]})})],leads:[p('P1'),p('P2'),p('P3',{absentee:0}),p('LOW',{equity:20,absentee:0,vacant:0}),p('DONE',{reviewStatus:'Approved'}),p('NOTDISTRESSED',{fore:0,tax:0,vacant:0})]};
test('Top 10 digest unchanged; independent top three selected by net and scored distress, excludes flagged, unknown/low/processed cases',()=>{
 const d=pickDeals(workspace,{},st,access);assert.deepEqual(d.map(d=>d.key),['S|POLK|S1','S|POLK|S2','S|POLK|S3','P|P1','P|P2','P|P3']);assert.match(digestHtml(Array.from({length:12},(_,i)=>({key:String(i),label:'Lead '+i,kind:'surplus',county:'Polk',amount:10000,score:100-i,source:'https://example.invalid'}))),/Smart Morning Digest · Top 10/);
 assert.equal(pickDeals(workspace,{}, {...st,surplus_on:false,distressed_on:false},access).length,0);
 assert.equal(pickDeals(workspace,{}, {...st,surplus_cap:1,distressed_cap:0},access).length,1);
 assert(!pickDeals(workspace,{},st,access,['S|POLK|S1']).some(x=>x.row.caseNo==='S1'));
});
test('draft packet contains existing strategy, statute, net itemization, MAO, no delivery, mandatory sequential review',()=>{
 const [sur]=pickDeals(workspace,{},st,access);const draft=draftPacket(sur);assert.match(draft.disclosure,/45.033/);assert.equal(draft.approach.id,'buyout');assert.deepEqual(draft.outreach.map(o=>o.day),[1,3,7]);assert.equal(draft.net.net,60000);
 const td=draftPacket(pickDeals({surplus:[s('T1',20000,{saleType:'taxdeed'})]}, {},st,access)[0]);assert.match(td.disclosure,/197.582/);
 assert.equal(mao(p('P1')).maxOffer,110000);assert.equal(mao({estimatedValue:200000}).maxOffer,null);
 assert.throws(()=>approvalTransition('draft','approve',true));assert.equal(approvalTransition('draft','review'),'review_requested');
 assert.throws(()=>approvalTransition('review_requested','approve',false));assert.equal(approvalTransition('review_requested','approve',true),'approved');assert.equal(approvalTransition('approved','archive'),'archived');
 assert.equal(fs.readFileSync('supabase/functions/_shared/concierge-intel.mjs','utf8'),fs.readFileSync('deal-intel.mjs','utf8'));
});
test('All six prices and renewal intervals, no setup on annual plans',()=>{
 const f=plans(),r=plans('retail');assert.deepEqual(Object.values(f).map(x=>[x.cents,x.setup,x.interval]),[[29700,24900,'month'],[297000,0,'year'],[49700,39900,'month'],[497000,0,'year'],[99700,99900,'month'],[997000,0,'year']]);assert.deepEqual(Object.values(r).map(x=>[x.cents,x.setup,x.interval]),[[50000,24900,'month'],[500000,0,'year'],[75000,39900,'month'],[750000,0,'year'],[149700,99900,'month'],[1497000,0,'year']]);
});
test('DB founder allocation 15 max, pending holds, paid never recycle, expiration frees unpaid, idempotency, private SQL access, queue caps and RLS',async()=>{
 const db=new PGlite();await db.exec("create role anon;create role authenticated;create role service_role;create schema auth;create schema rdp_private;create table auth.users(id uuid primary key);create function auth.uid() returns uuid language sql stable as $$select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid$$;create table public.subscriptions(user_id uuid,plan text,status text,stripe_subscription_id text);");
 await db.exec(fs.readFileSync('supabase/migrations/20261213011507_v7_sprint2_founder.sql','utf8'));
 await db.exec(fs.readFileSync('supabase/migrations/20261215230000_v8_founder_concierge.sql','utf8').split('-- Daily 15:45')[0]);
 const uuid=i=>'00000000-0000-0000-0000-'+String(i).padStart(12,'0');
 const reserve=async(i,rate='founder')=>(await db.query("select v8_reserve_checkout($1,'growth_monthly',$2) v",[uuid(i),rate])).rows[0].v;
 const avail=async()=>(await db.query('select v7_founder_availability() v')).rows[0].v;
 for(let i=1;i<=15;i++)assert((await reserve(i)).id);
 assert.equal((await avail()).remaining,0);assert((await reserve(16)).error);assert((await reserve(16,'retail')).error);
 const first=await reserve(1);assert.equal(first.id,(await reserve(1)).id);
 await db.query("select v8_finish_checkout($1,'cs_1',$2,'paid')",[first.id,uuid(1)]);await db.query("select v8_finish_checkout($1,'cs_1',$2,'paid')",[first.id,uuid(1)]);
 assert.equal((await avail()).paid,1);
 const second=await reserve(2);await db.query("select v8_finish_checkout($1,'cs_2',$2,'expired')",[second.id,uuid(2)]);
 assert.equal((await avail()).remaining,1);assert((await reserve(16)).id);
 await db.exec("set role authenticated");await assert.rejects(db.query("select v8_reserve_checkout('"+uuid(17)+"','starter_monthly','founder')"),/permission denied/);await db.exec("reset role");
 await db.query("insert into auth.users values ($1),($2)",[uuid(1),uuid(2)]);await db.query("insert into concierge_settings(user_id,surplus_on,distressed_on) values($1,true,true)",[uuid(1)]);
 for(let i=1;i<=4;i++){const v=(await db.query("select v8_queue_deal($1,'surplus',$2,'{}') v",[uuid(1),'S'+i])).rows[0].v;assert.equal(Boolean(v),i<=3);}
 await db.exec("set role authenticated");await db.query("select set_config('request.jwt.claim.sub',$1,false)",[uuid(2)]);assert.equal((await db.query('select * from concierge_queue')).rows.length,0);await assert.rejects(db.query("update concierge_queue set stage='approved'"),/permission denied/);await db.close();
});

test('practice records are excluded and official parcel situs must be independently verified before enrichment',async()=>{
 assert(isPractice(s('TEST',100000,{test:true})));assert(isPractice(p('1420 E Main St, Lakeland')));
 assert.equal(pickDeals({surplus:[s('2025-CA-004812',99999)],leads:[p('FLAGGED',{sample:true})]}, {},st,access).length,0);
 const record={state:'FL',c:'Polk',parcelId:'123-456',a:'Unverified entry',mail:'Never use mailing address'};
 let requested=0;const fixture=async(url)=>{requested++;const q=new URL(url);assert.equal(q.hostname,'services9.arcgis.com');assert.match(q.searchParams.get('where'),/PARCEL_ID = '123-456'/);
  return {ok:true,json:async()=>({features:[{attributes:{CO_NO:63,PARCEL_ID:'123-456',PHY_ADDR1:'123 VERIFIED ST',PHY_CITY:'LAKELAND',PHY_ZIPCD:'33801'}}]})};};
 const good=await officialProperty(record,fixture);assert.equal(good?.street,'123 VERIFIED ST');assert.equal(good?.zip,'33801');
 assert.equal(await officialProperty({...record,test:true},fixture),null);assert.equal(await officialProperty({...record,parcelId:''},fixture),null);assert.equal(requested,1);
 assert.equal(await officialProperty(record,async()=>({ok:false})),null);
 assert.equal(await officialProperty(record,async()=>({ok:true,json:async()=>({features:[{attributes:{CO_NO:63,PARCEL_ID:'other',PHY_ADDR1:'123 VERIFIED ST',PHY_CITY:'LAKELAND',PHY_ZIPCD:'33801'}}]})})),null);
 assert.equal(await officialProperty({...record,state:'OH'},fixture),null);
});
