import { useEffect, useMemo, useState } from 'react'
import { Plus, Pin, LayoutGrid, Table2, Users, PieChart, SlidersHorizontal, FileText } from 'lucide-react'
import { supabase, notify } from '../supabase.js'
import { useApp, TASK_FIELDS } from '../store.js'
import { STATUSES, STATUS_VIEW, PRIORITIES, PRIORITY_LABEL, PRIORITY_ORDER, PRIORITY_COLOR, fmtShort, typeIcon, typeColor, statusKey, isOverdue, TYPE_GROUPS } from '../constants.js'
import { changeStatus } from '../statusChange.js'
import TaskCard, { commentCount, checklistDone } from '../components/TaskCard.jsx'
import ReasonDialog from '../components/ReasonDialog.jsx'
import { Avatar, SearchBox, Empty, PersonLink, TypeMark, Select, typeOptions } from '../components/ui.jsx'
import { RequestsInbox } from '../components/Requests.jsx'
import { weekBounds, weekKey } from '../lib/weekly.js'

const GROUPS = [
  { id: 'status', label: 'Статус' },
  { id: 'assignee', label: 'Ответственный' },
  { id: 'type', label: 'Тип' },
  { id: 'priority', label: 'Приоритет' },
  { id: 'team', label: 'Команда' },
]
const LAYOUT_ICON = { board: LayoutGrid, table: Table2, people: Users, charts: PieChart }

