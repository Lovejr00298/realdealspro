// Deal Details vetting helpers: county portal links, spelling-variant search names, deadline alerts, scan review plans and claim-packet ZIPs.
import {lastFirstName, isPlaceholderOwner, parseRecordsIndex, lienAudit, probateCases, entityType} from './fl-clerk-core.mjs?v=4';
import {collectionRoute} from './deal-intel.mjs?v=56';

const money = n => '$' + Number(n || 0).toLocaleString('en-US', {minimumFractionDigits: 2, maximumFractionDigits: 2});
export const countyName = county => String(county || '').replace(/, [A-Z]{2}$/, '').replace(/ County$/i, '').trim();
export const countyStateOf = county => (String(county || '').match(/, ([A-Z]{2})$/) || [])[1] || 'FL';

// Direct county portals. Tax Deed Case opens the tax-deed case search; Official Records opens the separate recording index.
export const COUNTY_PORTALS = {
  Orange: {taxDeed: 'https://or.occompt.com/', records: 'https://officialrecords.occompt.com/'},
  Osceola: {taxDeed: 'https://officialrecords.osceolaclerk.org/browserviewtd/', records: 'https://officialrecords.osceolaclerk.org/browserview/'},
  Duval: {taxDeed: 'https://taxdeed.duvalclerk.com/', records: 'https://or.duvalclerk.com/'},
  Hillsborough: {taxDeed: 'https://hillsborough.realtaxdeed.com/', records: 'https://publicaccess.hillsclerk.com/oripublicaccess/'},
  Pinellas: {taxDeed: 'https://pinellas.realtaxdeed.com/', records: 'https://officialrecords.mypinellasclerk.org/'},
  Lake: {taxDeed: 'https://lake.realtaxdeed.com/', records: 'https://officialrecords.lakecountyclerk.org/'},
  Polk: {taxDeed: 'https://polk.realtaxdeed.com/'},
  Pasco: {taxDeed: 'https://pasco.realtaxdeed.com/'},
  Leon: {taxDeed: 'https://leon.realtaxdeed.com/'},
};
const STATE_NAMES = {FL: 'Florida', GA: 'Georgia', NC: 'North Carolina', SC: 'South Carolina', OH: 'Ohio', TN: 'Tennessee', IN: 'Indiana', AL: 'Alabama'};
const search = q => 'https://www.google.com/search?q=' + encodeURIComponent(q);
export function portalLinks(county) {
  const name = countyName(county), st = countyStateOf(county), state = STATE_NAMES[st] || st;
  const direct = st === 'FL' ? COUNTY_PORTALS[name] || {} : {};
  return {
    taxDeed: direct.taxDeed ? {url: direct.taxDeed, web: false} : {url: search(`"${name} County" ${state} clerk tax deed case search`), web: true},
    records: direct.records ? {url: direct.records, web: false} : {url: search(`"${name} County" ${state} clerk official records search`), web: true},
  };
}

