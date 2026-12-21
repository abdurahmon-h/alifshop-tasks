import { useEffect, useMemo, useState } from 'react'
import { Plus, ArrowRight } from 'lucide-react'
import { supabase } from '../supabase.js'
import { useApp } from '../store.js'
import { STATUS_LABEL, typeIcon, fmtShort, isOverdue, ago } from '../constants.js'
import { fetchAnalytics, summarize, weekly, delta, DAY, startOfWeek, productsOf } from '../analytics.js'
import { Kpi, WeekBars } from '../components/charts.jsx'
import { Avatar, PersonLink } from '../components/ui.jsx'

const HISTORY = {
  created: () => 'создал(а)',
  status: (d) => `→ ${STATUS_LABEL[d.to] || d.to}`,
  assigned: (d, nameOf) => `назначил(а) ${nameOf(d.user_id)} на`,
  unassigned: (d, nameOf) => `снял(а) ${nameOf(d.user_id)} с`,
  returned_to_queue: () => 'вернул(а) в очередь',
  bin: (d) => (d.to === 'archive' ? 'убрал(а) в архив' : d.to === 'trash' ? 'удалил(а) в корзину' : 'восстановил(а)'),
}

const greeting = () => {
  const h = new Date().getHours()
  return h < 5 ? 'Доброй ночи' : h < 12 ? 'Доброе утро' : h < 18 ? 'Добрый день' : 'Добрый вечер'
}

