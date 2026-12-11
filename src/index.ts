/**
 * @file src/index.ts
 * @stamp 2026-12-11
 * @architectural-role IO Wrapper — plugin package entry point (read-only Gmail)
 * @description
 * The live Email Gateway (docs/spec.md §6.3): read-only Gmail search/read, one attachment download
 * per call through the host's shared file extractor, plus local LLM classification, five-minute
 * triage, label application, correction feedback/history, and manual-move reconciliation. It never
 * sends, deletes, or touches Spam/Trash.
 *
 * The Gmail grant is separate from Google Calendar even though both use the same Web OAuth client
 * id/secret (Settings: google_calendar_client_id / google_calendar_client_secret). Its refresh
 * token is per member in user_credentials (0099), so revoking one person's Gmail touches neither
 * another member's mailbox nor calendar sync. Every handler resolves the caller's own client —
 * there is no deployment-wide Gmail client any more.
 *
 * Tools are always registered; each handler returns a clear "not connected" error when the
 * refresh token is absent, so the model can tell the user what to do instead of the tool being
 * invisible with no explanation.
 *
 * @api-declaration
 * info — plugin identity
 * registerTools(deps) — returns [search_email, get_email, get_email_attachment]
 * startBackgroundJobs(deps) — the five-minute triage loop; returns a stop function so disabling
 *   the add-on stops it without restarting the process
 *
 * @contract
 *   assertions:
 *     purity:          impure (constructs tools that do network IO, starts a poll timer)
 *     state_ownership: [the triage timeout and interval]
 *     external_io:     [Postgres, via deps.credentials/deps.settings, before tool construction]
 */

import type { PluginDeps } from '@dibbler/orchestrator/plugin-loader';
import type { RegisteredTool } from '@dibbler/orchestrator/tool-registry';
import { log } from '@dibbler/orchestrator/logger';
import { runEmailClassification } from './classifier/index.js';
import { applyPendingRecentEmailClassifications, reconcileManualMoves } from './apply/index.js';
import type { Route } from '@dibbler/orchestrator/route';
import { emailRoutes } from './routes/emailRoutes.js';
import { emailClassifiedEventsSource } from './projection/emailEvents.js';
import type { ProjectionSource } from '@dibbler/orchestrator/projection-sources';
import { createSearchEmailTool } from './searchEmailTool.js';
import { createGetEmailTool } from './getEmailTool.js';
import { createGetEmailAttachmentTool } from './getEmailAttachmentTool.js';
import { createCorrectEmailClassificationTool } from './correctEmailClassificationTool.js';
import { createGetEmailClassificationHistoryTool } from './getEmailClassificationHistoryTool.js';
import { createApplyEmailClassificationTool } from './applyEmailClassificationTool.js';
import { createReconcileEmailMovesTool } from './reconcileEmailMovesTool.js';

export const info = {
  id: 'email',
  name: 'Email',
  description: 'Gmail search/read, attachment reading, plus local classification feedback and history (no sending).',
  config: [
    {
      key: 'email_classifier_default_prompt',
      kind: 'text',
      scope: 'household',
      label: 'Workspace default classifier prompt',
      help: 'What every member inherits until they save their own prompt. Seeded from the prompt this workspace had already configured.',
      // Hidden rather than readonly: the per-member form already shows the effective prompt and
      // says when it is inherited, so a second read-only copy here would only be noise.
      memberVisible: 'hidden',
    },
    {
      key: 'email_classifier_prompt',
      kind: 'text',
      scope: 'member',
      label: 'Your classifier prompt',
      help: 'Leave unset to use the deployment default. Saving the default back clears your override.',
      // The package's Extensions panel owns this control. Hiding the row stops the catalogue drawing
      // a read-only copy of a prompt that is thousands of characters long.
      memberVisible: 'hidden',
    },
    {
      key: 'email_classifier_decision_model_id',
      kind: 'text',
      scope: 'member',
      label: 'Your classifier model',
      help: 'Leave unset to use the deployment default model.',
      // The panel renders the model as a select; a generic text row would only show a UUID.
      memberVisible: 'hidden',
    },
    {
      key: 'google_gmail_refresh_token',
      kind: 'secret',
      scope: 'member',
      label: 'Gmail',
      help: 'Connects your own mailbox. Read and label only; bigBrain never sends mail.',
      write: 'custom',
    },
  ],
  version: '1.0.0',
  // Opted into the Settings checkbox: an install may not want this at all, or may want the
  // capability without its outside account (docs/modularity.md §1). Default-off.
  checkbox: true,
  surfaces: {
    tools: true,
    jobs: { disposable: false },
    // The four /v1/email/classifier endpoints. They were core until this pass, which is why the
    // Email tab used to open and show nothing useful with the add-on off (docs/modularity.md §12).
    routeFamilies: ['email'],
    views: [{ type: 'email' }],
  },
  // What a purge removes. Both tables are this package's — `email_classifications` is the current
  // judgement per message and `email_classification_events` is the append-only history — and they
  // outlive the package directory, so the manifest has to say so (docs/modularity.md §11).
  purge: { tables: ['email_classifications', 'email_classification_events'] },
  // The PluginInfo contract this package was written against. The loader refuses a package
  // whose declared apiVersion the host does not implement, with a message naming the field.
  apiVersion: '1',
};

