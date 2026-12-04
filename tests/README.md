# Rally tests

Three suites. Together they check the rules in the database, the same rules in
the front end, and what a phone actually shows. Nothing here touches your real
Supabase project: the database tests build throwaway databases, and the browser
tests run the real app against made-up data.

| Command | What it checks | Needs |
|---|---|---|
| `npm run test:js` | The score and points rules in `src/lib/score.ts`, streaks and head-to-head in `src/lib/form.ts`, the repo layout (schema, migrations and scripts under `supabase/`), and the installable-app files (manifest, icons, service worker, offline page) | Node only. Takes a second. |
| `npm run test:db` | Every migration, replayed in order, plus the rules as the database enforces them | A local Postgres (see below) |
| `npm run test:browser` | Every page at 375px, 320px and 1280px (no sideways scroll, nothing cut off), the tab bar, the remove "x", the points key, the profile lists, and score entry | Playwright (see below) |
| `npm test` | `js` + `db` | Postgres |

`npm test` fails, loudly, if Postgres can't be reached. It does not quietly skip.

## What the database tests prove

- The base schema (`supabase/schema.sql`) and **every** `supabase/migrations/supabase-migration-v*.sql` file apply, in version
  order, with no SQL errors; the recent ones can be run twice without changing anything,
  and refuse to run when the version before them is missing.
- `rr_score_is_legal()` and `rr_match_points()` give the right answer for every score
  from 0-0 to 9-9 under the rule (first to 4, or a full set to 6; the loss scale for each
  format is written out in the test), and `src/lib/score.ts` gives the *same* answer for
  all of them. If someone changes the rule in one place only, this fails.
- Reporting a match accepts legal scores, refuses the rest with a reason, and refuses a
  second report of the same match.
- A staged season (singles, doubles, a challenge, a ladder match, three weeks, with
  matches played to 4 and to 6 mixed in one season) produces exactly the round robin
  points and battle pass XP that an independent calculation in the test predicts,
  including full rate for five matches a week and the trickle after.
  Syncing twice changes nothing; removing a match takes back its points and XP.
- Upgrading a database that already holds results from an earlier version keeps its
  history, and the score audit lists results that no longer count as a legal score.
  Upgrading to v0.0.7.2 leaves first-to-4 results exactly as they were and re-scores
  sets already played to 6 under the new loss scale (points and Play XP).
- Who may create a challenge, run as the database's own `authenticated` role so row-level security applies as in production (`tests/db/permissions.test.mjs`): first on the old rules to show that someone who never joined a league could challenge and be challenged, then after v0.0.7.9 that only league members can, that nobody can challenge on another person's behalf, and that the league admin route is not a loophole.
- Who may write to `players` and `elo_history` (`tests/db/players-permissions.test.mjs`), as `authenticated` and `anon`: first on the old rules to show that you could enrol someone else, pick your own rating, edit your own rating and write fake history, then after v0.0.8.0 that none of that works (not even for a league admin), that joining still works and starts at the defaults, and that reporting a result, creating a league and starting a season still do.
- Knockout tournaments (`tests/db/brackets.test.mjs`, `tests/js/bracket.test.mjs`): the seed layout, byes, ladder and round robin seeding (including the newest-season rule and tie-breaks), legal scores, winners moving on, corrections and the lock, who may do what, that a tournament leaves every other table and the battle pass untouched, and that the migration refuses to run on the old score rule or without v0.0.8.4.
- What a signed-out visitor can see and do (`tests/db/visitor.test.mjs` and the visitor sections of the browser suite): every board's tables read for a visitor, no table or privileged action works for them, and the league menu, default league and open Round Robin page.
- The home page's leaderboard switch, Ladder | Round robin, tennis and table tennis (`tests/js/homestats.test.mjs` and the section after the picture banner in the browser suite): the ranking rules (points, wins, games won), which sports offer it (all of them), one leaderboard at a time with the ladder by default, the choice remembered for each person (the storage key and what counts as a valid choice in the JS suite; reload, leaving and coming back, other users' and the visitor's choices not leaking, a damaged value, blocked storage in the browser suite), tapping and keyboard use, for visitors and players at 375 and 1280 that the card has the right rows, sits under an unchanged ladder, and shows a short message for an empty season.
- The bottom bar after signing in (the last section of the browser suite): signing in with the Enter key and by tapping, in a normal browser and in one that sends no focus-left report when a focused box is removed; the bar must be showing, be the signed-in bar, and still hide while a typing box has focus.
- The picture behind the signed-in greeting and the profile header (`tests/js/homestats.test.mjs` and the last section of the browser suite): the declared picture sizes equal the real files (read from the JPEG headers), the crops, and for tennis and table tennis at 375 and 1280 that the picture loads, follows the sport, is hidden from screen readers, spans the page, sits under the heading, and leaves the profile buttons tappable.
- Home page numbers (`tests/js/homestats.test.mjs` and the home section of the browser suite): day streak, matches this week, rating change from the last rating before the window, names, sport wording, and what a visitor and a player see.
- The rating-aware weekly quests (`tests/db/quests-rating.test.mjs`, `tests/js/quests.test.mjs`): thresholds, the rating at the time, ladder and round robin, the at-the-top rule, and that the older quests are unchanged by v0.0.8.3.
- The season pass and diminishing play XP (`tests/db/pass-xp.test.mjs`, `tests/js/xp.test.mjs`): the shrinking match XP, the per-season pass window and restart, the level curve and a pacing model that checks different kinds of player against a 12-week season.

## Running the database tests

You need a Postgres you can create databases in (a local install or a throwaway Docker
container is fine; **do not point this at your real Supabase database**). Connection
settings are the usual `PG*` variables:

```
docker run -d --name rally-pg -e POSTGRES_PASSWORD=pw -p 5432:5432 postgres:16
export PGHOST=localhost PGUSER=postgres PGPASSWORD=pw
npm run test:db
```

The tests create and drop their own databases (names start with `rally_t_`). They use
the `psql` command line, so `psql` must be installed. `tests/db/stub-supabase.sql`
stands in for the parts of Supabase that migrations lean on (the `auth` schema, roles).

## Running the browser tests

Playwright is not a project dependency (it is large), so install it once, without
saving it to `package.json`:

```
npm i --no-save playwright
npx playwright install chromium
npm run test:browser
```

Or point `CHROME_PATH` at an installed Chrome/Chromium instead of the second line. The
app runs with `src/lib/supabase.ts` swapped for `tests/browser/harness/`, which serves
the made-up data in `fixtures.ts`. A few switches change it per test (signed out, no
ladder matches, one unreported match); see the top of `supabase-mock.ts`.

## When you change a rule

1. Change it in the database (a new migration) **and** in `src/lib/score.ts`.
2. Run `npm test`. A mismatch between the two shows up as a failing "the front end and
   the database agree" test.
3. If the change moves what a page shows, run `npm run test:browser` too.

When you add a migration, nothing needs registering: the tests pick up every
`supabase-migration-v*.sql` file in `supabase/migrations/`. If that folder is missing or empty the
database tests fail with an error rather than replaying nothing.
