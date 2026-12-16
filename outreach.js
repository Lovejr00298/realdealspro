'use strict';
// Outreach campaigns: drafts and queues compliant email, text and mail steps. Sending is manual until a provider is connected.
const orCampaignKey = 'rdp_campaigns_v1';
const orLogKey = 'rdp_outreach_log_v1';
const orConsentKey = 'rdp_sms_consent_v1';
const orSuppressionKeys = ['rdp_suppression_v1', 'rdp_surplus_email_suppression'];
const orQuietStart = 9;
const orQuietEnd = 20;

function orRead(key, fallback) {
  try { return JSON.parse(localStorage.getItem(key)) ?? fallback; } catch { return fallback; }
}
const orWrite = (key, value) => localStorage.setItem(key, JSON.stringify(value));
const orNorm = v => { const s = String(v || '').trim().toLowerCase(); return s.includes('@') ? s : s.replace(/\D/g, '').replace(/^1(?=\d{10}$)/, ''); };

function orSuppressed(contact) {
  const value = orNorm(contact);
  return Boolean(value) && orSuppressionKeys.some(key => orRead(key, []).map(orNorm).includes(value));
}

function orSuppress(contact, reason) {
  const value = orNorm(contact);
  if (!value) return;
  const list = orRead('rdp_suppression_v1', []);
  if (!list.includes(value)) orWrite('rdp_suppression_v1', [...list, value]);
  orLog('Opt-out recorded', value, reason);
  if (cloudSession) cloudRequest('/rest/v1/outreach_suppression', {method: 'POST', headers: {Prefer: 'resolution=ignore-duplicates'}, body: JSON.stringify({contact: value, reason: String(reason || '').slice(0, 200)})}).catch(() => {});
}

let orProviders = null;
async function orCloud(body) {
  await cloudRefresh();
  return cloudRequest('/functions/v1/outreach-send', {method: 'POST', body: JSON.stringify(body)});
}

async function orSyncCloud() {
  if (!cloudSession) { orProviders = null; return; }
  try {
    orProviders = await orCloud({status: true});
    const remote = await cloudRequest('/rest/v1/outreach_suppression?select=contact');
    const list = new Set(orRead('rdp_suppression_v1', []));
    remote.forEach(r => list.add(r.contact));
    orWrite('rdp_suppression_v1', [...list]);
  } catch (error) {
    orProviders = {error: error.message};
  }
}

function orCanSend(channel) {
  return Boolean(cloudSession && orProviders && orProviders[channel] === true);
}

async function orSendNow(i, quiet) {
  const q = orQueue[i];
  const b = ddBrand();
  try {
    const h = orEasternHour();
    if (q.c.channel !== 'mail' && (h < orQuietStart || h >= orQuietEnd)) throw Error('Quiet hours: send between 9 AM and 8 PM Eastern.');
    if (orSuppressed(q.contact)) throw Error('This contact opted out.');
    if (q.c.channel === 'sms' && !orRead(orConsentKey, {})[orNorm(q.contact)]) throw Error('Record written text consent for this number before sending texts.');
    await orCloud({channel: q.c.channel, to: q.contact, name: q.r.name, subject: q.subject, body: q.body, campaignKey: q.key, fromName: b.company || b.name, fromAddress: b.address});
    orLog('Sent', q.contact, q.key);
    return true;
  } catch (error) {
    if (/opted out|STOP/i.test(error.message)) orSuppress(q.contact, error.message);
    else if (/already sent/i.test(error.message)) orLog('Sent', q.contact, q.key);
    else orLog('Send failed', q.contact, q.c.name + ': ' + error.message);
    if (!quiet) alert(error.message);
    return false;
  } finally {
    if (!quiet) orRender();
  }
}

const OR_SURPLUS_SAFETY_NET = "Even if you choose not to sell and the home goes to auction, save our number and contact us right after the sale—we can check the Clerk's records for any leftover surplus funds owed to you.";
const OR_TEMPLATES = {
  preEmail: {name: 'Pre-foreclosure email', channel: 'email', subject: 'Options for {address} before the foreclosure sale',
    body: 'Hi {name},\n\nI saw that a foreclosure case was filed on {address}. If you would like options before the sale, we can make a fast cash offer, as-is, with no repairs or agent fees, and close on your timeline. If you would rather sell on the open market, we can help you list it with a licensed agent. Either way, you may be able to keep your equity instead of losing it at auction.\n\nReply to this email or call {phone} to talk it over. There is no obligation.\n\n' + OR_SURPLUS_SAFETY_NET + '\n\n{agent}\n{company}'},
  preMail: {name: 'Pre-foreclosure letter', channel: 'mail', subject: '',
    body: 'Dear {name},\n\nPublic court records show a foreclosure case on {address}. You have options before the sale date:\n\n1. A fast cash sale: we buy as-is, cover normal closing costs and close on your timeline.\n2. A listing: we can connect you with a licensed agent to sell on the open market.\n\nSelling before the auction can protect your equity and your credit. Call or text {phone} for a free, no-obligation conversation.\n\n' + OR_SURPLUS_SAFETY_NET + '\n\nSincerely,\n{agent}\n{company}'},
  preSms: {name: 'Pre-foreclosure text', channel: 'sms', subject: '',
    body: 'Hi {name}, this is {agent} with {company}. We can make a fast as-is cash offer on {address}, or help you list it, before the foreclosure sale. ' + OR_SURPLUS_SAFETY_NET}
};
function orUseTemplate(id) {
  const t = OR_TEMPLATES[id];
  const form = document.getElementById('orForm');
  if (!t || !form) return;
  form.elements.namedItem('name').value = t.name;
  form.elements.namedItem('audience').value = 'preforeclosure';
  form.elements.namedItem('channel').value = t.channel;
  const subject = form.elements.namedItem('subject');
  if (subject) subject.value = t.subject;
  form.elements.namedItem('body1').value = t.body;
  alert('Template loaded. Florida\'s foreclosure-rescue law (Fla. Stat. 501.1377) covers offers to homeowners in foreclosure, so have your attorney approve the wording before you send.' + (t.channel === 'sms' ? ' Texts only go to numbers with recorded written consent.' : ''));
}

let orSendingAll = false;
async function orSendAll() {
  if(orSendingAll)return;
  const hour=orEasternHour(),quiet=hour<orQuietStart||hour>=orQuietEnd;
  const sendable=orQueue.map((q,i)=>i).filter(i=>orCanSend(orQueue[i].c.channel)&&(!quiet||orQueue[i].c.channel==='mail'));
  if(!sendable.length){alert(quiet?'Quiet hours: email and text sending is paused until 9 AM Eastern.':'Nothing due can be sent automatically. Connect a sending service or sign in to cloud.');return;}
  if(!confirm('Send '+sendable.length+' due messages now?'))return;
  orSendingAll=true;
  const status=document.getElementById('orQueueInfo');
  const button=document.getElementById('orSendAllBtn');if(button)button.disabled=true;
  let sent=0;
  try{
    for(const [n,i]of sendable.entries()){
      status.textContent='Sending '+(n+1)+' of '+sendable.length+'…';
      if(await orSendNow(i,true))sent++;
      await new Promise(r=>setTimeout(r,1100));
    }
    orRender();
    alert(sent+' of '+sendable.length+' messages sent. See the activity log for any failures.');
  }finally{orSendingAll=false;if(button)button.disabled=false;}
}

function orLog(action, contact, detail) {
  const log = orRead(orLogKey, []);
  log.unshift({at: new Date().toISOString(), action, contact: orNorm(contact), detail: detail || ''});
  orWrite(orLogKey, log.slice(0, 2000));
}

