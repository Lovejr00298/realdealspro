// Pure rules. Unknown amounts stay unknown; these are estimates, not title opinions.
export type Row = Record<string, any>;
export const finiteAmount = (value: unknown): number | null => value === null || value === undefined || value === '' || !Number.isFinite(Number(value)) ? null : Number(value);
export function claimSignal(row: Row) {
  const text = ['docketText','docket_text','status','statusText','claim_status','notes'].map(k => String(row[k] ?? '')).join(' ')
    .replace(/\b(?:no|not|never)\s+(?:surplus\s+)?(?:funds?\s+)?(?:have\s+been\s+|been\s+)?(?:claim\s+filed|claimed|disbursed|paid)\b/gi, '');
  const paid = /\bsurplus\s+disbursed\b|\bfunds?\s+(?:have been\s+)?disbursed\b|\bclaim\s+paid\b/i.test(text);
  const active = /\bmotion\s+(?:for|to disburse)\s+surplus\b|\border\s+disbursing\b|\bclaim\s+filed\b|\bcertificate\s+of\s+disbursements\b/i.test(text);
  const flagged=row.claim_status==='already_claimed_or_active';
  return {claim_status: paid || active || flagged ? 'already_claimed_or_active' : 'unverified', kind: paid || row.claim_activity==='disbursed' ? 'disbursed' : active || flagged ? 'active_claim' : 'unverified',
    warning: paid || row.claim_activity==='disbursed' ? 'Disbursement reported — verify remaining funds with clerk' : active || flagged ? 'Claim or disbursement activity — verify docket before spending credits' : ''};
}
export function propertyScore(row: Row): number {
  return Math.min(100, (finiteAmount(row.equity) !== null && Number(row.equity) >= 60 ? 30 : 0) + (row.vacant ? 20 : 0) + (row.tax ? 20 : 0) + (row.fore ? 25 : 0) + (row.absentee ? 15 : 0));
}
export function netSpread(row: Row, surplus = false) {
  const gross = finiteAmount(surplus ? row.winningBid ?? row.sale : row.estimatedARV ?? row.estimatedValue ?? row.arv);
  const debt = finiteAmount(row.judgment ?? row.debt);
  const liens = finiteAmount(row.verifiedJuniorLiens);
  return gross === null || debt === null ? null : gross - debt - (liens ?? 0);
}
export const AGREEMENT_STATES=['FL','OH','TN','IN','AL'];
export function feeRule(state: string, saleType: string, fee: unknown) {
  const value = finiteAmount(fee);const st=state.toUpperCase();
  if(value===null||value<0||value>100)return 'Enter a fee between 0 and 100%.';
  if(st==='FL'&&saleType==='mortgage'&&value>12)return 'Florida mortgage-foreclosure surplus assignments: total compensation cannot exceed 12% (Fla. Stat. 45.033(3)(d)).';
  if(!AGREEMENT_STATES.includes(st))return 'Attorney review required: no verified fee rule configured for this jurisdiction.';
  if(!['mortgage','tax-deed','taxdeed','tax'].includes(saleType))return 'Select and verify the sale type before generating an agreement.';
  if(st==='TN'&&saleType==='mortgage')return 'Tennessee agreements cover delinquent tax sale excess proceeds only (Tenn. Code Ann. 67-5-2702).';
  if(st==='IN'&&saleType==='mortgage')return 'Indiana agreements cover tax sale surplus only (Ind. Code 6-1.1-24-7.5).';
  if(st==='IN'&&value>10)return 'Indiana tax sale surplus: compensation cannot exceed 10% of the amount collected (Ind. Code 6-1.1-24-7.5).';
  if(st==='AL'&&saleType==='mortgage')return 'Alabama agreements cover tax sale excess funds only (Ala. Code 40-10-28).';
  return null;
}
export const tierRank=(plan: string)=>({partner:0,starter:1,growth:2,agency:3,comp:1}[String(plan).split('_')[0]]??-1);
export const featureRank: Record<string,number>={digest:1,claim_packet:1,open_liens:2,auto_reveal:2,heirs:2,buyer_blast:2,outreach_automation:2,inspection_bridge:3};
export function permitsFeature(plan: string,status: string,feature: string){return status==='active'&&feature in featureRank&&tierRank(plan)>=featureRank[feature];}
export function surplusScore(row: Row, now=new Date()) {
  const amount=finiteAmount(row.reportedBalance)??netSpread(row,true)??0;
  let score=amount>=50000?40:amount>=25000?30:amount>=10000?20:amount>=5000?10:0;
  if(row.deadlineVerified===true&&row.deadline&&Number.isFinite(Date.parse(row.deadline))){const days=Math.ceil((Date.parse(row.deadline)-now.getTime())/86400000);score+=20+(days>30?20:days>=15?10:days>=0?5:-40);}
  if(row.owner&& !/^former owner|unknown/i.test(String(row.owner)))score+=10;
  return Math.max(0,Math.min(100,score));
}

export function verifiedDeadline(row: Row):string|undefined {
 if(row.deadlineVerified===true&&/^\d{4}-\d{2}-\d{2}$/.test(String(row.deadline)))return row.deadline;
 if(!row.confirmed||!String(row.source||'').trim())return undefined;
 const valid=(v:any)=>/^\d{4}-\d{2}-\d{2}$/.test(String(v))&&!Number.isNaN(Date.parse(v))&&new Date(v).toISOString().slice(0,10)===v;
 if(row.rule==='manual')return valid(row.manual)?row.manual:undefined;
 const days=row.rule==='assignment'?60:row.rule==='taxNonowner'?120:0;if(!days||!valid(row.trigger))return undefined;
 const date=new Date(row.trigger+'T00:00:00Z');date.setUTCDate(date.getUTCDate()+days);return date.toISOString().slice(0,10);
}
