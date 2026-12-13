// Sends a reviewed deal summary to matched buyers or vetted partners through the deal-dispatch function and shows verified delivery status.
export const STATUS_LABEL = {queued: 'Queued', provider_accepted: 'Sent — provider accepted', delivered: 'Delivered', failed: 'Failed', blocked: 'Blocked — do not contact'};
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const digits = v => String(v || '').replace(/\D/g, '').replace(/^1(?=\d{10}$)/, '');

export function recipientChannels(r, {suppressed, consent, hour}) {
  const email = String(r.email || '').trim(), phone = digits(r.phone);
  return {
    email: !email ? {ok: false, why: 'No email saved'} : !EMAIL.test(email) ? {ok: false, why: 'Email address looks invalid'} : suppressed(email) ? {ok: false, why: 'On the do-not-contact list'} : {ok: true, why: ''},
    sms: phone.length !== 10 ? {ok: false, why: 'No 10-digit phone saved'} : suppressed(phone) ? {ok: false, why: 'On the do-not-contact list'}
      : !consent(phone) ? {ok: false, why: 'No recorded text consent'} : hour < 9 || hour >= 20 ? {ok: false, why: 'Texts send 9 AM–8 PM Eastern'} : {ok: true, why: ''},
  };
}

export function smsText(summary) {
  const text = String(summary || '').split('\n').map(s => s.trim()).filter(Boolean).join(' · ');
  return text.length > 450 ? text.slice(0, 449) + '…' : text;
}

export function addDispatchPanel(body, {kind, dealRef, recipients, summary, subject, request, suppressed, consent, hour, brand = {}, onSent = () => {}}) {
  const section = document.createElement('section');
  section.className = 'v7-live v7-dispatch';
  const who = kind === 'partner' ? 'vetted partners' : 'matched buyers';
  section.innerHTML = '<h3>Send reviewed summary</h3><p class="small">Sends the summary above to the ' + who + ' you select, one message each, from your connected email or text service. Do-not-contact entries are skipped. Texts need recorded consent and only send 9 AM–8 PM Eastern. Delivery status comes from the provider.</p>';
  const list = document.createElement('div'), boxes = [];
  for (const r of recipients) {
    const allowed = recipientChannels(r, {suppressed, consent, hour});
    const field = document.createElement('fieldset');
    const legend = document.createElement('legend');
    legend.textContent = r.name;
    field.append(legend);
    for (const channel of ['email', 'sms']) {
      const label = document.createElement('label'), box = document.createElement('input');
      box.type = 'checkbox';
      box.disabled = !allowed[channel].ok;
      box.dataset.channel = channel;
      box.dataset.reason = allowed[channel].why;
      label.append(box, document.createTextNode(' ' + (channel === 'email' ? 'Email ' + (r.email || '') : 'Text ' + (r.phone || '')) + (allowed[channel].ok ? '' : ' — ' + allowed[channel].why)));
      boxes.push({box, label, channel, recipient: r});
      field.append(label);
    }
    list.append(field);
  }
  if (!recipients.length) list.textContent = 'No ' + who + ' to send to.';
  const confirm = document.createElement('input');
  confirm.type = 'checkbox';
  const confirmLabel = document.createElement('label');
  confirmLabel.append(confirm, document.createTextNode(' I reviewed this summary, and every selected recipient asked to receive deal information from me.'));
  const send = document.createElement('button');
  send.type = 'button';
  send.className = 'btn';
  send.textContent = 'Send to selected recipients';
  const status = document.createElement('p');
  status.setAttribute('role', 'status');
  status.className = 'v7-dispatch-status';
  const logTitle = document.createElement('h4');
  logTitle.textContent = 'Delivery status';
  const log = document.createElement('ul');
  log.className = 'v7-dispatch-log';
  const refresh = document.createElement('button');
  refresh.type = 'button';
  refresh.className = 'btn ghost';
  refresh.textContent = 'Refresh delivery status';
  section.append(list, confirmLabel, send, status, logTitle, log, refresh);
  body.append(section);

  const call = payload => request({action: payload.action, recipient_kind: kind, deal_ref: dealRef, ...payload});
  const showLog = rows => {
    log.replaceChildren(...rows.map(row => {
      const item = document.createElement('li');
      item.textContent = (row.recipient_name || row.contact) + ' · ' + (row.channel === 'sms' ? 'Text' : 'Email') + ' · ' + (STATUS_LABEL[row.status] || row.status) + ' · ' + new Date(row.updated_at || row.created_at).toLocaleString('en-US', {timeZone: 'America/New_York', hour12: true}) + ' Eastern' + (row.detail ? ' — ' + row.detail : '');
      item.dataset.status = row.status;
      return item;
    }));
    if (!rows.length) log.append(Object.assign(document.createElement('li'), {textContent: 'Nothing sent for this deal yet.'}));
  };
  const load = async action => {
    const data = await call({action});
    for (const item of boxes) if (data.configured && !data.configured[item.channel] && !item.box.disabled) {
      item.box.disabled = true;
      item.label.append(document.createTextNode(' — ' + (item.channel === 'sms' ? 'Text' : 'Email') + ' service not connected'));
    }
    showLog(data.dispatches || []);
    return data;
  };
  load('status').catch(error => { status.textContent = error.message; });
  refresh.onclick = async () => {
    refresh.disabled = true;
    try { const data = await load('refresh'); status.textContent = 'Checked ' + data.checked + ' message(s) with the provider.'; }
    catch (error) { status.textContent = error.message; }
    finally { refresh.disabled = false; }
  };
  let busy = false;
  send.onclick = async () => {
    if (busy) return;
    const chosen = boxes.filter(item => item.box.checked && !item.box.disabled);
    if (!chosen.length) { status.textContent = 'Select at least one recipient and channel.'; return; }
    if (!confirm.checked) { status.textContent = 'Confirm you reviewed the summary and recipients first.'; return; }
    busy = true;
    send.disabled = true;
    const results = [];
    let accepted = 0;
    const replyTo = EMAIL.test(String(brand.email || '').trim()) ? String(brand.email).trim() : undefined;
    for (const {box, channel, recipient} of chosen) {
      status.textContent = 'Sending ' + (results.length + 1) + ' of ' + chosen.length + '…';
      try {
        const data = await call({action: 'send', channel, to: channel === 'sms' ? recipient.phone : recipient.email, name: recipient.name, subject, summary: channel === 'sms' ? smsText(summary) : summary,
          consent_source: channel === 'sms' ? consent(digits(recipient.phone))?.source || '' : undefined, reply_to: replyTo, from_name: brand.company || brand.name || undefined});
        accepted++;
        box.checked = false;
        results.push(recipient.name + ' (' + (channel === 'sms' ? 'text' : 'email') + '): ' + STATUS_LABEL[data.dispatch?.status || 'provider_accepted']);
      } catch (error) {
        results.push(recipient.name + ' (' + (channel === 'sms' ? 'text' : 'email') + '): not sent — ' + error.message);
      }
    }
    status.textContent = results.join(' · ');
    try { await load('status'); } catch {}
    busy = false;
    send.disabled = false;
    if (accepted) onSent(accepted, chosen.length);
  };
  return section;
}
