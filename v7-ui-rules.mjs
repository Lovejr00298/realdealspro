export const knownAmount=v=>v===null||v===undefined||v===''||!Number.isFinite(Number(v))?null:Number(v);
export function dealMath(row,kind){const gross=knownAmount(kind==='surplus'?row.winningBid??row.sale:row.estimatedARV??row.estimatedValue??row.arv),debt=knownAmount(row.judgment??row.debt),liens=knownAmount(row.verifiedJuniorLiens)??0;return {gross,debt,liens,net:gross===null||debt===null?null:gross-debt-liens};}
export function countdown(date,today){if(!/^\d{4}-\d{2}-\d{2}$/.test(String(date)))return {label:'Deadline not verified',tone:'cold',days:null};const days=Math.ceil((Date.parse(date+'T00:00:00Z')-Date.parse(today+'T00:00:00Z'))/86400000);return {label:days<0?'Verified planning date passed':days+' days remaining',tone:days<15?'urgent':days<=30?'warm':'surplus',days};}
export function countyFeed(batch,county,today){const source=batch?.counties?.[county],sales=batch?.foreclosureSales?.[county];const seen=new Set();const rows=source?.status==='ok'&&!source.stale?(source.records||[]).filter(r=>{const key=String(r.taxDeedId||r.caseNo||'').trim().toUpperCase();if(!key||seen.has(key)||r.claim_status==='already_claimed_or_active'||!(knownAmount(r.reportedBalance)>0))return false;seen.add(key);return true;}):[];const foreclosureRows=sales?.status==='ok'&&!sales.stale?(sales.records||[]).filter(r=>r.caseNo&&!r.canceled&&!r.dropped&&r.saleDate>=today):[];return {foreclosureRows,rows:rows.slice().sort((a,b)=>b.reportedBalance-a.reportedBalance),total:rows.reduce((t,r)=>t+Number(r.reportedBalance),0),foreclosures:foreclosureRows.length,scan:batch?.fetchedAt||null,available:source?.status==='ok'&&!source.stale,stale:!!source?.stale};}
export function contactAllowed({phone,consent,suppressed,hour},sms=false){if(!phone)return 'No phone supplied';if(suppressed)return 'Contact opted out';if(hour<9||hour>=20)return 'Available 9 AM–8 PM Eastern';if(sms&&!consent)return 'Record written SMS consent under Buyers & outreach first';return null;}
// Manual phone/email win; otherwise fall back to the unlocked (skip-traced) contacts. Only numbers explicitly marked dnc:false are ever selected.
export const fmtPhone=n=>String(n||'').replace(/\D/g,'').slice(-10).replace(/(\d{3})(\d{3})(\d{4})$/,'($1) $2-$3');
// Contact emails normalize to {email, status, bounced, ...}. status is webhook-ready: 'unknown' until a sender or
// webhook reports otherwise, 'bounced' when the address hard-bounced. source is 'manual' or 'webhook' when a provider reports it.
export function emailEntry(input,source='manual'){
 const obj=input&&typeof input==='object'?input:{email:input};
 const email=String(obj.email||'').trim();
 const bounced=obj.status==='bounced'||obj.bounced===true;
 return {...obj,email,status:bounced?'bounced':'unknown',bounced,source:obj.source||source};
}
export function caseEmails(row){
 const out=[],seen=new Set();
 const push=(input,source)=>{const e=emailEntry(input,source);const k=e.email.toLowerCase();if(!e.email||seen.has(k))return;seen.add(k);out.push(e);};
 const contactList=(row?.contactDetails?.emails||[]).map(e=>emailEntry(e,'webhook'));
 const byKey=new Map(contactList.map(e=>[e.email.toLowerCase(),e]));
 const manual=String(row?.email||'').trim();
 if(manual)push(byKey.get(manual.toLowerCase())||manual,'manual');
 for(const e of contactList)push(e,'webhook');
 return out;
}
export function allEmailsBounced(row){const list=caseEmails(row);return list.length>0&&list.every(e=>e.status==='bounced');}
export function markEmailBounced(entry,bounced,at=new Date().toISOString()){
 return {...entry,status:bounced?'bounced':'unknown',bounced,...(bounced?{bounced_at:entry.bounced_at||at}:{bounced_at:''}),status_updated_at:at,status_source:'manual'};
}

export function ownerContact(row){
 const c=row?.contactDetails,emails=caseEmails(row),active=emails.find(e=>e.status!=='bounced');
 const email=String(active?.email||'');
 if(String(row?.phone||'').trim())return {phone:row.phone,smsPhone:row.phone,smsBlocked:null,email,fromUnlocked:false,dncOnly:false};
 const phones=(c?.phones||[]).filter(p=>p&&typeof p==='object'&&p.dnc===false&&String(p.number||'').replace(/\D/g,'').length>=10);
 const land=p=>/land/i.test(p.type||''),mobile=p=>/mobile|cell|wireless/i.test(p.type||'');
 const call=phones[0],sms=phones.find(mobile)||phones.find(p=>!land(p));
 return {phone:call?fmtPhone(call.number):'',smsPhone:sms?fmtPhone(sms.number):'',smsBlocked:call&&!sms?'Landline only':null,email,fromUnlocked:!!(c?.at||row?.skip_traced),dncOnly:!call&&(c?.phones||[]).some(p=>p?.dnc===true)};
}
