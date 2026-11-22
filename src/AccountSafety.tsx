// solace-expressions-localized
// solace-localized
import { T } from './i18n';
import { lazy, Suspense, useEffect, useRef, useState, type FormEvent } from 'react';
import { Flag, ShieldCheck, RefreshCw, Lock, CheckCircle2 } from 'lucide-react';
import { api, ApiError, type Connection } from './api';
const DateSafety = lazy(() => import('./DateSafety').then(module => ({default: module.DateSafety})));
type Block = {
    subject: string;
    created_at: string;
};
type Report = {
    id: string;
    connection_id: string;
    reason: string;
    status: string;
    created_at: string;
};
export function AccountSafety({ token, connections, onChanged, onExpired, showDatePlans, coreRelease = false }: {
    token: string;
    connections: Connection[];
    onChanged: () => Promise<void>;
    onExpired: () => void;
    showDatePlans: boolean;
    coreRelease?: boolean;
}) {
    const [blocks, setBlocks] = useState<Block[]>([]), [reports, setReports] = useState<Report[]>([]), [busy, setBusy] = useState(false), [error, setError] = useState(''), [notice, setNotice] = useState(''), [selection, setSelection] = useState(''), [operation, setOperation] = useState('report');
    const alive = useRef(true);
    useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);
    function fail(e: unknown) {
        if (e instanceof ApiError && e.status === 401)
            onExpired();
        else
            setError(e instanceof Error ? e.message : 'Unable to update safety settings.');
    }
    async function load() {
        setBusy(true);
        setError('');
        try {
            const [b, r] = await Promise.all([api<Block[]>('relationships/blocks', token), api<Report[]>('relationships/reports', token)]);
            if (!alive.current)
                return;
            setBlocks(b);
            setReports(r);
        }
        catch (e) {
            if (alive.current)
                fail(e);
        }
        finally {
            if (alive.current)
                setBusy(false);
        }
    }
    useEffect(() => { void load(); }, [token]);
    async function submit(e: FormEvent<HTMLFormElement>) {
        e.preventDefault();
        const form = e.currentTarget, data = new FormData(form);
        setBusy(true);
        setError('');
        setNotice('');
        try {
            const result = await api<{
                id?: string;
            }>(`relationships/connections/${encodeURIComponent(selection)}/${operation}`, token, { method: 'POST', body: operation === 'report' ? { reason: data.get('reason'), details: data.get('details'), block: data.get('block') === 'on' } : {} });
            if (!alive.current)
                return;
            setNotice(operation === 'report' ? `Report stored. Reference ${result.id?.slice(0, 8)}. Human review is not connected in this pilot.` : operation === 'block' ? 'Member blocked. The connection is closed.' : 'Connection closed. It cannot be reopened.');
            setSelection('');
            form.reset();
            await onChanged();
            await load();
        }
        catch (e) {
            if (alive.current)
                fail(e);
        }
        finally {
            if (alive.current)
                setBusy(false);
        }
    }
    async function unblock(subject: string) {
        setBusy(true);
        setError('');
        try {
            await api(`relationships/blocks/${encodeURIComponent(subject)}`, token, { method: 'DELETE' });
            if (!alive.current)
                return;
            setNotice('Member unblocked. The old connection remains closed.');
            await load();
        }
        catch (e) {
            if (alive.current)
                fail(e);
        }
        finally {
            if (alive.current)
                setBusy(false);
        }
    }
    return <section id="account-safety" className="account-safety"><div className="section-heading"><div><p className="eyebrow"><T text="BOUNDARIES THAT STAY YOURS"/></p><h2><T text="Your safety space."/></h2></div><button className="outline-button" disabled={busy} onClick={load}><RefreshCw size={14}/><T text="Refresh safety"/></button></div>
 <div className="safety-intro"><span className="shield-orb"><ShieldCheck size={26}/></span><h3><T text="Choose who gets close."/></h3><p><T text="Block a member, end a connection, or record a concern. Blocking stops contact in both directions. Unblocking never restores an old connection."/></p><p className="form-caption"><T text={coreRelease ? 'Your report goes to the private review queue. You can check its status here.' : 'Reports are stored on this local server. This pilot has no staffed review queue, emergency response or automated moderation.'}/></p></div>
 {error && <div className="account-error" role="alert">{error}</div>}{notice && <div className="account-notice" role="status"><CheckCircle2 size={16}/>{notice}</div>}
 {showDatePlans && <Suspense fallback={<p role="status"><T text="Opening date safety…"/></p>}><DateSafety token={token}/></Suspense>}
 <div className="account-panel"><div className="safety-card-heading"><Flag size={20}/><h3><T text="Manage a connection"/></h3></div>{connections.length ? <form onSubmit={submit}><label><T text="Connection"/><select required value={selection} onChange={e => setSelection(e.target.value)}><option value=""><T text="Choose a connection"/></option>{connections.map(c => <option key={c.id} value={c.id}><T text="Connection "/>{c.id.slice(0, 8)} · {c.status}</option>)}</select></label><label><T text="Action"/><select value={operation} onChange={e => setOperation(e.target.value)}><option value="report"><T text="Record a report"/></option><option value="block"><T text="Block member and close connection"/></option><option value="close"><T text="End connection"/></option></select></label>{operation === 'report' && <><label><T text="Reason"/><select name="reason" required><option value="harassment"><T text="Harassment or disrespect"/></option><option value="impersonation"><T text="Suspected impersonation"/></option><option value="romance-scam">Suspected romance scam</option><option value="financial-solicitation"><T text="Financial solicitation"/></option><option value="inappropriate-content"><T text="Inappropriate content"/></option><option value="other"><T text="Other concern"/></option></select></label><label><T text="Details (optional)"/><textarea name="details" maxLength={2000} placeholder="Describe the concern. Avoid including identity documents or financial details."/></label><label className="safety-checkbox"><input type="checkbox" name="block" defaultChecked/><T text="Also block this member and close the connection"/></label></>}{operation !== 'report' && <p className="form-caption"><T text="This closes the connection permanently. You can remove your block later, but the connection stays closed."/></p>}<button className="primary-button" disabled={busy || !selection}><T text={busy ? 'Saving…' : operation === 'report' ? 'Store report' : operation === 'block' ? 'Confirm block' : 'Confirm end connection'}/><ShieldCheck size={15}/></button></form> : <div className="safety-empty"><Lock size={22}/><p><T text="No account connections yet. These controls become available when you have a connection."/></p></div>}</div>
 <div className="account-columns safety-history"><div className="account-panel"><h3><T text="Members you blocked "/><span className="status-pill">{blocks.length}</span></h3>{!blocks.length && <p className="form-caption"><T text="You haven’t blocked any account members."/></p>}{blocks.map(b => <div className="safety-history-row" key={b.subject}><div><strong><T text="Member "/>{b.subject.slice(0, 8)}</strong><small>{new Date(b.created_at).toLocaleDateString()}</small></div><button className="outline-button" disabled={busy} onClick={() => unblock(b.subject)}><T text="Unblock"/></button></div>)}</div><div className="account-panel"><h3><T text="Your reports "/><span className="status-pill">{reports.length}</span></h3>{!reports.length && <p className="form-caption"><T text="No reports recorded for this account."/></p>}{reports.map(r => <div className="safety-history-row" key={r.id}><div><strong>{r.reason.replaceAll('-', ' ')}</strong><small><T text="Reference "/>{r.id.slice(0, 8)} · {new Date(r.created_at).toLocaleDateString()}</small></div><span className="status-pill">{r.status.replaceAll('_', ' ')}</span></div>)}</div></div>
 </section>;
}
