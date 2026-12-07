/**
 * @file src/apply/apply.ts
 * @stamp 2026-11-10
 * @architectural-role IO Wrapper — apply one local bucket to Gmail and record it
 * @description
 * Reads a message's local classification, ensures the two custom labels exist, and adds/removes
 * only the managed Gmail category labels. It never sends, deletes, or touches Spam/Trash, and it
 * refuses a Spam/Trash message rather than moving it. Every application appends to
 * email_classifications and email_classification_events, so reconcile.ts can tell a model
 * application from a later human move.
 *
 * The row shape is declared here because this module owns the applied-state write; reconcile.ts
 * reads the same columns and imports the shape rather than redeclaring it.
 *
 * @api-declaration
 * applyEmailClassification(deps, userId, messageId) — apply the current local bucket to Gmail
 * ClassificationRow — the classification columns this feature reads (internal to the feature)
 *
 * @contract
 *   assertions:
 *     purity:          impure (Gmail API, Postgres)
 *     state_ownership: []
 *     external_io:     [Gmail API, Postgres]
 */

import type { EmailCategory } from '../classifier/types.js';
import { targetLabels } from './model.js';
import {
  CYBER_AND_AI_LABEL,
  ORDERS_AND_SHIPPING_LABEL,
  type EmailApplyDeps,
  type EmailApplyResult,
} from './types.js';

const CATEGORY_LABELS = [
  'CATEGORY_PERSONAL',
  'CATEGORY_PROMOTIONS',
  'CATEGORY_SOCIAL',
  'CATEGORY_UPDATES',
  'CATEGORY_FORUMS',
  'CATEGORY_PURCHASES',
] as const;

export interface ClassificationRow {
  message_id: string;
  thread_id: string;
  category: EmailCategory;
  confidence: string | null;
  sender: string;
  recipients: string;
  subject: string;
  labels: string[];
  applied_category: EmailCategory | null;
  applied_labels: string[];
  applied_at: string | null;
  model: string | null;
}

export async function applyEmailClassification(
  deps: EmailApplyDeps,
  userId: string,
  messageId: string,
): Promise<EmailApplyResult> {
  if (!deps.gmail) throw new Error('Gmail is not connected. Link it under Settings → Google first.');
  const rows = await deps.db.withUserScope(userId, (session) =>
    session.query<ClassificationRow>(
      `select message_id, thread_id, category, confidence, sender, recipients, subject, labels,
              applied_category, applied_labels, applied_at, model
       from email_classifications where user_id = $1 and message_id = $2`,
      [userId, messageId],
    ),
  );
  const row = rows[0];
  if (!row) throw new Error('that message has no local classification to apply');

  const ordersLabelId = await deps.gmail.ensureLabel(ORDERS_AND_SHIPPING_LABEL);
  const cyberLabelId = await deps.gmail.ensureLabel(CYBER_AND_AI_LABEL);
  const before = await deps.gmail.getMessage(messageId);
  if (before.labels.includes('SPAM') || before.labels.includes('TRASH')) {
    throw new Error('refusing to apply labels to a Spam/Trash message');
  }
  const target = new Set(targetLabels(row.category, ordersLabelId, cyberLabelId));
  const managed = new Set<string>([...CATEGORY_LABELS, ordersLabelId, cyberLabelId]);
  const addLabelIds = [...target].filter((id) => !before.labels.includes(id));
  const removeLabelIds = [...managed].filter((id) => !target.has(id) && before.labels.includes(id));

  if (addLabelIds.length > 0 || removeLabelIds.length > 0) {
    await deps.gmail.modifyMessageLabels(messageId, addLabelIds, removeLabelIds);
  }
  const after = addLabelIds.length > 0 || removeLabelIds.length > 0
    ? await deps.gmail.getMessage(messageId)
    : before;

  await deps.db.withUserScope(userId, async (session) => {
    await session.query(
      `update email_classifications
       set applied_category = $2, applied_labels = $3, applied_at = now(), labels = $3
       where user_id = $1 and message_id = $4`,
      [userId, row.category, after.labels, messageId],
    );
    await session.query(
      `insert into email_classification_events
         (user_id, message_id, thread_id, event_kind, from_category, to_category, from_labels,
          to_labels, sender, recipients, subject, confidence, model)
       values ($1, $2, $3, 'applied', $4, $5, $6, $7, $8, $9, $10, $11, $12)`,
      [
        userId,
        messageId,
        row.thread_id,
        row.category,
        row.category,
        before.labels,
        after.labels,
        row.sender,
        row.recipients,
        row.subject,
        row.confidence,
        row.model,
      ],
    );
  });

  return {
    messageId,
    category: row.category,
    added: addLabelIds.length,
    removed: removeLabelIds.length,
    labels: after.labels,
  };
}
