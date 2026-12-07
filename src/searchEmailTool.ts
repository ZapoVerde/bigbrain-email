/**
 * @file src/searchEmailTool.ts
 * @stamp 2026-10-28
 * @architectural-role IO Wrapper — the search_email RegisteredTool
 * @description
 * Gmail search syntax, capped at 20 results. Returns subjects/from/date/snippets only — callers
 * use get_email when they need a body. Read-only; no send/modify tool exists.
 *
 * @api-declaration
 * createSearchEmailTool(client | undefined) — returns the search_email RegisteredTool
 *
 * @contract
 *   assertions:
 *     purity:          impure (network IO via client)
 *     state_ownership: []
 *     external_io:     [the Gmail API via client]
 */

import type { RegisteredTool } from '@bigbrain/orchestrator/tool-registry';
import type { GmailClient } from '@bigbrain/orchestrator/gmail';

const NOT_CONNECTED = 'Gmail is not connected. Open Settings, connect Gmail under the Google section, then try again.';

interface SearchEmailArgs {
  query: string;
  max_results?: number;
}

function isSearchEmailArgs(value: unknown): value is SearchEmailArgs {
  if (typeof value !== 'object' || value === null) return false;
  const v = value as Record<string, unknown>;
  if (typeof v.query !== 'string' || v.query.trim() === '') return false;
  if (v.max_results !== undefined && typeof v.max_results !== 'number') return false;
  return true;
}

type GmailForUser = (userId: string) => Promise<GmailClient | undefined>;

export function createSearchEmailTool(gmailForUser: GmailForUser): RegisteredTool {
  return {
    definition: {
      name: 'search_email',
      description:
        'Search the connected Gmail mailbox and return matching message summaries (sender, subject, date, snippet). Uses Gmail search syntax, e.g. "from:school", "subject:receipt", "newer_than:7d", "has:attachment". Read-only. Use get_email with a message id to read the full body.',
      parameters: {
        type: 'object',
        properties: {
          query: { type: 'string', description: 'Gmail search query.' },
          max_results: { type: 'number', description: 'Maximum results to return (default 10, capped at 20).' },
        },
        required: ['query'],
        additionalProperties: false,
      },
    },
    handler: async (args, ctx) => {
      // Resolved per caller: one member's mailbox is never reachable from another's session.
      const client = await gmailForUser(ctx.userId);
      if (!client) throw new Error(NOT_CONNECTED);
      if (!isSearchEmailArgs(args)) {
        throw new Error('search_email requires a non-empty query string; max_results must be a number when given');
      }
      const messages = await client.searchMessages(args.query.trim(), args.max_results);
      return { count: messages.length, messages };
    },
  };
}
