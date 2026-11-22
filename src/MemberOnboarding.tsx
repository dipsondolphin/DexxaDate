import { useEffect, useMemo, useState, type FormEvent, type ReactNode } from 'react';
import { ArrowLeft, ArrowRight, Check, ImagePlus, LockKeyhole, ShieldCheck, UserRound } from 'lucide-react';
import { api, type OwnProfile } from './api';
import { regionData, regionLabel, T, useLocale } from './i18n';
import { ProfilePhotos, type Gallery } from './ProfilePhotos';
import mediaPolicy from '../services/media-policy.json';
import './onboarding.css';

const steps = [
    { label: 'Your basics', icon: UserRound },
    { label: 'Profile photos', icon: ImagePlus },
    { label: 'Verify identity', icon: ShieldCheck },
    { label: 'Full profile', icon: Check },
];
const minimum = mediaPolicy.photo.minSharedCount;

export function MemberOnboarding({ token, member, onSaved, onFinish, verification }: {
    token: string;
    member: OwnProfile | null;
    onSaved: (profile: OwnProfile) => void;
    onFinish: () => void;
    verification: (country: string, onContinue: () => void) => ReactNode;
}) {
    const { settings, t } = useLocale();
    const [step, setStep] = useState(member ? 1 : 0);
    const [country, setCountry] = useState(member?.setupCountry ?? '');
    const [countryFromIp, setCountryFromIp] = useState(false);
    const [countryChanged, setCountryChanged] = useState(false);
    const [gallery, setGallery] = useState<Gallery | null>(null);
    const [saving, setSaving] = useState(false);
    const [error, setError] = useState('');
    const countries = useMemo(() => regionData.regions.map(({code}) => ({code, label: regionLabel(code, settings.locale)}))
        .sort((left, right) => left.label.localeCompare(right.label, settings.locale)), [settings.locale]);
    useEffect(() => {
        if (member?.setupCountry || countryChanged || step !== 0) return;
        const controller = new AbortController();
        api<{ country: string | null }>('global/country-hint', token, { signal: controller.signal, timeoutMs: 2500 }).then(hint => {
            if (controller.signal.aborted || !hint.country) return;
            setCountry(hint.country);
            setCountryFromIp(true);
        }).catch(() => {});
        return () => controller.abort();
    }, [member?.setupCountry, countryChanged, step, token]);

    function changeStep(next: number) {
        setError('');
        setStep(next);
        window.scrollTo(0, 0);
    }

    async function saveBasics(event: FormEvent<HTMLFormElement>) {
        event.preventDefault();
        const form = new FormData(event.currentTarget);
        setSaving(true);
        setError('');
        try {
            const profile = await api<OwnProfile>('profiles/me/basics', token, { method: 'PUT', body: {
                name: form.get('name'), familyName: form.get('familyName'), country: form.get('country'),
            } });
            onSaved(profile);
            changeStep(1);
        } catch (cause) {
            setError(cause instanceof Error ? cause.message : 'Your details could not be saved. Try again.');
        } finally {
            setSaving(false);
        }
    }

    const uploaded = gallery?.items.filter(photo => photo.status === 'approved' || photo.status === 'pending_review').length ?? 0;
    return <section className="member-onboarding" aria-labelledby="onboarding-title">
        <header className="onboarding-heading">
            <h2 id="onboarding-title"><T text="Set up your profile"/></h2>
            <ol className="onboarding-steps">{steps.map(({label, icon: Icon}, index) => <li key={label} aria-current={step === index ? 'step' : undefined}>
                <span className="onboarding-step-icon">{index < step ? <Check size={16}/> : <Icon size={16}/>}</span><span><T text={label}/></span>
            </li>)}</ol>
        </header>
        {step === 0 && <form className="account-panel onboarding-basics" onSubmit={saveBasics}>
            <h3><T text="What should we call you?"/></h3>
            <div className="form-row">
                <label><T text="Given name"/><input required autoComplete="given-name" name="name" maxLength={60} defaultValue={member?.name}/></label>
                <label><T text="Family name"/><input required autoComplete="family-name" name="familyName" maxLength={100} defaultValue={member?.familyName}/></label>
            </div>
            <label><T text="Country of residence"/>
                <select autoComplete="country" name="country" required value={country} onChange={event => { setCountry(event.target.value); setCountryChanged(true); setCountryFromIp(false); }}>
                    <option value="" disabled>{t('Choose your country')}</option>
                    {countries.map(({code, label}) => <option key={code} value={code}>{label}</option>)}
                </select>
            </label>
            {countryFromIp && <p className="form-caption"><T text="Suggested from your connection. Change it if you live elsewhere."/></p>}
            <p className="onboarding-privacy"><LockKeyhole size={16}/><span><T text="Your family name stays private. Your given name can appear on your profile after setup and verification."/></span></p>
            {error && <p className="account-error" role="alert">{error}</p>}
            <button className="primary-button" disabled={saving}><T text={saving ? 'Saving…' : 'Continue to photos'}/><ArrowRight size={16}/></button>
        </form>}
        {step === 1 && <>
            <div className="account-panel onboarding-photo-progress">
                <h3><T text="Add three recent photos of yourself"/></h3>
                <p><T text="Use different photos and make sure your face is clear in at least one. We review them before you can share them."/></p>
                <progress aria-label={t('Profile photo uploads')} max={minimum} value={Math.min(uploaded, minimum)}/>
                <p className="form-caption">{Math.min(uploaded, minimum)} / {minimum} <T text="photos submitted"/></p>
            </div>
            <ProfilePhotos token={token} saved={Boolean(member)} onGalleryChange={setGallery}/>
            <div className="onboarding-actions">
                <button type="button" className="outline-button" onClick={() => changeStep(0)}><ArrowLeft size={16}/><T text="Back"/></button>
                <button type="button" className="primary-button" disabled={uploaded < minimum} onClick={() => changeStep(2)}><T text="Continue to ID check"/><ArrowRight size={16}/></button>
            </div>
        </>}
        {step === 2 && <>
            {verification(member?.setupCountry || country, onFinish)}
            <div className="onboarding-actions">
                <button type="button" className="outline-button" onClick={() => changeStep(1)}><ArrowLeft size={16}/><T text="Back to photos"/></button>
            </div>
        </>}
    </section>;
}
