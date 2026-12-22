import { useEffect, useMemo, useRef, useState } from 'react'
import { ChevronLeft, ChevronRight, Send, Copy, FileSpreadsheet, Printer, CheckCircle2, AlertTriangle, Loader, Target, Users } from 'lucide-react'
import { supabase, callFn } from '../supabase.js'
import { useApp } from '../store.js'
import { typeColor } from '../constants.js'
import { Avatar, Empty } from '../components/ui.jsx'
import { weekBounds, weekKey, weekFromKey, shiftWeek, weekLabel, dayShort, dateShort, buildReport, reportText, goodsWord } from '../lib/weekly.js'
import { loadWeek, loadProducts } from '../lib/weeklyData.js'

// Недельный отчёт: #report/<неделя>/<id сотрудника | team>
export default function WeeklyReport({ route }) {
  const { me, profiles, types, nameOf, openTask, toast, go, version } = useApp()
  const isManager = me.role === 'manager'
  const week = /^\d{4}-\d{2}-\d{2}$/.test(route[1] || '') ? route[1] : weekKey(weekBounds().from)
  const who = route[2] || me.id
  const team = who === 'team'
  const { from, to } = weekFromKey(week)
  const thisWeek = weekKey(weekBounds().from)
  const [data, setData] = useState(null)
  const [saved, setSaved] = useState(null) // строка weekly_reports
  const [plan, setPlan] = useState('')
  const [sending, setSending] = useState(false)
  const planDirty = useRef(false)
  const staff = profiles.filter((p) => p.active && !p.deleted_at && p.role !== 'requester')
  const mine = who === me.id

  const nav = (w, person = who) => go(`report/${w}/${person}`)

  useEffect(() => {
    setData(null)
    loadWeek(from, to).then(setData).catch((e) => toast(e.message))
  }, [week, version])
  useEffect(() => {
    setSaved(null)
    if (team) return
    supabase.from('weekly_reports').select('*').eq('user_id', who).eq('week_start', week).maybeSingle()
      .then(({ data }) => (setSaved(data || {}), setPlan(data?.plan || ''), (planDirty.current = false)))
  }, [week, who])

  const report = useMemo(() => data && buildReport({ ...data, types, people: team ? null : [who], from, to }), [data, types, who, week])
  const perPerson = useMemo(() => {
    if (!data || !team) return []
    return staff.map((p) => ({ p, r: buildReport({ ...data, types, people: [p.id], from, to }) }))
      .filter((x) => x.r.done.length + x.r.notDone.length + x.r.inProgress.length)
      .sort((a, b) => b.r.stats.done - a.r.stats.done)
  }, [data, team, staff.length, week])
  const [subs, setSubs] = useState({})
  useEffect(() => {
    if (!team || !isManager) return
    supabase.from('weekly_reports').select('user_id,submitted_at').eq('week_start', week).then(({ data }) => setSubs(Object.fromEntries((data || []).map((r) => [r.user_id, r.submitted_at]))))
  }, [team, week])

  const savePlan = async () => {
    if (!mine || !planDirty.current) return
    planDirty.current = false
    const { error } = await supabase.from('weekly_reports').upsert({ user_id: me.id, week_start: week, plan, updated_at: new Date().toISOString() }, { onConflict: 'user_id,week_start' })
    if (error) toast(error.message)
  }

  const name = team ? null : nameOf(who)
  const text = () => reportText(report, { name, from, plan: team ? '' : plan, nameOf: team ? nameOf : null, limit: 1000 })

  const copy = () => navigator.clipboard?.writeText(text()).then(() => toast('Текст отчёта скопирован'), () => toast('Не удалось скопировать'))
  const submit = async () => {
    setSending(true)
    try {
      await savePlan()
      const r = await callFn('weekly-report', { action: 'submit', week })
      toast(r.sent ? `Отчёт отправлен руководителю в Telegram` : r.managers ? 'Отчёт сохранён. У руководителя не подключён Telegram, он увидит отчёт на сайте.' : 'Отчёт сохранён')
      setSaved((s) => ({ ...s, submitted_at: new Date().toISOString() }))
    } catch (e) {
      toast(e.message)
    } finally {
      setSending(false)
    }
  }
  const excel = async () => {
    const { default: writeXlsxFile } = await import('write-excel-file/browser')
    const all = [...report.done, ...report.notDone, ...report.inProgress]
    const products = await loadProducts(all.map((t) => t.id))
    const B = (v) => ({ value: v, fontWeight: 'bold', backgroundColor: '#FFF3CF' })
    const STATUS = { done: 'Завершена', not_done: 'Не завершена', in_progress: 'В обработке' }
    const row = (t) => [
      { value: t.people.map(nameOf).join(', ') }, { value: STATUS[t.status] }, { value: t.title }, { value: t.typeName },
      { value: t.partner || '' }, { value: t.category || '' }, { type: Number, value: t.status === 'in_progress' ? t.added : t.products },
      { value: t.status === 'in_progress' ? (t.due_date ? `срок ${dateShort(t.due_date + 'T12:00:00+05:00')}` : '') : dateShort(t.closed_at) },
      { value: [t.reason, t.reason_comment].filter(Boolean).join(': ') }, { type: Number, value: t.id },
    ]
    const tasksSheet = [
      ['Сотрудник', 'Статус', 'Задача', 'Тип', 'Партнёр', 'Категория', 'Товаров', 'Дата', 'Причина', '№'].map(B),
      ...all.map(row),
      [null, null, null, null, null, { value: 'Итого товаров', fontWeight: 'bold' }, { type: Number, value: report.stats.products, fontWeight: 'bold' }, null, null, null],
    ]
    const byTask = new Map(all.map((t) => [t.id, t]))
    const prodSheet = [
      ['Задача', 'Партнёр', 'Название товара', 'SKU', 'Добавлен', '№ задачи'].map(B),
      ...products.map((p) => { const t = byTask.get(p.task_id); return [{ value: t?.title || '' }, { value: t?.partner || '' }, { value: p.name || '' }, { value: p.sku || '' }, { value: p.added ? 'да' : 'нет' }, { type: Number, value: p.task_id }] }),
    ]
    const people = team ? perPerson : [{ p: { id: who, full_name: name }, r: report }]
    const sumSheet = [
      ['Сотрудник', 'Завершено', 'Не завершено', 'В обработке', 'Товаров', 'В срок, %'].map(B),
      ...people.map(({ p, r }) => [{ value: p.full_name }, { type: Number, value: r.stats.done }, { type: Number, value: r.stats.notDone }, { type: Number, value: r.stats.inProgress }, { type: Number, value: r.stats.products }, r.stats.onTimePct == null ? null : { type: Number, value: r.stats.onTimePct }]),
    ]
    const w = (arr) => arr.map((width) => ({ width }))
    await writeXlsxFile([
      { sheet: 'Задачи', data: tasksSheet, columns: w([22, 14, 40, 22, 18, 22, 10, 12, 30, 8]), stickyRowsCount: 1 },
      { sheet: 'Товары (SKU)', data: prodSheet, columns: w([36, 18, 44, 18, 10, 10]), stickyRowsCount: 1 },
      { sheet: 'Сводка', data: sumSheet, columns: w([26, 12, 14, 14, 10, 10]), stickyRowsCount: 1 },
    ]).toFile(`Отчёт ${weekLabel(from)} ${team ? 'команда' : name}.xlsx`)
  }

  const s = report?.stats
  return (
    <div className="page report-page">
      <div className="page-head">
        <h1>Недельный отчёт <span className="page-per">{weekLabel(from)}</span></h1>
        <div className="row no-print" style={{ gap: 8 }}>
          <div className="week-nav">
            <button className="btn icon sm" title="Предыдущая неделя" onClick={() => nav(weekKey(shiftWeek(from, -1).from))}><ChevronLeft size={16} /></button>
            <button className={`btn sm${week === thisWeek ? ' on' : ''}`} onClick={() => nav(thisWeek)}>Эта неделя</button>
            <button className="btn icon sm" title="Следующая неделя" disabled={week >= thisWeek} onClick={() => nav(weekKey(shiftWeek(from, 1).from))}><ChevronRight size={16} /></button>
          </div>
          <select className="sel" value={who} onChange={(e) => nav(week, e.target.value)}>
            <option value={me.id}>Мой отчёт</option>
            <option value="team">Вся команда</option>
            {staff.filter((p) => p.id !== me.id).map((p) => <option key={p.id} value={p.id}>{p.full_name}</option>)}
          </select>
        </div>
      </div>

      {!report ? (
        <div className="card"><span className="muted">Собираю отчёт…</span></div>
      ) : (
        <div className="card report">
          <div className="report-who">
            {team ? <span className="report-team"><Users size={20} /></span> : <Avatar id={who} lg />}
            <div>
              <h2>{team ? 'Вся команда' : name}</h2>
              <div className="muted small">
                {weekLabel(from)}
                {!team && saved?.submitted_at && <> · <span className="ok-text">отправлен руководителю {dayShort(saved.submitted_at)}</span></>}
              </div>
            </div>
          </div>

          <div className="report-sum">
            <div><span>Завершено</span><b>{s.done}</b></div>
            <div><span>Не завершено</span><b className={s.notDone ? 'error-text' : ''}>{s.notDone}</b></div>
            <div><span>В обработке</span><b>{s.inProgress}</b></div>
            <div><span>Товаров добавлено</span><b>{s.products}</b></div>
            {s.onTimePct != null && <div><span>В срок</span><b>{s.onTimePct}%</b></div>}
          </div>

          {team && (
            <Section icon={<Users size={16} />} title="По сотрудникам" count={perPerson.length}>
              <table className="tbl rtbl">
                <thead><tr><th>Сотрудник</th><th className="r">Завершено</th><th className="r">Не завершено</th><th className="r">В обработке</th><th className="r">Товаров</th>{isManager && <th>Отчёт</th>}</tr></thead>
                <tbody>{perPerson.map(({ p, r }) => (
                  <tr key={p.id} onClick={() => nav(week, p.id)}>
                    <td><span className="row" style={{ gap: 8 }}><Avatar id={p.id} /> {p.full_name}</span></td>
                    <td className="r"><b>{r.stats.done}</b></td><td className="r">{r.stats.notDone || '—'}</td><td className="r">{r.stats.inProgress || '—'}</td><td className="r">{r.stats.products || '—'}</td>
                    {isManager && <td className="small">{subs[p.id] ? <span className="ok-text">сдан {dayShort(subs[p.id])}</span> : <span className="faint">не сдан</span>}</td>}
                  </tr>
                ))}</tbody>
              </table>
            </Section>
          )}

          <Section icon={<CheckCircle2 size={16} className="ok-text" />} title="Завершено" count={report.done.length}>
            <TaskRows rows={report.done} team={team} kind="done" />
          </Section>
          <Section icon={<AlertTriangle size={16} className="error-text" />} title="Не завершено" count={report.notDone.length}>
            <TaskRows rows={report.notDone} team={team} kind="not_done" />
          </Section>
          <Section icon={<Loader size={16} style={{ color: 'var(--accent)' }} />} title="В обработке" count={report.inProgress.length}>
            <TaskRows rows={report.inProgress} team={team} kind="in_progress" />
          </Section>

          {!team && (mine || plan) && (
            <Section icon={<Target size={16} style={{ color: 'var(--blue, #3b6fe0)' }} />} title="План на следующую неделю">
              <textarea className="report-plan" rows={3} value={plan} readOnly={!mine} placeholder={mine ? 'Что планируете сделать на следующей неделе' : ''}
                onChange={(e) => (setPlan(e.target.value), (planDirty.current = true))} onBlur={savePlan} />
            </Section>
          )}

          <div className="row wrap no-print" style={{ gap: 8, marginTop: 20 }}>
            {mine && <button className="btn primary" disabled={sending} onClick={submit}><Send size={15} /> {saved?.submitted_at ? 'Отправить ещё раз' : 'Отправить руководителю'}</button>}
            <button className="btn" onClick={copy}><Copy size={15} /> Скопировать текст</button>
            <button className="btn" onClick={() => excel().catch((e) => toast(e.message))}><FileSpreadsheet size={15} /> Excel</button>
            <button className="btn" onClick={() => window.print()}><Printer size={15} /> PDF</button>
          </div>
          {mine && <p className="faint small no-print" style={{ margin: '10px 0 0' }}>Каждую пятницу в 17:00 бот присылает этот отчёт в Telegram. Отправить руководителю можно оттуда одной кнопкой.</p>}
        </div>
      )}
    </div>
  )

  function TaskRows({ rows, team, kind }) {
    if (!rows.length) return <div className="faint small" style={{ padding: '4px 0 8px' }}>Нет задач</div>
    return (
      <table className="tbl rtbl">
        <thead><tr>
          <th>Задача</th><th className="hide-mobile ty">Тип</th>{team && <th className="hide-mobile pp">Исполнитель</th>}
          <th className="r nn">{kind === "in_progress" ? "Товары" : "Товаров"}</th>
          <th className="r">{kind === 'not_done' ? 'Причина' : kind === 'in_progress' ? 'Срок' : 'Закрыта'}</th>
        </tr></thead>
        <tbody>{rows.map((t) => (
          <tr key={t.id} onClick={() => openTask(t.id)}>
            <td><b className="rt">{t.title}</b>{t.category && <div className="faint small">{t.category}</div>}</td>
            <td className="hide-mobile"><span className={`pill c-${typeColor(t.type)}`}>{t.typeName}</span></td>
            {team && <td className="hide-mobile small">{t.people.map(nameOf).join(', ')}</td>}
            <td className="r">{kind === 'in_progress' ? (t.total ? `${t.added} из ${t.total}` : '—') : t.products || '—'}</td>
            <td className={`r small ${kind === 'not_done' ? 'error-text' : 'muted'}`}>
              {kind === 'not_done' ? [t.reason, t.reason_comment].filter(Boolean).join(': ') || '—' : kind === 'in_progress' ? (t.due_date ? dateShort(t.due_date + 'T12:00:00+05:00') : '—') : dayShort(t.closed_at)}
            </td>
          </tr>
        ))}</tbody>
      </table>
    )
  }
}

function Section({ icon, title, count, children }) {
  return (
    <section className="report-sec">
      <h3>{icon} {title} {count != null && <span className="faint">{count}</span>}</h3>
      {children}
    </section>
  )
}
