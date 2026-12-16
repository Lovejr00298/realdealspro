// Server-owned immutable launch/retail catalog. Existing Stripe subscriptions are not modified.
export type Plan = {name:string;cents:number;interval:'month'|'year';setup:number};
export function plans(rate:'founder'|'retail'='founder'):Record<string,Plan>{
 const result:Record<string,Plan>={};
 for(const [key,name,launch,retail,setup] of [
 ['starter','Starter Pro',29700,50000,24900],
 ['growth','Growth / Concierge Pro',49700,75000,39900],
 ['agency','Agency White-Label',99700,149700,99900]
 ] as const){
  const cents=rate==='founder'?launch:retail;
  for(const interval of ['month','year'] as const)result[key+'_'+(interval==='month'?'monthly':'yearly')]={name:'SQPR EquitySurplusPro™ '+name+' ('+rate+' · '+interval+') — SQPR FIELD SOLUTIONS LLC',cents:cents*(interval==='year'?10:1),interval,setup:interval==='month'?setup:0};
 }
 return result;
}
