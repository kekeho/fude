import { useCallback, useEffect, useRef, useState } from 'react'
import type { FileChange, GitState } from '../platform/backend'
import { useDesk } from './hooks'

export interface GitView {
  state: GitState | null
  /** git を呼べなかった理由。`NO_GIT` は、入っていない。 */
  error: string | null
  /** 読み直すたびに増える。 */
  stamp: number
  /** 調べ直して、いまの状態を返す。読めなければ null。 */
  refresh: () => Promise<GitState | null>
}

/** 本に関わる変化（原稿、メモ、表紙、図や文献）の数。 */
export const ofBook = (changes: FileChange[], isPart: (path: string) => boolean) => changes.filter((c) => c.path.endsWith('.qmd') || c.path.startsWith('.fude/') || c.path.startsWith('cover/') || isPart(c.path)).length

/** `.fude/backup/` は手元の控えなので、記録の相手にしない。 */
const recordable = (c: FileChange) => !c.path.startsWith('.fude/backup/')

/** 前の記録からの変化。開いたとき、保存したとき、ほかのアプリから戻ったときに調べ直す。 */
export function useGit(): GitView {
  const desk = useDesk()
  const { git } = desk.project.backend
  const [view, setView] = useState<{ state: GitState | null; error: string | null; stamp: number }>({ state: null, error: null, stamp: 0 })
  const alive = useRef(true)
  const refresh = useCallback(async () => {
    let state: GitState | null = null
    let error: string | null = null
    try {
      state = await git.state()
      state = { ...state, changes: state.changes.filter(recordable) }
    } catch (e) {
      error = e instanceof Error ? e.message : String(e)
    }
    if (alive.current) setView((v) => ({ state, error, stamp: v.stamp + 1 }))
    return state
  }, [git])
  const saved = desk.status.kind === 'saved'
  useEffect(() => void (saved && refresh()), [saved, refresh])
  useEffect(() => {
    alive.current = true
    const back = () => void refresh()
    window.addEventListener('focus', back)
    return () => {
      alive.current = false
      window.removeEventListener('focus', back)
    }
  }, [refresh])
  return { ...view, refresh }
}
