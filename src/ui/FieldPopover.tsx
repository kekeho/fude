import type { EditorState } from '@tiptap/pm/state'
import type { EditorView } from '@tiptap/pm/view'
import { cmdKey } from '../platform/keys'
import { choose } from '../platform/files'
import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { changeType } from '../editor/blocktype'
import { closeField, editField, MAIN, setFieldValue, stripGloss } from '../editor/field'
import { editing } from '../editor/extensions'
import { findBlock } from '../editor/flatten'
import { refs } from '../editor/render'
import { blockType, isTableTwoCol, isTwoCol, retype, setTableTwoCol, setTwoCol } from '../qmd/attrs'
import { shortCite } from '../qmd/bib'
import { parseCite } from '../qmd/markdown'
import { labelOf } from '../sidecar/match'
import { composing, useDesk, useOutside } from './hooks'
import { readTable } from '../qmd/table'
import { readFrontmatter } from '../qmd/frontmatter'
import { glossOf } from '../qmd/ruby'
import { FootnoteField, footnoteText, GlossField } from './GlossField'
import { FrontmatterField } from './FrontmatterField'
import { TableField } from './TableField'
import { TypeMenu } from './TypeMenu'
import { useTexHints } from './TexHints'
import { Reading } from './Unit'
import { isDecoy, tall, TOUCH } from '../platform/screen'
import { t } from '../i18n'

const NAMES: Record<string, string> = {
  'mathInline.tex': '数式',
  'mathBlock.tex': '数式',
  'mathBlock.attrs': '式のラベル（例: {#eq-name}）',
  'cite.raw': '引用（例: [@key, p. 3]）',
  'rawInline.raw': 'ソース',
  'rawBlock.text': 'Markdown ソース',
  'pseudocode.text': '擬似コード',
  'frontmatter.text': '文書設定（YAML）',
  'heading.attrs': '見出しのラベル（例: {#sec-name}）',
  'div.attrs': 'ブロックの種類とラベル（例: {#thm-name}）',
  'figure.src': '画像のパス（原稿からの相対パス）',
  'figure.attrs': '図のラベルと幅（例: {#fig-name width=80%}）',
  'codeBlock.info': 'コードの言語（例: python）',
}

/** 参照と引用の相手。題と最初の数行を見せて、そこへ移れるようにする。 */
function Cited({ raw, openReferences, addReference }: { raw: string; openReferences: (key?: string) => void; addReference: (query: string) => void }) {
  const { labels, bib } = refs
  const items = parseCite(raw).items.slice(0, 6)
  return items.map(({ key }, i) => {
    const label = labels.get(key)
    const entry = bib.get(key)
    if (label)
      return (
        <div key={i} className="cited">
          <header>
            <span>{[label.chapter ?? label.kind, label.title].filter(Boolean).join(t('　'))}</span>
            <button type="button" className="btn is-small" title={t('⌘クリックでも移動できます。⌘[ で戻ります')} onClick={() => refs.go(key)}>
              {t('移動')}
            </button>
          </header>
          {!label.chapter && <Reading block={{ file: label.path, block: label.block }} />}
        </div>
      )
    return (
      <div key={i} className={`cited${entry ? '' : ' is-unknown'}`}>
        {entry ? (
          <>
            <header>
              <span>{shortCite(entry)}</span>
              <button type="button" className="btn is-small" onMouseDown={(e) => e.preventDefault()} onClick={() => openReferences(key)}>
                {t('文献一覧')}
              </button>
            </header>
            {entry.title}
          </>
        ) : (
          <header>
            <span>{t('「{key}」に一致する文献やラベルが見つかりません', { key })}</span>
            <button type="button" className="btn is-small" onMouseDown={(e) => e.preventDefault()} onClick={() => addReference(key)}>
              {t('検索して追加…')}
            </button>
          </header>
        )}
      </div>
    )
  })
}

/** 種類の一覧の高さ。欄の下に収める。狭すぎるときは欄が上へ動くので、画面の高さまで使う。 */
const roomFor = (field: HTMLElement) => {
  const { bottom, height } = field.getBoundingClientRect()
  return Math.max(44, Math.min(400, tall() - height - 36, Math.max(200, tall() - bottom - 28)))
}

