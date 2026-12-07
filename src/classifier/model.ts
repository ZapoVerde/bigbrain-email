/**
 * @file src/classifier/model.ts
 * @stamp 2026-11-10
 * @architectural-role Pure Function — classifier derivation: questions, guards, row shaping
 * @description
 * Everything the classifier's IO wrappers need to turn a Gmail summary and a stored prompt into a
 * Decision Question, and to turn a database row back into the public shape. Deliberately free of
 * Gmail, Postgres and the LLM, so the wrappers keep their bodies to the call and the write.
 *
 * The category criteria live here, unexported, because they are part of the question the decision
 * model answers rather than part of the public vocabulary. They are fixed alongside the bucket
 * names so a prompt edit cannot quietly widen what a bucket means.
 *
 * @api-declaration
 * categoryQuestion(prompt) — the fixed six-way choice question
 * needsActionQuestion() — the reply-or-act yes/no asked alongside it
 * isEmailCategory(value) — narrows model output to a persisted bucket
 * stateFor(message) — the metadata-only view sent to the model (never the body)
 * receivedAtFor(message) — ISO timestamp, or null when Gmail's date is unparseable
 * localDay(date, timeZone) — en-CA calendar day in the workspace's zone
 * toClassificationRow(row) — snake_case database row to the public shape
 *
 * @contract
 *   assertions:
 *     purity:          pure (input in, derived output out; no IO)
 *     state_ownership: []
 *     external_io:     []
 */

import type { DecisionQuestion } from '@bigbrain/orchestrator/decision-models';
import type { GmailMessageSummary } from '@bigbrain/orchestrator/gmail';
import { EMAIL_CATEGORIES, type EmailCategory, type EmailClassificationRow } from './types.js';

/**
 * What each bucket means. **This is the only definition of the six buckets in the codebase.**
 *
 * It used to be defined twice — here and again, differently, in the built-in prompt this package
 * ships. `categoryQuestion` passes one as `instructions` and the other as `criteria`, so the model
 * was being handed two competing descriptions of the same word on every call and left to resolve
 * them. A deployment could also edit the prompt until it contradicted this table outright, silently,
 * with nothing to catch it.
 *
 * The prompt is therefore now about *how to decide* — the tie-breaks — and this table is about
 * *what each answer means*. A deployment overriding its default prompt customises judgement; it
 * cannot redefine a bucket, because the stored CHECK constraints would reject a category outside
 * `EMAIL_CATEGORIES` regardless.
 */
export const CATEGORY_CRITERIA: Record<EmailCategory, string> = {
  important_direct:
    'A person is writing to the recipient directly: a reply, a personal note, a request, or an invitation addressed to them. It is a real person on the other end, not a system — routine mail from someone who knows the recipient still belongs here.',
  receipts_shipping:
    'Order confirmations, receipts, invoices, shipping, delivery, and tracking updates.',
  notifications:
    'Automated account or service notifications that are not marketing and are not written by a person — for example "you have notifications pending" or a generic service notice.',
  promotions:
    'Marketing, newsletters, catalogues, retail offers, and other bulk promotional mail.',
  social: 'Social network notifications and digests.',
  cyber_ai:
    'Security, account, API usage, developer tooling, and AI-service messages — for example security alerts, cloud-provider service or security notices, key/usage/billing notices, and service messages from developer or AI tooling. This is service messaging, not marketing.',
};

export function categoryQuestion(prompt: string): DecisionQuestion {
  return {
    type: 'choice',
    instructions: prompt,
    criteria: CATEGORY_CRITERIA,
  };
}

export function needsActionQuestion(): DecisionQuestion {
  return {
    type: 'noul',
    instructions: 'Does this email require a reply or action from the recipient?',
  };
}

export function isEmailCategory(value: unknown): value is EmailCategory {
  return typeof value === 'string' && (EMAIL_CATEGORIES as readonly string[]).includes(value);
}

export function stateFor(message: GmailMessageSummary) {
  return {
    from: message.from,
    to: message.to,
    subject: message.subject,
    date: message.date,
    snippet: message.snippet,
    labels: message.labels,
  };
}

export function receivedAtFor(message: GmailMessageSummary): string | null {
  const date = new Date(message.date);
  return Number.isNaN(date.getTime()) ? null : date.toISOString();
}

export function localDay(date: string, timeZone: string): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date(date));
}

export interface ClassificationDbRow {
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
}

export function toClassificationRow(row: ClassificationDbRow): EmailClassificationRow {
  return {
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
  };
}
