# bigbrain-email

The Email package for bigBrain: read-only Gmail search and read, local model classification into six
buckets, label application, and reconciliation of moves a person made by hand.

It was extracted from the bigBrain repository and now lives on its own. bigBrain loads it as a
**drop-in package** — a linked checkout whose directory name matches the manifest id — so the host
repo no longer contains the code, a lockfile entry, *or the tables*. The host still compiles this
package's `ui/` into its own bundle at build time.

It owns both `email_classification*` tables, their RLS policies and their `table_ownership` rows, the
four `/v1/email/classifier` routes, the six chat tools, the five-minute sync loop, the email-spine
projection source, and the Email tab with its Extensions panel. An install that does not link this
checkout has none of that and no mail tables at all.

## What it does, and what it deliberately does not

Read and label only. It **never sends, deletes, or touches Spam/Trash**. Every handler resolves the
calling member's own Gmail client from their own encrypted refresh token, so one member's mailbox is
not reachable from another's session; the five-minute loop iterates connected members and gives each
their own classification rows.

Classification is a forced-schema call through a Decision Model, persisting one of six fixed buckets
— `important_direct`, `receipts_shipping`, `notifications`, `promotions`, `social`, `cyber_ai` — so
the stored vocabulary cannot drift. The prompt and model are per member, each falling back to an
install default and read fresh on every run.

The deliberate gap: classification produces a *bucket*, not an action. There is no structured
extraction into tasks, events or purchases, and no send/reply path.

## Working on it

```bash
npm install                                  # this repo's own dependencies
../bigBrain/scripts/link-dropin.sh . email   # symlink into bigBrain/plugins-ext/email
npm run check                                # tsc, server side
npm run build                                # dist/, which bigBrain loads
npm run verify                               # build plus the route fixtures
```

The link name matters: the loader, Vite's glob, `db/migrate.sh` and the UI verifier all key on
`plugins-ext/<id>`, and the manifest declares `id: 'email'`. Re-running the link is safe.
`npm install` here removes the `node_modules/@bigbrain/orchestrator` link the script creates, so link
*after* installing.

The UI has no separate build. bigBrain's Vite build globs `plugins-ext/*/ui/registry.ts` and its
tsconfig type-checks `plugins-ext/*/ui`, so a UI change needs a bigBrain rebuild/deploy even though
the source lives here.

## What this package owns

- **Schema.** `migrations/0001` creates both tables with their RLS policies and indexes, `0002`
  assigns `table_ownership` to `email` and seeds the setting/credential names it declares, and `0003`
  carries the table and column comments. They were bigBrain's `db/migrations/0060`–`0064` and the
  email rows of `0113`/`0119` until the package took them. `db/migrate.sh` scans
  `plugins-ext/*/migrations` alongside core's, so they apply on install and are recorded in the
  ledger under this package's id.
- **Deployment facts it does *not* own.** The Google OAuth client (`google_calendar_client_id` and
  the `google_calendar_client_secret` credential) is core's and shared with Calendar; this package
  only *reads* it. The per-member Gmail grant is `google_gmail_refresh_token` in `user_credentials`,
  which core's `/v1/me/integrations` performs the OAuth dance for and reports. `keyRegistry.ts`
  records that split so purging either package cannot remove a value the other still needs.
- **The projection source.** `src/projection/emailEvents.ts` registers `email.received` events and
  sender entities onto the event spine. It runs only while this package is enabled, which is why it
  needs no `to_regclass` guard — an enabled package always has its own table.

Uninstalling leaves the tables in place but owned by `email`, so `scripts/purge.sh email` removes the
capability cleanly. Disabling keeps the data and stops the tools, the routes and the loop.

## Licence

AGPL-3.0-only, matching bigBrain. This is a network service: if you run a modified version of this
package as part of a hosted bigBrain, §13 requires you to offer users the corresponding source.
