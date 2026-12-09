import { randomUUID } from 'node:crypto';
import { AppError, ErrorCode } from '../../servers/errors.js';
import { formatMessagesBatch } from './format.js';
import { normalizeAddress } from './router.js';

export const POINTER_STAGE_RESERVED = 'reserved';
export const POINTER_STAGE_WRITE_ATTEMPTED = 'write_attempted';
export const POINTER_STAGE_ENTER_ATTEMPTED = 'enter_attempted';
export const POINTER_STAGE_SETTLED = 'settled';

const VALID_PRIORITIES = new Set(['low', 'normal', 'high', 'urgent']);

function safeJsonParse(raw, fallback) {
  if (!raw || typeof raw !== 'string') return fallback;
  try {
    return JSON.parse(raw);
  } catch {
    return fallback;
  }
}

function placeholders(count) {
  return Array.from({ length: count }, () => '?').join(', ');
}

function normalizeAddrList(addr, aliasAddrs = []) {
  const set = new Set();
  if (addr) set.add(normalizeAddress(addr));
  for (const extra of Array.isArray(aliasAddrs) ? aliasAddrs : []) {
    if (extra) set.add(normalizeAddress(extra));
  }
  if (!set.size) {
    throw new AppError(ErrorCode.VALIDATION_ERROR, 'At least one mailbox address is required');
  }
  return [...set];
}

export class MailboxStore {
  constructor({ db, now = Date.now } = {}) {
    if (!db) throw new Error('MailboxStore requires an open SQLite db');
    this.db = db;
    this.now = now;
  }

