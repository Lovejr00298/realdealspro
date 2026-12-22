// County-document scanner: validates uploads, asks gpt-5.4-mini for strict JSON, and returns a sanitized extract for user review.
export const SCAN_MODEL = 'gpt-5.4-mini';
export const MAX_FILES = 6, MAX_FILE_BYTES = 8 * 1024 * 1024, MAX_TOTAL_BYTES = 18 * 1024 * 1024;
export const SCAN_TYPES: Record<string, 'image' | 'pdf'> = { 'image/png': 'image', 'image/jpeg': 'image', 'image/webp': 'image', 'image/gif': 'image', 'application/pdf': 'pdf' };
export type ScanFile = { name: string; type: string; data: string };
export type ScanContext = { county?: string; caseNo?: string; owner?: string };

const str = { type: 'string' }, num = { type: ['number', 'null'] };
const obj = (properties: Record<string, unknown>) => ({ type: 'object', additionalProperties: false, required: Object.keys(properties), properties });
export const SCAN_SCHEMA = obj({
  document_types: { type: 'array', items: { type: 'string', enum: ['tax_deed_parties', 'overbid', 'dr513', 'official_records', 'docket', 'other'] } },
  remaining_balance: num,
  original_overbid: num,
  payouts: { type: 'array', items: obj({ payee_type: { type: 'string', enum: ['government', 'lienholder', 'owner', 'other'] }, payee: str, amount: num, date: str }) },
  parties: { type: 'array', items: obj({ name: str, role: str }) },
  former_owners: { type: 'array', items: str },
  probate_cases: { type: 'array', items: str },
  deceased_estate: { type: 'boolean' },
  records: { type: 'array', items: obj({ doc: { type: 'string', enum: ['MTG', 'LN', 'JUD', 'SAT', 'REL', 'DEED', 'OTHER'] }, recorded: str, book: str, page: str, instrument: str, amount: num, party: str, releases_book: str, releases_page: str, releases_instrument: str }) },
  notes: str,
});

export const SCAN_PROMPT = `You read Florida county clerk / comptroller portal screenshots and PDFs (Tax Deed Parties tab, Overbid / surplus balance pages, DR-513 notices, Official Records search results, court dockets) for a surplus-funds case.
Return only facts printed in the documents. Never guess. Use null or empty strings/arrays when a value is not shown.
- remaining_balance: the exact surplus / overbid amount still held by the clerk after all disbursements shown. original_overbid: the overbid before any payouts.
- payouts: every disbursement already paid. payee_type government = tax collector, county, clerk fees, municipality or state; lienholder = mortgage lender, lien or judgment creditor; owner = former owner, heirs or estate.
- parties: every named party with its role as printed (e.g. "Titleholder", "Former owner", "Lienholder", "Mortgagee", "Personal Representative").
- former_owners: owner-of-record / titleholder names exactly as printed, most authoritative first. Exclude the tax-deed buyer, lenders and government.
- probate_cases: probate case numbers such as 2021-CP-001234 or 21-1234-PR exactly as printed.
- deceased_estate: true only if a document shows the owner is deceased, an "Estate of" party, or a probate (CP / PR) case.
- records: each recorded document. doc MTG = mortgage; LN = lien, code-enforcement or tax lien; JUD = judgment; SAT = satisfaction; REL = release; DEED = deed. Dates as YYYY-MM-DD. For SAT/REL, fill releases_* with the book/page or instrument of the mortgage or lien it satisfies when printed.
- notes: one short sentence on anything that needs human review (illegible amounts, conflicting balances, competing claims, interpleader).`;

const b64Bytes = (data: string) => { const s = data.replace(/\s/g, ''); return Math.floor(s.length * 3 / 4) - (s.endsWith('==') ? 2 : s.endsWith('=') ? 1 : 0); };
export function validateFiles(files: unknown): string | null {
  if (!Array.isArray(files) || !files.length) return 'Choose at least one screenshot or PDF.';
  if (files.length > MAX_FILES) return `Scan up to ${MAX_FILES} files at a time.`;
  let total = 0;
  for (const f of files as ScanFile[]) {
    if (!f || typeof f.data !== 'string' || !f.data) return 'A file could not be read. Choose it again.';
    if (!SCAN_TYPES[f.type]) return `${String(f.name || 'File').slice(0, 80)} is not a PNG, JPG, WEBP, GIF or PDF.`;
    if (!/^[A-Za-z0-9+/=\s]+$/.test(f.data)) return 'A file could not be read. Choose it again.';
    const n = b64Bytes(f.data); total += n;
    if (n > MAX_FILE_BYTES) return `${String(f.name || 'File').slice(0, 80)} is over 8 MB. Crop the screenshot or split the PDF.`;
  }
  if (total > MAX_TOTAL_BYTES) return 'These files are over 18 MB together. Scan fewer at a time.';
  return null;
}

export function openaiRequest(files: ScanFile[], ctx: ScanContext = {}) {
  const context = `Case context (may be wrong or a placeholder; trust the documents): county ${ctx.county || 'unknown'}, case/certificate ${ctx.caseNo || 'unknown'}, owner on file ${ctx.owner || 'unknown'}.`;
  const content: unknown[] = [{ type: 'input_text', text: context }];
  for (const f of files) {
    const url = `data:${f.type};base64,${f.data.replace(/\s/g, '')}`;
    content.push(SCAN_TYPES[f.type] === 'pdf' ? { type: 'input_file', filename: String(f.name || 'document.pdf').slice(0, 120), file_data: url } : { type: 'input_image', image_url: url, detail: 'high' });
  }
  return { model: SCAN_MODEL, input: [{ role: 'system', content: SCAN_PROMPT }, { role: 'user', content }], text: { format: { type: 'json_schema', name: 'county_document_scan', strict: true, schema: SCAN_SCHEMA } } };
}

