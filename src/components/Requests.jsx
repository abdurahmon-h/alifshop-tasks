import { useEffect, useState } from 'react'
import { Check, X, Handshake, UserPlus, Undo2 } from 'lucide-react'
import { supabase, notify } from '../supabase.js'
import { useApp } from '../store.js'
import { ago, fmtShort } from '../constants.js'
import { answerRequest, sendRequest, cancelRequest } from '../lib/requests.js'
import { Avatar, Dialog, PeoplePicker, TypeMark } from './ui.jsx'

// «Принять» и «Отклонить» с причиной по желанию
export function AnswerButtons({ task, onDone }) {
  const { refresh, toast } = useApp()
  const [busy, setBusy] = useState(false)
  const [asking, setAsking] = useState(false)
  const [why, setWhy] = useState('')
  const answer = async (accept) => {
    setBusy(true)
    try {
      await answerRequest(task.id, accept, why.trim())
      toast(accept ? `Задача №${task.id} теперь ваша` : `Задача №${task.id} отклонена`)
    } catch (e) {
      toast(e.message, true)
    }
    setBusy(false)
    setAsking(false)
    onDone?.()
    refresh()
  }
  return (
    <span className="row rq-btns" onClick={(e) => e.stopPropagation()}>
      <button className="btn primary sm" disabled={busy} onClick={() => answer(true)}><Check size={14} /> Принять</button>
      <button className="btn sm" disabled={busy} onClick={() => setAsking(true)}><X size={14} /> Отклонить</button>
      {asking && (
        <Dialog title="Отклонить задачу?" onClose={() => setAsking(false)}>
          <div className="muted">«{task.title}»</div>
          <label className="field">
            Причина (необязательно), её увидит автор
            <textarea rows={3} autoFocus maxLength={500} value={why} onChange={(e) => setWhy(e.target.value)} placeholder="Например: на этой неделе не успею" />
          </label>
          <div className="row end">
            <button className="btn" onClick={() => setAsking(false)}>Отмена</button>
            <button className="btn primary" disabled={busy} onClick={() => answer(false)}>Отклонить</button>
          </div>
        </Dialog>
      )}
    </span>
  )
}

// Запросы, которые ждут моего ответа. Если их нет, блока нет.
export function RequestsInbox() {
  const { me, version, nameOf, typeOf, openTask } = useApp()
  const [list, setList] = useState([])
  useEffect(() => {
    let live = true
    supabase.from('tasks').select('id,title,type_id,partner,due_date,request_by,updated_at')
      .eq('request_to', me.id).eq('request_state', 'pending').is('bin', null).order('updated_at', { ascending: false }).limit(50)
      .then(({ data }) => live && data && setList(data))
    return () => { live = false }
  }, [me.id, version])
  if (!list.length) return null
  return (
    <section className="card rq-inbox">
      <div className="card-head"><h3><Handshake size={16} /> Вам предлагают задачи <span className="count">{list.length}</span></h3></div>
      {list.map((t) => (
        <div key={t.id} className="rq-row" onClick={() => openTask(t.id)}>
          <Avatar id={t.request_by} />
          <div className="rq-main">
            <button className="link rq-title" onClick={(e) => (e.stopPropagation(), openTask(t.id))}><TypeMark t={typeOf(t.type_id)} /> {t.title}</button>
            <div className="small muted">
              {[`от ${nameOf(t.request_by)}`, t.partner, t.due_date && `до ${fmtShort(t.due_date)}`, ago(t.updated_at)].filter(Boolean).join(' · ')}
            </div>
          </div>
          <AnswerButtons task={t} onDone={() => setList((l) => l.filter((x) => x.id !== t.id))} />
        </div>
      ))}
    </section>
  )
}

// Плашка внутри задачи: получателю кнопки ответа, автору состояние запроса и что делать дальше
export function RequestBanner({ task, onChange }) {
  const { me, nameOf, refresh, toast } = useApp()
  const [busy, setBusy] = useState(false)
  if (!task.request_state || task.bin) return null
  const pending = task.request_state === 'pending'
  const owner = task.created_by === me.id || me.role === 'manager'
  const forMe = task.request_to === me.id
  const run = async (fn, ok) => {
    setBusy(true)
    try {
      await fn()
      toast(ok)
    } catch (e) {
      toast(e.message, true)
    }
    setBusy(false)
    await onChange()
    refresh()
  }
  return (
    <div className={`bin-banner rq-banner${pending ? '' : ' trash'}`}>
      <Handshake size={15} />
      <span>
        {pending
          ? forMe ? `${nameOf(task.request_by)} предлагает вам эту задачу.` : `Ждём ответа: ${nameOf(task.request_to)}.`
          : `${forMe ? 'Вы отклонили эту задачу' : `Отклонено: ${nameOf(task.request_to)}`}.${task.request_comment ? ` Причина: ${task.request_comment}` : ''}`}
      </span>
      {pending && forMe && <AnswerButtons task={task} onDone={onChange} />}
      {owner && !(pending && forMe) && (
        <span className="row rq-btns">
          <span className="chip-btn"><UserPlus size={14} /> <PeoplePicker everyone single value={[]} exclude={[me.id, ...(pending ? [task.request_to] : [])]} placeholder={pending ? 'Другому' : 'Отправить другому'}
            onChange={(ids) => ids[0] && !busy && run(() => sendRequest(task.id, ids[0]), `Запрос отправлен: ${nameOf(ids[0])}`)} /></span>
          <button className="btn sm" disabled={busy} onClick={() => run(async () => { await cancelRequest(task.id); notify('created', task.id) }, 'Задача в общей очереди')}><Undo2 size={14} /> В общую очередь</button>
        </span>
      )}
    </div>
  )
}
