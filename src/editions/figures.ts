/**
 * 言語版の図。中の文字を訳した図は、言語版の `figures/` に自分のものを置ける。置いていない図は、元の本のものを使う。
 * Quarto は本のフォルダの外の画像を載せられないので、書き出す前に、使っているものだけを写しておく。
 */
import type { Project } from '../project'
import { resolvePath } from '../qmd/paths'
import { bare, type Edition } from './edition'
import { sha256 } from './sha256'

/** 写した図と、写したときの中身の要約。言語版で手を入れた図と見分けるのに使う。 */
interface Lent {
  version: 1
  files: Record<string, string>
}
const recordPath = (folder: string) => `.fude/${folder}/figures.json`

/** その版の原稿が使っている画像。 */
function used(project: Project, { folder, shelf }: Edition): Set<string> {
  const out = new Set<string>()
  for (const path of shelf)
    project.chapter(path).doc.descendants((n) => {
      const file = n.type.name === 'figure' && n.attrs.src && !/^[a-z]+:/i.test(n.attrs.src) ? resolvePath(path, n.attrs.src) : null
      if (file?.startsWith(`${folder}/figures/`)) out.add(file)
      return !n.isTextblock
    })
  return out
}

/** 図の、元の本での場所。 */
export const mainFigure = (project: Project, path: string): string | null => {
  const { folder } = project.editionOf(path)
  return folder && path.startsWith(`${folder}/figures/`) ? bare(path, folder) : null
}

/**
 * 足りない図を写す。前に写した図は、元の図が変わっていれば写し直す。
 * 言語版で手を入れた図には触らない。その元の図が変わっていたら、名前を返す。
 */
export async function lendFigures(project: Project, edition: Edition): Promise<string[]> {
  if (!edition.folder) return []
  const { backend } = project
  const file = recordPath(edition.folder)
  const disk = await backend.readText(file).catch(() => null)
  let lent: Lent = { version: 1, files: {} }
  try {
    lent = { ...lent, ...(JSON.parse(disk ?? '{}') as Partial<Lent>) }
  } catch {
    // 壊れていたら、写した記録がないものとして扱う。もうある図は上書きしない。
  }
  const files = { ...lent.files }
  const outdated: string[] = []
  const read = (path: string) => backend.readBytes(path).catch(() => null)
  for (const path of used(project, edition)) {
    const source = await read(bare(path, edition.folder))
    if (!source) continue
    const own = await read(path)
    const now = sha256(source)
    if (!own || (files[path] && sha256(own) === files[path] && files[path] !== now)) {
      await backend.putFigure(path, source)
      files[path] = now
    } else if (files[path] && files[path] !== now) outdated.push(path)
  }
  const text = `${JSON.stringify({ version: 1, files: Object.fromEntries(Object.entries(files).sort()) }, null, 1)}\n`
  if (JSON.stringify(files) !== JSON.stringify(lent.files)) await backend.writeText(file, text, disk)
  return outdated
}