function orAudience(c) {
  if (c.audience === 'buyers') return investors.map(b => ({key: 'buyer:' + b.n, name: b.n, email: b.e, phone: b.p, mail: '', fields: {name: b.n, city: b.city || '', buybox: b.box || ''}}));
  if (c.audience === 'preforeclosure') return leads.filter(l => l.fore).map(l => ({key: 'lead:' + String(l.a).toLowerCase(), name: l.owner, email: l.email, phone: l.phone, mail: l.mail,
    fields: {name: l.owner, address: l.a, county: l.c, city: l.city || ''}}));
  if (c.audience === 'surplus') return surplus.filter(s => s.status !== 'Claimed').map(s => ({key: 'surplus:' + s.c + ':' + s.caseNo, name: s.owner, email: s.emailPreference?.state === 'opted-in' ? s.emailPreference.email : '', phone: '', mail: s.mail || '',
    fields: {name: s.owner, address: s.a, county: s.c, case: s.caseNo, amount: fmt(Math.max(0, s.sale - s.debt))}}));
  return leads.filter(l => scoreOf(l) >= (c.minScore || 0)).map(l => ({key: 'lead:' + String(l.a).toLowerCase(), name: l.owner, email: l.email, phone: l.phone, mail: l.mail,
    fields: {name: l.owner, address: l.a, county: l.c, city: l.city || ''}}));
}

function orFooter(channel, audience) {
  const b = ddBrand();
  const who = b.company || b.name;
  if (channel === 'sms') return '\n' + who + '. Reply STOP to opt out.';
  if (channel === 'email') return '\n\n—\n' + [who, b.address].join(' · ') + '\n' + (audience === 'buyers' ? 'You are receiving this because you asked to hear about investment properties.' : 'You are receiving this because of a public record related to you.') + ' Reply "unsubscribe" and we will not contact you again.';
  return '\n\n' + who + ' · ' + b.address + '\nTo stop receiving mail, contact us at ' + [b.phone, b.email].filter(Boolean).join(' or ') + '.';
}

function orMerge(text, r) {
  const b = ddBrand();
  const fields = {...r.fields, agent: b.agent, company: b.company || b.name, phone: b.phone, email: b.email};
  return text.replace(/\{(\w+)\}/g, (m, k) => fields[k] ?? m);
}

function orContact(channel, r) {
  return channel === 'email' ? r.email : channel === 'sms' ? r.phone : r.mail;
}

function orEasternHour() {
  return Number(new Intl.DateTimeFormat('en-US', {timeZone: 'America/New_York', hour: 'numeric', hourCycle: 'h23'}).format(new Date()));
}

function orDue() {
  const today = todayEastern();
  const sent = orRead(orLogKey, []).filter(e => e.action === 'Sent');
  const sentKeys = new Set(sent.map(e => e.detail));
  const due = [];
  const skipped = {suppressed: 0, noContact: 0, noConsent: 0};
  for (const c of orRead(orCampaignKey, [])) {
    if (c.status !== 'Active') continue;
    const sentToday = sent.filter(e => e.at.slice(0, 10) === today && e.detail.startsWith(c.id + '|')).length;
    let capacity = Math.max(0, c.dailyCap - sentToday);
    for (const r of orAudience(c)) {
      const contact = orContact(c.channel, r);
      if (!contact) { skipped.noContact++; continue; }
      if (orSuppressed(contact) || orSuppressed(r.email) || orSuppressed(r.phone)) { skipped.suppressed++; continue; }
      if (c.channel === 'sms' && !orRead(orConsentKey, {})[orNorm(contact)]) { skipped.noConsent++; continue; }
      for (let i = 0; i < c.steps.length; i++) {
        const key = c.id + '|' + r.key + '|' + i;
        if (sentKeys.has(key)) continue;
        const prev = i ? sent.find(e => e.detail === c.id + '|' + r.key + '|' + (i - 1)) : null;
        if (i && !prev) break;
        const dueDate = i ? new Date(Date.parse(prev.at) + c.steps[i].delay * 86400000).toISOString().slice(0, 10) : c.start;
        if (dueDate <= today && capacity > 0) { due.push({c, r, step: i, key, contact, body: orMerge(c.steps[i].body, r) + orFooter(c.channel, c.audience), subject: orMerge(c.subject || '', r)}); capacity--; }
        break;
      }
    }
  }
  return {due, skipped};
}

function orSaveCampaign(event) {
  event.preventDefault();
  const f = event.target;
  const status = document.getElementById('orStatus');
  try {
    const v = n => f.elements[n].value.trim();
    const b = ddBrand();
    if (!v('name')) throw Error('Name the campaign.');
    if (!b.company || !b.address) throw Error('Add your legal company name and postal address in Settings → Branding first.');
    const steps = [1, 2, 3].map(i => ({body: v('body' + i), delay: Number(v('delay' + i) || 0)})).filter(s => s.body);
    if (!steps.length) throw Error('Write at least the first message.');
    if (steps.some(s => !Number.isInteger(s.delay) || s.delay < 0 || s.delay > 90)) throw Error('Wait days must be whole numbers from 0 to 90.');
    if (v('channel') === 'email' && !v('subject')) throw Error('Add an email subject.');
    if (/guarantee|government|official notice|final notice|you are owed/i.test(steps.map(s => s.body).join(' ') + v('subject'))) throw Error('Remove wording that implies a guarantee, a government notice, or a confirmed amount owed.');
    const cap = Number(v('dailyCap'));
    if (!Number.isInteger(cap) || cap < 1 || cap > 500) throw Error('Daily limit must be from 1 to 500.');
    if (!validDate(v('start'))) throw Error('Choose a start date.');
    const campaigns = orRead(orCampaignKey, []);
    campaigns.push({id: 'c' + Date.now(), name: v('name'), audience: v('audience'), minScore: Number(v('minScore') || 0), channel: v('channel'), subject: v('subject'),
      steps, dailyCap: cap, start: v('start'), status: 'Draft', created: new Date().toISOString()});
    orWrite(orCampaignKey, campaigns);
    orLog('Campaign created', '', v('name'));
    f.reset();
    f.elements.start.value = todayEastern();
    status.textContent = 'Campaign saved as a draft. Review and approve it below.';
    orRender();
  } catch (error) {
    status.textContent = error.message;
  }
}

function orApprove(i) {
  const campaigns = orRead(orCampaignKey, []);
  const c = campaigns[i];
  const checks = [...document.querySelectorAll('#orChecks' + i + ' input')];
  if (checks.some(x => !x.checked)) { alert('Confirm every compliance item before approving.'); return; }
  c.status = 'Active'; c.approved = new Date().toISOString();
  orWrite(orCampaignKey, campaigns);
  orLog('Campaign approved', '', c.name);
  orRender();
}

function orSetStatus(i, status) {
  const campaigns = orRead(orCampaignKey, []);
  if (status === 'Deleted') { if (!confirm('Delete this campaign?')) return; orLog('Campaign deleted', '', campaigns[i].name); campaigns.splice(i, 1); }
  else { campaigns[i].status = status; orLog('Campaign ' + status.toLowerCase(), '', campaigns[i].name); }
  orWrite(orCampaignKey, campaigns);
  orRender();
}

