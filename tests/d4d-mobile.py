"""Mobile UI and simulated GPS checks; never calls paid APIs or writes remote data."""
import os
import functools
import http.server
import threading
from pathlib import Path
from playwright.sync_api import sync_playwright, expect

root = Path(__file__).resolve().parents[1]
server = http.server.ThreadingHTTPServer(('127.0.0.1', 0), functools.partial(http.server.SimpleHTTPRequestHandler, directory=str(root)))
threading.Thread(target=server.serve_forever, daemon=True).start()
with sync_playwright() as p:
    browser = p.chromium.launch(executable_path=os.environ.get('CHROMIUM_PATH'),args=['--no-sandbox','--disable-dev-shm-usage'])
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
        legend = page.get_by_role('group', name='Map color legend')
        expect(legend).to_be_visible()
        for label in ['Your Location','High: 70+','Medium: 40–69','Saved Lead','Standard: <40']:
            expect(legend).to_contain_text(label)
        assert legend.bounding_box()['width'] <= width
        page.evaluate("""async () => {
          const base = {useCode:'001',state:'FL',county:'Pinellas',city:'Test',owner:'SIMULATION',mail:'',source:'https://www.pcpao.gov/'};
          psResults = [0,39,40,69,70,0,0].map((score,i)=>({...base, score, address:'Map Test '+i,parcelId:'MAP-'+i,lat:28.025+i*.0001,lng:-81.975,urgent:i===5}));
          leads.push({a:'Map Test 6',c:'Pinellas',city:'Test',parcelId:'MAP-6'});
          await psRender();
        }""")
        assert page.evaluate('psMarkers.getLayers().map(m=>m.options.fillColor)') == ['#2563eb','#2563eb','#f59e0b','#f59e0b','#dc2626','#dc2626','#16a34a']
        assert page.evaluate('psLocationMarker.options.color') == '#087cca'
        assert page.evaluate('psLocationMarker.options.fillColor') == '#fff'
        for index, reason in [(0,'Standard property'),(2,'Medium opportunity'),(4,'High opportunity'),(5,'urgent distress'),(6,'Saved lead')]:
            page.evaluate('(i)=>psMarkers.getLayers()[i].fire("click")',index)
            popup = page.locator('.ps-property-popup')
            expect(popup).to_be_visible()
            expect(popup).to_contain_text('Map Test '+str(index))
            expect(popup).to_contain_text('Opportunity '+str([0,39,40,69,70,0,0][index])+'/100')
            expect(popup).to_contain_text(reason)
            assert popup.bounding_box()['width'] <= width
            popup.get_by_role('button',name='Jump to card').click()
            expect(page.locator('#psCard'+str(index))).to_be_focused()
            expect(popup).to_have_count(0)
        # Actual comparable-sales normalization and calculator actions, with public data mocked.
        page.evaluate("""() => {psFetch=async()=>({features:[{attributes:{PARCEL_ID:'MOCK-COMP',CO_NO:PS_FL_COUNTIES.indexOf('Pinellas')+11,PHY_ADDR1:'Mock Comparable',PHY_CITY:'Test',TOT_LVG_AR:1200,ACT_YR_BLT:1990,SALE_PRC1:240000,SALE_YR1:new Date().getFullYear(),SALE_MO1:1,DOR_UC:'001',QUAL_CD1:'01'},centroid:{x:-81.975,y:28.0251}}]});}""")
        page.locator('#psCard0').get_by_role('button',name='Comps & value',exact=True).click()
        expect(page.locator('#psComps0')).to_contain_text('Estimated value:')
        page.locator('#psCard0').get_by_role('button',name='Deal calculator',exact=True).click()
        expect(page.locator('#psDealOut0')).not_to_be_empty()
        page.evaluate('psSaveLead(0)')
        page.wait_for_function('psMarkers.getLayers()[0].options.fillColor === "#16a34a"')
        # External property data cannot create markup in the popup.
        assert page.evaluate('psMapPopup({address:"<img src=x onerror=alert(1)>",score:0},0,"Test").querySelectorAll("img").length') == 0
        assert page.evaluate('document.documentElement.scrollWidth<=innerWidth')
        assert not errors, errors
        print(f'PASS: {width}px two-column cards, full-width official links, GPS centering/refresh, legend, color thresholds, saved markers, tap popups and jump actions')
        page.close()
    browser.close()
server.shutdown()
