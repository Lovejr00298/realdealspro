// Sends one reviewed deal summary and refreshes delivery results. `admin` is a service-role client; provider keys come from `get`.
import {composeMessage, dispatchProblem, normalizeContact, summaryHash, twilioOutcome, brevoOutcome, type DispatchRequest} from './dispatch-rules.ts';

type Db = {from: (t: string) => any};
type Get = (k: string) => string;
type Fetch = typeof fetch;
const COLUMNS = 'id,recipient_kind,recipient_name,channel,contact,deal_ref,status,provider,provider_status,detail,created_at,updated_at,delivered_at,checked_at';

export const providerReady = (channel: string, get: Get) => channel === 'sms'
  ? Boolean(get('TWILIO_ACCOUNT_SID') && get('TWILIO_AUTH_TOKEN') && get('TWILIO_MESSAGING_SERVICE_SID'))
  : Boolean((get('BREVO_API_KEY') && get('BREVO_FROM_EMAIL')) || (get('SENDGRID_API_KEY') && get('SENDGRID_FROM_EMAIL')));

class ProviderError extends Error { optedOut: boolean; constructor(message: string, optedOut = false) { super(message); this.optedOut = optedOut; } }

async function sendProvider(p: DispatchRequest, body: string, get: Get, fetcher: Fetch, fromName: string) {
  if (p.channel === 'sms') {
    const sid = get('TWILIO_ACCOUNT_SID');
    const r = await fetcher(`https://api.twilio.com/2010-04-01/Accounts/${sid}/Messages.json`, {method: 'POST',
      headers: {Authorization: 'Basic ' + btoa(sid + ':' + get('TWILIO_AUTH_TOKEN')), 'Content-Type': 'application/x-www-form-urlencoded'},
      body: new URLSearchParams({To: '+1' + normalizeContact(p.to), MessagingServiceSid: get('TWILIO_MESSAGING_SERVICE_SID'), Body: body})});
    const data = await r.json().catch(() => ({})) as {sid?: string; status?: string; code?: number};
    if (!r.ok) throw new ProviderError(data.code === 21610 ? 'Recipient replied STOP; added to the do-not-contact list.' : 'Twilio rejected the text (' + (data.code ?? r.status) + ').', data.code === 21610);
    return {provider: 'twilio', id: data.sid || '', status: data.status || 'accepted'};
  }
  const reply = p.reply_to ? {email: p.reply_to} : undefined;
  if (get('BREVO_API_KEY') && get('BREVO_FROM_EMAIL')) {
    const r = await fetcher('https://api.brevo.com/v3/smtp/email', {method: 'POST',
      headers: {'api-key': get('BREVO_API_KEY'), 'Content-Type': 'application/json', Accept: 'application/json'},
      body: JSON.stringify({sender: {email: get('BREVO_FROM_EMAIL'), name: fromName || undefined}, to: [{email: p.to.trim(), name: p.name || undefined}], replyTo: reply, subject: p.subject, textContent: body, tags: ['deal-summary']})});
    const data = await r.json().catch(() => ({})) as {messageId?: string; message?: string};
    if (!r.ok) throw new ProviderError('Brevo rejected the email (' + r.status + ')' + (data.message ? ': ' + String(data.message).slice(0, 160) : '.'));
    return {provider: 'brevo', id: data.messageId || '', status: 'accepted'};
  }
  const r = await fetcher('https://api.sendgrid.com/v3/mail/send', {method: 'POST',
    headers: {Authorization: 'Bearer ' + get('SENDGRID_API_KEY'), 'Content-Type': 'application/json'},
    body: JSON.stringify({personalizations: [{to: [{email: p.to.trim(), name: p.name || undefined}]}], from: {email: get('SENDGRID_FROM_EMAIL'), name: fromName || undefined}, reply_to: reply, subject: p.subject, content: [{type: 'text/plain', value: body}]})});
  if (!r.ok) throw new ProviderError('SendGrid rejected the email (' + r.status + ').');
  return {provider: 'sendgrid', id: r.headers.get('x-message-id') || '', status: 'accepted'};
}

export type SendResult = {status: number; body: Record<string, unknown>};

