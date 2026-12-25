-- How much somebody cares about a question, and that they want to come back to it. Both go with their answer: they are
-- kept in the same row and have the same time, and whichever word is newer wins for all of it.
--
-- This only adds. For a few seconds after it has run, the server from before is still at work. It knows nothing of
-- these columns, and leaves them alone. The tables are taken in the order in which everybody takes them.

alter table votes
  -- A little, as much as about anything else, or a lot. It is theirs. Everybody else only gets to know a share.
  add column if not exists care    smallint not null default 0 check (care in (-1, 0, 1)),
  -- Nobody else ever hears of this.
  add column if not exists revisit boolean  not null default false;

-- An answer that is taken back takes both along, whoever does it: the server from before, or a question that is
-- published in other words (see ask_again).
create or replace function stamp_vote() returns trigger language plpgsql as $$
begin
  new.changed_xid := pg_current_xact_id();
  if new.choice is null then
    new.care := 0;
    new.revisit := false;
  end if;
  return new;
end $$;
create or replace trigger stamp before insert or update on votes
  for each row execute function stamp_vote();

-- ---------------------------------------------------------------- tallies

-- How many of those who agree care a lot, and of those who disagree.
alter table question_stats
  add column if not exists agree_care    integer not null default 0 check (agree_care >= 0),
  add column if not exists disagree_care integer not null default 0 check (disagree_care >= 0);

create or replace function count_vote() returns trigger language plpgsql as $$
declare
  before_choice smallint := case when tg_op <> 'INSERT' then old.choice end;
  after_choice  smallint := case when tg_op <> 'DELETE' then new.choice end;
  -- The same, but only if they care a lot.
  before_care smallint := case when tg_op <> 'INSERT' and old.care = 1 then old.choice end;
  after_care  smallint := case when tg_op <> 'DELETE' and new.care = 1 then new.choice end;
begin
  if before_choice is not distinct from after_choice and before_care is not distinct from after_care then
    return null;
  end if;
  update question_stats set
    agree    = agree    + coalesce((after_choice =  1)::int, 0) - coalesce((before_choice =  1)::int, 0),
    pass     = pass     + coalesce((after_choice =  0)::int, 0) - coalesce((before_choice =  0)::int, 0),
    disagree = disagree + coalesce((after_choice = -1)::int, 0) - coalesce((before_choice = -1)::int, 0),
    agree_care    = agree_care    + coalesce((after_care =  1)::int, 0) - coalesce((before_care =  1)::int, 0),
    disagree_care = disagree_care + coalesce((after_care = -1)::int, 0) - coalesce((before_care = -1)::int, 0),
    -- An answer makes a question warmer, and taking it back or deleting it takes exactly that away
    -- again. Changing your mind does neither.
    heat     = case when before_choice is null then warmer(heat, new.day)
                    when after_choice is null then cooler(heat, old.day)
                    else heat end
  where question_id = case when tg_op = 'DELETE' then old.question_id else new.question_id end;
  return null;
end $$;
create or replace trigger count_vote after insert or update of choice, care or delete on votes
  for each row execute function count_vote();

create or replace function count_from_zero() returns trigger language plpgsql as $$
begin
  update question_stats set agree = 0, pass = 0, disagree = 0, agree_care = 0, disagree_care = 0
  where agree + pass + disagree > 0;
  return null;
end $$;

-- ---------------------------------------------------------------- what everybody gets to know of that

-- A share, in steps of ten percent, and only once there are ten people. Who agrees has a name, so with fewer of them,
-- or with an exact number, it would be easy to work out how much one of them cares.
create or replace function care_share(care integer, people integer) returns smallint language sql immutable as $$
  select case when people >= 10 then (round(10.0 * care / people) * 10)::smallint end
$$;

create or replace function stamp_stats_change() returns trigger language plpgsql as $$
begin
  -- For the same reason nobody hears that somebody cares more than before, as long as that share stays what it is.
  if (new.agree_care, new.disagree_care) is distinct from (old.agree_care, old.disagree_care)
    and (new.agree, new.pass, new.disagree) = (old.agree, old.pass, old.disagree)
    and care_share(new.agree_care, new.agree) is not distinct from care_share(old.agree_care, old.agree)
    and care_share(new.disagree_care, new.disagree) is not distinct from care_share(old.disagree_care, old.disagree)
  then
    return new;
  end if;
  new.changed_xid := pg_current_xact_id();
  new.rev := new.rev + 1;
  -- Once the last answer to a question is gone, it is no longer trending either.
  if new.agree + new.pass + new.disagree = 0 then
    new.heat := null;
  end if;
  return new;
end $$;
