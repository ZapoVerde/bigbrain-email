/**
 * @file src/applyEmailClassificationTool.ts
 * @stamp 2026-10-28
 * @architectural-role IO Wrapper — applies one local classification to Gmail
 * @description
 * Explicit single-message apply: swaps Gmail category labels / the Orders and shipping label to
 * match the stored bucket. Never sends or deletes. The continuous sync loop will call the same
 * underlying apply function; this tool is for corrections and spot checks.
 *
 * @api-declaration createApplyEmailClassificationTool(db, gmail) — returns apply_email_classification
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
import { applyEmailClassification } from './apply/index.js';

export function createApplyEmailClassificationTool(
  db: PostgresClient,
  gmailForUser: (userId: string) => Promise<GmailClient | undefined>,
): RegisteredTool {
  return {
    definition: {
      name: 'apply_email_classification',
      description:
        'Apply one email\'s stored BigBrain bucket to Gmail: Primary, Social, Updates, or the custom Orders and shipping label. Explicit single-message action; never sends or deletes.',
      parameters: {
        type: 'object',
        properties: {
          message_id: { type: 'string', description: 'Gmail message id from search_email or the classifier results.' },
        },
        required: ['message_id'],
        additionalProperties: false,
      },
    },
    handler: async (args, ctx) => {
      const messageId =
        typeof args === 'object' && args !== null && typeof (args as { message_id?: unknown }).message_id === 'string'
          ? ((args as { message_id: string }).message_id).trim()
          : '';
      if (!messageId) throw new Error('apply_email_classification requires a non-empty message_id');
      const gmail = await gmailForUser(ctx.userId);
      if (!gmail) throw new Error('Gmail is not connected. Link it under Settings → Google first.');
      return applyEmailClassification({ db, gmail }, ctx.userId, messageId);
    },
  };
}
