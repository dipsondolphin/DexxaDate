import {DomainError} from './domain.mjs';
import {json} from './runtime.mjs';

const fraudReasons = "'financial-solicitation','impersonation','romance-scam'";
const statuses = ['new', 'reviewing', 'escalated', 'closed'];
const pageSize = 30;

const sources = {
  reports: {
    index: `
      CREATE INDEX IF NOT EXISTS reports_fraud_source ON reports(reason);
      CREATE INDEX IF NOT EXISTS reports_fraud_subject ON reports(subject, created_at);
    `,
    select: `SELECT r.rowid AS cursor,r.id AS reference,r.subject,r.reporter,r.reason AS signal,
      r.created_at AS observed_at,r.version AS source_version
      FROM reports r WHERE r.reason IN (${fraudReasons}) AND r.status<>'dismissed'
        AND substr(r.subject,1,7)<>'erased-'`,
    history: `SELECT actor, role, event, note, created_at FROM operations_audit
      WHERE reference=? AND event GLOB 'fraud.review.*' ORDER BY id DESC LIMIT 20`,
  },
  identity: {
    index: `CREATE INDEX IF NOT EXISTS identity_duplicate_fraud ON identity_attempts(reason_code)
      WHERE mode='live' AND status='rejected' AND redaction_state='none'`,
    select: `SELECT a.rowid AS cursor,a.id AS reference,a.account AS subject,NULL AS reporter,
      'duplicate-document' AS signal,a.updated_at AS observed_at,a.version AS source_version
      FROM identity_attempts a JOIN accounts u ON u.id=a.account
      WHERE a.mode='live' AND a.status='rejected' AND a.redaction_state='none'
        AND a.reason_code='duplicate_document' AND u.deletion_requested_at IS NULL`,
    history: `SELECT actor, event, note, created_at FROM identity_audit
      WHERE attempt_id=? AND event GLOB 'fraud.review.*' ORDER BY id DESC LIMIT 20`,
  },
  network: {
    index: '',
    select: `SELECT s.rowid AS cursor,s.id AS reference,s.account AS subject,NULL AS reporter,
      s.signal,s.observed_at,s.source_version
      FROM network_risk_signals s JOIN location_privacy p ON p.account=s.account
      JOIN accounts a ON a.id=s.account
      WHERE p.version=s.source_version AND p.expires_at>unixepoch('subsec')*1000
        AND a.deletion_requested_at IS NULL`,
    history: `SELECT actor, event, note, created_at FROM network_risk_audit
      WHERE reference=? AND event GLOB 'fraud.review.*' ORDER BY id DESC LIMIT 20`,
  },
};

function view(row) {
  return {
    reference: row.reference,
    subject: row.subject,
    signal: row.signal,
    observedAt: row.observed_at,
    status: row.review_status ?? 'new',
    version: row.review_version ?? 0,
    sourceVersion: row.source_version,
    updatedAt: row.review_updated_at ?? null,
  };
}

