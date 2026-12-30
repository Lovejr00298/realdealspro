"""Deal Details vetting: Scan screenshot / PDF review & apply, split county portals + spelling chips, 30/14/7-day alerts,
property-address credit lock with abbreviations, and the county-named claim packet ZIP (mocked backend; no OpenAI, BatchData or Lob calls)."""
import functools, http.server, json, os, threading, zipfile
from pathlib import Path
from playwright.sync_api import sync_playwright, expect
from mock_auth import mock_auth, wait_workspace

root = Path(__file__).resolve().parents[1]
shots = Path(os.environ.get('SHOTS', '/tmp/fl-shots')); shots.mkdir(parents=True, exist_ok=True)
server = http.server.ThreadingHTTPServer(('127.0.0.1', 0), functools.partial(http.server.SimpleHTTPRequestHandler, directory=str(root)))
threading.Thread(target=server.serve_forever, daemon=True).start()
base = f'http://127.0.0.1:{server.server_port}'
PLACEHOLDER = 'VERIFY ON COMPTROLLER PARTIES TAB'
RECORDS = [
    {'state': 'FL', 'county': 'Orange', 'certificate_number': '2023-001', 'previous_owner': PLACEHOLDER, 'legal_address': '123 MAIN STREET', 'mailing_address': '123 Main St, Orlando, FL 32801',
     'surplus_balance': 160000, 'auction_date': '2026-01-08', 'escheat_deadline': '2027-01-05', 'escheat_estimated': False, 'liens': [], 'docket': [], 'audited_at': '2026-12-01T00:00:00Z', 'probate_cases': [], 'book_pages': []},
    {'state': 'FL', 'county': 'Lake', 'certificate_number': '2023-077', 'previous_owner': 'OTTO V LAND', 'legal_address': '7 ELM ROAD', 'mailing_address': '9 Bay Dr, Tavares, FL 32778',
     'surplus_balance': 30000, 'auction_date': '2026-01-01', 'escheat_deadline': '2026-12-29', 'escheat_estimated': False, 'liens': [], 'docket': [], 'probate_cases': [], 'book_pages': []},
    {'state': 'FL', 'county': 'Pasco', 'certificate_number': '2023-088', 'previous_owner': 'ROSA K LIND', 'legal_address': '9 PINE AVENUE', 'mailing_address': '3 Oak Ln, Dade City, FL 33525',
     'surplus_balance': 41000, 'auction_date': '2026-01-20', 'escheat_deadline': '2027-01-20', 'escheat_estimated': False, 'liens': [], 'docket': [], 'probate_cases': [], 'book_pages': []},
]
SEED = """()=>{surplus.push({a:'123 MAIN STREET',c:'Orange',caseNo:'2023-001',owner:'VERIFY ON COMPTROLLER PARTIES TAB',sale:160000,debt:0,claimStage:'Researching',flKey:'FL|Orange|2023-001'});
surplus.push({a:'9 Pine Avenue',c:'Polk',caseNo:'2025-0999',owner:'ROSA K LIND',sale:40000,debt:5000,mail:'9 PINE AVE., Bartow, FL 33830'});save();}"""
EXTRACT = {'document_types': ['tax_deed_parties', 'overbid', 'official_records'], 'remaining_balance': 151737.58, 'original_overbid': 160000,
           'payouts': [{'payee_type': 'government', 'payee': 'Orange County Tax Collector', 'amount': 3262.42, 'date': '2026-02-01'}, {'payee_type': 'lienholder', 'payee': 'City of Orlando', 'amount': 5000, 'date': ''}],
           'parties': [{'name': 'DEWAYNE R MCDONALD', 'role': 'Titleholder'}, {'name': 'ACME TAX DEED LLC', 'role': 'Buyer'}], 'former_owners': ['DEWAYNE R MCDONALD'],
           'probate_cases': ['2023-CP-001234'], 'deceased_estate': True,
           'records': [{'doc': 'MTG', 'recorded': '2019-03-14', 'book': '4410', 'page': '1123', 'instrument': '', 'amount': 26775, 'party': 'WELLS FARGO BANK NA', 'releases_book': '', 'releases_page': '', 'releases_instrument': ''},
                       {'doc': 'MTG', 'recorded': '2009-06-02', 'book': '2001', 'page': '455', 'instrument': '', 'amount': 98000, 'party': 'SUNTRUST MORTGAGE', 'releases_book': '', 'releases_page': '', 'releases_instrument': ''},
                       {'doc': 'REL', 'recorded': '2016-08-15', 'book': '3320', 'page': '88', 'instrument': '', 'amount': None, 'party': 'SUNTRUST MORTGAGE', 'releases_book': '2001', 'releases_page': '455', 'releases_instrument': ''},
                       {'doc': 'DEED', 'recorded': '2005-01-01', 'book': '700', 'page': '3', 'instrument': '', 'amount': None, 'party': 'MCDONALD', 'releases_book': '', 'releases_page': '', 'releases_instrument': ''}],
           'notes': ''}
