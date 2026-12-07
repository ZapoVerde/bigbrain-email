/**
 * @file src/classifier/run.ts
 * @stamp 2026-11-13
 * @architectural-role IO Wrapper — a Gmail classification pass
 * @description
 * Fetches recent Gmail metadata (never the body), asks the Decision Model the two fixed questions
 * for each unseen message, and upserts both the current row and an append-only 'classified'
 * event. A message that fails is counted and logged, not allowed to abort the pass.
 *
 * The stored prompt is passed through unchanged; the questions and their criteria are built by
 * model.ts so the buckets cannot drift. This module only sequences the external calls. It never
 * moves, labels, or deletes anything in Gmail — applying a bucket is emailApply.ts's half.
 *
 * @api-declaration
 * runEmailClassification(deps, userId, opts) — fetches recent Gmail, classifies unseen messages,
 *   upserts email_classifications + events, returns counts, errors and the classified ids
 *
 * @contract
 *   assertions:
 *     purity:          impure (Gmail API, Decision API, Postgres)
 *     state_ownership: []
 *     external_io:     [Gmail API, OpenRouter Decisions API, Postgres]
 */

import { createDecisionModelProvider } from '@bigbrain/orchestrator/decision-models';
import { runWithCallContext } from '@bigbrain/orchestrator/llm-call-context';
import { log } from '@bigbrain/orchestrator/logger';
import { resolveModel, resolvePrompt } from './config.js';
import {
  categoryQuestion,
  isEmailCategory,
  localDay,
  needsActionQuestion,
  receivedAtFor,
  stateFor,
} from './model.js';
import {
  type EmailCategory,
  type EmailClassificationRunResult,
  type EmailClassifierDeps,
} from './types.js';

export async function runEmailClassification(
  deps: EmailClassifierDeps,
  userId: string,
  options: { query?: string; maxResults?: number; force?: boolean; day?: string; timeZone?: string } = {},
): Promise<EmailClassificationRunResult> {
  if (!deps.gmail) {
    throw new Error('Gmail is not connected. Link it under Settings → Google first.');
  }
  const { model } = await resolveModel(deps, userId);
  if (!model) {
    throw new Error('No Decision Model is configured. Apply the decision_models migration or add a Luna row.');
  }
  const provider = await createDecisionModelProvider(
    { id: model.id, name: model.name, provider: model.provider, connectionId: model.connectionId, model: model.model },
    { credentials: deps.secrets, llmConnections: deps.llmConnections, db: deps.db, settings: deps.settings },
  );
  const prompt = await resolvePrompt(deps, userId);
  const query = options.query?.trim() || 'in:inbox newer_than:7d';
  const maxResults = Math.min(Math.max(Math.trunc(options.maxResults ?? 30), 1), 500);

  const messages = await deps.gmail.searchMessagesForSync(query, maxResults);
  const filtered = options.day
    ? messages.filter((message) => localDay(message.date, options.timeZone ?? 'UTC') === options.day)
    : messages;
  const ids = filtered.map((message) => message.id);
  const existing = ids.length
    ? await deps.db.withUserScope(userId, (session) =>
        session.query<{ message_id: string; category: EmailCategory }>(
          'select message_id, category from email_classifications where user_id = $1 and message_id = any($2)',
          [userId, ids],
        ),
      )
    : [];
  const existingCategories = new Map(existing.map((row) => [row.message_id, row.category]));
  const existingIds = new Set(existingCategories.keys());
  const toClassify = options.force ? filtered : filtered.filter((message) => !existingIds.has(message.id));

  const counts: Record<EmailCategory, number> = {
    important_direct: 0,
    receipts_shipping: 0,
    notifications: 0,
    promotions: 0,
    social: 0,
    cyber_ai: 0,
  };
  const errors: string[] = [];
  const classifiedIds: string[] = [];
  let classified = 0;

  for (const message of toClassify) {
    try {
      const result = await runWithCallContext({ taskId: 'email-classifier', kind: 'system', userId }, () => provider.decide({
        state: stateFor(message),
        questions: {
          category: categoryQuestion(prompt),
          needs_action: needsActionQuestion(),
        },
      }));
      const answer = result.answers.category;
      if (!answer || answer.type !== 'choice' || !isEmailCategory(answer.choice)) {
        throw new Error('model returned no valid category');
      }
      const needsAnswer = result.answers.needs_action;
      const needsAction = needsAnswer?.type === 'noul' ? needsAnswer.noul >= 0.5 : false;
      const confidence =
        answer.type === 'choice' && typeof answer.confidence === 'number' ? answer.confidence : null;
      const previousCategory = existingCategories.get(message.id) ?? null;

      await deps.db.withUserScope(userId, async (session) => {
        await session.query(
          `insert into email_classifications
             (user_id, message_id, thread_id, category, confidence, needs_action, sender, recipients, subject, labels, received_at, model, classified_at)
           values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, now())
           on conflict (user_id, message_id) do update set
             thread_id = excluded.thread_id,
             category = excluded.category,
             confidence = excluded.confidence,
             needs_action = excluded.needs_action,
             sender = excluded.sender,
             recipients = excluded.recipients,
             subject = excluded.subject,
             labels = excluded.labels,
             received_at = excluded.received_at,
             model = excluded.model,
             classified_at = now()`,
          [
            userId,
            message.id,
            message.threadId,
            answer.choice,
            confidence,
            needsAction,
            message.from,
            message.to,
            message.subject,
            message.labels,
            receivedAtFor(message),
            result.model,
          ],
        );
        await session.query(
          `insert into email_classification_events
             (user_id, message_id, thread_id, event_kind, from_category, to_category, from_labels,
              sender, recipients, subject, confidence, model, prompt)
           values ($1, $2, $3, 'classified', $4, $5, $6, $7, $8, $9, $10, $11, $12)`,
          [
            userId,
            message.id,
            message.threadId,
            previousCategory,
            answer.choice,
            message.labels,
            message.from,
            message.to,
            message.subject,
            confidence,
            result.model,
            prompt,
          ],
        );
      });
      counts[answer.choice] += 1;
      classifiedIds.push(message.id);
      classified += 1;
    } catch (err) {
      const messageText = err instanceof Error ? err.message : String(err);
      errors.push(`${message.subject}: ${messageText}`);
      log.warn(`email classifier failed for message ${message.id}: ${messageText}`);
    }
  }

  return {
    classified,
    skipped: filtered.length - toClassify.length,
    failed: errors.length,
    counts,
    errors: errors.slice(0, 10),
    classifiedIds,
  };
}