/**
 * The classifier's HTTP surface. Auth is the caller's: each handler asks `deps.authn` who this is,
 * and the package supplies its own stores — so a package route never reaches HttpServerDeps.
 */
export async function registerRoutes(deps: PluginDeps): Promise<Route[]> {
  return emailRoutes(
    {
      db: deps.db,
      settings: deps.settings,
      secrets: deps.secrets,
      userIntegrationSettings: deps.userIntegrationSettings,
      userIntegrations: deps.userIntegrations,
      ...(deps.llmConnections ? { llmConnections: deps.llmConnections } : {}),
    },
    deps.authn ? { authn: deps.authn } : {},
  );
}

/** The event spine's view of this package: one event per classified message, plus its sender. It
 *  used to be a core source reading `email_classifications` unguarded; now it runs only while the
 *  package is enabled, so a disabled or purged Email leaves the spine with no mail to project. */
export async function registerProjectionSources(_deps: PluginDeps): Promise<ProjectionSource[]> {
  return [emailClassifiedEventsSource];
}

export async function registerTools(deps: PluginDeps): Promise<RegisteredTool[]> {
  // Per caller, never per process: the client is resolved from the invoking member's own
  // credential at call time, so one member's mailbox is not reachable from another's session.
  const gmailForUser = (userId: string) => deps.userIntegrations.gmail(userId);
  return [
    createSearchEmailTool(gmailForUser),
    createGetEmailTool(gmailForUser),
    createGetEmailAttachmentTool(gmailForUser),
    createCorrectEmailClassificationTool(),
    createGetEmailClassificationHistoryTool(),
    createApplyEmailClassificationTool(deps.db, gmailForUser),
    createReconcileEmailMovesTool(deps.db, gmailForUser),
  ];
}

const EMAIL_SYNC_INTERVAL_MS = 5 * 60_000;

/** Continuous read-only Gmail triage: every five minutes, adopt any manual bucket moves, classify
 *  unseen inbox mail, and apply the current bucket mapping. Never touches Spam/Trash; failures are
 *  logged and retried by the next pass. */
export async function startBackgroundJobs(deps: PluginDeps): Promise<() => void> {
  const connected = await deps.userCredentials.listUsersWith('google_gmail_refresh_token');
  if (connected.length === 0) {
    // Not fatal, and deliberately no early return: the tick re-reads the connected set, so a
    // member who connects after boot starts syncing without a restart.
    log.info('email: no member has connected Gmail yet — the sync loop will pick one up when they do');
  }

  let running = false;

  async function tick(): Promise<void> {
    if (running) return;
    running = true;
    try {
      // Every connected member, each through their own token and their own per-user
      // classification rows. A member with no grant is simply skipped.
      const users = await deps.userCredentials.listUsersWith('google_gmail_refresh_token');
      for (const userId of users) {
        const client = await deps.userIntegrations.gmail(userId);
        if (!client) continue;

        const classifierDeps = {
          db: deps.db,
          settings: deps.settings,
          secrets: deps.secrets,
          userIntegrationSettings: deps.userIntegrationSettings,
          llmConnections: deps.llmConnections,
          gmail: client,
        };
        const applyDeps = { db: deps.db, gmail: client };

        try {
          const manual = await reconcileManualMoves(applyDeps, userId, {
            query: 'in:inbox newer_than:2d',
            maxResults: 100,
          });
          if (manual.manualMoves > 0) log.info(`email sync (${userId}): adopted ${manual.manualMoves} manual move(s)`);
        } catch (err) {
          log.warn(`email sync (${userId}): manual-move reconcile failed`, err);
        }

        try {
          const run = await runEmailClassification(classifierDeps, userId, {
            query: 'in:inbox newer_than:1d',
            maxResults: 200,
            force: false,
          });
          if (run.classified > 0) log.info(`email sync (${userId}): classified ${run.classified} new message(s)`, run.counts);
        } catch (err) {
          log.warn(`email sync (${userId}): classification failed`, err);
        }

        try {
          const pending = await applyPendingRecentEmailClassifications(applyDeps, userId, {
            days: 2,
            limit: 100,
          });
          if (pending.applied > 0 || pending.failed > 0) {
            log.info(`email sync (${userId}): applied ${pending.applied}, skipped ${pending.skipped}, failed ${pending.failed}`, pending.errors);
          }
        } catch (err) {
          log.warn(`email sync (${userId}): apply failed`, err);
        }
      }
    } finally {
      running = false;
    }
  }

  const initial = setTimeout(() => {
    void tick();
  }, 15_000);
  initial.unref();
  const interval = setInterval(() => {
    void tick();
  }, EMAIL_SYNC_INTERVAL_MS);
  interval.unref();
  log.info('email: sync loop every 5 minute(s) across connected members');

  return () => {
    clearTimeout(initial);
    clearInterval(interval);
  };
}
