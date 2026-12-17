import {exportParticipant} from './export-participant.mjs';
import {cutoverMode,platformFinancial,initializeFinancialMode} from './financial-cutover.mjs';
import {referralCutover} from './referral-cutover.mjs';
import {domainErasure} from './erasure-domain.mjs';
import {internalPrivacyExport} from './privacy-export.mjs';
import {DatabaseSync} from 'node:sqlite';
import {randomBytes,randomUUID} from 'node:crypto';
import {serve,actor,sign,json} from './runtime.mjs';
import {DomainError} from './domain.mjs';
import {initReferralReviews,memberInvitationSQL,referralReviews,rewardCredits,rewardThreshold} from './referral-review.mjs';
const db=new DatabaseSync(process.env.DB_PATH||'referrals.sqlite');
await initializeFinancialMode(db);
db.exec(`PRAGMA journal_mode=WAL;
CREATE TABLE IF NOT EXISTS invite_codes(account TEXT PRIMARY KEY,code TEXT UNIQUE NOT NULL);
CREATE TABLE IF NOT EXISTS referrals(invited TEXT PRIMARY KEY,inviter TEXT NOT NULL,code TEXT NOT NULL,completion INTEGER NOT NULL DEFAULT 0,qualified_at TEXT,created_at TEXT NOT NULL,checked_at TEXT, CHECK(invited<>inviter));
CREATE INDEX IF NOT EXISTS referrals_inviter ON referrals(inviter,created_at);
CREATE INDEX IF NOT EXISTS referrals_pending_order ON referrals(COALESCE(checked_at,created_at)) WHERE qualified_at IS NULL;
CREATE TABLE IF NOT EXISTS credit_ledger(id TEXT PRIMARY KEY,account TEXT NOT NULL,invited TEXT NOT NULL UNIQUE,amount INTEGER NOT NULL CHECK(amount=100),reason TEXT NOT NULL,created_at TEXT NOT NULL);
CREATE INDEX IF NOT EXISTS credits_account ON credit_ledger(account,created_at);`);
initReferralReviews(db);
const cutover=referralCutover(db);
function transaction(work){
 db.exec('BEGIN IMMEDIATE');
 try{const result=work();db.exec('COMMIT');return result;}
 catch(cause){db.exec('ROLLBACK');throw cause;}
}
const reviewRewards=referralReviews(db,{transaction,reconcile});
function ownCode(account){let row=db.prepare('SELECT code FROM invite_codes WHERE account=?').get(account);if(!row){for(let i=0;i<5;i++){const code=randomBytes(9).toString('base64url').toUpperCase();try{db.prepare('INSERT INTO invite_codes VALUES(?,?)').run(account,code);row={code};break;}catch{}}}if(!row)throw new DomainError(503,'Invite codes temporarily unavailable');return row.code;}
function attribute(account,code){
 if(!code)return;
 db.prepare(`INSERT OR IGNORE INTO referrals(invited,inviter,code,created_at,review_ref)
  SELECT ?,account,code,?,lower(hex(randomblob(16))) FROM invite_codes WHERE code=? AND account<>?
  AND NOT EXISTS(SELECT 1 FROM privacy_erasure_receipts WHERE account_ref=?)`).run(account,new Date().toISOString(),code,account,account);
}
async function auth(path,body){
 try{
  const response=await fetch(`${process.env.AUTH_URL||'http://127.0.0.1:4101'}/internal/${path}`,{method:'POST',
   headers:{'Content-Type':'application/json',Authorization:'Bearer '+sign({sub:'referral-service',scope:'referral-attribution'})},
   body:JSON.stringify(body),signal:AbortSignal.timeout(850)});
  return response.ok?await response.json():null;
 }catch{return null;}
}
async function deliverAttributions(code){
 const batch=await auth('referral-attributions',code?{code}:{});
 if(!batch?.items?.length)return;
 for(const item of batch.items)attribute(item.account,item.code);
 await auth('referral-attributions/ack',{accounts:batch.items.map(item=>item.account)});
}
async function reconcile(invited){
 if(cutoverMode==='frozen')return;
 const referral=db.prepare(`SELECT r.* FROM referrals r LEFT JOIN referral_reviews v ON v.invited=r.invited
  WHERE r.invited=? AND r.qualified_at IS NULL AND COALESCE(v.status,'') NOT IN ('held','reversed')`).get(invited);
 if(!referral)return;
 db.prepare('UPDATE referrals SET checked_at=? WHERE invited=? AND qualified_at IS NULL').run(new Date().toISOString(),invited);
 let progress;
 try{const response=await fetch(`${process.env.PROFILE_URL||'http://127.0.0.1:4103'}/internal/completion/${encodeURIComponent(invited)}`,{headers:{Authorization:'Bearer '+sign({sub:'referral-service',scope:'referrals'})},signal:AbortSignal.timeout(1000)});if(!response.ok)return;progress=await response.json();}catch{return;}
 if(!Number.isInteger(progress.percent)||progress.percent<0||progress.percent>100||progress.version!==1)return;
 const eligible=progress.percent>=rewardThreshold&&Boolean((await auth('referral-eligibility',{accounts:[referral.invited,referral.inviter]}))?.eligible);
 transaction(()=>{
  const now=new Date().toISOString();
  const current=db.prepare(`UPDATE referrals SET completion=?,checked_at=? WHERE invited=? AND inviter=? AND qualified_at IS NULL
   AND NOT EXISTS(SELECT 1 FROM referral_reviews WHERE invited=referrals.invited AND status IN ('held','reversed'))`)
   .run(progress.percent,now,invited,referral.inviter);
  if(eligible&&current.changes){
   db.prepare(`INSERT INTO credit_ledger(id,account,invited,amount,reason,created_at)
    VALUES(?,?,?,?,?,?) ON CONFLICT(invited,amount) DO NOTHING`)
    .run(randomUUID(),referral.inviter,invited,rewardCredits,'referral-profile-80',now);
   db.prepare('UPDATE referrals SET qualified_at=? WHERE invited=?').run(now,invited);
  }
 });
}
const handleExport=exportParticipant(db,'referrals');
const handleErasure=domainErasure(db,'referrals');
const pendingFilter="qualified_at IS NULL AND NOT EXISTS(SELECT 1 FROM referral_reviews WHERE invited=referrals.invited AND status IN ('held','reversed'))";
let polling=false;
const poll=setInterval(async()=>{
 if(polling)return;polling=true;
 try{
  await cutover.deliverPending();
  await deliverAttributions();
  const pending=db.prepare(`SELECT invited FROM referrals WHERE ${pendingFilter} ORDER BY COALESCE(checked_at,created_at),rowid LIMIT 12`).all();
  await Promise.allSettled(pending.map(row=>reconcile(row.invited)));
 }catch{console.error('referral_reconciliation_unavailable');}finally{polling=false;}
},15000);
poll.unref();
serve(Number(process.env.PORT||4104),async(req,url)=>{
 const a=actor(req);
 if(url.pathname.startsWith('/staff/')){
  if(req.method==='POST'&&cutoverMode==='frozen')throw new DomainError(503,'Reward review is briefly paused for maintenance.');
  return reviewRewards(req,url,a);
 }
 if(url.pathname.startsWith('/internal/privacy-export/'))return handleExport(req,url,a);
 if(url.pathname.startsWith('/internal/privacy-erasure/'))return handleErasure(req,url,a);
 if(req.method==='GET'&&url.pathname==='/internal/privacy-export')return internalPrivacyExport(db,'referrals',a);
 const validation=url.pathname.match(/^\/internal\/validate\/([A-Z0-9_-]{10,24})$/);
 if(req.method==='GET'&&validation){if(a.scope!=='auth'||a.sub!=='auth-service')throw new DomainError(403,'Service authorization required');if(!db.prepare('SELECT 1 FROM invite_codes WHERE code=?').get(validation[1]))throw new DomainError(400,'Invite code not found');return{valid:true};}
 if(req.method==='GET'&&url.pathname==='/history'){
  if(a.scope)throw new DomainError(403,'Member session required');
  const type=url.searchParams.get('type')||'invitations',before=url.searchParams.get('before');
  if(!['invitations','credits'].includes(type)||before!==null&&!(type==='credits'&&platformFinancial?/^[a-f0-9-]{36}$/:/^[1-9]\d{0,14}$/).test(before)){
   throw new DomainError(400,'Choose a valid referral history view.');
  }
  if(type==='credits'&&platformFinancial){const {items,nextCursor}=await cutover.points(a.sub,before??undefined,20);return {items,nextCursor};}
  const source=type==='invitations'
   ? memberInvitationSQL+' AND r.rowid<? ORDER BY r.rowid DESC LIMIT 21'
   : 'SELECT rowid,id,amount,reason,created_at FROM credit_ledger WHERE account=? AND rowid<? ORDER BY rowid DESC LIMIT 21';
  const rows=db.prepare(source).all(a.sub,Number(before??Number.MAX_SAFE_INTEGER));
  const items=rows.slice(0,20);
  return{items:items.map(({rowid,...item})=>item),nextCursor:rows.length>20?String(items.at(-1).rowid):null};
 }
 if(!['/me','/sync'].includes(url.pathname))throw new DomainError(404,'Not found');
 if((url.pathname==='/me'&&req.method!=='GET')||(url.pathname==='/sync'&&req.method!=='POST'))throw new DomainError(405,'Method not allowed');
 if(req.method==='POST')await json(req);
 if(a.scope)throw new DomainError(403,'Member session required');
 attribute(a.sub,a.referralCode);
 if(url.pathname==='/sync'){await reconcile(a.sub);return{status:'reconciled'};}
 const code=ownCode(a.sub);
 await deliverAttributions(code);
 const pending=db.prepare(`SELECT invited FROM referrals WHERE inviter=? AND ${pendingFilter} ORDER BY COALESCE(checked_at,created_at),rowid LIMIT 8`).all(a.sub);
 await Promise.allSettled(pending.map(r=>reconcile(r.invited)));
 const totals=db.prepare(`SELECT count(*) AS invited,COALESCE(sum(r.qualified_at IS NOT NULL AND COALESCE(v.status,'')<>'reversed'),0) AS qualified,
  COALESCE(sum(v.status='held'),0) AS held,COALESCE(sum(v.status='reversed'),0) AS reversed,
  COALESCE(sum(r.qualified_at IS NULL AND COALESCE(v.status,'') NOT IN ('held','reversed')),0) AS pending
  FROM referrals r LEFT JOIN referral_reviews v ON v.invited=r.invited WHERE r.inviter=?`).get(a.sub);
 const authority=platformFinancial?await cutover.points(a.sub,undefined,url.searchParams.get('summary')==='1'?1:100):null;
 const summary={code,rewardPerReferral:rewardCredits,threshold:rewardThreshold,balance:authority?.balance??db.prepare('SELECT COALESCE(sum(amount),0) AS balance FROM credit_ledger WHERE account=?').get(a.sub).balance,...totals,spendingEnabled:false};
 if(url.searchParams.get('summary')==='1')return summary;
 return{...summary,referrals:db.prepare(memberInvitationSQL+' ORDER BY r.created_at DESC,r.rowid DESC LIMIT 100').all(a.sub).map(({rowid,...item})=>item),ledger:authority?.items??db.prepare('SELECT id,amount,reason,created_at FROM credit_ledger WHERE account=? ORDER BY created_at DESC LIMIT 100').all(a.sub)};
});
