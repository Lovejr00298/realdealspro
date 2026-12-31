'use strict';
// Deal review queue, white-label branding and legal document templates.
const ddBrandKey = 'rdp_brand_v1';
const ddReviewKey = 'rdp_review_v1';
let ddShown = [];
const ddDefaultBrand = {name: 'SQPR EquitySurplusPro™', tagline: 'Surplus Funds & Off-Market Deal System', agent: '', company: '', phone: '', email: '', address: '', color: '#0b1e3a', logo: ''};

function ddRead(key, fallback) {
  try { return JSON.parse(localStorage.getItem(key)) ?? fallback; } catch { return fallback; }
}

function ddBrand() {
  return {...ddDefaultBrand, ...ddRead(ddBrandKey, {})};
}

function ddApplyBrand() {
  const b = ddBrand();
  document.title = b.name + ' - ' + b.tagline;
  const h1 = document.querySelector('header h1');
  h1.innerHTML = (b.logo ? `<img src="${escapeHtml(b.logo)}" alt="" style="height:28px;vertical-align:middle;margin-right:8px;border-radius:6px">` : '') + escapeHtml(b.name);
  document.querySelector('header p').textContent = b.tagline;
  let style = document.getElementById('ddBrandStyle');
  if (!style) { style = document.createElement('style'); style.id = 'ddBrandStyle'; document.head.append(style); }
  const color = /^#[0-9a-f]{6}$/i.test(b.color) ? b.color : ddDefaultBrand.color;
  style.textContent = `header,.btn:not(.green):not(.blue):not(.ghost):not(.orange),.tabs button.on{background:${color}}.tabs button.on{border-color:${color}}`;
  document.querySelector('meta[name=theme-color]')?.setAttribute('content', color);
}

// White-label settings live on the account's tenant; agents of an agency see the agency's brand.
async function ddBrandPull() {
  if (typeof cloudSession === 'undefined' || !cloudSession) return;
  try {
    const [t] = await cloudRequest('/rest/v1/tenants?select=brand');
    if (t && t.brand && Object.keys(t.brand).length) { localStorage.setItem(ddBrandKey, JSON.stringify(t.brand)); ddApplyBrand(); }
  } catch {}
}

async function ddBrandPush(b) {
  if (typeof cloudSession === 'undefined' || !cloudSession) return '';
  await cloudRefresh();
  const rows = await cloudRequest('/rest/v1/tenants?owner_id=eq.' + encodeURIComponent(cloudSession.user.id), {method: 'PATCH', headers: {Prefer: 'return=representation'}, body: JSON.stringify({brand: b})});
  return Array.isArray(rows) && rows.length ? ' Saved to your account.' : ' Only the account owner can change shared branding.';
}

function ddBrandForm() {
  const b = ddBrand();
  const form = document.getElementById('ddBrandForm');
  for (const key of ['name', 'tagline', 'agent', 'company', 'phone', 'email', 'address', 'color']) form.elements[key].value = b[key];
  document.getElementById('ddLogoPreview').innerHTML = b.logo ? `<img src="${escapeHtml(b.logo)}" alt="Current logo" style="max-height:48px">` : '<span class="small">No logo uploaded.</span>';
}

async function ddSaveBrand(event) {
  event.preventDefault();
  const form = event.target;
  const status = document.getElementById('ddBrandStatus');
  try {
    const b = ddBrand();
    for (const key of ['name', 'tagline', 'agent', 'company', 'phone', 'email', 'address', 'color']) b[key] = form.elements[key].value.trim();
    if (!b.name) throw Error('Enter a brand name.');
    if (b.email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(b.email)) throw Error('Enter a valid email address.');
    const file = form.elements.logo.files[0];
    if (file) {
      if (!/^image\/(png|jpeg|webp|svg\+xml)$/.test(file.type)) throw Error('Logo must be a PNG, JPG, WebP or SVG image.');
      if (file.size > 300 * 1024) throw Error('Logo must be under 300 KB.');
      b.logo = await new Promise((resolve, reject) => { const r = new FileReader(); r.onload = () => resolve(r.result); r.onerror = reject; r.readAsDataURL(file); });
    }
    localStorage.setItem(ddBrandKey, JSON.stringify(b));
    form.elements.logo.value = '';
    ddApplyBrand();
    ddBrandForm();
    status.textContent = 'Branding saved.' + await ddBrandPush(b).catch(e => ' Cloud save failed: ' + e.message);
  } catch (error) {
    status.textContent = error.message;
  }
}

function ddResetBrand() {
  if (!confirm('Restore the default branding?')) return;
  localStorage.removeItem(ddBrandKey);
  ddBrandPush({}).catch(() => {});
  ddApplyBrand();
  ddBrandForm();
  document.getElementById('ddBrandStatus').textContent = 'Default branding restored.';
}

// ---- Deal review queue ----
function ddSurplusScore(s) {
  const amount = Math.max(0, (s.sale || 0) - (s.debt || 0));
  const factors = [];
  factors.push(amount >= 50000 ? ['Surplus $50k+', 40] : amount >= 25000 ? ['Surplus $25k+', 30] : amount >= 10000 ? ['Surplus $10k+', 20] : amount >= 5000 ? ['Surplus $5k+', 10] : ['Surplus under $5k', 0]);
  const deadline = deadlineOf(s);
  if (deadline) {
    factors.push(['Verified source and deadline', 20]);
    const days = Math.round((Date.parse(deadline) - Date.parse(todayEastern())) / 86400000);
    if (days > 30) factors.push(['More than 30 days to deadline', 20]);
    else if (days >= 15) factors.push(['15–30 days to deadline', 10]);
    else if (days >= 0) factors.push(['Deadline within 14 days', 5]);
    else factors.push(['Planning date has passed', -40]);
  }
  if (String(s.owner || '').trim() && !/^former owner/i.test(s.owner)) factors.push(['Owner identified', 10]);
  return {amount, factors, score: Math.max(0, Math.min(100, factors.reduce((t, [, p]) => t + p, 0)))};
}

function ddDeals() {
  const deals = [];
  leads.forEach((l, i) => {
    const factors = acceptanceFactors(l).filter(f => f.applies).map(f => [f.label, f.points]);
    const value = Number(l.estimatedValue) || 0;
    deals.push({id: 'lead:' + String(l.a).trim().toLowerCase(), kind: 'Property', index: i, title: l.a, county: l.c, owner: l.owner,
      score: scoreOf(l), factors, detail: [l.propertyType, value ? 'Value ' + fmt(value) : '', l.equity != null ? 'Equity ' + l.equity + '%' : ''].filter(Boolean).join(' · ')});
  });
  surplus.forEach((s, i) => {
    if (s.status === 'Claimed') return;
    const r = ddSurplusScore(s);
    deals.push({id: 'surplus:' + s.c + ':' + s.caseNo, kind: 'Surplus', index: i, title: s.a, county: s.c, owner: s.owner,
      score: r.score, factors: r.factors, detail: 'Case ' + s.caseNo + ' · ' + fmt(r.amount) + ' estimated · ' + caseState(s)});
  });
  const review = ddRead(ddReviewKey, {});
  return deals.map(d => ({...d, review: review[d.id] || {status: 'New'}})).sort((a, b) => b.score - a.score);
}

function ddSetReview(rank, status) {
  const id = ddShown[rank]?.id;
  if (!id) return;
  const review = ddRead(ddReviewKey, {});
  const note = document.getElementById('ddNote' + rank).value.trim();
  if (status === 'Rejected' && !note) { alert('Add a short note explaining why this deal is rejected.'); return; }
  review[id] = {status, note, at: new Date().toISOString()};
  localStorage.setItem(ddReviewKey, JSON.stringify(review));
  const d=ddShown[rank], row=(d.kind==='Surplus'?surplus:leads)[d.index];if(row){row.reviewStatus=status;save();}
  ddRenderReview();
}

function ddBuyersFor(d) {
  if (d.kind !== 'Property') return [];
  return investors.filter(b => matchesBuyer(b, leads[d.index]));
}

function ddShareText(d) {
  const b = ddBrand();
  const lead = leads[d.index];
  return ['New off-market opportunity from ' + (b.company || b.name),
    lead.a + (lead.c ? ' (' + lead.c + ' County)' : ''),
    d.detail, 'Deal score ' + d.score + '/100 — ' + d.factors.map(([label]) => label).join(', '),
    'Reply for details. Information is believed reliable but not guaranteed; verify independently.',
    [b.agent, b.phone, b.email].filter(Boolean).join(' · '),
    'Reply STOP to stop receiving deal alerts.'].filter(Boolean).join('\n');
}

function ddShare(rank) {
  const id = ddShown[rank]?.id;
  const d = ddDeals().find(x => x.id === id);
  const box = document.getElementById('ddShare' + rank);
  if (!d || d.review.status !== 'Approved') { alert('Approve this deal before sharing it.'); return; }
  const buyers = ddBuyersFor(d).filter(b => !ddSuppressed(b.e) && !ddSuppressed(b.p));
  const text = ddShareText(d);
  const emails = buyers.map(b => b.e).filter(Boolean);
  box.innerHTML = `<div class="greenBox" style="margin-top:8px"><b>${buyers.length} matching buyer${buyers.length === 1 ? '' : 's'}</b>
    <div class="small">${buyers.map(b => escapeHtml(b.n)).join(', ') || 'No buyers match this county or city. Add buyers on the Buyers tab.'}</div>
    <textarea id="ddShareText${rank}" rows="7" readonly>${escapeHtml(text)}</textarea>
    ${emails.length ? `<a class="btn blue" style="text-align:center;text-decoration:none" href="mailto:?bcc=${encodeURIComponent(emails.join(','))}&subject=${encodeURIComponent('Off-market deal: ' + d.title)}&body=${encodeURIComponent(text)}">Email matching buyers (BCC)</a>` : ''}
    <button type="button" class="btn ghost" onclick="navigator.clipboard.writeText(document.getElementById('ddShareText${rank}').value).then(()=>this.textContent='Copied')">Copy message</button></div>`;
  if (buyers.length) ddSetReviewQuiet(id, 'Shared');
}

