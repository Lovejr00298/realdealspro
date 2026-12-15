"""Mobile UI and simulated GPS checks; never calls paid APIs or writes remote data."""
import functools
import http.server
import threading
from pathlib import Path
from playwright.sync_api import sync_playwright, expect

root = Path(__file__).resolve().parents[1]
server = http.server.ThreadingHTTPServer(('127.0.0.1', 0), functools.partial(http.server.SimpleHTTPRequestHandler, directory=str(root)))
threading.Thread(target=server.serve_forever, daemon=True).start()
with sync_playwright() as p:
    browser = p.chromium.launch(args=['--no-sandbox'])
    for width in [320, 375, 390, 414]:
        page = browser.new_page(viewport={'width': width, 'height': 820}, service_workers='block')
        errors = []
        page.on('pageerror', lambda e: errors.append(str(e)))
        page.route('**/tile.openstreetmap.org/**', lambda r: r.abort())
        page.route('**/*.supabase.co/**', lambda r: r.abort())
        page.goto(f'http://127.0.0.1:{server.server_port}')
        tour = page.get_by_role('link', name='Skip the tour')
        if tour.is_visible(): tour.click()
        page.evaluate("go('prop-search')")
        page.evaluate("""async () => {
          psResults = [{state:'FL', county:'Pinellas', parcelId:'12-34-56', address:'123 Mobile Test Street', city:'Test', owner:'SIMULATION', mail:'', score:0,
            source:'https://services9.arcgis.com/test/arcgis/rest/services/Parcels/FeatureServer/0/query?f=json', lat:27.9,lng:-82.7}];
          await psRender();
        }""")
        card = page.locator('#psCard0')
        actions = card.locator('.ps-property-actions')
        buttons = actions.locator('button')
        expect(buttons).to_have_count(4)
        bounds = [b.bounding_box() for b in buttons.all()]
        assert abs(bounds[0]['y'] - bounds[1]['y']) < 1
        assert bounds[2]['y'] > bounds[0]['y']
        assert abs(bounds[2]['y'] - bounds[3]['y']) < 1
        for button in buttons.all():
            assert button.evaluate('(b)=>getComputedStyle(b).wordBreak') == 'normal'
            assert button.evaluate('(b)=>getComputedStyle(b).overflowWrap') == 'normal'
            assert button.evaluate('(b)=>b.scrollWidth<=b.clientWidth+1')
            assert button.bounding_box()['height'] >= 44
        link = actions.get_by_role('link', name='Official record')
        expect(link).to_have_attribute('href','https://www.pcpao.gov/quick-search')
        assert link.bounding_box()['width'] >= actions.bounding_box()['width'] - 2
        for state, county in [('FL','Polk'),('FL','Hillsborough'),('FL','Orange'),('NC','Wake'),('GA','Cobb'),('SC','York')]:
            url = page.evaluate('p=>psOfficialRecord(p)', {'state':state,'county':county,'parcelId':'12-34 56','source':'https://services9.arcgis.com/rest/query?f=json'})
            assert url.startswith(('https://','http://')) and 'arcgis' not in url and 'f=json' not in url
            if county == 'Polk': assert 'parcelid=123456' in url
        gps = page.get_by_role('button', name='Center on my location', exact=True)
        expect(gps).to_be_visible()
        assert gps.bounding_box()['width'] == gps.bounding_box()['height'] == 44
        page.evaluate("""() => {
          window.gpsReads = 0; window.nearReads = 0;
          navigator.geolocation.getCurrentPosition = success => { window.gpsReads++; success({coords:{latitude:28.025,longitude:-81.975}}); };
          psNearbyParcels = async (lat,lng) => { window.nearReads++; window.nearCoords=[lat,lng]; return []; };
        }""")
        gps.click()
        expect(page.locator('#psStatus')).to_contain_text('No parcels found here')
        # Leaflet rounds projected pixels and animates panning; allow <2m after it settles.
        page.wait_for_function('psMap.distance(psMap.getCenter(), [28.025,-81.975]) < 2')
        assert page.evaluate('psMap.getZoom()') == 18
        assert page.evaluate('nearCoords') == [28.025,-81.975]
        assert page.evaluate('nearReads') == 1
        expect(gps).to_be_enabled()
        # Permission denial and timeout preserve the current map and allow retry.
        for code, text in [(1,'Location is blocked'),(3,'Could not get your location')]:
            page.evaluate('(code)=>{navigator.geolocation.getCurrentPosition=(ok,fail)=>fail({code});}', code)
            gps.click()
            expect(page.locator('#psStatus')).to_contain_text(text)
            expect(gps).to_be_enabled()
            assert page.evaluate('nearReads') == 1
        assert page.evaluate('document.documentElement.scrollWidth<=innerWidth')
        assert not errors, errors
        print(f'PASS: {width}px two-column cards, full-width official links, GPS centering/refresh, denied/timeout recovery')
        page.close()
    browser.close()
server.shutdown()
