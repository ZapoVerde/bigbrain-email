/**
 * @file src/getEmailTool.ts
 * @stamp 2026-12-11
 * @architectural-role IO Wrapper — the get_email RegisteredTool
 * @description
 * Reads one message by id returned from search_email. Returns headers, a text body (HTML is
 * converted to Markdown, and the body is truncated by the Gmail client), and attachment metadata
 * including the attachment id — never attachment contents. Read-only; get_email_attachment does
 * the download and conversion.
 *
 * @api-declaration
 * createGetEmailTool(client | undefined) — returns the get_email RegisteredTool
 *
 * @contract
 *   assertions:
 *     purity:          impure (network IO via client)
 *     state_ownership: []
 *     external_io:     [the Gmail API via client]
 */

import type { RegisteredTool } from '@dibbler/orchestrator/tool-registry';
import type { GmailClient } from '@dibbler/orchestrator/gmail';

const NOT_CONNECTED = 'Gmail is not connected. Open Settings, connect Gmail under the Google section, then try again.';

interface GetEmailArgs {
  message_id: string;
}

function isGetEmailArgs(value: unknown): value is GetEmailArgs {
  if (typeof value !== 'object' || value === null) return false;
  const v = value as Record<string, unknown>;
  return typeof v.message_id === 'string' && v.message_id.trim() !== '';
}

type GmailForUser = (userId: string) => Promise<GmailClient | undefined>;

export function createGetEmailTool(gmailForUser: GmailForUser): RegisteredTool {
  return {
    definition: {
      name: 'get_email',
      description:
        'Read one Gmail message by its id (from search_email). Returns sender, recipients, subject, date, body text, and attachment names plus their attachment ids. Read-only; does not download attachment contents — use get_email_attachment for that. Does not change the message.',
      parameters: {
        type: 'object',
        properties: {
          message_id: { type: 'string', description: 'Gmail message id from search_email.' },
        },
        required: ['message_id'],
        additionalProperties: false,
      },
    },
    handler: async (args, ctx) => {
      const client = await gmailForUser(ctx.userId);
      if (!client) throw new Error(NOT_CONNECTED);
      if (!isGetEmailArgs(args)) {
        throw new Error('get_email requires a non-empty message_id string');
      }
      return client.getMessage(args.message_id.trim());
    },
  };
}
