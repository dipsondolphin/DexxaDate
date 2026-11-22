import {createHash, randomBytes, randomUUID} from 'node:crypto';
import {availableAccounts} from './account-availability.mjs';
import {DomainError} from './domain.mjs';
import {checkAccountSession, json} from './runtime.mjs';
import {
  dateSafetyNotice, day, expireDateSafety, initDateSafety,
  openDateDetails, removeDateContact, sealDateDetails,
} from './date-safety-store.mjs';

const minute = 60000;
const hour = 60 * minute;
const uuid = '[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}';
const idPattern = new RegExp('^' + uuid + '$');
const planAction = new RegExp('^/date-safety/plans/(' + uuid + ')/(check-in|stop-sharing|cancel)$');
const contactPath = new RegExp('^/date-safety/contacts/(' + uuid + ')$');
const hashCode = code => createHash('sha256').update(code).digest('hex');

function text(value, max, required = true) {
  if (typeof value !== 'string' || value.length > max || (required && !value.trim())) {
    throw new DomainError(400, 'Enter valid plan and contact details');
  }
  return value.trim();
}

function requireConsent(body) {
  if (body.consent !== true || body.noticeVersion !== dateSafetyNotice) {
    throw new DomainError(400, 'Confirm the current date safety notice');
  }
}

function readPlan(row, now, incoming = false) {
  const expired = row.expires_at <= now && row.payload !== null;
  const details = !expired && row.payload !== null
    ? openDateDetails(row.id, row.owner, 'plan', row.payload)
    : null;
  return {
    id: row.id,
    contactId: expired ? null : row.contact_id,
    status: expired ? 'expired' : row.status === 'waiting' && row.due_at <= now ? 'missed' : row.status,
    startsAt: details ? row.starts_at : null,
    dueAt: details ? row.due_at : null,
    expiresAt: row.expires_at,
    endedAt: expired ? row.expires_at : row.ended_at,
    details: incoming && details ? {
      title: details.title,
      venue: details.shareVenue ? details.venue : '',
    } : details,
  };
}