export function fraudReview(db, {source, transaction, authorize, audit}) {
  const config = sources[source];
  db.exec(`
    CREATE TABLE IF NOT EXISTS fraud_reviews(
      reference TEXT PRIMARY KEY, subject TEXT NOT NULL, status TEXT NOT NULL,
      version INTEGER NOT NULL, updated_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS fraud_reviews_subject ON fraud_reviews(subject);
    ${config.index}
  `);

  const select = `SELECT s.*,f.status AS review_status,f.version AS review_version,f.updated_at AS review_updated_at
    FROM (${config.select}) s LEFT JOIN fraud_reviews f ON f.reference=s.reference AND f.subject=s.subject`;
  const independent = ' AND s.subject<>? AND (s.reporter IS NULL OR s.reporter<>?)';
  const byReference = db.prepare(select + ' WHERE s.reference=?' + independent);
  const history = db.prepare(config.history);
  const reportEvidence = source === 'reports'
    ? db.prepare('SELECT details,status FROM reports WHERE id=?')
    : null;
  const uniqueReporters = source === 'reports' ? db.prepare(`
    SELECT count(DISTINCT reporter) AS count FROM reports
    WHERE subject=? AND created_at>=? AND reason IN (${fraudReasons}) AND status<>'dismissed'
  `) : null;

  function find(reference, actor) {
    const row = byReference.get(reference, actor.sub, actor.sub);
    if (!row) throw new DomainError(404, 'Fraud signal unavailable');
    return row;
  }

  function list(url, actor) {
    const before = url.searchParams.get('before');
    const status = url.searchParams.get('status') ?? 'all';
    if (before !== null && !/^[1-9]\d{0,14}$/.test(before) || !['all', ...statuses].includes(status)) {
      throw new DomainError(400, 'Choose a valid queue filter');
    }
    const filtered = status === 'all' ? '' : " AND COALESCE(f.status,'new')=?";
    const rows = db.prepare(select + ' WHERE s.cursor<?' + independent + filtered + ' ORDER BY s.cursor DESC LIMIT ?')
      .all(Number(before ?? Number.MAX_SAFE_INTEGER), actor.sub, actor.sub, ...(filtered ? [status] : []), pageSize + 1);
    return {
      items: rows.slice(0, pageSize).map(view),
      nextCursor: rows.length > pageSize ? String(rows[pageSize - 1].cursor) : null,
    };
  }

  return async function route(req, url, actor, base) {
    const suffix = url.pathname.slice(base.length);
    const match = suffix.match(/^\/([a-zA-Z0-9-]{1,128})(\/evidence)?$/);
    if (suffix && !match) throw new DomainError(404, 'Fraud signal unavailable');
    const reference = match?.[1];
    const body = req.method === 'PATCH' ? await json(req) : null;
    const role = await authorize(req, actor);
    if (match?.[2]) {
      if (!reportEvidence || req.method !== 'GET') throw new DomainError(404, 'Report evidence unavailable');
      const row = find(reference, actor);
      audit(actor, role, 'fraud.evidence_viewed', row, '');
      return reportEvidence.get(reference);
    }
    if (req.method === 'GET' && !reference) {
      const page = list(url, actor);
      audit(actor, role, 'fraud.queue_viewed', null, '');
      return page;
    }
    if (!reference) throw new DomainError(405, 'Method not allowed');
    if (req.method === 'GET') {
      const row = find(reference, actor);
      const cutoff = new Date(Date.now() - 30 * 86400000).toISOString();
      audit(actor, role, 'fraud.signal_viewed', row, '');
      return {
        ...view(row),
        distinctReporters: uniqueReporters?.get(row.subject, cutoff).count ?? null,
        history: history.all(reference).map(event => ({
          actor: event.actor,
          status: event.event.slice('fraud.review.'.length),
          note: event.note,
          createdAt: event.created_at,
        })),
      };
    }
    if (req.method !== 'PATCH') throw new DomainError(405, 'Method not allowed');
    if (!statuses.slice(1).includes(body.status) || !Number.isSafeInteger(body.version) || body.version < 0
      || !Number.isSafeInteger(body.sourceVersion) || body.sourceVersion < 0
      || typeof body.note !== 'string' || body.note.trim().length < 10 || body.note.length > 1000) {
      throw new DomainError(400, 'Provide a review status, current versions and a note of 10 to 1,000 characters');
    }
    return transaction(() => {
      const row = find(reference, actor);
      const current = view(row);
      if (current.version !== body.version || current.sourceVersion !== body.sourceVersion) {
        throw new DomainError(409, 'This signal changed. Reopen it before saving');
      }
      if (current.status === body.status) throw new DomainError(409, 'Choose a different review status');
      if (current.status === 'closed' && body.status !== 'reviewing') {
        throw new DomainError(409, 'Reopen the review before escalating it');
      }
      db.prepare(`INSERT INTO fraud_reviews VALUES(?,?,?,?,?)
        ON CONFLICT(reference) DO UPDATE SET status=excluded.status,version=excluded.version,updated_at=excluded.updated_at`)
        .run(reference, row.subject, body.status, current.version + 1, new Date().toISOString());
      audit(actor, role, 'fraud.review.' + body.status, row, body.note.trim());
      return view(find(reference, actor));
    });
  };
}