function ddSetReviewQuiet(id, status) {
  const review = ddRead(ddReviewKey, {});
  review[id] = {...review[id], status, at: new Date().toISOString()};
  localStorage.setItem(ddReviewKey, JSON.stringify(review));
  const d=ddDeals().find(x=>x.id===id);if(d){const row=(d.kind==='Surplus'?surplus:leads)[d.index];if(row){row.reviewStatus=status;save();}}
}

function ddSuppressed(contact) {
  return typeof orSuppressed === 'function' && orSuppressed(contact);
}

function ddRenderReview() {
  const list = document.getElementById('ddReviewList');
  if (!list) return;
  const status = document.getElementById('ddStatusFilter').value;
  const kind = document.getElementById('ddKindFilter').value;
  const min = Number(document.getElementById('ddMinScore').value) || 0;
  const deals = ddDeals();
  const counts = deals.reduce((c, d) => (c[d.review.status] = (c[d.review.status] || 0) + 1, c), {});
  document.getElementById('ddCounts').textContent = ['New', 'Approved', 'Shared', 'Rejected'].map(s => s + ' ' + (counts[s] || 0)).join(' · ');
  const shown = ddShown = deals.filter(d => (!status || d.review.status === status) && (!kind || d.kind === kind) && d.score >= min);
  list.innerHTML = shown.map((d, rank) => {
    const cls = d.score >= 80 ? 'hot' : d.score >= 50 ? 'warm' : 'cold';
    return `<article class="lead" data-v7-kind="${d.kind==='Property'?'lead':'surplus'}" data-v7-index="${d.index}"><div class="small">#${rank + 1} · ${d.kind} · ${escapeHtml(d.county || '')} County</div>
      <strong>${escapeHtml(d.title)}</strong> <span class="pill ${cls}">Deal score ${d.score}/100</span> <span class="pill ${d.review.status === 'Approved' || d.review.status === 'Shared' ? 'surplus' : d.review.status === 'Rejected' ? 'urgent' : 'cold'}">${escapeHtml(d.review.status)}</span>
      <div class="small">${escapeHtml(d.detail)}${d.owner ? ' · Owner: ' + escapeHtml(d.owner) : ''}</div>
      <div class="small">${d.factors.map(([label, points]) => escapeHtml(label) + ' (' + (points >= 0 ? '+' : '') + points + ')').join(' · ') || 'No scoring signals recorded.'}</div>
      <input id="ddNote${rank}" placeholder="Review note (required to reject)" value="${escapeHtml(d.review.note || '')}">
      <div class="v7-review-actions"><button type="button" onclick="ddSetReview(${rank},'Approved')">Approve</button><button type="button" onclick="ddSetReview(${rank},'Rejected')">Reject</button><button type="button" onclick="ddSetReview(${rank},'New')">Reset</button>
      ${d.kind === 'Property' ? `<button type="button" onclick="ddShare(${rank})" ${d.review.status === 'Approved' || d.review.status === 'Shared' ? '' : 'disabled title="Approve first"'}>Share with buyers</button>` : ''}</div>
      <div id="ddShare${rank}"></div></article>`;
  }).join('') || '<p class="small">No deals match these filters.</p>';
}

// ---- Legal document templates ----
// Statute summaries checked against the official statute text on 2026-11-30.
const ddStates = {
  FL: {name: 'Florida', rules: [
    ['Mortgage foreclosure surplus — Fla. Stat. 45.032 and 45.033', 'http://www.leg.state.fl.us/statutes/index.cfm?App_mode=Display_Statute&URL=0000-0099/0045/Sections/0045.033.html',
      'An assignment must be in writing, include a financial disclosure and a statement that the owner does not need an attorney or other representative, specify all consideration, be filed with the court within 60 days after the certificate of disbursements, and total compensation may not exceed 12% of the surplus.'],
    ['Tax deed surplus — Fla. Stat. 197.582 (as amended through ch. 2026-174)', 'http://www.leg.state.fl.us/statutes/index.cfm?App_mode=Display_Statute&URL=0100-0199/0197/Sections/0197.582.html',
      'The clerk holds the surplus for 120 days from the notice date. Claimants file a notarized claim in substantially the statutory form (use "Florida tax deed surplus claim" in the document list). Lienholders and others who miss the 120 days are barred; property-owner claims are excepted. If nobody claims within 120 days, the titleholder of record is presumed entitled and the clerk processes the funds under Chapter 717. The statute sets no fee cap for tax-deed surplus agreements.'],
    ['Unclaimed property — Fla. Stat. 717.135', 'http://www.leg.state.fl.us/statutes/index.cfm?App_mode=Display_Statute&URL=0700-0799/0717/Sections/0717.135.html',
      'Once funds go to the state, claimant representatives must use the Department of Financial Services recovery or purchase agreement forms; total fees may not exceed 30% of the claimed amount. Do not use these templates for Chapter 717 claims.']]},
  GA: {name: 'Georgia', rules: [['Tax sale excess funds — O.C.G.A. 48-4-5', 'https://law.justia.com/codes/georgia/title-48/chapter-4/article-1/section-48-4-5/',
    'The selling officer mails notice of excess funds within 30 days of the sale to the record owner, security-deed holders and other recorded interests, and may file an interpleader in superior court. After 5 years, unclaimed funds go to the Department of Revenue and are released only by court order in an interpleader filed in the sale county. The statute sets no fee cap. Courts have treated owner transfers of excess-funds rights differently over time, so confirm assignment rules with a Georgia attorney.'],
    ['DeKalb Tax Commissioner excess funds policy', 'https://www.dekalbtax.org/excess-funds',
    'DeKalb states claims must be filed by the entitled party or their Georgia-licensed attorney and that powers of attorney are not accepted. Cobb says unclaimed excess funds are interpled to Superior Court. Check each county before relying on a power of attorney.'],
    ['Chatham Tax Commissioner excess funds', 'https://tax.chathamcountyga.gov/ExcessFunds',
    'Chatham states claims must be submitted by the claimant directly and that it does not recognize asset recovery firms or powers of attorney.']]},
  NC: {name: 'North Carolina', rules: [['Tax foreclosure surplus — N.C.G.S. 105-374(q)(6)', 'https://www.ncleg.gov/EnactedLegislation/Statutes/HTML/BySection/Chapter_105/GS_105-374.html',
    'Any balance after costs, taxes and liens is paid as the court directs or into court for the persons entitled. If the clerk is in doubt or adverse claims are made, the clerk holds the surplus until rights are established in a special proceeding.'],
    ['Special proceeding for surplus — N.C.G.S. 1-339.71', 'https://www.ncleg.gov/EnactedLegislation/Statutes/HTML/BySection/Chapter_1/GS_1-339.71.html',
    'Any claimant may start a special proceeding before the clerk of superior court; other known claimants must be made defendants. Contested facts move to superior court, and the court may award the prevailing party a reasonable attorney fee from the fund. The statutes set no fee cap for recovery agreements; confirm assignment and fee rules with a North Carolina attorney.']]},
  SC: {name: 'South Carolina', rules: [['Tax sale overages — S.C. Code 12-51-130', 'https://www.scstatehouse.gov/code/t12c051.php',
    'Overage is applied first to outstanding municipal tax liens. The rest belongs to the owner of record immediately before the redemption period ended, "to be claimed or assigned according to law", and is payable 90 days after the tax deed is executed unless another claimant sues. Unclaimed overages escheat to the county after 5 years from the sale. The statute sets no fee cap; confirm assignment and fee rules with a South Carolina attorney.']]},
  OH: {name: 'Ohio', rules: [['Judicial foreclosure excess funds — Ohio Rev. Code 2329.44', 'https://codes.ohio.gov/ohio-revised-code/section-2329.44',
    'After a sheriff sale, the balance left after the writ, interest and costs goes to the Clerk of Courts within 45 days of confirmation. The Clerk holds it for the former owner (judgment debtor) and must pay it on demand to the judgment debtor or legal representatives, after any notice costs. Balances unclaimed 90 days after the Clerk\'s last notice are handled as county unclaimed money. Claims are filed in the foreclosure case, usually as a motion for distribution of excess funds. The statute sets no fee cap; tax-foreclosure balances can follow other rules, so confirm with the Clerk.']]},
  TN: {name: 'Tennessee', rules: [['Tax sale excess proceeds — Tenn. Code Ann. 67-5-2702', 'https://law.justia.com/codes/tennessee/title-67/chapter-5/part-27/section-67-5-2702/',
    'After the order confirming the sale, an interested person files a motion in Chancery Court, served on all interested persons at least 30 days before the hearing. Ownership documents (deed, affidavit of heirship) must be recorded with the Register of Deeds at least 30 days before the hearing. The court pays taxes, then liens, then the taxpayer defendant or heirs, and ends any remaining redemption period for the movant. Unclaimed proceeds go to state unclaimed property no sooner than one year after the redemption period ends. The statute sets no fee cap.']]},
  IN: {name: 'Indiana', rules: [['Tax sale surplus recovery agreements — Ind. Code 6-1.1-24-7.5', 'https://iga.in.gov/laws/2025/ic/titles/6#6-1.1-24-7.5',
    'An agreement to recover money in the tax sale surplus fund is valid only if compensation is no more than 10% of the amount collected (unless the amount is $50 or less), it is in writing, it is signed by the owner, and it clearly states the amount deposited in the surplus fund and the amount the owner receives after compensation. The owner may claim directly from the County Auditor; surplus is paid only after a tax deed issues, and a redeemed parcel has no owner surplus.']]},
  AL: {name: 'Alabama', rules: [['Tax sale excess funds — Ala. Code 40-10-28', 'https://alison.legislature.state.al.us/code-of-alabama?section=40-10-28',
    'Excess funds (what remains after the decree, costs and expenses) are paid to the person or entity that properly redeems. Proof of redemption goes to the County Commission within three years after the tax sale, and the county holds the funds in a separate treasury account meanwhile. After three years a claim needs a circuit court order or recorded proof (redemption, deed, or release/waiver) within the later statutory window (through 10 years for sales in 2016 or later). Unclaimed funds then belong to the county.']]}
};

