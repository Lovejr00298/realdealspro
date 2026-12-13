import test from 'node:test';import assert from 'node:assert/strict';import fs from 'node:fs';import{PGlite}from'@electric-sql/pglite';
import{heirsOf,openLiens,netSurplus}from'../deal-intel.mjs';
import{inspectionProblem,inspectionPayload,requestInspection,applyCallback,listInspections,signBody,verifySignature,receiverStatus}from'../supabase/functions/_shared/inspection.ts';
import{auditTotals,readAudit}from'../lien-audit.mjs';

const audit=JSON.stringify({basis:'sale',gross:'90000',judgment:'40000',source:'Clerk docket',reviewComplete:false,reviewSource:'',items:[
 {creditor:'First Bank',type:'Mortgage',recorded:'2019-04-02',amount:'12000',source:'OR Book 1 Page 2',verified:true,priority:'junior'},
 {creditor:'City of Lakeland',type:'Code lien',amount:'',estimate:'3000',origin:'Provider estimate',verified:false,priority:'junior'},
 {creditor:'Old HELOC',type:'Mortgage',amount:'8000',source:'Release OR 3',verified:false,priority:'released'},
 {creditor:'Unknown judgment',type:'Judgment',amount:'',verified:false,priority:'unknown'}]});

test('relatives and heirs: court-filing names are verified, provider names are not, deceased owners route to probate',()=>{
 const none=heirsOf({owner:'JANE DOE'});assert.deepEqual([none.people.length,none.probateRouting],[0,false]);
 const filing=heirsOf({owner:'Estate of John Doe',deceased:true,died:'2026-03-01',probateFiling:'2026-CP-12',heirs:[{name:'Mary Doe',role:'Personal Representative',source:'Clerk probate filing 2026-CP-12'},{name:'Sam Doe',role:'Beneficiary'}]});
 assert.equal(filing.probateRouting,true);assert(filing.reasons.some(r=>r.includes('2026-03-01')));assert(filing.reasons.some(r=>r.includes('2026-CP-12')));
 assert.deepEqual(filing.people.map(p=>[p.name,p.verified]),[['Mary Doe',true],['Sam Doe',true]]);
 const provider=heirsOf({owner:'ROBERT ROE',contactDetails:{people:[{name:'ROBERT ROE',owner:true,deceased:true},{name:'ALICE ROE',owner:false,relation:'relative'},{name:'BOB SMITH',owner:false}]}});
 assert.equal(provider.probateRouting,true);assert(provider.reasons.includes('BatchData reports the owner as deceased'));
 assert.deepEqual(provider.people.map(p=>[p.name,p.verified,p.role]),[['ALICE ROE',false,'Possible relative (relative)'],['BOB SMITH',false,'Associated person at this address']]);
 assert.equal(heirsOf({owner:'X',contactDetails:JSON.stringify({people:[{name:'X',owner:true,deceased:false}]})}).probateRouting,false,'a living provider owner does not trigger probate');
 assert.equal(heirsOf({owner:'HEIRS OF ANN LEE'}).probateRouting,true);
});

test('itemized open liens and Net Estimated Surplus = Gross Surplus − Open Liens',()=>{
 const row={a:'1 Oak',c:'Polk',caseNo:'C1',sale:90000,debt:40000,lienAudit:audit};
 const l=openLiens(row);assert.deepEqual(l.items.map(i=>i.creditor),['First Bank','City of Lakeland','Unknown judgment'],'released liens are not open');
 assert.deepEqual(l.items.map(i=>i.amount),[12000,3000,null]);assert.equal(l.total,15000);assert.equal(l.unknown,1);assert.equal(l.items[0].basis,'Confirmed from source');
 const n=netSurplus(row);assert.deepEqual([n.gross,n.net,n.complete],[50000,35000,false]);
 // Existing conservative lien review is unchanged: only verified junior claims are deducted and no final net while items are unresolved.
 const t=auditTotals(readAudit(row));assert.deepEqual([t.base,t.junior,t.provisional,t.net],[50000,12000,38000,null]);
 const plain=netSurplus({sale:60000,debt:15000});assert.deepEqual([plain.gross,plain.liens.items.length,plain.net,plain.complete],[45000,0,45000,true]);
 const lead=netSurplus({estimatedValue:200000,propertyData:{value:210000,loans:[{lender:'Big Bank',type:'Conventional',recorded:'2020-01-01',amount:150000,balance:120000},{lender:'',amount:20000,balance:null}],involuntaryLiens:true}},'lead');
 assert.deepEqual(lead.liens.items.map(i=>i.amount),[120000,20000,null]);assert.equal(lead.gross,210000);assert.equal(lead.net,70000);assert.match(lead.liens.items[1].basis,/not a payoff/);
 assert.equal(netSurplus({sale:1000,debt:0,lienAudit:'not json'}).net,1000,'unreadable saved audits fall back to sale minus debt');
});

