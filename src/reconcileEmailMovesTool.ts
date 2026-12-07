/**
 * @file src/reconcileEmailMovesTool.ts
 * @stamp 2026-10-28
 * @architectural-role IO Wrapper — detects and logs manual Gmail moves
 * @description
 * Scans recent inbox messages, compares their current Gmail category/labels with what BigBrain
 * last applied (or classified), logs a 'manual' event, and adopts the human's choice. It never
 * re-applies a category, so manual moves are safe.
 *
 * @api-declaration createReconcileEmailMovesTool(db, gmail) — returns reconcile_email_moves
 *
 * @contract
 *   assertions:
 *     purity:          impure (Gmail API, Postgres)
 *     state_ownership: []
 *     external_io:     [Gmail API, Postgres]
 */

import type { RegisteredTool } from '@bigbrain/orchestrator/tool-registry';
import type { PostgresClient } from '@bigbrain/orchestrator/postgres';
import type { GmailClient } from '@bigbrain/orchestrator/gmail';
import { reconcileManualMoves } from './apply/index.js';

export function createReconcileEmailMovesTool(
  db: PostgresClient,
  gmailForUser: (userId: string) => Promise<GmailClient | undefined>,
): RegisteredTool {
  return {
    definition: {
      name: 'reconcile_email_moves',
      description:
        'Check recent inbox emails for manual Gmail category moves, record them in the classification history, and adopt the human choice. Does not re-apply any category.',
      parameters: {
        type: 'object',
        properties: {
          query: { type: 'string', description: 'Gmail search query (default: in:inbox newer_than:30d).' },
          max_results: { type: 'number', description: 'Maximum messages to check (default 200, max 500).' },
        },
        additionalProperties: false,
      },
    },
    handler: async (args, ctx) => {
      const gmail = await gmailForUser(ctx.userId);
      if (!gmail) throw new Error('Gmail is not connected. Link it under Settings → Google first.');
      const value = typeof args === 'object' && args !== null ? (args as Record<string, unknown>) : {};
      const query = typeof value.query === 'string' ? value.query : undefined;
      const maxResults = typeof value.max_results === 'number' ? value.max_results : undefined;
      return reconcileManualMoves({ db, gmail }, ctx.userId, { query, maxResults });
    },
  };
}
