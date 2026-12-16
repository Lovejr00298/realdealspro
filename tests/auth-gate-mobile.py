"""Verify the visitor gate in fresh, isolated mobile contexts with mock authentication."""
import functools
import http.server
import os
import threading
from pathlib import Path
from playwright.sync_api import sync_playwright, expect
from mock_auth import mock_auth, wait_workspace

root=Path(__file__).resolve().parents[1]
server=http.server.ThreadingHTTPServer(('127.0.0.1',0),functools.partial(http.server.SimpleHTTPRequestHandler,directory=str(root)))
threading.Thread(target=server.serve_forever,daemon=True).start()
base=f'http://127.0.0.1:{server.server_port}'

def locked(page):
    expect(page.locator('#workspace')).to_be_hidden()
    expect(page.locator('#workspace')).to_have_attribute('inert','')
    expect(page.locator('#tabs')).to_be_hidden()
    expect(page.locator('#workspaceFooter')).to_be_hidden()
    for name in ['surplus','prop-search','leads','contracts','settings','review','states']:
        assert page.evaluate('name=>go(name)',name) is False
        expect(page.locator('#view-'+name)).to_be_hidden()
    page.evaluate("v7OpenDeal('surplus',0);psNearMe();orPartnerModal()")
    expect(page.locator('#v7Drawer')).not_to_be_visible()
    expect(page.locator('#partnerModal')).not_to_be_visible()
    assert page.evaluate('document.documentElement.scrollWidth<=innerWidth')

def login(page):
    page.locator('#cloudEmail').fill('qa@example.invalid')
    page.locator('#cloudPassword').fill('fake-password-only')
    page.get_by_role('button',name='Sign in to private cloud').click()
    wait_workspace(page)
    expect(page.locator('#workspace')).to_be_visible()
    expect(page.locator('#entryShell')).to_be_hidden()

with sync_playwright() as p:
    browser=p.chromium.launch(args=['--no-sandbox'],executable_path=os.environ.get('CHROMIUM_PATH'))
    for width in (320,375,390,414):
        context=browser.new_context(viewport={'width':width,'height':820},service_workers='block',is_mobile=True,has_touch=True)
        page=context.new_page()
        errors=[]
        page.on('pageerror',lambda error:errors.append(str(error)))
        mock_auth(page,restore=False)
        post=[]
        def auth(route):
            post.append(route.request.url)
            route.fulfill(json={'access_token':'test-token','refresh_token':'test-refresh','expires_in':3600,'user':{'id':'qa','email':'qa@example.invalid'}})
        page.route('**/auth/v1/token*',auth)
        page.route('**/auth/v1/signup*',lambda r:r.fulfill(json={'id':'qa'}))
        page.route('**/functions/v1/partner',lambda r:r.fulfill(json={'share':20,'plan':'none','status':'none','fees':[]}))
        page.goto(base)
        expect(page.locator('#tourBar')).to_have_text('Step 1 of 7')
        if width in (320,390):
            for i in range(1,8):
                expect(page.locator('#tourBar')).to_have_text(f'Step {i} of 7')
                locked(page)
                page.locator('#tourNext').click()
        else:
            page.get_by_role('link',name='Skip the tour').click()
        expect(page.locator('#entryTitle')).to_be_visible()
        locked(page)
        page.reload()
        expect(page.locator('#entryTitle')).to_be_visible()
        locked(page)
        # A new signup must choose a plan. Requesting an account doesn't unlock it.
        page.get_by_role('button',name='Create an account',exact=True).click()
        expect(page.locator('#signupPlan')).to_be_visible()
        page.locator('#signupEmail').fill('qa@example.invalid')
        page.locator('#signupPassword').fill('fake-password-only')
        page.locator('#signupAgain').fill('fake-password-only')
        page.get_by_role('button',name='Create my app account').click()
        expect(page.locator('#cloudMsg')).to_contain_text('Select a Partner')
        choice='partner' if width in (320,375) else 'growth_monthly'
        page.select_option('#signupPlan',choice)
        page.get_by_role('button',name='Create my app account').click()
        expect(page.locator('#cloudMsg')).to_contain_text('Account request submitted')
        locked(page)
        login(page)
        if choice=='partner':
            expect(page.locator('#partnerModal')).to_be_visible()
            page.locator('#partnerModal').evaluate('(d)=>d.close()')
        else:
            expect(page.locator('#billingBox')).to_be_visible()
            expect(page.locator('#tierGrid .tier').filter(has_text='Growth / Concierge Pro').locator('.billing-note')).to_contain_text('Check the agreement box')
        for name in ['surplus','prop-search','leads','contracts','review','states','settings']:
            page.evaluate('name=>go(name)',name)
            expect(page.locator('#view-'+name)).to_be_visible()
        page.reload();wait_workspace(page)
        page.evaluate("go('settings')")
        page.get_by_role('button',name='Sign out',exact=True).click()
        expect(page.locator('#entryTitle')).to_be_visible()
        locked(page)
        # A rejected/expired saved token cannot unlock a direct deal URL.
        page.evaluate("localStorage.setItem('realdealspro_session','expired')")
        page.route('**/auth/v1/token*',lambda r:r.fulfill(status=401,json={'message':'Expired session'}))
        page.goto(base+'/?deal=SAVED-S%7CPolk%7CTEST')
        expect(page.locator('#entryTitle')).to_be_visible()
        locked(page)
        # Public plan links never open the partner agreement / billing workspace before sign-in.
        page.goto(base+'/?partner=1')
        expect(page.locator('#entryTitle')).to_be_visible()
        expect(page.locator('#signupPlan')).to_have_value('partner')
        locked(page)
        assert not errors, errors
        context.close()
        print(f'{width}px: tour, skip, plan choice, login, restore, logout and expired/deep link checks passed')
    context=browser.new_context(viewport={'width':390,'height':820})
    page=context.new_page()
    mock_auth(page,restore=False)
    page.goto(base)
    page.get_by_role('link',name='Skip the tour').click()
    login(page)
    page.evaluate("v7OpenDeal('surplus',0)")
    expect(page.locator('#v7Drawer')).to_be_visible()
    page.evaluate("cloudSession.expires_at=Date.now()/1000-1;go('surplus')")
    expect(page.locator('#entryTitle')).to_be_visible()
    locked(page)
    context.close()
    browser.close()
