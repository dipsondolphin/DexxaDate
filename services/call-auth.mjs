import {actor,json} from './runtime.mjs';
import {DomainError} from './domain.mjs';
import {accountRestriction} from './moderation-store.mjs';
import {liveIdentity} from './identity-store.mjs';
export function callAuthority(db){return async(req)=>{
 const a=actor(req);if(a.sub!=='relationship-service'||a.scope!=='call-session-status')throw new DomainError(403,'Scoped call authority required');const b=await json(req);
 if(!Array.isArray(b.sessions)||b.sessions.length>64||b.sessions.some(s=>!s||typeof s.account!=='string'||s.account.length>128||typeof s.hash!=='string'||!/^[a-f0-9]{64}$/.test(s.hash)))throw new DomainError(400,'Invalid call session references');
 return b.sessions.map(s=>{const row=db.prepare("SELECT s.account,s.revoked_at,s.expires_at,s.access_kind,a.verified,a.deletion_requested_at FROM sessions s JOIN accounts a ON a.id=s.account WHERE s.token_hash=? AND s.account=?").get(s.hash,s.account);return{account:s.account,hash:s.hash,available:Boolean(row&&!row.revoked_at&&!row.deletion_requested_at&&row.access_kind==='member'&&row.expires_at>Math.floor(Date.now()/1000)&&!accountRestriction(db,s.account)&&liveIdentity(db,s.account,row.verified))};});
};}
