import {useEffect, useRef, useState, type FormEvent} from 'react';
import {ArrowUpRight, FileSearch, RefreshCw, ShieldAlert} from 'lucide-react';
import {api} from './api';
import './fraud-review.css';

type Source = 'reports' | 'identity' | 'network';
type Status = 'new' | 'reviewing' | 'escalated' | 'closed';
type Signal = {
  reference: string;
  subject: string;
  signal: string;
  observedAt: string;
  status: Status;
  version: number;
  sourceVersion: number;
};
type Case = Signal & {
  distinctReporters: number | null;
  history: {actor: string; status: Status; note: string; createdAt: string}[];
};
type Page = {items: Signal[]; nextCursor: string | null};

const endpoints = {
  reports: 'relationships/staff/fraud',
  identity: 'auth/identity/staff/fraud',
  network: 'auth/staff/network-risk',
};
const states = {new: 'New', reviewing: 'In review', escalated: 'Escalated', closed: 'Closed'};
const labels: Record<string, string> = {
  'financial-solicitation': 'Financial solicitation report',
  impersonation: 'Impersonation report',
  'romance-scam': 'Suspected romance scam report',
  'duplicate-document': 'Duplicate document rejection',
  'network-vpn': 'Known VPN network',
  'network-proxy': 'Known proxy network',
  'network-tor': 'Known Tor exit network',
  'location-mismatch': 'Approximate location mismatch',
};

