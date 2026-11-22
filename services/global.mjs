import{DatabaseSync}from'node:sqlite';import{serve}from'./runtime.mjs';import{DomainError}from'./domain.mjs';import{RateCache}from'./fx-domain.mjs';
import regionData from'../shared/regions.json'with{type:'json'};
import locales from'../shared/locales.json'with{type:'json'};
const db=new DatabaseSync(process.env.DB_PATH||'global.sqlite');db.exec('PRAGMA journal_mode=WAL; CREATE TABLE IF NOT EXISTS exchange_rates(currency TEXT PRIMARY KEY,payload TEXT NOT NULL);');
const currencies=new Set(regionData.regions.flatMap(r=>r.currencies));
const cache=new RateCache({load:currency=>{const row=db.prepare('SELECT payload FROM exchange_rates WHERE currency=?').get(currency);return row?JSON.parse(row.payload):null;},save:(currency,rate)=>db.prepare('INSERT INTO exchange_rates VALUES(?,?) ON CONFLICT(currency) DO UPDATE SET payload=excluded.payload').run(currency,JSON.stringify(rate)),pull:async currency=>{
 const endpoint=process.env.NODE_ENV==='test'&&process.env.FX_TEST_SOURCE?process.env.FX_TEST_SOURCE:'https://api.frankfurter.dev/v2/rate/USD/';
 const response=await fetch(endpoint+encodeURIComponent(currency),{signal:AbortSignal.timeout(1800)});if(!response.ok)throw new Error('Rate unavailable');return response.json();
}});
serve(Number(process.env.PORT||4106),async(req,url)=>{
 if(req.method!=='GET')throw new DomainError(405,'Method not allowed');
 if(url.pathname==='/regions')return{...regionData,locales};
 if(url.pathname==='/rates'){const currency=(url.searchParams.get('currency')||'USD').toUpperCase();if(!currencies.has(currency))throw new DomainError(400,'Unsupported display currency');return cache.get(currency);}
 throw new DomainError(404,'Not found');
});
