// Private-vault reads only. No upload, deletion, public bucket or third-party conversion.
export const normalCase=value=>String(value||'').trim().toUpperCase();
export function matchingAgreements(rows,caseNo,userId){
 if(!normalCase(caseNo)||!userId)return [];
 return rows.filter(r=>r.owner_id===userId&&r.status==='signed'&&r.document_kind==='surplusAgreement'&&normalCase(r.case_key)===normalCase(caseNo));
}
export function checkVaultUpload(item,requestId,userId){
 if(!item||item.owner_id!==userId||item.request_id!==requestId||!['photo_id','w9'].includes(item.kind))throw Error('This file does not belong to the selected private request.');
 if(!['application/pdf','image/jpeg','image/png'].includes(item.content_type))throw Error('This saved file needs a PDF, JPG or PNG replacement. HEIC and WEBP are not supported by the packet compiler.');
 if(!Number.isInteger(item.size_bytes)||item.size_bytes<=0||item.size_bytes>10*1024*1024)throw Error('Saved file must be nonempty and 10 MB or smaller.');
 const parts=String(item.path||'').split('/');
 if(parts.length!==3||parts[0]!==userId||parts[1]!==requestId||! /^(photo_id|w9)-[0-9]+\.(pdf|jpg|png)$/i.test(parts[2])||!parts[2].startsWith(item.kind+'-'))throw Error('Invalid private file path. No download was made.');
 const ext=item.content_type==='application/pdf'?'pdf':item.content_type==='image/png'?'png':'jpg';
 if(!parts[2].endsWith('.'+ext))throw Error('Saved file type and path disagree.');
 return item.path;
}
export function privateDownloadUrl(raw,base,path){
 const origin=new URL(base).origin;
 const url=new URL(String(raw).startsWith('/object/')?'/storage/v1'+raw:raw,origin);
 if(url.origin!==origin||url.protocol!=='https:'||url.pathname!=='/storage/v1/object/sign/case-vault/'+path.split('/').map(encodeURIComponent).join('/')||!url.searchParams.get('token'))throw Error('The private download address is invalid.');
 return url.href;
}
export async function downloadVaultUpload(item,requestId,userId,{request,base,fetcher=fetch}){
 const path=checkVaultUpload(item,requestId,userId);
 const data=await request('/storage/v1/object/sign/case-vault/'+path.split('/').map(encodeURIComponent).join('/'),{method:'POST',body:JSON.stringify({expiresIn:60})});
 const url=privateDownloadUrl(data?.signedURL,base,path);
 const response=await fetcher(url,{cache:'no-store',credentials:'omit',referrerPolicy:'no-referrer',signal:AbortSignal.timeout(15000)});
 if(!response.ok)throw Error('The saved file could not be retrieved. Sign in again or select a local copy.');
 const bytes=await response.arrayBuffer();
 if(!bytes.byteLength||bytes.byteLength>10*1024*1024||bytes.byteLength!==item.size_bytes)throw Error('Saved file size did not match its record. No source was replaced.');
 const file=new File([bytes],path.split('/').at(-1),{type:item.content_type});
 return file;
}
export function addVaultPicker(body,{caseNo,request,getUser,base,onReset,onFiles,onBusy}){
 const section=document.createElement('section');section.className='v7-live';
 section.innerHTML='<h3>Use saved identity documents</h3><p>Load signed recovery requests with this case number, then select the matching claimant’s photo ID and W-9. Case numbers can repeat between counties: verify the county and claimant yourself. Nothing is selected or downloaded automatically.</p><button type="button" id="packetVaultLoad">Load saved requests</button><label>Signed recovery request<select id="packetVaultRequest"><option value="">Choose a request</option></select></label><label>Saved photo ID<select id="packetVaultPhoto"><option value="">Use local photo ID below</option></select></label><label>Saved W-9<select id="packetVaultW9"><option value="">Use local W-9 below</option></select></label><button type="button" id="packetVaultUse" disabled>Use selected saved ID / W-9</button><button type="button" id="packetVaultOpen" disabled>Open signed agreement copy</button><p>The signed agreement is an electronic HTML record. Open it and use Print → Save as PDF, then choose that PDF below. This does not automatically convert or change the original agreement.</p><p role="status" id="packetVaultStatus"></p>';
 body.insertBefore(section,body.querySelector('input[type=file]')?.closest('label')||null);
 const status=section.querySelector('#packetVaultStatus'),pick=section.querySelector('#packetVaultRequest'),photo=section.querySelector('#packetVaultPhoto'),w9=section.querySelector('#packetVaultW9'),use=section.querySelector('#packetVaultUse'),open=section.querySelector('#packetVaultOpen');let requests=[],uploads=[],generation=0,loading=false;
 const reset=()=>{onReset();uploads=[];photo.replaceChildren(new Option('Use local photo ID below',''));w9.replaceChildren(new Option('Use local W-9 below',''));use.disabled=true;open.disabled=true;};
 photo.onchange=w9.onchange=()=>onReset();
 const queryUser=()=>{const uid=getUser();if(!uid)throw Error('Sign in before reading saved documents.');return uid;};
 const sameUser=uid=>{if(getUser()!==uid)throw Error('The signed-in account changed. Reopen the packet before using saved documents.');};
 section.querySelector('#packetVaultLoad').onclick=async e=>{if(loading)return;loading=true;e.target.disabled=true;const token=++generation;reset();pick.replaceChildren(new Option('Choose a request',''));status.textContent='Loading saved request names…';try{const uid=queryUser();const rows=await request('/rest/v1/signature_requests?select=id,owner_id,title,signer_name,case_key,status,document_kind,jurisdiction,signed_at&owner_id=eq.'+encodeURIComponent(uid)+'&case_key=eq.'+encodeURIComponent(normalCase(caseNo))+'&status=eq.signed&document_kind=eq.surplusAgreement&order=created_at.desc&limit=100');sameUser(uid);if(token!==generation||!body.isConnected)return;requests=matchingAgreements(rows,caseNo,uid);for(const row of requests)pick.append(new Option((row.title||'Recovery agreement')+' · '+row.signer_name+' · '+row.jurisdiction+' · '+new Date(row.signed_at).toLocaleString('en-US',{timeZone:'America/New_York',hour12:true})+' Eastern',row.id));status.textContent=requests.length?requests.length+' signed request(s) match the case number. Select and verify the correct claimant and county.':'No matching signed recovery request is saved. Use the local files below. No record was changed.';}catch(error){status.textContent=error.message;}finally{loading=false;e.target.disabled=false;}};
 pick.onchange=async()=>{if(loading)return;const token=++generation;reset();const selected=requests.find(r=>r.id===pick.value);if(!selected)return;loading=true;pick.disabled=true;status.textContent='Loading private file names…';try{const uid=queryUser();const rows=await request('/rest/v1/signature_uploads?select=id,request_id,owner_id,kind,path,content_type,size_bytes,created_at&owner_id=eq.'+encodeURIComponent(uid)+'&request_id=eq.'+encodeURIComponent(selected.id)+'&order=created_at.desc&limit=100');sameUser(uid);if(token!==generation||!body.isConnected)return;uploads=rows;for(const item of rows){let error='';try{checkVaultUpload(item,selected.id,uid);}catch(e){error=e.message;}const label=(item.kind==='photo_id'?'Photo ID':'W-9')+' · '+new Date(item.created_at).toLocaleString('en-US',{timeZone:'America/New_York',hour12:true})+' Eastern'+(error?' — needs local replacement':'');if(!['photo_id','w9'].includes(item.kind))continue;const option=new Option(label,String(item.id));option.disabled=!!error;(item.kind==='photo_id'?photo:w9).append(option);}use.disabled=false;open.disabled=false;status.textContent=rows.length?'Choose each saved file explicitly. Unsupported files need a supported local replacement.':'No ID or W-9 is saved for this request. Choose local files below.';}catch(error){status.textContent=error.message;}finally{loading=false;pick.disabled=false;}};
 open.onclick=()=>{const selected=requests.find(r=>r.id===pick.value);if(selected)ddOpenSigned(selected.id).catch(error=>{status.textContent=error.message;});};
 use.onclick=async()=>{if(loading)return;const selected=requests.find(r=>r.id===pick.value),items=[photo,w9].map(el=>uploads.find(item=>String(item.id)===el.value));if(!selected||!items.some(Boolean)){status.textContent='Choose at least one supported saved ID or W-9, or use local files below.';return;}loading=true;use.disabled=true;pick.disabled=true;onBusy(true);status.textContent='Retrieving selected files securely…';try{const uid=queryUser();const fresh=await request('/rest/v1/signature_requests?select=id,owner_id,case_key,status,document_kind&owner_id=eq.'+encodeURIComponent(uid)+'&id=eq.'+encodeURIComponent(selected.id));if(!matchingAgreements(fresh,caseNo,uid).length)throw Error('This agreement is no longer an eligible signed request. Use a verified local copy.');const files=[];for(let i=0;i<items.length;i++)if(items[i])files.push({slot:i+1,file:await downloadVaultUpload(items[i],selected.id,uid,{request,base})});sameUser(uid);if(!body.isConnected)return;onFiles(files);status.textContent='Selected identity documents are ready in this packet only. Originals remain in the private vault; nothing was uploaded or replaced.';}catch(error){status.textContent=error.message;}finally{loading=false;use.disabled=false;pick.disabled=false;onBusy(false);}};
}
