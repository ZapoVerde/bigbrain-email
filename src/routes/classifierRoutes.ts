/**
 * @file src/routes/classifierRoutes.ts
 * @stamp 2026-11-13
 * @architectural-role IO Wrapper — the /v1/email/classifier surface
 * @description
 * Read/save the caller's classifier prompt and model, run a classification pass, and read the
 * stored results for the Email tab. The reasoning itself lives in orchestrator/emailClassifier.ts;
 * this module is the HTTP shape around it, plus the small dependency adaptor that hands the
 * classifier exactly the stores it needs.
 *
 * Every route is user-scoped by the caller resolved in httpServer.ts before dispatch; the run
 * route takes that id explicitly rather than reading anything from the body (bb_principles.md §4).
 * The config routes do the same: a member saves their own override, never the workspace's config,
 * and a member with no override inherits the deployment default. Results are bounded by the
 * classifier's own limit/day filters — this layer does not add a second pagination scheme.
 *
 * @api-declaration
 * handleEmailClassifierConfigGet(res, deps, userId) — GET /v1/email/classifier/config
 * handleEmailClassifierConfigSet(req, res, deps, userId) — POST /v1/email/classifier/config
 * handleEmailClassifierRun(req, res, deps, userId) — POST /v1/email/classifier/run
 * handleEmailClassifierResults(req, res, deps, userId) — GET /v1/email/classifier/results
 *
 * @contract
 *   assertions:
 *     purity:          impure (Postgres via the classifier, LLM classification on run, Gmail reads)
 *     state_ownership: []
 *     external_io:     [Postgres, LLM, Gmail API]
 */

import type { IncomingMessage, ServerResponse } from 'node:http';
import {
  EMAIL_CATEGORIES,
  getEmailClassifierConfig,
  listEmailClassifications,
  runEmailClassification,
  saveEmailClassifierConfig,
  type EmailCategory,
  type EmailClassifierDeps,
} from '../classifier/index.js';
import type { GmailClient } from '@bigbrain/orchestrator/gmail';
import type { UserIntegrationResolver } from '@bigbrain/orchestrator/user-integrations';
import type { OrchestratorSettingsStore } from '@bigbrain/orchestrator/settings';
import type { PostgresClient } from '@bigbrain/orchestrator/postgres';
import type { PluginSecrets } from '@bigbrain/orchestrator/plugin-secrets';
import type { LlmConnectionStore } from '@bigbrain/orchestrator/llm-connection-types';
import type { UserIntegrationSettingsStore } from '@bigbrain/orchestrator/user-integration-settings';
import { readJsonBody, sendJson } from '@bigbrain/orchestrator/http-utils';

/** The dependency contract for this family. Package-local, like every package's route deps: the
 *  classifier needs these stores plus the caller's own Gmail client, and nothing else. */
export interface EmailRouteDeps {
  db: PostgresClient;
  settings: OrchestratorSettingsStore;
  /** The package's secret capability: the decision model resolves the shared openrouter_api_key
   *  through it. Package-local, like every other store in this contract. */
  secrets: PluginSecrets;
  /** The caller's own prompt and model overrides. RLS scopes reads and writes to that member. */
  userIntegrationSettings: UserIntegrationSettingsStore;
  /** Optional because the classifier's Decision Model is: an install with no named LLM connections
   *  still classifies through the default provider, and the run path reports a clear error rather
   *  than crashing when there is neither. */
  llmConnections?: LlmConnectionStore;
  /** Resolves the caller's own Gmail client; another member's mailbox is never used. */
  userIntegrations: UserIntegrationResolver;
}

export function emailClassifierDeps(
  deps: EmailRouteDeps,
  gmail: GmailClient | undefined,
): EmailClassifierDeps {
  return {
    db: deps.db,
    settings: deps.settings,
    secrets: deps.secrets,
    userIntegrationSettings: deps.userIntegrationSettings,
    ...(deps.llmConnections ? { llmConnections: deps.llmConnections } : {}),
    gmail,
  };
}

export async function handleEmailClassifierConfigGet(
  res: ServerResponse,
  deps: EmailRouteDeps,
  userId: string,
): Promise<void> {
  const gmail = await deps.userIntegrations.gmail(userId);
  sendJson(res, 200, await getEmailClassifierConfig(emailClassifierDeps(deps, gmail), userId));
}

