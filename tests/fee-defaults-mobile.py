"""v91 fee defaults, per-deal pre-fill, custom contract upload (mocked backend)."""
import functools, http.server, json, os, threading, zipfile, io
from pathlib import Path
from playwright.sync_api import sync_playwright, expect
from mock_auth import mock_auth, wait_workspace

root = Path(__file__).resolve().parents[1]
server = http.server.ThreadingHTTPServer(('127.0.0.1', 0), functools.partial(http.server.SimpleHTTPRequestHandler, directory=str(root)))
threading.Thread(target=server.serve_forever, daemon=True).start()
base = f'http://127.0.0.1:{server.server_port}'
RECORDS = [
    {'state': 'FL', 'county': 'Orange', 'certificate_number': '2023-001', 'previous_owner': 'ROBERT J TESTER', 'legal_address': '123 MAIN STREET', 'mailing_address': '',
     'surplus_balance': 37951.65, 'auction_date': '2026-01-08', 'escheat_deadline': '2027-01-05', 'escheat_estimated': False, 'liens': [], 'docket': [], 'audited_at': '2026-12-01T00:00:00Z', 'probate_cases': [], 'book_pages': []},
    {'state': 'FL', 'county': 'Polk', 'certificate_number': 'TDA-2025-0999', 'previous_owner': 'BIG CASE OWNER', 'legal_address': '9 PINE AVE', 'mailing_address': '',
     'surplus_balance': 200000, 'auction_date': '2026-01-08', 'escheat_deadline': '2027-01-05', 'escheat_estimated': False, 'liens': [], 'docket': [], 'audited_at': '2026-12-01T00:00:00Z', 'probate_cases': [], 'book_pages': []},
]
SEED = """()=>{surplus.push({a:'123 MAIN STREET',c:'Orange',caseNo:'2023-001',owner:'ROBERT J TESTER',sale:137951.65,debt:100000,claimStage:'Researching',flKey:'FL|Orange|2023-001'});
surplus.push({a:'9 PINE AVE',c:'Polk',caseNo:'TDA-2025-0999',owner:'BIG CASE OWNER',sale:200000,debt:0,claimStage:'Researching',saleType:'Tax deed'});
save();}"""