let orQueue = [];
function orOpen(i) {
  const q = orQueue[i];
  const h = orEasternHour();
  if (q.c.channel !== 'mail' && (h < orQuietStart || h >= orQuietEnd)) { alert('Quiet hours: send between 9 AM and 8 PM Eastern.'); return; }
  const href = q.c.channel === 'email' ? 'mailto:' + encodeURIComponent(q.contact) + '?subject=' + encodeURIComponent(q.subject) + '&body=' + encodeURIComponent(q.body)
    : 'sms:' + q.contact.replace(/[^\d+]/g, '') + '?&body=' + encodeURIComponent(q.body);
  window.open(href, '_blank');
}

function orMarkSent(i) {
  const q = orQueue[i];
  orLog('Sent', q.contact, q.key);
  orRender();
}

function orOptOut(i) {
  const q = orQueue[i];
  [q.contact, q.r.email, q.r.phone].forEach(x => orSuppress(x, 'From campaign ' + q.c.name));
  orRender();
}

function orRecordConsent(event) {
  event.preventDefault();
  const f = event.target;
  const phone = orNorm(f.elements.phone.value);
  const source = f.elements.source.value.trim();
  const status = document.getElementById('orConsentStatus');
  if (phone.length !== 10) { status.textContent = 'Enter a 10-digit US phone number.'; return; }
  if (source.length < 5) { status.textContent = 'Describe how and when written consent was given.'; return; }
  const consent = orRead(orConsentKey, {});
  consent[phone] = {source, at: new Date().toISOString()};
  orWrite(orConsentKey, consent);
  orLog('SMS consent recorded', phone, source);
  f.reset();
  status.textContent = 'Consent recorded.';
  orRender();
}

function orManualOptOut(event) {
  event.preventDefault();
  const value = event.target.elements.contact.value;
  if (!orNorm(value)) return;
  orSuppress(value, 'Manual entry');
  event.target.reset();
  document.getElementById('orConsentStatus').textContent = 'Added to do-not-contact list.';
  orRender();
}

function orExportMail() {
  const rows = orQueue.filter(q => q.c.channel === 'mail');
  if (!rows.length) { alert('No mail pieces are due.'); return; }
  const cell = v => '"' + String(v ?? '').replaceAll('"', '""') + '"';
  const csv = ['name,mailing_address,campaign,step,letter'].concat(rows.map(q => [q.r.name, q.contact, q.c.name, q.step + 1, q.body].map(cell).join(','))).join('\n');
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([csv], {type: 'text/csv'}));
  a.download = 'mail-due-' + todayEastern() + '.csv';
  a.click();
  rows.forEach(q => orLog('Sent', q.contact, q.key));
  orRender();
}

function orRender() {
  const box = document.getElementById('orCampaigns');
  if (!box) return;
  const campaigns = orRead(orCampaignKey, []);
  const audienceLabel = {leads: 'Property owners', preforeclosure: 'Pre-foreclosure owners', surplus: 'Surplus claimants', buyers: 'Buyers & investors'};
  box.innerHTML = campaigns.map((c, i) => `<article class="lead"><strong>${escapeHtml(c.name)}</strong> <span class="pill ${c.status === 'Active' ? 'surplus' : c.status === 'Paused' ? 'warm' : 'cold'}">${c.status}</span>
    <div class="small">${audienceLabel[c.audience]} · ${c.channel.toUpperCase()} · ${c.steps.length} step${c.steps.length > 1 ? 's' : ''} · up to ${c.dailyCap}/day · starts ${c.start} · ${orAudience(c).length} recipients</div>
    ${c.status === 'Draft' ? `<div id="orChecks${i}" class="small">
      <label><input type="checkbox" style="width:auto"> Messages are truthful, identify my business, and do not imply a government notice or guaranteed amount.</label>
      <label><input type="checkbox" style="width:auto"> ${c.channel === 'sms' ? 'Every recipient gave prior express written consent to texts, and I checked the National Do Not Call Registry where required.' : c.channel === 'email' ? 'Each email includes my postal address and a working opt-out, and opt-outs will be honored within 10 business days.' : 'Each letter includes my business name, address and a way to stop mail.'}</label>
      ${c.audience === 'surplus' ? '<label><input type="checkbox" style="width:auto"> An attorney confirmed this state\'s surplus solicitation, fee and timing rules for these claims.</label>' : ''}
      <button type="button" class="btn green" onclick="orApprove(${i})">Approve and activate</button></div>` : ''}
    <div class="flex">${c.status === 'Active' ? `<button type="button" onclick="orSetStatus(${i},'Paused')">Pause</button>` : c.status === 'Paused' ? `<button type="button" onclick="orSetStatus(${i},'Active')">Resume</button>` : ''}<button type="button" onclick="orSetStatus(${i},'Deleted')">Delete</button></div></article>`).join('') || '<p class="small">No campaigns yet.</p>';
  const {due, skipped} = orDue();
  orQueue = due;
  const h = orEasternHour();
  document.getElementById('orQueueInfo').textContent = due.length + ' messages due today · skipped: ' + skipped.suppressed + ' opted out, ' + skipped.noContact + ' missing contact, ' + skipped.noConsent + ' without text consent' +
    (h < orQuietStart || h >= orQuietEnd ? ' · Quiet hours now (email and text sending paused until 9 AM Eastern)' : '');
  document.getElementById('orQueue').innerHTML = due.map((q, i) => `<article class="lead"><div class="small">${escapeHtml(q.c.name)} · step ${q.step + 1} · ${q.c.channel.toUpperCase()}</div><strong>${escapeHtml(q.r.name || 'Unknown')}</strong> <span class="small">${escapeHtml(q.contact)}</span>
    <textarea rows="5" readonly>${escapeHtml((q.subject ? 'Subject: ' + q.subject + '\n\n' : '') + q.body)}</textarea>
    <div class="flex">${orCanSend(q.c.channel) ? `<button type="button" class="btn green" onclick="orSendNow(${i})">Send now</button>` : ''}${q.c.channel !== 'mail' ? `<button type="button" onclick="orOpen(${i})">Open ${q.c.channel === 'email' ? 'email' : 'text'}</button>` : ''}<button type="button" onclick="orMarkSent(${i})">Mark sent</button><button type="button" onclick="orOptOut(${i})">Opted out</button></div></article>`).join('');
  const log = orRead(orLogKey, []);
  document.getElementById('orLog').innerHTML = log.slice(0, 30).map(e => `<div class="log">${escapeHtml(new Date(e.at).toLocaleString('en-US', {timeZone: 'America/New_York'}))} — ${escapeHtml(e.action)} ${escapeHtml(e.contact)} <span class="small">${escapeHtml(e.detail.split('|')[0])}</span></div>`).join('') || '<p class="small">No activity yet.</p>';
  const p = orProviders;
  document.getElementById('orProviderInfo').textContent = !cloudSession ? 'Sending services: sign in to cloud (Settings) to send automatically. Until then, messages open in your email or text app.' :
    !p ? 'Checking sending services…' : p.error ? 'Sending services unavailable: ' + p.error :
    'Sending services — Email: ' + (p.email ? 'connected' : 'not connected') + ' · Text: ' + (p.sms ? 'connected' : 'not connected') + ' · Mail: ' + (p.mail ? 'connected' + (p.mailMode === 'test' ? ' (test mode, nothing is printed)' : '') : 'not connected');
  document.getElementById('orSuppressCount').textContent = orRead('rdp_suppression_v1', []).length + ' contacts on the do-not-contact list · ' + Object.keys(orRead(orConsentKey, {})).length + ' text consents recorded';
}

function outreachShown() {
  const start = document.querySelector('#orForm [name=start]');
  if (!start.value) start.value = todayEastern();
  orRender();
  orSyncCloud().then(orRender);
}

