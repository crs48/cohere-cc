-- Cohere schema.
--
-- Two rules live here in the database, so they hold no matter who writes to it
-- (the app, a script, or you editing a row in Railway's data tab):
--
--   1. Tallies in question_stats always equal the votes. A trigger keeps them in step.
--   2. Every change to synced data is stamped with the transaction that made it and
--      announced on the "cohere" channel, so browsers hear about it within a second.
--
-- How change tracking works: each synced row stores the id of the transaction that last
-- touched it. A browser asks for "everything since X", where X is the oldest transaction
-- that was still running at its previous sync. Anything it could not see back then has an
-- id of X or later, so nothing is ever skipped, even when transactions commit out of order.

-- ---------------------------------------------------------------- database identity

-- The epoch changes when history is rewritten (see after_restore below). A browser that
-- sees a new epoch throws its copy away and downloads a fresh one.
create table sync_meta (
  singleton boolean primary key default true check (singleton),
  epoch     text not null default gen_random_uuid()::text
);
insert into sync_meta default values;

-- ---------------------------------------------------------------- tables

-- Topics form a tree: "Artificial intelligence" > "AI governance". Any depth works.
create table topics (
  id          text primary key check (id ~ '^[a-z0-9-]{2,40}$'),
  parent_id   text references topics (id),
  name        text not null check (char_length(name) between 1 and 60),
  description text not null default '',
  position    integer not null default 0,
  hidden      boolean not null default false,
  changed_xid xid8 not null default pg_current_xact_id()
);

-- People are anonymous. A browser makes up a random key; only its hash is stored here.
create table users (
  id         bigint generated always as identity primary key,
  key_hash   text not null unique check (key_hash ~ '^[0-9a-f]{64}$'),
  created_at timestamptz not null default now()
);

-- Same words in a different case or with different punctuation is the same question.
create function fingerprint(body text) returns text language sql immutable as $$
  select lower(btrim(regexp_replace(body, '[[:punct:][:space:]]+', ' ', 'g')))
$$;

create table questions (
  id          text primary key check (id ~ '^[A-Za-z0-9_-]{4,64}$'),
  topic_id    text not null references topics (id),
  body        text not null check (char_length(body) between 8 and 140),
  author_id   bigint references users (id) on delete set null,
  status      text not null default 'live' check (status in ('live', 'review', 'hidden')),
  created_at  timestamptz not null default now(),
  fingerprint text not null generated always as (fingerprint(body)) stored,
  changed_xid xid8 not null default pg_current_xact_id()
);
create unique index questions_fingerprint on questions (fingerprint) where status <> 'hidden';
create index questions_author on questions (author_id, created_at) where author_id is not null;

create table question_stats (
  question_id text primary key references questions (id) on delete cascade,
  agree       integer not null default 0 check (agree >= 0),
  pass        integer not null default 0 check (pass >= 0),
  disagree    integer not null default 0 check (disagree >= 0),
  heat        double precision,             -- trending score, see warmer() below
  rev         integer not null default 0,   -- counts up on every change to this row
  changed_xid xid8 not null default pg_current_xact_id()
);

create table votes (
  user_id     bigint not null references users (id) on delete cascade,
  question_id text not null references questions (id) on delete cascade,
  choice      smallint not null check (choice in (-1, 0, 1)),  -- disagree, pass, agree
  answered_at timestamptz not null,
  changed_xid xid8 not null default pg_current_xact_id(),
  primary key (user_id, question_id)
);
create index votes_question on votes (question_id);
create index votes_changes on votes (user_id, changed_xid);

create index topics_changes on topics (changed_xid);
create index questions_changes on questions (changed_xid);
create index question_stats_changes on question_stats (changed_xid);

-- ---------------------------------------------------------------- change tracking

create function stamp_change() returns trigger language plpgsql as $$
begin
  new.changed_xid := pg_current_xact_id();
  return new;
end $$;

create function stamp_stats_change() returns trigger language plpgsql as $$
begin
  new.changed_xid := pg_current_xact_id();
  new.rev := old.rev + 1;
  return new;
end $$;

create trigger stamp before insert or update on topics
  for each row execute function stamp_change();
create trigger stamp before insert or update on questions
  for each row execute function stamp_change();
create trigger stamp before insert or update on votes
  for each row execute function stamp_change();
create trigger stamp before update on question_stats
  for each row execute function stamp_stats_change();

-- Postgres folds repeats within a transaction into one notification, sent on commit.
create function announce_change() returns trigger language plpgsql as $$
begin
  perform pg_notify('cohere', '');
  return null;
end $$;

create trigger announce after insert or update on topics
  for each statement execute function announce_change();
create trigger announce after insert or update on questions
  for each statement execute function announce_change();
create trigger announce after insert or update on question_stats
  for each statement execute function announce_change();

-- ---------------------------------------------------------------- tallies

-- Trending score: how many answers a question has, where each answer counts half as much
-- for every day that passes. Rather than ageing every row on a timer, new answers are made
-- to weigh more: an answer x days after a fixed date weighs 2^x. The stored value is log2
-- of the sum, so scores can be compared directly at any moment and never overflow.
create function warmer(heat double precision) returns double precision language sql stable as $$
  select case
    when heat is null then x
    else greatest(heat, x) + ln(1 + exp(-ln(2.0::float8) * least(abs(heat - x), 60))) / ln(2.0::float8)
  end
  from (select (extract(epoch from now() - timestamptz '2026-01-01 00:00:00+00') / 86400)::float8 as x) t
$$;

create function create_stats() returns trigger language plpgsql as $$
begin
  insert into question_stats (question_id) values (new.id);
  return null;
end $$;

create trigger create_stats after insert on questions
  for each row execute function create_stats();

create function count_vote() returns trigger language plpgsql as $$
declare
  before_choice smallint := case when tg_op <> 'INSERT' then old.choice end;
  after_choice  smallint := case when tg_op <> 'DELETE' then new.choice end;
begin
  if before_choice is not distinct from after_choice then
    return null;
  end if;
  update question_stats set
    agree    = agree    + coalesce((after_choice =  1)::int, 0) - coalesce((before_choice =  1)::int, 0),
    pass     = pass     + coalesce((after_choice =  0)::int, 0) - coalesce((before_choice =  0)::int, 0),
    disagree = disagree + coalesce((after_choice = -1)::int, 0) - coalesce((before_choice = -1)::int, 0),
    -- Only a first answer makes a question warmer; changing your mind does not.
    heat     = case when tg_op = 'INSERT' then warmer(heat) else heat end
  where question_id = case when tg_op = 'DELETE' then old.question_id else new.question_id end;
  return null;
end $$;

create trigger count_vote after insert or update of choice or delete on votes
  for each row execute function count_vote();

-- ---------------------------------------------------------------- operations

-- Run once after restoring a backup:  select after_restore();
-- Browsers may have seen changes the backup never had. This makes each of them download
-- a fresh copy, then send back any answers of their own that the backup had lost.
create function after_restore() returns text language plpgsql as $$
begin
  -- People may be answering at this very moment. Hold them up for a second instead of
  -- getting tangled in their locks. This is the order in which everybody takes these tables.
  lock table votes, topics, questions, question_stats in share row exclusive mode;
  update topics set position = position;
  update questions set status = status;
  update question_stats set rev = rev;
  update votes set answered_at = answered_at;
  update sync_meta set epoch = gen_random_uuid()::text;
  return 'Every browser will re-sync on its next visit.';
end $$;