// Official claim forms and claim pages published by each county (verified 2026-11-30).
const ddClaimForms = {
  FL: [
    ['Every Florida county', 'Statutory tax-deed surplus claim (Fla. Stat. 197.582(3))', 'http://www.leg.state.fl.us/statutes/index.cfm?App_mode=Display_Statute&URL=0100-0199/0197/Sections/0197.582.html'],
    ['Hillsborough', '120-day surplus proceeds affidavit', 'https://www.hillsclerk.com/documents/d/guest/td-120-day-surplus-proceeds-affidavit?download=true'],
    ['Hillsborough', 'Excess proceeds affidavit (after 120 days)', 'https://www.hillsclerk.com/documents/d/guest/td-excess-proceeds-affidavit?download=true'],
    ['Santa Rosa', 'Tax deed surplus claim forms', 'https://santarosaclerk.com/uploads/2026/11/surplus-formwip_ada-1.pdf'],
    ['Taylor', 'Tax deed surplus claim form', 'https://taylorclerk.com/uploads/2026/11/Claim-To-Surplus-REVISED-10-25-23_ada.pdf'],
    ['Taylor', 'Checklist for claiming surplus funds', 'https://taylorclerk.com/uploads/2026/02/Checklist-Surplus-Claim_ada.pdf'],
    ['Marion', 'Unclaimed funds and claim instructions', 'https://www.marioncountyclerk.org/departments/records-recording/tax-deeds-and-lands-available-for-taxes/unclaimed-funds/'],
    ['Manatee', 'Unclaimed funds and claim instructions', 'https://www.manateeclerk.com/departments/tax-deeds/list-of-unclaimed-funds/'],
    ['Leon', 'Tax deed surplus list and claim instructions', 'https://lforms.leonclerk.com/tax_deeds/tax_deed_surplus.asp']],
  GA: [
    ['Carroll', 'Excess tax proceeds application', 'https://carrollcountygatax.com/wp-content/uploads/2026/06/Excess-Tax-Proceeds-Application.pdf'],
    ['Chatham', 'Excess funds request form', 'https://cms.chathamcountyga.gov/api/assets/taxcommissioner/f8fe12cc-9f51-4848-9183-7a73ebc40835?download=0'],
    ['Gwinnett', 'Excess funds claim packet', 'https://www.gwinnetttaxcommissioner.com/documents/d/egov/excessfundspacket?download=true'],
    ['Hall', 'Excess funds claim form', 'https://hallcountytax.org/wp-content/uploads/2025/03/Excess-Funds-Claim-Form-03.27.2023.pdf'],
    ['Pickens', 'Excess funds claim form', 'https://pickensgatax.com/wp-content/uploads/2025/08/Excess-Funds-Claim-Formv3.pdf'],
    ['DeKalb', 'Excess funds claim instructions', 'https://www.dekalbtax.org/excess-funds'],
    ['Cobb', 'Tax sale and excess funds information', 'https://www.cobbtax.gov/property/tax_sale/index.php']],
  NC: [],
  SC: [
    ['Calhoun', 'Tax sale overage claim form', 'https://calhouncounty.sc.gov/sites/default/files/Documents/Calhoun%20County/Departments/Tax%20Collector/CCTC-Tax_Sale_Overage_Claim_Form_v2.pdf']],
  OH: [
    ['Every Ohio county', 'Motion for foreclosure excess funds (Ohio Legal Help form assistant)', 'https://www.ohiolegalhelp.org/letters-forms/motion-foreclosure-excess-funds'],
    ['Cuyahoga', 'Excess funds lists and claim information', 'https://cuyahogacounty.gov/coc/excess-funds'],
    ['Franklin', 'Excess funds information', 'https://clerk.franklincountyohio.gov/CLCT-website/media/Docs/ExcessFundsInfo.pdf'],
    ['Hamilton', 'Excess funds forms', 'https://www.courtclerk.org/forms-filings/excess-funds-forms/'],
    ['Montgomery', 'Motion for Distribution of Excess Funds (Common Pleas civil forms)', 'https://www.mcclerkofcourts.org/Forms.cshtml']],
  TN: [
    ['Davidson', 'Motion to Claim Excess Sale Proceeds', 'https://chanceryclerkandmaster.nashville.gov/wp-content/uploads/Motion-to-Claim-Excess-Sale-Proceeds-a.pdf'],
    ['Davidson', 'Excess sale proceeds information sheet', 'https://chanceryclerkandmaster.nashville.gov/wp-content/uploads/excess-sale-proceeds-information-sheet-revised-12.30.25.pdf'],
    ['Knox', 'Tax sale results and decree confirming sale', 'https://trustee.knoxcounty.org/services/tax-sale/'],
    ['Shelby', 'Excess proceeds FAQ', 'https://www.shelbycountytn.gov/DocumentCenter/View/42034/FAQs-ExcessProceeds']],
  IN: [
    ['Marion', 'Claim tax sale surplus (County Auditor)', 'https://www.indy.gov/activity/claim-tax-sale-surplus'],
    ['Marion', 'Tax sale reports and parcel status lists', 'https://www.indy.gov/activity/tax-sale-reports'],
    ['Hamilton', 'Real property tax sale and surplus claims', 'https://hamiltoncounty.in.gov/452/Real-Property-Tax-Sale'],
    ['Vanderburgh', 'Tax sale surplus procedures', 'https://www.evansvillegov.org/county/topic/index.php?topicid=302']],
  AL: [
    ['Every Alabama county', 'Certificate of Pending Redemption and Voucher to Claim Excess Funds (ADV-LD-PR)', 'https://www.revenue.alabama.gov/forms/certificate-of-pending-redemption/'],
    ['Mobile', 'Tax sale questions (excess funds from printed docket sheets)', 'https://mobilecopropertytax.com/tax-sale-questions/'],
    ['Houston', 'Excess funds claim policy', 'https://houstoncountyal.gov/commission/policy_manual/46/']]
};
const ddAgreementStates = ['FL', 'OH', 'TN', 'IN', 'AL'];
const ddNoPoaCounties = {GA: ['DeKalb', 'Chatham']};

const ddDocs = {
  surplusAgreement: {title: 'Surplus Funds Recovery Services Agreement', fields: ['client', 'caseNo', 'parcelId', 'county', 'property', 'saleDate', 'salePrice', 'surplus', 'assessed', 'debt', 'feePct', 'saleType']},
  flTaxDeedClaim: {title: 'Florida Tax Deed Owner Packet: Clerk Cover Sheet and Claim to Receive Surplus Proceeds', fields: ['client', 'claimantAddress', 'claimantPhone', 'claimantEmail', 'caseNo', 'parcelId', 'county', 'property', 'saleDate', 'noticeDate', 'surplus'], states: ['FL']},
  surplusPoa: {title: 'Limited Power of Attorney — Surplus Funds Claim', fields: ['client', 'caseNo', 'parcelId', 'county', 'property', 'surplus']},
  purchase: {title: 'Real Estate Purchase and Sale Agreement (As-Is Cash)', fields: ['seller', 'buyer', 'property', 'county', 'price', 'deposit', 'closeDate', 'inspectionDays']},
  assignment: {title: 'Assignment of Purchase and Sale Agreement', fields: ['seller', 'buyer', 'assignee', 'property', 'contractDate', 'assignFee', 'deposit']},
  jv: {title: 'Joint Venture Agreement (Single Transaction)', fields: ['partner', 'property', 'county', 'splitPct', 'duties']},
  nda: {title: 'Buyer Confidentiality and Non-Circumvention Agreement', fields: ['buyer', 'property', 'termMonths']}
};

const ddFieldLabels = {client: 'Client / former owner name', caseNo: 'Case or tax deed number', county: 'County', property: 'Property address', saleDate: 'Sale date',
  salePrice: 'Sale price $', surplus: 'Surplus amount $', assessed: 'Assessed value $', debt: 'Approximate debt $', feePct: 'Fee % of surplus', saleType: 'Sale type',
  seller: 'Seller name', buyer: 'Buyer name', assignee: 'Assignee (end buyer)', price: 'Purchase price $', deposit: 'Earnest money deposit $', closeDate: 'Closing date',
  inspectionDays: 'Inspection period (days)', contractDate: 'Original contract date', assignFee: 'Assignment fee $', partner: 'Joint venture partner name',
  splitPct: 'Your share of net profit %', duties: 'Partner responsibilities', termMonths: 'Term (months)', claimantAddress: 'Claimant mailing address', claimantPhone: 'Claimant phone', claimantEmail: 'Claimant email', parcelId: 'Parcel ID (optional)', noticeDate: 'Date on the clerk\'s surplus notice (optional)'};
const ddOptionalFields = new Set(['parcelId', 'noticeDate']);
const ddNumberFields = new Set(['salePrice', 'surplus', 'assessed', 'debt', 'feePct', 'price', 'deposit', 'inspectionDays', 'assignFee', 'splitPct', 'termMonths']);

function ddDocFields() {
  ddResetDocReview();
  const doc = ddDocs[document.getElementById('ddDocType').value];
  document.getElementById('ddDocFields').innerHTML = doc.fields.map(name => {
    if (name === 'saleType') return `<label class="small">${ddFieldLabels[name]}<select name="saleType"><option value="mortgage">Mortgage foreclosure sale</option><option value="taxdeed">Tax deed / tax sale</option></select></label>`;
    const type = ddNumberFields.has(name) ? 'number" min="0" step="any' : /Date$/.test(name) ? 'date' : 'text';
    return `<label class="small">${ddFieldLabels[name]}<input name="${name}" type="${type}"${ddOptionalFields.has(name) ? '' : ' required'}></label>`;
  }).join('') + (document.getElementById('ddDocType').value === 'surplusAgreement' ? '<p class="small" id="ddFeeCalc" role="status"></p><p class="small" id="ddFeeCalcNote"></p>' : '');
  ddRenderRules();
  ddFeeCalcLine();
  const picked = document.getElementById('ddCasePick')?.value;
  if (picked !== '' && picked != null && document.getElementById('ddDocType').value === 'surplusAgreement' && !ddDocFields._filling) {
    const record = surplus[Number(picked)];
    if (record) { ddDocFields._filling = true; try { ddApplyCaseFill(record, ddCaseState(record), ddSaleType(record)); } finally { ddDocFields._filling = false; } }
  }
}

