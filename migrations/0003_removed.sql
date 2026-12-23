-- What has been deleted stays deleted, and every browser hears about it.

-- A deleted topic or question cannot carry the number of the transaction that deleted it,
-- so a note is left here instead. It says what is gone, and never what it said.
create table removed (
  kind        text not null check (kind in ('topic', 'question')),
  id          text not null,
  -- Whoever asked it may still be waiting to hear what became of it.
  author_id   bigint references users (id) on delete set null,
  changed_xid xid8 not null default pg_current_xact_id(),
  primary key (kind, id)
);
create index removed_changes on removed (changed_xid);

create function note_removal() returns trigger language plpgsql as $$
begin
  if tg_op = 'INSERT' then
    delete from removed where kind = tg_argv[0] and id = new.id;
  else
    insert into removed (kind, id, author_id)
    values (tg_argv[0], old.id, (to_jsonb(old) ->> 'author_id')::bigint)
    on conflict (kind, id) do update
      set author_id = excluded.author_id, changed_xid = excluded.changed_xid;
  end if;
  return null;
end $$;

create trigger note_removal after insert or delete on topics
  for each row execute function note_removal('topic');
create trigger note_removal after insert or delete on questions
  for each row execute function note_removal('question');

create or replace trigger announce after insert or update or delete on topics
  for each statement execute function announce_change();
create or replace trigger announce after insert or update or delete on questions
  for each statement execute function announce_change();

-- Somebody who has been deleted is gone for good: the key of their browser never works again.
-- Otherwise a request that was still on its way could bring some of their answers back, and
-- after a restart of the database, their browser would send every one of them again.
-- All that is left of them is this hash of a random number that nobody has any more.
create table forgotten (
  key_hash text primary key
);

create function note_forgotten() returns trigger language plpgsql as $$
begin
  insert into forgotten (key_hash) values (old.key_hash) on conflict do nothing;
  return null;
end $$;

create trigger note_forgotten after delete on users
  for each row execute function note_forgotten();

-- Emptying the whole table fires none of the triggers that count its rows one by one.
create function count_from_zero() returns trigger language plpgsql as $$
begin
  update question_stats set agree = 0, pass = 0, disagree = 0 where agree + pass + disagree > 0;
  return null;
end $$;

create trigger count_from_zero after truncate on votes
  for each statement execute function count_from_zero();

create or replace function stamp_stats_change() returns trigger language plpgsql as $$
begin
  new.changed_xid := pg_current_xact_id();
  new.rev := old.rev + 1;
  -- Once the last answer to a question is gone, it is no longer trending either.
  if new.agree + new.pass + new.disagree = 0 then
    new.heat := null;
  end if;
  return new;
end $$;
