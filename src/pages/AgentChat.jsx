import { useCallback, useEffect, useRef, useState } from 'react'
import { ArrowLeft, Send, Plus, FlaskConical, ListPlus, Bot, CircleCheck, Clock, Lock, Unlock, ExternalLink, Paperclip, X, FileText, FileSpreadsheet, FileImage, File as FileIcon, Download } from 'lucide-react'
import { useApp } from '../store.js'
import { supabase, callFn } from '../supabase.js'
import { Empty, Dialog, Select, PartnerInput } from '../components/ui.jsx'
import { Markdown } from '../lib/markdown.jsx'
import { markAgentRead } from '../lib/agentCount.js'

// Чат с AI Content Manager и песочница. Сообщения ждут на сайте; агент по расписанию
// забирает новые (rpc agent_inbox) и отвечает (agent_chat_post с p_as_agent = true).

const fmt = (s) => (s ? new Date(s).toLocaleString('ru-RU', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }) : '')
const STATUS = { waiting: ['ждёт агента', 'c-amber'], answered: ['есть ответ', 'c-green'], closed: ['закрыт', 'c-gray'] }
const st = (t) => (t.kind === 'ask' && t.status === 'answered' ? ['агент ждёт вашего ответа', 'c-red'] : STATUS[t.status])
export const AGENT_PACE = 'Агент проверяет новые сообщения каждые 10 минут. Ответ придёт сюда и в колокольчик.'


// Файлы: фото, Excel, Word, PDF, текст до 20 МБ, не больше 10 в сообщении
const MAX = 20 * 1024 * 1024
const ACCEPT = '.xlsx,.xls,.csv,.doc,.docx,.pdf,.txt,.rtf,.odt,.ods,image/*'
const OK_EXT = /\.(xlsx|xls|csv|doc|docx|pdf|txt|rtf|odt|ods|png|jpe?g|gif|webp|heic|bmp)$/i
const safe = (n) => n.normalize('NFKD').replace(/[^\w.-]+/g, '_').slice(-80) || 'file'
const isImg = (f) => (f.mime || f.type || '').startsWith('image/') || /\.(png|jpe?g|gif|webp|bmp)$/i.test(f.name)
const fileIcon = (n) => (/\.(xlsx|xls|csv|ods)$/i.test(n) ? FileSpreadsheet : /\.(docx?|rtf|odt|pdf|txt)$/i.test(n) ? FileText : FileIcon)
const fsize = (b) => (b < 1024 ? `${b} Б` : b < 1048576 ? `${Math.round(b / 1024)} КБ` : `${(b / 1048576).toFixed(1)} МБ`)

function checkFiles(list, toast, have = 0) {
  const arr = [...list]
  const bad = arr.filter((f) => !OK_EXT.test(f.name))
  const big = arr.filter((f) => f.size > MAX)
  if (bad.length) toast(`Этот тип файла не поддерживается: ${bad.map((f) => f.name).join(', ')}`, true)
  if (big.length) toast(`Файл больше 20 МБ: ${big.map((f) => f.name).join(', ')}`, true)
  const good = arr.filter((f) => OK_EXT.test(f.name) && f.size <= MAX)
  if (have + good.length > 10) { toast('Не больше 10 файлов за раз', true); return good.slice(0, Math.max(0, 10 - have)) }
  return good
}

// Кнопка «Прикрепить» и список выбранных файлов (ещё не загружены)
export function FilePicker({ files, setFiles, disabled }) {
  const { toast } = useApp()
  const input = useRef(null)
  return (
    <div className="agent-files-pick">
      <button type="button" className="btn sm" disabled={disabled} onClick={() => input.current?.click()}><Paperclip size={14} /> Прикрепить файл или фото</button>
      <input ref={input} type="file" multiple accept={ACCEPT} hidden onChange={(e) => { const g = checkFiles(e.target.files, toast, files.length); setFiles((x) => [...x, ...g]); e.target.value = '' }} />
      {files.map((f, i) => (
        <span key={i} className="agent-file-chip">{f.name} <span className="muted">{fsize(f.size)}</span>
          <button type="button" className="btn ghost icon sm" aria-label={`Убрать ${f.name}`} onClick={() => setFiles((x) => x.filter((_, j) => j !== i))}><X size={13} /></button></span>
      ))}
    </div>
  )
}

