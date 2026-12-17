import {expireDateSafety,openDateDetails} from './date-safety-store.mjs';
import {openNotification,notificationPreview} from './notification-mail-store.mjs';
import {decryptChatPhoto,expireChatPhotos} from './chat-photo-store.mjs';
import {decryptVoice,expireVoice} from './voice-store.mjs';
import {DomainError} from './domain.mjs';
import {decryptMediaChunk} from './media-store.mjs';
import {decodeOriginal,expireOriginals} from './media-originals.mjs';

// Fixed projections deliberately exclude credentials, staff notes and other members' submissions.
export const exportQueries = {
 platform:{accountData:null},
 auth: {
  optionalEmailReceipts:'SELECT id,category,mode,status,created_at,expires_at,attempts,last_error FROM notification_mail_receipts WHERE account=? ORDER BY created_at',
  optionalEmailPreviews:"SELECT id,account,payload FROM notification_mail_payloads WHERE account=? AND id IN (SELECT id FROM notification_mail_receipts WHERE status='preview') AND expires_at>cast(unixepoch('subsec')*1000 AS INTEGER) ORDER BY id",
  account:'SELECT id,email,gender,age,verified,email_verified,email_verification_source,deletion_requested_at FROM accounts WHERE id=?',
  rememberedBrowsers:`SELECT id,label,created_at,last_seen_at,expires_at FROM trusted_devices
   WHERE account=? AND expires_at>unixepoch() AND credential_version=(SELECT auth_version FROM accounts WHERE id=?) ORDER BY created_at`,
  sessions:'SELECT id,label,created_at,expires_at,revoked_at,mfa_method FROM sessions WHERE account=? ORDER BY rowid',
  securityActivity:'SELECT event,reference,created_at FROM auth_audit WHERE account=? ORDER BY id',
  preferences:'SELECT purpose,granted,notice_version,updated_at FROM privacy_consents WHERE account=? ORDER BY purpose',
  preferenceHistory:'SELECT purpose,granted,notice_version,created_at FROM privacy_consent_events WHERE account=? ORDER BY id',
  deletionRequests:'SELECT id,status,created_at,cancelled_at FROM privacy_deletion_requests WHERE account=? ORDER BY created_at',
  exportRequests:'SELECT id,status,bytes,records,created_at,expires_at,completed_at FROM privacy_export_jobs WHERE account=? ORDER BY created_at',
  accountDecisions:'SELECT id,action,reason_code,member_reason,created_at,until_at,status,resolved_at,resolution FROM moderation_cases WHERE account=? ORDER BY rowid',
  accountAppeals:'SELECT id,case_id,body,status,created_at,reviewed_at,response FROM moderation_appeals WHERE account=? ORDER BY rowid',
  decisionNotices:'SELECT case_id,title,body,created_at,read_at FROM moderation_notices WHERE account=? ORDER BY id',
  identityChecks:'SELECT id,mode,country,status,reason_code,consent_version,consent_at,created_at,updated_at,redaction_state FROM identity_attempts WHERE account=? ORDER BY rowid',
  identityStatus:'SELECT provider,livemode,adult,verified_at,valid_until FROM identity_attestations WHERE account=?',
  identityUpdates:'SELECT title,body,created_at FROM identity_notices WHERE account=? ORDER BY id',
 },
 profiles: {
  profile:'SELECT name,bio,gender,details,shared_fields,discovery_visibility,family_name,setup_country,is_draft FROM profiles WHERE id=?',
  hiddenSuggestions:'SELECT subject,created_at FROM discovery_passes WHERE account=? ORDER BY rowid',
  savedProfiles:'SELECT subject,created_at FROM saved_profiles WHERE account=? ORDER BY created_at,subject',
  photos:"SELECT id,status,published,position,version,width,height,bytes,hash,reason,created_at,reviewed_at FROM profile_media WHERE account=? AND kind='photo' ORDER BY position,id",
  photoFiles:"SELECT c.asset_id,c.account,c.part,c.payload FROM profile_media_chunks c JOIN profile_media m ON m.id=c.asset_id WHERE c.account=? AND m.kind='photo' ORDER BY c.asset_id,c.part",
  photoUploads:'SELECT client_id,asset_id,created_at FROM media_upload_requests WHERE account=? ORDER BY created_at',
  videos:"SELECT id,status,published,version,width,height,duration,frame_rate,bytes,hash,reason,created_at,reviewed_at FROM profile_media WHERE account=? AND kind='video' ORDER BY rowid",
  videoFiles:"SELECT c.asset_id,c.account,c.part,c.payload FROM profile_media_chunks c JOIN profile_media m ON m.id=c.asset_id WHERE c.account=? AND m.kind='video' ORDER BY c.asset_id,c.part",
  profileVoice:"SELECT id,status,published,version,duration,bytes,hash,reason,created_at,reviewed_at FROM profile_media WHERE account=? AND kind='voice' ORDER BY rowid",
  profileVoiceFiles:"SELECT c.asset_id,c.account,c.part,c.payload FROM profile_media_chunks c JOIN profile_media m ON m.id=c.asset_id WHERE c.account=? AND m.kind='voice' ORDER BY c.asset_id,c.part",
  profileVoiceUploads:'SELECT asset_id,consent_version,created_at FROM profile_voice_uploads WHERE account=? ORDER BY created_at',
  videoJobs:'SELECT id,status,phase,input_bytes,error,asset_id,created_at,completed_at FROM profile_video_jobs WHERE account=? ORDER BY created_at',
  originals:'SELECT asset_id,kind,bytes,hash,compressed_at,shared_at,delete_after FROM media_originals WHERE account=? ORDER BY asset_id',
  originalFiles:'SELECT c.asset_id,c.account,c.part,c.payload,o.context FROM media_original_chunks c JOIN media_originals o ON o.asset_id=c.asset_id WHERE c.account=? ORDER BY c.asset_id,c.part',
 },
 relationships: {
  dateSafetyPlans:'SELECT id,owner,payload,starts_at,due_at,expires_at,status,created_at,ended_at,consent_version FROM date_safety_plans WHERE owner=? ORDER BY created_at',
  trustedDateContacts:'SELECT id,owner,label,created_at,consent_version FROM trusted_date_contacts WHERE owner=? ORDER BY created_at',
  trustedContactRoles:'SELECT id,created_at,consent_version FROM trusted_date_contacts WHERE recipient=? ORDER BY created_at',
  notificationChoices:'SELECT message_alerts,connection_alerts,email_enabled,email_messages,email_connections,email_support,email_safety,quiet_enabled,quiet_start,quiet_end,time_zone,version,notice_version,updated_at FROM notification_preferences WHERE account=?',
  notificationChoiceHistory:'SELECT version,choices,notice_version,created_at FROM notification_preference_events WHERE account=? ORDER BY version',
  optionalEmailJobs:'SELECT id,category,status,attempts,next_attempt,cancel_requested,last_error,created_at,expires_at,updated_at FROM notification_outbox WHERE account=? ORDER BY rowid',
  conversationPhotoPreferences:'SELECT connection_id,enabled,version FROM chat_photo_preferences WHERE account=?',
  authoredConversationPhotos:'SELECT id,connection_id,status,width,height,bytes,original_bytes,original_delete_at,shared_at,consent_version,consent_at,created_at,expires_at,reason,message_id FROM chat_photos WHERE owner=? ORDER BY rowid',
  conversationPhotoFiles:"SELECT asset_id,account,variant,part,payload FROM chat_photo_chunks WHERE account=? AND variant='optimized' ORDER BY asset_id,part",
  conversationPhotoOriginals:"SELECT asset_id,account,variant,part,payload FROM chat_photo_chunks WHERE account=? AND variant='original' ORDER BY asset_id,part",
  voicePreferences:'SELECT connection_id,enabled,version FROM voice_preferences WHERE account=?',
  authoredVoiceNotes:'SELECT id,connection_id,status,duration,bytes,consent_version,consent_at,created_at,expires_at,reason,message_id FROM voice_notes WHERE owner=? ORDER BY rowid',
  voiceFiles:'SELECT asset_id,account,part,payload FROM voice_payloads WHERE account=? ORDER BY asset_id,part',
  callHistory:'SELECT id,connection_id,caller,callee,kind,status,created_at,accepted_at,connected_at,ended_at,reason,consent_version,caller_direct,callee_direct,caller_consent_at,callee_consent_at FROM call_sessions WHERE caller=? OR callee=? ORDER BY created_at,id',
  liveMessagingPreferences:'SELECT presence_enabled,typing_enabled,read_receipts_enabled,version FROM live_preferences WHERE account=?',
  connections:'SELECT id,initiator,recipient,status,started,stage,proposed_stage,paused FROM connections WHERE initiator=? OR recipient=? ORDER BY rowid',
  authoredMessages:'SELECT id,connection_id,body,created_at FROM messages WHERE sender=? ORDER BY rowid',
  ownJourneyActions:'SELECT connection_id,event,stage,created_at FROM connection_events WHERE actor=? ORDER BY id',
  blocks:'SELECT subject,created_at FROM blocks WHERE actor=? ORDER BY rowid',
  submittedReports:'SELECT id,subject,connection_id,reason,details,status,created_at FROM reports WHERE reporter=? ORDER BY rowid',
  supportRequests:'SELECT id,category,subject,body,status,reply,created_at,updated_at FROM support_tickets WHERE account=? ORDER BY rowid',
  supportMessages:'SELECT ticket_id,side,body,created_at FROM support_ticket_messages WHERE account=? ORDER BY id',
  conversationOrganization:'SELECT connection_id,favorite,archived,version FROM conversation_organization WHERE account=? ORDER BY connection_id',
  notifications:'SELECT kind,reference,title,body,created_at,read_at FROM notifications WHERE account=? ORDER BY id',
 },
 referrals: {
  invitationCode:'SELECT code FROM invite_codes WHERE account=?',
  invitations:`SELECT substr(r.invited,1,8) AS reference,r.review_ref AS reviewReference,r.completion,r.qualified_at,r.created_at,
   CASE WHEN v.status IN ('held','reversed') THEN v.status WHEN r.qualified_at IS NULL THEN 'pending' ELSE 'awarded' END AS rewardStatus
   FROM referrals r LEFT JOIN referral_reviews v ON v.invited=r.invited WHERE r.inviter=? ORDER BY r.rowid`,
  attribution:'SELECT code,completion,qualified_at,created_at FROM referrals WHERE invited=?',
  credits:'SELECT id,amount,reason,created_at FROM credit_ledger WHERE account=? ORDER BY rowid',
 },
 membership: {
  savedSearches:'SELECT id,name,filters,created_at FROM saved_searches WHERE account=? ORDER BY created_at,id',
  billingOrders:'SELECT id,provider,mode,billing_mode,plan,cycle,amount,currency,status,risk_state,consent_version,consent_at,created_at FROM billing_orders WHERE account=? ORDER BY rowid',
  billingSubscriptions:'SELECT id,provider,mode,status,cancel_at_end,cancel_requested,period_end,created_at,updated_at FROM billing_subscriptions WHERE account=? ORDER BY rowid',
  billingReceipts:'SELECT id,order_id,provider,mode,plan,amount,currency,starts_at,ends_at,status,paid_at FROM billing_periods WHERE account=? ORDER BY rowid',
  billingNotices:'SELECT title,body,created_at FROM billing_notices WHERE account=? ORDER BY id',
  membership:'SELECT plan,status,expires_at FROM memberships WHERE account=?',
  usage:'SELECT feature,day,reference,created_at FROM daily_usage WHERE account=? ORDER BY rowid',
  quotes:'SELECT id,plan,currency,cycle,amount,provider,status,created_at,display_country,rate_snapshot,expires_at FROM checkout_intents WHERE account=? ORDER BY rowid',
 },
 hospitality: {
  application:'SELECT business_name,email,country,status,created_at FROM partner_applications WHERE account=?',
  venues:`SELECT v.id,v.name,v.city,v.country,v.category,v.description,v.amenities,v.price_usd,v.status,
    COALESCE(s.version,0) AS review_version,s.feedback AS review_feedback,s.submitted_at
    FROM venues v LEFT JOIN venue_review_state s ON s.venue_id=v.id AND s.owner=v.owner WHERE v.owner=? ORDER BY v.rowid`,
  bookingAvailability:`SELECT a.id,a.venue_id,a.starts_at,a.ends_at,a.capacity,
    EXISTS(SELECT 1 FROM bookable_slots s WHERE s.slot_id=a.id AND s.owner=v.owner) AS bookable
    FROM availability a JOIN venues v ON v.id=a.venue_id WHERE v.owner=? ORDER BY a.starts_at,a.id`,
  hostedEvents:'SELECT id,venue_id,title,description,starts_at,capacity,cancelled FROM venue_events WHERE owner=? ORDER BY starts_at,id',
  eventRegistrations:'SELECT event_id,created_at FROM venue_event_registrations WHERE account=? ORDER BY created_at,event_id',
  availability:'SELECT a.id,a.venue_id,a.starts_at,a.ends_at,a.capacity FROM availability a JOIN venues v ON v.id=a.venue_id WHERE v.owner=? ORDER BY a.rowid',
  bookings:'SELECT id,venue_id,slot_id,guests,amount_usd,status,created_at FROM bookings WHERE account=? ORDER BY rowid',
  quotes:'SELECT id,plan,cycle,amount_usd,provider,status,created_at FROM partner_quotes WHERE account=? ORDER BY rowid',
 },
};
export function privateExport(db,service,account) {
 if(service==='profiles')expireOriginals(db);
 if(service==='relationships'){expireVoice(db);expireChatPhotos(db);expireDateSafety(db);}
 const queries=exportQueries;
 if(!queries[service]||typeof account!=='string'||!/^[A-Za-z0-9_-]{1,128}$/.test(account))throw new DomainError(403,'Scoped privacy service required');
 const datasets={};
 for(const [name,sql] of Object.entries(queries[service])) {
  const bindings=Array.from({length:(sql.match(/\?/g)||[]).length},()=>account);
  const rows=db.prepare(sql+' LIMIT 1001').all(...bindings);
  if(rows.length>1000)throw new DomainError(409,'This account requires a larger asynchronous export. No partial download was produced.');
  datasets[name]=rows.map(row=>decodeExportRow(service,name,row));
 }
 const result={service,account,complete:true,datasets};
 if(Buffer.byteLength(JSON.stringify(result))>2*1024*1024)throw new DomainError(409,'This account requires a larger asynchronous export. No partial download was produced.');
 return result;
}
export function decodeExportRow(service,name,row){
 if(service==='relationships'&&name==='dateSafetyPlans'){
  const {owner,payload,...metadata}=row;
  return {...metadata,details:payload?openDateDetails(row.id,owner,'plan',payload):null};
 }
 if(service==='relationships'&&name==='trustedDateContacts'){
  const {owner,label,...metadata}=row;
  return {...metadata,label:openDateDetails(row.id,owner,'label',label)};
 }
 if(service==='auth'&&name==='optionalEmailPreviews')return{id:row.id,...notificationPreview(openNotification(row))};
 if(service==='relationships'&&name==='notificationChoiceHistory')return{...row,choices:JSON.parse(row.choices)};
 if(service==='relationships'&&['conversationPhotoFiles','conversationPhotoOriginals'].includes(name))return{assetId:row.asset_id,variant:row.variant,part:row.part,encoding:'base64',content:decryptChatPhoto(row).toString('base64')};
 if(service==='relationships'&&name==='voiceFiles')return{assetId:row.asset_id,part:row.part,encoding:'base64',content:decryptVoice(row).toString('base64')};
 if(service==='profiles'&&['photoFiles','videoFiles','profileVoiceFiles'].includes(name))return{assetId:row.asset_id,part:row.part,encoding:'base64',content:decryptMediaChunk(row).toString('base64')};
 if(service==='profiles'&&name==='originalFiles')return decodeOriginal(row);
 const fields=service==='profiles'&&name==='profile'?['details','shared_fields']:service==='hospitality'&&name==='venues'?['amenities']:service==='membership'&&name==='quotes'?['rate_snapshot']:service==='membership'&&name==='savedSearches'?['filters']:[];
 return Object.fromEntries(Object.entries(row).map(([key,value])=>[key,fields.includes(key)&&typeof value==='string'?JSON.parse(value):value]));
}
export function internalPrivacyExport(db,service,a) {
 if(a.scope!=='privacy-export'||a.sub!=='privacy-service')throw new DomainError(403,'Scoped privacy service required');
 return privateExport(db,service,a.account);
}
