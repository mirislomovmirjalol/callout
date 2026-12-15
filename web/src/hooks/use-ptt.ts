import { pttStore, type PttState } from '@/lib/ptt'
import { useStore } from '@/lib/store'

export function usePtt(): PttState {
  return useStore(pttStore, (s) => s)
}
