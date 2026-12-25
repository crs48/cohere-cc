-- New questions wait until somebody has read them.

-- One that turns out to ask the same as another is joined with it. Its row stays, hidden, so that
-- its author hears where it went, and so that its words lead everybody else there as well.
alter table questions add column if not exists merged_into text references questions (id) on delete set null;
create index if not exists questions_merged on questions (merged_into) where merged_into is not null;

-- While they wait, two people can ask the same thing without hearing of each other. Only what
-- everybody sees has to be there just once.
drop index if exists questions_fingerprint;
create unique index questions_fingerprint on questions (fingerprint) where status = 'live';
create index if not exists questions_words on questions (fingerprint);

create index if not exists questions_waiting on questions (created_at) where status = 'review';
