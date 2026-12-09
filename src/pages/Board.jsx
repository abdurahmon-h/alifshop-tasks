import { useEffect, useMemo, useState } from 'react'
import { supabase } from '../supabase.js'
import { useApp, TASK_FIELDS } from '../store.js'
import { STATUSES, PRIORITY_ORDER } from '../constants.js'
import { changeStatus } from '../statusChange.js'
import TaskCard from '../components/TaskCard.jsx'
import ReasonDialog from '../components/ReasonDialog.jsx'

const DAYS_CLOSED = 30

export default function Board() {
  const { me, version, go } = useApp()
  const [tasks, setTasks] = useState([])
  const [label, setLabel] = useState('')
  const [search, setSearch] = useState('')
  const [pending, setPending] = useState(null) // задача, ждущая причину
  const [error, setError] = useState('')

  useEffect(() => {
    const since = new Date(Date.now() - DAYS_CLOSED * 864e5).toISOString()
    supabase
      .from('tasks')
      .select(TASK_FIELDS.replace('task_assignees(user_id)', 'task_assignees!inner(user_id)'))
      .eq('task_assignees.user_id', me.id)
      .eq('legacy', false)
      .or(`closed_at.is.null,closed_at.gte.${since}`)
      .order('created_at', { ascending: false })
      .limit(1000)
      .then(({ data, error }) => (error ? setError(error.message) : setTasks(data || [])))
  }, [me.id, version])

  const labels = useMemo(() => [...new Set(tasks.flatMap((t) => t.labels || []))].sort(), [tasks])
  const visible = tasks.filter(
    (t) =>
      (!label || (t.labels || []).includes(label)) &&
      (!search || `${t.title} ${t.partner || ''} ${t.id}`.toLowerCase().includes(search.toLowerCase()))
  )

  const drop = async (e, status) => {
    e.preventDefault()
    const task = tasks.find((t) => t.id === Number(e.dataTransfer.getData('text/plain')))
    if (!task || task.status === status) return
    if (status === 'not_done') return setPending(task)
    await move(task, status)
  }
  const move = async (task, status, reason, comment) => {
    setTasks((list) => list.map((t) => (t.id === task.id ? { ...t, status, reason: reason || null } : t)))
    try {
      await changeStatus(task, status, reason, comment)
      setError('')
    } catch (err) {
      setError(err.message)
    }
  }

  return (
    <div className="page">
      <div className="page-head">
        <h1>Моя доска</h1>
        <div className="row">
          <input placeholder="Поиск" value={search} onChange={(e) => setSearch(e.target.value)} />
          <select value={label} onChange={(e) => setLabel(e.target.value)}>
            <option value="">Все категории</option>
            {labels.map((l) => (
              <option key={l}>{l}</option>
            ))}
          </select>
          <button className="primary" onClick={() => go('new')}>+ Задача себе</button>
        </div>
      </div>
      {error && <div className="error">{error}</div>}
      <div className="kanban">
        {STATUSES.map((s) => {
          const list = visible
            .filter((t) => t.status === s.id || (s.id === 'new' && t.status === 'postponed'))
            .sort((a, b) => PRIORITY_ORDER[a.priority] - PRIORITY_ORDER[b.priority])
          return (
            <div key={s.id} className={`column col-${s.id}`} onDragOver={(e) => e.preventDefault()} onDrop={(e) => drop(e, s.id)}>
              <div className="column-head">
                {s.label} <span className="count">{list.length}</span>
              </div>
              {list.map((t) => (
                <TaskCard key={t.id} task={t} draggable />
              ))}
              {(s.id === 'done' || s.id === 'not_done') && <div className="muted small c">за последние {DAYS_CLOSED} дней</div>}
            </div>
          )
        })}
      </div>
      {pending && (
        <ReasonDialog
          onCancel={() => setPending(null)}
          onSave={(r, c) => {
            move(pending, 'not_done', r, c)
            setPending(null)
          }}
        />
      )}
    </div>
  )
}
