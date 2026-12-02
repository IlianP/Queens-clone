-- Queens-clone – Einrichtung der optionalen globalen Rangliste (Supabase / Postgres)
-- =============================================================================
-- Einmalig im Supabase-Dashboard unter "SQL Editor" ausführen. Danach in
-- js/leaderboard.js SUPABASE_URL und den öffentlichen anon-Key eintragen.
--
-- Sicherheitsmodell:
--   * Row Level Security ist an, die Tabelle hat KEINE Schreib-Policy und wird
--     nicht direkt gelesen. Schreiben und Lesen laufen ausschließlich über die
--     SECURITY-DEFINER-Funktionen unten, die als Eigentümer laufen und nur
--     unbedenkliche Spalten zurückgeben (nie die IP, nie den client_key).
--   * submit_score() ist der "Missbrauchsschutz": Name säubern, Werte prüfen,
--     unmögliche Zeiten ablehnen, Best-Effort Rate-Limit pro Client. Der Score
--     wird serverseitig berechnet (Client-Angaben zählen nur als Rohwerte).
--   * Ehrlich: Da der Browser die Zeit selbst meldet, ist keine solche Rangliste
--     manipulationssicher – die Prüfungen halten nur groben Unfug ab. Genau
--     deshalb sind sie bewusst LOCKER: eine Prüfung, die echte schnelle Läufe
--     abweist, kostet Funktionalität und bringt keine Sicherheit (siehe
--     queens_min_seconds).
--
-- Bereits eingerichtet? Dann genügt es, die geänderten Funktionen erneut
-- auszuführen – `create or replace` ersetzt sie an Ort und Stelle, Tabelle und
-- Daten bleiben unberührt. Der Abschnitt "MIGRATION" am Ende dieser Datei listet,
-- was sich seit der Ersteinrichtung geändert hat.
--
-- Datenschutz: Statt der rohen IP wird nur ein täglich gesalzener Hash
-- gespeichert (client_key), rein fürs Rate-Limit – die IP selbst wird nicht
-- abgelegt.

-- 1) Tabelle ------------------------------------------------------------------
create table if not exists public.scores (
  id          bigint generated always as identity primary key,
  created_at  timestamptz not null default now(),
  name        text        not null,
  size        int         not null,
  difficulty  text        not null,
  seconds     int         not null,
  hints       int         not null default 0,
  mistakes    int         not null default 0,
  score          int         not null,
  client_key     text,
  submission_id  uuid
);

-- Nullable keeps historical rows untouched; new clients provide a UUID.
alter table public.scores add column if not exists submission_id uuid;
-- Wie oft "Prüfen" benutzt wurde (die Live-Lampe zählt je angezeigtem Urteil
-- mit). Default 0 ist für den Altbestand exakt richtig: bis dahin war Prüfen
-- kostenlos, und genau so steht er danach auch da.
alter table public.scores add column if not exists checks int not null default 0;

create index if not exists scores_bucket_idx
  on public.scores (size, difficulty, score, seconds);
create index if not exists scores_ratelimit_idx
  on public.scores (client_key, created_at);
-- One solved game can own this UUID only once; historical rows have no key.
create unique index if not exists scores_submission_id_unique
  on public.scores (submission_id) where submission_id is not null;
-- Für die zeitlich begrenzte Bestenliste ("letzte N Tage"): der Bucket-Index
-- oben trägt den Zeitfilter nicht, weil created_at dort gar nicht vorkommt.
create index if not exists scores_recent_idx
  on public.scores (size, difficulty, created_at);

-- 2) Row Level Security: an, ohne Policy = kein Direktzugriff für anon ---------
alter table public.scores enable row level security;
revoke all on public.scores from anon, authenticated;

-- 3) Score-Formel – muss zu js/highscores.js passen ---------------------------
-- FEHLER WERDEN GEZÄHLT, ABER NICHT MEHR BESTRAFT. Der Aufschlag von 15 s je
-- Fehler bestrafte die Eingabe statt des Denkens: auf dem Handy ist ein Fehltipp
-- eine Daumenbreite weit weg, und eine falsche Dame kostet ohnehin Zeit (sie
-- muss bemerkt und zurückgenommen werden) – der Aufschlag kassierte also zweimal
-- für denselben Patzer. p_mistakes bleibt in der Signatur (und die Spalte
-- `mistakes` in der Tabelle): die Rohwerte werden weiter gespeichert und
-- angezeigt, nur ihr Gewicht ist 0.
--
-- HILFEN KOSTEN JE ZEILE (seit 2026-09): ein Hinweis 3 s pro Zeile des Feldes
-- (15 s auf 5×5, 24 s auf 8×8, 30 s auf 10×10, 42 s auf 14×14), eine Prüfung
-- 1 s pro Zeile (5 s bis 14 s). Vorher kostete ein Hinweis pauschal 30 s – auf
-- 5×5 mehr als das Dreifache einer typischen Lösung (Median ~9 s), auf 14×14
-- kaum spürbar. Muss zu hintPenalty()/checkPenalty() in js/highscores.js passen.
create or replace function public.queens_hint_penalty(p_size int)
  returns int language sql immutable as $$
  select 3 * greatest(coalesce(p_size, 0), 0);
$$;
create or replace function public.queens_check_penalty(p_size int)
  returns int language sql immutable as $$
  select greatest(coalesce(p_size, 0), 0);
$$;

create or replace function public.queens_score(
  p_seconds int, p_hints int, p_mistakes int, p_checks int, p_size int
) returns int language sql immutable as $$
  select p_seconds
         + public.queens_hint_penalty(p_size) * coalesce(p_hints, 0)
         + public.queens_check_penalty(p_size) * coalesce(p_checks, 0);
$$;

-- Die frühere Drei-Parameter-Form kannte die Feldgröße nicht und kann den
-- Hinweis deshalb nicht mehr richtig bepreisen. Alle submit_score()-Varianten
-- rufen die Fünf-Parameter-Form; die alte wird entfernt, damit sie niemand
-- versehentlich benutzt.
drop function if exists public.queens_score(int, int, int);

-- Bestandsdaten auf die aktuelle Formel ziehen. Genau dafür liegen seconds,
-- hints, mistakes, checks und size einzeln in der Tabelle: ein früher
-- eingetragener Lauf wurde nur anders gerechnet (Fehler mit 15 s, ein Hinweis
-- pauschal mit 30 s) – und
-- das lässt sich exakt zurückrechnen, ohne dass jemand etwas neu spielen muss.
-- Idempotent (`is distinct from` schreibt nur, was abweicht), also bei jedem
-- erneuten Ausführen der Datei ein No-Op; created_at bleibt unberührt, die
-- Reihenfolge der Bestenliste ergibt sich danach aus den neuen Werten.
update public.scores
   set score = public.queens_score(seconds, hints, mistakes, checks, size)
 where score is distinct from public.queens_score(seconds, hints, mistakes, checks, size);

-- Untergrenze für die gemeldete Zeit. ABSICHTLICH sehr niedrig: sie war früher
-- `greatest(3, p_size)` – also z. B. 6 Sekunden bei 6×6 – und hat damit echte,
-- schnelle Läufe abgewiesen (ein 6×6 in 5 s ist mit Schnellmodus problemlos
-- machbar). Das war kein Schutz, sondern nur ein Ärgernis: da der Browser seine
-- Zeit selbst meldet, hätte jeder Manipulierende einfach eine „plausible" Zeit
-- geschickt. Abgelehnt wird deshalb nur noch das physikalisch Unmögliche (0 s
-- oder negativ); Funktionalität geht hier vor Schein-Sicherheit.
create or replace function public.queens_min_seconds(p_size int)
  returns int language sql immutable as $$
  select 1;