export async function sendDispatch(admin: Db, userId: string, p: DispatchRequest, {get, fetcher = fetch, now = new Date(), fromName = ''}: {get: Get; fetcher?: Fetch; now?: Date; fromName?: string}): Promise<SendResult> {
  const problem = dispatchProblem(p, now);
  if (problem) return {status: 400, body: {error: problem}};
  if (!providerReady(p.channel, get)) return {status: 400, body: {error: 'The ' + (p.channel === 'sms' ? 'text' : 'email') + ' service is not connected yet.'}};
  const contact = normalizeContact(p.to), subject = p.channel === 'email' ? String(p.subject).trim() : '';
  const body = composeMessage(p.channel, p.summary);
  const base = {user_id: userId, recipient_kind: p.recipient_kind, recipient_name: String(p.name || '').slice(0, 200) || null, channel: p.channel, contact, deal_ref: String(p.deal_ref).trim(), summary_hash: await summaryHash(p.channel, subject, body)};
  const {data: blocked, error: blockError} = await admin.from('outreach_suppression').select('contact').eq('user_id', userId).eq('contact', contact).maybeSingle();
  if (blockError) return {status: 503, body: {error: 'Do-not-contact check unavailable. Nothing was sent.'}};
  if (blocked) {
    const {data} = await admin.from('deal_dispatches').insert({...base, status: 'blocked', detail: 'On the do-not-contact list. Not sent.'}).select(COLUMNS).single();
    return {status: 409, body: {error: 'This contact is on the do-not-contact list. Nothing was sent.', optedOut: true, dispatch: data}};
  }
  const since = new Date(now.getTime() - 86400000).toISOString();
  const {count, error: countError} = await admin.from('deal_dispatches').select('id', {count: 'exact', head: true}).eq('user_id', userId).neq('status', 'blocked').gte('created_at', since);
  if (countError) return {status: 503, body: {error: 'Sending limit check unavailable. Nothing was sent.'}};
  if ((count ?? 0) >= Number(get('DEAL_DISPATCH_DAILY_LIMIT') || 100)) return {status: 429, body: {error: 'Daily deal-summary sending limit reached. Nothing was sent.'}};
  const {data: queued, error: queueError} = await admin.from('deal_dispatches').insert({...base, status: 'queued'}).select(COLUMNS).single();
  if (queueError) return queueError.code === '23505'
    ? {status: 409, body: {error: 'This summary was already sent to this recipient.', alreadySent: true}}
    : {status: 503, body: {error: 'Delivery log unavailable. Nothing was sent.'}};
  let update: Record<string, unknown>, status = 200, error = '';
  try {
    const sent = await sendProvider(p, body, get, fetcher, fromName);
    update = {status: 'provider_accepted', provider: sent.provider, provider_id: sent.id, provider_status: sent.status, detail: 'Accepted by ' + sent.provider + '. Delivery not yet confirmed.'};
  } catch (e) {
    const optedOut = e instanceof ProviderError && e.optedOut;
    error = e instanceof ProviderError ? e.message : 'Provider result uncertain. Check the recipient before resending.';
    if (optedOut) await admin.from('outreach_suppression').insert({user_id: userId, contact, reason: 'Twilio STOP'});
    update = {status: optedOut ? 'blocked' : 'failed', detail: error.slice(0, 500)};
    status = optedOut ? 409 : 502;
  }
  const {data: saved} = await admin.from('deal_dispatches').update({...update, updated_at: now.toISOString()}).eq('id', queued.id).eq('status', 'queued').select(COLUMNS).single();
  const dispatch = saved || {...queued, ...update};
  return {status, body: status === 200 ? {ok: true, dispatch} : {error, dispatch}};
}

async function providerOutcome(row: {provider: string; provider_id: string}, get: Get, fetcher: Fetch) {
  if (row.provider === 'twilio') {
    const sid = get('TWILIO_ACCOUNT_SID');
    const r = await fetcher(`https://api.twilio.com/2010-04-01/Accounts/${sid}/Messages/${encodeURIComponent(row.provider_id)}.json`, {headers: {Authorization: 'Basic ' + btoa(sid + ':' + get('TWILIO_AUTH_TOKEN'))}});
    if (!r.ok) return null;
    const data = await r.json() as {status?: string; error_code?: number | null; error_message?: string | null};
    const status = twilioOutcome(String(data.status || ''));
    return {status, provider_status: String(data.status || ''), detail: status === 'failed' ? 'Carrier reported ' + data.status + (data.error_code ? ' (error ' + data.error_code + ')' : '') + '.' : status === 'delivered' ? 'Carrier confirmed delivery.' : 'Twilio status: ' + data.status + '. Delivery not yet confirmed.'};
  }
  if (row.provider === 'brevo') {
    const r = await fetcher('https://api.brevo.com/v3/smtp/statistics/events?days=30&limit=100&messageId=' + encodeURIComponent(row.provider_id), {headers: {'api-key': get('BREVO_API_KEY'), Accept: 'application/json'}});
    if (!r.ok) return null;
    const events = ((await r.json()) as {events?: {event?: string; reason?: string}[]}).events || [];
    const status = brevoOutcome(events);
    const failure = events.find(e => ['hardBounces', 'invalid', 'blocked', 'error'].includes(String(e.event)));
    return {status, provider_status: events.map(e => e.event).filter(Boolean).slice(0, 6).join(',') || 'accepted', detail: status === 'delivered' ? 'Receiving mail server accepted the message.' : status === 'failed' ? 'Email ' + failure?.event + (failure?.reason ? ': ' + String(failure.reason).slice(0, 160) : '.') : 'Brevo has not reported delivery yet.'};
  }
  return null;
}

export async function refreshDispatches(admin: Db, userId: string, dealRef: string, {get, fetcher = fetch, now = new Date()}: {get: Get; fetcher?: Fetch; now?: Date}) {
  const since = new Date(now.getTime() - 30 * 86400000).toISOString();
  const {data: rows, error} = await admin.from('deal_dispatches').select('id,provider,provider_id').eq('user_id', userId).eq('deal_ref', dealRef).eq('status', 'provider_accepted').gte('created_at', since).limit(25);
  if (error) throw error;
  let checked = 0;
  for (const row of rows || []) {
    if (!row.provider_id || !['twilio', 'brevo'].includes(row.provider)) continue;
    let outcome = null;
    try { outcome = await providerOutcome(row, get, fetcher); } catch { outcome = null; }
    if (!outcome) continue;
    checked++;
    await admin.from('deal_dispatches').update({...outcome, checked_at: now.toISOString(), updated_at: now.toISOString(), delivered_at: outcome.status === 'delivered' ? now.toISOString() : null}).eq('id', row.id).eq('status', 'provider_accepted');
  }
  return checked;
}

export async function listDispatches(admin: Db, userId: string, dealRef: string) {
  const {data, error} = await admin.from('deal_dispatches').select(COLUMNS).eq('user_id', userId).eq('deal_ref', dealRef).order('created_at', {ascending: false}).limit(100);
  if (error) throw error;
  return data || [];
}
