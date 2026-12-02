# Wochenbericht zur Spielaktivität

Einmal pro Woche legt GitHub Actions ein Issue mit einem Aktivitätsbericht an;
die Benachrichtigungsmail von GitHub ist die wöchentliche Mail. Kein SMTP, kein
Drittanbieter, kein Passwort, das ablaufen kann.

> **Das Issue entsteht in einem separaten, privaten Repository — nie hier.**
> Dieses Repository ist öffentlich; Issues, Job-Zusammenfassungen und Logs
> kann jeder lesen, und der Bericht enthält Spielernamen und Gerätezahlen. Ohne
> `REPORT_REPO` und `REPORT_GITHUB_TOKEN` bricht der Lauf ab, statt öffentlich
> zu posten. Und der Lauf fragt beim Ziel nach, ob es wirklich privat ist: ein
> zweites *öffentliches* Repo, oder ein später öffentlich gestelltes, wäre
> sonst durchgegangen — „nicht dieses Repository" ist nicht dasselbe wie
> „privat". Auch der Testlauf schreibt den Berichtstext nicht in die
> Zusammenfassung.

| Teil | Datei |
|------|-------|
| Bericht (Auswertung + Text) | `tools/weekly-report.mjs` |
| Zeitplan, Zustand, Issue (im privaten Repo) | `.github/workflows/weekly-report.yml` |
| Prüfung, dass das Ziel privat ist | `.github/scripts/report-target.js`, `tests/logic/report-target.mjs` |
| Ältere Berichte schließen | `.github/scripts/close-older-reports.js`, `tests/logic/close-older-reports.mjs` |
| Test | `tests/logic/weekly-report.mjs` (läuft in CI mit) |
| Lesezugriff | `docs/leaderboard-setup.sql`, Abschnitt 7 |
| Anonyme Zähler | `js/stats.js`, `docs/leaderboard-setup.sql` Abschnitt 8 |
| Test dazu | `tests/logic/stats.mjs`, `tests/sql/play-stats.sql` |

Der Bericht ist **deterministisch**: dieselben Zeilen und dasselbe Zeitfenster
ergeben zeichengleichen Text. Keine KI im Spiel, keine Modellausgabe, kein
`Intl`, keine lokale Zeitzone — der Text hängt nur von den Daten ab.

## Einrichten (einmalig, ~5 Minuten)

1. **SQL nachziehen.** `docs/leaderboard-setup.sql` im Supabase-SQL-Editor
   erneut ausführen (die Datei ist wiederholbar). Neu sind Abschnitt 7 (ein
   `grant select … to service_role`) und Abschnitt 8 (die anonymen Zähler:
   `play_stats`, `stat_limits`, `bump_stat`). Bestehende Daten bleiben
   unberührt.
2. **Secret key holen.** Supabase → Project Settings → API Keys → Reiter
   „Publishable and secret API keys" → einen **Secret key** anlegen (`sb_secret_…`,
   z. B. `github-weekly-report`). Er handelt serverseitig als `service_role`, lässt
   sich aber einzeln widerrufen — anders als der Legacy-`service_role`-Key, bei
   dessen Leak man das JWT-Secret neu erzeugen müsste, was auch den öffentlichen
   `anon`-Key in `js/leaderboard.js` ungültig machen würde. Der Legacy-Key
   funktioniert weiterhin; `supabaseHeaders` in `tools/weekly-report.mjs`
   erkennt die Art am Präfix und schickt einen `sb_`-Key nur als `apikey`, nie
   als `Authorization: Bearer` — er ist kein JWT.
3. **Secret setzen.** Im GitHub-Repo → Settings → Secrets and variables →
   Actions → New repository secret, Name `SUPABASE_SERVICE_KEY`, Wert der Key
   aus Schritt 2.
4. **Privates Berichts-Repository anlegen.** GitHub → New repository →
   *Private*, z. B. `queens-reports` (leer genügt, Issues müssen aktiv sein).
   Hier landen die Berichte und die Benachrichtigungsmails.
5. **Token anlegen.** GitHub → Settings → Developer settings → Personal access
   tokens → *Fine-grained tokens*: Resource owner = du, *Only select
   repositories* → nur das private Berichts-Repo, Berechtigung
   **Issues: Read and write** (Metadata: Read-only kommt automatisch — die
   Sichtbarkeitsprüfung braucht genau dieses Leserecht), sonst nichts. Ablauf z. B. 1 Jahr — Kalendereintrag setzen, danach scheitert der
   Lauf mit 401/404.
