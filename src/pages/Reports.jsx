import { useEffect, useMemo, useState } from 'react'
import { supabase } from '../supabase.js'
import { useApp } from '../store.js'

const iso = (d) => d.toISOString().slice(0, 10)

async function fetchAll(from, to) {
  const rows = []
  for (let page = 0; page < 50; page++) {
    const { data, error } = await supabase
      .from('tasks')
      .select('id,status,reason,in_queue,created_at,assigned_at,closed_at,legacy,legacy_assignee,type_id,task_assignees(user_id)')
      .gte('created_at', from)
      .lt('created_at', to)
      .order('id')
      .range(page * 1000, page * 1000 + 999)
    if (error) throw error
    rows.push(...data)
    if (data.length < 1000) break
  }
  return rows
}

export default function Reports() {
  const { profiles, nameOf, types, version } = useApp()
  const [from, setFrom] = useState(iso(new Date(Date.now() - 30 * 864e5)))
  const [to, setTo] = useState(iso(new Date()))
  const [rows, setRows] = useState([])
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(false)

  useEffect(() => {
    setLoading(true)
    const end = new Date(to)
    end.setDate(end.getDate() + 1)
    fetchAll(from, iso(end))
      .then((r) => (setRows(r), setError('')))
      .catch((e) => setError(e.message))
      .finally(() => setLoading(false))
  }, [from, to, version])

  const byPerson = useMemo(() => {
    const map = new Map()
    const add = (key, name, t) => {
      if (!map.has(key)) map.set(key, { name, total: 0, new: 0, in_progress: 0, done: 0, not_done: 0, hours: [] })
      const m = map.get(key)
      m.total++
      if (m[t.status] !== undefined) m[t.status]++
      if (t.closed_at && t.assigned_at) m.hours.push((new Date(t.closed_at) - new Date(t.assigned_at)) / 36e5)
    }
    for (const t of rows) {
      if (t.in_queue) continue
      if (t.task_assignees.length) t.task_assignees.forEach((a) => add(a.user_id, nameOf(a.user_id), t))
      else if (t.legacy_assignee) add('legacy:' + t.legacy_assignee, t.legacy_assignee + ' (из таблицы)', t)
    }
    return [...map.values()].sort((a, b) => b.total - a.total)
  }, [rows, nameOf])

  const reasons = useMemo(() => {
    const m = {}
    rows.filter((t) => t.status === 'not_done').forEach((t) => (m[t.reason || 'Без причины'] = (m[t.reason || 'Без причины'] || 0) + 1))
    return Object.entries(m).sort((a, b) => b[1] - a[1])
  }, [rows])

  const byType = useMemo(() => {
    const m = {}
    rows.forEach((t) => {
      const n = types.find((x) => x.id === t.type_id)?.name || 'Без типа'
      m[n] = (m[n] || 0) + 1
    })
    return Object.entries(m).sort((a, b) => b[1] - a[1])
  }, [rows, types])

  const inQueue = rows.filter((t) => t.in_queue).length
  const avg = (h) => (h.length ? (h.reduce((a, b) => a + b, 0) / h.length).toFixed(1) : '—')

  return (
    <div className="page">
      <div className="page-head">
        <h1>📈 Отчёты</h1>
        <div className="row">
          с <input type="date" value={from} onChange={(e) => setFrom(e.target.value)} />
          по <input type="date" value={to} onChange={(e) => setTo(e.target.value)} />
        </div>
      </div>
      {error && <div className="error">{error}</div>}
      {loading && <div className="muted">Считаем…</div>}
      <div className="stats">
        <div className="stat"><div className="num">{rows.length}</div>заявок за период</div>
        <div className="stat"><div className="num">{inQueue}</div>ещё в очереди</div>
        <div className="stat"><div className="num">{rows.filter((t) => t.status === 'done').length}</div>завершено</div>
        <div className="stat"><div className="num">{rows.filter((t) => t.status === 'not_done').length}</div>не завершено</div>
      </div>
      <div className="card table-wrap">
        <h3>По исполнителям</h3>
        <table className="tbl static">
          <thead>
            <tr>
              <th>Исполнитель</th><th>Всего</th><th>Новые</th><th>В обработке</th><th>Завершены</th><th>Не завершены</th><th>Среднее время, ч</th>
            </tr>
          </thead>
          <tbody>
            {byPerson.map((p) => (
              <tr key={p.name}>
                <td>{p.name}</td><td>{p.total}</td><td>{p.new}</td><td>{p.in_progress}</td><td>{p.done}</td><td>{p.not_done}</td><td>{avg(p.hours)}</td>
              </tr>
            ))}
          </tbody>
        </table>
        <p className="muted small">Время считается от назначения до закрытия. Задача с несколькими исполнителями засчитывается каждому. Активных сотрудников: {profiles.filter((p) => p.active).length}.</p>
      </div>
      <div className="grid2">
        <div className="card">
          <h3>Причины «Не завершена»</h3>
          <table className="tbl static">
            <tbody>
              {reasons.map(([r, n]) => (
                <tr key={r}><td>{r}</td><td>{n}</td></tr>
              ))}
              {!reasons.length && <tr><td className="muted">Нет</td></tr>}
            </tbody>
          </table>
        </div>
        <div className="card">
          <h3>По типам задач</h3>
          <table className="tbl static">
            <tbody>
              {byType.map(([r, n]) => (
                <tr key={r}><td>{r}</td><td>{n}</td></tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  )
}
