import { useEffect, useMemo, useState } from 'react'
import { Package, Handshake, Zap, Clock, Timer } from 'lucide-react'
import { supabase } from '../supabase.js'
import { useApp } from '../store.js'
import { isOverdue, ago, fmtShort } from '../constants.js'
import { fetchAnalytics, summarize, DAY, startOfWeek, productsOf, fmtHours } from '../analytics.js'
import { Sparkline } from '../components/charts.jsx'
import { Avatar, PersonLink } from '../components/ui.jsx'
import { RequestsInbox } from '../components/Requests.jsx'
import { monthStart, monthKey, MONTHS } from '../lib/points.js'

const PERIODS = [
  { id: 'week', label: 'Неделя' },
  { id: 'month', label: 'Месяц' },
  { id: 'quarter', label: 'Квартал' },
  { id: 'year', label: 'Год' },
]
const MONTHS_GEN = ['января', 'февраля', 'марта', 'апреля', 'мая', 'июня', 'июля', 'августа', 'сентября', 'октября', 'ноября', 'декабря']
const GROUP_COLOR = { 'Контент': 'var(--t-blue)', 'Партнёры': 'var(--t-green)', 'Жалобы': 'var(--t-red)', 'Категории': 'var(--t-violet)', 'Маркетинг': 'var(--t-orange)', 'Аналитика': 'var(--t-teal)', 'Менеджмент': 'var(--t-pink)', 'Общее': 'var(--faint)' }
const num = (n) => (n ?? 0).toLocaleString('ru-RU')

// Границы периода: начало, сейчас, и такой же отрезок в прошлом периоде
function bounds(kind, now = new Date()) {
  let from, prevFrom, step
  if (kind === 'week') { from = startOfWeek(now); prevFrom = new Date(from - 7 * DAY); step = 'day' }
  else if (kind === 'month') { from = monthStart(now); prevFrom = new Date(from.getFullYear(), from.getMonth() - 1, 1); step = 'day' }
  else if (kind === 'quarter') { from = new Date(now.getFullYear(), Math.floor(now.getMonth() / 3) * 3, 1); prevFrom = new Date(from.getFullYear(), from.getMonth() - 3, 1); step = 'week' }
  else { from = new Date(now.getFullYear(), 0, 1); prevFrom = new Date(from.getFullYear() - 1, 0, 1); step = 'month' }
  const to = new Date(now.getTime() + 60000)
  const prevTo = new Date(prevFrom.getTime() + (to - from))
  return { from, to, prevFrom, prevTo, step }
}
const periodLabel = (kind, from, now = new Date()) => {
  if (kind === 'week' || kind === 'month') return from.getMonth() === now.getMonth() ? `${from.getDate()}–${now.getDate()} ${MONTHS_GEN[now.getMonth()]}` : `${from.getDate()} ${MONTHS_GEN[from.getMonth()]} – ${now.getDate()} ${MONTHS_GEN[now.getMonth()]}`
  if (kind === 'quarter') return `${Math.floor(from.getMonth() / 3) + 1} квартал ${from.getFullYear()}`
  return `${from.getFullYear()} год`
}
const prevName = (kind, prevFrom) => (kind === 'week' ? 'прошлой неделе' : kind === 'month' ? MONTHS[prevFrom.getMonth()].replace(/ь$/, 'ю').replace(/й$/, 'ю').replace(/т$/, 'ту') : kind === 'quarter' ? 'прошлому кварталу' : 'прошлому году')
// Индекс корзины для даты: день, неделя или месяц от начала периода
const bucketOf = (d, from, step) => {
  if (step === 'day') return Math.floor((d - from) / DAY)
  if (step === 'week') return Math.floor((d - from) / (7 * DAY))
  return (d.getFullYear() - from.getFullYear()) * 12 + d.getMonth() - from.getMonth()
}
const bucketCount = (from, step) => {
  if (step === 'day') { const end = new Date(from); end.setMonth(end.getMonth() + (from.getDate() === 1 ? 1 : 0)); return from.getDate() === 1 ? Math.round((end - from) / DAY) : 7 }
  if (step === 'week') return 13
  return 12
}

function Delta({ now, prev, unit = '', invert, suffix = '' }) {
  if (prev == null) return null
  const d = now - prev
  if (!d) return <span className="delta flat">без изменений{suffix}</span>
  const good = invert ? d < 0 : d > 0
  return <span className={`delta ${good ? 'up' : 'down'}`}>{d > 0 ? '↑' : '↓'} {unit === '%' ? `${Math.abs(Math.round((d / (prev || 1)) * 100))}%` : `${num(Math.abs(d))}${unit}`}{suffix}</span>
}

