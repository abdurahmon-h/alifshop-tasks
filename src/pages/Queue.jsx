import { useEffect, useState } from 'react'
import { supabase, notify } from '../supabase.js'
import { useApp, TASK_FIELDS } from '../store.js'
import { PRIORITIES, PRIORITY_LABEL, fmtDateTime, fmtDate } from '../constants.js'
import AssigneePicker from '../components/AssigneePicker.jsx'
import NewRequest from './NewRequest.jsx'

export default function Queue() {
  const { me, version, types, nameOf, openTask, refresh } = useApp()
  const [tasks, setTasks] = useState([])
  const [picks, setPicks] = useState({}) // taskId → [userIds]
  const [typeFilter, setTypeFilter] = useState('')
  const [search, setSearch] = useState('')
  const [showPostponed, setShowPostponed] = useState(false)
  const [error, setError] = useState('')
  const [creating, setCreating] = useState(false)
  const isManager = me.role === 'manager'

  useEffect(() => {
    supabase
      .from('tasks')
      .select(TASK_FIELDS)
      .eq('in_queue', true)
      .in('status', ['new', 'postponed'])
      .order('created_at', { ascending: true })
      .limit(2000)
      .then(({ data, error }) => (error ? setError(error.message) : setTasks(data || [])))
  }, [version])

  const update = async (id, patch) => {
    setTasks((l) => l.map((t) => (t.id === id ? { ...t, ...patch } : t)))
    const { error } = await supabase.from('tasks').update(patch).eq('id', id)
    if (error) setError(error.message)
  }

  const assign = async (task) => {
    const ids = picks[task.id] || []
    if (!ids.length) return
    const { error } = await supabase.from('task_assignees').insert(ids.map((u) => ({ task_id: task.id, user_id: u, assigned_by: me.id })))
    if (error) return setError(error.message)
    if (task.status === 'postponed') await supabase.from('tasks').update({ status: 'new', postponed_until: null }).eq('id', task.id)
    notify('assigned', task.id, { userIds: ids })
    setTasks((l) => l.filter((t) => t.id !== task.id))
    setPicks((p) => ({ ...p, [task.id]: undefined }))
    refresh()
  }

  const active = tasks.filter((t) => t.status === 'new')
  const postponed = tasks.filter((t) => t.status === 'postponed')
  const list = (showPostponed ? postponed : active).filter(
    (t) =>
      (!typeFilter || t.type_id === Number(typeFilter)) &&
      (!search || `${t.title} ${t.partner || ''} ${t.category || ''} ${t.id}`.toLowerCase().includes(search.toLowerCase()))
  )

  return (
    <div className="page">
      <div className="page-head">
        <h1>Общая очередь</h1>
        <div className="row">
          <input placeholder="Поиск" value={search} onChange={(e) => setSearch(e.target.value)} />
          <select value={typeFilter} onChange={(e) => setTypeFilter(e.target.value)}>
            <option value="">Все типы</option>
            {types.map((t) => (
              <option key={t.id} value={t.id}>{t.name}</option>
            ))}
          </select>
          <div className="tabs">
            <button className={!showPostponed ? 'active' : ''} onClick={() => setShowPostponed(false)}>В очереди {active.length}</button>
            <button className={showPostponed ? 'active' : ''} onClick={() => setShowPostponed(true)}>Отложенные {postponed.length}</button>
          </div>
          <button className="primary" onClick={() => setCreating(true)}>+ Новая задача</button>
        </div>
      </div>
      {error && <div className="error">{error}</div>}
      {creating && (
        <div className="overlay side" onClick={() => setCreating(false)}>
          <div className="card panel" onClick={(e) => e.stopPropagation()}>
            <div className="modal-head">
              <h2>Новая задача в очередь</h2>
              <button className="icon" onClick={() => setCreating(false)}>×</button>
            </div>
            <NewRequest embedded onDone={() => (setCreating(false), refresh())} />
          </div>
        </div>
      )}
      <div className="card table-wrap">
        <table className="list">
          <thead>
            <tr>
              <th>№ в очереди</th>
              <th>Задача</th>
              <th>Партнёр</th>
              <th>Категория</th>
              <th>Поступила</th>
              <th>Автор</th>
              <th>Приоритет</th>
              {isManager && <th style={{ minWidth: 260 }}>Ответственные</th>}
            </tr>
          </thead>
          <tbody>
            {list.map((t, i) => (
              <tr key={t.id}>
                <td>{showPostponed ? '—' : i + 1}</td>
                <td>
                  <a onClick={() => openTask(t.id)}>{t.title}</a>
                  <div className="small muted">
                    №{t.id} · {types.find((x) => x.id === t.type_id)?.name}
                    {t.due_date && ` · срок ${fmtDate(t.due_date)}`}
                    {t.postponed_until && ` · вернуться ${fmtDate(t.postponed_until)}`}
                  </div>
                </td>
                <td>{t.partner}</td>
                <td>{t.category}</td>
                <td className="nowrap">{fmtDateTime(t.created_at)}</td>
                <td>{nameOf(t.created_by)}</td>
                <td>
                  {isManager ? (
                    <select value={t.priority} onChange={(e) => update(t.id, { priority: e.target.value })}>
                      {PRIORITIES.map((p) => (
                        <option key={p.id} value={p.id}>{p.label}</option>
                      ))}
                    </select>
                  ) : (
                    PRIORITY_LABEL[t.priority]
                  )}
                </td>
                {isManager && (
                  <td>
                    <div className="row">
                      <AssigneePicker value={picks[t.id] || []} onChange={(v) => setPicks({ ...picks, [t.id]: v })} />
                      <button className="primary" disabled={!(picks[t.id] || []).length} onClick={() => assign(t)}>Назначить</button>
                      {t.status === 'new' ? (
                        <button title="Отложить" onClick={() => {
                          const d = prompt('Отложить до (ГГГГ-ММ-ДД), можно оставить пустым:', '')
                          if (d !== null) update(t.id, { status: 'postponed', postponed_until: d || null })
                        }}>Отложить</button>
                      ) : (
                        <button onClick={() => update(t.id, { status: 'new', postponed_until: null })}>Вернуть</button>
                      )}
                    </div>
                  </td>
                )}
              </tr>
            ))}
            {!list.length && (
              <tr>
                <td colSpan={8} className="muted c">Пусто</td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </div>
  )
}
