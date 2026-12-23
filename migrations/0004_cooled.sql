-- Whoever deletes an answer takes its share of the trending score away again. Otherwise answering
-- and deleting, over and over, would lead a question to the top with nothing to show for it.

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
    heat     = case tg_op when 'INSERT' then warmer(heat) when 'DELETE' then cooler(heat, agree + pass + disagree) else heat end
  where question_id = case when tg_op = 'DELETE' then old.question_id else new.question_id end;
  return null;
end $$;

-- The score is log2 of a sum over all answers. Which part of it came from the one that goes is
-- not known, so it is taken to be an average one.
create function cooler(heat double precision, answers int) returns double precision language sql immutable as $$
  select case when answers > 1 then heat + ln(1 - 1.0::float8 / answers) / ln(2.0::float8) end
$$;

-- Some lost their last answer before there was a rule for it.
update question_stats set heat = null where agree + pass + disagree = 0 and heat is not null;
