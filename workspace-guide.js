// Beginner guidance only. Existing workspace authorization, data and business actions remain authoritative.
(() => {
  const start = document.getElementById('view-start'), nav = document.createElement('div');
  nav.id = 'guideNavigation'; nav.className = 'guide-navigation';
  nav.innerHTML = '<button type="button" id="guideHome" class="btn ghost">⌂ Home</button><label for="guideSection" class="guide-select-label">Go to section<select id="guideSection" aria-label="Go to section"></select></label>';
  document.getElementById('subtabs').before(nav);
  const select = nav.querySelector('#guideSection');
  const POWER_TOOLS = new Set(['dashboard', 'kanban', 'states']);
  for (const [name, views] of NAV) {
    const group = document.createElement('optgroup'); group.label = name;
    for (const [id, label] of views) if (!POWER_TOOLS.has(id)) group.append(new Option("Go to "+label, id));
    if (group.children.length) select.append(group);
  }
  {
    const more = document.createElement('optgroup'); more.label = 'More tools (power users)';
    for (const [name, views] of NAV) for (const [id, label] of views) if (POWER_TOOLS.has(id)) more.append(new Option("Go to "+label, id));
    select.append(more);
  }
  function jump(view, selector) {
    if (!requireWorkspace() || go(view) === false) return;
    requestAnimationFrame(() => {
      if (!workspaceAuthorized() || tab !== view) return;
      const dest = selector && document.querySelector(selector);
      if (!dest) { window.scrollTo(0, 0); return; }
      const h = document.querySelector('body > header')?.getBoundingClientRect().height || 0;
      window.scrollTo(0, Math.max(0, dest.getBoundingClientRect().top + window.scrollY - h - 12));
    });
  }
  nav.querySelector('#guideHome').onclick = () => jump('start');
  select.onchange = () => jump(select.value);

  const panel = document.createElement('section'); panel.id = 'guideTasks'; panel.setAttribute('aria-label', 'Choose your task');
  panel.innerHTML = '<div class="guide-task-grid"><button type="button" data-guide-view="surplus" data-guide-target="#discoveryCounty"><strong>Find surplus funds</strong><span>County lists and claims</span></button><button type="button" data-guide-view="prop-search" data-guide-target="#psForm"><strong>Find property deals</strong><span>Search, map and equity</span></button><button type="button" data-guide-view="start" data-guide-target="#dailyConcierge"><strong>Today’s deal queue</strong><span>Review prepared opportunities</span></button><button type="button" data-guide-view="surplus" data-guide-target="#savedCasesHeading"><strong>My saved cases</strong><span>Continue a surplus claim</span></button><button type="button" data-guide-view="leads" data-guide-target="#view-leads"><strong>My saved leads</strong><span>Review property opportunities</span></button><button type="button" data-guide-view="contracts" data-guide-target="#ddDocForm"><strong>Documents &amp; signing</strong><span>Prepare or check an agreement</span></button></div><button type="button" class="btn ghost" id="guidePracticeOpen">Practice a workflow safely</button><p class="small guide-practice-caption">New here? Try sample steps without spending credits or contacting anyone.</p>';
  document.getElementById('startSteps').closest('details').before(panel);
  panel.querySelectorAll('[data-guide-view]').forEach(b => b.onclick = () => jump(b.dataset.guideView, b.dataset.guideTarget));

  // Short instructions clarify next actions without adding new service calls.
  const actions = {
    surplus: [['Jump to county list','surplus','#discoveryCounty'], ['Jump to saved cases','surplus','#savedCasesHeading']],
    'prop-search': [['Jump to property filters','prop-search','#psForm'], ['Jump to nearby search','prop-search','#guideDrivingAnchor'], ['Go to saved leads','leads','#view-leads']],
    'county-funds': [['Jump to county browser','county-funds','#countyFundsBrowse'], ['Jump to name search','county-funds','#countyFundsForm']],
    foreclosure: [['Jump to clerk sale list','foreclosure','#fcSalesCounty'], ['Go to surplus cases','surplus','#savedCasesHeading']],
    leads: [['Jump to saved lead filters','leads','#search'], ['Go to property search','prop-search','#psForm'], ['Go to deal rankings','review','#ddReviewList']],
    review: [['Jump to ranked list','review','#ddReviewList'], ['Home / saved work','start','#guideTasks']],
    contracts: [['Jump to document form','contracts','#ddDocForm'], ['Go to professional directory','partners','#view-partners']],
    outreach: [['Jump to campaign list','outreach','#orCampaigns'], ['Go to buyer list','investors','#view-investors']],
    settings: [['Manage subscription','settings','#billingBox'], ['Configure daily automation','settings','#conciergeSettings'], ['Jump to account & sync','settings','#settingsAccountMount']]
  };
  Object.assign(HELP, {
    surplus:'Choose a county → check the official clerk record → save the case. In My saved cases, verify eligibility and the remaining balance before paid lookups or contacting anyone. Open Deal Details for strategy and documents.',
    'prop-search':'Choose a state and county, enter search criteria, then Search properties. Review the official record and estimates; save a lead if it fits. Mortgage & equity uses paid lookups. Estimates are not appraisals.',
    leads:'Open Deal Details & Strategy on a saved lead to review evidence, numbers and next steps. Saving a lead does not contact the owner or submit an offer.',
    review:'Review the official record and deal numbers first. Approval records your decision; nothing should be shared until you verify the buyer, details and permission.',
    contracts:'Select a saved case or complete the form. Generate and review the draft with an attorney or title company before creating and explicitly sharing a signing link. A generated draft is not sent.',
    outreach:'Check recipient identity, permission, opt-outs and message content. Draft and approve before explicitly sending. A saved campaign is not a sent message.',
    settings:'Manage your plan, alerts and cloud sync here. A local save is not proof of cloud sync. If sync pauses, keep device data and export a backup before resolving any conflict.'
  });
  const jumps = document.createElement('div'); jumps.id = 'guideShortcuts'; jumps.className = 'guide-shortcuts';
  document.getElementById('viewHelp').after(jumps);
  function refreshGuide(view) {
    select.value = view;
    jumps.replaceChildren();
    for (const [label, dest, target] of actions[view] || []) {
      if (!document.querySelector(target)) continue;
      const b = document.createElement('button'); b.type = 'button'; b.textContent = label;
      b.onclick = () => jump(dest, target); jumps.append(b);
    }
    jumps.hidden = !jumps.childElementCount;
  }
  document.addEventListener('rdp:navigate', e => refreshGuide(e.detail.view));
  refreshGuide(tab);

  // Visible action feedback only when the caller has actually completed an operation.
  const notice = document.createElement('div'); notice.id = 'guideNotice'; notice.hidden = true;
  notice.innerHTML = '<div role="status" aria-live="polite" id="guideNoticeText"></div><button type="button" aria-label="Dismiss status">×</button>';
  document.getElementById('workspace').append(notice);
  let timer;
  const hideNotice = () => { clearTimeout(timer); notice.hidden = true; notice.querySelector('#guideNoticeText').textContent = ''; };
  notice.querySelector('button').onclick = hideNotice;
  window.guideNotice = (message) => {
    if (!workspaceAuthorized() || document.body.classList.contains('auth-locked')) return;
    clearTimeout(timer); notice.hidden = false; notice.querySelector('#guideNoticeText').textContent = String(message);
    timer = setTimeout(hideNotice, 11000);
  };

  // Training uses only synthetic text and in-memory progress; it never calls a business action.
  const dlg = document.createElement('dialog'); dlg.id = 'guidePracticeDialog'; dlg.setAttribute('aria-labelledby','guidePracticeTitle');
  document.body.append(dlg);
  const scenarios = {
    claim: {label:'Surplus claim', intro:'Sample only: a clerk report shows an illustrative $20,000 balance. There is no real claimant or case.', steps:[
      ['Check the official clerk record','Confirm the remaining funds, claimant eligibility, deadline and liens.'],
      ['Save the case (simulation)','In the live app, Add to my cases creates a research record, not a filed claim.'],
      ['Review claimant agreement','After verifying the claimant and permission, obtain professional review before signing.'],
      ['Prepare the claim packet','Verify supporting documents and use official filing instructions. Track actual filing and payment separately.']
    ]},
    property: {label:'Property deal / Driving for Dollars', intro:'Sample only: an imaginary property has an estimated value of $200,000. No property is being searched.', steps:[
      ['Find and inspect the property','Search by county/city or use Driving for Dollars when safely stopped. Allow GPS only if you choose.'],
      ['Check the official record','Compare the parcel, owner and source. Market value and equity are estimates; paid lookups are optional.'],
      ['Save and calculate (simulation)','Save as lead, review comparable properties and use Deal Calculator before setting a maximum offer.'],
      ['Review before outreach','Confirm facts, identity, permission and terms; use the buyer and outreach tools only when ready.']
    ]},
    documents: {label:'Documents and signing', intro:'Sample only: an imaginary agreement is ready for preparation. No legal document or signing link will be created.', steps:[
      ['Choose the saved case','Choose the correct case and document type. Verify the prefilled details.'],
      ['Generate a draft (simulation)','Review all fields and terms. A draft is not a signed agreement and has not been sent.'],
      ['Confirm professional review','Wait for returned professional approval and verify identity and contact permission.'],
      ['Prepare signing handoff (simulation)','Share a signing link explicitly in the real workspace; track signed status and download the final record.']
    ]}
  };
  function openPractice() {
    if (!requireWorkspace()) return;
    if (dlg.open) dlg.close();
    dlg.innerHTML = '<div class="guide-dialog-head"><h2 id="guidePracticeTitle">Practice center</h2><button type="button" class="btn ghost" id="guidePracticeClose">Close</button></div><p class="guide-training"><strong>Training only.</strong> Nothing is sent, saved or charged.</p><label for="guideScenario">Choose what to practice</label><select id="guideScenario"></select><p id="guideScenarioIntro" class="small"></p><p id="guideScenarioProgress" role="status" aria-live="polite"></p><div id="guideScenarioStep"></div><button type="button" id="guidePracticeNext" class="btn"></button><button type="button" id="guidePracticeReset" class="btn ghost">Start again</button><button type="button" id="guideConciergePractice" class="btn ghost">Practice Concierge review &amp; approval</button>';
    const el = id => dlg.querySelector('#'+id), picker = el('guideScenario');
    for (const [value, s] of Object.entries(scenarios)) picker.append(new Option(s.label, value));
    let stage = 0;
    function draw() {
      const s = scenarios[picker.value], done = stage >= s.steps.length;
      el('guideScenarioIntro').textContent = s.intro;
      el('guideScenarioProgress').textContent = done ? 'Practice complete — no record saved, messages sent, or credits used.' : 'Step '+(stage+1)+' of '+s.steps.length;
      el('guideScenarioStep').replaceChildren();
      const h = document.createElement('h3'), p = document.createElement('p');
      h.textContent = done ? 'You know the sequence!' : s.steps[stage][0];
      p.textContent = done ? 'Close practice and choose the matching workflow on Home when you are ready.' : s.steps[stage][1];
      el('guideScenarioStep').append(h,p);
      el('guidePracticeNext').textContent = done ? 'Completed' : 'Simulate this step';
      el('guidePracticeNext').disabled = done;
    }
    picker.onchange = () => {stage = 0; draw();};
    el('guidePracticeNext').onclick = () => {if (stage < scenarios[picker.value].steps.length) {stage++;draw();}};
    el('guidePracticeReset').onclick = () => {stage=0;draw();};
    el('guidePracticeClose').onclick = () => dlg.close();
    el('guideConciergePractice').onclick = () => {
      dlg.close();
      if (requireWorkspace()) document.getElementById('conciergePractice')?.click();
    };
    draw();dlg.showModal();
  }
  document.getElementById('guidePracticeOpen').onclick = openPractice;
  new MutationObserver(() => {
    if (document.body.classList.contains('auth-locked')) {hideNotice();if(dlg.open)dlg.close();dlg.replaceChildren();}
  }).observe(document.body,{attributes:true,attributeFilter:['class']});
})();
