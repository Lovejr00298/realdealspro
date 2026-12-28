"""End-to-end mock sequences. All Supabase requests intercepted; no real signatures or payments."""
import os
import functools, http.server, threading
from pathlib import Path
from playwright.sync_api import sync_playwright, expect

root = Path(__file__).resolve().parents[1]
server = http.server.ThreadingHTTPServer(('127.0.0.1', 0), functools.partial(http.server.SimpleHTTPRequestHandler, directory=str(root)))
threading.Thread(target=server.serve_forever, daemon=True).start()
origin = f'http://127.0.0.1:{server.server_port}'
uid='00000000-0000-0000-0000-000000000001'
rid='00000000-0000-0000-0000-000000000002'
with sync_playwright() as p:
    browser=p.chromium.launch(executable_path=os.environ.get('CHROMIUM_PATH'),args=['--no-sandbox','--disable-dev-shm-usage'])
    for width in [375,414]:
        context=browser.new_context(viewport={'width':width,'height':820},accept_downloads=True,service_workers='block')
        state={'agreement':None,'requests':[],'calls':[]}
        errors=[]
        def backend(route):
            url=route.request.url
            body=route.request.post_data_json if route.request.method=='POST' else {}
            state['calls'].append((url,body))
            if '/auth/v1/signup' in url:
                assert body['email']=='mock@example.invalid'
                route.fulfill(json={'user':{'id':uid}});return
            if '/auth/v1/verify' in url:
                assert body['email']=='mock@example.invalid' and body['token']=='123456' and body['type']=='signup'
                route.fulfill(json={'user':{'id':uid,'email':'mock@example.invalid'},'access_token':'MOCK','refresh_token':'MOCK','expires_in':3600,'expires_at':9999999999});return
            if '/auth/v1/token' in url:
                route.fulfill(json={'user':{'id':uid,'email':'mock@example.invalid'},'access_token':'MOCK','refresh_token':'MOCK','expires_in':3600,'expires_at':9999999999});return
            if '/functions/v1/partner' in url:
                if body.get('action')=='accept':
                    assert body['agree'] is True and body['full_name']=='Mock Partner'
                    state['agreement']={'version':body['version'],'full_name':body['full_name'],'email':'mock@example.invalid','share_pct':20,'accepted_at':'2026-12-15T15:00:00Z'}
                    route.fulfill(json={'message':'Partner access unlocked.'});return
                route.fulfill(json={'plan':'partner' if state['agreement'] else None,'status':'active' if state['agreement'] else None,'agreement':state['agreement'],'fees':[],'share':20});return
            if '/rpc/get_signature_request' in url:route.fulfill(json=state['requests']);return
            if '/rpc/sign_signature_request' in url:
                assert body['request_id']==rid and body['typed_name']=='Mock Claimant'
                state['requests'][0].update(status='signed',signature=body['signature_png'],signed_name=body['typed_name'],signed_at='2026-12-15T15:10:00Z')
                route.fulfill(json=True);return
            if '/rest/v1/signature_requests' in url:
                if route.request.method=='POST':
                    state['requests']=[dict(body,id=rid,status='sent',created_at='2026-12-15T15:05:00Z')]
                route.fulfill(json=state['requests']);return
            if '/functions/v1/closing-tools' in url:route.fulfill(json={'allowed':True});return
            if '/rpc/active_expansion_states' in url:route.fulfill(json=[{'code':c,'name':n} for c,n in [('OH','Ohio'),('TN','Tennessee'),('IN','Indiana')]]);return
            if '/rpc/v7_founder_availability' in url:
                route.fulfill(json={'paid':0,'remaining':15,'cap':15});return
            if '/functions/v1/billing' in url:
                assert body['agree_terms'] is True
                route.fulfill(json={'url':origin+'/pricing.html?mock-checkout=created'});return
            route.fulfill(json=[])
        context.route('**/*.supabase.co/**',backend)
        context.route('**/tile.openstreetmap.org/**',lambda r:r.abort())
        page=context.new_page()
        page.on('pageerror',lambda e:errors.append(str(e)))
        page.goto(origin)
        page.wait_for_function('typeof v7OpenDeal === "function" && typeof orPartnerModal === "function"')
        tour=page.get_by_role('link',name='Skip the tour')
        if tour.is_visible():tour.click()
        page.get_by_role('button',name='Start Free as Partner',exact=True).click()
        page.locator('#signupPlan').select_option('partner')
        page.locator('#cloudEmail').fill('mock@example.invalid')
        page.locator('#cloudPassword').fill('MockPassword-123!')
        page.locator('#signupAgain').fill('MockPassword-123!')
        page.get_by_role('button',name='Create my app account',exact=True).click()
        expect(page.locator('#cloudMsg')).to_contain_text('Account request submitted')
        expect(page.locator('#authConfirmation')).to_be_visible()
        page.locator('#signupCode').fill('123456')
        page.get_by_role('button',name='Confirm email code',exact=True).click()
        expect(page.locator('#cloudMsg')).to_contain_text('Signed in.')
        page.evaluate('orPartnerModal()')
        modal=page.locator('#partnerModal')
        expect(modal).to_be_visible()
        expect(modal).to_contain_text('SQPR EquitySurplusPro™ (operated by SQPR FIELD SOLUTIONS LLC)')
        expect(modal).to_contain_text('$0/month + $0 setup, 25 BatchData lookups/month cap')
        expect(page.locator('#partnerText')).to_contain_text('SQPR EquitySurplusPro™, operated by SQPR FIELD SOLUTIONS LLC')
        assert modal.evaluate('(e)=>e.scrollWidth<=e.clientWidth+1')
        page.locator('#partnerName').fill('Mock Partner')
        page.locator('#partnerAgree').check()
        modal.get_by_role('button',name='E-sign and unlock partner access').click()
        expect(modal).not_to_be_visible()
        page.evaluate("document.getElementById('partnerBox').open=true")
        expect(page.locator('#partnerPdf')).to_be_visible()
        with page.expect_download() as download:page.locator('#partnerPdf').click()
        assert download.value.suggested_filename=='Partner-Fee-Split-Agreement.pdf'
        download.value.save_as(f'/tmp/mock-partner-{width}.pdf')
        assert Path(download.value.path()).read_bytes().startswith(b'%PDF-')
        # Historic agreement text must never silently be replaced by today's terms.
        state['agreement']['version']='historic-mock'
        page.locator('#partnerPdf').click()
        expect(page.locator('#partnerStatus')).to_contain_text('current terms will not be substituted')
        state['agreement']['version']=page.evaluate('OR_PARTNER_VERSION')
        print(f'PASS {width}px partner: mock e-sign -> access -> real PDF, historic-version guard')

        # County Finder to saved case through the real rendered add action.
        page.evaluate("""() => {countyDiscovery={fetchedAt:new Date().toISOString(),counties:{Polk:{status:'ok',records:[{taxDeedId:'MOCK-CLAIM',parcelId:'12345678',reportedBalance:40000,source:'https://www.polkcountyclerk.net/'}]}},foreclosureSales:{}};go('surplus');const select=document.getElementById('discoveryCounty');if(!Array.from(select.options).some(o=>o.value==='Polk'))select.add(new Option('Polk','Polk'));select.value='Polk';showCountyDiscovery();}""")
        page.locator('#discoveryResults button').filter(has_text='Add').first.click()
        assert page.evaluate("surplus.some(r=>r.caseNo==='MOCK-CLAIM')")
        # Adding a case now opens the editable drawer directly (v92); close it to continue the legacy flow.
        expect(page.locator('#v7Drawer')).to_be_visible()
        page.locator('#v7Drawer header').get_by_role('button',name='Close').click()
        expect(page.locator('#v7Drawer')).not_to_be_visible()
        # Mock verified source/context, without changing the production scoring engine.
        page.evaluate("""() => {const r=surplus.find(r=>r.caseNo==='MOCK-CLAIM');Object.assign(r,{a:'123 Mock Street',owner:'Mock Claimant',phone:'8635550100',sale:40000,debt:10000,saleType:'mortgage',auction:'2026-10-01',assessed:100000});save();render();}""")
        card=page.locator('#surplusList .lead').filter(has_text='MOCK-CLAIM').first
        card.get_by_role('button',name='Open Deal Details & Strategy →',exact=True).click()
        expect(page.locator('#v7Drawer .v7-approach')).to_contain_text('Recommended Approach')
        expect(page.locator('#v7Drawer .v7-approach')).to_contain_text('12% under Fla. Stat.')
        page.get_by_role('button',name='Generate / e-sign',exact=True).click()
        for name,value in {'saleDate':'2026-10-01','assessed':'100000','feePct':'12'}.items():page.locator(f'#ddDocFields [name={name}]').fill(value)
        document=page.evaluate('ddBuildDoc().html')
        assert 'THE OWNER DOES NOT NEED AN ATTORNEY' in document and '12 PERCENT' in document
        assert '[Your legal name or business name]' in document
        page.evaluate('ddSendForSignature()')
        expect(page.locator('#ddDocStatus')).to_contain_text('Enter your own legal name')
        expect(page.get_by_role('textbox',name='Signing link',exact=True)).to_have_count(0)
        page.evaluate("localStorage.setItem(ddBrandKey,JSON.stringify({...ddBrand(),company:'Mock Recovery LLC'}))")
        page.evaluate('ddSendForSignature()')
        expect(page.locator('#ddDocStatus')).to_contain_text('Confirm independent attorney review')
        expect(page.get_by_role('textbox',name='Signing link',exact=True)).to_have_count(0)
        page.locator('#ddDocReviewConfirm').check()
        page.locator('#ddDocFields [name=feePct]').fill('11')
        expect(page.locator('#ddDocReviewConfirm')).not_to_be_checked()
        page.locator('#ddDocFields [name=feePct]').fill('12')
        page.locator('#ddDocReviewConfirm').check()
        page.evaluate('ddSendForSignature()')
        expect(page.get_by_role('textbox',name='Signing link',exact=True)).to_be_visible()
        expect(page.locator('#ddDocReviewConfirm')).not_to_be_checked()
        signer=context.new_page()
        signer.on('pageerror',lambda e:errors.append(str(e)))
        signer.goto(page.get_by_role('textbox',name='Signing link',exact=True).input_value())
        expect(signer.locator('#signing')).to_be_visible()
        expect(signer.locator('#vault')).to_be_visible()
        expect(signer.locator('#signing')).to_contain_text('SQPR supplies the signing technology')
        signer.locator('#name').fill('Mock Claimant')
        signer.locator('#pad').scroll_into_view_if_needed()
        box=signer.locator('#pad').bounding_box()
        signer.mouse.move(box['x']+15,box['y']+15);signer.mouse.down()
        signer.mouse.move(box['x']+100,box['y']+30,steps=10);signer.mouse.up()
        signer.locator('#consent').check()
        with signer.expect_download() as signed_download:signer.locator('#sign').click()
        agreement_path=f'/tmp/mock-signed-{width}.pdf'
        signed_download.value.save_as(agreement_path)
        assert Path(agreement_path).read_bytes().startswith(b'%PDF-')
        expect(signer.locator('#status')).to_contain_text('Your signed PDF was downloaded')
        assert signer.evaluate('document.documentElement.scrollWidth<=innerWidth')
        page.evaluate('ddLoadSignatures()')
        page.wait_for_function("surplus.find(r=>r.caseNo==='MOCK-CLAIM').claimStage==='Agreement signed'")
        page.evaluate("v7OpenDeal('surplus',surplus.findIndex(r=>r.caseNo==='MOCK-CLAIM'))")
        page.get_by_role('button',name='Compile claim packet',exact=True).click()
        expect(page.locator('#v7Closing input[type=file]')).to_have_count(4)
        for i in range(4):page.locator('#v7Closing input[type=file]').nth(i).set_input_files(agreement_path if i==0 else '/tmp/claim.pdf')
        page.locator('#v7Closing input[type=checkbox]').check()
        with page.expect_download() as packet:page.get_by_role('button',name='Compile and download PDF',exact=True).click()
        assert packet.value.suggested_filename=='Claim-packet-MOCK-CLAIM.pdf'
        assert page.evaluate("surplus.find(r=>r.caseNo==='MOCK-CLAIM').claimStage")=='Packet compiled'
        page.get_by_role('button',name='Close',exact=True).click()
        page.evaluate("v7OpenDeal('surplus',surplus.findIndex(r=>r.caseNo==='MOCK-CLAIM'))")
        page.once('dialog',lambda d:d.accept())
        page.get_by_role('button',name='Remove case',exact=True).click()
        assert page.evaluate("surplus.every(r=>r.caseNo!=='MOCK-CLAIM')")
        print(f'PASS {width}px surplus: Finder -> saved case -> strategy/disclosures -> claimant e-sign/PDF -> packet -> remove')
        # Exercise each state-routed template with mock entitlement, including its official rules links.
        page.evaluate("go('contracts');orExpansionAccess={all:false,states:['OH','TN','IN']}")
        for code in ['GA','NC','SC','OH','TN','IN']:
            page.locator('#ddDocState').select_option(code)
            page.locator('#ddDocType').select_option('surplusAgreement')
            page.evaluate('ddDocFields()')
            for name,value in {'client':'Mock Claimant','caseNo':'MOCK-'+code,'parcelId':'12345678','county':'Mock County','property':'123 Mock Street','saleDate':'2026-10-01','salePrice':'40000','surplus':'30000','assessed':'100000','debt':'10000','feePct':'10'}.items():page.locator(f'#ddDocFields [name={name}]').fill(value)
            page.locator('#ddDocFields [name=saleType]').select_option('taxdeed')
            if code in ['GA','NC','SC']:
                result=page.evaluate('''() => {try{ddBuildDoc();return '';}catch(e){return e.message;}}''')
                assert 'Attorney review required' in result
            else:
                html=page.evaluate('ddBuildDoc().html')
                assert 'Mock Claimant' in html and 'MOCK-'+code in html
            links=page.locator('#ddRules a').evaluate_all('(a)=>a.map(e=>e.href)')
            assert links and all(x.startswith('https://') for x in links)
        # Frontend consent -> billing request -> mock checkout navigation.
        page.evaluate("go('settings');document.getElementById('billingBox').open=true")
        page.locator('#checkoutAgree').check()
        page.locator('#billingBox button').filter(has_text='Monthly').first.click()
        page.wait_for_url('**/pricing.html?mock-checkout=created')
        assert any('/functions/v1/billing' in url for url,body in state['calls'])
        assert not errors,errors
        print(f'PASS {width}px GA/NC/SC/OH/TN/IN state routing, attorney-review guards and expansion templates (mock entitlement)')
        context.close()
    browser.close()
server.shutdown()

