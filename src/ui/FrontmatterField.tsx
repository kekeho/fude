import { useState } from 'react'
import { editFrontmatter, splitKeywords, type AuthorEntry, type FrontmatterData } from '../qmd/frontmatter'
import { cmdKey } from '../platform/keys'
import { TOUCH } from '../platform/screen'
import { composing } from './hooks'
import { t } from '../i18n'

function reindexAuthors(list: AuthorEntry[]): AuthorEntry[] {
  let idx = 0
  return list.map((a) => (a.name.trim() || a.affiliation.trim() || a.email.trim() ? { ...a, sourceIndex: idx++ } : { ...a, sourceIndex: undefined }))
}

/** 文書設定（YAML）のうち、表題・著者・所属・連絡先・要旨・キーワードを入力欄で直す。未知の項目はそのまま残る。 */
export function FrontmatterField({ data, yaml, set, close, source }: { data: FrontmatterData; yaml: string; set: (nextYaml: string) => void; close: () => void; source: () => void }) {
  const [title, setTitle] = useState(() => data.title)
  const [abstract, setAbstract] = useState(() => data.abstract)
  const [authors, setAuthors] = useState<AuthorEntry[]>(() => data.authors)
  const [kwText, setKwText] = useState(() => data.keywords.join(', '))
  const update = (patch: Partial<FrontmatterData>) => set(editFrontmatter(yaml, patch))
  const setAuthor = (i: number, patch: Partial<AuthorEntry>) => {
    const next = authors.map((a, idx) => (idx === i ? { ...a, ...patch } : a))
    update({ authors: next })
    setAuthors(reindexAuthors(next))
  }
  const addAuthor = () => setAuthors([...authors, { name: '', affiliation: '', email: '' }])
  const removeAuthor = (i: number) => {
    const next = authors.filter((_, idx) => idx !== i)
    update({ authors: next })
    setAuthors(reindexAuthors(next))
  }
  const onKey = (e: React.KeyboardEvent) => {
    if (composing(e)) return
    if (e.key === 'Escape' || (e.key === 'Enter' && cmdKey(e))) {
      e.preventDefault()
      e.stopPropagation()
      close()
    }
  }
  return (
    <div className="frontmatter-form" onKeyDown={onKey}>
      <label className="fm-row">
        <span>{t('表題')}</span>
        <input
          type="text"
          value={title}
          placeholder={t('論文や文書の表題')}
          onChange={(e) => {
            setTitle(e.target.value)
            update({ title: e.target.value })
          }}
          autoFocus
        />
      </label>
      <div className="fm-section">
        <div className="fm-head">
          <span>{t('著者')}</span>
          <button type="button" className="btn is-small" onMouseDown={(e) => e.preventDefault()} onClick={addAuthor}>
            {t('著者を追加')}
          </button>
        </div>
        {authors.map((a, i) => (
          <div key={i} className="fm-author">
            <input type="text" aria-label={t('氏名')} placeholder={t('氏名')} value={a.name} onChange={(e) => setAuthor(i, { name: e.target.value })} />
            <input type="text" aria-label={t('所属')} placeholder={t('所属')} value={a.affiliation} onChange={(e) => setAuthor(i, { affiliation: e.target.value })} />
            <input type="text" aria-label={t('連絡先（メール）')} placeholder={t('連絡先（メール）')} value={a.email} onChange={(e) => setAuthor(i, { email: e.target.value })} />
            <button type="button" className="btn is-small" aria-label={t('削除')} onMouseDown={(e) => e.preventDefault()} onClick={() => removeAuthor(i)}>
              ×
            </button>
          </div>
        ))}
      </div>
      <label className="fm-row">
        <span>{t('要旨')}</span>
        <textarea
          rows={3}
          value={abstract}
          placeholder={t('要旨（Abstract）')}
          onChange={(e) => {
            setAbstract(e.target.value)
            update({ abstract: e.target.value })
          }}
        />
      </label>
      <label className="fm-row">
        <span>{t('キーワード')}</span>
        <input
          type="text"
          value={kwText}
          placeholder={t('カンマ区切り（例: 分散システム, 合意）')}
          onChange={(e) => {
            setKwText(e.target.value)
            update({ keywords: splitKeywords(e.target.value) })
          }}
        />
      </label>
      <div className="foot">
        <span>{t('文書設定')}</span>
        <button type="button" className="btn is-small" onMouseDown={(e) => e.preventDefault()} onClick={source}>
          {t('YAML を直接編集')}
        </button>
        <button type="button" className="btn is-small" onClick={close}>
          {TOUCH ? t('完了') : t('完了 ⌘↩')}
        </button>
      </div>
    </div>
  )
}