// Доска задач с видами, как в Notion. mine — «Мои задачи»
export default function TasksBoard({ mine }) {
  const app = useApp()
  const { me, version, teams, members, profiles, types, refresh, toast, newTask, go } = app
  const isManager = me.role === 'manager'
  const key = mine ? 'mine' : 'all'

  // закреплённый вид: стоит первым и открывается по умолчанию
  const [pinned, setPinned] = useState(() => localStorage.getItem(`pin-view-${key}`) || '')
  const allViews = useMemo(
    () =>
      mine
        ? [
            { id: 'm-status', label: 'Доска', layout: 'board', group: 'status' },
            { id: 'm-type', label: 'По типам', layout: 'board', group: 'type' },
            { id: 'm-table', label: 'Таблица', layout: 'table' },
          ]
        : [
            { id: 'people', label: 'По людям', layout: 'board', group: 'assignee' },
            ...teams.map((t) => ({ id: `team:${t.id}`, label: t.name, layout: 'board', group: 'assignee', team: t.id })),
            { id: 'status', label: 'По статусам', layout: 'board', group: 'status' },
            { id: 'type', label: 'По типам', layout: 'board', group: 'type' },
            { id: 'table', label: 'Таблица', layout: 'table' },
            { id: 'who', label: 'Кто чем занят', layout: 'people' },
            { id: 'charts', label: 'Диаграммы', layout: 'charts' },
          ],
    [mine, teams]
  )
  const views = useMemo(() => {
    const p = allViews.find((v) => v.id === pinned)
    return p ? [p, ...allViews.filter((v) => v !== p)] : allViews
  }, [allViews, pinned])
  const [viewId, setViewId] = useState(() => localStorage.getItem(`pin-view-${key}`) || localStorage.getItem(`view-${key}`) || views[0].id)
  const view = views.find((v) => v.id === viewId) || views[0]
  const [groupOverride, setGroupOverride] = useState({})
  const group = groupOverride[view.id] || view.group
  const [tasks, setTasks] = useState([])
  const [loading, setLoading] = useState(true)
  const [closedDays, setClosedDays] = useState(Number(localStorage.getItem(`closed-${key}`) ?? 14))
  const [search, setSearch] = useState('')
  const [f, setF] = useState({ type: '', person: '', priority: '', team: '' })
  const [showFilters, setShowFilters] = useState(false)
  const [pending, setPending] = useState(null)
  const [overCol, setOverCol] = useState(null)

  const pick = (id) => (setViewId(id), localStorage.setItem(`view-${key}`, id))
  const togglePin = (id) => {
    const next = pinned === id ? '' : id
    if (next) localStorage.setItem(`pin-view-${key}`, next)
    else localStorage.removeItem(`pin-view-${key}`)
    setPinned(next)
    toast(next ? 'Вид закреплён: он будет открываться первым' : 'Вид откреплён')
  }

  useEffect(() => {
    if (view.layout === 'charts') return
    let cancelled = false
    ;(async () => {
      const since = new Date(Date.now() - closedDays * 864e5).toISOString()
      let q = supabase.from('tasks').select(TASK_FIELDS).eq('in_queue', false).eq('legacy', false).is('bin', null).is('request_state', null)
      if (mine) {
        const { data: links } = await supabase.from('task_assignees').select('task_id').eq('user_id', me.id)
        q = q.in('id', (links || []).map((l) => l.task_id).concat(-1))
      }
      q = closedDays ? q.or(`closed_at.is.null,closed_at.gte.${since}`) : q.in('status', ['new', 'in_progress', 'postponed'])
      const { data, error } = await q.order('created_at', { ascending: false }).limit(1000)
      if (cancelled) return
      setLoading(false)
      if (error) return toast(error.message, true)
      setTasks(data || [])
    })()
    return () => (cancelled = true)
  }, [version, closedDays, view.layout, mine, me.id, toast])

  const teamId = view.team || (f.team ? Number(f.team) : null)
  const teamPeople = teamId ? members.filter((m) => m.team_id === teamId).map((m) => m.user_id) : null
  const visible = tasks.filter(
    (t) =>
      (!f.type || t.type_id === Number(f.type)) &&
      (!f.priority || t.priority === f.priority) &&
      (!f.person || t.task_assignees.some((a) => a.user_id === f.person)) &&
      (!teamId || t.team_id === teamId || t.task_assignees.some((a) => teamPeople.includes(a.user_id))) &&
      (!search || `${t.title} ${t.partner || ''} ${t.category || ''} ${t.description || ''} ${t.id}`.toLowerCase().includes(search.toLowerCase()))
  )
  const activeFilters = Object.values(f).filter(Boolean).length

  // ---- Колонки для группировки ----
  const staff = profiles.filter((p) => p.active && p.role !== 'requester')
  const columns = (() => {
    if (group === 'status')
      return STATUSES.map((s) => ({ id: s.id, head: <span className={`pill st-${s.id}`}><span className="dot" />{s.label}</span>, match: (t) => t.status === s.id || (s.id === 'new' && t.status === 'postponed') }))
    if (group === 'assignee') {
      const ppl = teamPeople ? staff.filter((p) => teamPeople.includes(p.id)) : staff
      return ppl.map((p) => ({ id: p.id, head: <><Avatar id={p.id} /> <span className="grow"><PersonLink id={p.id}>{p.full_name}</PersonLink></span></>, match: (t) => t.task_assignees.some((a) => a.user_id === p.id), defaults: { assignees: [p.id] } }))
    }
    if (group === 'type') {
      const used = new Set(visible.map((t) => t.type_id))
      return types
        .filter((t) => used.has(t.id))
        .sort((a, b) => TYPE_GROUPS.indexOf(a.grp) - TYPE_GROUPS.indexOf(b.grp) || a.sort - b.sort)
        .map((ty) => ({ id: ty.id, head: <span className={`pill c-${typeColor(ty)}`}><TypeMark t={ty} /> {ty.name}</span>, match: (t) => t.type_id === ty.id, defaults: { type_id: ty.id } }))
    }
    if (group === 'priority')
      return PRIORITIES.map((p) => ({ id: p.id, head: <span className={`pill c-${PRIORITY_COLOR[p.id]}`}>{p.label}</span>, match: (t) => t.priority === p.id }))
    return [...teams.map((tm) => ({ id: tm.id, head: <span className="pill c-gray">{tm.name}</span>, match: (t) => t.team_id === tm.id, defaults: { team_id: tm.id } })),
      { id: null, head: <span className="faint">Без команды</span>, match: (t) => !t.team_id }]
  })()

  const canWorkOn = (t) => isManager || t.task_assignees.some((a) => a.user_id === me.id)

  const onDrop = async (e, col) => {
    e.preventDefault()
    setOverCol(null)
    const [taskId, from] = e.dataTransfer.getData('text/plain').split('|')
    const task = tasks.find((t) => t.id === Number(taskId))
    if (!task || String(col.id) === from) return
    try {
      if (group === 'status') {
        if (!canWorkOn(task)) return toast('Менять статус может ответственный или руководитель', true)
        if (task.status === col.id) return
        if (col.id === 'not_done') return setPending(task)
        setTasks((l) => l.map((t) => (t.id === task.id ? { ...t, status: col.id } : t)))
        await changeStatus(task, col.id)
      } else if (group === 'assignee') {
        if (!isManager) return toast('Передавать задачи может руководитель', true)
        if (task.task_assignees.some((a) => a.user_id === col.id)) return
        check(await supabase.from('task_assignees').insert({ task_id: task.id, user_id: col.id, assigned_by: me.id }))
        if (from) check(await supabase.from('task_assignees').delete().eq('task_id', task.id).eq('user_id', from))
        notify('assigned', task.id, { userIds: [col.id] })
        toast(`Передано: ${profiles.find((p) => p.id === col.id)?.full_name}`)
      } else if (group === 'type') {
        if (!canWorkOn(task)) return toast('Нет прав менять эту задачу', true)
        check(await supabase.from('tasks').update({ type_id: col.id }).eq('id', task.id))
      } else {
        if (!isManager) return toast('Это может менять руководитель', true)
        check(await supabase.from('tasks').update(group === 'priority' ? { priority: col.id } : { team_id: col.id }).eq('id', task.id))
      }
      refresh()
    } catch (err) {
      toast(err.message, true)
      refresh()
    }
  }

  const sortCards = (a, b) => (group === 'status' ? 0 : statusRank(a) - statusRank(b)) || PRIORITY_ORDER[a.priority] - PRIORITY_ORDER[b.priority] || (a.due_date || '9') .localeCompare(b.due_date || '9')
  const Icon = LAYOUT_ICON[view.layout]

  return (
    <div className="page">
      <div className="page-head">
        <h1>{mine ? 'Мои задачи' : 'Доска задач'}</h1>
        <div className="row" style={{ gap: 8 }}>
          <button className="btn hide-mobile" onClick={() => go(mine ? 'report' : 'report/' + weekKey(weekBounds().from) + '/team')}><FileText size={16} /> Отчёт за неделю</button>
          <button className="btn primary hide-mobile" onClick={() => newTask(mine ? { assignees: [me.id] } : {})}><Plus size={16} /> Новая задача</button>
        </div>
      </div>
      <p className="page-sub">{mine ? 'Всё, что назначено вам. Перетащите карточку, чтобы сменить статус.' : 'Все задачи команды Alif Shop. Перетаскивайте карточки между колонками.'}</p>

      {mine && <RequestsInbox />}

      <div className="views">
        {views.map((v) => {
          const I = LAYOUT_ICON[v.layout]
          return (
            <button key={v.id} className={`${v.id === view.id ? 'on' : ''}${v.id === pinned ? ' pinned' : ''}`} onClick={() => pick(v.id)}>
              <I size={15} /> {v.label}
              {(v.id === view.id || v.id === pinned) && (
                <span className="view-pin" role="button" tabIndex={0} title={v.id === pinned ? 'Открепить вид' : 'Закрепить вид: открывать первым'}
                  aria-label={v.id === pinned ? 'Открепить вид' : 'Закрепить вид'}
                  onClick={(e) => (e.stopPropagation(), togglePin(v.id))}
                  onKeyDown={(e) => e.key === 'Enter' && (e.stopPropagation(), togglePin(v.id))}>
                  {v.id === pinned ? <Pin size={13} fill="currentColor" /> : <Pin size={13} />}
                </span>
              )}
            </button>
          )
        })}
      </div>

      {view.layout !== 'charts' && (
        <div className="toolbar">
          <SearchBox value={search} onChange={setSearch} placeholder="Поиск по задачам" />
          {view.layout === 'board' && (
            <Select label={<><Icon size={14} /> Группа:</>} value={group} onChange={(v) => setGroupOverride({ ...groupOverride, [view.id]: v })}
              options={GROUPS.filter((g) => !mine || g.id !== 'assignee').map((g) => ({ value: g.id, label: g.label }))} />
          )}
          <button className={`chip-btn${activeFilters ? ' on' : ''}`} onClick={() => setShowFilters(!showFilters)}>
            <SlidersHorizontal size={14} /> Фильтры{activeFilters ? ` · ${activeFilters}` : ''}
          </button>
          <Select value={closedDays} onChange={(v) => (setClosedDays(Number(v)), localStorage.setItem(`closed-${key}`, String(v)))}
            options={[{ value: 0, label: 'Только открытые' }, ...[7, 14, 30, 90].map((d) => ({ value: d, label: `+ закрытые за ${d} дней` }))]} />
          <span className="grow" />
          <span className="count">{visible.length} задач</span>
        </div>
      )}
      {showFilters && view.layout !== 'charts' && (
        <div className="toolbar" style={{ paddingTop: 0 }}>
          <Select label="Тип:" value={f.type} onChange={(v) => setF({ ...f, type: v })} options={typeOptions(types)} />
          {!mine && (
            <Select label="Человек:" value={f.person} onChange={(v) => setF({ ...f, person: v })}
              options={[{ value: '', label: 'все' }, ...staff.map((p) => ({ value: p.id, label: p.full_name, mark: <Avatar id={p.id} name={p.full_name} /> }))]} />
          )}
          <Select label="Приоритет:" value={f.priority} onChange={(v) => setF({ ...f, priority: v })}
            options={[{ value: '', label: 'любой' }, ...PRIORITIES.map((p) => ({ value: p.id, label: p.label }))]} />
          {!view.team && teams.length > 0 && (
            <Select label="Команда:" value={f.team} onChange={(v) => setF({ ...f, team: v })}
              options={[{ value: '', label: 'все' }, ...teams.map((t) => ({ value: t.id, label: t.name }))]} />
          )}
          {activeFilters > 0 && <button className="btn ghost sm" onClick={() => setF({ type: '', person: '', priority: '', team: '' })}>Сбросить</button>}
        </div>
      )}

      {view.layout === 'board' && (
        <div className="board">
          {!columns.length && (
            <Empty title={group === 'assignee' ? 'В этой команде пока нет людей' : 'Задач нет'}>
              {group === 'assignee' && isManager ? 'Добавьте людей в разделе «Команда и настройки».' : 'Создайте задачу кнопкой «Новая задача».'}
            </Empty>
          )}
          {columns.map((col) => {
            const list = visible.filter(col.match).sort(sortCards)
            return (
              <div
                key={String(col.id)}
                className={`col${overCol === String(col.id) ? ' drag-over' : ''}`}
                onDragOver={(e) => (e.preventDefault(), overCol !== String(col.id) && setOverCol(String(col.id)))}
                onDragLeave={(e) => !e.currentTarget.contains(e.relatedTarget) && setOverCol(null)}
                onDrop={(e) => onDrop(e, col)}
              >
                <div className="col-head">{col.head} <span className="count">{list.length}</span></div>
                {list.map((t) => (
                  <TaskCard key={t.id} task={t} draggable dragData={`${t.id}|${group === 'assignee' ? col.id : ''}`} hide={[group === 'status' && 'status', group === 'type' && 'type', group === 'assignee' && t.task_assignees.length < 2 && 'assignee', group === 'priority' && 'priority'].filter(Boolean)} />
                ))}
                {(isManager || mine || group !== 'assignee') && (
                  <button className="col-add" onClick={() => newTask({ ...(col.defaults || {}), ...(mine ? { assignees: [me.id] } : {}) })}>
                    <Plus size={15} /> Новая
                  </button>
                )}
              </div>
            )
          })}
        </div>
      )}

      {view.layout === 'table' && <TaskTable tasks={visible} loading={loading} />}
      {view.layout === 'people' && <PeopleOverview tasks={visible} staff={teamPeople ? staff.filter((p) => teamPeople.includes(p.id)) : staff} closedDays={closedDays} />}
      {view.layout === 'charts' && <Charts />}

      {pending && (
        <ReasonDialog
          onCancel={() => setPending(null)}
          onSave={async (r, c) => {
            const t = pending
            setPending(null)
            try {
              await changeStatus(t, 'not_done', r, c)
              refresh()
            } catch (err) {
              toast(err.message, true)
            }
          }}
        />
      )}
    </div>
  )
}