$$;

-- 3b) Name säubern ------------------------------------------------------------
-- Leerraum zusammenziehen, auf 20 Zeichen kappen – und den Platzhalter, unter dem
-- ein namenloser Eintrag ANGEZEIGT wird ("Anonym" in jeder Sprache der
-- Oberfläche), als leeren Namen speichern. Wer ihn eintippt, meint "kein Name";
-- als echter Name fielen sonst alle, die "Anonym" tippen, zu EINEM Spieler
-- zusammen (der Spielerschlüssel in top_scores/player_rank vergleicht Namen
-- ohne Groß-/Kleinschreibung). Dieselbe Liste steht in js/highscores.js
-- (PLACEHOLDER_NAMES); tests/logic/placeholder-names.mjs gleicht beide ab.
create or replace function public.queens_clean_name(p_name text)
  returns text language sql immutable as $$
  select case
           when lower(v.n) in ('anonym', 'anonymous', 'anonyme', 'anónimo', 'anonimo', 'anônimo', 'аноним')
           then ''
           else v.n
         end
    from (select left(btrim(regexp_replace(coalesce(p_name, ''), '\s+', ' ', 'g')), 20) as n) v;
$$;

-- 4) Eintragen: prüft serverseitig, rechnet den Score, gibt Rang + Gesamt -----
create or replace function public.submit_score(
  p_name text, p_size int, p_difficulty text,
  p_seconds int, p_hints int, p_mistakes int
) returns table (rank bigint, total bigint)
  language plpgsql security definer set search_path = public as $$
declare
  v_name   text;
  v_score  int;
  v_key    text;
  v_recent int;
  v_id     bigint;
  v_at     timestamptz;
begin
  -- Name säubern (Whitespace zusammenfassen, kürzen). Ein leerer Name bleibt
  -- LEER und wird NICHT durch ein Wort ersetzt: die Liste ist mehrsprachig, und
  -- ein gespeichertes "Anonym" würde für immer in der Sprache stehen, in der es
  -- geschrieben wurde. Den Platzhalter setzt der Client beim Anzeigen, also in
  -- der Sprache der lesenden Person (renderScoreList in js/main.js).
  v_name := public.queens_clean_name(p_name);

  -- Wertebereiche prüfen.
  if p_size < 5 or p_size > 14 then raise exception 'bad size'; end if;
  if p_difficulty not in ('easy', 'medium', 'hard') then raise exception 'bad difficulty'; end if;
  if p_seconds is null or p_seconds < queens_min_seconds(p_size) or p_seconds > 86400 then
    raise exception 'implausible time';
  end if;
  if coalesce(p_hints, 0) < 0 or coalesce(p_hints, 0) > 999
     or coalesce(p_mistakes, 0) < 0 or coalesce(p_mistakes, 0) > 9999 then
    raise exception 'bad counters';
  end if;

  -- Best-Effort Rate-Limit: gesalzener Tageshash der Client-IP, max. 20/Minute.
  -- (Hinter dem Supabase-Pooler kann die IP grob sein – daher bewusst locker.)
  v_key := md5(coalesce(host(inet_client_addr()), '') || '|' || current_date::text);
  select count(*) into v_recent from public.scores
    where client_key = v_key and created_at > now() - interval '1 minute';
  if v_recent >= 20 then raise exception 'rate limited'; end if;

  v_score := queens_score(p_seconds, coalesce(p_hints, 0), coalesce(p_mistakes, 0), 0, p_size);

  insert into public.scores (name, size, difficulty, seconds, hints, mistakes, score, client_key)
  values (v_name, p_size, p_difficulty, p_seconds, coalesce(p_hints, 0), coalesce(p_mistakes, 0), v_score, v_key)
  returning id, created_at into v_id, v_at;

  -- Rang = wie viele Einträge VOR diesem stehen, und zwar in exakt der
  -- Reihenfolge, die top_scores ausgibt (Score, dann Zeit, dann Alter). Der
  -- zeilenweise Vergleich unten ist genau diese lexikografische Ordnung.
  --
  -- Gleichstand überholt also NICHT: wer dieselbe Zeit noch einmal erreicht,
  -- steht hinter dem älteren Eintrag. Vorher zählte hier nur `seconds <`, was
  -- den neuen Eintrag bei Gleichstand VOR den bestehenden setzte – der Rang
  -- zeigte dann auf die erste Zeile der Gleichstandsgruppe, während er in der
  -- Liste als letzte steht. Die Oberfläche markierte prompt die falsche Zeile.
  return query
    with bucket as (
      select s.id, s.score, s.seconds, s.created_at from public.scores s
        where s.size = p_size and s.difficulty = p_difficulty
    )
    select (select count(*) + 1 from bucket b
              where (b.score, b.seconds, b.created_at, b.id)
                  < (v_score, p_seconds, v_at, v_id))::bigint,
           (select count(*) from bucket)::bigint;
end;
$$;

-- 4b) Idempotent submit for current clients --------------------------------------
-- The original six-argument function remains for already-cached clients.
create or replace function public.submit_score(
  p_name text, p_size int, p_difficulty text,
  p_seconds int, p_hints int, p_mistakes int, p_submission_id uuid
) returns table (rank bigint, total bigint)
  language plpgsql security definer set search_path = public as $idempotent$
declare
  v_name text; v_score int; v_key text; v_recent int;
  v_id bigint; v_at timestamptz; v_size int; v_difficulty text; v_seconds int;
begin
  if p_submission_id is null then raise exception 'missing submission id'; end if;
  v_name := public.queens_clean_name(p_name);
  if p_size < 5 or p_size > 14 then raise exception 'bad size'; end if;
  if p_difficulty not in ('easy', 'medium', 'hard') then raise exception 'bad difficulty'; end if;
  if p_seconds is null or p_seconds < queens_min_seconds(p_size) or p_seconds > 86400 then
    raise exception 'implausible time';
  end if;
  if coalesce(p_hints, 0) < 0 or coalesce(p_hints, 0) > 999
     or coalesce(p_mistakes, 0) < 0 or coalesce(p_mistakes, 0) > 9999 then
    raise exception 'bad counters';
  end if;

  -- A previous accepted key bypasses the rate limit and is returned as-is.
  select id, size, difficulty, score, seconds, created_at
    into v_id, v_size, v_difficulty, v_score, v_seconds, v_at
    from public.scores where submission_id = p_submission_id;

  if not found then
    v_key := md5(coalesce(host(inet_client_addr()), '') || '|' || current_date::text);
    select count(*) into v_recent from public.scores
      where client_key = v_key and created_at > now() - interval '1 minute';
    if v_recent >= 20 then raise exception 'rate limited'; end if;

    v_score := queens_score(p_seconds, coalesce(p_hints, 0), coalesce(p_mistakes, 0), 0, p_size);
    v_size := p_size; v_difficulty := p_difficulty; v_seconds := p_seconds;
    insert into public.scores (name, size, difficulty, seconds, hints, mistakes, score, client_key, submission_id)
    values (v_name, v_size, v_difficulty, v_seconds, coalesce(p_hints, 0), coalesce(p_mistakes, 0), v_score, v_key, p_submission_id)
    on conflict (submission_id) where submission_id is not null do nothing
    returning id, created_at into v_id, v_at;

    -- A concurrent identical request may have won the unique-index race.
    if not found then
      select id, size, difficulty, score, seconds, created_at
        into v_id, v_size, v_difficulty, v_score, v_seconds, v_at
        from public.scores where submission_id = p_submission_id;
    end if;
  end if;

  return query
    with bucket as (
      select s.id, s.score, s.seconds, s.created_at from public.scores s
        where s.size = v_size and s.difficulty = v_difficulty
    )
    select (select count(*) + 1 from bucket b
              where (b.score, b.seconds, b.created_at, b.id)
                  < (v_score, v_seconds, v_at, v_id))::bigint,
           (select count(*) from bucket)::bigint;
