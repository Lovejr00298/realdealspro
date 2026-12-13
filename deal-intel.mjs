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