const check = ({ error }) => {
  if (error) throw error
}
const statusRank = (t) => ({ in_progress: 0, new: 1, postponed: 2, not_done: 3, done: 4 })[t.status] ?? 5

function TaskTable({ tasks, loading }) {
  const { nameOf, typeOf, openTask } = useApp()
  const [sort, setSort] = useState({ key: 'created_at', dir: -1 })
  const cols = [
    ['title', 'Задача'], ['status', 'Статус'], ['people', 'Ответственные'], ['type', 'Тип'],
    ['priority', 'Приоритет'], ['due_date', 'Срок'], ['partner', 'Партнёр'], ['created_at', 'Создана'], ['id', '№'],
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
    <div className="table-wrap">
      <table className="tbl cards">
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
            const sk = statusKey(t)
            const [cd, ct] = checklistDone(t)
            return (
              <tr key={t.id} onClick={() => openTask(t.id)}>
                <td className="title-cell">
                  <TypeMark t={ty} /> {t.title}
                  {commentCount(t) > 0 && <span className="count"> · {commentCount(t)}</span>}
                  {ct > 0 && <span className="count"> · {cd}/{ct}</span>}
                </td>
                <td><span className={`pill st-${sk}`}><span className="dot" />{STATUS_VIEW[sk]}</span></td>
                <td>
                  <span className="row" style={{ gap: 4 }}>
                    <span className="avatars">{t.task_assignees.map((a) => <Avatar key={a.user_id} id={a.user_id} />)}</span>
                    <span className="small hide-mobile">{t.task_assignees.length === 1 ? <PersonLink id={t.task_assignees[0].user_id} /> : ''}</span>
                  </span>
                </td>
                <td>{ty && <span className={`pill c-${typeColor(ty)}`}>{ty.name}</span>}</td>
                <td className={t.priority === 'medium' ? 'm-hide' : ''}><span className={`pill c-${PRIORITY_COLOR[t.priority]}`}>{PRIORITY_LABEL[t.priority]}</span></td>
                <td className={`nowrap${t.due_date ? '' : ' m-hide'}`}><span className={isOverdue(t) ? 'error-text' : ''}>{t.due_date ? `${fmtShort(t.due_date)}` : ''}</span></td>
                <td className={t.partner ? '' : 'm-hide'}>{t.partner}</td>
                <td className="nowrap muted m-hide">{fmtShort(t.created_at)}</td>
                <td className="muted m-hide">{t.id}</td>
              </tr>
            )
          })}
        </tbody>
      </table>
      {!rows.length && !loading && <Empty title="Задач не найдено">Попробуйте изменить фильтры.</Empty>}
    </div>
  )
}

