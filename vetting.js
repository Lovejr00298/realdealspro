// Deal Details vetting: Scan screenshot / PDF with Review & Apply, split county portal buttons with spelling-variant chips,
// 30/14/7-day deadline alerts, and checklist file attachments bundled into a county-named claim packet ZIP.
import {portalLinks, nameVariants, deadlineAlert, scanPlan, scanSummary, zipFiles, packetName, packetEntryName, clerkAddressProblem, countyName} from './vetting-rules.mjs?v=2';
import {lastFirstName, isPlaceholderOwner} from './fl-clerk-core.mjs?v=4';

const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'}[c]));
const usd = n => '$' + Number(n || 0).toLocaleString('en-US', {minimumFractionDigits: 2, maximumFractionDigits: 2});
const drawerEl = () => document.getElementById('v7Drawer');
const linkedRecord = row => window.flClerk?.linked?.(row) || null;
const caseKeyOf = row => ['surplus', row.c, row.caseNo || row.a].join('|');
const say = text => { const m = drawerEl()?.querySelector('#v7DrawerMessage'); if (m) m.textContent = text; };
const copy = text => { try { navigator.clipboard?.writeText(text).catch(() => {}); } catch {} };
const SCAN_TYPES = ['image/png', 'image/jpeg', 'image/webp', 'image/gif', 'application/pdf'], MAX_FILES = 6, MAX_BYTES = 8 * 1024 * 1024;

function daysLeft(row, record) {
  const date = record?.escheat_deadline || (typeof deadlineOf === 'function' ? deadlineOf(row) : null);
  if (!date) return null;
  return Math.round((Date.parse(date) - Date.parse(todayEastern())) / 86400000);
}

function portalSection(row) {
  const links = portalLinks(row.c), owner = String(row.owner || ''), placeholder = isPlaceholderOwner(owner);
  const search = placeholder ? '' : lastFirstName(owner), variants = placeholder ? [] : nameVariants(owner), host = u => new URL(u).hostname.replace(/^www\./, '');
  const box = document.createElement('section'); box.className = 'v7-portals'; box.setAttribute('aria-label', 'County portals');
  box.innerHTML = `<h3>County portals</h3>
   <button type="button" class="btn v7-portal" data-portal="taxDeed">1. Tax Deed Case (TDA #)<small>${row.caseNo ? 'Copies ' + esc(row.caseNo) + ' · ' : ''}${links.taxDeed.web ? 'web search' : esc(host(links.taxDeed.url))}</small></button>
   <button type="button" class="btn v7-portal" data-portal="records">2. Official Records (Liens / Probate)<small>${search ? 'Copies ' + esc(search) + ' · ' : 'Owner not identified — scan the Parties tab first · '}${links.records.web ? 'web search' : esc(host(links.records.url))}</small></button>
   ${variants.length ? `<div class="v7-variants" aria-label="Spelling variants">${variants.map(v => `<button type="button" class="fl-chip v7-variant" data-copy="${esc(v.text)}" title="${esc(v.why)}" aria-label="Copy ${esc(v.text)} (${esc(v.why)})">${esc(v.text)}</button>`).join('')}</div>` : ''}`;
  box.addEventListener('click', e => {
    const p = e.target.closest('[data-portal]'), chip = e.target.closest('[data-copy]');
    if (chip) { copy(chip.dataset.copy); say(`Copied ${chip.dataset.copy}. Paste it into the Official Records name search.`); return; }
    if (!p) return;
    const text = p.dataset.portal === 'taxDeed' ? String(row.caseNo || '') : search;
    if (text) copy(text);
    window.open(links[p.dataset.portal].url, '_blank', 'noopener,noreferrer');
    say(text ? `Copied ${text}. Paste it into the ${p.dataset.portal === 'taxDeed' ? 'tax deed case' : 'Official Records name'} search.` : 'Opened the county search. Nothing was copied.');
  });
  return box;
}

