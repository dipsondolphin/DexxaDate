import {NextRequest,NextResponse} from 'next/server';
import {isIP} from 'node:net';
import {serverOrigin as origin} from '../../server-origin';
import {readBoundedText,BodyLimitError} from '../../request-body';
export const dynamic='force-dynamic';
const cookie='solace_portal_session';
const platformPaths=[/^verification$/, /^verification\/contact(?:\/(?:request|verify))?$/, /^verification\/consent(?:\/withdraw)?$/, /^verification\/photos(?:\/[a-f0-9-]{36}\/complete)?$/, /^verification\/identity(?:\/[a-f0-9-]{36}\/refresh)?$/, /^billing\/(?:catalog|me|orders)$/, /^billing\/orders\/[a-f0-9-]{36}(?:\/verify)?$/, /^billing\/subscriptions\/[a-f0-9-]{36}\/cancel$/, /^admin\/trust$/, /^admin\/trust\/(?:cases\/[a-f0-9-]{36}|members\/[a-f0-9-]{36}\/risk)$/];
async function handle(req:NextRequest,ctx:{params:Promise<{path:string[]}>}){
  const path=(await ctx.params).path.join('/'),mutates=req.method!=='GET';
  try{
    const publicOrigin=origin('APP_PUBLIC_ORIGIN');
    if(mutates&&req.headers.get('origin')!==publicOrigin)return NextResponse.json({message:'Please reopen this page and try again'},{status:403});
    let body:string|undefined;
    if(mutates){if(Number(req.headers.get('content-length')??0)>32768)return new NextResponse(null,{status:413});body=await readBoundedText(req,32768);}
    const token=req.cookies.get(cookie)?.value;
    if(path==='session/logout'){
      if(token)await fetch(origin('MEMBER_API_ORIGIN')+'/api/auth/logout',{method:'POST',headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},body:'{}',redirect:'error',signal:AbortSignal.timeout(5000)}).catch(()=>{});
      const response=NextResponse.json({signedOut:true});response.cookies.delete(cookie);response.cookies.delete('solace_portal_scope');return response;
    }
    const login=path==='session/login'||path==='session/mfa';
    if(!login&&!token)return NextResponse.json({message:'Please sign in to continue'},{status:401});
    let url:string;
    if(login)url=origin('MEMBER_API_ORIGIN')+'/api/auth/'+(path.endsWith('/mfa')?'login/mfa':'login');
    else if(path==='member/profile')url=origin('MEMBER_API_ORIGIN')+'/api/profiles/me';
    else if(path==='member/photos')url=origin('MEMBER_API_ORIGIN')+'/api/profiles/me/media';
    else if(path==='member/email')url=origin('MEMBER_API_ORIGIN')+'/api/auth/email/'+(mutates?'request':'status');
    else if(path==='member/regions')url=origin('MEMBER_API_ORIGIN')+'/api/global/regions';
    else if(path==='member/country-hint')url=origin('MEMBER_API_ORIGIN')+'/api/global/country-hint';
    else if(platformPaths.some(p=>p.test(path)))url=origin('PLATFORM_API_ORIGIN')+'/'+path+req.nextUrl.search;
    else return new NextResponse(null,{status:404});
    if(req.cookies.get('solace_portal_scope')?.value==='camera'&&!path.startsWith('verification')&&!['member/photos','member/regions','member/country-hint','session/logout'].includes(path))return new NextResponse(null,{status:403});
    const ipHeader=process.env.APP_CLIENT_IP_HEADER,ip=ipHeader?req.headers.get(ipHeader):null;
    const upstream=await fetch(url,{method:req.method,headers:{'Content-Type':'application/json',...(!login?{Authorization:'Bearer '+token}:{}),...(ip&&isIP(ip)?{'X-Forwarded-For':ip}:{})},body,redirect:'error',cache:'no-store',signal:AbortSignal.timeout(45000)});
    const result=await upstream.json().catch(()=>null);
    if(!upstream.ok)return NextResponse.json({message:upstream.status===401?'Please sign in again':upstream.status===403?'This action is not available for your account':'We could not complete that request. Check your details or try again shortly.'},{status:upstream.status});
    if(login){
      if(result?.mfaRequired&&typeof result.challenge==='string')return NextResponse.json({mfaRequired:true,challenge:result.challenge});
      if(typeof result?.token!=='string'||!Number.isSafeInteger(result.expiresIn))throw Error('Invalid session');
      const response=NextResponse.json({signedIn:true});response.cookies.set(cookie,result.token,{httpOnly:true,secure:publicOrigin.startsWith('https:'),sameSite:'strict',path:'/',maxAge:Math.min(86400,result.expiresIn)});response.cookies.set('solace_portal_scope','member',{httpOnly:true,secure:publicOrigin.startsWith('https:'),sameSite:'strict',path:'/'});return response;
    }
    return NextResponse.json(result,{headers:{'Cache-Control':'no-store'}});
  }catch(error){if(error instanceof BodyLimitError)return NextResponse.json({message:'This request is too large'},{status:413});return NextResponse.json({message:'This service is temporarily unavailable. Please try again shortly.'},{status:503});}
}
export const GET=handle;export const POST=handle;
