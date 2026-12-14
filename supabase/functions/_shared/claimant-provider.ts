// A provider is called at most once per reserved job. Any uncertain result needs review.
export async function deliverUpdate(channel: string, to: string, body: string, get: (k: string)=>string, request: typeof fetch = fetch) {
  const signal = AbortSignal.timeout(15000);
  if (channel === 'email') {
    const brevo = !!get('BREVO_API_KEY');
    const response = await request(brevo ? 'https://api.brevo.com/v3/smtp/email' : 'https://api.sendgrid.com/v3/mail/send', {
      method:'POST', signal, headers: brevo ? {'api-key':get('BREVO_API_KEY'),'Content-Type':'application/json'} : {Authorization:'Bearer '+get('SENDGRID_API_KEY'),'Content-Type':'application/json'},
      body:JSON.stringify(brevo ? {sender:{email:get('BREVO_FROM_EMAIL'),name:'SQPR EquitySurplusPro case updates'},to:[{email:to}],subject:'Your case status update',textContent:body} : {from:{email:get('SENDGRID_FROM_EMAIL'),name:'SQPR EquitySurplusPro case updates'},personalizations:[{to:[{email:to}]}],subject:'Your case status update',content:[{type:'text/plain',value:body}]})
    });
    if(!response.ok)return {status:response.status>=500?'unknown':'failed',detail:'Provider returned email status '+response.status+'. No automatic retry.'};
    const data=brevo?await response.json().catch(()=>({})):{};
    return {status:'accepted',provider_id:brevo?data.messageId||'':response.headers.get('x-message-id')||''};
  }
  const sid=get('TWILIO_ACCOUNT_SID');
  const response=await request(`https://api.twilio.com/2010-04-01/Accounts/${sid}/Messages.json`,{method:'POST',signal,headers:{Authorization:'Basic '+btoa(sid+':'+get('TWILIO_AUTH_TOKEN')),'Content-Type':'application/x-www-form-urlencoded'},body:new URLSearchParams({To:'+1'+to,MessagingServiceSid:get('TWILIO_MESSAGING_SERVICE_SID'),Body:body})});
  const data=await response.json().catch(()=>({}));
  if(!response.ok)return {status:data.code===21610?'blocked':response.status>=500?'unknown':'failed',detail:data.code===21610?'Recipient opted out.':'Provider rejected text ('+response.status+').'};
  return {status:'accepted',provider_id:data.sid||''};
}
export const providerReady=(channel:string,get:(k:string)=>string)=>channel==='email'?!!((get('BREVO_API_KEY')&&get('BREVO_FROM_EMAIL'))||(get('SENDGRID_API_KEY')&&get('SENDGRID_FROM_EMAIL'))):!!(get('TWILIO_ACCOUNT_SID')&&get('TWILIO_AUTH_TOKEN')&&get('TWILIO_MESSAGING_SERVICE_SID'));
