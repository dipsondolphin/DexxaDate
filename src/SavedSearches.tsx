import {useEffect, useRef, useState, type FormEvent} from 'react';
import {Bookmark} from 'lucide-react';
import {api} from './api';

type SavedSearch = {id: string; name: string; filters: Record<string, string>};
type Searches = {items: SavedSearch[]; canSave: boolean; limit: number};
const endpoint = 'membership/saved-searches';

export function SavedSearches({token, filters, busy, onApply}: {
  token: string;
  filters: Record<string, string>;
  busy: boolean;
  onApply: (filters: Record<string, string>) => void;
}) {
  const [data, setData] = useState<Searches | null>(null);
  const [name, setName] = useState('');
  const [pending, setPending] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const alive = useRef(false);
  const retry = useRef<{id: string; signature: string} | null>(null);
  const filtered = Object.fromEntries(Object.entries(filters).filter(([, value]) => value.trim()));

  async function load() {
    setPending(true);
    setError('');
    try {
      const result = await api<Searches>(endpoint, token);
      if (alive.current) setData(result);
    } catch (cause) {
      if (alive.current) setError(cause instanceof Error ? cause.message : 'Saved searches are unavailable.');
    } finally {
      if (alive.current) setPending(false);
    }
  }
  useEffect(() => {
    alive.current = true;
    void load();
    return () => { alive.current = false; };
  }, [token]);

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending || busy || !data?.canSave) return;
    setPending(true);
    setError('');
    setNotice('');
    const body = {name, filters: filtered};
    const signature = JSON.stringify(body);
    try {
      if (retry.current?.signature !== signature) retry.current = {id: crypto.randomUUID(), signature};
      const item = await api<SavedSearch>(endpoint + '/' + retry.current.id, token, {method: 'PUT', body});
      if (!alive.current) return;
      setData(old => old ? {...old, items: [item, ...old.items.filter(row => row.id !== item.id)]} : old);
      setName('');
      retry.current = null;
      setNotice('Search saved.');
    } catch (cause) {
      if (alive.current) setError(cause instanceof Error ? cause.message : 'Unable to save this search.');
    } finally {
      if (alive.current) setPending(false);
    }
  }

  async function remove(id: string) {
    setPending(true);
    setError('');
    setNotice('');
    try {
      await api(endpoint + '/' + id, token, {method: 'DELETE'});
      if (!alive.current) return;
      setData(old => old ? {...old, items: old.items.filter(row => row.id !== id)} : old);
      setNotice('Search removed.');
    } catch (cause) {
      if (alive.current) setError(cause instanceof Error ? cause.message : 'Unable to remove this search.');
    } finally {
      if (alive.current) setPending(false);
    }
  }

  return <details className="account-panel saved-searches">
    <summary><Bookmark size={17} aria-hidden="true"/> Saved searches</summary>
    {error && <p className="account-error" role="alert">{error}</p>}
    {notice && <p className="account-notice" role="status">{notice}</p>}
    {!data && (pending ? <p className="form-caption" role="status">Loading saved searches…</p> :
      <button className="outline-button" type="button" onClick={() => void load()}>Reload saved searches</button>)}
    {data && <>
      {!data.canSave && <p className="form-caption">Save and use searches with Solace Plus or above. You can remove an existing search at any time.</p>}
      {data.items.length > 0 && <ul className="saved-search-list">
        {data.items.map(item => <li key={item.id}>
          <strong>{item.name}</strong>
          <div>
            {data.canSave && <button className="outline-button" type="button" disabled={busy || pending} onClick={() => onApply(item.filters)}>Use search</button>}
            <button className="outline-button" type="button" disabled={pending} onClick={() => void remove(item.id)}
              aria-label={`Remove saved search ${item.name}`}>Remove</button>
          </div>
        </li>)}
      </ul>}
      {data.canSave && (data.items.length >= data.limit
        ? <p className="form-caption">Remove a search to make space for another.</p>
        : <form onSubmit={save}>
          <label>Search name<input value={name} maxLength={60} required onChange={event => setName(event.target.value)} placeholder="Weekend plans in Lagos"/></label>
          <button className="outline-button" disabled={pending || busy || !name.trim() || !Object.keys(filtered).length}>Save current filters</button>
          {!Object.keys(filtered).length && <p className="form-caption">Enter a discovery filter to save it.</p>}
        </form>)}
    </>}
  </details>;
}
