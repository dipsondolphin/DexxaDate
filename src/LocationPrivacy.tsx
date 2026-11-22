import {useEffect, useRef, useState} from 'react';
import {MapPin} from 'lucide-react';
import {approximateArea, areaSize, type Area} from '../shared/location-grid.mjs';
import {api, ApiError} from './api';

type LocationState = {
  version: number;
  noticeVersion: string;
  canSave: boolean;
  area: (Area & {expiresAt: number}) | null;
  areaUnavailable?: boolean;
};
type Draft = Area & Pick<LocationState, 'version' | 'noticeVersion'>;
const endpoint = 'auth/privacy/location';

function AreaBounds({area}: {area: Area}) {
  const latitude = area.latCell * areaSize - 90;
  const longitude = area.lonCell * areaSize - 180;
  const degrees = new Intl.NumberFormat(undefined, {minimumFractionDigits: 2, maximumFractionDigits: 2});
  const bound = (angle: number, negative: string, positive: string) =>
    angle === 0 ? '0°' : `${degrees.format(Math.abs(angle))}° ${angle < 0 ? negative : positive}`;
  return <dl className="location-bounds">
    <div><dt>Latitude</dt><dd>{bound(latitude, 'S', 'N')} to {bound(latitude + areaSize, 'S', 'N')}</dd></div>
    <div><dt>Longitude</dt><dd>{bound(longitude, 'W', 'E')} to {bound(longitude + areaSize, 'W', 'E')}</dd></div>
  </dl>;
}

export function LocationPrivacy({token}: {token: string}) {
  const [data, setData] = useState<LocationState | null>(null);
  const [consent, setConsent] = useState(false);
  const [networkReview, setNetworkReview] = useState(false);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [locating, setLocating] = useState(false);
  const [busy, setBusy] = useState(true);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const generation = useRef(0);

  useEffect(() => {
    void sync();
    return () => { generation.current++; };
  }, [token]);

  const expiry = data?.area?.expiresAt;
  useEffect(() => {
    if (!expiry) return;
    const timer = window.setTimeout(() => {
      setData(current => current?.area?.expiresAt === expiry ? {...current, area: null} : current);
    }, Math.max(0, expiry - Date.now()));
    return () => window.clearTimeout(timer);
  }, [expiry]);

  async function sync(method = 'GET', body?: unknown) {
    const request = ++generation.current;
    setBusy(true);
    setError('');
    setNotice('');
    try {
      const result = await api<LocationState>(endpoint, token, {method, body});
      if (request !== generation.current) return;
      setData(result);
      setDraft(null);
      setConsent(false);
      setNetworkReview(false);
      if (method === 'PUT') setNotice('Your approximate area is saved for 24 hours.');
      if (method === 'DELETE') setNotice('Your saved area was removed.');
    } catch (reason) {
      if (request !== generation.current) return;
      setError(reason instanceof Error ? reason.message : 'Your location settings could not be updated.');
      if (reason instanceof ApiError && reason.status === 409) {
        setData(null);
        setDraft(null);
        setConsent(false);
        setNetworkReview(false);
      }
    } finally {
      if (request === generation.current) setBusy(false);
    }
  }

  function discard() {
    generation.current++;
    setLocating(false);
    setDraft(null);
    setConsent(false);
    setNetworkReview(false);
    setError('');
    setNotice('');
  }

  function capture() {
    if (!data?.canSave || !consent || locating || busy) return;
    setError('');
    setNotice('');
    if (!window.isSecureContext || !navigator.geolocation) {
      setError('Location is available in a supported browser over a secure connection.');
      return;
    }
    const request = ++generation.current;
    const {version, noticeVersion} = data;
    setLocating(true);
    function failed(message: string) {
      if (request !== generation.current) return;
      setLocating(false);
      setConsent(false);
      setError(message);
    }
    navigator.geolocation.getCurrentPosition(({coords}) => {
      if (request !== generation.current) return;
      try {
        setDraft({
          ...approximateArea(coords.latitude, coords.longitude),
          version,
          noticeVersion,
        });
        setLocating(false);
      } catch {
        failed('The device did not provide a usable location.');
      }
    }, failure => {
      failed(failure.code === 1
        ? 'Location permission is off for this site. You can change it in your browser settings.'
        : 'Your device could not provide a location. Please try again.');
    }, {enableHighAccuracy: false, maximumAge: 0, timeout: 10000});
  }

  const saved = data?.area;
  const hasSaved = Boolean(saved || data?.areaUnavailable);
  return <section className="account-panel location-privacy" aria-labelledby="location-privacy-heading">
    <MapPin className="privacy-icon" aria-hidden="true"/>
    <h3 id="location-privacy-heading">Location privacy</h3>
    <p className="form-caption">Preview an approximate area from your device. Your browser rounds the location before you save it. The saved area is private to your account and expires after 24 hours.</p>
    {error && <p className="account-error" role="alert">{error}</p>}
    {notice && <p className="account-notice" role="status">{notice}</p>}
    {!data && (busy
      ? <p role="status" className="form-caption">Loading your location settings…</p>
      : <button type="button" className="outline-button" onClick={() => void sync()}>Reload location settings</button>)}
    {data && <>
      <div className="location-card">
        <strong>{hasSaved ? 'Saved approximate area' : 'No area saved'}</strong>
        {saved && <>
          <AreaBounds area={saved}/>
          <p className="form-caption">Expires <time dateTime={new Date(saved.expiresAt).toISOString()}>{new Date(saved.expiresAt).toLocaleString()}</time></p>
        </>}
        {data.areaUnavailable && <p className="form-caption">Your saved area is unreadable. You can still remove it.</p>}
        {hasSaved && <button type="button" className="outline-button" disabled={busy} onClick={() => {
          discard();
          void sync('DELETE');
        }}>Remove saved area</button>}
      </div>
      {data.canSave && (draft ? <div className="location-card">
        <strong>Preview your approximate area</strong>
        <AreaBounds area={draft}/>
        <p className="form-caption">Saving replaces any area already on your account.</p>
        <label className="privacy-choice">
          <input type="checkbox" checked={networkReview} disabled={busy} onChange={event => setNetworkReview(event.target.checked)}/>
          <span><strong>Allow a one-time network comparison</strong>
            <small>Where available, DexxaDate compares this area with an approximate network estimate and checks for known VPN, proxy, or Tor networks. Safety reviewers can see a flag for up to 24 hours. Removing the area removes its flags. Your area and IP address stay out of the review queue.</small>
          </span>
        </label>
        <div className="location-actions">
          <button type="button" className="primary-button" disabled={busy} onClick={() => void sync('PUT', {...draft, consent: true, networkReview})}>Save approximate area</button>
          <button type="button" className="outline-button" disabled={busy} onClick={discard}>Discard preview</button>
        </div>
      </div> : <>
        <label className="privacy-choice"><input type="checkbox" checked={consent} disabled={busy || locating}
          onChange={event => setConsent(event.target.checked)}/><span>Allow a one-time location check to preview my area.</span></label>
        <div className="location-actions">
          <button type="button" className="outline-button" disabled={busy || locating || !consent} onClick={capture}>Preview my area</button>
          {locating && <button type="button" className="outline-button" onClick={discard}>Cancel preview</button>}
        </div>
        {locating && <p role="status" className="form-caption">Waiting for your device…</p>}
      </>)}
      {hasSaved && <p className="form-caption">You can manage this site’s device permission in your browser settings.</p>}
    </>}
  </section>;
}
