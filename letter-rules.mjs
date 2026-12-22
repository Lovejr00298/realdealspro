// One-off physical letters through Lob: pricing, default wording and checks shared by the Send letter dialog.
export const FIRST_CLASS = 1.066, CERTIFIED_ADD = 6.95;
export const MAIL_CLASSES = {first_class: 'First-Class B&W', certified: 'Certified Mail (First-Class B&W + certified)'};
export const letterCost = mailClass => mailClass === 'certified' ? Math.round((FIRST_CLASS + CERTIFIED_ADD) * 1000) / 1000 : FIRST_CLASS;
export const fmtCost = v => '$' + Number(v).toFixed(3);
export const BLOCKED_WORDING = /guarantee|government|official notice|final notice|you are owed/i;
export const MAX_LETTER = 6000;

export function parseMailing(text) {
  const m = String(text || '').trim().match(/^(.+?),\s*([^,]+?),\s*([A-Za-z]{2})\s+(\d{5}(?:-\d{4})?)$/);
  return m ? {line1: m[1], city: m[2], state: m[3].toUpperCase(), zip: m[4]} : null;
}

export function defaultLetter({kind = 'surplus', name = '', brand = {}, address = '', caseNo = '', verified = false} = {}) {
  const who = String(name || '').trim() || 'Property Owner';
  const contact = [brand.phone && 'call or text ' + brand.phone, brand.email && 'email ' + brand.email].filter(Boolean).join(' or ') || 'contact us';
  const stop = [brand.phone, brand.email].filter(Boolean).join(' or ') || 'the address above';
  const ref = verified && (address || caseNo) ? '\n\nProperty: ' + [address, caseNo && 'Case ' + caseNo].filter(Boolean).join(' · ') : '';
  const middle = kind === 'surplus'
    ? `Our review of public records shows that money from a past property sale may be held for a former owner named ${who}. Former owners and their heirs can often claim these funds.${ref}\n\nWe help former owners confirm whether they qualify and prepare the claim paperwork. Talking with us is free and there is no obligation.`
    : `Public court records show a foreclosure case involving a property in your name.${ref}\n\nYou have options before the sale date, including a fast as-is cash sale or listing with a licensed agent. Talking with us is free and there is no obligation.`;
  const sign = [brand.agent, brand.company || brand.name].filter(Boolean).join('\n');
  return `Dear ${who},\n\n${middle}\n\nPlease ${contact} so we can confirm we have reached the right person.\n\nSincerely,\n${sign}\n\nTo stop receiving mail from us, contact us at ${stop}.`;
}

export function letterProblem({name, address, body, fromAddress, fromConfigured = false, mailClass}) {
  if (!String(name || '').trim()) return 'Enter the recipient’s name.';
  if (String(name).trim().length > 40) return 'Recipient name must be 40 characters or fewer for the envelope.';
  if (!parseMailing(address)) return 'Mailing address must look like "123 Main St, Tampa, FL 33602".';
  if (!fromConfigured && !parseMailing(fromAddress)) return 'Add your business return address in Settings → Branding (like "123 Main St, Tampa, FL 33602").';
  if (!MAIL_CLASSES[mailClass]) return 'Choose First-Class or Certified Mail.';
  if (!String(body || '').trim()) return 'The letter is empty.';
  if (String(body).length > MAX_LETTER) return `The letter is too long (${MAX_LETTER} characters max).`;
  if (BLOCKED_WORDING.test(body)) return 'Remove wording that implies a guarantee or a government notice.';
  return null;
}

export function letterDetail(r) {
  return [r.id, MAIL_CLASSES[r.mailClass] + ' ' + fmtCost(r.cost), r.expectedDeliveryDate && 'expected delivery ' + r.expectedDeliveryDate, 'status ' + (r.status || 'Created'),
    r.trackingNumber && 'tracking ' + r.trackingNumber, r.mode === 'test' ? 'Lob test key: preview only, not printed or charged' : 'Lob live key'].filter(Boolean).join(' · ');
}
