"""Read-only county worker staging: secret webhook results appear in the existing Review & Apply flow, with proof and Sunbiz, and never overwrite fields before review."""
import functools, http.server, json, os, threading
from pathlib import Path
from playwright.sync_api import sync_playwright, expect
from mock_auth import mock_auth, wait_workspace

root = Path(__file__).resolve().parents[1]
shots = Path(os.environ.get('SHOTS', '/tmp/fl-shots')); shots.mkdir(parents=True, exist_ok=True)
server = http.server.ThreadingHTTPServer(('127.0.0.1', 0), functools.partial(http.server.SimpleHTTPRequestHandler, directory=str(root)))
threading.Thread(target=server.serve_forever, daemon=True).start()
base = f'http://127.0.0.1:{server.server_port}'
OWNER_ID = '00000000-0000-0000-0000-000000000001'
PLACEHOLDER = 'VERIFY ON COMPTROLLER PARTIES TAB'
RECORD = {'id': 44, 'owner_id': OWNER_ID, 'state': 'FL', 'county': 'Orange', 'certificate_number': '2023-001', 'previous_owner': PLACEHOLDER, 'legal_address': '123 MAIN STREET', 'mailing_address': '9 Lake Dr, Orlando, FL 32801',
          'surplus_balance': 30000, 'auction_date': '2026-01-08', 'escheat_deadline': '2027-01-05', 'escheat_estimated': False, 'liens': [], 'docket': [], 'probate_cases': [], 'book_pages': [], 'worker_status': 'staged', 'worker_checked_at': '2026-12-26T12:00:00Z'}
CAPTCHA_RECORD = {**RECORD, 'id': 45, 'county': 'Leon', 'certificate_number': '2023-045', 'previous_owner': 'OTTO V LAND', 'worker_status': 'needs_screenshot'}
EXTRACT = {'document_types': ['tax_deed_parties', 'overbid'], 'remaining_balance': 25000, 'original_overbid': 30000,
           'payouts': [{'payee_type': 'government', 'payee': 'Tax Collector', 'amount': 5000, 'date': '2026-02-01'}],
           'parties': [{'name': 'BFI REAL ESTATE 1 LLC', 'role': 'Titleholder'}], 'former_owners': ['BFI REAL ESTATE 1 LLC'], 'probate_cases': [], 'deceased_estate': False, 'records': [], 'notes': ''}
