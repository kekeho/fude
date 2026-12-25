/** 使える AI。手元のコマンドと、各社の API。どれを使うかは端末ごとの好みで、本には書かない。 */
import type { Backend } from './platform/backend'
import { TOUCH } from './platform/screen'
import { settings } from './settings'

export type Via = 'claude' | 'codex' | 'agy' | 'anthropic' | 'openai' | 'google'
export interface Ai {
  id: Via
  kind: 'command' | 'api'
  name: string
  /** API で、モデルを選んでいないときに使うもの。コマンドでは、そのコマンドの設定に従う。 */
  model?: string
  /** API キーを作るページ。 */
  site?: string
}
export const AIS: readonly Ai[] = [
  { id: 'claude', kind: 'command', name: 'Claude Code' },
  { id: 'codex', kind: 'command', name: 'Codex' },
  { id: 'agy', kind: 'command', name: 'Antigravity' },
  { id: 'anthropic', kind: 'api', name: 'Anthropic (Claude)', model: 'claude-opus-5-6', site: 'platform.claude.com' },
  { id: 'openai', kind: 'api', name: 'OpenAI (GPT)', model: 'gpt-6.3-astra', site: 'platform.openai.com' },
  { id: 'google', kind: 'api', name: 'Google (Gemini)', model: 'gemini-flash-latest', site: 'aistudio.google.com' },
]
/** iPhone と iPad では、コマンドは動かせない。 */
export const offered = AIS.filter((a) => !TOUCH || a.kind === 'api')

export const chosen = (): Ai | null => offered.find((a) => a.id === settings.get().ai.via) ?? null
/** 頼む先と、モデルの名前。空なら、コマンドの設定に任せる。 */
export const route = (): { via: string; model: string } => {
  const ai = chosen()
  return { via: ai?.id ?? '', model: (ai && settings.get().ai.models[ai.id]?.trim()) || ai?.model || '' }
}

/** 頼める状態か。選んでいないときと、API の鍵がないときだけ false。コマンドの有無は、頼んだときに分かる。 */
export async function ready(backend: Backend): Promise<boolean> {
  const ai = chosen()
  if (!ai) return backend.kind === 'web'
  return ai.kind === 'command' || (await backend.aiState()).keys.includes(ai.id)
}
