// Default independent notary partner + county signing rules for printed claim
// packets, signing sheets and notary worksheets. Pure functions are unit-tested;
// the bottom block self-wires the editable form section when loaded in a browser.
// APPROVED PUBLIC WORDING: zero prices, zero street address — private planning
// rates live only in the owner-only partner_notes table, never in static assets.

export const DEFAULT_NOTARY = {
  company: 'TIP Notary Specialists',
  contact: 'Latasha Murphy',
  phone: '863-220-1187',
  email: 'info@tipnotaryspecialists.com',
  website: 'https://tipnotaryspecialists.com',
  services: 'Mobile notary and Remote Online Notarization (where accepted). Please contact TIP Notary Specialists directly for a quote and availability.',
  notes: 'Independent, impartial notary, separate from SQPR Field Solutions LLC. Cannot give legal advice, prepare documents, or advise on how to complete forms. You are free to use any notary you choose.'
};

export const POLK_SIGNING_RULE = 'The Polk County Clerk of Court does not accept remote online notarization (RON) for the "Claim to Surplus Proceeds of a Tax Deed Sale" form. Wet signatures are required; the document must be signed in person before a notary.';
export const RON_SIGNING_RULE = 'Mobile or RON where accepted by the county clerk.';

export function normalizeCounty(value) {
  return String(value || '').trim().toLowerCase().replace(/,\s*[a-z]{2}$/, '').replace(/\s+county$/, '').trim();
}

export function signingRule(county) {
  return normalizeCounty(county) === 'polk' ? POLK_SIGNING_RULE : RON_SIGNING_RULE;
}

export const POLK_SERVICES = 'Mobile notary (in person). Please contact TIP Notary Specialists directly for a quote and availability.';

// County-aware Services line: Polk County does not allow RON, so the public
// wording must not offer it there. A user override of the services text wins.
export function servicesLine(notary, county) {
  const override = String((notary && notary.services) ?? '').trim();
  if (override && override !== DEFAULT_NOTARY.services && override !== POLK_SERVICES) return override;
  return normalizeCounty(county) === 'polk' ? POLK_SERVICES : DEFAULT_NOTARY.services;
}

export function mergeNotary(overrides) {
  const out = {...DEFAULT_NOTARY};
  if (overrides && typeof overrides === 'object') {
    for (const key of Object.keys(DEFAULT_NOTARY)) {
      const value = String(overrides[key] ?? '').trim();
      if (value) out[key] = value;
    }
  }
  return out;
}

