import { useEffect, useMemo, useState } from 'react'
import { Plus, CircleCheck, Timer, Inbox, FolderOpen, Clock, FileSpreadsheet } from 'lucide-react'
import { supabase } from '../supabase.js'
import { useApp, TASK_FIELDS } from '../store.js'
import { STATUS_VIEW, statusKey, typeIcon, isOverdue, fmtShort, fmtDateTime, ago, isCaseType } from '../constants.js'
import { Kpi, BarList } from '../components/charts.jsx'
import { fetchReminders, isDue } from '../lib/reminders.js'
import { ReminderTags } from '../components/Reminders.jsx'
import { Avatar, Empty, SearchBox, TypeMark, Select } from '../components/ui.jsx'

const DAY = 86400000
const isOpen = (t) => t.status !== 'done' && t.status !== 'not_done'
const FILTERS = [
  { id: 'open', label: 'Открытые' },
  { id: 'queue', label: 'Без ответственного' },
  { id: 'overdue', label: 'Просроченные' },
  { id: 'due', label: 'Пора заняться' },
  { id: 'closed', label: 'Закрытые' },
  { id: 'all', label: 'Все' },
]

// Проблемные кейсы и жалобы: мониторинг для ОРП и руководителя
export default function Cases() {
  const { types, version, nameOf, openTask, typeOf, newTask, toast } = useApp()
  const caseTypes = useMemo(() => types.filter(isCaseType), [types])
  const [tasks, setTasks] = useState([])
  const [rem, setRem] = useState(new Map())
  const [loading, setLoading] = useState(true)
  const [filter, setFilter] = useState('open')
  const [typeId, setTypeId] = useState('')
  const [search, setSearch] = useState('')

  useEffect(() => {
    if (!caseTypes.length) return setLoading(false)
    supabase
      .from('tasks')
      .select(TASK_FIELDS)
      .in('type_id', caseTypes.map((t) => t.id))
      .is('bin', null)
      .order('created_at', { ascending: false })
      .limit(1000)
      .then(({ data }) => (setTasks(data || []), setLoading(false)))
  }, [caseTypes, version])

  // таймеры меняют в открытом кейсе поверх списка: «version» тогда растёт
  useEffect(() => { fetchReminders('task_id').then(setRem).catch((e) => console.warn('reminders:', e.message)) }, [version])

  const stats = useMemo(() => {
    const now = Date.now()
    const open = tasks.filter(isOpen)
    const month = tasks.filter((t) => !isOpen(t) && t.closed_at && now - new Date(t.closed_at) < 30 * DAY)
    const hours = month.map((t) => (new Date(t.closed_at) - new Date(t.created_at)) / 3600000).filter((h) => h >= 0)
    const avg = hours.length ? hours.reduce((a, b) => a + b, 0) / hours.length : null
    const week = tasks.filter((t) => now - new Date(t.created_at) < 7 * DAY).length
    const byType = caseTypes.map((ct) => ({ label: `${ct.name}`, value: open.filter((t) => t.type_id === ct.id).length })).filter((x) => x.value)
    const partners = new Map()
    tasks.filter((t) => t.partner && now - new Date(t.created_at) < 90 * DAY).forEach((t) => partners.set(t.partner, (partners.get(t.partner) || 0) + 1))
    const byPartner = [...partners].map(([label, value]) => ({ label, value })).sort((a, b) => b.value - a.value).slice(0, 6)
    return {
      open: open.length,
      queue: open.filter((t) => t.in_queue).length,
      overdue: open.filter(isOverdue).length,
      closed30: month.length,
      avg,
      week,
      byType,
      byPartner,
    }
  }, [tasks, caseTypes])

  const list = tasks.filter((t) => {
    if (filter === 'open' && !isOpen(t)) return false
    if (filter === 'queue' && !(isOpen(t) && t.in_queue)) return false
    if (filter === 'overdue' && !(isOpen(t) && isOverdue(t))) return false
    if (filter === 'due' && !(isOpen(t) && (rem.get(t.id) || []).some(isDue))) return false
    if (filter === 'closed' && isOpen(t)) return false
    if (typeId && t.type_id !== Number(typeId)) return false
    if (search && !`${t.title} ${t.partner || ''} ${t.order_no || ''} ${t.contact || ''} ${t.id}`.toLowerCase().includes(search.toLowerCase())) return false
    return true
  })
  const create = () => newTask({ type_id: caseTypes[0]?.id })
  // Выгрузка в Excel: ровно то, что сейчас видно в списке (с фильтрами и поиском)
  const exportXlsx = async () => {
    const { default: writeXlsxFile } = await import('write-excel-file/browser')
    const B = (value) => ({ value, fontWeight: 'bold' })
    const d = (v) => (v ? { type: Date, value: new Date(v), format: 'dd.mm.yyyy' } : null)
    const rows = list.map((t) => {
      const days = Math.floor(((t.closed_at ? new Date(t.closed_at) : Date.now()) - new Date(t.created_at)) / DAY)
      return [
        { type: Number, value: t.id }, { value: typeOf(t.type_id)?.name || '' }, { value: t.title || '' }, { value: STATUS_VIEW[statusKey(t)] || '' },
        { value: t.task_assignees.map((a) => nameOf(a.user_id)).join(', ') || 'не назначен' }, { value: t.partner || '' }, { value: t.order_no || '' }, { value: t.contact || '' },
        d(t.created_at), d(t.due_date), d(t.closed_at), { type: Number, value: days }, { value: isOpen(t) && isOverdue(t) ? 'да' : '' },
        { value: [t.reason, t.reason_comment].filter(Boolean).join(': ') }, { value: t.description || '' },
      ]
    })
    const head = ['№', 'Тип', 'Кейс', 'Статус', 'Ответственный', 'Магазин / партнёр', 'Заказ', 'Контакт', 'Открыт', 'Срок', 'Закрыт', 'Дней', 'Просрочен', 'Причина', 'Описание'].map(B)
    const label = FILTERS.find((x) => x.id === filter)?.label || ''
    await writeXlsxFile([head, ...rows], { columns: [8, 20, 40, 14, 24, 22, 14, 18, 12, 12, 12, 7, 10, 30, 50].map((width) => ({ width })), stickyRowsCount: 1 })
      .toFile(`Кейсы и жалобы — ${label} ${new Date().toLocaleDateString('ru-RU')}.xlsx`)
  }
  const avgText = stats.avg == null ? '—' : stats.avg < 24 ? `${Math.round(stats.avg)} ч` : `${(stats.avg / 24).toFixed(1)} дн`

  return (
    <div className="page">
      <div className="page-head">
        <h1>Проблемные кейсы и жалобы</h1>
        <div className="row">
          <button className="btn hide-mobile" onClick={() => exportXlsx().catch((e) => toast(e.message, true))} disabled={!list.length} title="Выгрузить текущий список в Excel"><FileSpreadsheet size={16} /> Выгрузить в Excel</button>
          <button className="btn primary hide-mobile" onClick={create} disabled={!caseTypes.length}><Plus size={16} /> Новый кейс</button>
        </div>
      </div>
      <p className="page-sub">Все жалобы клиентов и партнёров, проблемы с заказами и возвраты в одном месте. Видно, кто ведёт кейс и сколько он открыт.</p>

      <div className="kpis">
        <Kpi icon={<span className="ib t-blue"><FolderOpen size={14} /></span>} label="Открыто" value={stats.open} sub={`новых за неделю: ${stats.week}`} onClick={() => setFilter('open')} />
        <Kpi icon={<span className="ib t-acc"><Inbox size={14} /></span>} label="Без ответственного" value={stats.queue} sub="ждут назначения" onClick={() => setFilter('queue')} />
        <Kpi icon={<span className="ib t-red"><Clock size={14} /></span>} label="Просрочено" value={stats.overdue} sub="срок уже прошёл" onClick={() => setFilter('overdue')} />
        <Kpi icon={<span className="ib t-green"><CircleCheck size={14} /></span>} label="Решено за 30 дней" value={stats.closed30} sub="закрытых кейсов" onClick={() => setFilter('closed')} />
        <Kpi icon={<span className="ib t-violet"><Timer size={14} /></span>} label="Среднее время решения" value={avgText} sub="за 30 дней" />
      </div>

      <div className="panel-grid">
        <div className="card span-6">
          <div className="card-head"><h3>Открытые по типам</h3></div>
          <BarList data={stats.byType} color="var(--s1)" empty="Открытых кейсов нет" />
        </div>
        <div className="card span-6">
          <div className="card-head"><h3>Чаще всего жалуются на</h3><span className="count">за 90 дней</span></div>
          <BarList data={stats.byPartner} color="var(--s2)" empty="Пока без магазинов" />
        </div>
      </div>

      <div className="toolbar" style={{ marginTop: 16 }}>
        <div className="row wrap" style={{ gap: 6 }}>
          {FILTERS.map((f) => (
            <button key={f.id} className={`chip-btn${filter === f.id ? ' on' : ''}`} onClick={() => setFilter(f.id)}>{f.label}</button>
          ))}
        </div>
        <Select value={typeId} onChange={setTypeId} options={[{ value: '', label: 'Все типы' }, ...caseTypes.map((t) => ({ value: t.id, label: t.name, mark: <TypeMark t={t} /> }))]} />
        <SearchBox value={search} onChange={setSearch} placeholder="Магазин, заказ, клиент, №" />
      </div>

      <div className="table-wrap">
        <table className="tbl cards">
          <thead>
            <tr>
              <th>Кейс</th>
              <th>Статус</th>
              <th>Ответственный</th>
              <th>Срок</th>
              <th>Открыт</th>
            </tr>
          </thead>
          <tbody>
            {list.map((t) => {
              const sk = statusKey(t)
              const days = Math.floor(((t.closed_at ? new Date(t.closed_at) : Date.now()) - new Date(t.created_at)) / DAY)
              return (
                <tr key={t.id} onClick={() => openTask(t.id)}>
                  <td className="title-cell">
                    <TypeMark t={typeOf(t.type_id)} /> {t.title}
                    <div className="small muted" style={{ fontWeight: 400 }}>
                      №{t.id} · {typeOf(t.type_id)?.name}
                      {t.partner ? ` · ${t.partner}` : ''}
                      {t.order_no ? ` · заказ ${t.order_no}` : ''}
                    </div>
                  </td>
                  <td>
                    <span className={`pill st-${sk}`}><span className="dot" />{STATUS_VIEW[sk]}</span>
                    {t.reason && <div className="small error-text">{t.reason}</div>}
                  </td>
                  <td>
                    {t.task_assignees.length ? (
                      <span className="row wrap" style={{ gap: 6 }}>
                        {t.task_assignees.map((a) => (
                          <span key={a.user_id} className="row small" style={{ gap: 4 }}><Avatar id={a.user_id} /> {nameOf(a.user_id)}</span>
                        ))}
                      </span>
                    ) : (
                      <span className="faint small">не назначен</span>
                    )}
                  </td>
                  <td className="nowrap small">
                    {t.due_date ? (isOpen(t) && isOverdue(t) ? <span className="pill c-red">просрочен {fmtShort(t.due_date)}</span> : fmtShort(t.due_date)) : !rem.get(t.id) && <span className="faint">—</span>}
                    {isOpen(t) && <ReminderTags list={rem.get(t.id)} />}
                  </td>
                  <td className="nowrap muted small" title={fmtDateTime(t.created_at)}>
                    {ago(t.created_at)}
                    {isOpen(t) && days >= 1 && <div className={days >= 3 ? 'error-text' : 'faint'}>{days} дн открыт</div>}
                  </td>
                </tr>
              )
            })}
          </tbody>
        </table>
        {!list.length && !loading && (
          <Empty  title={tasks.length ? 'По этому фильтру кейсов нет' : 'Кейсов и жалоб пока нет'}>
            <button className="btn primary" style={{ marginTop: 10 }} onClick={create}><Plus size={16} /> Создать кейс</button>
          </Empty>
        )}
      </div>
    </div>
  )
}
