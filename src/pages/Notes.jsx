import { useEffect, useRef, useState } from 'react'
import { Link2, ListChecks, Pin, Plus } from 'lucide-react'
import { NoteCard, NoteEditor, OnlyYou, QuickNote, useNotes } from '../components/Notes.jsx'
import { newItem } from '../lib/notes.js'
import { Empty, SearchBox } from '../components/ui.jsx'

const FILTERS = [
  ['all', 'Все', () => true],
  ['task', 'К задачам', (n) => !!n.task_id],
  ['free', 'Без задачи', (n) => !n.task_id],
]

// Колонки разной высоты: раскладываем по очереди, чтобы порядок читался слева направо
function Cols({ list, count, card }) {
  return (
    <div className="nt-cols" style={{ gridTemplateColumns: `repeat(${count}, minmax(0, 1fr))` }}>
      {Array.from({ length: count }, (_, c) => <div key={c} className="nt-col">{list.filter((_, i) => i % count === c).map(card)}</div>)}
    </div>
  )
}

export default function Notes() {
  const { notes, toggle, add } = useNotes()
  const [filter, setFilter] = useState('all')
  const [q, setQ] = useState('')
  const [open, setOpen] = useState(null) // { note, pick }
  const box = useRef(null)
  const [count, setCount] = useState(3)
  useEffect(() => {
    const ro = new ResizeObserver(([e]) => setCount(e.contentRect.width >= 900 ? 3 : e.contentRect.width >= 560 ? 2 : 1))
    ro.observe(box.current)
    return () => ro.disconnect()
  }, [])

  const all = notes || []
  const term = q.trim().toLowerCase()
  const list = all.filter(FILTERS.find((f) => f[0] === filter)[2]).filter((n) =>
    !term || [n.title, n.body, ...n.items.map((i) => i.text), n.tasks?.title, n.task_id && `№${n.task_id}`].some((s) => s && s.toLowerCase().includes(term)))
  const pinned = list.filter((n) => n.pinned)
  const rest = list.filter((n) => !n.pinned)
  const card = (n) => <NoteCard key={n.id} note={n} onOpen={(note) => setOpen({ note })} onToggle={toggle} />

  return (
    <div className="page nt-page">
      <div className="page-head">
        <h1>Заметки</h1>
        <OnlyYou />
        <button className="btn primary" onClick={() => setOpen({})}><Plus size={16} /> Новая заметка</button>
      </div>
      <QuickNote placeholder="Записать заметку…" onAdd={add}>
        <button type="button" className="btn ghost sm" title="Заметка со списком" aria-label="Заметка со списком" onClick={() => setOpen({ note: { items: [newItem()] } })}><ListChecks size={16} /> <span className="hide-mobile">Список</span></button>
        <button type="button" className="btn ghost sm" title="Заметка к задаче" aria-label="Заметка к задаче" onClick={() => setOpen({ pick: true })}><Link2 size={16} /> <span className="hide-mobile">К задаче</span></button>
      </QuickNote>
      <div className="nt-bar">
        <div className="views">
          {FILTERS.map(([id, label, fn]) => <button key={id} className={filter === id ? 'on' : ''} aria-pressed={filter === id} onClick={() => setFilter(id)}>{label}<span className="nt-count">{all.filter(fn).length}</span></button>)}
        </div>
        <span className="grow" />
        <SearchBox value={q} onChange={setQ} placeholder="Поиск по заметкам" />
      </div>
      <div ref={box}>
        {!notes && <div className="empty">Загрузка…</div>}
        {notes && !list.length && (all.length
          ? <Empty title="Ничего не найдено">Измените поиск или фильтр.</Empty>
          : <Empty title="Заметок пока нет">Напишите первую строкой выше: план на день, вопрос партнёру, черновик ответа. Любую можно привязать к своей задаче.</Empty>)}
        {pinned.length > 0 && <><div className="nt-sec"><Pin size={14} /> Закреплённые</div><Cols list={pinned} count={count} card={card} /></>}
        {pinned.length > 0 && rest.length > 0 && <div className="nt-sec">Остальные</div>}
        {rest.length > 0 && <Cols list={rest} count={count} card={card} />}
      </div>
      {open && <NoteEditor note={open.note} pick={open.pick} onClose={() => setOpen(null)} />}
    </div>
  )
}