SHOT = {'name': 'parties.png', 'mimeType': 'image/png', 'buffer': b'\x89PNG\r\n\x1a\nfake'}
PDF = {'name': 'overbid.pdf', 'mimeType': 'application/pdf', 'buffer': b'%PDF-1.4 fake'}

with sync_playwright() as p:
    browser = p.chromium.launch(executable_path=os.environ.get('CHROMIUM_PATH'), args=['--no-sandbox'])
    for width in (320, 375, 1280):
        context = browser.new_context(viewport={'width': width, 'height': 800}, service_workers='block', accept_downloads=True)
        context.grant_permissions(['clipboard-read', 'clipboard-write'], origin=base)
        context.route('https://or.occompt.com/**', lambda r: r.fulfill(body='<title>Orange tax deed</title>', content_type='text/html'))
        context.route('https://officialrecords.occompt.com/**', lambda r: r.fulfill(body='<title>Orange official records</title>', content_type='text/html'))
        page = context.new_page()
        page.clock.set_fixed_time('2026-12-22T15:00:00Z')
        mock_auth(page)
        page.add_init_script(f"if(!sessionStorage.getItem('seeded')){{localStorage.setItem('rdp_fl_clerk_v1',{json.dumps(json.dumps(RECORDS))});sessionStorage.setItem('seeded','1');}}")
        errors = []; page.on('pageerror', lambda e: errors.append(str(e)))
        dialogs = []; page.on('dialog', lambda d: (dialogs.append(d.message), d.accept()))
        scans = []; traces = []; patches = []; config = {'on': width != 320}
        def scan_api(route):
            body = route.request.post_data_json
            if body.get('action') == 'status': return route.fulfill(json={'configured': config['on']})
            scans.append(body); route.fulfill(json={'model': 'gpt-5.4-mini', 'files': len(body['files']), 'extract': EXTRACT})
        page.route('**/functions/v1/scan-docs', scan_api)
        page.route('**/functions/v1/skip-trace', lambda r: (traces.append(r.request.post_data_json), r.fulfill(json={'phones': [], 'emails': [], 'names': []})))
        page.route('**/rest/v1/fl_surplus_records**', lambda r: (patches.append(r.request.post_data_json) if r.request.method == 'PATCH' else None, r.fulfill(status=204, body='') if r.request.method != 'GET' else r.fulfill(json=[])))
        page.goto(base); wait_workspace(page)

        # Deadline alerts on Florida clerk cards: 14 days -> 14d, 7 days -> 7d, 29 days -> 30d
        page.evaluate("go('surplus')")
        expect(page.locator('.fl-deal', has_text='2023-001').locator('.v7-due-14')).to_have_text('14d ALERT · 14 days left')
        expect(page.locator('.fl-deal', has_text='OTTO V LAND').locator('.v7-due-7')).to_have_text('7d ALERT · 7 days left')
        expect(page.locator('.fl-deal', has_text='ROSA K LIND').locator('.v7-due-30')).to_have_text('30d ALERT · 29 days left')

        page.evaluate(SEED)
        idx = page.evaluate("surplus.findIndex(r=>r.caseNo==='2023-001')")
        page.evaluate(f"v7OpenDeal('surplus',{idx})")
        drawer = page.locator('#v7Drawer')
        expect(drawer.locator('.v7-due-14')).to_have_text('14d ALERT · 14 days left')
        tools = drawer.locator('.v7-tier-tools > button').evaluate_all('b=>b.sort((x,y)=>Number(x.style.order)-Number(y.style.order)).map(x=>x.getAttribute("aria-label")||x.textContent.trim())')
        assert tools[2] == 'Scan screenshot / PDF', tools

        # Split county portals: tax-deed case copies the TDA #; Official Records waits for a real owner name
        portals = drawer.locator('.v7-portals')
        expect(portals.get_by_role('button', name='1. Tax Deed Case (TDA #)')).to_contain_text('Copies 2023-001 · or.occompt.com')
        expect(portals.locator('[data-portal="records"]')).to_contain_text('Owner not identified')
        with context.expect_page() as pop:
            portals.locator('[data-portal="taxDeed"]').click()
        assert pop.value.url == 'https://or.occompt.com/', pop.value.url; pop.value.close()
        assert page.evaluate('navigator.clipboard.readText()') == '2023-001'
        expect(drawer.locator('#v7DrawerMessage')).to_contain_text('Copied 2023-001')

        # Scan screenshot / PDF
        drawer.get_by_role('button', name='Scan screenshot / PDF').click()
        dlg = page.locator('#v7Scan')
        expect(dlg).to_be_visible()
        dlg.locator('#v7ScanFiles').set_input_files([SHOT, PDF])
        if not config['on']:
            expect(dlg.locator('#v7ScanOut')).to_contain_text('AI scanning isn’t connected yet')
            expect(dlg.get_by_role('button', name='Scan files')).to_be_disabled()
            page.screenshot(path=str(shots / f'{width}-v1-scan-not-connected.png'))
            dlg.get_by_role('button', name='Cancel').click()
            expect(drawer).to_be_visible()
            assert scans == []
            config['on'] = True
            drawer.get_by_role('button', name='Scan screenshot / PDF').click()
            dlg.locator('#v7ScanFiles').set_input_files([SHOT, PDF])
        dlg.get_by_role('button', name='Scan files').click()
        expect(dlg.get_by_role('heading', name='Review & Apply')).to_be_visible()
        assert len(scans) == 1 and [f['type'] for f in scans[0]['files']] == ['image/png', 'application/pdf'] and scans[0]['context']['owner'] == PLACEHOLDER
        assert page.evaluate("surplus.find(r=>r.caseNo==='2023-001').owner") == PLACEHOLDER, 'nothing applied before review'
        changes = dlg.locator('[data-scan-change]')
        expect(changes).to_have_count(4)
        expect(dlg.locator('.v7-scan-changes')).to_contain_text(f'{PLACEHOLDER} → DEWAYNE R MCDONALD')
        expect(dlg.locator('.v7-scan-changes')).to_contain_text('$160,000.00 → $151,737.58')
        expect(dlg.locator('.v7-scan-changes')).to_contain_text('Probate 2023-CP-001234 · route DIRECT · YOU + INDEPENDENT NOTARY → ATTORNEY-ASSISTED')
        expect(dlg.locator('.v7-scan-changes')).to_contain_text('1 open ($26,775.00), 1 satisfied/released')
        expect(dlg.locator('.v7-scan-notes')).to_contain_text('Prior payouts: government $3,262.42, lienholder $5,000.00.')
        expect(dlg.locator('.v7-scan-notes')).to_contain_text('Deeds: OR 700/3.')
        page.screenshot(path=str(shots / f'{width}-v2-review.png'), full_page=False)
        dlg.get_by_role('button', name='Apply selected').click()
        expect(dlg).to_have_count(0)
        expect(drawer).to_be_visible()
        expect(drawer.locator('#v7DrawerMessage')).to_contain_text('Scan applied and logged in Case history.')
        expect(drawer.locator('.v7-drawer-body')).to_contain_text('DEWAYNE R MCDONALD')
        row = page.evaluate("surplus.find(r=>r.caseNo==='2023-001')")
        assert row['owner'] == 'DEWAYNE R MCDONALD' and row['sale'] == 151737.58 and row['deceased'] is True and row['probateCase'] == '2023-CP-001234', row
        ev = json.loads(row['eventHistory'])[-1]
        assert ev['action'] == 'County documents scanned' and ev['at'].startswith('2026-12-22') and '2 files scanned' in ev['detail'] and 'government $3,262.42' in ev['detail'], ev
        rec = page.evaluate("window.flClerk.linked(surplus.find(r=>r.caseNo==='2023-001'))")
        assert rec['previous_owner'] == 'DEWAYNE R MCDONALD' and rec['deceased'] is True and rec['surplus_balance'] == 151737.58 and len(rec['liens']) == 3, rec
        assert any(p and p.get('previous_owner') == 'DEWAYNE R MCDONALD' and p.get('surplus_balance') == 151737.58 for p in patches), patches
        expect(drawer.locator('.v7-approach .v7-approach-title .pill')).to_have_text('ATTORNEY-ASSISTED')
        assert drawer.locator('.fl-packet .fl-ap-badge').count() == 0 and drawer.locator('.fl-packet .fl-handler').count() == 0, 'badge and Who runs it appear only under Recommended Approach'

        # Official Records now copies LAST FIRST; spelling chips copy variants
        expect(portals.locator('[data-portal="records"]')).to_contain_text('Copies MCDONALD DEWAYNE · officialrecords.occompt.com')
        with context.expect_page() as pop:
            portals.locator('[data-portal="records"]').click()
        assert pop.value.url == 'https://officialrecords.occompt.com/'; pop.value.close()
        assert page.evaluate('navigator.clipboard.readText()') == 'MCDONALD DEWAYNE'
        chips = portals.locator('.v7-variant')
        for text in ['MCDONALD DEWAYNE R', 'MCDONALD DWAYNE', 'MACDONALD DEWAYNE']: expect(chips.filter(has_text=text).first).to_be_visible()
        chips.filter(has_text='MCDONALD DWAYNE').first.click()
        assert page.evaluate('navigator.clipboard.readText()') == 'MCDONALD DWAYNE'
        if width <= 375:
            for b in portals.locator('button').all(): assert b.bounding_box()['x'] + b.bounding_box()['width'] <= width, 'portal button fits'
            assert page.evaluate('document.documentElement.scrollWidth') <= width
        portals.scroll_into_view_if_needed(); page.screenshot(path=str(shots / f'{width}-v3-portals.png'))

        # Claim packet ZIP: attach a file, require the clerk address, bundle agreement + address + files
        packet = drawer.locator('.fl-packet')
        packet.locator('input[data-fl-attach="id"]').set_input_files([{'name': 'Driver License.jpg', 'mimeType': 'image/jpeg', 'buffer': b'\xff\xd8\xff jpeg'}])
        expect(packet.locator('[data-fl-files="id"] .fl-file')).to_contain_text('Driver License.jpg')
        assert 'this device' not in packet.locator('[data-fl-files="id"]').inner_text(), 'attachment synced to the private cloud bucket, not browser-only storage'
        # v92: Orange now pre-fills the verified clerk mailing address when empty (still editable)
        assert 'Orange County Comptroller' in packet.locator('#flClerkAddr').input_value(), 'verified clerk address pre-filled'
        assert 'P. O. Box 38' in packet.locator('#flClerkAddr').input_value()
        packet.locator('#flClerkAddr').fill('')
        packet.get_by_role('button', name='Download Claim Packet (.zip)').click()
        expect(packet.locator('.fl-zip-out')).to_contain_text('Add the clerk’s mailing address first')
        packet.locator('#flClerkAddr').fill('Orange County Comptroller — Tax Deed Surplus\nP.O. Box 38, Orlando, FL 32802')
        n = len(dialogs)
        with page.expect_download() as dl:
            packet.get_by_role('button', name='Download Claim Packet (.zip)').click()
        assert dl.value.suggested_filename == 'Orange-County-2023-001-Claim-Packet.zip', dl.value.suggested_filename
        assert any('no file attached' in m for m in dialogs[n:]), dialogs
        path = shots / f'{width}-packet.zip'; dl.value.save_as(path)
        z = zipfile.ZipFile(path); assert z.testzip() is None
        names = z.namelist()
        assert names[0] == '00-Clerk-Mailing-Address-and-Checklist.txt' and names[-1] == '02-id-Driver-License.jpg' and z.read(names[-1]) == b'\xff\xd8\xff jpeg', names
        cover = z.read(names[0]).decode()
        assert 'P.O. Box 38, Orlando, FL 32802' in cover and 'ATTORNEY-ASSISTED' in cover and 'Driver License.jpg' in cover and 'MISSING' in cover, cover
        # v94: the pre-filled Claim Worksheet & Cover Sheet rides inside the zip beside the official PDF/agreement
        assert '01-Claim-Worksheet-and-Cover-Sheet.html' in names, names
        ws = z.read('01-Claim-Worksheet-and-Cover-Sheet.html')
        assert b'Claim Worksheet' in ws and b'Independent Notary Option: TIP Notary Specialists' in ws and b'2023-001' in ws, 'worksheet content'
        notary_part = ws[ws.index(b'Independent Notary Option'):]
        assert b'$' not in notary_part, 'no prices in the notary block'
        agreements = [n for n in names if 'Generated-Agreement' in n]
        if agreements: assert b'DEWAYNE R MCDONALD' in z.read(agreements[0])
        else: assert 'Generated agreement not included' in cover, cover
        expect(packet.locator('.fl-zip-out')).to_contain_text('Downloaded Orange-County-2023-001-Claim-Packet.zip')
        assert page.evaluate("JSON.parse(surplus.find(r=>r.caseNo==='2023-001').eventHistory).at(-1).action") == 'Claim packet downloaded'
        assert page.evaluate("settings.clerkAddresses.Orange").endswith('FL 32802')
        packet.scroll_into_view_if_needed(); page.screenshot(path=str(shots / f'{width}-v4-packet.png'))
        page.keyboard.press('Escape')

        # Property-address credit lock: "9 Pine Avenue" vs "9 PINE AVE." never spends a credit
        lind = page.evaluate("surplus.findIndex(r=>r.caseNo==='2025-0999')")
        page.evaluate(f"v7OpenDeal('surplus',{lind})")
        expect(drawer.locator('.v7-due-14, .v7-due-7, .v7-due-30')).to_have_count(0)
        n = len(dialogs)
        drawer.get_by_role('button', name='Reveal contact').click()
        for _ in range(30):
            if any('is the sold property' in m for m in dialogs[n:]): break
            page.wait_for_timeout(150)
        assert traces == [], traces
        assert any('is the sold property' in m for m in dialogs[n:]), dialogs
        assert errors == [], errors
        context.close()
    browser.close()
print('deal vetting mobile ok')
