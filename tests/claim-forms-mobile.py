"""Official Claim Form library: seeded slots, private-storage upload, auto-attach into the claim packet ZIP,
statewide fallback metadata, plus the v86 Deal Details cleanup pass (mocked backend; no real cloud calls)."""
import functools, http.server, json, os, threading, zipfile
from pathlib import Path
from playwright.sync_api import sync_playwright, expect
from mock_auth import mock_auth, wait_workspace

root = Path(__file__).resolve().parents[1]
shots = Path(os.environ.get('SHOTS', '/tmp/fl-shots')); shots.mkdir(parents=True, exist_ok=True)
server = http.server.ThreadingHTTPServer(('127.0.0.1', 0), functools.partial(http.server.SimpleHTTPRequestHandler, directory=str(root)))
threading.Thread(target=server.serve_forever, daemon=True).start()
base = f'http://127.0.0.1:{server.server_port}'
SEED_ROWS = [
    {'id': 1, 'owner_id': None, 'state': 'FL', 'county': 'Orange', 'claim_type': 'tax_deed', 'path': None, 'source_url': 'https://www.occompt.com', 'last_verified': None, 'uploaded_at': None, 'note': 'Orange does not publish a blank county-wide surplus claim form.'},
    {'id': 2, 'owner_id': None, 'state': 'FL', 'county': 'Leon', 'claim_type': 'tax_deed', 'path': None, 'source_url': 'https://www.leonclerk.com', 'last_verified': None, 'uploaded_at': None, 'note': 'Leon County Clerk tax deed surplus.'},
    {'id': 3, 'owner_id': None, 'state': 'AL', 'county': 'STATEWIDE', 'claim_type': 'tax_deed', 'path': None, 'source_url': 'https://www.revenue.alabama.gov', 'last_verified': None, 'uploaded_at': None, 'note': 'Alabama statewide excess-proceeds form ADV-LD-PR.'},
    {'id': 4, 'owner_id': None, 'state': 'NC', 'county': 'STATEWIDE', 'claim_type': 'foreclosure', 'path': None, 'source_url': 'https://www.nccourts.gov', 'last_verified': None, 'uploaded_at': None, 'note': 'North Carolina has no blank county surplus form: attorney-filed Superior Court special proceeding.'},
    {'id': 5, 'owner_id': 'owner0000-0000-0000-0000-000000000000', 'state': 'FL', 'county': 'Polk', 'claim_type': 'tax_deed', 'path': 'owner0000-0000-0000-0000-000000000000/FL/Polk/tax_deed.pdf', 'source_url': 'https://www.polkcountyclerk.net', 'last_verified': '2026-12-01', 'uploaded_at': '2026-12-01T00:00:00Z', 'note': 'Blank clerk tax deed surplus claim form.', 'is_global_catalog': True},
]
RECORDS = [
    {'state': 'FL', 'county': 'Orange', 'certificate_number': '2023-001', 'previous_owner': 'ROBERT J TESTER', 'legal_address': '123 MAIN STREET', 'mailing_address': '9 Bay Dr, Orlando, FL 32801',
     'surplus_balance': 37951.65, 'auction_date': '2026-01-08', 'escheat_deadline': '2027-01-05', 'escheat_estimated': False, 'liens': [], 'docket': [], 'audited_at': '2026-12-01T00:00:00Z', 'probate_cases': [], 'book_pages': []},
    {'state': 'FL', 'county': 'Orange', 'certificate_number': '2020-500', 'previous_owner': 'MARY OLD CASE', 'legal_address': '5 OLD ROAD', 'mailing_address': '',
     'surplus_balance': 12000, 'auction_date': '2024-01-08', 'escheat_deadline': '2025-01-05', 'escheat_estimated': False, 'liens': [], 'docket': [], 'probate_cases': [], 'book_pages': []},
]
SEED = """()=>{surplus.push({a:'123 MAIN STREET',c:'Orange',caseNo:'2023-001',owner:'ROBERT J TESTER',sale:37951.65,debt:0,claimStage:'Researching',flKey:'FL|Orange|2023-001'});
surplus.push({a:'5 OLD ROAD',c:'Orange',caseNo:'2020-500',owner:'MARY OLD CASE',sale:12000,debt:0,claimStage:'Researching',flKey:'FL|Orange|2020-500'});save();}"""
FORM_BYTES = b'%PDF-1.4 official orange claim form fake'

