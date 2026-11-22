import {randomUUID} from 'node:crypto';
import {actor,json,sign} from './runtime.mjs';
import {DomainError} from './domain.mjs';

export const rewardCredits=100;
export const rewardThreshold=80;
const reference=/^[a-f0-9]{32}$/;
const fraudReasons=['duplicate_account','false_profile','reward_manipulation'];
const reviewerRoles=['global_admin','admin','security'];
const adminRoles=['global_admin','admin'];

export function initReferralReviews(db){
 db.exec('BEGIN IMMEDIATE');
 try{
  if(!db.prepare('PRAGMA table_info(referrals)').all().some(column=>column.name==='review_ref')){
   db.exec(`ALTER TABLE referrals ADD COLUMN review_ref TEXT;
    UPDATE referrals SET review_ref=lower(hex(randomblob(16))) WHERE review_ref IS NULL;`);
  }
  if(!db.prepare('PRAGMA table_info(credit_ledger)').all().some(column=>column.name==='reversal_of')){
   db.exec(`ALTER TABLE credit_ledger RENAME TO credit_awards_legacy;
    CREATE TABLE credit_ledger(id TEXT PRIMARY KEY,account TEXT NOT NULL,invited TEXT NOT NULL,
     amount INTEGER NOT NULL CHECK(amount IN (100,-100)),reason TEXT NOT NULL,created_at TEXT NOT NULL,
     reversal_of TEXT UNIQUE, UNIQUE(invited,amount),
     CHECK((amount=100 AND reversal_of IS NULL) OR (amount=-100 AND reversal_of IS NOT NULL)));
    INSERT INTO credit_ledger(rowid,id,account,invited,amount,reason,created_at)
     SELECT rowid,id,account,invited,amount,reason,created_at FROM credit_awards_legacy;
    DROP TABLE credit_awards_legacy;
    CREATE TRIGGER referral_ledger_reversal_link BEFORE INSERT ON credit_ledger
    WHEN NEW.amount=-100 AND NOT EXISTS(SELECT 1 FROM credit_ledger award WHERE award.id=NEW.reversal_of
     AND award.invited=NEW.invited AND award.account=NEW.account AND award.amount=100)
    BEGIN SELECT RAISE(ABORT,'referral_reversal_without_award'); END;`);
  }
  db.exec(`CREATE UNIQUE INDEX IF NOT EXISTS referrals_review_ref ON referrals(review_ref);
   CREATE INDEX IF NOT EXISTS credits_account ON credit_ledger(account,created_at);
   CREATE TABLE IF NOT EXISTS referral_reviews(invited TEXT PRIMARY KEY,inviter TEXT NOT NULL,
    status TEXT NOT NULL CHECK(status IN ('held','released','reversed')),version INTEGER NOT NULL,
    reason TEXT NOT NULL,updated_at TEXT NOT NULL);
   CREATE INDEX IF NOT EXISTS referral_reviews_status ON referral_reviews(status,updated_at);
   CREATE INDEX IF NOT EXISTS referral_reviews_inviter ON referral_reviews(inviter);
   CREATE TABLE IF NOT EXISTS referral_review_audit(id INTEGER PRIMARY KEY AUTOINCREMENT,invited TEXT NOT NULL,
    inviter TEXT NOT NULL,actor TEXT NOT NULL,role TEXT NOT NULL,action TEXT NOT NULL,reason TEXT NOT NULL,
    version INTEGER NOT NULL,created_at TEXT NOT NULL);
   CREATE INDEX IF NOT EXISTS referral_audit_invited ON referral_review_audit(invited,id);
   CREATE INDEX IF NOT EXISTS referral_audit_inviter ON referral_review_audit(inviter);
   CREATE INDEX IF NOT EXISTS referral_audit_actor ON referral_review_audit(actor);`);
  db.exec('COMMIT');
 }catch(cause){db.exec('ROLLBACK');throw cause;}
}

