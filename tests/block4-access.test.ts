import test from 'node:test';import assert from 'node:assert/strict';
import {feeRule} from '../supabase/functions/_shared/v7-rules.ts';
import {countyState,countyUnlocked,stateUnlocked,unlockedStates} from '../supabase/functions/_shared/addon-access.ts';
import {activeBadge,countyState as clientCountyState,stateUnlocked as clientUnlocked,unlockedStates as clientStates} from '../expansion-addons.mjs';

test('Indiana caps tax sale surplus fees at 10%; Indiana and Alabama agreements are tax-sale only',()=>{
 assert.equal(feeRule('IN','taxdeed',10),null);assert.match(feeRule('IN','taxdeed',10.01)!,/10%.*6-1\.1-24-7\.5/);
 assert.match(feeRule('IN','mortgage',5)!,/tax sale surplus only/);
 assert.equal(feeRule('AL','tax',30),null);assert.match(feeRule('AL','mortgage',5)!,/40-10-28/);
 assert.match(feeRule('WA','taxdeed',5)!,/Attorney review/);
});

test('expansion counties need a live State Pack or the All States Pass; base states never do',()=>{
 for(const [cs,us,cu,ss] of [[countyState,unlockedStates,countyUnlocked,stateUnlocked],[clientCountyState,clientStates,(c:string,a:any)=>clientUnlocked(clientCountyState(c),a),clientUnlocked]] as any[]){
  assert.deepEqual([cs('Marion'),cs('Marion, IN'),cs('Cuyahoga, OH')],['FL','IN','OH']);
  const none=us([]);assert(cu('Pasco',none));assert(cu('DeKalb, GA',none));assert(!cu('Marion, IN',none));assert(!cu('Knox, TN',none));
  const pack=us([{addon:'state_pack',state_code:'in',status:'active'},{addon:'state_pack',state_code:'AL',status:'canceled'}]);
  assert(cu('Marion, IN',pack));assert(!cu('Jefferson, AL',pack));assert(!ss('OH',pack));
  const pass=us([{addon:'all_states',state_code:null,status:'past_due'}]);assert(ss('AL',pass)&&ss('TN',pass));
  assert(ss('IN',us([],true)));assert(!ss('IN',us([{addon:'all_states',status:'canceled'}])));
 }
});

test('active expansion badge lists OH, TN, IN and AL once active and never the base states',()=>{
 assert.equal(activeBadge([{code:'OH',name:'Ohio'},{code:'TN',name:'Tennessee'},{code:'IN',name:'Indiana'},{code:'AL',name:'Alabama'},{code:'FL',name:'Florida'}]),'Active expansion states: AL, IN, OH, TN');
 assert.equal(activeBadge([{code:'GA',name:'Georgia'}]),'');
});
