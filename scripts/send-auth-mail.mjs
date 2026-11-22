// Explicit operator command. No sender is started by the local preview.
import {DatabaseSync} from 'node:sqlite';
import {fileURLToPath} from 'node:url';
import path from 'node:path';
import {initMail,mailConfig,processMail} from '../services/mail-outbox.mjs';
const args=process.argv.slice(2);if(args.length!==1||!['--once','--watch'].includes(args[0]))throw Error('Usage: node scripts/send-auth-mail.mjs --once | --watch');
const root=fileURLToPath(new URL('../',import.meta.url)),db=new DatabaseSync(process.env.AUTH_DB_PATH||path.join(root,'.local/auth.sqlite'));initMail(db);const config=mailConfig();
try{do{const result=await processMail(db,config);console.log(JSON.stringify(result));if(args[0]==='--watch')await new Promise(r=>setTimeout(r,5000));}while(args[0]==='--watch');}finally{db.close();}
