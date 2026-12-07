/**
 * @file src/apply/index.ts
 * @stamp 2026-11-11
 * @architectural-role Pure Function — the package's public vocabulary for the Gmail write half
 * @description
 * The applier used to live in `orchestrator/src/orchestrator/emailApply/` behind a core façade
 * (`@bigbrain/orchestrator/email-apply`). It moved here with the classifier: a classification that
 * is not applied to Gmail is half a feature, and both halves are Email's.
 *
 * Types and model are pure, `apply` owns the Gmail write, and `reconcile` owns move detection and
 * the pending retry. This file only re-exports, so the tools and the sync loop keep importing the
 * same names from one path.
 *
 * Nothing is composed on purpose. Each entry point is one call with the caller's dependency bundle
 * and user id; a composer would add a layer without owning a decision.
 *
 * @api-declaration
 * ORDERS_AND_SHIPPING_LABEL, CYBER_AND_AI_LABEL — the custom Gmail label names
 * applyEmailClassification(deps, userId, messageId) — apply the current local bucket to Gmail
 * gmailBucketFor(category), bucketFromGmailLabels(labels, ordersLabelId, cyberLabelId) — bucket map
 * reconcileManualMoves(deps, userId, opts) — scan recent inbox mail, log manual label moves, and
 *   adopt them locally; never re-applies a category
 * applyPendingRecentEmailClassifications(deps, userId, opts) — retry recently unapplied rows
 * EmailApplyDeps, GmailBucket, EmailApplyResult, ManualMove, PendingApplyResult
 *
 * @contract
 *   assertions:
 *     purity:          pure re-export (the modules it names carry the behaviour)
 *     state_ownership: []
 *     external_io:     []
 */

export {
  ORDERS_AND_SHIPPING_LABEL,
  CYBER_AND_AI_LABEL,
  type EmailApplyDeps,
  type GmailBucket,
  type EmailApplyResult,
  type ManualMove,
  type PendingApplyResult,
} from './types.js';
export { gmailBucketFor, bucketFromGmailLabels } from './model.js';
export { applyEmailClassification } from './apply.js';
export {
  reconcileManualMoves,
  applyPendingRecentEmailClassifications,
} from './reconcile.js';