document.addEventListener('rdp:deal-open', e => {
  const {kind, index} = e.detail; if (kind !== 'surplus') return;
  const row = surplus[Number(index)], d = drawerEl(); if (!row || !d) return;
  const body = d.querySelector('.v7-drawer-body'), record = linkedRecord(row);
  const alert = row.claim_status !== 'already_claimed_or_active' && deadlineAlert(daysLeft(row, record));
  if (alert) { const pill = document.createElement('span'); pill.className = 'pill ' + alert.cls; pill.textContent = alert.label; (body.querySelector(':scope > .pill') || body.firstChild).after(pill); }
  const staged = record?.worker_enrichment;
  const anchor = d.querySelector('.fl-packet') || d.querySelector('#v7DrawerMessage');
  if (staged) {
    const box = document.createElement('section'); box.className = 'v7-worker-staging';
    box.innerHTML = `<h3>County worker findings ready</h3><p class="small">Read-only county check ${staged.checked_at ? 'from ' + esc(new Date(staged.checked_at).toLocaleString('en-US', {timeZone: 'America/New_York'})) : ''}${staged.proof_path ? ' · proof screenshot attached' : ''}. Nothing has changed yet.</p><button type="button" class="btn" data-worker-review>Review worker findings</button>`;
    box.querySelector('[data-worker-review]').addEventListener('click', () => openWorkerReview(Number(index)));
    anchor?.before(box);
  }
  anchor?.before(portalSection(row));
  const bar = d.querySelector('.v7-drawer-actions');
  if (bar) { const b = document.createElement('button'); b.type = 'button'; b.className = 'btn'; b.textContent = 'Scan screenshot / PDF'; b.addEventListener('click', () => { if (requireWorkspace()) openScan(Number(index)); }); bar.append(b); }
});

async function scanApi(payload) {
  if (!cloudSession) throw Error('Sign in to scan documents.');
  if (navigator.onLine === false) throw Error('Reconnect to scan documents. Nothing was changed.');
  await cloudRefresh();
  return cloudRequest('/functions/v1/scan-docs', {method: 'POST', body: JSON.stringify(payload), signal: AbortSignal.timeout(150000)});
}
const readB64 = file => new Promise((res, rej) => { const r = new FileReader(); r.onload = () => res(String(r.result).split(',')[1] || ''); r.onerror = () => rej(Error('Could not read ' + file.name)); r.readAsDataURL(file); });

function openScan(index) {
  const row = surplus[index]; if (!row) return;
  drawerEl()?.close();
  document.getElementById('v7Scan')?.remove();
  const d = document.createElement('dialog'); d.id = 'v7Scan'; d.setAttribute('aria-label', 'Scan screenshot / PDF');
  d.innerHTML = `<h2>Scan screenshot / PDF</h2>
   <p class="small">${esc(row.c || '')}${row.caseNo ? ' · ' + esc(row.caseNo) : ''}. Add Tax Deed Parties, Overbid, DR-513 or Official Records pages — up to ${MAX_FILES} images or PDFs, 8 MB each. Nothing changes until you review and apply.</p>
   <label for="v7ScanFiles">Screenshots or PDFs</label><input id="v7ScanFiles" type="file" multiple accept="image/png,image/jpeg,image/webp,image/gif,application/pdf">
   <ul id="v7ScanList" class="small"></ul>
   <p id="v7ScanOut" class="small" role="status"></p>
   <div id="v7ScanReview"></div>
   <div class="v7-scan-actions"><button type="button" class="btn" id="v7ScanRun" disabled>Scan files</button><button type="button" class="btn ghost" id="v7ScanClose">Cancel</button></div>`;
  document.body.append(d); d.showModal();
  const $ = id => d.querySelector('#' + id), out = $('v7ScanOut');
  let ready = false, files = [];
  const back = () => { d.close(); d.remove(); window.v7OpenDeal?.('surplus', index); };
  $('v7ScanClose').addEventListener('click', back);
  d.addEventListener('cancel', e => { e.preventDefault(); back(); });
  scanApi({action: 'status'}).then(s => { ready = !!s?.configured; if (!ready) out.textContent = 'AI scanning isn’t connected yet. Add OPENAI_API_KEY in Supabase → Edge Functions → Secrets. Nothing was sent.'; $('v7ScanRun').disabled = !ready || !files.length; })
    .catch(err => { out.textContent = err.message; });
  $('v7ScanFiles').addEventListener('change', e => {
    files = [...e.target.files]; $('v7ScanReview').innerHTML = '';
    const bad = files.find(f => !SCAN_TYPES.includes(f.type)) || files.find(f => f.size > MAX_BYTES);
    const problem = files.length > MAX_FILES ? `Choose up to ${MAX_FILES} files.` : bad ? `${bad.name} ${SCAN_TYPES.includes(bad.type) ? 'is over 8 MB' : 'is not a PNG, JPG, WEBP, GIF or PDF'}.` : '';
    $('v7ScanList').innerHTML = files.map(f => `<li>${esc(f.name)} · ${(f.size / 1048576).toFixed(1)} MB</li>`).join('');
    if (problem) files = [];
    out.textContent = problem || (ready ? `${files.length} file${files.length === 1 ? '' : 's'} ready to scan.` : out.textContent);
    $('v7ScanRun').disabled = !ready || !files.length;
  });
  $('v7ScanRun').addEventListener('click', async () => {
    const run = $('v7ScanRun'); run.disabled = true; out.textContent = `Reading ${files.length} file${files.length === 1 ? '' : 's'}… this can take up to a minute.`;
    try {
      const payload = await Promise.all(files.map(async f => ({name: f.name, type: f.type, data: await readB64(f)})));
      const data = await scanApi({files: payload, context: {county: row.c, caseNo: row.caseNo, owner: row.owner}});
      if (!data?.extract) throw Error('The scanner returned no result. Nothing was changed.');
      out.textContent = ''; review(d, index, data.extract, files.length);
    } catch (err) { out.textContent = err.message; run.disabled = false; }
  });
}

