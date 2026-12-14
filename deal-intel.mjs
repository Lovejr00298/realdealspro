// Relatives/heirs, open-lien itemization and net-surplus math for saved leads and surplus cases. Reads saved fields only.
const num = v => v === '' || v === null || v === undefined || !Number.isFinite(Number(v)) || Number(v) < 0 ? null : Number(v);
const text = v => String(v ?? '').trim();
const DECEASED = /\b(ESTATE OF|ESTATE|EST|DECEASED|DEC'D|HEIRS?|DECEDENT)\b/i;
const CLOSED = ['released', 'foreclosing', 'excluded'];
const parse = v => { if (typeof v !== 'string') return v ?? null; try { return JSON.parse(v); } catch { return null; } };

export function heirsOf(row = {}) {
  const people = [], seen = new Set();
  const add = (name, role, source, verified) => {
    const n = text(name).replace(/\s+/g, ' ');
    const key = n.toUpperCase() + '|' + role;
    if (!n || seen.has(key)) return;
    seen.add(key);
    people.push({name: n, role, source, verified});
  };
  const heirs = parse(row.heirs);
  for (const h of Array.isArray(heirs) ? heirs : []) add(h.name, text(h.role) || 'Heir / estate contact', text(h.source) || 'Clerk probate filing', true);
  const found = parse(row.contactDetails) || {};
  for (const p of Array.isArray(found.people) ? found.people : []) {
    if (p.relation) add(p.name, 'Possible relative (' + text(p.relation) + ')', 'BatchData skip trace', false);
    else if (!p.owner) add(p.name, 'Associated person at this address', 'BatchData skip trace', false);
  }
  const providerDeceased = Array.isArray(found.people) && found.people.some(p => p.owner && p.deceased === true);
  const reasons = [];
  if (row.deceased === true || row.died) reasons.push(row.died ? 'Owner died ' + text(row.died) : 'Owner recorded as deceased');
  if (providerDeceased) reasons.push('BatchData reports the owner as deceased');
  if (DECEASED.test(text(row.owner))) reasons.push('Owner name lists an estate or heirs');
  const probate = text(row.probateCase) || text(row.probateFiling);
  if (probate) reasons.push('Probate case ' + probate);
  return {people, deceased: reasons.length > 0, reasons, probateRouting: reasons.length > 0};
}

// Open liens: saved lien-review items that are not released, foreclosing or excluded; else provider mortgages from a saved property lookup.
export function openLiens(row = {}) {
  let audit = null;
  try { audit = row.lienAudit ? JSON.parse(row.lienAudit) : null; } catch { audit = null; }
  const property = parse(row.propertyData);
  const items = [];
  if (audit && Array.isArray(audit.items)) {
    for (const item of audit.items) {
      if (CLOSED.includes(item.priority)) continue;
      const confirmed = item.verified && item.priority === 'junior' ? num(item.amount) : null;
      const amount = confirmed ?? num(item.amount) ?? num(item.estimate);
      items.push({creditor: text(item.creditor) || 'Unnamed claim', type: text(item.type) || 'Lien', recorded: text(item.recorded), amount,
        basis: confirmed !== null ? 'Confirmed from source' : num(item.amount) !== null ? 'Entered, not confirmed' : num(item.estimate) !== null ? text(item.origin) || 'Provider estimate' : 'Amount unknown'});
    }
  } else if (property && Array.isArray(property.loans)) {
    for (const l of property.loans) items.push({creditor: text(l.lender) || 'Mortgage lender not supplied', type: text(l.type) || 'Mortgage', recorded: text(l.recorded),
      amount: num(l.balance) ?? num(l.amount), basis: num(l.balance) !== null ? 'Provider estimated balance' : 'Provider original loan amount — not a payoff'});
    if (property.involuntaryLiens) items.push({creditor: 'Involuntary liens or judgments', type: 'Municipal / tax / judgment', recorded: '', amount: null, basis: 'Provider flag; amount unknown'});
  }
  const known = items.filter(i => i.amount !== null);
  return {items, total: known.reduce((s, i) => s + i.amount, 0), unknown: items.length - known.length, source: audit ? 'lien review' : items.length ? 'property lookup' : 'none'};
}

export function grossSurplus(row = {}, kind = 'surplus') {
  if (kind !== 'surplus') return num(parse(row.propertyData)?.value) ?? num(row.estimatedValue);
  let audit = null;
  try { audit = row.lienAudit ? JSON.parse(row.lienAudit) : null; } catch { audit = null; }
  if (audit && num(audit.gross) !== null) return audit.basis === 'reported' ? num(audit.gross) : num(audit.judgment) === null ? null : num(audit.gross) - num(audit.judgment);
  const sale = num(row.sale), debt = num(row.debt) ?? 0;
  return sale === null ? null : Math.max(0, sale - debt);
}

// Net Estimated Surplus = Gross Surplus − Open Liens (known amounts). Unknown amounts are reported, never assumed to be zero silently.
export function netSurplus(row = {}, kind = 'surplus') {
  const gross = grossSurplus(row, kind), liens = openLiens(row);
  return {gross, liens, net: gross === null ? null : gross - liens.total, complete: liens.unknown === 0};
}

// Recommended deal approach for a surplus case. Uses only state rules the app already documents (deal-desk.js ddStates);
// anything not verified falls back to "Verify first" rather than guessing.
const ENTITY = /\b(LLC|L\.L\.C|INC|CORP|CORPORATION|COMPANY|CO|LP|LLP|LTD|TRUST|TRUSTEE|BANK|HOLDINGS|PROPERTIES|INVESTMENTS|PARTNERS)\b\.?/i;
const FEE_RULES = {
  'FL:mortgage': {cap: 12, cite: 'Fla. Stat. § 45.033(3)(d)'},
  'FL:taxdeed': {cap: null, cite: 'Fla. Stat. § 197.582'},
  'OH:mortgage': {cap: null, cite: 'Ohio Rev. Code § 2329.44'},
  'TN:taxdeed': {cap: null, cite: 'Tenn. Code Ann. § 67-5-2702'},
  'IN:taxdeed': {cap: 10, cite: 'Ind. Code § 6-1.1-24-7.5', disclosure: 'written agreement signed by the owner stating the amount on deposit and the amount the owner receives after the fee'},
  'AL:taxdeed': {cap: null, cite: 'Ala. Code § 40-10-28'}
};
const ASSIGNMENT_RULES = {
  'FL:mortgage': {cite: 'Fla. Stat. § 45.033', disclosure: 'written assignment with a financial disclosure, a statement that the owner does not need an attorney or other representative, all consideration listed, filed with the court within 60 days after the certificate of disbursements; total compensation, including any buyout discount, may not exceed 12%'},
  'SC:taxdeed': {cite: 'S.C. Code § 12-51-130', disclosure: 'overage may be "claimed or assigned according to law"; put the price paid versus the overage in writing and have a South Carolina attorney review the assignment'}
};
export const APPROACH_NOTE = 'Verify eligibility, fee limits and assignment rules with a local attorney before acting.';
const fmtUsd = v => '$' + Math.round(v).toLocaleString('en-US');

export function recommendApproach(row = {}, {state = 'FL', saleType = 'taxdeed', deadlineDays = null} = {}) {
  const n = netSurplus(row, 'surplus'), h = heirsOf(row), key = String(state).toUpperCase() + ':' + saleType;
  const fee = FEE_RULES[key] || null, assignment = ASSIGNMENT_RULES[key] || null;
  const base = {state, saleType, net: n.net, fee, assignment, note: APPROACH_NOTE};
  const claimed = row.claim_status === 'already_claimed_or_active';
  if (claimed) return {...base, id: 'diy', badge: 'Let owner claim', title: 'DIY / Low-Margin Walk-Away ("Let Owner Claim Directly")',
    reason: 'The clerk docket shows claim or disbursement activity, so skip-trace credits and filing fees are unlikely to pay off.'};
  if (n.gross !== null && n.liens.total > n.gross) return {...base, id: 'diy', badge: 'Let owner claim', title: 'DIY / Low-Margin Walk-Away ("Let Owner Claim Directly")',
    reason: 'Open liens (' + fmtUsd(n.liens.total) + ') exceed the gross surplus (' + fmtUsd(n.gross) + '), so little or nothing may reach the owner.'};
  if (n.net === null) return {...base, id: 'verify', badge: 'Verify first', title: 'Verify the numbers first',
    reason: 'The sale amount or judgment is missing, so the net surplus can’t be estimated yet.'};
  if (n.net < 2500) return {...base, id: 'diy', badge: 'Let owner claim', title: 'DIY / Low-Margin Walk-Away ("Let Owner Claim Directly")',
    reason: 'The net estimated surplus is ' + fmtUsd(n.net) + ', under $2,500, so skip-trace credits and filing fees would eat most of any fee; point the owner to the clerk’s claim process.'};
  const owner = String(row.owner || '').trim();
  const verifiedHeirs = h.people.some(p => p.verified);
  const reachable = Boolean(row.phone || row.email) || verifiedHeirs;
  const clear = !h.deceased && owner && !/^unknown$/i.test(owner);
  const triggers = [];
  if (deadlineDays !== null && deadlineDays >= 0 && deadlineDays <= 30) triggers.push('a claim deadline in ' + deadlineDays + ' days');
  if (n.liens.items.length >= 2) triggers.push(n.liens.items.length + ' open liens');
  if (ENTITY.test(owner)) triggers.push('an entity owner');
  if (row.outOfState) triggers.push('an out-of-state owner');
  if (n.net >= 10000 && triggers.length && assignment) return {...base, id: 'buyout', badge: 'Fast-cash buyout', title: 'Direct Assignment / Fast-Cash Buyout',
    reason: 'A net estimated surplus of ' + fmtUsd(n.net) + ' with ' + triggers.join(', ') + ' suggests the owner may prefer cash now, and ' + assignment.cite + ' allows assignments.',
    disclosure: 'Required: ' + assignment.disclosure + '.'};
  if (n.net >= 5000 && (reachable || clear) && fee) return {...base, id: 'fee', badge: 'Fee recovery', title: 'Contingency Fee Representation ("We Recover for Fee")',
    reason: 'A net estimated surplus of ' + fmtUsd(n.net) + ' with ' + (reachable ? 'a reachable owner or heir' : 'a clearly identified owner') + ' supports a fee-based recovery under ' + fee.cite + '.',
    cap: fee.cap !== null ? 'Fee cap: ' + fee.cap + '% under ' + fee.cite + '.' : 'No statutory fee cap in ' + fee.cite + '; keep the fee reasonable and disclosed in writing.',
    disclosure: fee.disclosure ? 'Required: ' + fee.disclosure + '.' : ''};
  const why = !fee && !assignment ? 'this app has no verified fee or assignment rule for ' + state + ' ' + (saleType === 'mortgage' ? 'mortgage-foreclosure' : 'tax-sale') + ' surplus'
    : n.net < 5000 ? 'a net estimated surplus of ' + fmtUsd(n.net) + ' is a thin margin for a paid recovery'
    : 'the owner or heirs aren’t identified or reachable yet; use Reveal contact or confirm the estate first';
  return {...base, id: 'verify', badge: 'Verify first', title: 'Verify before choosing an approach', reason: 'No approach is recommended yet because ' + why + '.'};
}
