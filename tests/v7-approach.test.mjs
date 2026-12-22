import test from 'node:test';import assert from 'node:assert/strict';
import{recommendApproach as r,APPROACH_NOTE}from'../deal-intel.mjs';

test('walk-away: already claimed, liens over gross, or net under $2,500',()=>{
 assert.equal(r({sale:90000,debt:10000,owner:'A',phone:'1',claim_status:'already_claimed_or_active'},{state:'FL',saleType:'mortgage'}).id,'diy');
 const over=r({sale:50000,debt:40000,owner:'A',lienAudit:JSON.stringify({items:[{creditor:'Bank',amount:'15000',priority:'junior'}]})},{state:'FL',saleType:'mortgage'});
 assert.equal(over.id,'diy');assert.match(over.reason,/exceed the gross surplus/);
 const low=r({sale:12000,debt:10000,owner:'A',phone:'1'},{state:'FL',saleType:'mortgage'});
 assert.equal(low.id,'diy');assert.match(low.reason,/under \$2,500/);
 assert.equal(r({sale:12500,debt:10000,owner:'A',phone:'1'},{state:'FL',saleType:'mortgage'}).id,'verify','$2,500 is not under the walk-away line');
});

test('contingency fee: $5,000+ net, reachable or clear owner, fee-permitted state shows its cap',()=>{
 const fl=r({sale:30000,debt:20000,owner:'Jane Doe',phone:'8635550100'},{state:'FL',saleType:'mortgage'});
 assert.equal(fl.id,'fee');assert.equal(fl.cap,'Fee cap: 12% under Fla. Stat. § 45.033(3)(d).');assert.match(fl.reason,/reachable owner/);
 const ind=r({sale:20000,debt:0,owner:'Jane Doe'},{state:'IN',saleType:'taxdeed'});
 assert.equal(ind.id,'fee');assert.match(ind.cap,/10% under Ind\. Code § 6-1\.1-24-7\.5/);assert.match(ind.disclosure,/amount on deposit/);
 assert.match(r({sale:20000,debt:0,owner:'Jane'},{state:'OH',saleType:'mortgage'}).cap,/No statutory fee cap/);
 assert.equal(r({sale:20000,debt:0,owner:'Unknown'},{state:'FL',saleType:'taxdeed'}).id,'verify','unknown, unreachable owner');
 assert.equal(r({sale:20000,debt:0,owner:'Jane',phone:'1'},{state:'GA',saleType:'taxdeed'}).id,'verify','no verified fee rule for GA');
 assert.equal(r({sale:20000,debt:0,owner:'Jane',phone:'1'},{state:'TN',saleType:'mortgage'}).id,'verify','TN agreements cover tax sales only');
});

test('fast-cash buyout: $10,000+ net, a distress/lien/entity/out-of-state trigger, and only where assignments are permitted',()=>{
 const ent=r({sale:40000,debt:20000,owner:'ACME HOLDINGS LLC'},{state:'FL',saleType:'mortgage'});
 assert.equal(ent.id,'buyout');assert.match(ent.reason,/entity owner/);assert.match(ent.disclosure,/60 days/);assert.match(ent.disclosure,/12%/);
 assert.equal(r({sale:40000,debt:20000,owner:'Jane',outOfState:true},{state:'SC',saleType:'taxdeed'}).id,'buyout');
 assert.equal(r({sale:40000,debt:20000,owner:'Jane',phone:'1'},{state:'FL',saleType:'mortgage',deadlineDays:12}).id,'buyout');
 const liens=JSON.stringify({items:[{creditor:'A',amount:'1000',priority:'junior'},{creditor:'B',amount:'1000',priority:'junior'}]});
 assert.equal(r({sale:40000,debt:20000,owner:'Jane',lienAudit:liens},{state:'FL',saleType:'mortgage'}).id,'buyout');
 assert.equal(r({sale:40000,debt:20000,owner:'ACME LLC',phone:'1'},{state:'FL',saleType:'taxdeed'}).id,'fee','FL tax-deed assignments are not configured');
 assert.equal(r({sale:40000,debt:20000,owner:'ACME LLC'},{state:'IN',saleType:'taxdeed'}).id,'fee','IN allows recovery agreements, not buyouts');
 assert.equal(r({sale:25000,debt:20000,owner:'ACME LLC'},{state:'FL',saleType:'mortgage'}).id,'fee','under $10,000 net');
});