  sendMessage({
    fromAddr,
    toAddr,
    type = 'status',
    priority = 'normal',
    subject = '',
    body = '',
    payload = null,
    runId = '',
    threadId = '',
    replyTo = '',
  } = {}) {
    const cleanFrom = normalizeAddress(fromAddr);
    const cleanTo = normalizeAddress(toAddr);
    const cleanType = String(type || 'status').trim() || 'status';
    const rawPriority = String(priority || 'normal').trim().toLowerCase();
    const cleanPriority = VALID_PRIORITIES.has(rawPriority) ? rawPriority : 'normal';
    const cleanBody = String(body || '');
    const cleanSubject = String(subject || '').trim() || cleanBody.split('\n')[0].slice(0, 80);
    const payloadJson = payload == null ? '{}' : JSON.stringify(payload);
    const now = this.now();
    const msgId = `msg_${randomUUID().slice(0, 8)}`;
    const resolvedThreadId = String(threadId || '').trim() || msgId;

    this.db.prepare(`
      INSERT INTO messages (
        id, run_id, thread_id, reply_to, from_addr, to_addr,
        type, priority, subject, body, payload_json, created_at
      )
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      msgId,
      String(runId || ''),
      resolvedThreadId,
      String(replyTo || ''),
      cleanFrom,
      cleanTo,
      cleanType,
      cleanPriority,
      cleanSubject,
      cleanBody,
      payloadJson,
      now,
    );

    return this.getMessage(msgId);
  }

  getMessage(messageId) {
    const cleanId = String(messageId || '').trim();
    if (!cleanId) return null;
    return this.db.prepare('SELECT * FROM messages WHERE id = ?').get(cleanId) || null;
  }

  replyMessage({ messageId, fromAddr, body, subject = '', payload = null } = {}) {
    const original = this.getMessage(messageId);
    if (!original) {
      throw new AppError(ErrorCode.NOT_FOUND, `Message ${messageId} not found`);
    }
    const cleanFrom = normalizeAddress(fromAddr);
    const cleanBody = String(body || '');
    if (!cleanBody.trim()) {
      throw new AppError(ErrorCode.VALIDATION_ERROR, 'Reply body is required');
    }
    const now = this.now();
    const replyId = `msg_${randomUUID().slice(0, 8)}`;
    const threadId = original.thread_id || original.id;
    const cleanSubject = String(subject || '').trim() || `Re: ${original.subject || original.id}`;
    const payloadJson = payload == null ? '{}' : JSON.stringify(payload);

    let answeredQuestion = null;
    this.db.exec('BEGIN IMMEDIATE');
    try {
      this.db.prepare(`
        INSERT INTO messages (
          id, run_id, thread_id, reply_to, from_addr, to_addr,
          type, priority, subject, body, payload_json, created_at
        )
        VALUES (?, ?, ?, ?, ?, ?, 'reply', 'normal', ?, ?, ?, ?)
      `).run(
        replyId,
        original.run_id || '',
        threadId,
        original.id,
        cleanFrom,
        original.from_addr,
        cleanSubject,
        cleanBody,
        payloadJson,
        now,
      );

      const pendingQuestion = this.db.prepare(
        "SELECT * FROM questions WHERE message_id = ? AND status = 'pending'"
      ).get(original.id);

      if (pendingQuestion) {
        this.db.prepare(`
          UPDATE questions
          SET status = 'answered', answer_body = ?, answer_message_id = ?, answered_at = ?
          WHERE message_id = ?
        `).run(cleanBody, replyId, now, original.id);
        answeredQuestion = this.db.prepare('SELECT * FROM questions WHERE message_id = ?').get(original.id);
      }
      this.db.exec('COMMIT');
    } catch (err) {
      this.db.exec('ROLLBACK');
      throw err;
    }

    return {
      message: this.getMessage(replyId),
      original,
      answeredQuestion,
    };
  }

  askQuestion({
    fromAddr,
    toAddr,
    question,
    options = [],
    runId = '',
    dispatchId = '',
    subject = '',
    priority = 'high',
  } = {}) {
    const cleanQuestion = String(question || '').trim();
    if (!cleanQuestion) {
      throw new AppError(ErrorCode.VALIDATION_ERROR, 'Question text is required');
    }
    const cleanFrom = normalizeAddress(fromAddr);
    const cleanTo = normalizeAddress(toAddr);
    const normalizedOptions = Array.isArray(options)
      ? options.map((opt) => String(opt || '').trim()).filter(Boolean)
      : [];
    const formattedBody = normalizedOptions.length
      ? `${cleanQuestion}\n\nOptions:\n${normalizedOptions.map((o, i) => `${i + 1}. ${o}`).join('\n')}`
      : cleanQuestion;
    const now = this.now();
    const msgId = `msg_${randomUUID().slice(0, 8)}`;

    this.db.exec('BEGIN IMMEDIATE');
    try {
      this.db.prepare(`
        INSERT INTO messages (
          id, run_id, thread_id, reply_to, from_addr, to_addr,
          type, priority, subject, body, payload_json, created_at
        )
        VALUES (?, ?, ?, '', ?, ?, 'question', ?, ?, ?, ?, ?)
      `).run(
        msgId,
        String(runId || ''),
        msgId,
        cleanFrom,
        cleanTo,
        VALID_PRIORITIES.has(String(priority).toLowerCase()) ? String(priority).toLowerCase() : 'high',
        String(subject || '').trim() || cleanQuestion.slice(0, 80),
        formattedBody,
        JSON.stringify({ options: normalizedOptions }),
        now,
      );

      this.db.prepare(`
        INSERT INTO questions (
          message_id, run_id, dispatch_id, asker_addr, target_addr,
          question, options_json, status, created_at
        )
        VALUES (?, ?, ?, ?, ?, ?, ?, 'pending', ?)
      `).run(
        msgId,
        String(runId || ''),
        String(dispatchId || ''),
        cleanFrom,
        cleanTo,
        cleanQuestion,
        JSON.stringify(normalizedOptions),
        now,
      );
      this.db.exec('COMMIT');
    } catch (err) {
      this.db.exec('ROLLBACK');
      throw err;
    }

    return {
      message: this.getMessage(msgId),
      question: this.db.prepare('SELECT * FROM questions WHERE message_id = ?').get(msgId),
    };
  }

  listQuestions({ status = '', runId = '' } = {}) {
    const clauses = [];
    const params = [];
    if (status) {
      clauses.push('status = ?');
      params.push(String(status));
    }
    if (runId) {
      clauses.push('run_id = ?');
      params.push(String(runId));
    }
    const where = clauses.length ? `WHERE ${clauses.join(' AND ')}` : '';
    return this.db.prepare(`SELECT * FROM questions ${where} ORDER BY created_at DESC`).all(...params).map((row) => ({
      ...row,
      options: safeJsonParse(row.options_json, []),
    }));
  }

  checkInbox({
    addr,
    aliasAddrs = [],
    types = [],
    replyTo = '',
    unreadOnly = true,
    markRead = true,
    limit = 20,
    ackBatchId = null,
    cliCommand = 'anymux',
  } = {}) {
    const addrs = normalizeAddrList(addr, aliasAddrs);
    const cleanTypes = (Array.isArray(types) ? types : []).map((t) => String(t || '').trim()).filter(Boolean);
    const cleanReplyTo = String(replyTo || '').trim();
    const maxRows = Math.max(1, Math.min(100, Number(limit) || 20));
    const now = this.now();

    let messages = [];
    let batchId = null;

    this.db.exec('BEGIN IMMEDIATE');
    try {
      if (ackBatchId) {
        this.db.prepare(`
          UPDATE messages
          SET acked_at = COALESCE(acked_at, ?), read_at = COALESCE(read_at, ?)
          WHERE delivery_batch_id = ? AND to_addr IN (${placeholders(addrs.length)})
        `).run(now, now, String(ackBatchId), ...addrs);
      }

      const conditions = [`to_addr IN (${placeholders(addrs.length)})`];
      const params = [...addrs];
      if (unreadOnly) conditions.push('read_at IS NULL');
      if (cleanTypes.length) {
        conditions.push(`type IN (${placeholders(cleanTypes.length)})`);
        params.push(...cleanTypes);
      }
      if (cleanReplyTo) {
        conditions.push('reply_to = ?');
        params.push(cleanReplyTo);
      }

      messages = this.db.prepare(`
        SELECT * FROM messages
        WHERE ${conditions.join(' AND ')}
        ORDER BY sequence ASC
        LIMIT ?
      `).all(...params, maxRows);

      if (markRead && messages.length > 0) {
        batchId = `batch_${randomUUID().slice(0, 8)}`;
        const ids = messages.map((m) => m.id);
        this.db.prepare(`
          UPDATE messages
          SET read_at = COALESCE(read_at, ?),
              delivery_batch_id = CASE WHEN delivery_batch_id = '' THEN ? ELSE delivery_batch_id END
          WHERE id IN (${placeholders(ids.length)})
        `).run(now, batchId, ...ids);
        for (const msg of messages) {
          msg.read_at = msg.read_at ?? now;
          if (!msg.delivery_batch_id) msg.delivery_batch_id = batchId;
        }
      }
      this.db.exec('COMMIT');
    } catch (err) {
      this.db.exec('ROLLBACK');
      throw err;
    }

    return {
      messages,
      batchId,
      formatted: formatMessagesBatch(messages, { cliCommand }),
    };
  }

  listInbox({ addr, aliasAddrs = [], includeRead = true, limit = 50 } = {}) {
    const addrs = normalizeAddrList(addr, aliasAddrs);
    const maxRows = Math.max(1, Math.min(200, Number(limit) || 50));
    const unreadClause = includeRead ? '' : 'AND read_at IS NULL';
    return this.db.prepare(`
      SELECT * FROM messages
      WHERE to_addr IN (${placeholders(addrs.length)}) ${unreadClause}
      ORDER BY sequence DESC
      LIMIT ?
    `).all(...addrs, maxRows);
  }

  /* --- Pointer Delivery SQLite Primitives --- */

  getUndeliveredUnreadMessages(addr, { excludeTypes = [], excludeIds = [], limit = 20 } = {}) {
    const norm = normalizeAddress(addr);
    const conditions = [
      'to_addr = ?',
      'read_at IS NULL',
      'delivered_at IS NULL',
      '(pointer_stage IS NULL OR pointer_stage = \'\')',
    ];
    const params = [norm];
    const exTypes = (Array.isArray(excludeTypes) ? excludeTypes : []).filter(Boolean);
    if (exTypes.length) {
      conditions.push(`type NOT IN (${placeholders(exTypes.length)})`);
      params.push(...exTypes);
    }
    const exIds = (Array.isArray(excludeIds) ? excludeIds : []).filter(Boolean);
    if (exIds.length) {
      conditions.push(`id NOT IN (${placeholders(exIds.length)})`);
      params.push(...exIds);
    }
    return this.db.prepare(`
      SELECT * FROM messages
      WHERE ${conditions.join(' AND ')}
      ORDER BY sequence ASC
      LIMIT ?
    `).all(...params, Math.max(1, Math.min(50, Number(limit) || 20)));
  }

  getPendingPointerMessages(addr) {
    const norm = normalizeAddress(addr);
    return this.db.prepare(`
      SELECT * FROM messages
      WHERE to_addr = ?
        AND read_at IS NULL
        AND delivered_at IS NULL
        AND pointer_stage IN (?, ?)
      ORDER BY sequence ASC
    `).all(norm, POINTER_STAGE_RESERVED, POINTER_STAGE_WRITE_ATTEMPTED);
  }

  areMessagesUnread(ids) {
    const list = (Array.isArray(ids) ? ids : []).filter(Boolean);
    if (!list.length) return false;
    const row = this.db.prepare(`
      SELECT COUNT(*) AS cnt FROM messages
      WHERE id IN (${placeholders(list.length)}) AND read_at IS NULL
    `).get(...list);
    return (row?.cnt || 0) > 0;
  }

  stagePointerReserved(ids, { paneId, incarnation = '' } = {}) {
    const list = (Array.isArray(ids) ? ids : []).filter(Boolean);
    if (!list.length || !paneId) return false;
    const info = this.db.prepare(`
      UPDATE messages
      SET pointer_stage = ?, pointer_pane_id = ?, pointer_incarnation = ?
      WHERE id IN (${placeholders(list.length)})
        AND read_at IS NULL
        AND delivered_at IS NULL
        AND (pointer_stage IS NULL OR pointer_stage = '')
    `).run(POINTER_STAGE_RESERVED, String(paneId), String(incarnation), ...list);
    return info.changes === list.length;
  }

  markPointerWriteAttempted(ids, { paneId, incarnation = '' } = {}) {
    const list = (Array.isArray(ids) ? ids : []).filter(Boolean);
    if (!list.length || !paneId) return false;
    const info = this.db.prepare(`
      UPDATE messages
      SET pointer_stage = ?
      WHERE id IN (${placeholders(list.length)})
        AND pointer_stage = ?
        AND pointer_pane_id = ?
        AND pointer_incarnation = ?
    `).run(POINTER_STAGE_WRITE_ATTEMPTED, ...list, POINTER_STAGE_RESERVED, String(paneId), String(incarnation));
    return info.changes > 0;
  }

  markPointerEnterAttempted(ids, { paneId, incarnation = '' } = {}) {
    const list = (Array.isArray(ids) ? ids : []).filter(Boolean);
    if (!list.length || !paneId) return false;
    const info = this.db.prepare(`
      UPDATE messages
      SET pointer_stage = ?
      WHERE id IN (${placeholders(list.length)})
        AND pointer_stage = ?
        AND pointer_pane_id = ?
        AND pointer_incarnation = ?
        AND read_at IS NULL
    `).run(POINTER_STAGE_ENTER_ATTEMPTED, ...list, POINTER_STAGE_WRITE_ATTEMPTED, String(paneId), String(incarnation));
    return info.changes > 0;
  }

  settlePointerDelivered(ids, {
    paneId,
    incarnation = '',
    allowedStages = [POINTER_STAGE_WRITE_ATTEMPTED, POINTER_STAGE_ENTER_ATTEMPTED],
  } = {}) {
    const list = (Array.isArray(ids) ? ids : []).filter(Boolean);
    const stages = (Array.isArray(allowedStages) ? allowedStages : []).filter(Boolean);
    if (!list.length || !stages.length || !paneId) return 0;
    const now = this.now();
    const info = this.db.prepare(`
      UPDATE messages
      SET pointer_stage = ?, delivered_at = COALESCE(delivered_at, ?)
      WHERE id IN (${placeholders(list.length)})
        AND pointer_pane_id = ?
        AND pointer_incarnation = ?
        AND pointer_stage IN (${placeholders(stages.length)})
    `).run(POINTER_STAGE_SETTLED, now, ...list, String(paneId), String(incarnation), ...stages);
    return info.changes;
  }

  releasePointerReservation(ids, {
    paneId,
    incarnation = '',
    allowedStages = [POINTER_STAGE_RESERVED, POINTER_STAGE_WRITE_ATTEMPTED],
  } = {}) {
    const list = (Array.isArray(ids) ? ids : []).filter(Boolean);
    const stages = (Array.isArray(allowedStages) ? allowedStages : []).filter(Boolean);
    if (!list.length || !stages.length || !paneId) return 0;
    const info = this.db.prepare(`
      UPDATE messages
      SET pointer_stage = NULL, pointer_pane_id = '', pointer_incarnation = ''
      WHERE id IN (${placeholders(list.length)})
        AND pointer_pane_id = ?
        AND pointer_incarnation = ?
        AND pointer_stage IN (${placeholders(stages.length)})
    `).run(...list, String(paneId), String(incarnation), ...stages);
    return info.changes;
  }

  releasePendingForPane(paneId) {
    if (!paneId) return 0;
    const info = this.db.prepare(`
      UPDATE messages
      SET pointer_stage = NULL, pointer_pane_id = '', pointer_incarnation = ''
      WHERE pointer_pane_id = ?
        AND pointer_stage IN (?, ?)
    `).run(String(paneId), POINTER_STAGE_RESERVED, POINTER_STAGE_WRITE_ATTEMPTED);
    return info.changes;
  }

  /* --- Decision Gates --- */

  createGate({
    runId = '',
    taskId = '',
    dispatchId = '',
    paneId = '',
    title,
    question,
    options = [],
  } = {}) {
    const cleanQuestion = String(question || '').trim();
    const cleanTitle = String(title || '').trim() || cleanQuestion.slice(0, 60);
    if (!cleanTitle || !cleanQuestion) {
      throw new AppError(ErrorCode.VALIDATION_ERROR, 'Gate title and question are required');
    }
    const normalizedOptions = (Array.isArray(options) ? options : []).map((opt, idx) => {
      if (typeof opt === 'string') {
        const label = opt.trim();
        return label ? { id: `opt_${idx + 1}`, label } : null;
      }
      if (opt && typeof opt === 'object') {
        const label = String(opt.label || opt.title || opt.id || '').trim();
        const id = String(opt.id || `opt_${idx + 1}`).trim();
        return label ? { ...opt, id, label } : null;
      }
      return null;
    }).filter(Boolean);

    const id = `gate_${randomUUID().slice(0, 8)}`;
    const now = this.now();
    this.db.prepare(`
      INSERT INTO decision_gates (
        id, run_id, task_id, dispatch_id, pane_id, title, question, options_json, status, created_at
      )
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'pending', ?)
    `).run(
      id,
      String(runId || ''),
      String(taskId || ''),
      String(dispatchId || ''),
      String(paneId || ''),
      cleanTitle,
      cleanQuestion,
      JSON.stringify(normalizedOptions),
      now,
    );

    return this.getGate(id);
  }

  getGate(gateId) {
    const row = this.db.prepare('SELECT * FROM decision_gates WHERE id = ?').get(String(gateId || '').trim());
    if (!row) return null;
    return { ...row, options: safeJsonParse(row.options_json, []) };
  }

  listGates({ status = '', runId = '' } = {}) {
    const clauses = [];
    const params = [];
    if (status) {
      clauses.push('status = ?');
      params.push(String(status));
    }
    if (runId) {
      clauses.push('run_id = ?');
      params.push(String(runId));
    }
    const where = clauses.length ? `WHERE ${clauses.join(' AND ')}` : '';
    return this.db.prepare(`SELECT * FROM decision_gates ${where} ORDER BY created_at DESC`).all(...params).map((row) => ({
      ...row,
      options: safeJsonParse(row.options_json, []),
    }));
  }

  resolveGate({ gateId, chosenOption, rationale = '', resolvedBy = 'user' } = {}) {
    const existing = this.getGate(gateId);
    if (!existing) {
      throw new AppError(ErrorCode.NOT_FOUND, `Decision gate ${gateId} not found`);
    }
    if (existing.status !== 'pending') {
      throw new AppError(ErrorCode.VALIDATION_ERROR, `Decision gate ${gateId} is already ${existing.status}`);
    }
    const choice = String(chosenOption || '').trim();
    if (!choice) {
      throw new AppError(ErrorCode.VALIDATION_ERROR, 'chosenOption is required');
    }
    const now = this.now();
    this.db.prepare(`
      UPDATE decision_gates
      SET status = 'resolved', chosen_option = ?, rationale = ?, resolved_by = ?, resolved_at = ?
      WHERE id = ?
    `).run(choice, String(rationale || ''), String(resolvedBy || 'user'), now, existing.id);

    return this.getGate(existing.id);
  }
}