const clip = (v: unknown, n = 160) => String(v ?? '').replace(/\s+/g, ' ').trim().slice(0, n);
const money = (v: unknown) => typeof v === 'number' && Number.isFinite(v) && v >= 0 && v < 1e10 ? Math.round(v * 100) / 100 : null;
const day = (v: unknown) => /^\d{4}-\d{2}-\d{2}$/.test(String(v)) ? String(v) : '';
const list = (v: unknown, n = 40) => Array.isArray(v) ? v.slice(0, n) : [];
const DOCS = new Set(['MTG', 'LN', 'JUD', 'SAT', 'REL', 'DEED', 'OTHER']), PAYEES = new Set(['government', 'lienholder', 'owner', 'other']);
const TYPES = new Set(['tax_deed_parties', 'overbid', 'dr513', 'official_records', 'docket', 'other']);
export type ScanExtract = ReturnType<typeof sanitizeExtract>;
export function sanitizeExtract(x: any) {
  if (!x || typeof x !== 'object' || Array.isArray(x)) throw Error('The scan result was not structured data.');
  return {
    document_types: [...new Set(list(x.document_types, 10).map(String).filter(t => TYPES.has(t)))],
    remaining_balance: money(x.remaining_balance),
    original_overbid: money(x.original_overbid),
    payouts: list(x.payouts).map((p: any) => ({ payee_type: PAYEES.has(p?.payee_type) ? p.payee_type : 'other', payee: clip(p?.payee, 120), amount: money(p?.amount), date: day(p?.date) })).filter(p => p.payee || p.amount != null),
    parties: list(x.parties).map((p: any) => ({ name: clip(p?.name, 120), role: clip(p?.role, 60) })).filter(p => p.name),
    former_owners: [...new Set(list(x.former_owners, 10).map(n => clip(n, 120).toUpperCase()).filter(Boolean))],
    probate_cases: [...new Set(list(x.probate_cases, 10).map(n => clip(n, 40).toUpperCase()).filter(Boolean))],
    deceased_estate: x.deceased_estate === true,
    records: list(x.records, 60).map((r: any) => ({ doc: DOCS.has(r?.doc) ? r.doc : 'OTHER', recorded: day(r?.recorded), book: clip(r?.book, 10).replace(/\D/g, ''), page: clip(r?.page, 10).replace(/\D/g, ''), instrument: clip(r?.instrument, 20).replace(/\D/g, ''), amount: money(r?.amount), party: clip(r?.party, 80),
      releases_book: clip(r?.releases_book, 10).replace(/\D/g, ''), releases_page: clip(r?.releases_page, 10).replace(/\D/g, ''), releases_instrument: clip(r?.releases_instrument, 20).replace(/\D/g, '') })),
    notes: clip(x.notes, 400),
  };
}

export function outputText(data: any): string {
  if (typeof data?.output_text === 'string') return data.output_text;
  for (const item of data?.output || []) for (const c of item?.content || []) {
    if (c?.type === 'refusal') throw Error('The scanner declined to read these files.');
    if (c?.type === 'output_text' && typeof c.text === 'string') return c.text;
  }
  throw Error('The scanner returned no result.');
}

type Fetch = (url: string, init: RequestInit) => Promise<Response>;
// One OpenAI request per scan; failures are reported, never retried automatically. The key never leaves the server.
export async function scanDocuments(body: any, key: string, doFetch: Fetch = fetch): Promise<{ status: number; body: Record<string, unknown> }> {
  if (!key) return { status: 503, body: { error: 'AI scanning is not connected yet. Add OPENAI_API_KEY in Supabase → Edge Functions → Secrets.', code: 'not_configured' } };
  const problem = validateFiles(body?.files);
  if (problem) return { status: 400, body: { error: problem } };
  const files = (body.files as ScanFile[]).map(f => ({ name: clip(f.name, 120), type: f.type, data: f.data }));
  let res: Response;
  try {
    res = await doFetch('https://api.openai.com/v1/responses', { method: 'POST', headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' }, body: JSON.stringify(openaiRequest(files, body?.context || {})), signal: AbortSignal.timeout(120000) });
  } catch (e) {
    return { status: 504, body: { error: (e as Error)?.name === 'TimeoutError' ? 'The scan timed out. Try fewer or smaller files. Nothing was changed.' : 'Could not reach the scanner. Nothing was changed.' } };
  }
  let data: any = null;
  try { data = await res.json(); } catch { /* handled below */ }
  if (!res.ok) {
    const code = clip(data?.error?.code || data?.error?.type || res.status, 60);
    return { status: 502, body: { error: `The scanner could not read these files (${code}). Nothing was changed.`, code } };
  }
  try {
    return { status: 200, body: { model: SCAN_MODEL, files: files.length, extract: sanitizeExtract(JSON.parse(outputText(data))) } };
  } catch (e) {
    return { status: 502, body: { error: `${(e as Error).message} Nothing was changed.` } };
  }
}
