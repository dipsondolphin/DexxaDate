// solace-expressions-localized
// solace-localized
import { T } from './i18n';
import { useEffect, useRef, useState } from 'react';
import { Gift, Copy, RefreshCw, Check, Users, Coins, Share2 } from 'lucide-react';
import { api } from './api';
import './referral-review.css';
type Rewards = {
    code: string;
    balance: number;
    invited: number;
    qualified: number;
    held?: number;
    reversed?: number;
    pending?: number;
    rewardPerReferral: number;
    threshold: number;
    spendingEnabled: boolean;
};
type Invitation = {reference:string;reviewReference?:string;rewardStatus?:string;completion:number;qualified_at:string|null;created_at:string};
const invitationStatus=(row:Invitation)=>row.rewardStatus==='held'?'Under review':row.rewardStatus==='reversed'?'Reward reversed':row.qualified_at?'Reward earned':'Profile in progress';
type Credit = {id:string;amount:number;reason:string;created_at:string};
type Page<T> = {items:T[];nextCursor:string|null};
export function AccountReferrals({ token, revision }: {
    token: string;
    revision: number;
}) {
    const [data, setData] = useState<Rewards | null>(null), [busy, setBusy] = useState(false), [error, setError] = useState(''), [copied, setCopied] = useState(false);
    const [invitations,setInvitations]=useState<Page<Invitation>>({items:[],nextCursor:null});
    const [credits,setCredits]=useState<Page<Credit>>({items:[],nextCursor:null});
    const [moreBusy,setMoreBusy]=useState(false);
    const generation=useRef(0);
    async function refresh() {
        const request=++generation.current;
        setBusy(true);setMoreBusy(false);setError('');
        try {
            const summary=await api<Rewards>('referrals/me?summary=1',token);
            const [joined,earned]=await Promise.all([
                api<Page<Invitation>>('referrals/history?type=invitations',token),
                api<Page<Credit>>('referrals/history?type=credits',token),
            ]);
            if(request===generation.current){setData(summary);setInvitations(joined);setCredits(earned);}
        } catch(cause) {
            if(request===generation.current)setError(cause instanceof Error?cause.message:'Rewards unavailable.');
        } finally {if(request===generation.current)setBusy(false);}
    }
    useEffect(()=>{void refresh();return()=>{generation.current++;};},[token,revision]);
    async function more(type:'invitations'|'credits') {
        const request=generation.current;
        const before=type==='invitations'?invitations.nextCursor:credits.nextCursor;
        if(!before||moreBusy||busy)return;
        setMoreBusy(true);setError('');
        try {
            const endpoint='referrals/history?'+new URLSearchParams({type,before});
            if(type==='invitations'){
                const page=await api<Page<Invitation>>(endpoint,token);
                if(request===generation.current)setInvitations(old=>({...page,items:[...old.items,...page.items]}));
            }else{
                const page=await api<Page<Credit>>(endpoint,token);
                if(request===generation.current)setCredits(old=>({...page,items:[...old.items,...page.items]}));
            }
        } catch(cause) {
            if(request===generation.current)setError(cause instanceof Error?cause.message:'Unable to load reward history.');
        } finally {if(request===generation.current)setMoreBusy(false);}
    }
    const link = data ? `${window.location.origin}/?ref=${encodeURIComponent(data.code)}` : '';
    async function share() {
        try { await navigator.share({title:'Solace',url:link}); }
        catch (cause) {
            if (!(cause instanceof DOMException && cause.name==='AbortError')) await copy();
        }
    }
    async function copy() {
        try {
            await navigator.clipboard.writeText(link);
            setCopied(true);
            setTimeout(() => setCopied(false), 3000);
        }
        catch {
            setError('Copy the invite link from the field below.');
        }
    }
    return <section id="invite-rewards" className="referral-space"><div className="section-heading"><div><p className="eyebrow"><T text="GOOD CONNECTIONS DESERVE COMPANY"/></p><h2><T text="Bring your people."/></h2></div><button className="outline-button" disabled={busy} onClick={refresh}><RefreshCw size={14}/><T text="Refresh credits"/></button></div><div className="referral-hero"><div><Gift size={28}/><h3><T text="Invite a friend."/><br /><em><T text="Make room for more."/></em></h3><p><T text="Earn "/>{data?.rewardPerReferral || 100}<T text=" Solace credits when a new member joins with your code and completes at least "/>{data?.threshold || 80}<T text="% of their core profile."/></p><small><T text="One reward per invited account. No reward for a link click or an unfinished profile."/></small></div><div className="credit-balance"><Coins size={25}/><strong>{data?.balance ?? '—'}</strong><span><T text="Solace credit balance"/></span><small><T text="Non-cash pilot credits · Spending not active"/></small></div></div>
 {error && <div className="account-error" role="alert">{error}</div>}{data && <><div className="invite-link-panel"><label htmlFor="invite-link"><T text="Your personal invite link"/></label><div><input id="invite-link" readOnly value={link} onFocus={e => e.target.select()}/><button className="primary-button" onClick={copy}>{copied ? <Check size={15}/> : <Copy size={15}/>} <T text={copied ? 'Copied' : 'Copy link'}/></button>{typeof navigator.share==='function'&&<button className="outline-button" onClick={()=>void share()}><Share2 size={15}/><T text="Share invite"/></button>}</div><p><T text="Invite code: "/><strong>{data.code}</strong><T text=" · Your friend must use it when creating their account."/></p></div><div className="referral-stats"><span><Users size={16}/><strong>{data.invited}</strong><T text="joined with your code"/></span><span><Check size={16}/><strong>{data.qualified}</strong><T text="qualified at 80%"/></span><span><Gift size={16}/><strong>{data.pending ?? data.invited - data.qualified}</strong><T text="pending qualification"/></span>{Boolean(data.held)&&<span><strong>{data.held}</strong><T text="under review"/></span>}{Boolean(data.reversed)&&<span><strong>{data.reversed}</strong><T text="reversed"/></span>}</div><div className="account-columns"><div className="account-panel"><h3><T text="Your invitations"/></h3>{!invitations.items.length && <p className="form-caption"><T text="Share your link to welcome your first friend."/></p>}{invitations.items.map(r => <div className="referral-row" key={r.reviewReference??r.reference+r.created_at}><div><strong><T text="Member "/>{r.reference}</strong><small><T text={invitationStatus(r)}/></small>{r.reviewReference&&<details><summary><T text="Reward reference"/></summary><small className="reward-reference">{r.reviewReference}</small></details>}</div><div><span>{r.completion}%</span><progress max={100} value={r.completion}/></div></div>)}{invitations.nextCursor&&<button className="outline-button" disabled={moreBusy||busy} onClick={()=>void more("invitations")}>Load older invitations</button>}</div><div className="account-panel"><h3><T text="Credit history"/></h3>{!credits.items.length && <p className="form-caption"><T text="Qualified referrals will appear here. Repeated saves and refreshes never award duplicate credits."/></p>}{credits.items.map(entry => <div className="referral-row" key={entry.id}><div><strong><T text={entry.amount<0?'Referral credit reversal':'Qualified referral'}/></strong><small>{new Date(entry.created_at).toLocaleDateString()}</small></div><b>{entry.amount>0?'+':''}{entry.amount}</b></div>)}{credits.nextCursor&&<button className="outline-button" disabled={moreBusy||busy} onClick={()=>void more("credits")}>Load older credits</button>}</div></div></>}{busy && !data && <p className="form-caption" role="status"><T text="Loading your invite code and credits…"/></p>}</section>;
}
