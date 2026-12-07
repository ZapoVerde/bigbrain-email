/**
 * @file src/apply/types.ts
 * @stamp 2026-11-10
 * @architectural-role Pure Function — the email-apply public vocabulary
 * @description
 * The two custom label names and the shapes shared by the Gmail apply, reconcile and pending-apply
 * paths. Nothing here reads, writes or decides anything: the label strings are fixed here so an
 * accidental edit in one module cannot change the labels a message is filed under, and the shapes
 * are fixed here so the split modules and the package's callers agree on what a result looks like.
 *
 * @api-declaration
 * ORDERS_AND_SHIPPING_LABEL, CYBER_AND_AI_LABEL — the custom Gmail label names
 * EmailApplyDeps — the stores a write or reconcile pass needs, including an optional Gmail client
 * GmailBucket — the four Gmail category tabs a message can sit in
 * EmailApplyResult — what one applied classification changed
 * ManualMove — one detected human move, for the reconcile report
 * PendingApplyResult — counts from applying the recent unapplied classifications
 *
 * @contract
 *   assertions:
 *     purity:          pure (constants and type declarations only)
 *     state_ownership: []
 *     external_io:     []
 */

import type { GmailClient } from '@bigbrain/orchestrator/gmail';
import type { PostgresClient } from '@bigbrain/orchestrator/postgres';
import type { EmailCategory } from '../classifier/types.js';

export const ORDERS_AND_SHIPPING_LABEL = 'Orders and shipping';
export const CYBER_AND_AI_LABEL = 'Cyber and AI';

export interface EmailApplyDeps {
  db: PostgresClient;
  gmail: GmailClient | undefined;
}

export type GmailBucket = 'primary' | 'updates' | 'promotions' | 'social';

export interface EmailApplyResult {
  messageId: string;
  category: EmailCategory;
  added: number;
  removed: number;
  labels: string[];
}

export interface ManualMove {
  messageId: string;
  subject: string;
  from: EmailCategory;
  to: EmailCategory;
}

export interface PendingApplyResult {
  applied: number;
  skipped: number;
  failed: number;
  errors: string[];
}