end;
$idempotent$;

-- 4c) Einreichung MIT Prüfungen --------------------------------------------------
-- Wie 4b, plus p_checks. Eine eigene Überladung statt eines Defaults an 4b: mit
-- `p_checks int default 0` wäre ein Aufruf mit sieben benannten Argumenten für
-- PostgREST mehrdeutig. Der Client schickt p_checks nur, wenn er > 0 ist; eine
-- Partie ohne Prüfung läuft also weiter über 4b und funktioniert auch gegen eine
-- Datenbank, auf der diese Datei noch nicht neu ausgeführt wurde.
create or replace function public.submit_score(
  p_name text, p_size int, p_difficulty text,
  p_seconds int, p_hints int, p_mistakes int, p_submission_id uuid, p_checks int
) returns table (rank bigint, total bigint)
  language plpgsql security definer set search_path = public as $checked$
declare
  v_name text; v_score int; v_key text; v_recent int;
  v_id bigint; v_at timestamptz; v_size int; v_difficulty text; v_seconds int;
begin
  if p_submission_id is null then raise exception 'missing submission id'; end if;
  v_name := public.queens_clean_name(p_name);
  if p_size < 5 or p_size > 14 then raise exception 'bad size'; end if;
  if p_difficulty not in ('easy', 'medium', 'hard') then raise exception 'bad difficulty'; end if;
  if p_seconds is null or p_seconds < queens_min_seconds(p_size) or p_seconds > 86400 then
    raise exception 'implausible time';
  end if;
  if coalesce(p_hints, 0) < 0 or coalesce(p_hints, 0) > 999
     or coalesce(p_mistakes, 0) < 0 or coalesce(p_mistakes, 0) > 9999
     or coalesce(p_checks, 0) < 0 or coalesce(p_checks, 0) > 9999 then
    raise exception 'bad counters';
  end if;

  select id, size, difficulty, score, seconds, created_at
    into v_id, v_size, v_difficulty, v_score, v_seconds, v_at
    from public.scores where submission_id = p_submission_id;

  if not found then
    v_key := md5(coalesce(host(inet_client_addr()), '') || '|' || current_date::text);
    select count(*) into v_recent from public.scores
      where client_key = v_key and created_at > now() - interval '1 minute';
    if v_recent >= 20 then raise exception 'rate limited'; end if;

    v_score := queens_score(p_seconds, coalesce(p_hints, 0), coalesce(p_mistakes, 0),
                            coalesce(p_checks, 0), p_size);
    v_size := p_size; v_difficulty := p_difficulty; v_seconds := p_seconds;
    insert into public.scores (name, size, difficulty, seconds, hints, mistakes, checks, score, client_key, submission_id)
    values (v_name, v_size, v_difficulty, v_seconds, coalesce(p_hints, 0), coalesce(p_mistakes, 0),
            coalesce(p_checks, 0), v_score, v_key, p_submission_id)
    on conflict (submission_id) where submission_id is not null do nothing
    returning id, created_at into v_id, v_at;

    if not found then
      select id, size, difficulty, score, seconds, created_at
        into v_id, v_size, v_difficulty, v_score, v_seconds, v_at
        from public.scores where submission_id = p_submission_id;
    end if;
  end if;

  return query
    with bucket as (
      select s.id, s.score, s.seconds, s.created_at from public.scores s
        where s.size = v_size and s.difficulty = v_difficulty
    )
    select (select count(*) + 1 from bucket b
              where (b.score, b.seconds, b.created_at, b.id)
                  < (v_score, v_seconds, v_at, v_id))::bigint,
           (select count(*) from bucket)::bigint;
end;
$checked$;

-- 5) Bestenliste lesen (nur unbedenkliche Spalten, best-first) -----------------
-- created_at wird MITGELIEFERT: die Oberfläche zeigt daneben das Alter des
-- Eintrags ("vor 3 Tagen"). Das ist unbedenklich – der Zeitpunkt einer Übermittlung
-- verrät nichts über die Person, und ohne ihn wirkt eine Liste eingefroren.
--
-- p_since (optional) begrenzt die Liste auf Einträge ab diesem Zeitpunkt, also
-- die zeitlich begrenzte Wertung. NULL = alle. Der Client schickt den Parameter
-- nur, wenn er ihn braucht; ein Aufruf ohne ihn ist exakt der alte.
--
-- DECKEL PRO SPIELER, dynamisch. Gemessen (8x8 schwer, September 2026): 83
-- Einträge von drei Namen, einer davon auf 34 der ersten 50 Plätze. Wer neu
-- dazukommt, findet sich dann weit hinten zwischen den Wiederholungen eines
-- Einzelnen – genau der Spieler, den man halten will. Deshalb zeigt die Liste
-- je Spieler höchstens
--
--     per_player = aufrunden(p_limit / Anzahl Spieler im Bucket), mindestens 1
--
-- seiner besten Einträge. Bei drei Spielern und 50 Plätzen sind das 17, bei
-- zehn Spielern 5, ab 50 Spielern einer. Die Liste bleibt also voll, solange
-- wenige spielen, und wird von allein zur Bestenliste der Spieler, wenn es
-- viele werden – ohne dass jemand je eine Zahl nachstellen muss. Gezählt wird
-- im selben Ausschnitt, der auch gezeigt wird (Bucket, und bei p_since das
-- Zeitfenster), sodass der Zeitraum-Reiter seinen eigenen, passenden Deckel hat.
--
-- Der Deckel ist NUR Anzeige. Nichts wird gelöscht; submit_score() rechnet den
-- Einreichungsrang weiter über alle Zeilen, player_rank() zählt Spieler, und
-- die eigene lokale Liste des Spielers bleibt vollständig. `hidden` meldet, wie
-- viele Zeilen der Deckel in diesem Ausschnitt zurückhält, damit die Oberfläche
-- das sagen kann, statt Einträge scheinbar verschwinden zu lassen.
--
-- AB 100 EINREICHUNGEN NUR NOCH DER BESTE JE SPIELER (seit 2026-12). Der
-- dynamische Deckel ist für die Anlaufzeit gedacht, in der wenige Namen eine
-- Liste füllen sollen. Hat ein Bucket (Größe × Schwierigkeit) einmal 100
-- Einreichungen, ist er "erwachsen": dann zeigt die Liste je Spieler genau
-- seinen besten Eintrag, Listenplatz und Spielerrang (player_rank) fallen
-- zusammen. Gezählt wird über den GANZEN Bucket, nicht über das Zeitfenster –
-- die Schwelle beschreibt, wie reif die Wertung ist, und der Zeitraum-Reiter
-- desselben Buckets soll nicht nach anderen Regeln zählen als die Gesamtliste.
-- Die Zahl steht in queens_best_only_from() (5a), damit die Tests sie nicht
-- abschreiben müssen.
--
-- Der Spielerschlüssel ist exakt der von player_rank() (5c): ein Paar aus
-- Anonym-Kennzeichen und Text, namenlose Zeilen jede für sich. Anonyme
-- Einreichungen werden also nie zusammengefasst und nie gekappt.
--
-- Kosten: statt eines begrenzten Indexscans jetzt der ganze Bucket mit einer
-- Fensterfunktion. Ein Bucket hält Hunderte Zeilen, nicht Millionen.
--
-- ACHTUNG beim erneuten Ausführen: die Rückgabespalten haben sich geändert
-- (per_player, hidden, seit 2026-12 games), und das kann `create or replace` in Postgres nicht –
-- deshalb die `drop` davor. Zwischen drop und create existiert die Funktion
-- innerhalb der Transaktion des Ausroll-Workflows nicht sichtbar für andere;
-- beim Kopieren von Hand fällt ein Aufruf genau in dieser Lücke im Spiel auf
-- "nicht erreichbar" zurück, was folgenlos ist. Daten werden nicht angefasst.
-- 5a) Ab wie vielen Einreichungen je Bucket die Liste nur noch den besten
-- Eintrag je Spieler zeigt (siehe "AB 100 EINREICHUNGEN" oben).
create or replace function public.queens_best_only_from()
  returns int language sql immutable as $$ select 100 $$;

