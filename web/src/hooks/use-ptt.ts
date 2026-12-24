import { pttStore, type PttState } from '@/lib/audio/ptt'
import { useStore } from '@/lib/app/store'

export function usePtt(): PttState {
  return useStore(pttStore, (s) => s)
}
