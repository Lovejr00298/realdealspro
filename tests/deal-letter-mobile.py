"""Deal Details tiers in normal flow + Send letter preview/confirm/log through a mocked Lob route (no real Lob calls)."""
import functools, http.server, json, os, threading
from pathlib import Path
from playwright.sync_api import sync_playwright, expect
from mock_auth import mock_auth, wait_workspace

root = Path(__file__).resolve().parents[1]
shots = Path(os.environ.get('SHOTS', '/tmp/fl-shots')); shots.mkdir(parents=True, exist_ok=True)
server = http.server.ThreadingHTTPServer(('127.0.0.1', 0), functools.partial(http.server.SimpleHTTPRequestHandler, directory=str(root)))
threading.Thread(target=server.serve_forever, daemon=True).start()
base = f'http://127.0.0.1:{server.server_port}'
BRAND = {'company': 'SQPR Field Solutions', 'agent': 'E. Love', 'phone': '(813) 555-0100', 'email': 'team@example.com', 'address': '1 Main St, Tampa, FL 33602'}
SEED = """b=>{localStorage.setItem('rdp_brand_v1',JSON.stringify(b));surplus.push({a:'204 Young St',c:'Polk',caseNo:'2025-0712',owner:'LEONA M PRATT',sale:90000,debt:10000,claimStage:'Owner contacted',mail:'111-A Young St, Bartow, FL 33830',skip_traced:true,contactDetails:{phones:[{number:'8135550101',type:'Mobile',dnc:true},{number:'8635550188',type:'Land Line',dnc:false},{number:'8635550199',type:'Wireless',dnc:false}],emails:['leona.pratt@example.com'],names:['LEONA M PRATT'],people:[],at:'2026-12-20T15:00:00Z'}});
surplus.push({a:'7 Elm Rd',c:'Polk',caseNo:'2025-0555',owner:'OTTO V LAND',sale:30000,debt:1000,skip_traced:true,contactDetails:{phones:[{number:'8135550111',type:'Mobile',dnc:true},{number:'8635550122',type:'Land Line',dnc:false}],emails:[],names:[],people:[],at:'2026-12-20T15:00:00Z'}});
surplus.push({a:'9 Pine Ave',c:'Polk',caseNo:'2025-0999',owner:'ROSA K LIND',sale:40000,debt:5000,mail:'9 Pine Ave, Bartow, FL 33830'});save();}"""
PRIMARY = ['Owner unlocked — view contacts', 'Generate / e-sign', 'Send letter']
OUTREACH = ['Call', 'SMS', 'Approve / share']
TOOLS = ['Compile claim packet', 'Recorded liens & recovery', 'Scan screenshot / PDF', 'Claimant updates', 'Inspection request', 'Professional directory', 'Case history']