function ddFeeCalcLine() {
  const line = document.getElementById('ddFeeCalc');
  if (!line) return;
  const form = document.getElementById('ddDocForm');
  const gross = Number(form?.elements.surplus?.value) || 0, pct = Number(form?.elements.feePct?.value) || 0;
  const fee = Math.round(gross * pct) / 100, net = Math.max(0, Math.round((gross - fee) * 100) / 100);
  line.textContent = gross > 0 && pct >= 0 ? `Verified surplus ${ddMoney(gross)} × ${pct}% = ${ddMoney(fee)} fee · owner keeps ${ddMoney(net)} (estimate — editable until the PDF is generated).` : '';
}
document.getElementById('ddDocForm')?.addEventListener('input', ddFeeCalcLine);

function ddRenderRules() {
  const st = ddStates[document.getElementById('ddDocState').value];
  if (typeof orLoadExpansionAccess === 'function' && !orExpansionAccess) orLoadExpansionAccess().then(() => typeof v7FeeWarning === 'function' && v7FeeWarning()).catch(() => {});
  document.getElementById('ddRules').innerHTML = '<b>' + st.name + ' rules to confirm</b><ul class="small">' + st.rules.map(([label, url, text]) =>
    `<li><a href="${url}" target="_blank" rel="noopener">${escapeHtml(label)}</a> — ${escapeHtml(text)}</li>`).join('') + '</ul>'
  const forms = ddClaimForms[document.getElementById('ddDocState').value] || [];
  document.getElementById('ddRules').innerHTML += '<b>Official claim forms</b><p class="small tip">How to: the owner (or heir) fills in and signs the county\'s own form, then files it with the clerk or tax office. Your agreement with the owner is separate.</p>' + (forms.length
    ? '<ul class="small">' + forms.map(([county, label, url]) => `<li>${escapeHtml(county)}: <a href="${url}" target="_blank" rel="noopener">${escapeHtml(label)}</a></li>`).join('') + '</ul>'
    : '<p class="small">No official claim forms are loaded for this state yet. Ask the clerk of court or tax office how to file a claim for the surplus.</p>');
}

function ddStateNotice(state, v = {}) {
  const box = text => `<p style="border:2px solid #111;padding:10px;font-size:15px"><b>${text}</b></p>`;
  if (state === 'IN') {
    const gross = Number(v.surplus) || 0, fee = gross * (Number(v.feePct) || 0) / 100;
    return box('CONSUMER DISCLOSURE REQUIRED BY IND. CODE § 6-1.1-24-7.5: THIS AGREEMENT IS VALID ONLY IF IT IS IN WRITING AND SIGNED BY THE PROPERTY OWNER, AND COMPANY\'S COMPENSATION MAY NOT EXCEED 10 PERCENT OF THE AMOUNT COLLECTED. CLIENT MAY CLAIM THE SURPLUS DIRECTLY FROM THE COUNTY AUDITOR WITHOUT COMPANY.')
      + `<table><tr><td>Amount deposited in the ${escapeHtml(v.county || '')} County tax sale surplus fund</td><td><b>${ddMoney(gross)}</b></td></tr><tr><td>Company compensation (${Number(v.feePct) || 0}% of the amount collected; maximum 10%)</td><td><b>${ddMoney(fee)}</b></td></tr><tr><td>Amount Client receives after compensation</td><td><b>${ddMoney(gross - fee)}</b></td></tr></table>`;
  }
  if (state === 'AL') return box('ALA. CODE § 40-10-28: EXCESS FUNDS FROM THIS TAX SALE ARE PAID ONLY TO THE PERSON OR ENTITY THAT PROPERLY REDEEMS. PROOF OF REDEMPTION MUST REACH THE COUNTY COMMISSION WITHIN THREE YEARS AFTER THE TAX SALE; LATER CLAIMS NEED A CIRCUIT COURT ORDER OR RECORDED PROOF WITHIN THE STATUTORY WINDOW, AFTER WHICH UNCLAIMED FUNDS BELONG TO THE COUNTY. CLIENT MAY CLAIM WITHOUT COMPANY.');
  if (state === 'OH') return box('OHIO REV. CODE § 2329.44: THE CLERK OF COURTS HOLDS THE BALANCE FROM THIS SHERIFF SALE FOR THE FORMER OWNER (JUDGMENT DEBTOR) AND MUST PAY IT ON DEMAND TO THE JUDGMENT DEBTOR OR LEGAL REPRESENTATIVES. CLIENT MAY CLAIM IT WITHOUT COMPANY BY FILING A MOTION FOR DISTRIBUTION OF EXCESS FUNDS IN THE FORECLOSURE CASE.');
  if (state === 'TN') return box('TENN. CODE ANN. § 67-5-2702: EXCESS PROCEEDS FROM THIS DELINQUENT TAX SALE ARE PAID ONLY BY CHANCERY COURT ORDER ON A MOTION FILED AFTER THE ORDER CONFIRMING THE SALE. CLIENT MAY FILE THE MOTION WITHOUT COMPANY; THE CLERK AND MASTER CHARGES A FILING FEE.');
  return '';
}

function ddStateFiling(state, v) {
  if (state === 'IN') return `<h3>6. Claim filing (Ind. Code § 6-1.1-24-7.5)</h3><p>Company will prepare Client's claim to the tax sale surplus for parcel ${escapeHtml(v.parcelId || v.caseNo)} for filing with the ${escapeHtml(v.county)} County Auditor, signed by Client. Surplus is paid only after a tax deed issues; if the parcel is redeemed, there is no owner surplus and Client owes Company nothing. Company's total compensation is the amount shown in the disclosure above and never more than 10% of the amount collected. Company does not guarantee recovery or the amount recovered.</p>`;
  if (state === 'AL') return `<h3>6. Claim filing (Ala. Code § 40-10-28)</h3><p>Company will help Client redeem and present proof of redemption (the Certificate of Pending Redemption) to the ${escapeHtml(v.county)} County Commission within three years after the tax sale on ${escapeHtml(v.saleDate)}, or, after three years, prepare the circuit court filing or recorded proof the statute requires within the later window. Excess funds are paid by county voucher or as the court orders. Company does not guarantee recovery or the amount recovered.</p>`;
  if (state === 'OH') return `<h3>6. Court filing (Ohio Rev. Code § 2329.44)</h3><p>Company will prepare a motion for distribution of excess funds for filing in Case No. ${escapeHtml(v.caseNo)} in the ${escapeHtml(v.county)} County Court of Common Pleas, signed by Client or Client's attorney. The Clerk may first deduct the actual cost of its notices. Balances unclaimed 90 days after the Clerk's last notice are handled as county unclaimed money, so Client and Company will file promptly. Company does not guarantee recovery or the amount recovered.</p>`;
  if (state === 'TN') return `<h3>6. Court filing (Tenn. Code Ann. § 67-5-2702)</h3><p>Company will prepare a motion to claim excess sale proceeds for filing in Case No. ${escapeHtml(v.caseNo)} in the ${escapeHtml(v.county)} County Chancery Court, signed by Client or Client's attorney, and served on all interested persons at least 30 days before the hearing. Any deed, affidavit of heirship or other document showing Client's ownership must be recorded with the Register of Deeds at least 30 days before the hearing. The court pays outstanding taxes and liens before the taxpayer, and granting the motion ends Client's remaining right to redeem the property. Company does not guarantee recovery or the amount recovered.</p>`;
  return '';
}

function ddMoney(v) { return '$' + Number(v || 0).toLocaleString(undefined, {minimumFractionDigits: 2, maximumFractionDigits: 2}); }

