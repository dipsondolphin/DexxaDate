import {platformOrigin} from './platform-gateway.mjs';
// A persisted latch prevents a later environment edit from silently excluding a
// store that has already participated in account privacy operations.
export function platformPrivacyOrigins(db){
 db.exec('CREATE TABLE IF NOT EXISTS privacy_required_stores(service TEXT PRIMARY KEY)');
 if(process.env.PLATFORM_ENABLED==='true'||process.env.PLATFORM_PRIVACY_ENABLED==='true'||process.env.CORE_FINANCIAL_MODE==='platform')db.prepare("INSERT OR IGNORE INTO privacy_required_stores VALUES('platform')").run();
 return db.prepare("SELECT 1 FROM privacy_required_stores WHERE service='platform'").get()?{platform:platformOrigin()}:{};
}
