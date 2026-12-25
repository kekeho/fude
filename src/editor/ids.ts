import type { Json } from '../qmd/parse'

const ALPHABET = '0123456789abcdefghijkmnpqrstuvwxyz'

/** 段落やメモのID。34^12 通りあるので、ファイルをまたいでも重ならない。 */
export function newId(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(12))
  return Array.from(bytes, (b) => ALPHABET[b % ALPHABET.length]).join('')
}

/** 段落IDを持つノード。 */
export const ID_TYPES = [
  'paragraph',
  'heading',
  'bulletList',
  'orderedList',
  'blockquote',
  'codeBlock',
  'pseudocode',
  'mathBlock',
  'figure',
  'div',
  'rawBlock',
  'horizontalRule',
  'frontmatter',
]

export function eachBlock(json: Json, visit: (node: Json) => void) {
  if (json.attrs && 'bid' in json.attrs) visit(json)
  json.content?.forEach((c) => eachBlock(c, visit))
}
