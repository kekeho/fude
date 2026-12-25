import { composing } from '../hooks'
import { useEffect, useMemo, useRef, useState, type RefObject } from 'react'
import { motifOf, MOTIFS, withMotif } from '../../cover/motif'
import { aligned, center, frameOf, kindOf, KIND_NAMES, moved, outer, withFrame, withLine, type Frame, type Side } from '../../cover/shapes'
import type { CoverStore } from '../../cover/store'
import { node, withAttrs, type SvgNode } from '../../cover/svg'
import { lookOf, PT, sizeOf, withLook, withSize, type TextLook } from '../../cover/text'
import { PAPERS } from '../../cover/wiring'
import { TOUCH } from '../../platform/screen'
import { getLang, t, keys } from '../../i18n'
import type { Font } from '../../platform/backend'
import { FULL } from '../../cover/picture'
import { groundOf, isDrawn, type View } from './Canvas'
import { Colour, Icon, Num, Seg, Slide } from './parts'

const SIDES: { id: Side; name: string }[] = [
  { id: 'left', name: '左揃え' },
  { id: 'center', name: '左右中央揃え' },
  { id: 'right', name: '右揃え' },
  { id: 'top', name: '上揃え' },
  { id: 'middle', name: '上下中央揃え' },
  { id: 'bottom', name: '下揃え' },
]
const SIDE_ICONS = { left: 'left', center: 'center', right: 'toright', top: 'top', middle: 'middle', bottom: 'bottom' } as const
const KIND_ICONS = { text: 'letter', rect: 'square', ellipse: 'circle', line: 'line', image: 'image', motif: 'motif', group: 'group', other: 'line' } as const
const WEIGHTS: Record<number, string> = { 100: '極細', 200: '特細', 300: '細字', 400: '標準', 500: '中字', 600: '中太', 700: '太字', 800: '極太', 900: '超極太' }

/** 書体の名前。英語の画面では、欧文の名前で出す。 */
const fontName = (f: Font) => (getLang() === 'ja' ? f.name : f.family)

export const nameOf = (n: SvgNode): string => {
  const kind = kindOf(n)
  if (kind === 'text') return n.attrs['data-text'].replace(/\n/g, ' ') || t('（空のテキスト）')
  if (kind === 'motif') return t(MOTIFS.find((m) => m.id === n.attrs['data-motif'])?.name ?? KIND_NAMES.motif)
  return t(KIND_NAMES[kind])
}

