"""Authenticated UI fixtures only; never contact the live Supabase project."""
import re, urllib.parse

def mock_auth(page, *, restore=True):
    if restore:
        page.add_init_script("localStorage.setItem('realdealspro_session','test-refresh');localStorage.setItem('rdpTourDone','1');")
    storage = {}
    def backend(route):
        url=route.request.url
        method=route.request.method
        # In-memory emulation of the private claim-packet-files bucket.
        if '/storage/v1/object/sign/claim' in url and ('claim-packet-files/' in url or 'claim-forms/' in url):
            path=urllib.parse.unquote(re.split(r'/object/sign/claim(?:-packet-files|-forms)/', url)[1].split('?')[0])
            if method=='POST':
                return route.fulfill(json={'signedURL':'/object/sign/claim-packet-files/'+urllib.parse.quote(path)+'?token=t'})
            if method=='GET' and path in storage:
                body,ctype=storage[path]
                return route.fulfill(status=200,body=body,content_type=ctype or 'application/octet-stream')
            return route.fulfill(status=404,json={'error':'not found'})
        if '/storage/v1/object/list/claim' in url and ('claim-packet-files' in url or 'claim-forms' in url):
            prefix=(route.request.post_data_json or {}).get('prefix','')
            items=[{'name':p[len(prefix):],'id':p,'metadata':{'size':len(b),'mimetype':t}} for p,(b,t) in sorted(storage.items()) if p.startswith(prefix)]
            return route.fulfill(json=items)
        if '/storage/v1/object/claim' in url and ('claim-packet-files/' in url or 'claim-forms/' in url):
            path=urllib.parse.unquote(re.split(r'/object/claim(?:-packet-files|-forms)/', url)[1].split('?')[0])
            if method=='POST':
                storage[path]=(route.request.post_data_buffer or b'',route.request.headers.get('content-type',''))
                return route.fulfill(json={'Key':'claim-packet-files/'+path})
            if method=='DELETE':
                storage.pop(path,None)
                return route.fulfill(json={})
            if method=='GET':
                if path in storage:
                    body,ctype=storage[path]
                    return route.fulfill(status=200,body=body,content_type=ctype or 'application/octet-stream')
                return route.fulfill(status=404,json={'error':'not found'})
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
    page.expose_binding('__mockStorage', lambda source: {k: v[0].hex() for k, v in storage.items()})

def wait_workspace(page):
    page.wait_for_function("requireWorkspace() && !cloudBusy")
