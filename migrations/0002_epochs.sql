-- After a restore, nobody has to do anything.
--
-- A browser's cursor says "I have everything before transaction X". That is only worth
-- something for as long as Postgres keeps running: a restored database carries on from an
-- earlier transaction and uses the same numbers again for something else. Whatever happens
-- to it (a restore, a move, a failover), it involves a start of Postgres. So every start
-- begins a new epoch, in which each browser downloads a fresh copy, and sends back any
-- answers of its own that the database no longer has.
drop function after_restore();
drop table sync_meta;
create view sync_meta as select extract(epoch from pg_postmaster_start_time())::text as epoch;
