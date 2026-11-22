import {backup, DatabaseSync} from 'node:sqlite';
import {mkdtemp, rm, stat} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {pathToFileURL} from 'node:url';

const stores = {
  auth:'accounts', profiles:'profiles', relationships:'connections', referrals:'referrals',
  membership:'memberships', global:'exchange_rates', hospitality:'venues',
};

function rowCounts(db) {
  const tables = db.prepare("SELECT name FROM sqlite_schema WHERE type='table' AND name NOT GLOB 'sqlite_*' ORDER BY name").all();
  return tables.map(({name}) => {
    const quoted = '"' + name.replaceAll('"', '""') + '"';
    return [name, db.prepare('SELECT count(*) AS n FROM ' + quoted).get().n];
  });
}

function verifyDatabase(file, table, expected, counts) {
  const db = new DatabaseSync(file,{readOnly:true,timeout:1500});
  try {
    const check=db.prepare('PRAGMA quick_check(1)').get();
    if(Object.values(check)[0]!=='ok')throw new Error('Database integrity check failed.');
    if(db.prepare('PRAGMA foreign_key_check').get())throw new Error('Broken database reference.');
    if(!db.prepare("SELECT 1 FROM sqlite_schema WHERE type='table' AND name=?").get(table))throw new Error('Expected table missing.');
    if(JSON.stringify(rowCounts(db))!==JSON.stringify(counts))throw new Error('Restored table counts differ.');
    if(expected!==undefined&&db.prepare(`SELECT value FROM ${table} WHERE id=1`).get()?.value!==expected)throw new Error('Fixture row changed.');
  } finally {db.close();}
}

export async function restoreDrill({from, fixtures = false}) {
  if(Boolean(from)===Boolean(fixtures))throw new Error('Choose a snapshot directory or generated fixtures.');
  const temp=path.resolve(tmpdir()), work=await mkdtemp(path.join(temp,'solace-restore-drill-'));
  try {
    if(from&&path.resolve(from)===path.resolve('.local'))throw new Error('Supply a backup directory.');
    const started=performance.now();
    const reports=[];
    for(const [store,table] of Object.entries(stores)){
      const file=path.join(from??work,store+'.sqlite');
      const snapshot=path.join(work,store+'.restored.sqlite');
      try {
        if(fixtures){
          const db=new DatabaseSync(file);
          try {
            db.exec(`CREATE TABLE ${table}(id INTEGER PRIMARY KEY,value TEXT NOT NULL)`);
            db.prepare(`INSERT INTO ${table} VALUES(1,?)`).run('fictional '+store);
          }finally{db.close();}
        }
        const info=await stat(file);
        if(!info.isFile()||info.size===0)throw new Error('Invalid snapshot.');
        const db=new DatabaseSync(file,{readOnly:true,timeout:1500});
        let counts;
        try{
          db.exec('BEGIN');
          counts=rowCounts(db);
          await backup(db,snapshot);
        }finally{db.close();}
        verifyDatabase(snapshot,table,fixtures?'fictional '+store:undefined,counts);
        reports.push({store,status:'verified'});
      } catch {
        reports.push({store,status:'unavailable_or_invalid'});
      } finally {
        await rm(snapshot,{force:true});
      }
    }
    return {ok:reports.every(item=>item.status==='verified'),fixtures,elapsedMs:Math.round(performance.now()-started),stores:reports};
  }finally{
    if(path.dirname(path.resolve(work))!==temp||!/^solace-restore-drill-[\w-]+$/.test(path.basename(work)))throw new Error('Unexpected scratch directory.');
    await rm(work,{recursive:true,force:true});
  }
}

if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
  const [flag,from,extra]=process.argv.slice(2);
  try{
    const fixtures=flag==='--fixture'&&!from;
    if(!fixtures&&!(flag==='--from'&&from&&!extra))throw new Error();
    const result=await restoreDrill({from,fixtures});
    console.log(JSON.stringify(result,null,2));
    process.exitCode=result.ok?0:1;
  }catch{
    console.error('Use --fixture or --from <backup directory>. Restore drills use a separate temporary directory.');
    process.exitCode=2;
  }
}
