import {spawn} from 'node:child_process';
import {mkdir,access,readFile,writeFile} from 'node:fs/promises';
import {randomBytes} from 'node:crypto';
import {fileURLToPath} from 'node:url';
import path from 'node:path';
const root=path.resolve(fileURLToPath(new URL('../',import.meta.url)));
await access(path.join(root,'dist/index.html'));
await mkdir(path.join(root,'.local'),{recursive:true});
const tokenSecret=process.env.TOKEN_SECRET||randomBytes(48).toString('hex');
const keyPath=path.join(root,'.local','mfa-key');
let mfaKey=process.env.MFA_ENCRYPTION_KEY;
if(!mfaKey){try{mfaKey=(await readFile(keyPath,'utf8')).trim();}catch(e){if(e.code!=='ENOENT')throw e;mfaKey=randomBytes(32).toString('hex');try{await writeFile(keyPath,mfaKey,{flag:'wx',mode:0o600});}catch(e){if(e.code!=='EEXIST')throw e;mfaKey=(await readFile(keyPath,'utf8')).trim();}}}
if(!/^[a-fA-F0-9]{64}$/.test(mfaKey))throw new Error('MFA encryption key must contain 64 hexadecimal characters');
const mailKeyPath=path.join(root,'.local','mail-key');
let mailKey=process.env.AUTH_EMAIL_KEY;
if(!mailKey){try{mailKey=(await readFile(mailKeyPath,'utf8')).trim();}catch(e){if(e.code!=='ENOENT')throw e;mailKey=randomBytes(32).toString('hex');try{await writeFile(mailKeyPath,mailKey,{flag:'wx',mode:0o600});}catch(e){if(e.code!=='EEXIST')throw e;mailKey=(await readFile(mailKeyPath,'utf8')).trim();}}}
if(!/^[a-fA-F0-9]{64}$/.test(mailKey))throw new Error('Email encryption key must contain 64 hexadecimal characters');
const exportKeyPath=path.join(root,'.local','export-key');
let exportKey=process.env.PRIVACY_EXPORT_KEY;
if(!exportKey){try{exportKey=(await readFile(exportKeyPath,'utf8')).trim();}catch(e){if(e.code!=='ENOENT')throw e;exportKey=randomBytes(32).toString('hex');try{await writeFile(exportKeyPath,exportKey,{flag:'wx',mode:0o600});}catch(e){if(e.code!=='EEXIST')throw e;exportKey=(await readFile(exportKeyPath,'utf8')).trim();}}}
if(!/^[a-fA-F0-9]{64}$/.test(exportKey))throw new Error('Export encryption key must contain 64 hexadecimal characters');
const mediaKeyPath=path.join(root,'.local','media-key');
let mediaKey=process.env.MEDIA_ENCRYPTION_KEY;
if(!mediaKey){try{mediaKey=(await readFile(mediaKeyPath,'utf8')).trim();}catch(e){if(e.code!=='ENOENT')throw e;mediaKey=randomBytes(32).toString('hex');try{await writeFile(mediaKeyPath,mediaKey,{flag:'wx',mode:0o600});}catch(e){if(e.code!=='EEXIST')throw e;mediaKey=(await readFile(mediaKeyPath,'utf8')).trim();}}}
if(!/^[a-fA-F0-9]{64}$/.test(mediaKey))throw new Error('Media encryption key must contain 64 hexadecimal characters');
const identityKeyPath=path.join(root,'.local','identity-key');
let identityKey=process.env.IDENTITY_FINGERPRINT_KEY;
if(!identityKey){try{identityKey=(await readFile(identityKeyPath,'utf8')).trim();}catch(e){if(e.code!=='ENOENT')throw e;identityKey=randomBytes(32).toString('hex');try{await writeFile(identityKeyPath,identityKey,{flag:'wx',mode:0o600});}catch(e){if(e.code!=='EEXIST')throw e;identityKey=(await readFile(identityKeyPath,'utf8')).trim();}}}
if(!/^[a-fA-F0-9]{64}$/.test(identityKey))throw new Error('Identity fingerprint key must contain 64 hexadecimal characters');
const billingKeyPath=path.join(root,'.local','billing-key');
let billingKey=process.env.BILLING_ENCRYPTION_KEY;
if(!billingKey){try{billingKey=(await readFile(billingKeyPath,'utf8')).trim();}catch(e){if(e.code!=='ENOENT')throw e;billingKey=randomBytes(32).toString('hex');try{await writeFile(billingKeyPath,billingKey,{flag:'wx',mode:0o600});}catch(e){if(e.code!=='EEXIST')throw e;billingKey=(await readFile(billingKeyPath,'utf8')).trim();}}}
if(!/^[a-fA-F0-9]{64}$/.test(billingKey))throw new Error('Billing encryption key must contain 64 hexadecimal characters');
const voiceKeyPath=path.join(root,'.local','voice-key');
let voiceKey=process.env.VOICE_ENCRYPTION_KEY;
if(!voiceKey){try{voiceKey=(await readFile(voiceKeyPath,'utf8')).trim();}catch(e){if(e.code!=='ENOENT')throw e;voiceKey=randomBytes(32).toString('hex');try{await writeFile(voiceKeyPath,voiceKey,{flag:'wx',mode:0o600});}catch(e){if(e.code!=='EEXIST')throw e;voiceKey=(await readFile(voiceKeyPath,'utf8')).trim();}}}
if(!/^[a-fA-F0-9]{64}$/.test(voiceKey))throw new Error('Voice encryption key must contain 64 hexadecimal characters');
const chatPhotoKeyPath=path.join(root,'.local','chat-photo-key');
let chatPhotoKey=process.env.CHAT_PHOTO_ENCRYPTION_KEY;
if(!chatPhotoKey){try{chatPhotoKey=(await readFile(chatPhotoKeyPath,'utf8')).trim();}catch(e){if(e.code!=='ENOENT')throw e;chatPhotoKey=randomBytes(32).toString('hex');try{await writeFile(chatPhotoKeyPath,chatPhotoKey,{flag:'wx',mode:0o600});}catch(e){if(e.code!=='EEXIST')throw e;chatPhotoKey=(await readFile(chatPhotoKeyPath,'utf8')).trim();}}}
if(!/^[a-fA-F0-9]{64}$/.test(chatPhotoKey))throw new Error('Conversation photo key must contain 64 hexadecimal characters');
const notificationKeyPath=path.join(root,'.local','notification-key');
let notificationKey=process.env.NOTIFICATION_ENCRYPTION_KEY;
if(!notificationKey){try{notificationKey=(await readFile(notificationKeyPath,'utf8')).trim();}catch(e){if(e.code!=='ENOENT')throw e;notificationKey=randomBytes(32).toString('hex');try{await writeFile(notificationKeyPath,notificationKey,{flag:'wx',mode:0o600});}catch(e){if(e.code!=='EEXIST')throw e;notificationKey=(await readFile(notificationKeyPath,'utf8')).trim();}}}
if(!/^[a-fA-F0-9]{64}$/.test(notificationKey))throw new Error('Notification key must contain 64 hexadecimal characters');
const notificationEnv=Object.fromEntries(Object.entries(process.env).filter(([name])=>/^(NOTIFICATION_|RESEND_NOTIFICATION_)/.test(name)));
const callEnv=Object.fromEntries(Object.entries(process.env).filter(([name])=>name.startsWith('CALLS_')));
const billingEnv=Object.fromEntries(Object.entries(process.env).filter(([name])=>/^(BILLING_|STRIPE_BILLING_|PAYSTACK_BILLING_|FLUTTERWAVE_BILLING_)/.test(name)));
const {CHAT_PHOTO_ENCRYPTION_KEY:unusedChatPhotoKey,VOICE_ENCRYPTION_KEY:unusedVoiceKey,STRIPE_IDENTITY_SECRET_KEY:unusedIdentitySecret,STRIPE_IDENTITY_WEBHOOK_SECRET:unusedIdentityWebhook,IDENTITY_FINGERPRINT_KEY:unusedIdentityKey,IDENTITY_MODE:unusedIdentityMode,IDENTITY_LIVE_ENABLED:unusedIdentityLive,IDENTITY_PUBLIC_URL:unusedIdentityOrigin,IDENTITY_COUNTRIES:unusedIdentityCountries,MEDIA_ENCRYPTION_KEY:unusedMediaKey,PRIVACY_EXPORT_KEY:unusedExportKey,MFA_ENCRYPTION_KEY:unusedMfaKey,AUTH_EMAIL_KEY:unusedMailKey,RESEND_API_KEY:unusedProviderKey,...otherEnv}=process.env;
const baseEnv=Object.fromEntries(Object.entries(otherEnv).filter(([name])=>!/^(NOTIFICATION_|RESEND_NOTIFICATION_|CALLS_|BILLING_|STRIPE_BILLING_|PAYSTACK_BILLING_|FLUTTERWAVE_BILLING_|SOLACE_BILLING_HTTP_FIXTURE)/.test(name)));
const children=[];let stopping=false;
function stop(code=0){if(stopping)return;stopping=true;for(const child of children)child.kill();process.exitCode=code;}
for(const [file,service,port] of [['services/auth.mjs','auth',4101],['services/profiles.mjs','profiles',4103],['services/relationships.mjs','relationships',4102],['services/referrals.mjs','referrals',4104],['services/membership.mjs','membership',4105],['services/global.mjs','global',4106],['services/hospitality.mjs','hospitality',4107],['services/gateway.mjs','gateway',4100],['server.mjs','web',4173],['scripts/erasure-worker.mjs','privacy-worker',0],['scripts/export-worker.mjs','export-worker',0],['scripts/video-worker.mjs','video-worker',0],['scripts/identity-worker.mjs','identity-worker',0],['scripts/billing-worker.mjs','billing-worker',0],['scripts/notification-worker.mjs','notification-worker',0]]){
 const child=spawn(process.execPath,[file,...(service.endsWith('worker')?['--watch']:[])],{cwd:root,stdio:'inherit',windowsHide:true,env:{...baseEnv,...(service==='relationships'?{CHAT_PHOTO_ENCRYPTION_KEY:chatPhotoKey,VOICE_ENCRYPTION_KEY:voiceKey,...callEnv,CALLS_MODE:process.env.CALLS_MODE||'off'}:{}),...(service==='membership'?{...billingEnv,BILLING_MODE:process.env.BILLING_MODE||'off',BILLING_ENCRYPTION_KEY:billingKey}:{}),...(service==='profiles'?{MEDIA_ENCRYPTION_KEY:mediaKey,RELATIONSHIP_URL:process.env.RELATIONSHIP_URL||'http://127.0.0.1:4102'}:{}),...(service==='auth'?{...notificationEnv,NOTIFICATION_ENCRYPTION_KEY:notificationKey,NOTIFICATION_EMAIL_MODE:process.env.NOTIFICATION_EMAIL_MODE||'local',NOTIFICATION_PUBLIC_URL:process.env.NOTIFICATION_PUBLIC_URL||'http://127.0.0.1:4173',IDENTITY_MODE:process.env.IDENTITY_MODE||'off',IDENTITY_LIVE_ENABLED:process.env.IDENTITY_LIVE_ENABLED||'false',IDENTITY_PUBLIC_URL:process.env.IDENTITY_PUBLIC_URL||'',IDENTITY_COUNTRIES:process.env.IDENTITY_COUNTRIES||'',STRIPE_IDENTITY_SECRET_KEY:process.env.STRIPE_IDENTITY_SECRET_KEY||'',STRIPE_IDENTITY_WEBHOOK_SECRET:process.env.STRIPE_IDENTITY_WEBHOOK_SECRET||'',IDENTITY_FINGERPRINT_KEY:identityKey,PRIVACY_EXPORT_KEY:exportKey,MFA_ENCRYPTION_KEY:mfaKey,AUTH_EMAIL_KEY:mailKey,AUTH_EMAIL_MODE:process.env.AUTH_EMAIL_MODE||'local',AUTH_PUBLIC_URL:process.env.AUTH_PUBLIC_URL||'http://127.0.0.1:4173',RESEND_API_KEY:process.env.RESEND_API_KEY||''}:{}),TOKEN_SECRET:tokenSecret,SERVICE:service,HOST:'127.0.0.1',PORT:String(port),DB_PATH:path.join(root,'.local',`${service}.sqlite`)}});
 children.push(child);
 child.on('error',error=>{console.error(`${service} failed: ${error.message}`);stop(1);});
 child.on('exit',code=>{if(!stopping){console.error(`${service} exited (${code}). Other local services remain running.`);}});
}
process.on('SIGINT',()=>stop());process.on('SIGTERM',()=>stop());
console.log('Local pilot only. Account data persists in .local; member sessions expire in one hour and reset when restarted.');
