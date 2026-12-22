import {caseKey} from './claimant-rules.mjs?v=51';
// Opt-in settings live on the server. Opening this panel never enables or sends updates.
document.addEventListener('rdp:deal-open',e=>{
 if(e.detail.kind!=='surplus')return;
 const row=surplus[e.detail.index];if(!row)return;
 const button=document.createElement('button');button.className='btn';button.textContent='Claimant updates';button.onclick=()=>open(row);document.querySelector('#v7Drawer .v7-drawer-actions').append(button);
});
function showLetters(d,row){
 if(!row.letters?.length)return;
 const box=document.createElement('section');box.className='v7-letters';box.innerHTML='<h3>Letters sent (Lob)</h3>';
 for(const l of row.letters){const p=document.createElement('p'),line=()=>new Date(l.at).toLocaleDateString()+' · '+l.to+' · '+(window.v7LetterLine?window.v7LetterLine(l):l.id);p.textContent=line();
  const b=document.createElement('button');b.type='button';b.className='btn ghost';b.textContent='Refresh tracking';
  b.onclick=async()=>{b.disabled=true;try{Object.assign(l,await window.v7LetterTrack(l.id));p.firstChild.textContent=line();}catch(e){p.firstChild.textContent=line()+' · '+e.message;}b.disabled=false;};
  p.append(' ',b);box.append(p);}
 d.querySelector('.v7-drawer-body').prepend(box);
}
async function open(row){
 document.getElementById('v7Drawer').close();
 const d=document.createElement('dialog');d.id='v7ClaimantUpdates';d.setAttribute('aria-label','Claimant updates');
 d.innerHTML='<header class="v7-drawer-head"><h2>Claimant updates</h2><button type="button">Close</button></header><div class="v7-drawer-body"><p>Optional email or text updates when you mark this case <b>Claim filed</b>, <b>Court approved</b> or <b>Paid</b>. Growth or higher.</p><p>Only future changes to the latest cloud-synced stage are sent. Offline changes wait for sync. Each milestone is sent at most once per channel. Send window: 9 AM–8 PM Eastern; checked about every five minutes.</p><p>These messages reflect your saved stage; they do not verify court approval, guarantee payment, or reveal recovery amounts.</p><section id="claimSettings"></section><form><label>Channel<select name="channel"><option value="email">Email</option><option value="sms">Text message</option></select></label><label>Recipient<input name="to" required maxlength="254" autocomplete="off"></label><label>Permission source / reference<input name="consent_source" required minlength="5" maxlength="1000" placeholder="Where and when the recipient agreed"></label><label><input name="consent" type="checkbox" required style="width:auto"> The recipient agreed to automated case-status updates on this channel.</label><p>Email includes a stop link. Texts include Reply STOP. Do not enroll anyone who has opted out.</p><button type="submit" class="btn">Enable future updates</button></form><button id="claimDisable" type="button">Stop this case’s updates</button><p role="status" id="claimStatus"></p><section id="claimHistory"></section></div>';
 document.body.append(d);d.querySelector('header button').onclick=()=>d.close();d.addEventListener('close',()=>d.remove());d.showModal();
 showLetters(d,row);
 const status=d.querySelector('#claimStatus'),form=d.querySelector('form'),key=caseKey(row);
 const request=async payload=>{if(!cloudSession)throw Error('Sign in to manage updates.');if(navigator.onLine===false)throw Error('Reconnect to manage updates. No enrollment changes were sent.');await cloudRefresh();return cloudRequest('/functions/v1/claimant-updates',{method:'POST',body:JSON.stringify({...payload,case_key:key})});};
 function show(data){
  const settings=d.querySelector('#claimSettings');settings.replaceChildren();
  for(const s of data.settings){const p=document.createElement('p');p.textContent=(s.enabled?'Enabled':'Stopped')+' · '+s.channel+' · '+s.contact;settings.append(p);}
  if(!data.settings.length)settings.textContent='No updates enabled for this case.';
  const configured=document.createElement('p');configured.textContent='Sender configured: email '+(data.configured.email?'yes':'no')+', text '+(data.configured.sms?'yes':'no')+'. Configuration does not confirm delivery.';settings.append(configured);
  const history=d.querySelector('#claimHistory');history.replaceChildren();
  for(const job of data.jobs){const p=document.createElement('p');p.textContent=job.stage+' · '+(job.channel||'')+' · '+job.status+(job.detail?' · '+job.detail:'');history.append(p);}
  if(!data.jobs.length)history.textContent='No messages queued or sent for this case.';
  const note=document.createElement('p');note.textContent='Accepted means the sender accepted the request; delivery has not been confirmed. Unknown or failed messages are not retried automatically.';history.append(note);
 }
 async function act(payload){form.querySelector('button').disabled=true;d.querySelector('#claimDisable').disabled=true;try{const data=await request(payload);show(data);status.textContent=payload.action==='enable'?'Future updates enabled. No historical milestone was sent.':payload.action==='disable'?'Future updates stopped. Messages already accepted cannot be recalled.':'';}catch(e){status.textContent=e.message;}finally{form.querySelector('button').disabled=false;d.querySelector('#claimDisable').disabled=false;}}
 form.onsubmit=e=>{e.preventDefault();if(syncedSnapshot===null||workspaceSnapshot(workspaceData())!==syncedSnapshot){status.textContent='Wait for Cloud synced before enabling updates so the case and current stage match.';return;}if(!confirm('Enable future automated updates to this recipient? No historical stages will be sent.'))return;act({action:'enable',channel:form.elements.channel.value,to:form.elements.to.value,consent_source:form.elements.consent_source.value,consent:form.elements.consent.checked});};
 d.querySelector('#claimDisable').onclick=()=>act({action:'disable'});await act({action:'status'});
}

// The stop link needs no app account. Nothing changes until the recipient presses Stop.
const stopMatch=location.hash.match(/^#stop-updates=([0-9a-f-]{36})$/i);
if(stopMatch){
 const token=stopMatch[1];history.replaceState(null,'',location.pathname+location.search);
 const d=document.createElement('dialog');d.id='v7ClaimantUpdates';d.dataset.publicDialog='true';d.setAttribute('aria-label','Stop case updates');
 d.innerHTML='<header class="v7-drawer-head"><h2>Stop case updates</h2><button type="button">Close</button></header><div class="v7-drawer-body"><p>Stop future automated case updates to this recipient. Messages already accepted by a sender cannot be recalled.</p><button type="button" id="stopClaimUpdates" class="btn">Stop updates</button><p role="status"></p></div>';
 document.body.append(d);d.querySelector('header button').onclick=()=>d.close();d.addEventListener('close',()=>d.remove());d.showModal();
 d.querySelector('#stopClaimUpdates').onclick=async e=>{e.target.disabled=true;try{
  const response=await fetch(CLOUD_URL+'/functions/v1/claimant-updates?unsubscribe='+encodeURIComponent(token),{method:'POST',headers:{apikey:CLOUD_KEY,'Content-Type':'application/json'},body:'{}',signal:AbortSignal.timeout(15000)});
  if(!response.ok)throw Error('Could not confirm the stop request. Reconnect and try again.');
  d.querySelector('[role=status]').textContent='Future case updates have been stopped.';
 }catch(error){d.querySelector('[role=status]').textContent=error.message;e.target.disabled=false;}};
}
