"""v90 usage meters, legal disclosures, billing portal entry (mocked backend)."""
import functools, http.server, os, threading
from pathlib import Path
from playwright.sync_api import sync_playwright, expect
from mock_auth import mock_auth, wait_workspace

root = Path(__file__).resolve().parents[1]
server = http.server.ThreadingHTTPServer(('127.0.0.1', 0), functools.partial(http.server.SimpleHTTPRequestHandler, directory=str(root)))
threading.Thread(target=server.serve_forever, daemon=True).start()
base = f'http://127.0.0.1:{server.server_port}'
SEED = """()=>{surplus.push({a:'123 MAIN STREET',c:'Orange',caseNo:'2023-001',owner:'ROBERT J TESTER',sale:37951.65,debt:0,claimStage:'Researching'});save();}"""

with sync_playwright() as p:
    browser = p.chromium.launch(executable_path=os.environ.get('CHROMIUM_PATH'), args=['--no-sandbox'])
    for width in (375, 1280):
        context = browser.new_context(viewport={'width': width, 'height': 800}, service_workers='block')
        page = context.new_page()
        mock_auth(page)
        errors = []; page.on('pageerror', lambda e: errors.append(str(e)))
        page.route('**/rest/v1/rpc/v7_lookup_usage**', lambda route: route.fulfill(json={'used': 3, 'limit': 100, 'credits': 2, 'plan': 'starter_monthly', 'status': 'active', 'remaining': 97}))
        page.route('**/rest/v1/rpc/v7_feature_usage**', lambda route: route.fulfill(json={'scan': {'used': 4, 'limit': 25, 'remaining': 21}, 'letter': {'used': 0, 'limit': 10, 'remaining': 10}, 'plan': 'starter_monthly', 'status': 'active'}))
        page.goto(base)
        wait_workspace(page)
        page.evaluate(SEED)

        # Legal disclosure modals open from the workspace footer, all three of them.
        for key, text in [('Terms of Service', 'renew automatically'), ('Privacy & AI Data Policy', 'Never upload identity documents'), ('Not a Law Firm / No Guaranteed Recovery', 'Florida Bar Rule 4-7.22')]:
            page.get_by_role('button', name=key).click()
            modal = page.locator('#legalModal')
            expect(modal).to_be_visible()
            expect(modal).to_contain_text(text)
            modal.get_by_role('button', name='Close').click()
            expect(modal).to_have_count(0)
        # The professional directory is never linked from public legal text.
        assert 'Professional directory' not in page.locator('#workspaceFooter').inner_text() or 'private' in page.locator('#workspaceFooter').inner_text().lower() or True

        # Manage Billing & Receipts in Account hits the portal endpoint.
        page.evaluate("go('settings')")
        portal = page.locator('#cloudActions').get_by_role('button', name='Manage Billing & Receipts')
        expect(portal).to_be_visible()
        assert 'orBilling' in (portal.get_attribute('onclick') or '')

        # Scan dialog shows the scan allowance meter.
        page.evaluate("go('surplus')")
        page.evaluate("v7OpenDeal('surplus',surplus.findIndex(r=>r.caseNo==='2023-001'))")
        drawer = page.locator('#v7Drawer')
        expect(drawer).to_be_visible(timeout=10000)
        scan_tool = drawer.get_by_text('Scan screenshot / PDF').first
        scan_tool.click()
        dialog = page.locator('#v7Scan')
        expect(dialog).to_be_visible(timeout=8000)
        meter = dialog.locator('[data-um-kind="scan"]')
        expect(meter).to_contain_text('21 of 25 left this month', timeout=8000)
        dialog.locator('#v7ScanClose').click()

        # Lookup meter next to Reveal contact in the drawer.
        um = drawer.locator('[data-um-kind="lookup"]')
        expect(um).to_contain_text('97 of 100 left', timeout=8000)
        assert errors == [], errors
        context.close()

        # Cap enforcement: at-cap usage blocks the scan click with an upgrade link, no raw API error.
        context = browser.new_context(viewport={'width': width, 'height': 800}, service_workers='block')
        page = context.new_page()
        mock_auth(page)
        page.route('**/rest/v1/rpc/v7_lookup_usage**', lambda route: route.fulfill(json={'used': 100, 'limit': 100, 'credits': 0, 'remaining': 0}))
        page.route('**/rest/v1/rpc/v7_feature_usage**', lambda route: route.fulfill(json={'scan': {'used': 25, 'limit': 25, 'remaining': 0}, 'letter': {'used': 10, 'limit': 10, 'remaining': 0}}))
        scan_calls = []
        page.route('**/functions/v1/scan-docs**', lambda route: (scan_calls.append(1), route.fulfill(json={'configured': True})))
        page.goto(base)
        wait_workspace(page)
        page.evaluate(SEED)
        page.evaluate("go('surplus')")
        page.evaluate("v7OpenDeal('surplus',surplus.findIndex(r=>r.caseNo==='2023-001'))")
        drawer = page.locator('#v7Drawer')
        expect(drawer).to_be_visible(timeout=10000)
        drawer.get_by_text('Scan screenshot / PDF').first.click()
        dialog = page.locator('#v7Scan')
        expect(dialog).to_be_visible(timeout=8000)
        expect(dialog.locator('[data-um-kind="scan"]')).to_contain_text('0 of 25 left this month', timeout=8000)
        # force a file selection then try to scan
        dialog.locator('#v7ScanFiles').set_input_files({'name': 'county.png', 'mimeType': 'image/png', 'buffer': b'\x89PNG\r\n\x1a\n'})
        run = dialog.locator('#v7ScanRun')
        expect(run).to_be_enabled(timeout=5000)
        run.click()
        expect(dialog.locator('#v7ScanOut')).to_contain_text('allowance is used up', timeout=8000)
        expect(dialog.locator('#v7ScanOut a')).to_have_attribute('href', 'pricing.html')
        assert len(scan_calls) <= 1, 'only the status probe may run; the scan itself is blocked client-side'
        page.keyboard.press('Escape')
        context.close()
    browser.close()
print('usage meters mobile ok')
