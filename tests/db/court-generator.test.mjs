// The court generator (generate_court_matches) with singles / doubles
// preferences, v0.0.9.6, on a real Postgres.   run:  node --test tests/db
//
// Each case runs inside a transaction that is rolled back, so every case starts
// from the same season: twelve players ranked 1 (strongest) to 12, nobody has
// played yet, player 1 is the league admin.
import test, { before, after } from 'node:test'
import assert from 'node:assert/strict'
import { haveDatabase, psql, scalar, dropDb } from '../lib/pg.mjs'
import { replay, apply, seedBaseSql, L, T } from './helpers.mjs'

const skip = !haveDatabase() && 'no Postgres reachable (set PGHOST/PGUSER, see tests/README.md)'
const DB = 'rally_t_court', EARLY = 'rally_t_court_early'

// player n (1..12) -> uuid; matches pid() in helpers.mjs for 1..9
const p = n => `00000000-0000-0000-0000-${String(n).padStart(12, '0')}`
const ids = list => list.map(p)

before(() => {
  if (skip) return
  replay(DB)
  psql(DB, { sql: seedBaseSql() })   // players 1-6, a league, a season T, three weeks
  psql(DB, { sql: `
    insert into auth.users(id,email,raw_user_meta_data)
      select ('00000000-0000-0000-0000-'||lpad(i::text,12,'0'))::uuid, 'p'||i||'@x.test', jsonb_build_object('username','p'||i)
      from generate_series(7,12) i;
    insert into players(profile_id,league_id)
      select ('00000000-0000-0000-0000-'||lpad(i::text,12,'0'))::uuid, '${L}' from generate_series(7,12) i on conflict do nothing;
    insert into tournament_participants(tournament_id,profile_id)
      select '${T}', ('00000000-0000-0000-0000-'||lpad(i::text,12,'0'))::uuid from generate_series(7,12) i on conflict do nothing;
    -- strength: player 1 is strongest, 12 weakest, on both measures
    update tournament_participants tp set
      points_for = (13 - right(tp.profile_id::text, 2)::int) * 10,
      rr_rating  = 1000 + (13 - right(tp.profile_id::text, 2)::int) * 10
    where tp.tournament_id = '${T}';` })
})
after(() => { if (!skip) { dropDb(DB); dropDb(EARLY) } })

/**
 * Generate for `players` on `courts` with `prefs` ({ playerNumber: 'singles' | 'doubles' }),
 * after running `setup` SQL, as `as` (default the league admin). Returns the
 * function's answer plus the matches it made, as player numbers. Rolled back.
 */
function gen(players, courts, prefs, { setup = '', as = 1, withPrefsArg = true } = {}) {
  const jprefs = prefs && Object.fromEntries(Object.entries(prefs).map(([k, v]) => [p(+k), v]))
  const args = `'${T}', array[${ids(players).map(i => `'${i}'::uuid`).join(',')}], ${courts}` +
    (withPrefsArg ? `, ${prefs === undefined ? 'null' : `'${JSON.stringify(jprefs)}'::jsonb`}` : '')
  const { out } = psql(DB, { sql: `
    begin;
    ${setup}
    select set_config('request.jwt.claim.sub','${p(as)}',false) \\g /dev/null
    create temp table gen_out on commit drop as select public.generate_court_matches(${args}) as result;
    select jsonb_build_object(
      'result', (select result from gen_out),
      'matches', (select coalesce(jsonb_agg(jsonb_build_object('format', format,
          'a', right(player_a_id::text,2)::int, 'a2', right(player_a2_id::text,2)::int,
          'b', right(player_b_id::text,2)::int, 'b2', right(player_b2_id::text,2)::int) order by format desc, player_a_id), '[]')
        from tournament_matches where tournament_id = '${T}' and status = 'pending'));
    rollback;` })
  const line = out.split('\n').filter(l => l.startsWith('{')).pop()
  const j = JSON.parse(line)
  const num = id => +id.slice(-2)
  return {
    doubles: j.matches.filter(m => m.format === 'doubles'),
    singles: j.matches.filter(m => m.format === 'singles'),
    bent: j.result.preferences_bent.map(num).sort((a, b) => a - b),
    benched: j.result.benched_profile_ids.map(num).sort((a, b) => a - b),
    counts: [j.result.doubles_count, j.result.singles_count],
  }
}
const side = (m, which) => [m[which], m[which + '2']].filter(x => x != null).sort((a, b) => a - b)

test('with no preferences it behaves as before: strongest four play doubles, the rest singles in rank order', { skip }, () => {
  for (const r of [gen([1, 2, 3, 4, 5, 6, 7, 8], 3, undefined, { withPrefsArg: false }), gen([1, 2, 3, 4, 5, 6, 7, 8], 3, {}), gen([1, 2, 3, 4, 5, 6, 7, 8], 3, undefined)]) {
    assert.deepEqual(r.counts, [1, 2])
    assert.deepEqual(r.bent, [])
    assert.deepEqual(r.benched, [])
    const d = r.doubles[0]
    assert.deepEqual([d.a, d.a2, d.b, d.b2], [1, 4, 2, 3], 'strongest + weakest vs the middle two')
    assert.deepEqual(r.singles.map(m => [m.a, m.b]), [[5, 6], [7, 8]])
  }
})

