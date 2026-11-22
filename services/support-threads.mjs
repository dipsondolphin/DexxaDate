import {DomainError} from './domain.mjs';
import {checkAccountSession, json} from './runtime.mjs';

const pageSize = 25;
const supportRoles = ['global_admin', 'admin', 'support'];
const ticketRoute = /^\/(support|staff)\/tickets\/([a-f0-9-]{36})\/messages$/;
const requestIdPattern = /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i;
const ticketView = ({id, category, subject, body, status, version, created_at, updated_at}) =>
  ({id, category, subject, body, status, version, created_at, updated_at});

export function supportThreads(db, {tx, staff, audit, notify}) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS support_ticket_messages (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      ticket_id TEXT NOT NULL REFERENCES support_tickets(id) ON DELETE CASCADE,
      account TEXT NOT NULL,
      side TEXT NOT NULL CHECK(side IN ('member','staff')),
      body TEXT NOT NULL CHECK(length(body) BETWEEN 1 AND 2000),
      created_at TEXT NOT NULL,
      request_id TEXT,
      UNIQUE(ticket_id,request_id)
    );
    CREATE INDEX IF NOT EXISTS support_message_ticket ON support_ticket_messages(ticket_id,id);
    CREATE INDEX IF NOT EXISTS support_message_account ON support_ticket_messages(account,id);
    CREATE INDEX IF NOT EXISTS support_message_recent ON support_ticket_messages(ticket_id,side,created_at);
  `);
  const insert = db.prepare(`INSERT INTO support_ticket_messages
    (ticket_id,account,side,body,created_at,request_id) VALUES(?,?,?,?,?,?)`);
  const message = db.prepare(`SELECT id,side,body,created_at FROM support_ticket_messages WHERE id=?`);
  const previous = db.prepare(`SELECT id,side,body,created_at FROM support_ticket_messages WHERE ticket_id=? AND request_id=?`);
  const page = db.prepare(`SELECT id,side,body,created_at FROM support_ticket_messages
    WHERE ticket_id=? AND account=? AND id<? ORDER BY id DESC LIMIT ?`);
  const burst = db.prepare(`SELECT count(*) AS count FROM support_ticket_messages
    WHERE ticket_id=? AND side=? AND created_at>?`);
  const getTicket = db.prepare('SELECT * FROM support_tickets WHERE id=?');

  tx(() => db.exec(`
    INSERT INTO support_ticket_messages(ticket_id,account,side,body,created_at)
    SELECT t.id,t.account,'staff',t.reply,t.updated_at FROM support_tickets t
    WHERE length(t.reply) BETWEEN 1 AND 2000 AND NOT EXISTS (
      SELECT 1 FROM support_ticket_messages m WHERE m.ticket_id=t.id AND m.side='staff'
    )
  `));

  function find(id, actor, side) {
    if (actor.scope) throw new DomainError(403, 'An account session is required');
    const role = side === 'staff' ? staff(actor, supportRoles) : 'member';
    const ticket = getTicket.get(id);
    if (!ticket || side === 'member' && ticket.account !== actor.sub) {
      throw new DomainError(404, 'Support request not found');
    }
    return {ticket, role};
  }

  function append(ticket, side, body, now, requestId = null) {
    return insert.run(ticket.id, ticket.account, side, body, now, requestId).lastInsertRowid;
  }

  async function route(req, url, actor, match) {
    const [, workspace, id] = match;
    const side = workspace === 'staff' ? 'staff' : 'member';
    if (req.method === 'GET') {
      const {ticket, role} = find(id, actor, side);
      const before = url.searchParams.get('before');
      if (before !== null && !/^[1-9]\d{0,14}$/.test(before)) {
        throw new DomainError(400, 'Choose a valid message cursor');
      }
      const rows = page.all(id, ticket.account, Number(before ?? Number.MAX_SAFE_INTEGER), pageSize + 1);
      const visible = rows.slice(0, pageSize);
      const nextCursor = rows.length > pageSize ? String(visible.at(-1).id) : null;
      if (side === 'staff') audit(actor, role, 'tickets.thread_viewed', id);
      return {
        ticket: ticketView(ticket),
        items: visible.reverse(),
        nextCursor,
      };
    }
    if (req.method !== 'POST') throw new DomainError(405, 'Method not allowed');
    find(id, actor, side);
    const value = await json(req);
    const body = typeof value.body === 'string' ? value.body.trim() : '';
    if (!Number.isSafeInteger(value.version) || value.version < 0 ||
        typeof value.requestId !== 'string' || !requestIdPattern.test(value.requestId) ||
        !body || value.body.length > 2000) {
      throw new DomainError(400, 'A reply of 1–2,000 characters, a request ID and the ticket version are required');
    }
    const current = await checkAccountSession(req);
    return tx(() => {
      const {ticket, role} = find(id, current, side);
      if (side === 'staff' && ticket.assigned_to && ticket.assigned_to !== current.sub &&
          !['global_admin', 'admin'].includes(role)) {
        throw new DomainError(403, 'This request is assigned to another reviewer');
      }
      const requestId = value.requestId.toLowerCase();
      const duplicate = previous.get(id, requestId);
      if (duplicate) {
        if (duplicate.side !== side || duplicate.body !== body) throw new DomainError(409, 'The reply has changed');
        return {ticket: ticketView(ticket), message: duplicate};
      }
      if (ticket.version !== value.version) throw new DomainError(409, 'This request changed. Refresh the conversation and try again');
      if (ticket.status === 'resolved') throw new DomainError(409, 'This request is resolved');
      const now = new Date().toISOString();
      if (burst.get(id, side, new Date(Date.now() - 60000).toISOString()).count >= 5) {
        throw new DomainError(429, 'Please wait before sending another reply');
      }
      const messageId = append(ticket, side, body, now, requestId);
      db.prepare(`UPDATE support_tickets SET reply=CASE WHEN ?='staff' THEN ? ELSE reply END,
        updated_at=?,version=version+1 WHERE id=?`).run(side, body, now, id);
      if (side === 'staff') {
        audit(current, role, 'tickets.staff_reply', id);
        notify(ticket.account, `ticket.${id}.message.${messageId}`, 'support', id,
          'Support replied to your request', 'Open Support to read the reply.');
      } else if (ticket.assigned_to && ticket.assigned_to !== ticket.account &&
          supportRoles.includes(db.prepare('SELECT role FROM staff_members WHERE account=?').get(ticket.assigned_to)?.role)) {
        notify(ticket.assigned_to, `ticket.${id}.message.${messageId}`, 'staff', id,
          'A member replied to a support request', 'Open the Support inbox to read the reply.');
      }
      return {ticket: ticketView(getTicket.get(id)), message: message.get(messageId)};
    });
  }

  return {
    match: pathname => pathname.match(ticketRoute),
    route,
    appendStaffReply: (ticket, body, now) => append(ticket, 'staff', body, now),
  };
}