const db=new PGlite(),uid='00000000-0000-0000-0000-000000000001',other='00000000-0000-0000-0000-000000000009';
await db.exec(`create role anon;create role authenticated;create role service_role bypassrls;create schema auth;create function auth.uid() returns uuid language sql as $$select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid$$;create table auth.users(id uuid primary key);insert into auth.users values('${uid}'),('${other}');`);
await db.exec(fs.readFileSync('supabase/migrations/20261213170000_v7_inspection_requests.sql','utf8'));
class Query{
 constructor(table){Object.assign(this,{table,filters:[],args:[],columns:'*',sort:'',slice:''});}
 arg(v){this.args.push(v);return '$'+this.args.length;}
 select(columns){if(this.mode)this.returning=columns;else{this.mode='select';this.columns=columns;}return this;}
 insert(values){this.mode='insert';this.values=values;return this;}update(values){this.mode='update';this.values=values;return this;}
 eq(k,v){this.filters.push(`"${k}"=${this.arg(v)}`);return this;}in(k,v){this.filters.push(`"${k}"=any(${this.arg(v)})`);return this;}
 order(k,o={}){this.sort=` order by "${k}" ${o.ascending===false?'desc':'asc'}`;return this;}limit(n){this.slice=` limit ${n}`;return this;}
 async execute(single){try{let sql;const where=()=>this.filters.length?' where '+this.filters.join(' and '):'';
  if(this.mode==='insert'){const keys=Object.keys(this.values);sql=`insert into ${this.table}(${keys.join(',')}) values(${keys.map(k=>this.arg(this.values[k])).join(',')}) returning ${this.returning||'*'}`;}
  else if(this.mode==='update'){const sets=Object.entries(this.values).map(([k,v])=>`"${k}"=${this.arg(v)}`);sql=`update ${this.table} set ${sets.join(',')}${where()} returning ${this.returning||'*'}`;}
  else sql=`select ${this.columns} from ${this.table}${where()}${this.sort}${this.slice}`;
  const rows=(await db.query(sql,this.args)).rows;return {data:single?rows[0]||null:rows,error:null};
 }catch(error){return {data:null,error};}}
 single(){return this.execute(true);}maybeSingle(){return this.execute(true);}then(a,b){return this.execute(false).then(a,b);}
}
const admin={from:t=>new Query(t)};
const keys={PROVERIFYFIELD_INSPECTION_URL:'https://inspections.proverifyfield.test/v1/requests',PROVERIFYFIELD_API_KEY:'PVF-KEY',PROVERIFYFIELD_WEBHOOK_SECRET:'whsec-test',SUPABASE_URL:'https://example.supabase.co'};
const get=k=>keys[k]||'';
const json=(body,status=200)=>new Response(JSON.stringify(body),{status,headers:{'Content-Type':'application/json'}});
const req={deal_ref:'CASE-1',address:'1 Oak St, Lakeland',parcel_id:'23-28-12-000',county:'Polk',state:'FL',owner_status:'deceased_estate',checklist:['exterior_photos','occupancy','occupancy'],notes:'Gate code at office'};

test('inspection request validation and payload carry address, parcel, owner status and checklist scope',async()=>{
 assert.equal(inspectionProblem(req),null);assert.match(inspectionProblem({...req,address:''}),/required/);assert.match(inspectionProblem({...req,checklist:[]}),/checklist/);
 assert.match(inspectionProblem({...req,checklist:['bogus']}),/checklist/);assert.match(inspectionProblem({...req,owner_status:'x'}),/owner status/);
 const p=inspectionPayload('id-1',req,'https://cb',new Date('2026-12-13T15:00:00Z'));
 assert.deepEqual(p.property,{address:'1 Oak St, Lakeland',parcel_id:'23-28-12-000',county:'Polk',state:'FL'});assert.equal(p.owner_status,'deceased_estate');
 assert.deepEqual(p.checklist.map(c=>c.key),['exterior_photos','occupancy']);assert.equal(p.callback_url,'https://cb');
 const sig=await signBody('s','{"a":1}');assert.match(sig,/^sha256=[0-9a-f]{64}$/);assert(await verifySignature('s','{"a":1}',sig));assert(!(await verifySignature('s','{"a":2}',sig)));assert(!(await verifySignature('','x',sig)));
 assert.equal(receiverStatus('Scheduled'),'scheduled');assert.equal(receiverStatus('in-progress'),'in_progress');assert.equal(receiverStatus('weird'),null);
});

