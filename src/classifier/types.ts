/**
 * @file src/classifier/types.ts
 * @stamp 2026-11-13
 * @architectural-role Pure Function — the classifier's public vocabulary
 * @description
 * The six fixed buckets, the deployment default prompt, and the shapes shared by the classifier's
 * config, results, feedback and history surfaces. Nothing here reads, writes or decides anything:
 * the vocabulary is fixed here precisely so the persisted values cannot drift when the
 * implementation is split across files.
 *
 * The prompt each member actually uses is three tiers: their own override in
 * `user_integration_settings`, else the deployment default, else the constant below. The default is
 * data, not logic. Changing it changes what every member inherits until they save their own, but
 * the category set around it must not change without a migration.
 *
 * @api-declaration
 * EMAIL_CATEGORIES, EmailCategory, LegacyEmailCategory, DEFAULT_EMAIL_CLASSIFIER_PROMPT
 *   (the default *judgement* text — the bucket definitions are CATEGORY_CRITERIA in model.ts)
 * EmailClassifierDeps — the stores a classifier call needs, including an optional Gmail client
 * EmailClassifierConfig / EmailClassifierConfigBody — config read and write shapes
 * EmailClassificationRow / EmailClassificationRunResult — results of a read or a run
 * EmailFeedbackInput / EmailFeedbackCandidate / EmailFeedbackResult — correction shapes
 * EmailClassificationHistoryRow — one append-only event-log row
 *
 * @contract
 *   assertions:
 *     purity:          pure (constants and type declarations only)
 *     state_ownership: []
 *     external_io:     []
 */

import type { DecisionModelRow } from '@bigbrain/orchestrator/decision-models';
import type { GmailClient } from '@bigbrain/orchestrator/gmail';
import type { PostgresClient } from '@bigbrain/orchestrator/postgres';
import type { OrchestratorSettingsStore } from '@bigbrain/orchestrator/settings';
import type { LlmConnectionStore } from '@bigbrain/orchestrator/llm-connection-types';
import type { UserIntegrationSettingsStore } from '@bigbrain/orchestrator/user-integration-settings';

export const EMAIL_CATEGORIES = ['important_direct', 'receipts_shipping', 'notifications', 'promotions', 'social', 'cyber_ai'] as const;
export type EmailCategory = (typeof EMAIL_CATEGORIES)[number];
/** Historical events may still carry the pre-split category. */
export type LegacyEmailCategory = EmailCategory | 'updates_junk';

/**
 * The prompt a deployment starts with, before anyone customises it.
 *
 * It deliberately does **not** restate what each bucket means. Those definitions live in
 * `CATEGORY_CRITERIA` (classifier/model.ts) and are sent as the question's `criteria` on every call;
 * this text is the `instructions` half, so it is about how to choose between two plausible answers.
 * Duplicating the definitions here is what previously let the two disagree — and what let a
 * deployment edit one without the other.
 *
 * Keep it generic. An install whose mail has a particular shape (a school, a business, a shared
 * household) sets `email_classifier_default_prompt` to say so; shipping one organisation's
 * vocabulary as the universal default makes the package read as somebody's personal configuration.
 */
export const DEFAULT_EMAIL_CLASSIFIER_PROMPT = `Classify the email in "state" into exactly one bucket. Use the sender, subject, snippet, and Gmail labels.

How to choose:
- Decide from who sent it and why, not from how urgent it sounds. Urgency, importance, or a need to act never decide the bucket on their own.
- Only choose important_direct when a specific person is deliberately communicating with or sharing something with the recipient. Bulk mail that happens to be important is still bulk mail.
- When torn between important_direct and another bucket, ask whether a person would notice or mind being misfiled out of the inbox. If they would, choose important_direct.`;


import type { PluginSecrets } from '@bigbrain/orchestrator/plugin-secrets';

export interface EmailClassifierDeps {
  db: PostgresClient;
  /** The package's own secret capability, not the deployment store: the decision model resolves the
   *  shared openrouter_api_key through it, which is deployment infrastructure rather than a grant. */
  secrets: PluginSecrets;
  settings: OrchestratorSettingsStore;
  /** Per-member non-secret config. The prompt and model override live here, scoped to the caller by
   *  RLS; a missing row means "inherit the deployment default", never "use someone else's value". */
  userIntegrationSettings: UserIntegrationSettingsStore;
  llmConnections?: LlmConnectionStore;
  gmail: GmailClient | undefined;
}

export interface EmailClassifierConfig {
  prompt: string;
  defaultPrompt: string;
  /** True when this member has saved their own prompt; false means they inherit the deployment default. */
  promptIsCustom: boolean;
  modelId: string | null;
  /** True when this member picked a model; false means they inherit the deployment default model. */
  modelIsCustom: boolean;
  models: DecisionModelRow[];
  gmailConnected: boolean;
}

export interface EmailClassifierConfigBody {
  prompt?: string;
  modelId?: string;
  /** Clear this member's prompt override, so the deployment default applies again. */
  resetPrompt?: boolean;
  /** Clear this member's model override, so the deployment default model applies again. */
  resetModel?: boolean;
}

export interface EmailClassificationRow {
  messageId: string;
  threadId: string;
  category: EmailCategory;
  confidence: number | null;
  needsAction: boolean;
  sender: string;
  recipients: string;
  subject: string;
  labels: string[];
  receivedAt: string | null;
  model: string | null;
  classifiedAt: string;
}

export interface EmailClassificationRunResult {
  classified: number;
  skipped: number;
  failed: number;
  counts: Record<EmailCategory, number>;
  errors: string[];
  classifiedIds: string[];
}

export interface EmailFeedbackInput {
  messageId?: string;
  subject?: string;
  category: EmailCategory;
  note?: string;
}

export interface EmailFeedbackCandidate {
  messageId: string;
  subject: string;
  sender: string;
  category: EmailCategory;
  receivedAt: string | null;
}

export type EmailFeedbackResult =
  | { corrected: true; eventId: string; row: EmailClassificationRow }
  | { corrected: false; candidates: EmailFeedbackCandidate[] };

export interface EmailClassificationHistoryRow {
  id: string;
  messageId: string;
  threadId: string;
  eventKind: 'classified' | 'feedback' | 'applied' | 'manual';
  fromCategory: LegacyEmailCategory | null;
  toCategory: LegacyEmailCategory | null;
  fromLabels: string[];
  toLabels: string[];
  sender: string;
  recipients: string;
  subject: string;
  confidence: number | null;
  model: string | null;
  note: string | null;
  createdAt: string;
}
