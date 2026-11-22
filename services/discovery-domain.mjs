// Transparent shared-profile comparisons, never relationship forecasts or AI scores.
const ignore=new Set(['prefer not to say','prefer not to share','none','other','not specified']);
const normalized=v=>typeof v==='string'?v.normalize('NFKC').trim().toLocaleLowerCase('en'):'';
function entries(value){return new Map((typeof value==='string'?value:'').split(/[,;|\n•]/).map(v=>[normalized(v),v.trim()]).filter(([key])=>key.length>=2&&key.length<=80&&!ignore.has(key)).slice(0,20));}
export function sharedGround(own,publicTarget){
 const signals=[];const a=own?.details||{},b=publicTarget?.details||{};
 if(a.relationshipGoal&&normalized(a.relationshipGoal)===normalized(b.relationshipGoal))signals.push({key:'relationshipGoal',label:'Shared intention',values:[b.relationshipGoal]});
 for(const[key,label]of[['values','Shared values'],['interests','Shared interests'],['languages','Languages in common']]){
  const left=entries(a[key]),right=entries(b[key]);const values=[...right].filter(([k])=>left.has(k)).map(([,v])=>v).slice(0,5);if(values.length)signals.push({key,label,values});
 }
 return{signals,count:signals.length,explanation:'Uses your profile and only details this member chose to share. These are exact shared answers, not a compatibility prediction.'};
}

export function compatibilityReport(own, target) {
 const publicAnswers = profile => Object.fromEntries(Object.entries(profile.details ?? {})
  .filter(([key]) => profile.sharedFields?.includes(key)));
 const left = publicAnswers(own), right = publicAnswers(target);
 const overlap = sharedGround({details:left},{details:right});
 return {
  comparisons: [
   ['relationshipGoal','Relationship intention'],
   ['values','Values'],
   ['interests','Interests'],
   ['languages','Languages'],
  ].flatMap(([key,label]) => {
   if (!left[key] || !right[key]) return [];
   const matches=overlap.signals.find(item=>item.key===key)?.values??[];
   return [{key,label,shared:matches}];
  }),
 };
}
