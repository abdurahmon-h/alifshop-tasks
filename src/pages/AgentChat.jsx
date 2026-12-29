import { useCallback, useEffect, useRef, useState } from 'react'
import { ArrowLeft, Send, Plus, FlaskConical, ListPlus, Bot, CircleCheck, Clock, Lock, Unlock, ExternalLink } from 'lucide-react'
import { useApp } from '../store.js'
import { supabase } from '../supabase.js'
import { Empty, Dialog, Select } from '../components/ui.jsx'
import { Markdown } from '../lib/markdown.jsx'

// Чат с AI Content Manager и песочница. Сообщения ждут на сайте; агент по расписанию
// забирает новые (rpc agent_inbox) и отвечает (agent_chat_post с p_as_agent = true).

const fmt = (s) => (s ? new Date(s).toLocaleString('ru-RU', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }) : '')
const STATUS = { waiting: ['ждёт агента', 'c-amber'], answered: ['есть ответ', 'c-green'], closed: ['закрыт', 'c-gray'] }
export const AGENT_PACE = 'Агент отвечает по расписанию, примерно раз в час. Ответ придёт сюда и в колокольчик.'

export function ThreadList({ kind, items, onOpen, onNew, onTask }) {
  const { me, nameOf } = useApp()
  const isManager = me.role === 'manager'
  const [list, setList] = useState(null)
  const [who, setWho] = useState('mine')
  const load = useCallback(async () => {
    let q = supabase.from('agent_threads').select('*').eq('kind', kind).order('updated_at', { ascending: false }).limit(200)
    if (!isManager || who === 'mine') q = q.eq('author_id', me.id)
    if (who === 'waiting') q = q.eq('status', 'waiting')
    const { data, error } = await q
    setList(error ? [] : data)
  }, [kind, who, isManager, me.id])
  useEffect(() => { load() }, [load])
  const itemTitle = (id) => items.find((x) => x.id === id)?.title
  return (
    <div className="agent-chat">
      <div className="agent-chat-top">
        <div className="grow">
          <h2>{kind === 'chat' ? 'Чат с агентом' : 'Песочница'}</h2>
          <p className="small muted">{kind === 'chat'
            ? 'Спросите AI Content Manager о товаре, карточке или категории, или поставьте ему задачу.'
            : 'Проверьте изменение навыка до того, как его примут. Агент пробует новый текст на вашем примере и ничего не меняет в админке.'} {AGENT_PACE}</p>
        </div>
        <div className="row wrap" style={{ gap: 8 }}>
          {kind === 'chat' && <button className="btn" onClick={onTask}><ListPlus size={15} /> Задача агенту</button>}
          <button className="btn primary" onClick={onNew}>{kind === 'chat' ? <><Plus size={15} /> Новый вопрос</> : <><FlaskConical size={15} /> Новая проверка</>}</button>
        </div>
      </div>
      {isManager && (
        <div className="bot-chips" role="group" aria-label="Какие разговоры показать">
          {[['mine', 'Мои'], ['all', 'Все'], ['waiting', 'Ждут агента']].map(([k, l]) => <button key={k} className={who === k ? 'on' : ''} aria-pressed={who === k} onClick={() => setWho(k)}>{l}</button>)}
        </div>
      )}
      {!list ? <div className="bot-loading">Загружаем…</div> : !list.length ? (
        <Empty title={kind === 'chat' ? 'Разговоров пока нет' : 'Проверок пока нет'}>{kind === 'chat' ? 'Нажмите «Новый вопрос» или «Задача агенту».' : 'Откройте навык или запрос и нажмите «Проверить в песочнице», или «Новая проверка».'}</Empty>
      ) : (
        <div className="agent-threads">
          {list.map((t) => (
            <button key={t.id} className="card agent-thread" onClick={() => onOpen(t.id)}>
              <span className="agent-thread-t">{t.title}</span>
              <span className="small muted">
                {isManager && t.author_id !== me.id ? `${nameOf(t.author_id)} · ` : ''}{fmt(t.updated_at)}
                {t.kind === 'test' && itemTitle(t.item_id) ? ` · ${itemTitle(t.item_id)}` : ''}
                {t.task_id ? ` · задача № ${t.task_id}` : ''}
              </span>
              <span className={`pill ${STATUS[t.status][1]}`}>{STATUS[t.status][0]}</span>
            </button>
          ))}
        </div>
      )}
    </div>
  )
}

