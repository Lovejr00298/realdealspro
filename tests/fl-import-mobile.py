"""Florida clerk importer end to end with mocked Supabase, BatchData and Google Sheets (no live traffic)."""
import functools, http.server, json, os, threading
from pathlib import Path
from playwright.sync_api import sync_playwright, expect
from mock_auth import mock_auth, wait_workspace

root = Path(__file__).resolve().parents[1]
fixtures = root / 'tests' / 'fixtures'
shots = Path(os.environ.get('SHOTS', '/tmp/fl-shots')); shots.mkdir(parents=True, exist_ok=True)
server = http.server.ThreadingHTTPServer(('127.0.0.1', 0), functools.partial(http.server.SimpleHTTPRequestHandler, directory=str(root)))
threading.Thread(target=server.serve_forever, daemon=True).start()
base = f'http://127.0.0.1:{server.server_port}'
HOOK = 'https://script.google.com/macros/s/MOCK-TRACKER/exec'

with sync_playwright() as p:
    browser = p.chromium.launch(executable_path=os.environ.get('CHROMIUM_PATH'), args=['--no-sandbox'])
    for width in (375, 1280):
        context = browser.new_context(viewport={'width': width, 'height': 860}, service_workers='block')
        context.grant_permissions(['clipboard-read', 'clipboard-write'], origin=base)
        page = context.new_page()
        page.clock.set_fixed_time('2026-12-20T15:00:00Z')
        mock_auth(page)
        errors = []; page.on('pageerror', lambda e: errors.append(str(e)))
        page.on('dialog', lambda d: d.accept())
        db = {}; upserts = []; patches = []; traces = []; hooks = []

        def fl_api(route):
            req = route.request
            if req.method == 'POST':
                assert 'on_conflict=owner_id,state,county,certificate_number' in req.url
                rows = req.post_data_json; upserts.append(len(rows))
                for r in rows:
                    assert r['state'] == 'FL' and 'skip_traced' not in r and 'contacts' not in r
                    db[(r['county'], r['certificate_number'])] = {**db.get((r['county'], r['certificate_number']), {}), **r}
                route.fulfill(status=201, body='')
            elif req.method == 'PATCH':
                patches.append(req.post_data_json); route.fulfill(status=204, body='')
            else:
                route.fulfill(json=[])
        page.route('**/rest/v1/fl_surplus_records**', fl_api)

        def trace_api(route):
            body = route.request.post_data_json; traces.append(body)
            route.fulfill(json={'phones': [{'number': '8505550100', 'type': 'Mobile', 'dnc': False}], 'emails': ['owner@example.invalid'], 'names': [body.get('name', '').upper()], 'people': [], 'matched': 1})
        page.route('**/functions/v1/skip-trace', trace_api)
        page.route(HOOK, lambda r: (hooks.append(json.loads(r.request.post_data)), r.fulfill(status=200, body='ok')))

        page.goto(base); wait_workspace(page)
        # Google Sheets sync settings
        page.evaluate("go('settings')")
        page.locator('#flSheetsBox > summary').click()
        page.fill('#flSheetsUrl', HOOK); page.check('#flSheetsOn'); page.click('#flSheetsSave')
        expect(page.locator('#flSheetsStatus')).to_contain_text('will be sent')

        page.evaluate("go('surplus')")
        btn = page.get_by_role('button', name='Import Florida Clerk CSV / Excel')
        expect(btn).to_be_visible(); btn.click()
        opts = page.locator('#flCounty option').all_inner_texts()
        assert opts[1:10] == ['Polk', 'Leon', 'Hillsborough', 'Orange', 'Osceola', 'Lake', 'Duval', 'Pasco', 'Pinellas'], opts[:10]
        assert len(opts) == 68, len(opts)

        # 1. Leon 49-row list
        page.select_option('#flCounty', 'Leon')
        page.set_input_files('#flFile', str(fixtures / 'leon-clerk-surplus-49.csv'))
        expect(page.locator('#flImportStatus')).to_contain_text('49 rows ready for Leon')
        expect(page.locator('.fl-map')).to_contain_text('State Notification Date')
        page.screenshot(path=str(shots / f'{width}-1-mapping.png'), full_page=False)
        page.click('#flImportRun')
        expect(page.locator('#flImportStatus')).to_contain_text('49 new, 0 updated, saved to your account')
        assert sum(upserts) == 49 and len(db) == 49
        assert len(hooks) == 1 and hooks[0]['tracker'].startswith('SQPR EquitySurplusPro')
        sent = hooks[0]['deals']; assert sent and all(d['surplus_balance'] >= 10000 and d['status'] in ('ACTIVE_COUNTY', 'URGENT_COUNTY') for d in sent)
        expect(page.locator('#flImportStatus')).to_contain_text(f'Sent {len(sent)} active deals')

        cards = page.locator('.fl-deal')
        statuses = cards.evaluate_all('els=>els.map(e=>e.dataset.status)')
        assert 'ESCHEATED_TO_STATE' not in statuses and {'ACTIVE_COUNTY', 'URGENT_COUNTY'} <= set(statuses), statuses
        amounts = cards.evaluate_all("els=>els.map(e=>Number(e.querySelector('.fl-amt').textContent.replace(/[$,]/g,'')))")
        assert amounts == sorted(amounts, reverse=True), amounts
        expect(page.locator('.fl-deal[data-status=URGENT_COUNTY] .pill.fl-urgent').first).to_contain_text('URGENT_COUNTY · county window closes in')
        expect(page.locator('.fl-deal[data-status=ACTIVE_COUNTY] .pill.fl-active').first).to_contain_text('Fla. Stat. § 197.582 active county claim')
        escheated = int(page.locator('#flEscheatedCount').inner_text()); assert escheated > 0
        page.screenshot(path=str(shots / f'{width}-2-leon-sorted.png'))
        page.check('#flShowEscheated')
        expect(page.locator('.fl-deal[data-status=ESCHEATED_TO_STATE]')).to_have_count(escheated)
        expect(page.locator('.fl-deal[data-status=ESCHEATED_TO_STATE] .pill.fl-escheated').first).to_have_text('Past County Window — Verify on FLTreasureHunt.gov + Ch. 717 Fee Rules')
        assert cards.last.get_attribute('data-status') == 'ESCHEATED_TO_STATE'
        page.uncheck('#flShowEscheated')

        # 2. Re-import: upsert updates without duplicates or a second webhook post
        page.select_option('#flCounty', 'Leon'); page.set_input_files('#flFile', str(fixtures / 'leon-clerk-surplus-49.csv'))
        expect(page.locator('#flImportStatus')).to_contain_text('49 rows ready'); page.click('#flImportRun')
        expect(page.locator('#flImportStatus')).to_contain_text('0 new, 49 updated')
        assert len(db) == 49 and len(hooks) == 1

        # 3. Central Florida alternate headers, no State Notification Date
        page.select_option('#flCounty', 'Orange'); page.set_input_files('#flFile', str(fixtures / 'central-fl-alt-headers.csv'))
        expect(page.locator('#flImportStatus')).to_contain_text('5 deadlines estimated from the auction date')
        expect(page.locator('.fl-map')).to_contain_text('auction date + 365 days (Est.)')
        page.click('#flImportRun')
        expect(page.locator('#flImportStatus')).to_contain_text('5 new')
        expect(page.locator('.fl-pill[aria-pressed=true]')).to_contain_text('Orange (5)')
        expect(page.locator('#flPills .fl-pill')).to_have_count(4)  # All + 2 counties + Worker updates
        expect(cards).to_have_count(4)
        expect(cards.locator('.pill.fl-est')).to_have_count(4)
        briggs = page.locator('.fl-deal', has_text='ESTATE OF HOMER D BRIGGS')
        expect(briggs).to_have_attribute('data-status', 'URGENT_COUNTY')
        expect(briggs.locator('.fl-entity')).to_contain_text('ESTATE')
        expect(briggs.get_by_role('button', name='Copy probate case 19-CP-2211')).to_be_visible()
        expect(briggs).to_contain_text('County window ends Feb 3, 2027')
        okafor = page.locator('.fl-deal', has_text='LINDA K OKAFOR')
        expect(okafor.locator('.fl-lock')).to_contain_text('Property-address skip trace locked — no credits used')
        expect(okafor.get_by_role('button', name='Reveal Owner & Phone (1 Credit)')).to_have_count(0)
        okafor.locator('.fl-unlock > summary').click()
        expect(okafor.get_by_role('button', name='Find strict full-name + middle-initial matches (free)')).to_be_visible()
        page.screenshot(path=str(shots / f'{width}-3-orange-locked.png'), full_page=False)
        okafor.locator('[data-fl-in=mail]').fill('930 Kaley Avenue, Orlando, FL 32806'); okafor.get_by_role('button', name='Use this mailing address').click()
        expect(okafor.locator('.fl-lock-out')).to_contain_text('sold property')
        okafor.locator('[data-fl-in=rep-name]').fill('ANNE M OKAFOR'); okafor.locator('[data-fl-in=rep-mail]').fill('15 Lake Ave, Winter Park, FL 32789')
        okafor.get_by_role('button', name='Use representative').click()
        okafor = page.locator('.fl-deal', has_text='LINDA K OKAFOR')
        expect(okafor.locator('.fl-route')).to_contain_text('Probate personal representative: 15 Lake Ave, Winter Park, FL 32789 · name: ANNE M OKAFOR')
        assert traces == []

        # 4. Leon card: parser fields, copy helper, offsite routing, one paid reveal only
        page.locator('#flPills .fl-pill', has_text='Leon').click()
        m = page.locator('.fl-deal', has_text='CARRIEMAE G MARQUESS')
        expect(m.locator('.fl-entity')).to_contain_text('INDIVIDUAL')
        expect(m.get_by_role('button', name='Copy probate case 10-CP-113')).to_be_visible()
        expect(m.get_by_role('button', name='Copy book and page OR 1081/440')).to_be_visible()
        expect(m.locator('.pill.fl-offsite')).to_be_visible()
        expect(m.locator('.fl-route')).to_contain_text('Offsite mailing address from the clerk list: 111-A YOUNG ST, TALLAHASSEE, FL 32301')
        m.get_by_role('button', name='Copy Last-First Search Name').click()
        assert page.evaluate('navigator.clipboard.readText()') == 'MARQUESS CARRIEMAE'
        m.get_by_role('button', name='Copy book and page OR 1081/440').click()
        assert page.evaluate('navigator.clipboard.readText()') == 'OR 1081/440'
        page.screenshot(path=str(shots / f'{width}-4-marquess-card.png'))
        m.get_by_role('button', name='Reveal Owner & Phone (1 Credit)').click()
        expect(m.get_by_role('button', name='Owner Unlocked — View Contacts')).to_be_visible()
        assert len(traces) == 1 and traces[0]['street'] == '111-A YOUNG ST' and traces[0]['zip'] == '32301', traces
        assert any(pt.get('skip_traced') is True and pt['contacts']['phones'] for pt in patches)
        expect(m.locator('.fl-contacts')).to_contain_text('(850) 555-0100')
        m.get_by_role('button', name='Add to my cases').click()
        expect(m.get_by_role('button', name='In my cases')).to_be_disabled()
        expect(page.locator('#v7Drawer')).to_be_visible()
        page.locator('#v7Drawer header').get_by_role('button', name='Close').click()
        expect(page.locator('#v7Drawer')).not_to_be_visible()

        # 5. Add a different offsite lead first, reveal from the pipeline case card, then confirm no double spend
        q = page.locator('.fl-deal', has_text='QUINCY').first
        cert = q.get_attribute('data-fl-key').split('|')[2]
        q.get_by_role('button', name='Add to my cases').click()
        page.locator('#v7Drawer header').get_by_role('button', name='Close').click()
        expect(page.locator('#v7Drawer')).not_to_be_visible()
        page.fill('#surplusSearch', cert); page.evaluate('render()')
        case = page.locator('#surplusList .lead').first
        case.get_by_role('button', name='Reveal Owner & Phone (1 Credit)').click()
        expect(case.get_by_role('button', name='Owner Unlocked — View Contacts')).to_be_visible()
        assert len(traces) == 2
        expect(page.locator(f'.fl-deal[data-fl-key="FL|Leon|{cert}"]').get_by_role('button', name='Owner Unlocked — View Contacts')).to_be_visible()
        page.fill('#surplusSearch', '2021-3000'); page.evaluate('render()')
        mcase = page.locator('#surplusList .lead').first
        expect(mcase.get_by_role('button', name='Owner Unlocked — View Contacts')).to_be_visible()
        expect(mcase.get_by_role('button', name='Reveal Owner & Phone (1 Credit)')).to_have_count(0)
        mcase.get_by_role('button', name='Owner Unlocked — View Contacts').click()
        expect(mcase.locator('.skipResult')).to_contain_text('No credit is used')
        guard = page.evaluate("""async()=>{const b=document.createElement('button');document.body.append(b);Object.assign(b.dataset,{county:'Leon',deed:'2021-3000',owner:'CARRIEMAE G MARQUESS',mail:'111-A YOUNG ST, TALLAHASSEE, FL 32301'});const r=await skipTraceOwner(b);const t=b.nextElementSibling.textContent;b.nextElementSibling.remove();b.remove();return [r,t]}""")
        assert guard[0] is None and 'already unlocked' in guard[1], guard
        assert len(traces) == 2, 'no double charge'
        page.fill('#surplusSearch', ''); page.evaluate('render()')
        page.locator('#flDeals').scroll_into_view_if_needed()
        page.screenshot(path=str(shots / f'{width}-5-unlocked.png'))

        # 6. Persistence after reload
        page.reload(); wait_workspace(page); page.evaluate("go('surplus')")
        expect(page.locator('#flPills .fl-pill')).to_have_count(4)  # All + 2 counties + Worker updates
        page.locator('#flPills .fl-pill', has_text='Leon').click()
        expect(page.locator('.fl-deal', has_text='CARRIEMAE G MARQUESS').get_by_role('button', name='Owner Unlocked — View Contacts')).to_be_visible()
        overflow = page.evaluate('document.documentElement.scrollWidth - window.innerWidth')
        assert overflow <= 1, f'{width}: horizontal overflow {overflow}px'
        assert not errors, errors
        print(f'{width}px ok · {len(sent)} Sheets deals · {len(traces)} paid lookups')
        context.close()
    browser.close()
print('fl-import-mobile: all checks passed')
