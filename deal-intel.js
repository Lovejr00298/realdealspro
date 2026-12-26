// Relatives/heirs with probate routing, itemized open liens with Net Estimated Surplus, and inspection status on deal cards and the deal drawer.
import {heirsOf, netSurplus, recommendApproach, APPROACH_NOTE} from './deal-intel.mjs?v=56';
const esc = escapeHtml;
const money = v => v === null || v === undefined ? 'Unknown' : fmt(v);
const INSPECTION = {queued: 'Queued', sent: 'Sent', scheduled: 'Scheduled', in_progress: 'In progress', completed: 'Completed', cancelled: 'Cancelled', failed: 'Failed'};
const rowOf = (kind, index) => (kind === 'surplus' ? surplus : leads)[Number(index)];
const ROUTE_TONE = {direct: 'surplus', owner: 'cold', attorney: 'warm'};
const APPROACH_TONE = {fee: 'surplus', buyout: 'hot', diy: 'cold', verify: 'warm', direct: 'surplus', trust_probate: 'warm', attorney: 'warm', expedited: 'hot', state: 'cold', encumbered: 'cold', claimed: 'cold', small: 'cold'};

window.v7DealApproach = row => approachFor(row);
export function approachFor(row) {
  const fl = window.flClerk?.approachForCase?.(row);
  if (fl) return {...fl, note: 'From the Florida clerk-list audit. ' + APPROACH_NOTE};
  const state = typeof ddCaseState === 'function' ? ddCaseState(row) : 'FL';
  const saleType = typeof ddSaleType === 'function' ? ddSaleType(row) : (row.saleType || 'taxdeed');
  const date = typeof deadlineOf === 'function' ? deadlineOf(row) : null;
  const today = typeof todayEastern === 'function' ? todayEastern() : new Date().toISOString().slice(0, 10);
  const deadlineDays = /^\d{4}-\d{2}-\d{2}$/.test(String(date || '')) ? Math.ceil((Date.parse(date + 'T00:00:00Z') - Date.parse(today + 'T00:00:00Z')) / 86400000) : null;
  return recommendApproach(row, {state, saleType, deadlineDays});
}

export function approachHtml(a) {
  return '<section class="v7-approach v7-approach-' + a.id + '" aria-label="Recommended Approach"><h3>Recommended Approach</h3>'
    + '<p class="v7-approach-title"><span class="pill ' + APPROACH_TONE[a.id] + '">' + esc(a.badge) + '</span> <b>' + esc(a.title) + '</b></p>'
    + (a.cardBadge ? '<p class="v7-route"><span class="pill ' + ROUTE_TONE[a.route.route] + '">' + esc(a.route.badge) + '</span> <b>' + esc(a.route.title) + '</b></p>' : '')
    + (a.handler || (a.route && a.id !== 'diy') ? '<p class="v7-handler"><b>Who runs it:</b> ' + esc(a.handler || a.route.handler) + '</p>' : '')
    + '<p class="v7-approach-reason">' + esc(a.reason) + (a.route && !a.handler && a.id !== 'diy' ? ' ' + esc(a.route.reason) : '') + '</p>'
    + (a.cap || a.route?.cap ? '<p class="small"><b>' + esc(a.cap || a.route.cap) + '</b></p>' : '')
    + (a.disclosure ? '<p class="small v7-approach-disclosure">' + esc(a.disclosure) + '</p>' : '')
    + (['diy', 'encumbered', 'claimed'].includes(a.id) ? '<p class="small">Don’t spend skip-trace credits or filing fees on this case.</p>' : '')
    + '<p class="small v7-approach-note">' + esc(a.note) + '</p></section>';
}