// Загрузить файлы в разговор и прикрепить к сообщению
async function uploadToMessage(threadId, messageId, files, toast) {
  const done = []
  for (const f of files) {
    const path = `${threadId}/${crypto.randomUUID()}-${safe(f.name)}`
    const up = await supabase.storage.from('agent-files').upload(path, f, { contentType: f.type || undefined, upsert: false })
    if (up.error) { toast(`Не загрузился ${f.name}: ${up.error.message}`, true); continue }
    done.push({ name: f.name, path, size: f.size, mime: f.type || null })
  }
  if (done.length) {
    const { error } = await supabase.rpc('agent_message_files', { p_message: messageId, p_files: done })
    if (error) toast(error.message, true)
  }
}
async function uploadToTask(taskId, files, me, toast) {
  for (const f of files) {
    const path = `${taskId}/${crypto.randomUUID()}-${safe(f.name)}`
    const up = await supabase.storage.from('task-files').upload(path, f, { contentType: f.type || undefined, upsert: false })
    if (up.error) { toast(`Не загрузился ${f.name}: ${up.error.message}`, true); continue }
    const { error } = await supabase.from('task_files').insert({ task_id: taskId, name: f.name, path, size: f.size, mime: f.type || null, uploaded_by: me.id })
    if (error) { await supabase.storage.from('task-files').remove([path]); toast(`Не сохранился ${f.name}: ${error.message}`, true) }
  }
}

function MessageFiles({ files, bucket = 'agent-files' }) {
  const { toast } = useApp()
  const [urls, setUrls] = useState({})
  useEffect(() => {
    const imgs = files.filter(isImg)
    if (!imgs.length) return
    supabase.storage.from(bucket).createSignedUrls(imgs.map((f) => f.path), 3600).then(({ data }) => setUrls(Object.fromEntries((data || []).filter((u) => u.signedUrl).map((u) => [u.path, u.signedUrl]))))
  }, [files, bucket])
  const open = async (f, dl) => {
    const { data, error } = await supabase.storage.from(bucket).createSignedUrl(f.path, 600, dl ? { download: f.name } : undefined)
    if (error) return toast(error.message, true)
    window.open(data.signedUrl, '_blank', 'noopener')
  }
  return (
    <div className="agent-msg-files">
      {files.map((f) => {
        const I = isImg(f) ? FileImage : fileIcon(f.name)
        return isImg(f) && urls[f.path] ? (
          <button key={f.path} className="agent-thumb" onClick={() => open(f)} title={f.name}><img src={urls[f.path]} alt={f.name} /></button>
        ) : (
          <span key={f.path} className="agent-file-chip">
            <button className="agent-file-open" onClick={() => open(f)}><I size={15} /> {f.name}</button> <span className="muted">{fsize(f.size || 0)}</span>
            <button className="btn ghost icon sm" aria-label={`Скачать ${f.name}`} onClick={() => open(f, true)}><Download size={13} /></button>
          </span>
        )
      })}
    </div>
  )
}