function orAlertCounties() {
  const names = [...Object.keys(countyDiscovery?.counties || {}), ...Object.keys(countyDiscovery?.foreclosureSales || {})];
  return [...new Set(names)].sort();
}

async function orAlertsShown() {
  const form = document.getElementById('alertForm'), msg = document.getElementById('alertMsg');
  if (!form) return;
  if (!countyDiscovery) await loadCountyDiscovery().catch(() => {});
  let row = null;
  if (cloudSession) {
    try { [row] = await cloudRequest('/rest/v1/alert_settings?select=counties,min_surplus,foreclosures,enabled,auto_enrich_hot&user_id=eq.' + encodeURIComponent(cloudSession.user.id)); }
    catch (error) { msg.textContent = error.message; }
  } else msg.textContent = 'Sign in under Storage & Connections to turn on alerts.';
  const chosen = new Set(row?.counties || []);
  document.getElementById('alertCounties').innerHTML = orAlertCounties().map(c =>
    `<label style="display:inline-block;margin-right:10px"><input type="checkbox" name="county" value="${escapeHtml(c)}"${chosen.has(c) ? ' checked' : ''}> ${escapeHtml(c)}</label>`).join('') || 'County list is loading. Reopen Settings in a moment.';
  if (row) {
    form.enabled.checked = row.enabled;
    form.minSurplus.value = row.min_surplus;
    form.foreclosures.checked = row.foreclosures;
    form.autoEnrichHot.checked = row.auto_enrich_hot === true;
    msg.textContent = row.enabled ? 'Alerts are on.' : 'Alerts are off.';
  }
}

async function orSaveAlerts(event) {
  event.preventDefault();
  const form = event.target, msg = document.getElementById('alertMsg');
  try {
    if (!cloudSession) throw Error('Sign in under Storage & Connections first.');
    await cloudRefresh();
    const body = {user_id: cloudSession.user.id, enabled: form.enabled.checked, foreclosures: form.foreclosures.checked,
      auto_enrich_hot: form.autoEnrichHot.checked, min_surplus: Math.max(0, Number(form.minSurplus.value) || 0), counties: [...form.querySelectorAll('input[name=county]:checked')].map(i => i.value),
      updated_at: new Date().toISOString()};
    await cloudRequest('/rest/v1/alert_settings?on_conflict=user_id', {method: 'POST', headers: {Prefer: 'resolution=merge-duplicates'}, body: JSON.stringify(body)});
    msg.textContent = body.enabled ? 'Saved. You\'ll get an email on weekday mornings when new leads match.' : 'Saved. Alerts are off.';
  } catch (error) { msg.textContent = error.message; }
}

const OR_BILLING_LABEL = {trialing: 'Free trial', active: 'Active', past_due: 'Payment past due', canceled: 'Canceled', unpaid: 'Unpaid', incomplete: 'Payment not finished'};

async function orBillingShown(note) {
  const out = document.getElementById('billingStatus');
  if (!out) return;
  void orAddonsShown();
  if (!cloudSession) { out.textContent = 'Create an account or sign in under Storage & Connections below, then start your free trial.'; return; }
  try {
    const [row] = await cloudRequest('/rest/v1/subscriptions?select=status,plan,trial_end,current_period_end,cancel_at_period_end&user_id=eq.' + encodeURIComponent(cloudSession.user.id));
    const credits = await cloudRequest('/rest/v1/rpc/credit_balance', {method: 'POST', body: '{}'}).catch(() => 0);
    if (Number(credits) > 0) note = (note ? note + ' ' : '') + Number(credits) + ' lookup credits available.';
    const usage = await cloudRequest('/rest/v1/rpc/v7_lookup_usage', {method:'POST',body:'{}'});
    document.getElementById('v7Usage').textContent = usage.used+' / '+usage.limit+' Lookups Used This Month · '+usage.credits+' extra credits';
    const date = d => d ? new Date(d).toLocaleDateString() : '';
    out.textContent = (note ? note + ' ' : '') + (!row || row.status === 'none' ? 'No subscription yet.'
      : row.plan === 'partner' ? 'Partner plan: free access, sharing a percentage of the fees you collect. See Partner plan below.'
      : row.plan === 'comp' ? 'Free access from the app owner: 50 owner lookups and 10 mortgage lookups a month, plus email alerts.'
      : 'Plan: ' + (OR_PLAN_NAMES[String(row.plan).split('_')[0]] || row.plan || 'SQPR EquitySurplusPro') + (String(row.plan).endsWith('yearly') ? ' (yearly)' : '') + ' · ' + (OR_BILLING_LABEL[row.status] || row.status)
        + (row.status === 'trialing' && row.trial_end ? ', trial ends ' + date(row.trial_end) : '')
        + (row.current_period_end ? (row.cancel_at_period_end ? ' · ends ' : ' · renews ') + date(row.current_period_end) : ''));
  } catch (error) { out.textContent = error.message; }
}

const OR_PARTNER_VERSION = '2026-12-14';
const OR_PARTNER_TEXT = `SQPR EquitySurplusPro Partner Revenue-Share & Statutory Fee-Cap Compliance Agreement (version ${OR_PARTNER_VERSION})
DRAFT: to be reviewed by an attorney before relying on it.

1. Access. SQPR EquitySurplusPro™, operated by SQPR FIELD SOLUTIONS LLC ("Company") gives you ("Partner") free access to the SQPR EquitySurplusPro app on the partner plan, including a monthly allowance of paid lookups, for as long as this agreement is in effect.

2. Partner share. For every surplus-funds, excess-proceeds or overage case that Partner first found, researched, tracked or worked using the app, Partner will pay Company the stated percentage (currently ${'{SHARE}'}%) of all fees, commissions or other compensation Partner or anyone acting with Partner receives for that case.

3. Reporting. Partner will mark each case Paid in the app and enter the fee received within 7 days of receiving it. Company invoices the partner share and Partner will pay each invoice within 14 days.

4. Records and audit. Partner will keep records of fees received on cases worked through the app and provide them on Company's reasonable request. Company may compare case status in the app with public county records.

5. Term. Either party may end this agreement at any time. The partner share stays owed for any case Partner worked in the app before the agreement ended, including fees received afterwards.

6. Statutory fee caps. Partner will never charge an owner more than the law allows, including Fla. Stat. 45.033 (12% on mortgage-foreclosure surplus), Ind. Code 6-1.1-24-7.5 (10%), Tex. Tax Code 34.04 (non-attorneys may not charge a fee), C.R.S. 38-38-111 (Colorado public-trustee surplus), RCW 63.30.790 (5% on Washington unclaimed property) and Cal. Rev. & Tax. Code 4675 (disclosure and assignment rules). The partner share is a share of Partner's lawful fee only and never increases what the owner pays.

7. Compliance. Partner is solely responsible for complying with all laws that apply to Partner's surplus-funds work, including fee limits, required contract terms, licensing and filing rules in each state. Company does not provide legal advice. Templates in the app are drafts that require review by Partner's own attorney.

8. No guarantee. The app and its data are provided as is. County amounts and contact data may be incomplete or wrong and must be verified with the official source.

9. Electronic signature. Typing your full legal name and clicking E-sign is your electronic signature under the federal E-SIGN Act. Company records your name, email, UTC date and time, IP address and the agreement version before access unlocks.`;

