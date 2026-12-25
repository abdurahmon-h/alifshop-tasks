import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { Pin, PinOff, Trash2, X, Check, Link2, ListChecks, Lock, Plus, Search, StickyNote, ChevronLeft } from 'lucide-react'
import { supabase } from '../supabase.js'
import { useApp } from '../store.js'
import { STATUS_VIEW, statusKey } from '../constants.js'
import { NOTE_COLORS, NOTE_FIELDS, isEmptyNote, myTasks, newItem, noteDate, notesChanged, onNotesChanged, toggleItem } from '../lib/notes.js'
import { Dialog, Popover, TypeMark } from './ui.jsx'

export const OnlyYou = () => <span className="nt-lock"><Lock size={13} /> Видите только вы</span>

function TaskChip({ note, onOpen, children }) {
  const { typeOf } = useApp()
  const t = note.tasks
  const s = t && statusKey(t)
  return (
    <div className="nt-task">
      <button type="button" className="nt-task-main" disabled={!t} title={t ? 'Открыть задачу' : 'Задача вам больше не доступна'} onClick={(e) => (e.stopPropagation(), onOpen(note.task_id))}>
        <TypeMark t={t && typeOf(t.type_id)} />
        <span className="tt">{t ? t.title : 'Задача недоступна'}</span>
        {(s === 'done' || s === 'not_done') && <span className={`pill st-${s}`}>{STATUS_VIEW[s]}</span>}
        <span className="no">№{note.task_id}</span>
      </button>
      {children}
    </div>
  )
}

// Карточка заметки: в разделе «Заметки» и внутри задачи (inTask — без строки с задачей)
export function NoteCard({ note, inTask, onOpen, onToggle }) {
  const { openTask } = useApp()
  const shown = note.items.slice(0, 6)
  const name = note.title || note.body.split('\n')[0] || note.items[0]?.text || 'Заметка'
  return (
    <article className={`note n-${note.color}`} onClick={() => onOpen(note)}>
      <div className="hd">
        <button type="button" className={note.title ? 'nt-open' : 'nt-open untitled'} aria-label={`Открыть заметку: ${name}`}>{note.title}</button>
        {note.pinned && <Pin className="nt-pin" size={15} fill="currentColor" aria-label="Закреплена" />}
      </div>
      {note.body && <p>{note.body}</p>}
      {shown.map((i) => (
        <label key={i.id} className={`nt-ck${i.done ? ' on' : ''}`} onClick={(e) => e.stopPropagation()}>
          <input type="checkbox" checked={i.done} onChange={() => onToggle(note, i.id)} /> <span>{i.text}</span>
        </label>
      ))}
      {note.items.length > shown.length && <div className="nt-at">и ещё {note.items.length - shown.length}</div>}
      {!inTask && note.task_id && <TaskChip note={note} onOpen={openTask} />}
      <div className="nt-at">{noteDate(note.updated_at)}</div>
    </article>
  )
}

function TaskPicker({ onPick }) {
  const { me, typeOf, toast } = useApp()
  const [q, setQ] = useState('')
  const [res, setRes] = useState(null)
  useEffect(() => {
    let live = true
    const t = setTimeout(() => myTasks(me.id, q).then((r) => live && setRes(r)).catch((e) => live && toast('Не загрузились задачи: ' + e.message, true)), q ? 250 : 0)
    return () => { live = false; clearTimeout(t) }
  }, [q, me.id, toast])
  const group = (title, list) => list.length > 0 && (
    <div>
      <div className="nt-grp">{title}</div>
      {list.map((t) => (
        <button type="button" key={t.id} className="pop-item" onClick={() => onPick(t)}>
          <TypeMark t={typeOf(t.type_id)} /><span className="grow">{t.title}</span><span className="faint small">№{t.id}</span>
        </button>
      ))}
    </div>
  )
  return (
    <div className="nt-pick">
      <h3>К какой задаче?</h3>
      <div className="search"><Search size={14} /><input autoFocus autoComplete="off" aria-label="Найти свою задачу" placeholder="Найти свою задачу по названию или №" value={q} onChange={(e) => setQ(e.target.value)} /></div>
      <div className="nt-pick-list">
        {!res && <div className="nt-grp">Загрузка…</div>}
        {res && <>{group('Мои задачи в работе', res.open)}{group(q ? 'Закрытые' : 'Недавно закрытые', res.closed)}</>}
        {res && !res.open.length && !res.closed.length && <div className="nt-grp">{q ? 'Ничего не найдено' : 'У вас пока нет задач'}</div>}
      </div>
    </div>
  )
}

