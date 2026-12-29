import { useCallback, useEffect, useMemo, useState } from 'react'
import { Plus, ClipboardPaste, MapPin, User, Phone, ExternalLink, MoreHorizontal, Pencil, Trash2, SquareCheckBig, UserPlus } from 'lucide-react'
import { supabase, notify } from '../supabase.js'
import { useApp } from '../store.js'
import { fmtShort, STATUS_VIEW } from '../constants.js'
import { LEAD_FIELDS, LEAD_STATUS, leadState, parseLeads, normName, isPartner, linkHref, linkLabel, telHref } from '../lib/leads.js'
import { fetchReminders, isDue } from '../lib/reminders.js'
import Reminders, { ReminderTags } from '../components/Reminders.jsx'
import { Avatar, Dialog, Empty, PeoplePicker, Popover, SearchBox, Select } from '../components/ui.jsx'

const FILTERS = [
  { id: 'all', label: 'Все' }, { id: 'free', label: 'Свободные' }, { id: 'work', label: 'В работе' },
  { id: 'due', label: 'Пора связаться' }, { id: 'talked', label: 'Ждут итога' }, { id: 'agreed', label: 'Договорились' }, { id: 'refused', label: 'Отказ' },
]
const errText = (e) => (e.code === '23505' ? 'Лист с таким названием уже есть' : e.code === '23503' ? 'В листе есть магазины: сначала перенесите или удалите их' : e.message)

// в базе лимит 1000 строк за запрос
async function fetchAll(query) {
  const rows = []
  for (let from = 0; ; from += 1000) {
    const { data, error } = await query().range(from, from + 999)
    if (error) throw error
    rows.push(...data)
    if (data.length < 1000) return rows
  }
}