drop function if exists public.top_scores(int, text, int);
drop function if exists public.top_scores(int, text, int, timestamptz);
create or replace function public.top_scores(
  p_size int, p_difficulty text, p_limit int default 10, p_since timestamptz default null
) returns table (name text, seconds int, hints int, mistakes int, checks int, score int,
                 created_at timestamptz, per_player int, hidden int, games int)
  language sql security definer set search_path = public stable as $top_scores$
  with lim as (
    select least(greatest(coalesce(p_limit, 10), 1), 100) as n
  ),
  bucket as (
    select s.id, s.name, s.seconds, s.hints, s.mistakes, s.checks, s.score, s.created_at,
           btrim(coalesce(s.name, '')) = '' as anon,
           case when btrim(coalesce(s.name, '')) = ''
                then s.id::text
                else lower(btrim(s.name)) end as pkey
      from public.scores s
     where s.size = p_size and s.difficulty = p_difficulty
       and (p_since is null or s.created_at >= p_since)
  ),
  ranked as (
    -- nth = der wievielte beste Eintrag seines Spielers, in der Ordnung der
    -- Liste. `id` als letztes Kriterium macht die Ordnung total: created_at
    -- allein könnte bei zwei exakt gleichzeitigen Einträgen kippen, und
    -- submit_score rechnet den Rang in genau dieser Reihenfolge aus.
    -- games = wie viele Partien dieser Spieler im gezeigten Ausschnitt hat (die
    -- Plakette "×30" hinter dem Namen); eine anonyme Zeile ist ihr eigener
    -- Spieler und hat daher immer 1.
    select b.*,
           row_number() over (partition by b.anon, b.pkey
                              order by b.score, b.seconds, b.created_at, b.id) as nth,
           count(*) over (partition by b.anon, b.pkey) as games
      from bucket b
  ),
  cap as (
    select case
             when (select count(*) from public.scores s
                    where s.size = p_size and s.difficulty = p_difficulty)
                  >= public.queens_best_only_from()
             then 1
             else greatest(1, ceil((select n from lim)::numeric
                                   / greatest(count(distinct (b.anon, b.pkey)), 1)))
           end::int as per_player
      from bucket b
  )
  select r.name, r.seconds, r.hints, r.mistakes, r.checks, r.score, r.created_at,
         c.per_player,
         (select count(*) from ranked x where x.nth > c.per_player)::int,
         r.games::int
    from ranked r cross join cap c
   where r.nth <= c.per_player
   order by r.score asc, r.seconds asc, r.created_at asc, r.id asc
   limit (select n from lim);
$top_scores$;

-- 5b) Wie voll ist ein Bucket – insgesamt und im Zeitfenster? ------------------
-- Grundlage für die *adaptive* Zeitwertung: die Oberfläche bietet sie nur an,
-- wo das Fenster wirklich ein Feld enthält (sonst stünde da "Platz 1 von 2").
-- Zwei Zahlen statt einer, weil auch der umgekehrte Fall zählt: liegt alles
-- innerhalb des Fensters, ist die Zeitwertung nur eine Kopie der Gesamtliste und
-- wird ebenfalls weggelassen.
create or replace function public.score_counts(
  p_size int, p_difficulty text, p_since timestamptz default null
) returns table (total bigint, recent bigint)
  language sql security definer set search_path = public stable as $$
  select count(*)::bigint,
         count(*) filter (where p_since is null or s.created_at >= p_since)::bigint
    from public.scores s
    where s.size = p_size and s.difficulty = p_difficulty;
$$;

