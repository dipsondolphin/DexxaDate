import {eraseDateSafety} from './date-safety-store.mjs';
import {DomainError} from './domain.mjs';
import {json,sign} from './runtime.mjs';
import {accountFingerprint,initErasureFence} from './erasure-fence.mjs';

export function domainErasure(db,service,{beforeErase}={}){
 initErasureFence(db,service);
 function check(account){
  if(service==='relationships'&&db.prepare("SELECT 1 FROM reports WHERE (reporter=? OR subject=?) AND status IN ('received','reviewing') LIMIT 1").get(account,account))return{ready:false,reason:'unresolved_safety_cases'};
  if(service==='hospitality'&&db.prepare("SELECT 1 FROM bookings b JOIN venues v ON v.id=b.venue_id LEFT JOIN availability s ON s.id=b.slot_id WHERE v.owner=? AND b.account<>? AND b.status NOT IN ('cancelled','completed') AND (s.ends_at IS NULL OR s.ends_at>?) LIMIT 1").get(account,account,new Date().toISOString()))return{ready:false,reason:'other_member_reservations'};
  return{ready:true};
 }
 function erase(account,job){
  const hash=accountFingerprint(account),prior=db.prepare('SELECT * FROM privacy_erasure_receipts WHERE account_hash=?').get(hash);
  if(prior){if(prior.job_id!==job)throw new DomainError(409,'Account was already processed under another erasure receipt');return{service,job,accountHash:hash,erased:true,erasedAt:prior.erased_at,replayed:true};}
  const ready=check(account);if(!ready.ready)throw new DomainError(409,ready.reason);
  const anon='erased-'+job;
  const run=(sql,...args)=>db.prepare(sql).run(...args);
  run('DELETE FROM privacy_export_pages WHERE account=?',account);run('DELETE FROM privacy_export_snapshots WHERE account=?',account);
  switch(service){
   case 'profiles':
    run('DELETE FROM saved_profiles WHERE account=? OR subject=?',account,account);
    for(const table of ['profile_video_sources','profile_video_jobs','profile_voice_uploads','media_original_chunks','media_originals','profile_media_chunks','profile_media','profile_media_settings','media_upload_requests'])run(`DELETE FROM ${table} WHERE account=?`,account);
    run('DELETE FROM media_review_audit WHERE owner=?',account);run("UPDATE media_review_audit SET reviewer=?,note='' WHERE reviewer=?",anon,account);
    run('DELETE FROM discovery_passes WHERE account=? OR subject=?',account,account);run('DELETE FROM profiles WHERE id=?',account);break;
   case 'relationships':
      eraseDateSafety(db,account);
      run("UPDATE operations_audit SET reference='erased-record',note='' WHERE event GLOB 'fraud.*' AND reference IN (SELECT id FROM reports WHERE reporter=? OR subject=?)",account,account);
      run('DELETE FROM fraud_reviews WHERE subject=? OR reference IN (SELECT id FROM reports WHERE reporter=?)',account,account);
      for(const table of ['notification_outbox','notification_preference_events','notification_preferences'])run('DELETE FROM '+table+' WHERE account=?',account);
      run("UPDATE operations_audit SET reference='erased-record',note='' WHERE reference IN (SELECT id FROM chat_photos WHERE owner=?)",account);run('DELETE FROM chat_photo_review_access WHERE owner=? OR reviewer=?',account,account);run('DELETE FROM chat_photo_chunks WHERE account=?',account);run('DELETE FROM chat_photos WHERE owner=?',account);run('DELETE FROM chat_photo_preferences WHERE account=?',account);
      run("UPDATE operations_audit SET reference='erased-record',note='' WHERE reference IN (SELECT id FROM voice_notes WHERE owner=?)",account);
      run('DELETE FROM voice_review_access WHERE owner=? OR reviewer=?',account,account);run('DELETE FROM voice_payloads WHERE account=?',account);run('DELETE FROM voice_notes WHERE owner=?',account);run('DELETE FROM voice_preferences WHERE account=?',account);
    // Preserve the other participant's authored messages; close and anonymize the shared relationship.
    run('DELETE FROM messages WHERE sender=?',account);run('DELETE FROM conversation_reads WHERE account=?',account);run('DELETE FROM live_preferences WHERE account=?',account);run('DELETE FROM call_locks WHERE account=?',account);run("UPDATE call_sessions SET caller=CASE WHEN caller=? THEN ? ELSE caller END,callee=CASE WHEN callee=? THEN ? ELSE callee END,caller_session='',callee_session='',request_hash='',client_id=id WHERE caller=? OR callee=?",account,anon,account,anon,account,account);run('DELETE FROM connection_events WHERE actor=?',account);
    run("UPDATE operations_audit SET reference='erased-record',note='' WHERE reference IN (SELECT id FROM support_tickets WHERE account=?) OR reference IN (SELECT id FROM reports WHERE reporter=?)",account,account);
    run("UPDATE operations_audit SET actor=?,note='' WHERE actor=?",anon,account);
    run('DELETE FROM reports WHERE reporter=?',account);run('UPDATE reports SET subject=CASE WHEN subject=? THEN ? ELSE subject END,assigned_to=CASE WHEN assigned_to=? THEN \'\' ELSE assigned_to END WHERE subject=? OR assigned_to=?',account,anon,account,account,account);
    run('UPDATE support_tickets SET assigned_to=\'\' WHERE assigned_to=?',account);run('DELETE FROM support_tickets WHERE account=?',account);
    run('DELETE FROM support_ticket_messages WHERE account=?',account);
    run('DELETE FROM conversation_organization WHERE account=?',account);
    run('DELETE FROM blocks WHERE actor=? OR subject=?',account,account);run('DELETE FROM safety_audit WHERE actor=?',account);run('UPDATE safety_audit SET subject=? WHERE subject=?',anon,account);
    run('DELETE FROM notifications WHERE account=?',account);run('DELETE FROM staff_members WHERE account=?',account);
    run("UPDATE connections SET initiator=CASE WHEN initiator=? THEN ? ELSE initiator END,recipient=CASE WHEN recipient=? THEN ? ELSE recipient END,status='closed',paused=1,proposed_stage=NULL WHERE initiator=? OR recipient=?",account,anon,account,anon,account,account);break;
   case 'referrals':
    if(db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='referral_point_outbox'").get())run('DELETE FROM referral_point_outbox WHERE account=?',account);
    run('DELETE FROM referral_review_audit WHERE invited=? OR inviter=?',account,account);
    run('UPDATE referral_review_audit SET actor=? WHERE actor=?',anon,account);
    run('DELETE FROM referral_reviews WHERE invited=? OR inviter=?',account,account);
    run('DELETE FROM credit_ledger WHERE account=?',account);run('UPDATE credit_ledger SET invited=? WHERE invited=?',anon,account);
    run('DELETE FROM referrals WHERE invited=? OR inviter=?',account,account);run('DELETE FROM invite_codes WHERE account=?',account);break;
   case 'membership':
    run('DELETE FROM saved_searches WHERE account=?',account);
    run("UPDATE billing_orders SET account=?,quote_id='',client_id=id,request_hash='',consent_version='',credential_version=0,launch_envelope=NULL,provider_customer='' WHERE account=?",anon,account);
    run("UPDATE billing_subscriptions SET account=?,customer_ref='' WHERE account=?",anon,account);run('UPDATE billing_periods SET account=? WHERE account=?',anon,account);
    run('DELETE FROM billing_jobs WHERE account=?',account);run('DELETE FROM billing_notices WHERE account=?',account);
    run("UPDATE billing_audit SET account=?,actor=CASE WHEN actor=? THEN ? ELSE actor END,note='' WHERE account=?",anon,account,anon,account);run("UPDATE billing_audit SET actor=?,note='' WHERE actor=?",anon,account);
    run('DELETE FROM memberships WHERE account=?',account);run('DELETE FROM daily_usage WHERE account=?',account);run('UPDATE daily_usage SET reference=? WHERE reference=?',anon,account);run('DELETE FROM checkout_intents WHERE account=?',account);break;
   case 'hospitality':
    run('DELETE FROM venue_event_registrations WHERE account=? OR event_id IN (SELECT id FROM venue_events WHERE owner=?)',account,account);
    run('DELETE FROM venue_events WHERE owner=?',account);
    run('DELETE FROM bookable_slots WHERE owner=?',account);
    run('DELETE FROM venue_review_audit WHERE owner=?',account);
    run('UPDATE venue_review_audit SET actor=? WHERE actor=?',anon,account);
    run('DELETE FROM venue_review_state WHERE owner=?',account);
    run('DELETE FROM bookings WHERE account=?',account);
    for(const venue of db.prepare('SELECT id FROM venues WHERE owner=?').all(account)){
     if(db.prepare('SELECT 1 FROM bookings WHERE venue_id=? LIMIT 1').get(venue.id)){
      run('DELETE FROM availability WHERE venue_id=? AND id NOT IN (SELECT slot_id FROM bookings WHERE venue_id=?)',venue.id,venue.id);
      run("UPDATE venues SET owner=?,name='Former venue',city='',country='',description='',amenities='[]',price_usd=0,status='removed',featured=0 WHERE id=?",anon,venue.id);
     }else{run('DELETE FROM availability WHERE venue_id=?',venue.id);run('DELETE FROM venues WHERE id=?',venue.id);}
    }
    run('DELETE FROM partner_applications WHERE account=?',account);run('DELETE FROM partner_quotes WHERE account=?',account);break;
   default:throw new DomainError(400,'Unknown erasure participant');
  }
  const erasedAt=new Date().toISOString();run('INSERT INTO privacy_erasure_receipts VALUES(?,?,?,?)',hash,job,erasedAt,account);
  return{service,job,accountHash:hash,erased:true,erasedAt,replayed:false};
 }
 return async(req,url,a)=>{
  if(typeof a.account!=='string'||!/^[A-Za-z0-9_-]{1,128}$/.test(a.account)||a.sub!=='privacy-coordinator')throw new DomainError(403,'Erasure coordinator required');
  if(url.pathname==='/internal/privacy-erasure/check'&&req.method==='POST'&&a.scope==='privacy-erasure-check'){await json(req);return{service,...check(a.account)};}
  if(url.pathname!=='/internal/privacy-erasure/erase'||req.method!=='POST'||a.scope!=='privacy-erasure'||typeof a.job!=='string'||!/^[a-f0-9-]{36}$/.test(a.job)||typeof a.lease!=='string')throw new DomainError(403,'Account-bound erasure permit required');
  await json(req);
  try{const r=await fetch((process.env.AUTH_URL||'http://127.0.0.1:4101')+'/internal/privacy/permit',{method:'POST',headers:{'Content-Type':'application/json',Authorization:'Bearer '+sign({sub:service+'-service',scope:'erasure-participant'})},body:JSON.stringify({job:a.job,lease:a.lease,account:a.account,service}),signal:AbortSignal.timeout(1500)});if(!r.ok)throw new DomainError(r.status===403?403:503,'Erasure permit unavailable');}catch(e){throw e.status?e:new DomainError(503,'Erasure authority unavailable');}
  if(beforeErase)await beforeErase(a.account);
  db.exec('BEGIN IMMEDIATE');try{const result=erase(a.account,a.job);db.exec('COMMIT');return result;}catch(e){db.exec('ROLLBACK');throw e;}
 };
}
