import type { Node, Schema } from '@tiptap/pm/model'
import { eachBlock, newId } from '../editor/ids'
import { parse, type Parsed } from './parse'
import { build, serialize, type Source } from './serialize'

export interface Opened {
  doc: Node
  source: Source
  /** 何も変えずに書き戻しても原文と一致するか。しないなら保存を止める。 */
  lossless: boolean
}

/** 原稿を編集用の文書にする。`assign` は、前に付けた段落IDを木に書き込む。 */
export function openQmd(schema: Schema, text: string, assign?: (parsed: Parsed) => void): Opened {
  const parsed = parse(text)
  assign?.(parsed)
  const seen = new Set<string>()
  eachBlock(parsed.doc, (n) => {
    const id = n.attrs!.bid as string | null
    if (!id || seen.has(id)) n.attrs!.bid = newId()
    seen.add(n.attrs!.bid as string)
  })
  const { doc, source } = build(schema, parsed)
  return { doc, source, lossless: serialize(doc, source) === text }
}