-- 5c) Rang auf SPIELER-Ebene statt auf Eintrags-Ebene --------------------------
-- WARUM ES DAS GIBT: `scores` hält eine Zeile je eingereichter Partie, und ein
-- Vielspieler erzeugt davon beliebig viele. Gemessen (8x8 schwer, September
-- 2026): 83 Einträge von DREI Namen, 34 der ersten 50 Plätze von einer Person.
-- "Platz 28 von 83" liest sich dann wie ein Feld aus 83 Menschen, obwohl der
-- Einreichende in Wahrheit Dritter von dreien ist – und das demotiviert genau
-- die neuen Spieler, die man halten möchte.
--
-- Diese Funktion beantwortet deshalb die andere Frage: "Der wievielte SPIELER
-- bin ich?" Sie löscht nichts und zählt über ALLE Zeilen. Die Liste selbst
-- kappt inzwischen top_scores() (Abschnitt 5) pro Spieler, mit genau diesem
-- Spielerschlüssel – ändert man ihn hier, muss er dort mit.
--
-- SPIELER-SCHLÜSSEL: ein Paar aus einem Anonym-Kennzeichen und einem Text, NICHT
-- ein Text allein. Benannte Spieler gruppieren über (false, normalisierter Name),
-- namenlose Zeilen über (true, id) – jede für sich, denn sonst fielen sämtliche
-- anonymen Einreichungen aller Menschen weltweit in eine einzige Zeile zusammen.
--
-- Dass das Kennzeichen eine eigene Spalte ist und kein Präfix im Text, ist der
-- Punkt: ein früherer Entwurf schrieb 'row:' || id und ließ damit den Namen
-- "row:17" mit der anonymen Zeile 17 verschmelzen. Der Name ist freier Text,
-- also ist JEDES Präfix ein wählbarer Name – nachgewiesen wurden dabei ein um
-- eins zu kleines `total` und, schlimmer, die Bestzeit des anonymen Spielers,
-- die dem benannten zugeschrieben wurde. Ein Textraum, den Nutzereingaben
-- teilen, kann nicht sicher partitioniert werden; zwei Spalten können es.
--
-- Der Name ist im Übrigen nicht besetzt; wer einen fremden tippt, verschmilzt
-- mit ihm. Das nimmt niemandem etwas (es verschenkt nur den eigenen Platz) und
-- ist der Preis dafür, ohne eine persistente Gerätekennung auszukommen.
--
-- WELCHE ZEILE SIND WIR? Mit Namen: unsere beste. Ohne Namen gibt es keinen
-- Schlüssel, unter dem man uns suchen könnte – deshalb nennt der Client die
-- submission_id, die submit_score() ohnehin schon führt, und wir lesen genau
-- diese Zeile. Die frühere Heuristik "die jüngste namenlose Zeile mit diesem
-- Wert" war angreifbar durch schlichtes Timing: reicht ein zweiter anonymer
-- Client zwischen submit_score und player_rank denselben Wert ein, bekommt der
-- erste den Rang der fremden Zeile. Die Heuristik bleibt nur für Clients ohne
-- submission_id (die alte Sechs-Parameter-Variante von submit_score) übrig.
--
-- GLEICHSTAND: exakt dieselbe totale Ordnung wie submit_score() und
-- top_scores() – Score, dann Zeit, dann Alter, dann id. Wer gleichzieht,
-- überholt also nicht, und zwei Spieler mit identischer Bestzeit bekommen
-- verschiedene Plätze (der ältere Eintrag steht vorn). Der Zeilenvergleich
-- unten IST diese lexikografische Ordnung; dass wir selbst nicht kleiner als
-- wir selbst sind, schließt uns dabei von allein aus.
--
-- AUFRUFVERTRAG: erst NACH einem bestätigten submit_score() aufrufen. Findet
-- die Funktion die eigene Zeile nicht, gibt sie GAR KEINE Zeile zurück statt zu
-- raten – der Client fällt dann still auf die alte Anzeige zurück.
--
-- ACHTUNG beim erneuten Ausführen: die Signatur hat sich um p_submission_id
-- erweitert, und eine neue Parameterliste legt in Postgres eine ZWEITE Funktion
-- an, statt die alte zu ersetzen – daher das `drop` davor. Daten werden dabei
-- nicht angefasst.
drop function if exists public.player_rank(int, text, text, int, int);
create or replace function public.player_rank(
  p_size int, p_difficulty text, p_name text,
  p_score int default null, p_seconds int default null,
  p_submission_id uuid default null
) returns table (rank bigint, total bigint, is_best boolean)
  language sql security definer set search_path = public stable as $player_rank$
  with bucket as (
    select s.id, s.score, s.seconds, s.created_at, s.submission_id,
           btrim(coalesce(s.name, '')) = '' as anon,
           case when btrim(coalesce(s.name, '')) = ''
                then s.id::text
                else lower(btrim(s.name)) end as pkey
      from public.scores s
     where s.size = p_size and s.difficulty = p_difficulty
  ),
  best as (
    -- Je Spieler genau seine beste Zeile, in der Ordnung der Bestenliste.
    -- Gruppiert wird über BEIDE Schlüsselspalten, siehe oben.
    select distinct on (b.anon, b.pkey)
           b.anon, b.pkey, b.score, b.seconds, b.created_at, b.id
      from bucket b
     order by b.anon, b.pkey, b.score asc, b.seconds asc, b.created_at asc, b.id asc
  ),
  me as (
    -- Genau ein Zweig kann Zeilen liefern: der erste verlangt einen Namen, die
    -- beiden anderen dessen Abwesenheit und schließen sich über p_submission_id
    -- gegenseitig aus. `pref` hält die Reihenfolge trotzdem fest, damit die
    -- Auswahl nicht von der Auswertungsreihenfolge des UNION abhängt.
    select 0 as pref, b.score, b.seconds, b.created_at, b.id
      from best b
     where not b.anon
       and b.pkey = nullif(lower(btrim(coalesce(p_name, ''))), '')
    union all
    -- Namenlos, aber identifizierbar: die Zeile, die dieser Einreichung gehört.
    select 1 as pref, b.score, b.seconds, b.created_at, b.id
      from bucket b
     where nullif(lower(btrim(coalesce(p_name, ''))), '') is null
       and p_submission_id is not null
       and b.submission_id = p_submission_id
    union all
    -- Namenlos und ohne submission_id: nur noch die alte Heuristik möglich.
    select 2 as pref, b.score, b.seconds, b.created_at, b.id
      from bucket b
     where nullif(lower(btrim(coalesce(p_name, ''))), '') is null
       and p_submission_id is null
       and b.anon
       and b.score = p_score and b.seconds = p_seconds
     order by pref, created_at desc, id desc
     limit 1
  )
  select (select count(*) + 1 from best b
            where (b.score, b.seconds, b.created_at, b.id)
                < (m.score, m.seconds, m.created_at, m.id))::bigint,
         (select count(*) from best)::bigint,
         (m.score, m.seconds) is not distinct from (p_score, p_seconds)
    from me m;
$player_rank$;

-- 5d) Spielerkarte: Statistik EINES benannten Spielers in einem Bucket ----------
-- Hinter dem Tipp auf einen Namen in der globalen Liste. Seit die Liste je
-- Spieler nur noch den besten Eintrag zeigt, ist der Aufwand der Vielspieler
-- unsichtbar geworden; die Karte gibt ihn zurück: Partien hier und insgesamt,
-- Bestzeit, typische Zeit (Median, robust gegen Ausreißer), Rang unter den
-- Spielern und die Scores selbst für den Zeitenstreifen.
--
-- Bewusst sparsam mit Zeit: last_day ist auf den Tag gekürzt – die Oberfläche
-- zeigt nur "vor 3 Tagen", und eine Uhrzeit verriete, WANN jemand spielt. Kein
-- erstes Datum, keine Uhrzeiten, keine Hinweise/Fehler je Partie.
--
-- Nur für benannte Spieler: eine leere Eingabe liefert keine Zeile (eine
-- anonyme Zeile gehört niemandem). Der Name wird wie überall normalisiert
-- (lower/btrim), derselbe Schlüssel wie in player_rank() und top_scores().
-- rank/players zählen Spieler über den ganzen Bucket in der Ordnung der Liste,
-- mit den Gleichstandsregeln von player_rank(). `scores` sind höchstens die
-- letzten 500 Partien, chronologisch – genug für jeden Streifen, und eine
-- Antwort bleibt klein. Optional wie alles hier: ein Client gegen eine Datenbank
-- ohne diese Funktion bekommt 404 und zeigt einfach keine Karte.
create or replace function public.player_stats(
  p_size int, p_difficulty text, p_name text
) returns table (games int, best int, median int, last_day date, rank bigint, players bigint,
                 total_games int, boards int, scores int[])
  language sql security definer set search_path = public stable as $player_stats$
  with me as (
    select nullif(lower(btrim(coalesce(p_name, ''))), '') as k
  ),
  bucket as (
    select s.id, s.score, s.seconds, s.created_at,
           btrim(coalesce(s.name, '')) = '' as anon,
           case when btrim(coalesce(s.name, '')) = ''
                then s.id::text
                else lower(btrim(s.name)) end as pkey
      from public.scores s
     where s.size = p_size and s.difficulty = p_difficulty
  ),
  mine as (
    select b.* from bucket b, me where not b.anon and b.pkey = me.k
  ),
  best as (
    select distinct on (b.anon, b.pkey)
           b.anon, b.pkey, b.score, b.seconds, b.created_at, b.id
      from bucket b
     order by b.anon, b.pkey, b.score asc, b.seconds asc, b.created_at asc, b.id asc
  ),
  my_best as (
    select b.* from best b, me where not b.anon and b.pkey = me.k
  ),
  everywhere as (
    select count(*)::int as total_games,
           count(distinct (s.size, s.difficulty))::int as boards
      from public.scores s, me
     where btrim(coalesce(s.name, '')) <> '' and lower(btrim(s.name)) = me.k
  ),
  recent as (
    select m.score, m.created_at, m.id from mine m
     order by m.created_at desc, m.id desc
     limit 500
  )
  select (select count(*) from mine)::int,
         mb.score,
         (select percentile_disc(0.5) within group (order by m.score) from mine m)::int,
         (select max(m.created_at) from mine m)::date,
         (select count(*) + 1 from best b
           where (b.score, b.seconds, b.created_at, b.id)
               < (mb.score, mb.seconds, mb.created_at, mb.id))::bigint,
         (select count(*) from best)::bigint,
         e.total_games,
         e.boards,
         (select array_agg(r.score order by r.created_at, r.id) from recent r)
    from my_best mb cross join everywhere e;
