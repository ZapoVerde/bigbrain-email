/**
 * @file src/classifier/list.ts
 * @stamp 2026-11-10
 * @architectural-role IO Wrapper — reads of stored classifications and their history
 * @description
 * The read half of the classifier's persistence: the current bucket per message for the Email
 * page, and the append-only event log for a message or subject. Both apply the same bounded
 * limit and the same day/time-zone filter, and neither writes anything.
 *
 * The InSession forms exist for plugin tools, whose ctx.db is already the request's scoped
 * session; the plain forms open their own user scope. Both share the SQL so the two callers
 * cannot drift.
 *
 * @api-declaration
 * listEmailClassifications(db, userId, category?, limit?, options?) — current rows, newest first
 * listEmailClassificationHistory(db, userId, filters?) — event-log rows for a message/subject
 * listEmailClassificationHistoryInSession(session, userId, filters?) — the same, on a caller's
 *   already-scoped session
 *
 * @contract
 *   assertions:
 *     purity:          impure (Postgres reads)
 *     state_ownership: []
 *     external_io:     [Postgres]
 */

import type { DbSession, PostgresClient } from '@bigbrain/orchestrator/postgres';
import type {
  EmailCategory,
  EmailClassificationHistoryRow,
  EmailClassificationRow,
  LegacyEmailCategory,
} from './types.js';

export async function listEmailClassifications(
  db: PostgresClient,
  userId: string,
  category?: EmailCategory,
  limit = 100,
  options: { day?: string; timeZone?: string } = {},
): Promise<EmailClassificationRow[]> {
  const capped = Math.min(Math.max(Math.trunc(limit), 1), 500);
  const params: unknown[] = [userId];
  const conditions = ['user_id = $1'];
  if (category) {
    params.push(category);
    conditions.push(`category = $${params.length}`);
  }
  if (options.day) {
    params.push(options.day);
    const dayIndex = params.length;
    params.push(options.timeZone ?? 'UTC');
    conditions.push(`received_at is not null and (received_at at time zone $${params.length})::date = $${dayIndex}::date`);
  }
  params.push(capped);
  const rows = await db.withUserScope(userId, (session) =>
    session.query<{
      message_id: string;
      thread_id: string;
      category: EmailCategory;
      confidence: string | null;
      needs_action: boolean;
      sender: string;
      recipients: string;
      subject: string;
      labels: string[];
      received_at: string | null;
      model: string | null;
      classified_at: string;
    }>(
      `select message_id, thread_id, category, confidence, needs_action, sender, recipients, subject, labels,
              received_at, model, classified_at
       from email_classifications
       where ${conditions.join(' and ')}
       order by received_at desc nulls last, classified_at desc
       limit $${params.length}`,
      params,
    ),
  );
  return rows.map((row) => ({
    messageId: row.message_id,
    threadId: row.thread_id,
    category: row.category,
    confidence: row.confidence === null ? null : Number(row.confidence),
    needsAction: row.needs_action,
    sender: row.sender,
    recipients: row.recipients,
    subject: row.subject,
    labels: row.labels,
    receivedAt: row.received_at,
    model: row.model,
    classifiedAt: row.classified_at,
  }));
}

export async function listEmailClassificationHistoryInSession(
  session: DbSession,
  userId: string,
  filters: { messageId?: string; subject?: string; limit?: number } = {},
): Promise<EmailClassificationHistoryRow[]> {
  const where = ['user_id = $1'];
  const values: unknown[] = [userId];
  if (filters.messageId) {
    where.push(`message_id = $${values.length + 1}`);
    values.push(filters.messageId);
  } else if (filters.subject) {
    where.push(`subject ilike $${values.length + 1}`);
    values.push(`%${filters.subject}%`);
  }
  const limit = Math.min(Math.max(Math.trunc(filters.limit ?? 100), 1), 500);
  values.push(limit);

  const rows = await session.query<{
      id: string;
      message_id: string;
      thread_id: string;
      event_kind: 'classified' | 'feedback' | 'applied' | 'manual';
      from_category: LegacyEmailCategory | null;
      to_category: LegacyEmailCategory | null;
      from_labels: string[];
      to_labels: string[];
      sender: string;
      recipients: string;
      subject: string;
      confidence: string | null;
      model: string | null;
      note: string | null;
      created_at: string;
    }>(
      `select id, message_id, thread_id, event_kind, from_category, to_category, from_labels,
              to_labels, sender, recipients, subject, confidence, model, note, created_at
       from email_classification_events
       where ${where.join(' and ')}
       order by created_at desc
       limit $${values.length}`,
      values,
    );

  return rows.map((row) => ({
    id: row.id,
    messageId: row.message_id,
    threadId: row.thread_id,
    eventKind: row.event_kind,
    fromCategory: row.from_category,
    toCategory: row.to_category,
    fromLabels: row.from_labels,
    toLabels: row.to_labels,
    sender: row.sender,
    recipients: row.recipients,
    subject: row.subject,
    confidence: row.confidence === null ? null : Number(row.confidence),
    model: row.model,
    note: row.note,
    createdAt: row.created_at,
  }));
}

export async function listEmailClassificationHistory(
  db: PostgresClient,
  userId: string,
  filters: { messageId?: string; subject?: string; limit?: number } = {},
): Promise<EmailClassificationHistoryRow[]> {
  return db.withUserScope(userId, (session) => listEmailClassificationHistoryInSession(session, userId, filters));
}
