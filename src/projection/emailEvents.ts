/**
 * @file src/projection/emailEvents.ts
 * @stamp 2026-11-16
 * @architectural-role IO Wrapper — email classifications into the event spine
 * @description
 * The Email package's contribution to the events + entities projection: one `email.received` event
 * per classified message, plus a sender entity resolved by exact email alias. Emails can be
 * deleted, so the pass prunes its own derived events afterwards — the spine mirrors today's sources
 * rather than accumulating rows no source explains. It never updates or deletes a source row.
 *
 * **Which senders earn a page.** Until 2026-11-16 every sender did, so a workspace's 12k of mail
 * produced 700 entities of which 357 existed only because a retailer sent a promotion — and 293
 * were role accounts (noreply@, info@, billing@) filed as people. Two rules now apply, and they are
 * deliberately separate concerns:
 *
 *   - **The event always projects; the subject link does not.** A promotions or social message is
 *     still something that happened, so it stays on the timeline. What it does not do is mint an
 *     entity, because a broadcast is not a party in the record — the definition in migration 0144
 *     says an entity is a party events happen to or about, and "the deployment received Temu's
 *     newsletter" is about no one. The event's `subject_entity_id` is null in that case, which is
 *     the same shape calendar events already use.
 *   - **A role account is an organisation, not a person.** `isAutomatedSender`
 *     (orchestrator/src/util/entityIdentity.ts) decides from the address, and the entity page
 *     branches on `kind`, so Cloudflare gets a service history rather than a last-contact date it
 *     could never have. That matches how the purchases source already treats a shop.
 *
 * The keep-set is the four categories a member would act on or keep a record of. `updates_junk` is
 * treated as noise because it is the legacy pre-split bucket whose own name says junk was in it; on
 * this deployment it has no rows left, and guessing either way would be worse than saying so.
 *
 * This read `email_classifications` from core, unguarded, before the pass that moved Email's tables
 * into its package. The dependency was real but harmless only by accident: disabling a package keeps
 * its tables, so a core read of the data still worked — which is exactly the kind of "works until a
 * purge" coupling that `docs/modularity.md` §12 lists rather than relies on.
 *
 * Now it is a registered source: `registerProjectionSources` contributes it only while the package is
 * enabled, so a disabled Email stops projecting and a purged Email leaves no core module pointing at
 * a dropped table.
 *
 * @api-declaration
 * projectEmail(session, userId) — email.received events and sender entities
 * emailClassifiedEventsSource — { id: 'email_classifications', pluginId: 'email', run }
 *
 * @contract
 *   assertions:
 *     purity:          impure (Postgres reads from sources, writes projection tables)
 *     state_ownership: []
 *     external_io:     [Postgres]
 */

import type { DbSession } from '@bigbrain/orchestrator/postgres';
import type { ProjectionSource } from '@bigbrain/orchestrator/projection-sources';
import { canonicalPersonName, isAutomatedSender, parseSender } from '@bigbrain/orchestrator/entity-identity';
import {
  boundPayloadText,
  resolveByAlias,
  upsertEvent,
  ZERO_COUNTS,
  type ProjectionCounts,
} from '@bigbrain/orchestrator/event-projection-store';

/** The categories whose sender earns a canonical entity. See the file header for why promotions,
 *  social and the legacy junk bucket are absent. */
const ENTITY_CATEGORIES = new Set([
  'important_direct',
  'receipts_shipping',
  'notifications',
  'cyber_ai',
]);

interface EmailSourceRow {
  message_id: string;
  sender: string;
  subject: string;
  category: string;
  needs_action: boolean;
  thread_id: string;
  received_at: string | null;
  classified_at: string;
}

