"""Lien & docket audit, ENCUMBERED / ALREADY CLAIMED credit locks, Recommended Approach and claim-packet milestones (mocked backend)."""
import functools, http.server, os, threading
from pathlib import Path
from playwright.sync_api import sync_playwright, expect
from mock_auth import mock_auth, wait_workspace

root = Path(__file__).resolve().parents[1]
shots = Path(os.environ.get('SHOTS', '/tmp/fl-shots')); shots.mkdir(parents=True, exist_ok=True)
server = http.server.ThreadingHTTPServer(('127.0.0.1', 0), functools.partial(http.server.SimpleHTTPRequestHandler, directory=str(root)))
threading.Thread(target=server.serve_forever, daemon=True).start()
base = f'http://127.0.0.1:{server.server_port}'
OR_ROWS = 'MTG 06/02/2009 OR 2001/455 $98,000.00 SUNTRUST MORTGAGE INC\nSAT 08/15/2016 OR 3320/88 SAT OF OR 2001/455 SUNTRUST\nMTG 03/14/2019 OR 4410/1123 $267,750.00 WELLS FARGO BANK NA'

with sync_playwright() as p:
    browser = p.chromium.launch(executable_path=os.environ.get('CHROMIUM_PATH'), args=['--no-sandbox'])
    for width in (375, 1280):
        context = browser.new_context(viewport={'width': width, 'height': 860}, service_workers='block')
        page = context.new_page()
        page.clock.set_fixed_time('2026-12-20T15:00:00Z')
        mock_auth(page)
        errors = []; page.on('pageerror', lambda e: errors.append(str(e)))
        page.on('dialog', lambda d: d.accept())
        patches = []; traces = []
        def fl_api(route):
            req = route.request
            if req.method == 'PATCH': patches.append(req.post_data_json); route.fulfill(status=204, body='')
            elif req.method == 'POST': route.fulfill(status=201, body='')
            else: route.fulfill(json=[])
        page.route('**/rest/v1/fl_surplus_records**', fl_api)
        page.route('**/functions/v1/skip-trace', lambda r: (traces.append(r.request.post_data_json), r.fulfill(json={'phones': [], 'emails': [], 'names': []})))
        page.goto(base); wait_workspace(page)
        page.evaluate("go('surplus')")
        page.get_by_role('button', name='Import Florida Clerk CSV / Excel').click()
        page.select_option('#flCounty', 'Polk')
        page.set_input_files('#flFile', str(root / 'tests' / 'fixtures' / 'polk-audit-sample.csv'))
        expect(page.locator('#flImportStatus')).to_contain_text('Lien & docket pre-check: 0 encumbered, 1 already claimed, 1 need a lien audit.')
        page.click('#flImportRun')
        expect(page.locator('#flImportStatus')).to_contain_text('5 new')
        card = lambda name: page.locator('.fl-deal', has_text=name)

        # Clean trust deal: $74,535.18, $0 open liens -> Direct: you + independent notary (Certification of Trust packet)
        trust = card('MARGARET A DELANEY REVOCABLE TRUST')
        expect(trust).to_have_attribute('data-flag', 'clean')
        expect(trust.locator('.fl-net')).to_contain_text('Est. net surplus $74,535.18 = $74,535.18 − $0.00 unsatisfied liens')
        expect(trust.locator('.fl-approach')).to_contain_text('DIRECT · YOU + INDEPENDENT NOTARY')
        expect(trust.locator('.fl-approach')).to_contain_text('Certification of Trust (Fla. Stat. § 736.1017)')
        trust.locator('.fl-approach summary').click()
        expect(trust.locator('.fl-approach li')).to_have_count(7)
        expect(trust.get_by_role('button', name='Reveal Owner & Phone (1 Credit)')).to_be_visible()
        trust.scroll_into_view_if_needed(); page.screenshot(path=str(shots / f'{width}-a1-trust.png'))

        # Already claimed from the clerk list's Claim Status column
        wren = card('DOUGLAS P WREN')
        expect(wren).to_have_attribute('data-flag', 'claimed')
        expect(wren.locator('.pill.fl-claimed')).to_have_text('ALREADY CLAIMED / COMPETING CLAIM')
        expect(wren.locator('.fl-lock-claimed')).to_contain_text('paid skip trace blocked, no credits used')
        expect(wren.get_by_role('button', name='Reveal Owner & Phone (1 Credit)')).to_have_count(0)
        expect(card('SUNCOAST HOLDINGS LLC').locator('.fl-approach')).to_contain_text('Expedited Filing Priority')
        expect(card('LEONA M PRATT').locator('.fl-approach')).to_contain_text('Direct County Surplus Claim (Fla. Stat. § 197.582)')

        # Encumbered deal: $151,737.58 with an open $267,750 mortgage
        hal = card('ROBERT J HALVORSEN')
        expect(hal.locator('.fl-net')).to_contain_text('Liens not audited yet')
        expect(hal.get_by_role('button', name='Reveal Owner & Phone (1 Credit)')).to_be_visible()
        hal.get_by_role('button', name='Run Lien & Docket Audit').click()
        hal.locator('[data-fl-in=or]').fill(OR_ROWS)
        hal.get_by_role('button', name='Add records & re-run audit').click()
        hal = card('ROBERT J HALVORSEN')
        expect(hal).to_have_attribute('data-flag', 'encumbered')
        expect(hal.locator('.pill.fl-encumbered')).to_have_text('ENCUMBERED — SENIOR LIEN EXCEEDS SURPLUS')
        expect(hal.locator('.fl-net')).to_contain_text('Est. net surplus -$116,012.42 = $151,737.58 − $267,750.00 unsatisfied liens')
        expect(hal.locator('.fl-liens')).to_contain_text('Satisfied (OR 3320/88)')
        expect(hal.locator('.fl-lock-enc')).to_contain_text('ENCUMBERED — paid skip trace locked, no credits used.')
        expect(hal.get_by_role('button', name='Reveal Owner & Phone (1 Credit)')).to_have_count(0)
        expect(hal.locator('.fl-approach')).to_contain_text('Lienholders Paid First')
        assert any(pt.get('liens') and len(pt['liens']) == 3 for pt in patches), patches
        flags = page.locator('.fl-deal').evaluate_all('els=>els.map(e=>e.dataset.flag)')
        assert flags == ['clean', 'clean', 'clean', 'encumbered', 'claimed'], flags
        hal.scroll_into_view_if_needed(); page.screenshot(path=str(shots / f'{width}-a2-encumbered.png'))
        guard = page.evaluate("""async()=>{const b=document.createElement('button');document.body.append(b);Object.assign(b.dataset,{county:'Polk',deed:'2025-0712',owner:'ROBERT J HALVORSEN',mail:'4402 HIGHLAND PARK BLVD, LAKELAND, FL 33813'});const r=await skipTraceOwner(b);return [r,b.nextElementSibling.textContent]}""")
        assert guard[0] is None and 'ENCUMBERED' in guard[1], guard

        # Pipeline: encumbered case card is locked; trust case gets checklist + milestones
        hal.get_by_role('button', name='Add to my cases').click()
        expect(page.locator('#v7Drawer')).to_be_visible()
        page.locator('#v7Drawer header').get_by_role('button', name='Close').click()
        trust.get_by_role('button', name='Add to my cases').click()
        expect(page.locator('#v7Drawer')).to_be_visible()
        page.locator('#v7Drawer header').get_by_role('button', name='Close').click()
        expect(page.locator('#v7Drawer')).not_to_be_visible()
        page.fill('#surplusSearch', '2025-0712'); page.evaluate('render()')
        hcase = page.locator('#surplusList .lead').first
        expect(hcase.locator('.fl-case-lock')).to_contain_text('ENCUMBERED')
        expect(hcase.get_by_role('button', name='Reveal Owner & Phone (1 Credit)')).to_have_count(0)
        expect(hcase.locator('.v7-approach-badge')).to_contain_text('Strategy: ENCUMBERED')
        hcase.scroll_into_view_if_needed(); page.screenshot(path=str(shots / f'{width}-a3-pipeline-locked.png'))
        page.fill('#surplusSearch', '2025-0711'); page.evaluate('render()')
        tcase = page.locator('#surplusList .lead').first
        expect(tcase.locator('.v7-approach-badge')).to_contain_text('Strategy: DIRECT · YOU + INDEPENDENT NOTARY')
        tcase.get_by_role('button', name='Open Deal Details & Strategy →').click()
        drawer = page.locator('#v7Drawer')
        expect(drawer.locator('.v7-approach')).to_contain_text('Who runs it: You (SQPR coordinator)')
        packet = drawer.locator('.fl-packet')
        expect(packet.locator('.fl-checklist li')).to_have_count(7)
        expect(packet).to_contain_text('Certification of Trust (Fla. Stat. § 736.1017)')
        expect(packet).to_contain_text('0 of 7 documents ready')
        packet.get_by_role('button', name='Owner contacted').click()
        expect(drawer.locator('.fl-stage')).to_have_text('Owner contacted')
        boxes = drawer.locator('.fl-checklist input[type=checkbox]')
        for i in range(7): drawer.locator('.fl-checklist input[type=checkbox]').nth(i).check()
        expect(drawer.locator('.fl-packet-out')).to_have_text('All documents ready — moved to Packet compiled.')
        expect(drawer.locator('.fl-stage')).to_have_text('Packet compiled')
        expect(drawer.locator('.fl-mile.done')).to_have_count(3)
        drawer.locator('.fl-packet').scroll_into_view_if_needed(); page.screenshot(path=str(shots / f'{width}-a4-packet.png'))
        drawer.get_by_role('button', name='Claim filed').click()
        expect(drawer.locator('.fl-stage')).to_have_text('Claim filed')
        stage = page.evaluate("surplus.find(s=>s.caseNo==='2025-0711').claimStage"); assert stage == 'Claim filed', stage
        page.keyboard.press('Escape')

        # Manual docket check flips a clean deal to ALREADY CLAIMED; override restores lookups on the encumbered deal
        page.fill('#surplusSearch', ''); page.evaluate('render()')
        pr = card('LEONA M PRATT'); pr.get_by_role('button', name='Run Lien & Docket Audit').click()
        pr.locator('[data-fl-in=docket-kind]').select_option('interpleader'); pr.get_by_role('button', name='Save docket check').click()
        expect(card('LEONA M PRATT')).to_have_attribute('data-flag', 'claimed')
        card('ROBERT J HALVORSEN').get_by_role('button', name='Override lock — I verified the lien is satisfied or subordinate').click()
        expect(card('ROBERT J HALVORSEN').get_by_role('button', name='Reveal Owner & Phone (1 Credit)')).to_be_visible()
        card('ROBERT J HALVORSEN').get_by_role('button', name='Restore lock').click()
        expect(card('ROBERT J HALVORSEN').get_by_role('button', name='Reveal Owner & Phone (1 Credit)')).to_have_count(0)
        assert traces == [], 'no paid lookups'

        page.reload(); wait_workspace(page); page.evaluate("go('surplus')")
        expect(card('ROBERT J HALVORSEN')).to_have_attribute('data-flag', 'encumbered')
        expect(card('LEONA M PRATT')).to_have_attribute('data-flag', 'claimed')
        overflow = page.evaluate('document.documentElement.scrollWidth - window.innerWidth')
        assert overflow <= 1, f'{width}: horizontal overflow {overflow}px'
        assert not errors, errors
        print(f'{width}px ok')
        context.close()
    browser.close()
print('fl-audit-mobile: all checks passed')
