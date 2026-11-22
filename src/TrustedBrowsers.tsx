import {useEffect, useState, type FormEvent} from 'react';
import {Fingerprint, Monitor, ShieldCheck} from 'lucide-react';
import {api} from './api';
import './trusted-browsers.css';

type Browser = {
  id: string;
  label: string;
  created_at: string;
  last_seen_at: string;
  expires_at: number;
  active_sessions: number;
  current: boolean;
  present: boolean;
};
type DeviceList = {items: Browser[]; canRemember: boolean; rememberedHere: boolean};

export function TrustedBrowsers({token, onSignedOut, onChanged}: {
  token: string;
  onSignedOut: (message: string) => void;
  onChanged: () => Promise<void>;
}) {
  const [devices, setDevices] = useState<DeviceList | null>(null);
  const [busy, setBusy] = useState(false);
  const [showForm, setShowForm] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const secure = window.isSecureContext;

  function fail(cause: unknown) {
    setError(cause instanceof Error ? cause.message : 'Unable to update remembered browsers.');
  }

  async function load() {
    const result = await api<DeviceList>('auth/devices', token);
    setDevices(result);
    return result;
  }

  useEffect(() => {
    let active = true;
    api<DeviceList>('auth/devices', token).then(result => {
      if (active) setDevices(result);
    }).catch(cause => { if (active) fail(cause); });
    return () => { active = false; };
  }, [token]);

  async function enroll(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const data = new FormData(form);
    setBusy(true);
    setError('');
    setNotice('');
    try {
      await api('auth/devices', token, {
        method: 'POST',
        body: {label: data.get('label'), password: data.get('password'), code: data.get('code'), consent: data.get('consent') === 'on'},
      });
      form.reset();
      const updated = await load();
      setShowForm(false);
      setNotice(updated.rememberedHere
        ? 'This browser is remembered for 30 days.'
        : 'The browser marker could not be read. Check this browser’s cookie settings before trying again.');
      await onChanged();
    } catch (cause) {
      fail(cause);
    } finally {
      setBusy(false);
    }
  }

  async function forget(device: Browser) {
    setBusy(true);
    setError('');
    setNotice('');
    try {
      const result = await api<{current: boolean; revoked: number}>('auth/devices/' + device.id, token, {method: 'DELETE'});
      if (result.current) {
        onSignedOut('This browser was forgotten and its sessions were signed out.');
        return;
      }
      await load();
      setNotice(result.revoked === 1 ? 'Browser forgotten and one session signed out.' : `Browser forgotten. ${result.revoked} sessions signed out.`);
      await onChanged();
    } catch (cause) {
      fail(cause);
    } finally {
      setBusy(false);
    }
  }

  return <section className="account-panel trusted-browsers" aria-labelledby="trusted-browser-title">
    <div className="browser-heading"><span className="browser-icon"><Fingerprint size={23}/></span>
      <div><p className="eyebrow">RECOGNIZE YOUR SIGN-INS</p><h3 id="trusted-browser-title">Remembered browsers</h3></div>
    </div>
    <p className="form-caption">Remember a private browser for 30 days. Password and authenticator checks still apply. Forget a browser to sign out its linked sessions.</p>
    {error && <p className="account-error" role="alert">{error}</p>}
    {notice && <p className="account-notice" role="status">{notice}</p>}
    {!devices && !error && <p role="status" className="form-caption">Loading remembered browsers…</p>}
    {!devices && error && <button className="outline-button" onClick={() => {
      setError('');
      void load().catch(fail);
    }}>Retry browser list</button>}
    {devices && <>
      {!devices.items.length && <p className="form-caption">You haven’t remembered any browsers yet.</p>}
      {devices.items.map(device => <article className="browser-record" key={device.id}>
        <div className="browser-record-title"><Monitor size={18}/><strong>{device.label}</strong>
          {device.current && <span className="status-pill">Current session</span>}
          {device.present && <span className="status-pill">This browser</span>}
        </div>
        <p className="form-caption">Last recognized {new Date(device.last_seen_at).toLocaleString()}<br/>
          Expires {new Date(device.expires_at * 1000).toLocaleDateString()} · {device.active_sessions} active {device.active_sessions === 1 ? 'session' : 'sessions'}</p>
        <button className="outline-button" disabled={busy} onClick={() => void forget(device)}
          aria-label={`Forget ${device.label} and sign out its sessions`}>Forget browser</button>
      </article>)}
      {devices.rememberedHere && <p className="browser-current"><ShieldCheck size={16}/>This browser is recognized for your current session.</p>}
      {!devices.rememberedHere && (!secure || !devices.canRemember) && <p className="form-caption">
        {secure ? 'Sign in with an authenticator to remember this browser. You can set up an authenticator below.' : 'Open the site over HTTPS to remember a browser.'}
      </p>}
      {secure && devices.canRemember && !devices.rememberedHere && <>
        {!showForm && <button className="outline-button" disabled={busy} onClick={() => setShowForm(true)}>Remember this browser</button>}
        {showForm && <form className="browser-enrollment" onSubmit={enroll}>
          <label>Browser name<input name="label" required maxLength={48} placeholder="Personal laptop"/></label>
          <label>Current password<input name="password" type="password" autoComplete="current-password" required minLength={12} maxLength={128}/></label>
          <label>Fresh authenticator code<input name="code" inputMode="numeric" autoComplete="one-time-code" required pattern="[0-9]{6}" maxLength={6}/></label>
          <p className="form-caption">Wait for a new code if you just signed in.</p>
          <label className="safety-checkbox"><input type="checkbox" name="consent" required/>Remember this private browser for 30 days.</label>
          <button className="primary-button" disabled={busy}>Save remembered browser</button>
          <button type="button" className="outline-button browser-cancel" disabled={busy} onClick={() => setShowForm(false)}>Cancel</button>
        </form>}
      </>}
    </>}
  </section>;
}
