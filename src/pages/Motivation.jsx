import { useEffect, useMemo, useState } from 'react'
import { ChevronLeft, ChevronRight, Pencil, Heart, Star, Package, ShieldCheck, Zap, Handshake, Flame, LifeBuoy, Trophy, Medal, HeartHandshake } from 'lucide-react'
import { supabase } from '../supabase.js'
import { useApp } from '../store.js'
import { fetchAnalytics, DAY } from '../analytics.js'
import { RULES, BADGES, scoreboard, teamDone, forecast, badgesFor, monthStart, addMonths, monthKey, MONTHS } from '../lib/points.js'
import { Avatar, Dialog, PersonLink, RankTag } from '../components/ui.jsx'

const ICONS = { Star, Package, ShieldCheck, Zap, Handshake, Flame, LifeBuoy, Trophy, Medal, HeartHandshake }
const METRICS = [
  { id: 'tasks', label: 'Задач завершить' },
  { id: 'products', label: 'Товаров добавить' },
  { id: 'partners', label: 'Партнёров подключить' },
  { id: 'ontime', label: 'В срок, %' },
]
const num = (n) => (n ?? 0).toLocaleString('ru-RU')
const pct = (v, t) => (t ? Math.min(100, Math.round((v / t) * 100)) : 0)

export default function Motivation() {
  const { me, profiles, types, toast, version, refresh } = useApp()
  const isManager = me.role === 'manager'
  const [month, setMonth] = useState(() => monthStart())
  const [data, setData] = useState(null)
  const [goals, setGoals] = useState([])
  const [kudos, setKudos] = useState([])
  const [kudosGot, setKudosGot] = useState(0)
  const [editGoals, setEditGoals] = useState(false)
  const [askKudos, setAskKudos] = useState(false)
  const from = month, to = addMonths(month, 1)
  const isCurrent = monthKey(month) === monthKey(monthStart())
  const staff = profiles.filter((p) => p.active && !p.deleted_at && p.role !== 'requester')

  useEffect(() => { fetchAnalytics().then(setData).catch((e) => toast(e.message)) }, [version])
  useEffect(() => {
    supabase.from('goals').select('*').eq('month', monthKey(month)).then(({ data }) => setGoals(data || []))
  }, [month, version])
  useEffect(() => {
    supabase.from('kudos').select('*').order('created_at', { ascending: false }).limit(8).then(({ data }) => setKudos(data || []))
  }, [version])
  useEffect(() => {
    supabase.from('kudos').select('id', { count: 'exact', head: true }).eq('to_id', me.id).then(({ count }) => setKudosGot(count || 0))
  }, [version, me.id])

  const goal = (metric, userId = null) => goals.find((g) => g.metric === metric && (g.user_id || null) === userId)?.target
  const v = useMemo(() => {
    if (!data) return null
    const board = scoreboard(data, types, from, to)
    const ids = new Set(board.map((r) => r.id))
    const rows = [...board, ...staff.filter((p) => !ids.has(p.id)).map((p) => ({ id: p.id, points: 0, done: 0, products: 0, partners: 0, onTimePct: null }))]
      .filter((r) => staff.some((p) => p.id === r.id))
    const prevBoard = scoreboard(data, types, addMonths(from, -1), from)
    // место неделю назад — чтобы показать движение в рейтинге
    const weekAgo = new Date(Math.min(Date.now(), to) - 7 * DAY)
    const before = weekAgo > from ? scoreboard(data, types, from, weekAgo).map((r) => r.id) : []
    const team = teamDone(data, types, from, to)
    const thisWeek = new Date(Date.now() - ((new Date().getDay() + 6) % 7) * DAY); thisWeek.setHours(0, 0, 0, 0)
    const taken = data.tasks.filter((t) => t.assigned_at && new Date(t.assigned_at) >= thisWeek).length
    const queue = data.tasks.filter((t) => t.in_queue && t.status === 'new').length
    return { rows, team, prevLeader: prevBoard[0], before, taken, queue, mine: badgesFor(me.id, data, types, new Date(), kudosGot) }
  }, [data, types, month, staff.length, kudosGot])

  const myRow = v?.rows.find((r) => r.id === me.id)
  const myPlace = v ? v.rows.findIndex((r) => r.id === me.id) + 1 : 0
  const leader = v?.rows[0]
  const moved = (id, i) => {
    if (!v?.before.length) return 0
    const was = v.before.indexOf(id)
    return was < 0 ? 0 : was - i
  }
  const tGoal = goal('tasks')
  const fc = v && isCurrent ? forecast(v.team.tasks, from, to) : null

  return (
    <div className="page mot">
      <div className="page-head">
        <h1>KPI и награды <span className="page-per">{MONTHS[month.getMonth()]} {month.getFullYear()}</span></h1>
        <div className="row" style={{ gap: 6 }}>
          <button className="btn icon sm" title="Прошлый месяц" onClick={() => setMonth(addMonths(month, -1))}><ChevronLeft size={16} /></button>
          <button className={`btn sm${isCurrent ? ' on' : ''}`} onClick={() => setMonth(monthStart())}>Этот месяц</button>
          <button className="btn icon sm" title="Следующий месяц" disabled={isCurrent} onClick={() => setMonth(addMonths(month, 1))}><ChevronRight size={16} /></button>
          {isManager && <button className="btn sm" onClick={() => setEditGoals(true)}><Pencil size={14} /> План</button>}
        </div>
      </div>
      {!v ? <div className="card muted">Считаю очки…</div> : (
        <>
          <div className="dash-grid top">
            <section className="card hero-card">
              <div className="hc-label">План команды на {MONTHS[month.getMonth()]}</div>
              <div className="hc-row">
                <span className="hc-big">{num(v.team.tasks)}</span>
                {tGoal ? <span className="hc-of">/ {num(tGoal)} задач</span> : <span className="hc-of">задач завершено</span>}
                <span className="grow" />
                {tGoal && fc != null && <span className={`delta ${fc >= tGoal ? 'up' : 'down'}`}>прогноз {num(fc)} · {fc >= tGoal ? 'план будет выполнен' : `не хватает ${num(tGoal - fc)}`}</span>}
              </div>
              {tGoal ? (
                <>
                  <div className="pbar thick ink"><span style={{ width: `${pct(v.team.tasks, tGoal)}%` }} /></div>
                  <div className="pbar-marks"><span>0</span><span>{pct(v.team.tasks, tGoal)}%</span><span>{num(tGoal)}</span></div>
                </>
              ) : isManager ? <button className="btn sm" style={{ marginTop: 8 }} onClick={() => setEditGoals(true)}>Задать план на месяц</button> : <div className="hc-label">План на месяц ещё не задан</div>}
              <div className="hc-split three">
                {[['Товаров', v.team.products, goal('products')], ['Партнёров', v.team.partners, goal('partners')], ['В срок', v.team.ontime, goal('ontime'), '%']].map(([l, val, g, suf = '']) => (
                  <div key={l}>
                    <span className="hc-label">{l}</span>
                    <b>{val == null ? '—' : `${num(val)}${suf}`}{g ? <small> / {num(g)}{suf}</small> : null}</b>
                    {g ? <div className="pbar ink"><span style={{ width: `${pct(val || 0, g)}%` }} /></div> : null}
                  </div>
                ))}
              </div>
            </section>
            <section className="card">
              <div className="card-head"><h3>Мой результат</h3></div>
              {myRow ? (
                <>
                  <div className="me-row">
                    <Avatar id={me.id} lg />
                    <div><div className="me-place">#{myPlace}{moved(me.id, myPlace - 1) > 0 && <span className="delta up"> ↑ {moved(me.id, myPlace - 1)} за неделю</span>}{moved(me.id, myPlace - 1) < 0 && <span className="delta down"> ↓ {-moved(me.id, myPlace - 1)} за неделю</span>}</div>
                      <div className="muted">{num(myRow.points)} очков</div></div>
                  </div>
                  <div className="stack">
                    {[['Личный план: задачи', myRow.done, goal('tasks', me.id)], ['Личный план: товары', myRow.products, goal('products', me.id)]].map(([l, val, g]) => (
                      <div key={l}>
                        <div className="kv"><span className="muted">{l}</span><b>{num(val)}{g ? ` / ${num(g)}` : ''}</b></div>
                        {g ? <div className="pbar"><span style={{ width: `${pct(val, g)}%` }} /></div> : <div className="faint small">План не задан</div>}
                      </div>
                    ))}
                    <div className="kv"><span className="muted">Дней без просрочек</span><b>{v.mine.cleanDays}</b></div>
                    <div className="kv"><span className="muted">Серия рабочих дней</span><b>{v.mine.streak}</b></div>
                    {myPlace > 1 && leader && <div className="kv"><span className="muted">До первого места</span><b>{num(leader.points - myRow.points)} очков</b></div>}
                  </div>
                </>
              ) : <p className="muted">Рейтинг считается для исполнителей и руководителей.</p>}
            </section>
          </div>

          <div className="dash-grid">
            <section className="card awards">
              <div className="card-head"><h3>Мои награды</h3><span className="muted small">получено {v.mine.got.size} из {BADGES.length}</span></div>
              <div className="badges">{BADGES.map((b) => { const I = ICONS[b.icon]; const has = v.mine.got.has(b.id); const pr = v.mine.progress[b.id]; return (
                <div key={b.id} className={`badge-card c-${b.color}${has ? ' got' : ''}`} title={b.hint}>
                  <span className="bi"><I size={20} /></span>
                  <div className="bt">
                    <b>{b.title}</b>
                    <span>{b.hint}</span>
                    {has ? <span className="bdone">Получено</span> : pr ? (
                      <><div className="pbar"><span style={{ width: `${Math.round((pr[0] / pr[1]) * 100)}%` }} /></div><span className="bprog">{num(pr[0])} из {num(pr[1])} {pr[2]}</span></>
                    ) : <span className="bprog">по итогам периода</span>}
                  </div>
                </div>
              ) })}</div>
              {v.prevLeader && <p className="muted small" style={{ margin: '12px 0 0' }}>Сотрудник прошлого месяца: <PersonLink id={v.prevLeader.id} />, {num(v.prevLeader.points)} очков.</p>}
            </section>
            <div className="stack-col">
              <section className="card kudos-card">
                <div className="card-head"><h3>Спасибо</h3><button className="btn sm primary" onClick={() => setAskKudos(true)}><Heart size={14} /> Сказать спасибо</button></div>
                {kudos.map((k) => (
                  <div key={k.id} className="kudo">
                    <Avatar id={k.from_id} />
                    <div><b>{profiles.find((p) => p.id === k.from_id)?.full_name.split(' ')[0]}</b> → <b>{profiles.find((p) => p.id === k.to_id)?.full_name.split(' ')[0]}</b>: {k.text}
                      <div className="faint small">{new Date(k.created_at).toLocaleDateString('ru-RU', { day: 'numeric', month: 'short' })}</div></div>
                  </div>
                ))}
                {!kudos.length && <div className="kudo-empty"><Heart size={22} /><span>Поблагодарите коллегу за помощь: это видит вся команда, а коллега получит уведомление.</span></div>}
              </section>
                <section className="card">
                  <div className="card-head"><h3>Цель недели</h3><span className="muted small">до пятницы</span></div>
                  <div style={{ fontWeight: 600 }}>Очередь к нулю</div>
                  <div className="muted small" style={{ margin: '2px 0 12px' }}>Разобрать все заявки из очереди: назначить ответственных и взять в работу.</div>
                  <div className="kv"><span className="muted">Разобрано за неделю</span><b>{v.taken} из {v.taken + v.queue}</b></div>
                  <div className="pbar thick"><span style={{ width: `${pct(v.taken, v.taken + v.queue)}%` }} /></div>
                </section>
                <section className="card">
                  <div className="card-head"><h3>Как считаются очки</h3></div>
                  <div className="rules">{RULES.map((r) => <div key={r.id}><span>{r.label}</span><b className={r.pts < 0 ? 'error-text' : 'ok-text'}>{r.pts > 0 ? '+' : '−'}{Math.abs(r.pts)}</b></div>)}</div>
                </section>
            </div>
          </div>

          <div className="rank-wrap">
            <section className="card">
              <div className="card-head"><h3>Рейтинг за {MONTHS[month.getMonth()]}</h3><span className="muted small">по очкам</span></div>
              {v.rows.length >= 3 && v.rows[0].points > 0 && (
                <div className="podium">
                  {[1, 0, 2].map((i) => { const r = v.rows[i]; return (
                    <a key={r.id} href={`#person/${r.id}`} className={`pd${i === 0 ? ' first' : ''}`}>
                      <Avatar id={r.id} xl={i === 0} lg={i !== 0} />
                      <span className="place">{i + 1} место</span>
                      <span className="nm">{profiles.find((p) => p.id === r.id)?.full_name}</span>
                      <RankTag id={r.id} />
                      <b>{num(r.points)}</b>
                    </a>
                  ) })}
                </div>
              )}
              <table className="tbl rank">
                <thead><tr><th style={{ width: 30 }}>#</th><th>Сотрудник</th><th className="r">Очки</th><th className="r hide-mobile">Задачи</th><th className="r hide-mobile">Товары</th><th className="hide-mobile" style={{ width: '22%' }}>План</th><th className="r">Место</th></tr></thead>
                <tbody>{v.rows.map((r, i) => {
                  const g = goal('tasks', r.id), m = moved(r.id, i)
                  return (
                    <tr key={r.id} className={r.id === me.id ? 'me' : ''}>
                      <td className="faint"><b>{i + 1}</b></td>
                      <td><span className="row" style={{ gap: 8 }}><Avatar id={r.id} /> <PersonLink id={r.id} /> <RankTag id={r.id} /></span></td>
                      <td className="r"><b>{num(r.points)}</b></td>
                      <td className="r hide-mobile">{r.done}</td>
                      <td className="r hide-mobile">{num(r.products)}</td>
                      <td className="hide-mobile">{g ? <div className="kc"><div className={`pbar ${pct(r.done, g) >= 90 ? 'ok' : pct(r.done, g) < 50 ? 'warn' : ''}`}><span style={{ width: `${pct(r.done, g)}%` }} /></div><b>{pct(r.done, g)}%</b></div> : <span className="faint small">не задан</span>}</td>
                      <td className="r">{m > 0 ? <span className="delta up">↑ {m}</span> : m < 0 ? <span className="delta down">↓ {-m}</span> : <span className="faint">—</span>}</td>
                    </tr>
                  )
                })}</tbody>
              </table>
            </section>
          </div>

        </>
      )}
      {editGoals && <GoalsDialog month={month} goals={goals} staff={staff} onClose={() => setEditGoals(false)} onSaved={() => (setEditGoals(false), refresh(), toast('План сохранён'))} />}
      {askKudos && <KudosDialog staff={staff.filter((p) => p.id !== me.id)} onClose={() => setAskKudos(false)} onSaved={() => (setAskKudos(false), refresh(), toast('Спасибо отправлено'))} />}
    </div>
  )
}