function PeopleOverview({ tasks, staff, closedDays }) {
  const { openTask, typeOf } = useApp()
  if (!staff.length) return <Empty title="Пока нет сотрудников" />
  return (
    <div className="people-grid">
      {staff.map((p) => {
        const mineT = tasks.filter((t) => t.task_assignees.some((a) => a.user_id === p.id))
        const work = mineT.filter((t) => t.status === 'in_progress')
        const fresh = mineT.filter((t) => t.status === 'new' || t.status === 'postponed')
        const closed = mineT.filter((t) => t.status === 'done' || t.status === 'not_done')
        const overdue = mineT.filter(isOverdue).length
        return (
          <div key={p.id} className="person">
            <div className="person-head">
              <Avatar id={p.id} lg />
              <b><PersonLink id={p.id}>{p.full_name}</PersonLink></b>
              {overdue > 0 && <span className="pill c-red">просрочено {overdue}</span>}
            </div>
            <div className="person-stats">
              <span className="pill st-in_progress"><span className="dot" />в работе {work.length}</span>
              <span className="pill st-new"><span className="dot" />ждут {fresh.length}</span>
              {closedDays > 0 && <span className="pill st-done"><span className="dot" />закрыто {closed.length}</span>}
            </div>
            {work.length || fresh.length ? (
              <ul>
                {[...work, ...fresh].slice(0, 8).map((t) => (
                  <li key={t.id} onClick={() => openTask(t.id)}>
                    <TypeMark t={typeOf(t.type_id)} />
                    <span className="grow" style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{t.title}</span>
                    <span className={`dot st-${t.status}`} style={{ marginTop: 7 }} />
                  </li>
                ))}
                {work.length + fresh.length > 8 && <li className="faint small">и ещё {work.length + fresh.length - 8}</li>}
              </ul>
            ) : (
              <div className="faint small">Свободен — задач в работе нет</div>
            )}
          </div>
        )
      })}
    </div>
  )
}

