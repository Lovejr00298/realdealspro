import {recommendApproach,netSurplus,heirsOf} from './concierge-intel.mjs';
import {claimSignal,propertyScore,verifiedDeadline} from './v7-rules.ts';
import {countyState,countyUnlocked} from './addon-access.ts';
const str=v=>String(v??'').trim(), norm=v=>str(v).toUpperCase().replace(/\s+/g,' ');
const num=v=>v===null||v===undefined||v===''||!Number.isFinite(Number(v))||Number(v)<0?null:Number(v);
export const dayEastern=(d=new Date())=>new Intl.DateTimeFormat('en-CA',{timeZone:'America/New_York',year:'numeric',month:'2-digit',day:'2-digit'}).format(d);
export const dealKey=(r,kind)=>kind==='surplus'?'S|'+norm(r.c)+'|'+norm(r.caseNo):'P|'+norm(r.a);
export const stateOf=r=>str(r.state).match(/^[A-Z]{2}$/)?r.state:countyState(r.c);
export const saleTypeOf=r=>r.saleType|| (stateOf(r)==='OH'||r.rolledFrom||/(^|[\s-])CA([\s-]|$)/i.test(str(r.caseNo))?'mortgage':'taxdeed');
const sampleCases=new Set(['2025-CA-004812','2025-CA-004933','2025-CA-005101','2025-CA-005220','2025-CA-006102','2025-CA-006340']);
const sampleAddresses=new Set(['1420 E Main St, Lakeland','815 N Florida Ave, Lakeland','2308 S Bartow Rd, Bartow','512 W Stanford St, Bartow','1907 1st St, Winter Haven','3310 Ave G NW, Winter Haven','710 E Hinson Ave, Haines City','905 N 10th St, Haines City','1204 W Church St, Orlando','88 W Bay St, Tampa'].map(norm));
export const isPractice=r=>!!(r.test||r.sample||r.demo||sampleCases.has(norm(r.caseNo))||sampleAddresses.has(norm(r.a))||/^(test|sample|demo)\b/i.test(str(r.notes))||/^Former Owner - /i.test(str(r.owner)));

/** Public situs only: fixed authoritative parcel endpoints already used by Property Search.
 * Never use owner mailing addresses or an arbitrary URL supplied by a workspace. */
