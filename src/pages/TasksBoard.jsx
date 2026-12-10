import { useEffect, useMemo, useState } from 'react'
import { supabase, notify } from '../supabase.js'
import { useApp, TASK_FIELDS } from '../store.js'
import { STATUSES, STATUS_LABEL, PRIORITY_LABEL, PRIORITY_ORDER, PRIORITY_COLOR, fmtDate, typeIcon, typeColor, initials } from '../constants.js'
import { changeStatus } from '../statusChange.js'
import TaskCard, { commentCount } from '../components/TaskCard.jsx'
import ReasonDialog from '../components/ReasonDialog.jsx'

// Общая доска задач с видами, как в Notion: по людям, по командам, таблица,
// «кто и чем занимается», по статусам и диаграммы.
export default function TasksBoard() {
  const { me, version, teams, members, profiles, types, nameOf, typeOf, openTask, refresh, go } = useApp()
  const isManager = me.role === 'manager'
  const [view, setView] = useState(() => localStorage.getItem('board-view') || 'people')
  const [tasks, setTasks] = useState([])
  const [closedDays, setClosedDays] = useState(7)
  const [search, setSearch] = useState('')
  const [typeFilter, setTypeFilter] = useState('')
  const [pending, setPending] = useState(null)
  const [error, setError] = useState('')

  const views = [
    { id: 'people', label: '👥 По людям' },
    ...teams.map((t) => ({ id: `team:${t.id}`, label: `🗂️ ${t.name}` })),
    { id: 'status', label: '📊 По статусам' },
    { id: 'table', label: '📋 Таблица' },
    { id: 'who', label: '🧭 Кто и чем занимается' },
    { id: 'charts', label: '📈 Диаграммы' },
  ]
  const current = views.find((v) => v.id === view) ? view : 'people'
  const pick = (id) => (setView(id), localStorage.setItem('board-view', id))

  useEffect(() => {
    if (current === 'charts') return
    const since = new Date(Date.now() - closedDays * 864e5).toISOString()
    let q = supabase.from('tasks').select(TASK_FIELDS).eq('in_queue', false).eq('legacy', false)
    q = closedDays ? q.or(`closed_at.is.null,closed_at.gte.${since}`) : q.in('status', ['new', 'in_progress', 'postponed'])
    q.order('created_at', { ascending: false })
      .limit(1000)
      .then(({ data, error }) => (error ? setError(error.message) : (setTasks(data || []), setError(''))))
  }, [version, closedDays, current])

  const visible = tasks.filter(
    (t) =>
      (!typeFilter || t.type_id === Number(typeFilter)) &&
      (!search || `${t.title} ${t.partner || ''} ${t.category || ''} ${t.id}`.toLowerCase().includes(search.toLowerCase()))
  )

  const staff = profiles.filter((p) => p.active && p.role !== 'requester')
  const teamId = current.startsWith('team:') ? Number(current.slice(5)) : null
  const people = teamId ? staff.filter((p) => members.some((m) => m.team_id === teamId && m.user_id === p.id)) : staff
  const teamTasks = teamId
    ? visible.filter((t) => t.team_id === teamId || t.task_assignees.some((a) => people.some((p) => p.id === a.user_id)))
    : visible

  const reassign = async (e, toUser) => {
    e.preventDefault()
    if (!isManager) return
    const [taskId, fromUser] = e.dataTransfer.getData('text/plain').split(':')
    if (!fromUser || fromUser === toUser) return
    const id = Number(taskId)
    const task = tasks.find((t) => t.id === id)
    if (!task || task.task_assignees.some((a) => a.user_id === toUser)) return
    const del = await supabase.from('task_assignees').delete().eq('task_id', id).eq('user_id', fromUser)
    const ins = await supabase.from('task_assignees').insert({ task_id: id, user_id: toUser, assigned_by: me.id })
    if (del.error || ins.error) return setError((del.error || ins.error).message)
    notify('assigned', id, { userIds: [toUser] })
    refresh()
  }

  const dropStatus = async (e, status) => {
    e.preventDefault()
    const task = tasks.find((t) => t.id === Number(e.dataTransfer.getData('text/plain').split(':')[0]))
    if (!task || task.status === status) return
    if (status === 'not_done') return setPending(task)
    moveStatus(task, status)
  }
  const moveStatus = async (task, status, reason, comment) => {
    setTasks((l) => l.map((t) => (t.id === task.id ? { ...t, status, reason: reason || null } : t)))
    try {
      await changeStatus(task, status, reason, comment)
    } catch (err) {
      setError(err.message)
      refresh()
    }
  }

  return (
    <div className="page">
      <div className="page-head">
        <h1>Доска задач</h1>
        <div className="row wrap">
          {current !== 'charts' && (
            <>
              <input placeholder="Поиск" value={search} onChange={(e) => setSearch(e.target.value)} />
              <select value={typeFilter} onChange={(e) => setTypeFilter(e.target.value)}>
                <option value="">Все типы</option>
                {types.map((t) => (
                  <option key={t.id} value={t.id}>{typeIcon(t)} {t.name}</option>
                ))}
              </select>
              <select value={closedDays} onChange={(e) => setClosedDays(Number(e.target.value))}>
                <option value={0}>Только открытые</option>
                <option value={7}>+ закрытые за 7 дней</option>
                <option value={30}>+ закрытые за 30 дней</option>
              </select>
            </>
          )}
          <button className="primary" onClick={() => go('new')}>+ Новая задача</button>
        </div>
      </div>
      <div className="view-tabs">
        {views.map((v) => (
          <button key={v.id} className={v.id === current ? 'on' : ''} onClick={() => pick(v.id)}>{v.label}</button>
        ))}
      </div>
      {error && <div className="error">{error}</div>}

      {(current === 'people' || teamId) && (
        <div className="kanban people">
          {!people.length && <div className="muted">В этой команде пока нет людей. Добавьте их в разделе «Команды и люди».</div>}
          {people.map((p) => {
            const list = teamTasks
              .filter((t) => t.task_assignees.some((a) => a.user_id === p.id))
              .sort((a, b) => statusRank(a) - statusRank(b) || PRIORITY_ORDER[a.priority] - PRIORITY_ORDER[b.priority])
            return (
              <div key={p.id} className="column" onDragOver={(e) => e.preventDefault()} onDrop={(e) => reassign(e, p.id)}>
                <div className="column-head">
                  <span className="avatar big">{initials(p.full_name)}</span> {p.full_name} <span className="count">{list.length}</span>
                  <div className="small muted">в обработке: {list.filter((t) => t.status === 'in_progress').length}</div>
                </div>
                {list.map((t) => (
                  <TaskCard key={t.id} task={t} draggable={isManager} dragData={`${t.id}:${p.id}`} showStatus showAssignees={t.task_assignees.length > 1} />
                ))}
              </div>
            )
          })}
        </div>
      )}

      {current === 'status' && (
        <div className="kanban">
          {STATUSES.map((s) => {
            const list = visible
              .filter((t) => t.status === s.id || (s.id === 'new' && t.status === 'postponed'))
              .sort((a, b) => PRIORITY_ORDER[a.priority] - PRIORITY_ORDER[b.priority])
            return (
              <div key={s.id} className={`column col-${s.id}`} onDragOver={(e) => e.preventDefault()} onDrop={(e) => dropStatus(e, s.id)}>
                <div className="column-head">
                  <span className={`pill st-${s.id}`}>{s.label}</span> <span className="count">{list.length}</span>
                </div>
                {list.map((t) => (
                  <TaskCard key={t.id} task={t} draggable />
                ))}
              </div>
            )
          })}
        </div>
      )}

      {current === 'table' && <TaskTable tasks={visible} />}

      {current === 'who' && (
        <div className="who">
          {staff.map((p) => {
            const mine = visible.filter((t) => t.task_assignees.some((a) => a.user_id === p.id))
            const work = mine.filter((t) => t.status === 'in_progress')
            const fresh = mine.filter((t) => t.status === 'new' || t.status === 'postponed')
            const closed = mine.filter((t) => t.status === 'done' || t.status === 'not_done')
            return (
              <div key={p.id} className="card who-card">
                <div className="who-head">
                  <span className="avatar big">{initials(p.full_name)}</span>
                  <b>{p.full_name}</b>
                  <span className="pill st-in_progress">в обработке {work.length}</span>
                  <span className="pill st-new">новых {fresh.length}</span>
                  {closedDays > 0 && <span className="pill st-done">закрыто {closed.length}</span>}
                </div>
                {work.length ? (
                  <ul className="who-list">
                    {work.map((t) => (
                      <li key={t.id}>
                        <a onClick={() => openTask(t.id)}>{typeIcon(typeOf(t.type_id))} {t.title}</a>
                        {t.due_date && <span className="muted small"> · до {fmtDate(t.due_date)}</span>}
                      </li>
                    ))}
                  </ul>
                ) : (
                  <div className="muted small">Сейчас ничего не в работе{fresh.length ? `, ждут ${fresh.length}` : ''}</div>
                )}
              </div>
            )
          })}
        </div>
      )}

      {current === 'charts' && <Charts />}

      {pending && (
        <ReasonDialog
          onCancel={() => setPending(null)}
          onSave={(r, c) => {
            moveStatus(pending, 'not_done', r, c)
            setPending(null)
          }}
        />
      )}
    </div>
  )

}