/** 表紙で使っている色。多い順ではなく、出てくる順。 */
function usedColours(items: readonly SvgNode[]): string[] {
  const seen = new Set<string>()
  const walk = (n: SvgNode) => {
    for (const k of ['fill', 'stroke']) if (/^#[0-9a-f]{3,6}$/i.test(n.attrs[k] ?? '')) seen.add(n.attrs[k].toLowerCase())
    n.children.forEach(walk)
  }
  items.forEach(walk)
  return [...seen].slice(0, 12)
}

export function Inspector({ store, view, fonts, restart, fail }: { store: CoverStore; view: RefObject<View | null>; fonts: Font[]; restart: () => void; fail: (e: unknown) => void }) {
  const cover = store.cover!
  const { picked } = store
  const used = useMemo(() => usedColours(cover.items), [cover])
  const one = picked.length === 1 ? picked[0] : null
  // 枠は描いたあとに測れるので、一拍おいて読む。
  const [frame, setFrame] = useState<Frame | null>(null)
  useEffect(() => {
    const local = one && view.current?.measure(one)
    setFrame(local ? frameOf(one, local) : null)
  }, [store.version, one])

  const change = (f: (n: SvgNode) => SvgNode, key: string) => store.update(store.chosen, f, `${key}:${store.chosen.join()}`)
  const attr = (attrs: Record<string, string | number | undefined>, key: string) => change((n) => withAttrs(n, attrs), key)
  const align = (side: Side) => {
    const all = picked.flatMap((n) => {
      const local = view.current!.measure(n)
      return local ? [{ n, local }] : []
    })
    const by = aligned(all.map(({ n, local }) => outer(frameOf(n, local))), side, cover)
    store.update(store.chosen, (n) => {
      const i = all.findIndex((x) => x.n.id === n.id)
      return i < 0 ? n : moved(n, all[i].local, by[i].dx, by[i].dy)
    })
  }
  const place = (next: Partial<Frame>) => {
    const local = one && view.current!.measure(one)
    if (!local || !frame) return
    const to = { ...frame, ...next }
    // 向きだけを変えるときは、中心を動かさない。
    if (next.angle !== undefined) Object.assign(to, { x: center(frame).x - frame.w / 2, y: center(frame).y - frame.h / 2 })
    change((n) => {
      const out = withFrame(n, local, to)
      return kindOf(out) === 'motif' ? withMotif(out, {}) : out
    }, 'place')
  }

  const ground = groundOf(cover)
  return (
    <aside className="inspector" aria-label={t('選択項目の設定')}>
      <div className="props">
        {!picked.length && (
          <section>
            <h3>{t('ページ')}</h3>
            <Colour name={t('背景')} value={ground?.attrs.fill} used={used} set={(fill) => (ground ? store.update([ground.id], (n) => withAttrs(n, { fill }), 'ground') : store.set({ ...cover, items: [node('rect', { x: 0, y: 0, width: cover.width, height: cover.height, fill }), ...cover.items] }, 'ground'))} />
            <Paper store={store} />
            <button type="button" className="btn is-fill" onClick={restart}>
              {t('別のテンプレートを使用…')}
            </button>
          </section>
        )}
        {picked.length > 0 && (
          <section>
            <h3>
              {one ? t(KIND_NAMES[kindOf(one)]) : t('{n}個を選択中', { n: picked.length })}
              <span>
                <button type="button" className="icon is-small" aria-label={t('最前面へ移動')} title={t('最前面へ移動')} onClick={() => store.set({ ...cover, items: [...cover.items.filter((n) => !store.chosen.includes(n.id)), ...picked] })}>
                  <Icon name="front" />
                </button>
                <button
                  type="button"
                  className="icon is-small"
                  aria-label={t('最背面へ移動')}
                  title={t('最背面へ移動')}
                  onClick={() => store.set({ ...cover, items: [...(ground ? [ground] : []), ...picked, ...cover.items.filter((n) => n !== ground && !store.chosen.includes(n.id))] })}
                >
                  <Icon name="behind" />
                </button>
                <button type="button" className="icon is-small" aria-label={t('複製')} title={`${t('複製')} ${keys('⌘D')}`} onClick={() => duplicate(store, view)}>
                  <Icon name="copy" />
                </button>
                <button type="button" className="icon is-small" aria-label={t('削除')} title={`${t('削除')} ⌫`} onClick={() => store.remove(store.chosen)}>
                  <Icon name="trash" />
                </button>
              </span>
            </h3>
            {one && kindOf(one) === 'text' && <Words key={one.id} n={one} store={store} view={view} fonts={fonts} fail={fail} used={used} />}
            {one && kindOf(one) === 'image' && (
              <button type="button" className="btn is-fill" title={t('はみ出した部分は切り取ります')} onClick={() => attr({ ...FULL, width: cover.width, height: cover.height }, '')}>
                {t('ページ全体に広げる')}
              </button>
            )}
            {one && kindOf(one) === 'motif' && <Pattern n={one} change={change} used={used} attr={attr} />}
            {picked.every((n) => ['rect', 'ellipse'].includes(kindOf(n))) && (
              <>
                <Colour name={t('塗り')} value={picked[0].attrs.fill ?? '#000000'} used={used} none set={(fill) => attr({ fill }, 'fill')} />
                <Stroke n={picked[0]} used={used} attr={attr} none />
                {one?.tag === 'rect' && frame && <Slide name={t('角丸')} value={Number(one.attrs.rx ?? 0)} least={0} most={Math.round(Math.min(frame.w, frame.h) / 2)} step={0.5} show={(v) => `${v}mm`} set={(v) => attr({ rx: v || undefined, ry: undefined }, 'rx')} />}
              </>
            )}
            {picked.every((n) => kindOf(n) === 'line') && (
              <>
                <Stroke n={picked[0]} used={used} attr={attr} />
                {picked[0].attrs['data-closed'] !== undefined && <Colour name={t('塗り')} value={picked[0].attrs.fill} used={used} none set={(fill) => attr({ fill }, 'fill')} />}
                <div className="ticks">
                  <Tick name={t('曲線にする')} on={picked[0].attrs['data-smooth'] !== undefined} set={(on) => change((n) => withLine(n, { 'data-smooth': on ? '' : undefined }), '')} />
                  <Tick name={t('パスを閉じる')} on={picked[0].attrs['data-closed'] !== undefined} set={(on) => change((n) => withLine(n, { 'data-closed': on ? '' : undefined, ...(!on && { fill: 'none' }) }), '')} />
                </div>
              </>
            )}
            {!one && picked.every((n) => kindOf(n) === 'text') && <Colour name={t('色')} value={picked[0].attrs.fill} used={used} set={(fill) => attr({ fill }, 'fill')} />}
            <Slide name={t('不透明度')} value={Math.round(100 * Number(picked[0].attrs.opacity ?? 1))} least={0} most={100} show={(v) => `${v}%`} set={(v) => attr({ opacity: v === 100 ? undefined : v / 100 }, 'opacity')} />
            {one && frame && (
              <div className="nums">
                <Num name="X" value={frame.x} unit="mm" step={0.5} set={(x) => place({ x })} />
                <Num name="Y" value={frame.y} unit="mm" step={0.5} set={(y) => place({ y })} />
                {kindOf(one) !== 'text' && kindOf(one) !== 'line' && (
                  <>
                    <Num name={t('幅')} short={t('幅|短く')} value={frame.w} unit="mm" step={0.5} least={0.1} set={(w) => place({ w })} />
                    <Num name={t('高さ')} short={t('高さ|短く')} value={frame.h} unit="mm" step={0.5} least={0.1} set={(h) => place({ h })} />
                  </>
                )}
                {kindOf(one) !== 'line' && <Num name={t('角度')} value={frame.angle} unit="°" step={1} least={-180} most={180} set={(angle) => place({ angle })} />}
              </div>
            )}
            <div className="sides" role="group" aria-label={one ? t('ページを基準に揃える') : t('選択項目どうしで揃える')}>
              {SIDES.map((x) => (
                <button key={x.id} type="button" className="icon" aria-label={t(x.name)} title={t(x.name)} onClick={() => align(x.id)}>
                  <Icon name={SIDE_ICONS[x.id]} />
                </button>
              ))}
            </div>
            {!one && (
              <button type="button" className="btn is-fill" onClick={() => group(store)}>
                {t('グループ化')}
                <span className="key">{keys('⌘G')}</span>
              </button>
            )}
            {one && kindOf(one) === 'group' && (
              <button type="button" className="btn is-fill" onClick={() => ungroup(store)}>
                {t('グループ解除')}
                <span className="key">{keys('⇧⌘G')}</span>
              </button>
            )}
          </section>
        )}
      </div>
      <Layers store={store} />
    </aside>
  )
}

function Tick({ name, on, set }: { name: string; on: boolean; set: (on: boolean) => void }) {
  return (
    <label className="tick-field">
      <input type="checkbox" checked={on} onChange={(e) => set(e.target.checked)} />
      {name}
    </label>
  )
}

type Attr = (attrs: Record<string, string | number | undefined>, key: string) => void
function Stroke({ n, used, attr, none }: { n: SvgNode; used: string[]; attr: Attr; none?: boolean }) {
  const on = (n.attrs.stroke ?? 'none') !== 'none'
  return (
    <>
      <Colour name={t('線|輪郭')} value={n.attrs.stroke} used={used} none={none} set={(stroke) => attr({ stroke: stroke === 'none' ? undefined : stroke, ...(stroke !== 'none' && !n.attrs['stroke-width'] && { 'stroke-width': 0.5 }) }, 'stroke')} />
      {on && (
        <>
          <Slide name={t('線の太さ')} value={Number(n.attrs['stroke-width'] ?? 0.5)} least={0.1} most={10} step={0.1} show={(v) => `${v}mm`} set={(v) => attr({ 'stroke-width': v }, 'stroke-width')} />
          <div className="ticks">
            <Tick name={t('破線')} on={!!n.attrs['stroke-dasharray']} set={(dash) => attr({ 'stroke-dasharray': dash ? '2 1.6' : undefined }, '')} />
          </div>
        </>
      )}
    </>
  )
}

function Pattern({ n, change, used, attr }: { n: SvgNode; change: (f: (n: SvgNode) => SvgNode, key: string) => void; used: string[]; attr: Attr }) {
  const m = motifOf(n)
  const kind = MOTIFS.find((x) => x.id === m.kind)!
  return (
    <>
      <Seg name={t('パターンの種類')} options={MOTIFS.map((x) => ({ id: x.id, name: t(x.name) }))} on={m.kind} choose={(k) => change((x) => withMotif(x, { kind: k }), '')} />
      <Slide name={t(kind.count)} value={Math.min(m.count, kind.range[1])} least={kind.range[0]} most={kind.range[1]} set={(count) => change((x) => withMotif(x, { count }), 'count')} />
      <Slide name={t('密度')} value={m.density} least={1} most={10} set={(density) => change((x) => withMotif(x, { density }), 'density')} />
      <Slide name={t('線の太さ')} value={Number(n.attrs['stroke-width'] ?? 0.3)} least={0.1} most={3} step={0.05} show={(v) => `${v}mm`} set={(v) => attr({ 'stroke-width': v }, 'stroke-width')} />
      <Colour name={t('色')} value={n.attrs.stroke} used={used} set={(c) => attr({ stroke: c, fill: c }, 'colour')} />
      <button type="button" className="btn is-fill" onClick={() => change((x) => withMotif(x, { seed: motifOf(x).seed + 1 }), '')}>
        <Icon name="dice" />
        {t('パターンを変える')}
      </button>
    </>
  )
}

function Words({ n, store, view, fonts, fail, used }: { n: SvgNode; store: CoverStore; view: RefObject<View | null>; fonts: Font[]; fail: (e: unknown) => void; used: string[] }) {
  const look = lookOf(n)
  const [draft, setDraft] = useState<string | null>(null)
  const area = useRef<HTMLTextAreaElement>(null)
  /** 打つたびに組み直す。あとから頼んだものだけを残す。 */
  const turn = useRef(0)
  const set = (change: Partial<TextLook>, key: string) => {
    const now = ++turn.current
    const base = store.item(n.id)
    if (!base) return
    void withLook(base, { ...pending.current, ...change }, store.backend.cover.shape).then((made) => {
      if (now !== turn.current) return
      pending.current = {}
      // 組んでいるあいだに動かした分は残す。
      const turned = change.vertical !== undefined && view.current?.measure(base)
      store.update([n.id], (x) => ({ ...made, attrs: { ...made.attrs, ...(x.attrs.transform !== undefined && { transform: x.attrs.transform }), ...(x.attrs.fill !== undefined && { fill: x.attrs.fill }) } }), `${key}:${n.id}`)
      // 縦横を変えると文字の伸びる向きが変わる。見た目の中心は動かさない。
      if (turned)
        requestAnimationFrame(() => {
          const now = store.item(n.id)
          const local = now && view.current?.measure(now)
          if (!local) return
          const [a, b] = [center(frameOf(base, turned)), center(frameOf(now, local))]
          store.update([n.id], (x) => moved(x, local, a.x - b.x, a.y - b.y), `${key}:${n.id}`)
        })
    }, fail)
    pending.current = { ...pending.current, ...change }
  }
  const pending = useRef<Partial<TextLook>>({})
  const font = fonts.find((f) => f.family === look.family)
  const nearest = (f: Font | undefined, w: number) => (f?.weights ?? []).reduce((a, b) => (Math.abs(b - w) < Math.abs(a - w) ? b : a), f?.weights[0] ?? w)
  const list = (japanese: boolean) => fonts.filter((f) => f.japanese === japanese)
  return (
    <>
      <textarea
        ref={area}
        className="words"
        aria-label={t('文字')}
        rows={Math.min(5, look.text.split('\n').length + 1)}
        value={draft ?? look.text}
        onChange={(e) => {
          setDraft(e.target.value)
          set({ text: e.target.value }, 'text')
        }}
        onBlur={() => (setDraft(null), store.pause())}
        onKeyDown={(e) => e.key === 'Escape' && !composing(e) && (e.stopPropagation(), e.currentTarget.blur())}
      />
      <label className="pick">
        <span>{t('フォント')}</span>
        <select
          aria-label={t('フォント')}
          value={look.family}
          onChange={(e) => {
            const f = fonts.find((x) => x.family === e.target.value)
            set({ family: e.target.value, weight: nearest(f, look.weight), italic: look.italic && !!f?.italic }, '')
          }}
        >
          {!font && <option value={look.family}>{TOUCH ? t('{name}（このデバイスにありません）', { name: look.family }) : t('{name}（この Mac にありません）', { name: look.family })}</option>}
          <optgroup label={t('和文')}>{list(true).map((f) => <option key={f.family} value={f.family}>{fontName(f)}</option>)}</optgroup>
          <optgroup label={t('欧文')}>{list(false).map((f) => <option key={f.family} value={f.family}>{fontName(f)}</option>)}</optgroup>
        </select>
      </label>
      {font && font.weights.length > 1 && (
        <label className="pick">
          <span>{t('太さ')}</span>
          <select aria-label={t('太さ')} value={nearest(font, look.weight)} onChange={(e) => set({ weight: Number(e.target.value) }, '')}>
            {font.weights.map((w) => (
              <option key={w} value={w}>
                {t(WEIGHTS[w] ?? String(w))}
              </option>
            ))}
          </select>
        </label>
      )}
      <div className="nums">
        <Num name={t('サイズ')} value={sizeOf(n) / PT} unit="pt" least={2} most={600} set={(v) => store.update([n.id], (x) => withSize(x, v * PT), `size:${n.id}`)} />
      </div>
      <div className="pair">
        <Seg name={t('文字の方向')} options={[{ id: 'h', name: t('横組み') }, { id: 'v', name: t('縦組み') }]} on={look.vertical ? 'v' : 'h'} choose={(v) => (v === 'v') !== look.vertical && set({ vertical: v === 'v' }, 'upright')} />
        <Seg
          name={t('行揃え')}
          options={look.vertical ? [{ id: 'start', name: t('上') }, { id: 'middle', name: t('中') }, { id: 'end', name: t('下') }] : [{ id: 'start', name: t('左') }, { id: 'middle', name: t('中|左右') }, { id: 'end', name: t('右') }]}
          on={look.align}
          choose={(align) => set({ align }, '')}
        />
      </div>
      <Slide name={t('字間')} value={look.tracking} least={-0.1} most={1} step={0.01} show={(v) => v.toFixed(2)} set={(tracking) => set({ tracking }, 'tracking')} />
      {look.text.includes('\n') && <Slide name={t('行間')} value={look.leading} least={0.8} most={3} step={0.05} show={(v) => v.toFixed(2)} set={(leading) => set({ leading }, 'leading')} />}
      <div className="ticks">
        {/[\u3000-\u30ff]/.test(look.text) && <Tick name={t('かなを詰める')} on={look.tight} set={(tight) => set({ tight }, '')} />}
        {font?.italic && <Tick name={t('斜体')} on={look.italic} set={(italic) => set({ italic }, '')} />}
      </div>
      <Colour name={t('色')} value={n.attrs.fill} used={used} set={(fill) => store.update([n.id], (x) => withAttrs(x, { fill }), `fill:${n.id}`)} />
    </>
  )
}

function Paper({ store }: { store: CoverStore }) {
  const cover = store.cover!
  const now = PAPERS.findIndex((p) => Math.abs(p.width - cover.width) < 0.5 && Math.abs(p.height - cover.height) < 0.5)
  /** 紙だけを変える。背景は新しい紙に合わせ、ほかのものは動かさない。 */
  const set = (width: number, height: number) => {
    const ground = groundOf(cover)
    store.set({ ...cover, width, height, items: cover.items.map((n) => (n === ground ? withAttrs(n, { x: 0, y: 0, width, height }) : n)) }, 'paper')
  }
  return (
    <>
      <label className="pick">
        <span>{t('サイズ')}</span>
        <select aria-label={t('用紙サイズ')} value={now} onChange={(e) => PAPERS[Number(e.target.value)] && set(PAPERS[Number(e.target.value)].width, PAPERS[Number(e.target.value)].height)}>
          {PAPERS.map((p, i) => (
            <option key={p.name} value={i}>
              {t(p.name)}
            </option>
          ))}
          <option value={-1}>{t('その他')}</option>
        </select>
      </label>
      <div className="nums">
        <Num name={t('幅')} short={t('幅|短く')} value={cover.width} unit="mm" least={20} most={1000} set={(w) => set(w, cover.height)} />
        <Num name={t('高さ')} short={t('高さ|短く')} value={cover.height} unit="mm" least={20} most={1000} set={(h) => set(cover.width, h)} />
      </div>
    </>
  )
}

/** 重なり。上にあるものから順に並べる。引いて入れ替える。 */
function Layers({ store }: { store: CoverStore }) {
  const cover = store.cover!
  const ground = groundOf(cover)
  const rows = cover.items.filter((n) => isDrawn(n) && n !== ground).reverse()
  const [drag, setDrag] = useState<string | null>(null)
  const [over, setOver] = useState<string | null>(null)
  if (!rows.length) return null
  return (
    <div className="layers">
      <h3>{t('レイヤー')}</h3>
      <div role="listbox" aria-label={t('レイヤー')} aria-multiselectable="true">
        {rows.map((n) => (
          <div
            key={n.id}
            role="option"
            aria-selected={store.chosen.includes(n.id)}
            className={`${store.chosen.includes(n.id) ? 'is-on' : ''}${over === n.id ? ' is-over' : ''}${n.attrs.display === 'none' ? ' is-off' : ''}`}
            draggable
            onClick={(e) => store.choose(e.shiftKey || e.metaKey ? (store.chosen.includes(n.id) ? store.chosen.filter((x) => x !== n.id) : [...store.chosen, n.id]) : [n.id])}
            onDragStart={(e) => {
              setDrag(n.id)
              e.dataTransfer.effectAllowed = 'move'
              e.dataTransfer.setData('text/plain', '')
            }}
            onDragOver={(e) => drag && (e.preventDefault(), setOver(n.id))}
            onDrop={(e) => {
              e.preventDefault()
              if (drag && drag !== n.id) store.order(drag, cover.items.findIndex((x) => x.id === n.id))
              setDrag(null)
              setOver(null)
            }}
            onDragEnd={() => (setDrag(null), setOver(null))}
          >
            <Icon name={KIND_ICONS[kindOf(n)]} />
            <span>{nameOf(n)}</span>
            <button
              type="button"
              className="icon is-small"
              aria-label={n.attrs.display === 'none' ? t('{name}を表示', { name: nameOf(n) }) : t('{name}を非表示', { name: nameOf(n) })}
              onClick={(e) => {
                e.stopPropagation()
                store.update([n.id], (x) => withAttrs(x, { display: x.attrs.display === 'none' ? undefined : 'none' }))
              }}
            >
              <Icon name={n.attrs.display === 'none' ? 'shut' : 'eye'} />
            </button>
          </div>
        ))}
      </div>
    </div>
  )
}

const renamed = (n: SvgNode): SvgNode => ({ ...n, id: `${n.id}-${Math.random().toString(36).slice(2, 7)}` })
export function duplicate(store: CoverStore, view: RefObject<View | null>) {
  const copies = store.picked.map((n) => {
    const local = view.current!.measure(n)
    return renamed(local ? moved(n, local, 4, 4) : n)
  })
  if (copies.length) store.add(copies)
}
export function group(store: CoverStore) {
  const { picked } = store
  if (picked.length < 2) return
  const cover = store.cover!
  const g = node('g', {}, picked)
  const last = cover.items.indexOf(picked.at(-1)!)
  store.set({ ...cover, items: cover.items.flatMap((n, i) => (i === last ? [g] : store.chosen.includes(n.id) ? [] : [n])) })
  store.choose([g.id])
}
/** まとまりの変形と色を、中のそれぞれに移してから解く。 */
export function ungroup(store: CoverStore) {
  const g = store.picked[0]
  if (!g || kindOf(g) !== 'group' || store.picked.length > 1) return
  const { transform, ...rest } = g.attrs
  const out = g.children.filter((c) => c.tag).map((c) => {
    const join = [transform, c.attrs.transform].filter(Boolean).join(' ')
    const n = renamed({ ...c, attrs: { ...rest, ...c.attrs } })
    // 四角や丸の寸法に変形を重ねると、あとで寸法を直せなくなる。包んで残す。
    if (!transform || kindOf(n) === 'text' || kindOf(n) === 'motif' || kindOf(n) === 'group' || kindOf(n) === 'other') return withAttrs(n, { transform: join || undefined })
    return node('g', { transform }, [n])
  })
  const cover = store.cover!
  store.set({ ...cover, items: cover.items.flatMap((n) => (n.id === g.id ? out : [n])) })
  store.choose(out.filter(isDrawn).map((n) => n.id))
}
