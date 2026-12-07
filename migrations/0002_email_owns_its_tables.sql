-- The Email package owns its two tables, and the setting names it declares.
--
-- Why
-- ---
-- `email_classifications` and `email_classification_events` were created by core's 0060-0064 and
-- seeded into `table_ownership` by core's 0119 with `plugin_id` null — claiming them as core. So
-- every install carried two email tables it had not asked for, and the catalogue said they were
-- not any package's to remove.
--
-- This migration is the other half of the move: the files that create them live here now, so the
-- ownership rows are written here too. `insert ... on conflict do update` rather than a plain
-- `update`, because on a fresh install core's 0119 no longer names these tables at all and an
-- `update` would hit zero rows and leave the purge with no ownership data. On an existing install
-- the rows are already there (0122 assigned them) and the upsert is a no-op.
--
-- --- purge_order ---
-- Both at 100. They reference each other by `message_id`, not by a foreign key, so either order
-- works; they are kept distinct only so a purge report names them separately.
--
-- --- The setting names ---
-- A package declares its settings on `info.config` and the boot reconciliation registers them
-- (orchestrator/keyRegistry.ts), so these rows are not strictly required. They are inserted anyway
-- for the same reason 0128 inserted them: a database inspected before its first boot should
-- already have a coherent registry, and a `user_credentials` write against an unregistered name
-- fails its foreign key. `on conflict do nothing` leaves the owner column alone, which
-- `reconcileRegistryOwners` corrects at boot if another package claimed the name first.
--
-- Apply by hand on an existing volume:
--   docker exec -i bigbrain-postgres psql -U bigbrain_admin -d bigbrain < migrations/0002_email_owns_its_tables.sql
-- Or, once the ledger exists:  db/migrate.sh apply

begin;

insert into table_ownership (table_name, plugin_id, purge_order, droppable) values
  ('email_classifications',       'email', 100, true),
  ('email_classification_events', 'email', 100, true)
on conflict (table_name) do update
  set plugin_id   = excluded.plugin_id,
      purge_order = excluded.purge_order,
      droppable   = excluded.droppable;

-- The deployment-wide default prompt a member inherits until they save their own.
insert into setting_keys (key, owner)
values ('email_classifier_default_prompt', 'email')
on conflict (key) do nothing;

-- The per-member prompt and model override, read and written by this package's Extensions panel.
insert into user_integration_setting_keys (key, owner)
values ('email_classifier_prompt', 'email'),
       ('email_classifier_decision_model_id', 'email')
on conflict (key) do nothing;

-- The Gmail grant. Core performs the OAuth dance and `/v1/me/integrations` reports and revokes it
-- (`keyRegistry.ts` records that as a core consumer), but the credential belongs to this package's
-- capability, so the row is declared here as well.
insert into user_credential_names (name, owner)
values ('google_gmail_refresh_token', 'email')
on conflict (name) do nothing;

commit;
