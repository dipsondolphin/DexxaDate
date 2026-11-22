// Local-only operator preview. Output includes private action links; never post it publicly.
import {DatabaseSync} from 'node:sqlite';
import {readFile} from 'node:fs/promises';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {decryptMail} from '../services/mail-outbox.mjs';
const root=fileURLToPath(new URL('../',import.meta.url)),id=process.argv[2],db=new DatabaseSync(process.env.AUTH_DB_PATH||path.join(root,'.local/auth.sqlite'),{readOnly:true});
try{if(!id){console.log(JSON.stringify(db.prepare("SELECT id,action_id,status,created_at FROM auth_mail WHERE mode='local' ORDER BY created_at DESC LIMIT 20").all(),null,2));}else{
 const row=db.prepare("SELECT m.*,t.expires_at,t.used_at,t.auth_version,a.auth_version AS current_version FROM auth_mail m JOIN account_actions t ON t.id=m.action_id JOIN accounts a ON a.id=t.account WHERE m.id=? AND m.mode='local'").get(id);if(!row||!row.payload||row.used_at||row.expires_at<=Date.now()/1000||row.auth_version!==row.current_version)throw Error('Local message not found or link is no longer usable');
 const key=process.env.AUTH_EMAIL_KEY||(await readFile(path.join(root,'.local/mail-key'),'utf8')).trim();console.log(JSON.stringify({notice:'Local preview only. No email was delivered.',...decryptMail(row.id,row.payload,{key})},null,2));
}}finally{db.close();}