export function FraudReview({token, onOpenReport, onOpenIdentity}: {
  token: string; onOpenReport: (reference: string) => void; onOpenIdentity: () => void;
}) {
  const [source, setSource] = useState<Source>('reports');
  const [status, setStatus] = useState<Status | 'all'>('all');
  const [page, setPage] = useState<Page>({items: [], nextCursor: null});
  const [evidence, setEvidence] = useState<{details: string; status: string} | null>(null);
  const [selected, setSelected] = useState<Case | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const generation = useRef(0);
  const endpoint = endpoints[source];

  function fail(cause: unknown) {
    setError(cause instanceof Error ? cause.message : 'Unable to open the fraud review queue.');
  }

  async function load(append = false) {
    const current = ++generation.current;
    setBusy(true);
    setError('');
    if (!append) {
      setPage({items: [], nextCursor: null});
      setSelected(null);
      setEvidence(null);
    }
    try {
      const params = new URLSearchParams({status});
      if (append && page.nextCursor) params.set('before', page.nextCursor);
      const result = await api<Page>(endpoint + '?' + params, token);
      if (current !== generation.current) return;
      setPage(old => ({...result, items: append ? [...old.items, ...result.items] : result.items}));
    } catch (cause) {
      if (current === generation.current) fail(cause);
    } finally {
      if (current === generation.current) setBusy(false);
    }
  }

  useEffect(() => {
    setNotice('');
    void load();
    return () => { generation.current++; };
  }, [endpoint, status, token]);

  async function open(reference: string) {
    const current = ++generation.current;
    setBusy(true);
    setSelected(null);
    setEvidence(null);
    setError('');
    setNotice('');
    try {
      const result = await api<Case>(endpoint + '/' + reference, token);
      if (current === generation.current) setSelected(result);
    } catch (cause) {
      if (current === generation.current) fail(cause);
    } finally {
      if (current === generation.current) setBusy(false);
    }
  }

  async function openEvidence(reference: string) {
    const current = ++generation.current;
    setBusy(true);
    setError('');
    try {
      const result = await api<{details: string; status: string}>(endpoint + '/' + reference + '/evidence', token);
      if (current === generation.current) setEvidence(result);
    } catch (cause) {
      if (current === generation.current) fail(cause);
    } finally {
      if (current === generation.current) setBusy(false);
    }
  }

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!selected) return;
    const fields = new FormData(event.currentTarget);
    const current = ++generation.current;
    setBusy(true);
    setError('');
    setNotice('');
    try {
      await api(endpoint + '/' + selected.reference, token, {
        method: 'PATCH',
        body: {
          version: selected.version, sourceVersion: selected.sourceVersion,
          status: fields.get('status'), note: fields.get('note'),
        },
      });
      if (current !== generation.current) return;
      setNotice('Review saved to the audit trail.');
      await load();
    } catch (cause) {
      if (current === generation.current) {
        fail(cause);
        setBusy(false);
      }
    }
  }

  const options: Status[] = selected?.status === 'closed'
    ? ['reviewing']
    : (['reviewing', 'escalated', 'closed'] as Status[]).filter(value => value !== selected?.status);
  return <section className="fraud-review" aria-labelledby="fraud-title">
    <div className="operations-banner">
      <ShieldAlert size={26}/>
      <div><h3 id="fraud-title">Fraud risk review</h3>
        <p>Review member reports, identity conflicts and network signals. Escalation requests further review. Account action requires a separate decision.</p>
      </div>
    </div>
    <nav className="workflow-filters" aria-label="Fraud signal sources">
      <button className="outline-button" aria-pressed={source === 'reports'} disabled={busy} onClick={() => setSource('reports')}>Member reports</button>
      <button className="outline-button" aria-pressed={source === 'identity'} disabled={busy} onClick={() => setSource('identity')}>Document conflicts</button>
      <button className="outline-button" aria-pressed={source === 'network'} disabled={busy} onClick={() => setSource('network')}>Network signals</button>
    </nav>
    <div className="fraud-toolbar">
      <label>Review status<select value={status} disabled={busy} onChange={e => setStatus(e.target.value as Status | 'all')}>
        <option value="all">All statuses</option>
        {Object.entries(states).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
      </select></label>
      <button className="outline-button" disabled={busy} onClick={() => void load()}><RefreshCw size={15}/>Refresh signals</button>
    </div>
    {source === 'network' && <p className="form-caption">Flags come from one-time comparisons that members allowed. Travel, shared networks and imperfect estimates can explain a flag. Check other evidence before escalating.</p>}
    {error && <p className="account-error" role="alert">{error}</p>}
    {notice && <p className="account-notice" role="status">{notice}</p>}
    <div className="operations-layout">
      <div className="operations-list">
        {page.items.length === 0 && !error && <p className="form-caption" role="status">{busy ? 'Loading signals…' : 'No signals match this view.'}</p>}
        {page.items.map(item => <article className="account-panel fraud-signal" key={item.reference}>
          <div className="operations-row"><strong>{labels[item.signal]}</strong><span className="status-pill">{states[item.status]}</span></div>
          <small>Account {item.subject.slice(0, 12)} · {new Date(item.observedAt).toLocaleDateString()}</small>
          <small>Signal {item.reference}</small>
          <button className="outline-button" disabled={busy} onClick={() => void open(item.reference)}><FileSearch size={15}/>Open signal</button>
        </article>)}
        {page.nextCursor && <button className="outline-button" disabled={busy} onClick={() => void load(true)}>Load more signals</button>}
      </div>
      {selected && <article className="account-panel operations-review" key={selected.reference}>
        <h3>{labels[selected.signal]}</h3>
        <p className="form-caption">Account {selected.subject}</p>
        {selected.distinctReporters !== null && <div className="fraud-evidence">
          <strong>{selected.distinctReporters} distinct {selected.distinctReporters === 1 ? 'reporter' : 'reporters'}</strong>
          <p>Fraud-related reports for this account over the last 30 days. Multiple reports from one member count once.</p>
        </div>}
        {source === 'reports' && <div className="fraud-source-evidence">
          {evidence ? <><button className="outline-button" onClick={() => setEvidence(null)}>Hide report evidence</button>
            <p className="form-caption">Report status · {evidence.status}</p>
            <p className="operations-copy">{evidence.details || 'The member provided no written details.'}</p></>
            : <button className="outline-button" disabled={busy} onClick={() => void openEvidence(selected.reference)}>View report evidence</button>}
        </div>}
        {source === 'identity' && <p className="form-caption">The live verification flow flagged this document. The identity queue holds the original verification record.</p>}
        <form onSubmit={save}>
          <label>Update review<select name="status">{options.map(value => <option key={value} value={value}>{states[value]}</option>)}</select></label>
          <label>Internal review note<textarea name="note" required minLength={10} maxLength={1000}
            placeholder={source === 'network' ? 'Record the review outcome. Leave out IP addresses and locations.' : 'Summarize what you reviewed and why you chose this outcome.'}/></label>
          <button className="primary-button" disabled={busy}>Save fraud review</button>
        </form>
        {source !== 'network' && <button className="outline-button fraud-handoff" disabled={busy} onClick={() => source === 'reports' ? onOpenReport(selected.reference) : onOpenIdentity()}>
          {source === 'reports' ? 'Open Decisions & appeals' : 'Open Identity review'}<ArrowUpRight size={15}/>
        </button>}
        {selected.history.length > 0 && <div className="fraud-history">
          <h4>Review history</h4>
          {selected.history.map((entry, index) => <article key={index}>
            <strong>{states[entry.status]}</strong>
            <small>{entry.actor.slice(0, 12)} · {new Date(entry.createdAt).toLocaleString()}</small>
            <p>{entry.note}</p>
          </article>)}
        </div>}
      </article>}
    </div>
  </section>;
}