export async function projectEmail(session: DbSession, userId: string): Promise<ProjectionCounts> {
  const rows = await session.query<EmailSourceRow>(
    `select message_id, sender, subject, category, needs_action, thread_id, received_at, classified_at
       from email_classifications
      where user_id = $1
      order by coalesce(received_at, classified_at), message_id`,
    [userId],
  );
  const counts = { ...ZERO_COUNTS };
  for (const row of rows) {
    const occurredAt = row.received_at ?? row.classified_at;
    const sender = parseSender(row.sender);
    let subjectEntityId: string | null = null;
    // The category gate: a broadcast keeps its event and loses its subject. The event is still what
    // happened; the sender is not a party the spine should remember.
    if (sender && ENTITY_CATEGORIES.has(row.category)) {
      const resolved = await resolveByAlias(session, userId, {
        kind: isAutomatedSender(sender.email) ? 'organisation' : 'person',
        canonicalName: canonicalPersonName(sender.displayName, sender.email),
        aliasKind: 'email',
        aliasValue: sender.email,
        source: 'email_classifications',
        sourceId: row.message_id,
        refineKindWhenUnclaimed: true,
      });
      subjectEntityId = resolved.entityId;
      counts.entities += 1;
      counts.aliases += 1;
    }
    await upsertEvent(session, userId, {
      kind: 'email.received',
      occurredAt,
      subjectEntityId,
      source: 'email_classifications',
      sourceId: row.message_id,
      title: row.subject,
      payload: {
        sender: boundPayloadText(row.sender),
        category: boundPayloadText(row.category, 100),
        needs_action: Boolean(row.needs_action),
        thread_id: boundPayloadText(row.thread_id, 500),
      },
    });
    counts.events += 1;
  }
  await pruneStaleEmailEvents(session, userId);
  await pruneUnlinkedEmailEntities(session, userId);
  return counts;
}

/**
 * Remove projected events whose source row no longer exists. The projection is a mirror, not an
 * append-only log: an email classification can be deleted. Without this pass those events stay
 * visible forever, which the live verify-entities check catches as `events > source rows`.
 *
 * The helper uses NOT EXISTS against the source table inside the caller's user-scoped transaction, so
 * it sees exactly the rows the projector just read and is a no-op when nothing is stale. It runs
 * after the upsert loop; a just-written event always has a matching source row.
 */
async function pruneStaleEmailEvents(session: DbSession, userId: string): Promise<void> {
  await session.query(
    `delete from events ev
      where ev.user_id = $1
        and ev.source = 'email_classifications'
        and not exists (
          select 1
            from email_classifications e
           where e.user_id = ev.user_id
             and e.message_id = ev.source_id
        )`,
    [userId],
  );
}

/**
 * Remove entities this pass stopped linking to.
 *
 * The gate above is only honest if the rows it used to produce go away: withholding a subject link
 * from a promotions message does not delete the entity that message created last week, so without
 * this the entity list keeps showing 358 empty pages for shops whose only mail was a newsletter.
 *
 * Deliberately narrow. It deletes an entity only when *all three* hold:
 *
 *   - nothing on the spine references it (`events.subject_entity_id`), across every source — not
 *     just email — so an entity a purchase or a calendar source still points at survives;
 *   - it has no alias from any other source, so a SEQTA contact, a merchant, or a member's own
 *     hand-made entity is never touched (`source = 'manual'` is the case that matters most);
 *   - it has never been touched by hand (`updated_at = created_at`), so a member who renamed it
 *     through `rename_entity` keeps the page even if its mail later reclassifies away;
 *   - therefore every alias it does have came from this file, which is what makes the deletion
 *     this pass's business rather than a global spine policy.
 *
 * Safe because the spine is derived: an entity that becomes eligible again is recreated by the next
 * projection, and its aliases cascade with it. The one irreversible thing the schema holds — a
 * member's correction — is exactly what the last two checks protect.
 */
async function pruneUnlinkedEmailEntities(session: DbSession, userId: string): Promise<void> {
  await session.query(
    `delete from entities e
      where e.user_id = $1
        and not exists (
          select 1 from events ev
           where ev.user_id = e.user_id and ev.subject_entity_id = e.entity_id
        )
        and not exists (
          select 1 from entity_aliases a
           where a.user_id = e.user_id
             and a.entity_id = e.entity_id
             and a.source <> 'email_classifications'
        )
        and e.updated_at = e.created_at`,
    [userId],
  );
}

/** The spine sees one entry; `pluginId` is what makes a disabled package's absence from the run
 *  visible rather than mysterious. */
export const emailClassifiedEventsSource: ProjectionSource = {
  id: 'email_classifications',
  pluginId: 'email',
  run: projectEmail,
};