export function ThreadView({ id, items, onBack, onTask }) {
  const { me, nameOf, toast, openTask } = useApp()
  const isManager = me.role === 'manager'
  const [t, setT] = useState(null)
  const [msgs, setMsgs] = useState([])
  const [text, setText] = useState('')
  const [asAgent, setAsAgent] = useState(false)
  const [busy, setBusy] = useState(false)
  const end = useRef(null)
  const load = useCallback(async () => {
    const [a, b] = await Promise.all([
      supabase.from('agent_threads').select('*').eq('id', id).maybeSingle(),
      supabase.from('agent_messages').select('*').eq('thread_id', id).order('id'),
    ])
    setT(a.data || false); setMsgs(b.data || [])
  }, [id])
  useEffect(() => { load(); const h = setInterval(load, 30000); return () => clearInterval(h) }, [load])
  useEffect(() => { end.current?.scrollIntoView?.({ block: 'nearest' }) }, [msgs.length])
  if (t === null) return <div className="bot-loading">Загружаем…</div>
  if (!t) return <Empty title="Разговор не найден" />
  const mine = t.author_id === me.id
  const canWrite = (mine || (isManager && asAgent)) && t.status !== 'closed'
  const item = items.find((x) => x.id === t.item_id)
  const send = async () => {
    if (!text.trim() || busy) return
    setBusy(true)
    const { error } = await supabase.rpc('agent_chat_post', { p_thread: id, p_body: text, p_as_agent: isManager && (asAgent || !mine) })
    setBusy(false)
    if (error) return toast(error.message, true)
    setText(''); load()
  }
  const close = async () => {
    const { error } = await supabase.rpc('agent_chat_close', { p_thread: id, p_closed: t.status !== 'closed' })
    if (error) return toast(error.message, true)
    load()
  }
  return (
    <div className="agent-item agent-chat">
      <div className="agent-item-h">
        <button className="btn ghost icon" onClick={onBack} aria-label="Назад"><ArrowLeft size={16} /></button>
        <div className="grow">
          <h2>{t.title} <span className={`pill ${STATUS[t.status][1]}`}>{STATUS[t.status][0]}</span></h2>
          <div className="small muted">{nameOf(t.author_id)} · {fmt(t.created_at)}{t.kind === 'test' && item ? ` · навык «${item.title}»` : ''}{t.kind === 'test' ? (t.change_id ? ` · запрос № ${t.change_id}` : t.draft_body != null ? ' · черновик' : ' · текущий текст') : ''}</div>
        </div>
        <div className="row wrap" style={{ gap: 6 }}>
          {t.task_id ? <button className="btn sm" onClick={() => openTask(t.task_id)}><ExternalLink size={14} /> Задача № {t.task_id}</button>
            : mine && t.kind === 'chat' && t.status !== 'closed' && <button className="btn sm" onClick={() => onTask(t.id)}><ListPlus size={14} /> Поставить задачу</button>}
          {(mine || isManager) && <button className="btn sm ghost" onClick={close}>{t.status === 'closed' ? <><Unlock size={14} /> Открыть снова</> : <><Lock size={14} /> Закрыть</>}</button>}
        </div>
      </div>
      <div className="agent-msgs" aria-live="polite">
        {msgs.map((m) => m.system ? (
          <div key={m.id} className="agent-msg sys"><CircleCheck size={14} /> <span className="bot-text">{m.body}</span></div>
        ) : (
          <div key={m.id} className={`agent-msg ${m.from_agent ? 'ai' : 'me'}`}>
            <div className="agent-msg-h small muted">{m.from_agent ? <><Bot size={13} /> AI Content Manager</> : nameOf(m.author_id)} · {fmt(m.created_at)}</div>
            {m.from_agent ? <div className="agent-md"><Markdown text={m.body} /></div> : <p className="bot-text">{m.body}</p>}
          </div>
        ))}
        {t.status === 'waiting' && <div className="agent-msg wait small muted"><Clock size={14} /> Ждём ответ агента. {AGENT_PACE}</div>}
        <div ref={end} />
      </div>
      {t.status !== 'closed' && (mine || isManager) && (
        <div className="card agent-compose">
          {isManager && mine && <label className="row small" style={{ gap: 6 }}><input type="checkbox" checked={asAgent} onChange={(e) => setAsAgent(e.target.checked)} /> Ответить от имени агента</label>}
          {isManager && !mine && <span className="small muted">Ответ уйдёт от имени AI Content Manager.</span>}
          {canWrite || (isManager && !mine) ? (
            <div className="agent-compose-row">
              <textarea rows={3} maxLength={20000} value={text} onChange={(e) => setText(e.target.value)} placeholder={t.kind === 'test' ? 'Уточните пример или задайте вопрос по результату' : 'Сообщение агенту'}
                onKeyDown={(e) => { if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) send() }} aria-label="Сообщение" />
              <button className="btn primary" disabled={!text.trim() || busy} onClick={send}><Send size={15} /> {busy ? 'Отправляем…' : 'Отправить'}</button>
            </div>
          ) : null}
        </div>
      )}
    </div>
  )
}