function GoalsDialog({ month, goals, staff, onClose, onSaved }) {
  const { me, toast } = useApp()
  const init = {}
  for (const g of goals) init[`${g.user_id || 'team'}:${g.metric}`] = String(g.target)
  const [vals, setVals] = useState(init)
  const set = (k) => (e) => setVals({ ...vals, [k]: e.target.value.replace(/\D/g, '') })
  const save = async () => {
    const key = monthKey(month)
    const rows = Object.entries(vals).filter(([, v]) => v !== '').map(([k, v]) => {
      const [u, metric] = k.split(':')
      return { month: key, user_id: u === 'team' ? null : u, metric, target: Number(v), updated_by: me.id }
    })
    const del = await supabase.from('goals').delete().eq('month', key)
    if (del.error) return toast(del.error.message)
    if (rows.length) {
      const { error } = await supabase.from('goals').insert(rows)
      if (error) return toast(error.message)
    }
    onSaved()
  }
  return (
    <Dialog title={`План на ${MONTHS[month.getMonth()]}`} onClose={onClose} wide>
      <div className="goals-grid">
        <b>Команда</b>
        {METRICS.map((m) => <label key={m.id}><span className="muted small">{m.label}</span><input inputMode="numeric" value={vals[`team:${m.id}`] || ''} onChange={set(`team:${m.id}`)} /></label>)}
      </div>
      <div className="goals-people">
        <div className="gp-head"><span>Сотрудник</span><span>Задач</span><span>Товаров</span></div>
        {staff.map((p) => (
          <div key={p.id} className="gp-row">
            <span className="row" style={{ gap: 8 }}><Avatar id={p.id} /> {p.full_name}</span>
            <input inputMode="numeric" value={vals[`${p.id}:tasks`] || ''} onChange={set(`${p.id}:tasks`)} />
            <input inputMode="numeric" value={vals[`${p.id}:products`] || ''} onChange={set(`${p.id}:products`)} />
          </div>
        ))}
      </div>
      <div className="row end">
        <button className="btn" onClick={onClose}>Отмена</button>
        <button className="btn primary" onClick={save}>Сохранить</button>
      </div>
    </Dialog>
  )
}

function KudosDialog({ staff, onClose, onSaved }) {
  const { me, toast } = useApp()
  const [to, setTo] = useState(staff[0]?.id || '')
  const [text, setText] = useState('')
  const save = async () => {
    if (!to || !text.trim()) return
    const { error } = await supabase.from('kudos').insert({ from_id: me.id, to_id: to, text: text.trim().slice(0, 300) })
    if (error) return toast(error.message)
    onSaved()
  }
  return (
    <Dialog title="Сказать спасибо" onClose={onClose}>
      <label className="field"><span className="muted small">Кому</span>
        <select value={to} onChange={(e) => setTo(e.target.value)}>{staff.map((p) => <option key={p.id} value={p.id}>{p.full_name}</option>)}</select>
      </label>
      <label className="field"><span className="muted small">За что</span>
        <textarea rows={3} maxLength={300} value={text} onChange={(e) => setText(e.target.value)} placeholder="Например: за срочную загрузку товаров до акции" />
      </label>
      <div className="row end">
        <button className="btn" onClick={onClose}>Отмена</button>
        <button className="btn primary" disabled={!text.trim()} onClick={save}>Отправить</button>
      </div>
    </Dialog>
  )
}