export function ThreadList({ kind, items, onOpen, onNew, onTask }) {
  const { me, nameOf } = useApp()
  const isManager = me.role === 'manager'
  const [list, setList] = useState(null)
  const [who, setWho] = useState('all')
  const [err, setErr] = useState('')
  const [fresh, setFresh] = useState(new Set()) // разговоры с непрочитанным ответом: их и считает счётчик на вкладке
  const load = useCallback(async () => {
    const { data: unread } = await supabase.from('notifications').select('ref').eq('user_id', me.id).eq('kind', 'agent').is('read_at', null).like('ref', 'agent-c:%').limit(200)
    const isNew = new Set((unread || []).map((n) => Number(n.ref.split(':')[1])))
    let q = supabase.from('agent_threads').select('*').in('kind', kind === 'chat' ? ['chat', 'ask'] : [kind]).order('updated_at', { ascending: false }).limit(200)
    // закрытые живут на своём листе, но закрытый с непрочитанным ответом виден и здесь: его считает счётчик
    if (who === 'closed') q = q.eq('status', 'closed')
    else q = q.or(`status.neq.closed${isNew.size ? `,id.in.(${[...isNew].join(',')})` : ''}`)
    if (who === 'mine') q = q.eq('author_id', me.id)
    if (who === 'waiting') q = q.eq('status', 'waiting')
    if (who === 'ask') q = q.eq('kind', 'ask').eq('status', 'answered')
    const { data, error } = await q
    setErr(error?.message || '')
    setFresh(isNew)
    setList((data || []).sort((x, y) => isNew.has(y.id) - isNew.has(x.id)))
  }, [kind, who, me.id])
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
      {(
        <div className="bot-chips" role="group" aria-label="Какие разговоры показать">
          {[['all', 'Все'], ['mine', 'Мои'], ...(kind === 'chat' ? [['ask', 'Агент ждёт ответа']] : []), ['waiting', 'Ждут агента'], ['closed', 'Закрытые']].map(([k, l]) => <button key={k} className={who === k ? 'on' : ''} aria-pressed={who === k} onClick={() => setWho(k)}>{l}</button>)}
        </div>
      )}
      {!list ? <div className="bot-loading">Загружаем…</div> : err ? <Empty title="Разговоры не загрузились">{err}</Empty> : !list.length ? (
        who === 'closed' ? <Empty title="Закрытых пока нет">Закрытые разговоры появятся здесь. Их можно открыть снова.</Empty> : <Empty title={kind === 'chat' ? 'Открытых разговоров нет' : 'Открытых проверок нет'}>{kind === 'chat' ? 'Прошлые — на вкладке «Закрытые». Нажмите «Новый вопрос» или «Задача агенту».' : 'Откройте навык или запрос и нажмите «Проверить в песочнице», или «Новая проверка».'}</Empty>
      ) : (
        <div className="agent-threads">
          {list.map((t) => (
            <button key={t.id} className="card agent-thread" onClick={() => onOpen(t.id)}>
              <span className="agent-thread-t">{t.title}</span>
              <span className="small muted">
                {t.kind === 'ask' ? 'Вопрос агента · ' : t.author_id !== me.id ? `${nameOf(t.author_id)} · ` : ''}{fmt(t.updated_at)}
                {t.kind === 'test' && itemTitle(t.item_id) ? ` · ${itemTitle(t.item_id)}` : ''}
                {t.task_id ? ` · задача № ${t.task_id}` : ''}
              </span>
              <span className="agent-thread-st">
                {fresh.has(t.id) && <span className="pill c-amber">новый ответ</span>}
                <span className={`pill ${st(t)[1]}`}>{st(t)[0]}</span>
              </span>
            </button>
          ))}
        </div>
      )}
    </div>
  )
}

