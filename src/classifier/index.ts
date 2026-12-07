/**
 * @file src/classifier/index.ts
 * @stamp 2026-11-11
 * @architectural-role Pure Function — the package's public vocabulary for its classifier
 * @description
 * The classifier used to live in `orchestrator/src/orchestrator/emailClassifier/` behind a core
 * façade (`@bigbrain/orchestrator/email-classifier`). It moved here when Email became a real
 * add-on: the tools, the classifier, the applier and the HTTP routes are one capability, so they
 * share one checkbox.
 *
 * This file is the same façade it replaced, one directory down — the internals still import
 * `./types.js` and `./config.js` directly, and callers inside the package import from here.
 *
 * Nothing is composed on purpose. A pass is one call to `runEmailClassification`; the caller already
 * has the user id and the dependency bundle, so a composer would add a layer without owning a
 * decision.
 *
 * @api-declaration
 * EMAIL_CATEGORIES, DEFAULT_EMAIL_CLASSIFIER_PROMPT, CATEGORY_CRITERIA
 * getEmailClassifierConfig(deps, userId) — the member's effective prompt/model, the inherited default,
 *   and whether either is an override
 * saveEmailClassifierConfig(deps, userId, body) — validates + persists that member's prompt/model, or
 *   clears an override
 * runEmailClassification(deps, userId, opts) — classifies unseen Gmail metadata, returns counts
 * listEmailClassifications(db, userId, category?, limit?, window?) — local results for the Email page
 * correctEmailClassification(db, userId, input) — records a human correction
 * correctEmailClassificationInSession(session, userId, input) — the same, on a scoped session
 * listEmailClassificationHistory(db, userId, filters?) — append-only event log
 * listEmailClassificationHistoryInSession(session, userId, filters?) — the same, scoped
 * EmailClassifierDeps, EmailClassifierConfig, EmailClassifierConfigBody, EmailClassificationRow,
 *   EmailClassificationRunResult, EmailFeedbackInput, EmailFeedbackCandidate, EmailFeedbackResult,
 *   EmailClassificationHistoryRow, EmailCategory, LegacyEmailCategory
 *
 * @contract
 *   assertions:
 *     purity:          pure re-export (the modules it names carry the behaviour)
 *     state_ownership: []
 *     external_io:     []
 */

export {
  EMAIL_CATEGORIES,
  DEFAULT_EMAIL_CLASSIFIER_PROMPT,
  type EmailCategory,
  type LegacyEmailCategory,
  type EmailClassifierDeps,
  type EmailClassifierConfig,
  type EmailClassifierConfigBody,
  type EmailClassificationRow,
  type EmailClassificationRunResult,
  type EmailFeedbackInput,
  type EmailFeedbackCandidate,
  type EmailFeedbackResult,
  type EmailClassificationHistoryRow,
} from './types.js';
export { getEmailClassifierConfig, saveEmailClassifierConfig } from './config.js';
export { runEmailClassification } from './run.js';
// The bucket definitions, exported so they are reachable as a fact rather than only as a side effect
// of building the question. `verify-email-routes.mjs` uses this to prove one definition exists.
export { CATEGORY_CRITERIA } from './model.js';
export {
  listEmailClassifications,
  listEmailClassificationHistoryInSession,
  listEmailClassificationHistory,
} from './list.js';
export { correctEmailClassificationInSession, correctEmailClassification } from './feedback.js';
