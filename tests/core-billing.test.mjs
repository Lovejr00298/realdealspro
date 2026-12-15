import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {stripTypeScriptTypes} from 'node:module';

test('real billing handler creates isolated mock Stripe sessions and rejects missing consent/auth', async()=>{
  const originalFetch=globalThis.fetch, originalDeno=globalThis.Deno;
  let handler, user={id:'mock-user',email:'mock@example.invalid'}, customer=null;
  const stripeCalls=[], consents=[];
  const client={auth:{getUser:async()=>({data:{user}})},rpc:async()=>({data:[{code:'OH',name:'Ohio'},{code:'TN',name:'Tennessee'},{code:'IN',name:'Indiana'}]}),from(table){return {select(){return this;},eq(key,value){assert.equal(key,'user_id');assert.equal(value,user.id);return this;},maybeSingle:async()=>({data:{stripe_customer_id:customer,status:customer?'active':null,plan:customer?'starter_monthly':null}}),then(resolve){resolve({data:[]});},async insert(row){assert.equal(table,'checkout_consents');consents.push(row);return {error:null};}};}};
  globalThis.__billingMockClient=()=>client;
  globalThis.Deno={env:{get:k=>({STRIPE_SECRET_KEY:'MOCK-NOT-A-KEY',SUPABASE_URL:'https://mock.invalid',SUPABASE_ANON_KEY:'mock',SUPABASE_SERVICE_ROLE_KEY:'mock'})[k]},serve:fn=>{handler=fn;}};
  globalThis.fetch=async(url,options)=>{
    assert.equal(url,'https://api.stripe.com/v1/checkout/sessions');
    assert.equal(options.method,'POST');
    stripeCalls.push(new URLSearchParams(options.body));
    return Response.json({url:'https://checkout.stripe.test/mock-session'});
  };
  try{
    let source=readFileSync(new URL('../supabase/functions/billing/index.ts',import.meta.url),'utf8').replace(/import \{ createClient \} from '[^']+';/,'const createClient = globalThis.__billingMockClient;').replace('if (import.meta.main)','if (true)');
    await import('data:text/javascript;base64,'+Buffer.from(stripTypeScriptTypes(source)).toString('base64'));
    const call=body=>handler(new Request('https://mock.invalid/billing',{method:'POST',headers:{'Content-Type':'application/json',Authorization:'Bearer MOCK'},body:JSON.stringify(body)}));
    const consent={agree_terms:true,consent_version:'2026-12-07'};
    assert.equal((await call({plan:'starter_monthly'})).status,400);
    assert.equal(stripeCalls.length,0);
    for(const plan of ['starter_monthly','starter_yearly','growth_monthly','agency_monthly']){
      const response=await call({...consent,plan,customer_email:'owner@example.invalid',user_id:'forged-owner'});
      assert.equal(response.status,200);assert.equal((await response.json()).url,'https://checkout.stripe.test/mock-session');
      const params=stripeCalls.at(-1);
      assert.equal(params.get('customer_email'),user.email);
      assert.equal(params.get('client_reference_id'),user.id);
      assert.match(params.get('line_items[0][price_data][product_data][name]'),/SQPR EquitySurplusPro/);
      assert.equal(params.get('metadata[user_id]'),user.id);
      assert.equal(params.get('line_items[1][price_data][unit_amount]'),plan==='starter_yearly'?null:({starter_monthly:'14900',growth_monthly:'24900',agency_monthly:'79900'})[plan]);
    }
    customer='cus_MOCK_ONLY';
    for(const state of ['OH','TN','IN']){
      assert.equal((await call({...consent,plan:'addon_state_pack',state})).status,200);
      const params=stripeCalls.at(-1);assert.equal(params.get('customer'),customer);assert.equal(params.get('customer_email'),null);assert.equal(params.get('metadata[addon_state]'),state);
    }
    assert.equal((await call({...consent,plan:'addon_state_pack',state:'ZZ'})).status,400);
    const count=stripeCalls.length;user=null;
    assert.equal((await call({...consent,plan:'starter_monthly'})).status,401);
    assert.equal(stripeCalls.length,count);
    assert.equal(consents.length,7);
  }finally{globalThis.fetch=originalFetch;globalThis.Deno=originalDeno;delete globalThis.__billingMockClient;}
});