function escHtml(value) {
  return String(value ?? '').replace(/[&<>"']/g, c => ({'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'}[c]));
}

// The exact approved public wording, line for line. No prices, no street address.
export function approvedNotaryLines(notary, county) {
  const n = mergeNotary(notary);
  return [
    'Independent Notary Option: ' + n.company,
    'Contact: ' + n.contact + ' | ' + n.phone + ' | ' + n.email,
    'Website: ' + n.website,
    'Services: ' + servicesLine(notary, county),
    'Notes: ' + n.notes
  ];
}

// Printable block for generated packet drafts / signing sheets / worksheets.
// contenteditable so last-minute corrections can be made before printing.
export function notarySectionHtml(notary, county) {
  const n = mergeNotary(notary);
  const lines = approvedNotaryLines(notary, county).map(escHtml);
  // the Website line links directly — no redirect wrapper
  lines[2] = `Website: <a href="${escHtml(n.website)}">${escHtml(n.website)}</a>`;
  return `<div class="signing-instructions" contenteditable="true"><h3>Signing instructions &amp; independent notary</h3>
    <p style="border:2px solid #111;padding:8px"><b>${escHtml(signingRule(county))}</b></p>
    <p>${lines.join('<br>')}</p></div>`;
}

// Plain-text version of the same block for worksheets bundled inside the .zip export.
export function notarySectionText(notary, county) {
  return ['SIGNING INSTRUCTIONS & INDEPENDENT NOTARY', signingRule(county), '', ...approvedNotaryLines(notary, county)].join('\r\n');
}


// Printable Claim Worksheet & Cover Sheet pre-filled for one case — the notary
// packet cover. Works identically for clerk CSV rows and manually entered cases.
// Zero prices, zero notary street address: the approved public wording only.
export function notaryWorksheetHtml({county = '', clerkAddress = '', owner = '', mailing = '', caseNo = '', parcel = '', saleDate = '', surplus = '', notary = {}} = {}) {
  const rows = [
    ['County clerk destination', String(clerkAddress || '').replace(/\n/g, '<br>') || '____________'],
    ['Former owner name(s)', owner || '____________'],
    ['Owner mailing address', mailing || '____________'],
    ['Certificate / case number', caseNo || '____________'],
    ['Parcel ID', parcel || '____________'],
    ['Sale date', saleDate || '____________'],
    ['Reported surplus balance', surplus || '____________']
  ];
  return `<!doctype html><html><head><meta charset="utf-8"><title>Claim Worksheet &amp; Cover Sheet — ${escHtml(county)} County</title><style>body{font-family:Georgia,serif;max-width:780px;margin:24px auto;padding:0 18px;line-height:1.45;color:#111}h1{font-size:20px;text-align:center}h3{font-size:15px;margin:16px 0 4px}table{border-collapse:collapse;width:100%}td{border:1px solid #999;padding:6px;vertical-align:top}td:first-child{width:34%;font-weight:bold}.small{font-size:12px}@media print{.noprint{display:none}}</style></head><body>
  <h1>Claim Worksheet &amp; Cover Sheet</h1>
  <p class="small" style="text-align:center">${escHtml(county)} County · prepared ${new Date().toLocaleDateString()} — verify the balance, deadlines and claim requirements with the clerk before filing. A reported balance does not establish entitlement.</p>
  <table>${rows.map(([k, v]) => `<tr><td>${k}</td><td>${typeof v === 'string' && v.includes('<br>') ? v : escHtml(v)}</td></tr>`).join('')}</table>
  <h3>Worksheet — signing appointment</h3>
  <table><tr><td>Signer name(s)</td><td>____________</td></tr><tr><td>Signer phone</td><td>____________</td></tr><tr><td>Signing date &amp; time</td><td>____________</td></tr><tr><td>Signing location</td><td>____________</td></tr><tr><td>Government ID type verified</td><td>____________</td></tr></table>
  ${notarySectionHtml(notary, county)}
  <p class="small noprint"><button onclick="print()">Print or save as PDF</button></p></body></html>`;
}

export const NOTARY_STORAGE_KEY = 'rdp_notary_v1';

// ---- Browser wiring: populate + persist the editable form section ----
if (typeof window !== 'undefined' && typeof document !== 'undefined') {
  const readOverrides = () => {
    try { return JSON.parse(localStorage.getItem(NOTARY_STORAGE_KEY) || '{}'); } catch { return {}; }
  };
  const current = () => mergeNotary(readOverrides());
  const fields = {notaryCompany: 'company', notaryContact: 'contact', notaryPhone: 'phone', notaryEmail: 'email', notaryWebsite: 'website', notaryServices: 'services', notaryNotes: 'notes'};

  function wireNotaryForm() {
    const form = document.getElementById('ddDocForm');
    const box = document.getElementById('ddNotaryDetails');
    if (!form || !box) return;
    const values = current();
    for (const [input, key] of Object.entries(fields)) {
      const el = form.elements[input];
      if (el && !el.value) el.value = values[key];
    }
    const save = () => {
      const overrides = {};
      for (const [input, key] of Object.entries(fields)) {
        const value = String(form.elements[input]?.value ?? '').trim();
        if (value && value !== DEFAULT_NOTARY[key]) overrides[key] = value;
      }
      try {
        if (Object.keys(overrides).length) localStorage.setItem(NOTARY_STORAGE_KEY, JSON.stringify(overrides));
        else localStorage.removeItem(NOTARY_STORAGE_KEY);
      } catch { /* storage unavailable */ }
    };
    const banner = document.getElementById('ddSignRule');
    const updateBanner = () => {
      if (!banner) return;
      banner.textContent = signingRule(form.elements.county?.value || '');
    };
    box.addEventListener('input', save);
    form.addEventListener('input', updateBanner);
    const typeSelect = document.getElementById('ddDocType');
    const updateVisibility = () => {
      const claimDocs = ['surplusAgreement', 'flTaxDeedClaim', 'surplusPoa'];
      box.classList.toggle('hidden', !claimDocs.includes(typeSelect?.value || 'surplusAgreement'));
    };
    typeSelect?.addEventListener('change', updateVisibility);
    updateBanner();
    updateVisibility();
  }

  window.ddNotary = {DEFAULT_NOTARY, POLK_SERVICES, signingRule, servicesLine, mergeNotary, notarySectionHtml, notarySectionText, approvedNotaryLines, notaryWorksheetHtml, current};
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', wireNotaryForm);
  else wireNotaryForm();
}