// Поле, которое растёт вместе с текстом
function Grow({ value, className, inputRef, ...props }) {
  const own = useRef(null)
  const ref = inputRef || own
  useLayoutEffect(() => {
    const el = ref.current
    const fit = () => { el.style.height = 'auto'; el.style.height = `${el.scrollHeight}px` }
    fit()
    let w = el.clientWidth
    const ro = new ResizeObserver(() => el.clientWidth !== w && ((w = el.clientWidth), fit()))
    ro.observe(el)
    return () => ro.disconnect()
  }, [value]) // eslint-disable-line react-hooks/exhaustive-deps
  return <textarea ref={ref} rows={1} value={value} className={className} {...props} />
}

const EDITABLE = ['title', 'body', 'items', 'color', 'pinned', 'task_id']
const blank = { title: '', body: '', items: [], color: 'white', pinned: false, task_id: null, tasks: null }

// Окно заметки. Сохраняет само: новая заметка появляется в базе, когда в ней есть текст.
export function NoteEditor({ note, pick, onClose }) {
  const { openTask, toast } = useApp()
  const [n, setN] = useState(() => ({ ...blank, ...note }))
  const [state, setState] = useState('')
  const [picking, setPicking] = useState(!!pick)
  const [askDelete, setAskDelete] = useState(false)
  const cur = useRef(n)
  const saved = useRef({ ...blank, ...(note?.id ? note : {}) })
  const idRef = useRef(note?.id || null)
  const chain = useRef(Promise.resolve(true))
  const timer = useRef(null)
  const closing = useRef(false)
  const focusItem = useRef(null)

  const saveNow = useCallback(async () => {
    const v = cur.current
    // пустые строки списка не храним
    const row = { ...Object.fromEntries(EDITABLE.map((k) => [k, v[k]])), items: v.items.filter((i) => i.text.trim()) }
    const patch = Object.fromEntries(EDITABLE.filter((k) => JSON.stringify(row[k]) !== JSON.stringify(saved.current[k])).map((k) => [k, row[k]]))
    if (!Object.keys(patch).length || (!idRef.current && isEmptyNote(v))) return true
    setState('Сохраняю…')
    const { data, error } = idRef.current
      ? await supabase.from('notes').update(patch).eq('id', idRef.current).select('id').maybeSingle()
      : await supabase.from('notes').insert(row).select('id').single()
    if (error || !data) {
      setState('Не сохранено')
      toast('Заметка не сохранилась: ' + (error?.message || 'она удалена на другом устройстве'), true)
      return false
    }
    idRef.current = data.id
    saved.current = { ...saved.current, ...patch }
    setState('Сохранено')
    notesChanged()
    return true
  }, [toast])
  // по одному запросу за раз, чтобы новая заметка не создалась дважды
  const flush = useCallback(() => {
    clearTimeout(timer.current)
    return (chain.current = chain.current.then(saveNow, saveNow))
  }, [saveNow])

  const set = (patch, now) => {
    cur.current = { ...cur.current, ...patch }
    setN(cur.current)
    clearTimeout(timer.current)
    if (now) flush()
    else timer.current = setTimeout(flush, 700)
  }
  useEffect(() => {
    const hide = () => document.visibilityState === 'hidden' && flush()
    document.addEventListener('visibilitychange', hide)
    return () => {
      document.removeEventListener('visibilitychange', hide)
      if (!closing.current) flush()
    }
  }, [flush])

  const close = async (then) => {
    if (closing.current) return
    closing.current = true
    if (!(await flush())) return void (closing.current = false) // не закрываем, пока текст не сохранён
    if (idRef.current && isEmptyNote(cur.current)) {
      await supabase.from('notes').delete().eq('id', idRef.current)
      notesChanged()
    }
    onClose()
    if (typeof then === 'function') then()
  }
  const remove = async () => {
    closing.current = true
    clearTimeout(timer.current)
    await chain.current
    if (idRef.current) {
      const { error } = await supabase.from('notes').delete().eq('id', idRef.current)
      if (error) return (closing.current = false), toast('Не удалилось: ' + error.message, true)
      notesChanged()
    }
    onClose()
  }
  useEffect(() => {
    const esc = (e) => {
      if (e.key !== 'Escape' || askDelete || e.target.closest?.('.pop') || document.querySelector('.pop.floating')) return
      e.stopPropagation()
      close()
    }
    document.addEventListener('keydown', esc, true)
    return () => document.removeEventListener('keydown', esc, true)
  })

  const setItem = (id, patch) => set({ items: cur.current.items.map((i) => (i.id === id ? { ...i, ...patch } : i)) }, 'done' in patch)
  const addItem = (after) => {
    const it = newItem()
    const at = after ? cur.current.items.findIndex((i) => i.id === after) + 1 : cur.current.items.length
    focusItem.current = it.id
    set({ items: cur.current.items.toSpliced(at, 0, it) })
  }
  const delItem = (id) => {
    const i = cur.current.items.findIndex((x) => x.id === id)
    focusItem.current = cur.current.items[i - 1]?.id || null
    set({ items: cur.current.items.filter((x) => x.id !== id) })
  }
  const choose = (t) => (setPicking(false), set({ task_id: t?.id ?? null, tasks: t }, true))

  return createPortal(
    <div className="modal-back nt-back" onMouseDown={(e) => e.target === e.currentTarget && close()}>
      <div className={`nt-dlg n-${n.color}`} role="dialog" aria-modal="true" aria-label="Заметка">
        <div className="nt-tools">
          <button type="button" className="btn ghost show-mobile" onClick={close}><ChevronLeft size={18} /> Назад</button>
          <OnlyYou />
          <span className="grow" />
          <button type="button" className="btn ghost icon sm" title={n.pinned ? 'Открепить' : 'Закрепить'} aria-label={n.pinned ? 'Открепить' : 'Закрепить'} onClick={() => set({ pinned: !n.pinned }, true)}>{n.pinned ? <PinOff size={16} /> : <Pin size={16} />}</button>
          <button type="button" className="btn ghost icon sm" title="Удалить" aria-label="Удалить заметку" onClick={() => (isEmptyNote(n) ? remove() : setAskDelete(true))}><Trash2 size={16} /></button>
          <button type="button" className="btn ghost icon sm hide-mobile" title="Закрыть (Esc)" aria-label="Закрыть" onClick={close}><X size={18} /></button>
        </div>
        <div className="nt-body">
          <Grow className="nt-title" aria-label="Заголовок" placeholder="Заголовок" maxLength={300} value={n.title} onChange={(e) => set({ title: e.target.value.replace(/\n/g, ' ') })} />
          <Grow className="nt-text" aria-label="Текст заметки" placeholder="Текст заметки…" maxLength={20000} autoFocus={!note?.id && !pick && !n.items.length} value={n.body} onChange={(e) => set({ body: e.target.value })} />
          {n.items.map((i) => (
            <div key={i.id} className={`nt-ck edit${i.done ? ' on' : ''}`}>
              <input type="checkbox" aria-label="Готово" checked={i.done} onChange={(e) => setItem(i.id, { done: e.target.checked })} />
              <Grow aria-label="Пункт списка" placeholder="Пункт списка" maxLength={500} value={i.text}
                autoFocus={focusItem.current === i.id || (!note?.id && n.items.length === 1 && !i.text)}
                onChange={(e) => setItem(i.id, { text: e.target.value.replace(/\n/g, ' ') })}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') { e.preventDefault(); if (i.text.trim()) addItem(i.id) }
                  if (e.key === 'Backspace' && !i.text) { e.preventDefault(); delItem(i.id) }
                }} />
              <button type="button" className="btn ghost icon sm" title="Удалить пункт" aria-label="Удалить пункт" onClick={() => delItem(i.id)}><X size={14} /></button>
            </div>
          ))}
          {n.items.length > 0 && <button type="button" className="nt-add" onClick={() => addItem()}><Plus size={15} /> Добавить пункт</button>}
        </div>
        {n.task_id && (
          <TaskChip note={n} onOpen={(id) => close(() => openTask(id))}>
            <button type="button" className="btn ghost icon sm" title="Отвязать от задачи" aria-label="Отвязать от задачи" onClick={() => choose(null)}><X size={14} /></button>
          </TaskChip>
        )}
        <div className="nt-foot">
          <Popover open={picking} onOpenChange={setPicking} trigger={<button type="button" className="btn sm"><Link2 size={15} /> {n.task_id ? 'Другая задача' : 'К задаче'}</button>}>
            {() => <TaskPicker onPick={choose} />}
          </Popover>
          {!n.items.length && <button type="button" className="btn sm" onClick={() => addItem()}><ListChecks size={15} /> Список</button>}
          <span className="grow" />
          <div className="nt-sws" role="group" aria-label="Цвет заметки">
            {NOTE_COLORS.map((c) => <button type="button" key={c.id} className={`nt-sw n-${c.id}${c.id === n.color ? ' on' : ''}`} title={c.label} aria-label={c.label} aria-pressed={c.id === n.color} onClick={() => set({ color: c.id }, true)} />)}
          </div>
        </div>
        <div className="nt-foot">
          <span className="nt-at" aria-live="polite">{state || 'Сохраняется само'}</span>
          <span className="grow" />
          <button type="button" className="btn primary" onClick={close}><Check size={16} /> Готово</button>
        </div>
      </div>
      {askDelete && (
        <Dialog title="Удалить заметку?" onClose={() => setAskDelete(false)}>
          <p style={{ margin: 0 }}>Восстановить её не получится.</p>
          <div className="row end">
            <button className="btn" onClick={() => setAskDelete(false)}>Отмена</button>
            <button className="btn primary" style={{ background: 'var(--red)', borderColor: 'var(--red)' }} onClick={remove}>Удалить</button>
          </div>
        </Dialog>
      )}
    </div>,
    document.body,
  )
}