function ddDocBody(kind, state, v, b) {
  const you = b.company || b.name;
  const st = ddStates[state].name;
  const sig = (...names) => '<div class="sig">' + names.map(n => `<div><div class="line"></div>${escapeHtml(n)}<br>Date: ____________</div>`).join('') + '</div>';
  const notary = `<h3>Notary Acknowledgment</h3><p>State of ${st}, County of ______________. Sworn to (or affirmed) and subscribed before me by means of ☐ physical presence or ☐ online notarization, this ____ day of __________, 20__, by ______________________, who is personally known to me or produced ______________________ as identification.</p><p>Notary Public: ______________________ My commission expires: __________</p>`;
  if (kind === 'surplusAgreement') {
    const fee = Number(v.feePct);
    const feeAmt = Number(v.surplus) * fee / 100;
    const flMortgage = state === 'FL' && v.saleType === 'mortgage';
    return `${flMortgage ? '<p style="border:2px solid #111;padding:10px;font-size:16px"><b>NOTICE REQUIRED BY FLA. STAT. § 45.033(3)(a)2: THE OWNER DOES NOT NEED AN ATTORNEY OR OTHER REPRESENTATIVE TO RECOVER SURPLUS FUNDS IN A FORECLOSURE. TOTAL COMPENSATION UNDER THIS ASSIGNMENT MAY NOT EXCEED 12 PERCENT OF THE SURPLUS (§ 45.033(3)(d)).</b></p>' : ''}${ddStateNotice(state, v)}${v.parcelId ? `<p class="small">Parcel ID: ${escapeHtml(v.parcelId)}</p>` : ''}<p>This Agreement is between <b>${escapeHtml(v.client)}</b> ("Client") and <b>${escapeHtml(you)}</b> ("Company") regarding surplus funds from the ${v.saleType === 'taxdeed' ? 'tax deed / tax sale' : 'foreclosure sale'} in Case No. <b>${escapeHtml(v.caseNo)}</b>, ${escapeHtml(v.county)} County, ${st}, for the property at <b>${escapeHtml(v.property)}</b>.</p>
    <h3>1. Important notice to Client</h3><p><b>You do not need an attorney or any other representative to recover surplus funds. You may file a claim directly with the Clerk of Court at no cost other than any filing or service fees the Clerk requires.</b> You may cancel this Agreement as provided in Section 7.</p>
    <h3>2. Financial disclosure</h3><table><tr><td>Sale date</td><td>${escapeHtml(v.saleDate)}</td></tr><tr><td>Sale price</td><td>${ddMoney(v.salePrice)}</td></tr><tr><td>Assessed value (may be lower than actual market value)</td><td>${ddMoney(v.assessed)}</td></tr><tr><td>Approximate debt encumbering the property</td><td>${ddMoney(v.debt)}</td></tr><tr><td>Approximate equity</td><td>${ddMoney(Math.max(0, v.assessed - v.debt))}</td></tr><tr><td>Surplus reported by the Clerk (subject to change and to timely lienholder claims)</td><td>${ddMoney(v.surplus)}</td></tr></table>
    <h3>3. Services</h3><p>Company will research the case record, locate and prepare claim documents, coordinate filings with the Clerk and the court, and keep Client informed. Company is not a law firm and does not give legal advice. If a hearing or contested proceeding is required, Client may retain an attorney of Client's choosing.</p>
    <h3>4. Compensation — all consideration</h3><p>Client agrees to pay Company <b>${fee}%</b> of the surplus actually received (estimated ${ddMoney(feeAmt)} based on the amount above). This is the total compensation Company will receive. Client pays nothing up front and nothing if no funds are recovered. No other fees, costs or consideration are charged${flMortgage ? ', and total compensation does not exceed 12% of the surplus as required by Fla. Stat. 45.033(3)(d)' : ''}.</p>
    <h3>5. Payment</h3><p>Funds will be disbursed as ordered by the court or Clerk. If funds are paid to Client directly, Client will pay Company's fee within 10 days of receipt.</p>
    ${ddStateFiling(state, v) || (flMortgage ? '<h3>6. Court filing</h3><p>If this Agreement is used as an assignment of the right to collect surplus, it must be filed with the court on or before 60 days after the filing of the certificate of disbursements (Fla. Stat. 45.033(3)(b)), and is payable only after timely filed claims of subordinate lienholders.</p>' : '<h3>6. Deadlines</h3><p>Client understands that claim deadlines apply and that Company does not guarantee recovery or the amount recovered.</p>')}
    <h3>7. Cancellation</h3><p>Client may cancel this Agreement without penalty by written notice to Company within 3 business days after signing.</p>
    <h3>8. Other terms</h3><p>Governed by the laws of ${st}. This is the entire agreement and may be changed only in writing signed by both parties.</p>
    ${sig(v.client + ' (Client)', you + (b.agent ? ' — by ' + b.agent : '') + ' (Company)')}${notary}`;
  }
  if (kind === 'flTaxDeedClaim') return ddClerkCover(v, b) + `<h2 style="page-break-before:always;text-align:center">Claim to Receive Surplus Proceeds of a Tax Deed Sale</h2><p class="small">Statutory form under Fla. Stat. 197.582(3). If the clerk mailed its own claim form, you may use that instead. Attach a copy of the clerk's Notice of Surplus Funds. File within 120 days of the notice date.</p>
    <p>Complete and return to: Clerk of the Circuit Court, ${escapeHtml(v.county)} County, Florida, Tax Deed Department.</p>
    <p><b>Note:</b> The Clerk of the Court must pay all valid liens before distributing surplus funds to a titleholder.</p>
    <table><tr><td>Claimant's name</td><td>${escapeHtml(v.client)}</td></tr><tr><td>Contact name, if applicable</td><td>${escapeHtml(b.agent || '')}</td></tr><tr><td>Address</td><td>${escapeHtml(v.claimantAddress)}</td></tr><tr><td>Telephone number</td><td>${escapeHtml(v.claimantPhone)}</td></tr><tr><td>E-mail address</td><td>${escapeHtml(v.claimantEmail)}</td></tr><tr><td>Tax deed no.</td><td>${escapeHtml(v.caseNo)}</td></tr><tr><td>Property</td><td>${escapeHtml(v.property)}</td></tr><tr><td>Date of sale (if known)</td><td>${escapeHtml(v.saleDate)}</td></tr></table>
    <p>☐ I am not making a claim and waive any claim I might have to the surplus funds on this tax deed sale.<br>☐ I claim surplus proceeds resulting from the above tax deed sale. I am a (check one): ☐ Lienholder; ☐ Titleholder.</p>
    <h3>(1) Lienholder information (complete if claim is based on a lien against the sold property)</h3>
    <p>(a) Type of lien: ☐ Mortgage; ☐ Court judgment; ☐ Other. Describe in detail: ______________________. If your lien is recorded in the county's official records, list the following, if known: Recording date: ________; Instrument #: ________; Book #: ______; Page #: ______.<br>(b) Original amount of lien: $__________<br>(c) Amounts due: $__________ 1. Principal remaining due: $________ 2. Interest due: $________ 3. Fees and costs due, including late fees: $________ (describe costs in detail, include additional sheet if needed). 4. Attorney fees: $________</p>
    <h3>(2) Titleholder information (complete if claim is based on title formerly held on sold property)</h3>
    <p>(a) Nature of title (check one): ☐ Deed; ☐ Court judgment; ☐ Other (describe in detail) ______________________.<br>(b) If your former title is recorded in the county's official records, list the following, if known: Recording date: ________; Instrument #: ________; Book #: ______; Page #: ______.<br>(c) Amount of surplus tax deed sale proceeds claimed: <b>${ddMoney(v.surplus)}</b><br>(d) Does the titleholder claim the subject property was homestead property? ☐ Yes ☐ No</p>
    <h3>(3) Oath</h3><p>I hereby swear or affirm that all of the above information is true and correct.</p>${sig(v.client + ' (Claimant)')}
    <p>STATE OF FLORIDA, COUNTY OF ______________. Sworn to or affirmed and signed before me on __________ by ______________________.</p><p>NOTARY PUBLIC or DEPUTY CLERK: ______________________ (Print, type, or stamp commissioned name of notary) ☐ Personally known, or ☐ Produced identification. Identification produced: ______________</p>`;
  if (kind === 'surplusPoa') return `<p>I, <b>${escapeHtml(v.client)}</b>, appoint <b>${escapeHtml(b.agent || you)}</b> of ${escapeHtml(you)} as my limited agent and attorney-in-fact solely to: (a) request and obtain records relating to surplus funds in Case No. <b>${escapeHtml(v.caseNo)}</b>, ${escapeHtml(v.county)} County, ${st}, property at ${escapeHtml(v.property)} (reported surplus ${ddMoney(v.surplus)}); (b) prepare and file claim documents on my behalf; and (c) communicate with the Clerk of Court regarding this claim.</p><p>This power does <b>not</b> authorize my agent to endorse, cash or receive funds payable to me, to sell or encumber any property, or to act in any other matter. Funds must be paid as the court or Clerk directs. This power ends when the claim is paid or denied, or when I revoke it in writing.</p><p>I understand that I do not need an attorney or other representative to recover surplus funds.</p>${sig(v.client + ' (Principal)')}<p>Witnesses (if required in ${st}):</p>${sig('Witness 1', 'Witness 2')}${notary}`;
  if (kind === 'purchase') return `<p><b>${escapeHtml(v.seller)}</b> ("Seller") agrees to sell and <b>${escapeHtml(v.buyer)}</b> and/or assigns ("Buyer") agrees to buy the property at <b>${escapeHtml(v.property)}</b>, ${escapeHtml(v.county)} County, ${st}, including all fixtures (the "Property").</p>
    <h3>1. Price</h3><p>Purchase price ${ddMoney(v.price)}, paid in cash or other immediately available funds at closing. Earnest money ${ddMoney(v.deposit)} will be deposited with a licensed title company or closing attorney within 3 business days.</p>
    <h3>2. Condition</h3><p>The Property is sold AS-IS. Buyer has ${Number(v.inspectionDays)} days to inspect and may cancel in writing during that period and receive a full refund of the deposit. Seller will disclose all known material defects as required by ${st} law.</p>
    <h3>3. Title and closing</h3><p>Seller will convey marketable title by general warranty deed, free of liens except those paid at closing. Closing on or before ${escapeHtml(v.closeDate)} at a title company or attorney chosen by Buyer. Costs are allocated per local custom unless stated: ______________________.</p>
    <h3>4. Assignment disclosure</h3><p>Buyer may assign this Agreement. <b>Seller understands that Buyer may assign this contract to another buyer for a fee, and that Buyer is not representing Seller as a real estate agent.</b> Seller is encouraged to obtain independent legal advice and a professional valuation.</p>
    <h3>5. Default</h3><p>If Buyer defaults, Seller's sole remedy is to keep the deposit. If Seller defaults, Buyer may seek specific performance or a refund of the deposit.</p>
    <h3>6. Other terms</h3><p>Governed by ${st} law. Entire agreement; changes only in signed writing. Time is of the essence.</p>${sig(v.seller + ' (Seller)', v.buyer + ' (Buyer)')}`;
  if (kind === 'assignment') return `<p><b>${escapeHtml(v.buyer)}</b> ("Assignor") assigns to <b>${escapeHtml(v.assignee)}</b> ("Assignee") all rights under the Purchase and Sale Agreement dated ${escapeHtml(v.contractDate)} between ${escapeHtml(v.seller)} (Seller) and Assignor for <b>${escapeHtml(v.property)}</b>.</p>
    <h3>1. Assignment fee</h3><p>Assignee will pay Assignor ${ddMoney(v.assignFee)} at closing through the closing agent. Assignee will also deposit ${ddMoney(v.deposit)} as non-refundable earnest money with the closing agent within 2 business days, credited at closing.</p>
    <h3>2. Assumption</h3><p>Assignee assumes all of Assignor's obligations under the Agreement. Assignor makes no warranty of the Property's condition, value or title; Assignee relies on its own inspection.</p>
    <h3>3. Disclosure</h3><p>The assignment fee will be disclosed to the Seller and on the settlement statement as required by ${st} law and the closing agent.</p>${sig(v.buyer + ' (Assignor)', v.assignee + ' (Assignee)')}`;
  if (kind === 'jv') return `<p>${escapeHtml(you)} ("Company") and <b>${escapeHtml(v.partner)}</b> ("Partner") agree to work together on one transaction: <b>${escapeHtml(v.property)}</b>, ${escapeHtml(v.county)} County, ${st}.</p>
    <h3>1. Duties</h3><p>Company: deal sourcing, contract and analysis. Partner: ${escapeHtml(v.duties)}.</p>
    <h3>2. Profit split</h3><p>Net profit (after documented closing costs) is split ${Number(v.splitPct)}% to Company and ${100 - Number(v.splitPct)}% to Partner, paid through the closing agent.</p>
    <h3>3. Licensing</h3><p>Neither party will perform services that require a real estate license unless properly licensed.</p>
    <h3>4. Term</h3><p>This Agreement ends when the transaction closes or is cancelled. It does not create a general partnership.</p>${sig(you + ' (Company)', v.partner + ' (Partner)')}`;
  if (kind === 'nda') return `<p><b>${escapeHtml(v.buyer)}</b> ("Buyer") will receive confidential information from ${escapeHtml(you)} ("Company") about <b>${escapeHtml(v.property)}</b> and other properties Company presents.</p>
    <h3>1. Confidentiality</h3><p>Buyer will not share the property address, seller identity, or deal terms with anyone other than its lenders and advisors.</p>
    <h3>2. Non-circumvention</h3><p>For ${Number(v.termMonths)} months, Buyer will not contact the seller or the seller's representatives about a property Company presented except through Company.</p>
    <h3>3. No warranty</h3><p>Information is provided as-is. Buyer will verify all facts independently.</p>${sig(v.buyer + ' (Buyer)', you + ' (Company)')}`;
  return '';
}

