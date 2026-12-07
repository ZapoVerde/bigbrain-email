-- The two Email tables, as they exist after core migrations 0060-0064 and 0128.
--
-- Why one file rather than five
-- -----------------------------
-- These tables were core's: `0060_decision_models_email_classifier.sql` created
-- `email_classifications`, and `0061`-`0064` added the event trail, the applied-state columns and
-- three successive widenings of the category vocabulary. That history is five steps because a live
-- database had to be migrated in place, five times. A fresh install does not: it wants the end
-- state, and replaying the journey would only mean reading four files to learn what one table
-- looks like.
--
-- The vocabulary below is therefore the *current* one — six buckets, with `updates_junk` retained
-- in the event trail's checks because historical rows still carry it (0064 split that bucket into
-- `notifications` and `promotions` and deliberately kept the old value truthful in the audit log).
--
-- --- What this package owns ---
-- Both tables, entirely. `io/eventProjectionSources/email.ts` was the last core→package table read
-- and it became a registered projection source when the routes moved (0122); the projection now
-- runs only while this package is enabled. Nothing in core selects from either table.
--
-- --- RLS ---
-- Both are `FORCE ROW LEVEL SECURITY` with the standard `user_scoped` policy, so a member reads
-- only their own rows and even the table owner is subject to the policy. `app_current_user_id()`
-- is core's (migration 0002) and is not this package's to define.
--
-- --- purge_order ---
-- `email_classification_events` is an append-only history whose rows reference messages by
-- `message_id`, not by a foreign key, so there is no dependency between the two tables to encode.
-- Both stay at 100 and either order is safe.
--
-- Apply by hand on an existing volume:
--   docker exec -i bigbrain-postgres psql -U bigbrain_admin -d bigbrain < migrations/0001_email_tables.sql
-- Or, once the ledger exists:  db/migrate.sh apply

begin;

create table if not exists email_classifications (
  user_id          uuid not null references users(user_id) on delete cascade,
  message_id       text not null,
  thread_id        text not null,
  category         text not null check (category in (
                     'important_direct', 'receipts_shipping', 'notifications',
                     'promotions', 'social', 'cyber_ai')),
  confidence       numeric(5, 4),
  needs_action     boolean not null default false,
  sender           text not null,
  subject          text not null,
  labels           text[] not null default '{}',
  received_at      timestamptz,
  model            text,
  classified_at    timestamptz not null default now(),
  -- Added by 0061 and 0062: who else was on the message, and what was actually pushed to Gmail.
  -- `applied_*` is the pair that lets reconciliation tell a model move from a human one.
  recipients       text not null default '',
  applied_category text check (applied_category is null or applied_category in (
                     'important_direct', 'receipts_shipping', 'notifications',
                     'promotions', 'social', 'cyber_ai')),
  applied_labels   text[] not null default '{}',
  applied_at       timestamptz,
  primary key (user_id, message_id)
);

create index if not exists email_classifications_user_category_idx
  on email_classifications (user_id, category, classified_at desc);

alter table email_classifications enable row level security;
alter table email_classifications force row level security;
drop policy if exists user_scoped on email_classifications;
create policy user_scoped on email_classifications
  using (user_id = app_current_user_id())
  with check (user_id = app_current_user_id());
grant select, insert, update, delete on email_classifications to bigbrain_app;

-- The audit trail: every model classification, every human correction, every applied label write,
-- and every manual move adopted. `from_*` is null on a first classification, which is why both
-- category columns admit null.
create table if not exists email_classification_events (
  id            uuid primary key default gen_random_uuid(),
  user_id       uuid not null references users(user_id) on delete cascade,
  message_id    text not null,
  thread_id     text not null,
  event_kind    text not null check (event_kind in ('classified', 'feedback', 'applied', 'manual')),
  from_category text check (from_category is null or from_category in (
                  'important_direct', 'receipts_shipping', 'updates_junk', 'notifications',
                  'promotions', 'social', 'cyber_ai')),
  to_category   text check (to_category is null or to_category in (
                  'important_direct', 'receipts_shipping', 'updates_junk', 'notifications',
                  'promotions', 'social', 'cyber_ai')),
  from_labels   text[] not null default '{}',
  to_labels     text[] not null default '{}',
  sender        text not null,
  recipients    text not null default '',
  subject       text not null,
  confidence    numeric(5, 4),
  model         text,
  prompt        text,
  note          text,
  created_at    timestamptz not null default now()
);

create index if not exists email_classification_events_user_message_idx
  on email_classification_events (user_id, message_id, created_at desc);

alter table email_classification_events enable row level security;
alter table email_classification_events force row level security;
drop policy if exists user_scoped on email_classification_events;
create policy user_scoped on email_classification_events
  using (user_id = app_current_user_id())
  with check (user_id = app_current_user_id());
grant select, insert, update, delete on email_classification_events to bigbrain_app;

commit;
