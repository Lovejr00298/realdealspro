// Converts an executed e-signature record into a PDF in the browser. The stored record is never changed;
// the original HTML and signature image are embedded unchanged as PDF attachments.
const ENTITIES = {amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', sect: '§', mdash: '—', ndash: '–', rsquo: '’', lsquo: '‘', ldquo: '“', rdquo: '”', hellip: '…', middot: '·', copy: '©', reg: '®', bull: '•'};
const PAGE = [612, 792], MARGIN = 54, WIDTH = PAGE[0] - MARGIN * 2;

export function decodeEntities(text) {
  return String(text).replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (match, key) => {
    if (key[0] !== '#') return ENTITIES[key.toLowerCase()] ?? match;
    const code = key[1].toLowerCase() === 'x' ? parseInt(key.slice(2), 16) : Number(key.slice(1));
    return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : match;
  });
}

// Plain-text blocks in reading order; headings are flagged. Scripts, styles and print-only buttons are dropped.
export function htmlBlocks(html) {
  let s = String(html || '');
  const body = s.match(/<body[^>]*>([\s\S]*)<\/body>/i);
  if (body) s = body[1];
  s = s.replace(/<(script|style|head|title|noscript)\b[^>]*>[\s\S]*?<\/\1>/gi, '')
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/<p class="noprint">[\s\S]*?<\/p>/gi, '')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<h[1-6]\b[^>]*>/gi, '\n\n\u0001').replace(/<\/h[1-6]>/gi, '\n\n')
    .replace(/<li\b[^>]*>/gi, '\n\n• ')
    .replace(/<\/?(p|div|ul|ol|table|tr|section|blockquote|article|header|footer|hr)\b[^>]*>/gi, '\n\n')
    .replace(/<\/?(td|th)\b[^>]*>/gi, ' ')
    .replace(/<[^>]+>/g, '');
  return decodeEntities(s).split(/\n{2,}/)
    .map(t => t.replace(/[ \t\r\f\v\u00a0]+/g, ' ').replace(/ *\n */g, '\n').trim())
    .filter(t => t && t !== '\u0001')
    .map(t => t.startsWith('\u0001') ? {heading: true, text: t.slice(1).trim()} : {heading: false, text: t})
    .filter(b => b.text);
}

export async function sha256Hex(text) {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(String(text)));
  return [...new Uint8Array(digest)].map(b => b.toString(16).padStart(2, '0')).join('');
}