function TaskTable({ tasks }) {
  const { nameOf, typeOf, openTask } = useApp()
  const [sort, setSort] = useState({ key: 'created_at', dir: -1 })
  const cols = [
    ['id', '№'], ['title', 'Задача'], ['status', 'Статус'], ['people', 'Ответственные'], ['type', 'Тип'],
    ['partner', 'Партнёр'], ['priority', 'Приоритет'], ['due_date', 'Срок'], ['created_at', 'Создана'], ['comments', '💬'],
  ]
  const val = (t, k) =>
    k === 'people' ? t.task_assignees.map((a) => nameOf(a.user_id)).join(', ')
      : k === 'type' ? typeOf(t.type_id)?.name || ''
        : k === 'priority' ? PRIORITY_ORDER[t.priority]
          : k === 'status' ? statusRank(t)
            : k === 'comments' ? commentCount(t)
              : t[k] ?? ''
  const rows = [...tasks].sort((a, b) => {
    const x = val(a, sort.key), y = val(b, sort.key)
    return (x > y ? 1 : x < y ? -1 : 0) * sort.dir
  })
  return (
    <div className="card table-wrap">
      <table className="list notion">
        <thead>
          <tr>
            {cols.map(([k, l]) => (
              <th key={k} onClick={() => setSort({ key: k, dir: sort.key === k ? -sort.dir : 1 })}>
                {l} {sort.key === k ? (sort.dir > 0 ? '↑' : '↓') : ''}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((t) => {
            const ty = typeOf(t.type_id)
            return (
              <tr key={t.id} onClick={() => openTask(t.id)} className="clickable">
                <td className="muted">{t.id}</td>
                <td><b>{typeIcon(ty)} {t.title}</b></td>
                <td><span className={`pill st-${t.status}`}>{STATUS_LABEL[t.status]}</span></td>
                <td>{t.task_assignees.map((a) => nameOf(a.user_id)).join(', ')}</td>
                <td>{ty && <span className={`pill c-${typeColor(ty)}`}>{ty.name}</span>}</td>
                <td>{t.partner}</td>
                <td><span className={`pill c-${PRIORITY_COLOR[t.priority]}`}>{PRIORITY_LABEL[t.priority]}</span></td>
                <td className="nowrap">{fmtDate(t.due_date)}</td>
                <td className="nowrap">{fmtDate(t.created_at)}</td>
                <td>{commentCount(t) || ''}</td>
              </tr>
            )
          })}
          {!rows.length && (
            <tr><td colSpan={cols.length} className="muted c">Пусто</td></tr>
          )}
        </tbody>
      </table>
    </div>
  )
}

const statusRank = (t) => ({ in_progress: 0, new: 1, postponed: 2, not_done: 3, done: 4 })[t.status] ?? 5

// Диаграммы: задачи по типам и количество по статусам (включая перенесённые из таблицы)
function Charts() {
  const { types, version } = useApp()
  const [days, setDays] = useState(30)
  const [byType, setByType] = useState([])
  const [byStatus, setByStatus] = useState([])
  const [error, setError] = useState('')

  const groups = useMemo(
    () => [
      { label: 'В очереди', cls: 'st-postponed', f: (q) => q.eq('in_queue', true) },
      { label: 'Новая', cls: 'st-new', f: (q) => q.eq('in_queue', false).eq('status', 'new') },
      { label: 'В обработке', cls: 'st-in_progress', f: (q) => q.eq('status', 'in_progress') },
      { label: 'Завершена', cls: 'st-done', f: (q) => q.eq('status', 'done') },
      { label: 'Не завершена', cls: 'st-not_done', f: (q) => q.eq('status', 'not_done') },
    ],
    []
  )

  useEffect(() => {
    const since = days ? new Date(Date.now() - days * 864e5).toISOString() : null
    const base = () => {
      const q = supabase.from('tasks').select('id', { count: 'exact', head: true })
      return since ? q.gte('created_at', since) : q
    }
    Promise.all([
      Promise.all(types.map((t) => base().eq('type_id', t.id))),
      Promise.all(groups.map((g) => g.f(base()))),
    ]).then(([tr, sr]) => {
      const err = [...tr, ...sr].find((r) => r.error)
      if (err) return setError(err.error.message)
      setByType(types.map((t, i) => ({ label: `${typeIcon(t)} ${t.name}`, value: tr[i].count || 0, cls: `c-${typeColor(t)}` })))
      setByStatus(groups.map((g, i) => ({ label: g.label, value: sr[i].count || 0, cls: g.cls })))
    })
  }, [days, types, groups, version])

  return (
    <div>
      <div className="row" style={{ marginBottom: 12 }}>
        <span className="muted">Задачи, созданные за</span>
        <select value={days} onChange={(e) => setDays(Number(e.target.value))}>
          <option value={7}>7 дней</option>
          <option value={30}>30 дней</option>
          <option value={90}>90 дней</option>
          <option value={365}>год</option>
          <option value={0}>всё время</option>
        </select>
      </div>
      {error && <div className="error">{error}</div>}
      <div className="charts">
        <BarChart title="Задачи по типам" data={byType} />
        <BarChart title="Кол-во по статусам" data={byStatus} />
      </div>
    </div>
  )
}

function BarChart({ title, data }) {
  const max = Math.max(1, ...data.map((d) => d.value))
  const total = data.reduce((s, d) => s + d.value, 0)
  return (
    <div className="card chart">
      <h3>{title} <span className="muted small">всего {total}</span></h3>
      {data.map((d) => (
        <div key={d.label} className="bar-row">
          <div className="bar-label">{d.label}</div>
          <div className="bar-track">
            <div className={`bar ${d.cls}`} style={{ width: `${(d.value / max) * 100}%` }} />
          </div>
          <div className="bar-num">{d.value}</div>
        </div>
      ))}
    </div>
  )
}