async function proofInto(box, path) {
  if (!path) return;
  try {
    await cloudRefresh();
    const data = await cloudRequest('/storage/v1/object/sign/county-worker-proofs/' + path.split('/').map(encodeURIComponent).join('/'), {method: 'POST', body: JSON.stringify({expiresIn: 300})});
    const img = box.querySelector('.v7-proof img');
    if (img && data?.signedURL) img.src = CLOUD_URL + '/storage/v1' + data.signedURL;
  } catch { const p = box.querySelector('.v7-proof'); if (p) p.textContent = 'Proof screenshot is stored privately but could not be displayed here.'; }
}

function openWorkerReview(index) {
  const row = surplus[index], record = linkedRecord(row), staged = record?.worker_enrichment;
  if (!row || !staged) return;
  drawerEl()?.close();
  document.getElementById('v7Scan')?.remove();
  const d = document.createElement('dialog'); d.id = 'v7Scan'; d.setAttribute('aria-label', 'Review county worker findings');
  d.innerHTML = `<h2>County worker findings</h2><p class="small">${esc(row.c || '')}${row.caseNo ? ' · ' + esc(row.caseNo) : ''}. Read-only worker results are staged only. Nothing changes until you review and apply.</p><div id="v7ScanReview"></div><div class="v7-scan-actions"><button type="button" class="btn ghost" id="v7ScanClose">Cancel</button></div>`;
  document.body.append(d); d.showModal();
  const back = () => { d.close(); d.remove(); window.v7OpenDeal?.('surplus', index); };
  d.querySelector('#v7ScanClose').addEventListener('click', back);
  d.addEventListener('cancel', e => { e.preventDefault(); back(); });
  const extract = {...(staged.extract || {}), sunbiz: staged.sunbiz || null};
  review(d, index, extract, 0, {source: 'worker', staged});
}

