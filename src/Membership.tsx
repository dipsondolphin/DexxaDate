// solace-expressions-localized
// solace-localized
import { T } from './i18n';
import { lazy, Suspense, useEffect, useState } from 'react';
import { ArrowUpRight, Check, Crown, Layers, Lock, RefreshCw, ShieldCheck, Sparkles, Zap } from 'lucide-react';
import catalog from '../shared/membership-catalog.json';
import { api } from './api';
import './membership.css';
import { useLocale, regionData, regionLabel, displayMoney } from './i18n';
import { useDisplayRate } from './useDisplayRate';
const BillingPurchase=lazy(()=>import('./Billing').then(m=>({default:m.BillingPurchase})));
type Currency = 'USD';
type Cycle = 'monthly' | 'annual';
const providers={paystack:'Paystack',flutterwave:'Flutterwave',stripe:'Stripe'} as const;
type Provider=keyof typeof providers;
type CheckoutStatus={billingPortalUrl?:string|null;checkoutEnabled:boolean;billingMode:string;pricingStatus:string;checkoutProviders:Provider[];checkoutCountries:string[]};
type Status = CheckoutStatus & {
    plan: string;
    name: string;
    paidThrough:string|null;
    limits: {
        dailyInterests: number;
        dailyProfiles: number;
    };
    used: {
        dailyInterests: number;
        dailyProfiles: number;
    };
};
type Quote = {
    provider: string;
    checkoutAvailable: boolean;
    id: string;
    plan: string;
    currency: Currency;
    cycle: Cycle;
    amount: number;
    message: string;
    entitlementsGranted: boolean;
    displayCountry: string;
    displayCurrency: string;
    expiresAt: string;
    localEstimate: null | {
        amount: number;
        currency: string;
        rate: number;
        date: string;
        source: string;
        stale: boolean;
    };
};
function money(amount: number, currency: string, locale = 'en') { return displayMoney(amount / 100, currency, locale); }
export function Membership({ token, onSignIn, embedded = false, coreRelease = false }: {
    token?: string;
    onSignIn?: () => void;
    embedded?: boolean;
    coreRelease?: boolean;
}) {
    const { settings, save, t } = useLocale();
    const country = regionData.regions.find(r => r.code === settings.country)!;
    const currency = country.currency;
    const { rate, loading, refresh: refreshRate } = useDisplayRate(currency);
    const localAmount = (usdMinor: number) => rate?.rate ? displayMoney(usdMinor / 100 * rate.rate, currency, settings.locale) : loading ? 'Loading rate...' : 'Local estimate unavailable';
    const [publicBilling,setPublicBilling]=useState<CheckoutStatus>({checkoutEnabled:false,billingMode:'off',pricingStatus:catalog.pricingStatus,checkoutCountries:[],checkoutProviders:[]});
    useEffect(()=>{if(token)return;let alive=true;api<CheckoutStatus>('membership/catalog',null).then(r=>{if(alive)setPublicBilling(r);}).catch(()=>{});return()=>{alive=false;};},[token]);
    const [cycle, setCycle] = useState<Cycle>('monthly'), [status, setStatus] = useState<Status | null>(null), [selected, setSelected] = useState('gold'), [provider, setProvider] = useState<Provider>('paystack'), [busy, setBusy] = useState(false), [error, setError] = useState(''), [quote, setQuote] = useState<Quote | null>(null), [readyOnly, setReadyOnly] = useState(false);
    const billing=status||publicBilling;
    const supported=billing.checkoutCountries?.includes(settings.country)??false;
    const availableProviders=supported?billing.checkoutProviders:[];
    const providerOptions=availableProviders.length?availableProviders:Object.keys(providers) as Provider[];
    const paymentProvider=providerOptions.includes(provider)?provider:providerOptions[0];
    const currentQuote=quote?.displayCountry===settings.country&&quote.plan===selected&&quote.cycle===cycle&&quote.provider===paymentProvider?quote:null;
    useEffect(() => {
        if (!token)
            return;
        let alive = true;
        api<Status>('membership/me', token).then(r => {
            if (alive)
                setStatus(r);
        }).catch(e => {
            if (alive)
                setError(e.message);
        });
        return () => { alive = false; };
    }, [token]);
    async function refresh() {
        if (!token)
            return;
        setBusy(true);
        setError('');
        try {
            setStatus(await api<Status>('membership/me', token));
        }
        catch (e) {
            setError(e instanceof Error ? e.message : 'Membership unavailable.');
        }
        finally {
            setBusy(false);
        }
    }
    async function prepare() {
        if (!token) {
            onSignIn?.();
            return;
        }
        setBusy(true);
        setError('');
        setQuote(null);
        try {
            setQuote(await api<Quote>('membership/checkout-intents', token, { method: 'POST', body: { plan: selected, currency: 'USD', country: settings.country, cycle, provider:paymentProvider } }));
        }
        catch (e) {
            setError(e instanceof Error ? e.message : 'Quote unavailable.');
        }
        finally {
            setBusy(false);
        }
    }
    const chosen = catalog.plans.find(p => p.id === selected)!;
    const offerMatrix = catalog.featureMatrix.filter(feature => feature.status === 'ready' || !(coreRelease || readyOnly));
    return <section id="membership" className={'membership-space ' + (embedded ? 'embedded-membership' : '')}><div className="page-heading"><div><p className="eyebrow"><T text="A LITTLE MORE ROOM FOR POSSIBILITY"/></p><h1><T text={embedded ? 'Your membership.' : 'Make room for more.'}/></h1><p className="subtitle"><T text="Thoughtful plans for intentional connections. Choose the pace that feels like you."/></p></div><span className="membership-emblem"><Crown size={26}/></span></div>
 <div className="membership-safety"><ShieldCheck size={18}/><span><T text="Safety, blocking, reporting, consent and profile privacy stay available on every plan."/></span></div>
 {status && <div className="membership-current"><div><span className="eyebrow"><T text="YOUR CURRENT PLAN"/></span><h3>{status.name}</h3><p><T text="UTC daily usage · resets at 00:00 UTC"/></p>{status.paidThrough&&<p><T text="Paid access through "/>{new Intl.DateTimeFormat([settings.locale,'en'],{dateStyle:'medium',timeZone:settings.timeZone}).format(new Date(status.paidThrough))}</p>}</div><div className="allowance"><strong>{status.used.dailyInterests} / {status.limits.dailyInterests}</strong><span><T text="first interests today"/></span><progress max={status.limits.dailyInterests} value={status.used.dailyInterests}/></div><div className="allowance"><strong>{status.used.dailyProfiles} / {status.limits.dailyProfiles}</strong><span><T text="profiles discovered today"/></span><progress max={status.limits.dailyProfiles} value={status.used.dailyProfiles}/></div><button className="icon-button" disabled={busy} onClick={refresh} aria-label="Refresh membership usage"><RefreshCw size={17}/></button></div>}
 <div className="pricing-controls"><div className="billing-toggle"><button className={cycle === 'monthly' ? 'chosen' : ''} onClick={() => { setCycle('monthly'); setQuote(null); }}><T text="Monthly"/></button><button className={cycle === 'annual' ? 'chosen' : ''} onClick={() => { setCycle('annual'); setQuote(null); }}><T text="Annual "/><span><T text="25% less"/></span></button></div><label className="regional-country">{t('Country or territory')}<select aria-label={t('Country or territory')} disabled={busy} value={settings.country} onChange={e => { save({ country: e.target.value }); setQuote(null); }}>{[...regionData.regions].sort((a, b) => regionLabel(a.code, settings.locale).localeCompare(regionLabel(b.code, settings.locale), settings.locale)).map(r => <option key={r.code} value={r.code}>{regionLabel(r.code, settings.locale)} - {r.currency}</option>)}</select></label></div>
 <div className="fx-note"><strong><T text="USD checkout."/></strong><T text=" Prices below are charged in dollars; "/>{currency}<T text=" values are estimates only. "/>{rate?.rate ? <><T text="1 USD = "/>{new Intl.NumberFormat([settings.locale,'en'],{minimumFractionDigits:2,maximumFractionDigits:6}).format(rate.rate)} {currency}<T text=". Rate date: "/>{rate.date}<T text=". Source: "/><a href={rate.sourceUrl || undefined} target="_blank" rel="noreferrer">{rate.source}</a>. {rate.stale && <span className="fx-stale"><T text="Older or cached reference rate."/></span>}</> : <span><T text={loading ? 'Loading latest available reference rate...' : 'Local conversion unavailable. USD prices remain available.'}/></span>} <button className="fx-refresh" disabled={loading} onClick={refreshRate}><RefreshCw /><T text="Refresh rate"/></button><br /><T text="Your bank or payment provider may apply a different rate and fees."/></div>
 {billing.billingPortalUrl&&<a className="primary-button" href={billing.billingPortalUrl}><T text="Manage membership and secure checkout"/><ArrowUpRight size={15}/></a>}<p className="pricing-note">{billing.checkoutEnabled&&!supported?<T text="Checkout is unavailable in the selected country. You can still compare plans and local estimates."/>:<T text={billing.pricingStatus}/>}<T text=" Annual quotes are paid-period totals, not monthly charges."/></p><div className="plan-grid">{catalog.plans.map((p, i) => { const amount = p.monthly.USD * (cycle === 'annual' ? 9 : 1); return <article key={p.id} className={'plan-card ' + (p.id === 'gold' ? 'featured-plan' : '')}>{p.id === 'gold' && <span className="plan-highlight"><T text="MORE POSSIBILITY"/></span>}<span className="plan-icon">{i === 0 ? <Layers /> : i === 1 ? <Sparkles /> : i === 2 ? <Crown /> : <Zap />}</span><h2>{p.name}</h2><p className="plan-tagline"><T text={p.tagline}/></p><div className="plan-price"><strong>{money(amount, 'USD', settings.locale)}</strong><span className="local-price">{currency !== 'USD' ? '~ ' + localAmount(amount) : 'Checkout in USD'}</span><span><T text={p.id === 'free' ? 'always free' : cycle === 'annual' ? (billing.checkoutEnabled?'/ year':'/ year · illustrative') : (billing.checkoutEnabled?'/ month':'/ month · illustrative')}/></span></div><ul>{p.features.filter(feature => !coreRelease || !feature.startsWith('Planned:')).map(f => <li key={f}>{f.startsWith('Planned:') ? <Lock size={13}/> : <Check size={13}/>}<span>{f}</span></li>)}</ul>{p.id === 'free' ? <span className="free-plan-label"><T text={status?.plan === 'free' ? 'Your current plan' : 'Free membership'}/></span> : <button className={p.id === 'gold' ? 'primary-button' : 'outline-button'} onClick={() => { setSelected(p.id); setQuote(null); document.getElementById(embedded ? 'account-plan-preview' : 'public-plan-preview')?.scrollIntoView({ behavior: 'smooth', block: 'center' }); }}><T text="Explore "/>{p.name.replace('Solace ', '')}<ArrowUpRight size={15}/></button>}</article>; })}</div>
 <section className="plan-comparison"><div className="section-heading"><div><p className="eyebrow"><T text="THE WHOLE PICTURE"/></p><h2><T text="A plan for every chapter."/></h2></div>{!coreRelease&&<label className="ready-only"><input type="checkbox" checked={readyOnly} onChange={e => setReadyOnly(e.target.checked)}/><T text="Implemented features only"/></label>}</div><div className="comparison-scroll"><table><caption><T text={coreRelease ? "Compare current membership benefits." : "Membership benefits. Planned features are not available for purchase or use."}/></caption><thead><tr><th><T text="Features"/></th>{catalog.plans.map(p => <th key={p.id}>{p.name.replace('Solace ', '')}</th>)}</tr></thead><tbody>{offerMatrix.map(f => <tr key={f.name}><th scope="row"><T text={f.name}/><span className={'readiness ' + f.status}><T text={f.status === 'ready' ? 'Implemented' : 'Planned'}/></span></th>{f.values.map((value, i) => <td key={i}>{value}</td>)}</tr>)}</tbody></table></div></section>
 {!coreRelease&&<section className="monetisation-addons"><p className="eyebrow"><T text="EXTRAS, ON YOUR TERMS"/></p><h2><T text="More ways to make it yours."/></h2><p className="subtitle"><T text="Optional one-time products on the roadmap. No add-on purchases are active."/></p><div className="addon-grid">{catalog.addons.map((a, i) => <article key={a.id}><span className="addon-number">0{i + 1}</span><span className="readiness planned"><T text="Planned"/></span><h3>{a.name}</h3><p>{a.description}</p><strong>{money(a.monthly.USD, 'USD', settings.locale)}<small><T text=" illustrative one-time USD price"/></small><span className="local-price">{currency !== 'USD' ? '~ ' + localAmount(a.monthly.USD) : 'Checkout in USD'}</span></strong></article>)}</div></section>}
 <section id={embedded ? 'account-plan-preview' : 'public-plan-preview'} className="checkout-preview"><div><Lock size={24}/><p className="eyebrow"><T text="A CLEAR PICTURE BEFORE YOU PAY"/></p><h2><T text="Explore your plan."/></h2><p><T text="All checkout quotes are in USD. Local values are reference-rate estimates. Quotes do not start a subscription or unlock paid access. Provider availability is shown in Billing & receipts. Referral credits are a separate non-cash balance and cannot be spent here yet."/></p><p className="form-caption"><T text="No plan allows men to initiate first contact, access private profile answers or bypass identity verification."/></p></div><div className="quote-form"><label><T text="Plan"/><select value={selected} onChange={e => { setSelected(e.target.value); setQuote(null); }}>{catalog.plans.filter(p => p.id !== 'free').map(p => <option key={p.id} value={p.id}>{p.name}</option>)}</select></label><label><T text="Preferred payment provider"/><select value={paymentProvider} disabled={busy} onChange={e => { setProvider(e.target.value as Provider); setQuote(null); }}>{providerOptions.map(id=><option key={id} value={id}>{providers[id]}</option>)}</select></label><div className="quote-total"><span><T text={supported?'USD ':'Illustrative '}/><T text={cycle === 'annual' ? 'annual total' : 'monthly price'}/></span><strong>{money(chosen.monthly.USD * (cycle === 'annual' ? 9 : 1), 'USD', settings.locale)}</strong><span className="local-price">{currency !== 'USD' ? '~ ' + localAmount(chosen.monthly.USD * (cycle === 'annual' ? 9 : 1)) : 'Checkout in USD'}</span></div><button className="primary-button" disabled={busy} onClick={prepare}><T text={busy ? 'Preparing…' : token ? 'Prepare a checkout quote' : 'Sign in to preview checkout'}/><ArrowUpRight size={16}/></button>{error && <div className="account-error" role="alert">{error}</div>}{currentQuote && <div className="quote-result" role="status"><strong><T text="Quote "/>{currentQuote.id.slice(0, 8)} · {money(currentQuote.amount, 'USD', settings.locale)}</strong><p><T text={currentQuote.message}/></p>{currentQuote.localEstimate && <p><T text="Local estimate: "/>{displayMoney(currentQuote.localEstimate.amount, currentQuote.localEstimate.currency, settings.locale)}<T text=". Rate snapshot: "/>{currentQuote.localEstimate.date}. <T text={currentQuote.localEstimate.stale ? 'Cached reference rate.' : ''}/></p>}<p><T text="Quote expires: "/>{new Intl.DateTimeFormat([settings.locale, 'en'], { dateStyle: 'medium', timeStyle: 'short', timeZone: settings.timeZone }).format(new Date(currentQuote.expiresAt))}<T text=". USD remains the checkout currency."/></p></div>}{currentQuote?.checkoutAvailable&&token&&<Suspense fallback={<p role="status">Opening checkout review…</p>}><BillingPurchase key={currentQuote.id} quote={currentQuote} token={token}/></Suspense>}</div></section>
 </section>;
}
