/**
 * @file src/correctEmailClassificationTool.ts
 * @stamp 2026-10-28
 * @architectural-role IO Wrapper — records a human correction to a local classification
 * @description
 * The feedback half of the classifier: when the user says an email belongs in a different bucket,
 * this updates the local category and appends a feedback event with the from/to pair, note, and a
 * snapshot of the message metadata. It never touches Gmail.
 *
 * @api-declaration createCorrectEmailClassificationTool() — returns correct_email_classification
 *
 * @contract
 *   assertions:
 *     purity:          impure (Postgres via ctx.db)
 *     state_ownership: []
 *     external_io:     [Postgres]
 */

import type { RegisteredTool } from '@bigbrain/orchestrator/tool-registry';
import {
  EMAIL_CATEGORIES,
  correctEmailClassificationInSession,
  type EmailCategory,
} from './classifier/index.js';

interface CorrectArgs {
  message_id?: string;
  subject?: string;
  category: string;
  note?: string;
}

function isCorrectArgs(value: unknown): value is CorrectArgs {
  if (typeof value !== 'object' || value === null) return false;
  const v = value as Record<string, unknown>;
  if (v.message_id !== undefined && (typeof v.message_id !== 'string' || v.message_id === '')) return false;
  if (v.subject !== undefined && (typeof v.subject !== 'string' || v.subject === '')) return false;
  if (typeof v.category !== 'string' || !(EMAIL_CATEGORIES as readonly string[]).includes(v.category)) return false;
  if (v.note !== undefined && typeof v.note !== 'string') return false;
  return v.message_id !== undefined || v.subject !== undefined;
}

export function createCorrectEmailClassificationTool(): RegisteredTool {
  return {
    definition: {
      name: 'correct_email_classification',
      description:
        'Record a manual correction to an email\'s local classification. Use when the user says an email belongs in a different bucket. Pass a message_id from search_email/classification results, or a distinctive subject; if a subject matches several messages the tool returns candidates instead of guessing. This only changes BigBrain\'s local category, never Gmail.',
      parameters: {
        type: 'object',
        properties: {
          message_id: { type: 'string', description: 'Gmail message id from search_email or the classification results.' },
          subject: { type: 'string', description: 'Distinctive subject text, used when no message id is available.' },
          category: {
            type: 'string',
            enum: [...EMAIL_CATEGORIES],
            description: 'The corrected local category.',
          },
          note: { type: 'string', description: 'Optional reason or context for the correction.' },
        },
        required: ['category'],
        additionalProperties: false,
      },
    },
    handler: async (args, ctx) => {
      if (!isCorrectArgs(args)) {
        throw new Error('correct_email_classification requires a message_id or subject, and a valid category');
      }
      const result = await correctEmailClassificationInSession(ctx.db, ctx.userId, {
        messageId: args.message_id,
        subject: args.subject,
        category: args.category as EmailCategory,
        note: args.note,
      });
      if (!result.corrected) return result;
      return {
        corrected: true,
        eventId: result.eventId,
        messageId: result.row.messageId,
        subject: result.row.subject,
        category: result.row.category,
      };
    },
  };
}
