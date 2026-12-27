'use strict';
// Day-1 onboarding: branding for signing links and Lob mail, default county, the blank-form vs
// per-case notice explanation, and a sample tax deed surplus card for credit-free previews.
const ONBOARD_KEY = 'rdp_onboard_done_v1';
const SAMPLE_COUNTY_KEY = 'rdp_default_county';

function onboardBrandMissing() {
  try {
    if (typeof ddBrand !== 'function') return false;
    const b = ddBrand();
    return ['company', 'agent', 'phone', 'email', 'address'].some(k => !String(b[k] || '').trim());
  } catch { return false; }
}

function onboardSampleIndex() {
  return typeof surplus !== 'undefined' ? surplus.findIndex(r => r.demo && r.caseNo === 'SAMPLE-TD-001') : -1;
}

window.onboardLoadSample = function () {
  let index = onboardSampleIndex();
  if (index < 0) {
    surplus.push({
      a: 'Sample — Tax Deed Surplus', c: 'Polk', caseNo: 'SAMPLE-TD-001', owner: 'SAMPLE OWNER',
      sale: 45250, debt: 12000, auction: '2026-01-15', saleType: 'Tax deed', demo: true, test: true,
      claimStage: 'Researching', rule: 'review', source: 'Sample record for training — not a real case',
    });
    save();
    index = onboardSampleIndex();
    try { render(); } catch {}
  }
  window.v7OpenDeal?.('surplus', index);
};

async function onboardRender() {
  const host = document.getElementById('onboardHost');
  if (!host) return;
  const signed = typeof cloudSession !== 'undefined' && !!cloudSession;
  if (!signed || localStorage.getItem(ONBOARD_KEY) === '1' || !onboardBrandMissing()) { host.innerHTML = ''; return; }
  const sample = onboardSampleIndex() >= 0;
  host.innerHTML = `<section class="card onboard-card" aria-label="Day 1 setup">
   <h3>Day 1 setup — 3 quick steps</h3>
   <ol class="onboard-steps">
    <li><b>Your signing &amp; mailing identity.</b> Used on e-sign links and Lob return addresses.
     <form id="onboardBrandForm" class="onboard-form">
      <input name="company" placeholder="Legal company name" aria-label="Legal company name" required>
      <input name="agent" placeholder="Signer name" aria-label="Signer name" required>
      <div class="row"><input name="phone" placeholder="Business phone" aria-label="Business phone" required><input name="email" type="email" placeholder="Business email" aria-label="Business email" required></div>
      <input name="address" placeholder="Postal return address (for letters)" aria-label="Postal return address" required>
      <button class="btn" type="submit">Save identity</button>
     </form></li>
    <li><b>Default active county.</b> <label class="onboard-county">County <select id="onboardCounty"><option>Polk</option><option>Orange</option><option>Leon</option></select></label></li>
    <li><b>How the clerk forms work.</b> <span class="small">Blank clerk PDFs (Leon, Polk) auto-attach into your claim packet ZIP once uploaded. Orange County has no blank form — each case uses its own per-case notice packet from the comptroller's <i>View Images</i> page, so attach that screenshot/PDF under the checklist instead.</span></li>
   </ol>
   <div class="onboard-sample card">
    <b>Sample — Tax Deed Surplus</b>
    <p class="small">Read-only practice card: preview Review &amp; Apply, the Claim Packet Checklist and the .zip export. Nothing here costs lookup credits.</p>
    <button type="button" class="btn ghost" onclick="onboardLoadSample()">${sample ? 'Open the sample case' : 'Add &amp; open the sample case'}</button>
   </div>
   <div class="row" style="margin-top:8px"><button type="button" class="btn ghost" id="onboardDismiss">Dismiss — my workspace is already set up</button><p class="small" id="onboardMsg" role="status"></p></div>
  </section>`;
  const county = host.querySelector('#onboardCounty');
  county.value = localStorage.getItem(SAMPLE_COUNTY_KEY) || 'Polk';
  county.addEventListener('change', () => {
    localStorage.setItem(SAMPLE_COUNTY_KEY, county.value);
    window.flClerk?.setCounty?.(county.value);
    const msg = host.querySelector('#onboardMsg');
    if (msg) msg.textContent = county.value + ' is now your default county on Find Deals.';
  });
  host.querySelector('#onboardDismiss').addEventListener('click', () => { localStorage.setItem(ONBOARD_KEY, '1'); onboardRender(); });
  host.querySelector('#onboardBrandForm').addEventListener('submit', async e => {
    e.preventDefault();
    const msg = host.querySelector('#onboardMsg');
    const form = e.target, b = typeof ddBrand === 'function' ? ddBrand() : {};
    for (const key of ['company', 'agent', 'phone', 'email', 'address']) b[key] = form.elements[key].value.trim();
    if (b.email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(b.email)) { msg.textContent = 'Enter a valid email address.'; return; }
    try {
      localStorage.setItem('rdp_brand_v1', JSON.stringify(b));
      if (typeof ddApplyBrand === 'function') ddApplyBrand();
      const extra = typeof ddBrandPush === 'function' ? await ddBrandPush(b).catch(err => ' Cloud save failed: ' + err.message) : '';
      msg.textContent = 'Identity saved.' + (extra || '');
      if (!onboardBrandMissing()) { localStorage.setItem(ONBOARD_KEY, '1'); setTimeout(onboardRender, 1800); }
    } catch (err) { msg.textContent = err.message; }
  });
}

document.addEventListener('DOMContentLoaded', onboardRender);
// Re-evaluate after sign-in/out and renders; cheap no-op when hidden.
if (typeof window !== 'undefined') {
  window.addEventListener('rdp:signed-in', onboardRender);
  setInterval(() => { const host = document.getElementById('onboardHost'); if (host && !host.innerHTML && typeof cloudSession !== 'undefined' && cloudSession && onboardBrandMissing() && localStorage.getItem(ONBOARD_KEY) !== '1') onboardRender(); }, 4000);
}