const statusSQL="CASE WHEN v.status IN ('held','reversed') THEN v.status WHEN r.qualified_at IS NULL THEN 'pending' ELSE 'awarded' END";
export const memberInvitationSQL=`SELECT r.rowid,substr(r.invited,1,8) AS reference,r.review_ref AS reviewReference,
 r.completion,r.qualified_at,r.created_at,${statusSQL} AS rewardStatus
 FROM referrals r LEFT JOIN referral_reviews v ON v.invited=r.invited WHERE r.inviter=?`;

const recentActivity=`EXISTS (SELECT 1 FROM referrals recent WHERE recent.inviter=r.inviter AND recent.created_at>=? LIMIT 1 OFFSET 4)`;
const reviewSource='FROM referrals r LEFT JOIN referral_reviews v ON v.invited=r.invited';
const fields=`r.review_ref AS reference,r.completion,r.created_at AS joinedAt,r.qualified_at AS earnedAt,
 ${statusSQL} AS rewardStatus,COALESCE(v.status,'') AS reviewStatus,COALESCE(v.version,0) AS version,
 COALESCE(v.reason,'') AS reason,v.updated_at AS reviewedAt`;

export function referralReviews(db,{transaction,reconcile}){
 function get(id){return db.prepare(`SELECT r.inviter,r.invited,${fields} ${reviewSource} WHERE r.review_ref=?`).get(id);}
 function requireReview(id){
  const row=get(id);
  if(!row)throw new DomainError(404,'Referral reward not found');
  return row;
 }
 function view({invited,inviter,...row}){return row;}

 async function staff(req,admin=false){
  const claims=actor(req);
  if(claims.scope)throw new DomainError(403,'Staff session required');
  const roles=admin?adminRoles:reviewerRoles;
  try{
   const response=await fetch((process.env.RELATIONSHIP_URL||'http://127.0.0.1:4102')+'/staff/referral-context',{
    headers:{Authorization:req.headers.authorization},signal:AbortSignal.timeout(1100),
   });
   if([401,403].includes(response.status))throw new DomainError(response.status,'An authenticator-confirmed referral reviewer is required');
   if(!response.ok)throw Error();
   const {role}=await response.json();
   if(!roles.includes(role))throw new DomainError(403,'An admin is required to reverse credits');
   return role;
  }catch(cause){throw cause.status?cause:new DomainError(503,'Referral staff authorization unavailable');}
 }

 async function confirmReversal(req,claims,id,body){
  try{
   const response=await fetch((process.env.AUTH_URL||'http://127.0.0.1:4101')+'/internal/referral-reversal-proof',{
    method:'POST',headers:{'Content-Type':'application/json',Authorization:'Bearer '+sign({
     sub:'referral-service',scope:'referral-reversal',account:claims.sub,
    })},
    body:JSON.stringify({token:req.headers.authorization.replace(/^Bearer /,''),reference:id,password:body.password,code:body.code}),
    signal:AbortSignal.timeout(1500),
   });
   if(!response.ok)throw new DomainError(response.status,(await response.json()).error||'Credit reversal could not be authorized');
  }catch(cause){throw cause.status?cause:new DomainError(503,'Credit reversal authorization unavailable');}
 }

 function checkAction(row,claims,action,version){
  if(row.inviter===claims.sub||row.invited===claims.sub)throw new DomainError(403,'Another staff member must review this referral');
  if(row.version!==version)throw new DomainError(409,'Review changed. Refresh to see the current status');
  const canHold=action==='hold'&&!['held','reversed'].includes(row.reviewStatus);
  const canRelease=action==='release'&&row.reviewStatus==='held';
  const canReverse=action==='reverse'&&row.reviewStatus==='held'&&row.earnedAt;
  if(!canHold&&!canRelease&&!canReverse)throw new DomainError(409,'This referral cannot move to that status');
 }

 return async function route(req,url,claims){
  const path=url.pathname;
  if(path==='/staff/rewards'&&req.method==='GET'){
   await staff(req);
   const selected=url.searchParams.get('view')??'held',before=url.searchParams.get('before');
   if(!['held','activity','all','reversed'].includes(selected)||before!==null&&!/^[1-9]\d{0,14}$/.test(before)){
    throw new DomainError(400,'Choose a valid reward review view');
   }
   const cutoff=new Date(Date.now()-86400000).toISOString();
   const filter=selected==='activity'?`AND r.created_at>=? AND ${recentActivity}`:
    selected==='all'?'':'AND v.status=?';
   const params=selected==='activity'?[cutoff,cutoff]:selected==='all'?[]:[selected];
   const rows=db.prepare(`SELECT r.rowid AS cursor,${fields},CASE WHEN r.created_at>=? AND ${recentActivity} THEN 1 ELSE 0 END AS recentActivity
    ${reviewSource} WHERE r.rowid<? ${filter} ORDER BY r.rowid DESC LIMIT 21`)
    .all(cutoff,cutoff,Number(before??Number.MAX_SAFE_INTEGER),...params);
   return {items:rows.slice(0,20).map(({cursor,...item})=>item),nextCursor:rows.length>20?String(rows[19].cursor):null};
  }
  const match=path.match(/^\/staff\/rewards\/([a-f0-9]{32})(?:\/(hold|release|reverse))?$/);
  if(!match||!reference.test(match[1]))throw new DomainError(404,'Referral reward not found');
  const [,id,action]=match;
  if(!action&&req.method==='GET'){
   await staff(req);
   const row=requireReview(id);
   const events=db.prepare(`SELECT role,action,reason,created_at AS at FROM referral_review_audit
    WHERE invited=? ORDER BY id DESC LIMIT 21`).all(row.invited);
   return{...view(row),events:events.slice(0,20),moreEvents:events.length>20};
  }
  if(!action||req.method!=='POST')throw new DomainError(405,'Method not allowed');
  await staff(req,action==='reverse');
  const body=await json(req);
  const fieldsAllowed=action==='reverse'?['reason','version','password','code']:['reason','version'];
  if(!Number.isSafeInteger(body.version)||body.version<0||Object.keys(body).some(key=>!fieldsAllowed.includes(key))||
   (action==='release'?body.reason!=='cleared':!fraudReasons.includes(body.reason))){
   throw new DomainError(400,'Choose a valid review reason and refresh the referral before acting');
  }
  checkAction(requireReview(id),claims,action,body.version);
  if(action==='reverse')await confirmReversal(req,claims,id,body);
  const role=await staff(req,action==='reverse');

  const result=transaction(()=>{
   const row=requireReview(id);
   checkAction(row,claims,action,body.version);
   const now=new Date().toISOString(),version=row.version+1;
   if(action==='reverse'){
    const award=db.prepare('SELECT id,amount FROM credit_ledger WHERE invited=? AND account=? AND amount>0').get(row.invited,row.inviter);
    if(!award||award.amount!==rewardCredits)throw new DomainError(409,'The original award could not be verified');
    const debit=db.prepare(`INSERT INTO credit_ledger(id,account,invited,amount,reason,created_at,reversal_of)
     VALUES(?,?,?,?,'referral-reversed',?,?) ON CONFLICT(invited,amount) DO NOTHING`)
     .run(randomUUID(),row.inviter,row.invited,-award.amount,now,award.id);
    if(!debit.changes)throw new DomainError(409,'Credits have already been reversed');
   }
   const next={hold:'held',release:'released',reverse:'reversed'}[action];
   db.prepare(`INSERT INTO referral_reviews(invited,inviter,status,version,reason,updated_at) VALUES(?,?,?,?,?,?)
    ON CONFLICT(invited) DO UPDATE SET status=excluded.status,version=excluded.version,reason=excluded.reason,updated_at=excluded.updated_at`)
    .run(row.invited,row.inviter,next,version,body.reason,now);
   db.prepare(`INSERT INTO referral_review_audit(invited,inviter,actor,role,action,reason,version,created_at)
    VALUES(?,?,?,?,?,?,?,?)`).run(row.invited,row.inviter,claims.sub,role,action,body.reason,version,now);
   return{member:view(requireReview(id)),invited:row.invited};
  });
  if(action==='release')await reconcile(result.invited).catch(()=>{});
  const latest=action==='release'?get(id):null;
  return latest?view(latest):result.member;
 };
}
