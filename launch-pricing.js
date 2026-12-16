// Show the offer that will be sent to Stripe; if availability is unknown, do not guess.
(function(){
 const endpoint='https://jfmedjpcvbwmkytdjbmm.supabase.co/rest/v1/rpc/v7_founder_availability';
 const banner=document.getElementById('launchAvailability');if(!banner)return;
 const apiKey='sb_publishable_2wx2AEIzFiUwFvPkwV9x8A_rtbUxftX';
 async function refresh(){
  try{
   const r=await fetch(endpoint,{method:'POST',headers:{apikey:apiKey,'Content-Type':'application/json'},body:'{}'});if(!r.ok)throw Error();const a=await r.json();
   if(!Number.isInteger(a.paid)||!Number.isInteger(a.remaining))throw Error();
   const rate=a.paid>=a.cap?'retail':a.remaining>0?'founder':null;window.rdpLaunchRate=rate;
   banner.textContent=rate==='retail'?'Founder launch closed. Retail prices now apply.':rate==='founder'?a.remaining+' of '+a.cap+' founder spots available (temporary checkout holds excluded).':'All remaining spots temporarily reserved. Check back after checkout expiration.';
   for(const x of document.querySelectorAll('[data-launch-price]')){
    x.textContent='$'+(rate==='retail'?x.dataset.retailPrice:x.dataset.launchPrice);
    const card=x.closest('.tier,.plan');const p=card?.querySelector('p');
    if(p){if(!p.dataset.launchHtml)p.dataset.launchHtml=p.innerHTML;p.innerHTML=rate==='retail'?p.dataset.launchHtml.replace(/\$(2,970|4,970|9,970)/g,(_,n)=>({'2,970':'$5,000','4,970':'$7,500','9,970':'$10,000'})[n]):p.dataset.launchHtml;}
    const badge=card?.querySelector('.founder');if(badge)badge.textContent=rate==='retail'?'Retail subscription':a.remaining+' of '+a.cap+' founder spots available';
   }
   for(const b of document.querySelectorAll('#tierGrid button[onclick*="orBilling"]'))b.disabled=!rate;
   const opts=document.querySelectorAll('#signupPlan option');for(const o of opts){if(!o.dataset.launchLabel)o.dataset.launchLabel=o.textContent;if(rate==='retail')o.textContent=o.dataset.launchLabel.replace(/\$(297|497|997|2,970|4,970|9,970)/g,(_,n)=>({'297':'$500','497':'$750','997':'$1,000','2,970':'$5,000','4,970':'$7,500','9,970':'$10,000'})[n]);else o.textContent=o.dataset.launchLabel;}
  }catch{window.rdpLaunchRate=null;banner.textContent='Live pricing unavailable. Refresh before starting paid checkout.';for(const b of document.querySelectorAll('#tierGrid button[onclick*="orBilling"]'))b.disabled=true;}
 }
 refresh();document.getElementById('billingBox')?.addEventListener('toggle',()=>{if(document.getElementById('billingBox').open)refresh()});
})();
