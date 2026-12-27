// Inline monthly usage meters next to BatchData lookups, AI scans and Lob letters.
// Server-side caps (scan-docs / send-letter / v7_reserve_lookup) are the hard stop; these
// meters only make the allowance visible and block the click cleanly with an upgrade path.
let cache = null, cacheAt = 0;
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'}[c]));

export async function fetchUsage(force = false) {
  if (!force && cache && Date.now() - cacheAt < 30000) return cache;
  if (typeof cloudRequest !== 'function' || typeof cloudSession === 'undefined' || !cloudSession) return null;
  try {
    const [lookups, features] = await Promise.all([
      cloudRequest('/rest/v1/rpc/v7_lookup_usage', {method: 'POST', body: '{}'}),
      cloudRequest('/rest/v1/rpc/v7_feature_usage', {method: 'POST', body: '{}'}),
    ]);
    cache = {lookups, features};
    cacheAt = Date.now();
    return cache;
  } catch { return null; }
}

export function meterText(used, limit) {
  if (!limit) return 'Not on your plan';
  return `${Math.max(0, limit - used)} of ${limit} left this month`;
}

/** Small inline meter element; re-rendered in place. Returns the span. */
export function meterSpan(kind) {
  const span = document.createElement('span');
  span.className = 'um small';
  span.dataset.umKind = kind;
  span.textContent = '…';
  return span;
}

export async function renderMeters(root = document) {
  const spans = [...root.querySelectorAll('[data-um-kind]')];
  if (!spans.length) return;
  const usage = await fetchUsage();
  for (const span of spans) {
    const kind = span.dataset.umKind;
    if (!usage) { span.textContent = ''; continue; }
    const meter = kind === 'lookup' ? {used: usage.lookups?.used ?? 0, limit: usage.lookups?.limit ?? 0} : usage.features?.[kind];
    if (!meter) { span.textContent = ''; continue; }
    span.textContent = meterText(meter.used ?? 0, meter.limit ?? 0);
    span.classList.toggle('um-out', (meter.limit ?? 0) - (meter.used ?? 0) <= 0);
  }
}

/** True when the kind is capped out; shows a clean upgrade message instead of a raw API error. */
export async function capGuard(kind, out) {
  const usage = await fetchUsage(true);
  if (!usage) return false; // meter unreadable: let the server decide, never block on a guess
  const meter = kind === 'lookup' ? {used: usage.lookups?.used ?? 0, limit: usage.lookups?.limit ?? 0, credits: usage.lookups?.credits ?? 0} : usage.features?.[kind];
  if (!meter) return false;
  // Only an active plan with a positive cap blocks client-side; zero-limit accounts fall
  // through to the server, which already answers with the upgrade message (never a raw API error).
  if ((meter.limit ?? 0) <= 0) return false;
  const remaining = (meter.limit ?? 0) - (meter.used ?? 0) + (meter.credits ?? 0);
  if (remaining > 0) return false;
  const label = kind === 'scan' ? 'AI scans' : kind === 'letter' ? 'letters' : 'lookups';
  if (out) out.innerHTML = `Your plan's monthly ${label} allowance is used up. <a href="pricing.html" target="_blank" rel="noopener">Upgrade or add credits →</a>`;
  return true;
}

if (typeof window !== 'undefined') window.usageMeters = {fetchUsage, renderMeters, meterSpan, capGuard, meterText, esc};