// Загрузка заметок: всех или только к одной задаче
export function useNotes(taskId) {
  const { toast } = useApp()
  const [notes, setNotes] = useState(null)
  const load = useCallback(async () => {
    let r = supabase.from('notes').select(NOTE_FIELDS).order('pinned', { ascending: false }).order('updated_at', { ascending: false })
    if (taskId) r = r.eq('task_id', taskId)
    const { data, error } = await r
    if (error) return setNotes((x) => x || []), toast('Заметки не загрузились: ' + error.message, true)
    setNotes(data)
  }, [taskId, toast])
  useEffect(() => {
    setNotes(null)
    load()
    const back = () => document.visibilityState === 'visible' && load()
    document.addEventListener('visibilitychange', back)
    const off = onNotesChanged(load)
    return () => (document.removeEventListener('visibilitychange', back), off())
  }, [load])
  const toggle = async (note, itemId) => {
    setNotes((l) => l.map((x) => (x.id === note.id ? { ...x, items: x.items.map((i) => (i.id === itemId ? { ...i, done: !i.done } : i)) } : x)))
    try {
      await toggleItem(note, itemId)
      notesChanged()
    } catch (e) {
      toast('Не сохранилось: ' + e.message, true)
      load()
    }
  }
  // быстрая запись одной строкой; true — сохранилось
  const add = async (text) => {
    const { error } = await supabase.from('notes').insert({ body: text.trim(), task_id: taskId || null })
    if (error) return toast('Заметка не сохранилась: ' + error.message, true), false
    notesChanged()
    return true
  }
  return { notes, toggle, add }
}