6. **Im öffentlichen Repo eintragen.** Settings → Secrets and variables →
   Actions: Secret `REPORT_GITHUB_TOKEN` (das Token) und unter *Variables* die
   Variable `REPORT_REPO` = `owner/queens-reports`.
7. **Testlauf.** Actions → „Wochenbericht" → Run workflow → `dry_run` auf
   `true`. Das prüft Konfiguration, Supabase-Zugriff und Berichtserzeugung; das
   Log nennt nur die Zeichenzahl, keinen Text. Es wird kein Issue angelegt und
   der Zeitraum rückt nicht weiter. Den Text selbst siehst du lokal mit
   `node tools/weekly-report.mjs --out-body bericht.md` (mit gesetztem
   `SUPABASE_SERVICE_KEY`).
8. **Benachrichtigung prüfen.** Das *private Berichts-Repo* muss auf
   *Watch → All Activity* (oder mindestens *Issues*) stehen und in den
   GitHub-Benachrichtigungseinstellungen „Email" aktiv sein.

> **Der Schlüssel umgeht Row Level Security** (beide Arten). Er gehört ausschließlich in
> dieses GitHub-Secret — nie in `js/leaderboard.js`, nie in den Browser, nie in
> ein Issue. Im Browser steht der öffentliche `anon`-Key, und das ist der
> Unterschied zwischen „darf die Funktionen aufrufen" und „darf alles lesen".

## Zeitplan

`cron: '0 6 * * 1'` — montags 06:00 UTC (08:00 MESZ / 07:00 MEZ). GitHub führt
Cron-Jobs in UTC aus und kann sich bei Last um Minuten verspäten; das ist
folgenlos, weil das Fenster am tatsächlichen Laufzeitpunkt endet und der nächste
Bericht dort weitermacht.

Ein anderer Tag oder eine andere Uhrzeit ist eine Zeile im Workflow. Öfter als
wöchentlich ergibt bei der aktuellen Datenmenge wenig — die meisten Tage hätten
null Einreichungen.

## Der Zeitraum („seit der letzten Mail")

Das Fenster beginnt dort, wo der letzte Bericht endete. Dieser Zeitpunkt steht
als HTML-Kommentar am Ende jedes Bericht-Issues:

```html
<!-- queens-report-state: {"until":"2026-09-14T06:00:00.000Z","lastId":248} -->
```

**Nur der neueste Bericht bleibt offen.** Nach dem Anlegen schließt der Lauf
alle älteren offenen Issues mit dem Label `wochenbericht`, damit die
Standardansicht (offene Issues) genau einen Bericht zeigt — den aktuellen.
Geschlossene Berichte bleiben vollständig lesbar. Das ist reine Darstellung:
der Zeitraum-Marker wird mit `state: 'all'` gesucht und also auch in einem
geschlossenen Issue gefunden. Scheitert das Schließen, bleibt der Lauf grün
(der Bericht ist zugestellt) und der nächste Lauf holt es nach, weil er immer
*alle* älteren offenen schließt, nicht nur den der Vorwoche.

Der nächste Lauf sucht im privaten Berichts-Repo das jüngste Issue mit dem Label `wochenbericht`, liest
den Marker und rechnet ab dort weiter. Daraus folgt:

- **Fällt ein Lauf aus, geht nichts verloren** — der nächste Bericht deckt beide
  Wochen ab und sagt das über seinen Zeitraum in der Kopfzeile.
- **Der Zeitraum rückt nur weiter, wenn ein Bericht auch zugestellt wurde.**
  Bricht der Job nach dem Abfragen, aber vor dem Anlegen des Issues ab, bleibt
  der alte Marker stehen.
- **Wird das letzte Issue gelöscht oder sein Label entfernt**, fällt der nächste
  Bericht auf die Standardwoche (7 Tage) zurück und sagt das ebenfalls dazu.

Bewusst **kein** Zustand im Repo: `main` ist geschützt (ein Bot-Push scheitert am
Statuscheck `logic-tests`), und ein Commit auf `main` würde über `deploy.yml`
jede Woche die Seite neu ausrollen.

## Die anonymen Zähler (Pings)

Die Rangliste weiß nur von Partien, die gelöst **und** eingereicht wurden. Alles
davor war unsichtbar. `js/stats.js` schließt die Lücke mit drei Zählern:

