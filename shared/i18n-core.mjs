import locales from'./locales.json'with{type:'json'};
import dictionaries from'./translations.json'with{type:'json'};
export function supportedLocale(value){const base=typeof value==='string'?value.split('-')[0].toLowerCase():'en';return locales.some(l=>l.code===base)?base:'en';}
export function translate(text,locale){
 if(typeof text!=='string')return text;const clean=text.trim(),index=dictionaries.keys.indexOf(clean),entries=dictionaries[supportedLocale(locale)];
 if(index<0||!Array.isArray(entries)||typeof entries[index]!=='string'||!entries[index].trim())return text;
 return text.replace(clean,entries[index]);
}
export function direction(locale){return locales.find(l=>l.code===supportedLocale(locale))?.dir||'ltr';}