// Common clerk-index spellings of the same first or last name.
const PHONETIC = [['DEWAYNE', 'DWAYNE', 'DUANE', 'DWAINE'], ['JON', 'JOHN'], ['JONATHAN', 'JOHNATHAN', 'JONATHON'], ['STEVEN', 'STEPHEN', 'STEVAN'], ['JEFFREY', 'GEOFFREY', 'JEFFERY'],
  ['CATHERINE', 'KATHERINE', 'KATHRYN', 'CATHRYN'], ['CARL', 'KARL'], ['ERIC', 'ERIK', 'ERICK'], ['SARA', 'SARAH'], ['ANN', 'ANNE'], ['MARK', 'MARC'], ['PHILIP', 'PHILLIP'],
  ['ALLEN', 'ALAN', 'ALLAN'], ['BRIAN', 'BRYAN'], ['SEAN', 'SHAWN', 'SHAUN'], ['TERESA', 'THERESA'], ['MICHELLE', 'MICHELE'], ['NICHOLAS', 'NICOLAS'], ['KRISTEN', 'KRISTIN', 'CHRISTEN'],
  ['CHRISTINA', 'KRISTINA'], ['JEANETTE', 'JEANNETTE'], ['LORI', 'LAURIE', 'LORIE'], ['TERRY', 'TERRI', 'TERI'], ['DEBORAH', 'DEBRA'], ['CARRIE', 'KARRIE', 'CARIE'],
  ['CAROL', 'CAROLE', 'KAROL'], ['GERALD', 'JERALD'], ['JERRY', 'GERRY'], ['MATTHEW', 'MATHEW'], ['ELIZABETH', 'ELISABETH'], ['GAIL', 'GALE', 'GAYLE'], ['LEANNE', 'LEANN', 'LEEANN'],
  ['CARRIEMAE', 'CARRIE MAE'], ['ANNMARIE', 'ANN MARIE', 'ANNE MARIE'], ['MARYANN', 'MARY ANN', 'MARYANNE'], ['DEANNA', 'DIANA', 'DIANNA'], ['KAREN', 'KARIN', 'CAREN'],
  ['CINDY', 'CINDI'], ['TRACY', 'TRACEY', 'TRACIE'], ['KELLY', 'KELLEY', 'KELLIE'], ['SHERRY', 'SHERRI', 'SHERI', 'CHERI'], ['TONY', 'TONI'], ['MARCUS', 'MARKUS'], ['RAYMOND', 'RAYMON'],
  ['THOMPSON', 'THOMSON', 'TOMPSON'], ['JOHNSON', 'JOHNSTON', 'JONSON'], ['PETERSON', 'PETERSEN'], ['ANDERSON', 'ANDERSEN'], ['HANSON', 'HANSEN'], ['NIELSEN', 'NIELSON', 'NELSON'],
  ['SMITH', 'SMYTH', 'SMYTHE'], ['REID', 'REED', 'READ'], ['GREY', 'GRAY'], ['MEYER', 'MEYERS', 'MYERS', 'MAYER'], ['STEWART', 'STUART'], ['CLARK', 'CLARKE'], ['BROWN', 'BROWNE'], ['GREEN', 'GREENE']];
