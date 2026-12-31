// Find Deals → Florida clerk CSV/Excel importer, statutory triage, deal cards and credit-safe skip tracing.
import {FL_PINNED, FL_COUNTY_ORDER, FIELDS, FIELD_ALIASES, STATUS, ENTITY_LABELS, entityType, WEBHOOK_MIN, parseDelimited, parseXlsx, normalizeRows, mergeRecords, sortDeals, recordKey, skipTraceRoute, lastFirstName, sameOwner, triage, sheetsPayload, dealFlags, recommendedApproach, parseRecordsIndex, classifyDocket, LIEN_DOCS, DOCKET_KINDS, MILESTONES, sameStreet} from './fl-clerk-core.mjs?v=4';
import {deadlineAlert, clerkCheckEmail, KNOWN_CLERK_ADDRESSES} from './vetting-rules.mjs?v=5';

const STORE = 'rdp_fl_clerk_v1';
const TRACKER = 'SQPR EquitySurplusPro — Master Deal & Partner Pipeline Tracker';
const DB_COLUMNS = ['state', 'county', 'certificate_number', 'parcel_number', 'previous_owner', 'legal_address', 'mailing_address', 'legal_description', 'surplus_balance', 'auction_date', 'escheat_deadline', 'escheat_estimated', 'entity_type', 'probate_cases', 'book_pages', 'has_offsite_mailing', 'skip_trace_lock', 'source_file', 'open_liens_reported', 'claim_status_reported'];
const $ = id => document.getElementById(id);
const esc = v => escapeHtml(String(v ?? ''));
const money = v => Number.isFinite(v) ? (v < 0 ? '-$' : '$') + Math.abs(v).toLocaleString('en-US', {minimumFractionDigits: 2, maximumFractionDigits: 2}) : 'Amount not listed';
const day = iso => iso ? new Date(iso + 'T12:00:00Z').toLocaleDateString('en-US', {month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC'}) : '';
const today = () => (typeof todayEastern === 'function' ? todayEastern() : new Date().toISOString().slice(0, 10));

let records = [];
try { records = JSON.parse(localStorage.getItem(STORE) || '[]'); if (!Array.isArray(records)) records = []; } catch { records = []; }
const WORKER_FILTER = '__worker__';
let pending = null, countyFilter = '', showEscheated = false, cloudLoadedFor = null;
const selected = new Set();
const open = new Set(), auditOpen = new Set();
const norm = v => String(v ?? '').trim().toUpperCase();

// Automatic pre-check: docket activity from the published county feed (where this county is automated) plus any lien/claim columns on the clerk list.
function feedClaim(r) {
  const recs = (typeof countyDiscovery !== 'undefined' && countyDiscovery?.counties?.[r.county]?.records) || [];
  const hit = recs.find(x => norm(x.taxDeedId || x.caseNo) === norm(r.certificate_number));
  return hit?.claim_status ? {claim_status: hit.claim_status, claim_activity: hit.claim_activity || 'unverified'} : null;
}
function precheck(list) {
  const at = new Date().toISOString(); let encumbered = 0, claimed = 0, audited = 0;
  for (const r of list) {
    const feed = feedClaim(r); if (feed) r.feed_claim = feed;
    const f = dealFlags(r);
    if (f.audit.source && !r.audited_at) r.audited_at = at;
    if (f.audit.audited) audited++; if (f.encumbered) encumbered++; if (f.claimed) claimed++;
  }
  return {encumbered, claimed, audited, unaudited: list.length - audited};
}
const precheckText = c => `Lien & docket pre-check: ${c.encumbered} encumbered, ${c.claimed} already claimed, ${c.unaudited} need a lien audit.`;

function persist() { try { localStorage.setItem(STORE, JSON.stringify(records)); } catch {} }
const find = key => records.find(r => recordKey(r) === key);

function fillCounties() {
  const select = $('flCounty');
  if (!select || select.options.length > 1) return;
  const group = (label, list) => `<optgroup label="${label}">${list.map(c => `<option value="${esc(c)}">${esc(c)}</option>`).join('')}</optgroup>`;
  select.innerHTML = '<option value="">Select Florida county</option>' + group('Most active counties', FL_PINNED) + group('All 67 Florida counties (A–Z)', FL_COUNTY_ORDER.slice(FL_PINNED.length));
}

async function readFile(file) {
  if (/\.xlsx$/i.test(file.name)) return parseXlsx(await file.arrayBuffer());
  if (/\.xls$/i.test(file.name)) throw Error('Older .xls files can’t be read in the browser. Open it in Excel or Google Sheets and save it as .xlsx or CSV.');
  return parseDelimited(await file.text());
}

async function preview() {
  const status = $('flImportStatus'), file = $('flFile').files[0], county = $('flCounty').value;
  pending = null; $('flImportRun').disabled = true; $('flMapping').innerHTML = '';
  if (!file) return;
  if (!county) { status.textContent = 'Select the Florida county for this clerk list first.'; return; }
  try {
    status.textContent = 'Reading ' + file.name + '…';
    const parsed = normalizeRows(await readFile(file), county, today());
    pending = {...parsed, county, file: file.name};
    const counts = {};
    for (const r of parsed.records) { const s = triage(r, today()).status; counts[s] = (counts[s] || 0) + 1; }
    const est = parsed.records.filter(r => r.escheat_estimated).length, pc = precheck(parsed.records);
    $('flMapping').innerHTML = `<table class="fl-map"><caption>Columns found (header row ${parsed.headerRow})</caption><tbody>${FIELDS.map(f => `<tr><th scope="row">${f}</th><td>${f in parsed.map ? esc(parsed.headers[parsed.map[f]]) : f === 'escheat_deadline' ? '<i>Not in file · auction date + 365 days (Est.)</i>' : '<i>Not in file</i>'}</td></tr>`).join('')}</tbody></table>`;
    status.textContent = `${parsed.records.length} rows ready for ${county}: ${counts.ACTIVE_COUNTY || 0} active, ${counts.URGENT_COUNTY || 0} urgent, ${counts.ESCHEATED_TO_STATE || 0} past the county window${counts.NEEDS_DATE ? ', ' + counts.NEEDS_DATE + ' without a sale date' : ''}.${est ? ' ' + est + ' deadlines estimated from the auction date.' : ''}${parsed.skipped.length ? ' ' + parsed.skipped.length + ' rows skipped (no certificate number).' : ''} ${precheckText(pc)}`;
    $('flImportRun').disabled = !parsed.records.length;
  } catch (e) { status.textContent = e.message; }
}

async function cloudUpsert(list) {
  if (!cloudSession?.user?.id || !list.length) return 'local';
  await cloudRefresh?.();
  for (let i = 0; i < list.length; i += 500) {
    const body = list.slice(i, i + 500).map(r => Object.fromEntries([['owner_id', cloudSession.user.id], ...DB_COLUMNS.map(c => [c, r[c] ?? null])]));
    await cloudRequest('/rest/v1/fl_surplus_records?on_conflict=owner_id,state,county,certificate_number', {method: 'POST', headers: {Prefer: 'resolution=merge-duplicates,return=minimal'}, body: JSON.stringify(body)});
  }
  return 'cloud';
}
async function cloudPatch(r, fields) {
  if (!cloudSession?.user?.id) return;
  const q = `owner_id=eq.${encodeURIComponent(cloudSession.user.id)}&state=eq.FL&county=eq.${encodeURIComponent(r.county)}&certificate_number=eq.${encodeURIComponent(r.certificate_number)}`;
  try { await cloudRequest('/rest/v1/fl_surplus_records?' + q, {method: 'PATCH', headers: {Prefer: 'return=minimal'}, body: JSON.stringify(fields)}); } catch {}
}
async function cloudLoad() {
  const uid = cloudSession?.user?.id;
  if (!uid || cloudLoadedFor === uid) return;
  cloudLoadedFor = uid;
  try {
    const [rows, staged] = await Promise.all([
      cloudRequest('/rest/v1/fl_surplus_records?select=*&state=eq.FL&order=surplus_balance.desc.nullslast&limit=10000'),
      cloudRequest('/rest/v1/fl_worker_enrichments?select=id,county,certificate_number,extract,sunbiz,notes,source_url,proof_path,checked_at,worker_name,run_id&status=in.(staged,captcha)&limit=1000').catch(() => []),
    ]);
    if (!Array.isArray(rows) || !rows.length) return;
    const local = new Map(records.map(r => [recordKey(r), r]));
    for (const row of rows) {
      const k = recordKey(row), mine = local.get(k) || {};
      const merged = {...mine, ...row, surplus_balance: row.surplus_balance == null ? null : Number(row.surplus_balance), open_liens_reported: row.open_liens_reported == null ? mine.open_liens_reported ?? null : Number(row.open_liens_reported), skip_traced: !!(row.skip_traced || mine.skip_traced), contacts: row.contacts || mine.contacts || null, sunbiz: row.sunbiz || mine.sunbiz || null,
        liens: row.liens?.length ? row.liens : mine.liens || [], docket: row.docket?.length ? row.docket : mine.docket || []};
      delete merged.id; delete merged.owner_id; delete merged.worker_enrichment;
      local.set(k, merged);
    }
    for (const w of Array.isArray(staged) ? staged : []) {
      const r = local.get(recordKey({state: 'FL', county: w.county, certificate_number: w.certificate_number}));
      if (r) r.worker_enrichment = w;
    }
    records = [...local.values()]; persist(); renderDeals();
  } catch { cloudLoadedFor = null; }
}

async function sendToSheets(list, {test = false} = {}) {
  const cfg = settings.flSheets || {};
  if (!cfg.enabled || !/^https:\/\/\S+$/.test(cfg.url || '')) return {sent: 0, off: true};
  if (!list.length) return {sent: 0};
  await fetch(cfg.url, {method: 'POST', mode: 'no-cors', headers: {'Content-Type': 'text/plain;charset=utf-8'}, body: JSON.stringify({tracker: TRACKER, source: test ? 'test' : 'Florida clerk import', sent_at: new Date().toISOString(), deals: list})});
  return {sent: list.length};
}

async function runImport() {
  if (!pending || !requireWorkspace()) return;
  const status = $('flImportStatus'), button = $('flImportRun');
  button.disabled = true;
  const stamped = pending.records.map(r => ({...r, source_file: pending.file}));
  const result = mergeRecords(records, stamped);
  records = result.records; const pc = precheck(records.filter(r => r.county === pending.county)); persist();
  for (const r of records) if (r.county === pending.county) syncCases(r);
  countyFilter = pending.county;
  let where = 'on this device';
  try { if (await cloudUpsert(stamped) === 'cloud') where = 'to your account'; }
  catch (e) { where = 'on this device (cloud save failed: ' + e.message + ' — it will retry on the next import)'; }
  const fresh = new Set(result.fresh);
  const payload = sheetsPayload(records.filter(r => fresh.has(recordKey(r))), today());
  let sheets = '';
  try {
    const sent = await sendToSheets(payload);
    if (sent.sent) {
      const at = new Date().toISOString();
      for (const d of payload) { const r = find(recordKey(d)); if (r) { r.sheets_sent_at = at; cloudPatch(r, {sheets_sent_at: at}); } }
      persist(); sheets = ` Sent ${sent.sent} active deal${sent.sent > 1 ? 's' : ''} of ${money(WEBHOOK_MIN)}+ to Google Sheets.`;
    } else if (sent.off && payload.length) sheets = ` Google Sheets sync is off, so ${payload.length} active deal${payload.length > 1 ? 's' : ''} of ${money(WEBHOOK_MIN)}+ were not sent. Turn it on in Settings.`;
  } catch (e) { sheets = ' Google Sheets sync failed: ' + e.message; }
  status.textContent = `Imported ${stamped.length} rows from ${pending.file} into ${pending.county}: ${result.added} new, ${result.updated} updated, saved ${where}.${sheets} ${precheckText(pc)}`;
  pending = null; $('flFile').value = ''; $('flMapping').innerHTML = '';
  renderDeals();
  $('flDeals')?.scrollIntoView({block: 'start'});
}

function contactsHtml(c) {
  if (!c) return '<p class="small">No contacts were returned for this lookup.</p>';
  const phones = (c.phones || []).map(p => esc(String(p.number || p).replace(/(\d{3})(\d{3})(\d{4})$/, '($1) $2-$3')) + (p.type ? ' ' + esc(p.type) : '') + (p.dnc ? ' <b>(Do Not Call)</b>' : ''));
  const emails = (c.emails || []).map(e => esc(e?.email || e) + ((e?.status === 'bounced' || e?.bounced) ? ' <span class="pill v7-bounced">Bounced</span>' : ''));
  return `<div class="fl-contacts small">${c.names?.length ? 'Records for ' + esc(c.names.join(', ')) + '<br>' : ''}${phones.length ? 'Phones: ' + phones.join(' · ') + '<br>' : ''}${emails.length ? 'Emails: ' + emails.join(' · ') : ''}${!phones.length && !emails.length ? 'BatchData returned no phone or email.' : ''}${c.at ? '<br>Unlocked ' + esc(new Date(c.at).toLocaleDateString('en-US')) + ' · no further credits are used to view.' : ''}</div>`;
}

function revealBlock(r) {
  const key = esc(recordKey(r));
  if (r.skip_traced) return `<button type="button" class="btn green" data-fl-act="contacts" data-key="${key}" aria-expanded="${open.has(recordKey(r))}">Owner Unlocked — View Contacts</button>${open.has(recordKey(r)) ? contactsHtml(r.contacts) : ''}`;
  const route = skipTraceRoute(r, {currentOwner: r.current_owner});
  if (route.kind === 'claimed') return `<div class="fl-lock fl-lock-claimed" role="group" aria-label="Skip trace blocked"><p><b>⛔ ALREADY CLAIMED / COMPETING CLAIM — paid skip trace blocked, no credits used.</b> ${esc(route.reason)}</p></div>`;
  if (route.kind === 'encumbered') return `<div class="fl-lock fl-lock-enc" role="group" aria-label="Skip trace locked"><p><b>🔒 ENCUMBERED — paid skip trace locked, no credits used.</b> ${esc(route.reason)} Recorded lienholders are paid from the surplus before the former owner (Fla. Stat. § 197.582(2)).</p><button type="button" class="btn ghost" data-fl-act="override" data-key="${key}">Override lock — I verified the lien is satisfied or subordinate</button></div>`;
  const overridden = r.override_encumbered && dealFlags(r).encumbered ? `<p class="small fl-override">Encumbered lock overridden ${r.override_at ? 'on ' + esc(day(r.override_at.slice(0, 10))) : ''}. <button type="button" class="btn ghost fl-inline" data-fl-act="relock" data-key="${key}">Restore lock</button></p>` : '';
  if (!route.locked) {
    const via = {offsite_mailing: 'Offsite mailing address from the clerk list', probate_rep: 'Probate personal representative', strict_name: 'Strict full-name match', manual_mailing: 'Mailing address you entered', owner_of_record: 'Owner still listed on the property record'}[route.via] || 'Mailing address';
    return `${overridden}<p class="small fl-route">Lookup target · ${esc(via)}: <b>${esc(route.target)}</b>${route.via === 'probate_rep' ? ' · name: ' + esc(route.name) : ''}</p><button type="button" class="btn orange" data-fl-act="reveal" data-key="${key}">Reveal Owner &amp; Phone (1 Credit)</button> <span data-um-kind="lookup" class="um small"></span>`;
  }
  return `<div class="fl-lock" role="group" aria-label="Skip trace locked"><p><b>🔒 Property-address skip trace locked — no credits used.</b> ${esc(route.reason)} A lookup there would return the new owner, not ${esc(r.previous_owner || 'the former owner')}. </p><details class="fl-unlock"><summary>Unlock without wasting a credit</summary>
   <label>Offsite mailing address <input data-fl-in="mail" placeholder="Street, City, FL ZIP"></label><button type="button" class="btn ghost" data-fl-act="use-mail" data-key="${key}">Use this mailing address</button>
   <label>Probate personal representative <input data-fl-in="rep-name" placeholder="Full name"></label><label>Representative mailing address <input data-fl-in="rep-mail" placeholder="Street, City, ST ZIP"></label><button type="button" class="btn ghost" data-fl-act="use-rep" data-key="${key}">Use representative</button>
   ${route.strictNameAllowed ? `<button type="button" class="btn ghost" data-fl-act="strict" data-key="${key}">Find strict full-name + middle-initial matches (free)</button>` : '<p class="small">Strict name matching needs a middle name or initial on the clerk list.</p>'}
   </details><div class="small fl-lock-out" aria-live="polite"></div></div>`;
}

function auditPanel(r) {
  const key = esc(recordKey(r)), f = dealFlags(r), a = f.audit, d = f.docket;
  const rows = a.items.map(c => ({c, i: (r.liens || []).findIndex(x => x.text === c.text && x.doc === c.doc)}));
  const sats = (r.liens || []).map((x, i) => ({x, i})).filter(o => o.x.doc === 'SAT');
  const status = c => c.after_sale ? 'Recorded after the sale — not counted' : c.satisfied_by ? 'Satisfied (' + c.satisfied_by + ')' : 'Open';
  const line = (doc, recorded, amount, ref, party, st, i) => `<tr><td>${doc}</td><td>${esc(recorded ? day(recorded) : '—')}</td><td>${amount == null ? 'Unknown' : money(amount)}</td><td>${esc(ref || '—')}</td><td>${esc(party || '—')}</td><td>${esc(st)}</td><td><button type="button" class="fl-x" data-fl-act="lien-del" data-i="${i}" data-key="${key}" aria-label="Remove ${doc} ${esc(ref || '')}">×</button></td></tr>`;
  return `<div class="fl-audit" role="region" aria-label="Lien and docket audit">
   <p class="small"><b>Automatic pre-check:</b> ${a.source === 'clerk_list' ? 'open liens ' + money(r.open_liens_reported) + ' from the clerk list' : a.source === 'official_records' ? (r.liens || []).length + ' Official Records entries' : a.audited ? 'no open liens recorded' : 'no lien data on the clerk list'} · docket: ${d.claimed ? esc(d.source) + ' shows claim activity' : d.checked ? 'no claim activity found' : 'not checked yet'}.</p>
   ${rows.length || sats.length ? `<div class="fl-scroll"><table class="fl-liens"><thead><tr><th>Doc</th><th>Recorded</th><th>Amount</th><th>Ref</th><th>Party</th><th>Status</th><th></th></tr></thead><tbody>${rows.map(({c, i}) => line(c.doc, c.recorded, c.amount, c.ref, c.party, status(c), i)).join('')}${sats.map(({x, i}) => line('SAT', x.recorded, x.amount, x.ref, x.party, a.unmatched_satisfactions.some(u => u.text === x.text) ? 'No matching mortgage — check the referenced Book/Page' : 'Releases ' + ((x.satisfies || []).join(', ') || 'a matching mortgage'), i)).join('')}</tbody></table></div>` : ''}
   <p class="small">Unsatisfied senior liens: <b>${a.audited ? money(a.total_unsatisfied_senior_liens) : 'not audited'}</b>${a.unknown_amounts ? ' · ' + a.unknown_amounts + ' open item(s) without an amount, so the real net may be lower' : ''}</p>
   <label>Paste Official Records index rows (MTG, SAT, LN) recorded for this owner or parcel<textarea data-fl-in="or" rows="4" placeholder="MTG 03/14/2019 OR 4410/1123 $267,750.00 WELLS FARGO BANK NA&#10;SAT 08/15/2016 OR 3320/88 SAT OF OR 2001/455"></textarea></label>
   <div class="fl-row"><button type="button" class="btn" data-fl-act="or-add" data-key="${key}">Add records &amp; re-run audit</button><button type="button" class="btn ghost" data-fl-act="no-liens" data-key="${key}">No open liens found</button></div>
   <label>Clerk docket result for ${esc(r.certificate_number)}<select data-fl-in="docket-kind">${Object.entries(DOCKET_KINDS).map(([k, v]) => `<option value="${k}"${(r.docket || [])[0]?.kind === k ? ' selected' : ''}>${esc(v)}</option>`).join('')}</select></label>
   <label>Docket entries (optional — pasted text is checked for claims, disbursement orders and interpleader)<textarea data-fl-in="docket-text" rows="2"></textarea></label>
   <button type="button" class="btn ghost" data-fl-act="docket" data-key="${key}">Save docket check</button>
   <p class="small fl-audit-out" aria-live="polite"></p></div>`;
}

function approachBox(r) {
  const a = recommendedApproach(r, today());
  return `<div class="fl-approach fl-ap-${a.id}"><p><span class="pill fl-ap-badge">${esc(a.badge)}</span> <b>Recommended Approach: ${esc(a.title)}</b></p><p class="fl-handler"><b>Who runs it:</b> ${esc(a.handler)}</p><p class="small">${esc(a.reason)}</p>
   <details class="small"><summary>Claim packet checklist (${a.checklist.length})</summary><ul>${a.checklist.map(i => `<li>${esc(i.label)}</li>`).join('')}</ul></details></div>`;
}

function dueBadge(r, flags) {
  const al = r.status !== 'ESCHEATED_TO_STATE' && !flags.claimed && deadlineAlert(r.days);
  return al ? ` <span class="pill ${al.cls}">${esc(al.label)}</span>` : '';
}
function card(r) {
  const meta = STATUS[r.status], key = esc(recordKey(r)), flags = dealFlags(r), au = flags.audit;
  const et = r.previous_owner ? entityType(r.previous_owner) : r.entity_type, lf = et === 'LLC_CORP' ? '' : lastFirstName(r.previous_owner);
  const inCases = surplus.some(s => s.c === r.county && String(s.caseNo).trim().toUpperCase() === String(r.certificate_number).trim().toUpperCase());
  const dayText = r.status === 'ESCHEATED_TO_STATE' ? `ended ${-r.days} days ago` : r.days != null ? `${r.days} days left` : '';
  return `<article class="lead fl-deal" data-fl-key="${key}" data-status="${r.status}" data-flag="${flags.claimed ? 'claimed' : flags.encumbered ? 'encumbered' : 'clean'}">
  <div class="fl-top"><b class="fl-amt">${money(r.surplus_balance)}</b> <span class="pill ${meta.cls}">${r.status === 'URGENT_COUNTY' ? 'URGENT_COUNTY · county window closes in ' + r.days + ' days' : esc(meta.label)}</span>${dueBadge(r, flags)}${r.status === 'ESCHEATED_TO_STATE' ? ' <a class="small" href="https://www.fltreasurehunt.gov/" target="_blank" rel="noopener noreferrer">FLTreasureHunt.gov ↗</a>' : ''}${flags.encumbered ? ' <span class="pill fl-encumbered">ENCUMBERED — SENIOR LIEN EXCEEDS SURPLUS</span>' : ''}${flags.claimed ? ' <span class="pill fl-claimed">ALREADY CLAIMED / COMPETING CLAIM</span>' : ''}${r.worker_status === 'needs_screenshot' ? ' <span class="pill fl-worker-captcha">Needs 1-tap screenshot</span>' : ''}${r.worker_enrichment ? ' <span class="pill fl-worker-staged">County worker findings ready</span>' : ''}</div>
  <div class="small fl-net">${au.audited ? `Est. net surplus <b>${money(au.estimated_net_surplus)}</b> = ${money(r.surplus_balance)} − ${money(au.total_unsatisfied_senior_liens)} unsatisfied liens` : 'Liens not audited yet — net surplus unknown'}</div>
  <div class="small">${esc(r.county)} County · Certificate <b>${esc(r.certificate_number)}</b>${r.parcel_number ? ' · Parcel ' + esc(r.parcel_number) : ''}</div>
  <div class="small">${r.auction_date ? 'Auction ' + day(r.auction_date) + ' · ' : ''}${r.escheat_deadline ? 'County window ends <b>' + day(r.escheat_deadline) + '</b>' + (r.escheat_estimated ? ' <span class="pill fl-est" title="Auction date + 365 days under Fla. Stat. § 197.582">(Est.)</span>' : '') + (dayText ? ' · ' + dayText : '') : 'No sale date on the list'}</div>
  <div class="fl-owner">Former owner: <b>${esc(r.previous_owner || 'Not listed')}</b> <span class="pill fl-entity" data-entity="${et}">${et} · ${esc(ENTITY_LABELS[et])}</span></div>
  ${r.sunbiz?.matched ? `<div class="small fl-sunbiz">Sunbiz: <b>${esc(r.sunbiz.status || 'Status listed')}</b> · Registered Agent ${esc(r.sunbiz.registered_agent || 'not listed')} · Principal ${esc(r.sunbiz.principal_address || 'not listed')}${r.sunbiz.managers?.length ? `<details class="small"><summary>Authorized managers (${r.sunbiz.managers.length})</summary><ul>${r.sunbiz.managers.map(m => `<li>${esc(m.name)}${m.title ? ' — ' + esc(m.title) : ''}</li>`).join('')}</ul></details>` : ''}</div>` : ''}
  ${lf ? `<div class="fl-lf"><button type="button" class="btn ghost fl-copy" data-copy="${esc(lf)}">Copy Last-First Search Name</button><span class="small">Official Records search: <b>${esc(lf)}</b></span></div>` : ''}
  <div class="small">Property: ${esc(r.legal_address || 'Not listed')}<br>Mailing: ${esc(r.mailing_address || 'Not listed')}${r.has_offsite_mailing ? ' <span class="pill fl-offsite">Offsite mailing</span>' : ''}</div>
  ${r.probate_cases?.length || r.book_pages?.length ? `<div class="fl-chips">${(r.probate_cases || []).map(c => `<button type="button" class="fl-chip" data-copy="${esc(c)}" aria-label="Copy probate case ${esc(c)}">Probate ${esc(c)}</button>`).join('')}${(r.book_pages || []).map(b => `<button type="button" class="fl-chip" data-copy="${esc(b.label)}" aria-label="Copy book and page ${esc(b.label)}">${esc(b.label)}</button>`).join('')}</div>` : ''}
  ${r.legal_description ? `<details class="small"><summary>Legal description</summary>${esc(r.legal_description)}</details>` : ''}
  ${approachBox(r)}
  <button type="button" class="btn ghost fl-audit-btn" data-fl-act="audit" data-key="${key}" aria-expanded="${auditOpen.has(recordKey(r))}">Run Lien &amp; Docket Audit</button>
  ${auditOpen.has(recordKey(r)) ? auditPanel(r) : ''}
  <div class="fl-actions"><label class="fl-sel small"><input type="checkbox" class="fl-select" data-fl-select="${key}"${selected.has(recordKey(r)) ? ' checked' : ''}> Select for batch</label><button type="button" class="btn ghost" data-fl-act="notary-packet" data-key="${key}">Build Notary Packet</button>${r.worker_enrichment ? `<button type="button" class="btn fl-worker-review" data-fl-act="worker-review" data-key="${key}">${r.worker_enrichment.captcha ? 'Review CAPTCHA note' : 'Review &amp; Apply worker findings'}</button>` : ''}<button type="button" class="btn" data-fl-act="add" data-key="${key}"${inCases ? ' disabled' : ''}>${inCases ? 'In my cases' : 'Add to my cases'}</button>${revealBlock(r)}<div class="skipResult small" aria-live="polite"></div></div>
 </article>`;
}

function renderDeals() {
  wirePreset();
  import('./usage-meters.mjs?v=1').then(m => m.renderMeters(document.getElementById('surplusList') || document)).catch(() => {});
  const list = $('flDeals'); if (!list) return;
  const t = today(), all = records.map(r => ({...r, ...triage(r, t)}));
  const counties = [...new Set(all.map(r => r.county))].sort((a, b) => FL_COUNTY_ORDER.indexOf(a) - FL_COUNTY_ORDER.indexOf(b));
  if (countyFilter && countyFilter !== WORKER_FILTER && !counties.includes(countyFilter)) countyFilter = '';
  const workerRows = all.filter(r => r.worker_enrichment || r.worker_status === 'needs_screenshot' || r.worker_status === 'staged');
  const workerMode = countyFilter === WORKER_FILTER;
  const inCounty = workerMode ? workerRows : all.filter(r => !countyFilter || r.county === countyFilter);
  const escheated = inCounty.filter(r => r.status === 'ESCHEATED_TO_STATE').length;
  $('flControls').hidden = !all.length;
  $('flPills').innerHTML = all.length ? [['', 'All counties', all.length], ...counties.map(c => [c, c, all.filter(r => r.county === c).length]), [WORKER_FILTER, 'Worker updates', workerRows.length]].map(([v, label, n]) => `<button type="button" class="fl-pill${v === WORKER_FILTER ? ' fl-pill-worker' : ''}" data-county="${esc(v)}" aria-pressed="${v === countyFilter}">${esc(label)} (${n})</button>`).join('') : '';
  $('flShowEscheated').checked = showEscheated;
  $('flEscheatedCount').textContent = escheated;
  const shown = (workerMode ? sortDeals(records, {county: '', showEscheated: true, today: t}).filter(r => workerRows.some(w => recordKey(w) === recordKey(r))) : sortDeals(records, {county: countyFilter, showEscheated, today: t}));
  const active = inCounty.filter(r => r.status === 'ACTIVE_COUNTY'), urgent = inCounty.filter(r => r.status === 'URGENT_COUNTY');
  const total = [...active, ...urgent].reduce((s, r) => s + (r.surplus_balance || 0), 0);
  const enc = shown.filter(r => r.rank === 2).length, claimed = shown.filter(r => r.rank === 3).length;
  $('flSummary').textContent = all.length ? `${enc || claimed ? enc + ' encumbered and ' + claimed + ' already claimed are sorted below clean deals. ' : ''}${active.length} active · ${urgent.length} urgent (90 days or less) · ${escheated} past the county window${showEscheated ? '' : ' (hidden)'} · ${money(total)} in active county surplus. Sorted: active and urgent first, largest balance first.` : '';
  list.innerHTML = shown.slice(0, 300).map(card).join('') + (shown.length > 300 ? `<p class="small">Showing the top 300 of ${shown.length}. Pick a county to narrow the list.</p>` : '') || (all.length ? '<p class="small">No leads match this filter.</p>' : '');
  renderBatchBar(shown);
}


// ---- Batch selection: notary-only preset, combined clerk email, queued drafts ----
function batchRows() {
  return records.filter(r => selected.has(recordKey(r)));
}

function renderBatchBar(shown) {
  let bar = $('flBatchBar');
  if (!bar) {
    bar = document.createElement('div');
    bar.id = 'flBatchBar';
    $('flDeals')?.parentNode?.insertBefore(bar, $('flDeals'));
  }
  const rows = batchRows().filter(r => records.some(x => recordKey(x) === recordKey(r)));
  if (!rows.length) { bar.innerHTML = ''; bar.hidden = true; return; }
  bar.hidden = false;
  bar.innerHTML = `<div class="fl-batch" role="group" aria-label="Batch actions"><b>${rows.length} selected</b>
   <button type="button" class="btn" data-batch="save">Save, record docket checks &amp; queue drafts</button>
   <button type="button" class="btn ghost" data-batch="email">Copy clerk check email</button>
   <button type="button" class="btn ghost" data-batch="clear">Clear selection</button>
   <p class="small" role="status" data-batch-out></p>
   <p class="small">Safety stops unchanged: no numbers are auto-called, no mismatched third-party addresses are auto-emailed, and no live Lob postage is ever sent automatically — drafts are previews for your review only.</p></div>`;
}

async function batchSave(out) {
  if (!requireWorkspace()) return;
  const rows = batchRows();
  let added = 0, drafts = 0, checks = 0;
  const at = new Date().toISOString();
  for (const r of rows) {
    if (await queueLetterDraft(r)) drafts++;
    if (!r.verification_requested_at) { r.verification_requested_at = at; checks++; }
    if (addRowToCases(r)) added++;
    persist();
  }
  save(); render(); renderDeals();
  const fresh = document.querySelector('#flBatchBar [data-batch-out]') || out;
  fresh.textContent = `Done: ${added} added to my cases (${rows.length - added} already there), ${checks} clerk verification checks recorded, ${drafts} draft letter previews queued. Nothing was sent — open each case's Send letter dialog to review its draft.`;
}

async function batchEmail(out, button) {
  const rows = batchRows();
  if (!rows.length) { out.textContent = 'Select rows first.'; return; }
  const byCounty = new Map();
  for (const r of rows) {
    const list = byCounty.get(r.county) || [];
    list.push(r);
    byCounty.set(r.county, list);
  }
  const at = new Date().toISOString();
  const parts = [];
  for (const [county, list] of byCounty) {
    parts.push(clerkCheckEmail(county, list));
    for (const r of list) {
      if (!r.verification_requested_at) r.verification_requested_at = at;
      persist();
    }
  }
  await copy(parts.join('\n\n---\n\n'), button);
  out.textContent = `Copied one combined verification email covering ${rows.length} certificate(s) in ${byCounty.size} county(ies). Review and send it yourself — nothing is emailed automatically.`;
}

function wireBatchBar() {
  $('flDeals')?.parentNode?.addEventListener('click', async e => {
    const sel = e.target.closest('[data-fl-select]');
    if (sel) {
      if (sel.checked) selected.add(sel.dataset.flSelect); else selected.delete(sel.dataset.flSelect);
      renderDeals();
      return;
    }
    const action = e.target.closest('[data-batch]');
    if (!action) return;
    const out = action.closest('.fl-batch').querySelector('[data-batch-out]');
    if (action.dataset.batch === 'clear') { selected.clear(); renderDeals(); return; }
    if (action.dataset.batch === 'save') { action.disabled = true; try { await batchSave(out); } finally { action.disabled = false; } return; }
    if (action.dataset.batch === 'email') { await batchEmail(out, action); return; }
  }, true);
}

function wirePreset() {
  const controls = $('flControls');
  if (!controls || $('flNotaryPreset')) return;
  const btn = document.createElement('button');
  btn.type = 'button';
  btn.className = 'btn orange';
  btn.id = 'flNotaryPreset';
  btn.textContent = 'Queue Notary-Only Batch';
  btn.title = 'Selects every visible row that is an individual owner with an offsite mailing address, $10,000+ reported surplus, and an active county claim window.';
  btn.addEventListener('click', () => {
    const t = today();
    const scope = records.filter(r => !countyFilter || countyFilter === WORKER_FILTER || r.county === countyFilter);
    const matches = scope.filter(r => notaryPresetMatch({...r}));
    selected.clear();
    for (const r of matches) selected.add(recordKey(r));
    renderDeals();
    const out = document.querySelector('[data-batch-out]');
    if (!matches.length) $('flSummary').textContent = 'No rows match the notary-only batch (individual owner + offsite mailing + $10,000+ + active county window) in the current filter.';
  });
  controls.append(btn);
}

// Printable Claim Worksheet & Cover Sheet straight from a clerk card — same output as the case-drawer button.
function buildNotaryPacketFromClerkRow(r) {
  if (!window.ddNotary?.notaryWorksheetHtml) return;
  const addr = settings.clerkAddresses?.[r.county] || KNOWN_CLERK_ADDRESSES[r.county] || '';
  const html = window.ddNotary.notaryWorksheetHtml({
    county: r.county, clerkAddress: addr, owner: r.previous_owner || '',
    mailing: r.mailing_address || '', caseNo: r.certificate_number || '',
    parcel: r.parcel_number || '', saleDate: r.auction_date || '',
    surplus: money(r.surplus_balance)
  });
  const url = URL.createObjectURL(new Blob([html], {type: 'text/html'}));
  const win = window.open(url, '_blank');
  if (!win) {
    const a = document.createElement('a'); a.href = url; a.download = 'Claim-Worksheet-' + String(r.certificate_number || 'case').replace(/[^A-Za-z0-9]+/g, '-') + '.html'; a.click();
  }
}

async function copy(text, button) {
  try { await navigator.clipboard.writeText(text); } catch { const t = Object.assign(document.createElement('textarea'), {value: text}); document.body.append(t); t.select(); document.execCommand('copy'); t.remove(); }
  const prior = button.textContent; button.textContent = 'Copied: ' + text; button.classList.add('copied');
  setTimeout(() => { button.textContent = prior; button.classList.remove('copied'); }, 1600);
}

function setRoute(r, route, out) {
  r.alt_route = route; persist(); cloudPatch(r, {alt_route: route}); renderDeals();
  if (out) out.textContent = '';
}

export function noteSkipTrace(r, data) {
  r.skip_traced = true;
  r.contacts = {phones: data.phones || [], emails: (window.v7EmailRules ? (data.emails || []).map(e => window.v7EmailRules.emailEntry(e, 'webhook')) : data.emails || []), names: data.names || [], at: new Date().toISOString()};
  persist(); cloudPatch(r, {skip_traced: true, contacts: r.contacts});
  for (const s of surplus) if (s.c === r.county && String(s.caseNo).trim().toUpperCase() === String(r.certificate_number).trim().toUpperCase()) { s.skip_traced = true; s.contactDetails ||= {...r.contacts, people: data.people || []}; }
  save();
}

// Called by the shared skip-trace helper so a case unlocked anywhere is unlocked here too.
function syncFromCase(county, caseNo, contacts) {
  const r = records.find(x => x.county === county && String(x.certificate_number).trim().toUpperCase() === String(caseNo || '').trim().toUpperCase());
  if (!r || r.skip_traced) return;
  r.skip_traced = true; r.contacts = contacts; persist(); cloudPatch(r, {skip_traced: true, contacts}); renderDeals();
}
function updateContacts(county, caseNo, contacts) {
  const r = records.find(x => x.county === county && String(x.certificate_number).trim().toUpperCase() === String(caseNo || '').trim().toUpperCase());
  if (!r) return;
  r.contacts = contacts; persist(); cloudPatch(r, {contacts}); renderDeals();
}
function priorContacts(county, caseNo) {
  const r = records.find(x => x.county === county && String(x.certificate_number).trim().toUpperCase() === String(caseNo || '').trim().toUpperCase());
  return r?.skip_traced ? r.contacts || {} : null;
}

async function onClick(event) {
  const pill = event.target.closest('.fl-pill');
  if (pill) { countyFilter = pill.dataset.county; renderDeals(); return; }
  const copyBtn = event.target.closest('[data-copy]');
  if (copyBtn && copyBtn.closest('#flDeals')) { copy(copyBtn.dataset.copy, copyBtn); return; }
  const b = event.target.closest('[data-fl-act]'); if (!b) return;
  const r = find(b.dataset.key); if (!r) return;
  if (b.dataset.flAct === 'worker-review') { window.flWorkerReview?.(r); return; }
  const box = b.closest('.fl-deal'), out = box.querySelector('.fl-lock-out');
  const val = n => box.querySelector(`[data-fl-in="${n}"]`)?.value.trim() || '';
  const fullAddress = a => typeof splitMailing === 'function' && splitMailing(a).length >= 4;
  switch (b.dataset.flAct) {
    case 'audit': {
      const k = recordKey(r);
      if (auditOpen.has(k)) auditOpen.delete(k); else { auditOpen.add(k); precheck([r]); persist(); syncCases(r); }
      renderDeals(); break;
    }
    case 'or-add': {
      const items = parseRecordsIndex(val('or'));
      const outA = box.querySelector('.fl-audit-out');
      if (!items.length) { outA.textContent = 'No MTG, SAT or LN rows were recognized. Paste one recorded document per line with its type, date, amount and Book/Page.'; return; }
      r.liens = [...(r.liens || []), ...items.filter(i => !(r.liens || []).some(x => x.text === i.text))];
      auditChanged(r, `Added ${items.length} record${items.length > 1 ? 's' : ''}.`); break;
    }
    case 'no-liens': r.audited_at = new Date().toISOString(); auditChanged(r, 'Recorded: no open liens found.'); break;
    case 'lien-del': r.liens = (r.liens || []).filter((_, i) => i !== Number(b.dataset.i)); auditChanged(r, 'Removed.'); break;
    case 'docket': {
      let kind = val('docket-kind') || 'clear'; const text = val('docket-text');
      const c = classifyDocket(text); if (kind === 'clear' && c.claimed) kind = c.activity;
      r.docket = [{kind, text: text.slice(0, 500), filed: today(), source: 'docket review'}];
      auditChanged(r, kind === 'clear' ? 'Docket check saved: no competing claim.' : 'Docket check saved: ' + DOCKET_KINDS[kind] + '. Paid skip tracing is blocked.'); break;
    }
    case 'override': {
      if (!confirm('Override the ENCUMBERED lock? Only do this after confirming the lien was satisfied or is junior to the owner. Paid lookups will be allowed again.')) return;
      r.override_encumbered = true; r.override_at = new Date().toISOString(); auditChanged(r, ''); break;
    }
    case 'relock': r.override_encumbered = false; r.override_at = null; auditChanged(r, ''); break;
    case 'contacts': open.has(recordKey(r)) ? open.delete(recordKey(r)) : open.add(recordKey(r)); renderDeals(); break;
    case 'use-mail': {
      const a = val('mail');
      if (!fullAddress(a)) { out.textContent = 'Enter street, city, state and ZIP, for example 123 Main St, Ocala, FL 34470.'; return; }
      if (r.legal_address && sameStreet(r.legal_address, a)) { out.textContent = 'That is the sold property’s address, so it stays locked. Enter a different mailing address.'; return; }
      setRoute(r, {via: 'manual_mailing', address: a, name: r.previous_owner}, out); break;
    }
    case 'use-rep': {
      const n = val('rep-name'), a = val('rep-mail');
      if (n.split(/\s+/).length < 2 || !fullAddress(a)) { out.textContent = 'Enter the representative’s full name and full mailing address from the probate file.'; return; }
      setRoute(r, {via: 'probate_rep', address: a, name: n}, out); break;
    }
    case 'strict': {
      if (!requireWorkspace()) return;
      b.disabled = true; out.textContent = 'Searching Florida property records by name (free)…';
      try {
        const result = await psOwnerLookup(r.county, r.parcel_number, r.previous_owner);
        if (result.parcel?.owner) { r.current_owner = result.parcel.owner; persist(); }
        if (result.parcel?.owner && sameOwner(r.previous_owner, result.parcel.owner) && r.mailing_address) { renderDeals(); return; }
        const strict = (result.matches || []).filter(p => p.mail && sameOwner(r.previous_owner, p.owner) && middleCheck(r.previous_owner, p.owner) === '');
        out.innerHTML = (result.parcel?.owner ? `Property record now lists <b>${esc(result.parcel.owner)}</b>. ` : '') + (strict.length ? 'Strict full-name + middle-initial matches:' : 'No strict full-name + middle-initial match was found. Use an offsite mailing address or the probate representative instead.');
        for (const p of strict) {
          const line = document.createElement('div'), use = Object.assign(document.createElement('button'), {type: 'button', className: 'btn ghost', textContent: 'Use this mailing address'});
          line.textContent = `${p.owner} · Mailing: ${p.mail} `;
          use.addEventListener('click', () => setRoute(r, {via: 'strict_name', address: p.mail, name: r.previous_owner}, out));
          line.append(use); out.append(line);
        }
      } catch (e) { out.textContent = e.message || 'Property records are unavailable right now.'; }
      finally { b.disabled = false; }
      break;
    }
    case 'reveal': {
      if (r.skip_traced) { open.add(recordKey(r)); renderDeals(); return; }
      const route = skipTraceRoute(r, {currentOwner: r.current_owner});
      if (route.locked) { renderDeals(); return; }
      b.dataset.owner = route.name || r.previous_owner || '';
      b.dataset.expect = route.name || r.previous_owner || '';
      b.dataset.mail = route.target;
      b.dataset.county = r.county; b.dataset.deed = r.certificate_number;
      if (lockFor(r.county, r.certificate_number)) { renderDeals(); return; }
      try { if (await (await import('./usage-meters.mjs?v=1')).capGuard('lookup', box.querySelector('.skipResult') || out)) { b.disabled = false; return; } } catch {}
      const data = await skipTraceOwner(b);
      if (data && !data.alreadyUnlocked) { noteSkipTrace(r, data); open.add(recordKey(r)); renderDeals(); render(); }
      break;
    }
    case 'add': {
      if (!requireWorkspace()) return;
      addRowToCases(r);
      save(); render(); renderDeals();
      window.v7OpenDeal?.('surplus', 0);
      break;
    }
    case 'notary-packet': {
      buildNotaryPacketFromClerkRow(r);
      break;
    }
  }
}


// Shared by the single-card button and the notary batch: save one clerk row as a case.
function addRowToCases(r) {
  const flags = dealFlags(r), route = skipTraceRoute(r, {currentOwner: r.current_owner});
  const exists = surplus.some(x => x.c === r.county && norm(x.caseNo) === norm(r.certificate_number));
  if (exists) return false;
  const draft = r.letter_draft?.body ? {body: r.letter_draft.body} : undefined;
  surplus = [{a: r.legal_address || r.parcel_number || r.certificate_number, c: r.county, caseNo: r.certificate_number, owner: r.previous_owner || 'Unknown', sale: Number(r.surplus_balance) || 0, debt: 0, source: 'Florida clerk list · ' + (r.source_file || 'import'), claim_status: flags.claimed ? 'already_claimed_or_active' : 'unverified', flClaimed: flags.claimed, rule: r.escheat_deadline ? 'manual' : 'review', manual: r.escheat_deadline || '', auction: r.auction_date || '', trigger: '', confirmed: false, claimStage: 'Researching', parcel: r.parcel_number, mail: route.locked ? '' : route.target, skip_traced: !!r.skip_traced, contactDetails: r.skip_traced ? r.contacts : undefined, flKey: recordKey(r), letterDraft: draft}, ...surplus];
  syncCases(r);
  return true;
}

// Batch letter drafts are previews only — nothing is ever sent automatically.
async function queueLetterDraft(r) {
  const route = skipTraceRoute(r, {currentOwner: r.current_owner});
  const address = route.locked ? '' : String(route.target || r.mailing_address || '').trim();
  if (!address || !r.previous_owner) return false;
  try {
    const {defaultLetter, formatMailing, titleCaseName} = await import('./letter-rules.mjs?v=3');
    const name = titleCaseName(r.previous_owner);
    r.letter_draft = {to: name, address: formatMailing(address), body: defaultLetter({kind: 'surplus', name, brand: typeof ddBrand === 'function' ? ddBrand() : {}, address: r.legal_address || '', caseNo: r.certificate_number, verified: false}), at: new Date().toISOString()};
    return true;
  } catch { return false; }
}

function notaryPresetMatch(r) {
  const t = triage(r, today());
  return t.status !== 'ACTIVE_COUNTY' && t.status !== 'URGENT_COUNTY' ? false
    : entityType(r.previous_owner) !== 'INDIVIDUAL' ? false
    : !r.has_offsite_mailing ? false
    : !(Number(r.surplus_balance) >= 10000) ? false
    : true;
}

function auditChanged(r, note) {
  const at = new Date().toISOString();
  if ((r.liens || []).length && !r.audited_at) r.audited_at = at;
  r.skip_trace_lock = skipTraceRoute(r, {currentOwner: r.current_owner}).locked;
  persist(); cloudPatch(r, {liens: r.liens || [], docket: r.docket || [], override_encumbered: !!r.override_encumbered, audited_at: r.audited_at || null, skip_trace_lock: r.skip_trace_lock});
  syncCases(r); renderDeals(); if (typeof render === 'function') render();
  const out = document.querySelector(`.fl-deal[data-fl-key="${CSS.escape(recordKey(r))}"] .fl-audit-out`); if (out && note) out.textContent = note;
}
const casesOf = r => surplus.filter(s => s.flKey === recordKey(r) || (s.c === r.county && norm(s.caseNo) === norm(r.certificate_number)));
// Mirror the audit onto linked pipeline cases: docket lock for the existing claim guard and an itemized lien review for Net Estimated Surplus.
function syncCases(r) {
  const list = casesOf(r); if (!list.length) return;
  const f = dealFlags(r);
  for (const s of list) {
    if (f.claimed) { s.claim_status = 'already_claimed_or_active'; s.flClaimed = true; }
    else if (s.flClaimed) { s.claim_status = 'unverified'; s.flClaimed = false; }
    if (f.audit.audited && (!s.lienAudit || s.lienAuditFl)) {
      const items = f.audit.source === 'clerk_list' ? (r.open_liens_reported ? [{creditor: 'Open liens reported on the clerk list', type: 'Lien', recorded: '', amount: String(r.open_liens_reported), source: 'Clerk list', priority: 'unreviewed', verified: false, origin: 'Florida clerk list'}] : [])
        : f.audit.open.map(c => ({creditor: c.party || LIEN_DOCS[c.doc], type: LIEN_DOCS[c.doc], recorded: c.recorded || '', amount: c.amount == null ? '' : String(c.amount), source: c.ref || '', priority: 'unreviewed', verified: false, origin: 'Official Records audit'}));
      s.lienAudit = JSON.stringify({basis: 'reported', gross: String(r.surplus_balance ?? ''), judgment: '', source: 'Florida Official Records audit', reviewComplete: false, reviewSource: '', items});
      s.lienAuditFl = true;
    }
  }
  save();
}
function linked(row) { return row ? records.find(x => (row.flKey && recordKey(x) === row.flKey) || (x.county === row.c && norm(x.certificate_number) === norm(row.caseNo))) : null; }
function lockFor(county, caseNo) {
  const r = records.find(x => x.county === county && norm(x.certificate_number) === norm(caseNo));
  if (!r || r.skip_traced) return null;
  const route = skipTraceRoute(r, {currentOwner: r.current_owner});
  return route.kind === 'claimed' ? 'ALREADY CLAIMED / COMPETING CLAIM — paid skip trace blocked, no credit used. ' + route.reason
    : route.kind === 'encumbered' ? 'ENCUMBERED — senior lien exceeds surplus; paid skip trace locked, no credit used. Override it on the Florida deal card after verifying the lien.' : null;
}
const caseLock = row => { const r = linked(row); return r ? lockFor(r.county, r.certificate_number) : null; };
const approachForCase = row => { const r = linked(row); return r ? recommendedApproach(r, today()) : null; };

function packetSection(index) {
  const row = surplus[index], r = linked(row), host = document.querySelector('#v7Drawer #v7DrawerMessage');
  document.querySelector('#v7Drawer .fl-packet')?.remove();
  if (!row || !host) return;
  if (!r) {
    // Manually entered cases (no clerk-list link) still get the 1-tap notary packet.
    if (!window.ddNotary?.notaryWorksheetHtml) return;
    const county = String(row.c || '').replace(/, [A-Z]{2}$/, '');
    const box = document.createElement('section'); box.className = 'fl-packet'; box.setAttribute('aria-label', 'Notary packet');
    box.innerHTML = `<h3>Notary packet</h3><label for="flClerkAddr">Clerk’s mailing address (${esc(county)} County)</label>
     <textarea id="flClerkAddr" rows="3">${esc(settings.clerkAddresses?.[row.c] || KNOWN_CLERK_ADDRESSES[county] || '')}</textarea>
     <button type="button" class="btn ghost" data-fl-manual-notary>Build Notary Packet</button>
     <p class="small">Pre-filled printable Claim Worksheet &amp; Cover Sheet with the approved independent notary wording.</p><p class="small fl-packet-out" role="status"></p>`;
    host.before(box);
    box.addEventListener('change', e => {
      if (e.target.id === 'flClerkAddr') { settings.clerkAddresses = {...(settings.clerkAddresses || {}), [row.c]: e.target.value.trim()}; save(); }
    });
    box.addEventListener('click', e => {
      if (e.target.closest('[data-fl-manual-notary]')) window.v7NotaryPacket?.open(box, index, box.querySelector('.fl-packet-out'));
    });
    return;
  }
  const a = recommendedApproach(r, today()), done = row.flChecklist || {}, ready = a.checklist.filter(i => done[i.id]).length;
  const stage = row.claimStage || 'Researching', at = stage === 'Not pursuing' ? -1 : CLAIM_STAGES.indexOf(stage);
  const box = document.createElement('section'); box.className = 'fl-packet'; box.setAttribute('aria-label', 'Claim packet checklist');
  box.innerHTML = `<h3>Claim Packet Checklist</h3>
   <p class="small">Checking a box only tracks your progress — nothing is mailed or filed.</p>
   <p class="small fl-packet-count">${ready} of ${a.checklist.length} documents ready</p>
   <ul class="fl-checklist">${a.checklist.map(i => `<li><label><input type="checkbox" data-fl-check="${i.id}"${done[i.id] ? ' checked' : ''}> ${esc(i.label)}</label></li>`).join('')}</ul>
   <h4>Milestones</h4><ol class="fl-miles">${MILESTONES.map(m => { const hit = at >= CLAIM_STAGES.indexOf(m); return `<li><button type="button" class="fl-mile${hit ? ' done' : ''}" data-fl-mile="${esc(m)}" aria-pressed="${hit}">${hit ? '✓ ' : ''}${esc(m)}</button></li>`; }).join('')}</ol>
   <p class="small">Current stage: <b class="fl-stage">${esc(stage)}</b>. Checking every document moves the case to Packet compiled; record Claim filed and Paid only after they happen.</p><p class="small fl-packet-out" role="status"></p>`;
  host.before(box);
  box.addEventListener('change', e => {
    const id = e.target.dataset.flCheck; if (!id) return;
    surplus[index].flChecklist = {...(surplus[index].flChecklist || {}), [id]: e.target.checked}; save();
    const all = a.checklist.every(i => surplus[index].flChecklist[i.id]);
    const moved = all && CLAIM_STAGES.indexOf(surplus[index].claimStage || 'Researching') < CLAIM_STAGES.indexOf('Packet compiled') && surplus[index].claimStage !== 'Not pursuing';
    if (moved) setClaimStage(index, 'Packet compiled');
    packetSection(index);
    if (moved) document.querySelector('#v7Drawer .fl-packet-out').textContent = 'All documents ready — moved to Packet compiled.';
  });
  window.v7Vetting?.packet(box, index, a);
  box.addEventListener('click', e => {
    const m = e.target.closest('[data-fl-mile]'); if (!m) return;
    setClaimStage(index, m.dataset.flMile); packetSection(index);
  });
}
document.addEventListener('rdp:deal-open', e => { if (e.detail.kind === 'surplus') packetSection(Number(e.detail.index)); });

function settingsBox() {
  const host = $('view-settings'); if (!host || $('flSheetsBox')) return;
  const cfg = settings.flSheets || {};
  const box = document.createElement('details'); box.id = 'flSheetsBox';
  box.innerHTML = `<summary><b>Google Sheets deal sync</b></summary>
   <p class="small">After each Florida clerk import, new active deals of ${money(WEBHOOK_MIN)} or more are sent to the <b>${esc(TRACKER)}</b> sheet. Paste the sheet’s Apps Script web-app URL (Deploy → New deployment → Web app → Anyone).</p>
   <label for="flSheetsUrl">Apps Script web-app URL</label><input id="flSheetsUrl" type="url" inputmode="url" placeholder="https://script.google.com/macros/s/…/exec" value="${esc(cfg.url || '')}">
   <label class="fl-check"><input id="flSheetsOn" type="checkbox"${cfg.enabled ? ' checked' : ''}> Send new $10,000+ active Florida deals automatically</label>
   <button type="button" class="btn" id="flSheetsSave">Save Sheets sync</button> <button type="button" class="btn ghost" id="flSheetsTest">Send a test row</button><p id="flSheetsStatus" class="small" role="status"></p>
   <details class="small"><summary>Apps Script for the tracker sheet</summary><pre class="fl-code">const COLS=['county','certificate_number','parcel_number','previous_owner','entity_type','surplus_balance','status','auction_date','escheat_deadline','escheat_estimated','legal_address','mailing_address','probate_cases','book_pages'];
function doPost(e){
  const d=JSON.parse(e.postData.contents);
  const ss=SpreadsheetApp.getActive();
  const sh=ss.getSheetByName('Florida Deals')||ss.insertSheet('Florida Deals');
  if(sh.getLastRow()===0)sh.appendRow(['received_at',...COLS]);
  d.deals.forEach(x=>sh.appendRow([new Date(),...COLS.map(c=>x[c]??'')]));
  return ContentService.createTextOutput('ok');
}</pre></details>`;
  host.append(box);
  const status = $('flSheetsStatus');
  $('flSheetsSave').addEventListener('click', () => {
    const url = $('flSheetsUrl').value.trim(), enabled = $('flSheetsOn').checked;
    if (url && !/^https:\/\/\S+$/.test(url)) { status.textContent = 'Use the https:// web-app URL from Apps Script.'; return; }
    if (enabled && !url) { status.textContent = 'Paste the web-app URL before turning sync on.'; return; }
    settings.flSheets = {url, enabled}; save(); status.textContent = enabled ? 'Saved. New $10,000+ active Florida deals will be sent after each import.' : 'Saved. Sheets sync is off.';
  });
  $('flSheetsTest').addEventListener('click', async () => {
    const url = $('flSheetsUrl').value.trim();
    if (!/^https:\/\/\S+$/.test(url)) { status.textContent = 'Paste the https:// web-app URL first.'; return; }
    try {
      await fetch(url, {method: 'POST', mode: 'no-cors', headers: {'Content-Type': 'text/plain;charset=utf-8'}, body: JSON.stringify({tracker: TRACKER, source: 'test', sent_at: new Date().toISOString(), deals: [{county: 'Leon', certificate_number: 'TEST-ROW', previous_owner: 'TEST ROW — DELETE ME', surplus_balance: 10000, status: 'ACTIVE_COUNTY'}]})});
      status.textContent = 'Test row sent. Check the "Florida Deals" tab in the sheet.';
    } catch (e) { status.textContent = 'Could not reach that URL: ' + e.message; }
  });
}

function init() {
  if (!$('flImport')) return;
  fillCounties();
  $('flImportOpen').addEventListener('click', () => {
    const form = $('flImportForm'), show = form.hidden; form.hidden = !show; $('flImportOpen').setAttribute('aria-expanded', String(show));
    if (show) $('flCounty').focus();
  });
  $('flCounty').addEventListener('change', preview);
  $('flFile').addEventListener('change', preview);
  $('flImportRun').addEventListener('click', runImport);
  $('flShowEscheated').addEventListener('change', e => { showEscheated = e.target.checked; renderDeals(); });
  $('flImport').addEventListener('click', onClick);
  settingsBox();
  wireBatchBar();
  wirePreset();
  renderDeals();
  cloudLoad();
  setInterval(() => { if (cloudSession?.user?.id && cloudLoadedFor !== cloudSession.user.id) cloudLoad(); }, 4000);
}

// Reviewed scanner results onto the linked clerk record; the existing audit, locks and v80 routing then re-derive everything.
function applyScan(row, p) {
  const r = linked(row); if (!r) return null;
  const patch = {};
  if (p.owner) { r.previous_owner = p.owner; r.entity_type = entityType(p.owner); patch.previous_owner = p.owner; patch.entity_type = r.entity_type; }
  if (p.balance != null) { r.surplus_balance = p.balance; patch.surplus_balance = p.balance; }
  if (p.deceased) r.deceased = true;
  if (p.probateCases?.length) r.probate_cases = [...new Set([...(Array.isArray(r.probate_cases) ? r.probate_cases : String(r.probate_cases || '').split(/\s*·\s*/).filter(Boolean)), ...p.probateCases])];
  if (p.liens?.length) r.liens = [...(r.liens || []), ...p.liens.filter(i => !(r.liens || []).some(x => x.text === i.text))];
  if (p.sunbiz) { r.sunbiz = p.sunbiz; patch.sunbiz = p.sunbiz; }
  if (Object.keys(patch).length) cloudPatch(r, patch);
  auditChanged(r, '');
  return r;
}
async function workerReviewed(r) {
  const w = r?.worker_enrichment; if (!r || !w) return;
  delete r.worker_enrichment; r.worker_status = 'applied'; persist();
  cloudPatch(r, {worker_status: 'applied'});
  if (cloudSession?.user?.id) {
    try {
      await cloudRefresh?.();
      await cloudRequest('/rest/v1/fl_worker_enrichments?id=eq.' + encodeURIComponent(w.id) + '&owner_id=eq.' + encodeURIComponent(cloudSession.user.id), {method: 'PATCH', headers: {Prefer: 'return=minimal'}, body: JSON.stringify({status: 'applied', applied_at: new Date().toISOString()})});
    } catch {}
  }
  renderDeals();
}
window.flClerk = {renderDeals, syncFromCase, updateContacts, priorContacts, records: () => records, cloudLoad, caseLock, lockFor, approachForCase, linked, applyScan, sameStreet, workerReviewed, setCounty: c => { countyFilter = c || ''; renderDeals(); }};
init();
if (typeof render === 'function' && surplus.some(s => s.flKey)) render();