export async function handleEmailClassifierConfigSet(
  req: IncomingMessage,
  res: ServerResponse,
  deps: EmailRouteDeps,
  userId: string,
): Promise<void> {
  const raw = await readJsonBody(req);
  if (typeof raw !== 'object' || raw === null) {
    sendJson(res, 400, { error: 'expected { prompt?, modelId?, resetPrompt?, resetModel? }' });
    return;
  }
  const body = raw as Record<string, unknown>;
  if (body.prompt !== undefined && typeof body.prompt !== 'string') {
    sendJson(res, 400, { error: 'prompt must be a string' });
    return;
  }
  if (body.modelId !== undefined && (typeof body.modelId !== 'string' || body.modelId.length === 0)) {
    sendJson(res, 400, { error: 'modelId must be a non-empty string' });
    return;
  }
  if (body.resetPrompt !== undefined && typeof body.resetPrompt !== 'boolean') {
    sendJson(res, 400, { error: 'resetPrompt must be a boolean' });
    return;
  }
  if (body.resetModel !== undefined && typeof body.resetModel !== 'boolean') {
    sendJson(res, 400, { error: 'resetModel must be a boolean' });
    return;
  }
  try {
    // The Gmail client is only here so the returned config reports `gmailConnected` honestly; the
    // save itself does not use it. Without it, saving a prompt would make the UI say "Gmail not
    // connected" until the next reload.
    const gmail = await deps.userIntegrations.gmail(userId);
    sendJson(
      res,
      200,
      await saveEmailClassifierConfig(emailClassifierDeps(deps, gmail), userId, {
        prompt: body.prompt as string | undefined,
        modelId: body.modelId as string | undefined,
        resetPrompt: body.resetPrompt as boolean | undefined,
        resetModel: body.resetModel as boolean | undefined,
      }),
    );
  } catch (err) {
    sendJson(res, 400, { error: err instanceof Error ? err.message : String(err) });
  }
}

export async function handleEmailClassifierRun(
  req: IncomingMessage,
  res: ServerResponse,
  deps: EmailRouteDeps,
  userId: string,
): Promise<void> {
  const raw = await readJsonBody(req);
  if (typeof raw !== 'object' || raw === null) {
    sendJson(res, 400, { error: 'expected { query?: string, maxResults?: number, force?: boolean, day?: YYYY-MM-DD, timeZone?: string }' });
    return;
  }
  const body = raw as Record<string, unknown>;
  if (body.query !== undefined && typeof body.query !== 'string') {
    sendJson(res, 400, { error: 'query must be a string' });
    return;
  }
  if (body.maxResults !== undefined && (typeof body.maxResults !== 'number' || !Number.isFinite(body.maxResults))) {
    sendJson(res, 400, { error: 'maxResults must be a number' });
    return;
  }
  if (body.force !== undefined && typeof body.force !== 'boolean') {
    sendJson(res, 400, { error: 'force must be a boolean' });
    return;
  }
  if (body.day !== undefined && (typeof body.day !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(body.day))) {
    sendJson(res, 400, { error: 'day must be YYYY-MM-DD' });
    return;
  }
  if (body.timeZone !== undefined && typeof body.timeZone !== 'string') {
    sendJson(res, 400, { error: 'timeZone must be a string' });
    return;
  }
  try {
    const gmail = await deps.userIntegrations.gmail(userId);
    const result = await runEmailClassification(emailClassifierDeps(deps, gmail), userId, {
      query: body.query as string | undefined,
      maxResults: body.maxResults as number | undefined,
      force: body.force as boolean | undefined,
      day: body.day as string | undefined,
      timeZone: body.timeZone as string | undefined,
    });
    sendJson(res, 200, result);
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    const status = message.startsWith('Gmail is not connected') || message.startsWith('No Decision Model') ? 400 : 502;
    sendJson(res, status, { error: message });
  }
}

export async function handleEmailClassifierResults(
  req: IncomingMessage,
  res: ServerResponse,
  deps: EmailRouteDeps,
  userId: string,
): Promise<void> {
  const url = new URL(req.url ?? '', 'http://placeholder');
  const categoryRaw = url.searchParams.get('category');
  if (categoryRaw && !(EMAIL_CATEGORIES as readonly string[]).includes(categoryRaw)) {
    sendJson(res, 400, { error: `category must be one of ${EMAIL_CATEGORIES.join(', ')}` });
    return;
  }
  const limitRaw = Number(url.searchParams.get('limit') ?? '100');
  const dayRaw = url.searchParams.get('day');
  if (dayRaw && !/^\d{4}-\d{2}-\d{2}$/.test(dayRaw)) {
    sendJson(res, 400, { error: 'day must be YYYY-MM-DD' });
    return;
  }
  const results = await listEmailClassifications(
    deps.db,
    userId,
    categoryRaw as EmailCategory | undefined,
    Number.isFinite(limitRaw) ? limitRaw : 100,
    { day: dayRaw ?? undefined, timeZone: url.searchParams.get('timeZone') ?? undefined },
  );
  sendJson(res, 200, { results });
}