function review(d, index, extract, fileCount, meta = {}) {
  const row = surplus[index], record = linkedRecord(row), plan = scanPlan(row, extract, {record});
  const box = d.querySelector('#v7ScanReview'), run = d.querySelector('#v7ScanRun');
  if (run) run.hidden = true;
  const docLine = i => `${i.doc} ${i.recorded || ''} ${i.ref || ''} ${i.amount != null ? usd(i.amount) : 'amount unknown'} ${i.party || ''}`.replace(/\s+/g, ' ').trim();
  const lien = plan.changes.find(c => c.id === 'liens');
  const st = meta.staged || {};
  box.innerHTML = `<h3>Review &amp; Apply</h3>
   ${meta.source === 'worker' ? `<p class="small"><b>Read-only worker evidence.</b> Checked ${st.checked_at ? esc(new Date(st.checked_at).toLocaleString('en-US', {timeZone: 'America/New_York'})) : 'recently'}${st.source_url ? ` · <a href="${esc(st.source_url)}" target="_blank" rel="noopener noreferrer">county source</a>` : ''}${st.notes ? '<br>' + esc(st.notes) : ''}</p>${st.proof_path ? '<figure class="v7-proof"><img alt="County portal proof screenshot"><figcaption class="small">Worker proof screenshot (private)</figcaption></figure>' : ''}` : ''}
   <p class="small">Nothing has changed yet. Untick anything you don’t want, then apply.</p>
   ${plan.changes.length ? `<ul class="v7-scan-changes">${plan.changes.map(c => `<li><label><input type="checkbox" data-scan-change="${c.id}" checked><span><b>${esc(c.label)}</b><br><span class="small">${esc(c.from)} → <b>${esc(c.to)}</b></span></span></label></li>`).join('')}</ul>`
      : '<p>No case fields need updating. Applying adds the scan summary to Case history.</p>'}
   ${lien ? `<details class="small"><summary>Documents found</summary><ul>${lien.audit.items.filter(c => lien.items.some(i => i.text === c.text)).map(c => `<li>${esc(docLine(c))} — ${c.after_sale ? 'recorded after the sale' : c.satisfied_by ? 'satisfied by ' + esc(c.satisfied_by) : 'open'}</li>`).join('')}${lien.items.filter(i => i.doc === 'SAT').map(i => `<li>${esc(docLine(i))}</li>`).join('')}</ul></details>` : ''}
   ${plan.notes.length ? `<ul class="small v7-scan-notes">${plan.notes.map(n => `<li>${esc(n)}</li>`).join('')}</ul>` : ''}
   <div class="v7-scan-actions"><button type="button" class="btn" id="v7ScanApply">${plan.changes.length ? 'Apply selected' : 'Add to Case history'}</button></div>`;
  if (meta.source === 'worker') proofInto(box, meta.staged?.proof_path);
  box.querySelector('#v7ScanApply').addEventListener('click', async () => {
    const ids = [...box.querySelectorAll('[data-scan-change]:checked')].map(i => i.dataset.scanChange);
    applyScan(index, plan, ids, fileCount, extract, meta.source || 'scan');
    if (meta.source === 'worker') await window.flClerk?.workerReviewed?.(linkedRecord(surplus[index]));
    d.close(); d.remove();
    window.v7OpenDeal?.('surplus', index);
    say(ids.length ? (meta.source === 'worker' ? 'Worker findings applied and logged in Case history.' : 'Scan applied and logged in Case history.') : 'Review summary logged in Case history. No fields were changed.');
  });
}

function applyScan(index, plan, ids, fileCount, extract, source = 'scan') {
  const pick = id => ids.includes(id) ? plan.changes.find(c => c.id === id) : null;
  const owner = pick('owner'), bal = pick('balance'), probate = pick('probate'), liens = pick('liens'), sunbiz = pick('sunbiz');
  const record = linkedRecord(surplus[index]);
  if (record) window.flClerk.applyScan(surplus[index], {owner: owner?.to || null, balance: bal ? bal.value : null, deceased: !!probate, probateCases: probate?.cases || [], liens: liens?.items || [], sunbiz: sunbiz?.sunbiz || null});
  const row = {...surplus[index]};
  if (owner) row.owner = owner.to;
  if (bal) { row.scanPrior = {sale: row.sale, debt: row.debt}; row.sale = bal.value; row.debt = 0; }
  if (probate) { row.deceased = true; if (probate.cases[0] && !row.probateCase) row.probateCase = probate.cases[0]; }
  if (sunbiz && !record) row.sunbiz = sunbiz.sunbiz;
  if (liens && !record) {
    let prior = {}; try { prior = JSON.parse(row.lienAudit || '{}') || {}; } catch {}
    const items = liens.audit.open.map(c => ({creditor: c.party || c.doc, type: c.doc === 'MTG' ? 'Mortgage' : 'Lien / judgment', recorded: c.recorded || '', amount: c.amount == null ? '' : String(c.amount), source: c.ref || '', priority: 'unreviewed', verified: false, origin: 'County document scan'}));
    row.lienAudit = JSON.stringify({basis: 'reported', gross: String(Math.max(0, Number(row.sale || 0) - Number(row.debt || 0))), judgment: '', source: 'County document scan', reviewComplete: false, reviewSource: '', ...prior, items: [...(prior.items || []), ...items]});
  }
  row.scans = [...(row.scans || []).slice(-9), {at: new Date().toISOString(), files: fileCount, applied: ids, remaining_balance: extract.remaining_balance, paid: plan.paid, probate_cases: plan.cases, deeds: plan.deeds}];
  surplus[index] = typeof window.v7CaseEvent === 'function' ? window.v7CaseEvent(row, source === 'worker' ? 'County worker findings reviewed' : 'County documents scanned', scanSummary(plan, ids, fileCount, source)) : row;
  save(); try { render(); } catch {}
}

