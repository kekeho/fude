import { Component, type ReactNode } from 'react'
import { t } from '../i18n'

/**
 * 表示の不具合を、その欄の中で受け止める。受け止めないと、画面全体が消えて、書けなくなる。
 * `whole` は原稿の画面。落ちたときは、まず書きかけの原稿を保存する。
 */
export class Guard extends Component<{ children: ReactNode; whole?: boolean; save?: () => Promise<unknown>; close?: () => void }, { why: string | null; saved: boolean | null }> {
  state = { why: null as string | null, saved: null as boolean | null }
  static getDerivedStateFromError(e: unknown) {
    return { why: e instanceof Error ? e.message : String(e) }
  }
  componentDidCatch() {
    void this.props.save?.().then(
      (ok) => this.setState({ saved: ok !== false }),
      () => this.setState({ saved: false }),
    )
  }
  render() {
    const { why, saved } = this.state
    if (why === null) return this.props.children
    const { whole, close } = this.props
    return (
      <div className={whole ? 'guard is-whole' : 'guard'} role="alert">
        <p>{whole ? t('画面の表示中に問題が発生しました。') : t('この欄を表示できませんでした。原稿はそのまま編集できます。')}</p>
        {whole && saved !== null && <p>{saved ? t('編集中の原稿は保存しました。') : t('編集中の原稿を保存できませんでした。')}</p>}
        <pre>{why}</pre>
        <div>
          <button type="button" className="btn is-main" onClick={() => (whole ? location.reload() : this.setState({ why: null }))}>
            {whole ? t('fude を再読み込み') : t('再表示')}
          </button>
          {close && (
            <button type="button" className="btn" onClick={() => (this.setState({ why: null }), close())}>
              {t('閉じる')}
            </button>
          )}
        </div>
      </div>
    )
  }
}
