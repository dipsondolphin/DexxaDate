import {ProfileVideo} from './ProfileVideo';
import {ProfilePhotos} from './ProfilePhotos';
import {AccountPrivacy,CancelDeletionRequest} from './AccountPrivacy';

import {DiscoveryPrivacy} from './ConnectionJourney';
import {AccountEmailAction,ForgotPassword,readAccountLink} from './AccountEmail';
import {AccountSecurity} from './AccountSecurity';
import {Notifications} from './Notifications';
// solace-expressions-localized
// solace-localized
import { T } from './i18n';
import { lazy, Suspense, useEffect, useRef, useState, type FormEvent } from 'react';
import { ArrowRight, Check, Heart, Lock, LogOut, RefreshCw, ShieldCheck, UserRound } from 'lucide-react';
import { api, ApiError, type OwnProfile, type Connection, type Session } from './api';
import './account.css';
import { AccountSafety } from './AccountSafety';
import './safety.css';
import { ProfileEditor } from './ProfileEditor';
import { MemberOnboarding } from './MemberOnboarding';
import { AccountReferrals } from './AccountReferrals';
import './profile.css';
const MemberConnections=lazy(()=>import('./MemberConnections').then(m=>({default:m.MemberConnections})));
const MemberInbox=lazy(()=>import('./MemberInbox').then(m=>({default:m.MemberInbox})));
const MemberDiscovery=lazy(()=>import('./MemberDiscovery').then(m=>({default:m.MemberDiscovery})));
const Places=lazy(()=>import('./Places').then(m=>({default:m.Places})));
const Membership=lazy(()=>import('./Membership').then(m=>({default:m.Membership})));
const DecisionPortal=lazy(()=>import('./Moderation').then(m=>({default:m.DecisionPortal})));
const IdentityVerification=lazy(()=>import('./IdentityVerification').then(m=>({default:m.IdentityVerification})));
const BillingAccount=lazy(()=>import('./Billing').then(m=>({default:m.BillingAccount})));
const ProfileVoice=lazy(()=>import('./ProfileVoice').then(m=>({default:m.ProfileVoice})));
const Operations=lazy(()=>import('./Operations').then(m=>({default:m.Operations})));
const sections = [
    {id:'profile',label:'Your profile'},{id:'discover',label:'Discover members'},
    {id:'connections',label:'Your connections'},{id:'messages',label:'Messages'},
    {id:'referrals',label:'Invite & earn'},{id:'membership',label:'Membership'},
    {id:'billing',label:'Billing & receipts'},{id:'places',label:'Places & experiences'},
    {id:'safety',label:'Safety controls'},{id:'identity',label:'Identity verification'},
    {id:'security',label:'Account security'},{id:'privacy',label:'Privacy & data'},
    {id:'notifications',label:'Notifications'},{id:'support',label:'Support'},
    {id:'operations',label:'Staff workspace'},
];
const corePrimarySections = ['profile', 'discover', 'connections', 'messages', 'membership'];
const deferredSections = ['places', 'support'];
export function AccountWorkspace({onSessionChange,onSectionChange,active=true,coreRelease=false}:{
    onSessionChange?:(token:string|null)=>void;
    onSectionChange?:(section:string)=>void;
    active?:boolean;
    coreRelease?:boolean;
}) {
    const [session, setSession] = useState<Session | null>(null), [mode, setMode] = useState<'register' | 'login'>(()=>['#identity-return','#billing-return','#staff'].includes(window.location.hash)?'login':'register'), [busy, setBusy] = useState(false), [error, setError] = useState(''), [notice, setNotice] = useState(''), [member, setMember] = useState<OwnProfile | null>(null), [connections, setConnections] = useState<Connection[]>([]);
    useEffect(()=>{onSessionChange?.(session?.token||null);},[session,onSessionChange]);
    useEffect(()=>{if(window.location.hash==='#billing-return'){setNotice('You returned from checkout. Sign in to see your payment status.');window.history.replaceState(null,'',window.location.pathname+window.location.search);}else if(window.location.hash==='#identity-return'){setNotice('You returned from verification. Sign in to see your verification result.');window.history.replaceState(null,'',window.location.pathname+window.location.search);}},[]);
    const [decisions,setDecisions]=useState(false);
    const [accountLink,setAccountLink]=useState(readAccountLink),[forgot,setForgot]=useState(false);
    useEffect(()=>{if(accountLink)window.history.replaceState(null,'',window.location.pathname+window.location.search);},[accountLink]);
    useEffect(()=>{const open=()=>{const next=readAccountLink();if(next){resetSignIn();setAccountLink(next);setForgot(false);}};window.addEventListener('hashchange',open);return()=>window.removeEventListener('hashchange',open);},[]);
    const [profileLoaded,setProfileLoaded]=useState(false),[editingSetupProfile,setEditingSetupProfile]=useState(false);
    const [challenge,setChallenge]=useState<{value:string;deadline:number}|null>(null);
    const [activeSection,setActiveSection]=useState(()=>window.location.hash==='#billing-return'?'billing':window.location.hash==='#identity-return'?'identity':'profile'),[inboxTarget,setInboxTarget]=useState('');
    const [connectionTarget,setConnectionTarget]=useState({id:'',journey:false});
    const sessionToken = session?.token;
    const [staffSession,setStaffSession]=useState<string|null>(null);
    const canOpenStaff = !coreRelease || Boolean(sessionToken && staffSession === sessionToken);
    const settingsSection = !corePrimarySections.includes(activeSection);
    useEffect(()=>{onSectionChange?.(activeSection);},[activeSection,onSectionChange]);
    const [staffLink,setStaffLink]=useState(window.location.hash==='#staff');
    const [staffIssue,setStaffIssue]=useState('');
    const [staffAttempt,retryStaff]=useState(0);
    useEffect(()=>{
        const update=()=>setStaffLink(window.location.hash==='#staff');
        window.addEventListener('hashchange',update);
        return ()=>window.removeEventListener('hashchange',update);
    },[]);
    useEffect(()=>{
        if(!coreRelease || !sessionToken)return;
        const controller=new AbortController();
        setStaffIssue('');
        api('relationships/staff/me',sessionToken,{signal:controller.signal}).then(()=>{
            if(controller.signal.aborted)return;
            setStaffSession(sessionToken);
            if(staffLink)setActiveSection('operations');
        }).catch((cause:unknown)=>{
            if(controller.signal.aborted)return;
            setStaffSession(null);
            const denied=cause instanceof ApiError && cause.status===403;
            if(denied && !staffLink && !cause.message.includes('MFA'))return;
            setStaffIssue(denied ? (cause.message.includes('MFA')
                ? 'Sign in with your authenticator app code to open the staff workspace.'
                : 'This account does not have an assigned staff role.') :
                'Staff access could not be checked. Try again.');
        });
        return()=>controller.abort();
    },[coreRelease,sessionToken,staffLink,staffAttempt]);
    function sectionAllowed(section:string){
        return sections.some(item=>item.id===section) &&
            (!coreRelease || !deferredSections.includes(section)) &&
            (section!=='operations' || canOpenStaff);
    }
    function chooseSection(section:string){setActiveSection(section);if(section==='messages')setInboxTarget('');if(section==='connections')setConnectionTarget({id:'',journey:false});window.scrollTo(0,0);}
    function openChat(id:string){setInboxTarget(id);setActiveSection('messages');window.scrollTo(0,0);}
    function openConnection(id:string,journey=false){setConnectionTarget({id,journey});setActiveSection('connections');window.scrollTo(0,0);}
    useEffect(()=>{
        const thread=(e:Event)=>{const id=(e as CustomEvent<unknown>).detail;if(typeof id==='string'&&id.length<=128)openChat(id);};
        const connection=(e:Event)=>{const id=(e as CustomEvent<unknown>).detail;if(typeof id==='string'&&id.length<=128)openConnection(id,e.type==='solace-open-journey');};
        const choose=(e:Event)=>{const section=(e as CustomEvent<string>).detail;if(sectionAllowed(section))chooseSection(section);};
        window.addEventListener('solace-open-conversation',thread);window.addEventListener('solace-open-connection',connection);window.addEventListener('solace-open-journey',connection);window.addEventListener('solace-account-section',choose);
        return()=>{window.removeEventListener('solace-open-conversation',thread);window.removeEventListener('solace-open-connection',connection);window.removeEventListener('solace-open-journey',connection);window.removeEventListener('solace-account-section',choose);};
    },[coreRelease,canOpenStaff]);
    const generation = useRef(0),liveToken=useRef<string|null>(null),submitting=useRef(false);
    function resetSignIn(nextMode:'register'|'login'='login'){
        generation.current++;
        submitting.current=false;
        setMode(nextMode);setChallenge(null);setBusy(false);setError('');setNotice('');
    }
    const logout = () => { resetSignIn();liveToken.current=null;setSession(null);setActiveSection('profile');setStaffSession(null);setMember(null);setProfileLoaded(false);setEditingSetupProfile(false);setConnections([]);setInboxTarget('');setConnectionTarget({id:'',journey:false});setNotice('Signed out.'); };
    useEffect(()=>{const invalid=(e:Event)=>{if((e as CustomEvent<string>).detail===liveToken.current){logout();setNotice('Your session expired or was revoked. Sign in again.');}};window.addEventListener('solace-session-invalid',invalid);return()=>window.removeEventListener('solace-session-invalid',invalid);},[session]);
    async function signOut(){
        const token=liveToken.current;
        if(!token)return;
        logout();
        const version=generation.current;
        let message='You’re signed out.';
        const revoke=()=>api('auth/logout',token,{method:'POST',body:{},timeoutMs:3500});
        try{
            try{await revoke();}catch(cause){if(!(cause instanceof ApiError)||cause.status<500||!navigator.onLine)throw cause;await revoke();}
        }catch(cause){message=cause instanceof ApiError&&cause.status===401?'Signed out. This session is already invalid.':'Signed out on this device. The server could not confirm revocation.';}
        if(generation.current===version)setNotice(message);
    }
    useEffect(() => {
        if (!session)
            return;
        const deadline=session.expiresAt??Date.now()+session.expiresIn*1000;
        const expire=()=>{
            if(Date.now()<deadline||liveToken.current!==session.token)return;
            logout();setNotice('Your session expired. Sign in again to continue.');
        };
        const timeout = window.setTimeout(expire,Math.max(0,deadline-Date.now()));
        window.addEventListener('focus',expire);document.addEventListener('visibilitychange',expire);
        return () => {clearTimeout(timeout);window.removeEventListener('focus',expire);document.removeEventListener('visibilitychange',expire);};
    }, [session]);
    useEffect(()=>{
        if(!challenge)return;
        const expire=()=>{
            if(Date.now()<challenge.deadline)return;
            resetSignIn();setNotice('Verification challenge expired. Enter your password again.');
        };
        const timer=setTimeout(expire,Math.max(0,challenge.deadline-Date.now()));
        window.addEventListener('focus',expire);document.addEventListener('visibilitychange',expire);
        return()=>{clearTimeout(timer);window.removeEventListener('focus',expire);document.removeEventListener('visibilitychange',expire);};
    },[challenge]);
    useEffect(()=>{
        if(!session||!active||activeSection!=='discover')return;
        let alive=true;
        api<OwnProfile|null>('profiles/me',session.token).then(profile=>{
            if(alive){setMember(profile);setProfileLoaded(true);}
        }).catch(()=>{/* Discovery itself still uses current server-side verification. */});
        return()=>{alive=false;};
    },[session,active,activeSection]);
    const failure = (e: unknown) => {
        if (e instanceof ApiError && e.status === 401) {
            logout();
            setError('Please sign in again.');
        }
        else
            setError(e instanceof Error ? e.message : 'Something went wrong.');
    };
    useEffect(() => {
        if (!session)
            return;
        let cancelled = false;
        api<Connection[]>('relationships/connections', session.token).then(data => {
            if (!cancelled)
                setConnections(data);
        }).catch(e => {
            if (!cancelled)
                failure(e);
        });
        return () => { cancelled = true; };
    }, [session]);
    useEffect(() => {
        if (!sessionToken || profileLoaded) return;
        const controller = new AbortController();
        api<OwnProfile | null>('profiles/me',sessionToken,{signal:controller.signal}).then(profile => {
            if (!controller.signal.aborted) {
                setMember(profile);
                setProfileLoaded(true);
            }
        }).catch(cause => { if (!controller.signal.aborted) failure(cause); });
        return () => controller.abort();
    }, [sessionToken, profileLoaded]);
    async function authenticate(e: FormEvent<HTMLFormElement>) {
        e.preventDefault();
        if(submitting.current)return;
        const form = e.currentTarget, f = new FormData(form);
        submitting.current=true;
        setBusy(true);
        setError('');
        setNotice('');
        const version = ++generation.current;
        try {
            const result = await api<Session|{mfaRequired:true;challenge:string;expiresIn:number;expiresAt?:number}>(challenge?'auth/login/mfa':`auth/${mode}`, null, { method: 'POST', body: challenge?{challenge:challenge.value,code:f.get('code')}:{ email: f.get('email'), password: f.get('password'), ...(mode === 'register' ? { age: Number(f.get('age')), gender: f.get('gender'), referralCode: f.get('referralCode') || undefined } : {}) } });
            if (version !== generation.current){
                if('token' in result)void api('auth/logout',result.token,{method:'POST',body:{}}).catch(()=>{});
                return;
            }
            if('mfaRequired' in result){setChallenge({value:result.challenge,deadline:result.expiresAt??Date.now()+result.expiresIn*1000});form.reset();setNotice('Enter an authenticator code or an unused recovery code.');return;}
            setChallenge(null);
            liveToken.current=result.token;
            setSession(result);
            if(coreRelease&&mode==='register')chooseSection('profile');
            form.reset();
            if(version!==generation.current)return;
            if (result.deviceRecognition === 'unrecognized') {
                setNotice('This browser was not recognized. You can review the sign-in in Account security.');
            } else {
                setNotice(mode === 'register' ? 'Your account is created.' : 'Welcome back.');
            }
        }
        catch (e) {
            if(version===generation.current)setError(e instanceof Error?e.message:'Unable to sign in.');
        }
        finally {
            if(version===generation.current){submitting.current=false;setBusy(false);}
        }
    }
    async function refresh() {
        if (!session)
            return;
        setBusy(true);
        setError('');
        const version = generation.current;
        try {
            const data = await api<Connection[]>('relationships/connections', session.token);
            if (version !== generation.current)
                return;
            setConnections(data);
            setNotice('Your connections are up to date.');
        }
        catch (e) {
            if (version === generation.current)
                failure(e);
        }
        finally {
            if (version === generation.current)
                setBusy(false);
        }
    }
    if(accountLink)return <AccountEmailAction key={accountLink.kind+accountLink.token} link={accountLink} signedIn={Boolean(session)} onDone={(message,resetApplied)=>{if(resetApplied)logout();else if(!session)resetSignIn();setAccountLink(null);setNotice(message);}} onNewLink={()=>{resetSignIn();setAccountLink(null);setForgot(true);}}/>;
    if(decisions&&!session)return <Suspense fallback={<p role="status">Opening your private portal…</p>}><DecisionPortal onBack={()=>{setDecisions(false);setMode('login');setError('');}}/></Suspense>;
    if(forgot&&!session)return <ForgotPassword onBack={()=>{setForgot(false);setMode('login');setError('');}}/>;
    return <section className="account-workspace" data-section={activeSection}><div className="page-heading"><div><p className="eyebrow"><T text="YOUR NEXT CHAPTER STARTS WITH YOU"/></p><h1><T text={session ? 'Your personal space.' : 'Something real starts here.'}/></h1><p className="subtitle"><T text={session ? (coreRelease ? 'Your profile, connections and account settings.' : 'Your account and profile, separate from the sample experience.') : 'An intentional beginning. A little more you. A world of possibility.'}/></p></div>{session && <button className="outline-button" onClick={signOut}><LogOut size={14}/><T text="Sign out"/></button>}</div>
 {session && error && <div className="account-error" role="alert">{error}</div>}{notice && <div className="account-notice" role="status"><Check size={15}/>{notice}</div>}
 {session && (coreRelease ? <>{staffIssue && <div className="account-notice" role="status">{staffIssue} <button type="button" className="outline-button" onClick={()=>retryStaff(n=>n+1)}>Check staff access again</button></div>}
    <details className="core-account-settings" open={settingsSection} key={settingsSection ? activeSection : 'summary'}>
    <summary><T text="Account settings"/></summary>
    <nav className="account-shortcuts" aria-label="Account settings">{sections.filter(item=>sectionAllowed(item.id)&&!corePrimarySections.includes(item.id)).map(item=><button key={item.id} className={activeSection===item.id?'active':''} aria-current={activeSection===item.id?'page':undefined} onClick={()=>chooseSection(item.id)}><T text={item.label}/></button>)}</nav>
 </details></> : <nav className="account-shortcuts" aria-label="Account sections">{sections.map(item=><button key={item.id} className={activeSection===item.id?'active':''} aria-current={activeSection===item.id?'page':undefined} onClick={()=>chooseSection(item.id)}><T text={item.label}/></button>)}</nav>)}
 {!session ? <div className="auth-layout"><div className="auth-story"><span className="shield-orb"><Heart size={30}/></span><p className="eyebrow"><T text="A MORE THOUGHTFUL WAY TO MEET"/></p><h2><T text="You bring the heart."/><br /><T text="We make the "/><em><T text="space."/></em></h2><p><T text="Women take the lead. Connections grow with mutual consent. Your boundaries stay yours."/></p><div className="auth-principles"><span><UserRound /><T text="A profile that feels like you"/></span><span><Heart /><T text="Women make the first move"/></span><span><ShieldCheck /><T text="Identity comes before connection"/></span></div><div className="pilot-note"><Lock size={15}/><span><T text={coreRelease ? 'You’ll verify your identity and age before you can connect with other members.' : 'Local pilot · Accounts are stored on this computer. Identity verification is not connected yet, so member discovery and real connection requests remain locked.'}/></span></div></div><div className="account-panel"><div className="tabs auth-tabs"><button className={mode === 'register' ? 'selected' : ''} onClick={() => resetSignIn('register')}><T text="Create account"/></button><button className={mode === 'login' ? 'selected' : ''} onClick={() => resetSignIn()}><T text="Sign in"/></button></div><h2><T text={mode === 'register' ? 'Make room for possibility.' : 'Welcome back.'}/></h2><form onSubmit={authenticate}>{challenge?<><label>Authenticator or recovery code<input name="code" autoComplete="one-time-code" required minLength={6} maxLength={39} placeholder="Six-digit code or recovery code"/></label><p className="form-caption">This challenge expires in five minutes. Codes are single-use. Wait for the next authenticator code if the last one was just used.</p></>:<><label><T text="Email address"/><input name="email" type="email" autoComplete="email" required maxLength={254} placeholder="you@example.com"/></label><label><T text="Password"/><input name="password" type="password" autoComplete={mode === 'register' ? 'new-password' : 'current-password'} required minLength={12} maxLength={128} placeholder="At least 12 characters"/></label>{mode === 'register' && <><div className="form-row"><label><T text="Your age"/><input name="age" type="number" min={18} max={120} required placeholder="18+"/></label><label><T text="I am a"/><select name="gender" required defaultValue=""><option value="" disabled>Choose an option</option><option value="woman"><T text="Woman"/></option><option value="man"><T text="Man"/></option></select></label></div><label><T text="Invite code (optional)"/><input name="referralCode" maxLength={24} autoComplete="off" defaultValue={new URLSearchParams(window.location.search).get('ref') || ''} placeholder="A friend's invite code"/></label><p className="form-caption"><T text={coreRelease ? 'Solace is for adults. Women initiate interest and start the first conversation after mutual consent.' : 'This pilot currently supports women initiating toward men. Age entry is not identity or age verification.'}/></p></>}</>}<button className="primary-button" disabled={busy}><T text={busy ? 'One moment…' : challenge ? 'Verify & sign in' : mode === 'register' ? 'Create my account' : 'Sign in'}/><ArrowRight size={16}/></button>{error && <div className="account-error auth-form-error" role="alert">{error}</div>}{mode==='login'&&!challenge&&<button type="button" className="outline-button" onClick={()=>{resetSignIn();setForgot(true);}}>Forgot your password?</button>}{challenge&&<button type="button" className="outline-button" disabled={busy} onClick={()=>resetSignIn()}>Start sign-in again</button>}<p className="form-caption"><T text="Refreshing this page signs you out."/></p></form>{!challenge&&<button className="outline-button" onClick={()=>{resetSignIn();setDecisions(true);}}>Account decisions &amp; appeals</button>}{mode==='login'&&!challenge&&<CancelDeletionRequest/>}</div></div> : <>
 {(!coreRelease || activeSection==='profile') && (!profileLoaded ?
    <div className="account-panel"><p role="status">{error?'Your profile is unavailable.':'Opening your profile…'}</p>{error&&<button type="button" className="outline-button" onClick={()=>{setError('');void api<OwnProfile|null>('profiles/me',session.token).then(profile=>{if(liveToken.current===session.token){setMember(profile);setProfileLoaded(true);}}).catch(failure);}}>Retry</button>}</div>
    : coreRelease && (!member || member.isDraft) && !editingSetupProfile ?
    <MemberOnboarding key={session.token} token={session.token} member={member} onSaved={setMember}
        onFinish={()=>{setEditingSetupProfile(true);window.scrollTo(0,0);}}
        verification={(country,onVerified)=><Suspense fallback={<p role="status">Opening verification…</p>}>
            <IdentityVerification token={session.token} preferredCountry={country} onDiscover={onVerified} onboarding/>
        </Suspense>}/>
    : <>
    {!coreRelease && (<div className="account-progress"><span className="step complete"><Check /><T text="Account created"/></span><span className={'step ' + (member ? 'complete' : '')}><UserRound /><T text="Your profile"/></span><span className={'step ' + (member?.verified ? 'complete' : '')}><ShieldCheck /><T text="Identity verification"/></span><span className="step"><Heart /><T text="Connections"/></span></div>)}
    <div className="account-columns"><ProfileEditor key={session.token} token={session.token} member={member} onSaved={p => { setMember(p); setNotice('Your profile is saved.'); }} onError={failure}/><div className="account-panel verification-panel identity-summary"><ShieldCheck size={32}/><p className="eyebrow">TRUST COMES FIRST</p><h2>{member?.verified?'Identity verified.':'A more confident beginning.'}</h2><p>{member?.verified?'You can now discover verified members.':'Use a photo ID and a live selfie to confirm your identity and age.'}</p><button className="outline-button" onClick={()=>{setActiveSection('identity');window.scrollTo(0,0);}}>Identity verification<ArrowRight size={16}/></button>{member&&<DiscoveryPrivacy token={session.token}/>}</div></div>
    {(!coreRelease||activeSection==='profile')&&<><ProfilePhotos token={session.token} saved={Boolean(member)}/><ProfileVideo token={session.token} saved={Boolean(member)}/></>}{active&&activeSection==='profile'&&<Suspense fallback={null}><ProfileVoice key={session.token} token={session.token} saved={Boolean(member)}/></Suspense>}</>)}
 {active&&activeSection==='discover'&&<Suspense fallback={<p role="status">Opening member discovery…</p>}>
 {member?.verified===1&&!member.isDraft?<MemberDiscovery key={session.token} token={session.token} member={member} onOpenConnection={openConnection}/>:<section className="account-panel"><ShieldCheck size={25}/><h2><T text="Discover verified members"/></h2><p><T text="Save your profile and complete identity verification to see verified members."/></p><button className="outline-button" onClick={()=>chooseSection(member && !member.isDraft?'identity':'profile')}><T text={member && !member.isDraft?'Verify identity':'Continue profile setup'}/><ArrowRight size={15}/></button></section>}
 </Suspense>}
 {active&&activeSection==='connections'&&<Suspense fallback={<p role="status">Opening your connections…</p>}><MemberConnections key={session.token} token={session.token} target={connectionTarget.id} showJourney={connectionTarget.journey} verified={member?.verified===1} onDiscover={()=>chooseSection('discover')} onOpenChat={openChat} onVerify={()=>chooseSection('identity')}/></Suspense>}{(!coreRelease||activeSection==='referrals')&&<AccountReferrals key={'referrals-' + session.token} token={session.token} revision={member?.completion?.percent || 0}/>} {(!coreRelease||activeSection==='membership')&&<Suspense fallback={<p role="status">Opening membership…</p>}><Membership key={'membership-' + session.token} token={session.token} embedded coreRelease={coreRelease}/></Suspense>} {!coreRelease&&<Suspense fallback={<p role="status">Opening Places…</p>}><Places key={'places-'+session.token} token={session.token} embedded/></Suspense>}{active&&activeSection==='messages'&&<Suspense fallback={<p role="status">Opening your conversations…</p>}><MemberInbox token={session.token} initialThread={inboxTarget} showCalls={!coreRelease}/></Suspense>} {activeSection==='billing'&&<Suspense fallback={<p role="status">Opening billing…</p>}><BillingAccount token={session.token}/></Suspense>} {activeSection==='identity'&&<Suspense fallback={<p role="status">Opening verification…</p>}><IdentityVerification token={session.token} preferredCountry={member?.setupCountry} onDiscover={()=>chooseSection("discover")}/></Suspense>} {activeSection==='security'&&<AccountSecurity token={session.token} onSessionRotated={next=>{generation.current++;liveToken.current=next.token;setSession(next);}} onSignedOut={message=>{logout();setNotice(message);}}/>} {activeSection==='privacy'&&<AccountPrivacy token={session.token} onSignedOut={message=>{logout();setNotice(message);}}/>} {activeSection==='notifications'&&<Notifications token={session.token}/>} {!coreRelease&&activeSection==='support'&&<Suspense fallback={<p role="status">Opening support…</p>}><Operations token={session.token}/></Suspense>} {canOpenStaff&&activeSection==='operations'&&<Suspense fallback={<p role="status">Opening staff workspace…</p>}><Operations token={session.token} staff/></Suspense>}{(!coreRelease||activeSection==='safety')&&<AccountSafety coreRelease={coreRelease} showDatePlans={!coreRelease&&activeSection==='safety'} key={session.token} token={session.token} connections={connections} onChanged={refresh} onExpired={logout}/>}</>}
 </section>;
}
