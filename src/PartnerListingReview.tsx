import {useEffect, useRef, useState, type FormEvent} from 'react';
import {ClipboardCheck, RefreshCw} from 'lucide-react';
import {api} from './api';

export type ReviewListing = {
  id: string; name: string; city: string; country: string; category: string;
  description: string; amenities: string[]; status: string; version?: number;
  reviewFeedback?: string; businessName?: string;
};
const labels: Record<string, string> = {
  draft: 'Private draft', pending_review: 'Awaiting review', changes_requested: 'Changes requested',
  approved: 'Approved', published: 'Published',
};
const partnerActions: Record<string, {id: string; label: string}> = {
  draft: {id: 'submit', label: 'Submit for review'},
  pending_review: {id: 'withdraw', label: 'Withdraw from review'},
  changes_requested: {id: 'submit', label: 'Resubmit for review'},
  approved: {id: 'publish', label: 'Publish listing'},
  published: {id: 'unpublish', label: 'Unpublish listing'},
};
type Page = {items: ReviewListing[]; nextCursor: string | null};

export function PartnerListingReview({items, busy, onAction}: {
  items: ReviewListing[]; busy: boolean; onAction: (listing: ReviewListing, action: string) => void;
}) {
  return <section className="account-panel listing-review">
    <h3>Listing review</h3>
    <p className="form-caption">Submit a draft to an administrator. After approval you can publish it in Places and manage reservations from your inventory where partner booking is enabled.</p>
    {items.map(item => {
      const action = partnerActions[item.status];
      return <article key={item.id}>
        <div className="operations-row"><strong>{item.name}</strong><span className="status-pill">{labels[item.status] ?? item.status}</span></div>
        {item.reviewFeedback && <p className="form-caption">{item.reviewFeedback}</p>}
        {action && <button className="outline-button" type="button" disabled={busy} onClick={() => onAction(item, action.id)}>{action.label}</button>}
      </article>;
    })}
  </section>;
}

export function StaffListingReview({token}: {token: string}) {
  const [status, setStatus] = useState('pending_review');
  const [page, setPage] = useState<Page>({items: [], nextCursor: null});
  const [busy, setBusy] = useState(true);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const generation = useRef(0);
  const base = 'hospitality/staff/venues';
  async function load(more = false) {
    const request = ++generation.current;
    setBusy(true);
    setError('');
    const params = new URLSearchParams({status});
    if (more && page.nextCursor) params.set('before', page.nextCursor);
    try {
      const result = await api<Page>(base + '?' + params, token);
      if (request === generation.current) setPage(previous => ({
        ...result, items: more ? [...previous.items, ...result.items] : result.items,
      }));
    } catch (cause) {
      if (request === generation.current) setError(cause instanceof Error ? cause.message : 'Listing review is unavailable.');
    } finally {
      if (request === generation.current) setBusy(false);
    }
  }
  useEffect(() => {
    setPage({items: [], nextCursor: null});
    setNotice('');
    void load();
    return () => { generation.current++; };
  }, [token, status]);

  async function decide(event: FormEvent<HTMLFormElement>, item: ReviewListing) {
    event.preventDefault();
    const fields = new FormData(event.currentTarget);
    const request = ++generation.current;
    setBusy(true);
    setError('');
    setNotice('');
    try {
      await api(base + '/' + item.id, token, {method: 'PATCH', body: {
        version: item.version, action: fields.get('action'), feedback: fields.get('feedback'),
      }});
      if (request !== generation.current) return;
      setNotice('Listing decision recorded.');
      await load();
    } catch (cause) {
      if (request === generation.current) {
        setError(cause instanceof Error ? cause.message : 'Unable to save the decision.');
        setBusy(false);
      }
    }
  }
  return <section className="account-panel listing-review" aria-labelledby="listing-review-heading">
    <ClipboardCheck size={24} aria-hidden="true"/>
    <h3 id="listing-review-heading">Partner listing review</h3>
    <div className="listing-review-tools">
      <label>Listing status<select value={status} onChange={event => setStatus(event.target.value)} disabled={busy}>
        {Object.entries(labels).filter(([id]) => id !== 'draft').map(([id, label]) => <option key={id} value={id}>{label}</option>)}
      </select></label>
      <button className="outline-button" disabled={busy} onClick={() => void load()}><RefreshCw size={15}/>Refresh</button>
    </div>
    {error && <p role="alert" className="account-error">{error}</p>}
    {notice && <p role="status" className="account-notice">{notice}</p>}
    {!page.items.length && !error && <p role="status" className="form-caption">{busy ? 'Loading listings…' : 'No listings in this view.'}</p>}
    {page.items.map(item => <article key={item.id}>
      <div className="operations-row"><h4>{item.name}</h4><span className="status-pill">{labels[item.status]}</span></div>
      <p className="form-caption">{item.businessName} · {item.city}, {item.country} · {item.category}</p>
      <p>{item.description}</p>
      {item.amenities.length > 0 && <p className="form-caption">{item.amenities.join(' · ')}</p>}
      {item.reviewFeedback && <p className="form-caption">{item.reviewFeedback}</p>}
      {item.status !== 'changes_requested' && <form onSubmit={event => void decide(event, item)}>
        <label>Decision<select name="action">
          {item.status === 'pending_review' && <option value="approve">Approve listing</option>}
          <option value="request_changes">Request changes</option>
        </select></label>
        <label>Feedback to partner<textarea name="feedback" maxLength={1000} rows={3}/></label>
        <button className="primary-button" disabled={busy}>Record decision</button>
      </form>}
    </article>)}
    {page.nextCursor && <button className="outline-button" disabled={busy} onClick={() => void load(true)}>Load older listings</button>}
  </section>;
}