$player_stats$;

-- 6) Ausführrechte nur für diese Funktionen ------------------------------------
grant execute on function public.submit_score(text, int, text, int, int, int) to anon;
grant execute on function public.submit_score(text, int, text, int, int, int, uuid) to anon;
grant execute on function public.submit_score(text, int, text, int, int, int, uuid, int) to anon;
grant execute on function public.top_scores(int, text, int, timestamptz) to anon;
grant execute on function public.score_counts(int, text, timestamptz) to anon;
grant execute on function public.player_rank(int, text, text, int, int, uuid) to anon;
grant execute on function public.player_stats(int, text, text) to anon;

-- 7) Auswertung: Lesen für den Wochenbericht -----------------------------------
-- .github/workflows/weekly-report.yml wertet einmal pro Woche die Aktivität aus
-- (tools/weekly-report.mjs) und liest die Tabelle dafür DIREKT, nicht über die
-- Funktionen oben: top_scores() gibt client_key bewusst nie heraus, und genau
-- den braucht die Zählung aktiver Geräte. Gelesen wird als service_role, der
-- RLS umgeht.
--
-- Der service_role-Key gehört ausschließlich in das GitHub-Secret
-- SUPABASE_SERVICE_KEY. Er darf NIE in js/leaderboard.js oder sonst in den
-- Browser – dort steht der öffentliche anon-Key, und das ist der Unterschied
-- zwischen "lesbar" und "beschreibbar von jedem".
--
-- In Supabase hat service_role diese Rechte meist schon über die
-- Default-Privileges; das Grant ist idempotent und macht die Abhängigkeit
-- ausdrücklich, statt sie zu vermuten.
grant select on public.scores to service_role;

-- 8) Anonyme Spielzähler (Pings) -----------------------------------------------
-- Die Rangliste weiß nur von Partien, die gelöst UND eingereicht wurden. Alles
-- davor – geöffnet, angefangen, gelöst-aber-nicht-eingereicht – war bisher
-- unsichtbar. Diese Tabelle schließt die Lücke, und zwar bewusst ALS ZÄHLER,
-- nicht als Ereignisprotokoll:
--
--   * Eine Zeile ist ein Zähler je (Stunde, Art, Quelle, Größe, Schwierigkeit).
--     Es gibt KEINE Zeile pro Spiel, keine IP, keinen client_key, keine Sitzung,
--     kein Cookie, keine Kennung irgendeiner Art. Aus einem Zähler lässt sich
--     nichts auf eine Person zurückrechnen – es ist schlicht eine Zahl, die um
--     eins steigt.
--   * Stundenauflösung, nicht Tag: der Wochenbericht läuft montags um 06:00 UTC
--     und muss sein Fenster ohne Überlappung an das des Vorberichts anschließen
--     können. Ein Tageszähler ließe sich an einer 06:00-Grenze nicht teilen.
--
-- GETRENNT VON DER RANGLISTE, und das ist der Punkt: `scores` und `play_stats`
-- werden nie addiert. Einreichungen zählt weiterhin ausschließlich `scores`
-- (exakt, mit Namen und Zeiten), Pings zählen ausschließlich hier. Es gibt
-- deshalb absichtlich KEINE Ping-Art "eingereicht" – die gäbe es dann zweimal.
-- Die drei Arten stehen zueinander wie ein Trichter:
--
--   app_open  → game_start → game_win → (Einreichung, aus `scores`)
--
-- QUELLE: 'web' ist echtes Spiel, 'test' ein automatisierter Browser-Testlauf
-- (js/stats.js erkennt ihn an navigator.webdriver), 'dev' eine lokale
-- Entwicklungsinstanz. Der Bericht rechnet nur mit 'web' und weist die anderen
-- getrennt aus – so verfälschen Testläufe die Statistik nicht, bleiben aber
-- sichtbar.
create table if not exists public.play_stats (
  bucket_hour timestamptz not null,
  kind        text        not null,
  source      text        not null,
  -- 0 bzw. '' heißt "nicht brettbezogen" (app_open gilt keiner Größe).
  size        int         not null default 0,
  difficulty  text        not null default '',
  count       bigint      not null default 0,
  primary key (bucket_hour, kind, source, size, difficulty)
);

-- Rate-Limit-Hilfstabelle. Sie hält NUR den täglich gesalzenen IP-Hash (wie das
-- Rate-Limit in submit_score) und einen Zähler, keine Ereignisse. Dass sie
-- überhaupt nötig ist, liegt daran, dass bump_stat für anon offen ist: ohne
-- Bremse könnte eine Schleife den Wochenbericht beliebig aufblasen.
create table if not exists public.stat_limits (
  client_key   text        primary key,
  window_start timestamptz not null,
  hits         int         not null
);

alter table public.play_stats  enable row level security;
alter table public.stat_limits enable row level security;
revoke all on public.play_stats  from anon, authenticated;
revoke all on public.stat_limits from anon, authenticated;

-- Einen Zähler um eins erhöhen. Fire-and-forget: der Client wartet die Antwort
-- nicht ab und kann mit einem Fehler ohnehin nichts anfangen, deshalb wird
-- Unsinn STILL verworfen (`return`) statt mit einer Exception beantwortet. Was
-- durchkommt, ist damit per Konstruktion aus der erlaubten Wertemenge – die
-- Tabelle kann keine erfundenen Arten, Quellen oder Größen enthalten.
create or replace function public.bump_stat(
  p_kind text, p_source text, p_size int default 0, p_difficulty text default ''
) returns void
  language plpgsql security definer set search_path = public as $bump$
declare
  v_size int;
  v_diff text;
  v_key  text;
  v_hits int;
  v_minute timestamptz := date_trunc('minute', now());
begin
  if p_kind   not in ('app_open', 'game_start', 'game_win') then return; end if;
  if p_source not in ('web', 'test', 'dev')                 then return; end if;
  v_size := coalesce(p_size, 0);
  if v_size <> 0 and (v_size < 5 or v_size > 14) then return; end if;
  v_diff := coalesce(p_difficulty, '');
  if v_diff <> '' and v_diff not in ('easy', 'medium', 'hard') then return; end if;

  -- Best-Effort-Bremse: 60 Pings je Minute und Client. Ein echter Spieler
  -- erzeugt eine Handvoll pro Stunde; 60 trifft nur Schleifen.
  v_key := md5(coalesce(host(inet_client_addr()), '') || '|' || current_date::text);
  insert into public.stat_limits as l (client_key, window_start, hits)
  values (v_key, v_minute, 1)
  on conflict (client_key) do update
    set window_start = case when l.window_start < v_minute then v_minute else l.window_start end,
        hits         = case when l.window_start < v_minute then 1 else l.hits + 1 end
  returning l.hits into v_hits;
  if v_hits > 60 then return; end if;

  -- Gelegentlich aufräumen. Die Tabelle ist klein und ihr Inhalt ist nach einem
  -- Tag wertlos (der Hash-Salt wechselt täglich); ein Vollscan bei jedem Ping
  -- wäre trotzdem Verschwendung.
  if random() < 0.01 then
    delete from public.stat_limits where window_start < now() - interval '1 day';
  end if;

  insert into public.play_stats as s (bucket_hour, kind, source, size, difficulty, count)
  values (date_trunc('hour', now()), p_kind, p_source, v_size, v_diff, 1)
  on conflict (bucket_hour, kind, source, size, difficulty)
    do update set count = s.count + 1;
