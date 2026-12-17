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
        page.locator('#cloudEmail').fill('qa@example.invalid')
        page.locator('#cloudPassword').fill('fake-password-only')
        page.locator('#signupAgain').fill('fake-password-only')
        page.get_by_role('button',name='Create my app account').click()
        expect(page.locator('#cloudMsg')).to_contain_text('Select a Partner')
        choice='partner' if width in (320,375) else 'growth_monthly'
        page.select_option('#signupPlan',choice)
        page.get_by_role('button',name='Create my app account').click()
        expect(page.locator('#cloudMsg')).to_contain_text('Account request submitted')
        locked(page)
        expect(page.locator('#authConfirmation')).to_be_visible()
        page.get_by_role('button',name='Back to account access').click()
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
    # Immediate Supabase session from signup: no second password or token call.
    def session():
        return {'access_token':'new-test-access','refresh_token':'new-test-refresh','expires_in':3600,'user':{'id':'new-qa','email':'qa@example.invalid'}}
    context=browser.new_context(viewport={'width':390,'height':820},service_workers='block',is_mobile=True,has_touch=True)
    page=context.new_page();mock_auth(page,restore=False)
    calls=[]
    def signup(route):
        calls.append('signup')
        assert route.request.post_data_json['email']=='qa@example.invalid'
        route.fulfill(json=session())
    page.route('**/auth/v1/signup*',signup)
    page.route('**/auth/v1/token*',lambda r:(calls.append('token'),r.fulfill(json=session())))
    page.route('**/functions/v1/partner',lambda r:r.fulfill(json={'share':20,'plan':'none','status':'none','fees':[]}))
    page.goto(base)
    page.get_by_role('link',name='Skip the tour').click()
    page.get_by_role('button',name='Start Free as Partner').click()
    expect(page.locator('#signupPlan')).to_have_value('partner')
    page.locator('#cloudEmail').fill('qa@example.invalid')
    page.locator('#cloudPassword').fill('fake-password-only')
    page.locator('#signupAgain').fill('fake-password-only')
    page.evaluate("cloudSignup(); cloudSignup()")
    wait_workspace(page)
    assert calls==['signup'],calls
    expect(page.locator('#partnerModal')).to_be_visible()
    page.locator('#partnerModal').evaluate('(d)=>d.close()')
    expect(page.locator('#tabs button')).to_have_count(4)
    page.get_by_role('button',name='Find Deals',exact=True).click()
    expect(page.locator('#quickStart')).to_be_visible()
    expect(page.locator('#quickStartRole')).to_have_value('partner')
    page.locator('#quickStartRole').select_option('investor')
    expect(page.locator('#quickStartSteps')).to_contain_text('Driving for Dollars')
    page.locator('#quickStartDismiss').click()
    expect(page.locator('#quickStart')).to_be_hidden()
    page.get_by_role('button',name='My Pipeline',exact=True).click()
    page.get_by_role('button',name='My Saved Cases',exact=True).click()
    expect(page.locator('#savedCasesHeading')).to_be_visible()
    expect(page.get_by_role('button',name='My Pipeline',exact=True)).to_have_attribute('aria-current','page')
    page.get_by_role('button',name='Documents',exact=True).click()
    expect(page.locator('#view-contracts')).to_be_visible()
    page.get_by_role('button',name='Account',exact=True).click()
    expect(page.locator('#authCredentials')).to_be_hidden()
    assert page.evaluate('document.documentElement.scrollWidth<=innerWidth')
    context.close()
    # Request a mock magic link; validate email callback using server user + refresh exchange.
    context=browser.new_context(viewport={'width':390,'height':820},service_workers='block')
    page=context.new_page();mock_auth(page,restore=False)
    otp=[]
    def request_otp(route):
        otp.append(route.request.post_data_json)
        route.fulfill(json={})
    page.route('**/auth/v1/otp*',request_otp)
    page.route('**/auth/v1/user*',lambda r:r.fulfill(json=session()['user']))
    page.route('**/auth/v1/token*',lambda r:r.fulfill(json=session()))
    page.goto(base);page.get_by_role('link',name='Skip the tour').click()
    page.locator('#cloudEmail').fill('qa@example.invalid')
    page.get_by_role('button',name='Send 1-Tap Magic Login Link').click()
    expect(page.locator('#authConfirmation')).to_be_visible()
    assert otp==[{'email':'qa@example.invalid','create_user':False}]
    locked(page)
    page.goto(base+'/#access_token=fictional&refresh_token=fictional&expires_in=3600&type=magiclink')
    wait_workspace(page)
    assert '#' not in page.url
    expect(page.locator('#entryShell')).to_be_hidden()
    context.close()
    # A rejected token is scrubbed and cannot unlock workspace.
    context=browser.new_context(viewport={'width':390,'height':820},service_workers='block')
    page=context.new_page();mock_auth(page,restore=False)
    page.route('**/auth/v1/user*',lambda r:r.fulfill(status=401,json={'message':'Invalid token'}))
    page.goto(base+'/#access_token=invalid&refresh_token=invalid')
    expect(page.locator('#entryTitle')).to_be_visible()
    locked(page)
    assert '#' not in page.url
    context.close()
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
