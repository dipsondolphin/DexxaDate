// solace-expressions-localized
// solace-localized
import { regionData, regionLabel, T, useLocale } from './i18n';
import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { Activity, ArrowDownRight, BriefcaseBusiness, Check, ChevronDown, Coffee, Eye, Heart, Lock, MapPin, PawPrint, UserRound } from 'lucide-react';
import fields from '../shared/profile-fields.json';
import { api, type Member, type OwnProfile } from './api';

type Field = (typeof fields)[number];
type Choice = { value: string; label: string };
const profileGroups = [
    { title: 'Home & identity', description: 'Where you’re from and the languages you speak', icon: MapPin, tone: 'rose' },
    { title: 'Relationships & values', description: 'What you’re looking for and what matters to you', icon: Heart, tone: 'plum' },
    { title: 'Education & career', description: 'What you do and what you’re working toward', icon: BriefcaseBusiness, tone: 'gold' },
    { title: 'Personality & everyday life', description: 'Your interests, tastes and favourite ways to unwind', icon: Coffee, tone: 'lavender' },
    { title: 'Pets, food & wellbeing', description: 'Pets, favourite cuisines and dietary needs', icon: PawPrint, tone: 'sage' },
    { title: 'Sport & lifestyle', description: 'How you move and the routines you enjoy', icon: Activity, tone: 'coral' },
];
const defaultSharedFields = fields.map(field => field.key);
function initialSharing(member: OwnProfile | null) {
    return !member || member.isDraft ? defaultSharedFields : member.sharedFields ?? [];
}
const core = fields.filter(field => field.core);
const multipleChoice = new Set(['languages', 'ethnicity', 'values', 'interests', 'likes', 'dislikes', 'music', 'books', 'foodPreferences', 'allergies', 'sports']);

