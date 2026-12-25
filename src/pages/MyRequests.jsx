import { useEffect, useState } from 'react'
import { Plus } from 'lucide-react'
import { supabase } from '../supabase.js'
import { useApp, TASK_FIELDS } from '../store.js'
import { STATUS_VIEW, statusKey, typeIcon, ago, fmtDateTime } from '../constants.js'
import { RequestsInbox } from '../components/Requests.jsx'
import { Avatar, Empty, SearchBox, TypeMark } from '../components/ui.jsx'

export default function MyRequests() {
  const { me, version, nameOf, openTask, typeOf, go, newTask } = useApp()
  const [tasks, setTasks] = useState([])
  const [given, setGiven] = useState([]) // отдел по работе с партнёрами: задачи, которые я принял(а)
  const [loading, setLoading] = useState(true)
  const [search, setSearch] = useState('')

  useEffect(() => {
    supabase
      .from('tasks')
      .select(TASK_FIELDS)
      .eq('created_by', me.id)
      .eq('legacy', false)
      .is('bin', null)
      .order('created_at', { ascending: false })
      .limit(500)
      .then(({ data }) => (setTasks(data || []), setLoading(false)))
  }, [me.id, version])

  // у остальных ролей для этого есть «Мои задачи»
  useEffect(() => {
    if (me.role !== 'requester') return
    let live = true
    supabase.from('task_assignees').select('task_id').eq('user_id', me.id).then(async ({ data: links }) => {
      const { data } = await supabase.from('tasks').select(TASK_FIELDS).in('id', (links || []).map((l) => l.task_id).concat(-1))
        .in('status', ['new', 'in_progress', 'postponed']).is('bin', null).order('created_at', { ascending: false })
      if (live && data) setGiven(data)
    })
    return () => { live = false }
  }, [me.id, me.role, version])

  const list = tasks.filter((t) => !search || `${t.title} ${t.partner || ''} ${t.id}`.toLowerCase().includes(search.toLowerCase()))
  const create = () => (me.role === 'requester' ? go('new') : newTask({}))

  return (
    <div className="page">
      <div className="page-head">
        <h1>Мои заявки</h1>
        <button className="btn primary hide-mobile" onClick={create}><Plus size={16} /> {me.role === 'requester' ? 'Новая заявка' : 'Новая задача'}</button>
      </div>
      <p className="page-sub">Задачи, которые вы поставили. Здесь видно, кто их взял и чем всё закончилось.</p>
      <RequestsInbox />
      {given.length > 0 && (
        <section className="card rq-inbox">
          <div className="card-head"><h3>Вы выполняете <span className="count">{given.length}</span></h3></div>
          {given.map((t) => (
            <div key={t.id} className="rq-row" onClick={() => openTask(t.id)}>
              <Avatar id={t.created_by} />
              <div className="rq-main">
                <button className="link rq-title" onClick={(e) => (e.stopPropagation(), openTask(t.id))}><TypeMark t={typeOf(t.type_id)} /> {t.title}</button>
                <div className="small muted">№{t.id} · от {nameOf(t.created_by)}</div>
              </div>
              <span className={`pill st-${statusKey(t)}`}><span className="dot" />{STATUS_VIEW[statusKey(t)]}</span>
            </div>
          ))}
        </section>
      )}
      <div className="toolbar"><SearchBox value={search} onChange={setSearch} placeholder="Поиск по заявкам" /></div>
      <div className="table-wrap">
        <table className="tbl cards">
          <thead>
            <tr>
              <th>Задача</th>
              <th>Статус</th>
              <th>Исполнители</th>
              <th>Создана</th>
            </tr>
          </thead>
          <tbody>
            {list.map((t) => {
              const sk = statusKey(t)
              return (
                <tr key={t.id} onClick={() => openTask(t.id)}>
                  <td className="title-cell">
                    <TypeMark t={typeOf(t.type_id)} /> {t.title}
                    <div className="small muted" style={{ fontWeight: 400 }}>№{t.id} · {typeOf(t.type_id)?.name}{t.partner ? ` · ${t.partner}` : ''}</div>
                  </td>
                  <td>
                    <span className={`pill st-${sk}`}><span className="dot" />{STATUS_VIEW[sk]}</span>
                    {(t.reason || t.request_comment) && <div className="small error-text">{t.reason || t.request_comment}</div>}
                  </td>
                  <td>
                    {t.task_assignees.length ? (
                      <span className="row wrap" style={{ gap: 6 }}>
                        {t.task_assignees.map((a) => (
                          <span key={a.user_id} className="row small" style={{ gap: 4 }}><Avatar id={a.user_id} /> {nameOf(a.user_id)}</span>
                        ))}
                      </span>
                    ) : (
                      <span className="faint small">{t.request_state ? nameOf(t.request_to) : 'ещё не назначено'}</span>
                    )}
                  </td>
                  <td className="nowrap muted small" title={fmtDateTime(t.created_at)}>{ago(t.created_at)}</td>
                </tr>
              )
            })}
          </tbody>
        </table>
        {!list.length && !loading && (
          <Empty title="Заявок пока нет">
            <button className="btn primary" style={{ marginTop: 10 }} onClick={create}><Plus size={16} /> Создать первую</button>
          </Empty>
        )}
      </div>
    </div>
  )
}
