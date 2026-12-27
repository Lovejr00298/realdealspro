// Official Claim Forms library in Documents: seeded jurisdiction slots backed by private Supabase Storage,
// upload/replace, source links, last_verified metadata, and the lookup the claim packet ZIP uses.
import {CLAIM_TYPES, FORM_BUCKET, formPath, pickForm, mergeSlots, caseState, caseCounty, caseClaimType} from './claim-forms-rules.mjs?v=2';

const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'}[c]));
const signedIn = () => { try { return !!cloudSession?.access_token; } catch { return false; } };

async function storageFetch(path, options = {}) {
  await cloudRefresh();
  const r = await fetch(CLOUD_URL + path, {signal: AbortSignal.timeout(45000), ...options, headers: {apikey: CLOUD_KEY, Authorization: 'Bearer ' + cloudSession.access_token, ...options.headers}});
  if (!r.ok) { let msg = 'Cloud storage request failed.'; try { const j = await r.json(); msg = j?.error || j?.message || msg; } catch {} throw Error(msg); }
  return r.json().catch(() => null);
}
async function uploadForm(slot, file) {
  const path = formPath(cloudSession.user.id, slot.state, slot.county, slot.claim_type);
  await storageFetch(`/storage/v1/object/${FORM_BUCKET}/${path}`, {method: 'POST', headers: {'Content-Type': file.type || 'application/pdf', 'x-upsert': 'true'}, body: file});
  return path;
}
async function formBytes(path) {
  const sign = await storageFetch(`/storage/v1/object/sign/${FORM_BUCKET}/${path}`, {method: 'POST', headers: {'Content-Type': 'application/json'}, body: JSON.stringify({expiresIn: 300})});
  const rel = sign?.signedURL || sign?.signedUrl;
  if (!rel) throw Error('Could not prepare the form download.');
  const r = await fetch(/^https?:\/\//.test(rel) ? rel : CLOUD_URL + (rel.startsWith('/storage/v1') ? '' : '/storage/v1') + rel, {signal: AbortSignal.timeout(45000)});
  if (!r.ok) throw Error('Could not download the official form.');
  return new Uint8Array(await r.arrayBuffer());
}

let cache = null, cacheAt = 0;
async function rows(force = false) {
  if (!signedIn()) return [];
  if (!force && cache && Date.now() - cacheAt < 15000) return cache;
  try {
    cache = await cloudRequest('/rest/v1/claim_form_library?select=id,owner_id,state,county,claim_type,path,source_url,last_verified,note,uploaded_at,is_global_catalog&order=state,county');
    cacheAt = Date.now();
    return cache;
  } catch { return cache || []; }
}

/** The official form row (with an uploaded PDF) for a case — exact county first, then STATEWIDE. Null when nothing is uploaded yet. */
window.claimFormFor = async function (row) {
  if (!signedIn()) return null;
  const all = await rows();
  return pickForm(all, caseState(row), caseCounty(row), caseClaimType(row), cloudSession?.user?.id || null);
};
window.claimFormBytes = formBytes;

async function saveSlot(slot, fields) {
  const mine = slot.owner_id && slot.id && slot.owner_id === cloudSession?.user?.id;
  if (mine) {
    await cloudRequest('/rest/v1/claim_form_library?id=eq.' + slot.id, {method: 'PATCH', headers: {Prefer: 'return=minimal'}, body: JSON.stringify(fields)});
  } else {
    await cloudRequest('/rest/v1/claim_form_library', {method: 'POST', headers: {Prefer: 'return=minimal'}, body: JSON.stringify({
      owner_id: cloudSession.user.id, state: slot.state, county: slot.county, claim_type: slot.claim_type,
      source_url: slot.source_url || null, note: slot.note || null, ...fields,
    })});
  }
  cache = null;
}

let currentSlots = [], currentBox = null, isAdmin = null;
async function catalogAdmin() {
  if (isAdmin !== null) return isAdmin;
  try {
    const rows = await cloudRequest('/rest/v1/catalog_admins?select=user_id');
    isAdmin = Array.isArray(rows) && rows.some(r => r.user_id === cloudSession?.user?.id);
  } catch { isAdmin = false; }
  return isAdmin;
}
async function renderLibrary(box) {
  if (!signedIn()) { box.innerHTML = '<h3>Official Claim Forms</h3><p class="small">Sign in to use the claim form library.</p>'; return; }
  box.innerHTML = '<h3>Official Claim Forms</h3><p class="small" role="status">Loading the form library…</p>';
  const all = await rows(true), slots = mergeSlots(all, cloudSession?.user?.id || null);
  currentSlots = slots;
  if (!slots.length) { box.innerHTML = '<h3>Official Claim Forms</h3><p class="small">The form library could not be loaded. Check your connection and try again.</p>'; return; }
  const label = s => `${esc(s.state)} — ${s.county === 'STATEWIDE' ? 'Statewide' : esc(s.county) + ' County'} · ${esc(CLAIM_TYPES[s.claim_type] || s.claim_type)}`;
  const admin = await catalogAdmin();
  const mine = s => s.owner_id && s.owner_id === cloudSession?.user?.id;
  box.innerHTML = `<h3>Official Claim Forms</h3>
   <p class="small">Upload each county's official claim PDF once; the claim packet ZIP then attaches it automatically to the <i>Clerk Surplus Affidavit / claim form</i> checklist slot, falling back to the statewide form when no county PDF exists. Files stay in your private cloud folder. Slots marked <b>Shared catalog</b> are blank government PDFs the workspace owner published read-only for every subscriber.</p>
   <div class="cf-slots">${slots.map((s, i) => `<div class="cf-slot" data-cf="${i}">
     <div class="cf-slot-head"><b>${label(s)}</b>${s.path ? ' <span class="pill surplus">PDF uploaded</span>' : ' <span class="pill cold">No PDF yet</span>'}${s.is_global_catalog ? ' <span class="pill cold cf-catalog-pill">Shared catalog</span>' : ''}</div>
     ${s.note ? `<p class="small">${esc(s.note)}</p>` : ''}
     ${s.is_global_catalog && !mine(s) ? '<p class="small">Blank clerk form shared with all subscribers — download it as-is, or upload your own PDF to override it just for your account.</p>' : ''}
     ${admin && mine(s) ? `<label class="small cf-share"><input type="checkbox" data-cf-share="${i}"${s.is_global_catalog ? ' checked' : ''}> Share this blank form read-only with all subscribers</label>` : ''}
     <div class="cf-slot-meta small">
       ${s.source_url ? `<a href="${esc(s.source_url)}" target="_blank" rel="noopener noreferrer">Official source ↗</a>` : ''}
       ${s.uploaded_at ? ' · uploaded ' + esc(new Date(s.uploaded_at).toLocaleDateString('en-US')) : ''}
     </div>
     <div class="cf-slot-actions">
       <label class="fl-attach">${s.path ? 'Replace PDF' : 'Upload PDF'}<input type="file" accept="application/pdf,image/jpeg,image/png,image/webp" data-cf-upload="${i}" aria-label="Upload form for ${label(s)}"></label>
       ${s.path ? `<button type="button" class="btn ghost" data-cf-download="${i}">Download</button>` : ''}
       <label class="small cf-verified">Last verified <input type="date" data-cf-verified="${i}" value="${esc(s.last_verified || '')}" aria-label="Last verified date for ${label(s)}"></label>
     </div></div>`).join('')}</div>
   <details class="cf-add"><summary>+ Add claim form slot</summary>
    <form id="cfAddForm" class="cf-add-form">
     <div class="row">
      <label>State <input id="cfAddState" maxlength="2" placeholder="FL" required></label>
      <label>County <input id="cfAddCounty" placeholder="Leon or STATEWIDE" required></label>
      <label>Claim type <select id="cfAddType"><option value="tax_deed">Tax deed surplus</option><option value="foreclosure">Foreclosure surplus</option><option value="state_unclaimed">State unclaimed funds</option></select></label>
     </div>
     <div class="row">
      <label class="cf-add-wide">Official source URL (optional) <input id="cfAddSource" type="url" placeholder="https://county-clerk.example/forms"></label>
     </div>
     <button type="submit" class="btn">Add slot</button>
    </form>
   </details>
   <p class="small cf-out" role="status"></p>`;
}

function bindLibrary(box) {
  if (box.dataset.bound) return;
  box.dataset.bound = '1';
  const out = () => box.querySelector('.cf-out');
  box.addEventListener('change', async e => {
    const share = e.target.dataset?.cfShare;
    if (share !== undefined && share != null) {
      const slot = currentSlots[Number(share)];
      try { await saveSlot(slot, {is_global_catalog: !!e.target.checked}); if (out()) out().textContent = e.target.checked ? 'Shared read-only with all subscribers as a blank catalog form.' : 'Catalog sharing removed — the PDF is private to your account again.'; await renderLibrary(box); }
      catch (err) { e.target.checked = !e.target.checked; if (out()) out().textContent = 'Could not change sharing: ' + err.message; }
      return;
    }
    const up = e.target.dataset?.cfUpload, ver = e.target.dataset?.cfVerified;
    if (ver !== undefined && ver != null) {
      const slot = currentSlots[Number(ver)];
      try { await saveSlot(slot, {last_verified: e.target.value || null}); if (out()) out().textContent = 'Verification date saved.'; } catch (err) { if (out()) out().textContent = 'Could not save the date: ' + err.message; }
      return;
    }
    if (up === undefined || up == null) return;
    const file = e.target.files?.[0], slot = currentSlots[Number(up)];
    if (!file) return;
    if (file.size > 10 * 1024 * 1024) { if (out()) out().textContent = 'The file is over 10 MB.'; e.target.value = ''; return; }
    if (out()) out().textContent = 'Uploading…';
    try {
      const path = await uploadForm(slot, file);
      await saveSlot(slot, {path, uploaded_at: new Date().toISOString(), last_verified: slot.last_verified || new Date().toISOString().slice(0, 10)});
      await renderLibrary(box);
      if (out()) out().textContent = `${file.name} uploaded — it now auto-attaches to matching claim packets.`;
    } catch (err) { if (out()) out().textContent = 'Upload failed: ' + err.message; }
    e.target.value = '';
  });
  box.addEventListener('submit', async e => {
    if (e.target.id !== 'cfAddForm') return;
    e.preventDefault();
    const state = box.querySelector('#cfAddState').value.trim().toUpperCase();
    const county = box.querySelector('#cfAddCounty').value.trim().replace(/\s+/g, ' ').replace(/^\w|\s\w/g, c => c.toUpperCase());
    const claimType = box.querySelector('#cfAddType').value;
    const source = box.querySelector('#cfAddSource').value.trim();
    const err = !/^[A-Z]{2}$/.test(state) ? 'State must be the 2-letter code, e.g. FL.'
      : !county ? 'County is required — use STATEWIDE for a statewide form.'
      : source && !/^https:\/\//.test(source) ? 'The source URL must start with https://'
      : !CLAIM_TYPES[claimType] ? 'Pick a claim type.' : '';
    if (err) { if (out()) out().textContent = err; return; }
    const key = county.toUpperCase() === 'STATEWIDE' ? 'STATEWIDE' : county;
    if (currentSlots.some(x => x.state === state && x.county.toLowerCase() === key.toLowerCase() && x.claim_type === claimType)) {
      if (out()) out().textContent = 'That slot already exists — use its Upload / Replace control above.'; return;
    }
    try {
      await cloudRequest('/rest/v1/claim_form_library', {method: 'POST', headers: {Prefer: 'return=minimal'}, body: JSON.stringify({
        owner_id: cloudSession.user.id, state, county: key, claim_type: claimType, source_url: source || null,
      })});
      cache = null;
      await renderLibrary(box);
      if (out()) out().textContent = `${state} — ${key} · ${CLAIM_TYPES[claimType]} slot added. Upload its PDF whenever you have it.`;
    } catch (err2) { if (out()) out().textContent = 'Could not add the slot: ' + err2.message; }
  });
  box.addEventListener('click', async e => {
    const dl = e.target.closest('[data-cf-download]');
    if (!dl) return;
    const slot = currentSlots[Number(dl.dataset.cfDownload)];
    dl.disabled = true;
    try {
      const bytes = await formBytes(slot.path);
      const url = URL.createObjectURL(new Blob([bytes], {type: 'application/pdf'}));
      const a = document.createElement('a'); a.href = url; a.download = slot.path.split('/').pop(); document.body.append(a); a.click(); a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 60000);
    } catch (err) { if (out()) out().textContent = err.message; }
    dl.disabled = false;
  });
}

const mount = () => {
  const host = document.getElementById('view-contracts');
  if (!host || document.getElementById('claimFormLibrary')) return;
  const box = document.createElement('section');
  box.id = 'claimFormLibrary';
  host.append(box);
  bindLibrary(box);
  renderLibrary(box);
};
if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', mount); else mount();
document.addEventListener('rdp:navigate', () => { const b = document.getElementById('claimFormLibrary'); if (b && !document.getElementById('view-contracts').classList.contains('hidden')) renderLibrary(b); });