SUNBIZ = {'searched': True, 'matched': True, 'entity_name': 'BFI REAL ESTATE 1 LLC', 'status': 'ACTIVE', 'document_number': 'L230001', 'registered_agent': 'REGISTERED AGENT INC', 'principal_address': '100 Main St, Orlando, FL 32801', 'managers': [{'name': 'JANE MANAGER', 'title': 'MGR'}]}
STAGED = {'id': 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', 'county': 'Orange', 'certificate_number': '2023-001', 'extract': EXTRACT, 'sunbiz': SUNBIZ, 'notes': 'Parties and overbid tabs matched.', 'source_url': 'https://or.occompt.com/', 'proof_path': OWNER_ID + '/44/proof.png', 'checked_at': '2026-12-26T12:00:00Z', 'worker_name': 'test-worker', 'run_id': 'run-1'}
PNG = b'\x89PNG\r\n\x1a\n\x00\x00\x00\rIHDR\x00\x00\x00\x01\x00\x00\x00\x01\x08\x06\x00\x00\x00\x1f\x15\xc4\x89\x00\x00\x00\rIDATx\xdac\xfc\xcf\xc0P\x0f\x00\x04\x85\x01\x80\x84\xa9\x8c!\x00\x00\x00\x00IEND\xaeB`\x82'
SEED = """()=>{surplus.push({a:'123 MAIN STREET',c:'Orange',caseNo:'2023-001',owner:'VERIFY ON COMPTROLLER PARTIES TAB',sale:30000,debt:0,claimStage:'Researching',flKey:'FL|Orange|2023-001'});save();}"""

with sync_playwright() as p:
    browser = p.chromium.launch(executable_path=os.environ.get('CHROMIUM_PATH'), args=['--no-sandbox'])
    for width in (375, 1280):
        context = browser.new_context(viewport={'width': width, 'height': 800}, service_workers='block')
        page = context.new_page()
        page.clock.set_fixed_time('2026-12-26T15:00:00Z')
        mock_auth(page)
        errors = []; page.on('pageerror', lambda e: errors.append(str(e)))
        patches = []; enrichment_patches = []
        def records_api(route):
            req = route.request
            if req.method == 'PATCH':
                patches.append(req.post_data_json); return route.fulfill(status=204, body='')
            route.fulfill(json=[RECORD, CAPTCHA_RECORD])
        def enrichment_api(route):
            req = route.request
            if req.method == 'PATCH':
                enrichment_patches.append(req.post_data_json); return route.fulfill(status=204, body='')
            route.fulfill(json=[STAGED])
        def storage_api(route):
            if route.request.method == 'POST': return route.fulfill(json={'signedURL': '/storage/v1/object/sign/county-worker-proofs/' + OWNER_ID + '/44/proof.png?token=test'})
            route.fulfill(body=PNG, content_type='image/png')
        page.route('**/rest/v1/fl_surplus_records**', records_api)
        page.route('**/rest/v1/fl_worker_enrichments**', enrichment_api)
        page.route('**/storage/v1/object/sign/county-worker-proofs/**', storage_api)
        page.goto(base); wait_workspace(page)
        page.evaluate("go('surplus')")
        card = page.locator('.fl-deal', has_text='2023-001')
        expect(card.locator('.fl-worker-staged')).to_have_text('County worker findings ready')
        expect(page.locator('.fl-deal', has_text='2023-045').locator('.fl-worker-captcha')).to_have_text('Needs 1-tap screenshot')

        page.evaluate(SEED)
        idx = page.evaluate("surplus.findIndex(r=>r.caseNo==='2023-001')")
        page.evaluate(f"v7OpenDeal('surplus',{idx})")
        drawer = page.locator('#v7Drawer')
        expect(drawer.locator('.v7-worker-staging')).to_contain_text('Nothing has changed yet')
        drawer.get_by_role('button', name='Review worker findings').click()
        dlg = page.locator('#v7Scan')
        expect(dlg).to_be_visible()
        expect(dlg).to_contain_text('Read-only worker evidence')
        expect(dlg.get_by_role('link', name='county source')).to_have_attribute('href', 'https://or.occompt.com/')
        expect(dlg.locator('.v7-proof img')).to_have_js_property('complete', True)
        assert page.evaluate("document.querySelector('.v7-proof img').naturalWidth") > 0
        expect(dlg.locator('.v7-scan-changes')).to_contain_text(f'{PLACEHOLDER} → BFI REAL ESTATE 1 LLC')
        expect(dlg.locator('.v7-scan-changes')).to_contain_text('$30,000.00 → $25,000.00')
        expect(dlg.locator('.v7-scan-changes')).to_contain_text('ACTIVE · Registered Agent REGISTERED AGENT INC · Principal 100 Main St, Orlando, FL 32801 · Managers: JANE MANAGER (MGR)')
        expect(dlg.locator('.v7-scan-notes')).to_contain_text('Prior payouts: government $5,000.00')
        assert page.evaluate("surplus.find(r=>r.caseNo==='2023-001').owner") == PLACEHOLDER
        assert page.evaluate("window.flClerk.linked(surplus.find(r=>r.caseNo==='2023-001')).previous_owner") == PLACEHOLDER
        page.screenshot(path=str(shots / f'{width}-w1-worker-review.png'))
        dlg.get_by_role('button', name='Apply selected').click()
        expect(dlg).to_have_count(0)
        expect(drawer).to_be_visible()
        expect(drawer.locator('#v7DrawerMessage')).to_contain_text('Worker findings applied and logged in Case history')
        expect(drawer.locator('.v7-worker-staging')).to_have_count(0)
        row = page.evaluate("surplus.find(r=>r.caseNo==='2023-001')")
        assert row['owner'] == 'BFI REAL ESTATE 1 LLC' and row['sale'] == 25000
        hist = json.loads(row['eventHistory'])[-1]
        assert hist['action'] == 'County worker findings reviewed' and 'County worker findings reviewed' in hist['detail'] and 'Florida Sunbiz entity record' in hist['detail'], hist
        rec = page.evaluate("window.flClerk.linked(surplus.find(r=>r.caseNo==='2023-001'))")
        assert rec['previous_owner'] == 'BFI REAL ESTATE 1 LLC' and rec['surplus_balance'] == 25000 and rec['sunbiz']['registered_agent'] == 'REGISTERED AGENT INC' and rec['worker_status'] == 'applied' and 'worker_enrichment' not in rec, rec
        assert any(p.get('sunbiz', {}).get('status') == 'ACTIVE' for p in patches), patches
        assert any(p.get('worker_status') == 'applied' for p in patches), patches
        assert enrichment_patches and enrichment_patches[-1]['status'] == 'applied' and enrichment_patches[-1].get('applied_at'), enrichment_patches
        page.keyboard.press('Escape')
        expect(drawer).not_to_be_visible()
        page.evaluate("go('surplus')")
        expect(card.locator('.fl-sunbiz')).to_contain_text('Sunbiz: ACTIVE · Registered Agent REGISTERED AGENT INC · Principal 100 Main St, Orlando, FL 32801')
        card.locator('.fl-sunbiz summary').click()
        expect(card.locator('.fl-sunbiz li')).to_have_text('JANE MANAGER — MGR')
        if width <= 375:
            assert page.evaluate('document.documentElement.scrollWidth') <= width
        assert errors == [], errors
        context.close()
    browser.close()
print('worker enrichment mobile ok')
