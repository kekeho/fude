import { useEffect, useState } from 'react'
import { chosen, offered, type Ai } from '../ai'
import type { AiState, Backend } from '../platform/backend'
import { settings, useSettings } from '../settings'
import { t } from '../i18n'

/** 設定の「AI」。校正と翻訳に使うものを選ぶ。API の鍵は、入れたらキーチェーンにしまい、画面には戻さない。 */
export function AiSettings({ backend }: { backend: Backend }) {
  const now = useSettings()
  const [state, setState] = useState<AiState | null>(null)
  const [key, setKey] = useState('')
  const [error, setError] = useState('')
  const [models, setModels] = useState<string[]>([])
  const [busy, setBusy] = useState(false)
  const ai = chosen()
  const load = () => backend.aiState().then(setState, () => {})
  useEffect(() => void load(), [backend])
  const saved = !!ai && !!state?.keys.includes(ai.id)
  useEffect(() => {
    setKey('')
    setError('')
    setModels([])
    if (ai?.kind !== 'api' || !saved) return
    let live = true
    void backend.aiModels(ai.id).then((list) => live && setModels(list), (e) => live && setError(e instanceof Error ? e.message : String(e)))
    return () => void (live = false)
  }, [backend, ai?.id, saved])

  const keep = async (value: string | null) => {
    setBusy(true)
    setError('')
    try {
      await backend.keepAiKey(ai!.id, value)
      setKey('')
      await load()
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    }
    setBusy(false)
  }
  const pick = (model: string) => settings.set({ ai: { ...now.ai, models: { ...now.ai.models, [ai!.id]: model } } })
  const option = (a: Ai) => (
    <option key={a.id} value={a.id}>
      {a.kind === 'command' && state && !state.commands.includes(a.id) ? t('{name}（未インストール）', { name: a.name }) : a.name}
    </option>
  )
  const commands = offered.filter((a) => a.kind === 'command')
  const model = ai ? (now.ai.models[ai.id] ?? '') : ''
  return (
    <>
      <h3>AI</h3>
      <div className="line">
        <span>{t('使用する AI')}</span>
        <select aria-label={t('使用する AI')} value={ai?.id ?? ''} onChange={(e) => settings.set({ ai: { ...now.ai, via: e.target.value } })}>
          <option value="">{t('使用しない')}</option>
          {commands.length > 0 && <optgroup label={t('この Mac のコマンド')}>{commands.map(option)}</optgroup>}
          <optgroup label="API">{offered.filter((a) => a.kind === 'api').map(option)}</optgroup>
        </select>
      </div>
      {ai?.kind === 'api' && (
        <div className="line">
          <span>{t('API キー')}</span>
          {saved ? (
            <>
              <span className="quiet">{t('キーチェーンに保存済み')}</span>
              <button type="button" className="btn" disabled={busy} onClick={() => void keep(null)}>
                {t('削除')}
              </button>
            </>
          ) : (
            <form
              className="key-field"
              onSubmit={(e) => {
                e.preventDefault()
                if (key.trim()) void keep(key)
              }}
            >
              <input type="password" autoComplete="off" autoCapitalize="none" spellCheck={false} aria-label={t('API キー')} placeholder={t('{site} で作成したキー', { site: ai.site! })} value={key} disabled={busy} onChange={(e) => setKey(e.target.value)} />
              <button type="submit" className="btn" disabled={busy || !key.trim()}>
                {t('保存')}
              </button>
            </form>
          )}
        </div>
      )}
      {ai && (ai.kind === 'command' || saved) && (
        <div className="line">
          <span>{t('モデル')}</span>
          <input type="text" list="ai-models" autoCapitalize="none" autoCorrect="off" spellCheck={false} aria-label={t('モデル')} placeholder={ai.model ?? t('コマンドの設定に従う')} value={model} onChange={(e) => pick(e.target.value)} />
          <datalist id="ai-models">
            {models.map((m) => (
              <option key={m} value={m} />
            ))}
          </datalist>
        </div>
      )}
      {error && (
        <p className="alert" role="alert">
          {error}
        </p>
      )}
      {ai && <p className="quiet">{ai.kind === 'api' ? t('校正や翻訳をするときだけ、選んだ範囲の原稿を {name} に送信します。料金は、API の利用量に応じて請求されます。', { name: ai.name }) : t('校正や翻訳をするときだけ、選んだ範囲の原稿を {name} に渡します。料金や利用枠は、{name} の契約に従います。', { name: ai.name })}</p>}
    </>
  )
}
