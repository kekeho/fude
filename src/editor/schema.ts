import { Extension, getSchema, Mark, mergeAttributes, Node, type Attributes } from '@tiptap/core'
import { ID_TYPES } from './ids'

/** 編集中の文書の形。表示や操作は extensions.ts で足す（ここは DOM なしで動く）。 */

const data = (name: string, fallback: unknown = ''): Attributes => ({
  [name]: {
    default: fallback,
    parseHTML: (el: HTMLElement) => el.getAttribute(`data-${name}`) ?? fallback,
    renderHTML: (attrs: Record<string, unknown>) => ({ [`data-${name}`]: attrs[name] }),
  },
})

const BlockId = Extension.create({
  name: 'blockId',
  addGlobalAttributes: () => [
    {
      types: ID_TYPES,
      attributes: {
        bid: {
          default: null,
          keepOnSplit: false,
          parseHTML: () => null, // 貼り付けたものは新しい段落
          renderHTML: ({ bid }) => (bid ? { 'data-bid': bid } : {}),
        },
      },
    },
  ],
})

const Doc = Node.create({ name: 'doc', topNode: true, content: 'frontmatter? block+' })
const Text = Node.create({ name: 'text', group: 'inline' })

export const Paragraph = Node.create({
  name: 'paragraph',
  priority: 1000,
  group: 'block',
  content: 'inline*',
  parseHTML: () => [{ tag: 'p' }],
  renderHTML: ({ HTMLAttributes }) => ['p', HTMLAttributes, 0],
})

export const Heading = Node.create({
  name: 'heading',
  group: 'block',
  content: 'inline*',
  defining: true,
  addAttributes: () => ({ level: { default: 1, rendered: false }, ...data('attrs') }),
  parseHTML: () => [1, 2, 3, 4, 5, 6].map((level) => ({ tag: `h${level}`, attrs: { level } })),
  renderHTML: ({ node, HTMLAttributes }) => [`h${node.attrs.level}`, HTMLAttributes, 0],
})

const tight: Attributes = { tight: { default: true, rendered: false } }

export const BulletList = Node.create({
  name: 'bulletList',
  group: 'block',
  content: 'listItem+',
  addAttributes: () => tight,
  parseHTML: () => [{ tag: 'ul' }],
  renderHTML: ({ HTMLAttributes }) => ['ul', HTMLAttributes, 0],
})

export const OrderedList = Node.create({
  name: 'orderedList',
  group: 'block',
  content: 'listItem+',
  addAttributes: () => ({
    ...tight,
    start: { default: 1, parseHTML: (el: HTMLElement) => Number(el.getAttribute('start') ?? 1) },
  }),
  parseHTML: () => [{ tag: 'ol' }],
  renderHTML: ({ HTMLAttributes }) => ['ol', HTMLAttributes, 0],
})

export const ListItem = Node.create({
  name: 'listItem',
  content: 'paragraph block*',
  defining: true,
  parseHTML: () => [{ tag: 'li' }],
  renderHTML: ({ HTMLAttributes }) => ['li', HTMLAttributes, 0],
})

export const Blockquote = Node.create({
  name: 'blockquote',
  group: 'block',
  content: 'block+',
  defining: true,
  parseHTML: () => [{ tag: 'blockquote' }],
  renderHTML: ({ HTMLAttributes }) => ['blockquote', HTMLAttributes, 0],
})

export const CodeBlock = Node.create({
  name: 'codeBlock',
  group: 'block',
  content: 'text*',
  marks: '',
  code: true,
  defining: true,
  addAttributes: () => data('info'),
  parseHTML: () => [{ tag: 'pre', preserveWhitespace: 'full' }],
  renderHTML: ({ HTMLAttributes }) => ['pre', HTMLAttributes, ['code', 0]],
})

