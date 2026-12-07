/**
 * @file src/classifier/feedback.ts
 * @stamp 2026-11-10
 * @architectural-role IO Wrapper — human corrections to a classification
 * @description
 * Records a human correction in both the current classification row and the append-only event
 * log. A subject-only match returns candidates rather than guessing when several messages match;
 * that is what makes a correction safe to issue from a chat message that names only a subject.
 *
 * The InSession form is for plugin tools, whose ctx.db is already the request's scoped session;
 * the plain form opens its own scope. Neither reclassifies anything — the model's answer stands
 * in history, and the correction is a separate, attributed event.
 *
 * @api-declaration
 * correctEmailClassification(db, userId, input) — correction in its own user scope
 * correctEmailClassificationInSession(session, userId, input) — the same, on a caller's
 *   already-scoped session; returns candidates when a subject is ambiguous
 *
 * @contract
 *   assertions:
 *     purity:          impure (Postgres reads and writes, inside one transaction)
 *     state_ownership: []
 *     external_io:     [Postgres]
 */

import type { DbSession, PostgresClient } from '@bigbrain/orchestrator/postgres';
import { toClassificationRow, type ClassificationDbRow } from './model.js';
import type { EmailFeedbackInput, EmailFeedbackResult } from './types.js';

export async function correctEmailClassificationInSession(
  session: DbSession,
  userId: string,
  input: EmailFeedbackInput,
): Promise<EmailFeedbackResult> {
  const filters = ['user_id = $1'];
  const values: unknown[] = [userId];
  if (input.messageId) {
    filters.push(`message_id = $${values.length + 1}`);
    values.push(input.messageId);
  } else if (input.subject) {
    filters.push(`subject ilike $${values.length + 1}`);
    values.push(`%${input.subject}%`);
  } else {
    throw new Error('a message id or subject is required');
  }

  const rows = await session.query<ClassificationDbRow>(
    `select message_id, thread_id, category, confidence, needs_action, sender, recipients, subject,
            labels, received_at, model, classified_at
     from email_classifications
     where ${filters.join(' and ')}
     order by received_at desc nulls last, classified_at desc
     limit 5`,
    values,
  );
  if (rows.length === 0) {
    throw new Error('no classified email matches that message id or subject');
  }
  if (!input.messageId && rows.length > 1) {
    return {
      corrected: false,
      candidates: rows.map((row) => ({
        messageId: row.message_id,
        subject: row.subject,
        sender: row.sender,
        category: row.category,
        receivedAt: row.received_at,
      })),
    };
  }

  const row = rows[0]!;
  await session.query(
    'update email_classifications set category = $2 where user_id = $1 and message_id = $3',
    [userId, input.category, row.message_id],
  );
  const inserted = await session.query<{ id: string }>(
    `insert into email_classification_events
       (user_id, message_id, thread_id, event_kind, from_category, to_category, from_labels,
        to_labels, sender, recipients, subject, confidence, model, note)
     values ($1, $2, $3, 'feedback', $4, $5, $6, $7, $8, $9, $10, null, $11, $12)
     returning id`,
    [
      userId,
      row.message_id,
      row.thread_id,
      row.category,
      input.category,
      row.labels,
      row.labels,
      row.sender,
      row.recipients,
      row.subject,
      row.model,
      input.note ?? null,
    ],
  );
  return {
    corrected: true,
    eventId: inserted[0]!.id,
    row: { ...toClassificationRow(row), category: input.category },
  };
}

export async function correctEmailClassification(
  db: PostgresClient,
  userId: string,
  input: EmailFeedbackInput,
): Promise<EmailFeedbackResult> {
  return db.withUserScope(userId, (session) => correctEmailClassificationInSession(session, userId, input));
}