test('inspection dispatch: not configured sends nothing; success is tracked; one open request per property; failures are recorded',async()=>{
 let calls=[];const fetcher=async(url,init)=>{calls.push({url,init});return json({inspection_id:'PVF-77',status:'received'});};
 const off=await requestInspection(admin,uid,req,{get:()=>'' ,fetcher});assert.equal(off.status,400);assert.match(off.body.error,/isn't connected/);assert.equal(calls.length,0);
 assert.equal((await db.query('select count(*)::int n from inspection_requests')).rows[0].n,0);
 const ok=await requestInspection(admin,uid,req,{get,fetcher});assert.equal(ok.status,200);assert.equal(ok.body.inspection.status,'sent');assert.equal(ok.body.inspection.external_id,'PVF-77');
 assert.equal(calls.length,1);const sent=JSON.parse(calls[0].init.body);assert.equal(calls[0].url,keys.PROVERIFYFIELD_INSPECTION_URL);
 assert.equal(calls[0].init.headers.Authorization,'Bearer PVF-KEY');assert.equal(calls[0].init.headers['Idempotency-Key'],ok.body.inspection.id);
 assert(await verifySignature('whsec-test',calls[0].init.body,calls[0].init.headers['X-RealDealsPro-Signature']));
 assert.equal(sent.property.parcel_id,'23-28-12-000');assert.equal(sent.callback_url,'https://example.supabase.co/functions/v1/inspection-webhook');assert.equal(sent.request_id,ok.body.inspection.id);
 const dup=await requestInspection(admin,uid,req,{get,fetcher});assert.equal(dup.status,409);assert.equal(calls.length,1);
 const otherUser=await requestInspection(admin,other,req,{get,fetcher:async()=>json({error:'bad parcel'},422)});
 assert.equal(otherUser.status,502);assert.match(otherUser.body.error,/rejected the request \(422\): bad parcel/);assert.equal(otherUser.body.inspection.status,'failed');
 const down=await requestInspection(admin,other,req,{get,fetcher:async()=>{throw Error('timeout');}});assert.equal(down.status,502);assert.match(down.body.error,/did not confirm/);
 assert.deepEqual((await listInspections(admin,uid,'CASE-1')).map(r=>r.status),['sent']);assert.deepEqual((await listInspections(admin,other,'CASE-1')).map(r=>r.status),['failed','failed']);
});

test('signed status callbacks move open requests forward and never reopen closed ones; browsers only read their own rows',async()=>{
 const [row]=await listInspections(admin,uid,'CASE-1');
 const cb=async body=>{const raw=JSON.stringify(body);return applyCallback(admin,raw,await signBody('whsec-test',raw),{get});};
 assert.equal((await applyCallback(admin,JSON.stringify({request_id:row.id,status:'completed'}),'sha256=bad',{get})).status,401);
 assert.equal((await cb({request_id:row.id,status:'nonsense'})).status,400);
 assert.equal((await cb({request_id:row.id,status:'scheduled',detail:'Inspector assigned for Tuesday'})).body.status,'scheduled');
 assert.equal((await cb({request_id:row.id,status:'completed',report_url:'https://proverifyfield.test/r/77'})).body.status,'completed');
 assert.equal((await cb({request_id:row.id,status:'in_progress'})).status,404,'completed requests are not reopened');
 const [done]=await listInspections(admin,uid,'CASE-1');assert.deepEqual([done.status,done.report_url],['completed','https://proverifyfield.test/r/77']);
 const again=await requestInspection(admin,uid,req,{get,fetcher:async()=>json({id:'PVF-78'})});assert.equal(again.status,200,'a new request is allowed after completion');
 await db.exec(`set role authenticated;select set_config('request.jwt.claim.sub','${uid}',false);`);
 assert.equal((await db.query('select count(*)::int n from inspection_requests')).rows[0].n,2);
 await assert.rejects(db.query(`insert into inspection_requests(user_id,deal_ref,address,county,owner_status,checklist) values('${uid}','x','x','x','unknown','{roof}')`));
 await assert.rejects(db.query(`update inspection_requests set status='completed'`));
 await db.exec('reset role;');
});