| Ping | Wann | Was er beantwortet |
|------|------|--------------------|
| `app_open` | einmal je Seitenaufruf | Wie oft wird das Spiel überhaupt geöffnet? |
| `game_start` | sobald ein Brett bespielbar ist | Wie viele Partien werden angefangen? |
| `game_win` | bei jedem gelösten Brett | Wie viele werden gelöst — auch ohne Einreichung? |

**Es gibt bewusst keinen Ping fürs Einreichen.** Diese Zahl steht exakt in
`scores`; ein Zähler dafür wäre dieselbe Zahl ein zweites Mal, aus einer zweiten
Quelle, die abweichen kann. Der Bericht setzt die vier Stufen stattdessen als
Trichter untereinander und schreibt an die letzte dazu, dass sie aus der
Rangliste kommt.

### Was gesendet wird — und was nicht

Ein Ping ist ein **Zähler**, kein Ereignis. Der Server addiert eins auf eine
Zeile `(Stunde, Art, Quelle, Größe, Schwierigkeit)`. Es gibt keine Zeile je
Spiel, keine IP, keine Kennung, keine Sitzung, kein Cookie, keinen
`localStorage`-Eintrag. Der vollständige Inhalt einer Anfrage:

```json
{ "p_kind": "game_start", "p_source": "web", "p_size": 8, "p_difficulty": "hard" }
```

Daraus lässt sich niemand wiedererkennen — deshalb braucht das keinen
Einwilligungsbanner, und deshalb bleibt „wie viele eindeutige Nutzer" auch mit
den Zählern unbeantwortbar. Wer eine echte Nutzerzahl will, müsste eine Kennung
speichern; genau das tut das hier nicht.

Fehlschläge sind folgenlos: `bumpStat` gibt nichts zurück (man kann einen Zähler
also gar nicht abwarten), verschluckt jeden Fehler, und wenn der Server mit
404/401/403 antwortet — etwa weil Abschnitt 8 noch nicht ausgeführt wurde —
stellt er die Versuche für den Rest des Seitenaufrufs ein.

### Testläufe zählen getrennt

Ein automatisierter Browsertest fährt dieselbe Oberfläche wie ein Mensch. Damit
er nicht als Spiel zählt, trägt jeder Ping eine **Quelle**:

| Quelle | Woran erkannt | Im Bericht |
|--------|---------------|------------|
| `test` | `navigator.webdriver` (setzt jede WebDriver-/CDP-Automatisierung) | eigene Zeile „Nicht mitgezählt" |
| `dev` | `localhost`, `127.0.0.1`, `*.local`, `file:` | eigene Zeile „Nicht mitgezählt" |
| `web` | alles andere | die echten Zahlen |

Zwei Eigenschaften machen das verlässlich:

- **Kein Test muss etwas tun.** Die Erkennung passiert im Spielcode, nicht in den
  Tests — eine vergessene Test-Einstellung kann also keinen Testlauf in die
  echten Zahlen rutschen lassen. `navigator.webdriver` wird **vor** dem Hostnamen
  geprüft, weil Browsertests gegen `localhost` laufen und sonst als `dev`
  gälten.
- **Im Zweifel nicht `web`.** Eine Umgebung, die sich nicht einordnen lässt,
  gilt als `dev`. Einen echten Spieler als Entwicklung zu zählen kostet einen
  Strich; einen Roboter als Spieler zu zählen ist genau das, was die Quelle
  verhindern soll.

Zusätzlich beantworten die Browsertests den Ping lokal (`stubStats` in
`tests/browser/board-helpers.mjs`), damit die Testsuite die echte Datenbank gar
nicht erst anfasst. Die Quelle ist der Gürtel, der Stub die Hosenträger. Wer
Testverkehr wirklich im Bericht sehen will, öffnet die Seite mit
`openGame({ stats: 'live' })`.

### Zeitfenster

Einreichungen werden sekundengenau abgegrenzt, Zähler liegen nur stundenweise
vor. Das Ping-Fenster wird deshalb auf volle Stunden gerundet und endet bei der
letzten **abgeschlossenen** Stunde; die angebrochene gehört dem nächsten Bericht.
Sein Ende steht getrennt im Zustandsmarker (`statsUntil`), sodass zwei
aufeinanderfolgende Berichte dieselbe Stunde weder doppelt zählen noch auslassen.
Beide Zeiträume stehen in der Kopfzeile des Berichts.

### Missbrauch

