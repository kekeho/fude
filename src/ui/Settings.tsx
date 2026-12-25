import { composing } from './hooks'
import { useEffect, useRef, useState } from 'react'
import { FONTS, LIMITS, settings, THEMES, useSettings, type Settings as Values, type ThemeId } from '../settings'
import { systemVoice, voicesHere } from '../speech/speaker'
import type { Backend } from '../platform/backend'
import { AiSettings } from './AiSettings'
import { Icon } from './icons'
import { TOUCH } from '../platform/screen'
import { getLang, inBook, t } from '../i18n'

/** 設定。原稿を隠さずに重ねるので、選んだものがそのまま原稿で確かめられる。 */
export function Settings({ backend, close, speak }: { backend: Backend; close: () => void; speak: (lang: Values['lang']) => void }) {
  const now = useSettings()
  const box = useRef<HTMLDivElement>(null)
  const [voices, setVoices] = useState(voicesHere)
  useEffect(() => {
    const back = document.activeElement as HTMLElement | null
    box.current!.focus()
    const load = () => setVoices(voicesHere())
    // 声の一覧は、初めて聞いたあとで届く。
    window.speechSynthesis?.addEventListener?.('voiceschanged', load)
    return () => {
      window.speechSynthesis?.removeEventListener?.('voiceschanged', load)
      back?.focus()
    }
  }, [])

  const themes = (scheme: string | null, on: ThemeId, choose: (id: ThemeId) => void) => (
    <div className="themes" role="radiogroup" aria-label={scheme === 'dark' ? t('ダークモード') : scheme === 'light' ? t('ライトモード') : t('配色')}>
      {THEMES.filter((x) => !scheme || x.scheme === scheme).map((x) => (
        <button key={x.id} type="button" role="radio" aria-checked={on === x.id} className={`theme${on === x.id ? ' is-on' : ''}`} onClick={() => choose(x.id)}>
          <span className="sample" data-theme={x.id} aria-hidden="true">
            <span className="left">
              <i style={{ width: '70%' }} />
              <i className="now" />
              <i style={{ width: '80%' }} />
              <i style={{ width: '60%' }} />
            </span>
            <span className="right">
              <b>{t('先行関係')}</b>
              {t('推移的で')}
              <span className="noted">{t('ある')}</span>
              {t('．')}
              <span className="link">{t('［2］')}</span>
            </span>
          </span>
          <span className="name">{t(x.name)}</span>
        </button>
      ))}
    </div>
  )
  const step = (key: keyof typeof LIMITS, name: string, show: (n: number) => string) => {
    const [least, most, by] = LIMITS[key]
    const move = (d: number) => settings.set({ [key]: Math.round((now[key] + d * by) * 100) / 100 } as Partial<Values>)
    return (
      <span className="step" role="group" aria-label={name}>
        <button type="button" aria-label={t('{name}を小さく', { name })} disabled={now[key] - by < least - 1e-9} onClick={() => move(-1)}>
          −
        </button>
        <span className="num">{show(now[key])}</span>
        <button type="button" aria-label={t('{name}を大きく', { name })} disabled={now[key] + by > most + 1e-9} onClick={() => move(1)}>
          +
        </button>
      </span>
    )
  }
  const seg = <T,>(name: string, options: { value: T; name: string }[], on: T, choose: (v: T) => void) => (
    <span className="seg" role="radiogroup" aria-label={name}>
      {options.map((o) => (
        <button key={o.name} type="button" role="radio" aria-checked={o.value === on} className={o.value === on ? 'is-on' : ''} onClick={() => choose(o.value)}>
          {o.name}
        </button>
      ))}
    </span>
  )

  return (
    <div
      ref={box}
      className="dialog settings"
      role="dialog"
      aria-label={t('設定')}
      tabIndex={-1}
      onKeyDown={(e) => {
        if (e.key !== 'Escape' || composing(e)) return
        e.stopPropagation()
        close()
      }}
    >
      <header>
        <h2>{t('設定')}</h2>
        <button type="button" className="icon" aria-label={t('閉じる')} onClick={close}>
          <Icon name="x" />
        </button>
      </header>
      <div className="line">
        <span>{getLang() === 'ja' ? '言語' : 'Language'}</span>
        {seg(t('表示言語'), [{ value: 'auto', name: TOUCH ? t('システム設定に合わせる') : t('システム設定に合わせる') }, { value: 'ja', name: '日本語' }, { value: 'en', name: 'English' }], now.lang, speak)}
      </div>
      <div className="line">
        <span>{t('配色')}</span>
        {seg(t('配色の切り替え'), [{ value: true, name: TOUCH ? t('外観モードに連動') : t('外観モードに連動') }, { value: false, name: t('固定') }], now.follow, (follow) => settings.set({ follow, ...(!follow && { fixed: document.documentElement.dataset.theme as ThemeId }) }))}
      </div>
      {now.follow ? (
        <>
          <h3>{t('ライトモード')}</h3>
          {themes('light', now.light, (light) => settings.set({ light }))}
          <h3>{t('ダークモード')}</h3>
          {themes('dark', now.dark, (dark) => settings.set({ dark }))}
        </>
      ) : (
        <>
          <h3>{t('使用する配色')}</h3>
          {themes(null, now.fixed, (fixed) => settings.set({ fixed }))}
        </>
      )}
      <h3>{t('文字')}</h3>
      <div className="line">
        <span>{t('フォント')}</span>
        {seg(t('フォント'), FONTS.map((f) => ({ value: f.id, name: t(f.name) })), now.font, (font) => settings.set({ font }))}
      </div>
      <div className="line">
        <span>{t('サイズ')}</span>
        {step('size', t('サイズ'), String)}
        <span className="quiet">{t('1行')}</span>
        {step('chars', t('1行の文字数'), (n) => t('{n}字', { n }))}
        <span className="quiet">{t('行間')}</span>
        {step('leading', t('行間'), (n) => n.toFixed(2))}
      </div>
      <h3>{t('入力')}</h3>
      <label className="line">
        <span>{t('句読点')}</span>
        <input type="checkbox" checked={now.punctuation} onChange={(e) => settings.set({ punctuation: e.target.checked })} />
        <span className="quiet">{t('入力した句読点を、本の表記ルール（prh.yml）に合わせる')}</span>
      </label>
      <h3>{t('読み上げ')}</h3>
      <div className="line">
        <span>{t('声と速度')}</span>
        <select aria-label={t('声')} value={now.voice} onChange={(e) => settings.set({ voice: e.target.value })}>
          <option value="">{t('自動')}</option>
          {voices.map((v) => (
            <option key={v.voiceURI} value={v.voiceURI}>
              {v.name}
            </option>
          ))}
        </select>
        {step('rate', t('速度'), (n) => t('{n}倍', { n }))}
        <button type="button" className="btn" onClick={() => (window.__fudeVoice ?? systemVoice()).speak(inBook('先行関係は，情報が伝わりうる向きだけを表す．'), now.rate, () => {}, () => {})}>
          <Icon name="speaker" />
          {t('試聴')}
        </button>
      </div>
      <AiSettings backend={backend} />
      <h3>{t('履歴')}</h3>
      <label className="line">
        <span>{t('自動記録')}</span>
        <input type="checkbox" checked={now.snapshots} onChange={(e) => settings.set({ snapshots: e.target.checked })} />
        <span className="quiet">{t('編集中の原稿のスナップショットを10分ごとに保存')}</span>
      </label>
      {backend.updates && (
        <>
          <h3>{t('アップデート')}</h3>
          <label className="line">
            <span>{t('自動アップデート')}</span>
            <input type="checkbox" checked={now.updates} onChange={(e) => settings.set({ updates: e.target.checked })} />
            <span className="quiet">{t('新しいバージョンを自動でダウンロードする')}</span>
          </label>
        </>
      )}
    </div>
  )
}