test('every recommendation has a one-sentence reason and the attorney note',()=>{
 for(const [row,ctx] of [[{sale:1,debt:0},{}],[{},{}],[{sale:9e4,debt:0,owner:'X LLC'},{state:'FL',saleType:'mortgage'}],[{sale:9e4,debt:0,owner:'X',phone:'1'},{state:'OH',saleType:'mortgage'}]]){
  const a=r(row,ctx);assert.equal(a.note,APPROACH_NOTE);assert.match(a.note,/local attorney/);assert.equal(a.reason.replace(/\b(Fla|Stat|Ind|Code|Ann|Tenn|Ala|Rev|S\.C)\. /g,'').split(/\. (?=[A-Z])/).length,1,a.reason);assert.match(a.reason,/\.$/);assert.ok(a.badge&&a.title);
 }
});

import{collectionRoute as route,ownerEntity,heirsOf}from'../deal-intel.mjs';
test('collection path names who runs it on saved cases in every state',()=>{
 const leon=o=>r({sale:46522.21,debt:0,owner:o},{state:'FL',saleType:'taxdeed'});
 for(const o of ['BFI REAL ESTATE 1 LLC','CARRIEMAE G. MARQUESS LIVING TRUST','PAMELA GAYLE DANIELS LIFE ESTATE'])assert.equal(leon(o).cardBadge,'DIRECT · YOU + INDEPENDENT NOTARY',o);
 assert.equal(leon('JOHANNA M SANCHO ESTATE').cardBadge,'ATTORNEY-ASSISTED');
 assert.equal(heirsOf({owner:'BFI REAL ESTATE 1 LLC'}).probateRouting,false);
 assert.equal(heirsOf({owner:'PAMELA GAYLE DANIELS LIFE ESTATE'}).probateRouting,false);
 assert.equal(heirsOf({owner:'JOHANNA M SANCHO ESTATE'}).probateRouting,true);
 assert.equal(ownerEntity('SMITH REAL ESTATE TRUST'),'TRUST');
 assert.match(route({state:'NC',saleType:'mortgage',owner:'Jane Doe'}).reason,/N\.C\.G\.S\. § 45-21\.32/);
 assert.match(route({state:'NC',saleType:'taxdeed',owner:'Jane Doe'}).reason,/§ 105-374/);
 assert.equal(route({state:'SC',owner:'ACME LLC'}).badge,'ATTORNEY-ASSISTED');
 for(const [st,cite] of [['GA','O.C.G.A. § 48-4-5'],['AL','Ala. Code § 40-10-28'],['SC','S.C. Code § 12-51-130']]){const x=route({state:st,owner:'Jane Doe'});assert.equal(x.badge,'DIRECT · OWNER SIGNS + YOU COORDINATE');assert.ok(x.reason.includes(cite));assert.match(x.handler,/record owner signs and submits/);}
 assert.equal(route({state:'GA',owner:'ESTATE OF JANE DOE'}).badge,'ATTORNEY-ASSISTED');
 assert.equal(route({state:'FL',owner:'Jane Doe',interpleader:true}).badge,'ATTORNEY-ASSISTED');
 assert.equal(route({state:'FL',owner:'Jane Doe',openLiens:1}).badge,'ATTORNEY-ASSISTED');
 assert.equal(route({state:'FL',saleType:'mortgage',owner:'Jane Doe'}).cap,'Fee cap: 12% under Fla. Stat. § 45.033(3)(d).');
 assert.match(route({state:'OH',owner:'Jane Doe'}).handler,/disinterested notary/);assert.doesNotMatch(route({state:'OH',owner:'Jane Doe'}).handler,/117\.107/);
 assert.equal(r({sale:90000,debt:10000,owner:'A',claim_status:'already_claimed_or_active'},{state:'FL'}).cardBadge,null);
});
