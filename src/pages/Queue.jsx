import { useEffect, useState } from 'react'
import { Plus, Clock, Undo2, UserPlus } from 'lucide-react'
import { supabase, notify } from '../supabase.js'
import { useApp, TASK_FIELDS } from '../store.js'
import { PRIORITIES, PRIORITY_COLOR, fmtShort, typeIcon, typeColor, ago, fmtDateTime } from '../constants.js'
import { PeoplePicker, OptionPicker, SearchBox, Empty, Dialog, Avatar } from '../components/ui.jsx'

// Общая очередь: заявки без ответственного. Руководитель назначает людей.
export default function Queue() {
  const { me, version, types, nameOf, openTask, refresh, toast, newTask } = useApp()
  const [tasks, setTasks] = useState([])
  const [loading, setLoading] = useState(true)
  const [typeFilter, setTypeFilter] = useState('')
  const [search, setSearch] = useState('')
  const [tab, setTab] = useState('active')
  const [postpone, setPostpone] = useState(null)
  const isManager = me.role === 'manager'

  useEffect(() => {
    supabase
      .from('tasks')
      .select(TASK_FIELDS)
      .eq('in_queue', true)
      .in('status', ['new', 'postponed'])
      .is('bin', null)
      .order('created_at', { ascending: true })
      .limit(1000)
      .then(({ data, error }) => {
        setLoading(false)
        if (error) toast(error.message, true)
        else setTasks(data || [])
      })
  }, [version, toast])

  const update = async (id, patch) => {
    setTasks((l) => l.map((t) => (t.id === id ? { ...t, ...patch } : t)))
    const { error } = await supabase.from('tasks').update(patch).eq('id', id)
    if (error) toast(error.message, true)
    refresh()
  }

  const assign = async (task, ids) => {
    if (!ids.length) return
    const { error } = await supabase.from('task_assignees').insert(ids.map((u) => ({ task_id: task.id, user_id: u, assigned_by: me.id })))
    if (error) return toast(error.message, true)
    if (task.status === 'postponed') await supabase.from('tasks').update({ status: 'new', postponed_until: null }).eq('id', task.id)
    notify('assigned', task.id, { userIds: ids.filter((u) => u !== me.id) })
    setTasks((l) => l.filter((t) => t.id !== task.id))
    toast(`№${task.id} назначена: ${ids.map(nameOf).join(', ')}`)
    refresh()
  }

  const active = tasks.filter((t) => t.status === 'new')
  const postponed = tasks.filter((t) => t.status === 'postponed')
  const list = (tab === 'postponed' ? postponed : active).filter(
    (t) =>
      (!typeFilter || t.type_id === Number(typeFilter)) &&
      (!search || `${t.title} ${t.partner || ''} ${t.category || ''} ${t.id}`.toLowerCase().includes(search.toLowerCase()))
  )

  return (
    <div className="page">
      <div className="page-head">
        <h1>📥 Общая очередь</h1>
        <button className="btn primary hide-mobile" onClick={() => newTask({})}><Plus size={16} /> Новая задача</button>
      </div>
      <p className="page-sub">{isManager ? 'Новые заявки от команды. Назначьте ответственных — задача уйдёт им на доску.' : 'Заявки, которые ждут назначения руководителем.'}</p>
      <div className="views">
        <button className={tab === 'active' ? 'on' : ''} onClick={() => setTab('active')}>В очереди <span className="count">{active.length}</span></button>
        <button className={tab === 'postponed' ? 'on' : ''} onClick={() => setTab('postponed')}>Отложенные <span className="count">{postponed.length}</span></button>
      </div>
      <div className="toolbar">
        <SearchBox value={search} onChange={setSearch} placeholder="Поиск по очереди" />
        <span className="chip-btn">
          Тип:
          <select value={typeFilter} onChange={(e) => setTypeFilter(e.target.value)}>
            <option value="">все</option>
            {types.map((t) => (
              <option key={t.id} value={t.id}>{typeIcon(t)} {t.name}</option>
            ))}
          </select>
        </span>
      </div>
      <div className="table-wrap">
        <table className="tbl cards">
          <thead>
            <tr>
              <th style={{ width: 40 }}>#</th>
              <th>Задача</th>
              <th>Тип</th>
              <th>Приоритет</th>
              <th>Поступила</th>
              <th>Автор</th>
              {isManager && <th>Назначить</th>}
            </tr>
          </thead>
          <tbody>
            {list.map((t, i) => {
              const ty = types.find((x) => x.id === t.type_id)
              return (
                <tr key={t.id} onClick={(e) => !e.target.closest('.no-open') && openTask(t.id)}>
                  <td className="muted m-hide">{tab === 'postponed' ? '—' : i + 1}</td>
                  <td className="title-cell">
                    {typeIcon(ty)} {t.title}
                    <div className="small muted" style={{ fontWeight: 400 }}>
                      №{t.id}{t.partner ? ` · 🏬 ${t.partner}` : ''}{t.category ? ` · ${t.category}` : ''}
                      {t.due_date && ` · 📅 до ${fmtShort(t.due_date)}`}
                      {t.postponed_until && ` · вернуться ${fmtShort(t.postponed_until)}`}
                    </div>
                  </td>
                  <td>{ty && <span className={`pill c-${typeColor(ty)}`}>{ty.name}</span>}</td>
                  <td className="no-open">
                    <OptionPicker value={t.priority} disabled={!isManager} options={PRIORITIES.map((p) => ({ id: p.id, label: p.label, cls: `c-${PRIORITY_COLOR[p.id]}` }))} onChange={(v) => update(t.id, { priority: v })} />
                  </td>
                  <td className="nowrap muted small" title={fmtDateTime(t.created_at)}>{ago(t.created_at)}</td>
                  <td className="m-hide"><span className="row" style={{ gap: 6 }}><Avatar id={t.created_by} /> <span className="small">{nameOf(t.created_by)}</span></span></td>
                  {isManager && (
                    <td className="no-open">
                      <div className="row">
                        <AssignButton onAssign={(ids) => assign(t, ids)} />
                        {t.status === 'new' ? (
                          <button className="btn ghost sm" title="Отложить" onClick={() => setPostpone(t)}><Clock size={14} /> <span className="hide-mobile">Отложить</span></button>
                        ) : (
                          <button className="btn ghost sm" onClick={() => update(t.id, { status: 'new', postponed_until: null })}><Undo2 size={14} /> Вернуть</button>
                        )}
                      </div>
                    </td>
                  )}
                </tr>
              )
            })}
          </tbody>
        </table>
        {!list.length && !loading && (
          <Empty icon={tab === 'postponed' ? '🗂️' : '🎉'} title={tab === 'postponed' ? 'Отложенных нет' : 'Очередь пуста'}>
            {tab === 'postponed' ? '' : 'Все заявки разобраны.'}
          </Empty>
        )}
      </div>
      {postpone && <PostponeDialog task={postpone} onClose={() => setPostpone(null)} onSave={(d) => (update(postpone.id, { status: 'postponed', postponed_until: d || null }), setPostpone(null), toast('Отложено'))} />}
    </div>
  )
}

function AssignButton({ onAssign }) {
  const [ids, setIds] = useState([])
  return (
    <span className="row" style={{ gap: 6 }}>
      <span className="chip-btn" style={{ paddingRight: 4 }}>
        <UserPlus size={14} />
        <PeoplePicker value={ids} onChange={setIds} placeholder="Кому" />
      </span>
      {ids.length > 0 && <button className="btn primary sm" onClick={() => (onAssign(ids), setIds([]))}>Назначить</button>}
    </span>
  )
}

function PostponeDialog({ task, onClose, onSave }) {
  const [d, setD] = useState('')
  return (
    <Dialog title="Отложить заявку" onClose={onClose}>
      <div className="muted">«{task.title}»</div>
      <label className="field">
        Вернуться к ней (необязательно)
        <input type="date" value={d} onChange={(e) => setD(e.target.value)} />
      </label>
      <div className="row end">
        <button className="btn" onClick={onClose}>Отмена</button>
        <button className="btn primary" onClick={() => onSave(d)}>Отложить</button>
      </div>
    </Dialog>
  )
}
