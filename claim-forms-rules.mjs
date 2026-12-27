// Official Claim Form library: pure helpers shared by the Documents UI and the claim packet ZIP builder.
export const CLAIM_TYPES = {tax_deed: 'Tax deed surplus', foreclosure: 'Foreclosure surplus', state_unclaimed: 'State unclaimed funds'};
export const FORM_BUCKET = 'claim-forms';

export const formPath = (userId, state, county, claimType) =>
  `${userId}/${state}/${String(county).replace(/[^A-Za-z0-9 _-]/g, '')}/${claimType}.pdf`;

/** Best uploaded form row for a case: exact county first, then the STATEWIDE fallback. Rows without an uploaded PDF never match. */
export function pickForm(rows, state, county, claimType, userId = null) {
  const norm = s => String(s || '').trim().toLowerCase();
  const eligible = (rows || []).filter(r => r.path && r.state === state && r.claim_type === claimType);
  // A subscriber's own upload always wins over the shared catalog copy of the same slot.
  const mine = [...eligible].sort((a, b) => (b.owner_id && b.owner_id === userId ? 1 : 0) - (a.owner_id && a.owner_id === userId ? 1 : 0));
  return mine.find(r => norm(r.county) === norm(county)) || mine.find(r => norm(r.county) === 'statewide') || null;
}

/** Every slot that should be shown for a case-independent library view, merged from seeded + user rows. */
export function mergeSlots(rows, userId = null) {
  const slots = new Map();
  const rank = r => (r.owner_id && r.owner_id === userId ? 2 : r.owner_id ? 1 : 0) * 10 + (r.path ? 1 : 0);
  for (const r of rows || []) {
    const key = [r.state, r.county, r.claim_type].join('|');
    const cur = slots.get(key);
    if (!cur || rank(r) >= rank(cur)) slots.set(key, r);
  }
  return [...slots.values()].sort((a, b) => [a.state, a.county, a.claim_type].join('|').localeCompare([b.state, b.county, b.claim_type].join('|')));
}

export function caseState(row) {
  if (/^[A-Z]{2}$/.test(String(row?.state || ''))) return row.state;
  const m = String(row?.c || '').match(/, ([A-Z]{2})$/);
  if (m) return m[1];
  return 'FL';
}
export function caseCounty(row) {
  return String(row?.c || '').replace(/, [A-Z]{2}$/, '').trim();
}
export function caseClaimType(row) {
  return /foreclosure/i.test(String(row?.saleType || row?.sale_type || '')) ? 'foreclosure' : 'tax_deed';
}
/** The checklist item that represents the official claim form, per approach checklist shape. */
export function claimFormItemId(approach) {
  const items = approach?.checklist || [];
  const hit = items.find(i => i.id === 'affidavit') || items.find(i => i.id === 'claim_form') || items.find(i => /claim form/i.test(i.label || ''));
  return hit?.id || null;
}
export const officialFormName = (state, county) =>
  `Official-Claim-Form-${String(county === 'STATEWIDE' ? state + '-STATEWIDE' : county).replace(/[^A-Za-z0-9]+/g, '-')}.pdf`;