// Диаграммы: задачи по типам и по статусам (включая перенесённые из старой таблицы)
function Charts() {
  const { types, version } = useApp()
  const [days, setDays] = useState(30)
  const [byType, setByType] = useState([])
  const [byStatus, setByStatus] = useState([])
  const [error, setError] = useState('')

  useEffect(() => {
    const since = days ? new Date(Date.now() - days * 864e5).toISOString() : null
    const base = () => {
      const q = supabase.from('tasks').select('id', { count: 'exact', head: true }).is('bin', null).is('request_state', null)
      return since ? q.gte('created_at', since) : q
    }
    const groups = [
      ['В очереди', 'st-queue', (q) => q.eq('in_queue', true)],
      ['Новая', 'st-new', (q) => q.eq('in_queue', false).in('status', ['new', 'postponed'])],
      ['В обработке', 'st-in_progress', (q) => q.eq('status', 'in_progress')],
      ['Завершена', 'st-done', (q) => q.eq('status', 'done')],
      ['Не завершена', 'st-not_done', (q) => q.eq('status', 'not_done')],
    ]
    Promise.all([Promise.all(types.map((t) => base().eq('type_id', t.id))), Promise.all(groups.map((g) => g[2](base())))]).then(([tr, sr]) => {
      const err = [...tr, ...sr].find((r) => r.error)
      if (err) return setError(err.error.message)
      setError('')
      setByType(types.map((t, i) => ({ label: `${t.name}`, value: tr[i].count || 0, cls: `c-${typeColor(t)}` })).filter((x) => x.value).sort((a, b) => b.value - a.value))
      setByStatus(groups.map((g, i) => ({ label: g[0], value: sr[i].count || 0, cls: g[1] })))
    })
  }, [days, types, version])

  return (
    <div>
      <div className="toolbar">
        <span className="muted">Задачи, созданные за</span>
        <Select value={days} onChange={(v) => setDays(Number(v))}
          options={[{ value: 7, label: '7 дней' }, { value: 30, label: '30 дней' }, { value: 90, label: '90 дней' }, { value: 365, label: 'год' }, { value: 0, label: 'всё время' }]} />
      </div>
      {error && <div className="error">{error}</div>}
      <div className="charts">
        <BarChart title="Задачи по типам" data={byType} />
        <BarChart title="Количество по статусам" data={byStatus} />
      </div>
    </div>
  )
}

function BarChart({ title, data }) {
  const max = Math.max(1, ...data.map((d) => d.value))
  const total = data.reduce((s, d) => s + d.value, 0)
  return (
    <div className="card">
      <h3>{title} <span className="count">всего {total}</span></h3>
      {!data.length && <div className="faint small">Нет данных за период</div>}
      {data.map((d) => (
        <div key={d.label} className="bar-row">
          <div className="bar-label" title={d.label}>{d.label}</div>
          <div className="bar-track"><div className={`bar ${d.cls}`} style={{ width: `${(d.value / max) * 100}%` }} /></div>
          <div className="bar-num">{d.value}</div>
        </div>
      ))}
    </div>
  )
}