`bump_stat` ist für `anon` offen — es muss aus dem Browser aufrufbar sein. Zwei
Bremsen: die Funktion nimmt nur Werte aus festen Listen an (alles andere wird
still verworfen, die Tabelle kann also keine erfundenen Zeilen enthalten), und
sie zählt höchstens 60 Pings pro Minute und Client (`stat_limits`, derselbe
täglich gesalzene IP-Hash wie beim Rate-Limit der Rangliste). Wie bei der
Rangliste gilt: das hält groben Unfug ab, mehr nicht. Eine Zahl, die der Browser
meldet, ist nie fälschungssicher.

## Was im Bericht steht

- **Aktivität** — neue Einreichungen, Vergleich zum Vorzeitraum, Gesamtzahl,
  Tage mit Aktivität, aktive Geräte, Balken pro Tag (gestartete Spiele, sobald
  Zähler vorliegen, sonst Einreichungen).
- **Spielverlauf** — der Trichter geöffnet → gestartet → gelöst → eingereicht,
  Testverkehr getrennt darunter, und eine Tabelle „gestartet / gelöst /
  Lösungsquote" je Größe. Fehlt die Zähler-Migration, fehlt der ganze Abschnitt.
- **Spielerinnen und Spieler** — Namen im Zeitraum, neu dabei, wiedergekommen,
  Einreichungen ohne Namen.
- **🏆 Neue Bestzeiten** — je Bucket, wenn der Altbestand geschlagen wurde, mit
  dem vorherigen Wert daneben.
- **Gespielte Größen** — Einreichungen, Median-Spielzeit und die aktuelle
  Bestenliste je aktivem Bucket.
- **Wie gespielt wurde** — Median-Spielzeit, Tipps und Fehler pro Lauf, Anteil
  der Läufe ganz ohne Tipp bzw. ohne Fehler.