const ddClaimDocKinds = new Set(['surplusAgreement','flTaxDeedClaim','surplusPoa']);

// Editable independent-notary block for printed packets / signing sheets.
// Defaults and rules live in notary-rules.mjs (unit-tested); this fallback
// only fires if the module somehow has not loaded yet. Approved public
// wording only: zero prices, zero street address.
function ddNotarySection(v) {
  const formValues = {
    company: v.notaryCompany, contact: v.notaryContact, phone: v.notaryPhone,
    email: v.notaryEmail, website: v.notaryWebsite, services: v.notaryServices, notes: v.notaryNotes
  };
  if (window.ddNotary?.notarySectionHtml) return window.ddNotary.notarySectionHtml(formValues, v.county);
  const polk = String(v.county || '').trim().toLowerCase().replace(/,\s*[a-z]{2}$/, '').replace(/\s+county$/, '') === 'polk';
  const rule = polk ? 'The Polk County Clerk of Court does not accept remote online notarization (RON) for the "Claim to Surplus Proceeds of a Tax Deed Sale" form. Wet signatures are required; the document must be signed in person before a notary.'
    : 'Mobile or RON where accepted by the county clerk.';
  const n = {
    company: formValues.company || 'TIP Notary Specialists', contact: formValues.contact || 'Latasha Murphy',
    phone: formValues.phone || '863-220-1187', email: formValues.email || 'info@tipnotaryspecialists.com',
    website: formValues.website || 'https://tipnotaryspecialists.com',
    services: formValues.services || (polk ? 'Mobile notary (in person). Please contact TIP Notary Specialists directly for a quote and availability.' : 'Mobile notary and Remote Online Notarization (where accepted). Please contact TIP Notary Specialists directly for a quote and availability.'),
    notes: formValues.notes || 'Independent, impartial notary, separate from SQPR Field Solutions LLC. Cannot give legal advice, prepare documents, or advise on how to complete forms. You are free to use any notary you choose.'
  };
  const lines = ['Independent Notary Option: ' + n.company, 'Contact: ' + n.contact + ' | ' + n.phone + ' | ' + n.email, 'Website: ' + n.website, 'Services: ' + n.services, 'Notes: ' + n.notes].map(escapeHtml);
  lines[2] = `Website: <a href="${escapeHtml(n.website)}">${escapeHtml(n.website)}</a>`;
  return `<div class="signing-instructions" contenteditable="true"><h3>Signing instructions &amp; independent notary</h3>
    <p style="border:2px solid #111;padding:8px"><b>${escapeHtml(rule)}</b></p>
    <p>${lines.join('<br>')}</p></div>`;
}

function ddResetDocReview(){const check=document.getElementById('ddDocReviewConfirm');if(check)check.checked=false;}
function ddBuildDoc() {
  const kind = document.getElementById('ddDocType').value;
  const state = document.getElementById('ddDocState').value;
  const v = Object.fromEntries(new FormData(document.getElementById('ddDocForm')));
  for (const name of ddDocs[kind].fields) {
    if (!String(v[name] ?? '').trim()) { if (ddOptionalFields.has(name)) continue; throw Error('Complete: ' + ddFieldLabels[name] + '.'); }
    if (ddNumberFields.has(name) && (!Number.isFinite(Number(v[name])) || Number(v[name]) < 0)) throw Error(ddFieldLabels[name] + ' must be a non-negative number.');
  }
  if (kind === 'surplusAgreement') {
    if(!ddAgreementStates.includes(state))throw Error('Attorney review required: no verified recovery agreement rule is configured for this state.');
    if (state === 'TN' && v.saleType === 'mortgage') throw Error('Tennessee agreements cover delinquent tax sale excess proceeds only (Tenn. Code Ann. 67-5-2702).');
    if (state === 'IN' && v.saleType === 'mortgage') throw Error('Indiana agreements cover tax sale surplus only (Ind. Code 6-1.1-24-7.5).');
    if (state === 'IN' && Number(v.feePct) > 10) throw Error('Indiana tax sale surplus: compensation cannot exceed 10% of the amount collected (Ind. Code 6-1.1-24-7.5).');
    if (state === 'AL' && v.saleType === 'mortgage') throw Error('Alabama agreements cover tax sale excess funds only (Ala. Code 40-10-28).');
    if (Number(v.feePct) > 100) throw Error('Fee % cannot exceed 100.');
    if (state === 'FL' && v.saleType === 'mortgage' && Number(v.feePct) > 12) throw Error('Florida mortgage foreclosure surplus assignments are limited to 12% total compensation (Fla. Stat. 45.033(3)(d)).');
  }
  if (typeof expansionStateUnlocked === 'function' && !expansionStateUnlocked(state)) throw Error(ddStates[state].name + ' state-routed contracts ' + EXPANSION_LOCK);
  if (ddDocs[kind].states && !ddDocs[kind].states.includes(state)) throw Error(ddDocs[kind].title + ' is only for ' + ddDocs[kind].states.map(x => ddStates[x].name).join(', ') + '.');
  const noPoa = (ddNoPoaCounties[state] || []).find(c => String(v.county || '').trim().toLowerCase().replace(/ county$/, '') === c.toLowerCase());
  if (kind === 'surplusPoa' && noPoa) throw Error(noPoa + ' County does not accept powers of attorney for excess funds. The owner must file the claim directly (or through a Georgia-licensed attorney).');
  if (kind === 'jv' && Number(v.splitPct) > 100) throw Error('Profit share cannot exceed 100%.');
  const brand = ddBrand();
  const b = {...brand, company:String(brand.company||'').trim()||'[Your legal name or business name]'};
  const title = ddDocTitle(kind, state, v);
  const contact = [b.company || b.name, b.address, b.phone, b.email].filter(Boolean).map(escapeHtml).join(' · ');
  const html = `<!doctype html><html><head><meta charset="utf-8"><title>${escapeHtml(title)}</title><style>body{font-family:Georgia,serif;max-width:780px;margin:24px auto;padding:0 18px;line-height:1.45;color:#111}h1{font-size:22px;text-align:center}h3{font-size:15px;margin:16px 0 4px}table{border-collapse:collapse;width:100%}td{border:1px solid #999;padding:5px}.draft{border:2px solid #b91c1c;color:#b91c1c;padding:8px;font-family:Arial,sans-serif;font-size:13px}.sig{display:flex;gap:30px;flex-wrap:wrap;margin-top:28px}.sig>div{flex:1;min-width:220px}.line{border-bottom:1px solid #000;height:34px}.hdr{text-align:center;font-family:Arial,sans-serif;font-size:12px}@media print{.noprint{display:none}}</style></head><body data-sqpr-claim-doc="${ddClaimDocKinds.has(kind)?'yes':'no'}">
    ${b.logo ? `<div style="text-align:center"><img src="${escapeHtml(b.logo)}" alt="" style="max-height:60px"></div>` : ''}<div class="hdr">${contact}</div>
    <p class="draft"><b>DRAFT TEMPLATE — NOT LEGAL ADVICE.</b> Generated ${new Date().toLocaleDateString()} for use in ${ddStates[state].name}. SQPR supplies the drafting tool only, not legal services or the parties to this transaction. Laws change and differ by county and claim type. Have a licensed ${ddStates[state].name} attorney review and approve this document before anyone signs it.</p>
    <h1>${escapeHtml(title)}</h1>${ddDocBody(kind, state, v, b)}
    ${ddClaimDocKinds.has(kind) ? ddNotarySection(v) : ''}
    <p class="noprint"><button onclick="print()">Print or save as PDF</button></p></body></html>`;
  const signer = String(v.client || v.seller || v.partner || v.buyer || '').trim();
  return {kind, title, html, signer, v};
}

