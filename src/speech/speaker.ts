import { settings } from '../settings'
import type { Phrase } from './reading'
import { getBookLang, t } from '../i18n'

export interface Voice {
  speak(text: string, rate: number, done: () => void, fail: (why: string) => void): void
  cancel(): void
}

/** 本の言語を話す声。 */
export const voicesHere = (): SpeechSynthesisVoice[] => (window.speechSynthesis?.getVoices() ?? []).filter((v) => v.lang.startsWith(getBookLang()))
const PLAIN = { ja: /kyoko|o-?ren|otoya/i, en: /samantha|daniel|karen|alex/i }

/** macOS の音声を、Web の読み上げ機能から使う。 */
export function systemVoice(volume = 1): Voice {
  let current: SpeechSynthesisUtterance | null = null
  const pick = () => {
    const all = voicesHere()
    const chosen = settings.get().voice
    return all.find((v) => v.voiceURI === chosen) ?? all.find((v) => /premium|enhanced|拡張|プレミアム/i.test(v.name + v.voiceURI)) ?? all.find((v) => PLAIN[getBookLang()].test(v.name)) ?? all[0] ?? null
  }
  return {
    speak(text, rate, done, fail) {
      const u = new SpeechSynthesisUtterance(text)
      current = u // 参照を残さないと、途中で回収されて終わりの知らせが来ないことがある。
      u.voice = pick()
      u.lang = u.voice?.lang ?? (getBookLang() === 'ja' ? 'ja-JP' : 'en-US')
      u.rate = rate
      u.volume = volume
      u.onend = () => current === u && done()
      u.onerror = (e) => current === u && e.error !== 'canceled' && e.error !== 'interrupted' && fail(e.error)
      speechSynthesis.speak(u)
    },
    cancel() {
      current = null
      speechSynthesis.cancel()
    },
  }
}

export interface Playing {
  index: number
  paused: boolean
}

/** 文を順に読む。いま読んでいる文を知らせる。 */
export class Speaker {
  phrases: Phrase[] = []
  playing: Playing | null = null
  rate = settings.get().rate
  error: string | null = null

  constructor(
    private voice: Voice,
    private onChange: () => void,
  ) {}

  start(phrases: Phrase[]) {
    this.phrases = phrases
    this.error = null
    if (phrases.length) this.go(0)
    else this.stop()
  }
  go(index: number) {
    this.voice.cancel()
    if (index < 0 || index >= this.phrases.length) return this.stop()
    this.playing = { index, paused: false }
    this.voice.speak(
      this.phrases[index].text,
      this.rate,
      () => this.go(index + 1),
      (why) => {
        this.stop()
        this.error = t('読み上げできません（{why}）', { why })
        this.onChange()
      },
    )
    this.onChange()
  }
  toggle() {
    if (!this.playing) return
    if (this.playing.paused) return this.go(this.playing.index)
    this.voice.cancel()
    this.playing = { ...this.playing, paused: true }
    this.onChange()
  }
  skip(by: -1 | 1) {
    if (this.playing) this.go(Math.max(0, this.playing.index + by))
  }
  setRate(rate: number) {
    this.rate = rate
    if (this.playing && !this.playing.paused) this.go(this.playing.index)
    else this.onChange()
  }
  stop() {
    this.voice.cancel()
    this.playing = null
    this.onChange()
  }
}
