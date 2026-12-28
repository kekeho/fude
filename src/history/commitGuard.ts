import type { CanvasData } from '../canvas/model'
import { t } from '../i18n'
import { isCanvasRef, type Logic } from '../logic/graph'
import type { Sidecar } from '../sidecar/types'

export interface CommitGuardInput {
  includeCanvas: boolean
  includeLogic: boolean
  includedMeta: ReadonlySet<string>
  excludedChapters: ReadonlySet<string>
  headCanvas: CanvasData
  nextCanvas: CanvasData
  headLogic: Logic
  nextLogic: Logic
  sidecarPath: (chapterPath: string) => string
  readHeadSidecar: (chapterPath: string) => Promise<Sidecar>
  titleOf: (chapterPath: string) => string
}

interface SidecarDeps {
  blocks: Map<string, Set<string>>
  notes: Map<string, Set<string>>
  evidence: Map<string, Set<string>>
}

function addDep(map: Map<string, Set<string>>, file: string, id: string) {
  let s = map.get(file)
  if (!s) map.set(file, (s = new Set()))
  s.add(id)
}

function collectSidecarDeps(canvas: CanvasData | null, logic: Logic | null): SidecarDeps {
  const blocks = new Map<string, Set<string>>()
  const notes = new Map<string, Set<string>>()
  const evidence = new Map<string, Set<string>>()
  if (canvas) {
    for (const card of canvas.cards) {
      if (card.kind === 'paragraph') addDep(blocks, card.ref.file, card.ref.block)
      else if (card.kind === 'figure' && card.ref) addDep(blocks, card.ref.file, card.ref.block)
      else if (card.kind === 'note') addDep(notes, card.file, card.noteId)
      else if (card.kind === 'source' && card.file && card.evidenceId) addDep(evidence, card.file, card.evidenceId)
    }
    for (const key of Object.keys(canvas.archivedOrigins ?? {})) {
      const sep = key.lastIndexOf('#')
      if (sep > 0 && sep + 1 < key.length) addDep(blocks, key.slice(0, sep), key.slice(sep + 1))
    }
  }
  if (logic) {
    for (const e of logic.edges) {
      if (!isCanvasRef(e.from)) addDep(blocks, e.from.file, e.from.block)
      if (!isCanvasRef(e.to)) addDep(blocks, e.to.file, e.to.block)
    }
  }
  return { blocks, notes, evidence }
}

/**
 * キャンバスと論理関係を含むコミットで、新たに壊れた参照が生まれないかを検証する。
 * HEAD の時点ですでに孤立していたカードや矢印は維持を許し、今回のコミットで新たに
 * 参照先が欠ける場合だけエラーメッセージを返す。問題がなければ null。
 */
export async function validateCanvasLogicCommit(input: CommitGuardInput): Promise<string | null> {
  const { includeCanvas, includeLogic, includedMeta, excludedChapters, headCanvas, nextCanvas, headLogic, nextLogic, sidecarPath, readHeadSidecar, titleOf } = input
  if (!includeCanvas && !includeLogic) return null

  // 1. 論理関係が参照する着想カードが、今回のコミットで新たに欠けないか確認する。
  const headIdeaIds = new Set(headCanvas.cards.filter((c) => c.kind === 'idea').map((c) => c.id))
  const nextIdeaIds = new Set(nextCanvas.cards.filter((c) => c.kind === 'idea').map((c) => c.id))
  const headDanglingIdeas = new Set<string>()
  for (const e of headLogic.edges) {
    if (isCanvasRef(e.from) && !headIdeaIds.has(e.from.block)) headDanglingIdeas.add(e.from.block)
    if (isCanvasRef(e.to) && !headIdeaIds.has(e.to.block)) headDanglingIdeas.add(e.to.block)
  }
  const newDanglingIdea = nextLogic.edges.some(
    (e) =>
      (isCanvasRef(e.from) && !nextIdeaIds.has(e.from.block) && !headDanglingIdeas.has(e.from.block)) ||
      (isCanvasRef(e.to) && !nextIdeaIds.has(e.to.block) && !headDanglingIdeas.has(e.to.block)),
  )
  if (newDanglingIdea) {
    if (includeCanvas && !includeLogic) {
      return t('削除したキャンバスカードを結ぶ論理関係が残るため、「メモ・論理関係」も一緒にコミットしてください。')
    }
    return t('キャンバスのカードを結ぶ論理関係があるため、キャンバスを除いてコミットできません。')
  }

  // 2. 今回のコミットで新たに追加された段落（archivedOrigins を含む）・メモ・根拠の参照先が、
  //    コミットされるサイドカーまたは HEAD のサイドカーに存在するか確認する。
  const nextDeps = collectSidecarDeps(includeCanvas ? nextCanvas : null, includeLogic ? nextLogic : null)
  const headDeps = collectSidecarDeps(includeCanvas ? headCanvas : null, includeLogic ? headLogic : null)
  const chapters = new Set([...nextDeps.blocks.keys(), ...nextDeps.notes.keys(), ...nextDeps.evidence.keys()])

  for (const chPath of chapters) {
    if (includedMeta.has(sidecarPath(chPath))) continue
    const newBlocks = [...(nextDeps.blocks.get(chPath) ?? [])].filter((id) => !headDeps.blocks.get(chPath)?.has(id))
    const newNotes = [...(nextDeps.notes.get(chPath) ?? [])].filter((id) => !headDeps.notes.get(chPath)?.has(id))
    const newEvidence = [...(nextDeps.evidence.get(chPath) ?? [])].filter((id) => !headDeps.evidence.get(chPath)?.has(id))
    if (!newBlocks.length && !newNotes.length && !newEvidence.length) continue

    const headSidecar = await readHeadSidecar(chPath)
    const headAnchors = new Set(Object.keys(headSidecar.anchors))
    const headNotes = new Set(headSidecar.notes.map((n) => n.id))
    const headEvidence = new Set(headSidecar.evidence.map((ev) => ev.id))
    const missing =
      newBlocks.some((id) => !headAnchors.has(id)) ||
      newNotes.some((id) => !headNotes.has(id)) ||
      newEvidence.some((id) => !headEvidence.has(id))
    if (missing) {
      if (excludedChapters.has(chPath)) {
        return t('キャンバスや論理関係が参照する新しい段落を含むため、「{chapter}」も一緒にコミットしてください。', {
          chapter: titleOf(chPath),
        })
      }
      return t('キャンバスや論理関係が参照する新しい段落・メモ・根拠を含むため、「メモ・論理関係」も一緒にコミットしてください。')
    }
  }

  return null
}