async function ddSendForSignature() {
  if(!requireWorkspace())return;
  const status = document.getElementById('ddDocStatus');
  const out = document.getElementById('ddSignLink');
  try {
    if (!cloudSession) throw Error('Sign in under Settings to send documents for e-signature.');
    if (!String(ddBrand().company||'').trim()) throw Error('Enter your own legal name or business name under Settings → Branding first.');
    if (!document.getElementById('ddDocReviewConfirm')?.checked) throw Error('Confirm independent attorney review, verified party identity and authority before creating a signing link. You can still generate a draft.');
    const {kind, title, html, signer, v} = ddBuildDoc();
    await cloudRefresh();
    const [row] = await cloudRequest('/rest/v1/signature_requests?select=id', {method: 'POST', headers: {Prefer: 'return=representation'},
      body: JSON.stringify({title, document_html: html, signer_name: signer, document_kind:kind, jurisdiction:document.getElementById("ddDocState").value, sale_type:v.saleType||null, recovery_fee_pct:kind==="surplusAgreement"?Number(v.feePct):null, case_key: v.caseNo ? String(v.caseNo).trim().toUpperCase() : null, ron_url: ddRonUrl()})});
    const link = location.origin + '/sign.html?id=' + encodeURIComponent(row.id);
    const field = Object.assign(document.createElement('input'), {readOnly: true, value: link});
    field.setAttribute('aria-label', 'Signing link');
    const copy = Object.assign(document.createElement('button'), {type: 'button', className: 'btn ghost', textContent: 'Copy link'});
    copy.addEventListener('click', () => navigator.clipboard?.writeText(link).then(() => { copy.textContent = 'Copied'; }));
    const message = 'Please review and sign if you agree: ' + title + '. Verify the sender and keep this link private. ' + (ddClaimDocKinds.has(kind)?'If independently confirmed necessary for your claim, the page offers an ID/W-9 upload. Do not send these by ordinary email or text. ':'') + link;
    const email = Object.assign(document.createElement('a'), {href: 'mailto:?subject=' + encodeURIComponent(title) + '&body=' + encodeURIComponent(message), textContent: 'Email it'});
    const text = Object.assign(document.createElement('a'), {href: 'sms:?&body=' + encodeURIComponent(message), textContent: 'Text it'});
    const label = document.createElement('p');
    label.textContent = 'Signing link for ' + signer + ':';
    out.replaceChildren(label, field, copy, ' ', email, ' · ', text);
    status.textContent = title + ' signing link created for ' + signer + '. Verify the recipient before sharing; nothing has been sent.';
    ddResetDocReview();
    ddLoadSignatures();
  } catch (error) {
    status.textContent = error.message;
  }
}

async function ddLoadSignatures() {
  const list = document.getElementById('ddSignList');
  if (!list) return;
  if (!cloudSession) { list.textContent = 'Sign in under Settings to send and track e-signatures.'; return; }
  const request = Symbol();
  list.signRequest = request;
  try {
    await cloudRefresh();
    const rows = await cloudRequest('/rest/v1/signature_requests?select=id,title,signer_name,case_key,status,signed_at,created_at&status=neq.void&order=created_at.desc&limit=50');
    if (list.signRequest !== request) return;
    let advanced = false;
    for (const row of rows) {
      if (row.status !== 'signed' || !row.case_key) continue;
      surplus.forEach((record, index) => {
        if (record.caseNo.trim().toUpperCase() === row.case_key && CLAIM_STAGES.indexOf(record.claimStage || CLAIM_STAGES[0]) < CLAIM_STAGES.indexOf('Agreement signed')) {
          const tracked=typeof v7CaseEvent==='function'?v7CaseEvent(record,'Agreement signature confirmed','Signed agreement found by the existing signature-request lookup.'):record;
          surplus[index] = {...tracked, claimStage: 'Agreement signed'};
          advanced = true;
        }
      });
    }
    if (advanced) { save(); render(); }
    const uploads = await ddUploadsFor(rows.map(row => row.id));
    if (list.signRequest !== request) return;
    list.replaceChildren(...(rows.length ? rows.map(row => {
      const line = document.createElement('div');
      line.className = 'lead';
      line.textContent = row.title + ' · ' + row.signer_name + ' · ' + (row.status === 'signed' ? 'Signed ' + new Date(row.signed_at).toLocaleString() : 'Waiting for signature') + ' ';
      const button = Object.assign(document.createElement('button'), {type: 'button', className: 'btn ghost'});
      if (row.status === 'signed') {
        button.textContent = 'View signed copy';
        button.addEventListener('click', () => ddOpenSigned(row.id));
        const pdf = Object.assign(document.createElement('button'), {type: 'button', className: 'btn ghost', textContent: 'Download signed PDF'});
        pdf.addEventListener('click', () => ddDownloadSignedPdf(row.id, pdf));
        line.append(pdf, ' ');
      } else {
        button.textContent = 'Copy link';
        button.addEventListener('click', () => navigator.clipboard?.writeText(location.origin + '/sign.html?id=' + encodeURIComponent(row.id)).then(() => { button.textContent = 'Copied'; }));
      }
      line.append(button);
      for (const file of uploads.filter(u => u.request_id === row.id)) {
        const open = Object.assign(document.createElement('button'), {type: 'button', className: 'btn ghost', textContent: (file.kind === 'w9' ? 'W-9' : 'Photo ID') + ' ↗'});
        open.title = 'Uploaded ' + new Date(file.created_at).toLocaleString() + '. Opens a private link that expires in 5 minutes.';
        open.addEventListener('click', () => ddOpenUpload(file.path));
        line.append(' ', open);
      }
      return line;
    }) : [Object.assign(document.createElement('p'), {textContent: 'No documents sent for signature yet.'})]));
  } catch (error) {
    if (list.signRequest === request) list.textContent = 'E-signature requests are unavailable right now.';
  }
}

async function ddOpenSigned(id) {
  if(!requireWorkspace())return;
  await cloudRefresh();
  const [row] = await cloudRequest('/rest/v1/signature_requests?select=document_html,signature,signed_name,signed_at,signer_user_agent&id=eq.' + encodeURIComponent(id));
  if (!row || !/^data:image\/png;base64,[A-Za-z0-9+/=]+$/.test(row.signature || '')) return;
  const block = `<div style="margin-top:28px;border-top:1px solid #999;padding-top:12px"><p><b>Electronic signature record</b></p><img src="${row.signature}" alt="Signature" style="max-width:300px;height:auto">
    <p>${escapeHtml(row.signed_name)} · ${escapeHtml(new Date(row.signed_at).toLocaleString())}<br><span style="font-size:12px">Request ${escapeHtml(id)} · ${escapeHtml(row.signer_user_agent || '')}</span></p></div>`;
  const html = row.document_html.includes('</body>') ? row.document_html.replace('</body>', block + '</body>') : row.document_html + block;
  window.open(URL.createObjectURL(new Blob([html], {type: 'text/html'})), '_blank');
}

async function ddDownloadSignedPdf(id, button) {
  if(!requireWorkspace())return;
  const label = button.textContent;
  button.disabled = true;
  button.textContent = 'Creating PDF…';
  try {
    await cloudRefresh();
    const [row] = await cloudRequest('/rest/v1/signature_requests?select=id,title,status,document_html,signature,signed_name,signed_at,signer_user_agent&id=eq.' + encodeURIComponent(id));
    if (!row) throw Error('Signed record not found.');
    const {signedAgreementFile} = await import('./signed-pdf.mjs?v=53');
    const file = await signedAgreementFile(row, window.PDFLib);
    const a = Object.assign(document.createElement('a'), {href: URL.createObjectURL(file), download: file.name});
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
    button.textContent = 'Signed PDF downloaded';
  } catch (error) {
    button.textContent = label;
    alert(error.message);
  } finally {
    button.disabled = false;
  }
}

function ddGenerateDoc(event) {
  event.preventDefault();
  if(!requireWorkspace())return;
  const status = document.getElementById('ddDocStatus');
  try {
    const {title, html} = ddBuildDoc();
    const url = URL.createObjectURL(new Blob([html], {type: 'text/html'}));
    const win = window.open(url, '_blank');
    if (!win) {
      const a = document.createElement('a');
      a.href = url; a.download = title.replace(/[^A-Za-z0-9]+/g, '-') + '.html'; a.click();
    }
    status.textContent = title + ' generated. Review it with an attorney before use.';
    window.guideNotice?.('Draft generated. Review the document with a qualified professional before sharing. Nothing was sent.');
  } catch (error) {
    status.textContent = error.message;
  }
}

function dealDeskInit() {
  ddApplyBrand();
  ddBrandForm();
  ddDocFields();
}
dealDeskInit();

// ---- Saved-case autofill and Florida routing ----
function ddRonUrl() {
  const saved = localStorage.getItem('rdp_ron_url') || '';
  return /^https:\/\//.test(saved) ? saved : 'https://www.proof.com/';
}
function ddCaseState(record) {
  const m = String(record.c || '').match(/, ([A-Z]{2})$/);
  return m ? m[1] : 'FL';
}
function ddSaleType(record) {
  if (record.saleType) return record.saleType;
  const state = ddCaseState(record);
  if (state === 'OH') return 'mortgage';
  if (['TN', 'IN', 'AL'].includes(state)) return 'taxdeed';
  return record.rolledFrom || /(^|[\s-])CA([\s-]|$)/i.test(String(record.caseNo || '')) ? 'mortgage' : 'taxdeed';
}
function ddFillCasePicker() {
  const select = document.getElementById('ddCasePick');
  if (!select) return;
  const ron = document.getElementById('ddRonUrl');
  if (ron && !ron.value) ron.value = localStorage.getItem('rdp_ron_url') || '';
  const current = select.value;
  select.replaceChildren(new Option('Start blank', ''), ...surplus.map((r, i) => new Option(`${r.owner || 'Unknown owner'} · ${r.c} · ${r.caseNo} · ${fmt(Math.max(0, r.sale - r.debt))}`, String(i))));
  select.value = current;
}
function ddDocTitle(kind, state, v) {
  if (kind === 'surplusAgreement' && state === 'FL' && v.saleType === 'mortgage') return 'Assignment of Right to Surplus Funds — Mortgage Foreclosure (Fla. Stat. § 45.033)';
  if (kind === 'surplusAgreement' && state === 'OH') return 'Ohio Surplus Recovery Agreement — Judicial Foreclosure Excess Funds (Ohio Rev. Code § 2329.44)';
  if (kind === 'surplusAgreement' && state === 'IN') return 'Indiana Surplus Recovery Agreement — Tax Sale Surplus (Ind. Code § 6-1.1-24-7.5)';
  if (kind === 'surplusAgreement' && state === 'AL') return 'Alabama Surplus Recovery Agreement — Tax Sale Excess Funds (Ala. Code § 40-10-28)';
  if (kind === 'surplusAgreement' && state === 'TN') return 'Tennessee Surplus Recovery Agreement — Tax Sale Excess Proceeds (Tenn. Code Ann. § 67-5-2702)';
  return ddDocs[kind].title;
}
function ddApplyCaseFill(record, state, saleType) {
  const amount = Math.max(0, Number(record.sale) - Number(record.debt || 0));
  const parcel = record.parcelId || (/^[\d-]{8,}$/.test(String(record.a || '')) ? record.a : '');
  const owner = window.v7OwnerContact?.(record) || {};
  const fee = Math.min(claimFeePct(), state === 'FL' && saleType === 'mortgage' ? 12 : state === 'IN' ? 10 : 100);
  const values = {client: record.owner, caseNo: record.caseNo, parcelId: parcel, county: String(record.c || '').replace(/, [A-Z]{2}$/, ''), property: record.a, saleDate: /^\d{4}-\d{2}-\d{2}$/.test(record.auction || '') ? record.auction : '',
    salePrice: record.sale, surplus: amount, assessed: record.assessed ?? '', debt: record.debt ?? 0, feePct: fee, saleType,
    claimantAddress: record.mail || '', claimantPhone: record.phone || owner.phone || '', claimantEmail: record.email || record.emailPreference?.email || owner.email || ''};
  for (const [name, val] of Object.entries(values)) {
    const field = document.querySelector(`#ddDocFields [name="${name}"]`);
    if (field && val !== undefined && val !== null && val !== '') field.value = val;
  }
  // Per-subscriber case-type defaults (tiered FL tax deed, hard-capped foreclosure, out-of-state reminder).
  if (window.feeDefaultsApi) {
    const localDefaults = window.feeDefaultsApi.mergeRaw();
    import('./fee-rules.mjs?v=1').then(r => {
      const result = r.feeFor(r.caseTypeOf(state, saleType), amount, localDefaults);
      const field = document.querySelector('#ddDocFields [name="feePct"]');
      if (field && state !== 'IN') { field.value = result.pct; ddFeeCalcLine(); }
      const calc = document.getElementById('ddFeeCalcNote');
      if (calc) calc.textContent = result.note;
    }).catch(() => {});
  }
}