async function orPartnerCall(body) {
  await cloudRefresh();
  const response = await fetch(CLOUD_URL + '/functions/v1/partner', {method: 'POST', headers: {apikey: CLOUD_KEY, Authorization: 'Bearer ' + cloudSession.access_token, 'Content-Type': 'application/json'},
    body: JSON.stringify(body)});
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw Error(data.error || 'The partner plan is not available right now.');
  return data;
}

async function orPartnerShown() {
  const out = document.getElementById('partnerStatus'), sign = document.getElementById('partnerSign'), list = document.getElementById('partnerFees');
  document.getElementById('partnerText').textContent = OR_PARTNER_TEXT.replace('{SHARE}', '20');
  list.replaceChildren();
  document.getElementById('partnerPdf').hidden = true;
  document.getElementById('partnerOpen').classList.remove('hidden');
  if (!cloudSession) { out.textContent = 'Create an account or sign in under Storage & Connections below, then come back to sign the partner agreement.'; return; }
  try {
    const data = await orPartnerCall({action: 'status'});
    document.getElementById('partnerText').textContent = OR_PARTNER_TEXT.replace('{SHARE}', data.share);
    const active = data.plan === 'partner' && data.status === 'active';
    document.getElementById('partnerPdf').hidden = !active || !data.agreement;
    sign.classList.toggle('hidden', active);
    document.getElementById('partnerOpen').classList.toggle('hidden', active);
    out.textContent = active
      ? `You're a partner. E-signed by ${data.agreement?.full_name || 'you'} (${data.agreement?.email || ''}) on ${data.agreement ? new Date(data.agreement.accepted_at).toISOString().replace('T', ' ').slice(0, 19) + ' UTC' : ''}, version ${data.agreement?.version || ''}. Partner share: ${data.share}% of each fee you collect.`
      : `Free access, and you share ${data.share}% of each surplus fee you collect. Read the agreement below.`;
    if (data.fees.length) {
      const table = document.createElement('table');
      table.innerHTML = '<thead><tr><th>Case</th><th>Fee collected</th><th>Partner share</th><th>Status</th></tr></thead>';
      const body = table.createTBody();
      for (const f of data.fees) {
        const tr = body.insertRow();
        [f.case_key, '$' + Number(f.fee_collected).toFixed(2), '$' + Number(f.amount_due).toFixed(2), f.status].forEach(t => { tr.insertCell().textContent = t; });
      }
      list.append(table);
    }
  } catch (error) { out.textContent = error.message; }
}

async function orPartnerPdf() {
  const button = document.getElementById('partnerPdf'), out = document.getElementById('partnerStatus');
  button.disabled = true;
  try {
    if (!cloudSession) throw Error('Sign in to download your signed partner agreement.');
    const data = await orPartnerCall({action: 'status'}), agreement = data.agreement;
    if (data.plan !== 'partner' || data.status !== 'active' || !agreement) throw Error('Sign the partner agreement before downloading it.');
    if (agreement.version !== OR_PARTNER_VERSION) throw Error('This agreement uses an older version. Contact support for that signed version; the current terms will not be substituted.');
    if (!agreement.full_name || !Number.isFinite(Number(agreement.share_pct)) || Number(agreement.share_pct) < 0 || Number(agreement.share_pct) > 100 || !Number.isFinite(Date.parse(agreement.accepted_at))) throw Error('The stored signing record is incomplete. Contact support for a copy.');
    if (!window.PDFLib) throw Error('PDF tools could not load. Reload and try again.');
    const {PDFDocument, StandardFonts} = window.PDFLib;
    const pdf = await PDFDocument.create(), font = await pdf.embedFont(StandardFonts.Helvetica);
    const text = [OR_PARTNER_TEXT.replace('{SHARE}', String(agreement.share_pct)), '', 'ELECTRONIC SIGNING RECORD',
      'Signed by: ' + agreement.full_name, 'Email: ' + (agreement.email || ''),
      'Accepted: ' + new Date(agreement.accepted_at).toISOString(), 'Agreement version: ' + agreement.version,
      'Partner share: ' + agreement.share_pct + '% of lawful fees collected',
      'Copy generated from the stored electronic acceptance record. No new agreement was signed by this download.'].join('\n');
    // Standard PDF fonts need supported characters; normalize punctuation before wrapping.
    const safe = text.replace(/™/g, '(TM)').replace(/[“”]/g, '"').replace(/[‘’]/g, "'").replace(/[—–]/g, '-').replace(/[^\x20-\x7e\xa0-\xff\n]/g, '?');
    let page = pdf.addPage(), y = 790;
    const line = value => { if (y < 50) { page = pdf.addPage(); y = 790; } page.drawText(value, {x: 45, y, size: 10, font}); y -= 15; };
    for (const paragraph of safe.split('\n')) {
      let row = '';
      for (const word of paragraph.split(/\s+/)) {
        if (font.widthOfTextAtSize((row ? row + ' ' : '') + word, 10) > 500) { line(row); row = ''; }
        row += (row ? ' ' : '') + word;
      }
      line(row);
    }
    const url = URL.createObjectURL(new Blob([await pdf.save()], {type: 'application/pdf'}));
    const link = document.createElement('a'); link.href = url; link.download = 'Partner-Fee-Split-Agreement.pdf'; link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    out.textContent = 'Signed partner agreement PDF downloaded. Your stored acceptance is unchanged.';
  } catch (error) { out.textContent = error.message; }
  finally { button.disabled = false; }
}

function orPartnerModal() {
  if (!requireWorkspace()) return;
  const modal = document.getElementById('partnerModal');
  document.getElementById('partnerText').textContent = OR_PARTNER_TEXT.replace('{SHARE}', '20');
  document.getElementById('partnerModalStatus').textContent = cloudSession ? '' : 'Create an account or sign in under Settings → Storage & Connections first.';
  if (modal.showModal) modal.showModal(); else modal.setAttribute('open', '');
}

async function orPartnerAccept() {
  const out = document.getElementById('partnerModalStatus');
  try {
    if (!cloudSession) throw Error('Create an account or sign in under Storage & Connections first.');
    if (document.getElementById('partnerName').value.trim().split(/\s+/).length < 2) throw Error('Type your full legal name, first and last.');
    if (!document.getElementById('partnerAgree').checked) throw Error('Check the box to agree.');
    const data = await orPartnerCall({action: 'accept', version: OR_PARTNER_VERSION, agree: true, full_name: document.getElementById('partnerName').value});
    document.getElementById('partnerModal').close();
    const box = document.getElementById('partnerBox'); box.open = true;
    await orPartnerShown();
    document.getElementById('partnerStatus').textContent = data.message + ' ' + document.getElementById('partnerStatus').textContent;
  } catch (error) { out.textContent = error.message; }
}

async function orPartnerPaid(record) {
  if (!cloudSession) return;
  try {
    const status = await orPartnerCall({action: 'status'});
    if (status.plan !== 'partner') return;
    const guess = Math.round(Math.max(0, record.sale - record.debt) * (typeof claimFeePct === 'function' ? claimFeePct() : 10) / 100);
    const answer = prompt(`Partner plan: what fee did you collect on case ${record.caseNo}? (${status.share}% of it is the partner share.)`, String(guess));
    if (answer === null) { alert('Not recorded yet. Set the case to Paid again when you know the fee. The agreement requires reporting within 7 days.'); return; }
    const data = await orPartnerCall({action: 'report', county: record.c, case_no: record.caseNo, owner: record.owner, fee_collected: Number(String(answer).replace(/[$,]/g, ''))});
    alert(data.message);
  } catch (error) { alert(error.message); }
}

