/**
 * @file ui/api-types.ts
 * @stamp 2026-11-13
 * @architectural-role Pure Function — hand-written email-classifier response shapes
 * @description
 * The wire shapes for the Email workspace: the category vocabulary, the selectable decision
 * model, the classifier config, one classification row and a run's counts. The classifier
 * model reuses the admin decision-model provider vocabulary rather than defining a second one.
 *
 * Every shape below is hand-copied from the corresponding plugin tool handler's `return`
 * (the source file is noted above each type). `GET /v1/tools/openapi.json` reports every tool's
 * response schema as `{}` (orchestrator/src/server/openApiToolServer.ts), so there is no
 * machine-readable contract to generate these from: if a handler's return shape changes, this
 * module has to be updated by hand too — nothing else will catch the drift.
 *
 * @api-declaration
 * EmailCategory — the six buckets a message is classified into
 * EmailDecisionModel — one selectable decision model
 * EmailClassifierConfig — prompt, default prompt, chosen model and Gmail connection state
 * EmailClassification — one classified message row
 * EmailClassifierRunResult — per-run counts and errors
 *
 * @contract
 *   assertions:
 *     purity:          pure
 *     state_ownership: []
 *     external_io:     []
 */

import type { DecisionModelProviderKind } from '@bigbrain/frontend/api/types';

// orchestrator/src/orchestrator/emailClassifier.ts — Email workspace page.
export type EmailCategory = 'important_direct' | 'receipts_shipping' | 'notifications' | 'promotions' | 'social' | 'cyber_ai';

export interface EmailDecisionModel {
  id: string;
  name: string;
  provider: DecisionModelProviderKind;
  connectionId: string | null;
  connectionName: string | null;
  model: string;
  updatedAt: string;
}

export interface EmailClassifierConfig {
  prompt: string;
  defaultPrompt: string;
  promptIsCustom: boolean;
  modelId: string | null;
  modelIsCustom: boolean;
  models: EmailDecisionModel[];
  gmailConnected: boolean;
}

export interface EmailClassification {
  messageId: string;
  threadId: string;
  category: EmailCategory;
  confidence: number | null;
  needsAction: boolean;
  sender: string;
  subject: string;
  labels: string[];
  receivedAt: string | null;
  model: string | null;
  classifiedAt: string;
}

export interface EmailClassifierRunResult {
  classified: number;
  skipped: number;
  failed: number;
  counts: Record<EmailCategory, number>;
  errors: string[];
}
