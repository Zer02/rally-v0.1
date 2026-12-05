// src/lib/courtPrefs.ts — v0.0.9.6
//
// The singles / doubles preference a player can give the court generator for one
// round. Pure functions, so the form, the store and the tests all agree
// (tests/js/court-prefs.test.mjs). The matchmaking itself happens in the database
// (generate_court_matches); this file only prepares what is sent and words what
// comes back.

export type CourtPref = 'any' | 'singles' | 'doubles'

export const COURT_PREF_OPTIONS: { value: CourtPref; label: string }[] = [
  { value: 'any', label: 'Any' },
  { value: 'singles', label: 'Singles' },
  { value: 'doubles', label: 'Doubles' },
]

/**
 * What to send to the generator: only players who are here this round and who
 * asked for singles or doubles. "Any" (and anyone not mentioned) is left out, so
 * an untouched form sends nothing at all and behaves exactly as before.
 */
export function buildPreferences(
  attendeeIds: string[],
  prefs: Record<string, CourtPref | undefined>,
): Record<string, 'singles' | 'doubles'> {
  const out: Record<string, 'singles' | 'doubles'> = {}
  for (const id of attendeeIds) {
    const p = prefs[id]
    if (p === 'singles' || p === 'doubles') out[id] = p
  }
  return out
}

/** A sentence about who did not get what they asked for, or '' when everyone did. */
export function bentMessage(
  asked: Record<string, 'singles' | 'doubles'>,
  bentIds: string[],
  nameOf: (id: string) => string,
): string {
  if (!bentIds.length) return ''
  const wantedDoubles = bentIds.filter(id => asked[id] === 'doubles').map(nameOf)
  const wantedSingles = bentIds.filter(id => asked[id] === 'singles').map(nameOf)
  const parts: string[] = []
  if (wantedDoubles.length) parts.push(`${wantedDoubles.join(', ')} asked for doubles but got singles`)
  if (wantedSingles.length) parts.push(`${wantedSingles.join(', ')} asked for singles but got doubles`)
  return parts.join('; ') + ' (there were not enough courts or players to give everyone their pick while keeping everyone playing).'
}