async function orAdminCall(body) {
  await cloudRefresh();
  const response = await fetch(CLOUD_URL + '/functions/v1/admin-users', {method: 'POST', headers: {apikey: CLOUD_KEY, Authorization: 'Bearer ' + cloudSession.access_token, 'Content-Type': 'application/json'},
    body: JSON.stringify(body)});
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw Error(data.error || 'User management is not available right now.');
  return data;
}

async function orAdminProbe() {
  const box = document.getElementById('adminBox');
  if (!box || !cloudSession || box.dataset.probed === cloudSession.user.id) return;
  box.dataset.probed = cloudSession.user.id;
  try { const data = await orAdminCall({action: 'probe'}); if (!data.users) throw Error(); orAdminRender(data.users); box.classList.remove('hidden'); } catch { box.classList.add('hidden'); }
}

async function orAdminList() {
  try { orAdminRender((await orAdminCall({action: 'list'})).users); } catch (error) { document.getElementById('adminStatus').textContent = error.message; }
}

function orAdminRender(users) {
  const el = document.getElementById('adminUsers');
  const table = document.createElement('table');
  table.innerHTML = '<thead><tr><th>Email</th><th>Joined</th><th>Access</th><th>Lookups this month</th><th>Partner share</th><th></th></tr></thead>';
  const tbody = table.createTBody();
  for (const u of users) {
    const tr = tbody.insertRow();
    const access = u.owner ? 'Owner (unlimited)' : u.plan === 'comp' ? 'Free access' : u.plan === 'partner' ? 'Partner' : (OR_BILLING_LABEL[u.status] || 'No plan');
    [u.email + (u.confirmed ? '' : ' (email not confirmed)'), u.joined ? new Date(u.joined).toLocaleDateString() : '', access, u.skip + ' owner · ' + u.property + ' mortgage', u.plan === 'partner' ? '$' + (u.partner_due || 0).toFixed(2) + ' due · $' + (u.partner_paid || 0).toFixed(2) + ' paid' + (u.flags?.length ? ' · ⚠ ' + u.flags.length + ' case(s) left the county list without being marked Paid: ' + u.flags.map(f => f.county + ' ' + f.caseNo).join(', ') : '') : '']
      .forEach(text => { tr.insertCell().textContent = text; });
    const cell = tr.insertCell();
    if (!u.owner && u.plan !== 'partner' && (u.plan === 'comp' || !['active', 'trialing', 'past_due'].includes(u.status))) {
      const button = document.createElement('button');
      button.type = 'button'; button.className = 'btn ghost';
      button.textContent = u.plan === 'comp' ? 'Remove free access' : 'Give free access';
      button.onclick = () => orAdmin(u.plan === 'comp' ? 'revoke' : 'grant', u.email);
      cell.append(button);
    }
  }
  el.replaceChildren(users.length ? table : document.createTextNode('No accounts yet.'));
}

async function orAdmin(action, email) {
  const out = document.getElementById('adminStatus');
  if (action === 'revoke' && !confirm('Remove free access for ' + email + '?')) return;
  try {
    out.textContent = 'Saving…';
    out.textContent = (await orAdminCall({action, email})).message;
    await orAdminList();
  } catch (error) { out.textContent = error.message; }
}

const OR_CONSENT_VERSION = '2026-12-16';
const OR_PLAN_NAMES = {starter: 'Starter Pro', growth: 'Growth / Concierge Pro', agency: 'Agency White-Label', monthly: 'Standard', yearly: 'Standard'};

// Shows checkout messages beside the tapped button too, since #billingStatus sits above the plans and is off-screen on phones.
function orBillingNote(btn, text) {
  document.getElementById('billingStatus').textContent = text;
  const box = btn?.closest?.('.tier, .flex');
  if (!box) return;
  let note = box.querySelector(':scope > .billing-note');
  if (!note) { note = Object.assign(document.createElement('p'), {className: 'small billing-note'}); note.setAttribute('role', 'status'); box.append(note); }
  note.textContent = text;
}

async function orBilling(action, plan, state, btn) {
  const say = text => orBillingNote(btn, text);
  try {
    if (!cloudSession) throw Error('Create an account or sign in under Storage & Connections first.');
    const agree = document.getElementById('checkoutAgree');
    if (action === 'checkout' && !agree?.checked) {
      const box = document.getElementById('checkoutAgreeBox');
      box?.classList.add('need');
      if (!btn) { agree?.focus(); box?.scrollIntoView({block: 'center'}); }
      throw Error('Check the agreement box above the plans first (setup fee and subscription terms).');
    }
    say(action === 'portal' ? 'Opening billing…' : 'Opening secure checkout…');
    if (btn) btn.disabled = true;
    await cloudRefresh();
    const response = await fetch(CLOUD_URL + '/functions/v1/billing', {method: 'POST', headers: {apikey: CLOUD_KEY, Authorization: 'Bearer ' + cloudSession.access_token, 'Content-Type': 'application/json'},
      body: JSON.stringify(action === 'checkout' ? {action, plan, ...(/^(starter|growth|agency)_/.test(plan||'')?{rate:window.rdpLaunchRate}:{}), ...(state ? {state} : {}), agree_terms: true, consent_version: OR_CONSENT_VERSION} : {action, plan})});
    const data = await response.json().catch(() => ({}));
    if (!response.ok || !data.url) throw Error(data.error || 'Billing is not available right now.');
    location.href = data.url;
  } catch (error) {
    if (btn) btn.disabled = false;
    say(error.message);
  }
}

// Optional expansion-state add-ons ($39 / $97). Hidden until a state outside FL, GA, NC and SC has an ACTIVE county.
async function orAddonsShown() {
  const box = document.getElementById('addonBox');
  if (!box) return;
  const hide = () => { box.replaceChildren(); box.hidden = true; };
  try {
    const {addonOffers, PASS_NOTE, activeBadge} = await import('./expansion-addons.mjs?v=57');
    const rows = await fetch(CLOUD_URL + '/rest/v1/rpc/active_expansion_states', {method: 'POST', headers: {apikey: CLOUD_KEY, 'Content-Type': 'application/json'}, body: '{}'}).then(r => r.ok ? r.json() : []).catch(() => []);
    const owned = cloudSession ? await cloudRequest('/rest/v1/subscription_addons?select=addon,state_code,status').catch(() => []) : [];
    const offer = addonOffers(rows, owned);
    if (!offer) return hide();
    const el = (tag, props = {}, ...kids) => { const n = Object.assign(document.createElement(tag), props); n.append(...kids); return n; };
    const names = offer.states.map(s => s.name).join(', ');
    const pick = el('select', {id: 'addonState'});
    pick.setAttribute('aria-label', 'Expansion state for the State Pack');
    pick.append(...offer.packChoices.map(s => new Option(s.name, s.code)));
    const packBtn = el('button', {type: 'button', className: 'btn orange', textContent: 'Add State Pack', disabled: !offer.packChoices.length});
    packBtn.addEventListener('click', () => orBilling('checkout', 'addon_state_pack', pick.value, packBtn));
    const passBtn = el('button', {type: 'button', className: 'btn orange', textContent: offer.pass ? 'Pass active ✓' : 'Add All States Pass', disabled: offer.pass});
    passBtn.addEventListener('click', () => orBilling('checkout', 'addon_all_states', null, passBtn));
    const pack = el('div', {className: 'tier', id: 'addonStatePack'},
      el('h3', {textContent: 'Extra Active State Pack'}), el('div', {className: 'tprice', innerHTML: '$39<small>/mo</small>'}),
      el('p', {className: 'small', textContent: 'Unlocks automated daily county scrapers, morning surplus alerts and state-routed contracts for 1 additional active expansion state.'}),
      offer.packs.length ? el('p', {className: 'small', textContent: 'Your State Packs: ' + offer.packs.map(s => s.name).join(', ') + '.'}) : '',
      offer.pass ? el('p', {className: 'small', textContent: 'Your All Active Expansion States Pass already covers every active expansion state.'}) : offer.packChoices.length ? pick : el('p', {className: 'small', textContent: 'You have a State Pack for every active expansion state.'}),
      ' ', packBtn);
    const pass = el('div', {className: 'tier', id: 'addonAllStates'},
      el('h3', {textContent: 'All Active Expansion States Pass'}), el('div', {className: 'tprice', innerHTML: '$97<small>/mo</small>'}),
      el('p', {className: 'small', textContent: 'Active expansion states now: ' + names + '. Unlocks automated daily county feeds across all of them.'}),
      el('p', {className: 'small', textContent: PASS_NOTE}), passBtn);
    box.replaceChildren(el('h3', {textContent: 'Expansion state add-ons (optional)'}), el('span', {className: 'pill surplus', id: 'addonBadge', textContent: activeBadge(rows)}),
      el('p', {className: 'small', textContent: 'Monthly add-ons on top of your base plan, for states outside FL, GA, NC and SC. No setup fee. Cancel anytime in Manage billing.'}),
      el('div', {className: 'tiers'}, pack, pass));
    box.hidden = false;
  } catch { hide(); }
}

