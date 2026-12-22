// Florida clerk surplus-list parsing, triage and credit-safe routing (Fla. Stat. § 197.582, Ch. 717).
import {ownerEntity, collectionRoute} from './deal-intel.mjs?v=56';
export const FL_PINNED = ['Polk', 'Leon', 'Hillsborough', 'Orange', 'Osceola', 'Lake', 'Duval', 'Pasco', 'Pinellas'];
export const FL_COUNTIES = ['Alachua', 'Baker', 'Bay', 'Bradford', 'Brevard', 'Broward', 'Calhoun', 'Charlotte', 'Citrus', 'Clay', 'Collier', 'Columbia', 'DeSoto', 'Dixie', 'Duval', 'Escambia', 'Flagler', 'Franklin', 'Gadsden', 'Gilchrist', 'Glades', 'Gulf', 'Hamilton', 'Hardee', 'Hendry', 'Hernando', 'Highlands', 'Hillsborough', 'Holmes', 'Indian River', 'Jackson', 'Jefferson', 'Lafayette', 'Lake', 'Lee', 'Leon', 'Levy', 'Liberty', 'Madison', 'Manatee', 'Marion', 'Martin', 'Miami-Dade', 'Monroe', 'Nassau', 'Okaloosa', 'Okeechobee', 'Orange', 'Osceola', 'Palm Beach', 'Pasco', 'Pinellas', 'Polk', 'Putnam', 'Santa Rosa', 'Sarasota', 'Seminole', 'St. Johns', 'St. Lucie', 'Sumter', 'Suwannee', 'Taylor', 'Union', 'Volusia', 'Wakulla', 'Walton', 'Washington'];
export const FL_COUNTY_ORDER = [...FL_PINNED, ...FL_COUNTIES.filter(c => !FL_PINNED.includes(c))];

// Aliases in priority order; the first alias that matches a header wins.
export const FIELD_ALIASES = {
  certificate_number: ['Certificate Number', 'Certificate #', 'Cert Number', 'Cert #', 'Tax Deed Number', 'Tax Deed #', 'TD #', 'TD Number', 'TD No', 'File #', 'File Number', 'Case #', 'Case Number'],
  parcel_number: ['Parcel Number', 'Parcel ID', 'Parcel #', 'Parcel', 'PIN', 'Strap', 'Strap Number', 'Account #', 'Account Number'],
  previous_owner: ['Previous Owner Name', 'Previous Owner', 'Former Owner Name', 'Former Owner', 'Titleholder', 'Title Holder', 'Owner of Record', 'Assessed Name', 'Owner Name'],
  legal_address: ['Legal Address', 'Property Address', 'Situs Address', 'Location Address', 'Site Address', 'Physical Address'],
  mailing_address: ['Mailing Address', 'Owner Mailing Address', 'Notice Address', 'Mail Address'],
  legal_description: ['Legal Description', 'Legal Desc', 'Legal', 'Subdivision'],
  surplus_balance: ['Remaining Surplus Balance', 'Surplus Balance', 'Surplus Amount', 'Overbid', 'Overbid Amount', 'Excess Proceeds', 'Excess Funds', 'Balance', 'Remaining Balance'],
  auction_date: ['Auction Date', 'Sale Date', 'Tax Deed Sale Date', 'Date of Sale'],
  escheat_deadline: ['State Notification Date', 'Escheat Date', 'Deadline', 'Remittance Date', 'Claim Deadline'],
};
export const FIELDS = Object.keys(FIELD_ALIASES);
// Optional audit columns some clerks and title vendors add; used by the automatic lien and docket pre-check.
export const AUDIT_ALIASES = {
  open_liens_reported: ['Open Liens', 'Open Lien Balance', 'Open Lien Total', 'Unsatisfied Liens', 'Senior Liens', 'Outstanding Liens', 'Mortgage Balance', 'Lien Amount', 'Liens'],
  claim_status_reported: ['Claim Status', 'Surplus Claim Status', 'Claims Filed', 'Claim Filed', 'Disbursement Status', 'Docket Status', 'Claims', 'Disbursed'],
};
const ALL_ALIASES = {...FIELD_ALIASES, ...AUDIT_ALIASES};
export const ESCHEAT_DAYS = 365;
export const URGENT_DAYS = 90;
export const WEBHOOK_MIN = 10000;

const normHeader = h => String(h ?? '').toLowerCase().replace(/#/g, ' number ').replace(/\bno\b\.?/g, ' number ').replace(/[^a-z0-9]+/g, ' ').trim();

export function mapHeaders(headers) {
  const norm = headers.map(normHeader), used = new Set(), map = {};
  for (const fuzzy of [false, true]) {
    for (const field of Object.keys(ALL_ALIASES)) {
      if (field in map) continue;
      for (const alias of ALL_ALIASES[field]) {
        const a = normHeader(alias);
        if (fuzzy && !a.includes(' ')) continue;
        const i = norm.findIndex((h, j) => !used.has(j) && h && (fuzzy ? (' ' + h + ' ').includes(' ' + a + ' ') : h === a));
        if (i >= 0) { map[field] = i; used.add(i); break; }
      }
    }
  }
  return map;
}

export function parseDelimited(text) {
  text = String(text).replace(/^\uFEFF/, '');
  const first = text.split(/\r?\n/).find(l => l.trim()) || '';
  const delim = [',', '\t', ';', '|'].map(d => [d, first.split(d).length]).sort((a, b) => b[1] - a[1])[0][0];
  const rows = []; let row = [], cell = '', quoted = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (quoted) {
      if (ch === '"') { if (text[i + 1] === '"') { cell += '"'; i++; } else quoted = false; }
      else cell += ch;
    } else if (ch === '"' && !cell.trim()) { quoted = true; cell = ''; }
    else if (ch === delim) { row.push(cell); cell = ''; }
    else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && text[i + 1] === '\n') i++;
      row.push(cell); rows.push(row); row = []; cell = '';
    } else cell += ch;
  }
  if (cell !== '' || row.length) { row.push(cell); rows.push(row); }
  return rows.map(r => r.map(c => String(c).trim())).filter(r => r.some(Boolean));
}

