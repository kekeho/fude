import { useEffect, useRef } from 'react'
import type { Desk } from '../desk'
import type { Backend } from '../platform/backend'
import { t } from '../i18n'
import { useSettings } from '../settings'

const FIRST = 10_000
const EVERY = 6 * 60 * 60 * 1000

/** 新しい版を、起動して少したってからと、6時間ごとに調べる。同じ版は一度だけ知らせる。返す関数は、メニューから調べるときに使う。 */
export function useUpdates(backend: Backend, desk: Desk | null, restart: () => void) {
  const { updates: on } = useSettings()
  const told = useRef('')
  const ref = useRef({ desk, restart })
  ref.current = { desk, restart }
  const tell = (version: string) => {
    told.current = version
    ref.current.desk?.say(t('fude {version} に更新する準備ができました', { version }), { name: t('再起動して更新'), run: () => ref.current.restart() }, 60_000)
  }
  const ready = !!desk
  useEffect(() => {
    if (!on || !ready || !backend.updates) return
    // つながらないときは黙って次を待つ。執筆には関わらない。
    const look = () => void backend.updates!.fetch().then((v) => v && v !== told.current && tell(v), () => {})
    const [soon, often] = [setTimeout(look, FIRST), setInterval(look, EVERY)]
    return () => (clearTimeout(soon), clearInterval(often))
  }, [backend, on, ready])
  return () => {
    if (!backend.updates) return
    desk?.say(t('アップデートを確認中…'), undefined, 60_000)
    void backend.updates.fetch().then(
      (v) => (v ? tell(v) : ref.current.desk?.say(t('最新のバージョンです'))),
      (e) => ref.current.desk?.say(t('アップデートできませんでした: {why}', { why: String(e) }), undefined, 12_000),
    )
  }
}
