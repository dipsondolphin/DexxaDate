import {useEffect, useRef, useState, type FormEvent} from 'react';
import {MessageSquare, RefreshCw} from 'lucide-react';
import {api, ApiError} from './api';

type Message = {id: number; side: 'member' | 'staff'; body: string; created_at: string};
export type SupportTicket = {id: string; subject: string; body: string; status: string; version: number; created_at: string; updated_at: string};
type Thread = {ticket: SupportTicket; items: Message[]; nextCursor: string | null};

export function SupportThread({token, ticketId, staff, onChanged}: {
  token: string;
  ticketId: string;
  staff: boolean;
  onChanged: (ticket: SupportTicket) => void;
}) {
  const endpoint = `relationships/${staff ? 'staff' : 'support'}/tickets/${ticketId}/messages`;
  const [thread, setThread] = useState<Thread | null>(null);
  const [body, setBody] = useState('');
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(true);
  const generation = useRef(0);
  const pending = useRef<{body: string; id: string} | null>(null);

  useEffect(() => {
    void load();
    return () => { generation.current++; };
  }, [endpoint, token]);

  async function load(before?: string) {
    const request = ++generation.current;
    setBusy(true);
    setError('');
    setNotice('');
    try {
      const result = await api<Thread>(endpoint + (before ? `?before=${before}` : ''), token);
      if (request !== generation.current) return;
      setThread(current => ({...result, items: before && current ? [...result.items, ...current.items] : result.items}));
      onChanged(result.ticket);
    } catch (reason) {
      if (request !== generation.current) return;
      if (reason instanceof ApiError && [401, 403, 404].includes(reason.status)) setThread(null);
      setError(reason instanceof Error ? reason.message : 'Unable to load the conversation.');
    } finally {
      if (request === generation.current) setBusy(false);
    }
  }

  async function send(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const text = body.trim();
    if (!thread || !text || busy) return;
    const request = ++generation.current;
    setBusy(true);
    setError('');
    setNotice('');
    try {
      if (pending.current?.body !== text) pending.current = {body: text, id: crypto.randomUUID()};
      const result = await api<{ticket: SupportTicket; message: Message}>(endpoint, token, {
        method: 'POST',
        body: {body: text, version: thread.ticket.version, requestId: pending.current.id},
      });
      if (request !== generation.current) return;
      setThread(current => current && {
        ...current, ticket: result.ticket,
        items: current.items.some(item => item.id === result.message.id) ? current.items : [...current.items, result.message],
      });
      onChanged(result.ticket);
      pending.current = null;
      setBody('');
      setNotice('Reply sent.');
    } catch (reason) {
      if (request !== generation.current) return;
      if (reason instanceof ApiError && [401, 403, 404].includes(reason.status)) setThread(null);
      setError(reason instanceof Error ? reason.message : 'Unable to send the reply.');
    } finally {
      if (request === generation.current) setBusy(false);
    }
  }

  return <section className="support-thread" aria-label="Support conversation">
    <div className="operations-row support-thread-header">
      <h3><MessageSquare size={18} aria-hidden="true"/> Conversation</h3>
      <button type="button" className="outline-button" disabled={busy} onClick={() => void load()}>
        <RefreshCw size={14} aria-hidden="true"/> Refresh conversation
      </button>
    </div>
    {error && <p className="account-error" role="alert">{error}</p>}
    {notice && <p className="account-notice" role="status">{notice}</p>}
    {!thread && busy && <p className="form-caption" role="status">Loading conversation…</p>}
    {thread && <>
      <div className="support-thread-subject">
        <h4>{thread.ticket.subject}</h4>
        <span className="status-pill">{thread.ticket.status.replaceAll('_', ' ')}</span>
      </div>
      <article className="support-thread-message">
        <strong>{staff ? 'Member' : 'You'} · Original request</strong>
        <time dateTime={thread.ticket.created_at}>{new Date(thread.ticket.created_at).toLocaleString()}</time>
        <p className="operations-copy">{thread.ticket.body}</p>
      </article>
      {thread.nextCursor && <button type="button" className="outline-button" disabled={busy}
        onClick={() => void load(thread.nextCursor ?? undefined)}>Load older replies</button>}
      {thread.items.map(item => <article className={'support-thread-message support-thread-' + item.side} key={item.id}>
        <strong>{item.side === 'staff' ? 'Support' : staff ? 'Member' : 'You'}</strong>
        <time dateTime={item.created_at}>{new Date(item.created_at).toLocaleString()}</time>
        <p className="operations-copy">{item.body}</p>
      </article>)}
      {thread.ticket.status === 'resolved'
        ? <p className="form-caption">This request is resolved. {staff ? 'Reopen it in the status form to send another reply.' : 'Open a new request if you still need help.'}</p>
        : <form onSubmit={send}>
          <label>{staff ? 'Reply visible to the member' : 'Write a private follow-up'}
            <textarea value={body} onChange={event => setBody(event.target.value)} maxLength={2000} rows={3} required disabled={busy}/>
          </label>
          <button type="submit" className="primary-button" disabled={busy || !body.trim()}>Send reply</button>
        </form>}
    </>}
  </section>;
}