with sync_playwright() as p:
    browser = p.chromium.launch(executable_path=os.environ.get('CHROMIUM_PATH'), args=['--no-sandbox'])
    for width in (375, 1280):
        context = browser.new_context(viewport={'width': width, 'height': 800}, service_workers='block', accept_downloads=True)
        page = context.new_page()
        page.clock.set_fixed_time('2026-12-26T15:00:00Z')
        mock_auth(page)
        errors = []; page.on('pageerror', lambda e: errors.append(str(e)))
        lib = [dict(r) for r in SEED_ROWS]; posts = []
        def lib_api(route):
            req = route.request
            if req.method == 'GET':
                return route.fulfill(json=lib)
            body = req.post_data_json
            if req.method == 'POST':
                posts.append(body)
                row = dict(body); row['id'] = 100 + len(lib); lib.append(row)
                return route.fulfill(json=body)
            if req.method == 'PATCH':
                for r in lib:
                    if str(r.get('id')) in req.url or body is None: pass
                import urllib.parse as up
                q = up.parse_qs(up.urlparse(req.url).query)
                rid = (q.get('id', [''])[0] or '').replace('eq.', '')
                for r in lib:
                    if str(r['id']) == rid: r.update(body)
                return route.fulfill(status=204, body='')
            route.fulfill(json=[])
        page.route('**/rest/v1/claim_form_library**', lib_api)
        page.route('**/rest/v1/fl_surplus_records**', lambda r: r.fulfill(status=204, body='') if r.request.method != 'GET' else r.fulfill(json=[]))
        page.add_init_script(f"if(!sessionStorage.getItem('seeded')){{localStorage.setItem('rdp_fl_clerk_v1',{json.dumps(json.dumps(RECORDS))});sessionStorage.setItem('seeded','1');}}")
        page.goto(base); wait_workspace(page)
        page.evaluate(SEED)

        # Library in Documents: seeded slots, notes, upload states
        page.evaluate("go('contracts')")
        box = page.locator('#claimFormLibrary')
        expect(box).to_be_visible()
        expect(box).to_contain_text('Orange County · Tax deed surplus')
        expect(box).to_contain_text('ADV-LD-PR')
        expect(box).to_contain_text('attorney-filed Superior Court special proceeding')
        expect(box.locator('.pill.cold').first).to_have_text('No PDF yet')
        assert box.locator('.cf-slot').count() == 5
        polk = box.locator('.cf-slot', has_text='Polk County')
        expect(polk.locator('.cf-catalog-pill')).to_have_text('Shared catalog')
        expect(polk).to_contain_text('shared with all subscribers')
        assert polk.locator('input[type=file]').count() == 1, 'subscribers can still override a catalog form for their own account'
        assert box.locator('[data-cf-share]').count() == 0, 'non-admin subscribers never see the catalog share toggle'
        # Upload the official Orange PDF into the private bucket
        orange = box.locator('.cf-slot', has_text='Orange County')
        orange.locator('input[type=file]').set_input_files({'name': 'orange-claim.pdf', 'mimeType': 'application/pdf', 'buffer': FORM_BYTES})
        expect(box.locator('.cf-out')).to_contain_text('uploaded', timeout=8000)
        expect(orange.locator('.pill.surplus')).to_have_text('PDF uploaded')
        assert posts and posts[0]['state'] == 'FL' and posts[0]['county'] == 'Orange' and posts[0]['claim_type'] == 'tax_deed' and posts[0]['path'].endswith('/FL/Orange/tax_deed.pdf'), posts
        assert posts[0]['owner_id'] == '00000000-0000-0000-0000-000000000001'
        # Overriding a shared catalog slot POSTs a new subscriber-owned row instead of patching the owner's row
        polk.locator('input[type=file]').set_input_files({'name': 'polk-mine.pdf', 'mimeType': 'application/pdf', 'buffer': FORM_BYTES})
        expect(box.locator('.cf-out')).to_contain_text('uploaded', timeout=8000)
        assert posts[-1]['county'] == 'Polk' and posts[-1]['owner_id'] == '00000000-0000-0000-0000-000000000001' and posts[-1]['path'].endswith('/FL/Polk/tax_deed.pdf'), posts[-1]
        assert 'is_global_catalog' not in posts[-1] or not posts[-1]['is_global_catalog']
        # Verification date editor persists
        orange.locator('input[type=date]').fill('2026-12-20')
        orange.locator('input[type=date]').blur()
        page.wait_for_timeout(400)
        # + Add claim form slot persists a custom slot alongside the seeds
        posts_before = len(posts)
        box.locator('.cf-add summary').click()
        box.locator('#cfAddState').fill('FL')
        box.locator('#cfAddCounty').fill('leon')
        box.locator('#cfAddType').select_option('foreclosure')
        box.locator('#cfAddSource').fill('https://leonclerk.com/forms')
        box.get_by_role('button', name='Add slot').click()
        expect(box.locator('.cf-out')).to_contain_text('slot added', timeout=8000)
        expect(box.locator('.cf-slot', has_text='Leon County · Foreclosure surplus')).to_have_count(1)
        assert len(posts) == posts_before + 1 and posts[-1]['county'] == 'Leon' and posts[-1]['claim_type'] == 'foreclosure' and posts[-1]['source_url'] == 'https://leonclerk.com/forms', posts[-1]
        # Duplicate slot is refused without a POST
        box.locator('.cf-add summary').click()
        box.locator('#cfAddState').fill('FL')
        box.locator('#cfAddCounty').fill('Leon')
        box.locator('#cfAddType').select_option('foreclosure')
        box.get_by_role('button', name='Add slot').click()
        expect(box.locator('.cf-out')).to_contain_text('already exists')
        assert len(posts) == posts_before + 1
        page.screenshot(path=str(shots / f'{width}-cf-1-library.png'))

        # Case packet: official form chip auto-attached in the affidavit slot
        idx = page.evaluate("surplus.findIndex(r=>r.caseNo==='2023-001')")
        page.evaluate(f"v7OpenDeal('surplus',{idx})")
        drawer = page.locator('#v7Drawer')
        expect(drawer.locator('.fl-official-form')).to_contain_text('Official-Claim-Form-Orange.pdf', timeout=8000)
        expect(drawer.locator('.fl-official-form')).to_contain_text('auto-attached')
        assert drawer.locator('.fl-attach-row', has_text='Official-Claim-Form').count() >= 1
        # Cleanup pass: no duplicate badge/handler under Claim Packet Checklist
        assert drawer.locator('.fl-packet .fl-ap-badge').count() == 0
        assert drawer.locator('.fl-packet .fl-handler').count() == 0
        expect(drawer.locator('.v7-approach .v7-approach-title .pill').first).to_be_visible()
        # Currency values stay on one line
        ws = page.evaluate("getComputedStyle(document.querySelector('#v7Drawer .v7-math b')).whiteSpace")
        tn = page.evaluate("getComputedStyle(document.querySelector('#v7Drawer .v7-math b')).fontVariantNumeric")
        assert ws == 'nowrap' and 'tabular-nums' in tn, (ws, tn)
        # ZIP includes the official PDF bytes
        packet = drawer.locator('.fl-packet')
        packet.locator('#flClerkAddr').fill('Orange County Comptroller\nP.O. Box 38, Orlando, FL 32802')
        page.on('dialog', lambda d: d.accept())
        with page.expect_download() as dl:
            packet.get_by_role('button', name='Download Claim Packet (.zip)').click()
        path = shots / f'{width}-cf-packet.zip'; dl.value.save_as(path)
        z = zipfile.ZipFile(path); assert z.testzip() is None
        names = z.namelist()
        official = [n for n in names if 'Official-Claim-Form-Orange' in n]
        assert official and z.read(official[0]) == FORM_BYTES, names
        cover = z.read(names[0]).decode()
        aff_line = [l for l in cover.splitlines() if 'claim form' in l.lower()]
        assert aff_line and 'MISSING' not in aff_line[0], aff_line
        page.screenshot(path=str(shots / f'{width}-cf-2-chip.png'))
        page.keyboard.press('Escape')

        # Escheated case: pill shows County window ended, not Deadline not verified
        idx2 = page.evaluate("surplus.findIndex(r=>r.caseNo==='2020-500')")
        page.evaluate(f"v7OpenDeal('surplus',{idx2})")
        expect(drawer.locator('.v7-drawer-body .pill.cold').first).to_have_text('County window ended')
        assert 'Deadline not verified' not in drawer.locator('.v7-drawer-body').inner_text()
        page.screenshot(path=str(shots / f'{width}-cf-3-window-ended.png'))
        assert not errors, errors
        context.close()
    browser.close()

# The loop-back button is never injected into the drawer copy of concierge controls
concierge_src = (root / 'concierge.js').read_text()
assert "ctl.querySelector('.concierge-inspect')?.remove()" in concierge_src
print('claim forms mobile ok')
