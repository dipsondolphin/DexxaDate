'use client';
import {Amplify} from 'aws-amplify';
import {FaceLivenessDetector} from '@aws-amplify/ui-react-liveness';
import '@aws-amplify/ui-react-liveness/styles.css';
let configured=false;
export default function Detector({session,done,failed}:{session:{sessionId:string;region:string};done:()=>Promise<void>;failed:()=>void}){
  const identityPoolId=process.env.NEXT_PUBLIC_LIVENESS_IDENTITY_POOL_ID;
  if(!identityPoolId)return <p role="alert">Camera verification is not available yet. Please return to your account.</p>;
  if(!configured){Amplify.configure({Auth:{Cognito:{identityPoolId,allowGuestAccess:true}}});configured=true;}
  return <div className="detector"><FaceLivenessDetector sessionId={session.sessionId} region={session.region} onAnalysisComplete={async()=>{try{await done();}catch{failed();}}} onError={failed}/></div>;
}