end;
$bump$;

grant execute on function public.bump_stat(text, text, int, text) to anon;
-- Gelesen wird nur vom Wochenbericht (tools/weekly-report.mjs), wie `scores`.
grant select on public.play_stats to service_role;

-- AUSROLLEN ---------------------------------------------------------------------
-- Diese Datei wird von .github/workflows/deploy-sql.yml automatisch angewendet,
-- sobald sie auf `main` landet (Secret: SUPABASE_DB_URL). Von Hand kopieren ist
-- also nur noch der Notnagel, wenn der Workflow nicht laufen kann.
--
-- Muss es doch von Hand sein, reicht der geänderte Abschnitt. Die Abschnitte
-- sind in sich abgeschlossen; Stand dieser Datei:
--
--   Abschnitt 1    (Zeilen  29–62)   Tabelle (+ Spalte checks)     ← zuletzt geändert
--   Abschnitt 3    (Zeilen  67–127)  Score-Formel + Backfill       ← zuletzt geändert
--   Abschnitt 4–4c (Zeilen 128–320)  submit_score (drei Formen)    ← zuletzt geändert
--   Abschnitt 5    (Zeilen 321–407)  top_scores – Deckel pro Spieler, checks
--   Abschnitt 5b   (Zeilen 408–423)  score_counts
--   Abschnitt 5c   (Zeilen 424–536)  player_rank
--   Abschnitt 6    (Zeilen 537–544)  Ausführrechte – nach 4c/5 immer mitnehmen,
--                                    weil `drop function` die Rechte mitlöscht
--   Abschnitt 8    (Zeilen 562–…)    bump_stat
--
-- Die Zeilennummern verschieben sich, sobald jemand oberhalb etwas einfügt —
-- deshalb stehen die Abschnittsnummern daneben, und deshalb ist der Workflow
-- der eigentliche Weg.

-- MIGRATION für bereits eingerichtete Projekte ---------------------------------
-- Die ganze Datei erneut auszuführen ist immer sicher (alles ist `if not exists`
-- bzw. `create or replace`, keine Daten werden angefasst). Wer nur die Änderung
-- will, führt genau diesen Block aus:
--
--   2026-12: Spielerkarte. top_scores() liefert zusätzlich `games` (Partien des
--   Spielers im gezeigten Ausschnitt; daher drop + create wie 2026-09), neu ist
--   player_stats() (5d) samt grant. Ohne diese Migration zeigt die Liste keine
--   Plakette und der Name öffnet keine Karte – sonst ändert sich nichts.
--
--   2026-12: Ab 100 Einreichungen je Bucket nur noch der beste Eintrag je
--   Spieler (top_scores, Abschnitt 5; Schwelle in queens_best_only_from(), 5a).
--   Rückgabespalten unverändert, nichts wird gelöscht. Dazu queens_clean_name()
--   (3b): ein eingetippter Platzhalter ("Anonym", "Anonymous", …) wird als leerer
--   Name gespeichert, damit nicht alle, die ihn tippen, zu einem Spieler
--   verschmelzen; alle submit_score()-Varianten rufen sie. Ohne diese Migration
--   bleibt es beim dynamischen Deckel – der Client braucht sie nicht.
--
--   2026-09: Deckel pro Spieler in der globalen Liste (top_scores, Abschnitt 5).
--   Jeder Spieler zeigt höchstens aufrunden(p_limit / Spieler im Bucket) seiner
--   besten Einträge; nichts wird gelöscht. Neue Rückgabespalten per_player und
--   hidden, daher `drop` + `create` – danach Abschnitt 6 (Rechte) erneut. Ein
--   Client ohne diese Änderung liest die zusätzlichen Spalten einfach nicht.
--
--   2026-09: Feldgrößen 13 und 14 zugelassen. Vorher wies `submit_score` (und
--   `submit_score_v2`) jede Größe über 12 mit "bad size" (P0001, HTTP 400) ab –
--   bis diese Datei erneut läuft, kommt ein 13×13- oder 14×14-Ergebnis also als
--   ABGELEHNT zurück, nicht als "nicht erreichbar" (rejectionCopy in main.js
--   sagt das auch so), und landet weiterhin in der lokalen Bestenliste. Das
--   Spiel selbst funktioniert ohne diese Migration vollständig; nur die globale
--   Liste kennt die zwei neuen Buckets dann nicht.
--
--     -- in submit_score, submit_score_v2 UND bump_stat die Grenze `> 12`
--     -- auf `> 14` anheben; am einfachsten durch erneutes Ausführen der
--     -- ganzen Datei (Abschnitt 3 und 8).
--
--   Die drei Stellen verhalten sich unterschiedlich, wenn sie alt bleiben:
--   submit_score und submit_score_v2 LEHNEN ab (P0001 „bad size", HTTP 400,
--   im Debug-Export als submitFailure sichtbar), bump_stat verwirft den Ping
--   dagegen STILL – die Spielzähler für 13×13/14×14 fehlen dann im
--   Wochenbericht, ohne dass irgendwo ein Fehler auftaucht.
--
--   2026-07: Zeit-Untergrenze gelockert. Vorher `greatest(3, p_size)`, was echte
--   schnelle Läufe mit "implausible time" (Fehlercode P0001, HTTP 400) abwies –
--   z. B. ein 6×6 in 5 s. Neu: nur noch 0/negativ wird abgelehnt.
--
--     create or replace function public.queens_min_seconds(p_size int)
--       returns int language sql immutable as $$
--       select 1;
--     $$;
--
-- Bereits abgewiesene Einträge sind nicht nachträglich rekonstruierbar (sie
-- wurden nie geschrieben) – sie liegen aber lokal auf dem Gerät des Spielenden,
-- weil die lokale Bestenliste vor dem Senden gespeichert wird.
--
--   2026-07: Namenloser Eintrag wird nicht mehr serverseitig "Anonym" genannt.
--   Die Oberfläche gibt es jetzt auf Deutsch und Englisch (weitere Sprachen
--   folgen), und ein gespeicherter Name ist unveränderlich – er stünde also bei
--   allen Lesenden auf Deutsch. Neu wird der leere Name leer gespeichert; den
--   Platzhalter setzt der Client in seiner eigenen Sprache. Nur diese eine Zeile
--   entfällt in submit_score():
--
--     if v_name = '' then v_name := 'Anonym'; end if;
--
--   Am einfachsten die Datei komplett erneut ausführen. Bereits gespeicherte
--   "Anonym"-Zeilen bleiben, wie sie sind – sie nachträglich zu leeren wäre
--   möglich, aber nicht nötig:
--
--     -- optional, nur falls Altbestand vereinheitlicht werden soll:
--     -- update public.scores set name = '' where name = 'Anonym';
--
--   2026-08: Zeitbezug in der Rangliste. top_scores() liefert jetzt created_at
--   mit (Alter pro Zeile: "vor 3 Tagen") und kennt den optionalen Parameter
--   p_since für eine Wertung der letzten N Tage; neu dazu kommen score_counts()
--   und ein Index auf (size, difficulty, created_at). Bestandsdaten reichen
--   dafür aus: created_at steht seit der Ersteinrichtung auf jeder Zeile, die
--   Zeitwertung gilt also rückwirkend. Am einfachsten die ganze Datei erneut
--   ausführen (Abschnitte 1, 5, 5b und 6). Wer nur den Kern will:
--
--     create index if not exists scores_recent_idx
--       on public.scores (size, difficulty, created_at);
--     drop function if exists public.top_scores(int, text, int);
--     -- danach top_scores() und score_counts() aus Abschnitt 5/5b anlegen
--     -- und die grants aus Abschnitt 6 erneut setzen.
--
--   Das `drop` ist nötig, weil sich die Rückgabespalten ändern – `create or
--   replace` allein reicht dafür in Postgres nicht. Die anschließend erzeugte
--   Funktion hat vier Parameter, der vierte mit Default; ein alter Client, der
--   nur p_size/p_difficulty/p_limit schickt, wird von PostgREST weiterhin
--   korrekt aufgelöst und läuft unverändert.
--
--   Solange diese Migration NICHT gelaufen ist, verhält sich das Spiel wie
--   bisher: kein Alter an den Zeilen (created_at fehlt in der Antwort), keine
--   Zeitwertung (score_counts antwortet 404, und die Oberfläche bietet den
--   Reiter dann gar nicht erst an). Beides fällt still zurück, nichts bricht.
--
--   2026-08: Gleichstand überholt nicht mehr. submit_score() zählt den Rang
--   jetzt in derselben Reihenfolge, die top_scores ausgibt (Score, Zeit, Alter);
--   vorher landete ein neuer Eintrag bei exaktem Gleichstand VOR dem älteren,
--   sodass gemeldeter Rang und Listenposition um eine Zeile auseinanderfielen.
--   Nur die Funktion erneut ausführen (Abschnitt 4) – kein drop nötig, die
--   Signatur bleibt gleich, Daten werden nicht angefasst. Ohne diese Migration
--   markiert die Oberfläche trotzdem die richtige Zeile (sie verlässt sich nicht
--   mehr auf den Rang); nur die Statuszeile kann bei Gleichstand einen Platz zu
--   gut anzeigen.