// Список потенциальных партнёров: листы по категориям, магазины с контактами, «Взять в задачи»
export default function Leads({ openId }) {
  const { me, version, nameOf, openTask, toast, refresh, go } = useApp()
  const [lists, setLists] = useState([])
  const [leads, setLeads] = useState(null)
  const [work, setWork] = useState(new Map())
  const [rem, setRem] = useState(new Map())
  const [error, setError] = useState('')
  const [listId, setListId] = useState(null) // null — все листы
  const [filter, setFilter] = useState('all')
  const [goods, setGoods] = useState('')
  const [search, setSearch] = useState('')
  const [dlg, setDlg] = useState(null) // { kind: 'new' | 'take' | 'paste' | 'list' | 'dropList', … }

  const load = useCallback(async () => {
    try {
      const [li, le, ta, re] = await Promise.all([
        fetchAll(() => supabase.from('lead_lists').select('*').order('id')),
        fetchAll(() => supabase.from('leads').select('*').order('name').order('id')),
        fetchAll(() => supabase.rpc('lead_tasks')),
        fetchReminders('lead_id'),
      ])
      const m = new Map()
      ta.forEach((t) => m.set(t.lead_id, [...(m.get(t.lead_id) || []), t]))
      setLists(li); setLeads(le); setWork(m); setRem(re); setError('')
    } catch (e) {
      setError(e.message)
    }
  }, [])
  useEffect(() => { load() }, [load, version])

  const all = useMemo(() => (leads || []).map((l) => ({ ...l, st: leadState(l, work.get(l.id)), rem: rem.get(l.id) || [] })), [leads, work, rem])
  const inList = all.filter((l) => !listId || l.list_id === listId)
  const goodsOptions = useMemo(() => {
    const names = [...new Set(all.filter((l) => !listId || l.list_id === listId).map((l) => l.goods.trim()).filter(Boolean))].sort((a, b) => a.localeCompare(b, 'ru'))
    return [{ value: '', label: 'Все товары' }, ...names.map((n) => ({ value: n, label: n }))]
  }, [all, listId])
  const q = search.trim().toLowerCase()
  const found = inList.filter((l) => (!goods || l.goods.trim() === goods) && (!q || LEAD_FIELDS.some((f) => l[f.id].toLowerCase().includes(q))))
  // «Пора связаться»: истёк таймер или подошло напоминание
  const match = (l, id) => id === 'all' || (id === 'due' ? l.rem.some((r) => isDue(r) && (r.kind === 'remind' || !l.result)) : l.st.id === id)
  const shown = found.filter((l) => match(l, filter))
  const count = (id) => found.filter((l) => match(l, id)).length
  const curList = lists.find((l) => l.id === listId)
  const canList = (l) => me.role === 'manager' || l.created_by === me.id
  const canOpenTask = (t) => me.role !== 'requester' || t.users.includes(me.id)

  const card = openId ? all.find((l) => l.id === openId) : null
  const close = () => (setDlg(null), openId && go('leads'))
  const done = async (msg) => { await load(); close(); if (msg) toast(msg) }
  const pickList = (id) => (setListId(id), setGoods(''))
  const noLeads = leads && !leads.length

  return (
    <div className="page ld-page">
      <div className="page-head">
        <h1>Будущие партнёры</h1>
        <div className="row">
          <button className="btn" onClick={() => setDlg({ kind: 'paste' })} disabled={!leads}><ClipboardPaste size={16} /> <span>Вставить таблицу</span></button>
          <button className="btn primary" onClick={() => setDlg({ kind: 'new' })} disabled={!leads}><Plus size={16} /> Добавить магазин</button>
        </div>
      </div>

      <div className="ld-lists" role="tablist" aria-label="Листы">
        <button role="tab" aria-selected={!listId} className={`chip-btn${!listId ? ' on' : ''}`} onClick={() => pickList(null)}>Все листы <span className="count">{all.length}</span></button>
        {lists.map((l) => (
          <button role="tab" aria-selected={l.id === listId} key={l.id} className={`chip-btn${l.id === listId ? ' on' : ''}`} onClick={() => pickList(l.id)}>
            {l.name} <span className="count">{all.filter((x) => x.list_id === l.id).length}</span>
          </button>
        ))}
        {curList && canList(curList) && (
          <Popover trigger={<button className="btn ghost icon sm" title="Действия с листом"><MoreHorizontal size={16} /></button>}>
            {(shut) => (
              <>
                <button className="pop-item" onClick={() => (shut(), setDlg({ kind: 'list', list: curList }))}><Pencil size={15} /> Переименовать лист</button>
                <button className="pop-item" style={{ color: 'var(--red)' }} onClick={() => (shut(), setDlg({ kind: 'dropList', list: curList }))}><Trash2 size={15} /> Удалить лист</button>
              </>
            )}
          </Popover>
        )}
        <button className="chip-btn ld-add" onClick={() => setDlg({ kind: 'list' })}><Plus size={14} /> Новый лист</button>
      </div>

      {error && <div className="error">Не загрузилось: {error} <button className="link" onClick={load}>Повторить</button></div>}

      {!noLeads && (
        <div className="toolbar">
          <div className="views">
            {FILTERS.map((f) => (
              <button key={f.id} className={filter === f.id ? 'on' : ''} onClick={() => setFilter(f.id)}>{f.label} <span className="count">{count(f.id)}</span></button>
            ))}
          </div>
          {goodsOptions.length > 1 && <Select value={goods} onChange={setGoods} options={goodsOptions} />}
          <SearchBox value={search} onChange={setSearch} placeholder="Магазин, адрес, человек" />
        </div>
      )}

      <div className="table-wrap">
        {shown.length > 0 && (
          <table className="tbl cards">
            <thead><tr><th>Магазин</th><th>Адрес</th><th>Контакт</th><th>Статус</th><th /></tr></thead>
            <tbody>
              {shown.map((l) => {
                const href = linkHref(l.link), tel = telHref(l.phone), t = l.st.last
                return (
                  <tr key={l.id} onClick={() => go(`leads/${l.id}`)}>
                    <td className="title-cell">
                      <button className="link ld-name" onClick={(e) => (e.stopPropagation(), go(`leads/${l.id}`))}>{l.name}</button>
                      <div className="small muted ld-sub">{[l.goods, !listId && lists.find((x) => x.id === l.list_id)?.name].filter(Boolean).filter((x, i, a) => a.indexOf(x) === i).join(' · ')}</div>
                    </td>
                    <td className={`ld-addr${l.address ? '' : ' m-hide'}`}>{l.address ? <span className="ld-line"><MapPin size={14} />{l.address}</span> : <span className="faint">—</span>}</td>
                    <td className="ld-contact" onClick={(e) => e.target.closest('a') && e.stopPropagation()}>
                      {l.person && <span className="ld-line"><User size={14} />{l.person}</span>}
                      {l.phone && <span className="ld-line"><Phone size={14} />{tel ? <a href={tel}>{l.phone}</a> : l.phone}</span>}
                      {l.link && <span className="ld-line"><ExternalLink size={14} />{href ? <a href={href} target="_blank" rel="noreferrer">{linkLabel(l.link)}</a> : l.link}</span>}
                      {!l.person && !l.phone && !l.link && <span className="faint">нет контактов</span>}
                    </td>
                    <td className="ld-st">
                      <span className={`pill ${LEAD_STATUS[l.st.id].cls}`}>{LEAD_STATUS[l.st.id].label}</span>
                      {t && (
                        <div className="small muted ld-who">
                          {t.users.map((u) => <Avatar key={u} id={u} />)} {t.users.map(nameOf).join(', ')}
                        </div>
                      )}
                      <ReminderTags list={l.rem} quietTimer={!!l.result} />
                    </td>
                    <td className="ld-act" onClick={(e) => e.target.closest('button') && e.stopPropagation()}>
                      {l.st.open
                        ? canOpenTask(l.st.open) && <button className="btn sm" onClick={() => openTask(l.st.open.task_id)}>Открыть задачу</button>
                        : <button className="btn sm" onClick={() => setDlg({ kind: 'take', lead: l })}><SquareCheckBig size={15} /> Взять в задачи</button>}
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        )}
        {!leads && !error && <div className="empty">Загрузка…</div>}
        {leads && !shown.length && (
          noLeads ? (
            <Empty title="Магазинов пока нет">
              Добавьте первый магазин или скопируйте готовый список из Excel и вставьте его целиком.
              <div className="row" style={{ marginTop: 12, justifyContent: 'center' }}>
                <button className="btn" onClick={() => setDlg({ kind: 'paste' })}><ClipboardPaste size={16} /> Вставить таблицу</button>
                <button className="btn primary" onClick={() => setDlg({ kind: 'new' })}><Plus size={16} /> Добавить магазин</button>
              </div>
            </Empty>
          ) : inList.length ? <Empty title="Ничего не найдено">Измените поиск или фильтры.</Empty> : <Empty title="В этом листе пока пусто" />
        )}
      </div>

      {dlg?.kind === 'new' && <LeadDialog lists={lists} listId={listId} leads={all} onClose={close} onDone={done} reload={load} />}
      {dlg?.kind === 'paste' && <PasteDialog lists={lists} listId={listId} leads={all} onClose={close} onDone={done} reload={load} />}
      {dlg?.kind === 'list' && <ListDialog list={dlg.list} onClose={close} onDone={async (id, msg) => { await done(msg); pickList(id) }} />}
      {dlg?.kind === 'dropList' && <DropListDialog list={dlg.list} onClose={close} onDone={async (msg) => { pickList(null); await done(msg) }} />}
      {dlg?.kind === 'take' && <TakeDialog lead={dlg.lead} onClose={close} onDone={async (msg) => { await done(msg); refresh() }} />}
      {!dlg && card && (
        <LeadDialog key={card.id} lead={card} lists={lists} leads={all} tasks={work.get(card.id) || []} onClose={close} onDone={done} reload={load}
          onTake={() => setDlg({ kind: 'take', lead: card })} canOpenTask={canOpenTask} />
      )}
      {!dlg && openId && leads && !card && (
        <Dialog title="Магазин не найден" onClose={close}><div className="muted">Возможно, его удалили из списка.</div></Dialog>
      )}
    </div>
  )
}

// Выбор листа; можно сразу завести новый
function ListField({ lists, value, onChange }) {
  return (
    <>
      <label className="field">
        Лист
        <select value={value.id} onChange={(e) => onChange({ ...value, id: e.target.value })}>
          {lists.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}
          <option value="new">Новый лист…</option>
        </select>
      </label>
      {value.id === 'new' && (
        <label className="field">
          Название нового листа
          <input value={value.name} maxLength={80} onChange={(e) => onChange({ ...value, name: e.target.value })} placeholder="Например, Электроника" />
        </label>
      )}
    </>
  )
}
const startList = (lists, listId) => ({ id: String(listId || lists[0]?.id || 'new'), name: '' })
// id листа; новый создаём, а если лист с таким названием уже есть — берём его
async function resolveList(value, lists, meId) {
  if (value.id !== 'new') return Number(value.id)
  const name = value.name.trim()
  if (!name) throw new Error('Напишите название листа')
  const same = lists.find((l) => l.name.trim().toLowerCase() === name.toLowerCase())
  if (same) return same.id
  const { data, error } = await supabase.from('lead_lists').insert({ name, created_by: meId }).select('id').single()
  if (error) throw error
  return data.id
}

function LeadDialog({ lead, lists, listId, leads, tasks = [], onClose, onDone, onTake, canOpenTask, reload }) {
  const { me, nameOf, openTask, toast } = useApp()
  const [form, setForm] = useState(() => Object.fromEntries(LEAD_FIELDS.map((f) => [f.id, lead?.[f.id] || ''])))
  const [list, setList] = useState(() => startList(lists, lead?.list_id || listId))
  const [result, setResult] = useState(lead?.result || null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [askDelete, setAskDelete] = useState(false)
  const set = (k) => (e) => setForm({ ...form, [k]: e.target.value })
  const n = normName(form.name)
  const twin = n && leads.find((l) => l.id !== lead?.id && normName(l.name) === n)
  const goodsSeen = useMemo(() => [...new Set(leads.map((l) => l.goods.trim()).filter(Boolean))], [leads])
  const changed = lead && (LEAD_FIELDS.some((f) => form[f.id].trim() !== lead[f.id]) || list.id !== String(lead.list_id) || result !== (lead.result || null))

  const save = async () => {
    if (!form.name.trim()) throw new Error('Напишите название магазина')
    const row = { ...Object.fromEntries(LEAD_FIELDS.map((f) => [f.id, form[f.id].trim()])), list_id: await resolveList(list, lists, me.id) }
    const { data, error } = lead
      ? await supabase.from('leads').update({ ...row, result }).eq('id', lead.id).select('id')
      : await supabase.from('leads').insert({ ...row, created_by: me.id }).select('id')
    if (error) throw error
    if (!data.length) throw new Error('Магазин уже удалили из списка')
  }
  const run = async (fn) => {
    setBusy(true); setError('')
    try { await fn() } catch (e) { setError(errText(e)); setBusy(false) }
  }
  const submit = (e) => {
    e.preventDefault()
    run(async () => { await save(); await onDone(lead ? 'Сохранено' : 'Магазин добавлен') })
  }
  const take = () => run(async () => { if (changed) { await save(); await reload() } onTake() })
  const remove = () => run(async () => {
    const { data, error } = await supabase.from('leads').delete().eq('id', lead.id).select('id')
    if (error) throw error
    if (!data.length) throw new Error('Удалить может руководитель или тот, кто добавил магазин')
    await onDone('Магазин удалён из списка')
  })
  const st = lead && leadState({ ...lead, result }, tasks)
  const input = (k, props = {}) => {
    const f = LEAD_FIELDS.find((x) => x.id === k)
    return <label className="field">{f.label}<input value={form[k]} onChange={set(k)} {...props} /></label>
  }

  return (
    <Dialog title={lead ? lead.name : 'Новый магазин'} wide onClose={onClose}>
      <form className="stack ld-form" onSubmit={submit}>
        {lead && (
          <div className="ld-state">
            <span className={`pill ${LEAD_STATUS[st.id].cls}`}>{LEAD_STATUS[st.id].label}</span>
            <span className="grow" />
            <span className="small muted">Итог переговоров</span>
            <div className="views">
              {[[null, 'Пока нет'], ['agreed', 'Договорились'], ['refused', 'Отказ']].map(([v, l]) => (
                <button type="button" key={l} className={result === v ? 'on' : ''} aria-pressed={result === v} onClick={() => setResult(v)}>{l}</button>
              ))}
            </div>
          </div>
        )}
        {lead && <Reminders leadId={lead.id} quiet={!!lead.result} onChange={reload} />}
        <div className="form-grid">
          {input('name', { autoFocus: !lead, maxLength: 200, placeholder: 'Например, Olami Bolo' })}
          <ListField lists={lists} value={list} onChange={setList} />
          {input('goods', { maxLength: 500, placeholder: 'Например, детские товары', list: 'ld-goods' })}
          {input('address', { maxLength: 500, placeholder: 'Город, улица, ориентир' })}
          {input('person', { maxLength: 200, placeholder: 'Имя, должность' })}
          {input('phone', { maxLength: 200, type: 'tel', placeholder: '+992 …' })}
          {input('link', { maxLength: 1000, placeholder: 'Сайт или Instagram' })}
        </div>
        <datalist id="ld-goods">{goodsSeen.map((g) => <option key={g} value={g} />)}</datalist>
        {twin && <div className="ld-warn">Магазин «{twin.name}» уже есть в листе «{lists.find((l) => l.id === twin.list_id)?.name}».</div>}
        {!twin && isPartner(form.name) && <div className="ld-warn">Магазин с таким названием уже есть среди действующих партнёров.</div>}
        <label className="field">
          Заметка
          <textarea rows={3} maxLength={5000} value={form.note} onChange={set('note')} placeholder="О чём договаривались, когда перезвонить" />
        </label>
        {tasks.length > 0 && (
          <div>
            <div className="small muted" style={{ fontWeight: 500, marginBottom: 4 }}>Задачи по магазину</div>
            <div className="ld-tasks">
              {tasks.map((t) => (
                <div key={t.task_id} className="row">
                  {canOpenTask(t) ? <button type="button" className="link ld-tt" onClick={() => (onClose(), openTask(t.task_id))}>{t.title}</button> : <span className="ld-tt">{t.title}</span>}
                  <span className="small muted nowrap">{t.users.map(nameOf).join(', ')} · {fmtShort(t.created_at)}</span>
                  <span className={`pill st-${t.status}`}><span className="dot" />{STATUS_VIEW[t.status]}</span>
                </div>
              ))}
            </div>
          </div>
        )}
        {error && <div className="error">{error}</div>}
        {askDelete ? (
          <div className="row end wrap">
            <span className="grow">Удалить магазин из списка? Задачи по нему останутся.</span>
            <button type="button" className="btn" onClick={() => setAskDelete(false)}>Не удалять</button>
            <button type="button" className="btn danger" disabled={busy} onClick={remove}>Удалить магазин</button>
          </div>
        ) : (
          <div className="row end wrap">
            {lead && (me.role === 'manager' || lead.created_by === me.id) && <button type="button" className="btn ghost icon" title="Удалить магазин" onClick={() => setAskDelete(true)}><Trash2 size={16} /></button>}
            <span className="grow" />
            {lead && !st.open && <button type="button" className="btn" disabled={busy} onClick={take}><SquareCheckBig size={16} /> Взять в задачи</button>}
            <button className="btn primary" disabled={busy || (lead && !changed)}>{busy ? 'Сохраняем…' : lead ? 'Сохранить' : 'Добавить магазин'}</button>
          </div>
        )}
      </form>
    </Dialog>
  )
}

// Магазин → обычная задача на доске
function TakeDialog({ lead, onClose, onDone }) {
  const { me, types, nameOf } = useApp()
  const list = types.filter((t) => t.active !== false && t.grp === 'Партнёры')
  const talk = list.find((t) => /переговор/i.test(t.name)) || list[0] || types.find((t) => t.name === 'Другое')
  const [typeId, setTypeId] = useState(talk?.id)
  const titleFor = (id) => {
    const name = types.find((t) => t.id === id)?.name || ''
    return /переговор/i.test(name) ? `Переговоры: ${lead.name}` : `${name}: ${lead.name}`
  }
  const [title, setTitle] = useState(titleFor(talk?.id))
  const [due, setDue] = useState('')
  const [note, setNote] = useState('')
  const [who, setWho] = useState([me.id])
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const pickType = (v) => {
    const id = Number(v)
    // название, которое человек уже поправил, не трогаем
    if (title === titleFor(typeId)) setTitle(titleFor(id))
    setTypeId(id)
  }
  const submit = async (e) => {
    e.preventDefault()
    if (!who.length) return setError('Выберите, кто займётся магазином')
    setBusy(true); setError('')
    const { data: id, error } = await supabase.rpc('take_lead', { p_lead: lead.id, p_title: title, p_type: typeId || null, p_due: due || null, p_note: note, p_user: who[0] })
    if (error) return setBusy(false), setError(error.message)
    if (who[0] !== me.id) notify('assigned', id, { userIds: who })
    onDone(who[0] === me.id ? `Задача №${id} у вас на доске` : `Задача №${id} назначена: ${nameOf(who[0])}`)
  }
  return (
    <Dialog title={`Взять в задачи: ${lead.name}`} onClose={onClose}>
      <form className="stack ld-form" onSubmit={submit}>
        {list.length > 1 && (
          <label className="field">
            Что нужно сделать
            <select value={typeId} onChange={(e) => pickType(e.target.value)}>{list.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}</select>
          </label>
        )}
        <label className="field">Название задачи<input value={title} maxLength={300} onChange={(e) => setTitle(e.target.value)} /></label>
        <label className="field">Срок<input type="date" value={due} onChange={(e) => setDue(e.target.value)} /></label>
        <label className="field">Комментарий<textarea rows={2} value={note} maxLength={3000} onChange={(e) => setNote(e.target.value)} placeholder="Что обсудить" /></label>
        {me.role !== 'requester' && (
          <div className="row ld-whom"><span className="small muted">Кто займётся</span> <span className="chip-btn"><UserPlus size={14} /><PeoplePicker everyone single value={who} onChange={setWho} placeholder="Выберите человека" /></span></div>
        )}
        <div className="small muted">Адрес, контакты и заметка магазина попадут в описание задачи.</div>
        {error && <div className="error">{error}</div>}
        <div className="row end">
          <button type="button" className="btn" onClick={onClose}>Отмена</button>
          <button className="btn primary" disabled={busy}>{busy ? 'Создаём…' : 'Создать задачу'}</button>
        </div>
      </form>
    </Dialog>
  )
}

// Вставка готового списка из Excel, Google Таблиц или CSV
function PasteDialog({ lists, listId, leads, onClose, onDone, reload }) {
  const { me } = useApp()
  const [text, setText] = useState('')
  const [list, setList] = useState(() => startList(lists, listId))
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const parsed = useMemo(() => parseLeads(text), [text])
  const { fresh, twins } = useMemo(() => {
    const seen = new Set(leads.map((l) => normName(l.name)))
    const fresh = [], twins = []
    for (const r of parsed.rows) {
      const n = normName(r.name)
      if (n && seen.has(n)) twins.push(r)
      else (seen.add(n), fresh.push(r))
    }
    return { fresh, twins }
  }, [parsed, leads])
  const partners = fresh.filter((r) => isPartner(r.name)).length
  const used = LEAD_FIELDS.filter((f) => fresh.some((r) => r[f.id]))
  const readFile = async (e) => {
    const f = e.target.files?.[0]
    e.target.value = ''
    if (!f) return
    const buf = await f.arrayBuffer()
    // Excel в Windows сохраняет CSV в кодировке 1251
    let t = new TextDecoder('utf-8').decode(buf)
    if (t.includes('\uFFFD')) t = new TextDecoder('windows-1251').decode(buf)
    setText(t)
  }
  const submit = async (e) => {
    e.preventDefault()
    setBusy(true); setError('')
    try {
      const max = { name: 200, address: 500, person: 200, phone: 200, link: 1000, goods: 500, note: 5000 }
      const list_id = await resolveList(list, lists, me.id)
      // одним запросом: либо добавились все, либо никто
      const { error } = await supabase.from('leads').insert(fresh.map((r) => ({ ...Object.fromEntries(LEAD_FIELDS.map((f) => [f.id, r[f.id].slice(0, max[f.id])])), list_id, created_by: me.id })))
      if (error) throw error
      await onDone(`Добавлено магазинов: ${fresh.length}`)
    } catch (e) {
      setError(errText(e)); setBusy(false); reload()
    }
  }
  return (
    <Dialog title="Вставить таблицу" wide onClose={onClose}>
      <form className="stack ld-form" onSubmit={submit}>
        <div className="form-grid"><ListField lists={lists} value={list} onChange={setList} /></div>
        <label className="field">
          Скопируйте строки в Excel или Google Таблице и вставьте сюда
          <textarea rows={6} autoFocus value={text} onChange={(e) => setText(e.target.value)} placeholder={'Название\tАдрес\tКонтактное лицо\tТелефон\tСсылка\tКатегория товаров'} />
        </label>
        <div className="small muted">
          Если в первой строке есть заголовки, порядок колонок любой. Без заголовков: название, адрес, человек, телефон, ссылка, категория товаров, заметка.{' '}
          <label className="link ld-file">Загрузить CSV-файл<input type="file" accept=".csv,.tsv,.txt" onChange={readFile} /></label>
        </div>
        {fresh.length > 0 && (
          <div className="ld-prev">
            <table className="tbl static">
              <thead><tr>{used.map((f) => <th key={f.id}>{f.label}</th>)}</tr></thead>
              <tbody>{fresh.slice(0, 5).map((r, i) => <tr key={i}>{used.map((f) => <td key={f.id}>{r[f.id]}</td>)}</tr>)}</tbody>
            </table>
            {fresh.length > 5 && <div className="small muted ld-more">и ещё {fresh.length - 5}</div>}
          </div>
        )}
        {twins.length > 0 && <div className="ld-warn">Повторы пропустим: {twins.length} ({twins.slice(0, 3).map((r) => r.name).join(', ')}{twins.length > 3 ? '…' : ''})</div>}
        {partners > 0 && <div className="ld-warn">Уже есть среди действующих партнёров: {partners}. Они тоже добавятся, проверьте их.</div>}
        {error && <div className="error">{error}</div>}
        <div className="row end">
          <button type="button" className="btn" onClick={onClose}>Отмена</button>
          <button className="btn primary" disabled={busy || !fresh.length}>{busy ? 'Добавляем…' : fresh.length ? `Добавить магазинов: ${fresh.length}` : 'Добавить'}</button>
        </div>
      </form>
    </Dialog>
  )
}

function ListDialog({ list, onClose, onDone }) {
  const { me } = useApp()
  const [name, setName] = useState(list?.name || '')
  const [error, setError] = useState('')
  const submit = async (e) => {
    e.preventDefault()
    if (!name.trim()) return setError('Напишите название листа')
    const { data, error } = list
      ? await supabase.from('lead_lists').update({ name: name.trim() }).eq('id', list.id).select('id').single()
      : await supabase.from('lead_lists').insert({ name: name.trim(), created_by: me.id }).select('id').single()
    if (error) return setError(errText(error))
    onDone(data.id, list ? 'Лист переименован' : 'Лист создан')
  }
  return (
    <Dialog title={list ? 'Переименовать лист' : 'Новый лист'} onClose={onClose}>
      <form className="stack" onSubmit={submit}>
        <label className="field">Название<input autoFocus maxLength={80} value={name} onChange={(e) => setName(e.target.value)} placeholder="Например, Электроника" /></label>
        {error && <div className="error">{error}</div>}
        <div className="row end"><button type="button" className="btn" onClick={onClose}>Отмена</button><button className="btn primary">{list ? 'Сохранить' : 'Создать лист'}</button></div>
      </form>
    </Dialog>
  )
}

function DropListDialog({ list, onClose, onDone }) {
  const [error, setError] = useState('')
  const drop = async () => {
    const { error } = await supabase.from('lead_lists').delete().eq('id', list.id)
    if (error) return setError(errText(error))
    onDone('Лист удалён')
  }
  return (
    <Dialog title={`Удалить лист «${list.name}»?`} onClose={onClose}>
      <div className="muted">Удалить можно только пустой лист.</div>
      {error && <div className="error">{error}</div>}
      <div className="row end"><button className="btn" onClick={onClose}>Отмена</button><button className="btn danger" onClick={drop}>Удалить лист</button></div>
    </Dialog>
  )
}
