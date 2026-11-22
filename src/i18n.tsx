import{createContext,useContext,useEffect,useState,type ReactNode}from'react';
import locales from'../shared/locales.json';
import regionData from'../shared/regions.json';
import{translate}from'../shared/i18n-core.mjs';
type Settings={locale:string;country:string;timeZone:string;hourCycle:'h12'|'h23'};
const defaults:Settings={locale:'en',country:'NG',timeZone:Intl.DateTimeFormat().resolvedOptions().timeZone||'UTC',hourCycle:'h23'};
function normalize(value:Partial<Settings>):Settings{const locale=locales.some(l=>l.code===value.locale)?value.locale!:'en';const country=regionData.regions.some(r=>r.code===value.country)?value.country!:'NG';let timeZone=value.timeZone||defaults.timeZone;try{new Intl.DateTimeFormat('en',{timeZone});}catch{timeZone='UTC';}return{locale,country,timeZone,hourCycle:value.hourCycle==='h12'?'h12':'h23'};}
function stored(){try{return normalize(JSON.parse(localStorage.getItem('solace.locale.v1')||'{}'));}catch{return defaults;}}
const Context=createContext({settings:defaults,save:(_value:Partial<Settings>)=>{},t:(text:string)=>text});
export function LocaleProvider({children}:{children:ReactNode}){const[settings,setSettings]=useState(stored);useEffect(()=>{document.documentElement.lang=settings.locale;document.documentElement.dir=locales.find(l=>l.code===settings.locale)?.dir||'ltr';try{localStorage.setItem('solace.locale.v1',JSON.stringify(settings));}catch{}},[settings]);const t=(text:string)=>translate(text,settings.locale);return <Context.Provider value={{settings,save:value=>setSettings(normalize({...settings,...value})),t}}>{children}</Context.Provider>;}
export function useLocale(){return useContext(Context);}
export function T({text}:{text:string}){const{t}=useLocale();return <>{t(text)}</>;}
export function regionLabel(code:string,locale:string){try{return new Intl.DisplayNames([locale,'en'],{type:'region'}).of(code)||code;}catch{return regionData.regions.find(r=>r.code===code)?.name||code;}}
export function displayMoney(amount:number,currency:string,locale:string){try{return new Intl.NumberFormat([locale,'en'],{style:'currency',currency}).format(amount);}catch{return `${currency} ${amount.toFixed(2)}`;}}
export{locales,regionData};