// Checklist attachments live in this browser's IndexedDB; the ZIP is built locally and nothing is uploaded.
const idb = () => new Promise((res, rej) => { const q = indexedDB.open('rdp_packet_files', 1); q.onupgradeneeded = () => q.result.createObjectStore('files', {keyPath: 'id'}); q.onsuccess = () => res(q.result); q.onerror = () => rej(q.error); });
async function store(mode, fn) { const db = await idb(); return new Promise((res, rej) => { const t = db.transaction('files', mode), req = fn(t.objectStore('files')); t.oncomplete = () => res(req?.result); t.onerror = () => rej(t.error); }); }
const listFiles = async key => ((await store('readonly', s => s.getAll())) || []).filter(f => f.caseKey === key).sort((a, b) => a.at.localeCompare(b.at));

async function showFiles(box, key) {
  const files = await listFiles(key).catch(() => []);
  for (const span of box.querySelectorAll('[data-fl-files]')) {
    const mine = files.filter(f => f.item === span.dataset.flFiles);
    span.innerHTML = mine.map(f => `<span class="fl-file">${esc(f.name)} <button type="button" class="fl-unattach" data-fl-unattach="${esc(f.id)}" aria-label="Remove ${esc(f.name)}">×</button></span>`).join('');
  }
}

window.v7Vetting = {packet(box, index, approach) {
  const row = surplus[index]; if (!row || !box) return;
  const key = caseKeyOf(row), county = countyName(row.c);
  for (const li of box.querySelectorAll('.fl-checklist li')) {
    const input = li.querySelector('[data-fl-check]'); if (!input) continue;
    const label = approach.checklist.find(i => i.id === input.dataset.flCheck)?.label || input.dataset.flCheck;
    li.insertAdjacentHTML('beforeend', `<div class="fl-attach-row"><span class="fl-files" data-fl-files="${esc(input.dataset.flCheck)}"></span><label class="fl-attach">Attach file<input type="file" multiple data-fl-attach="${esc(input.dataset.flCheck)}" aria-label="Attach file for ${esc(label)}"></label></div>`);
  }
  const saved = settings.clerkAddresses?.[row.c] || '';
  box.querySelector('.fl-packet-out').insertAdjacentHTML('beforebegin', `<div class="fl-zip"><label for="flClerkAddr">Clerk’s mailing address (${esc(county)} County)</label>
   <textarea id="flClerkAddr" rows="3" placeholder="Clerk of the Circuit Court &amp; Comptroller&#10;Attn: Tax Deed Surplus&#10;Street or P.O. Box, City, FL ZIP">${esc(saved)}</textarea>
   <button type="button" class="btn" data-fl-zip>Download Claim Packet (.zip)</button><p class="small">Attached files stay on this device. The archive includes the generated agreement and the clerk’s mailing address.</p><p class="small fl-zip-out" role="status"></p></div>`);
  const out = box.querySelector('.fl-zip-out');
  showFiles(box, key);
  box.addEventListener('change', async e => {
    if (e.target.id === 'flClerkAddr') { settings.clerkAddresses = {...(settings.clerkAddresses || {}), [row.c]: e.target.value.trim()}; save(); return; }
    const item = e.target.dataset?.flAttach; if (!item) return;
    const picked = [...e.target.files], big = picked.find(f => f.size > 10 * 1024 * 1024);
    if (big) { out.textContent = `${big.name} is over 10 MB. Nothing was attached.`; e.target.value = ''; return; }
    try {
      for (const f of picked) { const rec = {id: `${key}|${item}|${Date.now()}-${Math.random().toString(36).slice(2, 8)}`, caseKey: key, item, name: f.name, type: f.type, size: f.size, at: new Date().toISOString(), blob: f}; await store('readwrite', s => s.put(rec)); }
      out.textContent = `Attached ${picked.length} file${picked.length === 1 ? '' : 's'}.`;
    } catch (err) { out.textContent = 'Could not save the file on this device: ' + err.message; }
    e.target.value = ''; showFiles(box, key);
  });
  box.addEventListener('click', async e => {
    const del = e.target.closest('[data-fl-unattach]');
    if (del) { await store('readwrite', s => s.delete(del.dataset.flUnattach)); showFiles(box, key); return; }
    if (e.target.closest('[data-fl-zip]')) downloadPacket(box, index, approach, out);
  });
}};

