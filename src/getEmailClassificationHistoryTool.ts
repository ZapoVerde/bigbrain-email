/**
 * @file src/getEmailClassificationHistoryTool.ts
 * @stamp 2026-10-28
 * @architectural-role IO Wrapper — reads the append-only classification event log
 * @description
 * Traces a message's model classification, later corrections, and (once enabled) Gmail label
 * applications — the from/to category pairs, notes, prompt/model, and timestamps. Useful both for
 * answering "why is this in Updates?" and for learning from repeated feedback.
 *
 * @api-declaration createGetEmailClassificationHistoryTool() — returns get_email_classification_history
 *
 * @contract
 *   assertions:
 *     purity:          impure (Postgres via ctx.db)
 *     state_ownership: []
 *     external_io:     [Postgres]
 */

import type { RegisteredTool } from '@bigbrain/orchestrator/tool-registry';
import { listEmailClassificationHistoryInSession } from './classifier/index.js';

interface HistoryArgs {
  message_id?: string;
  subject?: string;
  limit?: number;
}

function isHistoryArgs(value: unknown): value is HistoryArgs {
  if (typeof value !== 'object' || value === null) return true;
  const v = value as Record<string, unknown>;
  if (v.message_id !== undefined && (typeof v.message_id !== 'string' || v.message_id === '')) return false;
  if (v.subject !== undefined && (typeof v.subject !== 'string' || v.subject === '')) return false;
  if (v.limit !== undefined && (typeof v.limit !== 'number' || !Number.isFinite(v.limit))) return false;
  return true;
}

export function createGetEmailClassificationHistoryTool(): RegisteredTool {
  return {
    definition: {
      name: 'get_email_classification_history',
      description:
        'Show the classification history for one email or subject: original category, every human correction (from → to), notes, model, and timestamps. Use this to trace feedback or explain why a message is in a bucket.',
      parameters: {
        type: 'object',
        properties: {
          message_id: { type: 'string', description: 'Gmail message id, for an exact trace.' },
          subject: { type: 'string', description: 'Subject text filter when no message id is available.' },
          limit: { type: 'number', description: 'Maximum events to return (default 100, max 500).' },
        },
        additionalProperties: false,
      },
    },
    handler: async (args, ctx) => {
      if (!isHistoryArgs(args)) {
        throw new Error('get_email_classification_history: message_id/subject must be non-empty strings and limit a number');
      }
      return {
        events: await listEmailClassificationHistoryInSession(ctx.db, ctx.userId, {
          messageId: args.message_id,
          subject: args.subject,
          limit: args.limit,
        }),
      };
    },
  };
}
