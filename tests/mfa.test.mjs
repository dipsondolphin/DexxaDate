import {test} from 'node:test';
import assert from 'node:assert/strict';
import {base32,hotp,totpStep,sealSecret,openSecret} from '../services/mfa-crypto.mjs';
test('HOTP and TOTP match RFC vectors and reject replay outside the permitted window',()=>{
 const secret=base32(Buffer.from('12345678901234567890'));
 assert.equal(secret,'GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ');
 const expected=['755224','287082','359152','969429','338314','254676','287922','162583','399871','520489'];expected.forEach((code,i)=>assert.equal(hotp(secret,i),code));
 for(const [seconds,code]of [[59,'94287082'],[1111111109,'07081804'],[1111111111,'14050471'],[1234567890,'89005924'],[2000000000,'69279037'],[20000000000,'65353130']])assert.equal(hotp(secret,Math.floor(seconds/30),8),code);
 assert.equal(totpStep(secret,'287082',-1,59000),1);assert.equal(totpStep(secret,'287082',1,59000),null);assert.equal(totpStep(secret,hotp(secret,4),-1,59000),null);assert.equal(totpStep(secret,'invalid',-1,59000),null);
});
test('MFA secrets are authenticated, account-bound and require a separate key',()=>{
 const previous=process.env.MFA_ENCRYPTION_KEY;try{process.env.MFA_ENCRYPTION_KEY='ab'.repeat(32);const encrypted=sealSecret('account-one','SECRET');assert.ok(!encrypted.includes('SECRET'));assert.equal(openSecret('account-one',encrypted),'SECRET');assert.throws(()=>openSecret('account-two',encrypted),{status:503});assert.throws(()=>openSecret('account-one',encrypted.slice(0,-3)),{status:503});process.env.MFA_ENCRYPTION_KEY='cd'.repeat(32);assert.throws(()=>openSecret('account-one',encrypted),{status:503});delete process.env.MFA_ENCRYPTION_KEY;assert.throws(()=>sealSecret('a','b'),{status:503});}finally{if(previous===undefined)delete process.env.MFA_ENCRYPTION_KEY;else process.env.MFA_ENCRYPTION_KEY=previous;}
});
