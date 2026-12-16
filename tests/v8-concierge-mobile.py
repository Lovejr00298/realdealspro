"""Explicit mock-only, no live provider, Stripe, mail or signature traffic."""
import functools,http.server,os,threading
from pathlib import Path
import tempfile
from datetime import datetime, timezone
from zoneinfo import ZoneInfo
from playwright.sync_api import sync_playwright,expect
from mock_auth import mock_auth,wait_workspace
root=Path(__file__).resolve().parents[1]
server=http.server.ThreadingHTTPServer(('127.0.0.1',0),functools.partial(http.server.SimpleHTTPRequestHandler,directory=str(root)))
threading.Thread(target=server.serve_forever,daemon=True).start();base=f'http://127.0.0.1:{server.server_port}'
uid='00000000-0000-0000-0000-000000000001'
with sync_playwright() as p:
 browser=p.chromium.launch(executable_path=os.environ.get('CHROMIUM_PATH'),args=['--no-sandbox'])
 for width in (320,390,414):
  page=browser.new_page(viewport={'width':width,'height':850},service_workers='block')
  mock_auth(page); errors=[];page.on('pageerror',lambda e:errors.append(str(e)))
  settings={};rows=[];events=[]
  today=datetime.now(ZoneInfo('America/New_York')).date().isoformat()
  scan=datetime.now(timezone.utc).isoformat()
  feed={'fetchedAt':scan,'counties':{'Polk':{'status':'ok','records':[{'taxDeedId':'MOCK-VALUE-1','reportedBalance':15000,'parcelId':'123','source':'https://example.invalid'},{'taxDeedId':'MOCK-VALUE-1','reportedBalance':15000,'parcelId':'123','source':'https://example.invalid'},{'taxDeedId':'MOCK-CLAIMED','reportedBalance':30000,'claim_status':'already_claimed_or_active','source':'https://example.invalid'}]},'Stale County':{'status':'ok','stale':True,'records':[{'taxDeedId':'MOCK-STALE','reportedBalance':100000,'source':'https://example.invalid'}]}},'foreclosureSales':{}}
  feed['counties']['Manatee']={'status':'error'}
  def settings_api(route):
   if route.request.method=='POST': settings.update(route.request.post_data_json);route.fulfill(json={})
   else:route.fulfill(json=[settings] if settings else [])
  def queue_api(route):route.fulfill(json=[q for q in rows if q['stage']!='archived'])
  def run_api(route):
   data=route.request.post_data_json;action=data['action'];events.append(action)
   if action=='run':
    if not rows:
     for i in range(3):
      for kind in ('surplus','distressed'):
       r={'a':f'QA {kind} {i}','c':'Polk','owner':'Synthetic Owner','caseNo':f'QA-{i}','sale':20000,'debt':0,'saleType':'mortgage','claimStage':'Researching','source':'https://example.invalid'}
       packet={'row':r,'title':'Attorney review draft','kind':kind,'net':{'gross':20000,'net':20000,'liens':{'total':0,'items':[]}},'approach':{'badge':'Fee recovery','title':'Fee recovery'},'worksheet':{'arv':200000,'repairs':20000,'fee':10000,'maxOffer':110000,'basis':'Estimate'},'score':85,'disclosure':'Fla. Stat. § 45.033 / § 197.582','enrichment':'Synthetic provider result','contacts':{'names':['Synthetic Owner'],'people':[{'name':'Synthetic Relative','relation':'relative'}]},'outreach':[{'day':x,'text':'Mock only'} for x in (1,3,7)]}
       if i==0:packet['verifiedProperty']={'street':'123 MOCK ST','source':'https://example.invalid'}
       key=f'S|POLK|QA-{i}' if kind=='surplus' else f'P|QA DISTRESSED {i}'
       rows.append({'id':kind+str(i),'user_id':uid,'kind':kind,'deal_key':key,'day':today,'stage':'draft','packet':packet})
    route.fulfill(json={'added':6})
   else:
    q=next(q for q in rows if q['id']==data['id']);q['stage']={'review':'review_requested','approve':'approved','archive':'archived'}[action];route.fulfill(json={'stage':q['stage']})
  page.route('**/rest/v1/concierge_settings?*',settings_api);page.route('**/rest/v1/concierge_queue?*',queue_api);page.route('**/functions/v1/daily-concierge',run_api)
  page.route('**/county-discovery.json',lambda r:r.fulfill(json=feed))
  page.goto(base);wait_workspace(page);expect(page.locator('#startTop')).to_be_visible()
  expect(page.locator('#valueReport')).to_be_visible()
  expect(page.locator('#valueCountyLists')).to_have_text('1')
  expect(page.locator('#valueCountyRecords')).to_have_text('1')
  expect(page.locator('#valueDrafts')).to_have_text('0')
  expect(page.locator('#valuePaid')).to_have_text('0')
  expect(page.locator('#valueAutomationStatus')).to_contain_text('off')
  # Paid status is a user-recorded count, not an inferred payout from reported sale/debt.
  page.evaluate("surplus.push({c:'Mock County',caseNo:'MOCK-VALUE-PAID',claimStage:'Paid',sale:99999,debt:0},{c:'Mock County',caseNo:'MOCK-VALUE-PRACTICE',claimStage:'Paid',test:true});rdpValueRefresh()")
  expect(page.locator('#valuePaid')).to_have_text('1')
  page.evaluate("surplus.splice(-2);rdpValueRefresh()")
  expect(page.locator('#valuePaid')).to_have_text('0')
  # First-time navigation and safe guided practice must work across all phone widths.
  expect(page.locator('#guideTasks button[data-guide-view]')).to_have_count(6)
  expect(page.locator('#guideSection')).to_have_value('start')
  page.locator('#guideTasks button[data-guide-target="#discoveryCounty"]').click()
  expect(page.locator('#view-surplus')).to_be_visible()
  expect(page.locator('#guideSection')).to_have_value('surplus')
  expect(page.locator('#guideShortcuts')).to_contain_text('Jump to saved cases')
  # A county source's status must match its actual availability and retain manual fallback.
  select=page.locator('#discoveryCounty')
  select.select_option('Polk')
  expect(page.locator('#discoveryResults')).to_contain_text('Automatic import · last scan successful')
  expect(select.locator('optgroup[data-auto] option[value="Polk"]')).to_have_count(1)
  select.select_option('Stale County')
  expect(page.locator('#discoveryResults')).to_contain_text('Historical research only')
  expect(page.get_by_role('button', name='Await current report')).to_be_disabled()
  expect(page.locator('#discoveryResults').get_by_role('button',name='Find owner')).to_be_disabled()
  expect(select.locator('optgroup[data-retry] option[value="Stale County"]')).to_have_count(1)
  select.select_option('Manatee')
  expect(page.locator('#discoveryResults')).to_contain_text('Temporary source outage')
  expect(page.locator('#discoveryResults a').first).to_have_attribute('href','https://www.manateeclerk.com/departments/tax-deeds/list-of-unclaimed-funds/')
  select.select_option('Brevard')
  expect(page.locator('#discoveryResults')).to_contain_text('Manual source')
  expect(page.locator('#discoveryResults a').first).to_have_attribute('href','https://www.brevardclerk.us/services/clerk-services/unclaimed-funds/')
  page.locator('#discoveryResults button').click()
  expect(page.locator('#sourceCounty')).to_have_value('Brevard')
  expect(page.locator('#sourceRows')).to_be_visible()
  select.select_option('Los Angeles, CA')
  expect(page.locator('#discoveryResults')).to_contain_text('Search official records for Los Angeles, California')
  page.evaluate("markAutomaticCounties(countyDiscovery)")
  expect(select.locator('option[value="Polk"]')).to_have_count(1)
  expect(select).to_have_value('Los Angeles, CA')

  page.locator('#guideHome').click();expect(page.locator('#view-start')).to_be_visible()
  page.locator('#guideTasks button[data-guide-view="prop-search"]').click()
  expect(page.locator('#psForm')).to_be_visible();expect(page.locator('#guideShortcuts')).to_contain_text('Jump to nearby search')
  page.locator('#guideSection').select_option('contracts');expect(page.locator('#ddDocForm')).to_be_visible()
  expect(page.locator('#ddDocReviewConfirm')).to_be_visible()
  expect(page.locator('#view-contracts')).to_contain_text('licensed attorney')
  page.locator('#guideSection').select_option('partners');expect(page.locator('#view-partners')).to_contain_text('SQPR does not provide or appoint')
  page.locator('#guideSection').select_option('investors');expect(page.locator('#view-investors')).to_contain_text('SQPR does not provide buyers')
  assert page.evaluate('document.documentElement.scrollWidth<=innerWidth')
  page.locator('#guideHome').click();expect(page.locator('#view-start')).to_be_visible()
  before_practice=page.evaluate('JSON.stringify({surplus,leads,investors})')
  page.locator('#guidePracticeOpen').click();practice_center=page.locator('#guidePracticeDialog');expect(practice_center).to_be_visible()
  for scenario in ('claim','property','documents'):
   practice_center.locator('#guideScenario').select_option(scenario)
   expect(practice_center.locator('#guideScenarioProgress')).to_have_text('Step 1 of 4')
   for step in range(4):practice_center.locator('#guidePracticeNext').click()
   expect(practice_center.locator('#guideScenarioProgress')).to_contain_text('Practice complete')
   expect(practice_center.locator('#guidePracticeNext')).to_be_disabled()
  practice_center.locator('#guidePracticeReset').click();expect(practice_center.locator('#guideScenarioProgress')).to_have_text('Step 1 of 4')
  practice_center.locator('#guidePracticeClose').click();expect(practice_center).not_to_be_visible()
  assert page.evaluate('JSON.stringify({surplus,leads,investors})')==before_practice and not events
  assert page.evaluate('document.documentElement.scrollWidth<=innerWidth')
  page.locator('#conciergeConfigure').click();expect(page.locator('#conciergeForm [name=surplus_on]')).not_to_be_checked()
  page.locator('#conciergeForm [name=surplus_on]').check();page.locator('#conciergeForm [name=distressed_on]').check();page.get_by_role('button',name='Save automation settings').click()
  expect(page.locator('#conciergeSetStatus')).to_contain_text('Saved');assert settings['minimum_net']==10000 and settings['minimum_score']==70
  page.evaluate("go('start')");page.locator('#conciergeRun').click();expect(page.locator('.concierge-card')).to_have_count(6)
  expect(page.locator('#startTop')).to_be_visible()
  expect(page.locator('#valueDrafts')).to_have_text('6')
  expect(page.locator('#valueToday')).to_have_text('6')
  expect(page.locator('#valueAddresses')).to_have_text('2')
  expect(page.locator('#valueEstimate')).to_contain_text('60,000')
  expect(page.locator('#valueEstimateNote')).to_contain_text('Not money recovered or revenue')
  expect(page.locator('#valueAutomationStatus')).to_contain_text('enabled')
  old_events=list(events)
  page.locator('#valueRefreshBtn').click();expect(page.locator('#valueExportStatus')).to_contain_text('Refresh finished')
  expect(page.locator('#valueDrafts')).to_have_text('6')
  assert old_events==events
  with page.expect_download() as value_pdf:
   page.locator('#valueDownload').click()
  assert value_pdf.value.suggested_filename=='SQPR-automatic-value-report.pdf'
  assert Path(value_pdf.value.path()).read_bytes().startswith(b'%PDF-')
  assert old_events==events
  assert page.evaluate('document.documentElement.scrollWidth<=innerWidth')
  first=page.locator('.concierge-card').first
  with page.expect_download() as pending_pdf:
   first.get_by_role('button',name='Download draft packet (PDF)').click()
  pdf=pending_pdf.value
  assert pdf.suggested_filename=='SQPR-concierge-draft.pdf'
  with tempfile.TemporaryDirectory() as tmp:
   target=Path(tmp)/'draft.pdf';pdf.save_as(target);assert target.read_bytes().startswith(b'%PDF-')
  # Explicit flag, not merely an unchanged starter-data key.
  rows[-1]['packet']['row']['test']=True
  page.reload();wait_workspace(page);expect(page.locator('.concierge-card')).to_have_count(6)
  practice=page.locator('.concierge-card').last;expect(practice).to_contain_text('PRACTICE RECORD')
  expect(page.locator('#valueDrafts')).to_have_text('5')
  expect(page.locator('#valueToday')).to_have_text('5')
  for label in ['1. Send Draft Packet to Attorney / Title for Review','2. Confirm Review & Prepare Client / Seller Agreement']:
   expect(practice.get_by_role('button',name=label)).to_be_disabled()
  # The screenshot case: grey disabled actions explain why, while practice detail opens safely.
  expect(practice).to_contain_text('Steps 1 and 2 are disabled')
  disabled_color=practice.get_by_role('button',name='1. Send Draft Packet to Attorney / Title for Review').evaluate("(el)=>getComputedStyle(el).backgroundColor")
  assert disabled_color=='rgb(226, 232, 240)',disabled_color
  before=list(events);saved=page.evaluate('({surplus:surplus.length,leads:leads.length})')
  practice.get_by_role('button',name='Open Deal Details & Strategy →').click()
  dialog=page.locator('#conciergePracticeDialog');expect(dialog).to_be_visible()
  expect(dialog).to_contain_text('Training only');expect(dialog.locator('#conciergePracticePacket')).to_contain_text('PRACTICE RECORD')
  expect(dialog.locator('#conciergePracticeStep2')).to_be_disabled()
  dialog.locator('#conciergePracticeStep1').click();expect(dialog.locator('#conciergePracticeProgress')).to_contain_text('Step 1 passed');expect(dialog.locator('#conciergePracticeStep2')).to_be_enabled()
  dialog.locator('#conciergePracticeStep2').click();expect(dialog.locator('#conciergePracticeProgress')).to_contain_text('Practice passed')
  dialog.locator('#conciergePracticeReset').click();expect(dialog.locator('#conciergePracticeStep2')).to_be_disabled()
  dialog.locator('#conciergePracticeClose').click();expect(dialog).not_to_be_visible()
  expect(practice.get_by_role('button',name='Open Deal Details & Strategy →')).to_be_enabled()
  page.locator('#conciergePractice').click();expect(dialog).to_be_visible();expect(dialog).to_contain_text('Synthetic training example')
  dialog.locator('#conciergePracticeClose').click()
  assert events==before and page.evaluate('({surplus:surplus.length,leads:leads.length})')==saved
  first=page.locator('.concierge-card').first;step2=first.get_by_role('button',name='2. Confirm Review & Prepare Client / Seller Agreement');expect(step2).to_be_disabled()
  first.get_by_role('button',name='Open Deal Details & Strategy →').click();drawer=page.locator('#v7Drawer');expect(drawer).to_be_visible();expect(drawer.get_by_role('button',name='Generate / e-sign')).to_be_disabled();expect(drawer.get_by_role('button',name='2. Confirm Review & Prepare Client / Seller Agreement')).to_be_disabled()
  page.keyboard.press('Escape')
  expect(first.get_by_role('button',name='Open Deal Details & Strategy →')).to_be_enabled()
  first.get_by_role('button',name='Open Deal Details & Strategy →').click();expect(drawer).to_be_visible();page.keyboard.press('Escape')
  # Explicit local stage feedback describes a record update, not outreach or filing.
  page.evaluate("setClaimStage(surplus.findIndex(r=>r.caseNo==='QA-0'),'Owner contacted')")
  expect(page.locator('#guideNotice')).to_be_visible()
  expect(page.locator('#guideNoticeText')).to_contain_text('does not file a claim or send a message')
  page.locator('#guideNotice button').click();expect(page.locator('#guideNotice')).not_to_be_visible()
  page.evaluate("setClaimStage(surplus.findIndex(r=>r.caseNo==='QA-0'),'Researching')")
  page.locator('#guideNotice button').click()
  # Composer handoff is intercepted by the browser (no actual send); confirm prompts are mock-only.
  page.once('dialog',lambda d:d.accept('reviewer@example.invalid'));first.get_by_role('button',name='1. Send Draft Packet to Attorney / Title for Review').click();expect(step2).to_be_enabled()
  page.once('dialog',lambda d:d.accept());step2.click();expect(page.locator('#view-contracts')).to_be_visible();expect(page.locator('#ddDocType')).to_have_value('surplusAgreement')
  assert events[:3]==['run','review','approve'],events
  page.evaluate("go('start')");first=page.locator('.concierge-card').first;page.once('dialog',lambda d:d.accept());first.get_by_role('button',name='Archive queue card').click();expect(page.locator('.concierge-card')).to_have_count(5)
  page.evaluate("v7OpenDeal('surplus',surplus.findIndex(r=>r.caseNo==='QA-0'))");page.once('dialog',lambda d:d.accept());page.locator('#v7Drawer').get_by_role('button',name='Remove case').click();assert page.evaluate("!surplus.some(r=>r.caseNo==='QA-0')")
  assert page.evaluate('document.documentElement.scrollWidth<=innerWidth');assert not errors,errors
  page.close();print(f'PASS: {width}px guided home, three practice scenarios, local status, settings, 6 drafts, digest, safe practice simulation, repeatable details, actual mock review/approval, PDF, archive and mock removal')
 browser.close()