function ddUseCase(value) {
  const route = document.getElementById('ddRoute');
  const record = surplus[Number(value)];
  if (value === '' || !record) { route.textContent = ''; return; }
  const state = ddCaseState(record);
  const saleType = ddSaleType(record);
  const stateApproach = window.v7DealApproach?.(record);
  const isStateUnclaimed = state === 'FL' && (stateApproach?.id === 'state' || stateApproach?.badge === 'STATE CLAIM' || /escheated|state.claim/i.test(String(record.claim_status || '')));
  if (isStateUnclaimed) {
    document.getElementById('ddDocState').value = state;
    import('./fee-rules.mjs?v=1').then(r => { route.textContent = r.UNCLAIMED_GUIDANCE; }).catch(() => { route.textContent = 'Florida Chapter 717 unclaimed property: use the state DFS recovery forms, not a custom fee contract.'; });
    return;
  }
  document.getElementById('ddDocState').value = state;
  document.getElementById('ddDocType').value = state === 'FL' && saleType === 'taxdeed' ? 'flTaxDeedClaim' : 'surplusAgreement';
  ddDocFields();
  const county = String(record.c || '').replace(/, [A-Z]{2}$/, '');
  const amount = Math.max(0, Number(record.sale) - Number(record.debt || 0));
  const parcel = record.parcelId || (/^[\d-]{8,}$/.test(String(record.a || '')) ? record.a : '');
  const owner = window.v7OwnerContact?.(record) || {};
  ddApplyCaseFill(record, state, saleType);
  route.textContent = state === 'OH' ? 'Ohio sheriff-sale excess funds: Ohio Surplus Recovery Agreement (Ohio Rev. Code § 2329.44) selected. The claim is a motion for distribution of excess funds in the foreclosure case; check the official forms below.'
    : state === 'TN' ? 'Tennessee tax sale: Tennessee Surplus Recovery Agreement (Tenn. Code Ann. § 67-5-2702) selected. The claim is a Chancery Court motion filed after the order confirming the sale; check the official forms below.'
    : state === 'IN' ? 'Indiana tax sale surplus: Indiana Surplus Recovery Agreement (Ind. Code § 6-1.1-24-7.5) selected. Fee is capped at 10%, and the written disclosure shows the amount on deposit and the owner\'s share after the fee. Surplus is paid by the County Auditor only after a tax deed issues.'
    : state === 'AL' ? 'Alabama tax sale: Alabama Surplus Recovery Agreement (Ala. Code § 40-10-28) selected. Proof of redemption goes to the County Commission within three years after the sale; check the official forms below.'
    : state !== 'FL' ? `${ddStates[state]?.name || state} case: surplus recovery agreement selected. Check the county's official claim form below.`
    : saleType === 'mortgage' ? 'Florida mortgage foreclosure: Assignment of surplus under Fla. Stat. § 45.033 selected. Fee is capped at 12%, the statutory notice is printed in bold, and it must be filed with the court within 60 days after the certificate of disbursements.'
    : 'Florida tax deed: Owner Packet under Fla. Stat. § 197.582 selected (clerk cover sheet plus the statutory claim). The claim must reach the clerk within 120 days of the clerk\'s notice.';
}
function ddClerkCover(v, b) {
  const notice = /^\d{4}-\d{2}-\d{2}$/.test(v.noticeDate || '') ? new Date(v.noticeDate + 'T12:00:00') : null;
  const deadline = notice ? new Date(notice.getTime() + 120 * 86400000).toLocaleDateString('en-US', {year: 'numeric', month: 'long', day: 'numeric'}) : '____________ (120 days after the date on the clerk\'s notice)';
  return `<h2 style="text-align:center">Cover Sheet: Claim for Tax Deed Surplus Funds</h2>
    <table><tr><td>To</td><td>Clerk of the Circuit Court, ${escapeHtml(v.county)} County, Florida, Tax Deed Division</td></tr>
    <tr><td>Tax deed no.</td><td>${escapeHtml(v.caseNo)}</td></tr>${v.parcelId ? `<tr><td>Parcel ID</td><td>${escapeHtml(v.parcelId)}</td></tr>` : ''}
    <tr><td>Property</td><td>${escapeHtml(v.property)}</td></tr><tr><td>Sale date</td><td>${escapeHtml(v.saleDate)}</td></tr>
    <tr><td>Surplus claimed</td><td>${ddMoney(v.surplus)}</td></tr><tr><td>Claimant</td><td>${escapeHtml(v.client)} · ${escapeHtml(v.claimantAddress)} · ${escapeHtml(v.claimantPhone)} · ${escapeHtml(v.claimantEmail)}</td></tr>
    <tr><td>Clerk's notice date</td><td>${notice ? escapeHtml(v.noticeDate) : '____________'}</td></tr><tr><td><b>Filing deadline (Fla. Stat. 197.582(3))</b></td><td><b>${deadline}</b></td></tr></table>
    <h3>Enclosed</h3><p>☐ Notarized Claim to Receive Surplus Proceeds (attached)<br>☐ Copy of the clerk's Notice of Surplus Funds<br>☐ Copy of claimant's government-issued photo ID<br>☐ Proof of ownership or interest (recorded deed, or for heirs: death certificate, will or heirship documents, letters of administration)<br>☐ IRS Form W-9, if the clerk requests it<br>☐ Any other documents the clerk's instructions require</p>
    <p class="small">File by mail (the postmark is the filing date), by commercial delivery or in person (the delivery date is the filing date), or by fax or e-mail if the clerk allows it (Fla. Stat. 197.582(4)). Keep a copy and proof of delivery.</p>
    <p class="small">Prepared ${new Date().toLocaleDateString()}${b.company || b.name ? ' with the help of ' + escapeHtml(b.company || b.name) : ''}.</p>`;
}

// ---- Claimant uploads (photo ID, W-9) for e-signature requests ----
async function ddUploadsFor(ids) {
  if (!ids.length) return [];
  return cloudRequest('/rest/v1/signature_uploads?select=id,request_id,kind,path,created_at&order=created_at.desc&request_id=in.(' + ids.join(',') + ')').catch(() => []);
}
async function ddOpenUpload(path) {
  try {
    await cloudRefresh();
    const data = await cloudRequest('/storage/v1/object/sign/case-vault/' + path.split('/').map(encodeURIComponent).join('/'), {method: 'POST', body: JSON.stringify({expiresIn: 300})});
    window.open(CLOUD_URL + '/storage/v1' + data.signedURL, '_blank', 'noopener');
  } catch (error) { alert(error.message); }
}

// Inline fee guard complements, but does not replace, the database trigger.
function v7FeeWarning(){
 const form=document.getElementById('ddDocForm');if(!form)return;
 const kind=document.getElementById('ddDocType').value,state=document.getElementById('ddDocState').value;
 const fee=Number(form.elements.feePct?.value),sale=form.elements.saleType?.value;
 let warning=kind==='surplusAgreement'?(!ddAgreementStates.includes(state)?'Attorney review required: no verified recovery agreement rule is configured for this state.':state==='TN'&&sale==='mortgage'?'Tennessee agreements cover delinquent tax sale excess proceeds only.':['IN','AL'].includes(state)&&sale==='mortgage'?ddStates[state].name+' agreements cover tax sale surplus only.':state==='IN'&&fee>10?'Indiana tax sale surplus compensation cannot exceed 10% (Ind. Code 6-1.1-24-7.5).':state==='FL'&&sale==='mortgage'&&fee>12?'Florida mortgage-foreclosure assignment compensation cannot exceed 12%. Tax-deed claims use a different rule.':''):'';
 const locked=typeof expansionStateUnlocked==='function'&&!expansionStateUnlocked(state)?ddStates[state].name+' state-routed contracts '+EXPANSION_LOCK:'';
 if(locked)warning=locked;
 let output=document.getElementById('v7FeeWarning');if(!output){output=document.createElement('p');output.id='v7FeeWarning';output.className='small';output.setAttribute('role','status');form.append(output);}output.textContent=warning;
 const generate=form.querySelector('button[type="submit"]');if(generate)generate.disabled=Boolean(warning);
}
document.getElementById('ddDocForm')?.addEventListener('input',e=>{if(e.target.id!=='ddDocReviewConfirm')ddResetDocReview();});
document.getElementById('ddDocForm')?.addEventListener('change',e=>{if(e.target.id!=='ddDocReviewConfirm')ddResetDocReview();});
document.getElementById('ddBrandForm')?.addEventListener('input',ddResetDocReview);
document.getElementById('ddDocForm')?.addEventListener('input',v7FeeWarning);
document.getElementById('ddDocForm')?.addEventListener('change',v7FeeWarning);
