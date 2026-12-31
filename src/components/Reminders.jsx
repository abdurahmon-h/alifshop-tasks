import { useCallback, useEffect, useState } from 'react'
import { BellRing, Check, Hourglass, Plus, X } from 'lucide-react'
import { supabase } from '../supabase.js'
import { useApp } from '../store.js'
import { span, whenText, isDue, inDays, morning, toLocalInput } from '../lib/reminders.js'
import { Avatar, PeoplePicker, Popover } from './ui.jsx'

// раз в минуту перерисовываем обратный отсчёт
export function useTick() {
  const [, tick] = useState(0)
  useEffect(() => {
    const t = setInterval(() => tick((x) => x + 1), 60000)
    return () => clearInterval(t)
  }, [])
}

// Метки в списках: таймер и ближайшее напоминание
export function ReminderTags({ list = [], quietTimer }) {
  useTick()
  const timer = !quietTimer && list.find((r) => r.kind === 'timer')
  const next = list.find((r) => r.kind === 'remind')
  if (!timer && !next) return null
  return (
    <div className="rm-tags">
      {timer && <span className={`rm-tag${isDue(timer) ? ' late' : ''}`} title={`Таймер до: ${whenText(timer.at)}`}><Hourglass size={13} />{isDue(timer) ? `истёк ${span(timer.at)} назад` : `осталось ${span(timer.at)}`}</span>}
      {next && <span className={`rm-tag${isDue(next) ? ' late' : ''}`} title={next.text || 'Напоминание'}><BellRing size={13} />{whenText(next.at)}{next.text ? <span className="rm-tx">{next.text}</span> : null}</span>}
    </div>
  )
}

// Таймер и напоминания магазина (leadId) или кейса (taskId). quiet — кейс закрыт или у магазина есть итог: таймер не тикает.
// hideEmpty — обычная задача: раздел виден, только если напоминание уже есть (например, поставлено в боте).
export default function Reminders({ leadId, taskId, quiet, onChange, hideEmpty, head }) {
  const { me, nameOf, toast } = useApp()
  const [list, setList] = useState(null)
  const [adding, setAdding] = useState(false)
  const col = leadId ? 'lead_id' : 'task_id', id = leadId || taskId
  useTick()
  const load = useCallback(async () => {
    const { data, error } = await supabase.from('reminders').select('*').eq(col, id).is('done_at', null).order('at').order('id')
    if (error) toast(`Напоминания не загрузились: ${error.message}`, true)
    else setList(data)
  }, [col, id, toast])
  useEffect(() => { load() }, [load])

  const save = async (query, msg) => {
    const { data, error } = await query.select('id')
    if (error) toast(error.code === '23505' ? 'Таймер уже поставил кто-то другой' : `Не сохранилось: ${error.message}`, true)
    else if (!data.length) toast('Изменить может тот, кто поставил, ответственный или руководитель', true)
    else if (msg) toast(msg)
    await load()
    onChange?.()
    return !error && data.length > 0
  }
  const patch = (r, p, msg) => save(supabase.from('reminders').update(p).eq('id', r.id), msg)
  const timer = list?.find((r) => r.kind === 'timer')
  const setTimer = (at) => (timer
    ? patch(timer, { at: at.toISOString() }, 'Таймер изменён')
    : save(supabase.from('reminders').insert({ kind: 'timer', [col]: id, at: at.toISOString(), user_id: me.id, created_by: me.id }), 'Таймер поставлен'))
  const done = (r) => patch(r, { done_at: new Date().toISOString() })
  if (!list || (hideEmpty && !list.length && !adding)) return null

  const body = (
    <div className="rm">
      <div className="rm-row">
        <Hourglass size={15} className="rm-ic" />
        {timer ? (
          <>
            <span className={`grow${isDue(timer) && !quiet ? ' rm-late' : ''}`}>
              {quiet ? 'Таймер остановлен' : isDue(timer) ? `Таймер истёк ${span(timer.at)} назад` : <>Осталось <b>{span(timer.at)}</b></>}
              <span className="small muted"> · до: {whenText(timer.at)}</span>
            </span>
            <TimerPick onPick={setTimer}>Изменить</TimerPick>
            <button type="button" className="btn ghost icon sm" title="Снять таймер" onClick={() => done(timer)}><X size={15} /></button>
          </>
        ) : (
          <><span className="grow muted">Таймер не стоит</span>{!quiet && <TimerPick onPick={setTimer}>Поставить таймер</TimerPick>}</>
        )}
      </div>
      {list.filter((r) => r.kind === 'remind').map((r) => (
        <div key={r.id} className="rm-row">
          <BellRing size={15} className="rm-ic" />
          <span className={`grow${isDue(r) ? ' rm-late' : ''}`}>
            {r.text || 'Напоминание'}<span className="small muted"> · {whenText(r.at)}</span>
          </span>
          {r.user_id !== me.id && <span className="row small muted" style={{ gap: 4 }}><Avatar id={r.user_id} />{nameOf(r.user_id).split(' ')[0]}</span>}
          <WhenMenu label="Отложить" onPick={(at) => patch(r, { at: at.toISOString() }, `Напомним ${whenText(at)}`)} />
          <button type="button" className="btn ghost icon sm" title="Готово" onClick={() => done(r)}><Check size={16} /></button>
        </div>
      ))}
      {adding ? (
        <AddReminder onCancel={() => setAdding(false)} onSave={async (r) => {
          const ok = await save(supabase.from('reminders').insert({ kind: 'remind', [col]: id, created_by: me.id, ...r }), `Напомним ${whenText(r.at)}`)
          if (ok) setAdding(false)
          return ok
        }} />
      ) : (
        <button type="button" className="btn ghost sm rm-add" onClick={() => setAdding(true)}><Plus size={15} /> Напоминание</button>
      )}
    </div>
  )
  return head ? <div className="peek-sec"><div className="peek-sec-head">{head}</div>{body}</div> : body
}