- **Neueste Einreichungen** — die Einzelzeilen seit der letzten Mail (max. 25,
  danach „… und N weitere").
- **Lesehilfe** — eingeklappt, sagt bei jedem Bericht dazu, was die Zahlen nicht
  sind.

## Was der Bericht nicht wissen kann

Die einzige Datenquelle ist `public.scores`. Eine Zeile entsteht nur, wenn ein
Spiel **gelöst und global eingereicht** wurde:

- **Wie viele Menschen das sind, bleibt offen.** Die Zähler sagen, wie oft
  geöffnet, gestartet und gelöst wurde — nicht, von wie vielen Personen. Ohne
  gespeicherte Kennung ist das nicht unterscheidbar, und eine solche Kennung
  einzuführen wäre eine andere Entscheidung als diese hier.
- **Eindeutige Nutzer gibt es nicht.** `client_key` ist der täglich gesalzene
  IP-Hash, den `submit_score` ohnehin fürs Rate-Limit führt. Er wechselt täglich
  und ist pro Netz grob. Deshalb zählt der Bericht **Geräte pro Tag** und
  **Gerätetage**, nicht „Nutzer" — und der Hash selbst wird nie ausgegeben
  (`tests/logic/weekly-report.mjs` prüft das).
- **Namen sind selbstgewählt** und nicht eindeutig. „Neu dabei" heißt nur: dieser
  Name stand vorher nie in der Tabelle.

Die Zähler holen davon das Messbare herein (geöffnet, gestartet, gelöst). Der
Rest — wer, wie oft, wiederkehrend — bliebe nur mit einer gespeicherten Kennung
beantwortbar und ist deshalb bewusst **nicht** enthalten.

## Lokal ausprobieren

Ohne Netz, mit erfundenen Zeilen:

```bash
cat > /tmp/rows.json <<'JSON'
[{"id":1,"created_at":"2026-09-10T10:00:00Z","name":"Test","size":8,
  "difficulty":"hard","seconds":210,"hints":1,"mistakes":0,"score":240,
  "client_key":"abc"}]
JSON
node tools/weekly-report.mjs --fixture /tmp/rows.json --now 2026-09-14T06:00:00Z
```

Mit Zähler-Zeilen dazu (`--fixture-stats` erwartet Zeilen aus `play_stats`):

```bash
node tools/weekly-report.mjs --fixture /tmp/rows.json \
  --fixture-stats /tmp/stats.json --now 2026-09-14T06:00:00Z
```

Gegen die echte Datenbank (nur lesend):

```bash
SUPABASE_SERVICE_KEY=… node tools/weekly-report.mjs --now 2026-09-14T06:00:00Z
```

Weitere Schalter: `--state <datei>` (Text des letzten Berichts, für die
Fortsetzung), `--out-body` / `--out-title` (Dateien statt stdout),
`--window-days <n>`.

## Wartung

- **Der Cron kann einschlafen.** GitHub deaktiviert geplante Workflows in
  öffentlichen Repos nach 60 Tagen ohne Repository-Aktivität und schickt vorher
  eine Mail. Ein Klick auf „Enable workflow" (oder irgendein Commit) reicht.
- **Bleibt die Mail aus**, zuerst unter Actions nachsehen, ob der Lauf rot ist.
  Häufigste Ursache: das Secret fehlt oder wurde rotiert — der Job bricht dann
  mit einer ausdrücklichen Fehlermeldung ab.
- **HTTP 401 / „permission denied for table scores"** heißt, dass Abschnitt 7
  von `docs/leaderboard-setup.sql` noch nicht gelaufen ist.
- **Der Abschnitt „Spielverlauf" fehlt** heißt, dass keine Zähler-Zeilen im
  Zeitraum liegen: entweder ist Abschnitt 8 noch nicht ausgeführt (dann
  antwortet `play_stats` mit 404 und der Bericht erscheint trotzdem), oder es
  wurde tatsächlich nicht gespielt.

---

## Design notes

_Moved verbatim out of `CLAUDE.md` (which now keeps only the short rules and a pointer here). Everything below is still current unless it says otherwise._

### The weekly activity report

`tools/weekly-report.mjs` + `.github/workflows/weekly-report.yml` post one GitHub
issue a week summarising the global leaderboard; GitHub's notification mail *is*
the weekly mail (no SMTP, no third party, no password to rotate). Setup and the
full rationale live in `docs/weekly-report.md`.

Five things that are load-bearing:

- **The issue lives in a separate PRIVATE repository, never here.** This repo is
  public, and so are its issues, job summaries and logs — while the report holds
  player names and device counts. The workflow reads `vars.REPORT_REPO` and
  writes with the fine-grained token `secrets.REPORT_GITHUB_TOKEN` (Issues:
  read/write on that one repo only). It **fails** when either is missing or
  when `REPORT_REPO` equals this repo — there is deliberately no fallback to
  `GITHUB_TOKEN`/`context.repo`, since a silent fallback is the leak. For the
  same reason `dry_run` logs only a character count, never the text, and the
  live path logs the issue number, not title or body.

  **"Not this repo" is not "private"**, which is the gap the first version
  shipped with: a second *public* repo, or a private one later flipped to
  public, passed that check and would have published the report. So
  `.github/scripts/report-target.js` asks the destination itself
  (`repos.get` → `private === true`) and **not knowing counts as not private** —
  a 404 (repo gone, or the token lost access), any other HTTP error, and a body
  without a `private` field all stop the run. A `catch` that logged and carried
  on would read as defensive while publishing anyway. It runs twice on purpose:
  an early unconditional step (so `dry_run` surfaces a misconfigured
  destination) and again immediately before `issues.create`, because a guard
  that sits after the write protects nothing. One shared file, so the two
  cannot drift; required by **absolute `GITHUB_WORKSPACE` path**, since a
  relative `require` in `actions/github-script` resolves against the action's
  own directory, not the checkout. `tests/logic/report-target.mjs` pins all of
  it and reads the ordering out of the workflow rather than restating it; it
  was checked to fail with the visibility check removed, with the API error
  swallowed, with the write-step guard dropped, and with the early step made
  conditional.

- **Only the newest report stays open.** The whole point of the issue list is
  to open it and see this week, so after creating the new issue the run closes
  every older *open* issue carrying the `wochenbericht` label
  (`.github/scripts/close-older-reports.js`). Three properties hold it up. It
  runs **after** `issues.create`, or it would close the week it means to keep.
  It **never fails the run**: the report is already delivered by then, a red run
  over a display detail would misreport that, and since every run closes *all*
  older open reports rather than just last week's, a failed close heals itself
  next week — it warns instead. And the window does **not** depend on open
  state: "Letzten Bericht suchen" reads `state: 'all'`, so the
  `queens-report-state` marker is still found in a closed issue. Switch that to
  `'open'` and the window silently resets to the default 7 days every week;
  `tests/logic/close-older-reports.mjs` reads it out of the workflow for exactly
  that reason.
- **It is deliberately deterministic** — same rows plus same window produce
  byte-identical text. That rules out `Intl`, `toLocaleString` and local time:
  everything is UTC by construction with hand-written formatters, because a
  report that regroups days depending on where the job ran can't be compared to
  last week's. It also rules out generating it from a model.
- **The state is the last issue, not a file in the repo.** The window starts
  where the previous report ended, and that timestamp rides in an HTML comment
  (`queens-report-state`) at the bottom of each report, found again via the
  `wochenbericht` label. A committed state file would have to push to `main`,
  which branch protection rejects and which `deploy.yml` would answer by
  redeploying the site weekly. The invariant is better too: the window advances
  only when a report was actually delivered, so a failed run merges into the
  next one instead of losing a week.
- **It reads the table directly as `service_role`**, not through `top_scores()` —
  those functions deliberately never return `client_key`, which is exactly what
  the device count needs. That key bypasses RLS and belongs only in the
  `SUPABASE_SERVICE_KEY` repo secret, never in `js/leaderboard.js`. Either kind
  of key works: a new secret key (`sb_secret_…`, preferred — revocable on its
  own) or the legacy `service_role` JWT. They need **different headers**, and
  `supabaseHeaders` picks by prefix: a `sb_` key goes in `apikey` only, because
  it is not a JWT and must never be sent as `Authorization: Bearer`.
  `docs/leaderboard-setup.sql` section 7 grants the read; without it the job
  gets a 401.
- **Say what the numbers are.** A row exists only for a solved *and submitted*
  game, so nothing here measures games played or visitors, and `client_key` is a
  daily salted IP hash — hence "devices per day" and "device-days", never
  "users". Every report carries that caveat in a collapsed "Lesehilfe" block;
  keep it there rather than letting the figures read like analytics.

The report's own text is **German**, like the debug journal and the SQL comments:
it is operator output read by one person, not a player surface, so it stays out
of the language packs.

#### The play counters, and why they never touch the leaderboard's numbers

`scores` only ever learns about a game that was solved **and** submitted.
`js/stats.js` + `play_stats` (section 8 of the SQL) close that gap with three
counters — `app_open`, `game_start`, `game_win` — which the report renders as a
funnel ending in the submission count. Rules that must not erode:

- **Two stores, never one number.** Submissions come from `scores` and only from
  `scores`; pings come from `play_stats` and only from there. They live in
  separate report sections with separate tables, and `summarizePlay` is a
  separate function returning a separate object for exactly that reason. There
  is deliberately **no `submit` ping**: that figure already exists, exactly, one
  table over — a counter for it would be the same number twice, from two stores
  that can disagree.
- **A counter is not an event.** One row per (hour, kind, source, size,
  difficulty), incremented in place. No row per game, no IP, no client id, no
  session, no cookie, no storage — nothing identifying is sent, which is why the
  feature needs no consent banner and why it still cannot answer "how many
  users". Keep it that way: the moment a ping carries an identifier, this stops
  being a counter and starts being tracking.
- **Test traffic tags itself.** A Playwright run drives the real UI through the
  real code and would otherwise read as a person playing. `statsSource` returns
  `test` on `navigator.webdriver` — checked *before* the hostname, because
  browser tests run against localhost and `dev` would hide the distinction — so
  no test file has to remember to opt in and no forgotten flag can leak a run
  into the real figures. The report counts `web` only and lists the rest under
  "Nicht mitgezählt". Unrecognisable environments fail **closed** to `dev`.
- **Tests still stub it.** `stubStats(page)` in `tests/browser/board-helpers.mjs`
  answers `bump_stat` locally; `openGame` calls it, and a test that builds its
  own page with `browser.newPage()` must call it too (`stats: 'live'` opts out).
  The source tag is what keeps test runs out of the numbers; the stub is what
  keeps the suite from writing to the live project at all — and an un-migrated
  server answers 404, which lands in `errors` as console noise every test would
  otherwise have to tolerate.
- **Hours, not days, and half-open.** Submissions are windowed to the second;
  counters exist per hour. The counter window is snapped to whole hours, ends at
  the last *completed* one, and chains through its own `statsUntil` field in the
  state marker — so consecutive reports never double-count an hour and never
  skip one. A marker written before the counters existed has no `statsUntil` and
  simply starts the counter window at the report window's hour.
- **The whole thing is optional at runtime**, like every other SQL migration
  here: `bump_stat` 404s until the owner re-runs the file, `js/stats.js`
  swallows that (and stops asking for the rest of the page's life), the report
  drops the section, and nothing else changes.
