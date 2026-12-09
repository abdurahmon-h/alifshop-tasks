import { useEffect, useMemo, useState } from 'react'
import { supabase, notify } from '../supabase.js'
import { useApp, TASK_FIELDS } from '../store.js'
import { STATUS_LABEL, PRIORITY_ORDER } from '../constants.js'
import TaskCard from '../components/TaskCard.jsx'

// Доска команды: колонка на каждого человека, как в Notion.
// Перетаскивание карточки в другую колонку = передать задачу.
export default function TeamBoard() {
  const { me, version, teams, members, profiles, refresh } = useApp()
  const [teamId, setTeamId] = useState('')
  const [tasks, setTasks] = useState([])
  const [showClosed, setShowClosed] = useState(false)
  const [error, setError] = useState('')

  useEffect(() => {
    const since = new Date(Date.now() - 7 * 864e5).toISOString()
    let q = supabase.from('tasks').select(TASK_FIELDS).eq('in_queue', false).eq('legacy', false)
    q = showClosed ? q.or(`closed_at.is.null,closed_at.gte.${since}`) : q.in('status', ['new', 'in_progress'])
    q.order('created_at', { ascending: false })
      .limit(2000)
      .then(({ data, error }) => (error ? setError(error.message) : setTasks(data || [])))
  }, [version, showClosed])

  const people = useMemo(() => {
    const ids = teamId ? members.filter((m) => m.team_id === Number(teamId)).map((m) => m.user_id) : null
    return profiles.filter((p) => p.active && p.role !== 'requester' && (!ids || ids.includes(p.id)))
  }, [teamId, members, profiles])

  const drop = async (e, toUser) => {
    e.preventDefault()
    const [taskId, fromUser] = e.dataTransfer.getData('text/plain').split(':')
    if (!fromUser || fromUser === toUser) return
    const id = Number(taskId)
    const task = tasks.find((t) => t.id === id)
    if (task.task_assignees.some((a) => a.user_id === toUser)) return
    const del = await supabase.from('task_assignees').delete().eq('task_id', id).eq('user_id', fromUser)
    const ins = await supabase.from('task_assignees').insert({ task_id: id, user_id: toUser, assigned_by: me.id })
    if (del.error || ins.error) return setError((del.error || ins.error).message)
    notify('assigned', id, { userIds: [toUser] })
    refresh()
  }

  return (
    <div className="page">
      <div className="page-head">
        <h1>Доска команды</h1>
        <div className="row">
          <select value={teamId} onChange={(e) => setTeamId(e.target.value)}>
            <option value="">Все люди</option>
            {teams.map((t) => (
              <option key={t.id} value={t.id}>{t.name}</option>
            ))}
          </select>
          <label className="check">
            <input type="checkbox" checked={showClosed} onChange={(e) => setShowClosed(e.target.checked)} /> закрытые за 7 дней
          </label>
        </div>
      </div>
      {error && <div className="error">{error}</div>}
      <div className="kanban people">
        {people.map((p) => {
          const list = tasks
            .filter((t) => t.task_assignees.some((a) => a.user_id === p.id))
            .sort((a, b) => a.status.localeCompare(b.status) || PRIORITY_ORDER[a.priority] - PRIORITY_ORDER[b.priority])
          const inWork = list.filter((t) => t.status === 'in_progress').length
          return (
            <div key={p.id} className="column" onDragOver={(e) => e.preventDefault()} onDrop={(e) => drop(e, p.id)}>
              <div className="column-head">
                {p.full_name} <span className="count">{list.length}</span>
                <div className="small muted">в обработке: {inWork}</div>
              </div>
              {list.map((t) => (
                <div key={t.id} draggable onDragStart={(e) => e.dataTransfer.setData('text/plain', `${t.id}:${p.id}`)}>
                  <div className={`status-line st-${t.status}`}>{STATUS_LABEL[t.status]}</div>
                  <TaskCard task={t} showAssignees={t.task_assignees.length > 1} />
                </div>
              ))}
            </div>
          )
        })}
      </div>
    </div>
  )
}
