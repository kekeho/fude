import { SYMBOLS } from '../../figure/symbols'
import { COLORS, FILLS, hasMessages, INK, lamport, patch, vector, type Event, type Figure, type Head, type Item, type Link, type Mark, type Process, type Shaped, type Side, type Words } from '../../figure/model'
import { rectOf } from '../../figure/draw'
import type { FigureStore } from '../../figure/store'
import { t, keys } from '../../i18n'
import { Seg, Slide } from '../cover/parts'
import { useOutside } from '../hooks'
import { Icon, type IconName } from '../icons'
import { Symbols } from './Symbols'
import { useState } from 'react'

const KINDS: Record<Item['kind'], string> = { process: '時間軸', event: '出来事', interval: '期間', box: '図形', link: '矢印', text: 'テキスト' }

/** 選んだものの細かい設定。何も選んでいなければ、図全体の操作を出す。 */
export function Props({ store, edit }: { store: FigureStore; edit: () => void }) {
  const { picked, figure } = store
  const all = <T extends Item>(kind: T['kind']): T[] => picked.filter((i): i is T => i.kind === kind)
  const same = <V,>(list: V[]): V | undefined => (list.every((v) => v === list[0]) ? list[0] : undefined)
  const only = picked.length === 1 ? picked[0] : undefined
  const each = (kind: Item['kind'], change: Partial<Item>) => store.each((i) => i.kind === kind, change)

  if (!picked.length) return <Whole store={store} />
  const events = all<Event>('event')
  const links = all<Link>('link')
  const boxes = all<Shaped>('box')
  const lines = all<Process>('process')
  const texts = all<Words>('text')
  const sided = picked.filter((i) => i.kind === 'event' || i.kind === 'interval') as { side: Side }[]
  const kind = same(picked.map((i) => i.kind))
  const filled = boxes.length > 0 && boxes.length === picked.length

  return (
    <div className="props">
      <section>
        <h3>{only ? t(KINDS[only.kind]) : kind ? t('{name} {n}個', { name: t(KINDS[kind]), n: picked.length }) : t('{n}個を選択中', { n: picked.length })}</h3>
        {only && (
          <label className="labelled">
            <span>{t('ラベル|図')}</span>
            <textarea className="words" rows={Math.min(4, only.label.split('\n').length)} spellCheck={false} value={only.label} placeholder={t('例: 名前、$x^2$')} onChange={(e) => store.patch(only.id, { label: e.target.value }, `label:${only.id}`)} />
          </label>
        )}
        {boxes.length === picked.length && (
          <ShapeButton shape={same(boxes.map((b) => b.shape))} set={(shape) => each('box', { shape })} />
        )}
        {events.length === picked.length && (
          <Seg<Mark | ''>
            name={t('印')}
            options={[
              { id: 'dot', name: '●' },
              { id: 'ring', name: '○' },
              { id: 'cross', name: '×' },
              { id: 'none', name: t('なし') },
            ]}
            on={same(events.map((e) => e.mark)) ?? ''}
            choose={(mark) => mark && each('event', { mark })}
          />
        )}
        {sided.length === picked.length && (
          <Seg<Side | ''>
            name={t('ラベルの位置')}
            options={[
              { id: 'up', name: t('ラベルを上に') },
              { id: 'down', name: t('下に') },
            ]}
            on={same(sided.map((e) => e.side)) ?? ''}
            choose={(side) => side && store.each((i) => i.kind === 'event' || i.kind === 'interval', { side })}
          />
        )}
        {links.length === picked.length && (
          <>
            <Seg<Head | ''>
              name={t('矢じり')}
              options={[
                { id: 'end', name: '→' },
                { id: 'both', name: '↔' },
                { id: 'none', name: '—' },
              ]}
              on={same(links.map((l) => l.head)) ?? ''}
              choose={(head) => head && each('link', { head })}
            />
            <Tick name={t('点線')} on={links.every((l) => l.dash)} set={(dash) => each('link', { dash: dash || undefined })} />
            <Tick name={t('途中で途切れた矢印')} on={links.every((l) => l.lost)} set={(lost) => each('link', { lost: lost || undefined, bend: undefined })} />
            {only?.kind === 'link' && !only.lost && <Slide name={t('曲がり')} value={only.bend ?? 0} least={-120} most={120} step={4} set={(bend) => store.patch(only.id, { bend: bend || undefined } as Partial<Link>, `bend:${only.id}`)} />}
            {only?.kind === 'link' && (
              <button type="button" className="btn is-small is-fill" onClick={() => store.patch(only.id, { from: only.to, to: only.from, bend: only.bend ? -only.bend : undefined } as Partial<Link>)}>
                <Icon name="swap" />
                {t('向きを逆にする')}
              </button>
            )}
          </>
        )}
        {lines.length === picked.length && <Tick name={t('右端の矢印')} on={lines.every((l) => l.arrow)} set={(arrow) => each('process', { arrow })} />}
        {boxes.length === picked.length && boxes.some((b) => b.shape !== 'area' && b.shape !== 'none') && <Tick name={t('点線')} on={boxes.every((b) => b.dash)} set={(dash) => each('box', { dash: dash || undefined })} />}
        {texts.length === picked.length && (
          <>
            <Seg<'start' | 'middle' | 'end' | ''>
              name={t('揃え')}
              options={[
                { id: 'start', name: t('左|揃え') },
                { id: 'middle', name: t('中央|揃え') },
                { id: 'end', name: t('右|揃え') },
              ]}
              on={same(texts.map((x) => x.align ?? 'start')) ?? ''}
              choose={(align) => align && each('text', { align })}
            />
            <Slide name={t('サイズ')} value={same(texts.map((x) => x.size ?? 16)) ?? 16} least={11} most={24} set={(size) => store.each((i) => i.kind === 'text', { size }, 'size')} />
          </>
        )}
      </section>
      <section>
        <Swatches name={t('色')} colors={COLORS} on={same(picked.map((i) => i.color ?? (i.kind === 'interval' ? COLORS[1] : INK)))} set={(color) => store.each(() => true, { color })} />
        {filled && <Swatches name={t('塗り')} colors={FILLS} on={same(boxes.map((b) => b.fill ?? '')) || undefined} none={() => each('box', { fill: undefined })} set={(fill) => each('box', { fill })} />}
      </section>
      {picked.length > 1 && <Align store={store} />}
      <section className="acts">
        {only && (
          <button type="button" className="btn is-small is-fill" onClick={edit}>
            <Icon name="pencil" />
            {t('ラベルを編集')}
          </button>
        )}
        <button type="button" className="btn is-small is-fill" title={keys('⌘D')} onClick={() => store.duplicate()}>
          <Icon name="copy" />
          {t('複製')}
        </button>
        {picked.some((i) => i.kind === 'box') && figure.items.length > 1 && (
          <>
            <button type="button" className="btn is-small is-fill" onClick={() => store.raise(true)}>
              <Icon name="front" />
              {t('最前面へ移動')}
            </button>
            <button type="button" className="btn is-small is-fill" onClick={() => store.raise(false)}>
              <Icon name="behind" />
              {t('最背面へ移動')}
            </button>
          </>
        )}
        <button type="button" className="btn is-small is-fill" title="⌫" onClick={() => store.drop()}>
          <Icon name="trash" />
          {t('削除')}
        </button>
      </section>
    </div>
  )
}