// Линия: нарастающий итог по текущему периоду и пунктиром прошлый
function Line({ cur, prev, labels, h = 150 }) {
  const [hover, setHover] = useState(null)
  const w = 660, pad = 6, n = Math.max(cur.length, prev.length, 2)
  const max = Math.max(1, ...cur, ...prev)
  const x = (i) => pad + (i / (n - 1)) * (w - pad * 2)
  const y = (v) => h - 4 - (v / max) * (h - 14)
  const path = (arr) => arr.map((v, i) => `${i ? 'L' : 'M'}${x(i).toFixed(1)},${y(v).toFixed(1)}`).join('')
  return (
    <div className="hl-wrap" onMouseLeave={() => setHover(null)}
      onMouseMove={(e) => { const r = e.currentTarget.getBoundingClientRect(); setHover(Math.max(0, Math.min(n - 1, Math.round(((e.clientX - r.left) / r.width) * (n - 1))))) }}>
      <svg viewBox={`0 0 ${w} ${h}`} preserveAspectRatio="none" className="hl-svg" aria-label="Закрыто задач по дням">
        <path d={path(prev)} className="hl-prev" vectorEffect="non-scaling-stroke" />
        <path d={path(cur)} className="hl-cur" vectorEffect="non-scaling-stroke" />
        {hover != null && <line x1={x(hover)} x2={x(hover)} y1="0" y2={h} className="hl-x" vectorEffect="non-scaling-stroke" />}
      </svg>
      {hover != null && (
        <div className="hl-tip" style={{ left: `${(x(hover) / w) * 100}%` }}>
          <b>{labels[hover]}</b>
          <span>сейчас: {cur[hover] ?? '—'}</span>
          <span className="muted">раньше: {prev[hover] ?? '—'}</span>
        </div>
      )}
    </div>
  )
}

