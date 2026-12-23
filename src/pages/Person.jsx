import { useEffect, useState } from 'react'
import { ArrowLeft, Mail, Send } from 'lucide-react'
import { supabase, callFn } from '../supabase.js'
import { useApp, TASK_FIELDS } from '../store.js'
import { ROLE_LABEL, isOverdue } from '../constants.js'
import { Avatar, Empty, RankTag } from '../components/ui.jsx'
import TaskCard from '../components/TaskCard.jsx'

const DAY = 864e5
const COLS = [
  { id: 'new', label: 'Новые', match: (t) => t.status === 'new' || t.status === 'postponed' },
  { id: 'in_progress', label: 'В обработке', match: (t) => t.status === 'in_progress' },
  { id: 'done', label: 'Завершены за 30 дней', match: (t) => t.status === 'done' },
  { id: 'not_done', label: 'Не завершены за 30 дней', match: (t) => t.status === 'not_done' },
]

// Страница сотрудника: кто он, сколько задач и чем занят прямо сейчас
export default function Person({ id }) {
  const { profiles, teams, members, version } = useApp()
  const p = profiles.find((x) => x.id === id)
  const [tasks, setTasks] = useState([])
  const [loading, setLoading] = useState(true)
  const [tgInfo, setTgInfo] = useState(null)
  useEffect(() => {
    setTgInfo(null)
    if (id) callFn('notify', { event: 'tg-info', userId: id }).then(setTgInfo).catch(() => setTgInfo({ linked: false }))
  }, [id])

  useEffect(() => {
    if (!id) return
    setLoading(true)
    ;(async () => {
      const { data: links } = await supabase.from('task_assignees').select('task_id').eq('user_id', id).limit(5000)
      const ids = [...new Set((links || []).map((l) => l.task_id))]
      const out = []
      for (let i = 0; i < ids.length; i += 200) {
        const { data } = await supabase.from('tasks').select(TASK_FIELDS).in('id', ids.slice(i, i + 200)).is('bin', null)
        out.push(...(data || []))
      }
      setTasks(out)
      setLoading(false)
    })()
  }, [id, version])

  if (!p) return <div className="page"><Empty title="Сотрудник не найден" /></div>

  const since = Date.now() - 30 * DAY
  const recent = (t) => !t.closed_at || new Date(t.closed_at).getTime() >= since
  const shown = tasks.filter(recent)
  const myTeams = teams.filter((tm) => members.some((m) => m.team_id === tm.id && m.user_id === id))
  const open = tasks.filter((t) => t.status === 'new' || t.status === 'postponed' || t.status === 'in_progress')
  const done30 = shown.filter((t) => t.status === 'done').length
  const overdue = open.filter(isOverdue).length

  return (
    <div className="page">
      <button className="btn ghost sm" style={{ marginBottom: 8 }} onClick={() => history.back()}><ArrowLeft size={15} /> Назад</button>
      <div className="person-hero">
        <Avatar id={id} xl />
        <div>
          <h1 style={{ margin: 0 }}>{p.full_name} <RankTag id={id} /></h1>
          <div className="row wrap small muted" style={{ gap: 8, marginTop: 4 }}>
            <span className="pill c-gray">{ROLE_LABEL[p.role]}</span>
            {myTeams.map((tm) => <span key={tm.id} className="pill c-blue">{tm.name}</span>)}
            {p.email && <span className="row" style={{ gap: 4 }}><Mail size={13} /> {p.email}</span>}
            {tgInfo && (tgInfo.username
              ? <a className="tg-pill" href={`https://t.me/${tgInfo.username}`} target="_blank" rel="noreferrer"><Send size={13} /> @{tgInfo.username}</a>
              : <span className="tg-pill"><Send size={13} /> {tgInfo.linked ? `Telegram подключён${tgInfo.name ? `: ${tgInfo.name}` : ''}` : 'Telegram не подключён'}</span>)}
          </div>
        </div>
      </div>
      <div className="person-kpis">
        <div className="kpi"><b>{open.filter((t) => t.status === 'in_progress').length}</b><span>в работе</span></div>
        <div className="kpi"><b>{open.filter((t) => t.status !== 'in_progress').length}</b><span>ждут</span></div>
        <div className={`kpi${overdue ? ' bad' : ''}`}><b>{overdue}</b><span>просрочено</span></div>
        <div className="kpi"><b>{done30}</b><span>завершено за 30 дней</span></div>
        <div className="kpi"><b>{tasks.length}</b><span>всего задач</span></div>
      </div>
      <div className="board person-board">
        {COLS.map((c) => {
          const list = shown.filter(c.match)
          return (
            <div key={c.id} className="col">
              <div className="col-head"><span className={`pill st-${c.id}`}><span className="dot" />{c.label}</span> <span className="count">{list.length}</span></div>
              {list.map((t) => <TaskCard key={t.id} task={t} hide={t.task_assignees.length < 2 ? ['assignee'] : []} />)}
              {!list.length && !loading && <div className="faint small" style={{ padding: '6px 4px' }}>Пусто</div>}
            </div>
          )
        })}
      </div>
    </div>
  )
}