export function dateSafety(db, {transaction, blocked, clock = Date.now}) {
  initDateSafety(db);
  const plan = db.prepare('SELECT * FROM date_safety_plans WHERE id=?');
  const contact = db.prepare('SELECT * FROM trusted_date_contacts WHERE id=?');
  const codeRow = db.prepare('SELECT * FROM trusted_contact_codes WHERE digest=? AND consumed=0 AND expires_at>? AND consent_version=?');
  const notice = db.prepare(`INSERT OR IGNORE INTO notifications
    (account,event_key,kind,reference,title,body,created_at) VALUES(?,?,'date_safety',?,?,?,?)`);
  let sweeping = false;

  function notify(account, id, event, title, body, now) {
    notice.run(account, 'date.' + event + '.' + id, id, title, body, new Date(now).toISOString());
  }

  async function snapshot(req, account) {
    const listContacts = db.prepare('SELECT * FROM trusted_date_contacts WHERE owner=? OR recipient=? ORDER BY created_at DESC');
    const original = listContacts.all(account, account);
    const peers = original.map(c => c.owner === account ? c.recipient : c.owner);
    const available = await availableAccounts(peers);
    await checkAccountSession(req);
    const now = clock();
    const current = listContacts.all(account, account);
    const outgoing = current.filter(c => c.owner === account).map(c => ({
      id: c.id,
      label: openDateDetails(c.id, account, 'label', c.label),
      available: available.has(c.recipient) && !blocked(account, c.recipient),
    }));
    const incoming = current.filter(c => c.recipient === account);
    const sharedPlans = [];
    for (const c of incoming) {
      if (!available.has(c.owner) || blocked(c.owner, account)) continue;
      const rows = db.prepare(`SELECT * FROM date_safety_plans WHERE contact_id=? AND owner=?
        AND expires_at>? AND status IN ('waiting','missed') ORDER BY due_at`).all(c.id, c.owner, now);
      sharedPlans.push(...rows.map(row => readPlan(row, now, true)));
    }
    const own = db.prepare(`SELECT * FROM date_safety_plans WHERE owner=?
      ORDER BY (status IN ('waiting','missed') AND expires_at>?) DESC, created_at DESC LIMIT 30`).all(account, now);
    const pendingCode = db.prepare('SELECT expires_at FROM trusted_contact_codes WHERE account=? AND consumed=0 AND expires_at>?').get(account, now);
    return {
      noticeVersion: dateSafetyNotice,
      codeExpiresAt: pendingCode?.expires_at ?? null,
      contacts: outgoing,
      supporting: incoming.map(c => ({id: c.id})),
      plans: own.map(row => readPlan(row, now)),
      sharedPlans,
    };
  }

  function createCode(account, body) {
    requireConsent(body);
    return transaction(() => {
      const now = clock();
      const attempts = db.prepare('SELECT count(*) AS n FROM trusted_contact_codes WHERE account=? AND created_at>?');
      if (attempts.get(account, now - hour).n >= 6) throw new DomainError(429, 'Try generating another code later');
      const code = randomBytes(24).toString('base64url');
      const expiresAt = now + 20 * minute;
      db.prepare('UPDATE trusted_contact_codes SET consumed=1 WHERE account=? AND consumed=0').run(account);
      db.prepare('INSERT INTO trusted_contact_codes(digest,account,created_at,expires_at,consent_version) VALUES(?,?,?,?,?)')
        .run(hashCode(code), account, now, expiresAt, dateSafetyNotice);
      return {code, expiresAt};
    });
  }

  async function connect(req, account, body) {
    requireConsent(body);
    const code = text(body.code, 64);
    const label = text(body.label, 48);
    const invalid = () => new DomainError(404, 'This trusted-contact code is unavailable');
    if (!/^[A-Za-z0-9_-]{32}$/.test(code)) throw invalid();
    const digest = hashCode(code);
    const offered = codeRow.get(digest, clock(), dateSafetyNotice);
    if (!offered || offered.account === account || blocked(account, offered.account)) throw invalid();
    if (!(await availableAccounts([offered.account])).has(offered.account)) throw invalid();
    await checkAccountSession(req);
    return transaction(() => {
      const now = clock();
      const current = codeRow.get(digest, now, dateSafetyNotice);
      if (!current || blocked(account, current.account)) throw invalid();
      const prior = db.prepare('SELECT id FROM trusted_date_contacts WHERE owner=? AND recipient=?').get(account, current.account);
      if (prior) {
        db.prepare('UPDATE trusted_contact_codes SET consumed=1 WHERE digest=?').run(digest);
        return {id: prior.id};
      }
      const owners = db.prepare('SELECT count(*) AS n FROM trusted_date_contacts WHERE owner=?').get(account).n;
      const recipients = db.prepare('SELECT count(*) AS n FROM trusted_date_contacts WHERE recipient=?').get(current.account).n;
      if (owners >= 5 || recipients >= 5) throw new DomainError(409, 'A trusted-contact limit was reached');
      const id = randomUUID();
      db.prepare('INSERT INTO trusted_date_contacts VALUES(?,?,?,?,?,?)')
        .run(id, account, current.account, sealDateDetails(id, account, 'label', label), dateSafetyNotice, now);
      db.prepare('UPDATE trusted_contact_codes SET consumed=1 WHERE digest=?').run(digest);
      notify(current.account, id, 'linked', 'Trusted contact connected', 'Open Safety to see your trusted contact settings.', now);
      return {id};
    });
  }

  async function createPlan(req, owner, body) {
    requireConsent(body);
    if (typeof body.id !== 'string' || !idPattern.test(body.id)) throw new DomainError(400, 'A date plan reference is required');
    const contactId = body.contactId ?? null;
    if (contactId !== null && (typeof contactId !== 'string' || !idPattern.test(contactId))) {
      throw new DomainError(400, 'Choose a trusted contact');
    }
    const existing = plan.get(body.id);
    if (existing) {
      await checkAccountSession(req);
      const current = plan.get(body.id);
      if (!current || current.owner !== owner) throw new DomainError(409, 'That plan reference is unavailable');
      return readPlan(current, clock());
    }
    const details = {
      title: text(body.title, 80),
      venue: text(body.venue ?? '', 140, false),
      shareVenue: contactId !== null && body.shareVenue === true,
    };
    if (details.shareVenue && !details.venue) throw new DomainError(400, 'Enter the venue you want to share');
    const startsAt = body.startsAt;
    const dueAt = body.dueAt;
    const validSchedule = now => Number.isSafeInteger(startsAt) && Number.isSafeInteger(dueAt)
      && startsAt >= now + minute && startsAt <= now + 7 * day
      && dueAt >= startsAt + 5 * minute && dueAt <= startsAt + 12 * hour;
    if (!validSchedule(clock())) throw new DomainError(400, 'Choose a start within 7 days and a check-in 5 minutes to 12 hours later');
    let recipient = null;
    if (contactId) {
      const selected = contact.get(contactId);
      if (!selected || selected.owner !== owner || blocked(owner, selected.recipient)) throw new DomainError(404, 'Trusted contact unavailable');
      recipient = selected.recipient;
      if (!(await availableAccounts([recipient])).has(recipient)) throw new DomainError(404, 'Trusted contact unavailable');
    }
    await checkAccountSession(req);
    return transaction(() => {
      const now = clock();
      const prior = plan.get(body.id);
      if (prior) {
        if (prior.owner !== owner) throw new DomainError(409, 'That plan reference is unavailable');
        return readPlan(prior, now);
      }
      if (!validSchedule(now)) throw new DomainError(400, 'The start time is too close. Choose a later time');
      if (contactId) {
        const selected = contact.get(contactId);
        if (!selected || selected.owner !== owner || selected.recipient !== recipient || blocked(owner, recipient)) {
          throw new DomainError(404, 'Trusted contact unavailable');
        }
      }
      const recent = db.prepare('SELECT count(*) AS n FROM date_safety_plans WHERE owner=? AND created_at>?').get(owner, now - day).n;
      const active = db.prepare("SELECT count(*) AS n FROM date_safety_plans WHERE owner=? AND status IN ('waiting','missed') AND expires_at>?");
      if (recent >= 10 || active.get(owner, now).n >= 3) throw new DomainError(429, 'You can keep up to three active date plans and make ten per day');
      db.prepare(`INSERT INTO date_safety_plans
        (id,owner,contact_id,payload,starts_at,due_at,expires_at,created_at,consent_version) VALUES(?,?,?,?,?,?,?,?,?)`)
        .run(body.id, owner, contactId, sealDateDetails(body.id, owner, 'plan', details), startsAt, dueAt, dueAt + day, now, dateSafetyNotice);
      if (recipient) notify(recipient, body.id, 'shared', 'A date plan was shared with you', 'Open Safety to see the shared plan and check-in time.', now);
      return readPlan(plan.get(body.id), now);
    });
  }

  function changePlan(id, owner, action) {
    return transaction(() => {
      const row = plan.get(id);
      if (!row || row.owner !== owner) throw new DomainError(404, 'Date plan unavailable');
      const now = clock();
      if (!row.payload || row.expires_at <= now) return readPlan(row, now);
      const selected = row.contact_id && contact.get(row.contact_id);
      if (action === 'stop-sharing') {
        if (selected) db.prepare("DELETE FROM notifications WHERE kind='date_safety' AND reference=? AND account=?")
          .run(id, selected.recipient);
        db.prepare('UPDATE date_safety_plans SET contact_id=NULL WHERE id=?').run(id);
      } else {
        if (action === 'check-in' && now < row.starts_at) throw new DomainError(409, 'Check in after your planned start time');
        const status = action === 'check-in' ? 'checked_in' : 'cancelled';
        db.prepare(`UPDATE date_safety_plans SET status=?, ended_at=?, contact_id=NULL,
          payload=NULL, starts_at=NULL, due_at=NULL WHERE id=?`).run(status, now, id);
        db.prepare("DELETE FROM notifications WHERE kind='date_safety' AND reference=?").run(id);
        if (status === 'checked_in' && selected && !blocked(owner, selected.recipient)) {
          notify(selected.recipient, id, 'checked-in', 'A date check-in was recorded', 'The member recorded their check-in in Safety.', now);
        }
      }
      return readPlan(plan.get(id), now);
    });
  }

  async function sweep() {
    if (sweeping) return {processed: 0};
    sweeping = true;
    try {
      transaction(() => expireDateSafety(db, clock()));
      const due = db.prepare(`SELECT p.id,p.owner,c.recipient FROM date_safety_plans p
        LEFT JOIN trusted_date_contacts c ON p.contact_id=c.id AND c.owner=p.owner
        WHERE p.status='waiting' AND p.due_at<=? AND p.expires_at>? ORDER BY p.due_at LIMIT 20`);
      const candidates = due.all(clock(), clock());
      const accounts = candidates.flatMap(row => row.recipient ? [row.owner, row.recipient] : [row.owner]);
      const available = await availableAccounts(accounts);
      return transaction(() => {
        const now = clock();
        let processed = 0;
        for (const candidate of candidates) {
          const row = plan.get(candidate.id);
          if (!row || row.status !== 'waiting' || row.due_at > now || row.expires_at <= now) continue;
          db.prepare("UPDATE date_safety_plans SET status='missed' WHERE id=?").run(row.id);
          processed++;
          if (!available.has(row.owner)) continue;
          notify(row.owner, row.id, 'missed', 'Your date check-in is overdue', 'Open Safety to record or close your check-in.', now);
          const selected = row.contact_id && contact.get(row.contact_id);
          if (selected && available.has(selected.recipient) && !blocked(row.owner, selected.recipient)) {
            notify(selected.recipient, row.id, 'missed', 'A date check-in is overdue', 'Open Safety to review the plan. You can contact the member directly.', now);
          }
        }
        return {processed};
      });
    } finally {
      sweeping = false;
    }
  }

  return {
    removePair(first, second) {
      const contacts = db.prepare(`SELECT * FROM trusted_date_contacts
        WHERE (owner=? AND recipient=?) OR (owner=? AND recipient=?)`).all(first, second, second, first);
      for (const row of contacts) removeDateContact(db, row);
    },
    async route(req, url, actor) {
      const path = url.pathname;
      if (path === '/internal/date-safety/run') {
        if (req.method !== 'POST' || actor.sub !== 'notification-worker' || actor.scope !== 'notification-worker') {
          throw new DomainError(403, 'Scoped check-in worker required');
        }
        await json(req);
        return sweep();
      }
      if (actor.scope) throw new DomainError(403, 'Member date safety session required');
      const account = actor.sub;
      if (req.method === 'GET' && path === '/date-safety') return snapshot(req, account);
      if (req.method === 'POST' && path === '/date-safety/contacts/link') return connect(req, account, await json(req));
      if (req.method === 'POST' && path === '/date-safety/plans') return createPlan(req, account, await json(req));
      if (req.method === 'POST' && path === '/date-safety/codes') {
        const body = await json(req);
        await checkAccountSession(req);
        return createCode(account, body);
      }
      if (req.method === 'DELETE' && path === '/date-safety/codes') {
        db.prepare('UPDATE trusted_contact_codes SET consumed=1 WHERE account=? AND consumed=0').run(account);
        return {status: 'revoked'};
      }
      const removal = path.match(contactPath);
      if (req.method === 'DELETE' && removal) {
        return transaction(() => {
          const row = contact.get(removal[1]);
          if (!row || (row.owner !== account && row.recipient !== account)) throw new DomainError(404, 'Trusted contact unavailable');
          removeDateContact(db, row);
          return {status: 'removed'};
        });
      }
      const action = path.match(planAction);
      if (req.method === 'POST' && action) {
        await json(req);
        await checkAccountSession(req);
        return changePlan(action[1], account, action[2]);
      }
      throw new DomainError(404, 'Date safety route unavailable');
    },
  };
}
