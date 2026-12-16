// Show the offer that will be sent to Stripe; if availability is unknown, do not guess.
(function(){
 const endpoint='https://jfmedjpcvbwmkytdjbmm.supabase.co/rest/v1/rpc/v7_founder_availability';
 const banner=document.getElementById('launchAvailability');if(!banner)return;
 const apiKey='sb_publishable_2wx2AEIzFiUwFvPkwV9x8A_rtbUxftX';
 async function refresh(){
  try{
   const r=await fetch(endpoint,{method:'POST',headers:{apikey:apiKey,'Content-Type':'application/json'},body:'{}'});if(!r.ok)throw Error();const a=await r.json();
   if(!Number.isInteger(a.paid)||!Number.isInteger(a.remaining)||a.cap!==15)throw Error();
   const rate=a.paid>=a.cap?'retail':a.remaining>0?'founder':null;window.rdpLaunchRate=rate;
   banner.textContent=rate==='retail'?'Founder launch closed. Retail prices now apply.':rate==='founder'?a.remaining+' of '+a.cap+' founder spots available (temporary checkout holds excluded).':'All remaining spots temporarily reserved. Check back after checkout expiration.';
   for(const x of document.querySelectorAll('[data-launch-price]')){
    x.textContent='$'+(rate==='retail'?x.dataset.retailPrice:x.dataset.launchPrice);
    const card=x.closest('.tier,.plan');
    const reference=card?.querySelector('[data-retail-reference]');if(reference){reference.hidden=rate==='retail';reference.style.display=rate==='retail'?'none':'block';}
    const badge=card?.querySelector('.founder');if(badge)badge.textContent=rate==='retail'?'Retail subscription':rate==='founder'?a.remaining+' of '+a.cap+' founder spots available':'Founder spots temporarily reserved';
   }
   for(const x of document.querySelectorAll('[data-launch-annual]'))x.textContent='$'+(rate==='retail'?x.dataset.retailAnnual:x.dataset.launchAnnual);
   for(const b of document.querySelectorAll('#tierGrid button[onclick*="orBilling"]'))b.disabled=!rate;
   for(const o of document.querySelectorAll('#signupPlan option[data-retail-label]')){if(!o.dataset.launchLabel)o.dataset.launchLabel=o.textContent;o.textContent=rate==='retail'?o.dataset.retailLabel:o.dataset.launchLabel;}
  }catch{window.rdpLaunchRate=null;banner.textContent='Live pricing unavailable. Refresh before starting paid checkout.';for(const b of document.querySelectorAll('#tierGrid button[onclick*="orBilling"]'))b.disabled=true;}
 }
 refresh();document.getElementById('billingBox')?.addEventListener('toggle',()=>{if(document.getElementById('billingBox').open)refresh()});
})();
