import { createHmac } from 'node:crypto';
import { IdVerificationProvider, IdentityInput, IdentityResult, IdentityProviderError, identityJson, privateHttps, adultOn, secureEqual } from './identity-provider';

export class DojahIdentity implements IdVerificationProvider {
  readonly vendor='DOJAH' as const;
  private origin=privateHttps(process.env.DOJAH_API_ORIGIN??'',['https://api.dojah.io']);
  constructor(){const threshold=Number(process.env.DOJAH_MATCH_THRESHOLD??'90');if(!process.env.DOJAH_SECRET_KEY||!process.env.DOJAH_APP_ID||!Number.isFinite(threshold)||threshold<50||threshold>100)throw Error('Dojah credentials and valid threshold required');}
  async start(input:IdentityInput){
    if(input.country!=='NG'||!['NIN','BVN'].includes(input.documentType)||!/^\d{11}$/.test(input.documentNumber??'')||!input.selfie)
      throw new IdentityProviderError();
    if(input.documentType==='BVN'&&process.env.DOJAH_BVN_ENABLED!=='true')throw new IdentityProviderError();
    const field=input.documentType.toLowerCase();
    const data=await identityJson(this.origin+'/api/v1/kyc/'+field+'/verify',{method:'POST',headers:{
      Authorization:process.env.DOJAH_SECRET_KEY!,AppId:process.env.DOJAH_APP_ID!,'Content-Type':'application/json'},
      body:JSON.stringify({[field]:input.documentNumber,selfie_image:input.selfie.toString('base64'),threshold:Number(process.env.DOJAH_MATCH_THRESHOLD??'90')})},true);
    const entity=data.entity;
    let dob=entity?.birthdate;
    if(process.env.DOJAH_DOB_FORMAT==='DD-MM-YYYY'&&typeof dob==='string'&&/^\d{2}-\d{2}-\d{4}$/.test(dob))dob=dob.slice(6)+'-'+dob.slice(3,5)+'-'+dob.slice(0,2);
    const adult=adultOn(dob),similarity=entity?.selfie_verification?.confidence_value;
    const matched=entity?.selfie_verification?.match===true&&typeof similarity==='number'&&Number.isFinite(similarity)&&similarity>=Number(process.env.DOJAH_MATCH_THRESHOLD??'90');
    const result:IdentityResult={reference:input.checkId,state:adult===false?'FAILED':matched&&adult===true?'PASSED':'NEEDS_REVIEW',adult};
    return {reference:input.checkId,result};
  }
  async result():Promise<IdentityResult>{throw new IdentityProviderError();} // Synchronous only; outcome is committed at submission.
}

export class SumsubIdentity implements IdVerificationProvider {
  readonly vendor='SUMSUB' as const;
  private origin=privateHttps(process.env.SUMSUB_API_ORIGIN??'',['https://api.sumsub.com']);
  constructor(){if(!process.env.SUMSUB_APP_TOKEN||!process.env.SUMSUB_SECRET_KEY||!process.env.SUMSUB_LEVEL_NAME)throw Error('Sumsub credentials and ID/liveness/18+ level required');}
  private async api(method:string,path:string,body?:unknown){
    const text=body===undefined?'':JSON.stringify(body),ts=String(Math.floor(Date.now()/1000));
    const sig=createHmac('sha256',process.env.SUMSUB_SECRET_KEY!).update(ts+method+path+text).digest('hex');
    return identityJson(this.origin+path,{method,headers:{'Content-Type':'application/json','X-App-Token':process.env.SUMSUB_APP_TOKEN!,
      'X-App-Access-Ts':ts,'X-App-Access-Sig':sig},...(text?{body:text}:{})},method==='POST');
  }
  async start(input:IdentityInput){
    // One external ID per attempt prevents a prior approved applicant being reused for a new identity.
    const external=input.checkId;
    const applicant=await this.api('POST','/resources/applicants?levelName='+encodeURIComponent(process.env.SUMSUB_LEVEL_NAME!),{externalUserId:external,type:'individual'});
    if(typeof applicant.id!=='string')throw new IdentityProviderError(false,true);
    const session=await this.api('POST','/resources/accessTokens/sdk',{userId:external,levelName:process.env.SUMSUB_LEVEL_NAME,ttlInSecs:600});
    if(session.userId!==external||typeof session.token!=='string')throw new IdentityProviderError(false,true);
    return {reference:applicant.id,token:session.token};
  }
  async result(input:IdentityInput,reference:string):Promise<IdentityResult>{
    const applicant=await this.api('GET','/resources/applicants/'+encodeURIComponent(reference)+'/one');
    if(applicant.id!==reference||applicant.externalUserId!==input.checkId||applicant.review?.levelName!==process.env.SUMSUB_LEVEL_NAME)throw new IdentityProviderError();
    if(applicant.review?.reviewStatus!=='completed')return {reference,state:'IN_PROGRESS'};
    const docs=applicant.info?.idDocs;
    const doc=Array.isArray(docs)?docs.find((d:any)=>['PASSPORT','ID_CARD','DRIVERS'].includes(d.idDocType)):undefined;
    const adult=adultOn(applicant.info?.dob),approved=applicant.review?.reviewResult?.reviewAnswer==='GREEN';
    const expiry=doc?.validUntil&&/^\d{4}-\d{2}-\d{2}$/.test(doc.validUntil)?new Date(doc.validUntil+'T23:59:59Z'):undefined;
    return {reference,adult,expiresAt:expiry,documentNumber:doc?.number,
      state:adult===false?'FAILED':approved&&doc&&adult===true&&(!expiry||expiry>new Date())?'PASSED':'NEEDS_REVIEW'};
  }
  webhook(raw:Buffer,signature:string,algorithm:string){
    const key=process.env.SUMSUB_WEBHOOK_SECRET??'';
    if(key.length<24||algorithm!=='HMAC_SHA256_HEX'||!secureEqual(createHmac('sha256',key).update(raw).digest('hex'),signature))throw new IdentityProviderError();
    const data=JSON.parse(raw.toString('utf8'));
    if(typeof data.applicantId!=='string'||typeof data.externalUserId!=='string'||data.testMode===true&&process.env.TRUST_ENVIRONMENT==='LIVE')throw new IdentityProviderError();
    return {checkId:data.externalUserId,reference:data.applicantId};
  }
}

