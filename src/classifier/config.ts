/**
 * @file src/classifier/config.ts
 * @stamp 2026-11-13
 * @architectural-role IO Wrapper — per-member classifier prompt and model configuration
 * @description
 * Reads and writes the caller's own classifier config in `user_integration_settings`, falling back
 * to the deployment default in `orchestrator_settings` and finally to the built-in prompt. The
 * classifier has always run per member (its sync loop iterates connected members and its route
 * passes the caller's id); this module is what makes the *configuration* match that, instead of one
 * workspace prompt silently classifying every member's inbox.
 *
 * `email_classifier_default_prompt` is the deployment default, seeded by migration from the prompt a
 * deployment had already configured. A member with no row inherits it; a member who saves their own
 * gets a row in `user_integration_settings`, which RLS scopes to them. Clearing the override (an
 * explicit reset, or saving exactly the default prompt) restores inheritance rather than writing a
 * copy that would stop following the default.
 *
 * `saveEmailClassifierConfig` validates before it writes: an empty or over-long prompt, or a model
 * id that does not exist, is rejected rather than persisted. `resolveModel` and `resolvePrompt` are
 * shared with the run path so the values actually used are the ones this configuration reports.
 *
 * @api-declaration
 * getEmailClassifierConfig(deps, userId) — effective prompt/model, the inherited default, and whether
 *   the member has overridden either
 * saveEmailClassifierConfig(deps, userId, body) — validates + persists this member's prompt/model,
 *   or clears an override
 * resolvePrompt(deps, userId) — the prompt a run should use
 * resolveModel(deps, userId, requestedId?) — the selected/first model for callers inside this feature
 *
 * @contract
 *   assertions:
 *     purity:          impure (Postgres reads, settings and per-member setting reads/writes)
 *     state_ownership: []
 *     external_io:     [Postgres]
 */

import { createDecisionModelStore, type DecisionModelRow } from '@bigbrain/orchestrator/decision-models';
import {
  DEFAULT_EMAIL_CLASSIFIER_PROMPT,
  type EmailClassifierConfig,
  type EmailClassifierConfigBody,
  type EmailClassifierDeps,
} from './types.js';

const PROMPT_KEY = 'email_classifier_prompt';
const MODEL_KEY = 'email_classifier_decision_model_id';
const DEFAULT_PROMPT_KEY = 'email_classifier_default_prompt';

/** The deployment default, which a member inherits until they save their own. */
async function workspaceDefaultPrompt(deps: EmailClassifierDeps): Promise<string> {
  return (await deps.settings.get(DEFAULT_PROMPT_KEY)) ?? DEFAULT_EMAIL_CLASSIFIER_PROMPT;
}

export async function resolvePrompt(deps: EmailClassifierDeps, userId: string): Promise<string> {
  const override = await deps.userIntegrationSettings.get(userId, PROMPT_KEY);
  return override ?? (await workspaceDefaultPrompt(deps));
}

export async function resolveModel(
  deps: EmailClassifierDeps,
  userId: string,
  requestedId?: string,
): Promise<{ models: DecisionModelRow[]; modelId: string | null; model: DecisionModelRow | undefined }> {
  const store = createDecisionModelStore(deps.db);
  const models = await store.list();
  const requestedConnectionId = requestedId
    ?? (await deps.userIntegrationSettings.get(userId, MODEL_KEY))
    ?? (await deps.settings.get('default_decision_model_id'))
    ?? null;
  const model = models.find((item) => item.id === requestedConnectionId) ?? models[0];
  return { models, modelId: model?.id ?? null, model };
}

export async function getEmailClassifierConfig(
  deps: EmailClassifierDeps,
  userId: string,
): Promise<EmailClassifierConfig> {
  const [{ models, modelId }, override, defaultPrompt, modelOverride] = await Promise.all([
    resolveModel(deps, userId),
    deps.userIntegrationSettings.get(userId, PROMPT_KEY),
    workspaceDefaultPrompt(deps),
    deps.userIntegrationSettings.get(userId, MODEL_KEY),
  ]);
  return {
    prompt: override ?? defaultPrompt,
    defaultPrompt,
    promptIsCustom: override !== undefined,
    modelId,
    modelIsCustom: modelOverride !== undefined,
    models,
    gmailConnected: Boolean(deps.gmail),
  };
}

export async function saveEmailClassifierConfig(
  deps: EmailClassifierDeps,
  userId: string,
  body: EmailClassifierConfigBody,
): Promise<EmailClassifierConfig> {
  if (body.resetPrompt === true) {
    await deps.userIntegrationSettings.delete(userId, PROMPT_KEY);
  } else if (body.prompt !== undefined) {
    const prompt = body.prompt.trim();
    if (!prompt) throw new Error('the classifier prompt cannot be empty');
    if (prompt.length > 20_000) throw new Error('the classifier prompt is too long (max 20,000 characters)');
    // Saving exactly the inherited prompt is a reset, not an override: it keeps following the
    // workspace default if that default is later edited, which is what "same as default" means.
    if (prompt === (await workspaceDefaultPrompt(deps))) {
      await deps.userIntegrationSettings.delete(userId, PROMPT_KEY);
    } else {
      await deps.userIntegrationSettings.set(userId, PROMPT_KEY, prompt);
    }
  }

  if (body.resetModel === true) {
    await deps.userIntegrationSettings.delete(userId, MODEL_KEY);
  } else if (body.modelId !== undefined) {
    const { models } = await resolveModel(deps, userId, body.modelId);
    if (!models.some((item) => item.id === body.modelId)) {
      throw new Error('that decision model does not exist');
    }
    await deps.userIntegrationSettings.set(userId, MODEL_KEY, body.modelId);
  }

  return getEmailClassifierConfig(deps, userId);
}
