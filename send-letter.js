// Send letter: editable recipient + template, exact cost preview, one Lob request only after the user confirms.
import {MAIL_CLASSES, defaultLetter, fmtCost, formatMailing, letterCost, letterDetail, letterProblem, titleCaseName} from './letter-rules.mjs?v=2';

const listOf = kind => kind === 'surplus' ? surplus : leads;
const caseKeyOf = (kind, row) => kind === 'surplus' ? ['surplus', row.c, row.caseNo || row.a].join(':') : ['lead', row.a].join(':');
const street = s => String(s || '').toUpperCase().replace(/[^A-Z0-9]/g, '');

async function letterApi(payload) {
  if (!cloudSession) throw Error('Sign in to send letters.');
  if (navigator.onLine === false) throw Error('Reconnect to send letters. Nothing was sent.');
  await cloudRefresh();
  return cloudRequest('/functions/v1/send-letter', {method: 'POST', body: JSON.stringify(payload), signal: AbortSignal.timeout(45000)});
}

function logLetter(kind, row0, entry, action, detail) {
  const list = listOf(kind), i = list.indexOf(row0);
  if (i < 0) return row0;
  const next = entry ? {...list[i], letters: [...(list[i].letters || []).filter(l => l.id !== entry.id), entry]} : list[i];
  list[i] = window.v7CaseEvent ? window.v7CaseEvent(next, action, detail) : next;
  save();
  try { render(); } catch {}
  return list[i];
}

window.v7LetterLine = letterDetail;
window.v7LetterTrack = async function (id) {
  const data = await letterApi({action: 'track', id});
  for (const kind of ['surplus', 'lead']) {
    const row = listOf(kind).find(r => r.letters?.some(l => l.id === id));
    if (!row) continue;
    const entry = {...row.letters.find(l => l.id === id), status: data.status, expectedDeliveryDate: data.expectedDeliveryDate, trackingNumber: data.trackingNumber, checked: new Date().toISOString()};
    logLetter(kind, row, entry, 'Letter tracking updated', letterDetail(entry));
    return entry;
  }
  return data;
};

