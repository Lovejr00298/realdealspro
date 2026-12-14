import {createClient} from 'npm:@supabase/supabase-js@2.49.4';
const env=(key:string)=>Deno.env.get(key)||'';
Deno.serve(async req=>{
 if(req.method!=='POST')return new Response('POST required',{status:405});
 const credential=req.headers.get('x-cron');if(!credential)return new Response('Forbidden',{status:403});
 const db=createClient(env('SUPABASE_URL'),env('SUPABASE_SERVICE_ROLE_KEY'));
 const {data,error}=await db.from('alert_cron').select('token').limit(1).maybeSingle();
 if(error||!data?.token||credential!==data.token)return new Response('Forbidden',{status:403});
 const payload=await req.json().catch(()=>({}));
 if(payload.action==='webhook_probe'){
  const secret=env('STRIPE_WEBHOOK_SECRET').trim()||env('STRIPE_WEBHOOK_KEY').trim();
  if(!secret)return Response.json({webhook_configured:false});
  const body=JSON.stringify({id:'diagnostic_config_check',type:'diagnostic.noop',data:{object:{}}}),t=Math.floor(Date.now()/1000);
  const key=await crypto.subtle.importKey('raw',new TextEncoder().encode(secret),{name:'HMAC',hash:'SHA-256'},false,['sign']);
  const signature=Array.from(new Uint8Array(await crypto.subtle.sign('HMAC',key,new TextEncoder().encode(t+'.'+body)))).map(x=>x.toString(16).padStart(2,'0')).join('');
  const response=await fetch(env('SUPABASE_URL')+'/functions/v1/stripe-webhook',{method:'POST',headers:{'Content-Type':'application/json','stripe-signature':'t='+t+',v1='+signature},body,signal:AbortSignal.timeout(15000)});
  return Response.json({webhook_status:response.status,secret_source:env('STRIPE_WEBHOOK_SECRET').trim()?'standard':'legacy'});
 }
 const key=env('STRIPE_SECRET_KEY');
 const summary={key_configured:!!key,key_mode:/^[sr]k_live_/.test(key)?'live':/^[sr]k_test_/.test(key)?'test':'unrecognized',webhook_secret_configured:!!env('STRIPE_WEBHOOK_SECRET')};
 if(!key)return Response.json(summary);
 try{
  const response=await fetch('https://api.stripe.com/v1/account',{method:'GET',headers:{Authorization:'Bearer '+key},signal:AbortSignal.timeout(15000)});
  const account=await response.json();
  return Response.json({...summary,stripe_status:response.status,account_id:response.ok?account.id:null,charges_enabled:response.ok?account.charges_enabled:null,payouts_enabled:response.ok?account.payouts_enabled:null,error_type:account.error?.type||null,error_code:account.error?.code||null,request_id:response.headers.get('request-id')});
 }catch{return Response.json({...summary,error:'Stripe connection could not be verified.'},{status:502});}
});
