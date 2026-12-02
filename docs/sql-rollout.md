# Rolling the SQL out

_Moved verbatim out of `CLAUDE.md` (which now keeps only the short rules and a pointer here). Everything below is still current unless it says otherwise._

### Rolling the SQL out

`.github/workflows/deploy-sql.yml` applies `docs/leaderboard-setup.sql` to
Supabase on every push to `main` that touches it. It replaced copying 650 lines
into the SQL editor by hand, which had already gone wrong once: the file grew
past what anyone wants to paste, so a re-run got skipped and sizes 13/14 shipped
against a server that refused them.

**What makes it safe is a property of the file, not of the workflow**: it is
repeatable by construction (`create or replace` / `if not exists`, no one-shot
migration steps, no `drop table`), so applying it again is a no-op. A file with
genuine one-way migrations could not be deployed this way — keep new sections
repeatable or this workflow becomes a liability.

Three mechanics worth keeping:

- **All-or-nothing.** `--single-transaction` plus `ON_ERROR_STOP=1`. PostgreSQL
  does DDL transactionally and the file contains nothing that forbids it (no
  `CREATE INDEX CONCURRENTLY`, no `VACUUM`) — verified by appending a deliberate
  syntax error and confirming the database came back untouched. If you ever add
  something non-transactional, this workflow has to change with it.
- **A rollback probe runs first**: the whole file inside `BEGIN … ROLLBACK`
  against the real database. The transaction below would catch the same failure,
  but the probe isolates the error in its own step rather than burying it.
- **The check afterwards writes nothing.** It reads the *installed* functions'
  source out of `pg_proc` and compares the size bounds against `MAX_SIZE` from
  `js/settings.js`. Verified it catches drift by deploying a deliberately stale
  `bump_stat`. A write-based check would have to insert a fake score into the
  live leaderboard, which is exactly what it must not do.

Setup is one repository secret, `SUPABASE_DB_URL`, from the **Connect** button
in the dashboard header → **Session pooler**. (It used to live under Project
Settings → Database; Supabase moved it, so check the current docs rather than
this file if it isn't there.) Not the transaction pooler (port 6543: no session,
so no transaction across the file), and not the direct connection (IPv6 unless
the IPv4 add-on is booked, and GitHub runners are IPv4). Copy the string rather
than composing it — the pooler host doesn't follow from the region and pooled
connections use a different username — and URL-encode any special characters in
the password. It is the database password and is *not* `SUPABASE_SERVICE_KEY`,
which is a PostgREST key the weekly report uses.

The manual fallback, if the workflow can't run, is a section list in the SQL
file's own `AUSROLLEN` block rather than the whole file.
