/**
 * @file src/apply/reconcile.ts
 * @stamp 2026-11-10
 * @architectural-role IO Wrapper — adopt human Gmail moves and apply recent classifications
 * @description
 * The read-and-adopt half of the email classifier. reconcileManualMoves scans recent inbox mail,
 * compares each message's current labels against the bucket BigBrain last applied, and records a
 * human move as an event while adopting the person's choice locally — it never re-applies a
 * category, so the model cannot fight the human. applyPendingRecentEmailClassifications retries
 * that application for recently classified rows Gmail never received.
 *
 * Only messages with an applied baseline are eligible for move detection. A merely-classified
 * message still carries Gmail's original category, and treating that as a manual move would
 * overwrite the model's decision before it was ever applied.
 *
 * @api-declaration
 * reconcileManualMoves(deps, userId, opts) — scan recent mail, log manual label moves, adopt them
 * applyPendingRecentEmailClassifications(deps, userId, opts) — retry the recent unapplied rows
 *
 * @contract
 *   assertions:
 *     purity:          impure (Gmail API, Postgres)
 *     state_ownership: []
 *     external_io:     [Gmail API, Postgres]
 */

import { log } from '@bigbrain/orchestrator/logger';
import { applyEmailClassification, type ClassificationRow } from './apply.js';
import { bucketFromGmailLabels, categoryForBucket, gmailBucketFor } from './model.js';
import {
  CYBER_AND_AI_LABEL,
  ORDERS_AND_SHIPPING_LABEL,
  type EmailApplyDeps,
  type ManualMove,
  type PendingApplyResult,
} from './types.js';

export async function reconcileManualMoves(
  deps: EmailApplyDeps,
  userId: string,
  options: { query?: string; maxResults?: number } = {},
): Promise<{ checked: number; manualMoves: number; moves: ManualMove[] }> {
  if (!deps.gmail) throw new Error('Gmail is not connected. Link it under Settings → Google first.');
  const query = options.query?.trim() || 'in:inbox newer_than:30d';
  const maxResults = Math.min(Math.max(Math.trunc(options.maxResults ?? 200), 1), 500);
  const messages = await deps.gmail.searchMessagesForSync(query, maxResults);
  if (messages.length === 0) return { checked: 0, manualMoves: 0, moves: [] };

  const rows = await deps.db.withUserScope(userId, (session) =>
    session.query<ClassificationRow>(
      `select message_id, thread_id, category, confidence, sender, recipients, subject, labels,
              applied_category, applied_labels, applied_at, model
       from email_classifications where user_id = $1 and message_id = any($2)`,
      [userId, messages.map((message) => message.id)],
    ),
  );
  const byId = new Map(rows.map((row) => [row.message_id, row]));
  const ordersLabelId = await deps.gmail.findLabelId(ORDERS_AND_SHIPPING_LABEL);
  const cyberLabelId = await deps.gmail.findLabelId(CYBER_AND_AI_LABEL);
  const moves: ManualMove[] = [];

  for (const message of messages) {
    const row = byId.get(message.id);
    if (!row) continue;
    // Only messages BigBrain actually applied have a meaningful baseline. A merely-classified
    // message still carries Gmail's original category; treating that as a manual move would
    // overwrite the model's decision before it was ever applied.
    if (!row.applied_at) continue;
    const currentBucket = bucketFromGmailLabels(message.labels, ordersLabelId, cyberLabelId);
    if (!currentBucket) continue;
    if (currentBucket === gmailBucketFor(row.category)) continue;
    const current = categoryForBucket(currentBucket, message.labels, ordersLabelId, cyberLabelId);

    const fromLabels = row.applied_labels.length > 0 ? row.applied_labels : row.labels;
    await deps.db.withUserScope(userId, async (session) => {
      await session.query(
        `insert into email_classification_events
           (user_id, message_id, thread_id, event_kind, from_category, to_category, from_labels,
            to_labels, sender, recipients, subject, confidence, model, note)
         values ($1, $2, $3, 'manual', $4, $5, $6, $7, $8, $9, $10, $11, $12, $13)`,
        [
          userId,
          message.id,
          message.threadId,
          row.category,
          current,
          fromLabels,
          message.labels,
          message.from,
          message.to,
          message.subject,
          row.confidence,
          row.model,
          'manual Gmail move detected',
        ],
      );
      await session.query(
        `update email_classifications
         set category = $2, applied_category = $2, applied_labels = $3, applied_at = now(), labels = $3
         where user_id = $1 and message_id = $4`,
        [userId, current, message.labels, message.id],
      );
    });
    moves.push({ messageId: message.id, subject: message.subject, from: row.category, to: current });
  }

  if (moves.length > 0) {
    log.info(`email classifier: adopted ${moves.length} manual Gmail move(s)`);
  }
  return { checked: messages.length, manualMoves: moves.length, moves };
}

/** Applies recent classifications that have not reached Gmail yet. Used by the 5-minute sync loop
 *  to recover from a transient Gmail failure without reclassifying. Deliberately bounded to the
 *  recent window so a manual backfill's older rows are never applied by accident. */
export async function applyPendingRecentEmailClassifications(
  deps: EmailApplyDeps,
  userId: string,
  options: { days?: number; limit?: number } = {},
): Promise<PendingApplyResult> {
  if (!deps.gmail) throw new Error('Gmail is not connected. Link it under Settings → Google first.');
  const days = Math.min(Math.max(Math.trunc(options.days ?? 2), 1), 30);
  const limit = Math.min(Math.max(Math.trunc(options.limit ?? 100), 1), 500);
  const rows = await deps.db.withUserScope(userId, (session) =>
    session.query<{ message_id: string; subject: string }>(
      `select message_id, subject from email_classifications
       where user_id = $1 and applied_at is null and received_at >= now() - make_interval(days => $2)
       order by received_at desc nulls last
       limit $3`,
      [userId, days, limit],
    ),
  );
  const errors: string[] = [];
  let applied = 0;
  let skipped = 0;
  for (const row of rows) {
    try {
      await applyEmailClassification(deps, userId, row.message_id);
      applied += 1;
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      if (message.includes('Spam/Trash') || message.includes('no local classification')) {
        skipped += 1;
      } else {
        errors.push(`${row.subject}: ${message.slice(0, 200)}`);
      }
    }
  }
  return { applied, skipped, failed: errors.length, errors: errors.slice(0, 10) };
}
