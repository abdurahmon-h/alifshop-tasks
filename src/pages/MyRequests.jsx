import { useEffect, useState } from 'react'
import { supabase } from '../supabase.js'
import { useApp, TASK_FIELDS } from '../store.js'
import { STATUS_LABEL, fmtDateTime } from '../constants.js'

export default function MyRequests() {
  const { me, version, nameOf, openTask, typeOf } = useApp()
  const [tasks, setTasks] = useState([])

  useEffect(() => {
    supabase
      .from('tasks')
      .select(TASK_FIELDS)
      .eq('created_by', me.id)
      .eq('legacy', false)
      .order('created_at', { ascending: false })
      .limit(500)
      .then(({ data }) => setTasks(data || []))
  }, [me.id, version])

  return (
    <div className="page">
      <h1>Мои заявки</h1>
      <div className="card table-wrap">
        <table className="list">
          <thead>
            <tr>
              <th>№</th>
              <th>Задача</th>
              <th>Партнёр</th>
              <th>Создана</th>
              <th>Статус</th>
              <th>Исполнители</th>
            </tr>
          </thead>
          <tbody>
            {tasks.map((t) => (
              <tr key={t.id}>
                <td>{t.id}</td>
                <td>
                  <a onClick={() => openTask(t.id)}>{t.title}</a>
                  <div className="small muted">{typeOf(t.type_id)?.name}</div>
                </td>
                <td>{t.partner}</td>
                <td className="nowrap">{fmtDateTime(t.created_at)}</td>
                <td>
                  <span className={`badge st-${t.status}`}>{t.in_queue && t.status === 'new' ? 'В очереди' : STATUS_LABEL[t.status]}</span>
                  {t.reason && <div className="small error-text">{t.reason}</div>}
                </td>
                <td>{t.task_assignees.map((a) => nameOf(a.user_id)).join(', ') || '—'}</td>
              </tr>
            ))}
            {!tasks.length && (
              <tr>
                <td colSpan={6} className="muted c">Заявок пока нет</td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </div>
  )
}
