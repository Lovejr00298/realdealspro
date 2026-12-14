// Only explicit enrollments and the latest synced milestone are eligible.
export const milestones = ['Claim filed', 'Court approved', 'Paid'];
export const caseKey = (r: Record<string, unknown>) => JSON.stringify([String(r.a || ''), String(r.c || ''), String(r.caseNo || '')]);
export function currentCase(data: any, key: string) {
  const matches = (Array.isArray(data?.surplus) ? data.surplus : []).filter((r: any) => caseKey(r) === key);
  return matches.length === 1 ? matches[0] : null;
}
export const normalizeContact = (channel: string, raw: string) => channel === 'email' ? String(raw).trim().toLowerCase() : String(raw).replace(/\D/g, '').replace(/^1(?=\d{10}$)/, '');
export function enrollmentError(p: any) {
  if (!['email', 'sms'].includes(p?.channel)) return 'Choose email or text.';
  if (typeof p.case_key !== 'string' || p.case_key.length > 2000) return 'Reopen the saved surplus case.';
  const to = normalizeContact(p.channel, p.to || '');
  if (p.channel === 'email' ? !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(to) || to.length > 254 : !/^\d{10}$/.test(to)) return 'Provide a valid email or 10-digit US phone number.';
  if (p.consent !== true || typeof p.consent_source !== 'string' || p.consent_source.trim().length < 5 || p.consent_source.length > 1000) return 'Record the recipient’s permission and its source first.';
  return null;
}
export function sendWindow(now = new Date()) {
  const hour = Number(new Intl.DateTimeFormat('en-US', {timeZone: 'America/New_York', hour: 'numeric', hourCycle: 'h23'}).format(now));
  return hour >= 9 && hour < 20;
}
export function updateMessage(stage: string, reference: string, channel: string, unsubscribe: string) {
  if (!milestones.includes(stage)) throw Error('Unsupported milestone.');
  const detail: Record<string,string> = {'Claim filed':'Your case has been marked Claim filed.', 'Court approved':'Your case has been marked Court approved. Payment timing must still be confirmed.', Paid:'Your case has been marked Paid. Contact your case manager to confirm the disbursement details.'};
  return `SQPR EquitySurplusPro case update — ${reference.slice(0,180)}\n${detail[stage]}\nThis update reflects your case manager’s saved record; it is not a court notice or a promise of payment.\n` + (channel === 'sms' ? 'Reply STOP to opt out.' : `Stop these case updates: ${unsubscribe}`);
}
