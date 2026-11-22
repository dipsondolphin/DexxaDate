import {useEffect, useRef, useState, type FormEvent} from 'react';
import {CalendarHeart, Check, Clock3, Copy, LockKeyhole, ShieldCheck, UsersRound} from 'lucide-react';
import {api} from './api';
import {T} from './i18n';
import {DateVenueSuggestions} from './DateVenueSuggestions';
import './date-safety.css';

type Contact = {id: string; label: string; available: boolean};
type Plan = {
  id: string;
  contactId: string | null;
  status: 'waiting' | 'missed' | 'checked_in' | 'cancelled' | 'expired';
  startsAt: number | null;
  dueAt: number | null;
  expiresAt: number;
  endedAt: number | null;
  details: {title: string; venue: string; shareVenue?: boolean} | null;
};
type SafetyData = {
  noticeVersion: string;
  codeExpiresAt: number | null;
  contacts: Contact[];
  supporting: {id: string}[];
  plans: Plan[];
  sharedPlans: Plan[];
};
type Code = {code: string; expiresAt: number};
type Section = 'plans' | 'contacts' | 'shared';

const route = 'relationships/date-safety';
const statuses = {
  waiting: 'Scheduled',
  missed: 'Check-in overdue',
  checked_in: 'Checked in',
  cancelled: 'Cancelled',
  expired: 'Expired',
};
const dateTime = new Intl.DateTimeFormat(undefined, {
  weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit', timeZoneName: 'short',
});

function getLocalTime(value: FormDataEntryValue | null) {
  if (typeof value !== 'string') return NaN;
  const result = new Date(value);
  if (!Number.isFinite(result.getTime())) return NaN;
  const two = (n: number) => String(n).padStart(2, '0');
  const local = `${result.getFullYear()}-${two(result.getMonth() + 1)}-${two(result.getDate())}T${two(result.getHours())}:${two(result.getMinutes())}`;
  return local === value ? result.getTime() : NaN;
}

function PlanCard({plan, now, contact, shared = false, busy, onAction}: {
  plan: Plan; now: number; contact?: Contact; shared?: boolean; busy: boolean;
  onAction?: (id: string, action: 'check-in' | 'stop-sharing' | 'cancel') => void;
}) {
  const live = plan.details !== null && plan.expiresAt > now;
  const details = live ? plan.details : null;
  const status = live && plan.dueAt && plan.dueAt <= now ? 'missed' : !live && plan.details ? 'expired' : plan.status;
  return <article className="date-plan">
    <div className="date-plan-title">
      <h4>{details?.title || <T text="Past date plan"/>}</h4>
      <span className={'status-pill date-status ' + status}><T text={statuses[status]}/></span>
    </div>
    {details && plan.startsAt && plan.dueAt ? <>
      {details.venue && <p className="date-venue">{details.venue}</p>}
      <dl>
        <div><dt><T text="Meet time"/></dt><dd>{dateTime.format(plan.startsAt)}</dd></div>
        <div><dt><T text="Check-in due"/></dt><dd>{dateTime.format(plan.dueAt)}</dd></div>
        {shared && <div><dt><T text="Access ends by"/></dt><dd>{dateTime.format(plan.expiresAt)}</dd></div>}
      </dl>
      {shared ? <p className="form-caption"><T text="Contact reference"/> {plan.contactId?.slice(0, 8)}</p>
        : <p className="date-privacy"><LockKeyhole size={14}/>{contact
          ? <><T text="Shared with"/> {contact.label} · <T text={details.shareVenue ? 'Venue included' : 'Venue private'}/></>
          : <T text="Only you can see this plan"/>}</p>}
      {shared && status === 'missed' && <p className="date-followup"><T text="Follow up directly using the arrangement you made with this person."/></p>}
      {!shared && <div className="date-actions">
        <button className="primary-button" disabled={busy || now < plan.startsAt} onClick={() => onAction?.(plan.id, 'check-in')}><Check size={16}/><T text="Record check-in"/></button>
        {plan.contactId && <button className="outline-button" disabled={busy} onClick={() => onAction?.(plan.id, 'stop-sharing')}><T text="Stop sharing"/></button>}
        <button className="outline-button" disabled={busy} onClick={() => onAction?.(plan.id, 'cancel')}><T text="Cancel plan"/></button>
      </div>}
    </> : <p className="form-caption">{dateTime.format(plan.endedAt ?? plan.expiresAt)} · <T text="Plan details cleared"/></p>}
  </article>;
}