function ProfileField({ field, value, choices, onChange }: {
    field: Field; value: string; choices?: Choice[]; onChange: (value: string) => void;
}) {
    const id = 'profile-' + field.key;
    const multiple = multipleChoice.has(field.key);
    const answer = multiple ? value.split(/[,;|\n•]/).map(part => part.trim()).filter(Boolean) : [];
    const options = choices ?? (field.options ?? field.suggestions)?.map(value => ({ value, label: value }));
    const [custom, setCustom] = useState(false);
    const [extra, setExtra] = useState('');
    const matches = options?.some(option => option.value === value);
    const customInput = !field.options && (custom || (!multiple && value !== '' && !matches));
    const customOption = '__profile_custom__';

    function add(value: string) {
        const candidate = value.trim();
        if (!candidate || answer.some(item => item.toLowerCase() === candidate.toLowerCase())) return false;
        const next = [...answer, candidate].join(', ');
        if (next.length > 500) return false;
        onChange(next);
        return true;
    }
    function addCustomAnswer() {
        if (add(extra)) {
            setExtra('');
            setCustom(false);
        }
    }
    if (!options) return <input id={id} value={value} maxLength={500} onChange={event => onChange(event.target.value)}
        placeholder={field.placeholder || 'Add your own answer'} />;

    return <>
        {multiple ? <div id={id} role="group" tabIndex={-1} aria-label={field.label} className="profile-check-options">
            {[...new Set([...options.map(option => option.value), ...answer])].map(item =>
                <label key={item}><input type="checkbox" checked={answer.includes(item)}
                    disabled={!answer.includes(item) && [...answer,item].join(', ').length > 500}
                    onChange={event => event.target.checked ? add(item) : onChange(answer.filter(value => value !== item).join(', '))}/>
                    {options.find(option => option.value === item)?.label ?? item}</label>)}
            {!field.options && !custom && <button type="button" className="outline-button" onClick={() => setCustom(true)}>Add your own…</button>}
        </div> : <select id={id} value={matches ? value : customInput ? customOption : ''}
            onChange={event => {
                const next = event.target.value;
                setCustom(next === customOption);
                if (next !== customOption) onChange(next);
            }}>
            <option value="">Choose an option</option>
            {options.map(option => <option key={option.value} value={option.value}>{option.label}</option>)}
            {!field.options && <option value={customOption}>Write your own…</option>}
        </select>}
        {customInput && <label className="profile-custom-answer">
            <T text="Your own answer"/>
            <input maxLength={multiple ? Math.max(0, 500 - value.length - (value ? 2 : 0)) : 500}
                value={multiple ? extra : value}
                onChange={event => multiple ? setExtra(event.target.value) : onChange(event.target.value)}
                onKeyDown={event => {
                    if (multiple && event.key === 'Enter' && !event.nativeEvent.isComposing) {
                        event.preventDefault();
                        addCustomAnswer();
                    }
                }} />
            {multiple && <button type="button" className="outline-button" disabled={!extra.trim()}
                onClick={addCustomAnswer}>Add answer</button>}
        </label>}
    </>;
}
export function ProfileEditor({ token, member, onSaved, onError }: {
    token: string;
    member: OwnProfile | null;
    onSaved: (p: Member) => void;
    onError: (e: unknown) => void;
}) {
    const mounted = useRef(true);
    useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
    const [name, setName] = useState(member?.name || ''), [bio, setBio] = useState(member?.bio || ''), [details, setDetails] = useState<Record<string, string>>(member?.details || {}), [shared, setShared] = useState<string[]>(initialSharing(member)), [busy, setBusy] = useState(false), [notice, setNotice] = useState('');
    useEffect(() => { setName(member?.name || ''); setBio(member?.bio || ''); setDetails(member?.details || {}); setShared(initialSharing(member)); }, [member]);
    const { settings } = useLocale();
    const countryChoices = useMemo(() => regionData.regions
        .map(region => ({ value: region.name, label: regionLabel(region.code, settings.locale) }))
        .sort((left, right) => left.label.localeCompare(right.label, settings.locale)), [settings.locale]);
    const total = 2 + core.length;
    const missing=[...(name.trim().length<2?[{key:'name',label:'First name'}]:[]),...(bio.trim().length<20?[{key:'bio',label:'About you'}]:[]),
        ...core.filter(f=>(details[f.key]||'').trim().length<2)];
    const done=total-missing.length;
    const percent = Math.floor(done / total * 100);
    const visible=Object.fromEntries(fields.filter(f=>shared.includes(f.key)&&details[f.key]?.trim()).map(f=>[f.key,details[f.key].trim()]));
    function focusField(key:string){
        const field=document.getElementById('profile-'+key);
        const group=field?.closest('details');
        if(group instanceof HTMLDetailsElement)group.open=true;
        field?.focus();
    }
    async function save(e: FormEvent) {
        e.preventDefault();
        setBusy(true);
        setNotice('');
        try {
            const saved = await api<Member>('profiles/me', token, { method: 'PUT', body: { name, bio, details, sharedFields: shared } });
            if (!mounted.current)
                return;
            onSaved(saved);
            setNotice(`Saved · ${saved.completion?.percent || 0}% core profile complete.`);
        }
        catch (e) {
            if (mounted.current)
                onError(e);
        }
        finally {
            if (mounted.current)
                setBusy(false);
        }
    }
    return <section id="profile-details" className="account-panel detailed-editor">
        <h2><T text="Build your profile"/></h2>
        <div className="profile-progress">
            <div><strong>{percent}%</strong><span><T text="Profile complete"/> · {done}/{total} <T text="core details"/></span></div>
            <progress aria-label="Profile completion" max={100} value={percent}/>
            <p><T text={percent === 100 ? 'Your core profile is complete.' : 'Aim for 100%. A fuller profile helps you find people with more in common.'}/></p>
            {missing[0] && <button type="button" className="outline-button profile-next-field" onClick={() => focusField(missing[0].key)}>
                <ArrowDownRight size={16}/><T text="Next detail: "/><T text={missing[0].label}/>
            </button>}
        </div>
        <details className="profile-section profile-visibility-preview">
            <summary><span><Eye size={16}/><T text="Preview what you share"/></span><ChevronDown size={16}/></summary>
            <div className="profile-preview-content">
                <p className="form-caption"><T text="Preview your edits. Save your profile to update what verified members can see."/></p>
                {name.trim() && <h3>{name.trim()}</h3>}
                {bio.trim() && <p>{bio.trim()}</p>}
                {Object.keys(visible).length > 0 ? <ProfileDetails details={visible}/> : <p className="form-caption"><T text="Your additional details are private."/></p>}
            </div>
        </details>
        <form onSubmit={save}>
            <label><T text="First name "/><span className="field-core"><T text="CORE"/></span>
                <input id="profile-name" required minLength={2} maxLength={60} value={name} onChange={event => setName(event.target.value)}/>
            </label>
            <label><T text="About you "/><span className="field-core"><T text="CORE"/></span>
                <textarea id="profile-bio" required minLength={20} maxLength={1000} value={bio} onChange={event => setBio(event.target.value)} placeholder="Tell your story in at least 20 characters."/>
            </label>
            <p className="profile-sharing-note"><Lock size={16}/><T text="Verified members can see your name and introduction when your profile appears in Discover. New profiles also share each detail you fill in. Turn off “Visible to verified members” beside any detail to keep it private."/></p>
            <button type="button" className="outline-button" disabled={shared.length === fields.length} onClick={() => setShared(defaultSharedFields)}>Select all details for sharing</button>
            <div className="profile-groups">
                {profileGroups.map(({ title, description, icon: Icon, tone }) => {
                    const group = fields.filter(field => field.section === title);
                    const count = group.filter(field => details[field.key]?.trim()).length;
                    return <details className="profile-section profile-group" data-tone={tone} key={title}>
                        <summary>
                            <span className="profile-group-icon"><Icon size={19} aria-hidden="true"/></span>
                            <span className="profile-group-title"><strong><T text={title}/></strong><small><T text={description}/></small></span>
                            <span className="profile-group-count" aria-label={count + ' of ' + group.length + ' answered'}>{count}/{group.length}</span>
                            <ChevronDown className="profile-group-arrow" size={17} aria-hidden="true"/>
                        </summary>
                        <div className="profile-field-grid">{group.map(field => <div className="profile-field" key={field.key}>
                            <label htmlFor={'profile-' + field.key}>
                                <T text={field.label}/>
                                {field.core && <span className="field-core"><T text="CORE"/></span>}
                                {field.sensitive && <span className="field-private"><Lock size={11}/><T text="OPTIONAL"/></span>}
                            </label>
                            <ProfileField field={field} value={details[field.key] || ''}
                                choices={['country', 'nationality'].includes(field.key) ? countryChoices : undefined}
                                onChange={value => setDetails(previous => ({ ...previous, [field.key]: value }))}/>
                            <label className="share-field">
                                <input type="checkbox" aria-label={'Share ' + field.label} checked={shared.includes(field.key)}
                                    onChange={event => {
                                        const { checked } = event.target;
                                        setShared(previous => checked ? [...previous, field.key] : previous.filter(key => key !== field.key));
                                    }}/>
                                <T text="Visible to verified members"/>
                            </label>
                        </div>)}</div>
                    </details>;
                })}
            </div>
            <div className="profile-save">
                <span><Lock size={14}/><T text="Sensitive details are optional."/></span>
                <button className="primary-button" disabled={busy || !name.trim() || !bio.trim()}>
                    <T text={busy ? 'Saving your story…' : 'Save my profile'}/><Check size={16}/>
                </button>
            </div>
            {notice && <p className="account-notice" role="status">{notice}</p>}
        </form>
    </section>;
}
export function ProfileDetails({ details, sample = false }: {
    details?: Record<string, string>;
    sample?: boolean;
}) {
    if (!details)
        return null;
    const sections = [...new Set(fields.filter(f => details[f.key]).map(f => f.section))];
    return <div className="profile-details"><h3><UserRound size={18}/><T text="A fuller picture"/></h3>{sample && <p className="form-caption"><T text="Fictional sample details, not information inferred from the portrait."/></p>}{sections.map(section => <details className="profile-section" key={section} open><summary><span><T text={section}/></span><ChevronDown size={15}/></summary><dl>{fields.filter(f => f.section === section && details[f.key]).map(f => <div key={f.key}><dt><T text={f.label}/></dt><dd>{details[f.key]}</dd></div>)}</dl></details>)}</div>;
}
