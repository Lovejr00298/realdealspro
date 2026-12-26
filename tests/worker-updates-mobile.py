"""Worker Updates filter pill on Find Deals and My Pipeline: staged and CAPTCHA rows surface regardless of county-window filters and open Review & Apply in one tap."""
import functools, http.server, json, os, threading
from pathlib import Path
from playwright.sync_api import sync_playwright, expect
from mock_auth import mock_auth, wait_workspace

root = Path(__file__).resolve().parents[1]
server = http.server.ThreadingHTTPServer(('127.0.0.1', 0), functools.partial(http.server.SimpleHTTPRequestHandler, directory=str(root)))
threading.Thread(target=server.serve_forever, daemon=True).start()
base = f'http://127.0.0.1:{server.server_port}'
OWNER_ID = '00000000-0000-0000-0000-000000000001'
RECORD = {'id': 44, 'owner_id': OWNER_ID, 'state': 'FL', 'county': 'Orange', 'certificate_number': '2023-001', 'previous_owner': 'VERIFY ON COMPTROLLER PARTIES TAB', 'legal_address': '123 MAIN STREET', 'mailing_address': '9 Lake Dr, Orlando, FL 32801',
          'surplus_balance': 30000, 'auction_date': '2026-01-08', 'escheat_deadline': '2027-01-05', 'escheat_estimated': False, 'liens': [], 'docket': [], 'probate_cases': [], 'book_pages': [], 'worker_status': 'staged', 'worker_checked_at': '2026-12-26T12:00:00Z'}
