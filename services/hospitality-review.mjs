import {DomainError, validateText} from './domain.mjs';
import {checkAccountSession, json} from './runtime.mjs';

const staffRoles = ['global_admin', 'admin'];
const reviewStatuses = ['pending_review', 'changes_requested', 'approved', 'published'];
const pageSize = 30;

export function listingReview(db, {transaction, owned, venue}) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS venue_review_state(
      venue_id TEXT PRIMARY KEY, owner TEXT NOT NULL, version INTEGER NOT NULL,
      approved INTEGER NOT NULL, feedback TEXT NOT NULL, submitted_at TEXT
    );
    CREATE INDEX IF NOT EXISTS venue_review_owner ON venue_review_state(owner);
    CREATE TABLE IF NOT EXISTS venue_review_audit(
      id INTEGER PRIMARY KEY, venue_id TEXT NOT NULL, owner TEXT NOT NULL, actor TEXT NOT NULL,
      action TEXT NOT NULL, version INTEGER NOT NULL, created_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS venue_review_audit_owner ON venue_review_audit(owner);
    CREATE INDEX IF NOT EXISTS venue_review_audit_venue ON venue_review_audit(venue_id, id);
  `);
  const state = db.prepare('SELECT version,approved,feedback,submitted_at FROM venue_review_state WHERE venue_id=? AND owner=?');
  const replace = db.prepare(`INSERT INTO venue_review_state(venue_id,owner,version,approved,feedback,submitted_at) VALUES(?,?,?,?,?,?)
    ON CONFLICT(venue_id) DO UPDATE SET version=excluded.version,approved=excluded.approved,
    feedback=excluded.feedback,submitted_at=excluded.submitted_at`);
  const setStatus = db.prepare('UPDATE venues SET status=? WHERE id=?');
  const audit = db.prepare('INSERT INTO venue_review_audit(venue_id,owner,actor,action,version,created_at) VALUES(?,?,?,?,?,?)');
  const fresh = {version: 0, approved: 0, feedback: '', submitted_at: null};

  function context(row) {
    return state.get(row.id, row.owner) || fresh;
  }

  function view(row) {
    const review = context(row);
    const result = venue(row);
    if (result.status === 'published' && !result.demo && !review.approved) result.status = 'draft';
    return {...result, version: review.version, reviewFeedback: review.feedback, submittedAt: review.submitted_at};
  }

  function current(row, version) {
    if (row.demo || row.status === 'removed') throw new DomainError(404, 'Listing unavailable');
    const previous = context(row);
    if (!Number.isSafeInteger(version) || version < 0) throw new DomainError(400, 'Current listing version required');
    if (version !== previous.version) throw new DomainError(409, 'The listing changed. Refresh it before continuing.');
    return previous;
  }

  function change(row, previous, actor, action, status, changes) {
    const next = {...previous, ...changes, version: previous.version + 1};
    setStatus.run(status, row.id);
    replace.run(row.id, row.owner, next.version, next.approved, next.feedback, next.submitted_at);
    audit.run(row.id, row.owner, actor.sub, action, next.version, new Date().toISOString());
    return view({...row, status});
  }

  function updateDraft(row, version, actor, update) {
    // Pre-review drafts from older clients still support edits before a review state exists.
    const legacy = version === undefined && row.status === 'draft' && context(row).version === 0;
    const previous = current(row, legacy ? 0 : version);
    update();
    return change(owned(row.id, actor.sub), previous, actor, 'edited', 'draft', {approved: 0, submitted_at: null});
  }

  async function partnerRoute(req, account, id) {
    if (req.method !== 'POST') throw new DomainError(405, 'Method not allowed');
    const body = await json(req);
    await checkAccountSession(req);
    return transaction(() => {
      const row = owned(id, account.sub);
      const previous = current(row, body.version);
      const status = view(row).status;
      if (body.action === 'submit' && ['draft', 'changes_requested'].includes(status)) {
        return change(row, previous, account, 'submitted', 'pending_review', {
          approved: 0, submitted_at: new Date().toISOString(),
        });
      }
      if (body.action === 'withdraw' && status === 'pending_review') {
        return change(row, previous, account, 'withdrawn', 'draft', {submitted_at: null});
      }
      if (body.action === 'publish' && status === 'approved' && previous.approved) {
        return change(row, previous, account, 'published', 'published', {});
      }
      if (body.action === 'unpublish' && status === 'published' && previous.approved) {
        return change(row, previous, account, 'unpublished', 'approved', {});
      }
      throw new DomainError(409, 'This action is unavailable for the current listing status.');
    });
  }

  async function authorize(req, account) {
    if (account.scope || !account.mfaEnabled || account.mfaMethod !== 'totp') {
      throw new DomainError(403, 'An authenticator-confirmed staff session is required.');
    }
    const origin = process.env.RELATIONSHIP_URL || 'http://127.0.0.1:4102';
    try {
      const response = await fetch(origin + '/staff/me', {
        headers: {Authorization: req.headers.authorization}, signal: AbortSignal.timeout(1200),
      });
      if (response.status === 401 || response.status === 403) throw new DomainError(403, 'Staff review access required.');
      if (!response.ok) throw new Error();
      const staff = await response.json();
      if (staff.account !== account.sub || !staffRoles.includes(staff.role)) {
        throw new DomainError(403, 'Venue review requires an Admin or Global Admin.');
      }
    } catch (error) {
      throw error.status ? error : new DomainError(503, 'Staff authority is unavailable.');
    }
  }

  function staffListing(row) {
    return {...view(row), businessName: row.business_name};
  }

  async function staffRoute(req, url, account, id) {
    const body = req.method === 'PATCH' && id ? await json(req) : null;
    await authorize(req, account);
    if (!id && req.method === 'GET') {
      const before = url.searchParams.get('before');
      const status = url.searchParams.get('status') || 'pending_review';
      if (!reviewStatuses.includes(status) || before !== null && !/^[1-9]\d{0,14}$/.test(before)) {
        throw new DomainError(400, 'Choose a valid review filter.');
      }
      const rows = db.prepare(`SELECT v.*,v.rowid AS cursor,p.business_name FROM venues v
        JOIN partner_applications p ON p.account=v.owner JOIN venue_review_state s ON s.venue_id=v.id AND s.owner=v.owner
        WHERE v.status=? AND v.demo=0 AND v.owner<>? AND v.rowid<?
        ORDER BY v.rowid DESC LIMIT ?`).all(status, account.sub, Number(before ?? Number.MAX_SAFE_INTEGER), pageSize + 1);
      return {items: rows.slice(0, pageSize).map(staffListing), nextCursor: rows.length > pageSize ? String(rows[pageSize - 1].cursor) : null};
    }
    if (!body) throw new DomainError(405, 'Method not allowed');
    if (!['approve', 'request_changes'].includes(body.action)) throw new DomainError(400, 'Choose a review action.');
    const feedback = body.action === 'request_changes'
      ? validateText(body.feedback, 1000)
      : body.feedback === '' || body.feedback === undefined ? '' : validateText(body.feedback, 1000);
    return transaction(() => {
      const row = db.prepare('SELECT v.*,p.business_name FROM venues v JOIN partner_applications p ON p.account=v.owner WHERE v.id=? AND v.owner<>?')
        .get(id, account.sub);
      if (!row || !reviewStatuses.includes(row.status)) throw new DomainError(404, 'Listing unavailable for review.');
      const previous = current(row, body.version);
      if (body.action === 'approve' && row.status !== 'pending_review') throw new DomainError(409, 'Only a submitted listing can be approved.');
      if (body.action === 'request_changes' && row.status === 'changes_requested') throw new DomainError(409, 'The partner already received a change request.');
      const approved = body.action === 'approve' ? 1 : 0;
      const result = change(row, previous, account, body.action, approved ? 'approved' : 'changes_requested', {approved, feedback});
      return {...result, businessName: row.business_name};
    });
  }

  return {view, updateDraft, partnerRoute, staffRoute};
}
