"""Authenticated UI fixtures only; never contact the live Supabase project."""
def mock_auth(page, *, restore=True):
    if restore:
        page.add_init_script("localStorage.setItem('realdealspro_session','test-refresh');localStorage.setItem('rdpTourDone','1');")
    def backend(route):
        url=route.request.url
        if '/auth/v1/token' in url:
            data={'access_token':'test-access','refresh_token':'test-refresh','expires_in':3600,
                  'user':{'id':'00000000-0000-0000-0000-000000000001','email':'qa@example.invalid'}}
        elif '/functions/v1/admin-users' in url:
            data={'owner':False}
        elif '/functions/v1/outreach-send' in url:
            data={'email':False,'sms':False,'mail':False}
        elif '/rpc/v7_founder_availability' in url:
            data={'cap':15,'remaining':15,'paid':0,'held':0,'override':False}
        elif '/rpc/v7_lookup_usage' in url:
            data={'used':0,'limit':0,'credits':0}
        elif '/rpc/credit_balance' in url:
            data=0
        elif '/rest/v1/alert_settings' in url:
            data=[{'enabled':False,'counties':[],'min_surplus':0,'foreclosures':False,'auto_enrich_hot':False}]
        else:
            data=[]
        route.fulfill(json=data)
    page.route('**/*.supabase.co/**', backend)

def wait_workspace(page):
    page.wait_for_function("requireWorkspace() && !cloudBusy")
