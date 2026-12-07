/**
 * @file src/routes/emailRoutes.ts
 * @stamp 2026-11-13
 * @architectural-role Orchestrator — the email-classifier route definitions
 * @description
 * The /v1/email/classifier/* family. It moved into the package with the classifier it serves: these
 * four endpoints were core while the classifier and the poll loop were the package's, so turning
 * Email off removed the tools and left the tab pointing at four live routes. Declaring
 * `surfaces.routeFamilies: ['email']` and registering them here is what makes the checkbox mean
 * what it says.
 *
 * Auth is the host's: each handler asks `deps.authn` who this is, exactly as core does. The
 * package then supplies its own deps — the four stores it needs — which is why a package route
 * cannot reach the host's dependency bag at all.
 *
 * @api-declaration
 * emailRoutes() — the /v1/email/classifier family, taking the package's own deps
 *
 * @contract
 *   assertions:
 *     purity:          pure (route descriptors only)
 *     state_ownership: []
 *   external_io:       []
 */

import type { IncomingMessage } from 'node:http';
import type { PluginAuthn } from '@bigbrain/orchestrator/plugin-loader';
import { route, type Route } from '@bigbrain/orchestrator/route';
import { sendJson } from '@bigbrain/orchestrator/http-utils';
import {
  handleEmailClassifierConfigGet,
  handleEmailClassifierConfigSet,
  handleEmailClassifierResults,
  handleEmailClassifierRun,
  type EmailRouteDeps,
} from './classifierRoutes.js';

/** What the family needs from the host: identity, and nothing else. */
export interface EmailRouteContext {
  authn?: PluginAuthn;
}

async function resolveUser(req: IncomingMessage, context: EmailRouteContext): Promise<string | undefined> {
  return context.authn ? context.authn.resolveUserId(req) : undefined;
}

export function emailRoutes(deps: EmailRouteDeps, context: EmailRouteContext = {}): Route[] {
  return [
    route(
      (req) => req.url?.startsWith('/v1/email/classifier/'),
      async (req, res) => {
        const userId = await resolveUser(req, context);
        if (!userId) {
          sendJson(res, 401, { error: 'missing or unrecognized API key' });
          return;
        }
        const path = (req.url ?? '').split('?')[0];
        if (req.method === 'GET' && path === '/v1/email/classifier/config') {
          await handleEmailClassifierConfigGet(res, deps, userId);
          return;
        }
        if (req.method === 'POST' && path === '/v1/email/classifier/config') {
          await handleEmailClassifierConfigSet(req, res, deps, userId);
          return;
        }
        if (req.method === 'POST' && path === '/v1/email/classifier/run') {
          await handleEmailClassifierRun(req, res, deps, userId);
          return;
        }
        if (req.method === 'GET' && path === '/v1/email/classifier/results') {
          await handleEmailClassifierResults(req, res, deps, userId);
          return;
        }
        sendJson(res, 404, { error: 'not found' });
      },
    ),
  ];
}