export function DateSafety({token}: {token: string}) {
  const [section, setSection] = useState<Section>('plans');
  const [data, setData] = useState<SafetyData | null>(null);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);
  const [code, setCode] = useState<Code | null>(null);
  const [selected, setSelected] = useState('');
  const [venue,setVenue] = useState('');
  const [now, setNow] = useState(Date.now);
  const generation = useRef(0);
  const mutating = useRef(false);
  const request = useRef<{signature: string; id: string} | null>(null);

  async function refresh() {
    const version = ++generation.current;
    try {
      const next = await api<SafetyData>(route, token);
      if (version !== generation.current) return;
      setData(next);
      setCode(current => current?.expiresAt === next.codeExpiresAt ? current : null);
      setNow(Date.now());
      setError('');
    } catch (e) {
      if (version !== generation.current) return;
      setData(null);
      setError(e instanceof Error ? e.message : 'Unable to open date safety.');
    }
  }

  useEffect(() => {
    const visibleRefresh = () => {
      if (!document.hidden && !mutating.current) void refresh();
    };
    void refresh();
    const timer = window.setInterval(visibleRefresh, 30000);
    document.addEventListener('visibilitychange', visibleRefresh);
    return () => {
      generation.current++;
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', visibleRefresh);
    };
  }, [token]);

  useEffect(() => {
    const times = [
      ...(code ? [code.expiresAt] : []),
      ...(data?.plans.concat(data.sharedPlans).flatMap(p => [p.startsAt, p.dueAt, p.expiresAt]) ?? []),
    ].filter((time): time is number => time !== null && time > now);
    if (!times.length) return;
    const timer = window.setTimeout(() => setNow(Date.now()), Math.max(1, Math.min(...times) - Date.now()));
    return () => window.clearTimeout(timer);
  }, [data, code, now]);

  async function mutate<T>(path: string, method: string, body?: unknown, success?: (result: T) => void, message = 'Saved.') {
    if (mutating.current) return;
    mutating.current = true;
    const version = ++generation.current;
    setBusy(true);
    setError('');
    setNotice('');
    try {
      const result = await api<T>(route + path, token, {method, body});
      if (version !== generation.current) return;
      success?.(result);
      setNotice(message);
      window.dispatchEvent(new Event('solace-notifications-changed'));
      await refresh();
    } catch (e) {
      if (version === generation.current) setError(e instanceof Error ? e.message : 'Unable to save date safety.');
    } finally {
      mutating.current = false;
      setBusy(false);
    }
  }

  function consent(form: FormData) {
    return {noticeVersion: data?.noticeVersion, consent: form.get('consent') === 'on'};
  }

  function submitPlan(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const fields = new FormData(form);
    const startsAt = getLocalTime(fields.get('startsAt'));
    const dueAt = getLocalTime(fields.get('dueAt'));
    if (!Number.isFinite(startsAt) || !Number.isFinite(dueAt)) {
      setError('Choose times that exist in your current time zone.');
      return;
    }
    const plan = {
      ...consent(fields), startsAt, dueAt, title: fields.get('title'), venue: fields.get('venue'),
      contactId: selected || null, shareVenue: fields.get('shareVenue') === 'on',
    };
    const signature = JSON.stringify(plan);
    if (request.current?.signature !== signature) request.current = {signature, id: crypto.randomUUID()};
    void mutate('/plans', 'POST', {...plan, id: request.current.id}, () => {
      request.current = null;
      setSelected('');
      setVenue('');
      form.reset();
    }, 'Date plan saved.');
  }

  const activeCode = code && code.expiresAt > now ? code : null;
  const shared = data?.sharedPlans.filter(p => p.expiresAt > now) ?? [];
  return <section className="date-safety" aria-labelledby="date-safety-title">
    <div className="date-safety-banner">
      <span className="date-safety-icon"><CalendarHeart size={24}/></span>
      <div><p className="eyebrow"><T text="MEET WITH A PLAN"/></p>
        <h3 id="date-safety-title"><T text="A date plan, on your terms."/></h3>
        <p><T text="Set a check-in and choose one person you trust to see your plan. Agree with them how to follow up if a check-in is missed."/></p>
      </div>
    </div>
    <nav className="workflow-filters date-tabs" aria-label="Date safety views">
      <button className="outline-button" aria-pressed={section === 'plans'} onClick={() => setSection('plans')}><CalendarHeart size={16}/><T text="My plans"/></button>
      <button className="outline-button" aria-pressed={section === 'contacts'} onClick={() => setSection('contacts')}><UsersRound size={16}/><T text="Trusted contacts"/></button>
      <button className="outline-button" aria-pressed={section === 'shared'} onClick={() => setSection('shared')}><ShieldCheck size={16}/><T text="Shared with me"/>{shared.length > 0 && <span className="status-pill">{shared.length}</span>}</button>
    </nav>
    <p className="date-safety-note"><Clock3 size={15}/><T text="Check-ins and overdue notices appear in the app. Use your local emergency number if you need urgent help."/></p>
    {error && <p className="account-error" role="alert">{error}</p>}
    {notice && <p className="account-notice" role="status">{notice}</p>}
    {!data && (error ? <button className="outline-button" onClick={() => void refresh()}><T text="Retry date safety"/></button> : <p role="status"><T text="Opening date safety…"/></p>)}
    {data && section === 'plans' && <>
      <DateVenueSuggestions onPick={name=>{setVenue(name);setNotice('Venue added to the plan form.');}}/>
      <form className="account-panel date-form" onSubmit={submitPlan}>
        <h4><T text="Create a date plan"/></h4>
        <p className="form-caption"><T text="Times use your current time zone."/> {dateTime.resolvedOptions().timeZone}</p>
        <label><T text="Plan title"/><input name="title" required maxLength={80} placeholder="Coffee on Saturday" /></label>
        <label><T text="Venue (optional)"/><input name="venue" maxLength={140} value={venue} onChange={event=>setVenue(event.target.value)} placeholder="A public meeting place" /></label>
        <div className="date-times">
          <label><T text="Meet time"/><input name="startsAt" type="datetime-local" required/></label>
          <label><T text="Check-in due"/><input name="dueAt" type="datetime-local" required/></label>
        </div>
        <p className="form-caption"><T text="Plan up to seven days ahead. Set your check-in 5 minutes to 12 hours after the meet time."/></p>
        <label><T text="Share with"/><select value={selected} onChange={e => setSelected(e.target.value)}>
          <option value="">Only me</option>
          {data.contacts.map(contact => <option key={contact.id} value={contact.id} disabled={!contact.available}>{contact.label}</option>)}
        </select></label>
        {selected && <>
          <label className="safety-checkbox"><input type="checkbox" name="shareVenue"/><T text="Include the venue in the shared plan"/></label>
          <p className="form-caption"><T text="Access ends within 24 hours of the check-in deadline. You can stop sharing sooner."/></p>
        </>}
        <label className="safety-checkbox"><input type="checkbox" name="consent" required key={selected}/>
          <T text={selected ? 'I agree to share the title and times with this contact until I stop sharing, check in, cancel, or the plan expires.' : 'I agree to save this plan privately and receive in-app check-in notices.'}/>
        </label>
        <button className="primary-button" disabled={busy || Boolean(selected && !data.contacts.some(c => c.id === selected && c.available))}><T text={selected ? 'Save and share plan' : 'Save private plan'}/></button>
      </form>
      <div className="date-plan-list">
        {data.plans.map(plan => <PlanCard key={plan.id} plan={plan} now={now} busy={busy} contact={data.contacts.find(c => c.id === plan.contactId)}
          onAction={(id, action) => void mutate(`/plans/${id}/${action}`, 'POST', {}, undefined, action === 'stop-sharing' ? 'Sharing stopped.' : 'Date plan updated.')}/>)}
      </div>
    </>}
    {data && section === 'contacts' && <div className="date-contact-grid">
      <form className="account-panel date-form" onSubmit={event => {
        event.preventDefault();
        const form = event.currentTarget;
        const fields = new FormData(form);
        void mutate('/contacts/link', 'POST', {...consent(fields), code: fields.get('code'), label: fields.get('label')}, () => form.reset(), 'Trusted contact added.');
      }}>
        <h4><T text="Add someone you trust"/></h4>
        <p className="form-caption"><T text="Ask someone you know to generate a code in their Safety settings and give it to you privately."/></p>
        <label><T text="Contact code"/><input name="code" required minLength={32} maxLength={32} autoComplete="off" spellCheck={false} dir="ltr"/></label>
        <label><T text="Private label"/><input name="label" required maxLength={48} placeholder="How you know them"/></label>
        <label className="safety-checkbox"><input name="consent" type="checkbox" required/><T text="This code came directly from someone I know and trust."/></label>
        <button className="primary-button" disabled={busy}><T text="Add trusted contact"/></button>
      </form>
      <form className="account-panel date-form" onSubmit={event => {
        event.preventDefault();
        void mutate<Code>('/codes', 'POST', consent(new FormData(event.currentTarget)), setCode, 'Your one-time code is ready.');
      }}>
        <h4><T text="Be someone’s trusted contact"/></h4>
        <p className="form-caption"><T text="Give this code privately to the person you’ve agreed to support. It expires after 20 minutes and works once."/></p>
        <label className="safety-checkbox"><input name="consent" type="checkbox" required/><T text="I agree to receive shared plans and in-app check-in notices from the person I give this code to."/></label>
        <button className="primary-button" disabled={busy}><T text="Generate one-time code"/></button>
        {activeCode && <div className="date-code">
          <code dir="ltr">{activeCode.code}</code>
          <small><T text="Expires"/> {dateTime.format(activeCode.expiresAt)}</small>
          <div className="date-actions">
            <button type="button" className="outline-button" onClick={async () => {
              try {await navigator.clipboard.writeText(activeCode.code); setNotice('Code copied.');}
              catch {setError('Select and copy the code from this screen.');}
            }}><Copy size={15}/><T text="Copy code"/></button>
            <button type="button" className="outline-button" disabled={busy} onClick={() => void mutate('/codes', 'DELETE', undefined, () => setCode(null), 'Code revoked.')}><T text="Revoke code"/></button>
          </div>
        </div>}
      </form>
      <div className="account-panel date-contact-list">
        <h4><T text="Your contact pairings"/></h4>
        {!data.contacts.length && !data.supporting.length && <p className="form-caption"><T text="Your trusted contact pairings will appear here."/></p>}
        {data.contacts.map(c => <div key={c.id} className="date-contact-row"><div><strong>{c.label}</strong><small><T text={c.available ? 'Can receive your plans' : 'Currently unavailable'}/></small></div>
          <button className="outline-button" disabled={busy} onClick={() => void mutate('/contacts/' + c.id, 'DELETE', undefined, () => setSelected(s => s === c.id ? '' : s), 'Contact removed. Their access to your plans ended.')}><T text="Remove contact"/></button>
        </div>)}
        {data.supporting.map(c => <div key={c.id} className="date-contact-row"><div><strong><T text="You’re a trusted contact"/></strong><small><T text="Reference"/> {c.id.slice(0, 8)}</small></div>
          <button className="outline-button" disabled={busy} onClick={() => void mutate('/contacts/' + c.id, 'DELETE', undefined, undefined, 'Trusted contact role ended.')}><T text="End role"/></button>
        </div>)}
      </div>
    </div>}
    {data && section === 'shared' && <div className="date-plan-list">
      {!shared.length && <div className="account-panel"><h4><T text="No shared plans right now."/></h4><p className="form-caption"><T text="Active plans from people you support will appear here."/></p></div>}
      {shared.map(plan => <PlanCard key={plan.id} plan={plan} now={now} busy={busy} shared/>)}
      <button className="outline-button date-refresh" disabled={busy} onClick={() => void refresh()}><T text="Refresh shared plans"/></button>
    </div>}
  </section>;
}
