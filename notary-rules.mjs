// Default independent notary partner + county signing rules for printed claim
// packets and signing instruction sheets. Pure functions are unit-tested; the
// bottom block self-wires the editable form section when loaded in a browser.
// SQPR does not provide or appoint notaries: these are editable defaults only.

export const DEFAULT_NOTARY = {
  company: 'TIP Notary Specialists',
  contact: 'Latasha Murphy',
  phone: '863-220-1187',
  email: 'info@tipnotaryspecialists.com',
  notes: 'Independent impartial notary (separate from coordination role). On-site prep & document scanning; additional witnesses available ($35 per additional witness); bulk discounts available for repeat signings; remote online notarization (RON) available where permitted.'
};

export const POLK_SIGNING_RULE = 'In-person mobile notary required — Polk County does not allow remote online notarization (RON).';
export const RON_SIGNING_RULE = 'In-person mobile or remote online notarization (RON) available (verify county clerk acceptance before scheduling).';

export function normalizeCounty(value) {
  return String(value || '').trim().toLowerCase().replace(/,\s*[a-z]{2}$/, '').replace(/\s+county$/, '').trim();
}

export function signingRule(county) {
  return normalizeCounty(county) === 'polk' ? POLK_SIGNING_RULE : RON_SIGNING_RULE;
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

// Printable block for generated packet drafts / signing instruction sheets.
// contenteditable so last-minute corrections can be made before printing.
export function notarySectionHtml(notary, county) {
  const n = mergeNotary(notary);
  return `<div class="signing-instructions" contenteditable="true"><h3>Signing instructions &amp; independent notary</h3>
    <p style="border:2px solid #111;padding:8px"><b>${escHtml(signingRule(county))}</b></p>
    <table><tr><td>Company</td><td>${escHtml(n.company)}</td></tr>
    <tr><td>Contact</td><td>${escHtml(n.contact)}</td></tr>
    <tr><td>Phone</td><td>${escHtml(n.phone)}</td></tr>
    <tr><td>Email</td><td>${escHtml(n.email)}</td></tr>
    <tr><td>Notes</td><td>${escHtml(n.notes)}</td></tr></table>
    <p class="small">Independent professional — SQPR does not provide, appoint or endorse notaries. You select, hire and pay the notary independently; verify licensing, fees and county clerk acceptance before scheduling.</p></div>`;
}

export const NOTARY_STORAGE_KEY = 'rdp_notary_v1';

// ---- Browser wiring: populate + persist the editable form section ----
if (typeof window !== 'undefined' && typeof document !== 'undefined') {
  const readOverrides = () => {
    try { return JSON.parse(localStorage.getItem(NOTARY_STORAGE_KEY) || '{}'); } catch { return {}; }
  };
  const current = () => mergeNotary(readOverrides());
  const fields = {notaryCompany: 'company', notaryContact: 'contact', notaryPhone: 'phone', notaryEmail: 'email', notaryNotes: 'notes'};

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

  window.ddNotary = {DEFAULT_NOTARY, signingRule, mergeNotary, notarySectionHtml, current};
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', wireNotaryForm);
  else wireNotaryForm();
}