// Minimal .xlsx reader (first worksheet) using the browser/Node DecompressionStream.
export async function parseXlsx(buffer) {
  const bytes = new Uint8Array(buffer), view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let eocd = -1;
  for (let i = bytes.length - 22; i >= Math.max(0, bytes.length - 65557); i--) if (view.getUint32(i, true) === 0x06054b50) { eocd = i; break; }
  if (eocd < 0) throw Error('This file is not a valid .xlsx workbook. Save it as .xlsx or CSV and try again.');
  const count = view.getUint16(eocd + 10, true); let p = view.getUint32(eocd + 16, true);
  const files = {}, dec = new TextDecoder();
  for (let n = 0; n < count; n++) {
    const method = view.getUint16(p + 10, true), size = view.getUint32(p + 20, true);
    const nameLen = view.getUint16(p + 28, true), extra = view.getUint16(p + 30, true), comment = view.getUint16(p + 32, true);
    const local = view.getUint32(p + 42, true), name = dec.decode(bytes.subarray(p + 46, p + 46 + nameLen));
    files[name] = {method, size, local};
    p += 46 + nameLen + extra + comment;
  }
  const read = async name => {
    const f = files[name]; if (!f) return null;
    const start = f.local + 30 + view.getUint16(f.local + 26, true) + view.getUint16(f.local + 28, true);
    const data = bytes.subarray(start, start + f.size);
    if (f.method === 0) return dec.decode(data);
    if (f.method !== 8) throw Error('Unsupported .xlsx compression.');
    const stream = new Blob([data]).stream().pipeThrough(new DecompressionStream('deflate-raw'));
    return dec.decode(await new Response(stream).arrayBuffer());
  };
  const unxml = s => s.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&#(\d+);/g, (_, d) => String.fromCharCode(d)).replace(/&amp;/g, '&');
  const textOf = xml => unxml([...xml.matchAll(/<t[^>]*>([\s\S]*?)<\/t>/g)].map(m => m[1]).join(''));
  const shared = [...((await read('xl/sharedStrings.xml')) || '').matchAll(/<si>([\s\S]*?)<\/si>/g)].map(m => textOf(m[1]));
  let sheet = 'xl/worksheets/sheet1.xml';
  const wb = await read('xl/workbook.xml'), rels = await read('xl/_rels/workbook.xml.rels');
  const rid = wb && (wb.match(/<sheet\b[^>]*r:id="([^"]+)"/) || [])[1];
  const target = rid && rels && (rels.match(new RegExp('<Relationship\\b[^>]*Id="' + rid + '"[^>]*Target="([^"]+)"')) || rels.match(new RegExp('<Relationship\\b[^>]*Target="([^"]+)"[^>]*Id="' + rid + '"')) || [])[1];
  if (target) sheet = target.startsWith('/') ? target.slice(1) : 'xl/' + target.replace(/^\.\//, '');
  const xml = await read(sheet);
  if (!xml) throw Error('The workbook has no readable worksheet.');
  const col = ref => { let n = 0; for (const c of ref.replace(/\d+/g, '')) n = n * 26 + c.charCodeAt(0) - 64; return n - 1; };
  const rows = [];
  for (const r of xml.matchAll(/<row\b[^>]*>([\s\S]*?)<\/row>/g)) {
    const row = [];
    for (const c of r[1].matchAll(/<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)) {
      const attrs = c[1], body = c[2] || '', ref = (attrs.match(/\br="([A-Z]+\d+)"/) || [])[1];
      const type = (attrs.match(/\bt="([^"]+)"/) || [])[1];
      const v = (body.match(/<v>([\s\S]*?)<\/v>/) || [])[1];
      let value = type === 's' ? shared[Number(v)] ?? '' : type === 'inlineStr' ? textOf(body) : unxml(v ?? '');
      row[ref ? col(ref) : row.length] = String(value).trim();
    }
    rows.push(Array.from(row, x => x ?? ''));
  }
  return rows.filter(r => r.some(Boolean));
}

export function parseMoney(value) {
  const s = String(value ?? '').trim();
  if (!s) return NaN;
  const neg = /^\(.*\)$/.test(s) || /^-/.test(s);
  const n = Number(s.replace(/[()$,\s-]/g, ''));
  return Number.isFinite(n) ? (neg ? -n : n) : NaN;
}

const iso = (y, m, d) => {
  const t = new Date(Date.UTC(y, m - 1, d));
  return t.getUTCFullYear() === y && t.getUTCMonth() === m - 1 && t.getUTCDate() === d ? t.toISOString().slice(0, 10) : '';
};
export function parseDate(value) {
  const s = String(value ?? '').trim();
  if (!s) return '';
  if (/^\d{5}(\.\d+)?$/.test(s)) { const n = Number(s); if (n > 20000 && n < 80000) return new Date(Date.UTC(1899, 11, 30) + Math.floor(n) * 86400000).toISOString().slice(0, 10); }
  let m = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/);
  if (m) return iso(+m[1], +m[2], +m[3]);
  m = s.match(/^(\d{1,2})[/.-](\d{1,2})[/.-](\d{2}|\d{4})\b/);
  if (m) { let y = +m[3]; if (m[3].length === 2) y += y < 70 ? 2000 : 1900; return iso(y, +m[1], +m[2]); }
  const t = new Date(s);
  return Number.isNaN(t.getTime()) ? '' : iso(t.getFullYear(), t.getMonth() + 1, t.getDate());
}
export function addDays(isoDate, days) {
  const t = new Date(isoDate + 'T00:00:00Z'); t.setUTCDate(t.getUTCDate() + days); return t.toISOString().slice(0, 10);
}
const daysBetween = (from, to) => Math.round((Date.parse(to + 'T00:00:00Z') - Date.parse(from + 'T00:00:00Z')) / 86400000);