POLK_RECORD = {**RECORD, 'id': 46, 'county': 'Polk', 'certificate_number': '2023-099', 'previous_owner': 'VERIFY ON COMPTROLLER PARTIES TAB', 'worker_status': 'staged'}
CAPTCHA_RECORD = {**RECORD, 'id': 45, 'county': 'Leon', 'certificate_number': '2023-045', 'previous_owner': 'OTTO V LAND', 'worker_status': 'needs_screenshot', 'escheat_deadline': '2025-01-05', 'auction_date': '2024-01-08'}
EXTRACT = {'document_types': ['tax_deed_parties', 'overbid'], 'remaining_balance': 25000, 'payouts': [], 'parties': [{'name': 'BFI REAL ESTATE 1 LLC', 'role': 'Titleholder'}], 'former_owners': ['BFI REAL ESTATE 1 LLC'], 'probate_cases': [], 'deceased_estate': False, 'records': [], 'notes': ''}
STAGED = {'id': 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', 'county': 'Orange', 'certificate_number': '2023-001', 'extract': EXTRACT, 'sunbiz': None, 'notes': 'Parties and overbid tabs matched.', 'source_url': 'https://or.occompt.com/', 'proof_path': None, 'checked_at': '2026-12-26T12:00:00Z', 'worker_name': 'test-worker', 'run_id': 'run-1'}
STAGED2 = {'id': 'cccccccc-cccc-4ccc-8ccc-cccccccccccc', 'county': 'Polk', 'certificate_number': '2023-099', 'extract': EXTRACT, 'sunbiz': None, 'notes': '', 'source_url': None, 'proof_path': None, 'checked_at': '2026-12-26T12:00:00Z', 'worker_name': 'test-worker', 'run_id': 'run-1'}
CAPTCHA_STAGED = {'id': 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', 'county': 'Leon', 'certificate_number': '2023-045', 'extract': {}, 'sunbiz': None, 'notes': 'CAPTCHA encountered; run stopped. Needs 1-tap screenshot.', 'source_url': None, 'proof_path': None, 'checked_at': '2026-12-26T12:30:00Z', 'worker_name': 'test-worker', 'run_id': 'run-1', 'captcha': True}
SEED = """()=>{surplus.push({a:'123 MAIN STREET',c:'Orange',caseNo:'2023-001',owner:'VERIFY ON COMPTROLLER PARTIES TAB',sale:30000,debt:0,claimStage:'Researching',flKey:'FL|Orange|2023-001'});save();}"""

with sync_playwright() as p:
    browser = p.chromium.launch(executable_path=os.environ.get('CHROMIUM_PATH'), args=['--no-sandbox'])
    for width in (375, 1280):
        context = browser.new_context(viewport={'width': width, 'height': 800}, service_workers='block')
        page = context.new_page()
        page.clock.set_fixed_time('2026-12-26T15:00:00Z')
        mock_auth(page)
        errors = []; page.on('pageerror', lambda e: errors.append(str(e)))
        enrichment_patches = []
        def records_api(route):
            if route.request.method == 'PATCH': return route.fulfill(status=204, body='')
            route.fulfill(json=[RECORD, CAPTCHA_RECORD, POLK_RECORD])
        def enrichment_api(route):
            if route.request.method == 'PATCH':
                enrichment_patches.append(route.request.post_data_json); return route.fulfill(status=204, body='')
            route.fulfill(json=[STAGED, CAPTCHA_STAGED, STAGED2])
        page.route('**/rest/v1/fl_surplus_records**', records_api)
        page.route('**/rest/v1/fl_worker_enrichments**', enrichment_api)
        page.goto(base); wait_workspace(page)
        page.evaluate(SEED)
        page.evaluate("go('surplus')")

        # Find Deals: Worker updates pill counts both staged and CAPTCHA rows.
        pill = page.locator('#flPills .fl-pill-worker')
        expect(pill).to_have_text('Worker updates (3)')
        assert page.locator('.fl-deal', has_text='2023-045').count() == 0, 'escheated CAPTCHA row is hidden under the default filter'
        pill.click()
        expect(pill).to_have_attribute('aria-pressed', 'true')
        expect(page.locator('.fl-deal', has_text='2023-045')).to_have_count(1)
        expect(page.locator('.fl-deal', has_text='2023-001')).to_have_count(1)

        # CAPTCHA row: one tap opens the note and guidance, never an apply action.
        page.locator('.fl-deal', has_text='2023-045').get_by_role('button', name='Review CAPTCHA note').click()
        dlg = page.locator('#v7Scan')
        expect(dlg).to_be_visible()
        expect(dlg).to_contain_text('CAPTCHA stopped this check')
        expect(dlg).to_contain_text('nothing to apply')
        assert dlg.locator('#v7ScanApply').count() == 0, 'CAPTCHA rows must not offer apply'
        dlg.get_by_role('button', name='Close').click()
        expect(dlg).to_have_count(0)

        # Staged row on an unsaved record: one tap opens Review & Apply and applies to the clerk record only.
        page.locator('.fl-deal', has_text='2023-099').get_by_role('button', name='Review & Apply worker findings').click()
        expect(dlg).to_be_visible()
        expect(dlg).to_contain_text('Read-only worker evidence')
        expect(dlg.locator('.v7-scan-changes')).to_contain_text('BFI REAL ESTATE 1 LLC')
        dlg.get_by_role('button', name='Apply selected').click()
        expect(dlg).to_have_count(0)
        rec = page.evaluate("window.flClerk.records().find(r=>r.certificate_number==='2023-099')")
        assert rec['previous_owner'] == 'BFI REAL ESTATE 1 LLC' and rec['surplus_balance'] == 25000 and rec['worker_status'] == 'applied', rec
        assert enrichment_patches and enrichment_patches[-1]['status'] == 'applied', enrichment_patches
        expect(page.locator('.fl-deal', has_text='2023-099')).to_have_count(0)  # applied rows leave the worker list
        expect(page.locator('.fl-deal', has_text='2023-001')).to_have_count(1)  # saved staged row stays until reviewed

        # My Pipeline: pill counts saved cases with worker updates, one tap opens the saved-case Review & Apply.
        pipe = page.locator('#fWorkerPill')
        expect(pipe).to_have_text('Worker updates (1)')
        pipe.click()
        expect(pipe).to_have_attribute('aria-pressed', 'true')
        expect(page.locator('#surplusList .lead', has_text='2023-001')).to_have_count(1)
        page.locator('#surplusList .lead', has_text='2023-001').get_by_role('button', name='Review worker findings').click()
        expect(dlg).to_be_visible()
        expect(dlg.locator('.v7-scan-changes')).to_contain_text('BFI REAL ESTATE 1 LLC')
        dlg.get_by_role('button', name='Apply selected').click()
        expect(dlg).to_have_count(0)
        row = page.evaluate("surplus.find(r=>r.caseNo==='2023-001')")
        assert row['owner'] == 'BFI REAL ESTATE 1 LLC' and row['sale'] == 25000, row
        expect(pipe).to_have_text('Worker updates (0)')
        assert errors == [], errors
        context.close()
    browser.close()
print('worker updates mobile ok')