export function NewThread({ kind, items, preset, onCancel, onDone }) {
  const { toast } = useApp()
  const skills = items.filter((x) => x.kind === 'skill' && !x.archived)
  const [f, setF] = useState(() => ({ title: preset?.title || '', body: '', item: preset?.item ?? skills[0]?.id ?? null }))
  const [busy, setBusy] = useState(false)
  const set = (k) => (e) => setF((x) => ({ ...x, [k]: e.target.value }))
  const item = items.find((x) => x.id === Number(f.item))
  const src = preset?.change ? `запрос № ${preset.change}` : preset?.draft != null ? 'ваш черновик (ещё не отправлен)' : 'текущий текст навыка'
  const send = async () => {
    if (!f.body.trim() || busy) return
    setBusy(true)
    const { data, error } = await supabase.rpc('agent_chat_start', {
      p_kind: kind, p_title: f.title || (kind === 'test' && item ? `Проверка: ${item.title}` : ''), p_body: f.body,
      p_item: kind === 'test' ? Number(f.item) || null : null, p_change: preset?.change ?? null, p_draft: preset?.draft ?? null,
    })
    setBusy(false)
    if (error) return toast(error.message, true)
    toast('Отправлено агенту'); onDone(data)
  }
  return (
    <div className="agent-item agent-edit">
      <div className="agent-item-h">
        <button className="btn ghost icon" onClick={onCancel} aria-label="Отмена"><ArrowLeft size={16} /></button>
        <div className="grow"><h2>{kind === 'chat' ? 'Новый вопрос агенту' : 'Проверка в песочнице'}</h2><div className="small muted">{AGENT_PACE}</div></div>
      </div>
      <div className="card agent-form">
        {kind === 'test' && (
          <>
            {!preset?.change && preset?.draft == null
              ? <label>Навык<Select value={f.item} onChange={(v) => setF((x) => ({ ...x, item: v }))} options={skills.map((s) => ({ value: s.id, label: s.title }))} /></label>
              : <p className="small"><span className="muted">Навык: </span>{item?.title}</p>}
            <p className="small"><span className="muted">Что проверяем: </span>{src}. Агент работает в пробном режиме: читает и показывает, что бы он сделал, но ничего не сохраняет в админке.</p>
          </>
        )}
        <label>Тема<input value={f.title} maxLength={160} onChange={set('title')} placeholder={kind === 'chat' ? 'Например: Как назвать категорию для аэрогрилей' : 'Например: Фен Dyson HD15'} /></label>
        <label>{kind === 'chat' ? 'Вопрос' : 'Пример для проверки'}
          <textarea rows={6} maxLength={20000} value={f.body} onChange={set('body')}
            placeholder={kind === 'chat' ? 'Опишите вопрос. Можно вставить ссылку на товар или номер задачи.' : 'Дайте агенту товар (название, штрихкод или ссылку) и напишите, что должно получиться. Например: «Создай карточку, проверь, что объём указан в мл»'} /></label>
        <div className="row wrap" style={{ gap: 8 }}>
          <button className="btn primary" disabled={!f.body.trim() || busy || (kind === 'test' && !item)} onClick={send}><Send size={15} /> {busy ? 'Отправляем…' : 'Отправить агенту'}</button>
          <button className="btn ghost" onClick={onCancel} disabled={busy}>Отмена</button>
        </div>
      </div>
    </div>
  )
}