with sync_playwright() as p:
    browser = p.chromium.launch(executable_path=os.environ.get('CHROMIUM_PATH'), args=['--no-sandbox'])
    for width in (375, 1280):
        context = browser.new_context(viewport={'width': width, 'height': 800}, service_workers='block', accept_downloads=True)
        page = context.new_page()
        page.add_init_script(f"if(!sessionStorage.getItem('seeded')){{localStorage.setItem('rdp_fl_clerk_v1',{json.dumps(json.dumps(RECORDS))});sessionStorage.setItem('seeded','1');}}")
        mock_auth(page)
        errors = []; page.on('pageerror', lambda e: errors.append(str(e)))
        tenant_patches = []
        def tenants_api(route):
            if route.request.method == 'PATCH':
                tenant_patches.append(route.request.post_data_json)
                return route.fulfill(json=[{'fee_defaults': route.request.post_data_json.get('fee_defaults')}])
            return route.fulfill(json=[])
        page.route('**/rest/v1/tenants**', tenants_api)
        page.route('**/rest/v1/fl_surplus_records**', lambda r: r.fulfill(json=RECORDS) if r.request.method == 'GET' else r.fulfill(status=204, body=''))
        page.goto(base)
        wait_workspace(page)
        page.evaluate(SEED)

        # Account fee defaults: save valid values, hard block above 12% for foreclosure.
        page.evaluate("go('settings')")
        form = page.locator('#feeDefaultsForm')
        expect(form).to_be_visible()
        expect(page.locator('#feeDefaultsBox')).to_contain_text('FLTreasureHunt.gov')
        expect(page.locator('#feeDefaultsBox')).to_contain_text('717')
        form.locator('[name=fl_foreclosure]').fill('14')
        form.get_by_role('button', name='Save fee defaults').click()
        expect(page.locator('#feeDefaultsStatus')).to_contain_text('hard-capped at 12%')
        form.locator('[name=fl_taxdeed_low]').fill('22')
        form.locator('[name=fl_taxdeed_high]').fill('12')
        form.locator('[name=fl_foreclosure]').fill('10')
        form.locator('[name=out_of_state]').fill('18')
        form.get_by_role('button', name='Save fee defaults').click()
        expect(page.locator('#feeDefaultsStatus')).to_contain_text('Fee defaults saved', timeout=8000)
        saved = tenant_patches[-1]['fee_defaults']
        assert saved == {'fl_taxdeed_low': 22, 'fl_taxdeed_high': 12, 'fl_foreclosure': 10, 'out_of_state': 18}, saved

        # Per-deal pre-fill: $37,951.65 FL tax deed uses the under-tier default (22%)
        page.evaluate("go('contracts')")
        idx0 = page.evaluate("String(surplus.findIndex(r=>r.caseNo==='2023-001'))")
        idx1 = page.evaluate("String(surplus.findIndex(r=>r.caseNo==='TDA-2025-0999'))")
        page.select_option('#ddCasePick', idx0)
        page.wait_for_timeout(600)
        # FL tax deed cases open the clerk packet first; the fee agreement is the surplus recovery agreement.
        page.select_option('#ddDocType', 'surplusAgreement')
        page.wait_for_timeout(1200)
        fee_val = page.input_value('#ddDocFields [name=feePct]')
        assert fee_val == '22', fee_val
        calc = page.locator('#ddFeeCalc')
        expect(calc).to_contain_text('× 22%')
        expect(calc).to_contain_text('owner keeps')
        # editable before generation
        page.fill('#ddDocFields [name=feePct]', '17')
        expect(calc).to_contain_text('× 17%')

        # $200,000 case steps down to the high-tier default (12%)
        page.select_option('#ddCasePick', idx1)
        page.wait_for_timeout(1200)
        assert page.input_value('#ddDocFields [name=feePct]') == '12', page.input_value('#ddDocFields [name=feePct]')

        # Custom contract: attached PDF replaces the generated agreement in the ZIP
        page.evaluate("v7OpenDeal('surplus'," + idx0 + ")")
        drawer = page.locator('#v7Drawer')
        expect(drawer).to_be_visible(timeout=10000)
        drawer.locator('.fl-packet summary, .fl-packet-toggle').first.click() if drawer.locator('.fl-packet summary').count() else None
        pdf = b'%PDF-1.4 attorney approved custom contract'
        up = drawer.locator('input[data-fl-attach="custom-contract"]')
        assert up.count() == 1, 'custom contract upload control is present in the packet section'
        up.set_input_files({'name': 'attorney-contract.pdf', 'mimeType': 'application/pdf', 'buffer': pdf})
        expect(drawer.locator('.fl-zip-out')).to_contain_text('Attached', timeout=8000)
        # build the packet; dialog auto-accepts any missing-items confirm
        page.on('dialog', lambda d: d.accept())
        drawer.locator('#flClerkAddr').fill('Clerk of Court\nP.O. Box 123\nOrlando, FL 32801')
        drawer.locator('[data-fl-zip]').click()
        download = page.wait_for_event('download', timeout=15000)
        path = download.path()
        z = zipfile.ZipFile(path if isinstance(path, str) else str(path))
        names = z.namelist()
        assert any(n.startswith('01-Contract-attorney-contract.pdf') for n in names), names
        assert not any('Generated-Agreement' in n for n in names), names
        cover = z.read('00-Clerk-Mailing-Address-and-Checklist.txt').decode()
        assert 'attorney-approved contract' in cover and 'built-in template was not used' in cover
        assert z.read([n for n in names if n.startswith('01-Contract')][0]) == pdf
        page.keyboard.press('Escape')
        assert errors == [], errors
        context.close()
    browser.close()
print('fee defaults mobile ok')
