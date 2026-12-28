'use strict';
// Company fee defaults per subscriber: local immediately, synced to tenants.fee_defaults
// when signed in so they follow the subscriber across devices.
const FEE_KEY = 'rdp_fee_defaults_v1';

function feeReadLocal() {
  try { return JSON.parse(localStorage.getItem(FEE_KEY) || 'null') || {}; } catch { return {}; }
}

async function feeRules() {
  return import('./fee-rules.mjs?v=1');
}

async function feeDefaults() {
  const {mergeFeeDefaults} = await feeRules();
  return mergeFeeDefaults(feeReadLocal());
}

async function feeDefaultsPull() {
  if (typeof cloudSession === 'undefined' || !cloudSession) return;
  try {
    const [t] = await cloudRequest('/rest/v1/tenants?select=fee_defaults');
    if (t?.fee_defaults && Object.keys(t.fee_defaults).length) {
      localStorage.setItem(FEE_KEY, JSON.stringify(t.fee_defaults));
      feeFormFill();
    }
  } catch {}
}

async function feeDefaultsPush(raw) {
  if (typeof cloudSession === 'undefined' || !cloudSession) return '';
  try {
    await cloudRefresh();
    const rows = await cloudRequest('/rest/v1/tenants?owner_id=eq.' + encodeURIComponent(cloudSession.user.id), {method: 'PATCH', headers: {Prefer: 'return=representation'}, body: JSON.stringify({fee_defaults: raw})});
    return Array.isArray(rows) && rows.length ? ' Synced to your account.' : ' Saved on this device (no tenant row to sync).';
  } catch (e) { return ' Cloud sync failed: ' + e.message; }
}

function feeFormFill() {
  const form = document.getElementById('feeDefaultsForm');
  if (!form) return;
  feeDefaults().then(d => {
    for (const key of ['fl_taxdeed_low', 'fl_taxdeed_high', 'fl_foreclosure', 'out_of_state']) form.elements[key].value = d[key];
  });
}

async function feeDefaultsSave(event) {
  event.preventDefault();
  const {mergeFeeDefaults, FL_FORECLOSURE_CAP} = await feeRules();
  const form = event.target, out = document.getElementById('feeDefaultsStatus');
  const raw = {};
  for (const key of ['fl_taxdeed_low', 'fl_taxdeed_high', 'fl_foreclosure', 'out_of_state']) raw[key] = Number(form.elements[key].value);
  if (raw.fl_foreclosure > FL_FORECLOSURE_CAP) {
    out.textContent = `Florida judicial foreclosure assignments are hard-capped at ${FL_FORECLOSURE_CAP}% total compensation (Fla. Stat. § 45.033(3)(d)). Enter ${FL_FORECLOSURE_CAP}% or less — nothing was saved.`;
    form.elements.fl_foreclosure.focus();
    return;
  }
  const merged = mergeFeeDefaults(raw);
  localStorage.setItem(FEE_KEY, JSON.stringify(merged));
  out.textContent = 'Fee defaults saved.' + await feeDefaultsPush(merged);
}

document.addEventListener('DOMContentLoaded', feeFormFill);
if (typeof window !== 'undefined') window.feeDefaultsApi = {feeDefaults, feeDefaultsPull, feeFormFill, mergeRaw: feeReadLocal};