// Which expansion states (outside FL, GA, NC, SC) this account unlocked with a State Pack, the All States Pass, or as app owner.
let orExpansionAccess = null;
let orExpansionLoading = null;
function orLoadExpansionAccess() {
  return orExpansionLoading ??= (async () => {
    const {unlockedStates} = await import('./expansion-addons.mjs?v=57');
    let owned = [], owner = false;
    if (cloudSession) {
      owned = await cloudRequest('/rest/v1/subscription_addons?select=addon,state_code,status').catch(() => []);
      owner = (await orAdminCall({action: 'probe'}).catch(() => ({}))).owner === true;
    }
    orExpansionAccess = unlockedStates(owned, owner);
    return orExpansionAccess;
  })().finally(() => { orExpansionLoading = null; });
}
function expansionStateUnlocked(state) {
  const st = String(state || '').toUpperCase();
  return ['FL', 'GA', 'NC', 'SC'].includes(st) || Boolean(orExpansionAccess?.all) || Boolean(orExpansionAccess?.states?.includes(st));
}
const EXPANSION_LOCK = 'needs the $39/mo Extra Active State Pack for this state or the $97/mo All Active Expansion States Pass (Settings → Subscription & billing).';

function orOpenBillingLink(q) {
  if (!requireWorkspace()) return;
  if (q.has('partner')) {
    go('settings'); const box = document.getElementById('partnerBox'); box.open = true;
    box.scrollIntoView(); orPartnerModal();
  } else if (q.has('billing') || q.has('subscribe')) {
    go('settings');
    const box = document.getElementById('billingBox');
    box.open = true;
    orBillingShown(q.get('billing') === 'success' ? 'Thanks! Your subscription is being set up, which can take a minute.' : '');
    const chosen = /^[a-z_]+$/.test(q.get('subscribe') || '') && document.querySelector(`#tierGrid button[onclick*="'${q.get('subscribe')}'"]`);
    if (chosen) {
      chosen.closest('.tier').scrollIntoView({block: 'center'});
      orBillingNote(chosen, 'Check the agreement box above the plans, then tap ' + chosen.textContent + ' to open secure Stripe checkout.');
    }
  }
  // Keep the URL intent until authentication. Only consume billing parameters.
  const url=new URL(location.href);
  for(const key of ['partner','billing','subscribe'])url.searchParams.delete(key);
  history.replaceState(null,'',url.pathname+url.search+url.hash);
}

// ---- Agency team seats ----
async function orTeam(action, email) {
  const out = document.getElementById('teamStatus');
  try {
    if (!cloudSession) throw Error('Sign in under Storage & Connections first.');
    await cloudRefresh();
    const response = await fetch(CLOUD_URL + '/functions/v1/team', {method: 'POST', headers: {apikey: CLOUD_KEY, Authorization: 'Bearer ' + cloudSession.access_token, 'Content-Type': 'application/json'},
      body: JSON.stringify({action, email: email ?? document.getElementById('teamEmail').value})});
    const data = await response.json().catch(() => ({}));
    if (!response.ok) throw Error(data.error || 'Team seats are not available right now.');
    if (action !== 'list') { out.textContent = data.message; return orTeam('list'); }
    out.textContent = data.seat_limit > 1 ? `${data.agents.length} of ${data.seat_limit - 1} agent seats used.` : 'Agent seats come with the Agency White-Label plan.';
    const list = document.getElementById('teamList');
    list.replaceChildren(...data.agents.map(a => {
      const row = Object.assign(document.createElement('div'), {className: 'flex'});
      const remove = Object.assign(document.createElement('button'), {type: 'button', className: 'btn ghost', textContent: 'Remove'});
      remove.addEventListener('click', () => orTeam('remove', a.email));
      row.append(Object.assign(document.createElement('span'), {textContent: a.email}), remove);
      return row;
    }));
  } catch (error) { out.textContent = error.message; }
}

