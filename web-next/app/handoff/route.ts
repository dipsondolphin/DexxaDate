import {NextRequest,NextResponse} from 'next/server';
import {serverOrigin} from '../server-origin';
import {readBoundedText} from '../request-body';
export async function POST(req:NextRequest){
  try{
    const publicUrl=new URL(serverOrigin('APP_PUBLIC_ORIGIN')),backend=new URL(serverOrigin('PLATFORM_API_ORIGIN'));
    if(publicUrl.protocol!=='https:')throw Error();
    if(Number(req.headers.get('content-length')??0)>1024)throw Error();
    const form=new URLSearchParams(await readBoundedText(req,1024)),ticket=form.get('ticket');if(typeof ticket!=='string'||!/^[A-Za-z0-9_-]{43}$/.test(ticket))throw Error();
    const response=await fetch(backend.origin+'/internal/verification/tickets/consume',{method:'POST',headers:{Authorization:'Bearer '+process.env.TRUST_HANDOFF_INTERNAL_SECRET,'Content-Type':'application/json'},body:JSON.stringify({ticket}),redirect:'error',signal:AbortSignal.timeout(5000)});
    if(!response.ok)throw Error();const result=await response.json();if(!/^Bearer \S{1,8192}$/.test(result.authorization))throw Error();
    const redirect=NextResponse.redirect(publicUrl.origin+(result.purpose==='IDENTITY'?'/identity':'/camera'),303);
    redirect.cookies.set('solace_portal_session',result.authorization.slice(7),{httpOnly:true,secure:true,sameSite:'strict',path:'/',maxAge:600});
    redirect.cookies.set('solace_portal_scope','camera',{httpOnly:true,secure:true,sameSite:'strict',path:'/',maxAge:600});
    return redirect;
  }catch{return new NextResponse('This camera link has expired. Return to DexxaDate and start again.',{status:401,headers:{'Cache-Control':'no-store'}});}
}
