import fields from '../shared/profile-fields.json' with {type:'json'};
import {DomainError} from './domain.mjs';
export const defaultSharedFields=fields.map(field=>field.key);
export const coreKeys=['name','bio',...fields.filter(f=>f.core).map(f=>f.key)];
const pronouns=fields.find(field=>field.key==='pronouns').options;
export function normalizeProfilePronouns(details){
 const value=details.pronouns;
 if(typeof value!=='string'||pronouns.includes(value))return details;
 const personPronoun=value.trim().split('/')[0].trim().toLowerCase();
 const canonical=pronouns.find(option=>option.toLowerCase()===personPronoun);
 const {pronouns:legacy,...otherDetails}=details;
 return canonical?{...otherDetails,pronouns:canonical}:otherDetails;
}
export function sanitizeProfile(body){
 const details={};
 if(body.details!==undefined&&(!body.details||typeof body.details!=='object'||Array.isArray(body.details)))throw new DomainError(400,'Profile details must be an object');
 for(const field of fields){const value=body.details?.[field.key];if(value===undefined)continue;if(typeof value!=='string'||value.length>500)throw new DomainError(400,`${field.label} must be text up to 500 characters`);const clean=value.trim();if(clean&&field.options&&!field.options.includes(clean))throw new DomainError(400,`Choose a valid ${field.label.toLowerCase()}`);if(clean)details[field.key]=clean;}
 const shared=body.sharedFields??defaultSharedFields;
 if(!Array.isArray(shared)||shared.some(k=>typeof k!=='string'||!fields.some(f=>f.key===k)))throw new DomainError(400,'Choose valid fields to share');
 return{details,sharedFields:[...new Set(shared)]};
}
export function completion(profile){
 const complete=coreKeys.filter(key=>{const value=key==='name'||key==='bio'?profile[key]:profile.details?.[key];return typeof value==='string'&&value.trim().length>=(key==='bio'?20:2);});
 return{percent:Math.floor(complete.length/coreKeys.length*100),completed:complete.length,total:coreKeys.length,missing:coreKeys.filter(k=>!complete.includes(k)),version:1};
}
export function publicProfile(profile){return{id:profile.id,name:profile.name,bio:profile.bio,gender:profile.gender,verified:profile.verified,details:Object.fromEntries(Object.entries(profile.details||{}).filter(([key])=>profile.sharedFields?.includes(key)))};}