export class SmileIdentity implements IdVerificationProvider {
  readonly vendor='SMILE_ID' as const;
  private origin=privateHttps(process.env.SMILE_API_ORIGIN??'',['https://testapi.smileidentity.com','https://api.smileidentity.com']);
  constructor(){
    if(!process.env.SMILE_PARTNER_ID||!process.env.SMILE_API_KEY||
      (process.env.TRUST_ENVIRONMENT==='LIVE')!==(this.origin==='https://api.smileidentity.com'))throw Error('Smile ID environment mismatch');
  }
  async start(input:IdentityInput){
    const form=new FormData();
    form.set('user_id',input.checkId);form.set('product','biometric_kyc');
    form.set('partner_params',JSON.stringify({check_id:input.checkId}));
    form.set('payload',JSON.stringify({country:input.country,id_type:input.documentType,callback_url:process.env.SMILE_CALLBACK_URL}));
    const data=await identityJson(this.origin+'/v3/token',{method:'POST',headers:{'smileid-partner-id':process.env.SMILE_PARTNER_ID!,'smileid-api-key':process.env.SMILE_API_KEY!},body:form},false);
    if(typeof data.token!=='string')throw new IdentityProviderError();
    return {reference:input.checkId,token:data.token};
  }
  async result(input:IdentityInput,reference:string):Promise<IdentityResult>{
    // The status API does not return DOB. A clear status alone never grants the ID badge.
    return {reference,state:'NEEDS_REVIEW'};
  }
  async webhook(raw:Buffer,signature:string,timestamp:string){
    this.authenticateWebhook(signature,timestamp);
    const event=JSON.parse(raw.toString('utf8'));
    const memberCheck=event.partner_params?.user_id,job=event.partner_params?.job_id;
    if(typeof memberCheck!=='string'||typeof job!=='string'||!/^job_[0-9a-hjkmnp-tv-z]{26}$/.test(job)||event.product!=='biometric_kyc')throw new IdentityProviderError();
    const form=new FormData();form.set('user_id',memberCheck);
    const session=await identityJson(this.origin+'/v3/token',{method:'POST',headers:{'smileid-partner-id':process.env.SMILE_PARTNER_ID!,'smileid-api-key':process.env.SMILE_API_KEY!},body:form});
    if(typeof session.token!=='string')throw new IdentityProviderError();
    const status=await identityJson(this.origin+'/v3/status/'+job,{method:'GET',headers:{'SmileID-Partner-ID':process.env.SMILE_PARTNER_ID!,'SmileID-Token':session.token}});
    if(status.job_id!==job||status.user_id!==memberCheck||status.status!==event.status)throw new IdentityProviderError();
    const adult=adultOn(event.id_fields?.date_of_birth);
    const expiration=event.id_fields?.expiration_date;
    const expiresAt=typeof expiration==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(expiration)?new Date(expiration+'T23:59:59Z'):undefined;
    const result:IdentityResult={reference:job,adult,expiresAt,
      state:adult===false?'FAILED':status.status==='clear'&&adult===true&&event.antifraud?.summary?.fraud_detected===false?'PASSED':
        status.status==='processing'?'IN_PROGRESS':'NEEDS_REVIEW'};
    return {checkId:memberCheck,result};
  }
  authenticateWebhook(signature:string,timestamp:string){
    const time=Date.parse(timestamp);
    if(!Number.isFinite(time)||Math.abs(Date.now()-time)>300000)throw new IdentityProviderError();
    const expected=createHmac('sha256',process.env.SMILE_API_KEY!).update(timestamp+process.env.SMILE_PARTNER_ID+'sid_request').digest('base64');
    if(!secureEqual(expected,signature))throw new IdentityProviderError();
  }
}
