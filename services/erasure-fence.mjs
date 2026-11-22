import {createHash} from 'node:crypto';
export const accountFingerprint=account=>createHash('sha256').update('solace-account-erasure-v1:'+account).digest('hex');
const ownership={
 auth:{trusted_devices:['account'],fraud_reviews:['subject'],notification_mail_receipts:['account'],notification_mail_payloads:['account'],identity_attempts:['account'],identity_attestations:['account'],identity_audit:['account','actor'],identity_notices:['account'],accounts:['id'],sessions:['account'],auth_audit:['account'],mfa_factors:['account'],mfa_recovery:['account'],mfa_challenges:['account'],mfa_failures:['account'],account_actions:['account'],privacy_settings:['account'],privacy_consents:['account'],privacy_consent_events:['account'],moderation_cases:['account','created_by','resolved_by'],moderation_appeals:['account','reviewed_by'],moderation_access:['account'],moderation_audit:['account','actor'],moderation_notices:['account']},
 profiles:{profiles:['id'],discovery_passes:['account','subject'],profile_media:['account'],profile_media_chunks:['account'],profile_media_settings:['account'],media_upload_requests:['account'],media_review_audit:['owner','reviewer'],profile_video_jobs:['account'],profile_video_sources:['account'],profile_voice_uploads:['account'],media_originals:['account'],media_original_chunks:['account']},
 relationships:{fraud_reviews:['subject'],trusted_contact_codes:['account'],trusted_date_contacts:['owner','recipient'],date_safety_plans:['owner'],notification_preferences:['account'],notification_preference_events:['account'],notification_outbox:['account'],chat_photos:['owner'],chat_photo_preferences:['account'],chat_photo_chunks:['account'],chat_photo_review_access:['owner','reviewer'],voice_notes:['owner'],voice_preferences:['account'],voice_payloads:['account'],voice_review_access:['owner','reviewer'],connections:['initiator','recipient'],messages:['sender'],blocks:['actor','subject'],reports:['reporter','subject'],safety_audit:['actor','subject'],staff_members:['account'],support_tickets:['account'],operations_audit:['actor'],notifications:['account'],connection_events:['actor'],conversation_reads:['account'],live_preferences:['account'],call_sessions:['caller','callee'],call_locks:['account']},
 referrals:{invite_codes:['account'],referrals:['invited','inviter'],credit_ledger:['account','invited'],referral_reviews:['invited','inviter'],referral_review_audit:['invited','inviter','actor']},
 membership:{billing_orders:['account'],billing_subscriptions:['account'],billing_periods:['account'],billing_jobs:['account'],billing_audit:['account','actor'],billing_notices:['account'],memberships:['account'],daily_usage:['account','reference'],checkout_intents:['account']},
 hospitality:{partner_applications:['account'],venues:['owner'],bookings:['account'],partner_quotes:['account']},
};
export function initErasureFence(db,service){
 // Retain only opaque account IDs and receipts as a technical resurrection denylist.
 // Native SQL guards also protect writes made by another SQLite connection.
 db.exec(`PRAGMA secure_delete=ON; CREATE TABLE IF NOT EXISTS privacy_erasure_receipts(account_hash TEXT PRIMARY KEY,job_id TEXT UNIQUE NOT NULL,erased_at TEXT NOT NULL,account_ref TEXT UNIQUE NOT NULL);`);
 const tables={...ownership[service],privacy_export_pages:['account'],privacy_export_snapshots:['account'],...(service==='auth'?{location_privacy:['account'],network_risk_signals:['account'],network_risk_audit:['account','actor'],privacy_export_jobs:['account'],privacy_export_chunks:['account']}:{})};
 if(service==='relationships')Object.assign(tables,{support_ticket_messages:['account'],conversation_organization:['account']});
 if(service==='membership')tables.saved_searches=['account'];
 if(service==='profiles')tables.saved_profiles=['account','subject'];
 if(service==='hospitality')Object.assign(tables,{venue_review_state:['owner'],venue_review_audit:['owner','actor'],bookable_slots:['owner'],venue_events:['owner'],venue_event_registrations:['account']});
 for(const [table,columns] of Object.entries(tables)){
  if(!db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name=?").get(table))continue;
  const denied=columns.map(column=>`EXISTS(SELECT 1 FROM privacy_erasure_receipts WHERE account_ref=NEW.${column})`).join(' OR ');
  for(const operation of ['INSERT','UPDATE'])db.exec(`CREATE TRIGGER IF NOT EXISTS privacy_fence_${table}_${operation} BEFORE ${operation} ON ${table} WHEN ${denied} BEGIN SELECT RAISE(ABORT,'erased_account_write_denied'); END;`);
 }
 if(service==='hospitality')for(const table of ['availability','bookings'])for(const op of ['INSERT','UPDATE'])db.exec(`CREATE TRIGGER IF NOT EXISTS privacy_venue_${table}_${op} BEFORE ${op} ON ${table} WHEN NOT EXISTS(SELECT 1 FROM venues v WHERE v.id=NEW.venue_id${op==='INSERT'?" AND v.status<>'removed'":''}) BEGIN SELECT RAISE(ABORT,'erased_venue_write_denied'); END;`);
}