-- (Überholt durch „Hilfen kosten je Zeile“ weiter unten: die Drei-Parameter-
-- Form von queens_score() gibt es nicht mehr. Stehen gelassen als Historie.)
-- 2026-09: Fehler kosten keine Zeit mehr. queens_score() rechnet nur noch
-- `seconds + 30 * hints`; der Aufschlag von 15 s je Fehler entfällt (Begründung
-- in Abschnitt 3). Die ganze Datei erneut ausführen – das ersetzt die Funktion
-- UND rechnet die Bestandszeilen um (das `update` in Abschnitt 3). Wer nur den
-- Kern will:
--
--     create or replace function public.queens_score(p_seconds int, p_hints int, p_mistakes int)
--       returns int language sql immutable as $$
--       select p_seconds + 30 * p_hints;
--     $$;
--     update public.scores
--        set score = public.queens_score(seconds, hints, mistakes)
--      where score is distinct from public.queens_score(seconds, hints, mistakes);
--
-- Die Rückrechnung ist verlustfrei: seconds/hints/mistakes stehen seit der
-- Ersteinrichtung einzeln auf jeder Zeile, der gespeicherte score war immer nur
-- deren abgeleitete Summe. Alte Einträge stehen danach also mit der Zeit da, die
-- sie ohne Fehlerstrafe gehabt hätten, und Alt und Neu sind wieder vergleichbar.
-- Ohne diese Migration läuft alles weiter, nur rechnet der Server dann noch mit
-- der alten Formel – die globale Liste wäre gegenüber der lokalen um 15 s je
-- Fehler verschoben.
--
-- 2026-09: Idempotente Score-Einreichung. Die ganze Datei erneut ausführen,
-- um submission_id, den Unique-Index, die sichere sieben-Parameter-Funktion
-- und ihre Berechtigung zu ergänzen. Bestehende Score-Zeilen bleiben unverändert.
--
-- 2026-09: Lesezugriff für den Wochenbericht. Nur eine Zeile (Abschnitt 7):
--
--     grant select on public.scores to service_role;
--
-- Ohne sie liest der Berichts-Job je nach Projekt-Default nichts und meldet
-- HTTP 401/permission denied. Am Spiel selbst ändert sich nichts – die
-- Rangliste im Browser läuft unverändert über anon und die SECURITY-DEFINER-
-- Funktionen.
--
-- 2026-09: Rang auf Spieler-Ebene (player_rank, Abschnitt 5c). Die ganze
-- Datei erneut ausführen (oder nur Abschnitt 5c plus das zugehörige `grant` in
-- Abschnitt 6). Es werden KEINE Daten angefasst und keine bestehende Funktion
-- geändert – die Funktion kommt additiv dazu. Ohne diese Migration antwortet
-- player_rank mit 404; js/leaderboard.js fällt still auf null zurück und das
-- Spiel meldet weiter "Platz 28 von 83" statt "Platz 3 von 3 Spielern".
-- Abschnitt 5c enthält ein `drop function` für die frühere Fünf-Parameter-Form:
-- p_submission_id kam dazu, und eine neue Parameterliste legt in Postgres sonst
-- eine zweite Funktion an, statt die alte zu ersetzen.
--
-- 2026-09: Anonyme Spielzähler. Die ganze Datei erneut ausführen (oder nur
-- Abschnitt 8) legt play_stats, stat_limits und bump_stat() an. Bestehende
-- Daten werden nicht angefasst, die Rangliste ändert sich nicht. Ohne diese
-- Migration antwortet bump_stat mit 404; js/stats.js verschluckt das still und
-- das Spiel läuft unverändert – im Wochenbericht bleibt der Abschnitt
-- "Spielverlauf" dann einfach leer.
--
-- 2026-09: Hilfen kosten je Zeile. Ein Hinweis kostet 3 s pro Zeile statt
-- pauschal 30 s, eine Prüfung ("Prüfen") neu 1 s pro Zeile. Neu: Spalte
-- `checks` (Default 0), queens_hint_penalty(), queens_check_penalty(), die
-- Fünf-Parameter-Form von queens_score() (die Drei-Parameter-Form wird
-- entfernt), eine achte submit_score()-Überladung mit p_checks samt grant, und
-- top_scores() liefert `checks` mit (das vorhandene `drop` in Abschnitt 5 deckt
-- die geänderten Rückgabespalten ab). Die ganze Datei erneut ausführen – der
-- deploy-sql-Workflow tut das beim Merge nach main von selbst. Das `update` in
-- Abschnitt 3 rechnet alle Bestandszeilen MIT Hinweisen neu: auf Feldern unter
-- 10×10 werden sie besser, darüber schlechter, auf 10×10 bleiben sie gleich;
-- Zeilen ohne Hinweis ändern sich nicht (checks = 0). Ohne diese Migration
-- funktioniert eine Partie OHNE Prüfung weiter (nur rechnet der Server den
-- Hinweis noch pauschal); eine Partie MIT Prüfung ruft die achte Überladung,
-- die es dann nicht gibt, und die globale Einreichung schlägt fehl (die lokale
-- Liste bekommt sie trotzdem).
