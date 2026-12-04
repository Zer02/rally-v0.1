<!-- HomeBoardPanel — v0.0.9.5. One leaderboard on the home page at a time: a two-way switch (Ladder | Round robin) above
     whichever card is chosen. The choice is remembered for each person (see useHomeBoard). Without a round robin to offer there is no
     switch and the ladder shows alone. -->
<template>
  <div class="board-panel" data-test="board-panel">
    <div v-if="showToggle" class="board-toggle" role="group" aria-label="Leaderboard to show" data-test="board-toggle">
      <button type="button" class="seg" :class="{ on: shown === 'ladder' }" :aria-pressed="shown === 'ladder'" data-test="board-ladder" @click="setBoard('ladder')">Ladder</button>
      <button type="button" class="seg" :class="{ on: shown === 'roundrobin' }" :aria-pressed="shown === 'roundrobin'" data-test="board-roundrobin" @click="setBoard('roundrobin')">Round robin</button>
    </div>
    <HomeRoundRobinCard v-if="shown === 'roundrobin'" :rows="roundRobin" :season-name="seasonName" />
    <HomeLadderCard v-else :rows="ladder" />
  </div>
</template>

<script setup lang="ts">
import { computed } from 'vue'
import HomeLadderCard from '@/components/home/HomeLadderCard.vue'
import HomeRoundRobinCard from '@/components/home/HomeRoundRobinCard.vue'
import { useHomeBoard } from '@/composables/useHomeBoard'
import type { LadderRow } from '@/composables/useHomeData'
import type { RoundRobinRow } from '@/lib/homeStats'

const props = defineProps<{ ladder: LadderRow[]; roundRobin: RoundRobinRow[]; seasonName?: string | null; showToggle: boolean }>()
const { board, setBoard } = useHomeBoard()
// with no round robin to offer, the ladder is all there is, whatever was chosen before
const shown = computed(() => (props.showToggle ? board.value : 'ladder'))
</script>

<style scoped>
.board-panel { display: flex; flex-direction: column; gap: 0.75rem; min-width: 0; }
.board-toggle { display: inline-flex; align-self: flex-start; padding: 3px; gap: 2px; border: 1px solid var(--line); border-radius: 999px; background: var(--table); }
.seg { min-height: 40px; padding: 0.4rem 1.1rem; border: 0; border-radius: 999px; background: transparent; color: var(--txt-muted); font: inherit; font-size: 0.85rem; font-weight: 600; cursor: pointer; }
.seg:hover { color: var(--txt-primary); }
.seg.on { background: var(--ball); color: var(--table); }
.seg:focus-visible { outline: 2px solid var(--ball); outline-offset: 2px; }
</style>