test('everyone wanting doubles gets doubles, using fewer courts', { skip }, () => {
  const r = gen([1, 2, 3, 4, 5, 6, 7, 8], 4, Object.fromEntries([1, 2, 3, 4, 5, 6, 7, 8].map(n => [n, 'doubles'])))
  assert.deepEqual(r.counts, [2, 0])
  assert.deepEqual(r.bent, [])
  assert.deepEqual(r.doubles.map(m => [side(m, 'a'), side(m, 'b')].flat().sort((a, b) => a - b)), [[1, 2, 3, 4], [5, 6, 7, 8]])
})

test('everyone wanting singles gets singles', { skip }, () => {
  const r = gen([1, 2, 3, 4, 5, 6, 7, 8], 4, Object.fromEntries([1, 2, 3, 4, 5, 6, 7, 8].map(n => [n, 'singles'])))
  assert.deepEqual(r.counts, [0, 4])
  assert.deepEqual(r.bent, [])
})

test('a mixed room is split by what people asked for, and each group is still level', { skip }, () => {
  // doubles: 2, 3, 5, 8   singles: 1, 4, 6, 7   (not the top four, not the bottom four)
  const prefs = { 2: 'doubles', 3: 'doubles', 5: 'doubles', 8: 'doubles', 1: 'singles', 4: 'singles', 6: 'singles', 7: 'singles' }
  const r = gen([1, 2, 3, 4, 5, 6, 7, 8], 3, prefs)
  assert.deepEqual(r.counts, [1, 2])
  assert.deepEqual(r.bent, [])
  const d = r.doubles[0]
  assert.deepEqual([d.a, d.a2, d.b, d.b2], [2, 8, 3, 5], 'strongest + weakest of the doubles group vs its middle two')
  assert.deepEqual(r.singles.map(m => [m.a, m.b]), [[1, 4], [6, 7]], 'singles paired by neighbouring strength')
})

test('too many want doubles: everyone still plays and the ones bent are those who have played most', { skip }, () => {
  const all = [1, 2, 3, 4, 5, 6], prefs = Object.fromEntries(all.map(n => [n, 'doubles']))
  // 6 players, 2 courts: one doubles court + one singles court is the only way to use everyone
  const even = gen(all, 2, prefs)
  assert.deepEqual(even.counts, [1, 1])
  assert.deepEqual(even.benched, [], 'nobody is benched because of a preference')
  assert.deepEqual(even.bent, [5, 6], 'ties fall to the weaker-ranked players, as before')
  // players 1 and 2 have already played five matches: they are the ones who get singles
  const busy = gen(all, 2, prefs, { setup: `update tournament_participants set wins = 3, losses = 2 where tournament_id = '${T}' and right(profile_id::text,2)::int in (1,2);` })
  assert.deepEqual(busy.bent, [1, 2])
  assert.deepEqual(busy.doubles.map(m => [m.a, m.a2, m.b, m.b2].sort((a, b) => a - b)), [[3, 4, 5, 6]])
})

test('too many want singles: everyone still plays', { skip }, () => {
  const all = [1, 2, 3, 4, 5, 6]
  const r = gen(all, 2, Object.fromEntries(all.map(n => [n, 'singles'])))
  assert.deepEqual(r.counts, [1, 1])
  assert.deepEqual(r.benched, [])
  assert.equal(r.bent.length, 4)
})

test('preferences never change who sits out', { skip }, () => {
  // 9 players, 2 courts: one person sits out, and it is whoever has played the most (player 7)
  const players = [1, 2, 3, 4, 5, 6, 7, 8, 9], setup = `update tournament_participants set wins = 2, losses = 1 where tournament_id = '${T}' and right(profile_id::text,2)::int = 7;`
  const plain = gen(players, 2, {}, { setup })
  const wantsDoubles = gen(players, 2, Object.fromEntries(players.map(n => [n, 'doubles'])), { setup })
  const wantsSingles = gen(players, 2, Object.fromEntries(players.map(n => [n, 'singles'])), { setup })
  for (const r of [plain, wantsDoubles, wantsSingles]) assert.deepEqual(r.benched, [7])
  assert.deepEqual(wantsDoubles.counts, [2, 0])   // 8 players on 2 doubles courts: nobody bent
  assert.deepEqual(wantsDoubles.bent, [])
})

test('an unknown preference counts as no preference', { skip }, () => {
  const r = gen([1, 2, 3, 4, 5, 6, 7, 8], 3, { 1: 'tennis', 2: 'any', 3: '' })
  assert.deepEqual(r.counts, [1, 2])
  assert.deepEqual(r.bent, [])
})

test('only league admins can generate, and preferences must be an object', { skip }, () => {
  assert.throws(() => gen([1, 2, 3, 4], 2, {}, { as: 6 }), /Only admins of this league can generate court matches/)
  assert.throws(() => psql(DB, { sql: `
    select set_config('request.jwt.claim.sub','${p(1)}',false) \\g /dev/null
    select public.generate_court_matches('${T}', array['${p(1)}','${p(2)}']::uuid[], 1, '["x"]'::jsonb);` }), /Preferences must be an object/)
})

test('the old three-argument function is gone, so the app can only call the new one', { skip }, () => {
  assert.equal(scalar(DB, `select count(*) from pg_proc where proname = 'generate_court_matches'`), '1')
})

test('the migration is safe to run twice and refuses to run without v0.0.4.0', { skip }, () => {
  assert.doesNotThrow(() => apply(DB, '0.0.9.6'))
  assert.equal(scalar(DB, `select count(*) from pg_proc where proname = 'generate_court_matches'`), '1')
  replay(EARLY, { through: '0.0.3.11' })
  assert.throws(() => apply(EARLY, '0.0.9.6'), /Run supabase-migration-v0\.0\.4\.0\.sql first/)
})
