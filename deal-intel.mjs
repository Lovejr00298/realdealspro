// Relatives/heirs, open-lien itemization and net-surplus math for saved leads and surplus cases. Reads saved fields only.
const num = v => v === '' || v === null || v === undefined || !Number.isFinite(Number(v)) || Number(v) < 0 ? null : Number(v);
const text = v => String(v ?? '').trim();
const CLOSED = ['released', 'foreclosing', 'excluded'];
const parse = v => { if (typeof v !== 'string') return v ?? null; try { return JSON.parse(v); } catch { return null; } };

// Owner entity, checked in this order: LLC/Corp, trust, life estate, probate estate (ignoring REAL ESTATE / LIFE ESTATE), heirs or co-owners, individual.
const ownerKey = name => ' ' + String(name || '').toUpperCase().replace(/[.,]/g, ' ').replace(/\s+/g, ' ') + ' ';
export function ownerEntity(name) {
  const u = ownerKey(name);
  if (/ (L ?L ?C|INC|CORP|CORPORATION|COMPANY|LTD|LP|LLP|PLLC|PA|BANK|ASSOCIATION|ASSN|HOLDINGS?|PROPERTIES|INVESTMENTS?|ENTERPRISES|CHURCH|MINISTRIES|PARTNERSHIP|FOUNDATION|GROUP|REALTY|VENTURES|CO) /.test(u)) return 'LLC_CORP';
  if (/ (TRUST|TRUSTEES?|TR|TRS|REVOCABLE|REV TR|LIVING TR\w*) /.test(u)) return 'TRUST';
  if (/ LIFE EST(ATE)? /.test(u)) return 'LIFE_ESTATE';
  if (/ (ESTATE|EST OF|EST|DECEASED|DEC'?D|DECD|DECEDENT|PERSONAL REP\w*|PERS REP|P ?R OF) /.test(u.replace(/ REAL ESTATE /g, ' ').replace(/ LIFE EST(ATE)? /g, ' '))) return 'ESTATE';
  if (heirsNamed(name) || / ET ?AL | & | AND |;|\//.test(u)) return 'MULTI_HEIR';
  return 'INDIVIDUAL';
}
export const heirsNamed = name => / (UNKNOWN )?HEIRS? | DEVISEES | BENEFICIARIES /.test(ownerKey(name));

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
  if (ownerEntity(row.owner) === 'ESTATE' || heirsNamed(row.owner)) reasons.push('Owner name lists an estate or heirs');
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
// Single best collection path for a case and who runs it.
const NOTARY = 'an independent, financially disinterested notary (in person or a commissioned remote online notary), never you, anyone with a financial interest in the claim or a close relative';
const NOTARY_FL = 'an independent, financially disinterested notary (in person or a commissioned remote online notary) under Fla. Stat. § 117.107(12), never you, anyone with a financial interest in the claim or a close relative';
const OWNER_DIRECT = {GA: 'O.C.G.A. § 48-4-5', AL: 'Ala. Code § 40-10-28', SC: 'S.C. Code § 12-51-130'};
const NC_CITE = {mortgage: 'N.C.G.S. § 45-21.32', taxdeed: 'N.C.G.S. § 105-374'};
const STATE_NAMES = {FL: 'Florida', NC: 'North Carolina', SC: 'South Carolina', GA: 'Georgia', AL: 'Alabama', OH: 'Ohio', TN: 'Tennessee', IN: 'Indiana'};
export const ROUTE_PACKET = {INDIVIDUAL: 'Owner packet', LLC_CORP: 'LLC authority + Sunbiz packet', TRUST: 'Certification of Trust packet', LIFE_ESTATE: 'Life estate remainderman + certified death certificate packet', MULTI_HEIR: 'Co-owner packet (each owner signs)'};
const ROUTE_BACKUP = {INDIVIDUAL: 'proof of prior ownership', LLC_CORP: 'LLC authority (Sunbiz active-status record or member resolution)', TRUST: 'the Certification of Trust (Fla. Stat. § 736.1017) and the settlor’s death certificate if applicable', LIFE_ESTATE: 'the life tenant’s certified death certificate and the deed creating the remainder', MULTI_HEIR: 'each co-owner’s signature, ID and W-9'};
export const ATTORNEY_ROLE = 'Licensed in-state counsel files and appears; you handle research, heir location, packet assembly and IOLTA disbursement coordination with the attorney, and nothing goes out before attorney review.';

export function collectionRoute({state = 'FL', saleType = 'taxdeed', owner = '', entity = null, deceased = false, openLiens = 0, interpleader = false} = {}) {
  const st = String(state || 'FL').toUpperCase(), et = entity || ownerEntity(owner), place = STATE_NAMES[st] || st;
  const attorney = (title, reason) => ({route: 'attorney', badge: 'ATTORNEY-ASSISTED', entity: et, title, reason, handler: ATTORNEY_ROLE.replace('in-state', place)});
  if (interpleader) return attorney('Attorney-Assisted Claim — Interpleader', 'The surplus was interpleaded into the court registry, so the claim is decided in court and needs licensed counsel.');
  if (openLiens > 0) return attorney('Attorney-Assisted Claim — Contested Liens', 'Open liens of record compete for the same surplus, so counsel resolves lien priority before anything is disbursed.');
  if (st === 'NC') return attorney('Attorney-Assisted NC Special Proceeding', `North Carolina surplus is paid through a Superior Court special proceeding (${NC_CITE[saleType] || NC_CITE.taxdeed}), so a licensed North Carolina attorney files the claim.`);
  if (et === 'ESTATE' || (et === 'MULTI_HEIR' && heirsNamed(owner)) || (deceased && ['INDIVIDUAL', 'MULTI_HEIR'].includes(et))) return attorney('Attorney-Assisted Probate Claim', `The owner is deceased with no trust, so the surplus belongs to the estate and a court must appoint a Personal Representative (Letters of Administration through Formal Administration, or a Summary Administration order), which licensed ${place} probate counsel obtains.`);
  if (st === 'SC' && et === 'LLC_CORP') return attorney('Attorney-Assisted SC Company Claim', 'A South Carolina company must appear through a licensed South Carolina attorney to claim the overage.');
  if (OWNER_DIRECT[st]) return {route: 'owner', badge: 'DIRECT · OWNER SIGNS + YOU COORDINATE', entity: et, title: 'Owner-Direct County Claim',
    reason: `The county pays only the record owner (${OWNER_DIRECT[st]}), so the owner signs and submits the claim directly.`,
    handler: `You assemble the full packet and schedule ${NOTARY}; the record owner signs and submits the county claim.`};
  return {route: 'direct', badge: 'DIRECT · YOU + INDEPENDENT NOTARY', entity: et, title: 'Direct County Surplus Claim', packet: ROUTE_PACKET[et] || ROUTE_PACKET.INDIVIDUAL,
    reason: `${ROUTE_PACKET[et] || ROUTE_PACKET.INDIVIDUAL}, no probate or attorney needed.`,
    handler: `You (SQPR coordinator) are the lead handler: assemble the county affidavit, 2 forms of ID, W-9 and ${ROUTE_BACKUP[et] || ROUTE_BACKUP.INDIVIDUAL}. Signing requires ${st === 'FL' ? NOTARY_FL : NOTARY}.`,
    cap: st === 'FL' && saleType === 'mortgage' ? 'Fee cap: 12% under Fla. Stat. § 45.033(3)(d).' : ''};
}

export const APPROACH_NOTE = 'Verify eligibility, fee limits and assignment rules with a local attorney before acting.';
const fmtUsd = v => '$' + Math.round(v).toLocaleString('en-US');

export function recommendApproach(row = {}, {state = 'FL', saleType = 'taxdeed', deadlineDays = null} = {}) {
  const n = netSurplus(row, 'surplus'), h = heirsOf(row), key = String(state).toUpperCase() + ':' + saleType;
  const fee = FEE_RULES[key] || null, assignment = ASSIGNMENT_RULES[key] || null;
  const route = collectionRoute({state, saleType, owner: row.owner, deceased: h.deceased, openLiens: n.liens.items.length, interpleader: row.claim_activity === 'interpleader'});
  const base = {state, saleType, net: n.net, fee, assignment, note: APPROACH_NOTE, route, cardBadge: route.badge};
  const claimed = row.claim_status === 'already_claimed_or_active';
  if (claimed) return {...base, cardBadge: null, id: 'diy', badge: 'Let owner claim', title: 'DIY / Low-Margin Walk-Away ("Let Owner Claim Directly")',
    reason: 'The clerk docket shows claim or disbursement activity, so skip-trace credits and filing fees are unlikely to pay off.'};
  if (n.gross !== null && n.liens.total > n.gross) return {...base, cardBadge: null, id: 'diy', badge: 'Let owner claim', title: 'DIY / Low-Margin Walk-Away ("Let Owner Claim Directly")',
    reason: 'Open liens (' + fmtUsd(n.liens.total) + ') exceed the gross surplus (' + fmtUsd(n.gross) + '), so little or nothing may reach the owner.'};
  if (n.net === null) return {...base, id: 'verify', badge: 'Verify first', title: 'Verify the numbers first',
    reason: 'The sale amount or judgment is missing, so the net surplus can’t be estimated yet.'};
  if (n.net < 2500) return {...base, cardBadge: null, id: 'diy', badge: 'Let owner claim', title: 'DIY / Low-Margin Walk-Away ("Let Owner Claim Directly")',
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
