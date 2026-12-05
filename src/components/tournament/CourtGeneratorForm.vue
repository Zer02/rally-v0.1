<template>
  <div class="card" style="padding:1.25rem">
    <h3 style="font-size:0.95rem;margin-bottom:0.4rem">Generate court matches</h3>
    <p class="muted" style="font-size:0.8rem;margin-bottom:0.9rem">
      Pick who's here and how many courts are free. Works out the best mix of singles
      and doubles to fill them, grouped by current form — re-run it as many times as
      you want for the next round, results shift as scores come in.
    </p>
    <p class="muted" style="font-size:0.8rem;margin-bottom:0.9rem">
      Tick a player to say whether they'd rather play singles or doubles. It's a
      preference, not a rule: everyone still plays, so if the courts can't give
      everyone their pick it bends, and the result tells you who it bent for.
    </p>

    <div class="field" style="margin-bottom:0.9rem;max-width:160px">
      <label class="field-label">Courts free</label>
      <input v-model.number="courtCount" type="number" min="1" max="30" class="input" />
    </div>

    <div v-if="!players.length" class="muted" style="font-size:0.85rem">No players in this league yet.</div>
    <div v-else class="attendee-grid">
      <div v-for="p in players" :key="p.profile_id" class="attendee-row" :class="{ on: selected.includes(p.profile_id) }">
        <label class="attendee-pick">
          <input type="checkbox" :value="p.profile_id" v-model="selected" />
          <span class="attendee-name">{{ nameOf(p.profile_id) }}</span>
        </label>
        <div
          v-if="selected.includes(p.profile_id)"
          class="pref-switch"
          role="radiogroup"
          :aria-label="`${nameOf(p.profile_id)}: singles or doubles`"
        >
          <button
            v-for="o in COURT_PREF_OPTIONS"
            :key="o.value"
            type="button"
            role="radio"
            class="pref-btn"
            :class="{ active: prefOf(p.profile_id) === o.value }"
            :aria-checked="prefOf(p.profile_id) === o.value"
            @click="prefs[p.profile_id] = o.value"
          >{{ o.label }}</button>
        </div>
      </div>
    </div>

    <!-- Late arrival, not in the league yet — add by name, auto-checked
         into this round like everyone else. -->
    <NewPlayerInline @created="id => selected.push(id)" />

    <div style="display:flex;gap:0.5rem;margin-top:1rem">
      <button
        class="btn btn-primary"
        :disabled="selected.length < 2 || !courtCount || generating"
        @click="generate"
      >
        <span v-if="generating" class="spinner" style="width:14px;height:14px;border-width:2px" />
        <span v-else>Generate ({{ selected.length }} players, {{ courtCount || 0 }} courts)</span>
      </button>
      <button class="btn btn-ghost" type="button" @click="$emit('cancel')">Close</button>
    </div>

    <div v-if="lastResult" class="card" style="margin-top:0.9rem;padding:0.9rem 1rem">
      <p style="font-size:0.85rem">
        Generated <strong>{{ lastResult.doubles_count }}</strong> doubles and
        <strong>{{ lastResult.singles_count }}</strong> singles match{{ lastResult.singles_count === 1 ? '' : 'es' }}.
      </p>
      <p class="muted" style="font-size:0.8rem;margin-top:0.3rem">
        <template v-if="lastResult.benched_profile_ids.length">
          Sitting out this round: {{ benchedNames.join(', ') }}
        </template>
        <template v-else>Everyone's playing.</template>
      </p>
      <p v-if="bentText" class="muted" style="font-size:0.8rem;margin-top:0.3rem">{{ bentText }}</p>
    </div>

    <p v-if="genError" class="flash flash-error" style="margin-top:0.75rem">{{ genError }}</p>
  </div>
</template>

<script setup lang="ts">
import { ref, computed } from 'vue'
import type { Player } from '@/types'
import NewPlayerInline from './NewPlayerInline.vue'
import { COURT_PREF_OPTIONS, buildPreferences, bentMessage, type CourtPref } from '@/lib/courtPrefs'

interface GenerateResult {
  week_id: string
  doubles_count: number
  singles_count: number
  match_ids: string[]
  benched_profile_ids: string[]
  preferences_bent: string[]
}

const props = defineProps<{
  players: Player[]
  onGenerate: (
    attendeeIds: string[],
    courtCount: number,
    preferences: Record<string, 'singles' | 'doubles'>,
  ) => Promise<GenerateResult>
}>()

defineEmits<{ cancel: [] }>()

const selected    = ref<string[]>([])
const courtCount  = ref(4)
const generating  = ref(false)
const genError    = ref('')
const lastResult  = ref<GenerateResult | null>(null)
// Kept between rounds on purpose: the same people are usually here for the next round.
const prefs       = ref<Record<string, CourtPref>>({})
// What was actually sent for the round shown in the result (so the message about
// who got bent matches that round even if the toggles change afterwards).
const lastAsked   = ref<Record<string, 'singles' | 'doubles'>>({})

const prefOf = (id: string): CourtPref => prefs.value[id] ?? 'any'

function nameOf(id: string) {
  const p = props.players.find(pl => pl.profile_id === id)
  return p?.profile?.display_name || p?.profile?.username || 'Unknown'
}

const benchedNames = computed(() => {
  if (!lastResult.value) return []
  return lastResult.value.benched_profile_ids.map(nameOf)
})

const bentText = computed(() =>
  lastResult.value ? bentMessage(lastAsked.value, lastResult.value.preferences_bent ?? [], nameOf) : '',
)

async function generate() {
  if (selected.value.length < 2 || !courtCount.value) return
  generating.value = true
  genError.value = ''
  try {
    const asked = buildPreferences(selected.value, prefs.value)
    lastResult.value = await props.onGenerate(selected.value, courtCount.value, asked)
    lastAsked.value = asked
  } catch (e: any) {
    genError.value = e.message
  }
  generating.value = false
}
</script>

<style scoped>
.attendee-grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(210px, 1fr)); gap: 0.4rem; max-height: 340px; overflow-y: auto; }
.attendee-row {
  display: flex; flex-direction: column; gap: 0.45rem;
  padding: 0.5rem 0.6rem; border-radius: var(--radius-sm);
  border: 1px solid var(--line); font-size: 0.85rem;
}
.attendee-row.on { border-color: var(--ball); background: rgba(232,200,74,0.08); }
.attendee-pick { display: flex; align-items: center; gap: 0.5rem; cursor: pointer; min-width: 0; }
.attendee-pick input { accent-color: var(--ball); }
.attendee-name { overflow-wrap: anywhere; }
.pref-switch { display: grid; grid-template-columns: repeat(3, 1fr); border: 1px solid var(--line); border-radius: var(--radius-sm); overflow: hidden; }
.pref-btn {
  padding: 0.4rem 0.2rem; font: inherit; font-size: 0.78rem; color: inherit;
  background: transparent; border: 0; cursor: pointer; min-height: 34px;
}
.pref-btn + .pref-btn { border-left: 1px solid var(--line); }
.pref-btn.active { background: var(--ball); color: #1a1a1a; font-weight: 600; }
</style>