export const STATUS = {
  ACTIVE_COUNTY: {rank: 0, cls: 'fl-active', label: 'ACTIVE_COUNTY · Fla. Stat. § 197.582 active county claim'},
  URGENT_COUNTY: {rank: 0, cls: 'fl-urgent', label: 'URGENT_COUNTY · county window closes soon'},
  NEEDS_DATE: {rank: 1, cls: 'fl-unknown', label: 'Needs sale date · confirm the county window with the clerk'},
  ESCHEATED_TO_STATE: {rank: 2, cls: 'fl-escheated', label: 'Past County Window — Verify on FLTreasureHunt.gov + Ch. 717 Fee Rules'},
};
export function triage(record, today) {
  if (!record.escheat_deadline) return {status: 'NEEDS_DATE', days: null};
  const days = daysBetween(today, record.escheat_deadline);
  return {status: days < 0 ? 'ESCHEATED_TO_STATE' : days <= URGENT_DAYS ? 'URGENT_COUNTY' : 'ACTIVE_COUNTY', days};
}
// Clean active/urgent → needs date → encumbered → already claimed → escheated (hidden unless toggled).
export function sortRank(r) {
  if (r.status === 'ESCHEATED_TO_STATE') return 4;
  const f = dealFlags(r);
  return f.claimed ? 3 : f.encumbered ? 2 : STATUS[r.status].rank;
}
export function sortDeals(records, {county = '', showEscheated = false, today}) {
  const net = r => dealFlags(r).audit.estimated_net_surplus ?? r.surplus_balance ?? 0;
  return records
    .map(r => ({...r, ...triage(r, today)}))
    .filter(r => (!county || r.county === county) && (showEscheated || r.status !== 'ESCHEATED_TO_STATE'))
    .map(r => ({...r, rank: sortRank(r), net: net(r)}))
    .sort((a, b) => a.rank - b.rank || b.net - a.net || String(a.certificate_number).localeCompare(String(b.certificate_number)));
}

export const ENTITY_LABELS = {INDIVIDUAL: 'Individual', TRUST: 'Trust', LIFE_ESTATE: 'Life estate', ESTATE: 'Estate', LLC_CORP: 'LLC / Corp', MULTI_HEIR: 'Multiple owners / heirs'};
export const entityType = ownerEntity;

