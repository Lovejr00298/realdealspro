'use strict';
// Plain-English compliance disclosures: Terms of Service, Privacy & AI Data Policy, and the
// Not a Law Firm / No Guaranteed Recovery notice. The professional directory stays private
// per subscriber (Florida Bar Rule 4-7.22) and is intentionally not linked here.
const LEGAL_PAGES = {
  terms: {
    title: 'Terms of Service — plain English',
    body: `<p><b>What this is.</b> SQPR EquitySurplusPro™ (operated by SQPR FIELD SOLUTIONS LLC) is research and workflow software. It organizes public county records, your own notes, and optional paid data lookups. It does not recover money for you, file claims for you, or guarantee any outcome.</p>
<p><b>Your responsibilities.</b> You verify every balance, deadline, ownership fact and claim status with official county and state records before acting. You follow all applicable laws — including telephone, texting, mail, fee-cap and licensing rules in the property's state. County records may be wrong, stale or incomplete; reported amounts are always estimates until verified.</p>
<p><b>Subscriptions.</b> Paid plans renew automatically until cancelled; monthly plans carry the disclosed one-time setup fee, annual plans waive it and include two months free. Setup fees and consumed lookup credits are non-refundable once activated, subject to applicable law. You can cancel before the next renewal in the Stripe billing portal.</p>
<p><b>Acceptable use.</b> No scraping of this service, no reselling access, no uploading other people's sensitive identity documents except as needed for your own legitimate claims, and no outreach to numbers on Do-Not-Call lists or your suppression list.</p>
<p>The complete binding terms are at <a href="pricing.html#terms" target="_blank" rel="noopener">pricing.html#terms</a>. This summary is plain-English orientation, not a replacement.</p>`,
  },
  privacy: {
    title: 'Privacy & AI Data Policy — plain English',
    body: `<p><b>What the AI scan does.</b> When you use Scan screenshot / PDF, the images or PDFs you choose are sent to the platform's AI provider (OpenAI) solely to extract text and structured facts — balances, party names, recording references — from <b>public county records</b>. Every extraction comes back to you as a Review &amp; Apply preview; nothing is written to your cases until you approve it, and a human (you) stays in the loop on every change.</p>
<p><b>Never upload identity documents.</b> Do not scan or upload driver licenses, passports, Social Security numbers, W-9 forms, bank details or any document containing sensitive personal identifiers into the AI scanner. The scanner is for county portal pages only. Closing documents such as IDs and W-9s belong only in the encrypted closing vault upload flow, never in the scanner.</p>
<p><b>Your data.</b> Your cases, contacts and files are private to your account (or your agency team, on Agency plans). Claim packet files and closing documents live in private per-user storage; only blank government claim forms the workspace owner explicitly publishes are shared read-only across subscribers. We do not sell your data.</p>
<p><b>County worker lookups.</b> The optional county enrichment worker reads only public county portals and Florida Sunbiz, never logs in, stops immediately at any CAPTCHA, and stages results for your review — it never changes case data on its own.</p>`,
  },
  notalawfirm: {
    title: 'Not a Law Firm — No Guaranteed Recovery',
    body: `<p><b>We are not a law firm</b> and nothing in this software is legal advice. Document templates, checklists, routing suggestions and deadline estimates are organizational aids only. Have a licensed attorney in the property's state review every agreement and claim before anyone signs or files.</p>
<p><b>No guaranteed recovery.</b> Surplus and excess-funds recovery is never guaranteed. Claims can be denied, reduced, consumed by liens or government priority claims, or already claimed by others. Reported amounts are unverified estimates; many cases pay nothing. Past results do not predict future outcomes.</p>
<p><b>Fee caps and licensing.</b> Several states cap recovery fees or regulate who may assist claimants. It is your responsibility to confirm the rules for each property's state and county before engaging an owner — the app surfaces warnings where configured but cannot replace your own verification.</p>
<p><b>Professional directory.</b> Any attorney or professional directory entries you save in your workspace are your own private records, visible only to your account — they are never published or shared across subscribers, consistent with Florida Bar Rule 4-7.22's restrictions on lawyer referral and directory services.</p>`,
  },
};

window.openLegal = function (key) {
  const page = LEGAL_PAGES[key];
  if (!page) return;
  document.getElementById('legalModal')?.remove();
  const d = document.createElement('dialog');
  d.id = 'legalModal';
  d.className = 'legal-modal';
  d.innerHTML = `<h2>${page.title}</h2><div class="legal-body">${page.body}</div><div class="v7-scan-actions"><button type="button" class="btn" id="legalClose">Close</button></div>`;
  document.body.append(d);
  d.querySelector('#legalClose').addEventListener('click', () => { d.close(); d.remove(); });
  d.addEventListener('cancel', () => d.remove());
  d.showModal();
};
