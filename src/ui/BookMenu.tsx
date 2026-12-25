import { useEffect, useState } from 'react'
import type { Backend } from '../platform/backend'
import { useOutside } from './hooks'
import { Icon } from './icons'
import { TOUCH } from '../platform/screen'
import { t, keys } from '../i18n'

export interface BookActions {
  create: () => void
  /** 付属のマニュアル。 */
  manual: () => void
  pick: () => void
  /** git から取り込む。Mac では、手元の git で済ませてもらう。 */
  clone?: () => void
  /** 本の設定を開く。本を開いているときだけ。 */
  adjust?: () => void
  /** 言語版を加える。 */
  language?: () => void
  /** よそで書いた原稿を取り込む。 */
  intake?: () => void
  recent: (path: string) => void
}

export interface Recent {
  name: string
  path: string
}

/** 場所を、読みやすい形で。iCloud Drive と iPhone・iPad の中は、ファイルアプリと同じ名前で呼ぶ。 */
export function parent(path: string): string {
  const up = path.replace(/\/[^/]+$/, '')
  const [, cloud] = /\/com~apple~CloudDocs(\/.*)?$/.exec(up) ?? []
  if (/\/com~apple~CloudDocs(\/|$)/.test(up)) return `iCloud Drive${cloud ?? ''}`
  const own = /\/Containers\/Data\/Application\/[^/]+\/Documents(\/.*)?$/.exec(up)
  if (own) return `${t('このデバイス内')}/fude${own[1] ?? ''}`
  const local = /\/File Provider Storage(\/.*)?$/.exec(up)
  if (local) return `${t('このデバイス内')}${local[1] ?? ''}`
  return up.replace(/^\/Users\/[^/]+/, '~')
}

export function useRecents(backend: Backend, key: unknown): Recent[] {
  const [recents, setRecents] = useState<Recent[]>([])
  useEffect(() => void backend.recentProjects().then((r) => setRecents(r.slice(0, 5)), () => {}), [backend, key])
  return recents
}

/** いま開いている本と、ほかの本への入り口。 */
export function BookMenu({ backend, name, path, adjust, language, intake, create, manual, pick, recent, clone }: { backend: Backend; name: string; path: string } & BookActions) {
  const [open, setOpen] = useState(false)
  const box = useOutside<HTMLDivElement>(open, () => setOpen(false))
  const recents = useRecents(backend, open)
  const run = (f: () => void) => () => (setOpen(false), f())
  return (
    <div className="book" ref={box}>
      <button type="button" className={`name${open ? ' is-on' : ''}`} title={t('本のフォルダを開く ⌘O')} aria-label={t('本のフォルダを開く：{name}', { name })} aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen(!open)}>
        <Icon name="folder" />
        <span>{name}</span>
        <Icon name="updown" />
      </button>
      {open && (
        <div className="float pulldown" role="menu" aria-label={t('本のフォルダ')}>
          {adjust && (
            <button type="button" role="menuitem" onClick={run(adjust)}>
              <span className="tick">
                <Icon name="gear" />
              </span>
              {t('本の設定…')}
            </button>
          )}
          {intake && (
            <button type="button" role="menuitem" onClick={run(intake)}>
              <span className="tick">
                <Icon name="intake" />
              </span>
              {t('原稿を取り込む…')}
            </button>
          )}
          {language && (
            <button type="button" role="menuitem" onClick={run(language)}>
              <span className="tick">
                <Icon name="twin" />
              </span>
              {t('言語版を追加…')}
            </button>
          )}
          {(adjust || intake) && <hr />}
          {recents.length > 0 && <div className="caption">{t('最近開いた本')}</div>}
          {recents.map((r) => (
            <button key={r.path} type="button" role="menuitemradio" aria-checked={r.path === path} className="is-tall" onClick={run(() => r.path !== path && recent(r.path))}>
              <span className="tick">{r.path === path && <Icon name="check" />}</span>
              <span>
                {r.name}
                <small>{parent(r.path)}</small>
              </span>
            </button>
          ))}
          {recents.length > 0 && <hr />}
          <button type="button" role="menuitem" onClick={run(create)}>
            <span className="tick">
              <Icon name="plus" />
            </span>
            {t('新しい本を作成…')}
            <span className="key">{keys('⇧⌘N')}</span>
          </button>
          <button type="button" role="menuitem" onClick={run(pick)}>
            <span className="tick">
              <Icon name="folder" />
            </span>
            {t('本のフォルダを開く…')}
            <span className="key">{keys('⌘O')}</span>
          </button>
          {clone && (
            <button type="button" role="menuitem" onClick={run(clone)}>
              <span className="tick">
                <Icon name="branch" />
              </span>
              {t('Git からクローン…')}
            </button>
          )}
          <hr />
          <button type="button" role="menuitem" onClick={run(manual)}>
            <span className="tick">
              <Icon name="doc" />
            </span>
            {t('fude の使い方…')}
          </button>
        </div>
      )}
    </div>
  )
}

/** 本を開いていないとき。 */
export function Welcome({ backend, message, error, create, manual, pick, recent, clone }: { backend: Backend; message: string; error: string } & BookActions) {
  const recents = useRecents(backend, null)
  return (
    <main className="welcome" data-tauri-drag-region>
      <h1>fude</h1>
      <p>{message || (TOUCH ? t('新しい本を作成するか、Quarto ブックのフォルダ（_quarto.yml を含むもの）を開いてください。iCloud Drive に保存すると、同じ本を Mac でも編集できます') : t('新しい本を作成するか、Quarto ブックのフォルダ（_quarto.yml を含むもの）を開いてください'))}</p>
      <button type="button" className="btn is-main" onClick={create}>
        <Icon name="plus" />
        {t('新しい本を作成…')}
        <span className="key">{keys('⇧⌘N')}</span>
      </button>
      <button type="button" className="btn" onClick={pick}>
        <Icon name="folder" />
        {t('本のフォルダを開く…')}
        <span className="key">{keys('⌘O')}</span>
      </button>
      {clone && (
        <button type="button" className="btn" onClick={clone}>
          <Icon name="branch" />
          {t('Git からクローン…')}
        </button>
      )}
      <button type="button" className="btn" onClick={manual}>
        <Icon name="doc" />
        {t('fude の使い方…')}
      </button>
      {error && (
        <p className="alert" role="alert">
          {error}
        </p>
      )}
      {recents.length > 0 && (
        <div className="recents">
          <div className="caption">{t('最近開いた本')}</div>
          {recents.map((r) => (
            <button key={r.path} type="button" onClick={() => recent(r.path)}>
              <Icon name="folder" />
              <span>
                {r.name}
                <small>{parent(r.path)}</small>
              </span>
            </button>
          ))}
        </div>
      )}
    </main>
  )
}