export function TaskDialog({ thread, onClose, onDone }) {
  const { types, toast } = useApp()
  const def = types.find((x) => x.name === 'Добавление товаров') || types[0]
  const [f, setF] = useState({ type: def?.id ?? null, title: '', partner: '', category: '', models: '', due: '', description: '' })
  const [busy, setBusy] = useState(false)
  const set = (k) => (e) => setF((x) => ({ ...x, [k]: e.target.value }))
  const send = async () => {
    if (!f.title.trim() || busy) return
    setBusy(true)
    const { data, error } = await supabase.rpc('agent_chat_task', {
      p_thread: thread ?? null, p_type: f.type, p_title: f.title, p_partner: f.partner, p_category: f.category,
      p_models: f.models ? Number(f.models) : null, p_description: f.description, p_due: f.due || null,
    })
    setBusy(false)
    if (error) return toast(error.message, true)
    toast('Задача поставлена на Content AI'); onDone(data)
  }
  return (
    <Dialog title="Задача агенту" onClose={() => !busy && onClose()}>
      <div className="agent-form agent-task-form">
        <p className="small muted">Задача сразу появится на доске, ответственный Content AI. AI Content Manager возьмёт её при следующем запуске и напишет в этот разговор.</p>
        <label>Тип<Select value={f.type} onChange={(v) => setF((x) => ({ ...x, type: v }))} options={types.map((t) => ({ value: t.id, label: t.name }))} /></label>
        <label>Что сделать<input value={f.title} maxLength={160} onChange={set('title')} placeholder="Например: Завести 12 моделей смартфонов Tecno" /></label>
        <div className="agent-form-row">
          <label>Партнёр<input value={f.partner} maxLength={120} onChange={set('partner')} placeholder="Магазин" /></label>
          <label>Категория<input value={f.category} maxLength={120} onChange={set('category')} placeholder="Смартфоны" /></label>
        </div>
        <div className="agent-form-row">
          <label>Товаров<input type="number" min="0" value={f.models} onChange={set('models')} /></label>
          <label>Срок<input type="date" value={f.due} onChange={set('due')} /></label>
        </div>
        <label>Подробности<textarea rows={4} maxLength={3000} value={f.description} onChange={set('description')} placeholder="Ссылки на материалы, особые требования" /></label>
        <div className="row" style={{ justifyContent: 'flex-end', gap: 8 }}>
          <button className="btn ghost" onClick={onClose} disabled={busy}>Отмена</button>
          <button className="btn primary" disabled={!f.title.trim() || busy} onClick={send}><ListPlus size={15} /> {busy ? 'Ставим…' : 'Поставить задачу'}</button>
        </div>
      </div>
    </Dialog>
  )
}
