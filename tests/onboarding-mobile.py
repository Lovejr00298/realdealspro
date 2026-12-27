"""v89 onboarding: automatic cloud workspace load on login, Day-1 setup card, sample demo case."""
import functools, http.server, json, os, threading
from pathlib import Path
from playwright.sync_api import sync_playwright, expect
from mock_auth import mock_auth, wait_workspace

root = Path(__file__).resolve().parents[1]
server = http.server.ThreadingHTTPServer(('127.0.0.1', 0), functools.partial(http.server.SimpleHTTPRequestHandler, directory=str(root)))
threading.Thread(target=server.serve_forever, daemon=True).start()
base = f'http://127.0.0.1:{server.server_port}'
CLOUD_CASE = {'a': '9 CLOUD ROAD', 'c': 'Leon', 'caseNo': 'CLOUD-2026-1', 'owner': 'CLOUD OWNER', 'sale': 20000, 'debt': 5000, 'claimStage': 'Researching'}
WORKSPACE = {'data': {'leads': [], 'investors': [], 'surplus': [CLOUD_CASE], 'logs': []}, 'version': 7}

with sync_playwright() as p:
    browser = p.chromium.launch(executable_path=os.environ.get('CHROMIUM_PATH'), args=['--no-sandbox'])
    for width in (375, 1280):
        context = browser.new_context(viewport={'width': width, 'height': 800}, service_workers='block')
        page = context.new_page()
        mock_auth(page)
        errors = []; page.on('pageerror', lambda e: errors.append(str(e)))
        dialogs = []
        page.on('dialog', lambda d: (dialogs.append(d.message), d.dismiss()))
        tenant_patches = []
        def ws_api(route):
            if route.request.method == 'GET':
                return route.fulfill(json=[WORKSPACE])
            return route.fulfill(json=[{'version': 8}])
        def tenants_api(route):
            if route.request.method == 'PATCH':
                tenant_patches.append(route.request.post_data_json)
                return route.fulfill(json=[{'brand': route.request.post_data_json.get('brand')}])
            return route.fulfill(json=[])
        page.route('**/rest/v1/workspaces**', ws_api)
        page.route('**/rest/v1/tenants**', tenants_api)
        page.goto(base)
        wait_workspace(page)
        # Automatic cloud load on login: no confirm dialog, cloud case present.
        page.wait_for_function("surplus.some(r=>r.caseNo==='CLOUD-2026-1')", timeout=15000)
        assert not any('replace this device' in m for m in dialogs), dialogs
        assert page.evaluate("surplus.some(r=>r.caseNo==='CLOUD-2026-1')")
        backup = page.evaluate("JSON.parse(localStorage.getItem('rdp_before_cloud_load_v1')||'null')")
        assert backup and 'surplus' in backup, 'local safety backup saved before the automatic load'

        # Day-1 onboarding card shows because branding is incomplete.
        page.evaluate("go('start')")
        card = page.locator('.onboard-card')
        expect(card).to_be_visible()
        expect(card).to_contain_text('Day 1 setup — 3 quick steps')
        expect(card).to_contain_text('View Images')
        card.locator('input[name=company]').fill('QA RECOVERY LLC')
        card.locator('input[name=agent]').fill('QA Signer')
        card.locator('input[name=phone]').fill('863-555-0100')
        card.locator('input[name=email]').fill('qa@example.com')
        card.locator('input[name=address]').fill('1 Main St, Bartow, FL 33830')
        card.get_by_role('button', name='Save identity').click()
        expect(card.locator('#onboardMsg')).to_contain_text('Identity saved', timeout=8000)
        assert tenant_patches and tenant_patches[-1]['brand']['company'] == 'QA RECOVERY LLC' and tenant_patches[-1]['brand']['address'] == '1 Main St, Bartow, FL 33830', tenant_patches
        # Card dismisses itself once branding is complete.
        expect(card).to_have_count(0, timeout=8000)

        # Sample demo card path: re-enable onboarding and open the sample case.
        page.evaluate("localStorage.removeItem('rdp_onboard_done_v1');localStorage.removeItem('rdp_brand_v1')")
        page.reload(); page.evaluate("go('start')")
        card2 = page.locator('.onboard-card')
        expect(card2).to_be_visible(timeout=10000)
        card2.get_by_role('button', name='Add & open the sample case').click()
        drawer = page.locator('#v7Drawer')
        expect(drawer).to_be_visible(timeout=10000)
        assert page.evaluate("surplus.some(r=>r.demo&&r.caseNo==='SAMPLE-TD-001')")
        expect(drawer.locator('.fl-packet, #v7DrawerMessage').first).to_be_visible()
        idx = page.evaluate("surplus.findIndex(r=>r.caseNo==='SAMPLE-TD-001')")
        assert page.evaluate(f"surplus[{idx}].test") == True
        page.keyboard.press('Escape')
        assert errors == [], errors
        context.close()
    browser.close()
print('onboarding mobile ok')
