// Offline operator tool: never exposed as a web endpoint.
import {DatabaseSync} from 'node:sqlite';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
const root=fileURLToPath(new URL('../',import.meta.url));
const [action,id,role]=process.argv.slice(2);
if(!['grant','revoke'].includes(action)||!id||action==='grant'&&!['global_admin','admin','support','security'].includes(role))throw Error('Usage: node scripts/staff-access.mjs grant ACCOUNT_ID ROLE | revoke ACCOUNT_ID');
const auth=new DatabaseSync(process.env.AUTH_DB_PATH||path.join(root,'.local/auth.sqlite'),{readOnly:true});
if(!auth.prepare('SELECT id FROM accounts WHERE id=?').get(id))throw Error('Account not found');if(action==='grant'&&!auth.prepare('SELECT enabled FROM mfa_factors WHERE account=?').get(id)?.enabled)throw Error('Enable authenticator MFA for this account before granting staff access');auth.close();
const db=new DatabaseSync(process.env.RELATIONSHIP_DB_PATH||path.join(root,'.local/relationships.sqlite'));
db.exec('BEGIN IMMEDIATE');
try{const now=new Date().toISOString();if(action==='grant')db.prepare('INSERT INTO staff_members VALUES(?,?,?) ON CONFLICT(account) DO UPDATE SET role=excluded.role,created_at=excluded.created_at').run(id,role,now);else db.prepare('DELETE FROM staff_members WHERE account=?').run(id);db.prepare('INSERT INTO operations_audit(actor,role,event,reference,note,created_at) VALUES(?,?,?,?,?,?)').run('local-operator','operator','staff.'+action,id,role||'Access revoked',now);db.exec('COMMIT');}catch(e){db.exec('ROLLBACK');throw e;}finally{db.close();}
console.log('Staff access updated. Changes apply to the next staff request.');