export function probateCases(text) {
  const s = String(text || '').toUpperCase(), out = [];
  const add = v => { if (!out.includes(v)) out.push(v); };
  for (const m of s.matchAll(/#?\b(\d{2}|\d{4})\s*-?\s*CP\s*-?\s*(\d{1,7})\b/g)) add(`${m[1]}-CP-${m[2]}`);
  for (const m of s.matchAll(/#?\b(\d{2}|\d{4})\s*-\s*(\d{1,7})\s*-?\s*PR\b/g)) add(`${m[1]}-${m[2]}PR`);
  for (const m of s.matchAll(/\bPR\s*-?\s*(\d{2}|\d{4})\s*-\s*(\d{1,7})\b/g)) add(`${m[1]}-${m[2]}PR`);
  return out;
}

export function bookPages(text) {
  const s = String(text || '').toUpperCase(), out = [];
  const re = /\b(O\s*R\s*B|O\s*\.?\s*R\.?|D\s*\.?\s*B\.?|P\s*\.?\s*B\.?|DEED\s+BOOK|PLAT\s+BOOK|OFFICIAL\s+RECORDS?(?:\s+BOOK)?|BOOK|BK)\s*\.?\s*(?:BOOK|BK)?\s*\.?\s*(\d{1,5})\s*(?:\/|,\s*(?:PAGES?|PGS?)?\.?|\s*(?:PAGES?|PGS?|P)\.?)\s*(\d{1,5})\b/g;
  for (const m of s.matchAll(re)) {
    const k = m[1].replace(/[\s.]/g, '');
    const type = /^(DB|DEEDBOOK)$/.test(k) ? 'DB' : /^(PB|PLATBOOK)$/.test(k) ? 'PB' : 'OR';
    const label = `${type} ${Number(m[2])}/${Number(m[3])}`;
    if (!out.some(x => x.label === label)) out.push({type, book: String(Number(m[2])), page: String(Number(m[3])), label});
  }
  return out;
}

const SUFFIX = /^(JR|SR|II|III|IV|V|ESQ|MD)$/;
const FILLER = /^(ESTATE|EST|OF|THE|HEIRS?|UNKNOWN|DECEASED|DEC|DECD|ETAL|ET|AL|LIFE|TRUSTEE|TRUSTEES|TR|TRS|REVOCABLE|REV|LIVING|TRUST|AS|AKA|MR|MRS|MS|DR|DTD|U\/A|UA|PERSONAL|REPRESENTATIVE|PR)$/;
export function lastFirstName(name) {
  const raw = String(name || '').toUpperCase().split(/\s+(?:AND|&)\s+|;|\//)[0].trim();
  if (['LLC_CORP'].includes(entityType(raw))) return raw.replace(/\s+/g, ' ');
  const clean = w => w.replace(/[^A-Z'-]/g, '');
  if (raw.includes(',')) {
    const [last, rest] = raw.split(',', 2);
    const first = rest.split(/\s+/).map(clean).filter(w => w.length > 1 && !SUFFIX.test(w) && !FILLER.test(w))[0];
    const l = last.split(/\s+/).map(clean).filter(w => w && !FILLER.test(w) && !SUFFIX.test(w)).join(' ');
    return [l, first].filter(Boolean).join(' ');
  }
  const words = raw.replace(/\bU\/A\b.*$|\bDTD\b.*$|\bDATED\b.*$/, '').split(/\s+/).map(clean).filter(w => w && !SUFFIX.test(w) && !FILLER.test(w));
  if (words.length < 2) return words.join(' ');
  return `${words.at(-1)} ${words[0]}`;
}
export function hasMiddle(name) {
  const words = String(name || '').toUpperCase().split(/\s+(?:AND|&)\s+/)[0].split(/[^A-Z'-]+/).filter(w => w && !SUFFIX.test(w) && !FILLER.test(w));
  return words.length >= 3;
}

const ADDR = {STREET: 'ST', AVENUE: 'AVE', AV: 'AVE', ROAD: 'RD', DRIVE: 'DR', LANE: 'LN', COURT: 'CT', BOULEVARD: 'BLVD', CIRCLE: 'CIR', PLACE: 'PL', TERRACE: 'TER', HIGHWAY: 'HWY', PARKWAY: 'PKWY', TRAIL: 'TRL', WAY: 'WAY', NORTH: 'N', SOUTH: 'S', EAST: 'E', WEST: 'W', NORTHEAST: 'NE', NORTHWEST: 'NW', SOUTHEAST: 'SE', SOUTHWEST: 'SW', APARTMENT: 'APT', SUITE: 'STE', UNIT: 'UNIT'};
const ADDR_MORE = {STR: 'ST', STRT: 'ST', AVN: 'AVE', AVEN: 'AVE', AVENU: 'AVE', AVNUE: 'AVE', DRV: 'DR', DRIV: 'DR', LNE: 'LN', RD: 'RD', BLV: 'BLVD', BOUL: 'BLVD', BOULV: 'BLVD', CRT: 'CT', CRCL: 'CIR', CIRC: 'CIR', TERR: 'TER', PKY: 'PKWY', PARKWY: 'PKWY', HWAY: 'HWY', HIWAY: 'HWY', TRL: 'TRL', TR: 'TRL',
  FIRST: '1ST', SECOND: '2ND', THIRD: '3RD', FOURTH: '4TH', FIFTH: '5TH', SIXTH: '6TH', SEVENTH: '7TH', EIGHTH: '8TH', NINTH: '9TH', TENTH: '10TH'};
const UNIT_WORDS = new Set(['APT', 'UNIT', 'STE', 'LOT', 'BLDG', 'SPC', 'RM', '#']);
function streetParts(address) {
  const words = String(address || '').toUpperCase().split(',')[0].replace(/#/g, ' # ').replace(/[.]/g, ' ').split(/\s+/).filter(Boolean)
    .map(w => ADDR[w] || ADDR_MORE[w] || w).map((w, i) => i === 0 ? w.replace(/^0+(?=\d)/, '') : w);
  const cut = words.findIndex((w, i) => i > 0 && (w === 'APARTMENT' || UNIT_WORDS.has(w)));
  if (cut < 0) return {street: words.join(' '), unit: ''};
  const unit = words.slice(cut + 1).find(w => !UNIT_WORDS.has(w)) || '';
  return {street: words.slice(0, cut).join(' '), unit: unit.replace(/^0+(?=\d)/, '')};
}
/** Uppercase street line with USPS suffix/direction/ordinal abbreviations (STREET→ST, LANE→LN, AVENUE→AVE, DRIVE→DR…) and the unit split off. */
export function normalizeStreet(address) { const p = streetParts(address); return [p.street, p.unit && 'UNIT ' + p.unit].filter(Boolean).join(' '); }
/** True when two addresses are the same street address after normalization; a unit on only one side still matches. */
export function sameStreet(a, b) {
  const x = streetParts(a), y = streetParts(b);
  if (!x.street || !y.street) return false;
  const street = x.street === y.street || y.street.startsWith(x.street + ' ') || x.street.startsWith(y.street + ' ');
  return street && (!x.unit || !y.unit || x.unit === y.unit);
}
const PLACEHOLDER_OWNER = /\b(VERIFY|SEE\s+(?:CLERK|DOCKET|PARTIES)|PARTIES\s+TAB|COMPTROLLER|NOT\s+(?:LISTED|AVAILABLE|PROVIDED)|TO\s+BE\s+DETERMINED|TBD|UNKNOWN\s+OWNER)\b|^\s*(?:UNKNOWN|N\/?A|NONE|-+|\?+)?\s*$/i;
/** Clerk-list owner fields that are instructions or blanks rather than a name, e.g. "VERIFY ON COMPTROLLER PARTIES TAB". */
export function isPlaceholderOwner(name) { return PLACEHOLDER_OWNER.test(String(name ?? '')); }
const ownerWords = n => String(n || '').toUpperCase().split(/\s+(?:AND|&)\s+/)[0].split(/[^A-Z']+/).filter(w => w.length > 1 && !SUFFIX.test(w) && !FILLER.test(w));
export function sameOwner(a, b) {
  const x = ownerWords(a), y = new Set(ownerWords(b));
  return x.length > 0 && x.every(w => y.has(w));
}

/**
 * Decide where a paid skip trace may run. Property-address lookups return whoever owns the parcel now
 * (usually the tax-deed buyer), so they are locked unless a safe route exists.
 */
export function skipTraceRoute(record, {currentOwner = null} = {}) {
  const flags = dealFlags(record);
  if (flags.claimed) return {locked: true, kind: 'claimed', target: null, via: null, reason: flags.docket.reason};
  if (flags.encumbered && !record.override_encumbered) return {locked: true, kind: 'encumbered', overridable: true, target: null, via: null,
    reason: `Unsatisfied liens of record (${usd(flags.audit.total_unsatisfied_senior_liens)}) meet or exceed the reported surplus (${usd(record.surplus_balance)}).`};
  if (record.alt_route?.address) return {locked: false, target: record.alt_route.address, name: record.alt_route.name || record.previous_owner, via: record.alt_route.via};
  const offsite = !!record.mailing_address && !sameStreet(record.legal_address, record.mailing_address);
  if (offsite) return {locked: false, target: record.mailing_address, name: record.previous_owner, via: 'offsite_mailing'};
  const stillOwner = currentOwner && sameOwner(record.previous_owner, currentOwner);
  if (stillOwner && record.mailing_address) return {locked: false, target: record.mailing_address, name: record.previous_owner, via: 'owner_of_record'};
  return {
    locked: true, target: null, via: null, strictNameAllowed: hasMiddle(record.previous_owner),
    reason: !record.mailing_address ? 'The clerk list has no mailing address for the former owner.'
      : currentOwner ? `The mailing address is the sold property and the parcel now belongs to ${currentOwner}.`
      : 'The mailing address is the sold property, which now belongs to the tax-deed buyer.',
  };
}

export function recordKey(r) { return ['FL', r.county, String(r.certificate_number || '').trim().toUpperCase()].join('|'); }

export function normalizeRows(rows, county, today) {
  let headerAt = -1, map = {};
  for (let i = 0; i < Math.min(rows.length, 25); i++) {
    const m = mapHeaders(rows[i]);
    if (Object.keys(m).length >= 3 && ('certificate_number' in m || 'parcel_number' in m)) { headerAt = i; map = m; break; }
  }
  if (headerAt < 0) throw Error('Could not find the column headers. The file needs a header row with a certificate or tax-deed number, an owner and a surplus amount.');
  if (!('certificate_number' in map)) throw Error('No certificate or tax-deed number column was found, so rows can’t be matched on re-import.');
  const headers = rows[headerAt], records = [], skipped = [];
  for (const [n, row] of rows.slice(headerAt + 1).entries()) {
    const get = f => (f in map ? String(row[map[f]] ?? '').trim() : '');
    const cert = get('certificate_number');
    if (!cert || /^(total|grand total)/i.test(cert)) { if (row.some(Boolean)) skipped.push({row: headerAt + n + 2, reason: 'No certificate number'}); continue; }
    const balance = parseMoney(get('surplus_balance'));
    const auction = parseDate(get('auction_date'));
    const statedDeadline = parseDate(get('escheat_deadline'));
    const r = {
      state: 'FL', county, certificate_number: cert,
      parcel_number: get('parcel_number'), previous_owner: get('previous_owner').replace(/\s+/g, ' '),
      legal_address: get('legal_address').replace(/\s+/g, ' '), mailing_address: get('mailing_address').replace(/\s+/g, ' '),
      legal_description: get('legal_description'),
      surplus_balance: Number.isFinite(balance) ? Math.round(balance * 100) / 100 : null,
      auction_date: auction || null,
      escheat_deadline: statedDeadline || (auction ? addDays(auction, ESCHEAT_DAYS) : null),
      escheat_estimated: !statedDeadline && !!auction,
    };
    if ('open_liens_reported' in map) { const l = parseMoney(get('open_liens_reported')); r.open_liens_reported = Number.isFinite(l) ? Math.round(l * 100) / 100 : null; }
    if ('claim_status_reported' in map) r.claim_status_reported = get('claim_status_reported');
    records.push(enrich(r));
  }
  return {records, skipped, map, headers, headerRow: headerAt + 1};
}

export function enrich(r) {
  const route = skipTraceRoute(r);
  return {
    ...r,
    entity_type: entityType(r.previous_owner),
    probate_cases: probateCases(r.legal_description),
    book_pages: bookPages(r.legal_description),
    has_offsite_mailing: !!r.mailing_address && !sameStreet(r.legal_address, r.mailing_address),
    skip_trace_lock: route.locked,
  };
}

export function mergeRecords(existing, incoming) {
  const byKey = new Map(existing.map(r => [recordKey(r), r]));
  let added = 0, updated = 0; const fresh = [];
  for (const r of incoming) {
    const k = recordKey(r), prior = byKey.get(k);
    if (prior) {
      updated++;
      byKey.set(k, {...prior, ...r, previous_owner: isPlaceholderOwner(r.previous_owner) && !isPlaceholderOwner(prior.previous_owner) ? prior.previous_owner : r.previous_owner, deceased: prior.deceased, skip_traced: prior.skip_traced || false, contacts: prior.contacts || null, alt_route: prior.alt_route || null, sheets_sent_at: prior.sheets_sent_at || null,
        liens: prior.liens || [], docket: prior.docket || [], override_encumbered: !!prior.override_encumbered, audited_at: prior.audited_at || null});
    } else { added++; fresh.push(k); byKey.set(k, {...r, skip_traced: false, contacts: null}); }
  }
  return {records: [...byKey.values()], added, updated, fresh};
}

export function sheetsPayload(records, today) {
  return records
    .filter(r => r.surplus_balance >= WEBHOOK_MIN && ['ACTIVE_COUNTY', 'URGENT_COUNTY'].includes(triage(r, today).status) && !r.sheets_sent_at && !dealFlags(r).claimed && !dealFlags(r).encumbered)
    .map(r => ({
      state: 'FL', county: r.county, certificate_number: r.certificate_number, parcel_number: r.parcel_number,
      previous_owner: r.previous_owner, entity_type: r.entity_type, legal_address: r.legal_address, mailing_address: r.mailing_address,
      surplus_balance: r.surplus_balance, auction_date: r.auction_date, escheat_deadline: r.escheat_deadline,
      escheat_estimated: r.escheat_estimated, status: triage(r, today).status,
      probate_cases: r.probate_cases.join(' · '), book_pages: r.book_pages.map(b => b.label).join(' · '),
      estimated_net_surplus: dealFlags(r).audit.estimated_net_surplus, recommended_approach: recommendedApproach(r, today).title,
    }));
}

// ---- Open-lien net-surplus audit, already-claimed docket check and Recommended Approach ----
const usd = v => Number.isFinite(v) ? '$' + v.toLocaleString('en-US', {minimumFractionDigits: 2, maximumFractionDigits: 2}) : 'unknown';
export const LIEN_DOCS = {MTG: 'Mortgage', SAT: 'Satisfaction / release', LN: 'Lien / judgment'};
const DATE_RE = /\b(\d{1,2}\/\d{1,2}\/(?:\d{4}|\d{2})|\d{4}-\d{2}-\d{2})\b/;
const MONEY_RE = /\$\s?\d[\d,]*(?:\.\d{2})?|\b\d{1,3}(?:,\d{3})+(?:\.\d{2})?\b/;
const INSTR_RE = /\b(?:INSTR(?:UMENT)?|DOC(?:UMENT)?|CFN|INST)\s*(?:NO|NUMBER)?\s*[#:.]?\s*(\d{6,})/g;
export function docType(text) {
  const u = ' ' + String(text || '').toUpperCase().replace(/[^A-Z]+/g, ' ') + ' ';
  if (/ (SAT|SATIS|SATISFACTION|REL|RELEASE|RLS|RELS|DISCHARGE|CANCELLATION) /.test(u)) return 'SAT';
  if (/ (ASGN|ASSIGNMENT|ASG|AMTG|LIS PENDENS|LP|NOTICE OF COMMENCEMENT|NOC) /.test(u)) return null;
  if (/ (MTG|MORT|MORTGAGE|HELOC|MTGE|MODIFICATION) /.test(u)) return 'MTG';
  if (/ (LN|LIEN|LIENS|JUD|JUDG|JUDGMENT|JUDGEMENT|FJ|CLAIM OF LIEN|CODE ENFORCEMENT|FTL|IRS|CL) /.test(u)) return 'LN';
  return null;
}
const refsOf = line => [...bookPages(line).map(b => b.label), ...[...String(line).toUpperCase().matchAll(INSTR_RE)].map(m => 'INSTR ' + m[1])];
export function parseRecordsIndex(text) {
  const out = [];
  for (const line of String(text || '').split(/\r?\n/).map(l => l.trim()).filter(Boolean)) {
    const doc = docType(line); if (!doc) continue;
    const refs = refsOf(line), money = line.match(MONEY_RE), date = line.match(DATE_RE);
    const ofRef = /\b(?:OF|RE|FOR|RELEASING|SATISFYING)\s+(?:O\s*R|OR|BK|BOOK|INSTR|DOC|CFN)/i.test(line);
    const own = doc === 'SAT' && refs.length === 1 && ofRef ? '' : refs[0] || '';
    const satisfies = doc === 'SAT' ? (own ? refs.slice(1) : refs) : [];
    const party = line.toUpperCase().replace(DATE_RE, ' ').replace(MONEY_RE, ' ').replace(/\b(?:O\s*R|OR|DB|PB|BK|BOOK|INSTR(?:UMENT)?|DOC|CFN|INST)\b\.?\s*[#:]?\s*[\d/ ,]*(?:PG|PAGE)?\s*\d*/g, ' ')
      .replace(/\b(SAT|SATIS|SATISFACTION|REL|RELEASE|MTG|MORTGAGE|MORT|LN|LIEN|JUD|JUDGMENT|OF|RE|FOR)\b/g, ' ').replace(/[^A-Z0-9&' ]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 60);
    const amount = money ? parseMoney(money[0]) : NaN;
    out.push({doc, recorded: date ? parseDate(date[1]) : '', amount: Number.isFinite(amount) ? amount : null, ref: own, satisfies, party, text: line.slice(0, 200)});
  }
  return out;
}
const PARTY_NOISE = new Set(['BANK', 'MORTGAGE', 'MTG', 'NA', 'INC', 'LLC', 'CORP', 'THE', 'FSB', 'COMPANY', 'LENDING', 'LOAN', 'LOANS', 'HOME', 'FINANCIAL', 'SERVICES', 'TRUST', 'NATIONAL', 'ASSOCIATION', 'FEDERAL', 'SAVINGS', 'CREDIT', 'UNION', 'AND', 'COUNTY', 'CITY', 'FLORIDA', 'STATE']);
const partyWords = p => String(p || '').toUpperCase().split(/[^A-Z0-9]+/).filter(w => w.length >= 3 && !PARTY_NOISE.has(w) && !/^\d+$/.test(w));
const sameParty = (a, b) => { const x = new Set(partyWords(a)); return partyWords(b).some(w => x.has(w)); };

// Mortgages and liens recorded on or before the tax-deed sale, minus recorded satisfactions. Unknown amounts are counted, never assumed $0.
export function lienAudit(record) {
  const surplus = Number.isFinite(record.surplus_balance) ? record.surplus_balance : null;
  const items = Array.isArray(record.liens) ? record.liens : [];
  const sale = record.auction_date || '';
  const charges = items.filter(i => i.doc === 'MTG' || i.doc === 'LN').map(i => ({...i, after_sale: !!(sale && i.recorded && i.recorded > sale), satisfied_by: null}));
  const sats = items.filter(i => i.doc === 'SAT'), unmatched = [];
  for (const sat of sats) {
    const open = charges.filter(c => !c.satisfied_by && !c.after_sale);
    const hit = open.find(c => c.ref && (sat.satisfies || []).includes(c.ref))
      || (!(sat.satisfies || []).length && open.find(c => c.amount != null && sat.amount != null && c.amount === sat.amount && (!c.party || !sat.party || sameParty(c.party, sat.party))))
      || (!(sat.satisfies || []).length && open.filter(c => sameParty(c.party, sat.party)).sort((a, b) => String(a.recorded).localeCompare(String(b.recorded)))[0]);
    if (hit) hit.satisfied_by = sat.ref || sat.recorded || 'recorded satisfaction'; else unmatched.push(sat);
  }
  const open = charges.filter(c => !c.satisfied_by && !c.after_sale);
  const known = open.filter(c => c.amount != null);
  let total = known.reduce((s, c) => s + c.amount, 0), source = items.length ? 'official_records' : null;
  if (!items.length && Number.isFinite(record.open_liens_reported)) { total = record.open_liens_reported; source = 'clerk_list'; }
  total = Math.round(total * 100) / 100;
  const audited = !!source || !!record.audited_at;
  const net = surplus == null ? null : Math.round((surplus - (audited ? total : 0)) * 100) / 100;
  return {audited, source, items: charges, open, unmatched_satisfactions: unmatched, unknown_amounts: open.length - known.length,
    total_unsatisfied_senior_liens: audited ? total : null, estimated_net_surplus: net, encumbered: audited && surplus != null && surplus > 0 && total >= surplus};
}

// Competing claim / disbursement / interpleader activity on the clerk docket (ported from discovery/claim_status.py, plus interpleader).
export function classifyDocket(text) {
  let t = String(text || '');
  t = t.replace(/\b(?:no|not|never|none)\s+(?:surplus\s+)?(?:funds?\s+)?(?:have\s+been\s+|been\s+)?(?:competing\s+)?(?:claims?\s+(?:filed|received|pending)|claimed|disbursed|paid|interpleader)\b/gi, '');
  if (/\binterplea(?:d|der|ding)\b/i.test(t)) return {claimed: true, activity: 'interpleader', label: 'Interpleader notice'};
  if (/\bsurplus\s+disbursed\b|\bfunds?\s+(?:have\s+been\s+|were\s+)?disbursed\b|\bclaim\s+paid\b|\border\s+(?:of|for|on|disbursing|to\s+disburse)\s*(?:surplus|disbursement|funds)?\b|\bdisbursement\s+order\b|\bcertificate\s+of\s+disbursements?\b|\bpaid\s+to\b/i.test(t)) return {claimed: true, activity: 'disbursement', label: 'Disbursement order or payment'};
  if (/\b(?:competing\s+)?claims?\s+(?:filed|received|pending)\b|\bnotice\s+of\s+claim\b|\bmotion\s+(?:for|to\s+disburse)\s+surplus\b|\bpending\s+claim\b|\bcompeting\s+claim\b|\bclaimed\b/i.test(t)) return {claimed: true, activity: 'claim', label: 'Competing surplus claim filed'};
  return {claimed: false, activity: null, label: ''};
}
export const DOCKET_KINDS = {clear: 'No claim, disbursement or interpleader found', claim: 'Competing surplus claim filed', disbursement: 'Disbursement order entered', interpleader: 'Interpleader notice'};
export function docketStatus(record) {
  const entries = Array.isArray(record.docket) ? record.docket : [];
  const hit = entries.find(e => e.kind && e.kind !== 'clear');
  if (hit) return {checked: true, claimed: true, activity: hit.kind, source: hit.source || 'docket review', reason: `${DOCKET_KINDS[hit.kind] || 'Claim activity'} on the clerk docket${hit.filed ? ' (' + hit.filed + ')' : ''}. Paid skip tracing is blocked so no credits go to a closed surplus.`};
  for (const [src, text] of [['clerk list', record.claim_status_reported], ['county feed', record.feed_claim?.claim_activity && record.feed_claim.claim_activity !== 'unverified' ? (record.feed_claim.claim_activity === 'disbursed' ? 'funds disbursed' : 'claim filed') : '']]) {
    const c = classifyDocket(text);
    if (c.claimed) return {checked: true, claimed: true, activity: c.activity, source: src, reason: `${c.label} per the ${src}${text && src === 'clerk list' ? ' (“' + String(text).slice(0, 80) + '”)' : ''}. Paid skip tracing is blocked so no credits go to a closed surplus.`};
  }
  return {checked: entries.length > 0 || !!String(record.claim_status_reported || '').trim() || !!record.feed_claim, claimed: false, activity: null, source: null, reason: ''};
}
export function dealFlags(record) {
  const audit = lienAudit(record), docket = docketStatus(record);
  return {audit, docket, claimed: docket.claimed, encumbered: audit.encumbered};
}

export const MILESTONES = ['Owner contacted', 'Agreement signed', 'Packet compiled', 'Claim filed', 'Paid'];
const item = (id, label) => ({id, label});
export const CHECKLISTS = {
  INDIVIDUAL: [item('agreement', 'Contingent Recovery Agreement (signed by the former owner)'), item('notary', 'Independent, financially disinterested notary (in person or commissioned RON, Fla. Stat. § 117.107(12)) for the agreement and affidavit'), item('id', '2 forms of owner ID'), item('w9', 'IRS Form W-9'), item('affidavit', 'Clerk Surplus Affidavit / claim form'), item('proof', 'Proof of prior ownership (prior deed or tax-deed notice)')],
  LLC_CORP: [item('agreement', 'Contingent Recovery Agreement (signed by an authorized officer or member)'), item('notary', 'Independent, financially disinterested notary (in person or commissioned RON, Fla. Stat. § 117.107(12)) for the agreement and affidavit'), item('authority', 'Sunbiz record or company resolution showing the signer’s authority'), item('id', '2 forms of signer ID'), item('w9', 'IRS Form W-9 with the company EIN'), item('affidavit', 'Clerk Surplus Affidavit / claim form')],
  TRUST: [item('agreement', 'Contingency Agreement (signed by the trustee)'), item('cert_trust', 'Certification of Trust (Fla. Stat. § 736.1017)'), item('death_cert', 'Settlor Death Certificate (if applicable)'), item('id', '2 forms of trustee ID'), item('w9', 'IRS Form W-9'), item('affidavit', 'Clerk Surplus Affidavit / claim form'), item('notary', 'Independent, financially disinterested notary (in person or commissioned RON, Fla. Stat. § 117.107(12)) for the agreement and affidavit')],
  LIFE_ESTATE: [item('agreement', 'Contingent Recovery Agreement (signed by each remainderman)'), item('death_cert', 'Certified death certificate of the life tenant'), item('deed', 'Deed creating the life estate and remainder (Official Records book/page)'), item('id', '2 forms of ID for each remainderman'), item('w9', 'IRS Form W-9 for each remainderman'), item('affidavit', 'Clerk Surplus Affidavit / claim form'), item('notary', 'Independent, financially disinterested notary (in person or commissioned RON, Fla. Stat. § 117.107(12)) for the agreement and affidavit')],
  ESTATE: [item('agreement', 'Contingency Agreement (signed by the Personal Representative)'), item('letters', 'Letters of Administration naming the Personal Representative'), item('death_cert', 'Death Certificate'), item('id', '2 forms of Personal Representative ID'), item('w9', 'IRS Form W-9 (estate EIN)'), item('affidavit', 'Clerk Surplus Affidavit / claim form'), item('attorney', 'Attorney review of the probate route')],
  MULTI_HEIR: [item('agreement', 'Contingency Agreement signed by each heir or co-owner'), item('death_cert', 'Death Certificate (for each deceased owner)'), item('heirship', 'Probate order, summary administration or heirship evidence'), item('id', '2 forms of ID for each signer'), item('w9', 'IRS Form W-9 for each payee'), item('affidavit', 'Clerk Surplus Affidavit / claim form'), item('attorney', 'Attorney review of heir shares')],
};
export const NET_MIN = 10000;

export function recommendedApproach(record, today) {
  const t = triage(record, today), f = dealFlags(record), net = f.audit.estimated_net_surplus;
  const et = record.previous_owner ? entityType(record.previous_owner) : record.entity_type || 'INDIVIDUAL';
  const interpleader = f.docket.activity === 'interpleader';
  const route = collectionRoute({state: 'FL', saleType: 'taxdeed', owner: record.previous_owner || '', entity: et, deceased: record.deceased === true,
    openLiens: f.audit.audited && !f.encumbered ? f.audit.total_unsatisfied_senior_liens || 0 : 0, interpleader});
  const liensNote = f.audit.audited ? '' : ' Liens are not audited yet; run the Lien & Docket Audit before spending credits.';
  const withRoute = a => ({...a, route, handler: a.handler || route.handler, attorney: route.route === 'attorney'});
  if (f.claimed && !interpleader) return {id: 'claimed', badge: 'ALREADY CLAIMED', title: 'Walk Away — Competing Claim on the Docket', reason: f.docket.reason, route: null, attorney: false,
    handler: 'No one: do not spend credits or filing fees on a closed surplus.',
    checklist: [item('docket', 'Pull the clerk docket and confirm the claim or disbursement order'), item('nospend', 'Do not spend skip-trace credits or filing fees'), item('close', 'Mark the case Not pursuing')]};
  if (t.status === 'ESCHEATED_TO_STATE') return {id: 'state', badge: 'STATE CLAIM', title: 'FLTreasureHunt.gov State Claim (Ch. 717 Fee Rules)', route: null, attorney: false,
    handler: 'The owner files with the Florida Division of Unclaimed Property; you can assist only as a claimant’s representative registered under Ch. 717.',
    reason: `The county window ended ${-t.days} days ago, so unclaimed surplus goes to the Florida Division of Unclaimed Property under Ch. 717. File through FLTreasureHunt.gov; any representative agreement must follow Fla. Stat. § 717.135.`,
    checklist: [item('search', 'Find the property on FLTreasureHunt.gov'), item('claim_form', 'Division of Unclaimed Property claim form'), item('id', 'Claimant photo ID'), item('proof', 'Proof of entitlement (prior deed, tax-deed notice, probate papers if deceased)'), item('agreement', 'Ch. 717 recovery or purchase agreement that complies with § 717.135 (fee limits and disclosures)'), item('w9', 'IRS Form W-9')]};
  if (f.encumbered) return {id: 'encumbered', badge: 'ENCUMBERED', title: 'Lienholders Paid First — Verify Payoff Before Any Spend', route: null, attorney: false,
    handler: 'You verify payoffs first; no one files or spends credits until the lien is shown satisfied or subordinate.',
    reason: `Unsatisfied liens of record (${usd(f.audit.total_unsatisfied_senior_liens)}) meet or exceed the reported surplus (${usd(record.surplus_balance)}). Under Fla. Stat. § 197.582(2) the clerk pays recorded lienholders before the former owner, so little or nothing is likely to remain.`,
    checklist: [item('or', 'Confirm each open MTG/LN against Official Records satisfactions (SAT)'), item('payoff', 'Get the lienholder’s payoff or proof the lien was satisfied'), item('override', 'Override the skip-trace lock only after the lien is shown satisfied or subordinate')]};
  const attorneyRoute = route.route === 'attorney';
  const list = attorneyRoute && !['ESTATE', 'MULTI_HEIR'].includes(et) ? [...(CHECKLISTS[et] || CHECKLISTS.INDIVIDUAL).filter(i => i.id !== 'notary'), item('attorney', 'Licensed Florida attorney engaged; attorney review before external delivery')]
    : attorneyRoute ? CHECKLISTS[et === 'MULTI_HEIR' ? 'MULTI_HEIR' : 'ESTATE'] : CHECKLISTS[et] || CHECKLISTS.INDIVIDUAL;
  const amount = net ?? record.surplus_balance;
  if (interpleader) return withRoute({id: 'attorney', badge: route.badge, title: route.title, reason: `${route.reason} Paid skip tracing stays locked until counsel confirms the funds are still unclaimed.`,
    checklist: [item('docket', 'Copy of the interpleader filing and court registry deposit'), ...list]});
  if (t.status === 'URGENT_COUNTY') return withRoute({id: 'expedited', badge: route.badge, title: 'Expedited Filing Priority',
    reason: `The county window closes in ${t.days} days (${record.escheat_deadline}). File with the clerk now, before the surplus is remitted to the state under Ch. 717. ${attorneyRoute ? route.reason : (route.packet || '') + ', no probate or attorney needed.'}${liensNote}`,
    checklist: [item('file_by', `File the clerk surplus claim by ${record.escheat_deadline}`), ...list]});
  if (amount != null && amount < NET_MIN) return withRoute({id: 'small', badge: 'LOW NET', title: 'Low Net — Owner May Claim Directly',
    handler: 'The owner files with the clerk directly; you point them to the claim form and spend no credits.',
    reason: `The estimated net surplus is ${usd(amount)}, under ${usd(NET_MIN)}. Credits and fees would take most of any recovery; the owner can file with the clerk directly.${liensNote}`, checklist: list});
  if (attorneyRoute) return withRoute({id: 'attorney', badge: route.badge, title: route.title, reason: `${usd(amount)} net. ${route.reason}${liensNote}`, checklist: list});
  return withRoute({id: 'direct', badge: route.badge, title: 'Direct County Surplus Claim (Fla. Stat. § 197.582)',
    reason: `${route.packet}, no probate or attorney needed. ${amount == null ? 'Amount not listed' : usd(amount) + ' net'}${t.days != null ? ', ' + t.days + ' days left' : ', confirm the county deadline'}.${liensNote}`, checklist: list});
}
