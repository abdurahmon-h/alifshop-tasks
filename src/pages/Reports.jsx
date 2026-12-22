import { Store, CircleCheck, Timer, Handshake, Package, Target } from 'lucide-react'
import { useEffect, useMemo, useState } from 'react'
import { useApp } from '../store.js'
import { typeIcon, typeColor } from '../constants.js'
import { fetchAnalytics, summarize, weekly, productsOf, fmtHours, delta, normPartner, DAY } from '../analytics.js'
import { Kpi, WeekBars, BarList } from '../components/charts.jsx'
import { Avatar } from '../components/ui.jsx'

const PERIODS = [
  { id: 7, label: 'Неделя' },
  { id: 30, label: 'Месяц' },
  { id: 90, label: 'Квартал' },
  { id: 365, label: 'Год' },
  { id: 0, label: 'Всё время' },
]

// Аналитика: сколько задач обработано, товаров добавлено, партнёров привлечено
export default function Reports() {
  const { types, teams, members, profiles, nameOf, version } = useApp()
  const [data, setData] = useState(null)
  const [error, setError] = useState('')
  const [days, setDays] = useState(30)
  const [teamId, setTeamId] = useState('')

  useEffect(() => {
    fetchAnalytics().then(setData, (e) => setError(e.message))
  }, [version])

  const view = useMemo(() => {
    if (!data) return null
    const people = teamId ? new Set(members.filter((m) => m.team_id === Number(teamId)).map((m) => m.user_id)) : null
    const tasks = people ? data.tasks.filter((t) => t.team_id === Number(teamId) || t.task_assignees.some((a) => people.has(a.user_id))) : data.tasks
    const d = { ...data, tasks }
    const now = new Date(Date.now() + 60000)
    const first = tasks.reduce((m, t) => Math.min(m, new Date(t.created_at)), Date.now())
    const from = days ? new Date(now - days * DAY) : new Date(first)
    const span = now - from
    const cur = summarize(d, types, from, now)
    const prev = days ? summarize(d, types, new Date(from - span), from) : null
    const weeks = Math.min(52, Math.max(8, Math.ceil(span / (7 * DAY))))
    const series = weekly(d, types, weeks)

    // рейтинг: сотрудники и имена из старой таблицы
    const board = new Map()
    const add = (key, name, id, t, prods) => {
      if (!board.has(key)) board.set(key, { key, name, id, closed: 0, done: 0, products: 0, hours: [] })
      const b = board.get(key)
      b.closed++
      if (t.status === 'done') b.done++
      b.products += prods
      if (t.closed_at && t.assigned_at && !t.legacy) b.hours.push((new Date(t.closed_at) - new Date(t.assigned_at)) / 36e5)
    }
    for (const t of cur.closed) {
      const prods = productsOf(t, data.products, cur.productTypeIds)
      if (t.task_assignees.length) t.task_assignees.forEach((a) => add(a.user_id, nameOf(a.user_id), a.user_id, t, prods))
      else if (t.legacy_assignee) {
        const match = profiles.find((p) => normPartner(p.full_name) === normPartner(t.legacy_assignee) || normPartner(p.full_name).split(' ')[0] === normPartner(t.legacy_assignee).split(' ')[0])
        add(match ? match.id : 'l:' + normPartner(t.legacy_assignee), match ? match.full_name : t.legacy_assignee, match?.id, t, prods)
      }
    }
    const leaders = [...board.values()].sort((a, b) => b.closed - a.closed)

    const count = (list, keyFn) => {
      const m = new Map()
      list.forEach((t) => {
        const k = keyFn(t)
        if (k != null) m.set(k, (m.get(k) || 0) + 1)
      })
      return m
    }
    const byType = [...count(cur.closed, (t) => t.type_id)].map(([id, v]) => {
      const ty = types.find((x) => x.id === id)
      return { label: `${ty?.name || 'Без типа'}`, value: v, cls: `c-${typeColor(ty)}` }
    }).sort((a, b) => b.value - a.value)
    const byTeam = teams.map((tm) => {
      const ids = new Set(members.filter((m) => m.team_id === tm.id).map((m) => m.user_id))
      return { label: tm.name, value: cur.closed.filter((t) => t.team_id === tm.id || t.task_assignees.some((a) => ids.has(a.user_id))).length }
    }).filter((x) => x.value).sort((a, b) => b.value - a.value)
    const partnerProducts = new Map()
    cur.done.forEach((t) => {
      const p = normPartner(t.partner)
      if (!p) return
      const e = partnerProducts.get(p) || { label: t.partner, value: 0 }
      e.value += productsOf(t, data.products, cur.productTypeIds)
      partnerProducts.set(p, e)
    })
    const topPartners = [...partnerProducts.values()].filter((x) => x.value).sort((a, b) => b.value - a.value).slice(0, 10)
    const reasons = [...count(cur.closed.filter((t) => t.status === 'not_done'), (t) => t.reason || 'Без причины')].map(([label, value]) => ({ label, value })).sort((a, b) => b.value - a.value)
    const queueNow = tasks.filter((t) => t.in_queue && t.status === 'new').length
    return { cur, prev, series, leaders, byType, byTeam, topPartners, reasons, queueNow }
  }, [data, days, teamId, types, teams, members, profiles, nameOf])

  if (error) return <div className="page"><div className="error">{error}</div></div>
  if (!view) return <div className="page"><div className="page-head"><h1>Аналитика</h1></div><div className="empty">Считаем…</div></div>
  const { cur, prev, series } = view
  const sp = (k) => series.slice(-8).map((w) => w[k])
  const pl = days ? 'к прошлому периоду' : 'за всё время'

  return (
    <div className="page">
      <div className="page-head">
        <h1>Аналитика</h1>
        {teams.length > 0 && (
          <span className="chip-btn">
            Команда:
            <select value={teamId} onChange={(e) => setTeamId(e.target.value)}>
              <option value="">все</option>
              {teams.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
            </select>
          </span>
        )}
        <div className="theme-switch">
          {PERIODS.map((p) => (
            <button key={p.id} className={days === p.id ? 'on' : ''} onClick={() => setDays(p.id)}>{p.label}</button>
          ))}
        </div>
      </div>
      <p className="page-sub">Учитываются и новые задачи, и 2,7 тыс. строк из старой Google-таблицы. Товары считаются по отметкам «добавлен», а если их нет — по количеству моделей.</p>

      <div className="kpis">
        <Kpi icon={<span className="ib t-green"><CircleCheck size={14} /></span>} label="Обработано задач" value={cur.closed.length} deltaPct={prev ? delta(cur.closed.length, prev.closed.length) : null} sub={pl} spark={sp('closed')} />
        <Kpi icon={<span className="ib t-blue"><Package size={14} /></span>} label="Товаров добавлено" value={cur.productsAdded.toLocaleString('ru-RU')} deltaPct={prev ? delta(cur.productsAdded, prev.productsAdded) : null} sub={pl} spark={sp('products')} />
        <Kpi icon={<span className="ib t-green"><Handshake size={14} /></span>} label="Новых партнёров" value={cur.newPartners.length} deltaPct={prev ? delta(cur.newPartners.length, prev.newPartners.length) : null} sub={cur.onboarded ? `подключений: ${cur.onboarded}` : 'первая задача в периоде'} />
        <Kpi icon={<span className="ib t-orange"><Store size={14} /></span>} label="Партнёров обслужено" value={cur.served} deltaPct={prev ? delta(cur.served, prev.served) : null} sub="с закрытыми задачами" />
        <Kpi icon={<span className="ib t-violet"><Timer size={14} /></span>} label="Среднее время" value={fmtHours(cur.avgHours)} sub="от назначения до закрытия" />
        <Kpi icon={<span className="ib t-violet"><Target size={14} /></span>} label="Успешно закрыто" value={cur.donePct == null ? '—' : `${cur.donePct}%`} sub={cur.onTimePct == null ? `в очереди сейчас: ${view.queueNow}` : `в срок: ${cur.onTimePct}%`} />
      </div>

      <div className="panel-grid">
        <div className="card span-8">
          <div className="card-head"><h3>Динамика по неделям</h3></div>
          <WeekBars data={series} series={[{ key: 'created', label: 'Поступило', color: 'var(--s1)' }, { key: 'closed', label: 'Обработано', color: 'var(--s2)' }]} />
        </div>
        <div className="card span-4">
          <div className="card-head"><h3>Рейтинг команды</h3><span className="count">закрыто · товаров</span></div>
          {view.leaders.slice(0, 8).map((l, i) => (
            <div key={l.key} className="leader">
              <span className="medal"><span className="faint small">{i + 1}</span></span>
              <Avatar id={l.id || l.name} name={l.name} />
              <span className="nm">{l.name}</span>
              <span className="vals"><span><b>{l.closed}</b></span><span>{l.products}</span></span>
            </div>
          ))}
          {!view.leaders.length && <div className="faint small">Нет закрытых задач за период</div>}
        </div>
        <div className="card span-8">
          <div className="card-head"><h3>Добавлено товаров по неделям</h3><span className="count">всего {cur.productsAdded.toLocaleString('ru-RU')}</span></div>
          <WeekBars data={series} series={[{ key: 'products', label: 'Товаров', color: 'var(--s4)' }]} height={150} />
        </div>
        <div className="card span-4">
          <div className="card-head"><h3>Новые партнёры</h3><span className="count">{cur.newPartners.length}</span></div>
          <div style={{ maxHeight: 210, overflowY: 'auto' }}>
            {cur.newPartners.sort((a, b) => b.d - a.d).slice(0, 40).map((p) => (
              <div key={p.name + p.d} className="mini-task" style={{ cursor: 'default' }}>
                <span className="dot" style={{ background: 'var(--t-green)' }} /><span className="grow">{p.name}</span><span className="faint small">{p.d.toLocaleDateString('ru-RU', { day: 'numeric', month: 'short' })}</span>
              </div>
            ))}
            {!cur.newPartners.length && <div className="faint small">Новых партнёров за период нет</div>}
          </div>
        </div>
        <div className="card span-6">
          <div className="card-head"><h3>Обработано по типам</h3></div>
          <BarList data={view.byType} />
        </div>
        <div className="card span-6">
          <div className="card-head"><h3>Топ партнёров по товарам</h3></div>
          <BarList data={view.topPartners} color="var(--s4)" />
        </div>
        <div className="card span-12 table-wrap">
          <div className="card-head"><h3>Сотрудники подробно</h3></div>
          <table className="tbl static">
            <thead>
              <tr><th>Сотрудник</th><th>Обработано</th><th>Завершено</th><th>Не завершено</th><th>Товаров</th><th>Среднее время</th></tr>
            </thead>
            <tbody>
              {view.leaders.map((l) => (
                <tr key={l.key}>
                  <td><span className="row"><Avatar id={l.id || l.name} name={l.name} /> {l.name}{!l.id && <span className="faint small">из старой таблицы</span>}</span></td>
                  <td><b>{l.closed}</b></td>
                  <td>{l.done}</td>
                  <td>{l.closed - l.done}</td>
                  <td>{l.products}</td>
                  <td>{fmtHours(l.hours.length ? l.hours.reduce((a, b) => a + b, 0) / l.hours.length : null)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {view.byTeam.length > 0 && (
          <div className="card span-6">
            <div className="card-head"><h3>По командам</h3></div>
            <BarList data={view.byTeam} color="var(--s1)" />
          </div>
        )}
        <div className={`card ${view.byTeam.length ? 'span-6' : 'span-12'}`}>
          <div className="card-head"><h3>Причины «Не завершена»</h3></div>
          <BarList data={view.reasons} color="var(--s2)" empty="Все задачи за период завершены" />
        </div>
      </div>
    </div>
  )
}
