const CACHE = 'realdealspro-v94';
const SHELL = ['/fl-clerk-import.js?v=12','/claim-forms.js?v=3','/onboarding.js?v=1','/usage-meters.mjs?v=1','/legal.js?v=1','/fee-rules.mjs?v=1','/fee-defaults.js?v=1','/claim-forms-rules.mjs?v=2','/fl-clerk-core.mjs?v=4','/vetting.js?v=11','/vetting-rules.mjs?v=5','/workspace-guide.js?v=77','/launch-pricing.js?v=75','/concierge.js?v=78','/vault-packet.mjs?v=53', '/signed-pdf.mjs?v=53', '/deal-dispatch.mjs?v=53', '/claimant-updates.js?v=66', '/claimant-rules.mjs?v=51', '/', '/index.html', '/guide.html', '/pricing.html', '/manifest.webmanifest', '/sprint2.css?v=68', '/sprint2.js?v=80', '/send-letter.js?v=3', '/letter-rules.mjs?v=2', '/sprint3.js?v=72', '/deal-intel.js?v=58', '/deal-intel.mjs?v=56', '/sprint4.js?v=50', '/lien-audit.mjs?v=48', '/closing-rules.mjs?v=72', '/packet.mjs?v=45', '/case-history.mjs?v=45', '/vendor/pdf-lib-1.17.1.min.js', '/v7-ui-rules.mjs?v=46', '/property-search.js?v=71', '/notary-rules.mjs?v=2', '/deal-desk.js?v=76', '/outreach.js?v=75', '/expansion-addons.mjs?v=57', '/icons/icon-192.png', '/icons/icon-512.png'];

self.addEventListener('install', event => {
  event.waitUntil(caches.open(CACHE).then(cache => cache.addAll(SHELL)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', event => {
  event.waitUntil(caches.keys()
    .then(keys => Promise.all(keys.filter(key => key !== CACHE).map(key => caches.delete(key))))
    .then(() => self.clients.claim()));
});

self.addEventListener('fetch', event => {
  const url = new URL(event.request.url);
  if (event.request.method !== 'GET' || url.origin !== self.location.origin) return;
  event.respondWith(fetch(event.request, {cache: 'no-cache'}).then(response => {
    if (response.ok) {
      const copy = response.clone();
      caches.open(CACHE).then(cache => cache.put(event.request, copy));
    }
    return response;
  }).catch(() => caches.match(event.request).then(hit => hit || caches.match('/index.html'))));
});