const FL_COUNTIES=['Alachua','Baker','Bay','Bradford','Brevard','Broward','Calhoun','Charlotte','Citrus','Clay','Collier','Columbia','Miami-Dade','DeSoto','Dixie','Duval','Escambia','Flagler','Franklin','Gadsden','Gilchrist','Glades','Gulf','Hamilton','Hardee','Hendry','Hernando','Highlands','Hillsborough','Holmes','Indian River','Jackson','Jefferson','Lafayette','Lake','Lee','Leon','Levy','Liberty','Madison','Manatee','Marion','Martin','Monroe','Nassau','Okaloosa','Okeechobee','Orange','Osceola','Palm Beach','Pasco','Pinellas','Polk','Putnam','St. Johns','St. Lucie','Santa Rosa','Sarasota','Seminole','Sumter','Suwannee','Taylor','Union','Volusia','Wakulla','Walton','Washington'];
const OFFICIAL_SOURCES={
 GA:{
  Chatham:['https://pub.sagis.org/arcgis/rest/services/OpenData/Parcels/FeatureServer/27/query','PIN','PropAddress_Full','PropAddress_City','PropAddress_Zip'],
  DeKalb:['https://dcgis.dekalbcountyga.gov/mapping/rest/services/Tax_Parcels_Assessment_View/FeatureServer/2/query','PARCELID','SITEADDRESS','CITY','ZIP'],
  Gwinnett:['https://gis3.gwinnettcounty.com/mapvis/rest/services/GISDataBrowser/GC_Parcel/MapServer/6/query','PIN','LOCADDR','LOCCITY','LOCZIP'],
  Cobb:['https://gis.cobbcounty.gov/gisserver/rest/services/tax/taxassessorsdaily/MapServer/0/query','PIN','SITUS_ADDR'],
  Fulton:['https://gismaps.fultoncountyga.gov/arcgispub/rest/services/OpenData/Tax_Parcels/MapServer/0/query','ParcelID','Address']
 },
 SC:{York:['https://services1.arcgis.com/2AGLxyiJoNiVHKwq/arcgis/rest/services/Parcels/FeatureServer/0/query','TAXMAPID','PropertyAddress']}
};
export async function officialProperty(row,request=fetch){
 if(isPractice(row))return null;
 const parcel=str(row.parcelId),state=stateOf(row),county=str(row.c||row.county).replace(/,\s*[A-Z]{2}$/i,'').replace(/\s+County$/i,'').trim();
 if(!/^[A-Za-z0-9 .-]{1,100}$/.test(parcel)||!county)return null;
 const quote=v=>"'"+String(v).replaceAll("'","''")+"'", idNorm=v=>norm(v);
 let cfg,where,countyField,countyValue;
 if(state==='FL'){
  const n=FL_COUNTIES.findIndex(c=>norm(c)===norm(county));if(n<0)return null;
  cfg=['https://services9.arcgis.com/Gh9awoU677aKree0/arcgis/rest/services/Florida_Statewide_Cadastral/FeatureServer/0/query','PARCEL_ID','PHY_ADDR1','PHY_CITY','PHY_ZIPCD'];countyField='CO_NO';countyValue=n+11;where='CO_NO = '+countyValue;
 }else if(state==='NC'){
  cfg=['https://services.nconemap.gov/secure/rest/services/NC1Map_Parcels/MapServer/0/query','parno','siteadd','scity','szip'];countyField='cntyname';countyValue=county;where='cntyname = '+quote(county);
 }else{
  const sources=OFFICIAL_SOURCES[state]||{}, key=Object.keys(sources).find(k=>norm(k)===norm(county));cfg=sources[key];if(!cfg)return null;
 }
 const [base,id,streetField,cityField,zipField]=cfg;
 const url=base+'?'+new URLSearchParams({where:[where,id+' = '+quote(parcel)].filter(Boolean).join(' AND '),outFields:[id,streetField,cityField,zipField,countyField].filter(Boolean).join(','),returnGeometry:'false',resultRecordCount:'2',f:'json'});
 try{
  const res=await request(url,{signal:AbortSignal.timeout(8000)});if(!res.ok)return null;
  const data=await res.json();if(data.error||data.exceededTransferLimit||data.features?.length!==1)return null;
  const a=data.features[0]?.attributes||{};if(idNorm(a[id])!==idNorm(parcel)||countyField&&norm(a[countyField])!==norm(countyValue))return null;
  let street=str(a[streetField]),city=str(a[cityField]),zip=str(a[zipField]);
  if(!city||!zip){const m=street.match(/^(.+?),\s*([^,]+),?\s+([A-Z]{2})\s+(\d{5}(?:-\d{4})?)$/i);if(m&&norm(m[3])===state){street=m[1].trim();city=m[2].trim();zip=m[4];}}
  if(!/^\d+[A-Z]?\s+\S/i.test(street)||!city||!/^\d{5}(?:-\d{4})?$/.test(zip)||zip.startsWith('00000'))return null;
  return {street,city,state,zip,source:url,parcelId:parcel,county,verifiedAt:new Date().toISOString()};
 }catch{return null;}
}

