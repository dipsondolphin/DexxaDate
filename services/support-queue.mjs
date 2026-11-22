import {createHmac} from 'node:crypto';
import {DomainError} from './domain.mjs';
import {secret, sign, verify} from './runtime.mjs';

const statuses = ['all', 'open', 'in_progress', 'resolved'];
const categories = ['all', 'account', 'billing', 'technical', 'safety', 'other'];
const assignments = ['all', 'mine', 'unassigned', 'escalated'];
const priorities = ['all', 'normal', 'high', 'urgent'];
const pageSize = 25;
const fold = value => value.normalize('NFKC').toLowerCase();

function filters(input, staffView) {
  const choices = staffView
    ? {status: statuses, category: categories, assignment: assignments, priority: priorities}
    : {status: statuses, category: categories};
  const allowed = ['q', 'before', ...Object.keys(choices)];
  for (const name of Object.keys(input)) {
    if (!allowed.includes(name) || typeof input[name] !== 'string') {
      throw new DomainError(400, 'Choose valid support filters');
    }
  }
  const search = fold((input.q ?? '').trim());
  if (search.length > 120 || /[\u0000-\u001f\u007f]/.test(search)) throw new DomainError(400, 'Enter up to 120 characters');
  const selected = {search};
  for (const [name, values] of Object.entries(choices)) {
    const value = input[name] ?? 'all';
    if (!values.includes(value)) throw new DomainError(400, 'Choose valid support filters');
    selected[name] = value;
  }
  return selected;
}

function cursor(before, sub, staffView, filterKey) {
  if (before === undefined) return null;
  try {
    if (!before || before.length > 2048) throw Error();
    const value = verify(before);
    if (value.scope !== 'support-cursor' || value.sub !== sub || value.staffView !== staffView ||
        value.filterKey !== filterKey || typeof value.createdAt !== 'string' ||
        typeof value.ticketId !== 'string') throw Error();
    return value;
  } catch {
    throw new DomainError(400, 'This page link expired or its filters changed. Refresh the list.');
  }
}

export function supportQueue(db) {
  db.exec(`
    CREATE INDEX IF NOT EXISTS tickets_history ON support_tickets(account,created_at DESC,id DESC);
    CREATE INDEX IF NOT EXISTS tickets_queue_created ON support_tickets(created_at DESC,id DESC);
    CREATE INDEX IF NOT EXISTS tickets_queue_assigned ON support_tickets(assigned_to,created_at DESC,id DESC);
  `);
  db.function('support_search_fold', {deterministic: true}, fold);
  return (input, sub, staffView) => {
    const selected = filters(input, staffView);
    const filterKey = createHmac('sha256', secret).update('support-filters\0').update(JSON.stringify(selected)).digest('hex');
    const before = cursor(input.before, sub, staffView, filterKey);
    const where = [];
    const args = [];
    function include(sql, ...bindings) { where.push(sql); args.push(...bindings); }
    if (!staffView) include('account=?', sub);
    if (selected.status !== 'all') include('status=?', selected.status);
    if (selected.category !== 'all') include('category=?', selected.category);
    if (selected.search) include("(instr(support_search_fold(subject),?)>0 OR instr(id,?)=1)", selected.search, selected.search);
    if (selected.assignment === 'mine') include('assigned_to=?', sub);
    if (selected.assignment === 'unassigned') include("assigned_to=''");
    if (selected.assignment === 'escalated') include('escalated=1');
    if (selected.priority && selected.priority !== 'all') include('priority=?', selected.priority);
    if (before) include('(created_at,id)<(?,?)', before.createdAt, before.ticketId);
    const routing = staffView ? ',assigned_to,priority,escalated' : '';
    const clause = where.length ? 'WHERE ' + where.join(' AND ') : '';
    const rows = db.prepare(`SELECT id,category,subject,status,version,created_at,updated_at${routing}
      FROM support_tickets ${clause} ORDER BY created_at DESC,id DESC LIMIT ?`).all(...args, pageSize + 1);
    const items = rows.slice(0, pageSize);
    const last = items.at(-1);
    const nextCursor = rows.length > pageSize ? sign({
      scope: 'support-cursor', sub, staffView, filterKey, createdAt: last.created_at, ticketId: last.id,
    }) : null;
    return {items, nextCursor};
  };
}