export function ThreadView({ id, items, onBack, onTask }) {
  const { me, nameOf, toast, openTask, botLevel } = useApp()
  const isManager = me.role === 'manager'
  const [t, setT] = useState(null)
  const [msgs, setMsgs] = useState([])
  const [taskFiles, setTaskFiles] = useState([])
  const [text, setText] = useState('')
  const [asAgent, setAsAgent] = useState(false)
  const [busy, setBusy] = useState(false)
  const [files, setFiles] = useState([])
  const end = useRef(null)
  const load = useCallback(async () => {
    const [a, b] = await Promise.all([
      supabase.from('agent_threads').select('*').eq('id', id).maybeSingle(),
      supabase.from('agent_messages').select('*').eq('thread_id', id).order('id'),
    ])
    setT(a.data || false); setMsgs(b.data || [])
    if (a.data?.task_id) { const { data } = await supabase.from('task_files').select('*').eq('task_id', a.data.task_id).order('id'); setTaskFiles(data || []) }
  }, [id])
  useEffect(() => { load(); const h = setInterval(load, 30000); return () => clearInterval(h) }, [load])
  useEffect(() => { markAgentRead(me.id, { thread: id }) }, [id, me.id, msgs.length])
  useEffect(() => { end.current?.scrollIntoView?.({ block: 'nearest' }) }, [msgs.length])
  if (t === null) return <div className="bot-loading">Загружаем…</div>
  if (!t) return <Empty title="Разговор не найден" />
  const mine = t.author_id === me.id
  // отвечать могут автор, руководители и сотрудники с доступом «отвечает»; имя отвечающего видно у сообщения
  const canReply = mine || isManager || botLevel === 'answer'
  const viaAgent = isManager && asAgent
  const item = items.find((x) => x.id === t.item_id)
  const send = async (pick) => {
    const body = typeof pick === 'string' ? (text.trim() ? `${pick}\n\n${text.trim()}` : pick) : text.trim()
    if ((!body && !files.length) || busy) return
    setBusy(true)
    const { data: mid, error } = await supabase.rpc('agent_chat_post', { p_thread: id, p_body: body || 'Файлы во вложении', p_as_agent: typeof pick === 'string' ? false : viaAgent })
    if (!error && files.length) await uploadToMessage(id, mid, files, toast)
    if (!error && viaAgent) callFn('notify', { event: 'agent-msg', threadId: id }).catch(() => {})
    setBusy(false)
    if (error) return toast(error.message, true)
    setText(''); setFiles([]); load()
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
          <h2>{t.title} <span className={`pill ${st(t)[1]}`}>{st(t)[0]}</span></h2>
          <div className="small muted">{nameOf(t.author_id)} · {fmt(t.created_at)}{t.kind === 'test' && item ? ` · навык «${item.title}»` : ''}{t.kind === 'test' ? (t.change_id ? ` · запрос № ${t.change_id}` : t.draft_body != null ? ' · черновик' : ' · текущий текст') : ''}</div>
        </div>
        <div className="row wrap" style={{ gap: 6 }}>
          {t.task_id ? <button className="btn sm" onClick={() => openTask(t.task_id)}><ExternalLink size={14} /> Задача № {t.task_id}</button>
            : mine && t.kind === 'chat' && t.status !== 'closed' && <button className="btn sm" onClick={() => onTask(t.id)}><ListPlus size={14} /> Поставить задачу</button>}
          {(mine || isManager || (t.kind === 'ask' && canReply)) && <button className="btn sm ghost" onClick={close}>{t.status === 'closed' ? <><Unlock size={14} /> Открыть снова</> : <><Lock size={14} /> Закрыть</>}</button>}
        </div>
      </div>
      <div className="agent-msgs" aria-live="polite">
        {msgs.map((m, i) => m.system ? (
          <div key={m.id} className="agent-msg sys"><CircleCheck size={14} /> <span className="bot-text">{m.body}</span></div>
        ) : (
          <div key={m.id} className={`agent-msg ${m.from_agent ? 'ai' : 'me'}`}>
            <div className="agent-msg-h small muted">{m.from_agent ? <><Bot size={13} /> AI Content Manager</> : nameOf(m.author_id)} · {fmt(m.created_at)}</div>
            {m.from_agent ? <div className="agent-md"><Markdown text={m.body} /></div> : <p className="bot-text">{m.body}</p>}
            {m.files?.length > 0 && <MessageFiles files={m.files} />}
            {m.from_agent && m.options?.length > 0 && (() => {
              const next = msgs.slice(i + 1).find((x) => !x.system && !x.from_agent)
              const can = canReply && !next && t.status !== 'closed'
              return (
                <div className="agent-opts" role="group" aria-label="Варианты ответа">
                  {m.options.map((o) => {
                    const chosen = next && (next.body === o || next.body.startsWith(`${o}\n`))
                    return <button key={o} className={`btn sm${chosen ? ' primary' : ''}`} disabled={!can || busy} onClick={() => send(o)}>{o}</button>
                  })}
                  {can && <span className="small muted">или напишите свой ответ ниже</span>}
                </div>
              )
            })()}
          </div>
        ))}
        {taskFiles.length > 0 && <div className="agent-msg sys"><Paperclip size={14} /> <div>Файлы задачи<MessageFiles files={taskFiles} bucket="task-files" /></div></div>}
        {t.kind === 'ask' && t.status === 'answered' && canReply && <div className="agent-msg wait small"><Clock size={14} /> Агент остановился и ждёт решения. Ответить может любой, у кого есть доступ «отвечает», ваше имя будет видно. Агент продолжит при следующей проверке.</div>}
        {t.status === 'waiting' && <div className="agent-msg wait small muted"><Clock size={14} /> Ждём ответ агента. {AGENT_PACE}</div>}
        <div ref={end} />
      </div>
      {t.status !== 'closed' && canReply && (
        <div className="card agent-compose">
          {isManager && <label className="row small" style={{ gap: 6 }}><input type="checkbox" checked={asAgent} onChange={(e) => setAsAgent(e.target.checked)} /> Ответить от имени агента</label>}
          {!viaAgent && <span className="small muted">Ответ уйдёт агенту от вашего имени: {me.full_name}.</span>}
          {true ? (<>
            <div className="agent-compose-row">
              <textarea rows={3} maxLength={20000} value={text} onChange={(e) => setText(e.target.value)} placeholder={t.kind === 'test' ? 'Уточните пример или задайте вопрос по результату' : 'Сообщение агенту'}
                onKeyDown={(e) => { if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) send() }} aria-label="Сообщение" />
              <button className="btn primary" disabled={(!text.trim() && !files.length) || busy} onClick={() => send()}><Send size={15} /> {busy ? 'Отправляем…' : 'Отправить'}</button>
            </div>
            <FilePicker files={files} setFiles={setFiles} disabled={busy} />
          </>) : null}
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
  const [files, setFiles] = useState([])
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
    if (!error && files.length) {
      const { data: first } = await supabase.from('agent_messages').select('id').eq('thread_id', data).order('id').limit(1).maybeSingle()
      if (first) await uploadToMessage(data, first.id, files, toast)
    }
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
        <FilePicker files={files} setFiles={setFiles} disabled={busy} />
        <div className="row wrap" style={{ gap: 8 }}>
          <button className="btn primary" disabled={!f.body.trim() || busy || (kind === 'test' && !item)} onClick={() => send()}><Send size={15} /> {busy ? 'Отправляем…' : 'Отправить агенту'}</button>
          <button className="btn ghost" onClick={onCancel} disabled={busy}>Отмена</button>
        </div>
      </div>
    </div>
  )
}

export function TaskDialog({ thread, onClose, onDone }) {
  const { types, toast, me } = useApp()
  const [files, setFiles] = useState([])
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
    if (!error && files.length) {
      const { data: th } = await supabase.from('agent_threads').select('task_id').eq('id', data).maybeSingle()
      if (th?.task_id) await uploadToTask(th.task_id, files, me, toast)
    }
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
          <label>Партнёр<PartnerInput value={f.partner} maxLength={120} onChange={set('partner')} placeholder="Выберите магазин" /></label>
          <label>Категория<input value={f.category} maxLength={120} onChange={set('category')} placeholder="Смартфоны" /></label>
        </div>
        <div className="agent-form-row">
          <label>Товаров<input type="number" min="0" value={f.models} onChange={set('models')} /></label>
          <label>Срок<input type="date" value={f.due} onChange={set('due')} /></label>
        </div>
        <label>Подробности<textarea rows={4} maxLength={3000} value={f.description} onChange={set('description')} placeholder="Ссылки на материалы, особые требования" /></label>
        <FilePicker files={files} setFiles={setFiles} disabled={busy} />
        <div className="row" style={{ justifyContent: 'flex-end', gap: 8 }}>
          <button className="btn ghost" onClick={onClose} disabled={busy}>Отмена</button>
          <button className="btn primary" disabled={!f.title.trim() || busy} onClick={send}><ListPlus size={15} /> {busy ? 'Ставим…' : 'Поставить задачу'}</button>
        </div>
      </div>
    </Dialog>
  )
}