export function isUnworked(r,kind){
 if(isPractice(r))return false;
 const stage=str(r.reviewStatus&&r.reviewStatus!=='New'?r.reviewStatus:r.claimStage||r.stage||r.status).toLowerCase();
 return !r.test&&!/^(test|sample)\b/i.test(str(r.owner||r.caseNo))&&!r.onHold&&!r.vault&&!r.worked&&!r.contacted&&!r.signature&&!r.signedAt&&!r.agreementSent&&!r.claimActivity&&
  !['disbursed','active_claim','claimed','paid'].includes(str(r.claim_activity).toLowerCase())&&
  claimSignal(r).claim_status!=='already_claimed_or_active'&&(!stage||['researching','new','unworked','open','unverified','active','hot','warm','cold'].includes(stage));
}
export function mao(r){
 const d=r.deal||{},arv=num(d.arv??r.estimatedARV??r.arv),repairs=num(d.repairs??r.repairs),fee=num(d.fee??r.assignmentFee);
 return {arv,repairs,fee,maxOffer:arv!==null&&repairs!==null&&fee!==null?Math.max(0,Math.round(arv*.7-repairs-fee)):null,basis:'70% of ARV − repairs − assignment fee; estimates only; verify comps, payoff and repairs.'};
}
export function countyRows(discovery){
 const out=[];
 for(const [county,b] of Object.entries(discovery?.counties??{})){
  if(b.status!=='ok'||b.stale)continue;
  for(const r of b.records??[]){
   const id=str(r.taxDeedId||r.caseNo);if(!id||num(r.reportedBalance)===null)continue;
   out.push({...r,c:county,caseNo:id,a:str(r.address||r.propertyAddress?.street||r.parcelId||id),owner:str(r.owner||r.formerOwner),sale:num(r.reportedBalance),debt:0,saleType:r.saleType||'taxdeed',claimStage:'Researching'});
  }
 }
 return out;
}
export function pickDeals(workspace,discovery,settings,access,worked=[],now=new Date()){
 const existing=new Set(worked),saved=new Map((workspace.surplus??[]).map(r=>[dealKey(r,'surplus'),r]));
 const allSurplus=new Map(countyRows(discovery).map(r=>[dealKey(r,'surplus'),r]));for(const [k,r]of saved){const fresh=allSurplus.get(k);allSurplus.set(k,fresh&&claimSignal(fresh).claim_status==='already_claimed_or_active'?{...r,claim_status:'already_claimed_or_active'}:r);}
 const same=(r,kind)=>existing.has(dealKey(r,kind))||!countyUnlocked(r.c,access)||!isUnworked(r,kind);
 const surplus=[];
 if(settings.surplus_on)for(const r of allSurplus.values()){
  if(!r.caseNo||!r.c||same(r,'surplus'))continue;
  const deadline=verifiedDeadline(r),days=deadline?Math.round((Date.parse(deadline)-Date.parse(dayEastern(now)))/86400000):null;
  if(days!==null&&days<0)continue;
  const n=netSurplus(r),a=recommendApproach(r,{state:stateOf(r),saleType:saleTypeOf(r),deadlineDays:days});
  if(n.net===null||n.net<Math.max(10000,settings.minimum_net)||!n.complete||!['fee','buyout'].includes(a.id))continue;
  surplus.push({kind:'surplus',key:dealKey(r,'surplus'),row:r,net:n,approach:a,score:n.net});
 }
 const distressed=[];
 if(settings.distressed_on)for(const r of workspace.leads??[]){
  if(!r.a||!r.c||same(r,'distressed')||!(r.fore||r.tax||r.vacant||r.code||r.codeViolation))continue;
  const score=propertyScore(r);if(score<Math.max(70,settings.minimum_score))continue;
  distressed.push({kind:'distressed',key:dealKey(r,'distressed'),row:r,score,worksheet:mao(r)});
 }
 const rank=(a,b)=>b.score-a.score||a.key.localeCompare(b.key);
 return [...surplus.sort(rank).slice(0,settings.surplus_cap),...[...new Map(distressed.sort(rank).map(d=>[d.key,d])).values()].slice(0,settings.distressed_cap)];
}
export function draftPacket(d){
 const r=d.row, isSurplus=d.kind==='surplus', name=str(r.owner)||'Property owner';
 const stages=[1,3,7].map(day=>({day,text:isSurplus?
  'Hello '+name+', I am contacting you about a public-record surplus funds matter. Please verify the information directly with the clerk. You may pursue a claim yourself. If you would like to discuss options, please reply. If you prefer no further contact, let us know.':
  'Hello '+name+', I am interested in discussing the property if you are considering selling. There is no obligation. Please reply if interested, or let us know if you prefer no further contact.'}));
 return {kind:d.kind,row:r,title:isSurplus?'Surplus recovery draft — attorney review required':'Purchase & Sale / Assignment draft — title/attorney review required',net:d.net??null,approach:d.approach??null,worksheet:d.worksheet??null,score:isSurplus?null:d.score,
  heirReview:heirsOf(r),outreach:stages,disclosure:isSurplus?(stateOf(r)==='FL'?(saleTypeOf(r)==='mortgage'?'Fla. Stat. § 45.033: written financial disclosures, owner may claim without attorney or representative, specify all consideration, verify filing deadline and 12% total assignment compensation limit.':'Fla. Stat. § 197.582: confirm clerk balance, statutory lien priority and claimant entitlement.'):'Confirm state-specific eligibility, statutory disclosures and fee limits with local counsel.'):'Nonbinding draft. Verify title, seller authority, price, repair estimates, assignment disclosures and contract terms. No offer is sent automatically.',
  contacts:null,enrichment:'Not attempted'};
}
export function approvalTransition(stage,action,reviewed=false){
 if(action==='review'&&stage==='draft')return 'review_requested';
 if(action==='approve'&&stage==='review_requested'&&reviewed===true)return 'approved';
 if(action==='archive')return 'archived';
 throw Error('Complete the preceding review and confirm returned attorney/title approval before proceeding.');
}
