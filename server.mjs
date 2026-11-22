import {deviceCookieResponse,forwardDeviceCookie} from './services/device-cookie.mjs';
import {edgeLocationHeaders} from './services/network-context.mjs';
import http from 'node:http';
import {readFile} from 'node:fs/promises';
import {fileURLToPath} from 'node:url';
import path from 'node:path';
import {Readable} from 'node:stream';
import {pipeline} from 'node:stream/promises';
const root=process.env.WEB_STATIC_ROOT?path.resolve(process.env.WEB_STATIC_ROOT):path.resolve(fileURLToPath(new URL('./dist/',import.meta.url)));
const types={'.html':'text/html; charset=utf-8','.js':'text/javascript; charset=utf-8','.css':'text/css; charset=utf-8','.svg':'image/svg+xml','.webmanifest':'application/manifest+json'};
const gateway=process.env.GATEWAY_URL||'http://127.0.0.1:4100';
const webPolicy="default-src 'self'; script-src 'self'; style-src 'self' https://fonts.googleapis.com; font-src 'self' https://fonts.gstatic.com; img-src 'self' https://images.unsplash.com data: blob:; media-src 'self' blob:; connect-src 'self'; frame-ancestors 'none'; base-uri 'self'; form-action 'self'";
const server=http.createServer(async(req,res)=>{
 res.setHeader('X-Content-Type-Options','nosniff');res.setHeader('Referrer-Policy','no-referrer');res.setHeader('X-Frame-Options','DENY');
 res.setHeader('Permissions-Policy','geolocation=(self)');
 try{
  const url=new URL(req.url,'http://localhost');
  if(url.pathname.startsWith('/api/')){
   if(url.pathname==='/api/relationships/events'&&req.method==='GET'){
    const controller=new AbortController(),timeout=setTimeout(()=>controller.abort(),70000);timeout.unref();res.once('close',()=>controller.abort());
    try{const response=await fetch(gateway+url.pathname+url.search,{headers:{Accept:'text/event-stream',...(req.headers.authorization?{Authorization:req.headers.authorization}:{})},signal:controller.signal});
     if(response.ok&&response.headers.get('content-type')?.startsWith('text/event-stream')){res.writeHead(200,{'Content-Type':'text/event-stream; charset=utf-8','Cache-Control':'no-store, private','X-Accel-Buffering':'no'});res.flushHeaders();await pipeline(Readable.fromWeb(response.body),res);}
    else res.writeHead(response.status,{'Content-Type':'application/json','Cache-Control':'no-store'}).end(await response.text());
    }catch{if(res.headersSent)res.destroy();else res.writeHead(503,{'Content-Type':'application/json','Cache-Control':'no-store'}).end('{"error":"Live updates are temporarily unavailable"}');}finally{clearTimeout(timeout);}return;
   }

   if(url.pathname==='/api/profiles/me/video'&&req.method==='POST'){
    if(!req.headers.authorization){res.writeHead(401,{'Content-Type':'application/json','Cache-Control':'no-store'}).end('{"error":"Sign in before uploading a video"}');return;}
    if(req.headers['content-length']&&Number(req.headers['content-length'])>33554432){res.writeHead(413,{'Content-Type':'application/json','Cache-Control':'no-store'}).end('{"error":"Original video must be no larger than 32 MiB"}');return;}
    try{const response=await fetch(gateway+url.pathname,{method:'POST',headers:{Authorization:req.headers.authorization,'Content-Type':req.headers['content-type']||'application/octet-stream',...(req.headers['x-upload-id']?{'X-Upload-Id':req.headers['x-upload-id']}:{})},body:req,duplex:'half',signal:AbortSignal.timeout(120000)});res.writeHead(response.status,{'Content-Type':'application/json','Cache-Control':'no-store'}).end(await response.text());}catch{if(!res.headersSent)res.writeHead(503,{'Content-Type':'application/json','Cache-Control':'no-store'}).end('{"error":"Video upload could not finish. Retry the same file."}');else res.destroy();}return;
   }
   const chatPhotoUpload=/^\/api\/relationships\/connections\/[^/]+\/photos$/.test(url.pathname)&&req.method==='POST',chatPhotoContent=/^\/api\/relationships\/(staff\/)?conversation-photos\/[a-f0-9-]{36}\/content$/.test(url.pathname)&&req.method==='GET';
   if(chatPhotoUpload&&!req.headers.authorization){res.writeHead(401,{'Content-Type':'application/json','Cache-Control':'no-store'}).end('{"error":"Sign in before uploading a photo"}');return;}
   const voiceUpload=(url.pathname==='/api/profiles/me/voice-introduction'||/^\/api\/relationships\/connections\/[^/]+\/voice-notes$/.test(url.pathname))&&req.method==='POST',voiceContent=/^\/api\/relationships\/(staff\/)?voice-notes\/[a-f0-9-]{36}\/content$/.test(url.pathname)&&req.method==='GET';
   if(voiceUpload&&!req.headers.authorization){res.writeHead(401,{'Content-Type':'application/json','Cache-Control':'no-store'}).end('{"error":"Sign in before uploading a recording"}');return;}
   const photoUpload=url.pathname==='/api/profiles/me/media'&&req.method==='POST',photoContent=/^\/api\/profiles\/media\/(review\/)?[a-f0-9-]{36}\/content$/.test(url.pathname)&&req.method==='GET';
   let size=0;const chunks=[];
   const bodyDeadline=setTimeout(()=>req.destroy(),photoUpload||chatPhotoUpload?60000:10000);bodyDeadline.unref();
   try{for await(const chunk of req){size+=chunk.length;if(size>(voiceUpload?2097152:photoUpload||chatPhotoUpload?4194304:65536)){res.writeHead(413,{'Content-Type':'application/json'}).end('{"error":"Payload too large"}');return;}chunks.push(chunk);}}finally{clearTimeout(bodyDeadline);}
   const authPath=url.pathname.startsWith('/api/auth/')?url.pathname.slice('/api/auth'.length):'';
   const download=/^\/api\/auth\/privacy\/exports\/[a-f0-9-]{36}\/download$/.test(url.pathname)&&req.method==='POST';
   const edgeHeaders=edgeLocationHeaders(req,url.pathname);
   try{const response=await fetch(gateway+url.pathname+url.search,{method:req.method,headers:{...edgeHeaders,...forwardDeviceCookie(authPath,req.method,req.headers.cookie),...(chatPhotoUpload&&typeof req.headers['x-photo-consent']==='string'?{'X-Photo-Consent':req.headers['x-photo-consent']}:{}),...(voiceUpload&&typeof req.headers['x-voice-consent']==='string'?{'X-Voice-Consent':req.headers['x-voice-consent']}:{}),...(/^\/api\/membership\/billing\/webhooks\/(stripe|paystack|flutterwave)$/.test(url.pathname)?Object.fromEntries(['stripe-signature','paystack-signature','verif-hash'].filter(k=>typeof req.headers[k]==='string').map(k=>[k,req.headers[k]])):{}),...(url.pathname==='/api/auth/identity/webhook'&&typeof req.headers['stripe-signature']==='string'?{'Stripe-Signature':req.headers['stripe-signature']}:{}),'Content-Type':photoUpload||voiceUpload||chatPhotoUpload?req.headers['content-type']||'application/octet-stream':'application/json',...((photoUpload||voiceUpload||chatPhotoUpload)&&typeof req.headers['x-upload-id']==='string'?{'X-Upload-Id':req.headers['x-upload-id']}:{}),...(req.headers.authorization?{Authorization:req.headers.authorization}:{}),...(typeof req.headers['x-moderation-access']==='string'?{'X-Moderation-Access':req.headers['x-moderation-access']}:{}),...(typeof req.headers.range==='string'?{Range:req.headers.range}:{})},body:['GET','HEAD'].includes(req.method)?undefined:Buffer.concat(chunks),signal:AbortSignal.timeout(download?120000:voiceUpload?30000:chatPhotoUpload?25000:photoUpload?25000:photoContent?8000:6000)});
    if(download&&response.ok&&response.headers.get('content-type')==='application/gzip'){res.writeHead(response.status,{'Content-Type':'application/gzip','Cache-Control':'no-store','Content-Disposition':response.headers.get('content-disposition')});await pipeline(Readable.fromWeb(response.body),res);}
    else if(photoContent&&response.ok&&response.headers.get('content-type')==='image/webp'){res.writeHead(200,{'Content-Type':'image/webp','Cache-Control':'no-store, private','Content-Disposition':'inline; filename="profile-photo.webp"','Cross-Origin-Resource-Policy':'same-origin','Content-Security-Policy':"default-src 'none'; sandbox"});await pipeline(Readable.fromWeb(response.body),res);}
    else if(photoContent&&response.ok&&response.headers.get('content-type')==='video/mp4'){res.writeHead(response.status,{'Content-Type':'video/mp4','Cache-Control':'no-store, private','Content-Disposition':'inline; filename="profile-introduction.mp4"','Cross-Origin-Resource-Policy':'same-origin','Content-Security-Policy':"default-src 'none'; sandbox",...Object.fromEntries(['content-length','content-range','accept-ranges'].filter(k=>response.headers.has(k)).map(k=>[k,response.headers.get(k)]))});await pipeline(Readable.fromWeb(response.body),res);}
    else if(photoContent&&response.ok&&response.headers.get('content-type')==='audio/mp4'){res.writeHead(200,{'Content-Type':'audio/mp4','Content-Disposition':'inline; filename="profile-voice-introduction.m4a"','Cache-Control':'no-store, private','Content-Length':response.headers.get('content-length'),'Cross-Origin-Resource-Policy':'same-origin','Content-Security-Policy':"default-src 'none'; sandbox"});await pipeline(Readable.fromWeb(response.body),res);}
    else if(voiceContent&&response.ok&&response.headers.get('content-type')==='audio/mp4'){res.writeHead(200,{'Content-Type':'audio/mp4','Content-Disposition':'inline; filename="voice-message.m4a"','Cache-Control':'no-store, private','Cross-Origin-Resource-Policy':'same-origin','Content-Security-Policy':"default-src 'none'; sandbox"});await pipeline(Readable.fromWeb(response.body),res);}
    else if(chatPhotoContent&&response.ok&&response.headers.get('content-type')==='image/webp'){res.writeHead(200,{'Content-Type':'image/webp','Content-Disposition':'inline; filename="conversation-photo.webp"','Cache-Control':'no-store, private','Cross-Origin-Resource-Policy':'same-origin','Content-Security-Policy':"default-src 'none'; sandbox"});await pipeline(Readable.fromWeb(response.body),res);}
    else res.writeHead(response.status,{'Content-Type':'application/json','Cache-Control':'no-store',...deviceCookieResponse(authPath,req.method,response)}).end(await response.text());}
   catch{if(res.headersSent)res.destroy();else res.writeHead(503,{'Content-Type':'application/json','Cache-Control':'no-store'}).end('{"error":"Account services are temporarily unavailable. Please try again."}');}
   return;
  }
  const pathname=decodeURIComponent(url.pathname);const file=path.resolve(root,'.'+(pathname==='/'?'/index.html':pathname));
  if(!file.startsWith(root+path.sep)){res.writeHead(403).end();return;}
  const body=await readFile(file);
  const headers={'Content-Type':types[path.extname(file)]||'application/octet-stream'};
  if(path.extname(file)==='.html')Object.assign(headers,{'Content-Security-Policy':webPolicy,'Cache-Control':'no-cache'});
  if(pathname==='/sw.js')Object.assign(headers,{'Cache-Control':'no-cache','Service-Worker-Allowed':'/'});
  res.writeHead(200,headers).end(body);
 }catch{res.writeHead(404).end('Not found');}
});
server.requestTimeout=120000;
server.listen(Number(process.env.WEB_PORT||4173),'127.0.0.1',()=>console.log(`Solace: http://127.0.0.1:${process.env.WEB_PORT||4173}`));