window.v7SendLetter = async function (kind, index) {
  if (!requireWorkspace()) return;
  const row = listOf(kind)[Number(index)];
  if (!row) return;
  document.getElementById('v7SendLetter')?.remove();
  const brand = ddBrand(), unlocked = !!(row.skip_traced || row.contactDetails?.at);
  const mailing = String(row.mail || row.mailing_address || '').trim();
  const onProperty = mailing && row.a && street(mailing).startsWith(street(row.a));
  const caseNo = kind === 'surplus' ? row.caseNo || '' : '';
  const d = document.createElement('dialog');
  d.id = 'v7SendLetter';
  d.setAttribute('aria-label', 'Send letter');
  d.innerHTML = `<header class="v7-drawer-head"><h2>Send letter</h2><button type="button" class="btn ghost">Close</button></header><div class="v7-drawer-body">
<p class="letter-mode" id="letterMode">Checking the Lob connection…</p>
<p class="small">${unlocked ? 'Filled from the unlocked owner record. Check and edit before sending.' : 'Owner not unlocked yet. Enter and verify the name and mailing address yourself.'}</p>
<form id="letterForm" novalidate>
<label for="letterName">Recipient name</label><input type="text" id="letterName" maxlength="40" autocomplete="off">
<label for="letterAddress">Off-site mailing address</label><input type="text" id="letterAddress" autocomplete="off" placeholder="123 Main St, Tampa, FL 33602">
<p class="small" id="letterAddressNote"></p>
<label class="letter-check"><input type="checkbox" id="letterVerified"> Property street and case number are verified — include them in the letter</label>
<fieldset class="letter-class"><legend>Mail class</legend>
<label><input type="radio" name="mailClass" value="first_class" checked> First-Class B&amp;W — ${fmtCost(letterCost('first_class'))}</label>
<label><input type="radio" name="mailClass" value="certified"> Certified Mail — $1.066 + $6.95 = ${fmtCost(letterCost('certified'))}</label></fieldset>
<label for="letterBody">Letter</label><textarea id="letterBody"></textarea>
<p role="status" id="letterStatus"></p>
<div class="letter-buttons"><button class="btn" type="submit">Review letter &amp; cost</button><button class="btn ghost" type="button" id="letterCancel">Cancel</button></div>
</form><section id="letterReview" hidden></section></div>`;
  document.body.append(d);
  const $ = s => d.querySelector(s), form = $('#letterForm'), review = $('#letterReview'), status = $('#letterStatus');
  const close = () => d.close();
  $('header button').onclick = close;
  $('#letterCancel').onclick = close;
  d.addEventListener('close', () => d.remove());
  d.showModal();
  $('#letterName').value = titleCaseName(row.owner || '');
  $('#letterAddress').value = onProperty ? '' : formatMailing(mailing);
  $('#letterAddressNote').textContent = onProperty ? 'The saved mailing address matches the property, so it was left blank. Enter a verified off-site address.' : mailing ? '' : 'No off-site mailing address on file yet.';
  const verified = $('#letterVerified');
  if (!row.a && !caseNo) verified.disabled = true;
  let edited = false;
  const draft = () => defaultLetter({kind: kind === 'surplus' ? 'surplus' : 'lead', name: $('#letterName').value, brand, address: row.a || '', caseNo, verified: verified.checked});
  const body = $('#letterBody');
  body.value = String(row.letterDraft?.body || '').trim() || draft();
  if (row.letterDraft?.body) edited = true;
  body.addEventListener('input', () => { edited = true; });
  $('#letterName').addEventListener('input', () => { if (!edited) body.value = draft(); });
  verified.addEventListener('change', () => {
    if (!edited) body.value = draft();
    else status.textContent = 'You edited the letter, so it was not changed. Add or remove the property line yourself.';
  });

  let svc = null, current = row;
  const mode = $('#letterMode');
  try {
    svc = await letterApi({action: 'status'});
    mode.className = 'letter-mode' + (svc.mode === 'test' ? ' test' : '');
    mode.textContent = !svc.configured ? 'Lob isn’t connected yet. Add LOB_API_KEY (and optional LOB_FROM_NAME, LOB_FROM_ADDRESS) in Supabase → Edge Functions → Secrets. You can still review the letter.'
      : !svc.allowed ? 'This account isn’t on the sending allow-list, so letters can’t be sent from it.'
      : svc.mode === 'test' ? 'Lob Test key: creates a preview only. Nothing is printed, mailed or charged.'
      : 'Lob Live key: real postage is charged when you send.';
  } catch (e) {
    mode.textContent = 'Couldn’t check the Lob connection: ' + e.message;
  }

  form.addEventListener('submit', e => {
    e.preventDefault();
    const mailClass = form.elements.mailClass.value, name = $('#letterName').value.trim(), address = $('#letterAddress').value.trim();
    const problem = letterProblem({name, address, body: body.value, fromAddress: brand.address, fromConfigured: !!svc?.fromConfigured, mailClass});
    if (problem) { status.textContent = problem; return; }
    status.textContent = '';
    const cost = letterCost(mailClass), key = crypto.randomUUID();
    const blocked = !svc ? 'Lob connection could not be checked.' : !svc.configured ? 'Lob isn’t connected yet.' : !svc.allowed ? 'This account can’t send letters.' : '';
    review.innerHTML = `<h3>Confirm before sending</h3><dl><dt>To</dt><dd id="letterTo"></dd><dt>From</dt><dd id="letterFrom"></dd><dt>Mail class</dt><dd>${MAIL_CLASSES[mailClass]}</dd><dt>Estimated cost</dt><dd class="letter-cost" id="letterCost">${fmtCost(cost)}</dd><dt>Lob key</dt><dd>${svc?.mode === 'test' ? 'Test — preview only, no charge' : svc?.mode === 'live' ? 'Live — real postage' : 'Not connected'}</dd></dl>
<div class="letter-preview" id="letterPreview"></div>
<p role="status" id="letterSendStatus"></p>
<div class="letter-buttons"><button class="btn" type="button" id="letterSend">Send letter now · ${fmtCost(cost)}</button><button class="btn ghost" type="button" id="letterBack">Back to edit</button></div>`;
    review.querySelector('#letterTo').textContent = name + ' · ' + address;
    review.querySelector('#letterFrom').textContent = svc?.fromConfigured ? 'Business return address set on the server (LOB_FROM_ADDRESS)' : (brand.company || brand.name) + ' · ' + brand.address;
    review.querySelector('#letterPreview').textContent = body.value;
    const send = review.querySelector('#letterSend'), out = review.querySelector('#letterSendStatus');
    if (blocked) { send.disabled = true; send.title = blocked; out.textContent = blocked + ' Nothing will be sent.'; }
    form.hidden = true; review.hidden = false; review.scrollIntoView({block: 'start'});
    review.querySelector('#letterBack').onclick = () => { review.hidden = true; form.hidden = false; };
    import('./usage-meters.mjs?v=1').then(m => m.renderMeters(review)).catch(() => {});
    send.onclick = async () => {
      try { if (await (await import('./usage-meters.mjs?v=1')).capGuard('letter', out)) return; } catch {}
      send.disabled = true; review.querySelector('#letterBack').disabled = true;
      out.textContent = 'Sending to Lob…';
      try {
        const r = await letterApi({action: 'send', name, address, body: body.value, mailClass, caseKey: caseKeyOf(kind, row), idempotencyKey: key, fromName: brand.company || brand.name, fromAddress: brand.address});
        const entry = {id: r.id, at: new Date().toISOString(), to: name + ', ' + address, mailClass, cost: r.cost ?? cost, mode: r.mode, status: r.status, expectedDeliveryDate: r.expectedDeliveryDate, trackingNumber: r.trackingNumber, url: r.url};
        current = logLetter(kind, current, entry, r.mode === 'test' ? 'Test letter created via Lob' : 'Letter sent via Lob', letterDetail(entry));
        out.textContent = (r.mode === 'test' ? 'Test letter created (preview only, not printed or charged). ' : 'Letter sent. ') + letterDetail(entry) + '. Saved to Case history.';
        if (/^https:\/\//.test(r.url || '')) { const a = Object.assign(document.createElement('a'), {href: r.url, target: '_blank', rel: 'noopener', textContent: 'Open Lob proof (PDF)'}); out.append(' ', a); }
        review.querySelector('#letterBack').textContent = 'Done';
        review.querySelector('#letterBack').disabled = false;
        review.querySelector('#letterBack').onclick = close;
      } catch (err) {
        out.textContent = 'Not sent: ' + err.message + ' Nothing was resent automatically. Press Send again only if you still want to mail it.';
        try { current = logLetter(kind, current, null, 'Letter not sent', err.message); } catch {}
        send.disabled = false; review.querySelector('#letterBack').disabled = false;
      }
    };
  });
};
