// src/composables/useHomeBoard.ts — v0.0.9.5
//
// Which leaderboard the home page shows (the ladder, or the round robin standings), and remembering it for each person.
// The choice is kept in this browser under a key for the signed-in user (a visitor who is not signed in has one of their own),
// so one person's choice never becomes another's, and signing in or out switches to that person's own choice.
// It is only a display preference: if the browser will not store it (private mode, storage blocked) the choice still works until
// the page is left, and nothing breaks.
import { computed, ref, watch } from 'vue'
import { useAuth } from '@/composables/useAuth'
import { homeBoardKey, parseHomeBoard } from '@/lib/homeStats'
import type { HomeBoard } from '@/lib/homeStats'

function read(key: string): HomeBoard {
  try { return parseHomeBoard(window.localStorage.getItem(key)) } catch { return 'ladder' }
}

export function useHomeBoard() {
  const { user } = useAuth()
  const key = computed(() => homeBoardKey(user.value?.id))
  const board = ref<HomeBoard>(read(key.value))
  // the signed-in person is known a moment after the page opens, and changes on sign in and sign out: show that person's own choice
  watch(key, k => { board.value = read(k) })

  function setBoard(next: HomeBoard) {
    board.value = next
    try { window.localStorage.setItem(key.value, next) } catch { /* not stored; the choice still holds for this visit */ }
  }
  return { board, setBoard }
}