export function QuickNote({ placeholder, onAdd, children }) {
  const [text, setText] = useState('')
  const [busy, setBusy] = useState(false)
  const submit = async (e) => {
    e.preventDefault()
    if (!text.trim() || busy) return
    setBusy(true)
    if (await onAdd(text)) setText('')
    setBusy(false)
  }
  return (
    <form className="nt-quick" onSubmit={submit}>
      <input autoComplete="off" aria-label={placeholder} placeholder={placeholder} maxLength={20000} value={text} onChange={(e) => setText(e.target.value)} />
      {text.trim() ? <button className="btn primary sm" disabled={busy}>Сохранить</button> : children}
    </form>
  )
}

// Блок «Мои заметки» внутри задачи
export function TaskNotes({ taskId }) {
  const { notes, toggle, add } = useNotes(taskId)
  const [open, setOpen] = useState(null)
  return (
    <div className="nt-mine">
      <div className="peek-sec-head"><StickyNote size={16} className="nt-ic" /> Мои заметки {notes?.length > 0 && <span className="count">{notes.length}</span>}<span className="grow" /><OnlyYou /></div>
      {notes?.map((n) => <NoteCard key={n.id} note={n} inTask onOpen={setOpen} onToggle={toggle} />)}
      <QuickNote placeholder="Добавить заметку к этой задаче…" onAdd={add} />
      {open && <NoteEditor note={open} onClose={() => setOpen(null)} />}
    </div>
  )
}
