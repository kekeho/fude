import { useEffect, useMemo, useState } from 'react'
import { partTitle } from '../book'
import { dayOf, lengthOf, mark, paceOf, sheetsOf, totalOf, wroteOn, type Days, type Goal } from '../progress'
import { countsWords } from '../editions/edition'
import type { Project } from '../project'
import { getLang, t } from '../i18n'
import { remember } from '../settings'
import { useDesk } from './hooks'
import { chapterInfo } from './Sidebar'
import { Dialog } from './Sync'
import { progressOf } from './tree'

/** 元の本と言語版は、別々に数える。 */
const keyOf = ({ info, here }: Project) => (here.folder ? `${info.path}/${here.folder}` : info.path)
const store = (project: Project) => remember<Days>(`days:${keyOf(project)}`, {})
const goals = (project: Project) => remember<Goal>(`goal:${keyOf(project)}`, { size: 0, by: '' })
const DAYS = 14

/** 書いた量を、保存のたびに日ごとに記す。 */
export function useDays() {
  const { project, status } = useDesk()
  useEffect(() => {
    if (status.kind !== 'saved') return
    const s = store(project)
    s.set(mark(s.get(), totalOf(project)))
  }, [project, project.version, status.kind])
}

/** 本の進み具合。日ごとに書いた量と、章ごとの字数。 */
export function Progress({ close, go }: { close: () => void; go: (path: string) => void }) {
  const desk = useDesk()
  const { project } = desk
  const words = countsWords(project.here.lang)
  const count = (n: number) => (words ? t('{n}語', { n: n.toLocaleString(getLang()) }) : t('{n}字|字数', { n: n.toLocaleString(getLang()) }))
  const info = chapterInfo(desk)
  const rows = useMemo(() => project.book.map((path) => ({ path, size: lengthOf(project.chapter(path).doc, words), ...progressOf([info(path)]) })), [project.version])
  const most = Math.max(1, ...rows.map((r) => r.size))
  const total = rows.reduce((n, r) => n + r.size, 0)
  const days = store(project).get()
  const list = Array.from({ length: DAYS }, (_, i) => {
    const d = new Date()
    d.setDate(d.getDate() - (DAYS - 1 - i))
    return { d, n: wroteOn(days, dayOf(d)) }
  })
  const top = Math.max(1, ...list.map((x) => x.n))
  const all = progressOf(project.book.map(info))
  const number = project.numbers()
  const today = list.at(-1)!.n
  const [goal, setGoal] = useState(() => goals(project).get())
  const aim = (change: Partial<Goal>) => {
    const next = { ...goal, ...change }
    setGoal(next)
    goals(project).set(next)
  }
  const pace = paceOf(goal, total, today)
  const sheets = useMemo(() => (words ? 0 : project.book.reduce((n, path) => n + sheetsOf(project.chapter(path).doc), 0)), [project.version])
  return (
    <Dialog name={t('進捗')} wide close={close}>
      <div className="stats">
        <div>
          <b className="num">{count(total)}</b>
          <span>{words ? t('本文') : t('本文（原稿用紙 {n}枚）', { n: sheets.toLocaleString(getLang()) })}</span>
        </div>
        {all.total > 0 && (
          <div>
            <b className="num">{t('{n}/{total}節', { n: all.written, total: all.total })}</b>
            <span>{t('執筆済み')}</span>
          </div>
        )}
        <div>
          <b className="num">{count(today)}</b>
          <span>{t('今日書いた量')}</span>
        </div>
      </div>
      <div className="goal">
        <label>
          {t('目標')}
          <input type="number" inputMode="numeric" min={0} step={1000} placeholder="0" aria-label={words ? t('目標の語数') : t('目標の字数')} value={goal.size || ''} onChange={(e) => aim({ size: Math.max(0, Math.floor(Number(e.target.value)) || 0) })} />
          {words ? t('語|単位') : t('字|単位')}
        </label>
        <label>
          {t('締め切り')}
          <input type="date" value={goal.by} onChange={(e) => aim({ by: e.target.value })} />
        </label>
        {goal.size > 0 && (
          <p role="status">
            <span className="meter">
              <i style={{ width: `${Math.min(100, (100 * total) / goal.size)}%` }} />
            </span>
            <span className="num">
              {total >= goal.size ? t('目標に達しました') : t('あと{n}', { n: count(goal.size - total) })}
              {total < goal.size && pace && t('（残り{days}日、1日あたり{n}）', { days: pace.days, n: count(pace.perDay) })}
              {total < goal.size && goal.by && !pace && t('（締め切りを過ぎています）')}
            </span>
          </p>
        )}
      </div>
      <div className="days" role="img" aria-label={t('この{n}日間に書いた量', { n: DAYS })}>
        {list.map(({ d, n }) => (
          <span key={dayOf(d)} title={`${d.getMonth() + 1}/${d.getDate()} ${count(n)}`}>
            <i style={{ height: `calc((100% - 20px) * ${Math.max(0, n) / top})` }} />
            <small className="num">{d.getDate()}</small>
          </span>
        ))}
      </div>
      <p className="quiet">{t('書いた量は、このデバイスで増えた分です。書き直して減った日は 0 と表示します。')}</p>
      <div className="by-chapter">
        {project.parts
          .filter((p) => p.chapters.some((c) => project.book.includes(c)))
          .map((part) => (
            <section key={part.title + part.chapters[0]}>
              {part.title && <h3>{partTitle(part.title)}</h3>}
              {part.chapters.map((path) => {
                const r = rows.find((x) => x.path === path)
                return (
                  r && (
                    <button key={path} type="button" onClick={() => (close(), go(path))}>
                      <span className="num no">{number.get(path)}</span>
                      <span className="name">{project.title(path)}</span>
                      <span className="meter">
                        <i style={{ width: `${(100 * r.size) / most}%` }} />
                      </span>
                      <span className="num size">{count(r.size)}</span>
                      <span className="num part">{r.total ? `${r.written}/${r.total}` : ''}</span>
                    </button>
                  )
                )
              })}
            </section>
          ))}
      </div>
      <div className="end">
        <button type="button" className="btn is-main" onClick={close}>
          {t('閉じる')}
        </button>
      </div>
    </Dialog>
  )
}
