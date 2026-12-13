// Pure rules for sending reviewed deal summaries to matched buyers and vetted partners.
export type DispatchKind = 'buyer' | 'partner';
export type DispatchChannel = 'email' | 'sms';
export type DispatchStatus = 'queued' | 'provider_accepted' | 'delivered' | 'failed' | 'blocked';
export type DispatchRequest = {recipient_kind: DispatchKind; channel: DispatchChannel; to: string; name?: string; deal_ref: string; subject?: string; summary: string; consent_source?: string; reply_to?: string};

export const EMAIL_FOOTER = 'You received this because you asked to receive property opportunities from this sender. To unsubscribe, reply UNSUBSCRIBE.';
export const SMS_FOOTER = 'Reply STOP to opt out.';

export const normalizeContact = (v: string) => {
  const s = String(v || '').trim().toLowerCase();
  return s.includes('@') ? s : s.replace(/\D/g, '').replace(/^1(?=\d{10}$)/, '');
};

export function easternHour(now = new Date()) {
  return Number(new Intl.DateTimeFormat('en-US', {timeZone: 'America/New_York', hour: 'numeric', hourCycle: 'h23'}).format(now));
}
export const smsWindowOpen = (now = new Date()) => { const h = easternHour(now); return h >= 9 && h < 20; };

export function dispatchProblem(p: DispatchRequest, now = new Date()): string | null {
  if (!p || !['buyer', 'partner'].includes(p.recipient_kind)) return 'Choose a buyer or vetted partner.';
  if (!['email', 'sms'].includes(p.channel)) return 'Choose email or text.';
  if (!String(p.to || '').trim() || !String(p.summary || '').trim()) return 'Recipient and reviewed summary are required.';
  const ref = String(p.deal_ref || '').trim();
  if (!ref || ref.length > 400) return 'Deal reference is required.';
  if (String(p.name || '').length > 200) return 'Recipient name is too long.';
  if (String(p.summary).length > (p.channel === 'sms' ? 600 : 4000)) return 'Summary is too long for this channel.';
  if (/guarantee|government|official notice|final notice|you are owed/i.test(p.summary + ' ' + (p.subject ?? ''))) return 'Summary wording implies a guarantee or government notice.';
  if (p.channel === 'email') {
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(p.to).trim())) return 'Invalid email address.';
    const subject = String(p.subject || '').trim();
    if (!subject || subject.length > 200) return 'Email subject is required.';
  } else {
    if (normalizeContact(p.to).length !== 10) return 'Enter a 10-digit US phone number.';
    if (String(p.consent_source || '').trim().length < 5) return 'Record written text consent for this number before sending texts.';
    if (!smsWindowOpen(now)) return 'Quiet hours: texts send between 9 AM and 8 PM Eastern.';
  }
  if (p.reply_to && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(p.reply_to)) return 'Reply-to email in Branding is invalid.';
  return null;
}

export function composeMessage(channel: DispatchChannel, summary: string) {
  const text = String(summary).trim();
  if (channel === 'sms') return /reply stop/i.test(text) ? text : text + '\n' + SMS_FOOTER;
  return /unsubscribe/i.test(text) ? text : text + '\n\n' + EMAIL_FOOTER;
}

export async function summaryHash(channel: string, subject: string, body: string) {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode([channel, subject, body].join('\u0000')));
  return [...new Uint8Array(digest)].map(b => b.toString(16).padStart(2, '0')).join('');
}

// Twilio message status -> stored status. 'sent' only means handed to the carrier.
export function twilioOutcome(status: string): DispatchStatus {
  if (status === 'delivered' || status === 'read') return 'delivered';
  if (status === 'failed' || status === 'undelivered' || status === 'canceled') return 'failed';
  return 'provider_accepted';
}

// Brevo transactional event list for one message -> stored status. A later delivery wins over a soft bounce.
export function brevoOutcome(events: {event?: string}[]): DispatchStatus {
  const seen = new Set((events || []).map(e => String(e.event || '')));
  if (seen.has('delivered')) return 'delivered';
  if (['hardBounces', 'invalid', 'blocked', 'error'].some(e => seen.has(e))) return 'failed';
  return 'provider_accepted';
}