// ---- State expansion directory and votes ----
let statesData = null;
async function statesShown() {
  const out = document.getElementById('statesStatus');
  out.textContent = 'Loading states…';
  try {
    const ref = window.usCountiesRef || await fetch('./us-counties.json').then(r => r.json());
    const headers = {apikey: CLOUD_KEY};
    const [live, counts] = await Promise.all([
      fetch(CLOUD_URL + '/rest/v1/us_states_ref?select=code,scraper_status,statute_note,fee_cap_pct', {headers}).then(r => r.ok ? r.json() : []).catch(() => []),
      fetch(CLOUD_URL + '/rest/v1/rpc/state_vote_counts', {method: 'POST', headers: {...headers, 'Content-Type': 'application/json'}, body: '{}'}).then(r => r.ok ? r.json() : []).catch(() => []),
    ]);
    let mine = null, owner = false;
    if (cloudSession) {
      await cloudRefresh();
      [mine] = await cloudRequest('/rest/v1/state_expansion_votes?select=state_code').catch(() => []);
      owner = (await orAdminCall({action: 'probe'}).catch(() => ({}))).owner === true;
    }
    const status = new Map(live.map(r => [r.code, r.scraper_status]));
    const notes = new Map(live.filter(r => r.statute_note).map(r => [r.code, r.statute_note]));
    const votes = new Map(counts.map(r => [r.state_code, Number(r.votes)]));
    statesData = {states: ref.states.map(s => ({...s, status: status.get(s.code) || s.status, note: notes.get(s.code) || s.note || '', votes: votes.get(s.code) || 0, counties: (ref.counties[s.code] || []).length})), mine: mine?.state_code || null, owner};
    out.textContent = (cloudSession ? (statesData.mine ? 'Your vote: ' + ref.states.find(s => s.code === statesData.mine)?.name + '. ' : 'You have not voted yet. ') : 'Sign in under Settings to vote. ')
      + statesData.states.reduce((n, s) => n + s.counties, 0).toLocaleString() + ' counties in ' + (statesData.states.length - 1) + ' states and DC.';
    statesRender();
    void statesWave();
  } catch (error) { out.textContent = 'The state directory is unavailable right now.'; }
}
async function statesWave() {
  const box = document.getElementById('waveProgress');
  if (!box || !statesData) return;
  const {waveProgress, activeBadge} = await import('./expansion-addons.mjs?v=57');
  const rows = statesData.states.filter(s => s.status === 'ACTIVE').map(s => ({code: s.code, name: s.name, counties: s.counties}));
  const badge = activeBadge(rows);
  const p = waveProgress(statesData.states);
  const bar = Object.assign(document.createElement('div'), {className: 'wave-bar'});
  bar.setAttribute('role', 'progressbar');
  bar.setAttribute('aria-label', 'Votes toward next Wave unlock');
  bar.setAttribute('aria-valuemin', '0'); bar.setAttribute('aria-valuemax', String(p.goal)); bar.setAttribute('aria-valuenow', String(Math.min(p.votes, p.goal)));
  bar.append(Object.assign(document.createElement('span'), {style: 'width:' + p.pct + '%'}));
  const text = Object.assign(document.createElement('div'), {className: 'small', textContent: p.label + (p.leader ? ' · Leading: ' + p.leader.name + ' (' + p.leader.votes + ')' : '') + ' · Voting is free, 1 vote per account.'});
  box.replaceChildren(Object.assign(document.createElement('b'), {textContent: 'State Expansion Leaderboard'}), bar, text);
  if (badge) box.append(Object.assign(document.createElement('span'), {className: 'pill surplus', id: 'expansionBadge', textContent: badge}));
  box.hidden = false;
}
function statesRender() {
  const box = document.getElementById('statesBoard');
  if (!statesData || !box) return;
  const q = (document.getElementById('statesSearch').value || '').trim().toLowerCase();
  const label = {ACTIVE: 'Active', COMING_SOON: 'Coming soon', ATTORNEY_ONLY: 'Attorney only', RESTRICTED: 'Restricted'};
  const cls = {ACTIVE: 'surplus', COMING_SOON: 'cold', ATTORNEY_ONLY: 'urgent', RESTRICTED: 'warm'};
  const rows = [...statesData.states].filter(s => !q || s.name.toLowerCase().includes(q) || s.code.toLowerCase() === q)
    .sort((a, b) => (a.status === 'ACTIVE') - (b.status === 'ACTIVE') || b.votes - a.votes || a.name.localeCompare(b.name));
  const table = document.createElement('table');
  table.innerHTML = '<thead><tr><th>State</th><th>Status</th><th>Counties</th><th>Votes</th><th></th></tr></thead>';
  const body = table.createTBody();
  for (const s of rows) {
    const tr = body.insertRow();
    tr.insertCell().textContent = s.name;
    const st = tr.insertCell();
    st.innerHTML = `<span class="pill ${cls[s.status]}">${label[s.status]}</span>`;
    if (s.note) st.append(Object.assign(document.createElement('div'), {className: 'small', textContent: s.note}));
    tr.insertCell().textContent = s.counties;
    tr.insertCell().textContent = s.votes;
    const act = tr.insertCell();
    if (s.status !== 'ACTIVE' && cloudSession) {
      const vote = Object.assign(document.createElement('button'), {type: 'button', className: 'btn ghost', textContent: statesData.mine === s.code ? 'Your vote ✓' : 'Vote'});
      vote.disabled = statesData.mine === s.code;
      vote.addEventListener('click', () => statesVote(s.code));
      act.append(vote);
    }
    if (statesData.owner) {
      const pick = document.createElement('select');
      pick.setAttribute('aria-label', 'Status for ' + s.name);
      pick.append(...Object.entries(label).map(([k, v]) => new Option(v, k)));
      pick.value = s.status;
      pick.addEventListener('change', () => statesSetStatus(s.code, pick.value));
      act.append(' ', pick);
    }
  }
  box.replaceChildren(table);
}
async function statesVote(code) {
  try {
    await cloudRefresh();
    await cloudRequest('/rest/v1/state_expansion_votes?on_conflict=user_id', {method: 'POST', headers: {Prefer: 'resolution=merge-duplicates'},
      body: JSON.stringify({user_id: cloudSession.user.id, state_code: code, created_at: new Date().toISOString()})});
    await statesShown();
  } catch (error) { document.getElementById('statesStatus').textContent = error.message; }
}
async function statesSetStatus(code, status) {
  const name = statesData.states.find(s => s.code === code)?.name;
  if (status === 'ACTIVE' && !confirm('Mark ' + name + ' active? Everyone who voted for it gets a "Your Voted State Is Now Live!" email.')) { statesRender(); return; }
  try {
    const data = await orAdminCall({action: 'state_status', state: code, status});
    document.getElementById('statesStatus').textContent = data.message;
    await statesShown();
  } catch (error) { document.getElementById('statesStatus').textContent = error.message; }
}

// ---- Partner network directory ----
async function partnersShown() {
  const list = document.getElementById('partnersList');
  if (!cloudSession) { list.innerHTML = '<p class="small">Sign in under Settings to see independent professional directory listings.</p>'; return; }
  try {
    await cloudRefresh();
    const [rows, probe] = await Promise.all([cloudRequest('/rest/v1/partner_directory?select=*&order=kind,name'), orAdminCall({action: 'probe'}).catch(() => ({}))]);
    const owner = probe.owner === true;
    document.getElementById('partnerAdmin').classList.toggle('hidden', !owner);
    const kinds = {attorney: 'Attorneys', title: 'Title companies', notary: 'Mobile notaries'};
    list.replaceChildren(...(rows.length ? Object.entries(kinds).flatMap(([k, heading]) => {
      const mine = rows.filter(r => r.kind === k);
      if (!mine.length) return [];
      const h = Object.assign(document.createElement('h3'), {textContent: heading});
      return [h, ...mine.map(r => {
        const card = document.createElement('div');
        card.className = 'lead';
        const title = Object.assign(document.createElement('b'), {textContent: r.name});
        const info = Object.assign(document.createElement('div'), {className: 'small', textContent: [r.states && 'Serves ' + r.states, r.phone, r.email, r.notes].filter(Boolean).join(' · ')});
        card.append(title, info);
        if (r.website) card.append(Object.assign(document.createElement('a'), {href: r.website, target: '_blank', rel: 'noopener noreferrer', textContent: 'Website ↗'}));
        if (owner) {
          const del = Object.assign(document.createElement('button'), {type: 'button', className: 'btn ghost', textContent: 'Remove'});
          del.addEventListener('click', async () => { if (confirm('Remove ' + r.name + '?')) { await orAdminCall({action: 'partner_remove', id: r.id}).catch(e => alert(e.message)); partnersShown(); } });
          card.append(' ', del);
        }
        return card;
      })];
    }) : [Object.assign(document.createElement('p'), {className: 'small', textContent: 'No matching professional directory listings yet. Use the official directories below to find a licensed professional.'})]));
  } catch (error) { list.textContent = error.message; }
}
async function partnerAdd(event) {
  event.preventDefault();
  const form = event.target;
  const out = document.getElementById('partnerAddStatus');
  try {
    const partner=Object.fromEntries(new FormData(form));
    partner.counties_served=String(partner.counties_served||'').split(',').map(s=>s.trim()).filter(Boolean);partner.vetted=partner.vetted==='on';partner.flat_fee_review_accepted=partner.flat_fee_review_accepted==='on';
    const data = await orAdminCall({action: 'partner_add', partner});
    out.textContent = data.message;
    form.reset();
    partnersShown();
  } catch (error) { out.textContent = error.message; }
}
