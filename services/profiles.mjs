import {exportParticipant} from './export-participant.mjs';
import {profileMedia} from './profile-media.mjs';
import {profileVideo} from './profile-video.mjs';
import {profileVoice} from './profile-voice.mjs';
import {publicMedia,publicVideo,publicVoice} from './media-store.mjs';
import {domainErasure} from './erasure-domain.mjs';
import {internalPrivacyExport} from './privacy-export.mjs';
import{DatabaseSync}from'node:sqlite';import{serve,json,actor,sign}from'./runtime.mjs';import{DomainError,validateText}from'./domain.mjs';
import {compatibilityReport,sharedGround} from './discovery-domain.mjs';
import {defaultSharedFields,sanitizeProfile,completion,publicProfile,normalizeProfilePronouns} from './profile-domain.mjs';
import {savedProfiles} from './saved-profiles.mjs';
import regionData from '../shared/regions.json' with {type:'json'};
const db=new DatabaseSync(process.env.DB_PATH||'profiles.sqlite');if(!db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='profiles'").get())db.exec('PRAGMA auto_vacuum=INCREMENTAL');db.exec('PRAGMA journal_mode=WAL; CREATE TABLE IF NOT EXISTS profiles(id TEXT PRIMARY KEY,name TEXT NOT NULL,bio TEXT NOT NULL,gender TEXT NOT NULL,verified INTEGER NOT NULL DEFAULT 0);');
const columns=db.prepare('PRAGMA table_info(profiles)').all().map(c=>c.name);
if(!columns.includes('details'))db.exec("ALTER TABLE profiles ADD COLUMN details TEXT NOT NULL DEFAULT '{}'");
if(!columns.includes('shared_fields'))db.exec("ALTER TABLE profiles ADD COLUMN shared_fields TEXT NOT NULL DEFAULT '[]'");
if(!columns.includes('discovery_visibility'))db.exec("ALTER TABLE profiles ADD COLUMN discovery_visibility TEXT NOT NULL DEFAULT 'discoverable'");
if(!columns.includes('discovery_version'))db.exec('ALTER TABLE profiles ADD COLUMN discovery_version INTEGER NOT NULL DEFAULT 0');
if(!columns.includes('family_name'))db.exec("ALTER TABLE profiles ADD COLUMN family_name TEXT NOT NULL DEFAULT ''");
if(!columns.includes('setup_country'))db.exec("ALTER TABLE profiles ADD COLUMN setup_country TEXT NOT NULL DEFAULT ''");
if(!columns.includes('is_draft'))db.exec('ALTER TABLE profiles ADD COLUMN is_draft INTEGER NOT NULL DEFAULT 0');
db.exec('CREATE TABLE IF NOT EXISTS discovery_passes(account TEXT NOT NULL,subject TEXT NOT NULL,created_at TEXT NOT NULL,PRIMARY KEY(account,subject));CREATE INDEX IF NOT EXISTS profile_discovery ON profiles(verified,discovery_visibility,gender);');
function decode(p){if(!p)return null;const profile={id:p.id,name:p.name,bio:p.bio,gender:p.gender,verified:p.verified,details:normalizeProfilePronouns(JSON.parse(p.details)),sharedFields:p.is_draft?defaultSharedFields:JSON.parse(p.shared_fields)};return{...profile,completion:completion(profile)};}
function ownProfile(row){return row&&{...decode(row),familyName:row.family_name,setupCountry:row.setup_country,isDraft:Boolean(row.is_draft)};}
async function identities(ids){if(!ids.length)return[];try{const r=await fetch((process.env.AUTH_URL||'http://127.0.0.1:4101')+'/internal/member-status',{method:'POST',headers:{'Content-Type':'application/json',Authorization:'Bearer '+sign({sub:'profile-service',scope:'profile-identities'})},body:JSON.stringify({ids}),signal:AbortSignal.timeout(1200)});if(!r.ok)throw Error();return await r.json();}catch{throw new DomainError(503,'Identity status cannot be checked right now. Please try again.');}}
function prefs(id){const p=db.prepare('SELECT discovery_visibility AS visibility,discovery_version AS version FROM profiles WHERE id=?').get(id);if(!p)throw new DomainError(409,'Save your profile before changing discovery settings');return p;}
const handleMedia=profileMedia(db,{identities});
const videos=profileVideo(db,{identities,media:handleMedia});
const voice=profileVoice(db,{media:handleMedia});
const shortlist=savedProfiles(db,{identities,present:row=>({
 ...publicProfile(decode(row)),photos:publicMedia(db,row.id),video:publicVideo(db,row.id),voice:publicVoice(db,row.id),
})});
const handleExport=exportParticipant(db,'profiles');
const handleErasure=domainErasure(db,'profiles',{beforeErase:async account=>{await videos.eraseAccount(account);await voice.eraseAccount(account);}});
serve(Number(process.env.PORT||4103),async(req,url)=>{
 const a=actor(req);
 if(url.pathname.startsWith('/internal/videos/'))return videos.internal(req,url,a);
 if(url.pathname.startsWith('/internal/privacy-export/'))return handleExport(req,url,a);
 if(url.pathname.startsWith('/internal/privacy-erasure/'))return handleErasure(req,url,a);
 if(req.method==='GET'&&url.pathname==='/internal/privacy-export')return internalPrivacyExport(db,'profiles',a);
 if(url.pathname.startsWith('/profiles')&&a.scope)throw new DomainError(403,'Member session required');
 if(url.pathname==='/profiles/me/saved'||url.pathname.startsWith('/profiles/me/saved/'))return shortlist(req,url,a);
 if(url.pathname==='/profiles/me/video'||url.pathname.startsWith('/profiles/me/video/'))return videos.route(req,url,a);
 if(url.pathname==='/profiles/me/voice-introduction')return voice.route(req,url,a);
 if(url.pathname.includes('/media'))return handleMedia(req,url,a);
 const connectionProfile=url.pathname.match(/^\/internal\/connection-profile\/([^/]+)$/);
 if(connectionProfile&&req.method==='GET'){
  if(a.scope!=='connection-profile'||a.sub!=='relationship-service'||typeof a.viewer!=='string'||a.viewer.length>128)throw new DomainError(403,'Relationship profile service required');
  const target=decode(db.prepare('SELECT * FROM profiles WHERE id=?').get(decodeURIComponent(connectionProfile[1])));if(!target)throw new DomainError(404,'Member unavailable');
  const identity=(await identities([target.id]))[0];if(!identity)throw new DomainError(404,'Member unavailable');
  const member={...publicProfile({...target,verified:Number(identity.verified),gender:identity.gender}),photos:publicMedia(db,target.id),video:publicVideo(db,target.id),voice:identity.verified?publicVoice(db,target.id):null},own=decode(db.prepare('SELECT * FROM profiles WHERE id=?').get(a.viewer));
  if(url.searchParams.get('compare')==='1'){
   if(!identity.verified||!own)throw new DomainError(404,'Shared comparison unavailable.');
   return compatibilityReport(own,target);
  }
  return{member,sharedGround:sharedGround(own,member)};
 }
 if(url.pathname==='/internal/member-labels'&&req.method==='POST'){if(a.scope!=='relationships-display'||a.sub!=='relationship-service')throw new DomainError(403,'Relationship service required');const b=await json(req);if(!Array.isArray(b.ids)||b.ids.length>100||b.ids.some(id=>typeof id!=='string'||id.length>128))throw new DomainError(400,'Invalid member references');return b.ids.map(id=>db.prepare('SELECT id,name FROM profiles WHERE id=?').get(id)).filter(Boolean);}
 if(url.pathname==='/profiles/me'){
  if(req.method==='GET'){db.prepare('UPDATE profiles SET verified=?,gender=? WHERE id=?').run(Number(Boolean(a.verified)),a.gender,a.sub);return ownProfile(db.prepare('SELECT * FROM profiles WHERE id=?').get(a.sub))??null;}
  if(req.method==='PUT'){
   const b=await json(req),name=validateText(b.name,60),bio=validateText(b.bio,1000);
   if(bio.length<20)throw new DomainError(400,'Write an introduction of at least 20 characters');
   const existing=decode(db.prepare('SELECT * FROM profiles WHERE id=?').get(a.sub));
   const data=sanitizeProfile({details:b.details??existing?.details,sharedFields:b.sharedFields??existing?.sharedFields});
   db.prepare('INSERT INTO profiles(id,name,bio,gender,verified,details,shared_fields) VALUES(?,?,?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET name=excluded.name,bio=excluded.bio,gender=excluded.gender,verified=excluded.verified,details=excluded.details,shared_fields=excluded.shared_fields,is_draft=0').run(a.sub,name,bio,a.gender,a.verified?1:0,JSON.stringify(data.details),JSON.stringify(data.sharedFields));
   // Referrals are reconciled in the background when the reward service is unavailable.
   if(a.referralCode)void fetch(`${process.env.REFERRAL_URL||'http://127.0.0.1:4104'}/sync`,{method:'POST',headers:{Authorization:req.headers.authorization,'Content-Type':'application/json'},body:'{}',signal:AbortSignal.timeout(1200)})
    .then(response=>response.body?.cancel()).catch(()=>{});
   return ownProfile(db.prepare('SELECT * FROM profiles WHERE id=?').get(a.sub));
  }
 }
 if(url.pathname==='/profiles/me/basics'&&req.method==='PUT'){
  const body=await json(req),name=validateText(body.name,60),familyName=validateText(body.familyName,100);
  const country=regionData.regions.find(region=>region.code===body.country);
  if(!country)throw new DomainError(400,'Choose your country of residence');
  if(/[\u0000-\u001f\u007f]/.test(name+familyName))throw new DomainError(400,'Enter your names on a single line');
  db.prepare(`INSERT INTO profiles(id,name,bio,gender,verified,details,family_name,setup_country,is_draft) VALUES(?,?,'',?,?,?,?,?,1)
   ON CONFLICT(id) DO UPDATE SET name=excluded.name,family_name=excluded.family_name,setup_country=excluded.setup_country,
   details=CASE WHEN profiles.is_draft=1 THEN json_set(profiles.details,'$.country',json_extract(excluded.details,'$.country')) ELSE profiles.details END`).run(a.sub,name,a.gender,Number(Boolean(a.verified)),JSON.stringify({country:country.name}),familyName,country.code);
  return ownProfile(db.prepare('SELECT * FROM profiles WHERE id=?').get(a.sub));
 }
 if(url.pathname==='/profiles/me/discovery'){
  if(req.method==='GET')return prefs(a.sub);
  if(req.method==='PUT'){const b=await json(req);if(!['discoverable','hidden'].includes(b.visibility)||!Number.isSafeInteger(b.version)||b.version<0)throw new DomainError(400,'Choose visibility and the current settings version');prefs(a.sub);const r=db.prepare('UPDATE profiles SET discovery_visibility=?,discovery_version=discovery_version+1 WHERE id=? AND discovery_version=?').run(b.visibility,a.sub,b.version);if(!r.changes)throw new DomainError(409,'Discovery settings changed. Refresh before saving.');return prefs(a.sub);}
  throw new DomainError(405,'Method not allowed');
 }
 if(url.pathname==='/profiles/me/passes'){
  if(req.method==='GET')return db.prepare('SELECT subject,created_at FROM discovery_passes WHERE account=? ORDER BY created_at DESC LIMIT 100').all(a.sub);
  if(req.method==='POST'){const b=await json(req);if(!a.verified)throw new DomainError(403,'Identity verification is required');if(typeof b.subject!=='string'||!/^[A-Za-z0-9_-]{1,128}$/.test(b.subject)||b.subject===a.sub)throw new DomainError(400,'Choose another member');const p=db.prepare("SELECT id FROM profiles WHERE id=? AND discovery_visibility='discoverable' AND verified=1").get(b.subject);if(!p)throw new DomainError(404,'Member unavailable');if(db.prepare('SELECT count(*) AS n FROM discovery_passes WHERE account=?').get(a.sub).n>=1000)throw new DomainError(409,'Your hidden suggestions list is full. Restore suggestions first.');db.prepare('INSERT OR IGNORE INTO discovery_passes VALUES(?,?,?)').run(a.sub,b.subject,new Date().toISOString());return{status:'passed'};}
  if(req.method==='DELETE'){await json(req);db.prepare('DELETE FROM discovery_passes WHERE account=?').run(a.sub);return{status:'restored'};}
  throw new DomainError(405,'Method not allowed');
 }
 if(req.method==='GET'&&['/profiles','/profiles/discovery'].includes(url.pathname)){
  if(!a.verified)throw new DomainError(403,'Complete identity verification before browsing member profiles');
  const after=Number(url.searchParams.get('after')||0);if(!Number.isSafeInteger(after)||after<0)throw new DomainError(400,'Invalid discovery cursor');
  const paged=url.pathname==='/profiles/discovery',size=paged?20:100;
  const rows=db.prepare("SELECT rowid AS cursor,* FROM profiles WHERE id!=? AND is_draft=0 AND discovery_visibility='discoverable' AND gender<>? AND rowid>? AND NOT EXISTS(SELECT 1 FROM discovery_passes p WHERE p.account=? AND p.subject=profiles.id) ORDER BY rowid LIMIT ?").all(a.sub,a.gender,after,a.sub,size+Number(paged));
  const more=paged&&rows.length>size,batch=rows.slice(0,size),authority=await identities(batch.map(r=>r.id)),own=decode(db.prepare('SELECT * FROM profiles WHERE id=?').get(a.sub));
  const saved=db.prepare('SELECT 1 FROM saved_profiles WHERE account=? AND subject=?');
  const items=batch.filter(row=>authority.some(i=>i.id===row.id&&i.verified&&i.gender!==a.gender)).map(row=>{const publicData=publicProfile({...decode(row),verified:1,gender:authority.find(i=>i.id===row.id).gender});return{...publicData,photos:publicMedia(db,row.id),video:publicVideo(db,row.id),voice:publicVoice(db,row.id),sharedGround:sharedGround(own,publicData),saved:Boolean(saved.get(a.sub,row.id)),cursor:String(row.cursor)};});
  return paged?{items,nextCursor:more?String(batch.at(-1).cursor):null}:items;
 }
 const progress=url.pathname.match(/^\/internal\/completion\/([^/]+)$/);
 if(req.method==='GET'&&progress){if(a.scope!=='referrals')throw new DomainError(403,'Service authorization required');const p=decode(db.prepare('SELECT * FROM profiles WHERE id=?').get(decodeURIComponent(progress[1])));return p?.completion||{percent:0,completed:0,total:20,missing:[],version:1};}
 const m=url.pathname.match(/^\/internal\/profiles\/([^/]+)$/);
 if(req.method==='GET'&&m){const p=db.prepare('SELECT id,gender,verified,discovery_visibility,is_draft FROM profiles WHERE id=?').get(decodeURIComponent(m[1]));if(!p)throw new DomainError(404,'Profile not found');const identity=(await identities([p.id]))[0];return{id:p.id,gender:identity?.gender||p.gender,verified:Boolean(identity?.verified),discoverable:!p.is_draft&&p.discovery_visibility==='discoverable'};}
 throw new DomainError(404,'Not found');
});
