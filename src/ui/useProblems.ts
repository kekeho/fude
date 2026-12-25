import { useEffect, useRef, useState } from 'react'
import { mainFigure } from '../editions/figures'
import { checkRefs, type Problem } from '../review/refs'
import { useDesk } from './hooks'

/** 打つ手が止まってから調べるまで。 */
const CALM = 700

/** 本全体の、参照のつじつま。書き換えるたびに、少し待って調べ直す。 */
export function useProblems(): Problem[] {
  const { project, state } = useDesk()
  const [found, setFound] = useState<Problem[]>([])
  // 一度見つかった図は、読み直さない。
  const seen = useRef(new Set<string>())
  useEffect(() => {
    let live = true
    const there = async (file: string) => {
      if (seen.current.has(file)) return true
      const main = mainFigure(project, file)
      const has = (path: string) => project.backend.readBytes(path).then(() => true, () => false)
      const ok = (await has(file)) || (!!main && (await has(main)))
      if (ok) seen.current.add(file)
      return ok
    }
    const timer = setTimeout(() => void checkRefs(project, project.book, there).then((list) => live && setFound((old) => (JSON.stringify(old) === JSON.stringify(list) ? old : list)), () => {}), CALM)
    return () => {
      live = false
      clearTimeout(timer)
    }
  }, [project, project.version, state.doc])
  return found
}