with sync_playwright() as p:
    browser = p.chromium.launch(executable_path=os.environ.get('CHROMIUM_PATH'), args=['--no-sandbox'])
    for width in (320, 375, 1280):
        context = browser.new_context(viewport={'width': width, 'height': 760}, service_workers='block')
        page = context.new_page()
        page.clock.set_fixed_time('2026-12-22T15:00:00Z')
        mock_auth(page)
        errors = []; page.on('pageerror', lambda e: errors.append(str(e)))
        sends = []; fail = {'on': False}
        def letter_api(route):
            body = route.request.post_data_json
            if body['action'] == 'status':
                return route.fulfill(json={'configured': True, 'mode': 'test', 'allowed': True, 'fromConfigured': False})
            sends.append(body)
            if fail['on']:
                return route.fulfill(status=502, json={'error': 'Lob rejected the letter: address undeliverable. Nothing was retried.'})
            route.fulfill(json={'id': 'ltr_test123', 'expectedDeliveryDate': '2026-12-29', 'status': 'Created', 'trackingNumber': None, 'url': 'https://lob-assets.example/ltr_test123.pdf', 'mode': 'test', 'mailClass': body['mailClass'], 'cost': 8.016 if body['mailClass'] == 'certified' else 1.066})
        page.route('**/functions/v1/send-letter', letter_api)
        page.goto(base); wait_workspace(page)
        page.evaluate(SEED, BRAND)
        page.evaluate("v7OpenDeal('surplus',surplus.findIndex(r=>r.caseNo==='2025-0712'))")
        drawer = page.locator('#v7Drawer')
        actions = drawer.locator('.v7-drawer-body .v7-drawer-actions')
        expect(actions).to_have_count(1)
        assert page.evaluate("getComputedStyle(document.querySelector('#v7Drawer .v7-drawer-actions')).position") == 'static'
        tier = lambda name: drawer.locator('.v7-tier-' + name + ' > button').evaluate_all('b=>b.map(x=>x.getAttribute("aria-label")||x.textContent.trim()).sort((a,b)=>0)')
        order = lambda name: drawer.locator('.v7-tier-' + name + ' > button').evaluate_all('b=>[...b].sort((x,y)=>(+x.style.order)-(+y.style.order)).map(x=>x.getAttribute("aria-label")||x.textContent.trim())')
        assert order('primary') == PRIMARY, order('primary')
        assert order('outreach') == OUTREACH, order('outreach')
        assert order('tools') == TOOLS, order('tools')
        assert order('remove') == ['Remove case']
        assert drawer.locator('.v7-tier-outreach [data-icon]').count() == 3
        # Unlocked contacts: first non-DNC number for Call, non-DNC mobile for SMS, never the DNC mobile
        expect(drawer.locator('.v7-drawer-body')).to_contain_text('(863) 555-0188')
        expect(drawer.locator('.v7-nondnc')).to_have_text('Non-DNC')
        expect(drawer.locator('.v7-drawer-body')).to_contain_text('leona.pratt@example.com')
        expect(drawer.locator('.v7-drawer-body')).not_to_contain_text('No phone supplied')
        expect(drawer.locator('.v7-drawer-body')).not_to_contain_text('555-0101')
        call, sms = drawer.get_by_role('button', name='Call', exact=True), drawer.get_by_role('button', name='SMS', exact=True)
        assert call.get_attribute('data-phone') == '(863) 555-0188' and call.is_enabled()
        assert sms.get_attribute('data-phone') == '(863) 555-0199'
        heights = drawer.locator('.v7-tier-outreach > button').evaluate_all('b=>b.map(x=>[x.getBoundingClientRect().height,x.scrollWidth<=x.clientWidth])')
        assert len({round(h) for h, _ in heights}) == 1 and all(fit for _, fit in heights), heights
        approach = drawer.locator('.v7-approach').first.bounding_box()
        top = actions.bounding_box()
        assert approach['y'] + approach['height'] <= top['y'], (approach, top)
        a, b = drawer.get_by_role('button', name='Compile claim packet', exact=True).bounding_box(), drawer.get_by_role('button', name='Recorded liens & recovery', exact=True).bounding_box()
        assert abs(a['y'] - b['y']) < 2 and b['x'] > a['x'] + a['width'] - 1, (a, b)
        assert page.evaluate("getComputedStyle(document.querySelector('#v7Drawer .v7-tier-tools button[data-sub]'),'::after').content").startswith('"')
        bg = page.evaluate("getComputedStyle([...document.querySelectorAll('#v7Drawer .v7-tier-primary button')].find(b=>b.textContent==='Send letter')).backgroundColor")
        assert bg == 'rgb(4, 120, 87)', bg
        remove = drawer.get_by_role('button', name='Remove case', exact=True)
        tools_box = drawer.locator('.v7-tier-tools').bounding_box()
        remove.scroll_into_view_if_needed()
        rb = remove.bounding_box(); tb = drawer.locator('.v7-tier-tools').bounding_box()
        assert rb['y'] >= tb['y'] + tb['height'] and rb['y'] + rb['height'] <= 760 - 20, (rb, tb)
        page.screenshot(path=str(shots / f'{width}-letter-1-tiers.png'))
        drawer.locator('.v7-drawer-body').evaluate('e=>e.scrollTop=0'); page.screenshot(path=str(shots / f'{width}-letter-0-top.png'))

        # Send letter: prefilled from the unlocked owner, property street/case omitted until verified
        drawer.get_by_role('button', name='Generate / e-sign', exact=True).click()
        expect(page.locator('#ddDocFields [name=claimantPhone]')).to_have_value('(863) 555-0188')
        expect(page.locator('#ddDocFields [name=claimantEmail]')).to_have_value('leona.pratt@example.com')
        page.evaluate("v7OpenDeal('surplus',surplus.findIndex(r=>r.caseNo==='2025-0555'))")
        sms = drawer.get_by_role('button', name='SMS', exact=True)
        expect(sms).to_be_disabled(); expect(sms).to_have_attribute('title', 'Landline only')
        assert drawer.get_by_role('button', name='Call', exact=True).get_attribute('data-phone') == '(863) 555-0122'
        page.screenshot(path=str(shots / f'{width}-contacts-landline.png'))
        page.evaluate("v7OpenDeal('surplus',surplus.findIndex(r=>r.caseNo==='2025-0712'))")
        drawer.get_by_role('button', name='Send letter', exact=True).click()
        dlg = page.locator('#v7SendLetter')
        expect(dlg).to_be_visible()
        expect(dlg.locator('#letterMode')).to_contain_text('Lob Test key')
        expect(dlg.locator('#letterName')).to_have_value('LEONA M PRATT')
        expect(dlg.locator('#letterAddress')).to_have_value('111-A Young St, Bartow, FL 33830')
        letter = dlg.locator('#letterBody').input_value()
        assert '204 Young St' not in letter and '2025-0712' not in letter and letter.startswith('Dear LEONA M PRATT,'), letter
        dlg.locator('#letterVerified').check()
        assert 'Property: 204 Young St · Case 2025-0712' in dlg.locator('#letterBody').input_value()
        dlg.locator('#letterVerified').uncheck()
        dlg.locator('#letterName').fill('Leona M. Pratt')
        dlg.get_by_label('Certified Mail').check()
        page.screenshot(path=str(shots / f'{width}-letter-2-form.png'))
        dlg.get_by_role('button', name='Review letter & cost').click()
        expect(dlg.locator('#letterCost')).to_have_text('$8.016')
        expect(dlg.locator('#letterTo')).to_have_text('Leona M. Pratt · 111-A Young St, Bartow, FL 33830')
        expect(dlg.locator('#letterPreview')).to_contain_text('Dear Leona M. Pratt,')
        assert sends == [], 'Lob must not be called before confirmation'
        page.screenshot(path=str(shots / f'{width}-letter-3-preview.png'))
        dlg.get_by_role('button', name='Back to edit').click()
        dlg.get_by_label('First-Class B&W').check()
        dlg.get_by_role('button', name='Review letter & cost').click()
        expect(dlg.locator('#letterCost')).to_have_text('$1.066')
        dlg.get_by_role('button', name='Send letter now · $1.066').click()
        expect(dlg.locator('#letterSendStatus')).to_contain_text('ltr_test123')
        expect(dlg.locator('#letterSendStatus')).to_contain_text('expected delivery 2026-12-29 · status Created')
        assert len(sends) == 1 and sends[0]['mailClass'] == 'first_class' and sends[0]['address'] == '111-A Young St, Bartow, FL 33830', sends
        assert '204 Young St' not in sends[0]['body']
        page.screenshot(path=str(shots / f'{width}-letter-4-sent.png'))
        logged = page.evaluate("()=>{const r=surplus.find(r=>r.caseNo==='2025-0712');return [r.letters,JSON.parse(r.eventHistory)]}")
        assert logged[0][0]['id'] == 'ltr_test123' and logged[0][0]['expectedDeliveryDate'] == '2026-12-29', logged
        assert any(e['action'] == 'Test letter created via Lob' and 'ltr_test123' in e['detail'] and 'status Created' in e['detail'] for e in logged[1]), logged
        dlg.get_by_role('button', name='Done').click()
        page.evaluate("v7OpenDeal('surplus',surplus.findIndex(r=>r.caseNo==='2025-0712'))")
        drawer.get_by_role('button', name='Claimant updates', exact=True).click()
        expect(page.locator('#v7ClaimantUpdates .v7-letters')).to_contain_text('ltr_test123')
        page.locator('#v7ClaimantUpdates header button').click()

        # Email bounce tracking: per-address Bounced toggle, webhook-ready status field, all-bounced mail priority
        page.evaluate("v7OpenDeal('surplus',surplus.findIndex(r=>r.caseNo==='2025-0712'))")
        assert drawer.locator('.v7-mail-priority').count() == 0, 'no priority before all emails bounce'
        assert order('primary') == PRIMARY, order('primary')
        drawer.get_by_role('button', name='Owner unlocked — view contacts', exact=True).click()
        contacts = drawer.locator('.skipResult').last
        expect(contacts.locator('.fl-email-addr')).to_have_text('leona.pratt@example.com')
        expect(contacts.locator('[data-bounce-email]')).not_to_be_checked()
        contacts.locator('[data-bounce-email]').check()
        expect(contacts.locator('.pill.v7-bounced')).to_have_text('Bounced')
        expect(contacts.locator('.v7-mail-note')).to_contain_text('physical mail')
        saved = page.evaluate("surplus.find(r=>r.caseNo==='2025-0712').contactDetails.emails")
        assert saved[0]['email'] == 'leona.pratt@example.com' and saved[0]['status'] == 'bounced' and saved[0]['bounced'] is True and saved[0]['status_source'] == 'manual' and saved[0]['bounced_at'] and saved[0]['status_updated_at'], saved
        assert page.evaluate("[...document.querySelectorAll('#v7Drawer .v7-tier-primary button')].find(b=>b.textContent==='Send letter').classList.contains('v7-mail-priority')") is True
        first = drawer.locator('.v7-tier-primary > button').evaluate_all('b=>[...b].sort((x,y)=>(+x.style.order)-(+y.style.order)).map(x=>x.textContent.trim())[0]')
        assert first == 'Send letter', first
        ev = page.evaluate("JSON.parse(surplus.find(r=>r.caseNo==='2025-0712').eventHistory)")
        assert any(e['action'] == 'Email marked bounced' and 'leona.pratt@example.com' in e['detail'] for e in ev), ev
        page.screenshot(path=str(shots / f'{width}-bounce-1-priority.png'))
        # Priority survives a drawer rebuild; the bounced address is no longer offered as the active email
        page.evaluate("v7OpenDeal('surplus',surplus.findIndex(r=>r.caseNo==='2025-0712'))")
        assert drawer.locator('.v7-mail-priority').count() == 1
        assert drawer.locator('.v7-tier-primary > button').evaluate_all('b=>[...b].sort((x,y)=>(+x.style.order)-(+y.style.order)).map(x=>x.textContent.trim())[0]') == 'Send letter'
        expect(drawer.locator('.v7-drawer-body')).to_contain_text('physical mail is the primary next step')
        # Clearing the toggle removes the highlight and resets the status
        drawer.get_by_role('button', name='Owner unlocked — view contacts', exact=True).click()
        contacts2 = drawer.locator('.skipResult').last
        expect(contacts2.locator('[data-bounce-email]')).to_be_checked()
        contacts2.locator('[data-bounce-email]').uncheck()
        assert page.evaluate("surplus.find(r=>r.caseNo==='2025-0712').contactDetails.emails[0].status") == 'unknown'
        assert drawer.locator('.v7-mail-priority').count() == 0
        ev = page.evaluate("JSON.parse(surplus.find(r=>r.caseNo==='2025-0712').eventHistory)")
        assert any(e['action'] == 'Email bounce cleared' for e in ev), ev
        page.keyboard.press('Escape')

        # Not unlocked + mailing address = property: address left blank; a Lob error is shown and never retried
        page.evaluate("v7OpenDeal('surplus',surplus.findIndex(r=>r.caseNo==='2025-0999'))")
        expect(drawer.get_by_role('button', name='Reveal contact', exact=True)).to_be_visible()
        drawer.get_by_role('button', name='Send letter', exact=True).click()
        expect(dlg.locator('#letterAddress')).to_have_value('')
        expect(dlg.locator('#letterAddressNote')).to_contain_text('matches the property')
        dlg.get_by_role('button', name='Review letter & cost').click()
        expect(dlg.locator('#letterStatus')).to_contain_text('Mailing address must look like')
        dlg.locator('#letterAddress').fill('55 Lake Dr, Winter Haven, FL 33880')
        dlg.get_by_role('button', name='Review letter & cost').click()
        fail['on'] = True; before = len(sends)
        dlg.get_by_role('button', name='Send letter now · $1.066').click()
        expect(dlg.locator('#letterSendStatus')).to_contain_text('Not sent: Lob rejected the letter')
        page.wait_for_timeout(1500)
        assert len(sends) == before + 1, 'no automatic retry'
        expect(dlg.get_by_role('button', name='Send letter now · $1.066')).to_be_enabled()
        hist = page.evaluate("JSON.parse(surplus.find(r=>r.caseNo==='2025-0999').eventHistory)")
        assert any(e['action'] == 'Letter not sent' for e in hist), hist
        assert not errors, errors
        context.close()
    browser.close()
print('deal letter mobile ok')
