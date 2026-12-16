// Private queue: settings and stage transitions live in Supabase, not browser storage.
// Draft handoffs use the user's mail composer; no message, call or SMS is sent by the scheduler.
(()=>{
 const section=document.createElement('section');section.className='v7-live';section.id='dailyConcierge';
 section.innerHTML='<h3>Today’s Top Deals — Ready for Review</h3><p class="small">Growth / Concierge Pro & Agency · up to 3 surplus and 3 distressed deals per day. No automatic outreach. You select your own attorney, title company, notary and buyer; review estimated results independently.</p><details class="concierge-help"><summary><b>How to work a Concierge deal</b></summary><ol><li>Open Deal Details &amp; Strategy, confirm the official source, amount, identity and relevant deadlines.</li><li>Step 1 opens your email app with a review draft. Send it there yourself and wait for the attorney or title company to respond.</li><li>Only after professional approval, use Step 2 to prepare the client or seller agreement. Check the document and explicitly share the signing link from Documents.</li></ol><p class="small">Grey buttons are unavailable until the preceding step is complete. Practice examples never contact anyone or use lookup credits.</p></details><button type="button" class="btn ghost" id="conciergePractice">Try steps 1 &amp; 2 safely (practice)</button><button type="button" class="btn orange" id="conciergeRun">Run Daily Concierge Now</button> <button type="button" class="btn ghost" id="conciergeConfigure">Automation settings</button><p id="conciergeStatus" role="status" class="small"></p><div id="conciergeCards"></div>';
 document.getElementById('startTop').after(section);
 const box=document.createElement('details');box.id='conciergeSettings';
 box.innerHTML='<summary><b>Automation &amp; Daily Concierge</b></summary><p class="small">Off by default. When enabled, the server prepares drafts daily using synchronized saved records and eligible county feeds. Each selected record may use one BatchData credit; no paid provider calls without official parcel address verification or for cached matches. Existing monthly allowances apply.</p><form id="conciergeForm"><label><input type="checkbox" name="surplus_on"> Surplus Funds Auto-Prep Queue</label><label>Maximum cases/day <input type="number" name="surplus_cap" min="1" max="3" value="3" required></label><label>Minimum net estimated surplus ($) <input type="number" name="minimum_net" min="10000" max="100000000" step="1" value="10000" required></label><label><input type="checkbox" name="distressed_on"> Distressed Off-Market Property Auto-Prep Queue</label><label>Maximum properties/day <input type="number" name="distressed_cap" min="1" max="3" value="3" required></label><label>Minimum opportunity score <input type="number" name="minimum_score" min="70" max="100" value="70" required></label><button type="submit" class="btn">Save automation settings</button><p role="status" id="conciergeSetStatus" class="small"></p></form>';
 document.getElementById('alertBox').after(box);
 const practiceDialog=document.createElement('dialog');practiceDialog.id='conciergePracticeDialog';practiceDialog.setAttribute('aria-labelledby','conciergePracticeTitle');document.body.append(practiceDialog);
 const status=document.getElementById('conciergeStatus'), cards=document.getElementById('conciergeCards'),form=document.getElementById('conciergeForm'), setStatus=document.getElementById('conciergeSetStatus');
 const esc=escapeHtml, money=v=>v===null||v===undefined?'Needs verification':fmt(v), endpoint='/functions/v1/daily-concierge';
 const key=(r,k)=>k==='surplus'?'S|'+String(r.c||'').trim().toUpperCase().replace(/\s+/g,' ')+'|'+String(r.caseNo||'').trim().toUpperCase().replace(/\s+/g,' '):'P|'+String(r.a||'').trim().toUpperCase().replace(/\s+/g,' ');
 const str=v=>String(v??'').trim(), norm=v=>str(v).toUpperCase().replace(/\s+/g,' ');
const sampleCases=new Set(['2025-CA-004812','2025-CA-004933','2025-CA-005101','2025-CA-005220','2025-CA-006102','2025-CA-006340']);
const sampleAddresses=new Set(['1420 E Main St, Lakeland','815 N Florida Ave, Lakeland','2308 S Bartow Rd, Bartow','512 W Stanford St, Bartow','1907 1st St, Winter Haven','3310 Ave G NW, Winter Haven','710 E Hinson Ave, Haines City','905 N 10th St, Haines City','1204 W Church St, Orlando','88 W Bay St, Tampa'].map(norm));
const isPractice=r=>!!(isSample(r)||r.test||r.sample||r.demo||sampleCases.has(norm(r.caseNo))||sampleAddresses.has(norm(r.a))||/^(test|sample|demo)\b/i.test(str(r.notes))||/^Former Owner - /i.test(str(r.owner)));
 let rows=[],owner=null,busy=false;
 const call=async payload=>{if(!requireWorkspace())throw Error('Sign in first.');await cloudRefresh();return cloudRequest(endpoint,{method:'POST',signal:AbortSignal.timeout(120000),body:JSON.stringify(payload)});};
 const session=()=>cloudSession?.user?.id;
 function reset(){if(practiceDialog.open)practiceDialog.close();rows=[];cards.replaceChildren();owner=null;}
 async function load(){
  if(!session()||!workspaceAuthorized()){reset();return;}
  const uid=session();try{
   const data=await cloudRequest('/rest/v1/concierge_queue?select=*&stage=neq.archived&order=day.desc,created_at.asc&limit=60');
   if(session()!==uid||!workspaceAuthorized())return;
   rows=Array.isArray(data)?data:[];owner=uid;draw();
  }catch(e){if(session()===uid)status.textContent='Concierge unavailable: '+e.message;}
 }
 async function getSettings(){
  if(!requireWorkspace())return;
  try{const [s]=await cloudRequest('/rest/v1/concierge_settings?select=*');if(s)for(const k of ['surplus_on','distressed_on','surplus_cap','distressed_cap','minimum_net','minimum_score'])if(k.endsWith('_on'))form.elements[k].checked=s[k];else form.elements[k].value=s[k];}
  catch(e){setStatus.textContent=e.message;}
 }
 form.onsubmit=async e=>{
  e.preventDefault();if(!requireWorkspace()||!form.reportValidity())return;
  const uid=session(),s={user_id:uid};for(const k of ['surplus_on','distressed_on','surplus_cap','distressed_cap','minimum_net','minimum_score'])s[k]=k.endsWith('_on')?form.elements[k].checked:Number(form.elements[k].value);
  try{await cloudRequest('/rest/v1/concierge_settings?on_conflict=user_id',{method:'POST',headers:{Prefer:'resolution=merge-duplicates'},body:JSON.stringify(s)});setStatus.textContent='Saved. No message will be sent automatically.';}catch(e){setStatus.textContent=e.message;}
 };
 box.addEventListener('toggle',()=>{if(box.open)getSettings()});
 document.getElementById('conciergeConfigure').onclick=()=>{if(requireWorkspace()){go('settings');box.open=true;box.scrollIntoView({block:'start'});}};
 document.getElementById('conciergeRun').onclick=async e=>{
  if(!requireWorkspace()||busy)return;busy=true;e.target.disabled=true;status.textContent='Preparing candidates from the synchronized workspace…';
  try{if(typeof queueCloudSync==='function'&&cloudVersion!==null&&!syncPaused)await syncWorkspace();const r=await call({action:'run'});if(r.error)throw Error(r.error);status.textContent=r.disabled?'Enable a queue in Automation settings first.':r.added+' draft(s) prepared. No external outreach sent.';await load();}
  catch(err){status.textContent=err.message+' Refresh the queue before retrying.';}finally{busy=false;e.target.disabled=false;}
 };
 function packetText(q){
  const p=q.packet,r=p.row,n=p.net,w=p.worksheet;
  return [isPractice(r)?'PRACTICE RECORD — DO NOT CONTACT':'',p.title,'DRAFT — NOT FOR SIGNATURE UNTIL ATTORNEY/TITLE APPROVES','Research only. Select your own independent professionals and buyers. Verify eligibility, fees, authority and documents; no recovery or closing is guaranteed.',r.a,r.c,r.caseNo?'Case '+r.caseNo:'',r.source?'Reported source: '+r.source:'Official source to verify',p.verifiedProperty?'Official parcel situs: '+[p.verifiedProperty.street,p.verifiedProperty.city,p.verifiedProperty.state,p.verifiedProperty.zip].join(', ')+' | '+p.verifiedProperty.source:'Official situs not verified; confirm before contact.',
   n?'Gross '+money(n.gross)+' − open liens '+money(n.liens?.total)+' = net estimate '+money(n.net):'',...(n?.liens?.items??[]).map(i=>i.creditor+': '+money(i.amount)+' ('+i.basis+')'),
   p.approach?.title,p.approach?.reason,p.approach?.cap,p.approach?.disclosure,
   w?'ARV '+money(w.arv)+'; repairs '+money(w.repairs)+'; fee '+money(w.fee)+'; MAO '+money(w.maxOffer)+'. '+w.basis:'',
   q.kind==='surplus'?'Draft agreement: claimant authority, original sale and lien records, consideration/fee, owner net, required disclosures, filing instructions, signatures (pending verified entries).':'Draft purchase and sale / assignment: seller and buyer, verified property, agreed price, escrow deposit, inspection period, title/closing date and assignment disclosures (pending verified entries).',
   p.disclosure,'Contact matches and relatives are unverified. Confirm identity and authority before any contact. No sensitive evidence included in this draft.',
   ...(p.outreach??[]).map(x=>'Day '+x.day+' draft: '+x.text)].filter(Boolean).join('\n');
 }

 // A self-contained simulation. No cloud request, materialize(), provider lookup, mail client or signing action.
 function openPractice(q=null){
  if(!requireWorkspace())return;
  if(q&&(!isPractice(q.packet.row)||(q.user_id&&q.user_id!==session())))return;
  if(practiceDialog.open)practiceDialog.close();
  practiceDialog.innerHTML='<header class="concierge-practice-head"><h2 id="conciergePracticeTitle">Practice deal details &amp; strategy</h2><button type="button" class="btn ghost" id="conciergePracticeClose">Close</button></header><p class="concierge-practice-note"><b>Training only.</b> Nothing is sent or saved; no contacts, signing links or lookup credits are used.</p><h3 id="conciergePracticeDeal">Review the research draft</h3><pre id="conciergePracticePacket"></pre><h3>Try the two steps</h3><p id="conciergePracticeProgress" class="concierge-practice-note" role="status" aria-live="polite"></p><div class="concierge-controls"><button type="button" class="btn" id="conciergePracticeStep1">1. Simulate attorney / title review request</button><button type="button" class="btn" id="conciergePracticeStep2">2. Simulate approval &amp; agreement preparation</button><button type="button" class="btn ghost" id="conciergePracticeReset">Start practice again</button></div>';
  const el=id=>practiceDialog.querySelector('#'+id);
  el('conciergePracticeDeal').textContent=q?'Practice record: '+String(q.packet.row.a||q.packet.row.caseNo||'Sample case'):'Synthetic training example';
  el('conciergePracticePacket').textContent=q?packetText(q):'PRACTICE EXAMPLE ONLY — NOT A REAL CASE\nEstimated reported surplus: $20,000 (illustrative)\nStrategy: check the clerk record, claimant eligibility, deadline and liens.\nPrepare the research draft for attorney/title review; after approval, verify final agreement terms before sharing a signing link. No actual email or agreement is generated in this exercise.';
  let stage=0;
  const step1=el('conciergePracticeStep1'),step2=el('conciergePracticeStep2'),progress=el('conciergePracticeProgress');
  function show(){step1.disabled=stage!==0;step2.disabled=stage!==1;progress.textContent=stage===0?'Step 1 of 2: simulate requesting professional review. Step 2 is locked until Step 1 is done.':stage===1?'Step 1 passed: review request simulated. In a real deal you must send the email yourself and receive professional approval before continuing. Step 2 is ready for practice.':'Practice passed: steps 1 and 2 completed. In a real deal, the next screen is Documents, where you check final terms before explicitly sharing a signing link. Nothing was sent or saved.';}
  step1.onclick=()=>{if(stage===0){stage=1;show();}};
  step2.onclick=()=>{if(stage===1){stage=2;show();}};
  el('conciergePracticeReset').onclick=()=>{stage=0;show();};
  el('conciergePracticeClose').onclick=()=>practiceDialog.close();
  show();practiceDialog.showModal();
 }
 document.getElementById('conciergePractice').onclick=()=>openPractice();

 async function draftPdf(q){
  const lib=window.PDFLib;if(!lib?.PDFDocument)throw Error('PDF builder unavailable; refresh and retry.');
  const pdf=await lib.PDFDocument.create(),font=await pdf.embedFont(lib.StandardFonts.Helvetica),bold=await pdf.embedFont(lib.StandardFonts.HelveticaBold),ink=lib.rgb(.06,.13,.23),muted=lib.rgb(.35,.38,.43);
  const supported=new Set(font.getCharacterSet()),safe=t=>[...String(t)].map(c=>supported.has(c.codePointAt(0))?c:'?').join('');
  let page,y;function next(){page=pdf.addPage([612,792]);page.drawRectangle({x:0,y:730,width:612,height:62,color:ink});page.drawText('SQPR EquitySurplusPro',{x:42,y:753,size:19,font:bold,color:lib.rgb(1,1,1)});y=704;}
  next();for(const raw of ('RESEARCH DRAFT - NOT VERIFIED OR FOR SIGNATURE\n'+packetText(q)).split('\n')){
   let line='';const flush=()=>{if(!line)return;if(y<60)next();page.drawText(line,{x:42,y,size:11,font,color:ink});y-=16;line='';};
   for(const word of safe(raw).split(/\s+/)){for(let i=0;i<word.length;){let part=word.slice(i);while(font.widthOfTextAtSize(part,11)>528)part=part.slice(0,-1);const candidate=line?line+' '+part:part;if(font.widthOfTextAtSize(candidate,11)>528)flush();line=line?line+' '+part:part;i+=part.length;if(i<word.length)flush();}}flush();y-=7;
  }
  const pages=pdf.getPages();pages.forEach((p,i)=>p.drawText('Confidential research draft | Page '+(i+1)+' of '+pages.length,{x:42,y:28,size:9,font,color:muted}));pdf.setTitle('SQPR EquitySurplusPro - Research draft');return pdf.save();
 }
 function materialize(q){
  if(isPractice(q.packet.row))throw Error('Practice record: archive only.');
  const p=q.packet, kind=q.kind==='surplus'?'surplus':'lead',list=kind==='surplus'?surplus:leads;
  let i=list.findIndex(r=>key(r,q.kind)===q.deal_key);
  if(i<0){const r=p.row;let base=kind==='surplus'?{a:String(r.a),c:String(r.c),caseNo:String(r.caseNo),owner:String(r.owner||'Unknown'),sale:Number(r.sale),debt:Number(r.debt),saleType:r.saleType,source:r.source,claim_status:r.claim_status||'unverified',claimStage:'Researching',rule:'review',confirmed:false}:{...r};
   if(p.contacts)base.contactDetails=JSON.stringify(p.contacts);for(const k of Object.keys(base))if(base[k]===undefined)delete base[k];list.unshift(base);i=0;save();render();}
  if(p.contacts&&!list[i].contactDetails){list[i].contactDetails=JSON.stringify(p.contacts);save();}return {kind,i};
 }
 function openDoc(q){
  const {kind,i}=materialize(q);v7OpenDeal(kind,i);
  const d=document.getElementById('v7Drawer');const gen=[...d.querySelectorAll('button')].find(b=>b.textContent==='Generate / e-sign');if(gen){gen.click();if(kind==='lead'&&q.packet.worksheet?.maxOffer!==null){const f=document.querySelector('#ddDocFields [name=price]');if(f)f.value=q.packet.worksheet.maxOffer;}}
 }

 function controls(q){
  const div=document.createElement('div');div.className='concierge-controls';
  const practice=isPractice(q.packet.row);
  const instructions=document.createElement('p');instructions.className='concierge-action-help small';
  instructions.textContent=practice?'Steps 1 and 2 are disabled for this practice record. Open Deal Details for a read-only preview and safe simulation of both steps. You can still download a draft PDF or archive the card.':q.stage==='draft'?'Step 1: opens a draft in your email app; you must send it there. Step 2 stays locked until a review is requested. First verify the official source and case details.':q.stage==='review_requested'?'Review requested — email delivery is not verified. Wait for the attorney/title company to return their approval; then use Step 2.':q.stage==='approved'?'Review confirmed. Step 2 opens Documents to prepare the final agreement. Check all terms; explicitly share the signing link there when ready.':'Review the status and verify the case before taking action.';
  const msg=document.createElement('p');msg.className='concierge-action-status small';msg.setAttribute('role','status');msg.setAttribute('aria-live','polite');
  function button(t,fn,eligible=()=>true,reason=''){
   const b=document.createElement('button');b.type='button';b.className='btn';b.textContent=t;
   const refresh=()=>{b.disabled=!eligible();if(b.disabled&&reason)b.title=reason;else b.removeAttribute('title');};
   refresh();b.onclick=async()=>{
    if(!requireWorkspace()||(q.user_id&&session()!==q.user_id)||!eligible())return;
    b.disabled=true;msg.textContent='';try{await fn();}catch(e){msg.textContent=e.message||'Action could not be completed. Please retry.';}finally{refresh();}
   };return b;
  }
  const review=button('1. Send Draft Packet to Attorney / Title for Review',async()=>{
   const email=prompt('Attorney / title company email. This opens your email app; you must send the draft there yourself.','');if(!email){msg.textContent='Review request cancelled. Nothing was sent.';return;}
   if(!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim()))throw Error('Enter a valid review email.');
   msg.textContent='Preparing review request…';
   const data=await call({action:'review',id:q.id,recipient:email.trim()});q.stage=data.stage;
   // Deliberate user action: launch composer, never claim delivery.
   location.href='mailto:'+encodeURIComponent(email.trim())+'?subject='+encodeURIComponent('DRAFT for attorney/title review')+'&body='+encodeURIComponent(packetText(q));
   msg.textContent='Review requested. Send the draft from your email app; wait for returned approval. No delivery confirmation.';
   await load();
  },()=>q.stage==='draft'&&!practice,practice?'Practice only — no real review request':'Review already requested; see current status');
  const approve=button('2. Confirm Review & Prepare Client / Seller Agreement',async()=>{
   if(q.stage==='review_requested'){
    if(!confirm('Confirm the attorney/title company returned approval, the owner/seller and contact permission are verified, and the final terms will be checked before sending.')){msg.textContent='Approval cancelled. Nothing was sent.';return;}
    msg.textContent='Recording review confirmation…';
    const result=await call({action:'approve',id:q.id,reviewed:true});q.stage=result.stage;
   }
   await load();const drawer=document.getElementById('v7Drawer');if(drawer?.open)drawer.close();openDoc(q);
  },()=>!practice&&['review_requested','approved'].includes(q.stage),practice?'Practice only — no real agreement':'Request review first, then wait for professional approval');
  const inspect=button('Open Deal Details & Strategy →',async()=>{
   if(practice){openPractice(q);msg.textContent='Read-only practice preview opened.';return;}
   if(typeof v7OpenDeal!=='function')throw Error('Deal details are still loading. Refresh and retry.');
   const {kind,i}=materialize(q);v7OpenDeal(kind,i);
   if(!document.getElementById('v7Drawer')?.open)throw Error('Deal details could not open. Please refresh and retry.');
   msg.textContent='Deal details opened. Close the details to return to this card.';
  });
  const download=button('Download draft packet (PDF)',async()=>{
   msg.textContent='Preparing PDF…';const a=document.createElement('a');a.href=URL.createObjectURL(new Blob([await draftPdf(q)],{type:'application/pdf'}));a.download='SQPR-concierge-draft.pdf';a.click();setTimeout(()=>URL.revokeObjectURL(a.href),1000);msg.textContent='PDF download requested. Check your device’s downloads.';
  });
  const archive=button('Archive queue card',async()=>{
   if(!confirm('Archive this queue card? The saved case is not removed.')){msg.textContent='Archive cancelled.';return;}
   msg.textContent='Archiving queue card…';await call({action:'archive',id:q.id});await load();status.textContent='Queue card archived. Saved cases were not removed.';
  });
  div.append(instructions,review,approve,inspect,download,archive,msg);return div;
 }
 function draw(){
  if(owner!==session()){reset();return;}
  cards.replaceChildren();for(const kind of ['surplus','distressed']){
   const h=document.createElement('h4');h.textContent=kind==='surplus'?'Surplus Funds Auto-Prep':'Distressed Off-Market Auto-Prep';cards.append(h);
   const list=rows.filter(q=>q.kind===kind);if(!list.length){const p=document.createElement('p');p.className='small';p.textContent='No queued drafts. Enable this queue and run the concierge.';cards.append(p);}
   for(const q of list){const p=q.packet,r=p.row,card=document.createElement('article');card.className='card concierge-card';card.innerHTML='<b>'+esc(r.a||r.caseNo)+'</b><p class="small">'+esc(q.day)+' · '+esc(q.stage.replaceAll('_',' '))+' · '+esc(r.c)+'</p><p><b>'+esc(kind==='surplus'?money(p.net?.net)+' net estimate · '+p.approach?.badge:p.score+'/100 · MAO '+money(p.worksheet?.maxOffer))+'</b></p><p class="small">'+esc(p.enrichment)+' · '+(p.contacts?.people?.length??0)+' possible people/relations; identity unverified</p><details><summary>Draft packet, disclosures & outreach</summary><pre style="white-space:pre-wrap;overflow-wrap:anywhere">'+esc(packetText(q))+'</pre></details>';if(p.contacts&&!isPractice(r)){const details=document.createElement('details');details.innerHTML='<summary>Contact enrichment — verify identity before contact</summary><p class="small">'+esc((p.contacts.names??[]).join(', '))+'</p><p class="small">'+esc((p.contacts.people??[]).map(x=>x.name+' · '+(x.relation||'possible owner')+(x.deceased?' · reported deceased':'')).join('; '))+'</p><p class="small">'+esc((p.contacts.phones??[]).map(x=>x.number+(x.dnc?' (do not contact)':'')).join(', '))+'</p><p class="small">'+esc((p.contacts.emails??[]).join(', '))+'</p>';card.append(details);}const warning=document.createElement('p');warning.className='small';warning.textContent=isPractice(r)?'PRACTICE RECORD — training only. Open the read-only preview, practice the steps, or archive. Do not contact anyone.':'Research draft: verify official source, amounts and identity before any outreach.';card.append(warning,controls(q));cards.append(card);}
  }
 }
 document.addEventListener('rdp:deal-open',e=>{
  if(owner!==session())return;const {kind,index}=e.detail,row=(kind==='surplus'?surplus:leads)[index];if(!row)return;
  const q=rows.find(q=>q.deal_key===key(row,kind==='surplus'?'surplus':'distressed'));if(!q)return;
  const d=document.getElementById('v7Drawer');const buttons=[...d.querySelectorAll('button')];if(q.stage!=='approved'||isPractice(q.packet.row))for(const b of buttons)if(['Generate / e-sign','Approve / share','SMS','Call'].includes(b.textContent)||(isPractice(q.packet.row)&&b.textContent==='Reveal contact'))b.disabled=true;
  d.querySelector('#v7DrawerMessage').before(controls(q));
 });
 new MutationObserver(()=>{if(!workspaceAuthorized())reset();else if(owner!==session())load();}).observe(document.body,{attributes:true,attributeFilter:['class']});
 if(workspaceAuthorized())load();
})();
