-- Every answer remembers how much it added to the trending score, so that whoever deletes it
-- takes exactly that away again. An average share was far too little for a new answer to an old
-- question: answering and deleting, over and over, could still lead it to the top.

-- Days since a fixed date. An answer given on one of them weighs 2^day.
create or replace function today() returns double precision language sql stable as $$
  select (extract(epoch from now() - timestamptz '2026-01-01 00:00:00+00') / 86400)::float8
$$;

alter table votes add column day double precision not null default today();

-- For answers from before, an average share is all there is to go by.
update votes set day = heat - ln(greatest(agree + pass + disagree, 1)::float8) / ln(2.0::float8)
from question_stats as stats
where stats.question_id = votes.question_id and heat is not null;

-- The score is log2 of the sum of all these weights.
drop function warmer(double precision);
create or replace function warmer(heat double precision, day double precision) returns double precision language sql immutable as $$
  select case
    when heat is null then day
    else greatest(heat, day) + ln(1 + exp(-ln(2.0::float8) * least(abs(heat - day), 60))) / ln(2.0::float8)
  end
$$;

-- When nearly all of the sum goes, what is left of it is lost in rounding. Then the score falls
-- by fifty days, which is far enough down.
drop function cooler(double precision, int);
create or replace function cooler(heat double precision, day double precision) returns double precision language sql immutable as $$
  select heat + ln(greatest(1 - power(2.0::float8, greatest(least(day - heat, 0), -60)), 1e-15::float8)) / ln(2.0::float8)
$$;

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
    -- Only a first answer makes a question warmer; changing your mind does not.
    heat     = case tg_op when 'INSERT' then warmer(heat, new.day) when 'DELETE' then cooler(heat, old.day) else heat end
  where question_id = case when tg_op = 'DELETE' then old.question_id else new.question_id end;
  return null;
end $$;