/** 図。中身はキャプション。 */
export const Figure = Node.create({
  name: 'figure',
  group: 'block',
  content: 'inline*',
  defining: true,
  isolating: true,
  addAttributes: () => ({ ...data('src'), ...data('attrs') }),
  parseHTML: () => [{ tag: 'figure', contentElement: 'figcaption' }],
  renderHTML: ({ HTMLAttributes }) => ['figure', HTMLAttributes, ['figcaption', 0]],
})

/** `:::` の囲み。定義、定理、証明など。 */
export const Div = Node.create({
  name: 'div',
  group: 'block',
  content: 'block+',
  defining: true,
  addAttributes: () => ({ ...data('attrs'), fence: { default: ':::', rendered: false } }),
  parseHTML: () => [{ tag: 'section[data-attrs]' }],
  renderHTML: ({ HTMLAttributes }) => ['section', HTMLAttributes, 0],
})

const blockAtom = (name: string, attributes: Attributes, group = 'block') =>
  Node.create({
    name,
    group,
    atom: true,
    selectable: true,
    addAttributes: () => attributes,
    parseHTML: () => [{ tag: `div[data-type="${name}"]` }],
    renderHTML: ({ HTMLAttributes }) => ['div', mergeAttributes({ 'data-type': name }, HTMLAttributes)],
  })

export const MathBlock = blockAtom('mathBlock', { ...data('tex'), ...data('attrs') })
export const Pseudocode = blockAtom('pseudocode', { ...data('info', 'pseudocode'), ...data('text') })
export const RawBlock = blockAtom('rawBlock', data('text'))
export const Frontmatter = blockAtom('frontmatter', data('text'), '')

export const HorizontalRule = Node.create({
  name: 'horizontalRule',
  group: 'block',
  parseHTML: () => [{ tag: 'hr' }],
  renderHTML: ({ HTMLAttributes }) => ['hr', HTMLAttributes],
})

const inlineAtom = (name: string, attributes: Attributes) =>
  Node.create({
    name,
    group: 'inline',
    inline: true,
    atom: true,
    selectable: true,
    addAttributes: () => attributes,
    parseHTML: () => [{ tag: `span[data-type="${name}"]` }],
    renderHTML: ({ HTMLAttributes }) => ['span', mergeAttributes({ 'data-type': name }, HTMLAttributes)],
  })

export const MathInline = inlineAtom('mathInline', data('tex'))
export const Cite = inlineAtom('cite', data('raw'))
export const RawInline = inlineAtom('rawInline', data('raw'))

export const HardBreak = Node.create({
  name: 'hardBreak',
  group: 'inline',
  inline: true,
  selectable: false,
  parseHTML: () => [{ tag: 'br' }],
  renderHTML: () => ['br'],
})

const mark = (name: string, tag: string, also: string[] = []) =>
  Mark.create({
    name,
    parseHTML: () => [tag, ...also].map((t) => ({ tag: t })),
    renderHTML: ({ HTMLAttributes }) => [tag, HTMLAttributes, 0],
  })

export const Bold = mark('bold', 'strong', ['b'])
export const Italic = mark('italic', 'em', ['i'])
export const Strike = mark('strike', 's', ['del'])
export const Code = mark('code', 'code')

export const Link = Mark.create({
  name: 'link',
  inclusive: false,
  addAttributes: () => ({ href: { default: '' }, title: { default: null } }),
  parseHTML: () => [{ tag: 'a[href]' }],
  renderHTML: ({ HTMLAttributes }) => ['a', HTMLAttributes, 0],
})

export const base = {
  Doc,
  Text,
  BlockId,
  Paragraph,
  Heading,
  BulletList,
  OrderedList,
  ListItem,
  Blockquote,
  CodeBlock,
  Figure,
  Div,
  MathBlock,
  Pseudocode,
  RawBlock,
  Frontmatter,
  HorizontalRule,
  MathInline,
  Cite,
  RawInline,
  HardBreak,
  Link,
  Bold,
  Italic,
  Strike,
  Code,
}

export const schema = getSchema(Object.values(base))
