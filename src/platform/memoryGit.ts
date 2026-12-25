import type { Commit, FileChange, Git, Version } from './backend'
import { t } from '../i18n'

type Files = ReadonlyMap<string, string>
export interface MemoryCommit extends Omit<Commit, 'files'> {
  tree: Files
}

/** メモリの上の git。ブラウザで動かすときとテストで使う。`past` は古い順。 */
export function memoryGit(files: Files, past: MemoryCommit[] | null = []): Git & { forget: () => void } {
  let commits = past
  let count = 0
  let identity = true
  let remote: string | null = null
  const add = (message: string, tree: Files, auto: boolean) => {
    const id = (++count).toString(16).padStart(40, 'f')
    commits = [...(commits ?? []), { id, date: new Date().toISOString(), author: auto ? 'fude' : t('自分'), message, auto, tree }]
  }
  const compare = (before: Files, after: Files): FileChange[] =>
    [...new Set([...before.keys(), ...after.keys()])].sort().flatMap((path) => {
      const [a, b] = [before.get(path), after.get(path)]
      return a === b ? [] : [{ path, kind: a === undefined ? 'new' : b === undefined ? 'deleted' : 'changed' } as FileChange]
    })
  const recorded = () => (commits ?? []).filter((c) => !c.auto)
  const empty: Files = new Map()
  const pick = (base: Files, paths: string[]) => {
    const tree = new Map(base)
    for (const p of paths) {
      const text = files.get(p)
      if (text === undefined) tree.delete(p)
      else tree.set(p, text)
    }
    return tree
  }
  return {
    state: async () => {
      const last = recorded().at(-1)
      return { repo: !!commits, branch: commits ? 'main' : null, head: last?.id ?? null, ahead: null, behind: null, remote, exposed: false, changes: commits ? compare(last?.tree ?? empty, files) : [], busy: null, identity }
    },
    init: async () => void (commits ??= []),
    /** 別の本に替わったとき。 */
    forget: () => void (commits = null),
    identify: async () => void (identity = true),
    log: async (limit, skip, auto = false) => {
      const all = (commits ?? []).filter((c) => c.auto === auto)
      return all.map(({ tree, ...c }, i) => ({ ...c, files: compare(all[i - 1]?.tree ?? empty, tree) })).reverse().slice(skip, skip + limit)
    },
    versions: async (path, limit) => {
      const out: Version[] = []
      for (const auto of [false, true]) {
        let before: string | undefined
        for (const { tree, author: _, ...c } of (commits ?? []).filter((x) => x.auto === auto)) {
          const text = tree.get(path)
          if (text !== undefined && text !== before) out.push({ ...c, text })
          before = text
        }
      }
      return out.sort((a, b) => Date.parse(b.date) - Date.parse(a.date)).slice(0, limit)
    },
    show: async (id, path, parent) => {
      const all = (commits ?? []).filter((c) => c.auto === !!commits!.find((x) => x.id === id)?.auto)
      const at = all.findIndex((c) => c.id === id)
      return all[parent ? at - 1 : at]?.tree.get(path) ?? null
    },
    sync: async () => ({ pulled: 0, sent: 0, clashes: [] }),
    setRemote: async (url) => void (remote = url.trim() || null),
    peek: async () => {},
    exchange: async () => 0,
    moveOut: async () => {},
    clone: () => Promise.reject(new Error(t('この機能はアプリ版で利用できます'))),
    progress: async () => [0, 0],
    commit: async (message, paths) => add(message, pick(recorded().at(-1)?.tree ?? empty, paths), false),
    snapshot: async (paths) => {
      if (!commits) return false
      const tree = pick(empty, paths)
      const last = commits.findLast((c) => c.auto)?.tree
      if (last && !compare(last, tree).length) return false
      add(t('自動スナップショット'), tree, true)
      return true
    },
  }
}