function TimerPick({ onPick, children }) {
  const [days, setDays] = useState('')
  const own = Number(days)
  const ok = Number.isInteger(own) && own >= 1 && own <= 365
  return (
    <Popover right trigger={<button type="button" className="btn sm">{children}</button>}>
      {(close) => (
        <div className="rm-pop">
          {[1, 2, 3, 4, 7].map((n) => <button type="button" key={n} className="pop-item" onClick={() => (close(), onPick(inDays(n)))}>{n} {n === 1 ? 'день' : n < 5 ? 'дня' : 'дней'}</button>)}
          <div className="rm-own">
            <input type="number" min="1" max="365" placeholder="Свой срок, дней" aria-label="Свой срок, дней" value={days} onChange={(e) => setDays(e.target.value)}
              onKeyDown={(e) => e.key === 'Enter' && (e.preventDefault(), ok && (close(), onPick(inDays(own))))} />
            <button type="button" className="btn sm" disabled={!ok} onClick={() => (close(), onPick(inDays(own)))}>ОК</button>
          </div>
        </div>
      )}
    </Popover>
  )
}

const PRESETS = [
  ['Через час', () => new Date(Date.now() + 36e5)],
  ['Завтра в 10:00', () => morning(1)],
  ['Через 2 дня', () => morning(2)],
  ['Через 3 дня', () => morning(3)],
  ['Через неделю', () => morning(7)],
]
function WhenMenu({ label, onPick }) {
  return (
    <Popover right trigger={<button type="button" className="btn ghost sm">{label}</button>}>
      {(close) => PRESETS.map(([l, f]) => <button type="button" key={l} className="pop-item" onClick={() => (close(), onPick(f()))}>{l}</button>)}
    </Popover>
  )
}

// Внутри окна магазина есть своя форма, поэтому здесь не <form>
function AddReminder({ onSave, onCancel }) {
  const { me } = useApp()
  const [text, setText] = useState('Позвонить')
  const [at, setAt] = useState(toLocalInput(morning(1)))
  const [who, setWho] = useState([me.id])
  const [busy, setBusy] = useState(false)
  const past = at && new Date(at) <= Date.now()
  const submit = async () => {
    if (!at || past || !who.length || busy) return
    setBusy(true)
    if (!(await onSave({ text: text.trim(), at: new Date(at).toISOString(), user_id: who[0] }))) setBusy(false)
  }
  return (
    <div className="rm-form">
      <input value={text} maxLength={300} aria-label="О чём напомнить" placeholder="О чём напомнить" autoFocus onFocus={(e) => e.target.select()} onChange={(e) => setText(e.target.value)}
        onKeyDown={(e) => e.key === 'Enter' && (e.preventDefault(), submit())} />
      <div className="row wrap" style={{ gap: 6 }}>
        {PRESETS.map(([l, f]) => <button type="button" key={l} className={`chip-btn${at === toLocalInput(f()) ? ' on' : ''}`} onClick={() => setAt(toLocalInput(f()))}>{l}</button>)}
      </div>
      <div className="row wrap" style={{ gap: 10 }}>
        <input type="datetime-local" aria-label="Когда напомнить" value={at} onChange={(e) => setAt(e.target.value)} />
        <span className="small muted">Кому</span> <PeoplePicker everyone single value={who} onChange={setWho} placeholder="Выберите" />
        <span className="grow" />
        <button type="button" className="btn sm" onClick={onCancel}>Отмена</button>
        <button type="button" className="btn primary sm" disabled={!at || past || !who.length || busy} onClick={submit}>Напомнить</button>
      </div>
      {past && <div className="small error-text">Это время уже прошло</div>}
    </div>
  )
}