async function downloadPacket(box, index, approach, out) {
  const row = surplus[index], addr = box.querySelector('#flClerkAddr').value.trim(), problem = clerkAddressProblem(addr);
  if (problem) { out.textContent = problem; box.querySelector('#flClerkAddr').focus(); return; }
  settings.clerkAddresses = {...(settings.clerkAddresses || {}), [row.c]: addr}; save();
  const files = await listFiles(caseKeyOf(row)).catch(() => []);
  let agreement = null, agreementNote = '';
  try {
    if (typeof ddUseCase !== 'function' || typeof ddBuildDoc !== 'function') throw Error('the document generator is not loaded');
    ddUseCase(String(index)); const doc = ddBuildDoc();
    agreement = {name: '01-Generated-Agreement-' + doc.title.replace(/[^A-Za-z0-9]+/g, '-').replace(/^-|-$/g, '') + '.html', data: doc.html};
  } catch (err) { agreementNote = String(err.message || err); }
  const missing = approach.checklist.filter(i => !files.some(f => f.item === i.id) && !(i.id === 'agreement' && agreement));
  if (missing.length && !confirm(`${missing.length} checklist item${missing.length === 1 ? ' has' : 's have'} no file attached:\n• ${missing.map(i => i.label).join('\n• ')}\n\nDownload the packet anyway? The missing items are listed inside.`)) { out.textContent = 'Download canceled. Attach the missing files and try again.'; return; }
  const record = linkedRecord(row), done = row.flChecklist || {};
  const cover = [`CLAIM PACKET — ${countyName(row.c)} County · Case ${row.caseNo || ''}`, '', 'MAIL TO (clerk’s mailing address):', addr, '',
    `Former owner: ${row.owner || 'Not identified'}`, `Property: ${row.a || 'Not listed'}`, `Remaining surplus on file: ${usd(record ? record.surplus_balance : Math.max(0, Number(row.sale || 0) - Number(row.debt || 0)))}`,
    record?.escheat_deadline ? `County window ends: ${record.escheat_deadline}` : '', `Recommended approach: ${approach.badge} — ${approach.title}`, `Who runs it: ${approach.handler}`, '', 'CHECKLIST',
    ...approach.checklist.map(i => { const mine = files.filter(f => f.item === i.id).map(f => f.name); const gen = i.id === 'agreement' && agreement ? [agreement.name + ' (generated draft — attach the signed copy)'] : [];
      return `[${done[i.id] ? 'x' : ' '}] ${i.label} — ${[...mine, ...gen].join(', ') || 'MISSING'}`; }),
    '', agreement ? `Generated agreement: ${agreement.name}` : `Generated agreement not included: ${agreementNote}`, `Prepared ${new Date().toISOString()}`].filter(l => l !== '').join('\r\n');
  const entries = [{name: '00-Clerk-Mailing-Address-and-Checklist.txt', data: cover}, ...(agreement ? [agreement] : [])];
  let n = 2;
  for (const i of approach.checklist) for (const f of files.filter(f => f.item === i.id)) entries.push({name: packetEntryName(n++, i.id, f.name), data: new Uint8Array(await f.blob.arrayBuffer())});
  const name = packetName(row.c, row.caseNo), url = URL.createObjectURL(new Blob([zipFiles(entries)], {type: 'application/zip'}));
  const a = document.createElement('a'); a.href = url; a.download = name; document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(url), 60000);
  surplus[index] = typeof window.v7CaseEvent === 'function' ? window.v7CaseEvent(surplus[index], 'Claim packet downloaded', `${name} · ${entries.length} files${missing.length ? ' · missing: ' + missing.map(i => i.id).join(', ') : ''}`) : surplus[index];
  save();
  out.textContent = `Downloaded ${name} (${entries.length} files${missing.length ? `, ${missing.length} item${missing.length === 1 ? '' : 's'} missing` : ''}).${agreement ? '' : ' Agreement not included: ' + agreementNote}`;
}
