-- People instead of browsers. Whoever signs in with Bluesky has a row in users, as every browser had before.
--
-- All of this only adds. For a few seconds after it has run, the server from before is still at work,
-- and it knows nothing but keys. The tables are taken in the order in which everybody takes them,
-- votes before users, so that nobody waits in a circle.

-- ---------------------------------------------------------------- answers

-- Whoever takes an answer back leaves a row without a choice. The row has to stay, because the newer word
-- wins, whichever arrives first, and because their other devices have to hear of it. It counts nowhere.
alter table votes alter column choice drop not null;

-- Everything one person has said in one place, to compare people without going through the whole table.
create index if not exists votes_said on votes (user_id) include (question_id, choice);

create or replace function count_vote() returns trigger language plpgsql as $$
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
    -- An answer makes a question warmer, and taking it back or deleting it takes exactly that away
    -- again. Changing your mind does neither.
    heat     = case when before_choice is null then warmer(heat, new.day)
                    when after_choice is null then cooler(heat, old.day)
                    else heat end
  where question_id = case when tg_op = 'DELETE' then old.question_id else new.question_id end;
  return null;
end $$;

-- From the moment that everybody can see a question, they can read next to a name what somebody has said about
-- it. If that was about other words, they have not said it, and are asked again. So is an author who has passed:
-- until then nobody else could answer, so the first total would give that away. That moment is when it was made,
-- also if this database is a copy from before, and only now hears of it (see scripts/since.sql).
create or replace function ask_again() returns trigger language plpgsql as $$
begin
  update votes set choice = null, answered_at = greatest(new.created_at, answered_at + interval '1 millisecond')
  where question_id = new.id and (old.fingerprint <> new.fingerprint or choice = 0 and user_id = new.author_id);
  -- Their answer may also be on its way, from a phone that has been without a connection since.
  if old.fingerprint <> new.fingerprint and new.author_id is not null then
    insert into votes (user_id, question_id, choice, answered_at)
    values (new.author_id, new.id, null, new.created_at) on conflict do nothing;
  end if;
  return null;
end $$;

create or replace trigger ask_again after update of status on questions
  for each row when (old.status = 'review' and new.status = 'live') execute function ask_again();

-- ---------------------------------------------------------------- what the totals must not say

-- From now on answers have names, and nobody gets to know when somebody gave theirs. Everybody gets the score,
-- so an answer in it is as new as the day it was given on, and not as the second.
create or replace function today() returns double precision language sql stable as $$
  select floor(extract(epoch from now() - timestamptz '2026-01-01 00:00:00+00') / 86400)::float8
$$;

-- With a single answer, the number of changes would say how often somebody has changed their mind. All that
-- browsers need is that it goes up, so it begins anywhere.
create or replace function stamp_stats_change() returns trigger language plpgsql as $$
begin
  new.changed_xid := pg_current_xact_id();
  new.rev := new.rev + 1;
  -- Once the last answer to a question is gone, it is no longer trending either.
  if new.agree + new.pass + new.disagree = 0 then
    new.heat := null;
  end if;
  return new;
end $$;
alter table question_stats alter column rev set default floor(random() * 1e6)::int;
update question_stats set rev = rev + floor(random() * 1e6)::int;

-- ---------------------------------------------------------------- people

-- A row with a key is a browser from before. What it answered stays in the totals, without a name.
alter table users
  alter column key_hash drop not null,
  -- Who they are on Bluesky. That never changes. The rest is a copy, for showing.
  -- <did>#<id> names one life of an account: whoever deletes everything and comes back is another one.
  -- The server makes up these ids. If it counted, anybody could try them all, and see who has been here once.
  add column if not exists did           text unique check (did ~ '^did:[a-z]+:[^[:space:]#]+$'),
  add column if not exists handle        text,
  add column if not exists name          text,
  add column if not exists avatar        text,
  -- They have asked Bluesky to show them to nobody who is not signed in, or we do not know yet.
  add column if not exists private       boolean not null default false,
  -- When they said yes to answering in public, and to which words.
  add column if not exists agreed_at     timestamptz,
  add column if not exists agreed_to     text,
  add column if not exists profile_at    timestamptz,
  -- When the list of whom they follow was last complete, and how many Bluesky said there were.
  add column if not exists follows_at    timestamptz,
  add column if not exists follows_count integer,
  -- Bluesky does not know this account any more, or hides it. Then we do the same.
  add column if not exists gone_at       timestamptz;
alter table users drop constraint if exists users_key_or_did;
alter table users add constraint users_key_or_did check (num_nonnulls(key_hash, did) = 1);

-- One row for each browser that is signed in, with only a hash of what is in its cookie.
create table if not exists sessions (
  token_hash text primary key,
  user_id    bigint not null references users (id) on delete cascade,
  created_at timestamptz not null default now(),
  seen_at    timestamptz not null default now()
);
create index if not exists sessions_user on sessions (user_id);

-- Whom each person follows on Bluesky, whether those have ever been here or not. So whoever comes
-- later finds their followers at once: they are the same rows, read the other way.
create table if not exists follows (
  follower bigint not null references users (id) on delete cascade,
  subject  text not null,
  primary key (follower, subject)
);
create index if not exists follows_by_subject on follows (subject, follower);

-- Somebody is at Bluesky right now, and this is what we need to know when they come back.
create table if not exists signins (
  state      text primary key,
  data       jsonb not null,
  created_at timestamptz not null default now()
);

-- What this site proves itself with at Bluesky. The server makes it up when it first needs it.
create table if not exists secrets (
  name  text primary key,
  value text not null
);

-- For a browser that was a hash of its key, and for an account it is one of <did>#<id>.
create or replace function note_forgotten() returns trigger language plpgsql as $$
begin
  insert into forgotten (key_hash)
  values (coalesce(old.key_hash, encode(sha256(convert_to(old.did || '#' || old.id, 'UTF8')), 'hex')))
  on conflict do nothing;
  return null;
end $$;

-- Every question says who asked it, so when that person changes, browsers have to be sent it again.
create or replace function touch_questions() returns trigger language plpgsql as $$
begin
  update questions set status = status where author_id = new.id and status = 'live';
  return null;
end $$;

create or replace trigger touch_questions after update of handle, name, avatar, private, gone_at on users
  for each row
  when ((old.handle, old.name, old.avatar, old.private, old.gone_at is null)
        is distinct from (new.handle, new.name, new.avatar, new.private, new.gone_at is null))
  execute function touch_questions();
