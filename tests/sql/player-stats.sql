-- The player card's data: player_stats() and the `games` column of top_scores().
--
-- What this pins, none of it visible from the client side:
--
--   1. games / best / median / rank / players / total_games / boards for a named
--      player, with the name matched case- and whitespace-insensitively.
--   2. `scores` is the player's own rows in THIS bucket, chronological.
--   3. last_day is a date (no time of day leaves the server).
--   4. An empty or unknown name returns no row; anonymous rows belong to nobody.
--   5. top_scores().games counts the player's rows in the shown slice (the
--      p_since window too); an anonymous row always has 1.
--
-- ⚠ Run this against a THROWAWAY local database only. It TRUNCATES
-- public.scores. Never point it at the live project. Setup as in the header of
-- tests/sql/rank-order.sql, then from the repo root:
--
--   psql -h "$PGDIR" -p 5433 -U postgres -f tests/sql/player-stats.sql
--
-- Nothing here runs in CI — there is no database there.

\set ON_ERROR_STOP on
\pset footer off

do $$ begin
  if not exists (select 1 from pg_roles where rolname = 'anon') then create role anon; end if;
  if not exists (select 1 from pg_roles where rolname = 'authenticated') then create role authenticated; end if;
  if not exists (select 1 from pg_roles where rolname = 'service_role') then create role service_role; end if;
end $$;

\i docs/leaderboard-setup.sql

truncate public.scores;

create or replace function pg_temp.put(p_name text, p_size int, p_diff text, p_sec int,
                                       p_at timestamptz default now())
returns void language sql as $$
  insert into public.scores (name, size, difficulty, seconds, hints, mistakes, score, client_key, created_at)
  values (p_name, p_size, p_diff, p_sec, 0, 0, p_sec, 'test', p_at);
$$;

do $$
declare
  v record;
  n int;
  bad int := 0;
begin
  -- Anna: 5 games on 8 medium (one as '  anna '), played in this order.
  perform pg_temp.put('Anna',    8, 'medium', 30, now() - interval '10 days');
  perform pg_temp.put('Anna',    8, 'medium', 12, now() - interval '9 days');
  perform pg_temp.put('  anna ', 8, 'medium', 20, now() - interval '8 days');
  perform pg_temp.put('Anna',    8, 'medium', 9,  now() - interval '3 days');
  perform pg_temp.put('ANNA',    8, 'medium', 40, now() - interval '3 days' + interval '1 hour');
  -- Anna elsewhere: 2 more games on two other boards.
  perform pg_temp.put('Anna', 6, 'easy', 7);
  perform pg_temp.put('Anna', 9, 'hard', 70);
  -- Others on 8 medium: Ben faster (5), Cem slower (15), two anonymous rows (3 and 50).
  perform pg_temp.put('Ben', 8, 'medium', 5);
  perform pg_temp.put('Ben', 8, 'medium', 6);
  perform pg_temp.put('Cem', 8, 'medium', 15);
  perform pg_temp.put('',    8, 'medium', 3);
  perform pg_temp.put('',    8, 'medium', 50);

  -- 1) The aggregates.
  select * into v from public.player_stats(8, 'medium', ' aNNa ');
  if v.games is distinct from 5 then raise warning '1) games should be 5, got %', v.games; bad := bad + 1; end if;
  if v.best is distinct from 9 then raise warning '1) best should be 9, got %', v.best; bad := bad + 1; end if;
  if v.median is distinct from 20 then raise warning '1) median of 9,12,20,30,40 should be 20, got %', v.median; bad := bad + 1; end if;
  -- players: Anna, Ben, Cem + 2 anonymous = 5; ahead of Anna (9): anon 3, Ben 5 -> rank 3
  if v.players is distinct from 5::bigint then raise warning '1) players should be 5, got %', v.players; bad := bad + 1; end if;
  if v.rank is distinct from 3::bigint then raise warning '1) rank should be 3, got %', v.rank; bad := bad + 1; end if;
  if v.total_games is distinct from 7 or v.boards is distinct from 3 then
    raise warning '1) everywhere should be 7 games on 3 boards, got % on %', v.total_games, v.boards; bad := bad + 1;
  end if;

  -- 2) Own scores of this bucket, chronological.
  if v.scores is distinct from array[30, 12, 20, 9, 40] then
    raise warning '2) scores should be {30,12,20,9,40}, got %', v.scores; bad := bad + 1;
  end if;

  -- 3) Only a date leaves the server.
  if pg_typeof(v.last_day)::text <> 'date' or v.last_day is distinct from (now() - interval '3 days' + interval '1 hour')::date then
    raise warning '3) last_day should be the date of the last game, got % (%)', v.last_day, pg_typeof(v.last_day); bad := bad + 1;
  end if;

  -- 4) Nobody behind an empty or unknown name.
  select count(*) into n from public.player_stats(8, 'medium', '');
  if n <> 0 then raise warning '4) empty name should return no row, got %', n; bad := bad + 1; end if;
  select count(*) into n from public.player_stats(8, 'medium', null);
  if n <> 0 then raise warning '4) null name should return no row, got %', n; bad := bad + 1; end if;
  select count(*) into n from public.player_stats(8, 'medium', 'Zoe');
  if n <> 0 then raise warning '4) unknown name should return no row, got %', n; bad := bad + 1; end if;
  select count(*) into n from public.player_stats(8, 'hard', 'Anna');
  if n <> 0 then raise warning '4) a bucket without the player returns no row, got %', n; bad := bad + 1; end if;

  -- 5) top_scores().games
  select games into n from public.top_scores(8, 'medium', 50) where lower(btrim(name)) = 'anna' limit 1;
  if n is distinct from 5 then raise warning '5) Anna''s games in top_scores should be 5, got %', n; bad := bad + 1; end if;
  select games into n from public.top_scores(8, 'medium', 50) where name = 'Ben' limit 1;
  if n is distinct from 2 then raise warning '5) Ben''s games should be 2, got %', n; bad := bad + 1; end if;
  if exists (select 1 from public.top_scores(8, 'medium', 50) where name = '' and games <> 1) then
    raise warning '5) anonymous rows must have games = 1'; bad := bad + 1;
  end if;
  -- the window counts only its own rows: last 5 days -> Anna has 2 (9 and 40)
  select games into n from public.top_scores(8, 'medium', 50, now() - interval '5 days') where lower(btrim(name)) = 'anna' limit 1;
  if n is distinct from 2 then raise warning '5) Anna''s games in the 5-day window should be 2, got %', n; bad := bad + 1; end if;

  if bad > 0 then raise exception 'player-stats: % check(s) failed', bad; end if;
  raise notice 'player-stats: all checks passed';
end $$;
