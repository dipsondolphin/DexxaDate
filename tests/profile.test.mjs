import{test}from'node:test';import assert from'node:assert/strict';
import fields from'../shared/profile-fields.json'with{type:'json'};
import{completion,sanitizeProfile,publicProfile,coreKeys,normalizeProfilePronouns}from'../services/profile-domain.mjs';
test('profile choices preserve free-text answers and normalize older pronoun values',()=>{
 assert.deepEqual(sanitizeProfile({details:{pronouns:'She',occupation:'Lighting designer'}}).details,
   {pronouns:'She',occupation:'Lighting designer'});
 assert.throws(()=>sanitizeProfile({details:{pronouns:'They'}}),{status:400});
 assert.deepEqual(normalizeProfilePronouns({pronouns:'he/him',city:'Lagos'}),{pronouns:'He',city:'Lagos'});
 assert.deepEqual(normalizeProfilePronouns({pronouns:'they/them',city:'Lagos'}),{city:'Lagos'});
});
test('profile completion uses exactly 20 core fields; 16 is 80 percent',()=>{
 assert.equal(coreKeys.length,20);const p={name:'Test Member',bio:'A sufficiently detailed introduction.',details:{}};
 for(const field of fields.filter(f=>f.core).slice(0,13))p.details[field.key]='A complete answer';assert.equal(completion(p).percent,75);
 const key=fields.filter(f=>f.core)[13].key;p.details[key]='A complete answer';assert.equal(completion(p).percent,80);
});
test('sensitive optional fields do not influence profile completion',()=>{const p={name:'Test',bio:'A sufficiently detailed introduction.',details:{}};const before=completion(p);for(const f of fields.filter(f=>f.sensitive))p.details[f.key]='Prefer not to share';assert.deepEqual(completion(p),before);});
test('profile validation rejects invalid detail types, lengths and options',()=>{for(const details of[{city:123},{city:'x'.repeat(501)},{educationLevel:'not an option'}])assert.throws(()=>sanitizeProfile({details}),{status:400});assert.throws(()=>sanitizeProfile({details:{},sharedFields:['madeUp']}),{status:400});assert.deepEqual(sanitizeProfile({details:{city:' Lagos ',invented:'ignore'},sharedFields:['city','city']}),{details:{city:'Lagos'},sharedFields:['city']});});
test('member profiles expose only explicitly shared detail fields',()=>{const p={id:'x',details:{city:'Lagos',race:'Private description',allergies:'Private health information'},sharedFields:['city'],completion:{percent:80}};const publicData=publicProfile(p);assert.deepEqual(publicData.details,{city:'Lagos'});assert.equal(publicData.completion,undefined);assert.equal(publicData.sharedFields,undefined);});
test('new profiles share filled details by default and respect individual or complete opt-outs',()=>{
 const details={city:'Lagos',values:'Kindness, Family'};
 const saved=sanitizeProfile({details});
 assert.deepEqual(publicProfile(saved).details,details);
 assert.deepEqual(publicProfile(sanitizeProfile({details,sharedFields:['values']})).details,{values:details.values});
 assert.deepEqual(publicProfile(sanitizeProfile({details,sharedFields:[]})).details,{});
});