// Главная: что важно сегодня, цифры недели и что происходит в команде
export default function Home() {
  const { me, types, typeOf, nameOf, openTask, newTask, go, version } = useApp()
  const [data, setData] = useState(null)
  const [feed, setFeed] = useState([])
  const [titles, setTitles] = useState({})

  useEffect(() => {
    fetchAnalytics().then(setData, () => setData({ tasks: [], products: new Map() }))
    ;(async () => {
      const [h, c] = await Promise.all([
        supabase.from('task_history').select('*').order('created_at', { ascending: false }).limit(30),
        supabase.from('task_comments').select('*').order('created_at', { ascending: false }).limit(15),
      ])
      const items = [
        ...(h.data || []).map((x) => ({ at: x.created_at, who: x.actor_id, task: x.task_id, kind: 'h', x })),
        ...(c.data || []).map((x) => ({ at: x.created_at, who: x.author_id, task: x.task_id, kind: 'c', x })),
      ].sort((a, b) => new Date(b.at) - new Date(a.at)).slice(0, 25)
      const ids = [...new Set(items.map((i) => i.task))]
      if (ids.length) {
        const { data: ts } = await supabase.from('tasks').select('id,title,type_id').in('id', ids)
        setTitles(Object.fromEntries((ts || []).map((t) => [t.id, t])))
      }
      setFeed(items)
    })()
  }, [version])

  const v = useMemo(() => {
    if (!data) return null
    const now = new Date(Date.now() + 60000)
    const wk = startOfWeek(new Date())
    const cur = summarize(data, types, wk, now)
    const prev = summarize(data, types, new Date(wk - 7 * DAY), new Date(now - 7 * DAY))
    const series = weekly(data, types, 10)
    const active = data.tasks.filter((t) => !t.in_queue && (t.status === 'new' || t.status === 'in_progress' || t.status === 'postponed'))
    const mine = active.filter((t) => t.task_assignees.some((a) => a.user_id === me.id))
      .sort((a, b) => (isOverdue(b) - isOverdue(a)) || (a.status === 'in_progress' ? -1 : 1) - (b.status === 'in_progress' ? -1 : 1) || (a.due_date || '9').localeCompare(b.due_date || '9'))
    const overdue = active.filter(isOverdue)
    const soon = active.filter((t) => t.due_date && !isOverdue(t) && new Date(t.due_date) - new Date() < 3 * DAY)
    const queue = data.tasks.filter((t) => t.in_queue && t.status === 'new').length
    const lb = new Map()
    cur.closed.forEach((t) => t.task_assignees.forEach((a) => {
      const e = lb.get(a.user_id) || { id: a.user_id, closed: 0, products: 0 }
      e.closed++
      e.products += productsOf(t, data.products, cur.productTypeIds)
      lb.set(a.user_id, e)
    }))
    return { cur, prev, series, mine, overdue, soon, queue, active, leaders: [...lb.values()].sort((a, b) => b.closed - a.closed).slice(0, 5) }
  }, [data, types, me.id])

  const first = me.full_name.split(' ')[0]
  const today = new Date().toLocaleDateString('ru-RU', { weekday: 'long', day: 'numeric', month: 'long' })

  return (
    <div className="page">
      <div className="hero">
        <div className="small" style={{ opacity: 0.85, textTransform: 'capitalize' }}>{today}</div>
        <h1>{greeting()}, {first} 👋</h1>
        <p>
          {v
            ? v.mine.length
              ? `У вас ${v.mine.length} ${plural(v.mine.length, 'задача', 'задачи', 'задач')} в работе${v.mine.filter(isOverdue).length ? `, из них просрочено ${v.mine.filter(isOverdue).length}` : ''}.`
              : 'На вас сейчас нет открытых задач — можно взять новую.'
            : 'Собираем данные…'}
        </p>
        {v && (
          <div className="hero-stats">
            <div><b>{v.cur.closed.length}</b>закрыто за неделю</div>
            <div><b>{v.cur.productsAdded}</b>товаров добавлено</div>
            <div><b>{v.queue}</b>ждут в очереди</div>
          </div>
        )}
        <div className="hero-actions">
          <button className="btn" onClick={() => newTask({})}><Plus size={16} /> Новая задача</button>
          <button className="btn" onClick={() => go('tasks')}>Доска <ArrowRight size={15} /></button>
        </div>
      </div>

      {v && (
        <div className="kpis">
          <Kpi icon="✅" color="var(--s3)" label="Закрыто за неделю" value={v.cur.closed.length} deltaPct={delta(v.cur.closed.length, v.prev.closed.length)} sub="к прошлой неделе" spark={v.series.map((w) => w.closed)} onClick={() => go('reports')} />
          <Kpi icon="🛍️" color="var(--s4)" label="Товаров добавлено" value={v.cur.productsAdded} deltaPct={delta(v.cur.productsAdded, v.prev.productsAdded)} sub="к прошлой неделе" spark={v.series.map((w) => w.products)} onClick={() => go('reports')} />
          <Kpi icon="🤝" color="var(--s2)" label="Новых партнёров" value={v.cur.newPartners.length} deltaPct={delta(v.cur.newPartners.length, v.prev.newPartners.length)} sub="за неделю" onClick={() => go('reports')} />
          <Kpi icon="⚡" color="var(--s1)" label="В работе у команды" value={v.active.filter((t) => t.status === 'in_progress').length} sub={`всего открыто ${v.active.length}`} onClick={() => go('tasks')} />
          <Kpi icon="📥" label="В очереди" value={v.queue} sub="ждут назначения" onClick={() => go('queue')} />
          <Kpi icon="🔥" label="Просрочено" value={v.overdue.length} sub={v.soon.length ? `срок в ближайшие 3 дня: ${v.soon.length}` : 'по команде'} />
        </div>
      )}

      <div className="panel-grid">
        <div className="card span-7">
          <div className="card-head"><h3>🎯 Мой фокус</h3><a className="small" href="#board">Все мои задачи</a></div>
          {v?.mine.slice(0, 8).map((t) => (
            <div key={t.id} className="mini-task" onClick={() => openTask(t.id)}>
              <span>{typeIcon(typeOf(t.type_id))}</span>
              <span className="grow">{t.title}</span>
              {isOverdue(t) ? <span className="pill c-red">просрочено</span> : t.due_date && <span className="pill c-gray">до {fmtShort(t.due_date)}</span>}
              <span className={`pill st-${t.status}`}><span className="dot" />{STATUS_LABEL[t.status]}</span>
            </div>
          ))}
          {v && !v.mine.length && (
            <div className="empty" style={{ padding: 24 }}>
              <div className="big">🌤️</div>Всё сделано. <a onClick={() => go('queue')}>Посмотреть очередь</a>
            </div>
          )}
        </div>
        <div className="card span-5">
          <div className="card-head"><h3>🏆 Лидеры недели</h3><span className="count">закрыто · товаров</span></div>
          {v?.leaders.map((l, i) => (
            <div key={l.id} className="leader">
              <span className="medal">{['🥇', '🥈', '🥉'][i] || <span className="faint small">{i + 1}</span>}</span>
              <Avatar id={l.id} />
              <span className="nm"><PersonLink id={l.id} /></span>
              <span className="vals"><span><b>{l.closed}</b></span><span>{l.products}</span></span>
            </div>
          ))}
          {v && !v.leaders.length && <div className="faint small">На этой неделе задачи ещё не закрывали. Первый закрывший — в топе 🙂</div>}
        </div>
        <div className="card span-7">
          <div className="card-head"><h3>📊 Неделя за неделей</h3><a className="small" href="#reports">Аналитика</a></div>
          {v && <WeekBars data={v.series} series={[{ key: 'created', label: 'Поступило', color: 'var(--s1)' }, { key: 'closed', label: 'Обработано', color: 'var(--s2)' }]} height={160} />}
        </div>
        <div className="card span-5">
          <div className="card-head"><h3>⚡ Что происходит</h3></div>
          <div style={{ maxHeight: 260, overflowY: 'auto' }}>
            {feed.map((f, i) => {
              const t = titles[f.task]
              return (
                <div key={i} className="feed-row">
                  {f.who ? <Avatar id={f.who} /> : <Avatar name="Система" />}
                  <div className="what">
                    <b>{f.who ? nameOf(f.who).split(' ')[0] : 'Система'}</b>{' '}
                    {f.kind === 'c' ? 'прокомментировал(а)' : (HISTORY[f.x.action] || (() => f.x.action))(f.x.details || {}, nameOf)}{' '}
                    {t && <a onClick={() => openTask(t.id)}>{typeIcon(typeOf(t.type_id))} {t.title}</a>}
                    {f.kind === 'c' && <div className="muted small" style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>«{f.x.body}»</div>}
                  </div>
                  <span className="faint small nowrap">{ago(f.at)}</span>
                </div>
              )
            })}
            {!feed.length && <div className="faint small">Пока тихо</div>}
          </div>
        </div>
      </div>
    </div>
  )
}

const plural = (n, a, b, c) => (n % 10 === 1 && n % 100 !== 11 ? a : n % 10 >= 2 && n % 10 <= 4 && (n % 100 < 10 || n % 100 >= 20) ? b : c)
