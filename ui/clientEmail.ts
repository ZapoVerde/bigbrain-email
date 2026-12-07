/**
 * @file ui/clientEmail.ts
 * @stamp 2026-11-13
 * @architectural-role IO Wrapper — email classifier config, results and run
 * @description
 * The read-only Gmail classification workspace's four routes. Configuration is a prompt plus a
 * decision-model id; results are the stored classifications; run is the one write that asks the
 * server to classify again. No Gmail API call happens in the browser.
 *
 * @api-declaration
 * getEmailClassifierConfig, saveEmailClassifierConfig, runEmailClassifier, getEmailClassifierResults
 *
 * @contract
 *   assertions:
 *     purity:          impure — every function performs an HTTP request
 *     state_ownership: []
 *     external_io:     [bigBrain orchestrator /v1 HTTP API via browser fetch]
 */

import { jsonRequest } from '@bigbrain/frontend/api/clientHttp';
import type { EmailCategory, EmailClassification, EmailClassifierConfig, EmailClassifierRunResult } from './api-types';

// Email workspace: read-only Gmail classification through the stored Decision Model.
export async function getEmailClassifierConfig(apiKey: string | null): Promise<EmailClassifierConfig> {
  return jsonRequest<EmailClassifierConfig>('/v1/email/classifier/config', apiKey);
}

export async function saveEmailClassifierConfig(
  apiKey: string | null,
  body: { prompt?: string; modelId?: string; resetPrompt?: boolean; resetModel?: boolean },
): Promise<EmailClassifierConfig> {
  return jsonRequest<EmailClassifierConfig>('/v1/email/classifier/config', apiKey, { method: 'POST', body });
}

export async function runEmailClassifier(
  apiKey: string | null,
  body: { query?: string; maxResults?: number; force?: boolean },
): Promise<EmailClassifierRunResult> {
  return jsonRequest<EmailClassifierRunResult>('/v1/email/classifier/run', apiKey, { method: 'POST', body });
}

export async function getEmailClassifierResults(
  apiKey: string | null,
  category?: EmailCategory,
  limit = 100,
): Promise<EmailClassification[]> {
  const params = new URLSearchParams();
  if (category) params.set('category', category);
  params.set('limit', String(limit));
  const body = await jsonRequest<{ results: EmailClassification[] }>(
    `/v1/email/classifier/results?${params.toString()}`,
    apiKey,
  );
  return body.results;
}