/** 数式の中身やラベルを直す入力欄。打つそばから原稿の表示が変わる。 */
export function FieldPopover({
  openReferences,
  addReference,
  editorView,
  editorState,
}: {
  openReferences: (key?: string) => void
  addReference: (query: string) => void
  editorView?: EditorView
  editorState?: EditorState
}) {
  const desk = useDesk()
  const isCard = !!editorView
  const view = editorView ?? desk.view
  const state = editorState ?? desk.state
  const current = editing(state)
  const node = current && state.doc.nodeAt(current.pos)
  const box = useRef<HTMLDivElement>(null)
  const input = useRef<HTMLTextAreaElement>(null)
  const away = useOutside<HTMLDivElement>(!isCard && desk.reading && !!current, () => closeField(view, false))
  const [at, setAt] = useState({ left: 0, top: 0 })
  /** 種類の一覧の高さ。0 なら閉じている。 */
  const [types, setTypes] = useState(0)
  const [rawYaml, setRawYaml] = useState(false)
  const key = current ? `${current.attr}` : ''
  const value = node && current ? String(node.attrs[current.attr] ?? '') : ''
  const table = current?.cell && node?.type.name === 'rawBlock' && (isCard || !desk.reading) ? readTable(value) : null
  const inline = !!node?.isInline || (!!node && current?.attr !== MAIN[node.type.name])

  useEffect(() => {
    setRawYaml(false)
  }, [key, current?.pos, desk.path])

  useEffect(() => {
    if (!current) return
    const el = input.current
    if (!el) return
    el.focus()
    setTypes(0)
    // {#thm-} のように途中まで入っているラベルは、続きから打てるようにする。
    const open = /^: \{#[a-z]+-\}$/.test(el.value) ? null : /#[a-z]+-(?=[\s}])/.exec(el.value)
    const end = open ? open.index + open[0].length : /^: \{.*-\}$/.test(el.value) ? 2 : el.value.length
    el.setSelectionRange(end, end)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, current?.pos, desk.path, !!table])

  // ラベルを替えたら、本の中の参照も合わせる。
  const bid = node?.attrs.bid as string | undefined
  useEffect(() => {
    if (!bid || desk.reading || isCard) return
    const { path } = desk
    const label = () => {
      const hit = findBlock(desk.project.chapter(path).doc, bid)
      return hit && labelOf(hit.node.toJSON())
    }
    const before = label()
    return () => {
      const after = label()
      // 書きかけのラベル（`fig-` だけなど）には、合わせない。
      if (!before || !after || before === after || /-$/.test(before) || /-$/.test(after)) return
      const same = [...desk.project.order].some((p) => {
        let found = false
        desk.project.chapter(p).doc.descendants((n) => void (n.isBlock && n.attrs.bid !== bid && labelOf(n.toJSON()) === before && (found = true)))
        return found
      })
      if (same) return
      queueMicrotask(() => {
        const done = desk.rename(before, after)
        if (done.length) desk.say(t('{from} への参照を {to} に変更しました', { from: before, to: after }), { name: t('取り消す'), run: () => void desk.unamend(done) }, 15_000)
      })
    }
  }, [bid, current?.attr])

  useLayoutEffect(() => {
    const mine = box.current ?? away.current
    if (!current || !mine) return
    const dom = view.nodeDOM(current.pos)
    if (!(dom instanceof HTMLElement)) return
    const place = () => {
      const r = dom.getBoundingClientRect()
      const b = mine.getBoundingClientRect()
      const below = r.bottom + 8 + b.height < tall()
      setAt({
        left: Math.max(12, Math.min(r.left, innerWidth - b.width - 12)),
        top: Math.max(12, below ? r.bottom + 8 : Math.min(r.top - b.height - 8, tall() - b.height - 12)),
      })
    }
    place()
    const sheet = view.dom.closest('.sheet')
    sheet?.addEventListener('scroll', place)
    return () => sheet?.removeEventListener('scroll', place)
  }, [view, current?.pos, key, value, types])

  const field = node && current ? `${node.type.name}.${current.attr}` : ''
  const hints = useTexHints(input, /^math(Inline|Block)\.tex$/.test(field) ? 'math' : field === 'pseudocode.text' ? 'pseudo' : null, value, (text) => setFieldValue(view, text))

  if (!current || !node) return null
  const raw = field === 'rawInline.raw' ? value : ''
  const gloss = glossOf(raw)
  const note = footnoteText(raw)
  const fm = field === 'frontmatter.text' && !rawYaml ? readFrontmatter(value) : null
  if (table) return <TableField view={view} table={table} pos={current.pos} cell={current.cell!} source={() => editField(view, current.pos, 'text')} />
  const close = () => closeField(view)
  const now = field === 'div.attrs' ? blockType(value) : null
  /** 欄を閉じて、書きかけのラベルに参照が合ってから、種類を替える。 */
  const change = (type: string) => {
    if (isCard) {
      closeField(view, false)
      const localLabels = new Set<string>()
      view.state.doc.descendants((n) => {
        const l = labelOf(n.toJSON())
        if (l) localLabels.add(l)
      })
      const taken = (l: string) => desk.project.labels.has(l) || localLabels.has(l)
      view.dispatch(view.state.tr.setNodeMarkup(current.pos, undefined, { ...node.attrs, attrs: retype(node.attrs.attrs, type, taken) }))
      view.focus()
      return
    }
    closeField(view, false)
    setTimeout(() => changeType(desk, node.attrs.bid, type))
  }
  const pickCardFigure = async () => {
    const [file] = await choose('image/*')
    if (!file) return
    const path = await desk.keepFigure(file)
    setFieldValue(view, path)
    closeField(view)
  }
  // 読んでいるときは、相手の題と、そこへ移るボタンだけを見せる。
  if (!isCard && desk.reading)
    return (
      <div ref={away} className="float field" style={at}>
        <Cited raw={value} openReferences={(key) => (closeField(view, false), openReferences(key))} addReference={(q) => (closeField(view, false), addReference(q))} />
      </div>
    )
  return (
    <div
      ref={box}
      className={`float field${inline && field !== 'div.attrs' ? ' is-inline' : ''}`}
      style={at}
      onBlur={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget) && !isDecoy(e.relatedTarget)) closeField(view, false)
      }}
    >
      {gloss ? (
        <GlossField key={current.pos} gloss={gloss} set={(raw) => setFieldValue(view, raw)} close={close} strip={() => stripGloss(view)} />
      ) : note !== null ? (
        <FootnoteField key={current.pos} text={note} set={(raw) => setFieldValue(view, raw)} close={close} />
      ) : fm ? (
        <FrontmatterField key={current.pos} data={fm} yaml={value} set={(next) => setFieldValue(view, next)} close={close} source={() => setRawYaml(true)} />
      ) : (
        <>
          <textarea
            ref={input}
            aria-label={t(NAMES[`${node.type.name}.${current.attr}`] ?? current.attr)}
            spellCheck={false}
            value={value}
            rows={1}
            {...hints.track}
            onChange={(e) => {
              hints.typed(e.target)
              setFieldValue(view, inline ? e.target.value.replace(/\n/g, ' ') : e.target.value)
            }}
            onKeyDown={(e) => {
              if (composing(e) || hints.key(e)) return
              if (e.key === 'Escape' || (e.key === 'Enter' && (inline || cmdKey(e)))) {
                e.preventDefault()
                e.stopPropagation()
                e.nativeEvent.stopPropagation()
                close()
              }
            }}
          />
          {hints.list}
          {node.type.name === 'cite' && <Cited raw={value} openReferences={(key) => (closeField(view, false), openReferences(key))} addReference={(q) => (closeField(view, false), addReference(q))} />}
          <div className="foot">
            <span>{t(NAMES[`${node.type.name}.${current.attr}`] ?? '')}</span>
            {field === 'figure.src' && (
              <>
                <button type="button" className="btn is-small" onMouseDown={(e) => e.preventDefault()} onClick={() => (isCard ? void pickCardFigure() : (closeField(view, false), desk.replaceFigure(node.attrs.bid)))}>
                  {t('ファイルを選択…')}
                </button>
                {!isCard && !TOUCH && value.trim() && !/^([a-z][a-z0-9+.-]*:|\/\/)/i.test(value.trim()) && (
                  <button type="button" className="btn is-small" onMouseDown={(e) => e.preventDefault()} onClick={() => (closeField(view, false), void desk.openFigureExternal(node.attrs.bid))}>
                    {t('別のアプリで開く')}
                  </button>
                )}
              </>
            )}
            {field === 'figure.attrs' && (
              <button
                type="button"
                className={`btn is-small${isTwoCol(value, 'fig') ? ' is-on' : ''}`}
                aria-pressed={isTwoCol(value, 'fig')}
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => setFieldValue(view, setTwoCol(value, 'fig', !isTwoCol(value, 'fig')))}
              >
                {isTwoCol(value, 'fig') ? t('2段通し') : t('1段')}
              </button>
            )}
            {field === 'rawBlock.text' && /^(:|Table:)\s/.test(value) && (
              <button
                type="button"
                className={`btn is-small${isTableTwoCol(value) ? ' is-on' : ''}`}
                aria-pressed={isTableTwoCol(value)}
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => setFieldValue(view, setTableTwoCol(value, !isTableTwoCol(value)))}
              >
                {isTableTwoCol(value) ? t('2段通し') : t('1段')}
              </button>
            )}
            {now && (
              <button type="button" className="btn is-small" aria-haspopup="menu" aria-expanded={types > 0} onMouseDown={(e) => e.preventDefault()} onClick={() => setTypes(types ? 0 : roomFor(box.current!))}>
                {t('種類を変更…')}
              </button>
            )}
            <button type="button" className="btn is-small" onClick={close}>
              {TOUCH ? t('完了') : inline ? t('完了 ↩') : t('完了 ⌘↩')}
            </button>
          </div>
          {now && types > 0 && (
            <div className="pulldown" role="menu" aria-label={t('ブロックの種類')}>
              <TypeMenu now={now} room={types} pick={change} close={() => setTypes(0)} />
            </div>
          )}
        </>
      )}
    </div>
  )
}
