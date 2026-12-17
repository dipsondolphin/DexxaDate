import {DomainError} from './domain.mjs';
import {cutoverMode,financialCall,platformFinancial} from './financial-cutover.mjs';

// SQLite owns qualification and staff review. The same transaction records a
// durable delivery whenever those actions affect the PostgreSQL points ledger.
export function referralCutover(db){
 db.exec(`
  CREATE TABLE IF NOT EXISTS referral_point_outbox(revision INTEGER PRIMARY KEY AUTOINCREMENT,account TEXT NOT NULL,award TEXT NOT NULL,held INTEGER NOT NULL);
  CREATE INDEX IF NOT EXISTS referral_outbox_owner ON referral_point_outbox(account,revision);
  CREATE TABLE IF NOT EXISTS referral_cutover_mode(id INTEGER PRIMARY KEY CHECK(id=1),active INTEGER NOT NULL);
 `);
 db.prepare('INSERT INTO referral_cutover_mode VALUES(1,?) ON CONFLICT(id) DO UPDATE SET active=excluded.active').run(Number(platformFinancial));
 const enabled='(SELECT active FROM referral_cutover_mode WHERE id=1)=1';
 const reviewEvent=`INSERT INTO referral_point_outbox(account,award,held)
  SELECT account,id,NEW.status='held' FROM credit_ledger WHERE invited=NEW.invited AND amount=100;`;
 db.exec(`
  CREATE TRIGGER IF NOT EXISTS referral_outbox_credit AFTER INSERT ON credit_ledger WHEN ${enabled} BEGIN
   INSERT INTO referral_point_outbox(account,award,held) VALUES(NEW.account,coalesce(NEW.reversal_of,NEW.id),
    coalesce((SELECT status='held' FROM referral_reviews WHERE invited=NEW.invited),0));
  END;
  CREATE TRIGGER IF NOT EXISTS referral_outbox_review_insert AFTER INSERT ON referral_reviews WHEN ${enabled} BEGIN ${reviewEvent} END;
  CREATE TRIGGER IF NOT EXISTS referral_outbox_review_update AFTER UPDATE ON referral_reviews WHEN ${enabled} BEGIN ${reviewEvent} END;
 `);
 const find=db.prepare('SELECT id,created_at FROM credit_ledger WHERE id=? AND account=? AND amount=100');
 const reversal=db.prepare('SELECT id,created_at FROM credit_ledger WHERE reversal_of=? AND account=?');
 const queued=db.prepare('SELECT * FROM referral_point_outbox WHERE account=? ORDER BY revision LIMIT 21');
 const remove=db.prepare('DELETE FROM referral_point_outbox WHERE revision=?');
 const wire=row=>({sourceId:row.id,recordedAt:new Date(row.created_at).toISOString()});
 async function drain(account){
  const rows=queued.all(account);
  for(const event of rows.slice(0,20)){
   const award=find.get(event.award,account),reversed=reversal.get(event.award,account);
   if(!award)continue;
   const result=await financialCall('referral-service','points/apply','cutover-points-write',account,{
    revision:event.revision,held:Boolean(event.held),award:wire(award),...(reversed?{reversal:wire(reversed)}:{}),
   });
   if(result?.saved!==true&&result?.erased!==true)throw new DomainError(503,'Credit delivery is temporarily unavailable.');
   remove.run(event.revision);
  }
 }
 async function points(account,before,limit){
  await drain(account);
  if(queued.get(account))throw new DomainError(503,'Your credit balance is updating. Please try again.');
  const result=await financialCall('referral-service','points','cutover-points',account,{before,limit});
  if(queued.get(account)||!Number.isSafeInteger(result?.balance)||!Array.isArray(result.items))throw new DomainError(503,'Your credit balance is updating. Please try again.');
  return result;
 }
 async function deliverPending(){
  if(cutoverMode==='legacy')return;
  const pending=db.prepare('SELECT account FROM referral_point_outbox GROUP BY account ORDER BY min(revision) LIMIT 12').all();
  await Promise.allSettled(pending.map(row=>drain(row.account)));
 }
 return {points,deliverPending};
}
