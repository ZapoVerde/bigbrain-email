-- The table and column comments for the two Email tables.
--
-- These were in core's 0119_table_metadata.sql, which is where every table comment lived when the
-- schema was core's. They are facts about this package, so they moved with the tables — the same
-- split bigbrain-seqta made when it took the sixteen `seqta_*` comments into its own 0012.
--
-- Kept separate from 0001 so that file reads as the schema and this one as its documentation, and
-- so a re-run of 0001 on an existing volume does not touch comments that are already correct.
--
-- Apply by hand on an existing volume:
--   docker exec -i bigbrain-postgres psql -U bigbrain_admin -d bigbrain < migrations/0003_email_table_comments.sql
-- Or, once the ledger exists:  db/migrate.sh apply

begin;

comment on table email_classifications is
  'One row per classified message, keyed on (user_id, message_id). Applied labels are recorded separately so a human move is distinguishable from a model one.';

comment on column email_classifications.applied_category is
  'What was actually pushed to Gmail, as distinct from what was classified. The pair is what lets reconciliation tell a model move from a human one.';

comment on column email_classifications.needs_action is
  'The model''s judgement that this message wants a reply or a task. Informational; nothing auto-creates work from it.';

comment on table email_classification_events is
  'An append-only trail of classifier applications and human corrections, which is what lets reconciliation adopt a person''s move instead of fighting it.';

comment on column email_classification_events.event_kind is
  'applied or corrected — whether the model applied a bucket, or a person overrode it. This is what lets reconciliation adopt a person''s move instead of fighting it.';

commit;
