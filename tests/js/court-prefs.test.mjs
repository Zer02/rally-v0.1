// The singles / doubles preference a player gives the court generator (src/lib/courtPrefs.ts).
// Expected values are written out by hand.   run: npm run test:js
import test from 'node:test'
import assert from 'node:assert/strict'
import { loadLib } from '../lib/load-score.mjs'

const c = await loadLib('courtPrefs')
const names = { a: 'Ana', b: 'Ben', c: 'Cy', d: 'Di' }
const nameOf = id => names[id]

test('an untouched form sends nothing, so the generator behaves exactly as before', () => {
  assert.deepEqual(c.buildPreferences(['a', 'b', 'c'], {}), {})
  assert.deepEqual(c.buildPreferences(['a', 'b'], { a: 'any', b: 'any' }), {})
})

test('only singles and doubles are sent, and only for players who are here', () => {
  const prefs = { a: 'doubles', b: 'singles', c: 'any', d: 'doubles' }   // d has left
  assert.deepEqual(c.buildPreferences(['a', 'b', 'c'], prefs), { a: 'doubles', b: 'singles' })
})

test('junk values are ignored rather than sent', () => {
  assert.deepEqual(c.buildPreferences(['a', 'b'], { a: 'tennis', b: undefined }), {})
})

test('the three choices are offered in the order Any, Singles, Doubles', () => {
  assert.deepEqual(c.COURT_PREF_OPTIONS.map(o => o.value), ['any', 'singles', 'doubles'])
})

test('nothing is said when nobody was bent', () => {
  assert.equal(c.bentMessage({ a: 'doubles' }, [], nameOf), '')
})

test('who got the other format is named, grouped by what they asked for', () => {
  const asked = { a: 'doubles', b: 'doubles', c: 'singles' }
  assert.equal(
    c.bentMessage(asked, ['a', 'b', 'c'], nameOf),
    'Ana, Ben asked for doubles but got singles; Cy asked for singles but got doubles (there were not enough courts or players to give everyone their pick while keeping everyone playing).',
  )
  assert.match(c.bentMessage(asked, ['c'], nameOf), /^Cy asked for singles but got doubles/)
})
