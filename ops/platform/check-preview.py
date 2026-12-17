#!/usr/bin/env python3
"""Small anonymous HTTPS acceptance batch; never creates or changes member accounts."""
import argparse, concurrent.futures, json, pathlib, ssl, subprocess, time, urllib.error, urllib.request
from prepare import parse_env

def fetch(url, context, method='GET', body=None, headers=None):
    request = urllib.request.Request(url,data=body,headers=headers or {},method=method)
    start = time.monotonic()
    try:
        with urllib.request.urlopen(request,context=context,timeout=15) as response:
            return response.status,response.read(2*1024*1024),{key.lower():value for key,value in response.headers.items()},time.monotonic()-start
    except urllib.error.HTTPError as response:
        return response.code,response.read(32768),{key.lower():value for key,value in response.headers.items()},time.monotonic()-start

def main():
    parser=argparse.ArgumentParser();parser.add_argument('--config-dir',type=pathlib.Path,required=True);parser.add_argument('--ca-file',type=pathlib.Path,required=True)
    args=parser.parse_args(); values=parse_env(args.config_dir/'compose.env')
    origin='https://'+values['PLATFORM_LAN_HOST']+':8444'; context=ssl.create_default_context(cafile=str(args.ca_file))
    checks=0
    def require(condition,name):
        nonlocal checks
        if not condition: raise ValueError('FAIL '+name)
        checks+=1;print('PASS '+name,flush=True)
    code,body,headers,_=fetch(origin+'/',context);require(code==200 and b'DexxaDate' in body,'portal page over verified HTTPS')
    require(headers.get('referrer-policy')=='no-referrer' and headers.get('x-content-type-options')=='nosniff','privacy headers')
    code,body,_,_=fetch(origin+'/health',context);require(code==200 and json.loads(body).get('status')=='ok','portal health')
    require(fetch(origin+'/api/verification',context)[0]==401,'member verification rejects anonymous access')
    require(fetch(origin+'/api/admin/trust',context)[0]==401,'staff workspace rejects anonymous access')
    require(fetch(origin+'/api/internal/verification/tickets/consume',context)[0] in [401,404],'internal route remains closed')
    require(fetch(origin+'/api/session/login',context,'POST',b'{}',{'Origin':'https://untrusted.example','Content-Type':'application/json'})[0]==403,'cross-origin login blocked')
    for path,phrase in [('/camera',b'A real you.'),('/identity',b'Checked privately.')]:
        code,body,_,_=fetch(origin+path,context);require(code==200 and phrase in body,path[1:]+' entry page')
    with concurrent.futures.ThreadPoolExecutor(max_workers=8) as pool:
        samples=list(pool.map(lambda _:fetch(origin+'/health',context),range(48)))
    require(all(sample[0]==200 for sample in samples),'48-request, 8-client health burst')
    timings=sorted(round(sample[3]*1000,2) for sample in samples)
    # The old site is checked for continued reachability only; its certificate trust is a separate prior setup.
    old=fetch('https://'+values['PLATFORM_LAN_HOST']+':8443/',ssl._create_unverified_context())
    require(old[0]==200,'existing member site remains reachable')
    print(json.dumps({'passed':checks,'anonymousRequests':48,'concurrency':8,'p50Ms':timings[len(timings)//2],'p95Ms':timings[int(len(timings)*0.95)-1],
                      'scope':'LAN anonymous preview; not authenticated capacity or provider acceptance'}))

if __name__=='__main__':
    try:main()
    except Exception as error:raise SystemExit(str(error))