export function intelHtml(row, kind) {
  const surplusCase = kind === 'surplus', h = heirsOf(row), n = netSurplus(row, surplusCase ? 'surplus' : 'lead');
  let html = '';
  if (h.probateRouting) html += '<p class="v7-probate" role="note"><b>Probate routing:</b> the owner appears to be deceased (' + esc(h.reasons.join('; ')) + '). '
    + (surplusCase ? 'Surplus is payable to the estate or heirs. ' : '') + 'Find the probate case and confirm the personal representative before contacting anyone or filing.</p>';
  html += '<h3>Relatives &amp; potential heirs</h3>';
  html += h.people.length ? '<ul class="v7-heirs">' + h.people.map(p => '<li><b>' + esc(p.name) + '</b> — ' + esc(p.role) + ' · ' + esc(p.source) + ' · '
    + (p.verified ? '<span class="pill hot">Verified in court filing</span>' : '<span class="pill cold">Not verified — confirm the relationship</span>') + '</li>').join('') + '</ul>'
    : '<p class="small">None recorded. Use Reveal contact (BatchData) or save this property from a probate filing to add names.</p>';
  html += '<h3>Open liens &amp; mortgages</h3>';
  if (n.liens.items.length) html += '<table class="v7-liens"><thead><tr><th>Creditor</th><th>Type</th><th>Recorded</th><th>Balance</th><th>Basis</th></tr></thead><tbody>'
    + n.liens.items.map(i => '<tr><td>' + esc(i.creditor) + '</td><td>' + esc(i.type) + '</td><td>' + esc(i.recorded || '—') + '</td><td>' + money(i.amount) + '</td><td>' + esc(i.basis) + '</td></tr>').join('')
    + '</tbody><tfoot><tr><th colspan="3">Open liens total</th><th>' + fmt(n.liens.total) + '</th><th>' + (n.liens.unknown ? n.liens.unknown + ' without an amount' : '') + '</th></tr></tfoot></table>';
  else html += '<p class="small">No open liens recorded' + (surplusCase ? '. Use Recorded liens &amp; recovery to itemize them.' : '. A mortgage lookup in Property Search adds them.') + '</p>';
  html += '<div class="v7-net"><span>' + (surplusCase ? 'Gross surplus' : 'Estimated value') + ' ' + money(n.gross) + ' − open liens ' + fmt(n.liens.total) + ' =</span> <b>'
    + (surplusCase ? 'Net Estimated Surplus ' : 'Estimated equity ') + money(n.net) + '</b></div>'
    + (n.liens.unknown ? '<p class="small">' + n.liens.unknown + ' open lien' + (n.liens.unknown > 1 ? 's have' : ' has') + ' no amount, so the real net may be lower.</p>' : '')
    + '<p class="small">Provider balances are estimates, not payoffs. Confirm each lien and its priority with official records.</p>';
  if (surplusCase) html += approachHtml(approachFor(row));
  const ins = row.inspection;
  if (ins && ins.status) html += '<p class="v7-inspect-status">Field inspection: <b>' + esc(INSPECTION[ins.status] || ins.status) + '</b>' + (ins.updated ? ' · ' + esc(new Date(ins.updated).toLocaleString('en-US', {timeZone: 'America/New_York', hour12: true})) + ' Eastern' : '') + '</p>';
  return html;
}

document.addEventListener('rdp:deal-open', e => {
  const row = rowOf(e.detail.kind, e.detail.index), message = document.querySelector('#v7Drawer #v7DrawerMessage');
  if (!row || !message) return;
  const box = document.createElement('section');
  box.className = 'v7-intel';
  box.innerHTML = intelHtml(row, e.detail.kind);
  message.before(box);
});

function pills(row, kind) {
  const out = [], h = heirsOf(row), n = netSurplus(row, kind === 'surplus' ? 'surplus' : 'lead');
  if (kind === 'surplus' && n.net !== null) out.push(['surplus', 'Net est. surplus ' + fmt(n.net) + (n.liens.items.length ? ' after ' + n.liens.items.length + ' open lien' + (n.liens.items.length > 1 ? 's' : '') : '')]);
  else if (n.liens.items.length) out.push(['cold', n.liens.items.length + ' open lien' + (n.liens.items.length > 1 ? 's' : '') + ' · ' + fmt(n.liens.total)]);
  if (h.probateRouting) out.push(['warm', 'Probate routing']);
  if (h.people.length) out.push(['cold', h.people.length + ' relative' + (h.people.length > 1 ? 's/heirs' : '/heir')]);
  if (row.inspection?.status) out.push([row.inspection.status === 'failed' ? 'warm' : 'cold', 'Inspection: ' + (INSPECTION[row.inspection.status] || row.inspection.status)]);
  return out;
}
function decorate(list) {
  for (const card of list.querySelectorAll('[data-v7-kind][data-v7-index]')) {
    card.querySelector(':scope > .v7-intel-pills')?.remove();
    card.querySelector(':scope > .v7-approach-badge')?.remove();
    const row = rowOf(card.dataset.v7Kind, card.dataset.v7Index);
    if (!row) continue;
    if (card.dataset.v7Kind === 'surplus') {
      const a = approachFor(row), badge = document.createElement('span');
      badge.className = 'pill v7-approach-badge ' + (a.cardBadge ? ROUTE_TONE[a.route.route] : APPROACH_TONE[a.id]);
      badge.title = (a.handler || a.route?.handler || '') + ' ' + a.reason;
      badge.textContent = 'Strategy: ' + (a.cardBadge || a.badge);
      (card.querySelector(':scope > b') || card.firstChild)?.after(badge);
    }
    const items = pills(row, card.dataset.v7Kind);
    if (!items.length) continue;
    const box = document.createElement('div');
    box.className = 'v7-intel-pills';
    box.innerHTML = items.map(([tone, label]) => '<span class="pill ' + tone + '">' + esc(label) + '</span>').join(' ');
    card.append(box);
  }
}
for (const id of ['leadsList', 'surplusList']) {
  const list = document.getElementById(id);
  if (!list) continue;
  decorate(list);
  new MutationObserver(() => decorate(list)).observe(list, {childList: true});
}