const altsOf = w => { const g = PHONETIC.find(g => g.includes(w)); const out = g ? g.filter(x => x !== w) : [];
  if (/^MC[A-Z]/.test(w)) out.push('MAC' + w.slice(2)); else if (/^MAC[A-Z]{3}/.test(w)) out.push('MC' + w.slice(3));
  if (/['-]/.test(w)) out.push(w.replace(/['-]/g, ''), w.replace(/['-]/g, ' '));
  if (/^O[A-Z]{3}/.test(w) && !/['-]/.test(w) && /^O(NEAL|NEIL|BRIEN|CONNOR|DONNELL|KEEFE|MALLEY|HARA|ROURKE)/.test(w)) out.push("O'" + w.slice(1));
  return [...new Set(out)]; };
const SUFFIX = /^(JR|SR|II|III|IV|V|ESQ|MD)$/;
const FILLER = /^(ESTATE|EST|OF|THE|HEIRS?|UNKNOWN|DECEASED|DEC|DECD|ETAL|ET|AL|LIFE|TRUSTEE|TRUSTEES|TR|TRS|REVOCABLE|REV|LIVING|TRUST|AS|AKA|MR|MRS|MS|DR|DTD|U\/A|UA|PERSONAL|REPRESENTATIVE|PR)$/;
function nameParts(name) {
  const raw = String(name || '').toUpperCase().split(/\s+(?:AND|&)\s+|;|\//)[0].replace(/\bU\/A\b.*$|\bDTD\b.*$|\bDATED\b.*$/, '').trim();
  const words = s => s.split(/\s+/).map(w => w.replace(/[^A-Z'-]/g, '')).filter(w => w && !SUFFIX.test(w) && !FILLER.test(w));
  if (raw.includes(',')) { const [l, rest] = raw.split(',', 2), r = words(rest); return {last: words(l).join(' '), first: r[0] || '', middles: r.slice(1)}; }
  const w = words(raw); return w.length < 2 ? {last: w[0] || '', first: '', middles: []} : {last: w.at(-1), first: w[0], middles: w.slice(1, -1)};
}
/** One-tap Official Records search variants: full middle, middle initial, and common phonetic spellings of the first and last name. */
export function nameVariants(name) {
  if (!String(name || '').trim() || isPlaceholderOwner(name)) return [];
  if (entityType(name) === 'LLC_CORP') {
    const base = lastFirstName(name), bare = base.replace(/[.,]/g, '').replace(/\s+(LLC|L L C|INC|CORP|CORPORATION|CO|COMPANY|LP|LLP|LTD)$/, '').trim();
    return bare && bare !== base ? [{text: bare, why: 'Without entity suffix'}] : [];
  }
  const {last, first, middles} = nameParts(name); if (!last || !first) return [];
  const base = `${last} ${first}`, out = [];
  const add = (text, why) => { if (text !== base && !out.some(o => o.text === text)) out.push({text, why}); };
  if (middles.length) { add(`${last} ${first} ${middles.join(' ')}`, 'With middle name'); if (middles[0].length > 1) add(`${last} ${first} ${middles[0][0]}`, 'Middle initial'); }
  for (const alt of altsOf(first)) add(`${last} ${alt}`, 'Spelling variant');
  for (const alt of altsOf(last)) add(`${alt} ${first}`, 'Spelling variant');
  if (/['-]/.test(last) || last.includes(' ')) add(`${last.replace(/['\s-]/g, '')} ${first}`, 'Spelling variant');
  return out.slice(0, 8);
}

/** 30d / 14d / 7d alert tiers for an active county window; nothing once the window has passed or with more than 30 days left. */
export function deadlineAlert(days) {
  if (days == null || !Number.isFinite(days) || days < 0 || days > 30) return null;
  const tier = days <= 7 ? 7 : days <= 14 ? 14 : 30;
  return {tier, label: `${tier}d ALERT · ${days === 0 ? 'county window closes today' : days + ' day' + (days === 1 ? '' : 's') + ' left'}`, cls: `v7-due v7-due-${tier}`};
}

const usDate = iso => /^\d{4}-\d{2}-\d{2}$/.test(iso) ? `${iso.slice(5, 7)}/${iso.slice(8, 10)}/${iso.slice(0, 4)}` : '';
const refOf = (book, page, instr) => book && page ? `OR ${book}/${page}` : instr ? `INSTR ${instr}` : '';
/** Scanner records → Official Records index lines the existing lien audit already parses (MTG / LN / JUD charges, SAT / REL releases). */
export function scanRecordLines(records = []) {
  const out = [];
  for (const r of records) {
    if (!['MTG', 'LN', 'JUD', 'SAT', 'REL'].includes(r.doc)) continue;
    const own = refOf(r.book, r.page, r.instrument), rel = refOf(r.releases_book, r.releases_page, r.releases_instrument);
    const party = String(r.party || '').toUpperCase().replace(/[^A-Z0-9&' ]+/g, ' ').replace(/\b(OF|RE|FOR|OR|BK|BOOK|INSTR)\b/g, ' ').replace(/\s+/g, ' ').trim();
    out.push([r.doc, usDate(r.recorded), own, r.amount != null ? money(r.amount) : '', party, ['SAT', 'REL'].includes(r.doc) && rel ? 'OF ' + rel : ''].filter(Boolean).join(' '));
  }
  return out;
}

const PAYEE = {government: 'government', lienholder: 'lienholder', owner: 'owner', other: 'other'};
/** Proposed case changes from a scan; nothing is applied until the user reviews and confirms. */
export function scanPlan(row, x, {record = null} = {}) {
  const changes = [], notes = [];
  const ownerNow = record ? record.previous_owner : row.owner;
  const ownerDoc = x.former_owners?.[0] || (x.parties || []).find(p => /owner|titleholder|grantor|decedent/i.test(p.role))?.name || '';
  if (ownerDoc && isPlaceholderOwner(ownerNow)) changes.push({id: 'owner', label: 'Former owner', from: String(ownerNow || '').trim() || '(blank)', to: ownerDoc});
  else if (ownerDoc && String(ownerNow || '').toUpperCase().trim() !== ownerDoc) notes.push(`Documents name ${ownerDoc}; the owner on file (${ownerNow}) is kept.`);
  const balNow = record ? record.surplus_balance : Math.max(0, Number(row.sale || 0) - Number(row.debt || 0));
  if (x.remaining_balance != null && Math.abs(Number(balNow ?? -1) - x.remaining_balance) >= 0.01) changes.push({id: 'balance', label: 'Remaining overbid balance', from: balNow == null ? 'Not listed' : money(balNow), to: money(x.remaining_balance), value: x.remaining_balance});
  const cases = [...new Set([...(x.probate_cases || []), ...probateCases([x.notes, ...(x.parties || []).map(p => p.name + ' ' + p.role)].join(' '))])];
  const owner = changes.find(c => c.id === 'owner')?.to || ownerNow || '';
  const deceased = !!(cases.length || x.deceased_estate || entityType(owner) === 'ESTATE');
  if (deceased) {
    const st = countyStateOf(record ? 'FL' : row.c), before = collectionRoute({state: st, owner: ownerNow || '', deceased: !!(record ? record.deceased : row.deceased)}).badge;
    const after = collectionRoute({state: st, owner, deceased: true}).badge;
    changes.push({id: 'probate', label: 'Probate / deceased owner', from: (record ? record.deceased : row.deceased) ? 'Deceased on file' : 'Not recorded', to: (cases.length ? 'Probate ' + cases.join(', ') : 'Deceased-estate docket') + (after !== before ? ` · route ${before} → ${after}` : ` · route ${after}`), cases, route: after});
  }
  const sb = x.sunbiz?.matched ? x.sunbiz : null;
  if (sb && entityType(owner) === 'LLC_CORP') {
    const managers = (sb.managers || []).map(m => m.name + (m.title ? ' (' + m.title + ')' : '')).filter(Boolean);
    changes.push({id: 'sunbiz', label: 'Florida Sunbiz entity record', from: record?.sunbiz?.matched ? 'Update attached Sunbiz record' : 'Not attached',
      to: `${sb.status || 'Status listed'} · Registered Agent ${sb.registered_agent || 'not listed'}${sb.principal_address ? ' · Principal ' + sb.principal_address : ''}${managers.length ? ' · Managers: ' + managers.join(', ') : ''}`, sunbiz: sb});
  }
  const existing = new Set((record?.liens || []).map(l => l.text));
  const liens = parseRecordsIndex(scanRecordLines(x.records).join('\n')).filter(i => !existing.has(i.text));
  if (liens.length) {
    const audit = lienAudit({liens: [...(record?.liens || []), ...liens], surplus_balance: x.remaining_balance ?? balNow ?? null, auction_date: record?.auction_date || row.auction || ''});
    const sat = audit.items.filter(c => c.satisfied_by).length;
    changes.push({id: 'liens', label: `Recorded mortgages / liens (${liens.length} document${liens.length > 1 ? 's' : ''})`, from: record?.liens?.length ? `${record.liens.length} on file` : 'None on file',
      to: `${audit.open.length} open${audit.open.length ? ' (' + money(audit.total_unsatisfied_senior_liens) + (audit.unknown_amounts ? ' + ' + audit.unknown_amounts + ' unknown' : '') + ')' : ''}, ${sat} satisfied/released`, items: liens, audit});
  }
  const deeds = (x.records || []).filter(r => r.doc === 'DEED').map(r => refOf(r.book, r.page, r.instrument) || usDate(r.recorded)).filter(Boolean);
  const payouts = (x.payouts || []).filter(p => p.amount != null);
  const paid = Object.fromEntries(Object.keys(PAYEE).map(k => [k, payouts.filter(p => p.payee_type === k).reduce((s, p) => s + p.amount, 0)]));
  if (payouts.length) notes.push('Prior payouts: ' + Object.entries(paid).filter(([, v]) => v).map(([k, v]) => `${PAYEE[k]} ${money(v)}`).join(', ') + '.');
  if (deeds.length) notes.push('Deeds: ' + deeds.join(', ') + '.');
  if (x.notes) notes.push(x.notes);
  return {changes, notes, paid, deeds, cases};
}
/** One-line Case history summary of what was scanned and applied. */
export function scanSummary(plan, applied, files, source = 'scan') {
  const parts = [source === 'worker' ? 'County worker findings reviewed' : `${files} file${files === 1 ? '' : 's'} scanned`];
  for (const c of plan.changes) if (applied.includes(c.id)) parts.push(`${c.label}: ${c.to}`);
  const skipped = plan.changes.filter(c => !applied.includes(c.id)).map(c => c.label);
  if (skipped.length) parts.push('not applied: ' + skipped.join(', '));
  const paid = Object.entries(plan.paid || {}).filter(([, v]) => v).map(([k, v]) => `${k} ${money(v)}`);
  if (paid.length) parts.push('prior payouts ' + paid.join(', '));
  return parts.join(' · ').slice(0, 900);
}

// Store-only ZIP writer (no compression) so packets open on any phone or computer without extra libraries.
const CRC = (() => { const t = new Uint32Array(256); for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; } return t; })();
export function crc32(bytes) { let c = 0xFFFFFFFF; for (let i = 0; i < bytes.length; i++) c = CRC[(c ^ bytes[i]) & 0xFF] ^ (c >>> 8); return (c ^ 0xFFFFFFFF) >>> 0; }
export function zipFiles(files, date = new Date()) {
  const enc = new TextEncoder(), chunks = [], central = []; let offset = 0;
  const time = (date.getHours() << 11) | (date.getMinutes() << 5) | (date.getSeconds() >> 1), day = ((date.getFullYear() - 1980) << 9) | ((date.getMonth() + 1) << 5) | date.getDate();
  for (const f of files) {
    const name = enc.encode(f.name), data = typeof f.data === 'string' ? enc.encode(f.data) : f.data, crc = crc32(data);
    const head = new DataView(new ArrayBuffer(30));
    [[0, 0x04034b50, 4], [4, 20, 2], [6, 0x0800, 2], [8, 0, 2], [10, time, 2], [12, day, 2], [14, crc, 4], [18, data.length, 4], [22, data.length, 4], [26, name.length, 2], [28, 0, 2]].forEach(([o, v, n]) => n === 4 ? head.setUint32(o, v, true) : head.setUint16(o, v, true));
    const dir = new DataView(new ArrayBuffer(46));
    [[0, 0x02014b50, 4], [4, 20, 2], [6, 20, 2], [8, 0x0800, 2], [10, 0, 2], [12, time, 2], [14, day, 2], [16, crc, 4], [20, data.length, 4], [24, data.length, 4], [28, name.length, 2], [30, 0, 2], [32, 0, 2], [34, 0, 2], [36, 0, 2], [38, 0, 4], [42, offset, 4]].forEach(([o, v, n]) => n === 4 ? dir.setUint32(o, v, true) : dir.setUint16(o, v, true));
    chunks.push(new Uint8Array(head.buffer), name, data); central.push(new Uint8Array(dir.buffer), name);
    offset += 30 + name.length + data.length;
  }
  const size = central.reduce((s, c) => s + c.length, 0), end = new DataView(new ArrayBuffer(22));
  [[0, 0x06054b50, 4], [4, 0, 2], [6, 0, 2], [8, files.length, 2], [10, files.length, 2], [12, size, 4], [16, offset, 4], [20, 0, 2]].forEach(([o, v, n]) => n === 4 ? end.setUint32(o, v, true) : end.setUint16(o, v, true));
  const out = new Uint8Array(offset + size + 22); let at = 0;
  for (const c of [...chunks, ...central, new Uint8Array(end.buffer)]) { out.set(c, at); at += c.length; }
  return out;
}
const slug = s => String(s || '').replace(/[^A-Za-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
export const packetName = (county, caseNo) => `${slug(countyName(county)) || 'County'}-County-${slug(caseNo) || 'case'}-Claim-Packet.zip`;
export const packetEntryName = (n, itemId, fileName) => `${String(n).padStart(2, '0')}-${slug(itemId)}-${slug(String(fileName).replace(/\.[^.]+$/, '')) || 'file'}${(String(fileName).match(/\.[A-Za-z0-9]{1,5}$/) || [''])[0].toLowerCase()}`;
/** A clerk mailing address must have a street number, city/state line and ZIP before it goes in the packet. */
export function clerkAddressProblem(text) {
  const t = String(text || '').trim();
  if (!t) return 'Add the clerk’s mailing address first (office, street, city, state ZIP).';
  if (!/\d/.test(t.split(/\n|,/)[0] + t) || !/\b\d{5}(?:-\d{4})?\b/.test(t)) return 'Include the street or P.O. Box and the ZIP code in the clerk’s mailing address.';
  return null;
}

// Cloud checklist attachments: paths are <user id>/<county-case folder>/<item>--<timestamp>-<random>-<safe name>
// inside the private claim-packet-files bucket, so folder segment 1 scopes files to the account owner.
export const ATTACH_BUCKET = 'claim-packet-files';
const fnv = s => { let h = 0x811c9dc5; for (const ch of String(s)) { h ^= ch.codePointAt(0); h = Math.imul(h, 0x01000193) >>> 0; } return h.toString(36); };
export function caseFolder(userId, county, caseKey) {
  const parts = String(caseKey || '').split('|');
  const label = (slug(parts[1] || county) || 'county') + '-' + (slug(parts[2]) || 'case');
  return `${userId}/${label}-${fnv(caseKey)}`.slice(0, 180);
}
export const safeFileName = name => String(name || 'file').replace(/[/\\]+/g, '-').replace(/[^A-Za-z0-9._() -]/g, '').replace(/\s+/g, ' ').trim().slice(0, 120) || 'file';
export function attachmentPath(folder, item, fileName, at = Date.now(), rand = Math.random().toString(36).slice(2, 8)) {
  return `${folder}/${String(item).replace(/[^A-Za-z0-9-]/g, '') || 'file'}--${at}-${rand}-${safeFileName(fileName)}`;
}
export function parseAttachmentPath(path) {
  const parts = String(path || '').split('/');
  const file = parts.pop() || '';
  const m = file.match(/^([A-Za-z0-9-]+)--(\d+)-[a-z0-9]+-(.+)$/);
  if (!m) return null;
  return {item: m[1], at: new Date(Number(m[2])).toISOString(), name: m[3], path: String(path)};
}

// Verified clerk tax-deed / surplus office emails for the combined clerk verification
// email. Only addresses published by the county itself belong here; unknown counties
// leave the To line blank so the user fills it in — never guessed.
export const CLERK_EMAILS = {
  Leon: 'Clerk_TaxDeedAdmin@leoncountyfl.gov',
};

// Verified clerk mailing addresses from each county's own published claim form or clerk
// site. Used only as a starting pre-fill; the field always stays editable.
export const KNOWN_CLERK_ADDRESSES = {
  Orange: 'Orange County Comptroller\nAttn: Tax Deed Dept.\nP. O. Box 38\nOrlando, FL 32802-0038',
  Polk: 'Polk County Clerk of the Circuit Court\nTax Deeds Dept.\n255 North Broadway\nBartow, FL 33830',
  Leon: 'Leon County Clerk of Court\n301 S. Monroe St. Suite #100 Attn: Tax Deed\nTallahassee, FL 32301',
};

/** One combined plain-text clerk verification email for a set of rows in one county. */
export function clerkCheckEmail(county, rows) {
  const name = countyName(county);
  const lines = rows.map(r => {
    const cert = r.certificate_number || r.caseNo || '';
    const parcel = r.parcel_number || r.parcel || '';
    const sale = r.auction_date || r.saleDate || r.auction || '';
    return `• Certificate/case no. ${cert}${parcel ? ' · Parcel ID ' + parcel : ''}${sale ? ' · Sale date ' + sale : ''}`;
  });
  return [
    'To: ' + (CLERK_EMAILS[name] || ''),
    'Subject: Surplus balance verification — ' + name + ' County tax deed certificates',
    '',
    'Dear ' + name + ' County Clerk — Tax Deed Division,',
    '',
    'Could you please confirm for each of the tax deed certificates below whether a surplus balance is still held by the clerk, the current amount, and whether any claims, disbursement orders or interpleader actions have been filed or are pending?',
    '',
    ...lines,
    '',
    'Thank you for your time. Please reply with any forms or steps required to verify these balances.',
    '',
    '(Review each reply yourself — a reported balance does not establish entitlement.)'
  ].join('\n');
}
