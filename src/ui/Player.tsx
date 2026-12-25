import { useEffect, useMemo, useState } from 'react'
import type { Desk } from '../desk'
import { unitAt } from '../project'
import { settings, useSettings } from '../settings'
import { phrases } from '../speech/reading'
import { Speaker, systemVoice } from '../speech/speaker'
import { tall } from '../platform/screen'
import { t } from '../i18n'

/** 原稿を声に出して読む。いま読んでいる文を光らせ、見える所へ送る。 */
export function useSpeaker(desk: Desk) {
  const [, redraw] = useState(0)
  const { rate } = useSettings()
  const speaker = useMemo(() => new Speaker(window.__fudeVoice ?? systemVoice(), () => redraw((n) => n + 1)), [])
  useEffect(() => () => speaker.stop(), [speaker, desk.path])
  useEffect(() => void (speaker.rate !== rate && speaker.setRate(rate)), [speaker, rate])

  const read = async () => {
    const { state } = desk
    const { from, to, empty } = state.selection
    let dictionary = {}
    try {
      dictionary = JSON.parse((await desk.project.backend.readText('.fude/reading.json')) ?? '{}') as Record<string, string>
    } catch {
      desk.say(t('.fude/reading.json を読み込めないため、読み方辞書を使わずに読み上げます'))
    }
    speaker.start(phrases(state.doc, empty ? (unitAt(state.doc, from)?.pos ?? 0) : from, empty ? undefined : to, dictionary))
  }

  const phrase = speaker.playing && speaker.phrases[speaker.playing.index]
  useEffect(() => {
    CSS.highlights?.delete('reading')
    if (!phrase || phrase.to > desk.state.doc.content.size) return
    const block = desk.view.nodeDOM(phrase.from)
    const atom = desk.state.doc.nodeAt(phrase.from)
    if (block instanceof HTMLElement && atom?.isBlock) {
      block.classList.add('reading-now')
      block.scrollIntoView({ block: 'nearest', behavior: 'smooth' })
      return () => block.classList.remove('reading-now')
    }
    const a = desk.view.domAtPos(phrase.from)
    const b = desk.view.domAtPos(phrase.to)
    const r = document.createRange()
    r.setStart(a.node, a.offset)
    r.setEnd(b.node, b.offset)
    CSS.highlights?.set('reading', new Highlight(r))
    const box = r.getBoundingClientRect()
    if (box.top < 90 || box.bottom > tall() - 110) (a.node instanceof HTMLElement ? a.node : a.node.parentElement)?.scrollIntoView({ block: 'center', behavior: 'smooth' })
    return () => void CSS.highlights?.delete('reading')
  }, [phrase, desk])

  return { speaker, read, phrase }
}

export function Player({ speaker, text }: { speaker: Speaker; text: string }) {
  if (!speaker.playing) return null
  return (
    <div className="float player" role="group" aria-label={t('読み上げ')}>
      <button type="button" className="btn" onClick={() => speaker.skip(-1)}>
        {t('前の文')}
      </button>
      <button type="button" className="btn is-fill" onClick={() => speaker.toggle()}>
        {speaker.playing.paused ? t('再開') : t('一時停止')}
      </button>
      <button type="button" className="btn" onClick={() => speaker.skip(1)}>
        {t('次の文')}
      </button>
      <select aria-label={t('速度')} value={speaker.rate} onChange={(e) => settings.set({ rate: Number(e.target.value) })}>
        {[...new Set([0.8, 1, 1.2, 1.5, 1.8, speaker.rate])].sort((a, b) => a - b).map((r) => (
          <option key={r} value={r}>
            {t('{n}倍', { n: r })}
          </option>
        ))}
      </select>
      <span className="now">{text}</span>
      <button type="button" className="btn" title="Esc" onClick={() => speaker.stop()}>
        {t('停止')}
      </button>
    </div>
  )
}