// Главная: название раздела, период, главная цифра и что требует внимания
export default function Home() {
  const { types, typeOf, openTask, go, version } = useApp()
  const [kind, setKind] = useState(() => localStorage.getItem('homePeriod') || 'month')
  const [data, setData] = useState(null)
  const [goals, setGoals] = useState([])
  useEffect(() => { fetchAnalytics().then(setData, () => setData({ tasks: [], products: new Map() })) }, [version])
  useEffect(() => { supabase.from('goals').select('*').eq('month', monthKey(monthStart())).eq('metric', 'tasks').then(({ data }) => setGoals(data || [])) }, [version])
  useEffect(() => localStorage.setItem('homePeriod', kind), [kind])

  const b = useMemo(() => bounds(kind), [kind])
  const v = useMemo(() => {
    if (!data) return null
    const { from, to, prevFrom, prevTo, step } = b
    const cur = summarize(data, types, from, to)
    const prev = summarize(data, types, prevFrom, prevTo)
    const prevFull = summarize(data, types, prevFrom, from)
    const n = step === 'day' && kind === 'week' ? 7 : bucketCount(from, step)
    const nowIdx = bucketOf(new Date(), from, step)
    const cumul = (list, start, limit) => {
      const arr = Array(n).fill(0)
      for (const t of list) { const i = bucketOf(new Date(t.closed_at || t.created_at), start, step); if (i >= 0 && i < n) arr[i]++ }
      let s = 0
      return arr.map((c) => (s += c)).slice(0, limit)
    }
    const perBucket = (list, start, val) => {
      const arr = Array(Math.min(n, nowIdx + 1)).fill(0)
      for (const t of list) { const i = bucketOf(new Date(t.closed_at || t.created_at), start, step); if (i >= 0 && i < arr.length) arr[i] += val(t) }
      return arr
    }
    const labels = Array.from({ length: n }, (_, i) => {
      const d = step === 'day' ? new Date(from.getTime() + i * DAY) : step === 'week' ? new Date(from.getTime() + i * 7 * DAY) : new Date(from.getFullYear(), from.getMonth() + i, 1)
      return step === 'month' ? MONTHS[d.getMonth()] : step === 'week' ? `неделя с ${fmtShort(d)}` : fmtShort(d)
    })
    // разбивка по группам типов
    const groupCount = (list) => { const m = new Map(); for (const t of list) { const g = typeOf(t.type_id)?.grp || 'Общее'; m.set(g, (m.get(g) || 0) + 1) } return m }
    const gc = groupCount(cur.done), gp = groupCount(prev.done)
    const groups = [...gc.entries()].sort((a, b2) => b2[1] - a[1]).slice(0, 4).map(([g, c]) => ({ g, c, p: gp.get(g) || 0 }))
    const active = data.tasks.filter((t) => !t.in_queue && ['new', 'in_progress', 'postponed'].includes(t.status))
    const overdue = active.filter(isOverdue).sort((a, b2) => a.due_date.localeCompare(b2.due_date))
    const weekAgo = new Date(Date.now() - 7 * DAY)
    const overdueWeekAgo = data.tasks.filter((t) => t.due_date && new Date(t.due_date + 'T23:59:59') < weekAgo && (!t.closed_at || new Date(t.closed_at) > weekAgo) && new Date(t.created_at) < weekAgo && !t.legacy).length
    const queue = data.tasks.filter((t) => t.in_queue && t.status === 'new').sort((a, b2) => new Date(b2.created_at) - new Date(a.created_at))
    // по людям
    const wk = startOfWeek(new Date()), lastWk = new Date(wk - 7 * DAY), ms = monthStart()
    const people = new Map()
    const row = (id) => { if (!people.has(id)) people.set(id, { id, closed: 0, products: 0, hours: [], week: 0, lastWeek: 0, month: 0 }); return people.get(id) }
    for (const t of data.tasks) {
      if (t.status !== 'done' || !t.closed_at || t.legacy) continue
      const c = new Date(t.closed_at)
      for (const a of t.task_assignees || []) {
        if (c >= from && c < to) {
          const r = row(a.user_id); r.closed++; r.products += productsOf(t, data.products, cur.productTypeIds)
          const hrs = (c - new Date(t.assigned_at || t.created_at)) / 36e5
          if (hrs >= 0 && hrs <= 90 * 24) r.hours.push(hrs)
        }
        if (c >= wk) row(a.user_id).week++
        else if (c >= lastWk) row(a.user_id).lastWeek++
        if (c >= ms) row(a.user_id).month++
      }
    }
    const rows = [...people.values()].filter((r) => r.closed).sort((a, b2) => b2.closed - a.closed).slice(0, 8)
    return {
      cur, prev, prevFull, groups, active, overdue, overdueWeekAgo, queue, rows, labels,
      line: { cur: cumul(cur.done, from, nowIdx + 1), prev: cumul(prevFull.done, prevFrom, n) },
      spark: { products: perBucket(cur.done, from, (t) => productsOf(t, data.products, cur.productTypeIds)), partners: perBucket(cur.newPartners.map((p) => ({ created_at: p.d })), from, () => 1) },
    }
  }, [data, types, b])

  const goalOf = (id) => goals.find((g) => g.user_id === id)?.target
  const pn = prevName(kind, b.prevFrom)

  return (
    <div className="page home2">
      <div className="page-head">
        <h1>Главная <span className="page-per">{periodLabel(kind, b.from)}</span></h1>
        <div className="seg">{PERIODS.map((p) => <button key={p.id} className={kind === p.id ? 'on' : ''} onClick={() => setKind(p.id)}>{p.label}</button>)}</div>
      </div>
      <RequestsInbox />
      {!v ? <div className="card muted">Загружаю…</div> : (
        <>
          <div className="dash-grid top">
            <section className="card hero-card">
              <div className="hc-label">Задач закрыто командой</div>
              <div className="hc-row">
                <span className="hc-big">{num(v.cur.done.length)}</span>
                <Delta now={v.cur.done.length} prev={v.prev.done.length} unit="%" suffix={` к ${pn}`} />
              </div>
              <Line cur={v.line.cur} prev={v.line.prev} labels={v.labels} />
              <div className="hc-legend"><span><i />{PERIODS.find((p) => p.id === kind).label.toLowerCase()} сейчас</span><span><i className="pv" />прошлый период</span></div>
              {v.groups.length > 0 && (
                <div className="hc-split">
                  {v.groups.map((g) => (
                    <div key={g.g}>
                      <span className="hc-t"><span className="dot" style={{ background: GROUP_COLOR[g.g] || 'var(--faint)' }} />{g.g}</span>
                      <b>{num(g.c)}</b>
                      <Delta now={g.c} prev={g.p} />
                    </div>
                  ))}
                </div>
              )}
            </section>
            <div className="minis">
              <section className="card mini" onClick={() => go('reports')}>
                <span className="mk"><span className="ib t-blue"><Package size={14} /></span>Товаров добавлено</span>
                <b>{num(v.cur.productsAdded)}</b>
                <Delta now={v.cur.productsAdded} prev={v.prev.productsAdded} unit="%" />
                <Sparkline values={v.spark.products} color="var(--t-blue)" />
              </section>
              <section className="card mini" onClick={() => go('reports')}>
                <span className="mk"><span className="ib t-green"><Handshake size={14} /></span>Новых партнёров</span>
                <b>{num(v.cur.newPartners.length)}</b>
                <Delta now={v.cur.newPartners.length} prev={v.prev.newPartners.length} />
                <Sparkline values={v.spark.partners} color="var(--t-green)" />
              </section>
              <section className="card mini" onClick={() => go('tasks')}>
                <span className="mk"><span className="ib t-acc"><Zap size={14} /></span>В работе</span>
                <b>{num(v.active.filter((t) => t.status === 'in_progress').length)}</b>
                <span className="delta flat">{num(v.queue.length)} ждут в очереди</span>
              </section>
              <section className="card mini" onClick={() => go('tasks')}>
                <span className="mk"><span className="ib t-red"><Clock size={14} /></span>Просрочено</span>
                <b className={v.overdue.length ? 'error-text' : ''}>{num(v.overdue.length)}</b>
                <Delta now={v.overdue.length} prev={v.overdueWeekAgo} invert suffix=" за неделю" />
              </section>
              <section className="card mini wide">
                <div style={{ flex: 1 }}>
                  <span className="mk"><span className="ib t-violet"><Timer size={14} /></span>Среднее время до закрытия</span>
                  <div className="row" style={{ gap: 8, alignItems: 'baseline', marginTop: 6 }}>
                    <b style={{ margin: 0 }}>{fmtHours(v.cur.avgHours)}</b>
                    {v.cur.avgHours != null && v.prev.avgHours != null && Math.abs(v.cur.avgHours - v.prev.avgHours) >= 0.1 && (
                      <span className={`delta ${v.cur.avgHours < v.prev.avgHours ? 'up' : 'down'}`}>{v.cur.avgHours < v.prev.avgHours ? '↓' : '↑'} {fmtHours(Math.abs(v.cur.avgHours - v.prev.avgHours))}</span>
                    )}
                  </div>
                </div>
              </section>
            </div>
          </div>

          <div className="dash-grid">
            <section className="card">
              <div className="card-head"><h3>Кто сколько сделал</h3><a onClick={() => go('motivation')}>KPI и награды →</a></div>
              {v.rows.length ? (
                <table className="tbl lb">
                  <thead><tr><th>Сотрудник</th><th className="r">Закрыто</th><th className="r hide-mobile">Товаров</th><th className="r hide-mobile">Ср. время</th><th style={{ width: '24%' }}>План месяца</th><th className="r hide-mobile">Неделя</th></tr></thead>
                  <tbody>{v.rows.map((r) => {
                    const g = goalOf(r.id), p = g ? Math.min(100, Math.round((r.month / g) * 100)) : null
                    return (
                      <tr key={r.id}>
                        <td><span className="row" style={{ gap: 8 }}><Avatar id={r.id} /><PersonLink id={r.id} /></span></td>
                        <td className="r"><b>{r.closed}</b></td>
                        <td className="r hide-mobile">{num(r.products)}</td>
                        <td className="r hide-mobile muted">{fmtHours(r.hours.length ? r.hours.reduce((a, c) => a + c, 0) / r.hours.length : null)}</td>
                        <td>{p != null ? <div className="kc"><div className={`pbar ${p >= 90 ? 'ok' : p < 50 ? 'warn' : ''}`}><span style={{ width: `${p}%` }} /></div><b>{p}%</b></div> : <span className="faint small">не задан</span>}</td>
                        <td className="r hide-mobile"><Delta now={r.week} prev={r.lastWeek} /></td>
                      </tr>
                    )
                  })}</tbody>
                </table>
              ) : <p className="muted small">За этот период задачи ещё не закрывали.</p>}
            </section>
            <section className="card">
              <div className="card-head"><h3>Требует внимания</h3>{v.overdue.length > 0 && <span className="pill c-red">{v.overdue.length} просрочено</span>}</div>
              <div className="list2">
                {v.overdue.slice(0, 5).map((t) => (
                  <div key={t.id} onClick={() => openTask(t.id)}>
                    {t.task_assignees?.[0] ? <Avatar id={t.task_assignees[0].user_id} /> : <span className="dot" style={{ background: 'var(--faint)' }} />}
                    <span className="lt">{t.title}</span>
                    <span className="lm error-text">{fmtShort(t.due_date)}</span>
                  </div>
                ))}
                {!v.overdue.length && <p className="muted small">Просроченных задач нет.</p>}
              </div>
              <div className="card-head" style={{ marginTop: 18 }}><h3>Очередь</h3><a onClick={() => go('queue')}>{v.queue.length} без ответственного →</a></div>
              <div className="list2">
                {v.queue.slice(0, 4).map((t) => (
                  <div key={t.id} onClick={() => openTask(t.id)}>
                    <span className="dot" style={{ background: GROUP_COLOR[typeOf(t.type_id)?.grp] || 'var(--faint)' }} />
                    <span className="lt">{t.title}</span>
                    <span className="lm">{ago(t.created_at)}</span>
                  </div>
                ))}
                {!v.queue.length && <p className="muted small">Очередь пуста.</p>}
              </div>
            </section>
          </div>
        </>
      )}
    </div>
  )
}
