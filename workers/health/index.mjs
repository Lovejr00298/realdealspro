// Read-only reachability monitor. A successful probe does not guarantee free-plan uptime.
export async function probe(env,request=fetch){
 if(!env.SUPABASE_URL||!env.SUPABASE_PUBLIC_KEY)return {ok:false,status:'not_configured',checkedAt:new Date().toISOString()};
 try{const url=new URL(env.SUPABASE_URL);if(url.protocol!=='https:'||!url.hostname.endsWith('.supabase.co'))throw Error('Invalid backend origin');
 const result=await request(url.origin+'/rest/v1/workspaces?select=user_id&limit=0',{method:'HEAD',headers:{apikey:env.SUPABASE_PUBLIC_KEY,Authorization:'Bearer '+env.SUPABASE_PUBLIC_KEY},signal:AbortSignal.timeout(10000)});
 return {ok:result.ok,status:result.status,checkedAt:new Date().toISOString()};
 }catch{return {ok:false,status:'unreachable',checkedAt:new Date().toISOString()};}
}
export default {async scheduled(event,env,ctx){ctx.waitUntil(probe(env).then(result=>console.log(JSON.stringify(result))));},async fetch(){return new Response('RealDealsPro read-only backend monitor. See scheduled health logs.',{headers:{'content-type':'text/plain'}});}};