export function signedPdfName(title, id) {
  const base = String(title || '').replace(/[^A-Za-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60) || 'Signed-agreement';
  return base + '-signed-' + String(id || '').replace(/[^0-9a-f]/gi, '').slice(0, 8) + '.pdf';
}

export const easternTime = value => new Date(value).toLocaleString('en-US', {timeZone: 'America/New_York', hour12: true, dateStyle: 'long', timeStyle: 'long'});

export async function buildSignedAgreementPdf(record, PDFLib) {
  const {id, title, document_html: html, signature, signed_name: signedName, signed_at: signedAt, status, signer_user_agent: agent} = record || {};
  if (!PDFLib?.PDFDocument) throw Error('The PDF builder did not load. Refresh the page and try again.');
  if (status && status !== 'signed') throw Error('Only signed agreements can be converted to a signed PDF.');
  if (!html || !String(signedName || '').trim() || !signedAt || Number.isNaN(Date.parse(signedAt))) throw Error('This signature record is incomplete. No PDF was created.');
  if (!/^data:image\/png;base64,[A-Za-z0-9+/=]+$/.test(signature || '')) throw Error('The signature image is missing or invalid. No PDF was created.');
  const when = new Date(signedAt);
  const pdf = await PDFLib.PDFDocument.create();
  pdf.setTitle(String(title || 'Signed agreement') + ' (signed)');
  pdf.setSubject('Electronically signed agreement');
  pdf.setProducer('SQPR EquitySurplusPro');
  pdf.setCreator('SQPR EquitySurplusPro signed-agreement PDF');
  pdf.setCreationDate(when);
  pdf.setModificationDate(when);
  const font = await pdf.embedFont(PDFLib.StandardFonts.TimesRoman), bold = await pdf.embedFont(PDFLib.StandardFonts.TimesRomanBold);
  const supported = new Set(font.getCharacterSet());
  const safe = text => [...String(text)].map(c => c === '\n' || supported.has(c.codePointAt(0)) ? c : c === '\t' ? ' ' : '?').join('');
  const wrap = (text, f, size) => {
    const lines = [];
    for (const raw of safe(text).split('\n')) {
      let line = '';
      for (let word of raw.split(' ')) {
        while (f.widthOfTextAtSize(word, size) > WIDTH) {
          let n = word.length;
          while (n > 1 && f.widthOfTextAtSize(word.slice(0, n), size) > WIDTH) n--;
          if (line) { lines.push(line); line = ''; }
          lines.push(word.slice(0, n));
          word = word.slice(n);
        }
        const next = line ? line + ' ' + word : word;
        if (f.widthOfTextAtSize(next, size) > WIDTH) { lines.push(line); line = word; } else line = next;
      }
      lines.push(line);
    }
    return lines;
  };
  let page, y;
  const newPage = () => { page = pdf.addPage(PAGE); y = PAGE[1] - MARGIN; };
  const draw = (text, f = font, size = 11, after = 6) => {
    for (const line of wrap(text, f, size)) {
      if (y - size < MARGIN + 14) newPage();
      page.drawText(line, {x: MARGIN, y: y - size, size, font: f});
      y -= size * 1.35;
    }
    y -= after;
  };
  newPage();
  const blocks = htmlBlocks(html);
  if (!blocks.length) throw Error('The signed document has no readable text. No PDF was created.');
  if (!blocks[0].heading) draw(title || 'Agreement', bold, 16, 10);
  for (const block of blocks) block.heading ? draw(block.text, bold, 13, 6) : draw(block.text);

  const [documentHash, signatureHash] = await Promise.all([sha256Hex(html), sha256Hex(signature)]);
  const image = await pdf.embedPng(signature);
  const scale = Math.min(240 / image.width, 80 / image.height, 1);
  if (y < MARGIN + 14 + 300) newPage();
  y -= 8;
  page.drawLine({start: {x: MARGIN, y}, end: {x: PAGE[0] - MARGIN, y}, thickness: 0.75});
  y -= 14;
  draw('Electronic signature record', bold, 13, 6);
  page.drawImage(image, {x: MARGIN, y: y - image.height * scale, width: image.width * scale, height: image.height * scale});
  y -= image.height * scale + 10;
  draw('Signed by: ' + String(signedName).trim(), font, 11, 2);
  draw('Signed at: ' + easternTime(when) + ' (' + when.toISOString() + ')', font, 11, 2);
  if (id) draw('Signature request: ' + id, font, 11, 2);
  if (agent) draw('Signer device: ' + agent, font, 9, 2);
  draw('Document SHA-256: ' + documentHash, font, 9, 2);
  draw('Signature image SHA-256: ' + signatureHash, font, 9, 6);
  draw('This PDF was generated automatically from the signed electronic record. The original record and signature image are attached to this PDF unchanged; use them to verify the signature.', font, 9, 0);

  const pages = pdf.getPages();
  pages.forEach((p, i) => p.drawText(safe(`Page ${i + 1} of ${pages.length} · ${id ? 'Request ' + String(id).slice(0, 8) + ' · ' : ''}Document SHA-256 ${documentHash.slice(0, 16)}`), {x: MARGIN, y: 30, size: 8, font}));
  await pdf.attach(new TextEncoder().encode(html), 'original-signed-record.html', {mimeType: 'text/html', description: 'Original electronic record as stored when signed', creationDate: when, modificationDate: when});
  await pdf.attach(signature, 'signature.png', {mimeType: 'image/png', description: 'Signature image captured at signing', creationDate: when, modificationDate: when});
  return pdf.save();
}

export async function signedAgreementFile(record, PDFLib) {
  const bytes = await buildSignedAgreementPdf(record, PDFLib);
  return new File([bytes], signedPdfName(record.title, record.id), {type: 'application/pdf'});
}