/** 置いたものの形を、引き出しから選び直す。 */
function ShapeButton({ shape, set }: { shape?: string; set: (shape: string) => void }) {
  const [open, setOpen] = useState(false)
  const box = useOutside<HTMLDivElement>(open, () => setOpen(false))
  const name = SYMBOLS.flatMap((g) => g.items).find((i) => i.id === shape)?.name
  return (
    <div className="shape-button" ref={box}>
      <button type="button" className="btn is-small is-fill" aria-haspopup="dialog" aria-expanded={open} onClick={() => setOpen(!open)}>
        <Icon name="shapes" />
        {name ? t('形: {name}', { name: t(name) }) : t('形を変更')}
      </button>
      <label className="tick-field">
        <input type="checkbox" checked={shape === 'none'} onChange={(e) => set(e.target.checked ? 'none' : 'rect')} />
        {t('線なし')}
      </label>
      {open && <Symbols shapes on={shape} choose={(id) => (setOpen(false), set(id))} />}
    </div>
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

function Swatches({ name, colors, on, set, none }: { name: string; colors: readonly string[]; on: string | undefined; set: (c: string) => void; none?: () => void }) {
  return (
    <div className="swatches" role="radiogroup" aria-label={name}>
      <span>{name}</span>
      {none && <button type="button" role="radio" aria-checked={!on} aria-label={t('なし')} title={t('なし')} className={`ink is-none${on ? '' : ' is-on'}`} onClick={none} />}
      {colors.map((c) => (
        <button key={c} type="button" role="radio" aria-checked={on === c} aria-label={c} className={`ink${on === c ? ' is-on' : ''}`} style={{ background: c }} onClick={() => set(c)} />
      ))}
    </div>
  )
}

/** 揃える、等しい間隔に並べる。 */
function Align({ store }: { store: FigureStore }) {
  const { figure, picked } = store
  const loose = picked.filter((i): i is Process | Shaped | Words => i.kind === 'process' || i.kind === 'box' || i.kind === 'text')
  if (loose.length < 2) return null
  const rect = (i: Item) => rectOf(figure, i, store.macros, i.kind === 'text')
  const boxes = loose.map((i) => ({ i, r: rect(i) }))
  const [left, top] = [Math.min(...boxes.map((b) => b.r.x)), Math.min(...boxes.map((b) => b.r.y))]
  const [right, bottom] = [Math.max(...boxes.map((b) => b.r.x + b.r.w)), Math.max(...boxes.map((b) => b.r.y + b.r.h))]
  const shift = (f: (r: { x: number; y: number; w: number; h: number }, n: number) => { dx?: number; dy?: number }) => {
    let next: Figure = figure
    boxes.forEach(({ i, r }, n) => {
      const { dx = 0, dy = 0 } = f(r, n)
      const now = next.items.find((x) => x.id === i.id) as Process | Shaped | Words
      const delta = Math.round(dx)
      // 線を動かすときは、乗っているものも一緒に。
      if (i.kind === 'process' && delta) next = { ...next, items: next.items.map((x) => ((x.kind === 'event' || x.kind === 'interval') && x.on === i.id ? { ...x, x: x.x + delta } : x)) }
      next = patch(next, i.id, { x: now.x + delta, y: now.y + Math.round(dy) } as Partial<Item>)
    })
    store.set(next)
  }
  const spread = (axis: 'x' | 'y') => {
    const size = axis === 'x' ? 'w' : 'h'
    const order = [...boxes].sort((a, b) => a.r[axis] - b.r[axis])
    const room = (axis === 'x' ? right - left : bottom - top) - order.reduce((n, b) => n + b.r[size], 0)
    const gap = room / (order.length - 1)
    let at = axis === 'x' ? left : top
    const want = new Map<Item, number>()
    for (const b of order) {
      want.set(b.i, at - b.r[axis])
      at += b.r[size] + gap
    }
    shift((_, n) => (axis === 'x' ? { dx: want.get(boxes[n].i) } : { dy: want.get(boxes[n].i) }))
  }
  const button = (icon: IconName, name: string, run: () => void) => (
    <button type="button" className="icon is-small" aria-label={name} title={name} onClick={run}>
      <Icon name={icon} />
    </button>
  )
  return (
    <section>
      <h3>{t('配置')}</h3>
      <div className="sides">
        {button('left', t('左揃え'), () => shift((r) => ({ dx: left - r.x })))}
        {button('center', t('左右中央揃え'), () => shift((r) => ({ dx: (left + right) / 2 - (r.x + r.w / 2) })))}
        {button('toright', t('右揃え'), () => shift((r) => ({ dx: right - (r.x + r.w) })))}
        {button('top', t('上揃え'), () => shift((r) => ({ dy: top - r.y })))}
        {button('middle', t('上下中央揃え'), () => shift((r) => ({ dy: (top + bottom) / 2 - (r.y + r.h / 2) })))}
        {button('bottom', t('下揃え'), () => shift((r) => ({ dy: bottom - (r.y + r.h) })))}
      </div>
      {loose.length > 2 && (
        <div className="acts">
          <button type="button" className="btn is-small is-fill" onClick={() => spread('x')}>
            {t('左右に等間隔')}
          </button>
          <button type="button" className="btn is-small is-fill" onClick={() => spread('y')}>
            {t('上下に等間隔')}
          </button>
        </div>
      )}
    </section>
  )
}

/** 何も選んでいないとき。時空図なら、論理クロックの値を付けられる。 */
function Whole({ store }: { store: FigureStore }) {
  const { figure } = store
  const number = (make: (f: Figure) => Figure | null) => () => {
    const next = make(figure)
    if (next) store.set(next)
    else store.fail(t('矢印の向きが循環しているため、値を決められません。'))
  }
  return (
    <div className="props">
      <section>
        <h3>{t('図')}</h3>
        <p className="quiet">{t('左のツールで追加し、選択すると、ここで設定を変更できます。ラベルには $x^2$ のような数式も使えます。')}</p>
      </section>
      {hasMessages(figure) && (
        <section>
          <h3>{t('論理クロックの値')}</h3>
          <div className="acts">
            <button type="button" className="btn is-small is-fill" title={t('時間軸の順序と矢印から計算して、出来事のラベルに入れます')} onClick={number(lamport)}>
              {t('Lamportクロック')}
            </button>
            <button type="button" className="btn is-small is-fill" title={t('時間軸の順序と矢印から計算して、出来事のラベルに入れます')} onClick={number(vector)}>
              {t('ベクタークロック')}
            </button>
            <button type="button" className="btn is-small is-fill" onClick={() => store.set({ ...figure, items: figure.items.map((i) => (i.kind === 'event' ? { ...i, label: '' } : i)) })}>
              {t('ラベルを消去')}
            </button>
          </div>
        </section>
      )}
    </div>
  )
}
